// Demo copy of the live site's mgi_click capture (public/_worker.js early start), extended for the
// booking widget: adds fbclid, msclkid, landing path, referrer and time. Same opt-out rules as live:
// Global Privacy Control or localStorage 'mgi-optional-tracking' = 'off' clears and blocks it.
(function (w, d) {
  var K = 'mgi_click';
  function refused() {
    try { return w.navigator.globalPrivacyControl === true || w.localStorage.getItem('mgi-optional-tracking') === 'off'; } catch (e) { return true; }
  }
  function clear() { d.cookie = K + '=; Max-Age=0; Path=/; SameSite=Lax; Secure'; }
  function keep(k, v) {
    return typeof v === 'string' && v.length > 0 && v.length <= 200 &&
      (/^(gclid|gbraid|wbraid|fbclid|msclkid)$/.test(k) || /^utm_(source|medium|campaign|term|content|id)$/.test(k));
  }
  function external(ref) { try { return ref && new URL(ref).hostname !== w.location.hostname; } catch (e) { return false; } }
  w.mgiClick = { refused: refused, clear: clear };
  if (refused()) { clear(); return; }
  var q = new URLSearchParams(w.location.search), o = {}, n = 0;
  q.forEach(function (v, k) { if (keep(k, v) && !(k in o)) { o[k] = v; n++; } });
  var has = /(?:^|;\s*)mgi_click=/.test(d.cookie);
  if (n || (!has && external(d.referrer))) {
    o.lp = w.location.pathname;
    if (d.referrer) o.ref = d.referrer.slice(0, 200);
    o.t = Date.now();
    d.cookie = K + '=' + encodeURIComponent(JSON.stringify(o)) + '; Max-Age=7776000; Path=/; SameSite=Lax; Secure';
  }
})(window, document);
