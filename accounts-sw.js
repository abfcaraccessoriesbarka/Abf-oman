// Abu Fatima Accounts — minimal service worker.
// Purpose: make the accounts app installable (Chrome/Edge) and let the
// shell open if the network drops. It NEVER caches account entries or
// sync traffic: only the static shell files below are cached, and
// accounts.html is always fetched network-first so updates are never stale.
const CACHE = 'abf-accounts-shell-v1';
const SHELL = ['./accounts.html', './accounts.webmanifest', './accounts-icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('abf-accounts-') && k !== CACHE)
            .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  // Same origin only — Apps Script / Google sync calls are never touched.
  if (url.origin !== self.location.origin) return;
  const isShell =
    url.pathname.endsWith('/accounts.html') ||
    url.pathname.endsWith('/accounts.webmanifest') ||
    url.pathname.endsWith('/accounts-icon.svg');
  if (!isShell) return; // everything else (homepage, billing, ...) passes through

  // Network-first: always try the live file so the app/sync never go stale;
  // fall back to the cached shell only when offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
