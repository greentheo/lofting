// The lofting sheet has to be RIGHT at full size — every line where it claims
// to be, every datum honest — and it has to physically fit the stock.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { buildLoftSheets, segmentStations, profileCurves, loftSheetDxf } from '../js/loftsheet.js';
import { prepareSections } from '../js/cadexport.js';
import { ascii, dxfDocument } from '../js/dxf.js';
import { parseLength } from '../js/units.js';

const SPAN = 192, ST = Array.from({ length: 9 }, (_, i) => i * 24);
const px = (X, H) => [X, 1000 - H];
const cal = () => new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
const sheerH = (x) => 26 + 12 * (x / SPAN) ** 1.8;

function makeProject() {
  const p = new Project();
  p.name = 'test skiff';
  p.views[0].calibration = cal();
  p.views[1].calibration = cal();
  p.setStations(ST.map((x, i) => ({ name: String(i), x })));
  const t = (v, n, f) => Object.assign(p.addCurve(v.id, n), { points: ST.map((x) => px(x, f(x))) });
  t(p.views[0], 'Sheer', sheerH);
  t(p.views[0], 'Chine', (x) => 8 + 9 * (x / SPAN) ** 2.4);
  t(p.views[0], 'Keel / rabbet', (x) => 1.5 + 3 * (x / SPAN) ** 3);
  t(p.views[1], 'Sheer', (x) => 30 * Math.sin(Math.PI * (1 - x / SPAN) ** 0.62) ** 0.9 + 1);
  t(p.views[1], 'Chine', (x) => 26 * Math.sin(Math.PI * (1 - x / SPAN) ** 0.55) ** 0.9 + 0.5);
  return p;
}
const build = (p, opts) => buildLoftSheets(p, prepareSections(p, { scale: 1, ...opts }).sections,
                                           { scale: 1, ...opts });

test('long curves are split at stations, and segments share their ends', () => {
  const stations = ST.map((x, i) => ({ name: String(i), x }));
  const runs = segmentStations(stations, 93);
  assert.ok(runs.length > 1, 'a 16ft boat cannot fit an 8ft sheet in one run');
  for (const r of runs) {
    assert.ok(stations[r.to].x - stations[r.from].x <= 93, 'a run overflowed the sheet');
  }
  assert.equal(runs[0].from, 0);
  assert.equal(runs.at(-1).to, stations.length - 1, 'the last station must be reached');
  for (let i = 1; i < runs.length; i++) {
    assert.equal(runs[i].from, runs[i - 1].to, 'segments must share a station to register against');
  }
});

test('every band fits inside the stock', () => {
  const { sheets, warnings } = build(makeProject(), { sheetLength: 96, sheetWidth: 48, margin: 1.5 });
  assert.ok(sheets.length >= 1);
  assert.deepEqual(warnings, []);
  for (const sheet of sheets) {
    for (const { band, ox, oy } of sheet.bands) {
      assert.ok(ox >= 0 && ox + band.width <= 96 + 1e-9, `band off the sheet in x: ${ox}..${ox + band.width}`);
      assert.ok(oy >= 0 && oy + band.height <= 48 + 1e-9, `band off the sheet in y: ${oy}..${oy + band.height}`);
    }
  }
});

test('bands on a sheet never overlap', () => {
  const { sheets } = build(makeProject(), {});
  for (const sheet of sheets) {
    const boxes = sheet.bands.map(({ band, oy }) => ({ v0: oy, v1: oy + band.height }));
    boxes.sort((a, b) => a.v0 - b.v0);
    for (let i = 1; i < boxes.length; i++) {
      assert.ok(boxes[i].v0 >= boxes[i - 1].v1 - 1e-9, 'two bands overlap vertically');
    }
  }
});

test('the curve is drawn at true size above a stated datum', () => {
  const p = makeProject();
  const { sheets } = build(p, {});
  // Find the first sheer band and read its label back.
  let found = null;
  for (const sheet of sheets) {
    for (const { band, ox, oy } of sheet.bands) {
      if (band.kind !== 'profile' || !/sheer/i.test(band.title) || found) continue;
      found = { band, ents: band.draw(ox, oy), oy };
    }
  }
  assert.ok(found, 'no sheer band produced');
  const label = found.ents.find((e) => e.type === 'text' && /^SHEER/.test(e.text));
  assert.ok(label, 'the band must state its datum');
  const datum = parseLength(label.text.match(/datum = baseline \+ ([\d-]+)/)[1]);
  const stations = label.text.match(/stations (\S+)-(\S+)/);

  const curve = profileCurves(p, 1).find((c) => c.name === 'Sheer');
  const x0 = ST[Number(stations[1])], x1 = ST[Number(stations[2])];
  const inRange = curve.points.filter((q) => q.x >= x0 - 1e-6 && q.x <= x1 + 1e-6);
  const trueMin = Math.min(...inRange.map((q) => q.z));
  assert.equal(datum, Math.floor(trueMin), 'datum must be the floor of the segment minimum');

  // The drawn polyline must reproduce true heights relative to that datum.
  const poly = found.ents.find((e) => e.type === 'polyline' && e.layer === 'CURVE');
  const drawnRise = Math.max(...poly.points.map((q) => q.y)) - Math.min(...poly.points.map((q) => q.y));
  const trueRise = Math.max(...inRange.map((q) => q.z)) - trueMin;
  assert.ok(Math.abs(drawnRise - trueRise) < 1e-6, `drawn ${drawnRise} vs true ${trueRise}`);

  // ... and true LENGTH, which is what makes it a full-size loft.
  const drawnLen = Math.max(...poly.points.map((q) => q.x)) - Math.min(...poly.points.map((q) => q.x));
  assert.ok(Math.abs(drawnLen - (x1 - x0)) < 1e-6, `drawn ${drawnLen} vs true ${x1 - x0}`);
});

test('a station line is drawn at every station in the segment', () => {
  const p = makeProject();
  const { sheets } = build(p, {});
  const band = sheets[0].bands.find((b) => b.band.kind === 'profile');
  const ents = band.band.draw(band.ox, band.oy);
  const ticks = ents.filter((e) => e.type === 'line' && e.layer === 'STATION');
  const labels = ents.filter((e) => e.type === 'text' && /^\d+$/.test(e.text));
  assert.equal(ticks.length, labels.length, 'every station line needs a label');
  assert.ok(ticks.length >= 2);
  // and they sit at true station spacing
  const xs = ticks.map((t) => t.a.x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) {
    assert.ok(Math.abs((xs[i] - xs[i - 1]) - 24) < 1e-6, `station spacing came out ${xs[i] - xs[i - 1]}`);
  }
});

test('the body plan is mirrored only when the beam fits the sheet', () => {
  const p = makeProject();
  const wide = build(p, { sheetLength: 96 });
  const bodyWide = [].concat(...wide.sheets.map((s) => s.bands)).find((b) => b.band.kind === 'body');
  assert.ok(bodyWide, 'no body plan produced');

  const narrow = build(p, { sheetLength: 40 });
  const bodyNarrow = [].concat(...narrow.sheets.map((s) => s.bands)).find((b) => b.band.kind === 'body');
  if (bodyNarrow) {
    assert.ok(bodyNarrow.band.width < bodyWide.band.width, 'a narrow sheet should force half sections');
    assert.ok(narrow.warnings.some((w) => /half sections/.test(w)), narrow.warnings.join(' | '));
  }
});

test('nothing to loft is said plainly rather than producing an empty sheet', () => {
  const p = new Project();
  p.setStations([{ name: '0', x: 0 }, { name: '1', x: 24 }]);
  const r = buildLoftSheets(p, [], { scale: 1 });
  assert.equal(r.sheets.length, 0);
  assert.ok(r.warnings.some((w) => /Nothing to loft/.test(w)));
});

test('DXF text is folded to ASCII — R12 is not a Unicode format', () => {
  assert.equal(ascii('BODY PLAN — full'), 'BODY PLAN - full');
  assert.equal(ascii('1.5° off'), '1.5 deg off');
  assert.equal(ascii('W.L. 18″'), 'W.L. 18"');
  const doc = dxfDocument([{ type: 'text', text: 'a — b × c', at: { x: 0, y: 0 }, height: 1, layer: 'T' }]);
  // eslint-disable-next-line no-control-regex
  assert.ok(!/[^\x00-\x7f]/.test(doc), 'the DXF still contains non-ASCII bytes');
});

test('the sheet DXF declares every layer it draws on', () => {
  const p = makeProject();
  const { sheets, options } = build(p, {});
  const { entities, layers } = loftSheetDxf(sheets[0], 0, sheets.length, options);
  const used = new Set(entities.map((e) => e.layer));
  for (const l of used) assert.ok(layers.includes(l), `layer ${l} is drawn on but not declared`);
});
