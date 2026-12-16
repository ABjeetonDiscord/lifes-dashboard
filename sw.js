/* Life's Dashboard — service worker
 * - App shell: network-first (so new builds show up) with cache fallback → works offline.
 * - Same-origin static assets (hashed JS/CSS, icons, manifest): cache-first, then cached on fetch.
 * - /api/* is never cached (sync must always reach the server).
 * - Cross-origin fonts: stale-while-revalidate.
 * All data lives in localStorage, so the app is fully usable offline once loaded.
 */
const VERSION = 'ld-v3'
const SHELL_CACHE = `${VERSION}-shell`
const ASSET_CACHE = `${VERSION}-assets`
const FONT_CACHE = `${VERSION}-fonts`

const SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE)
    // Cache each URL individually so one failure doesn't abort the install
    await Promise.all(SHELL_URLS.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }))
        if (res && res.ok) await cache.put(url, res)
      } catch { /* offline during install — runtime caching will fill in */ }
    }))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(
      keys.filter((k) => !k.startsWith(VERSION))
        .map((k) => caches.delete(k))
    )
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.disable() } catch { /* ignore */ }
    }
    await self.clients.claim()
  })())
})

async function networkFirstShell(request) {
  const cache = await caches.open(SHELL_CACHE)
  try {
    // cache:'reload' also bypasses the browser's HTTP cache, so a refresh
    // always sees the newest published build instead of a stale index.html.
    const fresh = await fetch(new Request(request, { cache: 'reload' }))
    if (fresh && fresh.ok) cache.put('./index.html', fresh.clone())
    return fresh
  } catch {
    return (
      (await cache.match(request, { ignoreSearch: true })) ||
      (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      new Response('Offline — open Life\'s Dashboard once while online to cache it.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    )
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE)
  const cached = await cache.match(request, { ignoreSearch: true })
  if (cached) return cached
  const fresh = await fetch(request)
  if (fresh && (fresh.ok || fresh.type === 'opaque')) cache.put(request, fresh.clone())
  return fresh
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(FONT_CACHE)
  const cached = await cache.match(request)
  const network = fetch(request).then((res) => {
    if (res && (res.ok || res.type === 'opaque')) cache.put(request, res.clone())
    return res
  }).catch(() => null)
  return cached || (await network) || Response.error()
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return

  // Sync / API traffic must always hit the network (never cached)
  if (/(^|\/)api\//.test(url.pathname)) return

  // Navigations (app shell) → network first, fall back to cached shell
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstShell(request))
    return
  }

  // Same-origin static assets and API-less files → cache first
  if (url.origin === self.location.origin) {
    event.respondWith(cacheFirst(request))
    return
  }

  // Cross-origin fonts (Google Fonts) → stale-while-revalidate
  if (/fonts\.(googleapis|gstatic)\.com$/i.test(url.hostname)) {
    event.respondWith(staleWhileRevalidate(request))
    return
  }

  // Any other cross-origin request (OMDB, Open Library, favicons…) → network only
})

// Let the page trigger an immediate update when a new SW is waiting
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING' || event.data === 'LD_REFRESH') self.skipWaiting()
})
