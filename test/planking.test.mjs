// Plank development is checked against surfaces whose flat pattern is known
// exactly: a flat plate must come back unchanged, and a cylinder must come back
// as a rectangle. The invariant that matters everywhere is that edge lengths
// on the hull survive into the plane — cut to a panel whose edges are the wrong
// length and it will not reach its landings.
import assert from 'node:assert/strict';
import test from 'node:test';
import { girthDivide, girthOf, sectionRegions, developStrip, splitPanel,
         nestPanels, buildStrakes, buildPlanking, landBevels,
         alongSection } from '../js/planking.js';
import { nestPartsShape, usableStock } from '../js/nesting.js';

const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const d2 = (a, b) => Math.hypot(a.u - b.u, a.v - b.v);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) < tol, `${msg}: ${a} vs ${b}`);

// A hard-chine hull: flat bottom panel, flat side panel, so girth == chord.
function chineSections(n = 9) {
  return Array.from({ length: n }, (_, i) => {
    const x = i * 20;
    const t = x / ((n - 1) * 20);
    return {
      station: String(i), x,
      points: [
        { y: 0, z: 2 + 2 * t, knuckle: false, label: 'Keel' },
        { y: 16 + 8 * t, z: 8 + 3 * t, knuckle: true, label: 'Chine' },
        { y: 20 + 9 * t, z: 26 + 10 * t, knuckle: false, label: 'Sheer' },
      ],
    };
  });
}

test('a section is split at the chine into bottom and side', () => {
  const regions = sectionRegions(chineSections()[0].points);
  assert.deepEqual(regions.map((r) => r.name), ['bottom', 'side']);
  assert.equal(regions[0].points.length, 2);
  assert.equal(regions[1].points.length, 2);
  // the chine belongs to both regions
  assert.deepEqual(regions[0].points.at(-1), regions[1].points[0]);
});

test('a section with no chine is one region', () => {
  const pts = [{ y: 0, z: 0 }, { y: 5, z: 4 }, { y: 8, z: 10 }];
  assert.deepEqual(sectionRegions(pts).map((r) => r.name), ['hull']);
});

test('girth division spaces landings equally by arc length', () => {
  const pts = [{ y: 0, z: 0 }, { y: 3, z: 4 }, { y: 3, z: 14 }];   // 5 + 10 = 15 long
  const L = girthDivide(pts, 3);
  assert.equal(L.length, 4);
  const spans = L.slice(1).map((p, i) => girthOf([L[i], p]));
  for (const s of spans) near(s, 5, 1e-9, 'landing spacing');
  near(girthOf(pts), 15, 1e-12, 'total girth');
});

test('one strake per region gives exactly one bottom and one side panel', () => {
  const { strakes } = buildStrakes(chineSections(), { bottomStrakes: 1, sideStrakes: 1 });
  assert.deepEqual(strakes.map((s) => s.name), ['bottom', 'side']);
});

test('more strakes subdivide each region by girth', () => {
  const { strakes } = buildStrakes(chineSections(), { bottomStrakes: 2, sideStrakes: 3 });
  assert.deepEqual(strakes.map((s) => s.name),
    ['bottom-1', 'bottom-2', 'side-1', 'side-2', 'side-3']);
  // every strake spans the same girth within its region
  const bottoms = strakes.filter((s) => s.region === 'bottom');
  const g = bottoms.map((s) => s.rungs[0].girth);
  near(g[0], g[1], 1e-9, 'bottom strakes should share a girth');
});

test('development preserves every edge length — the invariant that matters', () => {
  const { strakes } = buildStrakes(chineSections(), { bottomStrakes: 2, sideStrakes: 2 });
  for (const s of strakes) {
    const dev = developStrip(s.edges[0], s.edges[1]);
    for (let i = 0; i + 1 < dev.count; i++) {
      near(d2(dev.edgeA[i], dev.edgeA[i + 1]), d3(s.edges[0][i], s.edges[0][i + 1]), 1e-9,
        `${s.name} edge A span ${i}`);
      near(d2(dev.edgeB[i], dev.edgeB[i + 1]), d3(s.edges[1][i], s.edges[1][i + 1]), 1e-9,
        `${s.name} edge B span ${i}`);
    }
    for (let i = 0; i < dev.count; i++) {
      near(d2(dev.edgeA[i], dev.edgeB[i]), d3(s.edges[0][i], s.edges[1][i]), 1e-9,
        `${s.name} rung ${i}`);
    }
  }
});

test('a flat plate develops back to itself', () => {
  // A strip lying in the plane z = 0: its development must be congruent.
  const A = [0, 10, 20, 30].map((x) => ({ x, y: 0, z: 0 }));
  const B = [0, 10, 20, 30].map((x) => ({ x, y: 6, z: 0 }));
  const dev = developStrip(A, B);
  near(dev.length, 30, 1e-9, 'developed length');
  near(dev.width, 6, 1e-9, 'developed width');
  near(dev.distortion, 0, 1e-9, 'a flat plate cannot distort');
});

test('a cylinder develops to a rectangle', () => {
  // Two generator lines on a cylinder of radius R, a quarter turn apart. The
  // ruled surface between them is flat, so it must develop to a rectangle whose
  // width is the CHORD — and the girth/chord gap is what tells you to use more
  // strakes, which the next test checks.
  const R = 20, L = 100;
  const gen = (theta) => [0, 25, 50, 75, 100].map((x) =>
    ({ x, y: R * Math.sin(theta), z: R - R * Math.cos(theta) }));
  const dev = developStrip(gen(0), gen(Math.PI / 2));
  near(dev.length, L, 1e-9, 'length along the cylinder');
  near(dev.width, Math.hypot(R, R), 1e-9, 'width is the chord across the quarter');
  near(dev.distortion, 0, 1e-9, 'a ruled flat strip has no distortion');
});

test('narrower strakes close the gap between girth and chord', () => {
  // On a curved section the panel must span the girth but the development lays
  // out the chord. That shortfall must shrink as strakes get narrower.
  const R = 20;
  const curved = [0, 25, 50, 75, 100].map((x) => ({
    station: String(x), x,
    points: Array.from({ length: 13 }, (_, k) => {
      const th = (k / 12) * (Math.PI / 2);
      return { y: R * Math.sin(th), z: R - R * Math.cos(th), knuckle: false };
    }),
  }));
  const gap = (n) => buildPlanking(curved, { bottomStrakes: n, sideStrakes: n }).worstCurvature;
  const g1 = gap(1), g2 = gap(2), g4 = gap(4), g8 = gap(8);
  assert.ok(g1 > g2 && g2 > g4 && g4 > g8, `not converging: ${[g1, g2, g4, g8]}`);
  assert.ok(g8 < 0.05, `eight strakes should be nearly flat across, got ${g8}`);
  // one strake over the quarter: the polyline's own girth, less the chord
  const poly = curved[0].points;
  near(g1, girthOf(poly) - R * Math.SQRT2, 1e-6, 'single-strake shortfall');
});

test('a flat-sectioned chine hull reports no curvature shortfall', () => {
  const r = buildPlanking(chineSections(), { bottomStrakes: 1, sideStrakes: 1 });
  near(r.worstCurvature, 0, 1e-9, 'flat panels span their own chord exactly');
  // Nothing to say about the SHAPE. This hull is long enough that its planks
  // need two pieces and only one station is in reach of both ends, so the butt
  // joints do line up — which is a real thing to report and is checked below.
  assert.deepEqual(r.warnings.filter((w) => !/Butt joints line up/.test(w)), []);
});

test('panels too long for the stock are split on a station', () => {
  const { strakes } = buildStrakes(chineSections(), { bottomStrakes: 1, sideStrakes: 1 });
  const dev = developStrip(strakes[0].edges[0], strakes[0].edges[1]);
  const stations = chineSections().map((s) => s.station);
  const pieces = splitPanel(dev, 94, stations);
  assert.ok(pieces.length > 1, 'a 160" panel must be split to fit 94"');
  for (const p of pieces) assert.ok(p.length <= 94 + 1e-9, `piece is ${p.length}" long`);
  // joints land on stations, and consecutive pieces share one
  for (let i = 1; i < pieces.length; i++) {
    assert.equal(pieces[i].fromStation, pieces[i - 1].toStation, 'joint must fall on a frame');
  }
  assert.equal(pieces[0].fromStation, stations[0]);
  assert.equal(pieces.at(-1).toStation, stations.at(-1));
});

test('a twisted strip reads the same twist developed from either end', () => {
  // A plank twisting along its length: its upper edge rolls outboard.
  const A = [], B = [];
  for (let i = 0; i <= 8; i++) {
    // ... and narrowing, with its edges drifting apart along the boat, as a
    // plank does running into a post: the bays are lopsided, so their two
    // diagonals disagree by different amounts.
    const x = i * 12, roll = (i / 8) ** 2 * 1.2, w = 10 - i, lag = i * i * 0.4;
    A.push({ x, y: 10, z: 0 });
    B.push({ x: x + lag, y: 10 + w * Math.sin(roll), z: w * Math.cos(roll) });
  }
  const fwd = developStrip(A, B), back = developStrip(A.slice().reverse(), B.slice().reverse());
  assert.ok(fwd.distortion > 0.05, `twisted: ${fwd.distortion}`);
  near(fwd.distortion, back.distortion, 1e-6, 'either way round');
});

test('a join two planks down weighs less than one directly below', () => {
  // A straight strip, a rung every 10": from the start only rungs 2 and 3 are in reach.
  const edge = (v) => Array.from({ length: 11 }, (_, i) => ({ u: i * 10, v }));
  const panel = { count: 11, edgeA: edge(0), edgeB: edge(6), tip: [] };
  const names = Array.from({ length: 11 }, (_, i) => String(i));
  // The plank below joins at 3, the one under that at 2: 2 is the lesser evil.
  const pcs = splitPanel(panel, 35, names, { avoid: new Set([3]), avoidFar: new Set([2]) });
  assert.equal(pcs[0].joinAt, 2);
  // Counted the same, both read as taken and the longer piece won: 3, lined up with the plank below.
  const same = splitPanel(panel, 35, names, { avoid: new Set([3, 2]) });
  assert.equal(same[0].joinAt, 3);
});

test('scarfed joins: each piece runs half a scarf past its join, and fits the stock with it', () => {
  const edge = (v) => Array.from({ length: 11 }, (_, i) => ({ u: i * 10, v }));
  const panel = { count: 11, edgeA: edge(0), edgeB: edge(6), tip: [] };
  const names = Array.from({ length: 11 }, (_, i) => String(i));
  const pcs = splitPanel(panel, 40, names, { scarf: 4 });
  assert.ok(pcs.length > 1);
  for (const [i, p] of pcs.entries()) {
    const ends = (i > 0 ? 1 : 0) + (i < pcs.length - 1 ? 1 : 0);
    const bare = p.edgeA.at(-1).u - p.edgeA[0].u;
    near(p.length, bare + ends * 2, 1e-9, `piece ${i}`);
    assert.ok(p.length <= 40 + 1e-9, `piece ${i} is ${p.length}`);
  }
  // Neighbours overlap a whole scarf, centred on the station.
  const a = pcs[0], b = pcs[1];
  near(Math.max(...a.outline.map((q) => q.u)) - Math.min(...b.outline.map((q) => q.u)), 4, 1e-9, 'overlap');
});

test('nested panels stay on the sheet and never overlap', () => {
  const r = buildPlanking(chineSections(), { bottomStrakes: 2, sideStrakes: 2, sheetLength: 96, sheetWidth: 48 });
  assert.equal(r.oversize.length, 0);
  assert.ok(r.sheets.length >= 1);

  for (const sheet of r.sheets) {
    const polys = sheet.placed.map(({ piece, du, dv }) =>
      piece.outline.map((p) => ({ x: p.u + du, y: p.v + dv })));

    for (const poly of polys) {
      for (const q of poly) {
        assert.ok(q.x >= -1e-6 && q.x <= 96 + 1e-6, `off the sheet in x: ${q.x}`);
        assert.ok(q.y >= -1e-6 && q.y <= 48 + 1e-6, `off the sheet in y: ${q.y}`);
      }
    }

    // Bounding boxes may legitimately overlap now - that is how a tapered panel
    // lies in the hollow of its neighbour. The SHAPES must not.
    for (let i = 0; i < polys.length; i++) {
      for (let j = i + 1; j < polys.length; j++) {
        assert.ok(!polygonsOverlap(polys[i], polys[j]),
          `shapes ${i} and ${j} genuinely overlap`);
      }
    }
  }
});

test('shape nesting is allowed to interlock bounding boxes', () => {
  // Two identical wedges: nose to tail they share a bounding box region, and a
  // packer that refused that would be leaving half the sheet unused.
  const wedge = (name) => ({
    name, qty: 1, note: '', length: 60, width: 20,
    outline: [{ u: 0, v: 0 }, { u: 60, v: 0 }, { u: 60, v: 20 }],
    marks: [],
  });
  const { sheets } = nestPartsShape([wedge('a'), wedge('b')],
    { sheetLength: 96, sheetWidth: 48, rotations: 4, cell: 0.5, gap: 0.5 });
  assert.equal(sheets.length, 1, 'two wedges should share one sheet');
  const [p0, p1] = sheets[0].placed.map(({ piece, du, dv }) =>
    piece.outline.map((p) => ({ x: p.u + du, y: p.v + dv })));
  assert.ok(!polygonsOverlap(p0, p1), 'they must still not overlap');
});

test('both sides get nested, since both get cut', () => {
  const r = buildPlanking(chineSections(), { bottomStrakes: 1, sideStrakes: 1 });
  const placed = r.sheets.flatMap((s) => s.placed);
  assert.equal(placed.filter((p) => p.piece.side === 'port').length,
               placed.filter((p) => p.piece.side === 'stbd').length);
  assert.ok(placed.length >= 4, 'two strakes, two sides, at least four pieces');
});

test('an inconsistent chine is refused rather than mis-paired', () => {
  const mixed = chineSections();
  mixed[3].points = mixed[3].points.map((p) => ({ ...p, knuckle: false }));
  const { strakes, warnings } = buildStrakes(mixed, { bottomStrakes: 1, sideStrakes: 1 });
  assert.equal(strakes.length, 0);
  assert.ok(warnings.some((w) => /chine at every station/.test(w)), warnings.join(' | '));
});

test('distortion piled into one bay is reported differently from distortion spread out', () => {
  // A hull that comes to a sharp point over the last, widest-spaced bay: the
  // trouble is local, and the fix is another station there, not more strakes.
  const s = chineSections();
  const last = s.at(-1);
  last.points = [
    { y: 0, z: 5, knuckle: false, label: 'Keel' },
    { y: 1, z: 11.5, knuckle: true, label: 'Chine' },
    { y: 1.4, z: 36, knuckle: false, label: 'Sheer' },
  ];
  const r = buildPlanking(s, { bottomStrakes: 1, sideStrakes: 1 });
  assert.ok(r.worstWhere, 'the worst bay should be identified');
  assert.equal(r.worstWhere.to, last.station, 'trouble is in the final bay');
  assert.ok(r.warnings.some((w) => /Add a station there/.test(w)),
    `expected a localised warning, got: ${r.warnings.join(' | ')}`);
  assert.ok(r.warnings.some((w) => w.includes(`stations ${s.at(-2).station} and ${last.station}`)),
    'the warning should name the bay');
});

test('a chined hull planked as one region says the chine is missing', () => {
  const s = chineSections().map((sec) => ({
    ...sec, points: sec.points.map((p) => ({ ...p, knuckle: false })),   // chine not marked
  }));
  const { strakes, warnings } = buildStrakes(s, { bottomStrakes: 1, sideStrakes: 1 });
  assert.deepEqual(strakes.map((x) => x.name), ['hull']);
  assert.ok(warnings.some((w) => /No chine was found/.test(w)), warnings.join(' | '));
  assert.ok(warnings.some((w) => /BOTH views under the same name/.test(w)));
});


// ─── exact polygon overlap, for the nesting tests ─────────────────────────
function polygonsOverlap(a, b) {
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
    }
  }
  // No crossing edges, so either disjoint or one is wholly inside the other.
  return pointInPolygon(a[0], b) || pointInPolygon(b[0], a);
}

function segmentsCross(p1, p2, p3, p4) {
  const d = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  return d1 !== d2 && d3 !== d4;
}

function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y)
        && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

test('the head-to-tail flip is what wins, not fine rotation', () => {
  // Established by measurement on a real project: a full turn of angles nests a
  // set of tapered panels onto fewer sheets than a half turn, because 180deg is
  // the flip that lets two wedges interlock. Beyond that, more angles buy
  // nothing - so the default stays cheap.
  const wedges = Array.from({ length: 6 }, (_, i) => ({
    name: `w${i}`, qty: 1, note: '', length: 70, width: 22,
    outline: [{ u: 0, v: 0 }, { u: 70, v: 2 }, { u: 70, v: 22 }, { u: 0, v: 14 }],
    marks: [],
  }));
  const sheetsFor = (rotations) =>
    nestPartsShape(wedges, { sheetLength: 96, sheetWidth: 48, rotations, cell: 0.5 }).sheets.length;

  const noFlip = sheetsFor(1);          // 0 degrees only
  const withFlip = sheetsFor(2);        // 0 and 180
  assert.ok(withFlip <= noFlip, `flipping should never cost sheets: ${withFlip} vs ${noFlip}`);
  assert.ok(sheetsFor(8) <= withFlip, 'more angles should never be worse');
});

test('nesting is fast enough to run on every keystroke', () => {
  const parts = Array.from({ length: 30 }, (_, i) => ({
    name: `p${i}`, qty: 1, note: '', length: 30 + (i % 5) * 8, width: 20 + (i % 3) * 6,
    outline: [{ u: 0, v: 0 }, { u: 30 + (i % 5) * 8, v: 0 },
              { u: 30 + (i % 5) * 8, v: 20 + (i % 3) * 6 }, { u: 0, v: 20 + (i % 3) * 6 }],
    marks: [],
  }));
  const t0 = Date.now();
  const r = nestPartsShape(parts, { sheetLength: 96, sheetWidth: 48, rotations: 4, cell: 0.5 });
  const ms = Date.now() - t0;
  assert.ok(r.sheets.length > 0);
  assert.ok(ms < 1500, `nesting 30 parts took ${ms}ms — too slow to sit behind a live preview`);
});

// ─── mirroring must not reach the planking ────────────────────────────────
// Mirroring is a choice about how a MOULD is drawn — one full frame, or two
// halves — and says nothing about the hull. But a mirrored section runs sheer
// to keel and back out to the other sheer, so the first chine on it is the PORT
// chine: "bottom" comes out as the port topside and "side" spans the whole
// boat. The panels are then near enough twice their true width, wider than the
// stock, and drop out of the nest without a word.
test('a mirrored section splits at the wrong chine', () => {
  const half = chineSections()[0].points;
  const good = sectionRegions(half);
  assert.equal(good[0].points[0].y, 0, 'a half section\'s bottom starts on the centreline');

  const bad = sectionRegions(mirror(half));
  assert.ok(bad[0].points[0].y < 0,
    'the "bottom" of a mirrored section starts at the PORT sheer, not the centreline');
  assert.ok(bad[1].points.some((p) => p.y < 0) && bad[1].points.some((p) => p.y > 0),
    'and its "side" spans both sides of the boat');
});

test('mirrored sections plank the wrong hull, which is why they never reach here', () => {
  const half = chineSections();
  const full = half.map((s) => ({ ...s, points: mirror(s.points) }));
  const right = buildPlanking(half, { bottomStrakes: 1, sideStrakes: 1 });
  const wrong = buildPlanking(full, { bottomStrakes: 1, sideStrakes: 1 });

  // A half section has one landing and two strakes. Mirrored, it has TWO
  // landings — the port chine and the starboard one — so it splits into three,
  // and the middle "strake" is the whole bottom of the boat from chine to
  // chine. Consistent, plausible, and not this boat.
  assert.deepEqual(sectionRegions(half[0].points).map((r) => r.name), ['bottom', 'side']);
  // Named from the lines they reach up to, so a mirrored section names two of
  // them "chine" — the port one and the starboard one, which is itself the tell.
  assert.deepEqual(sectionRegions(full[0].points).map((r) => r.name),
    ['chine', 'chine', 'sheer']);
  const widest = (r) => Math.max(...r.panels.map((p) => p.width));
  assert.ok(widest(wrong) > widest(right) * 1.5,
    `the fixture no longer reproduces the bug (${widest(right).toFixed(1)} -> `
    + `${widest(wrong).toFixed(1)}), so the guard above proves nothing`);
});

function mirror(points) {
  return [...points.slice().reverse().filter((p) => Math.abs(p.y) > 1e-9)
    .map((p) => ({ ...p, y: -p.y })), ...points.map((p) => ({ ...p }))];
}

// ─── multi-chine lapstrake ────────────────────────────────────────────────
// A lapstrake plan draws the plank edges, so the landings are GIVEN. Dividing
// by girth instead would invent landings the designer did not draw — real plank
// widths are deliberately uneven, wide at the garboard and sheerstrake and
// narrow round the turn of the bilge.

/** A dory-skiff section: flat bottom, two laps a side, as WB Plan 102 draws it. */
const shellback = (t = 0) => [
  { y: 0, z: 2, label: 'Keel / rabbet', source: 'centreline' },
  { y: 6 - 2 * t, z: 2, label: 'Bottom', knuckle: true },
  { y: 9 - 3 * t, z: 2.4, label: '1st LAP', knuckle: true },
  { y: 14 - 5 * t, z: 6.5, label: '2nd LAP', knuckle: true },
  { y: 17 - 7 * t, z: 13, label: 'Sheer' },
];

test('a section splits at every landing, not just the first', () => {
  const r = sectionRegions(shellback());
  assert.equal(r.length, 4, 'bottom, garboard, middle strake, sheerstrake');
  assert.deepEqual(r.map((q) => [q.from, q.to]), [
    ['Keel / rabbet', 'Bottom'], ['Bottom', '1st LAP'],
    ['1st LAP', '2nd LAP'], ['2nd LAP', 'Sheer'],
  ]);
  // Consecutive regions share the landing between them — it is one plank edge
  // seen from both sides, not two.
  for (let i = 1; i < r.length; i++) {
    assert.deepEqual(r[i].points[0], r[i - 1].points.at(-1));
  }
  // One landing still reads as bottom and side, which is what a builder calls
  // them and what the plywood boats already export as.
  assert.deepEqual(sectionRegions(chineSections()[0].points).map((q) => q.name),
    ['bottom', 'side']);
});

test('landings are given, so girth division does not get to invent them', () => {
  const { strakes } = buildStrakes([0, 0.5, 1].map((t) => ({
    station: String(t), x: t * 100, points: shellback(t),
  })), { bottomStrakes: 1, sideStrakes: 1 });
  assert.equal(strakes.length, 4);
  // Every strake edge sits exactly on a traced landing, at every station.
  const sec = shellback(0);
  for (const s of strakes) {
    for (const e of [s.edges[0][0], s.edges[1][0]]) {
      assert.ok(sec.some((p) => Math.abs(p.y - e.y) < 1e-9 && Math.abs(p.z - e.z) < 1e-9),
        `a strake edge landed at y=${e.y.toFixed(2)} z=${e.z.toFixed(2)}, which is not a `
        + `line anyone drew`);
    }
  }
});

test('the bevel at a land is how far the hull turns there', () => {
  const secs = [0, 0.5, 1].map((t) => ({ station: String(t), x: t * 100, points: shellback(t) }));
  const bevels = landBevels(secs);
  assert.deepEqual(bevels.map((b) => b.land), ['Bottom', '1st LAP', '2nd LAP']);
  for (const b of bevels) {
    assert.ok(b.min > 0 && b.max < 180, `${b.land}: ${b.min}–${b.max} degrees`);
    assert.equal(b.at.length, secs.length, `${b.land} should have a figure per station`);
  }

  // Two facets in line turn through nothing, and a right angle turns 90.
  const straight = [{ y: 0, z: 0 }, { y: 5, z: 0, label: 'L', knuckle: true }, { y: 10, z: 0 }];
  near(landBevels([{ station: '0', x: 0, points: straight }])[0].at[0].deg, 0, 1e-9, 'flat');
  const square = [{ y: 0, z: 0 }, { y: 5, z: 0, label: 'L', knuckle: true }, { y: 5, z: 5 }];
  near(landBevels([{ station: '0', x: 0, points: square }])[0].at[0].deg, 90, 1e-9, 'square');
});

test('a lap is measured along the hull, and added to one edge only', () => {
  const sec = shellback(0);
  // Straight out along the section, round the corner at the land.
  const from = { y: 9, z: 2.4 };                       // the 1st LAP
  near(girthOf([from, alongSection(sec, from, 1)]), 1, 1e-6, 'a lap steps out by its own length');

  const secs = [0, 0.5, 1].map((t) => ({ station: String(t), x: t * 100, points: shellback(t) }));
  const widths = (lap, lapEdge) => buildStrakes(secs, { lap, lapEdge })
    .strakes.map((s) => girthOf([s.edges[0][0], s.edges[1][0]]));

  const bare = widths(0, 'upper');
  const up = widths(1, 'upper');
  const down = widths(1, 'lower');

  // Upper: every plank grows except the topmost, which has nothing above it.
  for (let i = 0; i < bare.length - 1; i++) {
    assert.ok(up[i] > bare[i] + 0.5, `strake ${i + 1} did not take its lap`);
  }
  near(up.at(-1), bare.at(-1), 1e-9, 'the sheerstrake laps with nothing above it');

  // Lower: the mirror image — everything but the garboard.
  near(down[0], bare[0], 1e-9, 'the bottom plank laps with nothing below it');
  for (let i = 1; i < bare.length; i++) {
    assert.ok(down[i] > bare[i] + 0.5, `strake ${i + 1} did not take its lap`);
  }

  // Added once per land and in the right PLACE: each plank's lapping edge lands
  // exactly one lap along the section past the landing it belongs to. Summing
  // widths would not show this — a lap taken round a corner adds less chord
  // than it does girth, which is the whole reason it is stepped out along the
  // section rather than offset straight.
  const built = buildStrakes(secs, { lap: 1, lapEdge: 'upper' }).strakes;
  const bareEdges = buildStrakes(secs, { lap: 0 }).strakes;
  for (let i = 0; i < built.length - 1; i++) {
    const want = alongSection(sec, bareEdges[i].edges[1][0], 1);
    near(built[i].edges[1][0].y, want.y, 1e-6, `strake ${i + 1} lap edge y`);
    near(built[i].edges[1][0].z, want.z, 1e-6, `strake ${i + 1} lap edge z`);
    // And its OTHER edge is untouched — one lap per land, not two.
    near(built[i].edges[0][0].y, bareEdges[i].edges[0][0].y, 1e-9, `strake ${i + 1} lower edge`);
  }
});

// ─── butt joints ──────────────────────────────────────────────────────────
// Joints that line up across neighbouring planks make one continuous seam over
// the hull — a hinge exactly where a glued shell should be stiffest.

/** A hull long enough to need two pieces, with stations close enough to choose. */
function longHull(span = 140, n = 15) {
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return { station: String(i), x: t * span, points: [
      { y: 0, z: 2, label: 'Keel' },
      { y: 9 - 3 * t, z: 2.4, label: '1st LAP', knuckle: true },
      { y: 14 - 5 * t, z: 6.5, label: '2nd LAP', knuckle: true },
      { y: 17 - 7 * t, z: 13, label: 'Sheer' } ] };
  });
}
const joinsOf = (r) => {
  const by = new Map();
  for (const p of r.panels) {
    if (!by.has(p.strake)) by.set(p.strake, []);
    if (p.piece < p.of - 1) by.get(p.strake).push(String(p.toStation));
  }
  return by;
};

test('neighbouring planks join at different stations when there is a choice', () => {
  const r = buildPlanking(longHull(), { sheetLength: 96, sheetWidth: 48 });
  const by = joinsOf(r);
  const names = [...by.keys()];
  assert.ok(names.length >= 3, 'need at least three planks to check adjacency');

  for (let i = 1; i < names.length; i++) {
    const a = by.get(names[i - 1]), b = by.get(names[i]);
    assert.ok(a.length && b.length, 'both planks should be in two pieces');
    for (const at of a) {
      assert.ok(!b.includes(at),
        `"${names[i - 1]}" and "${names[i]}" both butt at station ${at}`);
    }
  }
  assert.ok(!r.warnings.some((w) => /Butt joints line up/.test(w)),
    'and with them staggered there is nothing to complain about');
});

test('staggering never costs an extra piece of plywood', () => {
  // The stagger is worth having but not at the price of another sheet, so it
  // only ever moves a join to somewhere the piece count is unchanged.
  const secs = longHull();
  const r = buildPlanking(secs, { sheetLength: 96, sheetWidth: 48 });
  const counts = new Map();
  for (const p of r.panels) counts.set(p.strake, (counts.get(p.strake) ?? 0) + 1);

  const span = secs.at(-1).x - secs[0].x;
  const fewest = Math.ceil(span / usableStock({ sheetLength: 96, sheetWidth: 48 }).length);
  for (const [name, n] of counts) {
    assert.equal(n, fewest, `"${name}" came out in ${n} pieces, ${fewest} is enough`);
  }
});

test('when it cannot stagger for free, it says so instead of shipping quietly', () => {
  // A hull whose planks only just need two pieces has one station in reach of
  // both ends, and no amount of cleverness changes that.
  // Six stations over 155": the only station within reach of both ends is the
  // same one for every plank, which is exactly the sample Pooduck's situation.
  const r = buildPlanking(longHull(155, 6), { sheetLength: 96, sheetWidth: 48 });
  const by = joinsOf(r);
  const names = [...by.keys()];
  const lined = names.slice(1).some((n, i) =>
    by.get(names[i]).some((at) => by.get(n).includes(at)));
  assert.ok(lined, 'the fixture should be tight enough to force a lined-up join');

  const said = r.warnings.find((w) => /Butt joints line up/.test(w));
  assert.ok(said, r.warnings.join(' | '));
  assert.match(said, /SCARF/, 'and it should give the remedy that actually solves it');
});
