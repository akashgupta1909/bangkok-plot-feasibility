// UI-side input editing: vertex and edge operations, road grouping, URL save/restore, demo plot.
import type { Input } from '../engine/types';
import { makeProjection, type LngLat } from '../geometry/plot';
import { DEFAULT_ASSUMPTIONS, type Assumptions, type EdgeKind, type EdgeTag, type Road } from '../rules/types';

export const emptyInput = (): Input => ({
  plot: [],
  edges: [],
  roads: [],
  use: 'condo',
  retailKind: 'shopping_centre',
  transit: false,
  zoneConfirmed: false,
  assumptions: { ...DEFAULT_ASSUMPTIONS },
});

// ---------- vertex edits keep edge tags aligned ----------

export function moveVertex(inp: Input, i: number, p: LngLat): Input {
  const plot = inp.plot.slice();
  plot[i] = p;
  return { ...inp, plot };
}

/** Insert a vertex on edge i (between corner i and i+1). Both halves keep edge i's tag. */
export function insertVertex(inp: Input, edge: number, p: LngLat): Input {
  const plot = inp.plot.slice();
  plot.splice(edge + 1, 0, p);
  const edges = inp.edges.slice();
  edges.splice(edge + 1, 0, { ...edges[edge] });
  return cleanRoads({ ...inp, plot, edges });
}

/** Delete corner i: edges i-1 and i merge and keep edge i-1's tag. */
export function deleteVertex(inp: Input, i: number): Input {
  if (inp.plot.length <= 3) return inp;
  const plot = inp.plot.slice();
  plot.splice(i, 1);
  // edge i (from corner i) disappears; edge i-1 now runs to the old corner i+1 (for i = 0 the last edge does)
  const edges = inp.edges.slice();
  edges.splice(i, 1);
  return cleanRoads({ ...inp, plot, edges });
}

export function setPlot(inp: Input, plot: LngLat[]): Input {
  return cleanRoads({ ...inp, plot, edges: plot.map(() => ({ kind: 'neighbour' as EdgeKind })) });
}

// ---------- roads ----------

let roadSeq = 1;
const newRoadId = (inp: Input) => {
  let id: string;
  do id = `r${roadSeq++}`;
  while (inp.roads.some((r) => r.id === id));
  return id;
};

/** Drop roads no edge uses. */
export function cleanRoads(inp: Input): Input {
  const used = new Set(inp.edges.filter((e) => e.kind === 'road').map((e) => e.roadId));
  return { ...inp, roads: inp.roads.filter((r) => used.has(r.id)) };
}

/**
 * Set edge i's kind. A new road edge next to an existing road edge joins that road (contiguous edges default to the
 * same road, spec T11); otherwise it starts a new road with the guessed width.
 */
export function setEdgeKind(inp: Input, i: number, kind: EdgeKind, guessWidth?: number): Input {
  const n = inp.edges.length;
  const edges = inp.edges.slice();
  let roads = inp.roads.slice();
  if (kind === 'road') {
    const prev = edges[(i - 1 + n) % n], next = edges[(i + 1) % n];
    const join = prev.kind === 'road' ? prev.roadId : next.kind === 'road' ? next.roadId : undefined;
    if (join) edges[i] = { kind: 'road', roadId: join };
    else {
      const id = newRoadId(inp);
      roads.push({ id, width: guessWidth ?? 8, isPublic: true, continues: true, widthIsGuess: true });
      edges[i] = { kind: 'road', roadId: id };
    }
  } else if (kind === 'water') edges[i] = { kind: 'water', water: { width: 10, lakeOrSea: false } };
  else edges[i] = { kind: 'neighbour' };
  return cleanRoads({ ...inp, edges, roads });
}

/** Explicitly start a separate road at edge i (only at the end of a run, so roads stay contiguous). */
export function splitRoadAt(inp: Input, i: number): Input | null {
  const n = inp.edges.length;
  const e = inp.edges[i];
  if (e.kind !== 'road') return null;
  const prev = inp.edges[(i - 1 + n) % n], next = inp.edges[(i + 1) % n];
  const atStart = !(prev.kind === 'road' && prev.roadId === e.roadId);
  const atEnd = !(next.kind === 'road' && next.roadId === e.roadId);
  if (atStart && atEnd) return null; // already alone
  if (!atStart && !atEnd) return null; // would split a road in the middle
  const old = inp.roads.find((r) => r.id === e.roadId)!;
  const id = newRoadId(inp);
  const edges = inp.edges.slice();
  edges[i] = { kind: 'road', roadId: id };
  return cleanRoads({ ...inp, edges, roads: [...inp.roads, { ...old, id }] });
}

export function updateRoad(inp: Input, id: string, patch: Partial<Road>): Input {
  return { ...inp, roads: inp.roads.map((r) => (r.id === id ? { ...r, ...patch } : r)) };
}

export function updateEdge(inp: Input, i: number, tag: EdgeTag): Input {
  const edges = inp.edges.slice();
  edges[i] = tag;
  return cleanRoads({ ...inp, edges });
}

/** Road-class width guesses (right-of-way, metres). Labelled "guess" in the UI. */
export const ROAD_CLASS_WIDTH: Record<string, number> = {
  motorway: 40, trunk: 30, primary: 24, secondary: 20, tertiary: 12, minor: 8, service: 6, track: 4,
};

// ---------- URL ----------

interface Packed {
  v: 1;
  p: [number, number][];
  e: (string | [string, number, number])[];
  r: [string, number, number, number, number][];
  u: string;
  k: string;
  t: number;
  z: number;
  a?: Partial<Assumptions>;
}

const r7 = (x: number) => Math.round(x * 1e7) / 1e7;

export function pack(inp: Input): string {
  const a: Partial<Assumptions> = {};
  for (const k of Object.keys(DEFAULT_ASSUMPTIONS) as (keyof Assumptions)[])
    if (JSON.stringify(inp.assumptions[k]) !== JSON.stringify(DEFAULT_ASSUMPTIONS[k])) (a as Record<string, unknown>)[k] = inp.assumptions[k];
  const p: Packed = {
    v: 1,
    p: inp.plot.map((q) => [r7(q.lng), r7(q.lat)]),
    e: inp.edges.map((e) => (e.kind === 'road' ? e.roadId! : e.kind === 'water' ? ['w', e.water?.width ?? 10, e.water?.lakeOrSea ? 1 : 0] : 'n')),
    r: inp.roads.map((r) => [r.id, r.width, r.isPublic ? 1 : 0, r.continues ? 1 : 0, r.widthIsGuess ? 1 : 0]),
    u: inp.use,
    k: inp.retailKind,
    t: inp.transit ? 1 : 0,
    z: inp.zoneConfirmed ? 1 : 0,
  };
  if (Object.keys(a).length) p.a = a;
  return btoa(unescape(encodeURIComponent(JSON.stringify(p)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unpack(s: string): Input | null {
  try {
    const json = decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
    const p = JSON.parse(json) as Packed;
    if (p.v !== 1 || !Array.isArray(p.p)) return null;
    const edges: EdgeTag[] = p.e.map((e) =>
      e === 'n' ? { kind: 'neighbour' } : Array.isArray(e) ? { kind: 'water', water: { width: Number(e[1]), lakeOrSea: !!e[2] } } : { kind: 'road', roadId: e },
    );
    const inp: Input = {
      plot: p.p.map(([lng, lat]) => ({ lng: Number(lng), lat: Number(lat) })),
      edges,
      roads: p.r.map(([id, w, pub, cont, guess]) => ({ id, width: Number(w), isPublic: !!pub, continues: !!cont, widthIsGuess: !!guess })),
      use: (['condo', 'office', 'hotel', 'retail'].includes(p.u) ? p.u : 'condo') as Input['use'],
      retailKind: p.k === 'single_occupier' ? 'single_occupier' : 'shopping_centre',
      transit: !!p.t,
      zoneConfirmed: !!p.z,
      assumptions: { ...DEFAULT_ASSUMPTIONS, ...(p.a ?? {}) },
    };
    if (inp.edges.length !== inp.plot.length) return null;
    return cleanRoads(inp);
  } catch {
    return null;
  }
}

// ---------- demo plot ----------

/** Junction of Soi Thonglor 23 with Thonglor Road (Sukhumvit 55), in ย.9-19, and a point west along the soi. */
const SOI_EAST: LngLat = { lng: 100.58379, lat: 13.7376 };
const SOI_WEST: LngLat = { lng: 100.58224, lat: 13.73809 };

export function demoInput(): Input {
  const proj = makeProjection(SOI_EAST);
  const w = proj.toLocal(SOI_WEST);
  const L = Math.hypot(w.x, w.y);
  const u = { x: w.x / L, y: w.y / L }; // along the soi, westward
  const s = { x: -u.y, y: u.x }; // south side of the soi (u points west-north-west)
  const half = 4; // half of a guessed 8 m soi
  const at = (t: number, d: number) => proj.toLngLat({ x: u.x * t + s.x * (half + d), y: u.y * t + s.y * (half + d) });
  const plot = [at(28, 0), at(72, 0), at(76, 36), at(62, 55), at(26, 49)];
  let inp = setPlot(emptyInput(), plot);
  inp = setEdgeKind(inp, 0, 'road', 8);
  inp = { ...inp, zoneConfirmed: true };
  return inp;
}

export const DEMO_CENTER: LngLat = { lng: 100.5831, lat: 13.7372 };
