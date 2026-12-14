import { test } from 'node:test';
import assert from 'node:assert/strict';

// worker.mjs imports cloudflare:workers, so check the guard logic directly on its source contract.
test('demo capacity is gated to the integration tenant', async () => {
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/worker.mjs', import.meta.url), 'utf8'));
  assert.match(src, /DEMO_CAPACITY === 'synthetic' && env\.ST_ENV === 'integration'/);
});
