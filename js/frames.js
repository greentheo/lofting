// Moulds left in as frames (DESIGN-SPEC.md 4.1, phase 2).
//
// The simplest framing there is: the moulds the hull was planked over stay in
// the boat. Two things make that work, and both come from the planking:
//
// JOGGLES. A lapstrake hull is not smooth inside. Each plank's lower edge sits
// on the outside of the plank below, so its inside face leans in by one plank
// thickness across its width, and steps back out at the next lap. A mould cut
// to the smooth mould line touches each plank along one edge only; a frame
// that is to bear on every plank is notched to the sawtooth. The mould line is
// taken as passing through each plank's LOWER edge - the visible seam, where
// the lines of a clinker boat are drawn - so a plank's inside runs from the
// mould line at its lower edge to one thickness inside it where the next plank
// starts, and on across its lap. The sheer strake has no plank over it: it lies
// on the mould line, so the sheer stays where the plan puts it. The joggles are
// cut with the mould, before planking: each plank drops into its own step.
//
// CUT-OUT LINES. Marked, not cut. Planking needs the whole mould; once the
// hull is planked the middle comes out by hand, leaving a ring of a set width
// inside the planking, a floor across the keel and a knee at the sheer. Where
// an inwale or riser crosses the frame, its notch is marked too. A mould can
// also stay solid (a bulkhead), or solid below a height (under a seat).
//
// Everything here is a half section, (y, z) in boat inches at the build scale,
// keel to sheer - the order the section points run in.

import { featureParams } from './outfit.js';
import { DEFAULT_PLANK } from './defaults.js';

const seg = (a, b) => Math.hypot(b.y - a.y, b.z - a.z);

/** Distance along a polyline to the point on it nearest p. */
export function girthOf(points, p) {
  let best = Infinity, at = 0, acc = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const l = seg(a, b);
    const u = l < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.y - a.y) * (b.y - a.y) + (p.z - a.z) * (b.z - a.z)) / (l * l)));
    const d = Math.hypot(p.y - (a.y + (b.y - a.y) * u), p.z - (a.z + (b.z - a.z) * u));
    if (d < best - 1e-12) { best = d; at = acc + u * l; }
    acc += l;
  }
  return at;
}

/** The inward normal of segment i (towards the inside of the hull). */
function inwardOf(points, i) {
  const a = points[i], b = points[i + 1];
  const l = seg(a, b) || 1;
  return { y: -(b.z - a.z) / l, z: (b.y - a.y) / l };
}

/** The point at girth s, and the inward normal there. */
export function atGirth(points, s) {
  let acc = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const l = seg(points[i], points[i + 1]);
    if (s <= acc + l + 1e-9 || i + 2 === points.length) {
      const u = l < 1e-12 ? 0 : Math.max(0, Math.min(1, (s - acc) / l));
      const a = points[i], b = points[i + 1];
      return { y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, n: inwardOf(points, i), i };
    }
    acc += l;
  }
  const p = points[points.length - 1];
  return { ...p, n: inwardOf(points, points.length - 2), i: points.length - 2 };
}

const totalGirth = (points) => points.reduce((s, p, i) => (i ? s + seg(points[i - 1], p) : 0), 0);

/**
 * Where each plank crosses this station, as girths along the mould line,
 * keel upward: a = its lower edge, b = its upper edge (lap included).
 */
export function planksAt(planking, station) {
  if (!planking?.strakes?.length) return null;
  const i = planking.stations.findIndex((s, k) => String(s) === String(station) && planking.real[k]);
  if (i < 0) return null;
  return planking.strakes.map((s) => ({ name: s.name, lo: s.edges[0][i], hi: s.edges[1][i] }));
}

/**
 * The joggled edge: the inside of the planking as it really lies.
 * @param points  the half section on the mould line, keel to sheer
 * @param planks  from planksAt, as 3D points
 * @param t       plank thickness
 * @returns {{edge, steps, planks, maxDepth}}
 */
export function joggle(points, planks, t) {
  const G = totalGirth(points);
  const P = planks.map((p) => ({ name: p.name, a: girthOf(points, p.lo), b: girthOf(points, p.hi) }));
  const n = P.length;
  // A plank that has run out here - narrower than its own lap, as a bottom
  // plank is where the chine comes down to the keel at the bow - cannot lean
  // one thickness across nothing (that cut a 1.9" joggle on the Pooduck). It
  // lies flat under the plank above, one thickness in, and keeps its step.
  for (let j = 0; j + 1 < n; j++) {
    P[j].runOut = P[j + 1].a - P[j].a < Math.max(P[j].b - P[j + 1].a, 2 * t);
  }
  // A plank's inside: on the mould line at its lower edge, one thickness in
  // where the next plank's lower edge lies on it. The sheer strake stays on the line.
  const depth = (j, s) => (j >= n - 1 ? 0 : P[j].runOut ? t
    : (t * (s - P[j].a)) / Math.max(1e-6, P[j + 1].a - P[j].a));
  // The innermost plank at s: the lowest one there (a lower plank's lap runs inside the one above).
  const cover = (s, side) => {
    for (let j = 0; j < n; j++) {
      const inside = side < 0 ? (s > P[j].a + 1e-9 && s <= P[j].b + 1e-9) : (s >= P[j].a - 1e-9 && s < P[j].b - 1e-9);
      if (inside) return j;
    }
    // Past the planks' ends (the rabbet, the sheer): the plank nearest.
    return s >= P[n - 1].a ? n - 1 : 0;
  };
  const breaks = new Set([0, G]);
  let acc = 0;
  for (let i = 1; i < points.length; i++) { acc += seg(points[i - 1], points[i]); breaks.add(acc); }
  for (const p of P) { breaks.add(Math.max(0, Math.min(G, p.a))); breaks.add(Math.max(0, Math.min(G, p.b))); }
  const sorted = [...breaks].sort((a, b) => a - b).filter((s, k, arr) => !k || s - arr[k - 1] > 1e-7);

  const edge = [];
  const steps = [];
  const put = (s, d) => {
    const q = atGirth(points, s);
    edge.push({ y: q.y + q.n.y * d, z: q.z + q.n.z * d, s, d, my: q.y, mz: q.z });
  };
  for (const s of sorted) {
    const jl = s > 0 ? cover(s, -1) : cover(s, 1);
    const jr = s < G ? cover(s, 1) : jl;
    const dl = depth(jl, s), dr = depth(jr, s);
    put(s, dl);
    if (jl !== jr) {
      put(s, dr);
      steps.push({ s, plank: jl, from: dl, to: dr, at: atGirth(points, s) });
    }
  }
  const maxDepth = Math.max(0, ...edge.map((q) => q.d));
  return { edge, steps, planks: P, maxDepth, girth: G };
}

/** A polyline without doubled points or spikes (a turn back on itself). */
function despike(points) {
  let P = points.filter((q, i) => !i || seg(points[i - 1], q) > 1e-4);
  for (let changed = true; changed && P.length > 2;) {
    changed = false;
    for (let i = 1; i + 1 < P.length; i++) {
      const a = P[i - 1], b = P[i], c = P[i + 1];
      const u = { y: b.y - a.y, z: b.z - a.z }, v = { y: c.y - b.y, z: c.z - b.z };
      const cos = (u.y * v.y + u.z * v.z) / ((Math.hypot(u.y, u.z) * Math.hypot(v.y, v.z)) || 1);
      if (cos < -0.5) { P = [...P.slice(0, i), ...P.slice(i + 1)]; changed = true; break; }
    }
  }
  return P;
}

/** Offset a polyline inward by D, mitred, with any swallowtail cut out. */
export function offsetInward(raw, D) {
  const points = despike(raw);
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const n1 = i > 0 ? inwardOf(points, i - 1) : null;
    const n2 = i + 1 < points.length ? inwardOf(points, i) : null;
    let m;
    if (n1 && n2) {
      const sy = n1.y + n2.y, sz = n1.z + n2.z, l = Math.hypot(sy, sz) || 1;
      const k = Math.max(0.33, (sy / l) * n1.y + (sz / l) * n1.z);
      m = { y: (sy / l) * (D / k), z: (sz / l) * (D / k) };
    } else {
      const q = n1 || n2;
      m = { y: q.y * D, z: q.z * D };
    }
    out.push({ y: points[i].y + m.y, z: points[i].z + m.z });
  }
  // Where the offset folds over itself (a bend tighter than D), keep the crossing.
  for (let i = 0; i + 1 < out.length; i++) {
    for (let j = out.length - 2; j > i + 1; j--) {
      const x = crossing(out[i], out[i + 1], out[j], out[j + 1]);
      if (x) { out.splice(i + 1, j - i, x); break; }
    }
  }
  return out;
}

function crossing(a, b, c, d) {
  const r = { y: b.y - a.y, z: b.z - a.z }, s = { y: d.y - c.y, z: d.z - c.z };
  const den = r.y * s.z - r.z * s.y;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.y - a.y) * s.z - (c.z - a.z) * s.y) / den;
  const u = ((c.y - a.y) * r.z - (c.z - a.z) * r.y) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9 ? { y: a.y + r.y * t, z: a.z + r.z * t } : null;
}

/** Where a polyline first crosses z = Z going along it (or y = Y with key 'y'). */
function firstCross(line, key, val, from = 0) {
  for (let i = Math.max(0, from); i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    if ((a[key] - val) * (b[key] - val) <= 0 && Math.abs(b[key] - a[key]) > 1e-12) {
      const u = (val - a[key]) / (b[key] - a[key]);
      return { i, p: { y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u } };
    }
  }
  return null;
}

/** A stick's cross-section where it crosses the plane x (port side), or null. */
function stickAt(part, x) {
  const R = part.rails;
  for (let i = 0; i + 1 < R.length; i++) {
    const a = R[i][0].x, b = R[i + 1][0].x;
    if ((a - x) * (b - x) <= 0 && Math.abs(b - a) > 1e-9) {
      const u = (x - a) / (b - a);
      return R[i].map((c, k) => ({ y: c.y + (R[i + 1][k].y - c.y) * u, z: c.z + (R[i + 1][k].z - c.z) * u }));
    }
  }
  return null;
}

const area = (poly) => Math.abs(poly.reduce((s, p, i) => {
  const q = poly[(i + 1) % poly.length];
  return s + p.y * q.z - q.y * p.z;
}, 0)) / 2;

export const MOULD_MODES = {
  ring: 'Ring frame',
  below: 'Solid below a height',
  solid: 'Left solid',
};

/**
 * @param {Array} sections   the real stations' half sections on the mould line
 * @param planking          from buildPlanking (strakes, stations, real)
 * @param {object} settings scale, plankThickness, lap
 * @param {object} p        the frames feature's params
 * @param {Array} sticks    the outfit's stick parts (inwales, risers), port side
 * @returns {Map<station, frame>} and findings
 */
export function mouldFrames(sections, planking, settings, p, sticks = []) {
  const frames = new Map();
  const findings = [];
  const t = settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK * (settings.scale || 1);
  const lapped = settings.lap > 0;
  if (!(settings.plankThickness > 0)) {
    findings.push({
      check: 'frames', level: 'warn', size: t,
      title: 'Moulds left in need the plank thickness',
      text: 'With no plank thickness set, the moulds are cut to the lines - the OUTSIDE of the planking - '
        + `so a mould left in would be a plank thickness too big, and the joggles are worked out for a nominal ${fmtIn(t)}. `
        + 'Set the plank thickness in the CAD tab.',
    });
  }
  for (const s of sections) {
    const pts = s.points.map((q) => ({ y: q.y, z: q.z }));
    if (pts.length < 2) continue;
    const mode = p.moulds?.[s.station]?.mode || 'ring';
    const planks = lapped && p.joggles !== false ? (s.planks || planksAt(planking, s.station)) : null;
    const jog = planks && planks.length > 1 ? joggle(pts, planks, t) : { edge: pts.map((q) => ({ ...q, d: 0 })), steps: [], planks: [], maxDepth: 0 };
    const edge = jog.edge.map((q) => ({ y: q.y, z: q.z }));
    const topV = Math.max(...pts.map((q) => q.z));
    const keelV = Math.min(...pts.map((q) => q.z));
    const frame = { station: s.station, x: s.x, mode, smooth: pts, edge, joggle: jog, topV, keelV,
                    cut: [], notches: [], frame: null, area: 0, note: '' };
    frames.set(String(s.station), frame);

    // Notches for the sticks that cross this frame, on the joggled edge.
    for (const st of sticks) {
      const c = stickAt(st, s.x);
      if (!c) continue;
      const W = Math.hypot(c[3].y - c[0].y, c[3].z - c[0].z);
      const g0 = girthOf(pts, c[0]), g1 = girthOf(pts, c[1]);
      const [lo, hi] = g0 < g1 ? [g0, g1] : [g1, g0];
      const onEdge = (g) => {
        const q = atGirth(pts, g);
        const d = depthAt(jog, g);
        return { y: q.y + q.n.y * d, z: q.z + q.n.z * d, n: q.n };
      };
      const e0 = onEdge(lo), e1 = onEdge(hi);
      frame.notches.push({
        name: st.name.replace(/ \((port|starboard)\)/, ''), lo, hi, W,
        pts: [e0, { y: e0.y + e0.n.y * W, z: e0.z + e0.n.z * W },
              { y: e1.y + e1.n.y * W, z: e1.z + e1.n.z * W }, e1].map((q) => ({ y: q.y, z: q.z })),
      });
    }

    if (mode === 'solid') {
      frame.note = 'left solid';
      frame.frame = [...edge, { y: 0, z: topV }, { y: 0, z: keelV }];
      frame.area = area(frame.frame);
      continue;
    }

    // The ring: inside the deepest joggle by the ring width, so it is never thinner.
    const D = p.ring + jog.maxDepth;
    const ring = offsetInward(pts, D);
    // A ring's floor: at the floorboards' level when there are floors to
    // match (the frame IS the floor at its station), else its own depth.
    const F = mode === 'below' ? keelV + (p.moulds?.[s.station]?.height ?? 9)
      : Number.isFinite(p.floorTop) && p.floorTop > keelV + 1 ? p.floorTop : keelV + p.floor;
    const Vk = topV - p.knee;
    // From where the ring line rises above the floor and clears the centreline...
    let start = null;
    const fc = firstCross(ring, 'z', F);
    if (fc && fc.p.y > 0) start = { at: fc.p, i: fc.i + 1, floor: true };
    else {
      const cc = firstCross(ring, 'y', 0);
      if (cc && cc.p.z >= F) start = { at: cc.p, i: cc.i + 1, floor: false };
      else if (ring[0].y >= 0 && ring[0].z >= F) start = { at: ring[0], i: 1, floor: false };
    }
    // ...up to the knee at the sheer.
    const tc = start ? firstCross(ring, 'z', Vk, start.i - 1) : null;
    if (!start || Vk <= start.at.z + 0.5 || start.at.y < 0) {
      frame.mode = 'solid';
      frame.note = 'too small to cut out; left solid';
      frame.frame = [...edge, { y: 0, z: topV }, { y: 0, z: keelV }];
      frame.area = area(frame.frame);
      continue;
    }
    const line = [start.at, ...ring.slice(start.i, tc ? tc.i + 1 : ring.length)];
    let top = tc ? tc.p : { y: line[line.length - 1].y, z: Vk };
    line.push(top);
    const headU = Math.max(top.y - p.knee, top.y * 0.4);
    const head = { y: headU, z: topV };
    const cut = [...(start.floor ? [{ y: 0, z: F }] : []), ...line, head];
    frame.cut = cut;
    // The frame once cut out: the joggled edge, across the head to the cut
    // line, down it, and back along the floor to the keel.
    frame.frame = [...edge, ...cut.slice().reverse(), ...(start.floor ? [] : [{ y: 0, z: start.at.z }]), { y: 0, z: keelV }];
    frame.area = area(frame.frame) - frame.notches.reduce((a, q) => a + area(q.pts), 0);
    frame.floorTop = F;
    frame.ringAtFloor = start.floor ? start.at.y : 0;
    frame.note = mode === 'below' ? `solid below ${fmtIn(F - keelV)} above the keel` : `${fmtIn(p.ring)} ring`;

    // Too narrow anywhere the notches go?
    for (const nt of frame.notches) {
      if (nt.W > p.ring - 0.25) {
        findings.push({
          check: 'frames', level: 'warn', size: nt.W - p.ring,
          title: `The ${nt.name.toLowerCase()} notch cuts most of the way through frame ${s.station}`,
          text: `It is ${fmtIn(nt.W)} deep into a ${fmtIn(p.ring)} ring. Widen the ring, or fasten the ${nt.name.toLowerCase()} to the frame's inner face instead.`,
          at: { x: s.x, y: nt.pts[0].y, z: nt.pts[0].z },
        });
      }
    }
  }
  return { frames, findings, t, ring: p.ring };
}

/** Depth of the joggled edge at girth g (the inner plank's). */
function depthAt(jog, g) {
  const E = jog.edge;
  if (!E.length || E[0].s == null) return 0;
  for (let i = 0; i + 1 < E.length; i++) {
    if (g >= E[i].s - 1e-9 && g <= E[i + 1].s + 1e-9) {
      const l = E[i + 1].s - E[i].s;
      if (l < 1e-9) continue;
      return E[i].d + ((g - E[i].s) / l) * (E[i + 1].d - E[i].d);
    }
  }
  return E[E.length - 1].d;
}

const fmtIn = (v) => `${(Math.round(v * 16) / 16).toString()}″`;

const dedupe = (pts) => pts.filter((q, i) => !i || Math.hypot(q.u - pts[i - 1].u, q.v - pts[i - 1].v) > 1e-7);

/** The whole mould as cut, both sides, (u across, v up): the joggled edge closed across the sheer. */
export function mouldFull(fr) {
  const e = fr.edge, last = e[e.length - 1];
  const left = e.slice().reverse().filter((q) => Math.abs(q.y) > 1e-9).map((q) => ({ u: -q.y, v: q.z }));
  return dedupe([...e.map((q) => ({ u: q.y, v: q.z })), { u: last.y, v: fr.topV }, { u: -last.y, v: fr.topV }, ...left]);
}

/** The frame once the middle is cut out, both sides. A solid one is the mould. */
export function frameFull(fr) {
  if (!fr.cut.length) return mouldFull(fr);
  const e = fr.edge;
  const left = e.slice().reverse().filter((q) => Math.abs(q.y) > 1e-9).map((q) => ({ u: -q.y, v: q.z }));
  const back = fr.cut.slice().reverse().map((q) => ({ u: q.y, v: q.z }));
  const over = fr.cut.filter((q) => Math.abs(q.y) > 1e-9).map((q) => ({ u: -q.y, v: q.z }));
  return dedupe([...e.map((q) => ({ u: q.y, v: q.z })), ...back, ...over, ...left]);
}

export function framesParams(project) { return featureParams(project, 'frames'); }

// ─── sawn frames, fitted to the planked shell ────────────────────────────
//
// A frame between the moulds has no mould to be cut from: it is fitted to the
// boat once she is planked (DESIGN-SPEC.md 4.1, and rule 6 - shaped where it
// goes). Its shape is the planked shell's own section at its x: each plank's
// landing lines, the lines the planks were developed between, cut across
// there. Laps and all, so it gets the same joggles, ring, floor and knee as a
// mould left in, by the same code.

/** A line of points along the hull (each with its own x) at x, or null outside it. */
function lineAt(line, x) {
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    if ((a.x - x) * (b.x - x) <= 0 && Math.abs(b.x - a.x) > 1e-9) {
      const u = (x - a.x) / (b.x - a.x);
      return { x, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
    }
  }
  return null;
}

/**
 * The planked shell's half section at x: keel to sheer through every landing,
 * and where each plank crosses it (its edges, lap included).
 * @returns {{points, planks}|null}
 */
export function shellSection(planking, x) {
  const S = planking?.strakes || [];
  if (!S.length) return null;
  const points = [];
  const planks = [];
  for (const [k, s] of S.entries()) {
    const [L0, L1] = s.landings || s.edges;
    const lo = lineAt(L0, x), hi = lineAt(L1, x);
    const e0 = lineAt(s.edges[0], x), e1 = lineAt(s.edges[1], x);
    if (!lo || !hi || !e0 || !e1) return null;
    if (!k) points.push(lo);
    points.push(hi);
    planks.push({ name: s.name, lo: e0, hi: e1 });
  }
  return { points: points.map((q) => ({ y: Math.abs(q.y), z: q.z })), planks };
}

/** Where the sawn frames go, in building inches: the ones asked for, or one midway in each bay between moulds. */
export function sawnPositions(p, stations, scale = 1) {
  const asked = (Array.isArray(p.at) ? p.at : String(p.at ?? '').split(/[ ,;]+/).map(Number)).filter((v) => Number.isFinite(v) && v !== null);
  if (asked.length) return asked.map((x) => x * scale).sort((a, b) => a - b);
  const xs = stations.map((s) => s.x).sort((a, b) => a - b);
  return xs.slice(1).map((x, i) => (xs[i] + x) / 2);
}

/**
 * Sawn frames at each position, fitted to the shell. Positions where the
 * planking does not reach (past an end) are left out, and said.
 */
export function sawnFrames(planking, settings, p, stations, sticks = [], floorTop = null) {
  const xs = sawnPositions(p, stations, settings.scale || 1);
  const sections = [];
  const findings = [];
  xs.forEach((x, i) => {
    const sh = shellSection(planking, x);
    if (!sh || sh.points.length < 2) {
      findings.push({ check: 'frames', level: 'note', size: 0, title: `No sawn frame at ${fmtIn(x)}: the planking does not reach across there`,
        text: 'It is past an end of the boat, or where the planks have not been developed.', at: { x, y: 0, z: 0 } });
      return;
    }
    sections.push({ station: `F${i + 1}`, x, points: sh.points, planks: sh.planks });
  });
  const r = mouldFrames(sections, planking, settings,
    { joggles: true, ...p, moulds: {}, floorTop }, sticks);
  // Too small to open out is no frame worth fitting between moulds: a floor would do.
  for (const [k, f] of [...r.frames]) {
    if (!f.cut.length) {
      r.frames.delete(k);
      findings.push({ check: 'frames', level: 'note', size: 0, title: `No sawn frame at ${fmtIn(f.x)}: too narrow there to open out`,
        text: 'A ring frame there would be nearly solid. Move it toward the middle of the boat, or fit a floor instead.',
        at: { x: f.x, y: 0, z: f.keelV } });
    }
  }
  return { frames: r.frames, findings: [...r.findings.filter((f) => !/need the plank thickness/.test(f.title)), ...findings], ring: p.ring };
}
