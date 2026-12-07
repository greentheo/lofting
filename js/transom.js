// Expanding a raked transom to its true shape.
//
// A transom that leans aft appears FORESHORTENED everywhere on the plan. The
// body plan shows it projected onto a vertical transverse plane, and the
// half-breadth plan projected onto a horizontal one. Cut to either and the
// transom comes out too short - which is exactly the trap, because both
// drawings look like the shape you want.
//
// The true shape is recovered the way a draftsman recovers it, by measuring
// along the transom face instead of straight up:
//
//   * the PROFILE gives where the transom face sits fore-and-aft at each
//     height, so the distance along it is an arc length, not a height
//   * the HALF-BREADTH PLAN gives how wide it is at each of those points
//
// Plot half-breadth against distance-along-the-face and you have the panel to
// cut. The same reasoning is why the STEM needs no expansion: it lies in the
// centreplane, so the profile view already shows it true.

import { catmullRom } from './geom.js';
import { curvePlane, orderLevelRuns, offsetSection, landingFor } from './sections.js';

const dense = (curve, view, scale) =>
  catmullRom(curve.points, 24).map((p) => {
    const [x, y] = view.calibration.toReal(p);
    return { x: x * scale, v: y * scale };
  });

/**
 * @returns {{outline, points, height, width, rakeDeg, warnings}|null}
 *   points  [{y: half-breadth, s: distance up the transom face, z: true height}]
 *   null when the transom is not traced in both views
 */
export function expandTransom(project, opts = {}) {
  const { scale = 1, name = /transom/i, samples = 40 } = opts;
  const warnings = [];
  const profile = project.views.find((v) => v.type === 'profile');
  const plan = project.views.find((v) => v.type === 'halfbreadth');
  if (!profile || !plan || !profile.calibration.ready || !plan.calibration.ready) return null;

  const inProfile = project.curvesFor(profile.id).find((c) => name.test(c.name) && c.points.length >= 2);
  const inPlan = project.curvesFor(plan.id).find((c) => name.test(c.name) && c.points.length >= 2);
  // No transom line in the profile means no transom. That is not a failure —
  // it is what a double-ender looks like, and needs no setting to say so.
  if (!inProfile) return null;

  // The transom face in the profile: height against fore-and-aft position.
  const face = dense(inProfile, profile, scale)
    .map((p) => ({ x: p.x, z: p.v }))
    .sort((a, b) => a.z - b.z);

  // Without a traced plan curve the width is DERIVED from the hull, which is
  // both less work and more reliable: on the plan the transom crosses every
  // other line on the sheet, and a trace that wanders is a transom that is the
  // wrong width with nothing to reveal it.
  if (!inPlan) return expandDerived(project, face, { scale, name, samples });

  // Its edge in the plan: half-breadth against fore-and-aft position.
  const edge = dense(inPlan, plan, scale).map((p) => ({ x: p.x, y: p.v }));

  const halfBreadthAt = (x) => {
    let best = null, bestD = Infinity;
    for (let i = 0; i + 1 < edge.length; i++) {
      const a = edge[i], b = edge[i + 1];
      if ((x >= a.x && x <= b.x) || (x >= b.x && x <= a.x)) {
        const t = Math.abs(b.x - a.x) < 1e-9 ? 0 : (x - a.x) / (b.x - a.x);
        return a.y + t * (b.y - a.y);
      }
      for (const p of [a, b]) {
        const d = Math.abs(p.x - x);
        if (d < bestD) { bestD = d; best = p.y; }
      }
    }
    return bestD < 2 ? best : null;      // just off the end is fine; far off is not
  };

  // Walk the face from its lowest point up, accumulating TRUE distance along it.
  const pts = [];
  let s = 0;
  for (let i = 0; i < face.length; i++) {
    if (i > 0) s += Math.hypot(face[i].x - face[i - 1].x, face[i].z - face[i - 1].z);
    const y = halfBreadthAt(face[i].x);
    if (y == null) continue;
    pts.push({ y: Math.abs(y), s, z: face[i].z, x: face[i].x });
  }
  if (pts.length < 2) {
    return { outline: [], points: [], warnings: [
      `The transom is traced in both views, but they do not overlap fore-and-aft, so there is no `
      + `width to go with the rake. Check both are traced on the transom itself.`] };
  }

  // Thin to a workable number of stations up the face.
  const step = Math.max(1, Math.floor(pts.length / samples));
  return panelFrom(pts.filter((_, i) => i % step === 0 || i === pts.length - 1),
                   face, warnings, 'traced in both views');
}

/**
 * The same expansion, from a transom worked out of the hull rather than traced.
 *
 * The points come back with a height but no distance up the face, so each one
 * is put back on the face to pick up its arc length - which is the whole reason
 * an expansion is needed and the one thing a height cannot tell you.
 */
function expandDerived(project, face, { scale, name, samples }) {
  const { points, warnings } = deriveTransomEdge(project, { scale, name });
  if (!points.length) return { outline: [], points: [], warnings, derived: true };

  // Cumulative distance along the face, indexed by height.
  const s = [0];
  for (let i = 1; i < face.length; i++) {
    s.push(s[i - 1] + Math.hypot(face[i].x - face[i - 1].x, face[i].z - face[i - 1].z));
  }
  const sAtZ = (z) => {
    for (let i = 0; i + 1 < face.length; i++) {
      const a = face[i], b = face[i + 1];
      if (z >= a.z && z <= b.z) {
        const t = b.z - a.z < 1e-9 ? 0 : (z - a.z) / (b.z - a.z);
        return s[i] + t * (s[i + 1] - s[i]);
      }
    }
    return z < face[0].z ? s[0] : s[s.length - 1];
  };

  const pts = points.map((p) => ({ y: Math.abs(p.y), s: sAtZ(p.z), z: p.z, x: p.x }));
  return panelFrom(pts, face, warnings, 'derived from the hull');
}

/** The expanded panel, from points already carrying their distance up the face. */
function panelFrom(kept, face, warnings, how) {
  const rise = face[face.length - 1].z - face[0].z;
  const run = face[face.length - 1].x - face[0].x;
  const rakeDeg = Math.atan2(Math.abs(run), Math.abs(rise)) * 180 / Math.PI;

  // The expanded panel: up one side and back down the other, about a centreline.
  const right = kept.map((p) => ({ u: p.y, v: p.s }));
  const left = kept.slice().reverse().map((p) => ({ u: -p.y, v: p.s }));
  const outline = [...left, ...right];

  const trueHeight = kept[kept.length - 1].s - kept[0].s;
  if (trueHeight > rise + 0.05) {
    warnings.push(`Expanded, the transom is ${trueHeight.toFixed(2)}" up its face against `
      + `${rise.toFixed(2)}" of height on the plan - ${(trueHeight - rise).toFixed(2)}" `
      + `taller than the drawing shows, because it rakes ${rakeDeg.toFixed(1)} degrees. Cut to the `
      + `plan and it would come up short.`);
  }

  return {
    outline,
    points: kept,
    height: trueHeight,
    projectedHeight: rise,
    width: Math.max(...kept.map((p) => p.y)) * 2,
    rakeDeg,
    warnings,
    how,
    derived: how !== 'traced in both views',
  };
}

// ─── deriving the transom, instead of tracing it ───────────────────────────

const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const isKeel = (n) => /keel|rabbet|centerline|centreline/i.test(n);

/** A curve sampled densely in real coordinates: x along the hull, v the other axis. */
function realCurve(curve, view, scale) {
  return catmullRom(curve.points, 24)
    .map((p) => {
      const [x, v] = view.calibration.toReal(p);
      return { x: x * scale, v: v * scale };
    })
    .sort((a, b) => a.x - b.x);
}

/** A curve's value at x, interpolated. Null outside its traced span plus slack. */
function valueAt(pts, x, slack = 0) {
  if (!pts.length) return null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (x >= a.x && x <= b.x) {
      const t = b.x - a.x < 1e-9 ? 0 : (x - a.x) / (b.x - a.x);
      return a.v + t * (b.v - a.v);
    }
  }
  const first = pts[0], last = pts[pts.length - 1];
  if (x < first.x && first.x - x <= slack) return first.v;
  if (x > last.x && x - last.x <= slack) return last.v;
  return null;
}

/** A polyline carried `by` inches past each end, along its own end slope. */
function extendEnds(pts, by) {
  if (pts.length < 2 || by <= 0) return pts;
  const out = pts.map((p) => ({ ...p }));
  const push = (a, b) => {
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-9) return null;
    return { x: b.x + (dx / len) * by, z: b.z + (dz / len) * by };
  };
  const head = push(out[1], out[0]);
  const tail = push(out[out.length - 2], out[out.length - 1]);
  return [...(head ? [head] : []), ...out, ...(tail ? [tail] : [])];
}

/** Where two polylines cross, in the (x, z) plane. */
function polylineCross(a, b) {
  for (let i = 0; i + 1 < a.length; i++) {
    for (let j = 0; j + 1 < b.length; j++) {
      const hit = segmentCross(a[i], a[i + 1], b[j], b[j + 1]);
      if (hit) return hit;
    }
  }
  return null;
}

function segmentCross(p, p2, q, q2) {
  const r = [p2.x - p.x, p2.z - p.z];
  const s = [q2.x - q.x, q2.z - q.z];
  const denom = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(denom) < 1e-12) return null;              // parallel
  const t = ((q.x - p.x) * s[1] - (q.z - p.z) * s[0]) / denom;
  const u = ((q.x - p.x) * r[1] - (q.z - p.z) * r[0]) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: p.x + t * r[0], z: p.z + t * r[1] };
}

/**
 * The transom's edge, worked out from its PROFILE line and the hull curves.
 *
 * A transom is a station like any other - it is just tilted, and it closes the
 * end of the boat instead of standing in the middle of it. So it is derived the
 * same way a section is, by cross-referencing the two views:
 *
 *   * a WATERLINE sits at a known height, so it meets the transom at one point
 *     on the transom line, and the plan view gives the half-breadth there
 *   * an EDGE curve - sheer, chine - meets the transom where its own profile
 *     CROSSES the transom line, and again the plan gives the half-breadth
 *   * the KEEL meets it on the centreline, so its half-breadth is zero
 *
 * Which means the transom never needed tracing in the half-breadth view. That
 * matters practically: on the plan the transom is drawn as a short curve
 * crossing every other line in the drawing, and it is the single hardest thing
 * on the sheet to trace cleanly.
 *
 * @returns {{points, warnings}} points are [{x, y, z, label, source, knuckle}],
 *   ordered from the centreline outward and upward like any section.
 */
export function deriveTransomEdge(project, opts = {}) {
  const { scale = 1, name = /transom/i, slack = 2 } = opts;
  const warnings = [];
  const profileView = project.views.find((v) => v.type === 'profile');
  const planView = project.views.find((v) => v.type === 'halfbreadth');
  if (!profileView || !planView
      || !profileView.calibration.ready || !planView.calibration.ready) {
    return { points: [], warnings: ['Both views need calibrating before a transom can be derived.'] };
  }

  const transom = project.curvesFor(profileView.id)
    .find((c) => name.test(c.name) && c.points.length >= 2);
  if (!transom) return { points: [], warnings: [] };

  const face = realCurve(transom, profileView, scale)
    .map((p) => ({ x: p.x, z: p.v }))
    .sort((a, b) => a.z - b.z);
  const loZ = face[0].z, hiZ = face[face.length - 1].z;
  const xAtZ = (z) => {
    for (let i = 0; i + 1 < face.length; i++) {
      const a = face[i], b = face[i + 1];
      if (z >= a.z && z <= b.z) {
        const t = b.z - a.z < 1e-9 ? 0 : (z - a.z) / (b.z - a.z);
        return a.x + t * (b.x - a.x);
      }
    }
    return null;
  };

  // Every traced line stops where the pen stopped, and at the transom they all
  // stop within an inch of each other - so each is carried a little past both
  // ends along its own slope before looking for crossings. Both sides need it,
  // not just the transom: a sheer whose aft end lands a tenth of an inch below
  // the top of the transom line never crosses it, and the transom silently
  // loses its top corner.
  const reach = extendEnds(face, slack);

  // A timber bolted to the hull is not the hull — at the transom as anywhere
  // else. Left in, an external keel puts the section's first point below the
  // boat's own bottom.
  const usable = (c) => c.points.length >= 2 && !name.test(c.name) && !c.structure;
  const plan = new Map();
  for (const c of project.curvesFor(planView.id)) {
    if (!usable(c)) continue;                        // the transom is not its own edge
    plan.set(key(c.name), { curve: c, name: c.name, pts: realCurve(c, planView, scale) });
  }
  const heights = new Map();
  for (const c of project.curvesFor(profileView.id)) {
    if (!usable(c)) continue;
    heights.set(key(c.name), { curve: c, name: c.name, pts: realCurve(c, profileView, scale) });
  }

  const pts = [];
  const missed = [];

  for (const [k, p] of plan) {
    const wl = curvePlane(p.curve);
    if (wl != null) {
      // A waterline is horizontal, so it meets the transom at one height.
      if (wl < loZ - 1e-6 || wl > hiZ + 1e-6) continue;        // above or below the transom
      const x = xAtZ(wl);
      const y = x == null ? null : valueAt(p.pts, x, slack);
      if (y == null) { missed.push(p.name); continue; }
      pts.push({ x, y: Math.max(0, y), z: wl, label: p.name, knuckle: false, source: 'waterline' });
      continue;
    }
    // An edge curve meets the transom where its profile crosses the transom line.
    const h = heights.get(k);
    if (!h) { missed.push(p.name); continue; }
    const hit = polylineCross(extendEnds(h.pts.map((q) => ({ x: q.x, z: q.v })), slack), reach);
    if (!hit) { missed.push(p.name); continue; }
    const y = valueAt(p.pts, hit.x, slack);
    if (y == null) { missed.push(p.name); continue; }
    // Asked of sections.js, not decided here: a transom is a station, and a
    // plank edge has to mean the same thing on it as on every other station.
    pts.push({ x: hit.x, y: Math.max(0, y), z: hit.z, label: p.name,
               knuckle: landingFor(p.name, p.curve, h.curve), source: 'edge' });
  }

  // Curves traced only in the profile at a fixed half-breadth - the keel, at
  // zero - close the transom on the centreline.
  for (const [k, h] of heights) {
    if (plan.has(k)) continue;
    const y = Number.isFinite(h.curve.plane) ? h.curve.plane : (isKeel(h.name) ? 0 : null);
    if (y == null) continue;
    const hit = polylineCross(extendEnds(h.pts.map((q) => ({ x: q.x, z: q.v })), slack), reach);
    if (!hit) { missed.push(h.name); continue; }
    pts.push({ x: hit.x, y, z: hit.z, label: h.name, knuckle: false,
               source: y === 0 ? 'centreline' : 'buttock' });
  }

  if (missed.length) {
    warnings.push(`The transom could not be derived from ${[...new Set(missed)].join(', ')} — `
      + `each of those has to reach the transom in both views for it to give a point there.`);
  }
  if (pts.length < 2) {
    return { points: [], warnings: [...warnings,
      'Not enough curves reach the transom to work out its shape. The sheer and the chine both '
      + 'need to run aft as far as the transom line.'] };
  }

  pts.sort((a, b) => a.z - b.z);
  orderLevelRuns(pts);
  return { points: pts, warnings, face };
}

/**
 * A stem section moved in from the stem line by `t`, square to the line in the
 * profile - aft and up, into the boat. Approximates the bearding line, where
 * the inside of the planking meets the stem; exact where the planks meet the
 * stem square, a little short of it at a fine entry.
 */
function bearding(pts, face, t, dir = 1) {
  if (!face?.length || face.length < 2) return pts;
  const F = face.slice().sort((a, b) => a.z - b.z);
  return pts.map((p) => {
    let i = F.findIndex((q) => q.z >= p.z);
    if (i <= 0) i = 1;
    if (i < 0) i = F.length - 1;
    const a = F[i - 1], b = F[i];
    const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
    // Tangent taken upward; (-dz, dx) is then the side aft of the line - into
    // the boat at the stem. At a sternpost (dir -1) into the boat is forward.
    return { ...p, x: p.x - dir * (dz / L) * t, z: p.z + dir * (dx / L) * t, y: Math.max(0, p.y) };
  });
}

/**
 * Fill a stem section in from the stem line itself.
 *
 * The section's points are where each traced line meets the stem - five on a
 * typical lapstrake hull - and between them it ran straight, a chord across a
 * stem that round the forefoot is nearly a quarter circle. The plank ends were
 * cut to that chord and stopped an inch and a half short of the rabbet. The
 * stem line is traced; between two crossings the section follows it.
 */
function followFace(pts, face) {
  if (!face?.length || pts.length < 2) return pts;
  const height = pts[pts.length - 1].z - pts[0].z;
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    out.push(a);
    // Only upward runs of any size: two lines meeting the stem at one height
    // (the keel and the bottom, at the forefoot) have nothing between them.
    if (!b || b.z - a.z < Math.max(height * 0.01, 1e-6)) continue;
    const pad = (b.z - a.z) * 0.002;
    for (const q of face) {
      if (q.z <= a.z + pad || q.z >= b.z - pad) continue;
      const t = (q.z - a.z) / (b.z - a.z);
      out.push({ x: q.x, y: a.y + t * (b.y - a.y), z: q.z, label: 'stem', knuckle: false, source: 'stem' });
    }
  }
  return out;
}

/**
 * The sections that close the hull at each end: the transom aft, the stem
 * forward.
 *
 * A hull does not stop at its last station. Aft of station 1 there is still a
 * transom, and forward of the last station the hull runs on to the stem - and
 * because both are RAKED, how much is left out depends on how high up you look.
 * On this boat the transom's foot is at x = 9.8 and its head at x = 0.4, so a
 * side panel that stops at station 1 is missing a wedge nearly ten inches long
 * at the sheer and nothing at all at the chine. That is not a panel you can
 * trim to fit; it is the wrong shape.
 *
 * These are sections like any other except that every point carries its own
 * fore-and-aft position, which is what a rake means.
 *
 * @returns {{aft, forward, warnings}} either may be null
 */
/** A double-ender's aft end, traced in the profile. */
export const STERNPOST = /stern\s*-?post/i;

export function endSections(project, opts = {}) {
  const { scale = 1, plankThickness = 0 } = opts;
  const warnings = [];
  const out = { aft: null, forward: null, warnings };

  // A double-ender's aft end is a sternpost: a stem at the other end, with
  // the planks running into its rabbet the same way.
  const profile = project.views.find((v) => v.type === 'profile');
  const post = !!profile && project.curvesFor(profile.id).some((c) => STERNPOST.test(c.name) && c.points.length >= 2);
  for (const [end, name, station] of [post ? ['aft', STERNPOST, 'STERNPOST'] : ['aft', /transom/i, 'TRANSOM'],
                                      ['forward', /^stem|stempost/i, 'STEM']]) {
    const pointed = end === 'forward' || post;
    const { points, warnings: w, face } = deriveTransomEdge(project, { scale, name });
    if (points.length < 2) continue;
    for (const t of w) warnings.push(t);

    // Every section starts on the centreline. At the stem the hull has already
    // closed, so the lowest point IS on the centreline and only reads as a
    // hundredth of an inch off it - but a section whose first point is the
    // chine has no bottom region at all, and the whole hull then fails to
    // divide consistently.
    let pts = points.map((p) => ({ ...p }));
    if (Math.abs(pts[0].y) > 1e-6) {
      pts.unshift({ ...pts[0], y: 0, label: `${station} foot`, knuckle: false, source: 'centreline' });
    }
    if (pointed) pts = followFace(pts, face);

    // The plank offset applies here as it does at a station: these are
    // mould-side lines, and offsetSection carries each point's x through.
    // These points are already at the building scale, so the thickness is
    // too - a station divides by the scale because it offsets BEFORE scaling.
    //
    // Not at the stem. Its section is all but on the centreline, and offset
    // across the boat the way a station is it crosses to the other side and
    // lifts the forefoot - a third of an inch on a skiff with 3/8 ply. The
    // inside of the planking meets the stem one plank thickness in from the
    // stem line, in the profile: that is the bearding line.
    const offset = !plankThickness ? pts
      : pointed ? bearding(pts, face, plankThickness, end === 'forward' ? 1 : -1)
        : offsetSection(pts, plankThickness);
    const xs = offset.map((p) => p.x);
    out[end] = {
      station,
      x: end === 'aft' ? Math.min(...xs) : Math.max(...xs),
      points: offset,
      end,
      ...(pointed ? { post: true } : {}),
    };
  }
  return out;
}

/**
 * The transom cut to the inside of the planking: where the planks lap over its
 * edge (the usual way on a ply boat), its edge comes in one plank thickness,
 * square to itself in the transom's own plane, so it does not stand proud.
 * The top (the sheer) stays where it is.
 */
export function transomInsidePlanking(transom, t) {
  if (!transom || !(t > 0) || !transom.points || transom.points.length < 2) return transom;
  const P = transom.points;
  const n = P.length;
  const bySz = P.slice().sort((a, b) => a.s - b.s);
  const lerp = (s, key) => {
    if (s <= bySz[0].s) return bySz[0][key];
    for (let i = 0; i + 1 < bySz.length; i++) {
      const a = bySz[i], b = bySz[i + 1];
      if (s <= b.s) return a[key] + (b.s - a.s > 1e-9 ? (s - a.s) / (b.s - a.s) : 0) * (b[key] - a[key]);
    }
    return bySz[bySz.length - 1][key];
  };
  const moved = P.map((p, i) => {
    if (i === n - 1) return { ...p, y: Math.max(0, p.y - t) };              // the top corner: in, not down
    const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
    let ty = b.y - a.y, ts = b.s - a.s;
    const L = Math.hypot(ty, ts) || 1; ty /= L; ts /= L;
    let ny = -ts, ns = ty;                                                // inward: toward the centreline, up the face
    if (ny > 1e-9 || (Math.abs(ny) <= 1e-9 && ns < 0)) { ny = -ny; ns = -ns; }
    const y = p.y < 1e-6 ? 0 : Math.max(0, p.y + ny * t);
    const s = p.s + ns * t;
    return { ...p, y, s, z: lerp(s, 'z'), x: lerp(s, 'x') };
  });
  const right = moved.map((p) => ({ u: p.y, v: p.s }));
  const left = moved.slice().reverse().map((p) => ({ u: -p.y, v: p.s }));
  return { ...transom, points: moved, outline: [...left, ...right], width: Math.max(...moved.map((p) => p.y)) * 2, inside: t };
}
