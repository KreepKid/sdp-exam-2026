import { useState } from 'react';
import { EVENTS } from '@arl/shared';
import { useAlertStore } from './stores/alertStore.js';
import { useLiveStore } from './stores/liveStore.js';
import { useSensitiveAction } from './SensitiveActions.jsx';

export function AlertAnnunciator() {
  const { alerts, synced, truncated } = useAlertStore();
  const connected = useLiveStore((state) => state.connected);
  const open = useSensitiveAction();
  const [expanded, setExpanded] = useState(false);
  const rows = Object.values(alerts);
  const unacknowledged = rows.filter((alert) => !alert.acknowledgedAt).length;
  return <section className="annunciator" aria-labelledby="alert-heading">
    <div className="section-heading">
      <div><p className="eyebrow">Shared across every service</p><h2 id="alert-heading">Global alert annunciator</h2></div>
      <span className={`badge ${unacknowledged ? 'warning' : ''}`} role="status">
        {synced ? `${unacknowledged} unacknowledged` : 'Cached · awaiting synchronization'}
      </span>
    </div>
    {!synced && <p className="muted">Alert state is not yet confirmed. Cached alerts remain visible.</p>}
    {synced && !rows.length && <p className="muted">No recorded alerts require attention.</p>}
    {(expanded ? rows : rows.slice(0, 4)).map((alert) => <div className={`alert-row ${alert.severity}`} key={`${alert.service}:${alert.externalId}`}>
      <span className="badge">{alert.severity}</span>
      <div><strong>{alert.service.toUpperCase()} · {alert.entityId}</strong><p>{alert.message}</p>
        <small>{alert.state} · {alert.acknowledgedAt ? 'acknowledged' : 'unacknowledged'}</small></div>
      <button className="secondary" disabled={!connected || !synced || Boolean(alert.acknowledgedAt)}
        onClick={() => open({ event: EVENTS.ACKNOWLEDGE_ALERT, label: 'Acknowledge alert', payload: {
          service: alert.service, externalId: alert.externalId, revision: alert.revision,
        } })}>{alert.acknowledgedAt ? 'Acknowledged' : 'Acknowledge'}</button>
    </div>)}
    {rows.length > 4 && <button className="text-button" onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show fewer' : `Show all ${rows.length} alerts`}</button>}
    {truncated && <p role="alert">Only the 1,000 highest-priority alerts are shown. More alerts exist in the database.</p>}
  </section>;
}
