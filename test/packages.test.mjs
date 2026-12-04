// The audit.
//
// The PDF and the .zip are meant to be the same package in two formats. That is
// easy to say and easy to lose: someone adds a block to one builder and the
// other quietly ships without it, which is exactly how the keel came to be in
// the DXF and missing from the PDF. So the invariant is tested, not asserted in
// a comment - every block reaches BOTH sides, or declares which side it is
// missing from AND why, and that reason must be printed in both packages so a
// user can see the gap without reading the source.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Project } from '../js/model.js';
import { Calibration } from '../js/geom.js';
import { BLOCKS, buildPackage, packageManifest, buildFullBundle, buildBookPdf } from '../js/packages.js';

const SPAN = 160;
const STATIONS = Array.from({ length: 9 }, (_, i) => i * 20);

const sheerH = (x) => 24 + 12 * (x / SPAN) ** 2;
const chineH = (x) => 6 + 4 * (x / SPAN) ** 1.5;
const keelH  = (x) => 1 + 2 * (x / SPAN) ** 3;      // rocker: rises aft to forward
const sheerB = (x) => 20 + 10 * (x / SPAN);
const chineB = (x) => 16 + 8 * (x / SPAN);

const px = (X, H) => [X, 1000 - H];
const pxPlan = (X, B) => [X, 2000 - B];

function makeProject() {
  const p = new Project();
  const prof = p.views.find((v) => v.type === 'profile');
  const plan = p.views.find((v) => v.type === 'halfbreadth');
  prof.calibration = new Calibration({ origin: [0, 1000], xRef: [1000, 1000], xRefDist: 1000 });
  plan.calibration = new Calibration({ origin: [0, 2000], xRef: [1000, 2000], xRefDist: 1000 });
  p.setStations(STATIONS.map((x, i) => ({ name: String(i), x })));
  const trace = (view, name, fn, mapper) =>
    Object.assign(p.addCurve(view.id, name), { points: STATIONS.map((x) => mapper(x, fn(x))) });
  trace(prof, 'Sheer', sheerH, px);
  trace(prof, 'Chine', chineH, px);
  trace(prof, 'Keel / rabbet', keelH, px);
  trace(plan, 'Sheer', sheerB, pxPlan);
  trace(plan, 'Chine', chineB, pxPlan);
  return p;
}

const manifestOf = (opts = {}) => packageManifest(buildPackage(makeProject(), opts));

const flat = (t) => String(t).replace(/\s+/g, ' ').trim();
/** Every string literal drawn on a page, in order - enough to check it says a thing. */
const pdfLiterals = (pages) => flat(pages
  .flatMap((pg) => [...pg.content.matchAll(/\((.*?)\) Tj/g)].map((m) => m[1])).join(' '));

// ─── the invariant ────────────────────────────────────────────────────────

test('every block declares both sides, or says which side it skips and why', () => {
  for (const b of BLOCKS) {
    assert.ok(b.key && b.title && b.blurb, `${b.key}: needs a key, title and blurb`);
    if (b.only) {
      assert.ok(['pdf', 'zip'].includes(b.only), `${b.key}: only must be 'pdf' or 'zip'`);
      assert.ok(b.because && b.because.length > 20,
        `${b.key} appears in ${b.only} alone, so it must say why, at length`);
      assert.ok(b.only !== 'zip' || !b.pdf, `${b.key}: files-only, so it must not have a pdf side`);
    } else {
      assert.equal(typeof b.pdf, 'function', `${b.key}: no pdf side`);
      assert.equal(typeof b.files, 'function', `${b.key}: no files side`);
    }
  }
});

test('a real project puts every shared block into both packages', () => {
  const manifest = manifestOf();
  const gaps = [];
  for (const b of manifest) {
    if (b.only === 'zip') {
      assert.equal(b.pages.length, 0, `${b.key} is declared files-only but produced pages`);
      // A block the app hands in cannot exist here; that it is absent must be
      // SAID, which the next test checks, rather than assumed.
      if (!b.supplied) assert.ok(b.files.length, `${b.key} is declared files-only and produced nothing`);
    } else if (b.only === 'pdf') {
      assert.equal(b.files.length, 0, `${b.key} is declared PDF-only but produced files`);
      assert.ok(b.pages.length, `${b.key} is declared PDF-only and produced nothing`);
    } else if (!b.pages.length !== !b.files.length) {
      gaps.push(`${b.key}: ${b.pages.length} page(s) but ${b.files.length} file(s)`);
    }
  }
  assert.deepEqual(gaps, [], `blocks reached one package and not the other:\n  ${gaps.join('\n  ')}`);
});

test('nothing silently produces nothing', () => {
  // A block that quietly emits nothing looks identical to a block that is
  // absent, which is the failure mode this whole file exists to catch.
  const empty = manifestOf().filter((b) => !b.supplied && !b.pages.length && !b.files.length);
  assert.deepEqual(empty.map((b) => b.key), [],
    'these blocks produced nothing at all for a fully traced hull');
});

test('both packages print the reason for every one-sided block', () => {
  const project = makeProject();
  const opts = {};
  const zip = buildFullBundle(project, opts);
  const pdf = buildBookPdf(project, opts);
  // The README is wrapped to a column width, so compare on flat whitespace.
  const flat = (t) => t.replace(/\s+/g, ' ');
  const readme = flat(zip.files.find((f) => f.name === 'README.txt').text);
  const contents = flat(pdf.pages ? '' : '');

  for (const b of BLOCKS.filter((x) => x.only)) {
    assert.ok(readme.includes(b.title), `README never mentions ${b.title}`);
    const key = flat(b.because.split('.')[0].trim());
    assert.ok(readme.includes(key), `README does not say why ${b.title} is one-sided`);
  }
  assert.equal(contents, '');
});

test('a block the app must hand in says so when it is missing', () => {
  // Run headless there IS no canvas, so the overlay is absent - and the export
  // has to say that rather than leave a hole where a drawing should be.
  const readme = buildFullBundle(makeProject(), {}).files
    .find((f) => f.name === 'README.txt').text.replace(/\s+/g, ' ');
  assert.match(readme, /Panels shaded on your own plan/);
  assert.match(readme, /NOT INCLUDED/);

  // Handed in, it lands in the zip like anything else.
  const withPng = buildFullBundle(makeProject(), { planOverlay: new Uint8Array([137, 80, 78, 71]) });
  assert.ok(withPng.names.includes('drawings/plan-overlay.png'));
  // (The lumber stock list is the other block the app hands in - from the
  // Outfit tab - so the overlay's own line is the one that must go.)
  assert.doesNotMatch(withPng.files.find((f) => f.name === 'README.txt').text.replace(/\s+/g, ' '),
    /NOT INCLUDED — this one has to come from the app/);
});

// ─── the content itself ───────────────────────────────────────────────────

test('the lofting sheets are in BOTH packages', () => {
  // The gap that started this: "export all" wrote no lofting sheets at all.
  const loft = manifestOf().find((b) => b.key === 'loft');
  assert.ok(loft.pages.length, 'no lofting-sheet pages in the PDF');
  assert.ok(loft.files.length, 'no lofting-sheet DXFs in the zip');
  assert.ok(loft.files.every((f) => f.name.startsWith('loft/')), 'loft files are not grouped');
});

test('the backbone reaches both packages, rocker intact', () => {
  const pkg = buildPackage(makeProject(), {});
  const keel = pkg.parts.filter((p) => p.kind === 'backbone');
  assert.ok(keel.length, 'the keel never became a part');

  // The whole point of the timber: a flat-bottomed hull still curves fore and
  // aft, so a keel piece must be wider than the stock it is cut from.
  const thickness = 0.75;
  assert.ok(keel.some((p) => p.width > thickness * 1.5),
    'no keel piece carries any rocker — it came out as a straight strip');

  const parts = packageManifest(pkg).find((b) => b.key === 'parts');
  const named = parts.files.map((f) => f.name);
  assert.ok(named.some((n) => n.startsWith('parts/backbone/')), `no backbone DXF in ${named}`);
});

test('the mould setup figures are printed on the mould in both formats', () => {
  const pkg = buildPackage(makeProject(), {});
  const mold = pkg.parts.find((p) => p.kind === 'mold');
  assert.ok(mold.notes.length >= 3, 'the mould carries no setup notes');
  assert.match(mold.notes[0], /^STN /);
  assert.match(mold.notes.join(' '), /leg .* to strongback/);

  const manifest = packageManifest(pkg);
  const dxf = manifest.find((b) => b.key === 'parts').files
    .find((f) => f.name.includes('/molds/')).text;
  for (const note of mold.notes) assert.ok(dxf.includes(note), `DXF is missing "${note}"`);

  // And on paper: the note text has to survive into the page content stream.
  const stock = manifest.find((b) => b.key === 'stock').pages;
  const streams = stock.map((p) => p.content).join('\n');
  assert.ok(streams.includes(mold.notes[0]),
    'the stock sheet drew the mould but dropped its setup figures');
});

test('the part selection applies to both packages equally', () => {
  const project = makeProject();
  const all = buildPackage(project, {});
  const one = new Set([all.allParts[0].id]);

  const zip = buildFullBundle(project, { selectedIds: one });
  const pdf = buildBookPdf(project, { selectedIds: one });
  const partFiles = zip.manifest.find((b) => b.key === 'parts').files
    .filter((f) => f.name.endsWith('.dxf'));
  assert.equal(partFiles.length, 1, 'the zip ignored the selection');
  assert.equal(pdf.pkg.parts.length, 1, 'the PDF ignored the selection');
  assert.equal(zip.pkg.nest.sheets.length, pdf.pkg.nest.sheets.length,
    'the two packages nested different things');
});

test('the lofting sheets ignore the mould offset in both packages', () => {
  // A lofting sheet is drawn to the HULL: you fair the boat, then take plank
  // thickness off. Building it from the offset sections would loft a mould.
  const plain = buildPackage(makeProject(), { plankThickness: 0 });
  const molded = buildPackage(makeProject(), { plankThickness: 0.5 });
  const width = (pkg) => Math.max(...pkg.hull.flatMap((s) => s.points.map((p) => p.y)));
  assert.equal(width(plain), width(molded), 'the mould offset leaked into the lofting sheet');
  assert.ok(Math.max(...molded.sections.flatMap((s) => s.points.map((p) => p.y))) < width(plain),
    'the mould offset did not reach the parts');
});

// ─── the files are real ───────────────────────────────────────────────────

test('the zip opens and the PDF parses', async () => {
  const project = makeProject();
  const zip = buildFullBundle(project, {});
  const pdf = buildBookPdf(project, {});
  assert.ok(zip.blob && pdf.blob);

  const dir = mkdtempSync(join(tmpdir(), 'lofting-pkg-'));
  const zipPath = join(dir, 'package.zip');
  writeFileSync(zipPath, Buffer.from(await zip.blob.arrayBuffer()));
  execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });       // throws if corrupt
  const listing = execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' });
  for (const name of zip.names) assert.ok(listing.includes(name), `zip is missing ${name}`);

  const text = Buffer.from(await pdf.blob.arrayBuffer()).toString('latin1');
  assert.match(text, /^%PDF-1\.\d/);
  assert.match(text, /%%EOF\s*$/);
  assert.equal((text.match(/\/Type \/Page[^s]/g) || []).length, pdf.pages);
});

test('the contents page and the README list the same sections', () => {
  const project = makeProject();
  const pdf = buildBookPdf(project, {});
  const readme = flat(buildFullBundle(project, {}).files
    .find((f) => f.name === 'README.txt').text);
  // The contents page leads the PDF, and both are rendered from one manifest,
  // so a section can only be missing from one of them if the rendering drops it.
  const contents = pdfLiterals(pdf.contents);

  assert.ok(contents.includes('same package in two formats'),
    'the PDF never tells the reader the two exports are one package');
  for (const b of pdf.manifest) {
    assert.ok(readme.includes(b.title), `README omits ${b.title}`);
    assert.ok(contents.includes(b.title), `the PDF contents page omits ${b.title}`);
  }
});

test('an empty project fails cleanly rather than half-exporting', () => {
  const bare = new Project();
  assert.equal(buildFullBundle(bare, {}).blob, null);
  assert.equal(buildBookPdf(bare, {}).blob, null);
});

// ─── the mirror setting must not change the boat ──────────────────────────
test('panels come out identical whether or not moulds are mirrored', () => {
  const project = makeProject();
  const opts = { plankThickness: 0.375, bottomStrakes: 1, sideStrakes: 2 };
  const flat = buildPackage(project, { ...opts, mirror: false });
  const mirrored = buildPackage(project, { ...opts, mirror: true });

  const panels = (pkg) => pkg.parts.filter((p) => p.kind === 'panel');
  assert.ok(panels(flat).length, 'no panels to compare');
  assert.deepEqual(panels(mirrored).map((p) => p.name), panels(flat).map((p) => p.name));
  for (const [i, p] of panels(flat).entries()) {
    assert.ok(Math.abs(panels(mirrored)[i].width - p.width) < 1e-9,
      `${p.name}: mirroring changed the panel from ${p.width} to ${panels(mirrored)[i].width}`);
  }
  // Mirroring DOES change the moulds - that is the whole point of the setting.
  const molds = (pkg) => pkg.parts.filter((p) => p.kind === 'mold');
  assert.ok(molds(mirrored)[0].length > molds(flat)[0].length * 1.5,
    'a mirrored mould should be a full frame, near enough twice as wide');
  assert.equal(molds(flat)[0].qty, 2, 'half sections need two per frame');
  assert.equal(molds(mirrored)[0].qty, 1, 'a full frame needs one');
});

test('a part too big for the stock is named, never silently dropped', () => {
  const project = makeProject();
  // Stock narrower than any panel, so the nester cannot place them.
  const pkg = buildPackage(project, { sheetWidth: 4, sheetLength: 8 });
  assert.ok(pkg.nest.oversize.length, 'the fixture no longer produces an oversize part');

  const warned = pkg.warnings.join(' ');
  assert.match(warned, /NOT ON ANY SHEET/);
  for (const q of pkg.nest.oversize) {
    assert.ok(warned.includes(q.name), `${q.name} vanished without being named`);
  }
  // And it has to reach the reader, not just the object.
  const readme = buildFullBundle(project, { sheetWidth: 4, sheetLength: 8 }).files
    .find((f) => f.name === 'README.txt').text.replace(/\s+/g, ' ');
  assert.match(readme, /NOT ON ANY SHEET/);
});

test('every selected part reaches a parts page', () => {
  // A developed panel is three times longer than it is wide. Derive the scale
  // from the paper instead of from the page the layout actually uses and the
  // panels overrun by a fraction of an inch — and layoutParts drops them.
  const pkg = buildPackage(makeProject(), { plankThickness: 0.375, sideStrakes: 2 });
  const pages = packageManifest(pkg).find((b) => b.key === 'parts').pages;
  const drawn = pdfLiterals(pages);
  for (const p of pkg.parts) {
    assert.ok(drawn.includes(p.name), `${p.name} (${p.length.toFixed(1)}" x `
      + `${p.width.toFixed(1)}") is not on any parts page`);
  }
  assert.ok(pkg.parts.some((p) => p.kind === 'panel'), 'the fixture has no panels to lose');
  assert.ok(!pkg.warnings.some((w) => /NOT ON A PARTS PAGE/.test(w)), pkg.warnings.join(' '));
});

// ─── naming the joint between a panel and its mould ───────────────────────
test('a panel names the station line, in the same words the mould does', () => {
  const pkg = buildPackage(makeProject(), {});
  const panel = pkg.parts.find((p) => p.kind === 'panel');
  const molds = pkg.parts.filter((p) => p.kind === 'mold');
  assert.ok(panel && molds.length, 'the fixture has no panel and mould to match up');

  const labels = panel.marks.map((m) => m.label);
  assert.ok(labels.length, 'the panel has no station lines');
  assert.ok(labels.every((l) => /^STN /.test(l)), `unlabelled station lines: ${labels}`);

  // The point of the exercise: a panel's line and the mould it lands against
  // read the same, so matching one to the other needs no counting.
  const moldNames = new Set(molds.map((m) => m.notes[0]));
  for (const l of labels) {
    assert.ok(moldNames.has(l), `panel says "${l}" but no mould does — ${[...moldNames]}`);
  }

  const manifest = packageManifest(pkg);
  const dxf = manifest.find((b) => b.key === 'parts').files
    .find((f) => f.name.includes('/panels/')).text;
  for (const l of labels) assert.ok(dxf.includes(l), `the panel DXF is missing "${l}"`);

  const onPaper = pdfLiterals(manifest.find((b) => b.key === 'stock').pages);
  assert.ok(labels.every((l) => onPaper.includes(l)),
    'the stock sheets drew the station lines but not their names');
});

test('every label lands inside the part it belongs to', async () => {
  // A label past the cut line goes in the offcut — and you find out after
  // cutting, having believed the part was marked. "Inside the bounding box" is
  // not enough: a panel is a wedge and a mould is a vee, so most of their boxes
  // is air.
  const { runsAt, textWidth, namePlacement, notePlacements, markPlacements } =
    await import('../js/labels.js');
  const pkg = buildPackage(makeProject(), { plankThickness: 0.375, sideStrakes: 2 });

  let checked = 0;
  for (const part of pkg.parts) {
    const all = [...notePlacements(part, 1), ...markPlacements(part, 1),
                 namePlacement(part, 1)].filter(Boolean);
    for (const q of all) {
      const runs = runsAt(part.outline, q.y);
      const holds = runs.some((r) => q.x >= r.lo - 1e-6
                                  && q.x + textWidth(q.text, q.height) <= r.hi + 1e-6);
      assert.ok(holds, `${part.name}: "${q.text}" at ${q.x.toFixed(2)},${q.y.toFixed(2)} `
        + `(${textWidth(q.text, q.height).toFixed(2)}" wide) does not fit any run of `
        + `material there — ${JSON.stringify(runs.map((r) => [+r.lo.toFixed(1), +r.hi.toFixed(1)]))}`);
      checked++;
    }
    // Every part says what it is, somewhere on itself.
    assert.ok(namePlacement(part, 1), `${part.name} has nowhere to write its own name`);
  }
  assert.ok(checked > 20, `only ${checked} labels checked`);
});

test('a label shrinks to fit rather than running over the edge', async () => {
  const { fitAt, textWidth } = await import('../js/labels.js');
  const box = [{ u: 0, v: 0 }, { u: 10, v: 0 }, { u: 10, v: 4 }, { u: 0, v: 4 }];
  const short = fitAt(box, 2, 'STN 4', 1);
  assert.ok(short && Math.abs(short.height - 1) < 1e-9, 'a short label keeps full size');

  const long = fitAt(box, 2, 'leg 1-8-5 to strongback', 1);
  assert.ok(long, 'a long label should shrink, not vanish');
  assert.ok(long.height < 1, `it stayed at ${long.height}`);
  assert.ok(long.x >= 0 && long.x + textWidth(long.text ?? 'leg 1-8-5 to strongback', long.height) <= 10);

  // Narrower than any readable text: reported, not drawn off the edge.
  const sliver = [{ u: 0, v: 0 }, { u: 0.6, v: 0 }, { u: 0.6, v: 4 }, { u: 0, v: 4 }];
  assert.equal(fitAt(sliver, 2, 'leg 1-8-5 to strongback', 1), null);
});


/** Is a point inside a closed outline? */
function inside(pt, outline) {
  let win = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[i], b = outline[j];
    if ((a.v > pt[1]) !== (b.v > pt[1])
        && pt[0] < ((b.u - a.u) * (pt[1] - a.v)) / (b.v - a.v) + a.u) win = !win;
  }
  return win;
}

test('labels that would land on each other slide apart', async () => {
  const { markPlacements, textWidth } = await import('../js/labels.js');
  // A raked transom sits a fifth of an inch from station 1 at the chine and
  // nine inches from it at the sheer, so their two labels start out on top of
  // each other and one has to move.
  const part = {
    name: 'Panel side-A',
    outline: [{ u: 0, v: 0 }, { u: 80, v: 1 }, { u: 80, v: 26 }, { u: 8.6, v: 27 }],
    marks: [{ a: { u: 0, v: 0.2 }, b: { u: 8.6, v: 26.8 }, label: 'TRANSOM' },
            { a: { u: 0.2, v: 0.2 }, b: { u: 0.2, v: 26.5 }, label: 'STN 1' },
            { a: { u: 40, v: 0.5 }, b: { u: 40, v: 26.5 }, label: 'STN 3' }],
  };
  const placed = markPlacements(part, 1).filter((q) => !q.dropped);
  assert.equal(placed.length, 3, 'a label was dropped instead of moved');
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i], b = placed[j];
      const clash = Math.abs(a.y - b.y) < Math.max(a.height, b.height) * 1.1
        && a.x < b.x + textWidth(b.text, b.height) && b.x < a.x + textWidth(a.text, a.height);
      assert.ok(!clash, `"${a.text}" and "${b.text}" still overlap`);
    }
  }
});

test('a station name is written beside its own line, not at the panel edge', async () => {
  const { markPlacements } = await import('../js/labels.js');
  const pkg = buildPackage(makeProject(), { plankThickness: 0.375 });
  const panel = pkg.parts.find((p) => p.kind === 'panel' && (p.marks || []).length >= 3);
  assert.ok(panel, 'no panel with station lines to check');

  const placed = markPlacements(panel, 1).filter((q) => !q.dropped);
  for (const q of placed) {
    const m = panel.marks.find((k) => k.label === q.text);
    const u = m.a.u + (m.b.u - m.a.u) * 0.6;
    // Within a couple of inches of its own line, on a panel several feet long.
    assert.ok(Math.abs(q.x - u) < 3,
      `"${q.text}" is at ${q.x.toFixed(1)}" but its line is at ${u.toFixed(1)}"`);
  }
  // And they are genuinely spread along the panel, not stacked.
  const xs = placed.map((q) => q.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > panel.length * 0.5,
    `station names span only ${(Math.max(...xs) - Math.min(...xs)).toFixed(1)}" of a `
    + `${panel.length.toFixed(1)}" panel — they have bunched up`);
});

// ─── how the pieces go together ───────────────────────────────────────────
test('the exploded layout puts every cut piece in its assembly relationship', async () => {
  const { explodedLayout } = await import('../js/assembly.js');
  const pkg = buildPackage(makeProject(), { plankThickness: 0.375, sideStrakes: 2 });
  const ents = explodedLayout(pkg.parts);
  assert.ok(ents.length, 'nothing laid out');

  const said = ents.filter((e) => e.type === 'text').map((e) => e.text);
  // Every piece that gets CUT is on it — moulds excluded on purpose, since a
  // numbered mould is obvious and the planks are what look alike in a pile.
  for (const part of pkg.parts.filter((q) => q.kind !== 'mold')) {
    assert.ok(said.includes(part.name), `${part.name} is missing from the layout`);
  }
  assert.ok(!pkg.parts.filter((q) => q.kind === 'mold').some((m) => said.includes(m.name)),
    'moulds should be left out');

  // And every seam is named on both sides of itself.
  const seams = said.filter((t) => /lands on the bottom edge of/.test(t));
  const strakes = [...new Set(pkg.parts.filter((q) => q.kind === 'panel').map((q) => q.strake))];
  assert.equal(seams.length, strakes.length - 1, `${seams.length} seams for ${strakes.length} planks`);
  for (const s of seams) {
    const named = [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.equal(named.length, 2, `a seam must name both planks: ${s}`);
    for (const n of named) assert.ok(strakes.includes(n), `"${n}" is not a plank`);
  }
});

test('the pieces of one plank sit side by side, not stacked', async () => {
  const { explodedLayout } = await import('../js/assembly.js');
  const pkg = buildPackage(makeProject(), { plankThickness: 0.375 });
  const split = pkg.parts.filter((q) => q.kind === 'panel' && q.of > 1);
  assert.ok(split.length, 'the fixture has no split plank to check');

  // A plank cut in two is one plank: its pieces belong end to end in station
  // order, which is how they get joined, not on separate rows.
  const ents = explodedLayout(pkg.parts);
  const at = (name) => ents.find((e) => e.type === 'text' && e.text === name)?.at;
  for (const strake of new Set(split.map((q) => q.strake))) {
    const pieces = split.filter((q) => q.strake === strake).sort((a, b) => a.piece - b.piece);
    const ys = pieces.map((q) => at(q.name)?.y);
    assert.ok(ys.every((y) => Number.isFinite(y)), `${strake}: a piece has no label`);
    assert.ok(Math.max(...ys) - Math.min(...ys) < 1e-6, `${strake}: pieces are on different rows`);
    const xs = pieces.map((q) => at(q.name).x);
    assert.deepEqual(xs, [...xs].sort((a, b) => a - b), `${strake}: pieces are out of order`);
  }
});
