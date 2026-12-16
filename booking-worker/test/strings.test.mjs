import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOOKING_STRINGS } from '../../src/data/booking-strings.mjs';

const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`])).sort();
const placeholders = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('Spanish has every English key and nothing extra (English is the source of truth)', () => {
  assert.deepEqual(keys(BOOKING_STRINGS.es), keys(BOOKING_STRINGS.en));
});

test('placeholders match between languages', () => {
  const get = (o, path) => path.split('.').reduce((a, k) => a[k], o);
  for (const k of keys(BOOKING_STRINGS.en)) assert.deepEqual(placeholders(get(BOOKING_STRINGS.es, k)), placeholders(get(BOOKING_STRINGS.en, k)), k);
});

test('no em or en dashes in customer copy', () => {
  assert.doesNotMatch(JSON.stringify(BOOKING_STRINGS), /[–—]/);
});

test('Spanish uses the approved glossary', () => {
  const es = JSON.stringify(BOOKING_STRINGS.es);
  assert.doesNotMatch(es, /horno/i);
  assert.match(BOOKING_STRINGS.es.needs['tune-up'], /Mantenimiento/);
});
