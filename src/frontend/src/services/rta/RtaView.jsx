import { ServicePanel } from '../../core/ServicePanel.jsx';
import { ScanImagePanel } from './ScanImagePanel.jsx';

const controls = [
  { key: 'start_scan', entity: 'main', value: true },
  { key: 'pause_scan', entity: 'main', value: true },
  { key: 'cancel_scan', entity: 'main', value: true },
  { key: 'schedule_scan', entity: 'main', value: 0 },
  { key: 'set_target', entity: 'main', value: 'tgt-cen' },
  { key: 'set_observation_frequency', entity: 'main', value: 1.42e9 },
  { key: 'assign_subarray', entity: 'dish-001', value: 'main' },
  { key: 'adjust_azimuth', entity: 'dish-001', value: 0 },
  { key: 'adjust_elevation', entity: 'dish-001', value: 1 },
  { key: 'enable_dish', entity: 'dish-001', value: true },
  { key: 'stow_dish', entity: 'dish-001', value: true },
  { key: 'request_recalibration', entity: 'dish-001', value: true },
];

const deg = (rad) => typeof rad === 'number' ? `${(rad * 180 / Math.PI).toFixed(1)}°` : '—';
const num = (value, unit, digits = 1) => typeof value === 'number' ? `${value.toFixed(digits)} ${unit}` : '—';

// One-line reading from the spec's field names; raw payload stays available under the row.
function summarize(row) {
  const p = row.payload;
  if (row.kind === 'state') {
    const value = p.value;
    if (value && typeof value === 'object' && !Array.isArray(value) && 'azimuth_rad' in value) {
      return `az ${deg(value.azimuth_rad)} · el ${deg(value.elevation_rad)}`;
    }
    if (row.stream === 'last_calibration' && typeof value === 'number') return new Date(value).toLocaleString();
    return Array.isArray(value) ? `${value.length} items` : String(value ?? 'null');
  }
  if (row.kind === 'telemetry') {
    const parts = [num(p.temperature_k, 'K'), `az ${deg(p.azimuth_rad)}`, `el ${deg(p.elevation_rad)}`,
      num(p.power_w, 'W', 0), p.fault_code === 'none' ? (p.status ? 'in service' : 'out of service') : `fault: ${p.fault_code}`];
    if (row.stream === 'scan') {
      parts.push(p.scan_id ?? '', num(p.snr_db, 'dB'),
        `progress ${typeof p.scan_progress === 'number' ? num(p.scan_progress * 100, '%', 0) : '—'}`);
    }
    return parts.filter(Boolean).join(' · ');
  }
  return p.message ?? p.type ?? '';
}

export default function RtaView() {
  return <ServicePanel id="rta" title="Radio Telescope Array" controls={controls} summarize={summarize}
    description="100 dishes · Dynamic sub-arrays · One-second scan observations"
    resource={{ href: '/resources/arl.geojson', label: 'ARL site geometry' }}>
    <ScanImagePanel />
  </ServicePanel>;
}
