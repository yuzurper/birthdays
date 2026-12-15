// Shows the birthday notifications, and keeps a copy of the page for offline use.
const CACHE = 'birthdays';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let msg = {};
  try { msg = e.data.json(); } catch (err) {}
  e.waitUntil(self.registration.showNotification(msg.title || 'Birthday today', {
    body: msg.body || '', tag: msg.tag, icon: 'icon-192.png'
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(open =>
    open.length ? open[0].focus() : self.clients.openWindow('./')));
});

// Network first, so a new version shows on the next open.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = url.origin + url.pathname;
  e.respondWith(fetch(key, { cache: 'no-cache' }).then(res => {
    if (res.ok) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(key, copy)));
    }
    return res;
  }).catch(async () => (await caches.match(key)) || Response.error()));
});
