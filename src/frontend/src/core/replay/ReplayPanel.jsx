import { useEffect, useRef, useState } from 'react';

const localTime = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function ReplayPanel({ service }) {
  const [from, setFrom] = useState(() => localTime(new Date(Date.now() - 3600000)));
  const [to, setTo] = useState(() => localTime(new Date()));
  const [entity, setEntity] = useState('');
  const [direction, setDirection] = useState('forward');
  const [page, setPage] = useState({ records: [], nextCursor: null });
  const [query, setQuery] = useState(null);
  const [position, setPosition] = useState(0);
  const [speed, setSpeed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef(null);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!speed || position >= page.records.length - 1) return;
    const timer = setTimeout(() => setPosition((value) => value + 1), 1000 / speed);
    return () => clearTimeout(timer);
  }, [speed, position, page.records.length]);

  async function load(next = false) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setBusy(true); setError(''); setSpeed(0);
    try {
      const params = next ? { ...query, cursor: page.nextCursor } : {
        service, from: new Date(from).toISOString(), to: new Date(to).toISOString(), direction,
        limit: '200', ...(entity.trim() ? { entityId: entity.trim() } : {}),
      };
      const response = await fetch(`/api/replay?${new URLSearchParams(params)}`, { signal: current.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || 'Replay query failed. Use a window of at most seven days.');
      if (controller.current !== current) return;
      setQuery(params); setPage(result); setPosition(0);
    } catch (error) { if (!current.signal.aborted) setError(error.message); }
    finally { if (controller.current === current) setBusy(false); }
  }

  const selected = page.records[position];
  return <details className="panel replay-panel">
    <summary>Historical replay</summary>
    <p className="muted">Read-only, timestamp-indexed history. Replaying never issues controls or changes live alerts.
      Choose simulator times; the last buffered samples may not be committed yet.</p>
    <form className="replay-form" onSubmit={(event) => { event.preventDefault(); void load(); }}>
      <label>From (local display)<input type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} required /></label>
      <label>To (exclusive)<input type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} required /></label>
      <label>Entity (optional)<input value={entity} onChange={(event) => setEntity(event.target.value)} placeholder="All entities" maxLength={128} /></label>
      <label>Direction<select value={direction} onChange={(event) => setDirection(event.target.value)}>
        <option value="forward">Forward</option><option value="backward">Rewind</option></select></label>
      <button disabled={busy}>{busy ? 'Loading…' : 'Load history'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {query && !page.records.length && <p>No persisted records in this window.</p>}
    {selected && <>
      <div className="actions replay-actions">
        <button className="secondary" disabled={position === 0} onClick={() => { setSpeed(0); setPosition(position - 1); }}>Previous sample</button>
        <button className="secondary" disabled={position === page.records.length - 1} onClick={() => { setSpeed(0); setPosition(position + 1); }}>Next sample</button>
        <label>Samples / second<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
          <option value={0}>Paused</option><option value={1}>1×</option><option value={4}>4×</option><option value={16}>16×</option></select></label>
        <button disabled={!page.nextCursor || busy} onClick={() => void load(true)}>Next page</button>
      </div>
      <input aria-label="Replay position" type="range" min={0} max={page.records.length - 1} value={position}
        onChange={(event) => { setSpeed(0); setPosition(Number(event.target.value)); }} />
      <p><strong>{selected.entityId}</strong> · {selected.stream} · {new Date(selected.observedAt).toLocaleString()} · {position + 1}/{page.records.length}</p>
      <pre>{JSON.stringify(selected.payload, null, 2)}</pre>
    </>}
  </details>;
}
