import { create } from 'zustand';
import { EVENTS } from '@arl/shared';
import { socket } from '../../core/socket.js';

// Spec defaults (arl-rta-spec §3): 128×128 grid, each cell sampled `overlap` times.
const DEFAULT_GRID_SIZE = 128;
const MAX_SAMPLES = 60000;
const MAX_SCANS = 8;
const MAX_REPLAY_PAGES = 120;

// Inferno-like perceptual ramp; holes stay transparent over the dark canvas backdrop.
const LUT = (() => {
  const anchors = [[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66],
    [245, 125, 21], [250, 193, 39], [252, 255, 164]];
  const table = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i += 1) {
    const t = (i / 255) * (anchors.length - 1);
    const a = anchors[Math.floor(t)];
    const b = anchors[Math.min(anchors.length - 1, Math.floor(t) + 1)];
    const f = t - Math.floor(t);
    for (let c = 0; c < 3; c += 1) table[i * 3 + c] = Math.round(a[c] + (b[c] - a[c]) * f);
  }
  return table;
})();
export const colorStop = (index) => `rgb(${LUT[index * 3]}, ${LUT[index * 3 + 1]}, ${LUT[index * 3 + 2]})`;

// One accumulated scan. Samples are kept as compact typed-array triples and only
// binned into pixels at draw time, so grid geometry (grid_size, fov_rad) arriving
// with the started event after samples — or never, for a page load mid-scan — is
// always handled correctly without re-ingestion.
export class ScanImage {
  constructor(scanId, key = scanId, historical = false) {
    this.scanId = scanId;
    this.key = key;
    this.historical = historical;
    this.gridSize = DEFAULT_GRID_SIZE;
    this.fovRad = null;
    this.overlap = null;
    this.target = null;
    this.raRad = null;
    this.decRad = null;
    this.bandHz = null;
    this.origin = null;
    this.status = historical ? 'loading' : 'observing';
    this.reason = null;
    this.expectedDurationS = null;
    this.samples = 0;
    this.firstTs = null;
    this.lastTs = null;
    this.maxAbsOffset = 0;
    this.seen = new Set();
    this.ra = new Float32Array(MAX_SAMPLES);
    this.dec = new Float32Array(MAX_SAMPLES);
    this.signal = new Float32Array(MAX_SAMPLES);
  }

  get active() { return ['observing', 'started', 'paused', 'resumed', 'loading'].includes(this.status); }

  // Returns false for samples that carry no pixel: null offsets or signal mean the
  // dish was still acquiring the target or the scan was paused (spec §2.1.2).
  addSample(row) {
    const payload = row.payload ?? {};
    const scanId = row.scanId ?? (typeof payload.scan_id === 'string' ? payload.scan_id : null);
    if (scanId !== this.scanId) return false;
    // Content-digest ids make live delivery and replay backfill idempotent.
    if (typeof row.id === 'string') {
      if (this.seen.has(row.id)) return false;
      if (this.seen.size >= MAX_SAMPLES) this.seen.clear();
      this.seen.add(row.id);
    }
    const ra = payload.pointing_offset_ra_rad;
    const dec = payload.pointing_offset_dec_rad;
    const signal = payload.signal_strength;
    const ts = typeof payload.ts === 'number' ? payload.ts : Date.parse(row.observedAt ?? '') || null;
    if (ts !== null && (this.firstTs === null || ts < this.firstTs)) this.firstTs = ts;
    if (ts !== null && (this.lastTs === null || ts > this.lastTs)) this.lastTs = ts;
    if (!Number.isFinite(ra) || !Number.isFinite(dec) || !Number.isFinite(signal)) return false;
    if (this.samples >= MAX_SAMPLES) return false;
    const index = this.samples;
    this.ra[index] = ra; this.dec[index] = dec; this.signal[index] = signal;
    this.samples += 1;
    const extent = Math.max(Math.abs(ra), Math.abs(dec));
    if (extent > this.maxAbsOffset) this.maxAbsOffset = extent;
    return true;
  }

  ingestEvent(payload) {
    const event = payload?.event;
    if (payload?.reason) this.reason = payload.reason;
    if (event === 'started') {
      if (typeof payload.target === 'string') this.target = payload.target;
      if (Number.isFinite(payload.ra_rad)) this.raRad = payload.ra_rad;
      if (Number.isFinite(payload.dec_rad)) this.decRad = payload.dec_rad;
      if (Number.isFinite(payload.band_hz)) this.bandHz = payload.band_hz;
      if (Number.isFinite(payload.overlap)) this.overlap = payload.overlap;
      if (Number.isFinite(payload.expected_duration_s)) this.expectedDurationS = payload.expected_duration_s;
      if (typeof payload.origin === 'string') this.origin = payload.origin;
      if (Number.isFinite(payload.grid_size)) {
        this.gridSize = Math.min(1024, Math.max(2, Math.floor(payload.grid_size)));
      }
      if (Number.isFinite(payload.fov_rad) && payload.fov_rad > 0) this.fovRad = payload.fov_rad;
    }
    if (typeof event === 'string') this.status = event;
  }

  // Pixel binning per arl-rta-spec §3.1: x = ⌊N(Δα/θ + ½)⌋, y = ⌊N(½ − Δδ/θ)⌋,
  // clamped to the grid; pixel value is the mean signal of its samples (§3.2).
  bin() {
    const n = this.gridSize;
    const sum = new Float64Array(n * n);
    const count = new Uint16Array(n * n);
    // Without the started event θ is unknown; frame the data using the observed
    // offset extent (spec: offsets span [−θ/2, θ/2]).
    const theta = this.fovRad ?? Math.max(this.maxAbsOffset * 2, 1e-9);
    let holes = 0;
    for (let i = 0; i < this.samples; i += 1) {
      const x = Math.min(n - 1, Math.max(0, Math.floor(n * (this.ra[i] / theta + 0.5))));
      const y = Math.min(n - 1, Math.max(0, Math.floor(n * (0.5 - this.dec[i] / theta))));
      const cell = y * n + x;
      sum[cell] += this.signal[i];
      count[cell] += 1;
    }
    for (let i = 0; i < count.length; i += 1) if (!count[i]) holes += 1;
    return { sum, count, n, theta, holes };
  }

  // 3×3 count-weighted mean, used only to fill holes left by dishes that dropped
  // out of the scan (spec §3.2: a pixel with no samples is a hole in the image).
  // Fills are computed from the original grid and committed after, so holes never
  // cascade into their neighbours within the same pass.
  static fillHoles({ sum, count, n }) {
    const fills = [];
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) {
        const cell = y * n + x;
        if (count[cell]) continue;
        let acc = 0; let weight = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx; const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
            const neighbour = ny * n + nx;
            if (!count[neighbour]) continue;
            acc += sum[neighbour];
            weight += count[neighbour];
          }
        }
        if (weight) fills.push([cell, acc / weight]);
      }
    }
    for (const [cell, value] of fills) { sum[cell] = value; count[cell] = 1; }
  }

  // Returns ImageData at grid resolution plus the display range. `robust` scales
  // between the 2nd and 98th percentile of pixel means so faulty-dish outliers
  // (spec §3.2 warns about them) do not bleach the rest of the image.
  build({ smooth = false, robust = true } = {}) {
    if (!this.samples) return null;
    const grid = this.bin();
    const { sum, count, n, theta } = grid;
    if (smooth) ScanImage.fillHoles(grid);
    const values = new Float32Array(n * n);
    const filled = [];
    for (let i = 0; i < n * n; i += 1) {
      if (!count[i]) continue;
      values[i] = sum[i] / count[i];
      filled.push(values[i]);
    }
    if (!filled.length) return null;
    filled.sort((a, b) => a - b);
    const pick = (q) => filled[Math.min(filled.length - 1, Math.max(0, Math.round(q * (filled.length - 1))))];
    const min = robust ? pick(0.02) : filled[0];
    const max = robust ? pick(0.98) : filled[filled.length - 1];
    const span = max - min || 1;
    const data = new Uint8ClampedArray(n * n * 4);
    let holes = 0;
    for (let i = 0; i < n * n; i += 1) {
      if (!count[i]) { holes += 1; continue; }
      const t = Math.min(255, Math.max(0, Math.round(((values[i] - min) / span) * 255)));
      data[i * 4] = LUT[t * 3];
      data[i * 4 + 1] = LUT[t * 3 + 1];
      data[i * 4 + 2] = LUT[t * 3 + 2];
      data[i * 4 + 3] = 255;
    }
    return { data, min, max, holes, filled: filled.length, gridSize: n, theta, smooth };
  }
}

const isScanTelemetry = (row) => row?.service === 'rta' && row.kind === 'telemetry' && row.stream === 'scan';
const isScanEvent = (row) => row?.service === 'rta' && row.kind === 'events' && row.stream === 'scan';

const localInput = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
export const defaultReplayFrom = () => localInput(new Date(Date.now() - 24 * 3600000));

// Listeners attach once for the app lifetime (like socket.js itself), so samples are
// never missed while the RTA view is unmounted. The socket delivers every telemetry
// row un-coalesced, unlike liveStore which only retains the latest row per topic —
// at ~90 scan samples/s that would silently drop most of the image.
export const useScanStore = create((set, get) => ({
  scans: new Map(),
  order: [],
  selectedKey: null,
  followLive: true,
  revision: 0,
  replay: null,
  replayController: null,

  register(scan) {
    set((state) => {
      const scans = new Map(state.scans).set(scan.key, scan);
      const order = [scan.key, ...state.order.filter((key) => key !== scan.key)];
      let selectedKey = state.selectedKey;
      while (order.length > MAX_SCANS) {
        const victim = order.find((key) => key !== selectedKey && !scans.get(key)?.active) ?? order.at(-1);
        if (victim === undefined) break;
        scans.delete(victim);
        order.splice(order.indexOf(victim), 1);
        if (selectedKey === victim) selectedKey = order[0] ?? null;
      }
      return { scans, order, revision: state.revision + 1,
        selectedKey: state.followLive || !selectedKey ? scan.key : selectedKey };
    });
  },

  bump(changed = true) { if (changed) set((state) => ({ revision: state.revision + 1 })); },

  ingestTelemetry(row) {
    const scanId = row.scanId ?? row.payload?.scan_id;
    if (typeof scanId !== 'string' || !scanId) return;
    const state = get();
    const scan = state.scans.get(scanId);
    if (scan) state.bump(scan.addSample(row));
    else { const created = new ScanImage(scanId); created.addSample(row); state.register(created); }
  },

  ingestEvent(row) {
    const scanId = row.scanId ?? row.payload?.scan_id;
    if (typeof scanId !== 'string' || !scanId) return;
    const state = get();
    const scan = state.scans.get(scanId);
    if (scan) { scan.ingestEvent(row.payload ?? {}); state.bump(); }
    else { const created = new ScanImage(scanId); created.ingestEvent(row.payload ?? {}); state.register(created); }
  },

  select(key) {
    const scan = get().scans.get(key);
    if (!scan) return;
    // Re-selecting a live scan resumes following the newest one.
    set({ selectedKey: key, followLive: !scan.historical && scan.active });
  },

  stopReplay() { get().replayController?.abort(); },

  // Loads every persisted record of one scan through the replay API (scanId is a
  // first-class, indexed filter), paging at the 500-record maximum. Pages are
  // ingested as they arrive so the image builds progressively and the /api rate
  // limit degrades into a partial image instead of a hard failure.
  async loadReplay(scanId, from) {
    get().replayController?.abort();
    const controller = new AbortController();
    const key = `replay:${scanId}:${crypto.randomUUID()}`;
    const scan = new ScanImage(scanId, key, true);
    get().register(scan);
    set({ replayController: controller, selectedKey: key, followLive: false,
      replay: { scanId, key, pages: 0, done: false, truncated: false, error: '' } });
    const to = Math.min(Date.parse(from) + 7 * 86400000 - 60000, Date.now() + 60000);
    const params = { service: 'rta', scanId, direction: 'forward', limit: '500',
      from: new Date(from).toISOString(), to: new Date(to).toISOString() };
    let cursor = null;
    const expected = () => scan.gridSize * scan.gridSize * (scan.overlap ?? 3);
    try {
      for (let page = 0; page < MAX_REPLAY_PAGES; page += 1) {
        const response = await fetch(`/api/replay?${new URLSearchParams(cursor ? { ...params, cursor } : params)}`,
          { signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || 'Replay query failed.');
        for (const row of result.records) {
          if (isScanTelemetry(row)) scan.addSample(row);
          else if (isScanEvent(row)) scan.ingestEvent(row.payload ?? {});
        }
        cursor = result.nextCursor;
        set((state) => ({ revision: state.revision + 1,
          replay: { ...state.replay, pages: page + 1 } }));
        const finished = ['completed', 'cancelled', 'failed'].includes(scan.status);
        if (!cursor || (finished && scan.samples >= expected())) {
          set((state) => ({ replay: { ...state.replay, done: true, truncated: Boolean(cursor) } }));
          return;
        }
      }
      set((state) => ({ replay: { ...state.replay, done: true, truncated: true } }));
    } catch (error) {
      if (!controller.signal.aborted) {
        set((state) => ({ replay: { ...state.replay, done: true, error: error.message } }));
      }
    }
  },

  // Backfills a live scan from the database (page load mid-scan, volatile socket
  // drops). Record-id deduplication keeps this idempotent against the live feed.
  async topUp(key) {
    const scan = get().scans.get(key);
    if (!scan || scan.status === 'loading' || scan.historical) return;
    const from = (scan.firstTs ?? Date.now() - 3600000) - 300000;
    const to = Date.now() + 60000;
    const previous = scan.status;
    scan.status = 'loading';
    get().bump();
    const params = { service: 'rta', scanId: scan.scanId, direction: 'forward', limit: '500',
      from: new Date(from).toISOString(), to: new Date(Math.min(to, from + 7 * 86400000 - 1000)).toISOString() };
    let cursor = null;
    try {
      for (let page = 0; page < MAX_REPLAY_PAGES; page += 1) {
        const response = await fetch(`/api/replay?${new URLSearchParams(cursor ? { ...params, cursor } : params)}`);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || 'Replay query failed.');
        for (const row of result.records) {
          if (isScanTelemetry(row)) scan.addSample(row);
          else if (isScanEvent(row)) scan.ingestEvent(row.payload ?? {});
        }
        cursor = result.nextCursor;
        get().bump();
        if (!cursor) break;
      }
    } catch { /* the live feed continues regardless; a failed top-up is not fatal */ }
    if (scan.status === 'loading') scan.status = previous;
    get().bump();
  },
}));

socket.on(EVENTS.TELEMETRY, (row) => { if (isScanTelemetry(row)) useScanStore.getState().ingestTelemetry(row); });
socket.on(EVENTS.EVENT, (row) => { if (isScanEvent(row)) useScanStore.getState().ingestEvent(row); });
