import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServiceTitanClient, StError, classifyWriteStatus } from '../src/st-client.mjs';

function fakeFetch(script) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    const next = script.shift();
    if (!next) throw new Error('unexpected call ' + url);
    if (next === 'network') throw new TypeError('network');
    return new Response(next.body === undefined ? '{}' : JSON.stringify(next.body), { status: next.status ?? 200 });
  };
  fn.calls = calls;
  return fn;
}
const token = { status: 200, body: { access_token: 't1', expires_in: 900 } };
const make = (fetch) => new ServiceTitanClient({ env: 'integration', tenantId: '1713601729', clientId: 'c', clientSecret: 's', appKey: 'k', fetch, sleep: async () => {} });

test('write status classification', () => {
  assert.equal(classifyWriteStatus(200), 'ok');
  assert.equal(classifyWriteStatus(400), 'definitive');
  assert.equal(classifyWriteStatus(409), 'definitive');
  assert.equal(classifyWriteStatus(401), 'auth');
  assert.equal(classifyWriteStatus(429), 'unknown');
  assert.equal(classifyWriteStatus(408), 'unknown');
  assert.equal(classifyWriteStatus(503), 'unknown');
});

test('token is cached and app key header is sent to the integration host', async () => {
  const f = fakeFetch([token, { body: { availabilities: [] } }, { body: { availabilities: [] } }]);
  const c = make(f);
  await c.getCapacity({ startsOnOrAfter: 'a', endsOnOrBefore: 'b' });
  await c.getCapacity({ startsOnOrAfter: 'a', endsOnOrBefore: 'b' });
  assert.equal(f.calls.filter((x) => x.url.includes('/connect/token')).length, 1);
  const api = f.calls[1];
  assert.equal(api.url, 'https://api-integration.servicetitan.io/dispatch/v2/tenant/1713601729/capacity');
  assert.equal(api.init.headers['ST-App-Key'], 'k');
  assert.equal(api.init.headers.authorization, 'Bearer t1');
});

test('reads retry on 5xx and 429, then succeed', async () => {
  const f = fakeFetch([token, { status: 503 }, { status: 429 }, { body: { ok: 1 } }]);
  assert.deepEqual(await make(f).getCapacity({}), { ok: 1 });
});

test('a write is sent once; a timeout is unknown, never retried', async () => {
  const f = fakeFetch([token, 'network']);
  await assert.rejects(make(f).createJob({}), (e) => e instanceof StError && e.kind === 'unknown');
  assert.equal(f.calls.length, 2);
});

test('a write 500 is unknown; a 400 is definitive', async () => {
  await assert.rejects(make(fakeFetch([token, { status: 500 }])).createJob({}), (e) => e.kind === 'unknown');
  await assert.rejects(make(fakeFetch([token, { status: 400 }])).createJob({}), (e) => e.kind === 'definitive');
});

test('a 2xx write with no id is unknown, not success', async () => {
  await assert.rejects(make(fakeFetch([token, { body: {} }])).createJob({}), (e) => e.kind === 'unknown');
});

test('401 refreshes the token once and repeats the write', async () => {
  const f = fakeFetch([token, { status: 401 }, { status: 200, body: { access_token: 't2', expires_in: 900 } }, { body: { id: 7 } }]);
  assert.deepEqual(await make(f).createJob({}), { jobId: 7 });
  assert.equal(f.calls[3].init.headers.authorization, 'Bearer t2');
});

test('production host is used for production', () => {
  const c = new ServiceTitanClient({ env: 'production', tenantId: '1', clientId: 'c', clientSecret: 's', appKey: 'k', fetch: async () => {} });
  assert.match(c.url('jpm/v2', 'jobs'), /^https:\/\/api\.servicetitan\.io\/jpm\/v2\/tenant\/1\/jobs$/);
});

test('createJob wraps externalData with the app GUID; lookup passes the GUID', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), body: init.body });
    if (String(url).includes('/connect/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 900 }), { status: 200 });
    if (init.method === 'POST') return new Response(JSON.stringify({ id: 9 }), { status: 200 });
    return new Response(JSON.stringify({ data: [{ id: 9, externalData: [{ key: 'mgiRequestId', value: 'r1' }] }], hasMore: false }), { status: 200 });
  };
  const c = new ServiceTitanClient({ env: 'integration', tenantId: '1', clientId: 'c', clientSecret: 's', appKey: 'k', externalDataGuid: 'g-1', fetch, sleep: async () => {} });
  await c.createJob({ customerId: 1, externalData: [{ key: 'mgiRequestId', value: 'r1' }] });
  const jobBody = JSON.parse(calls.find((x) => x.url.includes('/jobs') && x.body).body);
  assert.deepEqual(jobBody.externalData, { applicationGuid: 'g-1', externalData: [{ key: 'mgiRequestId', value: 'r1' }] });
  const found = await c.findJobByRequestId('r1', '2026-12-14T00:00:00Z');
  assert.deepEqual(found, { complete: true, jobId: 9 });
  assert.match(calls.at(-1).url, /externalDataApplicationGuid=g-1/);
  assert.doesNotMatch(calls.at(-1).url, /createdOnOrAfter/);
});

test('without the GUID, lookup cannot prove absence', async () => {
  const c = new ServiceTitanClient({ env: 'integration', tenantId: '1', clientId: 'c', clientSecret: 's', appKey: 'k', fetch: async () => { throw new Error('no call expected'); } });
  assert.deepEqual(await c.findJobByRequestId('r1', 'x'), { complete: false });
});

test('attribution writes accept a 200 with an empty body', async () => {
  const fetch = async (url) => String(url).includes('/connect/token')
    ? new Response(JSON.stringify({ access_token: 't', expires_in: 900 }), { status: 200 })
    : new Response('', { status: 200 });
  const c = new ServiceTitanClient({ env: 'integration', tenantId: '1', clientId: 'c', clientSecret: 's', appKey: 'k', fetch, sleep: async () => {} });
  assert.deepEqual(await c.createWebBookingAttribution({ bookingId: 1, webSessionData: { landingPageUrl: '', referrerUrl: '' } }), {});
  assert.deepEqual(await c.createScheduledJobAttribution({ jobId: 1, webSessionData: { landingPageUrl: '', referrerUrl: '' } }), {});
});
