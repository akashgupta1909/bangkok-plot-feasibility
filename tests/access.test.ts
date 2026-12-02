// T10 / T10b: the 12 m strip (MR33 cl.2 para 3), and plot normalisation.
import { describe, it, expect } from 'vitest';
import { rect, type Region } from '../src/geometry/clip';
import { hasAccessStrip, roadRuns } from '../src/geometry/envelope';
import { isPlotError, normalisePlot } from '../src/geometry/plot';
import { road, site } from './fixtures';

/** Flag plot: neck of width w, 30 m long, from the road (y = 0) to a 40 x 40 rear part; neck at x 0..w. */
const flag = (w: number) => [
  { x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: 30 }, { x: 40, y: 30 }, { x: 40, y: 70 }, { x: 0, y: 70 },
];
const tower: Region = [rect(6, 36, 34, 64)];

describe('T10: flag plot', () => {
  it('10 m neck: blocked (frontage 10 and no 12 m strip)', () => {
    const s = site(flag(10), [road(12)], { 0: 'r1' });
    const run = roadRuns(s).runs[0];
    expect(run.frontage).toBeCloseTo(10);
    expect(hasAccessStrip(s, run, tower).ok).toBe(false);
  });
  it('12 m neck: frontage and strip pass', () => {
    const s = site(flag(12), [road(12)], { 0: 'r1' });
    expect(hasAccessStrip(s, roadRuns(s).runs[0], tower).ok).toBe(true);
  });
  it('T10b: 14 m frontage, 5 m deep, then a 10 m neck: frontage passes, strip fails', () => {
    const plot = [
      { x: 0, y: 0 }, { x: 14, y: 0 }, { x: 14, y: 5 }, { x: 10, y: 5 }, { x: 10, y: 30 },
      { x: 40, y: 30 }, { x: 40, y: 70 }, { x: 0, y: 70 },
    ];
    const s = site(plot, [road(12)], { 0: 'r1' });
    const run = roadRuns(s).runs[0];
    expect(run.frontage).toBeCloseTo(14);
    expect(hasAccessStrip(s, run, tower).ok).toBe(false);
  });
  it('T11: curved frontage of four 5 m edges in one road: frontage 20', () => {
    const plot = [
      { x: 0, y: 0 }, { x: 5, y: -0.5 }, { x: 10, y: -0.7 }, { x: 15, y: -0.5 }, { x: 20, y: 0 },
      { x: 20, y: 40 }, { x: 0, y: 40 },
    ];
    const s = site(plot, [road(12)], { 0: 'r1', 1: 'r1', 2: 'r1', 3: 'r1' });
    const run = roadRuns(s).runs[0];
    expect(run.frontage).toBeGreaterThan(20);
    expect(hasAccessStrip(s, run, [rect(6, 12, 14, 34)]).ok).toBe(true);
  });
  it('non-contiguous road edges are an error', () => {
    const s = site(
      [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 50 }, { x: 0, y: 50 }],
      [road(12)], { 0: 'r1', 2: 'r1' },
    );
    expect(roadRuns(s).errors[0]?.code).toBe('road_not_contiguous');
  });
});

describe('plot normalisation', () => {
  it('makes rings counter-clockwise, drops duplicates and collinear points', () => {
    const cw = [{ x: 0, y: 0 }, { x: 0, y: 50 }, { x: 40, y: 50 }, { x: 40, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 0 }];
    const r = normalisePlot(cw);
    if (isPlotError(r)) throw new Error(r.message);
    expect(r.ring).toHaveLength(4);
    expect(r.area).toBeCloseTo(2000);
  });
  it('rejects bow-tie, too few points, tiny and huge plots', () => {
    const codes = [
      [{ x: 0, y: 0 }, { x: 40, y: 40 }, { x: 40, y: 0 }, { x: 0, y: 40 }],
      [{ x: 0, y: 0 }, { x: 40, y: 0 }],
      [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }, { x: 0, y: 5 }],
      [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 400 }, { x: 0, y: 400 }],
    ].map((r) => {
      const n = normalisePlot(r);
      return isPlotError(n) ? n.code : 'ok';
    });
    expect(codes).toEqual(['self_intersection', 'too_few_points', 'too_small', 'too_large']);
  });
  it('rejects plots outside Bangkok', () => {
    const r = normalisePlot([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 50 }], [
      { lng: 98.98, lat: 18.79 }, { lng: 98.99, lat: 18.79 }, { lng: 98.99, lat: 18.8 },
    ]);
    expect(isPlotError(r) && r.code).toBe('outside_bangkok');
  });
});
