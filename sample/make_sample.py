#!/usr/bin/env python3
"""Draw a synthetic lines plan whose true offsets are known exactly.

The point is verification: trace this sheet in the app and the table it
produces should match ground-truth.md to within a thirty-second of an inch.
The sheet is deliberately drawn 1.5 degrees off level, like a real scan.
"""
import json, math, pathlib
from PIL import Image, ImageDraw, ImageFont

OUT = pathlib.Path(__file__).parent
SPAN_IN   = 172.0          # station 0 to station 9, inches (14'-4")
PX_PER_IN = 7.0
SKEW_DEG  = 1.5            # the sheet sits slightly crooked, as scans do

# Bay spacings read the way they are printed on a plan, aft to forward.
BAYS = [24.0] + [20.0] * 6 + [19.0, 9.0]
STATIONS = [0.0]
for b in BAYS:
    STATIONS.append(STATIONS[-1] + b)

# --- ground truth ---------------------------------------------------------
# Heights above baseline (profile view)
def sheer_h(x):  return 26.0 + 12.0 * (x / SPAN_IN) ** 1.8
def chine_h(x):  return  8.0 +  9.0 * (x / SPAN_IN) ** 2.4
def keel_h(x):   return  1.5 +  3.0 * (x / SPAN_IN) ** 3.0

# Half-breadths from centreline (plan view). Both taper to ~0 at the stem.
def sheer_b(x):  return 34.0 * math.sin(math.pi * (1.0 - x / SPAN_IN) ** 0.62) ** 0.9 + 1.0
def chine_b(x):  return 30.0 * math.sin(math.pi * (1.0 - x / SPAN_IN) ** 0.55) ** 0.9 + 0.5

PROFILE = [("Sheer", sheer_h), ("Chine", chine_h), ("Keel / rabbet", keel_h)]
PLAN    = [("Sheer", sheer_b), ("Chine", chine_b)]

# --- sheet layout (pixels, before skew) -----------------------------------
W, H = 1500, 1180
PROF_ORIGIN = (150.0, 470.0)    # baseline at station 0
PLAN_ORIGIN = (150.0, 1110.0)   # centreline at station 0

def skew(p, origin):
    """Rotate the whole sheet about its centre so nothing is exactly level."""
    a = math.radians(SKEW_DEG)
    cx, cy = W / 2, H / 2
    x, y = p[0] - cx, p[1] - cy
    return (cx + x * math.cos(a) - y * math.sin(a),
            cy + x * math.sin(a) + y * math.cos(a))

def prof_px(x_in, h_in):
    return skew((PROF_ORIGIN[0] + x_in * PX_PER_IN, PROF_ORIGIN[1] - h_in * PX_PER_IN), PROF_ORIGIN)

def plan_px(x_in, b_in):
    return skew((PLAN_ORIGIN[0] + x_in * PX_PER_IN, PLAN_ORIGIN[1] - b_in * PX_PER_IN), PLAN_ORIGIN)

img = Image.new("RGB", (W, H), "white")
d = ImageDraw.Draw(img)
try:
    font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Courier New.ttf", 13)
    small = ImageFont.truetype("/System/Library/Fonts/Supplemental/Courier New.ttf", 11)
except OSError:
    font = small = ImageFont.load_default()

def curve(fn, mapper, width=2, fill="black"):
    pts = [mapper(x, fn(x)) for x in [i * SPAN_IN / 400 for i in range(401)]]
    d.line(pts, fill=fill, width=width, joint="curve")

# baseline + centreline
d.line([prof_px(-6, 0), prof_px(SPAN_IN + 8, 0)], fill="black", width=2)
d.line([plan_px(-6, 0), plan_px(SPAN_IN + 8, 0)], fill="black", width=1)

# station lines through both views
for i, x in enumerate(STATIONS):
    d.line([prof_px(x, -6), prof_px(x, 44)], fill=(120, 120, 120), width=1)
    d.line([plan_px(x, -6), plan_px(x, 40)], fill=(120, 120, 120), width=1)
    for mapper, off in ((prof_px, -13), (plan_px, -11)):
        p = mapper(x, 0)
        d.text((p[0] - 4, p[1] + (10 if mapper is plan_px else 4)), str(i), fill="black", font=small)

# waterlines in the profile, a few grid lines like a real plan
for wl in (12, 18, 24, 30, 36):
    d.line([prof_px(-4, wl), prof_px(SPAN_IN + 6, wl)], fill=(170, 170, 170), width=1)
    p = prof_px(SPAN_IN + 7, wl)
    d.text((p[0] + 3, p[1] - 7), f"W.L.{wl}", fill=(110, 110, 110), font=small)

for name, fn in PROFILE:
    curve(fn, prof_px)
for name, fn in PLAN:
    curve(fn, plan_px)
def fie(v):
    ticks = round(abs(v) * 8); e = ticks % 8; ti = (ticks - e) // 8
    return f"{ti // 12}-{ti % 12}-{e}"

# the dimension chain, printed the way the app wants it typed in
d.text((150, 60), "SYNTHETIC LINES  —  for checking the Lofting tool", fill="black", font=font)
d.text((150, 82), f"STATIONS {' '.join(fie(b) for b in BAYS)}", fill="black", font=small)
d.text((150, 100), f"BASELINE TO STN 9 = {fie(SPAN_IN)}    SHEET SKEWED {SKEW_DEG} DEG", fill="black", font=small)
d.text((150, 430), "PROFILE — heights above baseline", fill="black", font=small)
d.text((150, 700), "HALF-BREADTH — from centreline", fill="black", font=small)

img.save(OUT / "sample-lines.png")

truth = {
    "spanInches": SPAN_IN, "pxPerInch": PX_PER_IN, "sheetSkewDeg": SKEW_DEG,
    "spacingChain": ", ".join(fie(b) for b in BAYS),
    "stations": [{"name": str(i), "x": x} for i, x in enumerate(STATIONS)],
    "heights": {n: [round(f(x), 4) for x in STATIONS] for n, f in PROFILE},
    "halfBreadths": {n: [round(f(x), 4) for x in PLAN] for n, f in PLAN} if False else
                    {n: [round(f(x), 4) for x in STATIONS] for n, f in PLAN},
}
(OUT / "ground-truth.json").write_text(json.dumps(truth, indent=2))

lines = ["# Ground truth for `sample-lines.png`", "",
         f"Overall {fie(SPAN_IN)} over {len(STATIONS)} stations, drawn at {PX_PER_IN} px/in,",
         f"with the sheet rotated {SKEW_DEG}° so calibration has to deskew it.", "",
         f"Dimension chain to paste into the Stations tab: `{truth['spacingChain']}`", ""]
for title, group in (("Heights above baseline", truth["heights"]),
                     ("Half-breadths from centreline", truth["halfBreadths"])):
    lines += [f"## {title}", "",
              "| Stn | Position | " + " | ".join(group) + " |",
              "|---|---|" + "---|" * len(group)]
    for i, st in enumerate(truth["stations"]):
        lines.append(f"| {st['name']} | {fie(st['x'])} | "
                     + " | ".join(f"{fie(group[n][i])} ({group[n][i]:.3f}\")" for n in group) + " |")
    lines.append("")
(OUT / "ground-truth.md").write_text("\n".join(lines))
print("wrote sample-lines.png, ground-truth.json, ground-truth.md")
