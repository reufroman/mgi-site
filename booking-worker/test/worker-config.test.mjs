import { test } from 'node:test';
import assert from 'node:assert/strict';

// worker.mjs imports cloudflare:workers, so check the guard logic directly on its source contract.
test('demo capacity is gated to the integration tenant', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/worker.mjs', import.meta.url), 'utf8'));
  assert.match(src, /DEMO_CAPACITY === 'synthetic' && env\.ST_ENV === 'integration'/);
});

import { debugOn, sameOriginPage, redactForReview } from '../src/guards.mjs';

test('debug endpoints are off unless the test-tenant deploy switches them on', () => {
  assert.equal(debugOn({ ST_ENV: 'integration' }), false);
  assert.equal(debugOn({ ST_ENV: 'production', DEBUG_ENDPOINTS: '1' }), false);
  assert.equal(debugOn({ ST_ENV: 'integration', DEBUG_ENDPOINTS: '1' }), true);
});

test('Turnstile skip needs an explicit opt-in', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/worker.mjs', import.meta.url), 'utf8'));
  assert.match(src, /env\.ST_ENV === 'integration' && env\.ALLOW_NO_TURNSTILE === '1'/);
});

test('Meta page URL only from our own origin, no query', () => {
  assert.equal(sameOriginPage('https://a.com/lp/x/?gclid=1', 'https://a.com/api/booking/book'), 'https://a.com/lp/x/');
  assert.equal(sameOriginPage('https://evil.com/', 'https://a.com/api/booking/book'), undefined);
  assert.equal(sameOriginPage(null, 'https://a.com/'), undefined);
});

test('review copy shortens hashes and removes IP and browser', () => {
  const h = 'a'.repeat(64);
  const r = redactForReview({ uploads: [{ payload: { data: [{ user_data: { ph: [h], client_ip_address: '1.2.3.4', client_user_agent: 'UA', fbc: 'fb.1.1.F' } }] } }] });
  const u = r.uploads[0].payload.data[0].user_data;
  assert.deepEqual(u.ph, ['aaaaaaaa...']);
  assert.equal(u.client_ip_address, '<redacted>');
  assert.equal(u.client_user_agent, '<redacted>');
  assert.equal(u.fbc, 'fb.1.1.F');
});
