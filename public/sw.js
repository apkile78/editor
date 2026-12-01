const CACHE_NAME = 'editor-shell-v26';
const scopeUrl = self.registration.scope;
const APP_INDEX = new URL('./index.html', scopeUrl).href;
const CORE_ASSETS = ['./', './index.html', './manifest.webmanifest', './icon.svg', './sw.js', './asset-manifest.json']
  .map((path) => new URL(path, scopeUrl).href);

async function precacheApplication() {
  const cache = await caches.open(CACHE_NAME);
  await cache.addAll(CORE_ASSETS);

  // Vite's build manifest lists entry chunks, imported chunks, CSS, worker
  // bundles, and emitted assets. Cache all of them for a dependable offline shell.
  try {
    const response = await fetch(new URL('./asset-manifest.json', scopeUrl));
    if (response.ok) {
      const manifest = await response.json();
      const urls = new Set();
      for (const entry of Object.values(manifest)) {
        if (entry.file) urls.add(entry.file);
        for (const path of [...(entry.css ?? []), ...(entry.assets ?? [])]) urls.add(path);
      }
      const absolute = [...urls].map((path) => new URL(path.replace(/^\//, ''), scopeUrl).href);
      if (absolute.length) await cache.addAll(absolute);
    }
  } catch {
    // The online app remains usable; core assets are still cached.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheApplication().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)));
      }
      return response;
    } catch {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        const appShell = await caches.match(APP_INDEX);
        if (appShell) return appShell;
      }
      return new Response('Offline resource unavailable.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
