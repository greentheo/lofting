// Full-scale lofting sheets — the drawing you etch or print at 1:1 and work
// straight off, rather than a shape to cut out.
//
// A lofting floor is the traditional way to fair a boat: every line drawn at
// full size, on the floor, and battens sprung through the points. This does the
// laborious part — reading offsets and spotting them out — and leaves the part
// that is actually enjoyable.
//
// Two problems have to be solved to get a sixteen-foot boat onto four-by-eight
// stock, and they are the same two a draftsman solves on paper:
//
//   1. A long fore-and-aft curve is CUT INTO SEGMENTS at station lines and the
//      segments stacked. Splitting on a station means each piece begins and
//      ends on a line you can register against.
//   2. Each segment is drawn above its own DATUM rather than the true baseline.
//      A sheer that runs 26" to 38" above the baseline only varies by twelve
//      inches, so it needs twelve inches of paper, not thirty-eight — as long
//      as the datum it is measured from is written on the drawing.

import { catmullRom, intersectAtX } from './geom.js';
import { polyline, line, text } from './dxf.js';
import { formatLength } from './units.js';

const LAYER = {
  curve: 'CURVE',        // the lines you spring a batten through
  grid: 'GRID',          // datum, baseline, centreline, measuring grid
  station: 'STATION',    // station lines and ticks
  text: 'TEXT',
  sheet: 'SHEET',
};

/** Dense, full-scale polylines for the profile-view curves, in (x, z) inches. */
export function profileCurves(project, scale = 1) {
  const view = project.views.find((v) => v.type === 'profile');
  if (!view || !view.calibration.ready) return [];
  return project.curvesFor(view.id)
    .filter((c) => c.include && c.points.length >= 2)
    .map((c) => ({
      name: c.name,
      points: catmullRom(c.points, 24).map((p) => {
        const [x, z] = view.calibration.toReal(p);
        return { x: x * scale, z: z * scale };
      }),
    }));
}

/**
 * Break a station list into runs that each fit the sheet.
 * Splitting on stations rather than at an arbitrary length gives every segment
 * a registration line at both ends.
 */
export function segmentStations(stations, usableLength) {
  if (stations.length < 2) return [];
  const runs = [];
  let start = 0;
  while (start < stations.length - 1) {
    let end = stations.length - 1;
    for (let i = start + 1; i < stations.length; i++) {
      if (stations[i].x - stations[start].x > usableLength) { end = i - 1; break; }
    }
    if (end <= start) end = start + 1;        // one bay is longer than the sheet
    runs.push({ from: start, to: end });
    if (end >= stations.length - 1) break;
    start = end;                              // segments share their end station
  }
  return runs;
}

/**
 * One stacked segment of a fore-and-aft curve: the curve, its datum line, a
 * station tick and label at each station, and a light grid above the datum.
 */
/**
 * A grid spacing that actually produces lines. A fixed six inches gives none at
 * all on a sheer segment that only rises three, which is exactly when you most
 * want something to measure against.
 */
function pickGrid(rise, preferred, labelHeight = 1) {
  const steps = [24, 12, 6, 4, 3, 2, 1, 0.5, 0.25];
  // First choice: coarse enough to label, fine enough to give a few lines.
  for (const c of steps) if (c <= preferred && c >= labelHeight && rise / c >= 2) return c;
  for (const c of steps) if (c <= preferred && rise / c >= 2) return c;
  for (const c of steps) if (rise / c >= 2) return c;
  return steps[steps.length - 1];
}

function profileBand(curve, stations, run, opts) {
  const { unitMode, labelHeight } = opts;
  const x0 = stations[run.from].x, x1 = stations[run.to].x;
  const pts = curve.points.filter((p) => p.x >= x0 - 1e-6 && p.x <= x1 + 1e-6);
  if (pts.length < 2) return null;

  const zs = pts.map((p) => p.z);
  // Datum rounded down to a whole inch, so it is a number you can measure from.
  const datum = Math.floor(Math.min(...zs));
  const rise = Math.max(...zs) - datum;
  const gridSpacing = pickGrid(rise, opts.gridSpacing, labelHeight);
  const tick = Math.max(1, labelHeight * 1.2);
  // A gutter on the left for the height labels, so they sit on the sheet
  // instead of running off its edge.
  const gutter = labelHeight * 4;
  const height = rise + tick + labelHeight * 2.4;
  const width = (x1 - x0) + gutter;

  const draw = (ox, oy) => {
    const X = (x) => ox + gutter + (x - x0);
    const Y = (z) => oy + tick + (z - datum);
    const ents = [];

    // datum line, with the grid stepped up from it
    const right = ox + width;
    ents.push(line({ x: X(x0), y: Y(datum) }, { x: right, y: Y(datum) }, LAYER.grid));
    ents.push(text(formatLength(datum, unitMode), { x: ox, y: Y(datum) }, labelHeight * 0.75, LAYER.text));
    // Draw every grid line, but only label the ones far enough apart to read.
    // On a curve that rises less than an inch the grid has to be fine, and
    // labelling every line just stacks the text on itself.
    const labelEvery = Math.max(1, Math.ceil((labelHeight * 1.1) / gridSpacing));
    let n = 0;
    for (let g = gridSpacing; g <= rise + 1e-9; g += gridSpacing) {
      n++;
      ents.push(line({ x: X(x0), y: Y(datum + g) }, { x: right, y: Y(datum + g) }, LAYER.grid));
      if (n % labelEvery === 0) {
        ents.push(text(formatLength(datum + g, unitMode), { x: ox, y: Y(datum + g) },
                       labelHeight * 0.75, LAYER.text));
      }
    }

    // station lines through the band, labelled on the datum
    for (let i = run.from; i <= run.to; i++) {
      const st = stations[i];
      ents.push(line({ x: X(st.x), y: Y(datum) - tick }, { x: X(st.x), y: Y(datum) + rise }, LAYER.station));
      ents.push(text(String(st.name), { x: X(st.x) + labelHeight * 0.3, y: Y(datum) - tick }, labelHeight * 0.9, LAYER.text));
    }

    ents.push(polyline(pts.map((p) => ({ x: X(p.x), y: Y(p.z) })), LAYER.curve));
    ents.push(text(`${curve.name.toUpperCase()}  stations ${stations[run.from].name}-${stations[run.to].name}`
      + `   datum = baseline + ${formatLength(datum, unitMode)}`
      + `   grid ${formatLength(gridSpacing, unitMode)}`,
      { x: ox, y: oy + height - labelHeight * 1.2 }, labelHeight, LAYER.text));
    return ents;
  };

  return { kind: 'profile', title: curve.name, width, height, draw };
}

/**
 * The body plan: every station's section nested on one centreline, with a
 * measuring grid of waterlines and buttocks, drawn full size.
 */
function bodyPlanBand(sections, opts) {
  const { gridSpacing, unitMode, labelHeight, mirror } = opts;
  const maxY = Math.max(...sections.flatMap((s) => s.points.map((p) => p.y)));
  const maxZ = Math.max(...sections.flatMap((s) => s.points.map((p) => p.z)));
  const minZ = Math.min(0, ...sections.flatMap((s) => s.points.map((p) => p.z)));

  const halfWidth = mirror ? maxY : 0;
  const width = (mirror ? maxY * 2 : maxY) + labelHeight * 8;
  const height = (maxZ - minZ) + labelHeight * 3.5;

  const draw = (ox, oy) => {
    const cx = ox + halfWidth + labelHeight * 4;      // the centreline
    const Y = (z) => oy + (z - minZ) + labelHeight * 0.5;
    const ents = [];

    // waterlines and buttocks - the grid you spot offsets against
    for (let g = Math.ceil(minZ / gridSpacing) * gridSpacing; g <= maxZ; g += gridSpacing) {
      ents.push(line({ x: cx - halfWidth, y: Y(g) }, { x: cx + maxY, y: Y(g) }, LAYER.grid));
      ents.push(text(formatLength(g, unitMode), { x: cx + maxY + labelHeight * 0.5, y: Y(g) - labelHeight / 2 },
                     labelHeight * 0.8, LAYER.text));
    }
    for (let g = gridSpacing; g <= maxY; g += gridSpacing) {
      ents.push(line({ x: cx + g, y: Y(minZ) }, { x: cx + g, y: Y(maxZ) }, LAYER.grid));
      if (mirror) ents.push(line({ x: cx - g, y: Y(minZ) }, { x: cx - g, y: Y(maxZ) }, LAYER.grid));
    }
    // baseline and centreline drawn heavier - they are the two references
    ents.push(line({ x: cx - halfWidth, y: Y(0) }, { x: cx + maxY, y: Y(0) }, LAYER.station));
    ents.push(line({ x: cx, y: Y(minZ) }, { x: cx, y: Y(maxZ) }, LAYER.station));

    for (const s of sections) {
      const half = s.points.map((p) => ({ x: cx + p.y, y: Y(p.z) }));
      ents.push(polyline(half, LAYER.curve));
      if (mirror) ents.push(polyline(s.points.map((p) => ({ x: cx - p.y, y: Y(p.z) })), LAYER.curve));
      // label just outboard of the sheer, where the sections have fanned apart
      const top = half[half.length - 1];
      ents.push(text(String(s.station), { x: top.x + labelHeight * 0.4, y: top.y }, labelHeight * 0.9, LAYER.text));
    }
    ents.push(text(`BODY PLAN — ${mirror ? 'full sections' : 'half sections'}`
      + `   baseline and centreline heavy   grid ${formatLength(gridSpacing, unitMode)}`,
      { x: ox, y: oy + height - labelHeight * 1.2 }, labelHeight, LAYER.text));
    return ents;
  };

  return { kind: 'body', title: 'Body plan', width, height, draw };
}

/**
 * Build the full-scale lofting sheets.
 *
 * @param {object} project
 * @param {{sheetLength, sheetWidth, margin, gap, gridSpacing, scale, mirror,
 *          unitMode, labelHeight}} opts  mirror: true | false | 'auto'
 * @returns {{sheets: Array<{bands}>, warnings: string[], oversize: string[]}}
 */
export function buildLoftSheets(project, sections, opts = {}) {
  const o = {
    sheetLength: 96, sheetWidth: 48, margin: 1.5, gap: 2,
    gridSpacing: 6, scale: project.output.scale || 1, mirror: 'auto',
    unitMode: project.output.unitMode || 'fie', labelHeight: 1,
    ...opts,
  };
  const warnings = [];
  const usableLength = o.sheetLength - o.margin * 2;
  const usableWidth = o.sheetWidth - o.margin * 2;

  const stations = project.stations.map((s) => ({ name: s.name, x: s.x * o.scale }));
  const bands = [];

  // Fore-and-aft curves first: sheer at the top, then chine, then keel — the
  // order they sit on the boat, which is the order they are easiest to read.
  const order = (name) => (/sheer/i.test(name) ? 0 : /chine/i.test(name) ? 1
    : /keel|rabbet/i.test(name) ? 2 : 3);
  const curves = profileCurves(project, o.scale).sort((a, b) => order(a.name) - order(b.name));
  const runs = segmentStations(stations, usableLength);

  for (const curve of curves) {
    for (const run of runs) {
      const band = profileBand(curve, stations, run, o);
      if (band) bands.push(band);
    }
  }

  if (sections.length) {
    const maxY = Math.max(...sections.flatMap((s) => s.points.map((p) => p.y)));
    // A full body plan is far easier to read, so use it whenever the beam fits.
    const mirror = o.mirror === 'auto' ? maxY * 2 + o.labelHeight * 8 <= usableLength : !!o.mirror;
    if (o.mirror === 'auto' && !mirror) {
      warnings.push(`The beam is wider than the sheet, so the body plan is drawn as half `
        + `sections about the centreline.`);
    }
    bands.push(bodyPlanBand(sections, { ...o, mirror }));
  }

  if (!bands.length) {
    warnings.push('Nothing to loft yet — trace the profile curves, and the half-breadths for a body plan.');
    return { sheets: [], warnings, oversize: [] };
  }

  // Bands stack down the sheet, in order, starting a new sheet when one will
  // not fit. Keeping them in order matters: the sheet should read like a plan.
  const sheets = [];
  const oversize = [];
  let sheet = null, used = 0;
  for (const band of bands) {
    if (band.width > usableLength || band.height > usableWidth) {
      oversize.push(`${band.title} needs ${band.width.toFixed(1)}" x ${band.height.toFixed(1)}"`);
      continue;
    }
    if (!sheet || used + band.height > usableWidth) {
      sheet = { bands: [] };
      sheets.push(sheet);
      used = 0;
    }
    // Placed from the top down, so the first band is the top of the sheet.
    sheet.bands.push({
      band,
      ox: o.margin + Math.max(0, (usableLength - band.width) / 2),
      oy: o.sheetWidth - o.margin - used - band.height,
    });
    used += band.height + o.gap;
  }
  for (const t of oversize) warnings.push(`Does not fit the sheet: ${t}.`);

  return { sheets, warnings, oversize, options: o };
}

/** One lofting sheet as a DXF. */
export function loftSheetDxf(sheet, index, total, opts) {
  const o = opts;
  const ents = [polyline([{ x: 0, y: 0 }, { x: o.sheetLength, y: 0 },
                          { x: o.sheetLength, y: o.sheetWidth }, { x: 0, y: o.sheetWidth }],
                         LAYER.sheet, { closed: true })];
  for (const { band, ox, oy } of sheet.bands) ents.push(...band.draw(ox, oy));
  ents.push(text(`LOFTING SHEET ${index + 1} OF ${total}   FULL SIZE`,
                 { x: o.margin, y: o.margin * 0.3 }, o.labelHeight * 0.9, LAYER.text));
  return { entities: ents, layers: Object.values(LAYER) };
}
