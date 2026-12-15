// Conversion send-back: tells Google Ads and Meta which ad clicks became bookings, so their bidding
// learns from real booked jobs. Mode is set in config.conversions.mode:
//   'off'     nothing is built
//   'dry-run' payloads are built and kept for review (demo), nothing is sent
//   'live'    reserved; sending needs MGI's ad-account credentials and an updated privacy notice
// Only runs for visitors who have not opted out (see attribution.mjs) and never for internal or test traffic.
// Dec 15 2026 review: Meta phone hash has no '+'; Gmail addresses normalized for Google; no consent
// value is asserted (US opt-out model, nothing was explicitly granted); value omitted when not configured;
// Google adds name and ZIP match data. Note for 'live': Google now steers new offline-conversion
// integrations to the Data Manager API (uploadClickConversions is limited to existing importers from
// June 2026); ServiceTitan Marketing Pro may already upload Google conversions (avoid double counting).
// Customer details are SHA-256 hashed per each platform's normalization rules before they leave.

const enc = new TextEncoder();
export async function sha256(s) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const norm = {
  email: (e) => (e ? e.trim().toLowerCase() : null),
  // Google: for gmail.com and googlemail.com, drop dots and any +suffix before the @.
  emailGoogle: (e) => {
    if (!e) return null;
    const [user, domain] = e.trim().toLowerCase().split('@');
    if (!domain) return null;
    return /^(gmail|googlemail)\.com$/.test(domain) ? `${user.split('+')[0].replace(/\./g, '')}@${domain}` : `${user}@${domain}`;
  },
  // Meta: digits only with country code, no '+'.
  phoneMeta: (p) => (p ? `1${String(p).replace(/\D/g, '').slice(-10)}` : null),
  phoneE164: (p) => (p ? `+1${String(p).replace(/\D/g, '').slice(-10)}` : null),
  name: (n) => (n ? n.trim().toLowerCase().replace(/[^\p{L}]/gu, '') : null),
  city: (c) => (c ? c.trim().toLowerCase().replace(/[^a-z]/g, '') : null),
};

/** Google Ads datetime: "yyyy-mm-dd hh:mm:ss+hh:mm" in Mountain time. */
function googleTime(date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
  }).formatToParts(date).map((x) => [x.type, x.value]));
  const off = (p.timeZoneName ?? 'GMT-07:00').replace('GMT', '') || '+00:00';
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}${off}`;
}

/**
 * @param {{token:string, state:'booked'|'requested', payload:any, createdAt:number}} rec ledger record
 * @param {any} attr click data (attribution.mjs)
 * @param {{conversions?:any}} cfg
 * @param {{ip?:string, userAgent?:string, pageUrl?:string}} ctx request context, Meta only
 */
export async function buildConversions(rec, attr, cfg, ctx = {}) {
  const c = cfg.conversions ?? {};
  if (!c.mode || c.mode === 'off') return { state: 'off', uploads: [] };
  if (!attr || !attr.consent || attr.internal) return { state: attr?.internal ? 'internal' : 'no_consent', uploads: [] };
  const v = rec.payload;
  const booked = rec.state === 'booked';
  const value = c.values?.[v.need];
  const hasValue = typeof value === 'number' && value > 0;
  const when = new Date(rec.createdAt ?? Date.now());
  const [em, emG, ph, phM, fn, ln, ct] = await Promise.all([
    v.email ? sha256(norm.email(v.email)) : null,
    v.email ? sha256(norm.emailGoogle(v.email)) : null,
    sha256(norm.phoneE164(v.phone)),
    sha256(norm.phoneMeta(v.phone)),
    sha256(norm.name(v.firstName)),
    sha256(norm.name(v.lastName)),
    sha256(norm.city(v.address.city)),
  ]);
  const uploads = [];

  if (attr.gclid || attr.gbraid || attr.wbraid) {
    const action = booked ? c.google?.bookedAction : c.google?.requestAction;
    uploads.push({
      platform: 'google-ads',
      api: 'customers/{customerId}:uploadClickConversions (Google Ads API)',
      ready: Boolean(c.google?.customerId && action),
      payload: {
        conversions: [{
          ...(attr.gclid ? { gclid: attr.gclid } : attr.gbraid ? { gbraid: attr.gbraid } : { wbraid: attr.wbraid }),
          conversionAction: action ?? 'customers/{customerId}/conversionActions/{id} (MGI to create)',
          conversionDateTime: googleTime(when),
          ...(hasValue ? { conversionValue: value, currencyCode: 'USD' } : {}),
          orderId: rec.token,
          userIdentifiers: [
            { hashedPhoneNumber: ph }, ...(emG ? [{ hashedEmail: emG }] : []),
            { addressInfo: { hashedFirstName: fn, hashedLastName: ln, postalCode: v.address.zip, countryCode: 'US' } },
          ],
          // No consent field: nothing was explicitly granted (opt-out model). Set it only from a recorded choice.
        }],
        partialFailure: true,
      },
    });
  }

  if (attr.fbclid || attr.fbc || attr.fbp) {
    uploads.push({
      platform: 'meta',
      api: 'POST /{pixelId}/events (Meta Conversions API)',
      ready: Boolean(c.meta?.pixelId),
      payload: {
        data: [{
          event_name: booked ? 'Schedule' : 'Lead',
          event_time: Math.floor(when.getTime() / 1000),
          event_id: rec.token, // same id as a browser pixel event, so Meta counts it once
          action_source: 'website',
          event_source_url: ctx.pageUrl ?? `https://mgiheatingandair.com${attr.landingPath ?? '/'}`,
          user_data: {
            ph: [phM], ...(em ? { em: [em] } : {}), fn: [fn], ln: [ln], ct: [ct],
            st: [await sha256('co')], zp: [await sha256(v.address.zip)], country: [await sha256('us')],
            ...(attr.fbc ? { fbc: attr.fbc } : {}), ...(attr.fbp ? { fbp: attr.fbp } : {}),
            ...(ctx.ip ? { client_ip_address: ctx.ip } : {}), ...(ctx.userAgent ? { client_user_agent: ctx.userAgent } : {}),
          },
          custom_data: { ...(hasValue ? { value, currency: 'USD' } : {}), content_name: v.need, content_category: booked ? 'booked_job' : 'booking_request' },
        }],
      },
    });
  }

  if (attr.msclkid) {
    uploads.push({
      platform: 'microsoft-ads',
      api: 'ApplyOfflineConversions (Microsoft Advertising API)',
      ready: Boolean(c.microsoft?.conversionName),
      payload: {
        OfflineConversions: [{
          MicrosoftClickId: attr.msclkid,
          ConversionName: c.microsoft?.conversionName ?? '(MGI to create)',
          ConversionTime: when.toISOString(),
          ...(hasValue ? { ConversionValue: value, ConversionCurrencyCode: 'USD' } : {}),
          HashedEmailAddress: em ?? undefined,
          HashedPhoneNumber: ph,
        }],
      },
    });
  }

  return { state: uploads.length ? (c.mode === 'dry-run' ? 'dry_run' : 'built') : 'no_click', uploads };
}
