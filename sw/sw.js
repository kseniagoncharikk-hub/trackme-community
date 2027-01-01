// Service worker template. The build fills in CACHE_VERSION and PRECACHE
// (see serviceWorker() in vite.config.ts), so every build gets its own cache.
const CACHE = 'trackme-community-__CACHE_VERSION__'
const PRECACHE = __PRECACHE__

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('trackme-community-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  if (new URL(request.url).origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    // Pages of their own, not the app: kept out of the cached shell below.
    if (/^\/(privacy|terms)\/?$/.test(new URL(request.url).pathname)) return
    // Network first, so a fresh deploy shows up right away; the cached app
    // shell when offline. Every other route serves the same index.html.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            void caches.open(CACHE).then((cache) => cache.put('/', copy))
          }
          return response
        })
        .catch(() => caches.match('/', { ignoreVary: true }).then((cached) => cached ?? Response.error())),
    )
    return
  }

  // Built assets have content hashes in their names, so the cache never goes stale.
  // ignoreVary: servers send `Vary: Origin`, and module scripts carry an Origin
  // header the precache requests didn't, which would otherwise miss every time.
  event.respondWith(caches.match(request, { ignoreVary: true }).then((cached) => cached ?? fetch(request)))
})
