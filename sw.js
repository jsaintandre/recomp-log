// Keeps the tracker working with no signal. The page itself is fetched fresh
// from the network first, so a new version shows on the next launch. The cached
// copy is used when there is no signal, or when the network takes longer than
// a few seconds. Icons and fonts are served from the cache and refreshed in the
// background.
var APP_CACHE = 'recomp-app-v4';
var FONT_CACHE = 'recomp-fonts-v1';
var APP_FILES = ['./', './index.html', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];
var NETWORK_WAIT_MS = 3000;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(APP_CACHE).then(function (cache) {
      // cache: 'reload' skips the browser's HTTP cache, so a new install never stores an old copy.
      return cache.addAll(APP_FILES.map(function (u) { return new Request(u, { cache: 'reload' }); }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== APP_CACHE && k !== FONT_CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function networkFirst(request, key) {
  return caches.open(APP_CACHE).then(function (cache) {
    return new Promise(function (resolve) {
      var settled = false;
      function finish(res) { if (!settled && res) { settled = true; resolve(res); } }
      var timer = setTimeout(function () { cache.match(key).then(finish); }, NETWORK_WAIT_MS);
      fetch(request.url, { cache: 'no-store', credentials: 'same-origin' }).then(function (res) {
        if (res && res.ok) cache.put(key, res.clone());
        clearTimeout(timer);
        finish(res);
      }).catch(function () {
        clearTimeout(timer);
        cache.match(key).then(function (hit) { finish(hit || Response.error()); });
      });
    });
  });
}

function staleWhileRevalidate(cacheName, request) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request, { ignoreSearch: true }).then(function (hit) {
      var network = fetch(request).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || network;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin === self.location.origin) {
    var path = url.pathname.replace(/\/+$/, '/');
    if (req.mode === 'navigate' || /\/(index\.html)?$/.test(path)) {
      event.respondWith(networkFirst(req, './index.html'));
    } else {
      event.respondWith(staleWhileRevalidate(APP_CACHE, req));
    }
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(FONT_CACHE, req));
  }
});
