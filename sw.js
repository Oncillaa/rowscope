// Cache only the versioned static app shell. CSV inputs stay in tab memory.
const base = new URL('./', self.location.href);
const namespace = `rowscope@${base.pathname}:`;
const version = namespace + '0.1.0-r2';
const index = new URL('index.html', base).href;
const staticUrls = new Set([
  'index.html', 'src/style.css', 'src/app.js', 'src/csv.js', 'src/demo.js', 'src/i18n.js',
  'manifest.webmanifest', 'assets/mark.svg', 'assets/icon-192.png', 'assets/icon-512.png',
].map(path => new URL(path, base).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(
    [...staticUrls].map(url => new Request(url, { cache: 'reload', redirect: 'error' })),
  )));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(namespace) && key !== version).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // A controlled tab can request parent routes and remote files; ignore all of them.
  let target = url.href;
  if (request.mode === 'navigate' && url.href === base.href) target = index;
  if (!staticUrls.has(target)) return;
  event.respondWith(caches.open(version).then(cache => cache.match(target)).then(cached => cached || fetch(request)));
});
