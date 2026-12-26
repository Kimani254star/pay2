/* ACACI PAY - works offline: the app files and the libraries it loads from CDNs are saved on first visit.
   Supabase (your data) is never cached here. Pages are fetched fresh when online and served from the saved copy when offline.
   The cache prefix is "acaci-pay-" so it never clashes with other Acacia apps hosted on the same domain. */
var V = 'acaci-pay-v9';
var LOCAL = ["./", "index.html", "style.css", "script.js", "acaci-cloud.js", "acaci-bank.js", "acaci-login.js", "acaci-security.js", "acacia-home.js", "landing.html", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon-32.png"];
var CDN = ["https://cdn.tailwindcss.com", "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js", "https://fonts.googleapis.com/css2?family=Abril+Fatface&family=Bodoni+Moda:opsz,wght@6..96,400..700&family=Cinzel:wght@400..700&family=Cormorant+Garamond:wght@400..700&family=DM+Sans:wght@400..700&family=Figtree:wght@400..700&family=Fira+Code:wght@400..700&family=IBM+Plex+Mono:wght@400..700&family=IBM+Plex+Sans:wght@400..700&family=Inconsolata:wght@400..700&family=Inter:wght@400..700&family=JetBrains+Mono:wght@400..700&family=Lato:wght@400;700&family=Libre+Baskerville:wght@400;700&family=Lora:wght@400..700&family=Manrope:wght@400..700&family=Merriweather:wght@400;700&family=Montserrat:wght@400..700&family=Noto+Sans:wght@400..700&family=Noto+Serif:wght@400..700&family=Nunito:wght@400..700&family=Open+Sans:wght@400..700&family=Playfair+Display:wght@400..700&family=Poppins:wght@400..700&family=Quicksand:wght@400..700&family=Prata&family=Raleway:wght@400..700&family=Roboto+Mono:wght@400..700&family=Roboto:wght@400..700&family=Rubik:wght@400..700&family=Source+Code+Pro:wght@400..700&family=Source+Sans+3:wght@400..700&family=Space+Mono:wght@400;700&family=Spectral:wght@400..700&family=Ubuntu:wght@400..700&family=Work+Sans:wght@400..700&display=swap"];
var CDN_HOSTS = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'cdn.tailwindcss.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'unpkg.com'];
function save(c, u) { return fetch(u).then(function (r) { if (r && (r.ok || r.type === 'opaque')) return c.put(u, r); }).catch(function () {}); }
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(V).then(function (c) { return Promise.all(LOCAL.concat(CDN).map(function (u) { return save(c, u); })); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (k) { return Promise.all(k.filter(function (x) { return x.indexOf('acaci-pay-') === 0 && x !== V; }).map(function (x) { return caches.delete(x); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var r = e.request; if (r.method !== 'GET') return;
  var u = new URL(r.url);
  if (u.origin === self.location.origin) {
    e.respondWith(fetch(r).then(function (res) {
      if (res && res.ok && res.type === 'basic') { var cp = res.clone(); caches.open(V).then(function (c) { c.put(r, cp); }); }
      return res;
    }).catch(function () { return caches.match(r).then(function (m) { return m || caches.match('index.html'); }); }));
    return;
  }
  if (CDN_HOSTS.indexOf(u.hostname) >= 0) {   /* libraries and fonts: saved copy first, refreshed in the background */
    e.respondWith(caches.match(r).then(function (m) {
      var net = fetch(r).then(function (res) { if (res && (res.ok || res.type === 'opaque')) { var cp = res.clone(); caches.open(V).then(function (c) { c.put(r, cp); }); } return res; });
      return m || net;
    }));
  }
});
