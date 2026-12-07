// Project data model.
//
// A project is one sheet of plans. The sheet carries two views that between
// them give a full table of offsets:
//   profile     - the elevation. Curves read as HEIGHTS ABOVE BASELINE.
//   halfbreadth - the plan view. Curves read as HALF-BREADTHS FROM CENTRELINE.
// Stations live on the project, not the view: they are the same frames in both.

import { Calibration } from './geom.js';
import { DEFAULT_PLANK } from './defaults.js';

export const VIEW_TYPES = {
  profile: {
    label: 'Profile (elevation)',
    measure: 'Height above baseline',
    axis: 'Baseline',
    // How to recognise the right line on a lines plan, which is the thing the
    // app cannot do for you and the thing that goes wrong. A plan stacks its
    // views down one sheet and there are several long horizontal lines on it;
    // only one is this view's datum.
    find: 'the straight horizontal line the hull\'s heights are measured up from — '
        + 'usually drawn just under the keel, and often labelled BASE LINE or W.L. 0',
    check: 'A waterline called "W.L. 18" means 18 above THIS line. If the heights '
         + 'you get do not match the plan\'s own table, this is the line to look at.',
  },
  halfbreadth: {
    label: 'Half-breadth (plan)',
    measure: 'Half-breadth from centreline',
    axis: 'Centreline',
    find: 'the straight line running the length of the drawing that every curve '
        + 'converges into at the bow — the boat\'s own centreline, not the edge of '
        + 'the drawing and not the profile\'s baseline',
    check: 'At a stem every curve here runs INTO this line. If they all stop short '
         + 'of it by the same amount, this is the wrong line.',
  },
};

// Suggested curves for each view, matching how plans are normally drawn. These
// are suggestions, not a menu: the name field accepts anything, because plans
// label their lines however they please and a curve nobody can name is a curve
// nobody can trace.
//
// "Transom" appears in BOTH lists on purpose. It is the one curve that has to be
// traced twice - a raked transom is foreshortened in either view alone, and
// expanding it to its true shape needs the rake from the profile and the width
// from the plan.
export const CURVE_PRESETS = {
  profile: ['Sheer', 'Chine', 'Keel / rabbet', 'Stem', 'Transom', 'Spray rail',
            'Buttock 6', 'Buttock 12'],
  halfbreadth: ['Sheer', 'Chine', 'Transom', 'W.L. 12', 'W.L. 18', 'W.L. 24', 'W.L. 30',
                'W.L. 36', 'Deck edge'],
};

const PALETTE = ['#e8483f', '#2f9e6f', '#3b7dd8', '#d98b2b', '#9b59b6', '#12a4b8', '#d64b8a', '#7a8b3c'];

let idSeq = 1;
const nextId = (p) => `${p}${idSeq++}`;

export class Curve {
  constructor(data = {}) {
    this.id = data.id || nextId('c');
    this.name = data.name || 'Curve';
    this.viewId = data.viewId;
    this.points = (data.points || []).map((p) => [p[0], p[1]]);   // image pixels
    // The fixed offset this curve lies at, when it has one: a waterline's height
    // above the baseline, or a buttock's half-breadth off the centreline. Null
    // means "work it out from the name".
    this.plane = Number.isFinite(data.plane) ? data.plane : null;
    // Is this line a PLANK EDGE - a landing the hull turns a corner on? Null
    // means "work it out from the name", which covers chine, lap, land and
    // knuckle. Set it when the plan uses a word no rule would guess: the
    // Shellback's bottom edge is a land the garboard laps onto, and it is
    // labelled BOTTOM.
    this.landing = typeof data.landing === 'boolean' ? data.landing : null;
    // Is this line a TIMBER fastened to the hull rather than the hull's own
    // surface? An external keel is drawn on the profile like everything else,
    // but it is a piece of wood screwed to the outside of the bottom - and a
    // section that runs down to it would cut every mould to the wrong shape and
    // develop the bottom panel around a keel that is not there.
    this.structure = data.structure === true;
    this.color = data.color || PALETTE[0];
    this.visible = data.visible !== false;
    this.include = data.include !== false;   // appears in the offsets table
  }
  get closed() { return false; }
  toJSON() {
    return { id: this.id, name: this.name, viewId: this.viewId, plane: this.plane,
             landing: this.landing, structure: this.structure,
             points: this.points, color: this.color, visible: this.visible, include: this.include };
  }
}

export class View {
  constructor(data = {}) {
    this.id = data.id || nextId('v');
    this.type = data.type || 'profile';
    this.name = data.name || VIEW_TYPES[this.type].label;
    this.calibration = new Calibration(data.calibration || {});
  }
  get measureLabel() { return VIEW_TYPES[this.type].measure; }
  get axisLabel() { return VIEW_TYPES[this.type].axis; }
  toJSON() {
    return { id: this.id, type: this.type, name: this.name, calibration: this.calibration.toJSON() };
  }
}

export class Project {
  constructor(data = {}) {
    this.name = data.name || 'Untitled plan';
    this.imageDataUrl = data.imageDataUrl || null;
    this.imageName = data.imageName || '';
    this.stations = data.stations || [];          // [{name, x}] x in inches along the axis
    this.views = (data.views || defaultViews()).map((v) => new View(v));
    this.curves = (data.curves || []).map((c) => new Curve(c));
    this.mask = { threshold: 160, adaptive: false, ...(data.mask || {}) };
    this.snap = { enabled: true, radius: 8, ...(data.snap || {}) };
    this.output = { unitMode: 'fie', scale: 1, extrapolate: 0.5,
                    plankThickness: DEFAULT_PLANK, mirrorSections: false, dxfUnits: 'in',
                    bottomStrakes: 1, sideStrakes: 1, lap: 0, lapEdge: 'upper', sheetLength: 96, sheetWidth: 48,
                    partsOff: [], loftGrid: 6, paper: 'letter', rotations: 4, backboneThickness: 0.75, setupHeight: null,
                    ...(data.output || {}) };
    this.spacingChain = data.spacingChain || '';
    // A hull stretched from another (derive.js): its factors and its parent's name.
    this.derived = data.derived || null;
    // The builder's own notes, pinned to a place on the boat in the Build tab:
    // [{id, at: {x, y, z}, part, note, created}], boat coordinates.
    this.pins = (data.pins || []).map((p) => ({ ...p, at: { ...p.at } }));
    // The outfit, as switched on in the Outfit tab: [{type, enabled, params}].
    // Only what was chosen is saved; the parts are worked out from the hull.
    this.features = (data.features || []).map((f) => ({ ...f, params: JSON.parse(JSON.stringify(f.params || {})) }));
    // Keep generated ids from colliding with ids restored from a saved file.
    for (const o of [...this.views, ...this.curves]) {
      const n = Number(String(o.id).slice(1));
      if (Number.isFinite(n) && n >= idSeq) idSeq = n + 1;
    }
  }

  view(id) { return this.views.find((v) => v.id === id) || null; }
  curvesFor(viewId) { return this.curves.filter((c) => c.viewId === viewId); }

  addCurve(viewId, name) {
    const used = this.curvesFor(viewId).length;
    const c = new Curve({ viewId, name, color: PALETTE[used % PALETTE.length] });
    this.curves.push(c);
    return c;
  }

  removeCurve(id) {
    const i = this.curves.findIndex((c) => c.id === id);
    if (i >= 0) this.curves.splice(i, 1);
  }

  /** Stations kept sorted along the axis; names stay attached to their position. */
  setStations(list) {
    this.stations = list.filter((s) => Number.isFinite(s.x)).sort((a, b) => a.x - b.x);
  }

  toJSON() {
    return {
      version: 1, name: this.name,
      imageDataUrl: this.imageDataUrl, imageName: this.imageName,
      stations: this.stations, views: this.views.map((v) => v.toJSON()),
      curves: this.curves.map((c) => c.toJSON()),
      mask: this.mask, snap: this.snap, output: this.output, spacingChain: this.spacingChain,
      pins: this.pins, features: this.features, ...(this.derived ? { derived: this.derived } : {}),
    };
  }
}

function defaultViews() {
  return [
    { type: 'profile', name: 'Profile (elevation)' },
    { type: 'halfbreadth', name: 'Half-breadth (plan)' },
  ];
}
