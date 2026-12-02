import type { Site } from '../src/geometry/envelope';
import type { Ring } from '../src/geometry/clip';
import type { EdgeTag, Road } from '../src/rules/types';

export const road = (width: number, extra: Partial<Road> = {}): Road => ({
  id: 'r1', width, isPublic: true, continues: true, ...extra,
});

/** Site with edges tagged by index; untagged edges are neighbours. */
export function site(ring: Ring, roads: Road[], roadEdges: Record<number, string>): Site {
  const tags: EdgeTag[] = ring.map((_, i) =>
    roadEdges[i] ? { kind: 'road', roadId: roadEdges[i] } : { kind: 'neighbour' },
  );
  return { ring, tags, roads };
}

/** Rectangle R: 40 m (south edge 0 = road) x 50 m. */
export const R: Ring = [
  { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 50 }, { x: 0, y: 50 },
];
export const siteR = (W: number) => site(R, [road(W)], { 0: 'r1' });
