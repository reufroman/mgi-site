import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syntheticCapacity, zonedToUtc } from '../src/demo-capacity.mjs';
import { selectWindows } from '../src/availability.mjs';
import { DEFAULT_CONFIG } from '../src/config.mjs';

test('zonedToUtc handles Mountain standard and daylight time', () => {
  assert.equal(zonedToUtc('2026-12-15', 8).toISOString(), '2026-12-15T15:00:00.000Z');
  assert.equal(zonedToUtc('2026-07-15', 8).toISOString(), '2026-07-15T14:00:00.000Z');
});

test('synthetic capacity is weekday-only, in the verified shape, and flows through selectWindows', () => {
  const cap = syntheticCapacity({ startsOnOrAfter: '2026-12-14T00:00:00', endsOnOrBefore: '2026-12-20T23:59:59', businessUnitIds: [1165] });
  const days = new Set(cap.availabilities.map((a) => a.startUtc.slice(0, 10)));
  assert.ok(!days.has('2026-12-19') && !days.has('2026-12-20'));
  assert.ok(cap.availabilities.some((a) => !a.isAvailable), 'some windows are full');
  const windows = selectWindows(cap, DEFAULT_CONFIG.rules, new Date('2026-12-14T22:30:00Z'));
  assert.ok(windows.length > 0);
  assert.ok(windows.every((w) => [8, 10, 13, 15].includes(w.startHour)));
});
