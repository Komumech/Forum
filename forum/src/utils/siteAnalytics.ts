import { doc, increment, setDoc } from 'firebase/firestore';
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
  updatedAtMs: number;
}

const UNIQUE_DAY_STORAGE_KEY = 'komu_visit_unique_day_v1';
const SESSION_DAY_STORAGE_KEY = 'komu_visit_session_day_v1';

export function formatLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLocalDayStartMs(date: Date = new Date()): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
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

let inFlightDayKey: string | null = null;

/**
 * Records at most one Firestore traffic write per browser session per day
 * inside /siteTrafficDaily/{YYYY-MM-DD}. Unique visitors increment once per browser day.
 */
export async function recordSiteVisit(options: {
  pathname?: string;
  isSignedIn?: boolean;
}): Promise<void> {
  if (isAutomatedVisitor()) return;
  const path = (options.pathname || (typeof window !== 'undefined' ? window.location.pathname : '/')).toLowerCase();
  if (path.startsWith('/stats') || path.startsWith('/count')) return;

  const now = new Date();
  const dayKey = formatLocalDateKey(now);
  const dayStartMs = getLocalDayStartMs(now);

  let alreadyCountedSessionToday = false;
  let alreadyCountedUniqueToday = false;
  try {
    alreadyCountedSessionToday = window.sessionStorage.getItem(SESSION_DAY_STORAGE_KEY) === dayKey;
    alreadyCountedUniqueToday = window.localStorage.getItem(UNIQUE_DAY_STORAGE_KEY) === dayKey;
  } catch {
    return;
  }

  if (alreadyCountedSessionToday || inFlightDayKey === dayKey) return;
  inFlightDayKey = dayKey;

  const isUniqueToday = !alreadyCountedUniqueToday;
  const isMobile = isMobileClient();
  const isSignedIn = Boolean(options.isSignedIn || auth.currentUser);
  const docPath = `siteTrafficDaily/${dayKey}`;

  try {
    await setDoc(
      doc(db, 'siteTrafficDaily', dayKey),
      {
        dateKey: dayKey,
        dayStartMs,
        uniqueVisitors: increment(isUniqueToday ? 1 : 0),
        visits: increment(1),
        mobileVisitors: increment(isUniqueToday && isMobile ? 1 : 0),
        desktopVisitors: increment(isUniqueToday && !isMobile ? 1 : 0),
        signedInVisits: increment(isSignedIn ? 1 : 0),
        guestVisits: increment(isSignedIn ? 0 : 1),
        updatedAtMs: Date.now(),
      },
      { merge: true }
    );

    try {
      window.sessionStorage.setItem(SESSION_DAY_STORAGE_KEY, dayKey);
      if (isUniqueToday) {
        window.localStorage.setItem(UNIQUE_DAY_STORAGE_KEY, dayKey);
      }
    } catch {}
  } catch (err) {
    console.warn('Firestore Error:', JSON.stringify(buildFirestoreErrorInfo(err, FirestoreOperationType.WRITE, docPath)));
  } finally {
    if (inFlightDayKey === dayKey) {
      inFlightDayKey = null;
    }
  }
}
