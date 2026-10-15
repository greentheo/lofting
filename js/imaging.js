// Turning the scan into something clicks can snap to.
//
// Lofting plans are line drawings: near-white paper, near-black ink. A single
// global threshold is enough for a scan, and for an unevenly lit phone photo
// the local-mean option subtracts the background gradient first.

/** Read a File/Blob into an HTMLImageElement (kept as a data URL so projects are self-contained). */
export function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve({ img, dataUrl: reader.result });
      img.onerror = () => reject(new Error('That file is not an image the browser can decode'));
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function loadImageUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ img, dataUrl });
    img.onerror = () => reject(new Error('Could not decode the stored image'));
    img.src = dataUrl;
  });
}

/**
 * Binary ink mask: 1 where the pixel is line work.
 * @param {HTMLImageElement} img
 * @param {{threshold?:number, adaptive?:boolean, window?:number}} opts
 *   threshold 0-255 - below this (after any background removal) counts as ink
 *   adaptive  subtract a local box-mean background first, for lit photos
 * @returns {{w:number,h:number,data:Uint8Array,gray:Uint8ClampedArray}}
 */
export function buildInkMask(img, opts = {}) {
  const { threshold = 160, adaptive = false, window: win = 41 } = opts;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);
  const rgba = ctx.getImageData(0, 0, w, h).data;

  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    // Rec.601 luma; alpha-blend onto white so transparent PNGs read as paper.
    const a = rgba[p + 3] / 255;
    const l = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
    gray[i] = l * a + 255 * (1 - a);
  }

  const data = new Uint8Array(w * h);
  if (!adaptive) {
    for (let i = 0; i < gray.length; i++) data[i] = gray[i] < threshold ? 1 : 0;
  } else {
    const bg = boxBlur(gray, w, h, Math.max(3, win | 1));
    // Ink is what sits meaningfully darker than its own neighbourhood.
    const delta = 255 - threshold;
    for (let i = 0; i < gray.length; i++) data[i] = (bg[i] - gray[i]) > delta * 0.35 ? 1 : 0;
  }
  return { w, h, data, gray };
}

/** Separable box blur, used as a cheap background estimate. */
function boxBlur(src, w, h, k) {
  const r = k >> 1;
  const tmp = new Float32Array(w * h);
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) sum += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / k;
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / k;
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/**
 * Pull a click onto the nearest line work, then to the centre of that line's
 * thickness - so a point lands mid-stroke rather than on whichever edge the
 * mouse happened to be nearer.
 * @returns {[number,number]|null} refined pixel coords, or null if no ink nearby
 */
export function snapToInk(mask, x, y, radius = 8) {
  if (!mask) return null;
  const { w, h, data } = mask;
  const cx = Math.round(x), cy = Math.round(y);
  let best = null, bestD2 = Infinity;
  const r = Math.max(1, Math.round(radius));
  for (let dy = -r; dy <= r; dy++) {
    const py = cy + dy;
    if (py < 0 || py >= h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const px = cx + dx;
      if (px < 0 || px >= w) continue;
      if (!data[py * w + px]) continue;
      const d2 = (px - x) * (px - x) + (py - y) * (py - y);
      if (d2 < bestD2) { bestD2 = d2; best = [px, py]; }
    }
  }
  if (!best) return null;
  return inkCentroid(mask, best[0], best[1], 2) || best;
}

/** Centre of mass of the ink in a small window - the middle of the stroke. */
function inkCentroid(mask, x, y, r) {
  const { w, h, data } = mask;
  let sx = 0, sy = 0, n = 0;
  for (let dy = -r; dy <= r; dy++) {
    const py = y + dy;
    if (py < 0 || py >= h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const px = x + dx;
      if (px < 0 || px >= w) continue;
      if (data[py * w + px]) { sx += px; sy += py; n++; }
    }
  }
  return n ? [sx / n, sy / n] : null;
}

/**
 * Nudge a point onto the centre of the stroke it sits on, searching across the
 * line rather than in a disc.
 *
 * "Across, not around" matters because hull curves run close together - a chine
 * within a few pixels of a waterline, a sheer beside a spray rail. A disc search
 * happily jumps to the neighbour; a perpendicular search does not.
 *
 * @param {[number,number]} dir unit tangent at the point
 */
export function refinePerpendicular(mask, p, dir, reach = 6) {
  const hit = scanAcross(mask, p, [-dir[1], dir[0]], reach);
  if (!hit) return null;
  return [p[0] - dir[1] * hit.t, p[1] + dir[0] * hit.t];
}

/**
 * Look across a line and report the stroke nearest to where we started.
 *
 * Deliberately *not* the centroid of all the ink in range: with two lines inside
 * the search window a centroid returns the gap between them, which is a place
 * with no ink at all. Instead the ink is grouped into runs and the run closest
 * to the starting point wins - which is the one the user was pointing at.
 *
 * @returns {{t:number, width:number, coverage:number}|null}
 *   t        signed offset along `nrm` to the centre of the nearest stroke
 *   width    thickness of that stroke, in the same units
 *   coverage fraction of the whole scan that was ink; high means the scan is
 *            running *along* a line rather than across one, so t is meaningless
 */
export function scanAcross(mask, p, nrm, reach, step = 0.25) {
  if (!mask) return null;
  const ts = [], ink = [];
  for (let t = -reach; t <= reach; t += step) {
    const px = Math.round(p[0] + nrm[0] * t);
    const py = Math.round(p[1] + nrm[1] * t);
    if (px < 0 || py < 0 || px >= mask.w || py >= mask.h) continue;
    ts.push(t);
    ink.push(mask.data[py * mask.w + px] ? 1 : 0);
  }
  if (!ts.length) return null;

  const total = ts.length;
  const inkCount = ink.reduce((a, b) => a + b, 0);
  if (!inkCount) return null;

  // Group into runs, bridging single-sample gaps so an anti-aliased or
  // dashed stroke is not split in two.
  const runs = [];
  let i = 0;
  while (i < total) {
    if (!ink[i]) { i++; continue; }
    let j = i;
    while (j + 1 < total && (ink[j + 1] || (j + 2 < total && ink[j + 2]))) j++;
    runs.push({ from: ts[i], to: ts[j] });
    i = j + 1;
  }
  if (!runs.length) return null;

  let best = runs[0], bestD = Infinity;
  for (const r of runs) {
    const c = (r.from + r.to) / 2;
    const d = Math.abs(c);
    if (d < bestD) { bestD = d; best = r; }
  }
  return { t: (best.from + best.to) / 2, width: best.to - best.from, coverage: inkCount / total };
}

/** Is this point already sitting on line work? */
export function onInk(mask, p, r = 1) {
  if (!mask) return false;
  const cx = Math.round(p[0]), cy = Math.round(p[1]);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= mask.w || y >= mask.h) continue;
      if (mask.data[y * mask.w + x]) return true;
    }
  }
  return false;
}

/**
 * Fit the calibration axis to the drawn baseline/centreline.
 *
 * The user clicks two points on the axis; both are a few pixels out, and over a
 * long baseline that slop tilts every measurement downstream. So rather than
 * trusting the two clicks, sample all along the line between them, find the ink
 * across the stroke at each sample, and fit a line to those.
 *
 * The fit has to be robust, not least-squares: the axis is crossed by every
 * station line, and at each crossing the perpendicular scan runs *along* the
 * station line and finds ink everywhere. Those samples are dropped by the
 * coverage test, and whatever slips through is outvoted by the Theil-Sen
 * median-of-slopes fit.
 *
 * @returns {{origin:[number,number], xRef:[number,number], samples:number}|null}
 */
export function fitAxisToInk(mask, a, b, reach = 8, samples = 96) {
  if (!mask) return null;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = Math.hypot(dx, dy);
  if (L < 8) return null;
  const dir = [dx / L, dy / L];
  const nrm = [-dir[1], dir[0]];

  const ss = [], ts = [];
  for (let k = 0; k <= samples; k++) {
    const s = (L * k) / samples;
    const p = [a[0] + dir[0] * s, a[1] + dir[1] * s];
    const hit = scanAcross(mask, p, nrm, reach);
    // High coverage means the scan is running *down* a line rather than across
    // one - what happens at a station crossing. A stroke thicker than a third of
    // the scan is the same story. Neither locates the axis, so drop them.
    if (!hit || hit.coverage > 0.4 || hit.width > reach * 0.7) continue;
    ss.push(s); ts.push(hit.t);
  }
  if (ss.length < 8) return null;

  const minSpan = L * 0.1;
  const slopes = [];
  for (let i = 0; i < ss.length; i++) {
    for (let j = i + 1; j < ss.length; j++) {
      if (ss[j] - ss[i] >= minSpan) slopes.push((ts[j] - ts[i]) / (ss[j] - ss[i]));
    }
  }
  if (!slopes.length) return null;
  const m = median(slopes);
  const c = median(ts.map((t, i) => t - m * ss[i]));

  return {
    origin: [a[0] + nrm[0] * c, a[1] + nrm[1] * c],
    xRef: [b[0] + nrm[0] * (m * L + c), b[1] + nrm[1] * (m * L + c)],
    samples: ss.length,
  };
}

function median(xs) {
  const a = xs.slice().sort((p, q) => p - q);
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

/** Render the mask to a canvas for the "show ink" overlay. */
export function maskToCanvas(mask, color = [255, 64, 160]) {
  const cv = document.createElement('canvas');
  cv.width = mask.w; cv.height = mask.h;
  const ctx = cv.getContext('2d');
  const out = ctx.createImageData(mask.w, mask.h);
  for (let i = 0, p = 0; i < mask.data.length; i++, p += 4) {
    if (mask.data[i]) {
      out.data[p] = color[0]; out.data[p + 1] = color[1]; out.data[p + 2] = color[2]; out.data[p + 3] = 200;
    }
  }
  ctx.putImageData(out, 0, 0);
  return cv;
}
