// Building the table of offsets, and writing it out.
//
// For every station we intersect every traced curve and read off the value in
// real inches at drawing scale. Scaling to a different size is then a single
// multiply, which is the whole point of holding the table in real units rather
// than in pixels.

import { catmullRom, intersectAtX } from './geom.js';
import { formatLength } from './units.js';

/**
 * @returns {{
 *   groups: Array<{view, curves: Array<{curve, cells: Array<{values:number[], ambiguous:boolean}>}>}>,
 *   stations: Array<{name, x}>,
 *   warnings: string[]
 * }}  all values in inches at DRAWING scale (scale applied at format time)
 */
export function buildTable(project) {
  const warnings = [];
  const stations = project.stations.slice();
  const groups = [];
  const tol = Math.max(0, Number(project.output.extrapolate) || 0);

  for (const view of project.views) {
    const curves = project.curvesFor(view.id).filter((c) => c.include);
    if (!curves.length) continue;
    if (!view.calibration.ready) {
      warnings.push(`${view.name} has traced curves but is not calibrated - its columns are blank.`);
      groups.push({ view, curves: curves.map((c) => ({ curve: c, cells: stations.map(() => ({ values: [], ambiguous: false })) })) });
      continue;
    }

    const rows = [];
    for (const curve of curves) {
      if (curve.points.length < 2) {
        warnings.push(`"${curve.name}" has fewer than two points - nothing to sample.`);
        rows.push({ curve, cells: stations.map(() => ({ values: [], ambiguous: false })) });
        continue;
      }
      // Fit in pixel space (where the points were clicked and snapped), then
      // map to real units. The calibration is affine, so the curve is the same.
      const dense = catmullRom(curve.points, 24).map((p) => view.calibration.toReal(p));
      const cells = stations.map((st) => sampleAt(dense, st.x, tol));
      // A waterline dies out where the hull narrows to nothing, the chine runs
      // into the stem, a transom exists only at one end. Running out at the ENDS
      // is what these curves do, and warning about it is noise. A hole in the
      // MIDDLE is a different matter - that is a stretch someone forgot to trace.
      const has = cells.map((c) => c.values.length > 0);
      const first = has.indexOf(true);
      const last = has.lastIndexOf(true);
      if (first >= 0) {
        const holes = [];
        for (let k = first; k <= last; k++) if (!has[k]) holes.push(stations[k].name);
        if (holes.length) {
          warnings.push(`"${curve.name}" is missing at station${holes.length > 1 ? 's' : ''} `
            + `${holes.join(', ')}, in the middle of where it is traced — a gap, not a taper.`);
        }
      } else {
        warnings.push(`"${curve.name}" does not cross any station.`);
      }
      const guessed = cells.filter((c) => c.extrapolated).length;
      if (guessed) warnings.push(`"${curve.name}" is extrapolated at ${guessed} station(s) - `
        + `the trace stops short there. Marked with ~ in the table.`);

      // Between control points the spline is interpolating, and its error grows
      // steeply as they thin out: roughly one point per station holds better
      // than 1/32", one per two stations only about 1/8". Worth saying so.
      const spanned = cells.filter((c) => c.values.length).length;
      if (spanned >= 2 && curve.points.length < spanned * 0.75) {
        warnings.push(`"${curve.name}" has ${curve.points.length} points across ${spanned} stations - `
          + `add points (about one per station) for a reliably tight fit.`);
      }
      rows.push({ curve, cells });
    }
    groups.push({ view, curves: rows });
  }
  return { groups, stations, warnings };
}

/**
 * Read one curve at one station.
 *
 * A traced curve almost never stops exactly on the end stations - you click the
 * transom by eye and land a fraction either side. Rather than blanking the two
 * most useful columns, reach up to `tol` inches past a traced end and carry the
 * curve's own end slope out to the station. Those cells are flagged, shown
 * differently in the table and marked in the export, so an extrapolated number
 * is never mistaken for a measured one.
 */
function sampleAt(dense, x, tol) {
  const ys = intersectAtX(dense, x);
  if (ys.length) return { values: ys, ambiguous: ys.length > 1, extrapolated: false };
  if (!tol || dense.length < 2) return { values: [], ambiguous: false, extrapolated: false };

  const first = dense[0], last = dense[dense.length - 1];
  const lo = Math.min(first[0], last[0]), hi = Math.max(first[0], last[0]);
  let anchor, neighbour;
  if (x < lo && lo - x <= tol) {
    [anchor, neighbour] = first[0] <= last[0] ? [first, dense[1]] : [last, dense[dense.length - 2]];
  } else if (x > hi && x - hi <= tol) {
    [anchor, neighbour] = first[0] >= last[0] ? [first, dense[1]] : [last, dense[dense.length - 2]];
  } else {
    return { values: [], ambiguous: false, extrapolated: false };
  }
  const dx = anchor[0] - neighbour[0];
  if (Math.abs(dx) < 1e-9) return { values: [], ambiguous: false, extrapolated: false };
  const slope = (anchor[1] - neighbour[1]) / dx;
  return { values: [anchor[1] + slope * (x - anchor[0])], ambiguous: false, extrapolated: true };
}

/** The single value to print for a cell. Multiple crossings print as "a / b". */
export function cellText(cell, scale, unitMode) {
  if (!cell.values.length) return '';
  const txt = cell.values.map((v) => formatLength(v * scale, unitMode)).join(' / ');
  return cell.extrapolated ? `~${txt}` : txt;
}

/**
 * Overall length along the station axis, used to drive "scale to a target
 * length" - the most natural way to resize a set of lines.
 */
export function drawingSpan(project) {
  if (project.stations.length >= 2) {
    const xs = project.stations.map((s) => s.x);
    return Math.max(...xs) - Math.min(...xs);
  }
  return NaN;
}

export function toCSV(project, table) {
  const { scale, unitMode } = project.output;
  const rows = [];
  rows.push([`# ${project.name}`]);
  rows.push([`# units: ${unitMode}`, `scale: ${scale}`, `generated from: ${project.imageName || 'image'}`]);
  rows.push([]);

  for (const g of table.groups) {
    rows.push([g.view.measureLabel]);
    rows.push(['Station', 'Position', ...g.curves.map((r) => r.curve.name)]);
    table.stations.forEach((st, i) => {
      rows.push([
        st.name,
        formatLength(st.x * scale, unitMode),
        ...g.curves.map((r) => cellText(r.cells[i], scale, unitMode)),
      ]);
    });
    rows.push([]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Machine-readable export: raw inches at the chosen scale, no formatting applied. */
export function toJSONExport(project, table) {
  const { scale, unitMode } = project.output;
  return {
    name: project.name,
    source: project.imageName || null,
    unit: 'inch',
    displayUnitMode: unitMode,
    scale,
    stations: table.stations.map((s) => ({ name: s.name, position: s.x * scale })),
    views: table.groups.map((g) => ({
      name: g.view.name,
      type: g.view.type,
      measure: g.view.measureLabel,
      pxPerInch: g.view.calibration.ready ? { x: g.view.calibration.sx, y: g.view.calibration.sy } : null,
      sheetRotationDeg: g.view.calibration.ready ? g.view.calibration.rotationDeg : null,
      curves: g.curves.map((r) => ({
        name: r.curve.name,
        values: r.cells.map((c) => (c.values.length === 1 ? c.values[0] * scale
          : c.values.length ? c.values.map((v) => v * scale) : null)),
        // Index-aligned with values: true where the number was carried past the
        // end of the trace rather than measured off it.
        extrapolated: r.cells.map((c) => !!c.extrapolated),
      })),
    })),
    warnings: table.warnings,
  };
}

export function download(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
