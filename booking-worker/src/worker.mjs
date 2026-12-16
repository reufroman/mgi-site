// Cloudflare Worker entry: /api/booking/availability, /api/booking/book, /api/booking/status.
// The booking ledger is one Durable Object for MGI's tenant, so submissions are serialized.
import { DurableObject } from 'cloudflare:workers';
import { ServiceTitanClient } from './st-client.mjs';
import { resolveConfig, effectivePath, rulesFor, NEEDS } from './config.mjs';
import { selectWindows, localParts } from './availability.mjs';
import { Ledger } from './ledger.mjs';
import { BookingService } from './booking.mjs';
import { syntheticCapacity } from './demo-capacity.mjs';
import { readClickData } from './attribution.mjs';
import { buildConversions } from './conversions.mjs';
import { debugOn, sameOriginPage, redactForReview } from './guards.mjs';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

/** Demo stand-in capacity is allowed only against the integration tenant, never production. */
export const demoCapacityOn = (env) => env.DEMO_CAPACITY === 'synthetic' && env.ST_ENV === 'integration';

function stClient(env) {
  const client = new ServiceTitanClient({
    env: env.ST_ENV, tenantId: env.ST_TENANT_ID, clientId: env.ST_CLIENT_ID, clientSecret: env.ST_CLIENT_SECRET, appKey: env.ST_APP_KEY,
    externalDataGuid: env.ST_EXTERNAL_DATA_GUID,
  });
  if (demoCapacityOn(env)) client.getCapacity = async (q) => syntheticCapacity(q);
  return client;
}

/** Config precedence: office-edited KV, then the deploy's BOOKING_CONFIG var, then safe defaults. */
export async function loadConfig(env) {
  const stored = env.CONFIG ? await env.CONFIG.get('booking-config', 'json') : null;
  if (stored) return resolveConfig(stored);
  const fromVar = typeof env.BOOKING_CONFIG === 'string' ? JSON.parse(env.BOOKING_CONFIG) : env.BOOKING_CONFIG;
  return resolveConfig(fromVar ?? null);
}

const NOINDEX = { 'x-robots-tag': 'noindex, nofollow' };

function sameOrigin(request) {
  const origin = request.headers.get('origin');
  return !origin || origin === new URL(request.url).origin;
}

let healthCache = null; // { at, body }: the health check asks ServiceTitan at most once a minute

async function verifyTurnstile(env, token, ip) {
  // Skipping the bot check needs an explicit opt-in on a test-tenant deploy; production always checks.
  if (!env.TURNSTILE_SECRET) return env.ST_ENV === 'integration' && env.ALLOW_NO_TURNSTILE === '1';
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', String(token ?? ''));
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  return data.success === true;
}

async function availability(request, env, ctx) {
  const url = new URL(request.url);
  const need = url.searchParams.get('need') ?? '';
  const zip = url.searchParams.get('zip') ?? '';
  if (!NEEDS.includes(need) || !/^\d{5}$/.test(zip)) return json({ error: 'bad_request' }, 400);
  const cfg = await loadConfig(env);
  const path = effectivePath(cfg, need, zip);
  if (path === 'phone') return json({ path, windows: [], phone: cfg.phone });
  const n = cfg.needs[need];
  if (!n.jobTypeId || !n.businessUnitId) return json({ path: 'booking', windows: [], phone: cfg.phone });

  // Capacity is cached at most 5 minutes (ServiceTitan API terms: no API content kept beyond 24 hours).
  const cacheKey = new Request(`https://booking-cache.invalid/capacity/${n.businessUnitId}/${n.jobTypeId}`);
  const cache = caches.default;
  let capacity = await cache.match(cacheKey).then((r) => r?.json());
  if (!capacity) {
    const now = new Date();
    const end = new Date(now.getTime() + cfg.rules.horizonDays * 86_400_000);
    try {
      capacity = await stClient(env).getCapacity({
        startsOnOrAfter: `${localParts(now).date}T00:00:00`,
        endsOnOrBefore: `${localParts(end).date}T23:59:59`,
        businessUnitIds: [n.businessUnitId],
        jobTypeId: n.jobTypeId,
      });
    } catch {
      return json({ path: 'booking', windows: [], phone: cfg.phone, degraded: true });
    }
    ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(capacity), { headers: { 'cache-control': 'max-age=300' } })));
  }
  const windows = selectWindows(capacity, rulesFor(cfg, need), new Date());
  return json({ path, windows, phone: cfg.phone });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/booking/availability' && request.method === 'GET') return availability(request, env, ctx);
    if (url.pathname === '/api/booking/book' && request.method === 'POST') {
      if (!sameOrigin(request)) return json({ error: 'forbidden' }, 403);
      if (Number(request.headers.get('content-length') ?? 0) > 8_192) return json({ error: 'too_large' }, 413);
      const text = await request.text();
      if (text.length > 8_192) return json({ error: 'too_large' }, 413);
      let body = null;
      try { body = JSON.parse(text); } catch { body = null; }
      if (!body || typeof body !== 'object') return json({ error: 'bad_request' }, 400);
      if (!(await verifyTurnstile(env, body.turnstile, request.headers.get('cf-connecting-ip')))) return json({ error: 'challenge_failed' }, 403);
      const attr = readClickData(request, await loadConfig(env));
      const stub = env.LEDGER.get(env.LEDGER.idFromName('mgi'));
      const reqCtx = { ip: request.headers.get('cf-connecting-ip') ?? undefined, userAgent: request.headers.get('user-agent')?.slice(0, 300), pageUrl: sameOriginPage(request.headers.get('referer'), request.url) };
      return stub.fetch('https://ledger/book', { method: 'POST', body: JSON.stringify({ submission: body, attr, reqCtx }) });
    }
    // Test-tenant debug only: can the deployed keys get a ServiceTitan token? Status only, cached 60 s.
    if (url.pathname === '/api/booking/health' && request.method === 'GET' && debugOn(env)) {
      if (healthCache && Date.now() - healthCache.at < 60_000) return json(healthCache.body);
      const has = { appKey: Boolean(env.ST_APP_KEY), clientId: Boolean(env.ST_CLIENT_ID), clientSecret: Boolean(env.ST_CLIENT_SECRET) };
      let body;
      try {
        await stClient(env).token();
        body = { secrets: has, token: 'ok' };
      } catch (e) {
        body = { secrets: has, token: 'failed', status: e?.status ?? null };
      }
      healthCache = { at: Date.now(), body };
      return json(body);
    }
    // Test-tenant debug only: the dry-run uploads for ONE booking, by its token (the token is the key,
    // as with /status). Hashes are shortened and IP and browser are redacted; kept 24 hours.
    if (url.pathname === '/api/booking/conversions' && request.method === 'GET' && debugOn(env)) {
      const token = url.searchParams.get('token') ?? '';
      const stub = env.LEDGER.get(env.LEDGER.idFromName('mgi'));
      return stub.fetch(`https://ledger/conversions?token=${encodeURIComponent(token)}`);
    }
    if (url.pathname === '/api/booking/status' && request.method === 'GET') {
      const token = url.searchParams.get('token') ?? '';
      const stub = env.LEDGER.get(env.LEDGER.idFromName('mgi'));
      return stub.fetch(`https://ledger/status?token=${encodeURIComponent(token)}`);
    }
    // Demo deploy only: anything that is not the API is the static demo page (never indexed).
    if (env.ASSETS && !url.pathname.startsWith('/api/')) {
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(NOINDEX)) out.headers.set(k, v);
      return out;
    }
    return json({ error: 'not_found' }, 404);
  },
};

export class BookingLedger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.ledger = new Ledger(ctx.storage);
  }

  async service() {
    return new BookingService({ client: stClient(this.env), ledger: this.ledger, config: await loadConfig(this.env) });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const svc = await this.service();
    if (url.pathname === '/book') {
      const { submission, attr, reqCtx } = await request.json();
      const result = await svc.book(submission, attr);
      if (result.attribute) {
        this.ctx.waitUntil(svc.attribute(submission.token, attr).then((r) => {
          console.log(JSON.stringify({ event: 'attribution', state: r?.attribution?.state ?? 'none' }));
        }));
        this.ctx.waitUntil(this.conversions(submission.token, attr, reqCtx));
      }
      if (result.alert) console.warn(JSON.stringify({ event: 'booking_attention', state: result.body.state }));
      if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 15 * 60_000);
      return json(result.body, result.status);
    }
    if (url.pathname === '/conversions') {
      const token = url.searchParams.get('token') ?? '';
      const saved = /^[\w-]{8,64}$/.test(token) ? await this.ctx.storage.get(`conversions:${token}`) : null;
      return saved ? json(saved) : json({ error: 'not_found' }, 404);
    }
    if (url.pathname === '/status') {
      const rec = await this.ledger.get(url.searchParams.get('token') ?? '');
      if (!rec) return json({ error: 'not_found' }, 404);
      return json({ state: rec.state, window: ['booked', 'requested'].includes(rec.state) ? rec.payload?.window ?? null : null });
    }
    return json({ error: 'not_found' }, 404);
  }

  /** Conversion send-back. Dry run keeps the last result for review; 'live' sending is not built yet. */
  async conversions(token, attr, reqCtx) {
    const cfg = await loadConfig(this.env);
    const rec = await this.ledger.get(token);
    if (!rec || !['booked', 'requested'].includes(rec.state)) return;
    const out = await buildConversions(rec, attr, cfg, reqCtx ?? {});
    console.log(JSON.stringify({ event: 'conversions', state: out.state, platforms: out.uploads.map((u) => u.platform) }));
    if (debugOn(this.env) && out.state !== 'off') {
      await this.ctx.storage.put(`conversions:${token}`, { at: Date.now(), outcome: rec.state, ...redactForReview(out) });
    }
  }

  /** Every 15 minutes while work is open: reconcile unknowns, apply retention, flag stuck records. */
  async alarm() {
    const svc = await this.service();
    for (const rec of await this.ledger.needsAttention(0)) {
      if (rec.state === 'unknown') await svc.reconcile(rec.token);
    }
    await this.ledger.purge();
    // Dry-run review copies expire after 24 hours (and the pre-review single 'last' copy is removed).
    const reviews = await this.ctx.storage.list({ prefix: 'conversions:' });
    const old = [...reviews].filter(([k, v]) => k === 'conversions:last' || !(Date.now() - (v?.at ?? 0) < 86_400_000)).map(([k]) => k);
    if (old.length) await this.ctx.storage.delete(old);
    const stuck = await this.ledger.needsAttention();
    if (stuck.length) console.warn(JSON.stringify({ event: 'booking_attention', count: stuck.length })); // alert channel: build-plan step 7
    await this.ctx.storage.setAlarm(Date.now() + 15 * 60_000);
  }
}
