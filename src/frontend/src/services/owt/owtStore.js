import { useMemo } from 'react';
import { create } from 'zustand';
import { EVENTS } from '@arl/shared';
import { socket } from '../../core/socket.js';
import { useLiveStore } from '../../core/stores/liveStore.js';
import { useReplayCursor, useReplayRecords, useReplayRows } from '../../core/replay/replayStore.js';
import { buildSnapshot, bucketSeries, rowTs } from './owtModel.js';

const LIVE_CAP = 720;          // per entity: ~15 days of 30-minute water samples

// Rolling live buffer keyed by entity id, fed for the app lifetime (like the MHE and RTA stores) so
// the trend keeps accruing while the OWT view is unmounted; the live store only retains the newest
// row per topic, which is not enough to draw a time-series.
const liveSeries = new Map();

// Newest persisted row per topic, used only where the live coalesced store has no row at all.
const persisted = new Map();
let seeding = null;

function pushSample(entityId, ts, payload) {
  const arr = liveSeries.get(entityId) ?? [];
  const last = arr[arr.length - 1];
  if (last && last.ts === ts) arr[arr.length - 1] = { ts, payload };
  else arr.push({ ts, payload });
  while (arr.length > LIVE_CAP) arr.shift();
  liveSeries.set(entityId, arr);
}

export const useOwtStore = create((set, get) => ({
  liveRev: 0,         // bumped as live samples accrue, to re-render the trend
  seedRev: 0,         // bumped when the persisted snapshot seed arrives

  bump: () => set((state) => ({ liveRev: state.liveRev + 1 })),

  // Telemetry is not a retained topic, so after a backend restart the coalesced live store has no
  // water row until the next 30-minute report. The newest persisted record per topic is fetched
  // once and stands in for a missing live row, so the diagram shows the latest ingested report
  // instead of an empty plant. Live rows always win; nothing is fabricated.
  seedPersisted: async () => {
    if (seeding) return seeding;
    seeding = (async () => {
      const to = new Date();
      const params = new URLSearchParams({ service: 'owt', direction: 'backward', limit: '60',
        from: new Date(to.getTime() - 6 * 3600e3).toISOString(), to: to.toISOString() });
      try {
        const response = await fetch(`/api/replay?${params}`);
        if (!response.ok) return;
        const { records } = await response.json();
        for (const record of records) if (!persisted.has(record.topic)) persisted.set(record.topic, record);
        if (records.length) get().bump();
        if (records.length) set((state) => ({ seedRev: state.seedRev + 1 }));
      } catch { /* the live path still works; the seed is a convenience only */ }
    })();
    return seeding;
  },

  // Seeds the live trend with the newest retained row per entity so the chart is not empty before
  // the next 30-minute observation. Idempotent: only fills entities with no samples yet.
  seedFromLatest() {
    const latest = useLiveStore.getState().latest;
    let added = false;
    for (const row of Object.values(latest)) {
      if (row.service !== 'owt' || row.kind !== 'telemetry' || row.stream !== 'water') continue;
      if (liveSeries.has(row.entityId)) continue;
      const ts = rowTs(row);
      if (ts === null) continue;
      pushSample(row.entityId, ts, row.payload);
      added = true;
    }
    for (const row of persisted.values()) {
      if (row.kind !== 'telemetry' || row.stream !== 'water') continue;
      const ts = rowTs(row);
      if (ts === null) continue;
      const samples = liveSeries.get(row.entityId);
      if (samples?.length && samples[samples.length - 1].ts >= ts) continue;
      pushSample(row.entityId, ts, row.payload);
      added = true;
    }
    if (added) get().bump();
  },
}));

// Live telemetry accrues into the trend buffer as it arrives; the diagram and controls read the
// coalesced live store directly, so this listener only serves the time-series.
socket.on(EVENTS.TELEMETRY, (row) => {
  if (row?.service !== 'owt' || row.kind !== 'telemetry' || row.stream !== 'water') return;
  const ts = rowTs(row);
  if (ts === null) return;
  pushSample(row.entityId, ts, row.payload);
  useOwtStore.getState().bump();
});

// The effective snapshot: the point-in-time state at the global replay playhead when a window is
// loaded, otherwise the newest retained live rows, with the newest persisted report standing in
// for any topic the live cache has never seen (telemetry is not retained). Both feed the identical
// plant model, so the diagram and the control panel are unaware of the source beyond `historical`.
export function useOwtSnapshot() {
  const replayRows = useReplayRows('owt');
  const asOf = useReplayCursor();
  const seedRev = useOwtStore((state) => state.seedRev);
  const latest = useLiveStore((state) => state.latest);
  return useMemo(() => {
    if (replayRows) return { snapshot: buildSnapshot(replayRows), mode: 'history', asOf, historical: true };
    const rows = Object.values(latest).filter((row) => row.service === 'owt');
    const topics = new Set(rows.map((row) => row.topic));
    const fallback = [...persisted.values()].filter((row) => !topics.has(row.topic));
    return { snapshot: buildSnapshot([...rows, ...fallback]), mode: 'live', asOf: null, historical: false };
  }, [replayRows, asOf, latest, seedRev]);
}

// Per-entity samples for the trend chart: the loaded replay window when replaying (the chart clips
// to the playhead), otherwise the live buffer.
export function useOwtSeries() {
  const replayRecords = useReplayRecords('owt');
  const liveRev = useOwtStore((state) => state.liveRev);
  return useMemo(() => (replayRecords?.length
    ? bucketSeries(replayRecords)
    : new Map(liveSeries)), [replayRecords, liveRev]);
}
