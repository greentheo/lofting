// Trim, heel, swamped and capsized (phases 3 and 4).
//
// hydro.js floats the hull level and says where the weight would have to be.
// Now the weight has a centre (mass.js), so the boat is floated where it IS:
//
//   trim      sink and trim it until it displaces its weight with the centre of
//             buoyancy right under the centre of gravity, fore and aft;
//   heel      tip it, at that trim, and at each angle find the waterline that
//             still displaces its weight; the righting arm GZ is how far the
//             buoyancy acts outboard of the weight. GM, the initial stiffness,
//             is GZ's slope at upright. An open boat's curve ends where the
//             water comes over the low gunwale: the downflooding angle;
//   swamped   full of water: what holds it up is the air in the tanks and the
//             wood itself. Floated level with the crew aboard, the sheer has to
//             stay clear of the water to bail it out (DESIGN-SPEC 4.4);
//   capsized  upside down, the crew in the water floating themselves: the air
//             and the wood have to be more than everything that sinks.
//
// Sections are hydro.js's: half sections on the hull lines, keel to sheer, the
// transom and stem as raked ends. For heel each is mirrored into the whole
// section and closed straight across the top at the sheer; clipping that by
// the tilted water plane gives the immersed area and its centre.
//
// Units: inches, pounds; density in lb/ft^3.

import { WATER, endX } from './hydro.js';

const IN3_PER_FT3 = 1728;

/** The whole section (port and starboard), closed across at the sheer. */
export function fullSection(pts) {
  const port = pts.map((p) => ({ y: Math.abs(p.y), z: p.z }));
  const stbd = port.filter((p, i) => i > 0 || p.y > 1e-9).map((p) => ({ y: -p.y, z: p.z }));
  return [...port.slice().reverse(), ...stbd];
}

/** The part of a polygon with y*s + z*c <= T. */
function clip(poly, s, c, T) {
  const out = [];
  const h = (p) => p.y * s + p.z * c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const hp = h(p), hq = h(q);
    if (hp <= T) out.push(p);
    if ((hp <= T) !== (hq <= T)) {
      const t = (T - hp) / (hq - hp);
      out.push({ y: p.y + t * (q.y - p.y), z: p.z + t * (q.z - p.z) });
    }
  }
  return out;
}

function props(poly) {
  let a = 0, my = 0, mz = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const cr = p.y * q.z - q.y * p.z;
    a += cr; my += (p.y + q.y) * cr; mz += (p.z + q.z) * cr;
  }
  a /= 2;
  if (Math.abs(a) < 1e-12) return { A: 0, yc: 0, zc: 0 };
  return { A: Math.abs(a), yc: my / (6 * a), zc: mz / (6 * a) };
}

/**
 * Sections made ready once: whole polygons, their x, and their sheer points.
 * @param {Array<{x, points, end?}>} sections  from hullSections
 */
export function prepareHull(sections) {
  const keel = Math.min(...sections.flatMap((s) => s.points.map((p) => p.z)));
  return {
    keel,
    rows: sections.filter((s) => s.points.length >= 2).map((s) => {
      const top = s.points[s.points.length - 1];
      return { s, poly: fullSection(s.points), end: s.end,
               sheer: { x: Number.isFinite(top.x) ? top.x : s.x, y: Math.abs(top.y), z: top.z } };
    }),
  };
}

/**
 * Volume below a water plane, and its centre. The plane, in a section at x,
 * is  y sin(heel) + z cos(heel) = T + slope (x - xref)  - heeled to
 * starboard for a positive angle, bow down for a positive slope.
 */
export function immersed(hull, { T, slope = 0, xref = 0, heel = 0 }) {
  const s = Math.sin(heel), c = Math.cos(heel);
  const mid = (hull.keel + T) / 2;
  const rows = hull.rows.map((r) => {
    const x = r.end ? endX(r.s, Math.max(hull.keel, mid)) : r.s.x;
    const P = props(clip(r.poly, s, c, T + slope * (x - xref)));
    return { x, ...P };
  }).sort((a, b) => a.x - b.x);
  let V = 0, Mx = 0, My = 0, Mz = 0;
  for (let i = 0; i + 1 < rows.length; i++) {
    const p = rows[i], q = rows[i + 1];
    const dx = q.x - p.x;
    if (dx <= 0) continue;
    V += ((p.A + q.A) / 2) * dx;
    // Area varies linearly across a bay, so x times area is quadratic: exact.
    Mx += (dx * (p.A * (2 * p.x + q.x) + q.A * (p.x + 2 * q.x))) / 6;
    My += ((p.A * p.yc + q.A * q.yc) / 2) * dx;
    Mz += ((p.A * p.zc + q.A * q.zc) / 2) * dx;
  }
  return V > 1e-9 ? { V, x: Mx / V, y: My / V, z: Mz / V } : { V: 0, x: null, y: null, z: null };
}

/** T for which a volume function reaches V (it only grows with T). */
function solveT(vol, V, lo, hi) {
  if (vol(hi) < V) return null;
  for (let i = 0; i < 50; i++) {
    const m = (lo + hi) / 2;
    if (vol(m) < V) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/** The plane's height range over the whole hull, for any heel. */
function span(hull) {
  const r = Math.max(...hull.rows.flatMap((q) => q.poly.map((p) => Math.hypot(p.y, p.z))));
  return [-r - 1, r + 1];
}

/**
 * Sink and trim until `support` holds up W with its centre under xg.
 * @param support (T, slope) => {V, x}  volume and its centre at that plane
 */
function trimFor(support, W, xg, rho, lo, hi) {
  const V = (W * IN3_PER_FT3) / rho;
  const at = (slope) => {
    const T = solveT((t) => support(t, slope).V, V, lo, hi);
    return T == null ? null : { T, slope, ...support(T, slope) };
  };
  let a = -0.2, b = 0.2;
  let fa = at(a), fb = at(b);
  if (!fa || !fb) {
    const level = at(0);
    return level;                                          // sinks, or only floats near level
  }
  if (fa.x > xg) return fa;                                // cannot trim far enough: stays at the limit
  if (fb.x < xg) return fb;
  let best = null;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    const fm = at(m);
    if (!fm) break;
    best = fm;
    if (fm.x < xg) a = m; else b = m;
  }
  return best;
}

/** The least height of the sheer above a water plane, and where. */
function freeboard(hull, T, slope, xref) {
  let best = null;
  for (const r of hull.rows) {
    const f = r.sheer.z - (T + slope * (r.sheer.x - xref));
    if (!best || f < best.f) best = { f, x: r.sheer.x };
  }
  return best;
}

/** Ends of the hull, for drafts and trim. */
function ends(hull) {
  const xs = hull.rows.map((r) => r.sheer.x);
  return { aft: Math.min(...hull.rows.map((r) => r.s.x), ...xs), fore: Math.max(...hull.rows.map((r) => r.s.x), ...xs) };
}

/**
 * Float the hull at weight W with its centre of gravity at g.x, free to trim.
 * @returns {null | {T, slope, V, lcb, displacement, freeboard, freeboardAt, trim, trimDeg, swamped}}
 */
export function floatTrimmed(hull, W, g, opts = {}) {
  const rho = WATER[opts.water || 'fresh'];
  const [lo, hi] = span(hull);
  const support = (T, slope) => immersed(hull, { T, slope, xref: g.x });
  const r = trimFor(support, W, g.x, rho, lo, hi);
  if (!r) return { swamped: true, sinks: true };
  const fb = freeboard(hull, r.T, r.slope, g.x);
  const e = ends(hull);
  return {
    T: r.T, slope: r.slope, xref: g.x, V: r.V, lcb: r.x, displacement: (r.V / IN3_PER_FT3) * rho,
    draft: r.T - hull.keel,
    freeboard: fb.f, freeboardAt: fb.x,
    // Bow down across the length of the boat, in inches; + is down by the bow.
    trim: r.slope * (e.fore - e.aft), trimDeg: (Math.atan(r.slope) * 180) / Math.PI,
    swamped: fb.f < 0,
  };
}

/**
 * The righting arm at each heel, at the trim found upright.
 * @param g  {x, z} centre of gravity
 * @param float  from floatTrimmed (its slope)
 * @returns {{curve: [{deg, gz, flooded}], gm, downflood}}
 */
export function heelCurve(hull, W, g, float, opts = {}) {
  const rho = WATER[opts.water || 'fresh'];
  const V = (W * IN3_PER_FT3) / rho;
  const [lo, hi] = span(hull);
  const slope = float?.slope || 0;
  const flood = opts.flood?.length ? opts.flood : hull.rows.map((r) => r.sheer);
  const at = (deg) => {
    const heel = (deg * Math.PI) / 180;
    const T = solveT((t) => immersed(hull, { T: t, slope, xref: g.x, heel }).V, V, lo, hi);
    if (T == null) return null;
    const B = immersed(hull, { T, slope, xref: g.x, heel });
    const gz = -B.y * Math.cos(heel) + (B.z - g.z) * Math.sin(heel);
    // Water over the low (starboard) gunwale anywhere along the boat? Or, decked,
    // over the coaming (opts.flood: the points where water first gets in).
    const s = Math.sin(heel), c = Math.cos(heel);
    const flooded = flood.some((q) => -Math.abs(q.y) * s + q.z * c < T + slope * (q.x - g.x));
    return { deg, gz, flooded, T, B: { x: B.x, y: B.y, z: B.z } };
  };
  const step = opts.step || 5, max = opts.max || 90;
  const curve = [];
  for (let d = 0; d <= max + 1e-9; d += step) {
    const p = at(d);
    if (p) curve.push(p);
  }
  // Where the water first comes over the gunwale, to a tenth of a degree.
  let downflood = null;
  const i = curve.findIndex((p) => p.flooded);
  if (i === 0) downflood = 0;
  else if (i > 0) {
    let a = curve[i - 1].deg, b = curve[i].deg;
    for (let k = 0; k < 12; k++) {
      const m = (a + b) / 2;
      const p = at(m);
      if (p && p.flooded) b = m; else a = m;
    }
    downflood = (a + b) / 2;
  }
  const small = at(1);
  const gm = small ? small.gz / Math.sin(Math.PI / 180) : null;
  return { curve, gm, downflood, at };
}

/**
 * The heel at which a weight w moved out by d inches is balanced by the hull:
 * GZ(heel) = (w d / W) cos(heel). Null if the hull never balances it before
 * the end of the curve.
 */
export function heelUnder(curveInfo, W, w, d) {
  const arm = (deg) => ((w * d) / W) * Math.cos((deg * Math.PI) / 180);
  const pts = curveInfo.curve;
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i], q = pts[i + 1];
    const fp = p.gz - arm(p.deg), fq = q.gz - arm(q.deg);
    if (fp <= 0 && fq > 0) {
      let a = p.deg, b = q.deg;
      for (let k = 0; k < 14; k++) {
        const m = (a + b) / 2;
        const r = curveInfo.at(m);
        if (r && r.gz - arm(m) > 0) b = m; else a = m;
      }
      return (a + b) / 2;
    }
  }
  return null;
}

// ─── full of water, and upside down ──────────────────────────────────────

/**
 * A tank's volume below a water plane, from its table of slices: each slice
 * dx long at x, with the cumulative inside area up to each height zs[k].
 */
export function tankBelow(tank, T, slope = 0, xref = 0) {
  let V = 0, Mx = 0;
  for (const sl of tank.slices) {
    const z = Math.min(tank.top, T + slope * (sl.x - xref));
    const a = cumAt(sl, z);
    V += a * sl.dx; Mx += a * sl.dx * sl.x;
  }
  return { V, Mx };
}

function cumAt(sl, z) {
  const { zs, cum } = sl;
  if (!zs.length || z <= zs[0]) return 0;
  if (z >= zs[zs.length - 1]) return cum[cum.length - 1];
  const k = Math.min(zs.length - 2, Math.floor((z - zs[0]) / (zs[1] - zs[0])));
  const t = (z - zs[k]) / (zs[k + 1] - zs[k]);
  return cum[k] + t * (cum[k + 1] - cum[k]);
}

/**
 * Swamped: the hull full of water, held up by the tanks' air and the wood.
 * Floated free to trim, crew aboard at full weight (the cautious case: a
 * person sitting in a swamped boat is partly held up by the water too).
 *
 * @param tanks  [{slices, top, volume}]  sealed air (foam counts the same)
 * @param wood   [{volume, x, z}]  in^3, from mass.js items
 * @param W      everything aboard, lb;  g  its centre
 */
export function swamped(hull, tanks, wood, W, g, opts = {}) {
  const rho = WATER[opts.water || 'fresh'];
  const support = (T, slope) => {
    let V = 0, Mx = 0;
    for (const t of tanks) { const r = tankBelow(t, T, slope, g.x); V += r.V; Mx += r.Mx; }
    for (const q of wood) {
      if (q.z < T + slope * (q.x - g.x)) { V += q.volume; Mx += q.volume * q.x; }
    }
    return { V, x: V > 0 ? Mx / V : g.x };
  };
  const most = support(1e6, 0).V;
  const lift = (most / IN3_PER_FT3) * rho;
  if (lift < W) return { sinks: true, lift, short: W - lift };
  const [lo, hi] = span(hull);
  const r = trimFor(support, W, g.x, rho, lo, hi + 1e5);
  if (!r) return { sinks: true, lift, short: 0 };
  const fb = freeboard(hull, r.T, r.slope, g.x);
  const e = ends(hull);
  return { sinks: false, lift, T: r.T, slope: r.slope, freeboard: fb.f, freeboardAt: fb.x,
           trim: r.slope * (e.fore - e.aft), trimDeg: (Math.atan(r.slope) * 180) / Math.PI };
}

/**
 * Capsized: does it stay up? The air in the tanks and the wood's own volume,
 * against everything that sinks - the whole boat with glue, paint and
 * fastenings, and any gear that stays with it. The crew float themselves.
 */
export function capsized(tanks, wood, Wboat, opts = {}) {
  const rho = WATER[opts.water || 'fresh'];
  const air = tanks.reduce((s, t) => s + t.volume, 0);
  const timber = wood.reduce((s, q) => s + q.volume, 0);
  const lift = ((air + timber) / IN3_PER_FT3) * rho;
  const sinking = Wboat + (opts.gear || 0);
  return { lift, airLift: (air / IN3_PER_FT3) * rho, woodLift: (timber / IN3_PER_FT3) * rho,
           sinking, spare: lift - sinking, floats: lift > sinking };
}

/** Tank air needed, in cubic feet, to hold up `short` more pounds. */
export const cubicFeetFor = (lb, water = 'fresh') => lb / WATER[water];
