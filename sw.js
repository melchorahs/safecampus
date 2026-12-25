// Bump this number whenever you want to force every device to drop its old cache.
const CACHE_NAME = 'safecampus-cache-v11';
// Relative paths so it works from a sub-folder like zarcheus.github.io/safecampus/
const ASSETS_TO_CACHE = ['./', './index.html', './manifest.json', './logo.png', './icon-192.png', './icon-maskable-192.png', './badge.png'];
const PAGE_TIMEOUT_MS = 4000; // on slow signal, fall back to the saved page after 4s

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // cache: 'reload' skips the browser's HTTP cache so we never save a stale copy
      // one missing file must not break the whole install, so add them individually
      .then((cache) => Promise.allSettled(ASSETS_TO_CACHE.map((u) => cache.add(new Request(u, { cache: 'reload' })))))
      .then(() => self.skipWaiting()) // new version takes over right away
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function saveCopy(request, response) {
  if (response && response.ok) {
    const copy = response.clone();
    caches.open(CACHE_NAME).then((c) => c.put(request, copy));
  }
}

// Pages: network first (so updates reach everyone), saved copy when offline or very slow.
function networkFirst(request) {
  return new Promise((resolve) => {
    const timer = setTimeout(async () => {
      const cached = await caches.match(request, { ignoreSearch: true });
      if (cached) resolve(cached);
    }, PAGE_TIMEOUT_MS);

    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        saveCopy(request, res);
        resolve(res);
      })
      .catch(async () => {
        clearTimeout(timer);
        const cached = (await caches.match(request, { ignoreSearch: true })) || (await caches.match('./index.html'));
        resolve(cached || Response.error());
      });
  });
}

// Same-site files (manifest, icons): show the saved one instantly, refresh it in the background.
async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((res) => { saveCopy(request, res); return res; })
    .catch(() => null);
  return cached || (await network) || Response.error();
}

// Versioned Firebase scripts never change, so keep them for true offline use.
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  saveCopy(request, res);
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req));
  } else if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(req));
  } else if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    event.respondWith(cacheFirst(req));
  }
  // Everything else (Firestore live data, etc.) goes straight to the network untouched.
});

// ---------- phone alerts (sent by the school's notification helper) ----------
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (e) { /* not ours */ }
  const d = (payload && payload.data) || (payload && payload.notification) || {};
  const drill = d.kind === 'drill';
  event.waitUntil(self.registration.showNotification(String(d.title || 'SafeCampus').slice(0, 80), {
    body: String(d.body || '').slice(0, 200),
    icon: './icon-192.png',
    badge: './badge.png',
    tag: String(d.tag || 'safecampus').slice(0, 80),
    renotify: drill,
    requireInteraction: drill,
    vibrate: drill ? [500, 200, 500, 200, 500] : [200, 100, 200],
    data: { url: String(d.url || './') },
  }));
});

// tapping an alert opens SafeCampus at the right tab
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  let url = new URL((event.notification.data && event.notification.data.url) || './', scope);
  if (!url.href.startsWith(scope)) url = new URL('./', scope); // only ever this site
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const open = list.find((c) => c.url.startsWith(scope));
    if (open) { open.postMessage({ scOpen: url.hash }); return open.focus(); }
    return self.clients.openWindow(url.href);
  }));
});
