// Does it go together? Measured, not animated.
//
// Folding a panel back onto the hull it was unrolled from cannot find anything:
// it is the derivation run backwards, and it lands perfectly every time by
// construction. What CAN find a mistake is comparing pieces that were made by
// different code and have to meet - the transom expansion against the plank
// ends, the setup table against the moulds, the backbone against the bottom.
// Each of those is two calculations of one physical thing, and a disagreement
// between them is a piece of plywood that will not fit.
//
// Every finding carries its size, in the project's units, and the point on the
// boat where it happens, so the viewer can fly there. Same rule as everywhere
// else in the app: anything wrong is named, with how wrong.

import { buildModel } from './buildmodel.js';
import { centrelineDrift } from './sections.js';
import { realAround } from './planking.js';
import { tightestPlanBend, BEND_RATIO } from './outfit.js';
import { PLY_BEND_RATIO, DECK_DISTORTION, PORT_DECK_CLEAR, PORT_MARGIN, TANK_DECK_CLEAR } from './deck.js';
import { THROAT_LOW, THROAT_HIGH } from './rowing.js';

const fmtIn = (v) => `${v.toFixed(3)}"`;

// Checks whose finding the package already states in its own words, from the
// planking or the nest. Said twice, a warning list stops being read.
const SAID_ELSEWHERE = new Set(['twist', 'butts', 'uncut', 'girth']);

/**
 * Build the model and check it, for callers that are not the Build tab - the
 * Guide and the package. Never throws: a project half traced is not an error
 * here, it is just not ready to check.
 *
 * @param {{fmt?, settings?, forPackage?: boolean}} opts
 *   forPackage  leave out what the package already warns about
 * @returns {{findings: Array, ready: boolean}}
 */
export function checkProject(project, settings, opts = {}) {
  let model;
  try {
    model = buildModel(project, settings);
  } catch {
    return { findings: [], ready: false };
  }
  const ready = model.parts.some((p) => p.kind === 'panel');
  if (!ready) return { findings: [], ready };
  let findings = fitCheck(model, opts);
  // The bow failing to close is the centreline drift, which the Guide and the
  // package already explain with the fix spelled out. One voice for it.
  if (centrelineDrift(project)) findings = findings.filter((f) => !(f.check === 'ends' && /stem/.test(f.title)));
  if (opts.forPackage) findings = findings.filter((f) => !SAID_ELSEWHERE.has(f.check));
  return { findings, ready };
}

/**
 * @param {object} model  from buildModel
 * @param {{fmt?: (inches) => string, tolerance?: number}} opts
 * @returns {Array<{check, level, title, text, size, at, parts}>}
 *   level  'error' will not fit as cut; 'warn' fits but worth changing;
 *          'note' expected, but something to know before you cut
 */
export function fitCheck(model, opts = {}) {
  const fmt = opts.fmt || fmtIn;
  const tol = opts.tolerance ?? Math.max(1 / 32, 0.002 * (model.beam || 0));
  const out = [];
  const say = (f) => out.push({ parts: [], level: 'warn', ...f });

  checkTransom(model, say, fmt, tol);
  checkEnds(model, say, fmt);
  checkMouldSetup(model, say, fmt, tol);
  checkMouldsInside(model, say, fmt, tol);
  checkBackbone(model, say, fmt, tol);
  checkTimberJoins(model, say, fmt, tol);
  checkStemFit(model, say, fmt, tol);
  checkStemPost(model, say, fmt, tol);
  checkLaps(model, say, fmt, tol);
  checkGirth(model, say, fmt);
  checkDistortion(model, say, fmt);
  checkButts(model, say);
  checkUncut(model, say);
  checkOutfit(model, say, fmt, tol);
  checkFrames(model, say, fmt, tol);
  checkFloorboards(model, say, fmt, tol);
  checkDeck(model, say, fmt, tol);
  checkPorts(model, say, fmt);
  checkRowing(model, say, fmt, tol);
  checkRig(model, say, fmt);

  const rank = { error: 0, warn: 1, note: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || b.size - a.size);
}

const panelsOf = (model, strake) => model.parts.filter((p) => p.kind === 'panel' && p.strake === strake && p.side === 'port');
/** The pieces of a plank that actually reach a given rung - a finding at the transom is not the bow piece's business. */
const piecesAt = (model, strake, rung) => panelsOf(model, strake)
  .filter((p) => rung >= p.range[0] && rung <= p.range[1]).map((p) => p.id);
const lerp = (a, b, t) => a + (b - a) * t;

/** Interpolate a value along a sorted key. */
function along(pts, key, val, x) {
  if (!pts.length) return null;
  if (x <= pts[0][key]) return pts[0][val];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (x >= a[key] && x <= b[key]) {
      const t = b[key] - a[key] < 1e-12 ? 0 : (x - a[key]) / (b[key] - a[key]);
      return lerp(a[val], b[val], t);
    }
  }
  return pts[pts.length - 1][val];
}

// ─── 1. the transom against the plank ends ────────────────────────────────
//
// The best single check in the set. The expanded transom comes out of
// transom.js; the planks' aft ends come out of the end section the planking was
// developed to. Separate code, separately offset, and they have to meet all the
// way up the edge.
function checkTransom(model, say, fmt, tol) {
  const { transom, ends, planking } = model.sources;
  if (!planking || !planking.strakes.length) return;
  const t = model.settings.plankThickness || 0;
  if (!transom || !transom.points || transom.points.length < 2) return;
  if (!ends.aft) {
    say({ check: 'transom', level: 'error', size: 1,
      title: 'The planks never reach the transom',
      text: 'There is a transom, but the planking could not find where the hull lines cross it, '
        + 'so every plank stops at the aftmost station and leaves the transom standing on its own. '
        + 'Check the sheer and chine are traced far enough aft in the profile to cross the transom line.',
      at: { x: transom.points[0].x, y: 0, z: transom.points[0].z }, parts: ['transom'] });
    return;
  }

  // Measured in the transom's OWN plane, expanded: half-breadth across, and
  // distance up the raked face. Comparing widths at a height would be wrong at
  // the foot of a flat-bottomed transom, where the edge runs level and one
  // height has every width from the centreline to the chine.
  const byZ = transom.points.slice().sort((a, b) => a.z - b.z);
  const sAt = (z) => along(byZ, 'z', 's', z);
  const edge = transom.points.map((q) => ({ y: Math.abs(q.y), s: q.s }));
  // Closed along the centreline: the transom is a panel, not just its edge.
  const poly = [{ y: 0, s: edge[0].s }, ...edge, { y: 0, s: edge[edge.length - 1].s }];

  const seen = new Map();
  for (const st of planking.strakes) {
    for (const e of st.edges) {
      const p = e[0];
      const key = `${p.y.toFixed(4)},${p.z.toFixed(4)}`;
      if (!seen.has(key)) seen.set(key, { p, strake: st.name });
    }
  }
  const zTop = byZ[byZ.length - 1].z;
  for (const { p, strake } of seen.values()) {
    const where = landingName(model, p);
    const parts = ['transom', ...piecesAt(model, strake, 0)];
    if (p.z > zTop + tol) {
      const over = p.z - zTop;
      say({ check: 'transom', level: over > 0.125 ? 'error' : 'note', size: over,
        title: `Planks run ${fmt(over)} past the top of the transom`,
        text: `At the ${where} the planking reaches ${fmt(over)} higher than the transom's `
          + 'top edge, so there is nothing for it to fasten to. '
          + (over > 0.125 ? 'Usually the transom line in the profile stops short of the sheer — '
            + 'carry it up to meet it.' : 'Small enough to plane off when you fair the sheer.'),
        at: p, parts });
      continue;
    }
    const q = { y: Math.abs(p.y), s: sAt(p.z) };
    const d = distToPolyline(q, poly);
    if (d <= tol) continue;
    const inside = pointInPolygon(q, poly);
    if (inside) {
      const isThickness = t > 0 && Math.abs(d - t) < Math.max(tol, t * 0.6);
      say({ check: 'transom', level: isThickness ? 'warn' : (d > 0.125 ? 'error' : 'warn'), size: d,
        title: `Transom ${fmt(d)} proud of the planks at the ${where}`,
        text: isThickness
          ? `The transom is expanded from the OUTSIDE of the hull, and the planks are developed `
            + `on its inside, ${fmt(t)} in. If the planks lap over the transom's edge — the usual `
            + `way on a ply boat — plane the transom ${fmt(d)} smaller here, or it stands proud `
            + `of the planking. If they butt onto its face, leave it.`
          : `The transom and the plank ends disagree by ${fmt(d)}: the transom traced in the `
            + `half-breadth view does not match where the hull lines say its edge is. Trace it `
            + `again, or delete the half-breadth transom and let it be derived from the hull.`,
        at: p, parts });
    } else {
      say({ check: 'transom', level: d > 0.125 ? 'error' : 'warn', size: d,
        title: `Planks overhang the transom by ${fmt(d)} at the ${where}`,
        text: `The plank ends sit ${fmt(d)} outside the transom's edge, so there is nothing `
          + `under them to fasten to. The transom traced in the half-breadth view is smaller `
          + `than the hull lines say it should be.`,
        at: p, parts });
    }
  }
}

function distToPolyline(p, poly) {
  let best = Infinity;
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i], b = poly[i + 1];
    const dy = b.y - a.y, ds = b.s - a.s;
    const l2 = dy * dy + ds * ds;
    const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.y - a.y) * dy + (p.s - a.s) * ds) / l2));
    best = Math.min(best, Math.hypot(p.y - (a.y + t * dy), p.s - (a.s + t * ds)));
  }
  return best;
}

function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.s > p.s) !== (b.s > p.s)
        && p.y < ((b.y - a.y) * (p.s - a.s)) / (b.s - a.s || 1e-18) + a.y) inside = !inside;
  }
  return inside;
}

/** The plan's own name for the line a landing point is on, if there is one. */
function landingName(model, p) {
  const end = model.sources.planked.find((s) => s.points.some((q) => Math.abs(q.z - p.z) < 1e-6
    && Math.abs(Math.abs(q.y) - Math.abs(p.y)) < 1e-6));
  const q = end && end.points.find((r) => Math.abs(r.z - p.z) < 1e-6);
  return (q && q.label && !/^landing/.test(q.label)) ? q.label.toLowerCase() : `${p.z.toFixed(2)}" up`;
}

// ─── 2. does the hull close at its ends? ──────────────────────────────────
function checkEnds(model, say, fmt) {
  const { planked, ends, planking } = model.sources;
  if (!planking || !planking.strakes.length || planked.length < 2) return;
  const beam = model.beam;
  const wide = (s) => Math.max(...s.points.map((q) => Math.abs(q.y)));

  const fwd = planked[planked.length - 1];
  const w = wide(fwd);
  if (ends.forward) {
    // At the stem every plank runs into the rabbet, so the hull should be
    // pinched to nothing. What is left is the half-breadth the planks stop at.
    if (w > Math.max(0.25, beam * 0.03)) {
      const at = fwd.points.reduce((a, b) => (Math.abs(b.y) > Math.abs(a.y) ? b : a));
      say({ check: 'ends', level: 'error', size: w,
        title: `The planks stop ${fmt(w)} off the centreline at the stem`,
        text: `At the stem the hull should close onto the centreline, but the planks end `
          + `${fmt(w)} out from it, so port and starboard never meet. That is almost always the `
          + `half-breadth view's centreline set to one side — every curve in the plan is out by `
          + `the same amount. Re-set the datum on the half-breadth view.`,
        at: { x: at.x ?? fwd.x, y: at.y, z: at.z } });
    }
  } else if (w > Math.max(0.5, beam * 0.1)) {
    const at = fwd.points[fwd.points.length - 1];
    say({ check: 'ends', level: 'warn', size: w,
      title: `The bow is open forward of ${label(fwd)}`,
      text: `The planks stop at ${label(fwd)}, where the hull is still ${fmt(w * 2)} across. `
        + `Nothing is traced as the stem, so the planking has nowhere to run to. Trace the stem `
        + `in the profile (a curve named "Stem") and the planks will be carried out to it.`,
      at: { x: fwd.x, y: at.y, z: at.z } });
  }

  const aft = planked[0];
  const wa = wide(aft);
  if (!ends.aft && wa > Math.max(0.5, beam * 0.1)) {
    const at = aft.points[aft.points.length - 1];
    say({ check: 'ends', level: 'warn', size: wa,
      title: `The stern is open aft of ${label(aft)}`,
      text: `The planks stop at ${label(aft)}, where the hull is still ${fmt(wa * 2)} across, and `
        + `there is no transom to close it. If this boat has one, trace it in the profile as a `
        + `curve named "Transom"; if it is a double-ender, trace the sternpost as "Stem".`,
      at: { x: aft.x, y: at.y, z: at.z } });
  }
}
const label = (s) => (/^\d+$/.test(String(s.station)) ? `station ${s.station}` : String(s.station).toLowerCase());

/** Where rung i is, for a builder: a station, or between two of them. */
function rungWhere(planking, i) {
  const [a, b] = realAround(planking.real, i);
  const n = planking.stations;
  return a === b ? label({ station: n[i] }) : `between ${label({ station: n[a] })} and ${label({ station: n[b] })}`;
}

// ─── 3. the moulds against the setup table ───────────────────────────────
//
// Two calculations of one height: the leg length comes from the setup table,
// the mould's edge from the section offset by the plank thickness. If they
// disagree, the mould stands at the wrong height and the hull is the wrong
// shape there — by an amount nobody would ever see until the planks went on.
function checkMouldSetup(model, say, fmt, tol) {
  const moulds = model.parts.filter((p) => p.kind === 'mold' && Math.abs(p.shift) > tol);
  if (!moulds.length) return;
  const worst = moulds.reduce((a, b) => (Math.abs(b.shift) > Math.abs(a.shift) ? b : a));
  const list = moulds.map((m) => `${m.label} ${m.shift > 0 ? 'longer' : 'shorter'} by ${fmt(Math.abs(m.shift))}`);
  say({ check: 'setup', level: 'error', size: Math.abs(worst.shift),
    title: `Moulds stand up to ${fmt(Math.abs(worst.shift))} off their marks`,
    text: `The leg lengths are worked from the sheer on the hull line, but the moulds are cut `
      + `to the inside of the planking, so their top edge is not at the sheer height. Stood on `
      + `the legs as listed, each mould is out by the difference. Legs should be: `
      + `${list.join('; ')}.`,
    at: { x: worst.x, y: worst.sheer.y, z: worst.sheer.z }, parts: moulds.map((m) => m.id) });
}

// ─── 3a. the stem head on its post ────────────────────────────────────────
//
// The post comes out of the setup table's lengths, the stem out of the traced
// stem line and the backbone thickness. Where the head sits on the post they
// have to touch: a gap and the head hangs, an overlap and the post shoves the
// stem off its line.
function checkStemPost(model, say, fmt, tol) {
  const post = model.parts.find((p) => p.kind === 'post');
  if (!post) return;
  const [a, b] = post.end;
  const endZ = (x) => a.z + ((x - a.x) * (b.z - a.z)) / (b.x - a.x || 1e-9);
  const stem = model.parts.filter((p) => p.kind === 'backbone' && p.key === 'stem');
  const under = stem.flatMap((p) => p.target).filter((q) => q.x >= a.x - 1e-6 && q.x <= b.x + 1e-6);
  const head = stem.flatMap((p) => p.target).reduce((m, q) => (!m || q.z > m.z ? q : m), null);
  if (!head) return;
  const parts = ['stem-post', ...stem.map((p) => p.id)];
  if (!under.length) {
    say({ check: 'stem-post', level: 'error', size: Math.min(Math.abs(head.x - a.x), Math.abs(head.x - b.x)),
      title: 'The stem post misses the stem head',
      text: 'Stood where the setup table puts it, the post is not under the stem head at all.',
      at: head, parts });
    return;
  }
  // Positive: the stem runs into the post. Negative: it stops short of it.
  const d = Math.max(...under.map((q) => q.z - endZ(q.x)));
  if (Math.abs(d) <= tol) return;
  say({ check: 'stem-post', level: Math.abs(d) > 0.125 ? 'error' : 'warn', size: Math.abs(d),
    title: d > 0 ? `The stem post is ${fmt(d)} too long` : `The stem head stops ${fmt(-d)} short of its post`,
    text: d > 0
      ? 'Cut to the setup table, the post pushes the stem head off its line by this much.'
      : 'Cut to the setup table, the post leaves the stem head hanging by this much.',
    at: head, parts });
}

// ─── 3b. a mould standing outside the boat ────────────────────────────────
//
// A raked transom's foot is well forward of its head, and the stem's foot
// well aft of its head. A station between the two is inside the boat at one
// height and outside it at another: the mould cut there sticks out past the
// transom (or the stem), and the planks would have to bend round it. The
// moulds come from the stations, the ends from the transom and stem lines.
function checkMouldsInside(model, say, fmt, tol) {
  const { ends } = model.sources;
  const along = (pts) => {
    const P = pts.slice().sort((a, b) => a.z - b.z);
    return (z) => {
      if (z < P[0].z - 1e-9 || z > P[P.length - 1].z + 1e-9) return null;
      for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1];
        if (z >= a.z && z <= b.z) return b.z - a.z < 1e-9 ? Math.max(a.x, b.x) : a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x);
      }
      return P[P.length - 1].x;
    };
  };
  for (const [end, sign, word] of [[ends.aft, -1, ends.aft?.post ? 'sternpost' : 'transom'], [ends.forward, 1, 'stem']]) {
    if (!end) continue;
    const xAt = along(end.points);
    const out = [];
    for (const m of model.parts.filter((p) => p.kind === 'mold')) {
      let worst = 0, at = null;
      for (const q of m.target) {
        const ex = xAt(q.z - (m.shift || 0));
        if (ex == null) continue;
        const past = sign * (m.x - ex);          // how far beyond the end
        if (past > worst) { worst = past; at = q; }
      }
      if (worst > tol) out.push({ m, worst, at });
    }
    if (!out.length) continue;
    const w = out.reduce((a, b) => (b.worst > a.worst ? b : a));
    say({ check: 'ends', level: 'warn', size: w.worst, data: { moulds: out.map((o) => o.m.id), end: word },
      title: `${out.map((o) => o.m.label).join(', ')} ${out.length > 1 ? 'stand' : 'stands'} up to ${fmt(w.worst)} `
        + `${sign < 0 ? 'aft' : 'forward'} of the ${word}`,
      text: `The ${word} rakes, so part of ${out.length > 1 ? 'these moulds' : 'this mould'} is outside the boat - `
        + `${out.map((o) => `${o.m.label} by ${fmt(o.worst)}`).join(', ')}. Cut as drawn it would hold the `
        + `planks out where the ${word} pulls them in. The planks are developed from the ${word} itself here; `
        + `trim the mould to the ${word}, or leave it out of the setup and let the ${word} be the end mould.`,
      at: w.at, parts: out.map((o) => o.m.id) });
  }
}

// ─── 4. the backbone against the bottom planking ──────────────────────────
function checkBackbone(model, say, fmt, tol) {
  const keel = model.parts.filter((p) => p.kind === 'backbone' && p.key === 'keel');
  if (!keel.length) return;
  const sections = model.sources.half.filter((s) => s.points.length && Math.abs(s.points[0].y) < 1e-6);
  let worst = null;
  for (const s of sections) {
    // The timber's outer edge is the first half of its outline - the traced
    // curve itself, before the offset comes back along the other side.
    for (const part of keel) {
      const outer = part.target.slice(0, Math.floor(part.target.length / 2)).slice().sort((a, b) => a.x - b.x);
      if (!outer.length || s.x < outer[0].x - 1e-6 || s.x > outer[outer.length - 1].x + 1e-6) continue;
      const zTimber = along(outer, 'x', 'z', s.x);
      const zInner = s.points[0].z;                 // inside face of the bottom, on the centreline
      const overlap = zInner - zTimber;
      if (overlap > tol && (!worst || overlap > worst.overlap)) worst = { overlap, s, part, zTimber };
    }
  }
  if (!worst) return;
  say({ check: 'backbone', level: 'warn', size: worst.overlap,
    title: `The keel timber and the bottom planking share ${fmt(worst.overlap)}`,
    text: `The keel timber is drawn up from the hull's OUTSIDE line, and so is the bottom planking, `
      + `which is ${fmt(worst.overlap)} thick there (worst at ${label(worst.s)}). They cannot both `
      + `be there. If the timber is a hog inside the planking, take ${fmt(worst.overlap)} off its `
      + `outer edge; if it is an outer keel, it goes on outside the bottom, below this line.`,
    at: { x: worst.s.x, y: 0, z: worst.zTimber },
    parts: [worst.part.id, ...keel.filter((k) => k !== worst.part).map((k) => k.id)] });
}

// ─── 4b. pieces of one timber meeting end to end ──────────────────────────
//
// A timber too long for the stock is cut at a station, and the two pieces
// have to butt at that station exactly. Made from samples of a traced curve,
// a piece can stop at the last sample BEFORE the station instead of at it -
// short by half a sample at each side of the join, and nothing on the cut
// sheet looks wrong.
function checkTimberJoins(model, say, fmt, tol) {
  const byKey = new Map();
  for (const p of model.parts.filter((q) => q.kind === 'backbone')) {
    if (!byKey.has(p.key)) byKey.set(p.key, []);
    byKey.get(p.key).push(p);
  }
  for (const pieces of byKey.values()) {
    const span = (p) => { const xs = p.target.map((q) => q.x); return [Math.min(...xs), Math.max(...xs)]; };
    const sorted = pieces.slice().sort((a, b) => span(a)[0] - span(b)[0]);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i], b = sorted[i + 1];
      // Butt faces, not x extents: a timber's end is square to the line, so
      // where the keel sweeps up into the stem the end face leans and the two
      // pieces' x spans overlap while the faces sit tight. The outline is the
      // line, then its offset coming back, so a's end face is a[n-1]-a[n] and
      // b's start face is b[0]-b[2n-1]. How far apart those are ALONG the line
      // is the gap (or, negative, the overlap).
      const na = a.target.length / 2, nb = b.target.length / 2;
      const T = b.target, d = { x: T[1].x - T[0].x, z: T[1].z - T[0].z };
      const L = Math.hypot(d.x, d.z) || 1;
      const along = (p, q) => ((q.x - p.x) * d.x + (q.z - p.z) * d.z) / L;
      const gaps = Number.isInteger(na) && Number.isInteger(nb)
        ? [along(a.target[na - 1], T[0]), along(a.target[na], T[2 * nb - 1])]
        : [span(b)[0] - span(a)[1]];
      const gap = gaps.reduce((m, g) => (Math.abs(g) > Math.abs(m) ? g : m));
      if (Math.abs(gap) <= tol) continue;
      const end = a.target[Number.isInteger(na) ? na - 1 : 0];
      say({ check: 'timber', level: 'error', size: Math.abs(gap),
        title: `${a.name} and ${b.name} ${gap > 0 ? 'stop' : 'overlap'} ${fmt(Math.abs(gap))} ${gap > 0 ? 'short of each other' : ''}`.trim(),
        text: gap > 0
          ? `The two pieces are cut to butt at a station, but there is ${fmt(gap)} of nothing between `
            + `them — each stops short of the station mark. Cut as drawn, the timber has a gap there.`
          : `The two pieces overlap by ${fmt(-gap)} where they should butt at a station.`,
        at: { x: end.x + gap / 2, y: 0, z: end.z }, parts: [a.id, b.id] });
    }
  }
}

// ─── 4c. the plank ends against the stem ──────────────────────────────────
//
// Each plank ends on the stem, and the stem is CURVED - round the forefoot it
// can be nearly a quarter circle. A plank end that runs straight from one
// landing to the next cuts across that curve and stops short of the stem in
// the middle. The stem timber is made by backbone.js from the traced line; the
// plank ends by the planking from the landings. Two paths, one edge.
function checkStemFit(model, say, fmt, tol) {
  const { planking, ends } = model.sources;
  // The stem, and a double-ender's sternpost: the same rabbet at each end.
  for (const [key, end, word] of [['stem', ends.forward, 'stem'], ['sternpost', ends.aft?.post ? ends.aft : null, 'sternpost']]) {
    if (end) checkPostFit(model, say, fmt, tol, key, word, planking);
  }
}

function checkPostFit(model, say, fmt, tol, key, word, planking) {
  const stem = model.parts.filter((p) => p.kind === 'backbone' && p.key === key);
  if (!stem.length || !planking) return;
  const aftEnd = key === 'sternpost';
  // The stem timber's outer edge is the traced line itself - the first half
  // of its outline, before the offset comes back along the other side.
  const edge = stem.flatMap((p) => p.target.slice(0, Math.floor(p.target.length / 2)));
  const near = (q) => {
    let best = Infinity;
    for (let i = 0; i + 1 < edge.length; i++) {
      const a = edge[i], b = edge[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
      const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.z - a.z) * dz) / l2));
      best = Math.min(best, Math.hypot(q.x - (a.x + t * dx), q.z - (a.z + t * dz)));
    }
    return best;
  };
  // Below the stem timber's foot the plank end lies against the keel, which
  // checkBackbone measures; measured here it would read as a gap to the
  // stem's last point.
  const footZ = Math.min(...edge.map((q) => q.z));
  for (const s of planking.strakes) {
    // The plank's forward end, as the panel is cut: last rung, plus whatever
    // points the end follows between its two landings.
    const end = aftEnd ? [s.edges[0][0], ...(s.tail || []), s.edges[1][0]]
      : [s.edges[0].at(-1), ...(s.tip || []), s.edges[1].at(-1)];
    let worst = 0, at = null;
    for (let i = 0; i + 1 < end.length; i++) {
      for (let k = 1; k < 8; k++) {
        const a = end[i], b = end[i + 1], t = k / 8;
        const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
        if (q.z < footZ) continue;
        // The panels are the INSIDE of the planking, which meets the stem one
        // plank thickness in from the stem line - so that much is expected.
        const d = near(q) - (model.settings.plankThickness || 0);
        if (d > worst) { worst = d; at = q; }
      }
    }
    if (worst <= Math.max(tol, 0.0625)) continue;
    const last = aftEnd ? 0 : planking.stations.length - 1;
    say({ check: 'stem', level: worst > 0.25 ? 'error' : 'warn', size: worst,
      title: `The "${s.name}" plank stops ${fmt(worst)} short of the ${word}`,
      text: `The plank's ${aftEnd ? 'aft' : 'forward'} end runs straight from one landing to the next, but the ${word} `
        + `between them curves away from it — round the forefoot most of all — leaving a gap of up to `
        + `${fmt(worst)} between the plank and the stem.`,
      at, parts: [stem[0].id, ...piecesAt(model, s.name, last)] });
  }
}

// ─── 5. laps: wider than the plank, and doubled up at the stem ────────────
//
// Two things the model shows about laps that the flat panels cannot.
//
// Where the next plank is narrower on the hull than the lap, the lap runs out
// past it and shows above the seam. That is a real misfit, and it happens
// where planks narrow — round the turn of the bilge, or near the ends.
//
// And at the stem and transom, every land still has its full lap: the planks
// arrive there overlapped, two thicknesses deep, where the rabbet or the
// transom edge expects one. Normal - it is why lapstrake planks are GAINED,
// the lap bevelled away to nothing over the last foot or so - but it is the
// step a first-time builder does not know is coming.
function checkLaps(model, say, fmt, tol) {
  const { planking, ends } = model.sources;
  const { lap = 0, lapEdge = 'upper' } = model.settings;
  if (!planking || lap <= 0 || planking.strakes.length < 2) return;
  const names = planking.stations;
  const S = planking.strakes;
  for (let n = 0; n + 1 < S.length; n++) {
    const lower = S[n], upper = S[n + 1];
    // The lap lies on the plank that is NOT carrying it.
    const host = lapEdge === 'upper' ? upper : lower;
    const narrow = [];
    host.rungs.forEach((r, i) => { if (lap > r.girth + tol) narrow.push({ i, girth: r.girth, where: rungWhere(planking, i) }); });
    if (!narrow.length) continue;
    const pair = `"${lower.name}" and "${upper.name}"`;
    const w = narrow.reduce((a, b) => (b.girth < a.girth ? b : a));
    const ids = [...piecesAt(model, lower.name, w.i), ...piecesAt(model, upper.name, w.i)];
    say({ check: 'laps', level: 'error', size: lap - w.girth,
      data: { lap, girth: w.girth },
      title: `The lap is wider than the "${host.name}" plank ${w.where.startsWith('between') ? '' : 'at '}${w.where}`,
      text: `The lap between ${pair} is ${fmt(lap)}, but ${[...new Set(narrow.map((q) => q.where))].join(', ')} `
        + `the "${host.name}" plank is only ${fmt(w.girth)} wide on the hull, so the lap runs out past `
        + `it and shows above the next seam. Use a narrower lap there, or fewer strakes so each is wider.`,
      at: lower.edges[1][w.i], parts: ids });
  }

  for (const [end, idx, where] of [[ends.forward, names.length - 1, 'stem'], [ends.aft, 0, ends.aft?.post ? 'sternpost' : 'transom']]) {
    if (!end) continue;
    const s = S[Math.min(1, S.length - 1)];
    say({ check: 'laps', level: 'note', size: lap,
      title: `Gain the laps at the ${where}`,
      text: `Every plank still has its full ${fmt(lap)} lap when it reaches the ${where}, so the planks `
        + `arrive two thicknesses deep where the ${where === 'transom' ? 'transom edge' : 'rabbet'} expects `
        + `one. Lapstrake planks are GAINED there: the lap is bevelled away to nothing over the last `
        + `foot or so, so the planks finish flush.`,
      at: s.edges[0][idx], parts: S.flatMap((q) => piecesAt(model, q.name, idx)) });
  }
}

// ─── 6. the section bulging past a flat plank ─────────────────────────────
function checkGirth(model, say, fmt) {
  const { planking } = model.sources;
  if (!planking) return;
  for (const s of planking.strakes) {
    let worst = null;
    (s.rungs || []).forEach((r, i) => {
      const short = r.girth - r.chord;
      if (short > 0.125 && (!worst || short > worst.short)) worst = { short, i };
    });
    if (!worst) continue;
    const a = s.edges[0][worst.i], b = s.edges[1][worst.i];
    say({ check: 'girth', level: 'warn', size: worst.short,
      data: { strake: s.name, region: s.region },
      title: `The "${s.name}" plank comes out ${fmt(worst.short)} narrow ${planking.real?.[worst.i] === false ? '' : 'at '}${rungWhere(planking, worst.i)}`,
      text: `The section curves between this plank's two landings, so the mould is ${fmt(worst.short)} `
        + `longer around than the straight panel spans. Laid on, the plank stops short of its `
        + `upper landing. Add a strake here, or add the shortfall to the panel's edge.`,
      at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 },
      parts: piecesAt(model, s.name, worst.i) });
  }
}

// ─── 7. where the strip is not developable ────────────────────────────────
function checkDistortion(model, say, fmt) {
  const { planking } = model.sources;
  if (!planking) return;
  const names = planking.stations;
  for (const s of planking.strakes) {
    const bays = s.perBay || [];
    let worst = -1;
    bays.forEach((e, i) => { if (e > 0.125 && (worst < 0 || e > bays[worst])) worst = i; });
    if (worst < 0) continue;
    const i = worst + 1;
    const a = s.edges[0][i], b = s.edges[1][i - 1];
    say({ check: 'twist', level: 'warn', size: bays[worst],
      title: `The "${s.name}" plank twists ${fmt(bays[worst])} between ${names[realAround(planking.real, i - 1)[0]]} and ${names[realAround(planking.real, i)[1]]}`,
      data: { strake: s.name, from: names[realAround(planking.real, i - 1)[0]], to: names[realAround(planking.real, i)[1]] },
      text: `Flat plywood cannot take this bay's shape exactly: the panel's diagonal comes out `
        + `${fmt(bays[worst])} different from the hull's. Paper will crease or buckle here; ply will `
        + `need edge-setting. A station in this bay, or a narrower strake, fixes it.`,
      at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 },
      parts: [...new Set([...piecesAt(model, s.name, i - 1), ...piecesAt(model, s.name, i)])] });
  }
}

// ─── 8. butt joins in a line ──────────────────────────────────────────────
function checkButts(model, say) {
  const lined = model.joins.filter((j) => j.lined);
  if (!lined.length) return;
  const at = [...new Set(lined.map((j) => j.station))];
  const j = lined[0];
  say({ check: 'butts', level: 'warn', size: lined.length,
    title: `${lined.length} butt joins line up at station ${at.join(', ')}`,
    text: `Joins in neighbouring planks on the same station make one seam across the hull — a `
      + `hinge where the shell should be stiffest. Scarf them (8:1) and it stops mattering, or cut `
      + `the joins at different stations by hand. Drawn in red on the hull.`,
    at: { x: (j.a.x + j.b.x) / 2, y: (j.a.y + j.b.y) / 2, z: (j.a.z + j.b.z) / 2 },
    parts: [...new Set(lined.flatMap((q) => piecesAt(model, q.strake, q.rung)))] });
}

// ─── 9. on the boat, but not on any sheet ─────────────────────────────────
function checkUncut(model, say) {
  const over = model.sources.planking?.oversize || [];
  const names = [...new Set(over.map((p) => p.name))];
  for (const name of names) {
    const ids = model.parts.filter((p) => p.name === `Panel ${name}`).map((p) => p.id);
    const part = model.parts.find((p) => ids.includes(p.id));
    const mid = part ? part.target[Math.floor(part.rungs / 2)] : { x: 0, y: 0, z: 0 };
    say({ check: 'uncut', level: 'error', size: 1,
      title: `"${name}" is on the boat but on no sheet`,
      text: `This panel does not fit the stock even after splitting, so the cut sheets leave it out. `
        + `Use longer stock, a smaller scale, or scarf two sheets.`,
      at: mid, parts: ids });
  }
}

// ─── 9. the outfit against the planking ───────────────────────────────────
//
// An inwale, a riser, a thwart end and a knee's edge are all placed by
// outfit.js from the planking SECTIONS, interpolated. The planks themselves
// are the developed strips. Two calculations of one surface: where an outfit
// part should bear on the planking, measure how far it is from the planks.
function checkOutfit(model, say, fmt, tol) {
  for (const f of model.sources?.outfit?.findings || []) say({ parts: [], ...f });
  // The planks between their landings - where a thwart or a riser actually
  // bears - not the lap allowance, which is stepped on past the landing.
  const tris = [];
  for (const s of model.sources?.planking?.strakes || []) {
    const [A, B] = s.landings || s.edges;
    for (let i = 0; i + 1 < A.length; i++) {
      tris.push([A[i], A[i + 1], B[i + 1]], [A[i], B[i + 1], B[i]]);
    }
  }
  if (!tris.length) return;
  // Only between the first and last full sections: in the end bays the planks
  // are fanned round the stem and onto the transom (the stem and transom
  // checks measure those), and a flat quad across the bay is not the plank.
  const inner = model.sources?.outfit?.hq?.inner || [];
  const lo = inner.length ? inner[0].x : -Infinity, hi = inner.length ? inner[inner.length - 1].x : Infinity;
  const limit = Math.max(tol, 1 / 16);
  for (const part of model.parts) {
    if (!part.outfit || !part.contacts?.length) continue;
    let worst = { d: 0, at: null };
    for (const q of part.contacts) {
      if (q.x < lo || q.x > hi) continue;
      const p = { x: q.x, y: Math.abs(q.y), z: q.z };
      let best = Infinity;
      for (const t of tris) best = Math.min(best, pointTriangle(p, t[0], t[1], t[2]));
      if (best > worst.d) worst = { d: best, at: q };
    }
    if (worst.d <= limit) continue;
    say({ check: 'outfit-fit', level: worst.d > 0.25 ? 'error' : 'warn', size: worst.d,
      title: `${part.name} stands ${fmt(worst.d)} off the planking`,
      text: 'Where it should bear on the inside of the planks, it is this far from them. The part is placed '
        + 'from the hull sections; the planks are developed between the landings - where they disagree, '
        + 'scribe the part to the boat.',
      at: worst.at, parts: [part.id] });
  }
}

// ─── moulds left in as frames ────────────────────────────────────────────
//
// The joggles are worked out by frames.js from girths along the mould line;
// the planks they must meet are the panels as the package cuts them. Every
// plank's upper edge (but the sheer strake's) is a lap, and needs a step in
// the frame right there. The cut-out line is checked against the station's
// own section: never closer to the planking than the ring width, and inside
// the mould.
function checkFrames(model, say, fmt, tol) {
  checkSawn(model, say, fmt, tol);
  const fr = model.sources?.frames;
  if (!fr) return;
  for (const f of fr.findings) say({ parts: [], ...f });
  const limit = Math.max(tol, 1 / 16);
  const ring = fr.ring ?? 2;
  const sections = new Map((model.sources.half || []).map((s) => [String(s.station), s]));
  const panels = model.parts.filter((p) => p.kind === 'panel' && p.side === 'port');
  const top = Math.max(-1, ...panels.map((p) => p.order));
  for (const frame of model.parts.filter((p) => p.kind === 'frame')) {
    const F = fr.frames.get(String(frame.station));
    if (!F) continue;
    // 1. a step at every lap
    const steps = F.joggle.steps;
    let worst = { d: 0, at: null, plank: null };
    if (F.joggle.planks.length) {
      for (const p of panels) {
        if (p.order === top) continue;
        const i = (p.stations || []).findIndex((n) => String(n) === String(frame.station));
        if (i < 0) continue;
        const e = p.target[p.rungs + i];
        const d = Math.min(Infinity, ...steps.map((q) => Math.hypot(q.at.y - e.y, q.at.z - e.z)));
        if (d > worst.d) worst = { d, at: { x: frame.x, y: e.y, z: e.z + (frame.shift || 0) }, plank: p.strake };
      }
    }
    if (worst.d > limit) {
      say({ check: 'frames', level: worst.d > 0.25 ? 'error' : 'warn', size: worst.d,
        title: `${frame.label}: the joggle for the ${worst.plank} plank's lap is ${Number.isFinite(worst.d) ? fmt(worst.d) + ' off it' : 'missing'}`,
        text: 'Where a plank laps over the one below, the mould left in needs a step so the plank underneath '
          + 'bears on it. This step is not where the plank, as cut, crosses the mould: the plank would ride on '
          + 'the corner of the step instead of lying in it.',
        at: worst.at, parts: [frame.id, `mold-${frame.id.slice(6)}`] });
    }
    // 2. the cut-out line: a full ring's width inside the planking, and inside the mould
    const sec = sections.get(String(frame.station));
    if (!sec || !F.cut.length) continue;
    const S = sec.points.map((q) => ({ y: q.y, s: q.z }));
    const M = F.edge.map((q) => ({ y: q.y, s: q.z })).concat([{ y: 0, s: F.topV }, { y: 0, s: F.keelV }]);
    let thin = { d: Infinity, at: null }, outside = null;
    for (const q of F.cut) {
      if (Math.abs(q.y) < 1e-6 || Math.abs(q.z - F.topV) < 1e-6) continue;     // centreline and head
      const p = { y: q.y, s: q.z };
      const d = distToPolyline(p, S);
      if (d < thin.d) thin = { d, at: q };
      if (!pointInPolygon(p, M)) outside = q;
    }
    if (outside) {
      say({ check: 'frames', level: 'error', size: ring,
        title: `${frame.label}: the cut-out line runs outside the mould`,
        text: 'Cut to it, the frame would be cut through. The line is worked out inward from the planking; '
          + 'this one has gone the other way.',
        at: { x: frame.x, y: outside.y, z: outside.z + (frame.shift || 0) }, parts: [frame.id] });
    } else if (thin.d < ring - limit) {
      say({ check: 'frames', level: 'warn', size: ring - thin.d,
        title: `${frame.label} is only ${fmt(thin.d)} wide once cut out`,
        text: `The frame is meant to be ${fmt(ring)} wide inside the planking; at this point the cut-out line `
          + 'comes closer. Saw outside the line here.',
        at: { x: frame.x, y: thin.at.y, z: thin.at.z + (frame.shift || 0) }, parts: [frame.id] });
    }
  }
}

// A sawn frame is shaped from the planking's landing lines cut across at its
// x. Measured here against the planks as the 3D model lays them - the
// developed panels on the hull - its outer edge, before the joggles step it
// in, must lie on them all the way up.
function checkSawn(model, say, fmt, tol) {
  const frames = model.parts.filter((p) => p.kind === 'frame' && p.sawn);
  if (!frames.length) return;
  const panels = model.parts.filter((p) => p.kind === 'panel' && p.side === 'port' && p.tris);
  const limit = Math.max(tol, 1 / 16);
  for (const f of frames) {
    const F = model.sources?.sawn?.frames.get(String(f.station));
    if (!F) continue;
    let worst = { d: 0, at: null };
    for (const q of F.smooth) {
      const p = { x: f.x, y: q.y, z: q.z };
      let best = Infinity;
      for (const pa of panels) {
        const xs = pa.target.map((t) => t.x);
        if (f.x < Math.min(...xs) - 1 || f.x > Math.max(...xs) + 1) continue;
        for (const [a, b, c] of pa.tris) best = Math.min(best, pointTriangle(p, pa.target[a], pa.target[b], pa.target[c]));
      }
      if (best > worst.d && Number.isFinite(best)) worst = { d: best, at: p };
    }
    if (worst.d > limit) {
      say({ check: 'frames', level: worst.d > 0.25 ? 'error' : 'warn', size: worst.d,
        title: `${f.name} stands ${fmt(worst.d)} off the planking`,
        text: 'It is shaped from the planking\'s landing lines at its station; here it and the planks as laid '
          + 'on the hull disagree. Scribe it to the boat.',
        at: worst.at, parts: [f.id] });
    }
  }
}

// ─── floorboards on the floors ──────────────────────────────────────────
//
// The slats are laid out from the hull query between stations; the floors
// and frames they rest on are cut from the station sections. Each slat has to
// sit ON the top of at least two of them, at both its edges: not floating
// above, not cut into a frame's ring, not hanging past a floor's end.
function checkFloorboards(model, say, fmt, tol) {
  const slats = model.parts.filter((p) => p.slat && p.side === 'port');
  if (!slats.length) return;
  const supports = model.parts.filter((p) => (p.feature === 'floors' && p.kind === 'board') || p.kind === 'frame');
  const ledgers = model.parts.filter((p) => /^outfit-ledger-/.test(p.id)).map((p) => {
    const pts = p.rails.flat();
    return { part: p, x0: Math.min(...pts.map((q) => q.x)), x1: Math.max(...pts.map((q) => q.x)),
             y: Math.max(...pts.map((q) => Math.abs(q.y))), top: Math.max(...pts.map((q) => q.z)) };
  });
  const limit = Math.max(tol, 1 / 16);
  const topAt = (poly, y) => {
    let top = null;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a.y - y) * (b.y - y) <= 0 && Math.abs(b.y - a.y) > 1e-9) {
        const z = a.z + ((y - a.y) / (b.y - a.y)) * (b.z - a.z);
        top = top == null ? z : Math.max(top, z);
      }
    }
    return top;
  };
  for (const part of slats) {
    const sl = part.slat;
    let good = 0, worst = null;
    for (const sup of supports) {
      const x = sup.target[0].x;
      if (x < sl.x0 - 1e-6 || x > sl.x1 + 1e-6) continue;
      const poly = sup.target;
      for (const y of [sl.yIn + 0.01, sl.yOut - 0.01]) {
        const top = topAt(poly, y);
        const gap = top == null ? Infinity : sl.z - top;
        if (Math.abs(gap) > limit) {
          const bad = { sup, y, gap };
          if (!worst || Math.abs(gap) > Math.abs(worst.gap)) worst = bad;
        }
      }
      if (!worst || worst.sup !== sup) good += 1;
    }
    const name = part.name.replace(/ \(port\)/, '');
    // An end butted against a bulkhead rests on the ledger across its face.
    for (const L of ledgers) {
      const near = [sl.x0, sl.x1].some((x) => x >= L.x0 - 1.5 && x <= L.x1 + 1.5);
      if (!near || L.y < sl.yOut - 1e-6) continue;
      const gap = sl.z - L.top;
      if (Math.abs(gap) <= limit) good += 1;
      else if (!worst) worst = { sup: L.part, y: sl.yOut, gap };
    }
    if (worst) {
      const where = worst.sup.label || worst.sup.name;
      const ax = worst.sup.target ? worst.sup.target[0].x : worst.sup.rails[0][0].x;
      say({ check: 'floorboards', level: Math.abs(worst.gap) > 0.25 ? 'error' : 'warn', size: Math.min(99, Math.abs(worst.gap)),
        title: !Number.isFinite(worst.gap) ? `${name} hangs past the end of ${where}`
          : worst.gap > 0 ? `${name} floats ${fmt(worst.gap)} above ${where}`
            : `${name} cuts ${fmt(-worst.gap)} into ${where}`,
        text: 'The floorboards are laid out from the hull between the stations; the floors and frames are cut '
          + 'at the stations. Here the two disagree: the slat does not sit on the top of what is under it.',
        at: { x: ax, y: worst.y, z: sl.z }, parts: [part.id, worst.sup.id] });
    } else if (good < 2) {
      say({ check: 'floorboards', level: 'warn', size: 0, title: `${name} rests on ${good} floor${good === 1 ? '' : 's'}`,
        text: 'A slat needs two floors under it at least, or it tips when stood on.', parts: [part.id] });
    }
  }
}

// ─── the deck ────────────────────────────────────────────────────────────
//
// The deck is laid out from the hull query's sheer; the planks are developed
// separately and the gunwales are swept along that sheer by other code. So the
// deck's outer edge is checked against the sheer plank's own top edge, every
// beam end against the inwale it butts, and each deck piece's flat shape
// against where it lies - over two-foot diagonals, the way a builder would
// find a misfit with a tape. The bends are measured on the parts as placed.
const DIAG = 24;

/** Points of a deck piece's grid, by row and rung. */
const gridAt = (part, k, i) => part.target[k * part.grid.m + i];
const flatAt = (part, k, i) => part.flat[k * part.grid.m + i];

/** Along an edge (sorted by x), the point at x - or null outside it. */
function edgeAt(pts, x) {
  if (!pts.length || x < pts[0].x - 1e-6 || x > pts[pts.length - 1].x + 1e-6) return null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (x >= a.x - 1e-9 && x <= b.x + 1e-9) {
      const t = b.x - a.x < 1e-12 ? 0 : (x - a.x) / (b.x - a.x);
      return { x, y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
    }
  }
  return null;
}

/** A point inside a polygon in plan. */
function inPlan(poly, p) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function checkDeck(model, say, fmt, tol) {
  const deck = model.parts.filter((p) => p.feature === 'deck');
  if (!deck.length) return;
  const limit = Math.max(tol, 1 / 16);
  const pieces = deck.filter((p) => p.grid && p.side === 'port');

  // 1. the deck's outer edge on the sheer plank's top edge
  const panels = model.parts.filter((p) => p.kind === 'panel' && p.side === 'port');
  const top = Math.max(-1, ...panels.map((p) => p.order));
  const sheerEdge = panels.filter((p) => p.order === top)
    .flatMap((p) => p.target.slice(p.rungs, 2 * p.rungs))
    .sort((a, b) => a.x - b.x);
  const plankT = panels.find((p) => p.order === top)?.thickness || 0;
  // Only where the planks are full sections: the end bays fan round the stem.
  const inner = model.sources?.outfit?.hq?.inner || [];
  const lo = inner.length ? inner[0].x : -Infinity, hi = inner.length ? inner[inner.length - 1].x : Infinity;
  for (const part of pieces) {
    const { rows, m } = part.grid;
    let worst = { d: 0, at: null, how: '' };
    for (let i = 0; i < m; i++) {
      const q = gridAt(part, rows - 1, i);
      if (q.x < lo || q.x > hi) continue;
      const e = edgeAt(sheerEdge, q.x);
      if (!e) continue;
      const out = Math.abs(q.y) - (Math.abs(e.y) + plankT);   // + overhangs the plank
      const up = q.z - e.z;
      const d = Math.hypot(out, up);
      if (d > worst.d) worst = { d, at: q, how: Math.abs(out) >= Math.abs(up) ? (out > 0 ? 'overhangs' : 'falls short of') : (up > 0 ? 'stands above' : 'sits below') };
    }
    if (worst.d > limit) {
      say({ check: 'deck', level: worst.d > 0.25 ? 'error' : 'warn', size: worst.d,
        title: `${part.name.replace(/ \(port\)/, '')} ${worst.how} the sheer plank by ${fmt(worst.d)}`,
        text: 'The deck\'s outer edge should land on the top edge of the sheer plank, flush with its outside. '
          + 'The deck is laid out from the hull\'s sheer and the planks are developed separately; here they disagree. '
          + 'Cut the deck a little full and plane it to the planking.',
        at: worst.at, parts: [part.id] });
    }
  }

  // 2. every beam end against the inwale's inner face
  const inwale = model.parts.find((p) => p.id === 'outfit-inwale-port');
  const face = inwale ? inwale.rails.map((r) => ({ x: r[3].x, y: r[3].y, z: r[3].z, zb: r[2].z })).sort((a, b) => a.x - b.x) : [];
  for (const b of deck.filter((p) => p.kind === 'board' && /beam/.test(p.id) && p.side !== 'stbd')) {
    const end = b.top.reduce((m, q) => (q.y > m.y ? q : m), b.top[0]);
    const f = edgeAt(face, b.x);
    if (!f) continue;
    const zb = edgeAt(face.map((q) => ({ x: q.x, y: 0, z: q.zb })), b.x).z;     // the inwale's bottom there
    const depth = Math.abs(b.top[0].z - b.target[b.target.length - 1].z);
    const gap = f.y - end.y;                                   // + short of the inwale, - into it
    const overlap = Math.min(f.z, end.z) - Math.max(zb, end.z - Math.abs(depth));
    if (Math.abs(gap) > limit) {
      say({ check: 'deck', level: Math.abs(gap) > 0.25 ? 'error' : 'warn', size: Math.abs(gap),
        title: `${b.name.replace(/ \(port\)/, '')} ${gap > 0 ? `stops ${fmt(gap)} short of` : `runs ${fmt(-gap)} into`} the inwale`,
        text: 'A beam\'s end butts the inwale\'s inner face and is fastened through it. Here the beam, cut from the '
          + 'deck\'s own layout, does not meet the inwale swept along the sheer.',
        at: end, parts: [b.id, inwale.id] });
    } else if (overlap < 0.5) {
      say({ check: 'deck', level: 'warn', size: 0.5 - overlap,
        title: `${b.name.replace(/ \(port\)/, '')} barely reaches the inwale`,
        text: `Its end meets the inwale over ${fmt(Math.max(0, overlap))} of height: too little to fasten through. `
          + 'Deepen the beam or the inwale.',
        at: end, parts: [b.id, inwale.id] });
    }
  }

  // 3. each deck piece's flat shape against where it lies, over long diagonals
  for (const part of pieces) {
    const { rows, m } = part.grid;
    let worst = { d: 0, at: null };
    for (let k = 0; k + 1 < rows; k++) for (let k2 = k + 1; k2 < rows; k2++) {
      for (let i = 0; i < m; i++) {
        const xi = gridAt(part, k, i).x;
        let j = i;
        while (j + 1 < m && gridAt(part, k, j).x - xi < DIAG) j++;
        if (j === i) continue;
        for (const [a, b] of [[[k, i], [k2, j]], [[k2, i], [k, j]]]) {
          const P = gridAt(part, ...a), Q = gridAt(part, ...b), p = flatAt(part, ...a), q = flatAt(part, ...b);
          const d = Math.abs(Math.hypot(p.u - q.u, p.v - q.v) - Math.hypot(P.x - Q.x, P.y - Q.y, P.z - Q.z));
          if (d > worst.d) worst = { d, at: P };
        }
      }
    }
    if (worst.d > DECK_DISTORTION) {
      say({ check: 'deck', level: worst.d > 0.375 ? 'error' : 'warn', size: worst.d,
        title: `${part.name.replace(/ \(port\)/, '')} is ${fmt(worst.d)} out over two feet`,
        text: 'Laid flat, a two-foot diagonal across this piece is not the length it is on the beams: the deck bends '
          + 'two ways here and the ply will not lie down without forcing. Less camber, or more, shorter pieces.',
        at: worst.at, parts: [part.id] });
    }
  }

  // 4. the bends: carlins (strips of timber) and the coaming (plywood)
  for (const c of deck.filter((p) => /^outfit-carlin-port/.test(p.id))) {
    const bend = tightestPlanBend(c.path);
    if (!Number.isFinite(bend.radius) || bend.radius / c.strip >= BEND_RATIO) continue;
    const need = Math.ceil(c.width / (bend.radius / BEND_RATIO));
    say({ check: 'bend', level: 'warn', size: c.strip - bend.radius / BEND_RATIO,
      title: `The carlins are bent tighter than ${fmt(c.strip)} strips like`,
      text: `Their tightest bend in plan is a ${fmt(bend.radius)} radius. About ${BEND_RATIO}× the strip thickness is the `
        + `usual limit for cold-bending; ${need} strips would take it.`,
      at: bend.at, parts: [c.id, c.id.replace('port', 'stbd')], data: { feature: 'deck', key: 'carlinLayers', value: need } });
  }
  for (const c of deck.filter((p) => p.id === 'outfit-coaming-port')) {
    const bend = tightestPlanBend(c.bottom);
    if (!Number.isFinite(bend.radius) || bend.radius >= PLY_BEND_RATIO * c.ply) continue;
    say({ check: 'bend', level: 'warn', size: c.ply - bend.radius / PLY_BEND_RATIO,
      title: `The coaming bends tighter than ${fmt(c.ply)} ply likes`,
      text: `Its tightest bend in plan is a ${fmt(bend.radius)} radius. About ${PLY_BEND_RATIO}× the thickness is a rule of `
        + 'thumb for bending marine ply cold: laminate it from thinner ply, or ease the side deck\'s inner edge.',
      at: bend.at, parts: [c.id, 'outfit-coaming-stbd'] });
  }

  // 5. what is under the deck: tank tops below the beams, the breasthook forward of them
  const beams = deck.filter((p) => p.kind === 'board' && /beam/.test(p.id));
  const tops = model.parts.filter((p) => /^outfit-tanktop-/.test(p.id));
  for (const t of tops) {
    const z = t.target[0].z + (t.thickness || 0);
    const x0 = Math.min(...t.target.map((q) => q.x)), x1 = Math.max(...t.target.map((q) => q.x));
    let worst = null;
    for (const b of beams) {
      if (b.x < x0 || b.x > x1) continue;
      const half = t.target.filter((q) => Math.abs(q.x - b.x) < 3).reduce((m, q) => Math.max(m, Math.abs(q.y)), 0);
      const n = b.target.length / 2;
      for (const q of b.target.slice(n)) {
        if (Math.abs(q.y) > half) continue;
        const gap = q.z - z;
        if (!worst || gap < worst.gap) worst = { gap, b, at: q };
      }
    }
    if (worst && worst.gap < TANK_DECK_CLEAR) {
      say({ check: 'deck', level: worst.gap < 0 ? 'error' : 'warn', size: TANK_DECK_CLEAR - worst.gap,
        title: worst.gap < 0 ? `${t.name} runs ${fmt(-worst.gap)} up into ${worst.b.name.replace(/ \(port\)/, '').toLowerCase()}`
          : `${t.name} is only ${fmt(worst.gap)} under ${worst.b.name.replace(/ \(port\)/, '').toLowerCase()}`,
        text: `Keep a tank top ${fmt(TANK_DECK_CLEAR)} under the deck beams: lower the tank (Float tab, or Outfit) or space the beams round it.`,
        at: worst.at, parts: [t.id, worst.b.id] });
    }
  }
  const hook = model.parts.find((p) => p.id === 'outfit-breasthook');
  if (hook) {
    for (const b of beams.filter((p) => p.side !== 'stbd')) {
      const hit = b.top.find((q) => inPlan(hook.target, { x: b.x, y: q.y }) || inPlan(hook.target, { x: b.x + 0.375, y: q.y }));
      if (hit) {
        say({ check: 'deck', level: 'error', size: 1,
          title: `${b.name} runs into the breasthook`,
          text: 'The forward beam must stand aft of the breasthook, which carries the deck at the stem. Space the beams less, or shorten the breasthook\'s arms.',
          at: hit, parts: [b.id, hook.id] });
      }
    }
  }
}

// ─── ports in the tank tops ───────────────────────────────────────────────
//
// A screw-in port needs wood all round it, nothing under it in the way and
// room above to turn the lid: inside the top with a margin, clear of every
// frame and bulkhead, and a hand's height under the deck.
function checkPorts(model, say, fmt) {
  const tops = model.parts.filter((p) => /^outfit-tanktop-/.test(p.id) && p.port);
  if (!tops.length) return;
  const frames = model.parts.filter((p) => p.kind === 'frame' || (p.feature === 'buoyancy' && /bulkhead/.test(p.id)));
  const over = model.parts.filter((p) => p.feature === 'deck' && p.step !== 'coaming');
  for (const t of tops) {
    const P = t.port;
    // inside the top's outline, with wood round it
    let edge = Infinity;
    for (let i = 0; i < t.target.length; i++) {
      const a = t.target[i], b = t.target[(i + 1) % t.target.length];
      const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((P.x - a.x) * dx + (P.y - a.y) * dy) / L2));
      edge = Math.min(edge, Math.hypot(P.x - a.x - u * dx, P.y - a.y - u * dy));
    }
    if (!inPlan(t.target, P)) edge = -edge;
    if (edge < P.r + PORT_MARGIN - 1e-6) {
      say({ check: 'ports', level: edge < P.r ? 'error' : 'warn', size: P.r + PORT_MARGIN - edge,
        title: `The port in the ${t.name.toLowerCase()} ${edge < P.r ? 'runs off' : 'is too near the edge of'} the top`,
        text: `A port wants ${fmt(PORT_MARGIN)} of wood all round its hole. Use a smaller port.`, at: P, parts: [t.id] });
    }
    // clear of the frames and bulkheads
    for (const f of frames) {
      const fx = f.x ?? f.target[0].x, th = (f.thickness || 0.75);
      const d = Math.abs(fx - P.x) - th / 2 - P.r;
      if (d < PORT_MARGIN - 1e-6 && f.target.some((q) => Math.abs(q.y) <= P.r + PORT_MARGIN && q.z >= P.z - 1)) {
        say({ check: 'ports', level: d < 0 ? 'error' : 'warn', size: PORT_MARGIN - d,
          title: `The port in the ${t.name.toLowerCase()} is ${d < 0 ? 'over' : `${fmt(Math.max(0, d))} from`} ${f.label || f.name}`,
          text: 'Under the port there must be room for a hand: keep it clear of the frames and bulkheads.', at: P, parts: [t.id, f.id] });
      }
    }
    // a hand's height under the deck and its framing
    let low = null;
    for (const d of over) {
      const pts = d.kind === 'stick' ? d.rails.flat() : d.target;
      for (const q of pts) {
        if (Math.hypot(q.x - P.x, q.y - P.y) > P.r + PORT_MARGIN) continue;
        const gap = q.z - P.z;
        if (gap > -0.01 && (!low || gap < low.gap)) low = { gap, d, at: q };
      }
    }
    if (low && low.gap < PORT_DECK_CLEAR) {
      say({ check: 'ports', level: 'warn', size: PORT_DECK_CLEAR - low.gap,
        title: `Only ${fmt(low.gap)} over the port in the ${t.name.toLowerCase()}`,
        text: `${low.d.name} is right over it. A screw-in lid wants ${fmt(PORT_DECK_CLEAR)} or more to get a hand on it: lower the tank top, or move the port.`,
        at: P, parts: [t.id, low.d.id] });
    }
  }
}

// ─── rowing ──────────────────────────────────────────────────────────────
//
// The pad is placed from the hull query's sheer and the deck's formula; what
// it actually sits on is the deck pieces as unrolled and the gunwales as
// swept. The oarlock's height is read against the thwart as cut.

/** The top of whatever is under (x, y) in plan: deck pieces and gunwale rails. */
function supportTop(model, x, y) {
  let top = null;
  const ay = Math.abs(y);
  // the sheer plank's top edge, plank-thick
  const panels = model.parts.filter((p) => p.kind === 'panel' && p.side === 'port');
  const hi = Math.max(-1, ...panels.map((p) => p.order));
  for (const p of panels.filter((q) => q.order === hi)) {
    const e = edgeAt(p.target.slice(p.rungs, 2 * p.rungs).slice().sort((a, b) => a.x - b.x), x);
    if (e && ay >= Math.abs(e.y) - 1e-6 && ay <= Math.abs(e.y) + (p.thickness || 0) + 1e-6) top = top == null ? e.z : Math.max(top, e.z);
  }
  for (const d of model.parts) {
    if (d.feature === 'deck' && d.grid && d.side === 'port') {
      for (const [a, b, c] of d.tris) {
        const A = d.target[a], B = d.target[b], C = d.target[c];
        const den = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y);
        if (Math.abs(den) < 1e-12) continue;
        const l1 = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (ay - C.y)) / den;
        const l2 = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (ay - C.y)) / den;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
        const z = l1 * A.z + l2 * B.z + l3 * C.z + (d.thickness || 0);
        top = top == null ? z : Math.max(top, z);
      }
    }
    if (/^outfit-(inwale|outwale)-port$/.test(d.id)) {
      const R = d.rails;
      for (let i = 0; i + 1 < R.length; i++) {
        if (x < R[i][0].x || x > R[i + 1][0].x) continue;
        const t = (x - R[i][0].x) / ((R[i + 1][0].x - R[i][0].x) || 1);
        const c0 = R[i].map((q, k) => ({ y: lerp(q.y, R[i + 1][k].y, t), z: lerp(q.z, R[i + 1][k].z, t) }));
        const ys = [c0[0].y, c0[3].y];
        if (ay < Math.min(...ys) - 1e-6 || ay > Math.max(...ys) + 1e-6) continue;
        // across the stick's top face, from its corner on the planking to the other
        const w = Math.abs(c0[3].y - c0[0].y) < 1e-9 ? 0 : (ay - c0[0].y) / (c0[3].y - c0[0].y);
        const z = lerp(c0[0].z, c0[3].z, Math.max(0, Math.min(1, w)));
        top = top == null ? z : Math.max(top, z);
      }
    }
  }
  return top;
}

// A pad is bedded in thickened epoxy, which fills up to about ⅛″: the ridge of
// the plank's top edge between a leaning inwale and outwale is within that.
const PAD_BEDDING = 1 / 8;

function checkRowing(model, say, fmt, tol) {
  const limit = Math.max(tol, PAD_BEDDING);
  for (const pad of model.parts.filter((q) => /^outfit-oarlock-pad-port/.test(q.id))) {
    const P = pad.pad;
    let worst = null;
    for (const x of [P.x0 + 0.25, (P.x0 + P.x1) / 2, P.x1 - 0.25]) {
      for (const y of [P.y0 + 0.1, (P.y0 + P.y1) / 2, P.y1 - 0.1]) {
        const s = supportTop(model, x, y);
        const u = (x - P.x0) / (P.x1 - P.x0), v = (y - P.y0) / (P.y1 - P.y0);
        const zb = lerp(lerp(P.z00, P.z01, v), lerp(P.z10, P.z11, v), u);       // the pad's underside there
        const gap = s == null ? Infinity : zb - s;
        if (!worst || Math.abs(gap) > Math.abs(worst.gap)) worst = { gap, at: { x, y, z: zb } };
      }
    }
    if (worst && Math.abs(worst.gap) > limit) {
      say({ check: 'rowing', level: !Number.isFinite(worst.gap) || Math.abs(worst.gap) > 0.25 ? 'error' : 'warn',
        size: Math.min(99, Math.abs(worst.gap)),
        title: !Number.isFinite(worst.gap) ? 'The oarlock pad hangs over nothing'
          : worst.gap > 0 ? `The oarlock pad stands ${fmt(worst.gap)} off what is under it`
            : `The oarlock pad cuts ${fmt(-worst.gap)} into what is under it`,
        text: `The pad should bed on the gunwale (or the side deck) all along its length; thickened epoxy fills ${fmt(PAD_BEDDING)}, not more. Fit it to what is there.`,
        at: worst.at, parts: [pad.id] });
    }
  }
  const lock = model.parts.find((q) => q.id === 'outfit-oarlock-port');
  const r = model.sources?.outfit?.rowing;
  if (lock && r) {
    const seat = model.parts.find((q) => q.id === r.seat);
    const above = lock.pin.z - Math.max(...seat.target.map((q) => q.z));
    if (above < THROAT_LOW - 1e-6 || above > THROAT_HIGH + 1e-6) {
      say({ check: 'rowing', level: 'warn', size: above < THROAT_LOW ? THROAT_LOW - above : above - THROAT_HIGH,
        title: `The oarlocks are ${fmt(above)} above the seat`,
        text: `About 7″ is comfortable (${THROAT_LOW}–${THROAT_HIGH}″ works; a rule of thumb): lower and the knees get in the way of `
          + 'the handles, higher and the blade will not stay buried. Change the pad, or the thwart\'s height.',
        at: lock.pin, parts: [lock.id, seat.id] });
    }
    // over the gunwale, inwale to outwale
    const pin = lock.pin;
    const top = supportTop(model, pin.x, pin.y);
    const pads = model.parts.find((q) => q.id === 'outfit-oarlock-pad-port')?.pad;
    if (top == null || (pads && (pin.y < pads.y0 || pin.y > pads.y1))) {
      say({ check: 'rowing', level: 'error', size: 1, title: 'The oarlock socket is not over the gunwale',
        text: 'The socket must go down through the pad into solid wood.', at: pin, parts: [lock.id] });
    }
    // the oars stow in the boat
    const hq = model.sources.outfit.hq;
    const room = hq.xMax - hq.xMin - 2;
    if (r.oar.length > room) {
      say({ check: 'rowing', level: 'warn', size: r.oar.length - room,
        title: `The oars are ${fmt(r.oar.length - room)} longer than the boat`,
        text: 'They will not stow inside her fore and aft. Shorter oars, or two-piece ones.', parts: [lock.id] });
    }
  }
}

// ─── rig ──────────────────────────────────────────────────────────────────
//
// Read from the placed parts: the mast's axis against the partner's hole and
// the step's mortise, and everything else it passes on its way down.

export const LEAD_LOW = 0.05, LEAD_HIGH = 0.15;

function checkRig(model, say, fmt) {
  const r = model.sources?.outfit?.rig;
  const mast = model.parts.find((q) => q.id === 'outfit-mast');
  if (!r || !mast) return;
  const { foot, head, dia } = mast.spar;
  const rad = dia / 2;
  const axisAt = (z) => foot.x + ((z - foot.z) / (head.z - foot.z || 1)) * (head.x - foot.x);
  // into the step
  const step = model.parts.find((q) => q.id === 'outfit-mast-step');
  const sb = step?.stepBox;
  if (!sb || foot.x - rad < sb.x0 - 1e-6 || foot.x + rad > sb.x1 + 1e-6 || foot.z < sb.z0 - 1e-6 || foot.z > sb.z1) {
    say({ check: 'rig', level: 'error', size: sb ? Math.max(sb.x0 - (foot.x - rad), foot.x + rad - sb.x1, sb.z0 - foot.z, foot.z - sb.z1, 0.1) : 1,
      title: 'The mast\'s heel is not in its step',
      text: 'The tenon at the mast\'s foot must sit in the step\'s mortise, on the hog.', at: foot, parts: [mast.id, step?.id].filter(Boolean) });
  }
  // through the partner
  const pp = model.parts.find((q) => q.id === 'outfit-mast-partner')?.partner;
  if (pp) {
    const z = (pp.z0 + pp.z1) / 2, cx = (pp.x0 + pp.x1) / 2, off = Math.abs(axisAt(z) - cx);
    if (off > 0.125 || cx - (pp.x0) < rad) {
      say({ check: 'rig', level: 'error', size: off, title: `The partner's hole is ${fmt(off)} off the mast`,
        text: 'The hole in the partner must be over the step, so the mast stands where it was drawn and lifts straight out.',
        at: { x: cx, y: 0, z }, parts: [mast.id, 'outfit-mast-partner'] });
    }
  }
  const zs = (q) => (q.target || q.rails?.flat() || []).map((c) => c.z);
  const xs = (q) => (q.target || q.rails?.flat() || []).map((c) => c.x);
  const inMast = (q) => {
    const X = xs(q), Z = zs(q);
    if (!X.length) return false;
    const z0 = Math.min(...Z), z1 = Math.max(...Z), zc = Math.min(Math.max((z0 + z1) / 2, foot.z), head.z);
    const ax = axisAt(zc);
    return z1 > foot.z && z0 < head.z && ax + rad > Math.min(...X) && ax - rad < Math.max(...X);
  };
  // anything else in its way: floors, thwarts that aren't the partner, deck beams
  for (const q of model.parts) {
    if (q.feature === 'rig' || q.kind === 'panel') continue;
    const floor = q.feature === 'floors' && q.kind === 'board';
    const thwart = q.feature === 'thwarts' && q.kind === 'board' && r.partner.id !== q.id;
    const beam = q.feature === 'deck' && q.step === 'deck-framing' && /beam/.test(q.id);
    if (!(floor || thwart || beam) || !inMast(q)) continue;
    if (floor) {
      say({ check: 'rig', level: 'warn', size: 1, title: `The mast step runs into ${q.name.toLowerCase()}`,
        text: 'Notch the step over the floor, or let the floor be the step, or move the mast.', at: foot, parts: [mast.id, q.id] });
    } else {
      say({ check: 'rig', level: 'error', size: 1, title: `The mast goes through ${q.name.toLowerCase()}`,
        text: thwart ? 'Make that thwart the partner, or move it or the mast.' : 'Move the beam clear of the mast; the partner takes its place.',
        at: { x: axisAt(Math.max(...zs(q))), y: 0, z: Math.max(...zs(q)) }, parts: [mast.id, q.id] });
    }
  }
  // through a tank: it must stay sealed
  for (const t of model.sources.outfit.tanks || []) {
    if (foot.x > Math.min(t.x0, t.x1) && foot.x < Math.max(t.x0, t.x1)) {
      say({ check: 'rig', level: 'warn', size: 1, title: `The mast goes down through the ${t.name.toLowerCase()}`,
        text: 'Glass a mast tube through the tank top to the step so the tank stays airtight, or move the bulkhead.',
        at: foot, parts: [mast.id] });
    }
  }
  // every spar stows
  const room = r.stow ?? Infinity;
  for (const q of model.parts.filter((p) => p.feature === 'rig' && p.spar)) {
    if (q.spar.length > room + 1e-6) {
      say({ check: 'rig', level: 'warn', size: q.spar.length - room, title: `The ${q.name.toLowerCase()} is ${fmt(q.spar.length - room)} too long to stow`,
        text: 'Every spar should lie inside the boat for trailering and rowing. Less sail area, or a taller, narrower sail.', parts: [q.id] });
    }
  }
  // the daggerboard trunk: clear of floors, frames and bulkheads, and its top above the water
  const side = model.parts.find((q) => q.id === 'outfit-trunk-side-port');
  if (side?.trunk) {
    const t = side.trunk;
    for (const q of model.parts) {
      const across = (q.feature === 'floors' && q.kind === 'board') || q.kind === 'frame'
        || (q.feature === 'buoyancy' && /bulkhead/.test(q.id));
      if (!across) continue;
      const P = q.target || [];
      if (!P.length || Math.min(...P.map((c) => Math.abs(c.y))) > 1.5) continue;
      const X = P.map((c) => c.x);
      if (Math.max(...X) > t.x0 && Math.min(...X) < t.x1 && Math.min(...P.map((c) => c.z)) < t.z1) {
        say({ check: 'rig', level: 'error', size: Math.min(Math.max(...X) - t.x0, t.x1 - Math.min(...X)),
          title: `The daggerboard trunk lands on ${q.name.toLowerCase()}`,
          text: 'The slot would cut it through. Move the board, or leave that floor out and let the trunk\'s logs tie the bottom.',
          at: { x: (t.x0 + t.x1) / 2, y: 0, z: t.z0 }, parts: [side.id, q.id] });
      }
    }
    const T = r.design?.T;
    if (Number.isFinite(T) && t.z1 - T < 2) {
      say({ check: 'rig', level: 'error', size: 2 - (t.z1 - T), title: `The trunk's top is ${fmt(t.z1 - T)} above the waterline`,
        text: 'Loaded and heeled, the water comes up the slot and over the top. Take the trunk up well clear of it.',
        at: { x: (t.x0 + t.x1) / 2, y: 0, z: t.z1 }, parts: [side.id] });
    }
  }
  // balance
  if (r.leadFrac < LEAD_LOW - 1e-6 || r.leadFrac > LEAD_HIGH + 1e-6) {
    say({ check: 'rig', level: 'warn', size: Math.abs(r.leadFrac - (r.leadFrac < LEAD_LOW ? LEAD_LOW : LEAD_HIGH)),
      title: `The sail leads the hull by ${(100 * r.leadFrac).toFixed(0)}% of the waterline`,
      text: `About ${100 * LEAD_LOW}–${100 * LEAD_HIGH}% is usual (rule of thumb): with less she will gripe up into the wind, `
        + 'with more she will want to bear away. Move the mast.', at: { x: r.ce.x, y: 0, z: r.ce.z }, parts: [mast.id] });
  }
}

/** Distance from a point to a triangle (Ericson's closest-point method). */
export function pointTriangle(p, a, b, c) {
  const sub = (u, v) => ({ x: u.x - v.x, y: u.y - v.y, z: u.z - v.z });
  const dot = (u, v) => u.x * v.x + u.y * v.y + u.z * v.z;
  const at = (s, t) => ({ x: a.x + s * ab.x + t * ac.x, y: a.y + s * ab.y + t * ac.y, z: a.z + s * ab.z + t * ac.z });
  const dist = (q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return dist(a);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return dist(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return dist(at(d1 / (d1 - d3), 0));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return dist(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return dist(at(0, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return dist({ x: b.x + w * (c.x - b.x), y: b.y + w * (c.y - b.y), z: b.z + w * (c.z - b.z) });
  }
  const den = 1 / (va + vb + vc);
  return dist(at(vb * den, vc * den));
}
