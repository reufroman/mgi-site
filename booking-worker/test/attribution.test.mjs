import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readClickData, sourceLabel, sourceSummary, campaignFor, hasIdentifier } from '../src/attribution.mjs';
import { buildAttributionPayload } from '../src/booking.mjs';

const req = (cookie, extra = {}) => new Request('https://x/api/booking/book', { headers: { cookie, ...extra } });
const click = (o) => `mgi_click=${encodeURIComponent(JSON.stringify(o))}`;

test('no mgi_click cookie means no consent record', () => {
  assert.equal(readClickData(req('')), null);
});

test('Google click with UTMs, landing page and referrer', () => {
  const a = readClickData(req(click({ gclid: 'Cj0KCQ-test_123', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'furnace-repair', lp: '/lp/furnace/?gclid=x', ref: 'https://www.google.com/' })));
  assert.equal(a.consent, true);
  assert.equal(a.gclid, 'Cj0KCQ-test_123');
  assert.equal(a.landingPath, '/lp/furnace/');
  assert.equal(a.referrerHost, 'www.google.com');
  assert.equal(sourceLabel(a), 'Google Ads');
  assert.match(sourceSummary(a), /Click IDs: gclid Cj0KCQ-test_123/);
});

test('Meta click: fbclid builds fbc when the pixel cookie is absent, _fbp read', () => {
  const a = readClickData(req(`${click({ fbclid: 'IwAR0abc', utm_source: 'facebook', utm_medium: 'paid_social', t: 1765000000000 })}; _fbp=fb.1.1765000000000.123456789`));
  assert.equal(a.fbc, 'fb.1.1765000000000.IwAR0abc');
  assert.equal(a.fbp, 'fb.1.1765000000000.123456789');
  assert.equal(sourceLabel(a), 'Meta Ads');
  assert.match(sourceSummary(a), /Meta browser IDs: fbp fb\.1/);
});

test('Global Privacy Control wins over a stale cookie', () => {
  assert.equal(readClickData(req(click({ gclid: 'g' }), { 'sec-gpc': '1' })), null);
});

test('unexpected keys and unsafe values are dropped', () => {
  const a = readClickData(req(click({ gclid: '<script>', email: 'a@b.c', utm_source: 'google' })));
  assert.equal(a.gclid, undefined);
  assert.equal(a.email, undefined);
  assert.equal(a.utm_source, 'google');
});

test('internal IPs are labeled and carry no ids into the summary', () => {
  const a = readClickData(req(click({ gclid: 'g' }), { 'cf-connecting-ip': '203.0.113.9' }), { internalIps: ['203.0.113.9'] });
  assert.equal(sourceLabel(a), 'Internal or test traffic');
  assert.doesNotMatch(sourceSummary(a), /gclid/);
});

test('labels for Microsoft, organic search, referral and direct', () => {
  assert.equal(sourceLabel({ msclkid: 'm' }), 'Microsoft Ads');
  assert.equal(sourceLabel({ referrerHost: 'www.google.com' }), 'Organic search');
  assert.equal(sourceLabel({ referrerHost: 'nextdoor.com' }), 'Referral: nextdoor.com');
  assert.equal(sourceLabel(null), 'Direct or unknown');
  assert.equal(hasIdentifier({ referrerHost: 'www.google.com' }), false);
});

test('campaign mapping falls back to the default campaign', () => {
  const cfg = { campaignId: 1, campaignBySource: { 'google-ads': 2, 'meta-ads': 3 } };
  assert.equal(campaignFor(cfg, { gclid: 'g' }), 2);
  assert.equal(campaignFor(cfg, { fbclid: 'f' }), 3);
  assert.equal(campaignFor(cfg, null), 1);
});

test('attribution payload rebuilds the landing URL with click ids', () => {
  const p = buildAttributionPayload({ bookingId: 5 }, { landingPath: '/lp/furnace/', referrerHost: 'www.google.com', gclid: 'G', fbclid: 'F', utm_source: 'google' });
  const u = new URL(p.webSessionData.landingPageUrl);
  assert.equal(u.origin + u.pathname, 'https://mgiheatingandair.com/lp/furnace/');
  assert.equal(u.searchParams.get('fbclid'), 'F');
  assert.equal(p.webSessionData.referrerUrl, 'https://www.google.com/');
  assert.equal(p.webSessionData.gclid, 'G');
});
