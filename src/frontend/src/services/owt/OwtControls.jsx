import { useState } from 'react';
import { EVENTS } from '@arl/shared';
import { useSensitiveAction } from '../../core/SensitiveActions.jsx';
import { useLiveStore } from '../../core/stores/liveStore.js';
import { useReplayActive } from '../../core/replay/replayStore.js';
import {
  BACKWASH_COST_L, MAX_CLEANING_RATE_LPH, MAX_RESERVE_L, formatNumber,
} from './owtModel.js';
import { useOwtSnapshot } from './owtStore.js';

// Broker/service acknowledgment states (spec §1.2) mapped to a tone. Accepted/in_progress/
// completed are progress, rejected/failed are terminal errors the operator must read.
const ACK_TONE = { accepted: 'ok', in_progress: 'warn', completed: 'ok', rejected: 'bad', failed: 'bad' };

// Last acknowledgment for one control, from the coalesced command store. Acknowledgement objects
// arrive in send order, so the final match is the newest.
function AckLine({ ack }) {
  if (!ack) return <p className="owt-ack pending">Awaiting the service acknowledgment for this control.</p>;
  return <p className={`owt-ack ${ACK_TONE[ack.state] ?? ''}`} role="status">
    <strong>{ack.state}</strong>
    {ack.progress !== undefined && ack.progress !== null ? ` · ${Math.round(ack.progress * 100)} %` : ''}
    {ack.reason ? ` · ${ack.reason}` : ''}
    {ack.detail ? ` · ${ack.detail}` : ''}
    <code>{ack.command_id.slice(0, 8)}</code>
  </p>;
}

// Every documented OWT control (spec §3) as a purpose-built widget. Each send opens the shared
// Researcher Code dialog in SensitiveActions and is authorized by the ARL API before the backend
// publishes to arl/owt/cmd/<entity>/<control> — this panel adds no path around that gate.
export function OwtControls() {
  const { snapshot, historical } = useOwtSnapshot();
  const open = useSensitiveAction();
  const connected = useLiveStore((state) => state.connected);
  const broker = useLiveStore((state) => state.status?.broker);
  const commands = useLiveStore((state) => state.commands);
  const replaying = useReplayActive();
  const [rate, setRate] = useState(null);
  const [reserve, setReserve] = useState(null);
  const [error, setError] = useState('');

  const canAct = connected && Boolean(broker) && !historical && !replaying;
  const treatment = snapshot.entities.treatment.state;
  const storage = snapshot.entities.storage;
  const intake = snapshot.entities.intake.state;
  const clean = storage.telemetry?.clean_volume_l;
  const enabled = treatment.enabled;
  const setpoint = typeof treatment.rate_setpoint_lph === 'number' ? treatment.rate_setpoint_lph : 350;
  const rateValue = rate ?? setpoint;
  const reserveValue = reserve ?? (typeof storage.state.reserve_l === 'number' ? storage.state.reserve_l : 5000);
  const lowStorage = typeof clean === 'number' && clean < BACKWASH_COST_L;
  const lastAck = (control) => Object.values(commands)
    .filter((ack) => ack.service === 'owt' && ack.control === control).at(-1);

  const send = (control, entityId, value, label) => open({ event: EVENTS.CONTROL, label,
    payload: { service: 'owt', entityId, control, value } });

  const submitRate = (event) => {
    event.preventDefault();
    if (!Number.isInteger(rateValue) || rateValue < 0 || rateValue > MAX_CLEANING_RATE_LPH) {
      setError(`Enter a whole number of litres per hour from 0 to ${MAX_CLEANING_RATE_LPH}.`); return;
    }
    setError('');
    send('cleaning_rate', 'treatment', rateValue, `Set cleaning rate · ${rateValue} L/h`);
  };
  const submitReserve = (event) => {
    event.preventDefault();
    if (!Number.isInteger(reserveValue) || reserveValue < 0 || reserveValue > MAX_RESERVE_L) {
      setError(`Enter a whole number of litres from 0 to ${formatNumber(MAX_RESERVE_L, 0)}.`); return;
    }
    setError('');
    send('storage_reserve', 'storage', reserveValue, `Set storage reserve · ${formatNumber(reserveValue, 0)} L`);
  };

  return <section className="panel owt-controls-panel">
    <div className="section-heading">
      <div><p className="eyebrow">Researcher authorization required</p><h3>Plant controls</h3>
        <p className="muted">Each command opens the Researcher Code dialog. The ARL API must authorize the
          code for OWT before the backend publishes to the broker, so a code is required even for a toggle.</p></div>
      <span className={`badge${!canAct ? ' warning' : ''}`}>
        {replaying ? 'Replay — controls locked' : historical ? 'History — controls locked'
          : canAct ? 'Live · gated' : 'Backend or broker unavailable'}</span>
    </div>
    {(historical || replaying) && <p className="muted">Controls are locked while replaying history. Return to
      live in the playback bar to act.</p>}
    {error && <p role="alert">{error}</p>}

    <div className="owt-control-grid">
      <article className="owt-control">
        <header><h4>Treatment enable</h4>
          <span className="badge">{enabled === undefined ? 'unknown' : enabled ? 'enabled' : 'disabled'}</span></header>
        <p className="muted">Turns the plant on or off. Disabling stops the pumps; the set point is retained.</p>
        <button disabled={!canAct} onClick={() => send('enable_treatment', 'treatment', enabled !== true,
          enabled ? 'Disable treatment plant' : 'Enable treatment plant')}>
          {enabled ? 'Disable treatment' : 'Enable treatment'}</button>
        <AckLine ack={lastAck('enable_treatment')} />
      </article>

      <article className="owt-control">
        <header><h4>Cleaning rate set point</h4>
          <span className="badge">{formatNumber(setpoint, 0)} L/h</span></header>
        <form onSubmit={submitRate}>
          <label>Rate ({formatNumber(rateValue, 0)} L/h)
            <input type="range" min={0} max={MAX_CLEANING_RATE_LPH} step={10} value={rateValue}
              disabled={!canAct} onChange={(event) => setRate(Number(event.target.value))} /></label>
          <button disabled={!canAct || rateValue === setpoint}>Set cleaning rate</button>
        </form>
        <p className="muted">0–600 L/h. Running hard (above about 450 L/h) clouds the water and wears the filters faster.</p>
        <AckLine ack={lastAck('cleaning_rate')} />
      </article>

      <article className="owt-control">
        <header><h4>Filter backwash</h4>
          <span className="badge">30 min · {formatNumber(BACKWASH_COST_L, 0)} L</span></header>
        <p className="muted">Pauses treatment for 30 minutes and restores most filter health. It draws 500 L of
          clean water, so the service rejects it when storage holds less.</p>
        {lowStorage && <p role="alert" className="notice">Storage holds {formatNumber(clean, 0)} L — below the
          {' '}{formatNumber(BACKWASH_COST_L, 0)} L a backwash needs. The service will reject this command.</p>}
        <button disabled={!canAct} onClick={() => send('filter_backwash', 'treatment', true, 'Start filter backwash')}>
          Start backwash</button>
        <AckLine ack={lastAck('filter_backwash')} />
      </article>

      <article className="owt-control">
        <header><h4>Divert intake</h4>
          <span className="badge">{intake.diverted ? 'diverted' : 'to intake'}</span></header>
        <p className="muted">Sends greywater to the evaporation pond instead of the intake. This protects the plant
          from contaminated water, but the water is lost.</p>
        <button disabled={!canAct} onClick={() => send('divert_intake', 'intake', intake.diverted !== true,
          intake.diverted ? 'Return greywater to intake' : 'Divert intake to evaporation pond')}>
          {intake.diverted ? 'Return to intake' : 'Divert to pond'}</button>
        <AckLine ack={lastAck('divert_intake')} />
      </article>

      <article className="owt-control">
        <header><h4>Storage reserve</h4>
          <span className="badge">{formatNumber(reserveValue, 0)} L</span></header>
        <form onSubmit={submitReserve}>
          <label>Minimum clean volume
            <input type="number" min={0} max={MAX_RESERVE_L} step={500} value={reserveValue} disabled={!canAct}
              onChange={(event) => setReserve(event.target.value === '' ? null : Number(event.target.value))} /></label>
          <button disabled={!canAct || reserveValue === storage.state.reserve_l}>Set storage reserve</button>
        </form>
        <p className="muted">Below this level the borehole supplies the residents, and that water is not recycled.</p>
        <AckLine ack={lastAck('storage_reserve')} />
      </article>
    </div>
    <p className="muted">Acknowledgment states come from the service itself: <code>accepted</code>,
      {' '}<code>in_progress</code> and <code>completed</code> are progress, <code>rejected</code> and
      {' '}<code>failed</code> are terminal. Broker delivery alone is never treated as execution.</p>
  </section>;
}
