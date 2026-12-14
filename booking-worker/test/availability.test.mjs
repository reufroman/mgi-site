import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectWindows, windowStillOpen } from '../src/availability.mjs';
import { DEFAULT_CONFIG } from '../src/config.mjs';

// Monday Dec 14 2026, 8:00 AM Mountain (15:00 UTC).
const NOW = new Date('2026-12-14T15:00:00Z');
const slot = (startUtc, hours = 2, extra = {}) => ({
  start: startUtc, end: new Date(Date.parse(startUtc) + hours * 3600_000).toISOString(),
  isAvailable: true, isExceedingIdealBookingPercentage: false, totalAvailability: 2, technicianIds: [1], ...extra,
});
const cap = (...timeslots) => ({ availabilities: [{ timeslots }] });
const rules = { ...DEFAULT_CONFIG.rules };

test('drops unavailable, over-ideal, zero-capacity and too-soon slots', () => {
  const out = selectWindows(cap(
    slot('2026-12-14T16:00:00Z'), // 9 AM today, under 2h lead
    slot('2026-12-14T20:00:00Z'), // 1 PM today, ok
    slot('2026-12-15T15:00:00Z', 2, { isAvailable: false }),
    slot('2026-12-15T17:00:00Z', 2, { isExceedingIdealBookingPercentage: true }),
    slot('2026-12-15T19:00:00Z', 2, { totalAvailability: 0 }),
    slot('2026-12-15T21:00:00Z'),
  ), rules, NOW);
  assert.deepEqual(out.map((w) => w.start), ['2026-12-14T20:00:00.000Z', '2026-12-15T21:00:00.000Z']);
});

test('same-day windows disappear after the cutoff hour', () => {
  const afternoon = new Date('2026-12-14T19:30:00Z'); // 12:30 PM MT
  const out = selectWindows(cap(slot('2026-12-14T22:00:00Z'), slot('2026-12-15T16:00:00Z')), rules, afternoon);
  assert.deepEqual(out.map((w) => w.date), ['2026-12-15']);
});

test('horizon, blackout dates, per-day cap, and initial days', () => {
  const many = [];
  for (let d = 15; d <= 25; d++) for (const h of [15, 17, 19, 21, 23]) many.push(slot(`2026-12-${d}T${h}:00:00Z`));
  const out = selectWindows(cap(...many), { ...rules, blackoutDates: ['2026-12-16'] }, NOW);
  const days = [...new Set(out.map((w) => w.date))];
  assert.ok(!days.includes('2026-12-16'));
  assert.ok(days.every((d) => d < '2026-12-21'), 'within 7-day horizon');
  assert.ok(days.every((d) => out.filter((w) => w.date === d).length <= rules.maxPerDay));
  assert.deepEqual([...new Set(out.filter((w) => w.initial).map((w) => w.date))], days.slice(0, 3));
});

test('tune-up exposure keeps prime morning windows for repairs', () => {
  const out = selectWindows(cap(slot('2026-12-15T15:00:00Z'), slot('2026-12-15T20:00:00Z')), { ...rules, allowedStartHours: [12, 13, 14, 15] }, NOW);
  assert.deepEqual(out.map((w) => w.startHour), [13]);
});

test('daylight saving: local hours stay correct in summer', () => {
  const summerNow = new Date('2027-07-12T14:00:00Z');
  const out = selectWindows(cap(slot('2027-07-13T14:00:00Z')), rules, summerNow); // 8 AM MDT
  assert.equal(out[0].startHour, 8);
});

test('duplicate timeslots across availabilities collapse to one', () => {
  const c = { availabilities: [{ timeslots: [slot('2026-12-15T16:00:00Z')] }, { timeslots: [slot('2026-12-15T16:00:00Z')] }] };
  assert.equal(selectWindows(c, rules, NOW).length, 1);
});

test('re-check finds a still-open window and rejects a taken one', () => {
  const w = { start: '2026-12-15T16:00:00Z', end: '2026-12-15T18:00:00Z' };
  assert.equal(windowStillOpen(cap(slot('2026-12-15T16:00:00Z')), rules, NOW, w), true);
  assert.equal(windowStillOpen(cap(slot('2026-12-15T16:00:00Z', 2, { isAvailable: false })), rules, NOW, w), false);
});

test('flat capacity shape (verified Dec 14 2026) uses startUtc, not the local start with a fake Z', () => {
  const flat = { availabilities: [{
    start: '2026-12-15T09:00:00Z', end: '2026-12-15T11:00:00Z',
    startUtc: '2026-12-15T16:00:00Z', endUtc: '2026-12-15T18:00:00Z',
    totalAvailability: 2, openAvailability: 1, isAvailable: true, isExceedingIdealBookingPercentage: false,
    technicians: [{ id: 1, status: 'Available' }],
  }] };
  const w = selectWindows(flat, rules, NOW);
  assert.equal(w.length, 1);
  assert.equal(w[0].start, '2026-12-15T16:00:00.000Z');
  assert.equal(w[0].startHour, 9);
});

test('slot with openAvailability 0 is not offered even if totalAvailability is positive', () => {
  const flat = { availabilities: [{
    startUtc: '2026-12-15T16:00:00Z', endUtc: '2026-12-15T18:00:00Z', start: 'x', end: 'y',
    totalAvailability: 0.66, openAvailability: 0, isAvailable: true, isExceedingIdealBookingPercentage: false,
  }] };
  assert.equal(selectWindows(flat, rules, NOW).length, 0);
});
