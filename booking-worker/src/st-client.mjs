// ServiceTitan API v2 client for the MGI booking Worker.
//
// Field names and paths come from public API mirrors (Dec 12, 2026) and are marked VERIFY where
// they have not been checked against the official OpenAPI export from the developer portal.
// Build-plan step 2 replaces every VERIFY with the exported schema.
//
// Error contract (inherits attribution PRD v2.2, Section 12):
//   definitive  the provider refused the request; it did not create anything (4xx except 401/408/429)
//   unknown     the provider may or may not have acted (timeout, network error, 5xx, 408/429 on a write,
//               or a 2xx without the identifier we need). Never retried automatically on a write.
//   auth        credentials failed after one token refresh
// Reads (GET, and POST /capacity, which reads) may be retried; writes never are.

const HOSTS = {
  integration: { auth: 'https://auth-integration.servicetitan.io', api: 'https://api-integration.servicetitan.io' },
  production: { auth: 'https://auth.servicetitan.io', api: 'https://api.servicetitan.io' },
};

export class StError extends Error {
  /** @param {'definitive'|'unknown'|'auth'} kind @param {number} status @param {string} message */
  constructor(kind, status, message) {
    super(message);
    this.name = 'StError';
    this.kind = kind;
    this.status = status;
  }
}

/** Classify an HTTP status for a write (create) call. */
export function classifyWriteStatus(status) {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 401) return 'auth';
  if (status === 408 || status === 429 || status >= 500) return 'unknown';
  if (status >= 400) return 'definitive';
  return 'unknown';
}

export class ServiceTitanClient {
  /**
   * @param {{env:'integration'|'production', tenantId:string, clientId:string, clientSecret:string,
   *   appKey:string, externalDataGuid?:string, fetch?:typeof fetch, now?:()=>number, timeoutMs?:number, readRetries?:number,
   *   sleep?:(ms:number)=>Promise<void>}} opts
   */
  constructor(opts) {
    const hosts = HOSTS[opts.env];
    if (!hosts) throw new Error(`Unknown ServiceTitan environment: ${opts.env}`);
    for (const k of ['tenantId', 'clientId', 'clientSecret', 'appKey']) {
      if (!opts[k]) throw new Error(`ServiceTitan client missing ${k}`);
    }
    this.hosts = hosts;
    this.tenantId = String(opts.tenantId);
    this.clientId = opts.clientId;
    this.clientSecret = opts.clientSecret;
    this.appKey = opts.appKey;
    // The app's External Data Application GUID from the developer portal. JPM requires it to write
    // externalData and to filter jobs by it (verified Dec 14 2026). Not a secret.
    this.externalDataGuid = opts.externalDataGuid ?? null;
    this.fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.now = opts.now ?? Date.now;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.readRetries = opts.readRetries ?? 2;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    /** @type {{value:string, expiresAt:number}|null} */
    this.cachedToken = null;
  }

  async token(force = false) {
    if (!force && this.cachedToken && this.cachedToken.expiresAt - 60_000 > this.now()) return this.cachedToken.value;
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: this.clientId, client_secret: this.clientSecret });
    let res;
    try {
      res = await this.fetch(`${this.hosts.auth}/connect/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new StError('auth', 0, 'Token request failed');
    }
    if (!res.ok) throw new StError('auth', res.status, `Token request returned ${res.status}`);
    const data = await res.json();
    if (!data?.access_token) throw new StError('auth', res.status, 'Token response had no access_token');
    this.cachedToken = { value: data.access_token, expiresAt: this.now() + (Number(data.expires_in) || 900) * 1000 };
    return this.cachedToken.value;
  }

  /** @param {string} apiPath e.g. 'dispatch/v2' @param {string} rest e.g. 'capacity' */
  url(apiPath, rest, query) {
    const u = new URL(`${this.hosts.api}/${apiPath}/tenant/${encodeURIComponent(this.tenantId)}/${rest}`);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    return u.toString();
  }

  async send(method, url, body, token) {
    return this.fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'ST-App-Key': this.appKey,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  /** A read: retried on network errors, 429 and 5xx with backoff. */
  async read(method, url, body) {
    let lastStatus = 0;
    for (let attempt = 0; attempt <= this.readRetries; attempt++) {
      if (attempt > 0) await this.sleep(250 * 2 ** (attempt - 1));
      let res;
      try {
        res = await this.send(method, url, body, await this.token());
        if (res.status === 401) res = await this.send(method, url, body, await this.token(true));
      } catch (e) {
        if (e instanceof StError) throw e;
        lastStatus = 0;
        continue;
      }
      if (res.ok) return res.json();
      lastStatus = res.status;
      if (res.status === 401) throw new StError('auth', 401, 'Unauthorized after token refresh');
      if (res.status === 429 || res.status >= 500) continue;
      throw new StError('definitive', res.status, `Read returned ${res.status}`);
    }
    throw new StError('unknown', lastStatus, 'Read failed after retries');
  }

  /** A write: one attempt. A 401 is safe to repeat once because the provider did not process it. */
  async write(url, body, { emptyOk = false } = {}) {
    let res;
    try {
      res = await this.send('POST', url, body, await this.token());
      if (res.status === 401) res = await this.send('POST', url, body, await this.token(true));
    } catch (e) {
      if (e instanceof StError) throw e;
      throw new StError('unknown', 0, 'Write outcome unknown: network error or timeout');
    }
    const kind = classifyWriteStatus(res.status);
    if (kind === 'ok') {
      if (emptyOk) {
        const text = await res.text().catch(() => '');
        if (!text) return {};
        try { return JSON.parse(text); } catch { return {}; }
      }
      try {
        return await res.json();
      } catch {
        throw new StError('unknown', res.status, 'Write returned 2xx with an unreadable body');
      }
    }
    if (kind === 'auth') throw new StError('auth', 401, 'Unauthorized after token refresh');
    throw new StError(kind, res.status, `Write returned ${res.status}`);
  }

  // ---- Dispatch ---------------------------------------------------------------------------

  /** Dispatch v2 POST /capacity. A read despite the POST verb. */
  getCapacity({ startsOnOrAfter, endsOnOrBefore, businessUnitIds, jobTypeId, skillBasedAvailability = true }) {
    return this.read('POST', this.url('dispatch/v2', 'capacity'), {
      startsOnOrAfter, endsOnOrBefore, businessUnitIds, jobTypeId, skillBasedAvailability,
    });
  }

  // ---- CRM --------------------------------------------------------------------------------

  /**
   * CRM v2 POST /customers. Verified Dec 14 2026: a top-level billing `address` is required as well as
   * the location address; the response carries locations[0].id and ServiceTitan assigns the zone by ZIP.
   */
  async createCustomer({ name, address, phone, email, zoneId }) {
    const contacts = [{ type: 'MobilePhone', value: phone }]; // MobilePhone accepted (verified Dec 14 2026)
    if (email) contacts.push({ type: 'Email', value: email });
    const data = await this.write(this.url('crm/v2', 'customers'), {
      name,
      type: 'Residential',
      address: { ...address, country: 'USA' },
      locations: [{ name, address: { ...address, country: 'USA' }, ...(zoneId ? { zoneId } : {}) }],
      contacts,
    });
    const customerId = data?.id;
    const locationId = data?.locations?.[0]?.id;
    if (!customerId || !locationId) throw new StError('unknown', 200, 'Customer created without readable customer or location id');
    return { customerId, locationId };
  }

  /** CRM v2 booking provider bookings. Lands in the office's Calls/Bookings queue. */
  async createBooking(bookingProviderId, booking) {
    const data = await this.write(this.url('crm/v2', `booking-provider/${encodeURIComponent(bookingProviderId)}/bookings`), booking);
    if (!data?.id) throw new StError('unknown', 200, 'Booking created without a readable id');
    return { bookingId: data.id };
  }

  // ---- JPM --------------------------------------------------------------------------------

  /**
   * JPM v2 POST /jobs with one appointment. Verified Dec 14 2026: externalData is an object
   * {applicationGuid, externalData:[{key,value}]}, not an array. Callers pass the array; we wrap it.
   */
  async createJob(job) {
    const body = { ...job };
    if (Array.isArray(job.externalData)) {
      if (this.externalDataGuid) body.externalData = { applicationGuid: this.externalDataGuid, externalData: job.externalData };
      else delete body.externalData; // without the GUID ServiceTitan rejects the job; reconciliation then reports incomplete
    }
    const data = await this.write(this.url('jpm/v2', 'jobs'), body);
    if (!data?.id) throw new StError('unknown', 200, 'Job created without a readable id');
    return { jobId: data.id };
  }

  /**
   * Find a job we created, by our request id in externalData. Verified Dec 14 2026: the filter works and
   * requires externalDataApplicationGuid; an unknown value returns data:[] with hasMore:false. ServiceTitan
   * rejects external-data searches combined with other filters (createdOnOrAfter -> 400), so none are sent.
   * Returns {complete:boolean, jobId?:number}. complete=false means the search cannot prove absence.
   */
  async findJobByRequestId(requestId, createdOnOrAfter) {
    if (!this.externalDataGuid) return { complete: false };
    try {
      const data = await this.read('GET', this.url('jpm/v2', 'jobs', {
        externalDataApplicationGuid: this.externalDataGuid, externalDataKey: 'mgiRequestId', externalDataValues: requestId, pageSize: 50,
      }));
      const match = (data?.data ?? []).find((j) => (j.externalData ?? []).some((x) => x.key === 'mgiRequestId' && x.value === requestId));
      return { complete: data?.hasMore === false, jobId: match?.id };
    } catch {
      return { complete: false };
    }
  }

  // ---- Marketing Ads ----------------------------------------------------------------------

  /**
   * Marketing Ads v2 POST /web-booking-attributions, after a CRM booking. Verified Dec 14 2026 on the
   * integration tenant: path segment is `marketingads` (no dash); body {bookingId, webSessionData:
   * {landingPageUrl, referrerUrl, ...}}; success is 200 with an empty body. Crediting needs Marketing Pro
   * with Ads + Ads Optimizer (ServiceTitan, Dec 10).
   */
  createWebBookingAttribution(payload) {
    return this.write(this.url('marketingads/v2', 'web-booking-attributions'), payload, { emptyOk: true });
  }

  /**
   * Marketing Ads v2 POST /job-attributions for a job booked directly. Verified Dec 14 2026: body
   * {jobId, webSessionData}; 200 with an empty body. Which Google Ads action it feeds is still unconfirmed.
   */
  createScheduledJobAttribution(payload) {
    return this.write(this.url('marketingads/v2', 'job-attributions'), payload, { emptyOk: true });
  }
}
