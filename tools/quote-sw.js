// ひすプロ「見積もり計算」専用 Service Worker
// スコープは /tools/ になるが、対象は見積もり計算(quote)とそのPWAアセットのみ。
// 他のツールページ(sehaba.html 等)への通信には一切関与しない
// （対象外リクエストでは respondWith を呼ばず、ブラウザの通常動作に任せる）。
const CACHE = 'hisupro-quote-v4';
const ASSETS = [
  'quote.html',
  'quote-manifest.webmanifest',
  'quote-icon.svg',
  'hisupro-seal.svg'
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isQuoteTarget(url) {
  if (url.origin !== self.location.origin) return false;
  const p = url.pathname;
  return p.endsWith('/tools/quote.html') ||
    p.endsWith('/tools/quote-manifest.webmanifest') ||
    p.endsWith('/tools/quote-icon.svg') ||
    p.endsWith('/tools/hisupro-seal.svg');
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !isQuoteTarget(url)) return; // それ以外は素通し
  if (url.pathname.endsWith('/tools/quote.html')) {
    // ページ本体はネットワーク優先（常に最新を取得）、失敗時のみキャッシュ
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put('quote.html', copy));
        return res;
      }).catch(() => caches.match('quote.html', { ignoreSearch: true }))
    );
  } else {
    // アイコン・マニフェストはキャッシュ優先
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true })
        .then((hit) => hit || fetch(event.request))
    );
  }
});
