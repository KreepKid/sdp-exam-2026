// Playback clock for the global replay bar. Runs in a dedicated worker thread, so advancing the
// virtual timeline never competes with React rendering, chart geometry or canvas redraws on the
// main thread. The main thread only receives position ticks (every 50 ms) and the end-of-window
// signal; it never runs a timer per sample.
//
// Protocol (main → worker):  { type: 'start', cursor, speed, end }
//                            { type: 'speed', cursor, speed }
//                            { type: 'stop' }
//            (worker → main): { type: 'tick', cursor } | { type: 'end' }
//
// Playback is time-based rather than record-based: simulator time advances by `speed` × wall time,
// so a 5-minute gap between habitat samples at 10× takes 30 s while a 1 Hz scan stream at 10×
// replays ten samples per second. Ticks are throttled to 20 per second — far below any frame
// budget — and the store coalesces them, so a dense service stream cannot flood the render loop.
const TICK_MS = 50;

let anchor = null;
let timer = null;

function clear() {
  if (timer !== null) { clearTimeout(timer); timer = null; }
  anchor = null;
}

function tick() {
  timer = null;
  if (!anchor) return;
  const virtual = anchor.from + (performance.now() - anchor.real) * anchor.speed;
  if (virtual >= anchor.end) {
    postMessage({ type: 'tick', cursor: anchor.end });
    postMessage({ type: 'end' });
    anchor = null;
    return;
  }
  postMessage({ type: 'tick', cursor: virtual });
  timer = setTimeout(tick, TICK_MS);
}

self.onmessage = (event) => {
  const message = event.data ?? {};
  if (message.type === 'start' || message.type === 'speed') {
    if (!Number.isFinite(message.speed) || message.speed <= 0) return;
    // A speed change keeps the window end of the run already in progress.
    const end = message.type === 'start' ? message.end : anchor?.end;
    clear();
    anchor = { from: message.cursor, real: performance.now(), speed: message.speed, end };
    if (!Number.isFinite(anchor.end) || anchor.end < anchor.from) { clear(); return; }
    postMessage({ type: 'tick', cursor: anchor.from });
    tick();
    return;
  }
  if (message.type === 'stop') clear();
};
