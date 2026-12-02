// Design generator (spec section 5). Searches a small grid with area arithmetic, builds the best candidates as
// geometry, and keeps those the independent checker passes. Deterministic: same input, same output.
import { area, difference, dropSlivers, intersect, offset, union, type Region, type Ring } from '../geometry/clip';
import { BuildableCache, type RoadRun, type Site, fireLane, hasAccessStrip } from '../geometry/envelope';
import {
  EXTRA_LARGE_M2, HIGH_RISE_M, classify, lowFloorHeights, largeBuildingSpaces, requiredOpenSpace, requiredPermeable,
  strictRoadWidthRequired, useLimit, type DistanceContext,
} from '../rules/rules';
import type { Assumptions, UseType } from '../rules/types';
import type { Envelope, Input } from '../engine/types';
import type { BlockedDesign, Design, DesignBuilding, DesignFloor, DesignKind, FloorUse, ScheduleRow } from './types';
import { check, spacesByType } from './checker';
import { driveway, extent, frameFor, frameRect, innerPoint, largestPiece, roadFace, type Frame } from './measure';
import type { Band } from '../geometry/envelope';

export interface GenContext {
  site: Site;
  runs: RoadRun[];
  input: Input;
  envelopes: Envelope[];
  coarse: boolean;
}

interface Level {
  storey: number;
  base: number;
  slab: number;
}

interface Chain {
  /** plates[k] = storey k+1 plate with wall top at its slab (not the roof variant). */
  plates: Region[];
  areas: number[];
}

/** A building as planned: above-ground plates incl. roof variant, levels, basements, parking split. */
interface BuildingPlan {
  name: string;
  strict: boolean;
  levels: Level[]; // above ground
  plates: Region[]; // same length as levels; last is the roof variant
  uses: FloorUse[]; // per above-ground storey
  parkingAbove: number[]; // parking area per above-ground storey
  basements: number;
  basementRegion: Region;
  podiumStoreys: number;
  drive: Region;
}

interface Candidate {
  kind: DesignKind;
  family: string; // shape family label
  variant: string;
  band: Band;
  buildings: BuildingPlan[];
  sellable: number;
  G: number;
}

/** Rooftop core cap (one stair-and-lift core), m2. */
const CORE_MAX = 150;

const LOBBY = (plate: number) => Math.min(250, Math.max(50, 0.12 * plate));

export function generateDesigns(g: GenContext): { designs: Design[]; blocked: BlockedDesign[]; noDesignReason?: string } {
  const gen = new Generator(g);
  return gen.run();
}

export class Generator {
  site: Site;
  runs: RoadRun[];
  input: Input;
  a: Assumptions;
  use: UseType;
  S: number;
  main: RoadRun;
  frame: Frame;
  coarse: boolean;
  bc: BuildableCache;
  plateCache = new Map<Region, Map<Region, Region>>();
  blocked: BlockedDesign[] = [];
  aCappedBy10k = false;
  aBestUncapped = 0;
  notes: string[] = [];

  constructor(g: GenContext) {
    this.site = g.site;
    this.runs = g.runs;
    this.input = g.input;
    this.a = g.input.assumptions;
    this.use = g.input.use;
    this.S = area([g.site.ring]);
    const pub = g.runs.filter((r) => r.road.isPublic);
    this.main = [...pub].sort((x, y) => y.road.width - x.road.width || y.frontage - x.frontage)[0];
    this.frame = frameFor(this.main);
    this.coarse = g.coarse;
    this.bc = new BuildableCache(g.site, (r) => dropSlivers(r, g.input.assumptions.minWing));
  }

  // ---------- buildable per floor, cached ----------
  B(ctx: DistanceContext, top: number, storey: number): Region {
    return this.bc.get(ctx, top, storey);
  }

  clean(r: Region): Region {
    const d = dropSlivers(r, this.a.minWing);
    return largestPiece(d);
  }

  /** Hollow out parts deeper than the daylight limit (courtyard or atrium), keeping wings maxDepth deep. */
  limitDepth(r: Region): Region {
    const D = this.a.maxPlateDepth[this.use];
    if (!D) return r;
    // wings D deep: every point within D/2 of the outer wall or the courtyard wall
    const core = offset(r, -D, 'round');
    if (area(core) < 1) return r;
    // keep the court at least as wide as a wing, so it is a real courtyard
    const court = offset(offset(core, -this.a.minWing / 2, 'round'), this.a.minWing / 2, 'miter');
    return this.clean(difference(r, area(court) > 1 ? offset(court, 0.01, 'miter') : core));
  }

  run() {
    const candidates: Candidate[] = [];
    const low = this.lowRise();
    candidates.push(...low);
    const tower = this.tower();
    candidates.push(...tower);
    let blocks: Candidate[] = [];
    if (this.aCappedBy10k) blocks = this.separateBlocks();
    else this.blocked.push({ kind: 'C', name: 'C · Separate low-rise blocks', reason: 'Not needed: the single low-rise building is not held back by the 10,000 m² limit.' });
    candidates.push(...blocks);

    // build and check, best first per family
    const byFamily = new Map<string, Candidate[]>();
    for (const c of candidates) {
      const k = `${c.kind}|${c.family}`;
      if (!byFamily.has(k)) byFamily.set(k, []);
      byFamily.get(k)!.push(c);
    }
    const passing: Design[] = [];
    const failing: Design[] = [];
    const buildFailures = new Set<DesignKind>();
    for (const [, list] of byFamily) {
      list.sort((x, y) => y.sellable - x.sellable || y.G - x.G);
      let tries = 0;
      for (const c of list) {
        if (tries++ >= (this.coarse ? 2 : 5)) break;
        const d = this.build(c);
        if (!d) {
          buildFailures.add(c.kind);
          continue;
        }
        if (d.pass) {
          passing.push(d);
          break;
        }
        if (!failing.some((f) => f.kind === d.kind)) failing.push(d);
      }
    }

    // C is only worth showing if it beats the single low-rise building
    const bestA = passing.filter((d) => d.kind === 'A').reduce((m, d) => Math.max(m, d.sellable), 0);
    const bestC = passing.filter((d) => d.kind === 'C').sort((x, y) => y.sellable - x.sellable)[0];
    if (bestC && bestC.sellable <= bestA) {
      for (let i = passing.length - 1; i >= 0; i--) if (passing[i].kind === 'C') passing.splice(i, 1);
      this.blocked.push({ kind: 'C', name: 'C · Separate low-rise blocks', reason: `Fits, but gives less than the single low-rise building here (${Math.round(bestC.sellable).toLocaleString('en')} vs ${Math.round(bestA).toLocaleString('en')} m² sellable).` });
    }

    // best of each kind, then A's other shapes
    const designs: Design[] = [];
    const bestOf = (k: DesignKind) => passing.filter((d) => d.kind === k).sort((x, y) => y.sellable - x.sellable)[0];
    for (const k of ['A', 'B', 'C'] as DesignKind[]) {
      const b = bestOf(k);
      if (b) designs.push(b);
    }
    const otherA = passing.filter((d) => d.kind === 'A' && !designs.includes(d)).sort((x, y) => y.sellable - x.sellable);
    for (const d of otherA) if (designs.length < 3) designs.push(d);
    designs.sort((x, y) => y.sellable - x.sellable);

    for (const k of ['A', 'B', 'C'] as DesignKind[]) {
      if (designs.some((d) => d.kind === k) || this.blocked.some((b) => b.kind === k)) continue;
      const f = failing.find((d) => d.kind === k);
      const name = k === 'A' ? 'A · Low-rise' : k === 'B' ? 'B · Podium + tower' : 'C · Separate low-rise blocks';
      if (f) {
        const row = f.checks.find((r) => !r.pass)!;
        this.blocked.push({ kind: k, name, reason: `Best scheme fails "${row.rule}": required ${row.required}, actual ${row.actual}.` });
      } else if (buildFailures.has(k)) {
        this.blocked.push({ kind: k, name, reason: 'The rooftop stair and lift core does not fit within the height plane on the top floor.' });
      } else if (k === 'A' || k === 'C') {
        const g0 = area(this.B(this.lowCtx(8), this.lowLevels(1)[0].slab, 1));
        this.blocked.push({ kind: k, name, reason: g0 < this.a.minPlate ? `The allowed ground plate is ${Math.round(g0)} m², below the smallest usable plate (${this.a.minPlate} m²).` : 'No scheme meets open space, permeable area, parking and frontage together on this plot.' });
      }
    }

    let noDesignReason: string | undefined;
    if (!designs.length) {
      const why = this.blocked.filter((b) => b.kind !== 'C' || this.aCappedBy10k).map((b) => `${b.name}: ${b.reason}`).join(' ');
      const fixes: string[] = [];
      if (!this.runs.some((r) => r.road.width >= 10)) fixes.push('a road of 10 m or more would allow a tower');
      fixes.push('a larger or wider plot gives more room after setbacks');
      noDesignReason = `${why} What would change it: ${fixes.join('; ')}.`;
    }
    return { designs, blocked: this.blocked, noDesignReason };
  }

  // ---------- levels ----------
  lowLevels(n: number): Level[] {
    const out: Level[] = [];
    let base = 0;
    for (let s = 1; s <= n; s++) {
      const fh = lowFloorHeights(this.a, this.use);
      const h = s === 1 ? fh.ground : fh.typical;
      out.push({ storey: s, base, slab: base + h });
      base += h;
    }
    return out;
  }

  lowHTop(n: number) {
    const lv = this.lowLevels(n);
    const roof = lv[lv.length - 1].slab;
    return roof + Math.max(this.a.parapet, this.a.coreHeight);
  }

  lowCtx(n: number): DistanceContext {
    const h = this.lowHTop(n);
    return { hTop: h <= 9 ? 9 : h <= 15 ? 15 : Math.max(h, 15.01), storeys: n, strict: false, large: true };
  }

  maxLowStoreys(): number {
    let n = 0;
    for (let s = 1; s < 30; s++) {
      const lv = this.lowLevels(s);
      if (lv[lv.length - 1].slab < HIGH_RISE_M - 1e-9) n = s;
      else break;
    }
    return n;
  }

  /** Plates for storeys 1..maxN from a ground shape, each within its floor's buildable and the one below. */
  chain(shape: Region, ctx: DistanceContext, levels: Level[], firstPlate?: (k: number) => Region | null): Chain {
    const plates: Region[] = [];
    const areas: number[] = [];
    let prev = shape;
    let prevB: Region | null = null;
    for (let k = 0; k < levels.length; k++) {
      const first = firstPlate?.(k);
      const start = first ?? prev;
      const Bk = this.B(ctx, levels[k].slab, levels[k].storey);
      // same allowed region as the floor below and same start: the plate is unchanged
      const p = !first && k > 0 && Bk === prevB ? prev : this.clean(intersect(start, Bk));
      prevB = Bk;
      const A = k > 0 && p === prev ? areas[k - 1] : area(p);
      if (A < this.a.minPlate) break;
      plates.push(p);
      areas.push(A);
      prev = p;
    }
    return { plates, areas };
  }

  roofPlate(below: Region, ctx: DistanceContext, lv: Level): Region {
    return this.clean(intersect(below, this.B(ctx, lv.slab + this.a.parapet, lv.storey)));
  }

  // ---------- shapes ----------
  shapes(g0: Region): { family: string; variant: string; region: Region }[] {
    const f = this.frame;
    const e = extent(g0, f);
    const out: { family: string; variant: string; region: Region }[] = [];
    const add = (family: string, variant: string, r: Region) => {
      const c = this.limitDepth(this.clean(r));
      if (area(c) >= this.a.minPlate) out.push({ family, variant, region: c });
    };
    const insets = this.coarse ? [0, 2] : [0, 1, 2, 3, 4.5, 6, 8];
    for (const t of insets) add('block', `block following the allowed outline${t ? `, ${t} m inset` : ''}`, t ? offset(g0, -t, 'miter') : g0);
    if (this.coarse) return out;
    const depth = e.t1 - e.t0, width = e.s1 - e.s0;
    for (const D of [12, 15, 18, 22]) {
      if (depth > D + 6) add('bar', `bar along the road, ${D} m deep`, intersect(g0, [frameRect(f, e.s0 - 1, e.s1 + 1, e.t0 - 1, e.t0 + D)]));
    }
    for (const D of [12, 15]) {
      if (depth > D + 8 && width > D + 8) {
        const front = frameRect(f, e.s0 - 1, e.s1 + 1, e.t0 - 1, e.t0 + D);
        const left = frameRect(f, e.s0 - 1, e.s0 + D, e.t0 - 1, e.t1 + 1);
        const right = frameRect(f, e.s1 - D, e.s1 + 1, e.t0 - 1, e.t1 + 1);
        const L1 = intersect(g0, union([front], [left])), L2 = intersect(g0, union([front], [right]));
        add('L', `L-shape, ${D} m wings`, area(L1) >= area(L2) ? L1 : L2);
      }
    }
    for (const D of [10, 13]) {
      const inner = offset(g0, -D, 'miter');
      const ia = area(inner);
      if (ia >= 64) {
        const court = offset(inner, 0, 'miter');
        add('courtyard', `courtyard, ${D} m deep wings, ${Math.round(ia)} m² court`, difference(g0, court));
      }
    }
    return out;
  }

  // ---------- parking fit ----------
  /**
   * Given above-ground plate areas and podium/ground parking capacity, choose the smallest number of basements
   * and the ground parking split. Returns null if no fit with <= 3 basements.
   */
  parkingFit(areasAbove: number[], footprint: number, podium: number[], large: (G: number) => boolean) {
    const a = this.a;
    const per = a.parkingGrossPerSpace;
    const ground = areasAbove[0];
    const groundCap = Math.max(0, ground - LOBBY(ground));
    const podiumArea = podium.reduce((s, x) => s + x, 0);
    const podiumSpaces = podium.reduce((s, x) => s + Math.floor(x / per), 0);
    const sumAbove = areasAbove.reduce((s, x) => s + x, 0);
    const perBasement = Math.floor(footprint / per);
    for (let b = 0; b <= 3; b++) {
      const G = sumAbove + b * footprint;
      const isLarge = large(G);
      let pg = groundCap;
      let req = 0;
      for (let it = 0; it < 4; it++) {
        const parkingAbove = pg + podiumArea;
        const useAbove = sumAbove - parkingAbove - (ground - groundCap);
        const nonParking = G - parkingAbove - b * footprint;
        const t = spacesByType(this.use, this.input.retailKind, a, Math.max(0, useAbove), Math.max(0, nonParking));
        req = isLarge ? Math.max(t.spaces, largeBuildingSpaces(G)) : t.spaces;
        const needFromGround = Math.max(0, req - podiumSpaces - b * perBasement);
        pg = Math.min(groundCap, needFromGround * per);
      }
      const provided = Math.floor(pg / per) + podiumSpaces + b * perBasement;
      if (provided >= req) {
        // a basement that holds nothing is pointless
        if (b > 0 && req - podiumSpaces - (b - 1) * perBasement <= Math.floor(groundCap / per)) continue;
        return { b, G, pg, req, provided };
      }
    }
    return null;
  }

  /** Area-only screening shared by all kinds: FAR, open space, permeable. */
  areaOk(G: number, footprint: number, blockedGround: number): boolean {
    if (G > 7 * this.S + 0.5) return false;
    const os = requiredOpenSpace(this.S, G, this.use).value;
    if (this.S - footprint < os) return false;
    const perm = requiredPermeable(this.S, G, this.use).value;
    return this.S - footprint - blockedGround >= perm;
  }

  useAllowed(G: number, useAbove: number): boolean {
    if (this.use === 'condo') return true;
    const size = this.use === 'hotel' ? Math.floor(useAbove / this.a.hotelRoomGross) : G;
    return useLimit(this.use, size, this.runs.map((r) => ({ road: r.road, frontage: r.frontage })), this.input.transit).allowed;
  }

  frontageOk(ground: Region): boolean {
    return this.runs.filter((r) => r.road.isPublic).some((r) => {
      const m = roadFace(ground, r, this.site);
      return m.face > m.perimeter / 8;
    });
  }

  sellableShare() {
    return this.a.sellableShare[this.use];
  }

  // ---------- A: low-rise ----------
  lowRise(): Candidate[] {
    const out: Candidate[] = [];
    const maxN = this.maxLowStoreys();
    // storey counts grouped by distance band
    const groups = new Map<string, number[]>();
    for (let n = 1; n <= maxN; n++) {
      const c = this.lowCtx(n);
      const k = c.hTop <= 9 ? 'a' : c.hTop <= 15 ? 'b' : 'c';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(n);
    }
    const share = this.sellableShare();
    for (const [, ns] of groups) {
      const nMax = Math.max(...ns);
      if (this.coarse && nMax < maxN) continue;
      const ctx = this.lowCtx(nMax);
      const levels = this.lowLevels(nMax);
      const g0 = this.clean(this.B(ctx, levels[0].slab, 1));
      if (area(g0) < this.a.minPlate) continue;
      for (const sh of this.shapes(g0)) {
        const ch = this.chain(sh.region, ctx, levels);
        if (!ch.plates.length) continue;
        const fpRegion = ch.plates[0];
        if (!this.frontageOk(fpRegion)) continue;
        const drive = driveway(this.site, this.main, fpRegion, this.frame);
        const driveA = area(drive);
        for (const n of ns.slice().reverse()) {
          if (n > ch.plates.length + 1) continue;
          const lv = this.lowLevels(n);
          const below = n === 1 ? sh.region : ch.plates[n - 2];
          if (!below) continue;
          const roof = this.roofPlate(below, ctx, lv[n - 1]);
          const roofA = area(roof);
          if (roofA < this.a.minPlate) continue;
          const plates = [...ch.plates.slice(0, n - 1), roof];
          const areasAbove = plates.map(area);
          const fpA = areasAbove[0];
          const fit = this.parkingFit(areasAbove, fpA, [], (G) => classify({ hSlab: lv[n - 1].slab, area: G }).large);
          if (!fit) continue;
          if (fit.G >= EXTRA_LARGE_M2) {
            this.aCappedBy10k = true;
            this.aBestUncapped = Math.max(this.aBestUncapped, fit.G);
            continue;
          }
          if (!this.areaOk(fit.G, fpA, fit.req > 0 ? driveA : 0)) continue;
          const useAbove = areasAbove.reduce((s, x) => s + x, 0) - fit.pg - (fpA - Math.max(0, fpA - LOBBY(fpA)));
          if (!this.useAllowed(fit.G, useAbove)) continue;
          const sellable = share * (areasAbove.reduce((s, x) => s + x, 0) - fit.pg);
          out.push({
            kind: 'A', family: sh.family, variant: `${sh.variant}; ${n} storeys`, band: n === 1 ? 'h9' : this.lowCtx(n).hTop <= 15 ? 'h15' : 'h23',
            G: fit.G, sellable,
            buildings: [this.lowPlan('Building', lv, plates, fit, fit.req > 0 ? drive : [])],
          });
          break; // tallest feasible n for this shape and band
        }
      }
    }
    // capped by 10,000 m²: refine the block shape by a continuous inset to get just under the limit
    if (this.aCappedBy10k && !this.coarse) out.push(...this.refineUnder10k());
    return out;
  }

  lowPlan(name: string, lv: Level[], plates: Region[], fit: { b: number; pg: number }, drive: Region): BuildingPlan {
    const uses: FloorUse[] = plates.map((_, i) => (i === 0 ? (fit.pg > 0 ? 'lobby' : this.use) : this.use));
    const parkingAbove = plates.map((_, i) => (i === 0 ? fit.pg : 0));
    return { name, strict: false, levels: lv, plates, uses, parkingAbove, basements: fit.b, basementRegion: plates[0], podiumStoreys: 0, drive };
  }

  refineUnder10k(): Candidate[] {
    const out: Candidate[] = [];
    const maxN = this.maxLowStoreys();
    for (const n of [maxN, maxN - 1].filter((x) => x >= 4)) {
      const g0 = this.clean(this.B(this.lowCtx(n), this.lowLevels(n)[0].slab, 1));
      const r = this.fitUnder10k(g0, n, 'Building');
      if (r) out.push({ kind: 'A', family: r.family, variant: r.variant, band: 'h23', G: r.G, sellable: r.sellable, buildings: [r.plan] });
    }
    return out;
  }

  /**
   * Largest low-rise building of n storeys taken from `region` that stays under 10,000 m² and passes the area
   * screens: first a uniform inset of the outline, else a compact block along the road (for large plots).
   */
  fitUnder10k(region: Region, n: number, name: string, givenDrive?: Region) {
    const ctx = this.lowCtx(n);
    const lv = this.lowLevels(n);
    const share = this.sellableShare();
    const f = this.frame;
    const e = extent(region, f);
    type R = { ok: true; plan: BuildingPlan; G: number; sellable: number } | { ok: false; tooBig: boolean };
    const evalShape = (raw: Region): R => {
      const shape = this.limitDepth(this.clean(raw));
      if (area(shape) < this.a.minPlate) return { ok: false, tooBig: false };
      const ch = this.chain(shape, ctx, lv.slice(0, n - 1));
      if (ch.plates.length < n - 1) return { ok: false, tooBig: false };
      const below = n === 1 ? shape : ch.plates[n - 2];
      const roof = this.roofPlate(below, ctx, lv[n - 1]);
      if (area(roof) < this.a.minPlate) return { ok: false, tooBig: false };
      const plates = [...ch.plates, roof];
      const areasAbove = plates.map(area);
      const fit = this.parkingFit(areasAbove, areasAbove[0], [], (G) => classify({ hSlab: lv[n - 1].slab, area: G }).large);
      if (!fit || fit.G >= EXTRA_LARGE_M2 - 1) return { ok: false, tooBig: true };
      if (!this.frontageOk(plates[0])) return { ok: false, tooBig: false };
      const drive = givenDrive ?? driveway(this.site, this.main, plates[0], f);
      if (!givenDrive && !this.areaOk(fit.G, areasAbove[0], fit.req > 0 ? area(drive) : 0)) return { ok: false, tooBig: true };
      const sellable = share * (areasAbove.reduce((s, x) => s + x, 0) - fit.pg);
      return { ok: true, plan: this.lowPlan(name, lv, plates, fit, fit.req > 0 ? drive : []), G: fit.G, sellable };
    };
    // q in [0, 1]: 0 = largest shape, 1 = smallest
    const search = (shapeAt: (q: number) => Region) => {
      const small = evalShape(shapeAt(1));
      if (!small.ok) return null;
      let best = small, lo = 0, hi = 1;
      for (let i = 0; i < 9; i++) {
        const mid = (lo + hi) / 2;
        const r = evalShape(shapeAt(mid));
        if (r.ok) (hi = mid), (best = r);
        else if (r.tooBig) lo = mid;
        else break;
      }
      return best;
    };
    const minDim = Math.min(e.s1 - e.s0, e.t1 - e.t0);
    const tMax = Math.max(0, minDim / 2 - this.a.minWing);
    const viaInset = search((q) => (q > 0 ? offset(region, -q * tMax, 'miter') : region));
    if (viaInset) return { ...viaInset, family: 'block', variant: `block following the allowed outline, inset to stay under 10,000 m²; ${n} storeys` };
    const D = Math.min(e.t1 - e.t0, 20);
    const mid = (e.s0 + e.s1) / 2, W = e.s1 - e.s0;
    const viaCompact = search((q) => {
      const len = W - q * (W - 15);
      return intersect(region, [frameRect(f, mid - len / 2, mid + len / 2, e.t0 - 1, e.t0 + D)]);
    });
    if (viaCompact) return { ...viaCompact, family: 'compact', variant: `compact block along the road, ${D.toFixed(0)} m deep, sized to stay under 10,000 m²; ${n} storeys` };
    return null;
  }

  // ---------- B: podium + tower ----------
  tower(): Candidate[] {
    const out: Candidate[] = [];
    const a = this.a;
    const name = 'B · Podium + tower';
    const pub = this.runs.filter((r) => r.road.isPublic);
    const okRuns = pub.filter((r) => r.road.continues && r.road.width >= 10 && r.frontage >= 12);
    if (!okRuns.length) {
      const widest = pub.reduce((m, r) => (r.road.width > m.road.width ? r : m), pub[0]);
      let reason: string;
      if (!widest) reason = 'Needs a public road.';
      else if (widest.road.width < 10) reason = `A tower needs a public road of at least 10 m; this one is ${widest.road.width} m.`;
      else if (!pub.some((r) => r.road.width >= 10 && r.road.continues)) reason = 'The 10 m+ road must continue to another road of the same width class (MR33 cl.2).';
      else reason = `A tower needs 12 m of frontage on the 10 m+ road; this plot has ${Math.max(...pub.filter((r) => r.road.width >= 10).map((r) => r.frontage)).toFixed(1)} m.`;
      this.blocked.push({ kind: 'B', name, reason });
      return out;
    }
    const W = Math.max(...okRuns.map((r) => r.road.width));
    const capPerBuilding = W >= 18 ? Infinity : 30000;
    const ctx: DistanceContext = { hTop: 300, storeys: 99, strict: true, large: true };
    const typ = a.towerFloor[this.use];
    const share = this.sellableShare();
    const g0 = this.clean(this.B(ctx, a.towerGroundFloor, 1));
    if (area(g0) < a.minPlate) {
      this.blocked.push({ kind: 'B', name, reason: `With 6 m setbacks all round the allowed ground plate is ${Math.round(area(g0))} m², below ${a.minPlate} m².` });
      return out;
    }
    // insets scale with the plate so large plots also get compact towers (permeable area outside the fire lane)
    const L = Math.sqrt(area(g0));
    const r05 = (x: number) => Math.round(x * 2) / 2;
    const insets = (this.coarse ? [0, 0.12] : [0, 0.05, 0.1, 0.18, 0.28]).map((f) => r05(f * L));
    const towerInsets = (this.coarse ? [0] : [0, 0.1]).map((f) => r05(f * L));
    const podiums = this.coarse ? [2] : [0, 2, 4];
    const capG = 7 * this.S;
    let reasonSeen = '';
    const minPerm = requiredPermeable(this.S, 0, this.use).value;
    for (const t of [...new Set(insets)]) {
      const pod = this.limitDepth(this.clean(t ? offset(g0, -t, 'miter') : g0));
      const podA = area(pod);
      if (podA < a.minPlate) continue;
      const lane = fireLane(pod);
      if (area(difference(lane, [this.site.ring])) > 0.05) { reasonSeen ||= 'the 6 m fire lane does not fit inside the plot'; continue; }
      const drive = driveway(this.site, this.main, pod, this.frame);
      const blockedGround = area(difference(union(lane, drive), pod));
      const laneBlock = a.grassBlockPermeable ? area(difference(drive, pod)) : blockedGround;
      if (this.S - podA - laneBlock < minPerm) { reasonSeen ||= 'too little permeable ground outside the building and its fire lane'; continue; }
      // access strip and road face: checked once per podium, only if a candidate gets that far
      let access: boolean | undefined;
      const accessOk = () => {
        if (access === undefined) {
          access = okRuns.some((r) => hasAccessStrip(this.site, r, pod).ok);
          if (!access) reasonSeen ||= 'no 12 m clear strip from the road to the building';
          else if (!this.frontageOk(pod)) { access = false; reasonSeen ||= 'ground floor does not face the road enough (BKK cl.53)'; }
        }
        return access;
      };
      for (const t2 of [...new Set(towerInsets)]) {
        const towerShape = this.limitDepth(this.clean(t2 ? offset(pod, -t2, 'miter') : pod));
        if (area(towerShape) < a.minPlate) continue;
        for (const p of podiums) {
          // levels: ground, p parking podium floors, tower floors
          const levels: Level[] = [];
          let base = 0;
          const pushLv = (h: number) => {
            levels.push({ storey: levels.length + 1, base, slab: base + h });
            base += h;
          };
          pushLv(a.towerGroundFloor);
          for (let i = 0; i < p; i++) pushLv(a.parkingFloor);
          for (let i = 0; i < 150; i++) pushLv(typ);
          const ch = this.chain(pod, ctx, levels, (k) => (k === p + 1 ? towerShape : null));
          if (ch.plates.length < p + 2) continue;
          let cum = 0, nCap = 0;
          for (let k = 0; k < ch.areas.length; k++) {
            cum += ch.areas[k];
            if (cum > Math.min(capG, capPerBuilding)) break;
            nCap = k + 1;
          }
          const tryN = (n: number) => {
            const roof = this.roofPlate(ch.plates[n - 2], ctx, levels[n - 1]);
            if (area(roof) < a.minPlate) return null;
            const plates = [...ch.plates.slice(0, n - 1), roof];
            const areasAbove = plates.map(area);
            const podium = areasAbove.slice(1, 1 + p);
            const fit = this.parkingFit(areasAbove, podA, podium, () => true);
            if (!fit) return null;
            if (fit.G > capPerBuilding || !this.areaOk(fit.G, podA, laneBlock)) return null;
            const useAbove = areasAbove.slice(1 + p).reduce((s, x) => s + x, 0);
            if (!this.useAllowed(fit.G, useAbove)) return null;
            return { n, plates, areasAbove, podium, fit };
          };
          // largest feasible n: constraints tighten with height, so bisect, then step down a little
          let lo = p + 2, hi = nCap, found: ReturnType<typeof tryN> = null;
          if (hi < lo) continue;
          const top = tryN(hi);
          if (top) found = top;
          else {
            while (hi - lo > 1) {
              const mid = Math.floor((lo + hi) / 2);
              const r = tryN(mid);
              if (r) (lo = mid), (found = r);
              else hi = mid;
            }
            if (!found) found = tryN(lo);
          }
          if (!found || !accessOk()) continue;
          {
            const { n, plates, areasAbove, podium, fit } = found;
            const parkingAbove = [fit.pg, ...podium, ...areasAbove.slice(1 + p).map(() => 0)];
            const uses: FloorUse[] = areasAbove.map((_, i) => (i === 0 ? (fit.pg > 0 ? 'lobby' : this.use) : i <= p ? 'parking' : this.use));
            const sellable = share * (areasAbove.reduce((s, x) => s + x, 0) - parkingAbove.reduce((s, x) => s + x, 0));
            const lvN = levels.slice(0, n);
            out.push({
              kind: 'B', family: 'tower', band: 'strict', G: fit.G, sellable,
              variant: `${p} podium parking floor${p === 1 ? '' : 's'}, tower ${t2 ? `${t2} m inside the podium` : 'flush with the podium'}; ${n} storeys`,
              buildings: [{ name: 'Tower', strict: true, levels: lvN, plates, uses, parkingAbove, basements: fit.b, basementRegion: pod, podiumStoreys: 1 + p, drive }],
            });
          }
        }
      }
    }
    if (!out.length) this.blocked.push({ kind: 'B', name, reason: reasonSeen ? `No tower fits: ${reasonSeen}.` : 'No tower meets the fire lane, permeable area and parking together on this plot.' });
    return out;
  }

  // ---------- C: separate low-rise blocks ----------
  separateBlocks(): Candidate[] {
    const out: Candidate[] = [];
    const maxN = this.maxLowStoreys();
    const ctx = this.lowCtx(maxN);
    const lv = this.lowLevels(maxN);
    const g0 = this.clean(this.B(ctx, lv[0].slab, 1));
    const f = this.frame;
    const e = extent(g0, f);
    const gap = 6;
    const share = this.sellableShare();
    const ks = this.coarse ? [2] : [2, 3];
    for (const orient of ['depth', 'width'] as const) {
      for (const k of ks) {
        const lo = orient === 'depth' ? e.t0 : e.s0, hi = orient === 'depth' ? e.t1 : e.s1;
        if (hi - lo < k * 10 + (k - 1) * gap) continue;
        const slice = (c0: number, c1: number): Region =>
          intersect(g0, [orient === 'depth' ? frameRect(f, e.s0 - 1, e.s1 + 1, c0, c1) : frameRect(f, c0, c1, e.t0 - 1, e.t1 + 1)]);
        // cuts at equal-area positions
        const total = area(g0);
        const cuts: number[] = [];
        for (let j = 1; j < k; j++) {
          let a0 = lo, a1 = hi;
          for (let it = 0; it < 30; it++) {
            const m = (a0 + a1) / 2;
            if (area(slice(lo - 1, m)) < (total * j) / k) a0 = m;
            else a1 = m;
          }
          cuts.push((a0 + a1) / 2);
        }
        const bounds = [lo - 1, ...cuts, hi + 1];
        let parts: Region[] = [];
        for (let j = 0; j < k; j++) {
          const c0 = j === 0 ? bounds[0] : bounds[j] + gap / 2;
          const c1 = j === k - 1 ? bounds[k] : bounds[j + 1] - gap / 2;
          parts.push(this.limitDepth(this.clean(slice(c0, c1))));
        }
        if (parts.some((p) => area(p) < this.a.minPlate)) continue;
        // drives: rear blocks (depth split) need a 6 m drive past the front ones, along one side
        const drives: Region[] = [];
        if (orient === 'depth') {
          for (let j = k - 1; j >= 1; j--) {
            const sideCol: Region = [frameRect(f, e.s0, e.s0 + 6, Math.min(...this.site.ring.map(f.N)) - 5, Math.min(...parts[j].flat().map(f.N)) + 0.01)];
            const d = difference(intersect(sideCol, [this.site.ring]), parts[j]);
            drives.push(d);
            for (let i = 0; i < j; i++) parts[i] = this.clean(difference(parts[i], sideCol));
          }
          if (parts.some((p) => area(p) < this.a.minPlate)) continue;
          drives.push(driveway(this.site, this.main, parts[0], f, 6));
        } else {
          for (const p of parts) drives.push(driveway(this.site, this.main, p, f, 6));
        }
        parts = parts.map((p) => p);
        // each block: tallest n that fits, inset to stay under 10,000 m²
        const plans: BuildingPlan[] = [];
        let G = 0, fp = 0, sell = 0;
        let ok = true;
        for (let j = 0; j < k && ok; j++) {
          let done = false;
          for (const n of [maxN, maxN - 1].filter((x) => x >= 4)) {
            const r = this.fitUnder10k(parts[j], n, `Block ${String.fromCharCode(65 + j)}`, drives[j] ?? []);
            if (!r) continue;
            plans.push(r.plan);
            G += r.G;
            fp += area(r.plan.plates[0]);
            sell += r.sellable;
            done = true;
            break;
          }
          if (!done) ok = false;
        }
        if (!ok) continue;
        const driveArea = area(difference(union(...plans.map((p) => p.drive)), union(...plans.map((p) => p.plates[0]))));
        if (!this.areaOk(G, fp, driveArea)) continue;
        // C must beat A's capped result to be worth showing
        out.push({
          kind: 'C', family: `${orient}-${k}`, band: 'h23', G, sellable: sell,
          variant: `${k} blocks ${orient === 'depth' ? 'one behind the other' : 'side by side'}, ${gap} m apart`,
          buildings: plans,
        });
      }
    }
    return out;
  }

  // ---------- build geometry and check ----------
  build(c: Candidate): Design | null {
    const a = this.a;
    const per = a.parkingGrossPerSpace;
    const buildings: DesignBuilding[] = [];
    for (const [bi, p] of c.buildings.entries()) {
      const floors: DesignFloor[] = [];
      const fpA = area(p.basementRegion);
      for (let k = p.basements; k >= 1; k--) {
        floors.push({ storey: -k, base: -k * a.parkingFloor, top: -(k - 1) * a.parkingFloor, region: p.basementRegion, use: 'parking', balcony: [], parkingArea: fpA, spaces: Math.floor(fpA / per) });
      }
      p.levels.forEach((lv, i) => {
        const region = p.plates[i];
        const use = p.uses[i];
        const living = (use === 'condo' || use === 'hotel') && i > 0 && i >= p.podiumStoreys;
        const balcony = living ? difference(region, offset(region, -1.2, 'miter')) : [];
        floors.push({ storey: lv.storey, base: lv.base, top: lv.slab, region, use, balcony, parkingArea: p.parkingAbove[i], spaces: Math.floor(p.parkingAbove[i] / per + 1e-9) });
      });
      const roofLv = p.levels[p.levels.length - 1];
      const top = p.plates[p.plates.length - 1];
      const ctx: DistanceContext = p.strict ? { hTop: 300, storeys: 99, strict: true, large: true } : this.lowCtx(p.levels.length);
      const core = this.placeCore(top, this.B(ctx, roofLv.slab + a.coreHeight, roofLv.storey));
      if (!core) return null;
      buildings.push({
        id: `b${bi}`, name: p.name, floors, roof: roofLv.slab, parapet: a.parapet, core: { region: core, height: a.coreHeight },
        podiumStoreys: p.podiumStoreys, drive: p.drive, spaces: floors.reduce((s, f) => s + f.spaces, 0), strict: p.strict,
      });
    }
    const drives = union(...buildings.map((b) => b.drive));
    const m = check({ site: this.site, runs: this.runs, use: this.use, retailKind: this.input.retailKind, transit: this.input.transit, a, buildings, drives });
    // schedule from the polygons shown
    const schedule: ScheduleRow[] = [];
    const share = this.sellableShare();
    let sellable = 0;
    for (const b of buildings)
      for (const f of [...b.floors].reverse()) {
        const gross = area(f.region);
        const s = f.storey >= 1 ? share * (gross - f.parkingArea) : 0;
        sellable += s;
        schedule.push({
          building: b.name, storey: f.storey, gross, sellable: s, spaces: f.spaces, use: f.use,
          label: f.storey < 1 ? `B${-f.storey}` : f.storey === 1 ? 'G' : String(f.storey),
        });
      }
    const totalSchedule = schedule.reduce((s, r) => s + r.gross, 0);
    if (Math.abs(totalSchedule - m.G) > 1e-6) throw new Error('schedule total differs from G');
    const name = c.kind === 'A' ? `A · Low-rise (${c.family})` : c.kind === 'B' ? 'B · Podium + tower' : 'C · Separate low-rise blocks';
    const warnings: string[] = [];
    if (this.use === 'condo') {
      if (m.units >= 80 || m.G >= 4000) warnings.push(`EIA likely needed (${m.units} units, ${Math.round(m.G).toLocaleString('en')} m²; threshold 80 units or 4,000 m²).`);
      const residents = m.units * a.personsPerUnit;
      if (m.permeable < residents) warnings.push(`Green area guideline: about ${residents} m² for ${residents} residents (1 m² each); permeable area is ${Math.round(m.permeable)} m².`);
    }
    if (this.use === 'hotel' || this.use === 'retail') warnings.push('FAR bonus (up to +20%) may be available for public buildings; not used here.');
    const tall = Math.max(...m.facts.map((f) => f.hSlab));
    const storeys = Math.max(...m.facts.map((f) => f.storeys));
    const basements = Math.max(...buildings.map((b) => b.floors.filter((f) => f.storey < 1).length));
    const spaces = buildings.reduce((s, b) => s + b.spaces, 0);
    const what = this.use === 'condo' ? `${m.units} units of ${a.condoUnitGross} m²` : this.use === 'hotel' ? `${m.rooms} rooms` : `${Math.round(sellable).toLocaleString('en')} m² lettable`;
    const summary = `${buildings.length > 1 ? `${buildings.length} buildings, ` : ''}${storeys} storeys, ${tall.toFixed(1)} m to roof${basements ? `, ${basements} basement${basements > 1 ? 's' : ''}` : ''}; ${what}; ${spaces} parking spaces.`;
    return {
      id: `${c.kind}-${c.family}`, kind: c.kind, name, variant: c.variant, band: c.band, buildings, checks: m.rows, pass: m.pass,
      schedule, G: m.G, far: m.G / this.S, sellable, footprint: m.footprintArea, openSpace: m.openSpace, permeable: m.permeable,
      fireLanes: m.fireLanes, accessStrips: m.strips, permeableRegion: m.permeableRegion, units: m.units, rooms: m.rooms, summary, warnings, drives,
      parkingRequired: m.facts.reduce((s, f) => s + f.required, 0),
    };
  }

  /** Rooftop core: square of coreShare of the top plate, inside the plate and the core's height plane. */
  placeCore(top: Region, allowed: Region): Region | null {
    const A = area(top);
    const side = Math.sqrt(Math.min(this.a.coreShare * A, CORE_MAX));
    const room = offset(intersect(top, allowed), -(side / 2) * Math.SQRT2 - 0.05, 'round');
    if (area(room) <= 0) return null;
    // as close to the plate's centre as the room allows
    const c0 = innerPoint(top);
    const c = c0 && room.some(() => true) && pointInRegionSafe(c0, room) ? c0 : innerPoint(room);
    if (!c) return null;
    const f = this.frame;
    const h = side / 2;
    const ring: Ring = [
      { x: c.x - f.u.x * h - f.n.x * h, y: c.y - f.u.y * h - f.n.y * h },
      { x: c.x + f.u.x * h - f.n.x * h, y: c.y + f.u.y * h - f.n.y * h },
      { x: c.x + f.u.x * h + f.n.x * h, y: c.y + f.u.y * h + f.n.y * h },
      { x: c.x - f.u.x * h + f.n.x * h, y: c.y - f.u.y * h + f.n.y * h },
    ];
    return [ring];
  }
}

function pointInRegionSafe(p: { x: number; y: number }, r: Region): boolean {
  let n = 0;
  for (const ring of r) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    if (inside) n++;
  }
  return n % 2 === 1;
}

export { strictRoadWidthRequired };
