self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Komu Forum',
    body: 'You have a new update.',
    url: '/dashboard',
    tag: 'forum-push',
    soundId: 'forum-chime',
    requireInteraction: false,
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    }
  } catch {
    try {
      if (event.data) {
        payload.body = event.data.text();
      }
    } catch {}
  }

  const notifyWork = (async () => {
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({
          type: 'FORUM_PUSH_SOUND',
          soundId: payload.soundId || 'forum-chime',
          title: payload.title,
          body: payload.body,
          url: payload.url || '/dashboard',
          tag: payload.tag,
        });
      }
    } catch {}

    await self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/forum-logo.png?v=2',
      badge: '/forum-logo.png?v=2',
      tag: payload.tag || 'forum-push',
      renotify: true,
      silent: payload.soundId === 'silent',
      vibrate: payload.soundId === 'silent' ? undefined : [140, 60, 140],
      requireInteraction: Boolean(payload.requireInteraction),
      data: {
        url: payload.url || '/dashboard',
        soundId: payload.soundId || 'forum-chime',
      },
    });
  })();

  event.waitUntil(notifyWork);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const targetUrl = notifData.url || '/dashboard';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client && targetUrl) {
            try {
              client.navigate(targetUrl);
            } catch {}
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const appServerKey = event.oldSubscription && event.oldSubscription.options
          ? event.oldSubscription.options.applicationServerKey
          : null;
        if (appServerKey) {
          const renewed = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: appServerKey,
          });
          const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
          for (const client of clients) {
            client.postMessage({
              type: 'FORUM_PUSH_RESUBSCRIBE',
              subscription: renewed.toJSON ? renewed.toJSON() : null,
            });
          }
        }
      } catch {}
    })()
  );
});
