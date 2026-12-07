// Plank landings, and unrolling each strake into a flat panel.
//
// The hull is split at the chine into a bottom region and a side region. Each
// region is divided by GIRTH - arc length measured around the section - rather
// than by height or breadth, because that is what makes planks come out an even
// width along their length, and it is how a builder lays out landings by hand.
//
// One strake per region gives the plywood-chine case: one bottom panel and one
// side panel per side. More strakes per region gives lapstrake. Same code.
//
// Unrolling is the standard triangulation method: the strip between two landing
// curves is cut into triangles, and the triangles are laid down one after
// another in the plane, each keeping its exact edge lengths. It is only exact
// for a truly developable surface, but it is what plank development has always
// been, and the error is reported so you can see it.

import { buildSections } from './sections.js';
import { nestPartsShape, usableStock } from './nesting.js';
import { SCARF_RATIO } from './stock.js';

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const dist2 = (a, b) => Math.hypot(a.u - b.u, a.v - b.v);
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Split a section at EVERY landing into the regions that get planked separately.
 *
 * A landing is a line the plan draws because a plank edge is there — a chine, a
 * lap, a land. So on a multi-chine hull the plan has already told you where the
 * planks go, and the regions between landings ARE the strakes. Dividing those
 * by girth instead would be inventing landings the designer did not draw: real
 * plank widths are deliberately uneven, with a wide garboard and sheerstrake
 * and narrow planks round the turn of the bilge.
 *
 * Girth division still earns its place INSIDE a region — a round-bilge hull
 * where nothing marks the landings, or a plywood side you choose to make in two
 * pieces. Landings say where you must split; the strake count says where you
 * may split further.
 */
export function sectionRegions(points) {
  // Landings at the very ends bound the hull rather than divide it: the sheer
  // and the rabbet are plank edges too, but there is nothing beyond them.
  const cuts = points.map((p, i) => (p.knuckle ? i : -1))
    .filter((i) => i > 0 && i < points.length - 1);
  if (!cuts.length) return [{ name: 'hull', points }];

  const bounds = [0, ...cuts, points.length - 1];
  const regions = bounds.slice(0, -1).map((lo, i) => ({
    points: points.slice(lo, bounds[i + 1] + 1),
    from: points[lo].label,
    to: points[bounds[i + 1]].label,
  }));

  // One landing is the plywood-chine case the app started with, and "bottom"
  // and "side" are what a builder calls those.
  //
  // Beyond that, number them and you get "strake 1", which is no help at all
  // when you are holding a panel and want to know whether it is the bottom.
  // The plan already named these lines, so each plank takes the name of the
  // line it reaches UP to — the plank bounded by the line called "Bottom" is
  // the bottom, which is exactly what that line means.
  const names = regions.length === 2
    ? ['bottom', 'side']
    : regions.map((r, i) => slug(r.to) || `strake ${i + 1}`);
  return regions.map((r, i) => ({ ...r, name: names[i] }));
}

/**
 * n+1 points spaced equally by arc length along a polyline - the plank landings
 * for n strakes, including both edges of the region.
 */
export function girthDivide(points, n) {
  if (n < 1 || points.length < 2) return [points[0], points[points.length - 1]];
  // (total girth of the region is exposed via girthOf below)
  const seg = [];
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const d = Math.hypot(points[i + 1].y - points[i].y, points[i + 1].z - points[i].z);
    seg.push(d);
    total += d;
  }
  if (total < 1e-9) return Array.from({ length: n + 1 }, () => ({ ...points[0] }));

  const out = [{ ...points[0] }];
  for (let k = 1; k < n; k++) {
    let target = (total * k) / n;
    let i = 0;
    while (i < seg.length && target > seg[i]) { target -= seg[i]; i++; }
    if (i >= seg.length) { out.push({ ...points[points.length - 1] }); continue; }
    const t = seg[i] < 1e-12 ? 0 : target / seg[i];
    const a = points[i], b = points[i + 1];
    out.push({
      y: a.y + t * (b.y - a.y), z: a.z + t * (b.z - a.z),
      // A landing carries its own fore-and-aft position when the section has
      // one. An ordinary station is a vertical plane so every point on it sits
      // at the same x - but the transom and the stem are RAKED, and there the
      // keel and the sheer are feet apart along the boat.
      ...(a.x != null && b.x != null ? { x: a.x + t * (b.x - a.x) } : {}),
      label: `landing ${k}`,
    });
  }
  out.push({ ...points[points.length - 1] });
  return out;
}

/** Arc length along a section polyline, measured in the (y, z) plane. */
export function girthOf(points) {
  let total = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    total += Math.hypot(points[i + 1].y - points[i].y, points[i + 1].z - points[i].z);
  }
  return total;
}

/**
 * Walk `dist` further along a section polyline from a point already on it.
 *
 * Positive is outward and upward - the direction the section runs. The lap is
 * measured ON THE HULL, not across the flat panel, so it has to be stepped out
 * along the section like this: taking it as a straight offset would come up
 * short by however much the hull turns under the land.
 */
export function alongSection(points, at, dist) {
  if (!points.length) return { ...at };
  // Where `at` sits on the polyline: the nearest segment, and how far along it.
  let seg = 0, t = 0, best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const dy = b.y - a.y, dz = b.z - a.z;
    const l2 = dy * dy + dz * dz;
    const u = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1,
      ((at.y - a.y) * dy + (at.z - a.z) * dz) / l2));
    const d = Math.hypot(at.y - (a.y + dy * u), at.z - (a.z + dz * u));
    if (d < best) { best = d; seg = i; t = u; }
  }

  const step = (a, b) => Math.hypot(b.y - a.y, b.z - a.z);
  if (dist < 0) {
    // Inward: walk the reversed polyline, which is the same problem mirrored.
    const back = points.slice().reverse();
    return alongSection(back, at, -dist);
  }
  let i = seg, u = t, left = dist;
  while (left > 0 && i + 1 < points.length) {
    const rest = step(points[i], points[i + 1]) * (1 - u);
    if (left <= rest || i + 2 >= points.length) {
      const len = step(points[i], points[i + 1]) || 1;
      u = Math.min(1, u + left / len);
      left = 0;
      break;
    }
    left -= rest;
    i += 1;
    u = 0;
  }
  const a = points[i], b = points[Math.min(i + 1, points.length - 1)];
  return {
    ...at,
    y: a.y + (b.y - a.y) * u,
    z: a.z + (b.z - a.z) * u,
    ...(a.x != null && b.x != null ? { x: a.x + (b.x - a.x) * u } : {}),
  };
}

/**
 * The bevel to plane on each land, station by station.
 *
 * Where two planks meet, the upper one has to be bevelled so its inner face
 * lies flat on the outer face of the one below. The angle needed is exactly how
 * far the hull surface TURNS at that landing — and on a multi-chine hull that
 * turn is drawn on the plan, as the corner in the section. So the bevel is not
 * something to be measured off a half-built boat; it falls out of the tracing.
 *
 * Measured in the station plane, which is deliberate: it is the angle you read
 * with a bevel gauge held flat against the mould, which is how it gets used.
 * Where a land sweeps up steeply near the stem it runs at an angle to that
 * plane and the true dihedral is slightly smaller, so the figure is generous
 * there - the direction you want to err when planing a land.
 *
 * @returns {Array<{land, at: Array<{station, deg}>, min, max}>}
 */
export function landBevels(preparedSections) {
  const usable = preparedSections.filter((s) => s.points.length >= 3);
  const byLand = new Map();

  for (const s of usable) {
    s.points.forEach((p, i) => {
      if (!p.knuckle || i === 0 || i === s.points.length - 1) return;
      const a = s.points[i - 1], b = s.points[i + 1];
      const inA = Math.atan2(p.z - a.z, p.y - a.y);
      const outB = Math.atan2(b.z - p.z, b.y - p.y);
      // The turn between the two facets, brought into (-180, 180].
      let turn = (outB - inA) * 180 / Math.PI;
      while (turn > 180) turn -= 360;
      while (turn <= -180) turn += 360;
      const deg = Math.abs(turn);
      if (!byLand.has(p.label)) byLand.set(p.label, []);
      byLand.get(p.label).push({ station: s.station, deg });
    });
  }

  return [...byLand].map(([land, at]) => ({
    land,
    at,
    min: Math.min(...at.map((q) => q.deg)),
    max: Math.max(...at.map((q) => q.deg)),
  }));
}

/**
 * Landing curves for every strake edge, as 3D curves along the hull.
 * @returns {{strakes: Array<{name, region, edges:[Array,Array]}>, stations, warnings}}
 */
export function buildStrakes(preparedSections, opts = {}) {
  const { bottomStrakes = 1, sideStrakes = 1, lap = 0, lapEdge = 'upper' } = opts;
  const warnings = [];

  // Only stations whose section has a chine can be split the same way; mixing
  // 2-region and 1-region stations would pair up landings that are not the
  // same line on the hull.
  const usable = preparedSections.filter((s) => s.points.length >= 2);
  if (usable.length < 2) {
    warnings.push('Plank development needs at least two usable stations.');
    return { strakes: [], stations: [], real: [], warnings };
  }
  const regionCounts = new Set(usable.map((s) => sectionRegions(s.points).length));
  if (regionCounts.size > 1) {
    warnings.push('Some stations have a chine and some do not, so the hull cannot be divided '
      + 'consistently. Trace the chine at every station.');
    return { strakes: [], stations: [], real: [], warnings };
  }

  const perStation = usable.map((s) => {
    const regions = sectionRegions(s.points);
    return regions.map((r) => {
      const n = r.name === 'side' ? sideStrakes : bottomStrakes;
      return { name: r.name, from: r.from, to: r.to,
               landings: girthDivide(r.points, n), strakeGirth: girthOf(r.points) / n };
    });
  });

  const nRegions = perStation[0].length;
  if (nRegions === 1 && perStation[0][0].name === 'hull') {
    // Silently planking a chined hull as one continuous region produces panels
    // that cannot be made, so say what is missing rather than what happened.
    warnings.push('No chine was found, so the hull is being planked as one region. '
      + 'If this boat has a chine, trace it in BOTH views under the same name — the name '
      + 'is what pairs the two, and a mismatch drops the curve without changing anything else.');
  }
  const strakes = [];
  for (let r = 0; r < nRegions; r++) {
    const count = perStation[0][r].landings.length - 1;
    for (let k = 0; k < count; k++) {
      const edges = [[], []];
      // The landings themselves, before any lap is added: where the plank
      // actually lies against the moulds. The outfit is checked against these.
      const landings = [[], []];
      const rungs = [];
      // Which edge of this plank runs UNDER its neighbour, and so has to carry
      // the lap. Depends on what the traced line means, which depends on the
      // plan — so it is stated, not guessed. The outermost edges get nothing:
      // there is no plank beyond the sheer or below the rabbet to lap with.
      const lapsUp = lap > 0 && lapEdge === 'upper' && !(r === nRegions - 1 && k === count - 1);
      const lapsDown = lap > 0 && lapEdge === 'lower' && !(r === 0 && k === 0);

      usable.forEach((s, i) => {
        const L = perStation[i][r].landings;
        const lo = lapsDown ? alongSection(s.points, L[k], -lap) : L[k];
        const hi = lapsUp ? alongSection(s.points, L[k + 1], lap) : L[k + 1];
        edges[0].push({ x: lo.x ?? s.x, y: lo.y, z: lo.z });
        edges[1].push({ x: hi.x ?? s.x, y: hi.y, z: hi.z });
        landings[0].push({ x: L[k].x ?? s.x, y: L[k].y, z: L[k].z });
        landings[1].push({ x: L[k + 1].x ?? s.x, y: L[k + 1].y, z: L[k + 1].z });
        // A plank has to reach from landing to landing OVER the hull, so what it
        // must span is the girth. The development lays out the straight chord.
        // Where the section curves between two landings those differ, and the
        // panel would come out narrow — so record both and let the caller say so.
        rungs.push({
          girth: perStation[i][r].strakeGirth,
          chord: Math.hypot(L[k + 1].y - L[k].y, L[k + 1].z - L[k].z),
        });
      });
      const region = perStation[0][r].name;
      strakes.push({
        name: count === 1 ? region : `${region}-${k + 1}`,
        region, index: k, edges, landings, rungs,
        tip: stemTip(usable[usable.length - 1], edges[0].at(-1), edges[1].at(-1)),
        // A double-ender's planks end on the sternpost the same way.
        tail: stemTip(usable[0], edges[0][0], edges[1][0], 'aft'),
        from: perStation[0][r].from, to: perStation[0][r].to,
      });
    }
  }
  // Which rungs are stations the builder will see - a mould, a mark on the
  // panel, a place a butt may land - and which are only there to fair the
  // planks between them (see plankedSections).
  return { strakes, stations: usable.map((s) => s.station),
           real: usable.map((s) => !s.between), warnings };
}

/**
 * The stem between a plank's two forward landings.
 *
 * The plank ends on the stem, and the stem is curved - round the forefoot it
 * can be nearly a quarter circle. Running the plank's end straight from one
 * landing to the next cuts across that curve and leaves a gap against the
 * rabbet, over an inch and a half on a 13' boat. So the end follows the stem:
 * these are the stem section's own points between the two landings, lowest
 * first, and the panel is developed out to them.
 */
function stemTip(section, lo, hi, end = 'forward') {
  if (!section || section.end !== end || (end === 'aft' && !section.post)) return [];
  const P = section.points.map((p) => ({ x: p.x ?? section.x, y: p.y, z: p.z }));
  // Where each landing lies along the section, as segment index + fraction.
  // Along the section, not by height: offset for plank thickness, a stem
  // section is not always monotone in height at the forefoot.
  const locate = (q) => {
    let best = Infinity, at = 0;
    for (let i = 0; i + 1 < P.length; i++) {
      const a = P[i], b = P[i + 1];
      const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
      const l2 = d.x * d.x + d.y * d.y + d.z * d.z;
      const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1,
        ((q.x - a.x) * d.x + (q.y - a.y) * d.y + (q.z - a.z) * d.z) / l2));
      const e = Math.hypot(a.x + d.x * t - q.x, a.y + d.y * t - q.y, a.z + d.z * t - q.z);
      if (e < best - 1e-9) { best = e; at = i + t; }
    }
    return at;
  };
  const s0 = locate(lo), s1 = locate(hi);
  const [a, b] = s0 <= s1 ? [s0, s1] : [s1, s0];
  const between = [];
  for (let i = Math.ceil(a); i <= Math.floor(b); i++) {
    if (i - a > 1e-3 && b - i > 1e-3) between.push(P[i]);
  }
  return s0 <= s1 ? between : between.reverse();
}

/**
 * The real stations either side of rung i: [i, i] for a station itself,
 * otherwise the nearest one aft and the nearest one forward.
 */
export function realAround(real, i) {
  if (!real || real[i]) return [i, i];
  let a = i, b = i;
  while (a > 0 && !real[a]) a--;
  while (b < real.length - 1 && !real[b]) b++;
  return [a, b];
}

/** A rung named the way a builder would: "3", or "3–4" between stations. */
export function rungName(planking, i) {
  const names = planking.stations;
  const [a, b] = realAround(planking.real, i);
  return a === b ? names[i] : `${names[a]}–${names[b]}`;
}

/** The two intersections of two circles, or null if they do not meet. */
function circleIntersect(p0, r0, p1, r1) {
  const dx = p1.u - p0.u, dy = p1.v - p0.v;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9 || d > r0 + r1 + 1e-9 || d < Math.abs(r0 - r1) - 1e-9) return null;
  const a = (r0 * r0 - r1 * r1 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r0 * r0 - a * a));
  const mu = p0.u + (a * dx) / d, mv = p0.v + (a * dy) / d;
  return [
    { u: mu + (h * dy) / d, v: mv - (h * dx) / d },
    { u: mu - (h * dy) / d, v: mv + (h * dx) / d },
  ];
}

/**
 * Unroll the strip between two 3D edge curves into a flat panel.
 *
 * Triangles are laid down in sequence, each placed by the lengths of its own
 * sides, so every edge length in the plane equals the edge length on the hull.
 * That is the property that matters: cut to this and the panel's edges are the
 * right length when they are bent back onto the boat.
 *
 * @returns {{outline, edgeA, edgeB, stations, length, width, distortion}}
 *   distortion — the worst disagreement between a diagonal on the hull and the
 *   same diagonal in the plane. Small means the strip was nearly developable.
 */
/**
 * A bay (a0, b0 one rung; a1, b1 the next) laid flat across the diagonal a0-b1,
 * both triangles keeping their lengths: how far the other diagonal, b0-a1,
 * comes out from its length on the hull. Zero for a flat bay.
 */
function crossDiagonal(a0, b0, a1, b1) {
  const L = dist3(a0, b1);
  if (L < 1e-9) return 0;
  const put = (d0, d1, side) => {
    const x = (d0 * d0 - d1 * d1 + L * L) / (2 * L);
    return { u: x, v: side * Math.sqrt(Math.max(0, d0 * d0 - x * x)) };
  };
  const pb = put(dist3(a0, b0), dist3(b1, b0), 1);
  const pa = put(dist3(a0, a1), dist3(b1, a1), -1);
  return Math.abs(dist2(pb, pa) - dist3(b0, a1));
}

export function developStrip(edgeA, edgeB, tip = [], tail = []) {
  const n = Math.min(edgeA.length, edgeB.length);
  if (n < 2) return null;

  const A = [{ u: 0, v: 0 }];
  const B = [{ u: 0, v: dist3(edgeA[0], edgeB[0]) }];
  if (B[0].v < 1e-12) return null;                 // the two edges start together

  // Which way the plank runs in the plane. Both circle intersections are, by
  // construction, the same distance from the circle centres, so "nearest the
  // last point" cannot tell them apart — the direction of travel can. Start it
  // square to the first rung, then follow the panel as it is laid down.
  let fwd = { u: 1, v: 0 };
  let distortion = 0, worstBay = -1;
  const perBay = [];
  const notes = [];

  for (let i = 1; i < n; i++) {
    // Against a sternpost the first bay is laid the other way across - upper
    // corner first, from the end rung - so the fan round the post can hinge on
    // the first rung's upper corner, as the stem's hinges on the last.
    if (i === 1 && tail.length) {
      const b = solve(B[0], dist3(edgeB[0], edgeB[1]), A[0], dist3(edgeA[0], edgeB[1]), B[0], fwd);
      const a = b && solve(A[0], dist3(edgeA[0], edgeA[1]), b, dist3(edgeB[1], edgeA[1]), A[0], fwd);
      if (!a || !b) { notes.push('could not lay down station 1'); break; }
      A.push(a); B.push(b);
      const step = { u: a.u - A[0].u, v: a.v - A[0].v };
      const len = Math.hypot(step.u, step.v);
      if (len > 1e-9) fwd = { u: step.u / len, v: step.v / len };
      const err = Math.max(Math.abs(dist2(B[0], a) - dist3(edgeB[0], edgeA[1])),
                           crossDiagonal(edgeA[0], edgeB[0], edgeA[1], edgeB[1]));
      perBay.push(err);
      if (err > distortion) { distortion = err; worstBay = i; }
      continue;
    }
    const a = solve(A[i - 1], dist3(edgeA[i - 1], edgeA[i]),
                    B[i - 1], dist3(edgeB[i - 1], edgeA[i]), A[i - 1], fwd);
    if (!a) { notes.push(`could not lay down station ${i}`); break; }
    A.push(a);

    const step = { u: a.u - A[i - 1].u, v: a.v - A[i - 1].v };
    const len = Math.hypot(step.u, step.v);
    if (len > 1e-9) fwd = { u: step.u / len, v: step.v / len };

    const b = solve(a, dist3(edgeA[i], edgeB[i]),
                    B[i - 1], dist3(edgeB[i - 1], edgeB[i]), B[i - 1], fwd);
    if (!b) { notes.push(`could not lay down station ${i}`); break; }
    B.push(b);

    // This diagonal placed nothing, so how closely it comes out is an honest
    // measure of how developable the strip really is. And the bay laid the
    // other way across, the other diagonal: which one a bay happens to be laid
    // along must not decide how twisted it reads (the bay at a sternpost read
    // half as much again as its mirror at the stem).
    const err = Math.max(Math.abs(dist2(A[i - 1], B[i]) - dist3(edgeA[i - 1], edgeB[i])),
                         crossDiagonal(edgeA[i - 1], edgeB[i - 1], edgeA[i], edgeB[i]));
    perBay.push(err);
    if (err > distortion) { distortion = err; worstBay = i; }
  }

  const m = Math.min(A.length, B.length);

  // The end against the stem, when it follows the stem's curve: a fan of
  // triangles from the last-but-one rung's upper corner, out round the tip
  // to the last upper corner, which is placed again from the fan. Every tip
  // edge and every spoke keeps its length on the hull, exactly as the strip
  // does. (A[m-1], B[m-2]) is the hinge the fan starts from.
  let tipFlat = [];
  if (tip.length && m === n && m >= 2) {
    const hub = B[m - 2], hub3 = edgeB[m - 2];
    let prev = A[m - 1], prev3 = edgeA[m - 1], away = A[m - 2];
    const placed = [];
    for (const q3 of [...tip, edgeB[m - 1]]) {
      const hits = circleIntersect(hub, dist3(hub3, q3), prev, dist3(prev3, q3));
      if (!hits) { placed.length = 0; break; }
      // Across the hinge from the triangle before it, so the fan never folds
      // back over itself.
      const side = (p) => Math.sign((prev.u - hub.u) * (p.v - hub.v) - (prev.v - hub.v) * (p.u - hub.u));
      const q = side(hits[0]) !== side(away) ? hits[0] : hits[1];
      placed.push(q);
      away = prev; prev = q; prev3 = q3;
    }
    if (placed.length) {
      tipFlat = placed.slice(0, -1);
      B[m - 1] = placed[placed.length - 1];
    } else {
      notes.push('could not lay the plank end round the stem; it is cut straight');
    }
  }

  // The same round the sternpost: a fan from the first rung's upper corner,
  // round the tail, to the end rung's upper corner, placed again from the fan.
  let tailFlat = [];
  if (tail.length && m >= 2) {
    const hub = B[1], hub3 = edgeB[1];
    let prev = A[0], prev3 = edgeA[0], away = A[1];
    const placed = [];
    for (const q3 of [...tail, edgeB[0]]) {
      const hits = circleIntersect(hub, dist3(hub3, q3), prev, dist3(prev3, q3));
      if (!hits) { placed.length = 0; break; }
      const side = (p) => Math.sign((prev.u - hub.u) * (p.v - hub.v) - (prev.v - hub.v) * (p.u - hub.u));
      const q = side(hits[0]) !== side(away) ? hits[0] : hits[1];
      placed.push(q);
      away = prev; prev = q; prev3 = q3;
    }
    if (placed.length) {
      tailFlat = placed.slice(0, -1);
      B[0] = placed[placed.length - 1];
    } else {
      notes.push('could not lay the plank end round the sternpost; it is cut straight');
    }
  }

  // Where the panel ENDED UP in the plane is an accident of how it was laid
  // down: the first triangle sets the angle, and one skewed bay - a raked
  // transom, where the sheer is nine inches aft of the chine - tips the whole
  // strip onto a diagonal. The shape is right either way, but everything
  // downstream reads a bounding box: the splitter thinks the panel is longer
  // than the stock and cuts it in two, and the nester wastes a sheet on the
  // slack. So it is turned to run along its own length before anyone measures
  // it, which is also how a plank is drawn.
  const laid = alignAlongLength(A.slice(0, m), B.slice(0, m), tipFlat, tailFlat);
  const outline = [...laid.A, ...laid.tip, ...laid.B.slice().reverse(), ...laid.tail.slice().reverse()];
  const us = outline.map((p) => p.u), vs = outline.map((p) => p.v);
  return {
    outline, edgeA: laid.A, edgeB: laid.B, tip: laid.tip, tail: laid.tail, count: m,
    length: Math.max(...us) - Math.min(...us),
    width: Math.max(...vs) - Math.min(...vs),
    distortion, worstBay, perBay, notes,
  };

  /** Of the two intersections, the one further along the direction of travel. */
  function solve(c0, r0, c1, r1, from, dir) {
    const hits = circleIntersect(c0, r0, c1, r1);
    if (!hits) return null;
    const score = (p) => (p.u - from.u) * dir.u + (p.v - from.v) * dir.v;
    return score(hits[0]) >= score(hits[1]) ? hits[0] : hits[1];
  }
}

/**
 * Turn a developed strip so it runs left to right along its own length.
 *
 * The strip's length is the line through the middle of it, from the first rung
 * to the last - not the diagonal of whatever box it happens to sit in. Rotating
 * is rigid, so every edge length is untouched and the panel is the same panel.
 */
function alignAlongLength(A, B, tip = [], tail = []) {
  const mid = (i) => ({ u: (A[i].u + B[i].u) / 2, v: (A[i].v + B[i].v) / 2 });
  const first = mid(0), last = mid(A.length - 1);
  const du = last.u - first.u, dv = last.v - first.v;
  const len = Math.hypot(du, dv);
  if (len < 1e-9) return { A, B, tip, tail };

  const c = du / len, sn = dv / len;                 // rotate by -atan2(dv, du)
  const turn = (p) => ({
    ...p,
    u: (p.u - first.u) * c + (p.v - first.v) * sn,
    v: -(p.u - first.u) * sn + (p.v - first.v) * c,
  });
  const out = { A: A.map(turn), B: B.map(turn), tip: tip.map(turn), tail: tail.map(turn) };
  // Keep the plank the right way up: edge A - the lower landing on the hull -
  // stays below edge B, so a panel reads the same way as the boat.
  if (out.A[0].v > out.B[0].v) {
    const flip = (p) => ({ ...p, v: -p.v });
    return { A: out.A.map(flip), B: out.B.map(flip), tip: out.tip.map(flip), tail: out.tail.map(flip) };
  }
  return out;
}

/** How long a scarfed plank join is, in building inches (8:1 on the plank); 0 when joins are butted. */
export function scarfLength(opts = {}) {
  if (!opts.scarfJoins) return 0;
  return SCARF_RATIO * (opts.plankThickness > 0 ? opts.plankThickness : 0.25) * (opts.scale || 1);
}

/**
 * Cut a developed panel at station boundaries so each piece fits the stock.
 * Splitting on a station puts the joint on a frame, where a butt block or scarf
 * belongs, instead of somewhere unsupported.
 */
export function splitPanel(panel, maxLength, stations, opts = {}) {
  const { avoid = new Set(), avoidFar = new Set(), real = null, stagger = false, scarf = 0 } = opts;
  const last = panel.count - 1;
  // A scarfed join is centred on its station, half the scarf on each piece:
  // a piece may carry a half-scarf at each end, so it fits in that much less.
  if (scarf > 0) maxLength = Math.max(maxLength * 0.5, maxLength - scarf);
  // A join can only land on a real station - that is where the frame is. The
  // rungs between stations only fair the plank.
  const ok = (i) => i === last || !real || real[i];
  // Stagger is counted in stations, not rungs.
  const ord = [];
  for (let i = 0, n = 0; i <= last; i++) { if (!real || real[i]) n++; ord.push(n); }

  const span = (from, to) => {
    const us = [...panel.edgeA.slice(from, to + 1), ...panel.edgeB.slice(from, to + 1),
                ...(to >= last ? panel.tip || [] : []), ...(from === 0 ? panel.tail || [] : [])]
      .map((q) => q.u);
    return Math.max(...us) - Math.min(...us);
  };

  // The furthest station this piece can reach and still fit the stock.
  const reach = (from) => {
    let end = -1;
    for (let i = from + 1; i <= last; i++) {
      if (span(from, i) > maxLength) break;
      if (ok(i)) end = i;
    }
    if (end >= 0) return end;
    // Not even one bay fits: one bay longer than the stock.
    for (let i = from + 1; i <= last; i++) if (ok(i)) return i;
    return last;
  };

  // Fewest pieces needed from here to the end. Staggering must not cost a
  // whole extra piece of plywood, so every candidate join is checked against
  // this before it is allowed.
  const memo = new Map();
  const need = (from) => {
    if (from >= last) return 0;
    if (memo.has(from)) return memo.get(from);
    memo.set(from, 1 + need(reach(from)));   // greedy is optimal for an interval cover
    return memo.get(from);
  };

  const pieces = [];
  let start = 0;
  while (start < last) {
    const far = reach(start);
    let end = far;
    if (far < last) {
      // Among the joins that keep the piece count, take the one furthest from a
      // join in the plank below. A butt in this plank landing on the same
      // station as the butt in its neighbour puts a continuous seam across the
      // hull — a hinge exactly where the shell should be stiffest. Boatbuilding
      // practice is to stagger them by two frames or more.
      const target = need(far);
      let best = far, bestScore = -1;
      for (let e = far; e > start + 1; e--) {
        if (!ok(e)) continue;
        // Any earlier and it costs a piece - unless staggering was asked for
        // at that price, in which case clearance wins outright.
        if (need(e) !== target && !stagger) break;
        // A join in the plank directly below counts in full; one two planks
        // down a station less, so a join there is the better of two evils
        // when every station in reach is taken.
        const clear = Math.min(Infinity,
          ...[...avoid].map((a) => Math.abs(ord[a] - ord[e])),
          ...[...avoidFar].map((a) => Math.abs(ord[a] - ord[e]) + 1));
        // Distance from the nearest neighbouring join first, then length: a
        // long piece is worth having, but not at the price of a lined-up seam.
        const score = Math.min(clear, 3) * 1000 + (e - start) - (need(e) !== target ? 500 : 0);
        if (score > bestScore) { bestScore = score; best = e; }
      }
      end = best;
    }

    const A = panel.edgeA.slice(start, end + 1);
    const B = panel.edgeB.slice(start, end + 1);
    // The piece that reaches the stem takes the curved end with it.
    const tip = end >= last ? (panel.tip || []) : [];
    // And the one that starts at the sternpost, the curved end there.
    const tail = start === 0 ? (panel.tail || []) : [];
    const outline = [...A, ...tip, ...B.slice().reverse(), ...tail.slice().reverse()];
    const us = outline.map((q) => q.u), vs = outline.map((q) => q.v);
    pieces.push({
      outline, edgeA: A, edgeB: B, tip, tail,
      fromStation: stations[start], toStation: stations[end],
      joinAt: end < last ? end : null,
      // Which rungs of the developed strip this piece is - the same indices as
      // the 3D landing curves it was unrolled from, so the piece can be put
      // back on the hull vertex for vertex.
      range: [start, end],
      length: Math.max(...us) - Math.min(...us),
      width: Math.max(...vs) - Math.min(...vs),
      stationMarks: A.map((q, i) => ({ a: q, b: B[i], station: stations[start + i] }))
        .filter((_, i) => !real || real[start + i]),
    });
    if (end >= last) break;
    start = end;                              // joints share a station
  }
  if (scarf > 0) addScarfs(pieces, panel, scarf);
  return pieces;
}

/** The point d further along an edge from point i, walking by dir (+1 or -1), and the points passed. */
function walkEdge(edge, i, dir, d) {
  const out = [];
  let left = d, k = i;
  while (left > 1e-9) {
    const n = k + dir;
    if (n < 0 || n >= edge.length) {
      // Off the end of the strip: carry on straight, along the last bit of edge.
      const a = edge[k - dir] || edge[k], b = edge[k];
      const l = Math.hypot(b.u - a.u, b.v - a.v) || 1;
      out.push({ u: b.u + ((b.u - a.u) / l) * left, v: b.v + ((b.v - a.v) / l) * left });
      break;
    }
    const a = edge[k], b = edge[n];
    const l = Math.hypot(b.u - a.u, b.v - a.v);
    if (l >= left) { const t = left / l; out.push({ u: a.u + (b.u - a.u) * t, v: a.v + (b.v - a.v) * t }); break; }
    out.push({ u: b.u, v: b.v });
    left -= l; k = n;
  }
  return out;
}

/**
 * Scarfed joins: each piece runs half the scarf past its station, so the two
 * glue faces overlap a whole scarf length centred on the frame. Only the cut
 * outline grows - on the hull the plank is one piece, as it is once glued.
 */
function addScarfs(pieces, panel, scarf) {
  const h = scarf / 2;
  for (const p of pieces) {
    const [r0, r1] = p.range;
    const fore = p.joinAt != null ? { a: walkEdge(panel.edgeA, r1, 1, h), b: walkEdge(panel.edgeB, r1, 1, h) } : null;
    const aft = r0 > 0 ? { a: walkEdge(panel.edgeA, r0, -1, h), b: walkEdge(panel.edgeB, r0, -1, h) } : null;
    if (!fore && !aft) continue;
    const A = [...(aft ? aft.a.slice().reverse() : []), ...p.edgeA, ...(fore ? fore.a : [])];
    const B = [...(aft ? aft.b.slice().reverse() : []), ...p.edgeB, ...(fore ? fore.b : [])];
    p.outline = [...A, ...p.tip, ...B.slice().reverse(), ...(p.tail || []).slice().reverse()];
    const us = p.outline.map((q) => q.u), vs = p.outline.map((q) => q.v);
    p.length = Math.max(...us) - Math.min(...us);
    p.width = Math.max(...vs) - Math.min(...vs);
    p.scarfs = { aft: !!aft, fore: !!fore, length: scarf };
  }
}

/**
 * Shelf-nest panels onto sheets of stock. Deliberately simple: panels are
 * placed by bounding box, left to right in rows. It will not beat a real
 * nesting package, but it is predictable and it never overlaps.
 */
export function nestPanels(pieces, opts = {}) {
  const { sheetLength = 96, sheetWidth = 48, margin = 1, gap = 0.5 } = opts;
  const usableL = sheetLength - margin * 2;
  const usableW = sheetWidth - margin * 2;
  const sheets = [];
  const oversize = [];

  // First-fit decreasing height: pack the widest parts first so short ones fill
  // in behind them. Placing in whatever order the parts arrived lets one tall
  // mold reserve a whole row and waste the rest of the sheet.
  const order = pieces.map((p, i) => ({ p, i }))
    .sort((a, b) => (b.p.width - a.p.width) || (b.p.length - a.p.length) || (a.i - b.i))
    .map((e) => e.p);

  let sheet = null, cursorU = margin, cursorV = margin, rowHeight = 0;
  const newSheet = () => {
    sheet = { placed: [] };
    sheets.push(sheet);
    cursorU = margin; cursorV = margin; rowHeight = 0;
  };

  for (const piece of order) {
    if (piece.length > usableL || piece.width > usableW) { oversize.push(piece); continue; }
    if (!sheet) newSheet();
    if (cursorU + piece.length > sheetLength - margin) {
      cursorU = margin; cursorV += rowHeight + gap; rowHeight = 0;
    }
    if (cursorV + piece.width > sheetWidth - margin) newSheet();

    const minU = Math.min(...piece.outline.map((p) => p.u));
    const minV = Math.min(...piece.outline.map((p) => p.v));
    sheet.placed.push({ piece, du: cursorU - minU, dv: cursorV - minV });
    cursorU += piece.length + gap;
    rowHeight = Math.max(rowHeight, piece.width);
  }
  return { sheets, oversize };
}

/** Everything above, wired together. */
export function buildPlanking(preparedSections, opts = {}) {
  const { bottomStrakes = 1, sideStrakes = 1, lap = 0, lapEdge = 'upper',
          sheetLength = 96, sheetWidth = 48 } = opts;
  const { strakes, stations, real, warnings } =
    buildStrakes(preparedSections, { bottomStrakes, sideStrakes, lap, lapEdge });
  const faired = real.some((r) => !r);
  // Only where there is a MOULD to hold a bevel gauge against. The transom and
  // the stem are derived sections, extrapolated past where the tracing stops,
  // and the angle they report is an artefact of that rather than a land you
  // would plane: at the stem the strakes run into the rabbet, not onto each
  // other, and the figure came out at 91 degrees.
  const bevels = landBevels(preparedSections.filter((s) => !s.end && !s.between));

  const panels = [];
  const recentJoins = [];
  let worstDistortion = 0, worstWhere = null;
  let worstCurvature = 0;
  for (const s of strakes) {
    for (const r of s.rungs || []) worstCurvature = Math.max(worstCurvature, r.girth - r.chord);
    const dev = developStrip(s.edges[0], s.edges[1], s.tip || [], s.tail || []);
    // If the end could not be laid round the stem, the panel is cut straight
    // there - and the model has to say so, not pretend it follows the stem.
    if (!dev?.tip?.length) s.tip = [];
    if (!dev?.tail?.length) s.tail = [];
    if (!dev) { warnings.push(`Could not develop the ${s.name} strake.`); continue; }
    // How developable the strip is gets measured station to station, as it
    // always was. Measured across the fairing rungs instead, every bay is so
    // short that its diagonal barely disagrees even where the hull really is
    // twisting - the figure would go quiet exactly when it should not.
    const at = real.map((r, i) => (r ? i : -1)).filter((i) => i >= 0);
    const coarse = faired
      ? developStrip(at.map((i) => s.edges[0][i]), at.map((i) => s.edges[1][i])) || dev
      : dev;
    const bayStation = (b) => (faired && coarse !== dev ? [at[b - 1], at[b]] : [b - 1, b]);
    if (coarse.distortion > worstDistortion) {
      worstDistortion = coarse.distortion;
      const [f, t] = bayStation(coarse.worstBay);
      worstWhere = { strake: s.name, from: stations[f], to: stations[t],
                     // how much of the trouble is in that one bay
                     share: coarse.perBay.length ? coarse.distortion / coarse.perBay.reduce((a, b) => a + b, 0) : 1 };
    }
    for (const note of dev.notes) warnings.push(`${s.name}: ${note}`);
    // Kept on the strake so the misfit can be drawn where it is, bay by bay,
    // instead of only as the single worst figure - rung by rung, each fairing
    // bay carrying the figure of the station bay it lies in.
    s.perBay = faired && coarse !== dev
      ? dev.perBay.map((_, g) => {
        const b = at.findIndex((i) => i >= g + 1);       // station bay holding rungs g..g+1
        return coarse.perBay[Math.max(0, b - 1)] ?? 0;
      })
      : dev.perBay;
    s.developed = dev.count;
    // What the plank below joined at, so this one can join somewhere else.
    const avoid = new Set(recentJoins[recentJoins.length - 1] || []);
    const avoidFar = new Set(recentJoins.length > 1 ? recentJoins[0] : []);
    const pieces = splitPanel(dev, usableStock(opts).length, stations,
      { avoid, avoidFar, real, // Scarfed, lined-up joins do no harm: no piece is spent keeping them apart.
      stagger: !!opts.staggerJoins && !scarfLength(opts), scarf: scarfLength(opts) });
    recentJoins.push(pieces.map((q) => q.joinAt).filter((q) => q != null));
    if (recentJoins.length > 2) recentJoins.shift();   // two planks down is clear enough
    pieces.forEach((p, i) => panels.push({
      ...p,
      name: pieces.length > 1 ? `${s.name}-${String.fromCharCode(65 + i)}` : s.name,
      strake: s.name, region: s.region, distortion: dev.distortion,
      from: s.from, to: s.to,          // the two lines this plank runs between
      piece: i, of: pieces.length,
    }));
  }

  // Butt joints that line up across adjacent strakes make one continuous seam
  // across the hull — a hinge exactly where the shell should be stiffest. The
  // splitter staggers them wherever it can without spending an extra piece of
  // plywood, but on a hull whose planks only just need two pieces there is
  // often only one station in reach of both ends, and then they cannot be
  // staggered for free. That is worth saying rather than shipping quietly.
  const joins = [];
  for (const p of panels) {
    if (p.toStation == null || p.piece === p.of - 1) continue;
    joins.push({ strake: p.strake, at: String(p.toStation) });
  }
  const lined = [];
  for (let i = 1; i < strakes.length; i++) {
    const a = joins.filter((q) => q.strake === strakes[i - 1].name).map((q) => q.at);
    const b = joins.filter((q) => q.strake === strakes[i].name).map((q) => q.at);
    for (const at of a) if (b.includes(at)) lined.push({ pair: [strakes[i - 1].name, strakes[i].name], at });
  }
  if (lined.length && !scarfLength(opts)) {
    const where = [...new Set(lined.map((q) => q.at))].join(', ');
    warnings.push(`Butt joints line up between neighbouring planks at station ${where} `
      + `(${[...new Set(lined.map((q) => q.pair.join(' and ')))].join('; ')}). Staggering them `
      + `would cost an extra piece per plank, so it was not done for you — but a line of butts `
      + `across the hull is a hinge where the shell should be stiffest. Either SCARF the joins `
      + `(8:1, as strong as the plank, so lining up stops mattering), or accept the extra piece `
      + `and cut them at different stations by hand.`);
  }

  // Port and starboard are the same outline; both get cut, so both get nested.
  const toCut = panels.flatMap((p) => [{ ...p, side: 'port' }, { ...p, side: 'stbd' }]);
  const { sheets, oversize } = nestPartsShape(toCut, { sheetLength, sheetWidth, ...opts });

  if (worstDistortion > 0.125 && worstWhere) {
    const where = `between stations ${worstWhere.from} and ${worstWhere.to} on the `
      + `"${worstWhere.strake}" strake`;
    // Trouble piled into one bay is a different problem from trouble spread
    // along the panel, and it wants a different answer.
    warnings.push(worstWhere.share > 0.6
      ? `Development distortion is ${worstDistortion.toFixed(2)}", almost all of it ${where}. `
        + `That is where the hull twists hardest — usually a sharp bow or transom with the `
        + `stations far apart. Add a station there rather than more strakes.`
      : `Development distortion reaches ${worstDistortion.toFixed(2)}" (worst ${where}), spread `
        + `along the panel. This strip is not really developable — use more, narrower strakes, `
        + `or expect to edge-set it.`);
  }
  if (worstCurvature > 0.125) {
    warnings.push(`The section curves between landings by up to ${worstCurvature.toFixed(3)}" more `
      + `than the flat panel spans. Panels will come out that much narrow. Increase the strake `
      + `count so each one is nearly flat across, or add that much to the landing edge.`);
  }
  for (const p of oversize) warnings.push(`"${p.name || 'a panel'}" does not fit the stock even after splitting.`);

  return { panels, sheets, oversize, strakes, stations, real,
           worstDistortion, worstWhere, worstCurvature, bevels, warnings };
}
