// Measurement helpers shared by the generator and the checker.
import { area, difference, intersect, offset, pieces, pointInRegion, type Pt, type Region, type Ring } from '../geometry/clip';
import type { RoadRun, Site } from '../geometry/envelope';

export function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  return Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b));
}

/** Minimum distance from a region's outline to an open polyline (region assumed not to cross it). */
export function regionToPolyline(r: Region, line: Pt[]): number {
  let best = Infinity;
  for (const ring of r)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      for (let j = 0; j + 1 < line.length; j++) best = Math.min(best, segSegDist(a, b, line[j], line[j + 1]));
    }
  return best;
}

/** Minimum distance between two regions' outlines (0 if they overlap). */
export function regionToRegion(a: Region, b: Region): number {
  if (area(intersect(a, b)) > 1e-4) return 0;
  let best = Infinity;
  for (const ra of a)
    for (let i = 0; i < ra.length; i++) {
      const p = ra[i], q = ra[(i + 1) % ra.length];
      for (const rb of b)
        for (let j = 0; j < rb.length; j++) best = Math.min(best, segSegDist(p, q, rb[j], rb[(j + 1) % rb.length]));
    }
  return best;
}

export function largestPiece(r: Region): Region {
  const ps = pieces(r);
  if (ps.length <= 1) return r;
  let best = ps[0], ba = area(ps[0]);
  for (const p of ps.slice(1)) {
    const a = area(p);
    if (a > ba) (best = p), (ba = a);
  }
  return best;
}

export function perimeter(r: Region): number {
  let s = 0;
  for (const ring of r) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

/** Local frame for a road run: u along the frontage chord, n into the plot. */
export interface Frame {
  u: Pt;
  n: Pt;
  U: (p: Pt) => number;
  N: (p: Pt) => number;
  at: (s: number, t: number) => Pt;
}

export function frameFor(run: RoadRun): Frame {
  const a = run.line[0], b = run.line[run.line.length - 1];
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const n = { x: -u.y, y: u.x }; // plot is counter-clockwise: interior on the left of travel
  return {
    u, n,
    U: (p) => p.x * u.x + p.y * u.y,
    N: (p) => p.x * n.x + p.y * n.y,
    at: (s, t) => ({ x: u.x * s + n.x * t, y: u.y * s + n.y * t }),
  };
}

/** Rectangle in frame coordinates [s0,s1] x [t0,t1]. */
export function frameRect(f: Frame, s0: number, s1: number, t0: number, t1: number): Ring {
  return [f.at(s0, t0), f.at(s1, t0), f.at(s1, t1), f.at(s0, t1)];
}

export function extent(r: Region, f: Frame) {
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (const ring of r) for (const p of ring) {
    const s = f.U(p), t = f.N(p);
    if (s < s0) s0 = s;
    if (s > s1) s1 = s;
    if (t < t0) t0 = t;
    if (t > t1) t1 = t;
  }
  return { s0, s1, t0, t1 };
}

/**
 * Two-way driveway (6 m) from the road frontage to the building, outside the building. Placed at the centre of
 * the frontage if possible, otherwise the first 6 m window that reaches the building inside the plot.
 */
export function driveway(site: Site, run: RoadRun, footprint: Region, f: Frame, width = 6, avoid: Region = []): Region {
  const plot: Region = [site.ring];
  const lineS = run.line.map(f.U);
  const s0 = Math.min(...lineS), s1 = Math.max(...lineS);
  const tMin = Math.min(...site.ring.map(f.N)) - 5;
  const fp = extent(footprint, f);
  const cands: number[] = [];
  const mid = (s0 + s1) / 2 - width / 2;
  cands.push(mid);
  for (let s = s0; s <= s1 - width; s += 1) cands.push(s);
  cands.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
  for (const s of cands) {
    const col: Region = [frameRect(f, s, s + width, tMin, fp.t1 + 1)];
    const hit = intersect(col, footprint);
    if (!hit.length) continue;
    const tB = Math.min(...hit.flat().map(f.N));
    const reach: Region = [frameRect(f, s, s + width, tMin, tB + 0.01)];
    const inPlot = intersect(reach, plot);
    const blocked = intersect(inPlot, avoid);
    if (area(blocked) > 0.5) continue;
    // the window lies within the frontage's span, so the drive enters from the road
    return difference(inPlot, footprint);
  }
  return [];
}

/**
 * BKK cl.53: length of the ground-floor outline facing the road (outward normal within 45 degrees of the road's,
 * within 20 m of the road boundary), versus 1/8 of the outline's perimeter.
 */
export function roadFace(ground: Region, run: RoadRun, site: Site): { face: number; perimeter: number } {
  const n = site.ring.length;
  let face = 0;
  // outward normals of the road edges (towards the road): plot CCW, so outward = right of travel
  const roadNormals = run.edges.map((e) => {
    const a = site.ring[e], b = site.ring[(e + 1) % n];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.y - a.y) / l, y: -(b.x - a.x) / l };
  });
  for (const ring of ground) {
    const ccw = ringSign(ring) > 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-6) continue;
      // outward normal of the building outline (holes are clockwise: their outward is into the hole)
      const on = ccw ? { x: (b.y - a.y) / L, y: -(b.x - a.x) / L } : { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
      if (!ccw) continue; // courtyard walls do not face the road
      const facing = roadNormals.some((rn) => rn.x * on.x + rn.y * on.y >= Math.SQRT1_2 - 1e-9);
      if (!facing) continue;
      // portion within 20 m of the road boundary, by sampling
      const steps = Math.max(1, Math.ceil(L / 0.5));
      let within = 0;
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        let d = Infinity;
        for (let j = 0; j + 1 < run.line.length; j++) d = Math.min(d, segDist(p, run.line[j], run.line[j + 1]));
        if (d <= 20 + 1e-9) within++;
      }
      face += (L * within) / steps;
    }
  }
  return { face, perimeter: perimeter(ground.filter((r) => ringSign(r) > 0)) };
}

function ringSign(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a;
}

/** A point well inside a region: centroid if inside, else the deepest of a few inset samples. */
export function innerPoint(r: Region): Pt | null {
  const outer = r.filter((x) => ringSign(x) > 0);
  if (!outer.length) return null;
  let cx = 0, cy = 0, A = 0;
  for (const ring of outer)
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const c = p.x * q.y - q.x * p.y;
      cx += (p.x + q.x) * c;
      cy += (p.y + q.y) * c;
      A += c;
    }
  const c = { x: cx / (3 * A), y: cy / (3 * A) };
  if (pointInRegion(c, r)) return c;
  let cur = r;
  for (let k = 0; k < 20; k++) {
    const next = offset(cur, -0.5, 'round');
    if (!next.length || area(next) < 0.01) break;
    cur = next;
  }
  const ring = cur.find((x) => ringSign(x) > 0);
  if (!ring) return null;
  const m = ring.reduce((s, p) => ({ x: s.x + p.x / ring.length, y: s.y + p.y / ring.length }), { x: 0, y: 0 });
  return pointInRegion(m, r) ? m : ring[0];
}
