// Viewport (pan/zoom over the sheet) and all canvas drawing.

import { catmullRom, dist } from './geom.js';

export class Viewport {
  constructor(canvas) {
    this.canvas = canvas;
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
  }
  /** Image pixel -> canvas CSS pixel. */
  toScreen(p) { return [p[0] * this.scale + this.tx, p[1] * this.scale + this.ty]; }
  /** Canvas CSS pixel -> image pixel. */
  toImage(p) { return [(p[0] - this.tx) / this.scale, (p[1] - this.ty) / this.scale]; }

  panBy(dx, dy) { this.tx += dx; this.ty += dy; }

  /** Zoom about a fixed screen point, so the pixel under the cursor stays put. */
  zoomAt(screenPt, factor) {
    const before = this.toImage(screenPt);
    this.scale = Math.min(64, Math.max(0.02, this.scale * factor));
    const after = this.toImage(screenPt);
    this.tx += (after[0] - before[0]) * this.scale;
    this.ty += (after[1] - before[1]) * this.scale;
  }

  fit(imgW, imgH, pad = 24) {
    const r = this.canvas.getBoundingClientRect();
    if (!imgW || !imgH || !r.width) return;
    this.scale = Math.min((r.width - pad * 2) / imgW, (r.height - pad * 2) / imgH);
    this.tx = (r.width - imgW * this.scale) / 2;
    this.ty = (r.height - imgH * this.scale) / 2;
  }
}

/**
 * How far a view's overlays should reach across the sheet.
 *
 * A lines plan holds several drawings on one sheet, and a station line only
 * means anything over the view it belongs to. Drawn to an arbitrary length they
 * stripe the whole sheet - crossing the body plan, whose horizontal axis is
 * half-breadth rather than station, where they cannot line up with anything and
 * look like a calibration fault.
 *
 * So each view's overlays are clamped to what has actually been traced in it,
 * with a margin, falling back to a modest box before anything is drawn.
 */
function viewExtent(project, view) {
  const cal = view.calibration;
  let lo = Infinity, hi = -Infinity, xLo = Infinity, xHi = -Infinity;
  for (const curve of project.curvesFor(view.id)) {
    for (const p of curve.points) {
      const [x, y] = cal.toReal(p);
      if (y < lo) lo = y;
      if (y > hi) hi = y;
      if (x < xLo) xLo = x;
      if (x > xHi) xHi = x;
    }
  }
  for (const st of project.stations) {
    if (st.x < xLo) xLo = st.x;
    if (st.x > xHi) xHi = st.x;
  }
  if (!Number.isFinite(lo)) { lo = 0; hi = 48; }          // nothing traced yet
  if (!Number.isFinite(xLo)) { xLo = 0; xHi = 120; }
  const padY = Math.max(6, (hi - lo) * 0.25);
  const padX = Math.max(6, (xHi - xLo) * 0.04);
  return { lo: lo - padY, hi: hi + padY, xLo: xLo - padX, xHi: xHi + padX };
}

const COL = {
  axis: '#00c2ff',
  axisDim: 'rgba(0,194,255,0.35)',
  station: 'rgba(255,214,102,0.55)',
  stationActive: '#ffd666',
  handle: '#ffffff',
  ghost: 'rgba(255,255,255,0.5)',
};

/**
 * @param {object} ctx2d
 * @param {object} s  {project, image, maskCanvas, viewport, activeViewId, activeCurveId,
 *                     showMask, showStations, hover, tool, pendingCalib, measure}
 */
export function render(ctx, s) {
  const { viewport: vp, canvas } = s;
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(r.width * dpr) || canvas.height !== Math.round(r.height * dpr)) {
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
  }
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, r.width, r.height);
  ctx.fillStyle = '#12161c';
  ctx.fillRect(0, 0, r.width, r.height);

  if (!s.image) {
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.translate(vp.tx, vp.ty);
  ctx.scale(vp.scale, vp.scale);
  ctx.imageSmoothingEnabled = vp.scale < 3;   // keep pixels crisp when zoomed right in
  ctx.drawImage(s.image, 0, 0);
  if (s.showMask && s.maskCanvas) {
    ctx.globalAlpha = 0.75;
    ctx.drawImage(s.maskCanvas, 0, 0);
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  const px = (n) => n;   // screen-space line widths, so zoom doesn't fatten overlays

  // --- calibration axes, per view -------------------------------------------
  for (const view of s.project.views) {
    const cal = view.calibration;
    const active = view.id === s.activeViewId;
    if (!cal.origin) continue;
    const o = vp.toScreen(cal.origin);

    if (cal.ready) {
      const ext = viewExtent(s.project, view);
      // Baseline / centreline, across the drawing it belongs to.
      ctx.strokeStyle = active ? COL.axis : COL.axisDim;
      ctx.lineWidth = px(active ? 1.5 : 1);
      ctx.setLineDash([8, 5]);
      line(ctx, vp.toScreen(cal.toPx([ext.xLo, 0])), vp.toScreen(cal.toPx([ext.xHi, 0])));
      // Station-0 perpendicular.
      line(ctx, vp.toScreen(cal.toPx([0, ext.lo])), vp.toScreen(cal.toPx([0, ext.hi])));
      ctx.setLineDash([]);
    }

    marker(ctx, o, active ? COL.axis : COL.axisDim, 'O');
    if (cal.xRef) marker(ctx, vp.toScreen(cal.xRef), active ? COL.axis : COL.axisDim, 'X');
    if (cal.yRef) marker(ctx, vp.toScreen(cal.yRef), active ? COL.axis : COL.axisDim, 'Y');
  }

  // --- station lines --------------------------------------------------------
  const activeView = s.project.view(s.activeViewId);
  if (s.showStations) {
    for (const view of s.project.views) {
      const cal = view.calibration;
      if (!cal.ready) continue;
      const isActive = view.id === s.activeViewId;
      const ext = viewExtent(s.project, view);
      for (const st of s.project.stations) {
        const a = vp.toScreen(cal.toPx([st.x, ext.lo]));
        const b = vp.toScreen(cal.toPx([st.x, ext.hi]));
        ctx.strokeStyle = isActive ? COL.stationActive : COL.station;
        ctx.lineWidth = px(isActive ? 1.1 : 0.7);
        ctx.globalAlpha = isActive ? 0.8 : 0.4;
        line(ctx, a, b);
        ctx.globalAlpha = 1;
        if (isActive) {
          ctx.fillStyle = COL.stationActive;
          ctx.font = '11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(st.name, a[0], a[1] - 4);
        }
      }
    }
  }

  // --- traced curves --------------------------------------------------------
  for (const view of s.project.views) {
    const dim = view.id !== s.activeViewId;
    for (const curve of s.project.curvesFor(view.id)) {
      if (!curve.visible) continue;
      const isActive = curve.id === s.activeCurveId;
      const pts = curve.points.map((p) => vp.toScreen(p));
      if (pts.length >= 2) {
        const dense = catmullRom(pts, 20);
        ctx.strokeStyle = curve.color;
        ctx.globalAlpha = dim ? 0.35 : 1;
        ctx.lineWidth = px(isActive ? 2.4 : 1.6);
        ctx.beginPath();
        dense.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (isActive || !dim) {
        pts.forEach((p, i) => {
          const hovered = s.hover && s.hover.curveId === curve.id && s.hover.index === i;
          handle(ctx, p, curve.color, isActive ? (hovered ? 6 : 4.5) : 3, hovered);
        });
      }
    }
  }

  // --- transient tool feedback ---------------------------------------------
  if (s.pendingCalib && s.pendingCalib.from && s.cursor) {
    ctx.strokeStyle = COL.axis;
    ctx.lineWidth = px(1.2);
    ctx.setLineDash([4, 4]);
    line(ctx, vp.toScreen(s.pendingCalib.from), s.cursor);
    ctx.setLineDash([]);
  }
  if (s.measure && s.measure.from) {
    const a = vp.toScreen(s.measure.from);
    const b = s.measure.to ? vp.toScreen(s.measure.to) : s.cursor;
    if (b) {
      ctx.strokeStyle = '#7fffa8';
      ctx.lineWidth = px(1.5);
      line(ctx, a, b);
      marker(ctx, a, '#7fffa8', '');
      marker(ctx, b, '#7fffa8', '');
    }
  }
  if (s.snapPreview) {
    const p = vp.toScreen(s.snapPreview);
    ctx.strokeStyle = '#ff5fa2';
    ctx.lineWidth = px(1.5);
    ctx.beginPath();
    ctx.arc(p[0], p[1], 7, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Where the Build tab sent you to look: a ring round the place to retrace.
  if (s.retraceAt) {
    const p = vp.toScreen(s.retraceAt);
    ctx.strokeStyle = '#2ee6a6';
    ctx.lineWidth = px(2);
    for (const r of [14, 22]) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function line(ctx, a, b) {
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
}

function handle(ctx, p, color, r, emphasise) {
  ctx.beginPath();
  ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
  ctx.fillStyle = emphasise ? COL.handle : color;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#0b0e13';
  ctx.stroke();
}

function marker(ctx, p, color, label) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(p[0] - 7, p[1]); ctx.lineTo(p[0] + 7, p[1]);
  ctx.moveTo(p[0], p[1] - 7); ctx.lineTo(p[0], p[1] + 7);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(p[0], p[1], 4, 0, Math.PI * 2);
  ctx.stroke();
  if (label) {
    ctx.fillStyle = color;
    ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(label, p[0] + 9, p[1] - 6);
  }
}

/**
 * Nearest control point within `tol` screen px.
 *
 * `onlyCurveId` restricts the search to one curve. The Trace tool passes it:
 * zoomed out, a neighbouring curve's handles can sit inside the hit radius,
 * and without this a click meant to extend the chine silently grabs the sheer.
 */
export function hitTestHandles(project, viewId, vp, screenPt, tol = 9, onlyCurveId = null) {
  let best = null, bestD = tol;
  for (const curve of project.curvesFor(viewId)) {
    if (!curve.visible) continue;
    if (onlyCurveId && curve.id !== onlyCurveId) continue;
    curve.points.forEach((p, i) => {
      const d = dist(vp.toScreen(p), screenPt);
      if (d < bestD) { bestD = d; best = { curveId: curve.id, index: i }; }
    });
  }
  return best;
}
