import { useMemo, useState } from 'react';
import {
  BACKWASH_COST_L, ENTITIES, ENTITY_BY_ID, INTAKE_CAPACITY_L, LAYOUT, READINGS, STATE_ITEMS,
  STORAGE_CAPACITY_L, TONE_COLOR, VIEWBOX, activeAlertIds, ageLabel, formatNumber, formatReading,
  readingTone, tankLevel,
} from './owtModel.js';
import { useOwtSnapshot } from './owtStore.js';
import { useReplayStore } from '../../core/replay/replayStore.js';

const clock = (ms) => (ms ? new Date(ms).toLocaleString() : '—');
const valueFont = (str) => (str.length <= 4 ? 26 : str.length <= 6 ? 21 : str.length <= 8 ? 17 : 13);
const PIPE_COLOR = '#7d9aa0';

// A tank is drawn as a vessel filled from the bottom: the level is the measured volume over the
// spec capacity. A null measurement (allowed by the spec) leaves the vessel empty and says so.
function Tank({ id, level, percent, alerts, focus, onFocus }) {
  const entity = ENTITY_BY_ID[id];
  const box = LAYOUT[id];
  const inner = box.h - 8;
  const fillH = level.fraction === null ? 0 : Math.max(4, inner * level.fraction);
  const valueStr = formatNumber(level.value, 0);
  const activate = () => onFocus(id);
  return <g className="owt-node" role="button" tabIndex={0}
    aria-label={`${entity.label}: ${valueStr} of ${formatNumber(level.capacity, 0)} litres`}
    onClick={activate} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } }}>
    <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={12} fill="#f6f9f9"
      stroke={focus ? '#102b35' : '#c9d6d6'} strokeWidth={focus ? 3 : 1.5} />
    {level.fraction !== null && <rect x={box.x + 4} y={box.y + box.h - 4 - fillH} width={box.w - 8} height={fillH}
      rx={8} fill={entity.colour} opacity={0.26} />}
    {level.fraction !== null && <line x1={box.x + 4} x2={box.x + box.w - 4} y1={box.y + box.h - 4 - fillH}
      y2={box.y + box.h - 4 - fillH} stroke={entity.colour} strokeWidth={1.5} />}
    <text x={box.x + box.w / 2} y={box.y + 24} textAnchor="middle" fontSize={12} fontWeight={700}
      fill="#3f5a60">{entity.label}</text>
    <text x={box.x + box.w / 2} y={box.y + box.h / 2} textAnchor="middle"
      fontSize={valueFont(valueStr)} fontWeight={700} fill="#163640" stroke="#f6f9f9" strokeWidth={4}
      paintOrder="stroke" style={{ fontVariantNumeric: 'tabular-nums' }}>{valueStr}</text>
    <text x={box.x + box.w / 2} y={box.y + box.h / 2 + 20} textAnchor="middle" fontSize={11} fill="#657980"
      stroke="#f6f9f9" strokeWidth={3} paintOrder="stroke">
      L of {formatNumber(level.capacity, 0)}</text>
    <text x={box.x + box.w / 2} y={box.y + box.h - 12} textAnchor="middle" fontSize={11} fontWeight={600}
      fill={percent === null ? '#8093a0' : entity.colour} stroke="#f6f9f9" strokeWidth={3} paintOrder="stroke">
      {percent === null ? 'awaiting telemetry' : `${percent} % full`}</text>
    {alerts > 0 && <g>
      <rect x={box.x + 8} y={box.y + 8} width={46} height={16} rx={8} fill="#c43c48" />
      <text x={box.x + 31} y={box.y + 20} textAnchor="middle" fontSize={10} fontWeight={700} fill="#fff">
        {alerts} ALERT</text>
    </g>}
  </g>;
}

// Flow arrows along the water path. Labels carry the live rate so the diagram reads as a process,
// not a layout.
function Pipe({ from, to, label, labelDy = -8 }) {
  return <g>
    <line x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke={PIPE_COLOR} strokeWidth={3}
      markerEnd="url(#owt-arrow)" />
    {label && <text x={(from[0] + to[0]) / 2} y={(from[1] + to[1]) / 2 + labelDy} textAnchor="middle"
      fontSize={10} fill="#546e74" style={{ fontVariantNumeric: 'tabular-nums' }}>{label}</text>}
  </g>;
}

function Plant({ t, alerts, focus, onFocus }) {
  const box = LAYOUT.treatment;
  const pump = t?.pump_status;
  const filterTone = readingTone('filter_health_pct', t?.filter_health_pct);
  const turbidityTone = readingTone('turbidity_ntu', t?.turbidity_ntu);
  const phTone = readingTone('ph', t?.ph);
  const health = typeof t?.filter_health_pct === 'number' ? Math.min(100, Math.max(0, t.filter_health_pct)) : null;
  const activate = () => onFocus('treatment');
  const rows = [
    ['Cleaning rate', formatNumber(t?.cleaning_rate_lph, 0), 'L/h', ''],
    ['Turbidity', formatNumber(t?.turbidity_ntu, 2), 'NTU', turbidityTone],
    ['pH', formatNumber(t?.ph, 2), '', phTone],
  ];
  return <g className="owt-node" role="button" tabIndex={0}
    aria-label={`Treatment plant: ${health === null ? 'no reading' : `${health} % filter health`}, pump ${pump ?? 'unknown'}`}
    onClick={activate} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } }}>
    <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={12} fill="#f4f8fa"
      stroke={focus ? '#102b35' : '#c4d5da'} strokeWidth={focus ? 3 : 1.5} />
    <text x={box.x + box.w / 2} y={box.y + 24} textAnchor="middle" fontSize={12} fontWeight={700}
      fill="#3f5a60">Treatment plant</text>
    <g>
      <rect x={box.x + 16} y={box.y + 34} width={box.w - 32} height={20} rx={10}
        fill={pump === 'fault' ? '#fbe6e8' : pump === 'running' ? '#e7f5ef' : '#eef1f1'}
        stroke={pump === 'fault' ? '#c43c48' : pump === 'running' ? '#2ea06e' : '#b3c2c6'} />
      <text x={box.x + box.w / 2} y={box.y + 48} textAnchor="middle" fontSize={10} fontWeight={700}
        fill={pump === 'fault' ? '#a42c38' : pump === 'running' ? '#22795a' : '#5d7379'}>
        PUMP {String(pump ?? 'unknown').toUpperCase()}</text>
    </g>
    <text x={box.x + 16} y={box.y + 76} fontSize={10} fill="#657980" fontWeight={600}>FILTER HEALTH</text>
    <text x={box.x + box.w - 16} y={box.y + 76} textAnchor="end" fontSize={11} fontWeight={700}
      fill={filterTone ? TONE_COLOR[filterTone] : '#163640'} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {health === null ? '—' : `${health.toFixed(1)} %`}</text>
    <rect x={box.x + 16} y={box.y + 82} width={box.w - 32} height={9} rx={4.5} fill="#e2e9ea" />
    <rect x={box.x + 16} y={box.y + 82} width={((box.w - 32) * (health ?? 0)) / 100} height={9} rx={4.5}
      fill={filterTone ? TONE_COLOR[filterTone] : '#2ea06e'} />
    {rows.map(([label, value, unit, tone], i) => <g key={label}>
      <text x={box.x + 16} y={box.y + 118 + i * 22} fontSize={11} fill="#657980">{label}</text>
      <text x={box.x + box.w - 16} y={box.y + 118 + i * 22} textAnchor="end" fontSize={12} fontWeight={600}
        fill={tone ? TONE_COLOR[tone] : '#163640'} style={{ fontVariantNumeric: 'tabular-nums' }}>
        {value}{unit ? ` ${unit}` : ''}</text>
    </g>)}
    <text x={box.x + box.w / 2} y={box.y + box.h - 12} textAnchor="middle" fontSize={10} fill="#8093a0">
      {t ? 'Filtration · UV · chemical dosing' : 'awaiting telemetry/water'}</text>
    {alerts > 0 && <g>
      <rect x={box.x + 8} y={box.y - 3} width={46} height={16} rx={8} fill="#c43c48" />
      <text x={box.x + 31} y={box.y + 9} textAnchor="middle" fontSize={10} fontWeight={700} fill="#fff">
        {alerts} ALERT</text>
    </g>}
  </g>;
}

function Pond({ diverted }) {
  const box = LAYOUT.pond;
  return <g>
    <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={10}
      fill={diverted ? '#fdf1e0' : '#f6f8f8'} stroke={diverted ? '#c9902a' : '#d3dcdd'}
      strokeWidth={diverted ? 2 : 1.5} strokeDasharray={diverted ? undefined : '4 3'} />
    <text x={box.x + box.w / 2} y={box.y + 22} textAnchor="middle" fontSize={11} fontWeight={700}
      fill={diverted ? '#926820' : '#7c9096'}>Evaporation pond</text>
    <text x={box.x + box.w / 2} y={box.y + 40} textAnchor="middle" fontSize={10} fill="#8093a0">
      {diverted ? 'Greywater diverted — lost' : 'Idle — bypasses intake'}</text>
  </g>;
}

function stateValue(item, value) {
  if (item.kind === 'boolean') return value === undefined ? '—' : value ? 'yes' : 'no';
  if (item.kind === 'list') return Array.isArray(value) ? (value.length ? value.join(', ') : 'none raised') : '—';
  return `${formatNumber(value, 0)} ${item.unit ?? ''}`.trim();
}

function EntityDetail({ entityId, snap }) {
  const entity = ENTITY_BY_ID[entityId];
  const data = snap.entities[entityId];
  const t = data?.telemetry ?? {};
  const age = data?.at ? ageLabel(Date.parse(data.at), snap.now) : '';
  const level = entity.capacity ? tankLevel(snap, entityId) : null;
  const reserve = snap.entities.storage.state.reserve_l;
  return <div className="owt-detail">
    <div className="section-heading"><h3>{entity.label}</h3>
      <span className="badge">{entity.role}{age ? ` · ${age}` : ''}</span></div>
    {!data?.telemetry && <p className="muted">No <code>telemetry/water</code> observed for this entity yet.
      The plant reports every 1,800 s — the slowest service at the ARL.</p>}
    <dl>
      {READINGS[entityId].map((reading, index) => {
        const tone = readingTone(reading.field, t[reading.field]);
        return <div key={reading.field} className={index === 0 ? 'primary' : tone ? `warn-${tone}` : ''}>
          <dt>{reading.label}</dt>
          <dd>{formatReading(reading, t[reading.field])} <small>{reading.unit}</small></dd></div>;
      })}
      {level && level.fraction !== null && <div><dt>Capacity used</dt>
        <dd>{(level.fraction * 100).toFixed(0)} % of {formatNumber(level.capacity, 0)} L</dd></div>}
    </dl>
    <h4>Retained state</h4>
    <dl>
      {STATE_ITEMS[entityId].map((item) => <div key={item.item}>
        <dt>{item.label}</dt><dd>{stateValue(item, data?.state[item.item])}</dd></div>)}
      {entityId === 'storage' && <div><dt>Reserve status</dt>
        <dd>{typeof level?.value === 'number' && typeof reserve === 'number'
          ? level.value < reserve ? 'below reserve — borehole supplies' : 'above reserve'
          : '—'}</dd></div>}
    </dl>
    {entityId === 'treatment' && <p className="muted">
      {data?.backwash
        ? `Last backwash ${data.backwash.state ?? data.backwash.event ?? 'observed'} at ${clock(typeof data.backwash.ts === 'number' ? data.backwash.ts : null)}.`
        : 'No backwash event observed in this window. A backwash pauses treatment for 30 min and uses 500 L of clean water.'}
    </p>}
    {entityId === 'treatment' && <p className="muted">
      Water quality cues use the spec limits: turbidity 1.0 NTU, pH 6.5–8.5, filter health 20 %.
      The alert annunciator above remains authoritative.</p>}
  </div>;
}

export function OwtDiagram() {
  const { snapshot, historical, asOf } = useOwtSnapshot();
  const stopReplay = useReplayStore((state) => state.stop);
  const [focus, setFocus] = useState('intake');

  const intake = tankLevel(snapshot, 'intake');
  const storage = tankLevel(snapshot, 'storage');
  const t = snapshot.entities.treatment.telemetry;
  const g = snapshot.entities.global.telemetry;
  const diverted = snapshot.entities.intake.state.diverted === true;
  const enabled = snapshot.entities.treatment.state.enabled;
  const rate = t?.cleaning_rate_lph;
  const alerts = useMemo(() => activeAlertIds(snapshot), [snapshot]);
  // The retained state carries ids only; the per-entity count uses the same ids as a cue.
  const countAlerts = (id) => alerts.filter((alertId) => alertId.includes(id)).length;
  const percent = (level) => (level.fraction === null ? null : Math.round(level.fraction * 100));
  const rateStr = typeof rate === 'number' ? `${formatNumber(rate, 0)} L/h` : '—';

  return <section className="panel owt-panel">
    <div className="section-heading">
      <div><p className="eyebrow">Process view · intake → treatment → storage</p><h3>Water recycling plant</h3>
        <p className="muted">Greywater collects in the intake, the plant cleans it, and clean water returns to
          storage for reuse. Tank shading is the measured level against the spec capacity.</p></div>
      <div className="owt-controls">
        <label>Entity<select value={focus} onChange={(event) => setFocus(event.target.value)}>
          {ENTITIES.map((entity) => <option key={entity.id} value={entity.id}>{entity.label}</option>)}
        </select></label>
        {historical
          ? <span className="badge warning">Replay · {clock(asOf)}
            <button className="text-button" onClick={stopReplay}>Return to live</button></span>
          : <span className="badge">Live · {snapshot.streams} streams</span>}
      </div>
    </div>

    <div className="mission-strip">
      <span>Treatment <strong>{enabled === undefined ? '—' : enabled ? 'enabled' : 'disabled'}</strong></span>
      <span>Intake <strong>{diverted ? 'diverted to pond' : 'to treatment'}</strong></span>
      <span>Cleaning <strong>{rateStr}</strong></span>
      <span>Storage reserve <strong>{formatNumber(snapshot.entities.storage.state.reserve_l, 0)}</strong> L</span>
      <span>Simulator time <strong>{clock(snapshot.now)}</strong></span>
    </div>

    <div className="owt-layout">
      <div className="owt-map-wrap">
        <svg viewBox={`0 0 ${VIEWBOX.w} ${VIEWBOX.h}`} className="owt-svg" role="img"
          aria-label="Water treatment process diagram: intake tank, treatment plant and storage tank">
          <defs>
            <marker id="owt-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7"
              orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill={PIPE_COLOR} /></marker>
          </defs>

          <Tank id="intake" level={intake} percent={percent(intake)} alerts={countAlerts('intake')}
            focus={focus === 'intake'} onFocus={setFocus} />
          <Plant t={t} alerts={countAlerts('treatment')} focus={focus === 'treatment'} onFocus={setFocus} />
          <Tank id="storage" level={storage} percent={percent(storage)} alerts={countAlerts('storage')}
            focus={focus === 'storage'} onFocus={setFocus} />
          <Pond diverted={diverted} />

          <text x={LAYOUT.inlet.x} y={LAYOUT.inlet.head - 14} textAnchor="middle" fontSize={9}
            fill="#546e74">Resident greywater</text>
          <Pipe from={[LAYOUT.inlet.x, LAYOUT.inlet.head]} to={[LAYOUT.inlet.x, 74]} />
          <circle cx={LAYOUT.inlet.x} cy={LAYOUT.inlet.branch} r={3} fill={PIPE_COLOR} />
          <polyline fill="none" markerEnd="url(#owt-arrow)" strokeWidth={1.5} strokeDasharray="5 4"
            stroke={diverted ? '#c9902a' : PIPE_COLOR}
            points={`${LAYOUT.inlet.x},${LAYOUT.inlet.branch} 20,${LAYOUT.inlet.branch} 20,${LAYOUT.pondEntryY}`} />
          <text x={30} y={LAYOUT.pondEntryY - 14} fontSize={10} fill={diverted ? '#926820' : '#a3b2b6'}
            fontWeight={diverted ? 700 : 400}>{diverted ? 'DIVERTED' : 'divert'}</text>

          <Pipe from={[190, LAYOUT.pipeY]} to={[250, LAYOUT.pipeY]} labelDy={-10}
            label={diverted ? 'intake dry' : typeof rate === 'number' ? `${formatNumber(rate, 0)} L/h` : '—'} />
          <Pipe from={[498, LAYOUT.pipeY]} to={[562, LAYOUT.pipeY]} label="clean water" labelDy={-12} />
          <Pipe from={[374, 280]} to={[374, LAYOUT.brineEndY]} />
          <text x={374} y={LAYOUT.brineEndY + 16} textAnchor="middle" fontSize={10} fill="#8093a0">brine reject</text>

          {storage.fraction !== null && typeof snapshot.entities.storage.state.reserve_l === 'number' && (() => {
            const y = LAYOUT.storage.y + LAYOUT.storage.h - 4 -
              ((LAYOUT.storage.h - 8) * Math.min(1, snapshot.entities.storage.state.reserve_l / STORAGE_CAPACITY_L));
            return <g>
              <line x1={LAYOUT.storage.x + 4} x2={LAYOUT.storage.x + LAYOUT.storage.w - 4} y1={y} y2={y}
                stroke="#c43c48" strokeWidth={1.5} strokeDasharray="6 3" />
              <text x={LAYOUT.storage.x + 10} y={y - 7} fontSize={9} fill="#a42c38"
                stroke="#f6f9f9" strokeWidth={3} paintOrder="stroke">reserve</text>
            </g>;
          })()}
        </svg>
        <p className="muted owt-footnote">
          Intake capacity {formatNumber(INTAKE_CAPACITY_L, 0)} L. A backwash pauses treatment for 30 min and uses
          {' '}{formatNumber(BACKWASH_COST_L, 0)} L of clean water, so it is rejected below that storage level.
          Readings are the newest ingested report, and the plant publishes every 1,800 s, so they can be up to
          one report interval old. Select a vessel or the plant to inspect every reading and its set points.
        </p>
      </div>
      <div>
        <EntityDetail entityId={focus} snap={snapshot} />
        <dl className="owt-totals">
          <div><dt>Consumed since last report</dt><dd>{formatNumber(g?.consumed_l, 0)} L</dd></div>
          <div><dt>Plant power</dt><dd>{formatNumber(g?.power_w, 0)} W</dd></div>
          <div><dt>Recycling efficiency</dt><dd>{formatNumber(g?.recycling_efficiency_pct, 1)} %</dd></div>
          <div><dt>Active alerts</dt><dd>{alerts.length ? alerts.join(', ') : 'none raised'}</dd></div>
        </dl>
      </div>
    </div>
  </section>;
}
