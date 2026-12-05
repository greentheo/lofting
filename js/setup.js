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
import { stemHead } from './backbone.js';

// The post is jig lumber, not part of the boat, so it is a real 2x4 at any
// scale: 3 1/2" fore and aft.
export const POST_DEPTH = 3.5;

/**
 * @param {object} project
 * @param {{scale?:number, setupHeight?:number, clearance?:number}} opts
 *   setupHeight — where the baseline plane sits above the strongback. Left out,
 *   it is chosen to clear the deepest mould by `clearance`.
 * @returns {{setupHeight, rows, chosen, warnings}}
 */
export function strongbackTable(project, opts = {}) {
  const { scale = 1, clearance = 6, plankThickness = 0, backboneThickness = 0.75 } = opts;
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
  // A stem head left standing proud of the sheer comes down past the moulds,
  // so the strongback has to clear it too, or there is no room for its post.
  const head = stemHead(project, { scale, thickness: backboneThickness });
  const headTop = head ? Math.max(head.outer.z, head.inner.z) : -Infinity;
  const chosen = !Number.isFinite(opts.setupHeight);
  const setupHeight = chosen
    ? Math.ceil((Math.max(deepest, headTop) + clearance) / 6) * 6      // a round figure to measure to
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

  const post = stemPost(project, { scale, setupHeight, thickness: backboneThickness, rows, warnings, head });
  return { setupHeight, rows, chosen, deepest, warnings, post };
}

/**
 * The post that holds the stem head off the strongback.
 *
 * Upside down, the keel lies across the moulds and carries the stem's foot,
 * but the stem's HEAD comes down to sheer height forward of every mould with
 * nothing under it. A post stands on the strongback there and the head sits on
 * its end, which is cut to the angle of the stem's head so it bears all across.
 *
 * Same arithmetic as the legs: a point at height z sits (H - z) above the
 * strongback. The Build tab stands the post on these lengths and fitcheck
 * measures whether the stem head is really on it.
 */
export function stemPost(project, { scale = 1, setupHeight, thickness = 0.75, rows = [], warnings = [], head } = {}) {
  head = head || stemHead(project, { scale, thickness });
  if (!head) return null;
  // The end of the post lies along the head of the stem: square to the stem.
  const e = { x: -head.tangent.z, z: head.tangent.x };
  if (Math.abs(e.x) < 0.2) {
    warnings.push(`The stem runs within ${(90 - head.rakeDeg).toFixed(0)}° of level at its head, `
      + 'too flat for a post to stand under. Block it off the forward mould instead.');
    return null;
  }
  const slope = e.z / e.x;
  const endZ = (x) => head.outer.z + (x - head.outer.x) * slope;
  // From the stem's inner corner forward: forward of the stem face is outside
  // the boat, aft of the inner corner is where the plank ends land.
  const xa = Math.min(head.outer.x, head.inner.x);
  const xf = Math.max(xa + POST_DEPTH, head.outer.x, head.inner.x);
  const aft = setupHeight - endZ(xa), fore = setupHeight - endZ(xf);
  const ref = rows.length ? rows.reduce((a, b) => (b.x > a.x ? b : a)) : null;
  if (Math.min(aft, fore) <= 0) {
    warnings.push('The stem head comes down below the strongback\'s top at this setup height. '
      + 'Raise the setup height.');
  }
  return {
    xa, xf, za: endZ(xa), zf: endZ(xf), aft, fore,
    bevelDeg: (Math.atan(Math.abs(slope)) * 180) / Math.PI,
    rakeDeg: head.rakeDeg, siding: head.siding, head,
    ref: ref ? { station: ref.station, dist: xa - ref.x } : null,
  };
}

/** The post in words, for the setup table, the package text and the Build tab. */
export function stemPostText(post, unitFmt) {
  if (!post) return '';
  const where = post.ref
    ? `its aft face ${unitFmt(Math.abs(post.ref.dist))} ${post.ref.dist >= 0 ? 'forward' : 'aft'} of `
      + `${stationLabel(post.ref.station)}`
    : `its aft face at ${unitFmt(post.xa)}`;
  const longer = post.aft >= post.fore ? 'aft' : 'forward';
  return `Stem post: on the centreline, ${where}. Cut it ${unitFmt(Math.max(post.aft, post.fore))} `
    + `on its ${longer} edge and ${unitFmt(Math.min(post.aft, post.fore))} on the other, the top `
    + `${post.bevelDeg.toFixed(1)}° off square so the stem head sits flat on it. Screw the head to `
    + `a cleat on the post's side; the keel carries the stem's foot.`;
}

/**
 * The lines to print on a mould so it can be cut out and set up without
 * going back to a table. Kept to what is actually needed at the bench.
 */
export function stationLabel(station) {
  // The ends of the hull are not numbered stations, and calling one "STN
  // TRANSOM" reads like a mistake. They keep their own names.
  return /^\d+(\.\d+|[½¼¾⅛⅜⅝⅞])?$/.test(String(station)) ? `STN ${station}` : String(station).toUpperCase();
}

export function moldSetupNotes(row, unitFmt) {
  return [
    stationLabel(row.station),
    `sheer ${unitFmt(row.sheerZ)}   keel ${unitFmt(row.keelZ)}`,
    `leg ${unitFmt(row.legLength)} to strongback`,
  ];
}
