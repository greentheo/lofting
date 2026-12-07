// Pictures for the Float tab: the boat from the side, floating, and from
// astern, heeled. Both are drawn to true scale from the same hull lines and
// numbers the Float tab reports (hydroReport), so what they show is what the
// tables say - only easier to see.
//
//   side view    the profile, trimmed as it floats so the water is level;
//                the tanks, the crew, the centre of gravity G with the weight
//                down through it, and the centre of buoyancy B with the water
//                pushing up through it. Floating still, they line up.
//   heel view    a section seen from astern, heeled to an angle: the water
//                level, G and B, and the sideways gap between them - the
//                righting arm the chart plots.
//
// With a deck, both draw it: the foredeck's crown and the coaming from the
// side, and from astern the deck in that section - and it is over the
// coaming, not the gunwale, that the water comes in.

import { prepareHull, immersed, fullSection } from './stability.js';

const NS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs = {}, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
}
const pathOf = (pts, close = true) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('')
  + (close ? 'Z' : '');

/** The part of a polygon where f(p) <= 0 (f linear), one edge at a time. */
function clipHalf(poly, f) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp <= 0) out.push(p);
    if ((fp <= 0) !== (fq <= 0)) {
      const t = fp / (fp - fq);
      const r = {};
      for (const k of Object.keys(p)) r[k] = p[k] + t * (q[k] - p[k]);
      out.push(r);
    }
  }
  return out;
}

/**
 * The hull's outline from the side, in boat coordinates {x, z}: up the
 * transom, forward along the sheer, down the stem and aft along the keel.
 */
export function profileOutline(sections) {
  const aft = sections.find((s) => s.end === 'aft');
  const fore = sections.find((s) => s.end === 'fore');
  const mid = sections.filter((s) => !s.end).sort((a, b) => a.x - b.x);
  const at = (s, p) => ({ x: Number.isFinite(p.x) ? p.x : s.x, z: p.z });
  const top = (s) => at(s, s.points.reduce((b, p) => (p.z > b.z ? p : b)));
  const bottom = (s) => at(s, s.points.reduce((b, p) => (p.z < b.z ? p : b)));
  const out = [];
  if (aft) out.push(...aft.points.map((p) => at(aft, p)).sort((a, b) => a.z - b.z));
  out.push(...mid.map(top));
  if (fore) out.push(...fore.points.map((p) => at(fore, p)).sort((a, b) => b.z - a.z));
  out.push(...mid.slice().reverse().map(bottom));
  return out;
}

/**
 * The boat from the side, floating in one of its cases.
 * @param {object} r      hydroReport
 * @param {'light'|'loaded'|'swamped'} which
 * @param {{L, lb, stations: Array<{name, x}>, label: (name) => string}} fmt
 */
export function sideView(r, which, fmt) {
  const W = 320;
  const wl = r.waterlines?.[which];
  const outline = profileOutline(r.sections);
  const svg = sv('svg', { class: 'fv-svg', role: 'img' });
  if (!wl || outline.length < 4) {
    svg.setAttribute('viewBox', `0 0 ${W} 40`);
    svg.append(sv('text', { x: W / 2, y: 24, class: 'fv-label', 'text-anchor': 'middle' },
      which === 'swamped' ? 'Swamped, it sinks: no waterline to draw.' : 'It does not float in this case.'));
    return svg;
  }
  // Turn the boat by its trim, about where the plane crosses the reference,
  // so the water is level and "down" is down.
  const th = Math.atan(wl.slope || 0), c = Math.cos(th), s = Math.sin(th);
  const earth = (p) => {
    const dx = p.x - wl.xref, dz = p.z - wl.T;
    return { x: dx * c + dz * s, z: -dx * s + dz * c };
  };
  const hull = outline.map(earth);
  const xs = hull.map((p) => p.x), zs = hull.map((p) => p.z);
  const pad = { l: 8, r: 8, t: 26, b: 22 };
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const zTop = Math.max(...zs), zBot = Math.min(...zs, 0) - 4;
  const k = (W - pad.l - pad.r) / (x1 - x0);
  const H = pad.t + (zTop - zBot) * k + pad.b;
  svg.setAttribute('viewBox', `0 0 ${W} ${H.toFixed(1)}`);
  const P = (p) => ({ x: pad.l + (p.x - x0) * k, y: pad.t + (zTop - p.z) * k });
  const Pb = (p) => P(earth(p));

  // The water, then the hull over it.
  // The hull, then the water over it (see-through, so the part under water
  // reads as under water), then the hull's outline again on top.
  const yW = P({ x: 0, z: 0 }).y;
  svg.append(sv('path', { d: pathOf(hull.map(P)), class: 'fv-hull' }));
  svg.append(sv('rect', { x: 0, y: yW, width: W, height: H - yW, class: 'fv-water' }));
  svg.append(sv('path', { d: pathOf(hull.map(P)), class: 'fv-hull-line' }));
  if (wl.inside) {
    // Swamped: full of water inside up to the same level.
    const wet = clipHalf(hull, (p) => p.z);
    if (wet.length > 2) svg.append(sv('path', { d: pathOf(wet.map(P)), class: 'fv-water-in' }));
  }
  // The tanks: the hull's outline between the bulkhead and the end, below the top.
  for (const t of r.tanks || []) {
    if (!Number.isFinite(t.x0) || !Number.isFinite(t.x1)) continue;
    let poly = clipHalf(outline, (p) => t.x0 - p.x);
    poly = clipHalf(poly, (p) => p.x - t.x1);
    poly = clipHalf(poly, (p) => p.z - t.top);
    if (poly.length < 3) continue;
    svg.append(sv('path', { d: pathOf(poly.map(Pb)), class: 'fv-tank' }));
    const c0 = Pb({ x: (t.x0 + t.x1) / 2, z: t.top - 2.5 });
    svg.append(sv('text', { x: c0.x, y: c0.y, class: 'fv-tank-label', 'text-anchor': 'middle' }, 'air'));
  }
  // The deck: the foredeck's crown, and the coaming round the cockpit.
  if (r.deck) {
    const D = r.deck, xs0 = Math.min(...outline.map((q) => q.x)), xs1 = Math.max(...outline.map((q) => q.x));
    const run = (a, b, f) => {
      const n = Math.max(2, Math.ceil((b - a) / 3));
      return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n).map((x) => f(D.at(x)));
    };
    const band = (a, b, lo, hi) => {
      if (b - a < 0.5) return;
      const top = run(a, b, hi), bot = run(a, b, lo).reverse();
      svg.append(sv('path', { d: pathOf([...top, ...bot].map(Pb)), class: 'fv-deck' }));
    };
    const fwd = Math.min(D.xf, xs1), aft = D.aft ? Math.max(D.xa, xs0) : xs0;
    band(fwd, xs1 - 0.5, (d) => ({ x: d.x, z: d.edge }), (d) => ({ x: d.x, z: d.centre + d.t }));
    if (D.aft) band(xs0 + 0.5, aft, (d) => ({ x: d.x, z: d.edge }), (d) => ({ x: d.x, z: d.centre + d.t }));
    if (D.side && D.coaming > 0 && fwd - aft > 1) {
      band(aft + 0.01, fwd - 0.01, (d) => ({ x: d.x, z: d.edge }), (d) => ({ x: d.x, z: d.coaming ?? d.edge }));
    }
  }
  svg.append(sv('line', { x1: 0, x2: W, y1: yW, y2: yW, class: 'fv-wl' }));

  // Station ticks under the keel.
  const keelY = Math.max(...hull.map((p) => P(p).y));
  for (const st of fmt.stations || []) {
    const top = Pb({ x: st.x, z: zAtX(outline, st.x, 'top') ?? 0 });
    const q = Pb({ x: st.x, z: zAtX(outline, st.x, 'bottom') ?? 0 });
    if (!Number.isFinite(top.y) || !Number.isFinite(q.y)) continue;
    svg.append(sv('line', { x1: top.x, y1: top.y, x2: q.x, y2: q.y, class: 'fv-station' }));
    svg.append(sv('text', { x: q.x, y: Math.max(keelY, q.y) + 12, class: 'fv-tick', 'text-anchor': 'middle' },
      String(st.name)));
  }

  // The crew, sitting.
  const crew = which !== 'light' && r.crew > 0 ? r.crewAt : null;
  if (crew) {
    const seat = Pb({ x: crew.x, z: crew.z - 10 });
    const head = Pb({ x: crew.x, z: crew.z + 14 });
    svg.append(sv('line', { x1: seat.x, y1: seat.y, x2: head.x, y2: head.y + 3, class: 'fv-crew' }));
    svg.append(sv('circle', { cx: head.x, cy: head.y, r: 3.2, class: 'fv-crew-head' }));
  }

  // G and B, with the forces through them.
  const g = which === 'light' ? { x: r.cg.x, z: r.cg.z, lb: r.hull } : { x: r.all.x, z: r.all.z, lb: r.all.lb };
  const G = Pb(g);
  let B = null;
  if (!wl.inside) {
    const b = immersed(prepareHull(r.sections), { T: wl.T, slope: wl.slope, xref: wl.xref });
    if (b.V > 0) B = Pb({ x: b.x, z: b.z });
  }
  const arrow = 16;
  svg.append(sv('line', { x1: G.x, y1: G.y, x2: G.x, y2: G.y + arrow, class: 'fv-force fv-down', 'marker-end': 'url(#fv-head)' }));
  if (B) svg.append(sv('line', { x1: B.x, y1: B.y, x2: B.x, y2: B.y - arrow, class: 'fv-force fv-up', 'marker-end': 'url(#fv-head-up)' }));
  svg.append(markerDefs());
  svg.append(gMark(G.x, G.y));
  if (B) svg.append(sv('circle', { cx: B.x, cy: B.y, r: 3.4, class: 'fv-b' }));
  svg.append(sv('text', { x: G.x + 6, y: G.y - 4, class: 'fv-label' }, 'G'));
  if (B) svg.append(sv('text', { x: B.x + 6, y: B.y + 10, class: 'fv-label fv-blabel' }, 'B'));
  svg.append(sv('text', { x: pad.l, y: 12, class: 'fv-dim' }, '◂ stern'));
  svg.append(sv('text', { x: W - pad.r, y: 12, class: 'fv-dim', 'text-anchor': 'end' }, 'bow ▸'));
  svg.setAttribute('aria-label', `Side view ${which}: the boat trimmed as it floats, the water level, G and B.`);
  return svg;
}

/** Where the outline is at x: its top (sheer) or bottom (keel). */
function zAtX(outline, x, which) {
  const hits = [];
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i], q = outline[(i + 1) % outline.length];
    if ((p.x - x) * (q.x - x) > 0 || p.x === q.x) continue;
    hits.push(p.z + ((x - p.x) / (q.x - p.x)) * (q.z - p.z));
  }
  if (!hits.length) return null;
  return which === 'top' ? Math.max(...hits) : Math.min(...hits);
}

function markerDefs() {
  const defs = sv('defs');
  for (const [id, cls] of [['fv-head', 'fv-down'], ['fv-head-up', 'fv-up']]) {
    const m = sv('marker', { id, viewBox: '0 0 10 10', refX: 5, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
    m.append(sv('path', { d: 'M0,0 L10,5 L0,10 Z', class: `fv-arrowhead ${cls}` }));
    defs.append(m);
  }
  return defs;
}

/** The usual centre-of-gravity mark: a circle quartered black and white. */
function gMark(x, y, r = 4) {
  const g = sv('g', { class: 'fv-g' });
  g.append(sv('circle', { cx: x, cy: y, r, class: 'fv-g-ring' }));
  g.append(sv('path', { d: `M${x},${y} L${x + r},${y} A${r},${r} 0 0 1 ${x},${y + r} Z`, class: 'fv-g-fill' }));
  g.append(sv('path', { d: `M${x},${y} L${x - r},${y} A${r},${r} 0 0 1 ${x},${y - r} Z`, class: 'fv-g-fill' }));
  return g;
}

/**
 * A section seen from astern, heeled to an angle.
 * @param {object} r     hydroReport (loaded: hull and crew)
 * @param {number} deg   heel, degrees, to starboard
 * @param {{L}} fmt
 * @returns {{svg, gz, flooded}}
 */
export function heelView(r, deg, fmt) {
  const W = 320, Hh = 200;
  const svg = sv('svg', { class: 'fv-svg', viewBox: `0 0 ${W} ${Hh}`, role: 'img' });
  const hv = r.heel;
  const p = hv?.at?.(deg);
  if (!p) return { svg, gz: null, flooded: false };
  const g = r.all;
  // The section where the weight is: the nearest one that is not an end.
  const rows = prepareHull(r.sections).rows.filter((q) => !q.end);
  const row = rows.reduce((b, q) => (Math.abs(q.s.x - g.x) < Math.abs(b.s.x - g.x) ? q : b));
  const poly = fullSection(row.s.points);
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  // Earth frame: h up, e across; seen from astern, starboard (y < 0) is on
  // the right, and a positive heel puts it down.
  const E = (q) => ({ e: -(q.y * c - q.z * s), h: q.y * s + q.z * c });
  const hull = poly.map(E);
  const level = p.T + (hv.slope || 0) * (row.s.x - (hv.xref ?? g.x));
  const G = E({ y: 0, z: g.z });
  const B = E({ y: p.B.y, z: p.B.z });
  // Fit: turn it about the middle of the section, with room for the beam
  // however far it is turned, so it stays the same size on the slider.
  const zs = poly.map((q) => q.z);
  const zMid = (Math.min(...zs) + Math.max(...zs)) / 2;
  const reach = Math.max(...poly.map((q) => Math.hypot(q.y, q.z - zMid))) * 1.04;
  const k = Math.min((W - 16) / (2 * reach), (Hh - 34) / (2 * reach));
  const cx = W / 2, cy = Hh / 2 + 2;
  const ctr = E({ y: 0, z: zMid });
  const X = (q) => cx + (q.e - ctr.e) * k;
  const Y = (h) => cy - (h - ctr.h) * k;
  const yW = Y(level);
  const hullPath = pathOf(hull.map((q) => ({ x: X(q), y: Y(q.h) })));
  svg.append(sv('path', { d: hullPath, class: 'fv-hull' }));
  svg.append(sv('rect', { x: 0, y: Math.max(0, yW), width: W, height: Math.max(0, Hh - yW), class: 'fv-water' }));
  svg.append(sv('path', { d: hullPath, class: 'fv-hull-line' }));
  // The deck in this section: decked right across, or side decks and the coaming.
  const d = r.deck?.at(row.s.x);
  if (d) {
    const curve = (y0, y1, dz = 0) => Array.from({ length: 9 }, (_, i) => {
      const y = y0 + ((y1 - y0) * i) / 8;
      const f = Math.min(1, Math.abs(y) / d.Y);
      return { y, z: d.edge + (d.centre - d.edge) * (1 - f * f) + dz };
    });
    const slab = (y0, y1) => {
      const pts = [...curve(y0, y1, d.t), ...curve(y0, y1).reverse()].map(E);
      svg.append(sv('path', { d: pathOf(pts.map((q) => ({ x: X(q), y: Y(q.h) }))), class: 'fv-deck' }));
    };
    if (!d.open) slab(-d.Y, d.Y);
    else {
      for (const sg of [1, -1]) {
        slab(sg * d.open, sg * d.Y);
        if (d.coaming != null) {
          const q0 = E({ y: sg * d.open, z: d.inner - 1.5 }), q1 = E({ y: sg * d.open, z: d.coaming });
          svg.append(sv('line', { x1: X(q0), y1: Y(q0.h), x2: X(q1), y2: Y(q1.h), class: 'fv-coaming' }));
        }
      }
    }
  }
  if (p.flooded) {
    // Water over the low gunwale (or, decked, the coaming): mark where it
    // comes in. Heeled to starboard, that is on the starboard side (y < 0).
    const low = d && d.open ? { y: -d.open, z: d.coaming ?? d.inner + d.t }
      : d ? { y: -d.Y, z: d.edge + d.t } : null;
    const gun = E(low || poly.filter((q) => q.y < 0).reduce((b, q) => (q.z > b.z ? q : b)));
    const lx = X(gun), ly = Y(gun.h);
    svg.append(sv('circle', { cx: lx, cy: ly, r: 5, class: 'fv-flood' }));
    svg.append(sv('text', { x: W - 8, y: 14, class: 'fv-label fv-bad', 'text-anchor': 'end' }, 'water coming in ◯'));
  }
  svg.append(sv('line', { x1: 0, x2: W, y1: yW, y2: yW, class: 'fv-wl' }));
  // The forces: weight down through G, buoyancy up through B.
  const gx = X(G), gy = Y(G.h), bx = X(B), by = Y(B.h);
  svg.append(markerDefs());
  svg.append(sv('line', { x1: gx, y1: 8, x2: gx, y2: Hh - 8, class: 'fv-plumb' }));
  svg.append(sv('line', { x1: bx, y1: 8, x2: bx, y2: Hh - 8, class: 'fv-plumb fv-plumb-b' }));
  svg.append(sv('line', { x1: gx, y1: gy, x2: gx, y2: gy + 26, class: 'fv-force fv-down', 'marker-end': 'url(#fv-head)' }));
  svg.append(sv('line', { x1: bx, y1: by, x2: bx, y2: by - 26, class: 'fv-force fv-up', 'marker-end': 'url(#fv-head-up)' }));
  svg.append(gMark(gx, gy));
  svg.append(sv('circle', { cx: bx, cy: by, r: 3.4, class: 'fv-b' }));
  svg.append(sv('text', { x: gx + (bx >= gx ? -6 : 6), y: gy - 5, class: 'fv-label', 'text-anchor': bx >= gx ? 'end' : 'start' }, 'G'));
  svg.append(sv('text', { x: bx + (bx >= gx ? 6 : -6), y: by + 12, class: 'fv-label fv-blabel', 'text-anchor': bx >= gx ? 'start' : 'end' }, 'B'));
  // The arm between them, near the bottom.
  if (Math.abs(bx - gx) > 1.5) {
    const ya = Hh - 14;
    const cls = p.gz >= 0 ? 'fv-arm' : 'fv-arm fv-arm-bad';
    svg.append(sv('line', { x1: gx, y1: ya, x2: bx, y2: ya, class: cls }));
    svg.append(sv('line', { x1: gx, y1: ya - 4, x2: gx, y2: ya + 4, class: cls }));
    svg.append(sv('line', { x1: bx, y1: ya - 4, x2: bx, y2: ya + 4, class: cls }));
    svg.append(sv('text', { x: (gx + bx) / 2, y: ya - 6, class: `fv-label ${p.gz >= 0 ? '' : 'fv-bad'}`, 'text-anchor': 'middle' },
      `${p.gz >= 0 ? 'righting arm' : 'capsizing arm'} ${fmt.L(Math.abs(p.gz))}`));
  }
  svg.append(sv('text', { x: 8, y: 14, class: 'fv-dim' }, `heeled ${Math.round(deg)}°, seen from astern`));
  svg.setAttribute('aria-label', `The boat heeled ${Math.round(deg)} degrees, seen from astern: `
    + `${p.gz >= 0 ? 'righting' : 'capsizing'} arm ${fmt.L(Math.abs(p.gz))}.`);
  return { svg, gz: p.gz, flooded: p.flooded };
}
