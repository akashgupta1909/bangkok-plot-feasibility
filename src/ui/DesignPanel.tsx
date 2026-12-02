import { useState } from 'preact/hooks';
import type { Output } from '../engine/types';
import type { Design } from '../design/types';
import { Section } from './App';

const fmt = (n: number, d = 0) => n.toLocaleString('en', { maximumFractionDigits: d, minimumFractionDigits: d });

export function DesignPanel({ out, design, onSelect }: { out: Output; design: Design | null; onSelect: (id: string) => void }) {
  const [tab, setTab] = useState<'checks' | 'schedule'>('checks');
  return (
    <>
      <Section title="Designs">
        {out.designs.length === 0 && !out.blocked && (
          <div class="error"><b>No design fits.</b> {out.noDesignReason ?? 'See the blocked designs below.'}</div>
        )}
        <div class="cards">
          {out.designs.map((d) => (
            <button class={'card' + (design?.id === d.id ? ' sel' : '')} onClick={() => onSelect(d.id)}>
              <div class="card-head">
                <b>{d.name}</b>
                <span class={d.pass ? 'pill ok' : 'pill bad'}>{d.pass ? 'passes' : 'fails'}</span>
              </div>
              <div class="muted small">{d.variant}</div>
              <div class="card-nums">
                <div><span>Floor area</span><b>{fmt(d.G)} m²</b></div>
                <div><span>FAR</span><b>{fmt(d.far, 2)}</b></div>
                <div><span>Sellable</span><b>{fmt(d.sellable)} m²</b></div>
                <div><span>Height</span><b>{fmt(Math.max(...d.buildings.map((b) => b.roof)), 1)} m</b></div>
              </div>
              <div class="small">{d.summary}</div>
            </button>
          ))}
        </div>
        {out.blockedDesigns.map((b) => (
          <div class="blocked"><b>{b.name}: not possible.</b> {b.reason}</div>
        ))}
      </Section>
      {design && (
        <Section title={`${design.name}: ${tab === 'checks' ? 'checklist' : 'area schedule'}`}>
          <div class="seg small" style={{ marginBottom: '8px' }}>
            <button class={tab === 'checks' ? 'on' : ''} onClick={() => setTab('checks')}>Checklist</button>
            <button class={tab === 'schedule' ? 'on' : ''} onClick={() => setTab('schedule')}>Area schedule</button>
          </div>
          {tab === 'checks' ? <Checklist d={design} /> : <Schedule d={design} plotArea={out.plotArea} />}
        </Section>
      )}
    </>
  );
}

function Checklist({ d }: { d: Design }) {
  return (
    <table class="checks">
      <thead><tr><th>Rule</th><th>Required</th><th>Actual</th><th></th><th>Source</th></tr></thead>
      <tbody>
        {d.checks.map((c) => (
          <tr class={c.pass ? '' : 'fail'}>
            <td>{c.rule}{c.building && <span class="muted"> · {c.building}</span>}</td>
            <td>{c.required}</td>
            <td>{c.actual}</td>
            <td>{c.pass ? <span class="ok">✓</span> : <span class="bad">✗</span>}</td>
            <td class="src"><span class={'st st-' + c.status}>{c.status}</span> {c.source}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Schedule({ d, plotArea }: { d: Design; plotArea: number }) {
  const total = d.schedule.reduce((s, r) => s + r.gross, 0);
  const sell = d.schedule.reduce((s, r) => s + r.sellable, 0);
  const spaces = d.schedule.reduce((s, r) => s + r.spaces, 0);
  return (
    <table class="sched">
      <thead><tr><th>Building</th><th>Level</th><th>Use</th><th class="n">Gross m²</th><th class="n">Sellable m²</th><th class="n">Spaces</th></tr></thead>
      <tbody>
        {d.schedule.map((r) => (
          <tr>
            <td>{r.building}</td>
            <td>{r.label}</td>
            <td>{r.use}</td>
            <td class="n">{fmt(r.gross, 1)}</td>
            <td class="n">{fmt(r.sellable, 1)}</td>
            <td class="n">{r.spaces || ''}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr><td colSpan={3}>Total (G)</td><td class="n">{fmt(total, 1)}</td><td class="n">{fmt(sell, 1)}</td><td class="n">{spaces}</td></tr>
        <tr><td colSpan={3}>FAR = G / plot ({fmt(plotArea, 1)} m²)</td><td class="n">{fmt(total / plotArea, 2)}</td><td colSpan={2} class="muted small">max 7.00</td></tr>
      </tfoot>
    </table>
  );
}
