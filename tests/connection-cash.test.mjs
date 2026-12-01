import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {offers} from '../src/data/holiday-specials.mjs';
import {rewards, rules} from '../src/data/connection-cash.mjs';

const card = offers.find(offer => offer.id === 'referral');
const files = [
  'src/data/connection-cash.mjs',
  'src/pages/connection-cash/index.astro',
  'src/layouts/ReferralFrame.astro',
  'src/components/ConnectionCashReferral.astro',
  'referral-backend/wrangler.jsonc',
];
const source = files.map(file => fs.readFileSync(file, 'utf8')).join('\n');

test('reward amounts match specials card 07', () => {
  assert.deepEqual(rewards.map(r => r.reward), ['$200', '$300']);
  assert.match(card.body, /\$200 when they buy a system from \$10,000 to \$19,999/);
  assert.match(card.body, /\$300 when the system is \$20,000 or more/);
  assert.equal(rewards[0].purchase, '$10,000 to $19,999');
  assert.equal(rewards[1].purchase, '$20,000 or more');
});

test('program rules match card 07 and the fine print', () => {
  assert.match(card.body, /paid after your neighbor signs, the system is installed, and they pay in full/);
  assert.match(rules.trigger, /signs, the system is installed, and they pay in full/);
  assert.match(card.body, /no set payout timeline/i);
  assert.match(rules.timing, /no set payout timeline/i);
  assert.match(card.body, /never tied to reviews/i);
  assert.match(rules.reviews, /never tied to a review/i);
  assert.match(rules.floor, /under \$10,000 do not qualify/i);
});

test('page is private-safe copy: no em dash, noindex, no preview banner', () => {
  assert.equal(source.includes('\u2014'), false);
  assert.match(fs.readFileSync('src/layouts/ReferralFrame.astro', 'utf8'), /const robots = 'noindex, nofollow'/);
  assert.equal(/Private dev server|mgi-connection-cash-review/.test(source), false);
});

test('specials card 07 links to the form page', () => {
  const html = fs.readFileSync('src/components/HolidaySpecials.astro', 'utf8');
  assert.match(html, /offer\.id === 'referral'[^\n]*href="\/connection-cash\/"/);
});

test('worker proxies only /api/referral/* with the public origin', () => {
  const worker = fs.readFileSync('public/_worker.js', 'utf8');
  assert.match(worker, /const REFERRAL_ORIGIN = "https:\/\/mgiheatingandair\.com"/);
  assert.match(worker, /startsWith\("\/api\/referral\/"\)/);
  assert.match(worker, /\["\/session", "\/config", "\/submit"\]/);
  const cfg = fs.readFileSync('referral-backend/wrangler.jsonc', 'utf8');
  assert.match(cfg, /"DELIVERY_MODE": "test"/);
  assert.match(cfg, /"FRONTEND_HOSTNAME": "mgiheatingandair\.com"/);
});

test('page uses neighbor wording to match card 07', () => {
  const page = fs.readFileSync('src/pages/connection-cash/index.astro', 'utf8');
  const frame = fs.readFileSync('src/layouts/ReferralFrame.astro', 'utf8');
  assert.match(page, /Refer a neighbor to MGI/);
  assert.match(frame, /Refer a neighbor to MGI/);
  assert.match(page, /Connect MGI with a neighbor/);
  assert.equal(/friend or family/i.test(page + frame), false);
  assert.match(card.headline, /neighbor/);
});

test('call tracking is excluded on the form page, like the scheduler', () => {
  const worker = fs.readFileSync('public/_worker.js', 'utf8');
  assert.match(worker, /schedule-service\|connection-cash/);
  const routes = fs.readFileSync('public/_routes.json', 'utf8');
  assert.match(routes, /"\/connection-cash\/\*"/);
});

test('privacy policy draft exists and the live policy source is unchanged', () => {
  const draft = fs.readFileSync('src/data/connection-cash-privacy-draft.md', 'utf8');
  assert.match(draft, /contact you and the referred person about the referral/);
  const policy = JSON.parse(fs.readFileSync('src/data/editorial.json', 'utf8'))['ST-014'];
  const body = policy.sections.map(section => section.body).join('\n');
  assert.equal(/Connection Cash/i.test(body), false);
});
