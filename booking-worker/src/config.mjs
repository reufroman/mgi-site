// Office-controlled configuration (PRD v3.1 Section 6.4). Stored in KV in production so Reu or the
// office can change it without a deploy. The ids below are placeholders until the build-plan step 5
// readback maps MGI's real business units, job types and campaigns. Integration ids are demo data.

/** @typedef {'live'|'request'|'phone'} Mode */
/** @typedef {'job'|'booking'} Path */

export const NEEDS = ['no-heat', 'no-cooling', 'tune-up', 'estimate', 'other'];

export const DEFAULT_CONFIG = Object.freeze({
  /** Global switch. live: book per need path; request: every need becomes a booking request; phone: form shows phone only. */
  mode: /** @type {Mode} */ ('request'),
  /** Decision D1 (Dec 14): both paths built, choice made before the live test. Per-need path when mode is live. */
  needs: {
    'no-heat': { path: 'job', jobTypeId: null, businessUnitId: null, priority: 'High', rules: {} },
    'no-cooling': { path: 'job', jobTypeId: null, businessUnitId: null, priority: 'High', rules: {} },
    // Tune-ups stay out of prime morning windows to protect repair capacity (D3).
    'tune-up': { path: 'job', jobTypeId: null, businessUnitId: null, priority: 'Normal', rules: { allowedStartHours: [12, 13, 14, 15] } },
    'estimate': { path: 'booking', jobTypeId: null, businessUnitId: null, priority: 'Normal', rules: {} },
    'other': { path: 'booking', jobTypeId: null, businessUnitId: null, priority: 'Normal', rules: {} },
  },
  rules: {
    horizonDays: 7,
    initialDays: 3,
    maxPerDay: 4,
    minLeadMinutes: 120,
    sameDayCutoffHour: 12,
    blackoutDates: [],
    excludeOverIdeal: true,
    allowedStartHours: null,
  },
  /** Office-approved service-area ZIPs. Empty means unknown: every ZIP goes to a booking request. */
  serviceZips: [],
  campaignId: null,
  /** ServiceTitan campaign per source (attribution.sourceKey): google-ads, meta-ads, microsoft-ads, other-paid, gbp,
   * organic-search, organic-social, referral, direct, internal, default. Use the same campaign as that source's DNI number. */
  campaignBySource: {},
  /** Office and Local Nerds IPs: bookings are labeled test traffic and never sent for ad credit. */
  internalIps: [],
  /** 'deferred' until a Marketing Pro specialist confirms job attribution; 'scheduled-job' sends job-attributions. */
  jobAttribution: 'deferred',
  /** Conversion send-back to Google Ads, Meta, Microsoft: off | dry-run. Values per need are MGI's call. */
  conversions: { mode: 'off', values: {}, google: null, meta: null, microsoft: null },
  bookingProviderId: null,
  webBookedTagTypeId: null,
  phone: '(970) 287-1673',
});

/** Merge stored overrides onto defaults and reject anything that would make the form lie. */
export function resolveConfig(stored) {
  const base = structuredClone(DEFAULT_CONFIG);
  if (!stored) return base;
  const cfg = { ...base, ...stored, rules: { ...base.rules, ...(stored.rules ?? {}) }, needs: { ...base.needs } };
  for (const need of NEEDS) cfg.needs[need] = { ...base.needs[need], ...(stored.needs?.[need] ?? {}) };
  if (!['live', 'request', 'phone'].includes(cfg.mode)) cfg.mode = 'phone';
  return cfg;
}

/** Effective path for a need, after the global mode and missing mappings are applied. */
export function effectivePath(cfg, need, zip) {
  if (cfg.mode === 'phone') return 'phone';
  const n = cfg.needs[need];
  if (!n) return 'phone';
  if (cfg.mode === 'request') return 'booking';
  if (n.path === 'job' && n.jobTypeId && n.businessUnitId && cfg.serviceZips.includes(zip)) return 'job';
  return 'booking';
}

export function rulesFor(cfg, need) {
  return { ...cfg.rules, ...(cfg.needs[need]?.rules ?? {}) };
}
