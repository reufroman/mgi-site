// Demo copy of the live site's mgi_click capture (public/_worker.js early start), extended for the
// booking widget. This is the reference for the live-site change (Reu deploys production).
// Dec 15 2026 review changes:
// - Same opt-out rules as live: Global Privacy Control, 'mgi-optional-tracking' = 'off', or the call
//   measurement drawer 'mgi-lp-call-measurement-v1' = 'denied'. Refusal clears the cookie AND sets
//   mgi_optout=1 so the server sees the choice even within the same page view.
// - Merge, not replace: each ad platform's click id keeps its own time (gclid_t, fbclid_t, msclkid_t),
//   so a later UTM-only link (email, Google Business Profile) no longer wipes an earlier ad click.
//   UTMs are a last-touch group. The server drops click ids older than 90 days and credits the latest.
(function (w, d) {
  var K = 'mgi_click', OPT = 'mgi_optout', SECURE = '; Path=/; SameSite=Lax; Secure';
  var IDS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'];
  function refused() {
    try {
      return w.navigator.globalPrivacyControl === true ||
        w.localStorage.getItem('mgi-optional-tracking') === 'off' ||
        w.localStorage.getItem('mgi-lp-call-measurement-v1') === 'denied';
    } catch (e) { return true; }
  }
  function clear() {
    d.cookie = K + '=; Max-Age=0' + SECURE;
    d.cookie = OPT + '=1; Max-Age=34164000' + SECURE; // about 13 months
  }
  function allow() { d.cookie = OPT + '=; Max-Age=0' + SECURE; }
  function okId(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(v); }
  function okUtm(k, v) { return /^utm_(source|medium|campaign|term|content|id)$/.test(k) && typeof v === 'string' && v.length > 0 && v.length <= 100; }
  function external(ref) { try { return ref && new URL(ref).hostname !== w.location.hostname; } catch (e) { return false; } }
  function read() {
    var m = d.cookie.match(/(?:^|;\s*)mgi_click=([^;]*)/);
    if (!m) return null;
    try { var o = JSON.parse(decodeURIComponent(m[1])); return o && typeof o === 'object' ? o : null; } catch (e) { return null; }
  }
  w.mgiClick = { refused: refused, clear: clear, allow: allow };
  if (refused()) { clear(); return; }
  allow();
  var q = new URLSearchParams(w.location.search), now = Date.now();
  var prev = read(), o = prev || {}, newIds = 0, newUtm = {}, nUtm = 0;
  IDS.forEach(function (k) { var v = q.get(k); if (okId(v)) { o[k] = v; o[k + '_t'] = now; newIds++; } });
  q.forEach(function (v, k) { if (okUtm(k, v) && !(k in newUtm)) { newUtm[k] = v; nUtm++; } });
  if (nUtm) {
    Object.keys(o).forEach(function (k) { if (/^utm_/.test(k)) delete o[k]; });
    Object.keys(newUtm).forEach(function (k) { o[k] = newUtm[k]; });
  }
  if (newIds || nUtm || (!prev && external(d.referrer))) {
    o.lp = w.location.pathname;
    if (d.referrer) o.ref = d.referrer.slice(0, 200); else delete o.ref;
    o.t = now;
    d.cookie = K + '=' + encodeURIComponent(JSON.stringify(o)) + '; Max-Age=7776000' + SECURE;
  }
})(window, document);
