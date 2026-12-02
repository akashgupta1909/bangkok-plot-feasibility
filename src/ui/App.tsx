import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Envelope, Input, Output, Result } from '../engine/types';
import type { Band, PreviewRule } from '../geometry/envelope';
import type { Design } from '../design/types';
import type { Assumptions, EdgeKind, UseType } from '../rules/types';
import { EngineClient } from './engineClient';
import { MapView, EDGE_COLORS } from './mapView';
import {
  DEMO_CENTER, deleteVertex, demoInput, emptyInput, insertVertex, moveVertex, pack, setEdgeKind, setPlot,
  splitRoadAt, unpack, updateEdge, updateRoad,
} from './state';
import { DesignPanel } from './DesignPanel';

const BAND_LABEL: Record<Band, string> = {
  h9: 'Up to 9 m', h15: '9-15 m', h23: 'Low-rise < 23 m', strict: 'High-rise / 10,000 m²+',
};
const USE_LABEL: Record<UseType, string> = { condo: 'Condominium', office: 'Office', hotel: 'Hotel', retail: 'Retail' };

const fmt = (n: number, d = 0) => n.toLocaleString('en', { maximumFractionDigits: d, minimumFractionDigits: d });

function initialInput(): Input {
  const h = location.hash.slice(1);
  if (h) {
    const u = unpack(h);
    if (u) return u;
  }
  return demoInput();
}

export function App() {
  const [input, setInput] = useState<Input>(initialInput);
  const [result, setResult] = useState<Result | null>(null);
  const [coarse, setCoarse] = useState(false);
  const [selEdge, setSelEdge] = useState<number | null>(null);
  const [selDesign, setSelDesign] = useState<string | null>(null);
  const [bandChoice, setBandChoice] = useState<Band | 'auto'>('auto');
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [zoning, setZoning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [previewOff, setPreviewOff] = useState<PreviewRule[]>([]);
  const [legendOpen, setLegendOpen] = useState(() => window.innerWidth > 1500);
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapView | null>(null);
  const engineRef = useRef<EngineClient | null>(null);
  const inputRef = useRef(input);
  inputRef.current = input;
  const lastOk = useRef<Output | null>(null);
  const bandRef = useRef<Band>('h23');
  const bandChoiceKey = () => (previewOff.length ? bandRef.current : '');

  // engine
  useEffect(() => {
    engineRef.current = new EngineClient((r, c) => {
      setResult(r);
      setCoarse(c);
      if (r.ok) lastOk.current = r;
    });
  }, []);

  // map
  useEffect(() => {
    if (!mapEl.current) return;
    const center = input.plot[0] ?? DEMO_CENTER;
    const mv = new MapView(mapEl.current, {
      onMove: (plot, final) => {
        const next = { ...inputRef.current, plot };
        setInput(next);
        engineRef.current?.request(next, !final);
      },
      onInsert: (edge, p) => setInput((i) => insertVertex(i, edge, p)),
      onDelete: (v) => setInput((i) => deleteVertex(i, v)),
      onDrawn: (plot) => {
        setDrawing(false);
        setSelEdge(0);
        setInput((i) => setPlot(i, plot));
        setStatus('Plot drawn. Now tag the edges: click an edge on the map or in the list, then choose road, neighbour or water.');
      },
      onEdgeSelect: (e) => setSelEdge(e),
      onStatus: setStatus,
      onReady: () => {
        mv.setPlot(inputRef.current.plot, inputRef.current.edges, null, roadWidths(inputRef.current));
      },
    }, center);
    mapRef.current = mv;
    if (import.meta.env.DEV) (window as unknown as { __mv: MapView }).__mv = mv;
    void mv.init();
  }, []);

  // recompute on every input change (final quality); drags send coarse requests themselves
  useEffect(() => {
    engineRef.current?.request(previewOff.length ? { ...input, preview: { band: bandRef.current, off: previewOff } } : input, false);
    const h = input.plot.length ? '#' + pack(input) : '';
    history.replaceState(null, '', location.pathname + location.search + h);
  }, [input, previewOff, bandChoiceKey()]);

  useEffect(() => {
    mapRef.current?.setPlot(input.plot, input.edges, selEdge, roadWidths(input));
  }, [input, selEdge]);

  const out = result && result.ok ? result : null;
  const shown = out ?? null;

  // design selection: keep the chosen one if still present
  const design: Design | null = useMemo(() => {
    if (!shown || !shown.designs.length) return null;
    return shown.designs.find((d) => d.id === selDesign) ?? shown.designs[0];
  }, [shown, selDesign]);

  const band: Band = bandChoice !== 'auto' ? bandChoice : design?.band ?? 'h23';
  bandRef.current = band;

  useEffect(() => {
    mapRef.current?.setResult(shown, { band, design, showEnvelope, previewEnvelope: previewOff.length && shown?.previewEnvelope?.band === band ? shown.previewEnvelope : null });
  }, [shown, band, design, showEnvelope, previewOff]);

  useEffect(() => mapRef.current?.setZoning(zoning), [zoning]);

  const change = (f: (i: Input) => Input) => setInput((i) => f(i));

  const startDraw = () => {
    setDrawing(true);
    setSelEdge(null);
    mapRef.current?.startDraw();
  };
  const loadDemo = () => {
    const d = demoInput();
    setInput(d);
    setSelEdge(null);
    mapRef.current?.flyToPlot(d.plot);
  };
  const clear = () => {
    setInput({ ...emptyInput(), use: input.use, assumptions: input.assumptions });
    setSelEdge(null);
  };

  const guessFor = (i: number) => {
    const n = input.plot.length;
    return mapRef.current?.guessRoad(input.plot[i], input.plot[(i + 1) % n]) ?? null;
  };

  const setKind = (i: number, kind: EdgeKind) => {
    const g = kind === 'road' ? guessFor(i) : null;
    change((inp) => setEdgeKind(inp, i, kind, g?.width));
    if (g) setStatus(`Road width prefilled as ${g.width} m from the map road class "${g.cls}"${g.name ? ` (${g.name})` : ''}. This is a guess: measure it.`);
  };

  const env = shown?.envelopes.find((e) => e.band === band);

  return (
    <div class="app">
      <header>
        <div class="title">
          <strong>Plot feasibility</strong> <span class="muted">Bangkok · zone ย.9 (high-density residential)</span>
        </div>
        <div class="banner">Concept study. 2013 city plan. Not legal advice. Zone not verified by this tool.</div>
      </header>
      <aside class="left">
        <Section title="1. Plot">
          <div class="row gap">
            <button class={drawing ? 'primary active' : 'primary'} onClick={() => (drawing ? (mapRef.current?.cancelDraw(), setDrawing(false)) : startDraw())}>
              {drawing ? 'Cancel drawing' : input.plot.length ? 'Redraw plot' : 'Draw plot'}
            </button>
            <button onClick={loadDemo}>Demo plot</button>
            {input.plot.length > 0 && <button class="ghost" onClick={clear}>Clear</button>}
          </div>
          <p class="hint">Drag corners to move. Drag a mid-edge dot to add a corner. Right-click (or Alt+click) a corner to delete it.</p>
          {shown && <div class="kv"><span>Plot area</span><b>{fmt(shown.plotArea)} m²</b></div>}
        </Section>

        <Section title="2. Zone">
          <label class="check"><input type="checkbox" checked={zoning} onChange={(e) => setZoning((e.target as HTMLInputElement).checked)} /> Show city plan overlay (Longdo, display only)</label>
          <label class="check"><input type="checkbox" checked={input.zoneConfirmed} onChange={(e) => change((i) => ({ ...i, zoneConfirmed: (e.target as HTMLInputElement).checked }))} /> This plot is in <b>ย.9</b> (I checked)</label>
          {!input.zoneConfirmed && <p class="warn">Unverified: results assume ย.9.</p>}
        </Section>

        <Section title="3. Edges and roads">
          {input.plot.length < 3 && <p class="hint">Draw a plot first.</p>}
          <div class="edges">
            {input.edges.map((e, i) => {
              const n = input.plot.length;
              const len = shown?.edges.find((x) => x.sourceEdge === i)?.length;
              const road = e.kind === 'road' ? input.roads.find((r) => r.id === e.roadId) : undefined;
              const canSplit = e.kind === 'road' && splitRoadAt(input, i) !== null;
              return (
                <div class={'edge' + (selEdge === i ? ' sel' : '')} onClick={() => setSelEdge(i)} key={i}>
                  <div class="row">
                    <span class="swatch" style={{ background: EDGE_COLORS[e.kind] }} />
                    <span class="edge-name">Edge {i + 1}{len !== undefined ? ` · ${fmt(len, 1)} m` : ''}</span>
                    <div class="seg">
                      {(['neighbour', 'road', 'water'] as EdgeKind[]).map((k) => (
                        <button class={e.kind === k ? 'on' : ''} onClick={(ev) => { ev.stopPropagation(); setKind(i, k); }}>{k === 'neighbour' ? 'Neighbour' : k === 'road' ? 'Road' : 'Water'}</button>
                      ))}
                    </div>
                  </div>
                  {road && (
                    <div class="sub">
                      Road {roadLabel(input, road.id)}
                      {canSplit && <button class="link" onClick={(ev) => { ev.stopPropagation(); const s = splitRoadAt(input, i); if (s) setInput(s); }}>make this edge a separate road</button>}
                    </div>
                  )}
                  {e.kind === 'water' && e.water && (
                    <div class="sub row gap">
                      <label>Width <input type="number" min={1} step={1} value={e.water.width} disabled={e.water.lakeOrSea}
                        onChange={(ev) => change((inp) => updateEdge(inp, i, { kind: 'water', water: { ...e.water!, width: Number((ev.target as HTMLInputElement).value) } }))} /> m</label>
                      <label class="check"><input type="checkbox" checked={e.water.lakeOrSea}
                        onChange={(ev) => change((inp) => updateEdge(inp, i, { kind: 'water', water: { ...e.water!, lakeOrSea: (ev.target as HTMLInputElement).checked } }))} /> lake or sea</label>
                    </div>
                  )}
                  {void n}
                </div>
              );
            })}
          </div>
          {input.roads.map((r) => (
            <div class="road" key={r.id}>
              <div class="row gap">
                <b>Road {roadLabel(input, r.id)}</b>
                <label>Right-of-way <input type="number" min={2} max={100} step={0.5} value={r.width}
                  onChange={(ev) => change((inp) => updateRoad(inp, r.id, { width: Number((ev.target as HTMLInputElement).value), widthIsGuess: false }))} /> m</label>
                {r.widthIsGuess && <span class="tag">guess</span>}
              </div>
              <label class="check"><input type="checkbox" checked={r.isPublic} onChange={(ev) => change((inp) => updateRoad(inp, r.id, { isPublic: (ev.target as HTMLInputElement).checked }))} /> public (open to public use)</label>
              <label class="check"><input type="checkbox" checked={r.continues} onChange={(ev) => change((inp) => updateRoad(inp, r.id, { continues: (ev.target as HTMLInputElement).checked }))} /> continues to another road of the same width class</label>
            </div>
          ))}
          <label class="check"><input type="checkbox" checked={input.transit} onChange={(e) => change((i) => ({ ...i, transit: (e.target as HTMLInputElement).checked }))} /> Within 500 m of a rail station platform</label>
        </Section>

        <Section title="4. Building type">
          <div class="seg wide">
            {(Object.keys(USE_LABEL) as UseType[]).map((u) => (
              <button class={input.use === u ? 'on' : ''} onClick={() => change((i) => ({ ...i, use: u }))}>{USE_LABEL[u]}</button>
            ))}
          </div>
          {input.use === 'retail' && (
            <div class="seg wide" style={{ marginTop: '6px' }}>
              <button class={input.retailKind === 'shopping_centre' ? 'on' : ''} onClick={() => change((i) => ({ ...i, retailKind: 'shopping_centre' }))}>Shopping centre</button>
              <button class={input.retailKind === 'single_occupier' ? 'on' : ''} onClick={() => change((i) => ({ ...i, retailKind: 'single_occupier' }))}>Single-occupier</button>
            </div>
          )}
        </Section>

        <details class="section">
          <summary>Assumptions (editable, not law)</summary>
          <AssumptionsForm a={input.assumptions} onChange={(a) => change((i) => ({ ...i, assumptions: a }))} />
        </details>
      </aside>

      <main class="centre">
        <div ref={mapEl} class="map" />
        <div class="overlay top-left">
          <div class="seg small">
            <button class={bandChoice === 'auto' ? 'on' : ''} onClick={() => setBandChoice('auto')}>Envelope: design's</button>
            {(['h15', 'h23', 'strict'] as Band[]).map((b) => (
              <button class={bandChoice === b ? 'on' : ''} onClick={() => setBandChoice(b)}>{BAND_LABEL[b]}</button>
            ))}
          </div>
          <label class="check small"><input type="checkbox" checked={showEnvelope} onChange={(e) => setShowEnvelope((e.target as HTMLInputElement).checked)} /> Show allowed space</label>
          <div class="row gap small">
            <span class="muted">Preview without:</span>
            {PREVIEW_RULES.map(([k, label]) => (
              <label class="check small" style={{ margin: 0 }}><input type="checkbox" checked={previewOff.includes(k)}
                onChange={(e) => setPreviewOff((p) => ((e.target as HTMLInputElement).checked ? [...p, k] : p.filter((x) => x !== k)))} /> {label}</label>
            ))}
          </div>
          {previewOff.length > 0 && <div class="small" style={{ color: '#b45309' }}>Orange: extra space without the ticked rules (preview only; the checklist is unchanged).</div>}
          {env && <div class="small muted">{BAND_LABEL[band]}: {env.floors.length} storeys, up to {fmt(env.maxHeight, 1)} m, ground plate {fmt(env.floors[0]?.area ?? 0)} m²</div>}
        </div>
        <details class="overlay bottom-right legend" open={legendOpen} onToggle={(e) => setLegendOpen((e.target as HTMLDetailsElement).open)}>
          <summary>Legend</summary>
          <div><span class="swatch" style={{ background: EDGE_COLORS.road }} /> road edge</div>
          <div><span class="swatch" style={{ background: EDGE_COLORS.neighbour }} /> neighbour</div>
          <div><span class="swatch" style={{ background: EDGE_COLORS.water }} /> water</div>
          <div><span class="swatch" style={{ background: '#3b82f6', opacity: 0.4 }} /> allowed space</div>
          <div><span class="swatch line" style={{ borderColor: '#1f6feb' }} /> ground setback line</div>
          <div><span class="swatch" style={{ background: '#d9534f', opacity: 0.4 }} /> fire lane</div>
          <div><span class="swatch" style={{ background: '#7cb36b' }} /> permeable planting</div>
          <div><span class="swatch line" style={{ borderColor: '#d9534f' }} /> 12 m access strip (towers)</div>
          <div class="muted">Context heights approximate (map tiles)</div>
        </details>
        {status && <div class="overlay status" onClick={() => setStatus(null)}>{status}</div>}
        {coarse && <div class="overlay busy">updating…</div>}
      </main>

      <aside class="right">
        {result && !result.ok && <div class="error"><b>Can't assess this plot.</b> {result.message}</div>}
        {shown && (
          <>
            {shown.warnings.map((w) => <div class="warn">{w}</div>)}
            {shown.blocked && <div class="error"><b>Designs blocked.</b> {shown.blocked}</div>}
            <DesignPanel out={shown} design={design} onSelect={(id) => setSelDesign(id)} />
            <Section title="Rules that apply">
              <table class="rules">
                <tbody>
                  {shown.rules.map((r) => (
                    <tr>
                      <td>{r.label}</td>
                      <td>{r.value}{r.note && <div class="muted small">{r.note}</div>}</td>
                      <td class="src"><span class={'st st-' + r.status} title={STATUS_TITLE[r.status]}>{r.status}</span> {r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
            <Section title="Not checked">
              <ul class="small">{shown.notChecked.map((x) => <li>{x}</li>)}</ul>
            </Section>
            <p class="muted small">Computed in {fmt(shown.ms)} ms. T = read in the legal text, S = secondary source, A = our assumption.</p>
          </>
        )}
      </aside>
    </div>
  );
}

const PREVIEW_RULES: [PreviewRule, string][] = [['road', 'road setback'], ['boundary', 'boundary setbacks'], ['plane', 'height plane'], ['strict', 'strict 6 m']];

const STATUS_TITLE = { T: 'Read in the legal text', S: 'Secondary source', A: 'Our assumption or interpretation' };

function roadWidths(i: Input): Record<string, number> {
  return Object.fromEntries(i.roads.map((r) => [r.id, r.width]));
}

function roadLabel(inp: Input, id: string): string {
  const idx = inp.roads.findIndex((r) => r.id === id);
  const edges = inp.edges.map((e, i) => (e.kind === 'road' && e.roadId === id ? i + 1 : 0)).filter(Boolean);
  return `${String.fromCharCode(65 + Math.max(0, idx))} (edge${edges.length > 1 ? 's' : ''} ${edges.join(', ')})`;
}

export function Section(props: { title: string; children: preact.ComponentChildren }) {
  return (
    <section class="section">
      <h3>{props.title}</h3>
      {props.children}
    </section>
  );
}

function AssumptionsForm({ a, onChange }: { a: Assumptions; onChange: (a: Assumptions) => void }) {
  const num = (label: string, key: keyof Assumptions, step = 0.1) => (
    <label class="arow">{label}<input type="number" step={step} value={a[key] as number}
      onChange={(e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(v) && v > 0) onChange({ ...a, [key]: v });
      }} /></label>
  );
  return (
    <div class="assump">
      {num('Low-rise ground floor (m)', 'lowGroundFloor')}
      {num('Low-rise typical floor (m)', 'lowTypicalFloor')}
      {num('Tower ground floor (m)', 'towerGroundFloor')}
      <label class="arow">Tower residential floor (m)<input type="number" step={0.1} value={a.towerFloor.condo}
        onChange={(e) => { const v = Number((e.target as HTMLInputElement).value); if (v > 0) onChange({ ...a, towerFloor: { ...a.towerFloor, condo: v, hotel: v } }); }} /></label>
      <label class="arow">Tower office floor (m)<input type="number" step={0.1} value={a.towerFloor.office}
        onChange={(e) => { const v = Number((e.target as HTMLInputElement).value); if (v > 0) onChange({ ...a, towerFloor: { ...a.towerFloor, office: v } }); }} /></label>
      {num('Parking floor (m)', 'parkingFloor')}
      {num('Parapet (m)', 'parapet')}
      {num('Rooftop core height (m)', 'coreHeight')}
      {num('Average condo unit gross (m²)', 'condoUnitGross', 1)}
      {num('Average hotel room gross (m²)', 'hotelRoomGross', 1)}
      {num('Gross area per parking space (m²)', 'parkingGrossPerSpace', 1)}
      {num('Smallest floor plate (m²)', 'minPlate', 10)}
      {num('Narrowest wing (m)', 'minWing', 0.5)}
      <label class="arow">Deepest residential plate (m)<input type="number" step={1} value={a.maxPlateDepth.condo}
        onChange={(e) => { const v = Number((e.target as HTMLInputElement).value); if (v >= 0) onChange({ ...a, maxPlateDepth: { ...a.maxPlateDepth, condo: v, hotel: v } }); }} /></label>
      <label class="check"><input type="checkbox" checked={a.grassBlockPermeable} onChange={(e) => onChange({ ...a, grassBlockPermeable: (e.target as HTMLInputElement).checked })} /> Grass-block fire lane counts as permeable</label>
      <p class="muted small">Site assumed flat; road level = ground. Sellable shares: condo 75%, office 80%, hotel 65%, retail 70%.</p>
    </div>
  );
}

export type { Envelope };
