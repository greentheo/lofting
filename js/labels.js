// Putting text inside a shape, and keeping it there.
//
// Every label on a part - its name, the setup figures, the station lines - has
// to end up INSIDE the outline. Outside the cut line it goes in the offcut, and
// a label you find in the bin is worse than no label at all: you cut the part
// believing it was marked.
//
// "Inside the bounding box" is not the same thing. A developed panel is a long
// wedge and a mould is a vee, so most of their boxes is air. What matters is
// the horizontal RUN of solid material at the height you are writing at - and
// how long the string is once it is drawn.
//
// Both writers place labels from here, so the DXF and the page agree.

/** Helvetica averages near this fraction of its point size per character. */
const PER_CHAR = 0.52;
export const textWidth = (s, height) => String(s).length * height * PER_CHAR;

/**
 * The spans of solid material along a horizontal line at height v.
 * @returns {Array<{lo, hi, width}>} left to right
 */
export function runsAt(outline, v) {
  const xs = [];
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[j], b = outline[i];
    // Half-open in v, so a vertex shared by two edges is counted once.
    if ((a.v > v) === (b.v > v)) continue;
    const t = (v - a.v) / (b.v - a.v);
    xs.push(a.u + t * (b.u - a.u));
  }
  xs.sort((p, q) => p - q);
  const runs = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    runs.push({ lo: xs[i], hi: xs[i + 1], width: xs[i + 1] - xs[i] });
  }
  return runs;
}

/**
 * Where a string fits inside an outline at a given height, and how big.
 *
 * Shrinks the text rather than letting it run over the edge, down to a floor -
 * past that the label is unreadable and pretending otherwise helps nobody, so
 * it reports failure instead.
 *
 * @returns {{x, y, height, run}|null}
 */
export function fitAt(outline, v, str, height, opts = {}) {
  const { minHeight = height * 0.35, near = null } = opts;
  const runs = runsAt(outline, v);
  if (!runs.length) return null;

  // The run the label belongs to: the one it sits in, or the widest.
  const run = near == null
    ? runs.reduce((best, r) => (r.width > best.width ? r : best), runs[0])
    : runs.find((r) => near >= r.lo - 1e-6 && near <= r.hi + 1e-6)
      ?? runs.reduce((best, r) => (r.width > best.width ? r : best), runs[0]);

  let h = height;
  const pad = () => h * 0.35;
  while (h > minHeight && textWidth(str, h) + pad() * 2 > run.width) h *= 0.9;
  if (textWidth(str, h) + pad() * 2 > run.width) return null;

  // A label that names something - a station line - belongs BESIDE the thing it
  // names, so it starts there and is only pushed in far enough to fit. Without
  // that every station name on a panel slides to the panel's left-hand edge,
  // where they are legible, adjacent, and all wrong.
  const want = near == null ? run.lo + pad() : near + pad();
  const x = Math.max(run.lo + pad(), Math.min(want, run.hi - pad() - textWidth(str, h)));
  return { x, y: v, height: h, run };
}

/**
 * The first height at or below `from` where the whole block fits.
 * Tried downward because the deep part of a hull shape is its middle and foot,
 * not its top.
 */
export function fitBlock(outline, lines, height, opts = {}) {
  const { from = 0.6, lineGap = 1.6, tries = 14 } = opts;
  const vs = outline.map((p) => p.v);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const span = hi - lo;
  if (span <= 0) return null;

  for (let i = 0; i < tries; i++) {
    const top = lo + span * (from - (i * 0.9 * from) / tries);
    const placed = [];
    let ok = true;
    for (const [k, line] of lines.entries()) {
      const v = top - k * height * lineGap;
      const h = k === 0 ? height * 1.4 : height;
      const at = v < lo ? null : fitAt(outline, v, line, h, { minHeight: h * 0.4 });
      if (!at) { ok = false; break; }
      placed.push({ text: line, ...at });
    }
    if (ok && placed.length === lines.length) return placed;
  }
  return null;
}

/**
 * The part's own name.
 *
 * Inside the shape where it fits, and just outside where it does not - a keel
 * stub three quarters of an inch thick has nowhere to write "Keel / rabbet C",
 * and a nameless part on a sheet of plywood is worse than a name in the waste.
 * The name is read BEFORE the part is cut, which is what makes that trade
 * acceptable here and not for the station marks.
 */
export function namePlacement(part, height) {
  const label = part.label || part.name || '';
  if (!label) return null;
  const vs = part.outline.map((p) => p.v);
  const us = part.outline.map((p) => p.u);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  // Low in the shape, where a hull section is widest and a panel has not begun
  // to taper, and clear of the setup figures written across the middle.
  let best = null;
  for (const f of [0.22, 0.3, 0.15, 0.4, 0.5, 0.08]) {
    const at = fitAt(part.outline, lo + (hi - lo) * f, label, height);
    if (at && (!best || at.height > best.height)) best = { text: label, ...at };
    if (best && best.height >= height - 1e-9) break;
  }
  if (best) return best;
  return { text: label, x: Math.min(...us), y: hi + height * 0.6, height, outside: true };
}

/** The setup figures written across a mould. */
export function notePlacements(part, height) {
  if (!part.notes || !part.notes.length) return [];
  return fitBlock(part.outline, part.notes, height) || [];
}

/**
 * The scribe-line names. Each sits on its own line, at the height the line
 * reaches, inside the run of material that line crosses.
 */
export function markPlacements(part, height) {
  const marks = part.marks || part.stationMarks || [];
  const out = [];
  for (const m of marks) {
    if (!m.label) continue;
    const span = Math.abs(m.b.v - m.a.v) || Math.abs(m.b.u - m.a.u);
    const h = Math.max(0.2, Math.min(height, span * 0.7));

    // 60% along the mark by default, which keeps station names clear of the
    // setup figures written across the middle of a mould. But two marks can run
    // close together - a raked transom is a fifth of an inch from station 1 at
    // the chine and nine inches from it at the sheer - so a label that would
    // land on top of one already placed slides along its own line instead.
    let at = null;
    for (const t of [0.6, 0.42, 0.76, 0.28, 0.88, 0.14]) {
      const v = m.a.v + (m.b.v - m.a.v) * t;
      const u = m.a.u + (m.b.u - m.a.u) * t;
      const cand = fitAt(part.outline, v, m.label, h, { near: u, minHeight: 0.18 });
      if (!cand) continue;
      at = at || cand;                                  // keep the first that fits
      if (!out.some((q) => !q.dropped && overlaps(q, { ...cand, text: m.label }))) {
        at = cand;
        break;
      }
    }
    // No fallback outside here, unlike the part's name: a station mark is read
    // AFTER the part is cut out, so one in the waste is one that is gone.
    if (at) out.push({ text: m.label, ...at });
    else out.push({ text: m.label, dropped: true });
  }
  return out;
}

/** Do two placed labels sit on top of each other? */
function overlaps(a, b) {
  const gapV = Math.max(a.height, b.height) * 1.1;
  if (Math.abs(a.y - b.y) >= gapV) return false;
  return a.x < b.x + textWidth(b.text, b.height) && b.x < a.x + textWidth(a.text, a.height);
}

/** What could not be written on a part at all, for the caller to report. */
export function unplaceable(part, height) {
  const gone = markPlacements(part, height).filter((q) => q.dropped).map((q) => q.text);
  if ((part.notes || []).length && !notePlacements(part, height).length) gone.push('setup figures');
  return gone;
}
