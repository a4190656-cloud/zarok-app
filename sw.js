/* זרוק — service worker: offline app shell + notification clicks */
var CACHE = 'zarok-v1.0.1';
var SHELL = ['./', 'css/app.css', 'js/parser.js', 'js/app.js', 'manifest.webmanifest', 'fonts/heebo-hebrew.woff2', 'fonts/heebo-latin.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/badge-96.png', 'icons/favicon.svg', 'icons/favicon-32.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) { return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    // network first for the page (fresh updates), cache fallback offline; keeps share-target query strings working
    e.respondWith(fetch(req).then(function (r) { var cp = r.clone(); if (r.ok && !r.redirected && new URL(req.url).pathname === new URL('./', location).pathname) caches.open(CACHE).then(function (c) { c.put('./', cp); }); return r; })
      .catch(function () { return caches.match('./'); }));
    return;
  }
  e.respondWith(caches.match(req).then(function (hit) {
    var net = fetch(req).then(function (r) { if (r.ok) { var cp = r.clone(); caches.open(CACHE).then(function (c) { c.put(req, cp); }); } return r; }).catch(function () { return hit; });
    return hit || net;
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var id = e.notification.data && e.notification.data.id;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) { if ('focus' in list[i]) { list[i].postMessage({ open: id }); return list[i].focus(); } }
    return self.clients.openWindow('./' + (id ? '?open=' + encodeURIComponent(id) : ''));
  }));
});
