import { useState } from 'react';
import { ServicePanel } from '../../core/ServicePanel.jsx';
import { HabitatMap } from './HabitatMap.jsx';
import { CrewPanel } from './CrewPanel.jsx';
import { MheTrend } from './MheTrend.jsx';

// All nine documented MHE controls (arl-mhe-spec §3). Defaults satisfy the backend MheService
// schema; the operator edits the target entity and JSON value before the guarded send.
const controls = [
  { key: 'adjust_temperature', entity: 'common', value: 294 },
  { key: 'adjust_humidity', entity: 'common', value: 50 },
  { key: 'ventilation', entity: 'common', value: 100 },
  { key: 'environmental_systems', entity: 'common', value: true },
  { key: 'seal_room', entity: 'lab', value: false },
  { key: 'lighting_schedule', entity: 'common', value: { start: '07:00', end: '22:00', level_lux: 500 } },
  { key: 'crew_wellness_check', entity: 'crew-1', value: true },
  { key: 'cycle_airlock', entity: 'airlock', value: 'pressurise' },
  { key: 'irrigation_schedule', entity: 'hydroponics', value: { start: '07:00', end: '08:00', volume_l: 40 } },
];

const n = (value, digits = 0) => (typeof value === 'number' && Number.isFinite(value)
  ? value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—');

// One-line reading per stream so the raw list beneath the visualization is scannable; the full
// envelope stays available when a row is expanded.
function summarize(row) {
  const p = row.payload ?? {};
  if (row.kind === 'state') {
    return `${row.stream} = ${typeof p.value === 'object' ? JSON.stringify(p.value) : String(p.value ?? 'null')}`;
  }
  if (row.kind === 'events') {
    if (row.stream === 'survey') return `${p.survey_type} · mood ${n(p.mood)} stress ${n(p.stress)} fatigue ${n(p.fatigue)}`;
    if (row.stream === 'eva') return `${p.event} · ${(p.crew ?? []).join(', ')}`;
    if (row.stream === 'alert') return `${p.severity} · ${p.type} · ${p.state}`;
    return p.event ?? p.type ?? '';
  }
  switch (row.stream) {
    case 'environment':
      return `${n(p.temperature_k, 1)} K · ${n(p.humidity_pct)} %RH · CO₂ ${n(p.co2_ppm)} · O₂ ${n(p.oxygen_ppm)} · vent ${n(p.ventilation_m3h)} m³/h · ${n(p.crew_count)} crew`;
    case 'vitals':
      return `HR ${n(p.heart_rate_bpm)} · SpO₂ ${n(p.spo2_pct, 1)} % · ${n(p.body_temperature_k, 2)} K · resp ${n(p.respiratory_rate_bpm)} · ${p.location ?? '—'}`;
    case 'hydroponics':
      return `${n(p.water_level_l)} L · EC ${n(p.nutrient_ec_mscm, 2)} · pH ${n(p.water_ph, 2)} · ${p.growth_stage ?? '—'} · ${n(p.estimated_yield_kg, 1)} kg`;
    case 'airlock':
      return `${p.airlock_state ?? '—'} · inner ${p.inner_door ?? '—'} · outer ${p.outer_door ?? '—'}${p.eva_in_progress ? ' · EVA' : ''}`;
    case 'equipment': return String(p.equipment_status ?? '—');
    case 'habitat': return `day ${n(p.mission_day)} · ${n(p.power_w)} W`;
    default: return p.message ?? p.type ?? '';
  }
}

export default function MheView() {
  // The map and the trend share one metric selection so a change re-shades rooms and re-plots lines.
  const [metric, setMetric] = useState('co2_ppm');
  return <ServicePanel id="mhe" title="Mars Habitation Experiment" controls={controls} summarize={summarize}
    description="Five crew members · Nine rooms · A 90-day isolation mission"
    resource={{ href: '/resources/mars-habitation-experiment-room-layout.svg', label: 'Habitat room layout' }}>
    <HabitatMap metric={metric} onMetric={setMetric} />
    <CrewPanel />
    <MheTrend metric={metric} onMetric={setMetric} />
  </ServicePanel>;
}
