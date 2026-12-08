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

// C — the NORDIC DOUBLE-ENDER (a færing type): a keel, a curved stem and
// sternpost rising high at the ends, and four broad lapstrakes a side whose
// lines sweep up into both ends.

export const FAERING = {
  length: 204,          // along the keel, sternpost foot to stem foot, inches
  beam: 54,             // at the sheer, widest
  depth: 17,            // rabbet to sheer amidships
  rocker: 3,            // the rabbet's rise at each end above amidships
  spring: 13,           // the sheer's rise at the stem and post heads
  rakeFore: 16,         // the stem's head this far forward of its foot
  rakeAft: 15,          // the post's head this far aft of its foot
  lands: [0.2, 0.45, 0.72],   // each plank line, a fraction of the way rabbet to sheer
  flare: 0.6,           // the section: half-breadth goes as height^flare (a V at the keel, flaring out)
  stations: 8,
};

/**
 * Lines for a double-ender, as functions of x from the sternpost's foot.
 * Every line - rabbet, plank lines, sheer - is a fraction h of the way from
 * the rabbet up to the sheer, and ends on the stem and the post where those,
 * drawn through the same fractions, meet it. So the lines and the ends agree
 * by construction, as a faired plan's do.
 */
export function faeringLines(o = FAERING) {
  const L = o.length, xm = L / 2;
  const keelZ = (x) => 2 + o.rocker * ((x - xm) / xm) ** 2;
  const reach = xm + Math.max(o.rakeFore, o.rakeAft);
  const sheerZ = (x) => 2 + o.depth + o.spring * Math.abs((x - xm) / reach) ** 2.4;
  const at = (x, h) => keelZ(x) + (sheerZ(x) - keelZ(x)) * h;
  // The ends: leave the keel running fore and aft, round up to the head.
  const bend = (h) => 1 - (1 - h) ** 2;
  const foreX = (h) => L + o.rakeFore * bend(h), aftX = (h) => -o.rakeAft * bend(h);
  // Each line's half-breadth: the section's width at its height amidships,
  // narrowing to nothing at its ends. The low lines are finer.
  const half = (h, x) => {
    const a = aftX(h), f = foreX(h);
    if (x <= a || x >= f) return 0;
    const u = (x - a) / (f - a);
    return (o.beam / 2) * h ** o.flare * Math.sin(Math.PI * u) ** (0.55 + 0.35 * (1 - h));
  };
  return { L, xm, keelZ, sheerZ, at, foreX, aftX, half };
}

/**
 * A double-ender written as a project: the færing, and the paddle craft built
 * on the same lines. `style` says how it is built:
 *   centreline  the profile's bottom line: 'Keel / rabbet' (a keel timber the
 *               garboards land on) or 'Bottom centreline' (stitch-and-glue: the
 *               bottom panels meet each other, no timber)
 *   names       the plank lines, lowest first
 *   lap, plank  the plank lap (0 = edge to edge) and thickness
 *   features    the outfit it comes with
 */
function doubleEnder(o, name, style) {
  const ln = faeringLines(o);
  const p = new Project({ name: `${name}, ${Math.round(o.length / 12)}′` });
  const prof = p.views.find((v) => v.type === 'profile');
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  for (const [v, y] of [[prof, PROFILE_Y], [plan, PLAN_Y]]) {
    v.calibration.origin = [0, y]; v.calibration.xRef = [1000, y]; v.calibration.xRefDist = 1000;
  }
  const n = o.stations, sp = ln.L / n;
  // Inside both ends; a half station in each end bay, where the planks twist hardest.
  p.setStations([{ name: '½', x: sp / 2 },
                 ...Array.from({ length: n - 1 }, (_, i) => ({ name: String(i + 1), x: (i + 1) * sp })),
                 { name: `${n - 1}½`, x: ln.L - sp / 2 }]);
  const pr = (x, h) => [x, PROFILE_Y - h], pl = (x, b) => [x, PLAN_Y - b];
  const run = (a, b, k) => Array.from({ length: k + 1 }, (_, i) => a + ((b - a) * i) / k);
  const add = (view, curveName, pts) => Object.assign(p.addCurve(view.id, curveName), { points: pts });
  // The centreline first, then each plank line, then the sheer: the order up the section.
  add(prof, style.centreline, run(-1, ln.L + 1, 90).map((x) => pr(x, ln.keelZ(x))));
  o.lands.forEach((h, i) => {
    const a = ln.aftX(h), f = ln.foreX(h);
    const nm = style.names[i] || `Line ${i + 1}`;
    // In profile a little past each end, as a traced line runs into the stem;
    // in plan to the ends, where it has closed to nothing.
    // A plank line is a landing: the plank edges are drawn on the plan.
    Object.assign(add(prof, nm, run(a - 1, f + 1, 90).map((x) => pr(x, ln.at(x, h)))), { landing: true });
    Object.assign(add(plan, nm, run(a, f, 90).map((x) => pl(x, ln.half(h, x)))), { landing: true });
  });
  const a1 = ln.aftX(1), f1 = ln.foreX(1);
  add(prof, 'Sheer', run(a1 - 1, f1 + 1, 100).map((x) => pr(x, ln.sheerZ(x))));
  add(plan, 'Sheer', run(a1, f1, 100).map((x) => pl(x, ln.half(1, x))));
  // The stem and the sternpost through the same fractions, foot to head.
  const hs = run(0, 1, 24);
  add(prof, 'Stem', hs.map((h) => pr(ln.foreX(h), ln.at(ln.foreX(h), h))));
  add(prof, 'Sternpost', hs.map((h) => pr(ln.aftX(h), ln.at(ln.aftX(h), h))));
  p.output = { ...p.output, bottomStrakes: 1, sideStrakes: 1, lap: style.lap, lapEdge: 'upper',
               plankThickness: o.plank || style.plank, ...(style.output || {}) };
  p.features = style.features(o);
  return p;
}

/** The færing: four broad lapstrakes on a keel, stem and sternpost. */
export function faering(opts = {}, name = 'Færing') {
  const o = { ...FAERING, ...opts };
  return doubleEnder(o, name, {
    centreline: 'Keel / rabbet', names: ['Garboard', 'Second', 'Third'], lap: 0.75, plank: 0.375,
    features: (q) => [
      { type: 'gunwales', enabled: true, params: {} },
      { type: 'breasthook', enabled: true, params: {} },
      { type: 'thwarts', enabled: true, params: { seats: [{ name: 'Centre thwart', x: null, height: Math.round(Math.max(8, q.depth - 7)) }] } },
      // Framed the færing way: sawn frames fitted to the planked shell between the moulds.
      { type: 'sawnFrames', enabled: true, params: {} },
    ],
  });
}

// D — PADDLE CRAFT: a canoe and a kayak, stitch-and-glue. Multi-chine ply
// panels butted edge to edge (no laps), wired together and glued with a fillet
// inside and glass over the seams. Double-ended on the same lines as the
// færing, but with no keel timber: the two bottom panels meet each other on the
// centreline. Narrow and low, so stability is the number that matters.

export const CANOE = {
  length: 192,          // 16′, along the bottom, end to end
  beam: 36,             // at the gunwale
  depth: 13,            // bottom to gunwale amidships
  rocker: 2,            // the bottom's rise at each end: turns easier, tracks less
  spring: 8,            // the sheer's rise at the ends
  rakeFore: 5, rakeAft: 5,
  lands: [0.1, 0.42],   // two chines a side: bottom, bilge and side panels
  flare: 0.12,          // a flat-ish bottom turning up hard at the bilge: GM about 3″ with two seated
  stations: 8,
  plank: 0.25,          // 6 mm ply
};

export const KAYAK = {
  length: 192,
  beam: 25,             // at the sheer, where the deck meets the hull: a touring kayak
  depth: 10,            // bottom to sheer amidships
  rocker: 1.5,
  spring: 3,
  rakeFore: 9, rakeAft: 5,   // a long raked bow, a shorter stern
  lands: [0.3, 0.65],
  flare: 0.25,          // GM about 1¾″ with the paddler in: tender, as a kayak is
  stations: 8,
  plank: 0.16,          // 4 mm ply
};

const STITCH = { centreline: 'Bottom centreline', names: ['Chine', 'Upper chine'], lap: 0,
                 // No keel timber; the stem and post are inner stems laminated to the panels' ends.
                 output: { backboneThickness: 0.5 } };

/** A stitch-and-glue open canoe: two seats, a yoke amidships. */
export function canoe(opts = {}, name = 'Canoe') {
  const o = { ...CANOE, ...opts };
  return doubleEnder(o, name, { ...STITCH, plank: 0.25,
    output: { ...STITCH.output, hydro: { propulsion: 'paddle', crew: 350 } }, features: (q) => {
    const seat = Math.round(Math.max(7, q.depth - 4)), L = q.length;
    return [
      { type: 'gunwales', enabled: true, params: {} },
      { type: 'breasthook', enabled: true, params: {} },
      { type: 'thwarts', enabled: true, params: { width: 5, riser: true, seats: [
        // Two paddlers, half the crew on each seat; the yoke amidships carries
        // her on your shoulders, a couple of inches under the gunwale.
        { name: 'Stern seat', x: Math.round(0.14 * L), height: seat, crew: 0.5 },
        { name: 'Yoke', x: Math.round(0.5 * L), height: Math.floor(q.depth - 2.5) },
        { name: 'Bow seat', x: Math.round(0.8 * L), height: seat, crew: 0.5 },
      ] } },
    ];
  } });
}

/** A stitch-and-glue sea kayak: decked fore and aft, a coaming round the cockpit. */
export function kayak(opts = {}, name = 'Kayak') {
  const o = { ...KAYAK, ...opts };
  return doubleEnder(o, name, { ...STITCH, plank: 0.16,
    output: { ...STITCH.output, hydro: { propulsion: 'paddle', crew: 200 } }, features: (q) => {
    const cockpit = 16, L = q.length;
    return [
      // Sheer clamps inside only: the deck covers the sheer, so no outwale.
      { type: 'gunwales', enabled: true, params: { outwale: false, inwaleW: 0.75, inwaleH: 0.75 } },
      // A kayak deck: high crown, 4 mm ply, fore and aft decks meeting the side
      // decks round a cockpit about 16″ wide and 32″ long, aft of amidships.
      { type: 'deck', enabled: true, params: {
        fore: true, aft: true, side: true, foreTo: Math.round(0.5 * L + 6), aftTo: Math.round(0.5 * L - 26),
        width: Math.max(2, Math.round((q.beam - cockpit) / 2 * 4) / 4), camber: 1.25,
        plyThickness: 0.16, beamSpacing: 14, beamDepth: 1, beamThick: 0.75, coaming: 1.5 } },
    ];
  } });
}

/** A paddle craft at another length: beam and depth stay (a paddler is a paddler), the ends scale. */
function sizedPaddle(base, feet) {
  const L = feet * 12, k = L / base.length;
  const o = { ...base, length: L };
  for (const key of ['rakeFore', 'rakeAft', 'rocker']) o[key] = base[key] * Math.sqrt(k);
  o.stations = Math.max(6, Math.round(base.stations * k));
  return o;
}

// E — the OUTBOARD SKIFF / RUNABOUT: a ply V-bottom with deadrise. The two
// bottom panels land on a keel on the centreline and meet the sides at a hard
// chine; the deadrise is shallow aft, where she planes, and deepens forward
// into a fine entry. A raked transom for an outboard, or an inboard electric.

export const RUNABOUT = {
  length: 192,          // 16′ along the keel, transom to stem foot
  beam: 74,             // at the sheer, widest
  chineBeam: 62,        // at the chine, widest
  depth: 26,            // keel to sheer amidships
  springBow: 7, springAft: 0,
  transom: 0.88,        // the transom's breadth at the sheer, a fraction of the widest
  transomChine: 0.86,   // and at the chine
  deadrise: 12,         // degrees, at the transom: the planing bottom
  forefoot: 14,         // the keel's rise at the stem foot above the run aft
  chineAtStem: 0.16,    // the chine meets the stem this fraction of the way up it
  stemRake: 16,         // the stem's head this far forward of its foot
  transomRake: 5,       // the transom leans aft this far, keel to top (about 12°: an outboard's angle)
  transomHeight: 24,    // keel to the transom's top: notched to 20″ for a long-shaft outboard, a well inside
  stations: 8,
  plank: 0.375,
};

/**
 * Lines for a V-bottom runabout, as functions of x from the transom.
 * Heights from the baseline; the keel's run aft is 2″ up.
 */
export function runaboutLines(o = RUNABOUT) {
  const L = o.length, xr = 0.5 * L;                  // the keel runs straight aft of here
  const keelZ = (x) => 2 + (x <= xr ? 0 : o.forefoot * ((x - xr) / (L - xr)) ** 2.2);
  const sheerLow = 0.45 * L;
  // The transom top sits at its height; the sheer rises from it to amidships
  // and on to the bow.
  const zt = 2 + o.transomHeight;
  const zMid = 2 + o.depth;
  const sheerZ = (x) => (x <= sheerLow
    ? zMid + (zt + o.springAft - zMid) * ((sheerLow - x) / (sheerLow + o.transomRake)) ** 1.6
    : zMid + o.springBow * ((x - sheerLow) / (L + o.stemRake - sheerLow)) ** 2);
  // The stem, foot to head: a forefoot rounding up into a raked stem.
  const zFoot = keelZ(L), zHead = sheerZ(L + o.stemRake);
  const stemX = (f) => L + o.stemRake * (1 - (1 - f) ** 1.8);
  const stemZ = (f) => zFoot + (zHead - zFoot) * f;
  const xc = stemX(o.chineAtStem), zc = stemZ(o.chineAtStem);
  const xm = 0.4 * L;
  const plan = (x, end, t) => (x <= xm ? t + (1 - t) * bell(x, 0, xm, end, 2, 2) : Math.max(0, bell(x, 0, xm, end, 2, 1.5)));
  const chineB = (x) => (o.chineBeam / 2) * Math.max(0, plan(x, xc, o.transomChine));
  const sheerB = (x) => (o.beam / 2) * Math.max(0, plan(x, L + o.stemRake, o.transom));
  // The chine's height: the deadrise aft, carried forward level, then rising
  // to meet the stem where it should.
  const tanT = Math.tan((o.deadrise * Math.PI) / 180);
  const xs = 0.35 * L;
  const chineZ = (x) => {
    const base = keelZ(x) + chineB(x) * tanT;
    if (x <= xs) return base;
    const u = Math.min(1, (x - xs) / (xc - xs));
    return base + (zc - base) * u ** (o.chineRise ?? 2);
  };
  return { L, keelZ, sheerZ, chineB, sheerB, chineZ, stemX, stemZ, xc, zc, zt };
}

/** The project: a V-bottom on a keel, hard chines, a raked transom. */
export function runabout(opts = {}, name = 'Runabout') {
  const o = { ...RUNABOUT, ...opts };
  const ln = runaboutLines(o);
  const p = new Project({ name: `${name}, ${Math.round(o.length / 12)}′` });
  const prof = p.views.find((v) => v.type === 'profile');
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  for (const [v, y] of [[prof, PROFILE_Y], [plan, PLAN_Y]]) {
    v.calibration.origin = [0, y]; v.calibration.xRef = [1000, y]; v.calibration.xRefDist = 1000;
  }
  const n = o.stations, L = ln.L;
  p.setStations([...Array.from({ length: n }, (_, i) => ({ name: String(i), x: (i * L) / n })),
                 { name: `${n - 1}½`, x: ((n - 0.5) * L) / n }]);
  const pr = (x, h) => [x, PROFILE_Y - h], pl = (x, b) => [x, PLAN_Y - b];
  const run = (a, b, k) => Array.from({ length: k + 1 }, (_, i) => a + ((b - a) * i) / k);
  const add = (view, curveName, pts) => Object.assign(p.addCurve(view.id, curveName), { points: pts });
  const r = o.transomRake;
  // The bottom's centreline, where the two bottom panels meet (glued over a
  // fillet inside, like any stitch-and-glue seam) ...
  add(prof, 'Keel / rabbet', run(-r - 1, L + 1, 90).map((x) => pr(x, ln.keelZ(Math.max(0, x)))));
  // ... and an outer keel glued on outside it: 1½″ deep aft, where it keeps
  // her running straight and takes the beaching, tapering out at the forefoot.
  Object.assign(add(prof, 'Outer keel', run(0, L, 60).map((x) => {
    const u = x / L;
    return pr(x, ln.keelZ(x) - 1.5 * (u < 0.6 ? 1 : 1 - ((u - 0.6) / 0.4) ** 1.5) - 0.01);
  })), { structure: true });
  add(prof, 'Chine', run(-r - 1, ln.xc + 1, 90).map((x) => pr(x, ln.chineZ(x))));
  add(plan, 'Chine', run(-r - 1, ln.xc, 90).map((x) => pl(x, ln.chineB(Math.max(0, x)))));
  add(prof, 'Sheer', run(-r - 1, L + o.stemRake + 1, 100).map((x) => pr(x, ln.sheerZ(x))));
  add(plan, 'Sheer', run(-r - 1, L + o.stemRake, 100).map((x) => pl(x, ln.sheerB(Math.max(0, x)))));
  const fs = run(0, 1, 20);
  add(prof, 'Stem', fs.map((f) => pr(ln.stemX(f), ln.stemZ(f))));
  // The transom, raked aft: keel to top along a straight line.
  // Carried a little past the sheer, as a traced transom runs up to meet it.
  add(prof, 'Transom', run(0, 1.05, 8).map((f) => pr(-r * f, ln.keelZ(0) + (ln.sheerZ(-r) - ln.keelZ(0)) * f)));
  // Long panels are joined with scarfs, as on any ply boat this size.
  p.output = { ...p.output, bottomStrakes: 1, sideStrakes: o.sideStrakes || 1, lap: 0, plankThickness: o.plank,
               scarfJoins: true, hydro: { propulsion: 'outboard', crew: 400 } };
  const L3 = Math.round(L / 3);
  p.features = [
    { type: 'frames', enabled: true, params: {} },
    { type: 'gunwales', enabled: true, params: {} },
    { type: 'breasthook', enabled: true, params: {} },
    { type: 'quarterKnees', enabled: true, params: {} },
    { type: 'thwarts', enabled: true, params: { seats: [
      { name: 'Helm seat', x: Math.round(0.3 * L), height: 14, crew: 0.5 },
      { name: 'Forward seat', x: Math.round(0.55 * L), height: 14, crew: 0.5 },
    ] } },
    // Foam-filled tanks under a forward deck and either side aft: she floats swamped, motor and all.
    { type: 'buoyancy', enabled: true, params: { foam: true, tanks: [
      // Aft only to station 1, so an electric's shaft log and battery go in forward of it.
      { name: 'Stern tank', end: 'aft', station: '1', height: 12 },
      { name: 'Bow tank', end: 'fore', station: String(Math.round(0.625 * n)), height: 16 },
    ] } },
    { type: 'propulsion', enabled: true, params: {} },
    { type: 'sprayRails', enabled: true, params: { to: L3 * 2 } },
  ];
  return p;
}

/** A færing at another length: as the skiff, depth and beam as the square root. */
function sizedFaering(feet) {
  const L = feet * 12, k = L / FAERING.length, r = Math.sqrt(k);
  const o = { ...FAERING, length: L };
  for (const key of ['beam', 'depth', 'rocker', 'spring', 'rakeFore', 'rakeAft']) o[key] = FAERING[key] * r;
  o.stations = Math.max(FAERING.stations, Math.round(FAERING.stations * k));
  return o;
}

/** A runabout at another length: beam and depth as the square root; transom height stays (the motor's shaft). */
function sizedRunabout(feet) {
  const L = feet * 12, k = L / RUNABOUT.length, r = Math.sqrt(k);
  const o = { ...RUNABOUT, length: L };
  for (const key of ['beam', 'chineBeam', 'depth', 'springBow', 'forefoot', 'stemRake']) o[key] = RUNABOUT[key] * r;
  o.stations = Math.max(RUNABOUT.stations, Math.round(RUNABOUT.stations * k));
  return o;
}

export const ARCHETYPES = {
  skiff: { name: 'Flat-bottom skiff', defaults: SKIFF, feet: [10, 18],
           make: (o = {}, feet) => flatSkiff(feet ? { ...sized(SKIFF, feet), ...o } : o, 'Flat-bottom skiff') },
  dory: { name: 'Dory', defaults: DORY, feet: [12, 18],
          make: (o = {}, feet) => flatSkiff({ ...(feet ? sized(DORY, feet) : DORY), ...o }, 'Dory') },
  faering: { name: 'Færing (Nordic double-ender)', defaults: FAERING, feet: [14, 22],
             make: (o = {}, feet) => faering({ ...(feet ? sizedFaering(feet) : FAERING), ...o }) },
  canoe: { name: 'Canoe (stitch-and-glue)', defaults: CANOE, feet: [12, 18], paddle: true,
           make: (o = {}, feet) => canoe({ ...(feet ? sizedPaddle(CANOE, feet) : CANOE), ...o }) },
  runabout: { name: 'Runabout (outboard or electric)', defaults: RUNABOUT, feet: [14, 20],
              make: (o = {}, feet) => runabout({ ...(feet ? sizedRunabout(feet) : RUNABOUT), ...o }) },
  kayak: { name: 'Kayak (stitch-and-glue)', defaults: KAYAK, feet: [12, 18], paddle: true,
           make: (o = {}, feet) => kayak({ ...(feet ? sizedPaddle(KAYAK, feet) : KAYAK), ...o }) },
};
