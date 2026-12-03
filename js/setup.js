// Setting the moulds up on a strongback.
//
// A hull is usually built upside down over moulds standing on a level beam. The
// arithmetic is simple and easy to get backwards, so it is worth stating: the
// boat's BASELINE is a plane, and inverting the boat makes it a horizontal plane
// at some chosen height H above the strongback. A point at height z above the
// baseline then sits at (H - z) above the strongback.
//
// So the moulds do NOT all stand the same height. The sheer is the lowest edge
// of an inverted mould, the sheer height varies station to station, and the legs
// under each mould therefore differ - which is precisely the number a builder
// needs and no drawing states outright.

import { buildSections, offsetSection } from './sections.js';

/**
 * @param {object} project
 * @param {{scale?:number, setupHeight?:number, clearance?:number}} opts
 *   setupHeight — where the baseline plane sits above the strongback. Left out,
 *   it is chosen to clear the deepest mould by `clearance`.
 * @returns {{setupHeight, rows, chosen, warnings}}
 */
export function strongbackTable(project, opts = {}) {
  const { scale = 1, clearance = 6, plankThickness = 0 } = opts;
  const { sections } = buildSections(project);
  const warnings = [];

  const usable = sections.filter((s) => s.points.length >= 2);
  if (!usable.length) {
    return { setupHeight: 0, rows: [], chosen: false, warnings: ['No sections to set up yet.'] };
  }

  const rows = usable.map((s) => {
    // Measured on the MOULD, not on the hull line. A mould is cut to the inside
    // of the planking, and on a flared side that offset moves its sheer corner
    // up as well as in - so a leg worked out from the hull's sheer stands the
    // mould a fraction of the plank thickness off its mark. Found by the
    // virtual build, which stands the moulds on these legs and measures.
    const pts = plankThickness ? offsetSection(s.points, plankThickness / scale) : s.points;
    const zs = pts.map((p) => p.z * scale);
    // Inverted, the SHEER is the lowest edge of the mould and the keel the
    // highest - the reverse of how the section reads on the drawing.
    const sheerZ = Math.max(...zs);
    const keelZ = Math.min(...zs);
    return { station: s.station, x: s.x * scale, sheerZ, keelZ };
  });

  const deepest = Math.max(...rows.map((r) => r.sheerZ));
  const chosen = !Number.isFinite(opts.setupHeight);
  const setupHeight = chosen
    ? Math.ceil((deepest + clearance) / 6) * 6      // a round figure to measure to
    : opts.setupHeight;

  if (setupHeight <= deepest) {
    warnings.push(`A setup height of ${setupHeight.toFixed(1)}" is below the deepest mould `
      + `(${deepest.toFixed(1)}"), so that mould would run into the strongback. `
      + `Raise it above ${deepest.toFixed(1)}".`);
  }

  for (const r of rows) {
    r.legLength = setupHeight - r.sheerZ;          // strongback up to the mould's lowest edge
    r.keelAbove = setupHeight - r.keelZ;           // and up to its highest point
    r.depth = r.sheerZ - r.keelZ;                  // how tall the mould itself is
  }

  return { setupHeight, rows, chosen, deepest, warnings };
}

/**
 * The lines to print on a mould so it can be cut out and set up without
 * going back to a table. Kept to what is actually needed at the bench.
 */
export function stationLabel(station) {
  // The ends of the hull are not numbered stations, and calling one "STN
  // TRANSOM" reads like a mistake. They keep their own names.
  return /^\d+$/.test(String(station)) ? `STN ${station}` : String(station).toUpperCase();
}

export function moldSetupNotes(row, unitFmt) {
  return [
    stationLabel(row.station),
    `sheer ${unitFmt(row.sheerZ)}   keel ${unitFmt(row.keelZ)}`,
    `leg ${unitFmt(row.legLength)} to strongback`,
  ];
}
