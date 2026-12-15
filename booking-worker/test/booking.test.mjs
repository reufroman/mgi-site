import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BookingService, buildSummary } from '../src/booking.mjs';
import { Ledger, MemoryStorage } from '../src/ledger.mjs';
import { resolveConfig } from '../src/config.mjs';
import { StError } from '../src/st-client.mjs';

const NOW = new Date('2026-12-14T15:00:00Z');
const WINDOW = { start: '2026-12-15T16:00:00.000Z', end: '2026-12-15T18:00:00.000Z' };
const openCapacity = { availabilities: [{ timeslots: [{ start: WINDOW.start, end: WINDOW.end, isAvailable: true, isExceedingIdealBookingPercentage: false, totalAvailability: 1 }] }] };

function liveConfig(over = {}) {
  return resolveConfig({
    mode: 'live', serviceZips: ['80550'], bookingProviderId: 9, campaignId: 5,
    needs: { 'no-heat': { jobTypeId: 11, businessUnitId: 22 }, 'tune-up': { jobTypeId: 12, businessUnitId: 22 } },
    ...over,
  });
}

function fakeClient(over = {}) {
  const calls = [];
  const rec = (name, fn) => async (...args) => { calls.push({ name, args }); return fn(...args); };
  const c = {
    getCapacity: rec('getCapacity', async () => openCapacity),
    createCustomer: rec('createCustomer', async () => ({ customerId: 100, locationId: 200 })),
    createJob: rec('createJob', async () => ({ jobId: 300 })),
    createBooking: rec('createBooking', async () => ({ bookingId: 400 })),
    findJobByRequestId: rec('findJobByRequestId', async () => ({ complete: true })),
    createWebBookingAttribution: rec('createWebBookingAttribution', async () => ({})),
    createScheduledJobAttribution: rec('createScheduledJobAttribution', async () => ({})),
    ...Object.fromEntries(Object.entries(over).map(([k, fn]) => [k, rec(k, fn)])),
  };
  c.calls = calls;
  c.count = (n) => calls.filter((x) => x.name === n).length;
  return c;
}

let n = 0;
const submission = (over = {}) => ({
  token: `tok_${String(++n).padStart(22, '0')}`, need: 'no-heat', firstName: 'Ana', lastName: 'Lopez',
  phone: '(970) 555-0142', email: '', address: { street: '123 Main St', city: 'Windsor', zip: '80550' },
  language: 'en', systemDown: true, window: WINDOW, ...over,
});

function setup(client = fakeClient(), cfg = liveConfig()) {
  const ledger = new Ledger(new MemoryStorage(), () => NOW.getTime());
  return { client, ledger, svc: new BookingService({ client, ledger, config: cfg, now: () => NOW }) };
}

test('live path: re-check, customer, job with appointment, booked', async () => {
  const { client, svc, ledger } = setup();
  const s = submission();
  const r = await svc.book(s);
  assert.equal(r.body.state, 'booked');
  assert.deepEqual(r.body.window, WINDOW);
  assert.equal(r.attribute, true);
  const job = client.calls.find((c) => c.name === 'createJob').args[0];
  assert.equal(job.customerId, 100);
  assert.equal(job.locationId, 200);
  assert.equal(job.jobTypeId, 11);
  assert.deepEqual(job.appointments[0], { start: WINDOW.start, end: WINDOW.end, arrivalWindowStart: WINDOW.start, arrivalWindowEnd: WINDOW.end });
  assert.deepEqual(job.externalData, [{ key: 'mgiRequestId', value: s.token }]);
  assert.equal((await ledger.get(s.token)).st.jobId, 300);
  assert.ok(!('jobId' in r.body) && !JSON.stringify(r.body).includes('300'), 'no ServiceTitan ids to the browser');
});

test('double submit with the same token makes one job', async () => {
  const { client, svc } = setup();
  const s = submission();
  const [a, b] = await Promise.all([svc.book(s), svc.book(s)]);
  await svc.book(s);
  assert.equal(client.count('createJob'), 1);
  assert.equal(a.body.state, 'booked');
  assert.equal(b.body.state, 'booked', 'the second tap waits and returns the same booking');
});

test('same token with changed data is a conflict, no provider call', async () => {
  const { client, svc } = setup();
  const s = submission();
  await svc.book(s);
  const r = await svc.book({ ...s, lastName: 'Different' });
  assert.equal(r.status, 409);
  assert.equal(client.count('createJob'), 1);
});

test('slot taken between view and submit: no customer, no job', async () => {
  const client = fakeClient({ getCapacity: async () => ({ availabilities: [] }) });
  const { svc } = setup(client);
  const r = await svc.book(submission());
  assert.equal(r.body.state, 'slot_taken');
  assert.equal(client.count('createCustomer'), 0);
});

test('job timeout is UNKNOWN and is never re-sent', async () => {
  const client = fakeClient({ createJob: async () => { throw new StError('unknown', 0, 'timeout'); } });
  const { svc } = setup(client);
  const s = submission();
  const r = await svc.book(s);
  assert.equal(r.body.state, 'unknown');
  assert.equal(r.alert, true);
  await svc.book(s);
  assert.equal(client.count('createJob'), 1);
});

test('reconcile finds the job by request id and marks it booked', async () => {
  const client = fakeClient({
    createJob: async () => { throw new StError('unknown', 504, 'gateway'); },
    findJobByRequestId: async () => ({ complete: true, jobId: 301 }),
  });
  const { svc, ledger } = setup(client);
  const s = submission();
  await svc.book(s);
  assert.deepEqual(await svc.reconcile(s.token), { resolved: true, state: 'booked' });
  assert.equal((await ledger.get(s.token)).st.jobId, 301);
  assert.equal(client.count('createJob'), 1);
});

test('reconcile that finds nothing leaves it UNKNOWN for a person', async () => {
  const client = fakeClient({ createJob: async () => { throw new StError('unknown', 0, 'x'); } });
  const { svc } = setup(client);
  const s = submission();
  await svc.book(s);
  assert.deepEqual(await svc.reconcile(s.token), { resolved: false, state: 'unknown' });
});

test('customer-create timeout is UNKNOWN at the customer stage', async () => {
  const client = fakeClient({ createCustomer: async () => { throw new StError('unknown', 0, 'x'); } });
  const { svc, ledger } = setup(client);
  const s = submission();
  const r = await svc.book(s);
  assert.equal(r.body.state, 'unknown');
  assert.equal((await ledger.get(s.token)).stage, 'customer');
  assert.equal(client.count('createJob'), 0);
});

test('a definitive job rejection falls back to a booking request', async () => {
  const client = fakeClient({ createJob: async () => { throw new StError('definitive', 400, 'bad'); } });
  const { svc } = setup(client);
  const r = await svc.book(submission());
  assert.equal(r.body.state, 'requested');
  assert.equal(r.body.path, 'booking');
  assert.equal(client.count('createBooking'), 1);
});

test('capacity read failure degrades to a booking request, not an error', async () => {
  const client = fakeClient({ getCapacity: async () => { throw new StError('unknown', 503, 'down'); } });
  const { svc } = setup(client);
  const r = await svc.book(submission());
  assert.equal(r.body.state, 'requested');
  assert.equal(client.count('createJob'), 0);
});

test('estimate need always goes to the booking path', async () => {
  const { client, svc } = setup();
  const r = await svc.book(submission({ need: 'estimate' }));
  assert.equal(r.body.state, 'requested');
  assert.equal(client.count('createJob'), 0);
  const b = client.calls.find((c) => c.name === 'createBooking').args[1];
  assert.match(b.summary, /Requested window \(not reserved\)/);
});

test('ZIP outside the approved list goes to the booking path', async () => {
  const { client, svc } = setup();
  await svc.book(submission({ address: { street: '1 A St', city: 'Denver', zip: '80202' } }));
  assert.equal(client.count('createJob'), 0);
  assert.equal(client.count('createBooking'), 1);
});

test('request mode turns every need into a booking request', async () => {
  const { client, svc } = setup(fakeClient(), liveConfig({ mode: 'request' }));
  const r = await svc.book(submission());
  assert.equal(r.body.state, 'requested');
  assert.equal(client.count('getCapacity'), 0);
});

test('phone mode makes no provider calls', async () => {
  const { client, svc } = setup(fakeClient(), liveConfig({ mode: 'phone' }));
  const r = await svc.book(submission());
  assert.equal(r.body.state, 'rejected');
  assert.equal(r.body.reason, 'phone_mode');
  assert.equal(client.calls.length, 0);
});

test('validation errors return 400 with field keys and no ledger record', async () => {
  const { svc, client } = setup();
  const r = await svc.book(submission({ phone: '123', address: { street: '', city: 'Windsor', zip: 'abc' } }));
  assert.equal(r.status, 400);
  assert.deepEqual(Object.keys(r.body.errors).sort(), ['phone', 'street', 'zip']);
  assert.equal(client.calls.length, 0);
});

test('attribution: no consent, no id, booking path sends, failure never changes booking state', async () => {
  const failing = fakeClient({ createWebBookingAttribution: async () => { throw new StError('definitive', 400, 'x'); } });
  const { svc, ledger } = setup(failing, liveConfig({ mode: 'request' }));
  const s1 = submission();
  await svc.book(s1);
  assert.equal((await svc.attribute(s1.token, { consent: false, gclid: 'g' })).attribution.state, 'no_consent');
  assert.equal((await svc.attribute(s1.token, { consent: true })).attribution.state, 'no_identifier');
  const after = await svc.attribute(s1.token, { consent: true, gclid: 'g', utm_source: 'google' });
  assert.equal(after.attribution.state, 'failed');
  assert.equal((await ledger.get(s1.token)).state, 'requested');
});

test('attribution on the job path waits for the Marketing Pro answer unless enabled', async () => {
  const { client, svc } = setup();
  const s = submission();
  await svc.book(s);
  assert.equal((await svc.attribute(s.token, { consent: true, gclid: 'g' })).attribution.state, 'deferred_job_path');
  assert.equal(client.count('createScheduledJobAttribution'), 0);
  const on = setup(fakeClient(), liveConfig({ jobAttribution: 'scheduled-job' }));
  const s2 = submission();
  await on.svc.book(s2);
  const r = await on.svc.attribute(s2.token, { consent: true, gclid: 'g' });
  assert.equal(r.attribution.state, 'sent');
  assert.equal(on.client.calls.find((c) => c.name === 'createScheduledJobAttribution').args[0].jobId, 300);
});

test('summary carries language preference and customer words for the office', () => {
  const s = buildSummary({ need: 'no-heat', systemDown: true, language: 'es', notes: 'Gate code 1234' });
  assert.match(s, /No heat/);
  assert.match(s, /Spanish/);
  assert.match(s, /Gate code 1234/);
});

test('a definitive customer rejection falls back to a booking request', async () => {
  const client = fakeClient({ createCustomer: async () => { throw new StError('definitive', 400, 'bad address'); } });
  const { svc } = setup(client);
  const r = await svc.book(submission());
  assert.equal(r.body.state, 'requested');
  assert.equal(client.count('createJob'), 0);
  assert.equal(client.count('createBooking'), 1);
});

test('attribution payload matches the verified webSessionData shape', async () => {
  const { buildAttributionPayload } = await import('../src/booking.mjs');
  const p = buildAttributionPayload({ bookingId: 5 }, { gclid: 'G1', utm_source: 'google', landingPage: 'https://mgiheatingandair.com/lp/furnace/', referrer: 'https://www.google.com/' });
  assert.equal(p.bookingId, 5);
  assert.equal(p.webSessionData.gclid, 'G1');
  assert.equal(p.webSessionData.referrerUrl, 'https://www.google.com/');
  const u = new URL(p.webSessionData.landingPageUrl);
  assert.equal(u.searchParams.get('gclid'), 'G1');
  assert.equal(u.searchParams.get('utm_source'), 'google');
  const bare = buildAttributionPayload({ jobId: 7 }, {});
  assert.deepEqual(bare, { jobId: 7, webSessionData: { landingPageUrl: 'https://mgiheatingandair.com/', referrerUrl: '' } });
});
