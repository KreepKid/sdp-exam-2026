import { useEffect, useMemo, useState } from 'react';
import { SERIES, SERIES_COLORS, SERIES_KEYS, formatNumber } from './owtModel.js';
import { useOwtSeries, useOwtStore } from './owtStore.js';

const W = 760; const H = 300;
const PAD = { l: 62, r: 16, t: 16, b: 32 };
const PLOT_W = W - PAD.l - PAD.r;
const PLOT_H = H - PAD.t - PAD.b;
const localTime = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
// The replay endpoint rejects windows longer than seven days, so the presets stop there.
const PRESETS = [['6 h', 6 * 3600e3], ['24 h', 24 * 3600e3], ['7 d', 7 * 24 * 3600e3]];

// One polyline per entity reporting the metric. `series` is a Map entityId → [{ts, payload}]
// sourced from loaded history or the live buffer, so both draw through identical geometry.
function useChartGeometry(series, metric, hidden) {
  return useMemo(() => {
    const lines = [];
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (const [entityId, field] of Object.entries(metric.fields)) {
      const samples = series.get(entityId);
      if (!samples) continue;
      const points = [];
      for (const { ts, payload } of samples) {
        const value = payload?.[field];
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;
        points.push({ ts, value });
        if (ts < x0) x0 = ts; if (ts > x1) x1 = ts;
        if (value < y0) y0 = value; if (value > y1) y1 = value;
      }
      if (points.length) lines.push({ id: entityId, points, last: points[points.length - 1].value });
    }
    if (!lines.length) return { lines: [], x0: 0, x1: 1, y0: 0, y1: 1, flat: true };
    if (x1 === x0) { x0 -= 1800000; x1 += 1800000; }
    const padY = (y1 - y0) * 0.08 || Math.abs(y1) * 0.05 || 1;
    return { lines: lines.filter((line) => !hidden.has(line.id)), x0, x1, y0: y0 - padY, y1: y1 + padY, flat: false };
  }, [series, metric, hidden]);
}

const fmt = (metric, value) => formatNumber(value, metric.decimals);

function Chart({ geometry, metric, asOf, hidden, onToggle }) {
  const { lines, x0, x1, y0, y1, flat } = geometry;
  const x = (ts) => PAD.l + ((ts - x0) / (x1 - x0)) * PLOT_W;
  const y = (v) => PAD.t + (1 - (v - y0) / (y1 - y0)) * PLOT_H;
  const span = x1 - x0;
  const timeFmt = (ts) => new Date(ts)[span > 2 * 86400e3 ? 'toLocaleString' : 'toLocaleTimeString']();
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => y0 + (y1 - y0) * f);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => x0 + span * f);
  if (flat) {
    return <div className="trend-empty"><span className="empty-symbol">◷</span>
      <h3>No samples to plot</h3>
      <p>Load a history window below, or stay in live mode — samples accrue as the plant reports every
        1,800 s. Nothing is fabricated while the buffer is empty.</p></div>;
  }
  return <div className="trend-chart">
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${metric.label} over time by entity`}>
      {yTicks.map((v, i) => <g key={`y${i}`}>
        <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="#e6ecec" />
        <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" fontSize={10} fill="#657980">{fmt(metric, v)}</text>
      </g>)}
      {xTicks.map((ts, i) => <text key={`x${i}`} x={x(ts)} y={H - 10} textAnchor="middle" fontSize={10} fill="#657980">{timeFmt(ts)}</text>)}
      {lines.map((line) => <g key={line.id}>
        <polyline fill="none" stroke={SERIES_COLORS[line.id]} strokeWidth={2} strokeLinejoin="round"
          points={line.points.map((p) => `${x(p.ts)},${y(p.value)}`).join(' ')} />
        {line.points.map((p, i) => <circle key={i} cx={x(p.ts)} cy={y(p.value)} r={line.points.length === 1 ? 3.5 : 1.6}
          fill={SERIES_COLORS[line.id]} />)}
      </g>)}
      {asOf !== null && asOf >= x0 && asOf <= x1 && <g className="scrub-line">
        <line x1={x(asOf)} x2={x(asOf)} y1={PAD.t} y2={H - PAD.b} stroke="#102b35" strokeWidth={1.5} strokeDasharray="4 3" />
        <text x={x(asOf)} y={PAD.t - 4} textAnchor="middle" fontSize={10} fill="#102b35">{timeFmt(asOf)}</text>
      </g>}
    </svg>
    <div className="trend-legend">
      {lines.map((line) => <button key={line.id} type="button" className="legend-chip" onClick={() => onToggle(line.id)}
        style={{ borderColor: SERIES_COLORS[line.id] }}>
        <i style={{ background: SERIES_COLORS[line.id] }} />{line.id}
        <b>{fmt(metric, line.last)}</b></button>)}
      {Object.keys(metric.fields).filter((id) => hidden.has(id)).map((id) => <button key={id} type="button"
        className="legend-chip off" onClick={() => onToggle(id)}><i />{id}</button>)}
    </div>
  </div>;
}

export function OwtTrend() {
  const series = useOwtSeries();
  const mode = useOwtStore((state) => state.mode);
  const asOf = useOwtStore((state) => state.asOf);
  const history = useOwtStore((state) => state.history);
  const setAsOf = useOwtStore((state) => state.setAsOf);
  const goLive = useOwtStore((state) => state.goLive);
  const loadHistory = useOwtStore((state) => state.loadHistory);
  const [metricKey, setMetricKey] = useState('tank_volume_l');
  const [from, setFrom] = useState(() => localTime(new Date(Date.now() - 6 * 3600e3)));
  const [to, setTo] = useState(() => localTime(new Date()));
  const [hidden, setHidden] = useState(() => new Set());
  const metric = SERIES[metricKey];
  const geometry = useChartGeometry(series, metric, hidden);

  // Seed the live buffer from the retained snapshot once, so the chart is not empty before the
  // next 30-minute report; subsequent samples arrive through the socket listener.
  useEffect(() => { useOwtStore.getState().seedFromLatest(); }, []);

  const toggle = (id) => setHidden((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const load = (event) => { event.preventDefault(); void loadHistory({ from, to }); };
  const preset = (ms) => {
    const now = Date.now();
    setFrom(localTime(new Date(now - ms))); setTo(localTime(new Date(now)));
    void loadHistory({ from: now - ms, to: now });
  };
  const historical = mode === 'history';

  return <section className="panel trend-panel">
    <div className="section-heading">
      <div><p className="eyebrow">Time-series · {historical ? 'persisted history' : 'live buffer'}</p>
        <h3>{metric.label} trend</h3>
        <p className="muted">{metric.note} Load a window from the indexed replay endpoint to see history;
          scrub to move the whole visualization to that instant.</p></div>
      <label className="trend-metric">Metric<select value={metricKey} onChange={(event) => setMetricKey(event.target.value)}>
        {SERIES_KEYS.map((key) => <option key={key} value={key}>{SERIES[key].label}</option>)}</select></label>
    </div>

    <Chart geometry={geometry} metric={metric} asOf={historical ? asOf : null} hidden={hidden} onToggle={toggle} />

    {historical && <div className="trend-scrub">
      <label>Scrub to instant
        <input type="range" min={geometry.x0} max={geometry.x1} step={60000} value={asOf ?? geometry.x1}
          onChange={(event) => setAsOf(Number(event.target.value))} />
      </label>
      <span className="badge warning">Diagram shows {new Date(asOf ?? geometry.x1).toLocaleString()}</span>
      <button className="secondary" onClick={goLive}>Return to live</button>
    </div>}

    <form className="replay-form trend-form" onSubmit={load}>
      <div className="trend-presets">{PRESETS.map(([label, ms]) => <button key={label} type="button"
        className="secondary" disabled={history?.busy} onClick={() => preset(ms)}>{label}</button>)}</div>
      <label>From<input type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} required /></label>
      <label>To<input type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} required /></label>
      <button disabled={history?.busy}>{history?.busy ? `Loading… ${history.pages ?? 0}p` : 'Load history'}</button>
    </form>
    {history?.error && <p role="alert">{history.error}</p>}
    {historical && <p className="muted" role="status">{history.records.length} persisted records loaded
      {history.truncated ? ' (window truncated — narrow it for a complete plot)' : ''}. Read-only; replaying never issues controls.</p>}
    {!historical && <p className="muted">Live mode: the buffer holds samples seen since this page loaded
      (the plant reports every 1,800 s, the slowest service at the ARL). Load history for a longer window.</p>}
  </section>;
}
