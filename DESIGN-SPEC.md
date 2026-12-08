# Design mode — spec

**One line:** from a hull to a boat. Take the hull this app already lofts,
planks and checks, and add the rest of what makes it a boat: frames, gunwales,
knees, seats, buoyancy, a rig, oarlocks. Pick each one from a checklist, adjust
it with a few numbers, and see it come out as cut parts, a stock list, steps in
the build and weight in the Float tab.

Status: **reviewed 2026-12-04; decisions in section 10, folded in below.** Phase 0 (hydrostatics, the Float tab)
and phase 1 (gunwales, breasthook, quarter knees, thwarts and risers; the Outfit tab and stock list)
are built, phase 2 so far (moulds left in as frames, floors and floorboards), phases 3 and 4
(buoyancy tanks; the whole boat's weight and centre, trim, heel, swamped and capsized) and the
decks (4.8, 2026-12-05). Next, in order: phase 5 (rowing, then the rig), then new hulls starting
with the glued-lap dinghy and the flat-bottom skiff. Steam-bent ribs and sawn frames are waiting.
Everything else is a proposal.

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

### 4.5 Rowing (built)

- **Oarlocks**: top-mount sockets in hardwood pads, about **12″ aft of the
  rowing thwart's aft edge**. The pin stands over the middle of the gunwale in
  plan (inwale inner face to outwale outer face, each counted square to the
  flaring side; decked, to the deck's edge). The spread is pin to pin.
- **Pads** are scribed to what they sit on at their four corners: the gunwale
  (inwale top leaning up inboard, plank edge level, outwale leaning down
  outboard) or the side deck. Their depth brings the throat to about 7″ above
  the seat, ¾″ to 4″ deep.
- **Oar length** from the spread: inboard = spread/2 + overlap/2, oar =
  inboard × 25/7, bought to the nearest 6″; or made from 2×4 blanks.
- Oars are gear: drawn shipped, not weighed.
- Checked (each with a mutation test): pad bedding within ⅛″, throat 6–9″
  above the seat, pin over the gunwale, oars stow inside the boat.

### 4.6 Rig

**Built (2026-12-07): the gaff main on an unstayed mast** (`js/rig.js`).
- Area from SA/D (default 18) on D = the boat as built without the rig, plus
  the crew (a second pass through the model with the rig left out). The rig's
  own ~30 lb is not in D.
- The sail's proportions, as fractions of the boom: luff 0.55, gaff 0.8 at 30°
  off the mast. Its area is k·B², so the boom follows the area.
- CLR: the centroid of the lateral plane (transom, keel line, stem) clipped at
  the loaded level waterline, plus the daggerboard's area.
- Daggerboard: 4.5% of SA, aspect 3, ¾″ thick; centre at the hull's CLR,
  moved (up to 18″) until its trunk misses floors, frames left in and tank
  bulkheads. Trunk: sides of ½″ (plank ply layers) on 1½″ logs, ¾″ posts,
  top 4″ over the loaded waterline (or the thwart's top, if it crosses one).
- Rudder: kick-up, 2% of SA below the waterline, aspect 2; ½″ ply cheeks; a
  tiller 0.3 of the length (30–48″).
- Mast x: CE = CLR + lead·LWL, lead 0.08 by default; the luff on the mast's
  aft face. Mast diameter about 1/40 of its height above the partner, at
  least 2″; boom 0.8 and gaff 0.7 of it.
- Partner: a thwart the mast passes through; otherwise a board under the
  inwales, or under the foredeck in place of any beam where the mast goes.
- Wind heel: F = ½ρV²·1.2·A beam on, at the CE, against the CLR, ∝ cos²
  heel; against W·GZ, plus the crew's weight times the gunwale's reach when
  sitting out. Reported as the steady wind that reaches the downflooding
  angle.
- Checks (each with a mutation test): heel in the step, partner over the step,
  the mast through thwarts, beams, floors or tanks, spars stowing, lead 5–15%,
  the trunk clear of floors/frames/bulkheads, its top 2″+ above the water.

The plan as specified:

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
- **Daggerboard trunk** (decision 10; a centreboard is the option): the case logs on the hog, the board
  shape, the slot through the keel. Checked: the slot against the keel and the
  frames, so it lands between floors.
- **Rudder, tiller, gudgeons and pintles** on the transom (or sternpost), the blade
  **kick-up** (decision 11): pivoting in a cheek-piece stock so it lifts on the beach.
  Rudder area as a share of the lateral plane.
- **Sail area** (proposed default): from the sail area to displacement
  ratio, SA / (displacement in ft³)^⅔, at the loaded displacement the Float
  tab already works out. The default is **about 18**, a moderate figure for a
  family daysailer; racing dinghies run higher. You can type an area
  instead.
- **Checked in the Float tab** (proposed): the wind that heels it to the
  downflooding angle. The heeling arm is the sail's pressure times the height
  of its centre of effort above the centre of lateral resistance, falling off
  as cos²(heel). Set against the righting arm curve, it answers "what gust
  puts the coaming under", with the crew sitting in and sitting out.
  Spars, sail and board weigh in at their places, and the mast's weight goes
  high.
- **Order inside phase 5** (proposed):
  1. rowing (oarlocks and oars: small, and it exercises fittings on the
     inwale);
  2. spars, step, partner and the sail plan, with the balance rule and the
     wind-heel check;
  3. the board case and board;
  4. the rudder and tiller.

### 4.7 Small things that still need a place

Skeg, rubbing strips, stem band, painter eye, drain plug, lifting handles.
These are mostly positions on the hull and lines on the parts list, not
shapes.

### 4.8 Decks (built 2026-12-05: `deck.js`)

A deck closes the ends and sides of the open boat so a heel or a wave does
not put water straight in. On the Pooduck the water came over the gunwale at
25° of heel; with the default side decks and coaming it comes over the
coaming at about 43°.

**What it makes**

- **Foredeck**: from the stem aft to a deck beam at a station. The default
  is the bow tank's bulkhead station when there is a bow tank, so the deck
  closes over the tank and the beam there carries the coaming's front;
  otherwise **30% of the length** in from the stem. It is **two halves**,
  centreline to deck edge, meeting over a **king plank** (2½″ wide) let into
  the beam tops: a crowned deck bends both ways across its full width, and
  each half bends nearly one way only. The locker between the bow tank top
  and the deck stays **open aft**, so there is no foredeck hatch.
- **Side decks**: along each side from the foredeck to the transom (or the
  aft deck), **5″ wide** from the outside of the planking. Wide enough to sit
  out on, narrow enough to leave the cockpit open (a rule of thumb for a
  12–16′ dinghy). Constant width for now; a taper is later.
- **Aft deck**: off by default on a transom dinghy, whose stern sheets are
  the seat. On, it runs forward from the transom to a beam at a station (the
  stern tank's bulkhead by default), in two halves like the foredeck.
- **Deck beams**: athwartships, every **12″** at most, evenly spaced between
  the supports (the cockpit beam, the breasthook, the quarter knees), sawn to
  the camber from lumber deep enough for depth plus crown. Full beams under
  the foredeck run inwale to inwale; half beams under the side decks run from
  the inwale's inner face to the carlin's outer face. No beam forward of the
  breasthook.
- **Carlins**: fore-and-aft under the side decks' inner edge, ¾ × 1½″ in two
  laminated strips by default, from the quarter knees to the cockpit beam.
- **Coaming**: plumb ply against the carlins' inner faces, **2½″ above the
  deck**, from the carlin's bottom up; and a front piece against the cockpit
  beam, its top following the camber. A plumb strip flattens exactly (along
  its length in plan, and straight up), so it needs no development; sides
  longer than the sheet are cut at a beam and butt-blocked.
- **Deck plywood**: **¼″ (6 mm)** by default, its own stock (Theo,
  2026-12-07: the plank ply, ½″ on the Pooduck, made the deck 43 lb). It
  nests on its own sheets, labelled with the stock, unless it is the plank
  ply. Layers can be laminated for thickness; the coaming is two layers of
  it. Glued and screwed to the beams, carlins and inwales; the inwale tops
  are bevelled to the camber.
- **Ports**: a **6″ screw-in inspection port** (a bought fitting, O-ring
  sealed) in each tank top, so a tank can be opened and dried and still
  counts as buoyancy. It is placed on the centreline in the longest clear
  stretch of the top, marked on the cut part as a circle, and listed under
  Hardware in the stock list.

**The shape: curved plywood (rule 6)**

The deck surface is the top of the beams:
`z = zs(x) + crown(x) · (1 − (y/Y(x))²)`, with zs the sheer (the inwale's
top), Y the half-breadth at the outside of the planking, and the crown
**⅜″ per foot** of the deck's full width (a common rule of thumb).

Each piece is unrolled row by row (`developRows`): rows along the boat at
fractions of the width (four rows on a half deck, three on a side deck),
rungs across it at every beam and every ~3″ between. Every row and rung
length is kept, and one diagonal of each cell; the other diagonal is the
error. That is the planks' development generalised from two edges to
several, so the width across a cambered half deck is its girth, not the
chord. Pieces longer than the sheet are cut at a beam, so every butt lands
on one. The Pooduck's foredeck halves come out with 0.016″ distortion.

**What you set** (Outfit tab): foredeck, side decks and aft deck on or off;
foredeck back to (station, or automatic) and aft deck forward to; side deck
width; camber per foot; deck ply layers; beam spacing, depth and thickness;
carlin size and strips; king plank width; coaming height and ply layers;
and on the tanks, ports on or off and their size.

**Checked against** (rule 4: each by something made by different code;
`checkDeck` and `checkPorts` in fitcheck.js, each with a test that breaks
the part and expects it caught):
1. **The deck edge lies on the sheer plank**: each deck piece's outer row
   against the top edge of the sheer plank as developed, plus the plank's
   thickness.
2. **Every beam end meets the inwale**: against the inner face of the inwale
   as swept along the sheer, with at least ½″ of overlap in height to fasten
   through.
3. **The deck lies flat**: the cut shape against the piece on the beams,
   over two-foot diagonals between every pair of rows. Warn at ⅛″.
4. **The carlins and coaming bend**: the carlins by the inwales' rule (about
   50× the strip thickness), the coaming by a plywood rule of thumb (about
   100× its thickness).
5. **What is under the deck clears it**: every tank top ½″ under the beams
   above it (the tank search keeps its heights there too), and no beam into
   the breasthook. The mast partner joins this in phase 5.
6. **Ports**: wood all round the hole (1″), clear of frames and bulkheads,
   and 2″ under the deck and its framing to turn the lid.

**Float.** The deck, beams, carlins and coaming weigh in like every other
part (a new line in the weight table). The downflooding angle is where the
water first reaches the coaming top (or the deck's inner edge with no
coaming), the front coaming, or the transom's top between the carlins,
where the cockpit is open aft. The side view draws the foredeck's crown and
the coaming; the view from astern draws the deck in that section and marks
the coaming where the water comes in.

**Build order**: after the tanks (sealed, ports fitted, before they are
decked over), before the floorboards:
1. deck framing: beams, carlins, king plank;
2. deck panels, glued and screwed;
3. coaming.

**Later, on the same work**: tapered side decks; a cuddy or cabin, its sides
on the carlins and its cambered top the same development as the deck. Not
specced until there is a hull big enough to want one (section 8).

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

1. **Derive from a parent.** *Built 2026-12-07 for length, beam and depth*
   (`js/derive.js`, Scale tab): each view's calibration is stretched (inches
   per pixel along and across, the datum with it) and the stations moved, so
   every module reads the same affine hull. Sheer spring, rocker and transom
   width (not affine) are still to come. Take a lofted hull and stretch length, beam and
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

   **Built 2026-12-07: A**, the flat-bottom skiff and the dory
   (`js/archetypes.js`): parametric lines written as a project, one pixel to
   the inch, the bottom's centreline named so no keel timber is made; sized by
   length with beam and depth as its square root and stations kept near the
   14′ spacing, plus a half station in the bow bay; clean of build errors at
   every length offered. A flat bottom is cut as one panel across the
   centreline (`acrossCentreline` in `cadexport.js`). B is the derive tool on
   the Pooduck (8.1).

   **Built 2026-12-07: C**, the færing (`faering()` in `js/archetypes.js`):
   four broad lapstrakes on a keel, stem and **sternpost**. A profile curve
   named `Sternpost` makes the aft end a post: derived like the stem
   (followFace, bearding forward), planks fanned round it (`tail` in
   `developStrip`, first bay laid across the other diagonal so the fan hinges
   on rung 1's upper corner), a sternpost backbone timber, the stem-fit check
   run at both ends. Clean of build errors at 14–22′. What it reports is
   real: the broad planks twist about ¼–⅓″ in the post's bay, and the keel
   timber sits about ⅝″ into the garboard's V. Frames fitted to the planked
   shell (rule 6) are built too: the `sawnFrames` feature (`shellSection`
   and `sawnFrames` in `js/frames.js`) takes a section of the planked shell
   at any x from the strakes' landings and lap edges, cuts it like a mould
   left in (joggles, ring, floor, knee), and the Build tab fits it after the
   planking and checks it against the planks as cut.

   **Built 2026-12-07: D**, the canoe and the kayak (`canoe()`, `kayak()`
   in `js/archetypes.js`), on the færing's double-ended lines (`doubleEnder`):
   two chines a side as landings, lap 0, a `Bottom centreline` so no keel
   timber is made, a ½″ inner stem and sternpost. The canoe's seats carry a
   `crew` share (the Float tab's crew centre is those seats weighted); a kayak
   decked at both ends seats its paddler in the cockpit. Propulsion `paddle`
   replaces the Coast Guard capacity rule (which excludes canoes and kayaks)
   with the load at 6″ of freeboard, 3″ decked. Deck beams now find the
   inwale's real face on a flared side. The strip-built canoe is still to do.

   **Built 2026-12-07: E**, the runabout (`runabout()` in
   `js/archetypes.js`): a ply V-bottom, 12° deadrise aft deepening forward,
   the chine meeting the stem low so the forward bottom bay twists only about
   ¼″, an outer keel as a `structure` curve, spray rails (`sprayRails`), foam
   tanks. Propulsion is the `propulsion` feature (`js/propulsion.js`): an
   outboard (transom notch to the shaft, motor board, a self-draining well)
   or an inboard electric (beds, shaft log, propeller clearance, transom
   rudder, battery box). Machinery is weighed without the glue-and-paint
   allowance (`mass.js`). The Float tab's capacity rule follows the motor
   (183.35 outboard, 183.33 inboard), with the 183.53 horsepower rule,
   Crouch's planing speed and Gerr's displacement speed and range. The sheer
   is now cut level: the offset sheer point stays at the sheer's height
   (`offsetSection`), which a flared transom needed.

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
| 2 | Frames: **moulds left in** with joggles and marked cut-out lines first (**built**); floors and floorboards (**built**); then sawn frames (**built**, fitted to the planked shell); steam-bent ribs deferred | joggles match the laps by check; cut-out lines on every mould (**done**); floorboards sit on the floors by check (**done**) |
| 3 | Buoyancy tanks / foam; swamped and capsized cases in Float | **built**: swamped with crew: bailable freeboard, near level; capsized: does not sink - both checked in the Float tab |
| 4 | Weights and centres from every feature; trim and GM | **built**: the Float tab shows the whole boat, trimmed and heeled, not the bare hull |
| 4½ | **Decks** (4.8): foredeck, side decks, aft deck, beams, carlins, coaming; ports in the tank tops; the first curved plywood, developed and checked like the planks | **built**: the deck lies flat and bends by check, every beam meets the inwales, and the Float tab floods over the coaming (Pooduck: 25° → about 43°) |
| 5 | Rowing (oarlocks, oars), then the rig (removable gaff, or gaff ketch: step, partner, spars, board trunk, rudder) with CE/CLR balance and the wind-heel check | mast position comes out of the balance rule, its hole lines up, every spar stows inside the boat, and the Float tab names the gust that puts the coaming under |
| 6 | New hulls, starting with **B** (derive a glued-lap dinghy from the Pooduck: stretch length, beam and depth) and **A** (the flat-bottom skiff, and the dory with it); then C–E (section 8) | a stretched Pooduck and a flat-bottom skiff each lofted, planked, outfitted and floated end to end |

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

**For the deck and phase 5 (answered 2026-12-05):** defaults throughout (7, 8), small airtight
screw-in ports (9), a **daggerboard** (10), a **kick-up rudder** (11), sail area from the rule (12).

7. **Side decks and coaming on the Pooduck**: 5″ side decks with a 2½″
   coaming, foredeck back to the bow tank, and no aft deck. Right, or do you
   want the stern sheets decked too?
8. **Deck camber**: ⅜″ per foot of beam is the default. A flatter deck is
   easier to bend ply onto; a rounder one sheds water better and looks
   more traditional. Any preference?
9. **Tank access**: screw-in inspection ports (stay airtight, small opening)
   or larger gasketed hatches (easier to stow things, harder to keep sealed)?
   - **Screw-in ports.**
10. **Board**: a daggerboard (simplest to build, has to be pulled up before
    the beach) or a pivoting centreboard (kicks up when it touches bottom,
    more work and a longer case)? - **Daggerboard.**
11. **Rudder**: fixed, or a kick-up blade for beaching? - **Kick-up.**
12. **Sail area**: let it come from the sail-area rule (about 18), or do you
    have a number in mind? - **From the rule.**
