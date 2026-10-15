// Scaling a hull does not scale its waste: the stock stays 4 x 8 whatever you
// do. What this file pins down is that the measurement is honest — that a row
// claiming few sheets really did nest every part, and that "worth choosing"
// means what it says.
import assert from 'node:assert/strict';
import test from 'node:test';

import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { polygonArea, hullLength, evaluateScale, scaleSteps, sweepScales,
         frontier, cliffs } from '../js/scalesweep.js';
import { usableStock } from '../js/nesting.js';
import { collectParts, partInstances } from '../js/cadexport.js';

const SPAN = 160;
const ST = Array.from({ length: 9 }, (_, i) => i * 20);
const px = (X, H) => [X, 1000 - H];
const pxPlan = (X, B) => [X, 2000 - B];

function makeProject() {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  plan.calibration = new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });
  p.setStations(ST.map((x, i) => ({ name: String(i), x })));
  const trace = (v, n, f, m) =>
    Object.assign(p.addCurve(v.id, n), { points: ST.map((x) => m(x, f(x))) });
  trace(prof, 'Sheer', (x) => 24 + 12 * (x / SPAN) ** 2, px);
  trace(prof, 'Chine', (x) => 6 + 4 * (x / SPAN) ** 1.5, px);
  trace(prof, 'Keel / rabbet', (x) => 1 + 2 * (x / SPAN) ** 3, px);
  trace(plan, 'Sheer', (x) => 20 + 10 * (x / SPAN), pxPlan);
  trace(plan, 'Chine', (x) => 16 + 8 * (x / SPAN), pxPlan);
  return p;
}
const OPTS = { sheetLength: 96, sheetWidth: 48, rotations: 4 };

test('area and length are measured, not assumed', () => {
  assert.equal(polygonArea([{ u: 0, v: 0 }, { u: 4, v: 0 }, { u: 4, v: 3 }, { u: 0, v: 3 }]), 12);
  // Winding must not matter — a part is not negative.
  assert.equal(polygonArea([{ u: 0, v: 3 }, { u: 4, v: 3 }, { u: 4, v: 0 }, { u: 0, v: 0 }]), 12);
  assert.ok(Math.abs(hullLength(makeProject()) - SPAN) < 1, 'hull length should span the traces');
});

test('the sweep hits both ends without floating-point drift', () => {
  const steps = scaleSteps(0.8, 1.3, 0.05);
  assert.equal(steps[0], 0.8);
  assert.equal(steps.at(-1), 1.3);
  assert.equal(steps.length, 11);
  assert.ok(steps.every((s) => Number.isFinite(s) && String(s).length < 8), `drifted: ${steps}`);
});

test('a row accounts for every part it claims to have nested', () => {
  const p = makeProject();
  for (const scale of [0.8, 1, 1.25]) {
    const r = evaluateScale(p, OPTS, scale);
    const { parts } = collectParts(p, { ...OPTS, scale });
    assert.equal(r.pieces, partInstances(parts).length, `scale ${scale}: piece count`);
    assert.equal(r.oversize, 0, `scale ${scale}: ${r.oversize} part(s) could not be placed`);
    // Utilisation is a fraction of real plywood, so it cannot exceed 1.
    assert.ok(r.utilisation > 0 && r.utilisation < 1, `scale ${scale}: ${r.utilisation}`);
    assert.ok(Math.abs(r.partArea + r.wasteSheets * 96 * 48 - r.stockArea) < 1e-6,
      `scale ${scale}: part area and waste do not add up to the stock bought`);
  }
});

test('the boat grows with the scale and so does the plywood', () => {
  const p = makeProject();
  const small = evaluateScale(p, OPTS, 0.7);
  const big = evaluateScale(p, OPTS, 1.4);
  assert.ok(big.length > small.length * 1.9, 'length should scale');
  assert.ok(big.partArea > small.partArea * 3, 'area goes as the square');
  assert.ok(big.sheets > small.sheets);
});

test('nothing on the frontier is beaten outright', () => {
  const rows = [...sweepScales(makeProject(), OPTS, { from: 0.7, to: 1.3, step: 0.1 })];
  const front = frontier(rows);
  assert.ok(front.length, 'no rows survived');
  for (const r of front) {
    assert.equal(r.oversize, 0, 'a row with unplaceable parts is not a choice');
    const beaten = rows.find((o) => o !== r && !o.oversize
      && o.length >= r.length && o.sheets <= r.sheets
      && (o.length > r.length || o.sheets < r.sheets));
    assert.ok(!beaten, `x${r.scale} (${r.sheets} sheets) is beaten by x${beaten?.scale}`);
  }
  // And everything off the frontier IS beaten — otherwise it belonged on it.
  for (const r of rows.filter((q) => !q.oversize && !front.includes(q))) {
    assert.ok(front.some((o) => o.length >= r.length && o.sheets <= r.sheets),
      `x${r.scale} was dropped but nothing on the frontier beats it`);
  }
});

test('the cost of a boat is a sawtooth, not a slope', () => {
  // The whole reason this tab exists. If sheet count rose smoothly with scale
  // there would be nothing to choose and no table worth printing.
  const rows = [...sweepScales(makeProject(), OPTS, { from: 0.7, to: 1.4, step: 0.05 })];
  const jumps = cliffs(rows);
  assert.ok(jumps.length >= 2, `only ${jumps.length} step(s) — the fixture has gone smooth`);

  const utils = rows.filter((r) => !r.oversize).map((r) => r.utilisation);
  const rising = utils.slice(1).filter((u, i) => u > utils[i]).length;
  assert.ok(rising > 0 && rising < utils.length - 1,
    'utilisation should go both up and down with scale, not march one way');
});

test('a part is split to what the nester can actually place, not to the sheet', () => {
  // The band between "not long enough to split" and "too long to nest" is where
  // parts vanish without a word: the packer keeps a margin, dilates by the
  // cutting gap, and rasterises. A panel sized to the bare sheet fails all three.
  const usable = usableStock({ sheetLength: 96, sheetWidth: 48 });
  assert.ok(usable.length < 96 - 2, `usable length ${usable.length} does not allow for the gap`);

  const p = makeProject();
  for (const scale of scaleSteps(0.8, 1.4, 0.05)) {
    const r = evaluateScale(p, OPTS, scale);
    assert.equal(r.oversize, 0,
      `x${scale}: ${r.oversize} part(s) too big to nest — the split threshold and the `
      + `nester disagree again`);
  }
});

// ─── what the BOAT becomes, not what the drawing becomes ──────────────────
test('displacement goes as the cube and thickness as k^1.5', async () => {
  const { scantlings } = await import('../js/scalesweep.js');
  for (const k of [0.7, 0.8, 1.25, 1.3]) {
    const r = scantlings(k, { refScale: 1, plankThickness: 0.375 });
    assert.ok(Math.abs(r.displacement - k ** 3) < 1e-9, `displacement at ${k}`);
    assert.ok(Math.abs(r.area - k ** 2) < 1e-9, `area at ${k}`);
    assert.ok(Math.abs(r.thickness - 0.375 * k ** 1.5) < 1e-9, `thickness at ${k}`);
    // The point of the whole exercise: thickness grows FASTER than length, so
    // a geometrically scaled panel is under-built going up and over-built
    // coming down.
    if (k > 1) assert.ok(r.thickness > 0.375 * k, `x${k} geometric scaling under-builds`);
    if (k < 1) assert.ok(r.thickness < 0.375 * k, `x${k} could go thinner still`);
  }
});

test('the suggested ply is one you can actually buy', async () => {
  const { scantlings, nearestPly, PLY_INCH, PLY_MM } = await import('../js/scalesweep.js');
  const inches = new Set(PLY_INCH.map((r) => r[0]));
  for (const k of [0.6, 0.8, 1, 1.3, 1.6]) {
    const r = scantlings(k, { refScale: 1, plankThickness: 0.375 });
    assert.ok(inches.has(r.ply[0]), `x${k} suggested ${r.ply[1]}, which is not a stock size`);
  }
  assert.equal(scantlings(0.8, { refScale: 1, plankThickness: 0.375 }).ply[1], '1/4"');
  assert.equal(scantlings(1, { refScale: 1, plankThickness: 0.375 }).ply[1], '3/8"');
  assert.equal(scantlings(1.3, { refScale: 1, plankThickness: 0.375 }).ply[1], '1/2"');

  // Metric plans get metric sheets.
  const mm = new Set(PLY_MM.map((r) => r[1]));
  assert.ok(mm.has(scantlings(1.3, { refScale: 1, plankThickness: 0.375, metric: true }).ply[1]));

  // Chosen by ratio, not difference — an eighth of an inch means something very
  // different at 1/8" than it does at 3/4".
  assert.equal(nearestPly(0.26)[1], '1/4"');
  assert.equal(nearestPly(0.13)[1], '1/8"');
});

test('the reference is where you are now, not where the drawing was', async () => {
  const { scantlings } = await import('../js/scalesweep.js');
  // Someone already building at x1.3 in 1/2" asks about x1.3: nothing changes.
  const same = scantlings(1.3, { refScale: 1.3, plankThickness: 0.5 });
  assert.ok(Math.abs(same.displacement - 1) < 1e-9);
  assert.ok(Math.abs(same.thickness - 0.5) < 1e-9);
  // And going back down to the drawn size halves the boat again.
  const back = scantlings(1, { refScale: 1.3, plankThickness: 0.5 });
  assert.ok(back.displacement < 0.5, `${back.displacement}`);
  assert.ok(back.thickness < 0.5);
});

test('a row carries its scantlings alongside its sheet count', () => {
  const p = makeProject();
  const r = evaluateScale(p, { ...OPTS, plankThickness: 0.375 }, 1.3);
  assert.ok(Math.abs(r.displacement - 1.3 ** 3) < 1e-9);
  assert.ok(r.ply && r.ply[1], 'no ply suggestion on the row');
  assert.ok(r.sheets > 0);
});
