import * as React from 'react';
import { useState, useEffect, lazy, Suspense } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Video, Calendar, Plus, Search, Settings, Clock, 
  MessageSquare, Users, ChevronRight, ChevronDown, LogOut, 
  LayoutDashboard, FileText, Bell, RefreshCw, X, MoreVertical, Globe,
  Copy, Check, Monitor, ChevronLeft, Calendar as CalendarIcon,
  Filter, Grid, List as ListIcon, Trash2, Edit2, Menu,
  Paperclip, FolderUp, ArrowUpRight, Download, Send, Share2, Layers,
  FileCheck, HardDrive, ShieldCheck, ArrowRight, ArrowLeft, Upload, Mail, Star,
  SlidersHorizontal, Sun, Moon
} from 'lucide-react';
import { downloadStyledTranscript } from '../utils/transcriptExport';
import { motion, AnimatePresence } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { db, auth, komuDb, komuAuth, googleProvider } from '../firebase';
import { collection, query, where, onSnapshot, addDoc, Timestamp, orderBy, doc, setDoc, writeBatch, deleteDoc, updateDoc, getDocs, getDoc, arrayUnion, serverTimestamp } from 'firebase/firestore';
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { format, isToday, isTomorrow, isYesterday, parseISO } from 'date-fns';
import { cn } from '../lib/utils';
import { downloadICSFile, getGoogleCalendarUrl } from '../utils/calendarExport';
import {
  getPushPreferences,
  savePushPreferences,
  getNotificationSupportStatus,
  registerForumServiceWorker,
  requestForumNotificationPermission,
  triggerForumPushNotification
} from '../utils/pushNotifications';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import FocusTagsInput from '../components/FocusTagsInput';
import SpotlightTour, { TourStep } from '../components/SpotlightTour';
import { UserPortfolio, loadLocalPortfolio, saveLocalPortfolio } from '../types/portfolio';
import { compressImageFile } from '../utils/imageCompress';
import {
  MEETING_WAVE_PALETTES,
  MeetingThemeMode,
  MeetingWaveColorId,
  getSavedMeetingTheme,
  saveMeetingTheme,
  getSavedMeetingWaveColor,
  saveMeetingWaveColor,
  isValidWaveColorId,
} from '../utils/meetingAppearance';
import { getRoomCreatorToken, issueRoomCreatorToken, purgeLegacyHostFlags } from '../utils/tabSessionLock';
import {
  SavedWhiteboardDoc,
  WhiteboardSavePolicy,
  downloadWhiteboardShapesAsPng,
  saveUserWhiteboardSnapshot,
} from '../utils/whiteboardSync';
import {
  getSavedUltraCleanAudio,
  saveUltraCleanAudio,
} from '../utils/audioSmoothing';
import WhiteboardPreviewCanvas from '../components/WhiteboardPreviewCanvas';

const MeetingCanvas = lazy(() => import('../components/MeetingCanvas'));
const ClipsBasic = lazy(() => import('../components/ClipsBasic'));
const ScheduleMeetingSidebar = lazy(() => import('../components/ScheduleMeetingSidebar'));
const DashboardCalendar = lazy(() => import('../components/DashboardCalendar'));

interface Meeting {
  id: string;
  title: string;
  description?: string;
  startTime: Date;
  endTime?: Date;
  recurrence?: 'none' | 'daily' | 'weekly' | 'monthly';
  roomId: string;
  hostId: string;
  hostName: string;
  tags?: string[];
  notes?: string;
  isKomu?: boolean;
  isGoogle?: boolean;
  isMeeting?: boolean;
  isInstant?: boolean;
  status?: string;
  lastActiveAtMs?: number;
  createdAtMs?: number;
  type?: 'event' | 'task' | 'focus' | 'meeting';
  coverImage?: string;
  invitedEmails?: string[];
  participants?: string[];
  acceptedUids?: string[];
  acceptedNames?: string[];
}

function getMeetingRecencyMs(m: Meeting): number {
  const candidates = [
    typeof m.lastActiveAtMs === 'number' ? m.lastActiveAtMs : 0,
    m.endTime ? m.endTime.getTime() : 0,
    m.startTime ? m.startTime.getTime() : 0,
    typeof m.createdAtMs === 'number' ? m.createdAtMs : 0,
  ];
  return Math.max(...candidates);
}

function isHistoricalMeeting(m: Meeting, nowMs = Date.now()): boolean {
  return (
    (typeof m.lastActiveAtMs === 'number' && m.lastActiveAtMs > 0) ||
    Boolean(m.isInstant) ||
    m.status === 'ended' ||
    m.startTime.getTime() < nowMs
  );
}

function formatHistoryTimestamp(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return 'Recently';
  if (isToday(d)) return `Today · ${format(d, 'h:mm a')}`;
  if (isYesterday(d)) return `Yesterday · ${format(d, 'h:mm a')}`;
  return format(d, 'MMM d, yyyy · h:mm a');
}

function getRoundedScheduleTime(offsetMins = 15): string {
  const target = new Date(Date.now() + offsetMins * 60000);
  const mins = target.getMinutes();
  const rounded = Math.ceil(mins / 15) * 15;
  target.setMinutes(rounded, 0, 0);
  return format(target, 'HH:mm');
}

function getNextHourTime(): string {
  const target = new Date();
  target.setHours(target.getHours() + 1, 0, 0, 0);
  return format(target, 'HH:mm');
}

function formatTimePreview(dateStr: string, timeStr: string, durationMins: number): string {
  if (!dateStr || !timeStr) return '';
  const start = new Date(`${dateStr}T${timeStr}`);
  if (Number.isNaN(start.getTime())) return '';
  const end = new Date(start.getTime() + durationMins * 60000);
  const dayLabel = isToday(start)
    ? 'Today'
    : isTomorrow(start)
      ? 'Tomorrow'
      : format(start, 'EEE, MMM d');
  return `${dayLabel} · ${format(start, 'h:mm a')} – ${format(end, 'h:mm a')}`;
}

function compressCoverImageFile(file: File): Promise<string> {
  return compressImageFile(file, 1200, 0.8);
}

type UserPresenceStatus = 'available' | 'away' | 'busy' | 'in_meeting' | 'offline';

function getPresenceMeta(
  rawStatus?: string,
  isOnline?: boolean,
  lastSeen?: string,
  inMeetingHeartbeat?: number | null
): { label: string; dotClass: string } {
  let normalized = rawStatus || (isOnline ? 'available' : 'offline');
  if (normalized === 'in_meeting') {
    const now = Date.now();
    const lastSeenMs = lastSeen ? new Date(lastSeen).getTime() : 0;
    const isStale =
      isOnline === false ||
      (typeof inMeetingHeartbeat === 'number' && inMeetingHeartbeat > 0
        ? now - inMeetingHeartbeat > 120_000
        : lastSeenMs > 0 && now - lastSeenMs > 180_000);
    if (isStale) {
      normalized = isOnline ? 'available' : 'offline';
    }
  }
  switch (normalized) {
    case 'in_meeting':
      return { label: 'In meeting', dotClass: 'bg-amber-500' };
    case 'busy':
      return { label: 'Busy', dotClass: 'bg-rose-500' };
    case 'away':
      return { label: 'Away', dotClass: 'bg-amber-400' };
    case 'offline':
      return { label: 'Offline', dotClass: 'bg-slate-300' };
    case 'available':
    default:
      return { label: 'Available', dotClass: 'bg-emerald-500' };
  }
}

function playNotificationChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };
    playTone(659.25, now, 0.18);
    playTone(880, now + 0.11, 0.25);
    setTimeout(() => ctx.close().catch(() => {}), 600);
  } catch {
    // Ignore autoplay errors
  }
}

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  console.error(`Firestore Error [${operationType}] on [${path}]:`, error);
}

export default function Dashboard() {
  const { user, loading: authLoading, preferences, updatePreferences, login, isLoggingIn, logout } = useAuth();
  const [meetingThemePref, setMeetingThemePref] = useState<MeetingThemeMode>(() => getSavedMeetingTheme());
  const [meetingWaveColorPref, setMeetingWaveColorPref] = useState<MeetingWaveColorId>(() => getSavedMeetingWaveColor());
  const [ultraCleanAudioPref, setUltraCleanAudioPref] = useState<boolean>(() => getSavedUltraCleanAudio());

  useEffect(() => {
    if (preferences?.meetingTheme === 'light' || preferences?.meetingTheme === 'dark') {
      setMeetingThemePref(preferences.meetingTheme);
      saveMeetingTheme(preferences.meetingTheme);
    }
    if (isValidWaveColorId(preferences?.meetingWaveColor)) {
      setMeetingWaveColorPref(preferences.meetingWaveColor);
      saveMeetingWaveColor(preferences.meetingWaveColor);
    }
    if (typeof preferences?.ultraCleanAudio === 'boolean') {
      setUltraCleanAudioPref(preferences.ultraCleanAudio);
      saveUltraCleanAudio(preferences.ultraCleanAudio);
    }
  }, [preferences?.meetingTheme, preferences?.meetingWaveColor, preferences?.ultraCleanAudio]);

  const handleUpdateMeetingThemePref = (next: MeetingThemeMode) => {
    setMeetingThemePref(next);
    saveMeetingTheme(next);
    void updatePreferences({ meetingTheme: next });
  };

  const handleUpdateMeetingWaveColorPref = (next: MeetingWaveColorId) => {
    setMeetingWaveColorPref(next);
    saveMeetingWaveColor(next);
    void updatePreferences({ meetingWaveColor: next });
  };

  const handleUpdateUltraCleanAudioPref = (next: boolean) => {
    setUltraCleanAudioPref(next);
    saveUltraCleanAudio(next);
    void updatePreferences({ ultraCleanAudio: next });
  };
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  useDocumentSeo({
    title: 'Dashboard · Komu Forum',
    description: 'Manage your Komu Forum meetings, Personal Meeting ID, recent sessions, recordings, and calendar schedules.',
    canonicalPath: '/dashboard',
    noIndex: true,
  });
  const isAdmin = user?.email === 'komumech@gmail.com' || user?.email === 'komumechupdates@gmail.com';
  const [activeSidebarTab, setActiveSidebarTab] = useState<'dashboard' | 'meetings' | 'contacts' | 'notes' | 'settings' | 'whiteboard' | 'calendar' | 'files' | 'canvas' | 'clips'>('dashboard');
  const [dashboardFiles, setDashboardFiles] = useState<Array<{ id: string; name: string; size: number; type: string; timestamp: number; url?: string }>>([
    { id: 'f-1', name: 'Project_Architecture_Overview.pdf', size: 2450000, type: 'application/pdf', timestamp: Date.now() - 3600000 },
    { id: 'f-2', name: 'Q3_Sprint_Deliverables.xlsx', size: 840000, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', timestamp: Date.now() - 86400000 },
    { id: 'f-3', name: 'Design_System_Tokens.json', size: 124000, type: 'application/json', timestamp: Date.now() - 172800000 }
  ]);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [fileTransferCopied, setFileTransferCopied] = useState(false);
  const [meetingSubTab, setMeetingSubTab] = useState<'upcoming' | 'previous' | 'recordings'>('upcoming');
  const [userStatus, setUserStatus] = useState<UserPresenceStatus>('available');
  const [isStatusMenuOpen, setIsStatusMenuOpen] = useState(false);
  const [contactStatuses, setContactStatuses] = useState<Record<string, { status: string; isOnline?: boolean; lastSeen?: string; inMeetingHeartbeat?: number | null }>>({});
  const [liveNotificationAlert, setLiveNotificationAlert] = useState<{ title: string; body: string; url?: string } | null>(null);
  const liveAlertTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const joinCodeInputRef = React.useRef<HTMLInputElement>(null);
  const shareCodeInputRef = React.useRef<HTMLInputElement>(null);
  const [isJoinMeetingModalOpen, setIsJoinMeetingModalOpen] = useState(false);
  const [isScheduling, setIsScheduling] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareCode, setShareCode] = useState('');
  const [showDashboardTour, setShowDashboardTour] = useState(false);

  useEffect(() => {
    purgeLegacyHostFlags();
  }, []);

  useEffect(() => {
    if (!isJoinMeetingModalOpen) return;
    const focusTimer = window.setTimeout(() => {
      joinCodeInputRef.current?.focus();
    }, 55);
    requestAnimationFrame(() => {
      joinCodeInputRef.current?.focus();
    });
    return () => clearTimeout(focusTimer);
  }, [isJoinMeetingModalOpen]);

  useEffect(() => {
    if (!isSharing) return;
    const focusTimer = window.setTimeout(() => {
      shareCodeInputRef.current?.focus();
    }, 55);
    requestAnimationFrame(() => {
      shareCodeInputRef.current?.focus();
    });
    return () => clearTimeout(focusTimer);
  }, [isSharing]);

  const dashboardTourStorageKey = user?.uid
    ? `forum_onboarding_dashboard_v1_${user.uid}`
    : 'forum_onboarding_dashboard_v1';

  const completeDashboardTour = React.useCallback(() => {
    setShowDashboardTour(false);
    try {
      localStorage.setItem('forum_onboarding_dashboard_v1', 'done');
      if (user?.uid) {
        localStorage.setItem(`forum_onboarding_dashboard_v1_${user.uid}`, 'done');
      }
    } catch {}
  }, [user?.uid]);
  const [newMeeting, setNewMeeting] = useState({ 
    title: '', 
    description: '', 
    date: format(new Date(), 'yyyy-MM-dd'), 
    time: getRoundedScheduleTime(15), 
    durationMins: 30,
    recurrence: 'none' as 'none' | 'daily' | 'weekly' | 'monthly',
    coverImage: '',
    invitedEmails: '',
    waitingRoom: false
  });
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [showPastInUpcoming, setShowPastInUpcoming] = useState(false);
  const [meetingsPage, setMeetingsPage] = useState(1);
  const meetingsPerPage = 6;
  const [joinCode, setJoinCode] = useState('');
  const [notifications, setNotifications] = useState<any[]>([]);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isAppMenuOpen, setIsAppMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true);
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [pushPrefs, setPushPrefs] = useState(() => getPushPreferences());
  const [notifPermission, setNotifPermission] = useState(() => getNotificationSupportStatus());
  const [inviteModalMeeting, setInviteModalMeeting] = useState<Meeting | null>(null);
  const [inviteEmailInput, setInviteEmailInput] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [inviteLinkCopied, setInviteLinkCopied] = useState(false);
  const [copiedHistoryRoomId, setCopiedHistoryRoomId] = useState<string | null>(null);
  const loadedNotifIdsRef = React.useRef<Set<string>>(new Set());
  const notifsHydratedRef = React.useRef(false);
  const lastScrollTop = React.useRef(0);

  useEffect(() => {
    setIsHeaderVisible(true);
  }, [activeSidebarTab]);

  useEffect(() => {
    registerForumServiceWorker();
    setNotifPermission(getNotificationSupportStatus());

    const handleForumNotification = (event: Event) => {
      const detail = (event as CustomEvent<{ title?: string; body?: string; url?: string }>).detail;
      if (!detail?.title) return;
      setLiveNotificationAlert({
        title: detail.title,
        body: detail.body || '',
        url: detail.url,
      });
      if (liveAlertTimerRef.current) clearTimeout(liveAlertTimerRef.current);
      liveAlertTimerRef.current = setTimeout(() => {
        setLiveNotificationAlert(null);
      }, 8000);
    };

    window.addEventListener('forum:notification', handleForumNotification);
    return () => {
      window.removeEventListener('forum:notification', handleForumNotification);
      if (liveAlertTimerRef.current) clearTimeout(liveAlertTimerRef.current);
    };
  }, []);

  // Support deep links to Calendar tabs and pending invite auto-calendar sync
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const dateParam = searchParams.get('date');
    if (tabParam === 'calendar' || tabParam === 'meetings' || tabParam === 'contacts' || tabParam === 'notes' || tabParam === 'settings' || tabParam === 'canvas' || tabParam === 'clips') {
      setActiveSidebarTab(tabParam);
    }
    if (dateParam) {
      const parsed = new Date(`${dateParam}T12:00:00`);
      if (!Number.isNaN(parsed.getTime())) setSelectedDate(parsed);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!user) return;
    const urlInvite = searchParams.get('invite');
    let pendingInvite: string | null = urlInvite;
    try {
      if (!pendingInvite) pendingInvite = localStorage.getItem('pending_forum_invite');
    } catch {}
    if (!pendingInvite) return;

    const roomId = pendingInvite;
    const syncPendingInvite = async () => {
      try {
        const emailLower = user.email?.toLowerCase();
        const mRef = doc(db, 'meetings', roomId);
        const snap = await getDoc(mRef);
        if (snap.exists()) {
          const data = snap.data();
          const inviteeName = user.displayName || user.email?.split('@')[0] || 'Participant';
          const currentAccepted: string[] = Array.isArray(data.acceptedUids) ? data.acceptedUids : [];
          const wasAccepted = currentAccepted.includes(user.uid);
          const isHostUser = data.hostId === user.uid;

          await updateDoc(mRef, {
            participants: arrayUnion(user.uid),
            acceptedUids: arrayUnion(user.uid),
            acceptedNames: arrayUnion(inviteeName),
            ...(emailLower ? { invitedEmails: arrayUnion(emailLower) } : {})
          });

          if (!wasAccepted && !isHostUser && data.hostId) {
            const updatedCount = new Set([...currentAccepted, user.uid]).size;
            addDoc(collection(db, 'notifications'), {
              userId: data.hostId,
              type: 'meeting',
              title: `Invite Accepted: ${data.title || roomId}`,
              message: `${inviteeName} accepted your invite · ${updatedCount} ${updatedCount === 1 ? 'participant' : 'participants'} confirmed`,
              roomId,
              read: false,
              createdAt: serverTimestamp(),
            }).catch(() => {});
          }

          setDashboardToast({
            message: `Added "${data?.title || roomId}" to your Forum Calendar`,
            type: 'success'
          });
          setActiveSidebarTab('calendar');
        }
      } catch (err) {
        console.warn('[Dashboard] Pending invite sync error:', err);
      } finally {
        try {
          localStorage.removeItem('pending_forum_invite');
        } catch {}
        if (urlInvite) {
          const next = new URLSearchParams(searchParams);
          next.delete('invite');
          setSearchParams(next, { replace: true });
        }
      }
    };
    syncPendingInvite();
  }, [user, searchParams, setSearchParams]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const scrollTop = e.currentTarget.scrollTop;
    if (Math.abs(scrollTop - lastScrollTop.current) < 10) return;
    
    if (scrollTop > lastScrollTop.current && scrollTop > 60) {
      setIsHeaderVisible(false);
    } else {
      setIsHeaderVisible(true);
    }
    lastScrollTop.current = scrollTop;
  };

  // Flush any pending transcript saved locally during an abrupt tab close
  useEffect(() => {
    if (!user?.uid) return;
    try {
      const raw = localStorage.getItem('forum_pending_transcript_sync_v1');
      if (!raw) return;
      const pending = JSON.parse(raw);
      if (!pending || typeof pending !== 'object') return;
      const entries = Object.values(pending) as Array<{
        docId: string;
        uid: string;
        title: string;
        body: string;
        roomId: string;
      }>;
      const mine = entries.filter((e) => e && e.uid === user.uid && e.docId && e.body);
      if (mine.length === 0) return;

      void Promise.all(
        mine.map((item) =>
          setDoc(
            doc(komuDb, 'notes', item.docId),
            {
              uid: item.uid,
              title: item.title,
              body: item.body,
              type: 'transcript',
              roomId: item.roomId || '',
              isArchive: false,
              isTrash: false,
              updatedAt: serverTimestamp(),
              color: '#ffffff',
            },
            { merge: true }
          )
        )
      )
        .then(() => {
          const remaining = { ...pending };
          mine.forEach((item) => {
            delete remaining[item.docId];
          });
          if (Object.keys(remaining).length === 0) {
            localStorage.removeItem('forum_pending_transcript_sync_v1');
          } else {
            localStorage.setItem('forum_pending_transcript_sync_v1', JSON.stringify(remaining));
          }
        })
        .catch(() => {});
    } catch {}
  }, [user?.uid]);

  useEffect(() => {
    if (!user) return;
    notifsHydratedRef.current = false;
    loadedNotifIdsRef.current.clear();
    const q = query(collection(db, 'notifications'), where('userId', '==', user.uid));
    return onSnapshot(q, (snapshot) => {
      const list = (snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as any[]).sort((a, b) => {
        const tA = a.createdAt?.toMillis?.() || 0;
        const tB = b.createdAt?.toMillis?.() || 0;
        return tB - tA;
      });
      if (!notifsHydratedRef.current) {
        list.forEach(item => loadedNotifIdsRef.current.add(item.id));
        notifsHydratedRef.current = true;
      } else {
        list.forEach(item => {
          if (!loadedNotifIdsRef.current.has(item.id)) {
            loadedNotifIdsRef.current.add(item.id);
            const prefs = getPushPreferences();
            if (!item.read) {
              if (prefs.enabled) {
                playNotificationChime();
              }
              if (prefs.inviteAlerts) {
                const payload = {
                  title: item.title || 'Forum Notification',
                  body: item.message || 'You have a new update in Forum',
                  url: item.roomId ? `/invite/${item.roomId}` : '/dashboard',
                  tag: `notif-${item.id}`
                };
                setLiveNotificationAlert({
                  title: payload.title,
                  body: payload.body,
                  url: payload.url,
                });
                if (liveAlertTimerRef.current) clearTimeout(liveAlertTimerRef.current);
                liveAlertTimerRef.current = setTimeout(() => {
                  setLiveNotificationAlert(null);
                }, 8000);
                if (prefs.enabled) {
                  void triggerForumPushNotification(payload);
                }
              }
            }
          }
        });
      }
      setNotifications(list);
    }, (err) => {
      console.warn('[Dashboard] Notifications listener notice:', err);
    });
  }, [user]);

  const markNotificationRead = async (id: string) => {
    try {
      await updateDoc(doc(db, 'notifications', id), { read: true });
    } catch (err) {
      console.error("Failed to mark notification as read:", err);
    }
  };

  const markAllNotificationsRead = async () => {
    const unread = notifications.filter(n => !n.read);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      unread.forEach(n => {
        batch.update(doc(db, 'notifications', n.id), { read: true });
      });
      await batch.commit();
    } catch (err) {
      console.error("Failed to mark all notifications read:", err);
    }
  };

  const [newMeetingMenuSource, setNewMeetingMenuSource] = useState<'empty' | 'header' | null>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isUpcomingFilterOpen, setIsUpcomingFilterOpen] = useState(false);
  const mobileMenuTouchStartYRef = React.useRef<number | null>(null);
  const mobileMenuScrollRef = React.useRef<HTMLDivElement>(null);
  const [isAddContactModalOpen, setIsAddContactModalOpen] = useState(false);
  const [isImportContactsModalOpen, setIsImportContactsModalOpen] = useState(false);
  const [importContactsText, setImportContactsText] = useState('');
  const [contactToDelete, setContactToDelete] = useState<any | null>(null);
  const [meetingToDelete, setMeetingToDelete] = useState<Meeting | null>(null);
  const [dashboardToast, setDashboardToast] = useState<{ message: string; type?: 'info' | 'success' | 'error' } | null>(null);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState<number>(5);
  const [feedbackComment, setFeedbackComment] = useState('');
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);

  useEffect(() => {
    if (!dashboardToast) return;
    const timer = setTimeout(() => setDashboardToast(null), 3200);
    return () => clearTimeout(timer);
  }, [dashboardToast]);

  const handleSubmitQuickFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (feedbackRating < 1 || isSubmittingFeedback) return;
    setIsSubmittingFeedback(true);
    try {
      await addDoc(collection(db, 'meetingFeedback'), {
        category: 'meeting_rating',
        roomId: 'dashboard',
        meetingTitle: 'Komu Forum App',
        rating: feedbackRating,
        comment: feedbackComment.trim(),
        userId: user?.uid || 'guest',
        userName: user?.displayName || user?.email?.split('@')[0] || 'Member',
        userEmail: user?.email || '',
        isGuest: !user,
        createdAt: serverTimestamp(),
        createdAtMs: Date.now(),
      });
      setIsFeedbackModalOpen(false);
      setFeedbackComment('');
      setFeedbackRating(5);
      setDashboardToast({ message: 'Thank you for your feedback', type: 'success' });
    } catch {
      setDashboardToast({ message: 'Could not send feedback right now', type: 'error' });
    } finally {
      setIsSubmittingFeedback(false);
    }
  };
  const [portfolioForm, setPortfolioForm] = useState<UserPortfolio>(() => {
    const local = loadLocalPortfolio();
    return {
      headline: local?.headline || '',
      bio: local?.bio || '',
      whatIDo: Array.isArray(local?.whatIDo) ? local.whatIDo : [],
      bannerImage: local?.bannerImage || '',
      socials: local?.socials || {},
      updatedAt: local?.updatedAt,
    };
  });
  const [isSavingPortfolio, setIsSavingPortfolio] = useState(false);
  const [portfolioSaveStatus, setPortfolioSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const portfolioDirtyRef = React.useRef(false);
  const isSavingPortfolioRef = React.useRef(false);
  const lastLocalPortfolioSaveRef = React.useRef<number>(portfolioForm.updatedAt || 0);
  const portfolioDebounceRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const portfolioSavedTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const portfolioFormRef = React.useRef<UserPortfolio>(portfolioForm);
  portfolioFormRef.current = portfolioForm;
  const portfolioBannerInputRef = React.useRef<HTMLInputElement>(null);
  const [newContact, setNewContact] = useState({ displayName: '', email: '' });
  const [editingNote, setEditingNote] = useState<any>(null);
  const [noteCopied, setNoteCopied] = useState(false);
  const [notesFilter, setNotesFilter] = useState<'all' | 'transcripts' | 'notes' | 'whiteboards'>('all');
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);
  const [editMeetingForm, setEditMeetingForm] = useState({ title: '', description: '', date: '', time: '', durationMins: 30, coverImage: '' });
  const [contacts, setContacts] = useState<any[]>([]);
  const [contactSearchQuery, setContactSearchQuery] = useState('');
  const [notes, setNotes] = useState<any[]>([]);
  const [savedWhiteboards, setSavedWhiteboards] = useState<SavedWhiteboardDoc[]>([]);
  const [viewingWhiteboard, setViewingWhiteboard] = useState<SavedWhiteboardDoc | null>(null);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [calendarView, setCalendarView] = useState<'day' | 'week' | 'month'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'day' : 'week'
  );
  const [showAllEvents, setShowAllEvents] = useState(true);
  const [settings, setSettings] = useState({
    muteOnJoin: false,
    videoOffOnJoin: false,
    mirrorVideo: (() => {
      if (typeof window === 'undefined') return false;
      try {
        return localStorage.getItem('forum_video_mirroring_v1') === 'true';
      } catch {
        return false;
      }
    })(),
    autoDownloadTranscript: (() => {
      if (typeof window === 'undefined') return true;
      try {
        const v = localStorage.getItem('forum_auto_download_transcript_v1');
        return v === null ? true : v === 'true';
      } catch {
        return true;
      }
    })(),
    requireWaitingRoom: false,
    whiteboardSavePolicy: (() => {
      if (typeof window === 'undefined') return 'host_only' as WhiteboardSavePolicy;
      try {
        const v = localStorage.getItem('forum_whiteboard_save_policy_v1');
        return v === 'all_participants' ? ('all_participants' as WhiteboardSavePolicy) : ('host_only' as WhiteboardSavePolicy);
      } catch {
        return 'host_only' as WhiteboardSavePolicy;
      }
    })(),
  });
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const searchRef = React.useRef<HTMLDivElement>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setShowSearchDropdown(false);
        setIsMobileSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (isScheduling) {
      setNewMeeting(prev => ({
        ...prev,
        waitingRoom: settings.requireWaitingRoom === true,
      }));
    }
  }, [isScheduling, settings.requireWaitingRoom]);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    
    // Load local settings
    const savedSettings = localStorage.getItem(`settings_${user.uid}`);
    if (savedSettings) {
      try {
        const parsed = JSON.parse(savedSettings);
        setSettings((prev) => ({
          ...prev,
          ...parsed,
          mirrorVideo: parsed.mirrorVideo === true,
          autoDownloadTranscript: parsed.autoDownloadTranscript ?? prev.autoDownloadTranscript,
        }));
      } catch {}
    }

    // Fetch user profile for status & cloud settings — if user is on Dashboard, they are never stuck in_meeting
    const profileUnsubscribe = onSnapshot(doc(db, 'userProfiles', user.uid), (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data();
        if (data.settings && typeof data.settings === 'object') {
          setSettings((prev) => {
            const merged = {
              ...prev,
              ...data.settings,
              mirrorVideo: data.settings.mirrorVideo === true,
              autoDownloadTranscript: data.settings.autoDownloadTranscript ?? prev.autoDownloadTranscript,
            };
            try {
              localStorage.setItem(`settings_${user.uid}`, JSON.stringify(merged));
              localStorage.setItem('forum_video_mirroring_v1', String(merged.mirrorVideo === true));
              localStorage.setItem('forum_auto_download_transcript_v1', String(merged.autoDownloadTranscript !== false));
              localStorage.setItem('forum_whiteboard_save_policy_v1', merged.whiteboardSavePolicy === 'all_participants' ? 'all_participants' : 'host_only');
            } catch {}
            return merged;
          });
        }
        if (data.portfolio && typeof data.portfolio === 'object') {
          const p = data.portfolio as UserPortfolio;
          const remoteUpdatedAt = typeof p.updatedAt === 'number' ? p.updatedAt : 0;
          const localUpdatedAt = Math.max(
            lastLocalPortfolioSaveRef.current || 0,
            typeof portfolioFormRef.current?.updatedAt === 'number' ? portfolioFormRef.current.updatedAt : 0
          );
          if (
            !portfolioDirtyRef.current &&
            !isSavingPortfolioRef.current &&
            !(localUpdatedAt > 0 && remoteUpdatedAt < localUpdatedAt)
          ) {
            const hydrated: UserPortfolio = {
              headline: p.headline || '',
              bio: p.bio || '',
              whatIDo: Array.isArray(p.whatIDo) ? p.whatIDo : [],
              bannerImage: p.bannerImage || '',
              socials: p.socials || {},
              updatedAt: p.updatedAt,
            };
            setPortfolioForm(hydrated);
            saveLocalPortfolio(hydrated);
          }
        }
        if (data.status === 'in_meeting') {
          const restored =
            data.previousStatus && data.previousStatus !== 'in_meeting' && data.previousStatus !== 'offline'
              ? data.previousStatus
              : 'available';
          setUserStatus(restored);
          setDoc(doc(db, 'userProfiles', user.uid), {
            status: restored,
            isOnline: true,
            currentRoomId: null,
            inMeetingHeartbeat: null,
            lastSeen: new Date().toISOString()
          }, { merge: true }).catch(() => {});
        } else if (data.status) {
          setUserStatus(data.status);
        }
      }
    });

    // Fetch meetings from local Forum DB (by participant UID, host UID, + invitedEmail)
    let participantMeetings: Meeting[] = [];
    let hostedMeetings: Meeting[] = [];
    let emailInvitedMeetings: Meeting[] = [];

    const parseMeetingDoc = (d: any): Meeting => {
      const data = d.data();
      const createdAtMs = data.createdAt?.toDate
        ? data.createdAt.toDate().getTime()
        : typeof data.createdAt === 'number'
          ? data.createdAt
          : undefined;
      const lastJoinedMs = data.lastJoinedAt?.toDate
        ? data.lastJoinedAt.toDate().getTime()
        : undefined;
      const lastActiveAtMs =
        typeof data.lastActiveAtMs === 'number'
          ? data.lastActiveAtMs
          : lastJoinedMs;
      const startTime = data.startTime?.toDate
        ? data.startTime.toDate()
        : new Date(createdAtMs || lastActiveAtMs || Date.now());
      return {
        id: d.id,
        ...data,
        roomId: data.roomId || d.id,
        title: data.title || (String(data.roomId || d.id).startsWith('pmi-') ? 'Personal Meeting Room' : `Meeting ${data.roomId || d.id}`),
        hostName: data.hostName || 'Host',
        startTime,
        endTime: data.endTime?.toDate ? data.endTime.toDate() : new Date(startTime.getTime() + 3600000),
        notes: data.description || '',
        lastActiveAtMs,
        createdAtMs,
      } as Meeting;
    };

    const mergeAndSetMeetings = (komuOverride?: Meeting[]) => {
      setMeetings(prev => {
        const komuOnes = komuOverride ?? prev.filter(m => m.isKomu);
        const map = new Map<string, Meeting>();
        participantMeetings.forEach(m => map.set(m.id, m));
        hostedMeetings.forEach(m => {
          if (!map.has(m.id)) map.set(m.id, m);
        });
        emailInvitedMeetings.forEach(m => {
          if (!map.has(m.id)) map.set(m.id, m);
        });
        const mergedLocal = Array.from(map.values());
        return [...mergedLocal, ...komuOnes].sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
      });
    };

    const q = query(
      collection(db, 'meetings'),
      where('participants', 'array-contains', user.uid)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      participantMeetings = snapshot.docs.map(parseMeetingDoc);
      mergeAndSetMeetings();
      setLoading(false);
    }, (err) => {
      handleFirestoreError(err, OperationType.LIST, 'meetings');
      setLoading(false);
    });

    const hostQ = query(
      collection(db, 'meetings'),
      where('hostId', '==', user.uid)
    );
    const unsubHosted = onSnapshot(hostQ, (snapshot) => {
      hostedMeetings = snapshot.docs.map(parseMeetingDoc);
      mergeAndSetMeetings();
    }, (err) => {
      console.warn('[Dashboard] Hosted meetings query notice:', err);
    });

    let unsubInvited = () => {};
    if (user.email) {
      const emailQ = query(
        collection(db, 'meetings'),
        where('invitedEmails', 'array-contains', user.email.toLowerCase())
      );
      unsubInvited = onSnapshot(emailQ, (snapshot) => {
        emailInvitedMeetings = snapshot.docs.map(parseMeetingDoc);
        mergeAndSetMeetings();
      }, (err) => {
        console.warn('[Dashboard] Invited meetings query notice:', err);
      });
    }

    // Initial Komu Sync
    const komuUnsubscribe = syncKomuCalendar();

    return () => {
      unsubscribe();
      unsubHosted();
      unsubInvited();
      profileUnsubscribe();
      if (komuUnsubscribe && typeof komuUnsubscribe === 'function') komuUnsubscribe();
    };
  }, [user]);

  // Scheduled meeting reminders (10 minutes prior)
  useEffect(() => {
    if (!user || meetings.length === 0) return;

    const checkReminders = () => {
      const prefs = getPushPreferences();
      if (!prefs.enabled || !prefs.meetingReminders || getNotificationSupportStatus() !== 'granted') return;
      const now = Date.now();
      let sentIds: Record<string, boolean> = {};
      try {
        sentIds = JSON.parse(localStorage.getItem('forum_sent_reminders_v1') || '{}');
      } catch {}

      let updated = false;
      meetings.forEach((m) => {
        const diff = m.startTime.getTime() - now;
        if (diff > -60000 && diff <= 10 * 60 * 1000 && !sentIds[m.id]) {
          sentIds[m.id] = true;
          updated = true;
          const mins = Math.max(0, Math.round(diff / 60000));
          void triggerForumPushNotification({
            title: mins <= 1 ? `${m.title} is starting now` : `${m.title} in ${mins} min`,
            body: `Click to join Room ${m.roomId}`,
            url: `/meeting/${m.roomId}`,
            tag: `reminder-${m.id}`,
          });
        }
      });

      if (updated) {
        try {
          localStorage.setItem('forum_sent_reminders_v1', JSON.stringify(sentIds));
        } catch {}
      }
    };

    checkReminders();
    const timer = setInterval(checkReminders, 30000);
    return () => clearInterval(timer);
  }, [user, meetings]);

  // Fetch Contacts
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'contacts'), where('ownerId', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setContacts(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (err) => {
      console.warn("[Dashboard] Contacts snapshot notice:", err);
    });
    return () => unsubscribe();
  }, [user]);

  // Subscribe to real-time presence statuses for Contacts from userProfiles
  useEffect(() => {
    if (!user || contacts.length === 0) {
      setContactStatuses({});
      return;
    }
    const emails = Array.from(
      new Set(
        contacts
          .map((c) => (c.email || '').trim().toLowerCase())
          .filter(Boolean)
      )
    );
    if (emails.length === 0) return;

    const chunks: string[][] = [];
    for (let i = 0; i < emails.length; i += 10) {
      chunks.push(emails.slice(i, i + 10));
    }

    const chunkMaps: Record<number, Record<string, { status: string; isOnline?: boolean; lastSeen?: string; inMeetingHeartbeat?: number | null }>> = {};
    const unsubs = chunks.map((chunk, chunkIdx) => {
      const q = query(collection(db, 'userProfiles'), where('email', 'in', chunk));
      return onSnapshot(
        q,
        (snapshot) => {
          const nextChunk: Record<string, { status: string; isOnline?: boolean; lastSeen?: string; inMeetingHeartbeat?: number | null }> = {};
          snapshot.docs.forEach((d) => {
            const data = d.data();
            const key = (data.email || '').trim().toLowerCase();
            if (key) {
              nextChunk[key] = {
                status: data.status || (data.isOnline ? 'available' : 'offline'),
                isOnline: Boolean(data.isOnline),
                lastSeen: data.lastSeen,
                inMeetingHeartbeat: typeof data.inMeetingHeartbeat === 'number' ? data.inMeetingHeartbeat : null,
              };
            }
          });
          chunkMaps[chunkIdx] = nextChunk;
          const merged: Record<string, { status: string; isOnline?: boolean; lastSeen?: string; inMeetingHeartbeat?: number | null }> = {};
          Object.values(chunkMaps).forEach((m) => Object.assign(merged, m));
          setContactStatuses(merged);
        },
        (err) => {
          console.warn('[Dashboard] Contact status snapshot notice:', err);
        }
      );
    });

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [user, contacts]);

  // Fetch Notes & Transcripts with resilient client-side sort
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'notes'), where('uid', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      items.sort((a: any, b: any) => {
        const timeA = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : (a.updatedAt?.seconds ? a.updatedAt.seconds * 1000 : (typeof a.updatedAt === 'number' ? a.updatedAt : (a.createdAt?.toMillis ? a.createdAt.toMillis() : 0)));
        const timeB = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : (b.updatedAt?.seconds ? b.updatedAt.seconds * 1000 : (typeof b.updatedAt === 'number' ? b.updatedAt : (b.createdAt?.toMillis ? b.createdAt.toMillis() : 0)));
        return timeB - timeA;
      });
      setNotes(items);
    }, (err) => {
      console.warn("[Dashboard] Notes snapshot notice:", err);
    });
    return () => unsubscribe();
  }, [user]);

  // Subscribe to saved user whiteboards
  useEffect(() => {
    if (!user?.uid) {
      setSavedWhiteboards([]);
      return;
    }
    const wbCol = collection(db, 'users', user.uid, 'whiteboards');
    const unsub = onSnapshot(
      wbCol,
      (snap) => {
        const list: SavedWhiteboardDoc[] = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as any),
          }))
          .filter((wb) => Array.isArray(wb.shapes) && wb.shapes.length > 0)
          .sort((a, b) => Number(b.updatedAtMs || 0) - Number(a.updatedAtMs || 0));
        setSavedWhiteboards(list);
      },
      (err) => {
        console.warn('[Dashboard] Whiteboards snapshot notice:', err);
      }
    );
    return () => unsub();
  }, [user?.uid]);

  // Pull any newer whiteboard drawings from rooms hosted by this user (e.g. if participants sketched after host left)
  const syncedRoomWbTimestampsRef = React.useRef<Record<string, number>>({});
  useEffect(() => {
    if (!user?.uid || meetings.length === 0) return;
    const hostedRoomIds = Array.from(
      new Set(
        meetings
          .filter((m) => m.hostId === user.uid && m.roomId)
          .map((m) => ({
            roomId: m.roomId,
            title: m.title,
            hostName: m.hostName,
          }))
      )
    ).slice(0, 12);

    hostedRoomIds.forEach(async (item) => {
      try {
        const snap = await getDoc(doc(db, 'rooms', item.roomId, 'workspace', 'whiteboard'));
        if (!snap.exists()) return;
        const data = snap.data();
        if (!Array.isArray(data?.shapes) || data.shapes.length === 0) return;
        const remoteTs = Number(data.updatedAtMs || 0);
        const existingLocal = savedWhiteboards.find((w) => w.id === item.roomId || w.roomId === item.roomId);
        const localTs = Number(existingLocal?.updatedAtMs || 0);
        const alreadyChecked = syncedRoomWbTimestampsRef.current[item.roomId] || 0;
        if (remoteTs > localTs && remoteTs > alreadyChecked) {
          syncedRoomWbTimestampsRef.current[item.roomId] = remoteTs;
          await saveUserWhiteboardSnapshot(user.uid, item.roomId, {
            meetingTitle: data.meetingTitle || item.title,
            hostId: user.uid,
            hostName: data.hostName || item.hostName || user.displayName || 'Host',
            policy: (data.policy === 'all_participants' ? 'all_participants' : 'host_only') as WhiteboardSavePolicy,
            shapes: data.shapes,
          });
        }
      } catch {}
    });
  }, [user?.uid, user?.displayName, meetings.length]);

  const [recordings, setRecordings] = useState<any[]>([]);
  
  // Fetch Recordings
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'recordings'), where('participants', 'array-contains', user.uid), orderBy('createdAt', 'desc'));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setRecordings(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })));
    }, (err) => {
      console.warn("[Dashboard] Recordings snapshot notice:", err);
    });
    return () => unsubscribe();
  }, [user]);

  const handleStatusChange = async (status: UserPresenceStatus) => {
    setUserStatus(status);
    setIsStatusMenuOpen(false);
    if (!user) return;
    try {
      await setDoc(doc(db, 'userProfiles', user.uid), {
        status,
        isOnline: status !== 'offline',
        lastSeen: new Date().toISOString()
      }, { merge: true });
    } catch (err) {
      console.error("Failed to update status:", err);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newContact.email) return;
    try {
      const normalizedEmail = newContact.email.trim().toLowerCase();
      let displayName = newContact.displayName.trim();
      let photoURL = '';
      const profilesRef = collection(db, 'userProfiles');
      const q = query(profilesRef, where('email', '==', normalizedEmail));
      const snap = await getDocs(q);
      
      if (!snap.empty) {
        photoURL = snap.docs[0].data().photoURL || '';
        if (!displayName || displayName === normalizedEmail) {
          displayName = snap.docs[0].data().displayName || displayName;
        }
      }

      await addDoc(collection(db, 'contacts'), {
        displayName: displayName || normalizedEmail.split('@')[0],
        email: normalizedEmail,
        photoURL,
        ownerId: user.uid,
        createdAt: Timestamp.now()
      });
      setIsAddContactModalOpen(false);
      setNewContact({ displayName: '', email: '' });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'contacts');
    }
  };

  const handleUpdateNote = async (note: any) => {
    if (!user) return;
    try {
      await setDoc(doc(komuDb, 'notes', note.id), {
        ...note,
        updatedAt: Timestamp.now()
      }, { merge: true });
      setEditingNote(null);
    } catch (err) {
      console.error("Failed to update note:", err);
    }
  };

  const handleImportContacts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !importContactsText.trim()) return;

    try {
      const lines = importContactsText.split('\n').map(l => l.trim()).filter(Boolean);
      const batch = writeBatch(db);
      let count = 0;

      lines.forEach(line => {
        let name = '';
        let email = '';
        if (line.includes(',')) {
          const parts = line.split(',');
          name = parts[0].trim();
          email = parts[1].trim();
        } else if (line.includes('\t')) {
          const parts = line.split('\t');
          name = parts[0].trim();
          email = parts[1].trim();
        } else {
          email = line.trim();
          name = email.split('@')[0];
        }

        if (email && email.includes('@')) {
          const newRef = doc(collection(db, 'contacts'));
          batch.set(newRef, {
            displayName: name || email.split('@')[0],
            email: email.toLowerCase(),
            ownerId: user.uid,
            createdAt: Timestamp.now()
          });
          count++;
        }
      });

      if (count > 0) {
        await batch.commit();
        setDashboardToast({ message: `Successfully imported ${count} contacts`, type: 'success' });
      }
      setIsImportContactsModalOpen(false);
      setImportContactsText('');
    } catch (err) {
      console.warn("Contacts import paused:", err);
    }
  };

  const handleDeleteContact = async (contactId: string) => {
    if (!contactId) return;
    try {
      setContacts(prev => prev.filter(c => c.id !== contactId));
      setContactToDelete(null);
      await deleteDoc(doc(db, 'contacts', contactId));
      setDashboardToast({ message: "Contact deleted", type: 'success' });
    } catch (err) {
      console.error("Failed to delete contact:", err);
      setContacts(prev => prev.filter(c => c.id !== contactId));
      setContactToDelete(null);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!user || !noteId) return;
    try {
      await deleteDoc(doc(db, 'notes', noteId));
      setEditingNote(null);
    } catch (err) {
      console.error("Failed to delete note:", err);
    }
  };

  const handleDeleteMeeting = (meetingId: string) => {
    const target = meetings.find(m => m.id === meetingId);
    if (target) {
      setMeetingToDelete(target);
    } else {
      setMeetingToDelete({ id: meetingId, title: "Meeting" } as Meeting);
    }
  };

  const confirmDeleteMeeting = async () => {
    if (!user || !meetingToDelete) return;
    try {
      await deleteDoc(doc(db, 'meetings', meetingToDelete.id));
      setMeetingToDelete(null);
      setDashboardToast({ message: "Meeting deleted successfully", type: 'success' });
      setTimeout(() => setDashboardToast(null), 3000);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `meetings/${meetingToDelete.id}`);
    }
  };

  const handleEditMeeting = (meeting: Meeting) => {
    const rawMins = meeting.endTime
      ? Math.round((meeting.endTime.getTime() - meeting.startTime.getTime()) / 60000)
      : 30;
    const durationMins = rawMins > 0 && rawMins <= 240 ? rawMins : 30;
    setEditingMeeting(meeting);
    setEditMeetingForm({
      title: meeting.title,
      description: meeting.description || '',
      date: format(meeting.startTime, 'yyyy-MM-dd'),
      time: format(meeting.startTime, 'HH:mm'),
      durationMins,
      coverImage: meeting.coverImage || ''
    });
  };

  const handleUpdateMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !editingMeeting) return;

    const startTime = new Date(`${editMeetingForm.date}T${editMeetingForm.time}`);
    const durationMs = Math.max(15, editMeetingForm.durationMins || 30) * 60000;
    const endTime = new Date(startTime.getTime() + durationMs);
    
    try {
      if (editingMeeting.isKomu) {
        try {
          await updateDoc(doc(komuDb, 'events', editingMeeting.id), {
            title: editMeetingForm.title,
            description: editMeetingForm.description, // Synchronize notes/desc
            start: Timestamp.fromDate(startTime),
            end: Timestamp.fromDate(endTime),
            isMeeting: true, // Mark it so it stays a meeting
            updatedAt: Timestamp.now()
          });
        } catch (komuErr) {
          console.warn("Failed to sync update to Komu:", komuErr);
        }
      }

      // If it's a Google event and we have a token, try to update it there too
      if (editingMeeting.isGoogle && googleToken) {
        fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${editingMeeting.roomId}`, {
          method: 'PATCH',
          headers: { 
            'Authorization': `Bearer ${googleToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            summary: editMeetingForm.title,
            description: editMeetingForm.description,
            start: { dateTime: startTime.toISOString() },
            end: { dateTime: endTime.toISOString() }
          })
        }).catch(err => console.warn("Google Sync Update failed:", err));
      }

      await updateDoc(doc(db, 'meetings', editingMeeting.id), {
        title: editMeetingForm.title,
        description: editMeetingForm.description,
        notes: editMeetingForm.description,
        coverImage: editMeetingForm.coverImage || '',
        startTime: Timestamp.fromDate(startTime),
        endTime: Timestamp.fromDate(endTime)
      });
      setEditingMeeting(null);
      setDashboardToast({ message: 'Meeting updated', type: 'success' });
      setTimeout(() => setDashboardToast(null), 2500);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `meetings/${editingMeeting.id}`);
    }
  };

  const saveSettings = (newSettings: any) => {
    setSettings(newSettings);
    try {
      localStorage.setItem('forum_auto_download_transcript_v1', String(newSettings.autoDownloadTranscript !== false));
      localStorage.setItem('forum_video_mirroring_v1', String(newSettings.mirrorVideo === true));
      localStorage.setItem('forum_whiteboard_save_policy_v1', newSettings.whiteboardSavePolicy === 'all_participants' ? 'all_participants' : 'host_only');
    } catch {}
    if (user) {
      localStorage.setItem(`settings_${user.uid}`, JSON.stringify(newSettings));
      // Persist to Cloud for cross-device sync
      setDoc(doc(db, 'userProfiles', user.uid), {
        settings: newSettings,
        updatedAt: Timestamp.now()
      }, { merge: true }).catch(err => console.error("Cloud settings sync failed:", err));
      // Keep user's Personal Meeting Room lobby state in sync
        if (typeof newSettings.requireWaitingRoom === 'boolean') {
        setDoc(doc(db, 'rooms', `pmi-${user.uid}`), {
          lobby: newSettings.requireWaitingRoom
        }, { merge: true }).catch(() => {});
      }
    }
  };

  const buildCleanedPortfolio = (source: UserPortfolio): UserPortfolio => ({
    headline: (source.headline || '').trim(),
    bio: (source.bio || '').trim(),
    whatIDo: Array.isArray(source.whatIDo)
      ? source.whatIDo.map((s) => s.trim()).filter(Boolean).slice(0, 8)
      : [],
    bannerImage: source.bannerImage || '',
    socials: {
      website: (source.socials?.website || '').trim(),
      x: (source.socials?.x || '').trim(),
      github: (source.socials?.github || '').trim(),
      linkedin: (source.socials?.linkedin || '').trim(),
      instagram: (source.socials?.instagram || '').trim(),
      youtube: (source.socials?.youtube || '').trim(),
    },
    updatedAt: Date.now(),
  });

  const persistPortfolio = async (overrideForm?: UserPortfolio, showToast = false) => {
    if (portfolioDebounceRef.current) {
      clearTimeout(portfolioDebounceRef.current);
      portfolioDebounceRef.current = null;
    }
    const nextPortfolio = buildCleanedPortfolio(overrideForm || portfolioFormRef.current);
    portfolioDirtyRef.current = false;
    isSavingPortfolioRef.current = true;
    lastLocalPortfolioSaveRef.current = nextPortfolio.updatedAt || Date.now();
    setIsSavingPortfolio(true);
    setPortfolioSaveStatus('saving');

    try {
      saveLocalPortfolio(nextPortfolio);
      if (user) {
        await setDoc(
          doc(db, 'userProfiles', user.uid),
          {
            portfolio: nextPortfolio,
            updatedAt: Timestamp.now(),
          },
          { merge: true }
        );
      }
      setPortfolioSaveStatus('saved');
      if (portfolioSavedTimerRef.current) clearTimeout(portfolioSavedTimerRef.current);
      portfolioSavedTimerRef.current = setTimeout(() => {
        setPortfolioSaveStatus((prev) => (prev === 'saved' ? 'idle' : prev));
      }, 2200);
      if (showToast) {
        setDashboardToast({ message: 'Meeting portfolio saved', type: 'success' });
        setTimeout(() => setDashboardToast(null), 2500);
      }
    } catch (err) {
      console.warn('Portfolio save paused:', err);
      setPortfolioSaveStatus('idle');
    } finally {
      isSavingPortfolioRef.current = false;
      setIsSavingPortfolio(false);
    }
  };

  const schedulePortfolioAutoSave = (nextForm: UserPortfolio) => {
    portfolioFormRef.current = nextForm;
    portfolioDirtyRef.current = true;
    saveLocalPortfolio({ ...nextForm, updatedAt: Date.now() });
    if (portfolioDebounceRef.current) clearTimeout(portfolioDebounceRef.current);
    portfolioDebounceRef.current = setTimeout(() => {
      void persistPortfolio(portfolioFormRef.current, false);
    }, 600);
  };

  const handleSavePortfolio = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await persistPortfolio(portfolioFormRef.current, true);
  };

  useEffect(() => {
    return () => {
      if (portfolioDebounceRef.current) {
        clearTimeout(portfolioDebounceRef.current);
        portfolioDebounceRef.current = null;
      }
      if (portfolioSavedTimerRef.current) {
        clearTimeout(portfolioSavedTimerRef.current);
        portfolioSavedTimerRef.current = null;
      }
      if (portfolioDirtyRef.current) {
        void persistPortfolio(portfolioFormRef.current, false);
      }
    };
  }, []);

  const syncKomuCalendar = () => {
    if (!user) return;
    setSyncing(true);
    try {
      // Use the email as a fallback link if UIDs differ, but standard is using current user UID
      const uid = user.uid;
      const q = query(collection(komuDb, 'events'), where('uid', '==', uid));

      return onSnapshot(q, (snapshot) => {
        const komuMeetings = snapshot.docs
          .map(doc => {
            const data = doc.data();
            // Perfectly sync by including all events, identifying meetings specifically
            const isMeeting = data.type === 'meeting' || 
                                 data.isMeeting || 
                                 data.title?.toLowerCase().includes('meeting') || 
                                 data.description?.toLowerCase().includes('meeting') ||
                                 (data.tags && data.tags.includes('meeting'));
            
            // We return all Komu events to show in calendar, but mark them
            return {
              id: doc.id,
              title: data.title,
              description: data.description,
              startTime: data.start?.toDate() || new Date(),
              endTime: data.end?.toDate() || new Date((data.start?.toDate()?.getTime() || Date.now()) + 3600000),
              roomId: data.roomId || doc.id,
              hostId: data.uid,
              hostName: data.hostName || 'Komu User',
              notes: data.description, // Synced notes
              isKomu: true,
              isMeeting: isMeeting,
              type: data.type || (isMeeting ? 'meeting' : 'event')
            };
          })
          .filter(m => m !== null && m.isMeeting) as Meeting[];

        setMeetings(prev => {
          const localOnes = prev.filter(m => !m.isKomu);
          return [...localOnes, ...komuMeetings].sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
        });
        setSyncing(false);
      }, (err) => {
        setSyncing(false);
        if (err.message.includes('permission')) {
          console.warn("[Dashboard] Komu Sync Permissions Restricted.");
        } else {
          handleFirestoreError(err, OperationType.LIST, 'komu/events');
        }
      });
    } catch (err) {
      console.error("Komu Sync Failed:", err);
      setSyncing(false);
      return undefined;
    }
  };

  const syncGoogleCalendar = async () => {
    if (!user) return;
    setSyncing(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      const token = credential?.accessToken;
      if (!token) throw new Error("No access token");
      setGoogleToken(token);

      // Fetch from Google Calendar
      const now = new Date();
      const timeMin = now.toISOString();
      const resp = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${timeMin}&singleEvents=true&orderBy=startTime`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      
      if (!resp.ok) throw new Error("Google Calendar API failed");
      const data = await resp.json();
      
      const batch = writeBatch(db);
      data.items?.forEach((item: any) => {
        if (!item.start) return;
        const eventRef = doc(collection(db, 'meetings'));
        batch.set(eventRef, {
          title: item.summary || 'Google Event',
          description: item.description || '',
          startTime: Timestamp.fromDate(new Date(item.start.dateTime || item.start.date)),
          roomId: item.id,
          hostId: user.uid,
          hostName: 'Google Calendar',
          participants: [user.uid],
          isGoogle: true,
          isMeeting: true, // Google calendar events are treated as meetings/appointments
          createdAt: Timestamp.now()
        });
      });
      await batch.commit();
      setDashboardToast({ message: "Google Calendar synced successfully!", type: 'success' });
      setTimeout(() => setDashboardToast(null), 3000);
    } catch (err) {
      console.warn("Google Sync paused:", err);
    } finally {
      setSyncing(false);
    }
  };

  const sendMeetingInviteToEmails = async (meetingObj: { id: string; roomId: string; title: string; hostName?: string }, rawEmails: string[]) => {
    const emails = Array.from(new Set(rawEmails.map(e => e.trim().toLowerCase()).filter(e => e.includes('@'))));
    if (emails.length === 0) return 0;

    const participantUids: string[] = [];
    for (const email of emails) {
      try {
        const snap = await getDocs(query(collection(db, 'userProfiles'), where('email', '==', email)));
        if (!snap.empty) {
          snap.docs.forEach(d => {
            const uid = d.data().uid || d.id;
            if (uid && !participantUids.includes(uid)) {
              participantUids.push(uid);
            }
          });
        }
      } catch {}
    }

    try {
      await updateDoc(doc(db, 'meetings', meetingObj.id), {
        invitedEmails: arrayUnion(...emails),
        ...(participantUids.length > 0 ? { participants: arrayUnion(...participantUids) } : {})
      });
    } catch {}

    await Promise.all(
      participantUids.map((uid) =>
        addDoc(collection(db, 'notifications'), {
          userId: uid,
          type: 'meeting',
          title: `Meeting Invite: ${meetingObj.title}`,
          message: `${meetingObj.hostName || 'Host'} invited you. Added to your Forum Calendar.`,
          roomId: meetingObj.roomId,
          read: false,
          createdAt: serverTimestamp(),
        }).catch(() => {})
      )
    );
    return emails.length;
  };

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const startTime = new Date(`${newMeeting.date}T${newMeeting.time}`);
    const durationMs = Math.max(15, newMeeting.durationMins || 30) * 60000;
    const endTime = new Date(startTime.getTime() + durationMs);
    const roomId = Math.random().toString(36).substring(2, 12);
    const parsedEmails = newMeeting.invitedEmails
      .split(/[\s,;]+/)
      .map(s => s.trim().toLowerCase())
      .filter(s => s.includes('@'));

    try {
      const hostEmail = user.email || "";
      const hostName = user.displayName || user.email?.split('@')[0] || 'Host';
      const resolvedTitle = newMeeting.title.trim() || `Meeting ${roomId}`;

      await setDoc(doc(db, 'meetings', roomId), {
        title: resolvedTitle,
        description: newMeeting.description,
        notes: newMeeting.description,
        startTime: Timestamp.fromDate(startTime),
        endTime: Timestamp.fromDate(endTime),
        recurrence: newMeeting.recurrence,
        roomId,
        hostId: user.uid,
        hostEmail,
        hostName,
        createdBy: hostEmail || hostName,
        participants: [user.uid],
        acceptedUids: [user.uid],
        acceptedNames: [hostName],
        invitedEmails: parsedEmails,
        isMeeting: true,
        waitingRoom: newMeeting.waitingRoom === true,
        coverImage: newMeeting.coverImage || '',
        createdAt: Timestamp.now()
      });

      await setDoc(doc(db, 'rooms', roomId), {
        hostId: user.uid,
        originalHostId: user.uid,
        hostEmail,
        hostName,
        createdBy: hostEmail || hostName,
        title: resolvedTitle,
        recurrence: newMeeting.recurrence,
        isRecurring: newMeeting.recurrence !== 'none',
        isReusable: newMeeting.recurrence !== 'none',
        status: 'active',
        hostEnded: false,
        endedAtMs: null,
        createdAt: Date.now(),
        lobby: newMeeting.waitingRoom === true,
        whiteboardSavePolicy: settings.whiteboardSavePolicy || 'host_only',
        admittedList: [user.uid, hostEmail, hostName].filter(Boolean)
      }, { merge: true });

      if (parsedEmails.length > 0) {
        await sendMeetingInviteToEmails({ id: roomId, roomId, title: resolvedTitle, hostName }, parsedEmails);
      }

      const inviteLink = `${window.location.origin}/invite/${roomId}`;
      try {
        await navigator.clipboard.writeText(inviteLink);
      } catch {}

      setIsScheduling(false);
      setNewMeeting({ 
        title: '', 
        description: '', 
        date: format(new Date(), 'yyyy-MM-dd'), 
        time: getRoundedScheduleTime(15), 
        durationMins: 30,
        recurrence: 'none',
        coverImage: '',
        invitedEmails: '',
        waitingRoom: settings.requireWaitingRoom === true
      });
      setDashboardToast({
        message: parsedEmails.length > 0
          ? `Meeting scheduled & invite link copied (${parsedEmails.length} invited)`
          : 'Meeting scheduled & invite link copied',
        type: 'success'
      });
      setTimeout(() => setDashboardToast(null), 3500);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'meetings');
    }
  };

  const quickCreateMeetingFromCalendar = async (payload: {
    title: string;
    date: string;
    time: string;
    durationMins: number;
  }) => {
    if (!user) return;
    const startTime = new Date(`${payload.date}T${payload.time}`);
    const durationMs = Math.max(15, payload.durationMins || 30) * 60000;
    const endTime = new Date(startTime.getTime() + durationMs);
    const roomId = Math.random().toString(36).substring(2, 12);

    try {
      const hostEmail = user.email || '';
      const hostName = user.displayName || user.email?.split('@')[0] || 'Host';
      const resolvedTitle = payload.title.trim() || `Meeting ${roomId}`;

      await setDoc(doc(db, 'meetings', roomId), {
        title: resolvedTitle,
        description: '',
        notes: '',
        startTime: Timestamp.fromDate(startTime),
        endTime: Timestamp.fromDate(endTime),
        recurrence: 'none',
        roomId,
        hostId: user.uid,
        hostEmail,
        hostName,
        createdBy: hostEmail || hostName,
        participants: [user.uid],
        acceptedUids: [user.uid],
        acceptedNames: [hostName],
        invitedEmails: [],
        isMeeting: true,
        waitingRoom: settings.requireWaitingRoom === true,
        coverImage: '',
        createdAt: Timestamp.now(),
      });

      await setDoc(
        doc(db, 'rooms', roomId),
        {
          hostId: user.uid,
          originalHostId: user.uid,
          hostEmail,
          hostName,
          title: resolvedTitle,
          createdAt: Date.now(),
          lobby: settings.requireWaitingRoom === true,
          whiteboardSavePolicy: settings.whiteboardSavePolicy || 'host_only',
          admittedList: [user.uid, hostEmail, hostName].filter(Boolean),
        },
        { merge: true }
      );

      const inviteLink = `${window.location.origin}/invite/${roomId}`;
      try {
        await navigator.clipboard.writeText(inviteLink);
      } catch {}

      setDashboardToast({
        message: 'Meeting scheduled & invite link copied',
        type: 'success',
      });
      setTimeout(() => setDashboardToast(null), 3500);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'meetings');
    }
  };

  const joinMeeting = async (roomId: string, isInstant = false) => {
    const cleanRoomId = roomId
      .trim()
      .replace(/^https?:\/\/[^/]+\/(?:meeting|invite)\//i, '')
      .replace(/[?#].*$/, '')
      .trim();
    if (!cleanRoomId) return;

    purgeLegacyHostFlags(cleanRoomId);

    const existing = meetings.find(m => m.roomId === cleanRoomId || m.id === cleanRoomId);
    const nowMs = Date.now();
    const isMyPmiRoom = Boolean(user?.uid && cleanRoomId === `pmi-${user.uid}`);
    const isOtherPmiRoom = cleanRoomId.startsWith('pmi-') && !isMyPmiRoom;

    const existingEmail = ((existing as any)?.hostEmail || '').toLowerCase();
    const existingCreatedBy = ((existing as any)?.createdBy || '').toLowerCase();
    const userEmailLower = (user?.email || '').toLowerCase();
    const userOwnsExisting = Boolean(
      existing &&
      user &&
      (
        existing.hostId === user.uid ||
        (existing as any).originalHostId === user.uid ||
        (userEmailLower && (existingEmail === userEmailLower || existingCreatedBy === userEmailLower))
      )
    );
    const shouldInitializeAsHost = Boolean(
      user &&
      !isOtherPmiRoom &&
      (isMyPmiRoom || userOwnsExisting || (isInstant && (!existing || !existing.hostId)))
    );

    if (shouldInitializeAsHost && user) {
      const hostEmail = user.email || "";
      const hostName = user.displayName || user.email?.split('@')[0] || 'Host';
      const resolvedTitle = existing?.title || (cleanRoomId.startsWith('pmi-') ? 'Personal Meeting Room' : `Instant Meeting ${cleanRoomId}`);
      const creatorToken = getRoomCreatorToken(cleanRoomId) || issueRoomCreatorToken(cleanRoomId);
      const isRecurring = Boolean(existing?.recurrence && existing.recurrence !== 'none');

      const syncHostWrites = Promise.allSettled([
        setDoc(doc(db, 'meetings', existing?.id || cleanRoomId), {
          title: resolvedTitle,
          roomId: cleanRoomId,
          hostId: existing?.hostId || user.uid,
          hostEmail: (existing as any)?.hostEmail || hostEmail,
          hostName: existing?.hostName || hostName,
          creatorToken,
          createdBy: (existing as any)?.createdBy || hostEmail || hostName,
          participants: arrayUnion(user.uid),
          isMeeting: true,
          ...(isInstant && !existing ? { isInstant: true } : {}),
          status: 'active',
          endedAtMs: null,
          ...(!existing?.startTime ? { startTime: Timestamp.now() } : {}),
          ...(!existing?.createdAtMs ? { createdAt: Timestamp.now() } : {}),
          lastJoinedAt: serverTimestamp(),
          lastActiveAtMs: nowMs,
        }, { merge: true }),
        setDoc(doc(db, 'rooms', cleanRoomId), {
          hostId: existing?.hostId || user.uid,
          originalHostId: (existing as any)?.originalHostId || existing?.hostId || user.uid,
          hostEmail: (existing as any)?.hostEmail || hostEmail,
          hostName: existing?.hostName || hostName,
          createdBy: (existing as any)?.createdBy || hostEmail || hostName,
          creatorToken,
          status: 'active',
          hostEnded: false,
          endedAtMs: null,
          lastActiveAtMs: nowMs,
          ...(existing?.recurrence ? { recurrence: existing.recurrence } : {}),
          ...(isRecurring ? { isRecurring: true } : {}),
          ...(isMyPmiRoom || isRecurring ? { isReusable: true } : {}),
          createdAt: existing?.createdAtMs || Date.now(),
          lobby: settings.requireWaitingRoom === true,
          whiteboardSavePolicy: settings.whiteboardSavePolicy || 'host_only',
          admittedList: arrayUnion(...[user.uid, hostEmail, hostName].filter(Boolean))
        }, { merge: true }),
      ]);

      try {
        await Promise.race([
          syncHostWrites,
          new Promise((res) => setTimeout(res, 1200)),
        ]);
      } catch (err) {
        console.warn("Host meeting reactivation notice:", err);
      }
    } else if (user) {
      // Never write or overwrite hostId when joining an existing meeting or another user's room!
      if (existing) {
        setDoc(doc(db, 'meetings', existing.id), {
          roomId: cleanRoomId,
          participants: arrayUnion(user.uid),
          lastJoinedAt: serverTimestamp(),
          lastActiveAtMs: nowMs,
        }, { merge: true }).catch(() => {});
      } else {
        setDoc(doc(db, 'meetings', cleanRoomId), {
          roomId: cleanRoomId,
          participants: arrayUnion(user.uid),
          isMeeting: true,
          title: cleanRoomId.startsWith('pmi-') ? 'Personal Meeting Room' : `Meeting ${cleanRoomId}`,
          startTime: Timestamp.now(),
          createdAt: Timestamp.now(),
          lastJoinedAt: serverTimestamp(),
          lastActiveAtMs: nowMs,
        }, { merge: true }).catch(() => {});
      }
    }

    navigate(`/meeting/${cleanRoomId}`);
  };

  return (
    <div className="min-h-screen bg-[#FBFBFA] flex">
      {/* Sidebar - Desktop (Rounded white surface) */}
      <aside className={cn(
        "bg-white hidden md:flex sticky top-3 my-3 ml-3 h-[calc(100vh-1.5rem)] rounded-[28px] border border-neutral-200/70 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex-col shrink-0 transition-all duration-300 overflow-hidden",
        isSidebarCollapsed ? "w-[84px]" : "w-64"
      )}>
        <div className={cn(
          "flex items-center overflow-hidden transition-all",
          isSidebarCollapsed ? "flex-col gap-2 py-4 px-2" : "p-5 justify-between gap-3"
        )}>
          <div className={cn(
            "flex items-center min-w-0",
            isSidebarCollapsed ? "flex-col gap-1" : "gap-3"
          )}>
            <div className={cn(
              "bg-stone-50 border border-neutral-200/60 rounded-xl flex items-center justify-center p-1.5 overflow-hidden shrink-0",
              isSidebarCollapsed ? "w-9 h-9" : "w-10 h-10"
            )}>
              <img src="/forum-logo.png" className="w-full h-full object-contain" alt="Forum" />
            </div>
            <span className={cn(
              "font-bold text-slate-900 tracking-tight truncate",
              isSidebarCollapsed ? "text-[13px] leading-tight" : "text-xl"
            )}>
              Forum
            </span>
          </div>
          <button 
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-xl transition-colors shrink-0 cursor-pointer"
            title={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {isSidebarCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>
        </div>

        <nav
          data-tour="desktop-nav"
          className={cn(
            "flex-1 overflow-y-auto custom-scroll",
            isSidebarCollapsed ? "px-2 py-2 space-y-1" : "px-3 py-4 space-y-1.5"
          )}
        >
          <SidebarItem 
            icon={<LayoutDashboard size={20} />} 
            label="Dashboard" 
            active={activeSidebarTab === 'dashboard'} 
            onClick={() => setActiveSidebarTab('dashboard')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-dashboard"
          />
          <SidebarItem 
            icon={<Video size={20} />} 
            label="Meetings" 
            active={activeSidebarTab === 'meetings'} 
            onClick={() => setActiveSidebarTab('meetings')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-meetings"
          />
          <SidebarItem 
            icon={<Layers size={20} />} 
            label="Canvas" 
            active={activeSidebarTab === 'canvas'} 
            onClick={() => setActiveSidebarTab('canvas')}
            collapsed={isSidebarCollapsed}
          />
          <SidebarItem 
            icon={<Calendar size={20} />} 
            label="Calendar" 
            active={activeSidebarTab === 'calendar'} 
            onClick={() => setActiveSidebarTab('calendar')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-calendar"
          />
          <SidebarItem 
            icon={<Users size={20} />} 
            label="Contacts" 
            active={activeSidebarTab === 'contacts'} 
            onClick={() => setActiveSidebarTab('contacts')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-contacts"
          />
          <SidebarItem 
            icon={<FileText size={20} />} 
            label="Notes" 
            active={activeSidebarTab === 'notes'} 
            onClick={() => setActiveSidebarTab('notes')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-notes"
          />
          <SidebarItem 
            icon={<Video size={20} />} 
            label="Clips" 
            active={activeSidebarTab === 'clips'} 
            onClick={() => setActiveSidebarTab('clips')}
            collapsed={isSidebarCollapsed}
          />
          {isAdmin ? (
            <SidebarItem 
              icon={<Star size={20} />} 
              label="Feedback" 
              active={false} 
              onClick={() => navigate('/feedback')}
              collapsed={isSidebarCollapsed}
            />
          ) : (
            <SidebarItem 
              icon={<Star size={20} />} 
              label="Send Feedback" 
              active={isFeedbackModalOpen} 
              onClick={() => setIsFeedbackModalOpen(true)}
              collapsed={isSidebarCollapsed}
            />
          )}
          <SidebarItem 
            icon={<Settings size={20} />} 
            label="Settings" 
            active={activeSidebarTab === 'settings'} 
            onClick={() => setActiveSidebarTab('settings')}
            collapsed={isSidebarCollapsed}
          />
        </nav>

        <div className={cn("border-t border-neutral-100", isSidebarCollapsed ? "px-2 py-3" : "p-3")}>
          <button 
            onClick={logout}
            className={cn(
              "w-full flex items-center text-slate-500 hover:text-rose-600 hover:bg-rose-50/70 rounded-xl transition-colors cursor-pointer",
              isSidebarCollapsed ? "flex-col justify-center px-1.5 py-2 gap-1" : "px-3.5 py-2.5 gap-3"
            )}
            title={isSidebarCollapsed ? "Sign out" : undefined}
          >
            <LogOut size={isSidebarCollapsed ? 18 : 19} className="shrink-0" />
            <span className={cn(
              "font-medium leading-tight whitespace-nowrap",
              isSidebarCollapsed ? "text-[11px] text-center" : "text-sm"
            )}>
              Sign out
            </span>
          </button>
        </div>
      </aside>

      {/* Sidebar - Mobile Bottom Sheet (White, rounded edges, matches meeting room 3-dot drawer) */}
      <AnimatePresence>
        {isMobileMenuOpen && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileMenuOpen(false)}
              className="fixed inset-0 bg-slate-900/35 backdrop-blur-xs z-[100] md:hidden"
            />
            <motion.aside 
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 280 }}
              style={{ overscrollBehaviorY: 'contain' }}
              className="fixed inset-x-2.5 bottom-2.5 z-[110] bg-white text-slate-900 rounded-[28px] shadow-2xl border border-neutral-200/80 pb-[max(0.875rem,env(safe-area-inset-bottom))] max-h-[82dvh] flex flex-col overflow-hidden overscroll-contain md:hidden"
            >
              {/* Centered Drag Handle */}
              <div
                className="pt-3 pb-1.5 flex items-center justify-center shrink-0 touch-none select-none"
                onTouchStart={(e) => {
                  mobileMenuTouchStartYRef.current = e.touches[0]?.clientY ?? null;
                }}
                onTouchMove={(e) => {
                  const startY = mobileMenuTouchStartYRef.current;
                  const curY = e.touches[0]?.clientY;
                  if (startY !== null && curY !== undefined && curY - startY > 6) {
                    e.preventDefault();
                  }
                }}
                onTouchEnd={(e) => {
                  const startY = mobileMenuTouchStartYRef.current;
                  const endY = e.changedTouches[0]?.clientY;
                  mobileMenuTouchStartYRef.current = null;
                  if (startY !== null && endY !== undefined && endY - startY > 44) {
                    setIsMobileMenuOpen(false);
                  }
                }}
              >
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="w-9 h-1 bg-slate-300 rounded-full cursor-pointer"
                  aria-label="Close navigation menu"
                />
              </div>

              {/* Header Row */}
              <div className="px-5 pt-1 pb-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 bg-stone-50 border border-neutral-200/70 rounded-xl flex items-center justify-center p-1 overflow-hidden shrink-0">
                    <img src="/forum-logo.png" className="w-full h-full object-contain" alt="Forum" />
                  </div>
                  <span className="text-base font-bold text-slate-900 tracking-tight truncate">Forum</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-full transition-colors cursor-pointer"
                  aria-label="Close menu"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Clean 3-Column White Navigation Grid */}
              <div
                ref={mobileMenuScrollRef}
                style={{ overscrollBehaviorY: 'contain' }}
                onTouchStart={(e) => {
                  if ((mobileMenuScrollRef.current?.scrollTop ?? 0) <= 0) {
                    mobileMenuTouchStartYRef.current = e.touches[0]?.clientY ?? null;
                  } else {
                    mobileMenuTouchStartYRef.current = null;
                  }
                }}
                onTouchMove={(e) => {
                  const startY = mobileMenuTouchStartYRef.current;
                  const curY = e.touches[0]?.clientY;
                  if (
                    startY !== null &&
                    curY !== undefined &&
                    curY - startY > 10 &&
                    (mobileMenuScrollRef.current?.scrollTop ?? 0) <= 0
                  ) {
                    e.preventDefault();
                  }
                }}
                onTouchEnd={(e) => {
                  const startY = mobileMenuTouchStartYRef.current;
                  const endY = e.changedTouches[0]?.clientY;
                  mobileMenuTouchStartYRef.current = null;
                  if (
                    startY !== null &&
                    endY !== undefined &&
                    endY - startY > 64 &&
                    (mobileMenuScrollRef.current?.scrollTop ?? 0) <= 0
                  ) {
                    setIsMobileMenuOpen(false);
                  }
                }}
                className="flex-1 overflow-y-auto overscroll-contain no-scrollbar px-4 pt-1 pb-3"
              >
                <div className="grid grid-cols-3 gap-x-2 gap-y-2.5">
                  {[
                    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={20} />, onSelect: () => setActiveSidebarTab('dashboard') },
                    { id: 'meetings', label: 'Meetings', icon: <Video size={20} />, onSelect: () => setActiveSidebarTab('meetings') },
                    { id: 'canvas', label: 'Canvas', icon: <Layers size={20} />, onSelect: () => setActiveSidebarTab('canvas') },
                    { id: 'calendar', label: 'Calendar', icon: <Calendar size={20} />, onSelect: () => setActiveSidebarTab('calendar') },
                    { id: 'contacts', label: 'Contacts', icon: <Users size={20} />, onSelect: () => setActiveSidebarTab('contacts') },
                    { id: 'notes', label: 'Notes', icon: <FileText size={20} />, onSelect: () => setActiveSidebarTab('notes') },
                    { id: 'clips', label: 'Clips', icon: <Video size={20} />, onSelect: () => setActiveSidebarTab('clips') },
                    isAdmin
                      ? { id: 'feedback', label: 'Feedback', icon: <Star size={20} />, onSelect: () => navigate('/feedback') }
                      : { id: 'send-feedback', label: 'Send Feedback', icon: <Star size={20} />, onSelect: () => setIsFeedbackModalOpen(true) },
                    { id: 'settings', label: 'Settings', icon: <Settings size={20} />, onSelect: () => setActiveSidebarTab('settings') },
                  ].map((item) => {
                    const isActive = activeSidebarTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          item.onSelect();
                          setIsMobileMenuOpen(false);
                        }}
                        className={cn(
                          "py-3 px-2 rounded-2xl flex flex-col items-center justify-center gap-1.5 min-h-[72px] transition-colors cursor-pointer",
                          isActive
                            ? "bg-emerald-50 text-emerald-800 font-semibold"
                            : "text-slate-700 hover:bg-stone-50 active:bg-stone-100 font-medium"
                        )}
                      >
                        <span className={cn("shrink-0", isActive ? "text-emerald-700" : "text-slate-600")}>
                          {item.icon}
                        </span>
                        <span className="text-[12px] leading-tight text-center whitespace-nowrap truncate max-w-full">
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Footer Action */}
              <div className="px-4 pt-2 border-t border-neutral-100 shrink-0">
                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      logout();
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50/70 rounded-2xl transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <LogOut size={17} />
                    <span>Sign out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      login();
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-slate-900 bg-stone-100 hover:bg-stone-200/70 rounded-2xl transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>Sign in with Google</span>
                  </button>
                )}
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden min-w-0">
        {/* Top Header */}
        <header className={cn(
          "bg-[#FBFBFA]/90 backdrop-blur-md border-b border-neutral-200/60 flex items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 sticky top-0 z-[60] shrink-0 transition-all duration-300 ease-in-out",
          isHeaderVisible
            ? "h-16 lg:h-[72px] opacity-100 overflow-visible"
            : "h-0 opacity-0 pointer-events-none overflow-hidden border-b-0"
        )}>
          <div className={cn(
            "flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0 transition-all",
            isMobileSearchOpen ? "max-w-full" : "md:max-w-md"
          )}>
            <button 
              type="button"
              data-tour="mobile-menu-btn"
              onClick={() => setIsMobileMenuOpen(true)}
              className={cn(
                "md:hidden w-10 h-10 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-stone-200/60 rounded-xl transition-colors shrink-0 cursor-pointer",
                isMobileSearchOpen && "hidden"
              )}
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>

            {!isMobileSearchOpen && (
              <div className="md:hidden flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 bg-white border border-neutral-200/70 rounded-lg flex items-center justify-center p-1 shrink-0">
                  <img src="/forum-logo.png" className="w-full h-full object-contain" alt="Forum" />
                </div>
                <span className="text-base font-semibold text-slate-900 tracking-tight truncate">
                  Forum
                </span>
              </div>
            )}

            <div
              className={cn(
                "relative w-full group/search",
                !isMobileSearchOpen && "hidden md:block"
              )}
              ref={searchRef}
            >
              {isMobileSearchOpen ? (
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileSearchOpen(false);
                    setShowSearchDropdown(false);
                  }}
                  className="md:hidden absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer z-10"
                  aria-label="Close search"
                >
                  <ArrowLeft size={18} />
                </button>
              ) : (
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={17} />
              )}
              <Search className={cn(
                "hidden md:block absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none",
                !isMobileSearchOpen && "hidden"
              )} size={17} />
              <input 
                ref={searchInputRef}
                type="text" 
                placeholder="Search meetings, contacts or notes..." 
                className={cn(
                  "w-full pr-9 py-2 bg-white border border-neutral-200/80 focus:border-emerald-700/50 rounded-xl focus:ring-2 focus:ring-emerald-700/15 outline-none text-sm text-slate-900 placeholder:text-slate-400 transition-all",
                  isMobileSearchOpen ? "pl-10 md:pl-10" : "pl-10"
                )}
                value={searchQuery}
                onFocus={() => {
                  setIsMobileSearchOpen(true);
                  setShowSearchDropdown(true);
                }}
                onClick={() => {
                  setIsMobileSearchOpen(true);
                  setShowSearchDropdown(true);
                }}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSearchDropdown(true);
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                  aria-label="Clear search"
                >
                  <X size={15} />
                </button>
              )}
              
              {/* Outlook-style Search Results Card */}
              <AnimatePresence>
                {showSearchDropdown && searchQuery.trim().length > 0 && (
                  <motion.div 
                    initial={{ opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.95 }}
                    className="absolute top-full left-0 right-0 mt-2 bg-white rounded-2xl shadow-2xl p-2 z-[100] max-h-[480px] overflow-y-auto custom-scroll"
                  >
                    <div className="p-2 space-y-4">
                      {/* Meetings Results */}
                      {meetings.filter(m => m.title.toLowerCase().includes(searchQuery.toLowerCase())).length > 0 && (
                        <div>
                          <p className="px-2 pb-2 text-[10px] font-black text-gray-400 uppercase tracking-widest">Meetings</p>
                          <div className="space-y-1">
                            {meetings.filter(m => m.title.toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 5).map(m => (
                              <button 
                                key={m.id}
                                onClick={() => { 
                                  const isPast = m.startTime.getTime() < Date.now();
                                  // Keep the search query so the tab shows "just results"
                                  setShowSearchDropdown(false);
                                  setIsMobileSearchOpen(false);
                                  setActiveSidebarTab('meetings');
                                  setMeetingSubTab(isPast ? 'previous' : 'upcoming');
                                  
                                  // Calculate page for when search is cleared
                                  let sortedList = meetings.filter(item => {
                                    const itemPast = item.startTime.getTime() < Date.now();
                                    return isPast ? itemPast : !itemPast;
                                  });
                                  if (isPast) sortedList = [...sortedList].sort((a,b) => b.startTime.getTime() - a.startTime.getTime());
                                  
                                  const index = sortedList.findIndex(item => item.id === m.id);
                                  if (index !== -1) {
                                    setMeetingsPage(Math.floor(index / meetingsPerPage) + 1);
                                  }

                                  // Close dropdown by blurring search or clearing temporarily if needed
                                  // For now, we scroll to it. If searchQuery is kept, results will be filtered.
                                  setTimeout(() => {
                                    const el = document.getElementById(`meeting-${m.id}`);
                                    if (el) {
                                      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                      el.classList.add('ring-2', 'ring-accent-blue', 'ring-offset-4', 'duration-500');
                                      setTimeout(() => el.classList.remove('ring-2', 'ring-accent-blue', 'ring-offset-4'), 3000);
                                    }
                                  }, 500);
                                }}
                                className="w-full flex items-center gap-3 p-2 hover:bg-gray-50 rounded-xl transition-all text-left group"
                              >
                                <div className="w-10 h-10 bg-blue-50 text-accent-blue rounded-lg flex items-center justify-center shrink-0">
                                  <Video size={18} />
                                </div>
                                <div>
                                  <p className="text-sm font-bold text-gray-900 group-hover:text-accent-blue transition-colors line-clamp-1">{m.title}</p>
                                  <p className="text-[10px] text-gray-500">{format(m.startTime, 'MMM d, h:mm a')}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Contacts Results */}
                      {contacts.filter(c => (c.displayName || c.name || '').toLowerCase().includes(searchQuery.toLowerCase()) || (c.email || '').toLowerCase().includes(searchQuery.toLowerCase())).length > 0 && (
                        <div>
                          <p className="px-2 pb-2 text-[10px] font-black text-gray-400 uppercase tracking-widest">Contacts</p>
                          <div className="space-y-1">
                            {contacts.filter(c => (c.displayName || c.name || '').toLowerCase().includes(searchQuery.toLowerCase()) || (c.email || '').toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 3).map(c => (
                              <button 
                                key={c.id}
                                onClick={() => { 
                                  setSearchQuery(''); 
                                  setShowSearchDropdown(false);
                                  setIsMobileSearchOpen(false);
                                  setActiveSidebarTab('contacts'); 
                                }}
                                className="w-full flex items-center gap-3 p-2 hover:bg-gray-50 rounded-xl transition-all text-left group"
                              >
                                <img 
                                  src={c.photoURL || c.avatar || `https://www.gravatar.com/avatar/${btoa(c.email || 'user').substring(0, 10)}?d=identicon`} 
                                  className="w-10 h-10 rounded-lg object-cover shrink-0" 
                                  alt="" 
                                  referrerPolicy="no-referrer" 
                                />
                                <div>
                                  <p className="text-sm font-bold text-gray-900 group-hover:text-accent-blue transition-colors line-clamp-1">{c.displayName || c.name || c.email}</p>
                                  <p className="text-[10px] text-gray-500">{c.role || c.email || 'Contact'}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Notes Results */}
                      {notes.filter(n => (n.title || '').toLowerCase().includes(searchQuery.toLowerCase()) || (n.body || n.content || '').toLowerCase().includes(searchQuery.toLowerCase())).length > 0 && (
                        <div>
                          <p className="px-2 pb-2 text-[10px] font-black text-gray-400 uppercase tracking-widest">Notes</p>
                          <div className="space-y-1">
                            {notes.filter(n => (n.title || '').toLowerCase().includes(searchQuery.toLowerCase()) || (n.body || n.content || '').toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 3).map(n => (
                              <button 
                                key={n.id}
                                onClick={() => { 
                                  setSearchQuery(''); 
                                  setShowSearchDropdown(false);
                                  setIsMobileSearchOpen(false);
                                  setActiveSidebarTab('notes'); 
                                }}
                                className="w-full flex items-center gap-3 p-2 hover:bg-gray-50 rounded-xl transition-all text-left group"
                              >
                                <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-lg flex items-center justify-center shrink-0">
                                  <FileText size={18} />
                                </div>
                                <div>
                                  <p className="text-sm font-bold text-gray-900 group-hover:text-accent-blue transition-colors line-clamp-1">{n.title || 'Untitled Note'}</p>
                                  <p className="text-[10px] text-gray-500 line-clamp-1">{n.body || n.content || ''}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* No Results */}
                      {meetings.filter(m => (m.title || '').toLowerCase().includes(searchQuery.toLowerCase())).length === 0 &&
                       contacts.filter(c => (c.displayName || c.name || '').toLowerCase().includes(searchQuery.toLowerCase())).length === 0 &&
                       notes.filter(n => (n.title || '').toLowerCase().includes(searchQuery.toLowerCase())).length === 0 && (
                        <div className="p-10 text-center space-y-3">
                          <div className="w-16 h-16 bg-gray-50 rounded-full flex items-center justify-center mx-auto">
                            <Search className="text-gray-300" size={32} />
                          </div>
                          <p className="text-sm font-bold text-gray-900">No results found</p>
                          <p className="text-xs text-gray-400">Try searching for something else</p>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div className={cn(
            "flex items-center gap-1.5 sm:gap-3 shrink-0",
            isMobileSearchOpen && "hidden md:flex"
          )}>
            <button
              type="button"
              onClick={() => {
                setIsMobileSearchOpen(true);
                setShowSearchDropdown(true);
                setTimeout(() => searchInputRef.current?.focus(), 40);
              }}
              className="md:hidden w-10 h-10 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-stone-200/60 rounded-xl transition-colors cursor-pointer"
              aria-label="Search workspace"
            >
              <Search size={19} />
            </button>

            <div className="relative">
              <button 
                type="button"
                onClick={() => setIsNotificationsOpen(!isNotificationsOpen)}
                className="relative w-10 h-10 flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-stone-200/60 rounded-xl transition-colors cursor-pointer"
                aria-label="Notifications"
              >
                <Bell size={19} />
                {notifications.filter(n => !n.read).length > 0 && (
                  <span className="absolute top-2.5 right-2.5 w-2 h-2 bg-rose-500 rounded-full ring-2 ring-[#FBFBFA]" />
                )}
              </button>
              
              <AnimatePresence>
                {isNotificationsOpen && (
                  <>
                    <div className="fixed inset-0 z-[70]" onClick={() => setIsNotificationsOpen(false)} />
                    <motion.div 
                      initial={{ opacity: 0, y: 10, scale: 0.95 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 10, scale: 0.95 }}
                      className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-white rounded-3xl shadow-2xl py-4 z-[80] overflow-hidden"
                    >
                      <div className="px-6 pb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-gray-900 text-sm">Notifications</p>
                          {notifications.filter(n => !n.read).length > 0 && (
                            <span className="text-[11px] font-semibold text-accent-blue">
                              · {notifications.filter(n => !n.read).length} new
                            </span>
                          )}
                        </div>
                        {notifications.some(n => !n.read) && (
                          <button
                            type="button"
                            onClick={markAllNotificationsRead}
                            className="text-[11px] font-medium text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                          >
                            Mark all read
                          </button>
                        )}
                      </div>

                      {/* Push Notification Enable Bar */}
                      <div className="px-6 py-2.5 bg-stone-50/80 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-600 truncate">
                          {notifPermission === 'granted' && pushPrefs.enabled
                            ? 'Push alerts active'
                            : notifPermission === 'denied'
                              ? 'Push blocked in browser'
                              : 'Get browser push alerts'}
                        </span>
                        {notifPermission !== 'granted' ? (
                          <button
                            type="button"
                            disabled={notifPermission === 'denied' || notifPermission === 'unsupported'}
                            onClick={async () => {
                              const res = await requestForumNotificationPermission();
                              setNotifPermission(res);
                              if (res === 'granted') {
                                const next = { ...pushPrefs, enabled: true };
                                setPushPrefs(next);
                                savePushPreferences(next);
                                void triggerForumPushNotification({
                                  title: 'Forum Push Notifications Enabled',
                                  body: 'You will receive calendar & meeting reminders.',
                                  url: '/dashboard'
                                });
                              }
                            }}
                            className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer disabled:opacity-40 whitespace-nowrap"
                          >
                            Enable
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              void triggerForumPushNotification({
                                title: 'Forum Alert Test',
                                body: 'Push notifications are working for Forum meetings.',
                                url: '/dashboard'
                              });
                            }}
                            className="text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                          >
                            Test
                          </button>
                        )}
                      </div>

                      <div className="max-h-[380px] overflow-y-auto custom-scroll">
                        {notifications.length === 0 ? (
                          <div className="p-10 text-center space-y-3">
                            <div className="w-12 h-12 bg-gray-50 rounded-full flex items-center justify-center mx-auto text-gray-300">
                              <Bell size={20} />
                            </div>
                            <p className="text-xs text-gray-500 font-medium">You're all caught up!</p>
                          </div>
                        ) : (
                          <div>
                            {notifications.map(n => (
                              <button 
                                key={n.id} 
                                onClick={() => {
                                  markNotificationRead(n.id);
                                  setIsNotificationsOpen(false);
                                  if (n.roomId) navigate(`/invite/${n.roomId}`);
                                }}
                                className={cn(
                                  "w-full px-6 py-4 text-left transition-all hover:bg-gray-50 flex gap-3 cursor-pointer",
                                  !n.read && "bg-blue-50/30"
                                )}
                              >
                                <div className={cn(
                                  "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                                  n.type === 'meeting' ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-slate-500"
                                )}>
                                  {n.type === 'meeting' ? <Video size={16} /> : <Bell size={16} />}
                                </div>
                                <div className="space-y-1 min-w-0">
                                  <p className="text-sm font-bold text-gray-900 line-clamp-1">{n.title}</p>
                                  <p className="text-xs text-gray-500 line-clamp-2 leading-relaxed">{n.message}</p>
                                  <p className="text-[10px] text-gray-400">{n.createdAt?.toDate ? format(n.createdAt.toDate(), 'h:mm a') : 'Now'}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>

            <div className="flex items-center">
              {user ? (
                <div className="relative">
                  {(() => {
                    const meta = getPresenceMeta(userStatus, userStatus !== 'offline');
                    return (
                      <button
                        type="button"
                        onClick={() => setIsProfileMenuOpen(v => !v)}
                        className="flex items-center gap-2 p-1 sm:pr-2.5 rounded-full hover:bg-stone-200/60 transition-colors cursor-pointer"
                        title="Account & availability"
                        aria-label="Account and availability menu"
                      >
                        <div className="relative shrink-0">
                          {user.photoURL ? (
                            <img 
                              src={user.photoURL} 
                              alt={user.displayName || 'Account'} 
                              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-cover border border-neutral-200/70"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-slate-900 text-white text-xs font-semibold flex items-center justify-center">
                              {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                            </div>
                          )}
                          <span className={cn("absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#FBFBFA]", meta.dotClass)} />
                        </div>
                        <span className="hidden sm:inline text-xs font-medium text-slate-700 max-w-[110px] truncate">
                          {user.displayName?.split(' ')[0] || meta.label}
                        </span>
                        <ChevronDown size={14} className="hidden sm:block text-slate-400 shrink-0" />
                      </button>
                    );
                  })()}

                  <AnimatePresence>
                    {isProfileMenuOpen && (
                      <>
                        <div className="fixed inset-0 z-[70]" onClick={() => setIsProfileMenuOpen(false)} />
                        <motion.div
                          initial={{ opacity: 0, y: 6, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.97 }}
                          className="absolute right-0 mt-2 w-60 bg-white border border-neutral-200/80 rounded-2xl shadow-xl py-2 z-[80] overflow-hidden"
                        >
                          <div className="px-4 py-2 border-b border-neutral-100">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {user.displayName || 'Workspace member'}
                            </p>
                            <p className="text-xs text-slate-500 truncate">{user.email}</p>
                          </div>

                          <div className="px-2 py-2 border-b border-neutral-100 space-y-0.5">
                            <p className="px-2.5 pb-1 text-[11px] font-medium text-slate-400">Availability</p>
                            {(
                              [
                                { id: 'available', label: 'Available', dot: 'bg-emerald-500' },
                                { id: 'busy', label: 'Busy', dot: 'bg-rose-500' },
                                { id: 'away', label: 'Away', dot: 'bg-amber-400' },
                                { id: 'offline', label: 'Appear Offline', dot: 'bg-slate-300' },
                              ] as const
                            ).map((option) => (
                              <button
                                key={option.id}
                                type="button"
                                onClick={() => {
                                  handleStatusChange(option.id);
                                  setIsProfileMenuOpen(false);
                                }}
                                className={cn(
                                  "w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs transition-colors cursor-pointer whitespace-nowrap",
                                  userStatus === option.id
                                    ? "bg-emerald-50 text-emerald-800 font-semibold"
                                    : "text-slate-700 hover:bg-stone-50"
                                )}
                              >
                                <span className="flex items-center gap-2.5">
                                  <span className={cn("w-2 h-2 rounded-full shrink-0", option.dot)} />
                                  <span>{option.label}</span>
                                </span>
                                {userStatus === option.id && <Check size={13} className="text-emerald-700" />}
                              </button>
                            ))}
                          </div>

                          <div className="px-2 pt-1.5 space-y-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setIsProfileMenuOpen(false);
                                setActiveSidebarTab('settings');
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-stone-50 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Settings size={14} className="text-slate-400" />
                              <span>Settings</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsProfileMenuOpen(false);
                                logout();
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50/70 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <LogOut size={14} className="text-rose-500" />
                              <span>Sign out</span>
                            </button>
                          </div>
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
              ) : (
                <button 
                  onClick={login}
                  disabled={isLoggingIn}
                  className="bg-white border border-neutral-200/80 hover:bg-stone-50 text-slate-800 flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {isLoggingIn ? (
                    <div className="w-3.5 h-3.5 border-2 border-emerald-700 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-3.5 h-3.5 shrink-0" alt="Google" />
                  )}
                  <span>Sign in</span>
                </button>
              )}
            </div>
          </div>
        </header>

        <div onScroll={handleScroll} className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6 lg:px-10 lg:py-8 custom-scroll bg-[#FBFBFA]">
          <div className="max-w-5xl mx-auto space-y-8">
            {/* Guest Banner */}
            {!user && !authLoading && (
              <div className="rounded-2xl bg-stone-50/80 p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 text-center sm:text-left">
                  <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center shrink-0">
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-5 h-5" alt="Google" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">Sign in to save your workspace</h3>
                    <p className="text-xs text-gray-500 mt-0.5">Sync meetings, contacts, notes, and Google Calendar seamlessly across all your devices.</p>
                  </div>
                </div>
                <button 
                  onClick={login}
                  disabled={isLoggingIn}
                  className="w-full sm:w-auto px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-all flex items-center justify-center gap-2 shrink-0 active:scale-95 disabled:opacity-60 cursor-pointer"
                >
                  {isLoggingIn ? (
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-3.5 h-3.5 shrink-0 brightness-0 invert" alt="Google" />
                  )}
                  <span>Sign in with Google</span>
                </button>
              </div>
            )}

            {activeSidebarTab === 'dashboard' && (() => {
              const renderNewMeetingDropdown = (source: 'empty' | 'header') => {
                const isOpen = newMeetingMenuSource === source;
                const isCompact = source === 'header';
                return (
                  <div className="relative inline-flex" data-tour="new-meeting-btn">
                    <button
                      type="button"
                      onClick={() => setNewMeetingMenuSource(isOpen ? null : source)}
                      className={cn(
                        "inline-flex items-center bg-emerald-700 hover:bg-emerald-800 text-white font-semibold transition-colors cursor-pointer whitespace-nowrap",
                        isCompact
                          ? "h-9 gap-1.5 px-3.5 text-xs rounded-xl"
                          : "gap-2.5 px-6 py-3 text-sm rounded-2xl shadow-md shadow-emerald-900/15"
                      )}
                    >
                      <Video size={isCompact ? 15 : 18} className="shrink-0" />
                      <span>New Meeting</span>
                      <ChevronDown size={isCompact ? 14 : 16} className={cn("opacity-85 transition-transform", isOpen && "rotate-180")} />
                    </button>

                    <AnimatePresence>
                      {isOpen && (
                        <>
                          <div className="fixed inset-0 z-40" onClick={() => setNewMeetingMenuSource(null)} />
                          <motion.div
                            initial={{ opacity: 0, y: 6, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 6, scale: 0.98 }}
                            className={cn(
                              "mt-2 top-full w-64 bg-white border border-neutral-200/80 rounded-2xl shadow-xl py-2 z-50 overflow-hidden text-left",
                              isCompact ? "absolute right-0" : "absolute left-1/2 -translate-x-1/2"
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const id = Math.random().toString(36).substring(2, 12);
                                joinMeeting(id, true);
                                setNewMeetingMenuSource(null);
                              }}
                              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-800 hover:bg-stone-50 transition-colors cursor-pointer"
                            >
                              <Video size={16} className="text-emerald-700 shrink-0" />
                              <span className="font-medium">Create instant meeting</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsScheduling(true);
                                setNewMeetingMenuSource(null);
                              }}
                              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-800 hover:bg-stone-50 transition-colors cursor-pointer"
                            >
                              <Calendar size={16} className="text-emerald-700 shrink-0" />
                              <span className="font-medium">Schedule meeting</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsJoinMeetingModalOpen(true);
                                setNewMeetingMenuSource(null);
                              }}
                              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-slate-800 hover:bg-stone-50 transition-colors cursor-pointer"
                            >
                              <Users size={16} className="text-emerald-700 shrink-0" />
                              <span className="font-medium">Join with code or link</span>
                            </button>

                            <div className="mt-1 pt-1 px-2.5">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const pmiRoom = `pmi-${user?.uid || 'guest'}`;
                                    joinMeeting(pmiRoom, true);
                                    setNewMeetingMenuSource(null);
                                  }}
                                  className="flex-1 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap text-center"
                                >
                                  Start PMI call
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const link = `${window.location.origin}/meeting/pmi-${user?.uid || 'guest'}`;
                                    navigator.clipboard.writeText(`Join my Personal Meeting Room: ${link}`);
                                    setDashboardToast({ message: "Personal Meeting link copied to clipboard", type: 'success' });
                                    setNewMeetingMenuSource(null);
                                  }}
                                  className="p-1.5 bg-transparent hover:bg-stone-100/80 text-slate-400 hover:text-slate-600 rounded-lg transition-colors cursor-pointer shrink-0 flex items-center justify-center"
                                  title="Copy Personal Meeting Link"
                                  aria-label="Copy Personal Meeting Link"
                                >
                                  <Copy size={15} />
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        </>
                      )}
                    </AnimatePresence>
                  </div>
                );
              };

              const upcomingItems = meetings
                .filter(m => m.title.toLowerCase().includes(searchQuery.toLowerCase()))
                .filter(m => showPastInUpcoming || m.startTime.getTime() >= Date.now());

              return (
              <>
                {/* Meetings List & Recent Recordings — Aligned Clean Surface */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                  <div className="lg:col-span-2 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-lg sm:text-xl font-semibold text-slate-900 tracking-tight truncate">
                        Upcoming Meetings
                      </h3>
                      <div className="flex items-center gap-2 shrink-0">
                        {/* Filter & View All Dropdown */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setIsUpcomingFilterOpen(v => !v)}
                            className={cn(
                              "h-9 px-2.5 sm:px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                              showPastInUpcoming
                                ? "bg-emerald-50/80 border-emerald-200/80 text-emerald-800"
                                : "bg-white border-neutral-200/80 text-slate-600 hover:text-slate-900 hover:bg-stone-50"
                            )}
                            aria-label="Filter and view options"
                          >
                            <SlidersHorizontal size={14} className="shrink-0" />
                            <span className="hidden sm:inline">Filter</span>
                            <ChevronDown size={13} className={cn("opacity-70 transition-transform", isUpcomingFilterOpen && "rotate-180")} />
                          </button>

                          <AnimatePresence>
                            {isUpcomingFilterOpen && (
                              <>
                                <div className="fixed inset-0 z-40" onClick={() => setIsUpcomingFilterOpen(false)} />
                                <motion.div
                                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                                  animate={{ opacity: 1, y: 0, scale: 1 }}
                                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                                  className="absolute right-0 mt-2 w-56 bg-white border border-neutral-200/80 rounded-2xl shadow-xl py-1.5 z-50 overflow-hidden"
                                >
                                  <button
                                    type="button"
                                    onClick={() => setShowPastInUpcoming(v => !v)}
                                    className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-stone-50 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <span>Include past meetings</span>
                                    <span
                                      className={cn(
                                        "w-8 h-4.5 rounded-full relative transition-colors shrink-0",
                                        showPastInUpcoming ? "bg-emerald-700" : "bg-stone-200"
                                      )}
                                    >
                                      <span
                                        className={cn(
                                          "absolute top-0.5 w-3.5 h-3.5 bg-white rounded-full transition-all shadow-xs",
                                          showPastInUpcoming ? "left-4" : "left-0.5"
                                        )}
                                      />
                                    </span>
                                  </button>
                                  <div className="my-1 border-t border-neutral-100" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIsUpcomingFilterOpen(false);
                                      setActiveSidebarTab('meetings');
                                    }}
                                    className="w-full flex items-center justify-between px-3.5 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-50/70 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <span>View all meetings</span>
                                    <ArrowRight size={13} />
                                  </button>
                                </motion.div>
                              </>
                            )}
                          </AnimatePresence>
                        </div>

                        {upcomingItems.length > 0 && renderNewMeetingDropdown('header')}
                      </div>
                    </div>

                    <div className="space-y-3">
                      {loading ? (
                        <div className="py-12 flex justify-center bg-white border border-neutral-200/70 rounded-2xl">
                          <RefreshCw className="animate-spin text-slate-300" size={26} />
                        </div>
                      ) : upcomingItems.length === 0 ? (
                        <div className="py-12 px-6 text-center space-y-4 bg-white border border-neutral-200/70 rounded-2xl">
                          <div className="w-12 h-12 bg-emerald-50 text-emerald-700 rounded-2xl flex items-center justify-center mx-auto">
                            <Calendar size={22} />
                          </div>
                          <div className="space-y-1">
                            <p className="text-slate-900 font-medium text-sm">No meetings scheduled</p>
                            <p className="text-slate-500 text-xs">Start an instant room or schedule one for later.</p>
                          </div>
                          <div className="pt-1 flex justify-center">
                            {renderNewMeetingDropdown('empty')}
                          </div>
                        </div>
                      ) : (
                        upcomingItems.slice(0, 3).map(meeting => (
                          <MeetingCard 
                            key={meeting.id} 
                            meeting={meeting} 
                            onJoin={() => joinMeeting(meeting.roomId)}
                            onInvite={() => {
                              setInviteModalMeeting(meeting);
                              setInviteEmailInput('');
                              setInviteLinkCopied(false);
                            }}
                            onEdit={() => handleEditMeeting(meeting)}
                            onDelete={() => handleDeleteMeeting(meeting.id)}
                          />
                        ))
                      )}
                    </div>
                  </div>

                  {/* Side Column: Dynamic Recent Recordings */}
                  <div className="space-y-4" data-tour="recent-recordings">
                    <div className="flex items-center justify-between gap-3 h-9">
                      <h3 className="text-lg sm:text-xl font-semibold text-slate-900 tracking-tight truncate">Recent Recordings</h3>
                      <button 
                        type="button"
                        onClick={() => {
                          setActiveSidebarTab('meetings');
                          setMeetingSubTab('recordings');
                        }}
                        className="text-xs font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        View all
                      </button>
                    </div>
                    <div className="bg-white border border-neutral-200/70 rounded-2xl divide-y divide-neutral-100 overflow-hidden">
                      {recordings.length === 0 ? (
                        <div className="py-10 px-4 text-center space-y-2">
                          <Video className="text-slate-300 mx-auto" size={22} />
                          <p className="text-xs text-slate-500">No recordings yet.</p>
                        </div>
                      ) : (
                        recordings.slice(0, 3).map(rec => (
                          <button
                            key={rec.id}
                            type="button"
                            onClick={() => {
                              setActiveSidebarTab('meetings');
                              setMeetingSubTab('recordings');
                            }}
                            className="w-full text-left p-3.5 flex items-center gap-3 group cursor-pointer hover:bg-stone-50/90 transition-colors"
                          >
                            <div className="w-10 h-10 bg-emerald-50 text-emerald-700 rounded-xl flex items-center justify-center shrink-0">
                              <Video size={17} />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">{rec.title || 'Meeting Recording'}</p>
                              <p className="text-xs text-slate-400 tabular-nums mt-0.5">
                                {rec.createdAt?.toDate ? format(rec.createdAt.toDate(), 'MMM d, yyyy') : 'Recently'}
                              </p>
                            </div>
                            <ChevronRight size={15} className="text-slate-300 group-hover:text-slate-500 shrink-0 transition-colors" />
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* Recent Meeting History — Clean Flat Rows */}
                {(() => {
                  const nowMs = Date.now();
                  const qLower = searchQuery.trim().toLowerCase();
                  const dedupedByRoom = new Map<string, Meeting>();

                  meetings
                    .filter(m => isHistoricalMeeting(m, nowMs))
                    .forEach(m => {
                      const key = m.roomId || m.id;
                      const prev = dedupedByRoom.get(key);
                      if (!prev || getMeetingRecencyMs(m) > getMeetingRecencyMs(prev)) {
                        dedupedByRoom.set(key, m);
                      }
                    });

                  const historyItems = Array.from(dedupedByRoom.values())
                    .filter(m =>
                      !qLower ||
                      m.title.toLowerCase().includes(qLower) ||
                      m.roomId.toLowerCase().includes(qLower) ||
                      (m.hostName || '').toLowerCase().includes(qLower)
                    )
                    .sort((a, b) => getMeetingRecencyMs(b) - getMeetingRecencyMs(a));

                  const visibleHistory = historyItems.slice(0, 5);

                  return (
                    <section aria-labelledby="recent-history-heading" className="space-y-4">
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-baseline gap-2.5 min-w-0">
                          <h3 id="recent-history-heading" className="text-lg font-semibold text-slate-900 tracking-tight truncate">
                            Recent Meeting History
                          </h3>
                          {!loading && historyItems.length > 0 && (
                            <span className="text-xs font-medium text-slate-400 tabular-nums shrink-0">
                              {historyItems.length}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSidebarTab('meetings');
                            setMeetingSubTab('previous');
                            setMeetingsPage(1);
                          }}
                          className="text-sm font-medium text-emerald-700 hover:text-emerald-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          View all
                        </button>
                      </div>

                      {loading ? (
                        <div className="space-y-1">
                          {[0, 1, 2].map((idx) => (
                            <div key={idx} className="p-3.5 sm:px-4 flex items-center justify-between gap-4 animate-pulse rounded-2xl">
                              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                <div className="w-11 h-11 rounded-xl bg-stone-100 shrink-0" />
                                <div className="space-y-2 flex-1 max-w-sm">
                                  <div className="h-3.5 bg-stone-100 rounded w-3/5" />
                                  <div className="h-3 bg-stone-100 rounded w-4/5" />
                                </div>
                              </div>
                              <div className="h-8 w-20 bg-stone-100 rounded-xl shrink-0" />
                            </div>
                          ))}
                        </div>
                      ) : visibleHistory.length === 0 ? (
                        <div className="py-8 text-center space-y-3">
                          <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
                            <Clock size={20} />
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-medium text-slate-900">
                              {qLower ? `No past rooms matching "${searchQuery}"` : 'No recent meetings yet'}
                            </p>
                            <p className="text-xs text-slate-500">
                              {qLower
                                ? 'Try searching another title, room code, or host name.'
                                : 'Rooms you host or join will appear here so you can rejoin in one click.'}
                            </p>
                          </div>
                          {qLower && (
                            <button
                              type="button"
                              onClick={() => setSearchQuery('')}
                              className="px-4 py-2 text-emerald-700 hover:bg-emerald-50 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Clear search
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="bg-white border border-neutral-200/70 rounded-2xl divide-y divide-neutral-100 overflow-hidden">
                          {visibleHistory.map((meeting) => {
                            const recencyMs = getMeetingRecencyMs(meeting);
                            const isHostUser = Boolean(user?.uid && meeting.hostId === user.uid);
                            const participantTotal = new Set([
                              ...(Array.isArray(meeting.acceptedUids) ? meeting.acceptedUids : []),
                              ...(Array.isArray(meeting.participants) ? meeting.participants : []),
                            ]).size;
                            const isCopied = copiedHistoryRoomId === meeting.roomId;

                            return (
                              <div
                                key={meeting.id}
                                className="p-3.5 sm:px-4 flex items-center justify-between gap-3 hover:bg-stone-50/80 transition-colors duration-150 ease-out"
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  {meeting.coverImage ? (
                                    <img
                                      src={meeting.coverImage}
                                      alt={meeting.title}
                                      className="w-10 h-10 rounded-xl object-cover shrink-0"
                                    />
                                  ) : (
                                    <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                                      <Video size={17} />
                                    </div>
                                  )}

                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <p className="text-sm font-medium text-slate-900 truncate">
                                      {meeting.title}
                                    </p>
                                    <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                                      <span>{formatHistoryTimestamp(recencyMs)}</span>
                                      <span className="text-slate-300 hidden sm:inline">·</span>
                                      <span className="hidden sm:inline font-mono text-slate-600">{meeting.roomId}</span>
                                      <span className="text-slate-300 hidden md:inline">·</span>
                                      <span className="hidden md:inline">
                                        {isHostUser ? 'Hosted by you' : `Host: ${meeting.hostName || 'Host'}`}
                                      </span>
                                      {participantTotal > 1 && (
                                        <>
                                          <span className="text-slate-300 hidden md:inline">·</span>
                                          <span className="hidden md:inline">
                                            {participantTotal} participants
                                          </span>
                                        </>
                                      )}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const link = `${window.location.origin}/meeting/${meeting.roomId}`;
                                      navigator.clipboard?.writeText(link).catch(() => {});
                                      setCopiedHistoryRoomId(meeting.roomId);
                                      setTimeout(() => {
                                        setCopiedHistoryRoomId((prev) => (prev === meeting.roomId ? null : prev));
                                      }, 2000);
                                    }}
                                    className="w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
                                    title="Copy room link"
                                    aria-label="Copy room link"
                                  >
                                    {isCopied ? <Check size={15} className="text-emerald-700" /> : <Copy size={15} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => joinMeeting(meeting.roomId)}
                                    className="h-9 px-3.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5"
                                  >
                                    <span>Rejoin</span>
                                    <ArrowRight size={13} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })()}
              </>
              );
            })()}

            {activeSidebarTab === 'calendar' && (
              <Suspense fallback={null}>
                <DashboardCalendar
                  meetings={meetings}
                  selectedDate={selectedDate}
                  onSelectDate={setSelectedDate}
                  calendarView={calendarView}
                  onChangeView={setCalendarView}
                  showAllEvents={showAllEvents}
                  onToggleShowAllEvents={setShowAllEvents}
                  onOpenFullScheduler={(prefill) => {
                    setNewMeeting((prev) => ({
                      ...prev,
                      ...(prefill?.date ? { date: prefill.date } : {}),
                      ...(prefill?.time ? { time: prefill.time } : {}),
                      ...(prefill?.durationMins ? { durationMins: prefill.durationMins } : {}),
                      ...(prefill?.title !== undefined ? { title: prefill.title } : {}),
                    }));
                    setIsScheduling(true);
                  }}
                  onQuickCreateMeeting={quickCreateMeetingFromCalendar}
                  onJoinMeeting={(roomId) => joinMeeting(roomId)}
                  onEditMeeting={handleEditMeeting}
                  onDeleteMeeting={handleDeleteMeeting}
                  onInviteMeeting={(meeting) => {
                    setInviteModalMeeting(meeting);
                    setInviteEmailInput('');
                    setInviteLinkCopied(false);
                  }}
                />
              </Suspense>
            )}
            {activeSidebarTab === 'meetings' && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <h2 className="text-2xl font-bold text-gray-900">Meetings</h2>
                  <div className="flex p-1 bg-stone-100 rounded-xl self-start sm:self-auto overflow-x-auto no-scrollbar">
                    <button 
                      onClick={() => { setMeetingSubTab('upcoming'); setMeetingsPage(1); }}
                      className={cn(
                        "px-3 sm:px-4 py-2 rounded-lg font-medium text-xs sm:text-sm transition-all shrink-0",
                        meetingSubTab === 'upcoming' ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                      )}
                    >
                      Upcoming
                    </button>
                    <button 
                      onClick={() => { setMeetingSubTab('previous'); setMeetingsPage(1); }}
                      className={cn(
                        "px-3 sm:px-4 py-2 rounded-lg font-medium text-xs sm:text-sm transition-all shrink-0",
                        meetingSubTab === 'previous' ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                      )}
                    >
                      Previous
                    </button>
                    <button 
                      onClick={() => { setMeetingSubTab('recordings'); setMeetingsPage(1); }}
                      className={cn(
                        "px-3 sm:px-4 py-2 rounded-lg font-medium text-xs sm:text-sm transition-all shrink-0",
                        meetingSubTab === 'recordings' ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                      )}
                    >
                      Recordings
                    </button>
                  </div>
                </div>
                
                {meetingSubTab === 'upcoming' && (
                  <div className="space-y-4 pb-20">
                    {(() => {
                      const isSearching = searchQuery.trim().length > 0;
                      const list = meetings
                        .filter(m => m.startTime.getTime() >= Date.now())
                        .filter(m => !isSearching || m.title.toLowerCase().includes(searchQuery.toLowerCase()) || m.description?.toLowerCase().includes(searchQuery.toLowerCase()));
                      
                      const paginatedList = isSearching ? list : list.slice((meetingsPage - 1) * meetingsPerPage, meetingsPage * meetingsPerPage);
                      const totalPages = isSearching ? 1 : Math.ceil(list.length / meetingsPerPage);

                      if (list.length === 0) return (
                        <div className="p-12 text-center text-gray-500 bg-white rounded-3xl shadow-sm">
                          {isSearching ? `No results for "${searchQuery}"` : "No upcoming meetings."}
                          {isSearching && <button onClick={() => setSearchQuery('')} className="block mx-auto mt-2 text-gray-700 font-semibold text-xs uppercase tracking-wider hover:underline">Clear Search</button>}
                        </div>
                      );

                      return (
                        <>
                          <div className="space-y-4">
                            {paginatedList.map(meeting => (
                              <MeetingCard 
                                key={meeting.id} 
                                meeting={meeting} 
                                onJoin={() => joinMeeting(meeting.roomId)}
                                onInvite={() => {
                                  setInviteModalMeeting(meeting);
                                  setInviteEmailInput('');
                                  setInviteLinkCopied(false);
                                }}
                                onEdit={() => handleEditMeeting(meeting)}
                                onDelete={() => handleDeleteMeeting(meeting.id)}
                              />
                            ))}
                          </div>
                          
                          {!isSearching && totalPages > 1 && (
                            <div className="flex items-center justify-between p-4 bg-white rounded-2xl shadow-sm mt-6">
                              <button 
                                disabled={meetingsPage === 1}
                                onClick={() => setMeetingsPage(p => p - 1)}
                                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-500 disabled:opacity-30 hover:bg-gray-50 rounded-xl transition-all"
                              >
                                <ChevronLeft size={18} />
                                Previous
                              </button>
                              <span className="text-xs font-medium text-gray-400">Page {meetingsPage} of {totalPages}</span>
                              <button 
                                disabled={meetingsPage === totalPages}
                                onClick={() => setMeetingsPage(p => p + 1)}
                                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-30 hover:bg-gray-50 rounded-xl transition-all"
                              >
                                Next Page
                                <ChevronRight size={18} />
                              </button>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}

                {meetingSubTab === 'previous' && (
                  <div className="space-y-4 pb-20">
                    {(() => {
                      const isSearching = searchQuery.trim().length > 0;
                      const nowMs = Date.now();
                      const list = meetings
                        .filter(m => isHistoricalMeeting(m, nowMs))
                        .filter(m => !isSearching || m.title.toLowerCase().includes(searchQuery.toLowerCase()) || m.roomId.toLowerCase().includes(searchQuery.toLowerCase()) || m.description?.toLowerCase().includes(searchQuery.toLowerCase()))
                        .sort((a, b) => getMeetingRecencyMs(b) - getMeetingRecencyMs(a));
                      
                      const paginatedList = isSearching ? list : list.slice((meetingsPage - 1) * meetingsPerPage, meetingsPage * meetingsPerPage);
                      const totalPages = isSearching ? 1 : Math.ceil(list.length / meetingsPerPage);

                      if (list.length === 0) return (
                        <div className="p-12 text-center text-gray-500 bg-white rounded-3xl shadow-sm">
                           {isSearching ? `No results for "${searchQuery}"` : "No previous meetings found in your history."}
                           {isSearching && <button onClick={() => setSearchQuery('')} className="block mx-auto mt-2 text-gray-700 font-semibold text-xs uppercase tracking-wider hover:underline">Clear Search</button>}
                        </div>
                      );

                      return (
                        <>
                          <div className="space-y-4">
                            {paginatedList.map(meeting => (
                              <MeetingCard 
                                key={meeting.id} 
                                meeting={meeting} 
                                onJoin={() => joinMeeting(meeting.roomId)}
                                onInvite={() => {
                                  setInviteModalMeeting(meeting);
                                  setInviteEmailInput('');
                                  setInviteLinkCopied(false);
                                }}
                                onEdit={() => handleEditMeeting(meeting)}
                                onDelete={() => handleDeleteMeeting(meeting.id)}
                              />
                            ))}
                          </div>
                          
                          {!isSearching && totalPages > 1 && (
                            <div className="flex items-center justify-between p-4 bg-white rounded-2xl shadow-sm mt-6">
                              <button 
                                disabled={meetingsPage === 1}
                                onClick={() => setMeetingsPage(p => p - 1)}
                                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-500 disabled:opacity-30 hover:bg-gray-50 rounded-xl transition-all"
                              >
                                <ChevronLeft size={18} />
                                Previous
                              </button>
                              <span className="text-xs font-medium text-gray-400">Page {meetingsPage} of {totalPages}</span>
                              <button 
                                disabled={meetingsPage === totalPages}
                                onClick={() => setMeetingsPage(p => p + 1)}
                                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-30 hover:bg-gray-50 rounded-xl transition-all"
                              >
                                Next Page
                                <ChevronRight size={18} />
                              </button>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}

                {meetingSubTab === 'recordings' && (
                  <div className="space-y-4">
                    {recordings.length === 0 ? (
                      <div className="p-12 bg-white rounded-3xl shadow-sm text-center text-gray-500">
                        Cloud recordings will appear here once available.
                      </div>
                    ) : (
                       <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {recordings.map(rec => (
                          <div key={rec.id} className="bg-white p-6 rounded-3xl shadow-sm space-y-4 hover:shadow-md transition-all cursor-pointer group">
                             <div className="aspect-video bg-stone-50 rounded-2xl flex items-center justify-center text-slate-400 group-hover:bg-stone-100 group-hover:text-slate-600 transition-all overflow-hidden relative">
                                <Video size={32} />
                             </div>
                             <h4 className="font-bold text-gray-900 line-clamp-1">{rec.title || 'Meeting Recording'}</h4>
                             <p className="text-xs text-gray-500">
                                {rec.createdAt?.toDate ? format(rec.createdAt.toDate(), 'MMMM d, yyyy • h:mm a') : 'Recently'}
                             </p>
                          </div>
                        ))}
                       </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeSidebarTab === 'contacts' && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-light text-slate-900 tracking-tight">Contacts</h2>
                    <p className="text-xs text-slate-500 mt-1">Manage and sync your conference directory</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative group min-w-[200px]">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-slate-700 transition-colors" size={15} />
                      <input 
                        type="text" 
                        placeholder="Search contacts..." 
                        value={contactSearchQuery}
                        onChange={(e) => setContactSearchQuery(e.target.value)}
                        className="pl-9 pr-3.5 py-2 bg-white rounded-xl text-xs text-slate-900 placeholder-slate-400 outline-none focus:ring-1 focus:ring-emerald-700/50 w-full transition-all shadow-xs"
                      />
                    </div>
                    <button 
                      onClick={() => setIsImportContactsModalOpen(true)}
                      className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-stone-50 text-slate-800 rounded-xl text-xs font-medium transition-colors cursor-pointer shadow-xs whitespace-nowrap"
                    >
                      <FolderUp size={14} className="text-slate-600" />
                      <span>Import Contacts</span>
                    </button>
                    <button 
                      onClick={() => setIsAddContactModalOpen(true)}
                      className="flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer shadow-xs whitespace-nowrap"
                    >
                      <Plus size={14} />
                      <span>Add Contact</span>
                    </button>
                  </div>
                </div>

                {contacts.length === 0 ? (
                  <div className="p-12 bg-white rounded-2xl shadow-xs text-center space-y-3">
                    <div className="w-12 h-12 bg-stone-100 rounded-2xl flex items-center justify-center mx-auto text-slate-500">
                      <Users size={20} />
                    </div>
                    <p className="text-sm font-medium text-slate-900">No contacts in directory</p>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                      Add contacts manually or import a contact list to quickly invite attendees to your meetings.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    {contacts
                      .filter(c => 
                        (c.displayName || '').toLowerCase().includes(contactSearchQuery.toLowerCase()) || 
                        (c.email || '').toLowerCase().includes(contactSearchQuery.toLowerCase())
                      )
                      .map(contact => {
                        const emailKey = (contact.email || '').trim().toLowerCase();
                        const presence = contactStatuses[emailKey];
                        const presenceMeta = getPresenceMeta(presence?.status, presence?.isOnline, presence?.lastSeen, presence?.inMeetingHeartbeat);
                        return (
                      <div key={contact.id} className="bg-white p-4 rounded-2xl hover:shadow-md transition-all flex items-center gap-3.5 shadow-xs">
                        <div className="w-10 h-10 rounded-xl relative bg-stone-100 shrink-0 flex items-center justify-center font-medium text-slate-700 text-xs">
                          <div className="w-full h-full rounded-xl overflow-hidden flex items-center justify-center">
                            {contact.photoURL ? (
                              <img 
                                src={contact.photoURL} 
                                className="w-full h-full object-cover" 
                                alt={contact.displayName} 
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <span>{(contact.displayName || contact.email || 'U').charAt(0).toUpperCase()}</span>
                            )}
                          </div>
                          <span
                            title={presenceMeta.label}
                            className={cn(
                              "absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full",
                              presenceMeta.dotClass
                            )}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-slate-900 text-xs truncate">{contact.displayName || contact.email}</p>
                          <p className="text-[11px] text-slate-500 truncate mt-0.5">{contact.email}</p>
                          <p className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                            <span className={cn("w-1.5 h-1.5 rounded-full shrink-0", presenceMeta.dotClass)} />
                            <span>{presenceMeta.label}</span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button 
                            className="px-2 py-1 bg-stone-100 hover:bg-stone-200 text-slate-700 text-[11px] font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap" 
                            title="Copy auto-calendar meeting invite link for this contact"
                            onClick={async (e) => {
                              e.stopPropagation();
                              const pmiRoom = `pmi-${user?.uid || 'guest'}`;
                              const inviteLink = `${window.location.origin}/invite/${pmiRoom}`;
                              navigator.clipboard.writeText(inviteLink);
                              if (contact.email) {
                                await sendMeetingInviteToEmails(
                                  { id: pmiRoom, roomId: pmiRoom, title: `${user?.displayName || 'Personal'} Meeting`, hostName: user?.displayName || 'Host' },
                                  [contact.email]
                                );
                              }
                              setDashboardToast({ message: `Calendar invite copied & sent for ${contact.displayName || contact.email}`, type: 'success' });
                              setTimeout(() => setDashboardToast(null), 3000);
                            }}
                          >
                            Invite
                          </button>
                          <button 
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer" 
                            title="Remove contact"
                            onClick={(e) => {
                              e.stopPropagation();
                              setContactToDelete(contact);
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                        );
                      })}
                  </div>
                )}
              </div>
            )}

            {activeSidebarTab === 'notes' && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-light text-slate-900 tracking-tight">Notes & Transcripts</h2>
                    <p className="text-xs text-slate-500 mt-1">Review meeting transcripts, notes, AI summaries, and saved whiteboards</p>
                  </div>
                  {/* Filter Subtabs */}
                  <div className="inline-flex flex-wrap p-1 bg-stone-100 rounded-xl shrink-0">
                    <button
                      onClick={() => setNotesFilter('all')}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap",
                        notesFilter === 'all' ? "bg-white text-slate-900 shadow-xs font-medium" : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      All ({notes.length + savedWhiteboards.length})
                    </button>
                    <button
                      onClick={() => setNotesFilter('transcripts')}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap",
                        notesFilter === 'transcripts' ? "bg-white text-slate-900 shadow-xs font-medium" : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      Transcripts ({notes.filter(n => n.title?.includes('Transcript') || n.type === 'transcript').length})
                    </button>
                    <button
                      onClick={() => setNotesFilter('notes')}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap",
                        notesFilter === 'notes' ? "bg-white text-slate-900 shadow-xs font-medium" : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      Notes ({notes.filter(n => !n.title?.includes('Transcript') && n.type !== 'transcript').length})
                    </button>
                    <button
                      onClick={() => setNotesFilter('whiteboards')}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap",
                        notesFilter === 'whiteboards' ? "bg-white text-slate-900 shadow-xs font-medium" : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      Whiteboards ({savedWhiteboards.length})
                    </button>
                  </div>
                </div>

                {notes.length === 0 && savedWhiteboards.length === 0 ? (
                  <div className="p-12 bg-white rounded-2xl shadow-xs text-center space-y-3">
                    <div className="w-12 h-12 bg-stone-100 rounded-2xl flex items-center justify-center mx-auto text-slate-500">
                      <FileText size={20} />
                    </div>
                    <p className="text-sm font-medium text-slate-900">No notes, transcripts, or whiteboards yet</p>
                    <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                      Draw on a meeting whiteboard or enable automatic transcripts in calls to save them automatically to your account.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {notesFilter !== 'whiteboards' && notes.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {notes
                          .filter(note => {
                            const isTranscript = note.title?.includes('Transcript') || note.type === 'transcript';
                            if (notesFilter === 'transcripts') return isTranscript;
                            if (notesFilter === 'notes') return !isTranscript;
                            return true;
                          })
                          .map(note => {
                            const isTranscript = note.title?.includes('Transcript') || note.type === 'transcript';
                            return (
                              <div 
                                key={note.id} 
                                onClick={() => setEditingNote(note)}
                                className="bg-white p-5 rounded-2xl hover:shadow-md transition-all cursor-pointer flex flex-col justify-between space-y-3.5 shadow-xs group"
                              >
                                <div className="space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="w-8 h-8 rounded-xl flex items-center justify-center text-xs font-medium bg-stone-100 text-slate-700">
                                      {isTranscript ? <MessageSquare size={14} /> : <FileText size={14} />}
                                    </div>
                                    {isTranscript && (
                                      <span className="text-[11px] font-medium text-slate-500">
                                        Transcript
                                      </span>
                                    )}
                                  </div>
                                  <h4 className="font-semibold text-slate-900 text-sm line-clamp-1 group-hover:text-emerald-800 transition-colors">
                                    {note.title || 'Untitled'}
                                  </h4>
                                  <p className="text-xs text-slate-500 line-clamp-3 leading-relaxed whitespace-pre-line">
                                    {note.body || 'No content recorded'}
                                  </p>
                                </div>
                                <div className="pt-3 flex items-center justify-between text-[11px] text-slate-400">
                                  <span>
                                    {note.updatedAt?.toDate ? format(note.updatedAt.toDate(), 'MMM d, yyyy') : 'Recently'}
                                  </span>
                                  <span className="text-slate-500 font-medium group-hover:underline">View Details →</span>
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    )}

                    {(notesFilter === 'all' || notesFilter === 'whiteboards') && savedWhiteboards.length > 0 && (
                      <div className="space-y-3">
                        {notesFilter === 'all' && notes.length > 0 && (
                          <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Saved Whiteboards</h3>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                          {savedWhiteboards.map((wb) => (
                            <div
                              key={wb.id}
                              onClick={() => setViewingWhiteboard(wb)}
                              className="bg-white p-4 rounded-2xl hover:shadow-md transition-all cursor-pointer flex flex-col justify-between space-y-3 shadow-xs group border border-neutral-100"
                            >
                              <div className="aspect-video w-full rounded-xl overflow-hidden bg-stone-50 border border-neutral-100">
                                {wb.thumbnailDataUrl ? (
                                  <img
                                    src={wb.thumbnailDataUrl}
                                    alt={wb.meetingTitle}
                                    className="w-full h-full object-contain bg-white"
                                  />
                                ) : (
                                  <WhiteboardPreviewCanvas
                                    shapes={wb.shapes}
                                    width={480}
                                    height={270}
                                    className="w-full h-full object-contain bg-white"
                                  />
                                )}
                              </div>
                              <div className="space-y-1">
                                <h4 className="font-semibold text-slate-900 text-sm line-clamp-1 group-hover:text-emerald-800 transition-colors">
                                  {wb.meetingTitle || `Room ${wb.roomId}`}
                                </h4>
                                <div className="flex items-center justify-between text-[11px] text-slate-400">
                                  <span>
                                    {wb.updatedAtMs ? format(new Date(wb.updatedAtMs), 'MMM d, yyyy') : 'Recently'} · {wb.shapes.length} strokes
                                  </span>
                                  <span className="text-slate-500 font-medium group-hover:underline">Open →</span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {notesFilter === 'whiteboards' && savedWhiteboards.length === 0 && (
                      <div className="p-10 bg-white rounded-2xl shadow-xs text-center space-y-2">
                        <p className="text-sm font-medium text-slate-900">No saved whiteboards yet</p>
                        <p className="text-xs text-slate-500">Whiteboards you host or sketch on will appear here automatically.</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeSidebarTab === 'settings' && (
              <div className="max-w-2xl space-y-6 pb-20">
                <div className="flex items-center justify-between gap-4 pb-2">
                  <div>
                    <h2 className="text-2xl font-light text-slate-900 tracking-tight">Settings</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Preferences sync automatically across devices</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      saveSettings(settings);
                      setDashboardToast({ message: 'Settings saved', type: 'success' });
                      setTimeout(() => setDashboardToast(null), 2500);
                    }}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-medium text-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Save Changes
                  </button>
                </div>

                <div className="space-y-5">
                  <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs space-y-4">
                    <h3 className="text-sm font-semibold text-slate-900">Profile</h3>
                    <div className="flex items-center gap-4">
                      <img src={user?.photoURL || ''} className="w-14 h-14 rounded-2xl object-cover" alt="Profile" referrerPolicy="no-referrer" />
                      <div className="space-y-0.5 min-w-0">
                        <p className="font-medium text-slate-900 text-sm truncate">{user?.displayName}</p>
                        <p className="text-xs text-slate-500 truncate">{user?.email}</p>
                        <p className="text-[11px] text-slate-400">Managed by Google Account</p>
                      </div>
                    </div>
                  </div>

                  {/* Meeting Portfolio Card (Flush Edge-to-Edge Banner) */}
                  <form onSubmit={handleSavePortfolio} className="bg-white rounded-2xl shadow-xs overflow-hidden">
                    <div className="relative w-full aspect-[16/5] min-h-[124px] bg-stone-100">
                      {portfolioForm.bannerImage ? (
                        <img
                          src={portfolioForm.bannerImage}
                          alt="Portfolio banner"
                          className="w-full h-full object-cover block"
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-stone-100 via-stone-50 to-emerald-50/40" />
                      )}
                      <input
                        ref={portfolioBannerInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const compressed = await compressImageFile(file, 1080, 0.8);
                            const nextForm = { ...portfolioFormRef.current, bannerImage: compressed };
                            setPortfolioForm(nextForm);
                            portfolioFormRef.current = nextForm;
                            void persistPortfolio(nextForm, false);
                          } catch {}
                          e.target.value = '';
                        }}
                      />
                      <div className="absolute top-3 right-3 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => portfolioBannerInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-xl bg-white/90 hover:bg-white text-slate-800 shadow-xs backdrop-blur-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {portfolioForm.bannerImage ? 'Change banner' : 'Upload banner'}
                        </button>
                        {portfolioForm.bannerImage && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextForm = { ...portfolioFormRef.current, bannerImage: '' };
                              setPortfolioForm(nextForm);
                              portfolioFormRef.current = nextForm;
                              void persistPortfolio(nextForm, false);
                            }}
                            className="p-1.5 rounded-xl bg-white/90 hover:bg-white text-rose-600 shadow-xs backdrop-blur-md transition-colors cursor-pointer"
                            title="Remove banner"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="p-5 sm:p-6 space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">Meeting Portfolio</h3>
                          <p className="text-xs text-slate-500 mt-0.5">Shown when someone clicks your profile inside a meeting · Auto-saves automatically</p>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          {portfolioSaveStatus === 'saving' && (
                            <span className="text-xs font-medium text-slate-500 whitespace-nowrap">Saving…</span>
                          )}
                          {portfolioSaveStatus === 'saved' && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
                              <Check size={13} />
                              <span>Saved</span>
                            </span>
                          )}
                          {portfolioSaveStatus === 'error' && (
                            <span className="text-xs font-medium text-rose-600 whitespace-nowrap">Retry save</span>
                          )}
                          <button
                            type="submit"
                            disabled={isSavingPortfolio}
                            className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {isSavingPortfolio ? 'Saving...' : 'Save Portfolio'}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-slate-700">What you do</label>
                        <input
                          type="text"
                          maxLength={80}
                          value={portfolioForm.headline || ''}
                          onChange={(e) => {
                            const nextForm = { ...portfolioFormRef.current, headline: e.target.value };
                            setPortfolioForm(nextForm);
                            schedulePortfolioAutoSave(nextForm);
                          }}
                          placeholder="e.g. Product Designer · Independent Studio"
                          className="w-full py-2.5 px-3.5 bg-stone-50 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-slate-700">About</label>
                        <textarea
                          rows={3}
                          maxLength={500}
                          value={portfolioForm.bio || ''}
                          onChange={(e) => {
                            const nextForm = { ...portfolioFormRef.current, bio: e.target.value };
                            setPortfolioForm(nextForm);
                            schedulePortfolioAutoSave(nextForm);
                          }}
                          placeholder="Short description of your work, background, or current focus"
                          className="w-full py-2.5 px-3.5 bg-stone-50 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50 resize-none leading-relaxed"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-slate-700">Focus areas</label>
                        <FocusTagsInput
                          tags={portfolioForm.whatIDo || []}
                          onChange={(nextTags) => {
                            const nextForm = { ...portfolioFormRef.current, whatIDo: nextTags };
                            setPortfolioForm(nextForm);
                            portfolioFormRef.current = nextForm;
                            void persistPortfolio(nextForm, false);
                          }}
                          placeholder="Type an area and press comma..."
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">Website</label>
                          <input
                            type="text"
                            value={portfolioForm.socials?.website || ''}
                            onChange={(e) => {
                              const nextForm = { ...portfolioFormRef.current, socials: { ...portfolioFormRef.current.socials, website: e.target.value } };
                              setPortfolioForm(nextForm);
                              schedulePortfolioAutoSave(nextForm);
                            }}
                            placeholder="yourdomain.com"
                            className="w-full py-2 px-3 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">X / Twitter</label>
                          <input
                            type="text"
                            value={portfolioForm.socials?.x || ''}
                            onChange={(e) => {
                              const nextForm = { ...portfolioFormRef.current, socials: { ...portfolioFormRef.current.socials, x: e.target.value } };
                              setPortfolioForm(nextForm);
                              schedulePortfolioAutoSave(nextForm);
                            }}
                            placeholder="@handle"
                            className="w-full py-2 px-3 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">GitHub</label>
                          <input
                            type="text"
                            value={portfolioForm.socials?.github || ''}
                            onChange={(e) => {
                              const nextForm = { ...portfolioFormRef.current, socials: { ...portfolioFormRef.current.socials, github: e.target.value } };
                              setPortfolioForm(nextForm);
                              schedulePortfolioAutoSave(nextForm);
                            }}
                            placeholder="username"
                            className="w-full py-2 px-3 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">LinkedIn</label>
                          <input
                            type="text"
                            value={portfolioForm.socials?.linkedin || ''}
                            onChange={(e) => {
                              const nextForm = { ...portfolioFormRef.current, socials: { ...portfolioFormRef.current.socials, linkedin: e.target.value } };
                              setPortfolioForm(nextForm);
                              schedulePortfolioAutoSave(nextForm);
                            }}
                            placeholder="linkedin.com/in/username"
                            className="w-full py-2 px-3 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">Instagram</label>
                          <input
                            type="text"
                            value={portfolioForm.socials?.instagram || ''}
                            onChange={(e) => {
                              const nextForm = { ...portfolioFormRef.current, socials: { ...portfolioFormRef.current.socials, instagram: e.target.value } };
                              setPortfolioForm(nextForm);
                              schedulePortfolioAutoSave(nextForm);
                            }}
                            placeholder="@username"
                            className="w-full py-2 px-3 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">YouTube</label>
                          <input
                            type="text"
                            value={portfolioForm.socials?.youtube || ''}
                            onChange={(e) => {
                              const nextForm = { ...portfolioFormRef.current, socials: { ...portfolioFormRef.current.socials, youtube: e.target.value } };
                              setPortfolioForm(nextForm);
                              schedulePortfolioAutoSave(nextForm);
                            }}
                            placeholder="@channel"
                            className="w-full py-2 px-3 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                          />
                        </div>
                      </div>
                    </div>
                  </form>

                  <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 pb-1">Meeting Room Appearance</h3>

                    <div className="flex flex-wrap items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Default room theme</span>
                        <p className="text-xs text-slate-500">Choose dark or bright stage theme across your devices</p>
                      </div>
                      <div className="inline-flex items-center gap-1 p-1 bg-stone-100 rounded-xl shrink-0">
                        <button
                          type="button"
                          onClick={() => handleUpdateMeetingThemePref('dark')}
                          className={cn(
                            "px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                            meetingThemePref === 'dark'
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          <Moon size={13} />
                          <span>Dark</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateMeetingThemePref('light')}
                          className={cn(
                            "px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                            meetingThemePref === 'light'
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          <Sun size={13} />
                          <span>Bright</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Bright mode ambient wave color</span>
                        <p className="text-xs text-slate-500">
                          {MEETING_WAVE_PALETTES.find((p) => p.id === meetingWaveColorPref)?.label || 'Gemini Blue'} · Gently moves when someone speaks
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {MEETING_WAVE_PALETTES.map((p) => {
                          const isSelected = meetingWaveColorPref === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => handleUpdateMeetingWaveColorPref(p.id)}
                              title={p.label}
                              aria-label={p.label}
                              className={cn(
                                "w-6 h-6 rounded-full transition-transform cursor-pointer flex items-center justify-center shrink-0",
                                isSelected ? "scale-110 ring-2 ring-slate-900 ring-offset-2 ring-offset-[#FBFBFA]" : "opacity-80 hover:opacity-100"
                              )}
                              style={{ backgroundColor: p.swatch }}
                            >
                              {isSelected && <Check size={12} className="text-white drop-shadow-xs" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 pb-1">Meeting &amp; Transcripts</h3>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Waiting room (Require host approval)</span>
                        <p className="text-xs text-slate-500">Ask host to admit people before joining, or turn off so everyone joins freely</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.requireWaitingRoom === true}
                        onClick={() => saveSettings({ ...settings, requireWaitingRoom: !(settings.requireWaitingRoom === true) })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.requireWaitingRoom === true ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.requireWaitingRoom === true ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Save hosted whiteboards to</span>
                        <p className="text-xs text-slate-500">Default rule when you host meetings: save whiteboard sketches only for you or for all signed-in participants</p>
                      </div>
                      <div className="inline-flex items-center gap-1 p-1 bg-stone-100 rounded-xl shrink-0">
                        <button
                          type="button"
                          onClick={() => saveSettings({ ...settings, whiteboardSavePolicy: 'host_only' })}
                          className={cn(
                            "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                            settings.whiteboardSavePolicy !== 'all_participants'
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          Host only
                        </button>
                        <button
                          type="button"
                          onClick={() => saveSettings({ ...settings, whiteboardSavePolicy: 'all_participants' })}
                          className={cn(
                            "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                            settings.whiteboardSavePolicy === 'all_participants'
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          All participants
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Automatically download transcript</span>
                        <p className="text-xs text-slate-500">Save a styled transcript file to your device when leaving or ending a call</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.autoDownloadTranscript !== false}
                        onClick={() => saveSettings({ ...settings, autoDownloadTranscript: !(settings.autoDownloadTranscript !== false) })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.autoDownloadTranscript !== false ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.autoDownloadTranscript !== false ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Ultra Clean Audio</span>
                        <p className="text-xs text-slate-500">Deeply removes mixer buzz, crackles, and room noise while adding a ~2s network cushion so slow connections never break audio</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={ultraCleanAudioPref}
                        onClick={() => handleUpdateUltraCleanAudioPref(!ultraCleanAudioPref)}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          ultraCleanAudioPref ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", ultraCleanAudioPref ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Always mute microphone</span>
                        <p className="text-xs text-slate-500">Mute yourself automatically when joining a call</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.muteOnJoin}
                        onClick={() => saveSettings({ ...settings, muteOnJoin: !settings.muteOnJoin })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.muteOnJoin ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.muteOnJoin ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Always turn off video</span>
                        <p className="text-xs text-slate-500">Join meetings with your camera disabled</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.videoOffOnJoin}
                        onClick={() => saveSettings({ ...settings, videoOffOnJoin: !settings.videoOffOnJoin })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.videoOffOnJoin ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.videoOffOnJoin ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Mirror my video</span>
                        <p className="text-xs text-slate-500">See a mirrored view of your own camera</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.mirrorVideo}
                        onClick={() => saveSettings({ ...settings, mirrorVideo: !settings.mirrorVideo })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.mirrorVideo ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.mirrorVideo ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>
                  </div>

                  {/* Push Notifications Section */}
                  <div className="bg-white p-5 sm:p-6 rounded-2xl shadow-xs space-y-3">
                    <div className="flex items-center justify-between gap-4 pb-1">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Push Notifications</h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {notifPermission === 'granted'
                            ? 'Browser push alerts are enabled on this device'
                            : notifPermission === 'denied'
                              ? 'Blocked in browser permissions'
                              : notifPermission === 'unsupported'
                                ? 'Not supported in this browser'
                                : 'Enable real-time meeting and calendar alerts'}
                        </p>
                      </div>
                      {notifPermission !== 'granted' ? (
                        <button
                          type="button"
                          disabled={notifPermission === 'denied' || notifPermission === 'unsupported'}
                          onClick={async () => {
                            const res = await requestForumNotificationPermission();
                            setNotifPermission(res);
                            if (res === 'granted') {
                              const next = { ...pushPrefs, enabled: true };
                              setPushPrefs(next);
                              savePushPreferences(next);
                              setDashboardToast({ message: 'Push notifications enabled!', type: 'success' });
                              setTimeout(() => setDashboardToast(null), 2500);
                            }
                          }}
                          className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-xl transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                        >
                          Enable Push
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await triggerForumPushNotification({
                              title: 'Komu Push Notifications',
                              body: 'Notifications are active for meeting invites & reminders.',
                              url: '/dashboard'
                            });
                            setDashboardToast({ message: 'Test notification sent', type: 'success' });
                            setTimeout(() => setDashboardToast(null), 2500);
                          }}
                          className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200 text-slate-800 text-xs font-medium rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Send Test Alert
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Upcoming meeting reminders</span>
                        <p className="text-xs text-slate-500">Notify 10 minutes before scheduled calls start</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={pushPrefs.meetingReminders}
                        onClick={() => {
                          const next = { ...pushPrefs, meetingReminders: !pushPrefs.meetingReminders };
                          setPushPrefs(next);
                          savePushPreferences(next);
                        }}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          pushPrefs.meetingReminders ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", pushPrefs.meetingReminders ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-3.5 bg-[#FBFBFA] rounded-xl">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-slate-900 block">Calendar &amp; invite notifications</span>
                        <p className="text-xs text-slate-500">Alert when someone invites you to a meeting</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={pushPrefs.inviteAlerts}
                        onClick={() => {
                          const next = { ...pushPrefs, inviteAlerts: !pushPrefs.inviteAlerts };
                          setPushPrefs(next);
                          savePushPreferences(next);
                        }}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          pushPrefs.inviteAlerts ? "bg-slate-900" : "bg-neutral-300"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", pushPrefs.inviteAlerts ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeSidebarTab === 'canvas' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-light text-slate-900 tracking-tight">Canvas Workspace</h2>
                  <p className="text-xs text-slate-500 mt-1">Organize ideas, projects, and actionable conference takeaways</p>
                </div>
                <div className="min-h-[560px]">
                  <Suspense fallback={null}>
                    <MeetingCanvas userId={user?.uid || 'user'} userName={user?.displayName || 'Host'} />
                  </Suspense>
                </div>
              </div>
            )}

            {activeSidebarTab === 'clips' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-light text-slate-900 tracking-tight">Clips Basic</h2>
                  <p className="text-xs text-slate-500 mt-1">Record and export quick screen recordings or webcam video messages</p>
                </div>
                <Suspense fallback={null}>
                  <ClipsBasic userId={user?.uid || 'user'} userName={user?.displayName || 'Host'} />
                </Suspense>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Add Contact Modal */}
      <AnimatePresence>
        {isAddContactModalOpen && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-md rounded-2xl shadow-md p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-light text-slate-900 tracking-tight">Add Contact</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Add an individual to your conference directory</p>
                </div>
                <button 
                  onClick={() => setIsAddContactModalOpen(false)} 
                  className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleAddContact} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 block">Full Name</label>
                  <input 
                    type="text" 
                    required
                    placeholder="e.g. Sarah Connor"
                    className="w-full px-3.5 py-2.5 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50 transition-colors"
                    value={newContact.displayName}
                    onChange={e => setNewContact(prev => ({ ...prev, displayName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 block">Email Address</label>
                  <input 
                    type="email" 
                    required
                    placeholder="name@company.com"
                    className="w-full px-3.5 py-2.5 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50 transition-colors"
                    value={newContact.email}
                    onChange={e => setNewContact(prev => ({ ...prev, email: e.target.value }))}
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsAddContactModalOpen(false)}
                    className="px-4 py-2.5 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors shadow-xs whitespace-nowrap cursor-pointer"
                  >
                    Save Contact
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Import Contacts Modal */}
      <AnimatePresence>
        {isImportContactsModalOpen && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-lg rounded-2xl shadow-md p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-light text-slate-900 tracking-tight">Import Contacts</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Paste list of contacts or upload a CSV file</p>
                </div>
                <button 
                  onClick={() => setIsImportContactsModalOpen(false)} 
                  className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleImportContacts} className="space-y-4">
                <div className="flex items-center justify-between gap-3 p-3 bg-stone-50 rounded-xl">
                  <div className="text-xs text-slate-600">
                    <p className="font-medium text-slate-900">Supported format</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">One contact per line: <code className="bg-stone-200/70 px-1 rounded">Name, email@domain.com</code></p>
                  </div>
                  <label className="px-3 py-1.5 bg-white hover:bg-stone-100 text-slate-800 rounded-lg text-xs font-medium cursor-pointer shadow-xs whitespace-nowrap">
                    Upload CSV
                    <input 
                      type="file" 
                      accept=".csv,.txt" 
                      className="hidden" 
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const reader = new FileReader();
                          reader.onload = (event) => {
                            setImportContactsText(event.target?.result as string || '');
                          };
                          reader.readAsText(file);
                        }
                      }}
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 block">Contacts Data</label>
                  <textarea 
                    rows={6}
                    placeholder={"Alice Smith, alice@example.com\nBob Jones, bob@company.org\ncarol@domain.io"}
                    className="w-full px-3.5 py-2.5 bg-stone-50 rounded-xl text-xs font-mono text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50 transition-colors resize-none leading-relaxed"
                    value={importContactsText}
                    onChange={e => setImportContactsText(e.target.value)}
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsImportContactsModalOpen(false)}
                    className="px-4 py-2.5 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    disabled={!importContactsText.trim()}
                    className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors shadow-xs whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    Import Contacts
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Contact Confirmation Modal */}
      <AnimatePresence>
        {contactToDelete && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-sm rounded-2xl shadow-md p-6 space-y-4 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-light text-slate-900 tracking-tight">Remove Contact</h3>
                <button onClick={() => setContactToDelete(null)} className="p-1 text-slate-400 hover:text-slate-800 rounded-lg">
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Are you sure you want to delete <span className="font-semibold text-slate-900">{contactToDelete.displayName || contactToDelete.email}</span> from your contacts?
              </p>
              <div className="pt-2 flex items-center justify-end gap-2">
                <button 
                  onClick={() => setContactToDelete(null)}
                  className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
                <button 
                  onClick={() => handleDeleteContact(contactToDelete.id)}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-medium transition-colors shadow-xs whitespace-nowrap cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Meeting Confirmation Modal */}
      <AnimatePresence>
        {meetingToDelete && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="bg-white w-full max-w-sm rounded-2xl shadow-md p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-light text-slate-900 tracking-tight">Delete Meeting</h3>
                <button onClick={() => setMeetingToDelete(null)} className="p-1 text-slate-400 hover:text-slate-800 rounded-lg">
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Are you sure you want to delete <span className="font-semibold text-slate-900">{meetingToDelete.title || "this meeting"}</span>? This action cannot be undone.
              </p>
              <div className="pt-2 flex items-center justify-end gap-2">
                <button 
                  onClick={() => setMeetingToDelete(null)}
                  className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
                <button 
                  onClick={confirmDeleteMeeting}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-medium transition-colors shadow-xs whitespace-nowrap cursor-pointer"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Real-time Push & Notification Slide-Up Banner */}
      <AnimatePresence>
        {liveNotificationAlert && (
          <motion.div
            initial={{ opacity: 0, y: '100%' }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 340 }}
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[320] w-[calc(100vw-1.5rem)] max-w-md bg-white text-slate-900 border border-neutral-200/80 rounded-2xl shadow-xl px-4 py-3 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-xl bg-stone-100 text-slate-700 flex items-center justify-center shrink-0">
                <Bell size={14} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 truncate">{liveNotificationAlert.title}</p>
                {liveNotificationAlert.body && (
                  <p className="text-[11px] text-slate-500 truncate">{liveNotificationAlert.body}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {liveNotificationAlert.url && liveNotificationAlert.url !== '/dashboard' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = liveNotificationAlert.url!;
                    setLiveNotificationAlert(null);
                    navigate(target);
                  }}
                  className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Open
                </button>
              )}
              <button
                type="button"
                onClick={() => setLiveNotificationAlert(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dashboard Compact Slide-Up Toast */}
      <AnimatePresence>
        {dashboardToast && (
          <motion.div
            initial={{ opacity: 0, y: '100%' }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 360 }}
            className={cn(
              "fixed bottom-4 left-1/2 -translate-x-1/2 z-[330] max-w-[calc(100vw-2rem)] flex items-center gap-2.5 px-4 py-2.5 text-xs font-medium rounded-2xl shadow-xl whitespace-nowrap",
              dashboardToast.type === 'error'
                ? "bg-rose-950 text-rose-100"
                : "bg-slate-900 text-white"
            )}
          >
            <span className="truncate">{dashboardToast.message}</span>
            <button
              type="button"
              onClick={() => setDashboardToast(null)}
              className="p-0.5 text-white/60 hover:text-white rounded cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quick Send Feedback Slide-Up Sheet (for normal users) */}
      <AnimatePresence>
        {isFeedbackModalOpen && (
          <div
            className="fixed inset-0 z-[260] bg-slate-900/25 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
            onClick={() => setIsFeedbackModalOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: '100%' }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md bg-white rounded-t-[28px] sm:rounded-2xl shadow-2xl border border-neutral-200/80 p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4"
            >
              <div className="w-9 h-1 bg-slate-200 rounded-full mx-auto sm:hidden" />
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Send Feedback</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Share quick thoughts or report anything off.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFeedbackModalOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-xl cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleSubmitQuickFeedback} className="space-y-4">
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5].map((starVal) => (
                    <button
                      key={starVal}
                      type="button"
                      onClick={() => setFeedbackRating(starVal)}
                      className={cn(
                        "w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer",
                        starVal <= feedbackRating ? "bg-stone-200 text-slate-900" : "bg-stone-50 text-slate-300 hover:text-slate-500"
                      )}
                      aria-label={`${starVal} stars`}
                    >
                      <Star size={16} className={starVal <= feedbackRating ? "fill-slate-900 text-slate-900" : ""} />
                    </button>
                  ))}
                  <span className="ml-2 text-xs font-mono text-slate-500">{feedbackRating}/5</span>
                </div>
                <textarea
                  rows={3}
                  value={feedbackComment}
                  onChange={(e) => setFeedbackComment(e.target.value)}
                  placeholder="Tell us what works well or what we should improve..."
                  className="w-full py-2.5 px-3.5 bg-stone-50 focus:bg-white border border-neutral-200/70 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 resize-none"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsFeedbackModalOpen(false)}
                    className="px-3.5 py-2 rounded-xl text-xs font-medium text-slate-600 hover:bg-stone-100 cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingFeedback}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {isSubmittingFeedback ? 'Sending…' : 'Send Feedback'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Note & Meeting Transcript Viewer / Editor Modal */}
      <AnimatePresence>
        {editingNote && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-3xl h-[85vh] rounded-2xl shadow-md overflow-hidden flex flex-col"
            >
              {/* Header */}
              <div className="p-5 sm:p-6 flex items-center justify-between gap-4 shrink-0 bg-white">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span className={cn(
                      "text-xs font-medium",
                      editingNote.title?.includes('Transcript') || editingNote.type === 'transcript'
                        ? "text-emerald-700"
                        : "text-slate-600"
                    )}>
                      {editingNote.title?.includes('Transcript') || editingNote.type === 'transcript' ? 'Meeting Transcript' : 'Document Note'}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="text-[11px] text-slate-400">
                      {editingNote.updatedAt?.toDate ? format(editingNote.updatedAt.toDate(), 'MMMM d, yyyy • h:mm a') : 'Saved locally'}
                    </span>
                  </div>
                  <input 
                    type="text"
                    value={editingNote.title}
                    onChange={e => setEditingNote({ ...editingNote, title: e.target.value })}
                    placeholder="Note Title"
                    className="text-lg sm:text-xl font-light text-slate-900 border-none outline-none w-full bg-transparent tracking-tight"
                  />
                </div>

                {/* Header Action Buttons */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button 
                    onClick={() => {
                      navigator.clipboard.writeText(`${editingNote.title}\n\n${editingNote.body}`);
                      setNoteCopied(true);
                      setTimeout(() => setNoteCopied(false), 2000);
                    }}
                    className="flex items-center gap-1 px-3 py-1.5 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer"
                    title="Copy to clipboard"
                  >
                    {noteCopied ? <Check size={13} className="text-emerald-700" /> : <Copy size={13} />}
                    <span className="hidden sm:inline">{noteCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button 
                    onClick={() => {
                      downloadStyledTranscript({
                        title: editingNote.title || 'Meeting Transcript',
                        roomId: editingNote.roomId,
                        rawBody: editingNote.body || '',
                        fileNameBase: editingNote.title || 'Meeting_Transcript',
                      });
                    }}
                    className="p-2 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl transition-colors cursor-pointer"
                    title="Download styled transcript"
                  >
                    <Download size={14} />
                  </button>
                  <button 
                    onClick={() => handleDeleteNote(editingNote.id)}
                    className="p-2 bg-stone-100 hover:bg-rose-50 text-slate-500 hover:text-rose-600 rounded-xl transition-colors cursor-pointer"
                    title="Delete note"
                  >
                    <Trash2 size={14} />
                  </button>
                  <button 
                    onClick={() => setEditingNote(null)} 
                    className="p-2 hover:bg-stone-100 text-slate-400 hover:text-slate-800 rounded-xl transition-colors cursor-pointer ml-1"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 p-5 sm:p-6 overflow-y-auto space-y-4 bg-stone-50/40 custom-scroll">
                <textarea 
                  value={editingNote.body}
                  onChange={e => setEditingNote({ ...editingNote, body: e.target.value })}
                  placeholder="Record transcripts or take meeting notes..."
                  className="w-full h-full min-h-[350px] border-none outline-none resize-none text-slate-800 text-xs sm:text-sm leading-relaxed font-sans bg-transparent placeholder-slate-400"
                />
              </div>

              {/* Footer */}
              <div className="p-4 sm:p-5 bg-white flex items-center justify-between gap-3 shrink-0">
                <p className="text-[11px] text-slate-400">
                  {editingNote.body ? `${editingNote.body.split(/\s+/).filter(Boolean).length} words` : 'Empty note'}
                </p>
                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => setEditingNote(null)}
                    className="px-4 py-2 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Close
                  </button>
                  <button 
                    onClick={() => handleUpdateNote(editingNote)}
                    className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors shadow-xs whitespace-nowrap cursor-pointer"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Meeting Slide-Over Sidebar */}
      <Suspense fallback={null}>
        <ScheduleMeetingSidebar
          isOpen={Boolean(editingMeeting)}
          mode="edit"
          onClose={() => setEditingMeeting(null)}
          onSubmit={handleUpdateMeeting}
          newMeeting={editMeetingForm}
          setNewMeeting={setEditMeetingForm}
          compressCoverImageFile={compressCoverImageFile}
          getRoundedScheduleTime={getRoundedScheduleTime}
          getNextHourTime={getNextHourTime}
          formatTimePreview={formatTimePreview}
        />
      </Suspense>

      {/* Whiteboard Snapshot Modal */}
      <AnimatePresence>
        {viewingWhiteboard && (
          <div
            onClick={() => setViewingWhiteboard(null)}
            className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm z-[210] flex items-center justify-center p-4 sm:p-6"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white w-full max-w-3xl rounded-2xl shadow-xl p-5 sm:p-6 space-y-4 overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-lg font-medium text-slate-900 truncate">
                    {viewingWhiteboard.meetingTitle || `Room ${viewingWhiteboard.roomId}`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Room {viewingWhiteboard.roomId} · {viewingWhiteboard.shapes.length} strokes
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingWhiteboard(null)}
                  className="p-2 text-slate-400 hover:text-slate-800 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="aspect-video w-full rounded-xl overflow-hidden bg-white border border-neutral-200/80">
                <WhiteboardPreviewCanvas
                  shapes={viewingWhiteboard.shapes}
                  width={1200}
                  height={675}
                  className="w-full h-full object-contain bg-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    if (!user?.uid) return;
                    const id = viewingWhiteboard.id;
                    setViewingWhiteboard(null);
                    try {
                      await deleteDoc(doc(db, 'users', user.uid, 'whiteboards', id));
                      setDashboardToast({ message: 'Whiteboard removed from account', type: 'info' });
                    } catch {}
                  }}
                  className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Delete
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      downloadWhiteboardShapesAsPng(
                        viewingWhiteboard.shapes,
                        viewingWhiteboard.meetingTitle || `whiteboard-${viewingWhiteboard.roomId}`
                      );
                    }}
                    className="px-4 py-2 bg-stone-100 hover:bg-stone-200/70 text-slate-800 rounded-xl text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Download size={14} />
                    <span>Download PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const rId = viewingWhiteboard.roomId;
                      setViewingWhiteboard(null);
                      joinMeeting(rId);
                    }}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Open Room
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Join Meeting Modal */}
      <AnimatePresence>
        {isJoinMeetingModalOpen && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onAnimationComplete={() => joinCodeInputRef.current?.focus()}
              className="bg-white w-full max-w-md rounded-2xl shadow-md p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-light text-slate-900 tracking-tight">Join Meeting</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Enter meeting room code or conference URL</p>
                </div>
                <button type="button" onClick={() => setIsJoinMeetingModalOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer">
                  <X size={18} />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (joinCode.trim()) {
                    const extracted = joinCode.includes('/') ? joinCode.split('/').pop() || '' : joinCode;
                    joinMeeting(extracted);
                    setIsJoinMeetingModalOpen(false);
                  }
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 block">Meeting ID or URL</label>
                  <input 
                    ref={joinCodeInputRef}
                    autoFocus
                    type="text" 
                    placeholder="e.g. room-123 or https://..."
                    className="w-full px-3.5 py-2.5 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50 transition-colors"
                    value={joinCode}
                    onChange={e => setJoinCode(e.target.value)}
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsJoinMeetingModalOpen(false)}
                    className="px-4 py-2.5 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    disabled={!joinCode.trim()}
                    className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors shadow-xs whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    Join Call
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Share Screen Modal */}
      <AnimatePresence>
        {isSharing && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onAnimationComplete={() => shareCodeInputRef.current?.focus()}
              className="bg-white w-full max-w-md rounded-2xl shadow-md p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-light text-slate-900 tracking-tight">Share Screen</h3>
                  <p className="text-xs text-slate-500 mt-0.5">Start presenting your screen to a conference</p>
                </div>
                <button type="button" onClick={() => setIsSharing(false)} className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer">
                  <X size={18} />
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const target = shareCode.trim() || Math.random().toString(36).substring(2, 12);
                  if (!shareCode.trim()) {
                    issueRoomCreatorToken(target);
                  }
                  navigate(`/meeting/${target}?share=true`);
                  setIsSharing(false);
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 block">Target Meeting ID (Optional)</label>
                  <input 
                    ref={shareCodeInputRef}
                    autoFocus
                    type="text" 
                    placeholder="Leave blank to create a new session"
                    className="w-full px-3.5 py-2.5 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50 transition-colors"
                    value={shareCode}
                    onChange={e => setShareCode(e.target.value)}
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsSharing(false)}
                    className="px-4 py-2.5 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors shadow-xs whitespace-nowrap cursor-pointer"
                  >
                    Start Presenting
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Scheduling Slide-Over Sidebar */}
      <Suspense fallback={null}>
        <ScheduleMeetingSidebar
          isOpen={isScheduling}
          onClose={() => setIsScheduling(false)}
          onSubmit={handleSchedule}
          newMeeting={newMeeting}
          setNewMeeting={setNewMeeting}
          contacts={contacts}
          compressCoverImageFile={compressCoverImageFile}
          getRoundedScheduleTime={getRoundedScheduleTime}
          getNextHourTime={getNextHourTime}
          formatTimePreview={formatTimePreview}
        />
      </Suspense>

      {/* Send Calendar Invite Modal */}
      <AnimatePresence>
        {inviteModalMeeting && (() => {
          const liveInviteMeeting = meetings.find(m => m.id === inviteModalMeeting.id) || inviteModalMeeting;
          const confirmedIds = new Set<string>([
            ...(Array.isArray(liveInviteMeeting.acceptedUids) ? liveInviteMeeting.acceptedUids : []),
            ...(Array.isArray(liveInviteMeeting.participants) ? liveInviteMeeting.participants : []),
          ]);
          const confirmedNames = Array.isArray(liveInviteMeeting.acceptedNames) ? liveInviteMeeting.acceptedNames : [];

          return (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-md rounded-2xl shadow-md p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div className="min-w-0 pr-3">
                  <h3 className="text-xl font-light text-slate-900 tracking-tight truncate">Invite to Meeting</h3>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {liveInviteMeeting.title}
                    {confirmedIds.size > 0 && ` · ${confirmedIds.size} ${confirmedIds.size === 1 ? 'participant' : 'participants'} confirmed`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInviteModalMeeting(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              {confirmedNames.length > 0 && (
                <div className="text-[11px] text-slate-700 bg-stone-50 rounded-xl px-3.5 py-2.5">
                  <span className="font-medium text-slate-900">Confirmed:</span> {confirmedNames.join(', ')}
                </div>
              )}

              {/* Direct Auto-Calendar Invite Link */}
              <div className="space-y-2 p-3.5 bg-stone-50 rounded-xl">
                <p className="text-xs font-medium text-slate-800">Auto-Calendar Invite Link</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Opening this link shows your meeting preview card on WhatsApp and syncs it to Forum Calendar.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    readOnly
                    value={`${window.location.origin}/invite/${liveInviteMeeting.roomId}`}
                    className="flex-1 min-w-0 px-3 py-1.5 bg-white rounded-lg text-[11px] font-mono text-slate-700 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${window.location.origin}/invite/${liveInviteMeeting.roomId}`;
                      navigator.clipboard.writeText(url);
                      setInviteLinkCopied(true);
                      setTimeout(() => setInviteLinkCopied(false), 2000);
                    }}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                  >
                    {inviteLinkCopied ? <Check size={13} /> : <Copy size={13} />}
                    <span>{inviteLinkCopied ? 'Copied' : 'Copy Link'}</span>
                  </button>
                </div>
              </div>

              {/* Send Direct Invite by Email */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!inviteEmailInput.trim() || sendingInvite) return;
                  setSendingInvite(true);
                  const list = inviteEmailInput.split(/[\s,;]+/).filter(Boolean);
                  const sentCount = await sendMeetingInviteToEmails(
                    {
                      id: liveInviteMeeting.id,
                      roomId: liveInviteMeeting.roomId,
                      title: liveInviteMeeting.title,
                      hostName: liveInviteMeeting.hostName
                    },
                    list
                  );
                  setSendingInvite(false);
                  if (sentCount > 0) {
                    setInviteEmailInput('');
                    setDashboardToast({ message: `Calendar invite sent to ${sentCount} attendee(s)`, type: 'success' });
                    setTimeout(() => setDashboardToast(null), 3000);
                  }
                }}
                className="space-y-3"
              >
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-700 block">Send directly by email</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="colleague@company.com"
                      value={inviteEmailInput}
                      onChange={(e) => setInviteEmailInput(e.target.value)}
                      className="flex-1 min-w-0 px-3.5 py-2 bg-stone-50 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-1 focus:ring-emerald-700/50"
                    />
                    <button
                      type="submit"
                      disabled={!inviteEmailInput.trim() || sendingInvite}
                      className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {sendingInvite ? 'Sending...' : 'Send Invite'}
                    </button>
                  </div>
                </div>

                {contacts.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[11px] font-medium text-slate-500 block">Quick add from contacts</span>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto custom-scroll">
                      {contacts.slice(0, 8).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            if (!c.email) return;
                            setInviteEmailInput(prev => prev ? `${prev}, ${c.email}` : c.email);
                          }}
                          className="px-2.5 py-1 bg-stone-100 hover:bg-stone-200 text-slate-700 rounded-lg text-[11px] font-medium transition-colors cursor-pointer truncate max-w-[160px]"
                        >
                          + {c.displayName || c.email}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 flex items-center justify-between">
                  <a
                    href={`mailto:?subject=${encodeURIComponent(`Forum Invite: ${liveInviteMeeting.title}`)}&body=${encodeURIComponent(`You're invited to ${liveInviteMeeting.title} on Forum.\n\nAdd to Forum Calendar & Join:\n${window.location.origin}/invite/${liveInviteMeeting.roomId}`)}`}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    <Mail size={14} />
                    <span>Open Email App</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setInviteModalMeeting(null)}
                    className="px-4 py-2 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Done
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
          );
        })()}
      </AnimatePresence>

      {/* Auto-trigger Dashboard Onboarding once per user/browser */}
      <DashboardTourTrigger
        ready={!loading && activeSidebarTab === 'dashboard' && !isScheduling && !isJoinMeetingModalOpen}
        storageKey={dashboardTourStorageKey}
        onTrigger={() => setShowDashboardTour(true)}
      />

      <SpotlightTour
        isOpen={showDashboardTour}
        onClose={completeDashboardTour}
        theme="light"
        steps={[
          {
            id: 'pages',
            title: 'Workspace pages',
            description: 'Switch between Dashboard, Meetings, Calendar, Contacts, Notes, and Clips from the navigation menu.',
            selector: ['[data-tour="desktop-nav"]', '[data-tour="mobile-menu-btn"]'],
          },
          {
            id: 'create-meeting',
            title: 'Create or start a meeting',
            description: 'Click New Meeting to launch an instant room, schedule ahead, join with a code, or start your Personal Meeting Room.',
            selector: ['[data-tour="new-meeting-btn"]'],
          },
          {
            id: 'calendar',
            title: 'Calendar & scheduling',
            description: 'Open Calendar to schedule meetings, manage dates, and copy invite links.',
            selector: ['[data-tour="nav-calendar"]', '[data-tour="mobile-menu-btn"]'],
          },
          {
            id: 'recordings',
            title: 'Meetings & recordings',
            description: 'Browse upcoming calls, past sessions, and download your saved recordings.',
            selector: ['[data-tour="nav-meetings"]', '[data-tour="recent-recordings"]', '[data-tour="mobile-menu-btn"]'],
          },
          {
            id: 'notes',
            title: 'Notes & transcripts',
            description: 'Review saved meeting notes, AI summaries, and spoken transcripts anytime.',
            selector: ['[data-tour="nav-notes"]', '[data-tour="mobile-menu-btn"]'],
          },
        ] satisfies TourStep[]}
      />
    </div>
  );
}

function DashboardTourTrigger({
  ready,
  storageKey,
  onTrigger,
}: {
  ready: boolean;
  storageKey: string;
  onTrigger: () => void;
}) {
  useEffect(() => {
    if (!ready) return;
    try {
      if (
        localStorage.getItem('forum_onboarding_dashboard_v1') === 'done' ||
        localStorage.getItem(storageKey) === 'done'
      ) {
        return;
      }
    } catch {
      return;
    }
    const timer = setTimeout(() => {
      onTrigger();
    }, 650);
    return () => clearTimeout(timer);
  }, [ready, storageKey, onTrigger]);
  return null;
}

function SidebarItem({ icon, label, active = false, onClick, collapsed = false, dataTour }: { icon: React.ReactNode, label: string, active?: boolean, onClick?: () => void, collapsed?: boolean, dataTour?: string }) {
  const resizedIcon = React.isValidElement(icon)
    ? React.cloneElement(icon as React.ReactElement<any>, { size: collapsed ? 20 : 20 })
    : icon;

  return (
    <button 
      onClick={onClick}
      data-tour={dataTour}
      title={collapsed ? label : undefined}
      className={cn(
        "w-full flex items-center transition-colors rounded-xl cursor-pointer",
        collapsed ? "flex-col justify-center px-1.5 py-2 gap-1" : "px-3.5 py-2.5 gap-3",
        active ? "bg-emerald-50/90 text-emerald-800 font-semibold" : "text-slate-600 hover:bg-stone-50 hover:text-slate-900 font-medium"
      )}
    >
      <div className="flex items-center justify-center transition-transform duration-200 shrink-0">
        {resizedIcon}
      </div>
      <span className={cn(
        "max-w-full truncate",
        collapsed ? "text-[11px] leading-tight text-center" : "text-sm"
      )}>
        {label}
      </span>
    </button>
  );
}

function QuickActionCard({ 
  icon, 
  label, 
  sub, 
  color, 
  badge,
  onClick 
}: { 
  icon: React.ReactNode, 
  label: string, 
  sub: string, 
  color: string, 
  badge?: string,
  onClick?: () => void 
}) {
  return (
    <button 
      onClick={onClick}
      className="w-full bg-white p-5 sm:p-6 rounded-[28px] sm:rounded-[32px] shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all text-left group active:scale-[0.98] flex flex-col justify-between min-h-[160px] sm:min-h-[175px] relative overflow-hidden"
    >
      <div className="flex items-start justify-between w-full mb-4">
        <div className={cn("w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center text-white shadow-lg group-hover:scale-110 transition-transform", color)}>
          {icon}
        </div>
        {badge && (
          <span className="text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider text-gray-400">
            {badge}
          </span>
        )}
      </div>
      <div>
        <h4 className="text-base sm:text-lg font-black text-gray-900 group-hover:text-accent-blue transition-colors leading-tight">{label}</h4>
        <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mt-1">{sub}</p>
      </div>
    </button>
  );
}

function MeetingCard({ meeting, onJoin, onInvite, onEdit, onDelete }: { meeting: Meeting, onJoin: () => void, onInvite: () => void, onEdit: () => void, onDelete: () => void, key?: string }) {
  const nowMs = Date.now();
  const isRecurring = Boolean(meeting.recurrence && meeting.recurrence !== 'none');
  const isNow = Math.abs(meeting.startTime.getTime() - nowMs) < 15 * 60 * 1000 && (isRecurring || meeting.status !== 'ended');
  const isPast = !isRecurring && (meeting.status === 'ended' || (meeting.endTime ? meeting.endTime.getTime() < nowMs : meeting.startTime.getTime() < nowMs - 15 * 60 * 1000));
  const isMeetingToday = isToday(meeting.startTime);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const meetingUrl = `${window.location.origin}/meeting/${meeting.roomId}`;
  const confirmedCount = new Set([
    ...(Array.isArray(meeting.acceptedUids) ? meeting.acceptedUids : []),
    ...(Array.isArray(meeting.participants) ? meeting.participants : []),
  ]).size;
  const confirmedTooltip = Array.isArray(meeting.acceptedNames) && meeting.acceptedNames.length > 0
    ? `Confirmed: ${meeting.acceptedNames.join(', ')}`
    : undefined;

  const handleExportICS = (e: React.MouseEvent) => {
    e.stopPropagation();
    downloadICSFile({
      title: meeting.title,
      description: meeting.description,
      location: meetingUrl,
      startTime: meeting.startTime,
      endTime: meeting.endTime || new Date(meeting.startTime.getTime() + 60 * 60 * 1000),
      roomId: meeting.roomId,
      organizerName: meeting.hostName
    }, `${meeting.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.ics`);
  };

  const handleGoogleCalendar = (e: React.MouseEvent) => {
    e.stopPropagation();
    const gUrl = getGoogleCalendarUrl({
      title: meeting.title,
      description: meeting.description,
      location: meetingUrl,
      startTime: meeting.startTime,
      endTime: meeting.endTime || new Date(meeting.startTime.getTime() + 60 * 60 * 1000),
      roomId: meeting.roomId
    });
    window.open(gUrl, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      id={`meeting-${meeting.id}`}
      className="relative bg-white border border-neutral-200/70 hover:border-neutral-300/80 rounded-2xl p-3.5 sm:p-4 transition-colors group"
    >
      <div className="flex items-start sm:items-center gap-3.5">
        {/* Compact Date Tile / Cover Thumbnail */}
        {meeting.coverImage ? (
          <div className="w-13 h-13 sm:w-16 sm:h-16 shrink-0 relative overflow-hidden bg-stone-100 rounded-xl">
            <img 
              src={meeting.coverImage} 
              alt={meeting.title} 
              className="w-full h-full object-cover" 
            />
          </div>
        ) : (
          <div className="w-13 h-13 sm:w-14 sm:h-14 shrink-0 bg-emerald-50/85 border border-emerald-200/50 rounded-xl flex flex-col items-center justify-center">
            <span className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wider leading-none">
              {format(meeting.startTime, 'MMM')}
            </span>
            <span className="text-lg sm:text-xl font-semibold text-slate-900 tabular-nums leading-tight mt-0.5">
              {format(meeting.startTime, 'dd')}
            </span>
          </div>
        )}

        {/* Meeting Details */}
        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <h4 className="font-semibold text-slate-900 text-sm sm:text-[15px] truncate">
              {meeting.title}
            </h4>
            {isMeetingToday && (
              <span className="text-[11px] font-medium text-emerald-700 shrink-0 whitespace-nowrap">
                · Today
              </span>
            )}
          </div>

          <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
            <span className="text-slate-700 font-medium">
              {format(meeting.startTime, 'EEE, MMM d · h:mm a')}
            </span>
            {confirmedCount > 0 && (
              <span title={confirmedTooltip} className="text-slate-500">
                · {confirmedCount} attending
              </span>
            )}
            <span className="hidden sm:inline text-slate-400">
              · Host: {meeting.hostName}
            </span>
          </p>

          {meeting.description && (
            <p className="text-xs text-slate-400 line-clamp-1">
              {meeting.description}
            </p>
          )}
        </div>

        {/* Desktop Primary CTA + Actions Dropdown (Mobile keeps Dropdown top-right, Join cleanly below) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button 
            type="button"
            onClick={onJoin}
            className={cn(
              "hidden sm:inline-flex items-center justify-center h-9 px-4 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
              isNow 
                ? "bg-emerald-600 hover:bg-emerald-700 text-white" 
                : "bg-emerald-700 hover:bg-emerald-800 text-white"
            )}
          >
            {isNow ? 'Join Now' : isPast ? 'Rejoin' : 'Join'}
          </button>

          <div className="relative">
            <button 
              type="button"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="w-9 h-9 flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
              aria-label="Meeting options"
            >
              <MoreVertical size={16} />
            </button>
            <AnimatePresence>
              {isMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsMenuOpen(false)} />
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.96, y: 4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 4 }}
                    className="absolute right-0 top-full mt-1.5 w-48 bg-white border border-neutral-200/80 rounded-2xl shadow-xl py-1.5 z-50 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsMenuOpen(false);
                        onInvite();
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-stone-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Share2 size={13} className="text-slate-400 shrink-0" />
                      <span>Invite participants</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        setIsMenuOpen(false);
                        handleGoogleCalendar(e);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-stone-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <CalendarIcon size={13} className="text-slate-400 shrink-0" />
                      <span>Add to Google Cal</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        setIsMenuOpen(false);
                        handleExportICS(e);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-stone-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Download size={13} className="text-slate-400 shrink-0" />
                      <span>Export (.ics)</span>
                    </button>

                    <div className="my-1 border-t border-neutral-100" />

                    {!meeting.isKomu && (
                      <button 
                        type="button"
                        onClick={() => { onEdit(); setIsMenuOpen(false); }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-stone-50 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Edit2 size={13} className="text-slate-400 shrink-0" />
                        <span>Edit meeting</span>
                      </button>
                    )}
                    <button 
                      type="button"
                      onClick={() => { onDelete(); setIsMenuOpen(false); }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Trash2 size={13} className="text-rose-400 shrink-0" />
                      <span>Delete meeting</span>
                    </button>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Mobile Clean Footer Row */}
      <div className="mt-3 pt-2.5 border-t border-neutral-100 flex items-center justify-between gap-3 sm:hidden">
        <span className="text-xs text-slate-400 truncate">
          Host: {meeting.hostName}
        </span>
        <button 
          type="button"
          onClick={onJoin}
          className={cn(
            "h-9 px-4 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0",
            isNow 
              ? "bg-emerald-600 hover:bg-emerald-700 text-white" 
              : "bg-emerald-700 hover:bg-emerald-800 text-white"
          )}
        >
          {isNow ? 'Join Now' : isPast ? 'Rejoin' : 'Join'}
        </button>
      </div>
    </div>
  );
}

function NoteItem({ title, date, onClick }: { title: string, date: string, onClick?: () => void }) {
  return (
    <div 
      onClick={onClick}
      className="flex items-center justify-between p-3 hover:bg-gray-50 rounded-xl transition-all cursor-pointer group"
    >
      <div className="flex items-center gap-3">
        <div className="p-2 bg-stone-100 rounded-lg text-slate-400 group-hover:bg-stone-200/70 group-hover:text-slate-600 transition-all">
          <FileText size={16} />
        </div>
        <div>
          <p className="text-sm font-medium text-gray-900">{title}</p>
          <p className="text-[10px] text-gray-400">{date}</p>
        </div>
      </div>
      <ChevronRight size={16} className="text-gray-300" />
    </div>
  );
}
