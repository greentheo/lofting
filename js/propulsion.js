// The motor (DESIGN-SPEC.md 8.2, hull E): an outboard on the transom, or an
// inboard electric.
//
// OUTBOARD. A motor is made for one transom height - the shaft: 15″ short,
// 20″ long, 25″ extra-long - measured, as the Coast Guard measures it, from
// the bottom's centreline carried aft to the top of the transom where the
// motor clamps on. A transom taller than the shaft is cut down to it in a
// NOTCH the motor's width, and a notch lets in what comes over it, so a
// MOTOR WELL closes it off inside: a bulkhead across the boat a well's length
// forward of the transom and a floor between, above the waterline so it
// drains back out through scuppers in the transom.
//
// INBOARD ELECTRIC. A motor on two BEDS on the bottom, its shaft run aft and
// down through a SHAFT LOG on the centreline to a propeller under the hull,
// clear of it by 15% of its diameter (rule of thumb), a RUDDER hung on the
// transom behind it, and a BATTERY BOX. The motor goes forward enough that
// the shaft is no steeper than about 10° - every degree of shaft angle is
// thrust pushing down instead of ahead (rule of thumb: keep it under 12°).
//
// Weights: the motor, its fuel or batteries go to the Float tab as machinery,
// where they are, so the trim and the planing figures see them.

const fmtIn = (v) => {
  const t = Math.round(v * 16); let n = t % 16, d = 16;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  const w = Math.floor(t / 16);
  return `${t < 0 ? '-' : ''}${Math.abs(w) || !n ? Math.abs(w) : ''}${w && n ? ' ' : ''}${n ? `${Math.abs(n)}/${d}` : ''}″`;
};
const deg = (r) => (r * 180) / Math.PI;

/** A four-stroke outboard's weight from its horsepower (typical of current motors). */
const OUTBOARD_LB = [[2.5, 30], [6, 55], [9.9, 85], [15, 100], [20, 110], [25, 140], [40, 210], [60, 250], [90, 350], [115, 380]];
export function outboardWeight(hp) {
  const T = OUTBOARD_LB;
  if (hp <= T[0][0]) return T[0][1];
  for (let i = 0; i + 1 < T.length; i++) {
    const [h0, w0] = T[i], [h1, w1] = T[i + 1];
    if (hp <= h1) return w0 + ((hp - h0) / (h1 - h0)) * (w1 - w0);
  }
  return T[T.length - 1][1] + 3 * (hp - T[T.length - 1][0]);
}
const GAS_LB_PER_GAL = 6.1;
const LIFEPO4_LB_PER_KWH = 18;          // cells, case and BMS
const IN3_PER_WH = 0.38;                // a packaged LiFePO4 battery's bulk (48 V 100 Ah: about 20 × 10 × 9″)
const electricMotorLb = (kw) => 12 + 5 * kw;

/**
 * The Coast Guard's horsepower capacity for an outboard boat (33 CFR 183.53):
 * factor = length × transom width, both in feet. Up to 52 a table; over 52.5
 * a formula, raised to the next multiple of 5. A flat-bottom hard-chine boat
 * of factor 52 or less drops one step. Quoted as that rule; it certifies nothing.
 */
export function hpCapacity({ lengthFt, transomFt, remote = false, transomIn = 0, flatBottom = false }) {
  const F = lengthFt * transomFt;
  const steps = [3, 5, 7.5, 10, 15];
  if (Math.round(F) <= 52) {
    const f = Math.round(F);
    let i = f <= 35 ? 0 : f <= 39 ? 1 : f <= 42 ? 2 : f <= 45 ? 3 : 4;
    if (flatBottom) i = Math.max(0, i - 1);
    return { factor: F, hp: steps[i], how: `the table for a factor of ${f}${flatBottom ? ', one step down for a flat bottom' : ''}` };
  }
  let hp, how;
  if (remote && transomIn >= 20) { hp = 2 * F - 90; how = '2 × factor − 90 (remote steering, transom 20″ or more)'; }
  else if (flatBottom) { hp = 0.5 * F - 15; how = '0.5 × factor − 15 (flat bottom, tiller or a transom under 20″)'; }
  else { hp = 0.8 * F - 25; how = '0.8 × factor − 25 (tiller steering, or a transom under 20″)'; }
  return { factor: F, hp: Math.ceil(hp / 5 - 1e-9) * 5, how };
}

/** The inside half-section at x from z0 up to z1, as (y, z), every inch or so. */
function insideSection(hq, x, z0, z1) {
  const n = Math.max(4, Math.ceil((z1 - z0) / 1));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const z = z0 + ((z1 - z0) * i) / n;
    const y = hq.breadthAt(x, z);
    if (y != null) out.push({ y, z });
  }
  return out;
}

/** Height of the inside bottom at (x, y): the lowest z whose breadth reaches y. */
function bottomAt(hq, x, y) {
  const k = hq.keelAt(x);
  let lo = k, hi = hq.sheerAt(x).z;
  if ((hq.breadthAt(x, hi) ?? 0) < y) return null;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if ((hq.breadthAt(x, m) ?? 0) >= y) hi = m; else lo = m;
  }
  return hi;
}

/** A flat plate across the boat at x, from a half outline (y, z), mirrored. */
function athwartPlate(id, name, x, half, thickness, toward, notes) {
  const full = [...half.map((q) => ({ u: q.y, v: q.z })), ...half.slice().reverse().map((q) => ({ u: -q.y, v: q.z }))];
  return { id, kind: 'board', outfit: true, feature: 'propulsion', step: 'motor', name, side: null, material: 'ply', x,
           flat: full, target: full.map((q) => ({ x, y: q.u, z: q.v })), thickness, toward, notes };
}

/** A level plate at height z, from xa to xb, as wide as the boat there (less a gap). */
function levelPlate(hq, id, name, xa, xb, z, thickness, notes) {
  const n = Math.max(3, Math.ceil(Math.abs(xb - xa) / 2));
  const side = [];
  for (let i = 0; i <= n; i++) {
    const x = xa + ((xb - xa) * i) / n;
    const y = hq.breadthAt(x, z);
    if (y != null) side.push({ x, y });
  }
  if (side.length < 2) return null;
  const poly = [...side.map((q) => ({ x: q.x, y: q.y })), ...side.slice().reverse().map((q) => ({ x: q.x, y: -q.y }))];
  return { id, kind: 'board', outfit: true, feature: 'propulsion', step: 'motor', name, side: null, material: 'ply',
           flat: poly.map((q) => ({ u: q.x, v: q.y })), target: poly.map((q) => ({ x: q.x, y: q.y, z })),
           thickness, toward: { x: 0, y: 0, z: -1 }, notes };
}

/** A plate standing in a fore-and-aft plane at y: the outline in (x, z). */
function standingPlate(id, name, y, pts, thickness, material, notes, extra = {}) {
  return { id, kind: 'board', outfit: true, feature: 'propulsion', step: 'motor', name, side: y > 0 ? 'port' : y < 0 ? 'stbd' : null,
           material, flat: pts.map((q) => ({ u: q.x, v: q.z })), target: pts.map((q) => ({ x: q.x, y, z: q.z })),
           thickness, toward: { x: 0, y: y >= 0 ? 1 : -1, z: 0 }, notes, ...extra };
}

const sheetOf = (part, note) => {
  const us = part.flat.map((q) => q.u), vs = part.flat.map((q) => q.v);
  return { id: part.id, kind: 'outfit', name: part.name, qty: 1,
           outline: part.flat.map((q) => ({ u: q.u - Math.min(...us), v: q.v - Math.min(...vs) })),
           length: Math.max(...us) - Math.min(...us), width: Math.max(...vs) - Math.min(...vs), note, marks: [] };
};

/**
 * @param {object} p     the feature's params
 * @param {object} ctx   { hq, ply, plank (shown), aft: the transom end section, timbers }
 */
export function buildPropulsion(p, ctx) {
  const { hq, ply } = ctx;
  const out = { sheet: [], stock: [], model: [], findings: [], hardware: [], machinery: [], propulsion: null };
  const aft = hq.aft;
  if (!aft) {
    out.findings.push({ check: 'motor', level: 'error', size: 1, title: 'No transom for the motor',
      text: 'An outboard hangs on the transom, and an inboard\'s rudder does too. This hull ends in a point.', parts: [] });
    return out;
  }
  // The transom at the centreline: its foot (the bottom carried aft) and top.
  const cl = aft.points.map((q) => ({ x: Number.isFinite(q.x) ? q.x : aft.x, y: Math.abs(q.y), z: q.z }))
    .sort((a, b) => a.z - b.z);
  const foot = cl[0], top = cl[cl.length - 1];
  const xAtZ = (z) => foot.x + ((z - foot.z) / (top.z - foot.z || 1)) * (top.x - foot.x);
  const plank = ctx.plank;
  const bottomOut = foot.z - plank;                              // the bottom's outside, at the transom
  const transomIn = top.z - bottomOut;                           // the Coast Guard's transom height
  const transomFt = (2 * (top.y + plank)) / 12;
  const lengthFt = (hq.xMax - hq.xMin + 2 * plank) / 12;
  const fromTransom = (d) => foot.x + d;

  if (p.kind !== 'electric') {
    // ── an outboard on the transom ──
    const hp = Math.max(0, p.hp || 0);
    const motorLb = p.motorLb > 0 ? p.motorLb : outboardWeight(hp);
    const shaft = p.shaft > 0 ? p.shaft : 20;
    const notchDepth = transomIn - shaft;
    const zNotch = top.z - Math.max(0, notchDepth);
    if (notchDepth < -0.5) {
      out.findings.push({ check: 'motor', level: 'error', size: -notchDepth,
        title: `The transom is ${fmtIn(-notchDepth)} too low for a ${fmtIn(shaft)} shaft`,
        text: `From the bottom to the transom's top is ${fmtIn(transomIn)}. A ${fmtIn(shaft)} shaft hung there puts the `
          + 'propeller and the cavitation plate too deep - drag, spray and a wet transom. Choose the shorter shaft, or build the transom up.',
        at: { x: top.x, y: 0, z: top.z }, parts: ['transom'] });
    }
    let well = null;
    if (notchDepth > 0.5) {
      out.findings.push({ check: 'motor', level: 'note', size: 0,
        title: `Cut a ${fmtIn(notchDepth)} notch in the transom for the motor`,
        text: `The transom stands ${fmtIn(transomIn)} above the bottom; a ${fmtIn(shaft)} shaft wants ${fmtIn(shaft)}. `
          + `Cut its top down ${fmtIn(notchDepth)} across ${fmtIn(p.notch)} on the centreline (marked on the cut transom), `
          + 'and double it there with a motor board inside for the clamps.',
        at: { x: xAtZ(zNotch), y: 0, z: zNotch }, parts: ['transom'] });
      if (!p.well) {
        out.findings.push({ check: 'motor', level: 'error', size: notchDepth,
          title: 'The notch has nothing behind it',
          text: `Cut down to ${fmtIn(shaft)}, the transom lets in any wave or wake that reaches the notch - straight into the boat. `
            + 'A motor well (a bulkhead and a floor inside the transom) keeps it out and drains it overboard.',
          at: { x: xAtZ(zNotch), y: 0, z: zNotch }, parts: ['transom'] });
      } else {
        const zFloor = zNotch - (p.wellDepth || 6);
        const xw = fromTransom(p.wellLength || 18);
        const sheer = hq.sheerAt(xw).z;
        const half = insideSection(hq, xw, zFloor, sheer);
        if (half.length >= 2) {
          const bulk = athwartPlate('outfit-well-bulkhead', 'Motor well bulkhead', xw, half, 2 * ply, { x: 1, y: 0, z: 0 },
            [`${fmtIn(p.wellLength)} forward of the transom`, `from the well floor to the sheer`, `2 × ${fmtIn(ply)} ply`]);
          out.model.push(bulk);
          out.sheet.push({ ...sheetOf(bulk, 'two layers of the plank ply; filleted all round; the well\'s forward wall'), qty: 2 });
        }
        const xa = hq.endX('aft', zFloor) ?? foot.x;
        const floor = levelPlate(hq, 'outfit-well-floor', 'Motor well floor', xa, xw, zFloor, ply,
          [`${fmtIn(zFloor - bottomOut)} above the bottom`, 'drains aft through two scuppers in the transom']);
        if (floor) {
          out.model.push(floor);
          out.sheet.push(sheetOf(floor, 'plank ply on cleats; scuppers through the transom at its after edge'));
        }
        well = { x: xw, zFloor, xa };
        out.hardware.push({ name: 'Scupper (1½″, with a flap)', qty: 2, note: 'through the transom at the well floor' });
      }
    }
    // The motor board: a doubler on the inside of the transom where the clamps bear.
    const mbH = Math.min(14, shaft * 0.6);
    const mb = [{ y: p.notch / 2 + 3, z: zNotch - mbH }, { y: p.notch / 2 + 3, z: zNotch }];
    const mbPts = [{ x: xAtZ(zNotch - mbH) + 0.5, z: zNotch - mbH }, { x: xAtZ(zNotch) + 0.5, z: zNotch }];
    out.model.push({ id: 'outfit-motor-board', kind: 'board', outfit: true, feature: 'propulsion', step: 'motor', name: 'Motor board',
      side: null, material: 'ply',
      flat: [{ u: -mb[0].y, v: 0 }, { u: mb[0].y, v: 0 }, { u: mb[0].y, v: mbH }, { u: -mb[0].y, v: mbH }],
      target: [{ x: mbPts[0].x, y: -mb[0].y, z: mbPts[0].z }, { x: mbPts[0].x, y: mb[0].y, z: mbPts[0].z },
               { x: mbPts[1].x, y: mb[0].y, z: mbPts[1].z }, { x: mbPts[1].x, y: -mb[0].y, z: mbPts[1].z }],
      thickness: 2 * ply, toward: { x: 1, y: 0, z: 0 }, notes: ['the clamp pad: two layers of ply glued to the transom inside'] });
    out.sheet.push({ id: 'outfit-motor-board', kind: 'outfit', name: 'Motor board', qty: 2,
      outline: [{ u: 0, v: 0 }, { u: 2 * mb[0].y, v: 0 }, { u: 2 * mb[0].y, v: mbH }, { u: 0, v: mbH }],
      length: 2 * mb[0].y, width: mbH, note: 'glued inside the transom under the notch, two layers', marks: [] });
    // Weights: the motor hangs aft of the transom, its powerhead above it; the fuel tank forward of the well.
    out.machinery.push({ name: `Outboard, ${hp} hp`, lb: motorLb, x: xAtZ(zNotch) - 10, y: 0, z: zNotch + 6 });
    if (p.fuel > 0) {
      const xf = fromTransom((p.wellLength || 18) + 10);
      out.machinery.push({ name: `Fuel, ${p.fuel} gal`, lb: p.fuel * GAS_LB_PER_GAL + 6, x: xf, y: 0, z: hq.keelAt(xf) + 5 });
    }
    // The Coast Guard horsepower rule.
    const flatBottom = Math.abs(cl[1] ? (cl[1].z - foot.z) / Math.max(1e-6, cl[1].y) : 0) < 0.05;
    const cap = hpCapacity({ lengthFt, transomFt, remote: !!p.remote, transomIn: Math.min(transomIn, shaft), flatBottom });
    if (hp > cap.hp + 1e-9) {
      out.findings.push({ check: 'motor', level: 'warn', size: hp - cap.hp,
        title: `${hp} hp is over the Coast Guard's ${cap.hp} hp for this hull`,
        text: `33 CFR 183.53: factor ${cap.factor.toFixed(1)} (${lengthFt.toFixed(1)}′ long × ${transomFt.toFixed(1)}′ across the transom), `
          + `${cap.how}. A smaller motor${p.remote ? '' : ', or remote steering on a 20″ transom,'} brings it inside the rule.`,
        at: { x: top.x, y: 0, z: top.z }, parts: [] });
    }
    out.propulsion = { kind: 'outboard', hp, motorLb, shaft, transomIn, notchDepth: Math.max(0, notchDepth), zNotch,
                       well, cap, lengthFt, transomFt, remote: !!p.remote,
                       notch: notchDepth > 0.5 ? { width: p.notch, z: zNotch, top: top.z } : null };
    return out;
  }

  // ── an inboard electric ──
  const D = p.prop > 0 ? p.prop : 10;
  const kw = Math.max(0.1, p.kw || 4), kwh = Math.max(0.1, p.kwh || 5);
  // The propeller forward of the transom, clear of the hull above it by 15% of its diameter.
  const xp = foot.x + D / 2 + 3;
  const hullOut = hq.keelAt(xp) - plank;
  const tip = Math.max(1, 0.15 * D);
  const zp = hullOut - tip - D / 2;
  // The motor's coupling, on beds above the inside bottom.
  const bed = p.bed > 0 ? p.bed : 3;
  const couplingAt = (x) => hq.keelAt(x) + bed + 2;
  let xm = Number.isFinite(p.motorX) && p.motorX > 0 ? fromTransom(p.motorX) : null;
  if (xm == null) {
    // Forward until the shaft is 10°.
    xm = xp + 20;
    for (let i = 0; i < 200 && (couplingAt(xm) - zp) / (xm - xp) > Math.tan((10 * Math.PI) / 180); i++) xm += 1;
  }
  const zm = couplingAt(xm);
  const angle = deg(Math.atan2(zm - zp, xm - xp));
  if (angle > 12) {
    out.findings.push({ check: 'motor', level: angle > 16 ? 'error' : 'warn', size: angle - 12,
      title: `The shaft runs down at ${angle.toFixed(1)}°`,
      text: 'Past about 12° the propeller pushes down as much as ahead, and the bearings wear. Move the motor forward, '
        + 'or lower its beds.', at: { x: xm, y: 0, z: zm }, parts: ['outfit-motor-bed-port'] });
  }
  // Where the shaft leaves the hull: the log on the centreline there.
  const zLine = (x) => zp + ((x - xp) / (xm - xp)) * (zm - zp);
  let xe = xp;
  for (let x = xp; x <= xm; x += 0.25) { if (zLine(x) >= hq.keelAt(x) - plank) { xe = x; break; } }
  const shaftLen = Math.hypot(xm - xp, zm - zp);
  // The beds: two upright timbers either side of the centreline, tops level.
  const half = 4, bedLen = 18, xb0 = xm - 6, xb1 = xm + 12;
  const zTop = zm - 2;
  for (const s of [1, -1]) {
    const y = s * half;
    const n = 6, pts = [];
    for (let i = 0; i <= n; i++) {
      const x = xb0 + ((xb1 - xb0) * i) / n;
      const z = bottomAt(hq, x, Math.abs(y)) ?? hq.keelAt(x);
      pts.push({ x, z });
    }
    if (pts.some((q) => q.z >= zTop - 0.5)) {
      out.findings.push({ check: 'motor', level: 'error', size: 1, title: 'No room for the motor beds',
        text: 'The bottom comes up to the motor\'s height there. Move the motor aft, or set a taller bed height.',
        at: { x: xm, y, z: zTop }, parts: [] });
      break;
    }
    const outline = [...pts, { x: xb1, z: zTop }, { x: xb0, z: zTop }];
    out.model.push(standingPlate(`outfit-motor-bed-${s > 0 ? 'port' : 'stbd'}`, `Motor bed (${s > 0 ? 'port' : 'starboard'})`,
      y, outline, 1.5, 'timber', [`${fmtIn(bedLen)} long, top level ${fmtIn(zTop - hq.keelAt(xm))} above the keel`, 'scribed to the bottom, glued and bolted']));
  }
  out.stock.push({ name: 'Motor bed', t: 1.5, w: Math.ceil(zTop - Math.min(hq.keelAt(xb0), hq.keelAt(xb1)) + 1), length: bedLen + 2, qty: 2,
                   group: 'motor', note: 'scribed to the bottom inside, glued and through-bolted' });
  // The shaft log: a block on the centreline where the shaft goes through.
  const logPts = [{ x: xe - 3, z: hq.keelAt(xe - 3) }, { x: xe + 9, z: hq.keelAt(xe + 9) },
                  { x: xe + 9, z: zLine(xe + 9) + 2.5 }, { x: xe - 3, z: zLine(xe - 3) + 2.5 }];
  out.model.push(standingPlate('outfit-shaft-log', 'Shaft log', -1, logPts, 2, 'timber',
    [`bored at ${angle.toFixed(1)}° for the stern tube`, 'bedded and bolted on the centreline'], { shaft: { xp, zp, xm, zm, xe } }));
  out.stock.push({ name: 'Shaft log', t: 2, w: 4, length: 14, qty: 1, group: 'motor', note: `bored for the stern tube at ${angle.toFixed(1)}°` });
  // The rudder on the transom, behind the propeller.
  const rT = 0.75, chord = Math.max(6, Math.round(0.9 * D));
  const rBot = zp - D / 2 - 1, rTop = top.z + 2;
  const le = (z) => xAtZ(Math.min(z, top.z)) - 1.5;
  const rudder = [{ x: le(rTop), z: rTop }, { x: le(rBot), z: rBot }, { x: le(rBot) - chord, z: rBot + 1 },
                  { x: le(foot.z) - chord * 0.8, z: foot.z }, { x: le(rTop) - chord * 0.4, z: rTop }];
  out.model.push({ ...standingPlate('outfit-motor-rudder', 'Rudder', 0, rudder, rT, 'timber',
    [`${fmtIn(chord)} chord, ${fmtIn(foot.z - rBot)} below the hull`, 'hung on two gudgeons on the transom']),
    target: rudder.map((q) => ({ x: q.x, y: -rT / 2, z: q.z })) });
  out.stock.push({ name: 'Rudder blade stave', t: rT, w: 3.5, length: rTop - rBot + 2, qty: Math.ceil(chord / 3.25), group: 'motor',
                   note: 'edge-glued and shaped to a foil' });
  // The rudder's leading edge has to clear the propeller's disc.
  const clear = (xp - D / 2) - le(zp);
  if (clear < 1) {
    out.findings.push({ check: 'motor', level: 'error', size: 1 - clear, title: 'The rudder is in the propeller',
      text: `Its leading edge comes within ${fmtIn(Math.max(0, clear))} of the propeller's disc. Move the motor's propeller forward, or the rudder aft.`,
      at: { x: xp, y: 0, z: zp }, parts: ['outfit-motor-rudder'] });
  }
  // The battery box, on the bottom.
  const vol = kwh * 1000 * IN3_PER_WH * 1.15;
  const bw = 14, bh = 10, bl = Math.max(8, vol / (bw * bh));
  // Blank: right aft, clear of a stern tank and of the shaft log.
  const tanks = ctx.tanks || [];
  let xbat;
  if (Number.isFinite(p.batteryX) && p.batteryX > 0) xbat = fromTransom(p.batteryX);
  else {
    xbat = fromTransom(0.13 * (hq.xMax - foot.x));
    for (let i = 0; i < 3; i++) {
      for (const t of tanks) if (xbat - bl / 2 < t.x1 + 0.5 && xbat + bl / 2 > t.x0 - 0.5) xbat = t.end === 'aft' ? t.x1 + 1 + bl / 2 : t.x0 - 1 - bl / 2;
      if (xbat - bl / 2 < xe + 10 && xbat + bl / 2 > xe - 4) xbat = xe + 10 + bl / 2;
    }
  }
  let zb = hq.keelAt(xbat) + 1;
  for (let i = 0; i < 40 && Math.min(hq.breadthAt(xbat - bl / 2, zb) ?? 0, hq.breadthAt(xbat + bl / 2, zb) ?? 0) < bw / 2 + 0.5; i++) zb += 0.5;
  const box = [{ x: xbat - bl / 2, z: zb }, { x: xbat + bl / 2, z: zb }, { x: xbat + bl / 2, z: zb + bh }, { x: xbat - bl / 2, z: zb + bh }];
  for (const s of [1, -1]) {
    out.model.push(standingPlate(`outfit-battery-box-${s > 0 ? 'port' : 'stbd'}`, `Battery box side (${s > 0 ? 'port' : 'starboard'})`,
      s * (bw / 2 + ply), box, ply, 'ply', [`${fmtIn(bl)} × ${fmtIn(bh)}`]));
  }
  const bottom = levelPlate(hq, 'outfit-battery-box-bottom', 'Battery box bottom', xbat - bl / 2, xbat + bl / 2, zb, ply, ['on cleats']);
  if (bottom) {
    const w = bw / 2 + ply;
    bottom.flat = [{ u: xbat - bl / 2, v: -w }, { u: xbat + bl / 2, v: -w }, { u: xbat + bl / 2, v: w }, { u: xbat - bl / 2, v: w }];
    bottom.target = bottom.flat.map((q) => ({ x: q.u, y: q.v, z: zb }));
    out.model.push(bottom);
  }
  out.sheet.push({ id: 'outfit-battery-box', kind: 'outfit', name: 'Battery box side', qty: 2,
    outline: [{ u: 0, v: 0 }, { u: bl, v: 0 }, { u: bl, v: bh }, { u: 0, v: bh }], length: bl, width: bh,
    note: `${fmtIn(bl)} × ${fmtIn(bw)} × ${fmtIn(bh)} inside: the battery strapped down in it, vented, a lid over`, marks: [] });
  // Nothing of the motor's inside a sealed tank.
  const inTank = (name, x0, x1, z0, id) => {
    for (const t of tanks) {
      if (x1 > t.x0 + 0.25 && x0 < t.x1 - 0.25 && z0 < t.top - 0.25) {
        out.findings.push({ check: 'motor', level: 'error', size: Math.min(x1, t.x1) - Math.max(x0, t.x0),
          title: `The ${name} is inside the ${t.name.toLowerCase()}`,
          text: `It runs ${fmtIn(Math.max(x0, t.x0) - foot.x)}–${fmtIn(Math.min(x1, t.x1) - foot.x)} forward of the transom, `
            + `where the ${t.name.toLowerCase()} is sealed. Move it, or shorten the tank (its station in the Outfit tab).`,
          at: { x: (Math.max(x0, t.x0) + Math.min(x1, t.x1)) / 2, y: 0, z: z0 }, parts: [id] });
      }
    }
  };
  inTank('battery box', xbat - bl / 2, xbat + bl / 2, zb, 'outfit-battery-box-port');
  inTank('shaft log', xe - 3, xe + 9, hq.keelAt(xe), 'outfit-shaft-log');
  inTank('motor', xb0, xb1, hq.keelAt(xm), 'outfit-motor-bed-port');
  const motorLb = electricMotorLb(kw), batLb = kwh * LIFEPO4_LB_PER_KWH;
  out.machinery.push({ name: `Electric motor, ${kw} kW`, lb: motorLb, x: xm + 6, y: 0, z: zm });
  out.machinery.push({ name: `Battery, ${kwh} kWh LiFePO4`, lb: batLb, x: xbat, y: 0, z: zb + bh / 2 });
  out.machinery.push({ name: 'Shaft, propeller and stern tube', lb: 6 + 0.4 * shaftLen / 12 * 4 + D * 0.4, x: (xp + xm) / 2, y: 0, z: (zp + zm) / 2 });
  out.hardware.push({ name: `Electric inboard motor, ${kw} kW`, qty: 1, note: 'with its controller and a throttle at the helm' });
  out.hardware.push({ name: `LiFePO4 battery, ${kwh} kWh`, qty: 1, note: 'with its BMS, a main fuse and an isolator switch' });
  out.hardware.push({ name: `Propeller, ${fmtIn(D)}`, qty: 1, note: 'pitch to suit the motor\'s rpm' });
  out.hardware.push({ name: `Shaft, 1″, ${fmtIn(shaftLen + 4)}`, qty: 1, note: 'with a flexible coupling, a stern tube with a cutless bearing and a strut by the propeller' });
  out.hardware.push({ name: 'Rudder gudgeons and pintles', qty: 2, note: 'on the transom; a tiller, or a quadrant and cable to a wheel' });
  out.findings.push({ check: 'motor', level: 'note', size: 0,
    title: 'Stop the outer keel 2″ ahead of the propeller',
    text: `The shaft leaves the hull ${fmtIn(xe - foot.x)} forward of the transom. Stop the outer keel 2″ ahead of the propeller's `
      + 'disc and let the shaft run out through its after end, so the water reaches the propeller clean.',
    at: { x: xe, y: 0, z: hq.keelAt(xe) }, parts: [] });
  out.propulsion = { kind: 'electric', kw, kwh, motorLb, batLb, prop: { x: xp, z: zp, D }, motor: { x: xm, z: zm }, angle,
                     shaftLen, battery: { x: xbat, z: zb + bh / 2, lb: batLb }, transomIn, lengthFt, transomFt };
  return out;
}

/**
 * The spray rails: a strip outside each chine, from the stem aft to `to`.
 * @param {Array} chine  the chine on the outside of the planking, as {x, y, z}, aft to forward
 */
export function buildSprayRails(p, chine, ctx) {
  const out = { model: [], stock: [], findings: [] };
  if (!chine || chine.length < 2) {
    out.findings.push({ check: 'outfit', level: 'warn', size: 0, title: 'No chine for the spray rails',
      text: 'Spray rails run along a hard chine. This hull has none traced.', parts: [] });
    return out;
  }
  const xs = chine.map((q) => q.x);
  const x1 = Math.max(...xs), x0 = Number.isFinite(p.to) && p.to > 0 ? ctx.aftX + p.to : ctx.aftX + (x1 - ctx.aftX) / 3;
  const run = chine.filter((q) => q.x >= x0 && q.x <= x1 - 1);
  if (run.length < 2) return out;
  const W = p.w || 1, H = p.h || 1;
  for (const s of [1, -1]) {
    // A triangle-ish strip: its top face against the side above the chine, standing out W.
    const rails = run.map((q) => {
      const c = { x: q.x, y: s * q.y, z: q.z };
      return [c, { ...c, z: c.z + H }, { ...c, y: c.y + s * W, z: c.z + H * 0.15 }, { ...c, y: c.y + s * W, z: c.z }];
    });
    out.model.push({ id: `outfit-spray-rail-${s > 0 ? 'port' : 'stbd'}`, kind: 'stick', outfit: true, feature: 'sprayRails',
      step: 'spray', name: `Spray rail (${s > 0 ? 'port' : 'starboard'})`, material: 'timber', side: s > 0 ? 'port' : 'stbd', rails,
      notes: [`${fmtIn(W)} × ${fmtIn(H)}, glued and screwed along the chine`] });
  }
  let len = 0;
  for (let i = 1; i < run.length; i++) len += Math.hypot(run[i].x - run[i - 1].x, run[i].y - run[i - 1].y, run[i].z - run[i - 1].z);
  out.stock.push({ name: 'Spray rail', t: W, w: H, length: Math.ceil(len + 6), qty: 2, group: 'motor',
                   note: 'ripped to a wedge, its flat face down; bent along the chine from the stem' });
  return out;
}
