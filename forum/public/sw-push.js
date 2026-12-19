self.addEventListener('push', (event) => {
  let payload = {
    title: 'Komu Forum',
    body: 'You have a new update.',
    url: '/dashboard',
    tag: 'forum-push',
    soundId: 'forum-chime',
    type: 'default',
    roomId: '',
    meetingId: '',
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

  const isMeetingAlarm = payload.type === 'meeting-alarm';
  const isMeetingReminder = payload.type === 'meeting-reminder';
  const isBugAlarm = payload.type === 'bug-alarm';
  const isHighPriorityAlarm = isMeetingAlarm || isBugAlarm;
  const isUrgentMeeting = isMeetingAlarm || isMeetingReminder;

  const notifyWork = (async () => {
    try {
      if ((isHighPriorityAlarm || isMeetingReminder) && self.navigator && typeof self.navigator.setAppBadge === 'function') {
        await self.navigator.setAppBadge(1).catch(() => {});
      }
    } catch {}

    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({
          type: 'FORUM_PUSH_SOUND',
          alarmType: payload.type || 'default',
          soundId: payload.soundId || 'forum-chime',
          bugCategory: payload.bugCategory || '',
          title: payload.title,
          body: payload.body,
          url: payload.url || '/dashboard',
          tag: payload.tag,
          roomId: payload.roomId || '',
          meetingId: payload.meetingId || '',
        });
      }
    } catch {}

    const notificationOptions = {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.tag || 'forum-push',
      renotify: true,
      silent: payload.soundId === 'silent',
      vibrate:
        payload.soundId === 'silent'
          ? undefined
          : isUrgentMeeting || isBugAlarm
            ? [320, 140, 320, 140, 420, 160, 320]
            : [140, 60, 140],
      requireInteraction: Boolean(payload.requireInteraction || isUrgentMeeting || isBugAlarm),
      data: {
        url: payload.url || '/dashboard',
        soundId: payload.soundId || 'forum-chime',
        type: payload.type || 'default',
        bugCategory: payload.bugCategory || '',
        roomId: payload.roomId || '',
        meetingId: payload.meetingId || '',
      },
    };

    if (isMeetingReminder) {
      notificationOptions.actions = [
        { action: 'join', title: 'Join Meeting' },
        { action: 'snooze', title: 'Dismiss' },
      ];
    } else if (isMeetingAlarm) {
      notificationOptions.actions = [
        { action: 'join', title: 'Open Room' },
        { action: 'snooze', title: 'Silence' },
      ];
    } else if (isBugAlarm) {
      notificationOptions.actions = [
        { action: 'view-bug', title: 'Inspect Bug' },
        { action: 'snooze', title: 'Silence' },
      ];
    }

    await self.registration.showNotification(payload.title, notificationOptions);
  })();

  event.waitUntil(notifyWork);
});

self.addEventListener('notificationclose', () => {
  try {
    if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
      void self.navigator.clearAppBadge().catch(() => {});
    }
  } catch {}
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const targetUrl = notifData.url || '/dashboard';
  const clickedAction = event.action || '';

  event.waitUntil(
    (async () => {
      try {
        if (self.navigator && typeof self.navigator.clearAppBadge === 'function') {
          await self.navigator.clearAppBadge().catch(() => {});
        }
      } catch {}

      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (clickedAction === 'snooze') {
        for (const client of clientList) {
          client.postMessage({
            type: 'FORUM_ALARM_SNOOZE',
            meetingId: notifData.meetingId || '',
            roomId: notifData.roomId || '',
            url: targetUrl,
            minutes: 5,
          });
        }
        return;
      }

      for (const client of clientList) {
        client.postMessage({
          type: 'FORUM_ALARM_STOP',
          meetingId: notifData.meetingId || '',
          roomId: notifData.roomId || '',
        });
      }

      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client && targetUrl) {
            try {
              await client.navigate(targetUrl);
            } catch {}
          }
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })()
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const appServerKey =
          event.oldSubscription && event.oldSubscription.options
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
