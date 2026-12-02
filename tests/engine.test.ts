import { describe, it, expect } from 'vitest';
import { compute } from '../src/engine/compute';
import { makeProjection } from '../src/geometry/plot';
import { DEFAULT_ASSUMPTIONS, type EdgeTag } from '../src/rules/types';
import type { Input } from '../src/engine/types';
import { R } from './fixtures';

export function inputR(W: number, extra: Partial<Input> = {}): Input {
  const proj = makeProjection({ lng: 100.584, lat: 13.738 });
  const edges: EdgeTag[] = [{ kind: 'road', roadId: 'r1' }, { kind: 'neighbour' }, { kind: 'neighbour' }, { kind: 'neighbour' }];
  return {
    plot: R.map((p) => proj.toLngLat({ x: p.x - 20, y: p.y - 25 })),
    edges,
    roads: [{ id: 'r1', width: W, isPublic: true, continues: true }],
    use: 'condo', retailKind: 'shopping_centre', transit: false, zoneConfirmed: true,
    assumptions: DEFAULT_ASSUMPTIONS,
    ...extra,
  };
}

describe('compute', () => {
  it('envelopes on R, W = 12', () => {
    const r = compute(inputR(12));
    if (!r.ok) throw new Error(r.message);
    expect(r.plotArea).toBeCloseTo(2000, 0);
    const strict = r.envelopes.find((e) => e.band === 'strict')!;
    expect(strict.floors.length).toBeGreaterThan(20);
    expect(strict.floors[0].area).toBeCloseTo(1064, -1);
    const h23 = r.envelopes.find((e) => e.band === 'h23')!;
    expect(h23.floors).toHaveLength(8);
    for (const e of r.envelopes) for (let i = 1; i < e.floors.length; i++) expect(e.floors[i].area).toBeLessThanOrEqual(e.floors[i - 1].area + 0.01);
    const c = compute(inputR(12), true);
    expect(c.ok && c.ms).toBeLessThan(200);
  });
  it('T12: no public road blocks designs', () => {
    const r = compute(inputR(12, { roads: [{ id: 'r1', width: 12, isPublic: false, continues: true }] }));
    expect(r.ok && r.blocked).toMatch(/No public road/);
  });
  it('road width outside 2-100 is rejected', () => {
    expect(compute(inputR(0)).ok).toBe(false);
    expect(compute(inputR(101)).ok).toBe(false);
    expect(compute(inputR(100)).ok).toBe(true);
  });
});
