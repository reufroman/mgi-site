const FAILURE = 'We could not send your referral. Please try again or call MGI.';
const WINDOW = 15 * 60_000;
const RETAIN = 24 * 60 * 60_000;
const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
const fail = (status = 400) => { log('request_blocked',crypto.randomUUID()); return json({ok: false, message: FAILURE}, status); };
const escape = value => value.replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const email = value => value.length <= 160 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) && !/[\r\n]/.test(value);
const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(n => n.toString(16).padStart(2,'0')).join('');
const log = (reason, reference) => console.warn(JSON.stringify({reason, reference}));

export function validatePayload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const result = {};
  const limits = {yourName:100,yourPhone:30,yourAddress:240,yourEmail:160,theirName:100,theirPhone:30,theirAddress:240,theirEmail:160,source:160};
  for (const [key, limit] of Object.entries(limits)) {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.length > limit || /[\x00-\x1f\x7f]/.test(value)) return null;
    result[key] = value.trim();
  }
  for (const person of ['your','their']) {
    if (!result[person+'Name']) return null;
    const phone = result[person+'Phone'];
    if (!/^[+\d\s().-]+$/.test(phone) || !/^\d{10,15}$/.test(phone.replace(/\D/g,''))) return null;
    if (result[person+'Email'] && !email(result[person+'Email'])) return null;
  }
  return result;
}

function validOrigin(request, env) {
  try {
    const expected = new URL(env.FRONTEND_ORIGIN);
    const origin = new URL(request.headers.get('Origin'));
    return expected.protocol === 'https:' && expected.origin === env.FRONTEND_ORIGIN && expected.hostname === env.FRONTEND_HOSTNAME && origin.origin === expected.origin && request.headers.get('Origin') === origin.origin;
  } catch { return false; }
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!validOrigin(request, env)) return fail(403);
    if (!((path === '/session' || path === '/config') && request.method === 'GET') && !(path === '/submit' && request.method === 'POST')) return fail(405);
    if (path === '/config') return typeof env.TURNSTILE_SITEKEY === 'string' && env.TURNSTILE_SITEKEY ? json({sitekey:env.TURNSTILE_SITEKEY}) : fail(503);
    const ip = request.headers.get('CF-Connecting-IP');
    if (!ip || ip.length > 64) return fail(403);
    try {
      const id = env.REFERRAL_GUARD.idFromName(await hash(ip));
      return await env.REFERRAL_GUARD.get(id).fetch(request);
    } catch { log('guard_unavailable', crypto.randomUUID()); return fail(503); }
  }
};

export class ReferralGuard {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async state(transaction, now) {
    const state = await transaction.get('state') || {sessions:{}, sessionWindow:now, sessionCount:0, submitWindow:now, submitCount:0};
    for (const [id, session] of Object.entries(state.sessions)) if (now - session.issuedAt >= RETAIN) delete state.sessions[id];
    for (const kind of ['session','submit']) if (now - state[kind+'Window'] >= WINDOW) { state[kind+'Window'] = now; state[kind+'Count'] = 0; }
    return state;
  }
  async fetch(request) {
    if (!validOrigin(request, this.env)) return fail(403);
    const path = new URL(request.url).pathname;
    if (path === '/session' && request.method === 'GET') return this.session();
    if (path !== '/submit' || request.method !== 'POST') return fail(405);
    const reference = crypto.randomUUID();
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return fail(400);
    if (Number(request.headers.get('Content-Length')) > 16384) return fail(413);
    let input;
    try {
      // Bound streamed bodies before decoding, including requests without Content-Length.
      const reader = request.body?.getReader();
      if (!reader) return fail();
      const chunks = []; let length = 0;
      while (true) { const {done,value} = await reader.read(); if (done) break; length += value.byteLength; if (length > 16384) { await reader.cancel(); return fail(413); } chunks.push(value); }
      const bytes = new Uint8Array(length); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
      input = JSON.parse(new TextDecoder().decode(bytes));
    } catch { return fail(); }
    const payload = validatePayload(input);
    if (!payload || (input.website !== undefined && input.website !== '') || typeof input.session !== 'string' || input.session.length > 100 || typeof input.token !== 'string' || !input.token || input.token.length > 2048) { log('invalid_input',reference); return fail(); }
    const fingerprint = await hash(JSON.stringify(payload));
    const now = Date.now();
    const reserved = await this.ctx.storage.transaction(async tx => {
      const state = await this.state(tx, now);
      state.submitCount++;
      const session = state.sessions[input.session];
      const allowed = state.submitCount <= 5 && session && session.state === 'issued' && now - session.issuedAt >= 3000 && now - session.issuedAt <= 30 * 60_000;
      if (allowed) Object.assign(session,{state:'reserved',hash:fingerprint,reference});
      await tx.put('state', state);
      return !!allowed;
    });
    if (!reserved) { log('reservation_refused',reference); return fail(); }
    const finish = async state => this.ctx.storage.transaction(async tx => { const saved = await tx.get('state'); const session = saved?.sessions[input.session]; if (session?.reference === reference) { session.state = state; await tx.put('state',saved); } });
    let verification;
    try {
      if (!this.env.TURNSTILE_SECRET) throw Error('configuration');
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:this.env.TURNSTILE_SECRET,response:input.token}),signal:AbortSignal.timeout(10_000)});
      if (!response.ok) throw Error('verification');
      verification = await response.json();
    } catch { await finish('blocked'); log('verification_unavailable',reference); return fail(503); }
    if (verification.success !== true || verification.action !== 'connection_cash' || verification.hostname !== this.env.FRONTEND_HOSTNAME) { await finish('blocked'); log('verification_rejected',reference); return fail(); }
    const recipient = this.env.REFERRAL_TO;
    const sender = this.env.MAIL_FROM;
    if (!email(recipient || '') || !email(sender || '') || !['test','live'].includes(this.env.DELIVERY_MODE) || (this.env.DELIVERY_MODE === 'test' && recipient !== 'reu@localnerds.co')) { await finish('blocked'); log('mail_configuration',reference); return fail(503); }
    const rows = [['Reference',reference],['Your name',payload.yourName],['Your phone',payload.yourPhone],['Your address',payload.yourAddress || 'Not supplied'],['Your email',payload.yourEmail || 'Not supplied'],['Their name',payload.theirName],['Their phone',payload.theirPhone],['Their address',payload.theirAddress || 'Not supplied'],['Their email',payload.theirEmail || 'Not supplied'],['Card or source',payload.source || 'Not supplied']];
    const text = rows.map(([label,value]) => label+': '+value).join('\n');
    const html = '<h1>Connection Cash referral</h1><dl>'+rows.map(([label,value])=>'<dt>'+escape(label)+'</dt><dd>'+escape(value)+'</dd>').join('')+'</dl>';
    try {
      const receipt = await this.env.EMAIL.send({from:{email:sender,name:'MGI Connection Cash'},to:recipient,subject:(this.env.DELIVERY_MODE === 'test' ? 'TEST: ' : '')+'Connection Cash referral '+reference,text,html,...(payload.yourEmail ? {replyTo:payload.yourEmail} : {})});
      if (!receipt || typeof receipt.messageId !== 'string' || !receipt.messageId) throw Error('missing_receipt');
      await finish('accepted');
      return json({ok:true,receipt:true,reference});
    } catch { await finish('uncertain'); log('mail_uncertain',reference); return fail(503); }
  }
  async session() {
    const now = Date.now();
    const nonce = crypto.randomUUID();
    const reservation = await this.ctx.storage.transaction(async tx => {
      const state = await this.state(tx,now);
      state.sessionCount++;
      if (state.sessionCount <= 20) state.sessions[nonce] = {issuedAt:now,state:'issued'};
      await tx.put('state',state);
      return {allowed:state.sessionCount <= 20, next:Math.min(...Object.values(state.sessions).map(session=>session.issuedAt+RETAIN))};
    });
    if (!reservation.allowed) { log('session_rate_limited',crypto.randomUUID()); return fail(429); }
    await this.ctx.storage.setAlarm(reservation.next);
    return json({session:nonce});
  }
  async alarm() {
    const now = Date.now();
    const next = await this.ctx.storage.transaction(async tx => {
      const state = await this.state(tx,now);
      if (!Object.keys(state.sessions).length && !state.sessionCount && !state.submitCount) { await tx.delete('state'); return null; }
      await tx.put('state',state);
      const issued = Object.values(state.sessions).map(session=>session.issuedAt + RETAIN);
      return issued.length ? Math.max(now+1,Math.min(...issued)) : Math.max(state.sessionWindow,state.submitWindow)+WINDOW;
    });
    if (next) await this.ctx.storage.setAlarm(next);
  }
}

