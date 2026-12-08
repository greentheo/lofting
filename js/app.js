// UI wiring: tools, calibration flow, station editing, tracing, table, persistence.

import { Project, Curve, VIEW_TYPES, CURVE_PRESETS } from './model.js';
import { deriveHull } from './derive.js';
import { ARCHETYPES } from './archetypes.js';
import { Viewport, render, hitTestHandles } from './view.js';
import { loadImageFile, loadImageUrl, buildInkMask, snapToInk, refinePerpendicular, fitAxisToInk, onInk, maskToCanvas } from './imaging.js';
import { parseLength, formatLength, parseSpacingChain, UNIT_MODES } from './units.js';
import { buildTable, cellText, drawingSpan, toCSV, toJSONExport, download } from './offsets.js';
import { buildGuide } from './guide.js';
import { waterlineHeight, looksLikeWrongView, findCoincident, curvePlane, isLanding,
         centrelineDrift } from './sections.js';
import { prepareSections, collectParts, partInstances, plankedSections } from './cadexport.js';
import { buildFullBundle, buildBookPdf, buildPackage, packageManifest, PAPER } from './packages.js';
import { buildPlanking } from './planking.js';
import { nestPartsShape, nestByStock } from './nesting.js';
import { drawAssembly } from './assembly.js';
import { sweepScales, frontier, scaleSteps, hullLength } from './scalesweep.js';
import { downloadBlob } from './dxf.js';
import { buildModel, settingsFrom } from './buildmodel.js';
import { fitCheck } from './fitcheck.js';
import { fixesFor, trialFix, findingKey, pinWhere, planFixes } from './fixes.js';
import { stationLabel } from './setup.js';
import { hydroReport, SEATED_CG } from './hydro.js';
import { placeTanks, applyPlacement } from './tankplace.js';
import { sideView, heelView } from './floatviews.js';
import { FEATURES, FEATURE_ORDER, featureParams } from './outfit.js';
import { MOULD_MODES } from './frames.js';
import { stockList, feet } from './stock.js';
import { norm, sub, dist, add, mul, dot, controlTangents } from './geom.js';

// Bumped when the app changes. Shown on the Guide tab: browsers cache ES modules
// aggressively, and "did that fix reach you?" is otherwise unanswerable.
export const BUILD = '2026-12-03.01';

const $ = (sel) => document.querySelector(sel);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) n.append(k);
  return n;
};

const canvas = $('#canvas');
const ctx = canvas.getContext('2d');

const S = {
  project: new Project(),
  image: null,
  mask: null,
  maskCanvas: null,
  viewport: new Viewport(canvas),
  canvas,
  tool: 'pan',
  activeViewId: null,
  activeCurveId: null,
  showMask: false,
  showStations: true,
  hover: null,
  drag: null,
  cursor: null,
  snapPreview: null,
  pendingCalib: null,     // {viewId, field} — next click sets this reference
  measure: null,          // {from, to}
  stationFit: null,       // two-click flow that solves the scale from the stations
  needsFit: false,        // an image is waiting for the canvas to get a size
};
S.activeViewId = S.project.views[0].id;

const AUTOSAVE_KEY = 'lofting.project.v1';
const draw = () => render(ctx, S);

// ─── image ────────────────────────────────────────────────────────────────
async function useImage({ img, dataUrl }, name) {
  S.image = img;
  S.project.imageDataUrl = dataUrl;
  S.project.imageName = name || S.project.imageName;
  rebuildMask();
  S.needsFit = true;
  tryFit();
  $('#dropzone').classList.add('hide');
  $('#image-info').textContent = `${S.project.imageName || 'image'} — ${img.naturalWidth} × ${img.naturalHeight} px`;
  refreshAll();
  scheduleSave();
}

/**
 * Fit the sheet to the window, once the canvas actually has a size.
 *
 * An image can finish loading before layout has given the canvas any width -
 * dropping a file on a page that has only just opened does it. Fitting against
 * a zero-width canvas silently does nothing, leaving a big scan sitting at 100%
 * zoom showing an empty corner of the paper. So the fit is deferred until the
 * ResizeObserver reports a real size.
 */
function tryFit() {
  if (!S.image) return false;
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  S.viewport.fit(S.image.naturalWidth, S.image.naturalHeight);
  S.needsFit = false;
  draw();
  return true;
}

function rebuildMask() {
  if (!S.image) return;
  S.mask = buildInkMask(S.image, S.project.mask);
  S.maskCanvas = S.showMask ? maskToCanvas(S.mask) : null;
  draw();
}

$('#file-image').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try { await useImage(await loadImageFile(f), f.name); }
  catch (err) { alert(err.message); }
  e.target.value = '';
});

const stage = $('.stage');
['dragenter', 'dragover'].forEach((ev) => stage.addEventListener(ev, (e) => {
  e.preventDefault(); stage.classList.add('dragover');
}));
['dragleave', 'drop'].forEach((ev) => stage.addEventListener(ev, (e) => {
  e.preventDefault(); stage.classList.remove('dragover');
}));
stage.addEventListener('drop', async (e) => {
  const f = e.dataTransfer.files[0];
  if (!f) return;
  if (f.name.endsWith('.json')) return loadProjectFile(f);
  try { await useImage(await loadImageFile(f), f.name); }
  catch (err) { alert(err.message); }
});

// ─── tools ────────────────────────────────────────────────────────────────
function setTool(t) {
  S.tool = t;
  S.pendingCalib = null;
  if (t !== 'measure') S.measure = null;
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  canvas.classList.toggle('tracing', t === 'trace' || t === 'station' || t === 'measure');
  updateHint(); draw();
}
$('#tools').addEventListener('click', (e) => {
  const b = e.target.closest('.tool');
  if (b) setTool(b.dataset.tool);
});

document.addEventListener('keydown', (e) => {
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') { e.preventDefault(); undo(); return; }
  if (e.metaKey || e.ctrlKey) return;
  if (k === 'v') setTool('pan');
  else if (k === 't') setTool('trace');
  else if (k === 's') setTool('station');
  else if (k === 'm') setTool('measure');
  else if (k === 'f' && S.image) tryFit();
  else if (e.key === 'Escape') { S.pendingCalib = null; S.stationFit = null; S.measure = null; updateHint(); draw(); }
});

// ─── pointer handling ─────────────────────────────────────────────────────
const localPt = (e) => {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};

/** Apply ink snapping to an image-space point, if it's enabled and lands near ink. */
function maybeSnap(imgPt) {
  if (!S.project.snap.enabled || !S.mask) return imgPt;
  const s = snapToInk(S.mask, imgPt[0], imgPt[1], S.project.snap.radius);
  return s || imgPt;
}

canvas.addEventListener('contextmenu', (e) => {
  const hit = hitTestHandles(S.project, S.activeViewId, S.viewport, localPt(e));
  if (hit) { e.preventDefault(); deletePoint(hit); }
});

canvas.addEventListener('pointerdown', (e) => {
  S.retraceAt = null;            // the ring from the Build tab has done its job
  if (!S.image) return;
  canvas.setPointerCapture(e.pointerId);
  const sp = localPt(e);
  const ip = S.viewport.toImage(sp);

  // A pending calibration pick consumes the click whatever the tool is.
  if (S.pendingCalib) { commitCalibPick(maybeSnap(ip)); return; }

  if (e.button === 1 || e.shiftKey) { S.drag = { kind: 'pan', last: sp }; return; }

  if (S.tool === 'measure') {
    if (!S.measure || S.measure.to) S.measure = { from: maybeSnap(ip), to: null };
    else S.measure.to = maybeSnap(ip);
    updateHint(); draw(); return;
  }

  if (S.tool === 'station') { addStationAt(ip); return; }

  // While tracing, only the active curve's own handles are grabbable.
  const restrict = S.tool === 'trace' ? S.activeCurveId : null;
  const hit = hitTestHandles(S.project, S.activeViewId, S.viewport, sp, 9, restrict);
  if (hit && (e.altKey || e.metaKey)) { deletePoint(hit); return; }
  if (hit) {
    S.activeCurveId = hit.curveId;
    pushUndo('moving a point');
    S.drag = { kind: 'point', ...hit, moved: false };
    renderCurveList(); draw(); return;
  }

  if (S.tool === 'trace') { addPoint(maybeSnap(ip)); return; }
  S.drag = { kind: 'pan', last: sp };
  canvas.classList.add('panning');
});

canvas.addEventListener('pointermove', (e) => {
  const sp = localPt(e);
  S.cursor = sp;
  const ip = S.viewport.toImage(sp);

  if (S.drag?.kind === 'pan') {
    S.viewport.panBy(sp[0] - S.drag.last[0], sp[1] - S.drag.last[1]);
    S.drag.last = sp;
  } else if (S.drag?.kind === 'point') {
    const c = S.project.curves.find((x) => x.id === S.drag.curveId);
    if (c) { c.points[S.drag.index] = maybeSnap(ip); S.drag.moved = true; scheduleSave(); refreshTable(); }
  } else {
    S.hover = S.image
      ? hitTestHandles(S.project, S.activeViewId, S.viewport, sp, 9, S.tool === 'trace' ? S.activeCurveId : null)
      : null;
    S.snapPreview = (S.tool === 'trace' && S.project.snap.enabled && S.mask && !S.hover)
      ? snapToInk(S.mask, ip[0], ip[1], S.project.snap.radius) : null;
  }
  updateReadout(ip);
  draw();
});

['pointerup', 'pointercancel'].forEach((ev) => canvas.addEventListener(ev, () => {
  if (S.drag?.kind === 'point') {
    if (!S.drag.moved) undoStack.pop();   // a click that selected but moved nothing
    renderCurveList();
  }
  S.drag = null;
  canvas.classList.remove('panning');
}));

canvas.addEventListener('wheel', (e) => {
  if (!S.image) return;
  e.preventDefault();
  S.viewport.zoomAt(localPt(e), Math.pow(1.0015, -e.deltaY));
  draw();
}, { passive: false });

canvas.addEventListener('pointerleave', () => { S.cursor = null; S.snapPreview = null; draw(); });

// ─── undo ─────────────────────────────────────────────────────────────────
// Tracing is a lot of small clicks and the occasional misplaced one, so every
// edit to the curves is reversible. Snapshotting the curve list is cheap - a
// few hundred points of JSON - and far simpler to reason about than diffs.
const undoStack = [];
const UNDO_LIMIT = 60;

function pushUndo(label) {
  undoStack.push({
    label,
    curves: JSON.stringify(S.project.curves.map((c) => c.toJSON())),
    activeCurveId: S.activeCurveId,
  });
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
}

function undo() {
  const u = undoStack.pop();
  if (!u) { flashHint('Nothing to undo.'); return; }
  S.project.curves = JSON.parse(u.curves).map((c) => new Curve(c));
  S.activeCurveId = u.activeCurveId;
  S.hover = null; S.drag = null;
  flashHint(`Undid ${u.label}.`);
  renderCurveList(); refreshTable(); scheduleSave(); draw();
}

// ─── calibration ──────────────────────────────────────────────────────────
function commitCalibPick(imgPt) {
  const { viewId, field } = S.pendingCalib;
  if (field === '__fit') { commitStationFit(imgPt); return; }
  const cal = S.project.view(viewId).calibration;

  // Not a reference point: a line that should READ ZERO. Whatever it measures
  // now is how far the clicked axis sits from the datum you actually want, so
  // that difference becomes the offset — no arithmetic on the user's part.
  if (field === '__datum') {
    const view = S.project.view(viewId);
    const was = cal.toReal(imgPt)[1];
    cal.datum += was;
    S.pendingCalib = null;
    flashHint(was === 0 ? 'That line already reads zero.'
      : `Datum moved ${formatLength(Math.abs(was), S.project.output.unitMode)} `
        + `${was > 0 ? 'up' : 'down'} — that line is now ${view.measureLabel.toLowerCase()} zero.`);
    renderViewList(); refreshTable(); refreshSections(); scheduleSave(); updateHint(); draw();
    return;
  }
  cal[field] = imgPt;
  if (field === 'origin' || field === 'xRef') refineAxis(cal);
  S.pendingCalib = null;
  renderViewList(); refreshTable(); scheduleSave(); updateHint(); draw();
}

/**
 * Pull the two axis points onto the drawn baseline/centreline.
 *
 * This matters more than anything else in the app: the axis is a long lever, so
 * a couple of pixels of slop at each end tilts every measurement downstream.
 * Two clicks 3px out over a 1200px baseline is a quarter of an inch of error at
 * the far end of a fourteen-foot hull, applied to every number in the table.
 * fitAxisToInk re-fits the line to the ink itself, so the clicks only have to
 * be close enough to identify which line you meant.
 */
function refineAxis(cal) {
  if (!S.mask || !S.project.snap.enabled || !cal.origin || !cal.xRef) return;
  const fit = fitAxisToInk(S.mask, cal.origin, cal.xRef, Math.max(4, S.project.snap.radius));
  if (fit) { cal.origin = fit.origin; cal.xRef = fit.xRef; }
}

/**
 * Set the scale from two drawn station lines.
 *
 * Station lines that drift progressively along the sheet mean the scale is a
 * little wrong: the origin is right, so the error grows with distance. Typing a
 * better distance is guesswork. Clicking the two station lines the app is
 * already trying to hit is not - it solves for the scale that puts them exactly
 * where the draftsman drew them.
 *
 * The axis DIRECTION and its perpendicular placement are kept: those came from
 * fitting the baseline to the ink and are more accurate than two clicks. Only
 * the scale, and the origin's position along the axis, are changed.
 */
function startStationFit(view) {
  const sts = S.project.stations;
  if (sts.length < 2) { flashHint('Set the stations first — this fits the scale to them.'); return; }
  if (!view.calibration.origin || !view.calibration.xRef) {
    flashHint('Place the two calibration points first, then fit the scale to the stations.');
    return;
  }
  S.activeViewId = view.id;
  S.stationFit = { viewId: view.id, first: null, from: sts[0], to: sts[sts.length - 1] };
  S.pendingCalib = { viewId: view.id, field: '__fit' };
  refreshAll(); updateHint(); draw();
}

function commitStationFit(imgPt) {
  const f = S.stationFit;
  const cal = S.project.view(f.viewId).calibration;
  if (!f.first) {
    f.first = imgPt;
    S.pendingCalib = { viewId: f.viewId, field: '__fit' };
    updateHint(); draw();
    return;
  }

  const A = f.first, B = imgPt;
  const u = cal.u;                                   // keep the fitted direction
  const dxReal = f.to.x - f.from.x;
  const alongPx = dot(sub(B, A), u);
  if (!dxReal || Math.abs(alongPx) < 8) {
    S.stationFit = null; S.pendingCalib = null;
    flashHint('Those two clicks are too close together to set a scale.');
    updateHint(); draw();
    return;
  }
  const pxPerIn = Math.abs(alongPx / dxReal);

  // Slide the origin along the axis so station `from` lands on the first click,
  // leaving its perpendicular position - the baseline fit - untouched.
  const shift = dot(sub(A, cal.origin), u) - f.from.x * pxPerIn;
  const origin = add(cal.origin, mul(u, shift));
  cal.origin = origin;
  cal.xRef = add(origin, mul(u, dxReal * pxPerIn));
  cal.xRefDist = dxReal;

  S.stationFit = null;
  S.pendingCalib = null;
  flashHint(`Scale set from stations ${f.from.name} to ${f.to.name}: `
    + `${pxPerIn.toFixed(3)} px/in. The station lines should now sit on the drawn ones.`);
  renderViewList(); refreshTable(); refreshSections(); scheduleSave(); updateHint(); draw();
}

function renderViewList() {
  const host = $('#view-list');
  host.textContent = '';
  for (const view of S.project.views) {
    const cal = view.calibration;
    const active = view.id === S.activeViewId;
    const ready = cal.ready;
    // Two clicked points give a direction but no scale. Distinguishing "nothing
    // set" from "distance still missing" matters: with all three set buttons
    // ticked, a bare "not calibrated" gives no clue which piece is absent.
    const needsDistance = !!(cal.origin && cal.xRef && !Number.isFinite(cal.xRefDist));
    const badge = ready ? { cls: 'ok', text: 'calibrated' }
      : needsDistance ? { cls: 'warn', text: 'needs a distance' }
      : { cls: 'warn', text: 'not calibrated' };

    const card = el('div', { class: `card${active ? ' on' : ''}`, onclick: (e) => {
      if (e.target.closest('button, input')) return;
      S.activeViewId = view.id; refreshAll();
    } });

    card.append(el('div', { class: 'card-head' },
      el('b', { text: view.name }),
      el('span', { class: `badge ${badge.cls}`, text: badge.text }),
    ));
    card.append(el('div', { class: 'note', text: `${view.axisLabel} → ${view.measureLabel}` }));
    if (needsDistance) {
      card.append(el('div', { class: 'callout', text:
        `Both points are placed. Now type how far apart they are, measured along the `
        + `${view.axisLabel.toLowerCase()} — read it off the plan.` }));
    }

    const spec = VIEW_TYPES[view.type];
    card.append(el('div', { class: 'note', text: `Click the ${spec.axis.toUpperCase()}: ${spec.find}.` }));

    const steps = el('div', { class: 'steps' });
    steps.append(calibStep(view, 'origin', null, `1. One point on the ${spec.axis.toLowerCase()}`));
    steps.append(calibStep(view, 'xRef', 'xRefDist', `2. A second point along the ${spec.axis.toLowerCase()}, and how far apart they are`));
    steps.append(calibStep(view, 'yRef', 'yRefDist',
      `3. Optional — a point whose ${spec.measure.toLowerCase()} you know. This corrects a scan `
      + `stretched more one way than the other; it does NOT move the datum.`));
    card.append(steps);

    card.append(el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: cal.flipY, onchange: (e) => {
        cal.flipY = e.target.checked; refreshTable(); scheduleSave(); draw();
      } }),
      document.createTextNode(view.type === 'halfbreadth'
        ? 'Half-breadths drawn below the centreline'
        : 'Heights drawn below the baseline'),
    ));
    // The complaint goes ABOVE the control that fixes it, so "set the datum
    // offset below" points at something the eye then lands on.
    if (ready) {
      const bad = view.type === 'halfbreadth' ? centrelineDrift(S.project) : null;
      if (bad) {
        card.append(el('div', { class: 'callout', text:
          `The curves here stop ${formatLength(bad.drift, S.project.output.unitMode)} short of `
          + `this line at the bow instead of running into it `
          + `(${bad.ends.map((e) => `${e.name} ${e.y.toFixed(2)}"`).join(', ')}). `
          + `A hull closes at a stem, so this is the wrong line — set the datum offset below to `
          + `${formatLength(bad.drift, S.project.output.unitMode)}, or re-click the axis on the `
          + `true centreline.` }));
      }
    }
    if (ready) card.append(datumStep(view));

    // Every view on one sheet is drawn to one scale, so a view that has its two
    // axis points placed does not actually need its own known dimension - the
    // pixels-per-inch can be borrowed from a view that is already calibrated.
    // Offered rather than automatic, because it is only true when both views
    // came off the same sheet at the same scale.
    const donor = S.project.views.find((o) => o.id !== view.id && o.calibration.ready);
    if (donor && cal.origin && cal.xRef) {
      const implied = dist(cal.xRef, cal.origin) / donor.calibration.sx;
      card.append(el('button', {
        class: 'btn tiny',
        text: `Borrow the scale from ${donor.name} (${formatLength(implied, 'fie')})`,
        title: `Assumes both views are drawn at the same scale on the same sheet, `
             + `which is normal for a lines plan. Sets the distance to ${formatLength(implied, 'fie')}.`,
        onclick: () => {
          cal.xRefDist = implied;
          flashHint(`Scale borrowed from ${donor.name} — the two points are ${formatLength(implied, 'fie')} apart. `
            + `Check the station lines land on the drawn ones.`);
          renderViewList(); refreshTable(); scheduleSave(); draw();
        },
      }));
    }

    if (ready) {
      const other = S.project.views.find((o) => o.id !== view.id && o.calibration.ready);
      const drift = other ? Math.abs(cal.sx - other.calibration.sx) / other.calibration.sx * 100 : null;
      card.append(el('div', { class: 'note', text:
        `${cal.sx.toFixed(3)} px/in along · ${cal.sy.toFixed(3)} px/in across · sheet ${cal.rotationDeg.toFixed(2)}° off level` }));
      const measured = view.type === 'halfbreadth' ? 'half-breadths' : 'heights';
      card.append(el('div', { class: 'note', text:
        `Stations increase ${axisSense(cal.u)} · ${measured} measured ${axisSense(cal.n)} the page` }));
      // Two views off one sheet should agree closely. A real gap means one of
      // the distances was mistyped, and every offset from it will be wrong.
      if (drift != null && drift > 1) {
        card.append(el('div', { class: 'callout', text:
          `This view's scale differs from ${other.name} by ${drift.toFixed(1)}%. `
          + `If both came off the same sheet they should match — check the distances you typed.` }));
      }
    }
    card.append(el('div', { class: 'group row wrap' },
      el('button', {
        class: 'btn tiny', text: 'Fit scale to stations\u2026',
        title: 'Click two drawn station lines and the scale is solved so they land exactly there. '
             + 'Use this when the station overlay drifts further off the further right you look.',
        onclick: () => startStationFit(view),
      }),
      el('button', { class: 'btn tiny danger', text: 'Clear calibration', onclick: () => {
        Object.assign(cal, { origin: null, xRef: null, xRefDist: null, yRef: null, yRefDist: null });
        renderViewList(); refreshTable(); scheduleSave(); draw();
      } })));
    host.append(card);
  }
}

/**
 * Which way a direction points on screen, in words.
 *
 * Worth spelling out because the measuring direction is derived: it is the
 * axis rotated a quarter turn, so calibrating right-to-left instead of
 * left-to-right silently flips it and every height comes out negative. Saying
 * "heights measured ↓ down the page" makes that visible before you trace,
 * instead of after.
 */
function axisSense(v) {
  if (Math.abs(v[0]) >= Math.abs(v[1])) return v[0] > 0 ? '\u2192 right' : '\u2190 left';
  return v[1] > 0 ? '\u2193 down' : '\u2191 up';
}

/**
 * Move the datum without re-clicking the axis.
 *
 * A lines plan stacks its views down one sheet, and the handiest long horizontal
 * line to click is often not the baseline — it might be the bottom of the
 * drawing below, feet away. The axis DIRECTION is right either way, since those
 * lines are parallel; only its position is wrong, so a constant offset fixes it
 * exactly and there is no need to re-do the careful part.
 *
 * Set by clicking the line that should read zero rather than by typing a
 * number, because the number is the thing nobody knows.
 */
function datumStep(view) {
  const cal = view.calibration;
  const unit = S.project.output.unitMode;
  const row = el('div', { class: 'step' },
    el('button', {
      class: 'btn tiny',
      text: 'set…',
      title: `Click the line that should read ${view.measureLabel.toLowerCase()} zero`,
      onclick: () => {
        S.activeViewId = view.id;
        S.pendingCalib = { viewId: view.id, field: '__datum' };
        updateHint(); renderViewList(); draw();
      },
    }),
    el('span', { class: 'lbl', text: 'Datum offset' }),
    el('input', {
      type: 'text',
      placeholder: '0',
      value: cal.datum ? formatLength(cal.datum, unit) : '',
      onchange: (e) => {
        const t = e.target.value.trim();
        const v = t ? parseLength(t) : 0;
        cal.datum = Number.isFinite(v) ? v : 0;
        renderViewList(); refreshTable(); refreshSections(); scheduleSave(); draw();
      },
    }));
  const note = el('div', { class: 'note', text: cal.datum
    ? `Everything reads ${formatLength(Math.abs(cal.datum), unit)} `
      + `${cal.datum > 0 ? 'lower' : 'higher'} than the axis you clicked.`
    : `4. Only if the line you clicked is not the datum. ${VIEW_TYPES[view.type].check} `
      + `Shapes are unaffected either way — every value shifts together — so nothing looks `
      + `wrong until it matters.` });
  return el('div', {}, row, note);
}

function calibStep(view, ptField, distField, label) {
  const cal = view.calibration;
  const set = !!cal[ptField];
  const row = el('div', { class: 'step' },
    el('button', {
      class: `btn tiny${set ? '' : ' primary'}`,
      text: set ? '✓ set' : 'set…',
      title: label,
      onclick: () => {
        S.activeViewId = view.id;
        S.pendingCalib = { viewId: view.id, field: ptField };
        updateHint(); renderViewList(); draw();
      },
    }),
    el('span', { class: 'lbl', text: { origin: 'Origin', xRef: 'Along axis', yRef: 'Across (opt.)' }[ptField] }),
  );
  if (distField) {
    const required = distField === 'xRefDist';
    const missing = required && !!cal[ptField] && !Number.isFinite(cal[distField]);
    row.append(el('input', {
      type: 'text',
      class: missing ? 'needs' : null,
      placeholder: required ? 'distance apart, e.g. 14-4-0' : 'optional — height of that point',
      value: cal[distField] != null ? formatLength(cal[distField], 'fie') : '',
      onchange: (e) => {
        const v = parseLength(e.target.value);
        cal[distField] = Number.isFinite(v) ? v : null;
        if (!Number.isFinite(v) && e.target.value.trim()) e.target.setAttribute('title', 'Could not read that length');
        renderViewList(); refreshTable(); scheduleSave(); draw();
      },
    }));
  }
  return row;
}

// ─── stations ─────────────────────────────────────────────────────────────
function addStationAt(imgPt) {
  const cal = S.project.view(S.activeViewId).calibration;
  if (!cal.ready) { flashHint('Calibrate this view before placing stations.'); return; }
  const x = cal.toReal(maybeSnap(imgPt))[0];
  const names = S.project.stations.map((s) => Number(s.name)).filter(Number.isFinite);
  const name = names.length ? String(Math.max(...names) + 1) : String(S.project.stations.length);
  S.project.setStations([...S.project.stations, { name, x }]);
  syncStationText(); refreshTable(); scheduleSave(); draw();
}

function syncStationText() {
  $('#in-stations').value = S.project.stations
    .map((s) => `${s.name}, ${formatLength(s.x, 'fie')}`).join('\n');
  $('#stations-info').textContent = S.project.stations.length
    ? `${S.project.stations.length} stations, spanning ${formatLength(drawingSpan(S.project), 'fie')} (${drawingSpan(S.project).toFixed(2)}″)`
    : 'No stations yet.';
}

$('#btn-genstations').addEventListener('click', () => {
  const chain = $('#in-chain').value;
  const { positions, errors } = parseSpacingChain(chain);
  if (errors.length) { $('#chain-info').textContent = errors.join(' '); return; }
  if (positions.length < 2) { $('#chain-info').textContent = 'Enter at least one bay spacing.'; return; }
  const start = $('#in-stname').value.trim();
  const step = Number($('#in-ststep').value) || 1;
  const startNum = Number(start);
  const names = positions.map((_, i) => Number.isFinite(startNum) ? String(startNum + i * step) : `${start}${i}`);
  S.project.spacingChain = chain;
  S.project.setStations(positions.map((x, i) => ({ name: names[i], x })));
  $('#chain-info').textContent =
    `${positions.length} stations over ${formatLength(positions[positions.length - 1], 'fie')}.`;
  syncStationText(); refreshTable(); scheduleSave(); draw();
});

$('#btn-applystations').addEventListener('click', () => {
  const bad = [];
  const list = $('#in-stations').value.split(/\n+/).map((raw) => {
    const line = raw.trim();
    if (!line) return null;
    const i = line.lastIndexOf(',');
    const name = i >= 0 ? line.slice(0, i).trim() : line;
    const x = parseLength(i >= 0 ? line.slice(i + 1) : line);
    if (!Number.isFinite(x)) { bad.push(line); return null; }
    return { name, x };
  }).filter(Boolean);
  S.project.setStations(list);
  syncStationText(); refreshTable(); scheduleSave(); draw();
  if (bad.length) $('#stations-info').textContent += ` — could not read: ${bad.join('; ')}`;
});

// ─── curves ───────────────────────────────────────────────────────────────
function activeCurve() { return S.project.curves.find((c) => c.id === S.activeCurveId) || null; }

function addPoint(imgPt) {
  let c = activeCurve();
  if (!c || c.viewId !== S.activeViewId) {
    c = S.project.curves.find((x) => x.viewId === S.activeViewId) || null;
    if (!c) { flashHint('Add a curve on the Curves tab before tracing.'); return; }
    S.activeCurveId = c.id;
  }
  pushUndo('adding a point');
  // Insert where it belongs along the curve, so filling a gap works.
  const idx = c.points.length < 2 ? c.points.length : bestInsert(c.points, imgPt);
  c.points.splice(idx, 0, imgPt);
  renderCurveList(); refreshTable(); scheduleSave(); draw();
}

/** Insert index chosen in screen space, so it matches what the user sees. */
function bestInsert(points, p) {
  const vp = S.viewport;
  const sp = vp.toScreen(p);
  const scr = points.map((q) => vp.toScreen(q));
  let best = scr.length, bestD = Infinity;
  for (let i = 0; i + 1 < scr.length; i++) {
    const a = scr[i], b = scr[i + 1];
    const abx = b[0] - a[0], aby = b[1] - a[1];
    const l2 = abx * abx + aby * aby || 1e-9;
    const t = Math.max(0, Math.min(1, ((sp[0] - a[0]) * abx + (sp[1] - a[1]) * aby) / l2));
    const d = Math.hypot(sp[0] - (a[0] + abx * t), sp[1] - (a[1] + aby * t));
    if (d < bestD) { bestD = d; best = i + 1; }
  }
  const dEnd = dist(sp, scr[scr.length - 1]);
  const dStart = dist(sp, scr[0]);
  // Only insert mid-curve when the click is clearly closer to the body than to an end.
  if (dEnd <= bestD * 1.3) return scr.length;
  if (dStart <= bestD * 1.3) return 0;
  return best;
}

function deletePoint({ curveId, index }) {
  const c = S.project.curves.find((x) => x.id === curveId);
  if (!c) return;
  pushUndo('deleting a point');
  c.points.splice(index, 1);
  S.hover = null;
  renderCurveList(); refreshTable(); scheduleSave(); draw();
}

/**
 * Pull stray control points onto the line work.
 *
 * The policy here was measured against a plan with known offsets rather than
 * guessed at. Two rules earn their place:
 *
 *  - Skip points already sitting on ink. Refining an already-snapped trace
 *    only shuffles good points around, sometimes onto a neighbouring line.
 *  - Cap how far a point may move at 3px. Beyond that the "nearest stroke" is
 *    usually a different curve, and accepting the move is what turned small
 *    errors into large ones.
 *
 * With both, refining a trace made with snapping switched off cut the median
 * error from 0.19" to 0.07", while a properly snapped trace is left alone.
 * It is undoable either way.
 */
const REFINE_MAX_MOVE_PX = 3;

function refineCurve(c) {
  if (!S.mask || c.points.length < 2) return;
  pushUndo(`refining "${c.name}"`);
  const tangents = controlTangents(c.points);
  const reach = Math.max(3, S.project.snap.radius);
  let moved = 0, alreadyGood = 0;
  c.points = c.points.map((p, i) => {
    if (onInk(S.mask, p, 0)) { alreadyGood++; return p; }
    const q = refinePerpendicular(S.mask, p, tangents[i], reach);
    if (!q || dist(p, q) > REFINE_MAX_MOVE_PX) return p;
    moved++;
    return q;
  });
  if (!moved) undoStack.pop();
  flashHint(moved
    ? `Moved ${moved} point${moved === 1 ? '' : 's'} onto the ink; ${alreadyGood} were already there. ⌘Z to undo.`
    : 'Every point was already on the ink — nothing to refine.');
  refreshTable(); scheduleSave(); draw();
}

const curveKey = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * How a curve relates to the other view.
 *
 * The two views are paired BY NAME - "Sheer" in the profile is the same line as
 * "Sheer" in the half-breadth - so both lists deliberately contain a curve of
 * the same name, which reads like a bug unless the pairing is shown. Renaming
 * one to disambiguate is exactly the wrong fix: it breaks the pairing and the
 * curve silently stops contributing. So the link is displayed instead.
 */
function pairing(curve) {
  const sameName = S.project.curvesFor(curve.viewId)
    .filter((o) => curveKey(o.name) === curveKey(curve.name));
  const shadowed = sameName.length > 1 && sameName[sameName.length - 1].id !== curve.id;
  const twin = findCoincident(S.project, curve);
  if (twin) {
    return { cls: 'warn', text: 'same line!',
             title: `This is the same line on the sheet as "${twin.curve.name}" in `
                  + `${twin.view.name} — within ${twin.medianPx.toFixed(1)}px of it. One of the `
                  + `two was traced on the wrong drawing; the views need two different curves.` };
  }
  const wrong = looksLikeWrongView(S.project, curve);
  if (wrong) {
    return { cls: 'warn', text: 'wrong view?',
             title: `These points are ${wrong.otherDistance.toFixed(0)}" from the `
                  + `${wrong.other.name} axis but ${wrong.ownDistance.toFixed(0)}" from this `
                  + `view's — they look traced on the other drawing.` };
  }
  // Reported after the geometry checks: a curve on the wrong drawing is a
  // worse problem than a repeated name, and used to be hidden behind it.
  if (shadowed) {
    return { cls: 'warn', text: 'duplicate',
             title: `Another curve in this view is also called "${curve.name}". Only the last one `
                  + `counts, so this one is being discarded. Rename or delete it.` };
  }
  // The effective offset, not just what the name happens to say - a value typed
  // into the curve's settings counts every bit as much.
  const wl = curvePlane(curve);
  if (wl != null) {
    const named = waterlineHeight(curve.name) != null;
    return { cls: 'ok', text: `@ ${formatLength(wl, S.project.output.unitMode)}`,
             title: named
               ? 'A waterline: it carries its own height, so it needs no partner curve.'
               : `Set to ${formatLength(wl, S.project.output.unitMode)} in this curve's settings, `
                 + `so it needs no partner curve.` };
  }
  const other = S.project.views.find((v) => v.id !== curve.viewId);
  if (!other) return null;
  const match = S.project.curvesFor(other.id).find((o) => curveKey(o.name) === curveKey(curve.name));
  if (match) return { cls: 'ok', text: 'linked', title: `Paired with "${match.name}" in ${other.name}.` };

  // Having no partner only matters in the half-breadth view, where a curve
  // needs a height from somewhere. In the profile it is normal and expected:
  // the keel sits ON the centreline, and a stem or transom is a profile
  // feature that was never going to have a half-breadth of its own.
  const view = S.project.view(curve.viewId);
  if (view && view.type === 'profile') {
    if (/keel|rabbet|centreline|centerline/i.test(curve.name)) {
      return { cls: 'ok', text: 'centreline',
               title: 'Sits on the centreline, so it closes each section at zero half-breadth. '
                    + 'No partner curve needed.' };
    }
    return { cls: '', text: 'profile only',
             title: `Appears in the table of offsets and on the lofting sheet, but adds no point `
                  + `to the sections — nothing gives it a half-breadth. That is fine for a stem `
                  + `or transom.` };
  }
  return { cls: 'warn', text: 'no height',
           title: `Nothing gives this curve a height: there is no "${curve.name}" in ${other.name}, `
                + `and the name is not a waterline. Match the name to the profile view, or name it `
                + `like a waterline ("W.L. 18") to give it a height directly.` };
}

function renderCurveList() {
  const host = $('#curve-list');
  host.textContent = '';
  const view = S.project.view(S.activeViewId);
  const curves = S.project.curvesFor(S.activeViewId);

  host.append(el('div', { class: 'part-group',
    text: `${curves.length} curve${curves.length === 1 ? '' : 's'} in ${view.name}` }));

  if (!curves.length) {
    host.append(el('div', { class: 'empty', text: 'No curves in this view yet. Add one above.' }));
    return;
  }
  const cal = view.calibration;
  const unit = S.project.output.unitMode;
  for (const c of curves) {
    const on = c.id === S.activeCurveId;
    // What this curve reads as, in this view's terms. A half-breadth curve that
    // was traced on the profile drawing reports absurd breadths, which is the
    // quickest way to see that something is on the wrong drawing.
    let reads = '';
    if (cal.ready && c.points.length) {
      const ys = c.points.map((p) => cal.toReal(p)[1]);
      reads = `\n${view.measureLabel}: ${formatLength(Math.min(...ys), unit)} to `
            + `${formatLength(Math.max(...ys), unit)}`;
    }
    const row = el('div', { class: `curve-row${on ? ' on' : ''}`,
      title: `In ${view.name}${reads}`,
      onclick: (e) => {
        if (e.target.closest('input, button')) return;
        S.activeCurveId = c.id; renderCurveList(); renderCurveDetail(); draw();
      } });
    row.append(
      el('input', { type: 'color', class: 'swatch', value: c.color, title: 'Colour',
        onchange: (e) => { c.color = e.target.value; renderCurveList(); scheduleSave(); draw(); } }),
      el('input', { type: 'text', class: 'nm', value: c.name,
        onchange: (e) => { c.name = e.target.value || 'Curve'; refreshTable(); scheduleSave(); } }),
      el('span', { class: 'ct', text: `${c.points.length} pt` }),
      (() => {
        const p = pairing(c);
        return p ? el('span', { class: `badge ${p.cls}`, text: p.text, title: p.title }) : null;
      })(),
      el('button', { class: 'btn tiny', text: c.visible ? '👁' : '⊘', title: 'Show / hide',
        onclick: () => { c.visible = !c.visible; renderCurveList(); scheduleSave(); draw(); } }),
      el('button', { class: 'btn tiny', text: c.include ? '⊞' : '⊟', title: 'Include in the offsets table',
        onclick: () => { c.include = !c.include; renderCurveList(); refreshTable(); scheduleSave(); } }),
      el('button', { class: 'btn tiny', text: '↧', title: 'Refine every point onto the ink',
        onclick: () => refineCurve(c) }),
      el('button', { class: 'btn tiny danger', text: '✕', title: 'Delete curve',
        onclick: async () => {
          if (!await ask(`Delete "${c.name}" and its ${c.points.length} points?`, 'Delete')) return;
          pushUndo(`deleting "${c.name}"`);
          S.project.removeCurve(c.id);
          if (S.activeCurveId === c.id) S.activeCurveId = null;
          renderCurveList(); refreshTable(); scheduleSave(); draw();
        } }),
    );
    host.append(row);
  }
}

/**
 * Settings for the selected curve.
 *
 * Chiefly the fixed offset it lies at. Reading it off the name works for
 * "W.L. 18" but not for a plan that letters its waterlines, or writes them in a
 * way no parser would guess — and the name is a poor place to keep a number
 * that the geometry depends on. So the name can suggest it and this can
 * override it.
 */
/**
 * Mark a curve as a plank edge, when its name does not say so.
 *
 * A landing is where the hull turns a corner and one plank lands on the next,
 * and the name usually gives it away — chine, lap, land, knuckle. Usually is
 * not always: the Shellback's bottom edge is a land the garboard laps onto and
 * the plan labels it BOTTOM. Guessing harder would only move the problem, so
 * the curve carries the answer, exactly as it does for a waterline's height.
 */
/**
 * Mark a curve as a TIMBER on the hull rather than the hull's own surface.
 *
 * An external keel is drawn on the profile like every other line, but it is a
 * piece of wood screwed to the outside of the bottom. Left as hull, every
 * section runs down to it: the moulds come out as deep as the keel and the
 * bottom panel is developed around a shape that is not there. Marked, it drops
 * out of the sections and becomes a part in its own right — and because its
 * OUTSIDE is drawn and the hull line it lands on is drawn too, the timber is
 * the region between them, taper and all.
 */
function structureToggle(c) {
  const box = el('input', { type: 'checkbox' });
  box.checked = !!c.structure;
  box.addEventListener('change', () => {
    c.structure = box.checked;
    renderCurveList(); renderCurveDetail(); refreshTable(); refreshSections();
    scheduleSave(); draw();
  });
  const wrap = el('label', { class: 'check' }, box,
    el('span', { text: ' Structure — a timber on the hull, not the hull surface' }));
  const why = el('div', { class: 'note', text: c.structure
    ? 'Kept out of the sections, and cut as a part: the shape between this line and the '
      + 'keel/rabbet it lands on, so the taper comes from the drawing rather than a thickness.'
    : 'Counted as hull surface. Tick this for an external keel, skeg or shoe — anything '
      + 'fastened ON the hull, whose line would otherwise drag every section down to it.' });
  return el('div', {}, wrap, why);
}

function landingToggle(c) {
  const auto = isLanding({ landing: null }, c.name);
  const on = typeof c.landing === 'boolean' ? c.landing : auto;
  const box = el('input', { type: 'checkbox' });
  box.checked = on;
  box.addEventListener('change', () => {
    // Back to null when the choice agrees with the name, so a rename still
    // does the right thing by itself.
    c.landing = box.checked === auto ? null : box.checked;
    renderCurveList(); renderCurveDetail(); refreshTable(); refreshSections();
    scheduleSave(); draw();
  });
  const wrap = el('label', { class: 'check' }, box,
    el('span', { text: ' Plank edge — the hull turns a corner here' }));
  const why = el('div', { class: 'note', text: on
    ? 'Splits the hull here: the regions either side of it are separate planks, and the '
      + 'angle it turns through is the bevel for that land.'
    : 'Treated as a shape reference only — it adds a point to the sections but does not '
      + 'divide the planking.' });
  return el('div', {}, wrap, why);
}

function renderCurveDetail() {
  const host = $('#curve-detail');
  host.textContent = '';
  const c = activeCurve();
  if (!c) return;
  const view = S.project.view(c.viewId);
  const fromName = waterlineHeight(c.name);
  const effective = curvePlane(c);
  const isEdge = S.project.curvesFor(
    S.project.views.find((v) => v.id !== c.viewId).id).some((o) => curveKey(o.name) === curveKey(c.name));

  const across = view.type === 'halfbreadth'
    ? { label: 'Height above baseline', what: 'waterline' }
    : { label: 'Half-breadth off the centreline', what: 'buttock' };

  host.append(el('div', { class: 'hd' },
    el('span', { class: 'swatch', style: `background:${c.color}` }),
    el('span', { text: c.name }),
    el('span', { class: 'badge', text: `${c.points.length} pt` })));

  if (isEdge) {
    host.append(el('div', { class: 'note', text:
      `Paired with the curve of the same name in the other view, so its `
      + `${across.what === 'waterline' ? 'height' : 'half-breadth'} comes from there. `
      + `No fixed offset needed.` }));
    host.append(landingToggle(c));
    host.append(structureToggle(c));
    return;
  }

  host.append(el('label', { class: 'field' },
    el('span', { text: `${across.label} (${across.what})` }),
    el('input', {
      type: 'text',
      value: Number.isFinite(c.plane) ? formatLength(c.plane, S.project.output.unitMode) : '',
      placeholder: fromName != null
        ? `${formatLength(fromName, S.project.output.unitMode)} — read from the name`
        : `e.g. 1-6-0`,
      onchange: (e) => {
        const t = e.target.value.trim();
        if (!t) { c.plane = null; }
        else {
          const v = parseLength(t);
          c.plane = Number.isFinite(v) ? v : null;
        }
        renderCurveList(); renderCurveDetail(); refreshTable(); refreshSections();
        scheduleSave(); draw();
      },
    })));

  host.append(structureToggle(c));
  host.append(el('div', { class: 'note', text: effective != null
    ? `This curve contributes a point at ${across.label.toLowerCase()} `
      + `${formatLength(effective, S.project.output.unitMode)} on every station.`
    : `Nothing gives this curve a ${across.what === 'waterline' ? 'height' : 'half-breadth'} yet, `
      + `so it adds no point to the sections. Either type one above, or rename it to match a `
      + `curve in the other view.` }));
}

$('#btn-addcurve').addEventListener('click', () => {
  const name = $('#in-preset').value.trim();
  if (!name) { flashHint('Give the curve a name first.'); return; }

  // Curves are keyed by name within a view, so a second one of the same name
  // shadows the first and quietly wins. Adding a name that is already here
  // almost always means "let me carry on with that one", so do that instead.
  const existing = S.project.curvesFor(S.activeViewId)
    .find((c) => curveKey(c.name) === curveKey(name));
  if (existing) {
    S.activeCurveId = existing.id;
    setTool('trace');
    renderCurveList(); draw();
    flashHint(`"${existing.name}" is already in this view with ${existing.points.length} `
      + `point${existing.points.length === 1 ? '' : 's'} — selected it rather than adding a second.`);
    return;
  }

  pushUndo('adding a curve');
  const c = S.project.addCurve(S.activeViewId, name);
  S.activeCurveId = c.id;
  setTool('trace');
  const taken = new Set(S.project.curvesFor(S.activeViewId).map((x) => curveKey(x.name)));
  const next = CURVE_PRESETS[S.project.view(S.activeViewId).type].find((n) => !taken.has(curveKey(n)));
  if (next) $('#in-preset').value = next;
  renderCurveList(); renderCurveDetail(); refreshTable(); scheduleSave(); draw();
});

$('#in-activeview').addEventListener('change', (e) => { S.activeViewId = e.target.value; refreshAll(); });

// ─── table ────────────────────────────────────────────────────────────────
function refreshTable() {
  const table = buildTable(S.project);
  const { scale, unitMode } = S.project.output;
  const host = $('#table-out');
  host.textContent = '';

  const warnHost = $('#warnings');
  warnHost.textContent = '';
  if (table.warnings.length) {
    warnHost.append(el('div', { class: 'warn-box' },
      el('b', { text: 'Worth checking' }),
      el('ul', {}, table.warnings.map((w) => el('li', { text: w })))));
  }

  if (!table.groups.length || !table.stations.length) {
    host.append(el('div', { class: 'empty', text:
      !table.stations.length ? 'Set some stations to build the table.' : 'Trace a curve to build the table.' }));
  }

  for (const g of table.groups) {
    const t = el('table');
    t.append(el('caption', { text: g.view.measureLabel }));
    t.append(el('thead', {}, el('tr', {},
      el('th', { text: 'Stn' }), el('th', { text: 'Pos' }),
      g.curves.map((r) => el('th', { text: r.curve.name })))));
    const body = el('tbody');
    table.stations.forEach((st, i) => {
      body.append(el('tr', {},
        el('td', { text: st.name }),
        el('td', { text: formatLength(st.x * scale, unitMode) }),
        g.curves.map((r) => {
          const cell = r.cells[i];
          const txt = cellText(cell, scale, unitMode);
          const cls = cell.ambiguous ? 'amb' : cell.extrapolated ? 'extrap' : txt ? '' : 'miss';
          return el('td', {
            class: cls,
            title: cell.ambiguous ? 'The curve crosses this station more than once'
              : cell.extrapolated ? 'Extrapolated — the trace stops short of this station'
              : null,
            text: txt || '—',
          });
        })));
    });
    t.append(body);
    host.append(t);
  }

  refreshSections();
  const span = drawingSpan(S.project);
  $('#scale-info').textContent = Number.isFinite(span)
    ? `Drawing spans ${formatLength(span, 'fie')} over the stations → ${formatLength(span * scale, unitMode)} at ×${scale}`
    : 'Set at least two stations to scale by overall length.';
  updateHint();
}

function setScale(v) {
  S.project.output.scale = v;
  $('#in-scale').value = String(Number(v.toFixed(6)));
  refreshTable(); scheduleSave();
}
$('#in-scale').addEventListener('change', (e) => {
  const v = Number(e.target.value);
  if (Number.isFinite(v) && v > 0) { $('#in-target').value = ''; setScale(v); }
  else e.target.value = String(S.project.output.scale);
});
$('#in-target').addEventListener('change', (e) => {
  const target = parseLength(e.target.value);
  const span = drawingSpan(S.project);
  if (!Number.isFinite(target) || !Number.isFinite(span) || span === 0) {
    $('#scale-info').textContent = 'Need a readable length and at least two stations.';
    return;
  }
  setScale(target / span);
});

$('#in-extrap').addEventListener('change', (e) => {
  const v = parseLength(e.target.value);
  S.project.output.extrapolate = Number.isFinite(v) && v >= 0 ? v : 0;
  e.target.value = formatLength(S.project.output.extrapolate, 'fie');
  refreshTable(); scheduleSave();
});

$('#btn-copy').addEventListener('click', async () => {
  const csv = toCSV(S.project, buildTable(S.project));
  try { await navigator.clipboard.writeText(csv); flashHint('Table copied as CSV.'); }
  catch { flashHint('Clipboard blocked — use Export CSV instead.'); }
});
$('#btn-csv').addEventListener('click', () =>
  download(`${slug(S.project.name)}-offsets.csv`, toCSV(S.project, buildTable(S.project)), 'text/csv'));
$('#btn-json').addEventListener('click', () =>
  download(`${slug(S.project.name)}-offsets.json`,
    JSON.stringify(toJSONExport(S.project, buildTable(S.project)), null, 2), 'application/json'));

const slug = (s) => (s || 'plan').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plan';

// ─── CAD / sections ───────────────────────────────────────────────────────
function cadOptions() {
  const o = S.project.output;
  // One reading of the saved settings, shared with the Guide's fit check, so
  // the two can never be checking different boats.
  return { ...settingsFrom(S.project), units: o.dxfUnits || 'in', unitMode: o.unitMode };
}

function refreshSections() {
  renderFloat();
  renderOutfit();
  const opts = cadOptions();
  const { sections, warnings } = prepareSections(S.project, opts);
  drawBodyPlan($('#body-plan'), sections);

  const pts = sections.reduce((a, s) => a + s.points.length, 0);
  const unit = S.project.output.unitMode;
  if (sections.length) {
    const ys = sections.flatMap((s) => s.points.map((p) => p.y));
    const zs = sections.flatMap((s) => s.points.map((p) => p.z));
    const beam = Math.max(...ys) * (opts.mirror ? 2 : 1);
    const depth = Math.max(...zs) - Math.min(...zs);
    $('#bodyplan-info').textContent =
      `${sections.length} sections, ${pts} derived points. `
      + `${opts.mirror ? 'Beam' : 'Half-beam'} ${formatLength(beam, unit)}, `
      + `depth ${formatLength(depth, unit)}`
      + (Math.min(...zs) < -0.5 ? `, reaching ${formatLength(Math.min(...zs), unit)} BELOW the baseline.` : '.');
  } else {
    $('#bodyplan-info').textContent = 'Nothing to show yet — trace curves in both views, then set some stations.';
  }

  // Per-station notes are the useful ones (a curve missing at one station), but
  // there is one per station, so collapse the repeats.
  const tally = new Map();
  for (const s of sections) for (const w of s.warnings) tally.set(w, (tally.get(w) || 0) + 1);
  const lines = [...warnings, ...[...tally].map(([w, n]) => n > 1 ? `${w} (at ${n} stations)` : w)];

  const host = $('#section-warnings');
  host.textContent = '';
  if (lines.length) {
    host.append(el('div', { class: 'warn-box' },
      el('b', { text: 'Worth checking' }),
      el('ul', {}, lines.slice(0, 8).map((w) => el('li', { text: w })))));
  }
  renderParts();
  renderPartsPreview();

  // Worked out once, up front: every readout below reports some aspect of it.
  const planking = sections.length ? buildPlanking(plankedSections(S.project, opts), opts) : null;

  // What the nest actually costs, since that is the number that buys plywood.
  if (planking && planking.sheets.length) {
    const flat = nestPartsShape(partInstances(S._parts || []), { ...opts, rotations: 1 });
    const saved = flat.sheets.length - planking.sheets.length;
    $('#nest-info').textContent = `${planking.sheets.length} sheet(s) of stock`
      + (saved > 0 ? `, ${saved} fewer than without rotation.` : '.');
  } else {
    $('#nest-info').textContent = '';
  }

  renderPackageInfo();
  drawPanels($('#panel-preview'), previewNest());
  renderAssembly(planking);
  $('#planking-info').textContent = planking && planking.panels.length
    ? `${planking.panels.length} panel${planking.panels.length === 1 ? '' : 's'} per side on `
      + `${planking.sheets.length} sheet(s). Worst distortion `
      + `${formatLength(planking.worstDistortion, 'in')}", girth shortfall `
      + `${formatLength(planking.worstCurvature, 'in')}".`
    : 'No panels yet — the chine must be traced at every station.';
  for (const w of (planking?.warnings || [])) lines.push(w);
  if (lines.length) {
    host.textContent = '';
    host.append(el('div', { class: 'warn-box' },
      el('b', { text: 'Worth checking' }),
      el('ul', {}, lines.slice(0, 8).map((w) => el('li', { text: w })))));
  }

  if (!opts.plankThickness && sections.length) {
    host.append(el('div', { class: 'callout', text:
      'No plank thickness set, so these are outside-of-planking hull lines. Cut molds to '
      + 'this and the hull comes out two plank thicknesses fat.' }));
  }
}

/**
 * The assembly diagram, rendered at the source image's own resolution and then
 * shown small.
 *
 * The preview is a scaled copy of the very canvas that gets exported, so what
 * you check on screen is what lands on the PNG - no second rendering path to
 * drift out of step with the first.
 */
function renderAssembly(planking) {
  const cv = $('#assembly-preview');
  const c = cv.getContext('2d');
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr));
  cv.height = Math.max(1, Math.round(r.height * dpr));
  c.save(); c.scale(dpr, dpr); c.clearRect(0, 0, r.width, r.height);

  if (!S.image) {
    $('#assembly-info').textContent = 'Load a plan image first.';
    c.restore();
    return;
  }
  const full = renderAssemblyFull(planking);
  if (!full) { c.restore(); return; }

  const k = Math.min(r.width / full.canvas.width, r.height / full.canvas.height);
  const w = full.canvas.width * k, h = full.canvas.height * k;
  c.drawImage(full.canvas, (r.width - w) / 2, (r.height - h) / 2, w, h);
  c.restore();

  $('#assembly-info').textContent = full.regions.length
    ? `${full.regions.length} shaded region(s): `
      + [...new Set(full.regions.map((x) => x.region))].join(', ') + '.'
    : 'Nothing to shade yet - trace the sheer, chine and keel.';
}

/** The diagram at the source image's own resolution. */
function renderAssemblyFull(planking) {
  if (!S.image) return null;
  const off = document.createElement('canvas');
  off.width = S.image.naturalWidth;
  off.height = S.image.naturalHeight;
  const ctx2 = off.getContext('2d');
  const regions = drawAssembly(ctx2, S.image, S.project, planking);
  return { canvas: off, regions };
}

/**
 * The shaded diagram as PNG bytes, for the files export.
 *
 * A canvas only exists in the browser, so this is the one piece of the package
 * the app has to hand in rather than the package building for itself.
 */
function planOverlayBytes(planking) {
  const full = renderAssemblyFull(planking);
  if (!full || !full.regions.length) return null;
  const b64 = full.canvas.toDataURL('image/png').split(',')[1] || '';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}


/**
 * The nested sheets, so you can see how the panels land on the stock.
 *
 * Laid out in a grid rather than a single column: a sixteen-foot boat wants
 * enough sheets that stacking them all vertically makes each one a hairline.
 */
/** Nest exactly what is selected, so the preview matches what exports. */
function previewNest() {
  const ids = selectedIds();
  const chosen = (S._parts || []).filter((p) => ids.has(p.id));
  if (!chosen.length) return null;
  return nestByStock(partInstances(chosen), cadOptions());
}

function drawPanels(cv, planking) {
  const c = cv.getContext('2d');
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr));
  cv.height = Math.max(1, Math.round(r.height * dpr));
  c.save(); c.scale(dpr, dpr); c.clearRect(0, 0, r.width, r.height);
  const sheets = planking?.sheets || [];
  if (!sheets.length || !r.width) { c.restore(); return; }

  const opts = cadOptions();
  const gap = 6;
  // Pick the column count that lets the sheets come out biggest.
  let best = { cols: 1, k: 0 };
  for (let cols = 1; cols <= sheets.length; cols++) {
    const rows = Math.ceil(sheets.length / cols);
    const cw = (r.width - gap * (cols + 1)) / cols;
    const ch = (r.height - gap * (rows + 1)) / rows;
    const k = Math.min(cw / opts.sheetLength, ch / opts.sheetWidth);
    if (k > best.k) best = { cols, k, rows };
  }
  const { cols, k, rows } = best;
  const sheetW = opts.sheetLength * k, sheetH = opts.sheetWidth * k;
  const ox0 = (r.width - (cols * sheetW + (cols - 1) * gap)) / 2;
  const oy0 = (r.height - (rows * sheetH + (rows - 1) * gap)) / 2;

  sheets.forEach((sheet, i) => {
    const ox = ox0 + (i % cols) * (sheetW + gap);
    const oy = oy0 + Math.floor(i / cols) * (sheetH + gap);
    const Y = (v) => oy + (opts.sheetWidth - v) * k;      // sheet drawn with v up

    c.strokeStyle = 'rgba(135,148,168,.45)';
    c.lineWidth = 1;
    c.strokeRect(ox, oy, sheetW, sheetH);

    for (const { piece, du, dv } of sheet.placed) {
      c.beginPath();
      piece.outline.forEach((p, n) => {
        const x = ox + (p.u + du) * k, y = Y(p.v + dv);
        return n ? c.lineTo(x, y) : c.moveTo(x, y);
      });
      c.closePath();
      // bottom strakes cool, topsides warm; the second side drawn fainter
      const hue = piece.kind === 'mold' ? 140 : piece.kind === 'backbone' ? 275
        : piece.kind === 'transom' ? 340 : piece.region === 'bottom' ? 200 : 28;
      c.fillStyle = `hsla(${hue}, 75%, 60%, ${(piece.instance || 1) === 1 ? 0.35 : 0.18})`;
      c.fill();
      c.strokeStyle = `hsl(${hue}, 75%, 66%)`;
      c.lineWidth = 1;
      c.stroke();
    }
  });
  c.restore();
}

/**
 * Draw the derived sections as a body plan — every station overlaid on one
 * centreline. Seeing them stacked is the quickest way to spot a bad point:
 * a fair hull nests neatly, and a mis-traced station jumps straight out.
 */
function drawBodyPlan(cv, sections) {
  const ctx2 = cv.getContext('2d');
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round(r.width * dpr));
  cv.height = Math.max(1, Math.round(r.height * dpr));
  ctx2.save();
  ctx2.scale(dpr, dpr);
  ctx2.clearRect(0, 0, r.width, r.height);
  if (!sections.length || !r.width) { ctx2.restore(); return; }

  const all = sections.flatMap((s) => s.points);
  const minY = Math.min(0, ...all.map((p) => p.y)), maxY = Math.max(...all.map((p) => p.y));
  const minZ = Math.min(0, ...all.map((p) => p.z)), maxZ = Math.max(...all.map((p) => p.z));
  const pad = 18;
  const k = Math.min((r.width - pad * 2) / Math.max(1e-6, maxY - minY),
                     (r.height - pad * 2) / Math.max(1e-6, maxZ - minZ));
  const ox = (r.width - (maxY - minY) * k) / 2 - minY * k;
  const oz = r.height - pad - (0 - minZ) * k;
  const X = (y) => ox + y * k;
  const Y = (z) => oz - z * k;

  // baseline and centreline, the two references the sections hang off
  ctx2.strokeStyle = 'rgba(135,148,168,.45)';
  ctx2.lineWidth = 1;
  ctx2.beginPath();
  ctx2.moveTo(pad, Y(0)); ctx2.lineTo(r.width - pad, Y(0));
  ctx2.moveTo(X(0), pad); ctx2.lineTo(X(0), r.height - pad);
  ctx2.stroke();

  sections.forEach((s, i) => {
    const hue = (i / Math.max(1, sections.length)) * 250;
    ctx2.strokeStyle = `hsl(${hue}, 70%, 62%)`;
    ctx2.lineWidth = 1.6;
    ctx2.beginPath();
    s.points.forEach((p, j) => (j ? ctx2.lineTo(X(p.y), Y(p.z)) : ctx2.moveTo(X(p.y), Y(p.z))));
    ctx2.stroke();
    // the derived points themselves, so a stray one is visible
    ctx2.fillStyle = `hsl(${hue}, 70%, 72%)`;
    for (const p of s.points) {
      ctx2.beginPath();
      ctx2.arc(X(p.y), Y(p.z), 1.8, 0, Math.PI * 2);
      ctx2.fill();
    }
  });
  ctx2.restore();
}

$('#in-mirror').addEventListener('change', (e) => {
  S.project.output.mirrorSections = e.target.checked;
  refreshSections(); scheduleSave();
});
$('#in-plank').addEventListener('change', (e) => {
  const v = parseLength(e.target.value);
  S.project.output.plankThickness = Number.isFinite(v) && v >= 0 ? v : 0;
  e.target.value = formatLength(S.project.output.plankThickness, 'fie');
  refreshSections(); scheduleSave();
});
const numField = (sel, key, min, max) => $(sel).addEventListener('change', (e) => {
  const v = Math.round(Number(e.target.value));
  S.project.output[key] = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
  e.target.value = S.project.output[key];
  refreshSections(); scheduleSave();
});
numField('#in-bottomstrakes', 'bottomStrakes', 1, 24);
numField('#in-sidestrakes', 'sideStrakes', 1, 24);

const lenField = (sel, key) => $(sel).addEventListener('change', (e) => {
  const v = parseLength(e.target.value);
  if (Number.isFinite(v) && v > 0) S.project.output[key] = v;
  e.target.value = formatLength(S.project.output[key], 'fie');
  refreshSections(); scheduleSave();
});
lenField('#in-sheetlen', 'sheetLength');
lenField('#in-sheetwid', 'sheetWidth');

// The lap is the one length that may legitimately be zero - a plywood-chine
// boat has no laps at all - so it cannot go through lenField, which rejects it.
$('#in-lap').addEventListener('change', (e) => {
  const v = parseLength(e.target.value);
  S.project.output.lap = Number.isFinite(v) && v >= 0 ? v : 0;
  e.target.value = formatLength(S.project.output.lap, 'fie');
  refreshSections(); scheduleSave();
});
$('#in-lapedge').addEventListener('change', (e) => {
  S.project.output.lapEdge = e.target.value === 'lower' ? 'lower' : 'upper';
  refreshSections(); scheduleSave();
});
// Joins move, and a plank piece may be added: the Build view has to follow.
$('#in-stagger').addEventListener('change', (e) => {
  S.project.output.staggerJoins = e.target.checked;
  afterProjectChange();
});
// Scarfed, each piece grows a half-scarf at its joins and lined-up joins stop mattering.
$('#in-scarf').addEventListener('change', (e) => {
  S.project.output.scarfJoins = e.target.checked;
  afterProjectChange();
});

lenField('#in-backbone', 'backboneThickness');
$('#in-setupheight').addEventListener('change', (e) => {
  const v = parseLength(e.target.value);
  S.project.output.setupHeight = Number.isFinite(v) && v > 0 ? v : null;
  e.target.value = Number.isFinite(S.project.output.setupHeight)
    ? formatLength(S.project.output.setupHeight, 'fie') : '';
  refreshSections(); scheduleSave();
});

$('#in-rotations').addEventListener('change', (e) => {
  S.project.output.rotations = Number(e.target.value) || 4;
  refreshSections(); scheduleSave();
});

$('#in-dxfunits').addEventListener('change', (e) => {
  S.project.output.dxfUnits = e.target.value;
  scheduleSave();
});

/**
 * The parts picker.
 *
 * Selection is stored as the ids that are OFF rather than the ids that are on,
 * so a part that appears later - because a strake count went up, or a station
 * was added - is included by default instead of silently missing from an export.
 */
function isPartOn(id) { return !(S.project.output.partsOff || []).includes(id); }

function setPartOn(id, on) {
  const off = new Set(S.project.output.partsOff || []);
  if (on) off.delete(id); else off.add(id);
  S.project.output.partsOff = [...off];
  renderParts(); renderPartsPreview(); scheduleSave();
}

function renderParts() {
  const host = $('#parts-list');
  host.textContent = '';
  const { parts } = collectParts(S.project, cadOptions());
  S._parts = parts;
  if (!parts.length) {
    host.append(el('div', { class: 'empty', text: 'No parts yet — trace curves in both views.' }));
    return;
  }
  const unit = S.project.output.unitMode;
  for (const kind of ['mold', 'backbone', 'transom', 'panel']) {
    const group = parts.filter((p) => p.kind === kind);
    if (!group.length) continue;
    const on = group.filter((p) => isPartOn(p.id)).length;
    host.append(el('div', { class: 'part-group',
      text: `${{ mold: 'Station molds', backbone: 'Centreline timbers',
                   transom: 'Transom', panel: 'Plank panels' }[kind]} — ${on} of ${group.length} selected` }));
    for (const part of group) {
      const checked = isPartOn(part.id);
      host.append(el('div', { class: `part-row${checked ? '' : ' off'}` },
        el('input', { type: 'checkbox', checked, onchange: (e) => setPartOn(part.id, e.target.checked) }),
        el('span', { class: 'nm', text: part.name + (part.qty > 1 ? ` ×${part.qty}` : '') }),
        el('span', { class: 'dim',
          text: `${formatLength(part.length, unit)} × ${formatLength(part.width, unit)}` })));
    }
  }
}

/**
 * A thumbnail of every part, drawn to its own scale with its real size beneath.
 *
 * A shape you are about to cut plywood from should be looked at first. The
 * dimensions matter as much as the outline: a mold that says it is five feet
 * tall and nine inches wide is wrong in a way the picture alone might not
 * give away.
 */
function renderPartsPreview() {
  const host = $('#parts-preview');
  host.textContent = '';
  const parts = S._parts || [];
  const unit = S.project.output.unitMode;

  for (const part of parts) {
    const on = isPartOn(part.id);
    const cell = el('div', { class: `thumb${on ? '' : ' off'}`,
      title: `${part.name} — ${formatLength(part.length, unit)} x ${formatLength(part.width, unit)}`
           + `${part.qty > 1 ? `, cut ${part.qty}` : ''}\n${part.note}`,
      onclick: () => setPartOn(part.id, !on) });
    const cv = el('canvas');
    cell.append(cv, el('div', { class: 'cap' },
      el('b', { text: part.name.replace(/^(Mold|Panel) /, '') }),
      document.createTextNode(` ${formatLength(part.length, unit)}`)));
    host.append(cell);
    drawPartThumb(cv, part);
  }
}

function drawPartThumb(cv, part) {
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, r.width || 90), h = Math.max(1, r.height || 64);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const c = cv.getContext('2d');
  c.save(); c.scale(dpr, dpr); c.clearRect(0, 0, w, h);

  const us = part.outline.map((p) => p.u), vs = part.outline.map((p) => p.v);
  const minU = Math.min(...us), maxU = Math.max(...us);
  const minV = Math.min(...vs), maxV = Math.max(...vs);
  const pad = 5;
  const k = Math.min((w - pad * 2) / Math.max(1e-6, maxU - minU),
                     (h - pad * 2) / Math.max(1e-6, maxV - minV));
  const X = (u) => (w - (maxU - minU) * k) / 2 + (u - minU) * k;
  const Y = (v) => h - (h - (maxV - minV) * k) / 2 - (v - minV) * k;

  for (const m of part.marks || []) {
    c.strokeStyle = 'rgba(0,194,255,.45)';
    c.lineWidth = 0.7;
    c.beginPath(); c.moveTo(X(m.a.u), Y(m.a.v)); c.lineTo(X(m.b.u), Y(m.b.v)); c.stroke();
  }
  c.beginPath();
  part.outline.forEach((p, i) => (i ? c.lineTo(X(p.u), Y(p.v)) : c.moveTo(X(p.u), Y(p.v))));
  c.closePath();
  const hue = part.kind === 'mold' ? 140 : part.kind === 'backbone' ? 275
    : part.kind === 'transom' ? 340 : 28;
  c.fillStyle = `hsla(${hue}, 70%, 60%, .2)`;
  c.fill();
  c.strokeStyle = `hsl(${hue}, 70%, 66%)`;
  c.lineWidth = 1.2;
  c.stroke();
  c.restore();
}

function selectedIds() {
  return new Set((S._parts || []).filter((p) => isPartOn(p.id)).map((p) => p.id));
}

$('.tab[data-tab="sections"]').addEventListener('click', (e) => {
  const b = e.target.closest('[data-select]');
  if (!b) return;
  const parts = S._parts || [];
  const off = new Set(S.project.output.partsOff || []);
  for (const p of parts) {
    const want = b.dataset.select === 'all' ? true
      : b.dataset.select === 'none' ? false
      : b.dataset.select === 'molds' ? p.kind === 'mold'
      : p.kind === 'panel';
    if (want) off.delete(p.id); else off.add(p.id);
  }
  S.project.output.partsOff = [...off];
  renderParts(); renderPartsPreview(); scheduleSave();
});

/**
 * The options BOTH exports are built from.
 *
 * There is one of these on purpose. The PDF and the zip are the same package,
 * so they must be handed the same settings and the same part selection - the
 * moment each builds its own options they start to drift.
 */
function packageOptions() {
  return {
    ...cadOptions(),
    gridSpacing: S.project.output.loftGrid || 6,
    paper: S.project.output.paper || 'letter',
    selectedIds: selectedIds(),
  };
}

$('#in-loftgrid').addEventListener('change', (e) => {
  const v = parseLength(e.target.value);
  S.project.output.loftGrid = Number.isFinite(v) && v > 0 ? v : 6;
  e.target.value = formatLength(S.project.output.loftGrid, 'fie');
  refreshSections(); scheduleSave();
});

for (const [id, def] of Object.entries(PAPER)) {
  $('#in-paper').append(el('option', { value: id, text: def.label }));
}
$('#in-paper').addEventListener('change', (e) => {
  S.project.output.paper = e.target.value; refreshSections(); scheduleSave();
});

/** What both exports will contain, said once, before either is clicked. */
function renderPackageInfo() {
  const chosen = (S._parts || []).filter((q) => isPartOn(q.id));
  if (!chosen.length) {
    $('#pdf-info').textContent = 'Select some parts above.';
    $('#cad-info').textContent = '';
    return;
  }
  let manifest;
  try {
    manifest = packageManifest(buildPackage(S.project, packageOptions()));
  } catch (err) {
    $('#pdf-info').textContent = `Could not build the package: ${err.message}`;
    return;
  }
  const pages = manifest.reduce((a, b) => a + b.pages.length, 0);
  const files = manifest.reduce((a, b) => a + b.files.length, 0);
  // A block the app hands in at export time is not missing, it just is not
  // built yet - so it must not be reported as a gap.
  const supplied = manifest.filter((b) => b.supplied);
  const empty = manifest.filter((b) => !b.supplied && !b.pages.length && !b.files.length);
  const got = manifest.filter((b) => b.pages.length || b.files.length);
  $('#pdf-info').textContent =
    `${pages} page(s) on ${PAPER[S.project.output.paper || 'letter'].label}, `
    + `${files + 1 + (S.image ? supplied.length : 0)} file(s), from the same `
    + `${got.length + (S.image ? supplied.length : 0)} section(s): `
    + [...got.map((b) => b.title), ...(S.image ? supplied.map((b) => b.title) : [])].join(', ') + '.';
  $('#cad-info').textContent = empty.length
    ? `Nothing to export yet for: ${empty.map((b) => b.title).join(', ')}.`
    : 'Both exports carry every section. Each states which parts are in only one format, and why.';
}

$('#btn-pdf').addEventListener('click', () => {
  const r = buildBookPdf(S.project, packageOptions());
  if (!r.blob) { flashHint(r.warnings?.[0] || 'Nothing selected.'); return; }
  downloadBlob(`${slug(S.project.name)}-package.pdf`, r.blob);
  flashHint(`${r.pages} page(s): `
    + r.manifest.filter((b) => b.pages.length).map((b) => b.title).join(', ') + '.'
    + (r.tooBig?.length ? ` ${r.tooBig.length} part(s) do not fit the stock.` : ''));
});

$('#btn-cad').addEventListener('click', () => {
  const opts = packageOptions();
  const { sections } = prepareSections(S.project, opts);
  const planking = sections.length ? buildPlanking(plankedSections(S.project, opts), opts) : null;
  const bundle = buildFullBundle(S.project, { ...opts, planOverlay: planOverlayBytes(planking) });
  if (!bundle.blob) {
    flashHint(bundle.warnings?.[0] || 'Nothing to export yet — trace curves in both views first.');
    return;
  }
  downloadBlob(`${slug(S.project.name)}-package.zip`, bundle.blob);
  flashHint(`${bundle.names.length} file(s): `
    + bundle.manifest.filter((b) => b.files.length).map((b) => b.title).join(', ') + '.');
});

// ─── scale against waste ──────────────────────────────────────────────────
// The question this answers is not "how big is my boat" but "how big can it be
// before it costs another sheet" — and, just as often, "is there a BIGGER boat
// than mine that costs less". Both come straight out of nesting the whole thing
// at a range of scales, and neither can be read off the drawing.

const S_SWEEP = { rows: [], running: false, cancel: false };

function sweepOptions() {
  const o = S.project.output;
  return {
    plankThickness: o.plankThickness || 0,
    mirror: !!o.mirrorSections,
    unitMode: o.unitMode,
    bottomStrakes: o.bottomStrakes || 1,
    sideStrakes: o.sideStrakes || 1,
    lap: o.lap || 0,
    lapEdge: o.lapEdge || 'upper',
    staggerJoins: !!o.staggerJoins,
    scarfJoins: !!o.scarfJoins,
    sheetLength: o.sheetLength || 96,
    sheetWidth: o.sheetWidth || 48,
    rotations: o.rotations ?? 4,
    backboneThickness: o.backboneThickness ?? 0.75,
    setupHeight: Number.isFinite(o.setupHeight) ? o.setupHeight : undefined,
    selectedIds: selectedIds(),
  };
}

function sweepRange() {
  const num = (id, dflt) => {
    const v = Number($(id).value);
    return Number.isFinite(v) && v > 0 ? v : dflt;
  };
  const from = num('#in-sweep-from', 0.8);
  const to = Math.max(from, num('#in-sweep-to', 1.3));
  return { from, to, step: Math.max(0.005, num('#in-sweep-step', 0.025)) };
}

$('#btn-sweep').addEventListener('click', () => {
  if (S_SWEEP.running) { S_SWEEP.cancel = true; return; }
  runSweep();
});

for (const id of ['#in-sweep-from', '#in-sweep-to', '#in-sweep-step']) {
  $(id).addEventListener('change', () => {
    const r = sweepRange();
    $('#sweep-info').textContent = `${scaleSteps(r.from, r.to, r.step).length} scales to measure. `
      + 'Each one is a full nest of the whole boat, so a wide sweep takes a moment.';
  });
}

function runSweep() {
  if (!(S._parts || []).length) { flashHint('Nothing to nest yet.'); return; }
  const range = sweepRange();
  const total = scaleSteps(range.from, range.to, range.step).length;
  const it = sweepScales(S.project, sweepOptions(), range);

  S_SWEEP.rows = [];
  S_SWEEP.running = true;
  S_SWEEP.cancel = false;
  $('#btn-sweep').textContent = 'Stop';

  // requestAnimationFrame does not fire in a hidden tab, so a sweep started and
  // then left would simply stop - with the button still saying "Stop" and no
  // way to tell it had stalled. Fall back to a timer, which keeps going.
  const schedule = (fn) => (document.hidden ? setTimeout(fn, 0) : requestAnimationFrame(fn));

  const step = () => {
    // A few at a time between frames: enough to finish quickly, short enough
    // that the progress line actually moves and Stop still works.
    const until = performance.now() + 90;
    while (performance.now() < until) {
      const next = it.next();
      if (next.done || S_SWEEP.cancel) {
        S_SWEEP.running = false;
        $('#btn-sweep').textContent = 'Measure';
        $('#sweep-info').textContent = S_SWEEP.cancel
          ? `Stopped after ${S_SWEEP.rows.length} of ${total} scales.`
          : `${S_SWEEP.rows.length} scales measured, each a full nest of the whole boat.`;
        renderSweep(S_SWEEP.cancel ? 'stopped early' : null);
        return;
      }
      S_SWEEP.rows.push(next.value);
    }
    $('#sweep-info').textContent = `Nesting… ${S_SWEEP.rows.length} of ${total}`;
    renderSweep('working');
    schedule(step);
  };
  schedule(step);
}

function renderSweep(state) {
  const rows = S_SWEEP.rows;
  const out = $('#sweep-out');
  out.textContent = '';
  drawSweepChart($('#sweep-chart'), rows);
  if (!rows.length) {
    $('#sweep-best').textContent = '';
    $('#sweep-caveat').textContent = '';
    return;
  }

  const unit = S.project.output.unitMode;
  const front = new Set(frontier(rows).map((r) => r.scale));
  const now = S.project.output.scale || 1;

  const table = el('table');
  const head = el('tr');
  for (const h of ['Scale', 'Length', 'Carries', 'Ply', 'Sheets', 'Used', 'Wasted', ''])
    head.append(el('th', { text: h }));
  table.append(head);

  for (const r of rows) {
    const tr = el('tr');
    if (r.oversize) tr.classList.add('bad');
    else {
      tr.classList.add('pick');
      if (front.has(r.scale)) tr.classList.add('front');
    }
    if (Math.abs(r.scale - now) < 1e-9) tr.classList.add('now');
    const cells = [
      `x${r.scale.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}`,
      formatLength(r.length, unit),
      // Displacement goes as the cube, so this is the column that says a 0.8
      // boat is a solo boat. Nothing on the drawing tells you that.
      `${r.displacement.toFixed(2)}x`,
      r.ply ? `${r.ply[1]}` : '—',
      String(r.sheets),
      `${(r.utilisation * 100).toFixed(0)}%`,
      `${r.wasteSheets.toFixed(1)} sheets`,
      r.oversize ? `${r.oversize} part(s) will not fit the stock`
        : front.has(r.scale) ? 'nothing beats this' : '',
    ];
    cells.forEach((c, i) => tr.append(el('td', { text: c,
      class: i === 7 ? 'why' : '' })));
    if (r.ply) {
      tr.title = `Panel thickness works out at ${r.thickness.toFixed(3)}" `
        + `(${r.k.toFixed(3)}^1.5 of the ${(S.project.output.plankThickness || 0).toFixed(3)}" `
        + `set on the CAD tab); ${r.ply[1]} is the nearest you can buy. `
        + `Carries ${r.displacement.toFixed(2)}x the load of the boat at the current scale.`;
    }
    if (!r.oversize) tr.addEventListener('click', () => {
      const was = S.project.output.plankThickness || 0;
      setScale(r.scale);
      refreshSections();
      renderSweep(null);
      // Changing the scale does NOT change the plank thickness, and it must
      // not: the setting drives the mould offset, so silently moving it would
      // silently move every mould. Say what it now wants instead.
      const wants = r.ply && Math.abs(r.thickness - was) > was * 0.12
        ? `  This wants ${r.ply[1]} ply (${r.thickness.toFixed(2)}") — set Plank thickness `
          + `on the CAD tab, or the moulds stay cut for ${formatLength(was, 'fie')}.`
        : '';
      flashHint(`Scale set to x${r.scale} — ${formatLength(r.length, unit)}, `
        + `${r.sheets} sheet(s), carries ${r.displacement.toFixed(2)}x.${wants}`);
    });
    table.append(tr);
  }
  out.append(table);

  const good = rows.filter((r) => !r.oversize);
  if (!good.length) { $('#sweep-best').textContent = ''; return; }

  // The one comparison worth leading with: at the sheet count this boat
  // already costs, how much bigger could it be?
  const here = good.reduce((best, r) =>
    (Math.abs(r.scale - now) < Math.abs(best.scale - now) ? r : best), good[0]);
  const sameMoney = good.filter((r) => r.sheets <= here.sheets)
    .reduce((big, r) => (r.length > big.length ? r : big), here);
  const bestUse = good.reduce((b, r) => (r.utilisation > b.utilisation ? r : b), good[0]);

  $('#sweep-best').textContent =
    (sameMoney.scale !== here.scale
      ? `At ${here.sheets} sheet(s) — what x${here.scale} already costs — you could build `
        + `x${sameMoney.scale}, ${formatLength(sameMoney.length, unit)} instead of `
        + `${formatLength(here.length, unit)}. Same plywood.  `
      : `x${here.scale} is already the biggest boat that fits in ${here.sheets} sheet(s).  `)
    + `Least waste overall: x${bestUse.scale} at ${(bestUse.utilisation * 100).toFixed(0)}% of `
    + `every sheet used, ${formatLength(bestUse.length, unit)} on ${bestUse.sheets}.`
    + (state === 'working' ? '  (still measuring)' : state ? `  (${state})` : '');

  $('#sweep-caveat').textContent =
    'Green rows are the ones nothing beats — no other scale gives a boat at least as big for no '
    + 'more plywood. Click any row to build at that scale.  CARRIES is displacement, which goes '
    + 'as the CUBE: at x0.8 a two-person boat becomes a solo one, and nothing on the drawing says '
    + 'so.  PLY is panel thickness by k^1.5, not k — bending stress goes as p.b²/t², and both the '
    + 'pressure head and the panel span grow with the boat, so thickness has to grow FASTER than '
    + 'length. Scale a hull geometrically and you under-build it; scale one down and you can '
    + 'honestly use thinner ply. That is the physics, not a scantling rule — for a boat that '
    + 'carries people the authority is ISO 12215-5 or equivalent.  Every row was nested at the '
    + 'plank thickness currently set on the CAD tab, so the sheet counts compare different boats '
    + 'built from the SAME plywood: as a packing measure that is exact, as a cost comparison '
    + 'across scales it is not.';
}

/** Sheets and utilisation against scale — the sawtooth, drawn. */
function drawSweepChart(cv, rows) {
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, r.width || 600), h = Math.max(1, r.height || 190);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const c = cv.getContext('2d');
  c.save(); c.scale(dpr, dpr); c.clearRect(0, 0, w, h);
  const good = rows.filter((q) => !q.oversize);
  if (good.length < 2) { c.restore(); return; }

  const pad = { l: 34, r: 40, t: 12, b: 20 };
  const x0 = Math.min(...good.map((q) => q.scale)), x1 = Math.max(...good.map((q) => q.scale));
  const maxSheets = Math.max(...good.map((q) => q.sheets));
  const X = (s) => pad.l + ((s - x0) / Math.max(1e-9, x1 - x0)) * (w - pad.l - pad.r);
  const Y = (v, max) => h - pad.b - (v / max) * (h - pad.t - pad.b);

  c.strokeStyle = 'rgba(255,255,255,.12)'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(pad.l, h - pad.b); c.lineTo(w - pad.r, h - pad.b); c.stroke();

  // Sheets as a step: it is an integer, and drawing it as a slope would hide
  // the only thing on this chart that costs money.
  c.strokeStyle = '#00c2ff'; c.lineWidth = 1.6; c.beginPath();
  good.forEach((q, i) => {
    const x = X(q.scale), y = Y(q.sheets, maxSheets);
    if (i === 0) c.moveTo(x, y);
    else { c.lineTo(x, Y(good[i - 1].sheets, maxSheets)); c.lineTo(x, y); }
  });
  c.stroke();

  c.strokeStyle = '#7fe0a0'; c.lineWidth = 1.4; c.beginPath();
  good.forEach((q, i) => {
    const x = X(q.scale), y = Y(q.utilisation, 1);
    if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
  });
  c.stroke();

  const now = S.project.output.scale || 1;
  if (now >= x0 && now <= x1) {
    c.strokeStyle = 'rgba(255,255,255,.45)'; c.setLineDash([3, 3]);
    c.beginPath(); c.moveTo(X(now), pad.t); c.lineTo(X(now), h - pad.b); c.stroke();
    c.setLineDash([]);
  }

  // Legend first, axis numbers below it — the two collide at the top corner
  // otherwise, and a chart you have to decode is not a chart.
  c.font = '10px system-ui, sans-serif';
  c.fillStyle = '#00c2ff'; c.fillText('sheets', 4, pad.t + 1);
  c.fillStyle = '#7fe0a0'; c.fillText('used', w - pad.r + 5, pad.t + 1);
  c.fillStyle = 'rgba(255,255,255,.55)';
  c.fillText(`${maxSheets}`, 4, pad.t + 14);
  c.fillText('0', 4, h - pad.b + 4);
  c.fillText('100%', w - pad.r + 5, pad.t + 14);
  c.fillText(`x${x0}`, pad.l, h - 5);
  const endLabel = `x${x1}`;
  c.fillText(endLabel, w - pad.r - c.measureText(endLabel).width, h - 5);
  c.restore();
}

// ─── persistence ──────────────────────────────────────────────────────────
$('#btn-save').addEventListener('click', () =>
  download(`${slug(S.project.name)}.lofting.json`, JSON.stringify(S.project.toJSON()), 'application/json'));

// A new hull stretched from this one (derive.js): the parent goes to a file first.
$('#btn-derive').addEventListener('click', async () => {
  const f = { length: Number($('#in-derive-length').value), beam: Number($('#in-derive-beam').value),
              depth: Number($('#in-derive-depth').value) };
  if (![f.length, f.beam, f.depth].every((v) => v >= 0.5 && v <= 2)) {
    $('#derive-info').textContent = 'Each factor between 0.5 and 2.';
    return;
  }
  if ([f.length, f.beam, f.depth].every((v) => Math.abs(v - 1) < 1e-9)) {
    $('#derive-info').textContent = 'All three are 1: that is this hull.';
    return;
  }
  if (!await ask('Make the new hull? It replaces the open project. This one is saved to a file first.', 'Make it')) return;
  const parent = S.project.toJSON();
  download(`${slug(S.project.name)}.lofting.json`, JSON.stringify(parent), 'application/json');
  await adoptProject(deriveHull(parent, f));
  S._parts = [];
  showTab('guide');
});

// A hull from the app's own numbers (archetypes.js), its lines scaled to the length asked for.
$('#btn-arch').addEventListener('click', async () => {
  const type = $('#in-arch-type').value, ft = Number($('#in-arch-length').value);
  const a = ARCHETYPES[type];
  if (!a || !(ft >= a.feet[0] && ft <= a.feet[1])) { $('#arch-info').textContent = `A ${a?.name.toLowerCase()} from ${a?.feet[0]} to ${a?.feet[1]} feet.`; return; }
  if (!await ask(`Start a ${ft}′ ${a.name.toLowerCase()}? It replaces the open project. This one is saved to a file first.`, 'Start it')) return;
  if (S.project.curves.length) download(`${slug(S.project.name)}.lofting.json`, JSON.stringify(S.project.toJSON()), 'application/json');
  // Shorter or longer, the beam and depth go as the square root: a 10′ skiff is not a scaled-down 14′ one.
  // Stations: the builder's count, or blank for the type's own spacing.
  const n = Math.round(Number($('#in-arch-stations').value));
  const data = a.make(n >= 3 ? { stations: n } : {}, ft).toJSON();
  data.name = `${a.name}, ${ft}′`;
  await adoptProject(data);
  S._parts = [];
  showTab('guide');
});

$('#file-project').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (f) loadProjectFile(f);
  e.target.value = '';
});

async function loadProjectFile(file) {
  try {
    const data = JSON.parse(await file.text());
    await adoptProject(data);
  } catch (err) { alert(`Could not load that project: ${err.message}`); }
}

async function adoptProject(data) {
  S.project = new Project(data);
  S.activeViewId = S.project.views[0].id;
  S.activeCurveId = S.project.curves[0]?.id || null;
  if (S.project.imageDataUrl) {
    const loaded = await loadImageUrl(S.project.imageDataUrl);
    await useImage(loaded, S.project.imageName);
  } else {
    S.image = null; S.mask = null;
    refreshAll();
  }
}

/**
 * Start again with an empty project.
 *
 * Everything derived from the old plan has to go, not just the project object:
 * the image and its ink mask, the parts list the CAD tab caches, the scale
 * sweep, and any half-finished click flow. Leaving one behind means the new
 * plan is measured against the old one's state, which is the sort of bug that
 * shows up three tabs later as numbers that cannot be explained.
 */
async function startNewProject() {
  S_SWEEP.cancel = true;
  S_SWEEP.running = false;
  S_SWEEP.rows = [];
  S.image = null;
  S.mask = null;
  S.maskCanvas = null;
  S._parts = [];
  S.hover = null;
  S.drag = null;
  S.cursor = null;
  S.snapPreview = null;
  S.pendingCalib = null;
  S.measure = null;
  S.stationFit = null;
  S.needsFit = false;
  S.viewport.scale = 1;
  S.viewport.tx = 0;
  S.viewport.ty = 0;
  // Cleared before the new project can autosave over it, so a reload during
  // the gap comes back empty rather than to the boat you just discarded.
  try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* nothing else to do */ }
  await adoptProject(undefined);
  if ($('#sweep-out')) { renderSweep(null); $('#sweep-info').textContent = ''; }
  $('#btn-sweep').textContent = 'Measure';
  showTab('guide');
}

$('#btn-new').addEventListener('click', async () => {
  const p = S.project;
  const has = [
    S.image ? 'the plan image' : null,
    p.curves.length ? `${p.curves.length} traced curve${p.curves.length === 1 ? '' : 's'}` : null,
    p.stations.length ? `${p.stations.length} station${p.stations.length === 1 ? '' : 's'}` : null,
  ].filter(Boolean);

  // Discarding a traced plan is not recoverable - the autosave is the only copy
  // unless it was exported - so it is worth naming exactly what goes.
  if (has.length && !await ask(
    `Start a new project? This discards ${has.join(', ')}, and cannot be undone. `
    + `Use "Save project" first if you want to keep it.`, 'Discard it')) return;

  await startNewProject();
  flashHint('New project — drop a plan image to start.');
});

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const json = S.project.toJSON();
    try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(json)); }
    catch {
      // Big scans blow the quota. Keep the work, drop the image.
      try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ ...json, imageDataUrl: null })); }
      catch { /* nothing more we can do; Save project still works */ }
    }
  }, 600);
}

// ─── guide ────────────────────────────────────────────────────────────────
const MARK = { done: '\u2713', todo: '\u25cb', partial: '\u2022', warn: '!', optional: '\u25cb' };

function showTab(name) {
  const b = [...document.querySelectorAll('#tabs button')].find((x) => x.dataset.tab === name);
  if (b) b.click();
}

function renderGuide() {
  // It builds and checks the whole boat now, so it is worked out when it is
  // looked at - opening the tab renders it fresh.
  if ($('.tab[data-tab="guide"]').hidden) return;
  const g = buildGuide(S.project, { hasImage: !!S.image });

  const pct = Math.round((g.doneCount / g.total) * 100);
  const prog = $('#guide-progress');
  prog.textContent = '';
  prog.append(el('div', { class: 'progress' },
    el('div', { class: 'bar' }, el('i', { style: `width:${pct}%` })),
    el('span', { class: 'n', text: `${g.doneCount}/${g.total}` }),
    el('span', { class: 'n', text: `build ${BUILD}`,
                 title: 'If this is not the newest build, hard-reload: browsers cache modules.' })));

  const host = $('#guide-list');
  host.textContent = '';
  for (const step of g.steps) {  // eslint-disable-line no-restricted-syntax
    const card = el('div', {
      class: `gstep${step.id === g.nextId ? ' next' : ''}`,
      onclick: () => {
        if (step.viewId) { S.activeViewId = step.viewId; refreshAll(); }
        showTab(step.tab);
      },
    });
    card.append(el('span', { class: `dot ${step.state}`, text: MARK[step.state] || '' }));
    const body = el('div', { class: 'body' },
      el('div', { class: 't', text: `${step.n}. ${step.title}` }));
    if (step.detail) body.append(el('div', { class: 'd', text: step.detail }));
    if (step.items && step.items.length) {
      body.append(el('ul', {}, step.items.map((it) => el('li', { class: it.state },
        el('span', { class: 'mark', text: MARK[it.state] || '' }),
        el('span', {},
          el('b', { text: it.label }),
          it.detail ? document.createTextNode(` — ${it.detail}`) : null,
          it.need === 'optional' ? document.createTextNode('  (optional)') : null,
          it.need === 'recommended' && it.state !== 'done'
            ? document.createTextNode('  (recommended)') : null,
          it.hint && it.state !== 'done' ? el('div', { class: 'd', text: it.hint }) : null)))));
    }
    card.append(body);
    host.append(card);
  }
}

// ─── outfit ───────────────────────────────────────────────────────────────
// The rest of the boat: features switched on here, worked out by outfit.js.

/** Lumber-sized lengths: fractions of an inch to a sixteenth, or millimetres. */
function small(v) {
  if (!Number.isFinite(v)) return '—';
  if (S.project.output.unitMode === 'mm') return `${Math.round(v * 25.4)} mm`;
  const s16 = Math.round(v * 16);
  const whole = Math.floor(s16 / 16);
  let n = s16 % 16, d = 16;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  const frac = n ? `${n}/${d}` : '';
  if (whole >= 24) {
    const ft = Math.floor(whole / 12), inch = whole % 12;
    return `${ft}′ ${inch}${frac ? ` ${frac}` : ''}″`;
  }
  return `${whole || !frac ? whole : ''}${whole && frac ? ' ' : ''}${frac}″`;
}

function featureEntry(type) {
  return (S.project.features || []).find((f) => f.type === type) || null;
}

function setFeature(type, change) {
  if (!S.project.features) S.project.features = [];
  let f = featureEntry(type);
  if (!f) { f = { type, enabled: true, params: FEATURES[type].defaults() }; S.project.features.push(f); }
  change(f);
  afterProjectChange();
}

/** A thwart where the load has to be centred, when that can be worked out. */
function defaultThwartX() {
  try {
    const h = hydroSettings();
    const r = hydroReport(S.project, settingsFrom(S.project), { ...h });
    if (r.ready && r.loaded && Number.isFinite(r.loaded.lcb)) return r.loaded.lcb;
  } catch { /* not ready */ }
  return null;
}

function renderOutfit() {
  const host = $('#outfit-list');
  if (!host || $('.tab[data-tab="outfit"]').hidden) return;
  host.textContent = '';
  const scale = S.project.output.scale || 1;
  const stn0 = (S.project.stations[0]?.x ?? 0) * scale;
  const stn0Name = stationLabel(S.project.stations[0]?.name ?? '0');
  const unit = S.project.output.unitMode;

  for (const type of FEATURE_ORDER) {
    const def = FEATURES[type];
    const entry = featureEntry(type);
    const on = !!entry && entry.enabled !== false;
    const params = { ...def.defaults(), ...(entry?.params || {}) };
    const box = el('input', { type: 'checkbox', onchange: (e) => setFeature(type, (f) => { f.enabled = e.target.checked; }) });
    box.checked = on;
    const card = el('div', { class: 'group outfit-card' + (on ? ' on' : '') },
      el('label', { class: 'check' }, box, el('b', { text: ` ${def.name}` })),
      el('p', { class: 'note', text: def.note }));
    if (on) {
      for (const fld of def.fields) {
        const v = params[fld.key];
        let input;
        if (fld.kind === 'bool') {
          input = el('input', { type: 'checkbox', onchange: (e) => setFeature(type, (f) => { f.params[fld.key] = e.target.checked; }) });
          input.checked = !!v;
          card.append(el('label', { class: 'check' }, input, ` ${fld.label}`));
          continue;
        }
        if (fld.kind === 'number') {
          // A plain number; a blank one, where allowed, means "work it out".
          input = el('input', { type: 'text', value: Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '',
            placeholder: fld.blank ? 'automatic' : '',
            onchange: (e) => {
              const t = e.target.value.trim(), n = Number(t);
              if (!t && fld.blank) setFeature(type, (f) => { f.params[fld.key] = null; });
              else if (t && Number.isFinite(n) && n >= 0) setFeature(type, (f) => { f.params[fld.key] = n; });
              else e.target.value = Number.isFinite(v) ? String(v) : '';
            } });
        } else if (fld.kind === 'list') {
          // Lengths along the boat, comma-separated; blank means the default placing.
          input = el('input', { type: 'text', value: (Array.isArray(v) ? v : []).map((q) => small(q)).join(', '),
            placeholder: fld.blank || '',
            onchange: (e) => {
              const parts = e.target.value.split(/[,;]+/).map((q) => q.trim()).filter(Boolean);
              const xs = parts.map((q) => parseLength(q));
              if (xs.every((n) => Number.isFinite(n))) setFeature(type, (f) => { f.params[fld.key] = xs.sort((a, b) => a - b); });
              else e.target.value = (Array.isArray(v) ? v : []).map((q) => small(q)).join(', ');
            } });
        } else if (fld.kind === 'choice') {
          // One of a few named options (an outboard or an inboard electric).
          input = el('select', { onchange: (e) => setFeature(type, (f) => { f.params[fld.key] = e.target.value; }) },
            ...fld.options.map(([val, label]) => el('option', { value: val, text: label })));
          input.value = v;
        } else if (fld.kind === 'int') {
          input = el('input', { type: 'number', min: fld.min, max: fld.max, value: v,
            onchange: (e) => setFeature(type, (f) => {
              f.params[fld.key] = Math.max(fld.min, Math.min(fld.max, Math.round(Number(e.target.value)) || fld.min));
            }) });
        } else {
          input = el('input', { type: 'text', value: small(v),
            onchange: (e) => {
              const n = parseLength(e.target.value);
              if (Number.isFinite(n) && n > 0) setFeature(type, (f) => { f.params[fld.key] = n; });
              else e.target.value = small(v);
            } });
        }
        const why = def.why?.[fld.key];
        card.append(el('label', { class: 'field' }, el('span', { text: fld.label + (why ? ` — ${why}` : '') }), input));
      }
      if (type === 'frames') {
        // Each mould its own way: a ring, left solid, or solid below a seat.
        const list = el('div', { class: 'seats' });
        const setMould = (name, change) => setFeature(type, (f) => {
          f.params = f.params || {};
          f.params.moulds = { ...(f.params.moulds || {}) };
          f.params.moulds[name] = change({ ...(f.params.moulds[name] || {}) });
        });
        for (const st of S.project.stations) {
          const cur = params.moulds?.[st.name] || {};
          const mode = cur.mode || 'ring';
          const sel = el('select', { onchange: (e) => setMould(st.name, (m) => ({ ...m, mode: e.target.value })) },
            ...Object.entries(MOULD_MODES).map(([k, label]) => el('option', { value: k, text: label })));
          sel.value = mode;
          const row = el('div', { class: 'field row seat-row' },
            el('label', {}, el('span', { text: stationLabel(st.name) }), sel));
          if (mode === 'below') {
            row.append(el('label', {}, el('span', { text: 'Solid up to, above keel' }), el('input', { type: 'text',
              value: small(cur.height ?? 9),
              onchange: (e) => {
                const n = parseLength(e.target.value);
                if (Number.isFinite(n) && n > 0) setMould(st.name, (m) => ({ ...m, height: n }));
              } })));
          }
          list.append(row);
        }
        card.append(el('h5', { text: 'Each mould' }), list,
          el('p', { class: 'note', text: 'The joggles are cut with the mould, before planking; the rest is only '
            + 'marked. Solid below a height is a bulkhead under a seat - sealed, the space under the seat '
            + 'becomes a buoyancy tank. Set the plank thickness in the CAD tab: the joggles are that deep.' }));
      }
      if (type === 'floors') {
        // A floor at every station inside the planking, unless switched off here.
        const list = el('div', { class: 'seats' });
        for (const st of S.project.stations) {
          const box = el('input', { type: 'checkbox',
            onchange: (e) => setFeature(type, (f) => {
              f.params = f.params || {};
              f.params.stations = { ...(f.params.stations || {}) };
              if (e.target.checked) delete f.params.stations[st.name];
              else f.params.stations[st.name] = false;
            }) });
          box.checked = params.stations?.[st.name] !== false;
          list.append(el('label', { class: 'check' }, box, ` ${stationLabel(st.name)}`));
        }
        card.append(el('h5', { text: 'A floor at' }), list,
          el('p', { class: 'note', text: 'Where the keel rises towards the ends a level floor gets too shallow and '
            + 'is left out (the findings say where). Turn one off to keep a bay clear, say for a centreboard case.' }));
      }
      if (type === 'buoyancy') {
        // Each tank: on or off, the station its bulkhead stands at, its top's height.
        const list = el('div', { class: 'seats' });
        const setTank = (i, change) => setFeature(type, (f) => {
          f.params = f.params || {};
          const tanks = (f.params.tanks || FEATURES.buoyancy.defaults().tanks).map((t) => ({ ...t }));
          tanks[i] = change(tanks[i]);
          f.params.tanks = tanks;
        });
        (params.tanks || []).forEach((t, i) => {
          const on = el('input', { type: 'checkbox', onchange: (e) => setTank(i, (q) => ({ ...q, on: e.target.checked })) });
          on.checked = t.on !== false;
          const sel = el('select', { onchange: (e) => setTank(i, (q) => ({ ...q, station: e.target.value || null })) },
            el('option', { value: '', text: 'automatic' }),
            ...S.project.stations.map((st) => el('option', { value: st.name, text: stationLabel(st.name) })));
          sel.value = t.station ?? '';
          list.append(el('div', { class: 'field row seat-row' },
            el('label', { class: 'check' }, on, ` ${t.name}`),
            el('label', {}, el('span', { text: 'Bulkhead at' }), sel),
            el('label', {}, el('span', { text: 'Top above keel' }), el('input', { type: 'text', value: small(t.height),
              onchange: (e) => {
                const n = parseLength(e.target.value);
                if (Number.isFinite(n) && n > 0) setTank(i, (q) => ({ ...q, height: n }));
              } }))));
        });
        card.append(el('h5', { text: 'Tanks' }), list,
          el('p', { class: 'note', text: `The stern tank runs aft from its bulkhead to the transom, the bow tank forward `
            + `to the stem. Automatic puts the bulkhead at the station nearest a fifth of the length in from the transom, `
            + `or nearer a third in from the stem, where the bow is finer. `
            + `Where a mould stays in at that station, it is the bulkhead: left solid below the tank top. Check the `
            + `Float tab: swamped, the tanks should hold the boat near level with the sheer out of the water.` }));
      }
      if (type === 'deck') {
        // Where the foredeck stops aft (and the aft deck forward): at a station, or automatic.
        const list = el('div', { class: 'seats' });
        const pick = (key, label, auto) => {
          const sel = el('select', { onchange: (e) => setFeature(type, (f) => { f.params[key] = e.target.value || null; }) },
            el('option', { value: '', text: auto }),
            ...S.project.stations.map((st) => el('option', { value: st.name, text: stationLabel(st.name) })));
          sel.value = params[key] ?? '';
          list.append(el('div', { class: 'field row seat-row' }, el('label', {}, el('span', { text: label }), sel)));
        };
        if (params.fore) pick('foreTo', 'Foredeck back to', 'automatic: the bow tank\'s bulkhead');
        if (params.aft) pick('aftTo', 'Aft deck forward to', 'automatic: the stern tank\'s bulkhead');
        card.append(el('h5', { text: 'How far' }), list,
          el('p', { class: 'note', text: 'Automatic stops the foredeck over the bow tank\'s bulkhead (or about a third of '
            + 'the length in from the stem with no tank), so the beam there carries the tank top\'s end and the coaming\'s '
            + 'front. The deck is cut from its own ply (¼″ by default, on its own sheets); long side decks are cut in '
            + 'pieces that butt on a beam. Tanks under the deck are kept below its beams.' }));
      }
      if (type === 'rowing') {
        const seats = featureEntry('thwarts')?.params?.seats || FEATURES.thwarts.defaults().seats;
        const sel = el('select', { onchange: (e) => setFeature(type, (f) => { f.params.seat = Number(e.target.value); }) },
          ...seats.map((q, i) => el('option', { value: String(i), text: q.name || `Thwart ${i + 1}` })));
        sel.value = String(Math.min(seats.length - 1, params.seat | 0));
        card.append(el('div', { class: 'field row seat-row' }, el('label', {}, el('span', { text: 'Row from' }), sel)));
        let rw = null;
        try { rw = collectParts(S.project, cadOptions()).outfit?.rowing; } catch { /* not ready */ }
        if (rw) {
          card.append(el('p', { class: 'note', text: `Oarlocks ${small(rw.spread)} apart (pin to pin), `
            + `${small(rw.throat)} above the seat on ${small(rw.padH)} pads${rw.decked ? ' on the side deck' : ''}. `
            + `By the 7/25 rule the oars want to be ${feet(rw.rule.length)} (${small(rw.rule.length)}); `
            + `${params.make ? 'made' : 'bought'} at ${feet(rw.oar.length)}, the leather goes ${small(rw.oar.inboard)} from the handle.` }));
        }
      }
      if (type === 'rig') {
        const pos = el('input', { type: 'text', placeholder: 'automatic: from the balance',
          value: Number.isFinite(params.mastX) ? formatLength(params.mastX - stn0, unit) : '',
          onchange: (e) => {
            const n = parseLength(e.target.value);
            setFeature(type, (f) => { f.params.mastX = e.target.value.trim() && Number.isFinite(n) ? stn0 + n : null; });
          } });
        card.append(el('label', { class: 'field' }, el('span', { text: `Mast from ${stn0Name} (blank: where the sail balances)` }), pos));
        let rg = null;
        try { rg = collectParts(S.project, cadOptions()).outfit?.rig; } catch { /* not ready */ }
        if (rg) {
          card.append(el('p', { class: 'note', text: `${Math.round(rg.area)} ft² gaff main (SA/D ${rg.sad.toFixed(1)} on `
            + `${Math.round(rg.design.W)} lb loaded; the rule gives ${Math.round(rg.rule)} ft²). Mast ${small(rg.mastL)}, `
            + `${small(rg.D)} at the partner, ${formatLength(rg.mastX - stn0, unit)} from ${stn0Name}`
            + `${Number.isFinite(params.mastX) ? ` (the balance puts it at ${formatLength(rg.autoX - stn0, unit)})` : ''}; `
            + `boom ${small(rg.B + rg.r)}, gaff ${small(rg.gaff + rg.r)}. The sail's centre leads the hull's by `
            + `${small(rg.lead)}, ${(100 * rg.leadFrac).toFixed(0)}% of the waterline. Through ${rg.partner.kind === 'thwart' ? rg.partner.name.toLowerCase() : 'its own partner'}. `
            + 'Check the Float tab for the wind it stands up to.' }));
        }
      }
      if (type === 'thwarts') {
        const seats = params.seats || [];
        const list = el('div', { class: 'seats' });
        seats.forEach((s, i) => {
          const pos = Number.isFinite(s.x) ? s.x : null;
          list.append(el('div', { class: 'field row seat-row' },
            el('label', {}, el('span', { text: 'Name' }), el('input', { type: 'text', value: s.name,
              onchange: (e) => setFeature(type, (f) => { f.params.seats[i].name = e.target.value || `Thwart ${i + 1}`; }) })),
            el('label', {}, el('span', { text: `From ${stn0Name}` }), el('input', { type: 'text',
              value: pos == null ? '' : formatLength(pos - stn0, unit), placeholder: 'middle',
              onchange: (e) => {
                const n = parseLength(e.target.value);
                setFeature(type, (f) => { f.params.seats[i].x = Number.isFinite(n) ? stn0 + n : null; });
              } })),
            el('label', {}, el('span', { text: 'Top above keel' }), el('input', { type: 'text', value: small(s.height),
              onchange: (e) => {
                const n = parseLength(e.target.value);
                if (Number.isFinite(n) && n > 0) setFeature(type, (f) => { f.params.seats[i].height = n; });
              } })),
            el('button', { class: 'btn', text: 'Remove', onclick: () => setFeature(type, (f) => { f.params.seats.splice(i, 1); }) })));
        });
        const add = el('button', { class: 'btn', text: seats.length ? 'Add a thwart' : 'Add a thwart where the load wants centring',
          onclick: () => setFeature(type, (f) => {
            if (!f.params.seats) f.params.seats = [];
            const x = f.params.seats.length ? null : defaultThwartX();
            f.params.seats.push({ name: f.params.seats.length ? `Thwart ${f.params.seats.length + 1}` : 'Centre thwart',
                                  x, height: 9 });
          }) });
        card.append(el('h5', { text: 'Thwarts' }), list, add,
          el('p', { class: 'note', text: `A seat with no position goes in the middle. The Float tab says where `
            + 'the load has to be centred to float level — that is where a lone rower sits.' }));
      }
    }
    host.append(card);
  }
  renderStock();
}

function renderStock() {
  const host = $('#outfit-stock');
  if (!host) return;
  host.textContent = '';
  let r;
  try { r = collectParts(S.project, cadOptions()); } catch { return; }
  const outfit = r.outfit;
  if (!outfit || !outfit.features.length) {
    host.append(el('p', { class: 'note', text: 'Nothing switched on yet.' }));
    return;
  }
  const sl = stockList(outfit.stock);
  if (sl.buy.length) {
    const buy = el('table');
    buy.append(el('tr', {}, ...['Buy', 'Board', 'Actual', 'Length', 'For'].map((t) => el('th', { text: t }))));
    for (const b of sl.buy) {
      buy.append(el('tr', {}, el('td', { text: String(b.count) }), el('td', { text: b.board.name }),
        el('td', { text: `${small(b.board.t)} × ${small(b.board.w)}` }), el('td', { text: feet(b.length) }),
        el('td', { text: [...new Set(b.for)].join(', ') })));
    }
    host.append(el('div', { class: 'tablewrap' }, buy));

    const cut = el('table');
    cut.append(el('tr', {}, ...['Piece', 'Qty', 'Finished', 'Length', 'From', 'Notes'].map((t) => el('th', { text: t }))));
    for (const l of sl.lines) {
      const notes = [l.note];
      if (l.cut) notes.push(`aft edge ${small(l.cut.aft)}, forward edge ${small(l.cut.fore)} at the bottom face; ends bevelled ${l.cut.bevelDeg.toFixed(0)}°`);
      if (l.segments > 1) notes.push(`${l.segments} boards scarfed ${SCARF_TEXT(l)}`);
      cut.append(el('tr', {}, el('td', { text: l.name }), el('td', { text: String(l.qty) }),
        el('td', { text: `${small(l.t)} × ${small(l.w)}` }), el('td', { text: small(l.length) }),
        el('td', { text: `${l.board.name}, ${l.perSection} from its section` }),
        el('td', { text: notes.filter(Boolean).join('; ') })));
    }
    host.append(el('h5', { text: 'What to cut' }), el('div', { class: 'tablewrap' }, cut));
  }
  for (const u of sl.unbuyable) {
    host.append(el('p', { class: 'note warn', text: `${u.name}: ${small(u.t)} × ${small(u.w)} is bigger than any common board — glue it up from two.` }));
  }
  if (outfit.hardware?.length) {
    const hw = new Map();
    for (const h of outfit.hardware) {
      const q = hw.get(h.name) || { ...h, qty: 0, notes: [] };
      q.qty += h.qty; q.notes.push(h.note); hw.set(h.name, q);
    }
    host.append(el('h5', { text: 'Hardware' }), el('ul', { class: 'note' },
      ...[...hw.values()].map((h) => el('li', { text: `${h.qty} × ${h.name}: ${h.notes.join('; ')}` }))));
  }
  const sheet = outfit.sheet;
  if (sheet.length) {
    host.append(el('p', { class: 'note', text: 'On the cut sheets with the planks: '
      + sheet.map((p) => `${p.name} × ${p.qty} (${p.note})`).join('; ') + '.' }));
  }
  host.append(el('ul', { class: 'note' }, ...sl.notes.map((n) => el('li', { text: n }))));
}

const SCARF_TEXT = (l) => `with ${l.segments - 1} scarf${l.segments > 2 ? 's' : ''} ${small(l.scarf)} long (8:1)`;

// ─── float ────────────────────────────────────────────────────────────────
// Hydrostatics, from the hull lines at the build scale. See hydro.js.

/** Where the water first gets in when she heels: the gunwale, or with a deck the coaming. */
function floodLip(r) {
  if (!r.deck) return { the: 'the low gunwale', The: 'The gunwale' };
  if (r.deck.side && r.deck.coaming > 0) return { the: 'the low coaming', The: 'The coaming' };
  return { the: 'the deck\'s low edge', The: 'The deck\'s edge' };
}

function hydroSettings() {
  return { crew: 200, hull: null, propulsion: 'oars', water: 'fresh', plyDensity: 30, plyThickness: null,
           ...(S.project.output.hydro || {}) };
}

function setHydro(key, value) {
  S.project.output.hydro = { ...hydroSettings(), [key]: value };
  scheduleSave(); renderFloat();
}

$('#in-hy-crew').addEventListener('change', (e) => setHydro('crew', Math.max(0, Number(e.target.value) || 0)));
$('#in-hy-hull').addEventListener('change', (e) => {
  const v = Number(e.target.value);
  setHydro('hull', e.target.value !== '' && v > 0 ? v : null);
});
$('#in-hy-prop').addEventListener('change', (e) => setHydro('propulsion', e.target.value));
$('#in-hy-water').addEventListener('change', (e) => setHydro('water', e.target.value));
$('#in-hy-ply').addEventListener('change', (e) => setHydro('plyDensity', Number(e.target.value) || 30));
$('#in-hy-plyt').addEventListener('change', (e) => {
  const v = parseLength(e.target.value);
  setHydro('plyThickness', Number.isFinite(v) && v > 0 ? v : null);
  e.target.value = S.project.output.hydro.plyThickness ? formatLength(S.project.output.hydro.plyThickness, 'fie') : '';
});

function renderFloat() {
  const host = $('#hy-out');
  if (!host || $('.tab[data-tab="float"]').hidden) return;
  host.textContent = '';
  const h = hydroSettings();
  let r;
  try {
    r = hydroReport(S.project, settingsFrom(S.project), {
      crew: h.crew, hull: h.hull, propulsion: h.propulsion, water: h.water,
      plyDensity: h.plyDensity, plyThickness: h.plyThickness,
    });
  } catch (err) {
    host.append(el('p', { class: 'note warn', text: `Could not work it out: ${err.message}` }));
    return;
  }
  if (!r.ready) {
    host.append(el('p', { class: 'note', text: 'Trace the sheer, the keel and at least one more line in both '
      + 'views, with stations, and this fills in.' }));
    return;
  }
  const unit = S.project.output.unitMode;
  const L = (v) => (Number.isFinite(v) ? formatLength(v, unit) : '—');
  const lb = (v) => (Number.isFinite(v) ? `${Math.round(v).toLocaleString()} lb (${Math.round(v * 0.4536)} kg)` : '—');
  const fromStn0 = (x) => {
    const s0 = (S.project.stations[0]?.x ?? 0) * (S.project.output.scale || 1);
    return Number.isFinite(x) ? `${L(Math.abs(x - s0))} ${x >= s0 ? 'forward of' : 'aft of'} `
      + `${stationLabel(S.project.stations[0]?.name ?? '0')}` : '—';
  };

  const above = (z) => L(z - r.keel);
  const deg = (v) => `${Math.round(v)}°`;
  const trimText = (t) => (!t ? '—' : Math.abs(t.trim) < 0.25 ? 'level'
    : `${L(Math.abs(t.trim))} by the ${t.trim > 0 ? 'bow' : 'stern'}`);

  host.append(sideCard(r, h, L, lb, deg, trimText));

  // ── the weight ──
  const w = r.weight;
  host.append(el('h4', { text: 'What it weighs, and where' }));
  const wt = el('table');
  wt.append(el('tr', {}, ...['', 'Weight', 'Centre', 'Above the keel'].map((t) => el('th', { text: t }))));
  for (const g of w.lines) {
    wt.append(el('tr', {}, el('td', { text: g.what }), el('td', { text: lb(g.lb) }),
      el('td', { text: fromStn0(g.x) }), el('td', { text: above(g.z) })));
  }
  wt.append(el('tr', {}, el('td', { text: `glue, fastenings and paint (${Math.round(w.allowance * 100)}%)` }),
    el('td', { text: lb(w.total - w.bare) }), el('td', { text: 'spread like the wood' }), el('td', { text: '' })));
  wt.append(el('tr', { class: 'total' }, el('td', { text: h.hull > 0 ? 'The boat (weight as set)' : 'The boat' }),
    el('td', { text: lb(r.hull) }), el('td', { text: fromStn0(r.cg.x) }), el('td', { text: above(r.cg.z) })));
  if (r.crew > 0) {
    wt.append(el('tr', {}, el('td', { text: `crew and gear, on ${r.crewAt.on === 'the floor' ? 'the floor' : `the ${r.crewAt.on.toLowerCase()}`}` }),
      el('td', { text: lb(r.crew) }), el('td', { text: fromStn0(r.crewAt.x) }), el('td', { text: above(r.crewAt.z) })));
    wt.append(el('tr', { class: 'total' }, el('td', { text: 'All aboard' }), el('td', { text: lb(r.all.lb) }),
      el('td', { text: fromStn0(r.all.x) }), el('td', { text: above(r.all.z) })));
  }
  host.append(el('div', { class: 'tablewrap' }, wt),
    el('p', { class: 'note', text: `Every part's weight from its shape as it stands in the Build tab, and its centre from where `
      + `it stands - ${L(w.ply)} plywood for the planks${w.outfitted ? ', and the outfit as set in the Outfit tab' : ''}. `
      + (h.hull > 0 ? `The weight typed in (${lb(r.hull)}; the parts come to ${lb(w.total)}) keeps the parts' centre. ` : '')
      + `The crew's weight is taken ${L(SEATED_CG)} above the seat, about where a seated person's centre is. `
      + 'Not counted: oars, rig, motor, anything not in the Outfit tab. Weigh the real hull and type it in when you can.' }));

  // ── conditions ──
  // The first two are floated where the weight is: sunk and trimmed until the
  // buoyancy is right under it. Capacity and water-at-the-sheer are the
  // capacity rule's, level.
  const cols = [
    ['Hull only', r.light, r.trimLight],
    [`With ${Math.round(r.crew)} lb aboard`, r.loaded, r.trimLoaded],
    [`At capacity`, r.capacity.at, null],
    ['Water at the sheer', { ...r.full, freeboard: 0 }, null],
  ];
  const rows = [
    ['Weight', (c) => lb(c.displacement)],
    ['Draft', (c, t) => (t?.sinks || c.swamped ? 'swamped' : L(t ? t.draft : c.draft))],
    ['Trim', (c, t) => (t ? trimText(t) : 'level, by the rule')],
    ['Least freeboard', (c, t) => (t ? (t.freeboard < 0 ? 'water aboard' : L(t.freeboard)) : c.swamped ? '—' : L(c.freeboard))],
    ['Waterline length', (c) => L(c.Lwl)],
    ['Waterline beam', (c) => L(c.Bwl)],
    ['Pounds per inch', (c) => (Number.isFinite(c.perInch) ? `${Math.round(c.perInch)} lb` : '—')],
    ['Centre of buoyancy', (c, t) => fromStn0(t ? t.lcb : c.lcb)],
    ['Block / prismatic', (c) => (c.cb != null ? `${c.cb.toFixed(2)} / ${c.cp.toFixed(2)}` : '—')],
  ];
  const table = el('table');
  table.append(el('tr', {}, el('th', { text: '' }), ...cols.map(([t]) => el('th', { text: t }))));
  for (const [name, f] of rows) {
    table.append(el('tr', {}, el('td', { text: name }),
      ...cols.map(([, c, t]) => el('td', { text: c ? f(c, t) : '—' }))));
  }
  host.append(el('h4', { text: 'Floating' }), el('div', { class: 'tablewrap' }, table));

  const cap = r.capacity;
  const sheerStn = r.sheer ? fromStn0(r.sheer.x) : '';
  if (cap.paddle) {
    host.append(el('p', { class: 'note', text:
      `Carries about ${lb(cap.pounds)} (crew and gear) floating level with ${L(cap.margin)} of freeboard left at the `
      + `sheer ${sheerStn}: the app's own figure. The US Coast Guard capacity-plate rule does not cover canoes and `
      + `kayaks (33 CFR 183.31), so there is no plate number to quote. ${cap.margin < 6 ? 'Decked at both ends, ' : ''}`
      + `${cap.margin < 6 ? 'she can take' : 'Keep at least'} ${cap.margin < 6 ? 'less freeboard than an open boat' : `${L(cap.margin)} in open water`}; `
      + 'what matters as much is the stability below: a paddle craft is narrow, and the crew is most of the weight.' }));
  } else if (cap.inboard) {
    host.append(el('p', { class: 'note', text:
      `Capacity about ${lb(cap.pounds)}: the US Coast Guard capacity-plate rule for an inboard boat (${cap.rule}) is the greater of `
      + `(displacement − boat − 4 × machinery) / 5 and (displacement − boat) / 7, the displacement floating level with the water at the `
      + `lowest point it can come aboard (${lb(r.full.displacement)}, the sheer ${sheerStn}), the machinery (motor and batteries) ${lb(cap.machinery)}. `
      + 'A rule of thumb for loading, quoted as one: it certifies nothing.' }));
  } else host.append(el('p', { class: 'note', text:
    `Capacity about ${lb(cap.pounds)}: the US Coast Guard capacity-plate rule (${cap.rule}) is `
    + `${cap.fraction === 0.3 ? '3/10' : '1/5'} of what the boat displaces floating level with the water `
    + `at the lowest point it can come aboard (${lb(r.full.displacement)}, the sheer ${sheerStn}), less `
    + `its own weight${cap.machinery > 0 ? `; the motor and fuel (${lb(cap.machinery)}) come out of that, leaving this for people and gear` : ''}. A rule of thumb for loading, quoted as one: it certifies nothing, and sailboats `
    + `are outside that rule anyway.` }));
  const tl = r.trimLoaded;
  if (tl?.sinks || tl?.swamped) {
    host.append(el('p', { class: 'note warn', text: `With ${Math.round(r.crew)} lb aboard the water comes over the sheer.` }));
  } else if (tl) {
    host.append(el('p', { class: 'note', text:
      `With ${Math.round(r.crew)} lb aboard it floats ${trimText(tl)}, the sheer ${L(tl.freeboard)} out of the water at `
      + `its lowest (${fromStn0(tl.freeboardAt)}). To float dead level the weight would be centred `
      + `${fromStn0(r.loaded.lcb)}.` }));
  }

  // ── under power ──
  const pw = r.power;
  if (pw) {
    host.append(el('h4', { text: 'Under power' }));
    const kn = (v) => `${v.toFixed(1)} knots`;
    const lines = [];
    if (pw.kind === 'outboard') {
      lines.push(`${pw.hp} hp pushing ${lb(pw.W)} loaded: ${Math.round(pw.lbPerHp)} lb a horsepower, ${Math.round(pw.perFoot)} lb a foot of her length.`);
      lines.push(pw.planes === 'planes'
        ? `She should plane: about ${kn(pw.knots)} flat out by Crouch's rule (150 / √(lb per hp), a rule of thumb for an ordinary runabout), a speed/length of ${pw.sl.toFixed(1)} on her ${pw.lwlFt.toFixed(1)}′ waterline. Planing starts about 2.5.`
        : pw.planes === 'semi'
          ? `About ${kn(pw.knots)} by Crouch's rule - a speed/length of ${pw.sl.toFixed(1)}, short of the 2.5 or so where she would plane. More power, or less weight.`
          : `Not enough power to plane: about ${kn(pw.knots)} by Crouch's rule, a speed/length of ${pw.sl.toFixed(1)}. Planing starts about 2.5.`);
      const c = pw.cap;
      if (c) lines.push(`Horsepower: the Coast Guard rule (33 CFR 183.53) gives ${c.hp} hp for a factor of ${c.factor.toFixed(1)}, ${c.how}. `
        + (pw.hp > c.hp ? `${pw.hp} hp is over it.` : `${pw.hp} hp is inside it.`));
      lines.push(`Transom ${L(pw.transomIn)} from the bottom; a ${L(pw.shaft)} shaft${pw.transomIn > pw.shaft + 0.5 ? ', so the transom is notched down to it' : ''}.`);
      if (pw.well) lines.push(pw.well.above > 1
        ? `The motor well's floor is ${L(pw.well.above)} above the water at the transom, loaded: it drains through its scuppers.`
        : `The motor well's floor is ${pw.well.above > 0 ? `only ${L(pw.well.above)} above` : `${L(-pw.well.above)} below`} the water at the transom, loaded: it will not drain. Raise the floor, or carry the weight further forward.`);
    } else {
      lines.push(`${pw.kw} kW on ${lb(pw.W)} loaded. Flat out about ${kn(Math.min(pw.knotsTop, 2 * pw.hullSpeed))} by Gerr's formula (a speed/length of ${pw.slTop.toFixed(1)}); her hull speed is ${kn(pw.hullSpeed)}, and past it every knot costs a great deal more battery.`);
      lines.push(`Cruising at ${kn(pw.cruise.knots)} (a speed/length of 1) takes about ${(pw.cruise.kw * 1000).toFixed(0)} W from the battery: ${pw.cruise.hours.toFixed(1)} hours and ${Math.round(pw.cruise.nm)} nautical miles on 80% of ${pw.kwh} kWh. Rules of thumb; a real boat with a real propeller will differ.`);
      lines.push(`The shaft runs down at ${pw.angle.toFixed(1)}°; the propeller's top is ${L(pw.immersion)} under the water loaded${pw.immersion < pw.prop.D / 4 ? ' - shallow: it will draw air and race' : ''}.`);
      if (pw.levelX != null && pw.battery) {
        const xs = r.sections.map((q) => q.x);
        lines.push(pw.levelX >= Math.min(...xs) && pw.levelX <= Math.max(...xs)
          ? `The battery (${lb(pw.battery.lb)}) would float her level ${fromStn0(pw.levelX)}.`
          : `The battery alone cannot float her level: it would have to go ${pw.levelX < Math.min(...xs) ? 'aft of the transom' : 'past the bow'}. Move the crew ${pw.levelX < Math.min(...xs) ? 'aft' : 'forward'} instead.`);
      }
    }
    for (const t of lines) host.append(el('p', { class: 'note', text: t }));
  }

  // ── stability ──
  if (r.heel) {
    const hv = r.heel;
    const W = r.hull + r.crew;
    const lip = floodLip(r);
    host.append(el('h4', { text: 'Will it stay upright?' }));
    const lines = [
      `GM ${L(hv.gm)}: how far the hull's centre of buoyancy swings out per unit of heel, less how high the weight is. `
      + 'The bigger, the stiffer it feels to step into.',
      hv.downflood != null ? `Heeled ${deg(hv.downflood)}, the water comes in over ${lip.the} - ${r.deck ? 'the decked boat\'s' : 'an open boat\'s'} limit.`
        : `${lip.The} stays out of the water right over to 90°.`,
    ];
    host.append(el('p', { class: 'note', text: lines.join(' ') }));
    const list = el('ul', { class: 'checks' });
    for (const sh of hv.shifts) {
      const over = sh.deg == null || (hv.downflood != null && sh.deg >= hv.downflood);
      list.append(el('li', { class: over ? 'warn' : 'ok' },
        el('span', { class: 'mark', text: over ? '⚠' : '✓' }),
        ` The crew (${Math.round(sh.lb)} lb) ${sh.what}${sh.what.includes('gunwale') ? ` (${L(sh.d)} out)` : ''}: `
        + (over ? `more than the hull can hold up - it heels until the water comes in`
          + `${hv.downflood != null ? ` at ${deg(hv.downflood)}` : ''}.`
          : `it heels ${deg(sh.deg)}.`)));
    }
    host.append(list);
    if (hv.wind) {
      // Under sail: the wind that puts the water in, with the sheet held in.
      const w = hv.wind, kt = (v) => `${Math.round(v)} knots`;
      host.append(el('h4', { text: 'Under sail' }));
      const wl = el('ul', { class: 'checks' });
      const row = (ok, text) => wl.append(el('li', { class: ok ? 'ok' : 'warn' }, el('span', { class: 'mark', text: ok ? '✓' : '⚠' }), ` ${text}`));
      row(w.toFlood.middle >= 10, `Crew in the middle, sheet held in: a steady ${kt(w.toFlood.middle)} of wind puts the water in.`);
      row(w.toFlood.out >= 15, `Crew sitting out on the high side: ${kt(w.toFlood.out)}.`);
      host.append(wl);
      host.append(el('p', { class: 'note', text: `${Math.round(w.area)} ft² of sail (SA/D ${w.sad.toFixed(1)}), its centre `
        + `${L(w.arm)} above the hull's centre of lateral resistance. With the crew in the middle it heels `
        + w.at.map((q) => `${q.deg == null ? 'past the water' : deg(q.deg)} in ${q.kt}`).join(', ') + ' knots. '
        + 'The wind on the sail is ½ρV²·1.2 on its area, beam on, falling off with the heel (a usual estimate); gusts are '
        + 'more, and easing the sheet spills it. Under about 10 knots crew-in, reef early or carry less sail.' }));
    }
    const heel = heelCard(r, L, lb, deg);
    host.append(el('p', { class: 'note', text: 'How it works, in two pictures. Heel the boat and two forces act on it: '
      + 'its weight pulls straight down through G, the centre of gravity of the boat and everyone in it, and the water '
      + 'pushes straight up through B, the centre of the part of the hull that is under water. Heeled, the low side goes '
      + 'deeper and the high side comes out, so B slides out toward the low side. Once B is outboard of G the two '
      + 'forces twist the boat back upright. The sideways gap between them is the righting arm; the weight times '
      + 'the arm is how hard it pushes back.' }));
    host.append(heel.box);
    host.append(gzChart(hv, W, L, deg, heel.show));
    host.append(el('p', { class: 'note', text: 'The chart is that arm at every angle. It grows as the boat heels, '
      + 'peaks, then shrinks; where it would cross zero the boat stops pushing back and goes over. The dashed line is '
      + `where water starts coming over ${lip.the} - for ${r.deck ? 'this boat' : 'an open boat'} that is the real limit, and the curve past `
      + `it is for a boat that is closed in. ${r.deck ? 'The deck and coaming keep the water out further over than an open gunwale would. ' : ''}`
      + 'Hover the chart, or drag the slider, to see the boat at that angle.' }));
  }

  // ── swamped and capsized ──
  host.append(el('h4', { text: 'Swamped and capsized' }));
  if (r.tanks.length) {
    host.append(el('p', { class: 'note', text: 'Tanks: ' + r.tanks.map((t) => `${t.name.toLowerCase()} `
      + `${(t.volume / 1728).toFixed(1)} ft³ ${t.foam ? 'of foam' : 'of air'} (holds up ${lb(t.lift)})`).join('; ') + '.' }));
  } else {
    host.append(el('p', { class: 'note', text: 'No buoyancy tanks: switch them on in the Outfit tab. Without them '
      + 'only the wood holds the boat up once it fills.' }));
  }
  const checks = el('ul', { class: 'checks' });
  const item = (ok, text) => checks.append(el('li', { class: ok ? 'ok' : 'warn' },
    el('span', { class: 'mark', text: ok ? '✓' : '⚠' }), ` ${text}`));
  const sw = r.swamped;
  if (sw) {
    const aboard = `with ${Math.round(r.crew)} lb aboard`;
    const more = sw.need > 0 ? ` About ${sw.needFt3.toFixed(1)} ft³ more sealed air would hold the sheer ${L(sw.margin)} clear.` : '';
    if (sw.sinks) {
      item(false, `Swamped ${aboard}, it sinks: the tanks and the wood hold up ${lb(sw.lift)}, ${lb(sw.short)} short.${more}`);
    } else if (sw.freeboard < sw.margin) {
      const tipped = Math.abs(sw.trimDeg) > 2;
      const end = sw.trim > 0 ? 'bow' : 'stern';
      item(false, `Swamped ${aboard}, ${sw.freeboard < 0 ? `the water is ${L(-sw.freeboard)} over the sheer`
        : `the sheer is only ${L(sw.freeboard)} out of the water`} ${fromStn0(sw.freeboardAt)}`
        + `${tipped ? `, down ${deg(Math.abs(sw.trimDeg))} by the ${end}: the air is centred too far ${end === 'bow' ? 'aft' : 'forward'} `
          + `of the weight. A bigger ${end} tank evens it` : ''}. It needs ${L(sw.margin)} to bail.${more}`);
    } else {
      item(true, `Swamped ${aboard}, the sheer stays ${L(sw.freeboard)} out of the water (${L(sw.margin)} is enough to bail), `
        + `${Math.abs(sw.trimDeg) < 1 ? 'near level' : `${deg(Math.abs(sw.trimDeg))} down by the ${sw.trim > 0 ? 'bow' : 'stern'}`}.`);
    }
  }
  const cz = r.capsized;
  item(cz.floats, cz.floats
    ? `Capsized, it floats: the wood and the air lift ${lb(cz.lift)} against ${lb(cz.sinking)} of boat, ${lb(cz.spare)} to spare.`
    : `Capsized, it sinks: the wood and the air lift ${lb(cz.lift)} against ${lb(cz.sinking)} of boat.`);
  host.append(checks);
  if (r.tanks.length) host.append(tankPlaceCard(h, L, deg));
  host.append(el('p', { class: 'note', text: 'Full of water, what holds it up is the air sealed in the tanks and '
    + 'the wood itself; glue, paint and fastenings only sink. The crew are counted at their full weight, as if sitting '
    + 'out of the water - the cautious case, since the water holds up part of anyone sitting in it. Upside down, the '
    + 'crew float themselves; metal gear (a motor, an anchor) would count against it.' }));

  // ── the curve ──
  const curve = el('table');
  curve.append(el('tr', {}, ...['Draft', 'Displaces', 'Per inch more', 'Centre of buoyancy']
    .map((t) => el('th', { text: t }))));
  for (const c of r.curve) {
    curve.append(el('tr', {}, el('td', { text: L(c.draft) }), el('td', { text: lb(c.displacement) }),
      el('td', { text: `${Math.round(c.perInch)} lb` }), el('td', { text: fromStn0(c.lcb) })));
  }
  host.append(el('h4', { text: 'Displacement against draft' }), el('div', { class: 'tablewrap' }, curve));
}

/** The boat from the side, floating: hull only, crew aboard, or swamped. */
function sideCard(r, h, L, lb, deg, trimText) {
  const box = el('div', { class: 'fv' });
  const cases = [['light', 'Hull only'], ['loaded', `${Math.round(r.crew)} lb aboard`], ['swamped', 'Swamped']];
  let which = r.waterlines?.loaded ? 'loaded' : 'light';
  const scale = S.project.output.scale || 1;
  const stations = S.project.stations.map((st) => ({ name: stationLabel(st.name).replace(/^STN /, ''), x: st.x * scale }));
  const pick = el('div', { class: 'fv-pick' });
  const pic = el('div', { class: 'fv-pic' });
  const cap = el('p', { class: 'note' });
  const draw = () => {
    pick.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === which));
    pic.textContent = '';
    pic.append(sideView(r, which, { L, lb, stations }));
    const t = which === 'light' ? r.trimLight : which === 'loaded' ? r.trimLoaded : r.swamped;
    if (which === 'swamped') {
      const sw = r.swamped;
      cap.textContent = !sw || sw.sinks
        ? 'Full of water it sinks: the tanks and the wood cannot hold it up.'
        : `Full of water, crew still aboard: held up by the air in the tanks (shaded) and the wood itself, `
          + `${Math.abs(sw.trimDeg) < 1 ? 'near level' : `${deg(Math.abs(sw.trimDeg))} down by the ${sw.trim > 0 ? 'bow' : 'stern'}`}, `
          + `the sheer ${sw.freeboard < 0 ? `${L(-sw.freeboard)} under` : `${L(sw.freeboard)} out of the water`} at its lowest.`;
    } else if (!t || t.sinks || t.swamped) {
      cap.textContent = 'In this case the water comes over the sheer.';
    } else {
      cap.textContent = `${which === 'light' ? `The hull alone, ${lb(r.hull)}` : `With ${lb(r.crew)} aboard, ${lb(r.all.lb)} in all`}: `
        + `draft ${L(t.draft)}, ${trimText(t)}, the sheer ${L(t.freeboard)} out of the water at its lowest. `
        + `The weight pulls down through G and the water pushes up through B, the centre of the part under water. `
        + `Floating still, B sits right under G; move weight aft or forward and the boat trims until it does again.`;
    }
  };
  for (const [k, name] of cases) {
    if (k === 'loaded' && !(r.crew > 0)) continue;
    pick.append(el('button', { class: 'btn tiny', text: name, 'data-k': k, onclick: () => { which = k; draw(); } }));
  }
  box.append(el('h4', { text: 'The boat floating, from the side' }), pick, pic, cap);
  draw();
  return box;
}

/** A section from astern, heeled to the angle on the slider (or hovered on the chart). */
function heelCard(r, L, lb, deg) {
  const box = el('div', { class: 'fv' });
  const pic = el('div', { class: 'fv-pic' });
  const read = el('p', { class: 'note' });
  const W = r.hull + r.crew;
  const start = Math.round(r.heel.shifts?.[0]?.deg ?? 20);
  const slider = el('input', { type: 'range', min: 0, max: 90, step: 1, value: Math.max(5, Math.min(90, start)) });
  const label = el('span', { class: 'fv-deg' });
  let shown = null;
  const show = (d) => {
    d = Math.round(d);
    if (d === shown) return;
    shown = d;
    slider.value = d;
    label.textContent = `${d}°`;
    pic.textContent = '';
    const v = heelView(r, d, { L });
    pic.append(v.svg);
    if (v.gz == null) { read.textContent = ''; return; }
    read.textContent = d === 0
      ? 'Upright, B is right under G: no arm, nothing to push back with - and nothing to push back against.'
      : v.gz >= 0
        ? `Heeled ${d}°: B is ${L(v.gz)} outboard of G, so the boat pushes back upright with `
          + `${Math.round((W * v.gz) / 12)} lb·ft (${lb(W)} × ${L(v.gz)}).${v.flooded ? ` But the water is coming in over ${floodLip(r).the}.` : ''}`
        : `Heeled ${d}°: B has moved back inboard of G, so the forces now push it further over: it capsizes.`;
  };
  slider.addEventListener('input', () => show(Number(slider.value)));
  box.append(pic, el('label', { class: 'fv-slider' }, el('span', { text: 'Heel' }), slider, label), read);
  show(Number(slider.value));
  return { box, show };
}

/**
 * "Where should the bulkheads go, and how high?" - every station pair that
 * leaves the crew their room, at every tank height up to the sheer, floated
 * swamped (tankplace.js). The stations themselves stay where the designer put
 * them. With a stern and a bow tank, each placement is a grid: stern height
 * down, bow height across, each cell the swamped sheer's clearance; a click
 * puts the tanks there.
 */
function tankPlaceCard(h, L, deg) {
  const box = el('div', { class: 'tank-place' });
  const stn = (n) => stationLabel(n);
  const run = el('button', { class: 'btn tiny', text: 'Find where the tanks should go, and how high' });
  const out = el('div');
  box.append(run, out);
  run.onclick = async () => {
    run.disabled = true;
    out.textContent = '';
    const status = el('p', { class: 'note', text: 'Floating each placement swamped…' });
    out.append(status);
    let res;
    try {
      res = await placeTanks(S.project, settingsFrom(S.project), {
        crew: h.crew, hull: h.hull, propulsion: h.propulsion, water: h.water,
        plyDensity: h.plyDensity, plyThickness: h.plyThickness,
      }, {
        pause: () => new Promise((ok) => setTimeout(ok, 0)),
        onTrial: (n, of, what) => {
          status.textContent = what === 'full' ? 'Building the best of them in full…'
            : `Floating each placement swamped… ${n} of ${of}`;
        },
      });
    } catch (err) {
      status.textContent = `Could not work it out: ${err.message}`;
      run.disabled = false;
      return;
    }
    run.disabled = false;
    out.textContent = '';
    if (!res.ready) { out.append(el('p', { class: 'note warn', text: res.why })); return; }
    const names = res.tanks.map((t) => t.name.toLowerCase());
    const where = (t) => t.stations.map((n, k) => `the ${names[k]} at ${stn(n)}, ${L(t.heights[k])} high`).join('; ');
    const put = (t) => { applyPlacement(S.project, res, t); afterProjectChange(); };
    const trimTxt = (t) => `${Math.abs(t.trimDeg) < 0.05 ? 'level' : `${Math.abs(t.trimDeg).toFixed(1)}° by the ${t.trimDeg > 0 ? 'bow' : 'stern'}`}`;
    const about = (t) => (!t.usable ? 'the top would be too near the sheer'
      : t.sinks ? `sinks: ${Math.round(t.short)} lb short`
      : `${(t.volume / 1728).toFixed(1)} ft³ of tank; swamped, the sheer ${t.freeboard < 0 ? `${L(-t.freeboard)} under` : `${L(t.freeboard)} clear`}, `
        + `${trimTxt(t)}${t.ok ? ' - passes' : ''}${t.verified ? '' : ' (quick float)'}`);

    // The verdict first.
    const best = res.best;
    if (best) {
      const line = !res.changed
        ? (res.ok ? `The tanks are already the smallest that pass: ${where(best)}.`
          : `Nothing here passes, and the tanks are already at the nearest: ${where(best)}.`)
        : (res.ok ? `Smallest that pass: ${where(best)}.` : `Nothing passes; the nearest is ${where(best)}.`);
      out.append(el('p', { class: res.ok ? 'note' : 'note warn', text: line }));
      if (res.changed) out.append(el('button', { class: 'btn tiny', text: 'Put them there', onclick: () => put(best) }));
    }

    const grid = res.tanks.length === 2 && res.tanks[0].end !== res.tanks[1].end;
    for (const [pi, stations] of res.placements.entries()) {
      const mine = res.trials.filter((t) => t.placement === pi);
      if (!mine.length) continue;
      const passing = mine.filter((t) => t.ok);
      const head = stations.map((n, k) => `${res.tanks[k].name} at ${stn(n)}`).join(', ');
      out.append(el('h5', { text: `${head}${passing.length ? '' : ' - nothing passes'}` }));
      if (!grid) {
        const t = passing.sort((a, b) => a.volume - b.volume)[0] || mine[0];
        out.append(el('p', { class: 'note', text: `${t.heights.map((x, k) => `${names[k]} ${L(x)}`).join(', ')}: ${about(t)}` }));
        continue;
      }
      // Stern (aft) height down the side, bow across the top.
      const a = res.tanks[0].end === 'aft' ? 0 : 1, f = 1 - a;
      const rows = [...new Set(mine.map((t) => t.heights[a]))].sort((x, y) => x - y);
      const cols = [...new Set(mine.map((t) => t.heights[f]))].sort((x, y) => x - y);
      const at = (ra, cf) => mine.find((t) => t.heights[a] === ra && t.heights[f] === cf);
      const table = el('table', { class: 'tank-grid' });
      // Compact: whole-inch heights, clearances to a tenth.
      const inch = (v) => `${Math.round(v * 10) / 10}″`;
      table.append(el('tr', {}, el('th', { class: 'corner', text: `${res.tanks[a].end === 'aft' ? 'stern' : 'bow'} ↓ ${res.tanks[f].end === 'fore' ? 'bow' : 'stern'} →` }),
        ...cols.map((c) => el('th', { text: inch(c) }))));
      for (const r of rows) {
        const tr = el('tr', {}, el('th', { text: inch(r) }));
        for (const c of cols) {
          const t = at(r, c);
          if (!t) { tr.append(el('td')); continue; }
          const text = !t.usable ? '' : t.sinks ? 'sink'
            : Math.abs(t.trimDeg) > res.level ? `${Math.round(Math.abs(t.trimDeg))}°` : `${Math.round(t.freeboard * 10) / 10}`;
          const cls = ['cell', t.ok ? 'pass' : 'fail', t.current ? 'now' : '', t === best ? 'best' : ''].filter(Boolean).join(' ');
          tr.append(el('td', { class: cls, text, title: `${where(t)}: ${about(t)}. Click to put the tanks here.`,
                               onclick: () => put(t) }));
        }
        table.append(tr);
      }
      out.append(el('div', { class: 'tablewrap' }, table));
    }
    out.append(el('p', { class: 'note', text: `Heights are of the tank tops above the keel; each cell is the swamped `
      + `sheer's height out of the water in inches (less than nothing: under water), or its trim where `
      + `it is more than ${res.level}° off level, or "sink". Green passes: at least ${L(res.margin)} clear and near level. Outlined is `
      + `what is there now; hover a cell for its tanks, click one to put them there. They go up to an inch under `
      + `the sheer at each bulkhead. Past the swamped waterline a taller tank holds no more up swamped - `
      + `the extra is dry storage behind a hatch, and more lift if it capsizes. The bulkheads stay at stations (the moulds `
      + `are there) and leave the crew their room: the stern one ${L(res.room.aft)} aft of where they sit, for a rower's `
      + `legs, the bow one ${L(res.room.fore)} forward, none under a thwart. Most cells are a quick float that leaves out `
      + `the few pounds more a taller bulkhead and top weigh; the smallest passing in each grid is built and floated in full.` }));
  };
  return box;
}

/**
 * The righting arm against heel, as a small line chart: one series, so no
 * legend; the downflooding angle marked; a crosshair reading on hover; and
 * the numbers as a table underneath for anyone who wants them.
 */
function gzChart(hv, W, L, deg, onPick = null) {
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs = {}) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const pts = hv.curve;
  const w = 320, h = 170, m = { l: 34, r: 10, t: 12, b: 26 };
  const xMax = 90;
  const yMax = Math.max(1, ...pts.map((p) => p.gz)) * 1.1;
  const yMin = Math.min(0, ...pts.map((p) => p.gz));
  const X = (d) => m.l + (d / xMax) * (w - m.l - m.r);
  const Y = (g) => m.t + ((yMax - g) / (yMax - yMin)) * (h - m.t - m.b);
  const svg = sv('svg', { viewBox: `0 0 ${w} ${h}`, class: 'gz-chart', role: 'img',
    'aria-label': `Righting arm against heel. Water comes in at ${hv.downflood != null ? deg(hv.downflood) : 'no angle up to 90°'}.` });
  // Recessive grid and axes.
  for (let d = 0; d <= 90; d += 15) {
    svg.append(sv('line', { x1: X(d), x2: X(d), y1: m.t, y2: h - m.b, class: 'gz-grid' }));
    const t = sv('text', { x: X(d), y: h - m.b + 14, class: 'gz-tick', 'text-anchor': 'middle' }); t.textContent = `${d}°`;
    svg.append(t);
  }
  const step = yMax > 8 ? 4 : yMax > 4 ? 2 : 1;
  for (let g = Math.ceil(yMin / step) * step; g <= yMax; g += step) {
    svg.append(sv('line', { x1: m.l, x2: w - m.r, y1: Y(g), y2: Y(g), class: g === 0 ? 'gz-zero' : 'gz-grid' }));
    const t = sv('text', { x: m.l - 4, y: Y(g) + 3, class: 'gz-tick', 'text-anchor': 'end' }); t.textContent = `${g}″`;
    svg.append(t);
  }
  // Up to the water coming in, solid; beyond it, faint.
  const dry = pts.filter((p) => !p.flooded), wet = pts.filter((p, i) => p.flooded || (i + 1 < pts.length && pts[i + 1].flooded && !p.flooded));
  const path = (list) => list.map((p, i) => `${i ? 'L' : 'M'}${X(p.deg).toFixed(1)},${Y(p.gz).toFixed(1)}`).join('');
  if (wet.length > 1) svg.append(sv('path', { d: path(wet), class: 'gz-line gz-past' }));
  if (dry.length > 1) svg.append(sv('path', { d: path(dry), class: 'gz-line' }));
  if (hv.downflood != null) {
    svg.append(sv('line', { x1: X(hv.downflood), x2: X(hv.downflood), y1: m.t, y2: h - m.b, class: 'gz-flood' }));
    const t = sv('text', { x: X(hv.downflood) + 4, y: m.t + 10, class: 'gz-label' }); t.textContent = `water in, ${deg(hv.downflood)}`;
    svg.append(t);
  }
  // Hover: a crosshair and a reading at the nearest computed angle.
  const cross = sv('line', { y1: m.t, y2: h - m.b, class: 'gz-cross', visibility: 'hidden' });
  const dot = sv('circle', { r: 4, class: 'gz-dot', visibility: 'hidden' });
  svg.append(cross, dot);
  const tip = el('div', { class: 'gz-tip', hidden: true });
  const hit = sv('rect', { x: m.l, y: 0, width: w - m.l - m.r, height: h, fill: 'transparent' });
  hit.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const d = ((e.clientX - r.left) / r.width) * w;
    const p = pts.reduce((b, q) => (Math.abs(X(q.deg) - d) < Math.abs(X(b.deg) - d) ? q : b));
    cross.setAttribute('x1', X(p.deg)); cross.setAttribute('x2', X(p.deg)); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', X(p.deg)); dot.setAttribute('cy', Y(p.gz)); dot.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.textContent = `${deg(p.deg)}: arm ${L(p.gz)}, righting ${Math.round((W * p.gz) / 12)} lb·ft${p.flooded ? ' (water coming in)' : ''}`;
    onPick?.(Math.max(0, Math.min(90, Math.round(((d - m.l) / (w - m.l - m.r)) * xMax))));
  });
  hit.addEventListener('mouseleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.hidden = true; });
  svg.append(hit);
  const table = el('table');
  table.append(el('tr', {}, ...['Heel', 'Righting arm', 'Righting moment'].map((t) => el('th', { text: t }))));
  for (const p of pts) {
    table.append(el('tr', {}, el('td', { text: `${deg(p.deg)}${p.flooded ? ' (water in)' : ''}` }),
      el('td', { text: L(p.gz) }), el('td', { text: `${Math.round((W * p.gz) / 12)} lb·ft` })));
  }
  return el('div', { class: 'gz' }, el('div', { class: 'gz-title', text: 'Righting arm against heel' }), svg, tip,
    el('details', {}, el('summary', { text: 'As a table' }), el('div', { class: 'tablewrap' }, table)));
}

// ─── panel plumbing ───────────────────────────────────────────────────────
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.dataset.tab !== b.dataset.tab; });
  if (b.dataset.tab === 'guide') renderGuide();
  if (b.dataset.tab === 'table') refreshTable();
  if (b.dataset.tab === 'sections') refreshSections();
  if (b.dataset.tab === 'float') renderFloat();
  if (b.dataset.tab === 'outfit') renderOutfit();
  if (b.dataset.tab === 'build') openBuild(); else closeBuild();
});

$('#in-name').addEventListener('input', (e) => { S.project.name = e.target.value; scheduleSave(); });
$('#in-threshold').addEventListener('input', (e) => {
  S.project.mask.threshold = Number(e.target.value);
  $('#out-threshold').value = e.target.value;
  rebuildMask(); scheduleSave();
});
$('#in-adaptive').addEventListener('change', (e) => {
  S.project.mask.adaptive = e.target.checked; rebuildMask(); scheduleSave();
});
$('#in-showmask').addEventListener('change', (e) => {
  S.showMask = e.target.checked;
  S.maskCanvas = S.showMask && S.mask ? maskToCanvas(S.mask) : null;
  draw();
});
$('#in-snap').addEventListener('change', (e) => { S.project.snap.enabled = e.target.checked; scheduleSave(); });
$('#in-snapradius').addEventListener('input', (e) => {
  S.project.snap.radius = Number(e.target.value);
  $('#out-snapradius').value = `${e.target.value} px`;
  scheduleSave();
});
$('#btn-fit').addEventListener('click', () => tryFit());

function updateReadout(imgPt) {
  const view = S.project.view(S.activeViewId);
  const cal = view?.calibration;
  const mode = S.project.output.unitMode;
  const lines = [];
  if (cal?.ready && imgPt) {
    const [x, y] = cal.toReal(imgPt);
    const sc = S.project.output.scale;
    lines.push(`stn ${formatLength(x * sc, mode).padStart(9)}   ${VIEW_TYPES[view.type].measure.split(' ')[0].toLowerCase()} ${formatLength(y * sc, mode).padStart(9)}`);
  } else if (imgPt) {
    lines.push(`px ${imgPt[0].toFixed(0)}, ${imgPt[1].toFixed(0)} — view not calibrated`);
  }
  if (S.measure?.from && (S.measure.to || S.cursor)) {
    const b = S.measure.to || S.viewport.toImage(S.cursor);
    const dpx = dist(S.measure.from, b);
    const real = cal?.ready ? ` = ${formatLength(dpx / cal.sx * S.project.output.scale, mode)}` : '';
    lines.push(`measure ${dpx.toFixed(1)} px${real}`);
  }
  lines.push(`zoom ${(S.viewport.scale * 100).toFixed(0)}%`);
  $('#readout').textContent = lines.join('\n');
}

let hintTimer = null;
/**
 * Ask before something that cannot be taken back, in the page itself. The
 * browser's own confirm() is blocked in some places the app runs (an embedded
 * pane answers it "no" without showing it), and then the button silently did
 * nothing. Resolves true for the action, false for Cancel or Escape.
 */
function ask(message, okLabel = 'OK') {
  return new Promise((resolve) => {
    const dlg = el('dialog', { class: 'ask' },
      el('p', { text: message }),
      el('div', { class: 'build-buttons' },
        el('button', { class: 'btn', text: 'Cancel', onclick: () => dlg.close('no') }),
        el('button', { class: 'btn primary', text: okLabel, onclick: () => dlg.close('yes') })));
    dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'yes'); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
    dlg.querySelector('.primary').focus();
  });
}

function flashHint(msg) {
  clearTimeout(hintTimer);
  $('#hint').textContent = msg;
  hintTimer = setTimeout(updateHint, 3200);
}

function updateHint() {
  clearTimeout(hintTimer);
  const h = $('#hint');
  if (S.pendingCalib) {
    if (S.pendingCalib.field === '__fit' && S.stationFit) {
      const f = S.stationFit;
      h.textContent = f.first
        ? `Now click the drawn line for station ${f.to.name} — the far end. Esc to cancel.`
        : `Click the drawn line for station ${f.from.name}, then station ${f.to.name}. `
          + `Zoom in first. Esc to cancel.`;
      return;
    }
    const field = { origin: 'the origin — where the axis meets station 0',
                    xRef: 'a point further along the axis',
                    __datum: 'the line that should read zero — the true baseline',
                    yRef: 'a point at a known height across the axis' }[S.pendingCalib.field];
    h.textContent = `Click ${field}. Esc to cancel.`;
    return;
  }
  if (!S.image) { h.textContent = ''; return; }
  const view = S.project.view(S.activeViewId);
  const cal = view.calibration;
  if (!cal.ready) {
    h.textContent = (cal.origin && cal.xRef && !Number.isFinite(cal.xRefDist))
      ? `Almost — on the Setup tab, type how far apart your two "${view.name}" points are.`
      : `Calibrate "${view.name}" on the Setup tab — that is what turns pixels into inches.`;
    return;
  }
  if (!S.project.stations.length) { h.textContent = 'Set the stations, either from the dimension chain or with the Station tool.'; return; }
  if (!S.project.curvesFor(view.id).length) { h.textContent = 'Add a curve on the Curves tab, then trace it.'; return; }
  if (S.tool === 'measure') { h.textContent = 'Click two points to measure between them — a good way to check the calibration against a printed dimension.'; return; }
  h.textContent = '';
}

function refreshAll() {
  $('#in-name').value = S.project.name;
  $('#in-threshold').value = S.project.mask.threshold;
  $('#out-threshold').value = S.project.mask.threshold;
  $('#in-adaptive').checked = S.project.mask.adaptive;
  $('#in-snap').checked = S.project.snap.enabled;
  $('#in-snapradius').value = S.project.snap.radius;
  $('#out-snapradius').value = `${S.project.snap.radius} px`;
  $('#in-chain').value = S.project.spacingChain;
  $('#in-unitmode').value = S.project.output.unitMode;
  $('#in-scale').value = String(S.project.output.scale);
  $('#in-extrap').value = formatLength(S.project.output.extrapolate, 'fie');
  $('#in-mirror').checked = !!S.project.output.mirrorSections;
  $('#in-plank').value = formatLength(S.project.output.plankThickness || 0, 'fie');
  $('#in-dxfunits').value = S.project.output.dxfUnits || 'in';
  $('#in-bottomstrakes').value = S.project.output.bottomStrakes || 1;
  $('#in-sidestrakes').value = S.project.output.sideStrakes || 1;
  $('#in-lap').value = formatLength(S.project.output.lap || 0, 'fie');
  $('#in-lapedge').value = S.project.output.lapEdge || 'upper';
  $('#in-stagger').checked = !!S.project.output.staggerJoins;
  $('#in-scarf').checked = !!S.project.output.scarfJoins;
  {
    const h = hydroSettings();
    $('#in-hy-crew').value = h.crew;
    $('#in-hy-hull').value = h.hull > 0 ? h.hull : '';
    $('#in-hy-prop').value = h.propulsion;
    $('#in-hy-water').value = h.water;
    $('#in-hy-ply').value = String(h.plyDensity);
    $('#in-hy-plyt').value = h.plyThickness > 0 ? formatLength(h.plyThickness, 'fie') : '';
  }
  $('#in-sheetlen').value = formatLength(S.project.output.sheetLength || 96, 'fie');
  $('#in-sheetwid').value = formatLength(S.project.output.sheetWidth || 48, 'fie');
  $('#in-rotations').value = String(S.project.output.rotations ?? 4);
  $('#in-backbone').value = formatLength(S.project.output.backboneThickness ?? 0.75, 'fie');
  $('#in-setupheight').value = Number.isFinite(S.project.output.setupHeight)
    ? formatLength(S.project.output.setupHeight, 'fie') : '';
  $('#in-loftgrid').value = formatLength(S.project.output.loftGrid || 6, 'fie');
  $('#in-paper').value = S.project.output.paper || 'letter';
  // Toggled, not just hidden: loading a project that carries no image, or
  // starting a new one, has to bring the drop target back.
  $('#dropzone').classList.toggle('hide', !!S.image);
  $('#image-info').textContent = S.image
    ? `${S.project.imageName || 'image'} — ${S.image.naturalWidth} x ${S.image.naturalHeight} px`
    : 'No image loaded.';

  // view picker
  const sel = $('#in-activeview');
  sel.textContent = '';
  for (const v of S.project.views) sel.append(el('option', { value: v.id, text: v.name }));
  sel.value = S.activeViewId;
  $('#curve-measure').textContent =
    `Curves here read as: ${VIEW_TYPES[S.project.view(S.activeViewId).type].measure}.`;

  // Suggestions for the active view, offered but never enforced.
  const list = $('#preset-names');
  const suggestions = CURVE_PRESETS[S.project.view(S.activeViewId).type];
  list.textContent = '';
  for (const n of suggestions) list.append(el('option', { value: n }));
  const preset = $('#in-preset');
  if (!preset.value || suggestions.every((n) => n !== preset.value)) {
    const taken = new Set(S.project.curvesFor(S.activeViewId).map((c) => curveKey(c.name)));
    preset.value = suggestions.find((n) => !taken.has(curveKey(n))) || suggestions[0];
  }

  if (!S.activeCurveId || !S.project.curves.find((c) => c.id === S.activeCurveId && c.viewId === S.activeViewId)) {
    S.activeCurveId = S.project.curvesFor(S.activeViewId)[0]?.id || null;
  }
  renderViewList(); renderCurveList(); renderCurveDetail(); syncStationText(); refreshTable();
  renderGuide(); updateHint(); draw();
}

// unit-mode dropdown
for (const m of UNIT_MODES) {
  $('#in-unitmode').append(el('option', { value: m.id, text: `${m.label}  (${m.hint})` }));
}
$('#in-unitmode').addEventListener('change', (e) => {
  S.project.output.unitMode = e.target.value;
  syncStationText(); refreshTable(); scheduleSave();
});

// Covers window resizing, the side panel changing width, and the first layout
// pass after the page opens - which is when a pending fit gets applied.
new ResizeObserver(() => {
  if (S.needsFit) tryFit();
  else draw();
}).observe(canvas);

// The side panel's width: dragged on the splitter, kept between visits,
// double-click for the default. The drawing gives up what the panel takes.
{
  const KEY = 'lofting.panelWidth', DEFAULT = 372, MIN = 300;
  const split = $('#splitter');
  const clamp = (w) => Math.round(Math.max(MIN, Math.min(window.innerWidth - 320, w)));
  const set = (w) => { document.documentElement.style.setProperty('--panel-w', `${clamp(w)}px`); };
  const saved = Number(localStorage.getItem(KEY));
  if (saved > 0) set(saved);
  let drag = null;
  split.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, w: $('.panel').getBoundingClientRect().width };
    split.setPointerCapture(e.pointerId);
    split.classList.add('dragging'); document.body.classList.add('resizing');
    e.preventDefault();
  });
  split.addEventListener('pointermove', (e) => { if (drag) set(drag.w + (drag.x - e.clientX)); });
  const end = () => {
    if (!drag) return;
    drag = null;
    split.classList.remove('dragging'); document.body.classList.remove('resizing');
    try { localStorage.setItem(KEY, String(Math.round($('.panel').getBoundingClientRect().width))); } catch { /* fine */ }
  };
  split.addEventListener('pointerup', end);
  split.addEventListener('pointercancel', end);
  split.addEventListener('dblclick', () => {
    document.documentElement.style.removeProperty('--panel-w');
    try { localStorage.removeItem(KEY); } catch { /* fine */ }
  });
  window.addEventListener('resize', () => { const w = Number(localStorage.getItem(KEY)); if (w > 0) set(w); });
}

// Deliberate scripting hook: lets the project be driven from the console or a
// test harness without going through the pointer events.
window.lofting = {
  get state() { return S; },
  refresh: refreshAll,
  draw,
  buildTable: () => buildTable(S.project),
  toCSV: () => toCSV(S.project, buildTable(S.project)),
  toJSON: () => toJSONExport(S.project, buildTable(S.project)),
};

// ─── boot ─────────────────────────────────────────────────────────────────
(async function boot() {
  setTool('pan');
  const saved = localStorage.getItem(AUTOSAVE_KEY);
  if (saved) {
    try { await adoptProject(JSON.parse(saved)); }
    catch { refreshAll(); }
  } else {
    refreshAll();
  }
  // Land on Setup when there is work in progress; the guide is for starting out.
  if (S.image) showTab('setup');
  draw();
})();


// ─── virtual build ────────────────────────────────────────────────────────
// three.js is 1.3 MB and only this tab needs it, so it is loaded the first time
// the tab opens rather than holding up the app.
const B = { viewer: null, model: null, findings: [], open: false,
            pinning: false, pending: null, editing: null, trial: null, lastFix: null };

async function openBuild(opts = {}) {
  B.open = true;
  const host = $('#build-view');
  host.hidden = false;
  const fmt = (v) => formatLength(v, S.project.output.unitMode);
  let model;
  try {
    model = buildModel(S.project, cadOptions());
  } catch (err) {
    console.error(err);
    showBuildEmpty(`Could not build the model: ${err.message}`);
    return;
  }
  B.model = model;
  B.findings = fitCheck(model, { fmt });
  B.trial = null;
  renderBuildFindings();
  showBuildPart(null);
  if (!model.parts.some((p) => p.kind === 'panel' || p.kind === 'mold')) {
    showBuildEmpty('Nothing to build yet — calibrate both views, set stations and trace the hull.');
    return;
  }
  host.querySelector('.empty')?.remove();
  if (!B.viewer) {
    const { createViewer } = await import('./viewer3d.js');
    B.viewer = createViewer(host, {
      onSelect: (part) => showBuildPart(part),
      onTime: showBuildTime,
    });
  }
  if (!B.open) return;                       // the tab was left while three.js loaded
  B.viewer.setModel(model, { keepView: !!opts.keepView });
  B.viewer.setPins(S.project.pins);
  $('#in-build-time').max = String(model.steps.length);
  applyBuildOptions();
  // Open on the finished hull, still on its moulds - the picture worth seeing
  // first. "Build it" runs the whole sequence from the bare strongback.
  B.viewer.setTime(Math.max(0, model.steps.length - 1));
  B.viewer.start();
}

function closeBuild() {
  B.open = false;
  if (B.pinning) setPinning(false);
  $('#build-view').hidden = true;
  B.viewer?.stop();
}

function showBuildEmpty(text) {
  const host = $('#build-view');
  host.querySelector('.empty')?.remove();
  host.append(el('div', { class: 'empty', text }));
}

function applyBuildOptions() {
  if (!B.viewer) return;
  B.viewer.setOption('moulds', $('#chk-build-moulds').checked);
  B.viewer.setOption('labels', $('#chk-build-labels').checked);
  B.viewer.setOption('joins', $('#chk-build-joins').checked);
  B.viewer.setOption('curves', $('#chk-build-curves').checked);
  B.viewer.setOption('oneSide', $('#chk-build-oneside').checked);
  B.viewer.setOption('heat', $('#sel-build-heat').value);
  B.viewer.setExplode(Number($('#in-explode').value));
  $('#build-heat-key').hidden = !$('#sel-build-heat').value;
  applyBuildWater();
}

/**
 * The water drawn round the finished boat: floated where its weight is, by
 * the same report as the Float tab (worked out once per model, on its parts).
 */
function applyBuildWater() {
  if (!B.viewer || !B.model) return;
  const which = $('#sel-build-water').value;
  const note = $('#build-water-note');
  if (!which) { B.viewer.setWater(null); note.textContent = ''; return; }
  if (!B.hydro || B.hydro.model !== B.model) {
    const h = hydroSettings();
    let r = null;
    try {
      r = hydroReport(S.project, settingsFrom(S.project), { crew: h.crew, hull: h.hull, propulsion: h.propulsion,
        water: h.water, plyDensity: h.plyDensity, plyThickness: h.plyThickness, model: B.model });
    } catch (err) { console.error(err); }
    B.hydro = { model: B.model, r };
  }
  const r = B.hydro.r;
  const L = (v) => formatLength(v, S.project.output.unitMode);
  const w = r?.ready ? r.waterlines?.[which] : null;
  B.viewer.setWater(w);
  if (!r?.ready) { note.textContent = 'The hull needs its lines traced before it can be floated.'; return; }
  const trim = (t) => (Math.abs(t.trim) < 0.25 ? 'level' : `${L(Math.abs(t.trim))} down by the ${t.trim > 0 ? 'bow' : 'stern'}`);
  if (which === 'swamped') {
    const sw = r.swamped;
    note.textContent = !sw ? '' : sw.sinks ? `Swamped with ${Math.round(r.crew)} lb aboard it sinks - see the Float tab.`
      : `Full of water with ${Math.round(r.crew)} lb aboard: ${trim(sw)}, the sheer ${sw.freeboard < 0
        ? `${L(-sw.freeboard)} under` : `${L(sw.freeboard)} clear`} at its lowest.`;
  } else {
    const t = which === 'light' ? r.trimLight : r.trimLoaded;
    note.textContent = !t || t.sinks ? 'It does not float at this weight.'
      : `${which === 'light' ? 'Hull only' : `With ${Math.round(r.crew)} lb aboard`}: draft ${L(t.draft)}, ${trim(t)}, `
        + `the sheer ${L(t.freeboard)} out of the water at its lowest. Shown once the hull is turned over.`;
  }
}

function showBuildTime(t, step) {
  const slider = $('#in-build-time');
  if (document.activeElement !== slider) slider.value = String(t);
  $('#build-step').textContent = step && t > 0
    ? `Step ${step.index + 1} of ${step.of}: ${step.title}`
    : 'The bare strongback — press Build it.';
  $('#btn-build-play').innerHTML = B.viewer?.playing ? '&#10073;&#10073; Pause' : '&#9654; Build it';
}

$('#in-build-time').addEventListener('input', (e) => {
  B.viewer?.pause();
  B.viewer?.setTime(Number(e.target.value));
});
$('#btn-build-play').addEventListener('click', () => {
  if (!B.viewer) return;
  if (B.viewer.playing) B.viewer.pause(); else B.viewer.play();
  showBuildTime(B.viewer.getTime(), B.viewer.currentStep());
});
$('#btn-build-prev').addEventListener('click', () => {
  if (!B.viewer) return;
  B.viewer.pause();
  B.viewer.setTime(Math.ceil(B.viewer.getTime() - 1e-6) - 1);
});
$('#btn-build-home').addEventListener('click', () => B.viewer?.home());
$('#btn-build-next').addEventListener('click', () => {
  if (!B.viewer) return;
  B.viewer.pause();
  B.viewer.setTime(Math.floor(B.viewer.getTime() + 1e-6) + 1);
});
for (const id of ['#chk-build-moulds', '#chk-build-labels', '#chk-build-joins', '#chk-build-curves',
                  '#chk-build-oneside', '#sel-build-heat', '#sel-build-water']) {
  $(id).addEventListener('change', applyBuildOptions);
}
$('#in-explode').addEventListener('input', (e) => B.viewer?.setExplode(Number(e.target.value)));

const LEVEL = { error: 'will not fit', warn: 'worth changing', note: 'good to know' };

function renderBuildFindings() {
  const host = $('#build-findings');
  host.textContent = '';
  const fmt = (v) => formatLength(v, S.project.output.unitMode);
  renderFixedBanner();

  // The builder's own notes first: what they saw outranks what was measured.
  (S.project.pins || []).forEach((p, i) => {
    const card = el('div', {
      class: `finding pin${p.done ? ' done' : ''}`,
      onclick: () => {
        B.viewer?.flyTo(p.at);
        const part = B.model?.parts.find((q) => q.id === p.part);
        if (part) { B.viewer?.select(part.id); showBuildPart(part); }
      },
    },
    el('div', {}, el('span', { class: 'lv', text: `your note ${i + 1}` }), el('b', { text: p.note })),
    el('div', { class: 'd', text: [pinWhere(S.project, p, B.model), p.created].filter(Boolean).join(' · ') }),
    el('div', { class: 'fixes' },
      el('button', { class: 'btn', text: 'Edit', onclick: (e) => { e.stopPropagation(); editPin(p); } }),
      el('button', { class: 'btn', text: p.done ? 'Reopen' : 'Done',
        title: 'Done notes stay on the boat, greyed, and leave the package',
        onclick: (e) => { e.stopPropagation(); p.done = !p.done; pinsChanged(); } }),
      el('button', { class: 'btn', text: 'Remove', onclick: (e) => {
        e.stopPropagation();
        S.project.pins = S.project.pins.filter((q) => q !== p);
        pinsChanged();
      } })));
    host.append(card);
  });

  // Not a finding - it is right for a plan drawn to the inside of the
  // planking - but the picture depends on it, so say what is drawn.
  if (B.model?.plankNominal) {
    host.append(el('div', { class: 'finding note' },
      el('div', {}, el('span', { class: 'lv', text: 'Note' }), el('b', { text: 'Plank thickness is 0' })),
      el('div', { class: 'd', text: `So the moulds are cut to the lines and the planks are drawn a nominal `
        + `${fmt(B.model.plankShown)} thick outside them. Right if the plan's `
        + `lines are to the inside of the planking; if they are to the outside, set the plank thickness in `
        + `Output and the moulds will be cut that much smaller.` })));
  }
  if (!B.findings.length) {
    host.append(el('div', { class: 'finding ok' },
      el('b', { text: 'Everything meets.' }),
      el('div', { class: 'd', text: 'Transom, stem, moulds, backbone and laps all agree with the '
        + 'planks to within a thirty-second.' })));
    return;
  }
  for (const f of B.findings) {
    const card = el('div', {
      class: `finding ${f.level}`,
      onclick: () => {
        B.viewer?.flyTo(f.at);
        const id = f.parts?.[0];
        if (id) {
          B.viewer?.select(id);
          showBuildPart(B.model.parts.find((p) => p.id === id));
        }
      },
    },
    el('div', {}, el('span', { class: 'lv', text: LEVEL[f.level] }), el('b', { text: f.title })),
    el('div', { class: 'd', text: f.text }));
    const fixes = fixesFor(f, S.project, { fmt, model: B.model });
    if (fixes.length) {
      const row = el('div', { class: 'fixes' });
      for (const fix of fixes) {
        if (fix.kind === 'program') {
          row.append(el('div', { class: 'why', text: `${fix.label}. ${fix.detail}` }));
          continue;
        }
        row.append(el('button', {
          class: 'btn', title: fix.detail,
          text: fix.kind === 'setting' ? `Try: ${fix.label}` : fix.label,
          onclick: (e) => {
            e.stopPropagation();
            if (fix.kind === 'setting') tryFix(f, fix); else showRetrace(fix);
          },
        }));
      }
      card.append(row);
    }
    if (B.trial && B.trial.key === findingKey(f)) card.append(trialView(B.trial));
    host.append(card);
  }
}

// ─── fixes ────────────────────────────────────────────────────────────────

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a change costs, in what a builder buys and makes. */
function costLine(r) {
  const bits = [];
  const d = (k) => r.after[k] - r.before[k];
  if (d('sheets')) bits.push(`${d('sheets') > 0 ? '+' : ''}${plural(d('sheets'), 'sheet')} of stock`);
  if (d('pieces')) bits.push(`${d('pieces') > 0 ? '+' : ''}${plural(d('pieces'), 'plank piece')}`);
  if (d('moulds')) bits.push(`${d('moulds') > 0 ? '+' : ''}${plural(d('moulds'), 'mould')}`);
  return bits.length ? bits.join(', ') : 'no more stock, pieces or moulds';
}

function tryFix(finding, fix) {
  const fmt = (v) => formatLength(v, S.project.output.unitMode);
  const r = trialFix(S.project, finding, fix, { fmt, before: { model: B.model, findings: B.findings } });
  if (r.ok) { applyFix(fix, r, finding); return; }
  B.trial = { key: findingKey(finding), fix, r, finding };
  renderBuildFindings();
}

function trialView({ fix, r, finding }) {
  const items = [];
  if (r.error) items.push(`The boat could not be built with it: ${r.error}`);
  for (const b of r.broke || []) items.push(`It breaks the planking: ${b}`);
  if (r.still) {
    items.push(r.still.size != null && finding.size != null && r.still.size < finding.size
      ? `Smaller, but still there: ${r.still.title}`
      : `Still there: ${r.still.title}`);
  }
  for (const a of r.added) items.push(`It would bring a new one: ${a.title}`);
  return el('div', { class: 'trial no', onclick: (e) => e.stopPropagation() },
    el('b', { text: `Tried "${fix.label}" — not applied.` }),
    el('ul', {}, items.map((t) => el('li', { text: t }))),
    el('div', { class: 'd', text: `Cost: ${costLine(r)}.` }),
    el('div', { class: 'fixes' },
      el('button', { class: 'btn', text: 'Apply anyway', onclick: () => applyFix(fix, r, finding) }),
      el('button', { class: 'btn', text: 'Never mind', onclick: () => { B.trial = null; renderBuildFindings(); } })));
}

/** The settings a fix can touch, so it can be taken back. */
function fixSnapshot() {
  return JSON.stringify({
    output: S.project.output, stations: S.project.stations, features: S.project.features || [],
    datums: S.project.views.map((v) => v.calibration.datum || 0),
  });
}

function applyFix(fix, r, finding) {
  const snap = fixSnapshot();
  fix.apply(S.project);
  B.trial = null;
  B.lastFix = {
    label: fix.label, snap, finding: finding.title,
    cleared: r.cleared, also: r.alsoCleared.map((g) => g.title), cost: costLine(r),
  };
  afterProjectChange();
}

function undoFix() {
  if (!B.lastFix) return;
  const s = JSON.parse(B.lastFix.snap);
  S.project.output = s.output;
  S.project.stations = s.stations;
  S.project.features = s.features || [];
  S.project.views.forEach((v, i) => { v.calibration.datum = s.datums[i] ?? 0; });
  flashHint(`Took back "${B.lastFix.label}".`);
  B.lastFix = null;
  afterProjectChange();
}

/** A fix touched the project: everything that reads it is worked out again. */
function afterProjectChange() {
  refreshAll(); refreshSections(); scheduleSave();
  if (B.open) openBuild({ keepView: true });
}

// Every fix that works, found at once: the builder sees the list and applies it.
$('#btn-build-autofix').addEventListener('click', () => {
  const btn = $('#btn-build-autofix');
  btn.disabled = true; btn.textContent = 'Trying each fix…';
  B.trial = null;
  setTimeout(() => {
    try {
      const fmt = (v) => formatLength(v, S.project.output.unitMode);
      B.plan = { ...planFixes(S.project, { fmt }), snap: fixSnapshot() };
    } catch (err) {
      B.plan = { steps: [], error: err.message };
    }
    btn.disabled = false; btn.textContent = 'Find the fixes that work';
    renderBuildFindings();
  }, 30);
});

function applyPlan() {
  const plan = B.plan;
  if (!plan?.steps.length) return;
  const snap = fixSnapshot();
  for (const st of plan.steps) st.fix.apply(S.project);
  const cleared = plan.steps.map((st) => st.finding.title);
  const also = [...new Set(plan.steps.flatMap((st) => st.r.alsoCleared.map((g) => g.title)))]
    .filter((t) => !cleared.includes(t));
  B.plan = null;
  B.lastFix = {
    label: plan.steps.length === 1 ? plan.steps[0].fix.label : `${plan.steps.length} fixes`,
    snap, finding: cleared.join('"; "'), cleared: true, also,
    cost: costLine({ before: plan.steps[0].r.before, after: plan.steps.at(-1).r.after }),
  };
  afterProjectChange();
}

function renderPlan(host) {
  const plan = B.plan;
  // Planned on the boat as it was: if it has changed since, the list is stale.
  if (plan.snap && plan.snap !== fixSnapshot()) { B.plan = null; return; }
  const left = plan.after?.findings.filter((f) => f.level !== 'note') || [];
  const close = el('button', { class: 'btn', text: plan.steps.length ? 'Never mind' : 'OK',
    onclick: () => { B.plan = null; renderBuildFindings(); } });
  if (plan.error || !plan.steps.length) {
    host.append(el('div', { class: 'fixed-banner plan' },
      el('div', { class: 'grow' },
        el('b', { text: plan.error ? `Could not try the fixes: ${plan.error}` : 'No one-click fix clears anything here.' }),
        el('div', { class: 'd', text: 'What is left needs a hand: a line re-traced, or a plane on the part. '
          + 'Each card says which.' })),
      close));
    return;
  }
  host.append(el('div', { class: 'fixed-banner plan' },
    el('div', { class: 'grow' },
      el('b', { text: `${plural(plan.steps.length, 'fix', 'fixes')} that work, tried in order on a copy:` }),
      el('ol', {}, plan.steps.map((st) => el('li', {},
        el('b', { text: st.fix.label }),
        el('span', { text: ` — clears "${st.finding.title}". ${costLine(st.r)}.` })))),
      el('div', { class: 'd', text: left.length
        ? `Still to do by hand after them: ${left.map((f) => f.title).join('; ')}.`
        : 'Nothing worth changing is left after them.' })),
    el('div', { class: 'build-buttons' },
      el('button', { class: 'btn primary', text: plan.steps.length > 1 ? 'Apply them all' : 'Apply it', onclick: applyPlan }),
      close)));
}

function renderFixedBanner() {
  const host = $('#build-fixed');
  host.textContent = '';
  if (B.plan) renderPlan(host);
  const f = B.lastFix;
  if (!f) return;
  host.append(el('div', { class: 'fixed-banner' },
    el('div', { class: 'grow' },
      el('b', { text: `Applied: ${f.label}.` }),
      el('div', { class: 'd', text: (f.cleared ? `Cleared "${f.finding}".` : `"${f.finding}" is still there.`)
        + (f.also.length ? ` Also cleared: ${f.also.join('; ')}.` : '')
        + ` Cost: ${f.cost}.` })),
    el('button', { class: 'btn', text: 'Undo', onclick: undoFix })));
}

/** A re-trace is the builder's: open the line, at the place, and let them look. */
function showRetrace(fix) {
  const view = S.project.views.find((v) => v.type === fix.view);
  if (!view) return;
  const curve = S.project.curvesFor(view.id).find((c) => fix.curve.test(c.name));
  S.activeViewId = view.id;
  if (curve) S.activeCurveId = curve.id;
  showTab('curves');
  refreshAll();
  const px = view.calibration.toPx(fix.at);
  if (Number.isFinite(px[0])) {
    const r = S.canvas.getBoundingClientRect();
    S.viewport.scale = Math.max(S.viewport.scale, 1.5);
    S.viewport.tx = r.width / 2 - px[0] * S.viewport.scale;
    S.viewport.ty = r.height / 2 - px[1] * S.viewport.scale;
    S.retraceAt = px;
  }
  flashHint(`${fix.label.replace(/^Show /, 'Showing ')}: ${fix.detail}`);
  draw();
}

// ─── pins ─────────────────────────────────────────────────────────────────

function pinsChanged() {
  scheduleSave();
  B.viewer?.setPins(S.project.pins);
  renderBuildFindings();
}

function setPinning(on) {
  B.pinning = on;
  $('#btn-build-pin').classList.toggle('on', on);
  $('#btn-build-pin').textContent = on ? 'Cancel' : 'Pin a note';
  $('#build-pin-hint').textContent = on ? 'Click the boat where it is.' : 'Seen something yourself? Pin it where it is.';
  B.viewer?.setPickMode(on ? (hit) => {
    setPinning(false);
    B.pending = { ...hit };
    B.editing = null;
    openPinForm(hit, '');
  } : null);
}

function openPinForm(where, text) {
  $('#build-pin-form').hidden = false;
  $('#build-pin-where').textContent = `Pinned ${pinWhere(S.project, where, B.model) || 'on the boat'}.`;
  $('#in-pin-note').value = text;
  $('#in-pin-note').focus();
  // Show the spot while the note is written.
  if (B.pending) B.viewer?.setPins([...S.project.pins, B.pending]);
}

function closePinForm() {
  $('#build-pin-form').hidden = true;
  B.pending = null;
  B.editing = null;
  B.viewer?.setPins(S.project.pins);
}

function editPin(p) {
  B.pending = null;
  B.editing = p;
  openPinForm(p, p.note);
}

$('#btn-build-pin').addEventListener('click', () => {
  if (!B.viewer) return;
  closePinForm();
  setPinning(!B.pinning);
});
$('#btn-pin-cancel').addEventListener('click', closePinForm);
$('#btn-pin-save').addEventListener('click', () => {
  const note = $('#in-pin-note').value.trim();
  if (!note) { closePinForm(); return; }
  if (B.editing) {
    B.editing.note = note;
  } else if (B.pending) {
    S.project.pins.push({
      id: `pin${Date.now().toString(36)}`, at: B.pending.at, part: B.pending.part,
      partName: B.pending.partName, note, created: new Date().toISOString().slice(0, 10),
    });
  }
  closePinForm();
  pinsChanged();
});

/** The clicked part, flat, as it comes off the sheet. */
function showBuildPart(part) {
  const cv = $('#build-part');
  const info = $('#build-part-info');
  const title = $('#build-part-title');
  const r = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.max(1, Math.round((r.width || 300) * dpr));
  cv.height = Math.max(1, Math.round((r.height || 170) * dpr));
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = cv.width / dpr, H = cv.height / dpr;
  g.clearRect(0, 0, W, H);
  if (!part) {
    title.textContent = 'Click a part';
    info.textContent = 'Its flat shape, as it comes off the sheet, shows here.';
    return;
  }
  title.textContent = part.name + (part.side ? ` (${part.side === 'port' ? 'port' : 'starboard'})` : '');
  const about = B.findings.filter((f) => f.parts?.includes(part.id)).map((f) => f.title);
  info.textContent = [...(part.notes || []), ...about.map((t) => `⚑ ${t}`)].join(' · ');
  if (!part.flat) return;

  let outline = part.flat;
  const lines = [];
  if (part.kind === 'panel') {
    const m = part.rungs;
    outline = [...part.flat.slice(0, m), ...part.flat.slice(m).reverse()];
    for (let i = 0; i < m; i++) {
      if (part.stations[i] != null) lines.push({ a: part.flat[i], b: part.flat[m + i], label: stationLabel(part.stations[i]) });
    }
  }
  const us = outline.map((q) => q.u), vs = outline.map((q) => q.v);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const k = Math.min((W - 24) / Math.max(1e-6, u1 - u0), (H - 30) / Math.max(1e-6, v1 - v0));
  const X = (u) => 12 + (u - u0) * k + ((W - 24) - (u1 - u0) * k) / 2;
  const Y = (v) => H - 18 - (v - v0) * k - ((H - 30) - (v1 - v0) * k) / 2;
  g.fillStyle = 'rgba(0,194,255,.12)';
  g.strokeStyle = '#00c2ff';
  g.lineWidth = 1.5;
  g.beginPath();
  outline.forEach((q, i) => (i ? g.lineTo(X(q.u), Y(q.v)) : g.moveTo(X(q.u), Y(q.v))));
  g.closePath(); g.fill(); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,.45)';
  g.fillStyle = '#dfe6f0';
  g.font = '10px -apple-system, sans-serif';
  g.lineWidth = 1;
  let clearOf = -Infinity;
  for (const l of lines) {
    g.beginPath(); g.moveTo(X(l.a.u), Y(l.a.v)); g.lineTo(X(l.b.u), Y(l.b.v)); g.stroke();
    // Where stations crowd together at an end, a label that would sit on top
    // of the last one says nothing - the line is still drawn.
    const x = X(l.a.u) + 2;
    if (x < clearOf) continue;
    g.fillText(l.label, x, Y(l.a.v) + 12);
    clearOf = x + g.measureText(l.label).width + 4;
  }
  g.fillStyle = '#8794a8';
  g.fillText(`${formatLength(u1 - u0, S.project.output.unitMode)} × ${formatLength(v1 - v0, S.project.output.unitMode)}`, 12, 12);
}
