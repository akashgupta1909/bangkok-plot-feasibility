// MapLibre controller: base map, plot drawing and editing, edge picking, zoning overlay, context buildings,
// envelope and design extrusions. All 3D is MapLibre fill-extrusion, so design and context share one camera.
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MLMap, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import mlWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

maplibregl.setWorkerUrl(mlWorkerUrl);
import { offset, pieces, difference, intersect, type Region } from '../geometry/clip';
import { makeProjection, type LngLat, type Projection } from '../geometry/plot';
import type { EdgeTag } from '../rules/types';
import type { Envelope, Output } from '../engine/types';
import type { Design } from '../design/types';
import { ROAD_CLASS_WIDTH } from './state';

type FC = GeoJSON.FeatureCollection;
const fc = (features: GeoJSON.Feature[] = []): FC => ({ type: 'FeatureCollection', features });

export interface MapCallbacks {
  onMove(plot: LngLat[], final: boolean): void;
  onInsert(edge: number, p: LngLat): void;
  onDelete(vertex: number): void;
  onDrawn(plot: LngLat[]): void;
  onEdgeSelect(edge: number | null): void;
  onStatus(msg: string | null): void;
  onReady(): void;
}

export interface ViewOptions {
  band: Envelope['band'];
  design: Design | null;
  showEnvelope: boolean;
  /** Envelope computed without some rules, to highlight the difference. */
  previewEnvelope: Envelope | null;
}

const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const ZONING_TILES =
  'https://ms.longdo.com/mapproxy/service?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=bangkok_city_plan_2556&STYLES=&FORMAT=image/png&TRANSPARENT=true&SRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256';

const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef0f2' } }],
};

export const EDGE_COLORS: Record<EdgeTag['kind'], string> = { road: '#e0a100', neighbour: '#6b7280', water: '#2b8fd6' };

const USE_COLORS: Record<string, string> = {
  condo: '#f3efe6', office: '#e6eef5', hotel: '#f2e9f1', retail: '#f6ede0', parking: '#b9bec5', lobby: '#d8d2c4',
};

function regionToGeometry(r: Region, proj: Projection): GeoJSON.MultiPolygon {
  const polys = pieces(r).map((piece) =>
    piece.map((ring) => {
      const coords = ring.map((p) => {
        const q = proj.toLngLat(p);
        return [q.lng, q.lat];
      });
      coords.push(coords[0]);
      return coords;
    }),
  );
  return { type: 'MultiPolygon', coordinates: polys };
}

async function loadStyle(): Promise<{ style: StyleSpecification | string; offline: boolean }> {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const res = await fetch(STYLE_URL, { signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok) throw new Error(String(res.status));
    const style = (await res.json()) as StyleSpecification;
    // our own 3D buildings replace the style's flat ones
    style.layers = style.layers.filter((l) => !('source-layer' in l && l['source-layer'] === 'building'));
    return { style, offline: false };
  } catch {
    return { style: FALLBACK_STYLE, offline: true };
  }
}

export class MapView {
  map!: MLMap;
  private cb: MapCallbacks;
  private plot: LngLat[] = [];
  private edges: EdgeTag[] = [];
  private selectedEdge: number | null = null;
  private drawing = false;
  private draft: LngLat[] = [];
  private dragging: { kind: 'vertex'; i: number } | null = null;
  private dragFrame = 0;
  private ready = false;
  private offline = false;
  private contextTimer = 0;
  private lastResult: Output | null = null;
  private lastView: ViewOptions | null = null;

  constructor(private el: HTMLElement, cb: MapCallbacks, private center: LngLat) {
    this.cb = cb;
  }

  async init() {
    const { style, offline } = await loadStyle();
    this.offline = offline;
    this.map = new maplibregl.Map({
      container: this.el,
      style,
      center: [this.center.lng, this.center.lat],
      zoom: 17.2,
      pitch: 55,
      bearing: -20,
      maxPitch: 80,
      attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true },
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    this.map.on('error', (e) => {
      const msg = String((e as unknown as { error?: { message?: string } }).error?.message ?? '');
      if (/tile|fetch|Failed|NetworkError|load/i.test(msg)) this.cb.onStatus('Some map tiles did not load. Drawing and results still work.');
    });
    this.map.on('load', () => {
      this.addLayers();
      this.bindEvents();
      this.ready = true;
      if (this.offline) this.cb.onStatus('Map tiles unavailable (offline?). Drawing and results still work; no context buildings.');
      this.render();
      this.cb.onReady();
      this.map.on('sourcedata', (e) => {
        if (e.sourceId !== 'openmaptiles' || !e.isSourceLoaded) return;
        clearTimeout(this.contextTimer);
        this.contextTimer = window.setTimeout(() => this.refreshContext(), 300);
      });
    });
  }

  private addLayers() {
    const m = this.map;
    const empty = { type: 'geojson' as const, data: fc() };
    m.addSource('zoning', {
      type: 'raster', tiles: [ZONING_TILES], tileSize: 256, minzoom: 10, maxzoom: 19,
      attribution: 'Zoning overlay: <a href="https://map.longdo.com" target="_blank">Longdo Map</a> (Bangkok city plan 2556), display only, unconfirmed',
    });
    m.addLayer({ id: 'zoning', type: 'raster', source: 'zoning', paint: { 'raster-opacity': 0.45 }, layout: { visibility: 'none' } });

    for (const id of ['plot', 'edges', 'vertices', 'mids', 'draft', 'ground', 'firelane', 'permeable', 'envelope', 'preview', 'design', 'strip'])
      m.addSource(id, empty);

    m.addLayer({ id: 'plot-fill', type: 'fill', source: 'plot', paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.55 } });
    m.addLayer({ id: 'permeable', type: 'fill', source: 'permeable', paint: { 'fill-color': '#7cb36b', 'fill-opacity': 0.55 } });
    m.addLayer({ id: 'firelane', type: 'fill', source: 'firelane', paint: { 'fill-color': '#d9534f', 'fill-opacity': 0.18 } });
    m.addLayer({ id: 'strip', type: 'line', source: 'strip', paint: { 'line-color': '#d9534f', 'line-width': 1.5, 'line-dasharray': [1, 1] } });
    m.addLayer({ id: 'ground', type: 'line', source: 'ground', paint: { 'line-color': '#1f6feb', 'line-width': 1.5, 'line-dasharray': [3, 2] } });

    m.addSource('context', empty);
    if (!this.offline && m.getSource('openmaptiles')) {
      // invisible layer so the worker parses building features; the visible ones come from 'context'
      m.addLayer({ id: 'ctx-src', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14, paint: { 'fill-opacity': 0 } });
    }
    m.addLayer({
      id: 'ctx-buildings', type: 'fill-extrusion', source: 'context',
      paint: {
        'fill-extrusion-color': '#d4d2cc',
        'fill-extrusion-height': ['get', 'h'],
        'fill-extrusion-base': ['get', 'b'],
        'fill-extrusion-opacity': 0.92,
      },
    });
    m.addLayer({ id: 'edges', type: 'line', source: 'edges', layout: { 'line-cap': 'round' }, paint: {
      'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'sel'], 7, 4],
    } });
    m.addLayer({ id: 'edges-hit', type: 'line', source: 'edges', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 18 } });
    if (!this.offline)
      m.addLayer({ id: 'edge-labels', type: 'symbol', source: 'edges', layout: {
        'symbol-placement': 'line-center', 'text-field': ['get', 'label'], 'text-size': 11, 'text-font': ['Noto Sans Regular'],
        'text-offset': [0, -1], 'text-allow-overlap': true,
      }, paint: { 'text-color': '#222', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });

    m.addLayer({ id: 'design', type: 'fill-extrusion', source: 'design', paint: {
      'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-opacity': 1,
      'fill-extrusion-vertical-gradient': true,
    } });
    m.addLayer({ id: 'envelope', type: 'fill-extrusion', source: 'envelope', paint: {
      'fill-extrusion-color': '#3b82f6', 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-opacity': 0.16,
    } });
    m.addLayer({ id: 'preview', type: 'fill-extrusion', source: 'preview', paint: {
      'fill-extrusion-color': '#f59e0b', 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-opacity': 0.35,
    } });

    m.addLayer({ id: 'draft', type: 'line', source: 'draft', paint: { 'line-color': '#111', 'line-width': 2, 'line-dasharray': [2, 1] } });
    m.addLayer({ id: 'mids', type: 'circle', source: 'mids', paint: {
      'circle-radius': 4, 'circle-color': '#fff', 'circle-stroke-color': '#555', 'circle-stroke-width': 1, 'circle-opacity': 0.8,
    } });
    m.addLayer({ id: 'vertices', type: 'circle', source: 'vertices', paint: {
      'circle-radius': 6, 'circle-color': '#111', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
    } });
  }

  private bindEvents() {
    const m = this.map;
    const cv = m.getCanvas();
    m.on('mouseenter', 'vertices', () => !this.drawing && (cv.style.cursor = 'move'));
    m.on('mouseleave', 'vertices', () => !this.drawing && (cv.style.cursor = ''));
    m.on('mouseenter', 'mids', () => !this.drawing && (cv.style.cursor = 'copy'));
    m.on('mouseleave', 'mids', () => !this.drawing && (cv.style.cursor = ''));
    m.on('mouseenter', 'edges-hit', () => !this.drawing && !this.dragging && (cv.style.cursor = 'pointer'));
    m.on('mouseleave', 'edges-hit', () => !this.drawing && !this.dragging && (cv.style.cursor = ''));

    m.on('mousedown', 'vertices', (e) => {
      if (this.drawing || e.originalEvent.button !== 0) return;
      const i = Number(e.features?.[0]?.properties?.i);
      if (e.originalEvent.altKey) {
        this.cb.onDelete(i);
        return;
      }
      e.preventDefault();
      this.dragging = { kind: 'vertex', i };
      m.dragPan.disable();
    });
    m.on('contextmenu', 'vertices', (e) => {
      if (this.drawing) return;
      e.preventDefault();
      this.cb.onDelete(Number(e.features?.[0]?.properties?.i));
    });
    m.on('mousedown', 'mids', (e) => {
      if (this.drawing || e.originalEvent.button !== 0) return;
      e.preventDefault();
      const edge = Number(e.features?.[0]?.properties?.edge);
      this.cb.onInsert(edge, { lng: e.lngLat.lng, lat: e.lngLat.lat });
      this.dragging = { kind: 'vertex', i: edge + 1 };
      m.dragPan.disable();
    });
    m.on('mousemove', (e) => {
      if (this.drawing) {
        this.renderDraft({ lng: e.lngLat.lng, lat: e.lngLat.lat });
        return;
      }
      if (!this.dragging) return;
      const p = { lng: e.lngLat.lng, lat: e.lngLat.lat };
      this.plot = this.plot.slice();
      this.plot[this.dragging.i] = p;
      this.renderPlot();
      if (!this.dragFrame)
        this.dragFrame = requestAnimationFrame(() => {
          this.dragFrame = 0;
          this.cb.onMove(this.plot, false);
        });
    });
    const endDrag = () => {
      if (!this.dragging) return;
      this.dragging = null;
      m.dragPan.enable();
      if (this.dragFrame) cancelAnimationFrame(this.dragFrame), (this.dragFrame = 0);
      this.cb.onMove(this.plot, true);
    };
    m.on('mouseup', endDrag);
    cv.addEventListener('mouseleave', endDrag);

    m.on('click', (e) => {
      if (this.drawing) {
        const p = { lng: e.lngLat.lng, lat: e.lngLat.lat };
        if (this.draft.length >= 3) {
          const first = m.project([this.draft[0].lng, this.draft[0].lat]);
          if (Math.hypot(first.x - e.point.x, first.y - e.point.y) < 12) return this.finishDraw();
        }
        this.draft.push(p);
        this.renderDraft(p);
        return;
      }
      const hit = m.queryRenderedFeatures(e.point, { layers: ['vertices', 'mids'] });
      if (hit.length) return;
      const edge = m.queryRenderedFeatures(e.point, { layers: ['edges-hit'] })[0];
      this.cb.onEdgeSelect(edge ? Number(edge.properties?.i) : null);
    });
    m.on('dblclick', (e) => {
      if (!this.drawing) return;
      e.preventDefault();
      this.finishDraw();
    });
    window.addEventListener('keydown', (e) => {
      if (!this.drawing) return;
      if (e.key === 'Escape') this.cancelDraw();
      if (e.key === 'Enter') this.finishDraw();
      if (e.key === 'Backspace' && this.draft.length) {
        this.draft.pop();
        this.renderDraft(null);
      }
    });
  }

  // ---------- drawing ----------

  startDraw() {
    this.drawing = true;
    this.draft = [];
    this.map.doubleClickZoom.disable();
    this.map.getCanvas().style.cursor = 'crosshair';
    this.renderDraft(null);
    this.cb.onStatus('Click the plot corners. Click the first corner, double-click or press Enter to finish; Esc cancels.');
  }

  cancelDraw() {
    this.drawing = false;
    this.draft = [];
    this.map.doubleClickZoom.enable();
    this.map.getCanvas().style.cursor = '';
    this.renderDraft(null);
    this.cb.onStatus(null);
  }

  private finishDraw() {
    // a double-click adds the same point twice
    const pts = this.draft.filter((p, i, a) => i === 0 || Math.hypot(p.lng - a[i - 1].lng, p.lat - a[i - 1].lat) > 1e-7);
    if (pts.length < 3) return;
    this.cancelDraw();
    this.cb.onDrawn(pts);
  }

  isDrawing() {
    return this.drawing;
  }

  private renderDraft(cursor: LngLat | null) {
    const pts = cursor ? [...this.draft, cursor] : this.draft;
    const src = this.map.getSource('draft') as GeoJSONSource | undefined;
    src?.setData(fc(pts.length >= 2 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map((p) => [p.lng, p.lat]) } }] : []));
    (this.map.getSource('vertices') as GeoJSONSource | undefined)?.setData(fc(this.draft.map((p, i) => ({
      type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
    }))));
  }

  // ---------- inputs ----------

  setPlot(plot: LngLat[], edges: EdgeTag[], selectedEdge: number | null, roadWidths: Record<string, number>) {
    if (this.dragging) return; // the drag owns the geometry until mouseup
    this.plot = plot;
    this.edges = edges;
    this.selectedEdge = selectedEdge;
    this.roadWidths = roadWidths;
    if (this.ready && !this.drawing) this.renderPlot();
  }
  private roadWidths: Record<string, number> = {};

  private renderPlot() {
    const n = this.plot.length;
    const c = (p: LngLat) => [p.lng, p.lat];
    const proj = n ? makeProjection(this.plot[0]) : null;
    const lenOf = (a: LngLat, b: LngLat) => {
      const p = proj!.toLocal(a), q = proj!.toLocal(b);
      return Math.hypot(q.x - p.x, q.y - p.y);
    };
    (this.map.getSource('plot') as GeoJSONSource).setData(fc(n >= 3 ? [{
      type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...this.plot.map(c), c(this.plot[0])]] },
    }] : []));
    (this.map.getSource('edges') as GeoJSONSource).setData(fc(this.plot.map((p, i) => {
      const q = this.plot[(i + 1) % n];
      const t = this.edges[i] ?? { kind: 'neighbour' };
      const L = lenOf(p, q);
      const label = `${i + 1} · ${L.toFixed(1)} m${t.kind === 'road' ? ` · road ${this.roadWidths[t.roadId ?? ''] ?? '?'} m` : t.kind === 'water' ? ' · water' : ''}`;
      return { type: 'Feature', properties: { i, color: EDGE_COLORS[t.kind], sel: i === this.selectedEdge, label }, geometry: { type: 'LineString', coordinates: [c(p), c(q)] } };
    })));
    (this.map.getSource('vertices') as GeoJSONSource).setData(fc(this.plot.map((p, i) => ({
      type: 'Feature', properties: { i }, geometry: { type: 'Point', coordinates: c(p) },
    }))));
    (this.map.getSource('mids') as GeoJSONSource).setData(fc(n >= 3 ? this.plot.map((p, i) => {
      const q = this.plot[(i + 1) % n];
      return { type: 'Feature', properties: { edge: i }, geometry: { type: 'Point', coordinates: [(p.lng + q.lng) / 2, (p.lat + q.lat) / 2] } };
    }) : []));
  }

  // ---------- results ----------

  setResult(result: Output | null, view: ViewOptions) {
    this.lastResult = result;
    this.lastView = view;
    if (this.ready) this.render();
  }

  private render() {
    const r = this.lastResult, v = this.lastView;
    this.renderPlot();
    const set = (id: string, data: FC) => (this.map.getSource(id) as GeoJSONSource).setData(data);
    if (!r || !v) {
      for (const id of ['ground', 'firelane', 'permeable', 'envelope', 'preview', 'design', 'strip']) set(id, fc());
      return;
    }
    const proj = makeProjection(r.origin);
    const geom = (reg: Region) => regionToGeometry(reg, proj);
    const env = r.envelopes.find((e) => e.band === v.band);
    set('ground', fc(env ? [{ type: 'Feature', properties: {}, geometry: geom(env.groundBuildable) }] : []));
    set('envelope', fc(v.showEnvelope && env ? env.floors.map((f) => ({
      type: 'Feature', properties: { base: f.base, top: f.top }, geometry: geom(f.region),
    })) : []));
    set('preview', fc(v.previewEnvelope && env ? v.previewEnvelope.floors.map((f, i) => {
      const own = env.floors[i]?.region ?? [];
      return { type: 'Feature', properties: { base: f.base, top: f.top }, geometry: geom(difference(f.region, own)) };
    }) : []));
    const d = v.design;
    set('firelane', fc(d && d.fireLanes.length ? [{ type: 'Feature', properties: {}, geometry: geom(d.fireLanes) }] : []));
    set('permeable', fc(d ? [{ type: 'Feature', properties: {}, geometry: geom(d.permeableRegion) }] : []));
    set('strip', fc(d && d.accessStrips.length ? [{ type: 'Feature', properties: {}, geometry: geom(d.accessStrips) }] : []));
    set('design', fc(d ? designFeatures(d, geom) : []));
    this.refreshContext();
  }

  /**
   * Context buildings within ~350 m of the plot, one feature per building (tiles merge buildings of equal height
   * into one multipolygon), minus those overlapping the plot.
   */
  private refreshContext() {
    const r = this.lastResult;
    if (!this.ready || !this.map.getLayer('ctx-src')) return;
    const src = this.map.getSource('context') as GeoJSONSource;
    if (!r) {
      src.setData(fc());
      return;
    }
    const proj = makeProjection(r.origin);
    const plot: Region = [r.ring];
    const seen = new Set<string>();
    const out: GeoJSON.Feature[] = [];
    for (const f of this.map.querySourceFeatures('openmaptiles', { sourceLayer: 'building' })) {
      const g = f.geometry;
      const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as number[][][][];
      const h = Number(f.properties?.render_height ?? 5), b = Number(f.properties?.render_min_height ?? 0);
      for (const poly of polys) {
        const outer = poly[0];
        if (!outer || outer.length < 4) continue;
        const ring = outer.map(([lng, lat]) => proj.toLocal({ lng, lat }));
        let cx = 0, cy = 0;
        for (const p of ring) (cx += p.x), (cy += p.y);
        cx /= ring.length;
        cy /= ring.length;
        if (Math.hypot(cx, cy) > 350) continue;
        const key = `${h}:${Math.round(cx)}:${Math.round(cy)}:${ring.length}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (bboxOverlap(ring, r.ring) && Math.abs(intersect([ring], plot).reduce((s, x) => s + ringAreaQuick(x), 0)) > 1) continue;
        out.push({ type: 'Feature', properties: { h, b }, geometry: { type: 'Polygon', coordinates: poly } });
      }
    }
    src.setData(fc(out));
  }

  setZoning(on: boolean) {
    if (this.ready) this.map.setLayoutProperty('zoning', 'visibility', on ? 'visible' : 'none');
  }

  flyToPlot(plot: LngLat[]) {
    if (!plot.length) return;
    const b = new maplibregl.LngLatBounds();
    for (const p of plot) b.extend([p.lng, p.lat]);
    this.map.fitBounds(b, { padding: 140, pitch: 55, bearing: -20, maxZoom: 18, duration: 800 });
  }

  /** Guess the right-of-way from the nearest mapped road to an edge. */
  guessRoad(a: LngLat, b: LngLat): { width: number; cls: string; name?: string } | null {
    if (!this.ready || !this.map.getSource('openmaptiles')) return null;
    const proj = makeProjection(a);
    const pa = proj.toLocal(a), pb = proj.toLocal(b);
    const mid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
    const ex = pb.x - pa.x, ey = pb.y - pa.y, el = Math.hypot(ex, ey) || 1;
    let best: { d: number; cls: string; name?: string } | null = null;
    for (const f of this.map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
      const cls = String(f.properties?.class ?? '');
      if (!(cls in ROAD_CLASS_WIDTH)) continue;
      const g = f.geometry;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      for (const line of lines)
        for (let i = 0; i + 1 < line.length; i++) {
          const p = proj.toLocal({ lng: line[i][0], lat: line[i][1] }), q = proj.toLocal({ lng: line[i + 1][0], lat: line[i + 1][1] });
          const dx = q.x - p.x, dy = q.y - p.y, l2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((mid.x - p.x) * dx + (mid.y - p.y) * dy) / l2));
          const d = Math.hypot(p.x + t * dx - mid.x, p.y + t * dy - mid.y);
          const par = Math.abs((dx * ex + dy * ey) / (Math.sqrt(l2) * el)); // roughly parallel
          if (d < 35 && par > 0.7 && (!best || d < best.d)) best = { d, cls, name: f.properties?.name as string | undefined };
        }
    }
    return best ? { width: ROAD_CLASS_WIDTH[best.cls], cls: best.cls, name: best.name } : null;
  }

  resize() {
    this.map?.resize();
  }
}

function bboxOverlap(a: { x: number; y: number }[], b: { x: number; y: number }[]) {
  const bb = (r: { x: number; y: number }[]) => r.reduce((m, p) => [Math.min(m[0], p.x), Math.min(m[1], p.y), Math.max(m[2], p.x), Math.max(m[3], p.y)], [Infinity, Infinity, -Infinity, -Infinity]);
  const A = bb(a), B = bb(b);
  return A[0] <= B[2] && B[0] <= A[2] && A[1] <= B[3] && B[1] <= A[3];
}

function ringAreaQuick(r: { x: number; y: number }[]) {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Extrusion features for a design: floor slabs with a visible floor line, balconies, podium, parapet, core. */
function designFeatures(d: Design, geom: (r: Region) => GeoJSON.MultiPolygon): GeoJSON.Feature[] {
  const out: GeoJSON.Feature[] = [];
  const F = (r: Region, base: number, top: number, color: string) => {
    if (r.length) out.push({ type: 'Feature', properties: { base, top, color }, geometry: geom(r) });
  };
  for (const b of d.buildings) {
    for (const f of b.floors) {
      if (f.storey < 1) continue;
      const podium = f.storey <= b.podiumStoreys;
      const color = f.storey === 1 ? '#cfc6b3' : podium ? '#a9b4c2' : USE_COLORS[f.use] ?? '#eee';
      const core = difference(f.region, f.balcony);
      F(core, f.base, f.top - 0.12, color);
      F(f.balcony, f.base, f.base + 1.1, '#9aa6ae'); // balcony slab and balustrade
      F(f.balcony, f.top - 0.12, f.top - 0.1, '#9aa6ae');
      // floor line: a thin band at the slab edge
      const outer = offset(f.region, 0.05, 'miter');
      F(difference(outer, offset(f.region, -0.4, 'miter')), f.top - 0.12, f.top, '#6f7780');
      if (f === b.floors[b.floors.length - 1]) F(f.region, f.top - 0.12, f.top, '#c9cdd1'); // roof slab
    }
    const roofFloor = b.floors[b.floors.length - 1];
    if (roofFloor) {
      const ring = difference(roofFloor.region, offset(roofFloor.region, -0.25, 'miter'));
      F(ring, b.roof, b.roof + b.parapet, '#8c939b');
      F(b.core.region, b.roof, b.roof + b.core.height, '#5b636b');
    }
  }
  return out;
}
