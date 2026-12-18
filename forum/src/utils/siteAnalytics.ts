import { doc, increment, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';

export const STATS_OWNER_EMAIL = 'komumech@gmail.com';

export enum FirestoreOperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: FirestoreOperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: FirestoreOperationType,
  path: string | null
): FirestoreErrorInfo {
  return {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: FirestoreOperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface SiteTrafficDayRecord {
  dateKey: string;
  dayStartMs: number;
  uniqueVisitors: number;
  visits: number;
  mobileVisitors: number;
  desktopVisitors: number;
  signedInVisits: number;
  guestVisits: number;
  meetingJoins: number;
  meetingJoinDevices: number;
  updatedAtMs: number;
}

const UNIQUE_DAY_STORAGE_KEY = 'komu_visit_unique_day_v1';
const SESSION_DAY_STORAGE_KEY = 'komu_visit_session_day_v1';
const MEETING_DEVICE_DAY_KEY = 'komu_meeting_device_day_v1';
const MEETING_ROOM_SESSION_PREFIX = 'komu_meeting_room_session_v1_';

const memoryLocalStorage = new Map<string, string>();
const memorySessionStorage = new Map<string, string>();

function readStorage(scope: 'local' | 'session', key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const store = scope === 'local' ? window.localStorage : window.sessionStorage;
    const val = store.getItem(key);
    if (val !== null) return val;
  } catch {
    // Fallback below when storage is restricted in private mode or mobile WebViews
  }
  return (scope === 'local' ? memoryLocalStorage : memorySessionStorage).get(key) ?? null;
}

function writeStorage(scope: 'local' | 'session', key: string, value: string): void {
  (scope === 'local' ? memoryLocalStorage : memorySessionStorage).set(key, value);
  if (typeof window === 'undefined') return;
  try {
    const store = scope === 'local' ? window.localStorage : window.sessionStorage;
    store.setItem(key, value);
  } catch {
    // Keep memory fallback when WebView blocks persistent storage
  }
}

export function formatLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCanonicalDayStartMsFromKey(dayKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return Date.now();
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function parseDateKeyToLocalDate(dateKey: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const parsed = new Date(year, month, day);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function isStatsOwnerUser(
  user: { email?: string | null; emailVerified?: boolean | null } | null | undefined
): boolean {
  if (!user?.email || !user.emailVerified) return false;
  return user.email.trim().toLowerCase() === STATS_OWNER_EMAIL;
}

function isAutomatedVisitor(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return true;
  if (navigator.webdriver) return true;
  const ua = navigator.userAgent || '';
  if (/bot|crawler|spider|slurp|bingpreview|lighthouse|headless|prerender|facebookexternalhit|twitterbot/i.test(ua)) {
    return true;
  }
  return false;
}

function isMobileClient(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobi|Mobile/i.test(ua) || window.innerWidth < 768;
}

interface CounterIncrements {
  uniqueVisitors: number;
  visits: number;
  mobileVisitors: number;
  desktopVisitors: number;
  signedInVisits: number;
  guestVisits: number;
  meetingJoins: number;
  meetingJoinDevices: number;
}

function isNotFoundError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || '').toLowerCase();
  return code === 'not-found' || msg.includes('no document to update') || msg.includes('not-found');
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || '').toLowerCase();
  return code === 'permission-denied' || msg.includes('missing or insufficient permissions');
}

async function writeTrafficBucket(dayKey: string, counts: CounterIncrements, includeMeetingFields: boolean): Promise<void> {
  const docRef = doc(db, 'siteTrafficDaily', dayKey);
  const nowMs = Date.now();

  const updateFields: Record<string, any> = {
    uniqueVisitors: increment(counts.uniqueVisitors),
    visits: increment(counts.visits),
    mobileVisitors: increment(counts.mobileVisitors),
    desktopVisitors: increment(counts.desktopVisitors),
    signedInVisits: increment(counts.signedInVisits),
    guestVisits: increment(counts.guestVisits),
    updatedAtMs: nowMs,
  };

  if (includeMeetingFields) {
    updateFields.meetingJoins = increment(counts.meetingJoins);
    updateFields.meetingJoinDevices = increment(counts.meetingJoinDevices);
  }

  try {
    // Update first so cross-timezone devices never conflict on dayStartMs
    await updateDoc(docRef, updateFields);
    return;
  } catch (updateErr) {
    // Firestore Enterprise evaluates allow update against null resource on missing docs and returns permission-denied instead of not-found
    if (!isNotFoundError(updateErr) && !isPermissionDeniedError(updateErr)) {
      throw updateErr;
    }
  }

  const createFields: Record<string, any> = {
    dateKey: dayKey,
    dayStartMs: getCanonicalDayStartMsFromKey(dayKey),
    uniqueVisitors: counts.uniqueVisitors,
    visits: counts.visits,
    mobileVisitors: counts.mobileVisitors,
    desktopVisitors: counts.desktopVisitors,
    signedInVisits: counts.signedInVisits,
    guestVisits: counts.guestVisits,
    updatedAtMs: nowMs,
  };

  if (includeMeetingFields) {
    createFields.meetingJoins = counts.meetingJoins;
    createFields.meetingJoinDevices = counts.meetingJoinDevices;
  }

  try {
    await setDoc(docRef, createFields);
  } catch (createErr) {
    // Handle midnight race condition where another device created the doc milliseconds before
    if (isPermissionDeniedError(createErr)) {
      await updateDoc(docRef, updateFields);
      return;
    }
    throw createErr;
  }
}

function isTransientFirestoreError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || '').toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'aborted' ||
    code === 'deadline-exceeded' ||
    code === 'internal' ||
    code === 'resource-exhausted' ||
    msg.includes('network') ||
    msg.includes('offline')
  );
}

async function persistTrafficBucket(dayKey: string, counts: CounterIncrements): Promise<boolean> {
  const docPath = `siteTrafficDaily/${dayKey}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await writeTrafficBucket(dayKey, counts, true);
      return true;
    } catch (err) {
      // Backward-compatible fallback if live rules haven't added optional meetingJoins fields yet
      if (isPermissionDeniedError(err) && (counts.visits > 0 || counts.uniqueVisitors > 0)) {
        try {
          await writeTrafficBucket(dayKey, counts, false);
          return true;
        } catch (fallbackErr) {
          console.warn('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(fallbackErr, FirestoreOperationType.WRITE, docPath)));
          return false;
        }
      }
      if (attempt < 2 && isTransientFirestoreError(err)) {
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        continue;
      }
      console.warn('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, FirestoreOperationType.WRITE, docPath)));
      return false;
    }
  }
  return false;
}

let inFlightVisitKey: string | null = null;
let inFlightJoinKey: string | null = null;

/**
 * Records at most one site visit per browser session per day inside /siteTrafficDaily/{YYYY-MM-DD}.
 * Works identically for unauthenticated guests, private browsing, and signed-in accounts.
 */
export async function recordSiteVisit(options: {
  pathname?: string;
  isSignedIn?: boolean;
}): Promise<void> {
  if (isAutomatedVisitor()) return;
  const path = (options.pathname || (typeof window !== 'undefined' ? window.location.pathname : '/')).toLowerCase();
  if (path.startsWith('/stats') || path.startsWith('/count')) return;

  const dayKey = formatLocalDateKey(new Date());
  const alreadyCountedSessionToday = readStorage('session', SESSION_DAY_STORAGE_KEY) === dayKey;
  if (alreadyCountedSessionToday || inFlightVisitKey === dayKey) return;

  inFlightVisitKey = dayKey;
  const alreadyCountedUniqueToday = readStorage('local', UNIQUE_DAY_STORAGE_KEY) === dayKey;
  const isUniqueToday = !alreadyCountedUniqueToday;
  const isMobile = isMobileClient();
  const isSignedIn = Boolean(options.isSignedIn || auth.currentUser);

  try {
    const ok = await persistTrafficBucket(dayKey, {
      uniqueVisitors: isUniqueToday ? 1 : 0,
      visits: 1,
      mobileVisitors: isUniqueToday && isMobile ? 1 : 0,
      desktopVisitors: isUniqueToday && !isMobile ? 1 : 0,
      signedInVisits: isSignedIn ? 1 : 0,
      guestVisits: isSignedIn ? 0 : 1,
      meetingJoins: 0,
      meetingJoinDevices: 0,
    });

    if (ok) {
      writeStorage('session', SESSION_DAY_STORAGE_KEY, dayKey);
      if (isUniqueToday) {
        writeStorage('local', UNIQUE_DAY_STORAGE_KEY, dayKey);
      }
    }
  } finally {
    if (inFlightVisitKey === dayKey) {
      inFlightVisitKey = null;
    }
  }
}

/**
 * Records every device that joins a meeting (signed-in or unauthenticated guest)
 * and ensures their daily device visitor counts are captured even on direct meeting links.
 */
export async function recordMeetingJoinVisit(options: {
  roomId: string;
  isSignedIn?: boolean;
}): Promise<void> {
  if (isAutomatedVisitor()) return;
  const cleanRoom = String(options.roomId || '').trim();
  if (!cleanRoom) return;

  const dayKey = formatLocalDateKey(new Date());
  const roomSessionStorageKey = `${MEETING_ROOM_SESSION_PREFIX}${cleanRoom}`;
  const roomJoinMarker = `${dayKey}::${cleanRoom}`;

  if (readStorage('session', roomSessionStorageKey) === dayKey || inFlightJoinKey === roomJoinMarker) {
    return;
  }
  inFlightJoinKey = roomJoinMarker;

  const alreadyCountedSessionVisit = readStorage('session', SESSION_DAY_STORAGE_KEY) === dayKey;
  const alreadyCountedUniqueVisitor = readStorage('local', UNIQUE_DAY_STORAGE_KEY) === dayKey;
  const alreadyCountedMeetingDeviceToday = readStorage('local', MEETING_DEVICE_DAY_KEY) === dayKey;

  const isUniqueVisitorToday = !alreadyCountedUniqueVisitor;
  const isUniqueMeetingDeviceToday = !alreadyCountedMeetingDeviceToday;
  const needsSessionVisitCount = !alreadyCountedSessionVisit;
  const isMobile = isMobileClient();
  const isSignedIn = Boolean(options.isSignedIn || auth.currentUser);

  try {
    const ok = await persistTrafficBucket(dayKey, {
      uniqueVisitors: isUniqueVisitorToday ? 1 : 0,
      visits: needsSessionVisitCount ? 1 : 0,
      mobileVisitors: isUniqueVisitorToday && isMobile ? 1 : 0,
      desktopVisitors: isUniqueVisitorToday && !isMobile ? 1 : 0,
      signedInVisits: needsSessionVisitCount && isSignedIn ? 1 : 0,
      guestVisits: needsSessionVisitCount && !isSignedIn ? 1 : 0,
      meetingJoins: 1,
      meetingJoinDevices: isUniqueMeetingDeviceToday ? 1 : 0,
    });

    if (ok) {
      writeStorage('session', roomSessionStorageKey, dayKey);
      if (needsSessionVisitCount) {
        writeStorage('session', SESSION_DAY_STORAGE_KEY, dayKey);
      }
      if (isUniqueVisitorToday) {
        writeStorage('local', UNIQUE_DAY_STORAGE_KEY, dayKey);
      }
      if (isUniqueMeetingDeviceToday) {
        writeStorage('local', MEETING_DEVICE_DAY_KEY, dayKey);
      }
    }
  } finally {
    if (inFlightJoinKey === roomJoinMarker) {
      inFlightJoinKey = null;
    }
  }
}
