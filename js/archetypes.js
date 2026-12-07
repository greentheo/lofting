// Starting hulls from numbers (DESIGN-SPEC.md 8.2): our own parametric lines,
// never traced from anyone's plan.
//
// Each archetype writes a project the way a traced one is: a profile and a
// half-breadth view, calibrated one pixel to the inch, with the curves laid on
// them as if traced. Everything downstream - lofting, planking, the outfit,
// the build checks, the Float tab - then treats it like any other plan, and
// the Scale tab can stretch it.
//
// A — the FLAT-BOTTOM SKIFF: a bottom flat across, rockered fore and aft,
// sides flaring out to the sheer, a raked transom and a raked stem. Its dory
// cousin is narrower on the bottom, with more flare and more sheer.

import { Project } from './model.js';

const PROFILE_Y = 1000, PLAN_Y = 2000;               // where each view's axis sits on the virtual sheet

/** A smooth hump: 0 at the ends of [a, b], 1 at m, as a power curve each side. */
function bell(x, a, m, b, pa = 2, pb = 2) {
  if (x <= m) return 1 - Math.abs((m - x) / (m - a)) ** pa;
  return 1 - Math.abs((x - m) / (b - m)) ** pb;
}

export const SKIFF = {
  length: 168,          // stem to transom along the chine, inches
  beam: 56,             // at the sheer, widest
  bottom: 40,           // the bottom's width at the chine, widest
  depth: 20,            // chine to sheer amidships
  rockerBow: 11,        // the chine's rise at the stem above its lowest point
  rockerAft: 2,         // and at the transom
  springBow: 7,         // the sheer's rise at the stem above its lowest point
  springAft: 3,
  transom: 0.72,        // the transom's breadth, a fraction of the widest
  stemRake: 10,         // the stem leans forward this far, chine to sheer
  transomRake: 6,       // the transom leans aft this far
  stations: 8,          // spaces between stations
};

export const DORY = { ...SKIFF, beam: 54, bottom: 30, depth: 21, springBow: 10, springAft: 5, transom: 0.5,
                      stemRake: 10, transomRake: 8, rockerBow: 9, rockerAft: 3, stations: 10 };

/**
 * Lines for a flat-bottom skiff (or dory), as functions of x from the transom.
 * Heights from the baseline; the bottom's lowest point is 2″ up.
 */
export function skiffLines(o = SKIFF) {
  const L = o.length, xm = 0.42 * L;                 // the chine's widest and lowest, a little aft of middle
  const chineH = (x) => 2 + (x <= xm ? o.rockerAft * ((xm - x) / xm) ** 2 : o.rockerBow * ((x - xm) / (L - xm)) ** 2.2);
  const sheerLow = 0.55 * L;
  const sheerH = (x) => 2 + o.depth + (x <= sheerLow ? o.springAft * ((sheerLow - x) / sheerLow) ** 2
    : o.springBow * ((x - sheerLow) / (L + o.stemRake - sheerLow)) ** 2);
  // Plan: full at xm, the transom's fraction aft, to nothing at the stem.
  const t = o.transom;
  const plan = (x, end) => (x <= xm ? t + (1 - t) * bell(x, 0, xm, end, 2, 2) : Math.max(0, bell(x, 0, xm, end, 2, 1.6)));
  const chineB = (x) => (o.bottom / 2) * Math.max(0, plan(x, L));
  const sheerB = (x) => (o.beam / 2) * Math.max(0, plan(x, L + o.stemRake));
  return { L, xm, chineH, sheerH, chineB, sheerB };
}

/** The project: views, stations and the curves laid on them. */
export function flatSkiff(opts = {}, name = 'Flat-bottom skiff') {
  const o = { ...SKIFF, ...opts };
  const ln = skiffLines(o);
  const p = new Project({ name: `${name}, ${Math.round(o.length / 12)}′` });
  const prof = p.views.find((v) => v.type === 'profile');
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  prof.calibration.origin = [0, PROFILE_Y]; prof.calibration.xRef = [1000, PROFILE_Y]; prof.calibration.xRefDist = 1000;
  plan.calibration.origin = [0, PLAN_Y]; plan.calibration.xRef = [1000, PLAN_Y]; plan.calibration.xRefDist = 1000;
  const n = o.stations;
  // The last station a space short of the stem: the stem itself is the end.
  // And a half station in the last bay, where the flare twists hardest into the stem.
  p.setStations([...Array.from({ length: n }, (_, i) => ({ name: String(i), x: (i * ln.L) / n })),
                 { name: `${n - 1}½`, x: ((n - 0.5) * ln.L) / n }]);
  const pr = (x, h) => [x, PROFILE_Y - h], pl = (x, b) => [x, PLAN_Y - b];
  const run = (a, b, k) => Array.from({ length: k + 1 }, (_, i) => a + ((b - a) * i) / k);
  const add = (view, curveName, pts) => Object.assign(p.addCurve(view.id, curveName), { points: pts });
  // Traced a little past each end, the way a hand-traced curve runs into the stem and transom.
  const xs = run(-2, ln.L, 84);
  const xsS = run(-o.transomRake - 1, ln.L + o.stemRake, 90);
  add(prof, 'Sheer', xsS.map((x) => pr(x, ln.sheerH(x))));
  add(prof, 'Chine', xs.map((x) => pr(x, ln.chineH(x))));
  // Flat across: the bottom's centreline at the chine's height. Not called a
  // keel: a flat-bottom skiff has no keel timber or hog for the bottom to land on.
  add(prof, 'Bottom centreline', xs.map((x) => pr(x, ln.chineH(x))));
  add(plan, 'Sheer', xsS.map((x) => pl(x, ln.sheerB(x))));
  add(plan, 'Chine', xs.map((x) => pl(x, ln.chineB(x))));
  // The stem, chine to sheer; the transom, raked aft.
  const zc = ln.chineH(ln.L), zs = ln.sheerH(ln.L + o.stemRake);
  add(prof, 'Stem', run(0, 1, 8).map((s) => pr(ln.L + o.stemRake * s, zc + (zs - zc) * s)));
  const zt0 = ln.chineH(0), zt1 = ln.sheerH(-o.transomRake);
  add(prof, 'Transom', run(0, 1, 6).map((s) => pr(-o.transomRake * s, zt0 + (zt1 - zt0) * s)));
  p.output = { ...p.output, bottomStrakes: 1, sideStrakes: o.sideStrakes || 1, lap: 0, plankThickness: o.plank || 0.375 };
  // A usual outfit, the thwart at a rowing height for this depth (about 7″ under the sheer).
  const seat = Math.round(Math.max(9, o.depth - 7));
  p.features = [
    { type: 'gunwales', enabled: true, params: {} },
    { type: 'breasthook', enabled: true, params: {} },
    { type: 'quarterKnees', enabled: true, params: {} },
    { type: 'thwarts', enabled: true, params: { seats: [{ name: 'Centre thwart', x: null, height: seat }] } },
  ];
  return p;
}

/**
 * The type at another length: beam, depth and the curves' rises go as the
 * square root (a 10′ skiff is not a 14′ one shrunk), and the stations stay
 * about as far apart as on the 14-footer, so a long boat gets more of them.
 */
export function sized(base, feet) {
  const L = feet * 12, k = L / base.length, r = Math.sqrt(k);
  const o = { ...base, length: L };
  for (const key of ['beam', 'bottom', 'depth', 'rockerBow', 'rockerAft', 'springBow', 'springAft', 'stemRake', 'transomRake']) o[key] = base[key] * r;
  o.stations = Math.max(base.stations, Math.round(base.stations * k));
  return o;
}

export const ARCHETYPES = {
  skiff: { name: 'Flat-bottom skiff', defaults: SKIFF, feet: [10, 18],
           make: (o = {}, feet) => flatSkiff(feet ? { ...sized(SKIFF, feet), ...o } : o, 'Flat-bottom skiff') },
  dory: { name: 'Dory', defaults: DORY, feet: [12, 18],
          make: (o = {}, feet) => flatSkiff({ ...(feet ? sized(DORY, feet) : DORY), ...o }, 'Dory') },
};
