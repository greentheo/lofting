// The centreline timbers carry the ROCKER — a flat-bottomed hull is flat
// athwartships and still curves fore and aft, and that curve is the keel.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { timberFromCurve, splitTimber, backboneParts } from '../js/backbone.js';
import { strongbackTable, moldSetupNotes } from '../js/setup.js';

const SPAN = 192;
const ST = Array.from({ length: 9 }, (_, i) => (i * SPAN) / 8);
const px = (X, H) => [X, 1000 - H];
const pxPlan = (X, B) => [X, 2000 - B];
const cal = () => new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
const calPlan = () => new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });

// Rocker: the keel rises 4in from midships to the ends.
const rocker = (x) => 6 + 4 * ((x - SPAN / 2) / (SPAN / 2)) ** 2;

function makeProject() {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = cal();
  plan.calibration = calPlan();
  p.setStations(ST.map((x, i) => ({ name: String(i), x })));
  const t = (v, n, f, m) => Object.assign(p.addCurve(v.id, n), { points: ST.map((x) => m(x, f(x))) });
  t(prof, 'Keel / rabbet', rocker, px);
  t(prof, 'Chine', (x) => rocker(x) + 0.01, px);            // flat bottom: chine at keel height
  t(prof, 'Sheer', (x) => 26 + 10 * ((x - SPAN / 2) / (SPAN / 2)) ** 2, px);
  t(plan, 'Chine', (x) => 22 * Math.sin(Math.PI * (x / SPAN)) + 1, pxPlan);
  t(plan, 'Sheer', (x) => 30 * Math.sin(Math.PI * (x / SPAN)) + 1, pxPlan);
  return p;
}

test('a traced line becomes a machinable timber of the given thickness', () => {
  const curve = [{ x: 0, y: 10 }, { x: 50, y: 10 }, { x: 100, y: 10 }];  // dead straight
  const t = timberFromCurve(curve, 0.75, true);
  assert.ok(Math.abs(t.length - 100) < 1e-6);
  assert.ok(Math.abs(t.width - 0.75) < 1e-6, `a straight timber should be exactly its thickness, got ${t.width}`);
  assert.equal(t.outline.length, 6, 'one edge out, the other back');
});

test('the keel keeps its rocker — the timber is thickness PLUS the curve', () => {
  const p = makeProject();
  const [keel] = backboneParts(p, { scale: 1, thickness: 0.75, maxLength: 400 });
  assert.ok(keel, 'no keel timber produced');
  assert.equal(keel.key, 'keel');
  const rise = rocker(0) - rocker(SPAN / 2);            // 4in of rocker
  const piece = keel.pieces[0];
  assert.ok(piece.width > rise, `width ${piece.width} should exceed the ${rise}" of rocker`);
  assert.ok(piece.width < rise + 1.2, 'and not by much more than the thickness');
});

test('a timber longer than the stock is split at stations', () => {
  const p = makeProject();
  const [keel] = backboneParts(p, { scale: 1, thickness: 0.75, maxLength: 94 });
  assert.ok(keel.pieces.length > 1, `a ${SPAN}" keel must be split to fit 94"`);
  for (const piece of keel.pieces) {
    assert.ok(piece.length <= 94 + 1e-6, `piece is ${piece.length}" long`);
    assert.ok(piece.marks.length >= 1, 'every piece needs station marks to line it up');
  }
  const names = p.stations.map((s) => String(s.name));
  assert.ok(names.includes(String(keel.pieces[0].fromStation)));
});

test('a timber that fits inside one bay is still produced', () => {
  // A stem living between the last two stations: it has only one station inside
  // it, which must not stop it existing.
  const p = makeProject();
  const prof = p.views[0];
  Object.assign(p.addCurve(prof.id, 'Stem'),
    { points: [[SPAN - 20, 1000 - 10], [SPAN - 8, 1000 - 26], [SPAN, 1000 - 40]] });
  const parts = backboneParts(p, { scale: 1, thickness: 0.75, maxLength: 94 });
  const stem = parts.find((x) => x.key === 'stem');
  assert.ok(stem, 'the stem should be produced even inside a single bay');
  assert.equal(stem.pieces.length, 1);
});

test('scale carries through the timber', () => {
  const p = makeProject();
  const one = backboneParts(p, { scale: 1, thickness: 0.75, maxLength: 400 })[0].pieces[0];
  const two = backboneParts(p, { scale: 2, thickness: 0.75, maxLength: 800 })[0].pieces[0];
  assert.ok(Math.abs(two.length - one.length * 2) < 1e-6);
});

// ─── strongback ───────────────────────────────────────────────────────────
test('setup heights invert the boat: the sheer becomes the lowest edge', () => {
  const p = makeProject();
  const t = strongbackTable(p, { scale: 1 });
  assert.ok(t.rows.length >= 5);
  for (const r of t.rows) {
    assert.ok(r.sheerZ > r.keelZ, 'the sheer is above the keel on the drawing');
    assert.ok(Math.abs(r.legLength - (t.setupHeight - r.sheerZ)) < 1e-9,
      `the legs reach from the strongback to the mould's lowest edge, which is the sheer`);
    assert.ok(r.keelAbove > r.legLength, 'inverted, the keel is the highest point');
    assert.ok(Math.abs(r.depth - (r.sheerZ - r.keelZ)) < 1e-9);
  }
});

test('the chosen setup height clears the deepest mould', () => {
  const t = strongbackTable(makeProject(), { scale: 1 });
  assert.ok(t.chosen);
  assert.ok(t.setupHeight > t.deepest, `${t.setupHeight} does not clear ${t.deepest}`);
  assert.deepEqual(t.warnings, []);
  assert.ok(t.rows.every((r) => r.legLength > 0), 'no mould may need a negative leg');
});

test('a setup height that would bury a mould is refused, not silently used', () => {
  const t = strongbackTable(makeProject(), { scale: 1, setupHeight: 10 });
  assert.equal(t.setupHeight, 10);
  assert.ok(t.warnings.some((w) => /run into the strongback/.test(w)), t.warnings.join(' | '));
});

test('the figures printed on a mould are the ones needed at the bench', () => {
  const t = strongbackTable(makeProject(), { scale: 1 });
  const notes = moldSetupNotes(t.rows[2], (v) => `${v.toFixed(1)}"`);
  assert.match(notes[0], /^STN /);
  assert.ok(notes.some((n) => /sheer/.test(n) && /keel/.test(n)));
  assert.ok(notes.some((n) => /leg .* to strongback/.test(n)));
});
