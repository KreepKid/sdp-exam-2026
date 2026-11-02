import test from 'node:test';
import assert from 'node:assert/strict';
import { BatchWriter } from '../core/BatchWriter.js';
import { LatestCache } from '../core/LatestCache.js';

const record = (id) => ({ id });

test('writes bulk chunks, never per sample', async () => {
  const batches = [];
  const writer = new BatchWriter({ batchSize: 2, write: async (rows) => batches.push(rows) });
  for (let i = 0; i < 5; i++) assert.equal(writer.enqueue(record(i)), true);
  assert.equal(batches.length, 0);
  assert.equal(await writer.flush(), true);
  assert.deepEqual(batches.map((batch) => batch.length), [2, 2, 1]);
  assert.equal(writer.stats().queued, 0);
});

test('failed batches retain their order and retry on the next flush', async () => {
  let fail = true;
  const saved = [];
  const writer = new BatchWriter({ write: async (rows) => {
    if (fail) throw new Error('Offline');
    saved.push(...rows);
  } });
  writer.enqueue(record(1));
  assert.equal(await writer.flush(), false);
  writer.enqueue(record(2));
  fail = false;
  assert.equal(await writer.flush(), true);
  assert.deepEqual(saved, [record(1), record(2)]);
  assert.equal(writer.stats().consecutiveFailures, 0);
});

test('capacity includes in-flight batches and concurrent flushes share one promise', async () => {
  let release;
  const writer = new BatchWriter({ maxRecords: 2, write: () => new Promise((resolve) => { release = resolve; }) });
  writer.enqueue(record(1));
  const pending = writer.flush();
  assert.equal(writer.flush(), pending);
  writer.enqueue(record(2));
  assert.equal(writer.enqueue(record(3)), false);
  release();
  await pending;
  assert.equal(writer.stats().queued, 1);
  assert.equal(writer.stats().rejected, 1);
  const closing = writer.close();
  await Promise.resolve();
  release();
  await closing;
  assert.equal(writer.stats().queued, 0);
  assert.equal(writer.enqueue(record(4)), false);
});

test('byte limit rejects oversized payloads and failed shutdown reports failure', async () => {
  const writer = new BatchWriter({ maxBytes: 30, write: async () => { throw new Error('Offline'); } });
  assert.equal(writer.enqueue({ payload: 'x'.repeat(100) }), false);
  writer.enqueue(record(1));
  assert.equal(await writer.close(), false);
  assert.equal(writer.stats().queued, 1);
});

test('snapshot cache bounds entries and bytes and replaces entries', () => {
  const cache = new LatestCache(2, 100);
  cache.set('a', record(1)); cache.set('b', record(2)); cache.set('c', record(3));
  assert.deepEqual(cache.values(), [record(2), record(3)]);
  cache.set('c', record(4));
  assert.deepEqual(cache.values(), [record(2), record(4)]);
  cache.set('huge', { value: 'x'.repeat(101) });
  assert.equal(cache.values().length, 2);
});
