// src/worker-lib.mjs
var HOST = "mgiheatingandair.com";
var VENDOR = "https://static.servicetitan.com/marketing-ads/dni.js";
var EXCLUDED = /^\/(?:privacy-choices(?:\/|$)|schedule-service|connection-cash)/;
var EARLY_START = "(function(w,d){var K='mgi_click';function refused(){try{return w.navigator.globalPrivacyControl===true||w.localStorage.getItem('mgi-optional-tracking')==='off'||w.localStorage.getItem('mgi-lp-call-measurement-v1')==='denied';}catch(e){return true;}}function clearClick(){try{if(/(?:^|;\\s*)mgi_click=/.test(d.cookie))d.cookie=K+'=; Max-Age=0; Path=/; SameSite=Lax; Secure';}catch(e){}}function keep(k,v){return typeof v==='string'&&v.length>0&&v.length<=200&&(k==='gclid'||k==='gbraid'||k==='wbraid'||/^utm_[a-z_]{1,20}$/.test(k));}function persistClick(){try{var q=w.location.search.replace(/^\\?/,''),o={},n=0,a=q?q.split('&'):[],i,kv,k,v;for(i=0;i<a.length;i++){kv=a[i].split('=');try{k=decodeURIComponent(kv[0]);v=decodeURIComponent(kv[1]||'');}catch(e){continue;}if(keep(k,v)&&!o.hasOwnProperty(k)){o[k]=v;n++;}}if(n){d.cookie=K+'='+encodeURIComponent(JSON.stringify(o))+'; Max-Age=7776000; Path=/; SameSite=Lax; Secure';return;}var m=d.cookie.match(/(?:^|;\\s*)mgi_click=([^;]*)/);if(!m)return;var c=JSON.parse(decodeURIComponent(m[1])),p={},z=0;if(!c||typeof c!=='object')return;for(k in c){if(c.hasOwnProperty(k)&&keep(k,c[k])){p[k]=c[k];z++;}}if(z&&w.sessionStorage.getItem('st-dni-parameters')===null)w.sessionStorage.setItem('st-dni-parameters',JSON.stringify(p));}catch(e){}}if(refused()){clearClick();return;}if(w.__mgiStDniStarted)return;w.__mgiStDniStarted=true;w.__mgiStDniEarly=true;persistClick();w.ServiceTitanDniObject='dni';w.dni=w.dni||function(){(w.dni.q=w.dni.q||[]).push(arguments);};w.dni.l=1*new Date();var s=d.createElement('script');s.async=true;s.src='" + VENDOR + "';s.setAttribute('data-mgi-dni-early','');var f=d.getElementsByTagName('script')[0];if(f&&f.parentNode){f.parentNode.insertBefore(s,f);}else{(d.head||d.documentElement).appendChild(s);}w.dni('init','722234149',{webformsTrackingEnabled:false});if(d.readyState==='loading'){d.addEventListener('DOMContentLoaded',function(){w.dni('load');},false);}else{w.dni('load');}w.addEventListener('storage',function(){if(refused()){clearClick();w.location.reload();}});})(window,document);";
function earlyStartTag() {
  return "<script data-mgi-dni-early-start>" + EARLY_START + "<\/script>";
}
function usVisitor(request) {
  return new URL(request.url).hostname === HOST && request.cf?.country === "US";
}
function eligible(request) {
  const url = new URL(request.url);
  return url.protocol === "https:" && url.hostname === HOST && request.method === "GET" && !EXCLUDED.test(url.pathname) && usVisitor(request) && request.headers.get("sec-gpc") !== "1";
}
async function page(request, env) {
  if (!eligible(request)) return env.ASSETS.fetch(request);
  const headers = new Headers(request.headers);
  headers.delete("if-none-match");
  headers.delete("if-modified-since");
  const response = await env.ASSETS.fetch(new Request(request.url, { method: "GET", headers, redirect: "manual" }));
  if (response.status !== 200 || !response.headers.get("content-type")?.includes("text/html")) return response;
  const out = new Headers(response.headers);
  for (const name of ["Cache-Control", "CDN-Cache-Control", "Cloudflare-CDN-Cache-Control"]) out.set(name, "private, no-store, max-age=0");
  out.delete("ETag");
  out.delete("Content-Length");
  out.delete("Last-Modified");
  const uncached = new Response(response.body, { status: 200, headers: out });
  return new HTMLRewriter().on("head", { element(head) {
    head.prepend(earlyStartTag(), { html: true });
  } }).transform(uncached);
}
function region(request) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
    "CDN-Cache-Control": "no-store",
    "Cloudflare-CDN-Cache-Control": "no-store",
    "Pragma": "no-cache",
    "Expires": "0",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin"
  };
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
  }
  const coloradoDefault = usVisitor(request);
  return new Response(request.method === "HEAD" ? null : JSON.stringify({ coloradoDefault }), { headers });
}
// Connection Cash referral form. Proxies same-origin /api/referral/* to the referral Worker
// through the REFERRAL_BACKEND service binding. The backend checks Turnstile, origin and limits.
const REFERRAL_ORIGIN = "https://mgiheatingandair.com";
function referralFail(status = 403) {
  return Response.json({ ok: false, message: "We could not send your referral. Please try again or call MGI." }, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}
async function referral(request, env) {
  const url = new URL(request.url);
  if (url.origin !== REFERRAL_ORIGIN || !env.REFERRAL_BACKEND) return referralFail();
  const action = url.pathname.slice("/api/referral".length);
  if (!["/session", "/config", "/submit"].includes(action)) return referralFail(404);
  if (action === "/submit" ? request.method !== "POST" : request.method !== "GET") return referralFail(405);
  const origin = request.headers.get("Origin");
  if (action === "/submit" && origin !== REFERRAL_ORIGIN || origin && origin !== REFERRAL_ORIGIN) return referralFail();
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return referralFail();
  const headers = new Headers({ "Origin": REFERRAL_ORIGIN, "CF-Connecting-IP": ip });
  if (request.headers.get("Content-Type")) headers.set("Content-Type", request.headers.get("Content-Type"));
  if (request.headers.get("Content-Length")) headers.set("Content-Length", request.headers.get("Content-Length"));
  try {
    const response = await env.REFERRAL_BACKEND.fetch(new Request("https://referral.internal" + action, { method: request.method, headers, body: request.method === "POST" ? request.body : void 0 }));
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "private, no-store");
    result.headers.set("X-Robots-Tag", "noindex, nofollow");
    return result;
  } catch {
    console.warn(JSON.stringify({ reason: "referral_backend_unavailable", reference: crypto.randomUUID() }));
    return referralFail(503);
  }
}
function handle(request, env) {
  const url = new URL(request.url);
  if (/^\/api\/measurement-region\/?$/.test(url.pathname)) return region(request);
  if (url.pathname.startsWith("/api/referral/")) return referral(request, env);
  return page(request, env);
}

// public/_worker.js
var worker_default = { fetch: (request, env) => handle(request, env) };
export {
  worker_default as default
};
