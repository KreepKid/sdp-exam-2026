import { useMemo } from 'react';
import { create } from 'zustand';
import { EVENTS } from '@arl/shared';
import { socket } from '../../core/socket.js';
import { useLiveStore } from '../../core/stores/liveStore.js';
import { useReplayCursor, useReplayRecords, useReplayRows } from '../../core/replay/replayStore.js';
import { buildSnapshot, bucketSeries, rowTs } from './mheModel.js';

const LIVE_CAP = 720;          // per entity/stream: ~6 h of 5-min room samples or 12 h of vitals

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
  liveRev: 0,         // bumped as live samples accrue, to re-render the trend

  bump: () => set((state) => ({ liveRev: state.liveRev + 1 })),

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

// The effective snapshot: the point-in-time state at the global replay playhead when a window is
// loaded, otherwise the newest retained live rows. Both feed the identical habitat model, so the
// map and crew panel are unaware of the source beyond the `historical` flag they use for labelling.
export function useMheSnapshot() {
  const replayRows = useReplayRows('mhe');
  const asOf = useReplayCursor();
  const latest = useLiveStore((state) => state.latest);
  return useMemo(() => {
    if (replayRows) return { snapshot: buildSnapshot(replayRows), mode: 'history', asOf, historical: true };
    const rows = Object.values(latest).filter((row) => row.service === 'mhe');
    return { snapshot: buildSnapshot(rows), mode: 'live', asOf: null, historical: false };
  }, [replayRows, asOf, latest]);
}

// Time-series for one stream: the loaded replay window when replaying (the chart clips to the
// playhead), otherwise the live buffer.
export function useMheSeries(stream) {
  const replayRecords = useReplayRecords('mhe');
  const liveRev = useMheStore((state) => state.liveRev);
  return useMemo(() => (replayRecords?.length
    ? bucketSeries(replayRecords, stream)
    : readLiveSeries(stream)), [replayRecords, stream, liveRev]);
}
