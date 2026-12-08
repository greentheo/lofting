// Decks (DESIGN-SPEC.md 4.8, phase 4½).
//
// A foredeck over the bow, side decks along each gunwale and, if asked for, an
// aft deck over the stern: plywood on beams, with a carlin under the side
// decks' inner edge and a coaming standing on it round the cockpit. Every part
// is worked out from the hull, like the rest of the outfit.
//
// The deck's surface is the top of the beams:
//
//     z = zs(x) + crown(x) · (1 − (y / Y(x))²)
//
// zs is the sheer (the inwale's top), Y the half-breadth at the OUTSIDE of the
// planking (the deck covers the plank's top edge), and crown the rise at the
// centreline: the camber, so much per foot of the deck's full width. The ply
// lies on that surface, its thickness upwards.
//
// A crowned deck is not quite developable across its whole width - nothing
// that bends both ways is - so the foredeck is two halves that meet on the
// centreline over a king plank, each half bending one way, across the beams.
// Each piece is unrolled here row by row (developRows): rungs across the boat
// at every beam and between them, rows along it, each triangle laid down by
// its own side lengths. How far a diagonal comes out wrong is the distortion,
// the same honest figure the planks report; it is measured on rungs about two
// feet apart, where a plank's is measured on its stations.
//
// Lumber sizes are real inches (they do not scale with the boat); positions
// along the boat do.

import { featureParams } from './outfit.js';

const fmtIn = (v) => `${(Math.round(v * 16) / 16).toString()}″`;
/** A ply thickness the way it is sold: 1/4″, 3/8″, 1/2″. */
export function plyLabel(v) {
  const n16 = Math.round(v * 16), whole = Math.floor(n16 / 16);
  let n = n16 % 16, d = 16;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  return `${whole || !n ? whole : ''}${whole && n ? ' ' : ''}${n ? `${n}/${d}` : ''}″`;
}
const UP = { x: 0, y: 0, z: 1 };
const mirror = (p) => ({ x: p.x, y: -p.y, z: p.z });
const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const d2 = (a, b) => Math.hypot(a.u - b.u, a.v - b.v);

// Plywood bent cold round a curve in its own plane... it is not: a coaming
// bends across its thickness, and about a hundred times the thickness is a
// common rule of thumb for marine ply that size (thinner bends tighter).
export const PLY_BEND_RATIO = 100;
// A tank top's port wants a hand's clearance under the deck to turn the lid.
export const PORT_DECK_CLEAR = 2;
export const PORT_MARGIN = 1;
// Between a tank's top and the deck beams over it.
export const TANK_DECK_CLEAR = 0.5;
// Coarse rungs for the distortion figure.
const COARSE = 24;
// The distortion a deck piece may have before it is worth a warning.
export const DECK_DISTORTION = 0.125;

// ─── unrolling a piece row by row ──────────────────────────────────────

function circles(p0, r0, p1, r1) {
  const dx = p1.u - p0.u, dy = p1.v - p0.v;
  const d = Math.hypot(dx, dy);
  if (d < 1e-12) return null;
  // A hair of slack: rows that meet the next at a near-tangent still lay down.
  if (d > r0 + r1 + 1e-6 || d < Math.abs(r0 - r1) - 1e-6) return null;
  const a = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r0 * r0 - a * a));
  const mu = p0.u + (a * dx) / d, mv = p0.v + (a * dy) / d;
  return [{ u: mu + (h * dy) / d, v: mv - (h * dx) / d }, { u: mu - (h * dy) / d, v: mv + (h * dx) / d }];
}

const sideOf = (a, b, p) => Math.sign((b.u - a.u) * (p.v - a.v) - (b.v - a.v) * (p.u - a.u));

/**
 * Unroll a surface given as rows of 3D points (rows[k][i]: row k along the
 * piece, rung i across it) into the plane. Every rung length and every
 * row length is kept; so is one diagonal of each cell, and the other is the
 * distortion. Returned in grid order (index k*m + i), with the triangles and
 * the outline loop in that indexing.
 */
export function developRows(rows) {
  const K = rows.length - 1, m = rows[0].length;
  if (K < 1 || m < 2) return null;
  const F = rows.map(() => new Array(m));
  F[0][0] = { u: 0, v: 0 };
  F[1][0] = { u: 0, v: d3(rows[0][0], rows[1][0]) };
  if (F[1][0].v < 1e-9) return null;
  let distortion = 0;
  const ahead = (hits, from, dir) => {
    const s = (p) => (p.u - from.u) * dir.u + (p.v - from.v) * dir.v;
    return s(hits[0]) >= s(hits[1]) ? hits[0] : hits[1];
  };
  let fwd = { u: 1, v: 0 };
  for (let i = 1; i < m; i++) {
    const ha = circles(F[0][i - 1], d3(rows[0][i - 1], rows[0][i]), F[1][i - 1], d3(rows[1][i - 1], rows[0][i]));
    if (!ha) return null;
    F[0][i] = ahead(ha, F[0][i - 1], fwd);
    const st = { u: F[0][i].u - F[0][i - 1].u, v: F[0][i].v - F[0][i - 1].v };
    const l = Math.hypot(st.u, st.v);
    if (l > 1e-9) fwd = { u: st.u / l, v: st.v / l };
    const hb = circles(F[0][i], d3(rows[0][i], rows[1][i]), F[1][i - 1], d3(rows[1][i - 1], rows[1][i]));
    if (!hb) return null;
    F[1][i] = ahead(hb, F[1][i - 1], fwd);
    distortion = Math.max(distortion, Math.abs(d2(F[0][i - 1], F[1][i]) - d3(rows[0][i - 1], rows[1][i])));
  }
  for (let k = 2; k <= K; k++) {
    const P = F[k - 1], R = rows[k], Rp = rows[k - 1];
    const h0 = circles(P[0], d3(Rp[0], R[0]), P[1], d3(Rp[1], R[0]));
    if (!h0) return null;
    const away = sideOf(P[0], P[1], F[k - 2][0]);
    F[k][0] = sideOf(P[0], P[1], h0[0]) !== away ? h0[0] : h0[1];
    for (let i = 1; i < m; i++) {
      const h = circles(P[i], d3(Rp[i], R[i]), F[k][i - 1], d3(R[i - 1], R[i]));
      if (!h) return null;
      const dir = { u: P[i].u - P[i - 1].u, v: P[i].v - P[i - 1].v };
      F[k][i] = ahead(h, F[k][i - 1], dir);
      distortion = Math.max(distortion, Math.abs(d2(P[i - 1], F[k][i]) - d3(Rp[i - 1], R[i])));
    }
  }
  // Turned to run along its own length, like a plank, so its box is tight.
  const mid = (i) => ({ u: (F[0][i].u + F[K][i].u) / 2, v: (F[0][i].v + F[K][i].v) / 2 });
  const a = mid(0), b = mid(m - 1);
  const L = Math.hypot(b.u - a.u, b.v - a.v) || 1;
  const c = (b.u - a.u) / L, s = (b.v - a.v) / L;
  const flat = F.flat().map((p) => ({ u: (p.u - a.u) * c + (p.v - a.v) * s, v: -(p.u - a.u) * s + (p.v - a.v) * c }));
  const id = (k, i) => k * m + i;
  const tris = [];
  for (let k = 0; k < K; k++) {
    for (let i = 1; i < m; i++) {
      tris.push([id(k, i - 1), id(k + 1, i - 1), id(k, i)], [id(k, i), id(k + 1, i - 1), id(k + 1, i)]);
    }
  }
  const loop = [];
  for (let i = 0; i < m; i++) loop.push(id(0, i));
  for (let k = 1; k < K; k++) loop.push(id(k, m - 1));
  for (let i = m - 1; i >= 0; i--) loop.push(id(K, i));
  for (let k = K - 1; k >= 1; k--) loop.push(id(k, 0));
  const us = flat.map((p) => p.u), vs = flat.map((p) => p.v);
  return { flat, tris, loop, m, K, distortion,
           length: Math.max(...us) - Math.min(...us), width: Math.max(...vs) - Math.min(...vs) };
}

// ─── the deck's surface ────────────────────────────────────────────────

/** The deck surface and its extent, from the hull and the deck's settings. */
export function deckSurface(hq, p) {
  const Y = (x) => (hq.sheerAt(x).y ?? 0) + hq.plank;
  const crown = (x) => (p.camber / 12) * 2 * Y(x);
  const z = (x, y) => {
    const s = hq.sheerAt(x), w = Y(x);
    const f = Math.min(1, Math.abs(y) / w);
    return s.z + crown(x) * (1 - f * f);
  };
  return { Y, crown, z };
}

/** The deck's settings with its defaults, or null when there is no deck. */
export function deckParams(project) {
  return featureParams(project, 'deck');
}

/**
 * How far below the sheer a tank's top must stay when the deck's beams are
 * over it: the beam depth, the tank top's own thickness and a clearance.
 */
export function deckUnderSheer(project) {
  const p = deckParams(project);
  if (!p) return null;
  const b = featureParams(project, 'buoyancy');
  return p.beamDepth + (b?.thickness ?? 0.5) + TANK_DECK_CLEAR;
}

/** Where the foredeck stops aft and the aft deck stops forward. */
export function deckExtent(hq, p, stations, tanks) {
  const L = hq.xMax - hq.xMin;
  const at = (name) => (name == null ? null : stations.find((s) => String(s.station) === String(name))?.x ?? null);
  const bow = tanks?.find((t) => t.end === 'fore');
  const stern = tanks?.find((t) => t.end === 'aft');
  const xf = p.fore ? (at(p.foreTo) ?? bow?.x ?? hq.xMax - 0.3 * L) : hq.xMax;
  const xa = p.aft ? (at(p.aftTo) ?? stern?.x ?? hq.xMin + 0.22 * L) : hq.xMin;
  return { xf, xa };
}

/** Rungs from x0 to x1, at most `step` apart, landing exactly on every x in `must`. */
function rungs(x0, x1, step, must = []) {
  const fixed = [x0, ...must.filter((x) => x > x0 + 0.25 && x < x1 - 0.25), x1].sort((a, b) => a - b);
  const out = [];
  for (let j = 0; j + 1 < fixed.length; j++) {
    const a = fixed[j], b = fixed[j + 1];
    const n = Math.max(1, Math.ceil((b - a) / step));
    for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / n);
  }
  out.push(x1);
  return out;
}

/**
 * Where to cut a run from x0 to x1 so no piece is longer than `max`: only at
 * the x's in `cand` (beams, so every butt lands on one), the pieces as even as
 * those allow. `len(a, b)` is a piece's real length - along its curve, not
 * just fore and aft.
 */
export function cutPoints(x0, x1, cand, len, max) {
  const cuts = [];
  let start = x0;
  const xs = cand.filter((x) => x > x0 + 1 && x < x1 - 1).sort((a, b) => a - b);
  while (len(start, x1) > max) {
    const ok = xs.filter((x) => x > start + 6 && len(start, x) <= max);
    if (!ok.length) break;
    const n = Math.ceil(len(start, x1) / max);
    const want = len(start, x1) / n;
    const c = ok.reduce((b, x) => (Math.abs(len(start, x) - want) < Math.abs(len(start, b) - want) ? x : b));
    cuts.push(c); start = c;
  }
  return [x0, ...cuts, x1];
}

/** Length in plan along y = f(x) from a to b. */
const planLength = (f, a, b, step = 1) => {
  const n = Math.max(1, Math.ceil((b - a) / step));
  let L = 0;
  for (let i = 1; i <= n; i++) {
    const x0 = a + ((b - a) * (i - 1)) / n, x1 = a + ((b - a) * i) / n;
    L += Math.hypot(x1 - x0, f(x1) - f(x0));
  }
  return L;
};

/** Even beam positions between two supports, at most `spacing` apart, the supports themselves left out. */
function between(x0, x1, spacing) {
  const n = Math.ceil((x1 - x0) / spacing) - 1;
  return Array.from({ length: Math.max(0, n) }, (_, i) => x0 + ((x1 - x0) * (i + 1)) / (n + 1));
}

// ─── the whole deck ────────────────────────────────────────────────────

/**
 * @param {object} project
 * @param {object} hq          hullQuery on the mould line
 * @param {object} settings    scale, plankThickness
 * @param {object} ctx         { ply, stockLength, ends: {aft, fore}, tanks, stations, gunwales }
 * @returns {{sheet, stock, model, findings, deck}}
 */
export function buildDeck(project, hq, settings, ctx) {
  const out = { sheet: [], stock: [], model: [], findings: [], deck: null };
  const p = deckParams(project);
  if (!p || !hq || !(p.fore || p.side || p.aft)) return out;
  const S = deckSurface(hq, p);
  // The deck's own ply (¼″ by default), nested on its own sheets unless it is
  // the plank ply.
  const ply = p.plyThickness > 0 ? p.plyThickness : ctx.ply;
  const stock = Math.abs(ply - ctx.ply) > 1e-6 ? `${plyLabel(ply)} ply` : undefined;
  const layers = Math.max(1, Math.round(p.layers || 1));
  const deckT = layers * ply;
  const inwaleW = ctx.gunwales?.inwale ? ctx.gunwales.inwaleW : 0;
  // Where a beam's end meets the inwale's inner face, at its top: the inwale
  // lies square to the side, so on a flared side (a kayak's) its face is
  // further out than a plank and an inwale's width in from the outside.
  const inwaleH = ctx.gunwales?.inwaleH ?? 1;
  const faceY = (x) => {
    if (!inwaleW) return S.Y(x) - hq.plank;
    const c = hq.sheerAt(x);
    const sd = hq.sideAt(x, c.z - Math.min(inwaleH, 1) / 2);
    return c.y + sd.dz * inwaleW;
  };
  const { xf, xa } = deckExtent(hq, p, ctx.stations || [], ctx.tanks || []);
  const xMin = hq.xMin + 0.05, xMax = hq.xMax - 0.05;
  const ends = ctx.ends || { aft: hq.xMin + 0.25, fore: hq.xMax - 2 };
  const side = p.side && p.width > 0;
  const yc = (x) => Math.max(p.king / 2 + 1, S.Y(x) - p.width);         // the side decks' inner edge
  const plyNote = `${layers > 1 ? `glue up ${layers} layers of` : 'one layer of'} ${fmtIn(ply)} ply`;
  const stockLength = ctx.stockLength || 92;
  const pieces = [];

  if (xf <= xa + 6) {
    out.findings.push({ check: 'deck', level: 'error', size: xa + 6 - xf,
      title: 'The foredeck and the aft deck overlap',
      text: 'The foredeck reaches further aft than the aft deck reaches forward. Move one of them.',
      at: { x: xf, y: 0, z: S.z(xf, 0) }, parts: [] });
    return out;
  }

  // ── beams ──
  // Full beams under the foredeck (and aft deck), half beams under the side
  // decks, from the inwale's inner face to the carlin's outer face.
  const fullX = [], halfX = [];
  if (p.fore) {
    fullX.push({ x: xf, toward: 1, edge: true, where: 'foredeck' });
    for (const x of between(xf, ends.fore - p.beamThick, p.beamSpacing)) fullX.push({ x, toward: 0, where: 'foredeck' });
  }
  if (p.aft) {
    fullX.push({ x: xa, toward: -1, edge: true, where: 'aft deck' });
    for (const x of between(ends.aft + p.beamThick, xa, p.beamSpacing)) fullX.push({ x, toward: 0, where: 'aft deck' });
  }
  if (side) {
    const lo = p.aft ? xa : ends.aft;
    const hi = p.fore ? xf : ends.fore;
    for (const x of between(lo, hi, p.beamSpacing)) halfX.push({ x, toward: 0 });
  }
  const beamAt = new Set([...fullX, ...halfX].map((b) => b.x));
  const beams = [];
  const crownCurve = (x, y0, y1, n = 12) => Array.from({ length: n + 1 }, (_, i) => {
    const y = y0 + ((y1 - y0) * i) / n;
    return { u: y, v: S.z(x, y) };
  });
  const beamPart = (b, y0, y1, id, name, sideKey) => {
    const top = crownCurve(b.x, y0, y1);
    const flat = [...top, ...top.slice().reverse().map((q) => ({ u: q.u, v: q.v - p.beamDepth }))];
    const x0 = b.toward === 1 ? b.x : b.toward === -1 ? b.x : b.x - p.beamThick / 2;
    const dir = b.toward === -1 ? -1 : 1;
    const f = sideKey === 'stbd' ? mirror : (q) => q;
    const rise = Math.max(...top.map((q) => q.v)) - Math.min(...top.map((q) => q.v));
    const part = {
      id, kind: 'board', outfit: true, feature: 'deck', step: 'deck-framing', name, side: sideKey || null,
      material: 'timber', flat: sideKey === 'stbd' ? flat.map((q) => ({ u: -q.u, v: q.v })) : flat,
      target: flat.map((q) => f({ x: x0, y: q.u, z: q.v })), thickness: p.beamThick, toward: { x: dir, y: 0, z: 0 },
      x: b.x, y0, y1, top: top.map((q) => f({ x: b.x, y: q.u, z: q.v })),
      notes: [`${fmtIn(p.beamThick)} × ${fmtIn(p.beamDepth)}, ${fmtIn(Math.abs(y1 - y0))} long`, `top cambered ${fmtIn(rise)}`],
    };
    beams.push(part);
    out.model.push(part);
    return { rise, len: Math.abs(y1 - y0) };
  };
  fullX.sort((a, b) => b.x - a.x).forEach((b, i) => {
    const Yi = faceY(b.x);
    if (!(Yi > 1)) return;
    const r = beamPart(b, -Yi, Yi, `outfit-deck-beam-${i}`, `Deck beam ${i + 1} (${b.where})`);
    out.stock.push({ name: `Deck beam ${i + 1}`, part: `outfit-deck-beam-${i}`, t: p.beamThick, w: p.beamDepth + r.rise, length: r.len + 1, qty: 1,
      group: 'deck', note: `${b.where}${b.edge ? ', at the cockpit' : ''}; sawn to the camber from ${fmtIn(p.beamDepth + r.rise)} stock` });
  });
  let narrow = null;
  halfX.sort((a, b) => b.x - a.x).forEach((b, i) => {
    const y0 = yc(b.x) + p.carlinW, y1 = faceY(b.x);
    if (y1 - y0 < 1) { narrow = narrow || b; return; }
    let r;
    for (const s of ['port', 'stbd']) {
      r = beamPart(b, y0, y1, `outfit-deck-halfbeam-${i}-${s}`, `Half beam ${i + 1} (${s === 'port' ? 'port' : 'starboard'})`, s);
    }
    out.stock.push({ name: `Half beam ${i + 1}`, t: p.beamThick, w: p.beamDepth + r.rise, length: r.len + 1, qty: 2,
      group: 'deck', note: 'inwale to carlin, one a side' });
  });
  if (narrow) {
    out.findings.push({ check: 'deck', level: 'warn', size: 1,
      title: 'No room for a half beam between the inwale and the carlin',
      text: `At x ${fmtIn(narrow.x)} the side deck is too narrow to carry a beam under it. Widen the side deck or fit a cleat instead.`,
      at: { x: narrow.x, y: yc(narrow.x), z: S.z(narrow.x, yc(narrow.x)) }, parts: [] });
  }

  // ── deck pieces ──
  // A piece is rows along the boat at fractions across it, rungs at every
  // beam and between; split at beams so no piece is longer than the stock.
  const develop = (name, idBase, x0, x1, yRow, note) => {
    const must = [...beamAt];
    const fine = rungs(x0, x1, 3, must);
    const rowsAt = (xs) => yRow.map((fy) => xs.map((x) => { const y = fy(x); return { x, y, z: S.z(x, y) }; }));
    // Split where needed, at beams, by the longest edge's length.
    const len = (a, b) => Math.max(...[yRow[0], yRow[yRow.length - 1]].map((f) => planLength(f, a, b)));
    const bounds = cutPoints(x0, x1, must, len, stockLength);
    const made = [];
    for (let j = 0; j + 1 < bounds.length; j++) {
      const a = bounds[j], b = bounds[j + 1];
      const xs = fine.filter((x) => x >= a - 1e-9 && x <= b + 1e-9);
      const rows = rowsAt(xs);
      const dev = developRows(rows);
      const coarseXs = rungs(a, b, COARSE);
      const coarse = developRows(rowsAt(coarseXs));
      const letter = bounds.length > 2 ? ` ${String.fromCharCode(65 + j)}` : '';
      const id = `${idBase}${bounds.length > 2 ? `-${String.fromCharCode(97 + j)}` : ''}`;
      if (!dev) {
        out.findings.push({ check: 'deck', level: 'error', size: 1, title: `${name}${letter} will not lie flat`,
          text: 'It could not be unrolled into the plane. Check the deck settings against the hull.',
          at: rows[0][0], parts: [] });
        continue;
      }
      const target = rows.flat();
      const piece = { id, name: `${name}${letter}`, dev, target, distortion: coarse ? coarse.distortion : dev.distortion,
                      x0: a, x1: b, rows };
      made.push(piece);
      pieces.push(piece);
      const outline = dev.loop.map((k) => dev.flat[k]);
      const us = outline.map((q) => q.u), vs = outline.map((q) => q.v);
      const minU = Math.min(...us), minV = Math.min(...vs);
      out.sheet.push({ id, kind: 'outfit', stock, name: `${name}${letter}`, qty: 2 * layers,
        outline: outline.map((q) => ({ u: q.u - minU, v: q.v - minV })),
        length: Math.max(...us) - minU, width: Math.max(...vs) - minV, marks: [],
        note: `${plyNote}; ${note}${bounds.length > 2 ? '; butts land on a beam' : ''}` });
    }
    return made;
  };

  if (p.fore) {
    // Two halves, centreline to the deck edge, from the cockpit to the stem.
    develop('Foredeck half', 'outfit-deck-fore', xf, xMax,
      [0, 1 / 3, 2 / 3, 1].map((f) => (x) => f * S.Y(x)),
      'one a side, cut half face-down for starboard; they meet on the king plank');
  }
  if (p.aft) {
    develop('Aft deck half', 'outfit-deck-aft', xMin, xa,
      [0, 1 / 3, 2 / 3, 1].map((f) => (x) => f * S.Y(x)),
      'one a side, cut half face-down for starboard; they meet on a king plank or a beam');
  }
  if (side) {
    const lo = p.aft ? xa : xMin, hi = p.fore ? xf : xMax;
    develop('Side deck', 'outfit-deck-side', lo, hi,
      [0, 0.5, 1].map((f) => (x) => yc(x) + f * (S.Y(x) - yc(x))),
      'one a side, cut half face-down for starboard');
  }
  for (const pc of pieces) {
    for (const s of ['port', 'stbd']) {
      const f = s === 'stbd' ? mirror : (q) => q;
      out.model.push({
        id: `${pc.id}-${s}`, kind: 'board', outfit: true, feature: 'deck', step: 'deck', name: `${pc.name} (${s === 'port' ? 'port' : 'starboard'})`,
        side: s, material: 'ply', flat: pc.dev.flat, target: pc.target.map(f), tris: pc.dev.tris, loop: pc.dev.loop,
        thickness: deckT, toward: UP, distortion: pc.distortion, grid: { rows: pc.dev.K + 1, m: pc.dev.m },
        notes: [plyNote, `${fmtIn(pc.dev.length)} × ${fmtIn(pc.dev.width)}`, `distortion ${fmtIn(pc.distortion)}`],
      });
    }
  }

  // ── carlins and the king plank ──
  const sticks = [];
  if (side) {
    const lo = (p.aft ? xa + p.beamThick : ends.aft), hi = p.fore ? xf : ends.fore;
    const path = [];
    for (const x of rungs(lo, hi, 2)) { const y = yc(x); path.push({ x, y, z: S.z(x, y) }); }
    const rails = path.map((c) => {
      const yo = c.y + p.carlinW;
      const zo = S.z(c.x, yo);
      return [c, { ...c, z: c.z - p.carlinH }, { x: c.x, y: yo, z: zo - p.carlinH }, { x: c.x, y: yo, z: zo }];
    });
    const len = path.reduce((s, q, i) => (i ? s + d3(q, path[i - 1]) : 0), 0);
    const nl = Math.max(1, Math.round(p.carlinLayers || 1));
    const strip = p.carlinW / nl;
    for (const s of ['port', 'stbd']) {
      const f = s === 'stbd' ? mirror : (q) => q;
      const part = { id: `outfit-carlin-${s}`, kind: 'stick', outfit: true, feature: 'deck', step: 'deck-framing',
        name: `Carlin (${s === 'port' ? 'port' : 'starboard'})`, side: s, rails: rails.map((r) => r.map(f)),
        path: path.map(f), strip, layers: nl, width: p.carlinW, notes: [`${nl} strips ${fmtIn(strip)} × ${fmtIn(p.carlinH)}, ${fmtIn(len)} long`] };
      sticks.push(part); out.model.push(part);
    }
    out.stock.push({ name: 'Carlin strip', t: strip, w: p.carlinH, length: len + 2, qty: 2 * nl, group: 'deck',
      note: `${nl} strip${nl > 1 ? 's' : ''} a side, glued up in place under the side deck's inner edge` });
  }
  if (p.fore) {
    // Under the seam between the two halves, let into the beam tops.
    const hi = Math.min(xMax - 1, ends.fore + 0.35 * (hq.xMax - ends.fore));
    const path = rungs(xf, hi, 2).map((x) => ({ x, y: 0, z: S.z(x, 0) }));
    const k = p.king / 2, kd = p.beamThick;
    const rails = path.map((c) => {
      const zk = S.z(c.x, k);
      return [{ x: c.x, y: k, z: zk }, { x: c.x, y: k, z: zk - kd }, { x: c.x, y: -k, z: zk - kd }, { x: c.x, y: -k, z: zk }];
    });
    const len = path.reduce((s, q, i) => (i ? s + d3(q, path[i - 1]) : 0), 0);
    const part = { id: 'outfit-king-plank', kind: 'stick', outfit: true, feature: 'deck', step: 'deck-framing',
      name: 'King plank', side: null, rails, path, notes: [`${fmtIn(p.king)} × ${fmtIn(kd)}, ${fmtIn(len)} long`] };
    sticks.push(part); out.model.push(part);
    out.stock.push({ name: 'King plank', t: kd, w: p.king, length: len + 2, qty: 1, group: 'deck',
      note: 'on the centreline under the foredeck seam, let into the beam tops' });
  }

  // ── coaming ──
  // Plumb sides against the carlins' inner faces, and a front across the
  // forward end of the cockpit; a plumb strip flattens exactly - along its
  // length in plan, and straight up.
  const coaming = [];
  const ct = Math.max(1, Math.round(p.coamingLayers || 1)) * ply;            // laminated from the deck ply
  const flood = [];
  if (side && p.coaming > 0) {
    const lo = p.aft ? xa : xMin, hi = p.fore ? xf : xMax;
    const xs = rungs(lo, hi, 3, [...beamAt]);
    const bot = xs.map((x) => { const y = yc(x); return { x, y, z: S.z(x, y) - p.carlinH }; });
    const top = xs.map((x) => { const y = yc(x); return { x, y, z: S.z(x, y) + deckT + p.coaming }; });
    let u = 0;
    const flatB = [], flatT = [];
    xs.forEach((x, i) => {
      if (i) u += Math.hypot(x - xs[i - 1], yc(x) - yc(xs[i - 1]));
      flatB.push({ u, v: bot[i].z }); flatT.push({ u, v: top[i].z });
    });
    const m = xs.length;
    const flat = [...flatB, ...flatT];
    const tris = [];
    for (let i = 1; i < m; i++) tris.push([i - 1, m + i - 1, i], [i, m + i - 1, m + i]);
    const loop = [...Array(m).keys(), ...Array.from({ length: m }, (_, i) => 2 * m - 1 - i)];
    // Cut in pieces to the sheet, butted at a beam with a block behind the joint.
    const uAt = (x) => flatB[xs.findIndex((q) => Math.abs(q - x) < 1e-9)]?.u ?? planLength(yc, lo, x);
    const bounds = cutPoints(lo, hi, [...beamAt], (a, b) => uAt(b) - uAt(a), stockLength);
    for (let j = 0; j + 1 < bounds.length; j++) {
      const i0 = xs.findIndex((x) => Math.abs(x - bounds[j]) < 1e-9), i1 = xs.findIndex((x) => Math.abs(x - bounds[j + 1]) < 1e-9);
      const B = flatB.slice(i0, i1 + 1), T = flatT.slice(i0, i1 + 1);
      const outline = [...B, ...T.slice().reverse()];
      const uMin = B[0].u, vMin = Math.min(...outline.map((q) => q.v));
      const many = bounds.length > 2;
      out.sheet.push({ id: `outfit-coaming-side${many ? `-${String.fromCharCode(97 + j)}` : ''}`, kind: 'outfit', stock,
        name: `Coaming side${many ? ` ${String.fromCharCode(65 + j)}` : ''}`, qty: 2 * Math.max(1, Math.round(p.coamingLayers || 1)),
        outline: outline.map((q) => ({ u: q.u - uMin, v: q.v - vMin })), length: B[B.length - 1].u - uMin,
        width: Math.max(...outline.map((q) => q.v)) - vMin, marks: [],
        note: `${fmtIn(ct)} ply; fastened to the carlin's inner face, ${fmtIn(p.coaming)} above the deck`
          + (many ? '; pieces butt at a beam, with a ply block glued behind the joint' : '') });
    }
    for (const s of ['port', 'stbd']) {
      const f = s === 'stbd' ? mirror : (q) => q;
      const part = { id: `outfit-coaming-${s}`, kind: 'board', outfit: true, feature: 'deck', step: 'coaming',
        name: `Coaming (${s === 'port' ? 'port' : 'starboard'})`, side: s, material: 'ply',
        flat, target: [...bot, ...top].map(f), tris, loop, thickness: ct, toward: { x: 0, y: s === 'port' ? -1 : 1, z: 0 },
        top: top.map(f), bottom: bot.map(f), ply: ct, notes: [`${fmtIn(ct)} ply`, `${fmtIn(p.coaming)} above the deck`] };
      coaming.push(part); out.model.push(part);
    }
    for (const q of top) flood.push({ x: q.x, y: q.y, z: q.z });
  } else if (side) {
    for (const x of rungs(p.aft ? xa : xMin, p.fore ? xf : xMax, 3)) { const y = yc(x); flood.push({ x, y, z: S.z(x, y) + deckT }); }
  }
  const front = (x, dir, id, name) => {
    const w = side ? yc(x) : S.Y(x) - hq.plank;
    const topZ = (y) => S.z(x, y) + deckT + (p.coaming > 0 ? p.coaming : 0);
    const n = 12;
    const T = Array.from({ length: n + 1 }, (_, i) => { const y = -w + (2 * w * i) / n; return { u: y, v: topZ(y) }; });
    const B = T.slice().reverse().map((q) => ({ u: q.u, v: S.z(x, q.u) - p.beamDepth }));
    for (const q of T) flood.push({ x, y: Math.abs(q.u), z: q.v });
    if (!(p.coaming > 0)) return;
    const flat = [...T, ...B];
    const part = { id, kind: 'board', outfit: true, feature: 'deck', step: 'coaming', name, side: null, material: 'ply',
      flat, target: flat.map((q) => ({ x, y: q.u, z: q.v })), thickness: ct, toward: { x: dir, y: 0, z: 0 },
      top: T.map((q) => ({ x, y: q.u, z: q.v })), notes: [`${fmtIn(ct)} ply`, `${fmtIn(2 * w)} across`] };
    coaming.push(part); out.model.push(part);
    const us = flat.map((q) => q.u), vs = flat.map((q) => q.v);
    out.sheet.push({ id, kind: 'outfit', stock, name, qty: Math.max(1, Math.round(p.coamingLayers || 1)),
      outline: flat.map((q) => ({ u: q.u + w, v: q.v - Math.min(...vs) })), length: Math.max(...us) - Math.min(...us),
      width: Math.max(...vs) - Math.min(...vs), marks: [],
      note: `${fmtIn(ct)} ply; against the beam at the cockpit's ${dir < 0 ? 'forward' : 'after'} end` });
  };
  if (p.fore) front(xf, -1, 'outfit-coaming-front', 'Coaming front');
  if (p.aft) front(xa, 1, 'outfit-coaming-back', 'Coaming back');
  // No aft deck: the cockpit is open to the transom's top between the carlins.
  if (!p.aft) {
    const w = side ? yc(xMin) : S.Y(xMin);
    const s = hq.sheerAt(hq.xMin);
    for (let i = 0; i <= 6; i++) flood.push({ x: hq.xMin, y: (w * i) / 6, z: s.z });
  }

  out.deck = {
    p, xf, xa, deckT, layers, ply, stock, side, Y: S.Y, z: S.z, yc: side ? yc : null, crown: S.crown,
    beams, sticks, coaming, pieces: pieces.map((q) => ({ id: q.id, name: q.name, distortion: q.distortion, x0: q.x0, x1: q.x1,
                                                        length: q.dev.length, width: q.dev.width })),
    flood,
    // The deck in section at x, for the Float pictures: where it is decked,
    // the half-breadth of the opening (0 = decked right across) and heights.
    at: (x) => {
      const decked = x >= xf - 1e-9 || (p.aft && x <= xa + 1e-9);
      const Yx = S.Y(x), open = decked ? 0 : (side ? yc(x) : Yx);
      return { x, Y: Yx, open, edge: S.z(x, Yx), centre: S.z(x, 0), inner: open ? S.z(x, open) : null,
               coaming: open && p.coaming > 0 ? S.z(x, open) + deckT + p.coaming : null, t: deckT };
    },
  };
  return out;
}

// ─── ports in the tank tops ────────────────────────────────────────────

/**
 * Where a screw-in port goes in a tank top: on the centreline, in the widest
 * clear stretch between the tank's ends and any frame inside it, where the
 * top is wide enough. Null if it will not fit.
 */
export function portPlace(tank, xa, xf, hq, r, frameXs = [], frameT = 0.75) {
  const stops = [xa, xf, ...frameXs.filter((x) => x > xa && x < xf)].sort((a, b) => a - b);
  let best = null;
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i] + (i ? frameT / 2 : 0), b = stops[i + 1] - (i + 2 < stops.length ? frameT / 2 : 0);
    if (b - a < 2 * (r + PORT_MARGIN)) continue;
    // Try the middle first, then towards the open, wider end.
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const x = a + (b - a) * t;
      const lo = x - r - PORT_MARGIN, hi = x + r + PORT_MARGIN;
      if (lo < a || hi > b) continue;
      const w = Math.min(hq.breadthAt(lo, tank.top) ?? 0, hq.breadthAt(x, tank.top) ?? 0, hq.breadthAt(hi, tank.top) ?? 0);
      if (w >= r + PORT_MARGIN && (!best || b - a > best.room)) { best = { x, y: 0, r, room: b - a, w }; break; }
    }
  }
  return best;
}

/** A circle as a closed run of mark segments, in a part's (u, v). */
export function circleMarks(cu, cv, r, label, n = 24) {
  const pts = Array.from({ length: n + 1 }, (_, i) => ({ u: cu + r * Math.cos((2 * Math.PI * i) / n), v: cv + r * Math.sin((2 * Math.PI * i) / n) }));
  return pts.slice(0, -1).map((a, i) => ({ a, b: pts[i + 1], ...(i === 0 && label ? { label } : {}) }));
}
