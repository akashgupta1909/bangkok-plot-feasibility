// Rules engine (spec section 2). Pure functions: numbers in, numbers + source + status out.
import {
  type BuildingFacts,
  type Road,
  type RetailKind,
  type Ruled,
  type UseType,
  type WaterInfo,
  ruled,
} from './types';

// ---------- 2.1 Area limits ----------

export const FAR_MAX = 7;

export function maxFloorArea(S: number): Ruled<number> {
  return ruled(FAR_MAX * S, 'Plan cl.16 (FAR 7)', 'T');
}

/** Residential share of land: 30% for any residential use, hotel included (BKK 1(112), cl.52(2)). */
export function landOpenShare(type: UseType): Ruled<number> {
  return type === 'condo' || type === 'hotel'
    ? ruled(0.3, type === 'hotel' ? 'BKK cl.52(2), 1(112)' : 'BKK cl.52(1)', 'T')
    : ruled(0.1, 'BKK cl.52', 'T');
}

/** Required open space = max(k S, 0.045 G). */
export function requiredOpenSpace(S: number, G: number, type: UseType): Ruled<number> {
  const k = landOpenShare(type).value;
  const byLand = k * S, byOSR = 0.045 * G;
  return byOSR > byLand
    ? ruled(byOSR, 'Plan cl.16 (OSR 4.5%)', 'T')
    : ruled(byLand, landOpenShare(type).source, 'T');
}

/** Permeable planting >= 50% of required open space (stricter reading of Plan cl.16(2)). */
export function requiredPermeable(S: number, G: number, type: UseType): Ruled<number> {
  return ruled(0.5 * requiredOpenSpace(S, G, type).value, 'Plan cl.16(2)', 'A',
    '50% of max(kS, 0.045G): our stricter reading');
}

// ---------- 2.2 Classes ----------

export interface BuildingClass {
  high: boolean; // H_slab >= 23
  extraLarge: boolean; // area >= 10,000
  strict: boolean;
  large: boolean; // > 2,000 or (H_slab >= 15 and > 1,000)
}

export const HIGH_RISE_M = 23;
export const EXTRA_LARGE_M2 = 10000;

export function classify(f: Pick<BuildingFacts, 'hSlab' | 'area'>): BuildingClass {
  const high = f.hSlab >= HIGH_RISE_M;
  const extraLarge = f.area >= EXTRA_LARGE_M2;
  return {
    high,
    extraLarge,
    strict: high || extraLarge,
    large: f.area > 2000 || (f.hSlab >= 15 && f.area > 1000),
  };
}

// ---------- 2.3 Strict access ----------

export function strictRoadWidthRequired(buildingArea: number): Ruled<number> {
  return buildingArea > 30000 ? ruled(18, 'MR33 cl.2', 'T') : ruled(10, 'MR33 cl.2', 'T');
}

export const STRICT_FRONTAGE = 12;
export const STRICT_STRIP = 12;
export const STRICT_SETBACK = 6;
export const FIRE_LANE = 6;

// ---------- 2.4 Required distance from each edge ----------

/** What the distance rules need to know about the building (or the envelope band). */
export interface DistanceContext {
  hTop: number;
  storeys: number;
  strict: boolean;
  large: boolean;
}

export function isSmallBuilding(c: DistanceContext): boolean {
  return c.storeys <= 2 && c.hTop <= 8 && !c.large;
}

/** Front setback from the road boundary (MR55 cl.41, BKK cl.50). */
export function frontSetback(W: number, c: DistanceContext): Ruled<number> {
  if (isSmallBuilding(c)) {
    return W < 6
      ? ruled(3 - W / 2, 'MR55 cl.41', 'T', '3 m from centreline')
      : ruled(0, 'MR55 cl.41', 'T');
  }
  if (W < 10) return ruled(6 - W / 2, 'MR55 cl.41, BKK cl.50', 'T', '6 m from centreline');
  if (W <= 20) return ruled(W / 10, 'MR55 cl.41, BKK cl.50', 'T', 'W/10');
  return ruled(2, 'MR55 cl.41, BKK cl.50', 'T');
}

/** Height plane: a point at height h must be at least h/2 - W from the road boundary (MR55 cl.44). */
export function heightPlaneDistance(h: number, W: number): Ruled<number> {
  return ruled(Math.max(0, h / 2 - W), 'MR55 cl.44', 'T', 'h <= 2 (W + d)');
}

export function allRoundDistance(hTop: number): Ruled<number> {
  return ruled(hTop <= 15 ? 1 : 2, 'BKK cl.55', 'T');
}

export interface Distance {
  d: number;
  parts: { name: string; r: Ruled<number> }[];
  governing: string;
}

function maxOf(parts: { name: string; r: Ruled<number> }[]): Distance {
  let best = parts[0];
  for (const p of parts) if (p.r.value > best.r.value) best = p;
  return { d: best.r.value, parts, governing: best.name };
}

export function roadDistance(W: number, c: DistanceContext, h: number): Distance {
  const parts = [
    { name: 'front setback', r: frontSetback(W, c) },
    { name: 'all-round', r: allRoundDistance(c.hTop) },
    { name: 'height plane', r: heightPlaneDistance(h, W) },
  ];
  if (c.strict) parts.push({ name: 'strict 6 m', r: ruled(STRICT_SETBACK, 'MR33 cl.4', 'T') });
  return maxOf(parts);
}

/** Neighbour boundary, walls with openings (MR55 cl.50 by whole-building height; BKK cl.54 storey 3+). */
export function neighbourDistance(c: DistanceContext, storey: number): Distance {
  const parts = [
    { name: 'openings', r: ruled(c.hTop <= 9 ? 2 : 3, 'MR55 cl.50', 'T', 'by whole-building height') },
    { name: 'all-round', r: allRoundDistance(c.hTop) },
  ];
  if (storey >= 3) parts.push({ name: 'storey 3+', r: ruled(3, 'BKK cl.54', 'T') });
  if (c.strict) parts.push({ name: 'strict 6 m', r: ruled(STRICT_SETBACK, 'MR33 cl.4', 'T') });
  return maxOf(parts);
}

export function waterDistance(w: WaterInfo, c: DistanceContext, storey: number): Distance {
  const base = w.lakeOrSea ? 12 : w.width >= 10 ? 6 : 3;
  const n = neighbourDistance(c, storey);
  return maxOf([{ name: 'water', r: ruled(base, 'MR55 cl.42', 'A', 'never below the neighbour value') }, ...n.parts]);
}

// ---------- 2.5 Between buildings ----------

export function buildingSpacing(a: DistanceContext, b: DistanceContext): Ruled<number> {
  if (a.strict || b.strict) return ruled(6, 'MR55 cl.48, MR33 cl.3', 'A', 'and the fire lane clear');
  const lowA = a.hTop <= 9, lowB = b.hTop <= 9;
  if (lowA && lowB) return ruled(4, 'MR55 cl.48', 'T');
  if (lowA || lowB) return ruled(5, 'MR55 cl.48', 'T');
  return ruled(6, 'MR55 cl.48', 'T');
}

// ---------- 2.7 Use limits (Plan cl.16 with cl.36) ----------

export interface RoadFrontage {
  road: Road;
  /** Plot frontage on this road, metres. */
  frontage: number;
}

export interface UseLimitResult {
  applies: boolean;
  allowed: boolean;
  requiredWidth?: number;
  requiredFrontage?: number;
  /** Plain-language reason, shown when blocked. */
  message: string;
  source: string;
  status: 'T' | 'A';
}

/** Which threshold applies to this use and size. `size` = rooms for hotel, operating area m2 otherwise. */
export function useLimit(
  type: UseType,
  size: number,
  roads: RoadFrontage[],
  transit: boolean,
): UseLimitResult {
  let need: { W: number; frontage: number; label: string } | null = null;
  if (type === 'hotel' && size > 80) need = { W: 12, frontage: 12, label: 'Hotel over 80 rooms' };
  if (type === 'office' && size > 10000) need = { W: 16, frontage: 16, label: 'Office over 10,000 m²' };
  if (type === 'retail' && size > 10000) need = { W: 16, frontage: 16, label: 'Retail over 10,000 m²' };
  else if (type === 'retail' && size > 5000) need = { W: 12, frontage: 12, label: 'Retail 5,000-10,000 m²' };
  const source = 'Plan cl.16, cl.36';
  if (!need) return { applies: false, allowed: true, message: 'No use limit at this size.', source, status: 'T' };
  if (transit)
    return { applies: true, allowed: true, requiredWidth: need.W, message: `${need.label}: allowed, within 500 m of a station (user-stated).`, source: 'Plan cl.16, cl.37', status: 'T' };
  const ok = roads.find((r) => r.road.isPublic && r.road.width >= need!.W && r.road.continues && r.frontage >= need!.frontage);
  if (ok)
    return { applies: true, allowed: true, requiredWidth: need.W, requiredFrontage: need.frontage, message: `${need.label}: allowed on the ${ok.road.width} m road.`, source, status: 'T' };
  const wide = roads.filter((r) => r.road.isPublic && r.road.width >= need!.W);
  let why: string;
  if (wide.length === 0) {
    const best = Math.max(0, ...roads.filter((r) => r.road.isPublic).map((r) => r.road.width));
    why = `needs a public road of ${need.W} m or a station within 500 m; widest public road here is ${best} m`;
  } else if (!wide.some((r) => r.road.continues)) {
    why = `the ${need.W} m road must link to roads of the required widths (cl.36)`;
  } else {
    const f = Math.max(...wide.map((r) => r.frontage));
    why = `needs ${need.frontage} m of frontage on the ${need.W} m road (cl.36); this plot has ${f.toFixed(1)} m`;
  }
  return { applies: true, allowed: false, requiredWidth: need.W, requiredFrontage: need.frontage, message: `${need.label}: ${why}.`, source, status: 'T' };
}

// ---------- 2.8 Parking ----------

export interface ParkingDemand {
  /** Spaces by building type rate (cl.84). */
  byType: number;
  /** Large-building minimum, area incl. parking floors (our conservative reading). */
  byArea: number;
  /** Same, with parking floors not counted. */
  byAreaExclParking: number;
  required: number;
  note: string;
}

export function condoSpaces(unitAreas: number[]): number {
  return unitAreas.filter((a) => a >= 60).length;
}

export function hotelSpaces(rooms: number): number {
  if (rooms <= 0) return 0;
  const r = rooms <= 30 ? 10 : 10 + (Math.min(rooms, 100) - 30) / 5 + Math.max(0, rooms - 100) / 10;
  return Math.ceil(r - 1e-9);
}

export function officeSpaces(grossNonParking: number, useShare: number): number {
  return Math.ceil((useShare * grossNonParking) / 60 - 1e-9);
}

export function retailSpaces(grossNonParking: number, useShare: number, kind: RetailKind): number {
  const rate = kind === 'shopping_centre' ? 20 : 60;
  return Math.ceil((useShare * grossNonParking) / rate - 1e-9);
}

export function largeBuildingSpaces(totalArea: number): number {
  return Math.ceil(totalArea / 120 - 1e-9);
}

/**
 * Required spaces for one building. `parkingArea(spaces)` returns the parking floor area needed for that many
 * spaces, so the large-building rule (area includes parking) can be iterated to a fixed point.
 */
export function requiredParking(
  byType: number,
  grossNonParking: number,
  large: boolean,
  parkingArea: (spaces: number) => number,
): ParkingDemand {
  const exclParking = large ? largeBuildingSpaces(grossNonParking) : 0;
  if (!large) return { byType, byArea: 0, byAreaExclParking: 0, required: byType, note: 'Not a large building.' };
  let s = Math.max(byType, exclParking);
  for (let i = 0; i < 100; i++) {
    const next = Math.max(byType, largeBuildingSpaces(grossNonParking + parkingArea(s)));
    if (next <= s) break;
    s = next;
  }
  return {
    byType,
    byArea: largeBuildingSpaces(grossNonParking + parkingArea(s)),
    byAreaExclParking: exclParking,
    required: s,
    note: '1 per 120 m² with parking floors counted (conservative reading)',
  };
}

// ---------- 2.10 Warnings ----------

export function condoEiaLikely(units: number, area: number): boolean {
  return units >= 80 || area >= 4000;
}

// ---------- Floor-to-floor minimums (MR55 cl.22) ----------

export const MIN_FLOOR_HEIGHT: Record<UseType, number> = { condo: 2.6, hotel: 2.6, office: 3.0, retail: 3.5 };

/** Low-rise floor heights for a use: the assumption, raised to the legal minimum for that use. */
export function lowFloorHeights(a: { lowGroundFloor: number; lowTypicalFloor: number }, use: UseType) {
  const min = MIN_FLOOR_HEIGHT[use];
  return { ground: Math.max(a.lowGroundFloor, min), typical: Math.max(a.lowTypicalFloor, min) };
}

export const ROAD_WIDTH_MIN = 2;
export const ROAD_WIDTH_MAX = 100;
export function validRoadWidth(W: number): boolean {
  return Number.isFinite(W) && W >= ROAD_WIDTH_MIN && W <= ROAD_WIDTH_MAX;
}
