// The virtual build: every part the package cuts, put back where it goes.
//
// One model, many renderers - the same rule that made the PDF and the zip
// agree. This file knows nothing about three.js. It turns a project into a list
// of parts, each carrying the shape AS CUT and the same vertices ON THE BOAT,
// plus the order they go on in. The viewer draws it; fitcheck.js measures it;
// the tests check it in node.
//
// Coordinates are the boat's: x fore and aft (forward is +x), y half-breadth
// (+y is port), z height above the baseline, all in scaled inches - the size
// you are building, the same numbers as the cut sheets.
//
// The one property everything depends on: flat[i] and target[i] are the SAME
// physical point. Most of that was already true inside the planking code - the
// developed strip keeps its rungs in the order of the 3D landing curves it was
// unrolled from - it just used to be thrown away.

import { prepareSections, collectParts } from './cadexport.js';
import { endSections } from './transom.js';
import { backboneParts } from './backbone.js';
import { stationLabel, stemPostText } from './setup.js';
import { formatLength, slug } from './units.js';
import { usableStock } from './nesting.js';
import { stripTriangles } from './fold.js';
import { mouldFull, frameFull } from './frames.js';
import { featureParams } from './outfit.js';
import { DEFAULT_PLANK } from './defaults.js';


const SIDES = [{ side: 'port', sign: 1 }, { side: 'stbd', sign: -1 }];

/**
 * The strip's triangles, with its last one swapped for a fan round the tip:
 * (A[m-1], B[m-2], P1), (P1, B[m-2], P2) ... (Pk, B[m-2], B[m-1]). Each
 * shares an edge with the one before, so the panel still folds as one chain.
 */
export function tipTriangles(m, k, t = 0) {
  const tris = stripTriangles(m);
  if (m < 2) return tris;
  if (k) {
    tris.pop();
    const hub = m + m - 2;
    let prev = m - 1;
    for (let j = 0; j < k; j++) { tris.push([prev, hub, 2 * m + j]); prev = 2 * m + j; }
    tris.push([prev, hub, 2 * m - 1]);
  }
  // Round a sternpost: the first bay across the other diagonal, (A0, B1, A1),
  // and a fan from B1 round the tail points to B0 - the tail's points follow
  // the tip's in the vertex list.
  if (t) {
    tris.splice(0, 2);
    const hub = m + 1, fan = [];
    let prev = 0;
    for (let j = 0; j < t; j++) { fan.push([prev, hub, 2 * m + k + j]); prev = 2 * m + k + j; }
    fan.push([prev, hub, m]);
    tris.unshift(...fan.reverse(), [0, hub, 1]);
  }
  return tris;
}

/**
 * The build settings a project is saved with - the same ones the CAD tab
 * exports with, so the Guide, the package and the Build tab all check the boat
 * that will actually be cut.
 */
export function settingsFrom(project) {
  const o = project.output;
  return {
    scale: o.scale || 1,
    plankThickness: o.plankThickness || 0,
    mirror: !!o.mirrorSections,
    bottomStrakes: o.bottomStrakes || 1,
    sideStrakes: o.sideStrakes || 1,
    lap: o.lap || 0,
    lapEdge: o.lapEdge || 'upper',
    sheetLength: o.sheetLength || 96,
    sheetWidth: o.sheetWidth || 48,
    rotations: o.rotations ?? 4,
    backboneThickness: o.backboneThickness ?? 0.75,
    setupHeight: Number.isFinite(o.setupHeight) ? o.setupHeight : undefined,
    staggerJoins: !!o.staggerJoins,
    scarfJoins: !!o.scarfJoins,
  };
}

/**
 * @param {object} project
 * @param {object} opts  the same settings the CAD tab exports with
 * @returns {{parts, steps, curves, setup, bounds, sources, settings}}
 */
export function buildModel(project, opts = {}) {
  const settings = {
    scale: project.output.scale || 1, plankThickness: 0, mirror: false,
    bottomStrakes: 1, sideStrakes: 1, lap: 0, lapEdge: 'upper',
    sheetLength: 96, sheetWidth: 48, backboneThickness: 0.75, ...opts,
  };
  const scale = settings.scale;

  // Exactly what the package cuts. The model is not allowed its own idea of
  // the boat: if the 3D view and the cut sheets were built by different code,
  // a fit in 3D would prove nothing about the plywood.
  const { planking, transom, setup, planked, outfit, frames, sawn } = collectParts(project, settings);
  const half = prepareSections(project, { ...settings, mirror: false });
  const ends = endSections(project, { scale, plankThickness: settings.plankThickness });

  const parts = [];
  const H = setup.setupHeight;

  // ── the strongback ───────────────────────────────────────────────────
  const stations = half.sections;
  const xs = stations.map((s) => s.x);
  const allY = stations.flatMap((s) => s.points.map((p) => p.y));
  const beam = Math.max(1, ...allY);
  const spanLo = Math.min(...xs, ends.aft ? ends.aft.x : Infinity);
  const spanHi = Math.max(...xs, ends.forward ? ends.forward.x : -Infinity);
  if (stations.length) {
    const over = Math.max(2 * scale, (spanHi - spanLo) * 0.04);
    parts.push({
      id: 'strongback', kind: 'strongback', name: 'Strongback',
      notes: [`baseline set ${H.toFixed(2)}" above it`],
      // Built upside down, so in the boat's own coordinates the strongback is
      // ABOVE the hull: its top face is the plane z = H.
      box: { x0: spanLo - over, x1: spanHi + over, y0: -Math.max(1.5 * scale, beam * 0.12),
             y1: Math.max(1.5 * scale, beam * 0.12), z0: H, z1: H + Math.max(2 * scale, beam * 0.15) },
      marks: stations.map((s) => ({ x: s.x, label: stationLabel(s.station) })),
      side: null,
    });
  }

  // ── the moulds ───────────────────────────────────────────────────────
  const rows = new Map(setup.rows.map((r) => [String(r.station), r]));
  const moldThickness = Math.max(0.1, 0.75 * scale);
  // A mould switched off in the Parts list is not cut, so it is not stood up.
  const off = new Set(project.output.partsOff || []);
  for (const s of stations) {
    const pts = s.points;
    if (pts.length < 2 || off.has(`mold-${slug(s.station)}`)) continue;
    const topV = Math.max(...pts.map((p) => p.z));
    const last = pts[pts.length - 1];
    const right = pts.map((p) => ({ u: p.y, v: p.z }));
    const left = pts.slice().reverse().filter((p) => Math.abs(p.y) > 1e-9)
      .map((p) => ({ u: -p.y, v: p.z }));
    // A mould that stays in is cut with its joggles, so it stands up with them.
    const fr = frames?.frames.get(String(s.station));
    const outline = fr ? mouldFull(fr) : dedupe([...right, { u: last.y, v: topV }, { u: -last.y, v: topV }, ...left]);

    // A mould stands where its LEGS put it, not where its shape says. The leg
    // length is worked out by the setup table, the shape by the section and
    // the plank offset - two separate calculations, and the model builds what
    // the instructions say so that any disagreement between them shows.
    const row = rows.get(String(s.station));
    const shift = row ? row.sheerZ - topV : 0;
    parts.push({
      id: `mold-${slug(s.station)}`, kind: 'mold', name: `Mold ${s.station}`,
      label: stationLabel(s.station), station: s.station, x: s.x,
      notes: row ? [`leg ${row.legLength.toFixed(2)}" to strongback`] : [],
      flat: outline,
      target: outline.map((q) => ({ x: s.x, y: q.u, z: q.v + shift })),
      thickness: moldThickness,
      topV, shift,
      sheer: { y: last.y, z: last.z + shift },
      legs: row ? [1, -1].map((sg) => ({ x: s.x, y: sg * last.y * 0.85, z0: H, z1: topV + shift })) : [],
      side: null,
      ...(fr ? { leftIn: true, cutAt: 'frames' } : {}),
    });
    // Once the hull is turned over, the middle comes out to the marked line.
    if (fr) {
      const flat = frameFull(fr);
      parts.push({
        id: `frame-${slug(s.station)}`, kind: 'frame', name: `Frame ${s.station}`,
        label: stationLabel(s.station), station: s.station, x: s.x,
        notes: [fr.cut.length ? `cut out: ${fr.note}` : fr.note,
                ...(fr.notches.length ? [`notched for ${fr.notches.map((q) => q.name.toLowerCase()).join(' and ')}`] : [])],
        flat, target: flat.map((q) => ({ x: s.x, y: q.u, z: q.v + shift })),
        thickness: Math.max(0.1, (frames && featureParams(project, 'frames')?.thickness || 0.75) * scale),
        notches: fr.notches, cut: fr.cut, shift, side: null,
      });
    }
  }

  // ── sawn frames: fitted to the planked shell, where they go ──────────
  for (const [k, f] of sawn?.frames || []) {
    const flat = frameFull(f);
    parts.push({
      id: `frame-sawn-${k.toLowerCase()}`, kind: 'frame', sawn: true, name: `Sawn frame ${k}`,
      label: k, station: k, x: f.x,
      notes: [`fitted to the planked shell: ${f.note}`,
              ...(f.notches.length ? [`notched for ${f.notches.map((q) => q.name.toLowerCase()).join(' and ')}`] : [])],
      flat, target: flat.map((q) => ({ x: f.x, y: q.u, z: q.v })),
      thickness: Math.max(0.1, (featureParams(project, 'sawnFrames')?.thickness || 0.75) * scale),
      notches: f.notches, cut: f.cut, shift: 0, side: null,
    });
  }

  // ── the stem post ────────────────────────────────────────────────────
  // Stood on the strongback from the LENGTHS the setup table gives, not from
  // the stem: fitcheck then measures whether the stem head really lands on it.
  const post = setup.post;
  if (post && post.aft > 0 && post.fore > 0) {
    const corners = [
      { x: post.xa, z: H }, { x: post.xf, z: H },
      { x: post.xf, z: H - post.fore }, { x: post.xa, z: H - post.aft },
    ];
    const z0 = Math.min(...corners.map((q) => q.z));
    parts.push({
      id: 'stem-post', kind: 'post', name: 'Stem post',
      notes: [stemPostText(post, (v) => formatLength(v, project.output.unitMode))],
      flat: corners.map((q) => ({ u: q.x - post.xa, v: q.z - z0 })),
      target: corners.map((q) => ({ x: q.x, y: 0, z: q.z })),
      thickness: post.siding,
      // The cut end, aft corner then forward: what the stem head sits on.
      end: [corners[3], corners[2]],
      side: null,
    });
  }

  // ── the backbone ─────────────────────────────────────────────────────
  const timbers = backboneParts(project, {
    scale, thickness: settings.backboneThickness ?? 0.75,
    maxLength: usableStock(settings).length,
  });
  const siding = Math.max(0.15, (settings.backboneThickness ?? 0.75) * scale * 1.5);
  for (const timber of timbers) {
    timber.pieces.forEach((piece, i) => {
      if (!piece.at) return;
      const name = timber.pieces.length > 1 ? `${timber.name} ${String.fromCharCode(65 + i)}` : timber.name;
      parts.push({
        id: `backbone-${timber.key}-${i}`, kind: 'backbone',
        key: timber.key, structure: timber.key.startsWith('structure-'),
        name, notes: [`stations ${piece.fromStation}-${piece.toStation}`],
        flat: piece.outline,
        target: piece.outline.map((q) => ({ x: q.u + piece.at.x, y: 0, z: q.v + piece.at.z })),
        thickness: siding,
        marks: piece.marks,
        side: null,
      });
    });
  }

  // ── the transom ──────────────────────────────────────────────────────
  if (transom && transom.points && transom.points.length >= 2 && transom.outline.length >= 3) {
    const k = transom.points;
    // The expanded outline runs up the starboard side reversed, then up port:
    // the same points, so the 3D position of each is known exactly.
    const target = [
      ...k.slice().reverse().map((p) => ({ x: p.x, y: -p.y, z: p.z })),
      ...k.map((p) => ({ x: p.x, y: p.y, z: p.z })),
    ];
    parts.push({
      id: 'transom', kind: 'transom', name: 'Transom (expanded)',
      notes: [`raked ${transom.rakeDeg.toFixed(1)} deg`, transom.how || ''].filter(Boolean),
      flat: transom.outline, target,
      // No transom stock is asked for, so it is drawn the backbone's
      // thickness, inboard of the expanded face - the face the planks land on.
      thickness: settings.backboneThickness > 0 ? settings.backboneThickness : 0.75 * scale,
      side: null,
    });
  }

  // ── the planks ───────────────────────────────────────────────────────
  // The panels are developed on the INSIDE of the planking - the mould line -
  // so the plank's thickness lies outboard of them, out to the hull's lines.
  // With no thickness set the lines are taken as the mould line too, and a
  // nominal half inch (DEFAULT_PLANK) is drawn so there is something to see.
  const plankShown = settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK * scale;
  const strakes = planking ? planking.strakes : [];
  const stationNames = planking ? planking.stations : [];
  const panels = planking ? planking.panels : [];
  const joins = [];
  strakes.forEach((s, order) => {
    const mine = panels.filter((p) => p.strake === s.name && p.range);
    for (const p of mine) {
      const [r0, r1] = p.range;
      const m = r1 - r0 + 1;
      if (m < 2) continue;
      // The piece that reaches the stem ends in a curve, not a rung: its
      // tip points follow the two edges, and the last triangle of the strip
      // becomes a fan round them (see developStrip).
      const tip = r1 === s.edges[0].length - 1 && p.tip?.length && s.tip?.length === p.tip.length ? p.tip : [];
      const tail = r0 === 0 && p.tail?.length && s.tail?.length === p.tail.length ? p.tail : [];
      const flat = [...p.edgeA, ...p.edgeB, ...tip, ...tail].map((q) => ({ u: q.u, v: q.v }));
      const tris = tipTriangles(m, tip.length, tail.length);
      // The panel's boundary, once round: lower edge, the tip, upper edge back,
      // the tail (round a sternpost) down to where it started.
      const loop = [...Array(m).keys(), ...tip.map((_, j) => 2 * m + j),
                    ...Array.from({ length: m }, (_, i) => 2 * m - 1 - i),
                    ...tail.map((_, j) => 2 * m + tip.length + tail.length - 1 - j)];
      // Only the real stations get a line across the panel; the rungs between
      // them are there to fair it.
      const rungStations = stationNames.slice(r0, r1 + 1)
        .map((n, i) => (planking.real?.[r0 + i] === false ? null : n));
      const perBay = s.perBay || [];
      for (const { side, sign } of SIDES) {
        const edge = (e) => s.edges[e].slice(r0, r1 + 1).map((q) => ({ x: q.x, y: sign * q.y, z: q.z }));
        parts.push({
          id: `panel-${slug(p.name)}-${side}`, kind: 'panel',
          name: `Panel ${p.name}`, strake: s.name, order, region: s.region,
          piece: p.piece, of: p.of, range: [r0, r1], rungs: m,
          stations: rungStations,
          notes: [(p.from && p.to ? `${p.from} to ${p.to}` : ''),
                  `stations ${p.fromStation}–${p.toStation}`, side === 'port' ? 'port' : 'starboard']
            .filter(Boolean),
          flat, target: [...edge(0), ...edge(1), ...(tip.length ? s.tip : []), ...(tail.length ? s.tail : [])]
            .map((q, k) => (k < 2 * m ? q : { x: q.x, y: sign * q.y, z: q.z })),
          tris, loop, tip: tip.length, tail: tail.length,
          thickness: plankShown, nominal: !(settings.plankThickness > 0),
          // Per rung, so the misfit can be painted where it is.
          bayMisfit: Array.from({ length: m }, (_, i) => {
            const g = r0 + i;
            return Math.max(perBay[g - 1] ?? 0, perBay[g] ?? 0);
          }),
          girthShort: Array.from({ length: m }, (_, i) => {
            const r = s.rungs?.[r0 + i];
            return r ? Math.max(0, r.girth - r.chord) : 0;
          }),
          side,
        });
      }
      if (p.joinAt != null) joins.push({ strake: s.name, order, rung: p.joinAt, station: stationNames[p.joinAt] });
    }
  });

  // A butt in one plank on the same station as a butt in the plank next to it.
  for (const j of joins) {
    // Scarfed, a join is as strong as the plank: lined up, it is no hinge.
    j.scarfed = !!settings.scarfJoins;
    j.lined = !j.scarfed && joins.some((o) => Math.abs(o.order - j.order) === 1 && o.rung === j.rung);
    const s = strakes[j.order];
    j.a = s.edges[0][j.rung];
    j.b = s.edges[1][j.rung];
  }

  // ── the outfit ───────────────────────────────────────────────────────
  // Made in place by outfit.js, against the same planking sections. Added
  // after the hull is turned over, the way it is built.
  for (const q of outfit?.model || []) parts.push(q);

  // ── the timeline ─────────────────────────────────────────────────────
  const ids = (pred) => parts.filter(pred).map((p) => p.id);
  const steps = [];
  const push = (id, title, list, extra = {}) => { if (list.length || extra.always) steps.push({ id, title, parts: list, ...extra }); };
  push('strongback', 'Strongback, with the stations marked', ids((p) => p.kind === 'strongback'));
  push('moulds', 'Moulds stood up at their stations, on their legs', ids((p) => p.kind === 'mold'));
  push('post', 'Stem post on the strongback, to hold the stem head', ids((p) => p.kind === 'post'));
  push('backbone', 'Backbone: stem, hog and transom', ids((p) => (p.kind === 'backbone' && !p.structure)
    || p.kind === 'transom'));
  strakes.forEach((s, order) => {
    const list = ids((p) => p.kind === 'panel' && p.order === order);
    const pretty = s.name === 'bottom' || s.name === 'side' ? s.name : `"${s.name}"`;
    push(`plank-${slug(s.name)}`, `Plank ${order + 1}: the ${pretty} plank, port and starboard`, list);
  });
  push('structure', 'Outer keel / skeg', ids((p) => p.kind === 'backbone' && p.structure));
  push('spray', 'Spray rails along the chines, while she is upside down', ids((p) => p.outfit && p.step === 'spray'));
  push('turn', frames ? 'Turned over, the moulds staying in' : 'Off the moulds and turned over', [], { always: true, turn: true });
  push('frames', 'Moulds cut out to the marked lines: frames', ids((p) => p.kind === 'frame' && !p.sawn));
  push('sawn-frames', 'Sawn frames fitted between the moulds, to the planked shell', ids((p) => p.kind === 'frame' && p.sawn));
  push('floors', 'Floors across the keel, level on top', ids((p) => p.outfit && p.step === 'floors'));
  push('knees', 'Breasthook and quarter knees', ids((p) => p.outfit && p.step === 'knees'));
  push('gunwales', 'Inwales and outwales, laminated along the sheer', ids((p) => p.outfit && p.step === 'gunwales'));
  push('risers', 'Risers along each side', ids((p) => p.outfit && p.step === 'risers'));
  push('thwarts', 'Thwarts', ids((p) => p.outfit && p.step === 'thwarts'));
  push('tanks', 'Buoyancy tanks: bulkheads and tops, sealed', ids((p) => p.outfit && p.step === 'tanks'));
  push('deck-framing', 'Deck beams, carlins and king plank', ids((p) => p.outfit && p.step === 'deck-framing'));
  push('deck', 'Decks: foredeck halves and side decks', ids((p) => p.outfit && p.step === 'deck'));
  push('coaming', 'Coaming round the cockpit', ids((p) => p.outfit && p.step === 'coaming'));
  push('rowing', 'Oarlock pads and sockets', ids((p) => p.outfit && p.step === 'rowing'));
  push('rig-framing', 'Mast step on the hog, and the partner', ids((p) => p.outfit && p.step === 'rig-framing'));
  push('trunk', 'Daggerboard trunk on its logs, the slot cut through', ids((p) => p.outfit && p.step === 'trunk'));
  push('floorboards', 'Floorboards, one panel a side', ids((p) => p.outfit && p.step === 'floorboards'));
  push('oars', 'The oars, shipped', ids((p) => p.outfit && p.step === 'oars'));
  push('rig', 'Mast stepped, boom and gaff, sail bent on; board and rudder', ids((p) => p.outfit && p.step === 'rig'));
  push('motor', 'The motor: its well, or its beds, shaft log, rudder and battery box', ids((p) => p.outfit && p.step === 'motor'));

  // ── the traced lines, for the overlay ───────────────────────────────
  const curves = Object.entries(half.edges || {}).map(([name, pts]) => ({ name, points: pts }));

  // ── bounds ───────────────────────────────────────────────────────────
  const every = parts.flatMap((p) => p.target || (p.rails ? p.rails.flat() : []));
  const bounds = every.length ? {
    x0: Math.min(...every.map((q) => q.x)), x1: Math.max(...every.map((q) => q.x)),
    y0: Math.min(...every.map((q) => q.y)), y1: Math.max(...every.map((q) => q.y)),
    z0: Math.min(...every.map((q) => q.z)), z1: Math.max(...every.map((q) => q.z, H)),
  } : { x0: 0, x1: 1, y0: -1, y1: 1, z0: 0, z1: 1 };

  return {
    parts, steps, curves, joins, bounds, beam, setupHeight: H, settings,
    plankShown, plankNominal: !(settings.plankThickness > 0),
    // What the checks need, straight from the code paths that made the parts.
    sources: { planking, transom, setup, ends, timbers, half: stations,
               planked, outfit, frames, sawn },
  };
}

function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.u - q.u, p.v - q.v) > 1e-9) out.push(p);
  }
  if (out.length > 2) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a.u - b.u, a.v - b.v) < 1e-9) out.pop();
  }
  return out;
}
