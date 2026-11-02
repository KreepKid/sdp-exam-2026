import { useEffect, useRef, useState } from 'react';
import { colorStop, defaultReplayFrom, useScanStore } from './scanImageStore.js';

const STATUS_LABEL = {
  observing: 'Observing (no started event seen)', started: 'Scanning', paused: 'Paused',
  resumed: 'Scanning', completed: 'Completed', cancelled: 'Cancelled', failed: 'Failed',
  loading: 'Loading…',
};
const ACTIVE = ['observing', 'started', 'paused', 'resumed', 'loading'];
const ghz = (hz) => typeof hz === 'number' ? `${(hz / 1e9).toFixed(2)} GHz` : null;
const mdeg = (rad) => typeof rad === 'number' ? `${(rad * 180 * 60 / Math.PI).toFixed(1)}′` : null;
const clock = (ts) => ts ? new Date(ts).toLocaleTimeString() : null;
const SNAPSHOT_FIELDS = ['key', 'scanId', 'historical', 'status', 'reason', 'samples', 'target',
  'bandHz', 'fovRad', 'origin', 'overlap', 'gridSize', 'firstTs', 'lastTs'];

// Renders one grid cell per spec pixel into an offscreen ImageData, then blits it
// scaled with smoothing disabled — the browser does the N×N → display upscale in
// one pass, so a redraw costs one 16k-pixel buffer fill regardless of canvas size.
function drawScan(canvas, scan, options) {
  const image = scan.build(options);
  const context = canvas.getContext('2d');
  const size = Math.max(256, Math.min(560, canvas.clientWidth || 420));
  if (canvas.width !== size) { canvas.width = size; canvas.height = size; }
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, size, size);
  if (!image) return null;
  const off = document.createElement('canvas');
  off.width = image.gridSize; off.height = image.gridSize;
  off.getContext('2d').putImageData(new ImageData(image.data, image.gridSize, image.gridSize), 0, 0);
  context.drawImage(off, 0, 0, size, size);
  return image;
}

export function ScanImagePanel() {
  const replay = useScanStore((state) => state.replay);
  const select = useScanStore((state) => state.select);
  const loadReplay = useScanStore((state) => state.loadReplay);
  const topUp = useScanStore((state) => state.topUp);
  const stopReplay = useScanStore((state) => state.stopReplay);
  const canvasRef = useRef(null);
  const [smooth, setSmooth] = useState(true);
  const [robust, setRobust] = useState(true);
  const [historyId, setHistoryId] = useState('');
  const [historyFrom, setHistoryFrom] = useState(defaultReplayFrom);
  const [stats, setStats] = useState(null);
  const [meta, setMeta] = useState({ selected: null, scans: [] });

  // Redraw at ≤5 Hz on a dirty flag: ingestion runs at ~90 samples/s, but the
  // store revision — not React state — drives the canvas, so the render loop is
  // decoupled from both the socket rate and React's commit phase. Counters shown
  // as text ride along in the same throttled tick as immutable snapshots.
  useEffect(() => {
    let drawn = -1;
    const tick = () => {
      const state = useScanStore.getState();
      setMeta({ selected: state.selectedKey,
        scans: [...state.scans.values()].map((scan) => Object.fromEntries(
          SNAPSHOT_FIELDS.map((field) => [field, scan[field]]))) });
      const current = state.scans.get(state.selectedKey);
      if (!current || !canvasRef.current || state.revision === drawn) return;
      drawn = state.revision;
      setStats(drawScan(canvasRef.current, current, { smooth, robust }));
    };
    const timer = setInterval(tick, 200);
    tick();
    return () => clearInterval(timer);
  }, [smooth, robust]);

  const submitHistory = (event) => {
    event.preventDefault();
    const id = historyId.trim();
    if (id) void loadReplay(id, new Date(historyFrom).toISOString());
  };
  const scan = meta.scans.find((entry) => entry.key === meta.selected);
  const historyForm = <HistoryForm {...{ historyId, setHistoryId, historyFrom, setHistoryFrom, submitHistory, replay, stopReplay }} />;
  if (!scan) {
    return <section className="panel scan-panel"><div className="section-heading"><h3>Scan image</h3>
      <span className="badge">awaiting scan</span></div>
      <p className="muted">Pixel grids appear as soon as a scan starts. Samples arrive on the dishes'
        <code> telemetry/scan</code> streams at 1 Hz and are accumulated per <code>scan_id</code>;
        the <code>started</code> event supplies <code>grid_size</code> and <code>fov_rad</code>.
        Use the form below to render a persisted scan from history.</p>
      {historyForm}
    </section>;
  }

  const active = ACTIVE.includes(scan.status);
  const progress = scan.overlap ? scan.samples / (scan.gridSize ** 2 * scan.overlap) : null;
  const gradient = `linear-gradient(to right, ${[0, 64, 128, 192, 255].map(colorStop).join(', ')})`;
  return <section className="panel scan-panel">
    <div className="section-heading"><h3>Scan image</h3>
      <div className="scan-heading-meta">
        <select aria-label="Select scan" value={scan.key} onChange={(event) => select(event.target.value)}>
          {meta.scans.map((entry) => <option key={entry.key} value={entry.key}>
            {entry.scanId}{entry.historical ? ' (history)' : ''} · {STATUS_LABEL[entry.status] ?? entry.status} · {entry.samples} samples
          </option>)}
        </select>
        <span className={`badge${active ? '' : ' warning'}`}>
          {scan.historical ? 'historical' : 'live'} · {STATUS_LABEL[scan.status] ?? scan.status}
          {scan.reason ? ` (${scan.reason})` : ''}
        </span>
      </div></div>
    <div className="scan-layout">
      <div>
        <canvas ref={canvasRef} className="scan-canvas" role="img"
          aria-label={`Signal strength grid for ${scan.scanId}`} />
        {stats && <div className="scan-colorbar">
          <span>{stats.min.toPrecision(3)}</span>
          <div className="colorbar" style={{ background: gradient }} />
          <span>{stats.max.toPrecision(3)}</span>
        </div>}
        <p className="muted scan-caption">
          {scan.gridSize}×{scan.gridSize} pixels{scan.fovRad ? '' : ' · fov estimated from sample extent'}
          {stats ? ` · ${stats.filled} pixels measured · ${stats.holes} holes${stats.smooth ? ' (neighbour-filled)' : ''}` : ''}
          {scan.firstTs ? ` · ${clock(scan.firstTs)} → ${clock(scan.lastTs)}` : ''}. North up, RA offset right.
        </p>
      </div>
      <div className="scan-meta">
        <dl>
          <div><dt>Scan</dt><dd><code>{scan.scanId}</code></dd></div>
          <div><dt>Target</dt><dd>{scan.target ?? '—'}{scan.bandHz ? ` · ${ghz(scan.bandHz)}` : ''}</dd></div>
          <div><dt>Field of view</dt><dd>{mdeg(scan.fovRad) ?? '—'}{scan.origin ? ` · ${scan.origin}` : ''}</dd></div>
          <div><dt>Samples</dt><dd>{scan.samples}
            {progress !== null ? ` (${(progress * 100).toFixed(1)}% of grid×overlap)` : ''}</dd></div>
        </dl>
        <label className="scan-toggle"><input type="checkbox" checked={smooth}
          onChange={(event) => setSmooth(event.target.checked)} /> Fill holes from neighbours</label>
        <label className="scan-toggle"><input type="checkbox" checked={robust}
          onChange={(event) => setRobust(event.target.checked)} /> Robust stretch (2–98%, clips outliers)</label>
        {!scan.historical && scan.status !== 'loading' &&
          <button className="secondary" onClick={() => void topUp(scan.key)}>Fill gaps from database</button>}
        {scan.status === 'loading' && <p className="muted">Backfilling from persisted history…</p>}
        <p className="muted">Every pixel is the mean <code>signal_strength</code> of the samples whose
          <code> pointing_offset_ra_rad</code>/<code>dec_rad</code> fall in that cell (spec §3).</p>
      </div>
    </div>
    {historyForm}
  </section>;
}

function HistoryForm({ historyId, setHistoryId, historyFrom, setHistoryFrom, submitHistory, replay, stopReplay }) {
  return <details className="scan-history">
    <summary>Render a historical scan</summary>
    <form onSubmit={submitHistory} className="replay-form">
      <label>Scan id<input value={historyId} onChange={(event) => setHistoryId(event.target.value)}
        placeholder="scan-0007" required maxLength={128} /></label>
      <label>Scan started after<input type="datetime-local" value={historyFrom}
        onChange={(event) => setHistoryFrom(event.target.value)} required /></label>
      <button disabled={Boolean(replay && !replay.done)}>Load scan image</button>
      {replay && !replay.done && <button type="button" className="secondary" onClick={stopReplay}>Stop</button>}
    </form>
    {replay && <p className="muted" role="status">
      {replay.scanId}: {replay.pages} page{replay.pages === 1 ? '' : 's'} loaded ·
      {replay.error ? ` error: ${replay.error}` : replay.done
        ? (replay.truncated ? ' stopped early — image may be partial' : ' complete') : ' loading…'}
    </p>}
    <p className="muted">Queries persisted telemetry through the same indexed <code>scanId</code> replay
      endpoint the Replay panel uses; the grid renders progressively as pages arrive. The window spans
      seven days from the start time, so paused scans are covered.</p>
  </details>;
}
