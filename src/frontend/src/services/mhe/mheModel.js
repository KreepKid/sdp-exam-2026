// Pure MHE domain model: habitat geometry, spec-derived metric scales, and snapshot/series
// builders over live-store rows and replay records. Kept free of React and stores so the
// mapping stays unit-testable and the view components lean. Field names follow arl-mhe-spec §2.

// Room rectangles reproduce docs/arl-resources/mars-habitation-experiment-room-layout.svg.
// quarters-n is the private room of crew-n; volumes are spec §1 (m³).
export const VIEWBOX = { w: 720, h: 560 };
export const ROOMS = [
  { id: 'quarters-1', label: 'Quarters 1', short: 'Q1', x: 40, y: 40, w: 120, h: 120, volume: 20, crew: 'crew-1' },
  { id: 'quarters-2', label: 'Quarters 2', short: 'Q2', x: 170, y: 40, w: 120, h: 120, volume: 20, crew: 'crew-2' },
  { id: 'quarters-3', label: 'Quarters 3', short: 'Q3', x: 300, y: 40, w: 120, h: 120, volume: 20, crew: 'crew-3' },
  { id: 'quarters-4', label: 'Quarters 4', short: 'Q4', x: 430, y: 40, w: 120, h: 120, volume: 20, crew: 'crew-4' },
  { id: 'quarters-5', label: 'Quarters 5', short: 'Q5', x: 560, y: 40, w: 120, h: 120, volume: 20, crew: 'crew-5' },
  { id: 'common', label: 'Common', short: 'Common', x: 40, y: 160, w: 380, h: 200, volume: 90 },
  { id: 'lab', label: 'Lab', short: 'Lab', x: 420, y: 160, w: 260, h: 200, volume: 60 },
  { id: 'hydroponics', label: 'Hydroponics', short: 'Hydro', x: 40, y: 360, w: 490, h: 160, volume: 50 },
  { id: 'airlock', label: 'Airlock', short: 'Airlock', x: 530, y: 360, w: 150, h: 160, volume: 12 },
];
export const ROOM_BY_ID = Object.fromEntries(ROOMS.map((room) => [room.id, room]));
export const CREW = ['crew-1', 'crew-2', 'crew-3', 'crew-4', 'crew-5'];

// Metric scales. Domains and ramp directions come from spec baselines: CO₂ ~420 ppm in an
// empty ventilated room and climbs when sealed/occupied; O₂ ~209,000 ppm; comfort ~294 K and
// ~50 % RH; ventilation 0–400 m³/h where 0 means sealed, disabled or failed; airlock drops to
// ~0.7 kPa depressurised. `highBad`/`lowBad`/`diverging`/`neutral` set the colour direction.
export const METRICS = {
  co2_ppm: { key: 'co2_ppm', label: 'CO₂', unit: 'ppm', field: 'co2_ppm', stream: 'environment', scope: 'room', domain: [400, 5000], ramp: 'highBad', decimals: 0 },
  oxygen_ppm: { key: 'oxygen_ppm', label: 'Oxygen', unit: 'ppm', field: 'oxygen_ppm', stream: 'environment', scope: 'room', domain: [185000, 212000], ramp: 'lowBad', decimals: 0 },
  temperature_k: { key: 'temperature_k', label: 'Temperature', unit: 'K', field: 'temperature_k', stream: 'environment', scope: 'room', domain: [285, 300], ramp: 'diverging', mid: 294, decimals: 1 },
  humidity_pct: { key: 'humidity_pct', label: 'Humidity', unit: '%', field: 'humidity_pct', stream: 'environment', scope: 'room', domain: [20, 80], ramp: 'diverging', mid: 50, decimals: 0 },
  ventilation_m3h: { key: 'ventilation_m3h', label: 'Ventilation', unit: 'm³/h', field: 'ventilation_m3h', stream: 'environment', scope: 'room', domain: [0, 400], ramp: 'lowBad', decimals: 0 },
  pressure_kpa: { key: 'pressure_kpa', label: 'Pressure', unit: 'kPa', field: 'pressure_kpa', stream: 'environment', scope: 'room', domain: [0, 110], ramp: 'lowBad', decimals: 1 },
  lighting_lux: { key: 'lighting_lux', label: 'Lighting', unit: 'lx', field: 'lighting_lux', stream: 'environment', scope: 'room', domain: [0, 30000], ramp: 'neutral', decimals: 0 },
  crew_count: { key: 'crew_count', label: 'Crew count', unit: '', field: 'crew_count', stream: 'environment', scope: 'room', domain: [0, 5], ramp: 'neutral', decimals: 0 },
};
export const ROOM_METRICS = ['co2_ppm', 'oxygen_ppm', 'temperature_k', 'humidity_pct',
  'ventilation_m3h', 'pressure_kpa', 'lighting_lux', 'crew_count'];

// Crew vitals (spec §2.1.5). spo2 drops in high-CO₂ rooms; limits mirror the alert thresholds.
export const VITALS = {
  heart_rate_bpm: { label: 'Heart rate', unit: 'bpm', decimals: 0, lo: 40, hi: 150 },
  body_temperature_k: { label: 'Body temp', unit: 'K', decimals: 2, hi: 311.15 },
  respiratory_rate_bpm: { label: 'Respiratory', unit: '/min', decimals: 0, hi: 30 },
  spo2_pct: { label: 'SpO₂', unit: '%', decimals: 1, lo: 92 },
  movement: { label: 'Movement', unit: '', decimals: 2 },
};

// Distinct line colours for the nine rooms, ordered to stay legible on the light panel.
export const ROOM_COLORS = {
  'quarters-1': '#c43c48', 'quarters-2': '#e0803c', 'quarters-3': '#c9a227',
  'quarters-4': '#5a9e3f', 'quarters-5': '#2ea06e', common: '#2b8a9e',
  lab: '#3f6fb5', hydroponics: '#7a5bb0', airlock: '#a44a86',
};

const GREEN = [46, 160, 110];
const AMBER = [224, 170, 60];
const RED = [196, 60, 72];
const BLUE = [70, 130, 190];
const RAMPS = {
  highBad: [[0, GREEN], [0.55, AMBER], [1, RED]],
  lowBad: [[0, RED], [0.45, AMBER], [1, GREEN]],
  diverging: [[0, BLUE], [0.5, GREEN], [1, RED]],
  neutral: [[0, [228, 238, 238]], [1, [23, 102, 95]]],
};
const clamp01 = (t) => (Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0);

function sampleRamp(stops, t) {
  const x = clamp01(t) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i][1]; const b = stops[i + 1][1];
  return [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * f));
}

// Ramp position for a value: diverging metrics fold around a comfort midpoint so both
// extremes read as "bad"; the rest scale linearly across their domain.
function rampT(metric, value) {
  const [min, max] = metric.domain;
  if (metric.ramp === 'diverging') {
    const mid = metric.mid;
    return value <= mid
      ? clamp01(0.5 * (value - min) / Math.max(1e-9, mid - min))
      : clamp01(0.5 + 0.5 * (value - mid) / Math.max(1e-9, max - mid));
  }
  return clamp01((value - min) / Math.max(1e-9, max - min));
}

const luminance = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

// Fill + readable label colour for a metric value. Missing (null / non-finite) measurements —
// the spec allows any reading to be null — render as a neutral, explicitly "no data" cell.
export function metricFill(metricKey, value) {
  const metric = METRICS[metricKey];
  if (!metric || typeof value !== 'number' || !Number.isFinite(value)) {
    return { fill: '#eef2f2', text: '#7c9096', missing: true };
  }
  const rgb = sampleRamp(RAMPS[metric.ramp], rampT(metric, value));
  return { fill: `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`, text: luminance(rgb) > 0.62 ? '#123028' : '#ffffff', missing: false };
}

export function formatMetric(metricKey, value) {
  const metric = METRICS[metricKey];
  if (!metric || typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toLocaleString(undefined, {
    minimumFractionDigits: metric.decimals, maximumFractionDigits: metric.decimals,
  });
}

export function formatNumber(value, decimals = 0) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '—';
}

const celsius = (k) => (typeof k === 'number' && Number.isFinite(k) ? `${(k - 273.15).toFixed(1)} °C` : null);
export const kelvinToCelsius = celsius;

// Simulator-time helpers: observedAt already carries the envelope `ts` (spec §1.2), so ages are
// measured against the newest sample seen, never the browser clock which differs from mission time.
export const rowTs = (row) => (typeof row?.payload?.ts === 'number' ? row.payload.ts : Date.parse(row?.observedAt ?? '') || null);

export function simNow(rows) {
  let now = null;
  for (const row of rows) { const ts = rowTs(row); if (ts !== null && (now === null || ts > now)) now = ts; }
  return now;
}

export function ageLabel(ts, nowMs) {
  if (ts === null || nowMs === null) return '';
  const s = Math.max(0, Math.round((nowMs - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${(s / 3600).toFixed(1)}h ago`;
  return `${(s / 86400).toFixed(1)}d ago`;
}

// Turns live-store rows or replay records (identical shape) into a structured habitat model.
// Every room and crew member is pre-seeded so the map renders before the first observation.
export function buildSnapshot(rows) {
  const rooms = Object.fromEntries(ROOMS.map((room) => [room.id,
    { id: room.id, env: null, envAt: null, state: {}, extra: {}, extraAt: {} }]));
  const crew = Object.fromEntries(CREW.map((id) => [id, { id, vitals: null, at: null }]));
  const habitat = { telemetry: null, state: {}, at: null };
  let streams = 0;
  for (const row of rows) {
    if (row.service !== 'mhe' || !row.payload) continue;
    streams += 1;
    const ts = rowTs(row);
    const at = row.observedAt ?? null;
    if (row.kind === 'telemetry') {
      if (row.stream === 'environment' && rooms[row.entityId]) { rooms[row.entityId].env = row.payload; rooms[row.entityId].envAt = at; }
      else if (row.stream === 'vitals' && crew[row.entityId]) { crew[row.entityId].vitals = row.payload; crew[row.entityId].at = at; }
      else if (row.stream === 'habitat') { habitat.telemetry = row.payload; habitat.at = at; }
      else if (rooms[row.entityId]) { rooms[row.entityId].extra[row.stream] = row.payload; rooms[row.entityId].extraAt[row.stream] = at; }
    } else if (row.kind === 'state') {
      if (row.entityId === 'global') habitat.state[row.stream] = row.payload.value;
      else if (rooms[row.entityId]) rooms[row.entityId].state[row.stream] = row.payload.value;
    }
  }
  return { rooms, crew, habitat, streams, now: simNow(rows) };
}

// Point-in-time snapshot from a set of persisted records: keep the newest record per
// (entity, kind, stream) at or before `asOf`, then reuse buildSnapshot. Drives history scrubbing.
export function snapshotAt(records, asOf) {
  const best = new Map();
  for (const record of records) {
    const ts = rowTs(record);
    if (ts === null || (asOf !== null && ts > asOf)) continue;
    const key = `${record.entityId}|${record.kind}|${record.stream}`;
    const prev = best.get(key);
    if (!prev || ts >= rowTs(prev)) best.set(key, record);
  }
  return buildSnapshot([...best.values()]);
}

// Buckets telemetry records into per-entity, time-sorted sample arrays for the trend chart.
export function bucketSeries(records, stream) {
  const series = new Map();
  for (const record of records) {
    if (record.kind !== 'telemetry' || record.stream !== stream) continue;
    const ts = rowTs(record);
    if (ts === null) continue;
    const arr = series.get(record.entityId) ?? [];
    arr.push({ ts, payload: record.payload });
    series.set(record.entityId, arr);
  }
  for (const arr of series.values()) arr.sort((a, b) => a.ts - b.ts);
  return series;
}

// Crew member numbers for map dots, and where each is. A crew member is placed in a room only
// from a live `location`; 'outside' means EVA, and 'unknown' means no vitals yet (or an
// unrecognized location) — kept apart so the map never implies a crew member is outside on EVA
// when their wearable has simply not reported.
export function crewLocations(snapshot) {
  const byRoom = new Map(ROOMS.map((room) => [room.id, []]));
  const outside = [];
  const unknown = [];
  for (const id of CREW) {
    const location = snapshot.crew[id]?.vitals?.location;
    const n = Number(id.split('-')[1]);
    if (typeof location === 'string' && byRoom.has(location)) byRoom.get(location).push(n);
    else if (location === 'outside') outside.push(n);
    else unknown.push(n);
  }
  return { byRoom, outside, unknown };
}
