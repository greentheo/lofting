// Hydrostatics: will it float, how deep, and how stiff.
//
// Everything here comes from the same half sections the moulds are cut from -
// the hull LINES, outside of planking, at the build scale - so the numbers are
// for the boat that will actually be built, not for the drawing.
//
// The method is the naval architect's oldest one: the area of each section
// below a waterline, integrated along the length. Sections are polygons, so a
// section's immersed area and its centroid are exact for the polygon; the
// integration between sections is trapezoidal, which is exact for anything
// that varies linearly between sections and close for a fair hull sampled
// every couple of percent of its length (the planking sections are).
//
// Units: inches and pounds in, inches and pounds out. Level trim throughout:
// where the load sits fore and aft decides the trim, and that is reported as
// the centre the load has to be over (LCB) rather than guessed.

import { plankedSections } from './cadexport.js';
import { DEFAULT_PLANK } from './defaults.js';
import { buildModel } from './buildmodel.js';
import { boatMass, centreOf } from './mass.js';
import { windHeel } from './rig.js';
import { prepareHull, floatTrimmed, heelCurve, heelUnder, swamped, capsized, tankBelow } from './stability.js';

export const WATER = { fresh: 62.4, salt: 64.0 };        // lb per cubic foot
const IN3_PER_FT3 = 1728;

/**
 * One half section below the plane z = T.
 *
 * @param {Array<{y,z}>} pts  keel (y = 0) up to the sheer
 * @returns {{area, zc, b}}  half area, centroid height, half-breadth at T
 */
export function sectionBelow(pts, T) {
  if (!pts || pts.length < 2) return { area: 0, zc: 0, b: 0 };
  const top = pts[pts.length - 1];
  // Closed across the deck to the centreline and down it to the keel.
  const poly = [...pts.map((p) => ({ y: Math.abs(p.y), z: p.z })),
                { y: 0, z: top.z }, { y: 0, z: pts[0].z }];
  const clipped = clipBelow(poly, T);
  let a = 0, mz = 0;
  for (let i = 0; i < clipped.length; i++) {
    const p = clipped[i], q = clipped[(i + 1) % clipped.length];
    const cross = p.y * q.z - q.y * p.z;
    a += cross;
    mz += (p.z + q.z) * cross;
  }
  a /= 2;
  const area = Math.abs(a);
  const zc = area > 1e-12 ? mz / (6 * a) : T;
  // Half-breadth at the waterline: the furthest crossing of the hull line.
  let b = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i], q = pts[i + 1];
    if ((p.z - T) * (q.z - T) <= 0 && Math.abs(q.z - p.z) > 1e-12) {
      const t = (T - p.z) / (q.z - p.z);
      b = Math.max(b, Math.abs(p.y + t * (q.y - p.y)));
    } else if (Math.abs(p.z - T) < 1e-12) b = Math.max(b, Math.abs(p.y));
  }
  // A waterline over the sheer: the section is full and the deck is awash.
  if (T > Math.max(...pts.map((p) => p.z))) b = Math.abs(top.y);
  return { area, zc, b };
}

function clipBelow(poly, T) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const pin = p.z <= T, qin = q.z <= T;
    if (pin) out.push(p);
    if (pin !== qin) {
      const t = (T - p.z) / (q.z - p.z);
      out.push({ y: p.y + t * (q.y - p.y), z: T });
    }
  }
  return out;
}

/**
 * Where an end section sits along the boat at a given height. The transom and
 * the stem rake, so the end of the waterline is not the end of the boat.
 */
export function endX(section, z) {
  const P = section.points.filter((p) => Number.isFinite(p.x)).slice().sort((a, b) => a.z - b.z);
  if (!P.length) return section.x;
  if (z <= P[0].z) return P[0].x;
  for (let i = 0; i + 1 < P.length; i++) {
    if (z >= P[i].z && z <= P[i + 1].z) {
      const t = P[i + 1].z - P[i].z < 1e-12 ? 0 : (z - P[i].z) / (P[i + 1].z - P[i].z);
      return P[i].x + t * (P[i + 1].x - P[i].x);
    }
  }
  return P[P.length - 1].x;
}

/**
 * The hydrostatics at one waterline.
 *
 * @param {Array<{x, points, end?}>} sections  half sections, any order
 * @param {number} T  waterline height, same datum as the sections' z
 * @param {{water?: 'fresh'|'salt'}} opts
 */
export function hydrostatics(sections, T, opts = {}) {
  const rho = WATER[opts.water || 'fresh'];
  // An end section stands at the end of the WATERLINE, at this height: the
  // immersed part of a raked transom is forward of its head.
  const rows = sections.map((s) => {
    const r = sectionBelow(s.points, T);
    const x = s.end ? endX(s, Math.min(T, (Math.min(...s.points.map((p) => p.z)) + T) / 2)) : s.x;
    return { x, A: 2 * r.area, zc: r.zc, b: r.b, end: s.end };
  }).sort((a, b) => a.x - b.x);

  let V = 0, Mx = 0, Mz = 0, Awp = 0, Mwp = 0, IT = 0, Amax = 0;
  for (let i = 0; i + 1 < rows.length; i++) {
    const p = rows[i], q = rows[i + 1];
    const dx = q.x - p.x;
    if (dx <= 0) continue;
    V += ((p.A + q.A) / 2) * dx;
    Mx += ((p.A * p.x + q.A * q.x) / 2) * dx;
    Mz += ((p.A * p.zc + q.A * q.zc) / 2) * dx;
    Awp += (p.b + q.b) * dx;                                   // (2b_p + 2b_q)/2
    Mwp += (p.b * p.x + q.b * q.x) * dx;
    IT += (((2 / 3) * p.b ** 3 + (2 / 3) * q.b ** 3) / 2) * dx;
  }
  for (const r of rows) Amax = Math.max(Amax, r.A);
  const wet = rows.filter((r) => r.b > 1e-9 || r.A > 1e-9);
  const keel = Math.min(...sections.flatMap((s) => s.points.map((p) => p.z)));
  const Lwl = wet.length ? endOfWater(rows, sections, T, 'fore') - endOfWater(rows, sections, T, 'aft') : 0;
  const Bwl = 2 * Math.max(0, ...rows.map((r) => r.b));
  const draft = Math.max(0, T - keel);

  return {
    T, draft, volume: V,
    displacement: (V / IN3_PER_FT3) * rho,                     // lb
    lcb: V > 0 ? Mx / V : null,
    kb: V > 0 ? Mz / V - keel : null,                          // above the keel
    waterplane: Awp,
    lcf: Awp > 0 ? Mwp / Awp : null,
    // Pounds to sink it one more inch: the waterplane is that inch's volume.
    perInch: (Awp / IN3_PER_FT3) * rho,
    bm: V > 0 ? IT / V : null,
    km: V > 0 ? Mz / V - keel + IT / V : null,
    Lwl, Bwl,
    cb: Lwl > 0 && Bwl > 0 && draft > 0 ? V / (Lwl * Bwl * draft) : null,
    cp: Lwl > 0 && Amax > 0 ? V / (Lwl * Amax) : null,
    maxSection: Amax,
  };
}

function endOfWater(rows, sections, T, which) {
  const end = sections.find((s) => s.end === which);
  if (end) {
    const zs = end.points.map((p) => p.z);
    if (T >= Math.min(...zs)) return endX(end, Math.min(T, Math.max(...zs)));
  }
  const wet = rows.filter((r) => r.b > 1e-9);
  if (!wet.length) return 0;
  return which === 'fore' ? wet[wet.length - 1].x : wet[0].x;
}

/**
 * The lowest the water can come before it comes aboard: the lowest point of
 * the sheer, and where it is.
 */
export function lowestSheer(sections) {
  let best = null;
  for (const s of sections) {
    const top = s.points[s.points.length - 1];
    if (top && (!best || top.z < best.z)) best = { z: top.z, x: Number.isFinite(top.x) ? top.x : s.x };
  }
  return best;
}

/**
 * The waterline at which the boat displaces `weight` pounds, level.
 * @returns {null | {T, swamped, ...hydrostatics}}
 */
export function floatAt(sections, weight, opts = {}) {
  if (!sections.length || !(weight > 0)) return null;
  const keel = Math.min(...sections.flatMap((s) => s.points.map((p) => p.z)));
  const sheer = lowestSheer(sections);
  const full = hydrostatics(sections, sheer.z, opts);
  if (full.displacement < weight) return { ...full, swamped: true, freeboard: 0 };
  let lo = keel, hi = sheer.z;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (hydrostatics(sections, mid, opts).displacement < weight) lo = mid; else hi = mid;
  }
  const h = hydrostatics(sections, (lo + hi) / 2, opts);
  return { ...h, swamped: false, freeboard: sheer.z - h.T, sheerAt: sheer };
}

/**
 * The project's hull, as hydrostatics wants it: the planking sections -
 * transom, stations, the fairing sections between, and the stem - on the
 * hull lines (no plank offset), at the build scale.
 */
export function hullSections(project, settings = {}) {
  const s = { ...settings, plankThickness: 0, mirror: false };
  return plankedSections(project, s)
    .filter((q) => q.points.length >= 2)
    .map((q) => ({
      x: q.x,
      end: q.station === 'TRANSOM' || q.station === 'STERNPOST' ? 'aft' : q.station === 'STEM' ? 'fore' : null,
      points: q.points.map((p) => ({ x: p.x, y: Math.abs(p.y), z: p.z })),
    }));
}

/**
 * What the boat weighs and where its weight is, from the parts as they stand
 * in the build model (mass.js): planking, backbone, frames left in and the
 * outfit, plus an allowance for glue, fastenings and paint.
 *
 * @param {{plyThickness, plyDensity, timberDensity, allowance}} opts
 *   densities in lb/ft^3; allowance is the fraction added on top.
 */
export function hullWeight(project, settings = {}, opts = {}) {
  const { plyDensity = 34, timberDensity = 40, allowance = 0.15 } = opts;
  const model = opts.model || buildModel(project, settings);
  const ply = opts.plyThickness > 0 ? opts.plyThickness
    : settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK;
  const mass = boatMass(model, { plyDensity, timberDensity, allowance,
                                 plyThickness: opts.plyThickness > 0 ? opts.plyThickness : null });
  const lbOf = (key) => mass.groups.find((g) => g.key === key)?.lb || 0;
  const shellLb = lbOf('planking'), timberLb = lbOf('backbone'), framesLb = lbOf('frames');
  const outfitLb = mass.bare - shellLb - timberLb;
  const lines = mass.groups.map((g) => ({ what: g.what, key: g.key, lb: g.lb, x: g.x, z: g.z }));
  return { shellLb, timberLb, outfitLb, framesLb, bare: mass.bare, total: mass.total, allowance, ply, lines,
           cg: mass.cg, mass, model,
           outfitted: (model.sources?.outfit?.features || []).length > 0 };
}

/** The sheer's half-breadth at x, on the hull lines. */
function sheerY(sections, x) {
  const tops = sections.map((s) => { const p = s.points[s.points.length - 1]; return { x: Number.isFinite(p.x) ? p.x : s.x, y: Math.abs(p.y) }; })
    .sort((a, b) => a.x - b.x);
  for (let i = 0; i + 1 < tops.length; i++) {
    const a = tops[i], b = tops[i + 1];
    if (x >= a.x && x <= b.x) return a.y + (b.y - a.y) * (b.x - a.x > 1e-9 ? (x - a.x) / (b.x - a.x) : 0);
  }
  return Math.max(...tops.map((q) => q.y));
}

/**
 * Where a water plane z = T + slope (x - xref) meets the outside of the hull:
 * the port side's waterline, aft to forward. Each section gives its outermost
 * crossing; where the water is over the sheer, the sheer itself.
 */
export function waterlineContour(sections, T, slope = 0, xref = 0) {
  const out = [];
  for (const s of sections) {
    const pts = s.points;
    const xAt = (p) => (Number.isFinite(p.x) ? p.x : s.x);
    // The plane's height at this section (an end section rakes: its own x per point).
    let best = null;
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i], q = pts[i + 1];
      const hp = p.z - (T + slope * (xAt(p) - xref)), hq = q.z - (T + slope * (xAt(q) - xref));
      if (hp * hq > 0 || hp === hq) continue;
      const t = hp / (hp - hq);
      const c = { x: xAt(p) + t * (xAt(q) - xAt(p)), y: Math.abs(p.y + t * (q.y - p.y)), z: p.z + t * (q.z - p.z) };
      if (!best || c.y > best.y) best = c;
    }
    const top = pts[pts.length - 1];
    if (!best && top.z < T + slope * (xAt(top) - xref)) best = { x: xAt(top), y: Math.abs(top.y), z: top.z };
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.x - b.x)
    .filter((q, i, a) => !i || Math.hypot(q.x - a[i - 1].x, q.y - a[i - 1].y) > 1e-6);
}

/** A seated person's centre of gravity above the seat: a rule of thumb. */
export const SEATED_CG = 10;
/** The swamped boat's sheer should stay this far out of the water to bail it (DESIGN-SPEC 4.4). */
export const BAIL_MARGIN = 3;

/**
 * Everything the Float tab shows, worked out once.
 *
 * @param {{crew, hull, water, plyThickness, plyDensity, timberDensity}} opts
 *   crew  pounds of people and gear; hull  pounds, or left out to estimate it
 */
export function hydroReport(project, settings = {}, opts = {}) {
  const sections = hullSections(project, settings);
  if (sections.length < 3) return { ready: false, sections };
  const water = opts.water || 'fresh';
  const weight = hullWeight(project, settings, opts);
  const hull = opts.hull > 0 ? opts.hull : weight.total;
  const crew = opts.crew >= 0 ? opts.crew : 200;
  const model = weight.model;
  const keel = Math.min(...sections.flatMap((s) => s.points.map((p) => p.z)));
  const sheer = lowestSheer(sections);
  const light = floatAt(sections, hull, { water });
  const loaded = floatAt(sections, hull + crew, { water });
  // How much it may carry: the US Coast Guard's capacity-plate rule for small
  // monohulls (33 CFR 183.37 for oars and motors of 2 hp or less, 183.35 for
  // outboards) - a fraction of what it displaces floating level with the
  // water at the lowest point it can come aboard, less the boat's own weight.
  // Quoted as that rule; nothing here certifies a boat.
  const depth = sheer.z - keel;
  const full = hydrostatics(sections, sheer.z, { water });
  // A motor in the Outfit tab decides which rule: its kind, not the menu.
  const motor = model.sources?.outfit?.propulsion || null;
  const mode = motor ? (motor.kind === 'electric' ? 'inboard' : 'outboard') : opts.propulsion;
  const outboard = mode === 'outboard';
  const inboard = mode === 'inboard';
  const mach = Math.min(hull, weight.mass?.machinery || 0);
  // Canoes and kayaks are outside that rule (33 CFR 183.31), so a paddle craft
  // gets its own figure instead: what it carries, floating level, with a
  // margin of freeboard left - 6″ open, 3″ decked at both ends (the deck sheds
  // what comes over it).
  const paddle = mode === 'paddle';
  const decked = !!(model.sources?.outfit?.deck?.p?.fore && model.sources.outfit.deck.p.aft);
  const margin = decked ? 3 : 6;
  // The boat's weight in the rules leaves the motor out: an outboard and its
  // portable fuel are part of what it carries (183.35); an inboard's machinery
  // is taken off four times over (183.33: the greater of (D − W − 4M)/5 and (D − W)/7).
  const fraction = paddle ? null : outboard || inboard ? 1 / 5 : 3 / 10;
  const bw = hull - mach;
  const capacity = paddle
    ? Math.max(0, hydrostatics(sections, sheer.z - margin, { water }).displacement - hull)
    : inboard ? Math.max(0, (full.displacement - bw - 4 * mach) / 5, (full.displacement - bw) / 7)
      : outboard ? Math.max(0, fraction * (full.displacement - bw) - mach)
        : Math.max(0, fraction * (full.displacement - hull));
  const atCapacity = capacity > 0 ? floatAt(sections, hull + capacity, { water }) : null;
  // Displacement against draft, an inch (or a tenth of the depth) at a time.
  const step = depth > 30 ? Math.ceil(depth / 15) : 1;
  const curve = [];
  for (let d = step; keel + d <= sheer.z + 1e-9; d += step) {
    const h = hydrostatics(sections, keel + d, { water });
    curve.push({ draft: d, displacement: h.displacement, perInch: h.perInch, lcb: h.lcb, km: h.km });
  }

  // ── where the weight is ──
  // The boat's centre from its parts (a weight typed in keeps that centre).
  // The crew sit on the first thwart, their centre a hand's span above it; with
  // no thwart, on the floor amidships. Where seats say what share of the crew
  // sits on each (a tandem canoe: half in the bow, half in the stern, none on
  // the yoke), the crew's centre is those seats' weighted together.
  const cg = weight.cg;
  const boards = model.parts.filter((q) => q.feature === 'thwarts' && q.kind === 'board');
  const shared = boards.filter((q) => q.crew > 0);
  const thwart = boards[0];
  const outfit = model.sources?.outfit;
  const mid = (q) => ({ x: q.target.reduce((a, t) => a + t.x, 0) / q.target.length, z: q.target[0].z });
  let seat;
  if (shared.length) {
    const tot = shared.reduce((a, q) => a + q.crew, 0);
    seat = { x: shared.reduce((a, q) => a + mid(q).x * q.crew, 0) / tot,
             z: shared.reduce((a, q) => a + mid(q).z * q.crew, 0) / tot,
             on: shared.map((q) => q.name).join(' and ') };
  } else if (thwart) {
    seat = { ...mid(thwart), on: thwart.name };
  } else {
    const d = outfit?.deck;
    if (d?.p?.fore && d.p.aft && !outfit?.floors && d.xf > d.xa) {
      // Decked both ends (a kayak): sat in the cockpit, on a pad an inch off the hull.
      seat = { x: (d.xa + d.xf) / 2, z: keel + 1, on: 'a seat pad in the cockpit' };
    } else {
      const xs = sections.map((q) => q.x);
      const x = (Math.min(...xs) + Math.max(...xs)) / 2;
      seat = { x, z: (outfit?.floors?.zTop ?? keel + 3), on: 'the floor' };
    }
  }
  const crewAt = { lb: crew, x: seat.x, y: 0, z: seat.z + SEATED_CG, on: seat.on };
  const boatC = { lb: hull, x: cg.x, y: 0, z: cg.z };
  const all = centreOf(crew > 0 ? [boatC, crewAt] : [boatC]);

  // ── floated where the weight is: trim, then heel ──
  const H = prepareHull(sections);
  const trimLight = floatTrimmed(H, hull, boatC, { water });
  const trimLoaded = floatTrimmed(H, hull + crew, all, { water });
  let heel = null;
  if (trimLoaded && !trimLoaded.sinks) {
    // Decked, the water gets in over the coaming (or the deck's inner edge), not the gunwale.
    const flood = outfit?.deck?.flood;
    const hc = heelCurve(H, hull + crew, all, trimLoaded, { water, step: 5, max: 90, flood });
    const reach = sheerY(sections, crewAt.x);
    // The crew moving over: a foot to one side, and right out to the gunwale.
    const shift = (d) => ({ lb: crew, d, deg: heelUnder(hc, hull + crew, crew, d) });
    // at(deg): the hull heeled to any angle, for the Float tab's view from astern.
    heel = { curve: hc.curve, gm: hc.gm, downflood: hc.downflood, at: hc.at,
             slope: trimLoaded.slope || 0, xref: all.x,
             maxGz: Math.max(...hc.curve.filter((p) => !p.flooded).map((p) => p.gz), 0),
             shifts: crew > 0 ? [{ what: 'a foot to one side', ...shift(12) }, { what: 'out to the gunwale', ...shift(reach) }] : [] };
    // Under sail: the wind it takes to put the water in, crew in the middle or sitting out.
    const rig = outfit?.rig;
    if (rig) {
      const arm = rig.ce.z - (rig.clr?.z ?? trimLoaded.T);
      const wh = windHeel(hc.curve, hull + crew, { area: rig.area, arm }, { lb: crew, d: reach }, hc.downflood);
      heel.wind = { area: rig.area, arm, sad: rig.sad, toFlood: wh.toFlood,
                    at: [6, 10, 15].map((kt) => ({ kt, deg: wh.heelAt(kt, false) })) };
    }
  }

  // ── swamped and capsized ──
  // What holds it up full of water: sealed tanks (foam counts the same) and
  // the wood itself; the glue, paint and fastenings allowance only sinks.
  const tanks = outfit?.tanks || [];
  const scaleW = hull / weight.total;
  const wood = weight.mass.items.filter((q) => q.material !== 'foam').map((q) => ({ volume: q.volume, x: q.x, z: q.z }));
  const sw = crew >= 0 ? swamped(H, tanks, wood, hull + crew, all, { water }) : null;
  // Short of the bailing margin: how much more air it would take, floated level.
  let need = 0;
  if (sw) {
    const Tbail = sheer.z - BAIL_MARGIN;
    let V = 0;
    for (const t of tanks) V += tankBelow(t, Tbail).V;
    for (const q of wood) if (q.z < Tbail) V += q.volume;
    need = Math.max(0, (hull + crew) - (V / 1728) * WATER[water]);
  }
  const cap = capsized(tanks, wood, hull, { water, gear: opts.gear || 0 });
  const plane = (f) => (f && Number.isFinite(f.T)
    ? { T: f.T, slope: f.slope || 0, xref: f.xref ?? all.x, contour: waterlineContour(sections, f.T, f.slope || 0, f.xref ?? all.x) }
    : null);

  return {
    ready: true, sections, water, keel, sheer, depth, weight, hull, crew,
    light, loaded, full, curve,
    cg: { ...cg, lb: hull }, crewAt, all, trimLight, trimLoaded, heel,
    tanks: tanks.map((t) => ({ name: t.name, station: t.station, volume: t.volume, top: t.top, height: t.height,
                               x: t.x, x0: t.x0, x1: t.x1, end: t.end,
                               foam: t.foam, lift: (t.volume / 1728) * WATER[water] })),
    swamped: sw ? { ...sw, margin: BAIL_MARGIN, need, needFt3: need / WATER[water] } : null,
    capsized: cap, scaleW,
    deck: outfit?.deck ? { at: outfit.deck.at, xf: outfit.deck.xf, xa: outfit.deck.xa, aft: !!outfit.deck.p.aft,
                           side: outfit.deck.side, coaming: outfit.deck.p.coaming } : null,
    // The water planes, for the Build view.
    waterlines: {
      light: plane(trimLight), loaded: plane(trimLoaded),
      swamped: sw && !sw.sinks ? { ...plane(sw), inside: true } : null,
    },
    capacity: { pounds: capacity, fraction, rule: paddle ? null : inboard ? '33 CFR 183.33' : outboard ? '33 CFR 183.35' : '33 CFR 183.37',
                paddle, inboard, machinery: mach, margin: paddle ? margin : null, at: atCapacity },
    power: motor && trimLoaded && !trimLoaded.sinks ? underPower(motor, hull + crew, loaded, trimLoaded, all, model) : null,
  };
}

/**
 * How she goes under power, loaded: rules of thumb, quoted as such.
 *
 * Outboard: pounds per horsepower, and Crouch's planing formula for the speed,
 *     knots = C / √(lb/hp),   C ≈ 150 for an ordinary runabout
 * which is a fair guess for a light planing hull and no more. Planing starts
 * about a speed/length ratio of 2.5 (knots over √(waterline feet)).
 *
 * Electric: Gerr's displacement-speed formula,
 *     speed/length = 10.665 / ∛(lb / shaft hp)
 * at the motor's full power, and at a cruise of speed/length 1.0, where the
 * range is: 80% of the battery over the power it takes there (the motor and
 * controller about 85% efficient).
 */
function underPower(m, W, loaded, tl, all, model) {
  const lwlFt = (loaded?.Lwl || 0) / 12;
  const root = Math.sqrt(Math.max(1e-6, lwlFt));
  const zw = (x) => tl.T + (tl.slope || 0) * (x - (tl.xref ?? all.x));
  if (m.kind !== 'electric') {
    const lbPerHp = m.hp > 0 ? W / m.hp : Infinity;
    const knots = Number.isFinite(lbPerHp) ? 150 / Math.sqrt(lbPerHp) : 0;
    const sl = knots / root;
    const well = m.well ? { floor: m.well.zFloor, water: zw(m.well.xa), above: m.well.zFloor - zw(m.well.xa) } : null;
    return { kind: 'outboard', hp: m.hp, W, lbPerHp, knots, sl, lwlFt, perFoot: W / m.lengthFt,
             planes: sl >= 2.5 ? 'planes' : sl >= 1.5 ? 'semi' : 'no', cap: m.cap, well, transomIn: m.transomIn, shaft: m.shaft };
  }
  const shp = m.kw / 0.746;
  const slTop = 10.665 / Math.cbrt(W / shp);
  const cruiseSl = 1.0;
  const shpCruise = W / (10.665 / cruiseSl) ** 3;
  const kwCruise = (shpCruise * 0.746) / 0.85;
  const hours = (0.8 * m.kwh) / kwCruise;
  const prop = m.prop;
  const immersion = zw(prop.x) - (prop.z + prop.D / 2);
  // Where the battery would float her level: move it until the weight's centre is over the buoyancy's.
  const levelX = m.battery ? m.battery.x + ((loaded.lcb - all.x) * W) / m.battery.lb : null;
  return { kind: 'electric', kw: m.kw, kwh: m.kwh, W, lwlFt, slTop, knotsTop: slTop * root, hullSpeed: 1.34 * root,
           cruise: { sl: cruiseSl, knots: cruiseSl * root, kw: kwCruise, hours, nm: hours * cruiseSl * root },
           immersion, prop, angle: m.angle, levelX, battery: m.battery };
}
