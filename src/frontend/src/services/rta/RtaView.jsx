import { ServicePanel } from '../../core/ServicePanel.jsx';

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

export default function RtaView() {
  return <ServicePanel id="rta" title="Radio Telescope Array" controls={controls}
    description="100 dishes · Dynamic sub-arrays · One-second scan observations"
    resource={{ href: '/resources/arl.geojson', label: 'ARL site geometry' }} />;
}
