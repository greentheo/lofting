// A raked transom's true shape is longer than the plan shows. The test builds a
// transom whose rake is known exactly, so the expanded height can be checked
// against trigonometry rather than against another guess.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { expandTransom, deriveTransomEdge } from '../js/transom.js';

const px = (X, H) => [X, 1000 - H];
const pxPlan = (X, B) => [X, 2000 - B];
const cal = () => new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
const calPlan = () => new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });

/**
 * A transom raking aft by `rakeDeg`, running from the keel at z=4 up to the
 * sheer at z=28, with a half-breadth that tapers from 10 to 22.
 */
function makeProject(rakeDeg = 20) {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = cal();
  plan.calibration = calPlan();
  p.setStations([{ name: '0', x: 0 }, { name: '1', x: 24 }]);

  const z0 = 4, z1 = 28;
  const tan = Math.tan(rakeDeg * Math.PI / 180);
  const xAt = (z) => (z - z0) * tan;              // leans aft as it rises
  const yAt = (z) => 10 + 12 * ((z - z0) / (z1 - z0));

  const zs = Array.from({ length: 9 }, (_, i) => z0 + (i * (z1 - z0)) / 8);
  Object.assign(p.addCurve(prof.id, 'Transom'), { points: zs.map((z) => px(xAt(z), z)) });
  Object.assign(p.addCurve(plan.id, 'Transom'), { points: zs.map((z) => pxPlan(xAt(z), yAt(z))) });
  return { p, z0, z1, tan, yAt };
}

test('the expanded transom is longer than the plan shows, by exactly the rake', () => {
  const rake = 20;
  const { p, z0, z1 } = makeProject(rake);
  const t = expandTransom(p, { scale: 1 });
  assert.ok(t, 'a transom traced in both views should expand');

  const projected = z1 - z0;                                   // what the plan shows
  const trueLen = projected / Math.cos(rake * Math.PI / 180);   // what it really is
  assert.ok(Math.abs(t.projectedHeight - projected) < 1e-6, `projected ${t.projectedHeight}`);
  assert.ok(Math.abs(t.height - trueLen) < 0.02, `expanded ${t.height} vs ${trueLen}`);
  assert.ok(t.height > t.projectedHeight, 'expanding must lengthen, never shorten');
  assert.ok(Math.abs(t.rakeDeg - rake) < 0.5, `rake read as ${t.rakeDeg}`);
});

test('a plumb transom expands to exactly its projected height', () => {
  const { p, z0, z1 } = makeProject(0);
  const t = expandTransom(p, { scale: 1 });
  assert.ok(Math.abs(t.height - (z1 - z0)) < 1e-6, `plumb transom changed length: ${t.height}`);
  assert.ok(Math.abs(t.rakeDeg) < 0.5);
  assert.deepEqual(t.warnings, [], 'nothing to warn about when there is no rake');
});

test('more rake means more discrepancy', () => {
  const h = (r) => expandTransom(makeProject(r).p, { scale: 1 }).height;
  const a = h(5), b = h(20), c = h(35);
  assert.ok(a < b && b < c, `expected increasing: ${[a, b, c]}`);
});

test('the expanded outline is symmetric and carries the true half-breadths', () => {
  const { p, yAt, z1 } = makeProject(20);
  const t = expandTransom(p, { scale: 1 });
  const us = t.outline.map((q) => q.u);
  assert.ok(Math.abs(Math.min(...us) + Math.max(...us)) < 1e-9, 'not symmetric about the centreline');
  assert.ok(Math.abs(t.width - yAt(z1) * 2) < 0.2, `width ${t.width} vs ${yAt(z1) * 2}`);
  // Widths come from the plan view unchanged - only the vertical is expanded.
  assert.ok(Math.abs(Math.max(...us) - yAt(z1)) < 0.2);
});

test('a raked transom says plainly that the drawing understates it', () => {
  const t = expandTransom(makeProject(25).p, { scale: 1 });
  assert.ok(t.warnings.some((w) => /taller than the drawing shows/.test(w)), t.warnings.join(' | '));
  assert.ok(t.warnings.some((w) => /come up short/.test(w)));
});

test('with nothing to derive from, it says what has to reach the transom', () => {
  const { p } = makeProject(20);
  const plan = p.views[1];
  for (const c of p.curvesFor(plan.id)) p.removeCurve(c.id);
  const t = expandTransom(p, { scale: 1 });
  assert.equal(t.points.length, 0);
  assert.ok(t.warnings.some((w) => /sheer and the chine/.test(w)), t.warnings.join(' | '));
});

test('no transom at all is not an error, just nothing', () => {
  const { p } = makeProject(20);
  for (const v of p.views) for (const c of p.curvesFor(v.id)) p.removeCurve(c.id);
  assert.equal(expandTransom(p, { scale: 1 }), null);
});

test('scale carries through to the expanded shape', () => {
  const { p } = makeProject(20);
  const one = expandTransom(p, { scale: 1 });
  const two = expandTransom(p, { scale: 2 });
  assert.ok(Math.abs(two.height - one.height * 2) < 1e-6);
  assert.ok(Math.abs(two.width - one.width * 2) < 1e-6);
});

// ─── deriving the transom instead of tracing it ───────────────────────────
// A transom is a station like any other, just tilted. So it can be derived the
// same way a section is — which matters practically, because on the plan view
// the transom crosses every other line on the sheet and is the single hardest
// thing there to trace cleanly.

const SHEER = { z: (x) => 28 + 0.02 * x, y: (x) => 20 + 0.05 * x };
const CHINE = { z: (x) => 6 + 0.01 * x, y: (x) => 14 + 0.04 * x };
const KEEL = { z: (x) => 4 + 0.005 * x, y: () => 0 };

/** A hull with a transom line in the PROFILE only — no plan-view transom. */
function makeHull(rakeDeg = 20) {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = cal();
  plan.calibration = calPlan();
  p.setStations(Array.from({ length: 5 }, (_, i) => ({ name: String(i), x: i * 30 })));

  const xs = Array.from({ length: 9 }, (_, i) => i * 15);
  for (const [name, c] of [['Sheer', SHEER], ['Chine', CHINE], ['Keel / rabbet', KEEL]]) {
    Object.assign(p.addCurve(prof.id, name), { points: xs.map((x) => px(x, c.z(x))) });
    if (name !== 'Keel / rabbet') {
      Object.assign(p.addCurve(plan.id, name), { points: xs.map((x) => pxPlan(x, c.y(x))) });
    }
  }
  // The transom plane, leaning aft as it rises, crossing the hull near x = 0.
  const tan = Math.tan(rakeDeg * Math.PI / 180);
  const xAt = (z) => (z - 4) * tan;
  const zs = Array.from({ length: 9 }, (_, i) => 4 + i * 3);
  Object.assign(p.addCurve(prof.id, 'Transom'), { points: zs.map((z) => px(xAt(z), z)) });
  return { p, xAt, tan };
}

/** Where a hull curve's profile crosses the transom line, solved directly. */
function crossing(curve, xAt) {
  let lo = -20, hi = 60;                       // f(x) = z_curve(x) - z_transom(x)
  const f = (x) => curve.z(x) - solveZ(xAt, x);
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(lo) * f(mid) <= 0) hi = mid; else lo = mid;
  }
  const x = (lo + hi) / 2;
  return { x, z: curve.z(x), y: curve.y(x) };
}

/** The transom's height at a given x — the inverse of xAt. */
function solveZ(xAt, x) {
  let lo = -50, hi = 200;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (xAt(mid) >= x) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

test('the transom is derived from the profile line and the hull', () => {
  const { p, xAt } = makeHull(20);
  const { points, warnings } = deriveTransomEdge(p, { scale: 1 });
  assert.deepEqual(warnings, [], 'a fully traced hull should derive cleanly');
  assert.equal(points.length, 3, 'one point per curve that reaches the transom');

  for (const [name, curve] of [['Sheer', SHEER], ['Chine', CHINE], ['Keel / rabbet', KEEL]]) {
    const got = points.find((q) => q.label === name);
    assert.ok(got, `${name} gave no point on the transom`);
    const want = crossing(curve, xAt);
    assert.ok(Math.abs(got.z - want.z) < 0.15, `${name} height ${got.z} vs ${want.z}`);
    assert.ok(Math.abs(got.y - want.y) < 0.15, `${name} half-breadth ${got.y} vs ${want.y}`);
  }
  // Ordered from the centreline outward and upward, like any section.
  assert.equal(points[0].label, 'Keel / rabbet');
  assert.equal(points.at(-1).label, 'Sheer');
  assert.ok(points.find((q) => q.label === 'Chine').knuckle, 'the chine is a hard corner');
});

test('a derived transom expands by the rake, exactly as a traced one does', () => {
  for (const rake of [0, 15, 30]) {
    const { p } = makeHull(rake);
    const t = expandTransom(p, { scale: 1 });
    assert.ok(t.derived, `rake ${rake}: should have been derived, not traced`);
    assert.equal(t.how, 'derived from the hull');
    const ratio = t.height / t.projectedHeight;
    assert.ok(Math.abs(ratio - 1 / Math.cos(rake * Math.PI / 180)) < 0.02,
      `rake ${rake}: expanded by ${ratio.toFixed(4)}`);
    assert.ok(t.outline.length >= 6, `rake ${rake}: no outline`);
    const us = t.outline.map((q) => q.u);
    assert.ok(Math.abs(Math.min(...us) + Math.max(...us)) < 1e-9, 'not symmetric');
  }
});

test('a traced plan transom still wins, so existing projects are unchanged', () => {
  const { p } = makeProject(20);
  const t = expandTransom(p, { scale: 1 });
  assert.equal(t.derived, false);
  assert.equal(t.how, 'traced in both views');
});

test('no transom line in the profile means no transom, and that is fine', () => {
  // A double-ender. Nothing to switch off — the absence IS the answer.
  const { p } = makeHull(20);
  for (const c of p.curvesFor(p.views[0].id)) if (/transom/i.test(c.name)) p.removeCurve(c.id);
  assert.equal(expandTransom(p, { scale: 1 }), null);
  assert.deepEqual(deriveTransomEdge(p, { scale: 1 }), { points: [], warnings: [] });
});

test('a curve stopping a hair short of the transom still gives its point', () => {
  // The real case that found this: the sheer's aft end landed a tenth of an
  // inch BELOW the top of the transom line, so the two never crossed and the
  // transom silently lost its top corner — 6" short, with no warning.
  const { p, xAt } = makeHull(20);
  const prof = p.views[0];
  const sheer = p.curvesFor(prof.id).find((c) => c.name === 'Sheer');
  const meet = crossing(SHEER, xAt).x;

  const from = (x0) => Array.from({ length: 9 }, (_, i) => x0 + i * 15)
    .map((x) => px(x, SHEER.z(x)));

  // Stopping an inch short of the crossing: still found, and no complaint.
  sheer.points = from(meet + 1);
  const close = deriveTransomEdge(p, { scale: 1 });
  assert.deepEqual(close.warnings, []);
  const got = close.points.find((q) => q.label === 'Sheer');
  assert.ok(got, 'the sheer was dropped for stopping an inch short');
  assert.ok(Math.abs(got.z - SHEER.z(meet)) < 0.4, `sheer landed at ${got.z}`);

  // Stopping a foot short is a real gap, and has to be reported rather than
  // quietly leaving the transom with no top.
  sheer.points = from(meet + 12);
  const far = deriveTransomEdge(p, { scale: 1 });
  assert.ok(!far.points.some((q) => q.label === 'Sheer'));
  assert.ok(far.warnings.some((w) => /Sheer/.test(w)), far.warnings.join(' | '));
});

// ─── the end sections must be the same kind of thing as a station ─────────
// transom.js once kept its own private copy of "what is a chine". When the
// vocabulary moved to cover laps and lands, and again when curves gained an
// explicit flag, that copy went stale — so a hull whose landings were named
// LAP got four regions at every station and one at the transom, the region
// counts disagreed, and planking bailed out entirely with a message about
// chines. Two places deciding one thing.
test('a plank edge means the same on the transom as at any station', async () => {
  const { landingFor } = await import('../js/sections.js');
  const { p } = makeHull(20);
  const prof = p.views[0], plan = p.views[1];

  // Rename the chine the way a lapstrake plan does, and mark a second landing
  // whose name says nothing at all.
  for (const v of [prof, plan]) {
    const c = p.curvesFor(v.id).find((q) => q.name === 'Chine');
    if (c) c.name = '1st LAP';
  }
  const { points } = deriveTransomEdge(p, { scale: 1 });
  const lap = points.find((q) => q.label === '1st LAP');
  assert.ok(lap, 'the lap gave no point on the transom');
  assert.equal(lap.knuckle, landingFor('1st LAP'),
    'the transom disagreed with sections.js about what a landing is');
  assert.equal(lap.knuckle, true, 'a LAP is a plank edge');
});

test('a timber on the hull is left out of the transom too', async () => {
  const { p } = makeHull(20);
  const prof = p.views[0];
  // An external keel: an inch under the rabbet, running the length of the boat,
  // and still within reach of the transom line.
  const keel = Object.assign(p.addCurve(prof.id, 'Outer keel'),
    { points: Array.from({ length: 9 }, (_, i) => px(i * 15, KEEL.z(i * 15) - 1)) });

  const lowest = () => deriveTransomEdge(p, { scale: 1 }).points[0].label;
  assert.equal(lowest(), 'Outer keel', 'unmarked it drags the transom down to itself');
  keel.structure = true;
  assert.notEqual(lowest(), 'Outer keel', 'marked, the transom is the hull again');
  assert.deepEqual(deriveTransomEdge(p, { scale: 1 }).warnings, [],
    'and it is not complained about for failing to reach the transom');
});
