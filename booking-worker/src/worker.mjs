// Cloudflare Worker entry: /api/booking/availability, /api/booking/book, /api/booking/status.
// The booking ledger is one Durable Object for MGI's tenant, so submissions are serialized.
import { DurableObject } from 'cloudflare:workers';
import { ServiceTitanClient } from './st-client.mjs';
import { resolveConfig, effectivePath, rulesFor, NEEDS } from './config.mjs';
import { selectWindows, localParts } from './availability.mjs';
import { Ledger } from './ledger.mjs';
import { BookingService } from './booking.mjs';
import { syntheticCapacity } from './demo-capacity.mjs';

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

async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return env.ST_ENV === 'integration'; // integration runs without a widget
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', String(token ?? ''));
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  return data.success === true;
}

/** Edge-captured attribution, keyed by the HttpOnly mgi_sid cookie (PRD v3.1 Section 7.2). */
async function readAttribution(request, env) {
  const sid = /(?:^|;\s*)mgi_sid=([A-Za-z0-9_-]{16,64})/.exec(request.headers.get('cookie') ?? '')?.[1];
  if (!sid || !env.ATTR) return null;
  return env.ATTR.get(`attr:${sid}`, 'json');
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
      const body = await request.json().catch(() => null);
      if (!body) return json({ error: 'bad_request' }, 400);
      if (!(await verifyTurnstile(env, body.turnstile, request.headers.get('cf-connecting-ip')))) return json({ error: 'challenge_failed' }, 403);
      const attr = await readAttribution(request, env);
      const stub = env.LEDGER.get(env.LEDGER.idFromName('mgi'));
      return stub.fetch('https://ledger/book', { method: 'POST', body: JSON.stringify({ submission: body, attr }) });
    }
    // Test-tenant only: confirms the deployed keys can get a ServiceTitan token. Reports status codes only.
    if (url.pathname === '/api/booking/health' && request.method === 'GET' && env.ST_ENV === 'integration') {
      const has = { appKey: Boolean(env.ST_APP_KEY), clientId: Boolean(env.ST_CLIENT_ID), clientSecret: Boolean(env.ST_CLIENT_SECRET) };
      try {
        await stClient(env).token(true);
        return json({ secrets: has, token: 'ok' });
      } catch (e) {
        return json({ secrets: has, token: 'failed', status: e?.status ?? null });
      }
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
      const { submission, attr } = await request.json();
      const result = await svc.book(submission);
      if (result.attribute) this.ctx.waitUntil(svc.attribute(submission.token, attr));
      if (result.alert) console.warn(JSON.stringify({ event: 'booking_attention', state: result.body.state }));
      if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 15 * 60_000);
      return json(result.body, result.status);
    }
    if (url.pathname === '/status') {
      const rec = await this.ledger.get(url.searchParams.get('token') ?? '');
      if (!rec) return json({ error: 'not_found' }, 404);
      return json({ state: rec.state, window: ['booked', 'requested'].includes(rec.state) ? rec.payload?.window ?? null : null });
    }
    return json({ error: 'not_found' }, 404);
  }

  /** Every 15 minutes while work is open: reconcile unknowns, apply retention, flag stuck records. */
  async alarm() {
    const svc = await this.service();
    for (const rec of await this.ledger.needsAttention(0)) {
      if (rec.state === 'unknown') await svc.reconcile(rec.token);
    }
    await this.ledger.purge();
    const stuck = await this.ledger.needsAttention();
    if (stuck.length) console.warn(JSON.stringify({ event: 'booking_attention', count: stuck.length })); // alert channel: build-plan step 7
    await this.ctx.storage.setAlarm(Date.now() + 15 * 60_000);
  }
}
