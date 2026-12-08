// The virtual build: does every part go back where it came from, and do the
// checks find mistakes?
//
// Two very different kinds of test. The fold and the model are tested on cases
// with an exact answer - a flat plate, a cylinder, a mirror image. The checks
// are tested by MUTATION: a project with a known mistake put into it on
// purpose, and the check has to name it, at roughly the right size. A check
// that has never been seen to fail has not been tested.
import assert from 'node:assert/strict';
import test from 'node:test';

import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { buildModel, settingsFrom } from '../js/buildmodel.js';
import { fitCheck } from '../js/fitcheck.js';
import { stripTriangles, prepareFold, foldLocal, foldPositions, stagingPose } from '../js/fold.js';
import { strongbackTable } from '../js/setup.js';

// ─── fold: exact cases ────────────────────────────────────────────────────

const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const edgesOf = (tris) => tris.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]]);

/** A strip of m rungs: edge A and edge B, flat and on some surface. */
function strip(m, surf) {
  const A = [], B = [], fa = [], fb = [];
  for (let i = 0; i < m; i++) {
    A.push(surf(i, 0)); B.push(surf(i, 1));
  }
  return { target: [...A, ...B], m, fa, fb };
}

test('a flat plate folds to itself, with nothing to turn', () => {
  const m = 6;
  const flat = [...Array.from({ length: m }, (_, i) => ({ u: i * 10, v: 0 })),
                ...Array.from({ length: m }, (_, i) => ({ u: i * 10, v: 8 }))];
  const target = flat.map((p) => ({ x: p.u, y: p.v, z: 0 }));
  const f = prepareFold(flat, target, stripTriangles(m));
  assert.ok(f.steps.every((s) => Math.abs(s.theta) < 1e-12), 'a flat plate has no hinges to turn');
  const P = foldPositions(f, 1);
  target.forEach((t, i) => assert.ok(Math.hypot(P[i * 3] - t.x, P[i * 3 + 1] - t.y, P[i * 3 + 2] - t.z) < 1e-9));
});

test('a cylinder strip folds onto the cylinder exactly, and never stretches on the way', () => {
  // A strip running ACROSS a cylinder of radius 30: the flat panel is a
  // rectangle, and on the hull it wraps through 60 degrees.
  const R = 30, m = 9, W = 12, arc = Math.PI / 3;
  // Rungs are joined by straight chords on the hull, so the flat strip is
  // spaced by chord, not by arc - that is the exact development.
  const chord = 2 * R * Math.sin(arc / (m - 1) / 2);
  const flat = [], target = [];
  for (const e of [0, 1]) {
    for (let i = 0; i < m; i++) {
      const s = (arc * R * i) / (m - 1);
      flat.push({ u: i * chord, v: e * W });
      target.push({ x: R * Math.sin(s / R), y: e * W, z: R * (1 - Math.cos(s / R)) });
    }
  }
  const tris = stripTriangles(m);
  const f = prepareFold(flat, target, tris);
  assert.ok(f, 'the cylinder strip should prepare');

  // Isometric at every stage: no edge ever changes length mid-fold.
  for (const t of [0, 0.13, 0.5, 0.77, 1]) {
    const P = foldLocal(f, t);
    for (const [a, b] of edgesOf(tris)) {
      const want = Math.hypot(flat[a].u - flat[b].u, flat[a].v - flat[b].v);
      assert.ok(Math.abs(d3(P[a], P[b]) - want) < 1e-9, `edge ${a}-${b} stretched at t=${t}`);
    }
  }
  // And it ends where the hull is.
  const P = foldPositions(f, 1);
  target.forEach((q, i) => assert.ok(Math.hypot(P[i * 3] - q.x, P[i * 3 + 1] - q.y, P[i * 3 + 2] - q.z) < 1e-9,
    `vertex ${i} missed the cylinder`));
});

test('a straight-line blend would shrink the panel; the fold does not', () => {
  // The reason the fold exists. Halfway along a straight-line blend from flat
  // to wrapped, a cylinder strip is measurably SHORTER - it looks like the
  // plywood stretching back. Hinge folding keeps every length.
  const R = 10, m = 13, arc = Math.PI;
  const flat = [], target = [];
  for (const e of [0, 1]) {
    for (let i = 0; i < m; i++) {
      const s = (arc * R * i) / (m - 1);
      flat.push({ u: s, v: e * 5 });
      target.push({ x: R * Math.sin(s / R), y: e * 5, z: R * (1 - Math.cos(s / R)) });
    }
  }
  const f = prepareFold(flat, target, stripTriangles(m));
  const P = foldLocal(f, 0.5);
  const pose = foldPositions(f, 0.5);
  let foldLen = 0, lerpLen = 0;
  const T = foldPositions(f, 1);
  for (let i = 1; i < m; i++) {
    foldLen += d3(P[i], P[i - 1]);
    const mid = (k) => [(flat[k].u + T[k * 3]) / 2, (flat[k].v + T[k * 3 + 1]) / 2, T[k * 3 + 2] / 2];
    lerpLen += d3(mid(i), mid(i - 1));
  }
  assert.ok(Math.abs(foldLen - arc * R) < 1e-6, `fold kept the length: ${foldLen}`);
  assert.ok(lerpLen < arc * R * 0.97, `a lerp would have shrunk it to ${lerpLen} of ${arc * R}`);
  assert.ok(pose.length === m * 2 * 3);
});

test('the mirror-image side folds from the same cut shape', () => {
  // Port and starboard planks are one outline, flipped over. The fold must
  // reach the mirrored hull without a reflected panel.
  const m = 7;
  const flat = [], port = [];
  for (const e of [0, 1]) {
    for (let i = 0; i < m; i++) {
      flat.push({ u: i * 8, v: e * 6 });
      port.push({ x: i * 8, y: 10 + e * 6 * Math.cos(0.4 + i * 0.05), z: e * 6 * Math.sin(0.4 + i * 0.05) });
    }
  }
  // Not quite developable, so build the flat from the target the way the
  // planking does: only need SOME strip whose chain triangles match.
  const tris = stripTriangles(m);
  for (const sign of [1, -1]) {
    const target = port.map((q) => ({ ...q, y: sign * q.y }));
    // Lay the chain flat exactly, triangle by triangle.
    const F = layFlat(target, tris, m);
    const f = prepareFold(F, target, tris);
    const P = foldPositions(f, 1, stagingPose({ x0: 0, y: 30 * sign, z: 50, side: sign }));
    target.forEach((q, i) => assert.ok(Math.hypot(P[i * 3] - q.x, P[i * 3 + 1] - q.y, P[i * 3 + 2] - q.z) < 1e-8,
      `side ${sign}: vertex ${i} missed`));
  }
});

/** Unroll a strip exactly along its chain triangles (the developStrip rule). */
function layFlat(T, tris, m) {
  const d = (a, b) => Math.hypot(T[a].x - T[b].x, T[a].y - T[b].y, T[a].z - T[b].z);
  const F = new Array(T.length);
  F[0] = { u: 0, v: 0 };
  F[m] = { u: 0, v: d(0, m) };
  for (const [a, b, c] of tris) {
    // c is the new vertex; a and b are placed.
    if (F[c]) continue;
    const r0 = d(a, c), r1 = d(b, c);
    const dx = F[b].u - F[a].u, dy = F[b].v - F[a].v, D = Math.hypot(dx, dy);
    const aa = (r0 * r0 - r1 * r1 + D * D) / (2 * D);
    const h = Math.sqrt(Math.max(0, r0 * r0 - aa * aa));
    const mx = F[a].u + (aa * dx) / D, my = F[a].v + (aa * dy) / D;
    const c1 = { u: mx + (h * dy) / D, v: my - (h * dx) / D };
    const c2 = { u: mx - (h * dy) / D, v: my + (h * dx) / D };
    F[c] = c1.u >= c2.u ? c1 : c2;
  }
  return F;
}

// ─── a skiff with a raked transom and a stem ──────────────────────────────

const STATIONS = Array.from({ length: 9 }, (_, i) => i * 20);
const STEM_X = 170;
const w = (x) => (x <= 60 ? 1 - 0.15 * ((60 - x) / 60) ** 2
  : Math.sqrt(Math.max(0, 1 - ((x - 60) / (STEM_X - 60)) ** 2)));
const LINES = {
  sheerH: (x) => 24 + 6 * ((x - 80) / 90) ** 2,
  chineH: (x) => 7 + 6 * (x / STEM_X) ** 3,
  keelH: (x) => 2 + 10 * (x / STEM_X) ** 4,
  sheerB: (x) => 24 * w(x),
  chineB: (x) => 18 * w(x),
};

const px = (X, H) => [X, 1000 - H];
const pxPlan = (X, B) => [X, 2000 - B];

function skiff({ planOffset = 0, transomPlan = null, stem = true, bowed = 0 } = {}) {
  const p = new Project();
  const prof = p.views.find((v) => v.type === 'profile');
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  prof.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  plan.calibration = new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });
  p.setStations(STATIONS.map((x, i) => ({ name: String(i), x })));
  // Every 2", so a sample lands exactly on the stem where the plan closes.
  const xs = Array.from({ length: 89 }, (_, i) => -4 + i * 2);      // -4 .. 172
  const trace = (view, name, fn, map) =>
    Object.assign(p.addCurve(view.id, name), { points: xs.map((x) => map(x, fn(x))) });
  trace(prof, 'Sheer', LINES.sheerH, px);
  trace(prof, 'Chine', LINES.chineH, px);
  trace(prof, 'Keel / rabbet', LINES.keelH, px);
  // A centreline clicked to one side moves every half-breadth by the same amount.
  trace(plan, 'Sheer', (x) => LINES.sheerB(x) + planOffset, pxPlan);
  trace(plan, 'Chine', (x) => LINES.chineB(x) + planOffset, pxPlan);
  // The transom rakes aft: foot at x = 6, head at x = -2.
  Object.assign(p.addCurve(prof.id, 'Transom'), { points: [px(6, 0), px(2, 20), px(-2, 40)] });
  if (transomPlan) {
    Object.assign(p.addCurve(plan.id, 'Transom'),
      { points: Array.from({ length: 9 }, (_, i) => { const x = 6 - i; return pxPlan(x, transomPlan(x)); }) });
  }
  // A bowed stem bellies forward between its ends, the way a real one rounds
  // into the forefoot: x = 170 + bowed * sin(pi z / 40).
  if (stem) {
    Object.assign(p.addCurve(prof.id, 'Stem'), {
      points: Array.from({ length: 9 }, (_, i) => px(STEM_X + bowed * Math.sin((Math.PI * i) / 8), i * 5)),
    });
  }
  return p;
}

const OPTS = { scale: 1, sheetLength: 192, sheetWidth: 48 };
const errors = (fs) => fs.filter((f) => f.level === 'error');

test('every panel is the same shape cut as it is on the hull, edge for edge', () => {
  const m = buildModel(skiff(), OPTS);
  const panels = m.parts.filter((p) => p.kind === 'panel');
  assert.ok(panels.length >= 4, `expected bottom and side, both sides: ${panels.map((p) => p.id)}`);
  for (const p of panels) {
    for (const [a, b] of edgesOf(p.tris)) {
      const flat = Math.hypot(p.flat[a].u - p.flat[b].u, p.flat[a].v - p.flat[b].v);
      const hull = Math.hypot(p.target[a].x - p.target[b].x, p.target[a].y - p.target[b].y,
                              p.target[a].z - p.target[b].z);
      assert.ok(Math.abs(flat - hull) < 1e-9, `${p.id}: edge ${a}-${b} is ${flat} cut and ${hull} on the boat`);
    }
  }
});

test('both sides are built, and they are mirror images', () => {
  const m = buildModel(skiff(), OPTS);
  const port = m.parts.filter((p) => p.kind === 'panel' && p.side === 'port');
  const stbd = m.parts.filter((p) => p.kind === 'panel' && p.side === 'stbd');
  assert.equal(port.length, stbd.length);
  for (const p of port) {
    const q = stbd.find((s) => s.name === p.name);
    assert.ok(q, `no starboard twin for ${p.name}`);
    p.target.forEach((t, i) => assert.ok(Math.abs(t.y + q.target[i].y) < 1e-12 && t.x === q.target[i].x));
    assert.deepEqual(p.flat, q.flat, 'one cut shape serves both sides');
  }
});

test('the planks run to the transom and the stem, not just station to station', () => {
  const m = buildModel(skiff(), OPTS);
  const xs = m.parts.filter((p) => p.kind === 'panel').flatMap((p) => p.target.map((q) => q.x));
  assert.ok(Math.min(...xs) < STATIONS[0] + 6.5, `planks stop at ${Math.min(...xs)}`);
  assert.ok(Math.max(...xs) > STEM_X - 1, `planks stop at ${Math.max(...xs)}, short of the stem`);
});

test('the timeline goes up the way the boat does', () => {
  const m = buildModel(skiff(), OPTS);
  const ids = m.steps.map((s) => s.id);
  assert.equal(ids[0], 'strongback');
  assert.equal(ids[1], 'moulds');
  assert.ok(ids.indexOf('backbone') < ids.indexOf('plank-bottom'));
  assert.ok(ids.indexOf('plank-bottom') < ids.indexOf('plank-side'), 'garboard first, sheer last');
  assert.equal(ids[ids.length - 1], 'turn');
  const placed = new Set(m.steps.flatMap((s) => s.parts));
  for (const p of m.parts) assert.ok(placed.has(p.id), `${p.id} is never put on the boat`);
  assert.ok(m.steps.find((s) => s.id === 'backbone').parts.includes('transom'));
});

test('moulds stand at their station, on legs reaching up to the strongback', () => {
  const m = buildModel(skiff(), OPTS);
  const moulds = m.parts.filter((p) => p.kind === 'mold');
  assert.equal(moulds.length, STATIONS.length);
  for (const q of moulds) {
    assert.ok(q.target.every((t) => t.x === q.x), `${q.id} is not flat at its station`);
    for (const leg of q.legs) assert.ok(leg.z0 === m.setupHeight && leg.z1 < leg.z0);
  }
});

// ─── the checks, by mutation ──────────────────────────────────────────────

test('a clean skiff builds with nothing that will not fit', () => {
  const fs = fitCheck(buildModel(skiff(), OPTS));
  assert.deepEqual(errors(fs).map((f) => f.title), []);
});

test('a transom traced too narrow in the plan: the planks overhang it, and by how much', () => {
  // The true edge, then the same thing an inch narrower all the way up.
  const good = (x) => {
    const z = (6 - x) * 5;                 // the face is x = 6 - z/5
    return z < LINES.chineH(0) ? 18 * w(0) : 18 * w(0) + (24 - 18) * w(0) * (z - LINES.chineH(0)) / (LINES.sheerH(0) - LINES.chineH(0));
  };
  const fs = fitCheck(buildModel(skiff({ transomPlan: (x) => good(x) - 1 }), OPTS));
  const over = fs.filter((f) => f.check === 'transom' && /overhang/.test(f.title));
  assert.ok(over.length, `no overhang named: ${fs.map((f) => f.title).join(' | ')}`);
  const worst = Math.max(...over.map((f) => f.size));
  assert.ok(worst > 0.6 && worst < 1.5, `overhang should be about 1", got ${worst}`);
});

test('plank thickness: transom proud and the keel sharing space with the bottom, each by about that', () => {
  const t = 0.25;
  // Cut inside the planking (the default: planks lap over its edge), the transom is not proud.
  const lapped = fitCheck(buildModel(skiff(), { ...OPTS, plankThickness: t }));
  assert.ok(!lapped.some((f) => f.check === 'transom' && /proud/.test(f.title)), 'cut inside the planking');
  // Cut to the outside (planks butting onto its face), it reads proud by the plank.
  const fs = fitCheck(buildModel(skiff(), { ...OPTS, plankThickness: t, transomButt: true }));
  const proud = fs.filter((f) => f.check === 'transom' && /proud/.test(f.title));
  assert.ok(proud.length, `transom not reported proud: ${fs.map((f) => f.title).join(' | ')}`);
  assert.ok(proud.every((f) => f.size < t * 1.6), proud.map((f) => f.size).join(','));
  assert.ok(proud.some((f) => /plane the transom/.test(f.text)), 'should recognise the plank thickness');
  const keel = fs.find((f) => f.check === 'backbone');
  assert.ok(keel && Math.abs(keel.size - t) < 0.05, `keel overlap ${keel && keel.size}`);
});

test('legs worked from the hull line instead of the mould are caught, mould by mould', () => {
  // The bug the virtual build found on its first real project: legs computed
  // from the hull's sheer, moulds cut to the inside of the planking. Put it
  // back and the check must name it.
  const p = skiff();
  const t = 0.375;
  const m = buildModel(p, { ...OPTS, plankThickness: t });
  assert.ok(m.parts.filter((q) => q.kind === 'mold').every((q) => Math.abs(q.shift) < 1e-9),
    'with the fix in, every mould stands on its mark');
  // The sheer is cut level now, so a mould's top sits at the hull's sheer
  // height and legs worked from the hull line agree with it; that table
  // still matches. Put legs that do not match back by hand (as cut from a
  // table off by about a plank's lean) and the check must still name them.
  const old = strongbackTable(p, { scale: 1, setupHeight: m.setupHeight });   // no plank thickness
  for (const q of m.parts.filter((r) => r.kind === 'mold')) {
    const row = old.rows.find((r) => String(r.station) === String(q.station));
    assert.ok(Math.abs(row.sheerZ - q.topV) < 0.02, `STN ${q.station}: table and mould agree`);
    q.shift = 0.1 * (1 + (Number(q.station) || 0) % 2);
  }
  const f = fitCheck(m).find((x) => x.check === 'setup');
  assert.ok(f, 'the leg mismatch went unreported');
  assert.equal(f.level, 'error');
  assert.ok(f.size > 0.02 && f.size < t, `size ${f.size}`);
  assert.match(f.text, /STN \d+ (shorter|longer) by/);
});

test('a half-breadth centreline set off to one side: the stem never closes', () => {
  const fs = fitCheck(buildModel(skiff({ planOffset: 1 }), OPTS));
  const f = fs.find((x) => x.check === 'ends' && /stem/.test(x.title));
  assert.ok(f, fs.map((x) => x.title).join(' | '));
  assert.ok(Math.abs(f.size - 1) < 0.3, `should be about 1": ${f.size}`);
});

test('no stem traced: the bow is open, and it says what to trace', () => {
  const fs = fitCheck(buildModel(skiff({ stem: false }), OPTS));
  const f = fs.find((x) => x.check === 'ends' && /bow is open/.test(x.title));
  assert.ok(f, fs.map((x) => x.title).join(' | '));
  assert.match(f.text, /Stem/);
});

test('laps: gained at the stem and transom, an error where wider than the plank', () => {
  const small = fitCheck(buildModel(skiff(), { ...OPTS, lap: 0.75 }));
  for (const where of ['stem', 'transom']) {
    assert.ok(small.some((f) => f.check === 'laps' && f.level === 'note' && f.title.includes(where)),
      `the ${where} should call for a gain: ${small.map((f) => f.title).join(' | ')}`);
  }
  assert.ok(!fitCheck(buildModel(skiff(), OPTS)).some((f) => f.check === 'laps'), 'no lap, no gain');
  assert.ok(!errors(small).some((f) => f.check === 'laps'), 'a sane lap is not an error amidships');

  const huge = fitCheck(buildModel(skiff(), { ...OPTS, lap: 18 }));
  const f = huge.find((x) => x.check === 'laps' && x.level === 'error');
  assert.ok(f, huge.map((x) => x.title).join(' | '));
  assert.ok(f.size > 0, 'with its size');
});

test('every finding says where it is, so the view can go there', () => {
  const fs = fitCheck(buildModel(skiff({ planOffset: 1 }), { ...OPTS, plankThickness: 0.25, lap: 0.75 }));
  assert.ok(fs.length >= 3);
  for (const f of fs) {
    assert.ok(f.at && [f.at.x, f.at.y, f.at.z].every(Number.isFinite), `${f.title}: no location`);
    assert.ok(Number.isFinite(f.size) && f.size > 0, `${f.title}: no size`);
    assert.ok(['error', 'warn', 'note'].includes(f.level));
  }
});

// ─── the findings reach the Guide and the package ─────────────────────────

test('the Guide has a build step, and it says when something will not fit', async () => {
  const { buildGuide } = await import('../js/guide.js');
  const clean = buildGuide(skiff(), { hasImage: true }).steps.find((s) => s.id === 'build');
  assert.ok(clean, 'no build step in the Guide');
  assert.equal(clean.tab, 'build');
  assert.equal(clean.state, 'done', clean.detail);

  const p = skiff({ transomPlan: (x) => 18 * w(0) - 1 + (6 - x) * 0.2 });
  const bad = buildGuide(p, { hasImage: true }).steps.find((s) => s.id === 'build');
  assert.equal(bad.state, 'warn');
  assert.ok(bad.items.some((i) => /overhang the transom/.test(i.label)), bad.items.map((i) => i.label).join(' | '));
});

test('a half-traced project gives the Guide an optional build step, not an error', async () => {
  const { buildGuide } = await import('../js/guide.js');
  const step = buildGuide(new Project(), { hasImage: false }).steps.find((s) => s.id === 'build');
  assert.equal(step.state, 'optional');
});

test('the package warns about what will not fit, once, without repeating the planking', async () => {
  const { buildPackage } = await import('../js/packages.js');
  const p = skiff({ transomPlan: (x) => 18 * w(0) - 1 + (6 - x) * 0.2 });
  const pkg = buildPackage(p, { ...OPTS, plankThickness: 0.25, lap: 0.75 });
  const fit = pkg.warnings.filter((x) => /^(WILL NOT FIT|FIT CHECK|BUILD NOTE) — /.test(x));
  assert.ok(fit.some((x) => /^WILL NOT FIT — Planks overhang the transom/.test(x)), fit.join('\n'));
  assert.ok(fit.some((x) => /^FIT CHECK — The keel timber/.test(x)), fit.join('\n'));
  assert.ok(fit.some((x) => /^BUILD NOTE — Gain the laps/.test(x)), fit.join('\n'));
  // Twist and butt joins are already in the planking's own warnings.
  assert.ok(!fit.some((x) => /twists|butt joins line up/.test(x)), 'said twice');
});

test('every warning reaches the PDF, not just the first few, misfits first', async () => {
  const { buildBookPdf } = await import('../js/packages.js');
  const p = skiff({ transomPlan: (x) => 18 * w(0) - 1 + (6 - x) * 0.2 });
  const pdf = buildBookPdf(p, { ...OPTS, plankThickness: 0.25, lap: 0.75 });
  assert.ok(pdf.warnings.length > 4, `want a long list to test with: ${pdf.warnings.length}`);
  assert.match(pdf.warnings[0], /^WILL NOT FIT/, 'what will not fit is read first');
  const text = pdf.contents.flatMap((pg) => [...pg.content.matchAll(/\((.*?)\) Tj/g)].map((m) => m[1]))
    .join(' ').replace(/\s+/g, ' ');
  assert.match(text, /Before you cut/);
  for (const wn of pdf.warnings) {
    // The opening words of each, as wrapped onto the page.
    const head = wn.split(/\s+/).slice(0, 4).join(' ').replace(/[^\x20-\x7e]/g, '').slice(0, 20);
    assert.ok(text.includes(head.split(' ')[0]), `missing from the PDF: ${wn.slice(0, 60)}`);
  }
  assert.ok(text.includes('BUILD NOTE'), 'the last of the list made it onto the page');
});

// ─── fairing, the stem, the timbers ───────────────────────────────────────

// The worst bend from one bay of a plank to the next, along the run of the
// hull - short of the bow, where this fixture closes like a square root and
// bends hard however finely it is sampled.
const creases = (m, xMax = STATIONS[7]) => {
  const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const un = (v) => { const l = Math.hypot(...v); return v.map((c) => c / l); };
  let worst = 0;
  for (const s of m.sources.planking.strakes) {
    const [A, B] = s.edges;
    const n = [];
    for (let i = 1; i < A.length; i++) n.push(un(cr(sub(A[i], A[i - 1]), sub(B[i - 1], A[i - 1]))));
    for (let i = 1; i < n.length; i++) {
      if (A[i].x > xMax) break;
      const d = n[i][0] * n[i - 1][0] + n[i][1] * n[i - 1][1] + n[i][2] * n[i - 1][2];
      worst = Math.max(worst, Math.acos(Math.min(1, d)) * 180 / Math.PI);
    }
  }
  return worst;
};

test('planks bend fairly between stations, and joins and marks stay on the stations', () => {
  const real = new Set(STATIONS.map((_, i) => String(i)));
  const fair = buildModel(skiff(), { ...OPTS, sheetLength: 96 });
  const flat = buildModel(skiff(), { ...OPTS, sheetLength: 96, fair: false });
  const pk = fair.sources.planking;
  assert.ok(pk.stations.length > 3 * flat.sources.planking.stations.length, 'sections taken between the stations');
  assert.ok(creases(fair) < creases(flat) / 3,
    `fair ${creases(fair).toFixed(1)} deg against ${creases(flat).toFixed(1)} deg station to station`);
  // The rungs between stations shape the planks and nothing else.
  for (const p of pk.panels) {
    for (const mk of p.stationMarks) assert.ok(real.has(String(mk.station)) || /TRANSOM|STEM/.test(mk.station), `mark at ${mk.station}`);
    if (p.joinAt != null) assert.ok(pk.real[p.joinAt], `${p.name} joins between stations`);
  }
  assert.ok(pk.panels.some((p) => p.joinAt != null), 'the 96" stock should force some joins');
  for (const j of fair.joins) assert.ok(real.has(String(j.station)), `join at ${j.station}`);
  assert.equal(fair.parts.filter((q) => q.kind === 'mold').length, STATIONS.length, 'no extra moulds');
});

test('plank ends follow a curved stem, and the check sees it when they do not', () => {
  const m = buildModel(skiff({ bowed: 3 }), OPTS);
  const stemX = (z) => STEM_X + 3 * Math.sin((Math.PI * z) / 40);
  for (const s of m.sources.planking.strakes) {
    assert.ok(s.tip.length > (s.name === 'side' ? 3 : 0), `${s.name} end is still a chord`);
    // On the stem line, not across it (within the spline's own error).
    for (const q of s.tip) assert.ok(Math.abs(q.x - stemX(q.z)) < 0.1, `${s.name} tip at ${q.x}, stem at ${stemX(q.z)}`);
  }
  // The cut panel carries the curve: still the same shape cut as on the boat.
  for (const p of m.parts.filter((q) => q.kind === 'panel' && q.tip)) {
    for (const [a, b] of edgesOf(p.tris)) {
      const flat = Math.hypot(p.flat[a].u - p.flat[b].u, p.flat[a].v - p.flat[b].v);
      const hull = Math.hypot(p.target[a].x - p.target[b].x, p.target[a].y - p.target[b].y, p.target[a].z - p.target[b].z);
      assert.ok(Math.abs(flat - hull) < 1e-9, `${p.id}: tip edge ${a}-${b}`);
    }
    const P = foldPositions(prepareFold(p.flat, p.target, p.tris), 1);
    p.target.forEach((q, i) => assert.ok(Math.hypot(P[i * 3] - q.x, P[i * 3 + 1] - q.y, P[i * 3 + 2] - q.z) < 1e-8,
      `${p.id}: vertex ${i} folds off the hull`));
  }
  assert.ok(!fitCheck(m).some((f) => f.check === 'stem'), fitCheck(m).filter((f) => f.check === 'stem').map((f) => f.title).join(' | '));

  // Cut the ends straight again and the gap is back, about the stem's belly.
  for (const s of m.sources.planking.strakes) s.tip = [];
  const f = fitCheck(m).filter((x) => x.check === 'stem');
  assert.ok(f.length, 'straight plank ends across a curved stem went unreported');
  const worst = Math.max(...f.map((x) => x.size));
  assert.ok(worst > 0.3 && worst < 3, `gap ${worst}`);
});

test('timbers butt at a station: a real gap is caught, a leaning butt face is not', () => {
  const m = buildModel(skiff({ bowed: 3 }), { ...OPTS, sheetLength: 72 });
  const keel = m.parts.filter((q) => q.kind === 'backbone' && q.key === 'keel');
  assert.ok(keel.length >= 2, `keel should be split on 72" stock: ${keel.length}`);
  assert.ok(!fitCheck(m).some((f) => f.check === 'timber'),
    fitCheck(m).filter((f) => f.check === 'timber').map((f) => f.title).join(' | '));
  // Move one piece half an inch forward.
  const last = keel[keel.length - 1];
  last.target = last.target.map((q) => ({ ...q, x: q.x + 0.5 }));
  const f = fitCheck(m).find((x) => x.check === 'timber');
  assert.ok(f && Math.abs(f.size - 0.5) < 0.1, `gap ${f && f.size}`);
});

test('the transom and stem are offset by the plank thickness at any scale', () => {
  // End sections are already at the building scale. Dividing the thickness by
  // the scale - the station rule, which offsets before scaling - halved it on
  // a double-size build, and the transom read half as proud.
  const t = 0.25;
  for (const scale of [1, 2]) {
    const fs = fitCheck(buildModel(skiff(), { ...OPTS, scale, sheetLength: 192 * scale, sheetWidth: 48 * scale, plankThickness: t, transomButt: true }));
    const proud = fs.filter((f) => f.check === 'transom' && /proud/.test(f.title));
    assert.ok(proud.length, `scale ${scale}: ${fs.map((f) => f.title).join(' | ')}`);
    const worst = Math.max(...proud.map((f) => f.size));
    assert.ok(worst > t * 0.7 && worst < t * 1.6, `scale ${scale}: transom proud by ${worst}, plank ${t}`);
  }
});


// ─── fixes: each one tried on a copy, kept only if it works ───────────────

const fixesMod = () => import('../js/fixes.js');
const withStock = (p, len = 96) => { p.output.sheetLength = len; p.output.sheetWidth = 48; return p; };

test('a centreline set off to one side: the datum fix finds the offset and closes the bow', async () => {
  const { checkAll, fixesFor, trialFix } = await fixesMod();
  const p = withStock(skiff({ planOffset: 1 }));
  const was = checkAll(p);
  const f = was.findings.find((x) => x.check === 'ends' && /centreline at the stem/.test(x.title));
  assert.ok(f, was.findings.map((x) => x.title).join(' | '));
  const fix = fixesFor(f, p, { model: was.model }).find((x) => x.id === 'datum');
  assert.ok(fix, 'no datum fix offered');
  const r = trialFix(p, f, fix, { before: was });
  assert.ok(r.ok, `datum fix did not clear it: ${r.still?.title} ${r.added.map((a) => a.title)}`);
  const datum = r.project.views.find((v) => v.type === 'halfbreadth').calibration.datum;
  assert.ok(Math.abs(datum - 1) < 0.15, `datum ${datum}, the offset was 1"`);
  assert.equal(p.views.find((v) => v.type === 'halfbreadth').calibration.datum, 0, 'the trial must not touch the project');
});

test('a mould past a raked transom: leaving it out clears it and stands one mould fewer', async () => {
  const { checkAll, fixesFor, trialFix } = await fixesMod();
  const p = withStock(skiff());
  const was = checkAll(p);
  const f = was.findings.find((x) => x.check === 'ends' && /aft of the transom/.test(x.title));
  assert.ok(f && /STN 0/.test(f.title), was.findings.map((x) => x.title).join(' | '));
  const fix = fixesFor(f, p).find((x) => x.id === 'mould-off');
  const r = trialFix(p, f, fix, { before: was });
  assert.ok(r.ok, JSON.stringify({ still: r.still?.title, added: r.added.map((a) => a.title) }));
  assert.equal(r.after.moulds, r.before.moulds - 1);
  assert.ok(r.project.output.partsOff.includes('mold-0'));
});

test('a lap wider than the plank: the narrower lap clears it', async () => {
  const { checkAll, fixesFor, trialFix } = await fixesMod();
  const p = withStock(skiff());
  p.output.lap = 18;
  const was = checkAll(p);
  const f = was.findings.find((x) => x.check === 'laps' && x.level === 'error');
  assert.ok(f, was.findings.map((x) => x.title).join(' | '));
  const fix = fixesFor(f, p).find((x) => x.id === 'lap');
  const r = trialFix(p, f, fix, { before: was });
  assert.ok(r.cleared, r.still?.title);
  assert.ok(r.project.output.lap < f.data.girth && r.project.output.lap > 0);
});

test('a twisting bay: the new station goes between the two, short of the stem foot', async () => {
  const { checkAll, fixesFor, trialFix } = await fixesMod();
  const p = withStock(skiff());
  const was = checkAll(p);
  const f = was.findings.find((x) => x.check === 'twist');
  assert.ok(f, was.findings.map((x) => x.title).join(' | '));
  const fix = fixesFor(f, p, { model: was.model }).find((x) => x.id === 'station');
  assert.ok(fix, 'no station offered');
  const r = trialFix(p, f, fix, { before: was });
  const added = r.project.stations.find((s) => !p.stations.some((q) => q.name === s.name));
  assert.ok(added && /½/.test(added.name), JSON.stringify(added));
  assert.ok(added.x > 160 && added.x < STEM_X, `station at ${added.x}`);
  assert.equal(r.after.moulds, r.before.moulds + 1);
  // Here it does not help - this hull closes like a square root at the stem,
  // so the last bay twists whatever its length - and the trial says so
  // rather than keeping a mould that buys nothing.
  assert.equal(r.ok, !r.still && !r.added.length);
  if (r.still) assert.equal(r.still.data.strake, f.data.strake, 'the same twist, moved');
});

test('lined-up butts: staggering at the cost of a piece is tried, and its cost is counted', async () => {
  const { checkAll, fixesFor, trialFix } = await fixesMod();
  const p = withStock(skiff(), 72);
  const was = checkAll(p);
  const f = was.findings.find((x) => x.check === 'butts');
  assert.ok(f, was.findings.map((x) => x.title).join(' | '));
  const fix = fixesFor(f, p).find((x) => x.id === 'stagger');
  const r = trialFix(p, f, fix, { before: was });
  assert.ok(r.cleared || r.still.size < f.size, `still ${r.still?.title}`);
  assert.ok(r.after.pieces >= r.before.pieces);
  assert.ok(!r.project.model, 'sanity');
  assert.ok(!fixesFor(f, r.project).some((x) => x.id === 'stagger'), 'not offered twice');
});

test('lined-up butts: scarfing the joins clears it, each piece a half-scarf longer at each join', async () => {
  const { checkAll, fixesFor, trialFix } = await fixesMod();
  const p = withStock(skiff(), 72);
  p.output.plankThickness = 0.25;
  const was = checkAll(p);
  const f = was.findings.find((x) => x.check === 'butts');
  assert.ok(f, was.findings.map((x) => x.title).join(' | '));
  const fix = fixesFor(f, p).find((x) => x.id === 'scarf');
  assert.ok(fix, 'scarfing offered');
  const r = trialFix(p, f, fix, { before: was });
  assert.ok(r.cleared, `still ${r.still?.title}`);
  assert.ok(!r.added.length, r.added.map((a) => a.title).join(' | '));
  // Cut outlines carry the scarf; the hull's own pieces are unchanged.
  const S = 8 * 0.25, plank = (q) => q.model.sources.planking.panels;
  const after = checkAll(r.project);
  for (const pc of plank(after).filter((q) => q.scarfs)) {
    const ends = (pc.scarfs.aft ? 1 : 0) + (pc.scarfs.fore ? 1 : 0);
    const us = [...pc.edgeA, ...pc.edgeB, ...pc.tip].map((q) => q.u);
    const bare = Math.max(...us) - Math.min(...us);
    assert.ok(pc.length > bare + ends * S / 2 * 0.8 && pc.length < bare + ends * S / 2 + 0.05,
      `${pc.name}: ${pc.length} vs ${bare} + ${ends} half-scarfs`);
  }
  assert.ok(plank(after).some((q) => q.scarfs), 'some piece is scarfed');
  assert.ok(!fixesFor(f, r.project).some((x) => x.id === 'scarf'), 'not offered twice');
});

test('find the fixes that work: each one clears its finding, the cheapest is taken, nothing is touched', async () => {
  const { checkAll, planFixes } = await fixesMod();
  const p = withStock(skiff(), 72);
  const json = JSON.stringify(p.toJSON());
  const plan = planFixes(p);
  assert.equal(JSON.stringify(p.toJSON()), json, 'the project itself is left alone');
  const butts = plan.steps.find((st) => st.finding.check === 'butts');
  assert.ok(butts, plan.steps.map((st) => st.fix.label).join(' | '));
  // Staggering costs a plank piece; scarfing a whole sheet more (or nothing): the cheaper is taken.
  assert.ok(butts.r.after.sheets - butts.r.before.sheets <= 0 || butts.fix.id === 'stagger', butts.fix.id);
  for (const st of plan.steps) assert.ok(st.r.ok, st.fix.label);
  // Applied in order to the real boat, they give what the plan found.
  for (const st of plan.steps) st.fix.apply(p);
  const now = checkAll(p);
  assert.deepEqual(now.findings.map((f) => f.title).sort(), plan.after.findings.map((f) => f.title).sort());
  assert.ok(!now.findings.some((f) => f.check === 'butts'));
});

test('a "fix" that loses the planks is not a fix, though every finding went with them', async () => {
  const { checkAll, trialFix } = await fixesMod();
  const p = withStock(skiff());
  const was = checkAll(p);
  const f = was.findings[0];
  const r = trialFix(p, f, { apply: (q) => { q.curves = []; } }, { before: was });
  assert.equal(r.ok, false);
  assert.ok(r.broke.length || r.error, 'should say what broke');
});

test('a finding is the same finding at another size', async () => {
  const { findingKey } = await fixesMod();
  const a = { check: 'twist', title: 'The "side" plank twists 0.395" between 8 and STEM' };
  const b = { check: 'twist', title: 'The "side" plank twists 0-0-3 between 8 and STEM' };
  const c = { check: 'twist', title: 'The "bottom" plank twists 0.395" between 8 and STEM' };
  assert.equal(findingKey(a), findingKey(b));
  assert.notEqual(findingKey(a), findingKey(c));
});

// ─── pins: the builder's own notes ────────────────────────────────────────

test('pins are saved with the project and go out in the Guide and the package', async () => {
  const { pinNotes, pinWhere } = await fixesMod();
  const p = withStock(skiff());
  p.pins.push({ id: 'pin1', at: { x: 41, y: 20, z: 15 }, part: 'panel-side-port', partName: 'Panel side',
                note: 'Check the chine here', created: '2026-12-03' });
  p.pins.push({ id: 'pin2', at: { x: 100, y: -20, z: 15 }, note: 'already sorted', done: true });
  const back = new Project(JSON.parse(JSON.stringify(p.toJSON())));
  assert.deepEqual(back.pins, p.pins, 'pins survive a save and load');

  assert.match(pinWhere(p, p.pins[0]), /station 2.*port.*Panel side/);
  const notes = pinNotes(p);
  assert.equal(notes.length, 1, 'a done note leaves the package');

  const { buildPackage } = await import('../js/packages.js');
  const pkg = buildPackage(p, OPTS);
  assert.match(pkg.warnings[0], /^YOUR NOTE 1 — Check the chine here \(.*station 2/);

  const { buildGuide } = await import('../js/guide.js');
  const step = buildGuide(p, { hasImage: true }).steps.find((s) => s.id === 'build');
  assert.equal(step.state, 'warn', 'an open note is something to deal with');
  assert.ok(step.items.some((i) => /Your note 1: Check the chine here/.test(i.label)));
});

// ─── the stem post ───────────────────────────────────────────────────────

/** The skiff with its stem raked: head at x = 170, z = 40; foot at x = 160, z = 0. */
function rakedSkiff() {
  const p = skiff();
  const prof = p.views.find((v) => v.type === 'profile');
  p.curves.find((c) => c.viewId === prof.id && c.name === 'Stem').points =
    Array.from({ length: 9 }, (_, i) => px(160 + 0.25 * i * 5, i * 5));
  return p;
}

test('the stem post stands on the strongback, its top cut to the stem\'s rake', () => {
  const p = rakedSkiff();
  const m = buildModel(p, OPTS);
  const post = m.sources.setup.post;
  assert.ok(post, 'no stem post in the setup table');
  const rake = (Math.atan(0.25) * 180) / Math.PI;
  assert.ok(Math.abs(post.rakeDeg - rake) < 0.5, `rake ${post.rakeDeg}, want ${rake}`);
  assert.ok(Math.abs(post.bevelDeg - post.rakeDeg) < 1e-9, 'the top is cut square to the stem');
  // Same arithmetic as the legs: H - z.
  assert.ok(Math.abs(post.aft - (m.setupHeight - post.za)) < 1e-9);
  assert.ok(Math.abs(post.fore - (m.setupHeight - post.zf)) < 1e-9);
  assert.ok(post.fore > post.aft, 'a forward-raked stem head: the post is longer forward');
  assert.ok(Math.abs(post.head.outer.z - 40) < 0.2, `the head is the top of the stem: ${post.head.outer.z}`);

  const part = m.parts.find((q) => q.kind === 'post');
  assert.ok(part, 'the Build tab does not stand the post up');
  assert.ok(part.target.filter((q) => q.z === m.setupHeight).length === 2, 'the post stands on the strongback');
  const ids = m.steps.map((s) => s.id);
  assert.ok(ids.indexOf('moulds') < ids.indexOf('post') && ids.indexOf('post') < ids.indexOf('backbone'));
  assert.match(part.notes[0], /forward of STN 8.*off square/);
  assert.equal(fitCheck(m).filter((f) => f.check === 'stem-post').length, 0,
    'the stem head should sit on the post it was worked from');
});

test('a plumb stem gets a post with a square top', () => {
  const post = buildModel(skiff(), OPTS).sources.setup.post;
  assert.ok(post && post.bevelDeg < 0.5, `bevel ${post && post.bevelDeg}`);
});

test('a stem post cut long or short is caught, by how much', () => {
  for (const off of [0.5, -0.5]) {
    const m = buildModel(rakedSkiff(), OPTS);
    const part = m.parts.find((q) => q.kind === 'post');
    // Cut the post `off` longer: its end comes down (towards the keel) by that.
    for (const q of part.end) q.z -= off;
    const f = fitCheck(m).find((x) => x.check === 'stem-post');
    assert.ok(f, `a post ${off} out went unreported`);
    assert.equal(f.level, 'error');
    assert.ok(Math.abs(f.size - Math.abs(off)) < 0.05, `size ${f.size}`);
    assert.match(f.title, off > 0 ? /too long/ : /short of its post/);
    assert.ok(f.parts.includes('stem-post'));
  }
});

test('no stem traced: no post, and nothing to check it against', () => {
  const m = buildModel(skiff({ stem: false }), OPTS);
  assert.equal(m.sources.setup.post, null);
  assert.ok(!m.parts.some((q) => q.kind === 'post'));
});

// ─── the outfit (phase 1) ─────────────────────────────────────────────────

import { buildOutfit, featureParams } from '../js/outfit.js';
import { plankedSections, collectParts } from '../js/cadexport.js';
import { stockList, boardFor, lengthPlan, piecesPerSection, BOARDS } from '../js/stock.js';
import { pointTriangle } from '../js/fitcheck.js';
import { fixesFor, trialCopy } from '../js/fixes.js';
import { hullWeight } from '../js/hydro.js';
import { buildFullBundle } from '../js/packages.js';

const ALL_ON = [{ type: 'gunwales' }, { type: 'breasthook' }, { type: 'quarterKnees' },
  { type: 'thwarts', params: { seats: [{ name: 'Centre thwart', x: 85, height: 9 }, { name: 'Stern seat', x: 30, height: 9 }] } }];
const outfitted = (features = ALL_ON) => { const p = skiff(); p.features = JSON.parse(JSON.stringify(features)); return p; };

test('stock: the smallest common board, kerf counted, and scarfs past 16 feet', () => {
  const b = (n) => BOARDS.find((q) => q.name === n);
  assert.equal(boardFor(0.75, 1.5).board.name, '1×2');
  assert.equal(boardFor(0.75, 7.25).board.name, '1×8');
  assert.equal(piecesPerSection(b('1×4'), 0.75, 1.5), 2, 'two 1½" rips from a 1×4, with the kerf');
  assert.equal(piecesPerSection(b('1×4'), 0.75, 1.75), 1, 'not two 1¾" rips: the kerf eats it');
  assert.equal(lengthPlan(90, 0.75).stock, 96);
  assert.equal(lengthPlan(40, 0.75).perLength, 2, 'two 40" pieces from one 8-footer');
  const long = lengthPlan(250, 0.375);
  assert.equal(long.segments, 2);
  assert.equal(long.scarf, 3, '8:1 on a 3/8" strip');
  const sl = stockList([{ name: 'a', t: 0.75, w: 1.5, length: 80, qty: 3 }, { name: 'b', t: 0.75, w: 1.5, length: 80, qty: 1 }]);
  assert.equal(sl.buy.length, 1);
  assert.equal(sl.buy[0].board.name, '1×2');
  assert.ok(sl.notes.some((n) => /pressure-treated/.test(n)) && sl.notes.some((n) => /red oak/.test(n)));
});

test('point to triangle: inside, past an edge, past a corner', () => {
  const a = { x: 0, y: 0, z: 0 }, b = { x: 10, y: 0, z: 0 }, c = { x: 0, y: 10, z: 0 };
  assert.equal(pointTriangle({ x: 2, y: 2, z: 3 }, a, b, c), 3);
  assert.ok(Math.abs(pointTriangle({ x: 5, y: -4, z: 0 }, a, b, c) - 4) < 1e-12);
  assert.ok(Math.abs(pointTriangle({ x: -3, y: -4, z: 0 }, a, b, c) - 5) < 1e-12);
});

test('the outfit is built on the hull, after the turn, and fits the planks', () => {
  const p = outfitted();
  const m = buildModel(p, OPTS);
  const ids = m.steps.map((s) => s.id);
  for (const s of ['knees', 'gunwales', 'risers', 'thwarts']) {
    assert.ok(ids.indexOf(s) > ids.indexOf('turn'), `${s} goes in before the hull is turned over`);
  }
  const placed = new Set(m.steps.flatMap((s) => s.parts));
  for (const q of m.parts.filter((r) => r.outfit)) assert.ok(placed.has(q.id), `${q.id} is never put in`);
  const fs = fitCheck(m);
  assert.deepEqual(fs.filter((f) => f.check === 'outfit-fit').map((f) => f.title), [],
    'on a clean hull the outfit sits on the planking');
  assert.deepEqual(errors(fs).map((f) => f.title), []);

  // The thwart: its top 9" above the inside of the keel, and exactly as long
  // as the hull is wide under it.
  const t = m.parts.find((q) => q.id === 'outfit-thwart-0');
  const hq = m.sources.outfit.hq;
  assert.ok(Math.abs(t.target[0].z - (hq.keelAt(85) + 9)) < 1e-9);
  const bottomZ = t.target[0].z - t.thickness;
  assert.ok(Math.abs(t.flat[1].u - hq.breadthAt(85 - 7.25 / 2, bottomZ)) < 1e-9);
});

test('the outfit\'s plywood goes on the cut sheets; its lumber on the stock list', () => {
  const { parts, outfit } = collectParts(outfitted(), { ...OPTS, plankThickness: 0.25 });
  const bh = parts.find((q) => q.id === 'outfit-breasthook');
  assert.ok(bh, 'the breasthook is not a cut part');
  assert.equal(bh.qty, 3, 'three layers of 1/4" make 3/4"');
  assert.equal(parts.find((q) => q.id === 'outfit-quarter-knee').qty, 6, 'two knees, three layers each');
  const names = outfit.stock.map((s) => s.name);
  for (const n of ['Inwale strip', 'Outwale strip', 'Centre thwart', 'Stern seat', 'Riser']) assert.ok(names.includes(n), n);
  const inw = outfit.stock.find((s) => s.name === 'Inwale strip');
  assert.equal(inw.qty, 4, 'two strips a side');
  assert.equal(inw.t, 0.375);
});

test('an outfit placed on the wrong surface is caught against the planks', () => {
  // The likely bug: features worked out on the hull LINES while the planks
  // sit on the mould line, a plank thickness inside them.
  const p = outfitted([{ type: 'thwarts', params: { seats: [{ name: 'Centre thwart', x: 85, height: 9 }] } }]);
  const t = 0.375;
  const m = buildModel(p, { ...OPTS, plankThickness: t });
  assert.equal(fitCheck(m).filter((f) => f.check === 'outfit-fit').length, 0, 'right surface: nothing');
  const wrong = buildOutfit(p, plankedSections(p, { ...OPTS, plankThickness: 0 }), { ...OPTS, plankThickness: t });
  m.parts = m.parts.filter((q) => !q.outfit).concat(wrong.model);
  const f = fitCheck(m).filter((x) => x.check === 'outfit-fit');
  assert.ok(f.length, 'a thwart and risers a plank thickness out went unreported');
  assert.ok(f.every((x) => x.size > t * 0.5 && x.size < t * 1.5), f.map((x) => x.size).join(', '));
});

test('a seat above the sheer is an error; one too close is a warning', () => {
  const high = buildModel(outfitted([{ type: 'thwarts', params: { seats: [{ name: 'Perch', x: 85, height: 40 }] } }]), OPTS);
  const f = fitCheck(high).find((x) => /Perch is above the sheer/.test(x.title));
  assert.ok(f && f.level === 'error');
});

test('a strip bent too tight is named, and laminating thinner clears it', () => {
  const p = outfitted([{ type: 'gunwales', params: { inwaleW: 3, layers: 1, outwale: false } }]);
  const m = buildModel(p, OPTS);
  const f = fitCheck(m).find((x) => x.check === 'bend');
  assert.ok(f, 'a 3" inwale in one piece bends round the bow without complaint');
  const fix = fixesFor(f, p).find((x) => x.id === 'laminate');
  assert.ok(fix, 'no laminate fix offered');
  const q = trialCopy(p);
  fix.apply(q);
  assert.equal(featureParams(q, 'gunwales').layers, f.data.value);
  assert.ok(!fitCheck(buildModel(q, OPTS)).some((x) => x.check === 'bend'), 'still too tight after laminating');
});

test('features are saved with the project and weigh something', () => {
  const p = outfitted();
  const back = new Project(JSON.parse(JSON.stringify(p.toJSON())));
  assert.deepEqual(back.features.map((x) => x.type), p.features.map((x) => x.type));
  assert.deepEqual(back.features[3].params.seats, p.features[3].params.seats);
  const again = new Project(JSON.parse(JSON.stringify(back.toJSON())));
  assert.deepEqual(again.features, back.features, 'a second save changes the features');
  const bare = hullWeight(skiff(), OPTS), full = hullWeight(p, OPTS);
  assert.ok(full.outfitLb > 3 && full.bare > bare.bare, `outfit ${full.outfitLb} lb`);
});

test('the lumber stock list is in the package when there is an outfit, and says why when not', () => {
  const on = buildFullBundle(outfitted(), {});
  assert.ok(on.names.includes('tables/stock-list.csv'));
  const csv = on.files.find((f) => f.name === 'tables/stock-list.csv').text;
  assert.match(csv, /1×8/);
  const off = buildFullBundle(skiff(), {}).files.find((f) => f.name === 'README.txt').text.replace(/\s+/g, ' ');
  assert.match(off, /Lumber stock list.*NOT INCLUDED — this one has to come from the Outfit tab/);
});

test('the outfit reaches the nest and the PDF, not just the Outfit tab', async () => {
  const { buildBookPdf } = await import('../js/packages.js');
  const pdf = buildBookPdf(outfitted(), { ...OPTS, plankThickness: 0.25 });
  const nested = pdf.pkg.nest.sheets.flatMap((s) => s.placed).map((q) => JSON.stringify(q).match(/outfit-[a-z-]+/)?.[0]).filter(Boolean);
  assert.ok(nested.includes('outfit-breasthook'), 'the breasthook is not on a sheet');
  assert.equal(nested.filter((n) => n === 'outfit-quarter-knee').length, 6, 'six knee layers on the sheets');
  const blocks = pdf.manifest.map((b) => b.key);
  assert.ok(blocks.includes('lumber'));
  assert.ok(pdf.manifest.find((b) => b.key === 'lumber').pages.length >= 1);
});

// ─── frames: moulds left in (phase 2) ─────────────────────────────────────

import { mouldFrames, joggle, offsetInward, girthOf } from '../js/frames.js';

const LAPPED = { ...OPTS, plankThickness: 0.25, sideStrakes: 3, lap: 0.75 };
const framed = (extra = [], params = {}) => {
  const p = skiff();
  p.features = [{ type: 'frames', params }, ...extra];
  return p;
};

test('joggle: each plank leans in one thickness, and steps back out at the lap', () => {
  // A straight vertical side, girth 0..30, three planks 10" wide with 1" laps on their upper edges.
  const pts = [{ y: 10, z: 0 }, { y: 10, z: 30 }];
  const at = (g) => ({ y: 10, z: g });
  const planks = [{ lo: at(0), hi: at(11) }, { lo: at(10), hi: at(21) }, { lo: at(20), hi: at(30) }];
  const j = joggle(pts, planks, 0.25);
  assert.equal(j.steps.length, 2, 'one step per lap');
  assert.deepEqual(j.steps.map((s) => s.s), [11, 21], 'at the top of each lap, where the inner plank ends');
  // One plank thickness - except under the sheer strake, which stays on the
  // line so the sheer does not move: there it is deeper by the lap's share.
  assert.ok(Math.abs(j.steps[0].from - j.steps[0].to - 0.25) < 1e-9, `${j.steps[0].from - j.steps[0].to}`);
  assert.ok(Math.abs(j.steps[1].from - j.steps[1].to - 0.25 * (1 + 1 / 10)) < 1e-9, `${j.steps[1].from - j.steps[1].to}`);
  // The joggle is cut INTO the mould: every edge point is on or inside the line (y <= 10).
  assert.ok(j.edge.every((q) => q.y <= 10 + 1e-9));
  assert.ok(Math.abs(j.edge.at(-1).y - 10) < 1e-9, 'the sheer strake lies on the line: the sheer stays put');
});

test('offset inward: a ring of constant width, mitred at a chine', () => {
  const pts = [{ y: 0, z: 0 }, { y: 20, z: 0 }, { y: 24, z: 20 }];
  const r = offsetInward(pts, 2);
  assert.ok(Math.abs(r[0].z - 2) < 1e-9);
  // The mitre point is 2" from both sides of the chine.
  const m = r[1];
  const toSide = Math.abs((pts[2].y - pts[1].y) * (pts[1].z - m.z) - (pts[1].y - m.y) * (pts[2].z - pts[1].z)) / Math.hypot(4, 20);
  assert.ok(Math.abs(m.z - 2) < 1e-9 && Math.abs(toSide - 2) < 1e-9);
});

test('moulds left in: joggles at every lap, cut-out line marked, and it all fits the planks', () => {
  const p = framed([{ type: 'gunwales' }, { type: 'thwarts', params: { seats: [{ name: 'Centre thwart', x: 85, height: 9 }] } }]);
  const m = buildModel(p, LAPPED);
  const fs = fitCheck(m).filter((f) => f.check === 'frames');
  assert.deepEqual(fs.map((f) => f.title), [], 'a clean lapped skiff');
  const fr = m.sources.frames.frames.get('4');
  assert.equal(fr.joggle.steps.length, 3, 'four planks, three laps');
  // One plank thickness, give or take the lap's share where neighbouring planks
  // are different widths and lean at different angles (the lap bevel takes it).
  for (const s of fr.joggle.steps) assert.ok(Math.abs(s.from - s.to - 0.25) < 0.25 * 0.75 / 5, `step ${s.from - s.to}`);
  assert.deepEqual(fr.notches.map((q) => q.name), ['Inwale', 'Riser']);

  // The mould as cut carries the joggles in its outline and the lines on it.
  const { parts } = collectParts(p, LAPPED);
  const mould = parts.find((q) => q.id === 'mold-4');
  assert.ok(mould.leftIn && mould.marks.some((k) => k.label === 'CUT OUT AFTER PLANKING'));
  assert.ok(mould.marks.some((k) => /notch: riser/.test(k.label || '')));
  assert.ok(mould.outline.length > fr.smooth.length + 3, 'no joggles in the cut outline');

  // Built: they stay in through the turn, then come out to the line.
  const ids = m.steps.map((s) => s.id);
  assert.ok(ids.indexOf('frames') === ids.indexOf('turn') + 1 && ids.indexOf('gunwales') > ids.indexOf('frames'));
  assert.ok(m.parts.find((q) => q.id === 'mold-4').leftIn);
});

test('a joggle off the lap is caught - joggles cut for a different lap', () => {
  const p = framed();
  const m = buildModel(p, LAPPED);
  const wrong = collectParts(p, { ...LAPPED, lap: 1.5 }).frames;
  m.sources.frames = wrong;
  const f = fitCheck(m).filter((x) => x.check === 'frames');
  assert.ok(f.length, 'joggles 3/4" off the laps went unreported');
  assert.ok(f.every((x) => Math.abs(x.size - 0.75) < 0.1), f.map((x) => x.size).join(', '));
});

test('a cut-out line too close to the planking, or outside the mould, is caught', () => {
  const p = framed();
  const near = buildModel(p, LAPPED);
  const fr = near.sources.frames.frames.get('4');
  const out = (k) => fr.cut.forEach((q) => { if (q.y > 1e-6 && q.z < fr.topV - 1e-6) q.y += k; });
  out(1.5);
  assert.ok(fitCheck(near).some((x) => x.check === 'frames' && /wide once cut out/.test(x.title)));
  out(3);
  assert.ok(fitCheck(near).some((x) => x.check === 'frames' && x.level === 'error' && /outside the mould/.test(x.title)));
});

test('modes: a mould left solid, and one solid below a seat', () => {
  const p = framed([], { moulds: { 3: { mode: 'solid' }, 5: { mode: 'below', height: 10 } } });
  const { frames } = collectParts(p, LAPPED);
  assert.equal(frames.frames.get('3').cut.length, 0);
  const below = frames.frames.get('5');
  assert.ok(Math.abs(below.cut[0].z - (below.keelV + 10)) < 1e-9 && below.cut[0].y === 0, 'cut starts 10" up, on the centreline');
  assert.ok(frames.frames.get('5').area > frames.frames.get('4').area, 'a bulkhead below weighs more than a ring');
});

test('no plank thickness: moulds left in are flagged, not quietly cut a plank too big', () => {
  const f = fitCheck(buildModel(framed(), { ...LAPPED, plankThickness: 0 })).find((x) => x.check === 'frames');
  assert.ok(f && /plank thickness/.test(f.title));
});

test('frames weigh something, and only when they stay in', () => {
  const bare = hullWeight(skiff(), LAPPED), withFrames = hullWeight(framed(), LAPPED);
  assert.ok(withFrames.framesLb > 2 && withFrames.bare > bare.bare + 2, `frames ${withFrames.framesLb} lb`);
  assert.equal(bare.framesLb, 0);
});

test('a plank run out to nothing at a station gets no joggle, not one as deep as the frame', () => {
  // At the bow the bottom plank can come down to a sliver between the keel and
  // the chine. Found on the Pooduck: a 0.12" wide plank leant one thickness
  // across its width cut a 1.9" joggle.
  const pts = [{ y: 0, z: 0 }, { y: 0.1, z: 0.1 }, { y: 10, z: 20 }];
  const g = (s) => { const q = { y: 0.1 + (9.9 * (s - 0.1414)) / 22.36, z: 0.1 + (19.9 * (s - 0.1414)) / 22.36 }; return q; };
  const planks = [{ lo: { y: 0, z: 0 }, hi: g(0.9) }, { lo: { y: 0.1, z: 0.1 }, hi: g(11) }, { lo: g(10.25), hi: { y: 10, z: 20 } }];
  const j = joggle(pts, planks, 0.25);
  assert.ok(j.maxDepth < 0.25 * 2, `deepest joggle ${j.maxDepth.toFixed(3)}"`);
  // It lies flat under the plank above, one thickness in, and still gets the step its lap needs.
  assert.ok(j.planks[0].runOut && !j.planks[1].runOut);
  assert.equal(j.steps.length, 2);
  assert.ok(Math.abs(j.steps[0].from - 0.25) < 1e-9 && Math.abs(j.steps[0].s - 0.9) < 0.01);
});

test('a new project assumes 1/2" planking; a saved project keeps what it says', () => {
  assert.equal(new Project().output.plankThickness, 0.5);
  assert.equal(new Project({ output: { plankThickness: 0 } }).output.plankThickness, 0,
    'a project whose lines are the mould line stays that way');
  // With 0 set, the nominal planks drawn outside the lines are 1/2" too.
  const m = buildModel(skiff(), { ...OPTS, plankThickness: 0 });
  assert.equal(m.plankShown, 0.5);
});

// ─── floors and floorboards ──────────────────────────────────────────────

const floored = (extra = [], params = {}) => {
  const p = skiff();
  p.features = [...extra, { type: 'floors', params }, { type: 'floorboards' }];
  return p;
};

test('floors: one level top, deeper amidships, left out where the keel rises', () => {
  const m = buildModel(floored(), LAPPED);
  const fl = m.sources.outfit.floors;
  assert.ok(fl.floors.length >= 3, `${fl.floors.length} floors`);
  for (const f of fl.floors) {
    assert.ok(Math.abs(Math.max(...f.full.map((q) => q.v)) - fl.zTop) < 1e-6, `floor ${f.station} top`);
    assert.ok(f.depth >= fl.p.min);
  }
  assert.ok(Math.max(...fl.floors.map((f) => f.depth)) > Math.min(...fl.floors.map((f) => f.depth)) + 0.5);
  for (const q of fl.skipped) assert.ok(q.narrow || q.depth < fl.p.min);
  // A floor switched off at one station is not built there.
  const off = buildModel(floored([], { stations: { [fl.floors[0].station]: false } }), LAPPED);
  assert.ok(!off.parts.some((q) => q.id === `outfit-floor-${fl.floors[0].station}`));
});

test('floors and floorboards fit, and are built after the frames and the thwarts', () => {
  const m = buildModel(floored(), LAPPED);
  const bad = fitCheck(m).filter((f) => /outfit-fit|floorboards/.test(f.check));
  assert.deepEqual(bad.map((f) => f.title), []);
  assert.ok(m.parts.filter((q) => q.feature === 'floors').every((q) => q.contacts.length >= 2));
  const ids = m.steps.map((s) => s.id);
  assert.ok(ids.indexOf('floors') > ids.indexOf('plank-bottom'));
  assert.equal(ids[ids.length - 1], 'floorboards');
  const slats = m.parts.filter((q) => q.slat && q.side === 'port');
  assert.ok(slats.length >= 1);
  for (const s of slats) assert.ok(s.slat.yIn > 0 && s.slat.x1 > s.slat.x0 + 12);
  const stock = m.sources.outfit.stock.map((q) => q.name);
  assert.ok(stock.includes('Floorboard slat 1'));
  assert.ok(m.sources.outfit.sheet.some((q) => /^outfit-floor-/.test(q.id)));
});

test('a floor placed off the planking, or a raised floorboard, is caught', () => {
  const m = buildModel(floored(), LAPPED);
  const f = m.parts.find((q) => q.feature === 'floors');
  f.contacts = f.contacts.map((c) => ({ ...c, y: c.y - 0.5, z: c.z + 0.5 }));
  const s = m.parts.find((q) => q.slat && q.side === 'port');
  s.slat = { ...s.slat, z: s.slat.z + 0.3 };
  const found = fitCheck(m);
  assert.ok(found.some((x) => x.check === 'outfit-fit' && x.parts.includes(f.id)), 'floor off the planks');
  assert.ok(found.some((x) => x.check === 'floorboards' && /floats/.test(x.title)), 'raised slat');
});

test('a frame left in is the floor at its station, at the floors\' height', () => {
  const m = buildModel(floored([{ type: 'frames' }]), LAPPED);
  const fl = m.sources.outfit.floors;
  assert.ok(!m.parts.some((q) => /^outfit-floor-/.test(q.id)), 'no separate floors where frames are');
  for (const f of fl.floors) assert.ok(Math.abs(m.sources.frames.frames.get(String(f.station)).floorTop - fl.zTop) < 1e-6);
  assert.deepEqual(fitCheck(m).filter((x) => /floorboards|frame/.test(x.check) && x.level !== 'note').map((x) => x.title), []);
});

test('floors and floorboards weigh something', () => {
  const bare = hullWeight(skiff(), LAPPED), withFloors = hullWeight(floored(), LAPPED);
  assert.ok(withFloors.bare > bare.bare + 1, `${bare.bare} → ${withFloors.bare}`);
});

test('with frames in, the floors rise until each frame\'s ring opens a floorboard wide', () => {
  // A ring frame is the floor at its station; where the bottom is flat, its
  // ring stands above a floor level set from the hog alone.
  const plain = buildModel(floored(), LAPPED).sources.outfit.floors;
  const m = buildModel(floored([{ type: 'frames' }]), LAPPED);
  const fl = m.sources.outfit.floors;
  assert.ok(fl.zTop >= plain.zTop - 1e-9);
  const need = 0.25 + 3.5;
  for (const f of plain.floors) {
    const F = m.sources.frames.frames.get(String(f.station));
    assert.ok(F.ringAtFloor >= need - 1e-6, `frame ${f.station} opens ${F.ringAtFloor.toFixed(2)}`);
  }
  if (fl.zTop > plain.zTop + 1e-6) assert.ok(fl.findings.some((x) => /raised/.test(x.title)));
  // An outer slat that would not fit full width is ripped down, not dropped.
  const ripped = m.sources.outfit.stock.filter((q) => /slat/.test(q.name) && q.w < 3.5);
  for (const q of ripped) assert.ok(q.w >= 1.75 && /ripped/.test(q.note));
});

// ─── phase 4: weights and centres; phase 3: trim, heel, swamped, capsized ──

import { planeArea, railVolume, boatMass, partMass } from '../js/mass.js';
import { prepareHull, floatTrimmed, heelCurve, heelUnder, swamped, capsized } from '../js/stability.js';
import { hydroReport, sectionBelow } from '../js/hydro.js';

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('mass: a flat plate and a swept stick, any way up', () => {
  // A 10 x 4 plate standing in the x = 5 plane, tilted: area and centre.
  const plate = planeArea([{ x: 5, y: 0, z: 0 }, { x: 5, y: 10, z: 0 }, { x: 5, y: 10, z: 4 }, { x: 5, y: 0, z: 4 }]);
  close(plate.area, 40, 1e-9, 'area'); close(plate.c.y, 5, 1e-9, 'cy'); close(plate.c.z, 2, 1e-9, 'cz');
  // An L-shape: the re-entrant corner has to subtract, not add.
  const ell = planeArea([{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }, { x: 4, y: 1, z: 0 }, { x: 1, y: 1, z: 0 },
                         { x: 1, y: 3, z: 0 }, { x: 0, y: 3, z: 0 }]);
  close(ell.area, 6, 1e-9, 'L area');
  // A 1 x 2 stick 30 long along a diagonal.
  const r = (t) => { const x = t * 0.6, y = t * 0.8; return [{ x, y, z: 0 }, { x, y, z: 2 }, { x: x - 0.8, y: y + 0.6, z: 2 }, { x: x - 0.8, y: y + 0.6, z: 0 }]; };
  const st = railVolume([r(0), r(15), r(30)]);
  close(st.volume, 60, 1e-6, 'stick volume'); close(st.c.z, 1, 1e-9, 'stick cz');
  // Jigs are not boat.
  assert.equal(partMass({ kind: 'strongback', box: {} }), null);
  assert.equal(partMass({ kind: 'mold', target: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 1 }], thickness: 1 }), null);
});

test('mass: the boat\'s weight agrees with the cut parts, and its centre is inside it, on the centreline', () => {
  const p = floored([{ type: 'frames' }]);
  p.features.push({ type: 'gunwales' }, { type: 'thwarts' });
  const m = buildModel(p, LAPPED);
  const mass = boatMass(m);
  const b = m.bounds;
  assert.ok(mass.cg.x > b.x0 && mass.cg.x < b.x1 && mass.cg.z > b.z0 && mass.cg.z < b.z1);
  close(mass.cg.y, 0, 1e-6, 'on the centreline');
  for (const k of ['planking', 'backbone', 'frames', 'floors', 'sheer', 'seats']) assert.ok(mass.groups.some((g) => g.key === k), k);
  // The planks' area on the hull equals their flat area: a developed plank is not stretched.
  const flat = m.parts.filter((q) => q.kind === 'panel').reduce((s, q) => s + Math.abs(q.loop.map((i) => q.flat[i]).reduce((a, u, i, P) => {
    const v = P[(i + 1) % P.length]; return a + u.u * v.v - v.u * u.v; }, 0)) / 2, 0);
  const onHull = m.parts.filter((q) => q.kind === 'panel').reduce((s, q) => s + (partMass(q).volume / q.thickness), 0);
  close(onHull / flat, 1, 0.02, 'panel area on the hull against flat');
  close(mass.total, mass.bare * 1.15, 1e-9, 'allowance');
});

// A rectangular barge 120 long, 48 wide, 20 deep: everything has a closed form.
const BOX = () => {
  const sections = [];
  for (let x = 0; x <= 120; x += 10) sections.push({ x, end: null, points: [{ x, y: 0, z: 0 }, { x, y: 24, z: 0 }, { x, y: 24, z: 20 }] });
  return prepareHull(sections);
};
const W6 = (120 * 48 * 6 / 1728) * 62.4;                     // 6" draft in fresh water

test('stability: a box floats, trims and heels as the textbook says', () => {
  const hull = BOX();
  const level = floatTrimmed(hull, W6, { x: 60, z: 10 });
  close(level.draft, 6, 1e-6, 'draft'); close(level.trim, 0, 1e-6, 'level'); close(level.freeboard, 14, 1e-6, 'freeboard');
  // Weight 10" forward of the middle: bow down until the buoyancy is under it.
  // For a box, slope = 12 T e / L^2 = 0.05 with T the draft at the weight.
  const fwd = floatTrimmed(hull, W6, { x: 70, z: 10 });
  close(fwd.lcb, 70, 1e-3, 'lcb under the weight'); close(fwd.slope, 0.05, 1e-4, 'slope'); assert.ok(fwd.trim > 0);
  // GM = KB + BM - KG = 3 + 48^2/(12*6) - 10 = 25; wall-sided GZ until the bilge lifts at 14 deg.
  const hc = heelCurve(hull, W6, { x: 60, z: 10 }, level, { step: 5, max: 90 });
  close(hc.gm, 25, 0.05, 'GM');
  const wall = (d) => { const p = (d * Math.PI) / 180; return Math.sin(p) * (25 + 16 * Math.tan(p) ** 2); };
  close(hc.at(10).gz, wall(10), 0.01, 'GZ at 10 deg');
  // The water reaches the low gunwale where the deck edge meets it - past the wall-sided 30.3 deg, since the bilge is out.
  assert.ok(hc.downflood > 30 && hc.downflood < 40, `downflood ${hc.downflood}`);
  const at = hc.at(hc.downflood);
  close(-24 * Math.sin(hc.downflood * Math.PI / 180) + 20 * Math.cos(hc.downflood * Math.PI / 180), at.T, 0.05, 'gunwale at the water');
  // A weight moved out: GZ balances its arm.
  const d = heelUnder(hc, W6, 200, 24);
  close(hc.at(d).gz, (200 * 24 / W6) * Math.cos(d * Math.PI / 180), 0.01, 'balanced');
  assert.equal(heelUnder(hc, W6, 2000, 24), null, 'too much to hold up');
});

test('swamped and capsized: a box with a tank in one end', () => {
  const hull = BOX();
  const slices = [];
  for (let x = 0.5; x < 30; x += 1) {
    const zs = [], cum = [];
    for (let z = 0; z <= 10 + 1e-9; z += 0.25) { zs.push(z); cum.push(48 * z); }
    slices.push({ x, dx: 1, zs, cum });
  }
  const tank = { top: 10, volume: 30 * 48 * 10, slices };
  // 500 lb over the tank's middle: it sinks into the tank until the tank's
  // submerged air weighs 500 lb of water.
  const sw = swamped(hull, [tank], [], 500, { x: 15, z: 5 });
  close(sw.T, (500 * 1728) / 62.4 / (30 * 48), 1e-6, 'swamped waterline'); close(sw.trim, 0, 1e-6, 'level');
  // The same weight amidships: the tank is all at one end, so it trims down at the other.
  const off = swamped(hull, [tank], [], 500, { x: 60, z: 5 });
  assert.ok(off.trim > 0, 'down by the bow');
  // More than the tank can hold.
  const sink = swamped(hull, [tank], [], 1000, { x: 15, z: 5 });
  assert.ok(sink.sinks); close(sink.short, 1000 - (tank.volume / 1728) * 62.4, 1e-6, 'short by');
  const cap = capsized([tank], [{ volume: 1728, x: 0, z: 0 }], 500);
  close(cap.lift, (tank.volume / 1728) * 62.4 + 62.4, 1e-9, 'air and wood'); assert.ok(cap.floats);
});

const tanked = (extra = [], params) => {
  const p = floored(extra);
  p.features.push({ type: 'thwarts' }, { type: 'buoyancy', ...(params ? { params } : {}) });
  return p;
};

test('tanks: volume from the slices agrees with the section areas, and the parts fit', () => {
  const m = buildModel(tanked(), LAPPED);
  const tanks = m.sources.outfit.tanks;
  assert.equal(tanks.length, 2);
  // A second path to each volume: hydro's polygon areas of the mould-line
  // sections below the top, integrated along x between the tank's ends.
  const secs = m.sources.planked.filter((s) => s.points.length >= 2 && s.station !== 'TRANSOM' && s.station !== 'STEM');
  for (const t of tanks) {
    const rows = secs.filter((s) => s.x >= t.x0 - 1e-6 && s.x <= t.x1 + 1e-6)
      .map((s) => ({ x: s.x, A: 2 * sectionBelow(s.points.map((q) => ({ y: q.y, z: q.z })), t.top).area }));
    let V = 0;
    for (let i = 0; i + 1 < rows.length; i++) V += ((rows[i].A + rows[i + 1].A) / 2) * (rows[i + 1].x - rows[i].x);
    const lo = rows[0].x, hi = rows[rows.length - 1].x;
    // The slices reach the ends of the boat; compare over the stations both cover.
    let S = 0;
    for (const sl of t.slices) if (sl.x >= lo && sl.x <= hi) S += sl.cum[sl.cum.length - 1] * sl.dx;
    close(S / V, 1, 0.03, `${t.name} volume`);
  }
  const bad = fitCheck(m).filter((f) => /outfit-fit|floorboards|buoyancy/.test(f.check) && f.level !== 'note');
  assert.deepEqual(bad.map((f) => f.title), []);
  assert.ok(m.parts.some((q) => /^outfit-bulkhead-/.test(q.id)) && m.parts.some((q) => /^outfit-tanktop-/.test(q.id)));
  assert.ok(m.steps.some((s) => s.id === 'tanks'));
  // The floorboards stop at the bulkheads and rest on their ledgers.
  for (const s of m.parts.filter((q) => q.slat)) {
    for (const t of tanks) assert.ok(s.slat.x1 <= t.x || s.slat.x0 >= t.x, `${s.name} passes the ${t.name}`);
  }
});

test('tanks: a tank top or bulkhead off the planking is caught', () => {
  const m = buildModel(tanked(), LAPPED);
  const top = m.parts.find((q) => /^outfit-tanktop-/.test(q.id));
  top.contacts = top.contacts.map((c) => ({ ...c, z: c.z + 0.5, y: c.y - 0.5 }));
  assert.ok(fitCheck(m).some((f) => f.check === 'outfit-fit' && f.parts.includes(top.id)));
});

test('tanks: a mould left in at the bulkhead station is the bulkhead', () => {
  const m = buildModel(tanked([{ type: 'frames' }]), LAPPED);
  for (const t of m.sources.outfit.tanks) {
    assert.ok(t.bulkhead.frame);
    assert.equal(m.sources.frames.frames.get(String(t.station)).mode, 'below');
  }
  assert.ok(!m.parts.some((q) => /^outfit-bulkhead-/.test(q.id)));
  const bad = fitCheck(m).filter((f) => /outfit-fit|floorboards|frame/.test(f.check) && f.level !== 'note');
  assert.deepEqual(bad.map((f) => f.title), []);
});

test('the Float report: trimmed under its weight, heeled, and better off swamped with tanks', () => {
  const S = { ...LAPPED };
  const bare = hydroReport(floored([{ type: 'thwarts' }]), S, { crew: 150 });
  const tk = hydroReport(tanked(), S, { crew: 150 });
  for (const r of [bare, tk]) {
    close(r.trimLoaded.lcb, r.all.x, 0.05, 'buoyancy under the weight');
    assert.ok(r.heel.gm > 0 && r.heel.curve.length > 5);
    assert.ok(r.crewAt.on && r.crewAt.z > r.keel);
    assert.ok(r.capsized.lift > 0);
  }
  assert.equal(bare.tanks.length, 0);
  assert.ok(tk.tanks.length === 2 && tk.tanks.every((t) => t.volume > 0));
  const lift = (r) => (r.swamped.sinks ? r.swamped.lift - (r.hull + r.crew) : r.swamped.freeboard);
  assert.ok(tk.swamped.lift > bare.swamped.lift, 'tanks add lift');
  assert.ok(tk.capsized.spare > bare.capsized.spare);
  assert.ok(Number.isFinite(lift(tk)));
});

test('tanks: with one floor between the bulkheads, the floorboards rest on it and on the bulkhead ledgers', () => {
  // Found on the Pooduck: bulkheads at 1 and 3 left only the floor at 2, and
  // the floorboards were dropped for want of a second floor.
  for (const extra of [[], [{ type: 'frames' }]]) {
    const p = tanked(extra, { foam: false, thickness: 0.5, tanks: [
      { name: 'Stern tank', end: 'aft', station: '2', height: 9 }, { name: 'Bow tank', end: 'fore', station: '4', height: 9 }] });
    p.features.find((f) => f.type === 'floors').params = { stations: { 1: false, 5: false } };
    const m = buildModel(p, LAPPED);
    assert.equal(m.sources.outfit.floors.floors.filter((f) => f.x > 40 && f.x < 80).length, 1);
    const slats = m.parts.filter((q) => q.slat && q.side === 'port');
    assert.ok(slats.length >= 1, `slats with ${extra.length ? 'frames' : 'no frames'}`);
    for (const s of slats) { assert.ok(s.slat.x0 > 40 && s.slat.x1 < 80); }
    assert.ok(m.parts.some((q) => /^outfit-ledger-/.test(q.id)));
    const bad = fitCheck(m).filter((f) => f.check === 'floorboards');
    assert.deepEqual(bad.map((f) => f.title), []);
  }
});

import { waterlineContour } from '../js/hydro.js';
import { placeTanks, applyPlacement, AFT_ROOM, FORE_ROOM } from '../js/tankplace.js';

test('waterline: on a box the contour is the side, and the report carries one per case', () => {
  const sections = [];
  for (let x = 0; x <= 120; x += 10) sections.push({ x, end: null, points: [{ x, y: 0, z: 0 }, { x, y: 24, z: 0 }, { x, y: 24, z: 20 }] });
  const c = waterlineContour(sections, 6, 0, 60);
  assert.equal(c.length, 13);
  for (const q of c) { close(q.y, 24, 1e-9, 'side'); close(q.z, 6, 1e-9, 'level'); }
  // Trimmed by the bow: the plane rises aft and falls forward.
  const t = waterlineContour(sections, 6, -0.05, 60);
  close(t[0].z, 9, 1e-9, 'aft'); close(t[t.length - 1].z, 3, 1e-9, 'fore');
  // Over the sheer at one end: that section's top is where the water reaches.
  assert.equal(waterlineContour(sections, 25, 0, 60).every((q) => q.z === 20), true);
  const r = hydroReport(tanked(), { ...LAPPED }, { crew: 150 });
  for (const k of ['light', 'loaded']) {
    const w = r.waterlines[k];
    assert.ok(w && w.contour.length >= 3, k);
    for (const q of w.contour) close(q.z, w.T + w.slope * (q.x - w.xref), 1e-6, `${k} on its plane`);
  }
});

test('tank placement: every trial leaves the crew their room, and the pick is the smallest that passes', async () => {
  const p = tanked();
  const S = { ...LAPPED };
  const res = await placeTanks(p, S, { crew: 150 });
  assert.ok(res.ready, res.why);
  assert.ok(res.trials.length >= 1);
  const x = (n) => p.stations.find((s) => String(s.name) === String(n)).x * (p.output.scale || 1);
  for (const t of res.trials) {
    t.stations.forEach((n, k) => {
      if (res.tanks[k].end === 'fore') assert.ok(x(n) >= res.seat + FORE_ROOM - 1e-9, `bow at ${n}`);
      else assert.ok(x(n) <= res.seat - AFT_ROOM + 1e-9, `stern at ${n}`);
    });
  }
  assert.equal(res.trials.filter((t) => t.current).length <= 1, true);
  if (res.ok) {
    for (const t of res.trials.filter((q) => q.ok)) assert.ok(t.volume >= res.best.volume * 0.99);
  }
  // Applied, a fresh report floats it where the trial said.
  applyPlacement(p, res);
  const r = hydroReport(p, S, { crew: 150 });
  assert.deepEqual(r.tanks.map((t) => String(t.station)), res.best.stations.map(String));
  if (!res.best.sinks) close(r.swamped.freeboard, res.best.freeboard, 1e-6, 'same freeboard');
});

test('tank heights: every height fits under the sheer, and the quick float agrees with the full one', async () => {
  const p = tanked();
  const S = { ...LAPPED };
  const res = await placeTanks(p, S, { crew: 150 });
  assert.ok(res.ready, res.why);
  assert.ok(res.trials.some((t) => t.heights.some((x) => x > 9)), 'taller tanks are tried');
  // A quick-floated trial, built and floated in full: the few pounds of taller
  // bulkheads and tops move the waterline only a little.
  const quick = res.trials.filter((t) => t.usable && !t.verified && !t.sinks)
    .sort((a, b) => b.volume - a.volume)[0];
  assert.ok(quick, 'a quick-floated trial');
  const q = trialCopy(p);
  applyPlacement(q, res, quick);
  const r = hydroReport(q, S, { crew: 150 });
  assert.deepEqual(r.tanks.map((t) => t.height), quick.heights);
  close(r.tanks.reduce((n, t) => n + t.volume, 0), quick.volume, 1e-6, 'tank volume');
  assert.ok(Math.abs(r.swamped.freeboard - quick.freeboard) < 0.25, `quick ${quick.freeboard} vs full ${r.swamped.freeboard}`);
  // Every tank put where the search said stays under the sheer: none is dropped.
  assert.equal(r.tanks.length, res.tanks.length);
  assert.ok(!buildModel(q, S).sources.outfit.tanks.some((t) => t.top > Math.max(...t.section.points.map((z) => z.z)) - 1 + 1e-6));
});

test('tank search: the answer does not depend on where the tanks are now (frames in)', async () => {
  // Found on the Pooduck: with the moulds left in, the bulkhead station's frame
  // is solid up to the tank top, and the quick float read it from the tanks as
  // they stood - a 13" bow tank failed from 9" and passed from 14".
  const S = { ...LAPPED };
  const p = tanked([{ type: 'frames' }]);
  const first = await placeTanks(p, S, { crew: 150 });
  assert.ok(first.ready, first.why);
  const tall = first.trials.filter((t) => t.usable).sort((a, b) => b.volume - a.volume)[0];
  applyPlacement(p, first, tall);
  const again = await placeTanks(p, S, { crew: 150 });
  assert.deepEqual([again.best.stations, again.best.heights], [first.best.stations, first.best.heights]);
  // And cell by cell the two quick floats agree.
  for (const t of first.trials) {
    const u = again.trials.find((q) => String(q.stations) === String(t.stations) && String(q.heights) === String(t.heights));
    if (!u || !t.usable || t.sinks || u.sinks || t.freeboard < 0 || Math.abs(t.trimDeg) > 10) continue;
    assert.ok(Math.abs(u.freeboard - t.freeboard) < 0.5, `${t.stations}@${t.heights}: ${t.freeboard} vs ${u.freeboard}`);
  }
});

test('a half station gets its own mould and its own files, not station 3\'s', async () => {
  // Found on the Pooduck: "3½" made "mold-3" and "station-3.dxf", the same as
  // station 3, and one overwrote the other in the .zip.
  const { buildPackage } = await import('../js/packages.js');
  const p = skiff();
  const s3 = p.stations.find((s) => s.name === '3'), s4 = p.stations.find((s) => s.name === '4');
  p.setStations([...p.stations, { name: '3½', x: (s3.x + s4.x) / 2 }]);
  const m = buildModel(p, LAPPED);
  const ids = m.parts.map((q) => q.id);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
  assert.ok(ids.includes('mold-3') && ids.includes('mold-3-half'));
  const pkg = buildPackage(p, LAPPED);
  const names = pkg.groups ? pkg.groups.flatMap((g) => (g.files || []).map((f) => f.name))
    : (await import('../js/packages.js')).packageManifest(pkg).flatMap((g) => (g.files || []).map((f) => f.name));
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
  assert.ok(names.some((n) => /station-3-half\.dxf$/.test(n)));
});

import { profileOutline } from '../js/floatviews.js';

test('Float pictures: the side outline spans the boat, and the heeled B gives the chart\'s righting arm', () => {
  const r = hydroReport(tanked(), { ...LAPPED }, { crew: 150 });
  const o = profileOutline(r.sections);
  const xs = r.sections.flatMap((s) => s.points.map((p) => (Number.isFinite(p.x) ? p.x : s.x)));
  close(Math.min(...o.map((p) => p.x)), Math.min(...xs), 1e-9, 'aft end');
  close(Math.max(...o.map((p) => p.x)), Math.max(...xs), 1e-9, 'fore end');
  let A = 0;
  for (let i = 0; i < o.length; i++) { const p = o[i], q = o[(i + 1) % o.length]; A += p.x * q.z - q.x * p.z; }
  assert.ok(Math.abs(A) / 2 > 100, 'a real outline');
  // Heeled to starboard, B moves to starboard (y < 0), and the arm read off it
  // is the arm the chart plots.
  for (const d of [10, 20, 35]) {
    const p = r.heel.at(d), a = (d * Math.PI) / 180;
    assert.ok(p.B.y < 0, `B to starboard at ${d}°`);
    close(-p.B.y * Math.cos(a) + (p.B.z - r.all.z) * Math.sin(a), p.gz, 1e-9, `arm at ${d}°`);
  }
  const c20 = r.heel.curve.find((q) => q.deg === 20);
  close(r.heel.at(20).gz, c20.gz, 1e-9, 'same as the curve');
  // The tanks carry their ends for the side view.
  for (const t of r.tanks) assert.ok(t.x0 < t.x1 && (t.x === t.x0 || t.x === t.x1));
});

// ─── the deck (phase 4½) ──────────────────────────────────────────────────

import { developRows, deckUnderSheer, PORT_DECK_CLEAR } from '../js/deck.js';

const decked = (deck = {}, extra = []) => {
  const p = tanked([{ type: 'gunwales' }, { type: 'breasthook' }, { type: 'quarterKnees' }, ...extra]);
  p.features.push({ type: 'deck', params: deck });
  return p;
};
const deckFindings = (m) => fitCheck(m).filter((f) => f.level !== 'note' && (/^(deck|ports)$/.test(f.check)
  || (f.check === 'bend' && f.parts.some((id) => /carlin|coaming/.test(id)))));

test('developRows: a strip of a cylinder unrolls exactly, its width the arc', () => {
  // Rows along a cylinder of radius R about the x axis, from the top over 60°.
  const R = 30, rows = [];
  for (let k = 0; k <= 4; k++) {
    const a = ((k / 4) * 60 * Math.PI) / 180;
    rows.push(Array.from({ length: 13 }, (_, i) => ({ x: i * 4, y: R * Math.sin(a), z: R * Math.cos(a) })));
  }
  const d = developRows(rows);
  assert.ok(d.distortion < 1e-9, `distortion ${d.distortion}`);
  close(d.length, 48, 1e-9, 'length');
  // Four chords of the arc, laid end to end: the girth across, not the straight chord.
  close(d.width, 4 * 2 * R * Math.sin(Math.PI / 24), 1e-9, 'width is the girth across the rows');
  // Every kept edge - along a row, across a rung, one diagonal a cell - is its length on the surface.
  for (const [a, b, c] of d.tris) {
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      const P = rows[Math.floor(i / 13)][i % 13], Q = rows[Math.floor(j / 13)][j % 13];
      close(Math.hypot(d.flat[i].u - d.flat[j].u, d.flat[i].v - d.flat[j].v), Math.hypot(P.x - Q.x, P.y - Q.y, P.z - Q.z), 1e-9, 'edge');
    }
  }
  assert.equal(d.loop.length, 2 * 13 + 2 * 3);
});

test('deck: a foredeck in halves, side decks, beams, carlins and coaming, all fitting', async () => {
  const m = buildModel(decked(), LAPPED);
  const deck = m.sources.outfit.deck;
  assert.ok(deck && deck.xf > deck.xa);
  const bow = m.sources.outfit.tanks.find((t) => t.end === 'fore');
  close(deck.xf, bow.x, 1e-9, 'the foredeck stops over the bow tank\'s bulkhead');
  const ids = m.parts.map((q) => q.id);
  for (const id of ['outfit-deck-fore-port', 'outfit-deck-fore-stbd', 'outfit-carlin-port', 'outfit-king-plank',
    'outfit-coaming-port', 'outfit-coaming-front']) assert.ok(ids.includes(id), id);
  assert.ok(ids.some((id) => /^outfit-deck-side/.test(id)) && ids.some((id) => /^outfit-deck-halfbeam/.test(id)));
  assert.deepEqual(deckFindings(m).map((f) => f.title), []);
  for (const s of ['deck-framing', 'deck', 'coaming']) assert.ok(m.steps.some((q) => q.id === s), s);
  const order = m.steps.map((q) => q.id);
  assert.ok(order.indexOf('tanks') < order.indexOf('deck-framing') && order.indexOf('coaming') < order.indexOf('floorboards'));
  // Deck pieces nest with the plank ply; beams, carlins and the king plank are on the stock list.
  const { parts, outfit } = collectParts(decked(), LAPPED);
  assert.ok(parts.some((q) => q.id === 'outfit-deck-fore' && q.qty === 2));
  for (const n of ['Deck beam 1', 'Carlin strip', 'King plank']) assert.ok(outfit.stock.some((q) => q.name === n), n);
  // The same ply as the planks (¼″ here) nests with them; any other is its own stock, on its own sheets.
  assert.ok(parts.filter((q) => /^outfit-deck/.test(q.id)).every((q) => !q.stock));
  const sep = collectParts(decked({ plyThickness: 0.375 }), LAPPED).parts;
  const deckCut = sep.filter((q) => /^outfit-(deck|coaming)/.test(q.id));
  assert.ok(deckCut.length && deckCut.every((q) => q.stock === '3/8″ ply'), deckCut.map((q) => q.stock).join());
  const { nestByStock } = await import('../js/nesting.js');
  const { partInstances } = await import('../js/cadexport.js');
  const nest = nestByStock(partInstances(sep), LAPPED);
  assert.ok(nest.sheets.some((q) => q.stock === '3/8″ ply') && nest.sheets.some((q) => !q.stock));
  for (const sh of nest.sheets) {
    const kinds = new Set(sh.placed.map((q) => q.piece.stock || ''));
    assert.equal(kinds.size, 1, 'one stock to a sheet');
    assert.equal(sh.stock || '', [...kinds][0]);
  }
  // Every piece fits the stock, and a long one is cut at a beam.
  const beamXs = m.parts.filter((q) => /beam/.test(q.id)).map((q) => q.x);
  for (const pc of deck.pieces) {
    assert.ok(pc.x1 - pc.x0 <= 192, `${pc.name} is ${pc.x1 - pc.x0} long`);
    assert.ok(pc.distortion < 0.125, `${pc.name} distortion ${pc.distortion}`);
  }
  for (const pc of deck.pieces.filter((q) => / [B-Z]$/.test(q.name))) {
    assert.ok(beamXs.some((x) => Math.abs(x - pc.x0) < 1e-6), `${pc.name} starts on a beam`);
  }
  // It weighs something, as ply over its own curved area.
  const mass = boatMass(m);
  const g = mass.groups.find((q) => q.key === 'deck');
  assert.ok(g && g.lb > 1 && g.z > m.sources.outfit.hq.keelAt(g.x));
  const fore = m.parts.find((q) => q.id === 'outfit-deck-fore-port');
  assert.equal(mass.items.find((q) => q.id === fore.id).material, 'ply');
  assert.equal(mass.items.find((q) => q.id === 'outfit-deck-beam-0').material, 'timber');
});

test('deck: long side decks and coamings split to the sheet, the butts on beams', async () => {
  const m = buildModel(decked(), { ...LAPPED, sheetLength: 72 });
  const side = m.sources.outfit.deck.pieces.filter((q) => /Side deck/.test(q.name));
  assert.ok(side.length >= 2, `${side.length} pieces`);
  const beamXs = m.parts.filter((q) => /beam/.test(q.id)).map((q) => q.x);
  for (const pc of side.slice(1)) assert.ok(beamXs.some((x) => Math.abs(x - pc.x0) < 1e-6), `${pc.name} butts on a beam`);
  assert.deepEqual(deckFindings(m).map((f) => f.title), []);
  // Every cut piece - deck and coaming - is shorter than the stock it is cut from.
  const S72 = { ...LAPPED, sheetLength: 72 };
  const { usableStock } = await import('../js/nesting.js');
  const max = usableStock(S72).length;
  const cut = collectParts(decked(), S72).parts.filter((q) => /^outfit-(deck|coaming)/.test(q.id));
  assert.ok(cut.some((q) => /^outfit-coaming-side-b/.test(q.id)), 'the coaming is cut in pieces too');
  for (const q of cut) assert.ok(q.length <= max + 1e-6, `${q.name} is ${q.length} on ${max} stock`);
});

test('deck checks: each one catches its own mistake', () => {
  const fresh = () => buildModel(decked(), LAPPED);
  const caught = (mutate, re) => {
    const m = fresh();
    mutate(m);
    const f = deckFindings(m);
    assert.ok(f.some((q) => re.test(q.title)), `${re}: ${f.map((q) => q.title).join(' | ') || 'nothing'}`);
  };
  const part = (m, id) => m.parts.find((q) => q.id === id);
  // the deck's edge off the sheer plank
  caught((m) => { const p = part(m, 'outfit-deck-fore-port'); p.target = p.target.map((q) => ({ ...q, y: q.y + 0.5 })); },
    /Foredeck half overhangs the sheer plank/);
  // a beam short of the inwale
  caught((m) => { const b = m.parts.find((q) => /halfbeam-1-port/.test(q.id)); b.top = b.top.map((q) => ({ ...q, y: q.y - 0.5 })); },
    /short of the inwale/);
  // a deck piece that does not lie flat
  // (Pushed out of its surface a piece hardly changes length - that is why ply
  // bends - so the mistake that matters is one in it: half the piece stretched.)
  caught((m) => {
    const p = part(m, 'outfit-deck-fore-port'), n = p.grid.m;
    p.target = p.target.map((q, j) => (Math.floor(j / n) >= 2 && j % n > n / 2 ? { ...q, x: q.x + 0.4 } : q));
  }, /out over two feet/);
  // a kinked carlin, a kinked coaming
  caught((m) => { const c = part(m, 'outfit-carlin-port'); const k = c.path.length >> 1; c.path = c.path.map((q, i) => (i === k ? { ...q, y: q.y - 1 } : q)); },
    /carlins are bent tighter/);
  caught((m) => { const c = part(m, 'outfit-coaming-port'); const k = c.bottom.length >> 1; c.bottom = c.bottom.map((q, i) => (i === k ? { ...q, y: q.y - 1 } : q)); },
    /coaming bends tighter/);
  // a tank top up into the beams
  caught((m) => { const t = m.parts.find((q) => /^outfit-tanktop-fore/.test(q.id)); t.target = t.target.map((q) => ({ ...q, z: q.z + 12 })); },
    /up into deck beam|under deck beam/);
  // a beam run forward into the breasthook
  caught((m) => {
    const h = part(m, 'outfit-breasthook'), b = part(m, 'outfit-deck-beam-0');
    b.x = Math.max(...h.target.map((q) => q.x)) - 2;
    b.top = b.top.map((q) => ({ ...q, y: q.y * 0.1 }));
  }, /runs into the breasthook/);
  // a port off the edge of its top, and one right under the deck
  caught((m) => { const t = m.parts.find((q) => /^outfit-tanktop-aft/.test(q.id)); t.port = { ...t.port, y: 30 }; },
    /port in the stern tank top (runs off|is too near)/);
  caught((m) => { const t = m.parts.find((q) => /^outfit-tanktop-fore/.test(q.id)); t.port = { ...t.port, z: m.sources.outfit.deck.z(t.port.x, 0) - 1 }; },
    /over the port in the bow tank/);
});

test('ports: one in each tank top, marked on the cut part, clear of the deck, and in the hardware', () => {
  const { parts, outfit } = collectParts(decked(), LAPPED);
  for (const t of outfit.tanks) {
    const top = parts.find((q) => q.id === `outfit-tanktop-${t.key}`);
    assert.ok(top.marks.some((mk) => /port/.test(mk.label || '')), `${t.name} port marked`);
    const mp = outfit.model.find((q) => q.id === top.id).port;
    assert.ok(mp && mp.r === 3 && outfit.deck.z(mp.x, 0) - mp.z >= PORT_DECK_CLEAR);
  }
  assert.equal(outfit.hardware.length, outfit.tanks.length);
  // Off, they go.
  const off = collectParts(decked({}, []), LAPPED);
  assert.ok(off.outfit.hardware.length > 0);
  const p = decked();
  p.features.find((f) => f.type === 'buoyancy').params = { ports: false };
  assert.equal(collectParts(p, LAPPED).outfit.hardware.length, 0);
});

test('deck in the Float tab: the water comes in over the coaming, later than over an open gunwale', () => {
  const S = { ...LAPPED };
  const open = hydroReport(tanked([{ type: 'gunwales' }, { type: 'breasthook' }, { type: 'quarterKnees' }]), S, { crew: 150 });
  const r = hydroReport(decked(), S, { crew: 150 });
  assert.ok(r.deck && open.deck === null);
  assert.ok(open.heel.downflood != null);
  assert.ok(r.heel.downflood == null || r.heel.downflood > open.heel.downflood,
    `decked ${r.heel.downflood} vs open ${open.heel.downflood}`);
  // The deck's section where it is open and where it is decked across.
  const mid = r.deck.at((r.deck.xa + r.deck.xf) / 2), bow = r.deck.at(r.deck.xf + 2);
  assert.ok(mid.open > 0 && mid.coaming > mid.inner && bow.open === 0 && bow.centre > bow.edge);
  // Heavier by the deck.
  assert.ok(r.weight.total > open.weight.total);
});

test('tank search under a deck: no tank top is tried up into the deck beams', async () => {
  const S = { ...LAPPED };
  const p = decked();
  const res = await placeTanks(p, S, { crew: 150 });
  assert.ok(res.ready, res.why);
  const under = deckUnderSheer(p);
  const half = buildModel(p, S).sources.half;
  for (const t of res.trials) {
    t.stations.forEach((name, k) => {
      const s = half.find((q) => String(q.station) === String(name));
      const depth = Math.max(...s.points.map((q) => q.z)) - Math.min(...s.points.map((q) => q.z));
      assert.ok(t.heights[k] <= depth - under + 1e-6, `${name} at ${t.heights[k]} under a ${depth} side`);
    });
  }
});

// ─── rowing (phase 5) ─────────────────────────────────────────────────────

import { oarFor, INBOARD_RATIO } from '../js/rowing.js';

// The test skiff is deep: its thwarts go up to 14″ so the oarlocks come out near 7″ over them.
const ROW_ON = ALL_ON.map((f) => (f.type === 'thwarts'
  ? { type: 'thwarts', params: { seats: f.params.seats.map((q) => ({ ...q, height: 14 })) } } : f));
const rowed = (params = {}, deck = null) => {
  const p = outfitted([...ROW_ON, { type: 'rowing', params }]);
  if (deck) p.features.push({ type: 'deck', params: deck });
  return p;
};
const rowFindings = (m) => fitCheck(m).filter((f) => f.check === 'rowing');

test('oars: the inboard is 7/25 of the oar, half the spread plus half the overlap; bought in 6″ steps', () => {
  const o = oarFor(50, 2);
  close(o.inboard, 26, 1e-12, 'inboard');
  close(o.length * INBOARD_RATIO, o.inboard, 1e-12, 'the rule');
  assert.equal(o.buy % 6, 0);
  assert.ok(Math.abs(o.buy - o.length) <= 3);
});

test('rowing: oarlocks aft of the thwart over the gunwale, pads bedded, oars to the spread', () => {
  const m = buildModel(rowed(), LAPPED);
  const r = m.sources.outfit.rowing;
  const seat = m.parts.find((q) => q.id === r.seat);
  close(r.x, Math.min(...seat.target.map((q) => q.x)) - 12, 1e-9, '12″ aft of the aft edge');
  const lock = m.parts.find((q) => q.id === 'outfit-oarlock-port');
  close(r.spread, 2 * lock.pin.y, 1e-9, 'spread');
  assert.ok(r.throat >= 6 && r.throat <= 9.5, `throat ${r.throat}`);
  assert.deepEqual(rowFindings(m).map((f) => f.title), []);
  for (const s of ['rowing', 'oars']) assert.ok(m.steps.some((q) => q.id === s), s);
  // Oars and oarlocks are gear: drawn, not weighed with the boat. The pads are boat.
  const items = boatMass(m).items.map((q) => q.id);
  assert.ok(!items.some((id) => /oar-|oarlock-(port|stbd)$/.test(id)) && items.includes('outfit-oarlock-pad-port'));
  const { outfit } = collectParts(rowed(), LAPPED);
  assert.ok(outfit.hardware.some((h) => /Oarlock socket/.test(h.name)) && outfit.hardware.some((h) => /^Oars, /.test(h.name)));
  const made = collectParts(rowed({ make: true }), LAPPED).outfit;
  assert.ok(made.stock.some((q) => q.name === 'Oar blank') && !made.hardware.some((h) => /^Oars, /.test(h.name)));
});

test('rowing on a side deck: the pad beds on the deck, inside its edge', () => {
  const m = buildModel(rowed({}, {}), LAPPED);
  const r = m.sources.outfit.rowing;
  assert.ok(r.decked);
  const pad = m.parts.find((q) => q.id === 'outfit-oarlock-pad-port').pad;
  assert.ok(pad.y1 <= m.sources.outfit.deck.Y(r.x) + 1e-9, 'not past the deck edge');
  assert.deepEqual(rowFindings(m).map((f) => f.title), []);
});

test('rowing checks: each one catches its own mistake', () => {
  const caught = (mutate, re, params) => {
    const m = buildModel(rowed(params), LAPPED);
    mutate(m);
    const f = rowFindings(m);
    assert.ok(f.some((q) => re.test(q.title)), `${re}: ${f.map((q) => q.title).join(' | ') || 'nothing'}`);
  };
  const part = (m, id) => m.parts.find((q) => q.id === id);
  caught((m) => { const p = part(m, 'outfit-oarlock-pad-port'); p.pad = { ...p.pad, z00: p.pad.z00 + 0.4, z01: p.pad.z01 + 0.4 }; },
    /pad stands .* off/);
  caught((m) => { const p = part(m, 'outfit-oarlock-pad-port'); p.pad = { ...p.pad, z10: p.pad.z10 - 0.4, z11: p.pad.z11 - 0.4 }; },
    /pad cuts .* into/);
  caught((m) => { const l = part(m, 'outfit-oarlock-port'); l.pin = { ...l.pin, z: l.pin.z + 6 }; }, /oarlocks are .* above the seat/);
  caught((m) => { const l = part(m, 'outfit-oarlock-port'); l.pin = { ...l.pin, y: l.pin.y + 4 }; }, /not over the gunwale/);
  caught((m) => { m.sources.outfit.rowing.oar.length = 400; }, /oars are .* longer than the boat/);
});

// ─── sailing rig (phase 5) ───────────────────────────────────────────────

import { saOverD, areaFor, boomFor, gaffSail, polyCentroid, lateralPlane, windHeel, windMoment, IN2_PER_FT2 } from '../js/rig.js';
import { hullSections } from '../js/hydro.js';

const rigged = (params = {}, more = []) => outfitted([...ROW_ON, ...more, { type: 'rig', params }]);
const rigFindings = (m) => fitCheck(m).filter((f) => f.check === 'rig');

test('rig rules: SA/D and its inverse; the boom gives the area; centroids', () => {
  close(saOverD(areaFor(18, 400), 400), 18, 1e-9, 'SA/D round trip');
  close(areaFor(18, 64), 18, 1e-9, 'one cubic foot displaced: SA = SA/D');
  const B = boomFor(60 * IN2_PER_FT2);
  close(polyCentroid(gaffSail(B).corners).area, 60 * IN2_PER_FT2, 1e-6, 'area from the boom');
  const sq = polyCentroid([{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 2 }, { x: 0, z: 2 }]);
  close(sq.area, 4, 1e-12); close(sq.x, 1, 1e-12); close(sq.z, 1, 1e-12);
  // The CE of a gaff sail is aft of its luff and well up it.
  const c = polyCentroid(gaffSail(100).corners);
  assert.ok(c.x < 0 && c.z > 20, JSON.stringify(c));
});

test('rig: sail area from SA/D on the boat loaded, mast where the sail leads the hull, all of it fitting', () => {
  const m = buildModel(rigged(), LAPPED);
  const r = m.sources.outfit.rig;
  assert.ok(r, 'a rig');
  close(r.sad, 18, 1e-9, 'SA/D 18 by default');
  close(r.area, areaFor(18, r.design.W), 1e-9, 'area by the rule');
  close(r.leadFrac, 0.08, 1e-9, 'the default lead');
  // The CLR is the underwater profile's, at the loaded waterline.
  const clr = lateralPlane(hullSections(rigged(), { ...LAPPED, noRig: true }), r.design.T);
  close(r.clr.x, clr.x, 1e-9, 'CLR');
  const mast = m.parts.find((q) => q.id === 'outfit-mast');
  close(mast.spar.foot.x, r.mastX, 1e-9, 'stepped where placed');
  assert.deepEqual(rigFindings(m).map((f) => f.title), []);
  for (const s of ['rig-framing', 'rig']) assert.ok(m.steps.some((q) => q.id === s), s);
  // Spars and framing are weighed; the sail is not.
  const items = boatMass(m).items;
  assert.ok(items.some((q) => q.id === 'outfit-mast' && q.group === 'rig') && !items.some((q) => q.id === 'outfit-sail'));
  const { outfit } = collectParts(rigged(), LAPPED);
  for (const n of ['Mast lamination', 'Boom lamination', 'Gaff lamination', 'Mast step']) assert.ok(outfit.stock.some((q) => q.name === n), n);
  assert.ok(outfit.hardware.some((h) => /^Mainsail/.test(h.name)));
  // A set area and mast position are kept.
  const set = buildModel(rigged({ area: 50, mastX: r.mastX - 6 }), LAPPED).sources.outfit.rig;
  close(set.area, 50, 1e-9); close(set.mastX, r.mastX - 6, 1e-9);
  assert.ok(set.leadFrac < r.leadFrac);
});

test('rig checks: each one catches its own mistake', () => {
  const caught = (mutate, re, params = {}, more = []) => {
    const m = buildModel(rigged(params, more), LAPPED);
    mutate(m);
    const f = rigFindings(m);
    assert.ok(f.some((q) => re.test(q.title)), `${re}: ${f.map((q) => q.title).join(' | ') || 'nothing'}`);
  };
  const part = (m, id) => m.parts.find((q) => q.id === id);
  caught((m) => { const s = part(m, 'outfit-mast-step'); s.stepBox = { ...s.stepBox, x0: s.stepBox.x0 + 6, x1: s.stepBox.x1 + 6 }; },
    /heel is not in its step/);
  caught((m) => { const p = part(m, 'outfit-mast-partner'); p.partner = { ...p.partner, x0: p.partner.x0 + 1, x1: p.partner.x1 + 1 }; },
    /partner's hole is .* off the mast/);
  caught((m) => { m.sources.outfit.rig.stow = 40; }, /too long to stow/);
  caught((m) => { m.sources.outfit.rig.leadFrac = 0.25; }, /leads the hull by 25%/);
  caught((m) => { const s = part(m, 'outfit-trunk-side-port'); s.trunk = { ...s.trunk, z1: m.sources.outfit.rig.design.T + 0.5 }; },
    /trunk's top is .* above the waterline/);
  caught((m) => {
    const s = part(m, 'outfit-trunk-side-port'), fl = m.parts.find((q) => q.feature === 'floors' && q.kind === 'board');
    const fx = fl.target.reduce((a, q) => a + q.x, 0) / fl.target.length, w = s.trunk.x1 - s.trunk.x0;
    s.trunk = { ...s.trunk, x0: fx - w / 2, x1: fx + w / 2 };
  }, /trunk lands on/, {}, [{ type: 'floors' }]);
  // A thwart where the mast goes, not taken as the partner.
  caught((m) => {
    const mast = part(m, 'outfit-mast'), th = m.parts.find((q) => q.feature === 'thwarts' && q.kind === 'board');
    const dx = mast.spar.foot.x - th.target.reduce((a, q) => a + q.x, 0) / th.target.length;
    th.target = th.target.map((q) => ({ ...q, x: q.x + dx }));
  }, /mast goes through/);
});

test('rig: a thwart in the mast\'s way is its partner; under a foredeck it gets its own', () => {
  const r0 = buildModel(rigged(), LAPPED).sources.outfit.rig;
  const seats = [{ name: 'Mast thwart', x: r0.mastX, height: 14 }, { name: 'Centre thwart', x: 85, height: 14 }];
  const m = buildModel(outfitted([{ type: 'gunwales' }, { type: 'thwarts', params: { seats } }, { type: 'rig', params: {} }]), LAPPED);
  const r = m.sources.outfit.rig;
  assert.equal(r.partner.kind, 'thwart', JSON.stringify(r.partner));
  assert.ok(!m.parts.some((q) => q.id === 'outfit-mast-partner'));
  assert.deepEqual(rigFindings(m).map((f) => f.title), []);
  // Decked over the mast: a partner of its own under the foredeck, and a beam in the way is caught.
  const d = buildModel(rigged({}, [{ type: 'deck', params: {} }]), LAPPED);
  const rd = d.sources.outfit.rig;
  assert.ok(rd.mastX >= d.sources.outfit.deck.xf, 'the mast is under the foredeck');
  assert.ok(rd.decked && rd.partner.kind === 'board', JSON.stringify(rd.partner));
  assert.deepEqual(rigFindings(d).filter((f) => f.level === 'error').map((f) => f.title), []);
  const beam = d.parts.find((q) => q.feature === 'deck' && /outfit-deck-beam/.test(q.id));
  const dx = rd.mastX - beam.target[0].x;
  beam.target = beam.target.map((q) => ({ ...q, x: q.x + dx }));
  assert.ok(rigFindings(d).some((f) => /mast goes through/.test(f.title)), 'beam in the way');
});

test('the trunk logs lie outboard of the trunk sides, both sides, clear of the slot', () => {
  const p = ARCHETYPES.dory.make({});
  p.features.push({ type: 'rig', enabled: true, params: {} });
  const m = buildModel(p, ARCH);
  const ys = (id) => m.parts.find((q) => q.id === id).rails.flat().map((q) => q.y);
  const side = (id) => m.parts.find((q) => q.id === id).target.map((q) => q.y)[0];
  for (const [s, k] of [[1, 'port'], [-1, 'stbd']]) {
    const face = Math.abs(side(`outfit-trunk-side-${k}`));
    for (const y of ys(`outfit-trunk-log-${k}`)) assert.ok(s * y >= face - 1e-9, `${k} log at y ${y.toFixed(2)}, side face ${face.toFixed(2)}`);
  }
});

test('the rudder hangs outside a raked transom, parallel to its face', () => {
  const p = ARCHETYPES.dory.make({});
  p.features.push({ type: 'rig', enabled: true, params: {} });
  const m = buildModel(p, ARCH);
  const tr = m.sources.ends.aft.points.slice().sort((a, b) => a.z - b.z);
  const lo = tr[0], hi = tr.at(-1);
  assert.ok(lo.x - hi.x > 4, 'the dory transom is raked');
  const xAt = (z) => lo.x + ((z - lo.z) / (hi.z - lo.z)) * (hi.x - lo.x);
  for (const id of ['outfit-rudder-blade', 'outfit-rudder-cheek-port', 'outfit-rudder-cheek-stbd']) {
    const q = m.parts.find((r) => r.id === id);
    assert.ok(q, id);
    for (const t of q.target) assert.ok(xAt(t.z) - t.x > 0.9, `${id} at z ${t.z.toFixed(1)}: ${(xAt(t.z) - t.x).toFixed(2)} aft of the transom`);
  }
});

test('daggerboard and rudder: sized from the sail, the board between the floors, the CLR moved with it', () => {
  const m = buildModel(rigged({}, [{ type: 'floors' }]), LAPPED);
  const r = m.sources.outfit.rig, b = r.board;
  close(b.area / IN2_PER_FT2, 0.045 * r.area, 1e-6, 'board 4.5% of the sail');
  close(b.depth, b.area / b.c, 1e-9);
  // Its trunk misses every floor (the check agrees), and the CLR is hull and board together.
  assert.deepEqual(rigFindings(m).filter((f) => f.level === 'error').map((f) => f.title), []);
  const h = r.clr.hull;
  close(r.clr.x, (h.x * h.area + b.x * b.area) / (h.area + b.area), 1e-9, 'CLR with the board');
  assert.ok(r.clr.z < h.z, 'the board pulls the CLR down');
  for (const id of ['outfit-daggerboard', 'outfit-trunk-side-port', 'outfit-rudder-blade', 'outfit-tiller']) assert.ok(m.parts.some((q) => q.id === id), id);
  const rud = m.parts.find((q) => q.id === 'outfit-rudder-blade');
  close(rud.rudder.below * rud.rudder.chord / IN2_PER_FT2, 0.02 * r.area, 0.05, 'rudder about 2% of the sail');
  const { outfit, parts } = collectParts(rigged({}, [{ type: 'floors' }]), LAPPED);
  assert.ok(parts.some((q) => q.id === 'outfit-trunk-side') && parts.some((q) => q.id === 'outfit-rudder-cheek'), 'ply parts on the sheets');
  assert.ok(outfit.hardware.some((h) => /Pintles/.test(h.name)));
  // Off, they are gone.
  const bare = buildModel(rigged({ board: false, rudder: false }), LAPPED);
  assert.ok(!bare.parts.some((q) => /daggerboard|rudder|trunk/.test(q.id)));
});

test('wind heel: more sail floods sooner; sitting out holds more wind', () => {
  const curve = Array.from({ length: 19 }, (_, i) => ({ deg: i * 5, gz: 10 * Math.sin((i * 5 * Math.PI) / 180) }));
  const a = windHeel(curve, 400, { area: 60, arm: 80 }, { lb: 200, d: 24 }, 30);
  const b = windHeel(curve, 400, { area: 90, arm: 80 }, { lb: 200, d: 24 }, 30);
  assert.ok(a.toFlood.out > a.toFlood.middle && b.toFlood.middle < a.toFlood.middle);
  // At the heel it holds in a wind, righting equals heeling.
  const kt = 8, deg = a.heelAt(kt);
  assert.ok(deg > 0 && deg < 30);
  const rm = (400 * 10 * Math.sin((deg * Math.PI) / 180)) / 12;
  assert.ok(Math.abs(rm - windMoment(kt, 60, 80, deg)) / rm < 0.1, `${rm} vs ${windMoment(kt, 60, 80, deg)}`);
  // The Float tab reports it.
  const r = hydroReport(rigged(), LAPPED);
  assert.ok(r.heel?.wind && r.heel.wind.toFlood.middle > 0, 'wind in the report');
});

// ─── derived hulls (section 8.1) ─────────────────────────────────────────

import { deriveHull } from '../js/derive.js';
import { buildSections } from '../js/sections.js';

test('derive: length, beam and depth stretch every offset by their own factors; the drawing stays put', () => {
  const parent = skiff();
  const f = { length: 1.2, beam: 1.1, depth: 1.05 };
  const child = new Project(deriveHull(parent.toJSON(), f));
  assert.match(child.name, /length \+20%, beam \+10%, depth \+5%/);
  const a = buildSections(parent).sections, b = buildSections(child).sections;
  assert.equal(a.length, b.length);
  a.forEach((s, i) => {
    close(b[i].x, s.x * f.length, 1e-9, `station ${s.station} x`);
    assert.equal(b[i].points.length, s.points.length);
    s.points.forEach((p, j) => {
      close(b[i].points[j].y, p.y * f.beam, 1e-6, `y at ${s.station}`);
      close(b[i].points[j].z, p.z * f.depth, 1e-6, `z at ${s.station}`);
    });
  });
  // The traced curves are untouched: still on the drawing.
  assert.deepEqual(child.curves.map((c) => c.points), parent.curves.map((c) => c.points));
  // A stretch of 1 is the parent.
  const same = buildSections(new Project(deriveHull(parent.toJSON(), {}))).sections;
  a.forEach((s, i) => s.points.forEach((p, j) => { close(same[i].points[j].y, p.y, 1e-9); close(same[i].points[j].z, p.z, 1e-9); }));
});

test('derive: a parent that planks well gives a child that planks well', () => {
  const parent = outfitted(ALL_ON);
  const child = new Project(deriveHull(parent.toJSON(), { length: 1.25, beam: 1.1, depth: 1.1 }));
  const errs = (p) => fitCheck(buildModel(p, LAPPED)).filter((q) => q.level === 'error').map((q) => q.title);
  assert.deepEqual(errs(child), errs(parent));
  // The thwarts move with the hull.
  const seat = (p) => p.features.find((q) => q.type === 'thwarts').params.seats[0].x;
  close(seat(child), seat(parent) * 1.25, 1e-9);
});

// ─── archetypes (section 8.2): A, the flat-bottom skiff and the dory ──────

import { ARCHETYPES, skiffLines } from '../js/archetypes.js';
import { acrossCentreline, flatBottom, prepareSections } from '../js/cadexport.js';

const polyArea = (P) => Math.abs(P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p.u * q.v - q.u * p.v; }, 0)) / 2;
const ARCH = { scale: 1, plankThickness: 0.375, lap: 0, bottomStrakes: 1, sideStrakes: 1 };

test('across the centreline: a half mirrored about its straight edge, twice the area', () => {
  // A half bottom: straight centreline edge along u, a curved chine.
  const half = [];
  for (let i = 0; i <= 10; i++) half.push({ u: i * 8, v: 0 });
  for (let i = 10; i >= 0; i--) half.push({ u: i * 8, v: 12 + 6 * Math.sin((Math.PI * i) / 10) });
  const w = acrossCentreline(half);
  close(polyArea(w.outline), 2 * polyArea(half), 1e-6, 'area');
  close(w.width, 2 * 18, 1e-6, 'width');
  close(w.length, 80, 1e-6, 'length');
  // No straight run that long: not a bottom half.
  assert.equal(acrossCentreline(half.map((q) => ({ u: q.u, v: q.v + 0.02 * q.u * q.u / 8 }))), null);
});

test('archetype A: the flat-bottom skiff lofts, planks and floats; its bottom is one panel', () => {
  const p = ARCHETYPES.skiff.make({});
  const half = prepareSections(p, { ...ARCH, plankThickness: 0 }).sections;
  assert.ok(flatBottom(half), 'flat across');
  const m = buildModel(p, ARCH);
  assert.deepEqual(errors(fitCheck(m)).map((f) => f.title), []);
  const { parts } = collectParts(p, ARCH);
  const bottoms = parts.filter((q) => q.kind === 'panel' && q.strake === 'bottom');
  assert.ok(bottoms.length && bottoms.every((q) => q.whole && q.qty === 1), bottoms.map((q) => `${q.name} ${q.qty}`).join(', '));
  // The whole bottom is as wide as the chine is, both sides.
  const ln = skiffLines({ ...ARCHETYPES.skiff.defaults });
  assert.ok(Math.max(...bottoms.map((q) => q.width)) > 2 * ln.chineB(ln.xm) - 2, 'full width');
  assert.ok(parts.filter((q) => q.kind === 'panel' && q.strake !== 'bottom').every((q) => q.qty === 2), 'sides still a pair');
  // A V-bottom is not flattened into one.
  assert.ok(!flatBottom(prepareSections(skiff(), { ...OPTS, plankThickness: 0 }).sections));
  assert.ok(collectParts(skiff(), OPTS).parts.filter((q) => q.kind === 'panel').every((q) => !q.whole));
  const r = hydroReport(p, ARCH);
  assert.ok(r.ready && r.capacity.pounds > 500 && r.heel.gm > 0, 'floats');
});

test('archetype A: every length offered lofts and planks without an error', () => {
  for (const [key, a] of Object.entries(ARCHETYPES)) {
    for (let ft = a.feet[0]; ft <= a.feet[1]; ft += 2) {
      const p = a.make({}, ft);
      assert.deepEqual(errors(fitCheck(buildModel(p, ARCH))).map((f) => f.title), [], `${key} ${ft}′`);
    }
  }
});

test('archetype A: the dory is narrower on the bottom and tenderer; both stretch', () => {
  const sk = hydroReport(ARCHETYPES.skiff.make({}), ARCH), dy = hydroReport(ARCHETYPES.dory.make({}), ARCH);
  assert.ok(dy.heel.gm < sk.heel.gm, `dory GM ${dy.heel.gm} vs skiff ${sk.heel.gm}`);
  const long = new Project(deriveHull(ARCHETYPES.dory.make({}).toJSON(), { length: 1.15 }));
  assert.deepEqual(errors(fitCheck(buildModel(long, ARCH))).map((f) => f.title), []);
});

test('archetype C: the færing ends on a sternpost - planks fanned round it, a timber cut for it, no transom', () => {
  const p = ARCHETYPES.faering.make({});
  const m = buildModel(p, ARCH);
  const { ends, planking } = m.sources;
  assert.equal(ends.aft?.station, 'STERNPOST');
  assert.ok(ends.aft.post, 'a pointed aft end');
  assert.ok(!m.parts.some((q) => /transom/i.test(q.name)), m.parts.filter((q) => /transom/i.test(q.name)).map((q) => q.name).join());
  assert.ok(m.parts.some((q) => q.kind === 'backbone' && q.key === 'sternpost'), 'a sternpost timber');
  assert.equal(planking.strakes.length, 4);
  for (const st of planking.strakes) assert.ok(st.tail?.length && st.tip?.length, `${st.name}: tail ${st.tail?.length}, tip ${st.tip?.length}`);
  // The first piece of each plank carries the curved end round the post.
  for (const st of planking.strakes) {
    const first = planking.panels.find((q) => q.strake === st.name && q.range[0] === 0);
    assert.ok(first.tail.length, `${first.name} cut round the post`);
  }
  assert.deepEqual(errors(fitCheck(m)).map((f) => f.title), []);
  assert.ok(!fitCheck(m).some((f) => /short of the sternpost/.test(f.title)));
  // Cut straight across the post instead, the planks would stop short of it - and the check says so.
  for (const st of planking.strakes) st.tail = [];
  assert.ok(fitCheck(m).some((f) => /short of the sternpost/.test(f.title)), 'the gap is caught');
});

test('archetype C: the developed fan round the post keeps every length it has on the hull', () => {
  const m = buildModel(ARCHETYPES.faering.make({}), ARCH);
  const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), d2 = (a, b) => Math.hypot(a.u - b.u, a.v - b.v);
  for (const part of m.parts.filter((q) => q.kind === 'panel' && q.tail && q.side === 'port')) {
    for (const [a, b, c] of part.tris) {
      for (const [i, j] of [[a, b], [b, c], [c, a]]) {
        const e = Math.abs(d2(part.flat[i], part.flat[j]) - d3(part.target[i], part.target[j]));
        if (i >= 2 * part.rungs + part.tip || j >= 2 * part.rungs + part.tip) assert.ok(e < 1e-6, `${part.name} edge ${i}-${j} off by ${e}`);
      }
    }
  }
});

test('archetype C: it floats, and the float sees the sternpost as the aft end', () => {
  const r = hydroReport(ARCHETYPES.faering.make({}), ARCH, { crew: 300 });
  assert.ok(r.ready, r.why);
  assert.ok(r.trimLoaded.freeboard > 6, `freeboard ${r.trimLoaded.freeboard}`);
  assert.ok(Math.abs(r.trimLoaded.trimDeg) < 1, `trim ${r.trimLoaded.trimDeg}° - a double-ender, near level`);
  assert.ok(r.heel.gm > 0, `GM ${r.heel.gm}`);
});


test('archetype C: sawn frames fitted to the planked shell, one in each bay between moulds, joggled to the laps', () => {
  const p = ARCHETYPES.faering.make({});
  const m = buildModel(p, settingsFrom(p));          // its own settings: lapped, so joggled
  const sawn = m.parts.filter((q) => q.kind === 'frame' && q.sawn);
  const moulds = m.parts.filter((q) => q.kind === 'mold').map((q) => q.x).sort((a, b) => a - b);
  assert.equal(sawn.length, moulds.length - 1, sawn.map((q) => q.name).join());
  for (const f of sawn) {
    assert.ok(moulds.some((x, i) => i && f.x > moulds[i - 1] && f.x < x), `${f.name} between moulds`);
    const F = m.sources.sawn.frames.get(f.station);
    assert.equal(F.joggle.steps.length, 3, `${f.name}: a step at each of the three laps`);
    assert.ok(F.cut.length, `${f.name} opens out to a ring`);
  }
  assert.ok(!fitCheck(m).some((f) => /Sawn frame/.test(f.title)), 'every one bears on the planks');
  assert.ok(m.steps.some((s) => s.id === 'sawn-frames'), 'a step of their own, after turning over');
  // Shaped wrong, it shows: a frame 3% narrow stands off the planks.
  const F = m.sources.sawn.frames.get('F4');
  F.smooth = F.smooth.map((q) => ({ y: q.y * 0.97, z: q.z }));
  assert.ok(fitCheck(m).some((f) => /Sawn frame F4 stands .* off the planking/.test(f.title)));
});

test('sawn frames go where asked, and each is cut', () => {
  const p = ARCHETYPES.faering.make({});
  p.features.find((f) => f.type === 'sawnFrames').params = { at: [60, 102, 144] };
  const { parts } = collectParts(p, ARCH);
  const cut = parts.filter((q) => /^sawn-/.test(q.id));
  assert.equal(cut.length, 3);
  const m = buildModel(p, ARCH);
  assert.deepEqual(m.parts.filter((q) => q.sawn).map((q) => Math.round(q.x)), [60, 102, 144]);
});

test('archetype D: the canoe is stitch-and-glue, double-ended, three panels a side, no keel timber', () => {
  const p = ARCHETYPES.canoe.make({});
  const S = settingsFrom(p);
  assert.equal(S.lap, 0, 'edge to edge');
  const m = buildModel(p, S);
  const { ends, planking } = m.sources;
  assert.ok(ends.aft?.post && ends.forward, 'pointed at both ends');
  assert.equal(planking.strakes.length, 3);
  const timbers = m.parts.filter((q) => q.kind === 'backbone').map((q) => q.key).sort();
  assert.deepEqual(timbers, ['stem', 'sternpost'], 'inner stems only: the bottom panels meet each other');
  assert.deepEqual(errors(fitCheck(m)).map((f) => f.title), []);
});

test('archetype D: the canoe floats two paddlers between its seats, stable, with its own capacity figure', () => {
  const p = ARCHETYPES.canoe.make({});
  const h = p.output.hydro;
  assert.equal(h.propulsion, 'paddle');
  const r = hydroReport(p, settingsFrom(p), { crew: h.crew, propulsion: h.propulsion });
  const seats = buildModel(p, settingsFrom(p)).parts.filter((q) => q.feature === 'thwarts' && q.kind === 'board');
  const xs = seats.filter((q) => /seat/i.test(q.name)).map((q) => q.target[0].x);
  assert.ok(r.crewAt.x > Math.min(...xs) && r.crewAt.x < Math.max(...xs), `crew at ${r.crewAt.x}, seats ${xs}`);
  assert.match(r.crewAt.on, /Stern seat and Bow seat/);
  assert.ok(Math.abs(r.trimLoaded.trimDeg) < 1.5, `trim ${r.trimLoaded.trimDeg}`);
  assert.ok(r.heel.gm > 1, `GM ${r.heel.gm}`);
  // Not the Coast Guard rule: canoes and kayaks are outside it.
  assert.equal(r.capacity.rule, null);
  assert.equal(r.capacity.margin, 6);
  assert.ok(Math.abs(r.capacity.at.freeboard - 6) < 0.05, `freeboard at capacity ${r.capacity.at.freeboard}`);
  assert.ok(r.capacity.pounds > 500 && r.capacity.pounds < 1100, `${r.capacity.pounds} lb`);
  // The old rule still applies to the færing.
  const f = ARCHETYPES.faering.make({});
  assert.equal(hydroReport(f, settingsFrom(f), {}).capacity.rule, '33 CFR 183.37');
});

test('archetype D: the kayak is decked both ends, the paddler sits in the cockpit, and the beams meet a flared inwale', () => {
  const p = ARCHETYPES.kayak.make({});
  const S = settingsFrom(p);
  const m = buildModel(p, S);
  const f = fitCheck(m);
  assert.deepEqual(errors(f).map((x) => x.title), []);
  assert.deepEqual(f.filter((x) => /beam/i.test(x.title) && /inwale/.test(x.title)).map((x) => x.title), [],
    'beam ends found the inwale face on a flared side');
  assert.ok(!m.parts.some((q) => q.id === 'outfit-outwale-port'), 'no outwale under a deck');
  const r = hydroReport(p, S, { crew: 200, propulsion: 'paddle' });
  const d = m.sources.outfit.deck;
  assert.match(r.crewAt.on, /cockpit/);
  assert.ok(r.crewAt.x > d.xa && r.crewAt.x < d.xf, 'in the cockpit');
  assert.ok(r.crewAt.z < r.keel + 12, 'low in the boat');
  assert.ok(r.heel.gm > 0.5, `GM ${r.heel.gm}`);
  assert.equal(r.capacity.margin, 3);
});

import { hpCapacity, outboardWeight } from '../js/propulsion.js';

const runaboutWith = (params = {}, feet) => {
  const p = ARCHETYPES.runabout.make({}, feet);
  const f = p.features.find((q) => q.type === 'propulsion');
  f.params = { ...f.params, ...params };
  return p;
};

test('archetype E: the runabout is a V-bottom with deadrise, an outer keel, a transom and spray rails', () => {
  const p = ARCHETYPES.runabout.make({});
  const S = settingsFrom(p);
  const m = buildModel(p, S);
  const { ends, planking } = m.sources;
  assert.equal(ends.aft.station, 'TRANSOM');
  assert.equal(planking.strakes.length, 2, 'a bottom and a side a side');
  // Deadrise: the bottom rises from the keel to the chine, about 12° aft.
  const bottom = planking.strakes[0];
  const k = 1;                                        // a station in the run aft
  const a = bottom.landings[0][k], c = bottom.landings[1][k];
  const dr = (Math.atan2(c.z - a.z, Math.abs(c.y) - Math.abs(a.y)) * 180) / Math.PI;
  assert.ok(dr > 9 && dr < 15, `deadrise ${dr.toFixed(1)}°`);
  // Deeper forward.
  const n = bottom.landings[0].length - 2;
  const f0 = bottom.landings[0][n], f1 = bottom.landings[1][n];
  assert.ok((Math.atan2(f1.z - f0.z, Math.abs(f1.y) - Math.abs(f0.y)) * 180) / Math.PI > 25, 'a fine entry');
  assert.ok(m.parts.some((q) => q.kind === 'backbone' && q.structure), 'an outer keel');
  assert.ok(!m.parts.some((q) => q.kind === 'backbone' && q.key === 'keel'), 'no keel timber cut from the hull line');
  assert.deepEqual(m.parts.filter((q) => q.feature === 'sprayRails').map((q) => q.side).sort(), ['port', 'stbd']);
  assert.ok(m.steps.some((s) => s.id === 'spray'));
  assert.deepEqual(errors(fitCheck(m)).map((f) => f.title), []);
});

test('archetype E: an outboard - the transom notched to the shaft, a draining well, the motor weighed', () => {
  const p = runaboutWith({ kind: 'outboard' });
  const S = settingsFrom(p);
  const m = buildModel(p, S);
  const f = fitCheck(m);
  assert.deepEqual(errors(f).map((x) => x.title), []);
  const pr = m.sources.outfit.propulsion;
  assert.ok(Math.abs(pr.transomIn - 24) < 0.25, `transom ${pr.transomIn}`);
  assert.ok(Math.abs(pr.notchDepth - 4) < 0.25 && pr.notch, 'notched 4″ to a 20″ shaft');
  assert.ok(f.some((x) => /notch in the transom/.test(x.title)));
  assert.ok(m.parts.some((q) => q.id === 'outfit-well-bulkhead') && m.parts.some((q) => q.id === 'outfit-well-floor'));
  const cut = collectParts(p, S).parts.find((q) => q.id === 'transom-expanded');
  assert.ok(cut.marks.some((q) => q.label === 'CUT MOTOR NOTCH'), 'the notch marked on the cut transom');
  const r = hydroReport(p, S, { crew: 400 });
  assert.equal(r.capacity.rule, '33 CFR 183.35');
  assert.ok(r.capacity.machinery > 150, 'motor and fuel weighed');
  assert.ok(r.weight.mass.groups.some((g) => g.key === 'machinery'));
  assert.ok(r.power.planes === 'planes' && r.power.knots > 18 && r.power.knots < 35, `${r.power.knots} kn`);
  assert.ok(r.power.well.above > 1, `well floor ${r.power.well.above} above the water`);
  assert.equal(r.power.cap.hp, 55);
  assert.ok(Math.abs(r.trimLoaded.trimDeg) < 1, `trim ${r.trimLoaded.trimDeg}`);
  assert.ok(r.swamped && !r.swamped.sinks && r.swamped.freeboard > 0, 'floats swamped, motor and all');
});

test('archetype E: the outboard checks catch a transom too low, a notch with no well, and too much motor', () => {
  const titles = (params) => fitCheck(buildModel(runaboutWith(params), settingsFrom(runaboutWith(params)))).map((x) => `${x.level}: ${x.title}`);
  assert.ok(titles({ shaft: 25 }).some((t) => /^error: The transom is .* too low for a 25″ shaft/.test(t)));
  assert.ok(titles({ well: false }).some((t) => /^error: The notch has nothing behind it/.test(t)));
  assert.ok(titles({ hp: 70 }).some((t) => /^warn: 70 hp is over the Coast Guard's 55 hp/.test(t)));
  assert.ok(!titles({ hp: 70, remote: true, shaft: 20 }).some((t) => /over the Coast Guard/.test(t)), 'remote steering on a 20″ transom allows more');
});

test('archetype E: an inboard electric - shaft under 12°, clear of the tanks, its range worked out', () => {
  const p = runaboutWith({ kind: 'electric' });
  const S = settingsFrom(p);
  const m = buildModel(p, S);
  assert.deepEqual(errors(fitCheck(m)).map((x) => x.title), []);
  const pr = m.sources.outfit.propulsion;
  assert.ok(pr.angle <= 10.5 && pr.angle > 5, `shaft ${pr.angle}°`);
  for (const id of ['outfit-motor-bed-port', 'outfit-shaft-log', 'outfit-motor-rudder', 'outfit-battery-box-bottom']) {
    assert.ok(m.parts.some((q) => q.id === id), id);
  }
  assert.ok(!m.parts.some((q) => q.id === 'outfit-well-bulkhead'), 'no well for an inboard');
  const r = hydroReport(p, S, { crew: 400 });
  assert.equal(r.capacity.rule, '33 CFR 183.33');
  assert.ok(r.power.kind === 'electric' && r.power.cruise.hours > 3 && r.power.cruise.nm > 10, JSON.stringify(r.power.cruise));
  assert.ok(r.power.immersion > r.power.prop.D / 4, 'the propeller well under');
  assert.ok(r.power.knotsTop > r.power.hullSpeed * 0.9, 'reaches her hull speed');
  // Put the motor too far aft and the battery in the stern tank: both are named.
  const bad = runaboutWith({ kind: 'electric', motorX: 30, batteryX: 10 });
  const f = fitCheck(buildModel(bad, settingsFrom(bad))).map((x) => `${x.level}: ${x.title}`);
  assert.ok(f.some((t) => /^(warn|error): The shaft runs down at/.test(t)), f.join('\n'));
  assert.ok(f.some((t) => /^error: The battery box is inside the stern tank/.test(t)), f.join('\n'));
});

test('the Coast Guard horsepower rule (33 CFR 183.53), by its table and formulas', () => {
  assert.equal(hpCapacity({ lengthFt: 10, transomFt: 3.5 }).hp, 3);           // factor 35
  assert.equal(hpCapacity({ lengthFt: 10, transomFt: 4 }).hp, 7.5);           // 40
  assert.equal(hpCapacity({ lengthFt: 10, transomFt: 4, flatBottom: true }).hp, 5);   // one step down
  assert.equal(hpCapacity({ lengthFt: 12, transomFt: 4 }).hp, 15);            // 48
  assert.equal(hpCapacity({ lengthFt: 15, transomFt: 4 }).hp, 25);            // 60: 0.8 × 60 − 25 = 23 → 25
  assert.equal(hpCapacity({ lengthFt: 15, transomFt: 4, remote: true, transomIn: 20 }).hp, 30);   // 2 × 60 − 90
  assert.equal(hpCapacity({ lengthFt: 15, transomFt: 4, remote: true, transomIn: 15 }).hp, 25);   // transom too low for the higher rating
  assert.equal(hpCapacity({ lengthFt: 15, transomFt: 4, flatBottom: true }).hp, 15);  // 0.5 × 60 − 15
  assert.ok(outboardWeight(25) > outboardWeight(9.9) && outboardWeight(9.9) > outboardWeight(2.5));
});
