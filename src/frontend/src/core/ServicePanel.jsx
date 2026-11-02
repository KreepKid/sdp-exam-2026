import { useMemo, useState } from 'react';
import { EVENTS } from '@arl/shared';
import { useLiveStore } from './stores/liveStore.js';
import { useSensitiveAction } from './SensitiveActions.jsx';
import { useReplayActive, useReplayCursor, useReplayRows } from './replay/replayStore.js';

// Explains an empty list by the stage that is actually failing, not with one generic message.
function emptyState(id, connected, status, filter) {
  if (filter) return ['No matching streams', 'No entity id, kind, or stream for this service contains the filter text.'];
  if (!connected) return ['Backend disconnected', 'The browser cannot reach the backend. Reconnecting automatically.'];
  if (status && !status.database) return ['Database unavailable', 'Live values still arrive, but nothing is being persisted until PostgreSQL is reachable.'];
  if (status && !(status.broker && status.subscribed)) return ['MQTT broker unavailable', 'The backend is not subscribed. Check MQTT_BROKER_ADDRESS and credentials; the backend retries every 2 s.'];
  return ['Subscribed, waiting for observations', `No arl/${id} message has arrived yet. Retained state appears immediately; telemetry at the service's own cadence. No sample data is fabricated.`];
}

export function ServicePanel({ id, title, description, controls, resource, summarize, children }) {
  const latest = useLiveStore((state) => state.latest);
  const topology = useLiveStore((state) => state.topologies[id]);
  const connected = useLiveStore((state) => state.connected);
  const status = useLiveStore((state) => state.status);
  const broker = status?.broker;
  const commands = useLiveStore((state) => state.commands);
  // While a replay window is playing, the panel shows the newest persisted record per stream at
  // the playhead instead of the live cache. Live rows keep arriving in the background.
  const replayRows = useReplayRows(id);
  const replaying = useReplayActive();
  const cursor = useReplayCursor();
  const rows = useMemo(() => replayRows ?? Object.values(latest).filter((row) => row.service === id),
    [replayRows, latest, id]);
  const open = useSensitiveAction();
  const [choice, setChoice] = useState(0);
  const [entity, setEntity] = useState(controls[0].entity);
  const [value, setValue] = useState(JSON.stringify(controls[0].value));
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const filtered = rows.filter((row) => [row.entityId, row.kind, row.stream].some((field) => field.includes(filter)));

  const select = (index) => {
    setChoice(index); setEntity(controls[index].entity); setValue(JSON.stringify(controls[index].value)); setError('');
  };
  const submit = (event) => {
    event.preventDefault();
    try {
      const parsed = JSON.parse(value);
      setError('');
      open({ event: EVENTS.CONTROL, label: `Send ${controls[choice].key}`, payload: {
        service: id, entityId: entity, control: controls[choice].key, value: parsed,
      } });
    } catch { setError('Enter a valid JSON value, such as true, 350, or "pressurise".'); }
  };

  return <section className={`service service-${id}${replaying ? ' service-replaying' : ''}`}>
    <div className="section-heading service-heading"><div><p className="eyebrow">{id} / Independent service module</p>
      <h2>{title}</h2><p className="muted">{description}</p></div>
      <span className={`badge${replaying ? ' warning' : ''}`}>
        {replaying ? `Replay · ${rows.length} streams` : `${rows.length} observed streams`}</span></div>
    <div className="service-grid">
      <section className="panel"><div className="section-heading">
        <h3>{replaying ? 'Telemetry & state at the playhead' : 'Latest telemetry & state'}</h3>
        <label className="search-label">Filter<input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Entity or stream" /></label></div>
        {replaying && <p className="muted" role="status">Showing the newest persisted record per stream at
          {' '}{new Date(cursor).toLocaleString()} — the global replay playhead. Live ingestion continues in
          the background and resumes when you return to live.</p>}
        {!connected && <p className="muted">Disconnected. Previously received values may be stale.</p>}
        {!filtered.length && (() => { const [heading, detail] = emptyState(id, connected, status, filter);
          return <div className="empty-state"><span className="empty-symbol">⌁</span><h3>{heading}</h3><p>{detail}</p></div>; })()}
        <div className="stream-list">{filtered.slice(0, 40).map((row) => <details key={row.topic}>
          <summary><strong>{row.entityId}</strong><span>{row.kind} / {row.stream}</span>
            <time>{new Date(row.observedAt).toLocaleString()}</time>
            {summarize && <span className="reading">{summarize(row)}</span>}</summary>
          <small>Persistence at receipt: {row.persistence}. Check replay for committed records.</small>
          <pre>{JSON.stringify(row.payload, null, 2)}</pre>
        </details>)}</div>
        {filtered.length > 40 && <small>Showing 40 of {filtered.length} streams. Use the filter to narrow the list.</small>}
      </section>
      <aside className={`panel${replaying ? ' control-lockout' : ''}`}>
        <p className="eyebrow">Researcher authorization required</p><h3>Service controls</h3>
        {replaying && <p className="notice" role="alert">Replay mode — live controls are locked for every
          service until you return to live. The socket request path rejects control events as well, so a
          replayed instant cannot command the hardware.</p>}
        <fieldset className="control-gate" disabled={replaying}>
          <form onSubmit={submit}>
            <label>Control<select value={choice} onChange={(event) => select(Number(event.target.value))}>
              {controls.map((control, index) => <option key={control.key} value={index}>{control.key}</option>)}</select></label>
            <label>Target entity<input value={entity} onChange={(event) => setEntity(event.target.value)} required maxLength={128} /></label>
            <label>Value (JSON)<textarea value={value} onChange={(event) => setValue(event.target.value)} required maxLength={8192} rows={3} /></label>
            {error && <p role="alert">{error}</p>}
            <button disabled={!connected || !broker || replaying}>Review control</button>
          </form>
        </fieldset>
        <p className="muted">The backend validates the target and value. The service checks operational preconditions.</p>
        <details><summary>Service topology</summary><pre>{topology ? JSON.stringify(topology, null, 2) : 'Awaiting retained $topology.'}</pre></details>
        {resource && <a className="resource-link" href={resource.href} target="_blank" rel="noreferrer">{resource.label} ↗</a>}
      </aside>
    </div>
    {children}
    <details className="panel"><summary>Command acknowledgments</summary>
      <p className="muted">Broker delivery is not execution. States below come from the service. Codes are redacted.</p>
      {Object.values(commands).filter((ack) => ack.service === id).map((ack) => <p key={ack.command_id}>
        <code>{ack.command_id}</code> · {ack.control} · <strong>{ack.state}</strong> {ack.reason || ack.detail}
      </p>)}
    </details>
  </section>;
}
