// The stock list: lumber you can buy, and what to cut from it.
//
// Plywood goes through the nest. Everything else - inwales, risers, thwarts,
// spars - is cut from boards, and a builder buys boards by their NOMINAL size
// at a big-box store: a "1x4" that is really 3/4 x 3 1/2. So every stick the
// boat needs is matched to the smallest common board it can be ripped from,
// with the saw kerf counted, and a piece longer than the longest board is
// scarfed from two, with the joint stated.

// Nominal and actual (thickness, width), inches. Common US dimensional lumber.
export const BOARDS = [
  { name: '1×2', t: 0.75, w: 1.5 }, { name: '1×3', t: 0.75, w: 2.5 },
  { name: '1×4', t: 0.75, w: 3.5 }, { name: '1×6', t: 0.75, w: 5.5 },
  { name: '1×8', t: 0.75, w: 7.25 }, { name: '1×10', t: 0.75, w: 9.25 },
  { name: '1×12', t: 0.75, w: 11.25 },
  { name: '2×2', t: 1.5, w: 1.5 }, { name: '2×4', t: 1.5, w: 3.5 },
  { name: '2×6', t: 1.5, w: 5.5 }, { name: '2×8', t: 1.5, w: 7.25 },
  { name: '2×10', t: 1.5, w: 9.25 }, { name: '2×12', t: 1.5, w: 11.25 },
];
export const LENGTHS = [96, 120, 144, 192];       // 8, 10, 12, 16 ft
export const KERF = 0.125;
const TRIM = 1;                                   // to square the ends
export const SCARF_RATIO = 8;                     // 8:1, the usual glued scarf

export const LUMBER_NOTES = [
  'Big-box species that do well in a boat: Douglas fir, clear pine, cedar where stocked, '
    + 'poplar for parts that stay dry. Pick clear, straight-grained boards; cut round knots.',
  'Not pressure-treated lumber: glue and paint fail on it.',
  'Not red oak, though it looks like the right hardwood: it is open-grained, wicks water '
    + 'through its end grain and rots. White oak is the boat oak, if you can find it.',
];

/** How many pieces of section a x b come out of a board's cross-section, kerf counted. */
export function piecesPerSection(board, a, b, kerf = KERF) {
  const fit = (T, W, p, q) => {
    if (p > T + 1e-9 || q > W + 1e-9) return 0;
    return Math.floor((T + kerf) / (p + kerf) + 1e-9) * Math.floor((W + kerf) / (q + kerf) + 1e-9);
  };
  return Math.max(fit(board.t, board.w, a, b), fit(board.t, board.w, b, a));
}

/** The board a section is best cut from: fewest cubic inches of board per piece. */
export function boardFor(a, b) {
  let best = null;
  for (const board of BOARDS) {
    const n = piecesPerSection(board, a, b);
    if (!n) continue;
    const per = (board.t * board.w) / n;
    if (!best || per < best.per - 1e-9) best = { board, n, per };
  }
  return best;
}

/**
 * Lengthwise: which stock length, how many pieces end to end from it, and the
 * scarfs if one board is not long enough.
 */
export function lengthPlan(length, thinnest) {
  const need = length + TRIM;
  const longest = LENGTHS[LENGTHS.length - 1];
  if (need <= longest) {
    const L = LENGTHS.find((l) => l >= need);
    return { stock: L, perLength: Math.floor(L / need), segments: 1, scarf: 0 };
  }
  const scarf = SCARF_RATIO * thinnest;
  // n boards, n - 1 scarfs, each overlap eating one scarf length.
  const segments = Math.ceil((need - scarf) / (longest - scarf));
  return { stock: longest, perLength: 1, segments, scarf };
}

/**
 * @param {Array<{name, t, w, length, qty, note?, group?}>} pieces
 *   t x w the finished section (inches), length along the piece
 * @returns {{lines, buy, notes, unbuyable}}
 */
export function stockList(pieces) {
  const lines = [];
  const unbuyable = [];
  for (const piece of pieces) {
    const a = Math.min(piece.t, piece.w), b = Math.max(piece.t, piece.w);
    const len = lengthPlan(piece.length, a);
    const sticks = piece.qty * len.segments;              // pieces of board-length to cut
    // The board that leaves the least wood bought for these pieces: per piece
    // the widest board rips most economically, but two short blocks do not
    // justify a whole 1x12, so what is actually bought decides, then the rip.
    let pick = null;
    for (const board of BOARDS) {
      const n = piecesPerSection(board, a, b);
      if (!n) continue;
      const boards = Math.ceil(sticks / (n * len.perLength));
      const bought = boards * board.t * board.w;
      const per = (board.t * board.w) / n;
      if (!pick || bought < pick.bought - 1e-9 || (Math.abs(bought - pick.bought) < 1e-9 && per < pick.per - 1e-9)) {
        pick = { board, n, per, boards, bought };
      }
    }
    if (!pick) { unbuyable.push(piece); continue; }
    lines.push({ ...piece, board: pick.board, perSection: pick.n, ...len, boards: pick.boards });
  }
  // What to buy: boards of each size and length, summed.
  const buy = new Map();
  for (const l of lines) {
    const key = `${l.board.name}|${l.stock}`;
    const b = buy.get(key) || { board: l.board, length: l.stock, count: 0, for: [] };
    b.count += l.boards;
    b.for.push(l.name);
    buy.set(key, b);
  }
  return {
    lines,
    buy: [...buy.values()].sort((p, q) => BOARDS.indexOf(p.board) - BOARDS.indexOf(q.board) || p.length - q.length),
    notes: LUMBER_NOTES,
    unbuyable,
  };
}

/** A board length in feet, the way the store labels it. */
export const feet = (inches) => `${Math.round(inches / 12)}′`;
