# Design mode — spec

**One line:** from a hull to a boat. Take the hull this app already lofts,
planks and checks, and add the rest of what makes it a boat: frames, gunwales,
knees, seats, buoyancy, a rig, oarlocks. Pick each one from a checklist, adjust
it with a few numbers, and see it come out as cut parts, a stock list, steps in
the build and weight in the Float tab.

Status: **draft for review, 2026-12-04.** Phase 0 (hydrostatics, the Float tab)
is built. Everything else is a proposal. The questions for Theo are at the end.

---

## 1. What this is, and what it is not

It is **a wooden-boat modeller with a fixed vocabulary.** It knows what an
inwale is, what a thwart is, how a breasthook sits. You do not draw them. You
switch them on, and they are worked out from the hull you already have plus a
few numbers you can change: seat height, inwale size, where the mast goes.

It is **not a general 3D CAD program.** There is no free modelling and no
sketching on faces. That is another project. The vocabulary is the point: a
fixed set of features means each one can know its own rules of thumb, check
itself against the hull, and come out as parts a builder can cut.

**The hull comes first, and new hulls come later.** Shaping new hulls (from
archetypes, or by stretching a parent) is in the plan (section 8), after
outfitting. Most of the work of building a boat is the outfitting, and that is
where the drawings are vaguest.

## 2. The rules every feature keeps

These are the habits that made the planking and the virtual build work. They
apply to every feature.

1. **Worked out from the hull, never drawn.** A feature reads the hull (its
   sections, sheer, laps, stem and transom) and makes its parts. Change the
   hull, the scale or the plank thickness, and every feature follows.
2. **A few numbers, each with a default, and the default says where it came
   from.** For example: "seat 9″ above the floorboards: a common rule of thumb
   for rowing." Defaults are rules of thumb and are labelled that way.
3. **Out the same pipeline as the hull.** Sheet parts go into the cut list,
   the nest, the DXF and the PDF. Lumber goes into a new **stock list**
   (section 5). Every part gets a build step and shows in the Build tab.
4. **Checked by a second calculation.** Each feature carries at least one
   check that compares it with something made by different code. A thwart is
   checked against the hull breadth at its height, a breasthook against the
   inwales it joins, a tank's air against the buoyancy it was sized for. A
   check that cannot fail proves nothing: every check gets a test that breaks
   the feature and expects it to be caught.
5. **Weight and centre into the Float tab.** Every part reports its weight
   and where it sits. That turns the Float tab's estimate of the bare hull into
   the whole boat, and gives a real centre of gravity. With that, trim and GM
   come out of the numbers instead of being left to judgement (section 7).
6. **Modelled in 3D on the hull first, flattened second.** A part is shaped
   where it goes: a bulkhead in the plane of its section, a tank top across
   the hull, an inwale bent along the sheer. It is checked there against the
   hull and its neighbours. Only then is it unbent to the flat shape you cut,
   by the same development the planks use. Flat-in-place parts (knees,
   bulkheads, thwarts) need no development. Curved ply (decks, tank tops that
   follow the sheer) does, and gets the twist check the planks get. Same rule
   as the planks: `flat[i]` and `target[i]` are the same physical point.

## 3. What features need from the hull

Every feature asks the hull the same few questions, so they get answered once,
in one module (`hullquery.js`), from the code that already exists:

| question | from |
|---|---|
| half-breadth at (x, z), outside and inside the planking | sections + `offsetSection` |
| the section at any x, not only at stations | the fairing sections in `plankedSections` |
| the sheer at x: height, breadth, flare angle, plan angle | sheer edge curves |
| where each lap lands at x, and the joggle it needs | planking landings, lap and plank thickness |
| girth from the sheer down to a point | planking rungs |
| the stem and transom faces, the keel's top at x | `backbone.js`, `transom.js` |
| area and volume below a height, between two x's | `hydro.js` (built) |

## 4. The checklist

Grouped the way a builder works. Each entry lists **what it makes**, **what
you set**, and **what it is checked against**. Bold defaults are rules of
thumb, labelled as such in the app.

### 4.1 Frames

- **Moulds left in as frames** (common in glued-lap ply). Each mould is cut as
  a ring: its outline less a frame width, with notches (joggles) where the laps
  cross it. You set: frame width (**2″**), which stations. Checked: the joggles
  against the lap positions from the planking; the ring against the hull
  inside the planking.
- **Sawn frames** at chosen stations, with floors across the keel. Same
  shape logic as the mould ring, set at any x.
- **Steam-bent ribs** (traditional lapstrake). Spacing (**every 6–9″**), size.
  Makes a stock list (count, length along the girth, section) rather than cut
  shapes. Checked: the bend radius against the size, by the rule of thumb for
  steamed oak.
- **Floors**: across the keel at each frame. Cut shapes from the section,
  limbers (drain holes) at the keel.

### 4.2 Along the sheer

- **Inwale and outwale** (or a sheer clamp and rubrail). You set: section
  (**¾ × 1″**, often laminated in two layers to take the bend), solid or open
  with spacer blocks. Stock list: lengths along the sheer with scarfs, and the
  bevel along the length (the flare angle). Checked: the bend against the
  section; the length against the stock available.
- **Breasthook** at the bow and **quarter knees** at the transom. Cut shapes
  taken from the angle the sheers meet at in plan, with the grain direction
  marked. Checked: their arms against the inwale ends they land on.
- **Transom knee**, and a **stem knee** where the keel joins the stem.

### 4.3 Seating

- **Thwarts**: centre, aft (stern sheets) and bow. You set: x position and
  height. The default height is **9″ above the floorboards**. The default x for
  a solo rower is the centre of buoyancy at the loaded waterline, which the
  Float tab already works out. Made: a cut board whose ends are bevelled to the
  flare at that height. Checked: its length against the hull breadth at that x
  and height, inside the riser.
- **Risers**: the strip along the hull that the thwarts sit on, at a set
  height under the seats. Stock list.
- **Thwart knees** (hanging knees), if wanted.
- **Floorboards**: slats over the frames. Cut list from the hull breadth at
  floor height.

### 4.4 Buoyancy

- **Buoyancy tanks**: under the stern sheets, under the bow seat, and side
  tanks. Their bulkheads are hull sections at a chosen x, which this app
  already makes. The tops are flat panels. Their volume comes from `hydro.js`,
  integrating between the bulkheads.
- **Foam blocks** as an alternative: a volume, and where it goes.
- **Checked against a target**: enough air to float the swamped boat with a
  margin, and level, so it can be bailed. The Float tab grows a "swamped" case.
  Wood floats by itself and that counts; metal fittings and ballast do not.

### 4.5 Rowing

- **Oarlocks**: sockets and pads. The default position is about **12″ aft of
  the thwart's aft edge**. The spread is the sheer breadth there.
- **Oar length** from the spread, by the old rule of thumb that the inboard is
  about **7/25** of the oar.

### 4.6 Rig

- **Mast step** on the hog and **mast partner** (in a thwart or a partner
  knee). You set: rig type (sprit, balanced lug, gunter, leg-o'-mutton) and
  sail area. The mast x comes from balance: the sail's centre of effort leads
  the hull's centre of lateral resistance by **about 5–15% of LWL**, depending
  on rig. The app works out the centre of lateral resistance from the profile
  and the board. Checked: the hole in the partner against the step, plumb or
  at the rake you set.
- **Centreboard or daggerboard trunk**: the case logs on the hog, the board
  shape, the slot through the keel. Checked: the slot against the keel and the
  frames, so it lands between floors.
- **Rudder, tiller, gudgeons and pintles** on the transom (or sternpost).
  Rudder area as a share of the lateral plane.

### 4.7 Small things that still need a place

Skeg, rubbing strips, stem band, painter eye, drain plug, lifting handles.
These are mostly positions on the hull and lines on the parts list, not
shapes.

## 5. Two kinds of parts: sheet and stick

Everything so far has been sheet: plywood shapes, nested on 4×8s. Outfitting is
mostly **stick**: lumber cut to length, often bent, bevelled and scarfed. It
needs its own output:

- **Stock list**: for each piece, the finished section, length, bevel (and
  whether it changes along the length), and where the scarfs go. The pieces
  are grouped by section so you can buy lumber off the list.
- In the PDF and the zip, beside the cut sheets.
- In the 3D view, drawn as a section swept along its curve.

Sheet features (breasthook, knees, bulkheads, thwarts, floors) go into the
existing nest unchanged.

## 6. How it's built

- **The project** gets a `features` list: `[{id, type, enabled, params}]`.
  Only what you set is saved; everything else is worked out again on load.
- **The feature registry**: one small module per feature type, each with the
  same parts:
  - `defaults(hull)` gives the numbers, each with where it came from;
  - `parts(hull, params)` gives sheet parts and stick parts, in boat
    coordinates, with their flat shapes;
  - `steps` gives where it goes in the build order (most come after turning
    the hull over);
  - `checks(model)` gives its fit checks, in the same form as fitcheck;
  - `mass(parts)` gives weight and centre;
  - `fields` gives what the panel shows for editing.
- **The Outfit tab**: the checklist, grouped as in section 4. Each item shows
  whether it is in, its numbers, and its warnings. Clicking one shows it in the
  Build view. Each item also gets the same Try / Apply / Undo fixes the hull
  findings have.
- **`collectParts`, the nest, the PDF, the zip and `buildModel`** take feature
  parts the same way they take hull parts, so nothing downstream needs a
  special case.

## 7. Float: from estimate to whole boat (phase 0 built, more to come)

**Built (phase 0):**

- `hydro.js` integrates the hull sections below a waterline. From that it
  gives displacement, draft, freeboard, waterline length and beam, pounds per
  inch, the centre of buoyancy, KB, BM, KM, and the block and prismatic
  coefficients.
- It finds the waterline for any weight.
- Capacity uses the US Coast Guard capacity-plate rule:
  - 33 CFR 183.37 (oars, or a motor of 2 hp or less): 3/10 of (maximum
    displacement − boat weight);
  - 183.35 (outboards): 1/5 of the same.

  It is quoted as that rule and certifies nothing.
- The hull weight is estimated from the cut parts (ply area × thickness ×
  density, plus timber) with 15% added for glue, fastenings and paint.
- Tests check it against shapes with closed-form answers (a box barge, a vee).

**Next, once features carry weight:**

- The whole boat's weight and centre of gravity (LCG, KG), from the features.
- **Trim**: float at the LCG, not level. That needs an iteration in trim as
  well as draft.
- **GM = KM − KG**, for the crew on the thwarts where the seats actually are.
- **Swamped**: the boat full of water, floating on its tanks and its wood.
  The buoyancy target in 4.4 is checked against this.
- The waterline drawn in the Build view, and a Float page in the PDF.

## 8. New hulls (later)

1. **Derive from a parent.** Take a lofted hull and stretch length, beam and
   depth independently, then adjust sheer spring, rocker and transom width.
   Stretching each axis by a different amount maps straight lines to straight
   lines and planes to planes. So a plank surface that flat ply could bend
   onto stays one that flat ply can bend onto: a parent that planks well gives
   a child that planks well.
2. **Archetypes.** Five starting hulls, all 25′ or under. Each is a parent
   to derive from, built from **our own parametric lines**, never traced from
   a particular designer's plan. Each row lists what the app has to learn
   before it can build that type.

   | | type | length | built as | propulsion | what the app needs first |
   |---|---|---|---|---|---|
   | A | **Flat-bottom skiff** (and its narrow cousin, the dory) | 10–18′ | ply or plank bottom in one piece across the centreline; one or two side planks a side; chine logs, a few frames; transom | oars, sprit or lug sail, small outboard | a bottom panel that spans the centreline (today every plank is a half, port and starboard) |
   | B | **Glued-lap round-bilge dinghy** (and the pram, its blunt-bowed cousin) | 8–16′ | 4–6 ply strakes a side on a hog, transom, built over moulds | oars, sail | nothing: this is the Pooduck, which already works end to end |
   | C | **Nordic double-ender** (færing type) | 14–22′ | 3–4 broad lapstrakes a side, high stem and sternpost, frames fitted to the planked shell | oars, a square or sprit sail | a **sternpost** as a real aft end. Frames shaped *to the planked shell* (rule 6). Broad planks twist hard at the ends, so the twist check matters |
   | D | **Paddle craft**: multi-chine canoe and kayak | 12–18′ | stitch-and-glue ply panels, double-ended. A strip-built canoe is the variant | paddle | double ends (C's sternpost). Narrow and low, so **stability** (GM, phase 4) is the number that matters. Strip-building: moulds + strip count/length instead of panels. The Coast Guard capacity rule does not cover canoes and kayaks, so the Float tab says so and gives its own figures |
   | E | **Outboard skiff / runabout** | 14–22′ | ply V-bottom (deadrise, chines, spray rails) on frames, chine logs and battens; motor well; a runabout adds decks and a console | outboard | a **V-bottom with deadrise** (a centreline keel landing, two bottom panels). Motor-well and transom-height features. Planing checks: weight per foot of length, and the Coast Guard's horsepower-capacity rule for small outboard boats. Decks are curved ply, so rule 6 applies |

   Suggested order: **B → A → C → D → E**.
   - B already works.
   - A is one change away.
   - C is the one you asked for, and its sternpost unlocks D.
   - E is the furthest from a rowing boat, so it comes last.
   - The dory and the pram come almost free as variants of A and B.
3. Only after that: a hull from bare numbers.

## 9. Phases

| phase | what | done when |
|---|---|---|
| 0 | Hydrostatics + Float tab | **built** |
| 1 | `hullquery.js`, feature registry, stock list, Outfit tab; inwale/outwale, breasthook, quarter knees, thwarts, risers | a Pooduck with gunwales and seats comes out of the PDF, the nest and the build |
| 2 | Frames: moulds-as-frames with joggles, sawn frames, ribs, floors, floorboards | joggles match the laps by check |
| 3 | Buoyancy tanks / foam, swamped case in Float | the swamped boat floats level, by the numbers |
| 4 | Weights and centres from every feature; trim and GM | the Float tab shows the whole boat, not the bare hull |
| 5 | Rowing (oarlocks, oars) and rig (step, partner, trunk, rudder), with CE/CLR balance | mast position comes out of the balance rule, and its hole lines up |
| 6 | Derive from a parent; archetypes A–E (section 8); sternpost for double-enders | a færing-type double-ender lofted, planked and built |

## 10. Questions for Theo

1. **How is your Pooduck framed?** Moulds left in, sawn frames, ribs, or
   frameless glued-lap with just floors? That decides what phase 2 builds
   first.
2. **Rig, or oars only?** If a rig, which type? That decides whether phase 5
   is early or late.
3. **Buoyancy standard**: "floats swamped with crew aboard, level enough to
   bail", or something stricter?
4. **Lumber**: what sections can you actually buy? The stock list should
   speak in the sizes at your yard.
5. **Phase 1 order**: gunwales and seats first is my suggestion, because
   they're the most visible and they exercise the stock list. Agree?
