import { ServicePanel } from '../../core/ServicePanel.jsx';

const controls = [
  { key: 'enable_treatment', entity: 'treatment', value: true },
  { key: 'cleaning_rate', entity: 'treatment', value: 350 },
  { key: 'filter_backwash', entity: 'treatment', value: true },
  { key: 'divert_intake', entity: 'intake', value: false },
  { key: 'storage_reserve', entity: 'storage', value: 5000 },
];

export default function OwtView() {
  return <ServicePanel id="owt" title="On-demand Water Treatment" controls={controls}
    description="Intake, treatment, and storage · Water quality and recycling efficiency"
    resource={{ href: '/resources/arl_map.pdf', label: 'ARL campus map' }} />;
}
