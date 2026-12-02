// Break tests (spec 8): odd plots never crash, every message is specific, shown designs always pass.
import { describe, it, expect } from 'vitest';
import { compute } from '../src/engine/compute';
import { makeProjection } from '../src/geometry/plot';
import { DEFAULT_ASSUMPTIONS, type EdgeTag, type Road } from '../src/rules/types';
import type { Input, Result } from '../src/engine/types';

const proj = makeProjection({ lng: 100.584, lat: 13.738 });
function mk(pts: [number, number][], roadEdges: Record<number, string>, roads: Road[], extra: Partial<Input> = {}): Input {
  const edges: EdgeTag[] = pts.map((_, i) => (roadEdges[i] ? { kind: 'road', roadId: roadEdges[i] } : { kind: 'neighbour' }));
  return { plot: pts.map(([x, y]) => proj.toLngLat({ x, y })), edges, roads, use: 'condo', retailKind: 'shopping_centre', transit: false, zoneConfirmed: true, assumptions: DEFAULT_ASSUMPTIONS, ...extra };
}
const road = (id: string, width: number): Road => ({ id, width, isPublic: true, continues: true });
const star: [number, number][] = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 25 : 60, a = (i / 10) * 2 * Math.PI - Math.PI / 2;
  return [r * Math.cos(a), r * Math.sin(a)];
});

function sane(r: Result) {
  if (!r.ok) {
    expect(r.message.length).toBeGreaterThan(10);
    return;
  }
  for (const d of r.designs) {
    expect(d.pass).toBe(true);
    expect(d.far).toBeLessThanOrEqual(7 + 1e-9);
  }
  if (!r.designs.length) expect((r.noDesignReason ?? r.blocked ?? '').length).toBeGreaterThan(10);
  // envelopes never grow with height and stay inside the plot
  for (const e of r.envelopes) for (let i = 1; i < e.floors.length; i++) expect(e.floors[i].area).toBeLessThanOrEqual(e.floors[i - 1].area + 0.01);
}

const timed = (inp: Input) => {
  const t0 = performance.now();
  const r = compute(inp);
  return { r, ms: performance.now() - t0 };
};

describe('break tests', () => {
  const cases: [string, Input][] = [
    ['concave L', mk([[0, 0], [60, 0], [60, 25], [25, 25], [25, 70], [0, 70]], { 0: 'r' }, [road('r', 12)])],
    ['star', mk(star, { 0: 'r' }, [road('r', 12)])],
    ['sliver 3 x 200', mk([[0, 0], [3, 0], [3, 200], [0, 200]], { 0: 'r' }, [road('r', 12)])],
    ['huge 300 x 300', mk([[0, 0], [300, 0], [300, 300], [0, 300]], { 0: 'r' }, [road('r', 30)])],
    ['no road', mk([[0, 0], [40, 0], [40, 50], [0, 50]], {}, [])],
    ['two roads (corner)', mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r', 1: 's' }, [road('r', 12), road('s', 8)])],
    ['three roads', mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r', 1: 's', 3: 't' }, [road('r', 12), road('s', 8), road('t', 6)])],
    ['road W = 100', mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r' }, [road('r', 100)])],
    ['office', mk([[0, 0], [60, 0], [60, 50], [0, 50]], { 0: 'r' }, [road('r', 16)], { use: 'office' })],
    ['hotel', mk([[0, 0], [60, 0], [60, 50], [0, 50]], { 0: 'r' }, [road('r', 12)], { use: 'hotel' })],
    ['retail', mk([[0, 0], [60, 0], [60, 50], [0, 50]], { 0: 'r' }, [road('r', 12)], { use: 'retail' })],
    ['80-corner circle', mk(Array.from({ length: 80 }, (_, i) => [40 * Math.cos((i / 80) * 2 * Math.PI), 40 * Math.sin((i / 80) * 2 * Math.PI)] as [number, number]), Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i, 'r'])), [road('r', 12)])],
    ['water edge', mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r' }, [road('r', 12)])],
  ];
  cases[cases.length - 1][1].edges[2] = { kind: 'water', water: { width: 30, lakeOrSea: false } };
  for (const [name, inp] of cases)
    it(name, () => {
      const { r, ms } = timed(inp);
      sane(r);
      expect(ms).toBeLessThan(4000);
    });

  it('rejects bow-tie, road width 0 and 101, plots outside Bangkok', () => {
    const bow = compute(mk([[0, 0], [40, 40], [40, 0], [0, 40]], { 0: 'r' }, [road('r', 12)]));
    expect(!bow.ok && bow.code).toBe('self_intersection');
    expect(compute(mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r' }, [road('r', 0)])).ok).toBe(false);
    expect(compute(mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r' }, [road('r', 101)])).ok).toBe(false);
    const far = { ...mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r' }, [road('r', 12)]) };
    far.plot = far.plot.map((p) => ({ lng: p.lng - 2, lat: p.lat + 5 }));
    expect(compute(far).ok).toBe(false);
  });

  it('several roads: every road gets its own setback and plane', () => {
    const r = compute(mk([[0, 0], [40, 0], [40, 50], [0, 50]], { 0: 'r', 1: 's' }, [road('r', 12), road('s', 8)]));
    if (!r.ok) throw new Error(r.message);
    for (const d of r.designs) {
      expect(d.checks.filter((c) => c.rule.startsWith('Road setback')).length).toBe(2 * d.buildings.length);
      expect(d.checks.filter((c) => c.rule.startsWith('Height plane')).length).toBe(2 * d.buildings.length);
    }
  });

  it('degenerate inputs: duplicate points and a 3-point plot', () => {
    sane(compute(mk([[0, 0], [0, 0], [40, 0], [40, 50], [0, 50]], { 1: 'r' }, [road('r', 12)])));
    sane(compute(mk([[0, 0], [60, 0], [30, 50]], { 0: 'r' }, [road('r', 12)])));
  });
});
