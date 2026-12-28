'use strict';
// Only for alerts: this worker keeps nothing in cache and never touches the pages. The wake-up message carries no text:
// the message itself is read from this site, with the user's own session.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) =>
  e.waitUntil(
    (async () => {
      let text = 'You have a new alert.';
      let link = '/app/alerts';
      try {
        const r = await fetch('/api/notices', { credentials: 'same-origin' });
        if (r.ok) {
          const n = (await r.json()).notices[0];
          if (n) {
            text = n.text;
            link = n.link || link;
          }
        }
      } catch {
        /* the plain text above */
      }
      await self.registration.showNotification('Fort Wallet', {
        body: text,
        icon: '/img/app-192.png',
        badge: '/img/app-192.png',
        data: { link },
      });
    })()
  )
);
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const l = (e.notification.data || {}).link;
  const url = new URL(typeof l === 'string' && /^\/app(\/|\?|$)/.test(l) ? l : '/app/alerts', self.location.origin).href;
  e.waitUntil(self.clients.openWindow(url));
});
