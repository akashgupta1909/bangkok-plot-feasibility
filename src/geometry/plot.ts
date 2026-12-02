// Plot input: projection to local metres, normalisation and validation (spec section 4).
import { type Pt, type Ring, ringArea } from './clip';

export interface LngLat {
  lng: number;
  lat: number;
}

const R_EARTH = 6378137;
/** Generous Bangkok Metropolitan bounding box. */
export const BANGKOK_BOUNDS = { minLng: 100.3, maxLng: 100.95, minLat: 13.45, maxLat: 14.0 };

export interface Projection {
  origin: LngLat;
  toLocal(p: LngLat): Pt;
  toLngLat(p: Pt): LngLat;
}

/** Equirectangular projection about `origin`; error is millimetres over a few hundred metres. */
export function makeProjection(origin: LngLat): Projection {
  const k = Math.cos((origin.lat * Math.PI) / 180);
  const deg = Math.PI / 180;
  return {
    origin,
    toLocal: (p) => ({ x: (p.lng - origin.lng) * deg * R_EARTH * k, y: (p.lat - origin.lat) * deg * R_EARTH }),
    toLngLat: (p) => ({ lng: origin.lng + p.x / (deg * R_EARTH * k), lat: origin.lat + p.y / (deg * R_EARTH) }),
  };
}

export function centroidLngLat(pts: LngLat[]): LngLat {
  const n = pts.length;
  return { lng: pts.reduce((s, p) => s + p.lng, 0) / n, lat: pts.reduce((s, p) => s + p.lat, 0) / n };
}

export type PlotError =
  | { code: 'too_few_points'; message: string }
  | { code: 'self_intersection'; message: string }
  | { code: 'too_small'; message: string }
  | { code: 'too_large'; message: string }
  | { code: 'outside_bangkok'; message: string };

export interface NormalisedPlot {
  ring: Ring; // counter-clockwise, no duplicate or collinear points
  /** For each output vertex i, the input index it came from (edge i runs from vertex i to i+1). */
  sourceIndex: number[];
  area: number;
}

const EPS_DUP = 0.01; // 1 cm
const EPS_COLLINEAR = 0.01; // perpendicular deviation, metres

function cross(o: Pt, a: Pt, b: Pt) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function segmentsIntersect(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2), d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (a: Pt, b: Pt, c: Pt) =>
    Math.min(a.x, b.x) - 1e-9 <= c.x && c.x <= Math.max(a.x, b.x) + 1e-9 &&
    Math.min(a.y, b.y) - 1e-9 <= c.y && c.y <= Math.max(a.y, b.y) + 1e-9;
  if (Math.abs(d1) < 1e-9 && on(p3, p4, p1)) return true;
  if (Math.abs(d2) < 1e-9 && on(p3, p4, p2)) return true;
  if (Math.abs(d3) < 1e-9 && on(p1, p2, p3)) return true;
  if (Math.abs(d4) < 1e-9 && on(p1, p2, p4)) return true;
  return false;
}

export function isSelfIntersecting(ring: Ring): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // adjacent edges
      if (segmentsIntersect(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n])) return true;
    }
  return false;
}

/**
 * Normalise a ring in local metres: drop duplicates and collinear points, make it counter-clockwise, validate.
 * `lngLat` (optional) is checked against the Bangkok bounds.
 */
export function normalisePlot(input: Ring, lngLat?: LngLat[]): NormalisedPlot | PlotError {
  if (lngLat && lngLat.some((p) => p.lng < BANGKOK_BOUNDS.minLng || p.lng > BANGKOK_BOUNDS.maxLng ||
      p.lat < BANGKOK_BOUNDS.minLat || p.lat > BANGKOK_BOUNDS.maxLat))
    return { code: 'outside_bangkok', message: 'The plot is outside Bangkok. This tool covers the Bangkok city plan only.' };

  let pts = input.map((p, i) => ({ p, i }));
  // duplicates (including closing point)
  pts = pts.filter((q, k) => {
    const next = pts[(k + 1) % pts.length];
    return k === pts.length - 1 && pts.length > 1
      ? Math.hypot(q.p.x - pts[0].p.x, q.p.y - pts[0].p.y) > EPS_DUP
      : Math.hypot(q.p.x - next.p.x, q.p.y - next.p.y) > EPS_DUP;
  });
  // collinear, repeat until stable
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[(k - 1 + pts.length) % pts.length].p, b = pts[k].p, c = pts[(k + 1) % pts.length].p;
      const len = Math.hypot(c.x - a.x, c.y - a.y);
      const dev = len > 0 ? Math.abs(cross(a, b, c)) / len : 0;
      const backtrack = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0;
      if (dev < EPS_COLLINEAR && !backtrack) {
        pts.splice(k, 1);
        changed = true;
        break;
      }
    }
  }
  if (pts.length < 3) return { code: 'too_few_points', message: 'A plot needs at least 3 corners.' };
  let ring = pts.map((q) => q.p);
  let sourceIndex = pts.map((q) => q.i);
  if (isSelfIntersecting(ring))
    return { code: 'self_intersection', message: 'The plot outline crosses itself. Move a corner so the edges do not cross.' };
  let a = ringArea(ring);
  if (a < 0) {
    // reverse, keeping edge i = (i, i+1): reversed edge from v[k] to v[k-1] is input edge k-1
    const n = ring.length;
    const r2: Pt[] = [], s2: number[] = [];
    for (let k = 0; k < n; k++) {
      const idx = (n - k) % n; // vertex order v0, v_{n-1}, ..., v1
      r2.push(ring[idx]);
    }
    // edge k of r2 runs from r2[k] to r2[k+1] = from v[idx] to v[idx-1] = input edge (idx-1)
    for (let k = 0; k < n; k++) {
      const idx = (n - k) % n;
      s2.push(sourceIndex[(idx - 1 + n) % n]);
    }
    ring = r2;
    sourceIndex = s2;
    a = -a;
  }
  if (a < 100) return { code: 'too_small', message: `Plot area ${a.toFixed(0)} m² is below 100 m².` };
  if (a > 100000) return { code: 'too_large', message: `Plot area ${Math.round(a).toLocaleString('en')} m² is above 100,000 m².` };
  return { ring, sourceIndex, area: a };
}

export function isPlotError(x: NormalisedPlot | PlotError): x is PlotError {
  return 'code' in x;
}
