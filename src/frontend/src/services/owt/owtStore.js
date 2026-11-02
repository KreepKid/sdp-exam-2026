import { useMemo } from 'react';
import { create } from 'zustand';
import { EVENTS } from '@arl/shared';
import { socket } from '../../core/socket.js';
import { useLiveStore } from '../../core/stores/liveStore.js';
import { bucketSeries, buildSnapshot, rowTs, snapshotAt } from './owtModel.js';

const LIVE_CAP = 720;          // per entity: ~15 days of 30-minute water samples
const MAX_HISTORY_PAGES = 40;  // 40 × 500 = 20,000 persisted records per replay window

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
  mode: 'live',       // 'live' follows the socket; 'history' scrubs a loaded replay window
  asOf: null,         // history scrub position (simulator ms); null = newest in window
  liveRev: 0,         // bumped as live samples accrue, to re-render the trend
  seedRev: 0,         // bumped when the persisted snapshot seed arrives
  history: null,      // { from, to, busy, error, records, pages, truncated }
  controller: null,

  bump: () => set((state) => ({ liveRev: state.liveRev + 1 })),

  setAsOf: (ts) => set({ asOf: ts }),

  goLive: () => { get().controller?.abort(); set({ mode: 'live', asOf: null }); },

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

  // Loads every persisted OWT record in the window through the same indexed replay endpoint the
  // Replay panel uses, paging at the 500-record maximum. Switches the visualization to history.
  async loadHistory({ from, to }) {
    get().controller?.abort();
    const controller = new AbortController();
    set({ controller, mode: 'history', asOf: null,
      history: { from, to, busy: true, error: '', records: [], pages: 0, truncated: false } });
    const base = { service: 'owt', direction: 'forward', limit: '500',
      from: new Date(from).toISOString(), to: new Date(to).toISOString() };
    const records = [];
    let cursor = null;
    try {
      for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
        const params = cursor ? { ...base, cursor } : base;
        const response = await fetch(`/api/replay?${new URLSearchParams(params)}`, { signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || 'Replay query failed.');
        records.push(...result.records);
        cursor = result.nextCursor;
        set((state) => ({ history: { ...state.history, pages: page + 1,
          truncated: Boolean(cursor) && page === MAX_HISTORY_PAGES - 1 } }));
        if (!cursor) break;
      }
      let asOf = null;
      for (const record of records) { const ts = rowTs(record); if (ts !== null && (asOf === null || ts > asOf)) asOf = ts; }
      set({ mode: 'history', asOf, history: { ...get().history, busy: false, records } });
    } catch (error) {
      if (!controller.signal.aborted) {
        set((state) => ({ mode: state.history?.records.length ? 'history' : 'live',
          history: { ...state.history, busy: false, error: error.message } }));
      }
    }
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

// The effective snapshot: a point-in-time reduction of loaded history when scrubbing, otherwise
// the newest retained live rows, with the newest persisted report standing in for any topic the
// live cache has never seen (telemetry is not retained). Both feed the identical plant model, so
// the diagram and the control panel are unaware of the source beyond the `historical` flag.
export function useOwtSnapshot() {
  const mode = useOwtStore((state) => state.mode);
  const asOf = useOwtStore((state) => state.asOf);
  const history = useOwtStore((state) => state.history);
  const seedRev = useOwtStore((state) => state.seedRev);
  const latest = useLiveStore((state) => state.latest);
  return useMemo(() => {
    if (mode === 'history' && history?.records?.length) {
      return { snapshot: snapshotAt(history.records, asOf), mode, asOf, historical: true };
    }
    const rows = Object.values(latest).filter((row) => row.service === 'owt');
    const topics = new Set(rows.map((row) => row.topic));
    const fallback = [...persisted.values()].filter((row) => !topics.has(row.topic));
    return { snapshot: buildSnapshot([...rows, ...fallback]), mode, asOf: null, historical: false };
  }, [mode, asOf, history, latest, seedRev]);
}

// Per-entity samples for the trend chart, from loaded history when scrubbing or the live buffer.
export function useOwtSeries() {
  const mode = useOwtStore((state) => state.mode);
  const history = useOwtStore((state) => state.history);
  const liveRev = useOwtStore((state) => state.liveRev);
  return useMemo(() => (mode === 'history' && history?.records?.length
    ? bucketSeries(history.records)
    : new Map(liveSeries)), [mode, history, liveRev]);
}
