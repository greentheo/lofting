// The two packages, built from one manifest.
//
// There are exactly two things to export: a PDF you can read, and a folder of
// files a machine can read. They are meant to be the SAME package in two
// formats, and the only way to keep them that way is to stop writing them
// separately. So every block of content below states both sides at once, and
// both builders walk this one list.
//
// Where a block genuinely cannot cross - a 3-D model has no paper equivalent,
// a photo of your own plan has no vector equivalent - it says so, and that
// reason is printed in BOTH packages. A difference you can read about is a
// decision; a difference you find later is a bug.

import { prepareSections, collectParts, partInstances, partDxf, sheetDxf, partsCsv,
         plankingCsv, sectionsCsv, sections3dDxf, sectionDxf, nestedDxf, nestedEntities,
         centrelineDxf, centrelineEntities } from './cadexport.js';
import { buildLoftSheets, loftSheetDxf } from './loftsheet.js';
import { assemblyOutlines, explodedLayout } from './assembly.js';
import { nestPartsShape } from './nesting.js';
import { buildTable, cellText, toCSV } from './offsets.js';
import { strongbackTable, stemPostText } from './setup.js';
import { stockList, feet } from './stock.js';
import { checkProject } from './fitcheck.js';
import { pinNotes } from './fixes.js';
import { centrelineDrift } from './sections.js';
import { unplaceable } from './labels.js';
import { dxfDocument, polyline, text as dxfText, zipStore } from './dxf.js';
import { formatLength } from './units.js';
import { layoutParts, partsPageBox, layoutStockSheets, layoutLoftSheets, layoutTable,
         layoutDrawing, pdfDocument, niceRatio, PAPER } from './pdf.js';

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
const csv = (rows) => rows
  .map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(','))
  .join('\n');

// ─── the package ───────────────────────────────────────────────────────────

/**
 * Everything both packages need, worked out once.
 *
 * Computing it here rather than inside each block is what stops the two
 * packages drifting: there is one nest, one set of sections, one setup table,
 * and the PDF and the zip are two renderings of it.
 */
export function buildPackage(project, opts = {}) {
  const settings = {
    scale: project.output.scale || 1, plankThickness: 0, mirror: false, units: 'in',
    unitMode: project.output.unitMode, bottomStrakes: 1, sideStrakes: 1,
    sheetLength: 96, sheetWidth: 48, gridSpacing: project.output.loftGrid || 6,
    paper: 'letter', ...opts,
  };

  const { parts: allParts, planking, sections, transom, setup: partSetup, outfit } =
    collectParts(project, settings);
  const selected = settings.selectedIds
    ? allParts.filter((p) => settings.selectedIds.has(p.id))
    : allParts;

  // The lofting sheet is drawn to the HULL lines, not to a mould: you fair the
  // boat first and take plank thickness off afterwards. So it gets its own
  // sections, and does not inherit the mould offset the parts were cut with.
  const hull = prepareSections(project, { ...settings, plankThickness: 0, mirror: false }).sections;
  const loft = buildLoftSheets(project, hull, { ...settings, plankThickness: 0, mirror: 'auto' });
  const nest = nestPartsShape(partInstances(selected), settings);

  const warnings = [...(loft.warnings || []), ...(planking?.warnings || []),
                    ...(partSetup?.warnings || [])];

  // A part too big for the stock is dropped by the nester, and a dropped part
  // looks exactly like a part that was never made. Name it, with its size, or
  // the first anyone knows is that a panel is not in the PDF.
  if (nest.oversize.length) {
    const each = [...new Map(nest.oversize.map((q) => [q.name, q])).values()];
    warnings.push(`NOT ON ANY SHEET — ${each.length} part(s) are bigger than the `
      + `${formatLength(settings.sheetWidth, project.output.unitMode)} x `
      + `${formatLength(settings.sheetLength, project.output.unitMode)} stock: `
      + each.map((q) => `${q.name} (${q.length.toFixed(1)}" x ${q.width.toFixed(1)}")`).join(', ')
      + `. Raise the strake count so each panel is narrower, use bigger stock, `
      + `or split the part at a station.`);
  }

  // The hull must close on the centreline where it has a stem. If it does not,
  // every half-breadth is out by the same amount and nothing else will say so.
  const drift = centrelineDrift(project);
  if (drift) {
    warnings.push(`THE BOW DOES NOT COME TO A POINT. Every curve in the half-breadth plan `
      + `stops about ${formatLength(drift.drift, project.output.unitMode)} off the centreline `
      + `instead of running into it (${drift.ends.map((e) => `${e.name} ${e.y.toFixed(2)}"`).join(', ')}). `
      + `A hull closes at a stem, so this is the centreline being off by that much, not a blunt `
      + `bow — which also makes the beam wrong by twice it. Set a datum offset of `
      + `${formatLength(drift.drift, project.output.unitMode)} on the half-breadth view.`);
  }

  // What the virtual build found where pieces made by different code meet -
  // a transom proud of the planks, moulds on the wrong legs, laps to gain. It
  // belongs in the package because the package is what goes to the bench.
  const fit = checkProject(project, settings, {
    fmt: (v) => formatLength(v, project.output.unitMode), forPackage: true });
  // What will not fit goes to the top of the list; the rest after the others.
  const fitFirst = [];
  for (const f of fit.findings) {
    const tag = f.level === 'error' ? 'WILL NOT FIT' : f.level === 'warn' ? 'FIT CHECK' : 'BUILD NOTE';
    (f.level === 'error' ? fitFirst : warnings).push(`${tag} — ${f.title}. ${f.text}`);
  }
  // The builder's own notes from the Build tab come first of all: they are
  // what the person who will cut this already knows needs looking at.
  const pins = pinNotes(project).map((n) => `YOUR NOTE ${n.n} — ${n.text}`);
  warnings.unshift(...pins, ...fitFirst);

  // A label that would not fit on its part was left off rather than written
  // into the offcut. That is the right call, and it still has to be said.
  const nameless = [];
  for (const part of selected) {
    const gone = unplaceable(part, 1);
    if (gone.length) nameless.push(`${part.name} (${gone.join(', ')})`);
  }
  if (nameless.length) {
    warnings.push(`Too small to mark — these parts have no room for every label, so it was `
      + `left off rather than written outside the cut line: ${nameless.join('; ')}. `
      + `Mark them by hand against the drawing.`);
  }

  // Panels and moulds only span the stations that produced a section. When the
  // hull runs past the last of those - as it does at a stem, where the chine
  // and keel have already met the centreline - the panels stop short, and that
  // is invisible on the drawing unless it is said.
  const named = new Set(sections.map((q) => String(q.station)));
  const short = project.stations.filter((q) => !named.has(String(q.name)));
  if (sections.length && short.length) {
    // The panels run right out to the transom and the stem, because those are
    // derived. The MOULDS cannot: there is no mould at a transom, and a station
    // with no section has nothing to cut.
    const ends = new Set((planking?.stations || []).map(String));
    const closed = [...ends].filter((q) => !/^\d+$/.test(q));
    warnings.push(`Stations ${short.map((q) => q.name).join(', ')} produced no section, so the `
      + `moulds run from ${sections[0].station} to ${sections[sections.length - 1].station}`
      + (closed.length
        ? `. The panels do reach the ends — they close on the ${closed.join(' and ').toLowerCase()}, `
          + `which are worked out from the hull rather than from a station.`
        : ` and the panels stop there too. That is normal where the hull closes on the centreline `
          + `at a stem or transom, but if you expected a section, trace the chine and keel out to `
          + `that station.`));
  }

  // Half a package is worse than none: it looks like a successful export and
  // is missing the shapes. Nothing traced means nothing to hand over.
  const empty = !sections.length && !selected.length && !loft.sheets.length;

  return {
    project, settings, parts: selected, allParts, planking, sections, hull, transom,
    setup: partSetup, outfit, table: buildTable(project), loft, nest, warnings, empty,
    unitLabel: (v) => formatLength(v, project.output.unitMode),
  };
}

// ─── blocks ────────────────────────────────────────────────────────────────
// Each one names what it is, and how it appears on paper and on disk.

export const BLOCKS = [
  {
    key: 'offsets',
    title: 'Table of offsets',
    blurb: 'Heights above the baseline and half-breadths from the centreline, station by station.',
    pdf: offsetPages,
    files: (pkg) => (pkg.table.stations.length && pkg.table.groups.length
      ? [{ name: 'tables/offsets.csv', text: toCSV(pkg.project, pkg.table) }] : []),
  },
  {
    key: 'setup',
    title: 'Strongback setup',
    blurb: 'Built upside down: how high each mould stands and how long its leg is.',
    pdf: setupPages,
    files: setupFiles,
  },
  {
    key: 'lumber',
    title: 'Lumber stock list',
    blurb: 'The lumber for the outfit - gunwales, risers, thwarts - in big-box board sizes, and what to cut from it.',
    supplied: 'the Outfit tab (switch on gunwales, knees or thwarts)',
    pdf: stockPages,
    files: stockFiles,
  },
  {
    key: 'sections',
    title: 'Derived sections',
    blurb: 'Every point the moulds were cut from, so you can check one against the plan.',
    pdf: sectionTablePages,
    files: (pkg) => [{
      name: 'tables/sections.csv',
      text: sectionsCsv(pkg.sections, pkg.settings.unitMode, pkg.settings.scale),
    }],
  },
  {
    key: 'bodyplan',
    title: 'Body plan',
    blurb: 'Every station drawn flat, side by side, with its centreline and baseline.',
    pdf: (pkg) => (pkg.sections.length
      ? layoutDrawing(nestedEntities(pkg.sections), {
          paper: pkg.settings.paper, title: pkg.project.name,
          subtitle: 'body plan', unitLabel: pkg.unitLabel }).pages
      : []),
    files: (pkg) => (pkg.sections.length
      ? [{ name: 'drawings/nested-molds.dxf', text: nestedDxf(pkg.sections, pkg.settings.units) },
         ...pkg.sections.map((s) => ({
           name: `drawings/stations/station-${slug(s.station)}.dxf`,
           text: sectionDxf(s, pkg.settings.units),
         }))]
      : []),
  },
  {
    key: 'centreline',
    title: 'Backbone profile',
    blurb: 'Keel, chine and sheer seen from the side — the fore-and-aft curve, including the rocker.',
    pdf: (pkg) => {
      const ents = centrelineEntities(pkg.project, pkg.settings.scale);
      return ents.length ? layoutDrawing(ents, {
        paper: pkg.settings.paper, title: pkg.project.name,
        subtitle: 'backbone profile', unitLabel: pkg.unitLabel }).pages : [];
    },
    files: (pkg) => (centrelineEntities(pkg.project, pkg.settings.scale).length
      ? [{ name: 'drawings/centreline-profile.dxf',
           text: centrelineDxf(pkg.project, pkg.settings.scale, pkg.settings.units) }]
      : []),
  },
  {
    key: 'assembly',
    title: 'Assembly diagram',
    blurb: 'Which panel covers which part of the hull, in both views.',
    pdf: (pkg) => {
      const ents = assemblyEntities(pkg);
      return ents.length ? layoutDrawing(ents, {
        paper: pkg.settings.paper, title: pkg.project.name,
        subtitle: 'assembly', unitLabel: pkg.unitLabel }).pages : [];
    },
    files: (pkg) => {
      const ents = assemblyEntities(pkg);
      return ents.length
        ? [{ name: 'drawings/assembly.dxf', text: dxfDocument(ents, { units: pkg.settings.units }) }]
        : [];
    },
  },
  {
    key: 'bevels',
    title: 'Lap bevels',
    blurb: 'The angle to plane on each land, station by station — the number a lines plan '
      + 'never states and a builder otherwise takes off a half-built boat.',
    pdf: bevelPages,
    files: bevelFiles,
  },
  {
    key: 'exploded',
    title: 'How the pieces go together',
    blurb: 'Every cut piece drawn in its assembly relationship — strakes stacked keel upward, '
      + 'each one\'s pieces end to end, and every seam named on both sides of itself.',
    pdf: (pkg) => {
      const ents = explodedLayout(pkg.parts);
      return ents.length ? layoutDrawing(ents, {
        paper: pkg.settings.paper, title: pkg.project.name,
        subtitle: 'how the pieces go together', unitLabel: pkg.unitLabel }).pages : [];
    },
    files: (pkg) => {
      const ents = explodedLayout(pkg.parts);
      return ents.length
        ? [{ name: 'drawings/exploded-layout.dxf',
             text: dxfDocument(ents, { units: pkg.settings.units }) }]
        : [];
    },
  },
  {
    key: 'loft',
    title: 'Full-size lofting sheets',
    blurb: 'The 1:1 drawing to etch or print — every line to mark, nothing to cut. '
      + 'Long curves are split at stations and stacked, each above its own stated datum.',
    pdf: (pkg) => (pkg.loft.sheets.length
      ? layoutLoftSheets(pkg.loft.sheets,
          (sheet) => sheet.bands.flatMap(({ band, ox, oy }) => band.draw(ox, oy)),
          { paper: pkg.settings.paper, sheetLength: pkg.loft.options.sheetLength,
            sheetWidth: pkg.loft.options.sheetWidth,
            title: pkg.project.name, unitLabel: pkg.unitLabel }).pages
      : []),
    files: (pkg) => pkg.loft.sheets.map((sheet, i) => {
      const { entities, layers } = loftSheetDxf(sheet, i, pkg.loft.sheets.length, pkg.loft.options);
      return { name: `loft/loft-sheet-${i + 1}.dxf`,
               text: dxfDocument(entities, { units: pkg.settings.units, layers }) };
    }),
  },
  {
    key: 'stock',
    title: 'Stock sheets',
    blurb: 'The nest: every part laid onto sheets of the stock you are actually buying.',
    pdf: (pkg) => (pkg.nest.sheets.length
      ? layoutStockSheets(pkg.nest.sheets, {
          paper: pkg.settings.paper, sheetLength: pkg.settings.sheetLength,
          sheetWidth: pkg.settings.sheetWidth, title: pkg.project.name,
          stockLabel: `${pkg.unitLabel(pkg.settings.sheetWidth)} x ${pkg.unitLabel(pkg.settings.sheetLength)}`,
          unitLabel: pkg.unitLabel }).pages
      : []),
    files: (pkg) => pkg.nest.sheets.map((sheet, i) => ({
      name: `stock/sheet-${i + 1}.dxf`,
      text: sheetDxf(sheet, i, pkg.settings.units, pkg.settings),
    })),
  },
  {
    key: 'parts',
    title: 'Parts, one at a time',
    blurb: 'Each shape on its own, with its cut list — what you import into CAD one piece at a time.',
    pdf: partPages,
    files: partFiles,
  },
  {
    key: 'model3d',
    title: '3-D hull sections',
    only: 'zip',
    because: 'a 3-D model is not a drawing — it has no paper equivalent. '
      + 'The same sections are on paper as the body plan.',
    blurb: 'Every section as a 3-D polyline at its true station, for lofting a surface in CAD.',
    files: (pkg) => (pkg.sections.length
      ? [{ name: 'drawings/hull-sections-3d.dxf',
           text: sections3dDxf(pkg.sections, pkg.settings.units) }]
      : []),
  },
  {
    key: 'plan-overlay',
    title: 'Panels shaded on your own plan',
    only: 'zip',
    because: 'it is a picture of YOUR plan with the panels shaded onto it, so it only exists '
      + 'as an image. The same information is on paper as the assembly diagram.',
    blurb: 'Your scanned plan with each panel region shaded and labelled.',
    // The one block the package cannot build for itself: rendering it needs a
    // canvas and the plan image, which exist in the app and nowhere else. So it
    // is handed in, and says plainly when it was not.
    supplied: 'the app (it needs the plan image on screen)',
    files: (pkg) => (pkg.settings.planOverlay
      ? [{ name: 'drawings/plan-overlay.png', bytes: pkg.settings.planOverlay }] : []),
  },
];

// ─── the two builders ──────────────────────────────────────────────────────

/** Run every block once, and report what each side of the package got. */
export function packageManifest(pkg) {
  return BLOCKS.map((b) => {
    const pages = b.only === 'zip' ? [] : (b.pdf ? b.pdf(pkg) : []);
    const files = b.only === 'pdf' ? [] : (b.files ? b.files(pkg) : []);
    return { ...b, pages, files };
  });
}

/** The PDF: the whole package, in the order you use it. */
export function buildBookPdf(project, opts = {}) {
  const pkg = buildPackage(project, opts);
  const manifest = packageManifest(pkg);
  const body = manifest.flatMap((b) => b.pages);
  if (pkg.empty || !body.length) {
    return { blob: null, pages: 0, manifest, pkg,
             warnings: pkg.warnings.length ? pkg.warnings : ['Nothing to export yet — trace curves in both views first.'] };
  }

  const contents = contentsPages(pkg, manifest);
  const pages = [...contents, ...body];
  return {
    blob: pdfDocument(pages, { title: project.name }),
    pages: pages.length, manifest, pkg, contents,
    sheets: pkg.nest.sheets.length, tooBig: pkg.nest.oversize, warnings: pkg.warnings,
  };
}

/** The files: the whole package, as a folder a machine can read. */
export function buildFullBundle(project, opts = {}) {
  const pkg = buildPackage(project, opts);
  const manifest = packageManifest(pkg);
  const body = manifest.flatMap((b) => b.files);
  if (pkg.empty || !body.length) {
    return { blob: null, names: [], manifest, pkg,
             warnings: pkg.warnings.length ? pkg.warnings : ['Nothing to export yet — trace curves in both views first.'] };
  }

  const files = [{ name: 'README.txt', text: readme(pkg, manifest) }, ...body];
  return {
    blob: zipStore(files), files, names: files.map((f) => f.name), manifest, pkg,
    count: pkg.sections.length, sheets: pkg.nest.sheets.length, warnings: pkg.warnings,
  };
}

// ─── block contents ────────────────────────────────────────────────────────

function offsetPages(pkg) {
  const { project, settings, table, unitLabel } = pkg;
  const pages = [];
  for (const g of table.groups) {
    const head = ['Stn', 'Position', ...g.curves.map((r) => r.curve.name)];
    const rows = table.stations.map((st, i) => [
      String(st.name), unitLabel(st.x * settings.scale),
      ...g.curves.map((r) => cellText(r.cells[i], settings.scale, project.output.unitMode) || '—'),
    ]);
    pages.push(...layoutTable({
      title: `${project.name} — ${g.view.measureLabel}`,
      subtitle: `Table of offsets${settings.scale !== 1 ? `, scaled x${settings.scale}` : ''}. `
        + `~ marks a value carried past the end of a trace.`,
      head, rows, paper: settings.paper,
    }).pages);
  }
  return pages;
}

function setupRows(pkg) {
  return strongbackTable(pkg.project,
    { scale: pkg.settings.scale, setupHeight: pkg.settings.setupHeight,
      plankThickness: pkg.settings.plankThickness,
      backboneThickness: pkg.settings.backboneThickness ?? 0.75 });
}

function setupPages(pkg) {
  const setup = setupRows(pkg);
  if (!setup.rows.length) return [];
  const u = pkg.unitLabel;
  return layoutTable({
    title: `${pkg.project.name} — strongback setup`,
    subtitle: `Built upside down. The baseline sits ${u(setup.setupHeight)} above the `
      + `strongback${setup.chosen ? ' (chosen to clear the deepest mould)' : ''}. `
      + `Inverted, the SHEER is a mould's lowest edge — cut its legs to the length below.`,
    head: ['Stn', 'Position', 'Sheer', 'Keel', 'Mould depth', 'Leg to strongback'],
    rows: setup.rows.map((r) => [String(r.station), u(r.x), u(r.sheerZ), u(r.keelZ),
                                 u(r.depth), u(r.legLength)]),
    note: [setup.warnings.join('  ') || 'Set every mould so its baseline mark is at the height '
      + 'above, and the hull comes out fair.', stemPostText(setup.post, u)].filter(Boolean).join('  '),
    paper: pkg.settings.paper,
  }).pages;
}

function stockRows(pkg) {
  const stock = pkg.outfit?.stock || [];
  return stock.length ? stockList(stock) : null;
}

/** Lumber sizes as a builder reads them: fractions of an inch. */
function frac(v) {
  const s16 = Math.round(v * 16), whole = Math.floor(s16 / 16);
  let n = s16 % 16, d = 16;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  return `${whole || !n ? whole : ''}${whole && n ? ' ' : ''}${n ? `${n}/${d}` : ''}"`;
}

function stockPages(pkg) {
  const sl = stockRows(pkg);
  if (!sl) return [];
  const u = pkg.unitLabel;
  const buy = layoutTable({
    title: `${pkg.project.name} — stock list`,
    subtitle: 'Lumber for the outfit, in big-box board sizes. Plywood parts are on the cut sheets.',
    head: ['Buy', 'Board', 'Actual', 'Length', 'For'],
    rows: sl.buy.map((b) => [String(b.count), b.board.name, `${frac(b.board.t)} x ${frac(b.board.w)}`,
                             feet(b.length), [...new Set(b.for)].join(', ')]),
    note: sl.notes.join('  '),
    paper: pkg.settings.paper,
  }).pages;
  const cut = layoutTable({
    title: `${pkg.project.name} — what to cut`,
    subtitle: 'Finished sizes. Lengths include an inch to square the ends.',
    head: ['Piece', 'Qty', 'Finished', 'Length', 'From', 'Notes'],
    rows: sl.lines.map((l) => [l.name, String(l.qty), `${frac(l.t)} x ${frac(l.w)}`, u(l.length),
      `${l.board.name} ${feet(l.stock)}`,
      [l.note, l.cut ? `bottom face ${u(l.cut.aft)} aft, ${u(l.cut.fore)} fwd; ends bevelled ${l.cut.bevelDeg.toFixed(0)} deg` : '',
       l.segments > 1 ? `${l.segments} boards, scarfed 8:1` : ''].filter(Boolean).join('; ')]),
    note: '',
    paper: pkg.settings.paper,
  }).pages;
  return [...buy, ...cut];
}

function stockFiles(pkg) {
  const sl = stockRows(pkg);
  if (!sl) return [];
  return [{
    name: 'tables/stock-list.csv',
    text: csv([
      ['buy', 'board', 'actual_thickness', 'actual_width', 'length_ft'],
      ...sl.buy.map((b) => [b.count, b.board.name, b.board.t, b.board.w, Math.round(b.length / 12)]),
      [],
      ['piece', 'qty', 'thickness', 'width', 'length', 'board', 'per_section', 'scarf_segments', 'note'],
      ...sl.lines.map((l) => [l.name, l.qty, l.t.toFixed(4), l.w.toFixed(4), l.length.toFixed(3),
                              l.board.name, l.perSection, l.segments, l.note || '']),
    ]),
  }];
}

function setupFiles(pkg) {
  const setup = setupRows(pkg);
  if (!setup.rows.length) return [];
  const u = pkg.unitLabel;
  return [{
    name: 'tables/strongback-setup.csv',
    text: csv([
      ['setup_height', setup.setupHeight.toFixed(4), u(setup.setupHeight)],
      [],
      ['station', 'position', 'sheer', 'keel', 'mould_depth', 'leg_to_strongback'],
      ...setup.rows.map((r) => [r.station, u(r.x), u(r.sheerZ), u(r.keelZ),
                                u(r.depth), u(r.legLength)]),
      ...(setup.post ? [[],
        ['stem_post', 'aft_face_position', 'aft_edge_length', 'forward_edge_length', 'top_cut_off_square_deg'],
        ['', u(setup.post.xa), u(setup.post.aft), u(setup.post.fore), setup.post.bevelDeg.toFixed(1)]] : []),
    ]),
  }];
}

function sectionTablePages(pkg) {
  if (!pkg.sections.length) return [];
  const u = pkg.unitLabel;
  const rows = pkg.sections.flatMap((s) => s.points.map((p, i) => [
    String(s.station), i === 0 ? u(s.x) : '', u(p.y), u(p.z), p.label || '',
  ]));
  return layoutTable({
    title: `${pkg.project.name} — derived sections`,
    subtitle: 'Every point each mould was cut from, out from the centreline and up from the '
      + 'baseline. Check one station against the plan before cutting the rest.',
    head: ['Stn', 'Position', 'Half-breadth', 'Height', 'From'],
    rows, paper: pkg.settings.paper,
  }).pages;
}

/**
 * The bevel table.
 *
 * Where two planks meet, the upper one is bevelled so its inner face lies flat
 * on the outer face of the one below, and the angle is how far the hull turns
 * at that landing. On a multi-chine hull that turn is drawn on the plan as the
 * corner in the section - so having traced the lands, the bevels are already
 * known, and there is nothing to take off the boat.
 */
function bevelRows(pkg) {
  const bevels = pkg.planking?.bevels || [];
  if (!bevels.length) return null;
  const stations = [...new Set(bevels.flatMap((b) => b.at.map((q) => String(q.station))))];
  const head = ['Land', ...stations, 'Range'];
  const rows = bevels.map((b) => {
    const at = new Map(b.at.map((q) => [String(q.station), q.deg]));
    return [b.land, ...stations.map((st) => (at.has(st) ? `${at.get(st).toFixed(1)}` : '—')),
            `${b.min.toFixed(1)}–${b.max.toFixed(1)}`];
  });
  return { head, rows, stations };
}

function bevelPages(pkg) {
  const t = bevelRows(pkg);
  if (!t) return [];
  return layoutTable({
    title: `${pkg.project.name} — lap bevels`,
    subtitle: 'Degrees the hull turns at each land, measured in the station plane — which is '
      + 'the angle you read with a bevel gauge held flat against the mould. Plane the UPPER '
      + "plank's landing edge to this, and its inner face lies flat on the one below.",
    head: t.head,
    rows: t.rows,
    note: 'Near the stem a land sweeps up steeply and runs at an angle to the station plane, so '
      + 'the true angle there is a little smaller than the figure — generous, which is the way '
      + 'to err when planing a land. Check the first one against the boat before cutting the rest.',
    paper: pkg.settings.paper,
  }).pages;
}

function bevelFiles(pkg) {
  const t = bevelRows(pkg);
  return t ? [{ name: 'tables/lap-bevels.csv', text: csv([t.head, ...t.rows]) }] : [];
}

/**
 * The assembly regions as plain geometry: the profile as drawn, and the plan
 * hung below it so the two views line up station for station, which is how a
 * lofting sheet reads and how the pieces make sense together.
 */
function assemblyEntities(pkg) {
  const regions = assemblyOutlines(pkg.project, pkg.planking, pkg.settings.scale);
  if (!regions.length) return [];

  const profile = regions.filter((r) => r.view === 'profile');
  const plan = regions.filter((r) => r.view === 'halfbreadth');
  const allY = profile.flatMap((r) => r.points.map((p) => p.y));
  const span = Math.max(...regions.flatMap((r) => r.points.map((p) => p.x)))
             - Math.min(...regions.flatMap((r) => r.points.map((p) => p.x)));
  const datum = (allY.length ? Math.min(...allY) : 0) - span * 0.06;

  const ents = [];
  const add = (r, map) => {
    const pts = r.points.map(map);
    ents.push(polyline(pts, 'CURVE', { closed: true }));
    // The polygon runs along the upper edge and back along the lower, so a
    // point and its opposite number bracket the region - and the midpoint
    // between them lands INSIDE it, rather than on a line the text then
    // straddles.
    const q = Math.floor(pts.length / 4);
    const far = pts[pts.length - 1 - q] || pts[pts.length - 1];
    ents.push(dxfText(r.label, { x: (pts[q].x + far.x) / 2, y: (pts[q].y + far.y) / 2 },
                      Math.max(1, span * 0.012), 'LABELS'));
  };
  for (const r of profile) add(r, (p) => ({ x: p.x, y: p.y }));
  for (const r of plan) add(r, (p) => ({ x: p.x, y: datum - p.y }));
  if (plan.length) {
    const xs = plan.flatMap((r) => r.points.map((p) => p.x));
    ents.push(polyline([{ x: Math.min(...xs), y: datum }, { x: Math.max(...xs), y: datum }],
                       'STATION'));
    ents.push(dxfText('CENTRELINE (plan view, hung below the profile)',
                      { x: Math.min(...xs), y: datum + span * 0.008 }, Math.max(1, span * 0.012), 'LABELS'));
  }
  return ents;
}

/**
 * Every part on its own, at one scale for the whole set.
 *
 * The scale is derived from the biggest part rather than chosen, because a
 * fixed scale silently drops whatever does not fit - and a part missing from
 * the package is exactly the failure this file exists to prevent.
 */
function partPages(pkg) {
  if (!pkg.parts.length) return [];
  // Turn the paper to suit the parts. A developed panel is three times longer
  // than it is wide, so on portrait paper it either shrinks to nothing or does
  // not fit at all.
  const landscape = pkg.parts.some((p) => p.length > p.width * 1.6);
  const opts = { paper: pkg.settings.paper, landscape };
  const box = partsPageBox(opts);
  // Derived from the box the layout will ACTUALLY use, not from the paper: get
  // this wrong and layoutParts quietly drops whatever overruns, which is how
  // the panels went missing from the parts pages.
  const need = Math.max(...pkg.parts.map((p) => Math.max(p.length / box.usableW,
                                                         p.width / box.usableH)));
  const scale = niceRatio(Math.max(1, need));
  const laid = layoutParts(pkg.parts, {
    ...opts, scale, title: `${pkg.project.name} — parts`, unitLabel: pkg.unitLabel,
  });
  if (laid.tooBig.length) {
    // Should be unreachable now the scale is derived from the real box; if it
    // ever fires, the part is missing and the reader has to be told.
    pkg.warnings.push(`NOT ON A PARTS PAGE — ${laid.tooBig.map((p) => p.name).join(', ')} `
      + `will not fit ${box.pageW.toFixed(1)}" x ${box.pageH.toFixed(1)}" paper even at 1:${scale}.`);
  }
  return laid.pages;
}

const partDir = (p) => (p.kind === 'mold' ? 'molds' : p.kind === 'backbone' ? 'backbone'
  : p.kind === 'transom' ? 'transom' : 'panels');

function partFiles(pkg) {
  if (!pkg.parts.length) return [];
  const files = [{ name: 'tables/parts.csv', text: partsCsv(pkg.parts) }];
  if (pkg.planking?.panels?.length) {
    files.push({ name: 'tables/panels.csv', text: plankingCsv(pkg.planking) });
  }
  for (const part of pkg.parts) {
    files.push({ name: `parts/${partDir(part)}/${slug(part.name)}.dxf`,
                 text: partDxf(part, pkg.settings.units) });
  }
  return files;
}

// ─── what is in the package ────────────────────────────────────────────────
// Written once and rendered twice, so the contents page and the README cannot
// disagree about what was actually produced.

function blockNote(b) {
  const parts = [b.blurb];
  if (b.because) parts.push(`${b.only === 'zip' ? 'In the files only' : 'In the PDF only'}: ${b.because}`);
  if (b.supplied && !b.files.length && !b.pages.length) {
    parts.push(`NOT INCLUDED — this one has to come from ${b.supplied}.`);
  }
  return parts.join('  ');
}

function manifestRows(manifest) {
  return manifest.map((b) => ({
    title: b.title,
    pages: b.only === 'zip' ? '—' : (b.pages.length || '—'),
    files: b.only === 'pdf' ? '—' : (b.files.length || '—'),
    blurb: blockNote(b),
  }));
}

function contentsPages(pkg, manifest) {
  const rows = manifestRows(manifest);
  const nest = pkg.nest;
  const note = [
    `${rows.reduce((a, r) => a + (Number(r.pages) || 0), 0)} pages of drawings and tables.`,
    nest.sheets.length ? `${nest.sheets.length} sheet(s) of `
      + `${pkg.unitLabel(pkg.settings.sheetWidth)} x ${pkg.unitLabel(pkg.settings.sheetLength)} stock.` : '',
    nest.oversize.length ? `${nest.oversize.length} part(s) do not fit the stock at all.` : '',
    'CHECK THE SCALE BAR ON EVERY PAGE WITH A RULER BEFORE YOU TRUST A PRINT.',
    pkg.warnings.length ? `${pkg.warnings.length} warning(s) follow on the next page — read them before cutting.` : '',
  ].filter(Boolean).join('  ');

  const pages = layoutTable({
    title: `${pkg.project.name} — contents`,
    subtitle: 'This PDF and the .zip export are the same package in two formats. '
      + 'Anything that appears in only one of them says so below, and why.',
    head: ['Section', 'Pages', 'Files', 'What it is'],
    rows: rows.map((r) => [r.title, String(r.pages), String(r.files), r.blurb]),
    note,
    paper: pkg.settings.paper,
  }).pages;

  // Every warning, not the first few. The README in the zip lists them all, and
  // the virtual build's findings made the list long enough that a contents
  // footnote was quietly dropping the ones that matter most - so they get a
  // page of their own, as table rows that wrap and run onto a second page.
  if (pkg.warnings.length) {
    pages.push(...layoutTable({
      title: 'Before you cut',
      subtitle: 'Everything the package found worth saying, in the order it was found. The same '
        + 'list is in README.txt in the .zip.',
      head: ['', 'Warning'],
      rows: pkg.warnings.map((w, i) => [String(i + 1), w]),
      paper: pkg.settings.paper,
    }).pages);
  }
  return pages;
}

function readme(pkg, manifest) {
  const { project, settings } = pkg;
  const u = settings.units === 'mm' ? 'mm' : 'inches';
  const rows = manifestRows(manifest);
  const setup = setupRows(pkg);
  const width = 74;
  const wrap = (s, indent) => {
    const out = [];
    let line = '';
    for (const word of String(s).split(/\s+/)) {
      if (line && (line + ' ' + word).length > width - indent.length) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) out.push(line);
    return out.map((l, i) => (i ? indent + l : l)).join('\n');
  };

  return `${project.name} — BOAT PACKAGE
${'='.repeat(width)}

Generated by Lofting from ${project.imageName || 'a plan image'}.
Units: ${u}.  Output scale: x${settings.scale}.
${settings.plankThickness
    ? `Mould offset: ${settings.plankThickness} ${u} inboard (inside of planking).`
    : 'Mould offset: none — these are OUTSIDE-of-planking hull lines.'}
Sections: ${settings.mirror ? 'full (mirrored about the centreline)' : 'half sections'}.
Stock: ${pkg.unitLabel(settings.sheetWidth)} x ${pkg.unitLabel(settings.sheetLength)}.

THIS AND THE PDF ARE THE SAME PACKAGE
${'-'.repeat(width)}
The PDF export contains everything below, drawn to scale on paper. Anything
that appears in only one of the two is listed as such, with the reason.

${manifest.map((b) => {
  const head = `${b.title}  [${b.only === 'zip' ? 'files only' : b.only === 'pdf' ? 'PDF only'
    : `${b.pages.length} page(s), ${b.files.length} file(s)`}]`;
  const paths = b.files.length
    ? b.files.length > 4
      ? `    ${b.files[0].name}  ...  ${b.files[b.files.length - 1].name}  (${b.files.length} files)`
      : b.files.map((f) => `    ${f.name}`).join('\n')
    : '    (no files)';
  return `${head}\n    ${wrap(blockNote(b), '    ')}\n${paths}`;
}).join('\n\n')}

LAYERS
${'-'.repeat(width)}
CUT lines and MARK lines are on separate layers everywhere, so CAM can take the
outlines and ignore the rest.

  MOLD / BACKBONE / PANEL / SECTION   cut
  SCRIBE / CENTRELINE / BASELINE      mark, never cut
  CURVE / STATION / GRID              lofting sheet lines — all marks
  LABELS / TEXT                       text
  SHEET                               stock outline, reference only

BUILDING UPSIDE DOWN
${'-'.repeat(width)}
${setup.rows.length
  ? `${wrap(`The baseline sits ${pkg.unitLabel(setup.setupHeight)} above the strongback`
      + `${setup.chosen ? ', chosen to clear the deepest mould' : ''}. Inverted, the SHEER is a `
      + `mould's lowest edge and the keel its highest, so the moulds do NOT all stand the same `
      + `height. Each mould carries its own station, sheer, keel and leg length as text inside `
      + `the shape, at full size, in both the DXF and the PDF.`, '')}

  STN   SHEER        KEEL         LEG TO STRONGBACK
${setup.rows.map((r) => `  ${String(r.station).padStart(3)}   `
    + `${pkg.unitLabel(r.sheerZ).padEnd(12)} ${pkg.unitLabel(r.keelZ).padEnd(12)} `
    + `${pkg.unitLabel(r.legLength)}`).join('\n')}${setup.post
    ? `\n\n${wrap(stemPostText(setup.post, pkg.unitLabel), '')}` : ''}`
  : 'No sections yet, so no setup figures.'}

READING THE FULL-SIZE LOFTING SHEETS
${'-'.repeat(width)}
Everything on them is a line to MARK, not a shape to cut. The sheer, chine and
keel are far longer than a sheet, so each is cut into segments AT STATION LINES
and the segments stacked — every segment begins and ends on a station, so there
is a line to register against when you step from one to the next.

Each segment is drawn above its OWN DATUM, not the true baseline, and the datum
is written on the segment. Grid lines above each datum are spaced
${pkg.unitLabel(pkg.loft.options?.gridSpacing ?? settings.gridSpacing)}.

FUSION 360
${'-'.repeat(width)}
1. Insert > Insert DXF, pick drawings/hull-sections-3d.dxf. If the sections land
   at their station positions in 3D, loft straight through them.
2. Otherwise make an offset construction plane per station at the distances
   below, and insert the matching drawings/stations/*.dxf onto each.
3. Loft through the sections in order, with rails along the sheer and chine.

STATION PLANES (offset from the first station, which is the origin)
${pkg.sections.map((s) => `  ${String(s.station).padStart(2, '0')}   `
  + `${(s.x - (pkg.sections[0]?.x ?? 0)).toFixed(4)}`).join('\n')}

${pkg.planking?.panels?.length ? `PLANKING
${'-'.repeat(width)}
${pkg.planking.panels.length} panel(s) per side. Panels longer than the stock are split ON A STATION,
so the joint lands on a frame where a butt block or a scarf belongs. Pieces are
lettered A, B, ... along the panel and consecutive pieces share the station they
were cut at. Port and starboard are the same outline; both are nested.

Worst distortion ${pkg.planking.worstDistortion.toFixed(4)}", worst girth shortfall ${pkg.planking.worstCurvature.toFixed(4)}".
Distortion is how far the strip is from being truly developable. Girth shortfall
is how much MORE the section curves between two landings than the flat panel
spans — the panel is that much narrow. Both shrink as you add strakes.
` : ''}
BEFORE YOU CUT
${'-'.repeat(width)}
These sections are derived from YOUR tracing of a scanned drawing. Measured
against a plan with known offsets the pipeline holds about 1/16", but that
assumes the tracing was careful and the calibration checked.

- Compare a few sections against any offsets printed on the original plan.
- ${settings.plankThickness
    ? 'The mould offset is a plain normal offset of the section curve. Check it at\n  the chine and anywhere the curve turns hard.'
    : 'THESE ARE OUTSIDE-OF-PLANKING LINES. Set a plank thickness before cutting\n  moulds, or your boat will come out two plank thicknesses fat.'}
- Cut one mould, check it against the drawing, then cut the rest.
${pkg.planking?.panels?.length ? `- Cut ONE panel first and offer it up to the moulds before cutting the rest.
  A development is a prediction; the boat is the authority.
- Leave some extra along the landing edges if you can. Trimming to fit is easy;
  adding material is not.` : ''}
${pkg.warnings.length ? `\nWARNINGS\n${'-'.repeat(width)}\n${pkg.warnings.map((w) => `  - ${wrap(w, '    ')}`).join('\n')}\n` : ''}`;
}

export { PAPER };
