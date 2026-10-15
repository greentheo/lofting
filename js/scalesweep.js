// How much plywood a boat costs, as a function of how big you build it.
//
// Scaling a hull does not scale its waste. The stock stays 4 x 8 whatever you
// do, so as the boat grows each panel walks across the sheet until it no longer
// fits - and then splits, and the offcut it leaves is dead. The result is a
// sawtooth, not a slope: on this boat 0.90 takes nine sheets, 1.00 takes
// thirteen, and there are scales in between that cost less plywood than a
// smaller boat does.
//
// That is not something you can reason about from the drawing. It has to be
// measured, which means nesting the whole boat at every scale and counting.

import { collectParts, partInstances } from './cadexport.js';
import { nestPartsShape } from './nesting.js';

/** Signed area of a closed outline, by the shoelace formula. */
export function polygonArea(outline) {
  let a = 0;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    a += outline[j].u * outline[i].v - outline[i].u * outline[j].v;
  }
  return Math.abs(a) / 2;
}

/**
 * The hull's overall length at scale 1, from the traced curves rather than from
 * the stations - the stem and the transom overhang the end stations, and it is
 * the whole boat you have to find room for.
 */
export function hullLength(project) {
  const profile = project.views.find((v) => v.type === 'profile');
  if (!profile || !profile.calibration.ready) return NaN;
  let lo = Infinity, hi = -Infinity;
  for (const c of project.curvesFor(profile.id)) {
    for (const p of c.points) {
      const x = profile.calibration.toReal(p)[0];
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  return hi > lo ? hi - lo : NaN;
}

/**
 * Nest the whole boat at one scale and measure what it costs.
 *
 * @returns {{scale, length, parts, sheets, partArea, stockArea, utilisation,
 *            wasteSheets, oversize, pieces}}
 */
export function evaluateScale(project, opts, scale) {
  const settings = { ...opts, scale };
  const { parts } = collectParts(project, settings);
  const chosen = opts.selectedIds ? parts.filter((p) => opts.selectedIds.has(p.id)) : parts;
  const instances = partInstances(chosen);
  const nest = nestPartsShape(instances, settings);

  const sheetArea = (settings.sheetLength ?? 96) * (settings.sheetWidth ?? 48);
  const partArea = instances.reduce((a, p) => a + polygonArea(p.outline), 0);
  const stockArea = nest.sheets.length * sheetArea;

  return {
    scale,
    length: hullLength(project) * scale,
    // What the boat becomes, as against what the drawing becomes. Measured
    // against the scale the project is set to, so it reads as "compared with
    // what I have" wherever the user happens to be.
    ...scantlings(scale, {
      refScale: project.output.scale || 1,
      plankThickness: opts.plankThickness || 0,
      metric: (opts.unitMode || project.output.unitMode) === 'mm',
    }),
    parts: chosen.length,
    pieces: instances.length,
    sheets: nest.sheets.length,
    partArea,
    stockArea,
    // What fraction of the plywood you buy ends up in the boat. The gaps
    // between parts are waste too, and are counted as such.
    utilisation: stockArea > 0 ? partArea / stockArea : 0,
    wasteSheets: stockArea > 0 ? (stockArea - partArea) / sheetArea : 0,
    oversize: nest.oversize.length,
  };
}

/** The scales to try, inclusive of both ends, avoiding floating-point drift. */
export function scaleSteps(from, to, step) {
  const n = Math.max(1, Math.round((to - from) / step));
  return Array.from({ length: n + 1 }, (_, i) => Number((from + i * step).toFixed(6)));
}

/**
 * Evaluate a range of scales, one at a time.
 *
 * A generator rather than a loop so the caller can spread the work out: a full
 * sweep is a hundred complete nests, and doing them in one go would lock the
 * page for several seconds with nothing to show for it.
 */
export function* sweepScales(project, opts, { from = 0.5, to = 1.5, step = 0.02 } = {}) {
  for (const scale of scaleSteps(from, to, step)) {
    yield evaluateScale(project, opts, scale);
  }
}

/**
 * The rows worth choosing.
 *
 * A scale is worth considering only if nothing else beats it outright - a boat
 * at least as big for no more plywood. That is a plain Pareto front over
 * (length up, sheets down), and it is the exact question a builder asks: how
 * big can I go without buying another sheet, and is there a bigger boat than
 * mine that costs less?
 *
 * On this hull the answer is yes: 1.05 gives a boat ten inches longer than 1.00
 * on twelve sheets instead of thirteen. Both "smaller" and "bigger" can be the
 * wasteful choice, which is why the sawtooth has to be measured rather than
 * guessed at.
 */
export function frontier(rows) {
  const live = rows.filter((r) => r.sheets && !r.oversize);
  return live
    .filter((r) => !live.some((o) => o !== r
      && o.length >= r.length && o.sheets <= r.sheets
      && (o.length > r.length || o.sheets < r.sheets)))
    .sort((a, b) => a.scale - b.scale);
}

/**
 * The step just below a jump in sheet count - the scales where one more inch
 * of boat costs a whole extra sheet of plywood.
 */
export function cliffs(rows) {
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    if (!a.sheets || !b.sheets || b.oversize) continue;
    if (b.sheets > a.sheets) out.push({ at: a, next: b, cost: b.sheets - a.sheets });
  }
  return out;
}

// ─── what a scaled boat is actually made of ────────────────────────────────

/** Plywood as it is actually sold. Value in inches, and what to ask for. */
export const PLY_INCH = [
  [0.125, '1/8"'], [0.1875, '3/16"'], [0.25, '1/4"'], [0.3125, '5/16"'],
  [0.375, '3/8"'], [0.5, '1/2"'], [0.625, '5/8"'], [0.75, '3/4"'], [1, '1"'],
];
export const PLY_MM = [3, 4, 6, 9, 12, 15, 18, 25]
  .map((mm) => [mm / 25.4, `${mm}mm`]);

/**
 * The nearest thickness you can buy, chosen by RATIO rather than by difference.
 * These run from an eighth of an inch to an inch, so being 1/16" out means
 * something very different at each end.
 */
export function nearestPly(inches, metric = false) {
  const ladder = metric ? PLY_MM : PLY_INCH;
  return ladder.reduce((best, row) =>
    (Math.abs(Math.log(inches / row[0])) < Math.abs(Math.log(inches / best[0])) ? row : best),
  ladder[0]);
}

/**
 * What changes about the BOAT when you change the scale, as opposed to what
 * changes about the drawing.
 *
 * Two things, and neither is proportional:
 *
 *   * DISPLACEMENT goes as the cube. A boat at 0.8 carries about half the load,
 *     which is the difference between a two-person boat and a solo one - and
 *     nothing about the drawing says so.
 *
 *   * PLANK THICKNESS goes as k^1.5, not k. Bending stress in a panel goes as
 *     p.b^2/t^2; both the pressure head and the panel span grow with k, so
 *     holding stress constant needs t^2 proportional to k^3. Thickness has to
 *     grow FASTER than length, which means scaling a hull geometrically
 *     UNDER-builds it. The same arithmetic run downwards says a smaller boat
 *     can honestly use thinner ply.
 *
 * This is the physics, not a scantling rule. For a boat that carries people the
 * authority is ISO 12215-5 or an equivalent; what this gives you is the
 * direction and the rough size, next to the sheet count where the decision is
 * actually being made.
 */
export function scantlings(scale, opts = {}) {
  const { refScale = 1, plankThickness = 0, metric = false } = opts;
  const k = refScale > 0 ? scale / refScale : 1;
  const thickness = plankThickness > 0 ? plankThickness * k ** 1.5 : 0;
  return {
    k,
    displacement: k ** 3,
    area: k ** 2,
    thickness,
    ply: thickness > 0 ? nearestPly(thickness, metric) : null,
  };
}
