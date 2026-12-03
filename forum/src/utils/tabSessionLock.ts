const DEVICE_ID_STORAGE_KEY = 'forum_client_device_id_v1';
const TAB_ID_SESSION_KEY = 'forum_tab_session_id_v1';
const CREATOR_TOKEN_PREFIX = 'forum_room_creator_';
const LEGACY_HOST_PREFIX = 'forum_room_host_';
const ACTIVE_TAB_LOCK_PREFIX = 'forum_room_active_tab_v1_';
const TAB_HEARTBEAT_TTL_MS = 14_000;

export interface TabLockPayload {
  tabId: string;
  holderName: string;
  ts: number;
  active: boolean;
}

function generateId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch {}
  return `${prefix}_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
}

/**
 * Persistent browser-wide client device ID shared across all tabs (including guest sessions).
 * Cannot be bypassed by typing a different display name in another tab.
 */
export function getClientDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    let existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!existing) {
      existing = generateId('dev');
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, existing);
    }
    return existing;
  } catch {
    return generateId('dev');
  }
}

/**
 * Unique ID scoped strictly to the current browser tab via sessionStorage.
 */
export function getTabSessionId(): string {
  if (typeof window === 'undefined') return 'tab_ssr';
  try {
    let existing = sessionStorage.getItem(TAB_ID_SESSION_KEY);
    if (!existing) {
      existing = generateId('tab');
      sessionStorage.setItem(TAB_ID_SESSION_KEY, existing);
    }
    return existing;
  } catch {
    return generateId('tab');
  }
}

/**
 * Creates a verifiable room creator token stored locally ONLY when a user genuinely launches
 * a new instant room. Replaces the insecure legacy `forum_room_host_<id>` boolean.
 */
export function issueRoomCreatorToken(roomId: string): string {
  const token = generateId('crt');
  if (typeof window === 'undefined' || !roomId) return token;
  try {
    localStorage.setItem(`${CREATOR_TOKEN_PREFIX}${roomId}`, token);
    sessionStorage.setItem(`${CREATOR_TOKEN_PREFIX}${roomId}`, token);
  } catch {}
  return token;
}

export function getRoomCreatorToken(roomId?: string): string | null {
  if (typeof window === 'undefined' || !roomId) return null;
  try {
    return (
      sessionStorage.getItem(`${CREATOR_TOKEN_PREFIX}${roomId}`) ||
      localStorage.getItem(`${CREATOR_TOKEN_PREFIX}${roomId}`) ||
      null
    );
  } catch {
    return null;
  }
}

/**
 * Removes legacy poisoned `forum_room_host_*` keys that previously elevated anyone who opened a room.
 */
export function purgeLegacyHostFlags(roomId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (roomId) {
      localStorage.removeItem(`${LEGACY_HOST_PREFIX}${roomId}`);
      sessionStorage.removeItem(`${LEGACY_HOST_PREFIX}${roomId}`);
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(LEGACY_HOST_PREFIX)) {
        localStorage.removeItem(k);
      }
    }
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(LEGACY_HOST_PREFIX)) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {}
}

function getLockKey(roomId: string): string {
  return `${ACTIVE_TAB_LOCK_PREFIX}${roomId}`;
}

function getChannelName(roomId: string): string {
  return `forum_room_tab_channel_v1_${roomId}`;
}

export function readFreshTabLock(roomId: string): TabLockPayload | null {
  if (typeof window === 'undefined' || !roomId) return null;
  try {
    const raw = localStorage.getItem(getLockKey(roomId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TabLockPayload;
    if (!parsed || !parsed.active || !parsed.tabId) return null;
    if (Date.now() - Number(parsed.ts || 0) > TAB_HEARTBEAT_TTL_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Probes whether another tab currently holds an active connection in the same meeting room.
 */
export async function probeActiveTabInRoom(
  roomId: string,
  timeoutMs = 220
): Promise<{ occupied: boolean; holderName?: string; ownerTabId?: string }> {
  if (typeof window === 'undefined' || !roomId) return { occupied: false };
  const myTabId = getTabSessionId();

  const lock = readFreshTabLock(roomId);
  if (lock && lock.tabId !== myTabId) {
    return { occupied: true, holderName: lock.holderName, ownerTabId: lock.tabId };
  }

  if (typeof BroadcastChannel === 'undefined') {
    return { occupied: false };
  }

  return new Promise((resolve) => {
    let settled = false;
    let channel: BroadcastChannel | null = null;
    const finish = (result: { occupied: boolean; holderName?: string; ownerTabId?: string }) => {
      if (settled) return;
      settled = true;
      try {
        channel?.close();
      } catch {}
      resolve(result);
    };

    try {
      channel = new BroadcastChannel(getChannelName(roomId));
      channel.onmessage = (ev) => {
        const msg = ev.data;
        if (msg?.type === 'PONG' && msg.tabId && msg.tabId !== myTabId) {
          finish({
            occupied: true,
            holderName: msg.holderName || 'Another tab',
            ownerTabId: msg.tabId,
          });
        }
      };
      channel.postMessage({ type: 'PING', tabId: myTabId, ts: Date.now() });
      setTimeout(() => finish({ occupied: false }), timeoutMs);
    } catch {
      finish({ occupied: false });
    }
  });
}

/**
 * Claims single-tab ownership for this room, notifying any other open tab immediately to disconnect.
 */
export function claimRoomTabLock(roomId: string, holderName: string): void {
  if (typeof window === 'undefined' || !roomId) return;
  const myTabId = getTabSessionId();
  const payload: TabLockPayload = {
    tabId: myTabId,
    holderName: holderName || 'Participant',
    ts: Date.now(),
    active: true,
  };
  try {
    localStorage.setItem(getLockKey(roomId), JSON.stringify(payload));
  } catch {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(getChannelName(roomId));
      ch.postMessage({ type: 'CLAIM_ACTIVE', ...payload });
      setTimeout(() => {
        try {
          ch.close();
        } catch {}
      }, 150);
    }
  } catch {}
}

export function releaseRoomTabLock(roomId: string): void {
  if (typeof window === 'undefined' || !roomId) return;
  const myTabId = getTabSessionId();
  try {
    const raw = localStorage.getItem(getLockKey(roomId));
    if (raw) {
      const parsed = JSON.parse(raw) as TabLockPayload;
      if (parsed?.tabId === myTabId) {
        localStorage.removeItem(getLockKey(roomId));
      }
    }
  } catch {}
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(getChannelName(roomId));
      ch.postMessage({ type: 'RELEASE_LOCK', tabId: myTabId, ts: Date.now() });
      setTimeout(() => {
        try {
          ch.close();
        } catch {}
      }, 120);
    }
  } catch {}
}

/**
 * Subscribes to cross-tab pings, heartbeats, and session takeovers for a room.
 */
export function subscribeRoomTabLock(
  roomId: string,
  options: {
    getIsActive: () => boolean;
    getHolderName: () => string;
    onTakenOver: () => void;
    onPeerStateChange?: (occupied: boolean, holderName?: string) => void;
  }
): () => void {
  if (typeof window === 'undefined' || !roomId) return () => {};
  const myTabId = getTabSessionId();
  let channel: BroadcastChannel | null = null;

  const checkLock = () => {
    const lock = readFreshTabLock(roomId);
    if (lock && lock.tabId !== myTabId) {
      if (options.getIsActive()) {
        options.onTakenOver();
      } else {
        options.onPeerStateChange?.(true, lock.holderName);
      }
    } else if (!lock) {
      options.onPeerStateChange?.(false);
    }
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(getChannelName(roomId));
      channel.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.tabId === myTabId) return;

        if (msg.type === 'PING' && options.getIsActive()) {
          channel?.postMessage({
            type: 'PONG',
            tabId: myTabId,
            holderName: options.getHolderName(),
            ts: Date.now(),
          });
        } else if (msg.type === 'CLAIM_ACTIVE') {
          if (options.getIsActive()) {
            options.onTakenOver();
          } else {
            options.onPeerStateChange?.(true, msg.holderName);
          }
        } else if (msg.type === 'RELEASE_LOCK') {
          if (!options.getIsActive()) {
            checkLock();
          }
        }
      };
    }
  } catch {}

  const handleStorage = (ev: StorageEvent) => {
    if (ev.key !== getLockKey(roomId)) return;
    if (!ev.newValue) {
      if (!options.getIsActive()) options.onPeerStateChange?.(false);
      return;
    }
    try {
      const parsed = JSON.parse(ev.newValue) as TabLockPayload;
      if (parsed?.active && parsed.tabId && parsed.tabId !== myTabId) {
        if (options.getIsActive()) {
          options.onTakenOver();
        } else {
          options.onPeerStateChange?.(true, parsed.holderName);
        }
      }
    } catch {}
  };

  window.addEventListener('storage', handleStorage);

  // Refresh local heartbeat periodically when this tab is connected to the call
  const heartbeat = setInterval(() => {
    if (options.getIsActive()) {
      const payload: TabLockPayload = {
        tabId: myTabId,
        holderName: options.getHolderName() || 'Participant',
        ts: Date.now(),
        active: true,
      };
      try {
        localStorage.setItem(getLockKey(roomId), JSON.stringify(payload));
      } catch {}
    } else {
      checkLock();
    }
  }, 4500);

  const handleUnload = () => {
    if (options.getIsActive()) {
      releaseRoomTabLock(roomId);
    }
  };
  window.addEventListener('pagehide', handleUnload);
  window.addEventListener('beforeunload', handleUnload);

  return () => {
    clearInterval(heartbeat);
    window.removeEventListener('storage', handleStorage);
    window.removeEventListener('pagehide', handleUnload);
    window.removeEventListener('beforeunload', handleUnload);
    try {
      channel?.close();
    } catch {}
  };
}
