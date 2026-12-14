// Server-side validation of a booking submission. The browser validates too; this is the authority.
import { NEEDS } from './config.mjs';

const TOKEN_RE = /^[A-Za-z0-9_-]{22,64}$/;
const ZIP_RE = /^\d{5}$/;

function clean(v, max) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

/** Normalize a US phone to 10 digits or return ''. */
export function normalizePhone(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? ten : '';
}

/**
 * @returns {{ok:true, value:object} | {ok:false, errors:Record<string,string>}}
 * Error values are message keys, translated by the form (en/es).
 */
export function validateSubmission(input) {
  const errors = {};
  const token = String(input?.token ?? '');
  if (!TOKEN_RE.test(token)) errors.token = 'invalid';
  const need = String(input?.need ?? '');
  if (!NEEDS.includes(need)) errors.need = 'required';
  const firstName = clean(input?.firstName, 60);
  const lastName = clean(input?.lastName, 60);
  if (!firstName) errors.firstName = 'required';
  if (!lastName) errors.lastName = 'required';
  const phone = normalizePhone(input?.phone);
  if (!phone) errors.phone = 'invalid';
  const email = clean(input?.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'invalid';
  const street = clean(input?.address?.street, 120);
  const unit = clean(input?.address?.unit, 30);
  const city = clean(input?.address?.city, 60);
  const zip = clean(input?.address?.zip, 5);
  if (!street) errors.street = 'required';
  if (!city) errors.city = 'required';
  if (!ZIP_RE.test(zip)) errors.zip = 'invalid';
  const notes = clean(input?.notes, 500);
  const language = input?.language === 'es' ? 'es' : 'en';
  const systemDown = input?.systemDown === true ? true : input?.systemDown === false ? false : null;
  let window = null;
  if (input?.window) {
    const s = new Date(input.window.start);
    const e = new Date(input.window.end);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e <= s) errors.window = 'invalid';
    else window = { start: s.toISOString(), end: e.toISOString() };
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      token, need, firstName, lastName, phone, email: email || null,
      address: { street, unit: unit || null, city, state: 'CO', zip },
      notes: notes || null, language, systemDown, window,
    },
  };
}

/** Stable fingerprint of the customer-meaningful payload. Same token + different fingerprint = conflict. */
export async function fingerprint(value) {
  const { token, ...rest } = value;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(sortDeep(rest))));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep(v[k])]));
  return v;
}
