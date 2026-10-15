// Vector math, curve fitting and the pixel <-> real-world mapping.

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const len = (a) => Math.hypot(a[0], a[1]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
/** Rotate -90 deg. In screen space (y down) this points "up" the page. */
export const perpUp = (u) => [u[1], -u[0]];

/**
 * Calibration maps image pixels to real-world inches for one view on the sheet.
 *
 *   px = origin + u*(X*sx) + n*(Y*sy)
 *
 * u  unit vector along the station axis (the baseline / centreline)
 * n  perpUp(u) - "up the page", i.e. height above baseline, or half-breadth
 *    off the centreline
 * sx,sy  pixels per inch. Kept separate so a photographed or non-square-scanned
 *    sheet can be corrected with an independent vertical reference.
 *
 * Because the map is affine, a curve fitted in pixel space is the same curve
 * in real space - we can fit where the user clicks and convert afterwards.
 */
export class Calibration {
  constructor(data = {}) {
    this.origin = data.origin || null;      // [px,py] station 0 on the baseline
    this.xRef = data.xRef || null;          // [px,py] a point at a known distance along the axis
    this.xRefDist = data.xRefDist ?? null;  // inches
    this.yRef = data.yRef || null;          // [px,py] optional, a point at a known height
    this.yRefDist = data.yRefDist ?? null;  // inches
    this.flipY = !!data.flipY;              // half-breadths drawn below the centreline
    // Where the axis you CLICKED sits relative to the datum you want to measure
    // from, in inches. A lines plan stacks its views down one sheet, and the
    // handiest horizontal line to click is often not the baseline at all - it
    // might be the bottom of the drawing below. The shape is unaffected either
    // way, since every height shifts together; what breaks is everything that
    // uses a height as an absolute, like the strongback setup.
    this.datum = Number.isFinite(data.datum) ? data.datum : 0;
  }

  get ready() {
    return !!(this.origin && this.xRef && Number.isFinite(this.xRefDist) && this.xRefDist !== 0
      && dist(this.origin, this.xRef) > 1e-6);
  }

  /** Unit vector along the station axis, in pixel space. */
  get u() { return this.ready ? norm(sub(this.xRef, this.origin)) : [1, 0]; }
  /** Unit vector for the measured direction (height / half-breadth). */
  get n() { const p = perpUp(this.u); return this.flipY ? [-p[0], -p[1]] : p; }
  get sx() { return this.ready ? dist(this.xRef, this.origin) / Math.abs(this.xRefDist) : 1; }
  get sy() {
    if (!this.ready) return 1;
    if (this.yRef && Number.isFinite(this.yRefDist) && this.yRefDist !== 0) {
      const d = Math.abs(dot(sub(this.yRef, this.origin), this.n) / this.yRefDist);
      if (d > 1e-6) return d;
    }
    return this.sx;
  }
  /** Sheet rotation in degrees - how far off level the scan sits. */
  get rotationDeg() { const u = this.u; return Math.atan2(u[1], u[0]) * 180 / Math.PI; }

  /** Image pixel -> real inches [station, offset]. */
  toReal(px) {
    if (!this.ready) return [NaN, NaN];
    const d = sub(px, this.origin);
    return [dot(d, this.u) / this.sx, dot(d, this.n) / this.sy - this.datum];
  }

  /** Real inches [station, offset] -> image pixel. */
  toPx(real) {
    if (!this.ready) return [NaN, NaN];
    const u = this.u, n = this.n;
    return add(this.origin,
      add(mul(u, real[0] * this.sx), mul(n, (real[1] + this.datum) * this.sy)));
  }

  toJSON() {
    return { origin: this.origin, xRef: this.xRef, xRefDist: this.xRefDist,
             yRef: this.yRef, yRefDist: this.yRefDist, flipY: this.flipY,
             datum: this.datum };
  }
}

/**
 * Centripetal Catmull-Rom through the control points, sampled to a dense
 * polyline. Centripetal (alpha=0.5) is the variant that will not loop or cusp
 * when points bunch up - which they do wherever a hull curve turns hard, like
 * the stem.
 *
 * Parametric rather than y=f(x), so it copes with near-vertical stems and
 * tucked-under transoms that are not single-valued in x.
 */
export const SEGMENT_SAMPLES = 24;

/**
 * ... and because each segment contributes exactly `segmentSamples` points,
 * control point i lands at dense index i * segmentSamples. That mapping is what
 * lets us read a proper tangent at a control point off the fitted curve.
 */
export function catmullRom(points, segmentSamples = SEGMENT_SAMPLES, alpha = 0.5) {
  const p = points.filter((q) => q && Number.isFinite(q[0]) && Number.isFinite(q[1]));
  if (p.length === 0) return [];
  if (p.length === 1) return [p[0].slice()];
  if (p.length === 2) return [p[0].slice(), p[1].slice()];

  // Phantom endpoints so the curve reaches the first and last control point.
  const ext = [add(p[0], sub(p[0], p[1])), ...p, add(p[p.length - 1], sub(p[p.length - 1], p[p.length - 2]))];
  const out = [];
  for (let i = 0; i + 3 < ext.length; i++) {
    const [p0, p1, p2, p3] = [ext[i], ext[i + 1], ext[i + 2], ext[i + 3]];
    const t0 = 0;
    const t1 = t0 + Math.pow(dist(p0, p1) || 1e-6, alpha);
    const t2 = t1 + Math.pow(dist(p1, p2) || 1e-6, alpha);
    const t3 = t2 + Math.pow(dist(p2, p3) || 1e-6, alpha);
    for (let s = 0; s < segmentSamples; s++) {
      const t = t1 + (t2 - t1) * (s / segmentSamples);
      const A1 = add(mul(p0, (t1 - t) / (t1 - t0)), mul(p1, (t - t0) / (t1 - t0)));
      const A2 = add(mul(p1, (t2 - t) / (t2 - t1)), mul(p2, (t - t1) / (t2 - t1)));
      const A3 = add(mul(p2, (t3 - t) / (t3 - t2)), mul(p3, (t - t2) / (t3 - t2)));
      const B1 = add(mul(A1, (t2 - t) / (t2 - t0)), mul(A2, (t - t0) / (t2 - t0)));
      const B2 = add(mul(A2, (t3 - t) / (t3 - t1)), mul(A3, (t - t1) / (t3 - t1)));
      out.push(add(mul(B1, (t2 - t) / (t2 - t1)), mul(B2, (t - t1) / (t2 - t1))));
    }
  }
  out.push(p[p.length - 1].slice());
  return out;
}

/**
 * Every place a polyline crosses the vertical line X = x.
 * Returns the y values, sorted. A station usually cuts a hull curve once; more
 * than one crossing means the curve doubles back there (stem, transom tuck),
 * which is worth surfacing rather than silently picking a branch.
 */
export function intersectAtX(poly, x, eps = 1e-9) {
  if (poly.length < 2) return [];
  const ys = [];
  const last = poly.length - 2;
  // Hull curves normally begin and end exactly on a station - the transom at
  // one end, the stem at the other. Allow a hair of slack at the two ends so
  // rounding does not drop those columns; interior segments stay half-open so
  // a shared vertex is not counted twice.
  const slack = Math.max(1e-9, Math.abs(x) * 1e-12);

  for (let i = 0; i <= last; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[i + 1];
    const dx = x1 - x0;
    if (Math.abs(dx) < eps) {                 // segment parallel to the station
      if (Math.abs(x0 - x) <= slack) ys.push(y0, y1);
      continue;
    }
    const t = (x - x0) / dx;
    const pad = slack / Math.abs(dx);
    const lo = i === 0 ? -pad : 0;
    const hi = i === last ? 1 + pad : 1;
    const hit = i === last ? (t >= lo && t <= hi) : (t >= lo && t < hi);
    if (hit) ys.push(y0 + t * (y1 - y0));
  }

  const uniq = [];
  for (const y of ys.sort((a, b) => a - b)) {
    if (!uniq.length || Math.abs(uniq[uniq.length - 1] - y) > 1e-6) uniq.push(y);
  }
  return uniq;
}

/**
 * Unit tangent of the fitted curve at each control point.
 *
 * Taken from the spline rather than from the chord between neighbours: on a
 * sparsely traced curve the chord can sit well off the true tangent, and
 * anything scanning "across the line" perpendicular to a wrong tangent will
 * push points off the very line it is meant to find.
 */
export function controlTangents(points, segmentSamples = SEGMENT_SAMPLES) {
  if (points.length < 2) return points.map(() => [1, 0]);
  const dense = catmullRom(points, segmentSamples);
  return points.map((_, i) => {
    const k = Math.min(dense.length - 1, i * segmentSamples);
    const a = dense[Math.max(0, k - 1)];
    const b = dense[Math.min(dense.length - 1, k + 1)];
    const t = norm(sub(b, a));
    return Number.isFinite(t[0]) && (t[0] || t[1]) ? t : [1, 0];
  });
}
