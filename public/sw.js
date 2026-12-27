const CACHE_NAME = 'munim-shell-v4'
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/mic.js',
  '/phone.js',
  '/request.js',
  '/history.js',
  '/languages.js',
  '/i18n.js',
  '/manifest.webmanifest',
  '/icon.svg',
  '/microphone.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png'
]

function isCacheable(pathname) {
  return SHELL_ASSETS.includes(pathname) || /^\/locales\/[a-z]{2}\.json$/.test(pathname)
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('munim-shell-') && k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (!isCacheable(url.pathname)) {
    if (url.pathname === '/config' || url.pathname === '/health') {
      event.respondWith(fetch(request).catch(() => new Response(
        JSON.stringify({ error: 'You are offline. Reconnect to use live voice and vendor negotiation.' }),
        { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      )))
    }
    return
  }

  // Network-first for static shell and lazy-cached locale JSON files
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME)
    try {
      const response = await fetch(request)
      if (response.ok) await cache.put(url.pathname, response.clone())
      return response
    } catch {
      return (await cache.match(url.pathname)) || (request.mode === 'navigate' ? await cache.match('/index.html') : null) || Response.error()
    }
  })())
})
