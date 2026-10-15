// A printed pattern is only useful if its scale is exact, so the tests check
// real geometry in PDF points rather than just that a file came out.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Page, pdfDocument, layoutParts, layoutStockSheets, PAPER } from '../js/pdf.js';

const PT = 72;
const rect = (name, lengthIn, widthIn) => ({
  name, qty: 1, note: '',
  length: lengthIn, width: widthIn,
  outline: [{ u: 0, v: 0 }, { u: lengthIn, v: 0 }, { u: lengthIn, v: widthIn }, { u: 0, v: widthIn }],
  marks: [],
});

test('the document is structurally valid and states its page size', async () => {
  const pg = new Page(PAPER.letter.w * PT, PAPER.letter.h * PT);
  pg.path([[0, 0], [10, 10]]);
  const text = await pdfDocument([pg]).text();

  assert.ok(text.startsWith('%PDF-1.4'), 'missing header');
  assert.ok(text.trimEnd().endsWith('%%EOF'), 'missing trailer');
  assert.match(text, /\/Type \/Catalog/);
  assert.match(text, /\/Type \/Pages[^]*\/Count 1/);
  assert.match(text, /\/MediaBox \[0 0 612 792\]/, 'Letter must be 612x792 points');
  assert.equal((text.match(/\bendobj\b/g) || []).length, (text.match(/ 0 obj\b/g) || []).length);
});

test('the xref offsets actually point at their objects', async () => {
  const pg = new Page(100, 100);
  pg.text('hello', 10, 10);
  const text = await pdfDocument([pg]).text();
  const xrefAt = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.equal(text.slice(xrefAt, xrefAt + 4), 'xref', 'startxref does not point at the table');

  const rows = text.slice(xrefAt).match(/^(\d{10}) 00000 n $/gm) || [];
  assert.ok(rows.length >= 3, `only ${rows.length} xref entries`);
  rows.forEach((row, i) => {
    const off = Number(row.slice(0, 10));
    assert.match(text.slice(off, off + 12), new RegExp(`^${i + 1} 0 obj`),
      `xref entry ${i + 1} points at "${text.slice(off, off + 12)}"`);
  });
});

/**
 * The bounding box of the CLOSED subpaths only - the part outlines. The page
 * also carries a footer rule and a scale bar, and measuring those as if they
 * were the drawing is how a test convinces itself of the wrong number.
 */
function partBox(ops) {
  const lines = ops.split('\n');
  const boxes = [];
  let cur = [];
  for (const ln of lines) {
    const m = ln.match(/^([\d.-]+) ([\d.-]+) ([ml])$/);
    if (m) { cur.push([Number(m[1]), Number(m[2])]); continue; }
    if (ln === 'h') {
      boxes.push({
        w: Math.max(...cur.map((q) => q[0])) - Math.min(...cur.map((q) => q[0])),
        h: Math.max(...cur.map((q) => q[1])) - Math.min(...cur.map((q) => q[1])),
      });
    }
    if (ln === 'S') cur = [];
  }
  return boxes;
}

test('a part is drawn at exactly the requested scale', () => {
  // A 48in x 24in part at 1:8 must be 6in x 3in on paper = 432 x 216 points.
  const { pages } = layoutParts([rect('P', 48, 24)], { paper: 'letter', scale: 8, marginIn: 0.5 });
  assert.equal(pages.length, 1);
  const boxes = partBox(pages[0].content);
  assert.equal(boxes.length, 1, 'one closed outline expected');
  assert.ok(Math.abs(boxes[0].w - 48 * PT / 8) < 0.5, `width came out ${boxes[0].w}pt, wanted 432`);
  assert.ok(Math.abs(boxes[0].h - 24 * PT / 8) < 0.5, `height came out ${boxes[0].h}pt, wanted 216`);
});

test('halving the scale halves the drawing', () => {
  const at8 = partBox(layoutParts([rect('P', 48, 24)], { paper: 'letter', scale: 8 }).pages[0].content)[0];
  const at16 = partBox(layoutParts([rect('P', 48, 24)], { paper: 'letter', scale: 16 }).pages[0].content)[0];
  assert.ok(Math.abs(at8.w / at16.w - 2) < 0.02, `not linear: ${at8.w} vs ${at16.w}`);
  assert.ok(Math.abs(at8.h / at16.h - 2) < 0.02);
});

test('a part too big for the paper is reported, never silently shrunk', () => {
  // A 16ft panel at 1:8 is 24in on paper - it cannot go on Letter.
  const { pages, tooBig } = layoutParts([rect('long panel', 192, 20)], { paper: 'letter', scale: 8 });
  assert.equal(tooBig.length, 1);
  assert.equal(tooBig[0].name, 'long panel');
  assert.equal(pages.length, 0, 'nothing should be drawn for it');
  // and it does fit once the scale is small enough
  const smaller = layoutParts([rect('long panel', 192, 20)], { paper: 'letter', scale: 32 });
  assert.equal(smaller.tooBig.length, 0);
  assert.equal(smaller.pages.length, 1);
});

test('parts flow onto more pages rather than overlapping', () => {
  const many = Array.from({ length: 12 }, (_, i) => rect(`part ${i}`, 40, 30));
  const { pages, tooBig } = layoutParts(many, { paper: 'letter', scale: 8 });
  assert.equal(tooBig.length, 0);
  assert.ok(pages.length > 1, 'twelve parts should not fit one page');
  const drawn = pages.reduce((a, p) => a + (p.content.match(/ m$/gm) || []).length, 0);
  assert.ok(drawn >= many.length, `only ${drawn} paths for ${many.length} parts`);
});

test('every page carries its scale and a measured bar', () => {
  const { pages } = layoutParts([rect('P', 40, 20)], {
    paper: 'a4', scale: 12, title: 'My boat', unitLabel: (i) => `${i}in`,
  });
  const ops = pages[0].content;
  assert.match(ops, /\(My boat - 1:12 - page 1 of 1\)/);
  assert.match(ops, /\(\d+in at full size\)/);
});

test('A4 comes out the right size in points', async () => {
  const { pages } = layoutParts([rect('P', 10, 10)], { paper: 'a4', scale: 4 });
  const text = await pdfDocument(pages).text();
  const box = text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(Math.abs(Number(box[1]) - 210 / 25.4 * PT) < 0.5, `A4 width ${box[1]}pt`);
  assert.ok(Math.abs(Number(box[2]) - 297 / 25.4 * PT) < 0.5, `A4 height ${box[2]}pt`);
});

// ─── stock-sheet proofs ───────────────────────────────────────────────────
const placed = (name, l, w, du = 0, dv = 0) => ({
  piece: { ...rect(name, l, w), label: name }, du, dv,
});

test('the page turns landscape to match a sheet of plywood', () => {
  const r = layoutStockSheets([{ placed: [] }], { paper: 'letter', sheetLength: 96, sheetWidth: 48 });
  assert.equal(r.landscape, true);
  assert.ok(r.pageW > r.pageH, `page came out ${r.pageW} x ${r.pageH}`);
  assert.ok(Math.abs(r.pageW - 11) < 1e-9 && Math.abs(r.pageH - 8.5) < 1e-9);
});

test('the scale is derived from the paper and rounded to something measurable', () => {
  // Letter landscape: 10in usable across, 96in of stock -> 1:9.6 exactly, so 1:10.
  const letter = layoutStockSheets([{ placed: [] }], { paper: 'letter', sheetLength: 96, sheetWidth: 48 });
  assert.equal(letter.scale, 10, 'a ruler-friendly ratio, not 9.6');

  const tabloid = layoutStockSheets([{ placed: [] }], { paper: 'tabloid', sheetLength: 96, sheetWidth: 48 });
  assert.equal(tabloid.scale, 6, 'bigger paper should give a bigger drawing');
  assert.ok(tabloid.scale < letter.scale);
});

test('the whole sheet always fits the printable area', () => {
  for (const paper of Object.keys(PAPER)) {
    for (const [L, W] of [[96, 48], [120, 60], [48, 48]]) {
      const r = layoutStockSheets([{ placed: [] }], { paper, sheetLength: L, sheetWidth: W, marginIn: 0.5 });
      const drawnW = L / r.scale, drawnH = W / r.scale;
      assert.ok(drawnW <= r.pageW - 1 + 1e-9,
        `${paper} ${L}x${W}: sheet ${drawnW.toFixed(2)}in wide on a ${r.pageW}in page`);
      assert.ok(drawnH <= r.pageH - 1 - 0.45 + 1e-9,
        `${paper} ${L}x${W}: sheet ${drawnH.toFixed(2)}in tall on a ${r.pageH}in page`);
    }
  }
});

test('one page per stock sheet, each drawing its own stock outline', () => {
  const sheets = [{ placed: [placed('a', 40, 20)] },
                  { placed: [placed('b', 30, 25)] },
                  { placed: [placed('c', 20, 20)] }];
  const { pages } = layoutStockSheets(sheets, { paper: 'letter', sheetLength: 96, sheetWidth: 48 });
  assert.equal(pages.length, 3);
  for (const pg of pages) {
    const closed = partBox(pg.content);
    assert.ok(closed.length >= 2, 'stock outline plus at least one part');
  }
});

test('the stock outline is drawn at exactly the derived scale', () => {
  const { pages, scale } = layoutStockSheets([{ placed: [] }],
    { paper: 'letter', sheetLength: 96, sheetWidth: 48 });
  const box = partBox(pages[0].content)[0];
  assert.ok(Math.abs(box.w - (96 / scale) * PT) < 0.5, `stock drew ${box.w}pt wide`);
  assert.ok(Math.abs(box.h - (48 / scale) * PT) < 0.5, `stock drew ${box.h}pt tall`);
});

test('a part keeps its position on the stock when the sheet is scaled', () => {
  // A part offset 24in along the stock must land a quarter of the way across.
  const { pages, scale } = layoutStockSheets([{ placed: [placed('p', 12, 12, 24, 0)] }],
    { paper: 'letter', sheetLength: 96, sheetWidth: 48 });
  const boxes = partBox(pages[0].content);
  assert.equal(boxes.length, 2);
  const ops = pages[0].content.split('\n');
  const xs = ops.map((l) => l.match(/^([\d.-]+) [\d.-]+ m$/)).filter(Boolean).map((m) => Number(m[1]));
  // second subpath starts 24in (scaled) right of the stock's left edge
  assert.ok(Math.abs((xs[1] - xs[0]) - (24 / scale) * PT) < 0.5,
    `part offset drew as ${(xs[1] - xs[0]).toFixed(1)}pt, wanted ${((24 / scale) * PT).toFixed(1)}`);
});

test('every stock page states its scale and the stock size', () => {
  const { pages } = layoutStockSheets([{ placed: [] }], {
    paper: 'letter', sheetLength: 96, sheetWidth: 48,
    title: 'My boat', stockLabel: '4-0-0 x 8-0-0', unitLabel: (i) => `${i}in`,
  });
  assert.match(pages[0].content, /\(My boat - stock sheet 1 of 1 - 4-0-0 x 8-0-0 at 1:10\)/);
  assert.match(pages[0].content, /\(\d+in at full size\)/);
});
