import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Video,
  Star,
  ArrowRight,
  Calendar,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { format, startOfWeek, subDays, eachDayOfInterval } from 'date-fns';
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

type TrafficRangePreset = 'today' | 'week' | '7d' | '30d' | 'all' | 'custom';
type TrafficGranularity = 'day' | 'week';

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

// Group unlinked historical timestamps (separated by >25 min gaps) into distinct completed sessions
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

function DigitalDigitCell({ digit }: { digit: string }) {
  return (
    <div
      className="relative flex items-center justify-center w-11 h-16 sm:w-16 sm:h-28 md:w-20 md:h-32 bg-[#111317] rounded-xl sm:rounded-2xl shadow-sm select-none overflow-hidden"
      aria-hidden="true"
    >
      <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-white/[0.07]" />
      <span className="font-mono font-medium text-3xl sm:text-6xl md:text-7xl text-[#FBFBFA] tabular-nums tracking-tight leading-none transition-transform duration-150 ease-out">
        {digit}
      </span>
    </div>
  );
}

export default function MeetingsCountPage() {
  const navigate = useNavigate();
  const { user, login, isLoggingIn } = useAuth();
  const isStatsOwner = isStatsOwnerUser(user);

  const [targetCount, setTargetCount] = useState<number>(0);
  const [breakdown, setBreakdown] = useState<{ standard: number; pmi: number }>({ standard: 0, pmi: 0 });
  const [displayCount, setDisplayCount] = useState<number>(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const [ratings, setRatings] = useState<number[]>([]);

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

  const animatedValRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useDocumentSeo({
    title: 'Komu Forum Live Meeting Counter — Real-Time Hosted Sessions',
    description:
      'Live split-flap counter tracking completed and active Komu Forum video meetings, Personal Meeting Room sessions, and guest feedback ratings.',
    canonicalPath: '/stats',
    keywords: ['Komu Forum live meetings', 'video meeting statistics', 'Personal Meeting ID usage'],
  });

  useEffect(() => {
    const meetingRoomIds = new Set<string>();
    const roomDocsMap = new Map<
      string,
      {
        sessionLogs: SessionWindow[];
        sessionCount: number;
        archivedSessionCount: number;
      }
    >();
    const feedbackEventsByRoom = new Map<string, EventSignal[]>();
    const recordingEventsByRoom = new Map<string, EventSignal[]>();
    const noteEventsByRoom = new Map<string, EventSignal[]>();

    let meetingsReady = false;
    let roomsReady = false;

    const recomputeTotal = () => {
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

      setTargetCount(totalSum);
      setBreakdown({ standard: standardTotal, pmi: pmiTotal });
      if (meetingsReady || roomsReady) {
        setIsLoaded(true);
      }
    };

    const unsubMeetings = onSnapshot(
      collection(db, 'meetings'),
      (snap) => {
        meetingRoomIds.clear();
        snap.docs.forEach((d) => {
          const data = d.data();
          const key = typeof data?.roomId === 'string' && data.roomId.trim() ? data.roomId.trim() : d.id;
          meetingRoomIds.add(key);
        });
        meetingsReady = true;
        recomputeTotal();
      },
      (err) => {
        console.warn('[MeetingsCountPage] meetings snapshot notice:', err);
        meetingsReady = true;
        recomputeTotal();
      }
    );

    const unsubRooms = onSnapshot(
      collection(db, 'rooms'),
      (snap) => {
        roomDocsMap.clear();
        snap.docs.forEach((d) => {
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
        roomsReady = true;
        recomputeTotal();
      },
      (err) => {
        console.warn('[MeetingsCountPage] rooms snapshot notice:', err);
        roomsReady = true;
        recomputeTotal();
      }
    );

    const unsubFeedback = onSnapshot(
      collection(db, 'meetingFeedback'),
      (snap) => {
        const list: number[] = [];
        feedbackEventsByRoom.clear();

        snap.docs.forEach((d) => {
          const data = d.data() || {};
          if (data.category === 'error_report') return;

          const r = Number(data.rating || 0);
          if (r >= 1 && r <= 5) {
            list.push(r);
          }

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

        setRatings(list);
        recomputeTotal();
      },
      (err) => {
        console.warn('[MeetingsCountPage] feedback snapshot notice:', err);
      }
    );

    const unsubRecordings = onSnapshot(
      collection(db, 'recordings'),
      (snap) => {
        recordingEventsByRoom.clear();
        snap.docs.forEach((d) => {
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
        recomputeTotal();
      },
      (err) => {
        console.warn('[MeetingsCountPage] recordings snapshot notice:', err);
      }
    );

    const unsubNotes = onSnapshot(
      collection(db, 'notes'),
      (snap) => {
        noteEventsByRoom.clear();
        snap.docs.forEach((d) => {
          const data = d.data() || {};
          if (data.type !== 'transcript' && data.type !== 'summary') return;
          const roomId = typeof data.roomId === 'string' ? data.roomId.trim() : '';
          if (!roomId) return;
          const ts = toTimestampMs(data.createdAt) || toTimestampMs(data.updatedAt);
          const arr = noteEventsByRoom.get(roomId) || [];
          arr.push({ ts });
          noteEventsByRoom.set(roomId, arr);
        });
        recomputeTotal();
      },
      (err) => {
        console.warn('[MeetingsCountPage] notes snapshot notice:', err);
      }
    );

    return () => {
      unsubMeetings();
      unsubRooms();
      unsubFeedback();
      unsubRecordings();
      unsubNotes();
    };
  }, []);

  // Exclusive live subscription to siteTrafficDaily ONLY for verified owner admin
  useEffect(() => {
    if (!isStatsOwner) {
      setTrafficDays([]);
      setTrafficLoaded(false);
      setTrafficError(null);
      return;
    }

    const trafficPath = 'siteTrafficDaily';
    const q = query(collection(db, trafficPath), orderBy('dateKey', 'desc'), limit(365));

    const unsubTraffic = onSnapshot(
      q,
      (snap) => {
        const records: SiteTrafficDayRecord[] = snap.docs.map((docSnap) => {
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
        });
        setTrafficDays(records);
        setTrafficLoaded(true);
        setTrafficError(null);
      },
      (error) => {
        setTrafficLoaded(true);
        const code = String((error as any)?.code || '').toLowerCase();
        if (code === 'permission-denied') {
          setTrafficError(
            'Visitor analytics require the updated Firestore rules to be published in Firebase Console.'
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
      const startKey = formatLocalDateKey(weekStart);
      return {
        startKey,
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
          const existing = byKey.get(key);
          return (
            existing || {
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
    const activeWeekStartKey = formatLocalDateKey(startOfWeek(new Date(), { weekStartsOn: 1 }));
    const thisWeekVisitors = trafficDays
      .filter((d) => d.dateKey >= activeWeekStartKey && d.dateKey <= todayKey)
      .reduce((sum, d) => sum + d.uniqueVisitors, 0);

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
      thisWeekVisitors,
      daysCount: Math.max(1, dailySeries.length),
    };
  }, [trafficDays, resolvedRangeBounds, granularity, todayKey]);

  useEffect(() => {
    setShowAllRows(false);
  }, [rangePreset, granularity]);

  // Smooth cubic count-up animation whenever targetCount loads or increases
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

    const durationMs = fromVal === 0 ? 1300 : 520;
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

  return (
    <div className="min-h-screen bg-[#FBFBFA] text-slate-900 flex flex-col justify-between px-4 py-5 sm:px-8 sm:py-10 md:px-12 md:py-12 selection:bg-stone-200">
      {/* Top Minimal Navigation */}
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
              className="text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap min-h-[44px] px-1"
            >
              {isLoggingIn ? 'Signing in...' : 'Sign in'}
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/')}
            className="inline-flex items-center gap-2 cursor-pointer min-h-[44px] whitespace-nowrap shrink-0"
          >
            <img src="/forum-logo.png?v=2" alt="Forum" referrerPolicy="no-referrer" className="w-6 h-6 rounded-md object-contain" />
            <span className="text-sm font-medium text-slate-900 tracking-tight">Forum</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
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

        {/* Exclusive Owner Visitor & Meeting Join Analytics */}
        {isStatsOwner && (
          <section
            aria-label="Exclusive visitor analytics"
            className="w-full bg-white shadow-sm rounded-2xl sm:rounded-3xl p-4 sm:p-8 text-left space-y-6"
          >
            {/* Header Row */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-emerald-800">
                  Owner Analytics · Private
                </p>
                <h2 className="text-xl sm:text-2xl font-medium tracking-tight text-slate-900">
                  Visitors & Meeting Joins
                </h2>
                <p className="text-xs text-slate-500 tabular-nums leading-relaxed">
                  {resolvedRangeBounds.label} · {trafficAnalytics.todayVisitors} today ·{' '}
                  {trafficAnalytics.todayMeetingJoins} joined today
                </p>
              </div>

              {/* Per Day / Per Week Grouping Toggle */}
              <div
                role="group"
                aria-label="Group analytics by day or week"
                className="grid grid-cols-2 sm:inline-flex items-center p-1 bg-stone-100 rounded-xl w-full sm:w-auto"
              >
                <button
                  type="button"
                  onClick={() => setGranularity('day')}
                  className={cn(
                    'min-h-[40px] px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                    granularity === 'day'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  Per Day
                </button>
                <button
                  type="button"
                  onClick={() => setGranularity('week')}
                  className={cn(
                    'min-h-[40px] px-4 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                    granularity === 'week'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  Per Week
                </button>
              </div>
            </div>

            {/* Range Preset Filter Bar (Balanced 3x2 grid on mobile, inline on desktop) */}
            <div className="grid grid-cols-3 sm:inline-flex sm:flex-nowrap items-center gap-1 p-1 bg-[#F7F7F4] rounded-xl w-full sm:w-auto">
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
                    'min-h-[38px] px-2.5 sm:px-3.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap text-center',
                    rangePreset === preset.id
                      ? 'bg-emerald-700 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Custom Date Span Pickers */}
            {rangePreset === 'custom' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 sm:p-4 rounded-2xl bg-[#F7F7F4]">
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <Calendar size={13} />
                    <span>From date</span>
                  </span>
                  <input
                    type="date"
                    value={customStartDate}
                    max={todayKey}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/25 tabular-nums"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <Calendar size={13} />
                    <span>To date</span>
                  </span>
                  <input
                    type="date"
                    value={customEndDate}
                    max={todayKey}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/25 tabular-nums"
                  />
                </label>
              </div>
            )}

            {trafficError && (
              <div className="p-3.5 rounded-xl bg-rose-50 text-xs text-rose-800 leading-relaxed">
                {trafficError}
              </div>
            )}

            {/* Clean Hairline KPI Summary Band (Zero Nested Box Clutter) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-5 py-4 border-y border-stone-100">
              <div className="space-y-1 min-w-0">
                <p className="text-xs text-slate-500 whitespace-nowrap truncate">
                  People visited
                </p>
                <p className="text-2xl sm:text-3xl font-light text-slate-900 tabular-nums">
                  {trafficLoaded ? trafficAnalytics.totals.uniqueVisitors.toLocaleString() : '—'}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {Math.round(
                    (trafficAnalytics.totals.uniqueVisitors / trafficAnalytics.daysCount) * 10
                  ) / 10}{' '}
                  avg / day
                </p>
              </div>

              <div className="space-y-1 min-w-0">
                <p className="text-xs text-slate-500 whitespace-nowrap truncate">
                  Joined meetings
                </p>
                <p className="text-2xl sm:text-3xl font-light text-emerald-800 tabular-nums">
                  {trafficLoaded ? trafficAnalytics.totals.meetingJoins.toLocaleString() : '—'}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {trafficAnalytics.totals.meetingJoinDevices} unique devices
                </p>
              </div>

              <div className="space-y-1 min-w-0">
                <p className="text-xs text-slate-500 whitespace-nowrap truncate">
                  Total visits
                </p>
                <p className="text-2xl sm:text-3xl font-light text-slate-900 tabular-nums">
                  {trafficLoaded ? trafficAnalytics.totals.visits.toLocaleString() : '—'}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {trafficAnalytics.totals.guestVisits} guest ·{' '}
                  {trafficAnalytics.totals.signedInVisits} signed in
                </p>
              </div>

              <div className="space-y-1 min-w-0">
                <p className="text-xs text-slate-500 whitespace-nowrap truncate">
                  Mobile share
                </p>
                <p className="text-2xl sm:text-3xl font-light text-slate-900 tabular-nums">
                  {trafficLoaded ? `${trafficAnalytics.mobilePct}%` : '—'}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {trafficAnalytics.totals.mobileVisitors} mobile ·{' '}
                  {trafficAnalytics.totals.desktopVisitors} desktop
                </p>
              </div>
            </div>

            {/* Responsive Interactive Bar Trend Chart */}
            {trafficLoaded && trafficAnalytics.chartRows.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
                  <div className="min-w-0">
                    {activeHighlightBar ? (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        <span className="font-medium text-slate-900">
                          {activeHighlightBar.sublabel}
                        </span>
                        <span>·</span>
                        <span className="text-emerald-800 font-medium">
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
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-700 inline-block" />
                      People
                    </span>
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="w-2.5 h-2.5 rounded-xs bg-slate-300 inline-block" />
                      Visits
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto pb-1">
                  <div
                    className="h-36 sm:h-44 flex items-end gap-1.5 sm:gap-2 px-2.5 pt-4 pb-2 rounded-2xl bg-[#FBFBFA]"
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
                          title={`${row.sublabel}: ${row.uniqueVisitors} people, ${row.visits} visits, ${row.meetingJoins} joined`}
                        >
                          <div className="w-full max-w-[28px] flex-1 flex items-end justify-center gap-1">
                            <div
                              className={cn(
                                'w-1/2 rounded-t-sm transition-all duration-150',
                                isFocused
                                  ? 'bg-emerald-700'
                                  : 'bg-emerald-600/80 group-hover:bg-emerald-700'
                              )}
                              style={{ height: `${peoplePct}%` }}
                            />
                            <div
                              className={cn(
                                'w-1/2 rounded-t-sm transition-all duration-150',
                                isFocused ? 'bg-slate-400' : 'bg-stone-200 group-hover:bg-slate-300'
                              )}
                              style={{ height: `${visitsPct}%` }}
                            />
                          </div>
                          <span
                            className={cn(
                              'text-[10px] tabular-nums whitespace-nowrap',
                              isFocused ? 'text-slate-900 font-medium' : 'text-slate-400'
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

            {/* Breakdown List (Mobile-First Stacked Rows -> Desktop Table) */}
            {trafficLoaded && (
              <div className="space-y-2">
                {trafficAnalytics.tableRows.length === 0 ? (
                  <p className="px-2 py-6 text-center text-xs text-slate-400">
                    No visits recorded in this date range yet. Visits and meeting joins log automatically across all devices.
                  </p>
                ) : (
                  <>
                    {/* Mobile Clean Tap Rows (< sm) */}
                    <div className="sm:hidden divide-y divide-stone-100">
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
                              <span className="text-sm font-medium text-slate-900">
                                {row.sublabel}
                              </span>
                              <span className="text-xs font-medium text-emerald-800 tabular-nums whitespace-nowrap shrink-0">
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

                    {/* Desktop Aligned Data Table (sm+) */}
                    <div className="hidden sm:block">
                      <div className="grid grid-cols-12 gap-3 px-3 py-2 text-[11px] font-medium text-slate-400 border-b border-stone-100">
                        <span className="col-span-4">{granularity === 'week' ? 'Week' : 'Date'}</span>
                        <span className="col-span-2 text-right">People</span>
                        <span className="col-span-2 text-right">Visits</span>
                        <span className="col-span-2 text-right">Joined</span>
                        <span className="col-span-2 text-right">Guest / Mobile</span>
                      </div>
                      <div className="divide-y divide-stone-100/80">
                        {visibleBreakdownRows.map((row) => {
                          const rowDevices = row.mobileVisitors + row.desktopVisitors;
                          const rowMobilePct =
                            rowDevices > 0 ? Math.round((row.mobileVisitors / rowDevices) * 100) : 0;
                          return (
                            <div
                              key={row.key}
                              onMouseEnter={() => setHoveredBarKey(row.key)}
                              className="grid grid-cols-12 gap-3 px-3 py-3 hover:bg-[#F7F7F4] text-xs transition-colors items-center rounded-xl"
                            >
                              <span className="col-span-4 font-medium text-slate-800 truncate">
                                {row.sublabel}
                              </span>
                              <span className="col-span-2 text-right font-medium text-emerald-800 tabular-nums">
                                {row.uniqueVisitors.toLocaleString()}
                              </span>
                              <span className="col-span-2 text-right text-slate-700 tabular-nums">
                                {row.visits.toLocaleString()}
                              </span>
                              <span className="col-span-2 text-right text-slate-700 tabular-nums">
                                {row.meetingJoins.toLocaleString()}
                              </span>
                              <span className="col-span-2 text-right text-slate-500 tabular-nums">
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
                          className="min-h-[40px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-xs font-medium text-slate-700 transition-colors cursor-pointer"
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

        {/* Meeting Ratings Overview Card */}
        <section className="w-full max-w-xl bg-white shadow-sm rounded-2xl sm:rounded-3xl p-5 sm:p-8 text-left space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <span className="text-xs font-mono text-slate-400">
                Meeting rating
              </span>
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

      {/* Quiet Footer */}
      <footer className="w-full max-w-5xl mx-auto text-center pt-4">
        <p className="text-xs font-mono text-slate-400 tracking-wider">
          komu-forum.vercel.app/stats
        </p>
      </footer>
    </div>
  );
}
