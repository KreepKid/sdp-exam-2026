// Pure timeline helpers behind the global replay engine. No React, no stores, no DOM, so the
// playback maths can be exercised directly (node --input-type=module) and every dashboard folds
// the same records through the same point-in-time reduction.
import { SERVICES } from '@arl/shared';

export const REPLAY_SERVICES = SERVICES;

// Simulator time of one record. The replay loader stamps `ts` once at ingest so the per-frame
// path never re-parses ISO strings.
export const recordTs = (row) => (typeof row?.ts === 'number' ? row.ts
  : typeof row?.payload?.ts === 'number' ? row.payload.ts
    : Date.parse(row?.observedAt ?? '') || null);

// Attaches `ts`, drops undatable records, and orders chronologically with the content digest as
// the tie-break so two samples sharing a timestamp always fold in the same order.
export function prepareRecords(records) {
  const out = [];
  for (const record of records) {
    const ts = recordTs(record);
    if (ts === null) continue;
    out.push(record.ts === ts ? record : { ...record, ts });
  }
  out.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

// First index whose timestamp is strictly greater than `ts` (binary search over a sorted array).
export function upperBound(records, ts) {
  let lo = 0; let hi = records.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (records[mid].ts <= ts) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// One chronological index across every service, used by the record-step buttons and by the
// "next record after the playhead" jump. Duplicate simulator timestamps are collapsed.
export function mergedStamps(perService) {
  const stamps = [];
  for (const service of REPLAY_SERVICES) {
    for (const record of perService[service] ?? []) stamps.push(record.ts);
  }
  stamps.sort((a, b) => a - b);
  const unique = [];
  for (const ts of stamps) if (unique[unique.length - 1] !== ts) unique.push(ts);
  return unique;
}

// First index of a sorted timestamp array whose value is greater than (or equal to) `ts`.
function stampBound(stamps, ts, upper) {
  let lo = 0; let hi = stamps.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (upper ? stamps[mid] <= ts : stamps[mid] < ts) lo = mid + 1; else hi = mid;
  }
  return lo;
}

export function nextStamp(stamps, cursor, direction) {
  if (!stamps.length || cursor === null) return null;
  if (direction > 0) {
    const index = stampBound(stamps, cursor, true);
    return index < stamps.length ? stamps[index] : null;
  }
  const index = stampBound(stamps, cursor, false) - 1;
  return index >= 0 ? stamps[index] : null;
}

// Incremental point-in-time fold: the newest record per (entity, kind, stream) at or before
// `asOf`. Playback only ever moves forward, so each tick folds the newly passed records instead
// of rescanning the window; a seek backwards rebuilds from the start.
export function createFold() {
  return { asOf: null, index: 0, rows: new Map() };
}

function foldForward(fold, records, asOf) {
  while (fold.index < records.length && records[fold.index].ts <= asOf) {
    const record = records[fold.index];
    fold.index += 1;
    fold.rows.set(`${record.entityId}|${record.kind}|${record.stream}`, record);
  }
}

export function foldAt(fold, records, asOf) {
  if (!records?.length || asOf === null) return [];
  if (fold.asOf !== null && asOf >= fold.asOf) {
    foldForward(fold, records, asOf);
  } else {
    fold.rows = new Map();
    fold.index = 0;
    foldForward(fold, records, asOf);
  }
  fold.asOf = asOf;
  return [...fold.rows.values()];
}

// Share of the loaded window already played back, 0–100.
export function progressPercent(from, to, cursor) {
  if (typeof from !== 'number' || typeof to !== 'number' || to <= from || typeof cursor !== 'number') return 0;
  return Math.min(100, Math.max(0, ((cursor - from) / (to - from)) * 100));
}
