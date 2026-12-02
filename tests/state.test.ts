// UI input editing: tags stay aligned with edges, roads stay contiguous (T11), URL round-trips.
import { describe, it, expect } from 'vitest';
import { deleteVertex, demoInput, emptyInput, insertVertex, pack, setEdgeKind, setPlot, splitRoadAt, unpack } from '../src/ui/state';

const square = () => setPlot(emptyInput(), [
  { lng: 100.58, lat: 13.73 }, { lng: 100.5804, lat: 13.73 }, { lng: 100.5804, lat: 13.7304 }, { lng: 100.58, lat: 13.7304 },
]);

describe('edge tags follow vertex edits', () => {
  it('inserting a corner splits the edge and both halves keep its tag', () => {
    let s = setEdgeKind(square(), 0, 'road', 12);
    s = insertVertex(s, 0, { lng: 100.5802, lat: 13.73 });
    expect(s.plot).toHaveLength(5);
    expect(s.edges.map((e) => e.kind)).toEqual(['road', 'road', 'neighbour', 'neighbour', 'neighbour']);
    expect(s.edges[0].roadId).toBe(s.edges[1].roadId);
  });
  it('deleting a corner merges two edges and keeps the earlier tag', () => {
    let s = setEdgeKind(square(), 1, 'water');
    s = deleteVertex(s, 2); // edges 1 (water) and 2 merge
    expect(s.edges.map((e) => e.kind)).toEqual(['neighbour', 'water', 'neighbour']);
    expect(deleteVertex(s, 0).plot).toHaveLength(3); // never below 3 corners
  });
});

describe('T11: roads are contiguous groups', () => {
  it('a road edge next to another joins the same road', () => {
    let s = setEdgeKind(square(), 0, 'road', 8);
    s = setEdgeKind(s, 1, 'road', 20);
    expect(s.roads).toHaveLength(1);
    expect(s.edges[0].roadId).toBe(s.edges[1].roadId);
  });
  it('splitting is explicit and only at the end of a run', () => {
    let s = setEdgeKind(square(), 0, 'road');
    s = setEdgeKind(s, 1, 'road');
    s = setEdgeKind(s, 2, 'road');
    expect(splitRoadAt(s, 1)).toBeNull(); // middle edge: would leave the road in two pieces
    const t = splitRoadAt(s, 2)!;
    expect(t.roads).toHaveLength(2);
    expect(t.edges[2].roadId).not.toBe(t.edges[1].roadId);
  });
  it('unused roads are dropped', () => {
    let s = setEdgeKind(square(), 0, 'road');
    s = setEdgeKind(s, 0, 'neighbour');
    expect(s.roads).toHaveLength(0);
  });
});

describe('URL', () => {
  it('round-trips the inputs', () => {
    const d = { ...demoInput(), use: 'hotel' as const, transit: true, assumptions: { ...demoInput().assumptions, parapet: 1.5 } };
    const u = unpack(pack(d))!;
    expect(u.edges).toEqual(d.edges);
    expect(u.roads).toEqual(d.roads);
    expect(u.use).toBe('hotel');
    expect(u.transit).toBe(true);
    expect(u.assumptions.parapet).toBe(1.5);
    expect(u.plot[0].lng).toBeCloseTo(d.plot[0].lng, 7);
  });
  it('rejects garbage', () => {
    expect(unpack('not-base64!!')).toBeNull();
    expect(unpack(btoa('{"v":2}'))).toBeNull();
  });
});
