// One full computation: plot -> rules, envelopes, designs. Pure; runs in the worker and in tests.
import { area, dropSlivers, type Region } from '../geometry/clip';
import {
  BANDS, BuildableCache, type Band, type PreviewRule, type Site, buildable, roadRuns,
} from '../geometry/envelope';
import { centroidLngLat, isPlotError, makeProjection, normalisePlot } from '../geometry/plot';
import {
  allRoundDistance, frontSetback, maxFloorArea, requiredOpenSpace, requiredPermeable,
  lowFloorHeights, strictRoadWidthRequired, validRoadWidth, type DistanceContext,
} from '../rules/rules';
import type { Assumptions, EdgeTag, UseType } from '../rules/types';
import { generateDesigns } from '../design/generate';
import type { Envelope, EdgeInfo, Floor, Input, Result, RuleRow } from './types';

export interface Level {
  storey: number;
  base: number;
  top: number; // top of walls; for the roof storey: roof + parapet
  slab: number; // slab level above this storey (roof slab for the top storey)
}

/** Low-rise storeys: ground + typical floors. */
export function lowRiseLevels(a: Assumptions, storeys: number, use: UseType = 'condo'): Level[] {
  const out: Level[] = [];
  let base = 0;
  const fh = lowFloorHeights(a, use);
  for (let s = 1; s <= storeys; s++) {
    const h = s === 1 ? fh.ground : fh.typical;
    const slab = base + h;
    out.push({ storey: s, base, slab, top: s === storeys ? slab + a.parapet : slab });
    base = slab;
  }
  return out;
}

export function towerLevels(a: Assumptions, storeys: number, typical: number, ground = a.towerGroundFloor): Level[] {
  const out: Level[] = [];
  let base = 0;
  for (let s = 1; s <= storeys; s++) {
    const h = s === 1 ? ground : typical;
    const slab = base + h;
    out.push({ storey: s, base, slab, top: s === storeys ? slab + a.parapet : slab });
    base = slab;
  }
  return out;
}

/** Largest storey count whose top (roof + parapet) stays within maxTop, and slab < maxSlab. */
function storeysWithin(a: Assumptions, maxTop: number, maxSlab: number, use: UseType): number {
  let n = 0;
  for (let s = 1; s < 60; s++) {
    const lv = lowRiseLevels(a, s, use);
    const last = lv[lv.length - 1];
    if (last.top <= maxTop + 1e-9 && last.slab < maxSlab - 1e-9) n = s;
    else break;
  }
  return n;
}

const BAND_LIMITS: Record<Exclude<Band, 'strict'>, { top: number; slab: number }> = {
  h9: { top: 9, slab: 23 },
  h15: { top: 15, slab: 23 },
  h23: { top: 1000, slab: 23 },
};

export function envelopeFor(site: Site, band: Band, a: Assumptions, coarse: boolean, typicalTower: number, use: UseType = 'condo', off?: Set<PreviewRule>): Envelope {
  const def = BANDS.find((b) => b.id === band)!;
  const ctx: DistanceContext = def.ctx;
  const floors: Floor[] = [];
  const minW = a.minWing;
  let levels: Level[];
  if (band === 'strict') {
    // grow until the plate vanishes or 200 storeys
    levels = towerLevels(a, 200, typicalTower);
  } else {
    const lim = BAND_LIMITS[band];
    levels = lowRiseLevels(a, storeysWithin(a, lim.top, lim.slab, use), use);
  }
  // In the strict band only the height plane changes with h, so each floor is computed at its own top; when
  // coarse, compute every third floor and reuse it below (still conservative: area never grows with h).
  const bc = new BuildableCache(site, (r) => dropSlivers(r, minW));
  let cached: Region | null = null;
  for (let i = 0; i < levels.length; i++) {
    const lv = levels[i];
    const last = band === 'strict' ? { ...lv, top: lv.slab + a.parapet } : lv;
    let region: Region;
    if (coarse && band === 'strict' && cached && i % 3 !== 0) region = cached;
    else {
      // in the coarse case use the top of the third floor up, so reuse stays on the safe side
      const probeTop = coarse && band === 'strict' ? levels[Math.min(i + 2, levels.length - 1)].slab + a.parapet : last.top;
      region = bc.get(ctx, probeTop, lv.storey, off);
      cached = region;
    }
    const ar = area(region);
    if (band === 'strict' && ar < a.minPlate) break;
    floors.push({ storey: lv.storey, base: lv.base, top: band === 'strict' ? lv.slab : lv.top, region, area: ar });
  }
  const ground = dropSlivers(buildable(site, ctx, levels[0]?.top ?? 3, 1, off), minW);
  const maxHeight = floors.length ? floors[floors.length - 1].top : 0;
  const volume = floors.reduce((s, f) => s + f.area * (f.top - f.base), 0);
  return { band, label: def.label, floors, groundBuildable: ground, maxHeight, volume };
}

const fmt = (n: number, d = 0) => n.toLocaleString('en', { maximumFractionDigits: d, minimumFractionDigits: d });

export function compute(input: Input, coarse = false): Result {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (input.plot.length < 3)
    return { ok: false, code: 'too_few_points', message: 'Draw the plot: at least 3 corners.' };
  const origin = centroidLngLat(input.plot);
  const proj = makeProjection(origin);
  const local = input.plot.map(proj.toLocal);
  const norm = normalisePlot(local, input.plot);
  if (isPlotError(norm)) return { ok: false, origin, code: norm.code, message: norm.message };

  // tags for normalised edges
  const tags: EdgeTag[] = norm.sourceIndex.map((i) => input.edges[i] ?? { kind: 'neighbour' });
  for (const r of input.roads)
    if (tags.some((t) => t.kind === 'road' && t.roadId === r.id) && !validRoadWidth(r.width))
      return { ok: false, origin, code: 'road_width', message: `Road width must be 2-100 m (got ${r.width}).` };
  const usedRoads = input.roads.filter((r) => tags.some((t) => t.kind === 'road' && t.roadId === r.id));
  const site: Site = { ring: norm.ring, tags, roads: usedRoads };
  const { runs, errors } = roadRuns(site);
  if (errors.length) return { ok: false, origin, code: errors[0].code, message: errors[0].message };

  const a = input.assumptions;
  const S = norm.area;
  const n = norm.ring.length;
  const edges: EdgeInfo[] = norm.ring.map((p, i) => {
    const q = norm.ring[(i + 1) % n];
    return { index: i, sourceEdge: norm.sourceIndex[i], kind: tags[i].kind, roadId: tags[i].roadId, length: Math.hypot(q.x - p.x, q.y - p.y), a: p, b: q };
  });

  // ---- rules list ----
  const Gmax = maxFloorArea(S).value;
  const rules: RuleRow[] = [];
  const add = (id: string, label: string, value: string, r: { source: string; status: 'T' | 'S' | 'A'; note?: string }) =>
    rules.push({ id, label, value, source: r.source, status: r.status, note: r.note });
  add('far', 'Max floor area (FAR 7)', `${fmt(Gmax)} m²`, maxFloorArea(S));
  const os = requiredOpenSpace(S, Gmax, input.use);
  add('os', 'Open space at max floor area', `${fmt(os.value)} m² (${fmt((os.value / S) * 100, 1)}% of plot)`, os);
  add('perm', 'Permeable planting at max floor area', `${fmt(requiredPermeable(S, Gmax, input.use).value)} m²`, requiredPermeable(S, Gmax, input.use));
  add('classes', 'Building classes', 'High-rise: slab ≥ 23 m. Extra-large: ≥ 10,000 m². Either = strict regime', { source: 'MR33 cl.1', status: 'T' });
  const nonStrict: DistanceContext = { hTop: 20, storeys: 5, strict: false, large: true };
  for (const run of runs) {
    const W = run.road.width;
    const fs = frontSetback(W, nonStrict);
    add(`front-${run.road.id}`, `Front setback, ${fmt(W, 1)} m road${run.road.widthIsGuess ? ' (width is a guess)' : ''}`, `${fmt(fs.value, 2)} m from the road edge${fs.note ? ` (${fs.note})` : ''}`, fs);
    add(`plane-${run.road.id}`, `Height plane, ${fmt(W, 1)} m road`, `height ≤ 2 × (${fmt(W, 1)} + distance from road); e.g. ${fmt(2 * W + 2 * fs.value, 1)} m at the setback line`, { source: 'MR55 cl.44', status: 'T', note: 'measured to the road line, highest point incl. parapet and core' });
    const wReq = strictRoadWidthRequired(Gmax).value;
    const strictOk = run.road.isPublic && run.road.continues && W >= 10 && run.frontage >= 12;
    add(`strict-${run.road.id}`, `Tower access on this road`, strictOk
      ? `possible: ${fmt(W, 1)} m ≥ 10 m, frontage ${fmt(run.frontage, 1)} m ≥ 12 m${W < 18 ? '; total floor area per building ≤ 30,000 m²' : ''}`
      : `not possible: ${!run.road.isPublic ? 'road not public' : !run.road.continues ? 'road does not continue to another road of its class' : W < 10 ? `needs ≥ ${wReq} m road, this one is ${fmt(W, 1)} m` : `needs 12 m frontage, this one is ${fmt(run.frontage, 1)} m`}`,
      { source: 'MR33 cl.2', status: 'T' });
  }
  add('neigh', 'Neighbour boundaries (walls with openings)', '2 m (building ≤ 9 m), 3 m (> 9 m, and storey 3+), 6 m strict', { source: 'MR55 cl.50, BKK cl.54, MR33 cl.4', status: 'T' });
  add('allround', 'All-round minimum', `${allRoundDistance(15).value} m (≤ 15 m high), ${allRoundDistance(16).value} m (> 15 m)`, allRoundDistance(15));
  add('fire', 'Strict buildings: fire lane', '6 m uncovered lane all round, inside the plot; not permeable', { source: 'MR33 cl.3', status: 'T', note: a.grassBlockPermeable ? 'grass-block counts as permeable (assumption on)' : undefined });
  add('osr', 'Open space formula', `max(${input.use === 'condo' || input.use === 'hotel' ? '30' : '10'}% of plot, 4.5% of floor area)`, requiredOpenSpace(S, 0, input.use));

  const warnings: string[] = [];
  if (!input.zoneConfirmed) warnings.push('Zone not confirmed: tick "this plot is in ย.9" after checking the overlay. Results are unverified.');
  for (const r of usedRoads) if (r.widthIsGuess) warnings.push(`Road width ${r.width} m is a guess from the map road class. Measure it.`);
  const notChecked = [
    'Aviation height limits and area-specific ordinances',
    'Wide-road (80 m) height exception and corner cuts (BKK cl.49, cl.51)',
    'Vehicle entrance 20 m from a junction (BKK cl.89)',
    'EIA details (warning only)',
    'Front open space for plots without a public road (BKK cl.52(6))',
    'Draft 4th Bangkok city plan (not in force)',
  ];

  let blocked: string | undefined;
  if (!runs.some((r) => r.road.isPublic))
    blocked = 'No public road frontage. Access and front open space rules (BKK cl.52(6)) are not modelled.';

  const typical = a.towerFloor[input.use];
  const envelopes = (['h9', 'h15', 'h23', 'strict'] as Band[]).map((b) => envelopeFor(site, b, a, coarse, typical, input.use));

  let previewEnvelope: Envelope | undefined;
  if (input.preview && input.preview.off.length)
    previewEnvelope = envelopeFor(site, input.preview.band, a, coarse, typical, input.use, new Set(input.preview.off));

  const gen = blocked
    ? { designs: [], blocked: [], noDesignReason: blocked }
    : generateDesigns({ site, runs, input, envelopes, coarse });

  return {
    ok: true,
    origin,
    ring: norm.ring,
    plotArea: S,
    edges,
    rules,
    warnings,
    notChecked,
    envelopes,
    previewEnvelope,
    blocked,
    designs: gen.designs,
    blockedDesigns: gen.blocked,
    noDesignReason: gen.noDesignReason,
    ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
  };
}
