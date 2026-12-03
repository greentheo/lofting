// Folding a flat panel onto the hull, the way paper actually moves.
//
// The obvious animation - slide every vertex in a straight line from where it
// is on the sheet to where it is on the boat - is wrong in an instructive way.
// Halfway between a flat sheet and a curved one, straight-line interpolation
// SHRINKS the panel: its edges cut the corner. It looks rubbery, and worse, it
// looks like the plywood is stretching, which is the one thing the whole point
// of a developed panel is that it does not do.
//
// A developed strip is already a chain of triangles hinged along shared edges:
// that is literally how it was unrolled. So it is folded the same way, hinge by
// hinge. Every frame is an isometry of the flat panel - no edge ever changes
// length - and at the end of the fold the hinges have turned through exactly
// the angles measured on the hull, so the panel lands on its target.
//
// Pure geometry, no three.js, so it is tested in node like everything else.

// ─── tiny vector kit ──────────────────────────────────────────────────────
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a); return l < 1e-15 ? [0, 0, 0] : mul(a, 1 / l); };
const v3 = (p) => [p.x, p.y, p.z];
const flat3 = (p) => [p.u, p.v, 0];

/**
 * The triangles of a developed strip, in the order developStrip laid them.
 *
 * Vertices are edge A's rungs 0..m-1 then edge B's 0..m-1. Each bay is two
 * triangles, and these are exactly the two whose side lengths the development
 * honoured - (A[i-1], B[i-1], A[i]) and then (A[i], B[i-1], B[i]). The other
 * diagonal of the bay is the one that was NOT kept, which is why the distortion
 * figure is measured on it.
 */
export function stripTriangles(m) {
  const A = (i) => i, B = (i) => m + i;
  const tris = [];
  for (let i = 1; i < m; i++) {
    tris.push([A(i - 1), B(i - 1), A(i)]);
    tris.push([A(i), B(i - 1), B(i)]);
  }
  return tris;
}

const area2 = (a, b, c) => len(cross(sub(b, a), sub(c, a)));

/**
 * Work out, once, everything a fold needs: which triangle stays put, the order
 * the rest are hung from it, where each new vertex sits relative to its hinge,
 * and how far each hinge has to turn to reach the hull.
 *
 * @param {Array<{u,v}>} flat     the panel as cut
 * @param {Array<{x,y,z}>} target the same vertices on the boat
 * @param {Array<[i,j,k]>} tris   a chain: each shares an edge with the one before
 */
export function prepareFold(flat, target, tris) {
  if (!tris.length) return null;
  const F = flat.map(flat3), T = target.map(v3);

  // The fold hangs from a triangle in the middle, so the panel wraps outward
  // from its centre rather than flapping from one end like a flag. It has to
  // be a real triangle - at the stem two rungs can meet in a point.
  const mid = Math.floor(tris.length / 2);
  let root = -1;
  for (let d = 0; d < tris.length && root < 0; d++) {
    for (const k of [mid - d, mid + d]) {
      if (k < 0 || k >= tris.length) continue;
      const [a, b, c] = tris[k];
      if (area2(F[a], F[b], F[c]) > 1e-12 && area2(T[a], T[b], T[c]) > 1e-12) { root = k; break; }
    }
  }
  if (root < 0) return null;

  // Which way is "up" off the flat sheet, carried onto the hull. The flat
  // panel's root normal is +z when its winding is anticlockwise; the hull's is
  // the same winding's cross product. Agreeing on the winding is what lets a
  // starboard panel (a mirror image on the boat) fold from the same cut shape.
  const [r0, r1, r2] = tris[root];
  const wind = Math.sign(cross(sub(F[r1], F[r0]), sub(F[r2], F[r0]))[2]) || 1;
  const nFlat = [0, 0, wind];
  const nTarget = mul(norm(cross(sub(T[r1], T[r0]), sub(T[r2], T[r0]))), 1);

  // Hang the chain from the root, outward in both directions.
  const order = [];
  for (let k = root + 1; k < tris.length; k++) order.push({ k, parent: k - 1 });
  for (let k = root - 1; k >= 0; k--) order.push({ k, parent: k + 1 });

  const placedBy = new Map();   // vertex -> step that places it (or root)
  for (const v of tris[root]) placedBy.set(v, -1);
  const steps = [];
  const sheetNormalT = new Map([[root, nTarget]]);

  for (const { k, parent } of order) {
    const tri = tris[k];
    const shared = tri.filter((v) => tris[parent].includes(v));
    const fresh = tri.filter((v) => !tris[parent].includes(v));
    if (shared.length !== 2 || fresh.length !== 1) return null;   // not a chain
    const [p, q] = shared, r = fresh[0];

    // Where r sits against its hinge on the flat sheet: a along the hinge, h
    // across it. Signed, in the sheet's own frame.
    const eF = norm(sub(F[q], F[p]));
    const wF = cross(nFlat, eF);
    const dF = sub(F[r], F[p]);
    const a = dot(dF, eF), h = dot(dF, wF);

    // The same, on the hull: how far the hinge turned, measured against the
    // sheet normal carried down the chain to the parent.
    const nP = sheetNormalT.get(parent);
    const eT = norm(sub(T[q], T[p]));
    const wT = norm(cross(nP, eT));
    const nPp = cross(eT, wT);                        // nP made exactly square to the hinge
    const dT = sub(sub(T[r], T[p]), mul(eT, a));
    let theta = 0;
    if (Math.abs(h) > 1e-9) {
      const s = Math.sign(h);
      theta = Math.atan2(s * dot(dT, nPp), s * dot(dT, wT));
    }
    // The child's sheet normal is the parent's turned about the hinge.
    sheetNormalT.set(k, add(mul(nPp, Math.cos(theta)), mul(wT, -Math.sin(theta))));
    steps.push({ k, parent, p, q, r, a, h, theta });
    if (!placedBy.has(r)) placedBy.set(r, steps.length - 1);
  }

  // The hull pose of the root triangle, as a frame, and the flat one.
  const frame = (P0, P1, n) => {
    const x = norm(sub(P1, P0)), z = norm(n), y = cross(z, x);
    return { o: P0, x, y, z };
  };
  return {
    n: flat.length, tris, root, steps, nFlat,
    flatPts: F,
    flatFrame: frame(F[r0], F[r1], nFlat),
    targetFrame: frame(T[r0], T[r1], nTarget),
    rootCentroid: mul(add(add(F[r0], F[r1]), F[r2]), 1 / 3),
  };
}

/**
 * The panel part-way through its fold, in the panel's own frame (the root
 * triangle where it lies on the flat sheet).
 * @param {number} t 0 = flat, 1 = folded to the hull
 * @returns {Array<[x,y,z]>}
 */
export function foldLocal(fold, t) {
  const P = new Array(fold.n);
  const [r0, r1, r2] = fold.tris[fold.root];
  for (const v of [r0, r1, r2]) P[v] = fold.flatPts[v].slice();
  const normals = new Map([[fold.root, fold.nFlat]]);
  for (const s of fold.steps) {
    const nP = normals.get(s.parent);
    const e = norm(sub(P[s.q], P[s.p]));
    const w = norm(cross(nP, e));
    const n = cross(e, w);
    const th = s.theta * t;
    const c = Math.cos(th), sn = Math.sin(th);
    if (!P[s.r]) {
      P[s.r] = add(add(P[s.p], mul(e, s.a)), mul(add(mul(w, c), mul(n, sn)), s.h));
    }
    normals.set(s.k, add(mul(n, c), mul(w, -sn)));
  }
  // Vertices no triangle touches (there should be none) stay on the sheet.
  for (let i = 0; i < P.length; i++) if (!P[i]) P[i] = fold.flatPts[i].slice();
  return P;
}

// ─── rigid poses ──────────────────────────────────────────────────────────

/** Rotation matrix (rows) taking frame a's axes onto frame b's. */
function rotBetween(a, b) {
  // R = B * A^T, with A and B having the frame axes as columns.
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      R[i][j] = b.x[i] * a.x[j] + b.y[i] * a.y[j] + b.z[i] * a.z[j];
    }
  }
  return R;
}
const apply = (R, p) => [dot(R[0], p), dot(R[1], p), dot(R[2], p)];

function quatFromMat(m) {
  const tr = m[0][0] + m[1][1] + m[2][2];
  let w, x, y, z;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = s / 4; x = (m[2][1] - m[1][2]) / s; y = (m[0][2] - m[2][0]) / s; z = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]) * 2;
    w = (m[2][1] - m[1][2]) / s; x = s / 4; y = (m[0][1] + m[1][0]) / s; z = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]) * 2;
    w = (m[0][2] - m[2][0]) / s; x = (m[0][1] + m[1][0]) / s; y = s / 4; z = (m[1][2] + m[2][1]) / s;
  } else {
    const s = Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]) * 2;
    w = (m[1][0] - m[0][1]) / s; x = (m[0][2] + m[2][0]) / s; y = (m[1][2] + m[2][1]) / s; z = s / 4;
  }
  return [w, x, y, z];
}

function matFromQuat([w, x, y, z]) {
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (d < 0) { d = -d; bb = b.map((q) => -q); }
  if (d > 0.9995) {
    const q = a.map((qa, i) => qa + (bb[i] - qa) * t);
    const l = Math.hypot(...q);
    return q.map((qq) => qq / l);
  }
  const th = Math.acos(d), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return a.map((qa, i) => qa * wa + bb[i] * wb);
}

/**
 * A rigid pose for a panel: rotation and translation that put the panel's own
 * frame (root triangle on the sheet) somewhere in the boat's coordinates.
 */
export function targetPose(fold) {
  const R = rotBetween(fold.flatFrame, fold.targetFrame);
  const t = sub(fold.targetFrame.o, apply(R, fold.flatFrame.o));
  return { R, t };
}

/**
 * Where the flat panel lies before it is picked up: on the floor beside the
 * hull, running fore and aft, the same way up as it was cut.
 *
 * @param {{x0, y, z, side}} at  side +1 lays it out to port (+y), -1 to starboard
 */
export function stagingPose(at) {
  const s = at.side < 0 ? -1 : 1;
  // A rotation of 180 degrees about x when it goes to starboard, so the panel
  // reads outward from the hull on both sides and the pose stays a rotation.
  const R = s > 0 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
  return { R, t: [at.x0, at.y, at.z] };
}

/** Blend two rigid poses, pivoting about a point of the panel so it travels, not swings. */
export function blendPose(a, b, t, pivot) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const R = matFromQuat(slerp(quatFromMat(a.R), quatFromMat(b.R), t));
  const pa = add(apply(a.R, pivot), a.t), pb = add(apply(b.R, pivot), b.t);
  const pt = add(pa, mul(sub(pb, pa), t));
  return { R, t: sub(pt, apply(R, pivot)) };
}

/**
 * Every vertex of a panel at fold stage t, carried from `from` pose to its
 * place on the hull.
 * @returns {Float64Array} x,y,z per vertex, boat coordinates
 */
export function foldPositions(fold, t, from) {
  const local = foldLocal(fold, t);
  const pose = blendPose(from || targetPose(fold), targetPose(fold), t, fold.rootCentroid);
  const out = new Float64Array(local.length * 3);
  local.forEach((p, i) => {
    const q = add(apply(pose.R, p), pose.t);
    out[i * 3] = q[0]; out[i * 3 + 1] = q[1]; out[i * 3 + 2] = q[2];
  });
  return out;
}
