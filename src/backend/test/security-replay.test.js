import test from 'node:test';
import assert from 'node:assert/strict';
import { ResearcherVerifier } from '../security/ResearcherVerifier.js';
import { buildReplayQuery } from '../replay/router.js';
import { resetsAcknowledgment, AlertService } from '../alerts/AlertService.js';
import { loadConfig } from '../config.js';

const response = (data, status = 200) => new Response(JSON.stringify(data), { status });

test('verifies exact ARL API contract on every action and service', async () => {
  const requests = [];
  const verifier = new ResearcherVerifier({ baseUrl: 'http://arl-api:8080/', fetchImpl: async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body), method: options.method });
    return response({ valid: true, reason: null });
  } });
  await verifier.verify(' sample-code ', 'rta');
  await verifier.verify('sample-code', 'mhe');
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], { url: 'http://arl-api:8080/v1/researchers/verify',
    method: 'POST', body: { code: 'sample-code', service: 'rta' } });
});

test('fails closed for denied, unavailable, malformed, and misleading responses', async () => {
  for (const fetchImpl of [
    async () => response({ valid: false, reason: 'defunct' }),
    async () => response({ valid: true, reason: null }, 503),
    async () => response({ valid: 'true' }),
    async () => response({ valid: true, reason: 'not_permitted' }),
    async () => { throw new Error('network failure'); },
  ]) {
    const verifier = new ResearcherVerifier({ baseUrl: 'http://arl-api', fetchImpl });
    await assert.rejects(() => verifier.verify('sample-code', 'owt'), (error) =>
      ['api_unavailable', 'researcher_not_permitted'].includes(error.code));
  }
});

const replay = { service: 'rta', from: '2026-01-01T00:00:00Z', to: '2026-01-01T01:00:00Z' };

test('replay uses bounded keyset pagination and consistent timestamp/id ordering', () => {
  const cursor = Buffer.from(JSON.stringify({ id: 'a'.repeat(64), observedAt: '2026-01-01T00:10:00Z' })).toString('base64url');
  const forward = buildReplayQuery({ ...replay, cursor, limit: '50' });
  const backward = buildReplayQuery({ ...replay, cursor, direction: 'backward' });
  assert.deepEqual(forward.args.orderBy, [{ observedAt: 'asc' }, { id: 'asc' }]);
  assert.equal(forward.args.take, 51);
  assert.equal(forward.args.where.OR[1].id.gt, 'a'.repeat(64));
  assert.equal(backward.args.where.OR[1].id.lt, 'a'.repeat(64));
  assert.deepEqual(backward.args.orderBy, [{ observedAt: 'desc' }, { id: 'desc' }]);
});

test('replay rejects unbounded windows, bad dates, invalid cursors, and oversized limits', () => {
  for (const change of [{ to: '2026-02-01T00:00:00Z' }, { from: 'bad' }, { to: replay.from },
    { service: 'unknown' }, { cursor: 'bad' }, { limit: '100000' }]) {
    assert.throws(() => buildReplayQuery({ ...replay, ...change }));
  }
});

test('escalations and re-raises re-annunciate, clears do not acknowledge', () => {
  assert.equal(resetsAcknowledgment({ state: 'raised', severity: 'warning' }, { state: 'raised', severity: 'critical' }), true);
  assert.equal(resetsAcknowledgment({ state: 'cleared', severity: 'warning' }, { state: 'raised', severity: 'warning' }), true);
  assert.equal(resetsAcknowledgment({ state: 'raised', severity: 'critical' }, { state: 'cleared', severity: 'critical' }), false);
});

test('resolution demands an authorized researcher code and a written explanation before any write', async () => {
  const touched = [];
  const prisma = { $transaction: () => { touched.push('database'); throw new Error('database must not be reached'); } };
  const verifier = {
    verify: async (code, service) => {
      touched.push(`verify:${service}:${code}`);
      if (code !== 'permitted-code') {
        const error = new Error('Researcher Code is not permitted for this service.');
        Object.assign(error, { code: 'researcher_not_permitted', status: 403 });
        throw error;
      }
    },
    identify: async (code) => { touched.push(`identify:${code}`); return { code, name: 'Amara Sithole' }; },
  };
  const alerts = new AlertService({ prisma, verifier, emit: () => {} });
  const request = { service: 'rta', externalId: 'alert-1', revision: 2, researcherCode: 'permitted-code' };

  await assert.rejects(() => alerts.resolve({ ...request, resolution: '   ' }), (error) => error.code === 'resolution_required');
  await assert.rejects(() => alerts.resolve({ ...request, resolution: 'x'.repeat(2001) }), (error) => error.code === 'resolution_required');
  await assert.rejects(() => alerts.resolve({ ...request, resolution: 'Sensor replaced.', researcherCode: 'denied-code' }),
    (error) => error.code === 'researcher_not_permitted');
  assert.deepEqual(touched, ['verify:rta:denied-code']);
});

test('researcher identity for the audit trail comes from the register, never from the code itself', async () => {
  const calls = [];
  const verifier = new ResearcherVerifier({ baseUrl: 'http://arl-api:8080', fetchImpl: async (url, options) => {
    calls.push({ url, method: options.method });
    return response({ code: 'arl-as3', name: '  Amara Sithole  ', experiments: ['rta'], status: 'active' });
  } });
  assert.deepEqual(await verifier.identify('arl-as3'), { code: 'arl-as3', name: 'Amara Sithole' });
  assert.deepEqual(calls, [{ url: 'http://arl-api:8080/v1/researchers/arl-as3', method: 'GET' }]);
  for (const body of [{}, { name: '   ' }, { code: 'arl-as3' }]) {
    const offline = new ResearcherVerifier({ baseUrl: 'http://arl-api', fetchImpl: async () => response(body) });
    await assert.rejects(() => offline.identify('arl-as3'), (error) => error.code === 'api_unavailable');
  }
});

test('configuration requires PostgreSQL and enforces a 5–10 second interval', () => {
  const config = { DATABASE_URL: 'postgresql://arl:dev@localhost/arl', ARL_API_URL: 'http://localhost:8080' };
  assert.equal(loadConfig(config).BATCH_INTERVAL_MS, 5000);
  assert.throws(() => loadConfig({ ...config, DATABASE_URL: 'file:./local.db' }));
  assert.throws(() => loadConfig({ ...config, BATCH_INTERVAL_MS: 1000 }));
  assert.throws(() => loadConfig({ ...config, BATCH_INTERVAL_MS: 11000 }));
});
