/* 离线缓存：只在 http(s) 下注册；file:// 打开时浏览器会忽略。
   策略：页面用「网络优先」，一联网就能拿到新版；其他资源「先用缓存、后台更新」。 */
const CACHE = 'fitplan-v3';
const ASSETS = [
  './',
  './index.html',
  './css/style.css',
  './js/version.js',
  './js/data.js',
  './js/bodymap.js',
  './js/poses.js',
  './js/share.js',
  './js/library.js',
  './js/eatout.js',
  './js/demo.js',
  './js/calc.js',
  './js/auth.js',
  './js/store.js',
  './js/recipes.js',
  './js/nutrition.js',
  './js/photos.js',
  './js/notify.js',
  './js/update.js',
  './js/charts.js',
  './js/app.js',
  './js/vision.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.svg'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(ASSETS.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isDoc(req) {
  return req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') >= 0;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  // 更新包不缓存，永远走网络
  if (/\/update\.json|\/web\.zip$/.test(req.url)) {
    e.respondWith(fetch(new Request(req.url, { cache: 'no-store' })).catch(() => new Response('', { status: 504 })));
    return;
  }

  if (isDoc(req)) {
    // 网络优先：拿到新版就用新版并写入缓存；断网时回退缓存
    e.respondWith(
      fetch(new Request(req.url, { cache: 'no-store' }))
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  // 静态资源：先用缓存立即返回，同时在后台更新，下次打开就是新版
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    })
  );
});
