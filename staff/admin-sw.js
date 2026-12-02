// タバコ買い出し「管理画面」専用 Service Worker
// スコープは /staff/ になるが、対象は管理画面(admin)とそのPWAアセットのみ。
// スタッフ用ページ(tabako.html)や GAS(script.google.com)への通信には一切関与しない
// （対象外リクエストでは respondWith を呼ばず、ブラウザの通常動作に任せる）。
const CACHE = 'tabako-admin-v3';
const ASSETS = [
  'admin.html',
  'admin-manifest.webmanifest',
  'admin-icon.svg'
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

function isAdminTarget(url) {
  if (url.origin !== self.location.origin) return false;
  const p = url.pathname;
  return p.endsWith('/staff/admin.html') ||
    p.endsWith('/staff/admin-manifest.webmanifest') ||
    p.endsWith('/staff/admin-icon.svg');
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || !isAdminTarget(url)) return; // それ以外は素通し
  if (url.pathname.endsWith('/staff/admin.html')) {
    // 管理ページはネットワーク優先（常に最新を取得）、失敗時のみキャッシュ
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put('admin.html', copy));
        return res;
      }).catch(() => caches.match('admin.html', { ignoreSearch: true }))
    );
  } else {
    // アイコン・マニフェストはキャッシュ優先
    event.respondWith(
      caches.match(event.request, { ignoreSearch: true })
        .then((hit) => hit || fetch(event.request))
    );
  }
});

// Web Push：新しい買い出し依頼が来たら通知を表示する
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { /* 本文なしでも通知は出す */ }
  const title = data.title || '買い出し依頼';
  const options = {
    body: data.body || '新しいリクエストが届きました',
    icon: 'admin-icon.svg',
    badge: 'admin-icon.svg',
    tag: 'tabako-request',
    data: { url: (data && data.url) || 'admin.html' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// 通知タップ：開いている管理画面があれば前面へ、無ければ新しく開く
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || 'admin.html';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.indexOf('admin.html') !== -1 && 'focus' in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return undefined;
    })
  );
});
