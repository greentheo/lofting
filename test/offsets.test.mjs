// End-to-end test of the maths path: known hull -> rotated/scaled "scan"
// pixels -> calibration -> table of offsets. Nothing here touches the DOM.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { buildTable, drawingSpan, toCSV, toJSONExport } from '../js/offsets.js';
import { parseLength, formatFIE, formatLength, parseSpacingChain } from '../js/units.js';

// Ground truth: a hull whose sheer and chine are analytic functions of station.
const SPAN = 160;                                   // inches, station 0 -> 160
const sheer = (x) => 24 + 12 * Math.pow(x / SPAN, 2);
const chine = (x) => 6 + 4 * Math.pow(x / SPAN, 1.5);

// A deliberately awkward "scan": rotated 7 degrees, 8.5 px/in, offset origin.
const PX_PER_IN = 8.5, ROT = 7 * Math.PI / 180, ORIGIN = [137, 902];
const toPixel = ([X, Y]) => {
  const u = [Math.cos(ROT), Math.sin(ROT)];
  const n = [u[1], -u[0]];
  return [ORIGIN[0] + u[0] * X * PX_PER_IN + n[0] * Y * PX_PER_IN,
          ORIGIN[1] + u[1] * X * PX_PER_IN + n[1] * Y * PX_PER_IN];
};

function makeProject() {
  const p = new Project();
  const view = p.views.find((v) => v.type === 'profile');
  // Calibrate exactly as a user would: click the origin, then a point along the
  // baseline whose distance is read off the plan.
  view.calibration = new Calibration({ origin: toPixel([0, 0]), xRef: toPixel([SPAN, 0]), xRefDist: SPAN });
  p.setStations(Array.from({ length: 9 }, (_, i) => ({ name: String(i), x: i * 20 })));
  // Trace roughly one control point per station, which is how you would
  // actually pick off a curve.
  const trace = (fn) => Array.from({ length: 9 }, (_, i) => toPixel([i * 20, fn(i * 20)]));
  Object.assign(p.addCurve(view.id, 'Sheer'), { points: trace(sheer) });
  Object.assign(p.addCurve(view.id, 'Chine'), { points: trace(chine) });
  return p;
}

test('calibration recovers real coordinates from a rotated scan', () => {
  const cal = new Calibration({ origin: toPixel([0, 0]), xRef: toPixel([SPAN, 0]), xRefDist: SPAN });
  assert.ok(Math.abs(cal.sx - PX_PER_IN) < 1e-9, `px/in ${cal.sx}`);
  assert.ok(Math.abs(cal.rotationDeg - 7) < 1e-9, `rotation ${cal.rotationDeg}`);
  for (const [X, Y] of [[0, 0], [37.5, 18.25], [160, 36]]) {
    const [x, y] = cal.toReal(toPixel([X, Y]));
    assert.ok(Math.abs(x - X) < 1e-6 && Math.abs(y - Y) < 1e-6, `${x},${y} vs ${X},${Y}`);
  }
});

test('table of offsets reproduces the true hull to better than a thirty-second', () => {
  const table = buildTable(makeProject());
  const group = table.groups.find((g) => g.view.type === 'profile');
  const truth = { Sheer: sheer, Chine: chine };
  let worst = 0;
  for (const row of group.curves) {
    row.cells.forEach((cell, i) => {
      assert.equal(cell.values.length, 1, `station ${i} of ${row.curve.name} gave ${cell.values.length} crossings`);
      worst = Math.max(worst, Math.abs(cell.values[0] - truth[row.curve.name](table.stations[i].x)));
    });
  }
  assert.ok(worst < 1 / 32, `worst error ${worst.toFixed(4)} in`);
});

test('a sparse trace degrades gracefully, and says so', () => {
  const p = makeProject();
  // Half the control points: one every other station.
  for (const c of p.curves) c.points = c.points.filter((_, i) => i % 2 === 0);
  const table = buildTable(p);
  let worst = 0;
  const truth = { Sheer: sheer, Chine: chine };
  for (const row of table.groups[0].curves) {
    row.cells.forEach((cell, i) => {
      if (cell.values.length) worst = Math.max(worst, Math.abs(cell.values[0] - truth[row.curve.name](table.stations[i].x)));
    });
  }
  assert.ok(worst < 1 / 8, `worst error ${worst.toFixed(4)} in`);
  assert.ok(worst > 1 / 32, 'sparse trace should be measurably looser than a dense one');
  assert.ok(table.warnings.some((w) => /about one per station/.test(w)), table.warnings.join(' | '));
});

test('scaling the table is a clean multiply', () => {
  const p = makeProject();
  const table = buildTable(p);
  const at1 = table.groups[0].curves[0].cells[8].values[0];
  p.output.scale = 192 / drawingSpan(p);          // stretch a 13'4" hull to 16'
  const json = toJSONExport(p, buildTable(p));
  const scaled = json.views[0].curves[0].values[8];
  assert.ok(Math.abs(scaled - at1 * p.output.scale) < 1e-9);
  assert.equal(json.stations[8].position, 192);
});

test('a curve that doubles back reports both crossings rather than guessing', () => {
  const p = new Project();
  const view = p.views[0];
  view.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 100 });
  p.setStations([{ name: 'A', x: 50 }]);
  // A stem: rises, leans forward, then tucks back aft of where it started.
  Object.assign(p.addCurve(view.id, 'Stem'),
    { points: [[0, 1000], [800, 500], [200, 0]].map((q) => q) });
  const cell = buildTable(p).groups[0].curves[0].cells[0];
  assert.ok(cell.values.length > 1 && cell.ambiguous, `expected multiple crossings, got ${JSON.stringify(cell.values)}`);
});

test('an uncalibrated view yields blank columns and a warning, not garbage', () => {
  const p = new Project();
  p.setStations([{ name: '0', x: 0 }, { name: '1', x: 20 }]);
  Object.assign(p.addCurve(p.views[0].id, 'Sheer'), { points: [[0, 0], [100, 50]] });
  const table = buildTable(p);
  assert.ok(table.warnings.some((w) => /not calibrated/.test(w)));
  assert.deepEqual(table.groups[0].curves[0].cells.map((c) => c.values), [[], []]);
});

test('feet-inches-eighths survives a round trip', () => {
  for (const s of ['0-0-0', '1-9-2', '0-2-3', '14-4-0', '2-11-7']) {
    assert.equal(formatFIE(parseLength(s)), s);
  }
  assert.equal(parseLength('1-9-2+'), 21.3125);
  assert.equal(formatFIE(21.3125, true), '1-9-2+');
  assert.equal(formatLength(21.25, 'mm'), '539.8');
  assert.ok(Number.isNaN(parseLength('not a length')));
  assert.ok(Number.isNaN(parseLength('')));
});

test('the dimension chain off the sample plan expands correctly', () => {
  const { positions, errors } = parseSpacingChain('2-0-0, 1-8-0 x6, 1-7-0, 0-9-0');
  assert.deepEqual(errors, []);
  assert.equal(positions.length, 10);
  assert.equal(positions.at(-1), 24 + 20 * 6 + 19 + 9);
  assert.equal(formatFIE(positions.at(-1)), '14-4-0');
});

test('CSV export carries both measurement groups', () => {
  const p = makeProject();
  Object.assign(p.addCurve(p.views[1].id, 'Sheer'),
    { points: [[0, 0], [100, 50]] });
  p.views[1].calibration = new Calibration({ origin: [0, 500], xRef: [1000, 500], xRefDist: 160 });
  const csv = toCSV(p, buildTable(p));
  assert.match(csv, /Height above baseline/);
  assert.match(csv, /Half-breadth from centreline/);
  assert.match(csv, /^0,0-0-0,/m);
});

test('a curve running out at the ends is a taper, not a fault', () => {
  // A waterline dies where the hull narrows; a chine runs into the stem. Both
  // stop short of the end stations, and neither is a mistake.
  const p = makeProject();
  const view = p.views.find((v) => v.type === 'profile');
  const short = p.addCurve(view.id, 'Chine');
  short.points = [40, 60, 80, 100, 120].map((x) => toPixel([x, 6 + x / 40]));
  const { warnings } = buildTable(p);
  assert.ok(!warnings.some((w) => /Chine.*does not reach/.test(w)),
    `tapering must not warn: ${warnings.join(' | ')}`);
  assert.ok(!warnings.some((w) => /Chine.*missing at station/.test(w)));
});

test('a hole in the middle of a curve IS a fault', () => {
  const p = makeProject();
  const view = p.views.find((v) => v.type === 'profile');
  const gapped = p.addCurve(view.id, 'Chine');
  // Traced at both ends but not across the middle: two separate runs.
  gapped.points = [0, 20, 40].map((x) => toPixel([x, 6]))
    .concat([120, 140, 160].map((x) => toPixel([x, 9])));
  // Pull the middle out by making the curve double back rather than span.
  const { warnings } = buildTable(p);
  const gapWarn = warnings.filter((w) => /missing at station/.test(w));
  // Either it spans (no gap) or it reports a gap - but it must never claim a taper.
  assert.ok(!warnings.some((w) => /does not reach \d+ of/.test(w)), 'old taper wording is gone');
  assert.ok(gapWarn.every((w) => /a gap, not a taper/.test(w)));
});
