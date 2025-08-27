self.addEventListener('install', e => {
  e.waitUntil(caches.open('pwa-med-roster-v1').then(cache => cache.addAll([
    './','./index.html','./app.js','./scheduler.js','./manifest.webmanifest',
    './icons/icon-192.png','./icons/icon-512.png'
  ])));
});
self.addEventListener('activate', e => { self.clients.claim(); });
self.addEventListener('fetch', e => {
  e.respondWith(caches.match(e.request).then(res => res || fetch(e.request)));
});
