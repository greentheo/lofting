// Rowing (DESIGN-SPEC.md 4.5, phase 5): oarlocks and oars.
//
// The oarlocks go about 12″ aft of the rowing thwart's aft edge - the rower
// faces aft, and the pin wants to be a forearm's length behind the seat. Each
// socket is let into a PAD, a block of hardwood on top of the gunwale (or of
// the side deck, where there is one), deep enough to bring the oarlock's
// throat up to a comfortable height over the seat: about 7″ is the usual
// figure (6–9″ works; rule of thumb). The pin stands over the middle of the
// gunwale, inwale to outwale.
//
// The spread is the distance between the two pins. The oars follow from it by
// the old rule: the inboard (handle end to the oarlock) is about 7/25 of the
// oar, and the inboard is half the spread plus half the handles' overlap, so
// the hands pass one over the other. Oars are sold in 6″ steps; bought ones
// are the nearest step, and the inboard is set by the rule from that length.
//
// The oars are gear, not boat: drawn shipped, in the rowing position, but not
// weighed with the hull (the Float tab takes gear with the crew).

import { featureParams } from './outfit.js';

const fmtIn = (v) => {
  const t = Math.round(v * 16); let n = t % 16, d = 16;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  const w = Math.floor(t / 16);
  return `${w || !n ? w : ''}${w && n ? ' ' : ''}${n ? `${n}/${d}` : ''}″`;
};
const mirror = (p) => ({ x: p.x, y: -p.y, z: p.z });
const fmtFt = (v) => { const ft = Math.floor(v / 12 + 1e-9), i = Math.round(v - ft * 12); return i ? `${ft}′ ${i}″` : `${ft}′`; };

export const INBOARD_RATIO = 7 / 25;
export const THROAT_LOW = 6, THROAT_HIGH = 9;

/** Oar length from the spread: inboard by the rule, then the 6″ step it is bought in. */
export function oarFor(spread, overlap = 2) {
  const inboard = spread / 2 + overlap / 2;
  const length = inboard / INBOARD_RATIO;
  const buy = Math.round(length / 6) * 6;
  return { inboard, length, buy, buyInboard: buy * INBOARD_RATIO };
}

/** A box between two corners along x, for a stick part: four corners at each end. */
function box(x0, x1, y0, y1, z0, z1) {
  const r = (x) => [{ x, y: y1, z: z1 }, { x, y: y1, z: z0 }, { x, y: y0, z: z0 }, { x, y: y0, z: z1 }];
  return [r(x0), r(x1)];
}

/** A square bar from a to b, side s, as rails. */
function bar(a, b, s, up = { x: 0, y: 0, z: 1 }) {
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

/**
 * @param {object} ctx  { hq, thwarts (model parts), gunwales params, deck (outfit.deck) }
 * @returns {{model, stock, hardware, findings, rowing}}
 */
export function buildRowing(project, ctx) {
  const out = { model: [], stock: [], hardware: [], findings: [], rowing: null };
  const p = featureParams(project, 'rowing');
  if (!p || !ctx.hq) return out;
  const { hq } = ctx;
  const thwarts = (ctx.thwarts || []).filter((q) => q.kind === 'board' && q.target?.length);
  const seat = thwarts[Math.min(thwarts.length - 1, Math.max(0, p.seat | 0))];
  if (!seat) {
    out.findings.push({ check: 'rowing', level: 'warn', size: 0, title: 'No thwart to row from',
      text: 'The oarlocks are placed from the rowing thwart. Switch on thwarts in the Outfit tab and add one.', parts: [] });
    return out;
  }
  const g = ctx.gunwales || {};
  const inW = g.inwale ? g.inwaleW : 0, outW = g.outwale ? g.outwaleW : 0;
  const seatAft = Math.min(...seat.target.map((q) => q.x));
  const seatTop = Math.max(...seat.target.map((q) => q.z));
  const x = seatAft - p.aft;
  if (x <= hq.xMin + p.padLen / 2) {
    out.findings.push({ check: 'rowing', level: 'error', size: hq.xMin + p.padLen / 2 - x,
      title: 'The oarlocks would be off the stern', text: 'Move the rowing thwart forward, or the oarlocks nearer it.',
      at: { x, y: 0, z: seatTop }, parts: [seat.id] });
    return out;
  }
  const sh = hq.sheerAt(x);
  // What the pad sits on: the side deck where there is one, else the gunwale.
  const deck = ctx.deck;
  const decked = deck && deck.side && deck.yc && x <= deck.xf && x >= (deck.p.aft ? deck.xa : -Infinity);
  // The gunwale's top, inwale's inner face to outwale's outer face - or, decked,
  // to the deck's edge: the outwale is below the deck there.
  // Laid square to a flaring side, each covers its thickness times the cosine
  // of the flare in plan.
  const cosF = Math.max(0.5, -hq.sideAt(x, sh.z - 0.5).dz);
  const yIn = sh.y - inW * cosF, yOut = sh.y + (decked ? hq.plank : (hq.plank + outW) * cosF);
  const pinY = (yIn + yOut) / 2;
  // The surface the pad beds on, at any point of its footprint: the deck's top,
  // or the gunwale - the sheer, with the inwale's top square to the flaring
  // side, so its inner edge stands a little higher.
  const under = (xx, y) => {
    if (decked) return deck.z(xx, y) + deck.deckT;
    // The inwale and outwale are laid square to the flaring side, so their tops
    // lean with it: up inboard, down outboard; the plank's edge between is level.
    const s = hq.sideAt(xx, hq.sheerAt(xx).z - 0.5), sh0 = hq.sheerAt(xx);
    const lean = -s.dy / Math.max(1e-6, -s.dz);
    if (y < sh0.y) return sh0.z + (sh0.y - y) * lean;
    if (y <= sh0.y + hq.plank) return sh0.z;
    return sh0.z - (y - sh0.y) * lean;
  };
  const x0 = x - p.padLen / 2, x1 = x + p.padLen / 2;
  const corner = { z00: under(x0, yIn), z01: under(x0, yOut), z10: under(x1, yIn), z11: under(x1, yOut) };
  const base = Math.max(under(x, yIn), under(x, yOut), under(x, pinY));
  const padH = p.padH > 0 ? p.padH
    : Math.min(4, Math.max(0.75, Math.ceil((p.throat - (base - seatTop)) * 4) / 4));
  const top = base + padH;
  const throat = top - seatTop;
  const spread = 2 * pinY;
  const oar = oarFor(spread, p.overlap);
  const L = p.make ? Math.round(oar.length) : oar.buy;
  const inboard = L * INBOARD_RATIO;

  // pads, pins
  for (const s of ['port', 'stbd']) {
    const f = s === 'stbd' ? mirror : (q) => q;
    const side = s === 'port' ? 'port' : 'starboard';
    out.model.push({ id: `outfit-oarlock-pad-${s}`, kind: 'stick', outfit: true, feature: 'rowing', step: 'rowing',
      name: `Oarlock pad (${side})`, side: s, material: 'timber',
      // Scribed to what it sits on underneath, its top level across at each end.
      rails: [[x0, corner.z00, corner.z01], [x1, corner.z10, corner.z11]].map(([xx, zi, zo]) => {
        const t = Math.max(zi, zo) + padH + (top - base - padH);
        return [{ x: xx, y: yOut, z: t }, { x: xx, y: yOut, z: zo }, { x: xx, y: yIn, z: zi }, { x: xx, y: yIn, z: t }];
      }).map((r) => r.map(f)),
      pad: { x0, x1, y0: yIn, y1: yOut, ...corner, top }, notes: [`${fmtIn(p.padLen)} × ${fmtIn(yOut - yIn)} × ${fmtIn(padH)}`] });
    out.model.push({ id: `outfit-oarlock-${s}`, kind: 'stick', outfit: true, feature: 'rowing', step: 'rowing', gear: true,
      name: `Oarlock (${side})`, side: s, rails: bar({ x, y: pinY, z: top - padH - 1 }, { x, y: pinY, z: top + 2.5 }, 0.6).map((r) => r.map(f)),
      pin: f({ x, y: pinY, z: top }), notes: [`spread ${fmtIn(spread)}`, `throat ${fmtIn(throat)} above the seat`] });
    // The oar shipped, square to the boat, the blade sloping down outboard.
    const slope = Math.tan((12 * Math.PI) / 180);
    const handle = { x, y: pinY - inboard, z: top + 1 + inboard * slope };
    const tip = { x, y: pinY + (L - inboard), z: top + 1 - (L - inboard) * slope };
    const bladeAt = 0.68;
    const neck = { x, y: handle.y + (tip.y - handle.y) * bladeAt, z: handle.z + (tip.z - handle.z) * bladeAt };
    out.model.push({ id: `outfit-oar-${s}`, kind: 'stick', outfit: true, feature: 'rowing', step: 'oars', gear: true,
      name: `Oar (${side})`, side: s, rails: bar(handle, neck, 1.6).map((r) => r.map(f)), oar: { length: L, inboard },
      notes: [`${fmtFt(L)}, ${fmtIn(inboard)} inboard`] });
    out.model.push({ id: `outfit-oar-blade-${s}`, kind: 'stick', outfit: true, feature: 'rowing', step: 'oars', gear: true,
      name: `Oar blade (${side})`, side: s,
      rails: (() => { const [a, b] = bar(neck, tip, 0.5, { x: 1, y: 0, z: 0 }); return [a, b].map((r) => r.map((q, k) => ({ ...q, x: q.x + (k < 2 ? 2.5 : -2.5) }))); })().map((r) => r.map(f)),
      notes: ['blade'] });
  }

  out.stock.push({ name: 'Oarlock pad', t: Math.min(padH, yOut - yIn), w: Math.max(padH, yOut - yIn), length: p.padLen + 1, qty: 2,
    group: 'rowing', note: `hardwood; on the ${decked ? 'side deck' : 'gunwale'}, bored for the socket, glued and bolted` });
  out.hardware.push({ name: 'Oarlock socket (top-mount)', qty: 2, note: `through the pads, ${fmtIn(spread)} apart` });
  out.hardware.push({ name: 'Oarlock (horn)', qty: 2, note: 'to suit the socket' });
  if (p.make) {
    out.stock.push({ name: 'Oar blank', t: 1.5, w: 3.5, length: L + 2, qty: 2, group: 'rowing',
      note: `${fmtFt(L)} oars, ${fmtIn(inboard)} inboard; loom planed round, blade cheeks glued on from the offcut` });
  } else {
    out.hardware.push({ name: `Oars, ${fmtFt(L)}`, qty: 2,
      note: `the nearest stock length to ${fmtFt(oar.length)}; leather at ${fmtIn(inboard)} from the handle; buttons to suit` });
  }
  out.rowing = { x, pinY, spread, top, base, padH, throat, seat: seat.id, seatTop, oar: { ...oar, length: L, inboard },
                 decked: !!decked, rule: oar };
  return out;
}
