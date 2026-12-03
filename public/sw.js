// Network-first PWA service worker for BTC Cycle Advisor static shell only.
// Strictly bypasses all Supabase, Edge Functions, auth, and live market APIs.
const CACHE_NAME = 'btc-advisor-shell-v48';
const BYPASS_HOSTS = [
  'supabase.co',
  'coingecko.com',
  'llama.fi',
  'binance.com',
  'coinbase.com',
  'yahoo.com',
  'alternative.me',
  'blockchain.info',
  'mempool.space',
  'telegram.org',
  'generativelanguage.googleapis.com',
  'venice.ai',
  'openrouter.ai',
];

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS_HOSTS.some((h) => url.hostname.includes(h))) return;
  if (url.pathname.startsWith('/functions/') || url.pathname.startsWith('/rest/') || url.pathname.startsWith('/auth/')) {
    return;
  }

  // Network-first strategy: always prefer fresh HTML/JS/CSS; fallback to shell cache only if offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && (req.destination === 'document' || req.destination === 'style' || req.destination === 'image' || req.destination === 'font')) {
          const clone = res.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        return cached || Response.error();
      }),
  );
});
