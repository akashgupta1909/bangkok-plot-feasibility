# Build spec: Bangkok ย.9 plot feasibility tool

Deadline: **Fri 4 Dec 2026, 21:24 IST**. Rules and sources are in `research.md` ([T] read in text, [S] secondary,
[A] assumption). Where this file and research.md differ, this file wins. Revised 2 Dec after the legal review
(research.md section 10).

## 1. Product
Draw a plot in Bangkok, mark its edges, pick a building type. See the rules, the allowed 3D space, at least two
designs with pass/fail checklists, among real buildings and roads. Everything updates live. Browser only, no backend.

Not in scope: other zones, FAR bonus designs (show as information only), cost or revenue, unit floor plans.

### Screen
- Left: inputs. Centre: map (draw) and 3D view. Right: rules, designs, checklist, area schedule.
- Banner: "Concept study. 2013 city plan. Not legal advice. Zone not verified by this tool."

### Inputs
| Input | Detail |
|---|---|
| Plot | Polygon drawn on the map; drag, add and delete vertices. Also load a preset demo plot |
| Zone | Zoning overlay (Longdo WMS, attributed, display only); user ticks "this plot is in ย.9". If unticked, results are marked unverified |
| Edges | Each: neighbour (default), road, or water. Water: width or lake/sea |
| Roads | A road is a group of **contiguous** edges with one right-of-way width W (2-100 m) and two ticks: "public (open to public use)" (default on) and "continues to another road of the same width class" (default on). Curved frontage = several edges in one road |
| Road width | Prefill from map road class, labelled "guess"; always editable |
| Transit | "Within 500 m of a station platform" tick (user-stated) |
| Type | Condo (default), office, hotel, retail. Retail has a switch: "shopping centre" (default) / "single-occupier commercial building" |
| Assumptions | Editable, collapsed (section 3) |

## 2. Rules engine
Pure functions, no UI or map code. Each result carries value, source clause and status tag.

Symbols: S = plot area. G = total floor area of all floors of all buildings, **including basements, parking floors
and balconies**, excluding the open roof deck [T: MR33 cl.1 floor-area definition; Plan cl.54 exempts only bonus
parking]. W = road right-of-way.
Two heights per building:
- **H_slab**: ground to roof slab. Used for the 23 m high-rise and 15 m large-building classes [T: MR33 cl.1, BKK 1(101)].
- **H_top**: road level to the highest part, including parapet and rooftop core. Used for the height plane, the 9 m
  neighbour bands and the 15 m all-round band [T: MR55 cl.44 para 2, BKK 1(7)]. Only separate rooftop structures
  (signs, masts) are excluded [T: MR55 cl.44 para 3]; none are drawn.

### 2.1 Area limits
- G <= 7 S
- Open space (uncovered ground, or structures <= 1.2 m above ground with nothing over them) >= max(k S, 0.045 G);
  k = 0.30 if any residential use, including hotel [T: BKK 1(112) residential includes temporary stays; cl.52(2)],
  else 0.10.
- Permeable planting >= 0.5 x max(k S, 0.045 G) [A: stricter reading of Plan cl.16(2)]. Counts only natural ground:
  not over basements, drives, ramps, paving or the fire lane. Assumption "grass-block fire lane counts as permeable",
  default off.
- Footprint = union of everything more than 1.2 m above ground, balconies and overhangs included.

### 2.2 Classes (per building)
- high = H_slab >= 23. extraLarge = building area >= 10,000 m2 (all floors, basements and parking included).
  `strict = high || extraLarge`
- large = area > 2,000 m2, or (H_slab >= 15 and area > 1,000 m2)
- A building is one connected structure: a shared basement or podium makes one building [A]. Link bridges
  (3-6 m wide, >= 5.5 m clear) do not join buildings or count in area [T: MR55 cl.32/1-32/2]; not drawn.

### 2.3 Strict buildings need
- W >= 10 (building area <= 30,000 m2) or W >= 18 (> 30,000 m2), with the continuation tick [T: MR33 cl.2]
- plot frontage on that road >= 12 m (summed over the road's edges)
- **a 12 m wide strip of plot, free of building, from that frontage to the building** [T: MR33 cl.2 para 3]. Check:
  some 12 m window on the frontage, swept perpendicular to the frontage until it meets the building, stays inside the plot.
  Catches flag-shaped plots.
- 6 m from every neighbour boundary and road, above and below ground [T: MR33 cl.4]
- **6 m uncovered fire lane all round the building, inside the plot** [T: MR33 cl.3]. Square corners (mitred ring,
  conservative) [A]. Not permeable unless the grass-block assumption is on. The fire lane and the permeable area must both fit.
- FAR <= 10 (never binds here)

### 2.4 Required distance from each edge
Road edge (distances from the road boundary; the road is the **line** of its edges with the end edges extended past
the plot, not a segment with round ends):
- front setback: W < 6 and building <= 2 storeys and <= 8 m: 3 m from centreline. Buildings > 2 storeys or > 8 m,
  and large buildings: W < 10: 6 m from centreline = 6 - W/2; 10 <= W <= 20: W/10; W > 20: 2 [T: MR55 cl.41, BKK cl.50]
- height plane, per point: d >= h/2 - W, where h = height of that point (top of each floor's walls, parapet, core)
  [T: MR55 cl.44]
- all-round: 1 (H_top <= 15), 2 (H_top > 15) [T: BKK cl.55]
- strict: 6
- d = max of all that apply
Neighbour edge (walls with openings or balconies; designs always have them):
- strict: 6
- otherwise by **whole-building** height [T: MR55 cl.50]: H_top <= 9: 2; H_top > 9: 3, on every floor. Also floors 3 and
  up: 3 even if H_top <= 9 [T: BKK cl.54]. Never below the all-round value.
Water edge: 3 (width < 10), 6 (>= 10), 12 (lake/sea); never below the neighbour value. [A]
Several roads: every road's setbacks and height plane apply; no corner-lot relaxation (stricter than MR55 cl.44-46,
which use the nearest or wider road). [A]
Not applied: wide-road height exception (80 m road), corner cuts, aviation limits. Show in "not checked" list.

### 2.5 Between two buildings on the plot (MR55 cl.48, walls with openings, by H_top)
Both <= 9 m: 4 m. One <= 9, other 9-23: 5 m. Both 9-23: 6 m. A strict building: >= 6 m and its fire lane clear. [A]
"9-23" means H_top > 9 and not strict: a low-rise block whose parapet or core reaches above 23 m (H_slab < 23) uses
the 9-23 values. [A]

### 2.6 Road frontage shape [T: BKK cl.53]
Each building on a public road: the length of its ground-floor outline facing the road (outward normal within 45° of
the road's, within 20 m of the road boundary) must be > 1/8 of that outline's perimeter. Fails, for example, a
15 x 60 m slab end-on to the road, or a tower set > 20 m back. The alternative (BKK cl.52(6) front open space) is
not modelled; a failure blocks the design and says so.

### 2.7 Use limits (Plan cl.16, with cl.36 for what "on a road" means)
Area = the use's operating area, including parking serving it [A: cl.4 "พื้นที่ประกอบการ" includes continuing use].
| Use | Allowed if | "On a road of X m" also needs (cl.36) |
|---|---|---|
| Hotel > 80 rooms | W >= 12, or transit | frontage on that road >= 12 m; road links to roads of >= 12 m and >= 8 m; plot within 200 m of it |
| Office > 10,000 m2 | W >= 16, or transit | frontage >= 16 m; links >= 16 m and >= 12 m; within 300 m |
| Retail 5,000-10,000 m2 | W >= 12, or transit | as hotel |
| Retail > 10,000 m2 | W >= 16, or transit | as office |
The "links" and "within" conditions reuse the continuation tick and the plot geometry.

### 2.8 Parking and access [T: BKK cl.83-90, 99]
- Condo: units >= 60 m2 -> 1 each. Hotel: <= 30 rooms 10 spaces; +1 per 5 rooms to 100; +1 per 10 rooms above 100
  (no function hall assumed). Office: 1 per 60 m2. Retail, shopping centre: **1 per 20 m2** (cl.84(5)); single-occupier
  commercial building: 1 per 60 m2 (cl.84(18)). Office and retail rates apply to use area excluding toilets, lifts and
  cores (cl.83, last paragraph) = 0.85 x gross non-parking floor area [A].
- large building: required = max(type result, ceil(area / 120)). Area includes parking floors, so iterate
  [A, conservative]. Show beside it the number with parking floors excluded, labelled "if parking is not counted".
- Round up each use separately (cl.85).
- >= 15 spaces: the road is W >= 6 and continues to a wider public road (cl.90). Ramp <= 15%. Bay 2.4 x 5 m,
  two-way aisle and entrance 6 m.
- Vehicle entrance 20 m from a junction: not checked.

### 2.9 Plots that cannot be assessed
- No road edge ticked "public": block all designs. "No public road frontage. Access and front open space rules
  (BKK cl.52(6)) are not modelled." Still show the plot, zone rules and FAR/OSR numbers.

### 2.10 Warnings only
Condo >= 80 units or >= 4,000 m2: EIA likely needed (project total, not per building) [S]. Green area 1 m2 per
resident [S]. FAR bonus available (up to +20%), not used; public-space and public-parking bonuses only for public
buildings, i.e. hotel and retail [T: BKK 1(109)].

## 3. Assumptions (editable, not law)
| Item | Default |
|---|---|
| Low-rise (A, C): ground / typical floor (m) | 3.3 / 2.8. Generator may raise typical up to 3.2 while keeping H_slab < 23 |
| Tower (B): ground / residential / office / hotel / retail / parking floor (m) | 4.5 / 3.2 / 4.0 / 3.2 / 4.5 / 3.0 |
| Parapet / rooftop core (lift, stair) | 1.2 m at roof edge / 3.5 m high, 8% of top plate (at most 150 m2), centred |
| Sellable or lettable share of above-ground non-parking floor area | condo 0.75, office 0.80, hotel 0.65, retail 0.70 |
| Use area for parking rates (office, retail) | 0.85 of gross non-parking |
| Average condo unit / hotel room gross | 45 m2 / 40 m2 |
| Gross area per parking space | 35 m2 |
| Persons per condo unit (green area warning) | 2 |
| Smallest usable floor plate / narrowest wing | 150 m2 / 8 m |
| Deepest wing, window to window (daylight) | condo and hotel 25 m, office 45 m, retail none; floor more than this from the outside wall becomes a courtyard |
| Grass-block fire lane counts as permeable | off |
| Site | flat; road level = ground |

Floor-to-floor minimums are checks [T: MR55 cl.22]: residential and hotel rooms 2.6 m, office 3.0 m, retail sales 3.5 m.
8 storeys under 23 m (3.3 + 7 x 2.8 = 22.9 m) is a common Bangkok low-rise condo [S: general knowledge, unverified].

## 4. Geometry
- Project lon/lat to local metres (equirectangular about the plot centroid is enough at this size).
- Normalise: counter-clockwise, drop duplicate and collinear points. Reject with a clear message: self-intersection,
  < 3 points, area < 100 m2, > 100,000 m2, outside Bangkok.
- Forbidden zone for each edge at height h:
  - neighbour or water edge: the edge segment buffered by d (round ends; true distance).
  - road: the road's polyline with its two end edges extended 200 m along their direction, buffered by d. This
    gives distance to the road line, as the law measures it; round ends at the plot corner would be too lenient.
- Buildable(H band, h) = plot - union of forbidden zones. A single inward offset or mitred corners are wrong.
- Neighbour and all-round distances depend on the building's height band (H_top <= 9, 9-15, 15-23, strict), so
  compute one envelope per band. Within a band, only the road height plane varies with h.
- Each floor uses the top of its walls (next slab level; at the roof, parapet top) for the height plane; the core is
  checked separately.
- Buildable may split into several pieces or vanish. Handle both. Drop slivers narrower than the minimum wing.
- Use a robust polygon library (Clipper2 or JSTS). Choose in the first hour by passing test T3.
- Show the envelope of the band the selected design uses; offer the others as ghosts.

## 5. Designs
Generate per floor from Buildable, then cap by footprint, FAR, open space with permeable area and fire lane, building
area, parking and frontage shape. Search a small grid (storeys, plate scale and shape, basement levels, number of
buildings); keep the scheme with the most sellable area that passes all checks. Same input must give the same output.

| Design | Idea | Limits |
|---|---|---|
| A Low-rise | One building, H_slab < 23 and < 10,000 m2. Shape variants: bar, L, courtyard | Works on narrow roads |
| B Podium + tower | Strict regime; podium holds parking; podium also 6 m clear and inside the fire lane | Needs W >= 10, 12 m frontage and 12 m access strip |
| C Separate low-rise blocks | Two or more buildings, each < 23 m and < 10,000 m2, spaced per 2.5. No shared basement or podium; each has its own parking and ramp. Shown only when A is capped by the 10,000 m2 limit. A rear block needs its own 6 m drive past the front block, and must pass cl.53 itself (2.6), so a block more than 20 m from the road fails [A] | Small gain on small plots (about +5% on T2); worthwhile from about 3,500 m2 |

- Show at least two passing schemes: the best of each passing design, topped up with A's other shape variants.
- A blocked design shows the specific rule and numbers ("Tower needs a 10 m road; this one is 8 m").
- If none fits, say why and what would change it.
- Appearance: floor lines, balconies or fins, podium colour, ground floor, roof, parapet, core. Anything drawn is inside
  the measured geometry, and balconies count in G and in the footprint.

### Checker (separate from the generator)
Re-measure the finished geometry; never trust generator values. Rows show rule, required, actual, pass/fail, source:
FAR, open space, permeable area, road setback, boundary setbacks, height plane (H_top), building class, strict access
(frontage, 12 m strip, fire lane), building spacing, frontage shape (cl.53), use limit (with cl.36), parking count,
parking road width, floor heights.

### Area schedule
Per building and floor: level, use, gross area, sellable area, parking spaces. Totals must equal G exactly; compute
from the polygons shown, round only for display. FAR = G / S.

## 6. 3D site
- Terrain flat. Roads, water and buildings from OpenFreeMap vector tiles around the plot (about 300 m radius).
- Remove or fade existing buildings that overlap the plot.
- Heights: tiles give 5 m for most buildings. Time-box 2 h to pre-bake Google Open Buildings 2.5D heights for the
  demo area (attribute it; note it underreads towers [S]). Elsewhere: tile value, labelled "heights approximate".
- Plot outline, setback lines and fire lane on the ground, envelope translucent, design solid.
- Rule toggles (road setback, boundary setbacks, height plane, strict 6 m): preview the volume without that rule and
  highlight the difference. FAR, open space, permeable, parking: show as floor-area and footprint caps with
  used/allowed bars. Toggles never change the checklist.

## 7. Technical
- TypeScript, Vite, Preact, MapLibre GL, Clipper2 (`@countertype/clipper2-ts`), Vitest. Static host.
- 3D is MapLibre fill-extrusion, not Three.js: envelope, designs and context buildings share one renderer and camera.
  Plot drawing and editing are our own (no draw library). Context buildings: tile features are merged by height, so
  they are split into single polygons, kept within 350 m, and those overlapping the plot are removed.
- `rules/` and `geometry/` pure and tested; `design/` generator + checker; `worker.ts`; `ui/`.
- Recompute in a web worker; discard stale results. Targets [A]: update < 200 ms while dragging (coarse), final
  < 1 s; 3D at 60 fps on a normal laptop (merge context buildings into one mesh).
- Save inputs in the URL so a case can be shared and reproduced.
- Failures must be visible: map or tiles unavailable still allows drawing and results.
- Public repo: never commit `private/` or `docs/brief.md`.

## 8. Test cases (hand-worked; write these before the engine is "done")
Rectangle R: 40 m (south edge, road) x 50 m, S = 2,000 m2. Other edges neighbours.

**T1: R, W = 12, condo**
- G max 14,000. Open space min at G max: max(600, 630) = 630; permeable >= 315. At G = 8,000: open space 600,
  permeable 300.
- Front setback 1.2.
- Non-strict, same plate on every floor: 9 < H_top <= 15: 34 x 45.8 = 1,557.2. 15 < H_top, H_slab < 23:
  34 x 45 = 1,530. (Footprint cap 1,400 applies on top.) Height plane does not bind below h = 26.4.
- Strict buildable (setbacks only): h = 30: 28 x 38 = 1,064. h = 60: 28 x 26 = 728. h = 80: 28 x 16 = 448.
  Zero at h = 112.
- Strict access passes (frontage 40, strip 40 wide).

**T2: R, W = 8, condo**
- Strict blocked. Front setback 2.
- 9 < H_top <= 15: 34 x 45 = 1,530. 15 < H_top: h = 20: 34 x 45 = 1,530; h = 22: 34 x 44 = 1,496;
  parapet at 24.1: front 4.05.
- Default low-rise: 8 storeys, H_slab = 22.9 (not high-rise), footprint cap 1,400: 8 x 1,400 = 11,200 > 10,000, so one
  building is capped below 10,000 m2 including basements and parking. Design C shows: two blocks 34 x 19.5 with a
  6 m gap = 1,326 footprint. The front block steps back for the height plane: floor 7 (wall top 20.1) at 2.05 m,
  floor 8 (parapet 24.1) at 4.05 m from the road. Total 10,608 - 1.7 - 69.7 = about 10,537 m2.
  Built finding (2 Dec): with cl.53 applied to every building (2.6), the rear block (> 20 m from the road) fails,
  and side-by-side blocks on a 40 m frontage miss cl.53 by 0.75 m, so C is blocked on R. The capacity figure above
  stands as geometry only.

**T3: L-shape** (0,0) (40,0) (40,20) (20,20) (20,50) (0,50), S = 1,400, south road W = 12, strict, h = 30
- All edges 6 m: area = 224 + 240 + (36 - 9 pi) = **471.7 m2** (rounded inner corner). Mitred result 464 is wrong.

**T4: office on R**
- W = 12: office area over 10,000 blocked unless transit ticked. Open space min at 8,000: max(200, 360) = 360.
- W = 16, frontage 14 m (trapezoid): still blocked (cl.36 needs 16 m frontage).

**T5: parking**
- One large condo building, 9,960 m2 including parking, all units 45 m2: ceil(9,960/120) = 83.
- Retail shopping centre, 3,000 m2 gross non-parking: 0.85 x 3,000 / 20 = 127.5 -> 128. Single-occupier: 43.

**T6: properties, on random polygons:** buildable stays inside the plot; every point respects every rule; area never
grows with h within a band; passing designs satisfy every checker row; schedule totals equal G.

**T7: road line, not segment.** Plot (0,0) (20,0) (20,2) (50,2) (50,40) (0,40); road on (0,0)-(20,0) only,
W = 10, strict, h = 40: road d = max(6, 40/2 - 10) = 10. Measured to the line y = 0, nothing below y = 10 is
buildable across the full width. A round-end buffer would wrongly allow (40, 9): 21.9 m from the segment end, 7 m
from the neighbour edge (20,2)-(50,2), 9 m from the road line. ((40, 5) does not test this: the 6 m neighbour
setback already excludes it.)

**T8: fire lane and permeable (R, W = 12, strict, grass-block off).** 6 m ring all round; permeable >= 315 at
G = 14,000 must lie outside it. Rectangular tower 28 wide with the extra strip at the back: depth <= 38 - 315/40 =
30.1, footprint <= 843.5 m2 (setbacks alone allow 1,064), with the square-cornered fire lane. With grass-block on: 1,064.

**T9: frontage shape.** 15 x 60 m slab end-on to the road: road face 15 < 150/8 = 18.75, fails cl.53. Same slab
parallel to the road passes.

**T10: flag plot.** 10 m wide, 30 m long neck to a 40 x 40 rear part, W = 12, strict: blocked (no 12 m strip),
although frontage is 10 m too. With a 12 m neck: frontage and strip pass.
**T10b:** 14 m frontage, 5 m deep, then a 10 m wide neck: frontage passes, the 12 m strip fails.

**T11: curved frontage.** Road drawn as four 5 m edges in one road: frontage 20 m, passes 12 m. As four separate
roads: the UI must not allow this split silently (contiguous road edges default to the same road).

**T12: no public road.** Only neighbour edges, or the road's "public" tick off: designs blocked with the 2.9 message.

**Break tests:** concave, star, sliver, 3 m wide plot, bow-tie, huge plot, no road, two or three roads, road W = 0
or 100 (rejected outside 2-100), vertex drag spam, type switching during compute, offline tiles.

## 9. Order of work (IST)
| When | Deliver | Cut if late |
|---|---|---|
| Thu 09-12 | Rules + geometry with T1-T5, T7, T8 passing | - |
| Thu 12-15 | Map drawing, edge and road tagging, live 3D envelope | - |
| Thu 15-19 | Designs A (with variants), B, C, checker, schedule | C becomes a simple two-block version |
| Thu 19-21 | **Deploy first live version**; 3D context | Satellite heights |
| Thu 21-23 | Office, hotel, retail | One basic generator only |
| Fri 08-12 | Break tests (T9-T12 and list), fixes, performance, visual polish | Rule toggles for minor rules |
| Fri 12-17 | Write-up (candidate writes), repo, transcripts, setup answers | - |
| Fri by 19:00 | Submit; check links signed out | - |

## 10. Known gaps to state in the product and write-up
Zone not auto-detected; road widths typed; transit distance user-stated; context heights approximate; aviation and
area-specific ordinances, corner cuts, entrance-junction distance, BKK cl.52(6) for plots without a public road, and
EIA details not checked; parking in FAR is read from the text, and the 1/120 parking base is our conservative reading;
permeable-area base and grass-block fire lanes are interpretations; "shared basement = one building" is our reading;
translations of Thai law not verified by a Thai professional; draft 4th city plan not applied.
