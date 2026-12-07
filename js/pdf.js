// A minimal vector PDF writer, so drawings can be printed at a known scale.
//
// PDF is a text format with a byte-offset index, which is the only fiddly part.
// Writing it directly beats pulling in a library for what amounts to moveto,
// lineto, stroke and a line of Helvetica — and it keeps the whole app a folder
// of files you can open with no build step.
//
// PDF user space is 1/72 inch, so a drawing at 1:8 puts one real inch at 9
// units. That relationship is the entire point: a printed sheet you can measure.

import { namePlacement, notePlacements, markPlacements } from './labels.js';

const PT_PER_INCH = 72;

export const PAPER = {
  letter: { label: 'Letter (8.5 x 11 in)', w: 8.5, h: 11 },
  a4: { label: 'A4 (210 x 297 mm)', w: 210 / 25.4, h: 297 / 25.4 },
  legal: { label: 'Legal (8.5 x 14 in)', w: 8.5, h: 14 },
  tabloid: { label: 'Tabloid (11 x 17 in)', w: 11, h: 17 },
  a3: { label: 'A3 (297 x 420 mm)', w: 297 / 25.4, h: 420 / 25.4 },
};

// PDF strings here are plain ASCII, so anything else is transliterated rather
// than dropped: a stripped em dash leaves a hole in a sentence.
const ASCII = [[/[\u2014\u2013]/g, '-'], [/[\u2018\u2019]/g, "'"], [/[\u201c\u201d]/g, '"'],
               [/\u2026/g, '...'], [/[\u00d7]/g, 'x'], [/[\u00b0]/g, ' deg'], [/\u00bd/g, '1/2']];
const esc = (s) => ASCII.reduce((t, [re, to]) => t.replace(re, to), String(s))
  .replace(/[\\()]/g, (c) => `\\${c}`)
  .replace(/[^\x20-\x7e]/g, '');
const n = (v) => (Math.abs(v) < 1e-6 ? '0' : Number(v.toFixed(3)).toString());

/** Build a content stream from drawing commands, in PDF points. */
export class Page {
  constructor(widthPt, heightPt) {
    this.w = widthPt;
    this.h = heightPt;
    this.ops = [];
  }
  lineWidth(pt) { this.ops.push(`${n(pt)} w`); return this; }
  gray(v) { this.ops.push(`${n(v)} G`); return this; }
  dash(on, off) { this.ops.push(on ? `[${n(on)} ${n(off)}] 0 d` : '[] 0 d'); return this; }
  /** @param {Array<[number,number]>} pts already in points, y up from bottom-left */
  path(pts, { close = false } = {}) {
    if (pts.length < 2) return this;
    this.ops.push(`${n(pts[0][0])} ${n(pts[0][1])} m`);
    for (let i = 1; i < pts.length; i++) this.ops.push(`${n(pts[i][0])} ${n(pts[i][1])} l`);
    if (close) this.ops.push('h');
    this.ops.push('S');
    return this;
  }
  line(a, b) { return this.path([a, b]); }
  text(str, x, y, size = 8) {
    this.ops.push('BT', `/F1 ${n(size)} Tf`, `${n(x)} ${n(y)} Td`, `(${esc(str)}) Tj`, 'ET');
    return this;
  }
  get content() { return this.ops.join('\n'); }
}

/**
 * The figures written inside a part - station, sheer, keel, leg length.
 *
 * The DXF has carried these since the setup table existed; paper was drawing
 * the shape and dropping the numbers, which is the one combination that is
 * worse than either alone: a mould you cannot set up and no hint it is missing.
 *
 * Placed in part coordinates and scaled with the drawing, but floored at a size
 * that still reads, because an unreadable note is the same as no note.
 */
/**
 * Every label a part carries, drawn on the page.
 *
 * Placed by labels.js — the same code the DXF uses — so the two never disagree
 * about where a label goes or whether it fits. Sizes are floored at what still
 * reads on paper: a label too small to read is the same as no label.
 */
export function drawPartLabels(page, part, ox, oy, k) {
  const placed = [
    ...notePlacements(part, 1),
    ...markPlacements(part, 1),
    namePlacement(part, 1),
  ].filter((q) => q && !q.dropped);
  page.dash(0).gray(0.3);
  for (const q of placed) {
    page.text(q.text, ox + q.x * k, oy + q.y * k, Math.max(3.4, q.height * k * 0.8));
  }
}

/**
 * Assemble pages into a PDF document.
 * @param {Page[]} pages
 * @param {{title?:string}} meta
 * @returns {Blob}
 */
export function pdfDocument(pages, meta = {}) {
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };   // 1-based object numbers

  const catalogNo = add(null);       // placeholder, filled once we know the pages object
  const pagesNo = add(null);
  const fontNo = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

  const kids = [];
  for (const pg of pages) {
    const streamNo = add(null);
    const pageNo = add(null);
    objs[streamNo - 1] = `<< /Length ${pg.content.length} >>\nstream\n${pg.content}\nendstream`;
    objs[pageNo - 1] = `<< /Type /Page /Parent ${pagesNo} 0 R `
      + `/MediaBox [0 0 ${n(pg.w)} ${n(pg.h)}] /Contents ${streamNo} 0 R `
      + `/Resources << /Font << /F1 ${fontNo} 0 R >> >> >>`;
    kids.push(`${pageNo} 0 R`);
  }
  objs[catalogNo - 1] = `<< /Type /Catalog /Pages ${pagesNo} 0 R >>`;
  objs[pagesNo - 1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets = [];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogNo} 0 R >>\n`
       + `startxref\n${xref}\n%%EOF\n`;

  return new Blob([out], { type: 'application/pdf' });
}

/**
 * Lay parts onto paper at a fixed scale, tiling onto more pages as needed.
 *
 * A part too big for the page at this scale is reported rather than shrunk:
 * silently rescaling one shape would make a set of patterns that do not go
 * together, which is worse than saying it will not fit.
 *
 * @param {Array<{name, outline, marks, length, width, qty, note}>} parts
 * @param {{paper, scale, marginIn, gapIn, title, unitLabel}} opts
 *   scale — 8 means 1:8, i.e. an eighth of full size
 */
/**
 * The printable area a part has to fit into, in inches. Exported because the
 * caller has to derive a scale from it BEFORE laying out - and deriving it from
 * anything else silently drops whatever does not fit.
 */
export function partsPageBox(opts = {}) {
  const paper = PAPER[opts.paper] || PAPER.letter;
  const margin = opts.marginIn ?? 0.5;
  const landscape = !!opts.landscape;
  const w = landscape ? Math.max(paper.w, paper.h) : Math.min(paper.w, paper.h);
  const h = landscape ? Math.min(paper.w, paper.h) : Math.max(paper.w, paper.h);
  return { pageW: w, pageH: h, usableW: w - margin * 2, usableH: h - margin * 2 - 22 / PT_PER_INCH };
}

export function layoutParts(parts, opts = {}) {
  const box = partsPageBox(opts);
  const scale = opts.scale || 1;
  const margin = (opts.marginIn ?? 0.5) * PT_PER_INCH;
  const gap = (opts.gapIn ?? 0.25) * PT_PER_INCH;
  const pw = box.pageW * PT_PER_INCH;
  const ph = box.pageH * PT_PER_INCH;
  const k = PT_PER_INCH / scale;                   // real inches -> points
  const usableW = pw - margin * 2;
  const headroom = 22;                             // strip at the foot for the caption

  const pages = [];
  const tooBig = [];
  let page = null, cursorX = margin, cursorY = ph - margin, rowH = 0;

  const newPage = () => {
    page = new Page(pw, ph);
    pages.push(page);
    cursorX = margin;
    cursorY = ph - margin;
    rowH = 0;
  };

  for (const part of parts) {
    const w = part.length * k, h = part.width * k;
    if (w > usableW || h > ph - margin * 2 - headroom) {
      tooBig.push(part);
      continue;
    }
    if (!page) newPage();
    if (cursorX + w > pw - margin) { cursorX = margin; cursorY -= rowH + gap; rowH = 0; }
    if (cursorY - h < margin + headroom) { newPage(); }

    const minU = Math.min(...part.outline.map((p) => p.u));
    const minV = Math.min(...part.outline.map((p) => p.v));
    const ox = cursorX - minU * k;
    const oy = cursorY - h - minV * k;

    page.gray(0.75).lineWidth(0.4).dash(2, 2);
    for (const m of part.marks || []) {
      page.line([ox + m.a.u * k, oy + m.a.v * k], [ox + m.b.u * k, oy + m.b.v * k]);
    }
    page.dash(0).gray(0).lineWidth(0.9)
      .path(part.outline.map((p) => [ox + p.u * k, oy + p.v * k]), { close: true });
    drawPartLabels(page, part, ox, oy, k);
    // The caption under the shape is the one label that belongs OUTSIDE it —
    // on a page there is margin to put it in, and it names the part even when
    // the shape is too slim to hold its own name.
    page.gray(0.35).text(`${part.name}${part.qty > 1 ? ` x${part.qty}` : ''}`,
      cursorX, cursorY - h - 9, 7);

    cursorX += w + gap;
    rowH = Math.max(rowH, h + 11);
  }

  // Every page carries the scale it was drawn at and a bar to check it against.
  pages.forEach((pg, i) => {
    pg.gray(0.35).lineWidth(0.6).dash(0);
    const y = margin * 0.55;
    pg.text(`${opts.title || 'Lofting'} - 1:${scale} - page ${i + 1} of ${pages.length}`,
      margin, y + 9, 8);
    const barIn = scaleBarLength(scale, usableW / k);
    const x0 = pw - margin - barIn * k;
    pg.line([x0, y + 3], [x0 + barIn * k, y + 3]);
    pg.line([x0, y], [x0, y + 6]);
    pg.line([x0 + barIn * k, y], [x0 + barIn * k, y + 6]);
    pg.text(`${opts.unitLabel ? opts.unitLabel(barIn) : `${barIn}"`} at full size`,
      x0, y + 9, 7);
  });

  return { pages, tooBig, paper: PAPER[opts.paper] || PAPER.letter, scale,
           landscape: !!opts.landscape, pageW: box.pageW, pageH: box.pageH };
}

/**
 * Print a table across as many pages as it needs.
 *
 * The numbers are the point of the whole exercise, and a drawing you cannot
 * take to the bench with its own figures on it is half a document. Columns are
 * sized to their widest entry rather than fixed, because a table of offsets is
 * mostly narrow columns and one wide one.
 *
 * @param {{title, subtitle, head: string[], rows: string[][], paper, marginIn, note}} opts
 */
export function layoutTable(opts = {}) {
  const paper = PAPER[opts.paper] || PAPER.letter;
  const margin = (opts.marginIn ?? 0.6) * PT_PER_INCH;
  const size = opts.fontSize ?? 8.5;
  const lead = size * 1.9;
  const head = opts.head || [];
  const rows = opts.rows || [];

  const pw = paper.w * PT_PER_INCH;
  const ph = paper.h * PT_PER_INCH;
  // Helvetica averages near 0.5em; ample for figures and short labels.
  const widthOf = (t) => String(t).length * size * 0.52;

  // PDF has no text wrapping - a long line simply runs off the paper - so any
  // prose has to be broken up before it is drawn.
  const wrap = (str, widthPt, fontSize) => {
    const perLine = Math.max(8, Math.floor(widthPt / (fontSize * 0.52)));
    const out = [];
    let line = '';
    for (const word of String(str).split(/\s+/)) {
      if (line && (line + ' ' + word).length > perLine) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) out.push(line);
    return out;
  };
  // Columns take their natural width first. If the row then overruns the paper
  // the WIDEST column gives ground, repeatedly, until it fits: a table of
  // offsets is a dozen narrow figure columns and at most one wide label, and
  // squeezing all of them equally would ruin the figures to save the prose.
  const usableW = pw - margin * 2;
  const colW = head.map((h, i) =>
    Math.max(widthOf(h), ...rows.map((r) => widthOf(r[i] ?? ''))) + size * 1.1);
  const floor = size * 5;
  let total = colW.reduce((a, b) => a + b, 0);
  for (let guard = 0; guard < 500 && total > usableW; guard++) {
    const i = colW.indexOf(Math.max(...colW));
    if (colW[i] <= floor) break;
    total -= colW[i] * 0.06;
    colW[i] *= 0.94;
  }

  const pages = [];
  let pg = null, y = 0;

  const startPage = () => {
    pg = new Page(pw, ph);
    pages.push(pg);
    y = ph - margin;
    if (opts.title) { pg.gray(0).text(opts.title, margin, y, size * 1.6); y -= lead * 1.5; }
    if (opts.subtitle) {
      pg.gray(0.4);
      for (const ln of wrap(opts.subtitle, pw - margin * 2, size * 0.95)) {
        pg.text(ln, margin, y, size * 0.95);
        y -= lead * 0.85;
      }
      y -= lead * 0.45;
    }
    if (head.length) {
      pg.gray(0.25);
      let x = margin;
      head.forEach((h, i) => { pg.text(h, x, y, size); x += colW[i]; });
      y -= size * 0.5;
      pg.gray(0.6).lineWidth(0.6).dash(0).line([margin, y], [margin + colW.reduce((a, b) => a + b, 0), y]);
      y -= lead * 0.75;
    }
  };

  startPage();
  for (const row of rows) {
    // A cell too wide for its column wraps down the row rather than off the
    // page, so the row gets as tall as its longest entry needs.
    const cells = row.map((cell, i) => wrap(cell ?? '', (colW[i] ?? usableW) - size * 0.9, size));
    const tall = Math.max(1, ...cells.map((c) => c.length));
    if (y < margin + lead * (tall + 1)) { startPage(); }
    let x = margin;
    pg.gray(0.05);
    cells.forEach((lines, i) => {
      lines.forEach((ln, j) => pg.text(ln, x, y - j * lead * 0.82, size));
      x += colW[i] ?? 0;
    });
    y -= lead + (tall - 1) * lead * 0.82;
  }
  if (opts.note) {
    const lines = wrap(opts.note, pw - margin * 2, size * 0.95);
    if (y < margin + lead * (2 + lines.length)) startPage();
    y -= lead * 0.6;
    pg.gray(0.4);
    for (const ln of lines) { pg.text(ln, margin, y, size * 0.95); y -= lead * 0.85; }
  }
  return { pages };
}

/**
 * A whole sheet of stock, scaled to fit one page — a proof of the nest.
 *
 * This is the check worth having before cutting plywood: not the parts at some
 * chosen scale, but the actual 4x8 sheet with the actual arrangement on it,
 * shrunk until it fits the paper. What you hold is a scale model of what the
 * saw will do.
 *
 * The scale is derived from the paper rather than chosen, then rounded DOWN to a
 * round ratio - 1:10 rather than 1:9.6. It costs a little page area and buys a
 * number you can measure with an ordinary ruler, which is the entire point of
 * printing it.
 *
 * The page turns landscape to match the stock, since a sheet of plywood is
 * twice as long as it is wide and paper is not.
 */
export function layoutStockSheets(sheets, opts = {}) {
  const paper = PAPER[opts.paper] || PAPER.letter;
  const stockL = opts.sheetLength ?? 96;
  const stockW = opts.sheetWidth ?? 48;
  const margin = (opts.marginIn ?? 0.5);
  const footer = 0.45;

  // Match the page to the stock rather than the other way round.
  const landscape = (stockL / stockW) > 1 === (paper.w / paper.h) < 1;
  const pageW = (landscape ? Math.max(paper.w, paper.h) : Math.min(paper.w, paper.h));
  const pageH = (landscape ? Math.min(paper.w, paper.h) : Math.max(paper.w, paper.h));

  const usableW = pageW - margin * 2;
  const usableH = pageH - margin * 2 - footer;
  const exact = Math.min(usableW / stockL, usableH / stockW);   // page inches per real inch
  const scale = niceRatio(1 / exact);                            // 1:scale, rounded down to fit
  const k = PT_PER_INCH / scale;

  const pages = [];
  sheets.forEach((sheet, idx) => {
    const pg = new Page(pageW * PT_PER_INCH, pageH * PT_PER_INCH);
    const w = stockL * k, h = stockW * k;
    const ox = (pageW * PT_PER_INCH - w) / 2;
    const oy = (pageH * PT_PER_INCH - h) / 2 + (footer * PT_PER_INCH) / 2;

    // The stock itself, so you can see the waste as well as the parts.
    pg.gray(0.6).lineWidth(0.8).dash(0).path(
      [[ox, oy], [ox + w, oy], [ox + w, oy + h], [ox, oy + h]], { close: true });

    for (const { piece, du, dv } of sheet.placed) {
      pg.gray(0.75).lineWidth(0.35).dash(1.5, 1.5);
      for (const m of piece.marks || piece.stationMarks || []) {
        pg.line([ox + (m.a.u + du) * k, oy + (m.a.v + dv) * k],
                [ox + (m.b.u + du) * k, oy + (m.b.v + dv) * k]);
      }
      pg.dash(0).gray(0).lineWidth(0.8)
        .path(piece.outline.map((q) => [ox + (q.u + du) * k, oy + (q.v + dv) * k]), { close: true });
      drawPartLabels(pg, piece, ox + du * k, oy + dv * k, k);
    }

    pg.gray(0.35).lineWidth(0.6).dash(0);
    const y = margin * PT_PER_INCH * 0.5;
    pg.text(`${opts.title || 'Lofting'} - stock sheet ${idx + 1} of ${sheets.length}`
      + ` - ${opts.stockLabel || `${stockW} x ${stockL}`}${sheet.stock ? ` ${sheet.stock}` : ''} at 1:${scale}`,
      margin * PT_PER_INCH, y + 9, 8);

    const barIn = scaleBarLength(scale, usableW * scale);
    const x0 = (pageW - margin) * PT_PER_INCH - barIn * k;
    pg.line([x0, y + 3], [x0 + barIn * k, y + 3]);
    pg.line([x0, y], [x0, y + 6]);
    pg.line([x0 + barIn * k, y], [x0 + barIn * k, y + 6]);
    pg.text(`${opts.unitLabel ? opts.unitLabel(barIn) : `${barIn}"`} at full size`, x0, y + 9, 7);
    pages.push(pg);
  });

  return { pages, scale, landscape, pageW, pageH };
}

// How each drawing layer should look on paper. The lofting sheet is a drawing
// to READ, not a shape to cut, so the hierarchy matters: the curves you spring a
// batten through must stand out from the grid you measure against.
const LAYER_STYLE = {
  CURVE: { gray: 0, width: 1.4 },
  STATION: { gray: 0.25, width: 0.7 },
  GRID: { gray: 0.72, width: 0.4 },
  TEXT: { gray: 0.35, width: 0.4 },
  SHEET: { gray: 0.8, width: 0.6 },
  // The cut-line layers the parts and drawing pages share.
  SECTION: { gray: 0, width: 1.2 },
  MOLD: { gray: 0, width: 1.2 },
  BACKBONE: { gray: 0, width: 1.2 },
  PANEL: { gray: 0, width: 1.2 },
  CENTRELINE: { gray: 0.45, width: 0.7 },
  BASELINE: { gray: 0.45, width: 0.7 },
  SCRIBE: { gray: 0.7, width: 0.4 },
  LABELS: { gray: 0.35, width: 0.4 },
};

/**
 * Render DXF-style entities onto a page. Lets the lofting sheets - built once
 * for DXF - go to paper without being modelled twice.
 *
 * @param {object} page
 * @param {Array} entities  polyline / line / text, in inches
 * @param {{k:number, ox:number, oy:number}} t  inches->points, and the origin
 */
export function drawEntities(page, entities, t) {
  const X = (x) => t.ox + x * t.k;
  const Y = (y) => t.oy + y * t.k;
  for (const e of entities) {
    const st = LAYER_STYLE[e.layer] || { gray: 0.2, width: 0.6 };
    page.gray(st.gray).lineWidth(st.width).dash(0);
    if (e.type === 'polyline' && e.points.length >= 2) {
      page.path(e.points.map((q) => [X(q.x), Y(q.y)]), { close: e.closed });
    } else if (e.type === 'line') {
      page.line([X(e.a.x), Y(e.a.y)], [X(e.b.x), Y(e.b.y)]);
    } else if (e.type === 'text') {
      // Text is scaled with the drawing, but never below legibility.
      page.text(e.text, X(e.at.x), Y(e.at.y), Math.max(4, e.height * t.k * 0.8));
    }
  }
}

/**
 * Lofting sheets on paper, one page each, scaled to fit.
 *
 * Printed small these are no longer full size, so they are a proof rather than
 * a pattern: somewhere to check that the stacked curves are fair and the body
 * plan nests before committing a sheet of ply to the etcher.
 */
export function layoutLoftSheets(sheets, renderSheet, opts = {}) {
  const paper = PAPER[opts.paper] || PAPER.letter;
  const stockL = opts.sheetLength ?? 96;
  const stockW = opts.sheetWidth ?? 48;
  const margin = opts.marginIn ?? 0.5;
  const footer = 0.45;

  const landscape = (stockL / stockW) > 1 === (paper.w / paper.h) < 1;
  const pageW = landscape ? Math.max(paper.w, paper.h) : Math.min(paper.w, paper.h);
  const pageH = landscape ? Math.min(paper.w, paper.h) : Math.max(paper.w, paper.h);
  const exact = Math.min((pageW - margin * 2) / stockL, (pageH - margin * 2 - footer) / stockW);
  const scale = niceRatio(1 / exact);
  const k = PT_PER_INCH / scale;

  const pages = sheets.map((sheet, i) => {
    const pg = new Page(pageW * PT_PER_INCH, pageH * PT_PER_INCH);
    const ox = (pageW * PT_PER_INCH - stockL * k) / 2;
    const oy = (pageH * PT_PER_INCH - stockW * k) / 2 + (footer * PT_PER_INCH) / 2;
    drawEntities(pg, renderSheet(sheet, i), { k, ox, oy });

    pg.gray(0.35).lineWidth(0.6).dash(0);
    const y = margin * PT_PER_INCH * 0.5;
    pg.text(`${opts.title || 'Lofting'} - loft sheet ${i + 1} of ${sheets.length} at 1:${scale}`
      + ` - NOT full size, this is a proof`, margin * PT_PER_INCH, y + 9, 8);
    const barIn = scaleBarLength(scale, (pageW - margin * 2) * scale);
    const x0 = (pageW - margin) * PT_PER_INCH - barIn * k;
    pg.line([x0, y + 3], [x0 + barIn * k, y + 3]);
    pg.line([x0, y], [x0, y + 6]);
    pg.line([x0 + barIn * k, y], [x0 + barIn * k, y + 6]);
    pg.text(`${opts.unitLabel ? opts.unitLabel(barIn) : `${barIn}"`} at full size`, x0, y + 9, 7);
    return pg;
  });

  return { pages, scale, landscape, pageW, pageH };
}

/**
 * One free-standing drawing on one page, fitted to the paper.
 *
 * The lofting and stock layouts both know the size of the thing they are
 * drawing before they start. A backbone profile or an assembly diagram does
 * not: its extent falls out of the hull. So the bounding box is measured, a
 * round ratio picked that contains it, and the same footer and measured bar go
 * on as everywhere else - the scale is only useful if it is stated.
 */
export function layoutDrawing(entities, opts = {}) {
  const pts = [];
  for (const e of entities) {
    if (e.type === 'polyline') pts.push(...e.points);
    else if (e.type === 'line') pts.push(e.a, e.b);
    else if (e.type === 'text') pts.push(e.at);
  }
  if (pts.length < 2) return { pages: [], scale: 1 };

  const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const w = Math.max(1e-3, Math.max(...xs) - minX);
  const h = Math.max(1e-3, Math.max(...ys) - minY);

  const paper = PAPER[opts.paper] || PAPER.letter;
  const margin = opts.marginIn ?? 0.5;
  const footer = 0.45;
  // Turn the paper to suit the drawing, the same way the stock layouts do.
  const landscape = (w / h) > 1 === (paper.w / paper.h) < 1;
  const pageW = landscape ? Math.max(paper.w, paper.h) : Math.min(paper.w, paper.h);
  const pageH = landscape ? Math.min(paper.w, paper.h) : Math.max(paper.w, paper.h);

  const usableW = pageW - margin * 2;
  const usableH = pageH - margin * 2 - footer;
  const scale = niceRatio(1 / Math.min(usableW / w, usableH / h));
  const k = PT_PER_INCH / scale;

  const pg = new Page(pageW * PT_PER_INCH, pageH * PT_PER_INCH);
  const ox = (pageW * PT_PER_INCH - w * k) / 2 - minX * k;
  const oy = (pageH * PT_PER_INCH - h * k) / 2 + (footer * PT_PER_INCH) / 2 - minY * k;
  drawEntities(pg, entities, { k, ox, oy });

  pg.gray(0.35).lineWidth(0.6).dash(0);
  const y = margin * PT_PER_INCH * 0.5;
  pg.text(`${opts.title || 'Lofting'} - ${opts.subtitle || 'drawing'} at 1:${scale}`,
    margin * PT_PER_INCH, y + 9, 8);
  const barIn = scaleBarLength(scale, usableW * scale);
  const x0 = (pageW - margin) * PT_PER_INCH - barIn * k;
  pg.line([x0, y + 3], [x0 + barIn * k, y + 3]);
  pg.line([x0, y], [x0, y + 6]);
  pg.line([x0 + barIn * k, y], [x0 + barIn * k, y + 6]);
  pg.text(`${opts.unitLabel ? opts.unitLabel(barIn) : `${barIn}"`} at full size`, x0, y + 9, 7);

  return { pages: [pg], scale, landscape, pageW, pageH };
}

/** The next round ratio at or above `want`, so the drawing is sure to fit. */
export function niceRatio(want) {
  const steps = [1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128];
  for (const s of steps) if (s >= want - 1e-9) return s;
  return Math.ceil(want);
}

/** A round number of real inches that makes a sensibly sized bar on the page. */
function scaleBarLength(scale, maxIn) {
  const steps = [1, 2, 3, 6, 12, 24, 36, 48, 96, 120, 240];
  const want = maxIn * 0.28;
  let best = steps[0];
  for (const s of steps) if (s <= want) best = s;
  return best;
}
