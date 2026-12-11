// ひすプロ「見積書作成」専用 Service Worker
// 対象は見積書作成(mitsumori)とそのPWAアセットのみ。他ページには関与しない。
const CACHE = 'hisupro-mitsumori-v1';
const ASSETS = [
  'mitsumori.html',
  'mitsumori-manifest.webmanifest',
  'mitsumori-icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith('hisupro-mitsumori-') && k !== CACHE)
            .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isTarget(url) {
  if (url.origin !== self.location.origin) return false;
  const p = url.pathname;
  return p.endsWith('/tools/mitsumori.html') ||
    p.endsWith('/tools/mitsumori-manifest.webmanifest') ||
    p.endsWith('/tools/mitsumori-icon.svg');
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !isTarget(url)) return;
  if (url.pathname.endsWith('/tools/mitsumori.html')) {
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put('mitsumori.html', copy));
        return res;
      }).catch(() => caches.match('mitsumori.html', { ignoreSearch: true }))
    );
  } else {
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true })
        .then((hit) => hit || fetch(event.request))
    );
  }
});
