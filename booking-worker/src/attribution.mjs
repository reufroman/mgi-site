// Ad click data for a booking: read at submit time, logged on the ServiceTitan record, sent to
// ServiceTitan Marketing Ads when the visitor has not opted out.
//
// Source of truth is the live site's first-party `mgi_click` cookie, written by the early-start script in
// public/_worker.js only when the visitor has not refused optional tracking (localStorage opt-out or GPC);
// refusal clears it. So: cookie present and no Sec-GPC header = consent. Meta's own first-party cookies
// (_fbp, _fbc) are read only under the same consent. Nothing here calls Meta, Google or Microsoft.

const CLICK_KEYS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'];
const UTM_RE = /^utm_(source|medium|campaign|term|content|id)$/;
const SAFE_VALUE = /^[\w.\-~%+:/ ]{1,200}$/;

function cookie(header, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`).exec(header ?? '');
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return null; }
}

function cleanPath(v) {
  if (typeof v !== 'string' || v.length > 300) return null;
  try {
    const u = new URL(v, 'https://mgiheatingandair.com');
    return u.pathname.slice(0, 200);
  } catch { return null; }
}

function cleanReferrerHost(v) {
  if (typeof v !== 'string' || !v) return null;
  try { return new URL(v).hostname.slice(0, 100); } catch { return null; }
}

/**
 * @param {Request} request
 * @param {{internalIps?:string[]}} cfg
 * @returns {null | {consent:boolean, internal:boolean, landingPath:string|null, referrerHost:string|null,
 *   fbp?:string, fbc?:string, [k:string]:any}}
 */
export function readClickData(request, cfg = {}) {
  const headers = request.headers;
  const gpc = headers.get('sec-gpc') === '1';
  const ip = headers.get('cf-connecting-ip') ?? '';
  const internal = (cfg.internalIps ?? []).includes(ip);
  const raw = cookie(headers.get('cookie'), 'mgi_click');
  let parsed = null;
  if (raw) {
    try { parsed = JSON.parse(raw); } catch { parsed = null; }
  }
  if (!parsed || typeof parsed !== 'object' || gpc) {
    return internal ? { consent: false, internal, landingPath: null, referrerHost: null } : null;
  }
  const out = { consent: true, internal, landingPath: cleanPath(parsed.lp), referrerHost: cleanReferrerHost(parsed.ref) };
  for (const [k, v] of Object.entries(parsed)) {
    if ((CLICK_KEYS.includes(k) || UTM_RE.test(k)) && typeof v === 'string' && SAFE_VALUE.test(v)) out[k] = v;
  }
  const fbp = cookie(headers.get('cookie'), '_fbp');
  const fbc = cookie(headers.get('cookie'), '_fbc');
  if (fbp && /^fb\.\d\.\d+\.\d+$/.test(fbp)) out.fbp = fbp;
  if (fbc && /^fb\.\d\.\d+\.[\w-]{1,200}$/.test(fbc)) out.fbc = fbc;
  // Meta's documented fbc format, when the pixel has not written one yet.
  if (!out.fbc && out.fbclid) out.fbc = `fb.1.${Number(parsed.t) || Date.now()}.${out.fbclid}`;
  return out;
}

const PAID_MEDIUM = /^(cpc|ppc|paid|paidsearch|paid_search|paid-social|paid_social|paidsocial|display|cpm)$/i;
const META_SOURCE = /^(facebook|fb|instagram|ig|meta)$/i;
const SEARCH_HOST = /(^|\.)(google|bing|yahoo|duckduckgo)\./i;

/** Plain-English source for the office. */
export function sourceLabel(attr) {
  if (!attr) return 'Direct or unknown';
  if (attr.internal) return 'Internal or test traffic';
  if (attr.gclid || attr.gbraid || attr.wbraid) return 'Google Ads';
  if (attr.fbclid || META_SOURCE.test(attr.utm_source ?? '')) return PAID_MEDIUM.test(attr.utm_medium ?? '') || attr.fbclid ? 'Meta Ads' : 'Facebook or Instagram (organic)';
  if (attr.msclkid) return 'Microsoft Ads';
  if (attr.utm_source && PAID_MEDIUM.test(attr.utm_medium ?? '')) return `Paid: ${attr.utm_source}`;
  if (attr.utm_source) return `${attr.utm_source}${attr.utm_medium ? ` / ${attr.utm_medium}` : ''}`;
  if (attr.referrerHost && SEARCH_HOST.test(attr.referrerHost)) return 'Organic search';
  if (attr.referrerHost) return `Referral: ${attr.referrerHost}`;
  return 'Direct or unknown';
}

/** Lines appended to the job or booking summary. Click ids appear only with consent. */
export function sourceSummary(attr) {
  const lines = ['', '--- Marketing source ---', `Source: ${sourceLabel(attr)}`];
  if (!attr || attr.internal) return lines.join('\n');
  const utm = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].filter((k) => attr[k]).map((k) => `${k.slice(4)}=${attr[k]}`);
  if (utm.length) lines.push(`Campaign tags: ${utm.join(', ')}`);
  if (attr.landingPath) lines.push(`Landing page: ${attr.landingPath}`);
  if (attr.referrerHost) lines.push(`Came from: ${attr.referrerHost}`);
  const ids = ['gclid', 'gbraid', 'wbraid', 'msclkid', 'fbclid'].filter((k) => attr[k]).map((k) => `${k} ${attr[k]}`);
  if (ids.length) lines.push(`Click IDs: ${ids.join(', ')}`);
  if (attr.fbp || attr.fbc) lines.push(`Meta browser IDs: ${[attr.fbp && `fbp ${attr.fbp}`, attr.fbc && `fbc ${attr.fbc}`].filter(Boolean).join(', ')}`);
  return lines.join('\n');
}

/**
 * ServiceTitan campaign for this booking. cfg.campaignBySource maps a source key to a campaign id:
 * google-ads, meta-ads, microsoft-ads, organic-search, default. Falls back to cfg.campaignId.
 */
export function campaignFor(cfg, attr) {
  const map = cfg.campaignBySource ?? {};
  const label = sourceLabel(attr);
  const key = label === 'Google Ads' ? 'google-ads' : label === 'Meta Ads' ? 'meta-ads' : label === 'Microsoft Ads' ? 'microsoft-ads'
    : label === 'Organic search' ? 'organic-search' : null;
  return (key && map[key]) || map.default || cfg.campaignId;
}

/** True if there is anything ServiceTitan Marketing Ads can credit. */
export function hasIdentifier(attr) {
  return Boolean(attr && (attr.gclid || attr.gbraid || attr.wbraid || attr.fbclid || attr.msclkid || attr.utm_source));
}
