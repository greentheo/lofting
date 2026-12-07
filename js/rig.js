// The sailing rig (DESIGN-SPEC.md 4.6, phase 5): a gaff mainsail on an
// unstayed mast.
//
// SAIL AREA comes from the sail area / displacement ratio, the usual yardstick
// for how hard a boat is driven:
//
//     SA/D = SA / (D / 64)^(2/3)          SA ft², D lb (64 lb/ft³ of sea water)
//
// About 15–16 is a gentle cruiser, 18 a lively small boat, 20+ a racing
// dinghy (rule of thumb). D is the boat loaded - the boat as built plus the
// crew - so the area follows the boat as it stands.
//
// The MAST goes where the sail balances the hull: the sail's centre of effort
// (CE, the centroid of its plan) a little forward of the hull's centre of
// lateral resistance (CLR, the centroid of the underwater profile) - "lead",
// about 5–15% of the waterline length, less for a single sail (rule of thumb).
// Too little lead and the boat gripes up into the wind; too much and it bears
// away.
//
// The sail is four-sided: luff on the mast, foot on the boom, head on the gaff,
// in proportions that give a moderately peaked small-boat gaff main. Its
// boom length B sets the rest, and its area is k·B², so B follows the area.
//
// The mast stands in a STEP on the hog and passes through a PARTNER at the
// sheer: a thwart, if one is in its way, or a board across under the gunwales
// (or the foredeck). Unstayed, it lifts straight out, and every spar is short
// enough to stow inside the boat.

import { featureParams } from './outfit.js';
import { hogAt } from './floors.js';

const fmtIn = (v) => {
  const t = Math.round(v * 16); let n = t % 16, d = 16;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  const w = Math.floor(t / 16);
  return `${w || !n ? w : ''}${w && n ? ' ' : ''}${n ? `${n}/${d}` : ''}″`;
};
const fmtFt = (v) => { const ft = Math.floor(v / 12 + 1e-9), i = Math.round(v - ft * 12); return i ? `${ft}′ ${i}″` : `${ft}′`; };
const quarter = (v) => Math.ceil(v * 4 - 1e-9) / 4;

export const SEA_FT3 = 64;                 // lb per cubic foot, the rule's own unit
export const IN2_PER_FT2 = 144;
// The proportions of the sail, as fractions of the boom: luff (tack to throat),
// gaff, and the gaff's angle off the mast.
export const GAFF = { luff: 0.55, gaff: 0.8, angle: 30 };
// An unstayed mast's diameter at the partner: about 1/40 of its height above it
// (solid Douglas fir or spruce; rule of thumb).
export const MAST_SLENDER = 40;
export const STEP_H = 2.5;                 // the step block's depth over the hog
export const MAST_HEAD = 6;                // masthead above the throat, for the halyard sheaves

/** SA/D: sail area (ft²) over displacement (lb) to the two-thirds. */
export function saOverD(areaFt2, lb) { return areaFt2 / Math.pow(lb / SEA_FT3, 2 / 3); }
/** The sail area (ft²) that gives an SA/D on a displacement (lb). */
export function areaFor(sad, lb) { return sad * Math.pow(lb / SEA_FT3, 2 / 3); }

/** Area and centroid of a polygon in the (x, z) plane. */
export function polyCentroid(P) {
  let A = 0, cx = 0, cz = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const c = a.x * b.z - b.x * a.z;
    A += c; cx += (a.x + b.x) * c; cz += (a.z + b.z) * c;
  }
  A /= 2;
  return Math.abs(A) > 1e-12 ? { area: Math.abs(A), x: cx / (6 * A), z: cz / (6 * A) } : { area: 0, x: 0, z: 0 };
}

/** The gaff sail's four corners for a boom of length B, tack at the origin, aft toward -x. */
export function gaffSail(B, g = GAFF) {
  const a = (g.angle * Math.PI) / 180;
  const tack = { x: 0, z: 0 }, throat = { x: 0, z: g.luff * B };
  const peak = { x: -g.gaff * B * Math.sin(a), z: throat.z + g.gaff * B * Math.cos(a) };
  const clew = { x: -B, z: 0 };
  return { tack, throat, peak, clew, corners: [tack, clew, peak, throat] };
}

/** The boom that gives a sail area (in²). */
export function boomFor(areaIn2, g = GAFF) {
  const k = polyCentroid(gaffSail(1, g).corners).area;
  return Math.sqrt(areaIn2 / k);
}

/**
 * The hull's lateral plane below a waterline z = T: its outline from the
 * transom down, along the keel and up the stem, clipped at the water.
 * @param sections  hull sections (hydro.js hullSections: x, end, points)
 */
export function lateralPlane(sections, T) {
  const xOf = (s, p) => (Number.isFinite(p.x) ? p.x : s.x);
  const aft = sections.find((s) => s.end === 'aft');
  const fore = sections.find((s) => s.end === 'fore');
  const inner = sections.filter((s) => !s.end).sort((a, b) => a.x - b.x);
  const low = (s) => s.points.reduce((m, p) => (p.z < m.z ? p : m), s.points[0]);
  const line = [];
  if (aft) line.push(...aft.points.map((p) => ({ x: xOf(aft, p), z: p.z })).sort((a, b) => b.z - a.z));
  for (const s of inner) line.push({ x: s.x, z: low(s).z });
  if (fore) line.push(...fore.points.map((p) => ({ x: xOf(fore, p), z: p.z })).sort((a, b) => a.z - b.z));
  if (line.length < 3) return { area: 0, x: null, z: null, x0: null, x1: null };
  // Clip the outline (closed across its top) to z <= T.
  const out = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[i], b = line[(i + 1) % line.length];
    const ina = a.z <= T, inb = b.z <= T;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = (T - a.z) / (b.z - a.z);
      out.push({ x: a.x + t * (b.x - a.x), z: T });
    }
  }
  const c = polyCentroid(out);
  return { ...c, x0: Math.min(...out.map((q) => q.x)), x1: Math.max(...out.map((q) => q.x)), outline: out };
}

/** A square bar from a to b, side s: rails for a stick part. */
function bar(a, b, s, up = { x: 0, y: 1, z: 0 }) {
  const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const L = Math.hypot(d.x, d.y, d.z) || 1;
  const t = { x: d.x / L, y: d.y / L, z: d.z / L };
  let n = { x: t.y * up.z - t.z * up.y, y: t.z * up.x - t.x * up.z, z: t.x * up.y - t.y * up.x };
  const nl = Math.hypot(n.x, n.y, n.z) || 1; n = { x: n.x / nl, y: n.y / nl, z: n.z / nl };
  const w = { x: n.y * t.z - n.z * t.y, y: n.z * t.x - n.x * t.z, z: n.x * t.y - n.y * t.x };
  const h = s / 2;
  const at = (c) => [[h, h], [h, -h], [-h, -h], [-h, h]].map(([i, j]) => ({ x: c.x + n.x * i + w.x * j, y: c.y + n.y * i + w.y * j, z: c.z + n.z * i + w.z * j }));
  return [at(a), at(b)];
}

/** A box with its length along y, for the partner. */
function boxY(x0, x1, y0, y1, z0, z1) {
  const r = (y) => [{ x: x1, y, z: z1 }, { x: x1, y, z: z0 }, { x: x0, y, z: z0 }, { x: x0, y, z: z1 }];
  return [r(y0), r(y1)];
}
/** A box with its length along x, for the step. */
function boxX(x0, x1, y0, y1, z0, z1) {
  const r = (x) => [{ x, y: y1, z: z1 }, { x, y: y1, z: z0 }, { x, y: y0, z: z0 }, { x, y: y0, z: z1 }];
  return [r(x0), r(x1)];
}

/**
 * The design the rig is sized against: the boat loaded, floated level.
 * @param {object} design  { W (lb, loaded), T (waterline z), Lwl, clr: {x, z, area} }
 */
export function rigPlan(project, ctx, design) {
  const p = featureParams(project, 'rig');
  if (!p || !ctx.hq || !design) return null;
  const { hq } = ctx;
  const rule = areaFor(p.sad, design.W);                       // ft²
  const area = p.area > 0 ? p.area : rule;
  const B = boomFor(area * IN2_PER_FT2);
  const sail = gaffSail(B);
  const ceRel = polyCentroid(sail.corners);                    // relative to the tack
  const lead = p.lead * design.Lwl;
  // The luff is on the mast's aft face: CE at CLR + lead puts the luff here,
  // and the mast's centre its radius forward of it (settled once its size is).
  const luffX = design.clr.x + lead - ceRel.x;
  const mastX = Number.isFinite(p.mastX) ? p.mastX : luffX + 1;
  const autoX = luffX;
  return { p, rule, area, B, sail, ceRel, lead, mastX, autoX, design,
           sad: saOverD(area, design.W) };
}

/**
 * @param {object} ctx  { hq, timbers, thwarts (model parts), gunwales, deck, design, stowLength }
 * @returns {{model, stock, hardware, findings, rig}}
 */
export function buildRig(project, ctx) {
  const out = { model: [], stock: [], hardware: [], findings: [], rig: null };
  const plan = rigPlan(project, ctx, ctx.design);
  if (!plan) return out;
  const { hq } = ctx;
  const { p, B, sail } = plan;
  let m = plan.mastX;
  if (m <= hq.xMin + 6 || m >= hq.xMax - 2) {
    out.findings.push({ check: 'rig', level: 'error', size: 1, title: 'The mast would be outside the boat',
      text: `The balance puts the mast at ${fmtIn(m - hq.xMin)} from the transom, off the hull. Set the mast position, or less lead.`,
      at: { x: m, y: 0, z: hq.sheerAt(Math.min(hq.xMax, Math.max(hq.xMin, m))).z }, parts: [] });
    return out;
  }
  const sh = hq.sheerAt(m);
  const hog = hogAt(ctx.timbers, m) ?? hq.keelAt(m);
  const stepTop = hog + STEP_H;
  const boomZ = sh.z + p.boomAbove;
  const throatZ = boomZ + sail.throat.z;
  const head = throatZ + MAST_HEAD;
  const heel = stepTop - 1.5;                                  // the tenon down in the step
  const mastL = head - heel;
  const partnerZ = sh.z;                                       // the partner's top, about at the sheer
  const D = p.mastDia > 0 ? p.mastDia : Math.max(2, quarter((head - partnerZ) / MAST_SLENDER));
  const r = D / 2;
  if (!Number.isFinite(p.mastX)) m = plan.autoX + r;
  const boomD = quarter(Math.max(1.75, 0.8 * D)), gaffD = quarter(Math.max(1.5, 0.7 * D));
  const gaffL = GAFF.gaff * B;

  // ── the partner: a thwart the mast passes through, or a board across ──
  const thwarts = (ctx.thwarts || []).filter((q) => q.kind === 'board' && q.target?.length);
  const through = thwarts.find((q) => {
    const xs = q.target.map((c) => c.x);
    return m - r < Math.max(...xs) && m + r > Math.min(...xs);
  });
  const deck = ctx.deck;
  const decked = deck && deck.p.fore && m >= deck.xf - 1e-9;
  let partner;
  // Under a foredeck the partner is a beam of its own: any beam where the mast
  // goes comes out, and the partner, wider, carries the deck there instead.
  out.remove = [];
  if (decked) {
    for (const b of deck.beams || []) {
      if (Number.isFinite(b.x) && Math.abs(b.x - m) < r + (deck.p.beamThick || 0.75) / 2 + 0.5) out.remove.push(b.id);
    }
  }
  if (through && !decked) {
    partner = { kind: 'thwart', id: through.id, name: through.name, z: Math.max(...through.target.map((c) => c.z)) };
  } else {
    const g = ctx.gunwales || {};
    const inW = g.inwale ? g.inwaleW : 0, inH = g.inwale ? g.inwaleH : 0;
    const w = Math.max(6, quarter(3 * D));
    // Under the gunwales, or under the foredeck where it is decked.
    const top = decked ? deck.z(m, 0) - (deck.p.beamDepth || 1.5) + p.partnerT : sh.z - inH;
    const zb = top - p.partnerT;
    const Y = (hq.breadthAt(m, zb) ?? sh.y) - inW;
    partner = { kind: 'board', id: 'outfit-mast-partner', name: decked ? 'Mast partner (under the foredeck)' : 'Mast partner',
                z: top, w, Y };
    out.model.push({ id: 'outfit-mast-partner', kind: 'stick', outfit: true, feature: 'rig', step: 'rig-framing',
      name: partner.name, material: 'timber', rails: boxY(m - w / 2, m + w / 2, -Y, Y, zb, top),
      partner: { x0: m - w / 2, x1: m + w / 2, Y, z0: zb, z1: top },
      notes: [`${fmtIn(p.partnerT)} × ${fmtIn(w)}, ${fmtIn(2 * Y)} long`, `${fmtIn(D + 0.125)} hole for the mast`,
              ...(out.remove.length ? ['in place of the deck beam there'] : [])] });
    out.stock.push({ name: 'Mast partner', t: Math.min(p.partnerT, w), w: Math.max(p.partnerT, w), length: 2 * Y + 2, qty: 1,
      group: 'rig', note: `${decked ? 'glued under the foredeck between its beams' : 'glued and screwed under the inwales'}; bored ${fmtIn(D + 0.125)} for the mast` });
  }

  // ── the step on the hog ──
  const stepL = Math.max(8, quarter(3 * D)), stepW = quarter(D + 1.5);
  out.model.push({ id: 'outfit-mast-step', kind: 'stick', outfit: true, feature: 'rig', step: 'rig-framing',
    name: 'Mast step', material: 'timber', rails: boxX(m - stepL / 2, m + stepL / 2, -stepW / 2, stepW / 2, hog, stepTop),
    stepBox: { x0: m - stepL / 2, x1: m + stepL / 2, z0: hog, z1: stepTop },
    notes: [`${fmtIn(stepL)} × ${fmtIn(stepW)} × ${fmtIn(STEP_H)}`, `mortise for the mast's tenon, a drain hole aft`] });
  out.stock.push({ name: 'Mast step', t: 1.5, w: stepW, length: stepL + 1, qty: Math.ceil(STEP_H / 1.5), group: 'rig',
    note: 'laminated two thick, glued and bolted to the hog' });

  // ── spars ──
  const up = { x: 0, y: 1, z: 0 };
  const mastFoot = { x: m, y: 0, z: heel }, mastHead = { x: m, y: 0, z: head };
  out.model.push({ id: 'outfit-mast', kind: 'stick', outfit: true, feature: 'rig', step: 'rig', name: 'Mast',
    material: 'timber', rails: bar(mastFoot, mastHead, D * Math.sqrt(Math.PI) / 2, up),       // round: same section area
    spar: { length: mastL, dia: D, foot: mastFoot, head: mastHead },
    notes: [`${fmtFt(mastL)}, ${fmtIn(D)} at the partner`] });
  const tack = { x: m - r, y: 0, z: boomZ }, clew = { x: m - r - B, y: 0, z: boomZ };
  const throat = { x: m - r, y: 0, z: throatZ };
  const peak = { x: throat.x + sail.peak.x, y: 0, z: boomZ + sail.peak.z };
  out.model.push({ id: 'outfit-boom', kind: 'stick', outfit: true, feature: 'rig', step: 'rig', name: 'Boom',
    material: 'timber', rails: bar({ ...tack, x: m }, clew, boomD * Math.sqrt(Math.PI) / 2, up),
    spar: { length: B + r }, notes: [`${fmtFt(B + r)}, ${fmtIn(boomD)}`] });
  out.model.push({ id: 'outfit-gaff', kind: 'stick', outfit: true, feature: 'rig', step: 'rig', name: 'Gaff',
    material: 'timber', rails: bar({ ...throat, x: m }, peak, gaffD * Math.sqrt(Math.PI) / 2, up),
    spar: { length: gaffL + r }, notes: [`${fmtFt(gaffL + r)}, ${fmtIn(gaffD)}`] });
  // The sail: drawn, not weighed (it goes with the gear).
  const corners = [tack, clew, peak, throat].map((q) => ({ ...q, z: q.z + (q === tack || q === clew ? 1 : 0) }));
  out.model.push({ id: 'outfit-sail', kind: 'board', outfit: true, feature: 'rig', step: 'rig', name: 'Mainsail', gear: true,
    material: 'sail', flat: corners.map((q) => ({ u: q.x, v: q.z })), target: corners, thickness: 0.05,
    toward: { x: 0, y: 1, z: 0 }, notes: [`${plan.area.toFixed(0)} ft² gaff main`] });

  // Stock: each spar laminated from two boards face to face, planed round.
  const lam = (name, d, L, note) => out.stock.push({ name, t: quarter(d / 2 + 0.0625), w: quarter(d + 0.25), length: L + 2,
    qty: 2, group: 'rig', note });
  lam('Mast lamination', D, mastL, `two glued face to face for a ${fmtIn(D)} mast, ${fmtFt(mastL)}: planed square, eight-sided, sixteen, then round; tenon at the heel`);
  lam('Boom lamination', boomD, B + r, `two glued for a ${fmtIn(boomD)} boom; jaws on its fore end`);
  lam('Gaff lamination', gaffD, gaffL + r, `two glued for a ${fmtIn(gaffD)} gaff; jaws on its fore end`);
  out.stock.push({ name: 'Jaw cheek', t: 0.75, w: quarter(D + 2), length: quarter(2.5 * D), qty: 4, group: 'rig',
    note: 'hardwood, two on each of the boom and gaff, shaped to the mast with a leather lining' });

  out.hardware.push({ name: 'Mainsail, gaff', qty: 1, note: `${plan.area.toFixed(0)} ft²: luff ${fmtFt(sail.throat.z)}, foot ${fmtFt(B)}, head ${fmtFt(gaffL)}; laced to the spars` });
  out.hardware.push({ name: 'Halyard blocks (throat and peak)', qty: 2, note: 'at the masthead, or sheaves cut through it' });
  out.hardware.push({ name: 'Line', qty: 1, note: `throat and peak halyards ${fmtFt(2 * (head - sh.z) + 24)} each, mainsheet ${fmtFt(2.5 * B)}` });
  out.hardware.push({ name: 'Cleats', qty: 3, note: 'two for the halyards on the mast or partner, one for the sheet' });

  const ce = { x: m - r + plan.ceRel.x, z: boomZ + plan.ceRel.z };
  out.rig = { mastX: m, autoX: plan.autoX + r, D, r, area: plan.area, rule: plan.rule, sad: plan.sad, B, gaff: gaffL,
              boomZ, throatZ, head, heel, mastL, boomD, gaffD, stepTop, hog, partner, ce, clr: plan.design.clr,
              lead: ce.x - plan.design.clr.x, leadFrac: (ce.x - plan.design.clr.x) / plan.design.Lwl,
              design: plan.design, through: through?.id || null, decked: !!decked, stow: ctx.stowLength };
  return out;
}

// ─── wind heel (the Float tab) ─────────────────────────────────────────────
//
// The wind's push on the sail, beam on: F = ½ ρ V² Cd A, with air at
// 0.002377 slug/ft³ and Cd about 1.2 for a sail sheeted in (a common figure).
// It acts at the CE, and the water pushes back at the CLR, so the heeling
// moment is F times the height between them - falling off as cos² of the heel
// as the sail tips away from the wind. Against it: the hull's righting moment
// W·GZ, plus the crew's own weight if they sit out on the high side.

export const AIR = 0.002377, SAIL_CD = 1.2, KNOT_FPS = 1.68781;

/** The heeling moment (lb·ft) of a wind of V knots on a sail, at a heel. */
export function windMoment(knots, areaFt2, armIn, deg) {
  const v = knots * KNOT_FPS, c = Math.cos((deg * Math.PI) / 180);
  return 0.5 * AIR * v * v * SAIL_CD * areaFt2 * (armIn / 12) * c * c;
}

/**
 * How the boat stands up to its sail.
 * @param curve     heelCurve(...).curve: [{deg, gz (in)}], crew in the middle
 * @param W         lb, the boat and crew
 * @param sail      { area ft², arm in (CE above the CLR) }
 * @param crew      { lb, d: in out to the gunwale }
 * @param downflood deg (or null)
 * @returns {{toFlood: {middle, out}, heelAt(knots, out)}}
 */
export function windHeel(curve, W, sail, crew, downflood) {
  const pts = curve.filter((p) => Number.isFinite(p.gz)).sort((a, b) => a.deg - b.deg);
  const gzAt = (deg) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (deg >= a.deg && deg <= b.deg) return a.gz + ((deg - a.deg) / (b.deg - a.deg || 1)) * (b.gz - a.gz);
    }
    return null;
  };
  const top = Math.min(downflood ?? 90, pts.length ? pts[pts.length - 1].deg : 0, 89);
  const righting = (deg, out) => {
    const gz = gzAt(deg);
    if (gz == null) return null;
    return (W * gz) / 12 + (out ? (crew.lb * crew.d * Math.cos((deg * Math.PI) / 180)) / 12 : 0);
  };
  // The wind that holds the boat at a heel: righting = heeling.
  const need = (deg, out) => {
    const rm = righting(deg, out);
    if (rm == null || rm <= 0) return 0;
    return Math.sqrt(rm / windMoment(1, sail.area, sail.arm, deg));
  };
  // To reach a heel, the wind must get past every angle short of it.
  const reach = (deg, out) => {
    let v = 0;
    for (let d = 0.5; d <= deg + 1e-9; d += 0.5) v = Math.max(v, need(d, out));
    return v;
  };
  const heelAt = (knots, out = false) => {
    for (let d = 0.5; d <= top + 1e-9; d += 0.5) if (need(d, out) >= knots) return d;
    return null;                          // past the water coming in
  };
  return { toFlood: { middle: reach(top, false), out: reach(top, true) }, heelAt, top };
}

// ─── daggerboard and rudder ────────────────────────────────────────────────
//
// The DAGGERBOARD is most of a dinghy's grip on the water: about 4½% of the
// sail area (rule of thumb), three times as deep below the hull as it is wide.
// Its centre goes at the hull's own CLR, so the balance the mast was placed
// for still holds - shifted, if it must be, to land its trunk between floors
// and frames. The trunk is two ply sides on timber logs on the hog, with a
// post (headledge) at each end, standing to well above the loaded waterline;
// the slot goes through hog and keel.
//
// The RUDDER kicks up: a blade pivoting between two cheeks hung on the transom
// by pintles and gudgeons, about 2% of the sail area below the waterline,
// with a tiller over the transom.

export const BOARD = { frac: 0.045, aspect: 3, t: 0.75 };
export const RUDDER = { frac: 0.02, aspect: 2, t: 0.75 };
export const TRUNK_FREEBOARD = 4;          // trunk top above the loaded waterline
const POST = 0.75, LOG = 1.5, GAP = 1 / 16;

/** Where the trunk can go: the nearest x to `want` whose whole length misses every obstacle. */
export function clearX(want, half, obstacles, reach = 18) {
  const hits = (x) => obstacles.some((o) => x - half < o.x1 && x + half > o.x0);
  for (let d = 0; d <= reach + 1e-9; d += 0.25) {
    if (!hits(want - d)) return want - d;
    if (!hits(want + d)) return want + d;
  }
  return null;
}

/** The hull's bottom (outside) at x, from the hull sections. */
function bottomAt(sections, x) {
  const inner = sections.filter((s) => !s.end).sort((a, b) => a.x - b.x);
  const low = (s) => Math.min(...s.points.map((p) => p.z));
  for (let i = 0; i + 1 < inner.length; i++) {
    const a = inner[i], b = inner[i + 1];
    if (x >= a.x && x <= b.x) return low(a) + ((x - a.x) / (b.x - a.x || 1)) * (low(b) - low(a));
  }
  return Math.min(...inner.map(low));
}

/**
 * Plan the daggerboard before the mast: its size from the sail area the rule
 * gives, its place at the hull's CLR. Returns the combined CLR too.
 * @param ctx { p (rig params), area ft², design {T, clr}, sections, obstacles [{x0, x1}], hog(x) }
 */
export function planBoard(ctx) {
  const { p, area, design, sections, obstacles } = ctx;
  if (!p.board) return { board: null, clr: design.clr };
  const A = BOARD.frac * area * IN2_PER_FT2;                   // in² below the hull
  const c = Math.round(Math.sqrt(A / BOARD.aspect) * 4) / 4;
  const depth = A / c;
  const half = c / 2 + GAP + POST + 0.5;                        // the trunk, posts and logs' ends
  const x = clearX(design.clr.x, half, obstacles || []);
  const at = x ?? design.clr.x;
  const bottom = bottomAt(sections, at);
  const board = { x: at, want: design.clr.x, moved: x == null ? null : x - design.clr.x, c, depth, area: A,
                  bottom, tip: bottom - depth, blocked: x == null };
  // The lateral plane with the board in it.
  const h = design.clr;
  const zc = bottom - depth / 2;
  const tot = h.area + A;
  return { board, clr: { ...h, x: (h.x * h.area + at * A) / tot, z: (h.z * h.area + zc * A) / tot, area: tot, hull: h } };
}

/** Trunk, board and rudder parts. */
export function buildFoils(ctx) {
  const out = { sheet: [], model: [], stock: [], hardware: [], findings: [] };
  const { p, board, design, hq, sections, thwarts, ply } = ctx;
  if (board) {
    const { x, c } = board;
    if (board.blocked) {
      out.findings.push({ check: 'rig', level: 'error', size: 1, title: 'No room for the daggerboard trunk between the floors',
        text: 'Every place near the hull\'s centre of lateral resistance puts the trunk on a floor or frame. Leave out a floor there, or a mould.',
        at: { x, y: 0, z: design.T }, parts: [] });
    }
    const hog = ctx.hog(x);
    const over = thwarts.find((q) => { const xs = q.target.map((k) => k.x); return x - c / 2 < Math.max(...xs) && x + c / 2 > Math.min(...xs); });
    const top = Math.max(design.T + TRUNK_FREEBOARD, over ? Math.max(...over.target.map((k) => k.z)) : -Infinity);
    const layers = Math.max(1, Math.ceil(0.5 / ply - 1e-9));
    const sideT = layers * ply;
    const yi = BOARD.t / 2 + GAP;                               // inside face of each side
    const x0 = x - c / 2 - GAP - POST, x1 = x + c / 2 + GAP + POST;
    const H = top - hog;
    for (const s of [1, -1]) {
      const y0 = s * yi, y1 = s * (yi + sideT);
      const target = [{ x: x0, y: y0, z: hog }, { x: x1, y: y0, z: hog }, { x: x1, y: y0, z: top }, { x: x0, y: y0, z: top }];
      out.model.push({ id: `outfit-trunk-side-${s > 0 ? 'port' : 'stbd'}`, kind: 'board', outfit: true, feature: 'rig', step: 'trunk',
        name: `Trunk side (${s > 0 ? 'port' : 'starboard'})`, side: s > 0 ? 'port' : 'stbd', material: 'ply',
        flat: target.map((q) => ({ u: q.x, v: q.z })), target, thickness: sideT, toward: { x: 0, y: s, z: 0 },
        trunk: { x0, x1, z0: hog, z1: top }, notes: [`${layers} × ${fmtIn(ply)} ply, ${fmtIn(x1 - x0)} × ${fmtIn(H)}`] });
      out.model.push({ id: `outfit-trunk-log-${s > 0 ? 'port' : 'stbd'}`, kind: 'stick', outfit: true, feature: 'rig', step: 'trunk',
        name: `Trunk log (${s > 0 ? 'port' : 'starboard'})`, material: 'timber',
        // Outboard of its side, each way: port from the side out to +y, starboard out to -y.
        rails: boxX(x0 - 0.5, x1 + 0.5, s > 0 ? y1 : y1 - LOG, s > 0 ? y1 + LOG : y1, hog, hog + LOG), notes: ['bedded and bolted through the hog'] });
    }
    out.sheet.push({ id: 'outfit-trunk-side', kind: 'outfit', name: 'Daggerboard trunk side', qty: 2 * layers,
      outline: [{ u: 0, v: 0 }, { u: x1 - x0, v: 0 }, { u: x1 - x0, v: H }, { u: 0, v: H }], length: x1 - x0, width: H,
      note: `${layers > 1 ? `${layers} layers glued, ` : ''}sealed inside before assembly; the board's slot is ${fmtIn(BOARD.t + 2 * GAP)} wide`, marks: [] });
    for (const [k, xx] of [['fore', x1 - POST / 2], ['aft', x0 + POST / 2]]) {
      out.model.push({ id: `outfit-trunk-post-${k}`, kind: 'stick', outfit: true, feature: 'rig', step: 'trunk', name: `Trunk post (${k})`,
        material: 'timber', rails: boxX(xx - POST / 2, xx + POST / 2, -yi, yi, hog - 0.75, top), notes: ['headledge, through the slot into the keel'] });
    }
    const boardTop = top + 3, L = boardTop - board.tip;
    const bt = [{ x: x - c / 2, y: 0, z: board.tip + 1 }, { x: x + c / 2, y: 0, z: board.tip + 2 },
                { x: x + c / 2, y: 0, z: boardTop }, { x: x - c / 2, y: 0, z: boardTop }];
    out.model.push({ id: 'outfit-daggerboard', kind: 'board', outfit: true, feature: 'rig', step: 'rig', name: 'Daggerboard',
      material: 'timber', flat: bt.map((q) => ({ u: q.x, v: q.z })), target: bt.map((q) => ({ ...q, y: -BOARD.t / 2 })), thickness: BOARD.t,
      toward: { x: 0, y: 1, z: 0 }, slot: { x0: x - c / 2 - GAP, x1: x + c / 2 + GAP },
      notes: [`${fmtIn(c)} wide, ${fmtIn(board.depth)} below the hull, ${(board.area / IN2_PER_FT2).toFixed(1)} ft²`] });
    out.stock.push({ name: 'Daggerboard stave', t: BOARD.t, w: 3.5, length: L + 1, qty: Math.ceil(c / 3.25), group: 'rig',
      note: `edge-glued to ${fmtIn(c)}, shaped to a foil: round leading edge, fine trailing edge` });
    out.stock.push({ name: 'Trunk log', t: LOG, w: LOG, length: x1 - x0 + 2, qty: 2, group: 'rig', note: 'bedded in sealant on the hog, bolted through' });
    out.stock.push({ name: 'Trunk post', t: POST, w: BOARD.t + 2 * GAP, length: H + 2, qty: 2, group: 'rig', note: 'the headledges at each end of the slot' });
    out.hardware.push({ name: 'Shock cord and a stop', qty: 1, note: 'to hold the daggerboard up when it is raised' });
  }

  // ── the rudder, on the transom ──
  const aft = sections.find((s) => s.end === 'aft');
  if (p.rudder && aft) {
    const cl = aft.points.map((q) => ({ x: Number.isFinite(q.x) ? q.x : aft.x, z: q.z })).sort((a, b) => a.z - b.z);
    const lo = cl[0], hi = cl[cl.length - 1];
    const xAt = (z) => lo.x + ((z - lo.z) / (hi.z - lo.z || 1)) * (hi.x - lo.x);
    const Ar = RUDDER.frac * ctx.area * IN2_PER_FT2;
    const cr = Math.round(Math.sqrt(Ar / RUDDER.aspect) * 4) / 4;
    const below = Ar / cr;                                     // below the waterline
    const cheekTop = hi.z + 3, cheekBot = design.T - 2;
    // Hung on the transom face: the pintles' line runs parallel to the
    // transom, an inch and a half off it, so the rudder rakes with it. Hung
    // plumb from where the transom meets the water, a raked transom leans
    // back over the cheeks and the head of the blade - they were inside it.
    const le = xAt(design.T) - 1.5;                            // the leading edge, at the waterline
    const hang = (q) => ({ ...q, x: q.x + xAt(q.z) - xAt(design.T) });
    const cheekLen = cr * 0.75;
    const blade = [{ x: le, z: cheekBot + 4 }, { x: le, z: design.T - below }, { x: le - cr, z: design.T - below + 2 },
                   { x: le - cr * 0.75, z: cheekBot + 4 }].map(hang);
    out.model.push({ id: 'outfit-rudder-blade', kind: 'board', outfit: true, feature: 'rig', step: 'rig', name: 'Rudder blade',
      material: 'timber', flat: blade.map((q) => ({ u: q.x, v: q.z })), target: blade.map((q) => ({ x: q.x, y: -RUDDER.t / 2, z: q.z })),
      thickness: RUDDER.t, toward: { x: 0, y: 1, z: 0 }, rudder: { below, chord: cr, bottom: design.T - below },
      notes: [`${fmtIn(cr)} chord, ${fmtIn(below)} below the waterline`] });
    const ch = [{ x: le + 0.5, z: cheekBot }, { x: le + 0.5, z: cheekTop }, { x: le - cheekLen, z: cheekTop }, { x: le - cheekLen, z: cheekBot }].map(hang);
    for (const s of [1, -1]) {
      out.model.push({ id: `outfit-rudder-cheek-${s > 0 ? 'port' : 'stbd'}`, kind: 'board', outfit: true, feature: 'rig', step: 'rig',
        name: `Rudder cheek (${s > 0 ? 'port' : 'starboard'})`, material: 'ply', flat: ch.map((q) => ({ u: q.x, v: q.z })),
        target: ch.map((q) => ({ x: q.x, y: s * (RUDDER.t / 2 + GAP), z: q.z })), thickness: 0.5, toward: { x: 0, y: s, z: 0 },
        notes: ['½″ ply, a spacer between at the leading edge'] });
    }
    const tl = Math.min(48, Math.max(30, 0.3 * (hq.xMax - hq.xMin)));
    const head = hang({ x: le - cheekLen / 2, z: cheekTop - 1 });
    out.model.push({ id: 'outfit-tiller', kind: 'stick', outfit: true, feature: 'rig', step: 'rig', name: 'Tiller', material: 'timber',
      rails: bar({ x: head.x, y: 0, z: head.z }, { x: head.x + tl, y: 0, z: cheekTop + 4 }, 1.25),
      notes: [`${fmtIn(tl)}, through the cheeks' head`] });
    out.sheet.push({ id: 'outfit-rudder-cheek', kind: 'outfit', name: 'Rudder cheek', qty: 2,
      outline: ch.map((q) => ({ u: q.x - Math.min(...ch.map((c) => c.x)), v: q.z - cheekBot })),
      length: Math.max(...ch.map((c) => c.x)) - Math.min(...ch.map((c) => c.x)), width: cheekTop - cheekBot,
      note: '½″ ply (or two layers of the plank ply); bored for the pivot bolt and the gudgeons', marks: [] });
    out.stock.push({ name: 'Rudder blade stave', t: RUDDER.t, w: 3.5, length: below + (design.T - cheekBot) + 6, qty: Math.ceil(cr / 3.25),
      group: 'rig', note: `edge-glued to ${fmtIn(cr)}, foil-shaped; kicks up on a bolt through the cheeks` });
    out.stock.push({ name: 'Tiller', t: 1.25, w: 1.5, length: tl + 4, qty: 1, group: 'rig', note: 'hardwood (ash if you can get it)' });
    out.hardware.push({ name: 'Pintles and gudgeons', qty: 2, note: 'one pair near the transom top, one low' });
    out.hardware.push({ name: 'Rudder downhaul and cam cleat', qty: 1, note: 'holds the blade down; it kicks up when it touches' });
  }
  return out;
}
