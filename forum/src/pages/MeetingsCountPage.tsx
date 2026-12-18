import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellOff,
  BellRing,
  Bug,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Hash,
  LogIn,
  Mic,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Star,
  Sun,
  Trash2,
  Users,
  Vibrate,
  Video,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { eachDayOfInterval, format, startOfWeek, subDays } from 'date-fns';
import CustomDropdown from '../components/CustomDropdown';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import {
  FirestoreOperationType,
  SiteTrafficDayRecord,
  formatLocalDateKey,
  handleFirestoreError,
  isStatsOwnerUser,
  parseDateKeyToLocalDate,
} from '../utils/siteAnalytics';
import { PWAInstallButton, InstallGuideSheet } from '../components/PWAInstallButton';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  MEETING_ALARM_TONES,
  MeetingAlarmPrefs,
  MeetingAlarmToneId,
  bindAutoAudioUnlock,
  clearAlarmAppBadge,
  getMeetingAlarmPrefs,
  isMeetingAlarmAudioUnlocked,
  previewMeetingAlarmTone,
  saveMeetingAlarmPrefs,
  startMeetingAlarmLoop,
  stopMeetingAlarmLoop,
  unlockMeetingAlarmAudio,
} from '../utils/meetingAlarm';
import {
  BUG_ALARM_CATEGORIES,
  BugAlarmCategoryId,
  BugAlarmConfigMap,
  classifyBugReport,
  getBugAlarmConfig,
  previewBugCategoryTone,
  ringBugCategoryAlarm,
  saveBugAlarmConfig,
} from '../utils/bugAlarms';
import {
  BackgroundPushStatus,
  getAdminServerPushSummary,
  getBackgroundPushStatus,
  initPushSoundBridge,
  registerForumServiceWorker,
  requestForumNotificationPermission,
  sendAdminTestPush,
  subscribeAdminBackgroundPush,
  triggerForumPushNotification,
  unsubscribeAdminBackgroundPush,
} from '../utils/pushNotifications';
import { cn } from '../lib/utils';

interface SessionWindow {
  sid: string;
  startedAtMs: number;
  lastActiveAtMs: number;
}

interface EventSignal {
  ts: number;
  sessionSid?: string;
}

interface BugReportItem {
  id: string;
  categoryId: BugAlarmCategoryId;
  errorMessage: string;
  source: string;
  stack: string;
  pageUrl: string;
  deviceInfo: string;
  userEmail: string;
  createdAtMs: number;
}

type TrafficRangePreset = 'today' | 'week' | '7d' | '30d' | 'all' | 'custom';
type TrafficGranularity = 'day' | 'week';
type AdminAppTab = 'alarms' | 'visitors' | 'bugs' | 'counter';

interface AggregatedTrafficRow {
  key: string;
  label: string;
  shortLabel: string;
  sublabel: string;
  uniqueVisitors: number;
  visits: number;
  mobileVisitors: number;
  desktopVisitors: number;
  signedInVisits: number;
  guestVisits: number;
  meetingJoins: number;
  meetingJoinDevices: number;
}

const STATS_CACHE_KEY = 'forum_stats_cache_v1';

interface CachedStatsSnapshot {
  total: number;
  standard: number;
  pmi: number;
  ratings: number[];
}

function readCachedStats(): CachedStatsSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STATS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.total === 'number') {
      return {
        total: parsed.total,
        standard: Number(parsed.standard || 0),
        pmi: Number(parsed.pmi || 0),
        ratings: Array.isArray(parsed.ratings) ? parsed.ratings.filter((n: any) => Number.isFinite(n)) : [],
      };
    }
  } catch {}
  return null;
}

function writeCachedStats(snapshot: CachedStatsSnapshot): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STATS_CACHE_KEY, JSON.stringify(snapshot));
  } catch {}
}

function toTimestampMs(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function countUnmatchedHistoricalClusters(
  events: EventSignal[],
  trackedSessions: SessionWindow[]
): number {
  const trackedSids = new Set(trackedSessions.map((s) => s.sid));
  const unmatchedTimestamps: number[] = [];

  for (const ev of events) {
    if (ev.sessionSid && trackedSids.has(ev.sessionSid)) continue;
    if (!ev.ts || ev.ts <= 0) continue;

    const coveredByTracked = trackedSessions.some(
      (s) =>
        ev.ts >= s.startedAtMs - 5 * 60_000 &&
        ev.ts <= (s.lastActiveAtMs || s.startedAtMs) + 35 * 60_000
    );
    if (!coveredByTracked) {
      unmatchedTimestamps.push(ev.ts);
    }
  }

  if (unmatchedTimestamps.length === 0) return 0;
  unmatchedTimestamps.sort((a, b) => a - b);

  let clusters = 1;
  let clusterAnchor = unmatchedTimestamps[0];
  for (let i = 1; i < unmatchedTimestamps.length; i++) {
    if (unmatchedTimestamps[i] - clusterAnchor > 25 * 60_000) {
      clusters += 1;
    }
    clusterAnchor = unmatchedTimestamps[i];
  }
  return clusters;
}

function DigitalDigitCell({ digit, dark = false }: { digit: string; dark?: boolean }) {
  return (
    <div
      className={cn(
        'relative flex items-center justify-center w-11 h-16 sm:w-16 sm:h-28 md:w-20 md:h-32 rounded-xl sm:rounded-2xl select-none overflow-hidden',
        dark
          ? 'bg-[#181C26] border border-white/[0.08]'
          : 'bg-[#111317] shadow-sm'
      )}
      aria-hidden="true"
    >
      <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/[0.07]" />
      <span className="font-mono font-medium text-3xl sm:text-6xl md:text-7xl text-[#FBFBFA] tabular-nums tracking-tight leading-none">
        {digit}
      </span>
    </div>
  );
}

function getBugCategoryIcon(cat: BugAlarmCategoryId) {
  switch (cat) {
    case 'connection':
      return WifiOff;
    case 'audio':
      return Mic;
    case 'join':
      return Video;
    case 'runtime':
    default:
      return AlertTriangle;
  }
}

export default function MeetingsCountPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, login, isLoggingIn } = useAuth();
  const isStatsOwner = isStatsOwnerUser(user);
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();

  const initialCache = useMemo(() => readCachedStats(), []);
  const [targetCount, setTargetCount] = useState<number>(() => initialCache?.total ?? 0);
  const [breakdown, setBreakdown] = useState<{ standard: number; pmi: number }>(() => ({
    standard: initialCache?.standard ?? 0,
    pmi: initialCache?.pmi ?? 0,
  }));
  const [displayCount, setDisplayCount] = useState<number>(() => initialCache?.total ?? 0);
  const [isLoaded, setIsLoaded] = useState<boolean>(() => Boolean(initialCache));
  const [ratings, setRatings] = useState<number[]>(() => initialCache?.ratings ?? []);
  const [refreshingStats, setRefreshingStats] = useState(false);

  // Admin App UI navigation & install prompt state
  const [activeTab, setActiveTab] = useState<AdminAppTab>(() => {
    const qTab = searchParams.get('tab');
    return qTab === 'visitors' || qTab === 'bugs' || qTab === 'counter' ? qTab : 'alarms';
  });
  const [autoInstallDismissed, setAutoInstallDismissed] = useState(false);
  const [showInstallGuideModal, setShowInstallGuideModal] = useState(false);

  // Sync active tab when URL ?tab=... changes (e.g. manifest shortcut or push click)
  useEffect(() => {
    const qTab = searchParams.get('tab');
    if (qTab === 'alarms' || qTab === 'visitors' || qTab === 'bugs' || qTab === 'counter') {
      setActiveTab(qTab);
    }
  }, [searchParams]);

  const selectAdminTab = useCallback(
    (tab: AdminAppTab) => {
      setActiveTab(tab);
      if (searchParams.get('tab')) {
        setSearchParams(tab === 'alarms' ? {} : { tab }, { replace: true });
      }
    },
    [searchParams, setSearchParams]
  );

  // Exclusive Owner Visitor Analytics state
  const todayKey = useMemo(() => formatLocalDateKey(new Date()), []);
  const [trafficDays, setTrafficDays] = useState<SiteTrafficDayRecord[]>([]);
  const [trafficLoaded, setTrafficLoaded] = useState(false);
  const [trafficError, setTrafficError] = useState<string | null>(null);
  const [rangePreset, setRangePreset] = useState<TrafficRangePreset>('7d');
  const [granularity, setGranularity] = useState<TrafficGranularity>('day');
  const [customStartDate, setCustomStartDate] = useState<string>(() =>
    formatLocalDateKey(subDays(new Date(), 6))
  );
  const [customEndDate, setCustomEndDate] = useState<string>(() => formatLocalDateKey(new Date()));
  const [hoveredBarKey, setHoveredBarKey] = useState<string | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);

  const animatedValRef = useRef(initialCache?.total ?? 0);
  const rafRef = useRef<number | null>(null);

  // Creator-only Admin Alarm App state (never active for non-owners)
  const [alarmPrefs, setAlarmPrefs] = useState<MeetingAlarmPrefs>(() => getMeetingAlarmPrefs());
  const [bugAlarmConfig, setBugAlarmConfig] = useState<BugAlarmConfigMap>(() => getBugAlarmConfig());
  const [adminPushStatus, setAdminPushStatus] = useState<BackgroundPushStatus>({
    supported: false,
    permission: 'default',
    subscribed: false,
    serverConfigured: false,
    swActive: false,
  });
  const [serverDeviceCount, setServerDeviceCount] = useState<number | null>(null);
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isMeetingAlarmAudioUnlocked());
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [wakeLockWanted, setWakeLockWanted] = useState(false);
  const wakeLockSentinelRef = useRef<any>(null);
  const [adminPushBusy, setAdminPushBusy] = useState(false);
  const [adminAlarmFeedback, setAdminAlarmFeedback] = useState<string | null>(null);
  const [alarmWatcherError, setAlarmWatcherError] = useState<string | null>(null);

  const [activeAdminAlarm, setActiveAdminAlarm] = useState<{
    kind: 'meeting' | 'bug';
    roomId?: string;
    bugCategory?: BugAlarmCategoryId;
    title: string;
    subtitle: string;
    startedAtMs: number;
    isTest?: boolean;
  } | null>(null);

  const [recentAlarmEvents, setRecentAlarmEvents] = useState<
    Array<{ roomId: string; title: string; starterName: string; startedAtMs: number }>
  >([]);

  // Live Bug reports state (owner-only)
  const [bugReports, setBugReports] = useState<BugReportItem[]>([]);
  const [bugFilter, setBugFilter] = useState<'all' | BugAlarmCategoryId>('all');
  const [expandedBugId, setExpandedBugId] = useState<string | null>(null);
  const [deletingBugId, setDeletingBugId] = useState<string | null>(null);

  const seenRoomAlarmAtRef = useRef<Map<string, number>>(new Map());
  const seenBugIdsRef = useRef<Set<string>>(new Set());
  const alarmPrefsRef = useRef(alarmPrefs);
  const bugConfigRef = useRef(bugAlarmConfig);

  useEffect(() => {
    alarmPrefsRef.current = alarmPrefs;
  }, [alarmPrefs]);
  useEffect(() => {
    bugConfigRef.current = bugAlarmConfig;
  }, [bugAlarmConfig]);

  useDocumentSeo({
    title: isStatsOwner
      ? 'Forum Admin Alarm — Live Rooms, Visitors & Bugs'
      : 'Komu Forum Live Meeting Counter — Real-Time Hosted Sessions',
    description:
      'Live split-flap counter tracking completed and active Komu Forum video meetings, Personal Meeting Room sessions, and guest feedback ratings.',
    canonicalPath: '/stats',
    keywords: ['Komu Forum live meetings', 'video meeting statistics', 'Personal Meeting ID usage'],
  });

  const refreshAllPermissions = useCallback(async () => {
    if (!isStatsOwner) return;
    await registerForumServiceWorker();
    const localStatus = await getBackgroundPushStatus();
    setAdminPushStatus(localStatus);
    setAudioUnlocked(isMeetingAlarmAudioUnlocked());

    if (user) {
      try {
        const idToken = await user.getIdToken();
        const serverSummary = await getAdminServerPushSummary(idToken);
        if (serverSummary) {
          setServerDeviceCount(serverSummary.deviceCount);
          // Auto-repair: if browser has an active push subscription & permission, ensure server mailbox holds it
          if (
            localStatus.permission === 'granted' &&
            localStatus.subscribed &&
            localStatus.serverConfigured &&
            serverSummary.deviceCount === 0
          ) {
            const repaired = await subscribeAdminBackgroundPush(idToken);
            if (repaired.subscribed && typeof repaired.devices === 'number') {
              setServerDeviceCount(repaired.devices);
            }
          }
        }
      } catch {}
    }
  }, [isStatsOwner, user]);

  // Ensure owner manifest, service worker, audio gesture unlock, and permission listeners run immediately
  useEffect(() => {
    if (!isStatsOwner || typeof document === 'undefined') return;
    try {
      localStorage.setItem('forum_admin_manifest_hint', '1');
    } catch {}

    const existingManifest = document.head.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    if (existingManifest) {
      existingManifest.href = '/admin-manifest.webmanifest';
      existingManifest.setAttribute('data-admin-alarm-pwa', 'true');
    } else {
      const manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      manifestLink.href = '/admin-manifest.webmanifest';
      manifestLink.setAttribute('data-admin-alarm-pwa', 'true');
      document.head.appendChild(manifestLink);
    }

    const upsertMeta = (name: string, content: string) => {
      let meta = document.head.querySelector(`meta[name="${name}"]`) as HTMLMetaElement | null;
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = name;
        meta.setAttribute('data-admin-alarm-pwa', 'true');
        document.head.appendChild(meta);
      }
      meta.content = content;
    };
    upsertMeta('mobile-web-app-capable', 'yes');
    upsertMeta('apple-mobile-web-app-capable', 'yes');
    upsertMeta('theme-color', '#5B2E91');

    initPushSoundBridge((renewedSub) => {
      if (user) {
        void user.getIdToken().then((idToken) =>
          fetch('/api/push/admin-subscribe', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ subscription: renewedSub }),
          }).catch(() => {})
        );
      }
    });

    const detachAudioUnlock = bindAutoAudioUnlock();
    const onAudioState = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      setAudioUnlocked(Boolean(detail?.unlocked ?? isMeetingAlarmAudioUnlocked()));
    };
    window.addEventListener('forum:alarm-audio-state', onAudioState);

    void refreshAllPermissions();

    let permStatusObj: PermissionStatus | null = null;
    const onPermChange = () => {
      void refreshAllPermissions();
    };
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((ps) => {
          permStatusObj = ps;
          ps.addEventListener('change', onPermChange);
        })
        .catch(() => {});
    }

    return () => {
      detachAudioUnlock();
      window.removeEventListener('forum:alarm-audio-state', onAudioState);
      if (permStatusObj) {
        permStatusObj.removeEventListener('change', onPermChange);
      }
      document.head.querySelectorAll('[data-admin-alarm-pwa="true"]').forEach((el) => el.remove());
      stopMeetingAlarmLoop();
    };
  }, [isStatsOwner, user, refreshAllPermissions]);

  // Keep screen awake when creator enables Monitor Mode
  useEffect(() => {
    if (!isStatsOwner || !wakeLockWanted) {
      if (wakeLockSentinelRef.current) {
        try {
          void wakeLockSentinelRef.current.release();
        } catch {}
        wakeLockSentinelRef.current = null;
      }
      setWakeLockActive(false);
      return;
    }

    let cancelled = false;
    const acquireWakeLock = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        const wl = (navigator as any).wakeLock;
        if (!wl?.request) return;
        const sentinel = await wl.request('screen');
        if (cancelled) {
          void sentinel.release().catch(() => {});
          return;
        }
        wakeLockSentinelRef.current = sentinel;
        setWakeLockActive(true);
        sentinel.addEventListener('release', () => {
          if (!cancelled) setWakeLockActive(false);
        });
      } catch {
        if (!cancelled) setWakeLockActive(false);
      }
    };

    void acquireWakeLock();
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisChange);
      if (wakeLockSentinelRef.current) {
        try {
          void wakeLockSentinelRef.current.release();
        } catch {}
        wakeLockSentinelRef.current = null;
      }
      setWakeLockActive(false);
    };
  }, [isStatsOwner, wakeLockWanted]);

  const fireCreatorMeetingAlarm = useCallback(
    (event: {
      roomId: string;
      title: string;
      starterName: string;
      startedAtMs?: number;
      isTest?: boolean;
      fromPush?: boolean;
    }) => {
      const now = Date.now();
      if (!event.isTest && event.roomId) {
        const lastFired = seenRoomAlarmAtRef.current.get(event.roomId) || 0;
        if (now - lastFired < 60_000) return;
        seenRoomAlarmAtRef.current.set(event.roomId, now);
      }

      const prefs = alarmPrefsRef.current;
      setActiveAdminAlarm({
        kind: 'meeting',
        roomId: event.roomId,
        title: event.title,
        subtitle: event.starterName,
        startedAtMs: event.startedAtMs || now,
        isTest: event.isTest,
      });

      if (!event.isTest && event.roomId) {
        setRecentAlarmEvents((prev) =>
          [
            {
              roomId: event.roomId,
              title: event.title,
              starterName: event.starterName,
              startedAtMs: event.startedAtMs || now,
            },
            ...prev.filter((item) => item.roomId !== event.roomId),
          ].slice(0, 6)
        );
      }

      if (prefs.enabled || event.isTest) {
        startMeetingAlarmLoop(prefs.tone, prefs.volume, prefs.vibrate, {
          title: event.title,
          subtitle: event.starterName,
        });
        if (!event.fromPush) {
          void triggerForumPushNotification({
            title: event.isTest ? 'Admin Alarm Test — Komu Forum' : `Meeting Started: ${event.title}`,
            body: event.isTest
              ? 'Your creator alarm is active. Live rooms trigger this alert.'
              : `${event.starterName} just started ${event.title}. Tap to open room.`,
            url: event.roomId ? `/meeting/${encodeURIComponent(event.roomId)}` : '/stats',
            tag: event.roomId ? `creator-alarm-${event.roomId}` : `creator-alarm-test-${now}`,
            requireInteraction: true,
            soundId: 'amber-bell',
          });
        }
      }
    },
    []
  );

  const fireCreatorBugAlarm = useCallback((bug: BugReportItem, fromPush = false) => {
    const cfg = bugConfigRef.current;
    const catMeta = BUG_ALARM_CATEGORIES.find((c) => c.id === bug.categoryId);
    const alertTitle = `${catMeta?.shortLabel || 'App'} Bug Reported`;
    const rang = ringBugCategoryAlarm(bug.categoryId, cfg, {
      title: alertTitle,
      subtitle: bug.errorMessage.slice(0, 90),
    });
    if (!rang) return;

    setActiveAdminAlarm({
      kind: 'bug',
      bugCategory: bug.categoryId,
      title: alertTitle,
      subtitle: bug.errorMessage,
      startedAtMs: bug.createdAtMs || Date.now(),
    });

    if (!fromPush) {
      void triggerForumPushNotification({
        title: `${catMeta?.shortLabel || 'Bug'} Alert — Komu Forum`,
        body: bug.errorMessage.slice(0, 140),
        url: '/stats?tab=bugs',
        tag: `creator-bug-${bug.categoryId}`,
        requireInteraction: true,
        soundId: 'amber-bell',
      });
    }
  }, []);

  // Ordered live room & meeting listeners (single-field orderBy = zero index needed, catches ALL new & reopened rooms)
  useEffect(() => {
    if (!isStatsOwner) return;

    let roomsActiveHydrated = false;
    let roomsCreatedHydrated = false;
    let meetingsActiveHydrated = false;
    let meetingsCreatedHydrated = false;

    const prevRoomSessions = new Map<string, number>();
    const prevRoomActiveMs = new Map<string, number>();
    const prevMeetingActiveMs = new Map<string, number>();

    const onWatcherError = (pathLabel: string, err: any) => {
      console.warn(`[AdminAlarm] Listener error on ${pathLabel}:`, err);
      const code = String(err?.code || '').toLowerCase();
      if (code === 'permission-denied') {
        setAlarmWatcherError(
          `Firestore read permission denied on ${pathLabel}. Ensure latest rules are deployed.`
        );
      } else {
        setAlarmWatcherError(`Live watcher reconnecting (${pathLabel}).`);
      }
    };

    const inspectRoomDocs = (
      docs: Array<{ id: string; data: () => any }>,
      isInitial: boolean
    ) => {
      const now = Date.now();
      docs.forEach((docSnap) => {
        const roomId = docSnap.id;
        if (!roomId || roomId === 'unknown') return;
        const d = docSnap.data() || {};
        const rawLogs =
          d.sessionLogs && typeof d.sessionLogs === 'object' ? Object.keys(d.sessionLogs).length : 0;
        const sessCount = Math.max(Number(d.sessionCount || 0), rawLogs);
        const status = String(d.status || '').toLowerCase();
        const activeMs = Math.max(toTimestampMs(d.lastActiveAtMs), toTimestampMs(d.createdAt));

        const priorSess = prevRoomSessions.get(roomId);
        const priorActive = prevRoomActiveMs.get(roomId);
        prevRoomSessions.set(roomId, Math.max(priorSess ?? 0, sessCount));
        prevRoomActiveMs.set(roomId, Math.max(priorActive ?? 0, activeMs));

        if (isInitial) {
          if (!seenRoomAlarmAtRef.current.has(roomId)) {
            seenRoomAlarmAtRef.current.set(roomId, 1);
          }
          return;
        }

        if (status === 'ended') return;

        const sessionIncreased = priorSess === undefined || sessCount > priorSess;
        const activityJumped =
          priorActive !== undefined && activeMs > priorActive + 3000 && now - activeMs < 180_000;
        const brandNewRecent =
          priorActive === undefined && activeMs > 0 && now - activeMs < 180_000;

        if (sessionIncreased || activityJumped || brandNewRecent) {
          fireCreatorMeetingAlarm({
            roomId,
            title:
              typeof d.title === 'string' && d.title.trim()
                ? d.title.trim()
                : roomId.startsWith('pmi-')
                  ? 'Personal Meeting Room'
                  : `Room ${roomId}`,
            starterName:
              (typeof d.hostName === 'string' && d.hostName.trim()) ||
              (typeof d.hostEmail === 'string' && d.hostEmail.split('@')[0]) ||
              'Forum Host',
            startedAtMs: activeMs || now,
          });
        }
      });
    };

    const inspectMeetingDocs = (
      docs: Array<{ id: string; data: () => any }>,
      isInitial: boolean
    ) => {
      const now = Date.now();
      docs.forEach((docSnap) => {
        const d = docSnap.data() || {};
        const roomId =
          typeof d.roomId === 'string' && d.roomId.trim() ? d.roomId.trim() : docSnap.id;
        if (!roomId || roomId === 'unknown') return;
        const title =
          typeof d.title === 'string' && d.title.trim()
            ? d.title.trim()
            : roomId.startsWith('pmi-')
              ? 'Personal Meeting Room'
              : `Room ${roomId}`;
        const starter =
          (typeof d.hostName === 'string' && d.hostName.trim()) ||
          (typeof d.hostEmail === 'string' && d.hostEmail.split('@')[0]) ||
          'Forum Host';
        const status = String(d.status || '').toLowerCase();
        const activeMs = Math.max(
          toTimestampMs(d.lastActiveAtMs),
          toTimestampMs(d.lastJoinedAt),
          toTimestampMs(d.createdAt)
        );

        const priorActive = prevMeetingActiveMs.get(roomId);
        prevMeetingActiveMs.set(roomId, Math.max(priorActive ?? 0, activeMs));

        if (isInitial) {
          if (!seenRoomAlarmAtRef.current.has(roomId)) {
            seenRoomAlarmAtRef.current.set(roomId, 1);
          }
          return;
        }

        if (status === 'ended') return;

        const isRecentActivity = activeMs === 0 || now - activeMs < 180_000;
        const jumped = priorActive !== undefined && activeMs > priorActive + 3000;
        const newlyObserved = !seenRoomAlarmAtRef.current.has(roomId);

        if (isRecentActivity && (jumped || newlyObserved || status === 'active')) {
          fireCreatorMeetingAlarm({
            roomId,
            title,
            starterName: starter,
            startedAtMs: activeMs || now,
          });
        }
      });
    };

    const unsubRoomsActive = onSnapshot(
      query(collection(db, 'rooms'), orderBy('lastActiveAtMs', 'desc'), limit(25)),
      (snap) => {
        const isInitial = !roomsActiveHydrated;
        roomsActiveHydrated = true;
        setAlarmWatcherError(null);
        inspectRoomDocs(snap.docs, isInitial);
      },
      (err) => onWatcherError('rooms(lastActiveAtMs)', err)
    );

    const unsubRoomsCreated = onSnapshot(
      query(collection(db, 'rooms'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => {
        const isInitial = !roomsCreatedHydrated;
        roomsCreatedHydrated = true;
        setAlarmWatcherError(null);
        inspectRoomDocs(snap.docs, isInitial);
      },
      (err) => onWatcherError('rooms(createdAt)', err)
    );

    const unsubMeetingsActive = onSnapshot(
      query(collection(db, 'meetings'), orderBy('lastActiveAtMs', 'desc'), limit(25)),
      (snap) => {
        const isInitial = !meetingsActiveHydrated;
        meetingsActiveHydrated = true;
        setAlarmWatcherError(null);
        inspectMeetingDocs(snap.docs, isInitial);
      },
      (err) => onWatcherError('meetings(lastActiveAtMs)', err)
    );

    const unsubMeetingsCreated = onSnapshot(
      query(collection(db, 'meetings'), orderBy('createdAt', 'desc'), limit(20)),
      (snap) => {
        const isInitial = !meetingsCreatedHydrated;
        meetingsCreatedHydrated = true;
        setAlarmWatcherError(null);
        inspectMeetingDocs(snap.docs, isInitial);
      },
      (err) => onWatcherError('meetings(createdAt)', err)
    );

    const handleBridgeRing = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      fireCreatorMeetingAlarm({
        roomId: String(detail.roomId || ''),
        title: String(detail.title || 'Meeting Started'),
        starterName: String(detail.body || 'Komu Forum'),
        startedAtMs: Date.now(),
        fromPush: Boolean(detail.fromPush),
      });
    };

    const handleBridgeBugRing = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail) return;
      const cat = (['connection', 'audio', 'join', 'runtime'].includes(detail.bugCategory)
        ? detail.bugCategory
        : classifyBugReport({ errorMessage: detail.body, source: detail.title })) as BugAlarmCategoryId;
      fireCreatorBugAlarm(
        {
          id: `push-${Date.now()}`,
          categoryId: cat,
          errorMessage: String(detail.body || detail.title || 'New bug reported'),
          source: String(detail.title || 'Web Push Alert'),
          stack: '',
          pageUrl: String(detail.url || '/'),
          deviceInfo: '',
          userEmail: '',
          createdAtMs: Date.now(),
        },
        Boolean(detail.fromPush)
      );
    };

    const handleBridgeControl = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.type === 'FORUM_ALARM_STOP' || detail?.type === 'FORUM_ALARM_SNOOZE') {
        stopMeetingAlarmLoop();
        clearAlarmAppBadge();
        setActiveAdminAlarm(null);
      }
    };

    window.addEventListener('forum:ring-meeting', handleBridgeRing);
    window.addEventListener('forum:ring-bug', handleBridgeBugRing);
    window.addEventListener('forum:alarm-control', handleBridgeControl);

    return () => {
      unsubRoomsActive();
      unsubRoomsCreated();
      unsubMeetingsActive();
      unsubMeetingsCreated();
      window.removeEventListener('forum:ring-meeting', handleBridgeRing);
      window.removeEventListener('forum:ring-bug', handleBridgeBugRing);
      window.removeEventListener('forum:alarm-control', handleBridgeControl);
    };
  }, [isStatsOwner, fireCreatorMeetingAlarm, fireCreatorBugAlarm]);

  // Bounded live Bug Reports watcher (exclusively for owner; single where + limit = zero composite index needed)
  useEffect(() => {
    if (!isStatsOwner) {
      setBugReports([]);
      return;
    }

    let bugsHydrated = false;
    const q = query(
      collection(db, 'meetingFeedback'),
      where('category', '==', 'error_report'),
      limit(60)
    );

    const unsubBugs = onSnapshot(
      q,
      (snap) => {
        const isInitial = !bugsHydrated;
        bugsHydrated = true;

        const list: BugReportItem[] = snap.docs
          .map((d) => {
            const data = d.data() || {};
            const errorMessage = String(data.errorMessage || data.comment || 'Unknown error');
            const source = String(data.source || 'Client Error');
            const stack = String(data.stack || '');
            const createdAtMs = toTimestampMs(data.createdAtMs) || toTimestampMs(data.createdAt) || Date.now();
            return {
              id: d.id,
              categoryId: classifyBugReport({ source, errorMessage, stack }),
              errorMessage,
              source,
              stack,
              pageUrl: String(data.pageUrl || ''),
              deviceInfo: String(data.deviceInfo || ''),
              userEmail: String(data.userEmail || data.userName || ''),
              createdAtMs,
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);

        if (isInitial) {
          list.forEach((b) => seenBugIdsRef.current.add(b.id));
        } else {
          const newestUnseen = list.find((b) => !seenBugIdsRef.current.has(b.id));
          list.forEach((b) => seenBugIdsRef.current.add(b.id));
          if (newestUnseen) {
            fireCreatorBugAlarm(newestUnseen);
          }
        }

        setBugReports(list);
      },
      () => {}
    );

    return () => unsubBugs();
  }, [isStatsOwner, fireCreatorBugAlarm]);

  // Fast batched one-time load for total meeting counter + ratings (replaces 5 heavy realtime listeners!)
  const fetchCounterStats = useCallback(async () => {
    setRefreshingStats(true);
    try {
      const [meetingsSnap, roomsSnap, feedbackSnap, recordingsSnap, notesSnap] = await Promise.all([
        getDocs(collection(db, 'meetings')).catch(() => null),
        getDocs(collection(db, 'rooms')).catch(() => null),
        getDocs(collection(db, 'meetingFeedback')).catch(() => null),
        getDocs(collection(db, 'recordings')).catch(() => null),
        getDocs(collection(db, 'notes')).catch(() => null),
      ]);

      const meetingRoomIds = new Set<string>();
      meetingsSnap?.docs.forEach((d) => {
        const data = d.data();
        const key = typeof data?.roomId === 'string' && data.roomId.trim() ? data.roomId.trim() : d.id;
        meetingRoomIds.add(key);
      });

      const roomDocsMap = new Map<
        string,
        { sessionLogs: SessionWindow[]; sessionCount: number; archivedSessionCount: number }
      >();
      roomsSnap?.docs.forEach((d) => {
        const data = d.data() || {};
        const rawLogs = data.sessionLogs && typeof data.sessionLogs === 'object' ? data.sessionLogs : {};
        const sessionLogs: SessionWindow[] = Object.entries(rawLogs).map(([sid, val]: [string, any]) => ({
          sid,
          startedAtMs: Number(val?.startedAtMs || 0),
          lastActiveAtMs: Number(val?.lastActiveAtMs || val?.startedAtMs || 0),
        }));
        roomDocsMap.set(d.id, {
          sessionLogs,
          sessionCount: Number(data.sessionCount || 0),
          archivedSessionCount: Number(data.archivedSessionCount || 0),
        });
      });

      const ratingsList: number[] = [];
      const feedbackEventsByRoom = new Map<string, EventSignal[]>();
      feedbackSnap?.docs.forEach((d) => {
        const data = d.data() || {};
        if (data.category === 'error_report') return;
        const r = Number(data.rating || 0);
        if (r >= 1 && r <= 5) ratingsList.push(r);

        const roomId = typeof data.roomId === 'string' ? data.roomId.trim() : '';
        if (roomId && roomId !== 'unknown') {
          const ts = toTimestampMs(data.createdAtMs) || toTimestampMs(data.createdAt);
          const arr = feedbackEventsByRoom.get(roomId) || [];
          arr.push({
            ts,
            sessionSid: typeof data.sessionSid === 'string' ? data.sessionSid : undefined,
          });
          feedbackEventsByRoom.set(roomId, arr);
        }
      });

      const recordingEventsByRoom = new Map<string, EventSignal[]>();
      recordingsSnap?.docs.forEach((d) => {
        const data = d.data() || {};
        const roomId = typeof data.roomId === 'string' ? data.roomId.trim() : '';
        if (!roomId) return;
        const ts = toTimestampMs(data.createdAt);
        const arr = recordingEventsByRoom.get(roomId) || [];
        arr.push({
          ts,
          sessionSid: typeof data.sessionSid === 'string' ? data.sessionSid : undefined,
        });
        recordingEventsByRoom.set(roomId, arr);
      });

      const noteEventsByRoom = new Map<string, EventSignal[]>();
      notesSnap?.docs.forEach((d) => {
        const data = d.data() || {};
        if (data.type !== 'transcript' && data.type !== 'summary') return;
        const roomId = typeof data.roomId === 'string' ? data.roomId.trim() : '';
        if (!roomId) return;
        const ts = toTimestampMs(data.createdAt) || toTimestampMs(data.updatedAt);
        const arr = noteEventsByRoom.get(roomId) || [];
        arr.push({ ts });
        noteEventsByRoom.set(roomId, arr);
      });

      const allRoomIds = new Set<string>([
        ...meetingRoomIds,
        ...roomDocsMap.keys(),
        ...feedbackEventsByRoom.keys(),
        ...recordingEventsByRoom.keys(),
      ]);

      let totalSum = 0;
      let standardTotal = 0;
      let pmiTotal = 0;

      allRoomIds.forEach((roomId) => {
        if (!roomId || roomId === 'unknown') return;
        const roomMeta = roomDocsMap.get(roomId);
        const trackedLogs = roomMeta?.sessionLogs || [];
        const archivedCount = roomMeta?.archivedSessionCount || 0;
        const trackedCount = Math.max(
          roomMeta?.sessionCount || 0,
          trackedLogs.length + archivedCount
        );

        const combinedHistoricalEvents: EventSignal[] = [
          ...(feedbackEventsByRoom.get(roomId) || []),
          ...(recordingEventsByRoom.get(roomId) || []),
          ...(noteEventsByRoom.get(roomId) || []),
        ];

        const unmatchedHistorical = countUnmatchedHistoricalClusters(
          combinedHistoricalEvents,
          trackedLogs
        );

        const countForRoom = Math.max(1, trackedCount + unmatchedHistorical);
        totalSum += countForRoom;
        if (roomId.startsWith('pmi-')) {
          pmiTotal += countForRoom;
        } else {
          standardTotal += countForRoom;
        }
      });

      setRatings(ratingsList);
      setTargetCount(totalSum);
      setBreakdown({ standard: standardTotal, pmi: pmiTotal });
      setIsLoaded(true);
      writeCachedStats({
        total: totalSum,
        standard: standardTotal,
        pmi: pmiTotal,
        ratings: ratingsList,
      });
    } finally {
      setRefreshingStats(false);
    }
  }, []);

  useEffect(() => {
    void fetchCounterStats();
  }, [fetchCounterStats]);

  // Exclusive live subscription to siteTrafficDaily ONLY for verified owner admin (no orderBy index requirement)
  useEffect(() => {
    if (!isStatsOwner) {
      setTrafficDays([]);
      setTrafficLoaded(false);
      setTrafficError(null);
      return;
    }

    const trafficPath = 'siteTrafficDaily';
    const unsubTraffic = onSnapshot(
      collection(db, trafficPath),
      (snap) => {
        const records: SiteTrafficDayRecord[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data() || {};
            return {
              dateKey: typeof d.dateKey === 'string' ? d.dateKey : docSnap.id,
              dayStartMs: Number(d.dayStartMs || 0),
              uniqueVisitors: Number(d.uniqueVisitors || 0),
              visits: Number(d.visits || 0),
              mobileVisitors: Number(d.mobileVisitors || 0),
              desktopVisitors: Number(d.desktopVisitors || 0),
              signedInVisits: Number(d.signedInVisits || 0),
              guestVisits: Number(d.guestVisits || 0),
              meetingJoins: Number(d.meetingJoins || 0),
              meetingJoinDevices: Number(d.meetingJoinDevices || 0),
              updatedAtMs: Number(d.updatedAtMs || 0),
            };
          })
          .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

        setTrafficDays(records);
        setTrafficLoaded(true);
        setTrafficError(null);
      },
      (error) => {
        setTrafficLoaded(true);
        const code = String((error as any)?.code || '').toLowerCase();
        if (code === 'permission-denied') {
          setTrafficError(
            'Visitor analytics require the latest Firestore rules to be published.'
          );
        } else {
          setTrafficError('Unable to load visitor analytics right now.');
        }
        try {
          handleFirestoreError(error, FirestoreOperationType.LIST, trafficPath);
        } catch {}
      }
    );

    return () => unsubTraffic();
  }, [isStatsOwner]);

  const handleUpdateAlarmPrefs = (patch: Partial<MeetingAlarmPrefs>) => {
    setAlarmPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveMeetingAlarmPrefs(next);
      return next;
    });
  };

  const handleUpdateBugCategoryPref = (
    cat: BugAlarmCategoryId,
    patch: Partial<{ enabled: boolean; tone: MeetingAlarmToneId; volume: number; vibrate: boolean }>
  ) => {
    setBugAlarmConfig((prev) => {
      const next: BugAlarmConfigMap = {
        ...prev,
        [cat]: {
          ...prev[cat],
          ...patch,
        },
      };
      saveBugAlarmConfig(next);
      return next;
    });
  };

  const handleToggleAdminPush = async () => {
    if (!user || !isStatsOwner) return;
    setAdminPushBusy(true);
    setAdminAlarmFeedback(null);
    try {
      await unlockMeetingAlarmAudio();
      const idToken = await user.getIdToken();
      if (adminPushStatus.subscribed && serverDeviceCount !== 0) {
        await unsubscribeAdminBackgroundPush(idToken);
        setServerDeviceCount(0);
        setAdminAlarmFeedback('Background push alarm turned off on this device.');
      } else {
        const perm = await requestForumNotificationPermission();
        if (perm !== 'granted') {
          setAdminAlarmFeedback(
            'Notification permission is blocked in browser site settings. Tap the lock icon in your address bar and allow Notifications.'
          );
          await refreshAllPermissions();
          return;
        }
        const res = await subscribeAdminBackgroundPush(idToken);
        if (res.subscribed) {
          if (typeof res.devices === 'number') setServerDeviceCount(res.devices);
          setAdminAlarmFeedback(
            `Background push armed across ${res.devices || 1} device(s). Alerts ring even when minimized or closed.`
          );
        } else {
          setAdminAlarmFeedback(`Could not arm background push: ${res.reason || 'try again'}.`);
        }
      }
      await refreshAllPermissions();
    } finally {
      setAdminPushBusy(false);
    }
  };

  const handleUnlockAudio = async () => {
    const ok = await unlockMeetingAlarmAudio();
    setAudioUnlocked(ok);
    if (ok) {
      previewMeetingAlarmTone(alarmPrefs.tone, alarmPrefs.volume);
      setAdminAlarmFeedback('Browser audio unlocked. Alarms will ring out loud immediately.');
    } else {
      setAdminAlarmFeedback('Audio output was blocked by the browser. Check tab mute or sound permissions.');
    }
  };

  const handleEnableFullAppPermissions = async () => {
    if (!user || !isStatsOwner) return;
    setAdminPushBusy(true);
    setAdminAlarmFeedback(null);
    try {
      const audioOk = await unlockMeetingAlarmAudio();
      setAudioUnlocked(audioOk);

      const perm = await requestForumNotificationPermission();
      if (perm !== 'granted') {
        setAdminAlarmFeedback(
          perm === 'denied'
            ? 'Notifications are blocked in your browser site settings. Allow Notifications in site info, then retry.'
            : 'Allow notification permission in the browser prompt so background alarms can arrive.'
        );
        await refreshAllPermissions();
        return;
      }

      const idToken = await user.getIdToken();
      const pushRes = await subscribeAdminBackgroundPush(idToken);
      await refreshAllPermissions();
      if (pushRes.subscribed) {
        setAdminAlarmFeedback(
          `All alarm permissions granted (${pushRes.devices || 1} device armed). Tap Test Alarm to verify.`
        );
      } else {
        setAdminAlarmFeedback(`Notifications enabled, but push sync failed: ${pushRes.reason || 'unknown'}.`);
      }
    } finally {
      setAdminPushBusy(false);
    }
  };

  const handleTestAdminAlarm = async () => {
    await unlockMeetingAlarmAudio();
    setAudioUnlocked(isMeetingAlarmAudioUnlocked());
    setAdminAlarmFeedback(null);

    fireCreatorMeetingAlarm({
      roomId: '',
      title: 'Test Meeting Alarm',
      starterName: 'Creator verification check',
      startedAtMs: Date.now(),
      isTest: true,
    });

    if (user && adminPushStatus.subscribed) {
      const idToken = await user.getIdToken().catch(() => '');
      if (idToken) {
        const pushResult = await sendAdminTestPush(idToken);
        if (pushResult.sent > 0) {
          setAdminAlarmFeedback(
            `Ringing locally + background Web Push delivered to ${pushResult.sent} device(s).`
          );
        } else if (pushResult.status === 'no-devices') {
          setAdminAlarmFeedback(
            'Ringing locally, but no devices are saved on the server yet. Tap Re-sync Push above.'
          );
          setServerDeviceCount(0);
        } else {
          setAdminAlarmFeedback(
            `Ringing locally. Background push failed (${pushResult.lastError || pushResult.status || 'rejected'}).`
          );
        }
      }
    } else if (adminPushStatus.permission !== 'granted') {
      setAdminAlarmFeedback(
        'Ringing locally. Enable Notifications & Background Push above so alerts arrive when closed.'
      );
    }
  };

  const handleDeleteBug = async (bugId: string) => {
    setDeletingBugId(bugId);
    try {
      await deleteDoc(doc(db, 'meetingFeedback', bugId));
      setBugReports((prev) => prev.filter((b) => b.id !== bugId));
    } catch {}
    setDeletingBugId(null);
  };

  const handleAutoInstallTrigger = async () => {
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'unavailable') {
        setShowInstallGuideModal(true);
      }
      return;
    }
    if (isInIframe) {
      window.open(window.location.href, '_blank', 'noopener,noreferrer');
      return;
    }
    setShowInstallGuideModal(true);
  };

  const ratingSummary = useMemo(() => {
    const total = ratings.length;
    if (total === 0) {
      return { avg: '0.0', total: 0, counts: [0, 0, 0, 0, 0] };
    }
    const sum = ratings.reduce((acc, r) => acc + r, 0);
    const counts = [5, 4, 3, 2, 1].map((star) => ratings.filter((r) => r === star).length);
    return {
      avg: (sum / total).toFixed(1),
      total,
      counts,
    };
  }, [ratings]);

  const resolvedRangeBounds = useMemo(() => {
    const now = new Date();
    const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (rangePreset === 'today') {
      return { startKey: todayKey, endKey: todayKey, label: format(todayDate, 'EEE, MMM d, yyyy') };
    }
    if (rangePreset === 'week') {
      const weekStart = startOfWeek(todayDate, { weekStartsOn: 1 });
      return {
        startKey: formatLocalDateKey(weekStart),
        endKey: todayKey,
        label: `${format(weekStart, 'MMM d')} – ${format(todayDate, 'MMM d, yyyy')}`,
      };
    }
    if (rangePreset === '7d') {
      const start = subDays(todayDate, 6);
      return {
        startKey: formatLocalDateKey(start),
        endKey: todayKey,
        label: `${format(start, 'MMM d')} – ${format(todayDate, 'MMM d, yyyy')}`,
      };
    }
    if (rangePreset === '30d') {
      const start = subDays(todayDate, 29);
      return {
        startKey: formatLocalDateKey(start),
        endKey: todayKey,
        label: `${format(start, 'MMM d')} – ${format(todayDate, 'MMM d, yyyy')}`,
      };
    }
    if (rangePreset === 'custom') {
      const s = customStartDate && customEndDate && customStartDate <= customEndDate
        ? customStartDate
        : customEndDate || todayKey;
      const e = customStartDate && customEndDate && customStartDate <= customEndDate
        ? customEndDate
        : customStartDate || todayKey;
      const sDate = parseDateKeyToLocalDate(s);
      const eDate = parseDateKeyToLocalDate(e);
      return {
        startKey: s,
        endKey: e,
        label:
          sDate && eDate
            ? s === e
              ? format(sDate, 'EEE, MMM d, yyyy')
              : `${format(sDate, 'MMM d, yyyy')} – ${format(eDate, 'MMM d, yyyy')}`
            : `${s} – ${e}`,
      };
    }
    if (trafficDays.length === 0) {
      return { startKey: todayKey, endKey: todayKey, label: 'All recorded days' };
    }
    const sortedKeys = [...trafficDays].map((d) => d.dateKey).sort();
    const first = sortedKeys[0];
    const last = sortedKeys[sortedKeys.length - 1];
    const firstDate = parseDateKeyToLocalDate(first);
    const lastDate = parseDateKeyToLocalDate(last);
    return {
      startKey: first,
      endKey: last,
      label:
        firstDate && lastDate
          ? `${format(firstDate, 'MMM d, yyyy')} – ${format(lastDate, 'MMM d, yyyy')}`
          : 'All recorded days',
    };
  }, [rangePreset, todayKey, customStartDate, customEndDate, trafficDays]);

  const trafficAnalytics = useMemo(() => {
    const byKey = new Map<string, SiteTrafficDayRecord>();
    trafficDays.forEach((rec) => byKey.set(rec.dateKey, rec));

    const { startKey, endKey } = resolvedRangeBounds;
    const startDate = parseDateKeyToLocalDate(startKey);
    const endDate = parseDateKeyToLocalDate(endKey);

    let dailySeries: SiteTrafficDayRecord[] = [];
    if (startDate && endDate && startDate <= endDate) {
      const spanDays = Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
      if (spanDays <= 120) {
        dailySeries = eachDayOfInterval({ start: startDate, end: endDate }).map((d) => {
          const key = formatLocalDateKey(d);
          return (
            byKey.get(key) || {
              dateKey: key,
              dayStartMs: d.getTime(),
              uniqueVisitors: 0,
              visits: 0,
              mobileVisitors: 0,
              desktopVisitors: 0,
              signedInVisits: 0,
              guestVisits: 0,
              meetingJoins: 0,
              meetingJoinDevices: 0,
              updatedAtMs: 0,
            }
          );
        });
      } else {
        dailySeries = trafficDays
          .filter((d) => d.dateKey >= startKey && d.dateKey <= endKey)
          .sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      }
    }

    const totals = dailySeries.reduce(
      (acc, d) => {
        acc.uniqueVisitors += d.uniqueVisitors;
        acc.visits += d.visits;
        acc.mobileVisitors += d.mobileVisitors;
        acc.desktopVisitors += d.desktopVisitors;
        acc.signedInVisits += d.signedInVisits;
        acc.guestVisits += d.guestVisits;
        acc.meetingJoins += d.meetingJoins;
        acc.meetingJoinDevices += d.meetingJoinDevices;
        return acc;
      },
      {
        uniqueVisitors: 0,
        visits: 0,
        mobileVisitors: 0,
        desktopVisitors: 0,
        signedInVisits: 0,
        guestVisits: 0,
        meetingJoins: 0,
        meetingJoinDevices: 0,
      }
    );

    const chartRows: AggregatedTrafficRow[] = [];
    if (granularity === 'day') {
      dailySeries.forEach((d) => {
        const dt = parseDateKeyToLocalDate(d.dateKey);
        chartRows.push({
          key: d.dateKey,
          label: dt ? format(dt, 'MMM d') : d.dateKey,
          shortLabel: dt ? format(dt, 'd') : d.dateKey,
          sublabel: dt ? format(dt, 'EEE, MMM d, yyyy') : d.dateKey,
          uniqueVisitors: d.uniqueVisitors,
          visits: d.visits,
          mobileVisitors: d.mobileVisitors,
          desktopVisitors: d.desktopVisitors,
          signedInVisits: d.signedInVisits,
          guestVisits: d.guestVisits,
          meetingJoins: d.meetingJoins,
          meetingJoinDevices: d.meetingJoinDevices,
        });
      });
    } else {
      const weekMap = new Map<string, AggregatedTrafficRow>();
      dailySeries.forEach((d) => {
        const dt = parseDateKeyToLocalDate(d.dateKey);
        if (!dt) return;
        const wkStart = startOfWeek(dt, { weekStartsOn: 1 });
        const wkKey = formatLocalDateKey(wkStart);
        const existing = weekMap.get(wkKey) || {
          key: wkKey,
          label: format(wkStart, 'MMM d'),
          shortLabel: format(wkStart, 'M/d'),
          sublabel: `Week of ${format(wkStart, 'MMM d, yyyy')}`,
          uniqueVisitors: 0,
          visits: 0,
          mobileVisitors: 0,
          desktopVisitors: 0,
          signedInVisits: 0,
          guestVisits: 0,
          meetingJoins: 0,
          meetingJoinDevices: 0,
        };
        existing.uniqueVisitors += d.uniqueVisitors;
        existing.visits += d.visits;
        existing.mobileVisitors += d.mobileVisitors;
        existing.desktopVisitors += d.desktopVisitors;
        existing.signedInVisits += d.signedInVisits;
        existing.guestVisits += d.guestVisits;
        existing.meetingJoins += d.meetingJoins;
        existing.meetingJoinDevices += d.meetingJoinDevices;
        weekMap.set(wkKey, existing);
      });
      chartRows.push(
        ...Array.from(weekMap.values()).sort((a, b) => a.key.localeCompare(b.key))
      );
    }

    const todayRec = byKey.get(todayKey);
    const maxVisitorsInChart = Math.max(
      1,
      ...chartRows.map((r) => Math.max(r.uniqueVisitors, r.visits, r.meetingJoins))
    );
    const deviceTotal = totals.mobileVisitors + totals.desktopVisitors;
    const mobilePct =
      deviceTotal > 0 ? Math.round((totals.mobileVisitors / deviceTotal) * 100) : 0;

    return {
      totals,
      chartRows,
      tableRows: [...chartRows].reverse(),
      maxVisitorsInChart,
      mobilePct,
      todayVisitors: todayRec?.uniqueVisitors || 0,
      todayVisits: todayRec?.visits || 0,
      todayMeetingJoins: todayRec?.meetingJoins || 0,
      daysCount: Math.max(1, dailySeries.length),
    };
  }, [trafficDays, resolvedRangeBounds, granularity, todayKey]);

  useEffect(() => {
    setShowAllRows(false);
  }, [rangePreset, granularity]);

  // Smooth cubic count-up animation
  useEffect(() => {
    if (!isLoaded) return;
    const fromVal = animatedValRef.current;
    const toVal = targetCount;

    if (fromVal === toVal) {
      setDisplayCount(toVal);
      return;
    }

    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const durationMs = fromVal === 0 ? 900 : 480;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextVal = Math.round(fromVal + (toVal - fromVal) * eased);
      animatedValRef.current = nextVal;
      setDisplayCount(nextVal);

      if (progress < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        animatedValRef.current = toVal;
        setDisplayCount(toVal);
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [targetCount, isLoaded]);

  const paddedDigits = Math.max(0, displayCount)
    .toString()
    .padStart(4, '0')
    .split('');

  const activeHighlightBar = useMemo(() => {
    if (!trafficAnalytics.chartRows.length) return null;
    if (hoveredBarKey) {
      return trafficAnalytics.chartRows.find((r) => r.key === hoveredBarKey) || null;
    }
    return trafficAnalytics.chartRows[trafficAnalytics.chartRows.length - 1];
  }, [hoveredBarKey, trafficAnalytics.chartRows]);

  const visibleBreakdownRows = showAllRows
    ? trafficAnalytics.tableRows
    : trafficAnalytics.tableRows.slice(0, 14);

  const filteredBugs = useMemo(() => {
    if (bugFilter === 'all') return bugReports;
    return bugReports.filter((b) => b.categoryId === bugFilter);
  }, [bugReports, bugFilter]);

  const bugCountsByCategory = useMemo(() => {
    const counts: Record<BugAlarmCategoryId, number> = {
      connection: 0,
      audio: 0,
      join: 0,
      runtime: 0,
    };
    bugReports.forEach((b) => {
      counts[b.categoryId] += 1;
    });
    return counts;
  }, [bugReports]);

  // ---------------------------------------------------------------------------
  // CREATOR ADMIN ALARM APP (DARK NATIVE UI — EXCLUSIVELY komumech@gmail.com)
  // ---------------------------------------------------------------------------
  if (isStatsOwner) {
    return (
      <div className="min-h-screen bg-[#FBFBFA] text-slate-900 flex flex-col selection:bg-purple-500/20 pb-[76px] sm:pb-8">
        {/* Compact Native Top App Bar */}
        <header className="sticky top-0 z-30 h-14 bg-white/90 backdrop-blur-md border-b border-neutral-200/70">
          <div className="h-full max-w-5xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/pwa-192x192.png"
                alt="Forum Alarm"
                className="w-7 h-7 rounded-lg object-cover shrink-0"
              />
              <span className="text-sm font-medium tracking-tight text-slate-900 truncate">
                Forum Alarm
              </span>
              <span
                title={alarmPrefs.enabled ? 'Alarms Armed' : 'Alarms Muted'}
                className={cn(
                  'w-2 h-2 rounded-full shrink-0',
                  alarmPrefs.enabled ? 'bg-emerald-500' : 'bg-slate-400'
                )}
              />
            </div>

            {/* Desktop Segmented Tab Nav */}
            <nav
              aria-label="Admin sections"
              className="hidden sm:flex items-center gap-1 bg-stone-100 p-1 rounded-xl"
            >
              {(
                [
                  { id: 'alarms', label: 'Alarms', icon: BellRing },
                  { id: 'visitors', label: 'Visitors', icon: Users },
                  {
                    id: 'bugs',
                    label: bugReports.length > 0 ? `Bugs (${bugReports.length})` : 'Bugs',
                    icon: Bug,
                  },
                  { id: 'counter', label: 'Counter', icon: Hash },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => selectAdminTab(tab.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-white text-[#5B2E91] shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    <Icon size={13} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Compact Icon Actions */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleTestAdminAlarm()}
                title="Test alarm ringtone"
                aria-label="Test alarm ringtone"
                className="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <Volume2 size={15} />
              </button>
              <PWAInstallButton variant="icon" theme="light" />
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                title="Back to Forum Dashboard"
                aria-label="Back to Forum Dashboard"
                className="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <ArrowLeft size={15} />
              </button>
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
          {/* Active Ringing Banner (Meeting or Bug) */}
          {activeAdminAlarm && (
            <section
              aria-live="assertive"
              className={cn(
                'rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border shadow-xs',
                activeAdminAlarm.kind === 'bug'
                  ? 'bg-rose-50 border-rose-200 text-rose-950'
                  : 'bg-[#FAF8FD] border-[#5B2E91]/30 text-slate-900'
              )}
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <div
                  className={cn(
                    'w-10 h-10 rounded-xl flex items-center justify-center shrink-0',
                    activeAdminAlarm.kind === 'bug'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-[#5B2E91]/15 text-[#5B2E91]'
                  )}
                >
                  {activeAdminAlarm.kind === 'bug' ? <Bug size={18} /> : <BellRing size={18} />}
                </div>
                <div className="min-w-0">
                  <p
                    className={cn(
                      'text-[11px] font-semibold uppercase tracking-wider',
                      activeAdminAlarm.kind === 'bug' ? 'text-rose-700' : 'text-[#5B2E91]'
                    )}
                  >
                    {activeAdminAlarm.isTest
                      ? 'Test Alarm Active'
                      : activeAdminAlarm.kind === 'bug'
                        ? 'Live Bug Alert'
                        : 'Meeting Started Live'}
                  </p>
                  <h2 className="text-base font-semibold text-slate-900 truncate">
                    {activeAdminAlarm.title}
                  </h2>
                  <p className="text-xs text-slate-600 truncate">{activeAdminAlarm.subtitle}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeAdminAlarm.kind === 'meeting' && activeAdminAlarm.roomId && (
                  <button
                    type="button"
                    onClick={() => {
                      stopMeetingAlarmLoop();
                      clearAlarmAppBadge();
                      const rid = activeAdminAlarm.roomId!;
                      setActiveAdminAlarm(null);
                      navigate(`/meeting/${rid}`);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#5B2E91] hover:bg-[#4A2377] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <span>Open Room</span>
                    <ExternalLink size={13} />
                  </button>
                )}
                {activeAdminAlarm.kind === 'bug' && (
                  <button
                    type="button"
                    onClick={() => {
                      stopMeetingAlarmLoop();
                      clearAlarmAppBadge();
                      if (activeAdminAlarm.bugCategory) {
                        setBugFilter(activeAdminAlarm.bugCategory);
                      }
                      selectAdminTab('bugs');
                      setActiveAdminAlarm(null);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <span>Inspect Bug</span>
                    <ArrowRight size={13} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    stopMeetingAlarmLoop();
                    clearAlarmAppBadge();
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-700 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <VolumeX size={13} />
                  <span>Silence</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopMeetingAlarmLoop();
                    clearAlarmAppBadge();
                    setActiveAdminAlarm(null);
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-600 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Dismiss
                </button>
              </div>
            </section>
          )}

          {/* Auto-Surfaced Install Prompt (Only for verified owner when not installed yet) */}
          {!isInstalled && !autoInstallDismissed && (
            <section
              aria-label="Install Admin Alarm App"
              className="rounded-2xl bg-white border border-[#EAE5F3] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 shadow-xs"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0">
                  {isInstallable ? <Download size={18} /> : <Smartphone size={18} />}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">
                    Install Forum Admin Alarm
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {isInIframe && !isInstallable
                      ? 'Open /stats in its own browser tab to trigger one-tap install.'
                      : isIOS
                        ? 'Add /stats to your iPhone Home Screen for background push alarms.'
                        : 'Add this console as a standalone app on your phone & laptop.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleAutoInstallTrigger()}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#5B2E91] hover:bg-[#4A2377] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                >
                  {isInIframe && !isInstallable ? (
                    <ExternalLink size={13} />
                  ) : (
                    <Download size={13} />
                  )}
                  <span>
                    {isInstallable
                      ? 'Install Now'
                      : isInIframe
                        ? 'Open Tab'
                        : isIOS
                          ? 'How to Install'
                          : 'Install'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAutoInstallDismissed(true)}
                  aria-label="Dismiss install prompt"
                  className="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>
            </section>
          )}

          {/* TAB 1: ALARMS */}
          {activeTab === 'alarms' && (
            <div className="space-y-5">
              {/* App Permissions & Readiness Matrix */}
              <section className="rounded-2xl bg-white border border-neutral-200/70 p-4 sm:p-6 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0">
                      <ShieldCheck size={17} />
                    </div>
                    <div>
                      <h2 className="text-sm sm:text-base font-medium text-slate-900 tracking-tight">
                        App Permissions & Readiness
                      </h2>
                      <p className="text-xs text-slate-500">
                        Grant these once so alarms ring reliably in foreground and background.
                      </p>
                    </div>
                  </div>
                  {(adminPushStatus.permission !== 'granted' ||
                    !adminPushStatus.subscribed ||
                    serverDeviceCount === 0 ||
                    !audioUnlocked) && (
                    <button
                      type="button"
                      disabled={adminPushBusy}
                      onClick={() => void handleEnableFullAppPermissions()}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#5B2E91] hover:bg-[#4A2377] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <BellRing size={13} />
                      <span>{adminPushBusy ? 'Activating...' : 'Grant Alarm Permissions'}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* 1. Browser Notifications */}
                  <div className="rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] p-3.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">Notifications</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {adminPushStatus.permission === 'granted'
                          ? 'Allowed by browser'
                          : adminPushStatus.permission === 'denied'
                            ? 'Blocked in site settings'
                            : adminPushStatus.permission === 'unsupported'
                              ? 'Unsupported browser'
                              : 'Permission needed'}
                      </p>
                    </div>
                    {adminPushStatus.permission === 'granted' ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[11px] font-medium whitespace-nowrap shrink-0">
                        <CheckCircle2 size={12} />
                        <span>Allowed</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={adminPushBusy || adminPushStatus.permission === 'unsupported'}
                        onClick={() => void handleEnableFullAppPermissions()}
                        className="min-h-[32px] px-2.5 rounded-lg bg-white border border-neutral-200 hover:border-slate-400 text-xs font-medium text-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Allow
                      </button>
                    )}
                  </div>

                  {/* 2. Background Push */}
                  <div className="rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] p-3.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">Background Push</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {!adminPushStatus.serverConfigured
                          ? 'Server keys pending'
                          : adminPushStatus.subscribed && (serverDeviceCount === null || serverDeviceCount > 0)
                            ? `Synced (${serverDeviceCount || 1} device)`
                            : adminPushStatus.subscribed
                              ? 'Needs server sync'
                              : 'Off when closed'}
                      </p>
                    </div>
                    {adminPushStatus.subscribed && (serverDeviceCount === null || serverDeviceCount > 0) ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[11px] font-medium whitespace-nowrap shrink-0">
                        <CheckCircle2 size={12} />
                        <span>Armed</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={adminPushBusy || !adminPushStatus.supported}
                        onClick={() => void handleToggleAdminPush()}
                        className="min-h-[32px] px-2.5 rounded-lg bg-white border border-neutral-200 hover:border-slate-400 text-xs font-medium text-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {adminPushStatus.subscribed ? 'Re-sync' : 'Arm'}
                      </button>
                    )}
                  </div>

                  {/* 3. Alarm Audio Autoplay */}
                  <div className="rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] p-3.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">Alarm Sound</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {audioUnlocked ? 'Audio unlocked & ready' : 'Tap to unlock speaker'}
                      </p>
                    </div>
                    {audioUnlocked ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[11px] font-medium whitespace-nowrap shrink-0">
                        <CheckCircle2 size={12} />
                        <span>Ready</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleUnlockAudio()}
                        className="min-h-[32px] px-2.5 rounded-lg bg-white border border-neutral-200 hover:border-slate-400 text-xs font-medium text-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Unlock
                      </button>
                    )}
                  </div>

                  {/* 4. Standalone App & Wake Lock */}
                  <div className="rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] p-3.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">Desk Monitor</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {wakeLockActive
                          ? 'Screen kept awake'
                          : isInstalled
                            ? 'Installed app mode'
                            : 'Keep screen awake'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void unlockMeetingAlarmAudio();
                        setWakeLockWanted((prev) => !prev);
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
                        wakeLockWanted
                          ? 'bg-[#5B2E91] text-white'
                          : 'bg-white border border-neutral-200 hover:border-slate-400 text-slate-700'
                      )}
                    >
                      <Sun size={12} />
                      <span>{wakeLockWanted ? 'Awake On' : 'Keep Awake'}</span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Live Meeting Alarm Controls */}
              <section className="rounded-2xl bg-white border border-neutral-200/70 p-4 sm:p-6 shadow-xs space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-lg sm:text-xl font-medium text-slate-900 tracking-tight">
                      Live Room Alarms
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Rings immediately when any room opens across Komu Forum.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {activeAdminAlarm && (
                      <button
                        type="button"
                        onClick={() => {
                          stopMeetingAlarmLoop();
                          clearAlarmAppBadge();
                          setActiveAdminAlarm(null);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <VolumeX size={14} />
                        <span>Silence</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleTestAdminAlarm()}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-stone-100 hover:bg-stone-200 text-slate-800 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Volume2 size={14} />
                      <span>Test Alarm</span>
                    </button>
                  </div>
                </div>

                {alarmWatcherError && (
                  <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
                    {alarmWatcherError}
                  </p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Master Toggle */}
                  <div className="rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900">Room Watcher</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {alarmPrefs.enabled ? 'Watching all rooms live' : 'Muted on this device'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void unlockMeetingAlarmAudio();
                        if (alarmPrefs.enabled) stopMeetingAlarmLoop();
                        handleUpdateAlarmPrefs({ enabled: !alarmPrefs.enabled });
                      }}
                      className={cn(
                        'min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-2xs',
                        alarmPrefs.enabled
                          ? 'bg-[#5B2E91] text-white hover:bg-[#4A2377]'
                          : 'bg-stone-100 text-slate-600 hover:bg-stone-200'
                      )}
                    >
                      {alarmPrefs.enabled ? 'Armed' : 'Muted'}
                    </button>
                  </div>

                  {/* Background Push */}
                  <div className="rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900">Background Push</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {!adminPushStatus.supported
                          ? 'Browser lacks Push API'
                          : adminPushStatus.permission === 'denied'
                            ? 'Blocked in site settings'
                            : adminPushStatus.subscribed && serverDeviceCount !== 0
                              ? 'Alerts even when closed'
                              : 'Alert when app is closed'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={adminPushBusy || !adminPushStatus.supported}
                      onClick={() => void handleToggleAdminPush()}
                      className={cn(
                        'inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 shadow-2xs',
                        adminPushStatus.subscribed && serverDeviceCount !== 0
                          ? 'bg-[#5B2E91] text-white hover:bg-[#4A2377]'
                          : 'bg-stone-100 text-slate-600 hover:bg-stone-200'
                      )}
                    >
                      {adminPushStatus.subscribed && serverDeviceCount !== 0 ? (
                        <BellRing size={13} />
                      ) : (
                        <BellOff size={13} />
                      )}
                      <span>
                        {adminPushBusy
                          ? 'Saving...'
                          : adminPushStatus.subscribed && serverDeviceCount === 0
                            ? 'Sync'
                            : adminPushStatus.subscribed
                              ? 'Armed'
                              : 'Enable'}
                      </span>
                    </button>
                  </div>

                  {/* Tone & Volume */}
                  <div className="rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] p-3.5 flex items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-slate-900">Room Tone</p>
                      <input
                        type="range"
                        aria-label="Alarm volume"
                        min={0.2}
                        max={1}
                        step={0.05}
                        value={alarmPrefs.volume}
                        onChange={(e) =>
                          handleUpdateAlarmPrefs({ volume: Number(e.target.value) })
                        }
                        className="w-24 accent-[#5B2E91] mt-1 cursor-pointer"
                      />
                    </div>
                    <div className="w-36 shrink-0">
                      <CustomDropdown
                        compact
                        isBright
                        value={alarmPrefs.tone}
                        onChange={(val) => {
                          const nextTone = val as MeetingAlarmToneId;
                          handleUpdateAlarmPrefs({ tone: nextTone });
                          previewMeetingAlarmTone(nextTone, alarmPrefs.volume);
                        }}
                        options={MEETING_ALARM_TONES.map((t) => ({
                          value: t.id,
                          label: t.label,
                        }))}
                      />
                    </div>
                  </div>
                </div>

                {adminAlarmFeedback && (
                  <p className="text-xs text-[#5B2E91] bg-purple-50 border border-purple-200 rounded-xl px-3.5 py-2.5">
                    {adminAlarmFeedback}
                  </p>
                )}

                {recentAlarmEvents.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                      Recent live rooms
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {recentAlarmEvents.map((ev) => (
                        <button
                          key={`${ev.roomId}-${ev.startedAtMs}`}
                          type="button"
                          onClick={() => navigate(`/meeting/${ev.roomId}`)}
                          className="inline-flex items-center gap-2 px-3 min-h-[36px] rounded-xl bg-stone-100 hover:bg-stone-200 text-xs text-slate-800 transition-colors cursor-pointer whitespace-nowrap shadow-2xs"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          <span className="font-medium truncate max-w-[160px]">{ev.title}</span>
                          <span className="text-slate-500 tabular-nums">{format(ev.startedAtMs, 'p')}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              {/* Customizable Per-Bug Category Alarms */}
              <section className="rounded-2xl bg-white border border-neutral-200/70 p-4 sm:p-6 shadow-xs space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base sm:text-lg font-medium text-slate-900 tracking-tight">
                      Bug Alarms by Category
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Assign custom alert sounds or mute specific production error types.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('bugs')}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Bug size={13} />
                    <span>{bugReports.length} logs</span>
                  </button>
                </div>

                <div className="divide-y divide-neutral-100">
                  {BUG_ALARM_CATEGORIES.map((cat) => {
                    const pref = bugAlarmConfig[cat.id];
                    const Icon = getBugCategoryIcon(cat.id);
                    const count = bugCountsByCategory[cat.id] || 0;

                    return (
                      <div
                        key={cat.id}
                        className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0 mt-0.5">
                            <Icon size={16} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-medium text-slate-900 truncate">{cat.label}</p>
                              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                                {count}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 leading-snug">{cat.description}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 pl-12 sm:pl-0">
                          <div className="w-36">
                            <CustomDropdown
                              compact
                              isBright
                              value={pref.tone}
                              onChange={(val) => {
                                const nextTone = val as MeetingAlarmToneId;
                                handleUpdateBugCategoryPref(cat.id, { tone: nextTone });
                                previewMeetingAlarmTone(nextTone, pref.volume);
                              }}
                              options={MEETING_ALARM_TONES.map((t) => ({
                                value: t.id,
                                label: t.label,
                              }))}
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => previewBugCategoryTone(cat.id, bugAlarmConfig)}
                            title={`Preview ${cat.shortLabel} tone`}
                            aria-label={`Preview ${cat.shortLabel} tone`}
                            className="w-9 h-9 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-700 flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Play size={13} />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateBugCategoryPref(cat.id, { vibrate: !pref.vibrate })
                            }
                            title={pref.vibrate ? 'Vibration on' : 'Vibration off'}
                            aria-label={`Toggle vibration for ${cat.label}`}
                            className={cn(
                              'w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer',
                              pref.vibrate
                                ? 'bg-purple-100 text-[#5B2E91]'
                                : 'bg-stone-100 text-slate-400 hover:text-slate-700'
                            )}
                          >
                            <Vibrate size={14} />
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateBugCategoryPref(cat.id, { enabled: !pref.enabled })
                            }
                            className={cn(
                              'min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-2xs',
                              pref.enabled
                                ? 'bg-[#5B2E91] text-white hover:bg-[#4A2377]'
                                : 'bg-stone-100 text-slate-600 hover:bg-stone-200'
                            )}
                          >
                            {pref.enabled ? 'On' : 'Off'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {/* TAB 2: VISITORS */}
          {activeTab === 'visitors' && (
            <section className="rounded-2xl bg-white border border-neutral-200/70 p-4 sm:p-6 shadow-xs space-y-6">
              {/* Header & Day/Week Toggle */}
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div>
                  <h1 className="text-lg sm:text-xl font-medium text-slate-900 tracking-tight">
                    Visitors & Meeting Joins
                  </h1>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                    {resolvedRangeBounds.label} · {trafficAnalytics.todayVisitors} people today ·{' '}
                    {trafficAnalytics.todayMeetingJoins} joined today
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Group analytics by day or week"
                  className="grid grid-cols-2 sm:inline-flex items-center p-1 bg-stone-100 rounded-xl w-full sm:w-auto"
                >
                  <button
                    type="button"
                    onClick={() => setGranularity('day')}
                    className={cn(
                      'min-h-[36px] px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      granularity === 'day'
                        ? 'bg-white text-[#5B2E91] shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    Per Day
                  </button>
                  <button
                    type="button"
                    onClick={() => setGranularity('week')}
                    className={cn(
                      'min-h-[36px] px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      granularity === 'week'
                        ? 'bg-white text-[#5B2E91] shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    Per Week
                  </button>
                </div>
              </div>

              {/* Range Presets */}
              <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-stone-100 rounded-xl w-full sm:w-auto">
                {(
                  [
                    { id: 'today', label: 'Today' },
                    { id: 'week', label: 'This Week' },
                    { id: '7d', label: '7 Days' },
                    { id: '30d', label: '30 Days' },
                    { id: 'all', label: 'All Time' },
                    { id: 'custom', label: 'Custom' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setRangePreset(preset.id)}
                    className={cn(
                      'min-h-[36px] px-2.5 sm:px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap text-center',
                      rangePreset === preset.id
                        ? 'bg-[#5B2E91] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {rangePreset === 'custom' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#FAF8FD] border border-[#EAE5F3]">
                  <label className="block space-y-1.5">
                    <span className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Calendar size={13} />
                      <span>From date</span>
                    </span>
                    <input
                      type="date"
                      value={customStartDate}
                      max={todayKey}
                      onChange={(e) => setCustomStartDate(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl bg-white border border-neutral-200 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#5B2E91] tabular-nums"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Calendar size={13} />
                      <span>To date</span>
                    </span>
                    <input
                      type="date"
                      value={customEndDate}
                      max={todayKey}
                      onChange={(e) => setCustomEndDate(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl bg-white border border-neutral-200 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#5B2E91] tabular-nums"
                    />
                  </label>
                </div>
              )}

              {trafficError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {trafficError}
                </div>
              )}

              {/* KPI Summary */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 py-4 border-y border-neutral-100">
                <div className="space-y-1 min-w-0">
                  <p className="text-xs text-slate-500 truncate">People visited</p>
                  <p className="text-2xl sm:text-3xl font-light text-slate-900 tabular-nums">
                    {trafficLoaded ? trafficAnalytics.totals.uniqueVisitors.toLocaleString() : '—'}
                  </p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {Math.round(
                      (trafficAnalytics.totals.uniqueVisitors / trafficAnalytics.daysCount) * 10
                    ) / 10}{' '}
                    avg / day
                  </p>
                </div>

                <div className="space-y-1 min-w-0">
                  <p className="text-xs text-slate-500 truncate">Joined meetings</p>
                  <p className="text-2xl sm:text-3xl font-light text-[#5B2E91] tabular-nums">
                    {trafficLoaded ? trafficAnalytics.totals.meetingJoins.toLocaleString() : '—'}
                  </p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {trafficAnalytics.totals.meetingJoinDevices} unique devices
                  </p>
                </div>

                <div className="space-y-1 min-w-0">
                  <p className="text-xs text-slate-500 truncate">Total visits</p>
                  <p className="text-2xl sm:text-3xl font-light text-slate-900 tabular-nums">
                    {trafficLoaded ? trafficAnalytics.totals.visits.toLocaleString() : '—'}
                  </p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {trafficAnalytics.totals.guestVisits} guest ·{' '}
                    {trafficAnalytics.totals.signedInVisits} signed in
                  </p>
                </div>

                <div className="space-y-1 min-w-0">
                  <p className="text-xs text-slate-500 truncate">Mobile share</p>
                  <p className="text-2xl sm:text-3xl font-light text-slate-900 tabular-nums">
                    {trafficLoaded ? `${trafficAnalytics.mobilePct}%` : '—'}
                  </p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {trafficAnalytics.totals.mobileVisitors} mobile ·{' '}
                    {trafficAnalytics.totals.desktopVisitors} desktop
                  </p>
                </div>
              </div>

              {/* Bar Chart */}
              {trafficLoaded && trafficAnalytics.chartRows.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="min-w-0">
                      {activeHighlightBar ? (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                          <span className="font-medium text-slate-900">{activeHighlightBar.sublabel}</span>
                          <span>·</span>
                          <span className="text-[#5B2E91] font-medium">
                            {activeHighlightBar.uniqueVisitors} people
                          </span>
                          <span>·</span>
                          <span>{activeHighlightBar.visits} visits</span>
                          <span>·</span>
                          <span>{activeHighlightBar.meetingJoins} joined</span>
                        </div>
                      ) : (
                        <span>Visitor trend</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 text-[11px] shrink-0">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#5B2E91] inline-block" />
                        People
                      </span>
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className="w-2.5 h-2.5 rounded-xs bg-stone-300 inline-block" />
                        Visits
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto pb-1">
                    <div
                      className="h-36 sm:h-44 flex items-end gap-1.5 sm:gap-2 px-3 pt-4 pb-2 rounded-xl bg-[#FAF8FD] border border-[#EAE5F3]"
                      style={{
                        minWidth:
                          trafficAnalytics.chartRows.length > 10
                            ? `${trafficAnalytics.chartRows.length * 30}px`
                            : '100%',
                      }}
                    >
                      {trafficAnalytics.chartRows.map((row, idx) => {
                        const visitsPct = Math.max(
                          row.visits > 0 ? 10 : 4,
                          Math.round((row.visits / trafficAnalytics.maxVisitorsInChart) * 100)
                        );
                        const peoplePct = Math.max(
                          row.uniqueVisitors > 0 ? 10 : 0,
                          Math.round((row.uniqueVisitors / trafficAnalytics.maxVisitorsInChart) * 100)
                        );
                        const isFocused = activeHighlightBar?.key === row.key;
                        const showAxisTick =
                          trafficAnalytics.chartRows.length <= 10 ||
                          idx === 0 ||
                          idx === trafficAnalytics.chartRows.length - 1 ||
                          idx % 4 === 0 ||
                          isFocused;

                        return (
                          <button
                            key={row.key}
                            type="button"
                            onMouseEnter={() => setHoveredBarKey(row.key)}
                            onFocus={() => setHoveredBarKey(row.key)}
                            onClick={() => setHoveredBarKey(row.key)}
                            className="flex-1 min-w-[24px] h-full flex flex-col justify-end items-center gap-1.5 group cursor-pointer focus:outline-none"
                          >
                            <div className="w-full max-w-[28px] flex-1 flex items-end justify-center gap-1">
                              <div
                                className={cn(
                                  'w-1/2 rounded-t-sm transition-all duration-150',
                                  isFocused
                                    ? 'bg-[#5B2E91]'
                                    : 'bg-[#5B2E91]/70 group-hover:bg-[#5B2E91]'
                                )}
                                style={{ height: `${peoplePct}%` }}
                              />
                              <div
                                className={cn(
                                  'w-1/2 rounded-t-sm transition-all duration-150',
                                  isFocused ? 'bg-stone-400' : 'bg-stone-200 group-hover:bg-stone-300'
                                )}
                                style={{ height: `${visitsPct}%` }}
                              />
                            </div>
                            <span
                              className={cn(
                                'text-[10px] tabular-nums whitespace-nowrap',
                                isFocused ? 'text-[#5B2E91] font-semibold' : 'text-slate-400'
                              )}
                            >
                              {showAxisTick ? row.label : ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Breakdown Table */}
              {trafficLoaded && (
                <div className="space-y-2">
                  {trafficAnalytics.tableRows.length === 0 ? (
                    <p className="px-2 py-6 text-center text-xs text-slate-500">
                      No visits recorded in this date range yet.
                    </p>
                  ) : (
                    <>
                      <div className="sm:hidden divide-y divide-neutral-100">
                        {visibleBreakdownRows.map((row) => {
                          const rowDevices = row.mobileVisitors + row.desktopVisitors;
                          const rowMobilePct =
                            rowDevices > 0 ? Math.round((row.mobileVisitors / rowDevices) * 100) : 0;
                          return (
                            <button
                              key={row.key}
                              type="button"
                              onClick={() => setHoveredBarKey(row.key)}
                              className="w-full py-3.5 text-left flex flex-col gap-1 active:bg-stone-50 transition-colors cursor-pointer"
                            >
                              <div className="flex items-baseline justify-between gap-3">
                                <span className="text-sm font-medium text-slate-900">{row.sublabel}</span>
                                <span className="text-xs font-medium text-[#5B2E91] tabular-nums whitespace-nowrap shrink-0">
                                  {row.uniqueVisitors.toLocaleString()} people · {row.visits.toLocaleString()} visits
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 tabular-nums">
                                {row.meetingJoins.toLocaleString()} joined · {row.guestVisits.toLocaleString()} guest ·{' '}
                                {row.signedInVisits.toLocaleString()} signed in
                                {rowDevices > 0 ? ` · ${rowMobilePct}% mobile` : ''}
                              </p>
                            </button>
                          );
                        })}
                      </div>

                      <div className="hidden sm:block">
                        <div className="grid grid-cols-12 gap-3 px-3 py-2 text-[11px] font-medium text-slate-400 border-b border-neutral-100">
                          <span className="col-span-4">{granularity === 'week' ? 'Week' : 'Date'}</span>
                          <span className="col-span-2 text-right">People</span>
                          <span className="col-span-2 text-right">Visits</span>
                          <span className="col-span-2 text-right">Joined</span>
                          <span className="col-span-2 text-right">Guest / Mobile</span>
                        </div>
                        <div className="divide-y divide-neutral-100">
                          {visibleBreakdownRows.map((row) => {
                            const rowDevices = row.mobileVisitors + row.desktopVisitors;
                            const rowMobilePct =
                              rowDevices > 0 ? Math.round((row.mobileVisitors / rowDevices) * 100) : 0;
                            return (
                              <div
                                key={row.key}
                                onMouseEnter={() => setHoveredBarKey(row.key)}
                                className="grid grid-cols-12 gap-3 px-3 py-3 hover:bg-stone-50 text-xs transition-colors items-center rounded-lg"
                              >
                                <span className="col-span-4 font-medium text-slate-800 truncate">
                                  {row.sublabel}
                                </span>
                                <span className="col-span-2 text-right font-medium text-[#5B2E91] tabular-nums">
                                  {row.uniqueVisitors.toLocaleString()}
                                </span>
                                <span className="col-span-2 text-right text-slate-700 tabular-nums">
                                  {row.visits.toLocaleString()}
                                </span>
                                <span className="col-span-2 text-right text-slate-700 tabular-nums">
                                  {row.meetingJoins.toLocaleString()}
                                </span>
                                <span className="col-span-2 text-right text-slate-400 tabular-nums">
                                  {row.guestVisits.toLocaleString()}g · {rowDevices > 0 ? `${rowMobilePct}%m` : '—'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {trafficAnalytics.tableRows.length > 14 && (
                        <div className="pt-2 text-center">
                          <button
                            type="button"
                            onClick={() => setShowAllRows((prev) => !prev)}
                            className="min-h-[40px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
                          >
                            {showAllRows
                              ? 'Show fewer'
                              : `Show all ${trafficAnalytics.tableRows.length} entries`}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </section>
          )}

          {/* TAB 3: BUGS */}
          {activeTab === 'bugs' && (
            <section className="rounded-2xl bg-white border border-neutral-200/70 p-4 sm:p-6 shadow-xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h1 className="text-lg sm:text-xl font-medium text-slate-900 tracking-tight">
                    Live Bug Stream
                  </h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Real-time error reports from production browsers (preview noise excluded).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('alarms')}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
                >
                  <BellRing size={13} />
                  <span>Alarm Sounds</span>
                </button>
              </div>

              {/* Filter Tabs */}
              <div className="flex flex-wrap gap-1.5 p-1 bg-stone-100 rounded-xl w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setBugFilter('all')}
                  className={cn(
                    'min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                    bugFilter === 'all' ? 'bg-[#5B2E91] text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  All ({bugReports.length})
                </button>
                {BUG_ALARM_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setBugFilter(cat.id)}
                    className={cn(
                      'min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      bugFilter === cat.id
                        ? 'bg-[#5B2E91] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    {cat.shortLabel} ({bugCountsByCategory[cat.id]})
                  </button>
                ))}
              </div>

              {filteredBugs.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                    <Check size={18} />
                  </div>
                  <p className="text-sm font-medium text-slate-900">No matching bug reports</p>
                  <p className="text-xs text-slate-500">
                    New production errors ring according to your Bug Alarm settings.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-neutral-100">
                  {filteredBugs.map((bug) => {
                    const Icon = getBugCategoryIcon(bug.categoryId);
                    const isExpanded = expandedBugId === bug.id;
                    const catLabel =
                      BUG_ALARM_CATEGORIES.find((c) => c.id === bug.categoryId)?.shortLabel || 'Bug';

                    return (
                      <div key={bug.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 mt-0.5">
                              <Icon size={15} />
                            </div>
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 tabular-nums">
                                <span className="font-semibold text-rose-600">{catLabel}</span>
                                <span>·</span>
                                <span>{bug.source}</span>
                                <span>·</span>
                                <span>{format(bug.createdAtMs, 'MMM d, p')}</span>
                              </div>
                              <p className="text-sm text-slate-900 leading-snug break-words">
                                {bug.errorMessage}
                              </p>
                              {(bug.pageUrl || bug.deviceInfo || bug.userEmail) && (
                                <p className="text-[11px] text-slate-500 truncate">
                                  {[bug.pageUrl, bug.userEmail, bug.deviceInfo]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {bug.stack && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedBugId((prev) => (prev === bug.id ? null : bug.id))
                                }
                                title="Toggle stack trace"
                                aria-label="Toggle stack trace"
                                className="w-8 h-8 rounded-lg bg-stone-100 hover:bg-stone-200 text-slate-600 flex items-center justify-center transition-colors cursor-pointer"
                              >
                                {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={deletingBugId === bug.id}
                              onClick={() => void handleDeleteBug(bug.id)}
                              title="Resolve and clear error"
                              aria-label="Resolve and clear error"
                              className="w-8 h-8 rounded-lg bg-stone-100 hover:bg-rose-100 text-slate-500 hover:text-rose-600 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        {isExpanded && bug.stack && (
                          <pre className="p-3 rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] text-[11px] font-mono text-slate-700 overflow-x-auto whitespace-pre-wrap break-all">
                            {bug.stack}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* TAB 4: COUNTER */}
          {activeTab === 'counter' && (
            <div className="space-y-5">
              <section className="rounded-2xl bg-white border border-neutral-200/70 p-6 sm:p-8 flex flex-col items-center text-center space-y-6 shadow-xs">
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-mono text-slate-400">Live session total</span>
                  <button
                    type="button"
                    disabled={refreshingStats}
                    onClick={() => void fetchCounterStats()}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-stone-100 hover:bg-stone-200 text-xs text-slate-700 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw size={12} className={refreshingStats ? 'animate-spin' : ''} />
                    <span>Refresh</span>
                  </button>
                </div>

                <h1 className="text-xl sm:text-3xl font-light tracking-tight text-slate-900">
                  Total Meetings Completed
                </h1>

                <div
                  className="flex items-center justify-center gap-2 sm:gap-3.5"
                  aria-live="polite"
                  aria-label={`Total meetings done: ${displayCount}`}
                >
                  {paddedDigits.map((digit, index) => (
                    <DigitalDigitCell key={`${index}-${paddedDigits.length}`} digit={digit} dark={false} />
                  ))}
                </div>

                {isLoaded && (
                  <p className="text-xs text-slate-500 tabular-nums">
                    {breakdown.standard} standard rooms · {breakdown.pmi} PMI sessions
                  </p>
                )}
              </section>

              <section className="rounded-2xl bg-white border border-neutral-200/70 p-5 sm:p-6 space-y-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="text-xs font-mono text-slate-400">Meeting rating</span>
                    <div className="flex items-baseline gap-2.5">
                      <span className="text-3xl font-light text-slate-900 tabular-nums">
                        {ratingSummary.avg}
                      </span>
                      <span className="text-xs text-slate-400">/ 5.0</span>
                      <div className="flex items-center gap-0.5 ml-1">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            size={14}
                            className={
                              s <= Math.round(Number(ratingSummary.avg))
                                ? 'fill-amber-400 text-amber-400'
                                : 'text-slate-200'
                            }
                          />
                        ))}
                      </div>
                    </div>
                    <p className="text-xs text-slate-500">
                      {ratingSummary.total === 0
                        ? 'No ratings recorded yet'
                        : `Based on ${ratingSummary.total} participant ${ratingSummary.total === 1 ? 'review' : 'reviews'}`}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigate('/feedback')}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-stone-100 hover:bg-stone-200 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>View Feedback</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                {ratingSummary.total > 0 && (
                  <div className="space-y-2 pt-3 border-t border-neutral-100">
                    {[5, 4, 3, 2, 1].map((star, idx) => {
                      const count = ratingSummary.counts[idx];
                      const pct = Math.round((count / ratingSummary.total) * 100);
                      return (
                        <div key={star} className="flex items-center gap-3 text-xs">
                          <span className="w-8 font-mono text-slate-500 tabular-nums">{star}★</span>
                          <div className="flex-1 h-1.5 bg-stone-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#5B2E91] rounded-full transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-8 text-right font-mono text-slate-400 tabular-nums">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </main>

        {/* Mobile Sticky Thumb Bottom Tab Bar */}
        <nav
          aria-label="Mobile Admin Tabs"
          className="sm:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-neutral-200/70 px-2 pt-1.5 pb-2"
        >
          <div className="grid grid-cols-4 gap-1 max-w-md mx-auto">
            {(
              [
                { id: 'alarms', label: 'Alarms', icon: BellRing },
                { id: 'visitors', label: 'Visitors', icon: Activity },
                { id: 'bugs', label: 'Bugs', icon: Bug, count: bugReports.length },
                { id: 'counter', label: 'Counter', icon: Hash },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectAdminTab(tab.id)}
                  className={cn(
                    'relative flex flex-col items-center justify-center min-h-[48px] rounded-xl text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap',
                    active ? 'text-[#5B2E91] bg-purple-50/70' : 'text-slate-500 hover:text-slate-800'
                  )}
                >
                  <Icon size={17} />
                  <span className="mt-0.5">{tab.label}</span>
                  {'count' in tab && tab.count > 0 && (
                    <span className="absolute top-1.5 right-3 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-mono flex items-center justify-center tabular-nums">
                      {tab.count > 99 ? '99+' : tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {showInstallGuideModal && (
          <InstallGuideSheet
            isIOS={isIOS}
            isInIframe={isInIframe}
            theme="light"
            onClose={() => setShowInstallGuideModal(false)}
          />
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // PUBLIC LIVE COUNTER VIEW (Clean Minimalist Swiss UI — Zero Admin Exposure)
  // ---------------------------------------------------------------------------
  return (
    <div className="min-h-screen bg-[#FBFBFA] text-slate-900 flex flex-col justify-between px-4 py-5 sm:px-8 sm:py-10 md:px-12 md:py-12 selection:bg-stone-200">
      <header className="w-full max-w-5xl mx-auto flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => navigate(user ? '/dashboard' : '/')}
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
        >
          <ArrowLeft size={16} />
          <span>{user ? 'Dashboard' : 'Home'}</span>
        </button>

        <div className="flex items-center gap-3 sm:gap-4 shrink-0">
          {!user && (
            <button
              type="button"
              onClick={() => void login()}
              disabled={isLoggingIn}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap min-h-[44px] px-2"
            >
              <LogIn size={13} />
              <span>{isLoggingIn ? 'Signing in...' : 'Sign in'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/')}
            className="inline-flex items-center gap-2 cursor-pointer min-h-[44px] whitespace-nowrap shrink-0"
          >
            <img
              src="/forum-logo.png?v=2"
              alt="Forum"
              referrerPolicy="no-referrer"
              className="w-6 h-6 rounded-md object-contain"
            />
            <span className="text-sm font-medium text-slate-900 tracking-tight">Forum</span>
          </button>
        </div>
      </header>

      <main className="w-full max-w-5xl mx-auto flex flex-col items-center justify-center text-center py-8 sm:py-12 space-y-8 sm:space-y-12">
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-4xl font-light tracking-tight text-slate-900 text-balance">
            Total Meetings Completed
          </h1>
        </div>

        <div className="space-y-3 sm:space-y-4">
          <div
            className="flex items-center justify-center gap-2 sm:gap-3.5 md:gap-4"
            aria-live="polite"
            aria-label={`Total meetings done: ${displayCount}`}
          >
            {paddedDigits.map((digit, index) => (
              <DigitalDigitCell key={`${index}-${paddedDigits.length}`} digit={digit} />
            ))}
          </div>

          {isLoaded && (
            <p className="text-xs text-slate-400 tabular-nums">
              {breakdown.standard} standard rooms · {breakdown.pmi} PMI sessions
            </p>
          )}
        </div>

        <section className="w-full max-w-xl bg-white shadow-sm rounded-2xl sm:rounded-3xl p-5 sm:p-8 text-left space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="text-xs font-mono text-slate-400">Meeting rating</span>
              <div className="flex items-baseline gap-2.5">
                <span className="text-3xl font-light text-slate-900 tabular-nums">
                  {ratingSummary.avg}
                </span>
                <span className="text-xs text-slate-400">/ 5.0</span>
                <div className="flex items-center gap-0.5 ml-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      size={14}
                      className={
                        s <= Math.round(Number(ratingSummary.avg))
                          ? 'fill-emerald-600 text-emerald-700'
                          : 'text-slate-200'
                      }
                    />
                  ))}
                </div>
              </div>
              <p className="text-xs text-slate-500">
                {ratingSummary.total === 0
                  ? 'No ratings recorded yet'
                  : `Based on ${ratingSummary.total} participant ${ratingSummary.total === 1 ? 'review' : 'reviews'}`}
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigate('/feedback')}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-xs font-medium text-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>View Feedback</span>
              <ArrowRight size={14} />
            </button>
          </div>

          {ratingSummary.total > 0 && (
            <div className="space-y-2 pt-3 border-t border-stone-100">
              {[5, 4, 3, 2, 1].map((star, idx) => {
                const count = ratingSummary.counts[idx];
                const pct = Math.round((count / ratingSummary.total) * 100);
                return (
                  <div key={star} className="flex items-center gap-3 text-xs">
                    <span className="w-8 font-mono text-slate-500 tabular-nums">{star}★</span>
                    <div className="flex-1 h-1.5 bg-stone-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 rounded-full transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-8 text-right font-mono text-slate-400 tabular-nums">{count}</span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/')}
            className="inline-flex items-center gap-2 min-h-[44px] px-5 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-medium transition-colors duration-150 ease-out whitespace-nowrap cursor-pointer"
          >
            <Video size={15} />
            <span>Start a Meeting</span>
          </button>
        </div>
      </main>

      <footer className="w-full max-w-5xl mx-auto text-center pt-4">
        <p className="text-xs font-mono text-slate-400 tracking-wider">
          komu-forum.vercel.app/stats
        </p>
      </footer>
    </div>
  );
}
