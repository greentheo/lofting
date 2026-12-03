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
  checkBackbone(model, say, fmt, tol);
  checkLaps(model, say, fmt, tol);
  checkGirth(model, say, fmt);
  checkDistortion(model, say, fmt);
  checkButts(model, say);
  checkUncut(model, say);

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
    host.rungs.forEach((r, i) => { if (lap > r.girth + tol) narrow.push({ i, girth: r.girth, station: names[i] }); });
    if (!narrow.length) continue;
    const pair = `"${lower.name}" and "${upper.name}"`;
    const w = narrow.reduce((a, b) => (b.girth < a.girth ? b : a));
    const ids = [...piecesAt(model, lower.name, w.i), ...piecesAt(model, upper.name, w.i)];
    say({ check: 'laps', level: 'error', size: lap - w.girth,
      title: `The lap is wider than the "${host.name}" plank at ${label({ station: w.station })}`,
      text: `The lap between ${pair} is ${fmt(lap)}, but at ${narrow.map((q) => label(q)).join(', ')} `
        + `the "${host.name}" plank is only ${fmt(w.girth)} wide on the hull, so the lap runs out past `
        + `it and shows above the next seam. Use a narrower lap there, or fewer strakes so each is wider.`,
      at: lower.edges[1][w.i], parts: ids });
  }

  for (const [end, idx, where] of [[ends.forward, names.length - 1, 'stem'], [ends.aft, 0, 'transom']]) {
    if (!end) continue;
    const s = S[Math.min(1, S.length - 1)];
    say({ check: 'laps', level: 'note', size: lap,
      title: `Gain the laps at the ${where}`,
      text: `Every plank still has its full ${fmt(lap)} lap when it reaches the ${where}, so the planks `
        + `arrive two thicknesses deep where the ${where === 'stem' ? 'rabbet' : 'transom edge'} expects `
        + `one. Lapstrake planks are GAINED there: the lap is bevelled away to nothing over the last `
        + `foot or so, so the planks finish flush.`,
      at: s.edges[0][idx], parts: S.flatMap((q) => piecesAt(model, q.name, idx)) });
  }
}

// ─── 6. the section bulging past a flat plank ─────────────────────────────
function checkGirth(model, say, fmt) {
  const { planking } = model.sources;
  if (!planking) return;
  const names = planking.stations;
  for (const s of planking.strakes) {
    let worst = null;
    (s.rungs || []).forEach((r, i) => {
      const short = r.girth - r.chord;
      if (short > 0.125 && (!worst || short > worst.short)) worst = { short, i };
    });
    if (!worst) continue;
    const a = s.edges[0][worst.i], b = s.edges[1][worst.i];
    say({ check: 'girth', level: 'warn', size: worst.short,
      title: `The "${s.name}" plank comes out ${fmt(worst.short)} narrow at ${label({ station: names[worst.i] })}`,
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
      title: `The "${s.name}" plank twists ${fmt(bays[worst])} between ${names[i - 1]} and ${names[i]}`,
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
