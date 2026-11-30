/*
 * Orbit preview service worker.
 * Serves project files from IndexedDB under /__preview__/ so relative URLs
 * (scripts, styles, assets, ES modules and WASM) behave like a small static server.
 */
'use strict';

const DB_NAME = 'orbit-workspace-v1';
const DB_VERSION = 1;
const SCOPE_PATH = new URL('./', self.location.href).pathname;
const PREVIEW_PREFIX = `${SCOPE_PATH}__preview__/`;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('index')) db.createObjectStore('index', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readProjectFile(path) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('files', 'readonly').objectStore('files').get(path);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

function contentType(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  const types = {
    html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
    js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', cjs: 'text/javascript; charset=utf-8',
    css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', map: 'application/json; charset=utf-8',
    wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', avif: 'image/avif', bmp: 'image/bmp',
    txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', xml: 'application/xml; charset=utf-8',
    pdf: 'application/pdf', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
    glsl: 'text/plain; charset=utf-8', vert: 'text/plain; charset=utf-8', frag: 'text/plain; charset=utf-8',
    py: 'text/plain; charset=utf-8', sh: 'text/plain; charset=utf-8', yml: 'text/plain; charset=utf-8', yaml: 'text/plain; charset=utf-8',
    toml: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8'
  };
  return types[ext] || 'application/octet-stream';
}

function safeProjectPath(encodedPath) {
  let decoded;
  try { decoded = decodeURIComponent(encodedPath); } catch { return null; }
  const normalized = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter((part) => part && part !== '.');
  if (!parts.length || parts.some((part) => part === '..' || part.includes('\0'))) return null;
  return parts.join('/');
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (!url.pathname.startsWith(PREVIEW_PREFIX)) return;
  if (event.request.method !== 'GET' && event.request.method !== 'HEAD') return;

  event.respondWith((async () => {
    const relativeEncoded = url.pathname.slice(PREVIEW_PREFIX.length);
    const path = safeProjectPath(relativeEncoded || 'index.html');
    if (!path) return new Response('Invalid project path.', { status: 400 });

    try {
      const record = await readProjectFile(path);
      if (!record) {
        return new Response(`Orbit preview could not find: ${path}\n\nCheck the entry path and project file tree.`, {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }

      const bytes = record.data instanceof Uint8Array ? record.data : new Uint8Array(record.data);
      const headers = new Headers({
        'Content-Type': contentType(path),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin'
      });

      // A short-lived, virtual static server. Project source is not written to the site's actual URL space.
      if (event.request.method === 'HEAD') return new Response(null, { status: 200, headers });
      return new Response(bytes, { status: 200, headers });
    } catch (error) {
      return new Response(`Preview storage error: ${error.message}`, {
        status: 500,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }
  })());
});
