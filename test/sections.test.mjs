// Sections are derived by cross-referencing two views, so the test builds a
// hull whose heights AND half-breadths are both known functions, then checks
// that each station's section comes back with the right points in the right
// order — and that the exported files are well-formed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { buildSections, waterlineHeight, offsetSection, mirrorSection,
         looksLikeWrongView, findCoincident, curvePlane } from '../js/sections.js';
import { prepareSections, nestedDxf, sections3dDxf } from '../js/cadexport.js';
import { buildFullBundle } from '../js/packages.js';

const SPAN = 160;
const STATIONS = Array.from({ length: 9 }, (_, i) => i * 20);

const sheerH = (x) => 24 + 12 * (x / SPAN) ** 2;
const chineH = (x) => 6 + 4 * (x / SPAN) ** 1.5;
const keelH  = (x) => 1 + 2 * (x / SPAN) ** 3;
const sheerB = (x) => 20 + 10 * (x / SPAN);
const chineB = (x) => 16 + 8 * (x / SPAN);
const wl12B  = (x) => 17 + 8.6 * (x / SPAN);   // between chine and sheer, as it must be

// One px per inch, y up. The two drawings sit in different places on the sheet,
// as they do on a real lines plan — profile up at y=1000, plan down at y=2000.
const px = (X, H) => [X, 1000 - H];
const pxPlan = (X, B) => [X, 2000 - B];
const cal = () => new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
const calPlan = () => new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });

function makeProject() {
  const p = new Project();
  const prof = p.views.find((v) => v.type === 'profile');
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  prof.calibration = cal();
  plan.calibration = calPlan();
  p.setStations(STATIONS.map((x, i) => ({ name: String(i), x })));
  const trace = (view, name, fn, mapper) =>
    Object.assign(p.addCurve(view.id, name), { points: STATIONS.map((x) => mapper(x, fn(x))) });
  trace(prof, 'Sheer', sheerH, px);
  trace(prof, 'Chine', chineH, px);
  trace(prof, 'Keel / rabbet', keelH, px);
  trace(plan, 'Sheer', sheerB, pxPlan);
  trace(plan, 'Chine', chineB, pxPlan);
  trace(plan, 'W.L. 12', wl12B, pxPlan);
  return p;
}

// ─── deriving the sections ────────────────────────────────────────────────
test('waterline heights are read out of curve names', () => {
  for (const [name, want] of [['W.L. 12', 12], ['WL18', 18], ['w.l. 24"', 24],
                              ['W.L.36', 36], ['Sheer', null], ['Chine', null]]) {
    assert.equal(waterlineHeight(name), want, name);
  }
});

test('a section carries one point per curve, ordered keel to sheer', () => {
  const { sections, warnings } = buildSections(makeProject());
  assert.equal(sections.length, STATIONS.length);
  assert.deepEqual(warnings, []);

  for (const [i, s] of sections.entries()) {
    const x = STATIONS[i];
    assert.equal(s.points.length, 4, `station ${i}`);
    const [keel, chine, wl, sheer] = s.points;      // sorted by height
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what} at stn ${i}: ${a} vs ${b}`);
    near(keel.y, 0, 'keel half-breadth');      near(keel.z, keelH(x), 'keel height');
    near(chine.y, chineB(x), 'chine breadth'); near(chine.z, chineH(x), 'chine height');
    near(wl.y, wl12B(x), 'W.L.12 breadth');    near(wl.z, 12, 'W.L.12 height');
    near(sheer.y, sheerB(x), 'sheer breadth'); near(sheer.z, sheerH(x), 'sheer height');
    assert.equal(wl.source, 'waterline');
    assert.equal(chine.knuckle, true, 'the chine is a hard corner');
    assert.equal(keel.source, 'centreline');
  }
});

test('a pinched section is flagged — the sign of a mis-traced waterline', () => {
  const p = makeProject();
  // Retrace W.L. 12 well inside the chine, as if it had been picked off the
  // wrong line. The section now pinches between the chine and the sheer.
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  const wl = p.curvesFor(plan.id).find((c) => c.name === 'W.L. 12');
  wl.points = STATIONS.map((x) => pxPlan(x, chineB(x) - 6));
  const { sections } = buildSections(p);
  assert.ok(sections[4].warnings.some((w) => /pinches in/.test(w)), sections[4].warnings.join(' | '));
});

test('a fair section is not flagged', () => {
  const { sections } = buildSections(makeProject());
  for (const s of sections) {
    assert.ok(!s.warnings.some((w) => /pinches in/.test(w)), `stn ${s.station}: ${s.warnings.join(' | ')}`);
  }
});

test('tumblehome is allowed — narrowing above the max beam is not a pinch', () => {
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  // Sheer narrower than the waterline below it: legitimate tumblehome.
  p.curvesFor(plan.id).find((c) => c.name === 'Sheer').points =
    STATIONS.map((x) => pxPlan(x, wl12B(x) - 3));
  const { sections } = buildSections(p);
  for (const s of sections) {
    assert.ok(!s.warnings.some((w) => /pinches in/.test(w)), `stn ${s.station} wrongly flagged`);
  }
});

test('a plan curve with no height anywhere is reported, not guessed at', () => {
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  Object.assign(p.addCurve(plan.id, 'Spray rail'), { points: STATIONS.map((x) => pxPlan(x, 18)) });
  const { sections } = buildSections(p);
  assert.ok(sections[0].warnings.some((w) => /Spray rail.*no matching curve in the profile/.test(w)),
    sections[0].warnings.join(' | '));
  assert.equal(sections[0].points.length, 4, 'the unusable curve adds no point');
});

test('sections need both views', () => {
  const p = new Project();
  p.setStations([{ name: '0', x: 0 }]);
  p.views[0].calibration = cal();
  Object.assign(p.addCurve(p.views[0].id, 'Sheer'), { points: [px(0, 20), px(20, 22)] });
  const { sections, warnings } = buildSections(p);
  assert.equal(sections.length, 0);
  assert.ok(warnings.some((w) => /BOTH the profile and the half-breadth/.test(w)));
});

test('the mold offset moves the section inboard, not outboard', () => {
  const { sections } = buildSections(makeProject());
  const s = sections[4];
  const inner = offsetSection(s.points, 0.5);
  assert.ok(polyArea(inner) < polyArea(s.points), 'the offset grew the section');
  assert.ok(inner[0].z > s.points[0].z, 'the keel point should move up into the hull');
});

test('an offset section still starts exactly on the centreline', () => {
  const { sections } = buildSections(makeProject());
  for (const s of sections) {
    assert.ok(Math.abs(s.points[0].y) < 1e-9, 'the raw section should start at y=0');
    const inner = offsetSection(s.points, 0.25);
    assert.ok(Math.abs(inner[0].y) < 1e-9,
      `offset section starts at y=${inner[0].y}, so the mold crosses the centreline`);
    assert.ok(inner[0].z > s.points[0].z, 'and it should still sit above the outside line');
    assert.ok(inner.every((p) => p.y >= -1e-9), 'no point may end up on the far side');
  }
});

test('mirroring an offset section leaves no notch at the centreline', () => {
  const { sections } = buildSections(makeProject());
  const full = mirrorSection(offsetSection(sections[4].points, 0.25));
  const ys = full.map((p) => p.y);
  assert.ok(Math.abs(Math.min(...ys) + Math.max(...ys)) < 1e-9, 'not symmetric');
  // Exactly one point on the centreline — two would mean a notch or a doubled vertex.
  assert.equal(full.filter((p) => Math.abs(p.y) < 1e-9).length, 1);
});

test('mirroring gives a symmetric full section', () => {
  const full = mirrorSection(buildSections(makeProject()).sections[4].points);
  const ys = full.map((p) => p.y);
  assert.ok(Math.abs(Math.min(...ys) + Math.max(...ys)) < 1e-9, 'not symmetric about y=0');
});

test('scale and mirror are applied once, consistently', () => {
  const p = makeProject();
  const { sections } = prepareSections(p, { scale: 2, mirror: true });
  const s = sections[4];
  assert.ok(Math.abs(s.x - STATIONS[4] * 2) < 1e-9);
  assert.ok(Math.abs(Math.max(...s.points.map((q) => q.z)) - sheerH(STATIONS[4]) * 2) < 1e-6);
});

// ─── the exported files ───────────────────────────────────────────────────
test('the DXF is structurally sound and carries a layer per station', () => {
  const { sections } = prepareSections(makeProject(), {});
  const pairs = parseDxf(sections3dDxf(sections, 'in'));

  assert.equal(entities(pairs, 'SECTION').length, 3, 'HEADER, TABLES, ENTITIES');
  assert.equal(entities(pairs, 'ENDSEC').length, 3);
  assert.equal(pairs.at(-1)[1], 'EOF');
  assert.equal(headerVar(pairs, '$INSUNITS'), '1', 'units must be declared as inches');
  assert.equal(headerVar(pairs, '$ACADVER'), 'AC1009');

  assert.equal(entities(pairs, 'POLYLINE').length, sections.length);
  assert.equal(entities(pairs, 'SEQEND').length, sections.length, 'every POLYLINE needs a SEQEND');
  assert.equal(entities(pairs, 'LAYER').length, sections.length, 'one layer per station');
  assert.equal(entities(pairs, 'VERTEX').length, sections.reduce((a, s) => a + s.points.length, 0));

  const xs = pairs.filter(([c]) => c === 10).map(([, v]) => Number(v));
  assert.ok(xs.some((v) => Math.abs(v - sections.at(-1).x) < 1e-4), 'station position missing');
});

test('every station gets its own named layer', () => {
  const { sections } = prepareSections(makeProject(), {});
  const pairs = parseDxf(sections3dDxf(sections, 'in'));
  const layers = pairs.filter(([c], i) => c === 2 && pairs[i - 1]?.[1] === 'LAYER').map(([, v]) => v);
  for (const s of sections) assert.ok(layers.includes(`STN_${s.station}`), `no layer for ${s.station}`);
});

test('the nested sheet labels each section and keeps them from overlapping', () => {
  const { sections } = prepareSections(makeProject(), {});
  const dxf = nestedDxf(sections, 'in');
  const pairs = parseDxf(dxf);
  assert.equal(entities(pairs, 'TEXT').length, sections.length);
  for (const s of sections) assert.ok(dxf.includes(`STN ${s.station}`), `missing label ${s.station}`);
  assert.ok(dxf.includes('CENTRELINE') && dxf.includes('BASELINE'));

  const polys = splitPolylines(pairs);
  assert.equal(polys.length, sections.length);
  for (let i = 1; i < polys.length; i++) {
    const prevMax = Math.max(...polys[i - 1].map((p) => p.x));
    const thisMin = Math.min(...polys[i].map((p) => p.x));
    assert.ok(thisMin >= prevMax, `section ${i} overlaps the one before it`);
  }
});

test('the bundle is a zip the system unzip accepts', () => {
  const { blob, count: n, names } = buildFullBundle(makeProject(), { plankThickness: 0.5 });
  assert.equal(n, STATIONS.length);
  assert.ok(names.includes('README.txt'));
  assert.ok(names.includes('drawings/nested-molds.dxf'));
  assert.equal(names.filter((f) => f.startsWith('drawings/stations/')).length, STATIONS.length);

  return blob.arrayBuffer().then((buf) => {
    const dir = mkdtempSync(join(tmpdir(), 'lofting-'));
    const zip = join(dir, 'cad.zip');
    writeFileSync(zip, Buffer.from(buf));
    execFileSync('unzip', ['-t', zip], { encoding: 'utf8' });    // throws if corrupt
    const listing = execFileSync('unzip', ['-l', zip], { encoding: 'utf8' });
    for (const f of names) assert.ok(listing.includes(f), `zip is missing ${f}`);
  });
});

test('an un-offset export says plainly that it is outside-of-planking', () => {
  const readmeOf = (b) => b.files.find((f) => f.name === 'README.txt').text;
  assert.match(readmeOf(buildFullBundle(makeProject(), {})), /OUTSIDE-OF-PLANKING/);
  const molded = readmeOf(buildFullBundle(makeProject(), { plankThickness: 0.25 }));
  assert.match(molded, /Mould offset: 0\.25/);
  assert.doesNotMatch(molded, /OUTSIDE-OF-PLANKING/);
});

// ─── helpers ──────────────────────────────────────────────────────────────
/** DXF is a flat list of (group code, value) pairs, two lines each. */
function parseDxf(text) {
  const lines = text.split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i]), lines[i + 1]]);
  return pairs;
}
const entities = (pairs, name) => pairs.filter(([c, v]) => c === 0 && v === name);
const headerVar = (pairs, name) => {
  const i = pairs.findIndex(([c, v]) => c === 9 && v === name);
  return i >= 0 ? pairs[i + 1][1] : null;
};
function splitPolylines(pairs) {
  const out = [];
  let cur = null;
  for (let i = 0; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0 && v === 'POLYLINE') cur = [];
    else if (c === 0 && v === 'SEQEND') { if (cur) out.push(cur); cur = null; }
    else if (c === 10 && cur) cur.push({ x: Number(v), y: Number(pairs[i + 1][1]) });
  }
  return out;
}
function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.y * q.z - q.y * p.z;
  }
  return Math.abs(a) / 2;
}

test('a plan curve whose name does not match the profile is called out once', () => {
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  p.curvesFor(plan.id).find((c) => c.name === 'Chine').name = 'Chine line';
  const { warnings, sections } = buildSections(p);
  const hits = warnings.filter((w) => /"Chine line".*no curve of that name in the profile/.test(w));
  assert.equal(hits.length, 1, 'said once for the curve, not once per station');
  assert.ok(/Names must match exactly/.test(hits[0]));
  assert.ok(!sections[4].points.some((q) => /chine/i.test(q.label)), 'the orphan adds no point');
});

test('a repeated curve name in one view is reported, not silently dropped', () => {
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  // A second "Sheer" would overwrite the first in the name-keyed lookup.
  Object.assign(p.addCurve(plan.id, 'Sheer'), { points: STATIONS.map((x) => pxPlan(x, 99)) });
  const { warnings } = buildSections(p);
  assert.ok(warnings.some((w) => /more than one curve called "Sheer"/.test(w)), warnings.join(' | '));
  assert.ok(warnings.some((w) => /Only the last one is used/.test(w)));
});

test('a curve traced on the other view\'s drawing is spotted', () => {
  // Two views whose axes sit far apart on the sheet, as on a real lines plan.
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  plan.calibration = new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });
  p.setStations([{ name: '0', x: 0 }, { name: '1', x: 50 }]);

  // Correctly placed: near its own axis.
  const right = p.addCurve(plan.id, 'Sheer');
  right.points = [[0, 1970], [50, 1965]];            // ~30in above the plan centreline
  assert.equal(looksLikeWrongView(p, right), null, 'a correctly traced curve must not be flagged');

  // Traced on the profile drawing while the half-breadth view was active.
  const wrong = p.addCurve(plan.id, 'Chine');
  wrong.points = [[0, 990], [50, 985]];              // ~10in above the PROFILE baseline
  const verdict = looksLikeWrongView(p, wrong);
  assert.ok(verdict, 'a curve on the wrong drawing should be flagged');
  assert.equal(verdict.other.type, 'profile');
  assert.ok(verdict.otherDistance < verdict.ownDistance);

  const { warnings } = buildSections(p);
  assert.ok(warnings.some((w) => /"Chine".*looks traced on the wrong drawing/.test(w)),
    warnings.join(' | '));
});

test('the wrong-view check stays quiet when the two drawings sit close together', () => {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  plan.calibration = new Calibration({ origin: [0, 1060], xRef: [1000, 1060], xRefDist: 1000 });
  const c = p.addCurve(plan.id, 'Sheer');
  c.points = [[0, 1030], [50, 1032]];                // genuinely ambiguous
  assert.equal(looksLikeWrongView(p, c), null, 'must not guess when the axes are close');
});

test('the same line traced into both views is caught, however close the drawings sit', () => {
  // This is the mistake that actually happens: pick the half-breadth view, then
  // trace the profile's sheer. Deliberately place the two drawings CLOSE
  // together, where the axis-distance heuristic gives up.
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  plan.calibration = new Calibration({ origin: [0, 1060], xRef: [1000, 1060], xRefDist: 1000 });
  p.setStations([{ name: '0', x: 0 }, { name: '1', x: 50 }]);

  const line = [[0, 970], [25, 966], [50, 962]];
  Object.assign(p.addCurve(prof.id, 'Sheer'), { points: line.map((q) => q.slice()) });
  const wrong = p.addCurve(plan.id, 'Sheer');
  wrong.points = line.map((q) => [q[0] + 1.5, q[1] - 1]);      // traced over the same ink

  assert.equal(looksLikeWrongView(p, wrong), null,
    'the axis heuristic cannot see this one — that is why the coincidence check exists');
  const twin = findCoincident(p, wrong);
  assert.ok(twin, 'coincidence check must catch it');
  assert.equal(twin.curve.name, 'Sheer');
  assert.equal(twin.view.type, 'profile');
  assert.ok(twin.medianPx < 6);

  const { warnings } = buildSections(p);
  const hits = warnings.filter((w) => /are the same line on the sheet/.test(w));
  assert.equal(hits.length, 1, 'said once for the pair, not once from each side');
});

test('two genuinely different lines are not called coincident', () => {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  plan.calibration = new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });
  Object.assign(p.addCurve(prof.id, 'Sheer'), { points: [[0, 970], [50, 962]] });
  const right = p.addCurve(plan.id, 'Sheer');
  right.points = [[0, 1965], [50, 1958]];                      // its own line, on its own drawing
  assert.equal(findCoincident(p, right), null);
  assert.equal(looksLikeWrongView(p, right), null);
});

test('the same-line complaint is made once, even with duplicate curves in play', () => {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = cal();
  plan.calibration = calPlan();
  const line = [[0, 970], [25, 966], [50, 962]];
  // Two same-named profile curves, both coincident with one plan curve: four
  // routes to the same complaint.
  Object.assign(p.addCurve(prof.id, 'Sheer'), { points: line.map((q) => q.slice()) });
  Object.assign(p.addCurve(prof.id, 'Sheer'), { points: line.map((q) => q.slice()) });
  Object.assign(p.addCurve(plan.id, 'Sheer'), { points: line.map((q) => [q[0] + 1, q[1]]) });
  const hits = buildSections(p).warnings.filter((w) => /are the same line on the sheet/.test(w));
  assert.equal(hits.length, 1, `said ${hits.length} times:\n${hits.join('\n')}`);
});

test('an explicit height beats the name, so any labelling convention works', () => {
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  // A lettered waterline: nothing in the name says how high it is.
  const lettered = p.addCurve(plan.id, 'W.L. A');
  lettered.points = STATIONS.map((x) => pxPlan(x, wl12B(x)));
  assert.equal(waterlineHeight('W.L. A'), null, 'the name carries no height');

  let sec = buildSections(p).sections[4];
  assert.ok(!sec.points.some((q) => q.label === 'W.L. A'), 'with no height it adds nothing');

  lettered.plane = 15;                       // the user types it in
  assert.equal(curvePlane(lettered), 15);
  sec = buildSections(p).sections[4];
  const pt = sec.points.find((q) => q.label === 'W.L. A');
  assert.ok(pt, 'with a height it contributes a point');
  assert.equal(pt.z, 15);
  assert.equal(pt.source, 'waterline');
  assert.ok(Math.abs(pt.y - wl12B(STATIONS[4])) < 1e-6, 'at its traced half-breadth');
});

test('an explicit value overrides a name that would parse differently', () => {
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  const wl = p.curvesFor(plan.id).find((c) => c.name === 'W.L. 12');
  wl.plane = 13.5;                            // the plan lied, or was mislabelled
  const pt = buildSections(p).sections[3].points.find((q) => q.label === 'W.L. 12');
  assert.equal(pt.z, 13.5, 'the typed value must win over the parsed name');
});

test('a profile curve at a fixed half-breadth is a buttock and contributes a point', () => {
  const p = makeProject();
  const prof = p.views.find((v) => v.type === 'profile');
  const butt = p.addCurve(prof.id, 'Buttock 12');
  butt.points = STATIONS.map((x) => px(x, 14 + 3 * (x / SPAN)));
  butt.plane = 12;                            // 12in off the centreline
  const sec = buildSections(p).sections[5];
  const pt = sec.points.find((q) => q.label === 'Buttock 12');
  assert.ok(pt, 'a buttock should contribute a point');
  assert.equal(pt.y, 12);
  assert.equal(pt.source, 'buttock');
  assert.ok(Math.abs(pt.z - (14 + 3 * (STATIONS[5] / SPAN))) < 1e-6, 'at its traced height');
});

test('the keel still closes the section at zero without needing a typed value', () => {
  const sec = buildSections(makeProject()).sections[4];
  const keel = sec.points.find((q) => /keel/i.test(q.label));
  assert.equal(keel.y, 0);
  assert.equal(keel.source, 'centreline');
});

test('sections diving below the baseline are called out as inverted', () => {
  const p = makeProject();
  // Calibrating the profile upside down makes every height negative.
  p.views.find((v) => v.type === 'profile').calibration.flipY = true;
  const { warnings } = buildSections(p);
  assert.ok(warnings.some((w) => /BELOW the baseline/.test(w)), warnings.join(' | '));
  assert.ok(warnings.some((w) => /something is inverted/.test(w)));
});

test('the two views disagreeing on scale is reported directly', () => {
  const p = makeProject();
  // The plan view calibrated 4x out: every section comes out the wrong shape.
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  plan.calibration = new Calibration({ origin: [0, 2000], xRef: [4000, 2000], xRefDist: 1000 });
  const { warnings } = buildSections(p);
  assert.ok(warnings.some((w) => /calibrated at scales that differ/.test(w)), warnings.join(' | '));
  assert.ok(warnings.some((w) => /every section will be the wrong shape/.test(w)));
});

test('a small honest difference between the two scales is tolerated', () => {
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  // 1% apart — the sort of gap two careful calibrations really produce.
  plan.calibration = new Calibration({ origin: [0, 2000], xRef: [1010, 2000], xRefDist: 1000 });
  const { warnings } = buildSections(p);
  assert.ok(!warnings.some((w) => /calibrated at scales that differ/.test(w)),
    'must not cry wolf over a 1% difference');
});

test('a normal hull triggers neither complaint', () => {
  const { warnings } = buildSections(makeProject());
  assert.ok(!warnings.some((w) => /BELOW the baseline|scales that differ/.test(w)),
    warnings.join(' | '));
});

test('a curve traced on a third drawing is caught by scale, not by axis distance', () => {
  // The real case: a lines plan holds several drawings, and the keel was traced
  // on the outboard profile far down the sheet. It is a long way from BOTH
  // calibrated axes, so comparing the two axes cannot see it.
  const p = makeProject();
  const prof = p.views.find((v) => v.type === 'profile');
  const keel = p.curvesFor(prof.id).find((c) => /keel/i.test(c.name));
  keel.points = STATIONS.map((x) => [x, 1000 + 1180]);   // ~1180px below the baseline

  const { warnings } = buildSections(p);
  assert.ok(warnings.some((w) => /"Keel \/ rabbet" sits about .* DIFFERENT DRAWING/.test(w)),
    warnings.join(' | '));
  // and it must not also send them after the flip setting
  assert.ok(!warnings.some((w) => /something is inverted/.test(w)),
    'the inverted hint is the wrong fix here and should be suppressed');
});

test('a hull with sane offsets is not accused of being on another drawing', () => {
  const { warnings } = buildSections(makeProject());
  assert.ok(!warnings.some((w) => /DIFFERENT DRAWING/.test(w)), warnings.join(' | '));
});

// ─── flat-bottomed hulls ──────────────────────────────────────────────────
// A flat bottom puts the keel and the chine at the SAME height, separated only
// by tracing noise. Ordering by height alone then flips them from station to
// station, which zig-zags the section and scrambles everything downstream.
function flatBottomProject({ noise = 0.002 } = {}) {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = cal();
  plan.calibration = calPlan();
  p.setStations(STATIONS.map((x, i) => ({ name: String(i), x })));
  const bottomZ = (x) => 6 + 2 * (x / SPAN) ** 2;
  const trace = (view, name, fn, mapper) =>
    Object.assign(p.addCurve(view.id, name), { points: STATIONS.map((x) => mapper(x, fn(x))) });

  // Keel and chine at the same height, wobbling either side by a thousandth.
  trace(prof, 'Keel / rabbet', (x, i) => bottomZ(x) + noise, px);
  trace(prof, 'Chine', (x) => bottomZ(x) - noise, px);
  trace(prof, 'Sheer', (x) => 26 + 10 * (x / SPAN) ** 1.6, px);
  trace(plan, 'Chine', (x) => 22 - 14 * (x / SPAN) ** 2, pxPlan);
  trace(plan, 'Sheer', (x) => 30 - 18 * (x / SPAN) ** 2, pxPlan);
  trace(plan, 'W.L. 12', (x) => 26 - 16 * (x / SPAN) ** 2, pxPlan);
  return p;
}

test('a flat bottom keeps keel-then-chine order at every station', () => {
  const { sections } = buildSections(flatBottomProject());
  assert.ok(sections.length >= 5);
  for (const s of sections) {
    const labels = s.points.map((q) => q.label);
    const keel = labels.findIndex((l) => /keel/i.test(l));
    const chine = labels.findIndex((l) => /chine/i.test(l));
    assert.ok(keel >= 0 && chine >= 0, `stn ${s.station}: ${labels.join(', ')}`);
    assert.ok(keel < chine,
      `stn ${s.station}: chine came before the keel — ${labels.join(' > ')}`);
    assert.equal(keel, 0, `stn ${s.station}: the centreline must lead`);
  }
});

test('a flat bottom keeps both points — neither is discarded as a duplicate', () => {
  const { sections } = buildSections(flatBottomProject({ noise: 0 }));
  for (const s of sections) {
    assert.ok(s.points.some((q) => /keel/i.test(q.label)), `stn ${s.station} lost its keel`);
    assert.ok(s.points.some((q) => /chine/i.test(q.label)), `stn ${s.station} lost its chine`);
  }
});

test('the centreline leads even when a curve is traced a hair past it', () => {
  const p = flatBottomProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  // Chine traced fractionally across the centreline at the bow, as happens.
  p.curvesFor(plan.id).find((c) => c.name === 'Chine').points =
    STATIONS.map((x) => pxPlan(x, x === STATIONS.at(-1) ? -0.1 : 22 - 14 * (x / SPAN) ** 2));
  const last = buildSections(p).sections.at(-1);
  assert.equal(last.points[0].source, 'centreline',
    `a negative half-breadth put ${last.points[0].label} inboard of the keel`);
});

test('a V-bottom still orders by height, not by breadth', () => {
  // Where the keel really is below the chine, height must decide - the band
  // must not be so wide that it swallows a genuine difference.
  const p = flatBottomProject();
  const prof = p.views.find((v) => v.type === 'profile');
  p.curvesFor(prof.id).find((c) => /keel/i.test(c.name)).points =
    STATIONS.map((x) => px(x, 1.5 + 1 * (x / SPAN)));      // well below the chine
  for (const s of buildSections(p).sections) {
    const [first, second] = s.points;
    assert.ok(/keel/i.test(first.label), `stn ${s.station}: ${first.label} came first`);
    assert.ok(first.z < second.z - 1, 'the keel should be clearly below, by height');
  }
});

test('a flat-bottomed hull still splits into bottom and side panels', async () => {
  const { prepareSections } = await import('../js/cadexport.js');
  const { buildPlanking } = await import('../js/planking.js');
  const prep = prepareSections(flatBottomProject(), { scale: 1 }).sections;
  const r = buildPlanking(prep, { bottomStrakes: 1, sideStrakes: 1 });
  assert.deepEqual(r.strakes.map((s) => s.name), ['bottom', 'side']);
  assert.ok(!r.warnings.some((w) => /chine at every station/.test(w)), r.warnings.join(' | '));
});

// ─── the mould offset at a collapsing section ─────────────────────────────
// Where the hull closes on the centreline — the forefoot, the tip of a flat
// bottom — the section degenerates, and a normal offset has nothing solid to
// take a normal from. The invariant that catches it is simple and absolute: an
// offset moves a point by at most the thickness it offsets by.
test('an offset never moves a point further than it offsets by', () => {
  const cases = [
    [{ y: 0, z: 7.82, label: 'Keel' }, { y: 0, z: 9.50, label: 'Chine', knuckle: true },
     { y: 1.04, z: 12, label: 'W.L. 12' }, { y: 9.86, z: 36.85, label: 'Sheer' }],
    // Everything on the centreline: the section AT the stem.
    [{ y: 0, z: 4, label: 'Keel' }, { y: 0, z: 20, label: 'Sheer' }],
    // Two points on top of each other.
    [{ y: 0, z: 6, label: 'Keel' }, { y: 0, z: 6, label: 'Chine', knuckle: true },
     { y: 8, z: 14, label: 'Sheer' }],
  ];
  for (const [n, pts] of cases.entries()) {
    const t = 0.375;
    const off = offsetSection(pts, t);
    assert.equal(off.length, pts.length, `case ${n}: lost a point`);
    for (const [i, q] of off.entries()) {
      const moved = Math.hypot(q.y - pts[i].y, q.z - pts[i].z);
      assert.ok(Number.isFinite(moved), `case ${n} point ${i}: offset produced ${q.y},${q.z}`);
      assert.ok(moved <= t * 2 + 1e-9,
        `case ${n} "${pts[i].label}" moved ${moved.toFixed(3)}" for a ${t}" offset`);
    }
  }
});

test('a half-breadth that reads negative is brought back to the centreline', () => {
  // At the forefoot a traced chine crosses the centreline by a hair. A
  // half-breadth is a DISTANCE, so it cannot be negative — and left negative it
  // makes the section zigzag across itself, which the offset then amplifies.
  const p = makeProject();
  const chine = p.curves.find((c) => c.name === 'Chine' && p.views.find((v) => v.id === c.viewId).type === 'halfbreadth');
  // Drag the forward end a touch past the centreline, as a real trace does.
  chine.points[chine.points.length - 1] = pxPlan(SPAN, -0.06);

  const { sections } = buildSections(p);
  const last = sections[sections.length - 1];
  const q = last.points.find((r) => r.label === 'Chine');
  assert.equal(q.y, 0, 'the chine should sit ON the centreline, not past it');
  assert.ok(last.warnings.every((w) => !/far side of the centreline/.test(w)),
    'a hair past the centreline is tracing noise, not worth a warning');

  // Past it by a real margin IS worth saying.
  chine.points[chine.points.length - 1] = pxPlan(SPAN, -3);
  const far = buildSections(p).sections.at(-1);
  assert.ok(far.warnings.some((w) => /far side of the centreline/.test(w)),
    '3 inches past the centreline is a mis-trace and should be reported');
  assert.equal(far.points.find((r) => r.label === 'Chine').y, 0);
});

// ─── what counts as a plank edge ──────────────────────────────────────────
test('a lap and a land are landings; a garboard is a plank', async () => {
  const { isLanding } = await import('../js/sections.js');
  const yes = ['Chine', 'Chines', '1st LAP', '2nd LAP', 'Land 1', 'Landing 2', 'Knuckle'];
  const no = ['Sheer', 'Bottom', 'Garboard', 'Middle strake', 'W.L. 12', 'Spray rail', 'overlap'];
  for (const n of yes) assert.ok(isLanding(null, n), `"${n}" should be a landing`);
  for (const n of no) assert.ok(!isLanding(null, n), `"${n}" should not be a landing`);
});

test('a curve can say it is a plank edge when its name does not', () => {
  // WB Plan 102 labels the bottom's outer edge BOTTOM, and the garboard laps
  // onto it. No naming rule is going to guess that, so the curve carries it.
  const p = makeProject();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  const prof = p.views.find((v) => v.type === 'profile');
  const bottomB = Object.assign(p.addCurve(plan.id, 'Bottom'),
    { points: STATIONS.map((x) => pxPlan(x, 6)) });
  Object.assign(p.addCurve(prof.id, 'Bottom'), { points: STATIONS.map((x) => px(x, 3)) });

  const knuckleAt = () => buildSections(p).sections[0].points
    .find((q) => q.label === 'Bottom')?.knuckle;
  assert.equal(knuckleAt(), false, 'by name alone it is just a shape reference');

  bottomB.landing = true;
  assert.equal(knuckleAt(), true, 'marked on either view, it becomes a plank edge');

  // And it can be turned OFF for a curve whose name would otherwise say yes.
  const chine = p.curves.find((c) => c.name === 'Chine' && c.viewId === plan.id);
  chine.landing = false;
  assert.equal(buildSections(p).sections[0].points
    .find((q) => q.label === 'Chine').knuckle, false);
});

test('a timber on the hull is not the hull', async () => {
  // An external keel is drawn on the profile like every other line, but it is
  // wood screwed to the outside of the bottom. Left as hull, every section runs
  // down to it and every mould comes out as deep as the keel.
  const p = makeProject();
  const prof = p.views.find((v) => v.type === 'profile');
  const keel = Object.assign(p.addCurve(prof.id, 'Outer keel'),
    { points: STATIONS.map((x) => px(x, 0.5)) });     // below the rabbet everywhere

  const lowest = () => {
    const s = buildSections(p).sections[3];
    return s.points[0];
  };
  assert.equal(lowest().label, 'Outer keel', 'unmarked, it drags the section down to itself');

  keel.structure = true;
  assert.equal(lowest().label, 'Keel / rabbet', 'marked, the section is the hull again');
  assert.ok(!buildSections(p).sections.some((s) =>
    s.points.some((q) => q.label === 'Outer keel')), 'and it is gone from every station');
});

test('a drawn timber keeps the taper a thickness would throw away', async () => {
  const { timberBetween } = await import('../js/backbone.js');
  // Deep amidships, running out at both ends — as a keel actually is.
  const hull = Array.from({ length: 17 }, (_, i) => ({ x: i * 10, y: 4 }));
  const outer = hull.map((q) => ({ x: q.x, y: q.y - 2 * Math.max(0, 1 - ((q.x - 80) / 80) ** 2) }));
  const t = timberBetween(outer, hull);

  assert.ok(Math.abs(t.deepest - 2) < 1e-6, `deepest ${t.deepest}`);
  const depthAt = (x) => {
    const i = Math.round((x / 160) * 120);
    return Math.abs(t.outline[t.outline.length - 1 - i].y - t.outline[i].y);
  };
  assert.ok(depthAt(0) < 1e-6 && depthAt(160) < 1e-6, 'it runs out at the ends');
  assert.ok(Math.abs(depthAt(80) - 2) < 1e-6, 'and is full depth amidships');
  assert.ok(Math.abs(depthAt(40) - 1.5) < 0.02, 'with the taper in between');

  // Only where the two lines overlap: a keel is shorter than the boat.
  const short = timberBetween(outer.filter((q) => q.x >= 40 && q.x <= 120), hull);
  assert.ok(Math.abs(short.length - 80) < 1e-6, `overlap only, got ${short.length}`);
});

// ─── the datum you clicked is not always the datum you meant ──────────────
test('a datum offset moves every height without touching any shape', () => {
  const p = makeProject();
  const prof = p.views.find((v) => v.type === 'profile');
  const before = buildSections(p).sections;

  // The axis was clicked 56" below the real baseline — the bottom of the
  // drawing below it on the sheet, which is the long horizontal line nearest
  // to hand on a stacked lines plan.
  prof.calibration.datum = -56;
  const after = buildSections(p).sections;

  for (const [i, s] of after.entries()) {
    assert.equal(s.points.length, before[i].points.length);
    for (const q of s.points) {
      const was = before[i].points.find((r) => r.label === q.label);
      // Half-breadths come from the other view, so they cannot move.
      assert.ok(Math.abs(q.y - was.y) < 1e-9, `${q.label} half-breadth moved`);
      // ...but a WATERLINE's height comes from its name, not from the profile,
      // so it alone stays put — which is exactly why a wrong datum wrecks a
      // hull that has waterlines, and the next test checks that it is caught.
      const want = q.source === 'waterline' ? was.z : was.z + 56;
      assert.ok(Math.abs(q.z - want) < 1e-9,
        `${q.label} went from ${was.z} to ${q.z}, expected ${want}`);
    }
  }

  // The EDGE shape is identical — every depth and beam unchanged.
  const depth = (secs) => secs.map((s) => {
    const zs = s.points.filter((q) => q.source !== 'waterline').map((q) => q.z);
    return Math.max(...zs) - Math.min(...zs);
  });
  assert.deepEqual(depth(after), depth(before));
});

test('a wrong datum is caught by the waterlines, which is the only thing that can', () => {
  // Edge heights come from the profile view; a waterline's comes from its name.
  // Calibrate the profile axis on the wrong horizontal line and those two are
  // measured from different places — and nothing else in the drawing notices.
  const p = makeProject();
  const clean = buildSections(p);
  assert.deepEqual(clean.sections.flatMap((s) => s.warnings), [],
    'a correctly calibrated plan should say nothing');

  p.views.find((v) => v.type === 'profile').calibration.datum = -56;
  const off = buildSections(p);
  const said = off.sections.flatMap((s) => s.warnings).join(' ');
  assert.match(said, /outside the hull's own height range/);
  assert.match(said, /datum offset/, 'and it should say what to do about it');
  assert.match(said, /W\.L\. 12/, 'naming the waterline that gives it away');
});

test('the datum survives a round trip through pixels and through JSON', async () => {
  const { Calibration } = await import('../js/geom.js');
  const c = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000, datum: 56 });
  const real = c.toReal([500, 900]);
  assert.ok(Math.abs(real[1] - 44) < 1e-9, `read ${real[1]}, expected 100 - 56`);
  const back = c.toPx(real);
  assert.ok(Math.hypot(back[0] - 500, back[1] - 900) < 1e-6, 'toPx must undo toReal');
  assert.equal(new Calibration(JSON.parse(JSON.stringify(c))).datum, 56);
});

test('setting the datum by clicking a line makes that line read zero', async () => {
  const { Calibration } = await import('../js/geom.js');
  const c = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  const trueBaseline = [400, 944];              // reads 56" up from the clicked axis
  c.datum += c.toReal(trueBaseline)[1];         // what the app does on the click
  assert.ok(Math.abs(c.toReal(trueBaseline)[1]) < 1e-9, 'the clicked line must now read zero');
  assert.ok(Math.abs(c.toReal([400, 900])[1] - 44) < 1e-9, 'and everything else shifts with it');
});

// ─── the bow must come to a point ─────────────────────────────────────────
// A hull with a stem closes on the centreline: every half-breadth curve runs
// into it and its forward end goes to zero. Stopping short, all at the same
// figure, means the centreline was clicked off to one side — and nothing else
// notices, because the sections stay smooth and the panels still develop.

/** A hull that genuinely comes to a point, with a stem to say so. */
function pointedHull() {
  const p = new Project();
  const [prof, plan] = p.views;
  prof.calibration = cal();
  plan.calibration = calPlan();
  p.setStations(STATIONS.map((x, i) => ({ name: String(i), x })));
  const tr = (v, n, f, m) =>
    Object.assign(p.addCurve(v.id, n), { points: STATIONS.map((x) => m(x, f(x))) });
  const taper = (w) => (x) => w * (1 - (x / SPAN) ** 2);      // -> 0 at the bow
  tr(prof, 'Sheer', (x) => 24 + 12 * (x / SPAN) ** 2, px);
  tr(prof, 'Chine', (x) => 6 + 4 * (x / SPAN) ** 1.5, px);
  tr(prof, 'Keel / rabbet', (x) => 1 + 2 * (x / SPAN) ** 3, px);
  tr(plan, 'Sheer', taper(30), pxPlan);
  tr(plan, 'Chine', taper(24), pxPlan);
  tr(plan, 'W.L. 12', taper(26), pxPlan);
  Object.assign(p.addCurve(prof.id, 'Stem'), { points: [px(SPAN, 40), px(SPAN + 8, 55)] });
  return p;
}

test('a hull that will not close on the centreline is the centreline, not the hull', async () => {
  const { centrelineDrift } = await import('../js/sections.js');
  const p = pointedHull();
  assert.equal(centrelineDrift(p), null, 'a hull that closes should say nothing');

  // Now shift the half-breadth centreline, as clicking it off the line does.
  p.views.find((v) => v.type === 'halfbreadth').calibration.datum = -6.1;
  const bad = centrelineDrift(p);
  assert.ok(bad, 'a bow that stops 6" short should be caught');
  assert.ok(Math.abs(bad.drift - 6.1) < 0.5, `reported ${bad.drift}, expected ~6.1`);
  assert.ok(bad.ends.length >= 3, 'and it should name the curves it looked at');
});

test('a boat with no stem is not accused of a bad centreline', async () => {
  const { centrelineDrift } = await import('../js/sections.js');
  // A pram or a double-ender never closes to a point, so there is nothing to
  // measure against and the check must stay quiet rather than guess.
  const p = pointedHull();
  for (const c of p.curvesFor(p.views[0].id)) if (/stem/i.test(c.name)) p.removeCurve(c.id);
  p.views.find((v) => v.type === 'halfbreadth').calibration.datum = -6.1;
  assert.equal(centrelineDrift(p), null, 'no stem traced means no claim to make');
});

test('a genuinely blunt end is not a drifted centreline', async () => {
  const { centrelineDrift } = await import('../js/sections.js');
  const p = pointedHull();
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  // Ends that are SPREAD — sheer wide, chine narrow — is a shape, not an
  // offset. Only a tight cluster away from zero means one number is wrong.
  for (const c of p.curvesFor(plan.id)) {
    c.points[c.points.length - 1] = pxPlan(SPAN, /sheer/i.test(c.name) ? 9 : 1.5);
  }
  assert.equal(centrelineDrift(p), null, 'a spread of end breadths is a blunt bow');
});
