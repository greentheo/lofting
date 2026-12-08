// Turning derived sections into the drawings and shapes a CAD/CAM package reads.
//
// This file writes entities and single files. What goes into an export, and in
// what order, is packages.js - keeping the writers here and the package there
// is what lets the PDF and the zip be built from one list instead of two.

import { buildSections, offsetSection, mirrorSection, centrelineProfile } from './sections.js';
import { dxfDocument, polyline, line, text } from './dxf.js';
import { buildPlanking } from './planking.js';
import { usableStock } from './nesting.js';
import { expandTransom, endSections, transomInsidePlanking } from './transom.js';
import { backboneParts } from './backbone.js';
import { strongbackTable, moldSetupNotes, stationLabel } from './setup.js';
import { buildOutfit, featureParams } from './outfit.js';
import { mouldFrames, mouldFull, sawnFrames, frameFull } from './frames.js';
import { planFloors, buildFloors } from './floors.js';
import { planTanks, buildTanks, framesWithTanks } from './buoyancy.js';
import { buildDeck } from './deck.js';
import { buildRowing } from './rowing.js';
import { buildRig, lateralPlane, planBoard, buildFoils, areaFor } from './rig.js';
import { buildPropulsion, buildSprayRails } from './propulsion.js';
import { hogAt } from './floors.js';
import { hullWeight, hullSections, floatAt } from './hydro.js';
import { DEFAULT_PLANK } from './defaults.js';
import { formatLength, slug } from './units.js';
import { namePlacement, notePlacements, markPlacements } from './labels.js';

const pad = (s) => String(s).padStart(2, '0');

/**
 * Prepare every section for export, applying the output scale, the mold offset
 * and the mirror option once, so all the writers below agree.
 */
export function prepareSections(project, opts = {}) {
  const { scale = project.output.scale || 1, plankThickness = 0, mirror = false } = opts;
  const { sections, edges, warnings } = buildSections(project);

  const prepared = sections
    .filter((s) => s.points.length >= 2)
    .map((s) => {
      // Offset first, then mirror: the offset is a property of the half
      // section, and mirroring afterwards keeps the two sides symmetric.
      let pts = plankThickness ? offsetSection(s.points, plankThickness / scale) : s.points;
      if (mirror) pts = mirrorSection(pts);
      return {
        station: s.station,
        x: s.x * scale,
        points: pts.map((p) => ({ ...p, y: p.y * scale, z: p.z * scale })),
        warnings: s.warnings,
      };
    });

  const scaledEdges = {};
  for (const [name, pts] of Object.entries(edges)) {
    scaledEdges[name] = pts.map((p) => ({ x: p.x * scale, y: p.y * scale, z: p.z * scale }));
  }
  return { sections: prepared, edges: scaledEdges, warnings };
}

/**
 * The sections the PLANKING is developed over: the transom, every station,
 * sections taken between the stations, and the stem.
 *
 * The hull runs past its last station at both ends, so the planking gets the
 * transom and the stem as sections too. They are NOT stations and never become
 * moulds - you do not cut a mould at the transom, you cut a transom.
 *
 * And between stations the planking used to have nothing at all: one rung per
 * station, so a plank was flat from mould to mould and bent sharply at each -
 * on a 13' boat with five moulds, three-foot flats with a corner between. The
 * cut panel had the same fault: its edges were straight from one station mark
 * to the next, a chord, shorter than the curve. A builder fairs that with a
 * batten through the station marks; here the traced lines ARE the batten, so
 * the hull is simply sampled between stations from them. These sections are
 * marked `between`: they shape the planks and nothing else - no mould, no
 * station mark, no butt joint lands on one.
 */
export function plankedSections(project, settings = {}, half = null) {
  const scale = settings.scale || project.output.scale || 1;
  const real = half || prepareSections(project, { ...settings, mirror: false }).sections;
  const ends = endSections(project, { scale, plankThickness: settings.plankThickness });

  const between = settings.fair === false ? [] : fairing(project, settings, real, ends, scale);
  // Only sections wholly inside the ends. A raked transom's foot is feet
  // forward of its head, and a station between the two is in the boat at the
  // sheer and out past the transom at the keel: planked through, the bottom
  // plank runs aft to it and folds back on itself to reach the transom, and
  // the cut panel carries the fold as a reversed sliver. Left out, the planks
  // run from the transom's own points to the next section. (The mould there
  // is a separate question - fitcheck says it would stand proud.)
  const inside = insideEnds(ends, 0.0625 * scale);
  const stations = [...real, ...between].filter(inside).sort((a, b) => a.x - b.x);
  return [
    ...(ends.aft ? [ends.aft] : []),
    ...stations,
    ...(ends.forward ? [ends.forward] : []),
  ];
}

/**
 * A test for a section lying wholly inside the transom and the stem - every
 * point checked against the end AT ITS OWN HEIGHT, because both ends rake: a
 * section forward of the stem's foot can be well inside the boat at the sheer.
 */
export function insideEnds(ends, tol = 0) {
  const along = (end) => {
    if (!end) return () => null;
    const P = end.points.slice().sort((a, b) => a.z - b.z);
    return (z) => {
      if (z < P[0].z - 1e-9 || z > P[P.length - 1].z + 1e-9) return null;
      for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1];
        if (z >= a.z && z <= b.z) {
          return b.z - a.z < 1e-9 ? null : a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x);
        }
      }
      return null;
    };
  };
  const aft = along(ends.aft), fore = along(ends.forward);
  return (s) => s.points.every((p) => {
    const a = aft(p.z), f = fore(p.z);
    return (a == null || s.x >= a - tol) && (f == null || s.x <= f + tol);
  });
}

/** Sections sampled between the stations - see plankedSections. */
function fairing(project, settings, real, ends, scale) {
  if (real.length < 2) return [];
  // Where the bays are, in scaled inches: between the ends and the stations.
  // Out to the ends' furthest points: a raked stem's head is well forward of
  // its foot, and the hull there still wants fairing. Sections that turn out
  // to be past an end at some height are dropped by plankedSections.
  const lo = ends.aft ? Math.min(...ends.aft.points.map((p) => p.x)) : -Infinity;
  const hi = ends.forward ? Math.max(...ends.forward.points.map((p) => p.x)) : Infinity;
  const bounds = real.map((s) => s.x).filter((x) => x > lo && x < hi);
  if (ends.aft) bounds.unshift(lo);
  if (ends.forward) bounds.push(hi);
  if (bounds.length < 2) return [];
  const span = bounds[bounds.length - 1] - bounds[0];
  // About every 2% of the hull: fine enough that the bend at each rung is a
  // degree or two, coarse enough to stay quick on every keystroke.
  const step = Math.max(span / 50, 1e-6);
  const xs = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const a = bounds[i], b = bounds[i + 1];
    const n = Math.floor((b - a) / step);
    // Not right up against a station or an end: a sliver of a bay adds a rung
    // and nothing else.
    for (let k = 1; k <= n; k++) {
      const x = a + ((b - a) * k) / (n + 1);
      if (x - a > step * 0.3 && b - x > step * 0.3) xs.push(x);
    }
  }
  if (!xs.length) return [];
  // The project with these as its stations, everything else as it is.
  const view = Object.create(project);
  view.stations = xs.map((x, i) => ({ name: `~${i}`, x: x / scale }));
  const got = prepareSections(view, { ...settings, mirror: false }).sections;

  // Only sections that divide the same way as the real ones: a between-section
  // that loses a landing (where two lines meet near an end) would pair up the
  // wrong lines, and it is not needed - it is only there to fair.
  const knuckles = (s) => s.points.filter((p, i) => p.knuckle && i > 0 && i < s.points.length - 1).length;
  const want = knuckles(real[Math.floor(real.length / 2)]);
  return got.filter((s) => knuckles(s) === want && s.points.length >= 2)
    .map((s) => ({ ...s, station: s.station, between: true, warnings: [] }));
}

/** All sections as 3D polylines at their true station positions, one layer each. */
export function sections3dDxf(prepared, units) {
  const ents = [];
  for (const s of prepared) {
    const layer = `STN_${slug(s.station)}`;
    ents.push(polyline(s.points.map((p) => ({ x: s.x, y: p.y, z: p.z })), layer, { threeD: true }));
  }
  return dxfDocument(ents, { units });
}

/** One station, drawn flat on its own origin — half-breadth right, height up. */
export function sectionDxf(section, units, { withCentreline = true } = {}) {
  const ents = [polyline(section.points.map((p) => ({ x: p.y, y: p.z, z: 0 })), 'SECTION')];
  if (withCentreline) {
    const zs = section.points.map((p) => p.z);
    ents.push(line({ x: 0, y: Math.min(...zs) }, { x: 0, y: Math.max(...zs) }, 'CENTRELINE'));
  }
  return dxfDocument(ents, { units });
}

/**
 * Every section nested on one sheet for cutting, laid out left to right with a
 * gap, each with its centreline, baseline tick and station label.
 */
export function nestedDxf(prepared, units, opts = {}) {
  return dxfDocument(nestedEntities(prepared, opts), { units });
}

/** The same nest as entities, so it can go to paper as well as to a DXF. */
export function nestedEntities(prepared, { gap = 2 } = {}) {
  const ents = [];
  let cursor = 0;
  for (const s of prepared) {
    const ys = s.points.map((p) => p.y);
    const zs = s.points.map((p) => p.z);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const dx = cursor - minY;

    ents.push(polyline(s.points.map((p) => ({ x: p.y + dx, y: p.z, z: 0 })), 'SECTION'));
    // Centreline and baseline are the two references a builder sets a mold up
    // against, so they go on the cut sheet as scribe lines, not cut lines.
    ents.push(line({ x: dx, y: minZ - 1 }, { x: dx, y: maxZ + 1 }, 'CENTRELINE'));
    ents.push(line({ x: minY + dx - 1, y: 0 }, { x: maxY + dx + 1, y: 0 }, 'BASELINE'));
    ents.push(text(`STN ${s.station}`, { x: dx + 0.5, y: maxZ + 1.5 }, 1, 'LABELS'));

    cursor += (maxY - minY) + gap;
  }
  return ents;
}

/** Keel / rabbet / sheer seen from the side — the backbone outline. */
export function centrelineDxf(project, scale, units) {
  return dxfDocument(centrelineEntities(project, scale), { units });
}

export function centrelineEntities(project, scale) {
  const ents = [];
  const labels = [];
  for (const c of centrelineProfile(project)) {
    const pts = c.points.map((p) => ({ x: p.x * scale, y: p.z * scale, z: 0 }));
    ents.push(polyline(pts, 'CURVE'));
    labels.push({ name: c.name, x: pts[0].x, y: pts[0].y });
  }
  // Curves that meet at the stem or the transom start at nearly the same point,
  // so their labels land on top of each other. Step the collisions apart.
  labels.sort((a, b) => a.y - b.y);
  let last = -Infinity;
  for (const l of labels) {
    const y = Math.max(l.y + 1.5, last + 2.5);
    ents.push(text(l.name, { x: l.x, y }, 1.5, 'LABELS'));
    last = y;
  }
  return ents;
}

// ─── parts ─────────────────────────────────────────────────────────────────
// A "part" is anything with a flat outline you might cut: a station mold, or a
// developed plank panel. Treating them the same way means molds can be nested
// onto sheets and exported one-per-file exactly like panels can, instead of
// molds being a special case that only ever comes out as one big sheet.

/**
 * @returns {Array<{id, kind, name, qty, outline, marks, length, width, note}>}
 *   outline  closed 2D path in (u, v), inches
 *   marks    scribe lines - centreline for a mold, frame positions for a panel
 *   qty      how many of this part to cut
 */
export function collectParts(project, opts = {}) {
  const settings = { scale: project.output.scale || 1, plankThickness: 0, mirror: false,
                     bottomStrakes: 1, sideStrakes: 1, sheetLength: 96, sheetWidth: 48, ...opts };
  const { sections } = prepareSections(project, settings);
  const parts = [];

  // The figures a builder needs at the bench, printed on the mould itself so
  // the shape and its setup height never get separated.
  const setup = strongbackTable(project, { scale: settings.scale, setupHeight: settings.setupHeight,
                                                plankThickness: settings.plankThickness,
                                                backboneThickness: settings.backboneThickness ?? 0.75 });
  const setupByStation = new Map(setup.rows.map((r) => [String(r.station), r]));
  const fmt = (v) => formatLength(v, project.output.unitMode);

  for (const s of sections) {
    // A mold is cut as a closed shape: the hull line, then back along the top
    // and down the centreline. The open section curve is still in stations/*.dxf
    // for lofting; this one is for cutting.
    const pts = s.points.map((p) => ({ u: p.y, v: p.z }));
    const topV = Math.max(...pts.map((p) => p.v));
    const baseU = settings.mirror ? Math.min(...pts.map((p) => p.u)) : 0;
    const outline = [...pts, { u: pts[pts.length - 1].u, v: topV }, { u: baseU, v: topV }, { u: baseU, v: pts[0].v }];
    const us = outline.map((p) => p.u), vs = outline.map((p) => p.v);
    parts.push({
      id: `mold-${slug(s.station)}`,
      kind: 'mold',
      name: `Mold ${s.station}`,
      // Half sections need two per frame; a mirrored full section needs one.
      qty: settings.mirror ? 1 : 2,
      outline,
      // The centreline is already an edge of the part, so scribing it again
      // just puts a line under a cut line. What actually helps setting a mold
      // up is the waterlines, and a tick at the chine to check the shape by.
      // Scribe lines stay WITHIN the mould. A tick straddling the cut line is
      // half gone once the mould is cut out, and takes its label with it - so
      // the chine tick runs inboard from the chine rather than across it, and a
      // waterline on a mirrored mould runs between its own two sides rather
      // than out to the widest point on the section.
      marks: s.points.flatMap((q) => {
        if (q.source === 'waterline') {
          return [{ a: { u: settings.mirror ? -q.y : 0, v: q.z }, b: { u: q.y, v: q.z }, label: q.label }];
        }
        if (q.knuckle) return [{ a: { u: q.y - 2, v: q.z }, b: { u: q.y, v: q.z }, label: q.label }];
        return [];
      }),
      station: s.station,
      length: Math.max(...us) - Math.min(...us),
      width: Math.max(...vs) - Math.min(...vs),
      note: settings.plankThickness ? 'inside of planking' : 'OUTSIDE of planking',
      notes: setupByStation.has(String(s.station))
        ? moldSetupNotes(setupByStation.get(String(s.station)), fmt) : [],
    });
  }

  // The centreline timbers - keel and stem. They lie in the centreplane so the
  // profile view shows them true, but a traced line is not a machinable shape:
  // given a thickness it becomes one, carrying the rocker exactly as drawn.
  for (const timber of backboneParts(project, {
    scale: settings.scale,
    thickness: settings.backboneThickness ?? 0.75,
    maxLength: usableStock(settings).length,
  })) {
    timber.pieces.forEach((piece, i) => {
      parts.push({
        id: `backbone-${timber.key}-${i}`,
        kind: 'backbone',
        name: timber.pieces.length > 1
          ? `${timber.name} ${String.fromCharCode(65 + i)}`
          : timber.name,
        qty: 1,
        outline: piece.outline,
        marks: piece.marks,
        length: piece.length,
        width: piece.width,
        note: `${timber.note}; stations ${piece.fromStation}-${piece.toStation}`,
      });
    });
  }

  // The expanded transom: a genuine part, and one that cannot be taken off the
  // drawing directly, because a raked transom is foreshortened in every view.
  // Cut inside the planking, which laps over its edge, unless told the planks butt onto its face.
  const transom = settings.transomButt ? expandTransom(project, { scale: settings.scale })
    : transomInsidePlanking(expandTransom(project, { scale: settings.scale }), settings.plankThickness || 0);
  if (transom && transom.outline.length >= 3) {
    const us = transom.outline.map((q) => q.u), vs = transom.outline.map((q) => q.v);
    parts.push({
      id: 'transom-expanded',
      kind: 'transom',
      name: 'Transom (expanded)',
      qty: 1,
      outline: transom.outline,
      marks: transom.points.map((q) => ({ a: { u: -q.y, v: q.s }, b: { u: q.y, v: q.s } })),
      length: Math.max(...us) - Math.min(...us),
      width: Math.max(...vs) - Math.min(...vs),
      note: `true shape, raked ${transom.rakeDeg.toFixed(1)} deg, `
          + `${(transom.height - transom.projectedHeight).toFixed(2)}" taller than the plan shows`,
    });
  }

  // Planking is developed from HALF sections, always.
  //
  // Mirroring is a choice about how a MOULD is drawn - one full frame, or two
  // halves - and says nothing about the hull. But a mirrored section runs sheer
  // to keel and back out to the other sheer, so the chine it finds first is the
  // PORT chine: "bottom" comes out as the port topside and "side" spans the
  // whole boat. The panels are then roughly twice their true width, wider than
  // the stock, and drop out of the nest entirely.
  const half = settings.mirror
    ? prepareSections(project, { ...settings, mirror: false }).sections
    : sections;

  const planked = plankedSections(project, settings, half);
  const planking = settings.planking === false ? null : buildPlanking(planked, settings);
  for (const panel of (planking?.panels || [])) {
    parts.push({
      id: `panel-${slug(panel.name)}`,
      kind: 'panel',
      name: `Panel ${panel.name}`,
      qty: 2,                                     // port and starboard
      outline: panel.outline,
      // The line where this panel crosses a mould, named the same way the mould
      // itself is named. Matching one to the other is the whole job of standing
      // a hull up, and a line with no name makes you count frames to do it.
      marks: (panel.stationMarks || []).map((m) => ({ a: m.a, b: m.b, label: stationLabel(m.station) })),
      length: panel.length,
      width: panel.width,
      // Which two lines it runs between, in the plan's own words, because
      // "strake 2" tells a builder holding a panel nothing at all.
      note: (panel.from && panel.to ? `${panel.from} to ${panel.to}; ` : '')
          + `stations ${panel.fromStation}–${panel.toStation}`,
      // Which plank this is a piece of, and which piece — so a layout can put
      // the pieces of one plank back end to end where they belong.
      strake: panel.strake, piece: panel.piece, of: panel.of, order: panel.order,
    });
  }
  // A bottom flat across (no deadrise) is one panel, not two halves: the
  // halves meet on the centreline in one plane, and their centreline edge
  // develops dead straight, so each half mirrored about it is the whole bottom.
  if (planking && (settings.bottomStrakes ?? 1) === 1
      && flatBottom(prepareSections(project, { ...settings, plankThickness: 0, mirror: false }).sections)) {
    const sheetW = Math.min(settings.sheetWidth ?? 48, settings.sheetLength ?? 96);
    for (const part of parts) {
      if (part.kind !== 'panel' || !/^bottom(-[A-Z])?$/.test(part.strake === 'bottom' ? part.name.replace(/^Panel /, '') : '')) continue;
      const whole = acrossCentreline(part.outline);
      if (!whole || whole.width > sheetW - 0.5) continue;
      Object.assign(part, { outline: whole.outline, width: whole.width, length: whole.length, qty: 1, whole: true,
        marks: [...part.marks, ...part.marks.map((m) => ({ ...m, a: whole.reflect(m.a), b: whole.reflect(m.b) }))]
          .map((m) => ({ ...m, a: whole.place(m.a), b: whole.place(m.b) })),
        note: `${part.note}; one piece across the centreline (the bottom is flat across), cut once` });
    }
  }
  // Planks are collected keel upward, which is the order they are hung in.
  let rank = 0;
  const seen = new Map();
  for (const q of parts) {
    if (q.kind !== 'panel') continue;
    if (!seen.has(q.strake)) seen.set(q.strake, rank++);
    q.order = seen.get(q.strake);
  }
  // The rest of the boat, worked out from the same planking sections. Its
  // plywood parts are cut like any other part; its lumber is the stock list.
  const outfit = buildOutfit(project, planked, settings);
  parts.push(...outfit.sheet);

  // Moulds left in as frames: cut with joggles at the laps, marked with the
  // lines to cut them out along once the hull is planked.
  // Floors first: their level is the frames' floor height too.
  const timbers = backboneParts(project, { scale: settings.scale, thickness: settings.backboneThickness ?? 0.75,
                                           maxLength: usableStock(settings).length });
  // Tanks next: a bulkhead station's mould, if it stays in, is solid below the tank top.
  const tankPlan = outfit.hq ? planTanks(project, half, settings, outfit.hq) : null;
  const fp = framesWithTanks(featureParams(project, 'frames'), tankPlan);
  const floorPlan = planFloors(project, half, planking, settings, timbers, fp);
  let frames = null;
  if (fp) {
    const sticks = outfit.model.filter((q) => q.kind === 'stick' && q.side === 'port'
      && /inwale|riser/.test(q.id));
    frames = mouldFrames(half, planking, settings, { ...fp, floorTop: floorPlan?.zTop }, sticks);
    for (const part of parts) {
      const fr = part.kind === 'mold' && frames.frames.get(String(part.station));
      if (fr) leaveIn(part, fr, settings, fp);
    }
  }
  // Sawn frames between the moulds, fitted to the planked shell.
  const sp = featureParams(project, 'sawnFrames');
  let sawn = null;
  if (sp && planking?.strakes?.length) {
    const sticks = outfit.model.filter((q) => q.kind === 'stick' && q.side === 'port' && /inwale|riser/.test(q.id));
    const real = half.map((s) => ({ name: s.station, x: s.x }));
    sawn = sawnFrames(planking, settings, sp, real, sticks, floorPlan?.zTop);
    outfit.findings.push(...sawn.findings);
    for (const [k, f] of sawn.frames) {
      const flat = frameFull(f);
      const us = flat.map((q) => q.u), vs = flat.map((q) => q.v);
      parts.push({ id: `sawn-${k.toLowerCase()}`, kind: 'outfit', name: `Sawn frame ${k}`, qty: 1,
        outline: flat.map((q) => ({ u: q.u - Math.min(...us), v: q.v - Math.min(...vs) })),
        length: Math.max(...us) - Math.min(...us), width: Math.max(...vs) - Math.min(...vs),
        note: `${formatLength(f.x / (settings.scale || 1), 'fie')} along the boat; fitted to the planked shell, joggled to the laps${f.notches.length ? `, notched for the ${f.notches.map((q) => q.name.toLowerCase()).join(' and ')}` : ''}. ${formatLength(sp.thickness, 'fie')} thick`,
        marks: [] });
    }
  }
  outfit.hardware = [];
  const frameXs = [...(frames ? half.filter((s) => frames.frames.has(String(s.station))).map((s) => s.x) : []),
                   ...(sawn ? [...sawn.frames.values()].map((f) => f.x) : [])];
  let tanks = null;
  if (tankPlan) {
    tanks = buildTanks(project, tankPlan, frames, outfit.hq, settings, planking, timbers,
                       { frameXs, frameThick: fp?.thickness ?? 0.75 });
    for (const k of ['sheet', 'stock', 'model', 'findings', 'hardware']) outfit[k].push(...tanks[k]);
    parts.push(...tanks.sheet);
    outfit.tanks = tankPlan.tanks;
  }
  // The deck over it all: its foredeck stops at the bow tank's bulkhead unless told otherwise.
  if (outfit.hq && featureParams(project, 'deck')) {
    const g = featureParams(project, 'gunwales');
    const dk = buildDeck(project, outfit.hq, settings, {
      ply: settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK,
      stockLength: usableStock(settings).length, ends: outfit.ends, tanks: tankPlan?.tanks || [],
      stations: half.map((s) => ({ station: s.station, x: s.x })), gunwales: g });
    for (const k of ['sheet', 'stock', 'model', 'findings']) outfit[k].push(...dk[k]);
    parts.push(...dk.sheet);
    outfit.deck = dk.deck;
  }
  // Oarlocks over the gunwale (or the deck), aft of the rowing thwart.
  if (outfit.hq && featureParams(project, 'rowing')) {
    const rw = buildRowing(project, { hq: outfit.hq, thwarts: outfit.model.filter((q) => q.feature === 'thwarts'),
                                      gunwales: featureParams(project, 'gunwales'), deck: outfit.deck });
    for (const k of ['stock', 'model', 'findings', 'hardware']) outfit[k].push(...rw[k]);
    outfit.rowing = rw.rowing;
  }
  // The rig, sized against the boat as built without it, loaded with its crew
  // and floated level (a second pass through the model, rig left out).
  const rigP = outfit.hq && !settings.noRig ? featureParams(project, 'rig') : null;
  if (rigP) {
    const lessRig = { ...settings, noRig: true };
    const weight = hullWeight(project, lessRig);
    const W = weight.total + Math.max(0, rigP.crew || 0);
    const hs = hullSections(project, lessRig);
    const f = floatAt(hs, W);
    const design = f && !f.swamped ? { W, hull: weight.total, crew: rigP.crew, T: f.T, Lwl: f.Lwl, clr: lateralPlane(hs, f.T) } : null;
    // The daggerboard first, between the floors and frames: the mast balances the hull and board together.
    let board = null;
    if (design && Number.isFinite(design.clr?.x)) {
      const half = (fp?.thickness ?? 0.75) / 2 + 0.25;
      const obstacles = [...(floorPlan?.floors || []).map((q) => q.x), ...frameXs,
                         ...(tankPlan?.tanks || []).filter((t) => t.bulkhead).map((t) => t.x)]
        .filter(Number.isFinite).map((x) => ({ x0: x - half, x1: x + half }));
      const pb = planBoard({ p: rigP, area: rigP.area > 0 ? rigP.area : areaFor(rigP.sad, W), design, sections: hs, obstacles });
      board = pb.board;
      design.clr = pb.clr;
    }
    if (!design || !Number.isFinite(design.clr?.x)) {
      outfit.findings.push({ check: 'rig', level: 'warn', size: 0, title: 'No rig: the boat does not float loaded',
        text: 'The sail is sized from the boat loaded and floating. Check the Float tab.', parts: [] });
    } else {
      const rg = buildRig(project, { hq: outfit.hq, timbers, thwarts: outfit.model.filter((q) => q.feature === 'thwarts'),
                                     gunwales: featureParams(project, 'gunwales'), deck: outfit.deck, design,
                                     stowLength: outfit.hq.xMax - outfit.hq.xMin - 2 });
      if (rg.remove?.length) {
        const gone = new Set(rg.remove);
        outfit.model = outfit.model.filter((q) => !gone.has(q.id));
        outfit.stock = outfit.stock.filter((q) => !gone.has(q.part));
        if (outfit.deck) outfit.deck.beams = outfit.deck.beams.filter((b) => !gone.has(b.id));
      }
      for (const k of ['stock', 'model', 'findings', 'hardware']) outfit[k].push(...rg[k]);
      outfit.rig = rg.rig;
      if (rg.rig) {
        const fo = buildFoils({ p: rigP, board, design, hq: outfit.hq, sections: hs, area: rg.rig.area,
                                thwarts: outfit.model.filter((q) => q.feature === 'thwarts' && q.kind === 'board' && q.target?.length),
                                ply: settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK,
                                hog: (x) => hogAt(timbers, x) ?? outfit.hq.keelAt(x) });
        for (const k of ['stock', 'model', 'findings', 'hardware']) outfit[k].push(...fo[k]);
        outfit.sheet.push(...fo.sheet);
        parts.push(...fo.sheet);
        outfit.rig.board = board;
      }
    }
  }
  // The motor: an outboard on the transom (its notch and well), or an inboard electric.
  const mp = outfit.hq ? featureParams(project, 'propulsion') : null;
  if (mp) {
    const pr = buildPropulsion(mp, { hq: outfit.hq, ply: settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK,
                                     tanks: tankPlan?.tanks || [],
                                     plank: settings.plankThickness > 0 ? settings.plankThickness : DEFAULT_PLANK * (settings.scale || 1) });
    for (const k of ['sheet', 'stock', 'model', 'findings', 'hardware']) outfit[k].push(...pr[k]);
    parts.push(...pr.sheet);
    outfit.machinery = pr.machinery;
    outfit.propulsion = pr.propulsion;
    // The notch, marked on the cut transom where it comes off.
    const tp = parts.find((q) => q.id === 'transom-expanded');
    const n = pr.propulsion?.notch;
    if (tp && n && transom?.points?.length) {
      const byZ = transom.points.slice().sort((a, b) => a.z - b.z);
      const sAt = (z) => { for (let i = 0; i + 1 < byZ.length; i++) { const a = byZ[i], b = byZ[i + 1];
        if (z >= a.z && z <= b.z) return a.s + ((z - a.z) / (b.z - a.z || 1)) * (b.s - a.s); } return byZ[byZ.length - 1].s; };
      const v0 = sAt(n.z), v1 = sAt(n.top) + 0.5, w = n.width / 2;
      tp.marks.push({ a: { u: -w, v: v0 }, b: { u: w, v: v0 }, label: 'CUT MOTOR NOTCH' },
                    { a: { u: -w, v: v0 }, b: { u: -w, v: v1 } }, { a: { u: w, v: v0 }, b: { u: w, v: v1 } });
      tp.note += `; notched ${formatLength(n.top - n.z, 'fie')} for the motor`;
    }
  }
  // Spray rails along the chine, outside.
  const sr = outfit.hq ? featureParams(project, 'sprayRails') : null;
  if (sr && planking?.strakes?.length) {
    const bottom = planking.strakes.find((q) => q.region === 0) || planking.strakes[0];
    const t = settings.plankThickness > 0 ? settings.plankThickness : 0;
    const chine = (bottom.landings?.[1] || []).map((q) => ({ x: q.x, y: Math.abs(q.y) + t, z: q.z })).sort((a, b) => a.x - b.x);
    const rr = buildSprayRails(sr, chine, { aftX: outfit.hq.xMin });
    for (const k of ['stock', 'model', 'findings']) outfit[k].push(...rr[k]);
  }
  if (floorPlan && outfit.hq) {
    const bulkheads = (tankPlan?.tanks || []).filter((t) => t.bulkhead && !t.bulkhead.frame)
      .map((t) => ({ x: t.x, station: t.station }));
    const fl = buildFloors(project, floorPlan, frames, outfit.hq, settings, bulkheads);
    for (const k of ['sheet', 'stock', 'model', 'findings']) outfit[k].push(...fl[k]);
    parts.push(...fl.sheet);
    outfit.floors = floorPlan;
  }
  return { parts, planking, sections, transom, setup, planked, outfit, frames, sawn };
}

/** A mould part, cut to stay in: joggled edge, cut-out and notch lines marked. */
function leaveIn(part, fr, settings, fp) {
  const half = (q) => ({ u: q.y, v: q.z });
  const both = (line) => (settings.mirror ? [line.map(half), line.map((q) => ({ u: -q.y, v: q.z })).reverse()] : [line.map(half)]);
  const e = fr.edge, last = e[e.length - 1];
  part.outline = settings.mirror
    ? mouldFull(fr)
    : [...e.map(half), { u: last.y, v: fr.topV }, { u: 0, v: fr.topV }, { u: 0, v: e[0].z }];
  const segs = (line, label) => {
    const out = [];
    for (let i = 0; i + 1 < line.length; i++) out.push({ a: line[i], b: line[i + 1], ...(i === Math.floor((line.length - 1) / 2) && label ? { label } : {}) });
    return out;
  };
  for (const line of fr.cut.length ? both(fr.cut) : []) part.marks.push(...segs(line, 'CUT OUT AFTER PLANKING'));
  for (const nt of fr.notches) {
    for (const line of both(nt.pts)) part.marks.push(...segs(line, `notch: ${nt.name.toLowerCase()}`));
  }
  const us = part.outline.map((q) => q.u), vs = part.outline.map((q) => q.v);
  part.length = Math.max(...us) - Math.min(...us);
  part.width = Math.max(...vs) - Math.min(...vs);
  part.leftIn = true;
  part.frameArea = (settings.mirror ? 2 : 1) * fr.area;
  part.frameThickness = fp.thickness;
  part.notes = [...(part.notes || []),
    `stays in: ${fr.joggle.steps.length} joggles; ${fr.cut.length ? "cut out after planking" : fr.note}`];
}

const partLayer = (part) => (part.kind === 'mold' ? 'MOLD'
  : part.kind === 'backbone' ? 'BACKBONE' : 'PANEL');

/**
 * Text written inside a part, at full size. Unscaled in the DXF and scaled with
 * the drawing in the PDF, so the figures travel with the shape either way.
 */
/**
 * Every label a part carries, as DXF text: its name, the setup figures, and the
 * name of each scribe line. Placed by labels.js so the page agrees with the DXF.
 */
function partText(part, height, dx = 0, dy = 0) {
  const placed = [
    ...notePlacements(part, height),
    ...markPlacements(part, height),
    namePlacement(part, height),
  ].filter((q) => q && !q.dropped);
  return placed.map((q) => text(q.text, { x: q.x + dx, y: q.y + dy }, q.height, 'LABELS'));
}

/** One part, alone on its own origin — what you insert into a Fusion sketch. */
export function partDxf(part, units) {
  const ents = [polyline(part.outline.map((p) => ({ x: p.u, y: p.v, z: 0 })),
                         partLayer(part), { closed: true })];
  for (const m of part.marks || []) {
    ents.push(line({ x: m.a.u, y: m.a.v }, { x: m.b.u, y: m.b.v }, 'SCRIBE'));
  }
  ents.push(...partText(part, 1));
  return dxfDocument(ents, { units });
}

/** Expand parts by quantity into the instances that actually get cut. */
export function partInstances(parts) {
  return parts.flatMap((p) => Array.from({ length: p.qty }, (_, i) => ({
    ...p,
    instance: i + 1,
    label: p.qty > 1 ? `${p.name} (${i + 1}/${p.qty})` : p.name,
  })));
}

/**
 * One sheet of stock with its nested panels. Cut lines, scribe lines and text
 * go on separate layers so CAM can take the outlines and ignore the rest.
 */
export function sheetDxf(sheet, index, units, opts = {}) {
  const { sheetLength = 96, sheetWidth = 48 } = opts;
  const ents = [];
  // The stock outline, for reference only - not a cut.
  ents.push(polyline([{ x: 0, y: 0 }, { x: sheetLength, y: 0 },
                      { x: sheetLength, y: sheetWidth }, { x: 0, y: sheetWidth }],
                     'SHEET', { closed: true }));

  for (const { piece, du, dv } of sheet.placed) {
    ents.push(polyline(piece.outline.map((p) => ({ x: p.u + du, y: p.v + dv, z: 0 })),
                       partLayer(piece), { closed: true }));
    // Centreline on a mold, frame positions on a panel - the marks you set the
    // part up against. Scribed, never cut.
    const marks = piece.marks || piece.stationMarks || [];
    for (const m of marks) {
      ents.push(line({ x: m.a.u + du, y: m.a.v + dv },
                     { x: m.b.u + du, y: m.b.v + dv }, 'SCRIBE'));
    }
    ents.push(...partText(piece, 1, du, dv));
  }
  return dxfDocument(ents, { units });
}

export function partsCsv(parts) {
  const rows = [['part', 'kind', 'qty', 'length', 'width', 'note']];
  for (const p of parts) {
    rows.push([p.name, p.kind, p.qty, p.length.toFixed(3), p.width.toFixed(3), p.note]);
  }
  return rows.map((r) => r.map((c) => (/[",]/.test(String(c)) ? `"${c}"` : c)).join(',')).join('\n');
}

export function plankingCsv(planking) {
  const rows = [['panel', 'side', 'from_station', 'to_station', 'length', 'width', 'distortion']];
  for (const p of planking.panels) {
    rows.push([p.name, 'port+stbd', p.fromStation, p.toStation,
               p.length.toFixed(3), p.width.toFixed(3), p.distortion.toFixed(4)]);
  }
  return rows.map((r) => r.join(',')).join('\n');
}

export function sectionsCsv(prepared, unitMode, scale) {
  const rows = [['station', 'station_position', 'point', 'half_breadth', 'height', 'from']];
  for (const s of prepared) {
    s.points.forEach((p, i) => {
      rows.push([s.station, formatLength(s.x / scale * scale, unitMode), i + 1,
                 formatLength(p.y, unitMode), formatLength(p.z, unitMode), p.label]);
    });
  }
  return rows.map((r) => r.join(',')).join('\n');
}

/** Is the hull flat across the bottom: centreline to chine level at every station? */
export function flatBottom(sections, maxDeg = 2) {
  const inner = sections.filter((q) => !['TRANSOM', 'STERNPOST', 'STEM'].includes(q.station) && q.points.length >= 3);
  if (inner.length < 2) return false;
  return inner.every((q) => {
    const c = q.points[0], k = q.points.find((p) => p.knuckle);
    if (!k || Math.abs(c.y) > 0.05 || !(k.y > 1)) return false;
    return (Math.atan2(Math.abs(k.z - c.z), k.y) * 180) / Math.PI < maxDeg;
  });
}

/**
 * A half panel's outline mirrored about its straight centreline edge: the
 * longest run of the outline that lies on one straight line.
 */
export function acrossCentreline(outline, tol = 0.02) {
  const n = outline.length;
  if (n < 4) return null;
  // The longest straight run, walking the loop from each point.
  let best = null;
  for (let i = 0; i < n; i++) {
    let j = i + 1;
    const a = outline[i];
    for (; j < i + n; j++) {
      const b = outline[j % n];
      const L = Math.hypot(b.u - a.u, b.v - a.v);
      if (L < 1e-9) continue;
      let ok = true;
      for (let k = i + 1; k < j; k++) {
        const q = outline[k % n];
        if (Math.abs((b.u - a.u) * (q.v - a.v) - (b.v - a.v) * (q.u - a.u)) / L > tol) { ok = false; break; }
      }
      if (!ok) break;
    }
    const end = j - 1;
    const b = outline[end % n];
    const len = Math.hypot(b.u - a.u, b.v - a.v);
    if (end > i && (!best || len > best.len)) best = { i, j: end, len };
  }
  const us = outline.map((q) => q.u);
  if (!best || best.len < 0.75 * (Math.max(...us) - Math.min(...us))) return null;
  const A = outline[best.i], B = outline[best.j % n];
  const dx = B.u - A.u, dy = B.v - A.v, L2 = dx * dx + dy * dy;
  const reflect = (q) => {
    const t = ((q.u - A.u) * dx + (q.v - A.v) * dy) / L2;
    const fu = A.u + t * dx, fv = A.v + t * dy;
    return { u: 2 * fu - q.u, v: 2 * fv - q.v };
  };
  // The rest of the loop, from the run's far end round to its near end, then its mirror back.
  const rest = [];
  for (let k = best.j; k <= best.i + n; k++) rest.push(outline[k % n]);
  const mirrored = rest.slice(1, -1).reverse().map(reflect);
  const loop = [...rest, ...mirrored];
  // Laid square: the centreline along u, from zero.
  const ang = Math.atan2(dy, dx), c = Math.cos(-ang), s = Math.sin(-ang);
  const rot = (q) => ({ u: q.u * c - q.v * s, v: q.u * s + q.v * c });
  const r = loop.map(rot);
  const minU = Math.min(...r.map((q) => q.u)), minV = Math.min(...r.map((q) => q.v));
  const place = (q) => { const p = rot(q); return { u: p.u - minU, v: p.v - minV }; };
  const out = loop.map(place);
  const ou = out.map((q) => q.u), ov = out.map((q) => q.v);
  return { outline: out, length: Math.max(...ou), width: Math.max(...ov), reflect, place,
           line: { a: place(A), b: place(B) } };
}
