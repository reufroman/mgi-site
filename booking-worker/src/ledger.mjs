// Intent ledger: one record per submission token. Lives in a single Durable Object, so calls are
// serialized and a conditional transition cannot race. PRD v2.2 Section 12 and v3.1 Section 6.3.
//
// The ledger records dispatch intent BEFORE any ServiceTitan write. A record in `submitting` or
// `unknown` means a write may have happened; it is never re-sent automatically.

export const STATES = /** @type {const} */ (['intent', 'submitting', 'booked', 'requested', 'rejected', 'slot_taken', 'unknown']);
export const TERMINAL = new Set(['booked', 'requested', 'rejected', 'slot_taken']);

const ALLOWED = {
  intent: ['submitting', 'slot_taken', 'rejected'],
  submitting: ['submitting', 'booked', 'requested', 'rejected', 'unknown'],
  unknown: ['booked', 'requested', 'rejected', 'submitting'],
  booked: [],
  requested: [],
  rejected: [],
  slot_taken: [],
};

export class LedgerConflict extends Error {
  constructor(message) {
    super(message);
    this.name = 'LedgerConflict';
  }
}

/** Retention (v3.1 Section 7.4). Customer data 30 days; ServiceTitan ids 24 hours unless still unknown. */
export const RETENTION = { customerDataMs: 30 * 86_400_000, stIdsMs: 24 * 3_600_000 };

export class Ledger {
  /** @param {{get:Function, put:Function, delete:Function, list:Function}} storage @param {()=>number} now */
  constructor(storage, now = Date.now) {
    this.storage = storage;
    this.now = now;
    /** Per-token chain so begin() is atomic even when a Durable Object interleaves requests at awaits. */
    this.locks = new Map();
  }

  async withLock(token, fn) {
    const prev = this.locks.get(token) ?? Promise.resolve();
    let release;
    const mine = new Promise((r) => (release = r));
    const chain = prev.then(() => mine);
    this.locks.set(token, chain);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(token) === chain) this.locks.delete(token);
    }
  }

  key(token) {
    return `intent:${token}`;
  }

  async get(token) {
    return (await this.storage.get(this.key(token))) ?? null;
  }

  /**
   * Create the intent, or return the existing record for a repeated identical submission.
   * @returns {Promise<{record:object, created:boolean}>}
   */
  async begin(token, fp, payload, meta = {}) {
    return this.withLock(token, () => this.beginUnlocked(token, fp, payload, meta));
  }

  async beginUnlocked(token, fp, payload, meta) {
    const existing = await this.get(token);
    if (existing) {
      if (existing.fingerprint !== fp) throw new LedgerConflict('Token reused with different data');
      return { record: existing, created: false };
    }
    const t = this.now();
    const record = {
      token, fingerprint: fp, state: 'intent', stage: null, version: 1, payload, meta,
      st: {}, attribution: { state: 'pending' }, createdAt: t, updatedAt: t,
      history: [{ state: 'intent', at: t }],
    };
    await this.storage.put(this.key(token), record);
    return { record, created: true };
  }

  /** Conditional transition. Fails if the record moved since the caller read it. */
  async transition(token, expectVersion, to, patch = {}) {
    const rec = await this.get(token);
    if (!rec) throw new LedgerConflict('No such intent');
    if (rec.version !== expectVersion) throw new LedgerConflict(`Stale version ${expectVersion}, current ${rec.version}`);
    if (!ALLOWED[rec.state].includes(to)) throw new LedgerConflict(`Transition ${rec.state} -> ${to} not allowed`);
    const t = this.now();
    const next = {
      ...rec,
      ...patch,
      st: { ...rec.st, ...(patch.st ?? {}) },
      state: to,
      version: rec.version + 1,
      updatedAt: t,
      history: [...rec.history, { state: to, stage: patch.stage ?? rec.stage, reason: patch.reason ?? null, at: t }],
    };
    await this.storage.put(this.key(token), next);
    return next;
  }

  /** Attribution status is separate from booking state and never changes it. */
  async setAttribution(token, attribution) {
    const rec = await this.get(token);
    if (!rec) return null;
    const next = { ...rec, attribution: { ...attribution, at: this.now() } };
    await this.storage.put(this.key(token), next);
    return next;
  }

  /** Apply retention: strip customer data after 30 days and ServiceTitan ids after 24 hours. */
  async purge() {
    const t = this.now();
    const all = await this.storage.list({ prefix: 'intent:' });
    let changed = 0;
    for (const [key, rec] of all) {
      let next = rec;
      if (rec.payload && t - rec.createdAt > RETENTION.customerDataMs) {
        next = { ...next, payload: null };
      }
      if (Object.keys(rec.st ?? {}).length && t - rec.createdAt > RETENTION.stIdsMs && rec.state !== 'unknown') {
        next = { ...next, st: {} };
      }
      if (next !== rec) {
        await this.storage.put(key, next);
        changed++;
      }
    }
    return changed;
  }

  /** Records needing a human: unknown, or stuck in submitting longer than the observation window. */
  async needsAttention(olderThanMs = 15 * 60_000) {
    const t = this.now();
    const all = await this.storage.list({ prefix: 'intent:' });
    return [...all.values()].filter((r) => (r.state === 'unknown' || r.state === 'submitting') && t - r.updatedAt > olderThanMs);
  }
}

/** Map-backed storage with the Durable Object storage method names, for tests and local runs. */
export class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  async get(k) {
    return structuredClone(this.map.get(k));
  }
  async put(k, v) {
    this.map.set(k, structuredClone(v));
  }
  async delete(k) {
    return this.map.delete(k);
  }
  async list({ prefix = '' } = {}) {
    return new Map([...this.map].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)]));
  }
}
