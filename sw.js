// Only generic notifications. Do not cache trips, credentials, chat text or profiles.
self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification('Malta Ride', {
    body: 'You have a new private message.',
    tag: 'ride-chat',
    icon: './icon.svg',
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = windows.find((w) => w.url.startsWith(scope));
    if (app) {
      await app.focus();
      app.postMessage('open-inbox');
    } else await self.clients.openWindow(new URL('./#/messages', scope).href);
  })());
});
