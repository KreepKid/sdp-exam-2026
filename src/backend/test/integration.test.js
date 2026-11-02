import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import mqtt from 'mqtt';
import { io } from 'socket.io-client';
import { EVENTS } from '@arl/shared';
import { CoreShell } from '../core/CoreShell.js';
import { loadConfig } from '../config.js';

async function eventually(check) {
  for (let i = 0; i < 160; i++) { if (await check()) return; await delay(50); }
  assert.fail('Timed out waiting for integration condition');
}

// Opt-in only: apply migrations to a dedicated test schema, then set TEST_DATABASE_URL.
// Uses a real local MQTT broker and PostgreSQL; only the ARL verification response is stubbed.
test('end-to-end MQTT, Socket.IO, bulk persistence, replay, and sensitive actions', {
  skip: !process.env.TEST_DATABASE_URL, timeout: 45000,
}, async (t) => {
  const config = loadConfig({
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    ARL_API_URL: 'http://arl-api.invalid',
    MQTT_BROKER_ADDRESS: process.env.TEST_MQTT_HOST || 'localhost',
    MQTT_BROKER_PORT: process.env.TEST_MQTT_PORT || '1883',
    MQTT_CLIENT_ID: `integration-${randomUUID()}`,
  });
  const shell = new CoreShell({ ...config, PORT: 0 });
  const requests = [];
  const identities = [];
  shell.verifier.fetch = async (url, options) => {
    if (options.method === 'GET') {
      identities.push(decodeURIComponent(String(url).split('/').pop()));
      return new Response(JSON.stringify({ code: 'permitted-test-code', name: 'Amara Sithole',
        experiments: ['rta'], status: 'active' }));
    }
    const body = JSON.parse(options.body);
    requests.push(body);
    const valid = body.code === 'permitted-test-code' && body.service === 'rta';
    return new Response(JSON.stringify({ valid, reason: valid ? null : 'not_permitted' }));
  };
  t.after(async () => { await shell.stop(); });
  await shell.start();
  await eventually(() => shell.status().ready);
  const url = `http://127.0.0.1:${shell.http.address().port}`;
  const socket = io(url, { transports: ['websocket'], autoConnect: false });
  const telemetry = [], alerts = [], acks = [];
  socket.on(EVENTS.TELEMETRY, (data) => telemetry.push(data));
  socket.on(EVENTS.ALERT, (data) => alerts.push(data));
  socket.on(EVENTS.COMMAND_ACK, (data) => acks.push(data));
  socket.connect();
  t.after(() => socket.disconnect());
  await eventually(() => socket.connected);
  const request = (event, payload) => socket.timeout(8000).emitWithAck(event, payload);
  const publisher = await mqtt.connectAsync(`mqtt://${config.MQTT_BROKER_ADDRESS}:${config.MQTT_BROKER_PORT}`);
  t.after(async () => publisher.endAsync(true));
  const commands = [];
  publisher.on('message', (topic, bytes) => commands.push({ topic, payload: JSON.parse(bytes.toString()) }));
  await publisher.subscribeAsync(['arl/rta/cmd/dish-099/enable_dish', 'arl/owt/cmd/treatment/enable_treatment']);
  const publish = (topic, payload) => publisher.publishAsync(topic, JSON.stringify(payload), { qos: 1 });
  const ts = Date.now();
  const sample = { v: 1, ts, seq: 1, entity: 'dish-099', signal_strength: 123, scan_id: `test-${randomUUID()}` };
  await publish('arl/rta/dish-099/telemetry/scan', sample);
  await publish('arl/mhe/common/telemetry/environment', { v: 1, ts, seq: 1, entity: 'common', temperature_k: 295 });
  await publish('arl/owt/storage/telemetry/water', { v: 1, ts, seq: 1, entity: 'storage', clean_volume_l: 20000 });
  await eventually(() => telemetry.length >= 3);
  assert.equal(await shell.writer.flush(), true);
  assert.equal(await shell.prisma.telemetryRecord.count({ where: { scanId: sample.scan_id } }), 1);
  await publish('arl/rta/dish-099/telemetry/scan', sample);
  await eventually(() => shell.writer.stats().queued > 0);
  await shell.writer.flush();
  assert.equal(await shell.prisma.telemetryRecord.count({ where: { scanId: sample.scan_id } }), 1);

  const params = new URLSearchParams({ service: 'rta', from: new Date(ts - 1).toISOString(),
    to: new Date(ts + 1000).toISOString(), scanId: sample.scan_id });
  const replay = await (await fetch(`${url}/api/replay?${params}`)).json();
  assert.equal(replay.records.length, 1);
  assert.equal(replay.records[0].payload.signal_strength, 123);
  assert.equal((await fetch(`${url}/resources/arl.geojson`)).status, 200);

  const alertId = `test-${randomUUID()}`;
  const raised = { v: 1, ts, seq: 1, entity: 'dish-099', alert_id: alertId,
    type: 'dish_fault', severity: 'warning', state: 'raised', message: 'Integration test alert' };
  await publish('arl/rta/events/alert', raised);
  await eventually(() => alerts.some((alert) => alert.externalId === alertId));
  const first = alerts.find((alert) => alert.externalId === alertId);
  const deniedAck = await request(EVENTS.ACKNOWLEDGE_ALERT, { service: 'rta', externalId: alertId, revision: first.revision, researcherCode: 'invalid-test-code' });
  assert.equal(deniedAck.ok, false);
  const acceptedAck = await request(EVENTS.ACKNOWLEDGE_ALERT, { service: 'rta', externalId: alertId, revision: first.revision, researcherCode: 'permitted-test-code' });
  assert.equal(acceptedAck.ok, true, JSON.stringify(acceptedAck));
  assert.equal(acceptedAck.data.state, 'raised');
  assert.ok(acceptedAck.data.acknowledgedAt);
  assert.equal(acceptedAck.data.acknowledgedBy, 'Amara Sithole');
  await publish('arl/rta/events/alert', { ...raised, ts: ts + 1, seq: 2, severity: 'critical' });
  await eventually(() => alerts.some((alert) => alert.externalId === alertId && alert.severity === 'critical'));
  const escalated = alerts.findLast((alert) => alert.externalId === alertId);
  assert.equal(escalated.acknowledgedAt, null);
  assert.equal(escalated.acknowledgedBy, null);
  const staleAck = await request(EVENTS.ACKNOWLEDGE_ALERT, { service: 'rta', externalId: alertId, revision: first.revision, researcherCode: 'permitted-test-code' });
  assert.equal(staleAck.ok, false);

  const explanation = 'Replaced the dish cryocooler cartridge and re-ran a calibration scan.';
  const unresolved = await request(EVENTS.RESOLVE_ALERT, { service: 'rta', externalId: alertId,
    revision: escalated.revision, resolution: '   ', researcherCode: 'permitted-test-code' });
  assert.equal(unresolved.ok, false);
  const deniedResolve = await request(EVENTS.RESOLVE_ALERT, { service: 'rta', externalId: alertId,
    revision: escalated.revision, resolution: explanation, researcherCode: 'invalid-test-code' });
  assert.equal(deniedResolve.ok, false);
  const resolved = await request(EVENTS.RESOLVE_ALERT, { service: 'rta', externalId: alertId,
    revision: escalated.revision, resolution: explanation, researcherCode: 'permitted-test-code' });
  assert.equal(resolved.ok, true);
  assert.ok(resolved.data.resolvedAt);
  assert.ok(resolved.data.acknowledgedAt);
  assert.equal(resolved.data.resolution, explanation);
  assert.equal(resolved.data.resolvedBy, 'Amara Sithole');
  // Resolution records operator closure; the service-owned raised/cleared state is untouched.
  assert.equal(resolved.data.state, 'raised');
  const ackAfterResolve = await request(EVENTS.ACKNOWLEDGE_ALERT, { service: 'rta', externalId: alertId,
    revision: resolved.data.revision, researcherCode: 'permitted-test-code' });
  assert.equal(ackAfterResolve.ok, false);

  const denied = await request(EVENTS.CONTROL, { service: 'owt', entityId: 'treatment', control: 'enable_treatment', value: true, researcherCode: 'permitted-test-code' });
  assert.equal(denied.ok, false);
  assert.equal(commands.length, 0);
  const sent = await request(EVENTS.CONTROL, { service: 'rta', entityId: 'dish-099', control: 'enable_dish', value: true, researcherCode: 'permitted-test-code' });
  assert.equal(sent.ok, true);
  await eventually(() => commands.length === 1);
  assert.equal(commands[0].payload.researcher, 'permitted-test-code');
  assert.equal(commands[0].payload.command_id, sent.data.commandId);
  await publish(`arl/rta/ack/${sent.data.commandId}`, { command_id: sent.data.commandId, target: 'dish-099',
    control: 'enable_dish', researcher: 'permitted-test-code', state: 'completed', progress: 1, reason: null, detail: null });
  await eventually(() => acks.length === 1);
  assert.equal(acks[0].state, 'completed');
  assert.equal(Object.hasOwn(acks[0], 'researcher'), false);
  const audit = await (await fetch(`${url}/api/commands/${sent.data.commandId}`)).json();
  assert.equal(audit.status, 'completed');
  assert.equal(JSON.stringify(audit).includes('permitted-test-code'), false);
  const snapshot = await request(EVENTS.SYNC, {});
  const syncedAlert = snapshot.data.alerts.find((alert) => alert.externalId === alertId);
  assert.ok(syncedAlert);
  assert.ok(syncedAlert.acknowledgedAt);
  assert.ok(syncedAlert.resolvedAt);
  assert.equal(syncedAlert.resolution, explanation);
  assert.equal(syncedAlert.acknowledgedBy, 'Amara Sithole');
  assert.equal(syncedAlert.resolvedBy, 'Amara Sithole');
  assert.equal(requests.length, 8);
  // accepted ack, stale ack, resolve, and the post-resolve ack attempt each resolve an identity.
  assert.equal(identities.length, 4);
  const missingCode = await request(EVENTS.CONTROL, { service: 'rta', entityId: 'dish-099', control: 'enable_dish', value: true });
  assert.equal(missingCode.ok, false);
  shell.verifier.fetch = async () => { throw new Error('API offline'); };
  const unavailable = await request(EVENTS.CONTROL, { service: 'rta', entityId: 'dish-099', control: 'enable_dish', value: true, researcherCode: 'permitted-test-code' });
  assert.equal(unavailable.error.code, 'api_unavailable');
  assert.equal(commands.length, 1);

  // Alert lifecycle lives in PostgreSQL, so a fresh process must see the same acknowledged/resolved state.
  await shell.stop();
  const restarted = new CoreShell({ ...config, PORT: 0 });
  restarted.verifier.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    const valid = body.code === 'permitted-test-code' && body.service === 'rta';
    return new Response(JSON.stringify({ valid, reason: valid ? null : 'not_permitted' }));
  };
  t.after(async () => { await restarted.stop(); });
  await restarted.start();
  await eventually(() => restarted.status().ready);
  const restored = (await restarted.alerts.snapshot()).alerts.find((alert) => alert.externalId === alertId);
  assert.ok(restored, 'resolved alert must survive a backend restart');
  assert.ok(restored.acknowledgedAt);
  assert.ok(restored.resolvedAt);
  assert.equal(restored.resolution, explanation);
  assert.equal(restored.resolvedBy, 'Amara Sithole');
  assert.equal(restored.acknowledgedBy, 'Amara Sithole');
  const audited = await (await fetch(`http://127.0.0.1:${restarted.http.address().port}/api/alerts`)).json();
  assert.equal(audited.alerts.find((alert) => alert.externalId === alertId).resolution, explanation);
  // The researcher code used for authorization is never persisted or served.
  assert.equal(JSON.stringify(audited).includes('permitted-test-code'), false);
});
