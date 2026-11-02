import { useMemo, useState } from 'react';
import {
  METRICS, ROOMS, ROOM_BY_ID, ROOM_METRICS, VIEWBOX, ageLabel, crewLocations,
  formatMetric, formatNumber, kelvinToCelsius, metricFill,
} from './mheModel.js';
import { useMheSnapshot, useMheStore } from './mheStore.js';

const clock = (ms) => (ms ? new Date(ms).toLocaleString() : '—');
const valueFont = (str) => (str.length <= 4 ? 27 : str.length <= 6 ? 22 : str.length <= 8 ? 18 : 14);
const SUBSYSTEM_COLOR = { ok: '#2ea06e', degraded: '#c9902a', fault: '#c43c48' };

// Spec §1.1: sealing a room, disabling its environmental systems or a ventilation failure stops
// air exchange, so CO₂ builds up in an occupied room. Surfaced as an at-a-glance tag on the map.
function roomStatus(rs) {
  if (!rs) return { text: '', color: '#7c9096' };
  if (rs.state.sealed === true) return { text: 'SEALED', color: '#c43c48' };
  if (rs.state.environmental_systems === false) return { text: 'ENV OFF', color: '#c9902a' };
  const env = rs.env;
  if (env && env.ventilation_m3h === 0 && (env.crew_count ?? 0) > 0) return { text: 'CO₂ RISK', color: '#c43c48' };
  return { text: '', color: '#7c9096' };
}

function specialLabel(rs) {
  const airlock = rs?.extra?.airlock;
  if (airlock?.airlock_state) {
    return `${airlock.airlock_state}${airlock.eva_in_progress ? ' · EVA' : ''}`;
  }
  const hydro = rs?.extra?.hydroponics;
  if (hydro?.growth_stage) return `${hydro.growth_stage} · ${formatNumber(hydro.water_level_l, 0)} L`;
  const lab = rs?.extra?.equipment;
  if (lab?.equipment_status) return `equipment ${lab.equipment_status}`;
  return '';
}

function RoomCell({ room, snap, metric, crew, focus, onFocus }) {
  const rs = snap.rooms[room.id];
  const env = rs?.env;
  const value = env ? env[metric.field] : null;
  const { fill, text } = metricFill(metric.key, value);
  const valueStr = formatMetric(metric.key, value);
  const status = roomStatus(rs);
  const special = specialLabel(rs);
  const pillW = status.text.length * 7 + 16;
  const cx = room.x + room.w / 2;
  const cy = room.y + room.h / 2;
  const gap = 24;
  const dotY = room.y + room.h - 22;
  const dotStart = cx - ((crew.length - 1) * gap) / 2;
  const activate = () => onFocus(room.id);
  return <g className={`habitat-room${focus ? ' focus' : ''}`} role="button" tabIndex={0}
    aria-label={`${room.label}: ${metric.label} ${valueStr} ${metric.unit}`}
    onClick={activate} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } }}>
    <rect x={room.x} y={room.y} width={room.w} height={room.h} rx={6} fill={fill}
      stroke={focus ? '#102b35' : '#5b4a3a'} strokeWidth={focus ? 4 : 2} />
    <text x={room.x + 12} y={room.y + 24} fontSize={15} fontWeight={700} fill={text} opacity={0.92}>{room.short}</text>
    {status.text && <>
      <rect x={room.x + room.w - 12 - pillW} y={room.y + 9} width={pillW} height={18} rx={9}
        fill="rgba(255,255,255,.86)" stroke={status.color} strokeWidth={1} />
      <text x={room.x + room.w - 12 - pillW / 2} y={room.y + 22} textAnchor="middle" fontSize={10}
        fontWeight={700} fill={status.color}>{status.text}</text>
    </>}
    <text x={cx} y={cy + 2} textAnchor="middle" fontSize={valueFont(valueStr)} fontWeight={700}
      fill={text} style={{ fontVariantNumeric: 'tabular-nums' }}>{valueStr}</text>
    <text x={cx} y={cy + 21} textAnchor="middle" fontSize={11} fill={text} opacity={0.85}>
      {metric.unit || (env ? 'count' : 'awaiting')}</text>
    {special && <text x={cx} y={cy + 41} textAnchor="middle" fontSize={11} fontWeight={600} fill={text}>{special}</text>}
    {env && kelvinToCelsius(env.temperature_k) && metric.key !== 'temperature_k' && (
      <text x={cx} y={room.y + room.h - 40} textAnchor="middle" fontSize={10} fill={text} opacity={0.7}>
        {kelvinToCelsius(env.temperature_k)}</text>)}
    {crew.map((n, i) => <g key={n}>
      <circle cx={dotStart + i * gap} cy={dotY} r={10} fill="#102b35" stroke="#ffffff" strokeWidth={1.5} />
      <text x={dotStart + i * gap} y={dotY + 4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#fff">{n}</text>
    </g>)}
  </g>;
}

function RoomDetail({ room, snap, metric }) {
  const rs = snap.rooms[room.id];
  const env = rs?.env ?? {};
  const setpoints = rs?.state?.setpoints ?? {};
  const lighting = rs?.state?.lighting_schedule;
  const age = rs?.envAt ? ageLabel(new Date(rs.envAt).getTime(), snap.now) : '';
  const rows = ROOM_METRICS.filter((key) => key !== metric.key);
  return <div className="habitat-detail">
    <div className="section-heading"><h3>{room.label}</h3>
      <span className="badge">{room.volume} m³{age ? ` · ${age}` : ''}</span></div>
    {!rs?.env && <p className="muted">No <code>telemetry/environment</code> observed for this room yet.
      Rooms report every 300 s; the value appears on the first sample or from retained state.</p>}
    <dl>
      <div className="primary"><dt>{metric.label}</dt>
        <dd>{formatMetric(metric.key, env[metric.field])} {metric.unit}</dd></div>
      {rows.map((key) => <div key={key}><dt>{METRICS[key].label}</dt>
        <dd>{formatMetric(key, env[METRICS[key].field])} {METRICS[key].unit}</dd></div>)}
    </dl>
    <h4>Set points & state</h4>
    <dl>
      <div><dt>Temperature target</dt><dd>{formatNumber(setpoints.temperature_k, 1)} K</dd></div>
      <div><dt>Humidity target</dt><dd>{formatNumber(setpoints.humidity_pct, 0)} %</dd></div>
      <div><dt>Ventilation target</dt><dd>{formatNumber(setpoints.ventilation_m3h, 0)} m³/h</dd></div>
      <div><dt>Environmental systems</dt><dd>{rs?.state.environmental_systems === undefined ? '—' : rs.state.environmental_systems ? 'on' : 'off'}</dd></div>
      <div><dt>Sealed</dt><dd>{rs?.state.sealed === undefined ? '—' : rs.state.sealed ? 'yes' : 'no'}</dd></div>
      {lighting && <div><dt>Lighting window</dt>
        <dd>{lighting.start}–{lighting.end} · {formatNumber(lighting.level_lux, 0)} lx</dd></div>}
    </dl>
  </div>;
}

export function HabitatMap({ metric, onMetric }) {
  const { snapshot, historical } = useMheSnapshot();
  const history = useMheStore((state) => state.history);
  const goLive = useMheStore((state) => state.goLive);
  const [focus, setFocus] = useState('common');
  const metricDef = METRICS[metric];
  const { byRoom, outside, unknown } = useMemo(() => crewLocations(snapshot), [snapshot]);
  const legend = useMemo(() => {
    const [min, max] = metricDef.domain;
    return Array.from({ length: 9 }, (_, i) => metricFill(metric, min + ((max - min) * i) / 8).fill);
  }, [metric, metricDef]);
  const habitat = snapshot.habitat;
  const subsystems = habitat.state.subsystems ?? {};

  return <section className="panel habitat-panel">
    <div className="section-heading">
      <div><p className="eyebrow">Spatial view · nine rooms</p><h3>Habitat environment</h3>
        <p className="muted">Floor plan matches the habitat layout. Each room is shaded by the selected
          metric; crew dots show live locations from their vitals monitors.</p></div>
      <div className="habitat-controls">
        <label>Metric<select value={metric} onChange={(event) => onMetric(event.target.value)}>
          {ROOM_METRICS.map((key) => <option key={key} value={key}>{METRICS[key].label} ({METRICS[key].unit || 'count'})</option>)}
        </select></label>
        {historical
          ? <span className="badge warning">Historical · {clock(history?.records?.length ? snapshot.now : null)}
            <button className="text-button" onClick={goLive}>Return to live</button></span>
          : <span className="badge">Live · {snapshot.streams} streams</span>}
      </div>
    </div>

    <div className="mission-strip">
      <span>Day <strong>{formatNumber(habitat.telemetry?.mission_day, 0)}</strong>/90</span>
      <span>Power <strong>{formatNumber(habitat.telemetry?.power_w, 0)}</strong> W</span>
      <span>Mission <strong>{habitat.state.mission_state ?? '—'}</strong></span>
      <span>Simulator time <strong>{clock(snapshot.now)}</strong></span>
      {Object.entries(subsystems).map(([key, value]) => <span key={key} className="subsystem">
        <i style={{ background: SUBSYSTEM_COLOR[value] ?? '#7c9096' }} />{key.replace('_', ' ')}: {value}</span>)}
    </div>

    <div className="habitat-layout">
      <div className="habitat-map-wrap">
        <svg viewBox={`0 0 ${VIEWBOX.w} ${VIEWBOX.h}`} className="habitat-svg" role="img"
          aria-label={`Habitat floor plan shaded by ${metricDef.label}`}>
          <rect x={30} y={30} width={VIEWBOX.w - 60} height={VIEWBOX.h - 60} rx={12}
            fill="none" stroke="#3a2f25" strokeWidth={6} />
          {ROOMS.map((room) => <RoomCell key={room.id} room={room} snap={snapshot} metric={metricDef}
            crew={byRoom.get(room.id) ?? []} focus={focus === room.id} onFocus={setFocus} />)}
        </svg>
        <div className="habitat-legend">
          <span>{formatMetric(metric, metricDef.domain[0])}</span>
          <div className="colorbar" style={{ background: `linear-gradient(to right, ${legend.join(', ')})` }} />
          <span>{formatMetric(metric, metricDef.domain[1])}</span>
          <em>{metricDef.unit || 'count'}</em>
        </div>
        <p className="muted habitat-footnote">
          {outside.length ? <>On EVA / outside: {outside.map((n) => `crew-${n}`).join(', ')}. </> : null}
          {unknown.length ? <>Location unknown (no vitals yet): {unknown.map((n) => `crew-${n}`).join(', ')}. </> : null}
          {!outside.length && !unknown.length ? <>All crew inside the habitat. </> : null}
          Select a room to inspect every reading and its set points. Colour domains are spec baselines,
          not live ARL API alert limits.</p>
      </div>
      <RoomDetail room={ROOM_BY_ID[focus]} snap={snapshot} metric={metric} />
    </div>
  </section>;
}
