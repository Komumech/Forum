import {
  getNotificationSoundPreference,
  NotificationSoundId,
  playNotificationSound,
} from './notificationSounds';

export interface PushPrefs {
  enabled: boolean;
  meetingReminders: boolean;
  inviteAlerts: boolean;
}

const PREFS_KEY = 'forum_push_preferences_v1';

let swMessageListenerAttached = false;

export function getPushPreferences(): PushPrefs {
  if (typeof window === 'undefined') {
    return { enabled: true, meetingReminders: true, inviteAlerts: true };
  }
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: parsed.enabled !== false,
        meetingReminders: parsed.meetingReminders !== false,
        inviteAlerts: parsed.inviteAlerts !== false,
      };
    }
  } catch {}
  return { enabled: true, meetingReminders: true, inviteAlerts: true };
}

export function savePushPreferences(prefs: PushPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

export function getNotificationSupportStatus(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function initPushSoundBridge(onRenewSubscription?: (sub: PushSubscriptionJSON) => void): void {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || swMessageListenerAttached) {
    return;
  }
  swMessageListenerAttached = true;
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event?.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'FORUM_PUSH_SOUND') {
      const prefs = getPushPreferences();
      if (data.alarmType === 'meeting-alarm') {
        try {
          window.dispatchEvent(
            new CustomEvent('forum:ring-meeting', { detail: { ...data, fromPush: true } })
          );
        } catch {}
      } else if (data.alarmType === 'bug-alarm') {
        try {
          window.dispatchEvent(
            new CustomEvent('forum:ring-bug', { detail: { ...data, fromPush: true } })
          );
        } catch {}
      } else if (prefs.enabled) {
        playNotificationSound(data.soundId as NotificationSoundId | undefined);
      }
      try {
        window.dispatchEvent(new CustomEvent('forum:notification', { detail: data }));
      } catch {}
    } else if (data.type === 'FORUM_ALARM_SNOOZE' || data.type === 'FORUM_ALARM_STOP') {
      try {
        window.dispatchEvent(new CustomEvent('forum:alarm-control', { detail: data }));
      } catch {}
    } else if (data.type === 'FORUM_PUSH_RESUBSCRIBE' && data.subscription && onRenewSubscription) {
      onRenewSubscription(data.subscription);
    }
  });
}

export async function registerForumServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  initPushSoundBridge();
  try {
    let reg = (await navigator.serviceWorker.getRegistration('/')) || null;
    if (!reg) {
      const swUrl = import.meta.env.DEV ? '/dev-sw.js?dev-sw' : '/sw.js';
      reg = await navigator.serviceWorker.register(swUrl, { scope: '/' });
    } else {
      void reg.update().catch(() => {});
    }

    if (!reg.active) {
      const readyReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      if (readyReg?.active) {
        return readyReg;
      }
    }
    return reg;
  } catch (err) {
    console.warn('[PushNotifications] Service worker registration failed:', err);
    return null;
  }
}

export async function requestForumNotificationPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  void registerForumServiceWorker();
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function subscriptionKeyMatches(sub: PushSubscription, expectedPublicKey: string): boolean {
  try {
    const existingBuf = sub.options?.applicationServerKey;
    if (!existingBuf) return true; // Browser omitted key metadata; assume valid
    const existingBytes = new Uint8Array(existingBuf);
    const expectedBytes = urlBase64ToUint8Array(expectedPublicKey);
    if (existingBytes.length !== expectedBytes.length) return false;
    for (let i = 0; i < existingBytes.length; i++) {
      if (existingBytes[i] !== expectedBytes[i]) return false;
    }
    return true;
  } catch {
    return true;
  }
}

async function ensureFreshPushSubscription(
  reg: ServiceWorkerRegistration,
  vapidPublicKey: string
): Promise<PushSubscription> {
  let subscription = await reg.pushManager.getSubscription();
  if (subscription && !subscriptionKeyMatches(subscription, vapidPublicKey)) {
    await subscription.unsubscribe().catch(() => {});
    subscription = null;
  }
  if (!subscription) {
    const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
    subscription = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey as BufferSource,
    });
  }
  return subscription;
}

export interface BackgroundPushStatus {
  supported: boolean;
  permission: 'granted' | 'denied' | 'default' | 'unsupported';
  subscribed: boolean;
  serverConfigured: boolean;
  swActive: boolean;
  serverDevices?: number;
}

export async function getBackgroundPushStatus(): Promise<BackgroundPushStatus> {
  const permission = getNotificationSupportStatus();
  const supported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;

  if (!supported) {
    return {
      supported: false,
      permission,
      subscribed: false,
      serverConfigured: false,
      swActive: false,
    };
  }

  try {
    const [reg, keyResp] = await Promise.all([
      navigator.serviceWorker.getRegistration('/'),
      fetch('/api/push/vapid-public-key', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : { configured: false }))
        .catch(() => ({ configured: false })),
    ]);
    const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
    const keyValid =
      sub && keyResp?.publicKey ? subscriptionKeyMatches(sub, String(keyResp.publicKey)) : true;
    return {
      supported: true,
      permission,
      subscribed: Boolean(sub && keyValid),
      serverConfigured: Boolean(keyResp?.configured && keyResp?.publicKey),
      swActive: Boolean(reg?.active),
    };
  } catch {
    return {
      supported: true,
      permission,
      subscribed: false,
      serverConfigured: false,
      swActive: false,
    };
  }
}

export async function getAdminServerPushSummary(
  idToken: string
): Promise<{ configured: boolean; deviceCount: number; updatedAtMs: number } | null> {
  if (!idToken) return null;
  try {
    const resp = await fetch('/api/push/admin-status', {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return {
      configured: Boolean(data?.configured),
      deviceCount: Number(data?.deviceCount || 0),
      updatedAtMs: Number(data?.updatedAtMs || 0),
    };
  } catch {
    return null;
  }
}

export async function subscribeToBackgroundWebPush(
  idToken: string
): Promise<{ subscribed: boolean; reason?: string }> {
  if (!idToken) return { subscribed: false, reason: 'missing-auth' };
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { subscribed: false, reason: 'unsupported' };
  }

  if (Notification.permission !== 'granted') {
    return { subscribed: false, reason: 'permission-not-granted' };
  }

  try {
    const reg = await registerForumServiceWorker();
    if (!reg || !reg.active) return { subscribed: false, reason: 'sw-unavailable' };

    const keyResp = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
    const keyData = await keyResp.json().catch(() => ({}));
    if (!keyData?.configured || !keyData?.publicKey) {
      return { subscribed: false, reason: 'server-unconfigured' };
    }

    const subscription = await ensureFreshPushSubscription(reg, String(keyData.publicKey));

    const saveResp = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });

    if (!saveResp.ok) {
      return { subscribed: false, reason: 'save-failed' };
    }
    return { subscribed: true };
  } catch (err: any) {
    console.warn('[PushNotifications] Background push subscribe skipped:', err?.message || err);
    return { subscribed: false, reason: 'subscribe-error' };
  }
}

export async function unsubscribeFromBackgroundWebPush(idToken: string): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const endpoint = sub?.endpoint || '';
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    if (idToken) {
      await fetch('/api/push/subscribe', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
  } catch {}
}

export async function sendBackgroundPushNotification(
  idToken: string,
  payload: {
    recipientUids: string[];
    title: string;
    body: string;
    url?: string;
    tag?: string;
    soundId?: NotificationSoundId;
    type?: 'default' | 'meeting-alarm' | 'meeting-reminder';
    roomId?: string;
    meetingId?: string;
    requireInteraction?: boolean;
  }
): Promise<void> {
  if (!idToken || !Array.isArray(payload.recipientUids) || payload.recipientUids.length === 0) return;
  try {
    await fetch('/api/push/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        recipientUids: payload.recipientUids,
        title: payload.title,
        body: payload.body,
        url: payload.url || '/dashboard',
        tag: payload.tag || `forum-${Date.now()}`,
        soundId: payload.soundId || getNotificationSoundPreference(),
        type: payload.type || 'default',
        roomId: payload.roomId || '',
        meetingId: payload.meetingId || '',
        requireInteraction: Boolean(payload.requireInteraction),
      }),
    });
  } catch {}
}

let lastSilentSyncAtMs = 0;
export async function syncPushSubscriptionIfGranted(idToken: string): Promise<boolean> {
  if (!idToken || typeof window === 'undefined') return false;
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const now = Date.now();
  if (now - lastSilentSyncAtMs < 10 * 60_000) return false;
  lastSilentSyncAtMs = now;
  const res = await subscribeToBackgroundWebPush(idToken);
  return res.subscribed;
}

const REMINDER_SWEEP_CLIENT_COOLDOWN_MS = 120_000;
let lastClientSweepAtMs = 0;
export async function triggerMeetingRemindersSweep(force = false): Promise<void> {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (!force && now - lastClientSweepAtMs < REMINDER_SWEEP_CLIENT_COOLDOWN_MS) return;
  lastClientSweepAtMs = now;
  try {
    await fetch('/api/push/process-reminders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      keepalive: true,
    });
  } catch {}
}

export async function subscribeAdminBackgroundPush(
  idToken: string
): Promise<{ subscribed: boolean; devices?: number; reason?: string }> {
  if (!idToken) return { subscribed: false, reason: 'missing-auth' };
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return { subscribed: false, reason: 'unsupported' };
  }

  if (Notification.permission !== 'granted') {
    return { subscribed: false, reason: 'permission-not-granted' };
  }

  try {
    const reg = await registerForumServiceWorker();
    if (!reg || !reg.active) return { subscribed: false, reason: 'sw-unavailable' };

    const keyResp = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
    const keyData = await keyResp.json().catch(() => ({}));
    if (!keyData?.configured || !keyData?.publicKey) {
      return { subscribed: false, reason: 'server-unconfigured' };
    }

    const subscription = await ensureFreshPushSubscription(reg, String(keyData.publicKey));

    const saveResp = await fetch('/api/push/admin-subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ subscription: subscription.toJSON() }),
    });
    const saveJson = await saveResp.json().catch(() => ({}));
    if (!saveResp.ok || !saveJson?.saved) {
      return {
        subscribed: false,
        reason: saveJson?.error || saveJson?.detail || `save-failed-${saveResp.status}`,
      };
    }
    return { subscribed: true, devices: Number(saveJson.devices || 1) };
  } catch (err: any) {
    return { subscribed: false, reason: err?.message || 'subscribe-error' };
  }
}

export async function unsubscribeAdminBackgroundPush(idToken: string): Promise<void> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const endpoint = sub?.endpoint || '';
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    if (idToken) {
      await fetch('/api/push/admin-subscribe', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
  } catch {}
}

export async function sendAdminTestPush(
  idToken: string
): Promise<{ sent: number; failed?: number; status?: string; lastError?: string }> {
  if (!idToken) return { sent: 0, status: 'missing-auth' };
  try {
    const resp = await fetch('/api/push/admin-test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({}),
    });
    const data = await resp.json().catch(() => ({}));
    return {
      sent: Number(data?.sent || 0),
      failed: Number(data?.failed || 0),
      status: String(data?.status || (resp.ok ? 'ok' : `http-${resp.status}`)),
      lastError: typeof data?.lastError === 'string' ? data.lastError : undefined,
    };
  } catch (err: any) {
    return { sent: 0, status: 'error', lastError: err?.message || 'Network error' };
  }
}

export interface ForumNotificationPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  requireInteraction?: boolean;
  soundId?: NotificationSoundId;
}

export async function triggerForumPushNotification(payload: ForumNotificationPayload): Promise<boolean> {
  if (typeof window === 'undefined') {
    return false;
  }

  try {
    window.dispatchEvent(new CustomEvent('forum:notification', { detail: payload }));
  } catch {}

  const prefs = getPushPreferences();
  if (!prefs.enabled) {
    return false;
  }

  const chosenSound = payload.soundId || getNotificationSoundPreference();
  playNotificationSound(chosenSound);

  if (!('Notification' in window) || Notification.permission !== 'granted') {
    return false;
  }

  try {
    const reg =
      (await navigator.serviceWorker?.getRegistration?.('/')) ||
      (await registerForumServiceWorker());
    if (reg && reg.active && typeof reg.showNotification === 'function') {
      await reg.showNotification(payload.title, {
        body: payload.body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: payload.tag || `forum-${Date.now()}`,
        silent: chosenSound === 'silent',
        ...(payload.requireInteraction ? { requireInteraction: true } : {}),
        data: { url: payload.url || '/dashboard', soundId: chosenSound },
      });
      return true;
    }
  } catch {
    // Fallback to standard browser Notification constructor
  }

  try {
    const notif = new Notification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      tag: payload.tag || `forum-${Date.now()}`,
      silent: chosenSound === 'silent',
      ...(payload.requireInteraction ? { requireInteraction: true } : {}),
    });
    notif.onclick = () => {
      try {
        window.focus();
        if (payload.url && window.location.pathname !== payload.url) {
          window.location.href = payload.url;
        }
      } catch {}
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}
