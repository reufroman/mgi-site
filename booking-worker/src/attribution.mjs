// Ad click data for a booking: read at submit time, sent to ServiceTitan Marketing Ads and (when enabled)
// to the ad platforms, but only for visitors who have not opted out.
//
// Source of truth is the first-party `mgi_click` cookie, written by the site's early-start script only
// when the visitor has not refused optional tracking. Refusal clears it and sets `mgi_optout=1`.
// "notOptedOut" below means exactly that: no Global Privacy Control signal, no opt-out cookie, and a
// click cookie written while tracking was allowed. It is NOT an opt-in consent record (Dec 15 privacy review).
//
// Reviewed Dec 15 2026 (paid ads, privacy, security, ServiceTitan office panels). Changes from review:
// strict value formats, per-platform click times (last click wins), anchored search-engine hosts,
// fbclid alone is no longer "Meta Ads", opt-out cookie honored, no ad identifiers in the tech-visible summary.

const CLICK_KEYS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'];
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id'];
const CLICK_ID = /^[A-Za-z0-9_-]{1,150}$/;
const UTM_TOKEN = /^[A-Za-z0-9._+%-]{1,60}$/; // source and medium: single tokens, no spaces
const UTM_TEXT = /^[A-Za-z0-9._+%\- ]{1,100}$/; // campaign, term, content, id: words allowed
const CLICK_MAX_AGE_MS = 90 * 86_400_000;

function cookie(header, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(header ?? '');
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

function cleanPath(v) {
  if (typeof v !== 'string' || v.length > 300) return null;
  try {
    const u = new URL(v, 'https://mgiheatingandair.com');
    return u.pathname.replace(/[^A-Za-z0-9/._~%-]/g, '').slice(0, 200) || null;
  } catch { return null; }
}

function cleanReferrerHost(v) {
  if (typeof v !== 'string' || !v) return null;
  try { return new URL(v).hostname.slice(0, 100) || null; } catch { return null; }
}

/** A click time is usable only if it is an integer within the last 90 days and not in the future. */
function clickTime(v, now) {
  const n = Number(v);
  return Number.isInteger(n) && n <= now + 60_000 && now - n <= CLICK_MAX_AGE_MS ? n : null;
}

/**
 * @param {Request} request
 * @param {{internalIps?:string[]}} cfg
 * @param {number} [now]
 * @returns {null | {consent:boolean, internal:boolean, landingPath:string|null, referrerHost:string|null,
 *   lastClick?:string, fbp?:string, fbc?:string, [k:string]:any}}
 *   `consent` is kept as the field name for compatibility; it means "not opted out" (see header).
 */
export function readClickData(request, cfg = {}, now = Date.now()) {
  const headers = request.headers;
  const cookies = headers.get('cookie');
  const optedOut = headers.get('sec-gpc') === '1' || cookie(cookies, 'mgi_optout') === '1';
  const ip = headers.get('cf-connecting-ip') ?? '';
  const internal = (cfg.internalIps ?? []).includes(ip);
  if (internal) return { consent: false, internal: true, landingPath: null, referrerHost: null };
  if (optedOut) return null;

  let parsed = null;
  const raw = cookie(cookies, 'mgi_click');
  if (raw && raw.length <= 4096) {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) parsed = null;

  const out = { consent: true, internal: false, landingPath: cleanPath(parsed?.lp), referrerHost: cleanReferrerHost(parsed?.ref) };
  const t = clickTime(parsed?.t, now);
  let best = null;
  for (const k of CLICK_KEYS) {
    const v = parsed?.[k];
    if (typeof v !== 'string' || !CLICK_ID.test(v)) continue;
    // Per-platform time (merged cookie) or the cookie's own time. Expired clicks are dropped.
    const kt = parsed[`${k}_t`] !== undefined ? clickTime(parsed[`${k}_t`], now) : (parsed.t !== undefined ? t : now);
    if (kt === null) continue;
    out[k] = v;
    if (!best || kt > best.t) best = { k, t: kt };
  }
  for (const k of UTM_KEYS) {
    const v = parsed?.[k];
    if (typeof v === 'string' && (k === 'utm_source' || k === 'utm_medium' ? UTM_TOKEN : UTM_TEXT).test(v)) out[k] = v;
  }

  // Fallbacks when our cookie is missing or short-lived (Safari caps script cookies): Google's own
  // _gcl_aw ("GCL.<time>.<gclid>") and Meta's _fbp/_fbc, read under the same opt-out rules.
  if (!out.gclid) {
    const m = /^GCL\.(\d+)\.([A-Za-z0-9_-]{1,150})$/.exec(cookie(cookies, '_gcl_aw') ?? '');
    if (m) {
      const gt = clickTime(Number(m[1]) * 1000, now);
      if (gt !== null) { out.gclid = m[2]; if (!best || gt > best.t) best = { k: 'gclid', t: gt }; }
    }
  }
  const fbp = cookie(cookies, '_fbp');
  const fbc = cookie(cookies, '_fbc');
  if (fbp && /^fb\.\d\.\d{10,13}\.\d{1,20}$/.test(fbp)) out.fbp = fbp;
  if (fbc && /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_-]{1,200}$/.test(fbc)) out.fbc = fbc;
  // Meta's documented fbc format when the pixel has not written one: fb.1.<click time ms>.<fbclid>.
  if (!out.fbc && out.fbclid) {
    const ft = parsed?.fbclid_t !== undefined ? clickTime(parsed.fbclid_t, now) : t;
    if (ft !== null) out.fbc = `fb.1.${ft}.${out.fbclid}`;
  }
  if (best) out.lastClick = best.k;

  const anything = CLICK_KEYS.some((k) => out[k]) || UTM_KEYS.some((k) => out[k]) || out.fbp || out.fbc || out.referrerHost || out.landingPath;
  return anything ? out : null;
}

const PAID_MEDIUM = /^(cpc|ppc|paid|paidsearch|paid_search|paid-search|paid-social|paid_social|paidsocial|display|cpm|cpv)$/i;
const META_SOURCE = /^(facebook|fb|instagram|ig|meta)$/i;
const GOOGLE_SOURCE = /^(google|adwords|googleads)$/i;
const BING_SOURCE = /^(bing|microsoft|msn)$/i;
const GBP_SOURCE = /^(gbp|gmb|google_business|googlebusiness|google-business-profile)$/i;
const SEARCH_HOST = /^(www\.)?(google|bing|yahoo|duckduckgo|search\.yahoo|search\.brave)\.[a-z]{2,3}(\.[a-z]{2})?$/i;
const SOCIAL_HOST = /^(l\.|lm\.|m\.|www\.)?(facebook|instagram)\.com$/i;

/**
 * Source key for campaign mapping and reporting. One of: internal, google-ads, meta-ads, microsoft-ads,
 * other-paid, gbp, organic-search, organic-social, referral, direct.
 */
export function sourceKey(attr) {
  if (!attr) return 'direct';
  if (attr.internal) return 'internal';
  const src = attr.utm_source ?? '';
  const paid = PAID_MEDIUM.test(attr.utm_medium ?? '');
  const clicks = { gclid: 'google-ads', gbraid: 'google-ads', wbraid: 'google-ads', msclkid: 'microsoft-ads' };
  // Last ad click wins when several platforms are present. fbclid is paid only with a paid medium:
  // Facebook and Instagram add fbclid to organic outbound links too.
  if (attr.lastClick && clicks[attr.lastClick]) return clicks[attr.lastClick];
  if (attr.lastClick === 'fbclid' && paid) return 'meta-ads';
  if (attr.gclid || attr.gbraid || attr.wbraid) return 'google-ads';
  if (attr.msclkid) return 'microsoft-ads';
  if (META_SOURCE.test(src) || attr.fbclid) return paid ? 'meta-ads' : 'organic-social';
  if (GBP_SOURCE.test(src)) return 'gbp';
  if (paid && GOOGLE_SOURCE.test(src)) return 'google-ads';
  if (paid && BING_SOURCE.test(src)) return 'microsoft-ads';
  if (paid) return 'other-paid';
  if (src) return 'referral';
  if (attr.referrerHost && SEARCH_HOST.test(attr.referrerHost)) return 'organic-search';
  if (attr.referrerHost && SOCIAL_HOST.test(attr.referrerHost)) return 'organic-social';
  if (attr.referrerHost) return 'referral';
  return 'direct';
}

const LABEL = {
  internal: 'Internal or test traffic', 'google-ads': 'Google Ads', 'meta-ads': 'Meta Ads', 'microsoft-ads': 'Microsoft Ads',
  gbp: 'Google Business Profile', 'organic-search': 'Organic search', 'organic-social': 'Facebook or Instagram (organic)', direct: 'Direct or unknown',
};

/** Plain-English source for the office. */
export function sourceLabel(attr) {
  const k = sourceKey(attr);
  if (k === 'other-paid') return `Paid: ${attr.utm_source}`;
  if (k === 'referral') return attr.utm_source ? `${attr.utm_source}${attr.utm_medium ? ` / ${attr.utm_medium}` : ''}` : `Referral: ${attr.referrerHost}`;
  return LABEL[k];
}

/**
 * The one line the office and techs see. Click ids, Meta browser ids and landing pages are NOT written
 * to the summary (techs read it on their phones); they travel in the Marketing Ads attribution call
 * and the 24-hour booking ledger only.
 */
export function sourceSummary(attr) {
  const campaign = attr && !attr.internal && attr.utm_campaign ? ` (ad campaign: ${attr.utm_campaign.slice(0, 60)})` : '';
  return `\nSource: ${sourceLabel(attr)}${campaign}`;
}

/**
 * ServiceTitan campaign for this booking. cfg.campaignBySource maps a sourceKey() to a campaign id; use
 * the SAME campaign as the DNI number that source's visitors see, so calls and web bookings from one ad
 * land together. Falls back to `default`, then cfg.campaignId.
 */
export function campaignFor(cfg, attr) {
  const map = cfg.campaignBySource ?? {};
  return map[sourceKey(attr)] || map.default || cfg.campaignId;
}

/** True if there is anything ServiceTitan Marketing Ads can credit. */
export function hasIdentifier(attr) {
  return Boolean(attr && (attr.gclid || attr.gbraid || attr.wbraid || attr.fbclid || attr.msclkid || attr.utm_source));
}
