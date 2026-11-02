import { useEffect } from 'react';
import { ServicePanel } from '../../core/ServicePanel.jsx';
import { OwtDiagram } from './OwtDiagram.jsx';
import { OwtControls } from './OwtControls.jsx';
import { OwtTrend } from './OwtTrend.jsx';
import { formatNumber } from './owtModel.js';
import { useOwtStore } from './owtStore.js';

// All five documented OWT controls (arl-owt-spec §3). Defaults satisfy the backend OwtService
// schema; the operator edits the target entity and JSON value before the guarded send. The
// dedicated control panel below offers purpose-built widgets for the same five controls.
const controls = [
  { key: 'enable_treatment', entity: 'treatment', value: true },
  { key: 'cleaning_rate', entity: 'treatment', value: 350 },
  { key: 'filter_backwash', entity: 'treatment', value: true },
  { key: 'divert_intake', entity: 'intake', value: false },
  { key: 'storage_reserve', entity: 'storage', value: 5000 },
];

// One-line reading per stream so the raw list beneath the visualization is scannable; the full
// envelope stays available when a row is expanded.
function summarize(row) {
  const p = row.payload ?? {};
  if (row.kind === 'state') {
    const value = p.value;
    return `${row.stream} = ${Array.isArray(value) ? (value.length ? value.join(', ') : 'none') : String(value ?? 'null')}`;
  }
  if (row.kind === 'events') return `${row.stream} · ${p.state ?? p.event ?? ''}`.trim();
  if (row.stream !== 'water') return p.message ?? p.type ?? '';
  switch (row.entityId) {
    case 'intake':
      return `${formatNumber(p.unclean_volume_l, 0)} L greywater waiting`;
    case 'treatment':
      return `pump ${p.pump_status ?? '—'} · ${formatNumber(p.cleaning_rate_lph, 0)} L/h · `
        + `${formatNumber(p.turbidity_ntu, 2)} NTU · pH ${formatNumber(p.ph, 2)} · filters ${formatNumber(p.filter_health_pct, 1)} %`;
    case 'storage':
      return `${formatNumber(p.clean_volume_l, 0)} L clean water`;
    case 'global':
      return `${formatNumber(p.consumed_l, 0)} L consumed · ${formatNumber(p.power_w, 0)} W · `
        + `${formatNumber(p.recycling_efficiency_pct, 1)} % recycled`;
    default: return '';
  }
}

export default function OwtView() {
  // Water telemetry is not retained, so a backend restart leaves the live cache without a reading
  // until the next 30-minute report; seed from the newest persisted report once on mount.
  useEffect(() => { void useOwtStore.getState().seedPersisted(); }, []);
  return <ServicePanel id="owt" title="On-demand Water Treatment" controls={controls} summarize={summarize}
    description="Intake, treatment, and storage · Water quality and recycling efficiency"
    resource={{ href: '/resources/arl_map.pdf', label: 'ARL campus map' }}>
    <OwtDiagram />
    <OwtControls />
    <OwtTrend />
  </ServicePanel>;
}
