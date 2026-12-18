import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../firebase';

export interface AutoErrorReportInput {
  errorMessage: string;
  source?: string;
  stack?: string;
  roomId?: string;
  ignoreNoise?: boolean;
}

export interface ManualErrorNoteInput {
  errorMessage: string;
  source?: string;
  note: string;
  stack?: string;
}

const DEDUPE_WINDOW_MS = 5 * 60 * 1000;
const MAX_AUTO_REPORTS_PER_SESSION = 10;

const recentReportTimestamps = new Map<string, number>();
let sessionAutoReportCount = 0;

export function extractErrorMessage(err: unknown, fallback = 'An unexpected error occurred.'): string {
  try {
    if (typeof err === 'string') {
      const trimmed = err.trim();
      if (!trimmed) return fallback;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
          return parsed.error.trim();
        }
      } catch {
        // plain string error
      }
      return trimmed;
    }

    if (err instanceof Error) {
      const raw = err.message?.trim();
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
            return parsed.error.trim();
          }
        } catch {
          // plain error message
        }
        return raw;
      }
      if (err.name) return err.name;
    }

    if (err && typeof err === 'object') {
      const maybeMsg = (err as { message?: unknown; reason?: unknown; error?: unknown });
      if (typeof maybeMsg.message === 'string' && maybeMsg.message.trim()) {
        return maybeMsg.message.trim();
      }
      if (typeof maybeMsg.error === 'string' && maybeMsg.error.trim()) {
        return maybeMsg.error.trim();
      }
      if (typeof maybeMsg.reason === 'string' && maybeMsg.reason.trim()) {
        return maybeMsg.reason.trim();
      }
    }
  } catch {
    // never fail inside error formatter
  }
  return fallback;
}

function isDevOrPreviewHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location?.hostname || '').toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(host)
  );
}

function isNoisyNonActionableError(message: string, stack?: string): boolean {
  const lower = message.toLowerCase();
  const stackLower = (stack || '').toLowerCase();
  if (!lower) return true;
  if (lower.includes('resizeobserver loop')) return true;
  if (lower === 'script error.' && !stack) return true;
  if (
    lower.includes('aborterror') ||
    lower.includes('signal is aborted') ||
    lower.includes('aborted without reason') ||
    lower === 'the operation was aborted.' ||
    lower === 'the user aborted a request.'
  ) {
    return true;
  }
  if (lower.includes('non-error promise rejection captured')) return true;
  if (
    lower.includes('websocket closed without opened') ||
    lower.includes('failed to connect to websocket') ||
    stackLower.includes('@vite/client') ||
    lower.includes('@vite/client') ||
    (lower.includes('[vite]') && lower.includes('websocket'))
  ) {
    return true;
  }
  if (
    lower.includes('activating capture must be called from a user gesture') ||
    lower.includes('setmicrophoneactive')
  ) {
    return true;
  }
  if (
    lower.includes('__gcrweb') ||
    lower.includes('__crweb') ||
    lower.includes('webkit.messagehandlers')
  ) {
    return true;
  }
  if (
    lower === 'no service workers' ||
    lower.includes('no service workers') ||
    stackLower.includes('registersw.js')
  ) {
    return true;
  }
  if (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('loading chunk') ||
    lower.includes('loading css chunk')
  ) {
    return true;
  }
  return false;
}

function getSafeUserMetadata() {
  let userId = 'guest';
  let userName = 'Forum User';
  let userEmail = '';
  let isGuest = true;

  try {
    const currentUser = auth?.currentUser;
    if (currentUser) {
      userId = currentUser.uid || 'guest';
      userName = currentUser.displayName || currentUser.email?.split('@')[0] || 'Forum User';
      userEmail = currentUser.email || '';
      isGuest = Boolean(currentUser.isAnonymous);
    } else if (typeof window !== 'undefined' && window.localStorage) {
      const storedGuest = window.localStorage.getItem('forum_guest_username');
      if (storedGuest && storedGuest.trim()) {
        userName = storedGuest.trim().slice(0, 60);
      }
    }
  } catch {
    // ignore storage or auth read issues
  }

  return { userId, userName, userEmail, isGuest };
}

function getSafeEnvironmentContext(): { pageUrl: string; browser: string } {
  let pageUrl = '';
  let browser = '';

  try {
    if (typeof window !== 'undefined') {
      const search = window.location?.search ? window.location.search.slice(0, 80) : '';
      pageUrl = `${window.location?.pathname || ''}${search}`;
    }
  } catch {
    pageUrl = '';
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.userAgent) {
      browser = navigator.userAgent.slice(0, 180);
    }
  } catch {
    browser = '';
  }

  return { pageUrl, browser };
}

function pruneDedupeMap(now: number) {
  for (const [key, ts] of recentReportTimestamps.entries()) {
    if (now - ts > DEDUPE_WINDOW_MS) {
      recentReportTimestamps.delete(key);
    }
  }
}

export async function reportErrorAutomatically(input: AutoErrorReportInput): Promise<boolean> {
  try {
    const cleanMessage = extractErrorMessage(input.errorMessage, '').slice(0, 500);
    if (!cleanMessage) return false;

    const cleanStack = typeof input.stack === 'string' ? input.stack.trim().slice(0, 500) : '';
    if (input.ignoreNoise && isNoisyNonActionableError(cleanMessage, cleanStack)) {
      return false;
    }

    // Do not let local/AI Studio preview dev sessions pollute production Firestore error logs
    if (input.ignoreNoise && isDevOrPreviewHost()) {
      return false;
    }

    if (sessionAutoReportCount >= MAX_AUTO_REPORTS_PER_SESSION) {
      return false;
    }

    const source = (input.source || 'app').trim().slice(0, 80);
    const dedupeKey = `${source}::${cleanMessage.toLowerCase().slice(0, 160)}`;
    const now = Date.now();
    pruneDedupeMap(now);

    const lastSent = recentReportTimestamps.get(dedupeKey);
    if (lastSent && now - lastSent < DEDUPE_WINDOW_MS) {
      return true;
    }

    // Reserve slot before async write so concurrent mounts never double-send
    recentReportTimestamps.set(dedupeKey, now);
    sessionAutoReportCount += 1;

    const { userId, userName, userEmail, isGuest } = getSafeUserMetadata();
    const { pageUrl, browser } = getSafeEnvironmentContext();

    const detailLines = [
      `Auto-reported error: ${cleanMessage}`,
      browser ? `Device: ${browser}` : '',
      cleanStack ? `Trace: ${cleanStack}` : '',
    ].filter(Boolean);

    await addDoc(collection(db, 'meetingFeedback'), {
      category: 'error_report',
      autoReported: true,
      roomId: input.roomId || source || 'app',
      meetingTitle: source ? `Issue: ${source}` : 'App Error Report',
      errorContext: cleanMessage,
      rating: 1,
      comment: detailLines.join('\n').slice(0, 1400),
      userId,
      userName,
      userEmail,
      pageUrl,
      browserInfo: browser,
      isGuest,
      createdAt: serverTimestamp(),
      createdAtMs: now,
    });

    // Fire-and-forget admin push alert for severe bugs on live site
    if (typeof window !== 'undefined' && !isDevOrPreviewHost()) {
      void fetch('/api/push/admin-bug-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          errorMessage: cleanMessage,
          source,
          roomId: input.roomId || '',
          pageUrl,
        }),
      }).catch(() => {});
    }

    return true;
  } catch (err) {
    console.warn('[autoErrorReport] Failed to submit automatic report:', err);
    return false;
  }
}

export async function submitManualErrorNote(input: ManualErrorNoteInput): Promise<boolean> {
  try {
    const cleanMessage = extractErrorMessage(input.errorMessage, 'Application error').slice(0, 500);
    const cleanNote = input.note.trim().slice(0, 1000);
    const cleanStack = typeof input.stack === 'string' ? input.stack.trim().slice(0, 400) : '';
    const source = (input.source || 'app').trim().slice(0, 80);
    const { userId, userName, userEmail, isGuest } = getSafeUserMetadata();
    const { pageUrl, browser } = getSafeEnvironmentContext();

    const detailLines = [
      cleanNote || `Reported error: ${cleanMessage}`,
      browser ? `Device: ${browser}` : '',
      cleanStack ? `Trace: ${cleanStack}` : '',
    ].filter(Boolean);

    await addDoc(collection(db, 'meetingFeedback'), {
      category: 'error_report',
      autoReported: false,
      roomId: source || 'app',
      meetingTitle: source ? `Issue: ${source}` : 'App Error Report',
      errorContext: cleanMessage,
      rating: 1,
      comment: detailLines.join('\n').slice(0, 1400),
      userId,
      userName,
      userEmail,
      pageUrl,
      browserInfo: browser,
      isGuest,
      createdAt: serverTimestamp(),
      createdAtMs: Date.now(),
    });

    return true;
  } catch (err) {
    console.warn('[autoErrorReport] Failed to submit user note:', err);
    return false;
  }
}
