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
  SlidersHorizontal, Sun, Moon, Play, UserPlus, Camera, Volume2,
  Link as LinkIcon, User, Palette, PenTool, Eye, Repeat
} from 'lucide-react';
import { downloadStyledTranscript } from '../utils/transcriptExport';
import FormattedMarkdown, { stripMarkdownForPreview } from '../components/FormattedMarkdown';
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
  triggerForumPushNotification,
  getBackgroundPushStatus,
  subscribeToBackgroundWebPush,
  unsubscribeFromBackgroundWebPush,
  sendBackgroundPushNotification,
  syncPushSubscriptionIfGranted,
  triggerMeetingRemindersSweep,
} from '../utils/pushNotifications';
import {
  RecurrenceRule,
  getNextOccurrence,
  getRecurrenceShortLabel,
  isRecurringRule,
  normalizeRecurrence,
} from '../utils/recurrence';
import {
  NOTIFICATION_SOUND_OPTIONS,
  NotificationSoundId,
  getNotificationSoundPreference,
  saveNotificationSoundPreference,
  getNotificationSoundVolume,
  saveNotificationSoundVolume,
  playNotificationSound,
} from '../utils/notificationSounds';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import FocusTagsInput from '../components/FocusTagsInput';
import SpotlightTour, { TourStep } from '../components/SpotlightTour';
import { UserPortfolio, loadLocalPortfolio, saveLocalPortfolio } from '../types/portfolio';
import { compressImageFile } from '../utils/imageCompress';
import { getHighResAvatarUrl } from '../utils/avatarUrl';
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
import ShareDocumentModal, { ShareDocumentPayload } from '../components/ShareDocumentModal';
import { extractActionsFromNoteOrCards } from '../utils/sharedWorkspaceItems';

const MeetingCanvas = lazy(() => import('../components/MeetingCanvas'));
const ClipsBasic = lazy(() => import('../components/ClipsBasic'));
const ScheduleMeetingSidebar = lazy(() => import('../components/ScheduleMeetingSidebar'));
const DashboardCalendar = lazy(() => import('../components/DashboardCalendar'));
const JointWorkspace = lazy(() => import('../components/JointWorkspace'));
import type { CalendarViewType } from '../components/DashboardCalendar';

interface Meeting {
  id: string;
  title: string;
  description?: string;
  startTime: Date;
  endTime?: Date;
  recurrence?: RecurrenceRule;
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
  if (isRecurringRule(m.recurrence)) {
    return typeof m.lastActiveAtMs === 'number' && m.lastActiveAtMs > 0;
  }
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
  const { user, loading: authLoading, preferences, updatePreferences, login, isLoggingIn, authError, clearAuthError, logout } = useAuth();
  const [meetingThemePref, setMeetingThemePref] = useState<MeetingThemeMode>(() => getSavedMeetingTheme());
  const [meetingWaveColorPref, setMeetingWaveColorPref] = useState<MeetingWaveColorId>(() => getSavedMeetingWaveColor());
  const [ultraCleanAudioPref, setUltraCleanAudioPref] = useState<boolean>(() => getSavedUltraCleanAudio());
  const [notificationSoundPref, setNotificationSoundPref] = useState<NotificationSoundId>(() => getNotificationSoundPreference());
  const [notificationVolumePref, setNotificationVolumePref] = useState<number>(() => getNotificationSoundVolume());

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
    if (preferences?.notificationSound && NOTIFICATION_SOUND_OPTIONS.some((o) => o.id === preferences.notificationSound)) {
      setNotificationSoundPref(preferences.notificationSound);
      saveNotificationSoundPreference(preferences.notificationSound);
    }
  }, [preferences?.meetingTheme, preferences?.meetingWaveColor, preferences?.ultraCleanAudio, preferences?.notificationSound]);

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
  const [meetingSubTab, setMeetingSubTab] = useState<'upcoming' | 'personal' | 'previous' | 'recordings'>('upcoming');
  const [contactsSubTab, setContactsSubTab] = useState<'all' | 'team' | 'guests'>('all');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [mobileShowContactDetail, setMobileShowContactDetail] = useState(false);
  const [roomPassInviteEmail, setRoomPassInviteEmail] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [mobileShowNoteDetail, setMobileShowNoteDetail] = useState(false);
  const [blankNoteTitle, setBlankNoteTitle] = useState('');
  const [blankNoteBody, setBlankNoteBody] = useState('');
  const [newTakeawayText, setNewTakeawayText] = useState('');
  const [isNewNoteModalOpen, setIsNewNoteModalOpen] = useState(false);
  const [newNoteForm, setNewNoteForm] = useState({ title: '', body: '', sourceTitle: '' });
  const [settingsSubTab, setSettingsSubTab] = useState<'profile' | 'appearance' | 'meetings' | 'notifications'>('profile');
  const [pmiCopied, setPmiCopied] = useState(false);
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
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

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
    recurrence: 'none' as RecurrenceRule,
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
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const [pushPrefs, setPushPrefs] = useState(() => getPushPreferences());
  const [notifPermission, setNotifPermission] = useState(() => getNotificationSupportStatus());
  const [bgPushSubscribed, setBgPushSubscribed] = useState(false);
  const [bgPushServerReady, setBgPushServerReady] = useState(false);
  const [isTogglingBgPush, setIsTogglingBgPush] = useState(false);
  const [inviteModalMeeting, setInviteModalMeeting] = useState<Meeting | null>(null);
  const [inviteEmailInput, setInviteEmailInput] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);
  const [inviteLinkCopied, setInviteLinkCopied] = useState(false);
  const [copiedHistoryRoomId, setCopiedHistoryRoomId] = useState<string | null>(null);
  const [shareModalPayload, setShareModalPayload] = useState<ShareDocumentPayload | null>(null);
  const loadedNotifIdsRef = React.useRef<Set<string>>(new Set());
  const notifsHydratedRef = React.useRef(false);
  const lastScrollTop = React.useRef(0);

  useEffect(() => {
    setIsHeaderVisible(true);
  }, [activeSidebarTab]);

  useEffect(() => {
    registerForumServiceWorker();
    setNotifPermission(getNotificationSupportStatus());
    void getBackgroundPushStatus().then((status) => {
      setBgPushSubscribed(status.subscribed);
      setBgPushServerReady(status.serverConfigured);
    });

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

  const handleEnableBackgroundPush = async () => {
    if (isTogglingBgPush) return;
    setIsTogglingBgPush(true);
    try {
      const res = await requestForumNotificationPermission();
      setNotifPermission(res);
      if (res === 'granted') {
        const next = { ...pushPrefs, enabled: true };
        setPushPrefs(next);
        savePushPreferences(next);
        if (user) {
          const idToken = await user.getIdToken();
          const subRes = await subscribeToBackgroundWebPush(idToken);
          setBgPushSubscribed(subRes.subscribed);
          if (subRes.subscribed) setBgPushServerReady(true);
        }
        void triggerForumPushNotification({
          title: 'Background Push Notifications Active',
          body: 'You will receive alerts even when Komu Forum is closed.',
          url: '/dashboard',
          soundId: notificationSoundPref,
        });
        setDashboardToast({ message: 'Background push notifications enabled!', type: 'success' });
      }
    } finally {
      setIsTogglingBgPush(false);
    }
  };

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
            const acceptTitle = `Invite Accepted: ${data.title || roomId}`;
            const acceptMsg = `${inviteeName} accepted your invite · ${updatedCount} ${updatedCount === 1 ? 'participant' : 'participants'} confirmed`;
            addDoc(collection(db, 'notifications'), {
              userId: data.hostId,
              type: 'meeting',
              title: acceptTitle,
              message: acceptMsg,
              roomId,
              url: `/invite/${roomId}`,
              read: false,
              createdAt: serverTimestamp(),
            }).catch(() => {});
            user.getIdToken().then((idToken) =>
              sendBackgroundPushNotification(idToken, {
                recipientUids: [data.hostId],
                title: acceptTitle,
                body: acceptMsg,
                url: `/invite/${roomId}`,
                tag: `invite-accepted-${roomId}`,
              })
            ).catch(() => {});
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
                playNotificationSound();
              }
              if (prefs.inviteAlerts) {
                const payload = {
                  title: item.title || 'Forum Notification',
                  body: item.message || 'You have a new update in Forum',
                  url: item.url || (item.shareId ? `/shared/${item.shareId}` : item.roomId ? `/invite/${item.roomId}` : '/dashboard'),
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
  const [isInlineEditingNoteBody, setIsInlineEditingNoteBody] = useState(false);
  const [noteCopied, setNoteCopied] = useState(false);
  const [notesFilter, setNotesFilter] = useState<'all' | 'transcripts' | 'notes' | 'whiteboards'>('all');
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);
  const [editMeetingForm, setEditMeetingForm] = useState({
    title: '',
    description: '',
    date: '',
    time: '',
    durationMins: 30,
    recurrence: 'none' as RecurrenceRule,
    coverImage: '',
  });
  const [contacts, setContacts] = useState<any[]>([]);
  const [contactSearchQuery, setContactSearchQuery] = useState('');
  const [notes, setNotes] = useState<any[]>([]);
  const [savedWhiteboards, setSavedWhiteboards] = useState<SavedWhiteboardDoc[]>([]);
  const [viewingWhiteboard, setViewingWhiteboard] = useState<SavedWhiteboardDoc | null>(null);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [calendarView, setCalendarView] = useState<CalendarViewType>('week');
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
  const notificationsMenuRef = React.useRef<HTMLDivElement>(null);
  const profileMenuRef = React.useRef<HTMLDivElement>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);

  useEffect(() => {
    setMobileShowContactDetail(false);
    setMobileShowNoteDetail(false);
  }, [activeSidebarTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urls = [
      '/illustrations/hero-walker.png',
      '/illustrations/recordings-headphones.png',
      '/illustrations/meetings-coffee.png',
      '/illustrations/contacts-plane.png',
      '/illustrations/notes-writer.png',
      '/images/forum-studio-desk.jpg',
    ];
    urls.forEach((src) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = src;
    });
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (searchRef.current && !searchRef.current.contains(target)) {
        setShowSearchDropdown(false);
        setIsMobileSearchOpen(false);
      }
      if (notificationsMenuRef.current && !notificationsMenuRef.current.contains(target)) {
        setIsNotificationsOpen(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setIsProfileMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowSearchDropdown(false);
        setIsMobileSearchOpen(false);
        setIsNotificationsOpen(false);
        setIsProfileMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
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
        recurrence: normalizeRecurrence(data.recurrence),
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

  // Scheduled & recurring meeting reminders (about to start ~10 min prior & starting now)
  useEffect(() => {
    if (!user) return;

    void user.getIdToken().then((token) => syncPushSubscriptionIfGranted(token)).catch(() => {});

    const checkReminders = () => {
      void triggerMeetingRemindersSweep();
      if (meetings.length === 0) return;

      const prefs = getPushPreferences();
      if (!prefs.enabled || !prefs.meetingReminders || getNotificationSupportStatus() !== 'granted') return;
      const now = Date.now();
      let sentIds: Record<string, boolean> = {};
      try {
        sentIds = JSON.parse(localStorage.getItem('forum_sent_reminders_v1') || '{}');
      } catch {}

      let updated = false;
      meetings.forEach((m) => {
        const isRecurring = isRecurringRule(m.recurrence);
        if (m.status === 'ended' && !isRecurring) return;
        const occ = getNextOccurrence(m.startTime, m.endTime, m.recurrence, now, 5 * 60_000);
        const diff = occ.startTime.getTime() - now;

        let win: 'soon' | 'start' | null = null;
        if (diff > 2 * 60_000 && diff <= 11 * 60_000) win = 'soon';
        else if (diff >= -3 * 60_000 && diff <= 2 * 60_000) win = 'start';
        if (!win) return;

        const key = `${m.id}_${win}_${occ.startTime.getTime()}`;
        if (sentIds[key]) return;
        sentIds[key] = true;
        updated = true;

        const mins = Math.max(1, Math.round(diff / 60000));
        void triggerForumPushNotification({
          title: win === 'start' ? `${m.title} is starting now` : `${m.title} starts in ${mins} min`,
          body: isRecurring ? `Recurring session · Tap to join Room ${m.roomId}` : `Tap to join Room ${m.roomId}`,
          url: `/meeting/${m.roomId}`,
          tag: `reminder-${m.id}-${win}-${occ.startTime.getTime()}`,
          requireInteraction: true,
        });
      });

      if (updated) {
        const keys = Object.keys(sentIds);
        if (keys.length > 200) {
          const trimmed: Record<string, boolean> = {};
          keys.slice(-150).forEach((k) => { trimmed[k] = true; });
          sentIds = trimmed;
        }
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
        photoURL = getHighResAvatarUrl(snap.docs[0].data().photoURL || '');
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
    if (!user || !note?.id) return;
    try {
      const payload = {
        ...note,
        updatedAt: serverTimestamp()
      };
      await setDoc(doc(db, 'notes', note.id), payload, { merge: true });
      setDoc(doc(komuDb, 'notes', note.id), payload, { merge: true }).catch(() => {});
      setEditingNote(null);
    } catch (err) {
      console.error("Failed to update note:", err);
    }
  };

  const handleCreateNoteEntry = async (payload: {
    title: string;
    body: string;
    sourceTitle?: string;
    type?: string;
    takeaways?: Array<{ id: string; text: string; done: boolean }>;
  }) => {
    if (!user) {
      setDashboardToast({ message: 'Sign in with Google to save notes', type: 'info' });
      return null;
    }
    const cleanTitle = payload.title.trim() || 'Untitled spark';
    const cleanBody = payload.body.trim();
    try {
      const ref = await addDoc(collection(db, 'notes'), {
        uid: user.uid,
        title: cleanTitle,
        body: cleanBody,
        sourceTitle: payload.sourceTitle || '',
        type: payload.type || 'note',
        takeaways: Array.isArray(payload.takeaways) ? payload.takeaways : [],
        isArchive: false,
        isTrash: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedNoteId(ref.id);
      setDashboardToast({ message: 'Note saved to your daybook', type: 'success' });
      return ref.id;
    } catch (err) {
      console.error('Failed to create note:', err);
      setDashboardToast({ message: 'Could not save note right now', type: 'error' });
      return null;
    }
  };

  const handleInlinePatchNote = async (noteId: string, patch: Record<string, any>) => {
    if (!user || !noteId) return;
    try {
      await setDoc(doc(db, 'notes', noteId), {
        ...patch,
        updatedAt: serverTimestamp(),
      }, { merge: true });
    } catch (err) {
      console.warn('Inline note save paused:', err);
    }
  };

  const handleSendNoteToCanvas = async (note: any) => {
    if (!user || !note) return;
    const takeaways: Array<{ id: string; text: string; done: boolean }> = Array.isArray(note.takeaways) ? note.takeaways : [];
    const lines = takeaways.length > 0
      ? takeaways.filter(t => !t.done && t.text?.trim()).map(t => t.text.trim())
      : (note.body || '').split(/\n+/).map((l: string) => l.trim()).filter(Boolean).slice(0, 3);
    const itemsToPromote = lines.length > 0 ? lines : [note.title || 'Note spark'];
    const rawDesc = note.sourceTitle ? `From ${note.sourceTitle}` : (note.title || 'Promoted from Notes');
    const rawTag = String(note.sourceTitle || note.title || 'Notes').trim();
    try {
      await Promise.all(
        itemsToPromote.map((text) =>
          addDoc(collection(db, 'users', user.uid, 'canvas'), {
            columnId: 'ideas',
            title: String(text).trim().slice(0, 300) || 'Note spark',
            description: String(rawDesc).slice(0, 2000),
            tag: rawTag ? rawTag.slice(0, 60) : null,
            authorName: (user.displayName || 'Host').slice(0, 120),
            createdAt: serverTimestamp(),
          })
        )
      );
      setDashboardToast({ message: `Sent ${itemsToPromote.length} item${itemsToPromote.length === 1 ? '' : 's'} to Canvas Board`, type: 'success' });
    } catch (err) {
      console.warn('Send to Canvas failed:', err);
      setDashboardToast({ message: 'Could not send items to Canvas', type: 'error' });
    }
  };

  const handleSyncGoogleContacts = async () => {
    if (!user) return;
    try {
      const provider = new GoogleAuthProvider();
      provider.addScope('https://www.googleapis.com/auth/contacts.readonly');
      const result = await signInWithPopup(auth, provider);
      const cred = GoogleAuthProvider.credentialFromResult(result);
      const token = cred?.accessToken;
      if (!token) throw new Error('No access token');
      const resp = await fetch('https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,photos&pageSize=100', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!resp.ok) throw new Error('People API unavailable');
      const data = await resp.json();
      const connections = Array.isArray(data.connections) ? data.connections : [];
      const existingEmails = new Set(contacts.map(c => (c.email || '').trim().toLowerCase()));
      const batch = writeBatch(db);
      let added = 0;
      connections.forEach((person: any) => {
        const email = person.emailAddresses?.[0]?.value?.trim()?.toLowerCase();
        if (!email || existingEmails.has(email)) return;
        existingEmails.add(email);
        const displayName = person.names?.[0]?.displayName || email.split('@')[0];
        const photoURL = getHighResAvatarUrl(person.photos?.[0]?.url || '');
        const newRef = doc(collection(db, 'contacts'));
        batch.set(newRef, {
          displayName,
          email,
          photoURL,
          ownerId: user.uid,
          createdAt: Timestamp.now(),
        });
        added++;
      });
      if (added > 0) {
        await batch.commit();
        setDashboardToast({ message: `Synced ${added} Google contact${added === 1 ? '' : 's'}`, type: 'success' });
      } else {
        setDashboardToast({ message: 'Your Google Contacts are already up to date', type: 'info' });
      }
    } catch (err) {
      console.warn('Google Contacts sync fallback:', err);
      setIsImportContactsModalOpen(true);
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
    const baseMeeting = meetings.find((m) => m.id === meeting.id) || meeting;
    const rawMins = baseMeeting.endTime
      ? Math.round((baseMeeting.endTime.getTime() - baseMeeting.startTime.getTime()) / 60000)
      : 30;
    const durationMins = rawMins > 0 && rawMins <= 240 ? rawMins : 30;
    setEditingMeeting(baseMeeting);
    setEditMeetingForm({
      title: baseMeeting.title,
      description: baseMeeting.description || '',
      date: format(baseMeeting.startTime, 'yyyy-MM-dd'),
      time: format(baseMeeting.startTime, 'HH:mm'),
      durationMins,
      recurrence: normalizeRecurrence(baseMeeting.recurrence),
      coverImage: baseMeeting.coverImage || ''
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

      const nextRecurrence = normalizeRecurrence(editMeetingForm.recurrence);
      const nextIsRecurring = nextRecurrence !== 'none';

      await updateDoc(doc(db, 'meetings', editingMeeting.id), {
        title: editMeetingForm.title,
        description: editMeetingForm.description,
        notes: editMeetingForm.description,
        coverImage: editMeetingForm.coverImage || '',
        startTime: Timestamp.fromDate(startTime),
        endTime: Timestamp.fromDate(endTime),
        recurrence: nextRecurrence,
        isRecurring: nextIsRecurring,
      });

      if (editingMeeting.roomId) {
        await setDoc(doc(db, 'rooms', editingMeeting.roomId), {
          title: editMeetingForm.title,
          recurrence: nextRecurrence,
          isRecurring: nextIsRecurring,
          isReusable: nextIsRecurring,
        }, { merge: true }).catch(() => {});
      }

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
        ...(participantUids.length > 0 ? {
          participants: arrayUnion(...participantUids),
          reminderSubscribers: arrayUnion(...participantUids),
        } : {})
      });
    } catch {}

    const inviteTitle = `Meeting Invite: ${meetingObj.title}`;
    const inviteMessage = `${meetingObj.hostName || 'Host'} invited you. Added to your Forum Calendar.`;
    await Promise.all(
      participantUids.map((uid) =>
        addDoc(collection(db, 'notifications'), {
          userId: uid,
          type: 'meeting',
          title: inviteTitle,
          message: inviteMessage,
          roomId: meetingObj.roomId,
          url: `/invite/${meetingObj.roomId}`,
          read: false,
          createdAt: serverTimestamp(),
        }).catch(() => {})
      )
    );
    if (user && participantUids.length > 0) {
      user.getIdToken().then((idToken) =>
        sendBackgroundPushNotification(idToken, {
          recipientUids: participantUids,
          title: inviteTitle,
          body: inviteMessage,
          url: `/invite/${meetingObj.roomId}`,
          tag: `meeting-invite-${meetingObj.roomId}`,
        })
      ).catch(() => {});
    }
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

      const nextRecurrence = normalizeRecurrence(newMeeting.recurrence);
      const nextIsRecurring = nextRecurrence !== 'none';

      await setDoc(doc(db, 'meetings', roomId), {
        title: resolvedTitle,
        description: newMeeting.description,
        notes: newMeeting.description,
        startTime: Timestamp.fromDate(startTime),
        endTime: Timestamp.fromDate(endTime),
        recurrence: nextRecurrence,
        isRecurring: nextIsRecurring,
        roomId,
        hostId: user.uid,
        hostEmail,
        hostName,
        createdBy: hostEmail || hostName,
        participants: [user.uid],
        acceptedUids: [user.uid],
        acceptedNames: [hostName],
        reminderSubscribers: [user.uid],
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
        isRecurring: false,
        roomId,
        hostId: user.uid,
        hostEmail,
        hostName,
        createdBy: hostEmail || hostName,
        participants: [user.uid],
        acceptedUids: [user.uid],
        acceptedNames: [hostName],
        reminderSubscribers: [user.uid],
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
          startTime: serverTimestamp(),
          createdAt: serverTimestamp(),
          lastJoinedAt: serverTimestamp(),
          lastActiveAtMs: nowMs,
        }, { merge: true }).catch(() => {});
      }
    }

    navigate(`/meeting/${cleanRoomId}`);
  };

  return (
    <div className={cn("bg-white flex text-[#1E1A2B]", activeSidebarTab === 'files' ? "h-dvh overflow-hidden" : "min-h-screen")}>
      {/* Sidebar - Desktop (Editorial minimal Forum rail) */}
      <aside className={cn(
        "bg-white hidden md:flex sticky top-0 h-dvh flex-col shrink-0 transition-all duration-300 overflow-hidden",
        isSidebarCollapsed
          ? "w-[72px]"
          : "w-[196px] lg:w-[216px]"
      )}>
        <div className={cn(
          "flex items-center overflow-hidden transition-all shrink-0",
          isSidebarCollapsed ? "flex-col gap-3 pt-5 pb-3 px-2" : "px-5 pt-5 pb-4 justify-between gap-2"
        )}>
          <button
            type="button"
            onClick={() => setActiveSidebarTab('dashboard')}
            className={cn(
              "flex items-center min-w-0 cursor-pointer text-left",
              isSidebarCollapsed ? "justify-center" : "gap-2.5"
            )}
            title="Forum"
          >
            <img
              src="/forum-logo.png?v=2"
              alt="Komu Forum"
              referrerPolicy="no-referrer"
              className={cn(
                "object-contain shrink-0",
                isSidebarCollapsed ? "w-9 h-9" : "w-7 h-7"
              )}
            />
            {!isSidebarCollapsed && (
              <span className="font-serif text-[20px] font-semibold text-[#1E1A2B] tracking-tight truncate">
                Forum
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
            className={cn(
              "text-[#6B637D] hover:text-[#5B2E91] hover:bg-[#F5F1FC] rounded-full transition-colors shrink-0 cursor-pointer flex items-center justify-center",
              isSidebarCollapsed ? "w-8 h-8 mt-1" : "p-1.5"
            )}
            title={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {isSidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
        </div>

        <nav
          data-tour="desktop-nav"
          className={cn(
            "overflow-y-auto custom-scroll [@media(min-height:760px)]:flex-1 [@media(min-height:760px)]:min-h-0",
            isSidebarCollapsed ? "px-2 py-2 space-y-2 flex flex-col items-center" : "px-3 py-2 space-y-1"
          )}
        >
          <SidebarItem 
            icon={<LayoutDashboard size={18} />} 
            label="Dashboard" 
            active={activeSidebarTab === 'dashboard'} 
            onClick={() => setActiveSidebarTab('dashboard')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-dashboard"
          />
          <SidebarItem 
            icon={<Video size={18} />} 
            label="Meetings" 
            active={activeSidebarTab === 'meetings'} 
            onClick={() => setActiveSidebarTab('meetings')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-meetings"
          />
          <SidebarItem 
            icon={<Layers size={18} />} 
            label="Workspace" 
            active={activeSidebarTab === 'files'} 
            onClick={() => setActiveSidebarTab('files')}
            collapsed={isSidebarCollapsed}
          />
          <SidebarItem 
            icon={<PenTool size={18} />} 
            label="Canvas" 
            active={activeSidebarTab === 'canvas'} 
            onClick={() => setActiveSidebarTab('canvas')}
            collapsed={isSidebarCollapsed}
          />
          <SidebarItem 
            icon={<Calendar size={18} />} 
            label="Calendar" 
            active={activeSidebarTab === 'calendar'} 
            onClick={() => setActiveSidebarTab('calendar')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-calendar"
          />
          <SidebarItem 
            icon={<Users size={18} />} 
            label="Contacts" 
            active={activeSidebarTab === 'contacts'} 
            onClick={() => setActiveSidebarTab('contacts')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-contacts"
          />
          <SidebarItem 
            icon={<FileText size={18} />} 
            label="Notes" 
            active={activeSidebarTab === 'notes'} 
            onClick={() => setActiveSidebarTab('notes')}
            collapsed={isSidebarCollapsed}
            dataTour="nav-notes"
          />
        </nav>

        <div className={cn(
          "mt-3 [@media(min-height:760px)]:mt-auto shrink-0",
          isSidebarCollapsed
            ? "px-2 pb-4 pt-2 space-y-2 flex flex-col items-center"
            : "px-3 pt-2 pb-4 space-y-1"
        )}>
          <SidebarItem 
            icon={<Settings size={18} />} 
            label="Settings" 
            active={activeSidebarTab === 'settings'} 
            onClick={() => setActiveSidebarTab('settings')}
            collapsed={isSidebarCollapsed}
          />
          {user ? (
            <button 
              type="button"
              onClick={logout}
              className={cn(
                "flex items-center text-[#524B63] hover:text-rose-600 hover:bg-rose-50/70 transition-colors cursor-pointer",
                isSidebarCollapsed
                  ? "w-10 h-10 mx-auto justify-center rounded-full"
                  : "w-full px-3.5 py-2 gap-3 rounded-xl"
              )}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={18} className="shrink-0" />
              {!isSidebarCollapsed && (
                <span className="font-medium leading-tight whitespace-nowrap text-[13px]">
                  Sign out
                </span>
              )}
            </button>
          ) : (
            <button 
              type="button"
              onClick={login}
              disabled={isLoggingIn}
              className={cn(
                "flex items-center text-[#5B2E91] hover:bg-[#F3EEFC] transition-colors cursor-pointer",
                isSidebarCollapsed
                  ? "w-10 h-10 mx-auto justify-center rounded-full"
                  : "w-full px-3.5 py-2 gap-3 rounded-xl"
              )}
              title="Sign in"
              aria-label="Sign in"
            >
              <LogOut size={18} className="shrink-0 rotate-180" />
              {!isSidebarCollapsed && (
                <span className="font-medium leading-tight whitespace-nowrap text-[13px]">
                  Sign in
                </span>
              )}
            </button>
          )}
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
              className="fixed inset-x-2.5 bottom-2.5 z-[110] bg-white text-[#1E1A2B] rounded-[28px] shadow-2xl border border-[#EAE5F3] pb-[max(1rem,env(safe-area-inset-bottom))] max-h-[86dvh] flex flex-col overflow-hidden overscroll-contain md:hidden"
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
                  className="w-9 h-1 bg-[#DCD4EA] rounded-full cursor-pointer"
                  aria-label="Close navigation menu"
                />
              </div>

              {/* Header Row with New Circular Purple Icon */}
              <div className="px-5 pt-1 pb-3 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src="/forum-logo.png?v=2"
                    alt="Komu Forum"
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 object-contain shrink-0"
                  />
                  <span className="font-serif text-[19px] font-semibold text-[#1E1A2B] tracking-tight truncate">Forum</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="w-8 h-8 flex items-center justify-center text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer"
                  aria-label="Close menu"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Clean 3-Column Navigation Grid */}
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
                className="flex-1 overflow-y-auto overscroll-contain no-scrollbar px-4 pt-1 pb-2"
              >
                <div className="grid grid-cols-3 gap-x-2 gap-y-1.5">
                  {[
                    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={19} />, onSelect: () => setActiveSidebarTab('dashboard') },
                    { id: 'meetings', label: 'Meetings', icon: <Video size={19} />, onSelect: () => setActiveSidebarTab('meetings') },
                    { id: 'canvas', label: 'Canvas', icon: <PenTool size={19} />, onSelect: () => setActiveSidebarTab('canvas') },
                    { id: 'calendar', label: 'Calendar', icon: <Calendar size={19} />, onSelect: () => setActiveSidebarTab('calendar') },
                    { id: 'contacts', label: 'Contacts', icon: <Users size={19} />, onSelect: () => setActiveSidebarTab('contacts') },
                    { id: 'notes', label: 'Notes', icon: <FileText size={19} />, onSelect: () => setActiveSidebarTab('notes') },
                    { id: 'clips', label: 'Clips', icon: <Video size={19} />, onSelect: () => setActiveSidebarTab('clips') },
                    { id: 'files', label: 'Workspace', icon: <Layers size={19} />, onSelect: () => setActiveSidebarTab('files') },
                    isAdmin
                      ? { id: 'feedback', label: 'Feedback', icon: <Star size={19} />, onSelect: () => navigate('/feedback') }
                      : { id: 'send-feedback', label: 'Feedback', icon: <Star size={19} />, onSelect: () => setIsFeedbackModalOpen(true) },
                    { id: 'settings', label: 'Settings', icon: <Settings size={19} />, onSelect: () => setActiveSidebarTab('settings') },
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
                          "py-2.5 px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1.5 min-h-[64px] transition-colors cursor-pointer",
                          isActive
                            ? "bg-[#EFEAF9] text-[#5B2E91] font-semibold"
                            : "text-[#524B63] hover:bg-[#FAF8FD] active:bg-[#F3EEFC] font-medium"
                        )}
                      >
                        <span className={cn("shrink-0", isActive ? "text-[#5B2E91]" : "text-[#6B637D]")}>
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
              <div className="px-4 pt-2.5 border-t border-[#F3EEFC] shrink-0 space-y-2">
                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      logout();
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-[#524B63] hover:text-rose-600 hover:bg-rose-50/70 rounded-2xl transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <LogOut size={16} />
                    <span>Sign out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      login();
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-white bg-[#5B2E91] hover:bg-[#4B247A] rounded-2xl transition-colors cursor-pointer whitespace-nowrap"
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
      <main className="flex-1 flex flex-col overflow-hidden min-w-0 min-h-0">
        {/* Top Header */}
        <header className={cn(
          "bg-white/95 backdrop-blur-md border-b border-[#F3EEFC] flex items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 sticky top-0 z-[60] shrink-0 transition-all duration-300 ease-in-out",
          isHeaderVisible
            ? "h-16 lg:h-[68px] opacity-100 overflow-visible"
            : "h-0 opacity-0 pointer-events-none overflow-hidden border-b-0"
        )}>
          <div className={cn(
            "flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0 transition-all",
            isMobileSearchOpen ? "max-w-full" : "md:max-w-[330px] lg:max-w-[410px]"
          )}>
            <button 
              type="button"
              data-tour="mobile-menu-btn"
              onClick={() => setIsMobileMenuOpen(true)}
              className={cn(
                "md:hidden w-10 h-10 flex items-center justify-center text-[#524B63] hover:text-[#1E1A2B] hover:bg-[#F5F1FC] rounded-xl transition-colors shrink-0 cursor-pointer",
                isMobileSearchOpen && "hidden"
              )}
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>

            {!isMobileSearchOpen && (
              <div className="md:hidden flex items-center gap-2 min-w-0">
                <img
                  src="/forum-logo.png?v=2"
                  alt="Komu Forum"
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 object-contain shrink-0"
                />
                <span className="font-serif text-base font-semibold text-[#1E1A2B] tracking-tight truncate">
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
                  className="md:hidden absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-[#7E7691] hover:text-[#1E1A2B] rounded-lg cursor-pointer z-10"
                  aria-label="Close search"
                >
                  <ArrowLeft size={18} />
                </button>
              ) : (
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#988FA9] pointer-events-none" size={16} />
              )}
              <Search className={cn(
                "hidden md:block absolute left-3.5 top-1/2 -translate-y-1/2 text-[#988FA9] pointer-events-none",
                !isMobileSearchOpen && "hidden"
              )} size={16} />
              <input 
                ref={searchInputRef}
                type="text" 
                placeholder={
                  activeSidebarTab === 'calendar'
                    ? 'Search calendar events...'
                    : activeSidebarTab === 'contacts'
                      ? 'Search contacts...'
                      : activeSidebarTab === 'notes'
                        ? 'Search notes...'
                        : activeSidebarTab === 'settings'
                          ? 'Search settings...'
                          : 'Search meetings, contacts, notes...'
                }
                className={cn(
                  "w-full pr-14 py-2 bg-[#F7F5FA] border border-[#EFEBF7] focus:bg-white focus:border-[#5B2E91]/40 rounded-xl focus:ring-2 focus:ring-[#5B2E91]/10 outline-none text-[13px] text-[#1E1A2B] placeholder:text-[#988FA9] transition-all",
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
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#988FA9] hover:text-[#1E1A2B] rounded-lg cursor-pointer"
                  aria-label="Clear search"
                >
                  <X size={15} />
                </button>
              ) : (
                <span className="hidden sm:inline-flex items-center gap-0.5 absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-md bg-white border border-[#E7E2F1] text-[10px] font-medium text-[#8E86A0] pointer-events-none select-none">
                  ⌘K
                </span>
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
                          <p className="px-2 pb-2 text-[10px] font-bold text-[#988FA9] uppercase tracking-widest">Meetings</p>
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

                                  setTimeout(() => {
                                    const el = document.getElementById(`meeting-${m.id}`);
                                    if (el) {
                                      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                      el.classList.add('ring-2', 'ring-[#5B2E91]', 'ring-offset-4', 'duration-500');
                                      setTimeout(() => el.classList.remove('ring-2', 'ring-[#5B2E91]', 'ring-offset-4'), 3000);
                                    }
                                  }, 500);
                                }}
                                className="w-full flex items-center gap-3 p-2 hover:bg-[#FAF8FD] rounded-xl transition-all text-left group cursor-pointer"
                              >
                                <div className="w-10 h-10 bg-[#F5F1FC] text-[#5B2E91] rounded-lg flex items-center justify-center shrink-0">
                                  <Video size={18} />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#1E1A2B] group-hover:text-[#5B2E91] transition-colors line-clamp-1">{m.title}</p>
                                  <p className="text-[11px] text-[#7E7691]">{format(m.startTime, 'MMM d, h:mm a')}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Contacts Results */}
                      {contacts.filter(c => (c.displayName || c.name || '').toLowerCase().includes(searchQuery.toLowerCase()) || (c.email || '').toLowerCase().includes(searchQuery.toLowerCase())).length > 0 && (
                        <div>
                          <p className="px-2 pb-2 text-[10px] font-bold text-[#988FA9] uppercase tracking-widest">Contacts</p>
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
                                className="w-full flex items-center gap-3 p-2 hover:bg-[#FAF8FD] rounded-xl transition-all text-left group cursor-pointer"
                              >
                                <img 
                                  src={getHighResAvatarUrl(c.photoURL || c.avatar) || `https://www.gravatar.com/avatar/${btoa(c.email || 'user').substring(0, 10)}?d=identicon&s=400`} 
                                  className="w-10 h-10 rounded-full object-cover shrink-0" 
                                  alt="" 
                                  referrerPolicy="no-referrer" 
                                />
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#1E1A2B] group-hover:text-[#5B2E91] transition-colors line-clamp-1">{c.displayName || c.name || c.email}</p>
                                  <p className="text-[11px] text-[#7E7691] truncate">{c.role || c.email || 'Contact'}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Notes Results */}
                      {notes.filter(n => (n.title || '').toLowerCase().includes(searchQuery.toLowerCase()) || (n.body || n.content || '').toLowerCase().includes(searchQuery.toLowerCase())).length > 0 && (
                        <div>
                          <p className="px-2 pb-2 text-[10px] font-bold text-[#988FA9] uppercase tracking-widest">Notes</p>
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
                                className="w-full flex items-center gap-3 p-2 hover:bg-[#FAF8FD] rounded-xl transition-all text-left group cursor-pointer"
                              >
                                <div className="w-10 h-10 bg-[#F5F1FC] text-[#5B2E91] rounded-lg flex items-center justify-center shrink-0">
                                  <FileText size={18} />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#1E1A2B] group-hover:text-[#5B2E91] transition-colors line-clamp-1">{n.title || 'Untitled Note'}</p>
                                  <p className="text-[11px] text-[#7E7691] line-clamp-1">{n.body || n.content || ''}</p>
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
            "flex items-center gap-2 sm:gap-2.5 shrink-0",
            isMobileSearchOpen && "hidden md:flex"
          )}>
            <button
              type="button"
              onClick={() => {
                setIsMobileSearchOpen(true);
                setShowSearchDropdown(true);
                setTimeout(() => searchInputRef.current?.focus(), 40);
              }}
              className="md:hidden w-9 h-9 flex items-center justify-center text-[#524B63] hover:text-[#1E1A2B] hover:bg-[#F5F1FC] rounded-full border border-[#EAE5F3] transition-colors cursor-pointer"
              aria-label="Search workspace"
            >
              <Search size={17} />
            </button>

            <div className="relative" ref={notificationsMenuRef}>
              <button 
                type="button"
                onClick={() => {
                  setIsProfileMenuOpen(false);
                  setIsNotificationsOpen((v) => !v);
                }}
                className="relative w-9 h-9 flex items-center justify-center text-[#524B63] hover:text-[#5B2E91] bg-white hover:bg-[#FAF8FD] border border-[#EAE5F3] rounded-full transition-colors cursor-pointer"
                aria-label="Notifications"
                aria-expanded={isNotificationsOpen}
              >
                <Bell size={16} />
                {notifications.filter(n => !n.read).length > 0 && (
                  <span className="absolute top-2 right-2 w-2 h-2 bg-[#5B2E91] rounded-full ring-2 ring-white" />
                )}
              </button>
              
              <AnimatePresence>
                {isNotificationsOpen && (
                  <motion.div 
                    initial={{ opacity: 0, y: 10, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 10, scale: 0.95 }}
                    className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-white border border-[#EAE5F3] rounded-3xl shadow-2xl py-4 z-[80] overflow-hidden"
                  >
                      <div className="px-6 pb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <p className="font-semibold text-[#1E1A2B] text-sm">Notifications</p>
                          {notifications.filter(n => !n.read).length > 0 && (
                            <span className="text-[11px] font-semibold text-[#5B2E91]">
                              · {notifications.filter(n => !n.read).length} new
                            </span>
                          )}
                        </div>
                        {notifications.some(n => !n.read) && (
                          <button
                            type="button"
                            onClick={markAllNotificationsRead}
                            className="text-[11px] font-medium text-[#7E7691] hover:text-[#1E1A2B] cursor-pointer whitespace-nowrap"
                          >
                            Mark all read
                          </button>
                        )}
                      </div>

                      {/* Push Notification Enable Bar */}
                      <div className="px-6 py-2.5 bg-[#F5F1FC]/70 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-[#524B63] truncate">
                          {notifPermission === 'granted' && pushPrefs.enabled
                            ? bgPushSubscribed
                              ? 'Background alerts active'
                              : 'Browser alerts active'
                            : notifPermission === 'denied'
                              ? 'Push blocked in browser'
                              : 'Enable background push alerts'}
                        </span>
                        {notifPermission !== 'granted' ? (
                          <button
                            type="button"
                            disabled={notifPermission === 'denied' || notifPermission === 'unsupported' || isTogglingBgPush}
                            onClick={handleEnableBackgroundPush}
                            className="text-[11px] font-semibold text-[#5B2E91] hover:text-[#4B247A] cursor-pointer disabled:opacity-40 whitespace-nowrap"
                          >
                            {isTogglingBgPush ? 'Enabling...' : 'Enable'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              void triggerForumPushNotification({
                                title: 'Forum Alert Test',
                                body: 'Push notifications are working for Forum meetings.',
                                url: '/dashboard',
                                soundId: notificationSoundPref,
                              });
                            }}
                            className="text-[11px] font-medium text-[#5B2E91] hover:text-[#4B247A] cursor-pointer whitespace-nowrap"
                          >
                            Test
                          </button>
                        )}
                      </div>

                      <div className="max-h-[380px] overflow-y-auto custom-scroll">
                        {notifications.length === 0 ? (
                          <div className="p-10 text-center space-y-3">
                            <div className="w-12 h-12 bg-[#F5F1FC] rounded-full flex items-center justify-center mx-auto text-[#988FA9]">
                              <Bell size={20} />
                            </div>
                            <p className="text-xs text-[#7E7691] font-medium">You're all caught up!</p>
                          </div>
                        ) : (
                          <div>
                            {notifications.map(n => (
                              <button 
                                key={n.id} 
                                onClick={() => {
                                  markNotificationRead(n.id);
                                  setIsNotificationsOpen(false);
                                  if (n.shareId) {
                                    navigate(`/shared/${n.shareId}`);
                                  } else if (n.url) {
                                    navigate(n.url);
                                  } else if (n.roomId) {
                                    navigate(`/invite/${n.roomId}`);
                                  }
                                }}
                                className={cn(
                                  "w-full px-6 py-4 text-left transition-all hover:bg-[#FAF8FD] flex gap-3 cursor-pointer",
                                  !n.read && "bg-[#F5F1FC]/60"
                                )}
                              >
                                <div className={cn(
                                  "w-8 h-8 rounded-lg flex items-center justify-center shrink-0",
                                  n.type === 'meeting' ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#F7F5FA] text-[#7E7691]"
                                )}>
                                  {n.type === 'meeting' ? <Video size={16} /> : <Bell size={16} />}
                                </div>
                                <div className="space-y-1 min-w-0">
                                  <p className="text-sm font-semibold text-[#1E1A2B] line-clamp-1">{n.title}</p>
                                  <p className="text-xs text-[#6B637D] line-clamp-2 leading-relaxed">{n.message}</p>
                                  <p className="text-[10px] text-[#988FA9]">{n.createdAt?.toDate ? format(n.createdAt.toDate(), 'h:mm a') : 'Now'}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="flex items-center">
              {user ? (
                <div className="relative" ref={profileMenuRef}>
                  {(() => {
                    const meta = getPresenceMeta(userStatus, userStatus !== 'offline');
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setIsNotificationsOpen(false);
                          setIsProfileMenuOpen(v => !v);
                        }}
                        className="flex items-center gap-2 h-9 p-1 sm:pr-3 rounded-full bg-white border border-[#EAE5F3] hover:bg-[#FAF8FD] transition-colors cursor-pointer"
                        title="Account & availability"
                        aria-label="Account and availability menu"
                      >
                        <div className="relative shrink-0">
                          {user.photoURL ? (
                            <img 
                              src={getHighResAvatarUrl(user.photoURL)} 
                              alt={user.displayName || 'Account'} 
                              className="w-7 h-7 rounded-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-full bg-[#5B2E91] text-white text-xs font-semibold flex items-center justify-center">
                              {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                            </div>
                          )}
                          <span className={cn("absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-white", meta.dotClass)} />
                        </div>
                        <span className="hidden sm:inline text-xs font-medium text-[#1E1A2B] max-w-[110px] truncate">
                          {user.displayName?.split(' ')[0] || meta.label}
                        </span>
                        <ChevronDown size={13} className="hidden sm:block text-[#8E86A0] shrink-0" />
                      </button>
                    );
                  })()}

                  <AnimatePresence>
                    {isProfileMenuOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: 6, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 6, scale: 0.97 }}
                          className="absolute right-0 mt-2 w-60 bg-white border border-[#EAE5F3] rounded-2xl shadow-xl py-2 z-[80] overflow-hidden"
                        >
                          <div className="px-4 py-2 border-b border-[#F3EEFC]">
                            <p className="text-sm font-semibold text-[#1E1A2B] truncate">
                              {user.displayName || 'Workspace member'}
                            </p>
                            <p className="text-xs text-[#7E7691] truncate">{user.email}</p>
                          </div>

                          <div className="px-2 py-2 border-b border-[#F3EEFC] space-y-0.5">
                            <p className="px-2.5 pb-1 text-[11px] font-medium text-[#988FA9]">Availability</p>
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
                                    ? "bg-[#F3EEFC] text-[#5B2E91] font-semibold"
                                    : "text-[#524B63] hover:bg-[#FAF8FD]"
                                )}
                              >
                                <span className="flex items-center gap-2.5">
                                  <span className={cn("w-2 h-2 rounded-full shrink-0", option.dot)} />
                                  <span>{option.label}</span>
                                </span>
                                {userStatus === option.id && <Check size={13} className="text-[#5B2E91]" />}
                              </button>
                            ))}
                          </div>

                          <div className="px-2 py-1.5 border-b border-[#F3EEFC] space-y-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setIsProfileMenuOpen(false);
                                setActiveSidebarTab('clips');
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-[#524B63] hover:bg-[#FAF8FD] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Video size={14} className="text-[#8E86A0]" />
                              <span>Clips Basic</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsProfileMenuOpen(false);
                                setActiveSidebarTab('files');
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-[#524B63] hover:bg-[#FAF8FD] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <HardDrive size={14} className="text-[#8E86A0]" />
                              <span>Shared Files</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsProfileMenuOpen(false);
                                if (isAdmin) {
                                  navigate('/feedback');
                                } else {
                                  setIsFeedbackModalOpen(true);
                                }
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-[#524B63] hover:bg-[#FAF8FD] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Star size={14} className="text-[#8E86A0]" />
                              <span>{isAdmin ? 'Feedback Admin' : 'Send Feedback'}</span>
                            </button>
                          </div>

                          <div className="px-2 pt-1.5 space-y-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setIsProfileMenuOpen(false);
                                setActiveSidebarTab('settings');
                              }}
                              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-[#524B63] hover:bg-[#FAF8FD] transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Settings size={14} className="text-[#8E86A0]" />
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
                    )}
                  </AnimatePresence>
                </div>
              ) : (
                <button 
                  onClick={login}
                  disabled={isLoggingIn}
                  className="bg-white border border-[#EAE5F3] hover:bg-[#FAF8FD] text-[#1E1A2B] flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {isLoggingIn ? (
                    <div className="w-3.5 h-3.5 border-2 border-[#5B2E91] border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-3.5 h-3.5 shrink-0" alt="Google" />
                  )}
                  <span>Sign in</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {activeSidebarTab === 'files' ? (
          <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden pb-[64px] md:pb-0">
            <Suspense fallback={null}>
              <JointWorkspace
                meetingId={user ? `personal-${user.uid}` : 'local'}
                user={user}
                defaultMode="editor"
                variant="embedded"
              />
            </Suspense>
          </div>
        ) : (
        <div onScroll={handleScroll} className="flex-1 overflow-y-auto px-4 pt-5 pb-24 sm:px-6 sm:pt-7 md:pb-8 lg:px-10 lg:py-8 custom-scroll bg-white">
          <div className="max-w-[1120px] mx-auto space-y-6 sm:space-y-8">
            {/* Account Auth Error Notice */}
            {authError && (
              <div className="rounded-2xl bg-rose-50 border border-rose-200/80 px-4 py-3 flex items-center justify-between gap-3">
                <p className="text-xs text-rose-800 leading-relaxed">{authError}</p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      clearAuthError();
                      void login();
                    }}
                    className="px-3 py-1.5 rounded-full bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Try Again
                  </button>
                  <button
                    type="button"
                    onClick={clearAuthError}
                    className="p-1 text-rose-500 hover:text-rose-800 rounded-full cursor-pointer"
                    aria-label="Dismiss auth notice"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            {/* Guest Banner */}
            {!user && !authLoading && (
              <div className="rounded-3xl bg-[#F5F1FC] border border-[#EAE4F5] p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 text-center sm:text-left">
                  <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center shrink-0">
                    <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-5 h-5" alt="Google" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#1E1A2B]">Sign in to save your workspace</h3>
                    <p className="text-xs text-[#6B637D] mt-0.5">Sync meetings, contacts, notes, and Google Calendar seamlessly across all your devices.</p>
                  </div>
                </div>
                <button 
                  onClick={login}
                  disabled={isLoggingIn}
                  className="w-full sm:w-auto px-5 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-all flex items-center justify-center gap-2 shrink-0 active:scale-95 disabled:opacity-60 cursor-pointer"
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
              const firstName = user?.displayName?.split(' ')[0] || 'there';
              const hour = new Date().getHours();
              const greetingText = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

              const renderNewMeetingDropdown = (source: 'empty' | 'header') => {
                const isOpen = newMeetingMenuSource === source;
                const isSecondary = source === 'header';
                return (
                  <div className="relative inline-flex" data-tour="new-meeting-btn">
                    <button
                      type="button"
                      onClick={() => setNewMeetingMenuSource(isOpen ? null : source)}
                      className={cn(
                        "inline-flex items-center gap-2 px-5 py-2.5 text-[13px] font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap",
                        isSecondary
                          ? "bg-white hover:bg-[#FAF8FD] border border-[#E5DDF4] text-[#5B2E91]"
                          : "bg-[#5B2E91] hover:bg-[#4B247A] text-white shadow-xs"
                      )}
                    >
                      <Video size={15} className="shrink-0" />
                      <span>New Meeting</span>
                      <ChevronDown size={14} className={cn("opacity-85 transition-transform", isOpen && "rotate-180")} />
                    </button>

                    <AnimatePresence>
                      {isOpen && (
                        <>
                          <div className="fixed inset-0 z-40" onClick={() => setNewMeetingMenuSource(null)} />
                          <motion.div
                            initial={{ opacity: 0, y: 6, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 6, scale: 0.98 }}
                            className="mt-2 top-full left-0 w-64 max-w-[calc(100vw-2rem)] bg-white border border-[#EAE5F3] rounded-2xl shadow-xl py-2 z-50 overflow-hidden text-left absolute"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const id = Math.random().toString(36).substring(2, 12);
                                joinMeeting(id, true);
                                setNewMeetingMenuSource(null);
                              }}
                              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-[#1E1A2B] hover:bg-[#FAF8FD] transition-colors cursor-pointer"
                            >
                              <Video size={16} className="text-[#5B2E91] shrink-0" />
                              <span className="font-medium">Create instant meeting</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsScheduling(true);
                                setNewMeetingMenuSource(null);
                              }}
                              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-[#1E1A2B] hover:bg-[#FAF8FD] transition-colors cursor-pointer"
                            >
                              <Calendar size={16} className="text-[#5B2E91] shrink-0" />
                              <span className="font-medium">Schedule meeting</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsJoinMeetingModalOpen(true);
                                setNewMeetingMenuSource(null);
                              }}
                              className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-[#1E1A2B] hover:bg-[#FAF8FD] transition-colors cursor-pointer"
                            >
                              <Users size={16} className="text-[#5B2E91] shrink-0" />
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
                                  className="flex-1 px-3 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap text-center"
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
                                  className="p-1.5 bg-transparent hover:bg-[#F5F1FC] text-[#7E7691] hover:text-[#5B2E91] rounded-lg transition-colors cursor-pointer shrink-0 flex items-center justify-center"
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

              const nowMs = Date.now();
              const qLower = searchQuery.trim().toLowerCase();
              const upcomingItems = meetings
                .filter(m => m.title.toLowerCase().includes(qLower))
                .filter(m => m.startTime.getTime() >= nowMs - 15 * 60 * 1000 && m.status !== 'ended');
              const nextUpcoming = upcomingItems[0] || null;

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
              const visibleHistory = historyItems.slice(0, 4);
              const latestRecording = recordings[0] || null;

              return (
              <div className="space-y-7 sm:space-y-8 pb-8">
                {/* Editorial Lavender Hero Card */}
                <section className="bg-[#F5F1FC] rounded-3xl p-5 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 items-center gap-6 lg:gap-8">
                  <div className="lg:col-span-7 space-y-4">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EBE4F8] text-[#5B2E91] text-xs font-medium">
                      <Sun size={12} className="shrink-0" />
                      <span>{greetingText}, {firstName}</span>
                    </span>

                    {nextUpcoming ? (
                      <>
                        <div className="space-y-1.5">
                          <h1 className="font-serif text-2xl sm:text-3xl lg:text-[38px] font-semibold tracking-tight text-[#1E1A2B] leading-[1.15]">
                            {nextUpcoming.title}
                          </h1>
                          <p className="text-[13px] sm:text-[14px] text-[#6B637D]">
                            {isToday(nextUpcoming.startTime)
                              ? `Today · ${format(nextUpcoming.startTime, 'h:mm a')}`
                              : format(nextUpcoming.startTime, 'EEE, MMM d · h:mm a')}
                            {` · Hosted by ${nextUpcoming.hostName || 'Host'}`}
                            {upcomingItems.length > 1 ? ` · +${upcomingItems.length - 1} more scheduled` : ''}
                          </p>
                        </div>
                        <div className="pt-1 flex flex-wrap items-center gap-2.5 sm:gap-3">
                          <button
                            type="button"
                            onClick={() => joinMeeting(nextUpcoming.roomId)}
                            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-[13px] font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                          >
                            <Video size={15} />
                            <span>Join Waiting Room</span>
                          </button>
                          {renderNewMeetingDropdown('header')}
                          <button
                            type="button"
                            onClick={() => setIsScheduling(true)}
                            className="inline-flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-[#FAF8FD] border border-[#E5DDF4] text-[#1E1A2B] text-[13px] font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Calendar size={14} className="text-[#524B63]" />
                            <span>Schedule</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <h1 className="font-serif text-2xl sm:text-3xl lg:text-[38px] font-semibold tracking-tight text-[#1E1A2B] leading-[1.15]">
                            Your schedule is clear
                          </h1>
                          <p className="text-[13px] sm:text-[14px] text-[#6B637D]">
                            Start an instant room to meet right away, or pick a time for later.
                          </p>
                        </div>
                        <div className="pt-1 flex flex-wrap items-center gap-2.5 sm:gap-3">
                          {renderNewMeetingDropdown('empty')}
                          <button
                            type="button"
                            onClick={() => setIsScheduling(true)}
                            className="inline-flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-[#FAF8FD] border border-[#E5DDF4] text-[#1E1A2B] text-[13px] font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Calendar size={14} className="text-[#524B63]" />
                            <span>Schedule</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="lg:col-span-5 flex justify-center lg:justify-end">
                    <img
                      src="/illustrations/hero-walker.png"
                      alt="Ready for your next meeting"
                      loading="eager"
                      decoding="async"
                      className="w-40 sm:w-52 lg:w-60 h-auto object-contain select-none"
                    />
                  </div>
                </section>

                {/* Lower Two-Column Grid: Recent Recordings + Recent History */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 lg:gap-7 items-start">
                  {/* Left: Recent Recordings */}
                  <div className="xl:col-span-5 space-y-3" data-tour="recent-recordings">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className="font-serif text-lg font-semibold text-[#1E1A2B] tracking-tight truncate">
                          Recent Recordings
                        </h2>
                        <span className="px-2 py-0.5 rounded-full bg-[#EFEAF9] text-[#5B2E91] text-[10px] font-semibold whitespace-nowrap shrink-0">
                          Coming soon
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveSidebarTab('meetings');
                          setMeetingSubTab('recordings');
                        }}
                        className="text-xs font-medium text-[#5B2E91] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        View all
                      </button>
                    </div>

                    <div
                      onClick={() => {
                        setActiveSidebarTab('meetings');
                        setMeetingSubTab('recordings');
                      }}
                      className="bg-white border border-[#ECE8F4] hover:border-[#D7CCE9] rounded-2xl p-3.5 transition-colors cursor-pointer group"
                    >
                      <div className="relative aspect-[16/10] bg-[#F5F1FC] rounded-xl flex items-center justify-center overflow-hidden p-4">
                        <img
                          src="/illustrations/recordings-headphones.png"
                          alt="Recent recordings"
                          loading="eager"
                          decoding="async"
                          className="h-32 sm:h-36 w-auto object-contain group-hover:scale-105 transition-transform duration-300 select-none"
                        />
                        <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#5B2E91] text-white text-[11px] font-medium shadow-xs whitespace-nowrap">
                          {latestRecording ? (
                            <>
                              <Play size={10} className="fill-white" />
                              <span>{latestRecording.duration || 'Cloud clip'}</span>
                            </>
                          ) : (
                            <span>Coming soon</span>
                          )}
                        </span>
                      </div>

                      <div className="pt-3 px-1 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[14px] font-medium text-[#1E1A2B] truncate">
                            {latestRecording ? (latestRecording.title || 'Meeting Recording') : 'Cloud Recordings'}
                          </p>
                          <p className="text-xs text-[#7E7691] mt-0.5 tabular-nums">
                            {latestRecording
                              ? (latestRecording.createdAt?.toDate ? format(latestRecording.createdAt.toDate(), 'MMM d, yyyy') : 'Recently')
                              : 'Coming soon — automatic cloud playback'}
                          </p>
                        </div>
                        <ArrowRight size={15} className="text-[#7E7691] group-hover:text-[#5B2E91] group-hover:translate-x-0.5 transition-all shrink-0" />
                      </div>
                    </div>
                  </div>

                  {/* Right: Recent History */}
                  <section aria-labelledby="recent-history-heading" className="xl:col-span-7 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-baseline gap-2 min-w-0">
                        <h2 id="recent-history-heading" className="font-serif text-lg font-semibold text-[#1E1A2B] tracking-tight truncate">
                          Recent History
                        </h2>
                        {!loading && historyItems.length > 0 && (
                          <span className="text-xs font-medium text-[#8E86A0] tabular-nums shrink-0">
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
                        className="text-xs font-medium text-[#5B2E91] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                      >
                        View all
                      </button>
                    </div>

                    {loading ? (
                      <div className="space-y-2.5">
                        {[0, 1].map((idx) => (
                          <div key={idx} className="bg-white border border-[#ECE8F4] rounded-2xl px-4 py-4 flex items-center justify-between gap-4 animate-pulse">
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className="w-9 h-9 rounded-full bg-[#F5F1FC] shrink-0" />
                              <div className="space-y-2 flex-1 max-w-xs">
                                <div className="h-3.5 bg-[#F5F1FC] rounded w-3/5" />
                                <div className="h-3 bg-[#F7F5FA] rounded w-4/5" />
                              </div>
                            </div>
                            <div className="h-7 w-20 bg-[#F5F1FC] rounded-full shrink-0" />
                          </div>
                        ))}
                      </div>
                    ) : visibleHistory.length === 0 ? (
                      <div className="bg-white border border-[#ECE8F4] rounded-2xl p-8 text-center space-y-2.5">
                        <div className="w-10 h-10 rounded-full bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center mx-auto">
                          <Clock size={18} />
                        </div>
                        <p className="text-sm font-medium text-[#1E1A2B]">
                          {qLower ? `No past rooms matching "${searchQuery}"` : 'No recent meetings yet'}
                        </p>
                        <p className="text-xs text-[#7E7691]">
                          {qLower ? 'Try another room code or title.' : 'Rooms you host or join will appear here so you can rejoin anytime.'}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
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
                              className="bg-white border border-[#ECE8F4] hover:border-[#D7CCE9] rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors"
                            >
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <div className="w-9 h-9 rounded-full bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0">
                                  <Video size={15} />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="text-[14px] font-medium text-[#1E1A2B] truncate">
                                    {meeting.title}
                                  </p>
                                  <p className="text-xs text-[#7E7691] truncate tabular-nums mt-0.5">
                                    {formatHistoryTimestamp(recencyMs)}
                                    {' · '}
                                    {isHostUser ? 'Host: You' : `Host: ${meeting.hostName || 'Host'}`}
                                    {participantTotal > 1 ? ` · ${participantTotal} participants` : ''}
                                  </p>
                                </div>
                              </div>

                              <div className="flex items-center justify-end gap-2 shrink-0">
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
                                  className="w-8 h-8 flex items-center justify-center text-[#7E7691] hover:text-[#5B2E91] hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer"
                                  title="Copy room link"
                                  aria-label="Copy room link"
                                >
                                  {isCopied ? <Check size={14} className="text-[#5B2E91]" /> : <Copy size={14} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => joinMeeting(meeting.roomId)}
                                  className="px-3.5 py-1.5 bg-[#F3EEFC] hover:bg-[#E7DDF9] text-[#5B2E91] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
                                >
                                  <span>Rejoin</span>
                                  <ArrowRight size={12} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              </div>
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
                  onOpenNotes={() => setActiveSidebarTab('notes')}
                />
              </Suspense>
            )}
            {activeSidebarTab === 'meetings' && (() => {
              const nowMs = Date.now();
              const isSearching = searchQuery.trim().length > 0;
              const qLower = searchQuery.trim().toLowerCase();

              const upcomingAll = meetings
                .map((m) => {
                  const isRecurring = isRecurringRule(m.recurrence);
                  if (!isRecurring) return m;
                  const occ = getNextOccurrence(m.startTime, m.endTime, m.recurrence, nowMs, 15 * 60 * 1000);
                  return {
                    ...m,
                    startTime: occ.startTime,
                    endTime: occ.endTime,
                  };
                })
                .filter((m) => {
                  const isRecurring = isRecurringRule(m.recurrence);
                  if (isRecurring) return true;
                  return m.startTime.getTime() >= nowMs - 15 * 60 * 1000 && m.status !== 'ended';
                })
                .filter(m => !isSearching || m.title.toLowerCase().includes(qLower) || (m.description || '').toLowerCase().includes(qLower))
                .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

              const pastAll = meetings
                .filter(m => isHistoricalMeeting(m, nowMs))
                .filter(m => !isSearching || m.title.toLowerCase().includes(qLower) || m.roomId.toLowerCase().includes(qLower) || (m.description || '').toLowerCase().includes(qLower))
                .sort((a, b) => getMeetingRecencyMs(b) - getMeetingRecencyMs(a));

              const pmiRoomId = `pmi-${user?.uid || 'guest'}`;
              const pmiLink = `${window.location.origin}/meeting/${pmiRoomId}`;
              const pmiSlug = user?.displayName
                ? `${user.displayName.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'forum'}-room`
                : pmiRoomId;

              const featuredUpcoming = upcomingAll[0] || null;
              const laterUpcoming = upcomingAll.slice(1);
              const paginatedPast = isSearching ? pastAll : pastAll.slice((meetingsPage - 1) * meetingsPerPage, meetingsPage * meetingsPerPage);
              const totalPastPages = isSearching ? 1 : Math.ceil(pastAll.length / meetingsPerPage);

              return (
              <div className="space-y-6 pb-16">
                {/* Editorial Meetings Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h1 className="font-serif text-2xl sm:text-[30px] font-semibold text-[#1E1A2B] tracking-tight leading-tight">
                      Meetings
                    </h1>
                    <p className="text-xs sm:text-[13px] text-[#7E7691] mt-1">
                      Manage upcoming sessions, your personal room, and past calls.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsJoinMeetingModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-[#FAF8FD] border border-[#E5DDF4] text-[#1E1A2B] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <LinkIcon size={13} className="text-[#524B63]" />
                      <span>Join with Code</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsScheduling(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <Video size={14} />
                      <span>New Meeting</span>
                    </button>
                  </div>
                </div>

                {/* Editorial Underline Tabs */}
                <div className="flex items-center gap-4 sm:gap-6 border-b border-[#EFEBF7] overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => { setMeetingSubTab('upcoming'); setMeetingsPage(1); }}
                    className={cn(
                      "pb-2.5 text-xs sm:text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap -mb-px border-b-2",
                      meetingSubTab === 'upcoming'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#7E7691] hover:text-[#1E1A2B]"
                    )}
                  >
                    Upcoming ({upcomingAll.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => { setMeetingSubTab('personal'); setMeetingsPage(1); }}
                    className={cn(
                      "pb-2.5 text-xs sm:text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap -mb-px border-b-2",
                      meetingSubTab === 'personal'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#7E7691] hover:text-[#1E1A2B]"
                    )}
                  >
                    Personal Room
                  </button>
                  <button
                    type="button"
                    onClick={() => { setMeetingSubTab('previous'); setMeetingsPage(1); }}
                    className={cn(
                      "pb-2.5 text-xs sm:text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap -mb-px border-b-2",
                      meetingSubTab === 'previous'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#7E7691] hover:text-[#1E1A2B]"
                    )}
                  >
                    Past ({pastAll.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => { setMeetingSubTab('recordings'); setMeetingsPage(1); }}
                    className={cn(
                      "pb-2.5 text-xs sm:text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap -mb-px border-b-2",
                      meetingSubTab === 'recordings'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#7E7691] hover:text-[#1E1A2B]"
                    )}
                  >
                    Recordings ({recordings.length})
                  </button>
                </div>

                {meetingSubTab === 'upcoming' && (
                  <div className="space-y-7 sm:space-y-8">
                    {!featuredUpcoming ? (
                      <>
                        {/* Empty Upcoming Split Card */}
                        <div className="bg-[#F5F1FC] rounded-3xl p-5 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 items-center gap-6">
                          <div className="lg:col-span-7 space-y-4">
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF3D6] text-[#9A6B16] text-xs font-medium">
                              <CalendarIcon size={12} />
                              <span>{isSearching ? 'No search matches' : 'Calendar clear'}</span>
                            </span>
                            <div className="space-y-1.5">
                              <h2 className="font-serif text-2xl sm:text-[30px] font-semibold text-[#1E1A2B] tracking-tight">
                                {isSearching ? `No upcoming matches for "${searchQuery}"` : 'No upcoming meetings'}
                              </h2>
                              <p className="text-[13px] sm:text-sm text-[#6B637D] leading-relaxed max-w-md">
                                {isSearching
                                  ? 'Try searching a different title or clear your filter to see all scheduled sessions.'
                                  : 'Nothing is scheduled on your calendar yet. Book a time for later or open your instant room anytime.'}
                              </p>
                            </div>
                            <div className="pt-1 flex flex-wrap items-center gap-3">
                              <button
                                type="button"
                                onClick={() => setIsScheduling(true)}
                                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <CalendarIcon size={14} />
                                <span>Schedule Meeting</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => joinMeeting(pmiRoomId, true)}
                                className="inline-flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-[#FAF8FD] border border-[#E5DDF4] text-[#1E1A2B] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <span>Open Personal Room</span>
                              </button>
                              {isSearching && (
                                <button
                                  type="button"
                                  onClick={() => setSearchQuery('')}
                                  className="text-xs font-medium text-[#5B2E91] hover:underline cursor-pointer"
                                >
                                  Clear search
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="lg:col-span-5 flex justify-center lg:justify-end">
                            <img
                              src="/illustrations/meetings-coffee.png"
                              alt="No upcoming meetings"
                              loading="eager"
                              decoding="async"
                              className="w-40 sm:w-52 lg:w-56 h-auto object-contain select-none"
                            />
                          </div>
                        </div>

                        {/* Personal Meeting Room Quick Card */}
                        <div className="bg-white border border-[#ECE8F4] rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                          <div className="flex items-center gap-3.5 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0 font-semibold text-xs">
                              PMI
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-semibold text-[#1E1A2B]">Personal Meeting Room</p>
                                <span className="px-2 py-0.5 rounded-md bg-[#F7F5FA] border border-[#EAE5F3] text-[11px] font-mono text-[#6B637D]">
                                  {pmiSlug}
                                </span>
                              </div>
                              <p className="text-xs text-[#7E7691] mt-0.5">
                                Your always-on room link for quick drop-in conversations.
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(pmiLink).catch(() => {});
                                setPmiCopied(true);
                                setDashboardToast({ message: 'Personal Room link copied', type: 'success' });
                                setTimeout(() => setPmiCopied(false), 2000);
                              }}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-[#FAF8FD] border border-[#E5DDF4] text-[#1E1A2B] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {pmiCopied ? <Check size={13} className="text-[#5B2E91]" /> : <Copy size={13} className="text-[#7E7691]" />}
                              <span>{pmiCopied ? 'Copied' : 'Copy Link'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => joinMeeting(pmiRoomId, true)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#F3EEFC] hover:bg-[#E7DDF9] text-[#5B2E91] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <span>Start Room</span>
                              <ArrowRight size={13} />
                            </button>
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        {/* Featured Upcoming Hero Card with Editorial Studio Photo */}
                        {(() => {
                          const minsUntil = Math.round((featuredUpcoming.startTime.getTime() - nowMs) / 60000);
                          const timeBadge = minsUntil <= 0
                            ? 'Live now'
                            : minsUntil < 60
                              ? `Starting in ${minsUntil} min`
                              : isToday(featuredUpcoming.startTime)
                                ? `Today · ${format(featuredUpcoming.startTime, 'h:mm a')}`
                                : format(featuredUpcoming.startTime, 'EEE, MMM d');
                          const participantCount = new Set([
                            ...(Array.isArray(featuredUpcoming.acceptedUids) ? featuredUpcoming.acceptedUids : []),
                            ...(Array.isArray(featuredUpcoming.participants) ? featuredUpcoming.participants : []),
                          ]).size;

                          return (
                            <div
                              id={`meeting-${featuredUpcoming.id}`}
                              className="bg-[#F5F1FC] rounded-3xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch"
                            >
                              <div className="lg:col-span-7 p-5 sm:p-8 lg:p-9 flex flex-col justify-center space-y-4">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FEF3D6] text-[#9A6B16] text-xs font-medium">
                                    <Clock size={12} />
                                    <span>{timeBadge}</span>
                                  </span>
                                  <div className="flex items-center gap-1">
                                    {!featuredUpcoming.isKomu && (
                                      <button
                                        type="button"
                                        onClick={() => handleEditMeeting(featuredUpcoming)}
                                        className="p-1.5 text-[#7E7691] hover:text-[#5B2E91] hover:bg-white rounded-full transition-colors cursor-pointer"
                                        title="Edit meeting"
                                      >
                                        <Edit2 size={14} />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteMeeting(featuredUpcoming.id)}
                                      className="p-1.5 text-[#7E7691] hover:text-rose-600 hover:bg-white rounded-full transition-colors cursor-pointer"
                                      title="Delete meeting"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                </div>

                                <div className="space-y-1.5">
                                  <h2 className="font-serif text-2xl sm:text-[30px] font-semibold text-[#1E1A2B] tracking-tight leading-tight">
                                    {featuredUpcoming.title}
                                  </h2>
                                  <p className="text-xs sm:text-[13px] text-[#6B637D] tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                    <span>
                                      {isToday(featuredUpcoming.startTime) ? 'Today' : format(featuredUpcoming.startTime, 'EEE, MMM d')}
                                      {' · '}
                                      {format(featuredUpcoming.startTime, 'h:mm a')}
                                      {featuredUpcoming.endTime ? ` – ${format(featuredUpcoming.endTime, 'h:mm a')}` : ''}
                                      {` · Hosted by ${featuredUpcoming.hostName || 'Host'}`}
                                      {participantCount > 0 ? ` · ${participantCount} ${participantCount === 1 ? 'participant' : 'participants'}` : ''}
                                    </span>
                                    {isRecurringRule(featuredUpcoming.recurrence) && (
                                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                        <span>·</span>
                                        <Repeat size={11} />
                                        <span>{getRecurrenceShortLabel(featuredUpcoming.recurrence)}</span>
                                      </span>
                                    )}
                                  </p>
                                </div>

                                <div className="pt-1 flex flex-wrap items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => joinMeeting(featuredUpcoming.roomId)}
                                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                                  >
                                    <Video size={14} />
                                    <span>Join Waiting Room</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInviteModalMeeting(featuredUpcoming);
                                      setInviteEmailInput('');
                                      setInviteLinkCopied(false);
                                    }}
                                    className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-white hover:bg-[#FAF8FD] border border-[#E5DDF4] text-[#1E1A2B] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Copy size={13} className="text-[#7E7691]" />
                                    <span>Copy Invite</span>
                                  </button>
                                </div>
                              </div>

                              <div className="lg:col-span-5 min-h-[210px] lg:min-h-[250px] relative overflow-hidden">
                                <img
                                  src={featuredUpcoming.coverImage || '/images/forum-studio-desk.jpg'}
                                  alt={featuredUpcoming.title}
                                  loading="eager"
                                  decoding="async"
                                  className="w-full h-full object-cover block"
                                />
                              </div>
                            </div>
                          );
                        })()}

                        {/* Later on your calendar */}
                        {laterUpcoming.length > 0 && (
                          <div className="space-y-3">
                            <h3 className="font-serif text-lg font-semibold text-[#1E1A2B] tracking-tight">
                              Later on your calendar
                            </h3>
                            <div className="divide-y divide-[#F0ECF7] border-t border-[#F0ECF7]">
                              {laterUpcoming.map((meeting) => {
                                const participantCount = new Set([
                                  ...(Array.isArray(meeting.acceptedUids) ? meeting.acceptedUids : []),
                                  ...(Array.isArray(meeting.participants) ? meeting.participants : []),
                                ]).size;
                                const isCopied = copiedHistoryRoomId === meeting.roomId;

                                return (
                                  <div
                                    key={meeting.id}
                                    id={`meeting-${meeting.id}`}
                                    className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                                  >
                                    <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-6 min-w-0 flex-1">
                                      <div className="sm:w-28 shrink-0 tabular-nums flex sm:block items-center gap-2">
                                        <p className="text-xs text-[#7E7691]">
                                          {isToday(meeting.startTime)
                                            ? 'Today'
                                            : isTomorrow(meeting.startTime)
                                              ? 'Tomorrow'
                                              : format(meeting.startTime, 'EEE, MMM d')}
                                        </p>
                                        <p className="text-xs font-semibold text-[#1E1A2B] mt-0.5">
                                          {format(meeting.startTime, 'h:mm a')}
                                        </p>
                                      </div>

                                      <div className="min-w-0 flex-1">
                                        <p className="text-[14px] font-medium text-[#1E1A2B] truncate">
                                          {meeting.title}
                                        </p>
                                        <p className="text-xs text-[#7E7691] mt-0.5 truncate flex items-center gap-1.5">
                                          <span className="truncate">
                                            Hosted by {meeting.hostName || 'Host'}
                                            {participantCount > 0 ? ` · ${participantCount} ${participantCount === 1 ? 'participant' : 'participants'}` : ''}
                                          </span>
                                          {isRecurringRule(meeting.recurrence) && (
                                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium shrink-0">
                                              <span>·</span>
                                              <Repeat size={10} />
                                              <span>{getRecurrenceShortLabel(meeting.recurrence)}</span>
                                            </span>
                                          )}
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex items-center justify-end gap-2 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const link = `${window.location.origin}/invite/${meeting.roomId}`;
                                          navigator.clipboard?.writeText(link).catch(() => {});
                                          setCopiedHistoryRoomId(meeting.roomId);
                                          setDashboardToast({ message: 'Invite link copied', type: 'success' });
                                          setTimeout(() => setCopiedHistoryRoomId(prev => prev === meeting.roomId ? null : prev), 2000);
                                        }}
                                        className="w-8 h-8 flex items-center justify-center text-[#7E7691] hover:text-[#5B2E91] hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer"
                                        title="Copy invite link"
                                      >
                                        {isCopied ? <Check size={14} className="text-[#5B2E91]" /> : <Copy size={14} />}
                                      </button>
                                      {!meeting.isKomu && (
                                        <button
                                          type="button"
                                          onClick={() => handleEditMeeting(meeting)}
                                          className="w-8 h-8 flex items-center justify-center text-[#7E7691] hover:text-[#5B2E91] hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer"
                                          title="Edit meeting"
                                        >
                                          <Edit2 size={14} />
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteMeeting(meeting.id)}
                                        className="w-8 h-8 flex items-center justify-center text-[#7E7691] hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors cursor-pointer"
                                        title="Delete meeting"
                                      >
                                        <Trash2 size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => joinMeeting(meeting.roomId)}
                                        className="px-3.5 py-1.5 bg-[#F3EEFC] hover:bg-[#E7DDF9] text-[#5B2E91] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
                                      >
                                        <span>Join</span>
                                        <ArrowRight size={12} />
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {meetingSubTab === 'personal' && (
                  <div className="bg-[#F5F1FC] rounded-3xl p-5 sm:p-8 lg:p-9 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1.5">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-[#5B2E91] text-xs font-medium">
                          Always-on Personal Room
                        </span>
                        <h2 className="font-serif text-2xl sm:text-[28px] font-semibold text-[#1E1A2B]">
                          {user?.displayName ? `${user.displayName.split(' ')[0]}'s Personal Room` : 'Personal Meeting Room'}
                        </h2>
                        <p className="text-xs sm:text-sm text-[#6B637D]">
                          Share your dedicated link for drop-in office hours, quick reviews, and spontaneous calls.
                        </p>
                      </div>
                      <span className="px-3 py-1 rounded-full bg-white border border-[#E5DDF4] text-xs font-mono text-[#5B2E91] max-w-full truncate">
                        {pmiRoomId}
                      </span>
                    </div>

                    <div className="bg-white border border-[#EAE4F5] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <span className="text-xs font-mono text-[#524B63] truncate">{pmiLink}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(pmiLink).catch(() => {});
                            setPmiCopied(true);
                            setDashboardToast({ message: 'Personal Room link copied', type: 'success' });
                            setTimeout(() => setPmiCopied(false), 2000);
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#F5F1FC] hover:bg-[#EBE4F8] text-[#5B2E91] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {pmiCopied ? <Check size={13} /> : <Copy size={13} />}
                          <span>{pmiCopied ? 'Copied' : 'Copy Link'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => joinMeeting(pmiRoomId, true)}
                          className="inline-flex items-center gap-1.5 px-5 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Video size={14} />
                          <span>Start Room</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {meetingSubTab === 'previous' && (
                  <div className="space-y-4">
                    {pastAll.length === 0 ? (
                      <div className="bg-[#F5F1FC] rounded-3xl p-10 text-center space-y-2">
                        <p className="font-serif text-xl font-semibold text-[#1E1A2B]">
                          {isSearching ? `No past meetings matching "${searchQuery}"` : 'No past meetings yet'}
                        </p>
                        <p className="text-xs text-[#6B637D]">
                          Completed rooms will show up here for easy reference or rejoining.
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="divide-y divide-[#F0ECF7] border-t border-b border-[#F0ECF7]">
                          {paginatedPast.map((meeting) => {
                            const recencyMs = getMeetingRecencyMs(meeting);
                            const isCopied = copiedHistoryRoomId === meeting.roomId;
                            return (
                              <div key={meeting.id} id={`meeting-${meeting.id}`} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                                  <div className="w-9 h-9 rounded-full bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0">
                                    <Video size={15} />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="text-[14px] font-medium text-[#1E1A2B] truncate">{meeting.title}</p>
                                    <p className="text-xs text-[#7E7691] truncate tabular-nums mt-0.5">
                                      {formatHistoryTimestamp(recencyMs)} · Host: {meeting.hostName || 'Host'}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center justify-end gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard?.writeText(`${window.location.origin}/meeting/${meeting.roomId}`).catch(() => {});
                                      setCopiedHistoryRoomId(meeting.roomId);
                                      setTimeout(() => setCopiedHistoryRoomId(prev => prev === meeting.roomId ? null : prev), 2000);
                                    }}
                                    className="w-8 h-8 flex items-center justify-center text-[#7E7691] hover:text-[#5B2E91] hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer"
                                    title="Copy room link"
                                  >
                                    {isCopied ? <Check size={14} className="text-[#5B2E91]" /> : <Copy size={14} />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteMeeting(meeting.id)}
                                    className="w-8 h-8 flex items-center justify-center text-[#7E7691] hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors cursor-pointer"
                                    title="Delete meeting"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => joinMeeting(meeting.roomId)}
                                    className="px-3.5 py-1.5 bg-[#F3EEFC] hover:bg-[#E7DDF9] text-[#5B2E91] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1"
                                  >
                                    <span>Rejoin</span>
                                    <ArrowRight size={12} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {!isSearching && totalPastPages > 1 && (
                          <div className="flex items-center justify-between pt-2">
                            <button
                              type="button"
                              disabled={meetingsPage === 1}
                              onClick={() => setMeetingsPage(p => p - 1)}
                              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#524B63] disabled:opacity-30 hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer"
                            >
                              <ChevronLeft size={15} />
                              <span>Previous</span>
                            </button>
                            <span className="text-xs font-medium text-[#8E86A0]">Page {meetingsPage} of {totalPastPages}</span>
                            <button
                              type="button"
                              disabled={meetingsPage === totalPastPages}
                              onClick={() => setMeetingsPage(p => p + 1)}
                              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#5B2E91] disabled:opacity-30 hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer"
                            >
                              <span>Next</span>
                              <ChevronRight size={15} />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {meetingSubTab === 'recordings' && (
                  <div className="space-y-4">
                    {recordings.length === 0 ? (
                      <div className="bg-[#F5F1FC] rounded-3xl p-8 sm:p-10 flex flex-col sm:flex-row items-center justify-between gap-6">
                        <div className="space-y-2 text-center sm:text-left">
                          <h3 className="font-serif text-2xl font-semibold text-[#1E1A2B]">No cloud recordings yet</h3>
                          <p className="text-xs sm:text-sm text-[#6B637D] max-w-md">
                            Recordings captured inside your calls will appear here ready for playback or download.
                          </p>
                        </div>
                        <img
                          src="/illustrations/recordings-headphones.png"
                          alt="No recordings yet"
                          className="w-40 h-auto object-contain select-none"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
                        {recordings.map(rec => (
                          <div key={rec.id} className="bg-white border border-[#ECE8F4] hover:border-[#D7CCE9] p-4 rounded-2xl space-y-3 transition-colors group">
                            <div className="aspect-video bg-[#F5F1FC] rounded-xl flex items-center justify-center relative overflow-hidden p-4">
                              <img
                                src="/illustrations/recordings-headphones.png"
                                alt={rec.title || 'Recording'}
                                className="h-28 w-auto object-contain group-hover:scale-105 transition-transform duration-300"
                              />
                              <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#5B2E91] text-white text-[11px] font-medium">
                                <Play size={10} className="fill-white" />
                                <span>{rec.duration || 'Play'}</span>
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <h4 className="font-medium text-[#1E1A2B] text-sm truncate">{rec.title || 'Meeting Recording'}</h4>
                                <p className="text-xs text-[#7E7691] mt-0.5">
                                  {rec.createdAt?.toDate ? format(rec.createdAt.toDate(), 'MMM d, yyyy · h:mm a') : 'Recently'}
                                </p>
                              </div>
                              {rec.url && (
                                <a
                                  href={rec.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-3 py-1.5 rounded-full bg-[#F3EEFC] hover:bg-[#E7DDF9] text-[#5B2E91] text-xs font-medium shrink-0"
                                >
                                  Open
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
              );
            })()}

            {activeSidebarTab === 'contacts' && (() => {
              const pmiRoomId = user?.uid ? `pmi-${user.uid}` : 'pmi-guest';
              const pmiLink = `${window.location.origin}/meeting/${pmiRoomId}`;
              const firstName = (user?.displayName || 'Your').split(' ')[0];
              const userDomain = (user?.email || '').split('@')[1]?.toLowerCase() || '';
              const publicDomains = new Set(['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'me.com']);
              const isTeamContact = (c: any) => {
                if (c.category === 'team') return true;
                const domain = (c.email || '').split('@')[1]?.toLowerCase() || '';
                return Boolean(userDomain && !publicDomains.has(userDomain) && domain === userDomain);
              };
              const qText = (searchQuery || contactSearchQuery || '').trim().toLowerCase();
              const searchFilteredContacts = contacts.filter(c =>
                !qText ||
                (c.displayName || '').toLowerCase().includes(qText) ||
                (c.email || '').toLowerCase().includes(qText)
              );
              const teamContacts = searchFilteredContacts.filter(isTeamContact);
              const guestContacts = searchFilteredContacts.filter(c => !isTeamContact(c));
              const displayedContacts =
                contactsSubTab === 'team' ? teamContacts :
                contactsSubTab === 'guests' ? guestContacts :
                searchFilteredContacts;
              const activeContact = displayedContacts.find(c => c.id === selectedContactId) || displayedContacts[0] || null;

              const handleRoomPassInvite = async (e: React.FormEvent) => {
                e.preventDefault();
                const targetEmail = roomPassInviteEmail.trim().toLowerCase();
                if (!targetEmail) {
                  setIsAddContactModalOpen(true);
                  return;
                }
                if (!user) {
                  setDashboardToast({ message: 'Sign in with Google to invite contacts', type: 'info' });
                  return;
                }
                try {
                  let displayName = targetEmail.split('@')[0];
                  let photoURL = '';
                  const snap = await getDocs(query(collection(db, 'userProfiles'), where('email', '==', targetEmail)));
                  if (!snap.empty) {
                    const d = snap.docs[0].data();
                    photoURL = getHighResAvatarUrl(d.photoURL || '');
                    displayName = d.displayName || displayName;
                  }
                  const created = await addDoc(collection(db, 'contacts'), {
                    displayName,
                    email: targetEmail,
                    photoURL,
                    ownerId: user.uid,
                    createdAt: Timestamp.now(),
                  });
                  setSelectedContactId(created.id);
                  await sendMeetingInviteToEmails(
                    { id: pmiRoomId, roomId: pmiRoomId, title: `${user.displayName || 'Personal'} Room`, hostName: user.displayName || 'Host' },
                    [targetEmail]
                  );
                  setRoomPassInviteEmail('');
                  setDashboardToast({ message: `Added & invited ${targetEmail} to your circle`, type: 'success' });
                } catch {
                  setDashboardToast({ message: 'Could not send invite right now', type: 'error' });
                }
              };

              return (
              <div className="space-y-6">
                {contacts.length === 0 ? (
                  <>
                    <div className="border-b border-[#F0ECF7] pb-5">
                      <h2 className="font-serif text-[28px] sm:text-[32px] font-normal text-[#1E1A2B] tracking-[-0.02em] leading-tight">
                        Contacts
                      </h2>
                      <p className="text-[13px] text-[#7E7691] mt-1">
                        Keep your frequent collaborators, guests, and teams one click away from a call.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-start pt-2">
                      {/* Left Column: Editorial Illustration + Actions */}
                      <div className="lg:col-span-6 space-y-5">
                        <div className="pt-1 flex justify-center lg:justify-start">
                          <img
                            src="/illustrations/contacts-plane.png"
                            alt="Build your call circle"
                            loading="eager"
                            decoding="async"
                            className="w-[180px] sm:w-[235px] h-auto object-contain select-none"
                          />
                        </div>
                        <div className="space-y-2.5">
                          <h3 className="font-serif text-[24px] sm:text-[26px] font-normal text-[#1E1A2B] tracking-[-0.015em] leading-snug">
                            Build your call circle
                          </h3>
                          <p className="text-[13px] text-[#6B637D] leading-relaxed max-w-md">
                            Invite collaborators directly or sync an existing address book to start instant calls and share notes.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={handleSyncGoogleContacts}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#EFEAF9] hover:bg-[#E5DCF6] text-[12px] sm:text-[13px] font-medium text-[#5B2E91] transition-colors cursor-pointer"
                          >
                            <Users size={14} />
                            <span>Sync Google Contacts</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsImportContactsModalOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[12px] sm:text-[13px] font-medium text-[#524B63] transition-colors cursor-pointer"
                          >
                            <FolderUp size={14} />
                            <span>Import CSV</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setIsAddContactModalOpen(true)}
                            className="inline-flex items-center gap-1 px-3 py-2 text-[12px] sm:text-[13px] font-medium text-[#6B637D] hover:text-[#1E1A2B] transition-colors cursor-pointer"
                          >
                            <Plus size={14} />
                            <span>Add manually</span>
                          </button>
                        </div>
                      </div>

                      {/* Right Column: Room Pass Lavender Card */}
                      <div className="lg:col-span-6">
                        <div className="bg-[#F5F1FC] rounded-[22px] p-5 sm:p-6 space-y-5 border border-[#ECE5F8]">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-full overflow-hidden bg-[#E7DFF7] text-[#5B2E91] font-semibold flex items-center justify-center shrink-0">
                                {user?.photoURL ? (
                                  <img src={getHighResAvatarUrl(user.photoURL)} alt={user.displayName || 'User'} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                ) : (
                                  <span>{firstName.charAt(0).toUpperCase()}</span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <h4 className="font-serif text-[17px] text-[#1E1A2B] truncate">
                                  {firstName}'s Room Pass
                                </h4>
                                <p className="text-xs text-[#6B637D] flex items-center gap-1.5 mt-0.5">
                                  <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                                  <span>Ready for instant calls</span>
                                </p>
                              </div>
                            </div>
                            <span className="px-3 py-1 bg-white text-[#5B2E91] border border-[#E6DDF5] rounded-full text-[11px] font-medium shrink-0">
                              Open
                            </span>
                          </div>

                          <form onSubmit={handleRoomPassInvite} className="bg-white rounded-2xl p-4 border border-[#EBE4F6] space-y-2.5">
                            <label className="block text-xs font-medium text-[#524B63]">
                              Send your first invite
                            </label>
                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                              <input
                                type="email"
                                placeholder="teammate@studio.co"
                                value={roomPassInviteEmail}
                                onChange={(e) => setRoomPassInviteEmail(e.target.value)}
                                className="flex-1 min-w-0 px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] outline-none focus:bg-white focus:border-[#5B2E91]/40"
                              />
                              <button
                                type="submit"
                                className="px-4 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
                              >
                                <UserPlus size={13} />
                                <span>Invite a Contact</span>
                              </button>
                            </div>
                          </form>

                          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                            <div className="min-w-0">
                              <p className="text-[11px] text-[#7E7691]">Or share your personal room link</p>
                              <p className="text-xs font-mono text-[#1E1A2B] font-medium truncate mt-0.5">
                                {pmiLink.replace(/^https?:\/\//, '')}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(pmiLink).catch(() => {});
                                setPmiCopied(true);
                                setTimeout(() => setPmiCopied(false), 2000);
                                setDashboardToast({ message: 'Personal room link copied', type: 'success' });
                              }}
                              className="px-3.5 py-2 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {pmiCopied ? <Check size={13} className="text-[#5B2E91]" /> : <Copy size={13} />}
                              <span>{pmiCopied ? 'Copied' : 'Copy Link'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="border-b border-[#F0ECF7] pb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h2 className="font-serif text-[28px] sm:text-[32px] font-normal text-[#1E1A2B] tracking-[-0.02em] leading-tight">
                          Contacts
                        </h2>
                        <p className="text-[13px] text-[#7E7691] mt-1">
                          Your frequent collaborators, external guests, and instant call circle.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleSyncGoogleContacts}
                          className="px-3.5 py-2 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#524B63] rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <RefreshCw size={13} />
                          <span>Sync Google</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsImportContactsModalOpen(true)}
                          className="px-3.5 py-2 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#524B63] rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <FolderUp size={13} />
                          <span>Import</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsAddContactModalOpen(true)}
                          className="px-4 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <UserPlus size={14} />
                          <span>Add Contact</span>
                        </button>
                      </div>
                    </div>

                    {/* Filter Pills */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setContactsSubTab('all')}
                        className={cn(
                          "px-3.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                          contactsSubTab === 'all' ? "bg-[#EFEAF9] text-[#5B2E91] font-medium" : "text-[#6B637D] hover:text-[#1E1A2B]"
                        )}
                      >
                        All ({searchFilteredContacts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setContactsSubTab('team')}
                        className={cn(
                          "px-3.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                          contactsSubTab === 'team' ? "bg-[#EFEAF9] text-[#5B2E91] font-medium" : "text-[#6B637D] hover:text-[#1E1A2B]"
                        )}
                      >
                        Team ({teamContacts.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setContactsSubTab('guests')}
                        className={cn(
                          "px-3.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                          contactsSubTab === 'guests' ? "bg-[#EFEAF9] text-[#5B2E91] font-medium" : "text-[#6B637D] hover:text-[#1E1A2B]"
                        )}
                      >
                        Guests ({guestContacts.length})
                      </button>
                    </div>

                    {/* Master-Detail Directory */}
                    {displayedContacts.length === 0 ? (
                      <div className="py-12 text-center border border-[#F0ECF7] rounded-2xl">
                        <p className="text-sm font-medium text-[#1E1A2B]">No matching contacts</p>
                        <p className="text-xs text-[#7E7691] mt-1">Try switching filter tabs or clearing your search.</p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-start">
                        {/* Left 5-col Contact List */}
                        <div className={cn(
                          "lg:col-span-5 divide-y divide-[#F0ECF7]",
                          mobileShowContactDetail && "hidden lg:block"
                        )}>
                          {displayedContacts.map((contact) => {
                            const emailKey = (contact.email || '').trim().toLowerCase();
                            const presence = contactStatuses[emailKey];
                            const presenceMeta = getPresenceMeta(presence?.status, presence?.isOnline, presence?.lastSeen, presence?.inMeetingHeartbeat);
                            const isSelected = activeContact?.id === contact.id;
                            return (
                              <button
                                key={contact.id}
                                type="button"
                                onClick={() => {
                                  setSelectedContactId(contact.id);
                                  setMobileShowContactDetail(true);
                                }}
                                className={cn(
                                  "w-full text-left px-3.5 py-3.5 flex items-center gap-3.5 transition-colors cursor-pointer",
                                  isSelected ? "bg-[#F5F1FC] rounded-2xl border-transparent" : "hover:bg-[#FAF8FD]"
                                )}
                              >
                                <div className="w-10 h-10 rounded-full relative bg-[#EFEAF9] text-[#5B2E91] shrink-0 flex items-center justify-center font-medium text-xs">
                                  <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
                                    {contact.photoURL ? (
                                      <img src={getHighResAvatarUrl(contact.photoURL)} alt={contact.displayName} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                    ) : (
                                      <span>{(contact.displayName || contact.email || 'U').charAt(0).toUpperCase()}</span>
                                    )}
                                  </div>
                                  <span className={cn("absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-white", presenceMeta.dotClass)} />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-[13px] font-semibold text-[#1E1A2B] truncate">
                                    {contact.displayName || contact.email}
                                  </p>
                                  <p className="text-xs text-[#7E7691] truncate mt-0.5">
                                    {contact.role || contact.email}
                                  </p>
                                </div>
                                {isSelected && <ArrowRight size={15} className="text-[#5B2E91] shrink-0" />}
                              </button>
                            );
                          })}
                        </div>

                        {/* Right 7-col Selected Detail Card */}
                        {activeContact && (() => {
                          const emailKey = (activeContact.email || '').trim().toLowerCase();
                          const presence = contactStatuses[emailKey];
                          const presenceMeta = getPresenceMeta(presence?.status, presence?.isOnline, presence?.lastSeen, presence?.inMeetingHeartbeat);
                          const displayName = activeContact.displayName || activeContact.email || 'Contact';
                          const relatedNotesCount = notes.filter(n =>
                            (n.body || '').toLowerCase().includes(displayName.toLowerCase()) ||
                            (activeContact.email && (n.body || '').toLowerCase().includes(activeContact.email.toLowerCase()))
                          ).length;
                          const relatedMeeting = meetings.find(m =>
                            (m.hostName || '').toLowerCase().includes(displayName.toLowerCase()) ||
                            (Array.isArray(m.acceptedNames) && m.acceptedNames.some((n: string) => n.toLowerCase().includes(displayName.toLowerCase()))) ||
                            (activeContact.email && Array.isArray(m.invitedEmails) && m.invitedEmails.includes(activeContact.email))
                          );

                          return (
                            <div className={cn(
                              "lg:col-span-7 bg-[#F5F1FC] rounded-[22px] p-5 sm:p-7 space-y-6 border border-[#ECE5F8]",
                              !mobileShowContactDetail && "hidden lg:block"
                            )}>
                              <button
                                type="button"
                                onClick={() => setMobileShowContactDetail(false)}
                                className="lg:hidden inline-flex items-center gap-1.5 text-xs font-medium text-[#5B2E91] cursor-pointer"
                              >
                                <ArrowLeft size={14} />
                                <span>All contacts</span>
                              </button>

                              <div className="flex flex-wrap items-start justify-between gap-4">
                                <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
                                  <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full overflow-hidden bg-[#E5DCF6] text-[#5B2E91] font-semibold flex items-center justify-center text-base shrink-0">
                                    {activeContact.photoURL ? (
                                      <img src={getHighResAvatarUrl(activeContact.photoURL)} alt={displayName} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                    ) : (
                                      <span>{displayName.charAt(0).toUpperCase()}</span>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <h3 className="font-serif text-[20px] sm:text-[24px] font-normal text-[#1E1A2B] leading-tight truncate">
                                      {displayName}
                                    </h3>
                                    <p className="text-xs text-[#6B637D] mt-0.5 truncate">
                                      {activeContact.role || activeContact.email}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="px-3 py-1 bg-[#EFEAF9] text-[#5B2E91] border border-[#E2D8F4] rounded-full text-[11px] font-medium">
                                    {presenceMeta.label}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setContactToDelete(activeContact)}
                                    title="Remove contact"
                                    className="p-1.5 text-[#8E86A0] hover:text-rose-600 hover:bg-white rounded-full transition-colors cursor-pointer"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </div>

                              <div className="divide-y divide-[#E7E0F4] border-y border-[#E7E0F4] text-xs">
                                <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-4">
                                  <span className="text-[#7E7691]">Email</span>
                                  <span className="text-[#1E1A2B] font-medium truncate">{activeContact.email}</span>
                                </div>
                                <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-4">
                                  <span className="text-[#7E7691]">Availability</span>
                                  <span className="inline-flex items-center gap-1.5 text-[#1E1A2B] font-medium">
                                    <span className={cn("w-2 h-2 rounded-full", presenceMeta.dotClass)} />
                                    <span>{presenceMeta.label}</span>
                                  </span>
                                </div>
                                <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-4">
                                  <span className="text-[#7E7691]">Shared Notes</span>
                                  <span className="text-[#1E1A2B] font-medium">
                                    {relatedNotesCount} {relatedNotesCount === 1 ? 'note' : 'notes'}
                                  </span>
                                </div>
                                <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-4">
                                  <span className="text-[#7E7691]">Next / Last Call</span>
                                  <span className="text-[#1E1A2B] font-medium truncate">
                                    {relatedMeeting
                                      ? `${relatedMeeting.title} · ${format(relatedMeeting.startTime, 'MMM d, h:mm a')}`
                                      : 'No recorded session yet'}
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-3 pt-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const roomId = Math.random().toString(36).substring(2, 11);
                                    issueRoomCreatorToken(roomId);
                                    if (activeContact.email) {
                                      void sendMeetingInviteToEmails(
                                        { id: roomId, roomId, title: `Instant Call with ${displayName}`, hostName: user?.displayName || 'Host' },
                                        [activeContact.email]
                                      );
                                    }
                                    await joinMeeting(roomId, true);
                                  }}
                                  className="flex-1 min-w-[160px] py-2.5 px-5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                                >
                                  <Video size={14} />
                                  <span>Start Instant Call</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setNewMeeting(prev => ({
                                      ...prev,
                                      title: `Sync with ${displayName.split(' ')[0]}`,
                                      invitedEmails: activeContact.email || '',
                                      waitingRoom: settings.requireWaitingRoom === true,
                                    }));
                                    setIsScheduling(true);
                                  }}
                                  className="py-2.5 px-5 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                                >
                                  <CalendarIcon size={14} />
                                  <span>Schedule</span>
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </>
                )}
              </div>
              );
            })()}

            {activeSidebarTab === 'notes' && (() => {
              const isCallNote = (n: any) => Boolean(n.title?.includes('Transcript') || n.type === 'transcript' || n.type === 'call' || n.sourceTitle || n.roomId);
              const qText = (searchQuery || '').trim().toLowerCase();
              const matchingNotes = notes.filter(n =>
                !qText ||
                (n.title || '').toLowerCase().includes(qText) ||
                (n.body || '').toLowerCase().includes(qText) ||
                (n.sourceTitle || '').toLowerCase().includes(qText)
              );
              const fromCallsCount = matchingNotes.filter(isCallNote).length;
              const personalCount = matchingNotes.filter(n => !isCallNote(n)).length;
              const filteredNotes = matchingNotes.filter(n => {
                if (notesFilter === 'transcripts') return isCallNote(n);
                if (notesFilter === 'notes') return !isCallNote(n);
                return true;
              });
              const todayNotes = filteredNotes.filter(n => {
                const d = n.updatedAt?.toDate ? n.updatedAt.toDate() : n.createdAt?.toDate ? n.createdAt.toDate() : new Date();
                return isToday(d);
              });
              const earlierNotes = filteredNotes.filter(n => {
                const d = n.updatedAt?.toDate ? n.updatedAt.toDate() : n.createdAt?.toDate ? n.createdAt.toDate() : new Date();
                return !isToday(d);
              });
              const activeNote = filteredNotes.find(n => n.id === selectedNoteId) || filteredNotes[0] || null;

              const openStructuredFormat = async (title: string, body: string, sourceTitle: string, takeaways: string[]) => {
                await handleCreateNoteEntry({
                  title,
                  body,
                  sourceTitle,
                  type: 'note',
                  takeaways: takeaways.map((t, idx) => ({ id: `tk-${Date.now()}-${idx}`, text: t, done: false })),
                });
              };

              return (
              <div className="space-y-6">
                {notes.length === 0 && savedWhiteboards.length === 0 ? (
                  <>
                    <div className="border-b border-[#F0ECF7] pb-4">
                      <h2 className="font-serif text-[28px] sm:text-[32px] font-normal text-[#1E1A2B] tracking-[-0.02em] leading-tight">
                        Notes
                      </h2>
                    </div>

                    {/* Blank Daybook Hero Split */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center py-2">
                      <div className="lg:col-span-6 space-y-4">
                        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#5B2E91] block">
                          Blank Daybook
                        </span>
                        <h3 className="font-serif text-[26px] sm:text-[30px] font-normal text-[#1E1A2B] tracking-[-0.015em] leading-tight">
                          Start with a single thought
                        </h3>
                        <p className="text-[13px] text-[#6B637D] leading-relaxed">
                          Jot something down right here, or pick a prompt below to open your first page.
                        </p>

                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            await handleCreateNoteEntry({
                              title: blankNoteTitle || 'Untitled spark',
                              body: blankNoteBody,
                              sourceTitle: 'Personal Spark',
                              type: 'note',
                            });
                            setBlankNoteTitle('');
                            setBlankNoteBody('');
                          }}
                          className="bg-[#F5F1FC] rounded-[20px] p-5 space-y-3.5 border border-[#ECE5F8]"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <input
                              type="text"
                              placeholder="Untitled spark..."
                              value={blankNoteTitle}
                              onChange={(e) => setBlankNoteTitle(e.target.value)}
                              className="flex-1 min-w-0 font-serif text-lg text-[#1E1A2B] placeholder:text-[#9C93AE] bg-transparent outline-none"
                            />
                            <span className="text-[11px] font-mono text-[#7E7691] shrink-0">Draft</span>
                          </div>
                          <textarea
                            rows={3}
                            placeholder="Write a quick takeaway, question for your next call, or raw idea..."
                            value={blankNoteBody}
                            onChange={(e) => setBlankNoteBody(e.target.value)}
                            className="w-full bg-transparent text-[13px] text-[#352F47] placeholder:text-[#9C93AE] outline-none resize-none leading-relaxed"
                          />
                          <div className="pt-2 border-t border-[#E8E0F5] space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                              {[
                                { label: 'Weekly Sync', title: 'Weekly Sync Notes', body: 'Agenda:\n- Progress updates\n- Open blockers\n- Next priorities' },
                                { label: 'Design Spark', title: 'Design Spark', body: 'Idea:\nWhat should feel simpler or calmer in the next release?' },
                                { label: 'Decision Log', title: 'Decision Log', body: 'Decision:\nContext:\nOwners:' },
                              ].map((tpl) => (
                                <button
                                  key={tpl.label}
                                  type="button"
                                  onClick={() => {
                                    setBlankNoteTitle(tpl.title);
                                    setBlankNoteBody(tpl.body);
                                  }}
                                  className="px-3 py-1 bg-white hover:bg-[#EFEAF9] border border-[#E5DDF4] text-[#524B63] rounded-full text-[11px] font-medium transition-colors cursor-pointer"
                                >
                                  {tpl.label}
                                </button>
                              ))}
                            </div>
                            <div>
                              <button
                                type="submit"
                                className="px-5 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Edit2 size={13} />
                                <span>Create First Note</span>
                              </button>
                            </div>
                          </div>
                        </form>
                      </div>

                      <div className="lg:col-span-6 flex flex-col items-center text-center space-y-3">
                        <img
                          src="/illustrations/notes-writer.png"
                          alt="Start your notes daybook"
                          loading="eager"
                          decoding="async"
                          className="w-[200px] sm:w-[260px] h-auto object-contain select-none"
                        />
                        <p className="text-xs text-[#7E7691] max-w-xs leading-relaxed">
                          Notes stay linked to their meetings and can be promoted straight to your Canvas Board.
                        </p>
                      </div>
                    </div>

                    {/* Structured Formats Row */}
                    <div className="border-t border-[#F0ECF7] pt-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <h3 className="font-serif text-[19px] text-[#1E1A2B] font-normal">Or open a structured format</h3>
                        <span className="text-xs font-mono text-[#988FA9]">3 formats</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 md:gap-6">
                        <button
                          type="button"
                          onClick={() => openStructuredFormat(
                            'Weekly Sync',
                            'Structured agenda, blockers, and assigned follow-ups for our recurring team call.',
                            'Weekly Sync',
                            ['Review active blockers', 'Confirm owners for week goals']
                          )}
                          className="text-left group space-y-1.5 cursor-pointer p-4 rounded-2xl bg-[#FAF8FD] border border-[#F0ECF7] md:bg-transparent md:border-0 md:p-0"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#5B2E91]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#5B2E91]" />
                              Meeting
                            </span>
                            <ArrowRight size={13} className="text-[#988FA9] group-hover:translate-x-0.5 transition-transform" />
                          </div>
                          <h4 className="font-serif text-base text-[#1E1A2B]">Weekly Sync</h4>
                          <p className="text-xs text-[#6B637D] leading-relaxed">
                            Structured agenda, blockers, and assigned follow-ups for recurring team calls.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => openStructuredFormat(
                            'Brainstorm Spark',
                            'Capture raw ideas during open workshops and push winners straight to Canvas.',
                            'Personal Spark',
                            ['Capture top 3 unvetted ideas', 'Promote strongest concept to Canvas']
                          )}
                          className="text-left group space-y-1.5 cursor-pointer p-4 rounded-2xl bg-[#FAF8FD] border border-[#F0ECF7] md:bg-transparent md:border-0 md:p-0"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#6B637D]">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                              Creative
                            </span>
                            <ArrowRight size={13} className="text-[#988FA9] group-hover:translate-x-0.5 transition-transform" />
                          </div>
                          <h4 className="font-serif text-base text-[#1E1A2B]">Brainstorm Spark</h4>
                          <p className="text-xs text-[#6B637D] leading-relaxed">
                            Capture raw ideas during open workshops and push winners straight to Canvas.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => openStructuredFormat(
                            'Decision Log',
                            'Record final agreements, trade-offs, and sign-off owners after key reviews.',
                            'Decision Log',
                            ['Summarize chosen direction', 'Confirm sign-off owner']
                          )}
                          className="text-left group space-y-1.5 cursor-pointer p-4 rounded-2xl bg-[#FAF8FD] border border-[#F0ECF7] md:bg-transparent md:border-0 md:p-0"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#524B63]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#4B247A]" />
                              Outcome
                            </span>
                            <ArrowRight size={13} className="text-[#988FA9] group-hover:translate-x-0.5 transition-transform" />
                          </div>
                          <h4 className="font-serif text-base text-[#1E1A2B]">Decision Log</h4>
                          <p className="text-xs text-[#6B637D] leading-relaxed">
                            Record final agreements, trade-offs, and sign-off owners after key reviews.
                          </p>
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="border-b border-[#F0ECF7] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <h2 className="font-serif text-[28px] sm:text-[32px] font-normal text-[#1E1A2B] tracking-[-0.02em] leading-tight">
                        Notes
                      </h2>
                      <button
                        type="button"
                        onClick={() => setIsNewNoteModalOpen(true)}
                        className="px-4 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
                      >
                        <Edit2 size={13} />
                        <span>New Note</span>
                      </button>
                    </div>

                    {/* Filter Pills */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setNotesFilter('all')}
                        className={cn(
                          "px-3.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                          notesFilter === 'all' ? "bg-[#EFEAF9] text-[#5B2E91] font-medium" : "text-[#6B637D] hover:text-[#1E1A2B]"
                        )}
                      >
                        All ({matchingNotes.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotesFilter('transcripts')}
                        className={cn(
                          "px-3.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                          notesFilter === 'transcripts' ? "bg-[#EFEAF9] text-[#5B2E91] font-medium" : "text-[#6B637D] hover:text-[#1E1A2B]"
                        )}
                      >
                        From Calls ({fromCallsCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNotesFilter('notes')}
                        className={cn(
                          "px-3.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                          notesFilter === 'notes' ? "bg-[#EFEAF9] text-[#5B2E91] font-medium" : "text-[#6B637D] hover:text-[#1E1A2B]"
                        )}
                      >
                        Personal ({personalCount})
                      </button>
                      {savedWhiteboards.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setNotesFilter('whiteboards')}
                          className={cn(
                            "px-3.5 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                            notesFilter === 'whiteboards' ? "bg-[#EFEAF9] text-[#5B2E91] font-medium" : "text-[#6B637D] hover:text-[#1E1A2B]"
                          )}
                        >
                          Whiteboards ({savedWhiteboards.length})
                        </button>
                      )}
                    </div>

                    {notesFilter === 'whiteboards' ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                        {savedWhiteboards.map((wb) => (
                          <div
                            key={wb.id}
                            onClick={() => setViewingWhiteboard(wb)}
                            className="bg-white p-4 rounded-2xl hover:border-[#DCD3ED] transition-all cursor-pointer flex flex-col justify-between space-y-3 border border-[#ECE8F4] group"
                          >
                            <div className="aspect-video w-full rounded-xl overflow-hidden bg-[#F7F5FA] border border-[#F0ECF7]">
                              {wb.thumbnailDataUrl ? (
                                <img src={wb.thumbnailDataUrl} alt={wb.meetingTitle} className="w-full h-full object-contain bg-white" />
                              ) : (
                                <WhiteboardPreviewCanvas shapes={wb.shapes} width={480} height={270} className="w-full h-full object-contain bg-white" />
                              )}
                            </div>
                            <div className="space-y-1">
                              <h4 className="font-medium text-[#1E1A2B] text-sm line-clamp-1 group-hover:text-[#5B2E91] transition-colors">
                                {wb.meetingTitle || `Room ${wb.roomId}`}
                              </h4>
                              <div className="flex items-center justify-between text-[11px] text-[#7E7691]">
                                <span>{wb.updatedAtMs ? format(new Date(wb.updatedAtMs), 'MMM d, yyyy') : 'Recently'} · {wb.shapes.length} strokes</span>
                                <span className="text-[#5B2E91] font-medium">Open →</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-start">
                        {/* Left 5-col Timeline Rail */}
                        <div className={cn("lg:col-span-5", mobileShowNoteDetail && "hidden lg:block")}>
                          <div className="border-l border-[#EAE4F4] pl-4 sm:pl-5 ml-2 space-y-6">
                            {todayNotes.length > 0 && (
                              <div className="space-y-3">
                                <span className="text-[11px] font-medium text-[#7E7691] block">Today</span>
                                {todayNotes.map((note) => {
                                  const isSelected = activeNote?.id === note.id;
                                  const noteDate = note.updatedAt?.toDate ? note.updatedAt.toDate() : note.createdAt?.toDate ? note.createdAt.toDate() : new Date();
                                  const sourceLabel = note.sourceTitle || (isCallNote(note) ? 'Meeting Transcript' : 'Personal Spark');
                                  return (
                                    <div key={note.id} className="relative">
                                      <span className={cn(
                                        "w-2.5 h-2.5 rounded-full absolute -left-[21px] sm:-left-[25px] top-4 ring-4 ring-white",
                                        isSelected ? "bg-[#5B2E91]" : "bg-[#D6CEE7]"
                                      )} />
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setSelectedNoteId(note.id);
                                            setIsInlineEditingNoteBody(false);
                                            setMobileShowNoteDetail(true);
                                          }}
                                          className={cn(
                                            "w-full text-left p-4 rounded-2xl border transition-all cursor-pointer",
                                            isSelected ? "bg-[#F5F1FC] border-[#DED2F5]" : "bg-white border-[#F0ECF7] hover:border-[#DCD3ED]"
                                          )}
                                        >
                                          <div className="flex items-center justify-between gap-2 text-[11px]">
                                            <span className="font-medium text-[#5B2E91] truncate">{sourceLabel}</span>
                                            <span className="text-[#988FA9] tabular-nums shrink-0">{format(noteDate, 'h:mm a')}</span>
                                          </div>
                                          <h4 className="text-[13px] font-semibold text-[#1E1A2B] mt-1 line-clamp-2">
                                            {note.title || 'Untitled Note'}
                                          </h4>
                                          <p className="text-xs text-[#6B637D] mt-1 line-clamp-2 leading-relaxed">
                                            {stripMarkdownForPreview(note.body || '') || 'No content recorded yet.'}
                                          </p>
                                        </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {earlierNotes.length > 0 && (
                              <div className="space-y-3">
                                <span className="text-[11px] font-medium text-[#7E7691] block">Earlier</span>
                                {earlierNotes.map((note) => {
                                  const isSelected = activeNote?.id === note.id;
                                  const noteDate = note.updatedAt?.toDate ? note.updatedAt.toDate() : note.createdAt?.toDate ? note.createdAt.toDate() : new Date();
                                  const sourceLabel = note.sourceTitle || (isCallNote(note) ? 'Meeting Transcript' : 'Personal Spark');
                                  return (
                                    <div key={note.id} className="relative">
                                      <span className={cn(
                                        "w-2.5 h-2.5 rounded-full absolute -left-[21px] sm:-left-[25px] top-4 ring-4 ring-white",
                                        isSelected ? "bg-[#5B2E91]" : "bg-[#D6CEE7]"
                                      )} />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedNoteId(note.id);
                                          setIsInlineEditingNoteBody(false);
                                          setMobileShowNoteDetail(true);
                                        }}
                                        className={cn(
                                          "w-full text-left p-4 rounded-2xl border transition-all cursor-pointer",
                                          isSelected ? "bg-[#F5F1FC] border-[#DED2F5]" : "bg-white border-[#F0ECF7] hover:border-[#DCD3ED]"
                                        )}
                                      >
                                        <div className="flex items-center justify-between gap-2 text-[11px]">
                                          <span className="font-medium text-[#5B2E91] truncate">{sourceLabel}</span>
                                          <span className="text-[#988FA9] tabular-nums shrink-0">{format(noteDate, 'MMM d · h:mm a')}</span>
                                        </div>
                                        <h4 className="text-[13px] font-semibold text-[#1E1A2B] mt-1 line-clamp-2">
                                          {note.title || 'Untitled Note'}
                                        </h4>
                                        <p className="text-xs text-[#6B637D] mt-1 line-clamp-2 leading-relaxed">
                                          {stripMarkdownForPreview(note.body || '') || 'No content recorded yet.'}
                                        </p>
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {filteredNotes.length === 0 && (
                              <div className="py-8 text-xs text-[#7E7691]">
                                No notes in this view yet.
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right 7-col Active Note Detail Card */}
                        {activeNote && (() => {
                          const noteDate = activeNote.updatedAt?.toDate ? activeNote.updatedAt.toDate() : activeNote.createdAt?.toDate ? activeNote.createdAt.toDate() : new Date();
                          const sourceBadge = `${activeNote.sourceTitle || (isCallNote(activeNote) ? 'From Call' : 'Personal Spark')} · ${format(noteDate, 'h:mm a')}`;
                          const takeaways: Array<{ id: string; text: string; done: boolean }> = Array.isArray(activeNote.takeaways) ? activeNote.takeaways : [];
                          const doneCount = takeaways.filter(t => t.done).length;

                          return (
                            <div className={cn(
                              "lg:col-span-7 bg-white border border-[#ECE8F4] rounded-[22px] p-5 sm:p-7 space-y-5",
                              !mobileShowNoteDetail && "hidden lg:block"
                            )}>
                              <button
                                type="button"
                                onClick={() => setMobileShowNoteDetail(false)}
                                className="lg:hidden inline-flex items-center gap-1.5 text-xs font-medium text-[#5B2E91] cursor-pointer"
                              >
                                <ArrowLeft size={14} />
                                <span>All notes</span>
                              </button>

                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <span className="px-3 py-1 bg-[#F3EEFC] text-[#5B2E91] rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 self-start sm:self-auto max-w-full truncate">
                                  <Video size={12} className="shrink-0" />
                                  <span className="truncate">{sourceBadge}</span>
                                </span>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setIsInlineEditingNoteBody((prev) => !prev)}
                                    className="text-xs text-[#7E7691] hover:text-[#1E1A2B] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  >
                                    {isInlineEditingNoteBody ? <Eye size={12} /> : <Edit2 size={12} />}
                                    <span>{isInlineEditingNoteBody ? 'Preview' : 'Edit'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShareModalPayload({
                                        kind: 'note',
                                        title: activeNote.title || 'Shared Note',
                                        content: activeNote.body || '',
                                        items: extractActionsFromNoteOrCards({
                                          text: activeNote.body || '',
                                          existingTakeaways: takeaways,
                                        }),
                                        sourceNoteId: activeNote.id,
                                        roomId: activeNote.roomId || null,
                                      })
                                    }
                                    className="px-3 py-1.5 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Share2 size={12} className="text-[#5B2E91]" />
                                    <span>Share Note</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShareModalPayload({
                                        kind: 'actions',
                                        title: `${activeNote.title || 'Note'} Actions`,
                                        content: activeNote.body || '',
                                        items: extractActionsFromNoteOrCards({
                                          text: activeNote.body || '',
                                          existingTakeaways: takeaways,
                                        }),
                                        sourceNoteId: activeNote.id,
                                        roomId: activeNote.roomId || null,
                                      })
                                    }
                                    className="px-3 py-1.5 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Send size={12} className="text-[#5B2E91]" />
                                    <span>Share Actions</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSendNoteToCanvas(activeNote)}
                                    className="px-3 py-1.5 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Layers size={12} className="text-[#5B2E91]" />
                                    <span>Send to Canvas</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => downloadStyledTranscript({
                                      title: activeNote.title || 'Forum Note',
                                      roomId: activeNote.roomId,
                                      rawBody: activeNote.body || '',
                                      fileNameBase: activeNote.title || 'Forum_Note',
                                    })}
                                    title="Download transcript / note"
                                    className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full cursor-pointer"
                                  >
                                    <Download size={13} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteNote(activeNote.id)}
                                    title="Delete note"
                                    className="p-1.5 text-[#988FA9] hover:text-rose-600 hover:bg-rose-50 rounded-full cursor-pointer"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </div>

                              {isInlineEditingNoteBody ? (
                                <input
                                  key={`${activeNote.id}-title`}
                                  type="text"
                                  defaultValue={activeNote.title || ''}
                                  placeholder="Untitled Note"
                                  onBlur={(e) => {
                                    const nextTitle = e.target.value.trim();
                                    if (nextTitle && nextTitle !== activeNote.title) {
                                      void handleInlinePatchNote(activeNote.id, { title: nextTitle });
                                    }
                                  }}
                                  className="w-full font-serif text-[22px] sm:text-[26px] font-normal text-[#1E1A2B] tracking-[-0.015em] bg-transparent outline-none"
                                />
                              ) : (
                                <h3
                                  onClick={() => setIsInlineEditingNoteBody(true)}
                                  className="font-serif text-[22px] sm:text-[26px] font-normal text-[#1E1A2B] tracking-[-0.015em] leading-snug break-words cursor-text"
                                >
                                  {activeNote.title || 'Untitled Note'}
                                </h3>
                              )}

                              {isInlineEditingNoteBody ? (
                                <textarea
                                  key={`${activeNote.id}-body`}
                                  autoFocus
                                  rows={10}
                                  defaultValue={activeNote.body || ''}
                                  placeholder="Capture call notes, insights, or next steps..."
                                  onBlur={(e) => {
                                    if (e.target.value !== (activeNote.body || '')) {
                                      void handleInlinePatchNote(activeNote.id, { body: e.target.value });
                                    }
                                  }}
                                  className="w-full text-[13px] text-[#524B63] leading-relaxed bg-[#FAF8FD] p-3.5 rounded-xl border border-[#EAE5F3] outline-none resize-y focus:ring-1 focus:ring-[#5B2E91]/30"
                                />
                              ) : (
                                <div
                                  onClick={() => setIsInlineEditingNoteBody(true)}
                                  title="Click to edit note"
                                  className="cursor-text rounded-xl transition-colors"
                                >
                                  {activeNote.body?.trim() ? (
                                    <FormattedMarkdown content={activeNote.body} theme="light" />
                                  ) : (
                                    <p className="text-[13px] text-[#988FA9]">
                                      Click to add notes, insights, or next steps…
                                    </p>
                                  )}
                                </div>
                              )}

                              <div className="border border-[#F0ECF7] rounded-2xl p-4 sm:p-5 space-y-3">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-semibold text-[#1E1A2B]">Key Takeaways</span>
                                  <span className="text-[#988FA9] tabular-nums">{doneCount}/{takeaways.length}</span>
                                </div>

                                <div className="space-y-2.5">
                                  {takeaways.map((tk) => (
                                    <div key={tk.id} className="flex items-center justify-between gap-2 group">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextList = takeaways.map(item =>
                                            item.id === tk.id ? { ...item, done: !item.done } : item
                                          );
                                          void handleInlinePatchNote(activeNote.id, { takeaways: nextList });
                                        }}
                                        className="flex items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                                      >
                                        <span className={cn(
                                          "w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-colors",
                                          tk.done ? "bg-[#5B2E91] text-white" : "border border-[#D5CDE5] bg-white"
                                        )}>
                                          {tk.done && <Check size={10} />}
                                        </span>
                                        <span className={cn(
                                          "text-xs truncate",
                                          tk.done ? "line-through text-[#988FA9]" : "text-[#1E1A2B]"
                                        )}>
                                          {tk.text}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const nextList = takeaways.filter(item => item.id !== tk.id);
                                          void handleInlinePatchNote(activeNote.id, { takeaways: nextList });
                                        }}
                                        className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 text-[#988FA9] hover:text-rose-600 p-1 cursor-pointer transition-opacity"
                                        aria-label="Remove takeaway"
                                      >
                                        <X size={12} />
                                      </button>
                                    </div>
                                  ))}
                                </div>

                                <div className="pt-2 border-t border-[#F4F0FA]">
                                  <input
                                    type="text"
                                    placeholder="+ Add takeaway & press Enter..."
                                    value={newTakeawayText}
                                    onChange={(e) => setNewTakeawayText(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        const text = newTakeawayText.trim();
                                        if (!text) return;
                                        const nextList = [...takeaways, { id: `tk-${Date.now()}`, text, done: false }];
                                        setNewTakeawayText('');
                                        void handleInlinePatchNote(activeNote.id, { takeaways: nextList });
                                      }
                                    }}
                                    className="w-full text-xs text-[#1E1A2B] placeholder:text-[#988FA9] bg-transparent outline-none"
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </>
                )}
              </div>
              );
            })()}

            {activeSidebarTab === 'settings' && (
              <div className="space-y-6 pb-20">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="font-serif text-[28px] sm:text-[32px] font-normal text-[#1E1A2B] tracking-[-0.02em] leading-tight">
                      Settings
                    </h2>
                    <p className="text-[13px] text-[#7E7691] mt-1">Preferences sync automatically across devices</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      saveSettings(settings);
                      void persistPortfolio(portfolioFormRef.current, false);
                      setDashboardToast({ message: 'Settings saved', type: 'success' });
                    }}
                    className="px-5 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full font-medium text-xs transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
                  >
                    <Check size={14} />
                    <span>Save Changes</span>
                  </button>
                </div>

                {/* Underline Navigation Tabs */}
                <div className="flex items-center gap-5 sm:gap-6 border-b border-[#F0ECF7] overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('profile')}
                    className={cn(
                      "pb-3 -mb-px text-xs font-medium inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                      settingsSubTab === 'profile'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#6B637D] hover:text-[#1E1A2B]"
                    )}
                  >
                    <User size={14} />
                    <span>Profile &amp; Portfolio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('appearance')}
                    className={cn(
                      "pb-3 -mb-px text-xs font-medium inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                      settingsSubTab === 'appearance'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#6B637D] hover:text-[#1E1A2B]"
                    )}
                  >
                    <Palette size={14} />
                    <span>Appearance</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('meetings')}
                    className={cn(
                      "pb-3 -mb-px text-xs font-medium inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                      settingsSubTab === 'meetings'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#6B637D] hover:text-[#1E1A2B]"
                    )}
                  >
                    <SlidersHorizontal size={14} />
                    <span>Meeting &amp; Transcripts</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('notifications')}
                    className={cn(
                      "pb-3 -mb-px text-xs font-medium inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                      settingsSubTab === 'notifications'
                        ? "border-[#5B2E91] text-[#5B2E91]"
                        : "border-transparent text-[#6B637D] hover:text-[#1E1A2B]"
                    )}
                  >
                    <Bell size={14} />
                    <span>Push Notifications</span>
                  </button>
                </div>

                {settingsSubTab === 'profile' && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start pt-1">
                    {/* Left 7 cols: Profile Banner + Meeting Portfolio Card */}
                    <form onSubmit={handleSavePortfolio} className="lg:col-span-7 bg-white border border-[#ECE8F4] rounded-[22px] overflow-hidden">
                      <div className="relative w-full h-36 sm:h-40 bg-[#F5F1FC]">
                        <img
                          src={portfolioForm.bannerImage || '/images/forum-studio-desk.jpg'}
                          alt="Portfolio banner"
                          className="w-full h-full object-cover block"
                        />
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
                        <div className="absolute bottom-3 right-3 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => portfolioBannerInputRef.current?.click()}
                            className="px-3.5 py-1.5 rounded-full bg-white/95 hover:bg-white text-[#1E1A2B] border border-[#E6E0F2] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Camera size={13} />
                            <span>{portfolioForm.bannerImage ? 'Change banner' : 'Change banner'}</span>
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
                              className="p-1.5 rounded-full bg-white/95 hover:bg-white text-rose-600 border border-[#E6E0F2] transition-colors cursor-pointer"
                              title="Reset banner"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="px-4 sm:px-6 pb-5 sm:pb-6">
                        <div className="-mt-7 flex flex-wrap items-end justify-between gap-3 sm:gap-4">
                          <div className="flex items-end gap-3.5 min-w-0">
                            <div className="w-16 h-16 rounded-full ring-4 ring-white bg-[#EFEAF9] overflow-hidden flex items-center justify-center font-serif text-xl text-[#5B2E91] shrink-0">
                              {user?.photoURL ? (
                                <img src={getHighResAvatarUrl(user.photoURL)} alt={user.displayName || 'Profile'} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              ) : (
                                <span>{(user?.displayName || 'U').charAt(0).toUpperCase()}</span>
                              )}
                            </div>
                            <div className="pt-8 min-w-0">
                              <p className="font-semibold text-[#1E1A2B] text-sm truncate">{user?.displayName || 'Member'}</p>
                              <p className="text-xs text-[#7E7691] truncate">{user?.email || 'Not signed in'}</p>
                            </div>
                          </div>
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#7E7691] pt-2">
                            <ShieldCheck size={13} className="text-[#5B2E91]" />
                            <span>Managed by Google Account</span>
                          </span>
                        </div>

                        <div className="my-5 border-t border-[#F0ECF7]" />

                        <div className="space-y-4">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <h3 className="font-serif text-[19px] font-normal text-[#1E1A2B]">Meeting Portfolio</h3>
                              <p className="text-xs text-[#7E7691] mt-0.5">Shown when someone clicks your profile in a call</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {portfolioSaveStatus === 'saving' && (
                                <span className="text-xs text-[#7E7691]">Saving…</span>
                              )}
                              {portfolioSaveStatus === 'saved' && (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#5B2E91]">
                                  <Check size={13} />
                                  <span>Saved</span>
                                </span>
                              )}
                              <button
                                type="submit"
                                disabled={isSavingPortfolio}
                                className="px-4 py-1.5 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              >
                                {isSavingPortfolio ? 'Saving...' : 'Save Portfolio'}
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-[#524B63]">What you do</label>
                            <input
                              type="text"
                              maxLength={80}
                              value={portfolioForm.headline || ''}
                              onChange={(e) => {
                                const nextForm = { ...portfolioFormRef.current, headline: e.target.value };
                                setPortfolioForm(nextForm);
                                schedulePortfolioAutoSave(nextForm);
                              }}
                              placeholder="e.g. Independent SaaS Founder"
                              className="w-full py-2.5 px-3.5 bg-white border border-[#ECE8F4] rounded-xl text-[13px] text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:border-[#5B2E91]/50"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-[#524B63]">About</label>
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
                              className="w-full py-2.5 px-3.5 bg-white border border-[#ECE8F4] rounded-xl text-[13px] text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:border-[#5B2E91]/50 resize-none leading-relaxed"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label className="block text-xs font-medium text-[#524B63]">Focus areas</label>
                            <FocusTagsInput
                              tags={portfolioForm.whatIDo || []}
                              onChange={(nextTags) => {
                                const nextForm = { ...portfolioFormRef.current, whatIDo: nextTags };
                                setPortfolioForm(nextForm);
                                portfolioFormRef.current = nextForm;
                                void persistPortfolio(nextForm, false);
                              }}
                              placeholder="+ Add another..."
                            />
                          </div>
                        </div>
                      </div>
                    </form>

                    {/* Right 5 cols: Google Account Sync + Links & Socials */}
                    <div className="lg:col-span-5 space-y-6">
                      <div className="bg-[#F5F1FC] rounded-[20px] p-5 border border-[#ECE5F8] space-y-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-white border border-[#EBE4F6] flex items-center justify-center font-bold text-sm text-[#5B2E91] shrink-0">
                            G
                          </div>
                          <div>
                            <h3 className="text-sm font-semibold text-[#1E1A2B]">Google Account Sync</h3>
                            <p className="text-xs text-[#6B637D]">Sync meetings, contacts, notes &amp; calendar</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            if (user) {
                              await handleSyncGoogleContacts();
                            } else {
                              await login();
                            }
                          }}
                          className="w-full py-2.5 px-4 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] rounded-xl text-xs font-medium text-[#1E1A2B] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                        >
                          <RefreshCw size={13} className="text-[#5B2E91]" />
                          <span>{user ? 'Sync Google Contacts & Calendar' : 'Sign in with Google'}</span>
                        </button>
                      </div>

                      <div className="space-y-3">
                        <h3 className="font-serif text-[19px] font-normal text-[#1E1A2B]">Links &amp; Socials</h3>
                        <div className="divide-y divide-[#F0ECF7] border-t border-[#F0ECF7]">
                          {[
                            { key: 'website', label: 'Website', placeholder: 'yourdomain.com' },
                            { key: 'x', label: 'X / Twitter', placeholder: '@handle' },
                            { key: 'github', label: 'GitHub', placeholder: '@username' },
                            { key: 'linkedin', label: 'LinkedIn', placeholder: 'linkedin.com/in/username' },
                            { key: 'instagram', label: 'Instagram', placeholder: '@username' },
                            { key: 'youtube', label: 'YouTube', placeholder: '@channel' },
                          ].map((field) => (
                            <div key={field.key} className="py-3 flex items-center justify-between gap-4">
                              <label className="text-xs text-[#7E7691] shrink-0">{field.label}</label>
                              <input
                                type="text"
                                value={(portfolioForm.socials as any)?.[field.key] || ''}
                                onChange={(e) => {
                                  const nextForm = {
                                    ...portfolioFormRef.current,
                                    socials: { ...portfolioFormRef.current.socials, [field.key]: e.target.value },
                                  };
                                  setPortfolioForm(nextForm);
                                  schedulePortfolioAutoSave(nextForm);
                                }}
                                placeholder={field.placeholder}
                                className="flex-1 min-w-0 text-right text-xs text-[#1E1A2B] font-medium placeholder:text-[#B3ABC2] bg-transparent outline-none"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {settingsSubTab === 'appearance' && (
                  <div className="max-w-2xl bg-white border border-[#ECE8F4] p-4 sm:p-6 rounded-[22px] space-y-4">
                    <h3 className="font-serif text-[19px] font-normal text-[#1E1A2B]">Meeting Room Appearance</h3>

                    <div className="flex flex-wrap items-center justify-between gap-4 p-3.5 sm:p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Default room theme</span>
                        <p className="text-xs text-[#6B637D]">Choose dark or bright stage theme across your devices</p>
                      </div>
                      <div className="inline-flex items-center gap-1 p-1 bg-white border border-[#E6E0F2] rounded-full shrink-0">
                        <button
                          type="button"
                          onClick={() => handleUpdateMeetingThemePref('dark')}
                          className={cn(
                            "px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                            meetingThemePref === 'dark' ? "bg-[#5B2E91] text-white" : "text-[#6B637D] hover:text-[#1E1A2B]"
                          )}
                        >
                          <Moon size={13} />
                          <span>Dark</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateMeetingThemePref('light')}
                          className={cn(
                            "px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap",
                            meetingThemePref === 'light' ? "bg-[#5B2E91] text-white" : "text-[#6B637D] hover:text-[#1E1A2B]"
                          )}
                        >
                          <Sun size={13} />
                          <span>Bright</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Bright mode ambient wave color</span>
                        <p className="text-xs text-[#6B637D]">
                          {MEETING_WAVE_PALETTES.find((p) => p.id === meetingWaveColorPref)?.label || 'Forum Violet'} · Gently moves when someone speaks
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
                                isSelected ? "scale-110 ring-2 ring-[#5B2E91] ring-offset-2 ring-offset-white" : "opacity-80 hover:opacity-100"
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
                )}

                {settingsSubTab === 'meetings' && (
                  <div className="max-w-2xl bg-white border border-[#ECE8F4] p-4 sm:p-6 rounded-[22px] space-y-3.5">
                    <h3 className="font-serif text-[19px] font-normal text-[#1E1A2B] pb-1">Meeting &amp; Transcripts</h3>

                    <div className="flex items-center justify-between gap-4 p-3.5 sm:p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Waiting room (Require host approval)</span>
                        <p className="text-xs text-[#6B637D]">Ask host to admit people before joining, or turn off so everyone joins freely</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.requireWaitingRoom === true}
                        onClick={() => saveSettings({ ...settings, requireWaitingRoom: !(settings.requireWaitingRoom === true) })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.requireWaitingRoom === true ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.requireWaitingRoom === true ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 p-3.5 sm:p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Save hosted whiteboards to</span>
                        <p className="text-xs text-[#6B637D]">Default rule when you host meetings</p>
                      </div>
                      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-[#E6E0F2] rounded-full shrink-0 max-w-full">
                        <button
                          type="button"
                          onClick={() => saveSettings({ ...settings, whiteboardSavePolicy: 'host_only' })}
                          className={cn(
                            "px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                            settings.whiteboardSavePolicy !== 'all_participants' ? "bg-[#5B2E91] text-white" : "text-[#6B637D] hover:text-[#1E1A2B]"
                          )}
                        >
                          Host only
                        </button>
                        <button
                          type="button"
                          onClick={() => saveSettings({ ...settings, whiteboardSavePolicy: 'all_participants' })}
                          className={cn(
                            "px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                            settings.whiteboardSavePolicy === 'all_participants' ? "bg-[#5B2E91] text-white" : "text-[#6B637D] hover:text-[#1E1A2B]"
                          )}
                        >
                          All participants
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Automatically download transcript</span>
                        <p className="text-xs text-[#6B637D]">Save a styled transcript file to your device when leaving a call</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.autoDownloadTranscript !== false}
                        onClick={() => saveSettings({ ...settings, autoDownloadTranscript: !(settings.autoDownloadTranscript !== false) })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.autoDownloadTranscript !== false ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.autoDownloadTranscript !== false ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Ultra Clean Audio</span>
                        <p className="text-xs text-[#6B637D]">Deeply removes room noise with jitter cushion for steady clarity</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={ultraCleanAudioPref}
                        onClick={() => handleUpdateUltraCleanAudioPref(!ultraCleanAudioPref)}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          ultraCleanAudioPref ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", ultraCleanAudioPref ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Always mute microphone</span>
                        <p className="text-xs text-[#6B637D]">Mute yourself automatically when joining a call</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.muteOnJoin}
                        onClick={() => saveSettings({ ...settings, muteOnJoin: !settings.muteOnJoin })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.muteOnJoin ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.muteOnJoin ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Always turn off video</span>
                        <p className="text-xs text-[#6B637D]">Join meetings with your camera disabled</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.videoOffOnJoin}
                        onClick={() => saveSettings({ ...settings, videoOffOnJoin: !settings.videoOffOnJoin })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.videoOffOnJoin ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.videoOffOnJoin ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Mirror my video</span>
                        <p className="text-xs text-[#6B637D]">See a mirrored view of your own camera</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.mirrorVideo}
                        onClick={() => saveSettings({ ...settings, mirrorVideo: !settings.mirrorVideo })}
                        className={cn(
                          "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                          settings.mirrorVideo ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", settings.mirrorVideo ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>
                  </div>
                )}

                {settingsSubTab === 'notifications' && (
                  <div className="max-w-2xl space-y-5">
                    <div className="bg-white border border-[#ECE8F4] p-4 sm:p-6 rounded-[22px] space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
                        <div>
                          <h3 className="font-serif text-[19px] font-normal text-[#1E1A2B]">Background Push Notifications</h3>
                        <p className="text-xs text-[#6B637D] mt-0.5">
                          {notifPermission === 'granted'
                            ? bgPushSubscribed
                              ? 'Subscribed for background alerts even when Komu Forum is closed'
                              : bgPushServerReady
                                ? 'Browser permission granted — click Enable Background Push to sync device'
                                : 'Browser push alerts are enabled on this device'
                            : notifPermission === 'denied'
                              ? 'Blocked in browser permissions'
                              : notifPermission === 'unsupported'
                                ? 'Not supported in this browser'
                                : 'Receive meeting invites & shared notes even when the site is closed'}
                        </p>
                      </div>
                      {notifPermission !== 'granted' || !bgPushSubscribed ? (
                        <button
                          type="button"
                          disabled={notifPermission === 'denied' || notifPermission === 'unsupported' || isTogglingBgPush}
                          onClick={handleEnableBackgroundPush}
                          className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                        >
                          {isTogglingBgPush ? 'Connecting...' : notifPermission === 'granted' ? 'Activate Background Push' : 'Enable Push'}
                        </button>
                      ) : (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              await triggerForumPushNotification({
                                title: 'Komu Forum Alert',
                                body: 'Background alerts and your custom sound are active.',
                                url: '/dashboard',
                                soundId: notificationSoundPref,
                              });
                              if (user) {
                                const idToken = await user.getIdToken();
                                void sendBackgroundPushNotification(idToken, {
                                  recipientUids: [user.uid],
                                  title: 'Komu Forum Background Push',
                                  body: 'Background push delivery verified on this device.',
                                  url: '/dashboard',
                                  soundId: notificationSoundPref,
                                });
                              }
                              setDashboardToast({ message: 'Test notification sent', type: 'success' });
                            }}
                            className="px-4 py-2 bg-[#EFEAF9] hover:bg-[#E5DCF6] text-[#5B2E91] text-xs font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Send Test Alert
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (user) {
                                const idToken = await user.getIdToken();
                                await unsubscribeFromBackgroundWebPush(idToken);
                              }
                              setBgPushSubscribed(false);
                              setDashboardToast({ message: 'Background push paused on this device', type: 'info' });
                            }}
                            className="px-3.5 py-2 border border-[#E6E0F2] text-[#6B637D] hover:text-[#1E1A2B] text-xs font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Unsubscribe
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Custom Notification Sound Picker */}
                    <div className="p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-sm font-medium text-[#1E1A2B] block">Notification sound</span>
                          <p className="text-xs text-[#6B637D]">Custom tone played for live invites and background push alerts</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Volume2 size={14} className="text-[#5B2E91]" />
                          <input
                            type="range"
                            min={0.1}
                            max={1}
                            step={0.05}
                            value={notificationVolumePref}
                            aria-label="Notification sound volume"
                            onChange={(e) => {
                              const nextVol = Number(e.target.value);
                              setNotificationVolumePref(nextVol);
                              saveNotificationSoundVolume(nextVol);
                            }}
                            className="w-24 accent-[#5B2E91] cursor-pointer"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {NOTIFICATION_SOUND_OPTIONS.map((opt) => {
                          const selected = notificationSoundPref === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                setNotificationSoundPref(opt.id);
                                saveNotificationSoundPreference(opt.id);
                                void updatePreferences({ notificationSound: opt.id });
                                playNotificationSound(opt.id, notificationVolumePref, true);
                              }}
                              className={cn(
                                "px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer flex items-center justify-between gap-2",
                                selected
                                  ? "bg-white border-[#5B2E91]/50 text-[#1E1A2B]"
                                  : "bg-white/60 border-[#E6E0F2] text-[#524B63] hover:bg-white"
                              )}
                            >
                              <div className="min-w-0">
                                <span className="text-xs font-medium block truncate">{opt.label}</span>
                                <span className="text-[11px] text-[#7E7691] block truncate">{opt.description}</span>
                              </div>
                              {selected && <Check size={14} className="text-[#5B2E91] shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Upcoming meeting reminders</span>
                        <p className="text-xs text-[#6B637D]">Remind ~10 minutes before &amp; at start time (including recurring calls and when closed)</p>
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
                          pushPrefs.meetingReminders ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", pushPrefs.meetingReminders ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-4 p-4 bg-[#F5F1FC]/70 rounded-2xl border border-[#ECE5F8]">
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-sm font-medium text-[#1E1A2B] block">Calendar &amp; invite notifications</span>
                        <p className="text-xs text-[#6B637D]">Alert when someone invites you to a meeting or shares notes</p>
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
                          pushPrefs.inviteAlerts ? "bg-[#5B2E91]" : "bg-[#D7D0E4]"
                        )}
                      >
                        <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", pushPrefs.inviteAlerts ? "translate-x-5" : "translate-x-0")} />
                      </button>
                    </div>
                  </div>
                  </div>
                )}
              </div>
            )}

            {activeSidebarTab === 'canvas' && (
              <div className="min-h-[560px]">
                <Suspense fallback={null}>
                  <MeetingCanvas userId={user?.uid || 'user'} userName={user?.displayName || 'Host'} />
                </Suspense>
              </div>
            )}

            {activeSidebarTab === 'clips' && (
              <div className="space-y-6">
                <div className="border-b border-[#F0ECF7] pb-5">
                  <h2 className="font-serif text-[28px] sm:text-[32px] font-normal text-[#1E1A2B] tracking-[-0.02em] leading-tight">
                    Clips Basic
                  </h2>
                  <p className="text-[13px] text-[#7E7691] mt-1">
                    Record and export quick screen recordings or webcam video messages
                  </p>
                </div>
                <Suspense fallback={null}>
                  <ClipsBasic userId={user?.uid || 'user'} userName={user?.displayName || 'Host'} />
                </Suspense>
              </div>
            )}

          </div>
        </div>
        )}
      </main>

      {/* New Note Modal */}
      <AnimatePresence>
        {isNewNoteModalOpen && (
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-lg rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-serif text-[22px] font-normal text-[#1E1A2B] tracking-tight">New Note</h3>
                  <p className="text-xs text-[#7E7691] mt-0.5">Add a spark, summary, or action log to your daybook</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsNewNoteModalOpen(false)}
                  className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await handleCreateNoteEntry({
                    title: newNoteForm.title || 'Untitled Note',
                    body: newNoteForm.body,
                    sourceTitle: newNoteForm.sourceTitle || 'Personal Spark',
                    type: 'note',
                  });
                  setNewNoteForm({ title: '', body: '', sourceTitle: '' });
                  setIsNewNoteModalOpen(false);
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#524B63] block">Title</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Waiting Room Polish Notes"
                    value={newNoteForm.title}
                    onChange={(e) => setNewNoteForm(prev => ({ ...prev, title: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#524B63] block">Context / Call (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. Weekly Design Sync or Personal Spark"
                    value={newNoteForm.sourceTitle}
                    onChange={(e) => setNewNoteForm(prev => ({ ...prev, sourceTitle: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#524B63] block">Note</label>
                  <textarea
                    rows={5}
                    placeholder="Write your notes, thoughts, or decisions..."
                    value={newNoteForm.body}
                    onChange={(e) => setNewNoteForm(prev => ({ ...prev, body: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors resize-none leading-relaxed"
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsNewNoteModalOpen(false)}
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Save Note
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Add Contact Modal */}
      <AnimatePresence>
        {isAddContactModalOpen && (
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-md rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-serif text-[22px] font-normal text-[#1E1A2B] tracking-tight">Add Contact</h3>
                  <p className="text-xs text-[#7E7691] mt-0.5">Add an individual to your call circle</p>
                </div>
                <button 
                  onClick={() => setIsAddContactModalOpen(false)} 
                  className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleAddContact} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#524B63] block">Full Name</label>
                  <input 
                    type="text" 
                    required
                    placeholder="e.g. Sarah Connor"
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors"
                    value={newContact.displayName}
                    onChange={e => setNewContact(prev => ({ ...prev, displayName: e.target.value }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#524B63] block">Email Address</label>
                  <input 
                    type="email" 
                    required
                    placeholder="name@company.com"
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors"
                    value={newContact.email}
                    onChange={e => setNewContact(prev => ({ ...prev, email: e.target.value }))}
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsAddContactModalOpen(false)}
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    className="px-5 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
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
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-lg rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-serif text-[22px] font-normal text-[#1E1A2B] tracking-tight">Import Contacts</h3>
                  <p className="text-xs text-[#7E7691] mt-0.5">Paste list of contacts or upload a CSV file</p>
                </div>
                <button 
                  onClick={() => setIsImportContactsModalOpen(false)} 
                  className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleImportContacts} className="space-y-4">
                <div className="flex items-center justify-between gap-3 p-3.5 bg-[#F5F1FC] border border-[#ECE5F8] rounded-2xl">
                  <div className="text-xs text-[#524B63]">
                    <p className="font-medium text-[#1E1A2B]">Supported format</p>
                    <p className="text-[11px] text-[#7E7691] mt-0.5">One contact per line: <code className="bg-white px-1.5 py-0.5 rounded border border-[#E6E0F2]">Name, email@domain.com</code></p>
                  </div>
                  <label className="px-3.5 py-1.5 bg-white hover:bg-[#FAF8FD] border border-[#E6E0F2] text-[#1E1A2B] rounded-full text-xs font-medium cursor-pointer whitespace-nowrap">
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
                  <label className="text-xs font-medium text-[#524B63] block">Contacts Data</label>
                  <textarea 
                    rows={6}
                    placeholder={"Alice Smith, alice@example.com\nBob Jones, bob@company.org\ncarol@domain.io"}
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs font-mono text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors resize-none leading-relaxed"
                    value={importContactsText}
                    onChange={e => setImportContactsText(e.target.value)}
                  />
                </div>

                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsImportContactsModalOpen(false)}
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    disabled={!importContactsText.trim()}
                    className="px-5 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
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
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-sm rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 space-y-4 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-serif text-xl font-normal text-[#1E1A2B] tracking-tight">Remove Contact</h3>
                <button onClick={() => setContactToDelete(null)} className="p-1 text-[#7E7691] hover:text-[#1E1A2B] rounded-full cursor-pointer">
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs text-[#6B637D] leading-relaxed">
                Are you sure you want to delete <span className="font-semibold text-[#1E1A2B]">{contactToDelete.displayName || contactToDelete.email}</span> from your contacts?
              </p>
              <div className="pt-2 flex items-center justify-end gap-2">
                <button 
                  onClick={() => setContactToDelete(null)}
                  className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
                <button 
                  onClick={() => handleDeleteContact(contactToDelete.id)}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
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
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="bg-white w-full max-w-sm rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-serif text-xl font-normal text-[#1E1A2B] tracking-tight">Delete Meeting</h3>
                <button onClick={() => setMeetingToDelete(null)} className="p-1 text-[#7E7691] hover:text-[#1E1A2B] rounded-full cursor-pointer">
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs text-[#6B637D] leading-relaxed">
                Are you sure you want to delete <span className="font-semibold text-[#1E1A2B]">{meetingToDelete.title || "this meeting"}</span>? This action cannot be undone.
              </p>
              <div className="pt-2 flex items-center justify-end gap-2">
                <button 
                  onClick={() => setMeetingToDelete(null)}
                  className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
                <button 
                  onClick={confirmDeleteMeeting}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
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
            className="fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 z-[320] w-[calc(100vw-1.5rem)] max-w-md bg-white text-[#1E1A2B] border border-[#ECE8F4] rounded-2xl shadow-xl px-4 py-3 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-full bg-[#EFEAF9] text-[#5B2E91] flex items-center justify-center shrink-0">
                <Bell size={14} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#1E1A2B] truncate">{liveNotificationAlert.title}</p>
                {liveNotificationAlert.body && (
                  <p className="text-[11px] text-[#7E7691] truncate">{liveNotificationAlert.body}</p>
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
                  className="px-3 py-1 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Open
                </button>
              )}
              <button
                type="button"
                onClick={() => setLiveNotificationAlert(null)}
                className="p-1 text-[#7E7691] hover:text-[#1E1A2B] rounded-full cursor-pointer"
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
              "fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 z-[330] max-w-[calc(100vw-2rem)] flex items-center gap-2.5 px-4 py-2.5 text-xs font-medium rounded-full shadow-xl whitespace-nowrap",
              dashboardToast.type === 'error'
                ? "bg-rose-950 text-rose-100"
                : "bg-[#1E1A2B] text-white"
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
            className="fixed inset-0 z-[260] bg-[#1E1A2B]/30 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
            onClick={() => setIsFeedbackModalOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: '100%' }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md bg-white rounded-t-[28px] sm:rounded-[22px] shadow-2xl border border-[#ECE8F4] p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4"
            >
              <div className="w-9 h-1 bg-[#E6E0F2] rounded-full mx-auto sm:hidden" />
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-serif text-xl font-normal text-[#1E1A2B]">Send Feedback</h3>
                  <p className="text-xs text-[#7E7691] mt-0.5">Share quick thoughts or report anything off.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFeedbackModalOpen(false)}
                  className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full cursor-pointer"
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
                        starVal <= feedbackRating ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#F7F5FA] text-[#CFC7DE] hover:text-[#7E7691]"
                      )}
                      aria-label={`${starVal} stars`}
                    >
                      <Star size={16} className={starVal <= feedbackRating ? "fill-[#5B2E91] text-[#5B2E91]" : ""} />
                    </button>
                  ))}
                  <span className="ml-2 text-xs font-mono text-[#7E7691]">{feedbackRating}/5</span>
                </div>
                <textarea
                  rows={3}
                  value={feedbackComment}
                  onChange={(e) => setFeedbackComment(e.target.value)}
                  placeholder="Tell us what works well or what we should improve..."
                  className="w-full py-2.5 px-3.5 bg-[#F7F5FA] focus:bg-white border border-[#ECE8F4] rounded-xl text-sm text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:border-[#5B2E91]/50 resize-none"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsFeedbackModalOpen(false)}
                    className="px-4 py-2 rounded-full text-xs font-medium text-[#524B63] hover:bg-[#F7F5FA] cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingFeedback}
                    className="px-5 py-2 rounded-full bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {isSubmittingFeedback ? 'Sending…' : 'Send Feedback'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Share Notes & Actions Modal */}
      <ShareDocumentModal
        open={Boolean(shareModalPayload)}
        onClose={() => setShareModalPayload(null)}
        payload={shareModalPayload}
        contacts={contacts}
        onSharedSuccess={({ notifiedCount }) => {
          setDashboardToast({
            message:
              notifiedCount > 0
                ? `Shared & notified ${notifiedCount} account${notifiedCount === 1 ? '' : 's'}`
                : 'Share link ready',
            type: 'success',
          });
        }}
      />

      {/* Note & Meeting Transcript Viewer / Editor Modal */}
      <AnimatePresence>
        {editingNote && (
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-3xl h-[85vh] rounded-[22px] border border-[#ECE8F4] shadow-xl overflow-hidden flex flex-col"
            >
              {/* Header */}
              <div className="p-5 sm:p-6 flex items-center justify-between gap-4 shrink-0 bg-white border-b border-[#F0ECF7]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span className={cn(
                      "px-2.5 py-0.5 rounded-full text-[11px] font-medium",
                      editingNote.title?.includes('Transcript') || editingNote.type === 'transcript'
                        ? "bg-[#EFEAF9] text-[#5B2E91]"
                        : "bg-[#F7F5FA] text-[#524B63]"
                    )}>
                      {editingNote.title?.includes('Transcript') || editingNote.type === 'transcript' ? 'Meeting Transcript' : 'Document Note'}
                    </span>
                    <span className="text-[11px] text-[#988FA9]">
                      {editingNote.updatedAt?.toDate ? format(editingNote.updatedAt.toDate(), 'MMMM d, yyyy • h:mm a') : 'Saved locally'}
                    </span>
                  </div>
                  <input 
                    type="text"
                    value={editingNote.title}
                    onChange={e => setEditingNote({ ...editingNote, title: e.target.value })}
                    placeholder="Note Title"
                    className="font-serif text-xl sm:text-2xl font-normal text-[#1E1A2B] border-none outline-none w-full bg-transparent tracking-tight"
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
                    className="flex items-center gap-1 px-3 py-1.5 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer"
                    title="Copy to clipboard"
                  >
                    {noteCopied ? <Check size={13} className="text-[#5B2E91]" /> : <Copy size={13} />}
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
                    className="p-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full transition-colors cursor-pointer"
                    title="Download styled transcript"
                  >
                    <Download size={14} />
                  </button>
                  <button 
                    onClick={() => handleDeleteNote(editingNote.id)}
                    className="p-2 bg-[#F7F5FA] hover:bg-rose-50 text-[#7E7691] hover:text-rose-600 rounded-full transition-colors cursor-pointer"
                    title="Delete note"
                  >
                    <Trash2 size={14} />
                  </button>
                  <button 
                    onClick={() => setEditingNote(null)} 
                    className="p-2 hover:bg-[#F7F5FA] text-[#7E7691] hover:text-[#1E1A2B] rounded-full transition-colors cursor-pointer ml-1"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 p-5 sm:p-6 overflow-y-auto space-y-4 bg-[#FAF8FD]/60 custom-scroll">
                <textarea 
                  value={editingNote.body}
                  onChange={e => setEditingNote({ ...editingNote, body: e.target.value })}
                  placeholder="Record transcripts or take meeting notes..."
                  className="w-full h-full min-h-[350px] border-none outline-none resize-none text-[#1E1A2B] text-xs sm:text-sm leading-relaxed font-sans bg-transparent placeholder:text-[#988FA9]"
                />
              </div>

              {/* Footer */}
              <div className="p-4 sm:p-5 bg-white border-t border-[#F0ECF7] flex items-center justify-between gap-3 shrink-0">
                <p className="text-[11px] text-[#7E7691]">
                  {editingNote.body ? `${editingNote.body.split(/\s+/).filter(Boolean).length} words` : 'Empty note'}
                </p>
                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => setEditingNote(null)}
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Close
                  </button>
                  <button 
                    onClick={() => handleUpdateNote(editingNote)}
                    className="px-5 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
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
            className="fixed inset-0 bg-[#1E1A2B]/40 backdrop-blur-sm z-[210] flex items-center justify-center p-4 sm:p-6"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white w-full max-w-3xl rounded-[22px] border border-[#ECE8F4] shadow-xl p-5 sm:p-6 space-y-4 overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-serif text-xl font-normal text-[#1E1A2B] truncate">
                    {viewingWhiteboard.meetingTitle || `Room ${viewingWhiteboard.roomId}`}
                  </h3>
                  <p className="text-xs text-[#7E7691]">
                    Room {viewingWhiteboard.roomId} · {viewingWhiteboard.shapes.length} strokes
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingWhiteboard(null)}
                  className="p-2 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="aspect-video w-full rounded-xl overflow-hidden bg-white border border-[#ECE8F4]">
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
                  className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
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
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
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
                    className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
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
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onAnimationComplete={() => joinCodeInputRef.current?.focus()}
              className="bg-white w-full max-w-md rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-serif text-[22px] font-normal text-[#1E1A2B] tracking-tight">Join Meeting</h3>
                  <p className="text-xs text-[#7E7691] mt-0.5">Enter meeting room code or conference URL</p>
                </div>
                <button type="button" onClick={() => setIsJoinMeetingModalOpen(false)} className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer">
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
                  <label className="text-xs font-medium text-[#524B63] block">Meeting ID or URL</label>
                  <input 
                    ref={joinCodeInputRef}
                    autoFocus
                    type="text" 
                    placeholder="e.g. room-123 or https://..."
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors"
                    value={joinCode}
                    onChange={e => setJoinCode(e.target.value)}
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsJoinMeetingModalOpen(false)}
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    disabled={!joinCode.trim()}
                    className="px-5 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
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
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div 
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              onAnimationComplete={() => shareCodeInputRef.current?.focus()}
              className="bg-white w-full max-w-md rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-serif text-[22px] font-normal text-[#1E1A2B] tracking-tight">Share Screen</h3>
                  <p className="text-xs text-[#7E7691] mt-0.5">Start presenting your screen to a conference</p>
                </div>
                <button type="button" onClick={() => setIsSharing(false)} className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer">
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
                  <label className="text-xs font-medium text-[#524B63] block">Target Meeting ID (Optional)</label>
                  <input 
                    ref={shareCodeInputRef}
                    autoFocus
                    type="text" 
                    placeholder="Leave blank to create a new session"
                    className="w-full px-3.5 py-2.5 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50 transition-colors"
                    value={shareCode}
                    onChange={e => setShareCode(e.target.value)}
                  />
                </div>
                <div className="pt-2 flex items-center justify-end gap-2.5">
                  <button 
                    type="button"
                    onClick={() => setIsSharing(false)}
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit"
                    className="px-5 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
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
          <div className="fixed inset-0 bg-[#1E1A2B]/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4 sm:p-6">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="bg-white w-full max-w-md rounded-[22px] border border-[#ECE8F4] shadow-xl p-6 sm:p-7 space-y-5 overflow-hidden"
            >
              <div className="flex items-center justify-between">
                <div className="min-w-0 pr-3">
                  <h3 className="font-serif text-[22px] font-normal text-[#1E1A2B] tracking-tight truncate">Invite to Meeting</h3>
                  <p className="text-xs text-[#7E7691] mt-0.5 truncate">
                    {liveInviteMeeting.title}
                    {confirmedIds.size > 0 && ` · ${confirmedIds.size} ${confirmedIds.size === 1 ? 'participant' : 'participants'} confirmed`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInviteModalMeeting(null)}
                  className="p-1.5 text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              {confirmedNames.length > 0 && (
                <div className="text-[11px] text-[#524B63] bg-[#F5F1FC] border border-[#ECE5F8] rounded-xl px-3.5 py-2.5">
                  <span className="font-medium text-[#1E1A2B]">Confirmed:</span> {confirmedNames.join(', ')}
                </div>
              )}

              {/* Direct Auto-Calendar Invite Link */}
              <div className="space-y-2 p-3.5 bg-[#F5F1FC] border border-[#ECE5F8] rounded-2xl">
                <p className="text-xs font-medium text-[#1E1A2B]">Auto-Calendar Invite Link</p>
                <p className="text-[11px] text-[#6B637D] leading-relaxed">
                  Opening this link shows your meeting preview card on WhatsApp and syncs it to Forum Calendar.
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    readOnly
                    value={`${window.location.origin}/invite/${liveInviteMeeting.roomId}`}
                    className="flex-1 min-w-0 px-3 py-1.5 bg-white border border-[#E6E0F2] rounded-xl text-[11px] font-mono text-[#524B63] outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const url = `${window.location.origin}/invite/${liveInviteMeeting.roomId}`;
                      navigator.clipboard.writeText(url);
                      setInviteLinkCopied(true);
                      setTimeout(() => setInviteLinkCopied(false), 2000);
                    }}
                    className="px-3.5 py-1.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap"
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
                  <label className="text-xs font-medium text-[#524B63] block">Send directly by email</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="colleague@company.com"
                      value={inviteEmailInput}
                      onChange={(e) => setInviteEmailInput(e.target.value)}
                      className="flex-1 min-w-0 px-3.5 py-2 bg-[#F7F5FA] border border-[#ECE8F4] rounded-xl text-xs text-[#1E1A2B] placeholder:text-[#988FA9] focus:outline-none focus:bg-white focus:border-[#5B2E91]/50"
                    />
                    <button
                      type="submit"
                      disabled={!inviteEmailInput.trim() || sendingInvite}
                      className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {sendingInvite ? 'Sending...' : 'Send Invite'}
                    </button>
                  </div>
                </div>

                {contacts.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[11px] font-medium text-[#7E7691] block">Quick add from contacts</span>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto custom-scroll">
                      {contacts.slice(0, 8).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            if (!c.email) return;
                            setInviteEmailInput(prev => prev ? `${prev}, ${c.email}` : c.email);
                          }}
                          className="px-3 py-1 bg-[#EFEAF9] hover:bg-[#E5DCF6] text-[#5B2E91] rounded-full text-[11px] font-medium transition-colors cursor-pointer truncate max-w-[160px]"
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
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#524B63] hover:text-[#1E1A2B]"
                  >
                    <Mail size={14} />
                    <span>Open Email App</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setInviteModalMeeting(null)}
                    className="px-4 py-2 bg-[#F7F5FA] hover:bg-[#EFEAF9] text-[#524B63] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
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

      {/* Dashboard Mobile Bottom Menu */}
      <nav
        aria-label="Dashboard navigation"
        className="md:hidden fixed inset-x-0 bottom-0 z-[75] bg-white/96 backdrop-blur-md border-t border-[#F0ECF7] pb-[max(0.35rem,env(safe-area-inset-bottom))]"
      >
        <div className="max-w-md mx-auto grid grid-cols-5 items-center h-[60px] px-1">
          {[
            { id: 'dashboard' as const, label: 'Home', icon: LayoutDashboard },
            { id: 'meetings' as const, label: 'Meetings', icon: Video },
            { id: 'files' as const, label: 'Workspace', icon: Layers },
            { id: 'notes' as const, label: 'Notes', icon: FileText },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeSidebarTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  setActiveSidebarTab(tab.id);
                }}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer min-w-0',
                  active ? 'text-[#5B2E91]' : 'text-[#6E677D] hover:text-[#1E1A2B]'
                )}
              >
                <Icon size={20} strokeWidth={active ? 2.1 : 1.75} className="shrink-0" />
                <span className={cn('text-[11px] leading-none truncate max-w-full', active ? 'font-semibold' : 'font-medium')}>
                  {tab.label}
                </span>
              </button>
            );
          })}

          {(() => {
            const isOverflowActive = ['canvas', 'calendar', 'contacts', 'clips', 'settings'].includes(activeSidebarTab);
            return (
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(true)}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer min-w-0',
                  isOverflowActive || isMobileMenuOpen ? 'text-[#5B2E91]' : 'text-[#6E677D] hover:text-[#1E1A2B]'
                )}
              >
                <Menu size={20} strokeWidth={isOverflowActive || isMobileMenuOpen ? 2.1 : 1.75} className="shrink-0" />
                <span className={cn('text-[11px] leading-none', isOverflowActive || isMobileMenuOpen ? 'font-semibold' : 'font-medium')}>
                  More
                </span>
              </button>
            );
          })()}
        </div>
      </nav>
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
    ? React.cloneElement(icon as React.ReactElement<any>, { size: collapsed ? 19 : 17 })
    : icon;

  return (
    <button 
      type="button"
      onClick={onClick}
      data-tour={dataTour}
      title={collapsed ? label : undefined}
      aria-label={label}
      className={cn(
        "flex items-center transition-colors cursor-pointer",
        collapsed
          ? "w-10 h-10 mx-auto justify-center rounded-full"
          : "w-full px-3.5 py-2 gap-3 rounded-xl",
        active
          ? "bg-[#EFEAF9] text-[#5B2E91] font-medium"
          : "text-[#524B63] hover:bg-[#F7F5FA] hover:text-[#1E1A2B] font-normal"
      )}
    >
      <div className="flex items-center justify-center transition-transform duration-200 shrink-0">
        {resizedIcon}
      </div>
      {!collapsed && (
        <span className="max-w-full truncate text-[13px]">
          {label}
        </span>
      )}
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
      className="w-full bg-white p-5 sm:p-6 rounded-[28px] sm:rounded-[32px] border border-[#ECE8F4] hover:border-[#DCD3ED] hover:-translate-y-0.5 transition-all text-left group active:scale-[0.98] flex flex-col justify-between min-h-[160px] sm:min-h-[175px] relative overflow-hidden"
    >
      <div className="flex items-start justify-between w-full mb-4">
        <div className={cn("w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center text-white group-hover:scale-105 transition-transform", color)}>
          {icon}
        </div>
        {badge && (
          <span className="text-[9px] sm:text-[10px] font-semibold uppercase tracking-wider text-[#988FA9]">
            {badge}
          </span>
        )}
      </div>
      <div>
        <h4 className="font-serif text-lg font-normal text-[#1E1A2B] group-hover:text-[#5B2E91] transition-colors leading-tight">{label}</h4>
        <p className="text-[10px] text-[#7E7691] font-medium uppercase tracking-wider mt-1">{sub}</p>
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
    const link = document.createElement('a');
    link.href = gUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div
      id={`meeting-${meeting.id}`}
      className="relative bg-white border border-[#ECE8F4] hover:border-[#DCD3ED] rounded-2xl p-3.5 sm:p-4 transition-colors group"
    >
      <div className="flex items-start sm:items-center gap-3.5">
        {/* Compact Date Tile / Cover Thumbnail */}
        {meeting.coverImage ? (
          <div className="w-13 h-13 sm:w-16 sm:h-16 shrink-0 relative overflow-hidden bg-[#F5F1FC] rounded-xl">
            <img 
              src={meeting.coverImage} 
              alt={meeting.title} 
              className="w-full h-full object-cover" 
            />
          </div>
        ) : (
          <div className="w-13 h-13 sm:w-14 sm:h-14 shrink-0 bg-[#F5F1FC] border border-[#E6DDF5] rounded-xl flex flex-col items-center justify-center">
            <span className="text-[10px] font-semibold text-[#5B2E91] uppercase tracking-wider leading-none">
              {format(meeting.startTime, 'MMM')}
            </span>
            <span className="font-serif text-lg sm:text-xl font-normal text-[#1E1A2B] tabular-nums leading-tight mt-0.5">
              {format(meeting.startTime, 'dd')}
            </span>
          </div>
        )}

        {/* Meeting Details */}
        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <h4 className="font-medium text-[#1E1A2B] text-sm sm:text-[15px] truncate">
              {meeting.title}
            </h4>
            {isMeetingToday && (
              <span className="text-[11px] font-medium text-[#5B2E91] shrink-0 whitespace-nowrap">
                · Today
              </span>
            )}
          </div>

          <p className="text-xs text-[#6B637D] flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
            <span className="text-[#352F47] font-medium">
              {format(meeting.startTime, 'EEE, MMM d · h:mm a')}
            </span>
            {confirmedCount > 0 && (
              <span title={confirmedTooltip} className="text-[#6B637D]">
                · {confirmedCount} attending
              </span>
            )}
            <span className="hidden sm:inline text-[#988FA9]">
              · Host: {meeting.hostName}
            </span>
          </p>

          {meeting.description && (
            <p className="text-xs text-[#7E7691] line-clamp-1">
              {meeting.description}
            </p>
          )}
        </div>

        {/* Desktop Primary CTA + Actions Dropdown */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button 
            type="button"
            onClick={onJoin}
            className="hidden sm:inline-flex items-center justify-center h-9 px-4 rounded-full text-xs font-medium bg-[#5B2E91] hover:bg-[#4B247A] text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            {isNow ? 'Join Now' : isPast ? 'Rejoin' : 'Join'}
          </button>

          <div className="relative">
            <button 
              type="button"
              onClick={() => setIsMenuOpen(!isMenuOpen)}
              className="w-9 h-9 flex items-center justify-center text-[#7E7691] hover:text-[#1E1A2B] hover:bg-[#F7F5FA] rounded-full transition-colors cursor-pointer"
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
                    className="absolute right-0 top-full mt-1.5 w-48 bg-white border border-[#ECE8F4] rounded-2xl shadow-xl py-1.5 z-50 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsMenuOpen(false);
                        onInvite();
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#524B63] hover:bg-[#F7F5FA] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Share2 size={13} className="text-[#7E7691] shrink-0" />
                      <span>Invite participants</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        setIsMenuOpen(false);
                        handleGoogleCalendar(e);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#524B63] hover:bg-[#F7F5FA] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <CalendarIcon size={13} className="text-[#7E7691] shrink-0" />
                      <span>Add to Google Cal</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        setIsMenuOpen(false);
                        handleExportICS(e);
                      }}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#524B63] hover:bg-[#F7F5FA] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Download size={13} className="text-[#7E7691] shrink-0" />
                      <span>Export (.ics)</span>
                    </button>

                    <div className="my-1 border-t border-[#F0ECF7]" />

                    {!meeting.isKomu && (
                      <button 
                        type="button"
                        onClick={() => { onEdit(); setIsMenuOpen(false); }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[#524B63] hover:bg-[#F7F5FA] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Edit2 size={13} className="text-[#7E7691] shrink-0" />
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
      <div className="mt-3 pt-2.5 border-t border-[#F0ECF7] flex items-center justify-between gap-3 sm:hidden">
        <span className="text-xs text-[#7E7691] truncate">
          Host: {meeting.hostName}
        </span>
        <button 
          type="button"
          onClick={onJoin}
          className="h-9 px-4 rounded-full text-xs font-medium bg-[#5B2E91] hover:bg-[#4B247A] text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
      className="flex items-center justify-between p-3 hover:bg-[#FAF8FD] rounded-xl transition-all cursor-pointer group"
    >
      <div className="flex items-center gap-3">
        <div className="p-2 bg-[#F5F1FC] rounded-lg text-[#5B2E91] group-hover:bg-[#EFEAF9] transition-all">
          <FileText size={16} />
        </div>
        <div>
          <p className="text-sm font-medium text-[#1E1A2B]">{title}</p>
          <p className="text-[10px] text-[#7E7691]">{date}</p>
        </div>
      </div>
      <ChevronRight size={16} className="text-[#988FA9]" />
    </div>
  );
}
