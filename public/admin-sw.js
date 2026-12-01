// Service worker של אזור הניהול (/admin): התראות פוש על מכירות.
// אין כאן שמירה במטמון: הממשק תמיד טוען נתונים עדכניים מהשרת.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Chrome דורש מאזין fetch כדי להציע התקנה בחלק מהגרסאות; הוא לא משנה שום בקשה
self.addEventListener('fetch', () => {});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'CleanFry';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/admin-icon-192.png',
    badge: '/admin-icon-192.png',
    tag: data.tag,
    dir: 'rtl',
    lang: 'he',
    data: { url: data.url || '/admin' }
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/admin', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).pathname.startsWith('/admin')) {
        await client.focus();
        if ('navigate' in client) await client.navigate(url).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
