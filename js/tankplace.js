// Where the tank bulkheads should go, and how high the tanks should be,
// found by floating the boat swamped.
//
// The stations are the designer's: the moulds are cut there and the planks
// are lined off on them, so they do not move. What can move is which station
// each tank's bulkhead stands at, and how high its top is. A tank need not
// stop at seat height: a taller one holds the boat up better swamped, and
// with a hatch it is a dry locker.
//
// Every placement that leaves the crew their room is tried at every height
// from seat height up to an inch under the sheer, in inch steps. Those are
// floated swamped quickly: the tanks re-planned (their slices are what the
// water reads), the rest of the boat as built now. Taller bulkheads and tops
// weigh more, and a mould left in at a bulkhead station is solid up to the
// tank top, none of which the quick float re-weighs; so the ones that matter
// - what is there now, and in each placement everything near the line between
// passing and not, up to its smallest tanks that pass - are then built on a
// copy of the project and floated in full, the same report the Float tab
// shows. Only fully floated trials are picked.
//
// Passing: the swamped sheer at least BAIL_MARGIN out of the water, within
// LEVEL_DEG of level. The smallest tanks that pass leave the most boat open;
// anything taller that still passes is more storage.
//
// The crew's room, measured from the seat the crew sit on:
//   aft   a rower faces aft with their feet braced in front of them, so the
//         stern tank's bulkhead stays AFT_ROOM aft of the seat
//   fore  the bow tank's bulkhead stays FORE_ROOM forward of it, room to
//         lean into the stroke
// and no bulkhead stands under a thwart.
//
// Pure: no DOM. The Float tab runs it with a pause now and then so the page
// keeps drawing; the tests await it the same way.

import { deckUnderSheer } from './deck.js';
import { hydroReport, BAIL_MARGIN } from './hydro.js';
import { trialCopy } from './fixes.js';
import { featureParams, FEATURES } from './outfit.js';
import { prepareSections } from './cadexport.js';
import { planTanks } from './buoyancy.js';
import { prepareHull, swamped } from './stability.js';
import { DENSITY } from './mass.js';

export const AFT_ROOM = 30;
export const FORE_ROOM = 12;
/** Swamped, this much trim either way still counts as near level. */
export const LEVEL_DEG = 3;
/** A tank top stays this far under the sheer at its bulkhead (buoyancy.js errors past it). */
const UNDER_SHEER = 1;
const THWART_CLEAR = 2;
const MAX_QUICK = 600;
const MAX_FULL = 16;
const PER_PLACEMENT = 5;
/** How near passing (inches of sheer plus degrees of trim) a quick result must be to be floated in full. */
const NEAR = 2.5;

const passes = (q) => q.usable && !q.sinks && q.freeboard >= BAIL_MARGIN && Math.abs(q.trimDeg) <= LEVEL_DEG;

/** A swamped float's result, as a trial reads it. */
function scored(sw, volume, usable) {
  if (!usable || !sw) return { volume, usable: false, ok: false };
  const q = { volume, usable: true, sinks: !!sw.sinks, short: sw.short ?? 0,
              freeboard: sw.sinks ? null : sw.freeboard, trimDeg: sw.sinks ? null : sw.trimDeg };
  return { ...q, ok: passes(q) };
}

/** Of two placements that both fall short, the better: afloat over sunk, then the sheer higher. */
function better(a, b) {
  if (!b) return true;
  if (a.sinks !== b.sinks) return !a.sinks;
  if (a.sinks) return a.short < b.short;
  const s = (q) => q.freeboard - Math.max(0, Math.abs(q.trimDeg) - LEVEL_DEG);
  return s(a) > s(b);
}

/** The project's tank params with these stations and heights. */
function withTanks(params, tankList, stations, heights) {
  const tanks = params.tanks.map((t) => ({ ...t }));
  tankList.forEach((t, k) => { tanks[t.i].station = stations[k]; tanks[t.i].height = heights[k]; });
  return { ...params, tanks };
}

/**
 * Try the tank bulkheads at every station the crew can spare, at every height.
 *
 * @param {Project} project
 * @param {object} settings   build settings (settingsFrom)
 * @param {object} hydro      the Float tab's options: crew, hull, water, ...
 * @param {{pause?: () => Promise, onTrial?: (done, of, what) => void}} opts
 * @returns {Promise<{ready, why?, seat, tanks, placements, trials, current, best, ok, changed}>}
 */
export async function placeTanks(project, settings, hydro = {}, opts = {}) {
  const pause = opts.pause || (() => Promise.resolve());
  const base = hydroReport(project, settings, hydro);
  if (!base.ready) return { ready: false, why: 'The hull is not traced far enough to float it.' };
  const params = featureParams(project, 'buoyancy');
  const tankList = (params?.tanks || []).map((t, i) => ({ ...t, i })).filter((t) => t.on !== false);
  if (!params || !base.tanks.length || !tankList.length) {
    return { ready: false, why: 'No buoyancy tanks are switched on (Outfit tab).' };
  }
  const model = base.weight.model;
  const hq = model.sources?.outfit?.hq;
  if (!hq) return { ready: false, why: 'The hull is not planked far enough to fit tanks.' };

  // The crew's seat, and every thwart a bulkhead must stay clear of.
  const seat = base.crewAt.x;
  const thwarts = model.parts
    .filter((q) => q.feature === 'thwarts' && q.kind === 'board' && q.target?.length)
    .map((q) => ({ x0: Math.min(...q.target.map((p) => p.x)), x1: Math.max(...q.target.map((p) => p.x)) }));
  const half = prepareSections(project, { ...settings, mirror: false }).sections
    .filter((s) => s.points.length >= 2);
  const xs = base.sections.map((s) => s.x);
  const xMin = Math.min(...xs), xMax = Math.max(...xs);
  const stations = half.map((s) => ({ name: s.station, x: s.x, points: s.points }))
    .filter((s) => s.x > xMin + 6 && s.x < xMax - 6)
    .filter((s) => !thwarts.some((t) => s.x > t.x0 - THWART_CLEAR && s.x < t.x1 + THWART_CLEAR));
  const options = tankList.map((t) => stations.filter((s) => (t.end === 'fore'
    ? s.x >= seat + FORE_ROOM : s.x <= seat - AFT_ROOM)));
  if (options.some((o) => !o.length)) {
    const t = tankList[options.findIndex((o) => !o.length)];
    return { ready: false, seat, why: `No station leaves the crew their room for the ${String(t.name).toLowerCase()}: `
      + `a bulkhead ${t.end === 'fore' ? `${FORE_ROOM}″ forward of` : `${AFT_ROOM}″ aft of`} the seat at least.` };
  }

  // How high each tank may go at a station: from seat height (or lower, if
  // it is set lower) up to an inch under the sheer, in inch steps.
  const seatHeight = FEATURES.buoyancy.defaults().tanks[0].height;
  // Decked, a top stays under the deck beams; otherwise an inch under the sheer.
  const under = Math.max(UNDER_SHEER, deckUnderSheer(project) ?? 0);
  const heightsAt = (t, s) => {
    const keel = Math.min(...s.points.map((q) => q.z)), sheer = Math.max(...s.points.map((q) => q.z));
    const lo = Math.min(seatHeight, t.height), hi = sheer - keel - under;
    const out = [lo];
    for (let h = Math.floor(lo) + 1; h <= hi + 1e-9; h++) out.push(h);
    return out.filter((h) => h <= hi + 1e-9);
  };

  // Every placement, one station per tank, the aft ones aft of the fore ones.
  let placements = [[]];
  for (const o of options) placements = placements.flatMap((c) => o.map((s) => [...c, s]));
  placements = placements.filter((c) => {
    const aft = c.filter((_, k) => tankList[k].end !== 'fore'), fore = c.filter((_, k) => tankList[k].end === 'fore');
    return aft.every((a) => fore.every((b) => a.x < b.x));
  });

  // ── the quick float: tanks re-planned, the rest of the boat as built ──
  const H = prepareHull(base.sections);
  // The boat with its tanks taken out, weighed as built: each trial adds only
  // its own estimated plates to it, so no estimate of the present tanks enters
  // and the answer cannot depend on where they are now.
  const bare = (() => {
    const c = trialCopy(project);
    const f = c.features.find((q) => q.type === 'buoyancy');
    f.params = { ...f.params, tanks: (f.params?.tanks || []).map((t) => ({ ...t, on: false })) };
    const r = hydroReport(c, settings, hydro);
    return r.ready && r.weight?.mass?.items ? r : null;
  })();
  const shell = bare || base;
  const wood = shell.weight.mass.items.filter((q) => q.material !== 'foam').map((q) => ({ volume: q.volume, x: q.x, z: q.z }));
  // A tank's own wood, from its slices: the bulkhead is the section below the
  // top at its station (where a mould stays in, the frame is solid that far);
  // the top is the hull's breadth at that height along the tank. Swapping the
  // boat's present tanks' wood for each trial's keeps the quick float from
  // depending on where the tanks are now.
  const fr = featureParams(project, 'frames');
  const tankThick = (() => {
    const ply = settings.plankThickness > 0 ? settings.plankThickness : 0.5;
    return Math.max(1, Math.round((params.thickness || ply) / ply)) * ply;
  })();
  const bulkThick = fr ? (fr.thickness || 0.75) : tankThick;
  const plates = (t) => {
    const sl = t.slices;
    if (!sl?.length) return [];
    const end = t.end === 'aft' ? sl[sl.length - 1] : sl[0];
    // Where the mould stays in at the bulkhead station, its ring (along the
    // planking each side) and floor (across the keel) are already in the boat
    // and weighed with it: the bulkhead adds only the middle they leave open.
    // Counting the whole section would make the answer depend on where the
    // tanks are now, since those are weighed as built.
    const mode = fr ? (fr.moulds?.[t.station]?.mode || 'ring') : null;
    const solidTo = mode === 'solid' ? Infinity
      : mode === 'below' && Number.isFinite(fr.moulds?.[t.station]?.height) ? end.zs[0] + fr.moulds[t.station].height : -Infinity;
    // The frame's floor is at the floorboards' level where there are floors (frames.js does the same).
    const fz = model.sources.outfit.floors?.zTop;
    const floorTop = Number.isFinite(fz) && fz > end.zs[0] + 1 ? fz : end.zs[0] + (fr?.floor ?? 0);
    let A = 0, Az = 0;
    for (let k = 1; k < end.cum.length; k++) {
      let a = end.cum[k] - end.cum[k - 1];
      const zm = (end.zs[k] + end.zs[k - 1]) / 2, dz = end.zs[k] - end.zs[k - 1];
      if (fr) {
        if (zm <= solidTo || zm <= floorTop) a = 0;
        else {
          // the strip's breadth either side, and the ring's share of it
          const w0 = k > 1 ? (end.cum[k - 1] - end.cum[k - 2]) / (end.zs[k - 1] - end.zs[k - 2]) : a / dz;
          const w1 = a / dz;
          const ds = Math.hypot(dz, (w1 - w0) / 2);
          a = Math.max(0, a - 2 * (fr.ring ?? 2) * ds);
        }
      }
      A += a; Az += a * zm;
    }
    let T = 0, Tx = 0;
    for (const q of sl) {
      const m = q.cum.length - 1;
      const w = m > 0 ? (q.cum[m] - q.cum[m - 1]) / (q.zs[m] - q.zs[m - 1]) : 0;
      T += w * q.dx; Tx += w * q.dx * q.x;
    }
    return [
      ...(A > 0 ? [{ volume: A * bulkThick, x: t.x, z: Az / A }] : []),
      ...(T > 0 ? [{ volume: T * tankThick, x: Tx / T, z: t.top }] : []),
    ];
  };
  const lbPerIn3 = (hydro.plyDensity ?? DENSITY.ply) / 1728 * (1 + (base.weight.mass.allowance ?? 0.15));
  const weighs = !(hydro.hull > 0);               // a weight typed in stays as typed
  const W0 = shell.hull + shell.crew;
  const g0 = shell.all;
  // Only if the bare boat would not float: swap the present tanks' estimated wood out.
  const nowPlates = bare ? [] : (model.sources.outfit.tanks || []).flatMap(plates);
  const withPlates = (tanks) => {
    const items = [...tanks.flatMap(plates), ...nowPlates.map((q) => ({ ...q, volume: -q.volume }))];
    const dW = weighs ? items.reduce((n, q) => n + q.volume * lbPerIn3, 0) : 0;
    const W = W0 + dW;
    const g = !weighs ? g0 : {
      ...g0,
      x: (W0 * g0.x + items.reduce((n, q) => n + q.volume * lbPerIn3 * q.x, 0)) / W,
      z: (W0 * g0.z + items.reduce((n, q) => n + q.volume * lbPerIn3 * q.z, 0)) / W,
    };
    return { wood: [...wood, ...items], W, g };
  };
  const copy = trialCopy(project);
  const fp = copy.features.find((q) => q.type === 'buoyancy');
  // Each tank depends only on its own station and height: planned once each.
  const planned = new Map();
  const tankAt = (k, stn, h) => {
    const key = `${k}|${stn}|${h}`;
    if (!planned.has(key)) {
      fp.params = { ...params, tanks: params.tanks.map((t, i) => (i === tankList[k].i
        ? { ...t, on: true, station: stn, height: h } : { ...t, on: false })) };
      const plan = planTanks(copy, half, settings, hq);
      const bad = !plan || plan.tanks.length !== 1 || plan.findings.some((f) => f.level === 'error');
      planned.set(key, bad ? null : plan.tanks[0]);
    }
    return planned.get(key);
  };
  const quick = (stns, hts) => {
    const tanks = stns.map((stn, k) => tankAt(k, stn, hts[k]));
    const usable = tanks.every(Boolean);
    const volume = usable ? tanks.reduce((n, t) => n + t.volume, 0) : 0;
    if (!usable) return scored(null, volume, false);
    const b = withPlates(tanks);
    return scored(swamped(H, tanks, b.wood, b.W, b.g, { water: base.water }), volume, true);
  };

  const now = { stations: base.tanks.map((t) => String(t.station)), heights: base.tanks.map((t) => t.height) };
  const isNow = (stns, hts) => stns.every((s, k) => String(s) === now.stations[k])
    && hts.every((h, k) => Math.abs(h - now.heights[k]) < 1e-6);
  const total = placements.reduce((n, c) => n + c.reduce((m, s, k) => m * heightsAt(tankList[k], s).length, 1), 0);
  const trials = [];
  let done = 0;
  for (const [pi, combo] of placements.entries()) {
    let grid = [[]];
    combo.forEach((s, k) => { grid = grid.flatMap((hs) => heightsAt(tankList[k], s).map((h) => [...hs, h])); });
    for (const hts of grid) {
      if (trials.length >= MAX_QUICK) break;
      const stns = combo.map((s) => s.name);
      trials.push({ placement: pi, stations: stns, heights: hts, current: isNow(stns, hts), verified: false, ...quick(stns, hts) });
      if (++done % 8 === 0) { opts.onTrial?.(done, total, 'quick'); await pause(); }
    }
  }
  // What is there now may sit between the inch steps.
  if (!trials.some((t) => t.current)) {
    const pi = placements.findIndex((c) => c.every((s, k) => String(s.name) === now.stations[k]));
    if (pi >= 0) trials.push({ placement: pi, stations: now.stations, heights: now.heights, current: true, verified: false,
                               ...quick(now.stations, now.heights) });
  }

  // ── the full float, for the ones that matter ──
  const full = (t) => {
    if (t.verified) return;
    let r = base;
    if (!t.current) {
      const p = trialCopy(project);
      p.features.find((q) => q.type === 'buoyancy').params = withTanks(params, tankList, t.stations, t.heights);
      r = hydroReport(p, settings, hydro);
    }
    const usable = r.tanks.length === tankList.length;
    Object.assign(t, scored(r.swamped, r.tanks.reduce((n, q) => n + q.volume, 0), usable), { verified: true });
  };
  let fulls = 0;
  const cur = trials.find((t) => t.current);
  if (cur) full(cur);
  // Near the line between passing and not, the quick float can be wrong:
  // with frames in, the mould at a bulkhead station stays solid up to the
  // tank top, and that weight and wood move with the height. So in each
  // placement, everything no bigger than its smallest quick pass that came
  // close is floated in full too, smallest first, until one passes in full.
  const shortBy = (t) => (t.sinks ? Infinity
    : Math.max(0, BAIL_MARGIN - t.freeboard) + Math.max(0, Math.abs(t.trimDeg) - LEVEL_DEG));
  for (const pi of placements.keys()) {
    const mine = trials.filter((t) => t.placement === pi && t.usable);
    const firstPass = mine.filter((t) => t.ok).sort((a, b) => a.volume - b.volume)[0];
    const cap = firstPass ? firstPass.volume : Infinity;
    const queue = mine.filter((t) => t.volume <= cap + 1e-6 && (t.ok || shortBy(t) < NEAR))
      .sort((a, b) => a.volume - b.volume);
    let n = 0;
    for (const t of queue) {
      if (n >= PER_PLACEMENT || fulls >= MAX_FULL) break;
      if (!t.verified) { full(t); fulls++; n++; opts.onTrial?.(done, total, 'full'); await pause(); }
      if (t.ok) break;
    }
    // Nothing passed in full yet: the next quick passes up, until one does.
    if (!mine.some((t) => t.verified && t.ok)) {
      for (const t of mine.filter((q) => q.ok && !q.verified).sort((a, b) => a.volume - b.volume)) {
        if (n >= PER_PLACEMENT + 2 || fulls >= MAX_FULL) break;
        full(t); fulls++; n++; opts.onTrial?.(done, total, 'full'); await pause();
        if (t.ok) break;
      }
    }
  }

  const verified = trials.filter((t) => t.verified && t.usable);
  const passing = verified.filter((t) => t.ok).sort((a, b) => (Math.abs(a.volume - b.volume) > 0.01 * Math.max(a.volume, b.volume)
    ? a.volume - b.volume : Math.abs(a.trimDeg) - Math.abs(b.trimDeg)));
  let best = passing[0] || null;
  if (!best) {
    for (const t of trials.filter((q) => q.usable)) if (better(t, best)) best = t;
    if (best) full(best);
  }
  // Keep what is there when it already passes and is no bigger than the best.
  if (cur?.ok && best && cur.volume <= best.volume * 1.01) best = cur;
  return {
    ready: true, seat, room: { aft: AFT_ROOM, fore: FORE_ROOM }, level: LEVEL_DEG, margin: BAIL_MARGIN,
    tanks: tankList.map((t) => ({ i: t.i, name: t.name, end: t.end })),
    placements: placements.map((c) => c.map((s) => s.name)),
    trials, current: cur || null, best, ok: !!best?.ok,
    changed: !!best && !best.current,
  };
}

/** Write a trial's stations and heights into the project's buoyancy params. */
export function applyPlacement(project, result, trial = result.best) {
  const f = project.features.find((q) => q.type === 'buoyancy');
  const params = featureParams(project, 'buoyancy');
  if (!f || !params || !trial) return false;
  f.params = withTanks(params, result.tanks.map((t) => ({ i: t.i })), trial.stations, trial.heights);
  return true;
}
