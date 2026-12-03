# Virtual build — spec

**One line:** build the paper model in the browser first. Put the moulds on the
strongback, hang the backbone, then fold each cut panel from flat onto the hull
in the order it goes on — and measure where the pieces fail to meet.

Status: **built 2026-12-03** — steps 1–5 below. Decided: both sides shown, planks
translucent. See "What changed in the building" at the end for where the build
departed from this spec, and why.

---

## 1. The trap to design around

There are two very different things this could be, and only one of them can
find a mistake.

**A replay.** The 3D hull already exists inside the app: the panels were made
by *unrolling* 3D strips between landing curves. Running that backwards — flat
panel folding up onto the hull — is easy and looks great. But it is the
derivation played in reverse, so every panel lands perfectly every time, by
construction. It cannot tell you anything is wrong, because nothing in it was
measured independently.

**A check.** Compare pieces that were made by **different code paths** and
should agree where they meet:

| piece A | meets piece B | made by |
|---|---|---|
| plank *n*, upper edge + lap | plank *n+1*, lower edge | the same development, but lap allowance, splitting and rounding are applied per plank |
| any plank, inner face | the moulds | moulds = section offset by plank thickness; planks = development. Different paths |
| plank ends at the stern | the **expanded transom** outline | `transom.js` expansion vs `planking.js` end sections — separate code |
| plank ends at the bow | the stem timber | `backbone.js` vs the derived stem section |
| bottom plank | the outer keel / hog | structure timber vs bottom development |
| piece A of a split plank | piece B | `splitPanel` |

This is exactly where the real bugs in this project lived — `transom.js` keeping
a stale private copy of "what is a landing" was a disagreement between two code
paths that looked fine on each side separately. A 3D view of the seams between
independently-made pieces would have shown it as a gap.

**So: build the replay (it is genuinely useful for understanding the sequence),
but sell nothing on it. The value claim rests on the checks.**

---

## 2. What the user sees

A new **Build** tab that takes over the main canvas with a three.js view.

- **Timeline.** A scrubber over build steps, play/pause, step forward/back. The
  steps follow the manual's order:
  1. strongback, with station marks
  2. moulds stand up at their stations, at their leg heights
  3. inner stem, transom, hog
  4. each plank, garboard first, port and starboard together, folding from flat
     onto the moulds
  5. outer keel / skeg
  6. turn over (optional, it is satisfying)
- **Exploded ↔ assembled** slider, reusing the "how the pieces go together"
  ordering in 3D.
- **Click a part** → highlight it in 3D, show its flat shape and its labels
  (`STN 4`, `Keel / rabbet to Bottom`) beside the view. Same names as the cut
  sheets, so the screen and the plywood in your hand say the same thing.
- **Overlays**, each a toggle:
  - the traced curves (sheer, laps, chine) as lines — planks should lie on them
  - a **misfit heatmap** on every panel (§4)
  - butt joins, with lined-up seams across neighbouring planks in red
  - station labels on the moulds
- **A findings list** next to the view, same voice as the package warnings:
  *"Plank `2nd lap` stops 0-0-3 short of the transom at the sheer."* Click one to
  fly the camera there.

What it does **not** show: thwarts, inwales, centreboard case — the rest of the
boat is not in the app yet. Hull shell, backbone and transom only.

---

## 3. Architecture

Same rule that paid off everywhere else in this project: **one model, many
renderers, and the model testable in node without a browser.**

```
js/buildmodel.js   pure geometry, no three.js.  project -> BuildModel
js/fitcheck.js     pure geometry.               BuildModel -> findings + per-vertex misfit
js/viewer3d.js     three.js.                    BuildModel + findings -> scene, timeline
```

`buildmodel.js` and `fitcheck.js` get `node --test` coverage like everything
else. `viewer3d.js` is the only file that touches three.js.

### 3.1 The BuildModel

```js
{
  steps: [{ id, title, parts: [partId...] }],     // the timeline, in build order
  parts: {
    [id]: {
      kind: 'strongback'|'mould'|'stem'|'transom'|'hog'|'keel'|'panel',
      name, notes,                                 // the same text as the cut sheets
      flat:   [{u, v}],                            // the 2D shape as CUT
      target: [{x, y, z}],                         // the same vertices on the hull
      tris:   [[i, j, k]],                         // shared by both, so they correspond
      hinges: [{ tri, parent, edge, dihedral }],   // for folding, §3.3
      side: 'port'|'stbd'|null,
    }
  },
  curves: [{ name, points: [{x, y, z}] }],         // traced lines, for the overlay
}
```

The one property everything depends on: **`flat[i]` and `target[i]` are the
same physical point.** Most of it already exists:

- `developStrip` builds edgeA/edgeB in 2D in the same index order as the 3D edge
  curves it was given. `alignAlongLength` rotates but keeps the order.
  `splitPanel` slices by station index, so a piece's vertices are a known slice
  of the parent's. The correspondence is there — it is just thrown away today.
  Keep it.
- Lap allowance is applied in 3D (`alongSection`) **before** development, so the
  lapped edge is consistent in both spaces.
- Moulds are planar: `target` is the section at station x, `flat` is the mould
  outline. Backbone timbers lie in the centreplane: `target` is the profile
  curve at y = 0. The transom's `target` is the derived transom edge with its
  per-point x — the expansion's arc-length coordinate maps it back.
- Strongback position comes straight from `strongbackTable`: inverted, a point at
  z sits at (H − z).

So `buildmodel.js` is mostly plumbing: carry index correspondence through
functions that already compute both sides.

### 3.2 three.js in a no-build app

Vendor a pinned copy into `lofting/vendor/three.module.js` and add it to the
import map. Not a CDN: the app works offline today, and the content-hash cache
stamp (`tools/stamp.mjs`) only covers files it can hash — extend it to cover
`vendor/`, or a three.js upgrade will be served stale exactly the way module
edits were.

OrbitControls from the same release, vendored alongside. No loaders, no
post-processing. Lines, flat-shaded meshes, and sprite labels are enough.

### 3.3 Folding a panel from flat onto the hull

Do **not** lerp vertices from `flat` to `target`. Halfway between a flat sheet
and a curved one, a straight-line interpolation shrinks the panel — it looks
rubbery, and worse, it looks like the plywood is stretching, which is the one
thing the model is meant to show it does not do.

The strip is already a chain of triangles hinged along shared edges — that is
how `developStrip` laid it down. So animate it the way paper actually moves:

1. Walk the triangle chain from one end (as `developStrip` did).
2. For each hinge, the target dihedral is measured once from `target`.
3. At animation time *t*, place each triangle against its parent rotated by
   *t* × its dihedral, then apply one rigid transform to put the whole strip at
   its station-0 position on the hull.

Every frame is **isometric** — edge lengths never change mid-fold — and *t* = 1
reproduces `target` up to the strip's measured distortion. That residual is not
an animation bug; it is the distortion metric, visible.

Moulds, timbers and the transom do not fold; they fly in and settle.

---

## 4. The checks

All in `fitcheck.js`, all producing a number in the project's units, all
reported in the findings list *and* as a heatmap. Same rule as everywhere else
in the app: **anything excluded or wrong is named, with its size.**

1. **Lap overlap.** Along each land, at each station: does plank *n+1*'s lower
   edge sit inside plank *n*'s lapped upper edge by the lap allowance? Report
   overlap too thin (gap) or too wide (wasted, or the lap allowance went on both
   edges). This one catches a wrong **visible seam / land line** setting directly.
2. **Panel vs mould.** Distance from each mould's edge to the plank's inner face
   at that station. Should be ~0. Non-zero means the plank thickness setting and
   the mould offset disagree — the classic "boat comes out two plank thicknesses
   fat".
3. **Plank ends vs transom.** Where each plank's aft end meets the expanded
   transom: gap or overrun at each landing. Independent code paths — the best
   single check in this list.
4. **Plank ends vs stem.** Same at the bow, against the stem timber. Expect real
   misfit here on any boat whose stations stop short of the stem, which the app
   already warns about; the 3D view will make that warning concrete.
5. **Split pieces.** Piece A's end and piece B's start must coincide in 3D at the
   join station.
6. **Developability.** Per-bay distortion and girth shortfall from the existing
   metrics, painted onto the panel where they occur instead of reported as one
   number.
7. **Lined-up butts.** Already detected in `buildPlanking`; draw them.

**Optional, later — plywood stiffness.** Paper takes any curve; 6 mm okoume does
not. Estimate the minimum radius of curvature each panel is forced into from
`target` and compare with a per-material limit (a setting, not a hard-coded
number — the right value depends on the ply and on whether you are steaming or
kerfing). This is the first check that would say something different for paper
and for plywood, which is the whole reason the paper model is a rehearsal and
not a proof.

### Why not a physics simulation?

A cloth/shell sim (XPBD with stretch and bending constraints, panel pulled onto
the moulds) is the "proper" answer and it is tempting. Skip it for v1:

- For an inextensible sheet that is truly developable, the hinge fold in §3.3
  *is* where the sheet ends up. The sim adds nothing there.
- Where the sheet is not developable, the existing distortion metric already
  measures how far it must stretch, per bay.
- The checks in this section compare pieces to **each other**, which is what
  finds real mistakes. A sim compares a piece to its own derivation, which is
  the replay trap with extra steps.

Revisit only if the stiffness check (above) turns out to need actual bending
behaviour rather than a curvature limit.

---

## 5. How I would tackle it

In this order, each step shippable and tested before the next:

| step | what | proves |
|---|---|---|
| **1** | `buildmodel.js`: carry flat↔target correspondence through development, splitting and lap allowance. Node tests: for every panel, `|flat[i]-flat[j]| = |target[i]-target[j]|` along every edge, to 1e-9. | the data is right before anything is drawn |
| **2** | `viewer3d.js`: static assembled hull — strongback, moulds, backbone, transom, panels. Orbit, click to identify, labels. | it looks like the paper model |
| **3** | Timeline + hinge folding + exploded view. | the sequence reads correctly |
| **4** | `fitcheck.js` checks 1–5 with the findings list and fly-to. Fixture tests with deliberately broken inputs: wrong lap edge, plank thickness off, transom moved. | it finds mistakes, not just shows shapes |
| **5** | Heatmaps for checks 6–7. | the existing metrics become visible |
| **6** | *(later)* plywood curvature limit. | paper vs ply diverge |

Rough size: steps 1–3 are about the scale of the scale-sweep work; step 4 is
the bulk and the point; 5 is small; 6 is open.

### Testing approach

- **Exact cases first,** same as the planking tests: a flat plate must fold to
  itself, a cylinder strip must fold to the cylinder with zero residual.
- **Mutation fixtures for the checks.** Each check gets a fixture where the
  answer is known to be wrong — lap on both edges, plank thickness doubled,
  transom datum moved 1″ — and the test asserts the check names it, with roughly
  the right size. A check that has never been seen to fail has not been tested.
- **Real projects as regression fixtures:** the Pooduck and the 16′ skiff files
  both, since they broke different things.
- The viewer itself gets a browser smoke test: loads, no console errors, every
  part in the BuildModel has a mesh.

---

## 6. Open questions

1. **Port and starboard.** Show both sides (true to the build, twice the panels)
   or one side mirrored (cleaner to read)? I would default to both, with a
   one-side toggle.
2. **Moulds through the planking.** Moulds are cut to the inside of the
   planking, so in an assembled view they are hidden. Translucent planks, or a
   cutaway at a chosen station?
3. **Where should the findings go besides the Build tab?** They are real defects;
   arguably they belong in the package warnings and the Guide too, as everything
   else does.
4. **The rest of the boat.** Thwarts, inwales, breasthook and knees are not
   modelled. When they are, they slot into the timeline as further steps; the
   architecture does not need to change for them.

---

## 7. What changed in the building

- **`fold.js` is its own module.** The hinge fold is pure geometry with exact
  tests of its own (flat plate, cylinder, mirror image, isometric at every t), so
  it got its own file beside `buildmodel.js` and `fitcheck.js`.
- **The fold lands exactly, not "up to the distortion".** §3.3 said the residual
  at t = 1 would be the distortion metric. It is not: the chain triangles are the
  ones the development kept exact, so the fold reproduces the hull to 1e-13. The
  distortion lives on the *other* diagonal of each bay — which is why it is shown
  as a heatmap, not as a gap.
- **The split-pieces check was dropped.** Piece A's end and piece B's start are
  slices of one development sharing a rung — equal by construction. Exactly the
  replay trap §1 warns about; it would always pass. The butt joins are drawn
  instead.
- **The lap check measures something real.** "Does the lap overlap by the lap
  allowance" is also true by construction. What is not: a lap wider than the
  plank it lies on (round the bilge, near the ends), and the laps arriving at
  the stem and transom two planks deep — the cue to gain them.
- **Panel-vs-mould became the moulds-vs-setup-table check.** Planks and moulds
  come from the same offset sections, so they agree by construction. The setup
  table did not: it measured legs from the hull line while the moulds are cut to
  the inside of the planking. That check fired on the first real project (the
  16′ skiff, ⅜″ ply: moulds 0.12–0.17″ off their marks) and the table was fixed.
- **A backbone check was added** — the keel timber drawn up from the outside
  line shares the plank thickness with the bottom planking.
- **The transom is compared in its own expanded plane**, not width at a height:
  at the foot of a flat-bottomed transom one height has every width from the
  centreline to the chine.
- **Findings reach the Guide and the package** (open question 3, settled): a
  Guide step, `WILL NOT FIT` / `FIT CHECK` warnings, and a "Before you cut" PDF
  page.
- **Second round, from looking at the Pooduck in 3D** (the user's reports, each
  turned into a check first and then fixed):
  - *Keel doesn't join at station 2* — timbers were cut at the last sample
    before a station, 1.1″ apart. Now clipped exactly at the station; a timber
    butt check measures the faces along the timber.
  - *Planks several inches off the rabbet at station 4* — plank ends ran
    straight across a curved stem (2nd lap 1.47″ short). The stem section now
    follows the traced stem and panels are developed round it; a stem-fit
    check compares plank ends with the stem timber.
  - *Angular bends at the stations* — planks are developed through sections
    sampled between stations from the traced lines (fairing only; moulds,
    marks and joins stay on stations).
  - *No thickness* — planks and transom are drawn thick.
  - Found on the way: end sections were offset by thickness ÷ scale (wrong at
    any scale but 1); the stem section was offset across the centreline; a
    station between a raked transom's foot and head folded the bottom plank
    back on itself (now left out of the planking, and the mould is flagged).
