import { useMemo } from 'react';
import { create } from 'zustand';
import { EVENTS } from '@arl/shared';
import { socket } from '../../core/socket.js';
import { useLiveStore } from '../../core/stores/liveStore.js';
import { buildSnapshot, bucketSeries, rowTs, snapshotAt } from './mheModel.js';

const LIVE_CAP = 720;          // per entity/stream: ~6 h of 5-min room samples or 12 h of vitals
const MAX_HISTORY_PAGES = 40;  // 40 × 500 = 20,000 persisted records per replay window

// Rolling live buffer keyed by `${stream}|${entityId}`. Fed for the app lifetime (like the RTA
// scan store) so the trend keeps accruing while the MHE view is unmounted; the live store only
// retains the newest row per topic, which is not enough to draw a time-series.
const liveSeries = new Map();

export function readLiveSeries(stream) {
  const out = new Map();
  for (const [key, samples] of liveSeries) {
    if (key.startsWith(`${stream}|`)) out.set(key.slice(stream.length + 1), samples);
  }
  return out;
}

function pushSample(stream, entityId, ts, payload) {
  const key = `${stream}|${entityId}`;
  const arr = liveSeries.get(key) ?? [];
  const last = arr[arr.length - 1];
  if (last && last.ts === ts) arr[arr.length - 1] = { ts, payload };
  else arr.push({ ts, payload });
  while (arr.length > LIVE_CAP) arr.shift();
  liveSeries.set(key, arr);
}

export const useMheStore = create((set, get) => ({
  mode: 'live',       // 'live' follows the socket; 'history' scrubs a loaded replay window
  asOf: null,         // history scrub position (simulator ms); null = newest in window
  liveRev: 0,         // bumped as live samples accrue, to re-render the trend
  history: null,      // { from, to, busy, error, records, pages, truncated }
  controller: null,

  bump: () => set((state) => ({ liveRev: state.liveRev + 1 })),

  setAsOf: (ts) => set({ asOf: ts }),

  goLive: () => { get().controller?.abort(); set({ mode: 'live', asOf: null }); },

  // Seeds the live trend with the newest retained row per stream so the chart is not empty
  // before the next observation arrives. Idempotent: only fills entity streams with no samples.
  seedFromLatest() {
    const latest = useLiveStore.getState().latest;
    let added = false;
    for (const row of Object.values(latest)) {
      if (row.service !== 'mhe' || row.kind !== 'telemetry') continue;
      if (row.stream !== 'environment' && row.stream !== 'vitals') continue;
      if (liveSeries.has(`${row.stream}|${row.entityId}`)) continue;
      const ts = rowTs(row);
      if (ts === null) continue;
      pushSample(row.stream, row.entityId, ts, row.payload);
      added = true;
    }
    if (added) get().bump();
  },

  // Loads every persisted MHE record in the window through the same indexed replay endpoint the
  // Replay panel uses, paging at the 500-record maximum. Switches the visualization to history.
  async loadHistory({ from, to }) {
    get().controller?.abort();
    const controller = new AbortController();
    set({ controller, mode: 'history', asOf: null,
      history: { from, to, busy: true, error: '', records: [], pages: 0, truncated: false } });
    const base = { service: 'mhe', direction: 'forward', limit: '500',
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

// Live delivery accrues into the trend buffer as it arrives; the map and crew panel read the
// coalesced live store directly, so this listener only serves the time-series.
socket.on(EVENTS.TELEMETRY, (row) => {
  if (row?.service !== 'mhe' || row.kind !== 'telemetry') return;
  if (row.stream !== 'environment' && row.stream !== 'vitals') return;
  const ts = rowTs(row);
  if (ts === null) return;
  pushSample(row.stream, row.entityId, ts, row.payload);
  useMheStore.getState().bump();
});

// The effective snapshot: a point-in-time reduction of loaded history when scrubbing, otherwise
// the newest retained live rows. Both feed the identical habitat model, so the map and crew panel
// are unaware of the source beyond the `historical` flag they use for labelling.
export function useMheSnapshot() {
  const mode = useMheStore((state) => state.mode);
  const asOf = useMheStore((state) => state.asOf);
  const history = useMheStore((state) => state.history);
  const latest = useLiveStore((state) => state.latest);
  return useMemo(() => {
    if (mode === 'history' && history?.records?.length) {
      return { snapshot: snapshotAt(history.records, asOf), mode, asOf, historical: true };
    }
    const rows = Object.values(latest).filter((row) => row.service === 'mhe');
    return { snapshot: buildSnapshot(rows), mode, asOf: null, historical: false };
  }, [mode, asOf, history, latest]);
}

// Time-series for one stream, from loaded history when scrubbing or the live buffer otherwise.
export function useMheSeries(stream) {
  const mode = useMheStore((state) => state.mode);
  const history = useMheStore((state) => state.history);
  const liveRev = useMheStore((state) => state.liveRev);
  return useMemo(() => (mode === 'history' && history?.records?.length
    ? bucketSeries(history.records, stream)
    : readLiveSeries(stream)), [mode, history, stream, liveRev]);
}
