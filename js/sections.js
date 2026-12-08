// Deriving body-plan sections from the two traced views.
//
// This is the classic lofting cross-reference, done arithmetically. A section
// at a station is a curve in the (half-breadth, height) plane, and every point
// on it comes from data we already have:
//
//   * an EDGE curve - sheer, chine, keel - is traced in BOTH views, so at a
//     given station we have its half-breadth and its height, which is a point.
//   * a WATERLINE curve is traced only in the half-breadth view, but it lies at
//     a known height by definition. "W.L. 18" at station 4 is a point at
//     (half-breadth read off the plan view, 18" up).
//
// Stack those from the keel to the sheer and you have the section - which is
// exactly how a draftsman derives the body plan from the other two views.
//
// Output convention is naval-architecture standard:
//   x  along the hull (station position)
//   y  out from the centreline (half-breadth)
//   z  up from the baseline (height)

import { buildTable } from './offsets.js';
import { parseLength } from './units.js';

// A trailing \b would fail on 'WL18', where a digit follows the marker with no
// boundary between them, so the lookahead accepts a digit too.
const WL_MARKER = /\b(?:w\.?\s*l\.?|waterline)(?=[\s.:\-'"\d]|$)/ig;

/**
 * The height a waterline sits at, read from its name.
 *
 * Plans label these every which way - "W.L. 18", "18 WL", `W.L. 1'-6"`,
 * "Waterline 24" - so the marker is stripped and whatever length is left is
 * parsed properly rather than pattern-matched as a bare integer. That last
 * point matters: reading "WL 1-6-0" with a \d+ pattern gives 1 inch instead of
 * 18, which is not the sort of error anyone spots in a table.
 *
 * Returns null for named waterlines - LWL, DWL, or lettered ones - which carry
 * no height in their name and have to be set explicitly.
 */
export function waterlineHeight(name) {
  const s = String(name);
  WL_MARKER.lastIndex = 0;
  if (!WL_MARKER.test(s)) return null;
  const rest = s.replace(WL_MARKER, ' ')
    .replace(/'\s*-\s*/, "' ")                 // 1'-6" -> 1' 6"
    .replace(/^[\s\-:.]+|[\s\-:.]+$/g, '')
    .trim();
  if (!rest) return null;
  const v = parseLength(rest);
  return Number.isFinite(v) ? v : null;
}

/**
 * The fixed offset a curve lies at, if it has one.
 *
 * In the half-breadth view that is a waterline's height above the baseline; in
 * the profile it is a buttock's half-breadth off the centreline. An explicit
 * value always beats the name, so a plan that letters its waterlines - or
 * labels them in a way no parser would guess - still works.
 */
export function curvePlane(curve) {
  if (curve && Number.isFinite(curve.plane)) return curve.plane;
  return waterlineHeight(curve && curve.name);
}

const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Is this curve the very same line as one in the other view?
 *
 * The commonest way to get a plan wrong is to pick the half-breadth view and
 * then trace the profile's sheer: the clicks land, the points snap, and the
 * numbers come out looking like plausible half-breadths. Measuring distance
 * from each view's axis catches it only when the two drawings sit far apart.
 *
 * Comparing the curves directly is far more certain — if two curves in
 * different views run within a few pixels of each other on the sheet, they are
 * not two views of one edge, they are one line traced twice. The tolerance is
 * tight because snapping puts a double-traced curve within a pixel or two of
 * the first; anything looser starts accusing genuinely separate lines that
 * happen to run close by.
 *
 * @returns {{curve, view, medianPx}|null}
 */
export function findCoincident(project, curve, tolerancePx = 3) {
  if (curve.points.length < 2) return null;
  const other = project.views.find((v) => v.id !== curve.viewId);
  if (!other) return null;

  for (const cand of project.curvesFor(other.id)) {
    if (cand.points.length < 2) continue;
    const ds = curve.points.map((p) => pointToPolyline(p, cand.points));
    ds.sort((a, b) => a - b);
    const median = ds[ds.length >> 1];
    if (median <= tolerancePx) {
      return { curve: cand, view: other, medianPx: median };
    }
  }
  return null;
}

/** Shortest distance from a point to a polyline, in pixels. */
function pointToPolyline(p, pts) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(p[0] - (ax + dx * t), p[1] - (ay + dy * t)));
  }
  return best;
}

/**
 * Does this curve look like it was traced on the WRONG drawing?
 *
 * Nothing stops you picking the half-breadth view and then tracing the sheer in
 * the profile drawing — the clicks land, the points snap, and the numbers come
 * out plausible-looking nonsense. But a view's calibration measures distance
 * from its own axis, so a curve traced on the profile sits a few inches from the
 * baseline and a very long way from the plan's centreline. Comparing the two
 * tells us which drawing the points are actually on.
 *
 * @returns {{ownDistance, otherDistance, other}|null} null when it looks right
 */
export function looksLikeWrongView(project, curve) {
  const own = project.views.find((v) => v.id === curve.viewId);
  const other = project.views.find((v) => v.id !== curve.viewId);
  if (!own || !other || !own.calibration.ready || !other.calibration.ready) return null;
  if (curve.points.length < 2) return null;

  const median = (xs) => {
    const a = xs.slice().sort((p, q) => p - q);
    return a[a.length >> 1];
  };
  const ownD = median(curve.points.map((p) => Math.abs(own.calibration.toReal(p)[1])));
  const otherD = median(curve.points.map((p) => Math.abs(other.calibration.toReal(p)[1])));

  // Only call it when the other axis is dramatically nearer - the two drawings
  // can legitimately sit close together on a crowded sheet.
  return otherD * 3 < ownD ? { ownDistance: ownD, otherDistance: otherD, other } : null;
}
/**
 * Is this curve a PLANK EDGE — a line the hull turns a corner on?
 *
 * Not every plan says "chine". A multi-chine lapstrake boat draws the same
 * thing and calls it a lap or a land: the Shellback's lines are labelled SHEER,
 * 2nd LAP, 1st LAP, BOTTOM. Miss those and the hull reads as having no corners
 * at all, so it gets planked as one continuous region — silently, and wrongly.
 *
 * Word boundaries on purpose: "overlap" is not a land, and "garboard" and
 * "middle strake" name PLANKS rather than the lines between them.
 */
const LANDING = /\b(?:chines?|knuckles?|laps?|land(?:ing)?s?)\b/i;
const isChine = (n) => LANDING.test(n);

/**
 * Is this curve a landing? The curve's own flag wins, exactly as it does for a
 * waterline's height - a name is a good guess and never more than that.
 */
export function isLanding(curve, name) {
  if (curve && typeof curve.landing === 'boolean') return curve.landing;
  return isChine(name ?? (curve && curve.name) ?? '');
}

/**
 * The same question for an edge curve, which exists in both views at once.
 *
 * Anything said explicitly beats the name — including a "no". Otherwise ticking
 * the box on one view could never turn a landing OFF, because the name on the
 * other view would keep voting yes.
 */
export function landingFor(name, ...curves) {
  const said = curves
    .map((c) => (c && typeof c.landing === 'boolean' ? c.landing : null))
    .filter((v) => v !== null);
  return said.length ? said.some(Boolean) : isChine(name);
}
const isKeel = (n) => /keel|rabbet|centerline|centreline/i.test(n);

/**
 * Does the hull actually close on the centreline where it has a pointed end?
 *
 * It must. At a stem every curve in the half-breadth plan runs into the
 * centreline, so their forward ends go to ZERO. If instead they all stop at the
 * same non-zero half-breadth, the hull is not blunt — the centreline was
 * clicked off to one side, and every half-breadth on the plan is out by that
 * amount.
 *
 * It is worth catching because nothing else notices: the sections stay smooth,
 * the panels develop, the moulds look like moulds. What gives it away is the
 * bow refusing to come to a point, and a beam that is wrong by twice the error.
 *
 * @returns {{drift, at, ends}|null}  drift in inches, or null if all is well
 */
export function centrelineDrift(project, opts = {}) {
  const { tolerance = 0.75 } = opts;
  const profile = project.views.find((v) => v.type === 'profile');
  const plan = project.views.find((v) => v.type === 'halfbreadth');
  if (!profile || !plan || !profile.calibration.ready || !plan.calibration.ready) return null;

  // Only where the plan says there IS a point. A boat with a transom at both
  // ends never closes, and accusing it of a bad centreline would be nonsense.
  const stem = project.curvesFor(profile.id)
    .find((c) => /^stem|stempost/i.test(c.name) && c.points.length >= 2);
  if (!stem) return null;
  const stemX = stem.points.map((q) => profile.calibration.toReal(q)[0]);
  const tip = Math.max(...stemX) > Math.min(...stemX) + 1
    ? (Math.max(...stemX) + Math.min(...stemX)) / 2 : Math.max(...stemX);
  const forward = tip > 0;

  const ends = [];
  for (const c of project.curvesFor(plan.id)) {
    if (c.points.length < 2 || c.structure) continue;
    const real = c.points.map((q) => plan.calibration.toReal(q)).sort((a, b) => a[0] - b[0]);
    ends.push({ name: c.name, y: (forward ? real[real.length - 1] : real[0])[1] });
  }
  if (ends.length < 3) return null;

  const ys = ends.map((e) => Math.abs(e.y));
  const lo = Math.min(...ys), hi = Math.max(...ys);
  // Clustered, and clustered away from zero: one number is wrong, not the hull.
  // A genuinely blunt end would have the sheer wide and the keel narrow.
  if (lo <= tolerance || hi - lo > Math.max(tolerance, lo * 0.5)) return null;
  return { drift: ys.reduce((a, b) => a + b, 0) / ys.length, at: tip, ends };
}

/**
 * @returns {{
 *   sections: Array<{station, x, points: Array<{y,z,label,knuckle}>, warnings: string[]}>,
 *   edges: {[name]: Array<{x,y,z}>},   // the 3D edge curves - what plank development needs
 *   warnings: string[]
 * }}
 * All values in inches at drawing scale; the caller applies output scale.
 */
export function buildSections(project) {
  const table = buildTable(project);
  const warnings = [];

  // Checked first, before anything can bail out: a curve traced on the wrong
  // drawing is often exactly why one of the views has come up empty.
  // Deduplicated on the message, not on the pair of curves: the same complaint
  // reaches us from both sides of a pair, and again from every same-named
  // duplicate, and repeating it four times helps nobody.
  const said = new Set();
  const say = (msg) => { if (!said.has(msg)) { said.add(msg); warnings.push(msg); } };

  for (const view of project.views) {
    for (const c of project.curvesFor(view.id)) {
      const twin = findCoincident(project, c);
      if (twin) {
        // Named in a fixed order - profile first - so the complaint reads the
        // same whichever side of the pair we reached it from, and dedupes.
        const here = { name: c.name, view: view.name, type: view.type };
        const there = { name: twin.curve.name, view: twin.view.name, type: twin.view.type };
        const [a, b] = here.type === 'profile' ? [here, there] : [there, here];
        say(`"${a.name}" in ${a.view} and "${b.name}" in ${b.view} are the same line on the `
          + `sheet. One of them was traced on the wrong drawing — the two views need two `
          + `DIFFERENT curves off the paper.`);
        continue;
      }
      const wrong = looksLikeWrongView(project, c);
      if (!wrong) continue;
      say(`"${c.name}" is listed under ${view.name} but its points sit `
        + `${wrong.otherDistance.toFixed(0)}" from the ${wrong.other.name} axis and `
        + `${wrong.ownDistance.toFixed(0)}" from this one — it looks traced on the wrong drawing.`);
    }
  }

  const profile = table.groups.find((g) => g.view.type === 'profile');
  const plan = table.groups.find((g) => g.view.type === 'halfbreadth');

  if (!profile || !plan) {
    warnings.push('Sections need curves traced in BOTH the profile and the half-breadth view.');
    return { sections: [], edges: {}, warnings };
  }

  // Single-valued readings only. A station where a curve doubles back has no
  // one answer, and quietly picking a branch would put a bogus point in a mold.
  const read = (group) => {
    const out = new Map();
    for (const row of group.curves) {
      // Names index the map, so a repeated name would quietly discard the
      // earlier curve. Say so rather than losing someone's tracing.
      if (out.has(key(row.curve.name))) {
        warnings.push(`${group.view.name} has more than one curve called "${row.curve.name}". `
          + `Only the last one is used — rename or delete the others.`);
      }
      out.set(key(row.curve.name), {
        name: row.curve.name,
        curve: row.curve,
        values: row.cells.map((c) => (c.values.length === 1 ? c.values[0] : null)),
        extrapolated: row.cells.map((c) => !!c.extrapolated),
      });
    }
    return out;
  };
  const heights = read(profile);
  const breadths = read(plan);

  const sections = [];
  const edges = {};

  table.stations.forEach((station, i) => {
    const pts = [];
    const notes = [];

    for (const [k, plan_] of breadths) {
      const y = plan_.values[i];
      if (y == null) { notes.push(`no half-breadth for "${plan_.name}"`); continue; }

      const wl = curvePlane(plan_.curve);
      if (wl != null) {
        pts.push({ y, z: wl, label: plan_.name, knuckle: false, source: 'waterline' });
        continue;
      }

      // An edge curve: its height has to come from the profile view.
      if (plan_.curve && plan_.curve.structure) continue;
      const h = heights.get(k);
      if (!h) {
        notes.push(`"${plan_.name}" has no matching curve in the profile view, so its height is unknown`);
        continue;
      }
      if (h.curve && h.curve.structure) continue;
      const z = h.values[i];
      if (z == null) { notes.push(`no height for "${plan_.name}"`); continue; }
      pts.push({ y, z, label: plan_.name, source: 'edge',
                 knuckle: landingFor(plan_.name, plan_.curve, h.curve) });
      (edges[plan_.name] ||= []).push({ x: station.x, y, z });
    }

    // A profile curve that lies at a fixed half-breadth contributes a point too:
    // that is what a buttock line is, and the keel is simply the case where the
    // half-breadth is zero.
    for (const [k, h] of heights) {
      if (breadths.has(k)) continue;
      // A timber bolted to the hull is not the hull. Its outline is a part; a
      // point from it would drag every section down to the outside of the keel.
      if (h.curve && h.curve.structure) continue;
      const y = Number.isFinite(h.curve.plane) ? h.curve.plane : (isKeel(h.name) ? 0 : null);
      if (y == null) continue;
      const z = h.values[i];
      if (z == null) continue;
      pts.push({ y, z, label: h.name, knuckle: false, source: y === 0 ? 'centreline' : 'buttock' });
      (edges[h.name] ||= []).push({ x: station.x, y, z });
    }

    // A section runs from the centreline outward and upward, so height is the
    // natural ordering - until the hull has a FLAT BOTTOM, where the keel and
    // the chine sit at the same height. Then the two are separated only by
    // tracing noise, a thousandth of an inch decides which comes first, and the
    // answer flips from station to station: the section zig-zags, the molds come
    // out scrambled, and the chine stops being found in a consistent place.
    //
    // So points at effectively the same height are ordered by half-breadth
    // instead, centreline first. An exact tie-break would not do it - the
    // heights are never exactly equal - so it is a band, scaled to the section
    // so it means the same thing on a dinghy and on a coaster.
    pts.sort((a, b) => a.z - b.z);
    orderLevelRuns(pts);

    // Two points at the same height are only contradictory if they are also at
    // the same half-breadth - that is one point described twice. A flat bottom
    // legitimately puts the keel and the chine at one height, and throwing one
    // of those away would flatten the section into a line.
    const clean = [];
    for (const p of pts) {
      const prev = clean[clean.length - 1];
      if (prev && Math.abs(prev.z - p.z) < 1e-6 && Math.abs(prev.y - p.y) < 1e-6) {
        notes.push(`"${p.label}" and "${prev.label}" are the same point `
          + `(${p.y.toFixed(2)}", ${p.z.toFixed(2)}") - using "${prev.label}"`);
        continue;
      }
      clean.push(p);
    }

    if (clean.length < 2) notes.push('not enough points to form a section');
    // A half-breadth is measured out from the centreline, so it cannot be
    // negative. Where curves converge at the stem or the transom the traced
    // value crosses zero by a hair, and the point IS on the centreline - so it
    // is put there. Leaving it negative makes the section zigzag across itself,
    // which the mould offset then amplifies into nonsense.
    const NOISE = 0.125;                     // finer than a trace can be read
    for (const q of clean) {
      if (q.y >= -1e-6) continue;
      if (Math.abs(q.y) > NOISE) {
        notes.push(`"${q.label}" comes out ${Math.abs(q.y).toFixed(2)}" on the far side of the `
          + `centreline - the trace has run past it`);
      }
      q.y = 0;
    }
    // A waterline's height comes from its NAME - an absolute above the baseline
    // - while every edge curve's height comes from the profile view. So if the
    // profile's datum is wrong, those two are measured from different places
    // and the section is nonsense: on a plan whose views stack down one sheet
    // it is easy to calibrate the axis on the wrong horizontal line, and the
    // waterlines are the only thing that notices.
    const wls = clean.filter((q) => q.source === 'waterline');
    const fromProfile = clean.filter((q) => q.source !== 'waterline');
    if (wls.length && fromProfile.length >= 2) {
      const lo = Math.min(...fromProfile.map((q) => q.z));
      const hi = Math.max(...fromProfile.map((q) => q.z));
      const slack = Math.max(1, (hi - lo) * 0.25);
      const stray = wls.filter((q) => q.z < lo - slack || q.z > hi + slack);
      if (stray.length) {
        notes.push(`${stray.map((q) => `"${q.label}"`).join(', ')} sits outside the hull's own `
          + `height range here (${lo.toFixed(1)}" to ${hi.toFixed(1)}"). A waterline's height `
          + `comes from its name and an edge's comes from the profile view, so this usually `
          + `means the profile axis was clicked on the wrong line - set a datum offset on the `
          + `Setup tab`);
      }
    }

    const waist = findWaist(clean);
    if (waist) {
      notes.push(`the section pinches in at "${waist.at}" then widens again above it `
        + `- usually a waterline traced off the wrong curve, or one whose height is not `
        + `what its name says`);
    }
    sections.push({ station: station.name, x: station.x, points: clean, warnings: notes });
  });

  // A curve traced in the plan view with no partner in the profile contributes
  // nothing at all. That is nearly always a name mismatch, and it is invisible
  // unless it is said out loud.
  const orphans = new Set();
  for (const s of sections) {
    for (const w of s.warnings) {
      const m = w.match(/^"(.+?)" has no matching curve in the profile view/);
      if (m) orphans.add(m[1]);
    }
  }
  for (const name of orphans) {
    warnings.push(`"${name}" is traced in the half-breadth view but there is no curve of that `
      + `name in the profile view, so it adds nothing. Names must match exactly between views `
      + `— or name it like a waterline ("W.L. 18") to give it a height directly.`);
  }

  // A lines plan carries more drawings than the two we calibrate - an outboard
  // profile, a construction section - and a curve traced on one of those is far
  // from BOTH view axes, so comparing the two axes cannot see it.
  //
  // Scale gives it away, but it has to be measured against something that
  // cannot itself be wrong. Comparing a curve to its neighbours fails exactly
  // when it matters most: with three of five curves on the wrong drawing, they
  // become the norm. The boat's own LENGTH is the fixed yardstick - hull
  // offsets run perhaps a third of it, never two thirds.
  const sts = project.stations;
  const span = sts.length >= 2 ? sts[sts.length - 1].x - sts[0].x : 0;
  const offSheet = new Set();          // curves already blamed on another drawing
  if (span > 0) {
    for (const view of project.views) {
      if (!view.calibration.ready) continue;
      for (const c of project.curvesFor(view.id)) {
        if (c.points.length < 2) continue;
        const ys = c.points.map((q) => Math.abs(view.calibration.toReal(q)[1]));
        ys.sort((a, b) => a - b);
        const median = ys[ys.length >> 1];
        if (median > span * 0.6) {
          offSheet.add(c.name);
          warnings.push(`"${c.name}" sits about ${median.toFixed(0)}" off the `
            + `${view.axisLabel.toLowerCase()}, on a hull only ${span.toFixed(0)}" long. That is `
            + `not a hull measurement — it is almost certainly traced on a DIFFERENT DRAWING on `
            + `the sheet. Retrace it on the lines drawing that ${view.name} is calibrated to.`);
        }
      }
    }
  }

  // Heights are measured UP from the baseline, so a section that dives below it
  // is not a shape any hull has. Nearly always the profile view is calibrated
  // upside down, or a curve was traced on the wrong side of the baseline.
  // Skip anything already identified as being on the wrong drawing: telling
  // someone to check their flip setting when the curve is simply in the wrong
  // place sends them after the wrong fix.
  const below = sections.flatMap((s) => s.points.filter((q) => q.z < -0.5 && !offSheet.has(q.label)));
  if (below.length) {
    const worst = below.reduce((a, b) => (b.z < a.z ? b : a));
    const names = [...new Set(below.map((q) => q.label))].join(', ');
    warnings.push(`${below.length} section point(s) come out BELOW the baseline, worst `
      + `${worst.z.toFixed(1)}" on "${worst.label}" (${names}). Heights are measured up from the `
      + `baseline, so something is inverted: check "Heights drawn below the baseline" on the `
      + `profile view, and that its origin really is on the baseline.`);
  }

  // Sections that come out the wrong SHAPE almost always trace back to the two
  // views being calibrated at different scales. Comparing the scales directly
  // beats guessing from the proportions: a hull can legitimately be deep and
  // narrow, but two views of one sheet cannot legitimately disagree.
  const pv = project.views.find((v) => v.type === 'profile');
  const hv = project.views.find((v) => v.type === 'halfbreadth');
  if (pv && hv && pv.calibration.ready && hv.calibration.ready) {
    const drift = Math.abs(pv.calibration.sx - hv.calibration.sx) / hv.calibration.sx * 100;
    if (drift > 2) {
      warnings.push(`The two views are calibrated at scales that differ by ${drift.toFixed(1)}% `
        + `(${pv.calibration.sx.toFixed(2)} vs ${hv.calibration.sx.toFixed(2)} px/in). They came `
        + `off one sheet, so one distance is wrong — and every section will be the wrong shape `
        + `until it is fixed. "Borrow the scale" on the Setup tab copies one to the other.`);
    }
  }

  const thin = sections.filter((s) => s.points.length && s.points.length < 3).length;
  if (thin) {
    warnings.push(`${thin} station(s) have only two points. Trace the waterline curves in the `
      + `half-breadth view (W.L. 12, W.L. 18 …) to put real shape into the sections.`);
  }
  const empty = sections.filter((s) => s.points.length < 2).length;
  if (empty) warnings.push(`${empty} station(s) could not be built at all.`);

  return { sections, edges, warnings };
}

/**
 * Re-order runs of points that sit at effectively the same height, so they read
 * from the centreline outward. Done as a pass over the already-sorted list
 * rather than as a comparator, because "within a tolerance of" is not a valid
 * ordering - it is not transitive, and sorts do surprising things with it.
 */
export function orderLevelRuns(pts) {
  if (pts.length < 2) return;
  const zs = pts.map((p) => p.z);
  const height = Math.max(...zs) - Math.min(...zs);
  const band = Math.max(0.25, height * 0.02);

  let i = 0;
  while (i < pts.length) {
    let j = i;
    while (j + 1 < pts.length && pts[j + 1].z - pts[i].z <= band) j++;
    if (j > i) {
      // The centreline point leads whatever its measured half-breadth says: a
      // curve traced a hair past the centreline reads slightly negative, and
      // sorting on that alone would put it inboard of the keel.
      const run = pts.slice(i, j + 1).sort((a, b) =>
        (a.source === 'centreline' ? -1 : 0) - (b.source === 'centreline' ? -1 : 0) || a.y - b.y);
      for (let k = 0; k <= j - i; k++) pts[i + k] = run[k];
    }
    i = j + 1;
  }
}

/**
 * A hull section widens to its maximum beam and then, at most, tucks back in
 * (tumblehome). What it never does is pinch in and flare out again. When that
 * shows up, a waterline has almost always been traced off the wrong curve, or
 * carries a name whose height does not match where it really sits - and it is
 * far better caught here than after a sheet of plywood has been cut.
 */
function findWaist(points) {
  if (points.length < 3) return null;
  const maxY = Math.max(...points.map((p) => p.y));
  const tol = Math.max(0.25, maxY * 0.05);

  // Walk up the section. Once the breadth has genuinely dropped, track how far
  // in it goes; if it then comes back out past that, the section has a waist.
  // Anchoring on the widest point instead would miss the common case where the
  // sheer itself is the widest thing on the section.
  let dropped = false, dipY = Infinity, dipAt = null;
  for (let i = 1; i < points.length; i++) {
    const cur = points[i], prev = points[i - 1];
    if (cur.y < prev.y - tol) dropped = true;
    if (!dropped) continue;
    if (cur.y < dipY) { dipY = cur.y; dipAt = cur; }
    else if (dipAt && cur.y > dipY + tol) return { at: dipAt.label, back: cur.label };
  }
  return null;
}

/**
 * Offset a section inboard by the plank thickness, giving the mold shape.
 *
 * A mold is cut to the INSIDE of the planking - build to the outside line and
 * the boat comes out two plank thicknesses fat. This is a plain normal offset,
 * which is right for the gentle curves of a hull section but is not a substitute
 * for the builder checking it.
 */
export function offsetSection(points, thickness) {
  if (!thickness || points.length < 2) return points.map((p) => ({ ...p }));
  const n = points.length;

  const normals = points.map((p, i) => {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const dy = b.y - a.y, dz = b.z - a.z;
    const len = Math.hypot(dy, dz) || 1;
    return [-dz / len, dy / len];          // tangent rotated a quarter turn
  });

  // Which way is inboard? At the lowest point of the section - the keel area -
  // the inside of the hull is above. Pick the sign that moves it up, then use
  // that same sign the whole way round so the offset curve stays coherent.
  let lowest = 0;
  for (let i = 1; i < n; i++) if (points[i].z < points[lowest].z) lowest = i;
  const sign = normals[lowest][1] > 0 ? 1 : -1;

  const out = points.map((p, i) => ({
    ...p,
    y: p.y + sign * normals[i][0] * thickness,
    z: p.z + sign * normals[i][1] * thickness,
  }));

  // The sheer is cut level: the plank's inside face meets the sheer at the
  // sheer's height, not a plank thickness up the normal. On a flared side the
  // normal points up as well as in, and the offset sheer point would stand
  // t·sin(flare) above the sheer - above a transom's top, a mould's sheer mark.
  // Slide it back down the offset side line to the sheer's own height.
  const last = n - 1;
  if (points[last].z >= Math.max(...points.map((p) => p.z)) - 1e-9) {
    const a = out[last - 1], b = out[last], z = points[last].z;
    if (b.z > z + 1e-9 && Math.abs(b.z - a.z) > 1e-9) {
      const t = (z - a.z) / (b.z - a.z);
      out[last] = { ...out[last], y: a.y + t * (b.y - a.y), z };
    }
  }

  // A section that started on the centreline must still end up there. The
  // normal at the keel is tilted by the deadrise, so offsetting carries that
  // point across y=0 - and a mold that crosses the centreline leaves a notch
  // when the two halves are mirrored together.
  return Math.abs(points[0].y) < 1e-6 ? anchorToCentreline(out, thickness) : out;
}

function anchorToCentreline(pts, thickness) {
  if (pts.length < 2) return pts;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    const spans = (a.y <= 0 && b.y >= 0) || (a.y >= 0 && b.y <= 0);
    if (!spans && i > 0) continue;
    const dy = b.y - a.y;
    if (Math.abs(dy) < 1e-12) continue;
    const t = (0 - a.y) / dy;                  // where this segment meets y = 0
    const z = a.z + t * (b.z - a.z);
    // Where the section collapses to a point - at the stem, or the tip of a
    // flat bottom - the segment used to find the centreline is nearly parallel
    // to it, and this intersection runs away to somewhere absurd. An offset can
    // never move a point further than it offsets by, so when it wants to,
    // the section is degenerate there: put the point on the centreline and
    // leave its height alone.
    const sane = Math.abs(z - a.z) <= Math.abs(thickness) * 2;
    return [{ ...a, y: 0, z: sane ? z : a.z }, ...pts.slice(i + 1)];
  }
  return pts;
}

/** Mirror a half section about the centreline into a full one. */
export function mirrorSection(points) {
  const right = points.map((p) => ({ ...p }));
  const left = points.slice().reverse().filter((p) => Math.abs(p.y) > 1e-9)
    .map((p) => ({ ...p, y: -p.y }));
  return [...left, ...right];
}

/**
 * The centreline profile - keel, rabbet, stem - as a closed 2D shape in the
 * (station, height) plane. This is the keelson/backbone outline.
 */
export function centrelineProfile(project) {
  const table = buildTable(project);
  const profile = table.groups.find((g) => g.view.type === 'profile');
  if (!profile) return [];
  return profile.curves.map((row) => ({
    name: row.curve.name,
    points: row.cells.map((c, i) => (c.values.length === 1
      ? { x: table.stations[i].x, z: c.values[0] } : null)).filter(Boolean),
  })).filter((c) => c.points.length >= 2);
}
