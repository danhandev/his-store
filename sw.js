/* 오프라인 동작: 첫 접속 때 전부 저장, 이후 와이파이 없이 실행 */
var CACHE = 'his-store-v12';
var FILES = [
  './', 'index.html', 'style.css?v=12', 'app.js?v=12', 'manifest.json',
  'img/apple.svg', 'img/grape.svg', 'img/pear.svg', 'img/tangerine.svg',
  'img/bells.png', 'img/jesus-store.png', 'img/icon-180.png', 'img/icon-512.png',
  'fonts/bagel.woff2', 'fonts/noto-500.woff2', 'fonts/noto-700.woff2', 'fonts/noto-900.woff2'
];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: false }).then(function (hit) {
    return hit || fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () { return caches.match('index.html'); });
  }));
});
