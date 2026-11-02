// Pure OWT domain model: plant capacities, spec-derived scales, and snapshot/series builders
// over live-store rows and replay records. Kept free of React and stores so the mapping stays
// unit-testable and the view components lean. Field names follow arl-owt-spec §2.

export const INTAKE_CAPACITY_L = 20000;    // spec §1: greywater collection tank
export const STORAGE_CAPACITY_L = 50000;   // spec §1: clean water storage
export const BACKWASH_COST_L = 500;        // spec §3: a backwash draws 500 L of clean water
export const MAX_CLEANING_RATE_LPH = 600;  // spec §3: set point ceiling
export const MAX_RESERVE_L = 40000;        // spec §3: storage reserve ceiling

export const VIEWBOX = { w: 760, h: 400 };

// Plant topology (spec §1 table). Only the two tanks carry a capacity.
export const ENTITIES = [
  { id: 'intake', label: 'Intake tank', short: 'Intake', role: 'Greywater collection', capacity: INTAKE_CAPACITY_L, colour: '#8a6a4a' },
  { id: 'treatment', label: 'Treatment plant', short: 'Treatment', role: 'Filtration · UV · dosing', capacity: null, colour: '#3f87a2' },
  { id: 'storage', label: 'Storage tank', short: 'Storage', role: 'Clean water for reuse', capacity: STORAGE_CAPACITY_L, colour: '#2ea06e' },
  { id: 'global', label: 'Plant totals', short: 'Plant', role: 'Consumption · power · recycling', capacity: null, colour: '#7a5bb0' },
];
export const ENTITY_BY_ID = Object.fromEntries(ENTITIES.map((entity) => [entity.id, entity]));
export const ENTITY_IDS = ENTITIES.map((entity) => entity.id);

// Diagram geometry, laid out left to right along the water path: intake → treatment → storage,
// with the evaporation pond branch below the intake and the brine reject below the plant. The
// greywater inlet enters the intake from the top so its label never collides with the tank.
export const LAYOUT = {
  intake: { x: 60, y: 74, w: 130, h: 206 },
  treatment: { x: 250, y: 74, w: 248, h: 206 },
  storage: { x: 562, y: 74, w: 164, h: 206 },
  pond: { x: 10, y: 320, w: 180, h: 54 },
  pipeY: 177,
  inlet: { x: 125, head: 42, branch: 54 },
  pondEntryY: 320,
  brineEndY: 330,
};

// Per-entity readings as reported on telemetry/water. `limit` names the spec §4 cue below.
export const READINGS = {
  intake: [
    { field: 'unclean_volume_l', label: 'Unclean volume', unit: 'L', decimals: 0, capacity: INTAKE_CAPACITY_L },
  ],
  treatment: [
    { field: 'cleaning_rate_lph', label: 'Cleaning rate', unit: 'L/h', decimals: 0 },
    { field: 'filter_health_pct', label: 'Filter health', unit: '%', decimals: 1, limit: 'filter' },
    { field: 'turbidity_ntu', label: 'Turbidity', unit: 'NTU', decimals: 2, limit: 'turbidity' },
    { field: 'ph', label: 'pH', unit: '', decimals: 2, limit: 'ph' },
    { field: 'pump_status', label: 'Pump', unit: '', enum: true },
  ],
  storage: [
    { field: 'clean_volume_l', label: 'Clean volume', unit: 'L', decimals: 0, capacity: STORAGE_CAPACITY_L },
  ],
  global: [
    { field: 'consumed_l', label: 'Consumed since last report', unit: 'L', decimals: 0 },
    { field: 'power_w', label: 'Plant power', unit: 'W', decimals: 0 },
    { field: 'recycling_efficiency_pct', label: 'Recycling efficiency', unit: '%', decimals: 1, limit: 'recycling' },
  ],
};

// Retained state items per entity (spec §2.2). `kind` drives formatting in the detail panel.
export const STATE_ITEMS = {
  intake: [{ item: 'diverted', label: 'Intake diverted', kind: 'boolean' }],
  treatment: [
    { item: 'enabled', label: 'Treatment enabled', kind: 'boolean' },
    { item: 'rate_setpoint_lph', label: 'Rate set point', kind: 'number', unit: 'L/h' },
  ],
  storage: [{ item: 'reserve_l', label: 'Storage reserve', kind: 'number', unit: 'L' }],
  global: [
    { item: 'online', label: 'Service online', kind: 'boolean' },
    { item: 'active_alerts', label: 'Active alert ids', kind: 'list' },
  ],
};

// Trend series. One metric may be fed by different payload fields per entity, which is what makes
// "tank volumes" a single comparable chart: intake greywater against storage clean water.
export const SERIES = {
  tank_volume_l: {
    key: 'tank_volume_l', label: 'Tank volumes', unit: 'L', decimals: 0, domain: [0, STORAGE_CAPACITY_L],
    fields: { intake: 'unclean_volume_l', storage: 'clean_volume_l' },
    note: 'Greywater waiting in the intake against clean water held in storage.',
  },
  cleaning_rate_lph: {
    key: 'cleaning_rate_lph', label: 'Cleaning rate', unit: 'L/h', decimals: 0, domain: [0, MAX_CLEANING_RATE_LPH],
    fields: { treatment: 'cleaning_rate_lph' }, note: 'Rate the plant is actually treating; 0 when disabled, backwashing or faulted.',
  },
  filter_health_pct: {
    key: 'filter_health_pct', label: 'Filter health', unit: '%', decimals: 1, domain: [0, 100],
    fields: { treatment: 'filter_health_pct' }, note: 'Falls as water is treated; a backwash restores most of it.',
  },
  turbidity_ntu: {
    key: 'turbidity_ntu', label: 'Turbidity', unit: 'NTU', decimals: 2, domain: [0, 2],
    fields: { treatment: 'turbidity_ntu' }, note: 'Cloudiness of treated water; the Water Quality alert starts at 1.0 NTU.',
  },
  ph: {
    key: 'ph', label: 'pH', unit: '', decimals: 2, domain: [6, 9],
    fields: { treatment: 'ph' }, note: 'Acidity of treated water; 7 is neutral and the alert limits are 6.5–8.5.',
  },
  consumed_l: {
    key: 'consumed_l', label: 'Water consumed', unit: 'L', decimals: 0, domain: [0, 400],
    fields: { global: 'consumed_l' }, note: 'Resident use since the previous report.',
  },
  power_w: {
    key: 'power_w', label: 'Plant power', unit: 'W', decimals: 0, domain: [0, 12000],
    fields: { global: 'power_w' }, note: 'UV and pump load of the plant.',
  },
  recycling_efficiency_pct: {
    key: 'recycling_efficiency_pct', label: 'Recycling efficiency', unit: '%', decimals: 1, domain: [0, 150],
    fields: { global: 'recycling_efficiency_pct' }, note: 'Clean water returned over water consumed, trailing 24 h; the Low Recycling alert starts at 70 %.',
  },
};
export const SERIES_KEYS = Object.keys(SERIES);

// Distinct, legible line colours per entity for the trend chart.
export const SERIES_COLORS = { intake: '#8a6a4a', treatment: '#3f87a2', storage: '#2ea06e', global: '#7a5bb0' };

// Spec §4 limits, used only as at-a-glance cues. The platform alert annunciator stays authoritative.
export const QUALITY = {
  max_turbidity_ntu: 1.0, ph_min: 6.5, ph_max: 8.5,
  min_filter_pct: 20, min_recycling_pct: 70,
};
export const TONE_COLOR = { ok: '#2ea06e', warn: '#c9902a', bad: '#c43c48' };

export function formatNumber(value, decimals = 0) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : '—';
}

// Reading value as displayed, including the enum and null cases the spec allows.
export function formatReading(reading, value) {
  if (reading.enum) return value ?? '—';
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return formatNumber(value, reading.decimals);
}

// Tone a reading against its spec limit. Numeric limits mirror the documented alert thresholds.
export function readingTone(field, value) {
  if (field === 'pump_status') return value === 'fault' ? 'bad' : value === 'off' ? 'warn' : '';
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  switch (field) {
    case 'turbidity_ntu':
      return value > QUALITY.max_turbidity_ntu ? 'bad' : value > QUALITY.max_turbidity_ntu / 2 ? 'warn' : '';
    case 'ph':
      if (value < QUALITY.ph_min || value > QUALITY.ph_max) return 'bad';
      return value < QUALITY.ph_min + 0.3 || value > QUALITY.ph_max - 0.3 ? 'warn' : '';
    case 'filter_health_pct':
      return value < QUALITY.min_filter_pct ? 'bad' : value < 50 ? 'warn' : '';
    case 'recycling_efficiency_pct':
      return value < QUALITY.min_recycling_pct ? 'warn' : '';
    default: return '';
  }
}

// Simulator-time helpers: observedAt already carries the envelope `ts` (spec §1.2), so ages are
// measured against the newest sample seen, never the browser clock.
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

// Turns live-store rows or replay records (identical shape) into a structured plant model. Every
// entity is pre-seeded so the diagram renders before the first 30-minute observation arrives.
export function buildSnapshot(rows) {
  const entities = Object.fromEntries(ENTITY_IDS.map((id) => [id,
    { id, telemetry: null, at: null, state: {}, backwash: null }]));
  let streams = 0;
  for (const row of rows) {
    if (row.service !== 'owt' || !row.payload) continue;
    const target = entities[row.entityId];
    if (!target) continue;
    streams += 1;
    if (row.kind === 'telemetry') { target.telemetry = row.payload; target.at = row.observedAt ?? null; }
    else if (row.kind === 'state') target.state[row.stream] = row.payload.value;
    else if (row.kind === 'events' && row.stream === 'backwash') target.backwash = row.payload;
  }
  return { entities, streams, now: simNow(rows) };
}

// Point-in-time snapshot from persisted records: newest record per (entity, kind, stream) at or
// before `asOf`, then the same builder. Drives history scrubbing of the diagram.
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

// Buckets telemetry records into per-entity, time-sorted sample arrays. Every OWT measurement
// shares the single `water` stream, so one bucket pass serves every series.
export function bucketSeries(records) {
  const series = new Map();
  for (const record of records) {
    if (record.kind !== 'telemetry' || record.stream !== 'water') continue;
    const ts = rowTs(record);
    if (ts === null) continue;
    const arr = series.get(record.entityId) ?? [];
    arr.push({ ts, payload: record.payload });
    series.set(record.entityId, arr);
  }
  for (const arr of series.values()) arr.sort((a, b) => a.ts - b.ts);
  return series;
}

// Tank fill for the diagram: volume field, capacity from spec §1, and a clamped fraction. A null
// measurement (allowed by the spec) yields a missing level rather than a fabricated one.
export function tankLevel(snapshot, entityId) {
  const entity = ENTITY_BY_ID[entityId];
  const reading = READINGS[entityId]?.[0];
  const value = snapshot.entities[entityId]?.telemetry?.[reading?.field];
  const fraction = typeof value === 'number' && Number.isFinite(value) && entity?.capacity
    ? Math.min(1, Math.max(0, value / entity.capacity)) : null;
  return { value, capacity: entity?.capacity ?? null, fraction };
}

// Ids from the retained global `active_alerts` state, in the order the service raised them.
export function activeAlertIds(snapshot) {
  const value = snapshot.entities.global.state.active_alerts;
  return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
}
