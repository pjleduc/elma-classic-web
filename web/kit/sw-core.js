/* Arcade launcher service worker core (classic script; used via importScripts from a game's sw.js).
 *
 *   importScripts('./kit/sw-core.js');
 *   ArcadeSW({ id: 'mario64', build: '__BUILD__', shell: [...], static: [...] });
 *
 * - `build` versions the caches. tools/build-dist.mjs replaces '__BUILD__' with a content hash on every
 *   build, so a deploy can never be served stale. In dev it stays literal ('__BUILD__') and caching is
 *   effectively network-first for the shell anyway.
 * - shell   : network-first (4 s timeout) -> cache fallback. The small launcher files.
 * - static  : cache-first. Icons / art.
 * - engine/ : cache-first, cached the first time it is fetched (plus engine/precache.json if present,
 *             a JSON array of paths relative to engine/, which is fetched at install so the very first
 *             visit already makes the game available offline). Wasm and data never change per build.
 * - Every response handed back is re-wrapped with COOP/COEP/CORP, otherwise the page would lose
 *   cross-origin isolation (SharedArrayBuffer) when served from the cache or by a host that cannot
 *   send the headers.
 * - No skipWaiting on install: the page asks for it on its next launch, never mid-game.
 */
'use strict';

self.ArcadeSW = function ArcadeSW(opts) {
  const SCOPE = self.registration.scope; // always ends with '/'
  const abs = (rel) => new URL(rel, SCOPE).pathname;
  const PREFIX = 'arcade-' + opts.id + '-';
  const CACHE = PREFIX + opts.build;
  const SHELL = new Set((opts.shell || []).map(abs));
  const STATIC = new Set((opts.static || []).map(abs));
  const ENGINE_DIR = abs('engine/');
  const INDEX = abs('index.html');
  const ROOT = abs('./');

  const ISOLATION = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };

  function isolate(resp) {
    if (!resp || resp.type === 'opaque' || resp.type === 'opaqueredirect' || resp.type === 'error' || resp.status === 0) return resp;
    const headers = new Headers(resp.headers);
    for (const [k, v] of Object.entries(ISOLATION)) headers.set(k, v);
    const bodyless = resp.status === 204 || resp.status === 205 || resp.status === 304;
    return new Response(bodyless ? null : resp.body, { status: resp.status, statusText: resp.statusText, headers });
  }

  const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });

  self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      const must = [INDEX, ...SHELL, ...STATIC];
      await Promise.all([...new Set(must)].map(async (url) => {
        const r = await fetch(new Request(url, { cache: 'reload' }));
        if (!r.ok) throw new Error('precache ' + url + ' -> HTTP ' + r.status);
        await cache.put(url, r);
      }));
      // optional engine precache list (never fails the install)
      try {
        const r = await fetch(new Request(ENGINE_DIR + 'precache.json', { cache: 'reload' }));
        if (r.ok) {
          const list = await r.json();
          for (const rel of Array.isArray(list) ? list : []) {
            try {
              const u = ENGINE_DIR + String(rel).replace(/^\/+/, '');
              const e = await fetch(new Request(u, { cache: 'reload' }));
              if (e.ok) await cache.put(u, e);
            } catch { /* fetched lazily later */ }
          }
        }
      } catch { /* no engine yet */ }
    })());
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
      for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })());
  });

  self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  });

  async function navigate(request) {
    const cache = await caches.open(CACHE);
    try {
      const resp = await withTimeout(fetch(request), 4000);
      const path = new URL(request.url).pathname;
      if (resp.ok && (path === ROOT || path === INDEX)) cache.put(INDEX, resp.clone());
      return isolate(resp);
    } catch {
      const cached = await cache.match(INDEX, { ignoreVary: true, ignoreSearch: true });
      return cached ? isolate(cached) : Response.error();
    }
  }
  // optional = a probe that may legitimately not exist (engine.json before an engine is dropped in): answer 404
  // instead of a network error so the page's own fetch() sees a plain "not found" (WebKit reports errors loudly).
  async function networkFirst(request, path, optional) {
    const cache = await caches.open(CACHE);
    try {
      const resp = await withTimeout(fetch(request), 4000);
      if (resp.ok) cache.put(path, resp.clone());
      return isolate(resp);
    } catch {
      const cached = await cache.match(path, { ignoreVary: true });
      if (cached) return isolate(cached);
      return optional ? new Response('', { status: 404, statusText: 'Not cached' }) : Response.error();
    }
  }
  async function cacheFirst(request, path) {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(path, { ignoreVary: true });
    if (cached) return isolate(cached);
    const resp = await fetch(request);
    if (resp.ok && resp.status === 200) cache.put(path, resp.clone());
    return isolate(resp);
  }

  self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (request.headers.has('range')) return;
    if (request.mode === 'navigate') { event.respondWith(navigate(request)); return; }
    const path = url.pathname;
    if (path === abs('sw.js')) return; // let the browser do its own update check
    if (path === ENGINE_DIR + 'engine.json' || path === ENGINE_DIR + 'precache.json') { event.respondWith(networkFirst(request, path, true)); return; }
    if (path.startsWith(ENGINE_DIR)) { event.respondWith(cacheFirst(request, path)); return; }
    if (STATIC.has(path)) { event.respondWith(cacheFirst(request, path)); return; }
    if (SHELL.has(path)) { event.respondWith(networkFirst(request, path)); return; }
    // anything else same-origin: pass through, but keep isolation headers
    event.respondWith(fetch(request).then(isolate, () => Response.error()));
  });
};
