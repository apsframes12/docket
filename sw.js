// Docket service worker: opens offline, shows reminder alerts.
const V = 'docket-v11';
const SHELL = ['./', 'index.html', 'css/docket.css', 'kit/hideaway.css', 'kit/hideaway.js', 'kit/config.js', 'kit/store.js', 'kit/google.js', 'kit/lock.js', 'kit/time.js', 'kit/docket-actions.js', 'kit/inbox.js', 'kit/closet-actions.js',
  'js/app.js', 'js/parse.js', 'js/smart.js', 'js/classroom.js', 'js/ics.js', 'js/icons.js', 'js/demo.js', 'js/push.js', 'js/assistant.js', 'icons/icon-192.png', 'manifest.webmanifest', 'kit/fonts/fraunces-latin-wght-normal.woff2', 'kit/fonts/fraunces-latin-wght-italic.woff2', 'kit/fonts/inter-tight-latin-wght-normal.woff2', 'kit/fonts/jetbrains-mono-latin-wght-normal.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // network first so updates show right away; cache when offline
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(V).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((ws) => { const w = ws.find((x) => x.url.includes('/docket/')); return w ? w.focus() : self.clients.openWindow(url); }));
});

// Reminders pushed by Avy's helper. The words arrive sealed; the key lives in this device's
// Hideaway database, so only this device can read them.
function idbGet(key) {
  return new Promise((res) => {
    const r = indexedDB.open('hideaway');
    r.onsuccess = () => { try { const q = r.result.transaction('meta').objectStore('meta').get(key); q.onsuccess = () => res(q.result); q.onerror = () => res(null); } catch { res(null); } };
    r.onerror = () => res(null);
  });
}
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let d = {}; try { d = e.data ? e.data.json() : {}; } catch {}
    let n = { title: 'Docket', body: 'You have a reminder. Open Docket to see it.' };
    try {
      const key = await idbGet('docket.pushkey');
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(d.iv) }, key, unb64(d.c));
      n = JSON.parse(new TextDecoder().decode(pt));
    } catch {}
    await self.registration.showNotification(n.title, { body: n.body, tag: d.t || undefined, icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: self.registration.scope + '#/today' } });
  })());
});
