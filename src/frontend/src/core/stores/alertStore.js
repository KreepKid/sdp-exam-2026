import { create } from 'zustand';
import { persist } from 'zustand/middleware';

const key = (alert) => `${alert.service}:${alert.externalId}`;
const priority = { critical: 3, warning: 2, info: 1 };
const compact = (alerts) => Object.fromEntries(Object.values(alerts)
  .filter((alert) => alert.state === 'raised' || !alert.acknowledgedAt)
  // Unresolved alerts stay above resolved ones so the active list is always read first.
  .sort((a, b) => Number(Boolean(a.resolvedAt)) - Number(Boolean(b.resolvedAt))
    || priority[b.severity] - priority[a.severity] || b.observedAt.localeCompare(a.observedAt))
  .slice(0, 1000).map((alert) => [key(alert), alert]));

export const useAlertStore = create(persist((set) => ({
  alerts: {},
  revisions: {},
  synced: false,
  truncated: false,
  markStale: () => set({ synced: false }),
  upsert: (alert) => set((state) => {
    if ((state.revisions[key(alert)] ?? 0) >= alert.revision) return state;
    const revisions = Object.fromEntries([
      ...Object.entries(state.revisions).filter(([id]) => id !== key(alert)), [key(alert), alert.revision],
    ].slice(-2000));
    return { alerts: compact({ ...state.alerts, [key(alert)]: alert }), revisions,
      truncated: state.truncated || Object.keys(state.alerts).length >= 1000 };
  }),
  snapshot: (alerts, truncated = false) => set({
    alerts: compact(Object.fromEntries(alerts.map((alert) => [key(alert), alert]))),
    revisions: Object.fromEntries(alerts.map((alert) => [key(alert), alert.revision])), synced: true, truncated,
  }),
}), {
  name: 'arl-alert-annunciator-v1',
  // Only compact display data is cached; researcher codes and telemetry are never stored here.
  partialize: ({ alerts }) => ({ alerts: Object.fromEntries(Object.entries(alerts).map(([id, alert]) => {
    const { payload: _payload, ...display } = alert;
    return [id, display];
  })) }),
}));
