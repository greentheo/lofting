// Fixes for what the virtual build finds, and the builder's own notes.
//
// A finding says what does not meet. Some of those are a SETTING away from
// meeting - the half-breadth datum, the lap, whether joins may cost a piece
// to stagger, a station in a twisting bay, a mould left out. Those get a fix:
// a change to a copy of the project, built and checked again, kept only if
// the finding goes and nothing new turns up. The rest are in the tracing, and
// a re-trace is the builder's to do - so the fix names the line and the place
// instead of guessing at a new one.
//
// Pure: no DOM. The app shows the buttons; the tests run the same trials.

import { Project } from './model.js';
import { buildModel, settingsFrom } from './buildmodel.js';
import { fitCheck } from './fitcheck.js';
import { centrelineDrift } from './sections.js';
import { formatLength } from './units.js';

const fmtIn = (v) => `${(Math.round(v * 1000) / 1000).toFixed(3)}"`;

/**
 * Which finding this is, independent of its size. Titles carry measurements
 * ("twists 0.193"), so a fix that shrinks one leaves the same finding; the
 * numbers are taken out before comparing.
 */
export function findingKey(f) {
  if (f.key) return f.key;
  return `${f.check}:${String(f.title).replace(/\d[\d\-/.,+]*["″′']?|[½¼¾⅛⅜⅝⅞]/g, '#')}`;
}

/** A copy to try things on. The image is left behind: no check reads it. */
export function trialCopy(project) {
  const json = JSON.parse(JSON.stringify({ ...project.toJSON(), imageDataUrl: null }));
  return new Project(json);
}

/** Everything the Build tab shows for a project, from its own saved settings. */
export function checkAll(project, opts = {}) {
  const settings = { ...settingsFrom(project), ...(opts.settings || {}) };
  const model = buildModel(project, settings);
  return { model, findings: fitCheck(model, { fmt: opts.fmt || fmtIn }) };
}

const quarter16 = (v) => Math.floor(v * 16) / 16;

/**
 * What can be done about one finding.
 *
 * @returns {Array<{kind: 'setting', id, label, detail, apply: (Project) => void}
 *               | {kind: 'retrace', id, label, detail, view, curve, at: [x, offset]}
 *               | {kind: 'program', id, label, detail}>}
 *   retrace.at is in drawing inches on that view: [station distance, height or half-breadth]
 */
export function fixesFor(finding, project, opts = {}) {
  const fmt = opts.fmt || fmtIn;
  const o = project.output;
  const scale = o.scale || 1;
  const out = [];
  const f = finding;

  if (f.check === 'ends' && /off the centreline at the stem/.test(f.title)) {
    // Measured from where every plan line stops, when there are enough of
    // them; otherwise from where the planks stop, which is the same error.
    const drift = centrelineDrift(project);
    const shift = drift
      ? drift.ends.reduce((a, e) => a + e.y, 0) / drift.ends.length
      : (Math.sign(f.at?.y || 1) * f.size) / scale;
    const plan = project.views.find((v) => v.type === 'halfbreadth');
    if (plan && Number.isFinite(shift) && Math.abs(shift) > 1e-6) {
      out.push({
        kind: 'setting', id: 'datum',
        label: `Move the half-breadth datum ${fmt(Math.abs(shift))}`,
        detail: `Every line in ${plan.name} stops about ${fmt(Math.abs(shift))} short of the centreline at `
          + `the stem, so the line clicked as the centreline is that far off the real one.`,
        apply: (p) => {
          const cal = p.views.find((v) => v.type === 'halfbreadth').calibration;
          cal.datum = (cal.datum || 0) + shift;
        },
      });
    }
  }

  if (f.check === 'ends' && f.data?.moulds?.length) {
    const ids = f.data.moulds;
    const names = ids.map((id) => id.replace(/^mold-/, '').toUpperCase());
    out.push({
      kind: 'setting', id: 'mould-off',
      label: `Leave ${ids.length > 1 ? 'those moulds' : `mould ${names[0]}`} out`,
      detail: `Not cut and not stood up; the ${f.data.end} is the end mould there. The planks were `
        + `already developed from the ${f.data.end} itself.`,
      apply: (p) => { p.output.partsOff = [...new Set([...(p.output.partsOff || []), ...ids])]; },
    });
  }

  if (f.check === 'laps' && f.level === 'error' && f.data?.girth > 0) {
    const lap = quarter16(f.data.girth * 0.75);
    if (lap > 0) {
      out.push({
        kind: 'setting', id: 'lap',
        label: `Narrow the lap to ${fmt(lap)}`,
        detail: `The narrowest plank there is ${fmt(f.data.girth)} wide on the hull; a lap of three `
          + `quarters of that leaves it some face.`,
        apply: (p) => { p.output.lap = lap; },
      });
    }
  }

  // An outfit strip bent tighter than it likes: laminate it from more, thinner strips.
  if (f.check === 'bend' && f.data?.feature && f.data.key && Number.isFinite(f.data.value)) {
    out.push({
      kind: 'setting', id: 'laminate',
      label: `Laminate it from ${f.data.value} strips`,
      detail: 'Thinner strips take a tighter bend. Same finished size, more glue lines.',
      apply: (p) => {
        const e = (p.features || []).find((q) => q.type === f.data.feature);
        if (e) e.params = { ...(e.params || {}), [f.data.key]: f.data.value };
      },
    });
  }

  if (f.check === 'butts' && !o.staggerJoins) {
    out.push({
      kind: 'setting', id: 'stagger',
      label: 'Stagger the joins, even if it costs a piece',
      detail: 'Joins in neighbouring planks are moved apart by a station or more. Where that needs an '
        + 'extra piece of plywood, it takes one - the trial says how many sheets that costs. '
        + 'It is the "Stagger plank joins" box under Planking, so you can switch it back off there.',
      apply: (p) => { p.output.staggerJoins = true; },
    });
  }
  if (f.check === 'butts' && !o.scarfJoins) {
    const t = o.plankThickness > 0 ? o.plankThickness : 0.25;
    out.push({
      kind: 'setting', id: 'scarf',
      label: 'Scarf the joins (8:1) instead of butt blocks',
      detail: `Each join becomes a glued scarf ${fmt(8 * t * scale)} long, centred on its station: each piece `
        + 'is cut half that longer, and the pieces are glued into one plank before it is hung. A scarf is as '
        + 'strong as the plank, so joins that line up stop mattering. It is the "Scarf plank joins" box under '
        + 'Planking.',
      apply: (p) => { p.output.scarfJoins = true; },
    });
  }

  if (f.check === 'twist' && f.data) {
    const at = stationBetween(project, f.data.from, f.data.to, opts.model);
    if (at) {
      out.push({
        kind: 'setting', id: 'station',
        label: `Add a station ${at.name} halfway between ${f.data.from} and ${f.data.to}`,
        detail: `One more mould, at ${fmt(at.x * scale)} along the boat. It holds the plank where it `
          + `twists, and halves the bay the plank has to develop across.`,
        apply: (p) => { p.setStations([...p.stations, { name: at.name, x: at.x }]); },
      });
    }
  }

  if (f.check === 'girth' && f.data) {
    const key = f.data.region === 'side' ? 'sideStrakes' : 'bottomStrakes';
    const now = o[key] || 1;
    out.push({
      kind: 'setting', id: 'strakes',
      label: `${now + 1} strakes in the ${f.data.region === 'side' ? 'side' : 'bottom'} instead of ${now}`,
      detail: 'Narrower planks are nearly flat across, so the section stops bulging past them.',
      apply: (p) => { p.output[key] = now + 1; },
    });
  }

  // In the tracing: name the line and the place.
  if (f.check === 'stem' && f.at) {
    out.push({
      kind: 'retrace', id: 'stem', view: 'profile', curve: /^stem|stempost/i,
      at: [f.at.x / scale, f.at.z / scale],
      label: 'Show the stem line there',
      detail: 'The planks follow the traced stem and the stem timber is cut to it, so where they part '
        + 'is where the stem line and the line the plank lands on disagree. Check both against the plan.',
    });
  }
  if (f.check === 'transom' && /overhang|past the top/.test(f.title) && f.at) {
    const plan = /overhang/.test(f.title);
    out.push({
      kind: 'retrace', id: 'transom', view: plan ? 'halfbreadth' : 'profile', curve: /transom/i,
      at: plan ? [f.at.x / scale, Math.abs(f.at.y) / scale] : [f.at.x / scale, f.at.z / scale],
      label: `Show the transom in the ${plan ? 'half-breadth' : 'profile'}`,
      detail: plan
        ? 'The transom is narrower than the planks that land on it: its width in the plan is the line to check.'
        : 'The sheer runs above the top of the transom line: check where the transom line ends.',
    });
  }
  if (f.check === 'timber' || f.check === 'setup') {
    out.push({
      kind: 'program', id: 'program',
      label: 'This one is the program\'s, not your plan\'s',
      detail: 'Two of its own calculations disagree about one piece. Nothing in the tracing will change '
        + 'it - worth reporting, with the project file.',
    });
  }
  return out;
}

/** Where a new station halfway between two named ones would go, in drawing inches. */
function stationBetween(project, from, to, model) {
  const scale = project.output.scale || 1;
  const xOf = (name) => {
    const st = project.stations.find((s) => String(s.name) === String(name));
    if (st) return st.x;
    // The transom or stem: at its FOOT, the innermost point. A mould any
    // further out stands past the end at the keel - the planking cannot be
    // divided through it, and the trial found exactly that.
    const end = model?.sources?.ends;
    const e = /TRANSOM|STERNPOST/i.test(name) ? end?.aft : /STEM/i.test(name) ? end?.forward : null;
    if (!e) return null;
    const xs = e.points.map((q) => q.x / scale);
    return e === end.aft ? Math.max(...xs) : Math.min(...xs);
  };
  const a = xOf(from), b = xOf(to);
  // Room for a mould: an inch, at least, either side.
  if (a == null || b == null || Math.abs(b - a) < 2) return null;
  const x = (a + b) / 2;
  const first = a < b ? from : to;
  const base = /^\d+$/.test(String(first)) ? `${first}½` : `${first}+`;
  let name = base, k = 2;
  const taken = new Set(project.stations.map((s) => String(s.name)));
  while (taken.has(name)) name = `${base}${k++}`;
  return { name, x };
}

/**
 * Try a fix on a copy of the project and check the boat again.
 *
 * @returns {{ok, cleared, still, added, alsoCleared, before, after, project}}
 *   ok          the finding is gone and nothing that matters came in its place
 *   still       the same finding, if it is still there (perhaps smaller)
 *   added       new findings that are not just notes
 *   before/after  {sheets, moulds, pieces} - what the change costs
 */
export function trialFix(project, finding, fix, opts = {}) {
  const was = opts.before || checkAll(project, opts);
  const copy = trialCopy(project);
  fix.apply(copy);
  let now;
  try {
    now = checkAll(copy, opts);
  } catch (err) {
    return { ok: false, error: err.message, cleared: false, still: null, added: [], alsoCleared: [] };
  }
  const key = findingKey(finding);
  // The same finding, perhaps moved: a twist that was "between 8 and 9" and
  // is now "between 8½ and 9" on the same plank is still that twist.
  const same = (g) => findingKey(g) === key
    || (g.check === finding.check && finding.data?.strake && g.data?.strake === finding.data.strake);
  const beforeKeys = new Set(was.findings.map(findingKey));
  const afterKeys = new Set(now.findings.map(findingKey));
  const still = now.findings.find(same) || null;
  const added = now.findings.filter((g) => !same(g) && !beforeKeys.has(findingKey(g)) && g.level !== 'note');
  const alsoCleared = was.findings.filter((g) => findingKey(g) !== key && !afterKeys.has(findingKey(g)));
  const cost = (m) => ({
    sheets: m.sources.planking?.sheets?.length ?? 0,
    moulds: m.parts.filter((p) => p.kind === 'mold').length,
    pieces: m.sources.planking?.panels?.length ?? 0,
  });
  const before = cost(was.model), after = cost(now.model);
  // A boat with no planks has no findings either. That is not a fix.
  const broke = [];
  if (before.pieces > 0 && after.pieces === 0) broke.push('the planks could no longer be developed');
  const oldW = new Set(was.model.sources.planking?.warnings || []);
  for (const w of now.model.sources.planking?.warnings || []) {
    if (!oldW.has(w) && /could not|cannot|not be divided|needs at least/i.test(w)) broke.push(w);
  }
  return {
    ok: !still && !added.length && !broke.length,
    cleared: !still, still, added, alsoCleared, broke,
    before, after,
    project: copy,
  };
}

// ─── every fix that works, found for the builder ──────────────────────────

/**
 * Work down the findings, trying every setting fix on a copy, and keep each
 * that clears its finding without bringing a new one - the cheapest, where a
 * finding has more than one that works. Each is tried on the boat with the
 * ones before it already made, so they add up. Nothing touches the project:
 * the result says what to apply, in order, and what each costs.
 *
 * @returns {{steps: Array<{finding, fix, r}>, before, after, project}}
 */
export function planFixes(project, opts = {}) {
  const first = checkAll(project, opts);
  let cur = trialCopy(project), was = first;
  const steps = [], tried = new Set();
  const price = (r) => [r.after.sheets - r.before.sheets, r.after.pieces - r.before.pieces, r.after.moulds - r.before.moulds];
  const cheaper = (a, b) => { const x = price(a), y = price(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
  for (let round = 0; round < (opts.maxSteps ?? 12); round++) {
    let took = null;
    for (const f of was.findings) {
      const key = findingKey(f);
      if (f.level === 'note' || tried.has(key)) continue;
      tried.add(key);
      let best = null;
      for (const fix of fixesFor(f, cur, { ...opts, model: was.model })) {
        if (fix.kind !== 'setting') continue;
        const r = trialFix(cur, f, fix, { ...opts, before: was });
        if (r.ok && (!best || cheaper(r, best.r))) best = { finding: f, fix, r };
      }
      if (best) { took = best; break; }
    }
    if (!took) break;
    steps.push(took);
    cur = took.r.project;
    was = checkAll(cur, opts);
  }
  return { steps, before: first, after: was, project: cur };
}

// ─── the builder's own notes ──────────────────────────────────────────────

/** Where a pin is, in a builder's words: the nearest station, and the part. */
export function pinWhere(project, pin, model = null) {
  const scale = project.output.scale || 1;
  const bits = [];
  if (project.stations.length && pin.at) {
    const near = project.stations.reduce((a, s) =>
      (Math.abs(s.x * scale - pin.at.x) < Math.abs(a.x * scale - pin.at.x) ? s : a));
    const d = pin.at.x - near.x * scale;
    bits.push(Math.abs(d) < 0.5 ? `at station ${near.name}`
      : `${formatLength(Math.abs(d), project.output.unitMode)} ${d > 0 ? 'forward' : 'aft'} of station ${near.name}`);
    if (Math.abs(pin.at.y) > 0.25) bits.push(pin.at.y > 0 ? 'port' : 'starboard');
  }
  const part = model?.parts.find((p) => p.id === pin.part);
  if (part) bits.push(`on ${part.name}${part.side ? ` (${part.side === 'port' ? 'port' : 'starboard'})` : ''}`);
  else if (pin.partName) bits.push(`on ${pin.partName}`);
  return bits.join(', ');
}

/**
 * The pins as lines for the package and the Guide. They are the builder's own
 * words, so they go out as written - with where, so they still mean something
 * on paper.
 */
export function pinNotes(project, model = null) {
  return (project.pins || []).filter((p) => p.note && !p.done).map((p, i) => {
    const where = pinWhere(project, p, model);
    return { n: i + 1, note: p.note, where, text: where ? `${p.note} (${where})` : p.note };
  });
}
