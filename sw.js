// Держит копию сайта на телефоне, чтобы приложение открывалось и без сети.
// Сами записи сюда не попадают: ими занимается js/github.js.
const CACHE = 'dengi-1';
const FILES = [
  './',
  'css/style.css',
  'js/app.js',
  'js/github.js',
  'js/icons.js',
  'js/sample.js',
  'js/util.js',
  'fonts/onest-cyrillic.woff2',
  'fonts/onest-latin.woff2',
  'fonts/onest-latin-ext.woff2',
  'fonts/sofia-cyrillic.woff2',
  'fonts/sofia-latin.woff2',
  'icons/icon.svg',
  'icons/icon-192.png',
  'manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((all) => Promise.all(all.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Сначала сеть, чтобы обновления приходили сразу; если она молчит три секунды, берём копию.
async function answer(request) {
  const cache = await caches.open(CACHE);
  const fresh = fetch(request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) cache.put(request, res.clone());
    return res;
  });
  const copy = await cache.match(request, { ignoreSearch: true });
  if (!copy) return fresh;
  const wait = new Promise((done) => setTimeout(done, 3000, copy));
  return Promise.race([fresh.catch(() => copy), wait]);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === 'GET' && url.origin === location.origin) e.respondWith(answer(e.request));
});
