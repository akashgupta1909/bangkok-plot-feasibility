# Bangkok plot feasibility (zone ย.9)

Draw a plot in Bangkok, tag its edges (road, neighbour, water), pick a building type, and see the rules that apply,
the allowed 3D space, and designs that fit, each with a pass/fail checklist and a floor-by-floor area schedule,
among the real buildings around it. Browser only, no backend.

Concept study under the 2013 Bangkok city plan. Not legal advice. The zone is confirmed by the user, not detected.

## Run

```
npm install
npm run dev      # http://localhost:5173
npm test         # rules, geometry, generator, checker, break tests
npm run build    # static site in dist/
```

## How it is built

| Folder | What |
|---|---|
| `src/rules/` | Pure rule functions (FAR, open space, classes, setbacks, height plane, use limits, parking). Each result carries its clause and a status: T (read in the legal text), S (secondary source), A (our assumption). |
| `src/geometry/` | Plot projection and validation; allowed space = plot minus the union of per-edge forbidden zones (roads as extended lines, true-distance buffers), via Clipper2. |
| `src/design/` | Generator (low-rise, podium + tower, separate blocks) and an independent checker that re-measures the finished geometry. |
| `src/engine/` | One `compute()` call: rules, envelopes per height band, designs. Runs in a web worker. |
| `src/ui/` | Preact panels and a MapLibre map; all 3D is MapLibre fill-extrusion. |

Rules, sources and decisions: [`docs/research.md`](docs/research.md) and [`docs/spec.md`](docs/spec.md).
Hand-worked test cases are in spec section 8 and `tests/`.

## Data

- Base map, roads and context buildings: [OpenFreeMap](https://openfreemap.org) (OpenMapTiles, © OpenStreetMap
  contributors). Building heights are approximate.
- Zoning overlay: Longdo Map WMS, Bangkok city plan 2556, display only.
- Legal texts: copies hosted by the Association of Siamese Architects (links in research.md).

## Known gaps

Zone not auto-detected; road widths are typed or guessed from the road class; transit distance is user-stated;
context heights approximate; aviation and area-specific ordinances, corner cuts, entrance-junction distance and
BKK cl.52(6) not checked; several readings are conservative interpretations (listed in spec section 10). Thai
translations not verified by a Thai professional.
