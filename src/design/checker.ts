// Checker (spec 5): re-measures a finished design's geometry. Never uses generator values.
import { area, difference, intersect, union, type Region } from '../geometry/clip';
import {
  type RoadRun, type Site, extendedRoadLine, fireLane, hasAccessStrip,
} from '../geometry/envelope';
import {
  FAR_MAX, MIN_FLOOR_HEIGHT, allRoundDistance, buildingSpacing, classify, condoSpaces, frontSetback,
  hotelSpaces, largeBuildingSpaces, neighbourDistance, officeSpaces, requiredOpenSpace, requiredPermeable,
  retailSpaces, strictRoadWidthRequired, useLimit, waterDistance, type DistanceContext,
} from '../rules/rules';
import type { Assumptions, RetailKind, UseType } from '../rules/types';
import type { CheckRow, DesignBuilding } from './types';
import { regionToPolyline, regionToRegion, roadFace } from './measure';

export interface CheckInput {
  site: Site;
  runs: RoadRun[];
  use: UseType;
  retailKind: RetailKind;
  transit: boolean;
  a: Assumptions;
  buildings: DesignBuilding[];
  drives: Region;
}

export interface Measured {
  rows: CheckRow[];
  pass: boolean;
  G: number;
  footprint: Region;
  footprintArea: number;
  openSpace: number;
  permeable: number;
  permeableRegion: Region;
  fireLanes: Region;
  strips: Region;
  facts: { name: string; hSlab: number; hTop: number; storeys: number; area: number; strict: boolean; ctx: DistanceContext; required: number; provided: number; exclParking: number }[];
  units: number;
  rooms: number;
}

const f1 = (n: number) => n.toLocaleString('en', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const f2 = (n: number) => n.toLocaleString('en', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const f0 = (n: number) => Math.round(n).toLocaleString('en');
const TOL = 0.01; // metres

export function useAreas(b: DesignBuilding) {
  let gross = 0, parking = 0, aboveNonParking = 0, useAbove = 0;
  for (const f of b.floors) {
    const A = area(f.region);
    gross += A;
    parking += f.parkingArea;
    if (f.storey >= 1) {
      aboveNonParking += A - f.parkingArea;
      if (f.use !== 'lobby' && f.use !== 'parking') useAbove += A - f.parkingArea;
    }
  }
  return { gross, parking, aboveNonParking, useAbove, nonParking: gross - parking };
}

/** Parking required by building type (cl.84), before the large-building rule. */
export function spacesByType(use: UseType, kind: RetailKind, a: Assumptions, useAbove: number, nonParking: number) {
  switch (use) {
    case 'condo': {
      const units = Math.floor(useAbove / a.condoUnitGross);
      return { spaces: condoSpaces(Array(units).fill(a.condoUnitGross)), units, rooms: 0 };
    }
    case 'hotel': {
      const rooms = Math.floor(useAbove / a.hotelRoomGross);
      return { spaces: hotelSpaces(rooms), units: 0, rooms };
    }
    case 'office':
      return { spaces: officeSpaces(nonParking, a.useAreaShare), units: 0, rooms: 0 };
    case 'retail':
      return { spaces: retailSpaces(nonParking, a.useAreaShare, kind), units: 0, rooms: 0 };
  }
}

export function check(inp: CheckInput): Measured {
  const { site, runs, a } = inp;
  const S = area([site.ring]);
  const rows: CheckRow[] = [];
  const strips: Region = [];
  const row = (r: CheckRow) => rows.push(r);
  const plot: Region = [site.ring];
  const n = site.ring.length;

  // ---- per-building facts ----
  const facts = inp.buildings.map((b) => {
    const above = b.floors.filter((f) => f.storey >= 1);
    const storeys = above.length;
    const hSlab = b.roof;
    const coreTop = area(b.core.region) > 0 ? b.roof + b.core.height : 0;
    const hTop = Math.max(b.roof + b.parapet, coreTop);
    const ua = useAreas(b);
    const cls = classify({ hSlab, area: ua.gross });
    const strict = cls.strict || b.strict;
    const ctx: DistanceContext = { hTop, storeys, strict, large: cls.large };
    const t = spacesByType(inp.use, inp.retailKind, a, ua.useAbove, ua.nonParking);
    const required = cls.large ? Math.max(t.spaces, largeBuildingSpaces(ua.gross)) : t.spaces;
    const exclParking = cls.large ? Math.max(t.spaces, largeBuildingSpaces(ua.gross - ua.parking)) : t.spaces;
    const provided = b.floors.reduce((s, f) => s + f.spaces, 0);
    return { b, name: b.name, hSlab, hTop, storeys, area: ua.gross, strict, cls, ctx, required, provided, exclParking, byType: t, ua };
  });

  const G = facts.reduce((s, f) => s + f.area, 0);
  const footprint = union(...inp.buildings.flatMap((b) => b.floors.filter((f) => f.storey >= 1).map((f) => f.region)));
  const footprintArea = area(intersect(footprint, plot));
  const basements = union(...inp.buildings.flatMap((b) => b.floors.filter((f) => f.storey < 1).map((f) => f.region)));
  const lanes = union(...facts.filter((f) => f.strict).map((f) => fireLane(groundOf(f.b))));
  const permeableRegion = difference(plot, union(footprint, basements, inp.drives, a.grassBlockPermeable ? [] : lanes));
  const permeable = area(permeableRegion);
  const openSpace = S - footprintArea;

  // ---- area rows ----
  row({ id: 'far', rule: 'Floor area ratio', required: `≤ ${f2(FAR_MAX)} (G ≤ ${f0(FAR_MAX * S)} m²)`, actual: `${f2(G / S)} (G = ${f0(G)} m²)`, pass: G <= FAR_MAX * S + 0.5, source: 'Plan cl.16', status: 'T' });
  const os = requiredOpenSpace(S, G, inp.use);
  row({ id: 'os', rule: 'Open space', required: `≥ ${f0(os.value)} m²`, actual: `${f0(openSpace)} m²`, pass: openSpace >= os.value - 0.5, source: os.source, status: 'T' });
  const pr = requiredPermeable(S, G, inp.use);
  row({ id: 'perm', rule: 'Permeable planting', required: `≥ ${f0(pr.value)} m²`, actual: `${f0(permeable)} m²${a.grassBlockPermeable ? '' : facts.some((f) => f.strict) ? ' (fire lane excluded)' : ''}`, pass: permeable >= pr.value - 0.5, source: pr.source, status: 'A' });

  // ---- per building distance rows ----
  for (const f of facts) {
    const b = f.b;
    const tag = inp.buildings.length > 1 ? b.name : undefined;
    const above = b.floors.filter((x) => x.storey >= 1);
    const below = b.floors.filter((x) => x.storey < 1);
    // road setbacks (front, all-round, strict) and height plane
    for (const run of runs) {
      const line = extendedRoadLine(run.line);
      const W = run.road.width;
      const parts = [frontSetback(W, f.ctx).value, allRoundDistance(f.hTop).value, f.strict ? 6 : 0];
      const req = Math.max(...parts);
      let actual = Infinity;
      for (const fl of above) actual = Math.min(actual, regionToPolyline(fl.region, line));
      if (f.strict) for (const fl of below) actual = Math.min(actual, regionToPolyline(fl.region, line));
      row({ id: `road-${b.id}-${run.road.id}`, rule: `Road setback (${f1(W)} m road)`, building: tag, required: `≥ ${f2(req)} m`, actual: `${f2(actual)} m`, pass: actual >= req - TOL, source: f.strict ? 'MR55 cl.41, BKK cl.50, MR33 cl.4' : 'MR55 cl.41, BKK cl.50, cl.55', status: 'T' });
      // height plane: each floor at its wall top (roof floor at parapet top), and the core
      let worst = { margin: Infinity, h: 0, d: 0, req: 0 };
      const checkAt = (reg: Region, h: number) => {
        const d = regionToPolyline(reg, line);
        const r = Math.max(0, h / 2 - W);
        if (d - r < worst.margin) worst = { margin: d - r, h, d, req: r };
      };
      above.forEach((fl, i) => checkAt(fl.region, i === above.length - 1 ? b.roof + b.parapet : fl.top));
      if (area(b.core.region) > 0) checkAt(b.core.region, b.roof + b.core.height);
      row({ id: `plane-${b.id}-${run.road.id}`, rule: `Height plane (${f1(W)} m road)`, building: tag, required: `at ${f1(worst.h)} m: ≥ ${f2(worst.req)} m from road`, actual: `${f2(worst.d)} m`, pass: worst.margin >= -TOL, source: 'MR55 cl.44', status: 'T' });
    }
    // boundary setbacks (neighbour and water edges)
    let worstB = { margin: Infinity, req: 0, d: 0, edge: -1 };
    for (let i = 0; i < n; i++) {
      const t = site.tags[i];
      if (t.kind === 'road' && runs.some((r) => r.edges.includes(i))) continue;
      const seg = [site.ring[i], site.ring[(i + 1) % n]];
      const floors = f.strict ? b.floors : above;
      for (const fl of floors) {
        const storey = Math.max(1, fl.storey);
        const req = (t.kind === 'water' && t.water ? waterDistance(t.water, f.ctx, storey) : neighbourDistance(f.ctx, storey)).d;
        const d = regionToPolyline(fl.region, seg);
        if (d - req < worstB.margin) worstB = { margin: d - req, req, d, edge: i };
      }
    }
    if (worstB.edge >= 0)
      row({ id: `bound-${b.id}`, rule: 'Boundary setbacks', building: tag, required: `≥ ${f2(worstB.req)} m (tightest edge)`, actual: `${f2(worstB.d)} m`, pass: worstB.margin >= -TOL, source: f.strict ? 'MR33 cl.4' : 'MR55 cl.50, BKK cl.54-55', status: 'T' });

    // building class
    const clsText = `${f1(f.hSlab)} m to roof slab, ${f0(f.area)} m²: ${f.cls.high ? 'high-rise' : f.cls.extraLarge ? 'extra-large' : f.cls.large ? 'large' : 'ordinary'}`;
    row({ id: `class-${b.id}`, rule: 'Building class', building: tag, required: b.strict ? 'strict rules applied' : 'below 23 m and 10,000 m² (not strict)', actual: clsText, pass: b.strict || !f.cls.strict, source: 'MR33 cl.1, BKK 1(101)', status: 'T' });

    // strict access
    if (f.strict) {
      const need = strictRoadWidthRequired(f.area).value;
      const ok = runs.filter((r) => r.road.isPublic && r.road.continues && r.road.width >= need);
      row({ id: `sroad-${b.id}`, rule: 'Strict: public road width', building: tag, required: `≥ ${need} m, public, continuing`, actual: runs.length ? runs.map((r) => `${f1(r.road.width)} m${r.road.isPublic ? '' : ' (private)'}${r.road.continues ? '' : ' (dead end)'}`).join(', ') : 'none', pass: ok.length > 0, source: 'MR33 cl.2', status: 'T' });
      const best = ok.reduce((m, r) => Math.max(m, r.frontage), 0);
      row({ id: `sfront-${b.id}`, rule: 'Strict: frontage on that road', building: tag, required: '≥ 12 m', actual: `${f1(best)} m`, pass: best >= 12 - TOL, source: 'MR33 cl.2', status: 'T' });
      const ground = groundOf(b);
      let strip = false;
      for (const r of ok) {
        const st = hasAccessStrip(site, r, ground);
        if (st.ok) {
          strip = true;
          if (st.at) strips.push(st.at);
          break;
        }
      }
      row({ id: `sstrip-${b.id}`, rule: 'Strict: 12 m clear strip to the building', building: tag, required: '12 m wide, inside the plot', actual: strip ? 'found' : 'none', pass: strip, source: 'MR33 cl.2 para 3', status: 'T' });
      const lane = fireLane(ground);
      const outside = area(difference(lane, plot));
      const others = union(...inp.buildings.filter((o) => o !== b).flatMap((o) => o.floors.filter((x) => x.storey >= 1).map((x) => x.region)));
      const blocked = area(intersect(lane, others));
      row({ id: `lane-${b.id}`, rule: 'Strict: 6 m fire lane all round', building: tag, required: 'inside the plot, uncovered', actual: outside > 0.05 ? `${f1(outside)} m² outside the plot` : blocked > 0.05 ? `${f1(blocked)} m² covered` : 'clear', pass: outside <= 0.05 && blocked <= 0.05, source: 'MR33 cl.3', status: 'T' });
    }

    // frontage shape (cl.53)
    const pub = runs.filter((r) => r.road.isPublic);
    if (pub.length) {
      const ground = groundOf(b);
      let best: { face: number; perimeter: number } | null = null;
      for (const r of pub) {
        const m = roadFace(ground, r, site);
        if (!best || m.face / m.perimeter > best.face / best.perimeter) best = m;
      }
      best = best!;
      row({ id: `face-${b.id}`, rule: 'Road face of the ground floor', building: tag, required: `> 1/8 of perimeter (${f1(best.perimeter / 8)} m)`, actual: `${f1(best.face)} m`, pass: best.face > best.perimeter / 8, source: 'BKK cl.53', status: 'T' });
    }

    // parking
    row({ id: `park-${b.id}`, rule: 'Parking spaces', building: tag, required: `≥ ${f.required}${f.cls.large ? ` (1 per 120 m², parking floors counted; ${f.exclParking} if not counted)` : ''}`, actual: `${f.provided}`, pass: f.provided >= f.required, source: f.cls.large ? 'BKK cl.83-85 (our reading)' : 'BKK cl.84', status: f.cls.large ? 'A' : 'T' });
    if (f.provided >= 15) {
      const okRoad = runs.some((r) => r.road.isPublic && r.road.width >= 6 && r.road.continues);
      row({ id: `proad-${b.id}`, rule: 'Road for 15+ spaces', building: tag, required: '≥ 6 m public road, continuing', actual: runs.map((r) => `${f1(r.road.width)} m`).join(', ') || 'none', pass: okRoad, source: 'BKK cl.90', status: 'T' });
    }

    // floor heights
    let minH = Infinity;
    for (const fl of above) if (fl.use !== 'parking') minH = Math.min(minH, fl.top - fl.base);
    const minReq = MIN_FLOOR_HEIGHT[inp.use];
    if (Number.isFinite(minH))
      row({ id: `fh-${b.id}`, rule: 'Floor-to-floor height', building: tag, required: `≥ ${f1(minReq)} m`, actual: `${f2(minH)} m`, pass: minH >= minReq - 1e-6, source: 'MR55 cl.22', status: 'T' });
  }

  // ---- spacing between buildings ----
  for (let i = 0; i < facts.length; i++)
    for (let j = i + 1; j < facts.length; j++) {
      const A = facts[i], B = facts[j];
      const req = buildingSpacing(A.ctx, B.ctx).value;
      let d = Infinity;
      for (const fa of A.b.floors) for (const fb of B.b.floors) {
        if (fa.storey < 1 || fb.storey < 1) continue;
        if (fa.top <= fb.base || fb.top <= fa.base) continue;
        d = Math.min(d, regionToRegion(fa.region, fb.region));
      }
      const ba = union(...A.b.floors.filter((x) => x.storey < 1).map((x) => x.region));
      const bb = union(...B.b.floors.filter((x) => x.storey < 1).map((x) => x.region));
      const sharedBasement = ba.length && bb.length && area(intersect(ba, bb)) > 0.01;
      row({ id: `space-${i}-${j}`, rule: 'Spacing between buildings', building: `${A.name} / ${B.name}`, required: `≥ ${f1(req)} m, no shared basement`, actual: `${f2(d)} m${sharedBasement ? ', basements joined' : ''}`, pass: d >= req - TOL && !sharedBasement, source: 'MR55 cl.48', status: 'A' });
    }

  // ---- use limit ----
  const totalUseAbove = facts.reduce((s, f) => s + f.ua.useAbove, 0);
  const rooms = facts.reduce((s, f) => s + f.byType.rooms, 0);
  const units = facts.reduce((s, f) => s + f.byType.units, 0);
  if (inp.use !== 'condo') {
    const size = inp.use === 'hotel' ? rooms : G;
    const ul = useLimit(inp.use, size, runs.map((r) => ({ road: r.road, frontage: r.frontage })), inp.transit);
    row({ id: 'use', rule: 'Use limit in ย.9', required: ul.applies ? `${ul.requiredWidth} m road with ${ul.requiredFrontage ?? 0} m frontage, or a station within 500 m` : 'none at this size', actual: inp.use === 'hotel' ? `${rooms} rooms` : `${f0(size)} m² incl. parking`, pass: ul.allowed, source: ul.source, status: 'T' });
  }
  void totalUseAbove;

  return {
    rows, pass: rows.every((r) => r.pass), G, footprint, footprintArea, openSpace, permeable, permeableRegion,
    fireLanes: lanes,
    strips: intersect(union(strips), plot),
    facts: facts.map((f) => ({ name: f.name, hSlab: f.hSlab, hTop: f.hTop, storeys: f.storeys, area: f.area, strict: f.strict, ctx: f.ctx, required: f.required, provided: f.provided, exclParking: f.exclParking })),
    units, rooms,
  };
}

/** Ground-level footprint of a building: union of all above-ground floors (everything over 1.2 m). */
export function groundOf(b: DesignBuilding): Region {
  return union(...b.floors.filter((f) => f.storey >= 1).map((f) => f.region));
}
