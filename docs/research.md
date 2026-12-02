# Research: Bangkok plot feasibility (2 Dec 2026)

Status tags: **[T]** read in the legal text this session (Thai, my translation, not checked by a Thai speaker or lawyer).
**[S]** secondary source only. **[A]** our assumption or interpretation. **[?]** open.

Sources read: [City plan 2556/2013](https://download.asa.or.th/03media/04law/cpa/mr56-bma.pdf) (Plan),
[Ministerial Reg. 55](https://download.asa.or.th/03media/04law/cba/mr/mr43-55r59.pdf) (MR55),
[Ministerial Reg. 33](https://download.asa.or.th/03media/04law/cba/mr/mr35-33-upd69.pdf) (MR33),
[Bangkok building ordinance 2544/2001](https://download.asa.or.th/03media/04law/cba/bb/bb44-03.pdf) (BKK).
These are copies hosted by the Association of Siamese Architects, not the Royal Gazette site; later amendments may be missing.

## 1. Zone: Y.9 (ย.9), high-density residential

Why: condos are the main product there, it is served by rail transit, and use limits depend on road width and
distance to transit, so inputs visibly change the result. [A] Covers much of inner Sukhumvit [S, check on map].

Plan in force: 2013 plan [S]. A 4th revision was on 90-day public notice 10 Aug - 9 Nov 2026, expected 2027 [S].
The tool must say which plan it applies.

## 2. Rules

### Zoning (Plan cl. 16) [T]
| Rule | Value |
|---|---|
| FAR (all floors of all buildings / land) | <= 7.0 |
| OSR (uncovered open space / total floor area) | >= 4.5%, and never below building-law minimum |
| Water-permeable planted area | >= 50% of open space. [A] 50% of the OSR-required area |
| Split plots | FAR/OSR apply to the original parcel in total |

Use limits in Y.9, "road" = public road right-of-way (ROW); "transit" = within 500 m of a rail station,
measured from the platform edge (cl. 37):
| Use | Condition |
|---|---|
| Residential / condo | none found in cl. 16 |
| Hotel > 80 rooms | ROW >= 12 m or transit |
| Office > 10,000 m2 | ROW >= 16 m or transit |
| Retail <= 5,000 m2 | none |
| Retail 5,000-10,000 m2 | ROW >= 12 m or transit |
| Retail > 10,000 m2 | ROW >= 16 m or transit |

FAR bonus (cl. 51-57) [T]: total <= +20%. Residential: affordable units (+<=20%). Any building: rainwater storage
1 m3 per 50 m2 land = +5%, pro rata to 20%; green-building certificate +5/10/15/20%.
Public-space and public-parking bonuses are limited to "public buildings". [?] when a condo/office counts.

### Building classes
- High-rise: >= 23 m (MR33 cl.1) [T]
- Extra-large: >= 10,000 m2 in one building (MR33) [T]
- Large: > 2,000 m2, or >= 15 m high and > 1,000 m2 (BKK cl.1(101)) [T]

### Open space
- Residential >= **30% of land** (BKK cl.52(1); MR33 cl.6 for high-rise/extra-large) [T]
- Non-residential >= 10% of land [T]
- MR55 cl.33 says 30% of the largest floor; the Bangkok rule is stricter, so use it. [T/A]

### Access for high-rise OR extra-large (MR33 cl.2) [T]
| Total floor area | Needs |
|---|---|
| <= 30,000 m2 | >= 12 m of plot on a public road with ROW >= 10 m (continuing to another such road) |
| > 30,000 m2 | same, ROW >= 18 m |

The 12 m width must continue to the building for fire access. Also: 6 m wide clear fire road around the building (cl.3),
6 m from every neighbour boundary and public road, above and below ground (cl.4), FAR <= 10 (cl.5).

### Setbacks
Road frontage, for buildings over 2 storeys or 8 m, and large buildings (MR55 cl.41, BKK cl.50) [T]:
| ROW | Setback |
|---|---|
| < 10 m | 6 m from road centreline |
| 10-20 m | ROW/10 from road boundary |
| > 20 m | 2 m from road boundary |

Neighbour boundaries, other buildings (BKK cl.54-55) [T]: walls with openings/balconies 2 m (up to 9 m high),
3 m (above 9 m). All round: 1 m (<= 15 m high), 2 m (> 15 m).
High-rise / extra-large: 6 m (replaces the smaller ones).
Water bodies (MR55 cl.42) [T]: 3 m (< 10 m wide), 6 m (>= 10 m), 12 m (lake/sea).

### Height (MR55 cl.44, BKK cl.49) [T]
At any point, height <= 2 x horizontal distance to the **opposite** side of the nearest public road.
So at d metres inside the road boundary: h <= 2 (ROW + d).
Exceptions: plot within 100 m of an 80 m+ road with >= 12 m access (BKK cl.49); corner and two-road plots
may use the wider road, within 60 m limits (MR55 cl.45-46).
No zone height cap found in cl.16. [?] aviation limits and area-specific height ordinances not checked.

### Floors, parking, environment
- Residential floor-to-floor >= 2.6 m (MR55 cl.22) [T]. Design assumption 3.2 m; ground floor 4.5 m. [A]
- Condo parking: 1 per unit of >= 60 m2 (BKK cl.83-84) [T]. Large building: also 1 per 120 m2, take the
  larger result [T]. Office 1/60 m2, retail 1/20 or 1/60 m2 by type, hotel by room count [T].
- Parking bay 2.4 x 5 m, two-way aisle 6 m, ramp <= 15% [T].
- [?] Whether parking floors count toward FAR. Plan wording is "all floors", so count them [A]. This changes
  sellable area a lot. Also check whether newer parking regulations or transit reductions apply.
- EIA required for condos with >= 80 units or >= 4,000 m2 [S]. Green area 1 m2 per resident [S, weak]. Warn, don't fail.

## 3. What this means for the design engine
- Required open space = max(30% land, 4.5% x floor area). At FAR 7 the OSR needs 31.5%, so OSR binds above FAR 6.67.
- Two cliffs: 23 m and 10,000 m2. Crossing either needs ROW >= 10 m and 6 m setbacks. On a narrow soi the best
  scheme is below both. Showing this is the tool's most useful output.
- Floor area must satisfy FAR, envelope, open space and parking together, so parking is part of the massing.

## 4. Allowed space: method [A]
1. Project the plot to local metres. Tag each edge: road (with ROW), neighbour or water. Support several roads.
2. For each floor height h, each edge gets a required distance d(h). Road edge: max(front setback, h/2 - ROW,
   6 if high-rise). Neighbour edge: table above.
3. Buildable polygon(h) = plot minus the union of each edge buffered by its d(h). Works for concave plots.
   A single uniform inward offset would be wrong.
4. Stack floor polygons into the envelope. Low-rise and high-rise regimes give two envelopes.
5. Designs are generated inside the envelope; a separate checker re-measures each one and produces pass/fail.
6. Candidates: low-rise block (< 23 m, < 10,000 m2), podium + tower, slab or courtyard. Only show ones that fit.

## 5. Site data (tested from this machine)
- OSM sample, 300 m around 13.730, 100.578: 281 buildings, 14 with floor counts, 1 with height;
  81 roads, none with width, 5 with lanes. So **ROW must be a user input**; any prefill is labelled a guess.
- [OpenFreeMap](https://openfreemap.org) vector tiles: reachable, CORS open, no key. Use for map and context.
- Overpass: only one public mirror answered. Don't depend on it live.
- Heights: Overture has an optional, often empty field; Google Open Buildings 2.5D covers Thailand (CC BY 4.0/ODbL),
  satellite estimate that underreads towers [S]. Label estimated heights.
- Official zoning polygons: city portal and GIS hosts reset the connection from here, and the portal link
  also failed for the candidate. [T-tested]
- Alternative: Longdo WMS `https://ms.longdo.com/mapproxy/service`, layer `bangkok_city_plan_2556`. GetMap works
  with open CORS; image only (not queryable). Shows zone labels such as ย.9-19.
  [Terms](https://map.longdo.com/terms) restrict commercial use and copying of imagery, and the
  [API terms](https://map.longdo.com/api/terms/) require a key; neither mentions WMS. So: display as an overlay
  with attribution, don't store or extract pixels, say it is unconfirmed, user confirms the zone. [A]
- Seen on that layer: Sukhumvit Road frontage near 13.72-13.74 is largely ย.10, not ย.9. ย.9 blocks sit beside
  it, e.g. ย.9-19 around 13.738, 100.584 (demo candidate; check it).

## 6. Proposed stack [A]
TypeScript, Vite, MapLibre + a polygon drawing library, Three.js, a Clipper-type polygon library,
geometry in a web worker, static hosting, no backend. Unit tests for every rule with hand-worked plots.

## 7. Open items, by risk
1. Zoning map source and where the demo plot goes.
2. Parking in FAR; parking rule amendments.
3. Amendments after the copies read (MR55 setbacks, BKK ordinance).
4. Height measurement point and road-boundary reading for angled or curved frontage.
5. Aviation and area-specific ordinances; corner cuts (BKK cl.51); vehicle entrance 20 m from junctions (cl.89).
6. EIA and green area from the official guideline.

## 8. Brief cross-check (2 Dec, before the spec)
Tested: OpenFreeMap z14 tile at 13.738, 100.584: 4,918 building footprints, 4,852 (98.7%) at 5 m
(looks like a default); max 183 m. Roads carry class, no width.
Gaps: (A) context heights, (B) zone not derived from location, (C) FAR/OSR/parking don't reshape the envelope,
(D) no area accounting, (E) two fitting designs may not exist; appearance unplanned, (F) road model thin,
(G) unverified rules. Decisions pending with the candidate.

## 9. Decisions and follow-up checks (2 Dec)
Candidate accepted the recommendations for gaps A-F (satellite heights time-boxed to 2 h; manual zone
confirmation; per-rule toggles; floor-by-floor area schedule; explain blocking rule when nothing fits;
multiple road edges, no corner-lot height relaxation). Priority: geometry and area totals, live updates,
site appearance, extra types.

- Amendments: [MR55 consolidated to No. 68 (2020)](https://download.asa.or.th/03media/04law/fubr/a1_bcmr55-63.pdf) [T].
  No. 68 adds definitions ("building line", "solid wall"), excludes certain rooftop structures from height
  (cl.44 para 3), and adds cl.51-53 (other structures, old shophouses). Road setbacks (cl.41), water (cl.42) and
  the 2x height rule (cl.44) read the same. cl.50: openings 2 m (<= 9 m), 3 m (9-23 m); blank wall >= 0.5 m, or on
  the boundary if <= 15 m with neighbour consent. Designs keep the openings distances. [A]
- Parking in FAR: no authoritative answer found. Only bonus public parking is expressly exempt (Plan cl.54) [T],
  which suggests other parking counts. Keep: counts. [A]
- BKK parking rates: no newer amendment found [S]; absence is not proof.
- Aviation: safety zones exist around Don Mueang and Suvarnabhumi [S]; whether the demo block is inside one is
  unchecked. List as a known gap.

## 10. Legal review (2 Dec, second session; re-read in the Thai PDFs in private/sources/)
Candidate accepted all recommendations; spec.md updated. Changes to the tags above:
- Floor area includes balconies, basements and parking; excludes the open roof deck [T: MR33 cl.1 as amended by
  MR50; BKK 1(62)]. With Plan cl.54 para 2 exempting only bonus parking, "parking counts in FAR" is now [T, inference].
- Hotel open space 30% [T]: BKK 1(112) "residential building" covers temporary stays; cl.52(2) sends a public building
  that is also lived in to 30%.
- Neighbour distance under MR55 cl.50 depends on the **whole building's** height (2 m if <= 9 m, 3 m if 9-23 m);
  BKK cl.54 adds 3 m from the 3rd storey up. Earlier per-floor reading was wrong. [T]
- Height classes: 23 m and 15 m measured ground to roof slab [T: MR33 cl.1, BKK 1(101), 1(110)]. Height plane measured
  to the highest part; only separate rooftop structures are excluded [T: MR55 cl.44 paras 2-3]. Section 9's
  "excludes certain rooftop structures" means signs or masts, not parapets or cores.
- Height plane and road setback are measured to the road **line** ("ตั้งฉากกับแนวเขตด้านตรงข้าม") [T].
- Missed rules, now in spec: BKK cl.53 (road face > 1/8 perimeter, within 20 m); Plan cl.36 (use exceptions need
  frontage >= 12/16 m and linked roads); MR33 cl.2 para 3 (12 m wide clear strip to the building); MR33 cl.3 fire lane
  vs permeable area; BKK cl.52(6) for plots off a public road (not modelled); BKK cl.90 (wider road beyond).
- Retail parking: shopping centre ("อาคารสรรพสินค้า", BKK 1(108)) is 1 per 20 m2 (cl.84(5)), not 1/60 [T].
  Rate base excludes toilets, lifts (cl.83 last para) [T].
- MR55 cl.32/1-32/2: link bridges between buildings are excluded from area and are not cover [T]. Shared basement
  = one building [A].
- Public buildings (bonus eligibility) include hotels and shopping centres [T: BKK 1(109)].
- Floor-to-floor minimums: residential and hotel rooms 2.6, office 3.0, retail sales 3.5 m [T: MR55 cl.22].
- Still open: whether the 1/120 large-building parking base includes parking floors (about 40% swing); whether
  grass-block fire lanes count as permeable; which open space the 50% permeable rule refers to.
- Decided 2 Dec (no Thai architect available): take the conservative reading on all three. 1/120 base includes
  parking floors (show the other number); grass-block lanes not permeable (switch, default off); permeable >= 50% of
  max(kS, 0.045G). State them as interpretations in the product and write-up.
