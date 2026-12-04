// A checklist of what this project still needs.
//
// Written against what the code actually requires rather than what a manual
// would say, because the requirements are not obvious and some of them fail
// quietly: a keel curve is what closes a section at the centreline and lets
// planking tell bottom from side, and curve names are what pair the two views,
// so a renamed curve simply stops contributing.

import { waterlineHeight, curvePlane, centrelineDrift } from './sections.js';
import { buildTable } from './offsets.js';
import { checkProject } from './fitcheck.js';
import { pinNotes } from './fixes.js';
import { settingsFrom } from './buildmodel.js';
import { formatLength } from './units.js';

const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');

const WANTED = {
  profile: [
    { id: 'sheer', label: 'Sheer', test: /sheer/i, need: 'required',
      hint: 'The top edge of the hull, in the lines drawing.' },
    { id: 'chine', label: 'Chine', test: /chine|knuckle/i, need: 'required',
      hint: 'Skip only if the hull is round-bilged — without it, planking cannot tell bottom from side.' },
    { id: 'keel', label: 'Keel / rabbet', test: /keel|rabbet/i, need: 'required',
      hint: 'Closes each section on the centreline. Without it a section starts at the chine and has no bottom.' },
    { id: 'spray', label: 'Spray rail', test: /spray|rail/i, need: 'optional',
      hint: 'Only if your plan draws one and you want it in the table.' },
    { id: 'transom', label: 'Transom', test: /transom/i, need: 'optional',
      hint: 'One line, here in the profile — the rest is worked out from the hull. '
          + 'No transom line means no transom, which is what a double-ender looks like.' },
  ],
  halfbreadth: [
    { id: 'sheer', label: 'Sheer', test: /sheer/i, need: 'required',
      hint: 'Must be named exactly as in the profile view — the name is what pairs them.' },
    { id: 'chine', label: 'Chine', test: /chine|knuckle/i, need: 'required',
      hint: 'Must be named exactly as in the profile view.' },
    { id: 'transom', label: 'Transom', test: /transom/i, need: 'optional',
      hint: 'Not needed — the width comes from the sheer, chine and waterlines where they '
          + 'meet the transom line. Trace it only to override what is worked out.' },
  ],
};

const status = (done, need) => (done ? 'done' : need === 'required' ? 'todo' : 'optional');

/**
 * @returns {{steps: Array, doneCount: number, total: number, nextId: string|null}}
 *   each step: {id, n, title, state: 'done'|'todo'|'partial'|'warn', detail, tab, items}
 */
export function buildGuide(project, opts = {}) {
  const { hasImage = false } = opts;
  const profile = project.views.find((v) => v.type === 'profile');
  const plan = project.views.find((v) => v.type === 'halfbreadth');
  const steps = [];

  steps.push({
    id: 'image', title: 'Open the plan image', tab: 'setup',
    state: hasImage ? 'done' : 'todo',
    detail: hasImage ? project.imageName || 'loaded'
      : 'Drag a scan or photo of the lines plan onto the window.',
  });

  for (const [view, name] of [[profile, 'profile'], [plan, 'half-breadth']]) {
    const cal = view.calibration;
    const pointsSet = !!(cal.origin && cal.xRef);
    steps.push({
      id: `cal-${view.type}`, title: `Calibrate the ${name} view`, tab: 'setup',
      state: cal.ready ? 'done' : pointsSet ? 'partial' : 'todo',
      detail: cal.ready
        ? `${cal.sx.toFixed(2)} px/in, sheet ${cal.rotationDeg.toFixed(2)}° off level`
        : pointsSet ? 'Both points are placed — type how far apart they are.'
        : `Click the ${view.axisLabel.toLowerCase()} at two points and give the distance between them.`,
    });
  }

  const nStations = project.stations.length;
  steps.push({
    id: 'stations', title: 'Set the stations', tab: 'stations',
    state: nStations >= 2 ? 'done' : 'todo',
    detail: nStations >= 2
      ? `${nStations} stations. They should land on the drawn station lines — check before tracing.`
      : "Type the plan's dimension chain, e.g. 2-0-0, 1-8-0 x6, 1-7-0, 0-9-0.",
  });

  // --- the curves, per view -------------------------------------------------
  for (const [view, name] of [[profile, 'profile'], [plan, 'half-breadth']]) {
    const curves = project.curvesFor(view.id);
    const items = WANTED[view.type].map((w) => {
      const found = curves.find((c) => w.test.test(c.name));
      return {
        label: w.label, need: w.need, hint: w.hint,
        state: status(found && found.points.length >= 2, w.need),
        detail: found ? `${found.points.length} points` : '',
      };
    });

    if (view.type === 'halfbreadth') {
      const wls = curves.filter((c) => curvePlane(c) != null);
      items.push({
        label: 'Waterlines', need: 'recommended',
        state: wls.length ? 'done' : 'optional',
        detail: wls.length ? `${wls.length}: ${wls.map((c) => c.name).join(', ')}` : '',
        hint: 'Each one adds a point to every section at its own height — this is what gives '
            + 'the sections real shape. Name them like the plan does: "W.L. 18".',
      });
    }

    const missing = items.filter((i) => i.need === 'required' && i.state !== 'done').length;
    steps.push({
      id: `curves-${view.type}`, title: `Trace the ${name} curves`, tab: 'curves',
      viewId: view.id,
      state: missing === 0 ? 'done' : items.some((i) => i.state === 'done') ? 'partial' : 'todo',
      detail: missing === 0 ? 'All the required curves are traced.'
        : `${missing} still needed.`,
      items,
    });
  }

  // --- things that fail quietly --------------------------------------------
  const issues = [];
  // Only the half-breadth side is checked: a curve there needs a height from a
  // matching profile curve or from its own waterline name. A profile curve with
  // no partner - the keel, a stem, a transom - is perfectly normal.
  const profileKeys = new Set(project.curvesFor(profile.id).map((c) => key(c.name)));
  for (const c of project.curvesFor(plan.id)) {
    if (curvePlane(c) != null) continue;
    if (!profileKeys.has(key(c.name))) {
      issues.push(`"${c.name}" has no curve of that name in the profile view, so nothing gives `
        + `it a height and it adds no point to the sections.`);
    }
  }
  if (nStations >= 2 && profile.calibration.ready && plan.calibration.ready) {
    const table = buildTable(project);
    for (const w of table.warnings.slice(0, 4)) issues.push(w);
  }
  const bothCal = profile.calibration.ready && plan.calibration.ready;
  if (bothCal) {
    const drift = Math.abs(profile.calibration.sx - plan.calibration.sx) / plan.calibration.sx * 100;
    if (drift > 1) {
      issues.push(`The two views disagree on scale by ${drift.toFixed(1)}% — they came off one `
        + `sheet, so one of the distances is wrong.`);
    }
  }
  // Calibrating on the wrong horizontal line is the error that hides best: the
  // sections stay smooth, the panels develop, and only an absolute gives it
  // away. The hull closing on its own centreline is one such absolute.
  const drift = centrelineDrift(project);
  if (drift) {
    issues.push(`The bow does not come to a point: every curve in ${plan.name} stops about `
      + `${drift.drift.toFixed(1)}" short of the centreline instead of running into it. That is `
      + `the centreline being off by that much — set a datum offset on ${plan.name}, or `
      + `re-click its axis on the true centreline.`);
  }

  // A transom traced in the plan ALONE is the one combination that gives
  // nothing: it is the profile line that says where the transom is at all.
  const transomIn = (view) => project.curvesFor(view.id).some((c) => /transom/i.test(c.name)
    && c.points.length >= 2);
  if (!transomIn(profile) && transomIn(plan)) {
    issues.push(`The transom is traced in ${plan.name} but not ${profile.name}. It is the profile `
      + `line that places the transom and gives its rake — the width is then worked out from the `
      + `hull. Trace it in ${profile.name} and the plan one becomes optional.`);
  }

  steps.push({
    id: 'check', title: 'Check it over', tab: 'table',
    state: issues.length ? 'warn' : 'done',
    detail: issues.length ? '' : 'Nothing obviously wrong.',
    items: issues.map((t) => ({ label: t, state: 'warn', need: 'note' })),
  });

  // The virtual build, as a checklist item: pieces made by different code,
  // measured where they meet. Only the boat as it will be cut is checked, so
  // it runs on the saved build settings, the same ones the export uses.
  const fit = opts.fit === false ? { findings: [], ready: false }
    : checkProject(project, opts.buildSettings || settingsFrom(project),
      { fmt: (v) => formatLength(v, project.output.unitMode) });
  const errs = fit.findings.filter((f) => f.level === 'error');
  const warns = fit.findings.filter((f) => f.level === 'warn');
  const pins = pinNotes(project);
  steps.push({
    id: 'build', title: 'Build it on screen', tab: 'build',
    state: !fit.ready ? 'optional' : errs.length || pins.length ? 'warn' : 'done',
    detail: !fit.ready
      ? 'Once the hull is traced, the Build tab puts every cut part together in 3D and measures '
        + 'where they fail to meet.'
      : fit.findings.length
        ? `${errs.length ? `${errs.length} will not fit as cut` : 'Everything fits'}`
          + `${warns.length ? `, ${warns.length} worth changing` : ''}. Open the Build tab to see each one on the boat.`
        : 'Every piece meets: transom, stem, moulds, backbone and laps agree with the planks.',
    items: [...pins.map((n) => ({
      label: `Your note ${n.n}: ${n.note}`, detail: n.where, state: 'warn', need: 'note',
    })), ...fit.findings.map((f) => ({
      label: f.title, detail: f.text,
      state: f.level === 'note' ? 'optional' : 'warn',
      need: f.level === 'note' ? 'optional' : 'note',
    }))],
  });

  steps.push({
    id: 'waste', title: 'Pick a scale', tab: 'waste',
    state: 'optional',
    detail: 'Optional, and worth a minute. Scaling a hull does not scale its waste — the '
      + 'stock stays 4x8 — so sheet count against scale is a sawtooth. There are usually '
      + 'scales that give a BIGGER boat for less plywood than the one you have.',
  });

  steps.push({
    id: 'export', title: 'Take it away', tab: 'sections',
    state: 'done',
    detail: 'Two exports, and they are the same package in two formats: the PDF to read, and '
      + 'the .zip of DXF and CSV for CAD and CAM. Offsets, strongback setup, body plan, '
      + 'backbone, assembly, full-size lofting sheets, the nest, and every part on its own.',
  });

  steps.forEach((s, i) => { s.n = i + 1; });
  const doneCount = steps.filter((s) => s.state === 'done').length;
  const next = steps.find((s) => s.state === 'todo' || s.state === 'partial');
  return { steps, doneCount, total: steps.length, nextId: next ? next.id : null };
}
