// Booking orchestrator. Runs inside the BookingLedger Durable Object so every submission is serialized.
// PRD v3.1 Section 5 (flow) and 6.3 (reliability). Decision D1: both paths built, config picks.
import { StError } from './st-client.mjs';
import { effectivePath, rulesFor } from './config.mjs';
import { windowStillOpen, localParts } from './availability.mjs';
import { validateSubmission, fingerprint } from './validate.mjs';
import { LedgerConflict } from './ledger.mjs';
import { sourceSummary, campaignFor, hasIdentifier } from './attribution.mjs';

const NEED_LABEL = {
  'no-heat': 'No heat', 'no-cooling': 'No cooling', 'tune-up': 'Tune-up', estimate: 'New system estimate', other: 'Something else',
};

/** What the browser may see. Never ServiceTitan ids, never other customers' data. */
export function publicView(rec, cfg) {
  return {
    state: rec.state,
    path: rec.meta?.path ?? null,
    window: rec.state === 'booked' || rec.state === 'requested' ? rec.payload?.window ?? null : null,
    reason: rec.history.at(-1)?.reason ?? null,
    phone: cfg.phone,
  };
}

const TZ = 'America/Denver';
const fmtWhen = (d) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
const fmtHour = (d) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(d).replace(':00', '');
const fmtDay = (d) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'numeric', day: 'numeric' }).format(d);
const fmtWindow = (w) => `${fmtDay(new Date(w.start))}, ${fmtHour(new Date(w.start))}-${fmtHour(new Date(w.end))}`;

/**
 * Summary the office and tech read. First line tells the CSR what happened and what to do (Dec 15
 * office review): a window the customer booked online is a promise, so dispatch calls before moving it.
 * English for the board; language preference stated. Ad identifiers never go here.
 * @param {any} v validated submission @param {{kind?:'job'|'request', at?:Date}} [ctx]
 */
export function buildSummary(v, ctx = {}) {
  const at = ctx.at ? ` ${fmtWhen(ctx.at)}` : '';
  let head;
  if (ctx.kind === 'job') head = `WEB BOOKED${at}: customer chose ${fmtWindow(v.window)} online. Call the customer before moving this window.`;
  else if (ctx.kind === 'request') head = v.window
    ? `WEB REQUEST${at}: customer picked ${fmtWindow(v.window)}, NOT reserved. Call to confirm.`
    : `WEB REQUEST${at}: no time picked. Call the customer back.`;
  const lines = [...(head ? [head] : []), `Need: ${NEED_LABEL[v.need]}`];
  if (v.systemDown === true) lines.push('Customer says the system is completely down.');
  if (v.systemDown === false) lines.push('Customer says the system is partly working.');
  if (v.language === 'es') lines.push('Preferred language: Spanish (route follow-up to a Spanish speaker).');
  if (v.notes) lines.push(`Customer notes: ${v.notes}`);
  return lines.join('\n');
}

export class BookingService {
  /** @param {{client:any, ledger:any, config:any, now?:()=>Date}} deps */
  constructor({ client, ledger, config, now }) {
    this.client = client;
    this.ledger = ledger;
    this.cfg = config;
    this.now = now ?? (() => new Date());
  }

  /** @param {any} input browser submission @param {any} [attr] click data read at the edge (attribution.mjs) */
  async book(input, attr = null) {
    const checked = validateSubmission(input);
    if (!checked.ok) return { status: 400, body: { errors: checked.errors } };
    const v = checked.value;
    const fp = await fingerprint(v);
    // One submission at a time per token: a double tap waits, then sees the first result.
    return this.ledger.withLock(v.token, () => this.bookLocked(v, fp, attr));
  }

  async bookLocked(v, fp, attr = null) {
    let rec;
    try {
      ({ record: rec } = await this.ledger.beginUnlocked(v.token, fp, v, {}));
    } catch (e) {
      if (e instanceof LedgerConflict) return { status: 409, body: { error: 'conflict' } };
      throw e;
    }
    if (rec.state !== 'intent') return { status: 200, body: publicView(rec, this.cfg) };

    let path = effectivePath(this.cfg, v.need, v.address.zip);
    if (path === 'phone') {
      rec = await this.ledger.transition(v.token, rec.version, 'rejected', { reason: 'phone_mode', meta: { path } });
      return { status: 200, body: publicView(rec, this.cfg) };
    }
    if (path === 'job' && !v.window) path = 'booking';

    if (path === 'job') {
      const recheck = await this.recheckWindow(v);
      if (recheck === 'taken') {
        rec = await this.ledger.transition(v.token, rec.version, 'slot_taken', { reason: 'slot_taken', meta: { path } });
        return { status: 200, body: publicView(rec, this.cfg) };
      }
      if (recheck === 'unavailable') path = 'booking';
    }

    if (path === 'job') return this.bookJob(v, rec, attr);
    return this.bookRequest(v, rec, null, attr);
  }

  /** @returns {Promise<'open'|'taken'|'unavailable'>} */
  async recheckWindow(v) {
    const need = this.cfg.needs[v.need];
    const day = localParts(new Date(v.window.start)).date;
    try {
      const capacity = await this.client.getCapacity({
        startsOnOrAfter: `${day}T00:00:00`,
        endsOnOrBefore: `${day}T23:59:59`,
        businessUnitIds: [need.businessUnitId],
        jobTypeId: need.jobTypeId,
      });
      return windowStillOpen(capacity, rulesFor(this.cfg, v.need), this.now(), v.window) ? 'open' : 'taken';
    } catch {
      return 'unavailable';
    }
  }

  async bookJob(v, rec, attr = null) {
    const need = this.cfg.needs[v.need];
    rec = await this.ledger.transition(v.token, rec.version, 'submitting', { stage: 'customer', meta: { path: 'job' } });
    let ids;
    try {
      ids = await this.client.createCustomer({
        name: `${v.firstName} ${v.lastName}`,
        address: { street: v.address.street, unit: v.address.unit ?? undefined, city: v.address.city, state: v.address.state, zip: v.address.zip },
        phone: v.phone,
        email: v.email,
      });
    } catch (e) {
      // A definitive customer rejection (bad address, contact format) still reaches the office as a request.
      if (e instanceof StError && e.kind === 'definitive') return this.bookRequest(v, rec, 'customer_rejected', attr);
      return this.onWriteError(v, rec, e, 'customer');
    }
    rec = await this.ledger.transition(v.token, rec.version, 'submitting', { stage: 'job', st: { customerId: ids.customerId, locationId: ids.locationId } });
    try {
      const { jobId } = await this.client.createJob({
        customerId: ids.customerId,
        locationId: ids.locationId,
        businessUnitId: need.businessUnitId,
        jobTypeId: need.jobTypeId,
        priority: need.priority,
        campaignId: campaignFor(this.cfg, attr),
        summary: buildSummary(v, { kind: 'job', at: this.now() }) + sourceSummary(attr),
        appointments: [{ start: v.window.start, end: v.window.end, arrivalWindowStart: v.window.start, arrivalWindowEnd: v.window.end }],
        ...(this.cfg.webBookedTagTypeId ? { tagTypeIds: [this.cfg.webBookedTagTypeId] } : {}),
        externalData: [{ key: 'mgiRequestId', value: v.token }], // client wraps with the app GUID
      });
      rec = await this.ledger.transition(v.token, rec.version, 'booked', { st: { jobId } });
      return { status: 200, body: publicView(rec, this.cfg), attribute: true };
    } catch (e) {
      // A definitive job rejection falls back to a booking request so the office still sees the customer.
      if (e instanceof StError && e.kind === 'definitive') return this.bookRequest(v, rec, 'job_rejected', attr);
      return this.onWriteError(v, rec, e, 'job');
    }
  }

  async bookRequest(v, rec, fallbackReason, attr = null) {
    const need = this.cfg.needs[v.need];
    rec = await this.ledger.transition(v.token, rec.version, 'submitting', {
      stage: 'booking', reason: fallbackReason, meta: { path: 'booking', fallbackReason },
    });
    if (!this.cfg.bookingProviderId) {
      rec = await this.ledger.transition(v.token, rec.version, 'rejected', { reason: 'not_configured' });
      return { status: 200, body: publicView(rec, this.cfg) };
    }
    try {
      const { bookingId } = await this.client.createBooking(this.cfg.bookingProviderId, {
        source: 'MGI website',
        name: `${v.firstName} ${v.lastName}`,
        address: { street: v.address.street, unit: v.address.unit ?? undefined, city: v.address.city, state: v.address.state, zip: v.address.zip, country: 'USA' },
        contacts: [{ type: 'Phone', value: v.phone }, ...(v.email ? [{ type: 'Email', value: v.email }] : [])], // accepted Dec 14 2026
        customerType: 'Residential',
        ...(v.window ? { start: v.window.start } : {}),
        summary: buildSummary(v, { kind: 'request', at: this.now() }) + sourceSummary(attr),
        campaignId: campaignFor(this.cfg, attr),
        businessUnitId: need.businessUnitId ?? undefined,
        jobTypeId: need.jobTypeId ?? undefined,
        priority: need.priority,
        externalId: v.token,
        isSendConfirmationEmail: false,
        // Required by CRM bookings (verified Dec 14 2026). The form does not ask; the office matches
        // existing customers when it converts the booking (open decision D5).
        isFirstTimeClient: true,
      });
      rec = await this.ledger.transition(v.token, rec.version, 'requested', { st: { bookingId } });
      return { status: 200, body: publicView(rec, this.cfg), attribute: true };
    } catch (e) {
      return this.onWriteError(v, rec, e, 'booking');
    }
  }

  async onWriteError(v, rec, e, stage) {
    // Status codes only: never ServiceTitan response bodies or customer data in logs.
    console.warn(JSON.stringify({ event: 'st_write_error', stage, kind: e?.kind ?? 'exception', status: e?.status ?? null }));
    if (e instanceof StError && (e.kind === 'definitive' || e.kind === 'auth')) {
      rec = await this.ledger.transition(v.token, rec.version, 'rejected', { stage, reason: e.kind === 'auth' ? 'auth' : 'provider_rejected' });
    } else {
      rec = await this.ledger.transition(v.token, rec.version, 'unknown', { stage, reason: 'outcome_unknown' });
    }
    return { status: 200, body: publicView(rec, this.cfg), alert: rec.state === 'unknown' || e?.kind === 'auth' };
  }

  /**
   * Resolve an UNKNOWN by provider lookup. Never re-sends a write. Unresolved stays unknown for a human.
   * @returns {Promise<{resolved:boolean, state:string}>}
   */
  async reconcile(token) {
    const rec = await this.ledger.get(token);
    if (!rec || rec.state !== 'unknown') return { resolved: false, state: rec?.state ?? 'missing' };
    if (rec.stage === 'job') {
      const found = await this.client.findJobByRequestId(token, new Date(rec.createdAt - 60_000).toISOString());
      if (found.jobId) {
        await this.ledger.transition(token, rec.version, 'booked', { st: { jobId: found.jobId }, reason: 'reconciled' });
        return { resolved: true, state: 'booked' };
      }
    }
    // Customer and booking stages, and any incomplete search, need a person (v2.2 reconciliation proof).
    return { resolved: false, state: 'unknown' };
  }

  /** Attribution after acceptance. Independent of booking state (v2.2 R11). */
  async attribute(token, attr) {
    const rec = await this.ledger.get(token);
    if (!rec || !['booked', 'requested'].includes(rec.state)) return null;
    if (!attr) return this.ledger.setAttribution(token, { state: 'no_record' });
    if (attr.internal) return this.ledger.setAttribution(token, { state: 'internal' });
    if (!attr.consent) return this.ledger.setAttribution(token, { state: 'no_consent' });
    if (!hasIdentifier(attr)) return this.ledger.setAttribution(token, { state: 'no_identifier' });
    try {
      if (rec.state === 'requested') {
        await this.client.createWebBookingAttribution(buildAttributionPayload({ bookingId: rec.st.bookingId }, attr));
      } else if (this.cfg.jobAttribution === 'scheduled-job') {
        await this.client.createScheduledJobAttribution(buildAttributionPayload({ jobId: rec.st.jobId }, attr));
      } else {
        // Live jobs: ServiceTitan credits via site DNI until a Marketing Pro specialist confirms the job endpoint.
        return this.ledger.setAttribution(token, { state: 'deferred_job_path' });
      }
      return this.ledger.setAttribution(token, { state: 'sent' });
    } catch (e) {
      return this.ledger.setAttribution(token, { state: e instanceof StError && e.kind === 'definitive' ? 'failed' : 'unknown' });
    }
  }
}

/**
 * Marketing Ads webSessionData. Verified Dec 14 2026: landingPageUrl and referrerUrl are required; extra
 * keys (gclid) are accepted. The click ids and UTMs ride on the landing page URL query, where ServiceTitan
 * reads them from DNI sessions too, and gclid is also sent as its own field.
 */
export function buildAttributionPayload(target, attr, origin = 'https://mgiheatingandair.com') {
  let landing = attr.landingPage ?? (attr.landingPath ? origin + attr.landingPath : origin + '/');
  try {
    const u = new URL(landing);
    for (const k of ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
      if (attr[k] && !u.searchParams.has(k)) u.searchParams.set(k, attr[k]);
    }
    landing = u.toString();
  } catch { /* keep as given */ }
  const webSessionData = { landingPageUrl: landing, referrerUrl: attr.referrer ?? (attr.referrerHost ? `https://${attr.referrerHost}/` : '') };
  if (attr.gclid) webSessionData.gclid = attr.gclid;
  return { ...target, webSessionData };
}
