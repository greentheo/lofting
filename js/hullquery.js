// What the outfitting asks of the hull, answered once.
//
// Every feature - an inwale, a thwart, a knee - is worked out from the hull,
// and they all ask the same few questions: how wide is it here, at this
// height? where is the sheer? which way does the side lean? Answered here from
// the planking sections, so a feature sits on exactly the surface the planks
// were developed over.
//
// Those sections are the MOULD LINE: the inside of the planking when a plank
// thickness is set, and the lines themselves when it is not (the Build tab then
// draws a nominal plank outside them). Everything inboard - inwales, risers,
// thwarts, knees - lands on this surface. The outside of the planking is one
// plank thickness further out.
//
// Coordinates are the boat's, in scaled inches: x forward, y to port, z up.
// Half-breadths are positive; a feature mirrors itself to starboard.

import { DEFAULT_PLANK } from './defaults.js';

/** Half-breadth of one section at height z: its furthest crossing, or null above the sheer. */
export function sectionBreadth(points, z) {
  const top = Math.max(...points.map((p) => p.z));
  const bot = Math.min(...points.map((p) => p.z));
  if (z > top + 1e-9) return null;
  if (z < bot - 1e-9) return 0;
  let b = null;
  for (let i = 0; i + 1 < points.length; i++) {
    const p = points[i], q = points[i + 1];
    if ((p.z - z) * (q.z - z) <= 0) {
      const t = Math.abs(q.z - p.z) < 1e-12 ? 1 : (z - p.z) / (q.z - p.z);
      const y = Math.abs(p.y + t * (q.y - p.y));
      b = b == null ? y : Math.max(b, y);
    }
  }
  return b ?? 0;
}

const lerp = (a, b, t) => a + (b - a) * t;

/** Along a polyline sorted by key, the value of another key; clamped at the ends. */
function along(pts, key, val, at) {
  if (!pts.length) return null;
  if (at <= pts[0][key]) return pts[0][val];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (at >= a[key] && at <= b[key]) {
      const t = b[key] - a[key] < 1e-12 ? 0 : (at - a[key]) / (b[key] - a[key]);
      return lerp(a[val], b[val], t);
    }
  }
  return pts[pts.length - 1][val];
}

/**
 * @param {Array} planked  from plankedSections: transom, stations and fairing
 *   sections, stem - half sections on the mould line, build scale
 * @param {{plankShown?: number}} opts  plank thickness to put the outside at
 */
export function hullQuery(planked, opts = {}) {
  const plank = opts.plankShown ?? DEFAULT_PLANK;
  // The transom, or a double-ender's sternpost.
  const aft = planked.find((s) => s.station === 'TRANSOM' || s.station === 'STERNPOST') || null;
  const fore = planked.find((s) => s.station === 'STEM') || null;
  const inner = planked.filter((s) => s !== aft && s !== fore && s.points.length >= 2)
    .slice().sort((a, b) => a.x - b.x);

  const topOf = (s) => s.points.reduce((m, p) => (p.z > m.z ? p : m), s.points[0]);
  const xOf = (s, p) => (Number.isFinite(p.x) ? p.x : s.x);

  // The sheer, end to end: the top of every section, the transom's head and
  // the stem's head included.
  const sheer = [
    ...(aft ? [aft] : []), ...inner, ...(fore ? [fore] : []),
  ].map((s) => { const p = topOf(s); return { x: xOf(s, p), y: Math.abs(p.y), z: p.z }; })
    .sort((a, b) => a.x - b.x);

  /** Where an end stands at height z (the transom and stem both rake). */
  const endX = (end, z) => {
    if (!end) return null;
    const P = end.points.map((p) => ({ x: xOf(end, p), z: p.z, y: Math.abs(p.y) }))
      .sort((a, b) => a.z - b.z);
    return along(P, 'z', 'x', z);
  };
  const endY = (end, z) => {
    if (!end) return 0;
    const P = end.points.map((p) => ({ z: p.z, y: Math.abs(p.y) })).sort((a, b) => a.z - b.z);
    if (z > P[P.length - 1].z + 1e-9) return null;
    return along(P, 'z', 'y', z);
  };

  /** A section's half-breadth above its top, along its top run carried up (a few inches at most). */
  const sideAbove = (P, z) => {
    const pts = P.slice().sort((a, b) => a.z - b.z);
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    if (!a || z < b.z || z > b.z + 4 || b.z - a.z < 1e-9) return null;
    return Math.abs(b.y) + ((z - b.z) / (b.z - a.z)) * (Math.abs(b.y) - Math.abs(a.y));
  };

  /** Inside half-breadth at (x, z), or null where (x, z) is outside the boat. */
  function breadthAt(x, z) {
    // The stations bracketing x, with the ends standing where they are at z.
    const rows = inner.map((s) => ({ x: s.x, b: sectionBreadth(s.points, z), s }));
    if (aft) { const xa = endX(aft, z); if (xa != null) rows.unshift({ x: xa, b: endY(aft, z) }); }
    if (fore) { const xf = endX(fore, z); if (xf != null) rows.push({ x: xf, b: endY(fore, z) }); }
    rows.sort((a, b) => a.x - b.x);
    if (!rows.length || x < rows[0].x - 1e-9 || x > rows[rows.length - 1].x + 1e-9) return null;
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i], c = rows[i + 1];
      if (x >= a.x && x <= c.x) {
        let ab = a.b, cb = c.b;
        // Where the sheer climbs steeply, a height just under it here can be
        // over the top of the lower section either side. Still in the boat: so
        // carry that section's side on up, along its top run, rather than
        // calling the point outside (an inwale then hung plumb, off the planks).
        if ((ab == null || cb == null) && z <= along(sheer, 'x', 'z', x) + 1e-6) {
          if (ab == null && a.s) ab = sideAbove(a.s.points, z);
          if (cb == null && c.s) cb = sideAbove(c.s.points, z);
        }
        if (ab == null || cb == null) return null;
        const t = c.x - a.x < 1e-12 ? 0 : (x - a.x) / (c.x - a.x);
        return lerp(ab, cb, t);
      }
    }
    return rows[rows.length - 1].b;
  }

  /** The sheer at x, on the inside of the planking. */
  function sheerAt(x) {
    return { x, y: along(sheer, 'x', 'y', x), z: along(sheer, 'x', 'z', x) };
  }

  /** The inside bottom on the centreline at x - the top of the keel/hog line. */
  function keelAt(x) {
    const rows = inner.map((s) => ({ x: s.x, z: Math.min(...s.points.map((p) => p.z)) }));
    return along(rows, 'x', 'z', x);
  }

  /**
   * The side's lean at (x, z): the unit vector DOWN the side in the section
   * plane, as (dy, dz) with dy < 0 meaning it comes in towards the keel, and
   * the angle from upright. Measured over a short height so a knuckle at that
   * exact height does not decide it.
   */
  function sideAt(x, z, h = 1) {
    const b0 = breadthAt(x, z), b1 = breadthAt(x, z - h);
    if (b0 == null || b1 == null) return { dy: 0, dz: -1, flareDeg: 0 };
    const dy = b1 - b0, dz = -h;
    const len = Math.hypot(dy, dz);
    return { dy: dy / len, dz: dz / len, flareDeg: (Math.atan2(-dy, h) * 180) / Math.PI };
  }

  /** The sheer's direction in plan at x: d(half-breadth)/dx. */
  function sheerSlope(x, h = 1) {
    return (sheerAt(x + h).y - sheerAt(x - h).y) / (2 * h);
  }

  /** x where the inside sheer half-breadth first reaches b, from an end inwards. */
  function sheerWhereBreadth(b, from = 'fore') {
    const pts = from === 'fore' ? sheer.slice().reverse() : sheer;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1];
      if ((p.y - b) * (q.y - b) <= 0 && Math.abs(q.y - p.y) > 1e-12) {
        return lerp(p.x, q.x, (b - p.y) / (q.y - p.y));
      }
    }
    return null;
  }

  /** x reached by walking `dist` along the sheer (3D) from an end. */
  function sheerWalk(dist, from = 'fore') {
    const pts = from === 'fore' ? sheer.slice().reverse() : sheer;
    let acc = 0;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1];
      const d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
      if (acc + d >= dist) return lerp(p.x, q.x, (dist - acc) / d);
      acc += d;
    }
    return pts[pts.length - 1].x;
  }

  /** The sheer between two x's, resampled every `step` inches of x. */
  function sheerBetween(x0, x1, step = 2) {
    const n = Math.max(2, Math.ceil(Math.abs(x1 - x0) / step) + 1);
    return Array.from({ length: n }, (_, i) => sheerAt(lerp(x0, x1, i / (n - 1))));
  }

  const xs = sheer.map((p) => p.x);
  return {
    plank, sheer, inner, aft, fore,
    xMin: Math.min(...xs), xMax: Math.max(...xs),
    breadthAt, sheerAt, keelAt, sideAt, sheerSlope, sheerWhereBreadth, sheerWalk, sheerBetween,
    endX: (which, z) => endX(which === 'aft' ? aft : fore, z),
  };
}
