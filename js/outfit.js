// Outfitting: the rest of the boat, worked out from the hull.
//
// Phase 1 of DESIGN-SPEC.md: gunwales (inwale and outwale), the breasthook,
// quarter knees, thwarts and the risers they sit on. Each feature is switched
// on in project.features with a few numbers, and everything else comes from
// the hull (hullquery.js) - change the hull and the outfit follows.
//
// Every part is made IN PLACE first, in the boat's coordinates, against the
// inside of the planking; then it is put out the same pipeline as the hull:
//   sheet  plywood parts (knees, breasthook) - nested, in the DXF and PDF
//   stock  lumber pieces (inwales, risers, thwarts) - the stock list
//   model  the parts in 3D, with the points that should touch the planking,
//          which fitcheck measures against the planks themselves
//
// Sizes a builder buys or sits on (lumber sections, seat height) are real
// inches and do not scale with the boat. Positions along the boat do.

import { hullQuery } from './hullquery.js';
import { DEFAULT_PLANK } from './defaults.js';

export const FEATURES = {
  frames: {
    name: 'Frames: moulds left in',
    note: 'The moulds the hull is planked over stay in the boat. They are cut with joggles - a step '
      + 'at every lap - so each plank bears on them all round, and marked with cut-out lines you '
      + 'saw to by hand once the hull is planked: a ring inside the planking, a floor across the keel '
      + 'and a knee at the sheer, with notches where the inwale and risers cross.',
    defaults: () => ({ joggles: true, ring: 2, floor: 4, knee: 3, thickness: 0.75, moulds: {} }),
    fields: [
      { key: 'joggles', label: 'Joggles at the laps', kind: 'bool' },
      { key: 'ring', label: 'Frame width inside the planking', kind: 'length' },
      { key: 'floor', label: 'Floor depth above the keel', kind: 'length' },
      { key: 'knee', label: 'Knee at the sheer', kind: 'length' },
      { key: 'thickness', label: 'Mould stock thickness', kind: 'length' },
    ],
    why: { ring: '2″ of ¾″ ply is a usual sawn-frame width for a 12–16′ boat',
           floor: 'a floor about twice the frame width ties the two sides across the keel',
           thickness: '¾″ ply, for moulds that stay in' },
  },
  sawnFrames: {
    name: 'Sawn frames, fitted to the planked shell',
    note: 'Frames between the moulds, fitted once the boat is planked: each is the shell\'s own section '
      + 'where it goes, joggled to the laps, cut out to a ring with a floor across the keel and a knee at '
      + 'the sheer. The way a færing is framed; on any lapstrake boat they stiffen the bays between moulds. '
      + 'Cut from ply glued up to the thickness, or sawn from grown timber to the pattern.',
    defaults: () => ({ at: [], ring: 1.75, floor: 4, knee: 3, thickness: 0.75 }),
    fields: [
      { key: 'at', label: 'Where, along the boat from station 0 (blank: midway between moulds)', kind: 'list',
        blank: 'midway between moulds' },
      { key: 'ring', label: 'Frame width inside the planking', kind: 'length' },
      { key: 'floor', label: 'Floor depth above the keel', kind: 'length' },
      { key: 'knee', label: 'Knee at the sheer', kind: 'length' },
      { key: 'thickness', label: 'Thickness (sided)', kind: 'length' },
    ],
    why: { ring: '1¾″ is a usual sided-and-moulded size for a 16–20′ lapstrake boat' },
  },
  floors: {
    name: 'Floors',
    note: 'A timber across the keel at each station, tying the two sides of the bottom together and '
      + 'carrying the floorboards. Sits on the hog, fitted (joggled) to the planks, level on top, '
      + 'with a limber hole each side of the hog so bilge water drains. Glued up from the plank ply. '
      + 'Where a mould stays in as a frame, the frame is the floor there.',
    defaults: () => ({ height: 3, min: 1.5, thickness: 0.75, limber: 0.75, stations: {} }),
    fields: [
      { key: 'height', label: 'Top above the hog, where it is lowest', kind: 'length' },
      { key: 'min', label: 'Shallowest floor worth having', kind: 'length' },
      { key: 'thickness', label: 'Thickness (glued up from the plank ply)', kind: 'length' },
      { key: 'limber', label: 'Limber holes', kind: 'length' },
    ],
    why: { height: 'about 3″ keeps the floorboards out of the bilge water in a small boat' },
  },
  floorboards: {
    name: 'Floorboards',
    note: 'Slats laid fore and aft on the floors, gapped to drain, cleated together underneath into '
      + 'one panel a side that lifts out for bailing and cleaning.',
    defaults: () => ({ width: 3.5, thick: 0.75, gap: 0.5, clearance: 1, overhang: 4 }),
    fields: [
      { key: 'width', label: 'Slat width', kind: 'length' },
      { key: 'thick', label: 'Slat thickness', kind: 'length' },
      { key: 'gap', label: 'Gap between slats', kind: 'length' },
      { key: 'clearance', label: 'Clear of the planking by', kind: 'length' },
      { key: 'overhang', label: 'Past the end floors by', kind: 'length' },
    ],
    why: { width: 'a 1×4', gap: 'wide enough to drain and dry' },
  },
  gunwales: {
    name: 'Gunwales: inwale and outwale',
    note: 'A strip along the sheer inside the planking (inwale) and outside it (outwale). '
      + 'Laminated from thin strips so they take the bend.',
    defaults: () => ({ inwale: true, outwale: true, inwaleW: 0.75, inwaleH: 1, outwaleW: 0.75,
                       outwaleH: 1, layers: 2 }),
    fields: [
      { key: 'inwale', label: 'Inwale', kind: 'bool' },
      { key: 'outwale', label: 'Outwale', kind: 'bool' },
      { key: 'inwaleW', label: 'Inwale thickness (athwartships)', kind: 'length' },
      { key: 'inwaleH', label: 'Inwale depth', kind: 'length' },
      { key: 'outwaleW', label: 'Outwale thickness', kind: 'length' },
      { key: 'outwaleH', label: 'Outwale depth', kind: 'length' },
      { key: 'layers', label: 'Laminated in strips', kind: 'int', min: 1, max: 6 },
    ],
    why: { inwaleW: '¾ × 1″ is usual on a 12–16′ dinghy', layers: 'two strips take a sheer bend that one stick would not' },
  },
  breasthook: {
    name: 'Breasthook',
    note: 'The knee across the bow at the sheer, tying the two sides to the stem. The inwales butt into it.',
    defaults: () => ({ arm: 12, thickness: 0.75 }),
    fields: [
      { key: 'arm', label: 'Arm length along the sheer', kind: 'length' },
      { key: 'thickness', label: 'Thickness (glued up from the plank ply)', kind: 'length' },
    ],
  },
  quarterKnees: {
    name: 'Quarter knees',
    note: 'A knee in each corner where the sheer meets the transom. The inwales butt into them.',
    defaults: () => ({ arm: 8, thickness: 0.75 }),
    fields: [
      { key: 'arm', label: 'Arm length', kind: 'length' },
      { key: 'thickness', label: 'Thickness (glued up from the plank ply)', kind: 'length' },
    ],
  },
  thwarts: {
    name: 'Thwarts and risers',
    note: 'Seats across the boat, resting on a riser along each side.',
    defaults: () => ({ seats: [{ name: 'Centre thwart', x: null, height: 9 }], width: 7.25, thick: 0.75,
                       riser: true, riserW: 0.75, riserH: 1.5, riserRun: 12 }),
    fields: [
      { key: 'width', label: 'Thwart width (fore and aft)', kind: 'length' },
      { key: 'thick', label: 'Thwart thickness', kind: 'length' },
      { key: 'riser', label: 'Risers', kind: 'bool' },
      { key: 'riserW', label: 'Riser thickness', kind: 'length' },
      { key: 'riserH', label: 'Riser depth', kind: 'length' },
      { key: 'riserRun', label: 'Riser runs past the end thwarts by', kind: 'length' },
    ],
    why: { height: '9″ above the inside of the keel is a common rowing height', width: 'a 1×8 board' },
  },
  buoyancy: {
    name: 'Buoyancy tanks',
    note: 'The ends of the boat closed off and sealed: a stern tank under the stern sheets, a bow tank '
      + 'forward. Each is a bulkhead at a station (the frame, where a mould stays in) and a flat top at '
      + 'seat height. The Float tab checks them swamped and capsized.',
    defaults: () => ({ foam: false, thickness: 0.5, ports: true, port: 6,
                       tanks: [{ name: 'Stern tank', end: 'aft', station: null, height: 9 },
                               { name: 'Bow tank', end: 'fore', station: null, height: 9 }] }),
    fields: [
      { key: 'thickness', label: 'Bulkheads and tops (glued up from the plank ply)', kind: 'length' },
      { key: 'foam', label: 'Filled with foam instead of sealed air', kind: 'bool' },
      { key: 'ports', label: 'A screw-in inspection port in each top', kind: 'bool' },
      { key: 'port', label: 'Port size (the hole)', kind: 'length' },
    ],
    why: { foam: 'foam cannot leak, but weighs about 2 lb a cubic foot and is hard to dry out behind',
           port: 'a 6″ screw-in deck plate takes a hand and a sponge, and seals with its O-ring' },
  },
  deck: {
    name: 'Deck and coaming',
    note: 'A foredeck over the bow and a side deck along each gunwale, plywood on cambered beams, with a '
      + 'coaming round the cockpit to keep the water out when she heels. The foredeck is two halves meeting '
      + 'on a king plank; the side decks\' inner edge sits on a carlin, and the coaming stands against it. '
      + 'The locker under the foredeck stays open aft, so there is no hatch. The Float tab floods her over '
      + 'the coaming instead of the gunwale.',
    defaults: () => ({ fore: true, foreTo: null, side: true, width: 5, aft: false, aftTo: null, camber: 0.375,
                       plyThickness: 0.25, layers: 1, beamSpacing: 12, beamDepth: 1.5, beamThick: 0.75, carlinW: 0.75,
                       carlinH: 1.5, carlinLayers: 2, king: 2.5, coaming: 2.5, coamingLayers: 2 }),
    fields: [
      { key: 'fore', label: 'Foredeck', kind: 'bool' },
      { key: 'side', label: 'Side decks', kind: 'bool' },
      { key: 'aft', label: 'Aft deck', kind: 'bool' },
      { key: 'width', label: 'Side deck width', kind: 'length' },
      { key: 'camber', label: 'Camber, per foot of width', kind: 'length' },
      { key: 'plyThickness', label: 'Deck ply thickness', kind: 'length' },
      { key: 'layers', label: 'Deck ply layers', kind: 'int', min: 1, max: 4 },
      { key: 'beamSpacing', label: 'Beams at most this far apart', kind: 'length' },
      { key: 'beamDepth', label: 'Beam depth', kind: 'length' },
      { key: 'beamThick', label: 'Beam thickness (fore and aft)', kind: 'length' },
      { key: 'carlinW', label: 'Carlin thickness', kind: 'length' },
      { key: 'carlinH', label: 'Carlin depth', kind: 'length' },
      { key: 'carlinLayers', label: 'Carlin laminated in strips', kind: 'int', min: 1, max: 6 },
      { key: 'king', label: 'King plank width', kind: 'length' },
      { key: 'coaming', label: 'Coaming height above the deck', kind: 'length' },
      { key: 'coamingLayers', label: 'Coaming, layers of the deck ply', kind: 'int', min: 1, max: 4 },
    ],
    why: { width: 'about 5″ is a hand-hold and a place to sit out on a 12–16′ boat',
           camber: '⅜″ a foot sheds water and stiffens the ply; ¼″ is flatter to sit on',
           plyThickness: '¼″ (6 mm) marine ply spans beams a foot apart and bends to the camber; it nests on its own sheets',
           beamSpacing: 'a foot apart carries ¼″ ply underfoot',
           coamingLayers: 'two layers of ¼″ bend round the cockpit easier than one ½″',
           coaming: '2–3″ turns the spray and keeps the deck\'s water out of the boat' },
  },
  rowing: {
    name: 'Oarlocks and oars',
    note: 'Oarlock sockets in hardwood pads on the gunwale (or the side deck), aft of the rowing thwart, '
      + 'and the oars to suit the spread between them - by the old rule that the inboard is about 7/25 of '
      + 'the oar. The pad is as deep as it takes to bring the oarlock to a comfortable height over the seat.',
    defaults: () => ({ seat: 0, aft: 12, padLen: 8, padH: null, throat: 7, overlap: 2, make: false }),
    fields: [
      { key: 'aft', label: 'Oarlock aft of the thwart\'s aft edge', kind: 'length' },
      { key: 'throat', label: 'Oarlock above the seat', kind: 'length' },
      { key: 'padLen', label: 'Pad length', kind: 'length' },
      { key: 'overlap', label: 'Oar handles overlap by', kind: 'length' },
      { key: 'make', label: 'Make the oars (2×4 blanks) instead of buying them', kind: 'bool' },
    ],
    why: { aft: '9–12″ is usual: a forearm behind the seat',
           throat: 'about 7″ (6–9″ works) clears the knees on the recovery and keeps the blade buried',
           overlap: 'an inch or two, so one hand passes over the other' },
  },
  rig: {
    name: 'Sailing rig',
    note: 'A gaff mainsail on an unstayed mast that lifts out: the mast in a step on the hog and through a partner '
      + 'at the sheer (a thwart, if one is in its way), with the boom and gaff on jaws, every spar short enough to '
      + 'stow in the boat. The sail area comes from the sail area / displacement ratio on the boat loaded; the '
      + 'mast goes where the sail\'s centre of effort leads the hull\'s centre of lateral resistance.',
    defaults: () => ({ sail: 'gaff', sad: 18, area: null, lead: 0.08, mastX: null, crew: 200, boomAbove: 18,
                       mastDia: null, partnerT: 1.5, board: true, rudder: true }),
    fields: [
      { key: 'sad', label: 'Sail area / displacement (SA/D)', kind: 'number' },
      { key: 'area', label: 'Sail area, ft² (blank: from SA/D)', kind: 'number', blank: true },
      { key: 'lead', label: 'Lead, fraction of the waterline length', kind: 'number' },
      { key: 'crew', label: 'Crew aboard, lb, for the sizing', kind: 'number' },
      { key: 'boomAbove', label: 'Boom above the sheer', kind: 'length' },
      { key: 'partnerT', label: 'Partner thickness', kind: 'length' },
      { key: 'board', label: 'Daggerboard and trunk', kind: 'bool' },
      { key: 'rudder', label: 'Kick-up rudder and tiller', kind: 'bool' },
    ],
    why: { sad: '15–16 is gentle, about 18 a lively small boat, 20 and up a racing dinghy',
           lead: 'CE ahead of CLR by 5–15% of the waterline; less for a single sail. More lead, less weather helm',
           boomAbove: 'about 18″ clears a head ducking under it from the thwart' },
  },
  propulsion: {
    name: 'Motor: an outboard, or an inboard electric',
    note: 'An OUTBOARD on the transom: the transom cut down to the shaft length (a notch, marked on the cut transom) '
      + 'and a self-draining motor well inside it, a bulkhead and a floor. Or an INBOARD ELECTRIC: a motor on two beds, '
      + 'its shaft down through a shaft log in the bottom to a propeller under the hull, a rudder hung on the transom '
      + 'behind it, and a battery box. Motor, batteries and fuel are weighed in the Float tab, which works out the '
      + 'speed (planing, or the electric\'s range) and the Coast Guard horsepower and weight rules.',
    defaults: () => ({ kind: 'outboard', hp: 25, shaft: 20, remote: false, well: true, wellLength: 18, wellDepth: 6,
                       notch: 26, fuel: 6, motorLb: null,
                       kw: 4, kwh: 5, motorX: null, batteryX: null, prop: 10, bed: 3 }),
    fields: [
      { key: 'kind', label: 'Motor', kind: 'choice', options: [['outboard', 'outboard on the transom'], ['electric', 'inboard electric']] },
      { key: 'hp', label: 'Outboard horsepower', kind: 'number' },
      { key: 'shaft', label: 'Outboard shaft (transom height)', kind: 'length' },
      { key: 'remote', label: 'Remote (wheel) steering', kind: 'bool' },
      { key: 'well', label: 'Motor well inside the transom', kind: 'bool' },
      { key: 'wellLength', label: 'Motor well length', kind: 'length' },
      { key: 'notch', label: 'Transom notch width', kind: 'length' },
      { key: 'fuel', label: 'Fuel, gallons', kind: 'number' },
      { key: 'motorLb', label: 'Motor weight, lb', kind: 'number', blank: true },
      { key: 'kw', label: 'Electric motor, kW', kind: 'number' },
      { key: 'kwh', label: 'Battery, kWh', kind: 'number' },
      { key: 'motorX', label: 'Electric motor, inches forward of the transom', kind: 'number', blank: true },
      { key: 'batteryX', label: 'Battery box, inches forward of the transom', kind: 'number', blank: true },
      { key: 'prop', label: 'Propeller diameter', kind: 'length' },
    ],
    why: { shaft: '15″ short, 20″ long, 25″ extra-long: the transom height the motor is made for',
           hp: 'within the Coast Guard horsepower rule for her length and transom width (the Float tab works it out)',
           remote: 'a wheel and cables: the rule allows more power with it on a transom of 20″ or more',
           wellLength: '16–20″ clears the motor\'s powerhead as it tilts',
           kw: '2–6 kW pushes a 16′ hull at displacement speed; it will not plane',
           kwh: 'LiFePO4 about 18 lb a kWh; use about 80% of it',
           motorX: 'blank: forward enough for a 10° shaft angle',
           batteryX: 'blank: right aft, behind the motor, where her weight wants to be; the Float tab says where it would level her' },
  },
  sprayRails: {
    name: 'Spray rails',
    note: 'A strip along each chine outside, from the stem aft: it throws the bow wave down and out instead of up the '
      + 'topsides, and gives the chine a hard edge to release the water when planing.',
    defaults: () => ({ to: null, w: 1, h: 1 }),
    fields: [
      { key: 'to', label: 'Runs aft to, inches forward of the transom', kind: 'number', blank: true },
      { key: 'w', label: 'Width (out from the side)', kind: 'length' },
      { key: 'h', label: 'Depth (down the side)', kind: 'length' },
    ],
    why: { to: 'two-thirds of the length aft from the stem is usual; blank stops it a third of the way from the transom' },
  },
};

export const FEATURE_ORDER = ['frames', 'sawnFrames', 'floors', 'floorboards', 'gunwales', 'breasthook', 'quarterKnees', 'thwarts',
  'buoyancy', 'deck', 'rowing', 'rig', 'propulsion', 'sprayRails'];

/** The feature of a type in a project, with its defaults filled in, or null if off. */
export function featureParams(project, type) {
  const f = (project.features || []).find((q) => q.type === type);
  if (!f || f.enabled === false) return null;
  return { ...FEATURES[type].defaults(), ...(f.params || {}) };
}

// ─── geometry helpers ───────────────────────────────────────────────────

const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const mul = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return mul(a, 1 / l); };
const mirror = (p) => ({ x: p.x, y: -p.y, z: p.z });
const pathLength = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z) : 0), 0);

/** The sharpest bend in plan along a path: radius from three points at a time. */
export function tightestPlanBend(pts) {
  let worst = { radius: Infinity, at: null };
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const ab = Math.hypot(b.x - a.x, b.y - a.y), bc = Math.hypot(c.x - b.x, c.y - b.y);
    const ca = Math.hypot(a.x - c.x, a.y - c.y);
    const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    if (area2 < 1e-12) continue;
    const r = (ab * bc * ca) / (2 * area2);
    if (r < worst.radius) worst = { radius: r, at: b };
  }
  return worst;
}

// Cold-bending a strip of softwood: a radius of about 50 times its thickness is
// a common rule of thumb; tighter wants thinner strips, or steam.
export const BEND_RATIO = 50;

/**
 * A stick laid against the side: at each path point, the section's four
 * corners, starting with the top corner on the planking and the bottom one.
 * `inboard` false lays it outside the planking (an outwale).
 */
function stickRails(hq, path, W, H, inboard = true) {
  return path.map((c) => {
    const side = hq.sideAt(c.x, c.z - Math.min(H, 1) / 2);
    const d = { x: 0, y: side.dy, z: side.dz };              // down the side
    const n = { x: 0, y: side.dz, z: -side.dy };             // square to it, inboard
    const into = inboard ? n : mul(n, -1);
    const c1 = add(c, mul(d, H));
    return [c, c1, add(c1, mul(into, W)), add(c, mul(into, W))];
  });
}

/** The inboard direction in plan at a sheer point: square to the sheer. */
function inboardInPlan(hq, x) {
  const s = hq.sheerSlope(x);
  const l = Math.hypot(1, s);
  return { x: s / l, y: -1 / l, z: 0 };
}

/**
 * A flat plate's outline put into its own plane: flat (u, v) for cutting and
 * the same points on the boat. The plane is through `origin`, spanned by eu
 * and ev; every point is projected onto it, and how far a point had to move
 * is reported - a sheer that does not lie flat at the bow shows up there.
 */
function plate(points3d, origin, eu, ev) {
  const n = norm(cross(eu, ev));
  let off = 0;
  const flat = [], target = [];
  for (const p of points3d) {
    const r = sub(p, origin);
    off = Math.max(off, Math.abs(dot(r, n)));
    const u = dot(r, eu), v = dot(r, ev);
    flat.push({ u, v });
    target.push(add(origin, add(mul(eu, u), mul(ev, v))));
  }
  return { flat, target, normal: n, offPlane: off };
}

const DOWN = { x: 0, y: 0, z: -1 };

// ─── the features ───────────────────────────────────────────────────────

function gunwales(hq, p, ctx, ends) {
  const out = emptyResult();
  const x0 = ends.aft, x1 = ends.fore;
  for (const [key, inb, W, H] of [['inwale', true, p.inwaleW, p.inwaleH], ['outwale', false, p.outwaleW, p.outwaleH]]) {
    if (!p[key]) continue;
    const name = key === 'inwale' ? 'Inwale' : 'Outwale';
    // The outwale runs the whole sheer, outside the planking; the inwale stops
    // at the knees it butts into.
    const [a, b] = inb ? [x0, x1] : [hq.xMin + 0.25, hq.xMax - 0.25];
    let path = hq.sheerBetween(a, b, 2);
    if (!inb) {
      path = path.map((c) => {
        const side = hq.sideAt(c.x, c.z - 0.5);
        return add(c, mul({ x: 0, y: -side.dz, z: side.dy }, hq.plank));
      });
    }
    const rails = stickRails(hq, path, W, H, inb);
    const len = pathLength(path);
    const bend = tightestPlanBend(path);
    const strip = W / Math.max(1, p.layers);
    for (const [side, f] of [['port', (q) => q], ['stbd', mirror]]) {
      out.model.push({
        id: `outfit-${key}-${side}`, kind: 'stick', outfit: true, feature: 'gunwales', step: 'gunwales',
        name: `${name} (${side === 'port' ? 'port' : 'starboard'})`, side,
        rails: rails.map((r) => r.map(f)),
        contacts: inb ? rails.filter((_, i) => i % 3 === 0 && i > 0 && i < rails.length - 1).flatMap((r) => [r[0], r[1]]) : [],
        notes: [`${p.layers} strips ${fmtIn(strip)} × ${fmtIn(H)}, ${fmtIn(len)} long`],
        weight: { t: W, w: H, length: len },
      });
    }
    out.stock.push({ name: `${name} strip`, t: strip, w: H, length: len + 2, qty: 2 * Math.max(1, p.layers),
                     group: 'gunwales',
                     note: `${p.layers} strips a side, glued up in place along the sheer` });
    // Bent in plan across its thin dimension: one strip's thickness decides it.
    if (bend.radius / strip < BEND_RATIO && Number.isFinite(bend.radius)) {
      const need = Math.ceil(W / (bend.radius / BEND_RATIO));
      out.findings.push({
        check: 'bend', level: 'warn', size: strip - bend.radius / BEND_RATIO,
        title: `The ${key} is bent tighter than ${fmtIn(strip)} strips like`,
        text: `Its tightest bend in plan is a ${fmtIn(bend.radius)} radius, ${(bend.radius / strip).toFixed(0)} times `
          + `the strip thickness. About ${BEND_RATIO}× is the usual limit for cold-bending softwood; `
          + `${need} strips of ${fmtIn(W / need)} would take it.`,
        at: bend.at, parts: [`outfit-${key}-port`, `outfit-${key}-stbd`],
        data: { feature: 'gunwales', key: 'layers', value: need },
      });
    }
  }
  return out;
}

function breasthook(hq, p, ctx, W) {
  const out = emptyResult();
  const xa = hq.sheerWalk(p.arm * 1, 'fore');
  const tip = hq.sheerAt(hq.xMax);
  const A = hq.sheerAt(xa);
  const along = hq.sheerBetween(xa, hq.xMax, 1.5);
  const inb = inboardInPlan(hq, xa);
  const Ain = add(A, mul(inb, W));
  // The aft edge: a curve forward between the inwale ends, the classic hollow.
  const depth = 0.35 * (hq.xMax - xa);
  const arc = Array.from({ length: 11 }, (_, i) => {
    const t = i / 10, y = Ain.y * (1 - 2 * t);
    return { x: Ain.x + depth * (1 - (y / Ain.y) ** 2), y, z: Ain.z };
  });
  const stbd = along.slice().reverse().map(mirror);
  // Port runs aft-to-forward to the stem, starboard back again; where the two
  // meet on the centreline the point is there once, not twice.
  if (Math.abs(stbd[0].y - along[along.length - 1].y) < 1e-6) stbd.shift();
  const pts = [...along, ...stbd, mirror(Ain), ...arc.slice(1, -1).reverse(), Ain];
  const M = { x: A.x, y: 0, z: A.z };
  const eu = { x: 0, y: 1, z: 0 };
  const ev = norm({ x: tip.x - M.x, y: 0, z: tip.z - M.z });
  const pl = plate(pts, M, eu, ev);
  const layers = Math.max(1, Math.round(p.thickness / ctx.ply));
  out.sheet.push(sheetPart('outfit-breasthook', 'Breasthook', pl.flat, layers, ctx,
    `glue up ${layers} layer${layers > 1 ? 's' : ''} of ${fmtIn(ctx.ply)} ply${glued(layers, ctx.ply, p.thickness)}; inwales butt into the arm ends`));
  out.model.push({
    id: 'outfit-breasthook', kind: 'board', outfit: true, feature: 'breasthook', step: 'knees',
    name: 'Breasthook', flat: pl.flat, target: pl.target, thickness: layers * ctx.ply, toward: DOWN, side: null,
    contacts: along.filter((_, i) => i % 2 === 0),
    notes: [`${layers} × ${fmtIn(ctx.ply)} ply`],
  });
  if (pl.offPlane > 0.125) {
    out.findings.push({
      check: 'outfit', level: 'note', size: pl.offPlane,
      title: `The sheer is ${fmtIn(pl.offPlane)} out of flat across the breasthook`,
      text: 'The sheer rises towards the stem, so a flat breasthook meets it on a slight twist. '
        + 'Fit it a little proud and plane it down to the sheer.',
      at: A, parts: ['outfit-breasthook'],
    });
  }
  return { out, end: xa };
}

function quarterKnees(hq, p, ctx, W) {
  const out = emptyResult();
  if (!hq.aft) {
    out.findings.push({ check: 'outfit', level: 'note', size: 0, title: 'No transom, so no quarter knees',
      text: 'A double-ender has no transom corners; the inwales run to the sternpost instead.', at: hq.sheerAt(hq.xMin), parts: [] });
    return { out, end: hq.xMin };
  }
  const T = hq.sheerAt(hq.xMin);
  const xb = hq.sheerWalk(p.arm, 'aft');
  const B = hq.sheerAt(xb);
  const Bin = add(B, mul(inboardInPlan(hq, xb), W));
  const C = { x: T.x, y: Math.max(0, T.y - p.arm), z: T.z };
  // The inner edge hollowed in towards the corner, one smooth curve.
  const ctl = add(T, mul(sub(mul(add(Bin, C), 0.5), T), 0.35));
  const curve = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8, s = 1 - t;
    return { x: s * s * Bin.x + 2 * s * t * ctl.x + t * t * C.x,
             y: s * s * Bin.y + 2 * s * t * ctl.y + t * t * C.y, z: T.z };
  });
  const along = hq.sheerBetween(T.x, xb, 1.5);
  const pts = [...along, ...curve];
  // Plane through the corner and the two arm tips; points dropped onto it.
  const eu = norm(sub(C, T));
  const n0 = norm(cross(sub(B, T), sub(C, T)));
  const n = n0.z < 0 ? mul(n0, -1) : n0;
  const ev = norm(cross(n, eu));
  const pl = plate(pts.map((q) => ({ ...q, z: T.z - (n.x * (q.x - T.x) + n.y * (q.y - T.y)) / n.z })), T, eu, ev);
  const layers = Math.max(1, Math.round(p.thickness / ctx.ply));
  out.sheet.push(sheetPart('outfit-quarter-knee', 'Quarter knee', pl.flat, 2 * layers, ctx,
    `glue up ${layers} layer${layers > 1 ? 's' : ''} each${glued(layers, ctx.ply, p.thickness)}; cut half face-down for starboard`));
  for (const [side, f] of [['port', (q) => q], ['stbd', mirror]]) {
    out.model.push({
      id: `outfit-quarter-knee-${side}`, kind: 'board', outfit: true, feature: 'quarterKnees', step: 'knees',
      name: `Quarter knee (${side === 'port' ? 'port' : 'starboard'})`, side,
      flat: pl.flat, target: pl.target.map(f), thickness: layers * ctx.ply, toward: DOWN,
      contacts: side === 'port' ? along.filter((_, i) => i % 2 === 0) : [],
      notes: [`${layers} × ${fmtIn(ctx.ply)} ply`],
    });
  }
  return { out, end: xb };
}

function thwarts(hq, p, ctx) {
  const out = emptyResult();
  const seats = (p.seats || []).map((s, i) => {
    const x = Number.isFinite(s.x) ? s.x : (hq.xMin + hq.xMax) / 2;
    const zTop = hq.keelAt(x) + s.height;
    return { ...s, i, x, zTop, zBot: zTop - p.thick };
  });
  for (const s of seats) {
    const id = `outfit-thwart-${s.i}`;
    const sheer = hq.sheerAt(s.x);
    const below = sheer.z - s.zTop;
    if (below < 2) {
      out.findings.push({
        check: 'outfit', level: below < 0 ? 'error' : 'warn', size: Math.max(0, 2 - below),
        title: below < 0 ? `${s.name} is above the sheer` : `${s.name} is only ${fmtIn(below)} below the sheer`,
        text: `Its top is ${fmtIn(s.height)} above the inside of the keel. Lower it, or move it where the boat is deeper.`,
        at: { x: s.x, y: 0, z: s.zTop }, parts: [id],
      });
    }
    const xa = s.x - p.width / 2, xf = s.x + p.width / 2;
    const ba = hq.breadthAt(xa, s.zBot), bf = hq.breadthAt(xf, s.zBot);
    const ta = hq.breadthAt(xa, s.zTop), tf = hq.breadthAt(xf, s.zTop);
    if ([ba, bf, ta, tf].some((v) => v == null)) {
      out.findings.push({ check: 'outfit', level: 'error', size: 1, title: `${s.name} is outside the boat`,
        text: 'At its position and height part of it is past the end of the hull. Move it inboard.',
        at: { x: s.x, y: 0, z: s.zTop }, parts: [] });
      continue;
    }
    const flat = [{ u: -ba, v: 0 }, { u: ba, v: 0 }, { u: bf, v: p.width }, { u: -bf, v: p.width }];
    const bevel = (Math.atan2(((ta - ba) + (tf - bf)) / 2, p.thick) * 180) / Math.PI;
    out.model.push({
      id, kind: 'board', outfit: true, feature: 'thwarts', step: 'thwarts', name: s.name, side: null,
      // The share of the crew who sit here, when the seats say (a tandem canoe's two seats, not its yoke).
      ...(Number.isFinite(s.crew) ? { crew: s.crew } : {}),
      flat, target: flat.map((q) => ({ x: xa + q.v, y: q.u, z: s.zTop })), thickness: p.thick, toward: DOWN,
      // Where its ends meet the planking, bevelled: bottom and top corners.
      contacts: [{ x: xa, y: ba, z: s.zBot }, { x: xf, y: bf, z: s.zBot },
                 { x: xa, y: ta, z: s.zTop }, { x: xf, y: tf, z: s.zTop }],
      notes: [`top ${fmtIn(s.height)} above the keel`, `ends bevelled ${bevel.toFixed(0)}°`],
      weight: { t: p.thick, w: p.width, length: 2 * Math.max(ta, tf) },
    });
    out.stock.push({ name: s.name, t: p.thick, w: p.width, length: 2 * Math.max(ta, tf), qty: 1, group: 'thwarts',
      cut: { aft: 2 * ba, fore: 2 * bf, bevelDeg: bevel },
      note: 'cut to the bottom-face lengths, ends bevelled so the top face is longer' });
  }

  if (p.riser && seats.length) {
    const sorted = seats.slice().sort((a, b) => a.x - b.x);
    const offs = sorted.map((s) => ({ x: s.x, o: hq.sheerAt(s.x).z - s.zBot }));
    const offAt = (x) => {
      if (x <= offs[0].x) return offs[0].o;
      for (let i = 0; i + 1 < offs.length; i++) {
        if (x <= offs[i + 1].x) return offs[i].o + ((x - offs[i].x) / (offs[i + 1].x - offs[i].x)) * (offs[i + 1].o - offs[i].o);
      }
      return offs[offs.length - 1].o;
    };
    // Parallel to the sheer, at the thwarts' undersides: the line a builder
    // springs a batten to.
    const x0 = Math.max(hq.xMin + 1, sorted[0].x - p.width / 2 - p.riserRun);
    const x1 = Math.min(hq.xMax - 1, sorted[sorted.length - 1].x + p.width / 2 + p.riserRun);
    const n = Math.max(2, Math.ceil((x1 - x0) / 2) + 1);
    const path = [];
    for (let i = 0; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / (n - 1);
      const z = hq.sheerAt(x).z - offAt(x);
      const y = hq.breadthAt(x, z);
      if (y != null) path.push({ x, y, z });
    }
    if (path.length >= 2) {
      const rails = stickRails(hq, path, p.riserW, p.riserH, true);
      const len = pathLength(path);
      for (const [side, f] of [['port', (q) => q], ['stbd', mirror]]) {
        out.model.push({
          id: `outfit-riser-${side}`, kind: 'stick', outfit: true, feature: 'thwarts', step: 'risers',
          name: `Riser (${side === 'port' ? 'port' : 'starboard'})`, side,
          rails: rails.map((r) => r.map(f)),
          contacts: side === 'port' ? rails.filter((_, i) => i % 3 === 0 && i > 0 && i < rails.length - 1).flatMap((r) => [r[0], r[1]]) : [],
          notes: [`${fmtIn(p.riserW)} × ${fmtIn(p.riserH)}, ${fmtIn(len)} long`],
          weight: { t: p.riserW, w: p.riserH, length: len },
        });
      }
      out.stock.push({ name: 'Riser', t: p.riserW, w: p.riserH, length: len + 2, qty: 2, group: 'thwarts',
                       note: 'one a side, top edge on the thwart undersides' });
      const bend = tightestPlanBend(path);
      if (bend.radius / p.riserW < BEND_RATIO) {
        out.findings.push({ check: 'bend', level: 'warn', size: p.riserW - bend.radius / BEND_RATIO,
          title: `The risers are bent tighter than ${fmtIn(p.riserW)} stock likes`,
          text: `Tightest bend ${fmtIn(bend.radius)} radius; about ${BEND_RATIO}× the thickness is the usual limit. `
            + 'Laminate them from two thinner strips.',
          at: bend.at, parts: ['outfit-riser-port', 'outfit-riser-stbd'] });
      }
    }
  }
  return out;
}

// ─── the whole outfit ───────────────────────────────────────────────────

function emptyResult() { return { sheet: [], stock: [], model: [], findings: [] }; }

function sheetPart(id, name, flat, qty, ctx, note) {
  const us = flat.map((q) => q.u), vs = flat.map((q) => q.v);
  const minU = Math.min(...us), minV = Math.min(...vs);
  return {
    id, kind: 'outfit', name, qty,
    outline: flat.map((q) => ({ u: q.u - minU, v: q.v - minV })),
    length: Math.max(...us) - minU, width: Math.max(...vs) - minV,
    note, marks: [],
  };
}

/** What a glue-up comes to, said only when the plank ply does not make the thickness asked for. */
const glued = (n, ply, want) => (Math.abs(n * ply - want) > 1e-6 ? ` = ${fmtIn(n * ply)} (${fmtIn(want)} asked; nearest in this ply)` : '');

const fmtIn = (v) => `${(Math.round(v * 16) / 16).toString()}″`;

/**
 * @param {object} project
 * @param {Array} planked   the planking sections (mould line)
 * @param {{scale, plankThickness, plankShown}} settings
 * @returns {{sheet, stock, model, findings, features}}
 */
export function buildOutfit(project, planked, settings = {}) {
  const on = (t) => featureParams(project, t);
  const all = emptyResult();
  const features = FEATURE_ORDER.filter((t) => on(t));
  if (!features.length || !planked?.length) return { ...all, features };
  const scale = settings.scale || 1;
  const plankShown = settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK * scale;
  const hq = hullQuery(planked, { plankShown });
  // Knees and the breasthook are glued up from the same ply as the planks, so
  // they nest on the same sheets.
  const ctx = { ply: settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK, scale };
  const merge = (r) => { for (const k of Object.keys(all)) all[k].push(...r[k]); };

  const g = on('gunwales');
  const W = g && g.inwale ? g.inwaleW : 0;
  const ends = { aft: hq.xMin + 0.25, fore: hq.sheerWhereBreadth(Math.max(1.5, 3 * (W || 0.75)), 'fore') ?? hq.xMax - 2 };
  const bh = on('breasthook');
  if (bh) { const r = breasthook(hq, bh, ctx, W); merge(r.out); ends.fore = r.end; }
  const qk = on('quarterKnees');
  if (qk) { const r = quarterKnees(hq, qk, ctx, W); merge(r.out); ends.aft = r.end; }
  if (g) merge(gunwales(hq, g, ctx, ends));
  const th = on('thwarts');
  if (th) merge(thwarts(hq, th, ctx));
  return { ...all, features, hq, ends };
}
