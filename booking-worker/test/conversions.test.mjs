import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildConversions, sha256 } from '../src/conversions.mjs';

const rec = (state) => ({ token: 'tok_abc', state, createdAt: Date.parse('2026-12-15T03:00:00Z'),
  payload: { need: 'no-heat', firstName: 'Ann', lastName: "O'Neil", phone: '9705551234', email: ' Ann@Example.com ', address: { city: 'Fort Collins', zip: '80525' } } });
const cfg = { conversions: { mode: 'dry-run', values: { 'no-heat': 350 } } };

test('off by default and never without consent or for internal traffic', async () => {
  assert.equal((await buildConversions(rec('booked'), { consent: true, gclid: 'g' }, {})).state, 'off');
  assert.equal((await buildConversions(rec('booked'), null, cfg)).state, 'no_consent');
  assert.equal((await buildConversions(rec('booked'), { consent: true, internal: true, gclid: 'g' }, cfg)).state, 'internal');
});

test('Google upload: gclid, Mountain time, value, hashed phone and email', async () => {
  const out = await buildConversions(rec('booked'), { consent: true, gclid: 'G1' }, cfg);
  const g = out.uploads.find((u) => u.platform === 'google-ads').payload.conversions[0];
  assert.equal(g.gclid, 'G1');
  assert.equal(g.conversionDateTime, '2026-12-14 20:00:00-07:00');
  assert.equal(g.conversionValue, 350);
  assert.equal(g.orderId, 'tok_abc');
  assert.equal(g.userIdentifiers[0].hashedPhoneNumber, await sha256('+19705551234'));
  assert.equal(g.userIdentifiers[1].hashedEmail, await sha256('ann@example.com'));
});

test('Meta event: Schedule for booked, Lead for request, dedupe id, fbc/fbp unhashed', async () => {
  const attr = { consent: true, fbclid: 'F', fbc: 'fb.1.1.F', fbp: 'fb.1.1.2' };
  const booked = (await buildConversions(rec('booked'), attr, cfg, { pageUrl: 'https://x/' })).uploads[0].payload.data[0];
  assert.equal(booked.event_name, 'Schedule');
  assert.equal(booked.event_id, 'tok_abc');
  assert.equal(booked.user_data.fbc, 'fb.1.1.F');
  assert.deepEqual(booked.user_data.ln, [await sha256('oneil')]);
  assert.deepEqual(booked.user_data.ct, [await sha256('fortcollins')]);
  const lead = (await buildConversions(rec('requested'), attr, cfg)).uploads[0].payload.data[0];
  assert.equal(lead.event_name, 'Lead');
});

test('no click id means nothing to upload', async () => {
  const out = await buildConversions(rec('booked'), { consent: true, utm_source: 'google' }, cfg);
  assert.equal(out.state, 'no_click');
});

test('review fixes: Meta phone without +, Gmail normalized for Google, no asserted consent, no zero value', async () => {
  const r = rec('booked');
  r.payload.email = 'Ann.Lee+hvac@Gmail.com';
  const out = await buildConversions(r, { consent: true, gclid: 'G', fbclid: 'F', fbc: 'fb.1.1.F' }, { conversions: { mode: 'dry-run', values: {} } });
  const g = out.uploads.find((u) => u.platform === 'google-ads').payload.conversions[0];
  const m = out.uploads.find((u) => u.platform === 'meta').payload.data[0];
  assert.equal(g.userIdentifiers[1].hashedEmail, await sha256('annlee@gmail.com'));
  assert.deepEqual(m.user_data.em, [await sha256('ann.lee+hvac@gmail.com')]);
  assert.deepEqual(m.user_data.ph, [await sha256('19705551234')]);
  assert.equal(g.consent, undefined);
  assert.equal(g.conversionValue, undefined);
  assert.equal(m.custom_data.value, undefined);
  assert.equal(g.userIdentifiers[2].addressInfo.postalCode, '80525');
});
