// Allowed space (spec section 4): Buildable = plot - union of forbidden zones, one per edge.
import { type Pt, type Region, type Ring, bufferPolyline, difference, union, intersect, area, offset } from './clip';
import type { EdgeTag, Road } from '../rules/types';
import {
  type DistanceContext,
  type Distance,
  neighbourDistance,
  roadDistance,
  waterDistance,
} from '../rules/rules';

export interface Site {
  /** Counter-clockwise plot ring in local metres. Edge i runs from ring[i] to ring[i+1]. */
  ring: Ring;
  tags: EdgeTag[];
  roads: Road[];
}

export const ROAD_EXTENSION = 200;

export interface RoadRun {
  road: Road;
  /** Edge indices in ring order. */
  edges: number[];
  /** Vertices of the frontage polyline, start to end. */
  line: Pt[];
  frontage: number;
}

export type SiteError = { code: 'road_not_contiguous'; roadId: string; message: string } | { code: 'unknown_road'; roadId: string; message: string };

const len = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);

/** Group road edges into runs. A road must be one contiguous run of edges. */
export function roadRuns(site: Site): { runs: RoadRun[]; errors: SiteError[] } {
  const n = site.ring.length;
  const errors: SiteError[] = [];
  const runs: RoadRun[] = [];
  for (const road of site.roads) {
    const on = site.tags.map((t) => t.kind === 'road' && t.roadId === road.id);
    const count = on.filter(Boolean).length;
    if (count === 0) continue;
    // find the start: an edge on the road whose previous edge is not
    let start = -1;
    for (let i = 0; i < n; i++) if (on[i] && !on[(i - 1 + n) % n]) { start = i; break; }
    if (start === -1) start = 0; // every edge is this road
    const edges: number[] = [];
    for (let k = 0; k < n && on[(start + k) % n]; k++) edges.push((start + k) % n);
    if (edges.length !== count) {
      errors.push({ code: 'road_not_contiguous', roadId: road.id, message: `Road edges must be next to each other. Split them into separate roads.` });
      continue;
    }
    const line = [site.ring[edges[0]], ...edges.map((e) => site.ring[(e + 1) % n])];
    const frontage = edges.reduce((s, e) => s + len(site.ring[e], site.ring[(e + 1) % n]), 0);
    runs.push({ road, edges, line, frontage });
  }
  for (const t of site.tags)
    if (t.kind === 'road' && !site.roads.some((r) => r.id === t.roadId))
      errors.push({ code: 'unknown_road', roadId: t.roadId ?? '', message: 'An edge is tagged as road but has no road.' });
  return { runs, errors };
}

/** The road line: frontage polyline with both end edges extended along their direction. */
export function extendedRoadLine(line: Pt[], ext = ROAD_EXTENSION): Pt[] {
  const a = line[0], b = line[1];
  const y = line[line.length - 2], z = line[line.length - 1];
  const la = len(a, b) || 1, lz = len(y, z) || 1;
  const a0 = { x: a.x - ((b.x - a.x) / la) * ext, y: a.y - ((b.y - a.y) / la) * ext };
  const z1 = { x: z.x + ((z.x - y.x) / lz) * ext, y: z.y + ((z.y - y.y) / lz) * ext };
  return [a0, ...line, z1];
}

export interface ForbiddenPart {
  kind: 'road' | 'neighbour' | 'water';
  edges: number[];
  distance: Distance;
  zone: Region;
}

/**
 * Forbidden zones at height h (top of the floor's walls) for a building with context c, on storey `storey`.
 * `only` limits to certain rules for the "without this rule" previews.
 */
export type PreviewRule = 'road' | 'boundary' | 'plane' | 'strict';

/** Drop the parts of a distance that belong to rules switched off (for "without this rule" previews). */
function without(d: Distance, off: Set<PreviewRule> | undefined, kind: 'road' | 'edge'): Distance {
  if (!off || off.size === 0) return d;
  const keep = d.parts.filter((p) => {
    if (off.has('strict') && p.name === 'strict 6 m') return false;
    if (off.has('plane') && p.name === 'height plane') return false;
    if (kind === 'road' && off.has('road') && (p.name === 'front setback' || p.name === 'all-round')) return false;
    if (kind === 'edge' && off.has('boundary') && p.name !== 'strict 6 m') return false;
    return true;
  });
  if (!keep.length) return { d: 0, parts: [], governing: 'none' };
  let best = keep[0];
  for (const p of keep) if (p.r.value > best.r.value) best = p;
  return { d: best.r.value, parts: keep, governing: best.name };
}

export function forbiddenZones(site: Site, c: DistanceContext, h: number, storey: number, off?: Set<PreviewRule>): ForbiddenPart[] {
  const n = site.ring.length;
  const out: ForbiddenPart[] = [];
  const { runs } = roadRuns(site);
  for (const run of runs) {
    const distance = without(roadDistance(run.road.width, c, h), off, 'road');
    out.push({ kind: 'road', edges: run.edges, distance, zone: bufferPolyline(extendedRoadLine(run.line), distance.d) });
  }
  // Non-road edges, grouped into runs of consecutive edges with the same distance: one polyline buffer with round
  // joins equals the union of the edges' round-ended buffers, at a fraction of the cost.
  const onRoad = new Set(runs.flatMap((r) => r.edges));
  const items: { i: number; kind: 'water' | 'neighbour'; distance: Distance }[] = [];
  for (let i = 0; i < n; i++) {
    if (onRoad.has(i)) continue;
    const t = site.tags[i];
    // An edge tagged road whose road is invalid is treated as a neighbour (conservative).
    const distance = without(t.kind === 'water' && t.water ? waterDistance(t.water, c, storey) : neighbourDistance(c, storey), off, 'edge');
    items.push({ i, kind: t.kind === 'water' ? 'water' : 'neighbour', distance });
  }
  // start grouping after a break so a run that wraps past edge 0 stays together
  const breakAt = items.findIndex((it, k) => {
    const prev = items[(k - 1 + items.length) % items.length];
    return prev.i !== (it.i - 1 + n) % n || prev.distance.d !== it.distance.d || prev.kind !== it.kind;
  });
  const ordered = breakAt > 0 ? [...items.slice(breakAt), ...items.slice(0, breakAt)] : items;
  let group: typeof items = [];
  const flush = () => {
    if (!group.length) return;
    const pts = [site.ring[group[0].i], ...group.map((g) => site.ring[(g.i + 1) % n])];
    const d = group[0].distance;
    out.push({ kind: group[0].kind, edges: group.map((g) => g.i), distance: d, zone: bufferPolyline(pts, d.d) });
    group = [];
  };
  for (const it of ordered) {
    const last = group[group.length - 1];
    if (last && (last.i + 1) % n === it.i && last.distance.d === it.distance.d && last.kind === it.kind && group.length < n) group.push(it);
    else {
      flush();
      group.push(it);
    }
  }
  flush();
  return out;
}

/**
 * Cache of buildable regions keyed by the set of edge distances that produce them. Below the height where the
 * road height plane binds, every floor has the same distances, so the region (and the plate) is reused.
 */
export class BuildableCache {
  private map = new Map<string, Region>();
  private runs: RoadRun[];
  constructor(private site: Site, private post: (r: Region) => Region = (r) => r) {
    this.runs = roadRuns(site).runs;
  }
  key(c: DistanceContext, h: number, storey: number, off?: Set<PreviewRule>): string {
    const n = this.site.ring.length;
    const ds: number[] = [];
    for (const run of this.runs) ds.push(without(roadDistance(run.road.width, c, h), off, 'road').d);
    for (let i = 0; i < n; i++) {
      const t = this.site.tags[i];
      if (t.kind === 'road' && this.runs.some((r) => r.edges.includes(i))) continue;
      ds.push(without(t.kind === 'water' && t.water ? waterDistance(t.water, c, storey) : neighbourDistance(c, storey), off, 'edge').d);
    }
    // round up to 1 mm: conservative
    return ds.map((d) => Math.ceil(d * 1000 - 1e-6)).join(',');
  }
  get(c: DistanceContext, h: number, storey: number, off?: Set<PreviewRule>): Region {
    const k = this.key(c, h, storey, off);
    let r = this.map.get(k);
    if (!r) {
      r = this.post(buildable(this.site, c, h, storey, off));
      this.map.set(k, r);
    }
    return r;
  }
}

export function buildable(site: Site, c: DistanceContext, h: number, storey: number, off?: Set<PreviewRule>): Region {
  const zones = forbiddenZones(site, c, h, storey, off);
  return difference([site.ring], union(...zones.map((z) => z.zone)));
}

// ---------- Envelope bands (spec 4) ----------

export type Band = 'h9' | 'h15' | 'h23' | 'strict';

export const BANDS: { id: Band; label: string; ctx: DistanceContext }[] = [
  { id: 'h9', label: 'Up to 9 m', ctx: { hTop: 9, storeys: 3, strict: false, large: false } },
  { id: 'h15', label: '9-15 m', ctx: { hTop: 15, storeys: 5, strict: false, large: true } },
  { id: 'h23', label: '15 m to under 23 m (slab)', ctx: { hTop: 27.7, storeys: 8, strict: false, large: true } },
  { id: 'strict', label: 'High-rise or 10,000 m²+', ctx: { hTop: 300, storeys: 99, strict: true, large: true } },
];

export function bandContext(b: Band): DistanceContext {
  return BANDS.find((x) => x.id === b)!.ctx;
}

// ---------- Frontage, strict access strip ----------

export function frontageOf(site: Site, roadId: string): number {
  return roadRuns(site).runs.find((r) => r.road.id === roadId)?.frontage ?? 0;
}

/** Unit vector and inward normal for direction u (plot counter-clockwise: inward is left of travel). */
const leftNormal = (u: Pt): Pt => ({ x: -u.y, y: u.x });

/**
 * MR33 cl.2 para 3: some 12 m window on the road frontage, swept perpendicular to the frontage until it meets
 * the building, stays inside the plot. Directions tried: each frontage edge and the frontage chord.
 * `building` = footprint at ground (everything above 1.2 m) of the strict building.
 */
export function hasAccessStrip(site: Site, run: RoadRun, building: Region, width = 12): { ok: boolean; at?: Ring } {
  if (run.frontage + 1e-6 < width) return { ok: false };
  const dirs: Pt[] = [];
  const pushDir = (a: Pt, b: Pt) => {
    const l = len(a, b);
    if (l > 1e-6) dirs.push({ x: (b.x - a.x) / l, y: (b.y - a.y) / l });
  };
  for (let i = 0; i + 1 < run.line.length; i++) pushDir(run.line[i], run.line[i + 1]);
  pushDir(run.line[0], run.line[run.line.length - 1]);

  const plot: Region = [site.ring];
  const allPts = site.ring;
  const tol = 0.01 * width; // m2 per metre of strip: rounding slack
  for (const u of dirs) {
    const nrm = leftNormal(u);
    const U = (p: Pt) => p.x * u.x + p.y * u.y;
    const N = (p: Pt) => p.x * nrm.x + p.y * nrm.y;
    const fromUN = (s: number, t: number): Pt => ({ x: u.x * s + nrm.x * t, y: u.y * s + nrm.y * t });
    const lineU = run.line.map(U);
    const uMin = Math.min(...lineU), uMax = Math.max(...lineU);
    if (uMax - uMin + 1e-6 < width) continue;
    const nMin = Math.min(...allPts.map(N)) - 1;
    const nMax = Math.max(...allPts.map(N)) + 1;
    // road side: area beyond the frontage, swept against the strip direction
    const roadSide: Region = [];
    for (let i = 0; i + 1 < run.line.length; i++) {
      const a = run.line[i], b = run.line[i + 1];
      const far = nMin - 10 - N(a), farB = nMin - 10 - N(b);
      const ring = [a, b, { x: b.x + nrm.x * farB, y: b.y + nrm.y * farB }, { x: a.x + nrm.x * far, y: a.y + nrm.y * far }];
      roadSide.push(ringAreaSign(ring) < 0 ? ring.reverse() : ring);
    }
    // candidate window starts
    const cands = new Set<number>();
    for (const p of allPts) {
      cands.add(U(p));
      cands.add(U(p) - width);
    }
    for (let s = uMin; s <= uMax - width + 1e-9; s += 0.5) cands.add(s);
    cands.add(uMax - width);
    const bPts = building.flat();
    if (bPts.length === 0) continue;
    for (const s0 of [...cands].sort((a, b) => a - b)) {
      const s = Math.min(Math.max(s0, uMin), uMax - width);
      // window must sit on the frontage: the frontage covers [s, s+width] in u (contiguous polyline does)
      const column: Region = [[fromUN(s, nMin), fromUN(s + width, nMin), fromUN(s + width, nMax), fromUN(s, nMax)]];
      const hit = intersect(column, building);
      const tB = hit.length > 0 ? Math.min(...hit.flat().map(N)) : Math.min(...bPts.map(N));
      if (tB <= nMin) continue;
      const swept: Region = [[fromUN(s, nMin), fromUN(s + width, nMin), fromUN(s + width, tB), fromUN(s, tB)]];
      const outside = difference(difference(swept, plot), union(roadSide));
      if (area(outside) <= tol) return { ok: true, at: swept[0] };
    }
  }
  return { ok: false };
}

function ringAreaSign(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a;
}

// ---------- Fire lane and permeable area ----------

/** 6 m uncovered fire lane round the building, square corners (MR33 cl.3; corners per spec assumption). */
export function fireLane(footprint: Region, width = 6): Region {
  return difference(offset(footprint, width, 'miter', 2), footprint);
}

/** True if the fire lane lies inside the plot. */
export function fireLaneInside(site: Site, footprint: Region, width = 6): boolean {
  return area(difference(offset(footprint, width, 'miter', 2), [site.ring])) < 0.05;
}

/**
 * Natural ground available for permeable planting: plot minus footprints, basements, drives and ramps,
 * and fire lanes unless grass-block counts.
 */
export function permeableAvailable(
  site: Site,
  footprints: Region,
  opts: { fireLanes?: Region; basements?: Region; drives?: Region; grassBlock?: boolean },
): Region {
  const blocked = union(
    footprints,
    opts.basements ?? [],
    opts.drives ?? [],
    opts.grassBlock ? [] : opts.fireLanes ?? [],
  );
  return difference([site.ring], blocked);
}
