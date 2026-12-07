// A new hull from a lofted one (DESIGN-SPEC.md 8.1): stretch the length, the
// beam and the depth, each by its own factor.
//
// A stretch along each axis maps straight lines to straight lines and planes to
// planes, so a surface a flat sheet bends onto (a developable one: ruled, with
// one straight line through each point lying in it) stays one: a parent that
// planks well gives a child that planks well. It is done where the inches come
// from - each view's calibration - so the traced curves stay on the drawing,
// pixel for pixel, and every part of the app reads the same stretched hull:
//
//   length  every view's inches per pixel along its axis, and the stations
//   beam    the half-breadth view's inches per pixel across
//   depth   the profile view's inches per pixel up, about its baseline
//
// What is in boat inches and placed along the hull (thwart and mast positions)
// is stretched with it; what is sized to a person (seat heights, the throat of
// an oarlock) is not.

import { parseSpacingChain, formatLength } from './units.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const norm = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

/** A calibration stretched by k along its axis and m across it (about its datum line). */
export function stretchCalibration(c, k, m) {
  if (!c || !c.origin || !c.xRef || !Number.isFinite(c.xRefDist) || !c.xRefDist) return c;
  const u = norm(sub(c.xRef, c.origin));
  const perp = [u[1], -u[0]];                                   // perpUp in geom.js: y up the page is -py
  const n = c.flipY ? [-perp[0], -perp[1]] : perp;
  const sx = Math.hypot(...sub(c.xRef, c.origin)) / Math.abs(c.xRefDist);
  let sy = sx;
  if (c.yRef && Number.isFinite(c.yRefDist) && c.yRefDist !== 0) {
    const d = Math.abs(dot(sub(c.yRef, c.origin), n) / c.yRefDist);
    if (d > 1e-6) sy = d;
  }
  // An explicit reference across, 100 px out, so the two axes can differ.
  const yRef = [c.origin[0] + n[0] * 100, c.origin[1] + n[1] * 100];
  return { ...c, xRefDist: c.xRefDist * k, yRef, yRefDist: (100 / sy) * m, datum: (c.datum || 0) * m };
}

/**
 * The derived project's data.
 * @param {object} data   a project's toJSON()
 * @param {{length, beam, depth}} f  factors, 1 = as drawn
 */
export function deriveHull(data, f = {}) {
  const k = f.length > 0 ? f.length : 1, b = f.beam > 0 ? f.beam : 1, d = f.depth > 0 ? f.depth : 1;
  const out = JSON.parse(JSON.stringify(data));
  const pct = (v) => `${v >= 1 ? '+' : '−'}${Math.abs(Math.round((v - 1) * 100))}%`;
  const said = [['length', k], ['beam', b], ['depth', d]].filter(([, v]) => Math.abs(v - 1) > 1e-9).map(([w, v]) => `${w} ${pct(v)}`);
  out.name = `${data.name || 'Hull'}${said.length ? ` (${said.join(', ')})` : ''}`;
  out.derived = { from: data.name || null, length: k, beam: b, depth: d, parent: data.derived || null };
  out.views = (data.views || []).map((v) => ({
    ...v,
    calibration: stretchCalibration(v.calibration, k, v.type === 'profile' ? d : v.type === 'halfbreadth' ? b : 1),
  }));
  out.stations = (data.stations || []).map((s) => ({ ...s, x: s.x * k }));
  if (data.spacingChain) {
    const { positions, errors } = parseSpacingChain(data.spacingChain);
    if (!errors.length && positions.length > 1) {
      out.spacingChain = positions.slice(1).map((p, i) => formatLength((p - positions[i]) * k, 'fie')).join(', ');
    }
  }
  // Along the hull: thwarts and the mast. Heights above the keel stay: they are a person's.
  for (const feat of out.features || []) {
    const p = feat.params || {};
    if (feat.type === 'thwarts' && Array.isArray(p.seats)) p.seats = p.seats.map((s) => (Number.isFinite(s.x) ? { ...s, x: s.x * k } : s));
    if (feat.type === 'rig' && Number.isFinite(p.mastX)) p.mastX *= k;
    if (feat.type === 'rig' && Number.isFinite(p.area)) p.area = null;   // the rule sizes it for the new boat
  }
  // Notes pinned to the old boat would point at the wrong places.
  out.pins = [];
  return out;
}
