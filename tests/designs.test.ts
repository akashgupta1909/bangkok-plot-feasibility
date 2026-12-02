// Generator + checker on the spec cases, T9, and properties (spec T6 subset).
import { describe, it, expect } from 'vitest';
import { compute } from '../src/engine/compute';
import { area, rect, type Region } from '../src/geometry/clip';
import { roadRuns } from '../src/geometry/envelope';
import { roadFace } from '../src/design/measure';
import { inputR } from './engine.test';
import { siteR } from './fixtures';
import type { Output } from '../src/engine/types';

const ok = (r: ReturnType<typeof compute>): Output => {
  if (!r.ok) throw new Error(r.message);
  return r;
};

describe('designs on R', () => {
  it('T1 (W = 12): a tower and a low-rise both pass', () => {
    const r = ok(compute(inputR(12)));
    expect(r.designs.length).toBeGreaterThanOrEqual(2);
    expect(r.designs.some((d) => d.kind === 'B' && d.pass)).toBe(true);
    const A = r.designs.find((d) => d.kind === 'A')!;
    expect(A.G).toBeLessThan(10000);
  });
  it('T2 (W = 8): tower blocked with the numbers, low-rise passes below 23 m and 10,000 m²', () => {
    const r = ok(compute(inputR(8)));
    const b = r.blockedDesigns.find((x) => x.kind === 'B')!;
    expect(b.reason).toMatch(/10 m/);
    expect(b.reason).toMatch(/8 m/);
    expect(r.designs.length).toBeGreaterThanOrEqual(2);
    for (const d of r.designs) {
      expect(d.kind).toBe('A');
      expect(d.G).toBeLessThan(10000);
      for (const bl of d.buildings) expect(bl.roof).toBeLessThan(23);
    }
  });
  it('every shown design passes, and its schedule totals equal G exactly', () => {
    for (const inp of [inputR(8), inputR(12), inputR(20, { use: 'office' }), inputR(12, { use: 'hotel' })]) {
      const r = ok(compute(inp));
      for (const d of r.designs) {
        expect(d.pass).toBe(true);
        expect(d.checks.every((c) => c.pass)).toBe(true);
        const fromPolys = d.buildings.reduce((s, b) => s + b.floors.reduce((t, f) => t + area(f.region), 0), 0);
        expect(Math.abs(d.schedule.reduce((s, x) => s + x.gross, 0) - fromPolys)).toBeLessThan(1e-6);
        expect(Math.abs(d.G - fromPolys)).toBeLessThan(1e-6);
        expect(d.far).toBeLessThanOrEqual(7);
      }
    }
  });
  it('same input gives the same output', () => {
    const a = ok(compute(inputR(12))), b = ok(compute(inputR(12)));
    expect(JSON.stringify(a.designs)).toBe(JSON.stringify(b.designs));
  });
  it('T12: no public road blocks all designs', () => {
    const r = ok(compute(inputR(12, { roads: [{ id: 'r1', width: 12, isPublic: false, continues: true }] })));
    expect(r.designs).toHaveLength(0);
    expect(r.blocked).toMatch(/cl\.52\(6\)/);
  });
});

describe('T9: frontage shape (BKK cl.53)', () => {
  // a long site so a 60 m slab fits; road on the south edge
  const s = siteR(12);
  const long = { ...s, ring: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 80 }, { x: 0, y: 80 }] };
  const run = roadRuns(long).runs[0];
  it('15 x 60 end-on fails: face 15 < 150 / 8', () => {
    const slab: Region = [rect(30, 5, 45, 65)];
    const m = roadFace(slab, run, long);
    expect(m.face).toBeCloseTo(15, 1);
    expect(m.face > m.perimeter / 8).toBe(false);
  });
  it('the same slab parallel to the road passes', () => {
    const m = roadFace([rect(10, 5, 70, 20)], run, long);
    expect(m.face).toBeCloseTo(60, 1);
    expect(m.face > m.perimeter / 8).toBe(true);
  });
  it('a tower set more than 20 m back has no road face', () => {
    expect(roadFace([rect(20, 25, 50, 55)], run, long).face).toBe(0);
  });
});
