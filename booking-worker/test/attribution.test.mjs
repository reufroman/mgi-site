import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readClickData, sourceLabel, sourceSummary, campaignFor, hasIdentifier } from '../src/attribution.mjs';
import { buildAttributionPayload } from '../src/booking.mjs';

const NOW = 1765000000000 + 86_400_000;
const req = (cookie, extra = {}) => new Request('https://x/api/booking/book', { headers: { cookie, ...extra } });
const click = (o) => `mgi_click=${encodeURIComponent(JSON.stringify(o))}`;

test('no mgi_click cookie means no consent record', () => {
  assert.equal(readClickData(req('')), null);
});

test('Google click with UTMs, landing page and referrer', () => {
  const a = readClickData(req(click({ gclid: 'Cj0KCQ-test_123', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'furnace-repair', lp: '/lp/furnace/?gclid=x', ref: 'https://www.google.com/' })), {}, NOW);
  assert.equal(a.consent, true);
  assert.equal(a.gclid, 'Cj0KCQ-test_123');
  assert.equal(a.landingPath, '/lp/furnace/');
  assert.equal(a.referrerHost, 'www.google.com');
  assert.equal(sourceLabel(a), 'Google Ads');
  assert.equal(sourceSummary(a), '\nSource: Google Ads (ad campaign: furnace-repair)');
});

test('Meta click: fbclid builds fbc when the pixel cookie is absent, _fbp read', () => {
  const a = readClickData(req(`${click({ fbclid: 'IwAR0abc', utm_source: 'facebook', utm_medium: 'paid_social', t: 1765000000000 })}; _fbp=fb.1.1765000000000.123456789`), {}, NOW);
  assert.equal(a.fbc, 'fb.1.1765000000000.IwAR0abc');
  assert.equal(a.fbp, 'fb.1.1765000000000.123456789');
  assert.equal(sourceLabel(a), 'Meta Ads');
  assert.doesNotMatch(sourceSummary(a), /fb\.1|IwAR/); // ad ids never reach the tech-visible summary
});

test('Global Privacy Control wins over a stale cookie', () => {
  assert.equal(readClickData(req(click({ gclid: 'g' }), { 'sec-gpc': '1' })), null);
});

test('unexpected keys and unsafe values are dropped', () => {
  const a = readClickData(req(click({ gclid: '<script>', email: 'a@b.c', utm_source: 'google' })), {}, NOW);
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
  assert.equal(campaignFor(cfg, { fbclid: 'f', utm_medium: 'paid_social' }), 3);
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

// Dec 15 2026 expert review
test('opt-out cookie is honored like GPC', () => {
  assert.equal(readClickData(req(`${click({ gclid: 'g' })}; mgi_optout=1`), {}, NOW), null);
});

test('last ad click wins when the merged cookie has several platforms', () => {
  const a = readClickData(req(click({ gclid: 'G', gclid_t: NOW - 5 * 86_400_000, msclkid: 'M', msclkid_t: NOW - 86_400_000 })), {}, NOW);
  assert.equal(a.lastClick, 'msclkid');
  assert.equal(sourceLabel(a), 'Microsoft Ads');
});

test('clicks older than 90 days and future times are dropped', () => {
  const a = readClickData(req(click({ gclid: 'G', gclid_t: NOW - 91 * 86_400_000, utm_source: 'google' })), {}, NOW);
  assert.equal(a.gclid, undefined);
  const b = readClickData(req(click({ fbclid: 'F', t: 1e308 })), {}, NOW);
  assert.equal(b?.fbclid, undefined);
  assert.equal(b?.fbc, undefined);
});

test('fbclid without a paid medium is organic social, not Meta Ads', () => {
  const a = readClickData(req(click({ fbclid: 'IwAR0abc', t: NOW - 1000 })), {}, NOW);
  assert.equal(sourceLabel(a), 'Facebook or Instagram (organic)');
  assert.equal(campaignFor({ campaignBySource: { 'meta-ads': 617, default: 9 } }, a), 9);
});

test('spoofed search hosts and sentence-like UTMs are rejected', () => {
  assert.equal(sourceLabel({ referrerHost: 'google.attacker.net' }), 'Referral: google.attacker.net');
  assert.equal(sourceLabel({ referrerHost: 'www.google.co.uk' }), 'Organic search');
  const a = readClickData(req(click({ utm_source: 'Call back at 970 555 1234', utm_campaign: 'furnace repair windsor' })), {}, NOW);
  assert.equal(a.utm_source, undefined);
  assert.equal(a.utm_campaign, 'furnace repair windsor');
});

test('google cpc without gclid, GBP, and internal map to their own campaigns', () => {
  const map = { campaignBySource: { 'google-ads': 616, gbp: 700, internal: 999, default: 1 } };
  assert.equal(campaignFor(map, { utm_source: 'google', utm_medium: 'cpc' }), 616);
  assert.equal(campaignFor(map, { utm_source: 'gbp', utm_medium: 'organic' }), 700);
  assert.equal(campaignFor(map, { internal: true }), 999);
  assert.equal(campaignFor(map, { referrerHost: 'www.google.com' }), 1);
});

test('Google _gcl_aw cookie is a fallback when mgi_click is missing', () => {
  const a = readClickData(req(`_gcl_aw=GCL.${Math.floor((NOW - 3600_000) / 1000)}.Cj0Kfallback`), {}, NOW);
  assert.equal(a.gclid, 'Cj0Kfallback');
  assert.equal(sourceLabel(a), 'Google Ads');
});
