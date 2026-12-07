// Buoyancy tanks (DESIGN-SPEC.md 4.4, phase 3).
//
// A tank is the end of the boat closed off: a BULKHEAD standing at a station,
// from the planking up to the tank's top, and a flat TOP across the hull at
// that height, out to the transom (a stern tank, under the stern sheets) or
// to the stem (a bow tank). Sealed, the space inside is air; or it is filled
// with foam, which floats a little less and cannot leak.
//
// Where a mould stays in as a frame at that station, the frame is the
// bulkhead: it is left solid below the tank's top (the frames' "solid below"
// mode), so there is no second part. Otherwise the bulkhead is cut from the
// station's own section, joggled to the laps like a floor, and notched over
// the hog; glued up from the plank ply like the knees.
//
// The tank's volume is the inside of the hull below its top, between the
// bulkhead and the end of the boat, worked out from the hull query's breadths
// in thin slices. That table is what the Float tab floats the swamped boat on.

import { featureParams } from './outfit.js';
import { joggle, planksAt } from './frames.js';
import { hogAt, cross } from './floors.js';
import { portPlace, circleMarks } from './deck.js';

const fmtIn = (v) => `${(Math.round(v * 16) / 16).toString()}″`;
const UP = { x: 0, y: 0, z: 1 };

/** The default bulkhead station: the one nearest a share of the length in from the end. */
function defaultStation(stations, hq, end) {
  const L = hq.xMax - hq.xMin;
  // The bow is fine, so a bow tank reaches further in for the same air.
  const want = end === 'aft' ? hq.xMin + 0.22 * L : hq.xMax - 0.3 * L;
  const inside = stations.filter((s) => s.x > hq.xMin + 6 && s.x < hq.xMax - 6);
  if (!inside.length) return null;
  return inside.reduce((b, s) => (Math.abs(s.x - want) < Math.abs(b.x - want) ? s : b));
}

/**
 * The inside of the hull between x0 and x1, below z = top, in slices: what
 * tankBelow (stability.js) reads the swamped waterline off.
 */
export function tankTable(hq, x0, x1, top, z0, opts = {}) {
  const len = x1 - x0;
  const n = Math.max(2, Math.ceil(len / (opts.dx || 1)));
  const dx = len / n;
  const m = Math.max(4, Math.ceil((top - z0) / (opts.dz || 0.25)));
  const dz = (top - z0) / m;
  const slices = [];
  let V = 0, Mx = 0, Mz = 0;
  for (let i = 0; i < n; i++) {
    const x = x0 + (i + 0.5) * dx;
    const zs = [z0], cum = [0];
    let prev = 2 * (hq.breadthAt(x, z0) ?? 0), acc = 0, mz = 0;
    for (let k = 1; k <= m; k++) {
      const z = z0 + k * dz;
      const w = 2 * (hq.breadthAt(x, z) ?? 0);
      acc += ((prev + w) / 2) * dz;
      mz += ((prev * (z - dz) + w * z) / 2) * dz;
      zs.push(z); cum.push(acc);
      prev = w;
    }
    slices.push({ x, dx, zs, cum });
    V += acc * dx; Mx += acc * dx * x; Mz += mz * dx;
  }
  return { slices, top, volume: V, cx: V > 0 ? Mx / V : (x0 + x1) / 2, cz: V > 0 ? Mz / V : top };
}

/**
 * Where each tank goes and how big it is. Worked out before the frames, which
 * take a bulkhead station's mould as "solid below" the tank top.
 *
 * @param {Array} half  the real stations' sections on the mould line
 */
export function planTanks(project, half, settings, hq) {
  const p = featureParams(project, 'buoyancy');
  if (!p || !hq) return null;
  const stations = half.filter((s) => s.points.length >= 2).slice().sort((a, b) => a.x - b.x);
  const z0 = Math.min(...stations.flatMap((s) => s.points.map((q) => q.z))) - 0.5;
  const findings = [];
  const tanks = [];
  for (const [i, t] of (p.tanks || []).entries()) {
    if (t.on === false) continue;
    const end = t.end === 'fore' ? 'fore' : 'aft';
    const name = t.name || (end === 'aft' ? 'Stern tank' : 'Bow tank');
    const st = (t.station != null && stations.find((s) => String(s.station) === String(t.station)))
      || defaultStation(stations, hq, end);
    if (!st) {
      findings.push({ check: 'buoyancy', level: 'warn', size: 0, title: `No station for the ${name.toLowerCase()}`,
        text: 'Its bulkhead stands at a station, and there is none far enough in from the end.' });
      continue;
    }
    const keelV = Math.min(...st.points.map((q) => q.z));
    const sheerZ = Math.max(...st.points.map((q) => q.z));
    const top = keelV + t.height;
    if (top > sheerZ - 1) {
      findings.push({ check: 'buoyancy', level: 'error', size: top - sheerZ + 1,
        title: `The ${name.toLowerCase()}'s top is ${top > sheerZ ? 'above' : 'right at'} the sheer`,
        text: `At ${st.station} the sheer is ${fmtIn(sheerZ - keelV)} above the keel. Lower the tank top.`,
        at: { x: st.x, y: 0, z: top } });
      continue;
    }
    const [x0, x1] = end === 'aft' ? [hq.xMin, st.x] : [st.x, hq.xMax];
    const table = tankTable(hq, x0, x1, top, z0);
    // Clashes: the tanks overlap, or a thwart is inside one.
    tanks.push({ key: `${end}-${i}`, i, name, end, station: st.station, x: st.x, x0, x1, top, height: t.height,
                 keelV, section: st, foam: !!p.foam, ...table });
  }
  const aft = tanks.filter((t) => t.end === 'aft'), fore = tanks.filter((t) => t.end === 'fore');
  for (const a of aft) for (const f of fore) {
    if (a.x1 > f.x0) {
      findings.push({ check: 'buoyancy', level: 'error', size: a.x1 - f.x0, title: `The ${a.name.toLowerCase()} and the ${f.name.toLowerCase()} overlap`,
        text: 'Their bulkheads are at stations the wrong way round. Move one of them.' });
    }
  }
  return { p, tanks, findings };
}

/**
 * The tanks' parts: bulkheads (where no frame stays in) and tops.
 * @param frames  from mouldFrames, or null
 */
export function buildTanks(project, plan, frames, hq, settings, planking, timbers, opts = {}) {
  const out = { sheet: [], stock: [], model: [], hardware: [], findings: [...(plan?.findings || [])] };
  if (!plan?.tanks.length) return out;
  const { p } = plan;
  const scale = settings.scale || 1;
  const t = settings.plankThickness > 0 ? settings.plankThickness : null;
  const ply = t || 0.5;
  const layers = Math.max(1, Math.round(p.thickness / ply));
  const thick = layers * ply;
  const siding = Math.max(0.15, (settings.backboneThickness ?? 0.75) * scale * 1.5);
  const hs = siding / 2;
  const note = `glue up ${layers} layer${layers > 1 ? 's' : ''} of ${fmtIn(ply)} ply`
    + `${Math.abs(thick - p.thickness) > 1e-6 ? ` = ${fmtIn(thick)}` : ''}`;
  const sheetOf = (id, name, flat, what) => {
    const us = flat.map((q) => q.u), vs = flat.map((q) => q.v);
    const minU = Math.min(...us), minV = Math.min(...vs);
    return { id, kind: 'outfit', name, qty: layers, outline: flat.map((q) => ({ u: q.u - minU, v: q.v - minV })),
             length: Math.max(...us) - minU, width: Math.max(...vs) - minV, marks: [], note: `${note}; ${what}` };
  };

  for (const tank of plan.tanks) {
    const s = tank.section;
    // ── the bulkhead ──
    const fr = frames?.frames.get(String(tank.station));
    if (fr) {
      tank.bulkhead = { frame: true };
    } else {
      const pts = s.points.map((q) => ({ y: q.y, z: q.z }));
      const planks = planksAt(planking, s.station);
      const lapped = settings.lap > 0 && planks && planks.length > 1 && t;
      const edge = lapped ? joggle(pts, planks, t).edge : pts.map((q) => ({ ...q, d: 0 }));
      const hog = hogAt(timbers, s.x) ?? tank.keelV;
      const c0 = cross(edge, 'y', hs);
      const c1 = c0 && cross(edge, 'z', tank.top, c0.i);
      if (!c0 || !c1) {
        out.findings.push({ check: 'buoyancy', level: 'warn', size: 0, title: `No bulkhead at ${s.station}`,
          text: 'The section there does not reach across to the tank top.', at: { x: s.x, y: 0, z: tank.top } });
        continue;
      }
      const run = [c0.p, ...edge.slice(c0.i + 1, c1.i + 1), c1.p];
      const right = [{ y: hs, z: Math.max(hog, c0.p.z) }, ...run.map((q) => ({ y: q.y, z: q.z })), { y: 0, z: tank.top }];
      const half = right.map((q) => ({ u: q.y, v: q.z }));
      const full = [...half.slice(0, -1), ...half.slice(0, -1).reverse().map((q) => ({ u: -q.u, v: q.v }))]
        .filter((q, i, a) => !i || Math.hypot(q.u - a[i - 1].u, q.v - a[i - 1].v) > 1e-7);
      const id = `outfit-bulkhead-${tank.key}`;
      out.sheet.push(sheetOf(id, `${tank.name} bulkhead`, full, `at ${s.station}, notched over the hog; seal it all round`));
      out.model.push({
        id, kind: 'board', outfit: true, feature: 'buoyancy', step: 'tanks', name: `${tank.name} bulkhead`,
        side: null, station: s.station, x: s.x,
        flat: full, target: full.map((q) => ({ x: s.x, y: q.u, z: q.v })),
        thickness: thick, toward: { x: tank.end === 'aft' ? -1 : 1, y: 0, z: 0 },
        contacts: run.map((q) => ({ x: s.x, y: q.my ?? q.y, z: q.mz ?? q.z })),
        notes: [`at ${s.station}`, `up to ${fmtIn(tank.height)} above the keel`, `${layers} × ${fmtIn(ply)} ply`],
      });
      tank.bulkhead = { frame: false, id };
    }

    // ── the top ──
    const xa = tank.end === 'aft' ? (hq.endX('aft', tank.top) ?? hq.xMin) : tank.x;
    const xf = tank.end === 'aft' ? tank.x : (hq.endX('fore', tank.top) ?? hq.xMax);
    const n = Math.max(3, Math.ceil((xf - xa) / 2) + 1);
    const edge = [];
    for (let k = 0; k < n; k++) {
      const x = xa + ((xf - xa) * k) / (n - 1);
      const b = hq.breadthAt(x, tank.top);
      if (b != null) edge.push({ x, y: b });
    }
    if (edge.length < 2) continue;
    const portEdge = edge.map((q) => ({ u: q.x - xa, v: q.y }));
    const stbd = portEdge.slice().reverse().map((q) => ({ u: q.u, v: -q.v }));
    const flat = [...portEdge, ...stbd].filter((q, i, a) => !i || Math.hypot(q.u - a[i - 1].u, q.v - a[i - 1].v) > 1e-7);
    const id = `outfit-tanktop-${tank.key}`;
    const width = 2 * Math.max(...edge.map((q) => q.y));
    // A screw-in inspection port, to get a hand and a sponge in and dry it out.
    let port = null;
    if (p.ports && p.port > 0) {
      const r = p.port / 2;
      const at = portPlace(tank, xa, xf, hq, r, (opts.frameXs || []).filter((x) => Math.abs(x - tank.x) > 0.5),
                           opts.frameThick ?? 0.75);
      if (at) port = { x: at.x, y: 0, z: tank.top + thick, r };
      else {
        out.findings.push({ check: 'buoyancy', level: 'warn', size: p.port,
          title: `No room for a ${fmtIn(p.port)} port in the ${tank.name.toLowerCase()} top`,
          text: 'Between its ends and the frames inside it the top is not wide or long enough for the port '
            + `with ${fmtIn(1)} of wood round it. Use a smaller port, or move the bulkhead.`,
          at: { x: tank.x, y: 0, z: tank.top }, parts: [id] });
      }
    }
    const topPart = sheetOf(id, `${tank.name} top`, flat, 'on cleats round the inside of the planking'
      + (port ? `; cut the ${fmtIn(p.port)} hole for the screw-in port in the top layer only, and bed the port's flange in sealant` : ''));
    if (port) {
      const minU = Math.min(...flat.map((q) => q.u)), minV = Math.min(...flat.map((q) => q.v));
      topPart.marks.push(...circleMarks(port.x - xa - minU, -minV, port.r, `${fmtIn(p.port)} port`));
      out.hardware.push({ name: `Screw-in inspection port, ${fmtIn(p.port)}`, qty: 1,
        note: `${tank.name.toLowerCase()} top; O-ring sealed, bedded in sealant` });
    }
    out.sheet.push(topPart);
    out.model.push({
      id, kind: 'board', outfit: true, feature: 'buoyancy', step: 'tanks', name: `${tank.name} top`, side: null,
      flat, target: flat.map((q) => ({ x: xa + q.u, y: q.v, z: tank.top })),
      thickness: thick, toward: UP, port, tankKey: tank.key,
      contacts: edge.slice(1, -1).map((q) => ({ x: q.x, y: q.y, z: tank.top })),
      notes: [`${fmtIn(xf - xa)} × ${fmtIn(width)}`, `${fmtIn(tank.height)} above the keel at ${tank.station}`,
              `${(tank.volume / 1728).toFixed(1)} ft³ ${tank.foam ? 'of foam' : 'of air'}`],
    });
  }
  return out;
}

/** Every frame's mould mode, with the tanks' bulkhead stations made solid below their tops. */
export function framesWithTanks(fp, plan) {
  if (!fp || !plan?.tanks.length) return fp;
  const moulds = { ...(fp.moulds || {}) };
  for (const t of plan.tanks) moulds[t.station] = { ...(moulds[t.station] || {}), mode: 'below', height: t.height };
  return { ...fp, moulds };
}
