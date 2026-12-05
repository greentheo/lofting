// Floors and floorboards (DESIGN-SPEC.md 4.1, phase 2).
//
// FLOORS are the timbers across the keel that tie the two sides of the bottom
// together and carry the floorboards. One at each station, standing in the
// station plane: sitting on the hog, fitted to the inside of the planking -
// joggled to the laps, the same sawtooth as a mould left in - and cut level
// on top. Every floor's top is at ONE height, so the floorboards lie flat; the
// keel's rocker makes the floors deeper amidships and shallower towards the
// ends, and where one would be too shallow to be worth having it is left out.
// A limber hole each side of the hog lets bilge water run along to the pump.
// Glued up from the plank ply, like the knees, and nested with the planks.
//
// Where a mould is left in as a frame, the frame's floor is set to the same
// height and IS the floor there.
//
// FLOORBOARDS are slats laid fore and aft on the floors, with gaps to drain,
// cleated together underneath into one removable panel a side. Each slat runs
// as far as the hull lets it at that height, ends no further past the last
// floor than an overhang, and has to rest on two floors at least.

import { featureParams } from './outfit.js';
import { joggle, planksAt, offsetInward } from './frames.js';

const fmtIn = (v) => `${(Math.round(v * 16) / 16).toString()}″`;

/** The keel timber's top (inside the hull) at x, and its siding. */
export function hogAt(timbers, x) {
  let top = null;
  for (const t of timbers || []) {
    if (t.key !== 'keel') continue;
    for (const piece of t.pieces) {
      if (!piece.at) continue;
      const P = piece.outline.map((q) => ({ x: q.u + piece.at.x, z: q.v + piece.at.z }));
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length];
        if ((a.x - x) * (b.x - x) <= 0 && Math.abs(b.x - a.x) > 1e-9) {
          const z = a.z + ((x - a.x) / (b.x - a.x)) * (b.z - a.z);
          top = top == null ? z : Math.max(top, z);
        }
      }
    }
  }
  return top;
}

/** Where a polyline first crosses key = val, from index `from` on. */
export function cross(line, key, val, from = 0) {
  for (let i = Math.max(0, from); i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    if ((a[key] - val) * (b[key] - val) <= 0 && Math.abs(b[key] - a[key]) > 1e-12) {
      const u = (val - a[key]) / (b[key] - a[key]);
      const at = (k, f) => (a[k] ?? a[f]) + ((b[k] ?? b[f]) - (a[k] ?? a[f])) * u;
      return { i, p: { y: at('y', 'y'), z: at('z', 'z'), d: (a.d ?? 0) + ((b.d ?? 0) - (a.d ?? 0)) * u,
                       my: at('my', 'y'), mz: at('mz', 'z') } };
    }
  }
  return null;
}

/**
 * The floors' level and each floor's shape. Worked out before the frames,
 * which take their floor height from it.
 *
 * @returns {{zTop, floors: Array, skipped: Array, findings}} or null if off
 */
export function planFloors(project, sections, planking, settings, timbers, framesParams) {
  const p = featureParams(project, 'floors');
  if (!p) return null;
  const scale = settings.scale || 1;
  const t = settings.plankThickness > 0 ? settings.plankThickness : null;
  const siding = Math.max(0.15, (settings.backboneThickness ?? 0.75) * scale * 1.5);
  const hs = siding / 2;
  const findings = [];
  const rows = [];
  for (const s of sections) {
    if (p.stations?.[s.station] === false) continue;
    const planks = planksAt(planking, s.station);
    if (!planks) continue;                                   // outside the planked hull
    const pts = s.points.map((q) => ({ y: q.y, z: q.z }));
    const keelZ = Math.min(...pts.map((q) => q.z));
    const hog = hogAt(timbers, s.x) ?? keelZ;
    rows.push({ s, pts, planks, hog });
  }
  if (!rows.length) return { p, zTop: null, floors: [], skipped: [], findings, hs };
  // One level for every floor: the given depth over the hog where it is lowest...
  let zTop = Math.min(...rows.map((r) => r.hog)) + p.height;
  // ...but where a mould stays in as a ring frame, the frame is the floor, and
  // its ring has to open out at that level at least a floorboard's width -
  // else the frame stands up through the floorboards. Raise the level to suit.
  const fp = framesParams !== undefined ? framesParams : featureParams(project, 'frames');
  const fb = featureParams(project, 'floorboards');
  const raisedBy = [];
  if (fp) {
    const need = fb ? fb.gap / 2 + fb.width : 4;
    const base = zTop;
    for (const r of rows) {
      if ((fp.moulds?.[r.s.station]?.mode || 'ring') !== 'ring') continue;
      if (base - r.hog < p.min) continue;                    // no floor there anyway
      const lappedHere = settings.lap > 0 && fp.joggles !== false && r.planks.length > 1 && t;
      const D = fp.ring + (lappedHere ? joggle(r.pts, r.planks, t).maxDepth : 0);
      const c = cross(offsetInward(r.pts, D), 'y', need);
      if (!c) continue;
      const want = c.p.z + 1 / 16;
      if (want > zTop) { raisedBy.push({ station: r.s.station, by: want - zTop }); zTop = want; }
    }
  }
  const floors = [], skipped = [];
  for (const r of rows) {
    const depth = zTop - r.hog;
    if (depth < p.min) { skipped.push({ station: r.s.station, x: r.s.x, depth }); continue; }
    const lapped = settings.lap > 0 && r.planks.length > 1 && t;
    const jog = lapped ? joggle(r.pts, r.planks, t) : { edge: r.pts.map((q) => ({ ...q, d: 0 })) };
    const edge = jog.edge;
    // Outboard of the hog and the limber hole, up the planking to the top.
    const c0 = cross(edge, 'y', hs + p.limber);
    if (!c0) { skipped.push({ station: r.s.station, x: r.s.x, depth, narrow: true }); continue; }
    const c1 = cross(edge, 'z', zTop, c0.i);
    const E0 = c0.p;
    const run = [E0, ...edge.slice(c0.i + 1, c1 ? c1.i + 1 : edge.length)];
    const Etop = c1 ? c1.p : { ...edge[edge.length - 1] };
    run.push(Etop);
    const limberTop = Math.max(E0.z, Math.min(r.hog, E0.z + p.limber));
    const right = [{ y: hs, z: r.hog }, { y: hs, z: limberTop }, ...run.map((q) => ({ y: q.y, z: q.z }))];
    const half = right.map((q) => ({ u: q.y, v: q.z }));
    const full = [...half, ...half.slice().reverse().map((q) => ({ u: -q.u, v: q.v }))]
      .filter((q, i, a) => !i || Math.hypot(q.u - a[i - 1].u, q.v - a[i - 1].v) > 1e-7);
    floors.push({
      station: r.s.station, x: r.s.x, depth, hog: r.hog, zTop, half: right, full,
      topY: Etop.y,
      // Where the floor bears on the planking: each joggle point taken back
      // out by its depth, onto the mould line the planks' landings lie on.
      contacts: run.map((q) => ({ x: r.s.x, y: q.my ?? q.y, z: q.mz ?? q.z })),
    });
  }
  if (raisedBy.length) {
    const lo = Math.min(...rows.map((r) => r.hog)) + p.height;
    findings.push({
      check: 'floors', level: 'note', size: 0,
      title: `Floors raised ${fmtIn(zTop - lo)} to clear the frames' rings`,
      text: `The frame${raisedBy.length > 1 ? 's' : ''} at ${raisedBy.map((q) => q.station).join(', ')} `
        + `${raisedBy.length > 1 ? 'are' : 'is'} the floor there, and ${raisedBy.length > 1 ? 'their rings' : 'its ring'} `
        + 'only open out wide enough for a floorboard this high up. Narrow the frames\' ring, or make those moulds '
        + 'solid below the floor, to bring the floorboards down.',
      at: { x: rows[0].s.x, y: 0, z: zTop },
    });
  }
  if (skipped.length) {
    findings.push({
      check: 'floors', level: 'note', size: 0,
      title: `No floor at ${skipped.map((q) => (q.narrow ? `${q.station} (too narrow)` : q.station)).join(', ')}`,
      text: `The keel rises there, and a floor level with the others would be under ${fmtIn(p.min)} deep over the hog. `
        + 'The planks are tied across by the hog alone at those stations; lower the floors, or let the '
        + 'floorboards stop short of them.',
      at: { x: skipped[0].x, y: 0, z: zTop },
    });
  }
  return { p, zTop, floors, skipped, findings, hs };
}

/**
 * Floor parts, slats and cleats, as the outfit takes them.
 * @param plan    from planFloors
 * @param frames  from mouldFrames, or null: frames left in are floors too
 * @param hq      the hull query (inside of the planking)
 */
export function buildFloors(project, plan, frames, hq, settings, bulkheads = []) {
  const out = { sheet: [], stock: [], model: [], findings: [...(plan?.findings || [])] };
  if (!plan || plan.zTop == null) return out;
  const { p, zTop } = plan;
  const ply = settings.plankThickness > 0 ? settings.plankThickness : 0.5;
  const layers = Math.max(1, Math.round(p.thickness / ply));
  const thick = layers * ply;
  const scale = settings.scale || 1;

  // Floors - except where a frame stays in, which is the floor there.
  const supports = [];
  for (const f of plan.floors) {
    // A tank's bulkhead is the floor at its station, and nothing passes it.
    if (bulkheads.some((b) => String(b.station) === String(f.station))) {
      supports.push({ x: f.x, topY: 0, blocks: true, station: f.station });
      continue;
    }
    const fr = frames?.frames.get(String(f.station));
    if (fr) {
      supports.push({ x: f.x, topY: fr.mode === 'ring' ? Math.max(0, (fr.ringAtFloor || 0)) : f.topY,
                      blocks: fr.mode !== 'ring', frame: true, station: f.station });
      continue;
    }
    supports.push({ x: f.x, topY: f.topY, station: f.station });
    const us = f.full.map((q) => q.u), vs = f.full.map((q) => q.v);
    const minU = Math.min(...us), minV = Math.min(...vs);
    out.sheet.push({
      id: `outfit-floor-${f.station}`, kind: 'outfit', name: `Floor ${f.station}`, qty: layers,
      outline: f.full.map((q) => ({ u: q.u - minU, v: q.v - minV })),
      length: Math.max(...us) - minU, width: Math.max(...vs) - minV, marks: [],
      note: `glue up ${layers} layer${layers > 1 ? 's' : ''} of ${fmtIn(ply)} ply`
        + `${Math.abs(thick - p.thickness) > 1e-6 ? ` = ${fmtIn(thick)}` : ''}; top ${fmtIn(f.depth)} over the hog, `
        + 'limber holes each side of it',
    });
    out.model.push({
      id: `outfit-floor-${f.station}`, kind: 'board', outfit: true, feature: 'floors', step: 'floors',
      name: `Floor ${f.station}`, side: null, station: f.station, x: f.x,
      flat: f.full, target: f.full.map((q) => ({ x: f.x, y: q.u, z: q.v })),
      thickness: thick, toward: { x: 1, y: 0, z: 0 },
      contacts: f.contacts, topZ: zTop,
      notes: [`${fmtIn(f.depth)} deep over the hog`, `${layers} × ${fmtIn(ply)} ply`],
      weight: null,
    });
  }

  // Floorboards.
  const fb = featureParams(project, 'floorboards');
  if (!fb) return out;
  const span = supports.filter((q) => !q.blocks).sort((a, b) => a.x - b.x);
  // Bulkheads and solid moulds carry the slat ends on ledgers, so they count.
  const solid = supports.filter((q) => q.blocks).length
    + bulkheads.filter((b) => !supports.some((q) => Math.abs(q.x - b.x) < 1e-6)).length;
  if (!span.length || span.length + solid < 2) {
    out.findings.push({ check: 'floors', level: 'warn', size: 0,
      title: 'The floorboards have nothing to rest on',
      text: 'They lie on the floors, and fewer than two floors are in. Switch on floors, or lower them.' });
    return out;
  }
  for (const q of supports.filter((s) => s.blocks)) {
    if (q.x > span[0].x && q.x < span[span.length - 1].x) {
      out.findings.push({ check: 'floors', level: 'note', size: 0,
        title: `The floorboards run into the bulkhead at ${q.station}`,
        text: 'That mould is left solid above the floor level. Make the floorboards in two panels, one each side of it.',
        at: { x: q.x, y: 0, z: zTop } });
    }
  }
  const zBot = zTop, zUp = zTop + fb.thick;
  // A bulkhead, or a mould left solid above the floors, stops the floorboards
  // - and carries their ends on a ledger screwed across its face.
  const ledgers = supports.filter((q) => q.blocks)
    .concat(bulkheads.filter((b) => !supports.some((q) => Math.abs(q.x - b.x) < 1e-6)).map((b) => ({ x: b.x, station: b.station })));
  const x0 = Math.min(span[0].x - fb.overhang, ...ledgers.filter((q) => q.x < span[0].x).map((q) => q.x));
  const x1 = Math.max(span[span.length - 1].x + fb.overhang, ...ledgers.filter((q) => q.x > span[span.length - 1].x).map((q) => q.x));
  const butt = 0.5;                                        // slat end clear of the bulkhead's middle
  // How far out a slat may reach at x: inside the planking (both its faces)
  // less the clearance, and at a support no further than the support goes.
  const room = (x) => {
    const a = hq.breadthAt(x, zBot), b = hq.breadthAt(x, zUp);
    return a == null || b == null ? -Infinity : Math.min(a, b) - fb.clearance;
  };
  // What a slat must not run through: every floor and frame it does not rest
  // on - a floor that does not reach out under it, a frame's ring closing in
  // below it, a frame at a station with no floor (its ring sits higher), and
  // a mould left solid. A slat stops this far short of one.
  const across = [...supports];
  for (const b of bulkheads) {
    if (!supports.some((q) => Math.abs(q.x - b.x) < 1e-6)) across.push({ x: b.x, topY: 0, blocks: true, station: b.station });
  }
  for (const fr of frames?.frames.values() || []) {
    if (supports.some((q) => Math.abs(q.x - fr.x) < 1e-6)) continue;
    across.push({ x: fr.x, topY: fr.mode === 'ring' && Math.abs(fr.floorTop - zTop) < 1e-6 ? (fr.ringAtFloor || 0) : 0,
                  blocks: fr.mode !== 'ring', frame: true, station: fr.station });
  }
  const shy = 0.5;
  const clear = (lo, hi, yOut) => !across.some((q) => q.x > lo - shy - 1e-9 && q.x < hi + shy + 1e-9
    && (q.blocks || q.topY < yOut - 1e-9));
  const slats = [];
  // One slat at yIn..yOut: from the middle support out each way, while the
  // hull has room and nothing it cannot rest on is in the way.
  const lay = (yIn, yOut) => {
    const under = span.filter((q) => q.topY >= yOut - 1e-9);
    if (!under.length) return null;
    const mid = under[Math.floor(under.length / 2)].x;
    if (!clear(mid, mid, yOut)) return null;
    const step = 1;
    let a = mid, b = mid;
    while (a - step >= x0 && room(a - step) >= yOut && clear(a - step, a, yOut)) a -= step;
    while (b + step <= x1 && room(b + step) >= yOut && clear(b, b + step, yOut)) b += step;
    // Stopped just short of a bulkhead: butt up to it, on its ledger.
    const ends = [];
    const la = ledgers.find((q) => q.x < a + 1e-9 && a - q.x <= shy + step + butt + 1e-9 && room(q.x + butt) >= yOut);
    if (la) { a = la.x + butt; ends.push(la); }
    const lb = ledgers.find((q) => q.x > b - 1e-9 && q.x - b <= shy + step + butt + 1e-9 && room(q.x - butt) >= yOut);
    if (lb) { b = lb.x - butt; ends.push(lb); }
    const on = [...under.filter((q) => q.x >= a - 1e-9 && q.x <= b + 1e-9), ...ends];
    return on.length < 2 ? null : { yIn, yOut, x0: a, x1: b, on, ends };
  };
  for (let k = 0; ; k++) {
    const yIn = fb.gap / 2 + k * (fb.width + fb.gap);
    let sl = lay(yIn, yIn + fb.width);
    // The outermost slat may be ripped narrower to fill out to the floors' ends.
    for (let w = fb.width - 0.25; !sl && w >= fb.width / 2 - 1e-9; w -= 0.25) {
      sl = lay(yIn, yIn + w);
      if (sl) sl.ripped = true;
    }
    if (!sl) break;
    slats.push({ k, ...sl });
    if (sl.ripped) break;
  }
  if (!slats.length) {
    out.findings.push({ check: 'floors', level: 'warn', size: 0, title: 'No room for floorboards',
      text: 'Not one slat reaches across two floors inside the planking at the floors\' height.' });
    return out;
  }
  const rect = (x, y0, y1, z0, z1) => [{ x, y: y0, z: z1 }, { x, y: y0, z: z0 }, { x, y: y1, z: z0 }, { x, y: y1, z: z1 }];
  for (const sl of slats) {
    const xs = [sl.x0, (sl.x0 + sl.x1) / 2, sl.x1];
    for (const [side, sg] of [['port', 1], ['stbd', -1]]) {
      out.model.push({
        id: `outfit-slat-${sl.k}-${side}`, kind: 'stick', outfit: true, feature: 'floorboards', step: 'floorboards',
        name: `Floorboard slat ${sl.k + 1} (${side === 'port' ? 'port' : 'starboard'})`, side,
        rails: xs.map((x) => rect(x, sg * sl.yIn, sg * sl.yOut, zBot, zUp)),
        slat: { x0: sl.x0, x1: sl.x1, yIn: sl.yIn, yOut: sl.yOut, z: zBot },
        notes: [`${fmtIn(fb.thick)} × ${fmtIn(sl.yOut - sl.yIn)}${sl.ripped ? ' (ripped down)' : ''}, ${fmtIn(sl.x1 - sl.x0)} long`,
                `on ${sl.on.length} floors`],
      });
    }
    out.stock.push({ name: `Floorboard slat ${sl.k + 1}`, t: fb.thick, w: sl.yOut - sl.yIn, length: sl.x1 - sl.x0 + 1, qty: 2,
                     group: 'floorboards', note: `${sl.ripped ? 'ripped down to fit; ' : ''}rests on ${sl.on.length} floors; `
                       + `${fmtIn(fb.gap)} gaps to drain` });
  }
  // Cleats under each side's slats, in the bays between floors, holding them
  // together as one panel: one at each end bay and one amidships.
  const outer = slats[slats.length - 1].yOut;
  const bays = [];
  for (let i = 0; i + 1 < span.length; i++) bays.push((span[i].x + span[i + 1].x) / 2);
  const pick = [...new Set([bays[0], bays[Math.floor(bays.length / 2)], bays[bays.length - 1]])];
  const cw = 1.5 * Math.min(1, scale) || 1.5, ch = 0.75;
  let cleats = 0, cleatLen = 0;
  for (const [j, x] of pick.entries()) {
    const reach = Math.min(outer, (hq.breadthAt(x, zBot - ch) ?? 0) - fb.clearance);
    if (reach <= fb.gap / 2 + fb.width) continue;
    cleats += 1; cleatLen = Math.max(cleatLen, reach - fb.gap / 2);
    for (const [side, sg] of [['port', 1], ['stbd', -1]]) {
      const ys = [fb.gap / 2, (fb.gap / 2 + reach) / 2, reach].map((y) => sg * y);
      out.model.push({
        id: `outfit-cleat-${j}-${side}`, kind: 'stick', outfit: true, feature: 'floorboards', step: 'floorboards',
        name: `Floorboard cleat (${side === 'port' ? 'port' : 'starboard'})`, side,
        rails: ys.map((y) => [{ x: x - cw / 2, y, z: zBot }, { x: x - cw / 2, y, z: zBot - ch },
                              { x: x + cw / 2, y, z: zBot - ch }, { x: x + cw / 2, y, z: zBot }]),
        notes: ['across the underside, between floors'],
      });
    }
  }
  // A ledger across each bulkhead face the slats butt against.
  const used = new Map();
  for (const sl of slats) for (const q of sl.ends || []) used.set(q.x, { q, reach: Math.max(used.get(q.x)?.reach || 0, sl.yOut) });
  let li = 0;
  for (const { q, reach } of used.values()) {
    const side = q.x < (span[0].x + span[span.length - 1].x) / 2 ? 1 : -1;      // which face the slats come from
    const xa = q.x + side * butt, xb = xa + side * cw;
    const ys = [-reach, 0, reach];
    out.model.push({
      id: `outfit-ledger-${li++}`, kind: 'stick', outfit: true, feature: 'floorboards', step: 'floorboards',
      name: `Floorboard ledger at ${q.station}`, side: null,
      rails: ys.map((y) => [{ x: xa, y, z: zBot }, { x: xa, y, z: zBot - ch }, { x: xb, y, z: zBot - ch }, { x: xb, y, z: zBot }]),
      notes: [`screwed across the ${q.station} bulkhead, its top at the floors' level`],
    });
    out.stock.push({ name: `Floorboard ledger at ${q.station}`, t: ch, w: cw, length: 2 * reach + 1, qty: 1, group: 'floorboards',
                     note: 'across the bulkhead face at the floors\' level: the slat ends rest on it' });
  }
  if (cleats) {
    out.stock.push({ name: 'Floorboard cleat', t: ch, w: cw, length: cleatLen + 1, qty: 2 * cleats, group: 'floorboards',
                     note: 'across the slats\' undersides between floors: one panel a side, lifts out' });
  }
  return out;
}
