import { useEffect } from 'react';
import { EVENTS } from '@arl/shared';
import { request, socket } from './socket.js';
import { useAlertStore } from './stores/alertStore.js';
import { useLiveStore } from './stores/liveStore.js';

export function useLiveConnection() {
  useEffect(() => {
    const live = useLiveStore.getState();
    const alerts = useAlertStore.getState();
    let active = true;
    let generation = 0;
    let syncing = false;
    let recentAlerts = new Map();
    let recentStates = new Map();
    let recentTopologies = new Map();
    const pending = new Map();

    const record = (row) => {
      pending.set(row.topic, row);
      if (pending.size > 2000) pending.delete(pending.keys().next().value);
      if (syncing) {
        recentStates.set(row.topic, row);
        if (recentStates.size > 2000) recentStates.delete(recentStates.keys().next().value);
      }
    };
    const onAlert = (alert) => {
      if (syncing) {
        const key = `${alert.service}:${alert.externalId}`;
        if ((recentAlerts.get(key)?.revision ?? 0) < alert.revision) recentAlerts.set(key, alert);
        if (recentAlerts.size > 1000) recentAlerts.delete(recentAlerts.keys().next().value);
      }
      alerts.upsert(alert);
    };
    const onTopology = (data) => {
      if (syncing) recentTopologies.set(data.service, data);
      live.topology(data);
    };
    const connect = async () => {
      const current = ++generation;
      syncing = true;
      recentAlerts = new Map(); recentStates = new Map(); recentTopologies = new Map();
      live.connection(true);
      alerts.markStale();
      try {
        const snapshot = await request(EVENTS.SYNC, {});
        if (!active || current !== generation) return;
        alerts.snapshot(snapshot.alerts, snapshot.alertsTruncated);
        for (const alert of recentAlerts.values()) alerts.upsert(alert);
        live.replaceRecords([...snapshot.latest, ...recentStates.values()]);
        for (const [service, topology] of Object.entries(snapshot.topologies)) live.topology({ service, topology });
        for (const data of recentTopologies.values()) live.topology(data);
        live.setStatus(snapshot.status);
        live.setError('');
      } catch (error) {
        if (active && current === generation) live.setError(error.message);
      } finally { if (current === generation) syncing = false; }
    };
    const disconnect = () => { ++generation; syncing = false; live.connection(false); alerts.markStale(); };
    const connectError = () => { disconnect(); live.setError('Backend unavailable. Cached values may be stale.'); };
    const handlers = {
      connect, disconnect, connect_error: connectError,
      [EVENTS.TELEMETRY]: record, [EVENTS.STATE]: record,
      [EVENTS.ALERT]: onAlert, [EVENTS.TOPOLOGY]: onTopology,
      [EVENTS.STATUS]: live.setStatus, [EVENTS.COMMAND_ACK]: live.command,
    };
    for (const [event, handler] of Object.entries(handlers)) socket.on(event, handler);
    // Coalesce live rendering at 10 Hz; PostgreSQL still receives every accepted sample.
    const timer = setInterval(() => {
      if (pending.size) { live.records([...pending.values()]); pending.clear(); }
    }, 100);
    const resync = setInterval(() => { if (socket.connected && !syncing) void connect(); }, 60000);
    socket.connect();
    return () => {
      active = false;
      ++generation;
      clearInterval(timer);
      clearInterval(resync);
      for (const [event, handler] of Object.entries(handlers)) socket.off(event, handler);
      socket.disconnect();
    };
  }, []);
}
