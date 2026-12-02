// ジャービスHUD専用 Service Worker
// スコープは /jarvis/ 配下。キャッシュするのはアプリの殻（index.html・マニフェスト・アイコン）のみ。
// GAS（script.google.com）をはじめ外部オリジンへのデータ取得リクエストには一切関与せず、
// 常にネットワークへ通す（respondWith を呼ばない）。KPIや件数が古くなる事故を防ぐための方針。
const CACHE = 'jarvis-hud-v1';
const ASSETS = [
  'index.html',
  'jarvis-manifest.webmanifest',
  'jarvis-icon.svg'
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

function isShellTarget(url) {
  if (url.origin !== self.location.origin) return false; // GAS等は素通し
  const p = url.pathname;
  return p.endsWith('/jarvis/') ||
    p.endsWith('/jarvis/index.html') ||
    p.endsWith('/jarvis/jarvis-manifest.webmanifest') ||
    p.endsWith('/jarvis/jarvis-icon.svg');
}

function isIndex(url) {
  const p = url.pathname;
  return p.endsWith('/jarvis/') || p.endsWith('/jarvis/index.html');
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !isShellTarget(url)) return; // それ以外は素通し
  if (isIndex(url)) {
    // HUD本体はネットワーク優先（常に最新を取得）、失敗時のみキャッシュ
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put('index.html', copy));
        return res;
      }).catch(() => caches.match('index.html', { ignoreSearch: true }))
    );
  } else {
    // アイコン・マニフェストはキャッシュ優先
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true })
        .then((hit) => hit || fetch(event.request))
    );
  }
});
