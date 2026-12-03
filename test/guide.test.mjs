// The guide reads the real project, so it has to tell the truth about it —
// including the failures that are otherwise silent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { buildGuide } from '../js/guide.js';

const ST = Array.from({ length: 9 }, (_, i) => i * 24);
const px = (X, H) => [X, 1000 - H];
const cal = () => new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });

function project({ calProfile = false, calPlan = false, stations = false,
                   profileCurves = [], planCurves = [] } = {}) {
  const p = new Project();
  if (calProfile) p.views[0].calibration = cal();
  if (calPlan) p.views[1].calibration = cal();
  if (stations) p.setStations(ST.map((x, i) => ({ name: String(i), x })));
  const t = (v, n) => Object.assign(p.addCurve(v.id, n), { points: ST.map((x) => px(x, 20)) });
  for (const n of profileCurves) t(p.views[0], n);
  for (const n of planCurves) t(p.views[1], n);
  return p;
}
const step = (g, id) => g.steps.find((s) => s.id === id);

test('an empty project points at the first thing to do', () => {
  const g = buildGuide(new Project(), { hasImage: false });
  assert.equal(g.nextId, 'image');
  assert.equal(step(g, 'image').state, 'todo');
  assert.ok(g.doneCount < g.total);
});

test('calibration points placed without a distance reads as partial, not done', () => {
  const p = new Project();
  p.views[0].calibration = new Calibration({ origin: [0, 0], xRef: [100, 0] });   // no distance
  const g = buildGuide(p, { hasImage: true });
  assert.equal(step(g, 'cal-profile').state, 'partial');
  assert.match(step(g, 'cal-profile').detail, /how far apart/);
});

test('the required curves are listed per view, with what is missing', () => {
  const g = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer'], planCurves: [],
  }), { hasImage: true });

  const prof = step(g, 'curves-profile');
  assert.equal(prof.state, 'partial');
  assert.equal(prof.items.find((i) => i.label === 'Sheer').state, 'done');
  assert.equal(prof.items.find((i) => i.label === 'Chine').state, 'todo');
  assert.equal(prof.items.find((i) => i.label === 'Keel / rabbet').state, 'todo');
  assert.equal(prof.items.find((i) => i.label === 'Spray rail').state, 'optional');

  const plan = step(g, 'curves-halfbreadth');
  assert.equal(plan.state, 'todo');
  assert.match(plan.detail, /2 still needed/);
});

test('the minimum set reads as complete', () => {
  const g = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['Sheer', 'Chine'],
  }), { hasImage: true });
  assert.equal(step(g, 'curves-profile').state, 'done');
  assert.equal(step(g, 'curves-halfbreadth').state, 'done');
});

test('waterlines are counted and named', () => {
  const g = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['Sheer', 'Chine', 'W.L. 12', 'W.L. 18'],
  }), { hasImage: true });
  const wl = step(g, 'curves-halfbreadth').items.find((i) => i.label === 'Waterlines');
  assert.equal(wl.state, 'done');
  assert.match(wl.detail, /2: W\.L\. 12, W\.L\. 18/);
});

test('a name that does not pair between views is called out', () => {
  const g = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['Sheer', 'Chine line'],
  }), { hasImage: true });
  const check = step(g, 'check');
  assert.equal(check.state, 'warn');
  assert.ok(check.items.some((i) => /"Chine line" has no curve of that name/.test(i.label)),
    check.items.map((i) => i.label).join(' | '));
});

test('two views disagreeing on scale is reported — they came off one sheet', () => {
  const p = project({ calProfile: true, calPlan: true, stations: true,
                      profileCurves: ['Sheer'], planCurves: ['Sheer'] });
  p.views[1].calibration = new Calibration({ origin: [0, 500], xRef: [900, 500], xRefDist: 1000 });
  const g = buildGuide(p, { hasImage: true });
  assert.ok(step(g, 'check').items.some((i) => /disagree on scale/.test(i.label)),
    step(g, 'check').items.map((i) => i.label).join(' | '));
});

test('progress advances as the project fills in', () => {
  const empty = buildGuide(new Project(), { hasImage: false });
  const full = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['Sheer', 'Chine', 'W.L. 12'],
  }), { hasImage: true });
  assert.ok(full.doneCount > empty.doneCount, `${full.doneCount} vs ${empty.doneCount}`);
  assert.equal(full.nextId, null, 'nothing left to do');
});

test('every step names a tab that actually exists in the page', async () => {
  // Read the real tab names out of index.html rather than restating them here,
  // so a step pointing at a tab that does not exist fails instead of silently
  // doing nothing when clicked.
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const tabs = new Set([...html.matchAll(/<button data-tab="([a-z]+)"/g)].map((m) => m[1]));
  assert.ok(tabs.size >= 5, `only found tabs: ${[...tabs]}`);
  const g = buildGuide(new Project(), { hasImage: false });
  for (const s of g.steps) assert.ok(tabs.has(s.tab), `step "${s.title}" points at missing tab "${s.tab}"`);
});

test('curves belong to one view and do not leak into the other list', () => {
  const p = new Project();
  const [prof, plan] = p.views;
  Object.assign(p.addCurve(prof.id, 'Sheer'), { points: [[0, 0], [10, 5]] });
  Object.assign(p.addCurve(prof.id, 'Chine'), { points: [[0, 0], [10, 3]] });
  Object.assign(p.addCurve(plan.id, 'Sheer'), { points: [[0, 0], [10, 8]] });

  assert.deepEqual(p.curvesFor(prof.id).map((c) => c.name), ['Sheer', 'Chine']);
  assert.deepEqual(p.curvesFor(plan.id).map((c) => c.name), ['Sheer']);
  // The two "Sheer" curves are distinct objects with distinct geometry.
  const a = p.curvesFor(prof.id)[0], b = p.curvesFor(plan.id)[0];
  assert.notEqual(a.id, b.id);
  assert.notDeepEqual(a.points, b.points);
  // Deleting one leaves the other alone.
  p.removeCurve(a.id);
  assert.deepEqual(p.curvesFor(plan.id).map((c) => c.name), ['Sheer']);
});

test('the same name in both views is what pairs them — a suffix breaks it', () => {
  const paired = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['Sheer', 'Chine'],
  }), { hasImage: true });
  assert.equal(step(paired, 'check').items.filter((i) => /no curve of that name/.test(i.label)).length, 0);

  const suffixed = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['SheerHB', 'ChineHB'],
  }), { hasImage: true });
  const flagged = step(suffixed, 'check').items.filter((i) => /no curve of that name/.test(i.label));
  assert.equal(flagged.length, 2, 'both suffixed curves should be flagged as unpaired');
});

test('a profile curve with no partner is normal and is not reported', () => {
  // Keel, stem and transom exist only in the profile. Flagging them would be
  // telling the user off for doing exactly the right thing.
  const g = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet', 'Stem', 'Transom'],
    planCurves: ['Sheer', 'Chine'],
  }), { hasImage: true });
  const flagged = step(g, 'check').items.filter((i) => /no curve of that name/.test(i.label));
  assert.deepEqual(flagged, [], flagged.map((f) => f.label).join(' | '));
});

test('a half-breadth curve with no partner IS reported — it has no height', () => {
  const g = buildGuide(project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['Sheer', 'Chine', 'Deck edge'],
  }), { hasImage: true });
  const flagged = step(g, 'check').items.filter((i) => /"Deck edge"/.test(i.label));
  assert.equal(flagged.length, 1);
  assert.match(flagged[0].label, /nothing gives it a height/);
});

test('a height typed into a curve counts the same as one read from its name', () => {
  const p = project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet'],
    planCurves: ['Sheer', 'Chine', 'W.L. A'],
  });
  const lettered = p.curvesFor(p.views[1].id).find((c) => c.name === 'W.L. A');

  let g = buildGuide(p, { hasImage: true });
  assert.ok(step(g, 'check').items.some((i) => /"W\.L\. A"/.test(i.label)),
    'a lettered waterline with no height should be flagged');

  lettered.plane = 18;                        // the user types it in
  g = buildGuide(p, { hasImage: true });
  assert.ok(!step(g, 'check').items.some((i) => /"W\.L\. A"/.test(i.label)),
    'once it has a height it must stop being flagged');
  const wl = step(g, 'curves-halfbreadth').items.find((i) => i.label === 'Waterlines');
  assert.equal(wl.state, 'done');
  assert.match(wl.detail, /W\.L\. A/);
});

test('Transom is offered in both views — it is the one curve traced twice', async () => {
  const { CURVE_PRESETS } = await import('../js/model.js');
  assert.ok(CURVE_PRESETS.profile.some((n) => /transom/i.test(n)), 'missing from the profile list');
  assert.ok(CURVE_PRESETS.halfbreadth.some((n) => /transom/i.test(n)),
    'missing from the half-breadth list — there would be no way to pick it');
});

test('a transom in the PLAN alone is the one combination that gives nothing', () => {
  // Traced in the profile it derives, and traced in both the plan one wins —
  // so the only real mistake is the plan without the profile, because it is the
  // profile line that places the transom and gives its rake at all.
  const guide = (profileCurves, planCurves) => buildGuide(project({
    calProfile: true, calPlan: true, stations: true, profileCurves, planCurves,
  }), { hasImage: true });
  const complains = (g) => step(g, 'check').items.some((i) => /transom is traced in/i.test(i.label));

  const HULL = ['Sheer', 'Chine', 'Keel / rabbet'];
  assert.ok(complains(guide(HULL, ['Sheer', 'Chine', 'Transom'])),
    'a transom in the plan alone should be reported');
  assert.ok(!complains(guide([...HULL, 'Transom'], ['Sheer', 'Chine'])),
    'a transom in the profile alone is all that is needed — it derives');
  assert.ok(!complains(guide([...HULL, 'Transom'], ['Sheer', 'Chine', 'Transom'])),
    'traced in both is fine');
  assert.ok(!complains(guide(HULL, ['Sheer', 'Chine'])),
    'no transom at all is a double-ender, not a fault');
});


// ─── the app actually reaches the browser ─────────────────────────────────
// A folder of ES modules with no build step is pleasant to work on and has
// exactly one sharp edge: browsers cache every module URL on its own, so
// bumping the entry point ships nothing. The import map in index.html is what
// fixes that, and it is only correct while it covers every module.
test('index.html is stamped for the current CONTENT, not just the version', async () => {
  const { stampedHtml, stampToken } = await import('../tools/stamp.mjs');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal(html, stampedHtml(), 'index.html is stale — run: node tools/stamp.mjs');
  // Keyed on a hash of the modules, so editing one and forgetting to bump the
  // version cannot leave the browser serving the old code.
  assert.match(stampToken(), /^[\d.-]+\.[0-9a-f]{8}$/);
});

test('the import map covers every module, so one bump busts them all', async () => {
  const { stampToken } = await import('../tools/stamp.mjs');
  const dir = new URL('../js/', import.meta.url);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  const v = stampToken();

  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const key = `./js/${file}`;
    assert.ok(map.imports[key], `${file} is not in the import map, so it will be served stale`);
    assert.equal(map.imports[key], `${key}?v=${v}`, `${file} is mapped to the wrong version`);
  }
});

test('the guide catches a centreline clicked on the wrong line', () => {
  // The error that hides best: sections stay smooth, panels develop, and only
  // an absolute gives it away. This one has to reach the Guide, because by the
  // time it reaches the export the user has stopped looking for mistakes.
  const p = project({
    calProfile: true, calPlan: true, stations: true,
    profileCurves: ['Sheer', 'Chine', 'Keel / rabbet', 'Stem'],
    planCurves: ['Sheer', 'Chine', 'W.L. 12'],
  });
  // The fixture traces every curve flat at 20, so they already fail to close;
  // give them a proper taper to zero first, then shift the centreline.
  const plan = p.views[1];
  for (const c of p.curvesFor(plan.id)) {
    c.points = ST.map((x, i) => px(x, 20 * (1 - (i / (ST.length - 1)) ** 2)));
  }
  assert.equal(step(buildGuide(p, { hasImage: true }), 'check').items
    .filter((i) => /bow does not come to a point/i.test(i.label)).length, 0,
    'a hull that closes should not be accused');

  plan.calibration.datum = -6;
  const said = step(buildGuide(p, { hasImage: true }), 'check').items.map((i) => i.label);
  assert.ok(said.some((l) => /bow does not come to a point/i.test(l)),
    said.join(' | '));
  assert.ok(said.some((l) => /datum offset/i.test(l)), 'and it should say what to do');
});

test('the vendored three.js is mapped and hashed, so an upgrade cannot be served stale', async () => {
  const { stampToken, stampedHtml } = await import('../tools/stamp.mjs');
  const map = JSON.parse(stampedHtml().match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  const v = stampToken();
  assert.equal(map.imports.three, `./vendor/three.module.js?v=${v}`);
  assert.equal(map.imports['three/addons/OrbitControls.js'], `./vendor/OrbitControls.js?v=${v}`);
});
