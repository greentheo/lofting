# Design mode — spec

**One line:** from a hull to a boat. Take the hull this app already lofts,
planks and checks, and add the rest of what makes it a boat: frames, gunwales,
knees, seats, buoyancy, a rig, oarlocks. Pick each one from a checklist, adjust
it with a few numbers, and see it come out as cut parts, a stock list, steps in
the build and weight in the Float tab.

Status: **reviewed 2026-12-04; decisions in section 10, folded in below.** Phase 0 (hydrostatics, the Float tab)
and phase 1 (gunwales, breasthook, quarter knees, thwarts and risers; the Outfit tab and stock list)
are built, phase 2 so far (moulds left in as frames, floors and floorboards), and phases 3 and 4
(buoyancy tanks; the whole boat's weight and centre, trim, heel, swamped and capsized). Steam-bent
ribs, sawn frames and the rig are waiting. Everything else is a proposal.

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

- **Moulds left in as frames.** This is **built first** (decision 1). Each
  mould is cut with notches (joggles) where the laps cross it, so the planks
  bear on it all round and it can stay in the boat.
  - While planking, the mould stays **whole**, because it is still holding the
    shape.
  - Each mould carries **cut-out lines, marked and not cut**: a frame ring of a
    set width (**2″**). It keeps solid ground at the keel and at the sheer,
    where the inwale lands. You cut it out by hand after the hull is planked,
    as much or as little as you want.
  - Per mould you choose: ring frame, part-ring (open above a seat), or
    **left solid**. A solid mould under a seat is a tank bulkhead already
    (4.4).

  Checked: the joggles against the lap positions from the planking, and the
  ring against the hull inside the planking.
- **Sawn frames** at chosen stations, with floors across the keel. Same
  shape logic as the mould ring, set at any x.
- **Steam-bent ribs** (traditional lapstrake). Spacing (**every 6–9″**), size.
  Makes a stock list (count, length along the girth, section) rather than cut
  shapes. Checked: the bend radius against the size, by the rule of thumb for
  steamed oak.
- **Floors** (**built**): across the keel at each station inside the planking,
  sitting on the hog, joggled to the laps, all cut level on top so the
  floorboards lie flat. The level is the set height over the hog where it is
  lowest; where the keel rises and a floor would be shallower than the minimum
  it is left out (a finding says where). Limber holes each side of the hog.
  Glued up from the plank ply and nested with the planks. Where a mould stays
  in as a ring frame, the frame IS the floor at its station: its floor is set
  to the same level, and the level is raised until every such ring opens out a
  floorboard wide (a finding says by how much). Checked: each floor's bearing
  points against the planks.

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
- **Floorboards** (**built**): slats fore and aft on the floors, gapped to
  drain, cleated underneath into one lift-out panel a side. Each slat runs as
  far as the hull allows at that height and stops short of any frame or floor
  it cannot rest on; it needs two supports at least. The outermost slat is
  ripped narrower to fill out to the floors' ends. Stock list. Checked: every
  slat against the top of each floor and frame under it, at both its edges.

### 4.4 Buoyancy

- **Buoyancy tanks** (**built**, stern and bow; side tanks not yet): a
  bulkhead at a station and a flat top at seat height, out to the transom or
  the stem. Where a mould stays in at that station, the frame is the
  bulkhead, solid below the top. The volume is the inside of the hull below
  the top, in 1″ slices from the hull query's breadths, checked against the
  sections' polygon areas. The floorboards stop at the bulkheads, on ledgers.
- **Foam** as an alternative (**built**): the same volume, at 2 lb/ft³.
- **Checked against two targets** (decision 3):
  1. **Swamped, crew aboard, it floats level enough to bail.** The lowest point
     of the sheer stays clear of the water by a margin. **3″** is a rule of
     thumb for bailing in a chop. It must also float near-level fore and aft
     and side to side, so the tanks are split fore and aft around the centre
     of gravity.
  2. **Capsized, it does not sink.** Air in the tanks, plus the wood's own
     buoyancy, is more than everything that sinks: hull, rig, fittings, gear.
     The crew in the water float themselves. Tanks placed high and outboard
     also keep it from settling upside down.

  The Float tab grows "swamped" and "capsized" cases. Wood floats by itself
  and that counts; metal fittings and ballast do not.

### 4.5 Rowing

- **Oarlocks**: sockets and pads. The default position is about **12″ aft of
  the thwart's aft edge**. The spread is the sheer breadth there.
- **Oar length** from the spread, by the old rule of thumb that the inboard is
  about **7/25** of the oar.

### 4.6 Rig

- **Decided default** (decision 2): a sailing rig.
  - The mast and boom **come down** for trailering or rowing: an unstayed mast,
    stepped through a partner into a step, with every spar short enough to
    stow inside the boat.
  - The default sail is a **single gaff mainsail** (decision 6): four-sided,
    with the gaff along its head and the boom along its foot, both on jaws
    that sit round the mast.
    - It needs **two halyards**, throat and peak. The gaff and boom slide off
      the mast, so the whole rig strikes into the boat.
    - A gaff rig wants a shorter mast than a triangular sail of the same area,
      which helps it stow.
  - A **gaff ketch** (two unstayed masts, gaff main and a smaller mizzen) is
    the other option.
  - Past about 16′, an unstayed gaff mast gets heavy. There the options are a
    light shroud and forestay set, or a **tabernacle** (a hinged mast foot)
    so the mast still comes down.
  - The spars go in the stock list, laminated from big-box stock: mast, gaff,
    boom, and the jaws, cut as sheet parts.
- **Mast step** on the hog and **mast partner** (in a thwart or a partner
  knee), sized so the mast lifts straight out. You set: rig type (gaff by
  default, gaff ketch, balanced lug, sprit, gunter, leg-o'-mutton) and sail
  area. The mast x comes from balance: the sail's centre of effort leads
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
- **It speaks big-box sizes** (decision 4).
  - Lumber is listed by nominal size, with the actual size beside it: 1×2 is
    ¾ × 1½″, 1×4 is ¾ × 3½″, 2×4 is 1½ × 3½″.
  - Lengths are 8, 10, 12 and 16′. Anything longer is scarfed, and the list
    says where.
  - Strips are ripped from wider boards. A bent inwale is two or three thin
    strips laminated, not one stick.
  - Species are what big-box stores carry: Douglas fir, pine, poplar, and
    cedar where stocked.
  - The list warns against pressure-treated lumber (glue fails on it) and red
    oak (open-grained; it wicks water and rots).
  - Big-box plywood is not marine ply. The list says so wherever it calls for
    ply that stays wet.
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

## 7. Float: from estimate to whole boat (phases 0, 3 and 4 built)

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

**Built (phases 3 and 4), in `mass.js` and `stability.js`:**

- **Weight and centre** of every part, from its shape as it stands in the
  build model. Planks use their triangles on the hull; plates use their 3D
  polygons; sticks are swept through their cross-sections. The crew sit on
  the first thwart, 10″ above it.
- **Trim**: sunk and trimmed until the centre of buoyancy is under the centre
  of gravity. Each bay's fore-and-aft moment is integrated exactly, since
  area × x is quadratic across a bay.
- **Heel**: each section is mirrored whole and closed across at the sheer,
  then clipped by the tilted water plane. That gives a GZ curve, GM from its
  slope at upright, and the downflooding angle (water over the low gunwale).
  Also the heel with the crew shifted a foot, and to the gunwale.
- **Swamped**: floated on the tanks' air and the wood's own volume, free to
  trim. Checked against a sheer at least 3″ clear, and it says which end is
  short.
- **Capsized**: air plus wood against the whole boat.
- **Waterline in the Build view**: the light, loaded or swamped water plane
  drawn on the finished boat, trimmed as floated, with a note of draft, trim
  and the sheer's clearance.
- **Tank placement and height from the float**: the stations stay where the
  designer put them (the moulds are cut there). What the float moves is which
  station each tank bulkhead stands at, and how high each tank goes: from seat
  height to 1″ under the sheer, in 1″ steps.
  - **Crew room**: the stern bulkhead 30″ aft of the seat, for a rower's
    legs; the bow bulkhead 12″ forward of it; none under a thwart.
  - **Quick float**: tanks re-planned, with their bulkheads and tops
    reweighed from their slices, swapped for the present tanks' wood.
    Without that swap the answer depended on where the tanks started: with
    frames in, a bulkhead station's mould is solid up to the tank top.
  - **Full float**: cells within 2½ (inches short plus degrees off) of
    passing, smallest first up to the first that passes in full, are built
    in full.
  - **Grid**: shown per placement; a click puts the tanks there. Tops above
    the swamped waterline add storage and capsized lift, not swamped lift.
  - **Later**: bulkheads between stations, where no mould stays in. A cabin
    is a bigger idea, not yet.
- All of it is tested against a box barge's closed forms.

**Still to do:** a Float page in the PDF. Spars and gear will carry weight once the rig is in.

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
| 1 | `hullquery.js`, feature registry, stock list, Outfit tab; inwale/outwale, breasthook, quarter knees, thwarts, risers | **built**: a Pooduck with gunwales and seats comes out of the PDF, the nest and the build |
| 2 | Frames: **moulds left in** with joggles and marked cut-out lines first (**built**); floors and floorboards (**built**); then sawn frames; steam-bent ribs deferred | joggles match the laps by check; cut-out lines on every mould (**done**); floorboards sit on the floors by check (**done**) |
| 3 | Buoyancy tanks / foam; swamped and capsized cases in Float | **built**: swamped with crew: bailable freeboard, near level; capsized: does not sink - both checked in the Float tab |
| 4 | Weights and centres from every feature; trim and GM | **built**: the Float tab shows the whole boat, trimmed and heeled, not the bare hull |
| 5 | Rig (removable gaff, or gaff ketch: step, partner, spars, board trunk, rudder) with CE/CLR balance; rowing (oarlocks, oars) | mast position comes out of the balance rule, its hole lines up, and every spar stows inside the boat |
| 6 | Derive from a parent; archetypes A–E (section 8); sternpost for double-enders | a færing-type double-ender lofted, planked and built |

## 10. Questions for Theo (answered 2026-12-04)

1. **How is your Pooduck framed?** Moulds left in, sawn frames, ribs, or
   frameless glued-lap with just floors? That decides what phase 2 builds
   first. - I don't have a preference, all options would be nice, but let's start with the simplest of Moulds/stations left in that can be hand cut to create space or options as needed after hull is completed.
2. **Rig, or oars only?** If a rig, which type? That decides whether phase 5
   is early or late. - Default to rig for sailing.  Mast and boom that can be takedn down (for trailering or rowing).  Default to ketch rig or single mainsail (i forget what it's called, the big square sail).
3. **Buoyancy standard**: "floats swamped with crew aboard, level enough to
   bail", or something stricter? - level enough to bail, and flotation so that if it flips over it wont sink.
4. **Lumber**: what sections can you actually buy? The stock list should
   speak in the sizes at your yard. - preetty much all sizes available at big box hardware store e.g. homedepot
5. **Phase 1 order**: gunwales and seats first is my suggestion, because
   they're the most visible and they exercise the stock list. Agree? - Agree

**Follow-up:**

6. **"The big square sail" with a boom**: is that a balanced lug, a square
   sail or a gaff? - **Gaff** (answered 2026-12-04). The default is a single
   gaff main, with a gaff ketch as the option (4.6).
