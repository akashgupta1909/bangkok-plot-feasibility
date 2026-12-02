// Thin wrapper over Clipper2 (integer engine). Coordinates are local metres; Clipper works in millimetres.
// A Region is a list of rings: counter-clockwise = outer, clockwise = hole (Clipper's output convention).
import {
  Clipper,
  ClipperOffset,
  EndType,
  FillRule,
  JoinType,
  type Point64,
  type Path64,
  type Paths64,
} from '@countertype/clipper2-ts';

export interface Pt {
  x: number;
  y: number;
}
export type Ring = Pt[];
export type Region = Ring[];

export const SCALE = 1000; // 1 unit = 1 mm
/** Max chord error of round buffers, in metres. Buffers are grown by this much so arcs stay conservative. */
export const ARC_TOL = 0.001;

const toPath = (ring: Ring): Path64 => {
  return ring.map((q) => ({ x: Math.round(q.x * SCALE), y: Math.round(q.y * SCALE) }));
};
const toPaths = (r: Region): Paths64 => {
  const ps: Paths64 = [];
  for (const ring of r) if (ring.length >= 3) ps.push(toPath(ring));
  return ps;
};
const fromPaths = (ps: Paths64): Region =>
  ps.map((p) => p.map((q: Point64) => ({ x: q.x / SCALE, y: q.y / SCALE })));

export function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const p = r[i], q = r[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Net area (holes subtract). */
export function area(r: Region): number {
  return r.reduce((s, ring) => s + ringArea(ring), 0);
}

export function union(...regions: Region[]): Region {
  const all: Paths64 = [];
  for (const r of regions) for (const p of toPaths(r)) all.push(p);
  if (all.length === 0) return [];
  return fromPaths(Clipper.union(all, FillRule.NonZero));
}

export function difference(a: Region, b: Region): Region {
  if (a.length === 0) return [];
  if (b.length === 0) return union(a);
  return fromPaths(Clipper.difference(toPaths(a), toPaths(b), FillRule.NonZero));
}

export function intersect(a: Region, b: Region): Region {
  if (a.length === 0 || b.length === 0) return [];
  return fromPaths(Clipper.intersect(toPaths(a), toPaths(b), FillRule.NonZero));
}

function offsetRun(
  add: (co: ClipperOffset) => void,
  delta: number,
  miterLimit = 2,
): Region {
  const co = new ClipperOffset(miterLimit, ARC_TOL * SCALE);
  add(co);
  const out: Paths64 = [];
  co.execute(delta * SCALE, out);
  return fromPaths(out);
}

/** Every point within d of the open polyline (round joins and round ends: true distance). */
export function bufferPolyline(pts: Pt[], d: number): Region {
  if (d <= 0 || pts.length < 2) return [];
  return offsetRun((co) => co.addPath(toPath(pts), JoinType.Round, EndType.Round), d + ARC_TOL);
}

/** Grow (d > 0) or shrink (d < 0) a region. */
export function offset(r: Region, d: number, join: 'round' | 'miter' = 'round', miterLimit = 2): Region {
  if (r.length === 0) return [];
  if (d === 0) return union(r);
  const jt = join === 'round' ? JoinType.Round : JoinType.Miter;
  return offsetRun((co) => co.addPaths(toPaths(r), jt, EndType.Polygon), d, miterLimit);
}

/** Remove parts narrower than `width` (morphological opening), never growing the region. */
export function dropSlivers(r: Region, width: number): Region {
  if (r.length === 0 || width <= 0) return r;
  const h = width / 2 - 0.01; // keep parts exactly `width` wide
  const opened = offset(offset(r, -h, 'miter', 4), h, 'miter', 4);
  return intersect(opened, r);
}

/** Split a region into connected pieces, each an outer ring with its holes. */
export function pieces(r: Region): Region[] {
  const outers = r.filter((x) => ringArea(x) > 0);
  const holes = r.filter((x) => ringArea(x) < 0);
  return outers.map((o) => [o, ...holes.filter((h) => pointInRing(h[0], o))]);
}

export function pointInRing(p: Pt, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Point inside a region (even-odd over all rings works with Clipper's hole convention). */
export function pointInRegion(p: Pt, r: Region): boolean {
  let n = 0;
  for (const ring of r) if (pointInRing(p, ring)) n++;
  return n % 2 === 1;
}

export function bounds(r: Region): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of r)
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  return { minX, minY, maxX, maxY };
}

export function rect(x0: number, y0: number, x1: number, y1: number): Ring {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}
