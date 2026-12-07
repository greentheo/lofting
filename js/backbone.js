// The centreline timbers: keel, hog, stem.
//
// These are the pieces that lie IN the centreplane, so the profile view already
// shows them true - no expansion, no development, none of the foreshortening
// that catches out a raked transom. What they do have is ROCKER: a flat-bottomed
// skiff is flat athwartships and still curves fore and aft, and that curve is
// the whole shape of the keel.
//
// A traced curve is a line, and a line cannot be machined. Given a timber
// thickness it becomes a closed shape: the traced curve as one edge, the same
// curve offset into the hull as the other.

import { stationLabel } from './setup.js';
import { catmullRom } from './geom.js';
import { slug } from './units.js';

export const BACKBONE = [
  { key: 'keel', test: /keel|rabbet|hog/i, up: true,
    note: 'centreline timber - the rocker curve, seen true in the profile' },
  { key: 'stem', test: /^stem|stempost/i, up: false,
    note: 'centreline timber - true shape, no expansion needed' },
  // A double-ender's aft end: a stem at the other end of the boat.
  { key: 'sternpost', test: /stern\s*-?post/i, up: false,
    note: 'centreline timber - the aft end of a double-ender, true shape' },
];

/** Unit normal at each point of a polyline, pointing left of travel. */
function normals(pts) {
  return pts.map((_, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: -dy / len, y: dx / len };
  });
}

/**
 * Turn a traced centreline curve into a closed timber of the given thickness.
 *
 * @param {Array<{x,y}>} curve   in the profile plane: x along the hull, y up
 * @param {number} thickness
 * @param {boolean} up           offset upward (into the hull) rather than down
 * @returns {{outline, length, width}}
 */
export function timberFromCurve(curve, thickness, up = true) {
  if (curve.length < 2 || thickness <= 0) return null;
  const ns = normals(curve);
  // Point the offset consistently: for a keel, into the hull is upward.
  const sign = (ns[Math.floor(ns.length / 2)].y >= 0) === up ? 1 : -1;
  const far = curve.map((p, i) => ({
    x: p.x + sign * ns[i].x * thickness,
    y: p.y + sign * ns[i].y * thickness,
  }));
  const outline = [...curve, ...far.slice().reverse()];
  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  return {
    outline,
    length: Math.max(...xs) - Math.min(...xs),
    width: Math.max(...ys) - Math.min(...ys),
  };
}

/**
 * A timber bounded by TWO drawn lines, rather than by one line and a number.
 *
 * An external keel is a piece of wood on the outside of the bottom: its top
 * face lies on the hull, so that edge is already traced as the bottom's rocker,
 * and its bottom face is a separate curve, lower. Between them is the timber.
 *
 * Which is strictly better than offsetting one curve by a thickness, because a
 * real keel is not a constant thickness — it is deep amidships and runs out at
 * the ends, and that taper is drawn on the plan. Take the shape from the two
 * lines and you get the taper for nothing; assume a thickness and you throw it
 * away.
 *
 * @param {Array<{x,y}>} outer  the drawn outside of the timber
 * @param {Array<{x,y}>} inner  the hull line it lands on
 */
export function timberBetween(outer, inner) {
  if (outer.length < 2 || inner.length < 2) return null;
  // Only where they overlap: the keel runs out before the hull's ends do.
  const lo = Math.max(Math.min(...outer.map((p) => p.x)), Math.min(...inner.map((p) => p.x)));
  const hi = Math.min(Math.max(...outer.map((p) => p.x)), Math.max(...inner.map((p) => p.x)));
  if (!(hi > lo)) return null;

  const at = (pts, x) => {
    const s = pts.slice().sort((a, b) => a.x - b.x);
    for (let i = 0; i + 1 < s.length; i++) {
      if (x >= s[i].x && x <= s[i + 1].x) {
        const t = s[i + 1].x - s[i].x < 1e-9 ? 0 : (x - s[i].x) / (s[i + 1].x - s[i].x);
        return s[i].y + t * (s[i + 1].y - s[i].y);
      }
    }
    return x < s[0].x ? s[0].y : s[s.length - 1].y;
  };

  const n = 120;
  const xs = Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
  const top = xs.map((x) => ({ x, y: at(inner, x) }));
  const bot = xs.map((x) => ({ x, y: at(outer, x) }));
  const outline = [...bot, ...top.slice().reverse()];
  const ys = outline.map((p) => p.y);
  return {
    outline,
    length: hi - lo,
    width: Math.max(...ys) - Math.min(...ys),
    // How deep the timber is at its deepest — the number you buy stock by.
    deepest: Math.max(...xs.map((x, i) => Math.abs(top[i].y - bot[i].y))),
  };
}

/**
 * Split a long timber at stations so each piece fits the stock, and mark where
 * every station falls so the pieces can be registered end to end.
 */
export function splitTimber(curve, thickness, up, stations, maxLength) {
  const pieces = [];
  // The curve between two stations, cut EXACTLY at them. Keeping only the
  // samples that happen to fall inside left each piece stopping at the last
  // sample before the station - two pieces meant to butt at a station came out
  // an inch apart, and the cut sheet showed nothing wrong.
  const within = (a, b) => {
    const at = (x) => {
      for (let i = 0; i + 1 < curve.length; i++) {
        const p = curve[i], q = curve[i + 1];
        if ((x >= p.x && x <= q.x) || (x >= q.x && x <= p.x)) {
          const t = Math.abs(q.x - p.x) < 1e-12 ? 0 : (x - p.x) / (q.x - p.x);
          return { x, y: p.y + t * (q.y - p.y) };
        }
      }
      return null;
    };
    const inside = curve.filter((p) => p.x > a + 1e-6 && p.x < b - 1e-6);
    const lo = at(a), hi = at(b);
    const pts = [...(lo ? [lo] : []), ...inside, ...(hi ? [hi] : [])];
    return pts.sort((p, q) => p.x - q.x);
  };

  const emit = (seg, fromName, toName) => {
    const timber = seg.length >= 2 ? timberFromCurve(seg, thickness, up) : null;
    if (!timber) return;
    const minX = Math.min(...timber.outline.map((q) => q.x));
    const minY = Math.min(...timber.outline.map((q) => q.y));
    const lo = Math.min(...seg.map((q) => q.x)), hi = Math.max(...seg.map((q) => q.x));
    pieces.push({
      fromStation: fromName, toStation: toName,
      // Where the piece's (0, 0) sits on the boat, in the profile plane - the
      // outline is drawn on its own origin for cutting, and this puts it back.
      at: { x: minX, z: minY },
      outline: timber.outline.map((q) => ({ u: q.x - minX, v: q.y - minY })),
      length: timber.length,
      width: timber.width,
      // Mark whatever stations this piece actually crosses, so it can be lined
      // up against the moulds however it was cut.
      // Named the same way the mould and the panels are, so the three read as
      // one instruction. And kept WITHIN the timber: a tick overhanging the cut
      // line is a tick the saw removes.
      marks: stations.filter((st) => st.x >= lo - 1e-6 && st.x <= hi + 1e-6).map((st) => {
        const at = seg.reduce((best, q) =>
          Math.abs(q.x - st.x) < Math.abs(best.x - st.x) ? q : best, seg[0]);
        return {
          a: { u: at.x - minX, v: at.y - minY },
          b: { u: at.x - minX, v: at.y - minY + thickness },
          label: stationLabel(st.name),
        };
      }),
    });
  };

  const spanLo = Math.min(...curve.map((q) => q.x));
  const spanHi = Math.max(...curve.map((q) => q.x));

  // Stations are for SPLITTING a long timber, not for deciding whether it
  // exists. A stem that lives inside a single bay is still a stem.
  const cuts = stations.filter((st) => st.x > spanLo + 1e-6 && st.x < spanHi - 1e-6);
  if (spanHi - spanLo <= maxLength || !cuts.length) {
    const ends = stations.filter((st) => st.x >= spanLo - 1e-6 && st.x <= spanHi + 1e-6);
    emit(curve, ends[0]?.name ?? 'start', ends[ends.length - 1]?.name ?? 'end');
    return pieces;
  }

  let start = 0;
  while (start < stations.length - 1) {
    let end = stations.length - 1;
    for (let i = start + 1; i < stations.length; i++) {
      if (stations[i].x - stations[start].x > maxLength) { end = i - 1; break; }
    }
    if (end <= start) end = start + 1;
    emit(within(stations[start].x, stations[end].x), stations[start].name, stations[end].name);
    if (end >= stations.length - 1) break;
    start = end;
  }
  return pieces;
}

/**
 * Every centreline timber the project can produce.
 * @returns {Array<{key, name, pieces, note}>}
 */
export function backboneParts(project, opts = {}) {
  const { scale = 1, thickness = 0.75, maxLength = 94 } = opts;
  const view = project.views.find((v) => v.type === 'profile');
  if (!view || !view.calibration.ready) return [];
  const stations = project.stations.map((s) => ({ name: s.name, x: s.x * scale }));
  if (stations.length < 2) return [];

  const real = (curve) => catmullRom(curve.points, 20).map((p) => {
    const [x, z] = view.calibration.toReal(p);
    return { x: x * scale, y: z * scale };
  });

  const curves = project.curvesFor(view.id).filter((c) => c.points.length >= 2);
  const out = [];

  // A timber whose OUTSIDE is drawn: the shape comes from the two lines, so the
  // taper is whatever the plan says rather than whatever thickness was typed.
  // The hull line it lands on is the boat's own centreline profile — already
  // traced, because it is the bottom of the hull.
  const hull = curves.find((c) => !c.structure && /keel|rabbet|hog/i.test(c.name));
  for (const c of curves.filter((q) => q.structure)) {
    if (!hull) continue;
    const t = timberBetween(real(c), real(hull));
    if (!t) continue;
    const pieces = splitOutline(t, stations, maxLength);
    if (pieces.length) {
      out.push({ key: `structure-${slug(c.name)}`, name: c.name, pieces,
                 note: `outside drawn, ${t.deepest.toFixed(2)}" at its deepest — `
                     + `a timber ON the hull, not part of it` });
    }
  }

  if (thickness <= 0) return out;
  for (const spec of BACKBONE) {
    const curve = curves.find((c) => !c.structure && spec.test.test(c.name));
    if (!curve) continue;
    // Already covered if someone drew this timber's outside.
    if (out.some((o) => o.key.startsWith('structure-'))
        && spec.key === 'keel' && curve === hull) continue;
    const pieces = splitTimber(real(curve), thickness * scale, spec.up, stations, maxLength);
    if (pieces.length) out.push({ key: spec.key, name: curve.name, pieces, note: spec.note });
  }
  return out;
}


/** Cut a drawn timber into stock-length pieces, marking the stations it crosses. */
function splitOutline(t, stations, maxLength) {
  const xs = t.outline.map((p) => p.x);
  const lo = Math.min(...xs), hi = Math.max(...xs);
  const minY = Math.min(...t.outline.map((p) => p.y));
  const cuts = [lo];
  for (const st of stations) {
    if (st.x > cuts[cuts.length - 1] + 1e-6 && st.x < hi - 1e-6
        && st.x - cuts[cuts.length - 1] > maxLength * 0.5
        && hi - cuts[cuts.length - 1] > maxLength) cuts.push(st.x);
  }
  cuts.push(hi);

  const pieces = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1];
    // Clipped at the stations, not sampled up to them - see splitTimber.
    const within = clipSlab(t.outline, a, b);
    if (within.length < 3) continue;
    const ys = within.map((p) => p.y);
    const inside = stations.filter((st) => st.x >= a - 1e-6 && st.x <= b + 1e-6);
    pieces.push({
      outline: within.map((p) => ({ u: p.x - a, v: p.y - minY })),
      at: { x: a, z: minY },
      length: b - a,
      width: Math.max(...ys) - Math.min(...ys),
      fromStation: inside[0]?.name ?? '', toStation: inside[inside.length - 1]?.name ?? '',
      marks: inside.map((st) => {
        const at = within.reduce((best, q) =>
          (Math.abs(q.x - st.x) < Math.abs(best.x - st.x) ? q : best), within[0]);
        const col = within.filter((q) => Math.abs(q.x - at.x) < 1e-6).map((q) => q.y);
        return {
          a: { u: at.x - a, v: Math.min(...col) - minY },
          b: { u: at.x - a, v: Math.max(...col) - minY },
          label: stationLabel(st.name),
        };
      }),
    });
  }
  return pieces;
}

/** A closed polygon clipped to the slab a <= x <= b (Sutherland-Hodgman, twice). */
export function clipSlab(poly, a, b) {
  const clip = (pts, keep, cross) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const pin = keep(p), qin = keep(q);
      if (pin) out.push(p);
      if (pin !== qin) out.push(cross(p, q));
    }
    return out;
  };
  const at = (x) => (p, q) => {
    const t = (x - p.x) / (q.x - p.x);
    return { x, y: p.y + t * (q.y - p.y) };
  };
  return clip(clip(poly, (p) => p.x >= a - 1e-9, at(a)), (p) => p.x <= b + 1e-9, at(b));
}

/**
 * The head of the stem: the end that, built upside down, comes down nearest
 * the strongback and has nothing under it but a post. Worked from the same
 * timber the stem is cut as (timberFromCurve on the same curve), so the post
 * the setup table specifies lands on the stem that is actually cut.
 *
 * @returns {null | {outer:{x,z}, inner:{x,z}, tangent:{x,z}, rakeDeg, siding}}
 *   outer   the head corner on the traced stem face
 *   inner   the head corner on the far side of the timber
 *   tangent unit vector down the stem from the head
 *   rakeDeg the stem's lean from upright at the head
 */
export function stemHead(project, opts = {}) {
  const { scale = 1, thickness = 0.75 } = opts;
  const view = project.views.find((v) => v.type === 'profile');
  if (!view || !view.calibration.ready) return null;
  const curve = project.curvesFor(view.id).find((c) => !c.structure && c.points.length >= 2
    && BACKBONE.find((b) => b.key === 'stem').test.test(c.name));
  if (!curve) return null;
  const pts = catmullRom(curve.points, 20).map((p) => {
    const [x, z] = view.calibration.toReal(p);
    return { x: x * scale, y: z * scale };
  });
  const n = pts.length;
  const headFirst = pts[0].y >= pts[n - 1].y;
  const t = thickness * scale;
  const timber = t > 0 ? timberFromCurve(pts, t, false) : null;
  const outer = headFirst ? pts[0] : pts[n - 1];
  const inner = timber ? (headFirst ? timber.outline[2 * n - 1] : timber.outline[n]) : outer;
  // Down the stem from the head, over a short run so one wobble in the trace
  // does not set the angle.
  const k = Math.min(n - 1, 10);
  const next = headFirst ? pts[k] : pts[n - 1 - k];
  const dx = next.x - outer.x, dz = next.y - outer.y;
  const len = Math.hypot(dx, dz) || 1;
  return {
    outer: { x: outer.x, z: outer.y },
    inner: { x: inner.x, z: inner.y },
    tangent: { x: dx / len, z: dz / len },
    rakeDeg: (Math.atan2(Math.abs(dx), Math.abs(dz)) * 180) / Math.PI,
    // The same siding the Build tab gives every centreline timber.
    siding: Math.max(0.15, thickness * scale * 1.5),
  };
}
