// Fitting parts onto sheets of stock.
//
// Shelf packing - rows of parts, left to right - is easy to reason about and
// wasteful in exactly the way that costs money: one tall part reserves a whole
// row and the space above everything shorter is lost. Plywood is expensive
// enough that the better algorithm is worth having.
//
// This is MaxRects with best-short-side-fit, which keeps an explicit list of the
// free rectangles left on the sheet and always drops a part into the one it
// wastes least of. Parts may also be ROTATED, which shelf packing cannot exploit
// at all: hull panels are long, tapered and diagonal-friendly, and turning one
// through a few degrees often lets it lie beside its neighbour instead of below.
//
// Rotation is tried at a fixed set of angles rather than continuously. The
// bounding box of a rotated shape is what the packer reasons about, and for the
// handful of parts a small boat needs, eight angles is both fast and close to
// what continuous search would find.

const rot = (p, cos, sin) => ({ u: p.u * cos - p.v * sin, v: p.u * sin + p.v * cos });

/** The candidate orientations of one part, each with its own bounding box. */
function orientations(part, angles) {
  return angles.map((deg) => {
    const a = (deg * Math.PI) / 180;
    const cos = Math.cos(a), sin = Math.sin(a);
    const outline = part.outline.map((p) => rot(p, cos, sin));
    const us = outline.map((p) => p.u), vs = outline.map((p) => p.v);
    const minU = Math.min(...us), minV = Math.min(...vs);
    return {
      angle: deg,
      w: Math.max(...us) - minU,
      h: Math.max(...vs) - minV,
      // Shifted so the shape sits with its corner on the origin, which is what
      // the packer places.
      outline: outline.map((p) => ({ u: p.u - minU, v: p.v - minV })),
      marks: (part.marks || []).map((m) => {
        const a2 = rot(m.a, cos, sin), b2 = rot(m.b, cos, sin);
        return { ...m, a: { u: a2.u - minU, v: a2.v - minV }, b: { u: b2.u - minU, v: b2.v - minV } };
      }),
    };
  });
}

/** Free rectangles left after placing `used`, splitting any that it overlaps. */
function splitFree(free, used) {
  const out = [];
  for (const f of free) {
    const overlaps = used.x < f.x + f.w && used.x + used.w > f.x
                  && used.y < f.y + f.h && used.y + used.h > f.y;
    if (!overlaps) { out.push(f); continue; }
    if (used.x > f.x) out.push({ x: f.x, y: f.y, w: used.x - f.x, h: f.h });
    if (used.x + used.w < f.x + f.w) {
      out.push({ x: used.x + used.w, y: f.y, w: f.x + f.w - (used.x + used.w), h: f.h });
    }
    if (used.y > f.y) out.push({ x: f.x, y: f.y, w: f.w, h: used.y - f.y });
    if (used.y + used.h < f.y + f.h) {
      out.push({ x: f.x, y: used.y + used.h, w: f.w, h: f.y + f.h - (used.y + used.h) });
    }
  }
  // Drop any rectangle wholly inside another, or the list grows without bound.
  return out.filter((a, i) => !out.some((b, j) =>
    i !== j && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h
    && (a.w < b.w || a.h < b.h || i > j)));
}

/**
 * The biggest part that can ACTUALLY be nested on a sheet.
 *
 * Not the sheet size. The packer keeps a margin at the edges, dilates every
 * part by the cutting gap so neighbours cannot touch, and works on a raster
 * that rounds up to whole cells. A part sized to the bare sheet fails all
 * three, and the failure is silent - it simply does not get placed.
 *
 * So everything that decides where to CUT a part in two has to measure against
 * this, or parts land in the band between "not long enough to split" and "too
 * long to nest" and disappear without a word.
 */
export function usableStock(opts = {}) {
  const { sheetLength = 96, sheetWidth = 48, margin = 1, gap = 0.5, cell = 0.5 } = opts;
  const slack = margin * 2 + gap * 2 + cell * 2;
  return { length: sheetLength - slack, width: sheetWidth - slack, slack };
}

/**
 * Nest parts onto sheets of stock.
 *
 * @param {Array} pieces   parts, already expanded by quantity
 * @param {{sheetLength, sheetWidth, margin, gap, rotations}} opts
 *   rotations — how many angles to try over a half turn. 1 disables rotation,
 *   8 gives 22.5 degree steps.
 * @returns {{sheets: Array<{placed}>, oversize: Array}}
 */
export function nestParts(pieces, opts = {}) {
  const {
    sheetLength = 96, sheetWidth = 48, margin = 1, gap = 0.5, rotations = 8,
  } = opts;
  const steps = Math.max(1, Math.round(rotations));
  const angles = Array.from({ length: steps }, (_, i) => (i * 180) / steps);

  const prepared = pieces.map((piece) => ({ piece, opts: orientations(piece, angles) }));
  // Biggest first: a large part dropped into a picked-over sheet rarely fits.
  prepared.sort((a, b) => {
    const area = (x) => Math.min(...x.opts.map((o) => o.w * o.h));
    const longest = (x) => Math.max(...x.opts.map((o) => Math.max(o.w, o.h)));
    return (area(b) - area(a)) || (longest(b) - longest(a));
  });

  const usableW = sheetLength - margin * 2;
  const usableH = sheetWidth - margin * 2;
  const sheets = [];
  const oversize = [];

  const newSheet = () => {
    const s = { placed: [], free: [{ x: margin, y: margin, w: usableW, h: usableH }] };
    sheets.push(s);
    return s;
  };

  for (const item of prepared) {
    // Anything that will not fit an empty sheet in any orientation is hopeless.
    if (!item.opts.some((o) => o.w <= usableW + 1e-9 && o.h <= usableH + 1e-9)) {
      oversize.push(item.piece);
      continue;
    }

    let best = null;
    for (const sheet of sheets) {
      for (const o of item.opts) {
        for (const f of sheet.free) {
          const w = o.w + gap, h = o.h + gap;
          if (w > f.w + 1e-9 || h > f.h + 1e-9) continue;
          // Best short side fit: leave the tidiest remainder behind.
          const score = Math.min(f.w - w, f.h - h);
          const tie = Math.max(f.w - w, f.h - h);
          if (!best || score < best.score - 1e-9
              || (Math.abs(score - best.score) < 1e-9 && tie < best.tie)) {
            best = { sheet, o, f, score, tie };
          }
        }
      }
    }
    if (!best) {
      const sheet = newSheet();
      const o = item.opts.find((c) => c.w <= usableW + 1e-9 && c.h <= usableH + 1e-9);
      best = { sheet, o, f: sheet.free[0], score: 0, tie: 0 };
    }

    const { sheet, o, f } = best;
    sheet.placed.push({
      piece: { ...item.piece, outline: o.outline, marks: o.marks, angle: o.angle },
      du: f.x, dv: f.y, angle: o.angle,
    });
    sheet.free = splitFree(sheet.free, { x: f.x, y: f.y, w: o.w + gap, h: o.h + gap });
  }

  return { sheets: sheets.map(({ placed }) => ({ placed })), oversize };
}

// ─── shape-aware nesting ───────────────────────────────────────────────────
// Rectangle packing reasons about bounding boxes, which is why rotation buys so
// little: turning a long tapered panel only makes its box bigger, and two
// wedges that would interlock beautifully are treated as two rectangles that
// cannot overlap at all.
//
// So the parts are rasterised - drawn onto a coarse grid of the sheet - and
// placed bottom-left-first against actual occupancy. A wedge can then lie in the
// hollow of its neighbour, which is exactly how a person would nest them, and
// rotation finally earns its keep.
//
// The grid is deliberately coarse. It is a cutting layout, not a fit-up: a cell
// is smaller than the kerf and every part is dilated by the gap before it is
// drawn, so a placement that looks legal on the grid has real clearance.

/** Scanline-fill a polygon into a grid, dilated by `pad` cells. */
function rasterise(outline, cell, pad) {
  const us = outline.map((p) => p.u), vs = outline.map((p) => p.v);
  const minU = Math.min(...us), minV = Math.min(...vs);
  const cols = Math.ceil((Math.max(...us) - minU) / cell) + pad * 2 + 1;
  const rows = Math.ceil((Math.max(...vs) - minV) / cell) + pad * 2 + 1;
  const grid = new Uint8Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const y = minV + (r - pad + 0.5) * cell;
    const xs = [];
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      if ((a.v <= y && b.v > y) || (b.v <= y && a.v > y)) {
        xs.push(a.u + ((y - a.v) / (b.v - a.v)) * (b.u - a.u));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.floor((xs[k] - minU) / cell) + pad;
      const c1 = Math.ceil((xs[k + 1] - minU) / cell) + pad;
      for (let c = Math.max(0, c0); c < Math.min(cols, c1); c++) grid[r * cols + c] = 1;
    }
  }

  // Dilate so parts keep their gap without the packer having to think about it.
  let out = grid;
  for (let step = 0; step < pad; step++) {
    const next = new Uint8Array(out);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!out[r * cols + c]) continue;
        if (r > 0) next[(r - 1) * cols + c] = 1;
        if (r + 1 < rows) next[(r + 1) * cols + c] = 1;
        if (c > 0) next[r * cols + c - 1] = 1;
        if (c + 1 < cols) next[r * cols + c + 1] = 1;
      }
    }
    out = next;
  }

  // Row spans make the collision test cheap: most placements fail on the first.
  const spans = [];
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      if (!out[r * cols + c]) { c++; continue; }
      const start = c;
      while (c < cols && out[r * cols + c]) c++;
      spans.push({ r, c0: start, c1: c });
    }
  }
  return { cols, rows, spans, minU, minV };
}

/**
 * Nest by shape rather than by bounding box.
 * @param {{sheetLength, sheetWidth, margin, gap, rotations, cell}} opts
 */
export function nestPartsShape(pieces, opts = {}) {
  const {
    sheetLength = 96, sheetWidth = 48, margin = 1, gap = 0.5,
    rotations = 8, cell = 0.5,
  } = opts;
  const steps = Math.max(1, Math.round(rotations));
  // A FULL turn, unlike the rectangle packer. For a bounding box 180 degrees is
  // the same as 0, but for a shape it is the whole point: two tapered panels
  // nest head-to-tail, one of them turned end for end, and half a turn of
  // angles can never find that.
  const angles = Array.from({ length: steps }, (_, i) => (i * 360) / steps);
  // Dilation IS the gap, so the cell has to divide it. A coarse grid rounding
  // a half-inch gap up to a whole inch grows every part by two inches across
  // and costs more sheets than the smarter packing saves.
  const pad = Math.max(1, Math.round(gap / cell));

  const sheetCols = Math.floor((sheetLength - margin * 2) / cell);
  const sheetRows = Math.floor((sheetWidth - margin * 2) / cell);

  const prepared = pieces.map((piece) => ({
    piece,
    opts: orientations(piece, angles).map((o) => ({ ...o, mask: rasterise(o.outline, cell, pad) })),
  }));
  // Bottom-left-fill wants the bulky things down first: a tall part dropped
  // onto a jagged skyline late on has nowhere good to go.
  prepared.sort((a, b) => {
    const tall = (x) => Math.max(...x.opts.map((o) => Math.min(o.w, o.h)));
    const area = (x) => Math.min(...x.opts.map((o) => o.w * o.h));
    return (tall(b) - tall(a)) || (area(b) - area(a));
  });

  const sheets = [];
  const oversize = [];
  const newSheet = () => {
    const s = { placed: [], grid: new Uint8Array(sheetCols * sheetRows) };
    sheets.push(s);
    return s;
  };

  const collides = (grid, mask, cx, cy) => {
    for (const sp of mask.spans) {
      const r = cy + sp.r;
      if (r < 0 || r >= sheetRows) return true;
      const base = r * sheetCols;
      const from = cx + sp.c0, to = cx + sp.c1;
      if (from < 0 || to > sheetCols) return true;
      for (let c = from; c < to; c++) if (grid[base + c]) return true;
    }
    return false;
  };

  for (const item of prepared) {
    const usable = item.opts.filter((o) => o.mask.cols <= sheetCols && o.mask.rows <= sheetRows);
    if (!usable.length) { oversize.push(item.piece); continue; }

    let best = null;
    const trySheet = (sheet) => {
      for (const o of usable) {
        for (let cy = 0; cy + o.mask.rows <= sheetRows; cy++) {
          for (let cx = 0; cx + o.mask.cols <= sheetCols; cx++) {
            if (collides(sheet.grid, o.mask, cx, cy)) continue;
            // Bottom-left-first: lowest wins, then leftmost.
            if (!best || cy < best.cy || (cy === best.cy && cx < best.cx)) {
              best = { sheet, o, cx, cy };
            }
            break;                       // this row is settled for this rotation
          }
        }
      }
    };
    for (const sheet of sheets) { trySheet(sheet); if (best) break; }
    if (!best) trySheet(newSheet());
    if (!best) { oversize.push(item.piece); continue; }

    const { sheet, o, cx, cy } = best;
    for (const sp of o.mask.spans) {
      const base = (cy + sp.r) * sheetCols;
      for (let c = cx + sp.c0; c < cx + sp.c1; c++) sheet.grid[base + c] = 1;
    }
    sheet.placed.push({
      piece: { ...item.piece, outline: o.outline, marks: o.marks, angle: o.angle },
      du: margin + (cx + pad) * cell,
      dv: margin + (cy + pad) * cell,
      angle: o.angle,
    });
  }

  return { sheets: sheets.map(({ placed }) => ({ placed })), oversize };
}

/**
 * Nest parts of different stock - ½″ plank ply, ¼″ deck ply - each onto its
 * own sheets. A part says which with `stock`; parts that do not are the main
 * stock (the plank ply). Each sheet carries its stock's name.
 */
export function nestByStock(pieces, opts = {}) {
  const groups = new Map();
  for (const p of pieces) {
    const k = p.stock || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  const sheets = [], oversize = [];
  for (const [k, list] of [...groups.entries()].sort((a, b) => (a[0] ? 1 : 0) - (b[0] ? 1 : 0))) {
    const n = nestPartsShape(list, opts);
    for (const s of n.sheets) { if (k) s.stock = k; sheets.push(s); }
    oversize.push(...n.oversize);
  }
  return { sheets, oversize };
}
