import { EVENTS } from '@arl/shared';
import { useSensitiveAction } from '../../core/SensitiveActions.jsx';
import { useLiveStore } from '../../core/stores/liveStore.js';
import {
  CREW, ROOM_BY_ID, VITALS, ageLabel, formatNumber, kelvinToCelsius,
} from './mheModel.js';
import { useMheSnapshot } from './mheStore.js';

// A vital outside its spec limit (arl-mhe-spec §4) is flagged; the platform's own alert
// annunciator remains the authoritative source, this is an at-a-glance cue on the card.
function vitalTone(key, value) {
  const spec = VITALS[key];
  if (!spec || typeof value !== 'number' || !Number.isFinite(value)) return '';
  if (spec.lo !== undefined && value < spec.lo) return ' warn';
  if (spec.hi !== undefined && value > spec.hi) return ' warn';
  return '';
}

const locationLabel = (location) => {
  if (location === 'outside') return 'Outside (EVA)';
  return ROOM_BY_ID[location]?.label ?? location ?? '—';
};

function CrewCard({ id, data, now, canAct, onWellness }) {
  const v = data.vitals ?? {};
  const age = data.at ? ageLabel(new Date(data.at).getTime(), now) : '';
  const movement = typeof v.movement === 'number' ? Math.min(1, Math.max(0, v.movement)) : null;
  return <article className={`crew-card${data.vitals ? '' : ' idle'}`}>
    <header>
      <strong>{id}</strong>
      <span className="crew-location">{locationLabel(v.location)}</span>
    </header>
    {!data.vitals && <p className="muted">No <code>telemetry/vitals</code> yet. Vitals report every 60 s
      while the wearable is on; absence may mean it is offline.</p>}
    {data.vitals && <dl>
      {Object.entries(VITALS).filter(([key]) => key !== 'movement').map(([key, spec]) => (
        <div key={key} className={vitalTone(key, v[key])}>
          <dt>{spec.label}</dt>
          <dd>{formatNumber(v[key], spec.decimals)} <small>{spec.unit}</small>
            {key === 'body_temperature_k' && kelvinToCelsius(v[key]) ? <em>{kelvinToCelsius(v[key])}</em> : null}</dd>
        </div>))}
    </dl>}
    <div className="crew-movement"><span>Movement</span>
      <div className="meter"><i style={{ width: `${movement === null ? 0 : movement * 100}%` }} /></div>
      <b>{movement === null ? '—' : movement.toFixed(2)}</b></div>
    <footer>
      <small>{age ? `Last vitals ${age}` : 'awaiting'}</small>
      <button className="secondary" disabled={!canAct} onClick={onWellness}>Wellness check</button>
    </footer>
  </article>;
}

function Systems({ snapshot }) {
  const hydro = snapshot.rooms.hydroponics?.extra?.hydroponics ?? {};
  const irrigation = snapshot.rooms.hydroponics?.state?.irrigation_schedule;
  const airlock = snapshot.rooms.airlock?.extra?.airlock ?? {};
  const lab = snapshot.rooms.lab?.extra?.equipment ?? {};
  const water = typeof hydro.water_level_l === 'number' ? Math.min(100, (hydro.water_level_l / 400) * 100) : 0;
  return <div className="habitat-systems">
    <div className="system">
      <h4>Hydroponics</h4>
      <div className="meter tall"><i style={{ width: `${water}%` }} /></div>
      <dl>
        <div><dt>Reservoir</dt><dd>{formatNumber(hydro.water_level_l, 0)} / 400 L</dd></div>
        <div><dt>Nutrient EC</dt><dd>{formatNumber(hydro.nutrient_ec_mscm, 2)} mS/cm</dd></div>
        <div><dt>Water pH</dt><dd>{formatNumber(hydro.water_ph, 2)}</dd></div>
        <div><dt>Growth stage</dt><dd>{hydro.growth_stage ?? '—'}</dd></div>
        <div><dt>Est. yield</dt><dd>{formatNumber(hydro.estimated_yield_kg, 1)} kg</dd></div>
        {irrigation && <div><dt>Irrigation</dt><dd>{irrigation.start}–{irrigation.end} · {formatNumber(irrigation.volume_l, 0)} L</dd></div>}
      </dl>
    </div>
    <div className="system">
      <h4>Airlock</h4>
      <dl>
        <div><dt>State</dt><dd>{airlock.airlock_state ?? '—'}</dd></div>
        <div><dt>Inner door</dt><dd>{airlock.inner_door ?? '—'}</dd></div>
        <div><dt>Outer door</dt><dd>{airlock.outer_door ?? '—'}</dd></div>
        <div><dt>EVA</dt><dd>{airlock.eva_in_progress ? 'in progress' : 'none'}</dd></div>
        <div><dt>Pressure</dt><dd>{formatNumber(snapshot.rooms.airlock?.env?.pressure_kpa, 1)} kPa</dd></div>
      </dl>
    </div>
    <div className="system">
      <h4>Lab equipment</h4>
      <p className={`equipment ${lab.equipment_status ?? ''}`}>{lab.equipment_status ?? '—'}</p>
      <p className="muted">Room environment and lab equipment report every 300 s. Values come from the
        retained live snapshot{snapshot.now ? ` as of simulator time ${new Date(snapshot.now).toLocaleTimeString()}` : ''}.</p>
    </div>
  </div>;
}

export function CrewPanel() {
  const { snapshot, historical } = useMheSnapshot();
  const open = useSensitiveAction();
  const connected = useLiveStore((state) => state.connected);
  const broker = useLiveStore((state) => state.status?.broker);
  const canAct = connected && Boolean(broker) && !historical;
  const wellness = (id) => open({ event: EVENTS.CONTROL, label: `Crew wellness check · ${id}`,
    payload: { service: 'mhe', entityId: id, control: 'crew_wellness_check', value: true } });
  return <section className="panel crew-panel">
    <div className="section-heading">
      <div><p className="eyebrow">Five crew · vitals every 60 s</p><h3>Crew wellbeing</h3>
        <p className="muted">Wearable vitals and reported location. A wellness check asks a crew member to
          check in and is guarded by the same Researcher Code authorization as every control.</p></div>
      <span className={`badge${historical ? ' warning' : ''}`}>{historical ? 'Historical snapshot' : 'Live'}</span>
    </div>
    {historical && <p className="muted">Controls are disabled while viewing history. Return to live to act.</p>}
    <div className="crew-grid">
      {CREW.map((id) => <CrewCard key={id} id={id} data={snapshot.crew[id]} now={snapshot.now}
        canAct={canAct} onWellness={() => wellness(id)} />)}
    </div>
    <Systems snapshot={snapshot} />
  </section>;
}
