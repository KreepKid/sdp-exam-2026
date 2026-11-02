import { useState } from 'react';
import { EVENTS } from '@arl/shared';
import { useAlertStore } from './stores/alertStore.js';
import { useLiveStore } from './stores/liveStore.js';
import { useSensitiveAction } from './SensitiveActions.jsx';

const formatTime = (value) => value
  ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
  : '—';

// The service owns raised/cleared; the operator owns acknowledged/resolved.
function statusOf(alert) {
  if (alert.resolvedAt) return { key: 'resolved', text: 'Resolved' };
  if (alert.acknowledgedAt) return { key: 'acknowledged', text: `Acknowledged · ${alert.state}` };
  return { key: 'raised', text: `${alert.state === 'cleared' ? 'Cleared' : 'Raised'} · unacknowledged` };
}

export function AlertAnnunciator() {
  const { alerts, synced, truncated } = useAlertStore();
  const connected = useLiveStore((state) => state.connected);
  const open = useSensitiveAction();
  const [expanded, setExpanded] = useState(false);
  const rows = Object.values(alerts);
  const outstanding = rows.filter((alert) => !alert.acknowledgedAt && !alert.resolvedAt).length;
  const actionsAllowed = connected && synced;
  return <section className="annunciator" aria-labelledby="alert-heading">
    <div className="section-heading">
      <div><p className="eyebrow">Shared across every service</p><h2 id="alert-heading">Global alert annunciator</h2></div>
      <span className={`badge ${outstanding ? 'warning' : ''}`} role="status">
        {synced ? `${outstanding} unacknowledged · ${rows.length} shown` : 'Cached · awaiting synchronization'}
      </span>
    </div>
    {!synced && <p className="muted">Alert state is not yet confirmed. Cached alerts remain visible.</p>}
    {synced && !rows.length && <p className="muted">No recorded alerts require attention.</p>}
    {(expanded ? rows : rows.slice(0, 4)).map((alert) => {
      const status = statusOf(alert);
      return <div className={`alert-row ${alert.severity} ${status.key}`} key={`${alert.service}:${alert.externalId}`}>
        <span className="badge">{alert.severity}</span>
        <div>
          <strong>{alert.service.toUpperCase()} · {alert.entityId}</strong>
          <p>{alert.message}</p>
          <dl className="alert-meta">
            <div><dt>Cause</dt><dd>{alert.type}</dd></div>
            <div><dt>Service / device</dt><dd>{alert.service.toUpperCase()} · {alert.entityId}</dd></div>
            <div><dt>Raised</dt><dd><time dateTime={alert.observedAt}>{formatTime(alert.observedAt)}</time></dd></div>
            <div><dt>Status</dt><dd><span className={`state-chip ${status.key}`}>{status.text}</span></dd></div>
            {alert.acknowledgedAt && <div><dt>Acknowledged</dt>
              <dd><time dateTime={alert.acknowledgedAt}>{formatTime(alert.acknowledgedAt)}</time>
                {alert.acknowledgedBy && ` · ${alert.acknowledgedBy}`}</dd></div>}
            {alert.resolvedAt && <div><dt>Resolved</dt>
              <dd><time dateTime={alert.resolvedAt}>{formatTime(alert.resolvedAt)}</time>
                {alert.resolvedBy && ` · ${alert.resolvedBy}`}</dd></div>}
          </dl>
          {alert.resolution && <p className="alert-resolution">Resolution: {alert.resolution}</p>}
        </div>
        <div className="alert-actions">
          <button className="secondary" disabled={!actionsAllowed || Boolean(alert.acknowledgedAt) || Boolean(alert.resolvedAt)}
            onClick={() => open({ event: EVENTS.ACKNOWLEDGE_ALERT, label: 'Acknowledge alert', payload: {
              service: alert.service, externalId: alert.externalId, revision: alert.revision,
            } })}>{alert.acknowledgedAt ? 'Acknowledged' : 'Acknowledge'}</button>
          <button className="secondary" disabled={!actionsAllowed || Boolean(alert.resolvedAt)}
            onClick={() => open({ event: EVENTS.RESOLVE_ALERT, label: 'Resolve alert', requiresExplanation: true, payload: {
              service: alert.service, externalId: alert.externalId, revision: alert.revision,
            } })}>{alert.resolvedAt ? 'Resolved' : 'Resolve'}</button>
        </div>
      </div>;
    })}
    {rows.length > 4 && <button className="text-button" onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show fewer' : `Show all ${rows.length} alerts`}</button>}
    {truncated && <p role="alert">Only the 1,000 highest-priority alerts are shown. More alerts exist in the database.</p>}
  </section>;
}
