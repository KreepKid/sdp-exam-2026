import test from 'node:test';
import assert from 'node:assert/strict';
import { createMqttRouter, parseTopic, subscriptions } from '../mqtt/router.js';
import { createServiceRegistry } from '../services/index.js';

const registry = createServiceRegistry();
const payload = { v: 1, ts: 1762000000000, seq: 1, entity: 'dish-001', signal_strength: null };
const bytes = (value) => Buffer.from(JSON.stringify(value));

function harness() {
  const records = [], topologies = [], acks = [], tombstones = [], invalid = [];
  const route = createMqttRouter({ registry, onRecord: (record) => { records.push(record); return true; },
    onTopology: (...args) => topologies.push(args), onAck: (...args) => acks.push(args),
    onTombstone: (route) => tombstones.push(route), onInvalid: () => invalid.push(true) });
  return { route, records, topologies, acks, tombstones, invalid };
}

test('ARL topic variants are explicit and commands are never ingested', () => {
  assert.deepEqual(parseTopic('arl/rta/dish-001/telemetry/scan'), {
    service: 'rta', entityId: 'dish-001', kind: 'telemetry', stream: 'scan',
  });
  assert.equal(parseTopic('arl/rta/cmd/dish-001/enable_dish'), null);
  assert.equal(parseTopic('arl/rta/events/alert/extra'), null);
  assert.equal(subscriptions([...registry.keys()]).length, 15);
});

test('routes all three services and preserves null fields and simulator timestamps', () => {
  const h = harness();
  for (const service of ['rta', 'mhe', 'owt']) {
    assert.equal(h.route(`arl/${service}/dish-001/telemetry/scan`, bytes(payload)), true);
  }
  assert.deepEqual(h.records.map((record) => record.service), ['rta', 'mhe', 'owt']);
  assert.equal(h.records[0].observedAt.getTime(), payload.ts);
  assert.equal(h.records[0].payload.signal_strength, null);
  assert.match(h.records[0].id, /^[a-f0-9]{64}$/);
  h.route('arl/rta/dish-001/telemetry/scan', bytes(payload));
  assert.equal(h.records[0].id, h.records[3].id);
});

test('rejects malformed, wrong-version, mismatched, and unsupported input', () => {
  const h = harness();
  const topic = 'arl/rta/dish-001/telemetry/scan';
  for (const body of [Buffer.from('{'), bytes({ ...payload, v: 2 }),
    bytes({ ...payload, entity: 'dish-002' }), bytes({ ...payload, ts: 'bad' }), bytes({ ...payload, seq: undefined })]) {
    assert.equal(h.route(topic, body), false);
  }
  assert.equal(h.route('arl/unknown/dish-001/telemetry/scan', bytes(payload)), false);
  assert.equal(h.records.length, 0);
  assert.equal(h.invalid.length, 5);
});

test('handles topology, events, state removal, and acknowledgments independently', () => {
  const h = harness();
  h.route('arl/rta/$topology', bytes({ entities: [] }));
  h.route('arl/rta/main/state/target', Buffer.alloc(0));
  h.route('arl/rta/ack/command-1', bytes({ command_id: 'command-1' }));
  h.route('arl/rta/events/scan', bytes({ ...payload, entity: 'main', event: 'started' }));
  h.route('arl/owt/storage/state/reserve_l', bytes({ v: 1, ts: payload.ts, entity: 'storage', item: 'reserve_l', value: 5000 }));
  assert.equal(h.topologies.length, 1);
  assert.equal(h.tombstones.length, 1);
  assert.equal(h.acks.length, 1);
  assert.deepEqual(h.records.map((record) => record.kind), ['events', 'state']);
});

test('service plugins validate allowlisted controls, targets, and ranges', () => {
  assert.equal(registry.get('rta').validateControl('main', 'start_scan', true), true);
  assert.throws(() => registry.get('rta').validateControl('global', 'start_scan', true));
  assert.throws(() => registry.get('rta').validateControl('dish-101', 'enable_dish', true));
  assert.throws(() => registry.get('rta').validateControl('main', 'unknown', true));
  assert.throws(() => registry.get('owt').validateControl('treatment', 'cleaning_rate', 601));
  assert.throws(() => registry.get('owt').validateControl('intake', 'cleaning_rate', 350));
  assert.throws(() => registry.get('mhe').validateControl('common', 'lighting_schedule', { start: '08:00', end: '20:00', level_lux: 2000 }));
  assert.equal(registry.get('mhe').validateControl('hydroponics', 'lighting_schedule', { start: '08:00', end: '20:00', level_lux: 2000 }).level_lux, 2000);
});
