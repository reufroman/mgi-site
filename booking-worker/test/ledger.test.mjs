import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger, MemoryStorage, LedgerConflict, RETENTION } from '../src/ledger.mjs';

test('stale version and illegal transitions are refused', async () => {
  const l = new Ledger(new MemoryStorage(), () => 1000);
  const { record } = await l.begin('t', 'fp', { a: 1 });
  const next = await l.transition('t', record.version, 'submitting', { stage: 'customer' });
  await assert.rejects(l.transition('t', record.version, 'booked'), LedgerConflict);
  const booked = await l.transition('t', next.version, 'booked', { st: { jobId: 1 } });
  await assert.rejects(l.transition('t', booked.version, 'submitting'), LedgerConflict);
});

test('retention strips customer data at 30 days and ServiceTitan ids at 24 hours, except unknowns', async () => {
  let now = 0;
  const l = new Ledger(new MemoryStorage(), () => now);
  let a = (await l.begin('a', 'f', { name: 'x' })).record;
  a = await l.transition('a', a.version, 'submitting');
  await l.transition('a', a.version, 'booked', { st: { jobId: 1 } });
  let u = (await l.begin('u', 'f', { name: 'y' })).record;
  u = await l.transition('u', u.version, 'submitting');
  await l.transition('u', u.version, 'unknown', { st: { customerId: 2 } });
  now = RETENTION.stIdsMs + 1;
  await l.purge();
  assert.deepEqual((await l.get('a')).st, {});
  assert.deepEqual((await l.get('u')).st, { customerId: 2 });
  assert.ok((await l.get('a')).payload);
  now = RETENTION.customerDataMs + 1;
  await l.purge();
  assert.equal((await l.get('a')).payload, null);
});

test('concurrent begin with the same token creates exactly one intent', async () => {
  const storage = new MemoryStorage();
  // Slow storage widens the race window.
  const slow = { ...storage, get: async (k) => { const v = await storage.get(k); await new Promise((r) => setTimeout(r, 5)); return v; }, put: (k, v) => storage.put(k, v), delete: (k) => storage.delete(k), list: (o) => storage.list(o) };
  const l = new Ledger(slow, () => 1);
  const results = await Promise.all([1, 2, 3, 4].map(() => l.begin('same', 'fp', {})));
  assert.equal(results.filter((r) => r.created).length, 1);
});
