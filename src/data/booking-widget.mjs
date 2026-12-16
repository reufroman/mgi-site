// MGI booking widget (browser). Framework-free so the Astro component and the review preview share it.
// PRD v3.1 Section 4: availability before identity, taps before typing, honest labels, phone always visible.
// Keeps all entries in memory only: no localStorage, sessionStorage or readable cookies (PRD v2.2 R12).

const TZ = 'America/Denver';
const REPAIR = new Set(['no-heat', 'no-cooling']);

const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) n.append(kid);
  return n;
};

function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function track(event, params = {}) {
  (window.dataLayer = window.dataLayer || []).push({ event, ...params });
}

/**
 * @param {HTMLElement} root
 * @param {{lang:'en'|'es', strings:object, phone:string, fetch?:typeof fetch, now?:()=>Date, privacyHref?:string}} opts
 */
export function mountBookingWidget(root, opts) {
  const t = opts.strings[opts.lang];
  const locale = opts.lang === 'es' ? 'es-US' : 'en-US';
  const doFetch = opts.fetch ?? window.fetch.bind(window);
  const now = opts.now ?? (() => new Date());
  const telHref = `tel:+1${String(opts.phone).replace(/\D/g, '').slice(-10)}`;
  const state = {
    step: 1, need: new URLSearchParams(location.search).get('need'), systemDown: null,
    zip: '', windows: [], path: 'job', window: null, form: {}, pendingErrors: null, showAll: false, token: newToken(),
    notice: null, sending: false, result: null, startedAt: Date.now(),
  };
  if (!t.needs[state.need]) state.need = null;
  track('booking_open', { language: opts.lang });

  const dayKey = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  function dayLabel(iso) {
    const k = dayKey(iso);
    const today = dayKey(now().toISOString());
    const tomorrow = dayKey(new Date(now().getTime() + 86_400_000).toISOString());
    const date = new Intl.DateTimeFormat(locale, { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso));
    if (k === today) return `${t.today} · ${date}`;
    if (k === tomorrow) return `${t.tomorrow} · ${date}`;
    return date;
  }
  const time = (iso) => new Intl.DateTimeFormat(locale, { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)).replace(':00', '');
  const range = (w) => `${time(w.start)} ${opts.lang === 'es' ? 'a' : 'to'} ${time(w.end)}`;
  const windowText = (w) => `${dayLabel(w.start)}, ${range(w)}`;
  const shortWindow = (w) => `${new Intl.DateTimeFormat(locale, { timeZone: TZ, weekday: 'short' }).format(new Date(w.start))} ${range(w)}`;

  function render() {
    root.replaceChildren(
      el('div', { class: 'bw-head' },
        el('p', { class: 'bw-step', 'aria-live': 'polite' }, state.result ? '' : fill(t.stepOf, { n: state.step })),
        el('a', { class: 'bw-call', href: telHref }, fill(t.callUs, { phone: opts.phone }))),
      state.result ? renderResult() : [null, renderStep1, renderStep2, renderStep3, renderStep4][state.step](),
    );
    const focus = root.querySelector('[data-autofocus]');
    if (focus) focus.focus({ preventScroll: false });
  }

  function renderStep1() {
    return el('section', { class: 'bw-panel' },
      el('p', { class: 'bw-safety', role: 'note' }, t.safety),
      el('h2', { tabindex: '-1', 'data-autofocus': true }, t.q1),
      el('div', { class: 'bw-tiles', role: 'group', 'aria-label': t.q1 },
        Object.entries(t.needs).map(([key, label]) => el('button', {
          type: 'button', class: 'bw-tile', 'aria-pressed': String(state.need === key),
          onclick: () => {
            state.need = key;
            state.systemDown = null;
            track('booking_need_selected', { need: key, language: opts.lang });
            if (REPAIR.has(key)) render();
            else go(2);
          },
        }, label))),
      REPAIR.has(state.need) ? el('div', { class: 'bw-sub', role: 'group', 'aria-label': t.q1down },
        el('p', { class: 'bw-subq' }, t.q1down),
        el('div', { class: 'bw-choices' },
          el('button', { type: 'button', class: 'bw-choice', onclick: () => { state.systemDown = true; go(2); } }, t.downYes),
          el('button', { type: 'button', class: 'bw-choice', onclick: () => { state.systemDown = false; go(2); } }, t.downPartly))) : null,
    );
  }

  function renderStep2() {
    const zipInput = el('input', {
      id: 'bw-zip', name: 'zip', inputmode: 'numeric', autocomplete: 'postal-code', maxlength: '5', pattern: '[0-9]{5}',
      value: state.zip, 'aria-describedby': 'bw-zip-error', 'data-autofocus': state.zip ? null : true,
      oninput: (e) => {
        const v = e.target.value.replace(/\D/g, '').slice(0, 5);
        e.target.value = v;
        if (v.length === 5 && v !== state.zip) { state.zip = v; state.notice = null; loadWindows(); }
      },
    });
    const list = renderWindows();
    return el('section', { class: 'bw-panel' },
      el('h2', { tabindex: '-1', 'data-autofocus': state.zip ? true : null }, t.q2),
      state.notice ? el('p', { class: 'bw-notice', role: 'status' }, state.notice) : null,
      el('div', { class: 'field bw-zip' }, el('label', { for: 'bw-zip' }, t.zipLabel), zipInput, el('p', { id: 'bw-zip-error', class: 'field-error' })),
      list,
      el('button', { type: 'button', class: 'button outline small bw-back', onclick: () => go(1) }, t.back),
    );
  }

  function renderWindows() {
    if (!state.zip) return null;
    if (state.loading) return el('div', { class: 'bw-loading', role: 'status' }, el('span', { class: 'bw-skel' }), el('span', { class: 'bw-skel' }), el('span', { class: 'bw-skel' }), el('span', { class: 'sr-only' }, t.loading));
    if (state.loadError) return el('div', { class: 'bw-empty' }, el('p', {}, t.loadError), el('a', { class: 'button', href: telHref }, opts.phone), requestAnywayButton());
    if (state.path === 'phone') return el('div', { class: 'bw-empty' }, el('p', {}, t.outOfArea), el('a', { class: 'button', href: telHref }, opts.phone));
    if (!state.windows.length) return el('div', { class: 'bw-empty' }, el('p', {}, t.noTimes), el('a', { class: 'button', href: telHref }, opts.phone), requestAnywayButton());
    const visible = state.showAll ? state.windows : state.windows.filter((w) => w.initial);
    const days = new Map();
    for (const w of visible) {
      const k = dayKey(w.start);
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(w);
    }
    return el('div', { class: 'bw-days' },
      state.path === 'booking' ? el('p', { class: 'small-copy' }, t.requestNote) : null,
      [...days.values()].map((ws) => el('div', { class: 'bw-day' },
        el('h3', {}, dayLabel(ws[0].start)),
        el('div', { class: 'bw-slots' }, ws.map((w) => el('button', {
          type: 'button', class: 'bw-slot',
          onclick: () => { state.window = w; track('booking_slot_selected', { need: state.need, lead_hours: Math.round((Date.parse(w.start) - now()) / 3_600_000) }); go(3); },
        }, range(w)))))),
      !state.showAll && state.windows.some((w) => !w.initial)
        ? el('button', { type: 'button', class: 'button outline small', onclick: () => { state.showAll = true; render(); } }, t.moreTimes) : null,
    );
  }

  function requestAnywayButton() {
    return el('button', { type: 'button', class: 'button outline', onclick: () => { state.window = null; state.path = 'booking'; go(3); } }, t.requestAnyway);
  }

  async function loadWindows() {
    state.loading = true; state.loadError = false; state.showAll = false;
    render();
    track('booking_zip_entered', { need: state.need });
    try {
      const res = await doFetch(`/api/booking/availability?need=${encodeURIComponent(state.need)}&zip=${state.zip}&lang=${opts.lang}`, { headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      state.path = data.path;
      state.windows = data.windows ?? [];
      track('booking_slots_shown', { need: state.need, count: state.windows.length, path: state.path });
    } catch {
      state.loadError = true;
      track('booking_error', { stage: 'availability' });
    }
    state.loading = false;
    render();
  }

  const field = (name, label, attrs = {}) => el('div', { class: 'field' },
    el('label', { for: `bw-${name}` }, label),
    attrs.textarea
      ? el('textarea', { id: `bw-${name}`, name, maxlength: '500', rows: '3' }, state.form[name] ?? '')
      : el('input', { id: `bw-${name}`, name, 'aria-describedby': `bw-${name}-error`, value: state.form[name] ?? '', ...attrs }),
    el('p', { id: `bw-${name}-error`, class: 'field-error' }));
  const keep = (form) => { for (const [k, v] of new FormData(form)) state.form[k] = String(v); };
  const picked = () => (state.window ? el('p', { class: 'bw-picked' }, windowText(state.window)) : null);

  // Step 3: address. Lower commitment than name and phone, and it is what dispatch needs most.
  function renderStep3() {
    const form = el('form', {
      class: 'bw-form', novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        keep(e.currentTarget);
        const errors = addressErrors(state.form);
        if (Object.keys(errors).length) return showErrors(e.currentTarget, errors);
        track('booking_address_entered', { need: state.need });
        go(4);
      },
    },
      field('street', t.street, { autocomplete: 'address-line1', required: true, maxlength: '120', 'data-autofocus': true }),
      el('div', { class: 'field-grid' },
        field('unit', t.unit, { autocomplete: 'address-line2', maxlength: '30' }),
        field('city', t.city, { autocomplete: 'address-level2', required: true, maxlength: '60' })),
      el('p', { class: 'bw-zipline' }, `${t.zipLabel}: ${state.zip}`),
      el('button', { class: 'button bw-submit', type: 'submit' }, t.continue),
      el('button', { type: 'button', class: 'button outline small bw-back', onclick: (e) => { keep(e.currentTarget.form); go(2); } }, t.back),
    );
    const section = el('section', { class: 'bw-panel' }, el('h2', {}, t.q3), picked(), form);
    if (state.pendingErrors) { const errs = state.pendingErrors; state.pendingErrors = null; queueMicrotask(() => showErrors(form, errs)); }
    return section;
  }

  // Step 4: name and phone, then book. Email, note and language stay optional and out of the way.
  function renderStep4() {
    const label = state.window
      ? fill(state.path === 'booking' ? t.request : t.book, { window: shortWindow(state.window) })
      : t.requestNoWindow;
    const noteOpen = Boolean(state.form.notes);
    const form = el('form', { class: 'bw-form', novalidate: true, onsubmit: submit },
      el('div', { class: 'field-grid' },
        field('firstName', t.firstName, { autocomplete: 'given-name', required: true, maxlength: '60', 'data-autofocus': true }),
        field('lastName', t.lastName, { autocomplete: 'family-name', required: true, maxlength: '60' })),
      field('phone', t.phone, { type: 'tel', inputmode: 'tel', autocomplete: 'tel-national', required: true, maxlength: '20' }),
      field('email', t.email, { type: 'email', autocomplete: 'email', maxlength: '120' }),
      el('details', { class: 'bw-more', open: noteOpen }, el('summary', {}, t.addNote), field('notes', t.notes, { textarea: true })),
      el('fieldset', { class: 'bw-lang' }, el('legend', {}, t.language),
        ['en', 'es'].map((code) => el('label', {}, el('input', { type: 'radio', name: 'language', value: code, checked: code === (state.form.language ?? opts.lang) }), code === 'en' ? 'English' : 'Español'))),
      el('p', { class: 'small-copy' }, t.consent, ' ', opts.privacyHref ? el('a', { href: opts.privacyHref, target: '_blank', rel: 'noopener' }, t.privacy) : null),
      el('button', { class: 'button bw-submit', type: 'submit', disabled: state.sending }, state.sending ? t.sending : label),
      el('button', { type: 'button', class: 'button outline small bw-back', onclick: (e) => { keep(e.currentTarget.form); go(3); } }, t.back),
    );
    return el('section', { class: 'bw-panel' },
      el('h2', {}, t.q4),
      picked(),
      el('p', { class: 'bw-addr' }, [state.form.street, state.form.unit, state.form.city].filter(Boolean).join(', ')),
      form);
  }

  function addressErrors(f) {
    const e = {};
    for (const k of ['street', 'city']) if (!String(f[k] ?? '').trim()) e[k] = t.required;
    return e;
  }

  function clientErrors(fd) {
    const e = {};
    for (const k of ['firstName', 'lastName']) if (!String(fd.get(k) ?? '').trim()) e[k] = t.required;
    const digits = String(fd.get('phone') ?? '').replace(/\D/g, '');
    if (!(digits.length === 10 || (digits.length === 11 && digits.startsWith('1')))) e.phone = t.invalidPhone;
    const email = String(fd.get('email') ?? '').trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) e.email = t.invalidEmail;
    return e;
  }

  function showErrors(form, errors) {
    form.querySelectorAll('.field-error').forEach((p) => (p.textContent = ''));
    form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
    let first = null;
    for (const [k, msg] of Object.entries(errors)) {
      const input = form.querySelector(`[name="${k}"]`);
      const p = form.querySelector(`#bw-${k}-error`);
      if (p) p.textContent = typeof msg === 'string' && msg.length > 12 ? msg : (k === 'phone' ? t.invalidPhone : k === 'email' ? t.invalidEmail : t.required);
      if (input) { input.setAttribute('aria-invalid', 'true'); first ??= input; }
    }
    first?.focus();
  }

  async function submit(e) {
    e.preventDefault();
    if (state.sending) return;
    const form = e.currentTarget;
    keep(form);
    const fd = new FormData(form);
    const errors = clientErrors(fd);
    if (Object.keys(errors).length) return showErrors(form, errors);
    state.sending = true;
    form.querySelector('.bw-submit').disabled = true;
    form.querySelector('.bw-submit').textContent = t.sending;
    track('booking_submit', { need: state.need, path: state.path });
    const body = {
      token: state.token, need: state.need, systemDown: state.systemDown,
      firstName: fd.get('firstName'), lastName: fd.get('lastName'), phone: fd.get('phone'), email: fd.get('email') || '',
      address: { street: state.form.street, unit: state.form.unit || '', city: state.form.city, zip: state.zip },
      notes: fd.get('notes') || '', language: fd.get('language') || opts.lang, window: state.window,
      turnstile: window.turnstile?.getResponse?.() ?? null,
    };
    let data = null;
    try {
      const res = await doFetch('/api/booking/book', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      data = await res.json().catch(() => null);
      if (res.status === 400 && data?.errors) {
        state.sending = false;
        if (data.errors.street || data.errors.city || data.errors.zip) {
          state.pendingErrors = data.errors;
          return go(3);
        }
        form.querySelector('.bw-submit').disabled = false;
        return showErrors(form, data.errors);
      }
      if (!res.ok && !data?.state) data = { state: res.status === 403 ? 'rejected' : 'unknown' };
    } catch {
      // The request may have reached us. Same token on retry is safe, but we show the honest state.
      data = { state: 'unknown' };
    }
    state.sending = false;
    if (data.state === 'slot_taken') {
      state.token = newToken();
      state.notice = t.takenBody;
      track('booking_fallback', { reason: 'slot_taken' });
      return (state.step = 2, loadWindows());
    }
    state.result = data;
    if (data.state === 'booked' || data.state === 'requested') {
      track('booking_confirmed', { need: state.need, path: data.state === 'booked' ? 'job' : 'booking', language: opts.lang, seconds_to_book: Math.round((Date.now() - state.startedAt) / 1000), event_id: state.token, meta_event_name: data.state === 'booked' ? 'Schedule' : 'Lead' });
      // GTM: fire the Meta pixel with this event name and eventID = event_id, so Meta dedupes it against the server event.
    } else {
      track('booking_fallback', { reason: data.state });
    }
    render();
    root.scrollIntoView({ block: 'start' });
  }

  function renderResult() {
    const r = state.result;
    const phone = el('a', { href: telHref }, opts.phone);
    if (r.state === 'booked') {
      const w = r.window ?? state.window;
      return el('section', { class: 'bw-panel bw-done' },
        el('h2', { tabindex: '-1', 'data-autofocus': true }, t.bookedTitle),
        el('p', { class: 'bw-when' }, windowText(w)),
        el('p', {}, fill(t.bookedBody, { window: range(w), phone: opts.phone })),
        el('a', { class: 'button outline', href: icsHref(w), download: 'mgi-visit.ics' }, t.addToCalendar));
    }
    if (r.state === 'requested') {
      return el('section', { class: 'bw-panel bw-done' }, el('h2', { tabindex: '-1', 'data-autofocus': true }, t.requestedTitle), el('p', {}, fill(t.requestedBody, { phone: opts.phone })), phone);
    }
    if (r.state === 'unknown' || r.state === 'submitting' || r.state === 'intent') {
      const by = new Intl.DateTimeFormat(locale, { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(now().getTime() + 30 * 60_000));
      return el('section', { class: 'bw-panel bw-done' }, el('h2', { tabindex: '-1', 'data-autofocus': true }, t.unknownTitle), el('p', {}, fill(t.unknownBody, { time: by, phone: opts.phone })), phone);
    }
    return el('section', { class: 'bw-panel bw-done' }, el('h2', { tabindex: '-1', 'data-autofocus': true }, t.rejectedTitle), el('p', {}, fill(t.rejectedBody, { phone: opts.phone })), el('a', { class: 'button', href: telHref }, opts.phone));
  }

  function icsHref(w) {
    const f = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MGI Heating and Air//Booking//EN', 'BEGIN:VEVENT',
      `UID:${state.token}@mgiheatingandair.com`, `DTSTAMP:${f(new Date().toISOString())}`, `DTSTART:${f(w.start)}`, `DTEND:${f(w.end)}`,
      `SUMMARY:MGI Heating and Air visit (${t.needs[state.need]})`, `DESCRIPTION:${opts.phone}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    return `data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`;
  }

  function go(step) {
    state.step = step;
    if (step === 2 && state.zip && !state.windows.length && !state.loading) return loadWindows();
    render();
  }

  // Clear a field's error as soon as the person edits it.
  root.addEventListener('input', (e) => {
    const input = e.target;
    if (!(input instanceof HTMLElement) || !input.hasAttribute('aria-invalid')) return;
    input.removeAttribute('aria-invalid');
    const p = root.querySelector(`#bw-${input.getAttribute('name')}-error`);
    if (p) p.textContent = '';
  });

  if (state.need && !REPAIR.has(state.need)) state.step = 2;
  render();
  return { state };
}
