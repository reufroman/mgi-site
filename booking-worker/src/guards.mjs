// Request guards for the booking Worker, kept apart so they can be unit tested without the Workers runtime.

/** Debug endpoints: test tenant only AND explicitly switched on for that deploy. */
export const debugOn = (env) => env.ST_ENV === 'integration' && env.DEBUG_ENDPOINTS === '1';

/** The Meta event page must be this site's own page; anything else is dropped. */
export function sameOriginPage(referer, requestUrl) {
  if (!referer) return undefined;
  try {
    const u = new URL(referer);
    return u.origin === new URL(requestUrl).origin ? `${u.origin}${u.pathname}` : undefined;
  } catch { return undefined; }
}

/** Review copy of the uploads: hashes cut to 8 characters, IP and browser removed. */
export function redactForReview(out) {
  const walk = (v, key) => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    if (key === 'client_ip_address' || key === 'client_user_agent') return '<redacted>';
    if (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)) return `${v.slice(0, 8)}...`;
    return v;
  };
  return walk(out, null);
}

