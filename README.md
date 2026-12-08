# Lofting

Turn a scanned or photographed boat lines plan into a **table of offsets** you can
scale to any size.

Open `index.html` in a browser. No build step, no install, no server needed —
it's plain ES modules and a canvas. Nothing leaves your machine.

---

## What it does

You drop in an image of a lines plan, tell it where the baseline and centreline
are, tell it where the stations are, and trace the curves. It gives you back the
numbers a boatbuilder actually wants:

- **Heights above baseline** at each station — sheer, chine, keel/rabbet…
- **Half-breadths from the centreline** at each station — sheer, chine, each waterline…

…in feet-inches-eighths (`1-9-2`), decimal inches, feet & inches, or millimetres,
at any scale you like. Export as CSV or JSON.

### If the station lines drift

Station lines that sit right at one end and drift further off toward the other
mean the **scale** is slightly wrong — the origin is fine, so the error grows
with distance. A 2% error is 23px at the far end of a fourteen-foot hull.

Don't re-guess the distance. Press **Fit scale to stations…** on the calibration
card and click the two drawn station lines the app is trying to hit. It solves
for the scale that puts them exactly there, keeping the axis direction and its
fit to the baseline ink, which are more accurate than two fresh clicks.

### Check it before you trace
## The Guide tab

Reads your actual project and tells you what's still missing — a checklist, not
a manual. Click any step to jump there. It knows the requirements that fail
quietly: a keel curve missing (sections have no bottom, and planking can't tell
bottom from side), a curve named differently in the two views (silently
contributes nothing), the two views disagreeing on scale.

**The short version:** trace *every* line in the half-breadth plan — sheer,
chine and each waterline — and *sheer, chine and keel/rabbet* in the profile.
Use the preset names.

## The workflow

0. **Check the Guide tab** at any point to see what's left.
1. **Open a plan image.** Drag it onto the window, or use *Open plan image*.
2. **Calibrate a view** (Setup tab). Click the origin — where the baseline meets
   station 0 — then a point further along the baseline, and type in the distance
   between them straight off the plan (`14-4-0`). Repeat for the half-breadth view
   using its centreline. See *Calibration* below; this step sets the accuracy of
   everything downstream.
3. **Set the stations** (Stations tab). Type the dimension chain the way it's
   printed on the plan — `2-0-0, 1-8-0 x6, 1-7-0, 0-9-0` — and press *Generate*.
   Or place them by hand with the Station tool.
4. **Trace the curves** (Curves tab). Add a curve, pick the Trace tool, and click
   along it. Clicks snap onto the line work, so you only have to be close.
5. **Read the table** (Table tab). Set your units and scale, then copy or export.

Keys: `V` pan · `T` trace · `S` station · `M` measure · `F` fit · `⌘Z` undo ·
scroll to zoom · shift-drag or middle-drag to pan.

## Calibration is the thing that matters

Every measurement is taken relative to the axis you calibrate, so the axis is a
long lever: two clicks three pixels out at either end of a 1200px baseline is a
**quarter of an inch of error at the far end of a fourteen-foot hull**, applied
to every number in the table.

So the app doesn't trust your two clicks. It samples along the line between them,
finds the ink across the stroke at each sample, and fits a line to those — a
Theil-Sen median-of-slopes fit, because the axis is crossed by every station line
and those crossings would wreck a least-squares fit. Your clicks only have to be
close enough to identify *which* line you meant.

Two consequences worth knowing:

- **Calibrating rotation is free deskewing.** The baseline you click *defines*
  level, so a crooked scan needs no straightening. Measured on a sheet rotated
  1.5°, the fit recovers the angle to within 0.005°.
- **Use the Measure tool to check your work.** Measure between two points whose
  distance is printed on the plan. If it doesn't read what the plan says, the
  calibration is off and every offset is off with it.

## How accurate is it?

There's a synthetic plan in `sample/` drawn from known equations — deliberately
rotated 1.5°, with the true offsets in `sample/ground-truth.md`. Tracing it with
every click jittered ±3px gives:

| | error |
|---|---|
| median | 0.062″ |
| 90th percentile | 0.254″ |
| worst | 0.306″ |

Comfortably inside the ±1/8″ that a table of offsets is normally read to. Two
things drive the remaining error:

- **How densely you trace.** Error is zero at your control points and grows
  between them. About one point per station holds better than 1/32″; one point
  per *two* stations is only good to about 1/8″. The app warns when a curve is
  traced too sparsely for the number of stations it spans.
- **How carefully you click.** Zoom in for the calibration points especially.

## Notation

Feet-inches-eighths is read and written throughout: `1-9-2` is 1 ft 9 in 2/8 in.
A trailing `+` or `-` nudges by a sixteenth, so `1-9-2+` is 21.3125″. You can also
type `21.25`, `450mm`, `3ft`, or `1' 9 1/4"` into any length field.

## Things to know about the table

- **`~` means extrapolated.** A trace rarely stops exactly on the end stations.
  Within the distance set by *Reach past a traced end*, the curve's own end slope
  is carried out to the station. Those cells are marked in the table and flagged
  in the JSON export, so an extrapolated number is never mistaken for a measured
  one. Set it to `0-0-0` to switch this off.
- **Two values in a cell** (`a / b`) means the curve crosses that station twice —
  a stem or a tucked transom. It reports both rather than guessing.
- **`—`** means the curve doesn't reach that station at all. That's usually
  fine: a waterline dies where the hull narrows, a chine runs into the stem, a
  transom exists only at one end. Running out at the *ends* is what these curves
  do and isn't flagged. A hole in the *middle* of a traced curve is, because
  that's a stretch someone forgot.

## Refine to ink (↧)

Pulls control points that missed the line onto it. It's most useful if you traced
with snapping off, or after changing the ink threshold. Measured on the sample
plan, refining an unsnapped trace cut median error from 0.19″ to 0.07″; refining
an *already snapped* trace made it slightly worse, so points already sitting on
ink are left alone. Undoable either way.

## CAD export — sections, molds, backbone

The **CAD tab** derives body-plan sections at every station and writes them out
for CAD/CAM. Nothing new to trace: it cross-references the two views you already
have, the same way a draftsman derives the body plan.

- an **edge** curve (sheer, chine, keel) is traced in *both* views, so at a
  given station you have its half-breadth and its height — that's a point.
- a **waterline** curve is traced only in the half-breadth view, but it sits at
  a known height by definition. `W.L. 18` at station 4 is a point at (the
  half-breadth you traced, 18" up).

So the more waterlines you trace in the plan view, the more shape your sections
carry. With just sheer/chine/keel you get a clean three-point hard-chine section,
which for a chined hull is the whole story anyway.

The preview draws every section overlaid on one centreline. A fair hull nests
neatly; a mis-traced station jumps straight out at you.

### Full-size lofting sheets

The most useful output if you'd rather mark and cut by hand: the whole set of
lines drawn **1:1** on 4×8 stock, to etch or take to a print shop. Everything on
it is a line to *mark* — nothing to cut.

Two problems have to be solved to get a sixteen-foot boat onto eight-foot stock,
and they're the same two a draftsman solves on paper:

- **Long curves are split at station lines and stacked.** Splitting on a station
  means every segment begins and ends on a line you can register against when
  you step from one to the next.
- **Each segment is drawn above its own datum**, not the true baseline. A sheer
  running three feet up only *varies* by a few inches, so it needs a few inches
  of sheet — as long as the datum is written on the drawing, which it is:
  `SHEER stations 0-3  datum = baseline + 2-2-0  grid 0-1-0`.

The body plan goes on full (mirrored about the centreline) whenever the beam
fits the sheet, and falls back to half sections when it doesn't. Grid spacing
adapts per band — a fixed 6″ grid draws no lines at all on a curve that rises
three inches, which is exactly when you want something to measure against.

Layers are `CURVE` (spring a batten through these), `STATION` (station lines,
plus baseline and centreline on the body plan), `GRID`, `TEXT`, `SHEET`. Etch
`CURVE` and `STATION` darkest.

**Check the scale before trusting it.** Measure a station spacing on the etched
or printed sheet — anything that rescales the drawing throws every offset out,
and the README states the first bay's exact length so you can check it.

### How many waterlines do you need?

Depends on the hull, and it's worth understanding rather than following a rule.

- **Hard chine** — the section is keel → chine → sheer, and between those points
  the panels are *straight* (that's what makes them developable). Those three
  curves already give you the complete section. Waterlines don't add shape, they
  **verify** it: with a couple traced, the girth-vs-chord check can confirm your
  panels really are flat in section. One or two is plenty.
- **Round bilge** — nothing tells you the curve between keel and sheer except
  waterlines. Trace every one the plan gives you.

Zero waterlines still produces a working table, sections and molds — the app
just warns that your sections are only two or three points and can't check
whether the bottom is truly flat.

### Waterlines the plan didn't label helpfully

Names are only a *suggestion* of the height. `W.L. 18`, `18 WL`, `12" W.L.`,
`Waterline 24`, `W.L. 1'-6"` and `WL 1-6-0` all parse — that last one used to be
read as **1 inch** instead of 18, which is the sort of error nobody spots in a
finished table.

But plenty of plans letter their waterlines (`A`, `B`, `C`) or use `LWL`/`DWL`,
where the name carries no height at all. So select the curve and type the height
into its settings — an explicit value always beats the name. The same field in
the profile view sets a **buttock's** half-breadth off the centreline, which is
the mirror-image idea and works the same way.

### Tracing on the wrong drawing

A lines plan holds several drawings on one sheet — the lines, the half-breadth
plan, an outboard profile, a construction section. It is easy to trace a curve
on the wrong one, and the numbers that come out look plausible until they don't.

Three checks catch it:

- **Same line, twice.** Two curves in different views running within a few
  pixels of each other on the sheet are one line traced twice.
- **Wrong side.** A curve nearer the other view's axis than its own.
- **Wrong drawing entirely.** The one that matters most, because a curve traced
  on a *third* drawing is far from both calibrated axes and the first two checks
  can't see it. The boat's own length is the yardstick: hull offsets run maybe a
  third of it, never two thirds. A keel reading 156″ off the baseline on a 192″
  hull is a different drawing, and it says so by name.

That last check deliberately measures against the hull length rather than
against the other curves. Comparing curves to their neighbours fails exactly
when it matters most — with three of five curves on the wrong drawing, they
become the norm.

### Guard rails while tracing

Each curve row carries a badge saying how it relates to the rest:

| badge | meaning |
|---|---|
| `linked` | paired with the same-named curve in the other view — what you want |
| `centreline` | a keel/rabbet: sits on the centreline, so it needs no partner |
| `profile only` | a stem or transom: shows in the table and on the loft sheet, adds no section point |
| `@ 1-6-0` | a waterline; carries its own height |
| `no height` | a half-breadth curve with nothing to give it a height |
| `duplicate` | another curve here has this name, so this one is discarded |
| `same line!` | this and a curve in the other view are the same line on the paper |

That last one is the important one. The commonest way to get a plan wrong is to
select the half-breadth view and then trace the *profile's* sheer: the clicks
land, the points snap, and the numbers come out looking like plausible
half-breadths. Two checks catch it — one compares distance from each view's
axis, and one compares the curves directly, since two curves running within a
few pixels of each other on the sheet are one line traced twice, not two views
of one edge.

Adding a curve whose name is already in the view selects that curve rather than
making a second one, because curves are keyed by name and a second would
silently shadow the first.

### The backbone — keel and stem

The keel of a flat-bottomed skiff is flat athwartships and still **curves fore
and aft**, and that rocker is the whole shape of the timber. It lies in the
centreplane, so the profile view shows it true — no expansion needed, unlike the
transom.

But a traced line is not a machinable shape. Give it a **backbone thickness** and
it becomes one: the traced curve as one edge, the same curve offset into the hull
as the other. Long keels are split at stations to fit the stock, with every
station marked so the pieces line up end to end. The stem gets the same
treatment, including when it lives inside a single bay.

They appear as parts, so they nest, preview and export with everything else.

### Setting up on a strongback

Building upside down, the boat's baseline becomes a horizontal plane at some
height above the strongback, and a point at height *z* sits at *(H − z)* above
it. So the moulds do **not** all stand the same height — and inverted, the SHEER
is a mould's lowest edge, not the keel.

The **strongback setup** table gives, per station: sheer, keel, mould depth, and
the **leg length** from the strongback up to that mould's lowest edge. The setup
height is chosen to clear the deepest mould unless you set one, and a height that
would bury a mould is refused rather than silently used. It clears the stem head
too, if the stem stands proud of the sheer.

Under the table is the **stem post**. Upside down, the keel carries the stem's
foot, but the stem's head comes down forward of every mould with nothing under
it. A post (a 2×4, 3½″ fore and aft) stands on the strongback there. The table
says where its aft face goes relative to the forward mould, how long each edge
is, and how far off square to cut its top: the stem's rake at the head, so the
head sits flat on it. The Build tab stands the post up from those lengths and
checks that the stem head actually lands on it.

The same figures are printed **on each mould** — station, sheer, keel, leg — at
full size in the DXF and scaled with the drawing in the PDF, so the shape and its
setup height never get separated.

The figures are measured on the **mould**, not on the hull line. A mould is cut
to the inside of the planking, and on a flared side that offset lifts its sheer
corner as well as moving it in — on the 16′ skiff with ⅜″ planking, by 0.12–0.17″.
Worked from the hull line, every leg was out by that much. The virtual build
found it the first time it stood the moulds up.

### The virtual build

The **Build** tab builds the boat in 3D from exactly the parts the package cuts:
strongback, moulds on their legs, backbone and transom, then each plank folded
on from flat — garboard first, port and starboard together — and finally off the
moulds and turned over. Scrub the timeline or press **Build it**; drag to turn,
scroll to zoom, click any part to see it flat with its station lines, as it comes
off the sheet. The planks are translucent so the moulds stay visible through them.

Planks are drawn with their **thickness**. The developed panel is the inside face,
on the moulds, and the plank thickness lies outboard of it. With the thickness
set to 0, the lines are taken as the mould line and a nominal ½″ is drawn, with a
note saying so. That is right for a plan drawn to the inside of the planking. The
transom is drawn the backbone thickness, inboard of its face.

**Planks bend fairly between stations.** Developed station to station, a plank is
flat panels with a corner at each mould: 11–14° per station on a 13′ lapstrake
boat. A builder fairs that with a batten through the station marks. Here the
traced lines are the batten: the hull is sampled about every 2% of its length,
straight from the traced lines, and the planks are developed through those
sections too. They shape the planks and nothing else. Moulds, station marks and
butt joins stay on the real stations, and twist is still measured station to
station, since a finer bay would hide it. The worst bend on that boat went from
14° at a station to about 3°.

**Plank ends follow the stem.** The stem section used to be just the points
where each traced line meets the stem. Between two landings the plank end ran
straight across a stem that curves round the forefoot, stopping 1½″ short of the
rabbet. The section now follows the traced stem line between those points, and
the panel is developed out round it, so the cut plank has a curved end. With a
plank thickness set, the stem section is offset in the profile to the bearding
line, not across the boat the way a station is (which pushed it over the
centreline).

Only sections wholly inside the transom and stem are planked through. A station
between a raked transom's foot and head is in the boat at the sheer but past the
transom at the keel. Planked through it, the bottom plank folded back on itself,
and the cut panel carried a reversed sliver.

The planks fold **hinge by hinge**, the way paper and plywood actually bend. A
straight-line blend from flat to curved would shrink the panel halfway through —
it would look like the plywood stretching, which is exactly what a developed
panel does not do. Every frame of the fold keeps every edge length.

**The animation is not the check.** Folding a panel back onto the hull it was
unrolled from lands perfectly every time — it is the same calculation run
backwards, so it cannot find anything. What finds mistakes is comparing pieces
made by **different parts of the program** where they have to meet:

| check | compares | finds |
|---|---|---|
| transom | the expanded transom against the plank ends | a transom traced too narrow or too wide; one standing proud of planks developed inside it |
| ends | where the planks stop against the centreline | a bow that does not close (centreline set to one side), or a hull open fore or aft |
| moulds | the setup table against the moulds | moulds stood on the wrong legs |
| moulds vs ends | each mould against the transom and stem at its own heights | a mould standing past a raked transom or stem |
| backbone | the keel timber against the bottom planking | the two occupying the same space |
| timber | the butt faces of keel or stem pieces split at a station | a gap or an overlap where they should butt (measured along the timber, so a face square to a rising keel is not an overlap) |
| stem | the plank ends against the stem timber, less the plank thickness | planks stopping short of the rabbet round the forefoot |
| laps | the lap against the plank it lies on | a lap wider than the next plank; where laps must be gained |
| girth, twist | the section against the flat plank, bay by bay | where flat ply will not lie, painted on the plank |
| butts | joins in neighbouring planks | lined-up seams, drawn in red |
| uncut | the boat against the cut sheets | a plank on the hull that is on no sheet |

Each finding says how big it is and where; click it and the view goes there.
**Paint the planks** colours each plank green-to-red by twist or girth shortfall
(red is ⅛″), so the misfit is shown where it is rather than as one worst number.

Two checks tested on real projects before they were trusted: on the Pooduck,
the stem check reports the bow ending 6″ off the centreline, and setting the
half-breadth datum to 6.1″ clears it — the same fix the plan needed. Set to
−6.1″ instead, it doubles.

The same findings appear in two other places. The **Guide** has a "Build it on
screen" step listing them. The **package** carries them as warnings: `WILL NOT
FIT` at the top of the list, then `FIT CHECK` and `BUILD NOTE`. The PDF now has a
**Before you cut** page with every warning, and the zip's README lists the same
ones. Twist, butt joins and oversize panels aren't repeated there, because the
planking and the nest already report them.

**Fixing what it finds.** Where a setting would fix a finding, the finding has a
**Try** button. Try builds the boat again, on a copy, with the change made, and
checks it. If the problem has gone and nothing new has turned up, the change is
kept, with an **Undo**. If not, it says what happened: still there, or smaller but
still there, or what it would bring in its place. It also says what the change
costs in sheets, plank pieces and moulds. You can still apply it anyway.

**Find the fixes that work** does that for every finding at once. It works down
the list on a copy of the boat, tries every fix each finding has, and keeps the
one that clears it without bringing a new one, the cheapest in sheets, then
pieces, then moulds. Each is tried with the ones before it already made, so they
add up. It lists them with what each costs and what would still need a hand
(a line to re-trace, a part to plane). Nothing changes until you click **Apply
them all**, and one **Undo** takes the lot back.

| finding | fix tried |
|---|---|
| planks stop off the centreline at the stem | move the half-breadth datum by the offset (from where every plan line stops, or from the gap itself) |
| a mould past a raked transom or stem | leave that mould out (it is switched off in Parts, so not cut and not stood up) |
| a lap wider than the plank under it | narrow the lap to ¾ of that plank's width |
| butt joins lined up | stagger them even where that costs a piece; or scarf them (8:1) |
| a plank twisting in a bay | add a station halfway across it (one more mould) |
| a section bulging past the plank | one more strake in that region |

A fix that loses the planks altogether is refused, even though every finding goes
with them. Findings that come from the tracing are not guessed at. Their button
opens the line to retrace in the Curves tab, with a ring round the place. Findings
that are the program's own two calculations disagreeing say so.

**Your own notes.** **Pin a note** and click the boat where you saw something.
The note is saved with the project and drawn on the boat as a numbered pin. It
leads the findings list, appears in the Guide, and goes first in the package's
warnings and on the PDF's "Before you cut" page, with where it is: "1-1-6 aft of
station 3, port, on Panel 2nd lap-B". Mark a note **Done** to keep it on the boat,
greyed out, and take it out of the package.

three.js is vendored in `vendor/` (r170, MIT) so the app still works offline, and
it is only loaded when the Build tab opens.

### Will it float? (the Float tab)

Two pictures, drawn to scale from the same numbers as the tables:
- **The boat from the side**, floating with the hull only, with the crew
  aboard, or swamped. It is trimmed as it floats, so the water is level. The
  tanks, the crew, the centre of gravity G and the centre of buoyancy B are
  drawn, with the weight acting down through G and the water pushing up
  through B. Floating still, B sits under G.
- **The boat from astern, heeled**, at the angle on a slider or wherever you
  hover the righting-arm chart. B slides out toward the low side, and the
  sideways gap between G and B is the righting arm the chart plots. Past the
  downflooding angle, the low gunwale (or with a deck, the low coaming) is
  marked where the water comes in.
- **With a deck**, both pictures draw it: from the side the foredeck's crown
  and the coaming, from astern the deck in that section.

The hull's own sections, at the build scale and on the hull lines, integrated
below a waterline: each section's immersed area is exact for its polygon, and
the planking's fairing sections (every ~2% of the length) make the integration
along the boat close.

- **What it weighs, and where.** Every part's weight comes from its shape as
  it stands in the Build tab, times its thickness and density:
  - plywood for the planks, the transom, the knees, floors, tanks, deck and
    coaming (the curved deck pieces over their own area on the beams);
  - timber for the backbone, thwarts, gunwales, risers, floorboards, deck
    beams, carlins and king plank.

  Its centre comes from where it stands. On top is 15% for glue, fastenings
  and paint, spread like the wood. A table gives each group's weight and
  centre, the boat's centre of gravity, and the crew's. The crew sit on the
  first thwart, their weight taken 10″ above the seat. A weight you type in
  keeps the parts' centre.
- **Floating where the weight is.** Hull only and with the crew aboard are
  sunk and trimmed until the centre of buoyancy is right under the centre of
  gravity. The table gives each one's draft, trim and least freeboard. At
  capacity and water-at-the-sheer stay level, as the capacity rule has them.
- **Will it stay upright?** At the trim it floats at, the hull is heeled 5°
  at a time and sunk until it still displaces its weight. The righting arm
  (GZ) is how far outboard of the weight the buoyancy then pushes up.
  - It is drawn against heel, with a crosshair to read off, and a table.
  - GM is the curve's slope at upright.
  - The downflooding angle is where the water first comes over the low
    gunwale, the limit for an open boat. With a deck it is where the water
    first reaches the coaming top (or the deck's inner edge, with no
    coaming), or the transom's top where the cockpit is open aft.
  - Two checks: the crew shifting a foot to one side, and moving right out to
    the gunwale.
- **Swamped and capsized.** Full of water, what holds the boat up is the air
  sealed in its tanks and the wood itself.
  - **Swamped**, with the crew aboard at full weight (the cautious case), it
    has to float with the sheer at least 3″ out of the water so it can be
    bailed.
  - **Capsized**, the air and the wood must outweigh the boat.

  Each says what it would take: how much more air, or which end needs a
  bigger tank.
- **Where the tanks should go, and how high.** The button under the swamped
  check floats every placement of the bulkheads that leaves the crew their
  room:
  - the stern bulkhead at least 30″ aft of the seat, for a rower's legs;
  - the bow bulkhead at least 12″ forward of it;
  - none under a thwart.

  Each placement is tried at every tank height from seat height to an inch
  under the sheer and shown as a grid: stern height down, bow height across,
  each cell the swamped sheer's height out of the water (or its trim, or
  "sink"). Green passes: 3″ clear within 3° of level. Click a cell to put the
  tanks there.

  A tank need not stop at seat height. Taller ones hold the boat up better
  swamped, until the top is above the swamped waterline. Past that the extra
  height holds nothing more up swamped, but it is dry storage behind a hatch,
  and lift if the boat capsizes.

  The grid is a quick float: the tanks re-planned, with their bulkheads and
  tops reweighed from their size, and the rest of the boat as built. Near the
  line between passing and not, and for the pick, each cell is built in full
  and floated the same way as the rest of the Float tab. The stations don't
  move: the moulds are cut at them.
- **The waterline in the Build view.** The Water menu draws the water plane on
  the finished boat: the hull alone, with the crew aboard, or swamped. It is
  trimmed as floated, with a note of draft, trim and the sheer's clearance.
- **Capacity** is the US Coast Guard capacity-plate rule: 3/10 of (maximum
  displacement − boat weight) for oars or a motor of 2 hp or less (33 CFR
  183.37), 1/5 for outboards (183.35). It is quoted as that rule; it certifies
  nothing.

Checked against a box barge, where every answer has a closed form:
- draft;
- the trim slope 12·T·e/L²;
- GM = KB + BM − KG;
- the wall-sided GZ formula;
- the swamped waterline on a tank;
- the waterline contour, which lies on the floated plane.

Each tank's volume is also checked two ways: from slices of the hull's
breadths, and from the sections' polygon areas.

### The rest of the boat (the Outfit tab)

A fixed list of the parts a wooden boat needs beyond its shell, switched on
from a checklist and adjusted with a few numbers. Phase 1 has the sheer and
the seats:

- **Gunwales**: an inwale inside the planking and an outwale outside it, along
  the sheer, laminated from thin strips. If a strip is bent tighter than about
  50 times its own thickness, the build says so and offers more, thinner
  strips.
- **Breasthook** across the bow and a **quarter knee** in each stern corner,
  glued up in layers of the plank ply. The inwales butt into them.
- **Thwarts** on a **riser** along each side. Each seat has a position and a
  height above the inside of the keel. Its length and end bevels come from the
  hull at that place.

Each part is shaped in place on the inside of the planking (the mould line),
checked against the planks in the Build tab, then flattened. Plywood parts go
on the cut sheets with the planks. Lumber goes on a **stock list** in the
sizes a big-box store sells: the smallest common board each piece can be
ripped from, with the saw kerf counted, and an 8:1 scarf where a piece is
longer than 16 feet. Every part has its own step in the build, after the
turnover. Its weight counts in the Float tab. The PDF and the .zip get a
lumber section (`tables/stock-list.csv`).

### Frames: the moulds left in

The simplest framing there is: the moulds you planked over stay in the boat.
Switch on **Frames** in the Outfit tab and each mould changes in two ways:

- **Joggles, cut with the mould.** A lapstrake hull is not smooth inside. Each
  plank's lower edge rests on the outside of the plank below, so its inside
  face leans in by one plank thickness across its width, then steps back out
  at the next lap. A smooth mould touches each plank along one edge only. A
  frame that has to bear on every plank is notched to that sawtooth, so each
  plank drops into its own step as you hang it.
  - The mould line is taken to pass through each plank's **lower** edge (the
    visible seam, where clinker lines are drawn).
  - The sheer strake lies on the line, so the sheer stays where the plan puts
    it.
  - Steps are one plank thickness, give or take the lap's share where two
    neighbouring planks lean at different angles. The lap bevel takes the
    difference.
  - Where a plank has run out to a sliver (a bottom plank at the bow), it lies
    flat under the plank above instead of leaning across nothing.
- **Cut-out lines, marked and not cut.** You need the whole mould for planking.
  Once the hull is planked, saw out the middle to the marked line. That leaves
  a ring (2″ wide by default, measured inside the deepest joggle), a floor
  across the keel and a knee at the sheer. Notches are marked wherever an
  inwale or a riser crosses the frame. You can set each mould to be a ring,
  left solid, or solid below a height (a bulkhead under a seat).

In the Build tab the moulds turn over with the hull, while their legs stay on
the strongback. The next step cuts them out to frames. Two checks:
- **Joggles:** every lap has a step where the plank, as cut, actually crosses
  the mould.
- **Cut-out line:** it stays a full ring width inside the planking, and inside
  the mould.

The frames' weight counts in the Float tab. Set the plank thickness: without
it the moulds are cut to the outside of the planking, and a mould left in
would be a plank thickness too big. The Build tab says so.

### Sawn frames: fitted to the planked shell

On a færing and most lapstrake boats the frames go in *after* the planking,
shaped to it, not to the plan (rule 6). Switch on **Sawn frames** in the
Outfit tab. Each one is a section of the planked shell as built: at its
station the app takes every plank's landing and lap edge, steps the inside
face at each lap, and cuts a frame to that sawtooth, so it bears on every
plank.

- **Where:** blank puts one midway in each bay between the moulds. Or list the
  positions in drawing inches (`60, 102, 144`), where floors, thwarts or a
  mast step want one.
- **Shape:** the same ring, floor and knee as a mould left in (ring 1¾″, floor
  4″, knee 3″ by default), from ¾″ stock. Each comes out as a cut part, named
  F1, F2, … from forward.
- **Build tab:** they go in as their own step after the planking. The check
  measures every frame against the planks as built: a frame standing off by
  more than ¼″ is an error.

The færing has them on from the start, with its moulds left in as frames too.

### Buoyancy tanks

Switch on **Buoyancy tanks** and the ends of the boat are closed off and
sealed:
- a stern tank from a bulkhead to the transom, under the stern sheets;
- a bow tank from a bulkhead to the stem.

Each bulkhead stands at a station. Left on automatic, that's the station
nearest a fifth of the length in from the transom, or nearer a third in from
the stem, where the bow is finer. Each tank's top is flat, at seat height
(9″ above the keel by default).
- **Where a mould stays in at that station, it is the bulkhead,** left solid
  below the tank top. Otherwise the bulkhead is cut from the station's
  section: joggled to the laps and notched over the hog.
- **Both are glued up from the plank ply and nested,** like the tank tops.
- **The floorboards stop at the bulkheads,** their ends on a ledger screwed
  across each bulkhead's face.
- **Foam instead of air** floats the same and cannot leak, but weighs about
  2 lb a cubic foot.

The Float tab checks the tanks swamped and capsized, and can find the
stations for the bulkheads itself. On the Pooduck the bow tank's bulkhead has
to come back to STN 3. At 3½, the boat swamps down by the bow with the bow
under. The search agrees: STN 1 and STN 3 at seat height are the smallest
that pass with 200 lb aboard. With 500 lb aboard, the bow tank has to go up
to 13″.

Each tank top gets a **6″ screw-in inspection port** (O-ring sealed), so the
tank can be opened and dried and still counts as buoyancy. It goes on the
centreline in the top's longest clear stretch, is marked on the cut part, and
is listed under Hardware with the stock list. Switch ports off, or change the
size, on the tanks' card.

### The deck

Switch on **Deck and coaming** and the boat gets:
- **a foredeck** from the stem back to the bow tank's bulkhead (or a station
  you pick), in **two halves** that meet on a king plank on the centreline;
- **side decks** 5″ wide along each gunwale, from the foredeck to the
  transom;
- an **aft deck**, off by default;
- **beams** at most 12″ apart: full ones under the foredeck, half beams from
  the inwale to the carlin under the side decks, sawn to the camber;
- **carlins** under the side decks' inner edge, laminated in two strips;
- a **coaming** 2½″ above the deck round the cockpit: plumb ply against the
  carlins, and a front piece against the cockpit beam.

The deck is crowned ⅜″ a foot. It is cut from its own ply, ¼″ by default
(the coaming from two layers of it), on its own sheets in the nest unless it
is the plank ply too. Each piece is unrolled from the beams row by row, the
way a plank is, and long pieces (and long coaming sides) are cut at a beam so
every butt lands on one. The locker under the foredeck stays open aft, so
there is no hatch. Tanks under the deck are kept under its beams, by the tank
search too.

The Build tab checks it:
- the deck's edge against the sheer plank's top edge;
- every beam end against the inwale;
- every deck piece's cut shape against where it lies, over two-foot diagonals;
- the carlins' and coaming's bends;
- tank tops under the beams, no beam into the breasthook;
- every port with wood round it, clear of the framing and the deck.

On the Pooduck the deck, beams, carlins and coaming weigh about 32 lb, and
the water comes in at about 43° of heel instead of 25°.

### Oarlocks and oars

Switch on **Oarlocks and oars** and pick the thwart to row from. The boat gets:
- an **oarlock socket** each side, 12″ aft of that thwart's aft edge (9–12″
  is usual), its pin over the middle of the gunwale, inwale to outwale;
- a hardwood **pad** under each socket, scribed to the gunwale (or to the
  side deck, where there is one) and as deep as it takes to bring the
  oarlock's throat about **7″ above the seat**;
- **oars** to suit the spread between the pins, by the old rule that the
  inboard is 7/25 of the oar and half the spread plus an inch or two of
  overlap. Bought oars come in 6″ steps, so the nearest one is listed under
  Hardware with where the leather goes; or tick "make the oars" for 2×4
  blanks on the stock list.

The oars are drawn shipped in the Build tab but are gear, not boat: they are
not weighed with the hull. The Build tab checks the pads bed on what they sit
on, the throat height (6–9″), the pins over the gunwale, and that the oars
stow inside the boat.

On the Pooduck, rowing from the centre thwart, the oarlocks are about 4′ 3″
apart and the oars come out at 8′.

### The sailing rig

Switch on **Sailing rig** and the boat gets a **gaff mainsail** on an unstayed
mast that lifts out:
- **sail area** from the sail area / displacement ratio, SA/D = SA ÷ (D/64)^⅔,
  18 by default (15–16 is gentle, 20 and up a racing dinghy). D is the boat as
  built plus its crew (200 lb by default), so the sail follows the boat;
- the **mast** where the sail's centre of effort leads the hull's centre of
  lateral resistance (the underwater profile's centroid at the loaded
  waterline) by 8% of the waterline length (5–15% is usual);
- a **step** on the hog and a **partner** at the sheer: a thwart, if one is in
  the mast's way, or a board across under the inwales (under the foredeck,
  in place of the beam there);
- **mast, boom and gaff** on the stock list, each laminated from two boards
  and planed round, with hardwood jaw cheeks; the sail, blocks, line and
  cleats under Hardware;
- a **daggerboard** about 4½% of the sail area, three times as deep as it is
  wide, its trunk (ply sides on timber logs, a post at each end) placed at the
  hull's centre of lateral resistance and shifted to land between the floors
  and frames; the mast balances against the hull and board together;
- a **kick-up rudder**, about 2% of the sail area below the waterline, between
  ply cheeks on pintles and gudgeons, with a tiller.

Set the sail area or the mast position yourself and the card says where the
balance would put it. The Build tab checks the mast's heel in its step and
its partner over the step, anything it passes through (thwarts, deck beams,
floors, a tank that needs a mast tube), that every spar stows inside the
boat, the lead, and the trunk clear of floors and frames with its top well
above the waterline. The Float tab works out the wind it takes to put the water
in, with the crew in the middle and sitting out.

On the Pooduck: 62 ft², a mast of 8′ 6″, 2¼″ at the partner, about 30 lb of
spars and framing; a steady 12 knots puts the water in with the crew sitting
in the middle.

### Floors and floorboards

Switch on **Floors** and there is a floor across the keel at each station
inside the planking: on the hog, joggled to the laps like a frame, and level on
top. All the floors share one top height: the depth you set over the hog where
it is lowest, about 3″. The keel rocker makes them deeper amidships, and near
the ends, where one would be too shallow, it is left out. Limber holes each side
of the hog let the bilge drain. They are cut from the plank ply, glued up to
thickness, and nested on the sheets. Tick stations off to keep a bay clear.

If moulds stay in as frames, a frame is the floor at its station. Its ring has
to open out at the floorboards' level, so on a flat-bottomed boat the floors
rise until it does, and a finding says by how much.

**Floorboards** are slats on the floors with drain gaps between them, cleated
underneath into one panel a side that lifts out. Each slat runs as far as the
hull allows and stops short of anything it cannot rest on. The outer one is
ripped narrower if a full-width slat will not fit. The Build tab checks every
slat against the top of each floor and frame under it.

### The transom

A raked transom is **foreshortened in every view on the plan** — the body plan
squashes it transversely, the half-breadth plan squashes it horizontally. Cut to
either and it comes out short, which is the trap: both drawings look like the
shape you want.

**Trace one line: the transom in the PROFILE view.** That is all it needs.

A transom is a station like any other — it just leans, and it closes the end of
the boat instead of standing in the middle of it. So its shape is derived the
same way a section is, by cross-referencing the two views you already traced:

- a **waterline** sits at a known height, so it meets the transom at one point on
  the transom line, and the plan view gives the half-breadth there
- an **edge curve** — sheer, chine — meets the transom where its own profile
  *crosses* the transom line, and again the plan gives the half-breadth
- the **keel** meets it on the centreline, so its half-breadth is zero

That matters practically. On the half-breadth plan the transom is a short curve
crossing every other line on the sheet, and it is the single hardest thing there
to trace cleanly. Deriving it is both less work and more reliable — a wandering
trace is a transom of the wrong width with nothing to reveal it.

Every traced line stops where the pen stopped, so each is carried a couple of
inches past both ends along its own slope before crossing. Without that a sheer
whose aft end lands a tenth of an inch below the top of the transom line never
crosses it, and the transom quietly loses its top corner.

Tracing it in the plan view as well still works and takes precedence, so older
projects are unchanged. The part reports which way it was worked out.

The expansion itself is the draftsman's method: distance up the transom *face*
is an arc length, not a height, so half-breadth is plotted against arc length
rather than against height. It appears as a part called **Transom (expanded)**
with a note saying how much taller than the drawing it really is — on a 20° rake
about 6%, an inch and a half on a two-foot transom.

**Cut inside the planking.** The lines are to the outside of the hull, and the
planks are developed on its inside, a plank's thickness in. So the transom is cut
a plank thickness smaller all round its edge, the top excepted. The planks lap
over its edge, the usual way on a ply boat, and it no longer stands proud of them
for you to plane down. If your planks butt onto its face instead, the
`transomButt` build setting cuts it to the outside of the hull, as before.

**No transom line means no transom.** That is what a double-ender looks like,
and it needs no setting to say so — the absence is the answer. Tracing one in
the plan view *only* is the one combination that gives nothing, and the Guide
says so, because it is the profile line that places the transom at all.

The **stem needs no expansion**: it lies in the centreplane, so the profile view
already shows it true.

### Multi-chine lapstrake: the landings are given, not chosen

On a multi-chine hull the plan already draws the plank edges — the section is a
polygon, not a curve. So the landings are **given**, and dividing by girth
instead would invent landings the designer didn't draw: real plank widths are
deliberately uneven, wide at the garboard and sheerstrake, narrow round the turn
of the bilge.

The hull is therefore split at **every landing**, and each region between them
is one plank. Girth division still earns its place *inside* a region — a
round-bilge hull where nothing marks the landings, or a plywood side you choose
to make in two pieces. Landings say where you **must** split; the strake counts
say where you **may** split further.

**A landing is not always called a chine.** WoodenBoat Plan 102 (the Shellback
Dinghy) labels its lines `SHEER`, `2nd LAP`, `1st LAP`, `BOTTOM`. So the name
test covers chine, knuckle, lap and land — with word boundaries, because
"overlap" is not a land and "garboard" names a *plank* rather than the line
between two. And because no rule will ever cover every plan, each curve carries
a **Plank edge** checkbox that beats the name, exactly as `plane` beats the name
for a waterline's height. That Shellback bottom edge is a land the garboard laps
onto, and nothing about the word "BOTTOM" says so.

### When the line you clicked isn't the datum you meant

A lines plan stacks its views down one sheet, and the handiest long horizontal
line to click is often not the baseline — it might be the bottom of the drawing
*below*, feet away. The axis **direction** is right either way, since those lines
are parallel; only its position is wrong.

So each view carries a **datum offset**, set by clicking the line that should
read zero rather than by typing a number — the number being the thing nobody
knows. It costs nothing to fix and doesn't disturb the careful part of the
calibration.

The shapes are unaffected either way: every height shifts together, so the
moulds and panels come out identical. What breaks is everything that uses a
height as an **absolute** — the strongback setup, and the offsets table if you
want it to match the plan's printed one. On the sample Pooduck the axis was
clicked at the bottom of the half-breadth plan, about 4′5″ low, and the
strongback height came out as **7′6″** instead of 3′0″.

**Waterlines are the only thing that can catch this**, and it's worth
understanding why: a waterline's height comes from its *name* (`W.L. 18` is 18″
above the baseline, by definition), while every edge curve's height comes from
the profile view. Get the datum wrong and those two are measured from different
places. So a waterline landing outside the hull's own height range at a station
is reported, naming the waterline and pointing at the datum setting. A hull with
no waterlines traced has nothing to notice with — which is exactly the sample
Pooduck's situation.

### Which line to click

A lines plan stacks its views down one sheet and there are several long
horizontal lines on it. Only one is each view's datum, and picking the wrong one
is the error that hides best — the sections stay smooth, the panels develop, the
moulds look like moulds.

So each view's card says what to look for, in plan terms:

- **Profile → the BASELINE.** The straight horizontal line the hull's heights
  are measured up from — usually just under the keel, often labelled `BASE LINE`
  or `W.L. 0`.
- **Half-breadth → the CENTRELINE.** The straight line every curve converges
  into at the bow. Not the edge of the drawing, and *not* the profile's
  baseline.

The optional third step is easily confused with this and is **not** the same
thing: a point at a known height corrects a scan stretched more one way than
the other. It sets the vertical *scale*, not the datum.

### The bow has to come to a point

A hull with a stem closes on the centreline: every curve in the half-breadth
plan runs into it, and their forward ends go to **zero**. If instead they all
stop at the same non-zero half-breadth, the centreline was clicked off to one
side and every half-breadth on the plan is out by that amount — which also
makes the beam wrong by *twice* it.

Nothing else notices. The sections stay smooth, the panels develop, the moulds
look like moulds. What gives it away is the bow refusing to come to a point.

So it is checked: given a stem in the profile (so the plan says there *is* a
pointed end), the forward ends of the half-breadth curves must converge on
zero. A tight cluster away from zero is reported with the offset to type in. A
*spread* of end breadths — sheer wide, chine narrow — is a blunt bow and is left
alone, and a boat with no stem traced is never accused.

On the sample Pooduck the four curves ended at 6.06″, 6.04″, 6.10″ and 5.97″:
a 6″ centreline error that made the bottom panel finish 6″ wide instead of at a
point, and the beam read 5′5″ instead of 4′5″.

### Timbers on the hull, as against the hull

An external keel, a skeg, a shoe — these are drawn on the profile like every
other line, but they are wood fastened to the *outside* of the hull. Left as
hull surface, the line drags every section down to itself: the moulds come out
as deep as the keel, and the bottom panel gets developed around a shape that
is not part of the boat.

So a curve carries a **Structure** flag. Ticked, it drops out of the sections
and becomes a part in its own right.

And because both lines are drawn — the *outside* of the timber, and the hull
line it lands on — the timber is simply **the region between them**. That beats
offsetting one curve by a thickness, because a real keel is not a constant
thickness: it is deep amidships and runs out at the ends, and that taper is on
the plan. Take the shape from the two lines and the taper comes for free; assume
a thickness and you throw it away.

The thickness parameter still applies to a centreline timber whose outside
*isn't* drawn, so nothing that already worked changes.

### Butt joints are staggered where they can be

Plywood comes in 8 ft sheets and planks are longer, so they join — and joints
that line up across neighbouring planks make one continuous seam across the
hull, a hinge exactly where a glued shell should be stiffest. Boatbuilding
practice is to stagger them by two frames or more.

So the splitter picks, among the stations that keep the piece count the same,
the one furthest from a join in the plank below. Staggering is worth having but
**not at the price of another sheet**, so it never spends an extra piece to get
it.

Which means sometimes it can't. A hull whose planks only just need two pieces
has exactly one station within reach of both ends, and no cleverness changes
that — the sample Pooduck is 155″ on 92″ of usable stock, and station 2 is the
only candidate. That gets reported rather than shipped quietly, with the remedy
that actually solves it: **scarf the joins** (8:1, as strong as the plank, so
lining up stops mattering), or accept the extra piece and cut them by hand.

**Stagger plank joins** (Planking) accepts the extra piece. A join in the plank
directly below counts in full; one two planks down counts a station less. So when
every station in reach is taken, the join goes opposite the farther one, not in
line with its neighbour. Before, the two counted the same. On the Pooduck the
sheer's join stayed in line with the 1st lap's at station 2, even with the box
ticked.

**Scarf plank joins (8:1)** makes every join a glued scarf eight times the plank
thickness long, centred on its station. Each piece is cut half a scarf longer at
each join; the sheets and the DXF show it. The pieces are glued into one plank
before it is hung. Lined-up scarfs are no hinge, so the finding goes, and no
piece is spent staggering them. In 3D the plank is shown as the one piece it
becomes.

### Naming the planks

With one landing the regions are `bottom` and `side`, which is what a builder
calls them. With more, numbering them `strake 1`, `strake 2` is no help at all
when you are holding a panel and want to know whether it is the bottom.

So each plank takes the name of the line it reaches **up to** — the plank
bounded by the line called `Bottom` *is* the bottom, which is exactly what that
line means. The part's note carries both bounds in the plan's own words:
`Keel / rabbet to Bottom; stations TRANSOM–2`.

### Two assembly drawings, answering different questions

**Assembly diagram** — the hull regions drawn on the plan. *Where on the boat
is this piece?*

**How the pieces go together** — every cut piece drawn in its assembly
relationship: strakes stacked keel upward in the order they are hung, each
plank's pieces laid end to end in station order (aft on the left), and every
seam named on both sides of itself. *Which edge of THIS meets which edge of
THAT?*

Moulds are left out of the second one on purpose. A numbered mould is obvious;
the planks are the ones that look alike in a pile.

### Lap bevels

Where two planks meet, the upper one is bevelled so its inner face lies flat on
the outer face of the one below — and the angle needed is exactly **how far the
hull turns at that landing**. On a multi-chine hull that turn is drawn on the
plan as the corner in the section. So having traced the lands, the bevels are
already known: they come out as a table, per land, per station.

It's measured in the station plane, deliberately — that's the angle you read
with a bevel gauge held flat against the mould, which is how it gets used. Where
a land sweeps up steeply near the stem it runs at an angle to that plane and the
true dihedral is a little smaller, so the figure is generous there, which is the
way to err when planing a land.

### Lap allowance

This one **cannot** be derived, because it depends on what the line on your plan
means, and plans differ. So it's stated:

- **visible seam** — the drawn line is the lower edge of the upper plank, the
  one you can see. Each plank then runs *up* under the one above it, so the lap
  goes on its **upper** edge.
- **land line** — the drawn line is the upper edge of the lower plank, hidden
  under the lap. Each plank runs *down* under the one below, so the lap goes on
  its **lower** edge.

Either way it's added at every internal landing, on **one edge only** — add it
to both and you count each overlap twice. The sheer and the rabbet get none:
there's no plank beyond them to lap with.

It's measured **along the hull**, stepped out around the section, not offset
straight across the flat panel. A lap taken round a corner adds less chord than
it does girth, and cutting to the chord would leave every plank short of its
land.

### The ends of the hull

A hull does not stop at its last station. Aft of station 1 there is still a
transom; forward of the last station the hull runs on to the stem. And because
both are **raked**, how much gets left out depends on how high up you look — on
this boat the transom's foot is at x = 9.8″ and its head at x = 0.4″, so a side
panel that stops at station 1 is missing a wedge nearly ten inches long at the
sheer and nothing at all at the chine. That isn't a panel you trim to fit; it's
the wrong shape.

So the planking gets the transom and the stem as **sections in their own right**,
derived the same way the expanded transom is. They are sections like any other
except that every point carries its own fore-and-aft position — which is what a
rake means. They are *not* stations and never become moulds: you don't cut a
mould at the transom, you cut a transom.

Panels are therefore labelled `TRANSOM` and `STEM` at their end marks rather
than with a station number.

One consequence worth knowing about: a developed strip's **orientation in the
plane is an accident** of how it was laid down — the first triangle sets the
angle, and one skewed bay tips the whole strip onto a diagonal. The shape is
right either way, but everything downstream reads a bounding box, so the
splitter would decide the panel was longer than the stock and cut it in two.
Each panel is rotated to run along its own centreline before anything measures
it, which is also how a plank is drawn.

### Marking where the pieces meet

Every scribe line carries its own name, drawn **inside the cut line** — a label
past the cut goes in the offcut, and you find out after cutting, having believed
the part was marked. A panel's station lines and the mould they land against
read the same, `STN 4` on both, so matching one to the other needs no counting
along a panel from an end you might have picked wrong.

"Inside the bounding box" isn't enough: a developed panel is a long wedge and a
mould is a vee, so most of their boxes is air. `js/labels.js` works out the
horizontal **run of solid material** at the height a label is written at, and
places the text in it — beside the line it names, not at the panel's edge.
Both the DXF writer and the page writer place labels from that one module, so
they can't disagree. Text shrinks to fit rather than running over an edge, and
where it still won't fit:

- a **part's name** falls back to just outside the shape. It's read *before* the
  part is cut, so a name in the waste beats a nameless piece of plywood.
- a **station mark** does not. It's read *after* the part is cut out, so one in
  the waste is one that's gone — it's left off, and reported instead.

Labels that would land on top of each other slide along their own lines: a raked
transom is a fifth of an inch from station 1 at the chine and nine inches from
it at the sheer, so those two names start out overlapping.

### Starting over

**New** in the top bar clears everything and brings the drop target back. It
names exactly what it is about to discard — the image, the traced curves, the
stations — because the autosave is the only copy unless the project was
exported, and there is no undo.

Resetting has to clear more than the project object: the image and its ink mask,
the parts list the CAD tab caches, the scale sweep, and any half-finished click
flow. Leave one behind and the new plan gets measured against the old one's
state, which surfaces three tabs later as numbers nobody can explain.

### Scale against waste

Scaling a hull does not scale its waste. The stock stays 4×8 whatever you do, so
as the boat grows each panel walks across the sheet until it no longer fits —
then splits, and the offcut it leaves is dead. Sheet count against scale is a
**sawtooth, not a slope**, and it can't be reasoned out from the drawing: the
whole boat has to be nested at every scale and counted.

The **Scale** tab does that. Each row is a complete nest of every part at that
scale, reporting how long the boat comes out, how many sheets it takes, what
fraction of them ends up in the boat, and how much plywood goes in the bin.
Click a row to build at that scale.

Rows marked green are the **frontier** — a plain Pareto front over (length up,
sheets down). Nothing else gives a boat at least as big for no more plywood.
That's the question a builder actually asks. On the sample hull, x1.30 gives a
20′10″ boat on the same 18 sheets that x1.15 spends on an 18′5″ one: nearly two
and a half feet of boat for nothing.

Two columns are about the **boat** rather than the drawing, and neither is
proportional:

**Carries** is displacement, which goes as the **cube**. At ×0.8 a two-person
boat becomes a solo one — 0.51× the load — and nothing on the lines plan says
so. At ×1.3 it carries 2.20×.

**Ply** is panel thickness, which wants **k^1.5**, not k. Bending stress in a
panel goes as *p·b²/t²*; both the pressure head and the panel span grow with the
boat, so holding stress constant needs *t² ∝ k³*. Thickness has to grow *faster*
than length — scale a hull geometrically and you under-build it. Run the same
arithmetic downwards and a smaller boat can honestly use thinner ply:

| scale | length | carries | geometric (wrong) | k^1.5 | buy |
|---|---|---|---|---|---|
| ×0.80 | 12′10″ | 0.51× | 0.30″ | 0.27″ | 1/4″ |
| ×1.00 | 16′0″ | 1.00× | — | — | 3/8″ |
| ×1.30 | 20′10″ | 2.20× | 0.49″ | 0.56″ | 1/2″ |

That's the physics, not a scantling rule. For a boat that carries people the
authority is ISO 12215-5 or an equivalent; what this gives you is the direction
and the rough size, next to the sheet count where the decision is being made.
Frames are the same story, and worse: required section modulus goes as roughly
k⁴ while a geometrically scaled frame only gives k³.

Changing the scale deliberately does **not** change the plank thickness setting,
because that setting drives the mould offset — moving it silently would move
every mould. The hint tells you what the new scale wants instead.

Two more things the sweep will not do for you. Stock size and backbone thickness
are real materials that don't scale with the drawing — which is precisely why
the sawtooth exists. And every row was nested at the plank thickness currently
set, so the sheet counts compare different boats built from the **same**
plywood: as a packing measure that's exact, as a cost comparison across scales
it isn't (6 sheets of 1/4″ is not 18 sheets of 1/2″).

Finding this also fixed a bug that had nothing to do with scale. The nester
keeps a margin at the sheet edge, dilates every part by the cutting gap, and
rasterises — so the biggest part it can actually place is several inches
smaller than the sheet. The splitter was measuring against the bare sheet
instead, which left a band where a panel was too short to split and too long to
nest. Parts in that band vanished silently. `usableStock()` in `js/nesting.js`
is now the single answer to "how big can a part be", and everything that decides
where to cut measures against it.


### Start from a hull type

No plan to trace? The Setup tab starts one from the app's own numbers (never
from anyone's plan): the lines are laid on the views as if traced, then
lofted, planked, outfitted and floated like any other, and can be stretched.

- **Flat-bottom skiff**, 10–18′: a wide bottom flat across, rockered fore and
  aft, flared sides, a raked stem and transom. Steady: a 14-footer has a GM of
  about 38″ with one aboard.
- **Dory**, 12–18′: a narrower bottom, more flare, more sheer. Tender until
  it is loaded and heeled onto its flare: GM about 9″ at 14′.
- **Færing** (Nordic double-ender), 14–22′: a keel, a curved stem and
  **sternpost** rising high at both ends, and four broad lapstrakes a side
  (garboard, second, third, sheer) whose lines sweep up into the ends. Every
  line is a fixed fraction of the way from the rabbet to the sheer, and the
  stem and post are drawn through the same fractions, so lines and ends agree
  by construction. A 17-footer with 300 lb aboard floats level with about
  10½″ of freeboard. Framed with sawn frames fitted to the planked shell.
- **Canoe** (stitch-and-glue), 12–18′: three ¼″ ply panels a side (bottom,
  bilge, side) butted edge to edge and glued, no keel timber: the two bottom
  panels meet each other on the centreline, with a small inner stem at each
  end. Two seats and a yoke. The 16-footer carries two paddlers (350 lb) with
  8½″ of freeboard and a GM of about 3″.
- **Kayak** (stitch-and-glue), 12–18′: the same three panels a side in 4 mm
  ply, 25″ wide, decked fore and aft with a coaming round the cockpit. The
  16-footer with a 200 lb paddler has a GM of about 1¾″: tender, as a kayak
  is, balanced from the hips.

- **Runabout** (outboard or inboard electric), 14–20′: a ply V-bottom on
  frames, two bottom panels meeting on the centreline with an outer keel glued
  on outside, hard chines with spray rails, and a raked transom. The deadrise
  is 12° through the planing run aft and deepens to about 45° in the entry;
  the bottom's forward bay twists about ¼″, which ⅜″ ply takes. Foam tanks
  aft and under a bow locker float her swamped, motor and all.

**A motor: an outboard, or an inboard electric** (Outfit tab, *Motor*).
- **Outboard.** Set the horsepower and the shaft (15″, 20″ or 25″: the transom
  height the motor is made for). The runabout's transom stands 24″, so it is
  cut down to a 20″ shaft in a notch (marked on the cut transom), with a motor
  board inside for the clamps and a self-draining **motor well**: a bulkhead
  across the boat and a floor between it and the transom. The Build tab
  checks that the transom suits the shaft and that a notch has a well behind
  it. The Float tab weighs the motor and fuel where they are, then works out:
  - pounds per horsepower and a planing speed by Crouch's rule (a rule of
    thumb: 16′ with 25 hp and 400 lb aboard, about 26 knots);
  - the Coast Guard **horsepower** rule (33 CFR 183.53: length × transom
    width, its table or formula, more with remote steering on a 20″ transom);
  - the weight capacity by the outboard rule (183.35), the motor and fuel
    taken out of it;
  - whether the well's floor is above the water, so it drains.
- **Inboard electric.** Set the motor's kW, the battery's kWh and the
  propeller. The motor goes on two beds far enough forward for a 10° shaft;
  a shaft log on the centreline, the propeller under the hull clear of it by
  15% of its diameter, a rudder on the transom behind it and a battery box
  right aft, clear of the stern tank. The Build tab checks the shaft angle
  (over 12° warns), the rudder against the propeller, and that nothing sits
  inside a sealed tank. The Float tab gives:
  - top speed and a cruise at a speed/length of 1 by Gerr's displacement
    formula (16′ with 4 kW and 5 kWh: about 3.7 knots for 6½ hours);
  - how deep the propeller is;
  - where the battery would float her level;
  - the inboard weight-capacity rule (183.33, which takes the machinery off
    four times).

**Canoes and kayaks float by their own numbers.** The Float tab's
propulsion is set to *paddle*: the Coast Guard capacity rule does not cover
canoes and kayaks, so instead of a plate figure it gives what the boat
carries floating level with 6″ of freeboard left (3″ decked at both ends).
A canoe's crew is split between the seats that say so (half on the bow seat,
half on the stern seat, none on the yoke); a kayak's paddler sits on a pad
in the cockpit.

Shorter or longer, beam and depth go as the square root of the length, and
the stations stay about as far apart, with a half station in the last bay
where the flare twists into the stem (and, on the færing, the post). Each comes with gunwales, knees and a
thwart at a rowing height for its depth. **Stations** sets how many spaces
the length is divided into; blank keeps the type's own spacing. Fewer means
fewer moulds, and more twist between them, which the Build tab reports. To place them
unevenly, where the tanks and lockers will go, edit them in the Stations tab
afterwards.

**A sternpost is a real aft end.** Trace a curve named `Sternpost` in the
profile and the boat is a double-ender: the aft end section is derived from it
the way the stem's is (filled in along its curve, moved in by the plank
thickness to the bearding line, forward and up). The planks are developed
round it with a fan of triangles, as at the stem, so their ends follow the
post's curve instead of cutting straight across it, and the Build tab measures
them against it. The sternpost is cut as a backbone timber, there is no
transom, and the Float tab sees the post as the aft end.

A bottom flat across is cut as **one panel across the centreline**, not two
halves: the halves lie in one plane there and their centreline edge develops
dead straight, so each half mirrored about it is the whole bottom (as long as
it fits the sheet's width). It is cut once, and the sides are still a pair.

### A new hull from this one

The Scale tab can also stretch the hull: **length**, **beam** and **depth**
each by its own factor (0.5–2). A stretch along each axis keeps straight lines
straight and flat planes flat, so a hull that planks well gives one that
planks well, and the new boat goes through the same lofting, planking, build
checks and Float tab as the old.

It is done in the calibrations, so the tracing stays on the drawing: the new
hull simply has more (or fewer) inches to each pixel along each axis, and the
stations move with the length. Thwarts and a set mast position move with the
length; seat heights do not, being sized to a person; a set sail area is
cleared so the rule sizes the sail for the new boat; pinned notes are
dropped. The open project is saved to a file first, then replaced.

Stretched to 14′ 4″ (length +12%, beam and depth +5%), the Pooduck still
planks with no errors, weighs about 180 lb against 157, and its Coast Guard
capacity goes from about 730 to 910 lb.
### The two exports

There are exactly two, and they are **the same package in two formats**:

**Export PDF** — the whole document in the order it gets used: contents, the
table of offsets, the strongback setup figures, the derived sections, the body
plan, the backbone profile, the assembly diagram, the full-size lofting sheets
scaled to fit, the nested stock sheets, and every part on its own.

**Export all files (.zip)** — the same content as DXF and CSV, for CAD and CAM.

Both are driven from one manifest in `js/packages.js`, and a block declares its
PDF side and its file side together. Anything that genuinely cannot cross — a
3-D model has no paper equivalent, a shaded photo of your own plan has no vector
equivalent — says so, **and that reason is printed in both packages**. The
contents page and the `README.txt` are rendered from the same manifest, so they
cannot disagree about what was actually produced.

`test/packages.test.mjs` asserts the invariant: every block reaches both sides
or declares which side it skips and why. A difference you can read about is a
decision; a difference you find later is a bug.

The scale is **derived from the paper, not chosen**: fit a 4×8 sheet to the
printable area and round to a ruler-friendly ratio. Letter landscape gives 1:10
(the sheet draws 9.60″ × 4.80″), Tabloid gives 1:6. The page turns landscape by
itself, because plywood is twice as long as it is wide and paper isn't. The
per-part pages take whatever scale fits the biggest part, so nothing is silently
dropped for being too large.

Both are written directly rather than through a library, so a 48″ part at 1:8
measures exactly 6.000″ on the page — asserted in PDF points, and the derived
stock scale is asserted to fit every paper size against several stock sizes.

Every page states its scale and carries a **measured bar**. Check it with a ruler
before trusting a print: a printer set to "fit to page" silently rescales
everything, and nothing else on the sheet would give that away.

A part too big for the paper at the chosen scale is **reported, never shrunk** —
quietly rescaling one shape would produce a set of patterns that don't go
together.

### The assembly diagram

A cut list tells you what to make; it doesn't tell you what any of it **is**. So
there's an export that shades each panel onto your own plan — the bottom region
between keel and chine, the side between chine and sheer, in both views — with
the panel names on it and dashed lines where one piece hands over to the next.
It answers "where does this go on the boat" by pointing at the drawing you're
already looking at.

On a flat-bottomed hull the profile's bottom region comes out as a thin sliver,
which is correct and worth noticing: it's the drawing telling you the bottom is
flat athwartships.

### Nesting

Parts are nested by **shape**, not by bounding box, on a raster of the sheet.
That matters because rectangle packing can't let a tapered panel lie in the
hollow of its neighbour — and hull panels are all taper.

Measured on a real project, 26 pieces onto 4×8 sheets:

| method | sheets |
|---|---|
| shelf packing (rows) | 12 |
| MaxRects, bounding boxes | 10 |
| shape nesting | **9** |

The interesting part is *which* rotation does the work. Allowing a **180° flip**
gets the whole gain — two wedges nest head to tail. Finer angles (every 45°,
every 22.5°) buy nothing at all, because rotating a long tapered panel only makes
its bounding box bigger and the parts are already longer than the sheet is wide.
So the default is flip-plus-quarter-turns, which is both the best result and the
fast one.

### Seeing the parts before you cut them

Every part gets a thumbnail under the parts list, drawn to its own scale with
its real length beneath. Click one to include or exclude it. A shape you are
about to cut plywood from is worth looking at first — and the dimensions matter
as much as the outline, since a mold that reads five feet tall and nine inches
wide is wrong in a way the picture alone might not give away.

The body plan preview reports **beam and depth** for the same reason. A small
craft is wider than it is deep; if that readout says otherwise, the two views
are calibrated at different scales and every section is the wrong shape. That
now warns explicitly, with both px/in figures and the fix.

### Picking parts

Everything cuttable is a **part** — a station mold or a developed plank panel —
and the CAD tab lists them all with a checkbox each, plus *All / None / Molds
only / Panels only*. Molds nest onto stock exactly like panels do.

Two export buttons work on the selection:

- **One file each** — `molds/mold-3.dxf`, `panels/side-A.dxf` … every part on
  its own origin. This is what you want for pulling a single shape into Fusion,
  or sending one piece to the CNC.
- **Nested on sheets** — just the selected parts packed onto 4×8 stock.

Molds carry waterline scribes and a chine tick; panels carry the frame
positions. Quantities are worked out for you: a half section needs two molds per
frame, a mirrored one needs a single full mold, and every panel is cut twice for
port and starboard.

Selection is stored as the parts switched *off*, so anything that appears later
— because you added a station or raised a strake count — is included by default
rather than silently missing from the next export.

### What comes out

One `.zip`, grouped by what the files are for:

| file | what it's for |
|---|---|
| `README.txt` | what is in the package, the setup figures, the Fusion steps and the exact station plane offsets |
| `tables/offsets.csv` | the table of offsets |
| `tables/strongback-setup.csv` | setup height, and per station: sheer, keel, mould depth, leg length; then the stem post |
| `tables/sections.csv` | every derived point, if you'd rather script it |
| `tables/parts.csv`, `tables/panels.csv` | the cut list, and every panel with its developed size |
| `drawings/hull-sections-3d.dxf` | all sections as 3D polylines at their true station positions, one layer each — try this in Fusion first, and if the 3D coordinates survive you can loft straight away |
| `drawings/nested-molds.dxf` | every section laid flat side by side with centreline/baseline scribe lines and station labels |
| `drawings/stations/station-NN.dxf` | one per station, on its own origin, for the plane-by-plane Fusion workflow |
| `drawings/centreline-profile.dxf` | keel, chine and sheer seen from the side — the backbone outline, rocker included |
| `drawings/assembly.dxf` | which panel covers which part of the hull, both views, as geometry |
| `drawings/plan-overlay.png` | the same thing shaded onto your own scanned plan |
| `loft/loft-sheet-N.dxf` | the full-size 1:1 lofting sheets |
| `stock/sheet-N.dxf` | the nest — layers `PANEL`/`MOLD`/`BACKBONE` (cut), `SCRIBE` (frame positions, waterlines), `LABELS`, `SHEET` (stock outline, reference) |
| `parts/{molds,backbone,panels,transom}/*.dxf` | each shape alone on its own origin |

DXF is written as R12 (`AC1009`) with `POLYLINE`/`VERTEX`, which is the most
widely readable flavour there is — CAM software is where you meet the strictest
parsers. Output is verified against `ezdxf`'s strict reader in testing, and the
zip against the system `unzip`.

### Planking

The hull is split at the chine into a bottom region and a side region, and each
is divided by **girth** — arc length measured round the section — rather than by
height or breadth. Girth division is what makes planks come out an even width
along their length, and it's how a builder lays out landings by hand.

- **1 bottom + 1 side strake** is the plywood-chine case: one bottom panel and
  one side panel per side.
- **More strakes per region** gives lapstrake. Same code, same girth division.

Each strake is then unrolled into a flat panel by the standard triangulation
method — the strip is cut into triangles and they're laid down one after
another, each keeping its exact edge lengths. Panels longer than your stock are
split **on a station**, so the joint lands on a frame where a butt block or
scarf belongs, and consecutive pieces share the station they were cut at.
Everything is nested onto sheets (4×8 by default) with the frame positions
scribed across each panel.

Verified against surfaces whose flat pattern is known: a flat plate develops
back to itself, a cylinder develops to a rectangle, and every edge length on the
hull matches its length in the plane to 1e-9.

### Two numbers to read before cutting a panel

**Distortion** is how far the strip is from being genuinely developable. The
tool says *where* the worst of it is, because that changes the answer: piled
into one bay it usually means a sharp bow or transom with the stations too far
apart, and the fix is another station there — spread along the panel it means
the strip is too wide, and the fix is more strakes.

**Girth shortfall** is how much more the section curves between two landings
than the flat panel spans. The panel comes out that much narrow. It's exactly
zero on flat chine panels and shrinks as you add strakes.

### Two things that will bite you

**Plank thickness.** A new project starts at ½″ plywood (`js/defaults.js`);
change it to what you are planking with. Set to zero, these are *outside-of-planking* hull
lines. Cut molds to that and the boat comes out two plank thicknesses fat. Set
the thickness and sections are offset inboard along their own normals — and
anchored back onto the centreline, so mirrored halves meet without a notch.

**Pinched sections.** A hull widens to its maximum beam and then at most tucks
back in. It never pinches in and flares out again. When the tool sees that it
says so, because it almost always means a waterline was traced off the wrong
curve or carries a name whose height isn't where it really sits. Tumblehome is
allowed and isn't flagged.

## Files

- `sample/make_sample.py` regenerates the test plan and its ground truth.
- **Save project** writes a `.json` holding everything including the image, so it
  reopens exactly as you left it. Your work also autosaves to the browser.
- `window.lofting` is a deliberate scripting hook — `state`, `buildTable()`,
  `toCSV()`, `toJSON()` — for driving the app from the console.

## Tests

```bash
npm test
```

covers the maths: calibration, spline sampling, F-I-E round-tripping, scaling,
reentrant curves, the dimension chain, section derivation, the mold offset, DXF
structure and the zip.

The imaging path needs a real canvas, so it's a page instead — serve the folder
and open `test/accuracy.html`. It re-runs the accuracy measurement above and
fails loudly if it regresses.

```bash
npm run serve
```

## Not there yet

- **The rest of the outfit.** Gunwales, breasthook, quarter knees, thwarts,
  risers, moulds left in as frames, floors, floorboards, buoyancy tanks and
  the deck are in (the Outfit tab), and the Float tab floats the whole boat. Sawn frames
  at any position, steam-bent ribs, side tanks, rowing and the rig are not
  yet; DESIGN-SPEC.md has the order.
- **Laps in 3D.** Every lapstrake plank is developed on the mould line, so in
  the Build view the thick planks pass through each other at a lap rather than
  the upper one riding outside the lower. The cut shapes are right; the picture
  at the lap is not yet.
- **The transom end of a plank** is still straight from landing to landing. The
  stem end follows its curve; a curved transom edge would want the same.
- **Plywood stiffness.** The virtual build shows where flat ply will not lie, but
  not where it will not BEND — paper takes any curve and 6 mm ply does not. A
  minimum bend radius per material is the next check worth adding.
- **True spiling.** Panels are developed, not spiled off a set-up hull. Cut one
  and offer it up before cutting the rest.
- **Tracing in the body plan.** Sections are currently derived from the profile
  and half-breadth views. Tracing the drawn body plan directly would be a
  useful cross-check against the derived one.
- **PDF input.** Convert to PNG first.
- **Batch processing.** One plan at a time, by design.
