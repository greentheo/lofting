// The virtual build, drawn. The only file in the app that touches three.js.
//
// Everything it shows comes from buildModel and fitCheck; this file decides
// nothing about the boat. It stands the parts up in build order, folds each
// plank from flat onto the moulds hinge by hinge, and goes to whatever the
// checks found.
//
// Built upside down on a strongback, as the boat is: the boat's own coordinates
// (x forward, y to port, z up from the baseline) are turned over about the
// fore-and-aft axis and lifted to the setup height, so the baseline lies in the
// plane z = H and the strongback is underneath. At the end it turns back over.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { prepareFold, foldPositions, stagingPose } from './fold.js';

const COLORS = {
  bottom: 0x3a8edc, side: 0xe6912d, hull: 0x78b45a,
  strake: [0x3a8edc, 0x4fb6a8, 0x9ac24a, 0xe6c32d, 0xe6912d, 0xd8644a, 0xb05ac8],
  mold: 0xc9a46a, backbone: 0x9a6a3c, transom: 0xb98a52, strongback: 0x6b5b4a, outfit: 0xe2c28f,
  leg: 0x8c7a62, select: 0xff3d8b, lined: 0xff3b30, join: 0xffd24d, curve: 0xffffff,
  pin: 0x2ee6a6, pinDone: 0x7a8494,
};
/**
 * A thin surface given a thickness: the surface itself, a copy moved along
 * its normals, and the walls round its boundary between them. Vertices
 * 0..n-1 are the surface, n..2n-1 the copy.
 */
function shellIndex(tris, loop, n) {
  const idx = [];
  for (const [a, b, c] of tris) idx.push(a, b, c);
  for (const [a, b, c] of tris) idx.push(c + n, b + n, a + n);
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length];
    idx.push(a, b, b + n, a, b + n, a + n);
  }
  return idx;
}

/** Area-weighted vertex normals of a triangle mesh, from flat xyz positions. */
function vertexNormals(P, tris, n) {
  const N = new Float64Array(n * 3);
  for (const [a, b, c] of tris) {
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { N[k * 3] += nx; N[k * 3 + 1] += ny; N[k * 3 + 2] += nz; }
  }
  for (let k = 0; k < n; k++) {
    const l = Math.hypot(N[k * 3], N[k * 3 + 1], N[k * 3 + 2]) || 1;
    N[k * 3] /= l; N[k * 3 + 1] /= l; N[k * 3 + 2] /= l;
  }
  return N;
}

/** Fill a shell's 2n positions from the surface's n, `t` along the normals. */
function thicken(P, tris, n, t, out) {
  const N = vertexNormals(P, tris, n);
  for (let k = 0; k < n * 3; k++) { out[k] = P[k]; out[n * 3 + k] = P[k] + N[k] * t; }
}

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp01 = (t) => Math.max(0, Math.min(1, t));

/**
 * @param {HTMLElement} host
 * @param {{onSelect?: (part|null) => void, onTime?: (s, step) => void}} cb
 */
export function createViewer(host, cb = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x0b0e13);
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;

  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x302a22, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(0.6, 1, 0.8);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.5);
  fill.position.set(-0.7, 0.4, -0.6);
  scene.add(fill);

  // Boat z up -> three's y up.
  const world = new THREE.Group();
  world.rotation.x = -Math.PI / 2;
  scene.add(world);

  let M = null;                 // the model
  let parts = new Map();        // id -> { part, group, mesh, ... }
  let jig = null, hull = null;  // groups
  let floor = null, marker = null;
  let pinObjects = [];          // what setPins drew, to take away again
  let pickFn = null;            // set while placing a pin: a click reports where
  let overlays = { curves: null, joins: [] };
  let water = null;             // the water plane and its line round the hull
  const state = { time: 0, explode: 0, playing: false, heat: '', oneSide: false,
                  moulds: true, labels: true, curves: false, joins: true, selected: null };
  let pivot = new THREE.Vector3(), lift = 0;
  let flight = null;
  let home = null;

  // ── building the scene ───────────────────────────────────────────────
  function clear() {
    pinObjects = [];
    for (const g of [jig, hull, floor, marker]) if (g) g.parent?.remove(g);
    world.traverse((o) => { o.geometry?.dispose?.(); });
    parts = new Map();
    overlays = { curves: null, joins: [] };
    water = null;
  }

  /**
   * The water, in the hull's own coordinates so it turns over with it: a
   * translucent sheet z = T + slope (x - xref) round the boat, with the hull's
   * waterline cut out of it (unless it is full of water), and the line itself.
   */
  function setWater(w) {
    if (water) { water.parent?.remove(water); water.traverse((o) => o.geometry?.dispose?.()); water = null; }
    if (!w || !M || !hull || !(w.contour?.length >= 2)) { update(); return; }
    const zAt = (x) => w.T + w.slope * (x - w.xref);
    const b = M.bounds;
    const L = b.x1 - b.x0, Y = Math.max(M.beam * 1.6, L * 0.35);
    const port = w.contour, stbd = port.slice().reverse().map((q) => ({ ...q, y: -q.y }));
    const loop = [...port, ...stbd].filter((q, i, a) => !i || Math.hypot(q.x - a[i - 1].x, q.y - a[i - 1].y) > 1e-6);
    const shape = new THREE.Shape([
      new THREE.Vector2(b.x0 - 0.3 * L, -Y), new THREE.Vector2(b.x1 + 0.3 * L, -Y),
      new THREE.Vector2(b.x1 + 0.3 * L, Y), new THREE.Vector2(b.x0 - 0.3 * L, Y)]);
    if (!w.inside) shape.holes.push(new THREE.Path(loop.map((q) => new THREE.Vector2(q.x, q.y))));
    const geo = new THREE.ShapeGeometry(shape);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pos.setZ(i, zAt(pos.getX(i)));
    pos.needsUpdate = true;
    const sheet = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0x1f78b4, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide }));
    sheet.renderOrder = 2;
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(
      loop.map((q) => new THREE.Vector3(q.x, q.y, q.z))), new THREE.LineBasicMaterial({ color: 0x8fdcff }));
    line.renderOrder = 3;
    water = new THREE.Group();
    water.add(sheet, line);
    hull.add(water);
    update();
  }

  function setModel(model, opts = {}) {
    const keep = opts.keepView && home
      ? { target: controls.target.clone(), position: camera.position.clone() } : null;
    clear();
    M = model;
    jig = new THREE.Group(); jig.matrixAutoUpdate = false;
    hull = new THREE.Group(); hull.matrixAutoUpdate = false;
    world.add(jig, hull);

    const b = M.bounds;
    const size = Math.max(b.x1 - b.x0, (b.y1 - b.y0), b.z1 - b.z0, 1);
    const zMid = (b.z0 + Math.min(b.z1, M.setupHeight)) / 2;
    pivot = new THREE.Vector3((b.x0 + b.x1) / 2, 0, zMid);
    lift = M.beam * 0.8;

    for (const part of M.parts) {
      const entry = makePart(part);
      if (!entry) continue;
      parts.set(part.id, entry);
      (isJig(part) ? jig : hull).add(entry.group);
      // A mould left in turns over with the hull; its legs stay on the strongback.
      if (entry.legs) jig.add(entry.legs);
    }
    makeOverlays();

    // The floor, under the strongback.
    const sb = M.parts.find((p) => p.kind === 'strongback');
    const floorZ = sb ? -(sb.box.z1 - sb.box.z0) : -M.beam * 0.2;
    floor = new THREE.GridHelper(size * 2.4, 24, 0x2a323f, 0x1b2029);
    floor.rotation.x = Math.PI / 2;       // grid lies in the world's x-y here (z up)
    floor.position.set((b.x0 + b.x1) / 2, 0, floorZ);
    world.add(floor);

    marker = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.15, size * 0.008), 16, 12),
      new THREE.MeshBasicMaterial({ color: COLORS.select, transparent: true, opacity: 0.9, depthTest: false }));
    marker.renderOrder = 10;
    marker.visible = false;
    hull.add(marker);

    // Frame the whole thing.
    const c = new THREE.Vector3((b.x0 + b.x1) / 2, 0, M.setupHeight * 0.5);
    world.updateMatrixWorld(true);
    const target = world.localToWorld(c.clone());
    controls.target.copy(target);
    camera.near = size / 500; camera.far = size * 40;
    resize();
    // Far enough back that the whole boat fits whichever way the pane is shaped.
    const radius = Math.hypot(b.x1 - b.x0, b.y1 - b.y0, M.setupHeight) / 2;
    const half = THREE.MathUtils.degToRad(camera.fov / 2);
    const dist = (radius / Math.sin(half)) / Math.min(1, camera.aspect) * 0.95;
    camera.position.copy(target).add(new THREE.Vector3(0.5, 0.42, 0.76).normalize().multiplyScalar(dist));
    home = { target: target.clone(), position: camera.position.clone() };
    // Rebuilt after a fix: stay where the builder was looking.
    if (keep) { controls.target.copy(keep.target); camera.position.copy(keep.position); }
    controls.update();
    update(true);
  }

  const isJig = (p) => p.kind === 'strongback' || (p.kind === 'mold' && !p.leftIn) || p.kind === 'post';
  const isMould = (p) => p.kind === 'mold' || p.kind === 'frame';

  function material(color, opts = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, side: THREE.DoubleSide, ...opts });
  }

  function makePart(part) {
    const group = new THREE.Group();
    group.userData.partId = part.id;
    const entry = { part, group, meshes: [], fold: null };

    if (part.kind === 'strongback') {
      const bx = part.box;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(bx.x1 - bx.x0, bx.y1 - bx.y0, bx.z1 - bx.z0),
        material(COLORS.strongback));
      mesh.position.set((bx.x0 + bx.x1) / 2, (bx.y0 + bx.y1) / 2, (bx.z0 + bx.z1) / 2);
      group.add(mesh); entry.meshes.push(mesh);
      // Station marks across its top face - the face the moulds stand on, at z = H.
      const pts = [];
      for (const m of part.marks) pts.push(m.x, bx.y0, bx.z0 - 0.01, m.x, bx.y1, bx.z0 - 0.01);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffffff })));
      for (const m of part.marks) {
        const s = sprite(m.label, M.beam * 0.09);
        s.position.set(m.x, bx.y1 + M.beam * 0.12, bx.z0);
        s.userData.label = true;
        group.add(s);
      }
      return entry;
    }

    if (part.kind === 'panel') {
      // A plank has a thickness: the developed face (the inside, on the
      // moulds) and the outside, one plank thickness out, with the edges
      // between. Vertices 0..n-1 are the inside, n..2n-1 the outside.
      const n = part.flat.length;
      const loop = part.loop || [...Array(part.rungs).keys(),
        ...Array.from({ length: part.rungs }, (_, i) => 2 * part.rungs - 1 - i)];
      const geo = new THREE.BufferGeometry();
      const pos = new THREE.BufferAttribute(new Float32Array(2 * n * 3), 3);
      pos.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', pos);
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(2 * n * 3).fill(1), 3));
      geo.setIndex(shellIndex(part.tris, loop, n));
      entry.n = n;
      const color = strakeColor(part);
      // Translucent, so the moulds and the misfit underneath stay readable.
      const mat = material(color, { transparent: true, opacity: 0.55, depthWrite: false, roughness: 0.6 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 2;
      group.add(mesh); entry.meshes.push(mesh);

      // Its edges and the station lines across it, exactly as on the cut
      // sheet - drawn on the outside face, the one you look at.
      const m = part.rungs, idx = [];
      for (let i = 0; i < loop.length; i++) idx.push(n + loop[i], n + loop[(i + 1) % loop.length]);
      for (let i = 0; i < m; i++) if (part.stations?.[i] != null) idx.push(n + i, n + m + i);
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', pos);
      lg.setIndex(idx);
      const lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
      lines.renderOrder = 3;
      group.add(lines);

      entry.fold = prepareFold(part.flat, part.target, part.tris);
      // Which way is outboard, settled once on the hull: the side of the
      // developed face that looks away from the boat's middle. The fold keeps
      // the panel's winding, so the same sign holds all the way from flat.
      {
        const P = new Float64Array(part.target.flatMap((q) => [q.x, q.y, q.z]));
        const N = vertexNormals(P, part.tris, n);
        const b = M.bounds, zc = (b.z0 + b.z1) / 2;
        let s = 0;
        part.target.forEach((q, k) => { s += N[k * 3 + 1] * q.y + N[k * 3 + 2] * (q.z - zc); });
        entry.thick = (part.thickness || 0) * (s >= 0 ? 1 : -1);
      }
      entry.color = new THREE.Color(color);
      const side = part.side === 'port' ? 1 : -1;
      entry.staging = stagingPose({
        x0: part.target[0].x - part.flat[0].u,
        y: side * (M.beam * 1.25),
        z: M.setupHeight + 0.01,
        side,
      });
      entry.lastT = null;
      setPanel(entry, 1);
      return entry;
    }

    if (part.kind === 'stick') {
      // Lumber along a path: four corners per point, swept into a closed bar.
      const R = part.rails, m = R.length;
      const P = new Float32Array(m * 4 * 3);
      R.forEach((r, i) => r.forEach((c, k) => P.set([c.x, c.y, c.z], (i * 4 + k) * 3)));
      const idx = [];
      for (let i = 0; i + 1 < m; i++) {
        for (let k = 0; k < 4; k++) {
          const a = i * 4 + k, b = i * 4 + ((k + 1) % 4), c = a + 4, d = b + 4;
          idx.push(a, b, d, a, d, c);
        }
      }
      idx.push(0, 1, 2, 0, 2, 3);
      const e = (m - 1) * 4;
      idx.push(e, e + 2, e + 1, e, e + 3, e + 2);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material(COLORS.outfit));
      group.add(mesh); entry.meshes.push(mesh);
      return entry;
    }

    if (part.kind === 'board') {
      // A flat plate in place, thickened towards `toward` (down, for a seat or knee).
      // A curved one (a deck piece) brings its own triangles and outline order.
      const tris = part.tris || THREE.ShapeUtils.triangulateShape(part.flat.map((q) => new THREE.Vector2(q.u, q.v)), []);
      const n = part.target.length;
      const P = new Float64Array(part.target.flatMap((q) => [q.x, q.y, q.z]));
      const N = vertexNormals(P, tris, n);
      const t = part.toward || { x: 0, y: 0, z: -1 };
      let s = 0;
      for (let k = 0; k < n; k++) s += N[k * 3] * t.x + N[k * 3 + 1] * t.y + N[k * 3 + 2] * t.z;
      const out = new Float32Array(2 * n * 3);
      thicken(P, tris, n, (part.thickness || 0.5) * (s >= 0 ? 1 : -1), out);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
      geo.setIndex(shellIndex(tris, part.loop || [...Array(n).keys()], n));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material(COLORS.outfit));
      group.add(mesh); entry.meshes.push(mesh);
      group.add(outlineLoop(part.loop ? part.loop.map((k) => part.target[k]) : part.target, 0xfff0d0));
      return entry;
    }

    if (part.kind === 'transom') {
      const contour = part.flat.map((q) => new THREE.Vector2(q.u, q.v));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      // Thickened inboard - forward, +x - from the face the planks land on.
      const n = part.target.length;
      const P = new Float64Array(part.target.flatMap((q) => [q.x, q.y, q.z]));
      const N = vertexNormals(P, tris, n);
      let s = 0;
      for (let k = 0; k < n; k++) s += N[k * 3];
      const out = new Float32Array(2 * n * 3);
      thicken(P, tris, n, (part.thickness || 0) * (s >= 0 ? 1 : -1), out);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
      geo.setIndex(shellIndex(tris, [...Array(n).keys()], n));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, material(COLORS.transom, { transparent: true, opacity: 0.85 }));
      group.add(mesh); entry.meshes.push(mesh);
      group.add(outlineLoop(part.target, 0xffe2b0));
      return entry;
    }

    // Moulds and backbone timbers: flat shapes with thickness, standing in a plane.
    const shape = new THREE.Shape(part.flat.map((q) => new THREE.Vector2(q.u, q.v)));
    const d = part.thickness || 0.5;
    const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
    geo.translate(0, 0, -d / 2);
    const mesh = new THREE.Mesh(geo, material(isMould(part) ? COLORS.mold
      : part.kind === 'post' ? COLORS.leg : COLORS.backbone,
      isMould(part) ? { transparent: true, opacity: 0.92 } : {}));
    mesh.matrixAutoUpdate = false;
    const dx = part.target[0].x - part.flat[0].u, dz = part.target[0].z - part.flat[0].v;
    if (isMould(part)) {
      // (u, v, w) on the mould -> (x + w, u, v + shift) on the boat.
      mesh.matrix.set(0, 0, 1, part.x, 1, 0, 0, 0, 0, 1, 0, part.target[0].z - part.flat[0].v, 0, 0, 0, 1);
    } else {
      // (u, v, w) on the timber -> (u + dx, -w, v + dz): the centreplane.
      mesh.matrix.set(1, 0, 0, dx, 0, 0, -1, 0, 0, 1, 0, dz, 0, 0, 0, 1);
    }
    group.add(mesh); entry.meshes.push(mesh);

    if (isMould(part)) {
      const legs = part.leftIn ? new THREE.Group() : group;
      for (const leg of part.legs || []) {
        const h = leg.z0 - leg.z1;
        const lw = Math.max(0.15, M.beam * 0.035);
        const lm = new THREE.Mesh(new THREE.BoxGeometry(lw, lw, h), material(COLORS.leg));
        lm.position.set(leg.x, leg.y, (leg.z0 + leg.z1) / 2);
        legs.add(lm);
      }
      if (legs !== group) entry.legs = legs;
      const keelZ = Math.min(...part.target.map((q) => q.z));
      const s = sprite(part.label, M.beam * 0.11);
      s.position.set(part.x, 0, keelZ - M.beam * 0.18);
      s.userData.label = true;
      group.add(s);
    }
    return entry;
  }

  function strakeColor(part) {
    if (part.region === 'bottom' && part.strake === 'bottom') return COLORS.bottom;
    if (part.strake === 'side') return COLORS.side;
    return COLORS.strake[part.order % COLORS.strake.length];
  }

  function outlineLoop(pts, color) {
    const g = new THREE.BufferGeometry().setFromPoints(pts.map((q) => new THREE.Vector3(q.x, q.y, q.z)));
    return new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color }));
  }

  function sprite(text, height) {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d');
    const fs = 48;
    ctx.font = `600 ${fs}px -apple-system, Segoe UI, sans-serif`;
    const w = Math.ceil(ctx.measureText(text).width) + 24;
    c.width = w; c.height = fs + 20;
    ctx.font = `600 ${fs}px -apple-system, Segoe UI, sans-serif`;
    ctx.fillStyle = 'rgba(11,14,19,.75)';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 12, c.height / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
    s.scale.set(height * (c.width / c.height), height, 1);
    s.renderOrder = 20;
    return s;
  }

  function makeOverlays() {
    // The traced lines, both sides - planks should lie on them.
    const cg = new THREE.Group();
    for (const c of M.curves) {
      for (const sg of [1, -1]) {
        const g = new THREE.BufferGeometry().setFromPoints(c.points.map((q) => new THREE.Vector3(q.x, sg * q.y, q.z)));
        cg.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: COLORS.curve, transparent: true, opacity: 0.7 })));
      }
    }
    overlays.curves = cg;
    hull.add(cg);
    // Butt joins, red where they line up with the plank next door.
    // A join sits exactly on a station line, which is already drawn in white,
    // and WebGL lines are one pixel whatever you ask for - so a join is a bar.
    const r = Math.max(0.05, M.beam * 0.012);
    for (const j of M.joins) {
      for (const sg of [1, -1]) {
        const a = new THREE.Vector3(j.a.x, sg * j.a.y, j.a.z), b = new THREE.Vector3(j.b.x, sg * j.b.y, j.b.z);
        const len = a.distanceTo(b);
        if (len < 1e-6) continue;
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8),
          new THREE.MeshBasicMaterial({ color: j.lined ? COLORS.lined : COLORS.join, depthTest: false }));
        bar.position.copy(a).add(b).multiplyScalar(0.5);
        bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        bar.renderOrder = 5;
        bar.userData = { strake: j.strake, side: sg > 0 ? 'port' : 'stbd' };
        overlays.joins.push(bar);
        hull.add(bar);
      }
    }
  }

  // ── animation state ──────────────────────────────────────────────────
  function setPanel(entry, t) {
    if (entry.lastT === t) return;
    entry.lastT = t;
    const P = foldPositions(entry.fold, t, entry.staging);
    const attr = entry.meshes[0].geometry.getAttribute('position');
    thicken(P, entry.part.tris, entry.n, entry.thick || 0, attr.array);
    attr.needsUpdate = true;
    entry.meshes[0].geometry.computeVertexNormals();
    entry.meshes[0].geometry.computeBoundingSphere();
  }

  function paint(entry) {
    const part = entry.part;
    const geo = entry.meshes[0].geometry;
    const col = geo.getAttribute('color');
    const m = part.rungs, n = entry.n;
    const vals = state.heat === 'twist' ? part.bayMisfit : state.heat === 'girth' ? part.girthShort : null;
    for (let i = 0; i < n; i++) {
      let c = entry.color;
      // Rungs first (edge A then B), then the tip, which takes the last rung's.
      // (A tail round a sternpost comes after the tip, and takes the first rung's.)
      if (vals) c = heatColor(vals[i < 2 * m ? i % m : i < 2 * m + (part.tip || 0) ? m - 1 : 0]);
      col.setXYZ(i, c.r, c.g, c.b);
      col.setXYZ(n + i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    entry.meshes[0].material.vertexColors = !!vals;
    entry.meshes[0].material.color.set(vals ? 0xffffff : entry.color);
    entry.meshes[0].material.needsUpdate = true;
  }

  // Green when it fits, through yellow at 1/16", to red at 1/8" and beyond.
  const heatColor = (v) => {
    const t = clamp01(v / 0.125);
    return new THREE.Color().setHSL((1 - t) * 0.33, 0.85, 0.5);
  };

  function stepProgress(k) { return clamp01(state.time - k); }

  function update(repaint = false) {
    if (!M) return;
    const steps = M.steps;
    const turnIdx = steps.findIndex((s) => s.turn);
    const turnT = turnIdx >= 0 ? ease(stepProgress(turnIdx)) : 0;

    // Turning over: the hull rotates about its own middle and lifts clear, the
    // jig stays where it is and fades away.
    const ang = Math.PI * (1 - turnT);
    const cw = new THREE.Vector3(pivot.x, 0, M.setupHeight - pivot.z + Math.sin(Math.PI * turnT) * lift);
    const mHull = new THREE.Matrix4().makeTranslation(cw.x, cw.y, cw.z)
      .multiply(new THREE.Matrix4().makeRotationX(ang))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
    hull.matrix.copy(mHull);
    const cw0 = new THREE.Vector3(pivot.x, 0, M.setupHeight - pivot.z);
    jig.matrix.copy(new THREE.Matrix4().makeTranslation(cw0.x, cw0.y, cw0.z)
      .multiply(new THREE.Matrix4().makeRotationX(Math.PI))
      .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z)));
    hull.matrixWorldNeedsUpdate = true; jig.matrixWorldNeedsUpdate = true;
    jig.visible = turnT < 0.999;
    jig.traverse((o) => {
      if (o.material && 'opacity' in o.material) {
        if (o.userData.baseOpacity == null) o.userData.baseOpacity = o.material.opacity;
        o.material.transparent = true;
        o.material.opacity = o.userData.baseOpacity * (1 - turnT);
      }
    });

    steps.forEach((step, k) => {
      const p = stepProgress(k);
      const J = step.parts.length;
      step.parts.forEach((id, j) => {
        const e = parts.get(id);
        if (!e) return;
        // Moulds go up one after another; both sides of a plank go on together.
        const stagger = e.part.kind === 'panel' ? 0 : (J > 1 ? (0.5 * j) / (J - 1) : 0);
        const local = e.part.kind === 'panel' ? p : clamp01((p - stagger) / 0.5);
        // A mould left in is gone once its frame is cut out of it.
        const cutK = e.part.cutAt ? steps.findIndex((q) => q.id === e.part.cutAt) : -1;
        const hidden = local <= 0
          || (state.oneSide && e.part.side === 'stbd')
          || (cutK >= 0 && stepProgress(cutK) > 0)
          || (!state.moulds && (isMould(e.part) || e.part.kind === 'post'));
        e.group.visible = !hidden;
        if (e.legs) e.legs.visible = local > 0 && state.moulds;
        if (hidden) return;

        if (e.part.kind === 'panel') {
          // Laid out on the bench first, then picked up and folded on.
          const t = ease(clamp01((local - 0.2) / 0.8));
          setPanel(e, t);
          e.group.position.copy(explodeOffset(e.part).multiplyScalar(state.explode * ease(local)));
        } else {
          const fly = flyOffset(e.part).multiplyScalar(1 - ease(local));
          e.group.position.copy(fly.add(explodeOffset(e.part).multiplyScalar(state.explode)));
        }
        e.group.traverse((o) => { if (o.userData.label) o.visible = state.labels; });
      });
    });

    if (repaint) for (const e of parts.values()) if (e.fold) paint(e);
    for (const e of parts.values()) {
      const sel = state.selected === e.part.id;
      for (const m of e.meshes) m.material.emissive?.set(sel ? 0x6a1238 : 0x000000);
    }

    if (overlays.curves) overlays.curves.visible = state.curves;
    // Water only once the boat is the right way up and off the strongback.
    if (water) water.visible = turnT >= 0.999 && state.explode < 0.02;
    for (const line of overlays.joins) {
      const k = steps.findIndex((s) => s.parts.some((id) => parts.get(id)?.part.strake === line.userData.strake));
      line.visible = state.joins && k >= 0 && stepProgress(k) >= 1 && state.explode < 0.02
        && !(state.oneSide && line.userData.side === 'stbd');
    }
    cb.onTime?.(state.time, currentStep());
  }

  function flyOffset(part) {
    // Boat coordinates, and the boat is upside down: -z is UP on the bench.
    const d = M.beam * 1.4;
    if (part.kind === 'transom') return new THREE.Vector3(-d, 0, -d * 0.4);
    if (part.kind === 'strongback' || part.kind === 'post') return new THREE.Vector3(0, 0, d * 0.6);
    // A frame is what is left of its mould: it does not fly in, it is just there.
    if (part.kind === 'frame') return new THREE.Vector3();
    // The outfit goes in once the hull is right way up: in from above.
    if (part.outfit) return new THREE.Vector3(0, 0, d);
    return new THREE.Vector3(0, 0, -d);
  }

  function explodeOffset(part) {
    const d = M.beam * 0.9;
    if (isMould(part) || part.kind === 'strongback' || part.kind === 'post') return new THREE.Vector3();
    if (part.kind === 'transom') return new THREE.Vector3(-d, 0, 0);
    if (part.outfit) return new THREE.Vector3(0, 0, d * 0.7);
    if (part.kind === 'backbone') {
      return part.key === 'stem' ? new THREE.Vector3(d, 0, 0) : new THREE.Vector3(0, 0, -d * (part.structure ? 1.6 : 0.8));
    }
    // Planks straight out from the hull's axis, the higher ones further.
    const c = part.target.reduce((a, q) => a.add(new THREE.Vector3(q.x, q.y, q.z)), new THREE.Vector3())
      .multiplyScalar(1 / part.target.length);
    const dir = new THREE.Vector3(0, c.y, c.z - pivot.z);
    if (dir.lengthSq() < 1e-9) dir.set(0, 0, -1);
    return dir.normalize().multiplyScalar(d * (1 + 0.35 * part.order));
  }

  function currentStep() {
    if (!M || !M.steps.length) return null;
    const k = Math.min(M.steps.length - 1, Math.max(0, Math.ceil(state.time) - 1));
    return { index: k, of: M.steps.length, ...M.steps[k] };
  }

  // ── picking and flying ───────────────────────────────────────────────
  const ray = new THREE.Raycaster();
  let down = null, lastPick = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1,
      -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const meshes = [...parts.values()].filter((p) => p.group.visible && isShown(p.group))
      .flatMap((p) => p.meshes);
    // The planks are see-through, so what is behind them can be seen and
    // should be pickable: clicking again in the same place goes one part
    // deeper (a frame behind a plank, a thwart behind a frame).
    const owner = (h) => { for (let o = h?.object; o; o = o.parent) if (o.userData.partId) return o.userData.partId; return null; };
    const ids = [...new Set(ray.intersectObjects(meshes, false).map(owner).filter(Boolean))];
    const again = lastPick && Math.hypot(e.clientX - lastPick.x, e.clientY - lastPick.y) <= 4;
    const k = again ? (ids.indexOf(lastPick.id) + 1) % Math.max(1, ids.length) : 0;
    let id = ids[k] ?? null;
    lastPick = id ? { x: e.clientX, y: e.clientY, id } : null;
    const hit = id ? ray.intersectObjects(meshes, false).find((h) => owner(h) === id) : null;
    if (pickFn) {
      if (!hit || !id) return;
      // Back into the boat's own coordinates: the part's group is where the
      // turn-over and the exploded view are applied, and inside it every
      // part is drawn where it sits on the boat.
      const local = parts.get(id).group.worldToLocal(hit.point.clone());
      pickFn({ at: { x: local.x, y: local.y, z: local.z }, part: id, partName: parts.get(id).part.name });
      return;
    }
    select(id);
    cb.onSelect?.(id ? parts.get(id).part : null);
  });
  const isShown = (o) => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true; };

  function select(id) {
    state.selected = id;
    update();
  }

  /**
   * The builder's notes, drawn where they were pinned: a dot and its number,
   * riding on the part they were pinned to so they turn over with it.
   */
  function setPins(pins = []) {
    for (const o of pinObjects) o.parent?.remove(o);
    pinObjects = [];
    if (!M) return;
    // Big enough to find on the whole boat; it is a note, not a measurement.
    const r = Math.max(0.15, M.beam * 0.04);
    pins.forEach((p, i) => {
      if (!p.at) return;
      const g = new THREE.Group();
      g.position.set(p.at.x, p.at.y, p.at.z);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12),
        new THREE.MeshBasicMaterial({ color: p.done ? COLORS.pinDone : COLORS.pin, depthTest: false }));
      ball.renderOrder = 11;
      g.add(ball);
      const s = sprite(`${i + 1}`, M.beam * 0.11);
      s.center.set(0.5, -0.35);              // sits just above the dot on screen
      g.add(s);
      (parts.get(p.part)?.group || hull).add(g);
      pinObjects.push(g);
    });
  }

  /** While set, a click on the boat reports where instead of selecting. */
  function setPickMode(fn) {
    pickFn = fn || null;
    renderer.domElement.style.cursor = pickFn ? 'crosshair' : '';
  }

  /** Point the camera at a place on the boat (boat coordinates). */
  function flyTo(at) {
    if (!M || !at) return;
    world.updateMatrixWorld(true);
    const local = new THREE.Vector3(at.x, at.y, at.z);
    marker.position.copy(local);
    marker.visible = true;
    const to = hull.localToWorld(local.clone());
    const dist = Math.max(M.beam * 2.2, 1);
    const dir = camera.position.clone().sub(controls.target).normalize();
    flight = {
      t0: performance.now(), dur: 700,
      fromT: controls.target.clone(), toT: to,
      fromP: camera.position.clone(), toP: to.clone().add(dir.multiplyScalar(dist)),
    };
  }

  // ── the loop ─────────────────────────────────────────────────────────
  let raf = 0, last = 0, running = false;
  function frame(now) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (state.playing && M) {
      state.time = Math.min(M.steps.length, state.time + dt * 0.45);
      if (state.time >= M.steps.length) state.playing = false;
      update();
    }
    if (flight) {
      const t = ease(clamp01((now - flight.t0) / flight.dur));
      controls.target.lerpVectors(flight.fromT, flight.toT, t);
      camera.position.lerpVectors(flight.fromP, flight.toP, t);
      if (t >= 1) flight = null;
    }
    if (marker && marker.visible) marker.material.opacity = 0.55 + 0.4 * Math.sin(now / 160);
    controls.update();
    renderer.render(scene, camera);
  }

  function resize() {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);

  return {
    setModel,
    start() { if (running) return; running = true; last = 0; resize(); raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); state.playing = false; },
    setTime(s) { state.time = Math.max(0, Math.min(M ? M.steps.length : 0, s)); update(); },
    getTime: () => state.time,
    play() { if (M && state.time >= M.steps.length) state.time = 0; state.playing = true; },
    pause() { state.playing = false; },
    get playing() { return state.playing; },
    setExplode(e) { state.explode = e; update(); },
    setOption(name, value) { state[name] = value; update(name === 'heat'); },
    select, flyTo, resize, setPins, setPickMode, setWater,
    /** Back to the whole boat. */
    home() {
      if (!home) return;
      marker.visible = false;
      flight = { t0: performance.now(), dur: 600, fromT: controls.target.clone(), toT: home.target.clone(),
                 fromP: camera.position.clone(), toP: home.position.clone() };
    },
    currentStep,
    dispose() { this.stop(); ro.disconnect(); clear(); renderer.dispose(); renderer.domElement.remove(); },
    // For the smoke test: every part in the model has something drawn for it.
    _parts: () => parts,
  };
}
