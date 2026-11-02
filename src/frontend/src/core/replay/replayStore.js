// Global replay engine: one chronological timeline over every service's persisted records, one
// playback clock, one playhead. Every dashboard derives its display from the loaded window at the
// current playhead, so RTA, MHE and OWT always show the same simulated instant.
//
// Live ingestion is deliberately untouched: the service stores keep their socket listeners and
// keep accruing live samples while replay is active, the live cache keeps filling, and alerts keep
// arriving. Replay is a read-only overlay on the views — and the reason live controls are locked.
import { useMemo } from 'react';
import { create } from 'zustand';
import { REPLAY_SERVICES, createFold, foldAt, mergedStamps, nextStamp, prepareRecords } from './replayTimeline.js';

const PAGE_LIMIT = 500;   // replay endpoint maximum
const MAX_PAGES = 24;     // per service per window, inside the 120 requests/min budget
const DEFAULT_WINDOW_MS = 3600e3;
export const MAX_WINDOW_MS = 7 * 86400e3;

const emptyRecords = () => ({ rta: [], mhe: [], owt: [] });
const emptyFolds = () => Object.fromEntries(REPLAY_SERVICES.map((id) => [id, createFold()]));

// Per-service query plans. RTA's 1 Hz scan stream is roughly forty times the volume of everything
// else combined (54k rows an hour against 8k), and it already has its own per-scan replay path in
// the scan-image panel. Loading it into the global timeline would spend the whole page budget on
// scan samples within minutes, stalling the dish views for the rest of the window, so the global
// window carries dish state, scan lifecycle events and normal telemetry instead.
const QUERY_PLAN = {
  rta: [{ kind: 'state' }, { kind: 'events' }, { kind: 'telemetry', stream: 'normal' }],
  mhe: [{}],
  owt: [{}],
};

// Module state that must not trigger re-renders: the request in flight, the running clock and the
// per-service point-in-time folds (they are accumulated incrementally as the playhead advances).
let controller = null;
let clock = null;
let folds = emptyFolds();

const nowMs = () => Date.now();
export const defaultWindow = () => ({ from: nowMs() - DEFAULT_WINDOW_MS, to: nowMs() });

// The playback clock lives in a worker thread (see replayClock.worker.js). The timer fallback below
// only runs where Worker is unavailable (jsdom, older engines) and follows the same protocol.
const TICK_MS = 50;

function createClock(onTick, onEnd) {
  if (typeof Worker === 'function') {
    try {
      const worker = new Worker(new URL('./replayClock.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (event) => {
        if (event.data?.type === 'tick') onTick(event.data.cursor);
        else if (event.data?.type === 'end') onEnd();
      };
      return { post: (message) => worker.postMessage(message), stop: () => worker.terminate() };
    } catch { /* fall through to the timer clock */ }
  }
  let timer = null;
  let anchor = null;
  const tick = () => {
    timer = null;
    if (!anchor) return;
    const virtual = anchor.from + (performance.now() - anchor.real) * anchor.speed;
    if (virtual >= anchor.end) { onTick(anchor.end); anchor = null; onEnd(); return; }
    onTick(virtual);
    timer = setTimeout(tick, TICK_MS);
  };
  return {
    post(message) {
      if (message.type === 'start' || message.type === 'speed') {
        const end = message.type === 'start' ? message.end : anchor?.end;
        if (timer !== null) clearTimeout(timer);
        anchor = { from: message.cursor, real: performance.now(), speed: message.speed, end };
        onTick(message.cursor);
        tick();
      } else if (message.type === 'stop') {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        anchor = null;
      }
    },
    stop() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      anchor = null;
    },
  };
}

function stopClock() {
  clock?.post({ type: 'stop' });
  clock?.stop();
  clock = null;
}

export const useReplayStore = create((set, get) => ({
  mode: 'live',            // 'live' follows the socket; 'replay' plays a loaded window
  loading: false,
  played: false,           // a window has been loaded (even if the mode returned to live)
  playing: false,
  speed: 10,               // simulator seconds per wall-clock second
  from: null,
  to: null,
  cursor: null,            // playhead, simulator ms
  records: emptyRecords(), // per service, chronologically sorted, each stamped with a numeric ts
  stamps: [],              // merged chronological index used by the record-step buttons
  counts: { rta: 0, mhe: 0, owt: 0 },
  pages: {},
  truncated: [],
  error: '',

  // Loads every persisted record of every service in the window, paging at the endpoint maximum.
  // Requests are sequential so a busy window cannot trip the /api rate limit, and the load is
  // abortable: only the newest request may commit its records.
  async load({ from, to } = defaultWindow()) {
    controller?.abort();
    const request = new AbortController();
    controller = request;
    stopClock();
    folds = emptyFolds();
    set({ mode: 'replay', loading: true, playing: false, error: '',
      from, to, cursor: from, records: emptyRecords(), stamps: [],
      counts: { rta: 0, mhe: 0, owt: 0 }, pages: {}, truncated: [], played: true });
    const collected = emptyRecords();
    const pages = {};
    const truncated = [];
    try {
      for (const service of REPLAY_SERVICES) {
        const base = { service, direction: 'forward', limit: String(PAGE_LIMIT),
          from: new Date(from).toISOString(), to: new Date(to).toISOString() };
        pages[service] = 0;
        let budget = MAX_PAGES;
        let exhausted = false;
        // Each plan entry is a separate cursor walk (the endpoint has no kind/stream union), and
        // they share the service's page budget so a chatty filter cannot starve the others.
        for (const filter of QUERY_PLAN[service]) {
          let cursor = null;
          let complete = false;
          while (budget > 0) {
            const params = { ...base, ...filter };
            if (cursor) params.cursor = cursor;
            const response = await fetch(`/api/replay?${new URLSearchParams(params)}`, { signal: request.signal });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error?.message || 'Replay query failed. Use a window of at most seven days.');
            if (controller !== request) return;
            collected[service].push(...result.records);
            cursor = result.nextCursor;
            budget -= 1;
            pages[service] += 1;
            set({ pages: { ...pages } });
            if (!cursor) { complete = true; break; }
          }
          if (!complete) { exhausted = true; break; }
        }
        if (exhausted) truncated.push(service);
      }
      const records = Object.fromEntries(REPLAY_SERVICES.map((id) => [id, prepareRecords(collected[id])]));
      const stamps = mergedStamps(records);
      const counts = Object.fromEntries(REPLAY_SERVICES.map((id) => [id, records[id].length]));
      if (!stamps.length) {
        set({ loading: false, mode: 'live', playing: false, records: emptyRecords(), stamps: [], counts,
          truncated, error: 'No persisted records in this window. Widen it or wait for the next commit.' });
        return;
      }
      set({ loading: false, mode: 'replay', playing: false, records, stamps, counts,
        cursor: stamps[0], truncated, error: '' });
    } catch (error) {
      if (request.signal.aborted) return;
      set({ loading: false, mode: 'live', playing: false, records: emptyRecords(), stamps: [],
        counts: { rta: 0, mhe: 0, owt: 0 }, error: error.message });
    }
  },

  play() {
    const { mode, stamps, to, cursor, speed } = get();
    if (mode !== 'replay' || !stamps.length) return;
    // Pressing play at the end rewinds to the first captured record rather than doing nothing.
    const start = typeof cursor === 'number' && cursor < to - 1 ? cursor : stamps[0];
    stopClock();
    clock = createClock(
      (ts) => set({ cursor: ts }),
      () => set({ playing: false, cursor: get().to }),
    );
    set({ playing: true, cursor: start });
    clock.post({ type: 'start', cursor: start, speed, end: to });
  },

  pause() {
    stopClock();
    set({ playing: false });
  },

  // Moves the playhead; a running clock is restarted from the new position so the animation and
  // the slider never disagree.
  seek(ts) {
    const { from, to, playing, speed } = get();
    if (typeof ts !== 'number' || !Number.isFinite(ts)) return;
    const cursor = Math.min(to, Math.max(from, ts));
    set({ cursor });
    if (playing && clock) clock.post({ type: 'start', cursor, speed, end: to });
  },

  // Jumps to the previous/next captured record across all services.
  step(direction) {
    const { stamps, cursor, from } = get();
    const target = nextStamp(stamps, cursor ?? from, direction);
    if (target !== null) get().seek(target);
  },

  setSpeed(speed) {
    set({ speed });
    if (get().playing && clock) clock.post({ type: 'speed', speed, cursor: get().cursor });
  },

  // Leaves replay and drops the loaded window: the dashboards return to live data, which kept
  // being ingested the whole time.
  stop() {
    controller?.abort();
    controller = null;
    stopClock();
    folds = emptyFolds();
    set({ mode: 'live', playing: false, loading: false, cursor: null, records: emptyRecords(),
      stamps: [], counts: { rta: 0, mhe: 0, owt: 0 }, pages: {}, truncated: [], error: '' });
  },
}));

// Last line of defence for live commands: every control publish path checks this before it emits.
export const replayLocked = () => useReplayStore.getState().mode === 'replay';

export const useReplayActive = () => useReplayStore((state) => state.mode === 'replay');

export const useReplayCursor = () => useReplayStore((state) => state.cursor);

export const useReplayRecords = (service) => useReplayStore((state) => state.records[service]);

// Newest record per (entity, kind, stream) at the playhead, or null while following live data.
// The fold is incremental, so one playback tick costs only the records that were just passed.
export function useReplayRows(service) {
  const mode = useReplayStore((state) => state.mode);
  const cursor = useReplayStore((state) => state.cursor);
  const records = useReplayStore((state) => state.records[service]);
  return useMemo(() => {
    if (mode !== 'replay' || !records?.length) return null;
    return foldAt(folds[service], records, cursor).sort((a, b) => b.ts - a.ts);
  }, [mode, cursor, records, service]);
}
