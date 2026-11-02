import { useEffect, useState } from 'react';
import { MAX_WINDOW_MS, defaultWindow, useReplayStore } from './replayStore.js';
import { progressPercent } from './replayTimeline.js';

// Simulator seconds replayed per wall-clock second. 1×–10× cover the documented ask; the larger
// steps make a multi-hour window watchable without hiding any record.
const SPEEDS = [1, 2, 5, 10, 30, 60, 300];
// Short presets keep a window inside the page budget: an hour of RTA state, scan events and
// normal telemetry fits in roughly twenty pages, so nothing is truncated on the default load.
const PRESETS = [['15 m', 900e3], ['1 h', 3600e3], ['6 h', 6 * 3600e3]];
const localInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const clock = (ts) => (typeof ts === 'number' ? new Date(ts).toLocaleString() : '—');
const count = (value) => (typeof value === 'number' ? value.toLocaleString() : '—');

// One global transport for every dashboard: it loads a window once, then plays the merged
// chronology. Replaying is strictly read-only, and while it is active the live controls of all
// three services stay locked (ServicePanel, the OWT plant panel and the socket request path all
// check the same store), so a replayed past can never publish a live command.
export function PlaybackControls() {
  const mode = useReplayStore((state) => state.mode);
  const loading = useReplayStore((state) => state.loading);
  const playing = useReplayStore((state) => state.playing);
  const speed = useReplayStore((state) => state.speed);
  const from = useReplayStore((state) => state.from);
  const to = useReplayStore((state) => state.to);
  const cursor = useReplayStore((state) => state.cursor);
  const counts = useReplayStore((state) => state.counts);
  const pages = useReplayStore((state) => state.pages);
  const truncated = useReplayStore((state) => state.truncated);
  const error = useReplayStore((state) => state.error);
  const initial = defaultWindow();
  const [fromInput, setFromInput] = useState(() => localInput(initial.from));
  const [toInput, setToInput] = useState(() => localInput(initial.to));
  const [formError, setFormError] = useState('');
  const replay = mode === 'replay';

  // Space toggles playback, as in any media transport, without stealing keys from form fields.
  useEffect(() => {
    if (!replay) return undefined;
    const onKey = (event) => {
      if (event.code !== 'Space' || event.repeat) return;
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      event.preventDefault();
      const store = useReplayStore.getState();
      if (store.playing) store.pause(); else store.play();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [replay]);

  const load = (event) => {
    event.preventDefault();
    const start = new Date(fromInput).getTime();
    const end = new Date(toInput).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end)) { setFormError('Choose both window bounds.'); return; }
    if (end <= start) { setFormError('The end of the window must be after its start.'); return; }
    if (end - start > MAX_WINDOW_MS) { setFormError('The replay endpoint accepts windows of at most seven days.'); return; }
    setFormError('');
    void useReplayStore.getState().load({ from: start, to: end });
  };
  const preset = (span) => {
    const end = Date.now();
    const start = end - span;
    setFromInput(localInput(start));
    setToInput(localInput(end));
    setFormError('');
    void useReplayStore.getState().load({ from: start, to: end });
  };

  const total = counts.rta + counts.mhe + counts.owt;
  const percent = progressPercent(from, to, cursor);
  const locked = <span className="badge warning">Replay · live controls locked</span>;

  return <section className={`panel playback-bar${replay ? ' replaying' : ''}`} aria-label="Global replay playback">
    <div className="section-heading playback-heading">
      <div>
        <p className="eyebrow">Global replay · read-only</p>
        <h3>Chronological playback</h3>
        <p className="muted">Plays the persisted records of all three services against one playhead.
          Live ingestion keeps running behind it; commands do not.</p>
      </div>
      {replay ? locked : <span className="badge">Live · {loading ? 'loading window' : 'commands gated'}</span>}
    </div>

    <form className="replay-form playback-window" onSubmit={load}>
      <div className="trend-presets">{PRESETS.map(([label, span]) => <button key={label} type="button"
        className="secondary" disabled={loading} onClick={() => preset(span)}>{label}</button>)}</div>
      <label>From<input type="datetime-local" value={fromInput} required
        onChange={(event) => setFromInput(event.target.value)} /></label>
      <label>To (exclusive)<input type="datetime-local" value={toInput} required
        onChange={(event) => setToInput(event.target.value)} /></label>
      <button disabled={loading}>{loading ? 'Loading window…' : 'Load replay window'}</button>
    </form>
    {(formError || error) && <p role="alert" className="notice">{formError || error}</p>}
    <p className="muted playback-status">The window carries RTA dish state, scan lifecycle events and normal
      telemetry. RTA scan samples are replayed scan by scan in the scan-image panel rather than here, so the
      playhead is never starved by the 1 Hz scan stream.</p>

    {replay && <>
      <div className="playback-transport">
        <button className="secondary" onClick={() => useReplayStore.getState().step(-1)}
          disabled={!cursor || cursor <= from} title="Previous captured record">◀◀</button>
        <button className="playback-toggle" onClick={() => (playing
          ? useReplayStore.getState().pause() : useReplayStore.getState().play())}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <button className="secondary" onClick={() => useReplayStore.getState().step(1)}
          disabled={!cursor || cursor >= to} title="Next captured record">▶▶</button>
        <label>Speed<select value={speed} onChange={(event) => useReplayStore.getState().setSpeed(Number(event.target.value))}>
          {SPEEDS.map((value) => <option key={value} value={value}>{value}×</option>)}
        </select></label>
        <span className="playback-clock">{clock(cursor)}</span>
        <button className="secondary" onClick={() => useReplayStore.getState().stop()}>Return to live</button>
      </div>
      <input aria-label="Replay position" className="playback-seek" type="range"
        min={from} max={to} step={1000} value={Math.round(cursor ?? from)}
        onChange={(event) => useReplayStore.getState().seek(Number(event.target.value))} />
      <p className="muted playback-status" role="status">
        {percent.toFixed(1)} % of the window · {count(total)} records
        (RTA {count(counts.rta)} · MHE {count(counts.mhe)} · OWT {count(counts.owt)}) ·
        {' '}{count(pages.rta + pages.mhe + pages.owt)} pages loaded from {clock(from)} to {clock(to)}
        {truncated.length ? ` · window truncated for ${truncated.join(', ')} — narrow it for the complete record` : ''}.
        {' '}Live telemetry and alerts continue to arrive in the background; they are simply not shown while the
        playhead is historical.
      </p>
    </>}
    {!replay && !loading && <p className="muted playback-status">Load a window to replay it. Until then every
      dashboard follows the live socket, and controls stay behind the Researcher Code gate.</p>}
  </section>;
}
