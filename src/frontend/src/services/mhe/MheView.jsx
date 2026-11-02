import { ServicePanel } from '../../core/ServicePanel.jsx';

const controls = [
  { key: 'adjust_temperature', entity: 'common', value: 295 },
  { key: 'adjust_humidity', entity: 'common', value: 50 },
  { key: 'ventilation', entity: 'common', value: 100 },
  { key: 'environmental_systems', entity: 'common', value: true },
  { key: 'seal_room', entity: 'common', value: false },
  { key: 'lighting_schedule', entity: 'common', value: { start: '07:00', end: '22:00', level_lux: 500 } },
  { key: 'crew_wellness_check', entity: 'crew-1', value: true },
  { key: 'cycle_airlock', entity: 'airlock', value: 'pressurise' },
  { key: 'irrigation_schedule', entity: 'hydroponics', value: { start: '07:00', end: '08:00', volume_l: 40 } },
];

export default function MheView() {
  return <ServicePanel id="mhe" title="Mars Habitation Experiment" controls={controls}
    description="Five crew members · Nine rooms · A 90-day isolation mission"
    resource={{ href: '/resources/mars-habitation-experiment-room-layout.svg', label: 'Habitat room layout' }} />;
}
