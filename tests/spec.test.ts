// Hand-worked cases from spec section 8.
import { describe, it, expect } from 'vitest';
import { area, offset, pointInRegion, rect, type Region } from '../src/geometry/clip';
import {
  bandContext, buildable, fireLane, fireLaneInside, hasAccessStrip, permeableAvailable, roadRuns,
} from '../src/geometry/envelope';
import {
  classify, frontSetback, heightPlaneDistance, largeBuildingSpaces, maxFloorArea, requiredOpenSpace,
  requiredParking, requiredPermeable, retailSpaces, condoSpaces, strictRoadWidthRequired, useLimit,
  type DistanceContext,
} from '../src/rules/rules';
import { R, road, site, siteR } from './fixtures';

const A = (r: Region) => area(r);
const mid15: DistanceContext = { hTop: 15, storeys: 5, strict: false, large: true };
const mid23: DistanceContext = { hTop: 26.4, storeys: 8, strict: false, large: true };
const strict = bandContext('strict');

describe('T1: R, W = 12, condo', () => {
  const s = siteR(12);
  it('area limits', () => {
    expect(maxFloorArea(2000).value).toBe(14000);
    expect(requiredOpenSpace(2000, 14000, 'condo').value).toBeCloseTo(630);
    expect(requiredPermeable(2000, 14000, 'condo').value).toBeCloseTo(315);
    expect(requiredOpenSpace(2000, 8000, 'condo').value).toBeCloseTo(600);
    expect(requiredPermeable(2000, 8000, 'condo').value).toBeCloseTo(300);
  });
  it('front setback 1.2', () => {
    expect(frontSetback(12, mid15).value).toBeCloseTo(1.2);
  });
  it('non-strict plates', () => {
    expect(A(buildable(s, mid15, 15, 5))).toBeCloseTo(1557.2, 0);
    expect(A(buildable(s, mid23, 26.4, 8))).toBeCloseTo(1530, 0);
  });
  it('height plane does not bind below h = 26.4', () => {
    expect(heightPlaneDistance(26.4, 12).value).toBeLessThanOrEqual(1.2 + 1e-9);
    expect(heightPlaneDistance(26.5, 12).value).toBeGreaterThan(1.2);
  });
  it('strict buildable by height', () => {
    expect(A(buildable(s, strict, 30, 9))).toBeCloseTo(1064, 0);
    expect(A(buildable(s, strict, 60, 18))).toBeCloseTo(728, 0);
    expect(A(buildable(s, strict, 80, 24))).toBeCloseTo(448, 0);
    expect(A(buildable(s, strict, 111, 30))).toBeGreaterThan(0);
    expect(A(buildable(s, strict, 112, 30))).toBeCloseTo(0, 1);
  });
  it('strict access passes', () => {
    const run = roadRuns(s).runs[0];
    expect(run.frontage).toBeCloseTo(40);
    expect(strictRoadWidthRequired(14000).value).toBeLessThanOrEqual(12);
    const tower: Region = [rect(6, 6, 34, 44)];
    expect(hasAccessStrip(s, run, tower).ok).toBe(true);
  });
});

describe('T2: R, W = 8, condo', () => {
  const s = siteR(8);
  it('strict blocked by road width', () => {
    expect(8 >= strictRoadWidthRequired(10000).value).toBe(false);
  });
  it('front setback 2', () => {
    expect(frontSetback(8, mid15).value).toBeCloseTo(2);
  });
  it('plates', () => {
    expect(A(buildable(s, mid15, 15, 5))).toBeCloseTo(1530, 0);
    expect(A(buildable(s, mid23, 20, 7))).toBeCloseTo(1530, 0);
    expect(A(buildable(s, mid23, 22, 8))).toBeCloseTo(1496, 0);
    expect(heightPlaneDistance(24.1, 8).value).toBeCloseTo(4.05);
  });
  it('8 storeys at 22.9 m are not high-rise; one building at the cap needs < 10,000', () => {
    const hSlab = 3.3 + 7 * 2.8;
    expect(hSlab).toBeCloseTo(22.9);
    expect(classify({ hSlab, area: 8 * 1400 }).extraLarge).toBe(true);
    expect(classify({ hSlab, area: 9999 }).strict).toBe(false);
  });
  it('Design C front block steps back for the height plane: about 10,537 m2', () => {
    // two 34 x 19.5 blocks, 6 m gap; front block from the 2 m setback, floors stepped where the plane binds
    const tops = Array.from({ length: 8 }, (_, k) => (k === 7 ? 22.9 + 1.2 : 3.3 + k * 2.8));
    let total = 0;
    for (let k = 0; k < 8; k++) {
      const d = Math.max(2, heightPlaneDistance(tops[k], 8).value);
      total += 34 * (21.5 - d) + 34 * 19.5;
    }
    expect(total).toBeCloseTo(10536.6, 0);
  });
});

describe('T3: L-shape, all edges 6 m (rounded inner corner)', () => {
  const L = [
    { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 20, y: 20 }, { x: 20, y: 50 }, { x: 0, y: 50 },
  ];
  it('area 471.7, not the mitred 464', () => {
    const s = site(L, [road(12)], { 0: 'r1' });
    const a = A(buildable(s, strict, 30, 9));
    expect(a).toBeCloseTo(224 + 240 + (36 - 9 * Math.PI), 0);
    expect(Math.abs(a - 471.73)).toBeLessThan(0.3);
  });
});

describe('T4: office on R', () => {
  it('W = 12: office over 10,000 blocked unless transit', () => {
    const roads = [{ road: road(12), frontage: 40 }];
    expect(useLimit('office', 12000, roads, false).allowed).toBe(false);
    expect(useLimit('office', 12000, roads, true).allowed).toBe(true);
    expect(useLimit('office', 9000, roads, false).allowed).toBe(true);
    expect(requiredOpenSpace(2000, 8000, 'office').value).toBeCloseTo(360);
  });
  it('W = 16 with 14 m frontage: still blocked (cl.36)', () => {
    const trap = [{ x: 0, y: 0 }, { x: 14, y: 0 }, { x: 40, y: 50 }, { x: 0, y: 50 }];
    const s = site(trap, [road(16)], { 0: 'r1' });
    const run = roadRuns(s).runs[0];
    expect(run.frontage).toBeCloseTo(14);
    const r = useLimit('office', 12000, [{ road: run.road, frontage: run.frontage }], false);
    expect(r.allowed).toBe(false);
    expect(r.message).toMatch(/16 m of frontage/);
  });
});

describe('T5: parking', () => {
  it('large condo, 9,960 m2 incl. parking, all units 45 m2: 83', () => {
    expect(condoSpaces(Array(150).fill(45))).toBe(0);
    expect(largeBuildingSpaces(9960)).toBe(83);
  });
  it('retail 3,000 m2 gross non-parking: shopping centre 128, single-occupier 43', () => {
    expect(retailSpaces(3000, 0.85, 'shopping_centre')).toBe(128);
    expect(retailSpaces(3000, 0.85, 'single_occupier')).toBe(43);
    // the large-building minimum does not override these
    expect(requiredParking(128, 3000, true, (n) => n * 35).required).toBe(128);
    expect(requiredParking(43, 3000, true, (n) => n * 35).required).toBe(43);
  });
  it('large-building iteration converges and reports the parking-excluded number', () => {
    const p = requiredParking(0, 8500, true, (n) => n * 35);
    expect(p.required).toBe(Math.ceil((8500 + p.required * 35) / 120));
    expect(p.byAreaExclParking).toBe(Math.ceil(8500 / 120));
  });
});

describe('T7: road line, not segment', () => {
  const plot = [
    { x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 2 }, { x: 50, y: 2 }, { x: 50, y: 40 }, { x: 0, y: 40 },
  ];
  const s = site(plot, [road(10)], { 0: 'r1' });
  const b = buildable(s, strict, 40, 12);
  it('nothing below y = 10 across the full width', () => {
    for (let x = 0.5; x < 50; x += 0.5) expect(pointInRegion({ x, y: 9.95 }, b)).toBe(false);
    expect(pointInRegion({ x: 30, y: 10.1 }, b)).toBe(true);
  });
  it('(40, 9) is excluded (a round-end buffer would allow it)', () => {
    expect(pointInRegion({ x: 40, y: 9 }, b)).toBe(false);
  });
});

describe('T8: fire lane and permeable (R, W = 12, strict)', () => {
  const s = siteR(12);
  const need = requiredPermeable(2000, 14000, 'condo').value; // 315
  const permeableFor = (depth: number, grassBlock: boolean) => {
    const fp: Region = [rect(6, 6, 34, 6 + depth)];
    return A(permeableAvailable(s, fp, { fireLanes: fireLane(fp), grassBlock }));
  };
  it('depth 30.1 passes, 30.2 fails; footprint limit 843.5', () => {
    expect(permeableFor(30.1, false)).toBeGreaterThanOrEqual(need);
    expect(permeableFor(30.2, false)).toBeLessThan(need);
    expect(28 * (38 - need / 40)).toBeCloseTo(843.5, 1);
  });
  it('fire lane stays inside the plot for the full 28 x 38 tower', () => {
    expect(fireLaneInside(s, [rect(6, 6, 34, 44)])).toBe(true);
    expect(fireLaneInside(s, [rect(5, 6, 34, 44)])).toBe(false);
  });
  it('grass-block on: the full 1,064 m2 setback plate works', () => {
    expect(permeableFor(38, true)).toBeGreaterThanOrEqual(need);
    expect(permeableFor(38, false)).toBeLessThan(need);
  });
  it('square-cornered lane', () => {
    const fp: Region = [rect(6, 6, 34, 30)];
    expect(A(offset(fp, 6, 'miter', 2))).toBeCloseTo(40 * 36, 0);
  });
});

it('R fixture area', () => expect(A([R])).toBe(2000));
