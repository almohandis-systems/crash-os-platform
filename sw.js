// CRASH OS — service worker (shell cache + safe offline fallback)
//
// IMPORTANT: index.html ships an inline "cache cleaner" that deletes every
// Cache Storage entry whose name is not exactly the string below. The shell
// cache therefore has to keep this exact name or the app erases it on every
// page load, leaving nothing to serve when the network fails (which shows up
// in the browser as net::ERR_FAILED). Freshness is handled by the
// network-first document strategy, not by the cache name.
const CACHE_NAME = 'almohandis-os-v2026.09.26-hotfix';

const SHELL_URL = './index.html';
const SHELL_ROOT = './';
const SHELL_FILES = ['./', './index.html', './manifest.json', './manifest.webmanifest', './icon.svg'];

const OFFLINE_HTML = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<title>CRASH OS</title>'
  + '<style>body{background:#030712;color:#f8fafc;font-family:system-ui,sans-serif;margin:0;height:100vh;'
  + 'display:flex;align-items:center;justify-content:center;text-align:center;padding:24px}'
  + 'a{color:#f59e0b;font-weight:700}</style></head><body><div>'
  + '<h1>تعذر الاتصال</h1><p>النت واقع دلوقتي. جرّب تفتح المنيو تاني.</p>'
  + '<p><a href="./index.html">إعادة المحاولة</a></p></div></body></html>';

function offlineResponse() {
  return new Response(OFFLINE_HTML, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

function cacheShell() {
  return caches.open(CACHE_NAME).then(function (cache) {
    // Each file on its own: one missing file must never wipe the whole shell.
    return Promise.all(SHELL_FILES.map(function (url) {
      return cache.add(new Request(url, { cache: 'reload' })).catch(function () { return null; });
    }));
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    cacheShell().catch(function () { return null; }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      // Keep the app's whitelisted cache, drop only this app's older shell caches.
      return Promise.all(keys.filter(function (key) {
        return key !== CACHE_NAME && key.indexOf('crash-os-shell-') === 0;
      }).map(function (key) { return caches.delete(key); }));
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      return cacheShell().catch(function () { return null; });
    })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.action === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isDocument = request.mode === 'navigate' || request.destination === 'document';

  // Pages and the installed app's start URL (./index.html?menu=...):
  // network first, then the cached shell, and never an empty response.
  if (isDocument) {
    event.respondWith((async function () {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            return cache.put(SHELL_URL, copy);
          }).catch(function () { return null; });
        }
        return response;
      } catch (err) {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(SHELL_URL) || await cache.match(SHELL_ROOT);
        return cached || offlineResponse();
      }
    })());
    return;
  }

  // Never cache live/API/query responses; still answer instead of failing.
  if (url.pathname.indexOf('/api/') !== -1 || url.search) {
    event.respondWith(
      fetch(request).catch(async function () {
        const cached = await caches.match(request);
        return cached || new Response('', { status: 503, statusText: 'offline' });
      })
    );
    return;
  }

  // Static files: cache first, refresh in the background.
  event.respondWith((async function () {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) {
      fetch(request).then(function (response) {
        if (response && response.ok) return cache.put(request, response.clone());
        return null;
      }).catch(function () { return null; });
      return cached;
    }
    try {
      const response = await fetch(request);
      if (response && response.ok) {
        cache.put(request, response.clone()).catch(function () { return null; });
      }
      return response;
    } catch (err) {
      return offlineResponse();
    }
  })());
});
