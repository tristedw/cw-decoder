// Keeps the app working offline. The page itself is fetched fresh when
// there is a connection so updates show up, everything else is served from
// the cache once seen. Built assets have a hash in the name so they never go
// stale.
const CACHE = 'cw-decoder-v2';

self.addEventListener('install', (e) => {
  // the page lists its own scripts and styles, grab those too so it works
  // offline straight after the first visit
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      await c.addAll(['./', './manifest.webmanifest', './favicon.svg', './icon-192.png']);
      const page = await (await c.match('./')).text();
      const assets = [...page.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await c.addAll(assets);
      // the worklet and the fonts are only named inside the script and styles
      const more = new Set();
      for (const a of assets) {
        const text = await (await c.match(a)).text();
        // built files are named relative to the assets folder, processor-AbC123xy.js
        for (const m of text.matchAll(/[\w-]+-[\w-]{8}\.(?:js|woff2)/g)) more.add(`./assets/${m[0]}`);
      }
      // one odd match should not sink the whole install
      await Promise.all([...more].filter((a) => !assets.includes(a)).map((a) => c.add(a).catch(() => {})));
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
