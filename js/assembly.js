// An assembly diagram: the panels shaded onto the original plan.
//
// A cut list tells you what to make. It does not tell you what any of it IS.
// Shading each panel onto the drawing it came from answers the question a cut
// list cannot - where does this piece go on the boat - by pointing at the
// picture the builder is already looking at.
//
// Regions are bounded by the curves that were traced, so the shading follows
// the real hull rather than an approximation of it: the bottom panel lies
// between keel and chine, the side panel between chine and sheer, and in the
// plan view the bottom runs from the centreline out to the chine.

import { catmullRom } from './geom.js';
import { polyline, line, text as dxfText } from './dxf.js';

const KEEL = /keel|rabbet/i;
const CHINE = /chine|knuckle/i;
const SHEER = /sheer/i;

export const REGION_COLOR = {
  bottom: [56, 142, 220],
  side: [230, 145, 45],
  hull: [120, 180, 90],
};

/** Dense pixel polyline for a curve, with each point's station position. */
function densePixels(curve, view) {
  return catmullRom(curve.points, 20).map((p) => ({
    px: p, x: view.calibration.toReal(p)[0],
  }));
}

const clip = (pts, from, to) => pts.filter((q) => q.x >= from - 1e-6 && q.x <= to + 1e-6);

/**
 * The region between two curves over a station range, as a closed pixel polygon.
 * `lower` may be the string 'centreline', which the plan view needs: the bottom
 * panel runs from the boat's centreline, which is not a traced curve.
 */
function regionBetween(view, upper, lower, from, to) {
  const top = clip(densePixels(upper, view), from, to);
  if (top.length < 2) return null;

  let bottom;
  if (lower === 'centreline') {
    bottom = [to, from].map((x) => ({ px: view.calibration.toPx([x, 0]), x }));
  } else {
    bottom = clip(densePixels(lower, view), from, to).reverse();
    if (bottom.length < 2) return null;
  }
  return [...top.map((q) => q.px), ...bottom.map((q) => q.px)];
}

/**
 * @returns {Array<{view, region, strake, panels, polygon, label}>}
 *   one shaded area per hull region per view
 */
export function assemblyRegions(project, planking) {
  const out = [];
  const profile = project.views.find((v) => v.type === 'profile');
  const plan = project.views.find((v) => v.type === 'halfbreadth');
  const stations = project.stations;
  if (!stations.length) return out;
  const from = stations[0].x, to = stations[stations.length - 1].x;

  const find = (view, re) => view && view.calibration.ready
    ? project.curvesFor(view.id).find((c) => re.test(c.name) && c.points.length >= 2)
    : null;

  // Which panels cover which stations, so the shading can be labelled with the
  // pieces that actually make it up.
  const byRegion = new Map();
  for (const panel of (planking?.panels || [])) {
    if (!byRegion.has(panel.region)) byRegion.set(panel.region, []);
    byRegion.get(panel.region).push(panel);
  }

  const add = (view, region, upper, lower) => {
    if (!upper || (lower !== 'centreline' && !lower)) return;
    const polygon = regionBetween(view, upper, lower, from, to);
    if (!polygon || polygon.length < 3) return;
    const panels = byRegion.get(region) || [];
    out.push({
      view, region, polygon,
      panels,
      label: panels.length
        ? `${region.toUpperCase()} — ${panels.map((p) => p.name).join(', ')}`
        : region.toUpperCase(),
    });
  };

  for (const view of [profile, plan]) {
    if (!view || !view.calibration.ready) continue;
    const keel = find(view, KEEL);
    const chine = find(view, CHINE);
    const sheer = find(view, SHEER);
    if (!chine) {
      // No chine: the hull is one region from the keel (or centreline) to the sheer.
      add(view, 'hull', sheer, view.type === 'halfbreadth' ? 'centreline' : keel);
      continue;
    }
    add(view, 'bottom', chine, view.type === 'halfbreadth' ? 'centreline' : keel);
    add(view, 'side', sheer, chine);
  }
  return out;
}

/**
 * The same regions in real hull coordinates rather than image pixels.
 *
 * The shaded PNG needs the plan photo underneath it to mean anything, so it can
 * only ever be a browser artefact. Running the region polygons back through the
 * calibration gives the same information as plain geometry, which draws into a
 * DXF or onto a PDF page and says the same thing without the photo.
 *
 * @returns {Array<{view:'profile'|'halfbreadth', region, label, points}>}
 */
export function assemblyOutlines(project, planking, scale = 1) {
  return assemblyRegions(project, planking).map((r) => ({
    view: r.view.type,
    region: r.region,
    label: r.label,
    points: r.polygon.map((px) => {
      const [a, b] = r.view.calibration.toReal(px);
      return { x: a * scale, y: b * scale };
    }),
  })).filter((r) => r.points.length >= 3);
}

/**
 * Draw the diagram onto a canvas already sized to the source image.
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLImageElement} image
 */
export function drawAssembly(ctx, image, project, planking, opts = {}) {
  const { alpha = 0.28, labels = true } = opts;
  ctx.drawImage(image, 0, 0);

  const regions = assemblyRegions(project, planking);
  const scale = Math.max(image.naturalWidth, image.naturalHeight) / 1600;
  const fontPx = Math.max(11, 15 * scale);

  for (const r of regions) {
    const [cr, cg, cb] = REGION_COLOR[r.region] || REGION_COLOR.hull;
    ctx.beginPath();
    r.polygon.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${cr},${cg},${cb},0.95)`;
    ctx.lineWidth = Math.max(1.5, 2 * scale);
    ctx.stroke();
  }

  // Panel joints: where one piece hands over to the next, drawn across the
  // region so the butt lands somewhere you can see.
  for (const r of regions) {
    for (const panel of r.panels) {
      const st = project.stations.find((s) => String(s.name) === String(panel.toStation));
      if (!st || String(panel.toStation) === String(project.stations.at(-1).name)) continue;
      const ys = r.polygon.map((p) => p[1]);
      const a = r.view.calibration.toPx([st.x, 0]);
      ctx.save();
      ctx.setLineDash([8 * scale, 6 * scale]);
      ctx.strokeStyle = 'rgba(20,20,20,0.75)';
      ctx.lineWidth = Math.max(1, 1.6 * scale);
      ctx.beginPath();
      ctx.moveTo(a[0], Math.min(...ys));
      ctx.lineTo(a[0], Math.max(...ys));
      ctx.stroke();
      ctx.restore();
    }
  }

  if (!labels) return regions;

  ctx.font = `600 ${fontPx}px -apple-system, Helvetica, sans-serif`;
  ctx.textBaseline = 'middle';
  for (const r of regions) {
    const xs = r.polygon.map((p) => p[0]), ys = r.polygon.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const w = ctx.measureText(r.label).width;
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillRect(cx - w / 2 - 6, cy - fontPx * 0.75, w + 12, fontPx * 1.5);
    const [cr, cg, cb] = REGION_COLOR[r.region] || REGION_COLOR.hull;
    ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
    ctx.textAlign = 'center';
    ctx.fillText(r.label, cx, cy);
  }
  return regions;
}

/**
 * The pieces laid out the way they go together.
 *
 * The shaded-on-the-plan diagram answers "where on the boat is this". It does
 * not answer the question you have with a stack of cut plywood in front of you,
 * which is "which edge of THIS meets which edge of THAT". So the developed
 * shapes are drawn in their assembly relationship instead: strakes stacked keel
 * upward in the order they go on, each strake's pieces laid end to end in
 * station order, and every seam named on both sides of itself.
 *
 * Moulds are left out on purpose. A mould is numbered and obvious; the planks
 * are the ones that look alike in a pile.
 *
 * @param {Array} parts   from collectParts — panels, transom, backbone
 * @param {{gap?:number, order?:string[]}} opts
 * @returns {Array} DXF-style entities, in inches
 */
export function explodedLayout(parts, opts = {}) {
  const { gap = 6 } = opts;
  const wanted = parts.filter((p) => p.kind !== 'mold');
  if (!wanted.length) return [];

  // Strakes keel-upward, in the order they are hung. Everything else — the
  // transom, the backbone timbers — goes below, since it is not part of the
  // shell and does not stack with it.
  const strakes = [];
  for (const p of wanted.filter((q) => q.kind === 'panel')) {
    const key = p.strake ?? p.name;
    let row = strakes.find((r) => r.key === key);
    if (!row) { row = { key, order: p.order ?? strakes.length, pieces: [] }; strakes.push(row); }
    row.pieces.push(p);
  }
  for (const r of strakes) r.pieces.sort((a, b) => (a.piece ?? 0) - (b.piece ?? 0));
  const others = wanted.filter((q) => q.kind !== 'panel');

  const ents = [];
  let v = 0;

  const place = (part, du, dv) => {
    const us = part.outline.map((q) => q.u), vs = part.outline.map((q) => q.v);
    const ox = du - Math.min(...us), oy = dv - Math.min(...vs);
    ents.push(polyline(part.outline.map((q) => ({ x: q.u + ox, y: q.v + oy })),
                       'CURVE', { closed: true }));
    for (const m of part.marks || []) {
      ents.push(line({ x: m.a.u + ox, y: m.a.v + oy }, { x: m.b.u + ox, y: m.b.v + oy }, 'GRID'));
    }
    return { ox, oy, w: Math.max(...us) - Math.min(...us), h: Math.max(...vs) - Math.min(...vs) };
  };

  const rows = [
    ...strakes.map((r) => ({ label: r.key, pieces: r.pieces })),
    ...others.map((p) => ({ label: p.name, pieces: [p] })),
  ];
  const height = rows.reduce((a, r) =>
    a + Math.max(...r.pieces.map((q) => q.width)) + gap, 0);
  const text3 = Math.max(1, height * 0.016);

  // Drawn from the bottom of the sheet up, in hull order, so the diagram reads
  // the way the boat is planked.
  for (const row of rows) {
    let u = 0;
    const tall = Math.max(...row.pieces.map((q) => q.width));
    for (const part of row.pieces) {
      const at = place(part, u, v);
      ents.push(dxfText(part.name, { x: u, y: v - text3 * 1.5 }, text3, 'LABELS'));
      if (part.note) {
        ents.push(dxfText(part.note, { x: u, y: v - text3 * 3.1 }, text3 * 0.8, 'LABELS'));
      }
      u += at.w + gap;
    }
    v += tall + text3 * 4.5 + gap;
  }

  // The seams: where one strake lands on the next, said on both sides of the
  // join so either piece in your hands tells you what it meets.
  let y = 0;
  for (let i = 0; i < rows.length; i++) {
    const tall = Math.max(...rows[i].pieces.map((q) => q.width));
    const up = rows[i + 1];
    if (up && rows[i].pieces[0].kind === 'panel' && up.pieces[0].kind === 'panel') {
      // Written between the two rows, in the gap above the shape rather than
      // over the labels below it — the seam belongs to the join, not to either
      // plank, so it sits on the line between them.
      ents.push(dxfText(`the top edge of "${rows[i].label}" lands on the bottom edge of `
                        + `"${up.label}"`,
                        { x: 0, y: y + tall + text3 * 0.7 }, text3 * 0.85, 'LABELS'));
    }
    y += tall + text3 * 4.5 + gap;
  }
  return ents;
}
