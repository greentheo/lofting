// Weights and centres: what each part weighs and where it sits (phase 4).
//
// Worked from the build model - every part already stands where it goes in
// the boat, in the boat's own coordinates - so the centre of gravity is found
// from the same placed parts the Build tab draws, not from a second guess at
// where things are. A part's weight is its volume times its density:
//
//   planks         the developed panel, area over its triangles on the hull,
//                  times the plank thickness: plywood
//   transom        its expanded outline, at the thickness drawn: plywood
//   backbone       keel, stem, hog and outer keel, outline times siding: timber
//   frames         moulds left in, once cut out: the mould stock, plywood
//   ply outfit     knees, floors, tank bulkheads and tops: plywood
//   lumber outfit  thwarts, gunwales, risers, floorboards, deck beams: timber
//   deck           its ply over its own triangles on the boat, like a plank
//
// The strongback, the moulds that come out and the stem post are building
// jigs, not boat, and weigh nothing here.
//
// Each part's centre is the centroid of its shape on the boat; a plate's
// thickness is small next to everything else and is not offset for. Glue,
// fastenings and paint are an allowance on top, spread like the wood.
//
// Units: inches, pounds, lb/ft^3 for densities.

const IN3_PER_FT3 = 1728;

export const DENSITY = { ply: 34, timber: 40, foam: 2 };

// Outfit boards glued up from the plank ply; any other board is lumber.
const PLY_FEATURES = new Set(['breasthook', 'quarterKnees', 'floors', 'buoyancy']);

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const crossV = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * Area and centroid of a flat polygon in 3D (any orientation, convex or not):
 * a fan of triangles from the first vertex, each signed against the
 * polygon's own normal, so the notches and re-entrant corners subtract.
 */
export function planeArea(pts) {
  if (!pts || pts.length < 3) return { area: 0, c: null };
  let n = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < pts.length; i++) n = addV(n, crossV(pts[i], pts[(i + 1) % pts.length]));
  const len = Math.hypot(n.x, n.y, n.z);
  if (len < 1e-12) return { area: 0, c: null };
  n = { x: n.x / len, y: n.y / len, z: n.z / len };
  const o = pts[0];
  let A = 0, cx = 0, cy = 0, cz = 0;
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = dot(crossV(sub(pts[i], o), sub(pts[i + 1], o)), n) / 2;
    A += a;
    cx += a * (o.x + pts[i].x + pts[i + 1].x) / 3;
    cy += a * (o.y + pts[i].y + pts[i + 1].y) / 3;
    cz += a * (o.z + pts[i].z + pts[i + 1].z) / 3;
  }
  if (Math.abs(A) < 1e-12) return { area: 0, c: null };
  return { area: Math.abs(A), c: { x: cx / A, y: cy / A, z: cz / A } };
}
function addV(a, b) { return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }; }

/** Area and centroid of a triangulated surface (a developed panel on the hull). */
export function surfaceArea(target, tris) {
  let A = 0, cx = 0, cy = 0, cz = 0;
  for (const [i, j, k] of tris) {
    const p = target[i], q = target[j], r = target[k];
    if (!p || !q || !r) continue;
    const c = crossV(sub(q, p), sub(r, p));
    const a = Math.hypot(c.x, c.y, c.z) / 2;
    A += a;
    cx += a * (p.x + q.x + r.x) / 3;
    cy += a * (p.y + q.y + r.y) / 3;
    cz += a * (p.z + q.z + r.z) / 3;
  }
  return A > 1e-12 ? { area: A, c: { x: cx / A, y: cy / A, z: cz / A } } : { area: 0, c: null };
}

/**
 * Volume and centroid of a stick swept through its cross-sections (rails):
 * each length between two rails is the mean of their areas times the distance
 * between their centres.
 */
export function railVolume(rails) {
  const secs = (rails || []).map((r) => planeArea(r)).filter((s) => s.c);
  let V = 0, cx = 0, cy = 0, cz = 0;
  for (let i = 0; i + 1 < secs.length; i++) {
    const a = secs[i], b = secs[i + 1];
    const d = Math.hypot(b.c.x - a.c.x, b.c.y - a.c.y, b.c.z - a.c.z);
    const v = ((a.area + b.area) / 2) * d;
    V += v;
    cx += v * (a.c.x + b.c.x) / 2;
    cy += v * (a.c.y + b.c.y) / 2;
    cz += v * (a.c.z + b.c.z) / 2;
  }
  return V > 1e-12 ? { volume: V, c: { x: cx / V, y: cy / V, z: cz / V } } : { volume: 0, c: null };
}

/** Which group a part's weight is reported under. */
function groupOf(part) {
  if (part.kind === 'panel' || part.kind === 'transom') return 'planking';
  if (part.kind === 'backbone') return 'backbone';
  if (part.kind === 'frame') return 'frames';
  if (part.feature === 'floors' || part.feature === 'floorboards') return 'floors';
  if (part.feature === 'buoyancy') return 'tanks';
  if (part.feature === 'thwarts') return 'seats';
  if (part.feature === 'deck') return 'deck';
  if (part.feature === 'rowing') return 'sheer';
  if (part.feature === 'rig') return 'rig';
  if (part.feature === 'propulsion' || part.feature === 'sprayRails') return 'motor';
  return 'sheer';                                          // gunwales, breasthook, quarter knees
}

export const GROUPS = {
  planking: 'planking and transom',
  backbone: 'keel, stem, hog and outer keel',
  frames: 'frames: moulds left in',
  floors: 'floors and floorboards',
  sheer: 'gunwales, breasthook, knees and oarlock pads',
  seats: 'thwarts and risers',
  tanks: 'buoyancy tanks',
  deck: 'deck, beams, carlins and coaming',
  rig: 'mast, spars, step and partner',
  motor: 'motor well, beds, battery box, spray rails',
  machinery: 'motor, batteries and fuel',
};

/**
 * One part's weight and where it is.
 * @param {{plyDensity, timberDensity, plyThickness}} opts
 * @returns {null | {id, name, group, material, volume, lb, x, y, z}}
 */
export function partMass(part, opts = {}) {
  if (part.gear) return null;                              // oars and fittings go with the crew's gear
  const ply = opts.plyDensity ?? DENSITY.ply, timber = opts.timberDensity ?? DENSITY.timber;
  let volume = 0, c = null, material = 'timber';
  if (part.kind === 'panel') {
    const s = surfaceArea(part.target, part.tris || []);
    const t = opts.plyThickness > 0 ? opts.plyThickness : part.thickness;
    volume = s.area * t; c = s.c; material = 'ply';
  } else if (part.kind === 'transom' || part.kind === 'frame' || part.kind === 'backbone'
             || (part.kind === 'board' && part.outfit)) {
    // A curved board (a deck piece, a coaming) carries its own triangles.
    const s = part.tris ? surfaceArea(part.target, part.tris) : planeArea(part.target);
    volume = s.area * (part.thickness || 0); c = s.c;
    material = part.material
      || (part.kind === 'backbone' || (part.kind === 'board' && !PLY_FEATURES.has(part.feature)) ? 'timber' : 'ply');
  } else if (part.kind === 'stick' && part.rails) {
    const s = railVolume(part.rails);
    volume = s.volume; c = s.c;
    if (part.material) material = part.material;
  } else {
    return null;                                           // jigs: strongback, moulds, stem post
  }
  if (!c || !(volume > 0)) return null;
  const density = material === 'ply' ? ply : timber;
  return { id: part.id, name: part.name, group: groupOf(part), material, volume,
           lb: (volume / IN3_PER_FT3) * density, x: c.x, y: c.y, z: c.z };
}

/** The centre of a set of weights. */
export function centreOf(items) {
  const W = items.reduce((s, q) => s + q.lb, 0);
  if (!(W > 0)) return { lb: 0, x: null, y: null, z: null };
  const m = (k) => items.reduce((s, q) => s + q.lb * q[k], 0) / W;
  return { lb: W, x: m('x'), y: m('y'), z: m('z') };
}

/**
 * The whole boat's weight and centre of gravity, from its build model.
 * @param {object} model  from buildModel
 * @param {{plyDensity, timberDensity, plyThickness, allowance}} opts
 */
export function boatMass(model, opts = {}) {
  const allowance = opts.allowance ?? 0.15;
  const items = model.parts.map((p) => partMass(p, opts)).filter(Boolean);
  // Foam-filled tanks: the foam is weight too, where the tank is.
  for (const t of model.sources?.outfit?.tanks || []) {
    if (!t.foam || !(t.volume > 0)) continue;
    items.push({ id: `foam-${t.key}`, name: `${t.name} foam`, group: 'tanks', material: 'foam',
                 volume: t.volume, lb: (t.volume / IN3_PER_FT3) * DENSITY.foam, x: t.cx, y: 0, z: t.cz, solid: false });
  }
  const groups = Object.keys(GROUPS).map((key) => {
    const mine = items.filter((q) => q.group === key);
    return mine.length ? { key, what: GROUPS[key], ...centreOf(mine) } : null;
  }).filter(Boolean);
  const wood = centreOf(items);
  // Machinery (a motor, batteries, fuel) weighs what it weighs: no allowance
  // for glue and paint on it.
  const machinery = (model.sources?.outfit?.machinery || []).map((m, i) => ({ id: `machinery-${i}`, group: 'machinery',
                                                                             material: 'machinery', volume: 0, solid: false, ...m }));
  const mLb = machinery.reduce((a, q) => a + q.lb, 0);
  if (machinery.length) {
    items.push(...machinery);
    groups.push({ key: 'machinery', what: GROUPS.machinery, ...centreOf(machinery) });
  }
  const total = wood.lb * (1 + allowance) + mLb;
  // The allowance is spread like the wood, so it does not move the wood's centre.
  const cg = machinery.length ? centreOf([{ lb: wood.lb * (1 + allowance), x: wood.x, y: wood.y, z: wood.z }, ...machinery]) : wood;
  return {
    items, groups, allowance,
    bare: wood.lb + mLb, total, machinery: mLb,
    cg: { x: cg.x, y: cg.y, z: cg.z },
  };
}
