import * as React from 'react';
import { useEffect, useState, useRef, useMemo, useCallback, lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import '@livekit/components-styles';
import { 
  LiveKitRoom, 
  useConnectionState,
  RoomAudioRenderer,
  VideoTrack,
  useTracks,
  useLocalParticipant,
  useChat,
  useRemoteParticipants,
  useDataChannel,
  TrackReferenceOrPlaceholder,
  MediaDeviceMenu,
  useIsSpeaking,
  ConnectionQualityIndicator,
  useVisualStableUpdate,
  useMediaDevices,
  useRoomContext,
} from '@livekit/components-react';
import { isMobileBrowser } from '@livekit/components-core';
import { Track, ConnectionState, DisconnectReason, Participant, VideoPresets, VideoQuality, AudioPresets, ScreenSharePresets, LocalVideoTrack, LocalAudioTrack, RoomEvent } from 'livekit-client';
import { 
  Mic, MicOff, Video as VideoIcon, VideoOff, PhoneOff, Hand, 
  MonitorUp, MonitorOff, MoreVertical, Info, Users, MessageSquare,
  X, Send, ChevronDown, Settings, Copy, Check, Pin, PinOff,
  Layout as LayoutIcon, ShieldCheck, UserX, VolumeX, Monitor, ArrowLeftRight, ArrowLeft,
  Camera, Speaker, Headphones, Clock, Smile, Heart, Languages,
  ChevronUp, ChevronLeft, ChevronRight, FileText, Plus, Search, Trash2, Archive, Save, LayoutGrid, Globe, Calendar, LayoutDashboard,
  Radio, Maximize2, Minimize2, Activity, CheckCheck, Cast, Sliders, Paperclip, ArrowDownToLine, Download,
  SwitchCamera, SlidersHorizontal, Volume1, Volume2, Loader2, Music, Disc,
  Image as ImageIcon, Lock, Key, Crown, HelpCircle, BarChart2, Layers, PictureInPicture2, User as UserIcon, Sun, Moon, Edit2, Eye, Share2
} from 'lucide-react';
import { BackgroundBlur, VirtualBackground } from '@livekit/track-processors';
import FormattedMarkdown from '../components/FormattedMarkdown';
import ShareDocumentModal, { ShareDocumentPayload } from '../components/ShareDocumentModal';
import { extractActionsFromNoteOrCards } from '../utils/sharedWorkspaceItems';
import { useAiModels, LiveAiModelState } from '../hooks/useAiModels';
import { AiModelSelector } from '../components/AiModelSelector';
import { SharedFileItem, SendFileDialog, SharedFileCard, FilesPanel, formatFileSize } from '../components/FileTransfer';
import {
  BINARY_CHUNK_SIZE,
  decodeBinaryFileChunk,
  encodeBinaryFileChunk,
  isBinaryFileChunk,
} from '../utils/binaryFileTransfer';
import { FileScanResult, scanFileForThreats } from '../utils/fileSecurityScan';
import type { HostSection, LatestRecordingInfo } from '../components/HostControlsPanel';
import MeetingWheelDock, {
  WheelDockFeatureId,
  DEFAULT_WHEEL_DOCK_ITEMS,
  sanitizeWheelDockItems,
} from '../components/MeetingWheelDock';
import SpotlightTour, { TourStep } from '../components/SpotlightTour';
import MeetingQA from '../components/MeetingQA';
import MeetingPolls, { PollItem } from '../components/MeetingPolls';
import { LiveStagePollCard } from '../components/LiveStagePollCard';
import { NeuralExpressiveWave } from '../components/NeuralExpressiveWave';
import DuplicateSessionModal from '../components/DuplicateSessionModal';
import PreJoinLobby from '../components/PreJoinLobby';
import {
  MeetingThemeMode,
  MeetingWaveColorId,
  getSavedMeetingTheme,
  saveMeetingTheme,
  getSavedMeetingWaveColor,
  saveMeetingWaveColor,
  isValidWaveColorId,
  pickWeightedRandomMeetingTheme,
  hasGuestThemeRolloutDone,
  markGuestThemeRolloutDone,
  hasBrowserSeenThemeHint,
  markBrowserSeenThemeHint,
} from '../utils/meetingAppearance';
import {
  getClientDeviceId,
  getRoomCreatorToken,
  purgeLegacyHostFlags,
  probeActiveTabInRoom,
  claimRoomTabLock,
  releaseRoomTabLock,
  subscribeRoomTabLock,
} from '../utils/tabSessionLock';
import {
  WhiteboardSavePolicy,
  WhiteboardShape,
  sanitizeWhiteboardShapes,
  saveUserWhiteboardSnapshot,
} from '../utils/whiteboardSync';
import HostKeyModal from '../components/HostKeyModal';
import BreakoutRoomControls, { BreakoutRoomConfig } from '../components/BreakoutRoomControls';
import DraggableEdgeSnapCard from '../components/DraggableEdgeSnapCard';
import MeetingPictureInPicture, { MeetingPictureInPictureHandle } from '../components/MeetingPictureInPicture';
import ChatMessageContent, { CopyMessageButton } from '../components/ChatMessageContent';
import { useDeviceManager } from '../hooks/useDeviceManager';
import { MeetingCompositeRecorder, RecorderParticipantSnapshot } from '../utils/meetingRecorder';
import { AIVideoEnhanceOptions, DEFAULT_AI_VIDEO_ENHANCE, getAIVideoFilterStyle, useAIVideoAutoEnhancer, AIEnhancementFilterDefs } from '../utils/mediaEnhancer';
import { useFaceTracking } from '../hooks/useFaceTracking';
import { useVoiceActivity } from '../hooks/useVoiceActivity';
import { applyBackgroundEffect, BackgroundMode, VIRTUAL_BG_PRESETS } from '../utils/backgroundProcessor';
import { DEFAULT_MEETING_COVER } from '../assets/covers';
import { triggerForumPushNotification, sendBackgroundPushNotification, syncPushSubscriptionIfGranted } from '../utils/pushNotifications';
import { playNotificationSound } from '../utils/notificationSounds';
import { downloadStyledTranscript } from '../utils/transcriptExport';
import { startLiveGeminiTranscription, LiveTranscriptionController } from '../utils/audioTranscription';
import {
  AudioSoundMode,
  PerformancePreset,
  PerformanceAudioOptions,
  PERFORMANCE_PRESET_CONFIGS,
  getSavedAudioSoundMode,
  saveAudioSoundMode,
  getSavedPerformanceAudioOptions,
  savePerformanceAudioOptions,
  getSavedUltraCleanAudio,
  saveUltraCleanAudio,
  applyUltraCleanRemoteTrackOptions,
  applyUltraCleanSenderOptions,
  getCaptureOptionsForSoundMode,
  ForumAudioSmoothingProcessor,
} from '../utils/audioSmoothing';
import { reportErrorAutomatically } from '../utils/autoErrorReport';
import { recordMeetingJoinVisit } from '../utils/siteAnalytics';
import {
  unlockMobileBackgroundAudio,
  startMobileBackgroundAudio,
  stopMobileBackgroundAudio,
  keepMobileBackgroundAudioAlive,
  unlockMeetingAudioContext,
  consumeUnlockedMeetingAudioContext,
} from '../utils/mobileBackgroundAudio';
import {
  StageOverlayState,
  DEFAULT_STAGE_OVERLAY,
  StageStudioPanel,
} from '../components/StreamMediaOverlay';
import StagePresentationCard from '../components/StagePresentationCard';
import {
  ScreenShareStageLayer,
  ScreenAnnotationStroke,
  ScreenAnnotationLaser,
} from '../components/ScreenShareStageLayer';
import { MeetingProfileTarget, UserPortfolio } from '../types/portfolio';
import { getHighResAvatarUrl } from '../utils/avatarUrl';

const Whiteboard = lazy(() => import('../components/Whiteboard.tsx'));
const SettingsModal = lazy(() => import('../components/SettingsModal'));
const HostControlsPanel = lazy(() => import('../components/HostControlsPanel'));
const MeetingCanvas = lazy(() => import('../components/MeetingCanvas'));
const ClipsBasic = lazy(() => import('../components/ClipsBasic'));
const PostMeetingFeedbackView = lazy(() => import('../components/PostMeetingFeedbackView'));
const PortfolioSidebar = lazy(() => import('../components/PortfolioSidebar'));
import { useAuth } from '../context/AuthContext';
import { db, auth, komuDb, komuAuth, firebaseConfig } from '../firebase';
import { onAuthStateChanged, onIdTokenChanged } from 'firebase/auth';
import { doc, getDoc, setDoc, onSnapshot, serverTimestamp, Timestamp, collection, query, where, getDocs, addDoc, updateDoc, deleteDoc, orderBy, limit, runTransaction, arrayUnion } from 'firebase/firestore';
import { cn } from '../lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import { format } from 'date-fns';
import { useDocumentSeo } from '../utils/useDocumentSeo';

async function buildLiveKitAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
  } catch {}
  return headers;
}

function getSavedVideoMirroring(uid?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const globalPref = localStorage.getItem('forum_video_mirroring_v1');
    if (globalPref === 'true') return true;
    if (globalPref === 'false') return false;
    if (uid) {
      const raw = localStorage.getItem(`settings_${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        return parsed?.mirrorVideo === true;
      }
    }
  } catch {}
  return false;
}

function getInitialWhiteboardSavePolicy(uid?: string): WhiteboardSavePolicy {
  if (typeof window === 'undefined') return 'host_only';
  try {
    const globalPref = localStorage.getItem('forum_whiteboard_save_policy_v1');
    if (globalPref === 'all_participants' || globalPref === 'host_only') return globalPref;
    if (uid) {
      const raw = localStorage.getItem(`settings_${uid}`);
      if (raw) {
        const policy = JSON.parse(raw)?.whiteboardSavePolicy;
        if (policy === 'all_participants' || policy === 'host_only') return policy;
      }
    }
  } catch {}
  return 'host_only';
}

function getPmiOwnerUid(roomId?: string): string | null {
  if (!roomId || !roomId.startsWith('pmi-')) return null;
  const uid = roomId.slice(4).trim();
  return uid || null;
}

function doesUserOwnMeetingRecord(
  record: any,
  user: { uid?: string | null; email?: string | null; emailVerified?: boolean } | null | undefined,
  creatorToken: string | null
): boolean {
  if (!record) return false;
  if (user?.uid && (record.hostId === user.uid || record.originalHostId === user.uid || record.createdBy === user.uid)) {
    return true;
  }
  if (user?.email && user?.emailVerified !== false) {
    const emailLower = user.email.toLowerCase();
    if (
      record.hostEmail?.toLowerCase() === emailLower ||
      record.createdBy?.toLowerCase() === emailLower
    ) {
      return true;
    }
  }
  if (creatorToken && record.creatorToken && record.creatorToken === creatorToken) {
    return true;
  }
  return false;
}

const ROOM_TRACK_SOURCES = [
  { source: Track.Source.Camera, withPlaceholder: true },
  { source: Track.Source.ScreenShare, withPlaceholder: false },
];
const ROOM_TRACK_OPTIONS = { onlySubscribed: true };

export default function MeetingPage() {
  const { id: room } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, preferences, updatePreferences, komuUser, komuLogin, login } = useAuth();

  useDocumentSeo({
    title: room ? `Meeting Room ${room} · Komu Forum` : 'Meeting Room · Komu Forum',
    description: 'Private Komu Forum browser video meeting room.',
    canonicalPath: room ? `/meeting/${encodeURIComponent(room)}` : '/meeting',
    noIndex: true,
  });
  
  const queryName = searchParams.get('name') || '';
  const storedGuestName = typeof window !== 'undefined' ? localStorage.getItem('forum_guest_username') || '' : '';
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [name, setName] = useState(queryName || preferences?.displayName || user?.displayName || storedGuestName || "");
  const [isReady, setIsReady] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isWhiteboardOpen, setIsWhiteboardOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'info' | 'users' | 'chat' | 'settings' | 'waiting' | 'participants' | 'notes' | 'whiteboard' | 'files' | 'host_controls' | 'tools' | 'qa' | 'polls' | 'canvas' | 'breakout' | 'clips' | 'stage' | 'portfolio' | null>(null);
  const [isKomuToolsOpen, setIsKomuToolsOpen] = useState(false);
  const [meetingDetails, setMeetingDetails] = useState<any>(null);
  const [postMeetingFeedback, setPostMeetingFeedback] = useState<{
    roomId: string;
    sessionSid?: string;
    meetingTitle: string;
    destination: string;
    hostName?: string;
    durationSeconds?: number;
    transcriptSnapshot?: string;
    participants?: string[];
    initialAiSummary?: string;
  } | null>(null);
  const callStartedAtRef = useRef<number>(Date.now());
  const sessionSummaryDataRef = useRef<{
    sessionSid?: string;
    transcriptSnapshot: string;
    participants: string[];
    initialAiSummary?: string;
    hostName?: string;
  }>({ transcriptSnapshot: '', participants: [] });
  const intentionalExitRef = useRef(false);
  const pageUnloadingRef = useRef(false);
  const [livekitServerUrl, setLivekitServerUrl] = useState<string>(() => import.meta.env.VITE_LIVEKIT_URL || '');
  const [connectionLostNotice, setConnectionLostNotice] = useState<'reconnecting' | 'disconnected' | null>(null);
  const [peerTabLock, setPeerTabLock] = useState<{ occupied: boolean; holderName?: string }>({ occupied: false });
  const [isDuplicateSessionOpen, setIsDuplicateSessionOpen] = useState(false);
  const [isSessionReplaced, setIsSessionReplaced] = useState(false);
  const replacedByOtherTabRef = useRef(false);
  const isSessionReplacedRef = useRef(false);
  isSessionReplacedRef.current = isSessionReplaced;
  const isReadyRef = useRef(isReady);
  isReadyRef.current = isReady;
  const nameRef = useRef(name);
  nameRef.current = name;
  const [meetingTheme, setMeetingTheme] = useState<MeetingThemeMode>(() => getSavedMeetingTheme());
  const [meetingWaveColor, setMeetingWaveColor] = useState<MeetingWaveColorId>(() => getSavedMeetingWaveColor());
  const rolloutAssignedKeyRef = useRef<string | null>(null);
  const [browserThemeHintSeen, setBrowserThemeHintSeen] = useState<boolean>(() => hasBrowserSeenThemeHint());

  useEffect(() => {
    if (!room) return;
    purgeLegacyHostFlags(room);
    setPeerTabLock({ occupied: false });

    const unsubTabLock = subscribeRoomTabLock(room, {
      getIsActive: () => isReadyRef.current && !isSessionReplacedRef.current && !intentionalExitRef.current,
      getHolderName: () => nameRef.current.trim() || user?.displayName || 'Participant',
      onTakenOver: () => {
        replacedByOtherTabRef.current = true;
        setIsSessionReplaced(true);
        setIsDuplicateSessionOpen(true);
      },
      onPeerStateChange: (occupied, holderName) => {
        setPeerTabLock({ occupied, holderName });
      },
    });

    void probeActiveTabInRoom(room, 240).then((res) => {
      if (!isReadyRef.current && res.occupied) {
        setPeerTabLock({ occupied: true, holderName: res.holderName });
      }
    });

    return () => {
      unsubTabLock();
      releaseRoomTabLock(room);
    };
  }, [room, user?.displayName]);

  useEffect(() => {
    if (user?.uid) {
      if (!preferences) return;
      if (preferences.meetingThemeRolloutV1 === true) {
        rolloutAssignedKeyRef.current = user.uid;
        if (preferences.meetingTheme === 'light' || preferences.meetingTheme === 'dark') {
          setMeetingTheme(preferences.meetingTheme);
          saveMeetingTheme(preferences.meetingTheme);
        }
      } else if (isReady && rolloutAssignedKeyRef.current !== user.uid) {
        rolloutAssignedKeyRef.current = user.uid;
        const picked = pickWeightedRandomMeetingTheme();
        setMeetingTheme(picked);
        saveMeetingTheme(picked);
        void updatePreferences({ meetingTheme: picked, meetingThemeRolloutV1: true });
      }
    } else if (isReady && !hasGuestThemeRolloutDone() && rolloutAssignedKeyRef.current !== 'guest') {
      rolloutAssignedKeyRef.current = 'guest';
      const picked = pickWeightedRandomMeetingTheme();
      setMeetingTheme(picked);
      saveMeetingTheme(picked);
      markGuestThemeRolloutDone();
    }

    if (isValidWaveColorId(preferences?.meetingWaveColor)) {
      setMeetingWaveColor(preferences.meetingWaveColor);
      saveMeetingWaveColor(preferences.meetingWaveColor);
    }
  }, [user?.uid, preferences, isReady, updatePreferences]);

  const handleChangeMeetingTheme = useCallback((next: MeetingThemeMode) => {
    setMeetingTheme(next);
    saveMeetingTheme(next);
    if (user?.uid) {
      rolloutAssignedKeyRef.current = user.uid;
      void updatePreferences({ meetingTheme: next, meetingThemeRolloutV1: true });
    } else {
      rolloutAssignedKeyRef.current = 'guest';
      markGuestThemeRolloutDone();
    }
  }, [user?.uid, updatePreferences]);

  const handleChangeMeetingWaveColor = useCallback((next: MeetingWaveColorId) => {
    setMeetingWaveColor(next);
    saveMeetingWaveColor(next);
    void updatePreferences({ meetingWaveColor: next });
  }, [updatePreferences]);

  const handleDismissThemeTip = useCallback(() => {
    markBrowserSeenThemeHint();
    setBrowserThemeHintSeen(true);
    if (user?.uid) {
      void updatePreferences({ seenThemeTipV1: true });
    }
  }, [user?.uid, updatePreferences]);

  const isThemeHintEligibilityReady = Boolean(isReady && (!user || preferences !== null));
  const shouldShowThemeTip = isThemeHintEligibilityReady && (
    !browserThemeHintSeen || (user ? preferences?.seenThemeTipV1 !== true : false)
  );
  const isBright = meetingTheme === 'light';
  const isRejoiningCallRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Enhanced Device Detection with Front/Back Camera Support
  const { 
    videoDevices, 
    audioDevices, 
    speakerDevices, 
    facingMode: currentFacingMode,
    refreshDevices 
  } = useDeviceManager();

  const meetingDocIdRef = useRef<string | null>(null);

  useEffect(() => {
    const fetchDetails = async () => {
      if (!room) return;
      try {
        const directDoc = await getDoc(doc(db, 'meetings', room));
        if (directDoc.exists()) {
          meetingDocIdRef.current = directDoc.id;
          setMeetingDetails(directDoc.data());
          return;
        }
        const q = query(collection(db, 'meetings'), where('roomId', '==', room));
        const snap = await getDocs(q);
        if (!snap.empty) {
          meetingDocIdRef.current = snap.docs[0].id;
          setMeetingDetails(snap.docs[0].data());
          return;
        }
        // Fallback to room document if meetings record was not created
        const roomDoc = await getDoc(doc(db, 'rooms', room));
        if (roomDoc.exists()) {
          setMeetingDetails(roomDoc.data());
        }
      } catch (err) {
        console.error("Failed to fetch meeting details:", err);
      }
    };
    fetchDetails();
  }, [room]);

  useEffect(() => {
    const isInvite = searchParams.get('invite') === '1';
    if (!isInvite || !room) return;
    if (!user?.uid) {
      try {
        localStorage.setItem('pending_forum_invite', room);
      } catch {}
      return;
    }
    const emailLower = user.email?.toLowerCase();
    const inviteeName = user.displayName || user.email?.split('@')[0] || 'Participant';
    const meetingRef = doc(db, 'meetings', room);
    getDoc(meetingRef)
      .then(async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const existingAccepted: string[] = Array.isArray(data.acceptedUids) ? data.acceptedUids : [];
        const wasAccepted = existingAccepted.includes(user.uid);
        await updateDoc(meetingRef, {
          participants: arrayUnion(user.uid),
          acceptedUids: arrayUnion(user.uid),
          acceptedNames: arrayUnion(inviteeName),
          reminderSubscribers: arrayUnion(user.uid),
          ...(emailLower ? { invitedEmails: arrayUnion(emailLower) } : {})
        });
        if (!wasAccepted && data.hostId && data.hostId !== user.uid) {
          const nextCount = new Set([...existingAccepted, ...(Array.isArray(data.participants) ? data.participants : []), user.uid]).size;
          const notifTitle = `Invite Accepted: ${data.title || room}`;
          const notifBody = `${inviteeName} accepted your invite · ${nextCount} ${nextCount === 1 ? 'participant' : 'participants'} confirmed`;
          await addDoc(collection(db, 'notifications'), {
            userId: data.hostId,
            type: 'meeting',
            title: notifTitle,
            message: notifBody,
            roomId: room,
            url: `/invite/${room}`,
            read: false,
            createdAt: serverTimestamp(),
          }).catch(() => {});
          void user.getIdToken().then((token) =>
            sendBackgroundPushNotification(token, {
              recipientUids: [data.hostId],
              title: notifTitle,
              body: notifBody,
              url: `/invite/${room}`,
              tag: `invite-accept-${room}`,
            })
          ).catch(() => {});
        }
      })
      .catch(() => {});
  }, [searchParams, room, user]);

  useEffect(() => {
    if (queryName) {
      setName(queryName);
    } else if (preferences?.displayName) {
      setName(preferences.displayName);
    } else if (user?.displayName && !name) {
      setName(user.displayName);
    }
  }, [user, preferences, queryName]);

  const [preJoinMic, setPreJoinMic] = useState(true);
  const [preJoinCam, setPreJoinCam] = useState(false); // Default to false or user-requested, gracefully enabled on mount if allowed
  const [preJoinBg, setPreJoinBg] = useState<'none' | 'blur' | 'image'>('none');
  const [cameraPermissionError, setCameraPermissionError] = useState<string | null>(null);

  // 1. Initial Camera Preview for "Green Room" (Safe non-blocking)
  useEffect(() => {
    let isCancelled = false;

    if (!isReady) {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraPermissionError("Camera not supported on this browser.");
        return;
      }

      if (!preJoinCam) {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach(track => track.stop());
          streamRef.current = null;
        }
        if (videoRef.current) videoRef.current.srcObject = null;
        return;
      }

      navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920, min: 640 },
          height: { ideal: 1080, min: 360 },
          frameRate: { ideal: 30, max: 30 },
        },
      })
        .then(stream => {
          if (isCancelled) {
            stream.getTracks().forEach(track => track.stop());
            return;
          }
          streamRef.current = stream;
          if (videoRef.current) videoRef.current.srcObject = stream;
          setCameraPermissionError(null);
        }).catch(err => {
          console.warn("Camera preview unavailable or permission dismissed:", err?.name || err?.message);
          if (!isCancelled) {
            setCameraPermissionError("Camera access not enabled. You can join with camera off or allow camera access in your browser.");
            setPreJoinCam(false);
          }
        });
    }

    return () => {
      isCancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
    };
  }, [isReady, preJoinCam]);

  const requestCameraAccess = async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1920, min: 640 },
          height: { ideal: 1080, min: 360 },
          frameRate: { ideal: 30, max: 30 },
        },
      });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraPermissionError(null);
      setPreJoinCam(true);
    } catch (err: any) {
      console.warn("Camera permission request rejected:", err?.message || err);
      setCameraPermissionError("Camera permission denied. Please allow camera permissions in browser settings if you wish to use video.");
      setPreJoinCam(false);
    }
  };

  const handleJoin = async () => {
    if (!name.trim() || !room || isJoining) return;
    // Synchronously unlock unmuted HTML5 keepalive + Web Audio context inside the tap/click gesture
    unlockMobileBackgroundAudio();
    unlockMeetingAudioContext(getSavedUltraCleanAudio() ? 48000 : undefined);
    setIsJoining(true);
    setJoinError(null);
    purgeLegacyHostFlags(room);

    // Save guest name for convenience
    try {
      localStorage.setItem('forum_guest_username', name.trim());
    } catch {}

    // Enforce single-tab-per-room policy across both signed-in and guest sessions
    await probeActiveTabInRoom(room, 160).catch(() => {});
    replacedByOtherTabRef.current = false;
    setIsSessionReplaced(false);
    setIsDuplicateSessionOpen(false);
    claimRoomTabLock(room, name.trim());

    // Update live presence to In Meeting if user is authenticated (preserve previous non-meeting status)
    if (user) {
      getDoc(doc(db, 'userProfiles', user.uid))
        .then((snap) => {
          const curStatus = snap.exists() ? snap.data()?.status : 'available';
          const prevStatus =
            curStatus && curStatus !== 'in_meeting' && curStatus !== 'offline'
              ? curStatus
              : snap.data()?.previousStatus && snap.data()?.previousStatus !== 'in_meeting'
                ? snap.data()?.previousStatus
                : 'available';
          return setDoc(
            doc(db, 'userProfiles', user.uid),
            {
              status: 'in_meeting',
              previousStatus: prevStatus,
              currentRoomId: room,
              inMeetingHeartbeat: Date.now(),
              isOnline: true,
              lastSeen: new Date().toISOString(),
            },
            { merge: true }
          );
        })
        .catch((err) => {
          console.warn("Could not update user profile status:", err);
        });
    }

    try {
      const myCreatorToken = getRoomCreatorToken(room);
      const pmiOwnerUid = getPmiOwnerUid(room);

      // Resolve scheduled/recent meeting ownership record directly if not loaded yet
      let resolvedMeetingDoc = meetingDetails;
      if (!resolvedMeetingDoc) {
        try {
          const directSnap = await getDoc(doc(db, 'meetings', room));
          if (directSnap.exists()) {
            meetingDocIdRef.current = directSnap.id;
            resolvedMeetingDoc = directSnap.data();
            setMeetingDetails(resolvedMeetingDoc);
          } else {
            const q = query(collection(db, 'meetings'), where('roomId', '==', room));
            const snap = await getDocs(q);
            if (!snap.empty) {
              meetingDocIdRef.current = snap.docs[0].id;
              resolvedMeetingDoc = snap.docs[0].data();
              setMeetingDetails(resolvedMeetingDoc);
            }
          }
        } catch {}
      }

      let existingRoomData: any = null;
      try {
        const roomSnap = await Promise.race([
          getDoc(doc(db, 'rooms', room)),
          new Promise<null>((res) => setTimeout(() => res(null), 1800))
        ]);
        if (roomSnap && roomSnap.exists()) {
          existingRoomData = roomSnap.data();
        }
      } catch {}

      const isPmiRoom = room.startsWith('pmi-');
      const hasValidMeetingRecord = Boolean(resolvedMeetingDoc || existingRoomData || isPmiRoom || getRoomCreatorToken(room));
      if (!hasValidMeetingRecord) {
        setIsJoining(false);
        setJoinError("This meeting code does not exist or has not been created on Komu Forum. Please check your meeting link.");
        releaseRoomTabLock(room);
        return;
      }

      let hostDetected = false;
      if (pmiOwnerUid) {
        const ownsPmi = Boolean(user?.uid && user.uid === pmiOwnerUid);
        const transferredAway = Boolean(
          existingRoomData?.hostTransferredAt &&
          existingRoomData?.hostId &&
          existingRoomData.hostId !== user?.uid
        );
        hostDetected = ownsPmi ? !transferredAway : doesUserOwnMeetingRecord(existingRoomData, user, myCreatorToken);
      } else if (existingRoomData) {
        const matchesRoom = doesUserOwnMeetingRecord(existingRoomData, user, myCreatorToken);
        const matchesOriginalOwner = Boolean(
          !existingRoomData.hostTransferredAt && doesUserOwnMeetingRecord(resolvedMeetingDoc, user, myCreatorToken)
        );
        hostDetected = matchesRoom || matchesOriginalOwner;
      } else if (resolvedMeetingDoc) {
        hostDetected = doesUserOwnMeetingRecord(resolvedMeetingDoc, user, myCreatorToken);
      } else if (myCreatorToken) {
        hostDetected = true;
      }

      let hostPrefRequireWaitingRoom = false;
      try {
        if (user?.uid) {
          const saved = localStorage.getItem(`settings_${user.uid}`);
          if (saved) {
            hostPrefRequireWaitingRoom = JSON.parse(saved)?.requireWaitingRoom === true;
          }
        }
      } catch {}

      const roomLobbyRequired =
        existingRoomData && typeof existingRoomData.lobby === 'boolean'
          ? existingRoomData.lobby === true
          : resolvedMeetingDoc?.waitingRoom === true || (hostDetected && hostPrefRequireWaitingRoom);

      const targetMeetingId = meetingDocIdRef.current || room;
      const nowMs = Date.now();
      const myOwnerKey = user?.uid || (myCreatorToken ? `creator:${myCreatorToken}` : '');
      const myOwnerName = user?.displayName || user?.email?.split('@')[0] || name.trim() || 'Host';

      // Only the verified room owner initializes or updates host ownership fields
      if (hostDetected && room) {
        const existingHostId = existingRoomData?.hostId || resolvedMeetingDoc?.hostId || myOwnerKey;
        const resolvedHostId = existingRoomData?.hostTransferredAt ? existingHostId : (myOwnerKey || existingHostId);
        const isRecurringRoom = Boolean(
          resolvedMeetingDoc?.isRecurring === true ||
          (resolvedMeetingDoc?.recurrence && resolvedMeetingDoc.recurrence !== 'none')
        );

        const meetingWrite = setDoc(doc(db, 'meetings', targetMeetingId), {
          roomId: room,
          title: resolvedMeetingDoc?.title || (pmiOwnerUid ? 'Personal Meeting Room' : `Meeting ${room}`),
          ...(resolvedMeetingDoc?.hostId ? {} : { hostId: resolvedHostId }),
          ...(resolvedMeetingDoc?.originalHostId ? {} : { originalHostId: myOwnerKey || resolvedHostId }),
          ...(resolvedMeetingDoc?.hostEmail ? {} : { hostEmail: user?.email || '' }),
          ...(resolvedMeetingDoc?.hostName ? {} : { hostName: myOwnerName }),
          ...(resolvedMeetingDoc?.createdBy ? {} : { createdBy: user?.email || myOwnerName }),
          ...(myCreatorToken && !resolvedMeetingDoc?.creatorToken ? { creatorToken: myCreatorToken } : {}),
          isMeeting: true,
          ...(user?.uid ? {
            participants: arrayUnion(user.uid),
            reminderSubscribers: arrayUnion(user.uid),
          } : {}),
          ...(!resolvedMeetingDoc?.startTime ? { startTime: Timestamp.now() } : {}),
          ...(!resolvedMeetingDoc?.createdAt ? { createdAt: serverTimestamp() } : {}),
          lastJoinedAt: serverTimestamp(),
          lastActiveAtMs: nowMs,
          endedAtMs: null,
          status: 'active',
        }, { merge: true }).catch(() => {});

        const roomWritePayload: Record<string, any> = {
          ...(existingRoomData?.createdAt ? {} : { createdAt: nowMs }),
          ...(existingRoomData?.hostKey ? {} : { hostKey: resolvedMeetingDoc?.hostKey || String(Math.floor(100000 + Math.random() * 900000)) }),
          ...(existingRoomData?.originalHostId ? {} : { originalHostId: pmiOwnerUid || resolvedMeetingDoc?.hostId || myOwnerKey }),
          ...(resolvedMeetingDoc?.createdBy || user?.email ? { createdBy: resolvedMeetingDoc?.createdBy || user?.email || myOwnerName } : {}),
          ...(myCreatorToken && !existingRoomData?.creatorToken ? { creatorToken: myCreatorToken } : {}),
          ...(typeof existingRoomData?.lobby === 'boolean' ? {} : { lobby: roomLobbyRequired }),
          ...(existingRoomData?.whiteboardSavePolicy ? {} : { whiteboardSavePolicy: getInitialWhiteboardSavePolicy(user?.uid) }),
          ...(isRecurringRoom ? { recurrence: resolvedMeetingDoc?.recurrence || 'daily', isRecurring: true } : {}),
          ...(pmiOwnerUid || isRecurringRoom ? { isReusable: true } : {}),
          status: 'active',
          hostEnded: false,
          endedAtMs: null,
          lastActiveAtMs: nowMs,
        };
        if (!existingRoomData || !existingRoomData.hostTransferredAt) {
          roomWritePayload.hostId = myOwnerKey || existingRoomData?.hostId || '';
          roomWritePayload.hostEmail = user?.email || existingRoomData?.hostEmail || '';
          roomWritePayload.hostName = myOwnerName;
          roomWritePayload.admittedList = arrayUnion(...[myOwnerKey, user?.email, myOwnerName].filter(Boolean));
        }
        const roomWrite = setDoc(doc(db, 'rooms', room), roomWritePayload, { merge: true }).catch(() => {});
        // Wait briefly so room ownership docs & active status exist in Firestore before token verification
        await Promise.race([
          Promise.allSettled([meetingWrite, roomWrite]),
          new Promise((res) => setTimeout(res, 1500)),
        ]);
      } else if (user?.uid && room) {
        // Non-host signed-in participants record participation & auto-subscribe to future reminders; never overwrite hostId
        if (resolvedMeetingDoc) {
          const emailLower = user.email?.toLowerCase();
          updateDoc(doc(db, 'meetings', targetMeetingId), {
            participants: arrayUnion(user.uid),
            acceptedUids: arrayUnion(user.uid),
            reminderSubscribers: arrayUnion(user.uid),
            ...(emailLower ? { invitedEmails: arrayUnion(emailLower) } : {}),
            lastJoinedAt: serverTimestamp(),
            lastActiveAtMs: nowMs,
          }).catch(() => {});
        }
        void user.getIdToken().then((token) => syncPushSubscriptionIfGranted(token)).catch(() => {});
      }

      const metadata = JSON.stringify({ 
        pending: !hostDetected && roomLobbyRequired,
        avatar: getHighResAvatarUrl(user?.photoURL),
        displayName: name.trim(),
        isHost: hostDetected,
        uid: user?.uid || "",
        email: user?.email || "",
      });

      streamRef.current?.getTracks().forEach(track => track.stop());
      streamRef.current = null;

      const uniqueIdentity = `${name.trim()}#${Math.floor(1000 + Math.random() * 9000)}`;
      const authHeaders = await buildLiveKitAuthHeaders();

      let tokenData: any = null;
      let lastFetchErr: any = null;

      for (let attempt = 1; attempt <= 3; attempt++) {
        let postTimeoutId: ReturnType<typeof setTimeout> | null = null;
        try {
          const postController = new AbortController();
          postTimeoutId = setTimeout(
            () => postController.abort(new Error('Token request timed out')),
            15000
          );
          const postResp = await fetch('/api/get-participant-token', {
            signal: postController.signal,
            method: 'POST',
            headers: authHeaders,
            cache: 'no-store',
            body: JSON.stringify({
              room,
              username: uniqueIdentity,
              metadata,
              creatorToken: myCreatorToken || '',
            }),
          });
          clearTimeout(postTimeoutId);
          postTimeoutId = null;

          if (postResp.ok) {
            tokenData = await postResp.json();
            if (tokenData?.token) break;
          } else {
            const errJson = await postResp.json().catch(() => null);
            const rawErr = errJson?.error;
            const errMsg =
              typeof rawErr === 'string'
                ? rawErr
                : rawErr?.message || errJson?.message || `Server returned ${postResp.status}`;
            lastFetchErr = new Error(errMsg);
            if (postResp.status === 400 || postResp.status === 401 || postResp.status === 403 || postResp.status === 429) {
              break;
            }
          }
        } catch (fetchErr: any) {
          if (postTimeoutId) clearTimeout(postTimeoutId);
          const fetchErrMsg = String(fetchErr?.message || fetchErr || '');
          if (
            fetchErr?.name === 'AbortError' ||
            /signal is aborted|aborted without reason|token request timed out/i.test(fetchErrMsg)
          ) {
            lastFetchErr = new Error('Connection timed out while contacting the conference server.');
          } else {
            lastFetchErr = fetchErr;
          }
        }
        if (attempt < 3) {
          await new Promise((res) => setTimeout(res, 400 * attempt));
        }
      }

      if (!tokenData?.token) {
        releaseRoomTabLock(room);
        throw new Error(lastFetchErr?.message || "Could not retrieve access token from the conference server. Please check your connection and retry.");
      }

      let curRolloutDone = preferences?.meetingThemeRolloutV1 === true;
      if (user?.uid && preferences === null) {
        try {
          const prefSnap = await Promise.race([
            getDoc(doc(db, 'users', user.uid)),
            new Promise<null>((res) => setTimeout(() => res(null), 1200)),
          ]);
          if (prefSnap && prefSnap.exists()) {
            const prefData = prefSnap.data() as any;
            curRolloutDone = prefData?.meetingThemeRolloutV1 === true;
          }
        } catch {}
      }

      const resolvedServerUrl = String(tokenData.serverUrl || import.meta.env.VITE_LIVEKIT_URL || '').trim();
      if (!resolvedServerUrl) {
        releaseRoomTabLock(room);
        throw new Error("LiveKit server URL is not configured. Please check server environment variables.");
      }

      pageUnloadingRef.current = false;
      intentionalExitRef.current = false;
      setConnectionLostNotice(null);
      setPostMeetingFeedback(null);

      if (user?.uid) {
        if (!curRolloutDone && rolloutAssignedKeyRef.current !== user.uid) {
          rolloutAssignedKeyRef.current = user.uid;
          const picked = pickWeightedRandomMeetingTheme();
          setMeetingTheme(picked);
          saveMeetingTheme(picked);
          void updatePreferences({
            meetingTheme: picked,
            meetingThemeRolloutV1: true,
            lastRoom: room,
            lastJoinedAt: new Date().toISOString(),
          });
        } else {
          void updatePreferences({
            lastRoom: room,
            lastJoinedAt: new Date().toISOString(),
          });
        }
      } else if (!hasGuestThemeRolloutDone() && rolloutAssignedKeyRef.current !== 'guest') {
        rolloutAssignedKeyRef.current = 'guest';
        const picked = pickWeightedRandomMeetingTheme();
        setMeetingTheme(picked);
        saveMeetingTheme(picked);
        markGuestThemeRolloutDone();
      }

      setLivekitServerUrl(resolvedServerUrl);
      setToken(tokenData.token);
      setIsReady(true);
      void recordMeetingJoinVisit({
        roomId: room,
        isSignedIn: Boolean(user?.uid),
      });
    } catch (e: any) {
      console.error("[MeetingPage] Join Error:", e);
      stopMobileBackgroundAudio();
      releaseRoomTabLock(room);
      const rawMsg = typeof e?.message === 'string' ? e.message.trim() : '';
      const isAbortOrNetwork =
        e?.name === 'AbortError' ||
        /^(failed to fetch|networkerror|load failed|the user aborted|signal is aborted|aborted|connection timed out|token request timed out)/i.test(rawMsg);
      const isActionableMsg = Boolean(
        rawMsg &&
        !isAbortOrNetwork &&
        rawMsg.length <= 220
      );
      const resolvedMsg = isActionableMsg
        ? rawMsg
        : "Could not connect to the meeting room right now. Please try again.";
      setJoinError(resolvedMsg);
      const isExpectedState =
        isAbortOrNetwork ||
        /(already ended|room.*required|enter your name|host key|not started|locked|denied|permission)/i.test(rawMsg);
      if (!isExpectedState) {
        void reportErrorAutomatically({
          errorMessage: rawMsg || resolvedMsg,
          source: 'Meeting Join',
          roomId: room || 'meeting',
          stack: typeof e?.stack === 'string' ? e.stack : '',
          ignoreNoise: true,
        });
      }
    } finally {
      setIsJoining(false);
    }
  };

  const rejoinSilentlyAfterLock = useCallback(async (): Promise<boolean> => {
    if (!room || !name.trim() || intentionalExitRef.current || pageUnloadingRef.current || isRejoiningCallRef.current) return false;
    isRejoiningCallRef.current = true;
    setConnectionLostNotice('reconnecting');
    try {
      const pmiOwnerUid = getPmiOwnerUid(room);
      const myCreatorToken = getRoomCreatorToken(room);
      const isVerifiedHost = Boolean(
        (pmiOwnerUid && user?.uid === pmiOwnerUid) ||
        doesUserOwnMeetingRecord(meetingDetails, user, myCreatorToken)
      );
      const metadata = JSON.stringify({
        pending: false,
        avatar: getHighResAvatarUrl(user?.photoURL),
        isHost: isVerifiedHost,
        uid: user?.uid || "",
        email: user?.email || "",
      });
      const uniqueIdentity = `${name.trim()}#${Math.floor(1000 + Math.random() * 9000)}`;
      const authHeaders = await buildLiveKitAuthHeaders();
      const postResp = await fetch('/api/get-participant-token', {
        method: 'POST',
        headers: authHeaders,
        cache: 'no-store',
        body: JSON.stringify({
          room,
          username: uniqueIdentity,
          metadata,
          creatorToken: myCreatorToken || '',
        }),
      });
      const tokenData = postResp.ok ? await postResp.json() : null;
      if (tokenData?.token && !intentionalExitRef.current && !pageUnloadingRef.current) {
        if (tokenData.serverUrl) {
          setLivekitServerUrl(String(tokenData.serverUrl).trim());
        }
        setToken(tokenData.token);
        setConnectionLostNotice(null);
        return true;
      } else {
        setConnectionLostNotice('disconnected');
        return false;
      }
    } catch {
      setConnectionLostNotice('disconnected');
      return false;
    } finally {
      isRejoiningCallRef.current = false;
    }
  }, [room, name, user, meetingDetails]);

  useEffect(() => {
    if (!isReady || !connectionLostNotice) return;
    const handleWakeReconnect = () => {
      if (!intentionalExitRef.current && !pageUnloadingRef.current && !isSessionReplacedRef.current) {
        void rejoinSilentlyAfterLock();
      }
    };
    const retryTimer = window.setTimeout(() => {
      if (connectionLostNotice === 'disconnected' && !intentionalExitRef.current && !pageUnloadingRef.current && !isSessionReplacedRef.current) {
        void rejoinSilentlyAfterLock();
      }
    }, 5500);
    document.addEventListener('visibilitychange', handleWakeReconnect);
    window.addEventListener('online', handleWakeReconnect);
    return () => {
      window.clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', handleWakeReconnect);
      window.removeEventListener('online', handleWakeReconnect);
    };
  }, [isReady, connectionLostNotice, rejoinSilentlyAfterLock]);

  const liveKitRoomOptions = useMemo(() => {
    const mobileDevice =
      typeof window !== 'undefined' && (isMobileBrowser() || window.innerWidth < 768);
    return {
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: {
        resolution: mobileDevice
          ? { ...VideoPresets.h540.resolution, frameRate: 24 }
          : { ...VideoPresets.h720.resolution, frameRate: 30 },
      },
      publishDefaults: {
        videoCodec: 'h264' as const,
        backupCodec: true,
        videoSimulcastLayers: [
          VideoPresets.h360
        ],
        videoEncoding: mobileDevice
          ? {
              maxBitrate: 1_200_000,
              maxFramerate: 24,
            }
          : {
              maxBitrate: 3_000_000,
              maxFramerate: 30,
            },
        screenShareEncoding: {
          maxBitrate: 5_000_000,
          maxFramerate: 30,
        },
        screenShareSimulcastLayers: [
          ScreenSharePresets.h1080fps30,
          ScreenSharePresets.h720fps15,
        ],
        degradationPreference: 'balanced' as const,
        audioPreset:
          getSavedAudioSoundMode() === 'performance'
            ? (getSavedUltraCleanAudio() ? AudioPresets.musicHighQualityStereo : AudioPresets.musicStereo)
            : AudioPresets.speech,
        dtx: getSavedAudioSoundMode() !== 'performance',
        red: true,
        stopMicTrackOnMute: false,
      },
      audioCaptureDefaults: getCaptureOptionsForSoundMode(
        getSavedAudioSoundMode(),
        true,
        true,
        undefined,
        getSavedUltraCleanAudio()
      )
    };
  }, []);

  if (postMeetingFeedback) {
    return (
      <Suspense fallback={null}>
        <PostMeetingFeedbackView
          roomId={postMeetingFeedback.roomId}
          sessionSid={postMeetingFeedback.sessionSid}
          meetingTitle={postMeetingFeedback.meetingTitle}
          hostName={postMeetingFeedback.hostName}
          durationSeconds={postMeetingFeedback.durationSeconds}
          user={user}
          transcriptSnapshot={postMeetingFeedback.transcriptSnapshot}
          participants={postMeetingFeedback.participants}
          initialAiSummary={postMeetingFeedback.initialAiSummary}
          onLogin={login}
          onRejoin={() => {
            intentionalExitRef.current = false;
            pageUnloadingRef.current = false;
            replacedByOtherTabRef.current = false;
            setPostMeetingFeedback(null);
            setIsReady(false);
            setToken('');
          }}
          onDone={() => {
            const dest = postMeetingFeedback.destination;
            setPostMeetingFeedback(null);
            navigate(dest);
          }}
        />
      </Suspense>
    );
  }

  if (!isReady) {
    return (
      <PreJoinLobby
        room={room}
        name={name}
        onNameChange={setName}
        user={user}
        onLogin={login}
        meetingDetails={meetingDetails}
        preJoinMic={preJoinMic}
        onToggleMic={() => setPreJoinMic((prev) => !prev)}
        preJoinCam={preJoinCam}
        onToggleCam={() => setPreJoinCam((prev) => !prev)}
        preJoinBg={preJoinBg}
        onToggleBg={() => setPreJoinBg((prev) => (prev === 'none' ? 'blur' : 'none'))}
        cameraPermissionError={cameraPermissionError}
        onRequestCameraAccess={requestCameraAccess}
        videoRef={videoRef}
        isMirrored={getSavedVideoMirroring(user?.uid)}
        isJoining={isJoining}
        joinError={joinError}
        peerTabLock={peerTabLock}
        meetingTheme={meetingTheme}
        onChangeMeetingTheme={handleChangeMeetingTheme}
        meetingWaveColor={meetingWaveColor}
        onChangeMeetingWaveColor={handleChangeMeetingWaveColor}
        onBack={() => {
          streamRef.current?.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          releaseRoomTabLock(room);
          navigate(user ? '/dashboard' : '/');
        }}
        onJoin={handleJoin}
      />
    );
  }


  if (token === "") {
    return (
      <div className="flex h-screen items-center justify-center bg-bg-light">
        <div className="w-10 h-10 border-[3px] border-accent-blue border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  const serverUrl = livekitServerUrl || import.meta.env.VITE_LIVEKIT_URL || "";

  if (!serverUrl) {
    return (
      <div className="min-h-screen bg-[#FBFBFA] flex flex-col items-center justify-center p-6 text-center space-y-4">
        <p className="text-sm font-medium text-slate-800">Conference server URL is not configured.</p>
        <button
          type="button"
          onClick={() => {
            setIsReady(false);
            setToken('');
          }}
          className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-medium cursor-pointer"
        >
          Back to lobby
        </button>
      </div>
    );
  }

  return (
    <main className={cn(
      "fixed inset-0 h-[100dvh] w-full overflow-hidden select-none transition-colors duration-200",
      isBright ? "bg-[#FBFBFA] text-slate-900" : "bg-[#13111C] text-white dark-theme"
    )}>
    <LiveKitRoom
      video={false}
      audio={false}
      token={token}
      serverUrl={serverUrl}
      connect={!isSessionReplaced && !isDuplicateSessionOpen}
      options={liveKitRoomOptions}
      onConnected={() => {
        pageUnloadingRef.current = false;
        callStartedAtRef.current = Date.now();
        setConnectionLostNotice(null);
      }}
      onError={(lkErr) => {
        const msg = String(lkErr?.message || lkErr || '');
        const lower = msg.toLowerCase();
        console.warn('[LiveKitRoom] Room error notice:', msg);
        if (intentionalExitRef.current || pageUnloadingRef.current || isSessionReplacedRef.current) {
          return;
        }
        if (lower.includes('user gesture') || lower.includes('activating capture')) {
          return;
        }
        if (lower.includes('401') || lower.includes('notallowed') || lower.includes('invalid token') || lower.includes('signal connection')) {
          if (callStartedAtRef.current === 0) {
            stopMobileBackgroundAudio();
            if (room) releaseRoomTabLock(room);
            setJoinError('Could not establish signal connection to the conference server. Check LiveKit server credentials or retry.');
            setIsReady(false);
            setToken('');
            return;
          }
          setConnectionLostNotice('reconnecting');
          void rejoinSilentlyAfterLock();
        }
      }}
      onDisconnected={(reason) => {
        if (replacedByOtherTabRef.current || isSessionReplacedRef.current) {
          setConnectionLostNotice(null);
          return;
        }
        if (reason === DisconnectReason.DUPLICATE_IDENTITY && !intentionalExitRef.current) {
          replacedByOtherTabRef.current = true;
          setIsSessionReplaced(true);
          setIsDuplicateSessionOpen(true);
          setConnectionLostNotice(null);
          return;
        }

        const isHardDisconnect =
          reason === DisconnectReason.PARTICIPANT_REMOVED ||
          reason === DisconnectReason.ROOM_DELETED;

        if (intentionalExitRef.current || pageUnloadingRef.current || isHardDisconnect) {
          stopMobileBackgroundAudio();
          if (room) releaseRoomTabLock(room);
          setConnectionLostNotice(null);
          if (user?.uid) {
            setDoc(
              doc(db, 'userProfiles', user.uid),
              {
                status: 'available',
                currentRoomId: null,
                inMeetingHeartbeat: null,
                isOnline: true,
                lastSeen: new Date().toISOString(),
              },
              { merge: true }
            ).catch(() => {});
          }
          setPostMeetingFeedback({
            roomId: room || '',
            meetingTitle: meetingDetails?.title || `Room ${room || ''}`,
            destination: user ? '/dashboard' : '/',
            hostName: sessionSummaryDataRef.current.hostName || meetingDetails?.hostName || '',
            durationSeconds: Math.max(0, Math.round((Date.now() - callStartedAtRef.current) / 1000)),
            transcriptSnapshot: sessionSummaryDataRef.current.transcriptSnapshot,
            participants: sessionSummaryDataRef.current.participants,
            initialAiSummary: sessionSummaryDataRef.current.initialAiSummary,
          });
          setIsReady(false);
          setToken('');
          return;
        }

        // Transient drop (tab switch, Chrome backgrounding, lock screen, or network handoff): reconnect silently even when hidden
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
          void rejoinSilentlyAfterLock();
        } else {
          setConnectionLostNotice('reconnecting');
          window.setTimeout(() => {
            if (!intentionalExitRef.current && !pageUnloadingRef.current && !isSessionReplacedRef.current) {
              void rejoinSilentlyAfterLock();
            }
          }, 1200);
        }
      }}
      className="h-full w-full"
    >
      <div className="flex flex-col h-full relative">
        <AIEnhancementFilterDefs />
        <MeetingRoomHeader 
          isRecording={isRecording} 
        />
        <AnimatePresence>
          {connectionLostNotice && !isDuplicateSessionOpen && (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              className={cn(
                "fixed bottom-[84px] sm:bottom-[94px] left-1/2 -translate-x-1/2 z-[235] flex items-center gap-2.5 px-4 py-2 rounded-2xl shadow-xl backdrop-blur-xl max-w-[calc(100vw-1.5rem)]",
                isBright ? "bg-white/95 text-slate-900 border border-[#EAE5F3]" : "bg-[#1C1B24]/96 text-white border border-white/10"
              )}
            >
              {connectionLostNotice === 'reconnecting' ? (
                <Loader2 size={14} className={cn("animate-spin shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />
              ) : (
                <Radio size={14} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />
              )}
              <span className="text-xs font-medium truncate">
                {connectionLostNotice === 'reconnecting'
                  ? 'Reconnecting your call...'
                  : 'Connection paused'}
              </span>
              {connectionLostNotice !== 'reconnecting' && (
                <button
                  type="button"
                  onClick={() => void rejoinSilentlyAfterLock()}
                  className="px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0 bg-[#5B2E91] hover:bg-[#4B247A] text-white"
                >
                  Reconnect
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        <MeetingRoomContent 
          room={room || ""} 
          videoDevices={videoDevices} 
          audioDevices={audioDevices} 
          speakerDevices={speakerDevices}
          initialBg={preJoinBg}
          initialMic={preJoinMic}
          initialCam={preJoinCam}
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          meetingDetails={meetingDetails}
          meetingTheme={meetingTheme}
          onChangeMeetingTheme={handleChangeMeetingTheme}
          meetingWaveColor={meetingWaveColor}
          onChangeMeetingWaveColor={handleChangeMeetingWaveColor}
          shouldShowThemeTip={shouldShowThemeTip}
          onDismissThemeTip={handleDismissThemeTip}
          onRecordingChange={setIsRecording}
          sessionSummaryDataRef={sessionSummaryDataRef}
          isDuplicateSessionOpen={isDuplicateSessionOpen}
          setIsDuplicateSessionOpen={setIsDuplicateSessionOpen}
          isSessionReplaced={isSessionReplaced}
          setIsSessionReplaced={setIsSessionReplaced}
          onResetTabLockFlag={() => {
            replacedByOtherTabRef.current = false;
          }}
          onRequestTokenRefresh={rejoinSilentlyAfterLock}
          onClaimTabLock={(holderName) => {
            if (room) claimRoomTabLock(room, holderName);
          }}
          onMarkIntentionalExit={() => {
            pageUnloadingRef.current = true;
            intentionalExitRef.current = true;
            if (room) releaseRoomTabLock(room);
          }}
          onExitToFeedback={(destination: string, summaryData) => {
            intentionalExitRef.current = true;
            replacedByOtherTabRef.current = false;
            if (room) releaseRoomTabLock(room);
            setIsDuplicateSessionOpen(false);
            setIsSessionReplaced(false);
            setConnectionLostNotice(null);
            const resolved = summaryData || sessionSummaryDataRef.current;
            setPostMeetingFeedback({
              roomId: room || '',
              sessionSid: resolved.sessionSid,
              meetingTitle: meetingDetails?.title || `Room ${room || ''}`,
              destination,
              hostName: resolved.hostName || meetingDetails?.hostName || '',
              durationSeconds: Math.max(0, Math.round((Date.now() - callStartedAtRef.current) / 1000)),
              transcriptSnapshot: resolved.transcriptSnapshot,
              participants: resolved.participants,
              initialAiSummary: resolved.initialAiSummary,
            });
            setIsReady(false);
            setToken('');
          }}
        />
      </div>
    </LiveKitRoom>
    </main>
  );
}

function MeetingRoomHeader({ isRecording }: { isRecording: boolean }) {
  if (!isRecording) return null;
  return (
    <header className="hidden md:flex fixed top-3.5 left-4 z-30 pointer-events-none">
      <div className="flex items-center gap-2 px-3 py-1.5 bg-red-500/20 text-red-400 rounded-xl text-xs font-medium backdrop-blur-md">
        <div className="w-2 h-2 bg-red-500 rounded-full" />
        <span>REC</span>
      </div>
    </header>
  );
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
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  };
  console.warn('Firestore Error:', JSON.stringify(errInfo));
}

const CallElapsedClock = React.memo(function CallElapsedClock() {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  const mins = Math.floor(elapsedSeconds / 60);
  const secs = elapsedSeconds % 60;
  return (
    <span className="tabular-nums">
      {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
    </span>
  );
});

const UnmutedSilenceAlert = React.memo(function UnmutedSilenceAlert({
  localParticipant,
  isMicEnabled,
  isAppAudioSharing,
  isSidebarOpenOnDesktop,
  sidebarWidthStyle,
  onOpenMicTest,
  isBright = false,
}: {
  localParticipant?: Participant | null;
  isMicEnabled: boolean;
  isAppAudioSharing: boolean;
  isSidebarOpenOnDesktop: boolean;
  sidebarWidthStyle: string;
  onOpenMicTest: () => void;
  isBright?: boolean;
}) {
  const localVoice = useVoiceActivity(localParticipant);
  const [showWarning, setShowWarning] = useState(false);
  const silenceDurationRef = useRef(0);
  const dismissedPermanentlyRef = useRef(false);

  useEffect(() => {
    if (dismissedPermanentlyRef.current) {
      setShowWarning(false);
      return;
    }
    if (!localParticipant?.isMicrophoneEnabled || !isMicEnabled || isAppAudioSharing) {
      setShowWarning(false);
      silenceDurationRef.current = 0;
      return;
    }
    if (localVoice.volume > 8) {
      setShowWarning(false);
      silenceDurationRef.current = 0;
      return;
    }
    const timer = setInterval(() => {
      if (dismissedPermanentlyRef.current) return;
      silenceDurationRef.current += 1;
      if (silenceDurationRef.current >= 5) {
        setShowWarning(true);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [localParticipant?.isMicrophoneEnabled, isMicEnabled, isAppAudioSharing, localVoice.volume]);

  useEffect(() => {
    if (!showWarning) return;
    const timer = setTimeout(() => {
      dismissedPermanentlyRef.current = true;
      setShowWarning(false);
    }, 6000);
    return () => clearTimeout(timer);
  }, [showWarning]);

  return (
    <AnimatePresence>
      {showWarning && (
        <div
          style={isSidebarOpenOnDesktop ? { width: `calc(100% - ${sidebarWidthStyle})`, left: 0 } : undefined}
          className={cn(
            "fixed bottom-[84px] sm:bottom-[94px] z-50 flex items-center justify-center pointer-events-none transition-all duration-300 px-3",
            isSidebarOpenOnDesktop ? "left-0" : "inset-x-0"
          )}
        >
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className={cn(
              "pointer-events-auto flex items-center gap-2.5 px-3.5 py-2 rounded-2xl shadow-xl md:backdrop-blur-md text-xs font-normal max-w-[calc(100vw-1.5rem)]",
              isBright
                ? "bg-white/95 text-slate-900 border border-[#EAE5F3]"
                : "bg-[#1C1B24]/95 text-slate-200 border border-white/10"
            )}
          >
            <span className={cn("select-none truncate", isBright ? "text-slate-700" : "text-slate-200")}>
              Mic is unmuted · no input detected
            </span>
            <button
              type="button"
              onClick={() => {
                dismissedPermanentlyRef.current = true;
                setShowWarning(false);
                onOpenMicTest();
              }}
              className="px-3 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 bg-[#5B2E91] hover:bg-[#4B247A] text-white"
            >
              Test Mic
            </button>
            <button
              type="button"
              onClick={() => {
                dismissedPermanentlyRef.current = true;
                setShowWarning(false);
              }}
              className={cn(
                "p-1 rounded-lg transition-colors cursor-pointer shrink-0",
                isBright ? "text-slate-400 hover:text-slate-700" : "text-slate-400 hover:text-white"
              )}
              title="Dismiss alert"
            >
              <X size={13} />
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
});

function MeetingRoomContent({ room, videoDevices, audioDevices, speakerDevices, initialBg, initialMic, initialCam, activeTab, setActiveTab, meetingDetails, meetingTheme = 'dark', onChangeMeetingTheme, meetingWaveColor = 'blue', onChangeMeetingWaveColor, shouldShowThemeTip = false, onDismissThemeTip, onRecordingChange, sessionSummaryDataRef, isDuplicateSessionOpen = false, setIsDuplicateSessionOpen, isSessionReplaced = false, setIsSessionReplaced, onResetTabLockFlag, onRequestTokenRefresh, onClaimTabLock, onMarkIntentionalExit, onExitToFeedback }: { room: string, videoDevices: any[], audioDevices: any[], speakerDevices: any[], initialBg: 'none' | 'blur' | 'image', initialMic: boolean, initialCam: boolean, activeTab: any, setActiveTab: (t: any) => void, meetingDetails: any, meetingTheme?: 'dark' | 'light', onChangeMeetingTheme?: (next: 'dark' | 'light') => void, meetingWaveColor?: MeetingWaveColorId, onChangeMeetingWaveColor?: (next: MeetingWaveColorId) => void, shouldShowThemeTip?: boolean, onDismissThemeTip?: () => void, onRecordingChange?: (recording: boolean) => void, sessionSummaryDataRef?: React.MutableRefObject<{ sessionSid?: string; transcriptSnapshot: string; participants: string[]; initialAiSummary?: string; hostName?: string }>, isDuplicateSessionOpen?: boolean, setIsDuplicateSessionOpen?: React.Dispatch<React.SetStateAction<boolean>>, isSessionReplaced?: boolean, setIsSessionReplaced?: React.Dispatch<React.SetStateAction<boolean>>, onResetTabLockFlag?: () => void, onRequestTokenRefresh?: () => Promise<boolean>, onClaimTabLock?: (holderName: string) => void, onMarkIntentionalExit?: () => void, onExitToFeedback?: (destination: string, summaryData?: { sessionSid?: string; transcriptSnapshot: string; participants: string[]; initialAiSummary?: string; hostName?: string }) => void }) {
  const isBright = meetingTheme === 'light';
  const navigate = useNavigate();
  const { user, loading, komuUser, preferences, updatePreferences } = useAuth();
  const lkRoom = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const remoteParticipants = useRemoteParticipants();
  const { chatMessages, send: sendChat } = useChat();
  const connectionState = useConnectionState();
  const safeSendData = useCallback(
    (
      sendFn: ((payload: Uint8Array, options?: { reliable?: boolean }) => Promise<void>) | undefined,
      data: unknown,
      reliable = true
    ) => {
      if (!sendFn || lkRoom?.state !== ConnectionState.Connected) return;
      try {
        const bytes =
          data instanceof Uint8Array
            ? data
            : typeof data === 'string'
              ? new TextEncoder().encode(data)
              : new TextEncoder().encode(JSON.stringify(data));
        Promise.resolve(sendFn(bytes, { reliable })).catch(() => {});
      } catch {}
    },
    [lkRoom]
  );
  const { send: sendHandRaise, message: handRaiseMessage } = useDataChannel("hand-raise");
  const { send: sendReactionData, message: reactionMessage } = useDataChannel("reaction");

  // Idle & session-cap auto-stop guard (prevents unattended / forgotten tabs from draining quota)
  const SOLO_IDLE_THRESHOLD_MS = 10 * 60 * 1000;
  const MULTI_IDLE_THRESHOLD_MS = 15 * 60 * 1000;
  const SESSION_CHECKIN_INTERVAL_MS = 60 * 60 * 1000;
  const IDLE_COUNTDOWN_SECONDS = 60;
  const [idleWarningsEnabled, setIdleWarningsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('forum_idle_warnings_enabled_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const idleWarningsEnabledRef = useRef(idleWarningsEnabled);
  idleWarningsEnabledRef.current = idleWarningsEnabled;
  useEffect(() => {
    const syncPref = () => {
      try {
        const next = localStorage.getItem('forum_idle_warnings_enabled_v1') !== 'false';
        setIdleWarningsEnabled(next);
        if (!next) setIdleWarningState(null);
      } catch {}
    };
    window.addEventListener('forum-idle-warning-pref-change', syncPref);
    window.addEventListener('storage', syncPref);
    return () => {
      window.removeEventListener('forum-idle-warning-pref-change', syncPref);
      window.removeEventListener('storage', syncPref);
    };
  }, []);

  const [idleWarningState, setIdleWarningState] = useState<{
    reason: 'solo' | 'inactive' | 'duration';
    secondsLeft: number;
  } | null>(null);
  const idleWarningStateRef = useRef(idleWarningState);
  idleWarningStateRef.current = idleWarningState;
  const lastRoomActivityAtRef = useRef<number>(Date.now());
  const nextDurationCheckinAtRef = useRef<number>(Date.now() + SESSION_CHECKIN_INTERVAL_MS);
  const originalDocTitleRef = useRef<string>(typeof document !== 'undefined' ? document.title : '');

  const { send: sendIdleGuardData } = useDataChannel("idle-guard", (msg) => {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(msg.payload));
      if (parsed?.type === 'idle-reset') {
        lastRoomActivityAtRef.current = Date.now();
        if (parsed.resetDuration) {
          nextDurationCheckinAtRef.current = Date.now() + SESSION_CHECKIN_INTERVAL_MS;
        }
        setIdleWarningState(null);
      }
    } catch {}
  });
  const sendIdleGuardDataRef = useRef(sendIdleGuardData);
  sendIdleGuardDataRef.current = sendIdleGuardData;

  const cancelIdleCountdown = useCallback(() => {
    const cur = idleWarningStateRef.current;
    const isDurationCheckin = cur?.reason === 'duration';
    lastRoomActivityAtRef.current = Date.now();
    if (isDurationCheckin) {
      nextDurationCheckinAtRef.current = Date.now() + SESSION_CHECKIN_INTERVAL_MS;
    }
    setIdleWarningState(null);
    safeSendData(
      sendIdleGuardDataRef.current,
      { type: 'idle-reset', resetDuration: isDurationCheckin },
      true
    );
  }, [safeSendData, SESSION_CHECKIN_INTERVAL_MS]);

  const pmiOwnerUid = getPmiOwnerUid(room);
  const myCreatorToken = getRoomCreatorToken(room);
  const initialHostStatus = pmiOwnerUid
    ? Boolean(user?.uid && user.uid === pmiOwnerUid)
    : doesUserOwnMeetingRecord(meetingDetails, user, myCreatorToken);

  const [isHost, setIsHost] = useState(initialHostStatus);
  const [coHosts, setCoHosts] = useState<string[]>([]);
  const [coHostUids, setCoHostUids] = useState<string[]>([]);
  const coHostsRef = useRef<string[]>([]);
  coHostsRef.current = coHosts;
  const coHostUidsRef = useRef<string[]>([]);
  coHostUidsRef.current = coHostUids;
  const isHostRef = useRef<boolean>(initialHostStatus);
  isHostRef.current = isHost;

  const hostUnmuteBypassRef = useRef<boolean>(false);
  const [hostUnmutePrompt, setHostUnmutePrompt] = useState<{ fromName?: string } | null>(null);
  const toggleMicrophoneRef = useRef<(desiredState?: boolean, opts?: { bypassSelfUnmuteLock?: boolean }) => Promise<boolean>>(async () => false);

  // Host Controls Channel for remote mute, removal, and end meeting commands
  const { send: sendHostControl } = useDataChannel("host-controls", (msg) => {
    try {
      const raw = new TextDecoder().decode(msg.payload);
      const data = JSON.parse(raw);
      const myId = localParticipant?.identity || "";
      const myBase = myId.split('#')[0];
      const amIAdmin = isHostRef.current || coHostsRef.current.includes(myId) || coHostsRef.current.includes(myBase);

      if (data.action === 'mute-all' && !amIAdmin) {
        hostUnmuteBypassRef.current = false;
        setHostUnmutePrompt(null);
        localParticipant?.setMicrophoneEnabled(false);
        setIsMicEnabled(false);
        setToastMessage("You were muted by the meeting host");
        setTimeout(() => setToastMessage(null), 3000);
      } else if (data.action === 'mute-participant' && (data.targetIdentity === myId || data.targetIdentity === myBase)) {
        hostUnmuteBypassRef.current = false;
        setHostUnmutePrompt(null);
        localParticipant?.setMicrophoneEnabled(false);
        setIsMicEnabled(false);
        setToastMessage("You were muted by the meeting host");
        setTimeout(() => setToastMessage(null), 3000);
      } else if (data.action === 'stop-video' && (data.targetIdentity === myId || data.targetIdentity === myBase)) {
        localParticipant?.setCameraEnabled(false);
        setIsCamEnabled(false);
        setToastMessage("Your video was stopped by the meeting host");
        setTimeout(() => setToastMessage(null), 3000);
      } else if ((data.action === 'host-unmute' || data.action === 'ask-unmute') && (data.targetIdentity === myId || data.targetIdentity === myBase)) {
        hostUnmuteBypassRef.current = true;
        void (async () => {
          const ok = await toggleMicrophoneRef.current(true, { bypassSelfUnmuteLock: true });
          if (ok) {
            setHostUnmutePrompt(null);
            setToastMessage(`${data.fromName ? `${data.fromName} unmuted your microphone` : 'Your microphone was unmuted by the host'}`);
            setTimeout(() => setToastMessage(null), 3200);
          } else {
            setHostUnmutePrompt({ fromName: data.fromName || 'The host' });
          }
        })();
      } else if (data.action === 'decline-waiting' && (data.targetIdentity === myId || data.targetIdentity === myBase)) {
        setToastMessage("Your request to join was declined by the host");
        setTimeout(() => requestExitWithRecordingGuard(user ? '/dashboard' : '/'), 1200);
      } else if (data.action === 'remove-participant' && (data.targetIdentity === myId || data.targetIdentity === myBase)) {
        setToastMessage("You have been removed from the meeting by the host");
        setTimeout(() => requestExitWithRecordingGuard(user ? '/dashboard' : '/'), 1200);
      } else if (data.action === 'end-meeting') {
        setToastMessage("The meeting has been ended by the host");
        setTimeout(() => requestExitWithRecordingGuard(user ? '/dashboard' : '/'), 900);
      } else if (data.action === 'pin-for-all-sync') {
        if (Array.isArray(data.pinnedForAll)) {
          setPinnedForAllKeys(data.pinnedForAll.filter((k: any) => typeof k === 'string'));
        }
        if (data.pinned) {
          setLayoutMode((prev) => (prev === 'tiled' ? 'auto' : prev));
          setStagePageIndex(0);
          requestAnimationFrame(() => {
            const el = stageCarouselRef.current;
            if (el && el.clientWidth > 0) {
              el.scrollTo({ left: 0, behavior: 'smooth' });
            }
          });
        }
        if (data.pinned && data.label) {
          setToastMessage(`${data.label} pinned for everyone by host`);
          setTimeout(() => setToastMessage(null), 2600);
        } else if (data.pinned === false && data.label) {
          setToastMessage(`${data.label} unpinned for everyone`);
          setTimeout(() => setToastMessage(null), 2200);
        }
      } else if (data.action === 'portfolio-updated') {
        setPortfolioRefreshNonce((n) => n + 1);
      }
    } catch (e) {
      console.warn("Host control error:", e);
    }
  });
  const sendHostControlRef = useRef(sendHostControl);
  sendHostControlRef.current = sendHostControl;

  const [isAdmitted, setIsAdmitted] = useState(() => {
    if (initialHostStatus) return true;
    if (meetingDetails?.waitingRoom === true) return false;
    return true; // Default to open admission unless room lobby is explicitly enabled
  });
  const [isMicEnabled, setIsMicEnabled] = useState(initialMic);
  const [isCamEnabled, setIsCamEnabled] = useState(initialCam);
  const [layoutMode, setLayoutMode] = useState<'auto' | 'paged' | 'tiled' | 'sidebar' | 'spotlight' | 'imo'>('auto');
  const stageCarouselRef = useRef<HTMLDivElement>(null);
  const stageScrollRafRef = useRef<number | null>(null);
  const [stagePageIndex, setStagePageIndex] = useState(0);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [isTranscriptActive, setIsTranscriptActive] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [spotlightIdentity, setSpotlightIdentity] = useState<string | null>(null);
  const [isWorkspaceMaximized, setIsWorkspaceMaximized] = useState(false);
  const [activeSpeakerIdentity, setActiveSpeakerIdentity] = useState<string | null>(null);
  const lastSpeakerChangeRef = useRef<number>(0);
  const [sidebarStageView, setSidebarStageView] = useState<'row' | 'column'>('row');
  const [sidebarStagePinnedIdentity, setSidebarStagePinnedIdentity] = useState<string | null>(null);
  // Settings & Category
  const [settingsCategory, setSettingsCategory] = useState<'video' | 'audio' | 'streaming' | 'general' | 'effects' | 'captions' | 'reactions'>('video');

  // Zoom-Grade Host & Co-host Authority State
  const [isLocked, setIsLocked] = useState(false);
  const [isRoomLockedBlocked, setIsRoomLockedBlocked] = useState(false);
  const [allowUnmuteSelf, setAllowUnmuteSelf] = useState(true);
  const [allowScreenShare, setAllowScreenShare] = useState(true);
  const [allowChat, setAllowChat] = useState(true);
  const [allowCoHostRecord, setAllowCoHostRecord] = useState(true);
  const [recordingStatus, setRecordingStatus] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [latestRecording, setLatestRecording] = useState<LatestRecordingInfo | null>(null);
  const meetingRecorderRef = useRef<MeetingCompositeRecorder | null>(null);
  const latestRecordingUrlRef = useRef<string | null>(null);
  const [autoDownloadRecording, setAutoDownloadRecording] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = localStorage.getItem('forum_auto_download_recording_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const autoDownloadRecordingRef = useRef(autoDownloadRecording);
  autoDownloadRecordingRef.current = autoDownloadRecording;
  const [autoDownloadTranscript, setAutoDownloadTranscript] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = localStorage.getItem('forum_auto_download_transcript_v1');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const autoDownloadTranscriptRef = useRef(autoDownloadTranscript);
  autoDownloadTranscriptRef.current = autoDownloadTranscript;
  const recordingStatusRef = useRef(recordingStatus);
  recordingStatusRef.current = recordingStatus;
  const isExitingAfterRecordingRef = useRef(false);
  const hasDownloadedTranscriptRef = useRef(false);
  const cachedIdTokenRef = useRef<string | null>(null);
  const transcriptAutoDownloadHelpersRef = useRef<{
    saveKeepalive: () => void;
    downloadFile: () => void;
  }>({ saveKeepalive: () => {}, downloadFile: () => {} });

  useEffect(() => {
    const unsub = onIdTokenChanged(komuAuth, async (u) => {
      if (!u) {
        cachedIdTokenRef.current = null;
        return;
      }
      try {
        cachedIdTokenRef.current = await u.getIdToken();
      } catch {}
    });
    return () => unsub();
  }, []);
  const [isSavingRecordingBeforeExit, setIsSavingRecordingBeforeExit] = useState(false);
  const [leaveConfirmModalOpen, setLeaveConfirmModalOpen] = useState(false);
  const [recordingExitModal, setRecordingExitModal] = useState<{
    open: boolean;
    destination: string;
    isEndForAll?: boolean;
  } | null>(null);
  const [webinarMode, setWebinarMode] = useState(false);
  const [panelists, setPanelists] = useState<string[]>([]);
  const [displayNames, setDisplayNames] = useState<Record<string, string>>({});
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamPlatform, setStreamPlatform] = useState('youtube');
  const [activeEgressId, setActiveEgressId] = useState<string | null>(null);
  const [previousSidebarTab, setPreviousSidebarTab] = useState<string | null>(null);
  const [notesPanelTab, setNotesPanelTab] = useState<'notes' | 'transcript' | 'summary'>('notes');
  const [notesPanelTabNonce, setNotesPanelTabNonce] = useState(0);
  const [hostControlsInitialSection, setHostControlsInitialSection] = useState<HostSection>('home');
  const [hostControlsSectionNonce, setHostControlsSectionNonce] = useState(0);
  const [wheelDockItems, setWheelDockItems] = useState<WheelDockFeatureId[]>(() => {
    if (typeof window === 'undefined') return [...DEFAULT_WHEEL_DOCK_ITEMS];
    try {
      const uidKey = auth.currentUser?.uid || 'guest';
      const raw = localStorage.getItem(`forum_wheel_dock_items_${uidKey}`);
      if (raw) return sanitizeWheelDockItems(JSON.parse(raw));
    } catch {}
    return [...DEFAULT_WHEEL_DOCK_ITEMS];
  });
  const [selectedPortfolioTarget, setSelectedPortfolioTarget] = useState<MeetingProfileTarget | null>(null);
  const [portfolioRefreshNonce, setPortfolioRefreshNonce] = useState(0);
  const [pinnedForAllKeys, setPinnedForAllKeys] = useState<string[]>([]);
  const markChatSeenRef = useRef<() => void>(() => {});
  const navigateSidebar = useCallback((nextTab: any, fromTab?: any) => {
    setPreviousSidebarTab(fromTab ?? null);
    if (nextTab === 'chat' || activeTab === 'chat') {
      markChatSeenRef.current();
    }
    setActiveTab(nextTab);
  }, [activeTab, setActiveTab]);
  const [hostKey, setHostKey] = useState<string>(meetingDetails?.hostKey || '492018');
  const [roomHostName, setRoomHostName] = useState<string>(meetingDetails?.hostName || '');
  const [roomHostId, setRoomHostId] = useState<string>(meetingDetails?.hostId || '');
  const [roomOriginalHostId, setRoomOriginalHostId] = useState<string>(meetingDetails?.originalHostId || meetingDetails?.hostId || '');
  const [roomCreatorToken, setRoomCreatorToken] = useState<string>(meetingDetails?.creatorToken || '');
  const [roomHostTransferredAt, setRoomHostTransferredAt] = useState<number | null>(null);
  const [roomHostIdentity, setRoomHostIdentity] = useState<string>('');
  const [isHostKeyModalOpen, setIsHostKeyModalOpen] = useState(false);
  const [whiteboardSavePolicy, setWhiteboardSavePolicy] = useState<WhiteboardSavePolicy>(() => getInitialWhiteboardSavePolicy(user?.uid));
  const [breakoutRooms, setBreakoutRooms] = useState<BreakoutRoomConfig[]>([]);
  const [isBreakoutOpen, setIsBreakoutOpen] = useState(false);
  const [breakoutEndsAt, setBreakoutEndsAt] = useState<number | null>(null);
  const [currentBreakoutRoomId, setCurrentBreakoutRoomId] = useState<string | null>(null);
  const [broadcastBanner, setBroadcastBanner] = useState<string | null>(null);
  const [selectedAnswerers, setSelectedAnswerers] = useState<string[]>([]);
  const sessionTokenRef = useRef<string>(Math.random().toString(36).substring(2) + Date.now().toString(36));
  const sessionKeyRef = useRef<string>('');
  const roomHostTransferredAtRef = useRef<number | null>(null);
  roomHostTransferredAtRef.current = roomHostTransferredAt;
  const roomHostIdRef = useRef<string>(roomHostId);
  roomHostIdRef.current = roomHostId;

  // Sound Smoothing & Live Performance Mode + Ultra Clean Audio + Stage Media Overlay State
  const [audioSoundMode, setAudioSoundMode] = useState<AudioSoundMode>(() => getSavedAudioSoundMode());
  const audioSoundModeRef = useRef<AudioSoundMode>(audioSoundMode);
  audioSoundModeRef.current = audioSoundMode;
  const [ultraCleanAudio, setUltraCleanAudio] = useState<boolean>(() => getSavedUltraCleanAudio());
  const ultraCleanAudioRef = useRef<boolean>(ultraCleanAudio);
  ultraCleanAudioRef.current = ultraCleanAudio;
  const hasUserToggledUltraCleanRef = useRef(false);
  useEffect(() => {
    if (typeof preferences?.ultraCleanAudio === 'boolean' && !hasUserToggledUltraCleanRef.current) {
      setUltraCleanAudio(preferences.ultraCleanAudio);
      saveUltraCleanAudio(preferences.ultraCleanAudio);
    }
  }, [preferences?.ultraCleanAudio]);

  const handleToggleUltraCleanAudio = useCallback(
    (next: boolean) => {
      hasUserToggledUltraCleanRef.current = true;
      setUltraCleanAudio(next);
      saveUltraCleanAudio(next);
      if (user?.uid) {
        void updatePreferences({ ultraCleanAudio: next });
      }
      setToastMessage(
        next
          ? 'Ultra Clean Audio active — deep mixer/hum cleaning & bad-network buffer enabled'
          : 'Ultra Clean Audio turned off'
      );
      setTimeout(() => setToastMessage(null), 2600);
    },
    [user?.uid, updatePreferences]
  );

  const [performanceAudioOptions, setPerformanceAudioOptions] = useState<PerformanceAudioOptions>(() =>
    getSavedPerformanceAudioOptions()
  );
  const audioSmoothCtxRef = useRef<AudioContext | null>(null);
  const audioSmoothProcessorRef = useRef<ForumAudioSmoothingProcessor | null>(null);
  const [stageOverlay, setStageOverlay] = useState<StageOverlayState>(DEFAULT_STAGE_OVERLAY);
  const stageOverlayRef = useRef<StageOverlayState>(stageOverlay);
  stageOverlayRef.current = stageOverlay;
  const [activeStagePoll, setActiveStagePoll] = useState<PollItem | null>(null);

  useEffect(() => {
    if (!room) {
      setActiveStagePoll(null);
      return;
    }
    const pollsStageQuery = query(
      collection(db, 'rooms', room, 'polls'),
      where('showOnStage', '==', true)
    );
    const unsub = onSnapshot(
      pollsStageQuery,
      (snap) => {
        if (snap.empty) {
          setActiveStagePoll(null);
          return;
        }
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as PollItem[];
        items.sort((a, b) => (b.stageShownAt || 0) - (a.stageShownAt || 0));
        setActiveStagePoll(items[0] || null);
      },
      (err) => {
        console.warn('[MeetingPage] Stage poll snapshot notice:', err);
      }
    );
    return () => unsub();
  }, [room]);

  const handleStagePollVote = useCallback(async (pollId: string, optionIndex: number) => {
    if (!room) return;
    const voterId = user?.uid || localParticipant?.identity || 'guest';
    try {
      await updateDoc(doc(db, 'rooms', room, 'polls', pollId), {
        [`votes.${voterId}`]: optionIndex,
      });
    } catch (err) {
      console.error('[MeetingPage] Stage poll vote error:', err);
    }
  }, [room, user?.uid, localParticipant?.identity]);

  const handleStagePollEnd = useCallback(async (pollId: string) => {
    if (!room) return;
    try {
      await updateDoc(doc(db, 'rooms', room, 'polls', pollId), {
        status: 'ended',
      });
    } catch (err) {
      console.error('[MeetingPage] Stage poll end error:', err);
    }
  }, [room]);

  const handleStagePollHide = useCallback(async (pollId: string) => {
    if (!room) return;
    try {
      await updateDoc(doc(db, 'rooms', room, 'polls', pollId), {
        showOnStage: false,
      });
    } catch (err) {
      console.error('[MeetingPage] Stage poll hide error:', err);
    }
  }, [room]);
  const [isRoomSpeakerMuted, setIsRoomSpeakerMuted] = useState(false);
  const isRoomSpeakerMutedRef = useRef(isRoomSpeakerMuted);
  isRoomSpeakerMutedRef.current = isRoomSpeakerMuted;
  const [isAudioPlaybackBlocked, setIsAudioPlaybackBlocked] = useState(false);
  const [speakerRouteMode, setSpeakerRouteMode] = useState<'speaker' | 'earpiece' | 'headset'>('speaker');
  const {
    headsetAudioDevice,
    earpieceAudioDevice,
    loudSpeakerAudioDevice,
    hasDedicatedEarpieceSink,
    hasHeadsetAudioDevice,
    availableSpeakerRoutes,
  } = useMemo(() => {
    const list = Array.isArray(speakerDevices) ? speakerDevices : [];
    const headset = list.find((d: any) =>
      /bluetooth|airpods|headset|headphone|buds|earbuds|beats|jabra|sony|bose|wired|usb audio/i.test(d.label || '')
    );
    const earpiece = list.find((d: any) =>
      /earpiece|receiver|handset|phone/i.test(d.label || '')
    );
    const loud =
      list.find((d: any) => /speaker|loud|built-in/i.test(d.label || '')) ||
      list.find((d: any) => d.deviceId === 'default') ||
      list[0];
    const routes: Array<'speaker' | 'earpiece' | 'headset'> = headset
      ? ['speaker', 'earpiece', 'headset']
      : ['speaker', 'earpiece'];
    return {
      headsetAudioDevice: headset,
      earpieceAudioDevice: earpiece,
      loudSpeakerAudioDevice: loud,
      hasDedicatedEarpieceSink: Boolean(earpiece?.deviceId),
      hasHeadsetAudioDevice: Boolean(headset?.deviceId),
      availableSpeakerRoutes: routes,
    };
  }, [speakerDevices]);

  useEffect(() => {
    if (speakerRouteMode === 'headset' && !hasHeadsetAudioDevice) {
      setSpeakerRouteMode('speaker');
    }
  }, [speakerRouteMode, hasHeadsetAudioDevice]);

  const cycleSpeakerRouteMode = useCallback(() => {
    setIsRoomSpeakerMuted(false);
    setSpeakerRouteMode((prev) => {
      const idx = availableSpeakerRoutes.indexOf(prev);
      const next = availableSpeakerRoutes[(idx + 1) % availableSpeakerRoutes.length] || 'speaker';
      const sinkId =
        next === 'headset'
          ? headsetAudioDevice?.deviceId
          : next === 'earpiece'
            ? (earpieceAudioDevice?.deviceId || loudSpeakerAudioDevice?.deviceId)
            : loudSpeakerAudioDevice?.deviceId;
      if (sinkId) {
        if (lkRoom && typeof (lkRoom as any).switchActiveDevice === 'function') {
          Promise.resolve((lkRoom as any).switchActiveDevice('audiooutput', sinkId)).catch(() => {});
        }
        try {
          document.querySelectorAll('audio').forEach((el: any) => {
            if (typeof el.setSinkId === 'function') {
              el.setSinkId(sinkId).catch(() => {});
            }
          });
        } catch {}
      }
      return next;
    });
  }, [availableSpeakerRoutes, headsetAudioDevice, earpieceAudioDevice, loudSpeakerAudioDevice, lkRoom]);

  const effectiveAudioVolume = isRoomSpeakerMuted
    ? 0
    : speakerRouteMode === 'earpiece' && !hasDedicatedEarpieceSink
      ? 0.26
      : 1;

  useEffect(() => {
    try {
      remoteParticipants.forEach((p) => {
        p.audioTrackPublications.forEach((pub) => {
          const track = pub.audioTrack as any;
          if (track && typeof track.setVolume === 'function') {
            track.setVolume(effectiveAudioVolume);
          }
        });
      });
    } catch {}
  }, [effectiveAudioVolume, remoteParticipants]);
  const [dismissedSameRoomEchoBanner, setDismissedSameRoomEchoBanner] = useState(false);

  // App / Browser Tab Audio Sharing State (captures digital PCM independent of device speaker volume)
  const [isAppAudioSharing, setIsAppAudioSharing] = useState(false);
  const [appAudioLabel, setAppAudioLabel] = useState('');
  const [includeMicWithAppAudio, setIncludeMicWithAppAudio] = useState(true);
  const [appAudioVolume, setAppAudioVolume] = useState(1.0);
  const appAudioStreamRef = useRef<MediaStream | null>(null);
  const isSyntheticMicTrackRef = useRef<boolean>(false);
  const micWasMutedBeforeAppAudioRef = useRef<boolean>(false);
  const syntheticSilentOscRef = useRef<{ osc: OscillatorNode; gain: GainNode } | null>(null);
  const [showMeetingTour, setShowMeetingTour] = useState(false);
  const [isThemeTipOpen, setIsThemeTipOpen] = useState(false);
  const themeTipDismissedLocallyRef = useRef(false);

  const openThemeTip = useCallback(() => {
    if (showMeetingTour || themeTipDismissedLocallyRef.current) return;
    setIsThemeTipOpen(true);
  }, [showMeetingTour]);

  const dismissThemeTip = useCallback(() => {
    themeTipDismissedLocallyRef.current = true;
    setIsThemeTipOpen(false);
    onDismissThemeTip?.();
  }, [onDismissThemeTip]);

  const handleTryOtherThemeFromTip = useCallback(
    (e?: React.MouseEvent) => {
      e?.stopPropagation();
      const next: MeetingThemeMode = isBright ? 'dark' : 'light';
      onChangeMeetingTheme?.(next);
      dismissThemeTip();
    },
    [isBright, onChangeMeetingTheme, dismissThemeTip]
  );

  useEffect(() => {
    if (!isThemeTipOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissThemeTip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isThemeTipOpen, dismissThemeTip]);

  const openMeetingTour = useCallback(() => {
    if (isThemeTipOpen || shouldShowThemeTip) return;
    setShowMeetingTour(true);
  }, [isThemeTipOpen, shouldShowThemeTip]);

  const completeMeetingTour = useCallback(() => {
    setShowMeetingTour(false);
    try {
      localStorage.setItem('forum_onboarding_meeting_v1', 'done');
    } catch {}
  }, []);

  const buildCompactStagePayload = useCallback(
    (overlay: StageOverlayState, overrideActive?: boolean, stripHeavyForDataChannel = false) => {
      const effectiveActive = overrideActive !== undefined ? overrideActive : overlay.active;
      const rawMediaUrl = overlay.mediaUrl || '';
      const safeMediaUrl =
        stripHeavyForDataChannel && rawMediaUrl.startsWith('data:') && rawMediaUrl.length > 32000
          ? ''
          : rawMediaUrl;
      return JSON.parse(
        JSON.stringify({
          ...overlay,
          active: effectiveActive,
          mediaUrl: safeMediaUrl,
          document: overlay.document
            ? {
                ...overlay.document,
                inlinePages:
                  stripHeavyForDataChannel || overlay.document.pageStorage === 'firestore'
                    ? undefined
                    : overlay.document.inlinePages,
              }
            : null,
        })
      );
    },
    []
  );

  const shouldAcceptIncomingStageOverlay = useCallback(
    (incoming: StageOverlayState): boolean => {
      if (!incoming || typeof incoming.active !== 'boolean') return false;
      if (incoming.broadcastToParticipants === false && incoming.active) return false;
      const cur = stageOverlayRef.current;
      const myId = localParticipant?.identity || '';
      const isSameLocalPrivatePreview =
        cur.active &&
        cur.broadcastToParticipants === false &&
        (!cur.presenterIdentity || cur.presenterIdentity === myId) &&
        incoming.broadcastToParticipants === false;
      if (isSameLocalPrivatePreview) return false;

      // Only guard against out-of-order packets from the SAME presenter; ignore cross-device clock skew
      const samePresenter =
        Boolean(incoming.presenterIdentity) &&
        Boolean(cur.presenterIdentity) &&
        incoming.presenterIdentity === cur.presenterIdentity;
      if (
        samePresenter &&
        typeof cur.updatedAt === 'number' &&
        typeof incoming.updatedAt === 'number' &&
        incoming.updatedAt < cur.updatedAt
      ) {
        return false;
      }
      return true;
    },
    [localParticipant?.identity]
  );

  const hydrateStageOverlayFromFirestore = useCallback(async () => {
    if (!room) return;
    try {
      const snap = await getDoc(doc(db, 'rooms', room));
      if (!snap.exists()) return;
      const incoming = snap.data()?.stageOverlay as StageOverlayState | undefined;
      if (incoming && shouldAcceptIncomingStageOverlay(incoming)) {
        setStageOverlay(incoming);
      }
    } catch {}
  }, [room, shouldAcceptIncomingStageOverlay]);

  const { send: sendStageOverlayData } = useDataChannel("stage-overlay", (msg) => {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(msg.payload));
      if (!parsed || typeof parsed !== 'object') return;

      if (parsed.type === 'request-stage-state') {
        const cur = stageOverlayRef.current;
        const myId = localParticipant?.identity;
        const canReply =
          cur.presenterIdentity === myId || !cur.presenterIdentity || isHostRef.current;
        if (cur.active && cur.broadcastToParticipants !== false && canReply) {
          const payload = buildCompactStagePayload(cur, true, false);
          const encoded = new TextEncoder().encode(JSON.stringify(payload));
          if (encoded.byteLength < 55000) {
            safeSendData(sendStageOverlayData, encoded, true);
          } else {
            const dcPayload = buildCompactStagePayload(cur, true, true);
            const dcEncoded = new TextEncoder().encode(JSON.stringify(dcPayload));
            if (dcEncoded.byteLength < 55000) {
              safeSendData(sendStageOverlayData, dcEncoded, true);
            }
            safeSendData(
              sendStageOverlayData,
              { type: 'stage-sync-hint', updatedAt: cur.updatedAt || Date.now() },
              true
            );
          }
        }
        return;
      }

      if (parsed.type === 'stage-sync-hint') {
        void hydrateStageOverlayFromFirestore();
        return;
      }

      if (typeof parsed.active === 'boolean') {
        if (!shouldAcceptIncomingStageOverlay(parsed as StageOverlayState)) {
          return;
        }
        const incoming = parsed as StageOverlayState;
        setStageOverlay(incoming);
        // If inline payloads were stripped to fit LiveKit DataChannel size, hydrate full document/media from Firestore
        if (
          incoming.active &&
          ((incoming.mode === 'media' && !incoming.mediaUrl && !incoming.mediaStorageDocId) ||
            (incoming.mode === 'document' &&
              incoming.document?.sourceType === 'pages' &&
              incoming.document.pageStorage !== 'firestore' &&
              !incoming.document.inlinePages?.length))
        ) {
          void hydrateStageOverlayFromFirestore();
        }
      }
    } catch {}
  });
  const sendStageOverlayDataRef = useRef(sendStageOverlayData);
  sendStageOverlayDataRef.current = sendStageOverlayData;

  // Real-Time Screen Share Annotations synced across all participants via LiveKit DataChannel
  const [screenAnnotations, setScreenAnnotations] = useState<Record<string, ScreenAnnotationStroke[]>>({});
  const screenAnnotationsRef = useRef<Record<string, ScreenAnnotationStroke[]>>(screenAnnotations);
  screenAnnotationsRef.current = screenAnnotations;
  const [remoteLiveScreenStrokes, setRemoteLiveScreenStrokes] = useState<Record<string, Record<string, ScreenAnnotationStroke>>>({});
  const [remoteScreenLasers, setRemoteScreenLasers] = useState<Record<string, Record<string, ScreenAnnotationLaser>>>({});

  const { send: sendScreenAnnotationData } = useDataChannel("screen-annotations", (msg) => {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(msg.payload));
      if (!parsed || typeof parsed !== 'object') return;
      const targetKey = typeof parsed.targetKey === 'string' ? parsed.targetKey : '';
      if (!targetKey) return;

      if (parsed.type === 'ann:stroke-live' && parsed.stroke) {
        const stroke = parsed.stroke as ScreenAnnotationStroke;
        if (!stroke.id || stroke.authorIdentity === localParticipant?.identity) return;
        setRemoteLiveScreenStrokes((prev) => ({
          ...prev,
          [targetKey]: {
            ...(prev[targetKey] || {}),
            [stroke.authorIdentity]: stroke,
          },
        }));
        return;
      }

      if (parsed.type === 'ann:stroke-add' && parsed.stroke) {
        const stroke = parsed.stroke as ScreenAnnotationStroke;
        if (!stroke.id) return;
        setRemoteLiveScreenStrokes((prev) => {
          const curTarget = prev[targetKey];
          if (!curTarget || !curTarget[stroke.authorIdentity]) return prev;
          const nextTarget = { ...curTarget };
          delete nextTarget[stroke.authorIdentity];
          return { ...prev, [targetKey]: nextTarget };
        });
        setScreenAnnotations((prev) => {
          const existing = prev[targetKey] || [];
          if (existing.some((s) => s.id === stroke.id)) return prev;
          return { ...prev, [targetKey]: [...existing, stroke] };
        });
        return;
      }

      if (parsed.type === 'ann:laser' && parsed.laser) {
        const laser = parsed.laser as ScreenAnnotationLaser;
        if (!laser.authorIdentity || laser.authorIdentity === localParticipant?.identity) return;
        setRemoteScreenLasers((prev) => ({
          ...prev,
          [targetKey]: {
            ...(prev[targetKey] || {}),
            [laser.authorIdentity]: { ...laser, ts: Date.now() },
          },
        }));
        return;
      }

      if (parsed.type === 'ann:undo' && typeof parsed.strokeId === 'string') {
        setScreenAnnotations((prev) => {
          const existing = prev[targetKey];
          if (!existing) return prev;
          return {
            ...prev,
            [targetKey]: existing.filter((s) => s.id !== parsed.strokeId),
          };
        });
        return;
      }

      if (parsed.type === 'ann:clear') {
        if (parsed.scope === 'all') {
          setScreenAnnotations((prev) => {
            if (!prev[targetKey]?.length) return prev;
            const next = { ...prev };
            delete next[targetKey];
            return next;
          });
          setRemoteLiveScreenStrokes((prev) => {
            if (!prev[targetKey]) return prev;
            const next = { ...prev };
            delete next[targetKey];
            return next;
          });
        } else if (typeof parsed.authorIdentity === 'string') {
          setScreenAnnotations((prev) => {
            const existing = prev[targetKey];
            if (!existing) return prev;
            return {
              ...prev,
              [targetKey]: existing.filter((s) => s.authorIdentity !== parsed.authorIdentity),
            };
          });
        }
        return;
      }

      if (parsed.type === 'ann:sync-request') {
        const strokesForTarget = screenAnnotationsRef.current[targetKey] || [];
        const ownerIdentity = targetKey.split('::')[0];
        const canReply =
          strokesForTarget.length > 0 &&
          (localParticipant?.identity === ownerIdentity || isHostRef.current);
        if (canReply) {
          const payloadBytes = new TextEncoder().encode(
            JSON.stringify({ type: 'ann:sync-state', targetKey, strokes: strokesForTarget.slice(-150) })
          );
          if (payloadBytes.byteLength < 55000) {
            safeSendData(sendScreenAnnotationDataRef.current, payloadBytes, true);
          }
        }
        return;
      }

      if (parsed.type === 'ann:sync-state' && Array.isArray(parsed.strokes)) {
        const incoming = parsed.strokes as ScreenAnnotationStroke[];
        setScreenAnnotations((prev) => {
          const existing = prev[targetKey] || [];
          const seen = new Set(existing.map((s) => s.id));
          const merged = [...existing];
          let changed = false;
          for (const st of incoming) {
            if (st?.id && !seen.has(st.id)) {
              seen.add(st.id);
              merged.push(st);
              changed = true;
            }
          }
          return changed ? { ...prev, [targetKey]: merged } : prev;
        });
      }
    } catch {}
  });
  const sendScreenAnnotationDataRef = useRef(sendScreenAnnotationData);
  sendScreenAnnotationDataRef.current = sendScreenAnnotationData;

  useEffect(() => {
    const hasLasers = Object.values(remoteScreenLasers).some((m) => Object.keys(m).length > 0);
    if (!hasLasers) return;
    const timer = setInterval(() => {
      const cutoff = Date.now() - 1600;
      setRemoteScreenLasers((prev) => {
        let changed = false;
        const next: Record<string, Record<string, ScreenAnnotationLaser>> = {};
        for (const [tKey, byAuthor] of Object.entries(prev)) {
          const kept: Record<string, ScreenAnnotationLaser> = {};
          for (const [authId, l] of Object.entries(byAuthor)) {
            if (l.ts >= cutoff) kept[authId] = l;
            else changed = true;
          }
          if (Object.keys(kept).length > 0) next[tKey] = kept;
          else if (Object.keys(byAuthor).length > 0) changed = true;
        }
        return changed ? next : prev;
      });
    }, 550);
    return () => clearInterval(timer);
  }, [remoteScreenLasers]);

  const handleAddScreenAnnotationStroke = useCallback(
    (targetKey: string, stroke: ScreenAnnotationStroke) => {
      setScreenAnnotations((prev) => {
        const existing = prev[targetKey] || [];
        if (existing.some((s) => s.id === stroke.id)) return prev;
        return { ...prev, [targetKey]: [...existing, stroke] };
      });
      safeSendData(
        sendScreenAnnotationDataRef.current,
        { type: 'ann:stroke-add', targetKey, stroke },
        true
      );
    },
    [safeSendData]
  );

  const handleBroadcastLiveScreenStroke = useCallback(
    (targetKey: string, stroke: ScreenAnnotationStroke) => {
      safeSendData(
        sendScreenAnnotationDataRef.current,
        { type: 'ann:stroke-live', targetKey, stroke },
        false
      );
    },
    [safeSendData]
  );

  const handleBroadcastScreenLaser = useCallback(
    (targetKey: string, laser: ScreenAnnotationLaser) => {
      safeSendData(
        sendScreenAnnotationDataRef.current,
        { type: 'ann:laser', targetKey, laser },
        false
      );
    },
    [safeSendData]
  );

  const handleUndoMyScreenAnnotation = useCallback(
    (targetKey: string) => {
      const myId = localParticipant?.identity || '';
      const existing = screenAnnotationsRef.current[targetKey] || [];
      let targetStrokeId: string | null = null;
      for (let i = existing.length - 1; i >= 0; i--) {
        if (existing[i].authorIdentity === myId) {
          targetStrokeId = existing[i].id;
          break;
        }
      }
      if (!targetStrokeId) return;
      setScreenAnnotations((prev) => ({
        ...prev,
        [targetKey]: (prev[targetKey] || []).filter((s) => s.id !== targetStrokeId),
      }));
      safeSendData(
        sendScreenAnnotationDataRef.current,
        { type: 'ann:undo', targetKey, strokeId: targetStrokeId },
        true
      );
    },
    [localParticipant?.identity, safeSendData]
  );

  const handleClearScreenAnnotations = useCallback(
    (targetKey: string, scope: 'mine' | 'all') => {
      const myId = localParticipant?.identity || '';
      if (scope === 'all') {
        setScreenAnnotations((prev) => {
          const next = { ...prev };
          delete next[targetKey];
          return next;
        });
        setRemoteLiveScreenStrokes((prev) => {
          const next = { ...prev };
          delete next[targetKey];
          return next;
        });
      } else {
        setScreenAnnotations((prev) => ({
          ...prev,
          [targetKey]: (prev[targetKey] || []).filter((s) => s.authorIdentity !== myId),
        }));
      }
      safeSendData(
        sendScreenAnnotationDataRef.current,
        { type: 'ann:clear', targetKey, scope, authorIdentity: myId },
        true
      );
    },
    [localParticipant?.identity, safeSendData]
  );

  const updateStageOverlay = useCallback(async (next: StageOverlayState) => {
    const prev = stageOverlayRef.current;
    const myId = localParticipant?.identity || next.presenterIdentity || '';
    const normalized: StageOverlayState = {
      ...next,
      presenterIdentity: next.presenterIdentity || myId,
      updatedAt: next.updatedAt || Date.now(),
    };
    setStageOverlay(normalized);

    const isPrivateLocalMode = normalized.active && normalized.broadcastToParticipants === false;
    const wasBroadcastingByMe =
      prev.active &&
      prev.broadcastToParticipants !== false &&
      (!prev.presenterIdentity || prev.presenterIdentity === myId);

    // If user is only previewing locally and wasn't previously sharing live, never overwrite another participant's live presentation
    if (isPrivateLocalMode && !wasBroadcastingByMe) {
      return;
    }

    const shouldBroadcast = normalized.active && normalized.broadcastToParticipants !== false;
    const firestorePayload = buildCompactStagePayload(normalized, shouldBroadcast, false);
    const dcPayload = buildCompactStagePayload(normalized, shouldBroadcast, true);

    try {
      const fullEncoded = new TextEncoder().encode(JSON.stringify(firestorePayload));
      if (fullEncoded.byteLength < 55000) {
        safeSendData(sendStageOverlayDataRef.current, fullEncoded, true);
      } else {
        const lightEncoded = new TextEncoder().encode(JSON.stringify(dcPayload));
        if (lightEncoded.byteLength < 55000) {
          safeSendData(sendStageOverlayDataRef.current, lightEncoded, true);
        }
        safeSendData(
          sendStageOverlayDataRef.current,
          { type: 'stage-sync-hint', updatedAt: normalized.updatedAt },
          true
        );
      }
    } catch {}

    if (room) {
      try {
        await setDoc(doc(db, 'rooms', room), { stageOverlay: firestorePayload }, { merge: true });
      } catch {
        // Fallback if inlinePages somehow exceeded Firestore 1MB doc limit
        try {
          await setDoc(doc(db, 'rooms', room), { stageOverlay: dcPayload }, { merge: true });
        } catch {}
      }
    }
  }, [room, localParticipant?.identity, safeSendData, buildCompactStagePayload]);

  // Multi-Tab Chat & Plain-Text Meeting Activity Log State
  interface ChatTabItem {
    id: string;
    name: string;
    createdBy?: string;
    createdAt: number;
  }
  interface ExtendedChatMessage {
    id: string;
    tabId: string;
    senderIdentity?: string;
    senderName: string;
    text: string;
    timestamp: number;
    isSystem?: boolean;
  }
  const [chatTabs, setChatTabs] = useState<ChatTabItem[]>([
    { id: 'general', name: 'Everyone', createdAt: 0 }
  ]);
  const [activeChatTabId, setActiveChatTabId] = useState<string>('general');
  const [isAddingChatTab, setIsAddingChatTab] = useState(false);
  const [newChatTabName, setNewChatTabName] = useState('');
  const [customTabMessages, setCustomTabMessages] = useState<ExtendedChatMessage[]>([]);
  const [activityLogs, setActivityLogs] = useState<ExtendedChatMessage[]>([]);

  const appendActivityLog = useCallback((text: string) => {
    setActivityLogs((prev) => {
      const recent = prev[prev.length - 1];
      if (recent && recent.text === text && Date.now() - recent.timestamp < 2500) {
        return prev;
      }
      return [
        ...prev.slice(-80),
        {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          tabId: 'general',
          senderName: '',
          text,
          timestamp: Date.now(),
          isSystem: true,
        },
      ];
    });
  }, []);

  const { send: sendMultiChatData } = useDataChannel("multi-chat", (msg) => {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(msg.payload));
      if (parsed.type === 'create-tab' && parsed.tab?.id) {
        setChatTabs((prev) => (prev.some((t) => t.id === parsed.tab.id) ? prev : [...prev, parsed.tab]));
      } else if (parsed.type === 'close-tab' && parsed.tabId && parsed.tabId !== 'general') {
        setChatTabs((prev) => prev.filter((t) => t.id !== parsed.tabId));
        setActiveChatTabId((cur) => (cur === parsed.tabId ? 'general' : cur));
      } else if (parsed.type === 'tab-message' && parsed.msg?.id) {
        setCustomTabMessages((prev) => (prev.some((m) => m.id === parsed.msg.id) ? prev : [...prev, parsed.msg]));
        if (parsed.msg.senderIdentity !== localParticipant?.identity && activeTab !== 'chat') {
          if (typeof document !== 'undefined' && document.hidden) {
            void triggerForumPushNotification({
              title: `${parsed.msg.senderName} in Chat`,
              body: parsed.msg.text,
              url: window.location.pathname,
              tag: `chat-${room}`
            });
          } else {
            setToastMessage(`${parsed.msg.senderName}: ${parsed.msg.text.slice(0, 60)}`);
            setTimeout(() => setToastMessage(null), 3500);
          }
        }
      }
    } catch {}
  });

  // Real user presence status inside active meeting (In Meeting + 25s heartbeat -> restore previous status on exit)
  const previousUserStatusRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    getDoc(doc(db, 'userProfiles', user.uid))
      .then((snap) => {
        if (!active) return;
        const data = snap.exists() ? snap.data() : undefined;
        const st = data?.status;
        if (st && st !== 'in_meeting' && st !== 'offline') {
          previousUserStatusRef.current = st;
        } else if (data?.previousStatus && data.previousStatus !== 'in_meeting' && data.previousStatus !== 'offline') {
          previousUserStatusRef.current = data.previousStatus;
        } else {
          previousUserStatusRef.current = 'available';
        }
        return setDoc(doc(db, 'userProfiles', user.uid), {
          status: 'in_meeting',
          previousStatus: previousUserStatusRef.current,
          currentRoomId: room || null,
          inMeetingHeartbeat: Date.now(),
          isOnline: true,
          lastSeen: new Date().toISOString()
        }, { merge: true });
      })
      .catch(() => {});

    const heartbeatTimer = setInterval(() => {
      if (!active || !user?.uid) return;
      setDoc(doc(db, 'userProfiles', user.uid), {
        status: 'in_meeting',
        currentRoomId: room || null,
        inMeetingHeartbeat: Date.now(),
        isOnline: true,
        lastSeen: new Date().toISOString()
      }, { merge: true }).catch(() => {});
    }, 75_000);

    const handleMeetingUnload = () => {
      if (!user?.uid) return;
      const restoreStatus = previousUserStatusRef.current || 'available';
      void setDoc(doc(db, 'userProfiles', user.uid), {
        status: restoreStatus,
        currentRoomId: null,
        inMeetingHeartbeat: null,
        isOnline: true,
        lastSeen: new Date().toISOString()
      }, { merge: true }).catch(() => {});
    };
    window.addEventListener('beforeunload', handleMeetingUnload);

    return () => {
      active = false;
      clearInterval(heartbeatTimer);
      window.removeEventListener('beforeunload', handleMeetingUnload);
      const restoreStatus = previousUserStatusRef.current || 'available';
      setDoc(doc(db, 'userProfiles', user.uid), {
        status: restoreStatus,
        currentRoomId: null,
        inMeetingHeartbeat: null,
        isOnline: true,
        lastSeen: new Date().toISOString()
      }, { merge: true }).catch(() => {});
    };
  }, [user?.uid, room]);

  const toggleAutoDownloadRecording = useCallback((next: boolean) => {
    setAutoDownloadRecording(next);
    autoDownloadRecordingRef.current = next;
    try {
      localStorage.setItem('forum_auto_download_recording_v1', String(next));
    } catch {}
  }, []);

  const stopAndSaveRecordingNow = useCallback(async () => {
    const recorder = meetingRecorderRef.current;
    meetingRecorderRef.current = null;
    setRecordingStatus('idle');
    recordingStatusRef.current = 'idle';
    onRecordingChange?.(false);
    if (room) {
      updateDoc(doc(db, 'rooms', room), { recordingStatus: 'idle' }).catch(() => {});
    }
    if (!recorder) return null;

    const result = await recorder.stop(room);
    if (latestRecordingUrlRef.current) {
      URL.revokeObjectURL(latestRecordingUrlRef.current);
    }
    latestRecordingUrlRef.current = result.url;
    setLatestRecording({
      url: result.url,
      filename: result.filename,
      durationSeconds: result.durationSeconds,
      mode: result.mode,
    });
    const a = document.createElement('a');
    a.href = result.url;
    a.download = result.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    addDoc(collection(db, 'recordings'), {
      title: `${meetingDetails?.title || room} ${result.mode === 'audio' ? 'Audio' : 'Recording'}`,
      roomId: room,
      ...(activeSessionSidRef.current ? { sessionSid: activeSessionSidRef.current } : {}),
      filename: result.filename,
      durationSeconds: result.durationSeconds,
      mode: result.mode,
      participants: user?.uid ? [user.uid] : [],
      createdBy: user?.uid || localParticipant?.identity || 'guest',
      createdAt: serverTimestamp()
    }).catch(() => {});

    appendActivityLog('Recording stopped and downloaded');
    return result;
  }, [room, meetingDetails?.title, user?.uid, localParticipant?.identity, onRecordingChange, appendActivityLog]);

  const executeExitAction = useCallback(async (destination: string, isEndForAll?: boolean) => {
    isExitingAfterRecordingRef.current = true;
    onMarkIntentionalExit?.();
    if (isEndForAll && room) {
      safeSendData(sendHostControl, { action: 'end-meeting' }, true);
      const myCreatorToken = getRoomCreatorToken(room) || '';
      void buildLiveKitAuthHeaders().then((headers) =>
        fetch('/api/livekit/end-room', {
          method: 'POST',
          headers,
          body: JSON.stringify({ room, creatorToken: myCreatorToken }),
          keepalive: true,
        })
      ).catch(() => {});
      const endedAtMs = Date.now();
      const isReusableRoom = Boolean(
        room.startsWith('pmi-') ||
        meetingDetails?.isRecurring === true ||
        (meetingDetails?.recurrence && meetingDetails.recurrence !== 'none')
      );
      if (isReusableRoom) {
        try {
          await setDoc(doc(db, 'rooms', room), {
            status: 'active',
            hostEnded: false,
            lastEndedAtMs: endedAtMs,
            isReusable: true,
          }, { merge: true });
        } catch {}
        try {
          await setDoc(doc(db, 'meetings', meetingDetails?.id || room), {
            status: 'active',
            lastEndedAtMs: endedAtMs,
            lastActiveAtMs: endedAtMs,
          }, { merge: true });
        } catch {}
      } else {
        try {
          await setDoc(doc(db, 'rooms', room), { status: 'ended', hostEnded: true, endedAtMs }, { merge: true });
        } catch {}
        try {
          await setDoc(doc(db, 'meetings', meetingDetails?.id || room), { status: 'ended', endedAtMs }, { merge: true });
        } catch {}
      }
    }

    // Flush any pending interim/buffered transcripts cleanly before leaving and auto-download
    try {
      await flushTranscriptBeforeExitRef.current();
    } catch {}
    transcriptAutoDownloadHelpersRef.current.saveKeepalive();
    transcriptAutoDownloadHelpersRef.current.downloadFile();

    // Update active session end timestamp before leaving
    if (room) {
      const endedMs = Date.now();
      if (activeSessionSidRef.current) {
        const safeSid = activeSessionSidRef.current;
        updateDoc(doc(db, 'rooms', room), {
          [`sessionLogs.${safeSid}.lastActiveAtMs`]: endedMs,
        }).catch(() => {});
        updateDoc(doc(db, 'rooms', room, 'sessions', safeSid), {
          lastActiveAtMs: endedMs,
        }).catch(() => {});
      }
      if (user?.uid) {
        setDoc(doc(db, 'meetings', room), {
          roomId: room,
          participants: arrayUnion(user.uid),
          lastActiveAtMs: endedMs,
        }, { merge: true }).catch(() => {});
      }
    }

    if (user?.uid) {
      const restoreStatus = previousUserStatusRef.current || 'available';
      try {
        await setDoc(doc(db, 'userProfiles', user.uid), {
          status: restoreStatus,
          currentRoomId: null,
          inMeetingHeartbeat: null,
          isOnline: true,
          lastSeen: new Date().toISOString()
        }, { merge: true });
      } catch {}
    }

    stopMobileBackgroundAudio();
    onExitToFeedback?.(destination, {
      ...(sessionSummaryDataRef?.current || { transcriptSnapshot: '', participants: [] }),
      hostName: roomHostName || meetingDetails?.hostName || '',
    });
    try {
      await lkRoom?.disconnect();
    } catch {}
    if (!onExitToFeedback) {
      navigate(destination);
    }
  }, [room, sendHostControl, safeSendData, user?.uid, lkRoom, navigate, onMarkIntentionalExit, onExitToFeedback, sessionSummaryDataRef]);

  const requestExitWithRecordingGuard = useCallback(async (destination: string, isEndForAll = false) => {
    if (recordingStatusRef.current !== 'idle' && meetingRecorderRef.current) {
      if (autoDownloadRecordingRef.current) {
        setIsSavingRecordingBeforeExit(true);
        try {
          await stopAndSaveRecordingNow();
        } finally {
          setIsSavingRecordingBeforeExit(false);
        }
        await executeExitAction(destination, isEndForAll);
      } else {
        setRecordingExitModal({ open: true, destination, isEndForAll });
      }
      return;
    }
    await executeExitAction(destination, isEndForAll);
  }, [stopAndSaveRecordingNow, executeExitAction]);

  // Lock hardware/browser Back button inside the active meeting so pressing Back never logs users out or exits accidentally
  const uiBackCloseRef = useRef<() => boolean>(() => false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (window.history.state?.forumMeetingLock !== true) {
        window.history.pushState({ forumMeetingLock: true, room }, '', window.location.href);
      }
    } catch {}

    const handlePopState = () => {
      if (isExitingAfterRecordingRef.current) return;
      try {
        window.history.pushState({ forumMeetingLock: true, room }, '', window.location.href);
      } catch {}
      // Close any open sheet/drawer first; otherwise keep user in call and remind them to use End button
      const closedOverlay = uiBackCloseRef.current();
      if (!closedOverlay) {
        setToastMessage('Use the red End button to leave the call');
        setTimeout(() => setToastMessage(null), 2600);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [room]);

  // Keep Web Audio, remote speaker <audio>, Screen Wake Lock, and mobile OS background playback alive across tab switches, app switches, & phone locks
  useEffect(() => {
    startMobileBackgroundAudio();
    const pendingTimers: number[] = [];
    let wakeLockSentinel: any = null;
    let isDisposed = false;

    const requestScreenWakeLock = async () => {
      if (isDisposed || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (wakeLockSentinel && !wakeLockSentinel.released) return;
      try {
        wakeLockSentinel = await (navigator as any).wakeLock.request('screen');
        wakeLockSentinel?.addEventListener?.('release', () => {
          wakeLockSentinel = null;
        });
      } catch {
        // Ignore browser/OS battery-saver wakeLock denials gracefully
      }
    };

    const resumeCallAudio = () => {
      keepMobileBackgroundAudioAlive({
        audioCtx: audioSmoothCtxRef.current,
        lkRoom,
        allowRemotePlayback: !isRoomSpeakerMutedRef.current,
      });
      if (lkRoom) {
        setIsAudioPlaybackBlocked(lkRoom.canPlaybackAudio === false);
      }
      void requestScreenWakeLock();
    };

    const handleUserAudioGesture = () => {
      void requestScreenWakeLock();
      if (audioSmoothCtxRef.current && (audioSmoothCtxRef.current.state === 'suspended' || (audioSmoothCtxRef.current.state as string) === 'interrupted')) {
        void audioSmoothCtxRef.current.resume().catch(() => {});
      }
      if (lkRoom && lkRoom.canPlaybackAudio === false && typeof lkRoom.startAudio === 'function') {
        Promise.resolve(lkRoom.startAudio())
          .then(() => {
            setIsAudioPlaybackBlocked(lkRoom.canPlaybackAudio === false);
          })
          .catch(() => {});
      }
      resumeCallAudio();
    };

    const scheduleBackgroundGuard = () => {
      resumeCallAudio();
      [80, 320, 1000].forEach((delay) => {
        const id = window.setTimeout(resumeCallAudio, delay);
        pendingTimers.push(id);
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        scheduleBackgroundGuard();
      } else {
        resumeCallAudio();
      }
    };

    void requestScreenWakeLock();
    if (lkRoom) {
      setIsAudioPlaybackBlocked(lkRoom.canPlaybackAudio === false);
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('resume', resumeCallAudio);
    window.addEventListener('focus', resumeCallAudio);
    window.addEventListener('blur', scheduleBackgroundGuard);
    window.addEventListener('pageshow', resumeCallAudio);
    window.addEventListener('pointerdown', handleUserAudioGesture, { passive: true });
    window.addEventListener('touchstart', handleUserAudioGesture, { passive: true });
    window.addEventListener('keydown', handleUserAudioGesture, { passive: true });
    lkRoom?.on(RoomEvent.AudioPlaybackStatusChanged, resumeCallAudio);
    lkRoom?.on(RoomEvent.TrackSubscribed, resumeCallAudio);

    const watchdogId = window.setInterval(resumeCallAudio, 2500);

    return () => {
      isDisposed = true;
      pendingTimers.forEach((id) => window.clearTimeout(id));
      window.clearInterval(watchdogId);
      if (wakeLockSentinel && typeof wakeLockSentinel.release === 'function') {
        wakeLockSentinel.release().catch(() => {});
        wakeLockSentinel = null;
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('resume', resumeCallAudio);
      window.removeEventListener('focus', resumeCallAudio);
      window.removeEventListener('blur', scheduleBackgroundGuard);
      window.removeEventListener('pageshow', resumeCallAudio);
      window.removeEventListener('pointerdown', handleUserAudioGesture);
      window.removeEventListener('touchstart', handleUserAudioGesture);
      window.removeEventListener('keydown', handleUserAudioGesture);
      lkRoom?.off(RoomEvent.AudioPlaybackStatusChanged, resumeCallAudio);
      lkRoom?.off(RoomEvent.TrackSubscribed, resumeCallAudio);
    };
  }, [lkRoom]);

  // Auto-save transcript & cleanly disconnect room when tab closes or navigates away (prevents ghost sessions)
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      transcriptAutoDownloadHelpersRef.current.saveKeepalive();
      if (recordingStatusRef.current !== 'idle' && !isExitingAfterRecordingRef.current) {
        e.preventDefault();
        e.returnValue = '';
        return;
      }
      if (room) releaseRoomTabLock(room);
      try {
        void lkRoom?.disconnect(true);
      } catch {}
    };
    const handlePageHide = (e: PageTransitionEvent) => {
      transcriptAutoDownloadHelpersRef.current.saveKeepalive();
      // Preserve active WebRTC call across mobile app switches, tab switches, and screen locks.
      // Only disconnect here when the user has explicitly initiated exit.
      if (e.persisted || !isExitingAfterRecordingRef.current) {
        return;
      }
      onMarkIntentionalExit?.();
      try {
        void lkRoom?.disconnect(true);
      } catch {}
      transcriptAutoDownloadHelpersRef.current.downloadFile();
      if (recordingStatusRef.current !== 'idle' && !isExitingAfterRecordingRef.current && autoDownloadRecordingRef.current) {
        meetingRecorderRef.current?.flushBestEffortDownload(room);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [room, lkRoom, onMarkIntentionalExit]);

  // Recording elapsed timer
  useEffect(() => {
    if (recordingStatus === 'idle') {
      setRecordingSeconds(0);
      return;
    }
    if (recordingStatus !== 'recording') return;
    const timer = setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [recordingStatus]);

  // Long-session Web Audio health watchdog (prevents suspended/interrupted context drift or crackling after 60+ min)
  useEffect(() => {
    const healthTimer = window.setInterval(() => {
      const ctx = audioSmoothCtxRef.current;
      if (!ctx) return;
      const state = ctx.state as string;
      if (state === 'suspended' || state === 'interrupted') {
        void ctx.resume().catch(() => {});
      }
    }, 45000);
    return () => window.clearInterval(healthTimer);
  }, []);

  // Save keepalive always, disconnect LiveKit on unmount, and download transcript/recording on intentional exit unmount
  useEffect(() => {
    return () => {
      transcriptAutoDownloadHelpersRef.current.saveKeepalive();
      if (isExitingAfterRecordingRef.current) {
        transcriptAutoDownloadHelpersRef.current.downloadFile();
        if (recordingStatusRef.current !== 'idle' && autoDownloadRecordingRef.current) {
          meetingRecorderRef.current?.flushBestEffortDownload(room);
        }
      }
      try {
        void lkRoom?.disconnect();
      } catch {}
      meetingRecorderRef.current?.cleanup();
      if (latestRecordingUrlRef.current) {
        URL.revokeObjectURL(latestRecordingUrlRef.current);
      }
      stopMobileBackgroundAudio();
      if (audioSmoothCtxRef.current) {
        audioSmoothCtxRef.current.close().catch(() => {});
        audioSmoothCtxRef.current = null;
      }
    };
  }, [room, lkRoom]);

  const getLiveAudioTracks = useCallback((excludeLocalProcessed = false): MediaStreamTrack[] => {
    const seenIds = new Set<string>();
    const skippedRawIds = new Set<string>();
    const tracks: MediaStreamTrack[] = [];
    const pushTrack = (mediaTrack?: MediaStreamTrack | null) => {
      if (!mediaTrack || mediaTrack.readyState !== 'live' || mediaTrack.kind !== 'audio') return;
      if (seenIds.has(mediaTrack.id) || skippedRawIds.has(mediaTrack.id)) return;
      seenIds.add(mediaTrack.id);
      tracks.push(mediaTrack);
    };
    const addTracksFromParticipant = (p: any, isLocalP: boolean) => {
      if (!p?.audioTrackPublications) return;
      p.audioTrackPublications.forEach((pub: any) => {
        if (isLocalP && pub?.source === Track.Source.Microphone) {
          const procTrack =
            (pub?.track as any)?.getProcessor?.()?.processedTrack ||
            audioSmoothProcessorRef.current?.processedTrack;
          if (excludeLocalProcessed) {
            if (pub?.track?.mediaStreamTrack?.id) skippedRawIds.add(pub.track.mediaStreamTrack.id);
            if (procTrack?.id) skippedRawIds.add(procTrack.id);
            return;
          }
          if (procTrack && procTrack.readyState === 'live') {
            if (pub?.track?.mediaStreamTrack?.id) {
              skippedRawIds.add(pub.track.mediaStreamTrack.id);
            }
            pushTrack(procTrack);
            return;
          }
        }
        pushTrack(pub?.track?.mediaStreamTrack);
      });
    };
    addTracksFromParticipant(localParticipant, true);
    remoteParticipants.forEach((p) => addTracksFromParticipant(p, false));

    // Direct App/Tab Audio fallback if processed tap is unavailable or initializing
    if (!excludeLocalProcessed && appAudioStreamRef.current) {
      appAudioStreamRef.current.getAudioTracks().forEach((t) => pushTrack(t));
    }

    // Fallback: collect live audio tracks attached to RoomAudioRenderer <audio>/<video> elements
    if (typeof document !== 'undefined') {
      document.querySelectorAll('audio, video').forEach((el: any) => {
        const stream = el?.srcObject;
        if (stream && typeof stream.getAudioTracks === 'function') {
          stream.getAudioTracks().forEach((t: MediaStreamTrack) => pushTrack(t));
        }
      });
    }
    return tracks;
  }, [localParticipant, remoteParticipants]);

  const isCoHost = useMemo(() => {
    if (isHost) return false;
    const myId = localParticipant?.identity || "";
    const myBase = myId.split('#')[0];
    return (
      coHosts.includes(myId) ||
      coHosts.includes(myBase) ||
      (!!user?.uid && coHostUids.includes(user.uid)) ||
      (!!user?.email && coHosts.includes(user.email))
    );
  }, [isHost, coHosts, coHostUids, localParticipant?.identity, user?.uid, user?.email]);

  const hasAdminAuthority = isHost || isCoHost;

  const canReclaimHost = useMemo(() => {
    if (isHost) return false;
    if (pmiOwnerUid && user?.uid && user.uid === pmiOwnerUid) return true;
    if (user?.uid && roomOriginalHostId && user.uid === roomOriginalHostId) return true;
    if (myCreatorToken && roomCreatorToken && myCreatorToken === roomCreatorToken) return true;
    if (doesUserOwnMeetingRecord(meetingDetails, user, myCreatorToken)) return true;
    return false;
  }, [isHost, pmiOwnerUid, user, roomOriginalHostId, myCreatorToken, roomCreatorToken, meetingDetails]);

  const handleReclaimHost = useCallback(async (): Promise<boolean> => {
    if (!canReclaimHost || !room || !localParticipant) return false;
    const newHostName = getDisplayNameRef.current(localParticipant.identity);
    const nextHostId = user?.uid || (myCreatorToken ? `creator:${myCreatorToken}` : localParticipant.identity);
    await setDoc(doc(db, 'rooms', room), {
      hostId: nextHostId,
      hostIdentity: localParticipant.identity,
      hostEmail: user?.email || '',
      hostName: newHostName,
      hostTransferredAt: null,
      ...(user?.uid ? { originalHostId: user.uid } : {}),
    }, { merge: true });
    setRoomHostId(nextHostId);
    setRoomHostName(newHostName);
    setRoomHostIdentity(localParticipant.identity);
    setRoomHostTransferredAt(null);
    setIsHost(true);
    setIsAdmitted(true);
    setIsRoomLockedBlocked(false);
    setToastMessage("Host ownership restored");
    setTimeout(() => setToastMessage(null), 2800);
    return true;
  }, [canReclaimHost, room, localParticipant, user?.uid, user?.email, myCreatorToken]);

  const handleChangeWhiteboardSavePolicy = useCallback(async (nextPolicy: WhiteboardSavePolicy) => {
    setWhiteboardSavePolicy(nextPolicy);
    try {
      localStorage.setItem('forum_whiteboard_save_policy_v1', nextPolicy);
      if (user?.uid) {
        const raw = localStorage.getItem(`settings_${user.uid}`);
        const parsed = raw ? JSON.parse(raw) : {};
        localStorage.setItem(`settings_${user.uid}`, JSON.stringify({ ...parsed, whiteboardSavePolicy: nextPolicy }));
      }
    } catch {}
    if (room && isHostRef.current) {
      await updateDoc(doc(db, 'rooms', room), { whiteboardSavePolicy: nextPolicy }).catch(() => {});
    }
    setToastMessage(
      nextPolicy === 'all_participants'
        ? 'Whiteboards auto-save for all signed-in participants'
        : 'Whiteboard saves restricted to host account'
    );
    setTimeout(() => setToastMessage(null), 2600);
  }, [room, user?.uid]);

  const getDisplayName = useCallback((identity?: string) => {
    if (!identity) return 'Participant';
    const base = identity.split('#')[0];
    return displayNames[identity] || displayNames[base] || base;
  }, [displayNames]);

  // Plain-text meeting activity logs (join, leave, recording, sharing)
  const getDisplayNameRef = useRef(getDisplayName);
  getDisplayNameRef.current = getDisplayName;
  const selfJoinedLoggedRef = useRef(false);
  const connectionReadyAtRef = useRef<number>(0);

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) return;
    if (!connectionReadyAtRef.current) {
      connectionReadyAtRef.current = Date.now();
    }
    if (!selfJoinedLoggedRef.current) {
      selfJoinedLoggedRef.current = true;
      appendActivityLog('You joined the meeting');
    }
    if (!stageOverlayRef.current.active) {
      void hydrateStageOverlayFromFirestore();
      safeSendData(sendStageOverlayDataRef.current, { type: 'request-stage-state' }, true);
      const retryTimer = setTimeout(() => {
        if (!stageOverlayRef.current.active) {
          void hydrateStageOverlayFromFirestore();
          safeSendData(sendStageOverlayDataRef.current, { type: 'request-stage-state' }, true);
        }
      }, 1200);
      return () => clearTimeout(retryTimer);
    }
  }, [connectionState, appendActivityLog, safeSendData, hydrateStageOverlayFromFirestore]);

  useEffect(() => {
    if (!lkRoom) return;
    const timeouts: ReturnType<typeof setTimeout>[] = [];
    const onJoined = (p: Participant) => {
      if (p.identity.startsWith('OBS_Viewer_')) return;
      const joinedName = getDisplayNameRef.current(p.identity);
      appendActivityLog(`${joinedName} joined`);
      if (connectionReadyAtRef.current > 0 && Date.now() - connectionReadyAtRef.current > 2500) {
        playNotificationSound('soft-glass');
        setToastMessage(`${joinedName} joined`);
        timeouts.push(setTimeout(() => setToastMessage((cur) => (cur === `${joinedName} joined` ? null : cur)), 2600));
      }

      const cur = stageOverlayRef.current;
      const myId = localParticipant?.identity;
      const canRebroadcast =
        cur.presenterIdentity === myId || !cur.presenterIdentity || isHostRef.current;
      if (cur.active && cur.broadcastToParticipants !== false && canRebroadcast) {
        const rebroadcast = () => {
          const latest = stageOverlayRef.current;
          if (!latest.active || latest.broadcastToParticipants === false) return;
          const payload = buildCompactStagePayload(latest, true, false);
          const encoded = new TextEncoder().encode(JSON.stringify(payload));
          if (encoded.byteLength < 55000) {
            safeSendData(sendStageOverlayDataRef.current, encoded, true);
          } else {
            const lightPayload = buildCompactStagePayload(latest, true, true);
            const lightEncoded = new TextEncoder().encode(JSON.stringify(lightPayload));
            if (lightEncoded.byteLength < 55000) {
              safeSendData(sendStageOverlayDataRef.current, lightEncoded, true);
            }
            safeSendData(
              sendStageOverlayDataRef.current,
              { type: 'stage-sync-hint', updatedAt: latest.updatedAt || Date.now() },
              true
            );
          }
        };
        timeouts.push(setTimeout(rebroadcast, 500));
        timeouts.push(setTimeout(rebroadcast, 1500));
      }
    };
    const onLeft = (p: Participant) => {
      if (p.identity.startsWith('OBS_Viewer_')) return;
      appendActivityLog(`${getDisplayNameRef.current(p.identity)} left`);
    };
    lkRoom.on(RoomEvent.ParticipantConnected, onJoined);
    lkRoom.on(RoomEvent.ParticipantDisconnected, onLeft);
    return () => {
      timeouts.forEach(clearTimeout);
      lkRoom.off(RoomEvent.ParticipantConnected, onJoined);
      lkRoom.off(RoomEvent.ParticipantDisconnected, onLeft);
    };
  }, [lkRoom, appendActivityLog, localParticipant?.identity, buildCompactStagePayload, safeSendData]);

  // Idle & Continuous Session Monitor (tracks activity while awake/active and shows cancelable countdown before auto-stop)
  const remoteHumanCount = useMemo(
    () => remoteParticipants.filter((p) => !p.identity.startsWith('OBS_Viewer_')).length,
    [remoteParticipants]
  );
  const remoteHumanCountRef = useRef(remoteHumanCount);
  remoteHumanCountRef.current = remoteHumanCount;
  const lastRemoteSpeechAtRef = useRef<number>(Date.now());

  // Listen directly to LiveKit ActiveSpeakersChanged so continuous remote speech keeps passive listeners alive
  useEffect(() => {
    if (!lkRoom) return;
    const handleActiveSpeakers = (speakers: Participant[]) => {
      const hasHumanSpeaker = speakers.some(
        (p) => !p.identity?.startsWith('OBS_Viewer_')
      );
      if (!hasHumanSpeaker) return;
      const now = Date.now();
      lastRoomActivityAtRef.current = now;
      const hasRemoteSpeaker = speakers.some(
        (p) => !p.isLocal && !p.identity?.startsWith('OBS_Viewer_')
      );
      if (hasRemoteSpeaker) {
        lastRemoteSpeechAtRef.current = now;
        nextDurationCheckinAtRef.current = Math.max(
          nextDurationCheckinAtRef.current,
          now + SESSION_CHECKIN_INTERVAL_MS
        );
      }
      if (
        idleWarningStateRef.current?.reason === 'inactive' ||
        idleWarningStateRef.current?.reason === 'duration'
      ) {
        setIdleWarningState(null);
      }
    };
    lkRoom.on(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakers);
    return () => {
      lkRoom.off(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakers);
    };
  }, [lkRoom, SESSION_CHECKIN_INTERVAL_MS]);

  // Record speech, chat, or join activity
  useEffect(() => {
    const anyRemoteSpeaking = remoteParticipants.some(
      (p) => p.isSpeaking && !p.identity.startsWith('OBS_Viewer_')
    );
    const someoneSpeaking = Boolean(localParticipant?.isSpeaking) || anyRemoteSpeaking;
    if (someoneSpeaking) {
      const now = Date.now();
      lastRoomActivityAtRef.current = now;
      if (anyRemoteSpeaking) {
        lastRemoteSpeechAtRef.current = now;
        nextDurationCheckinAtRef.current = Math.max(
          nextDurationCheckinAtRef.current,
          now + SESSION_CHECKIN_INTERVAL_MS
        );
      }
      if (
        idleWarningStateRef.current?.reason === 'inactive' ||
        idleWarningStateRef.current?.reason === 'duration'
      ) {
        setIdleWarningState(null);
      }
    }
  }, [localParticipant?.isSpeaking, remoteParticipants, SESSION_CHECKIN_INTERVAL_MS]);

  useEffect(() => {
    if (remoteHumanCount > 0) {
      lastRoomActivityAtRef.current = Date.now();
      if (idleWarningStateRef.current?.reason === 'solo') {
        setIdleWarningState(null);
      }
    }
  }, [remoteHumanCount]);

  useEffect(() => {
    if (chatMessages.length > 0 || customTabMessages.length > 0) {
      if (!idleWarningStateRef.current) {
        lastRoomActivityAtRef.current = Date.now();
      }
    }
  }, [chatMessages.length, customTabMessages.length]);

  useEffect(() => {
    let lastInteractionPing = 0;
    const markVisibleInteraction = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (idleWarningStateRef.current) return;
      const now = Date.now();
      if (now - lastInteractionPing >= 5000) {
        lastInteractionPing = now;
        lastRoomActivityAtRef.current = now;
      }
    };
    window.addEventListener('pointerdown', markVisibleInteraction, { passive: true });
    window.addEventListener('keydown', markVisibleInteraction);
    window.addEventListener('touchstart', markVisibleInteraction, { passive: true });
    window.addEventListener('wheel', markVisibleInteraction, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', markVisibleInteraction);
      window.removeEventListener('keydown', markVisibleInteraction);
      window.removeEventListener('touchstart', markVisibleInteraction);
      window.removeEventListener('wheel', markVisibleInteraction);
    };
  }, []);

  // Poll idle / quota check-in thresholds every 5 seconds while connected
  useEffect(() => {
    if (connectionState !== ConnectionState.Connected || !isAdmitted) return;
    const monitor = setInterval(() => {
      if (!idleWarningsEnabledRef.current) {
        if (idleWarningStateRef.current) setIdleWarningState(null);
        return;
      }
      if (isExitingAfterRecordingRef.current) return;

      const now = Date.now();
      const remoteHumans = lkRoom
        ? Array.from(lkRoom.remoteParticipants.values()).filter(
            (p) => !p.identity?.startsWith('OBS_Viewer_')
          )
        : [];
      const anyRemoteSpeaking = remoteHumans.some(
        (p) => p.isSpeaking || (typeof p.audioLevel === 'number' && p.audioLevel > 0.015)
      );
      const anyRemoteMicLive = remoteHumans.some((p) =>
        Array.from(p.audioTrackPublications.values()).some((pub) => !pub.isMuted && Boolean(pub.track))
      );
      const anyLocalSpeaking = Boolean(lkRoom?.localParticipant?.isSpeaking);

      if (anyRemoteSpeaking || anyLocalSpeaking) {
        lastRoomActivityAtRef.current = now;
      }
      if (anyRemoteSpeaking || anyRemoteMicLive) {
        if (anyRemoteSpeaking) {
          lastRemoteSpeechAtRef.current = now;
        }
        // Keep listeners connected without timeout or 60-minute interruption while someone else is talking or actively unmuted
        lastRoomActivityAtRef.current = now;
        nextDurationCheckinAtRef.current = Math.max(
          nextDurationCheckinAtRef.current,
          now + SESSION_CHECKIN_INTERVAL_MS
        );
        if (
          idleWarningStateRef.current?.reason === 'inactive' ||
          idleWarningStateRef.current?.reason === 'duration'
        ) {
          setIdleWarningState(null);
        }
        return;
      }

      if (idleWarningStateRef.current) return;

      // Also defer check-in if remote speech occurred recently in a multi-person meeting
      if (remoteHumanCountRef.current > 0 && now - lastRemoteSpeechAtRef.current < MULTI_IDLE_THRESHOLD_MS) {
        nextDurationCheckinAtRef.current = Math.max(
          nextDurationCheckinAtRef.current,
          now + SESSION_CHECKIN_INTERVAL_MS
        );
        return;
      }

      if (now >= nextDurationCheckinAtRef.current) {
        setIdleWarningState({ reason: 'duration', secondsLeft: IDLE_COUNTDOWN_SECONDS });
        void triggerForumPushNotification({
          title: 'Are you still there?',
          body: 'This call has reached 60 minutes. Tap to stay in the call before it auto-ends.',
          url: window.location.pathname,
          tag: 'forum-idle-checkin',
          requireInteraction: true,
        });
        return;
      }
      const idleElapsed = now - lastRoomActivityAtRef.current;
      const threshold = remoteHumanCountRef.current === 0 ? SOLO_IDLE_THRESHOLD_MS : MULTI_IDLE_THRESHOLD_MS;
      if (idleElapsed >= threshold) {
        const nextReason = remoteHumanCountRef.current === 0 ? 'solo' : 'inactive';
        setIdleWarningState({
          reason: nextReason,
          secondsLeft: IDLE_COUNTDOWN_SECONDS,
        });
        void triggerForumPushNotification({
          title: 'Are you still there?',
          body:
            nextReason === 'solo'
              ? "You're the only one here, so this call will end soon unless you stay."
              : 'No voice or activity was detected. Tap to stay in the call.',
          url: window.location.pathname,
          tag: 'forum-idle-checkin',
          requireInteraction: true,
        });
      }
    }, 5000);
    return () => clearInterval(monitor);
  }, [lkRoom, connectionState, isAdmitted, SOLO_IDLE_THRESHOLD_MS, MULTI_IDLE_THRESHOLD_MS, SESSION_CHECKIN_INTERVAL_MS, IDLE_COUNTDOWN_SECONDS]);

  // Execute 1-second cancelable countdown and auto-disconnect cleanly if not canceled
  useEffect(() => {
    if (!idleWarningState) {
      if (typeof document !== 'undefined' && originalDocTitleRef.current && document.title.startsWith('(')) {
        document.title = originalDocTitleRef.current;
      }
      return;
    }

    if (typeof document !== 'undefined') {
      if (!document.title.startsWith('(')) {
        originalDocTitleRef.current = document.title;
      }
      document.title = `(${idleWarningState.secondsLeft}s) Are you still there? · Forum`;
    }

    if (idleWarningState.secondsLeft <= 0) {
      const wasSolo = remoteHumanCountRef.current === 0;
      setIdleWarningState(null);
      setToastMessage("Disconnected idle session to save your minutes");
      void triggerForumPushNotification({
        title: 'Call ended due to inactivity',
        body: 'Disconnected idle session to save your minutes.',
        url: window.location.pathname,
        tag: 'forum-idle-ended',
      });
      if (wasSolo && room) {
        const myCreatorToken = getRoomCreatorToken(room) || '';
        const myIdentity = localParticipant?.identity || '';
        void buildLiveKitAuthHeaders().then((headers) =>
          fetch('/api/livekit/end-room', {
            method: 'POST',
            headers,
            body: JSON.stringify({ room, creatorToken: myCreatorToken, participantIdentity: myIdentity }),
            keepalive: true,
          })
        ).catch(() => {});
      }
      void requestExitWithRecordingGuard(user ? '/dashboard' : '/', false);
      return;
    }

    const tick = setTimeout(() => {
      setIdleWarningState((prev) =>
        prev ? { ...prev, secondsLeft: Math.max(0, prev.secondsLeft - 1) } : null
      );
    }, 1000);
    return () => clearTimeout(tick);
  }, [idleWarningState, room, user, requestExitWithRecordingGuard]);

  // Track unread incoming General + custom tab chat notifications & accurate unread count
  const [lastSeenChatTs, setLastSeenChatTs] = useState<number>(() => Date.now());
  const markChatMessagesSeen = useCallback(() => {
    const latestLkTs = chatMessages.reduce((max, m) => Math.max(max, m.timestamp || 0), 0);
    const latestCustomTs = customTabMessages.reduce((max, m) => Math.max(max, m.timestamp || 0), 0);
    const nextTs = Math.max(latestLkTs, latestCustomTs, Date.now());
    setLastSeenChatTs((prev) => Math.max(prev, nextTs));
  }, [chatMessages, customTabMessages]);
  markChatSeenRef.current = markChatMessagesSeen;
  useEffect(() => {
    if (activeTab === 'chat') {
      markChatMessagesSeen();
    }
  }, [activeTab, markChatMessagesSeen]);
  const unreadChatCount = useMemo(() => {
    if (activeTab === 'chat') return 0;
    const myId = localParticipant?.identity;
    const unreadLk = chatMessages.filter(
      (m) => (m.timestamp || 0) > lastSeenChatTs && m.from?.identity !== myId
    ).length;
    const unreadCustom = customTabMessages.filter(
      (m) => !m.isSystem && (m.timestamp || 0) > lastSeenChatTs && m.senderIdentity !== myId
    ).length;
    return unreadLk + unreadCustom;
  }, [activeTab, chatMessages, customTabMessages, lastSeenChatTs, localParticipant?.identity]);

  const lastProcessedChatTsRef = useRef<number>(Date.now());
  useEffect(() => {
    if (chatMessages.length === 0) return;
    const latest = chatMessages[chatMessages.length - 1];
    if (!latest || latest.timestamp <= lastProcessedChatTsRef.current) return;
    lastProcessedChatTsRef.current = latest.timestamp;
    if (latest.from?.identity === localParticipant?.identity) return;
    const sender = getDisplayNameRef.current(latest.from?.identity);
    if (activeTab !== 'chat') {
      if (typeof document !== 'undefined' && document.hidden) {
        void triggerForumPushNotification({
          title: `${sender} in Chat`,
          body: latest.message,
          url: window.location.pathname,
          tag: `chat-${room}`
        });
      } else {
        setToastMessage(`${sender}: ${latest.message.slice(0, 60)}`);
        setTimeout(() => setToastMessage(null), 3500);
      }
    }
  }, [chatMessages, localParticipant?.identity, activeTab, room]);

  // Live participant snapshot ref for MeetingCompositeRecorder (7-sec speaker avatar & waveform)
  const recorderParticipantsRef = useRef<RecorderParticipantSnapshot[]>([]);
  useEffect(() => {
    const snapshots: RecorderParticipantSnapshot[] = [];
    if (localParticipant?.identity) {
      snapshots.push({
        identity: localParticipant.identity,
        displayName: getDisplayName(localParticipant.identity),
        avatarUrl: getHighResAvatarUrl(user?.photoURL) || undefined,
        isSpeaking: localParticipant.isSpeaking,
        isMuted: !localParticipant.isMicrophoneEnabled,
      });
    }
    remoteParticipants.forEach((p) => {
      let avatarUrl: string | undefined;
      try {
        const meta = JSON.parse(p.metadata || '{}');
        if (meta?.avatar) avatarUrl = getHighResAvatarUrl(meta.avatar);
      } catch {}
      snapshots.push({
        identity: p.identity,
        displayName: getDisplayName(p.identity),
        avatarUrl,
        isSpeaking: p.isSpeaking,
        isMuted: !p.isMicrophoneEnabled,
      });
    });
    recorderParticipantsRef.current = snapshots;
  }, [localParticipant, remoteParticipants, displayNames, user?.photoURL, getDisplayName, localParticipant?.isSpeaking, localParticipant?.isMicrophoneEnabled]);

  const handleOpenMicTestFromAlert = useCallback(() => {
    setSettingsCategory('audio');
    setActiveTab('settings');
  }, [setActiveTab]);

  const hasUserToggledMirrorRef = useRef(false);

  // Load initial settings from Dashboard/Settings and sync preferences
  useEffect(() => {
    if (!user?.uid) return;
    try {
      const saved = localStorage.getItem(`settings_${user.uid}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.muteOnJoin) setIsMicEnabled(false);
        if (parsed.videoOffOnJoin) setIsCamEnabled(false);
        if (typeof parsed.autoDownloadTranscript === 'boolean') {
          setAutoDownloadTranscript(parsed.autoDownloadTranscript);
        }
        if (typeof parsed.mirrorVideo === 'boolean' && !hasUserToggledMirrorRef.current) {
          setVideoMirroring(parsed.mirrorVideo);
          try {
            localStorage.setItem('forum_video_mirroring_v1', parsed.mirrorVideo ? 'true' : 'false');
          } catch {}
        }
      }
    } catch {}

    const unsubProfile = onSnapshot(doc(db, 'userProfiles', user.uid), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const settingsData = data?.settings;
      const remoteAuto = settingsData?.autoDownloadTranscript;
      if (typeof remoteAuto === 'boolean') {
        setAutoDownloadTranscript((prev) => (prev === remoteAuto ? prev : remoteAuto));
        try {
          localStorage.setItem('forum_auto_download_transcript_v1', remoteAuto ? 'true' : 'false');
        } catch {}
      }
      if (typeof settingsData?.mirrorVideo === 'boolean' && !hasUserToggledMirrorRef.current) {
        const nextMirror = settingsData.mirrorVideo === true;
        setVideoMirroring((prev) => (prev === nextMirror ? prev : nextMirror));
        try {
          localStorage.setItem('forum_video_mirroring_v1', nextMirror ? 'true' : 'false');
        } catch {}
      }
      if (Array.isArray(data?.meetingDockItems)) {
        const sanitized = sanitizeWheelDockItems(data.meetingDockItems);
        setWheelDockItems((prev) =>
          prev.length === sanitized.length && prev.every((v, i) => v === sanitized[i]) ? prev : sanitized
        );
        try {
          localStorage.setItem(`forum_wheel_dock_items_${user.uid}`, JSON.stringify(sanitized));
        } catch {}
      }
    }, () => {});

    return () => unsubProfile();
  }, [user?.uid]);

  const handleUpdateWheelDockItems = useCallback((next: WheelDockFeatureId[]) => {
    const sanitized = sanitizeWheelDockItems(next);
    setWheelDockItems(sanitized);
    try {
      localStorage.setItem(`forum_wheel_dock_items_${user?.uid || 'guest'}`, JSON.stringify(sanitized));
    } catch {}
    if (user?.uid) {
      setDoc(
        doc(db, 'userProfiles', user.uid),
        {
          uid: user.uid,
          meetingDockItems: sanitized,
        },
        { merge: true }
      ).catch((err) => {
        console.warn('[WheelDock] Could not sync dock layout:', err);
      });
    }
  }, [user?.uid]);

  // Sync late-arriving auth or scheduled ownership ONLY if host wasn't intentionally transferred away
  useEffect(() => {
    if (roomHostTransferredAtRef.current && roomHostIdRef.current && user?.uid !== roomHostIdRef.current) {
      return;
    }
    const ownsPmi = Boolean(pmiOwnerUid && user?.uid && user.uid === pmiOwnerUid);
    const ownsSched = doesUserOwnMeetingRecord(meetingDetails, user, myCreatorToken);
    if (ownsPmi || ownsSched) {
      setIsHost(true);
      setIsAdmitted(true);
    }
  }, [user, meetingDetails, room, pmiOwnerUid, myCreatorToken]);

  // Handle admission data message
  const { send: sendAdmit } = useDataChannel("admit-user", (msg) => {
    try {
      const raw = new TextDecoder().decode(msg.payload);
      if (raw === "admitted") {
        console.log("[MeetingPage] Admission received via Data Channel string");
        setIsAdmitted(true);
        return;
      }
      const data = JSON.parse(raw);
      const myId = localParticipant?.identity || "";
      const myBase = myId.split('#')[0];
      if (data.action === 'admit-all' || data.identity === myId || data.identity === myBase || data.baseName === myBase) {
        console.log("[MeetingPage] Admission received via Data Channel JSON:", data);
        setIsAdmitted(true);
      }
    } catch (err) {
      console.warn("[MeetingPage] Admit message notice:", err);
    }
  });

  const sendAdmitRef = useRef(sendAdmit);
  sendAdmitRef.current = sendAdmit;

  const safeSetLocalMetadata = useCallback(
    (metaPayload: Record<string, any>) => {
      if (!localParticipant) return;
      try {
        const nextJson = JSON.stringify(metaPayload);
        if (localParticipant.metadata === nextJson) return;
        localParticipant.setMetadata(nextJson);
      } catch (e) {
        console.warn("Could not set localParticipant metadata:", e);
      }
    },
    [localParticipant]
  );

  // Track admission state to metadata & ensure mic stays published once admitted
  const micBlockedByGestureRef = useRef(false);
  const wasAdmittedRef = useRef(false);
  useEffect(() => {
    const justAdmitted = isAdmitted && !wasAdmittedRef.current;
    wasAdmittedRef.current = isAdmitted;
    if (isAdmitted && localParticipant && connectionState === ConnectionState.Connected) {
      safeSetLocalMetadata({
        pending: false,
        avatar: getHighResAvatarUrl(user?.photoURL),
        isHost: isHost,
        uid: user?.uid || ""
      });
      if (
        justAdmitted &&
        hasAppliedInitialMediaRef.current &&
        !micBlockedByGestureRef.current &&
        isMicEnabled &&
        !localParticipant.isMicrophoneEnabled &&
        (allowUnmuteSelf || isHost)
      ) {
        void toggleMicrophoneRef.current(true, { bypassSelfUnmuteLock: true });
      }
    }
  }, [isAdmitted, localParticipant, isHost, user?.photoURL, user?.uid, connectionState, safeSetLocalMetadata, isMicEnabled, allowUnmuteSelf]);
  const [pendingParticipants, setPendingParticipants] = useState<Participant[]>([]);
  const [admittedSids, setAdmittedSids] = useState<Set<string>>(new Set());
  const [lobbyEnabled, setLobbyEnabled] = useState(false);

  // Apply initial mic/cam settings safely once connection is established
  const hasAppliedInitialMediaRef = useRef(false);
  useEffect(() => {
    if (!localParticipant || connectionState !== ConnectionState.Connected || hasAppliedInitialMediaRef.current) return;
    hasAppliedInitialMediaRef.current = true;

    const savedSettings = user?.uid ? localStorage.getItem(`settings_${user.uid}`) : null;
    const parsed = savedSettings ? JSON.parse(savedSettings) : null;
    
    if (initialMic && parsed?.muteOnJoin !== true) {
      const initialAudioOpts = getCaptureOptionsForSoundMode(
        audioSoundMode,
        noiseCancellation,
        echoCancellation,
        selectedAudioId && selectedAudioId !== 'default' ? selectedAudioId : undefined,
        ultraCleanAudio
      );
      const initialPublishOpts =
        audioSoundMode === 'performance'
          ? {
              audioPreset: ultraCleanAudio ? AudioPresets.musicHighQualityStereo : AudioPresets.musicStereo,
              dtx: false,
              red: true,
              stopMicTrackOnMute: false,
            }
          : { audioPreset: AudioPresets.speech, dtx: true, red: true, stopMicTrackOnMute: false };
      localParticipant.setMicrophoneEnabled(true, initialAudioOpts, initialPublishOpts).catch(async (err) => {
        const errMsg = String(err?.message || err || '').toLowerCase();
        if (errMsg.includes('user gesture') || errMsg.includes('activating capture')) {
          micBlockedByGestureRef.current = true;
          setIsMicEnabled(false);
          setToastMessage('Tap the Mic button to turn on your microphone');
          setTimeout(() => setToastMessage(null), 4000);
          return;
        }
        console.warn("Could not enable microphone on join with custom opts, retrying standard capture:", err?.message || err);
        const {
          googEchoCancellation: _gec,
          googAutoGainControl: _gagc,
          googNoiseSuppression: _gns,
          googHighpassFilter: _ghpf,
          ...standardAudioOpts
        } = initialAudioOpts;
        try {
          await localParticipant.setMicrophoneEnabled(true, standardAudioOpts, initialPublishOpts);
        } catch (retryErr: any) {
          const retryMsg = String(retryErr?.message || retryErr || '').toLowerCase();
          if (retryMsg.includes('user gesture') || retryMsg.includes('activating capture')) {
            micBlockedByGestureRef.current = true;
            setIsMicEnabled(false);
            setToastMessage('Tap the Mic button to turn on your microphone');
            setTimeout(() => setToastMessage(null), 4000);
            return;
          }
          try {
            await localParticipant.setMicrophoneEnabled(true);
          } catch (fallbackErr: any) {
            console.warn("Could not enable microphone on join:", fallbackErr?.message || fallbackErr);
            setIsMicEnabled(false);
          }
        }
      });
    }
    
    if (initialCam && parsed?.videoOffOnJoin !== true) {
      localParticipant.setCameraEnabled(true, {
        resolution: getCameraVideoPreset(selectedResolution, streamProfile === 'high'),
      }).catch(err => {
        console.warn("Could not enable camera on join:", err?.message || err);
      });
    }
  }, [localParticipant, connectionState, initialMic, initialCam, user]);

  // Waiting Room Logic & Accurate Per-Session Counter (supports repeated PMI calls)
  const initializedRoomRef = useRef(false);
  const activeSessionSidRef = useRef<string>('');
  const registeredSessionSidsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected || !lkRoom || !room) return;
    let cancelled = false;
    let heartbeatTimer: any = null;

    const registerActiveSession = async () => {
      let rawSid = '';
      try {
        rawSid = (await lkRoom.getSid()) || '';
      } catch {}
      if (!rawSid && !cancelled) {
        await new Promise((r) => setTimeout(r, 1200));
        try {
          rawSid = (await lkRoom.getSid()) || '';
        } catch {}
      }
      if (cancelled) return;

      const safeSid = (rawSid || `s_${room}_${Math.floor(Date.now() / (10 * 60_000))}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      activeSessionSidRef.current = safeSid;
      if (sessionSummaryDataRef?.current) {
        sessionSummaryDataRef.current.sessionSid = safeSid;
      }

      const roomRef = doc(db, 'rooms', room);
      const sessionRef = doc(db, 'rooms', room, 'sessions', safeSid);

      if (!registeredSessionSidsRef.current.has(safeSid)) {
        registeredSessionSidsRef.current.add(safeSid);
        try {
          await runTransaction(db, async (tx) => {
            const sessionSnap = await tx.get(sessionRef);
            const roomSnap = await tx.get(roomRef);
            const nowMs = Date.now();

            if (!sessionSnap.exists()) {
              tx.set(sessionRef, {
                sessionSid: safeSid,
                roomId: room,
                isPmi: room.startsWith('pmi-'),
                startedAtMs: nowMs,
                lastActiveAtMs: nowMs,
              });
            } else {
              tx.update(sessionRef, { lastActiveAtMs: nowMs });
            }

            const existingData = roomSnap.exists() ? roomSnap.data() : {};
            const prevLogs: Record<string, { startedAtMs: number; lastActiveAtMs: number }> =
              existingData?.sessionLogs && typeof existingData.sessionLogs === 'object'
                ? { ...existingData.sessionLogs }
                : {};
            let archivedCount = Number(existingData?.archivedSessionCount || 0);

            if (!prevLogs[safeSid]) {
              prevLogs[safeSid] = { startedAtMs: nowMs, lastActiveAtMs: nowMs };
            } else {
              prevLogs[safeSid] = {
                ...prevLogs[safeSid],
                lastActiveAtMs: nowMs,
              };
            }

            // Cap rolling map at 400 newest entries to keep room doc lightweight
            const entries = Object.entries(prevLogs);
            if (entries.length > 400) {
              entries.sort((a, b) => (a[1]?.startedAtMs || 0) - (b[1]?.startedAtMs || 0));
              const overflow = entries.length - 400;
              archivedCount += overflow;
              const trimmedLogs: Record<string, { startedAtMs: number; lastActiveAtMs: number }> = {};
              entries.slice(overflow).forEach(([k, v]) => {
                trimmedLogs[k] = v;
              });
              tx.set(
                roomRef,
                {
                  sessionLogs: trimmedLogs,
                  archivedSessionCount: archivedCount,
                  sessionCount: archivedCount + Object.keys(trimmedLogs).length,
                  lastActiveAtMs: nowMs,
                  status: 'active',
                  hostEnded: false,
                },
                { merge: true }
              );
            } else {
              tx.set(
                roomRef,
                {
                  sessionLogs: prevLogs,
                  archivedSessionCount: archivedCount,
                  sessionCount: archivedCount + entries.length,
                  lastActiveAtMs: nowMs,
                  status: 'active',
                  hostEnded: false,
                },
                { merge: true }
              );
            }
          });
          updateDoc(doc(db, 'meetings', room), {
            lastJoinedAt: serverTimestamp(),
            lastActiveAtMs: Date.now(),
            status: 'active',
          }).catch(() => {});
        } catch (err) {
          console.warn('[MeetingPage] Session tracking notice:', err);
          registeredSessionSidsRef.current.delete(safeSid);
        }
      }

      heartbeatTimer = setInterval(() => {
        if (cancelled || !activeSessionSidRef.current) return;
        const ts = Date.now();
        updateDoc(roomRef, {
          [`sessionLogs.${safeSid}.lastActiveAtMs`]: ts,
        }).catch(() => {});
        updateDoc(sessionRef, {
          lastActiveAtMs: ts,
        }).catch(() => {});
      }, 90_000);
    };

    void registerActiveSession();

    return () => {
      cancelled = true;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    };
  }, [connectionState, lkRoom, room, sessionSummaryDataRef]);

  useEffect(() => {
    if (!localParticipant || !room || loading) return;
    const myIdentity = localParticipant.identity || "";
    if (!myIdentity) return;
    const myBaseName = myIdentity.split('#')[0];
    const roomRef = doc(db, 'rooms', room);

    // Host Election & Admission Check (runs once per session)
    if (!initializedRoomRef.current) {
      initializedRoomRef.current = true;

      const initializeRoom = async () => {
        try {
          // 1. Fetch meeting record if available (by doc ID or roomId query so invited users never miss host metadata)
          let scheduledHostInfo = meetingDetails;
          if (!scheduledHostInfo) {
            try {
              const meetingSnap = await getDoc(doc(db, 'meetings', room));
              if (meetingSnap.exists()) {
                scheduledHostInfo = meetingSnap.data();
              } else {
                const q = query(collection(db, 'meetings'), where('roomId', '==', room));
                const snap = await getDocs(q);
                if (!snap.empty) {
                  scheduledHostInfo = snap.docs[0].data();
                }
              }
            } catch (e) {
              console.warn("[MeetingPage] Meeting doc lookup note:", e);
            }
          }

          // 2. Fetch or initialize room document safely
          let roomData: any = null;
          try {
            const snap = await getDoc(roomRef);
            if (snap.exists()) {
              roomData = snap.data();
            } else {
              const canClaimNewRoom =
                Boolean(pmiOwnerUid && user?.uid === pmiOwnerUid) ||
                doesUserOwnMeetingRecord(scheduledHostInfo, user, myCreatorToken) ||
                Boolean(!scheduledHostInfo && !pmiOwnerUid && myCreatorToken);

              const resolvedInitialHostId =
                pmiOwnerUid ||
                scheduledHostInfo?.hostId ||
                scheduledHostInfo?.hostEmail ||
                (canClaimNewRoom ? (user?.uid || (myCreatorToken ? `creator:${myCreatorToken}` : '')) : '');
              const resolvedInitialHostEmail =
                scheduledHostInfo?.hostEmail ||
                (canClaimNewRoom ? (user?.email || '') : '');
              const resolvedInitialHostName =
                scheduledHostInfo?.hostName ||
                (canClaimNewRoom ? (user?.displayName || getDisplayName(myIdentity)) : 'Host');

              const defaultData = {
                hostId: resolvedInitialHostId,
                originalHostId: pmiOwnerUid || scheduledHostInfo?.originalHostId || resolvedInitialHostId,
                hostEmail: resolvedInitialHostEmail,
                hostName: resolvedInitialHostName,
                hostKey: scheduledHostInfo?.hostKey || String(Math.floor(100000 + Math.random() * 900000)),
                ...(myCreatorToken && canClaimNewRoom ? { creatorToken: myCreatorToken } : {}),
                whiteboardSavePolicy: getInitialWhiteboardSavePolicy(user?.uid),
                status: 'active',
                hostEnded: false,
                endedAtMs: null,
                createdAt: Date.now(),
                lobby: scheduledHostInfo?.waitingRoom === true,
                admittedList: [resolvedInitialHostId, resolvedInitialHostEmail].filter(Boolean),
              };
              await setDoc(roomRef, defaultData, { merge: true });
              roomData = defaultData;
            }
          } catch (docErr) {
            console.warn("[MeetingPage] room doc fetch/create error:", docErr);
          }

          const currentLobby =
            typeof roomData?.lobby === 'boolean'
              ? roomData.lobby
              : scheduledHostInfo?.waitingRoom === true;
          setLobbyEnabled(currentLobby);
          if (roomData?.hostKey) setHostKey(roomData.hostKey);
          if (roomData?.hostName) setRoomHostName(roomData.hostName);
          if (roomData?.hostId) setRoomHostId(roomData.hostId);
          if (roomData?.originalHostId) setRoomOriginalHostId(roomData.originalHostId);
          if (roomData?.creatorToken) setRoomCreatorToken(roomData.creatorToken);
          if (roomData?.hostTransferredAt !== undefined) setRoomHostTransferredAt(roomData.hostTransferredAt ?? null);
          if (roomData?.whiteboardSavePolicy === 'all_participants' || roomData?.whiteboardSavePolicy === 'host_only') {
            setWhiteboardSavePolicy(roomData.whiteboardSavePolicy);
          }

          // 3. Determine strict host ownership (never promote non-owners joining PMI/scheduled rooms alone)
          let amIHost = false;
          if (pmiOwnerUid) {
            const isPmiOwner = Boolean(user?.uid && user.uid === pmiOwnerUid);
            const transferredToOther = Boolean(
              roomData?.hostTransferredAt &&
              roomData?.hostId &&
              roomData.hostId !== user?.uid
            );
            amIHost = isPmiOwner
              ? !transferredToOther
              : doesUserOwnMeetingRecord(roomData, user, myCreatorToken);
          } else if (roomData) {
            const matchesActiveRoomHost = doesUserOwnMeetingRecord(roomData, user, myCreatorToken);
            const matchesOriginalSched = Boolean(
              !roomData.hostTransferredAt && doesUserOwnMeetingRecord(scheduledHostInfo, user, myCreatorToken)
            );
            amIHost = matchesActiveRoomHost || matchesOriginalSched;
          } else {
            amIHost = doesUserOwnMeetingRecord(scheduledHostInfo, user, myCreatorToken) || Boolean(myCreatorToken && !scheduledHostInfo);
          }

          if (roomData?.hostIdentity) setRoomHostIdentity(roomData.hostIdentity);

          if (amIHost) {
            setIsHost(true);
            setIsAdmitted(true);
            setIsRoomLockedBlocked(false);
            setRoomHostIdentity(myIdentity);
            const hostPayload: Record<string, any> = {
              hostIdentity: myIdentity,
              hostName: getDisplayName(myIdentity),
              status: 'active',
              hostEnded: false,
              endedAtMs: null,
              lastActiveAtMs: Date.now(),
              ...(roomData?.originalHostId ? {} : { originalHostId: pmiOwnerUid || user?.uid || (myCreatorToken ? `creator:${myCreatorToken}` : '') }),
              ...(myCreatorToken && !roomData?.creatorToken ? { creatorToken: myCreatorToken } : {}),
            };
            if (user?.uid && (!roomData?.hostTransferredAt || roomData?.hostId === user.uid)) {
              hostPayload.hostId = user.uid;
            }
            if (user?.email) {
              hostPayload.hostEmail = user.email;
            }
            setDoc(roomRef, hostPayload, { merge: true }).catch(() => {});
            safeSetLocalMetadata({
              pending: false,
              avatar: getHighResAvatarUrl(user?.photoURL),
              isHost: true,
              uid: user?.uid || "",
              email: user?.email || "",
            });
          } else {
            const admittedInRoom = roomData?.admittedList?.includes(myIdentity) || 
                                   roomData?.admittedList?.includes(myBaseName) ||
                                   (user?.uid && roomData?.admittedList?.includes(user.uid)) ||
                                   (user?.email && roomData?.admittedList?.includes(user.email));

            if (roomData?.isLocked && !admittedInRoom) {
              setIsRoomLockedBlocked(true);
              setIsAdmitted(false);
              return;
            }

            let admittedInSubcollection = false;
            try {
              const sanitizedId = encodeURIComponent(myIdentity).replace(/\./g, '_');
              const admittedRef = doc(db, 'rooms', room, 'admitted', sanitizedId);
              const admittedSnap = await getDoc(admittedRef);
              admittedInSubcollection = admittedSnap.exists();
            } catch {}

            if (!currentLobby || admittedInRoom || admittedInSubcollection) {
              setIsAdmitted(true);
              safeSetLocalMetadata({
                pending: false,
                avatar: getHighResAvatarUrl(user?.photoURL),
                isHost: false,
                uid: user?.uid || "",
                email: user?.email || "",
              });
            } else {
              setIsAdmitted(false);
            }
          }
        } catch (err) {
          console.error("Room initialization error (fallback to admitted):", err);
          setIsAdmitted(true);
        }
      };

      initializeRoom();
    }

    // Listen for room changes (lobby, host authority, whiteboard save policy, breakouts, streaming)
    const unsubRoom = onSnapshot(roomRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        const isLobby = data.lobby === true;
        setLobbyEnabled((prev) => (prev === isLobby ? prev : isLobby));
        if (data.coHosts && Array.isArray(data.coHosts)) {
          const nextCoHosts: string[] = data.coHosts;
          setCoHosts((prev) => (prev.length === nextCoHosts.length && prev.every((v, i) => v === nextCoHosts[i]) ? prev : nextCoHosts));
        }
        if (data.coHostUids && Array.isArray(data.coHostUids)) {
          const nextCoHostUids: string[] = data.coHostUids;
          setCoHostUids((prev) => (prev.length === nextCoHostUids.length && prev.every((v, i) => v === nextCoHostUids[i]) ? prev : nextCoHostUids));
        }
        if (typeof data.isLocked === 'boolean') setIsLocked(data.isLocked);
        if (typeof data.allowUnmuteSelf === 'boolean') setAllowUnmuteSelf(data.allowUnmuteSelf);
        if (typeof data.allowScreenShare === 'boolean') setAllowScreenShare(data.allowScreenShare);
        if (typeof data.allowChat === 'boolean') setAllowChat(data.allowChat);
        if (typeof data.allowCoHostRecord === 'boolean') setAllowCoHostRecord(data.allowCoHostRecord);
        if (data.whiteboardSavePolicy === 'all_participants' || data.whiteboardSavePolicy === 'host_only') {
          setWhiteboardSavePolicy(data.whiteboardSavePolicy);
        }
        if (data.recordingStatus === 'idle' || data.recordingStatus === 'recording' || data.recordingStatus === 'paused') {
          setRecordingStatus(data.recordingStatus);
          onRecordingChange?.(data.recordingStatus === 'recording');
        }
        if (typeof data.webinarMode === 'boolean') setWebinarMode(data.webinarMode);
        if (data.panelists && Array.isArray(data.panelists)) {
          const nextPanelists: string[] = data.panelists;
          setPanelists((prev) => (prev.length === nextPanelists.length && prev.every((v, i) => v === nextPanelists[i]) ? prev : nextPanelists));
        }
        if (data.displayNames && typeof data.displayNames === 'object') {
          const nextNames = data.displayNames as Record<string, string>;
          setDisplayNames((prev) => (JSON.stringify(prev) === JSON.stringify(nextNames) ? prev : nextNames));
        }
        if (typeof data.isStreaming === 'boolean') setIsStreaming(data.isStreaming);
        if (data.streamPlatform) setStreamPlatform(data.streamPlatform);
        if (data.egressId !== undefined) setActiveEgressId(data.egressId || null);
        if (data.hostKey) setHostKey(data.hostKey);
        if (data.hostName) setRoomHostName(data.hostName);
        if (data.hostId !== undefined) setRoomHostId(data.hostId || '');
        if (data.originalHostId) setRoomOriginalHostId(data.originalHostId);
        if (data.creatorToken) setRoomCreatorToken(data.creatorToken);
        if (data.hostTransferredAt !== undefined) setRoomHostTransferredAt(data.hostTransferredAt ?? null);
        if (data.hostIdentity) setRoomHostIdentity(data.hostIdentity);
        if (data.breakoutRooms && Array.isArray(data.breakoutRooms)) {
          const nextBreakouts = data.breakoutRooms;
          setBreakoutRooms((prev) => (JSON.stringify(prev) === JSON.stringify(nextBreakouts) ? prev : nextBreakouts));
        }
        if (typeof data.isBreakoutOpen === 'boolean') {
          setIsBreakoutOpen(data.isBreakoutOpen);
          if (!data.isBreakoutOpen) setCurrentBreakoutRoomId(null);
        }
        if (data.breakoutEndsAt !== undefined) setBreakoutEndsAt(data.breakoutEndsAt);
        if (data.broadcastBanner !== undefined) setBroadcastBanner(data.broadcastBanner);
        if (data.selectedAnswerers && Array.isArray(data.selectedAnswerers)) {
          const nextAns: string[] = data.selectedAnswerers;
          setSelectedAnswerers((prev) => (prev.length === nextAns.length && prev.every((v, i) => v === nextAns[i]) ? prev : nextAns));
        }
        if (Array.isArray(data.pinnedForAll)) {
          const nextPinned = data.pinnedForAll.filter((k: any) => typeof k === 'string');
          setPinnedForAllKeys((prev) => (prev.length === nextPinned.length && prev.every((v, i) => v === nextPinned[i]) ? prev : nextPinned));
        }
        if (data.stageOverlay && typeof data.stageOverlay === 'object') {
          const incoming = data.stageOverlay as StageOverlayState;
          if (shouldAcceptIncomingStageOverlay(incoming)) {
            setStageOverlay(incoming);
          }
        }

        // Strict host transfer & reclaim sync
        const isCurrentHostDocMatch = Boolean(
          (data.hostId && user?.uid && data.hostId === user.uid) ||
          (data.hostIdentity && (data.hostIdentity === myIdentity || data.hostIdentity === myBaseName)) ||
          (myCreatorToken && data.creatorToken === myCreatorToken && (!data.hostTransferredAt || data.hostId === `creator:${myCreatorToken}`))
        );
        if (isCurrentHostDocMatch && !isHostRef.current) {
          setIsHost(true);
          setIsAdmitted(true);
          setIsRoomLockedBlocked(false);
        } else if (isHostRef.current && (
          (data.hostIdentity && data.hostIdentity !== myIdentity && data.hostIdentity !== myBaseName) ||
          (data.hostTransferredAt && data.hostId && user?.uid && data.hostId !== user.uid)
        )) {
          setIsHost(false);
        }

        // Meeting ended detection
        if (data.status === 'ended') {
          setToastMessage("The meeting has been ended by the host");
          setTimeout(() => void requestExitWithRecordingGuard(user ? '/dashboard' : '/'), 900);
        }

        if (!isHostRef.current) {
          const inAdmittedList =
            data.admittedList?.includes(myIdentity) || 
            data.admittedList?.includes(myBaseName) ||
            (user?.uid && data.admittedList?.includes(user.uid)) ||
            (user?.email && data.admittedList?.includes(user.email));

          if (data.isLocked && !inAdmittedList && !data.coHosts?.includes(myIdentity) && !(user?.uid && data.coHostUids?.includes(user.uid))) {
            setIsRoomLockedBlocked(true);
          } else {
            setIsRoomLockedBlocked(false);
          }

          const isAdmittedByDoc = !isLobby || inAdmittedList;

          setIsAdmitted(Boolean(isAdmittedByDoc));
          safeSetLocalMetadata({
            pending: !isAdmittedByDoc,
            avatar: getHighResAvatarUrl(user?.photoURL),
            isHost: false,
            uid: user?.uid || "",
            email: user?.email || "",
          });
        }
      }
    }, (err) => {
      console.warn("[MeetingPage] Room snapshot notice:", err);
    });

    // Listen for subcollection admission with non-fatal error handler
    let unsubAdmit = () => {};
    try {
      const sanitizedId = encodeURIComponent(myIdentity).replace(/\./g, '_');
      const admittedRef = doc(db, 'rooms', room, 'admitted', sanitizedId);
      unsubAdmit = onSnapshot(admittedRef, (docSnap) => {
        if (docSnap.exists()) {
          setIsAdmitted(true);
          setIsRoomLockedBlocked(false);
          safeSetLocalMetadata({
            pending: false,
            avatar: getHighResAvatarUrl(user?.photoURL),
            isHost: isHostRef.current,
            uid: user?.uid || "",
            email: user?.email || "",
          });
        }
      }, (err) => {
        console.warn("[MeetingPage] Admit snapshot notice:", err);
      });
    } catch {}

    // Duplicate session registration & takeover detection (keyed by signed-in UID or browser device ID, never editable guest name)
    const currentSessionToken = sessionTokenRef.current;
    const sessionKey = user?.uid ? `uid_${user.uid}` : getClientDeviceId();
    sessionKeyRef.current = sessionKey;
    const sessionRef = doc(db, 'rooms', room, 'activeSessions', sessionKey);

    setDoc(sessionRef, {
      sessionToken: currentSessionToken,
      identity: myIdentity,
      displayName: myBaseName,
      joinedAt: Date.now(),
      lastSeen: Date.now()
    }, { merge: true }).catch(() => {});

    const unsubSession = onSnapshot(sessionRef, (snap) => {
      if (snap.exists()) {
        const sData = snap.data();
        if (sData.sessionToken && sData.sessionToken !== sessionTokenRef.current) {
          setIsDuplicateSessionOpen?.(true);
          setIsSessionReplaced?.(true);
        }
      }
    }, () => {});

    // Auto-save room whiteboard snapshots to signed-in host (or all signed-in participants if allowed)
    let wbSyncTimer: any = null;
    const unsubWhiteboardSync = onSnapshot(doc(db, 'rooms', room, 'workspace', 'whiteboard'), (wbSnap) => {
      if (!user?.uid || !wbSnap.exists()) return;
      const wbData = wbSnap.data() as any;
      const shapes = Array.isArray(wbData?.shapes) ? sanitizeWhiteboardShapes(wbData.shapes as WhiteboardShape[]) : [];
      if (shapes.length === 0) return;
      const activePolicy: WhiteboardSavePolicy =
        wbData?.policy === 'all_participants' || wbData?.policy === 'host_only'
          ? wbData.policy
          : whiteboardSavePolicy;
      const isAllowed = isHostRef.current || activePolicy === 'all_participants';
      if (!isAllowed) return;
      if (wbSyncTimer) clearTimeout(wbSyncTimer);
      wbSyncTimer = setTimeout(() => {
        void saveUserWhiteboardSnapshot(user.uid, room, {
          meetingTitle: wbData?.meetingTitle || meetingDetails?.title || `Meeting ${room}`,
          hostId: wbData?.hostId || roomHostIdRef.current || meetingDetails?.hostId || '',
          hostName: wbData?.hostName || meetingDetails?.hostName || 'Host',
          policy: activePolicy,
          shapes,
        }).catch(() => {});
      }, 2400);
    }, () => {});

    const unsubTabs = onSnapshot(collection(db, 'rooms', room, 'chatTabs'), (snap) => {
      const remoteTabs: ChatTabItem[] = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      setChatTabs([{ id: 'general', name: 'General', createdAt: 0 }, ...remoteTabs.filter((t) => t.id !== 'general')]);
    }, () => {});

    const unsubTabMsgs = onSnapshot(
      query(collection(db, 'rooms', room, 'chatMessages'), orderBy('timestamp', 'desc'), limit(250)),
      (snap) => {
        const msgs: ExtendedChatMessage[] = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as any) }))
          .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        setCustomTabMessages((prev) => {
          const map = new Map<string, ExtendedChatMessage>();
          prev.forEach((m) => map.set(m.id, m));
          msgs.forEach((m) => map.set(m.id, m));
          return Array.from(map.values()).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
        });
      },
      () => {}
    );

    return () => {
      if (wbSyncTimer) clearTimeout(wbSyncTimer);
      unsubRoom();
      unsubAdmit();
      unsubSession();
      unsubWhiteboardSync();
      unsubTabs();
      unsubTabMsgs();
    };
  }, [localParticipant, room, user, loading, meetingDetails]);

  // Host & Co-host: Track pending participants when Waiting Room is enabled; auto-admit if disabled
  const prevPendingCountRef = useRef<number>(0);
  const prevPendingSidsKeyRef = useRef<string>('');
  useEffect(() => {
    if (!hasAdminAuthority) return;

    const rawPending = remoteParticipants.filter(p => {
      if (admittedSids.has(p.sid)) return false;
      try {
        const meta = JSON.parse(p.metadata || "{}");
        return meta.pending === true && meta.isHost !== true;
      } catch {
        return false;
      }
    });

    if (!lobbyEnabled) {
      if (prevPendingSidsKeyRef.current !== '') {
        prevPendingSidsKeyRef.current = '';
        setPendingParticipants([]);
      }
      prevPendingCountRef.current = 0;
      if (rawPending.length > 0) {
        let addedNewSid = false;
        setAdmittedSids(prev => {
          const next = new Set(prev);
          rawPending.forEach(p => {
            if (!next.has(p.sid)) {
              next.add(p.sid);
              addedNewSid = true;
            }
          });
          return addedNewSid ? next : prev;
        });
        safeSendData(sendAdmitRef.current, { action: 'admit-all' }, true);
        safeSendData(sendAdmitRef.current, "admitted", true);
      }
      return;
    }

    const nextPendingKey = rawPending.map((p) => p.sid).join('|');
    if (nextPendingKey !== prevPendingSidsKeyRef.current) {
      prevPendingSidsKeyRef.current = nextPendingKey;
      setPendingParticipants(rawPending);
    }

    if (rawPending.length > prevPendingCountRef.current) {
      playNotificationSound('amber-bell');
      if (typeof document !== 'undefined' && document.hidden) {
        const guestName = rawPending[0]?.identity?.split('#')[0] || 'Someone';
        void triggerForumPushNotification({
          title: 'Waiting Room Request',
          body: rawPending.length === 1
            ? `${guestName} is waiting to join ${meetingDetails?.title || room}`
            : `${guestName} and ${rawPending.length - 1} others are waiting to join`,
          url: window.location.pathname,
          tag: `waiting-room-${room}`
        });
      }
    }
    prevPendingCountRef.current = rawPending.length;
  }, [remoteParticipants, hasAdminAuthority, admittedSids, lobbyEnabled, meetingDetails?.title, room, safeSendData]);

  const admitUser = async (participant: Participant) => {
    if (!room || !hasAdminAuthority) return;
    const participantIdentity = participant.identity;
    if (!participantIdentity) return;
    const baseName = participantIdentity.split('#')[0];

    try {
      // 1. Immediate local state update for fast UI response
      setAdmittedSids(prev => new Set(prev).add(participant.sid));

      // 2. Add to Firestore subcollection with sanitized key
      const sanitizedId = encodeURIComponent(participantIdentity).replace(/\./g, '_');
      const admittedRef = doc(db, 'rooms', room, 'admitted', sanitizedId);
      await setDoc(admittedRef, { 
        identity: participantIdentity,
        name: baseName,
        admittedAt: serverTimestamp() 
      });

      // 3. Add to room doc admittedList
      const roomRef = doc(db, 'rooms', room);
      await setDoc(roomRef, {
        admittedList: arrayUnion(participantIdentity, baseName, sanitizedId)
      }, { merge: true });
      
      // 4. Send direct data channel broadcast
      safeSendData(sendAdmit, {
        action: 'admit',
        identity: participantIdentity,
        baseName
      }, true);

      // Direct fallback string
      safeSendData(sendAdmit, "admitted", true);
    } catch (err) {
      console.error("Admit user error:", err);
    }
  };

  const declineUser = (p: { sid: string; identity: string }) => {
    if (!room || !hasAdminAuthority || !p.identity) return;
    setAdmittedSids(prev => new Set(prev).add(p.sid));
    safeSendData(sendHostControl, {
      action: 'decline-waiting',
      targetIdentity: p.identity
    }, true);
    setToastMessage(`Declined ${getDisplayName(p.identity)}`);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const admitAllUsers = async () => {
    if (!room || !hasAdminAuthority || pendingParticipants.length === 0) return;
    try {
      const allSids = new Set(admittedSids);
      const allIdentities: string[] = [];

      for (const p of pendingParticipants) {
        allSids.add(p.sid);
        if (p.identity) {
          allIdentities.push(p.identity);
          allIdentities.push(p.identity.split('#')[0]);
          const sanitizedId = encodeURIComponent(p.identity).replace(/\./g, '_');
          allIdentities.push(sanitizedId);
          const admittedRef = doc(db, 'rooms', room, 'admitted', sanitizedId);
          setDoc(admittedRef, { identity: p.identity, admittedAt: serverTimestamp() }).catch(() => {});
        }
      }

      setAdmittedSids(allSids);

      const roomRef = doc(db, 'rooms', room);
      await setDoc(roomRef, {
        admittedList: arrayUnion(...allIdentities)
      }, { merge: true });

      safeSendData(sendAdmit, { action: 'admit-all' }, true);
      safeSendData(sendAdmit, "admitted", true);
    } catch (err) {
      console.error("Admit all users error:", err);
    }
  };
  const [selectedVideoId, setSelectedVideoId] = useState<string>("");
  const [selectedAudioId, setSelectedAudioId] = useState<string>("");
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string>("");

  const rawTracks = useTracks(ROOM_TRACK_SOURCES, ROOM_TRACK_OPTIONS);

  const lastSpotlightChangeRef = useRef<number>(0);
  const [isHandRaised, setIsHandRaised] = useState(false);
  const [isCaptionsEnabled, setIsCaptionsEnabled] = useState(false);
  const [savedCaptionLanguage, setSavedCaptionLanguage] = useState<string>(() => {
    try {
      return localStorage.getItem('forum_caption_language_v1') || 'en-US';
    } catch {
      return 'en-US';
    }
  });
  const handleCaptionLanguageChange = useCallback((nextLang: string) => {
    setSavedCaptionLanguage(nextLang);
    try {
      localStorage.setItem('forum_caption_language_v1', nextLang);
    } catch {}
  }, []);
  const MAX_TRANSCRIPT_BLOCK_CHARS = 380;
  const [transcriptions, setTranscriptions] = useState<{ id: string; identity: string; speaker?: string; timeLabel?: string; text: string; timestamp: number }[]>([]);
  const [localTranscript, setLocalTranscript] = useState("");
  const [activeCaption, setActiveCaption] = useState<{ identity: string; text: string; isLocal?: boolean } | null>(null);
  const captionTimeoutRef = useRef<any>(null);
  const showSingleCaption = useCallback((identity: string, text: string, isLocal = false) => {
    setActiveCaption({ identity, text, isLocal });
    if (captionTimeoutRef.current) clearTimeout(captionTimeoutRef.current);
    captionTimeoutRef.current = setTimeout(() => {
      setActiveCaption(null);
    }, 6500);
  }, []);
  useEffect(() => {
    return () => {
      if (captionTimeoutRef.current) clearTimeout(captionTimeoutRef.current);
    };
  }, []);
  const [isMicMenuOpen, setIsMicMenuOpen] = useState(false);
  const [isCamMenuOpen, setIsCamMenuOpen] = useState(false);
  const [isScreenMenuOpen, setIsScreenMenuOpen] = useState(false);
  const transcriptionControllerRef = useRef<LiveTranscriptionController | null>(null);
  const [raisedHands, setRaisedHands] = useState<Record<string, boolean>>({});
  const [chatInput, setChatInput] = useState("");
  const [chatRecipient, setChatRecipient] = useState<string>("everyone");
  const [copied, setCopied] = useState(false);
  const [isSwapped, setIsSwapped] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mobilePipStageRef = useRef<HTMLDivElement>(null);
  const pipRef = useRef<MeetingPictureInPictureHandle>(null);
  const [isPiPActive, setIsPiPActive] = useState(false);
  const [autoPipOnTabLeave, setAutoPipOnTabLeave] = useState<boolean>(() => {
    try {
      return localStorage.getItem('forum_auto_pip_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const toggleAutoPipOnTabLeave = useCallback((next: boolean) => {
    setAutoPipOnTabLeave(next);
    try {
      localStorage.setItem('forum_auto_pip_v1', next ? 'true' : 'false');
    } catch {}
  }, []);
  const [pipShowMedia, setPipShowMedia] = useState<boolean>(() => {
    try {
      return localStorage.getItem('forum_pip_show_media_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const togglePipShowMedia = useCallback((next: boolean) => {
    setPipShowMedia(next);
    try {
      localStorage.setItem('forum_pip_show_media_v1', next ? 'true' : 'false');
    } catch {}
  }, []);
  const [pipPreferScreenShare, setPipPreferScreenShare] = useState<boolean>(() => {
    try {
      return localStorage.getItem('forum_pip_prefer_screen_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const togglePipPreferScreenShare = useCallback((next: boolean) => {
    setPipPreferScreenShare(next);
    try {
      localStorage.setItem('forum_pip_prefer_screen_v1', next ? 'true' : 'false');
    } catch {}
  }, []);
  const [pipSwitchCooldownSec, setPipSwitchCooldownSec] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('forum_pip_switch_sec_v1'));
      if ([3, 5, 10, 15, 30].includes(saved)) return saved;
    } catch {}
    return 5;
  });
  const updatePipSwitchCooldownSec = useCallback((sec: number) => {
    const valid = [3, 5, 10, 15, 30].includes(sec) ? sec : 5;
    setPipSwitchCooldownSec(valid);
    try {
      localStorage.setItem('forum_pip_switch_sec_v1', String(valid));
    } catch {}
  }, []);

  const tracks = useVisualStableUpdate(rawTracks, 16);
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    return isMobileBrowser() || window.innerWidth < 768;
  });

  // Screen orientation detection strictly for small handheld mobile devices rotated sideways
  const [isMobileLandscape, setIsMobileLandscape] = useState(() => {
    if (typeof window === 'undefined') return false;
    const isTouchPhone = isMobileBrowser() || (window.innerWidth < 900 && ('ontouchstart' in window || (navigator.maxTouchPoints || 0) > 1));
    return isTouchPhone && window.innerWidth > window.innerHeight && window.innerHeight < 520;
  });

  useEffect(() => {
    const handleViewportChange = () => {
      const isTouchPhone = isMobileBrowser() || (window.innerWidth < 900 && ('ontouchstart' in window || (navigator.maxTouchPoints || 0) > 1));
      setIsMobile(isMobileBrowser() || window.innerWidth < 768);
      setIsMobileLandscape(isTouchPhone && window.innerWidth > window.innerHeight && window.innerHeight < 520);
    };
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
    };
  }, []);

  const [pinnedIdentities, setPinnedIdentities] = useState<Set<string>>(new Set());
  const [hideNonVideo, setHideNonVideo] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState(30);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isMoreMenuOpen && isMobile && !isMobileLandscape) {
      const prevHtmlOverscroll = document.documentElement.style.overscrollBehaviorY;
      const prevBodyOverscroll = document.body.style.overscrollBehaviorY;
      document.documentElement.style.overscrollBehaviorY = 'contain';
      document.body.style.overscrollBehaviorY = 'contain';
      return () => {
        document.documentElement.style.overscrollBehaviorY = prevHtmlOverscroll;
        document.body.style.overscrollBehaviorY = prevBodyOverscroll;
      };
    }
  }, [isMoreMenuOpen, isMobile, isMobileLandscape]);

  const updateAutoDownloadTranscript = useCallback((next: boolean) => {
    setAutoDownloadTranscript(next);
    try {
      localStorage.setItem('forum_auto_download_transcript_v1', next ? 'true' : 'false');
      if (user?.uid) {
        const key = `settings_${user.uid}`;
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : {};
        localStorage.setItem(key, JSON.stringify({ ...parsed, autoDownloadTranscript: next }));
        setDoc(doc(db, 'userProfiles', user.uid), {
          settings: { autoDownloadTranscript: next }
        }, { merge: true }).catch(() => {});
      }
    } catch {}
  }, [user?.uid]);

  const [mobilePrimaryIdentity, setMobilePrimaryIdentity] = useState<string | null>(null);
  const [mobileOverlaySide, setMobileOverlaySide] = useState<'right' | 'left'>('right');
  const [autoSaveTranscript, setAutoSaveTranscript] = useState(true);
  const autoSaveTranscriptRef = useRef(true);
  useEffect(() => {
    autoSaveTranscriptRef.current = autoSaveTranscript;
  }, [autoSaveTranscript]);
  const localTranscriptRef = useRef("");
  useEffect(() => {
    localTranscriptRef.current = localTranscript;
  }, [localTranscript]);
  const [transcriptNoteId, setTranscriptNoteId] = useState<string | null>(null);
  const transcriptNoteIdRef = useRef<string | null>(null);
  const transcriptBlocksRef = useRef<{ id: string; identity: string; speaker: string; timeLabel: string; text: string; timestamp: number }[]>([]);
  const existingTranscriptPrefixRef = useRef<string>('');
  const transcriptSessionStartRef = useRef<string>(new Date().toLocaleString());
  const hasLoadedExistingTranscriptRef = useRef<boolean>(false);
  const hasCreatedTranscriptDocRef = useRef<boolean>(false);
  const isSyncingTranscriptRef = useRef<boolean>(false);
  const transcriptNeedsResyncRef = useRef<boolean>(false);
  const transcriptDirtyRef = useRef<boolean>(false);
  const lastCommittedSpeechRef = useRef<{ speaker: string; text: string; at: number } | null>(null);
  const isCreatingTranscriptRef = useRef(false);
  const transcriptBufferRef = useRef<string[]>([]);
  const lastFlushTimeRef = useRef<number>(0);
  const flushIntervalRef = useRef<any>(null);

  // Media Enhancements & Video
  const [videoMirroring, setVideoMirroring] = useState<boolean>(() => getSavedVideoMirroring(user?.uid));
  const updateVideoMirroring = useCallback(
    (next: boolean) => {
      hasUserToggledMirrorRef.current = true;
      setVideoMirroring(next);
      try {
        localStorage.setItem('forum_video_mirroring_v1', next ? 'true' : 'false');
        if (user?.uid) {
          const key = `settings_${user.uid}`;
          const raw = localStorage.getItem(key);
          const parsed = raw ? JSON.parse(raw) : {};
          localStorage.setItem(key, JSON.stringify({ ...parsed, mirrorVideo: next }));
          setDoc(
            doc(db, 'userProfiles', user.uid),
            { settings: { mirrorVideo: next } },
            { merge: true }
          ).catch(() => {});
        }
      } catch {}
    },
    [user?.uid]
  );
  const [noiseCancellation, setNoiseCancellation] = useState(true);
  const [echoCancellation, setEchoCancellation] = useState(true);
  const [aiDenoise, setAiDenoise] = useState(true);
  const [hvacFilter, setHvacFilter] = useState(true);
  const [vocalCompressor, setVocalCompressor] = useState(true);
  const [aiVideoOptions, setAiVideoOptions] = useState<AIVideoEnhanceOptions>(DEFAULT_AI_VIDEO_ENHANCE);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [showParticipantNames, setShowParticipantNames] = useState(true);
  const [showClock, setShowClock] = useState(true);
  const [selectedResolution, setSelectedResolution] = useState<'360p' | '720p' | '1080p'>('720p');
  const [selectedBg, setSelectedBg] = useState<BackgroundMode>((initialBg as BackgroundMode) || 'none');
  const [selectedBgImage, setSelectedBgImage] = useState(VIRTUAL_BG_PRESETS[0]?.value || DEFAULT_MEETING_COVER);
  const [customBgImage, setCustomBgImage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [reactions, setReactions] = useState<{ id: number, emoji: string, x: number }[]>([]);
  const [isReactionsMenuOpen, setIsReactionsMenuOpen] = useState(false);

  // Apply Pre-Encode WebGL2 Denoise/Lighting + Virtual Background / Blur to Local Camera Video Track
  useEffect(() => {
    let cancelled = false;
    const updateBackgroundEffect = async () => {
      if (cancelled || !localParticipant || !localParticipant.isCameraEnabled) return;
      const camPub = localParticipant.getTrackPublication(Track.Source.Camera);
      const camTrack = camPub?.videoTrack as LocalVideoTrack | undefined;
      if (!camTrack) return;

      // On mobile browsers, skip attaching the outgoing WebGL2 fragment shader unless user chose blur/background/preset
      if (isMobileBrowser() && selectedBg === 'none' && aiVideoOptions.preset === 'auto') {
        if (camTrack.getProcessor()) {
          await camTrack.stopProcessor().catch(() => {});
        }
        return;
      }

      try {
        await applyBackgroundEffect(camTrack, selectedBg, {
          imageUrl: customBgImage || selectedBgImage,
          colorHex: selectedBg === 'greenscreen' ? '#00FF00' : selectedBgImage,
          chromaKeyHex: selectedBg === 'greenscreen' ? '#00FF00' : selectedBgImage,
          blurRadius: 14,
          enhanceOptions: aiVideoOptions,
          denoiseEnabled: aiDenoise,
        });
      } catch (err) {
        console.warn("[MeetingPage] Video pipeline application failed:", err);
      }
    };

    void updateBackgroundEffect();
    const handleTrackPub = (pub: any) => {
      if (pub?.source === Track.Source.Camera) {
        void updateBackgroundEffect();
      }
    };
    lkRoom?.on(RoomEvent.LocalTrackPublished, handleTrackPub);
    return () => {
      cancelled = true;
      lkRoom?.off(RoomEvent.LocalTrackPublished, handleTrackPub);
    };
  }, [selectedBg, selectedBgImage, customBgImage, aiVideoOptions, aiDenoise, localParticipant, localParticipant?.isCameraEnabled, lkRoom]);

  const [streamProfile, setStreamProfile] = useState<'standard' | 'high'>('standard');

  const getCameraVideoPreset = useCallback((res: '360p' | '720p' | '1080p', highPerf: boolean) => {
    if (isMobileBrowser() && res === '720p' && !highPerf) {
      return {
        ...VideoPresets.h540.resolution,
        frameRate: 24,
      };
    }
    const base =
      res === '1080p'
        ? VideoPresets.h1080.resolution
        : res === '720p'
          ? VideoPresets.h720.resolution
          : VideoPresets.h360.resolution;
    return {
      ...base,
      frameRate: highPerf && res !== '360p' ? 60 : isMobileBrowser() ? 24 : 30,
    };
  }, []);

  const handleFlipCamera = async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextFacing);
    if (localParticipant?.isCameraEnabled) {
      try {
        await localParticipant.setCameraEnabled(true, {
          facingMode: nextFacing,
          resolution: getCameraVideoPreset(selectedResolution, streamProfile === 'high'),
        });
        setToastMessage(`Switched to ${nextFacing === 'user' ? 'Front' : 'Back'} Camera`);
        setTimeout(() => setToastMessage(null), 2500);
      } catch (err: any) {
        console.warn("Failed to switch camera:", err);
      }
    }
  };

  // Isolated Feed & Stream Monitor State
  interface FeedExportItem {
    id: string;
    token: string;
    roomId: string;
    participantIdentity: string;
    participantName: string;
    isLocal?: boolean;
    createdAt: number;
    active: boolean;
    revokedAt?: number;
  }

  const [feedExports, setFeedExports] = useState<FeedExportItem[]>([]);
  const [contextMenu, setContextMenu] = useState<{
    isOpen: boolean;
    x: number;
    y: number;
    participant: Participant;
    isLocal: boolean;
    trackKey?: string;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedExportId, setCopiedExportId] = useState<string | null>(null);
  const [hostConfirmModal, setHostConfirmModal] = useState<{
    type: 'remove-participant' | 'end-meeting';
    targetIdentity?: string;
    name?: string;
  } | null>(null);

  // Pre-encode WebGL2 processor handles camera denoising & lighting cleanly, so skip duplicate CSS/canvas polling
  const localAIVideoFilter = 'none';
  const [liveFps, setLiveFps] = useState<number>(30);
  const [liveResolution, setLiveResolution] = useState<string>("1280 × 720");
  const [liveBitrate, setLiveBitrate] = useState<string>("~3.0 Mbps");

  // Shared In-Call Files State
  const [sharedFiles, setSharedFiles] = useState<SharedFileItem[]>([]);
  const [isSendFileDialogOpen, setIsSendFileDialogOpen] = useState(false);
  const [sendFileTarget, setSendFileTarget] = useState<string | undefined>(undefined);
  const [fileTransferToast, setFileTransferToast] = useState<{ id: string; name: string; size: number; senderName: string; downloadUrl?: string } | null>(null);
  const [chatSubTab, setChatSubTab] = useState<'messages' | 'files'>('messages');
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState(false);
  const [isBottomHovered, setIsBottomHovered] = useState(false);
  const incomingChunksRef = useRef<
    Map<
      string,
      {
        meta: any;
        chunks: Map<number, Uint8Array>;
        receivedBytes: number;
        lastProgressAt: number;
        startedAt: number;
        cancelled?: boolean;
      }
    >
  >(new Map());
  const cancelledOutgoingFilesRef = useRef<Set<string>>(new Set());

  const duplicateInRoom = useMemo(() => {
    const myBaseName = (localParticipant?.identity || '').split('#')[0].trim().toLowerCase();
    return Boolean(
      myBaseName &&
      remoteParticipants.some((p) => (p.identity || '').split('#')[0].trim().toLowerCase() === myBaseName)
    );
  }, [localParticipant?.identity, remoteParticipants]);

  // Auto-dismiss all transient banners/toasts cleanly via downward slide
  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => setToastMessage(null), 2800);
    return () => clearTimeout(t);
  }, [toastMessage]);

  useEffect(() => {
    if (!fileTransferToast) return;
    const t = setTimeout(() => setFileTransferToast(null), 6000);
    return () => clearTimeout(t);
  }, [fileTransferToast]);

  useEffect(() => {
    if (!broadcastBanner) return;
    const t = setTimeout(() => setBroadcastBanner(null), 7000);
    return () => clearTimeout(t);
  }, [broadcastBanner]);

  useEffect(() => {
    if (!hostUnmutePrompt) return;
    const t = setTimeout(() => setHostUnmutePrompt(null), 9000);
    return () => clearTimeout(t);
  }, [hostUnmutePrompt]);

  useEffect(() => {
    if (!duplicateInRoom || isRoomSpeakerMuted || dismissedSameRoomEchoBanner) return;
    const t = setTimeout(() => setDismissedSameRoomEchoBanner(true), 8000);
    return () => clearTimeout(t);
  }, [duplicateInRoom, isRoomSpeakerMuted, dismissedSameRoomEchoBanner]);

  // Available remote participant options for direct file sending
  const participantOptions = useMemo(() => {
    return remoteParticipants.map(p => ({
      identity: p.identity,
      name: p.identity.split('#')[0]
    }));
  }, [remoteParticipants]);

  // Data Channel: High-speed raw binary in-call file transfer receiver with automatic virus scanning
  const { send: sendFilePayload } = useDataChannel("file-transfer", (msg) => {
    try {
      const payload = msg.payload;
      if (isBinaryFileChunk(payload)) {
        const frame = decodeBinaryFileChunk(payload);
        if (!frame) return;
        const item = incomingChunksRef.current.get(frame.fileId);
        if (!item || item.cancelled) return;
        if (!item.chunks.has(frame.chunkIndex)) {
          item.chunks.set(frame.chunkIndex, frame.data);
          item.receivedBytes += frame.data.byteLength;
        }
        const now = performance.now();
        if (now - item.lastProgressAt >= 120 || item.chunks.size >= item.meta.totalChunks) {
          item.lastProgressAt = now;
          const elapsedSec = Math.max(0.1, (now - item.startedAt) / 1000);
          const speedBps = item.receivedBytes / elapsedSec;
          const progress = item.meta.fileSize > 0
            ? Math.min(99, Math.round((item.receivedBytes / item.meta.fileSize) * 100))
            : Math.min(99, Math.round((item.chunks.size / Math.max(1, item.meta.totalChunks)) * 100));
          setSharedFiles((prev) =>
            prev.map((f) => (f.id === frame.fileId ? { ...f, progress, speedBps } : f))
          );
        }
        return;
      }

      const payloadText = new TextDecoder().decode(payload);
      const data = JSON.parse(payloadText);

      if (data.targetIdentity && data.targetIdentity !== localParticipant.identity && data.senderIdentity !== localParticipant.identity) {
        return;
      }

      if (data.type === 'file-meta') {
        incomingChunksRef.current.set(data.fileId, {
          meta: data,
          chunks: new Map(),
          receivedBytes: 0,
          lastProgressAt: 0,
          startedAt: performance.now(),
        });

        setSharedFiles((prev) => {
          if (prev.some((f) => f.id === data.fileId)) return prev;
          return [{
            id: data.fileId,
            name: data.fileName,
            size: data.fileSize,
            type: data.fileType,
            senderIdentity: data.senderIdentity,
            senderName: data.senderName,
            targetIdentity: data.targetIdentity,
            targetName: data.targetName,
            progress: 0,
            status: 'receiving',
            scanStatus: data.scanStatus,
            scanFindings: Array.isArray(data.scanFindings) ? data.scanFindings : undefined,
            sha256: data.sha256,
            timestamp: data.timestamp || Date.now(),
            isOutgoing: false,
          }, ...prev];
        });
      } else if (data.type === 'file-cancel') {
        const item = incomingChunksRef.current.get(data.fileId);
        if (item) {
          item.cancelled = true;
          incomingChunksRef.current.delete(data.fileId);
        }
        setSharedFiles((prev) =>
          prev.map((f) => (f.id === data.fileId ? { ...f, status: 'cancelled' } : f))
        );
      } else if (data.type === 'file-complete') {
        const item = incomingChunksRef.current.get(data.fileId);
        if (!item || item.cancelled) return;
        incomingChunksRef.current.delete(data.fileId);

        const orderedParts: Uint8Array[] = [];
        const totalChunks = Number(item.meta.totalChunks || item.chunks.size);
        for (let i = 0; i < totalChunks; i++) {
          const part = item.chunks.get(i);
          if (part) orderedParts.push(part);
        }
        const blob = new Blob(orderedParts as BlobPart[], { type: item.meta.fileType || 'application/octet-stream' });

        setSharedFiles((prev) =>
          prev.map((f) => (f.id === data.fileId ? { ...f, status: 'scanning', progress: 100 } : f))
        );

        void scanFileForThreats(blob, item.meta.fileName || 'file', { context: 'chat' }).then((scan) => {
          if (scan.status === 'blocked') {
            setSharedFiles((prev) =>
              prev.map((f) =>
                f.id === data.fileId
                  ? {
                      ...f,
                      status: 'blocked',
                      scanStatus: 'blocked',
                      scanFindings: scan.findings,
                      progress: 100,
                    }
                  : f
              )
            );
            setToastMessage(`Blocked unsafe file "${item.meta.fileName}"`);
            setTimeout(() => setToastMessage(null), 5000);
            return;
          }

          const downloadUrl = URL.createObjectURL(blob);
          setSharedFiles((prev) =>
            prev.map((f) =>
              f.id === data.fileId
                ? {
                    ...f,
                    downloadUrl,
                    progress: 100,
                    status: 'completed',
                    scanStatus: scan.status,
                    scanFindings: scan.findings.length > 0 ? scan.findings : f.scanFindings,
                    sha256: scan.sha256 || f.sha256,
                  }
                : f
            )
          );

          setFileTransferToast({
            id: data.fileId,
            name: item.meta.fileName,
            size: item.meta.fileSize,
            senderName: item.meta.senderName,
            downloadUrl,
          });
          setTimeout(() => setFileTransferToast(null), 8000);
        });
      }
    } catch (err) {
      console.warn("File transfer data channel message parsing error:", err);
    }
  });

  const handleCancelFileTransfer = useCallback((fileId: string) => {
    cancelledOutgoingFilesRef.current.add(fileId);
    const incoming = incomingChunksRef.current.get(fileId);
    if (incoming) {
      incoming.cancelled = true;
      incomingChunksRef.current.delete(fileId);
    }
    setSharedFiles((prev) =>
      prev.map((f) => (f.id === fileId ? { ...f, status: 'cancelled' } : f))
    );
    safeSendData(sendFilePayload, { type: 'file-cancel', fileId }, true);
  }, [sendFilePayload, safeSendData]);

  const handleSendFile = async (
    file: File,
    targetIdentity?: string,
    targetName?: string,
    preScanResult?: FileScanResult
  ) => {
    if (!file) return;
    const fileId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const myName = localParticipant.identity.split('#')[0];
    cancelledOutgoingFilesRef.current.delete(fileId);

    const newFileItem: SharedFileItem = {
      id: fileId,
      name: file.name,
      size: file.size,
      type: file.type,
      senderIdentity: localParticipant.identity,
      senderName: myName,
      targetIdentity,
      targetName,
      progress: 0,
      status: preScanResult ? 'sending' : 'scanning',
      scanStatus: preScanResult?.status,
      scanFindings: preScanResult?.findings,
      sha256: preScanResult?.sha256,
      timestamp: Date.now(),
      isOutgoing: true,
    };
    setSharedFiles((prev) => [newFileItem, ...prev]);

    try {
      const scan = preScanResult || (await scanFileForThreats(file, file.name, { context: 'chat' }));
      if (scan.status === 'blocked') {
        setSharedFiles((prev) =>
          prev.map((f) =>
            f.id === fileId
              ? { ...f, status: 'blocked', scanStatus: 'blocked', scanFindings: scan.findings }
              : f
          )
        );
        setToastMessage(`Blocked "${file.name}" — unsafe file detected`);
        setTimeout(() => setToastMessage(null), 5000);
        return;
      }

      const localDownloadUrl = URL.createObjectURL(file);
      const totalChunks = Math.max(1, Math.ceil(file.size / BINARY_CHUNK_SIZE));
      setSharedFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? {
                ...f,
                downloadUrl: localDownloadUrl,
                status: 'sending',
                scanStatus: scan.status,
                scanFindings: scan.findings,
                sha256: scan.sha256,
              }
            : f
        )
      );

      if (lkRoom?.state !== ConnectionState.Connected) {
        throw new Error('Room disconnected during file send');
      }

      const metaPayload = JSON.stringify({
        type: 'file-meta',
        fileId,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type || 'application/octet-stream',
        senderIdentity: localParticipant.identity,
        senderName: myName,
        targetIdentity,
        targetName,
        totalChunks,
        scanStatus: scan.status,
        scanFindings: scan.findings,
        sha256: scan.sha256,
        timestamp: Date.now(),
      });
      await sendFilePayload(new TextEncoder().encode(metaPayload), { reliable: true });

      const startedAt = performance.now();
      let lastUiUpdateAt = 0;
      let sentBytes = 0;

      for (let i = 0; i < totalChunks; i++) {
        if (cancelledOutgoingFilesRef.current.has(fileId)) {
          cancelledOutgoingFilesRef.current.delete(fileId);
          return;
        }
        if (lkRoom?.state !== ConnectionState.Connected) {
          throw new Error('Room disconnected during file send');
        }

        const start = i * BINARY_CHUNK_SIZE;
        const end = Math.min(file.size, start + BINARY_CHUNK_SIZE);
        const sliceBuf = await file.slice(start, end).arrayBuffer();
        const chunkBytes = new Uint8Array(sliceBuf);
        const packet = encodeBinaryFileChunk(fileId, i, chunkBytes);
        await sendFilePayload(packet, { reliable: true });
        sentBytes += chunkBytes.byteLength;

        const now = performance.now();
        if (now - lastUiUpdateAt >= 120 || i === totalChunks - 1) {
          lastUiUpdateAt = now;
          const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
          const speedBps = sentBytes / elapsedSec;
          const progress = file.size > 0 ? Math.round((sentBytes / file.size) * 100) : 100;
          setSharedFiles((prev) =>
            prev.map((f) => (f.id === fileId ? { ...f, progress, speedBps } : f))
          );
        }

        // Yield cooperatively so scrolling, video, and audio stay silky smooth on large files
        if (i % 6 === 0) {
          await new Promise((r) => setTimeout(r, 4));
        }
      }

      if (lkRoom?.state === ConnectionState.Connected) {
        const completePayload = JSON.stringify({
          type: 'file-complete',
          fileId,
          targetIdentity,
        });
        await sendFilePayload(new TextEncoder().encode(completePayload), { reliable: true });
      }

      setSharedFiles((prev) =>
        prev.map((f) => (f.id === fileId ? { ...f, status: 'completed', progress: 100 } : f))
      );

      // Save lightweight file-shared notice to the meeting chat so everyone sees it after reload
      if (room && !targetIdentity) {
        const fileNoticeId = `fmsg_${fileId}`;
        const fileNotice: ExtendedChatMessage = {
          id: fileNoticeId,
          tabId: 'general',
          senderIdentity: localParticipant.identity,
          senderName: myName,
          text: `Shared file: ${file.name} (${formatFileSize(file.size)} · ${scan.status === 'clean' ? 'Scanned clean' : 'Review before opening'})`,
          timestamp: Date.now(),
          isSystem: true,
        };
        setDoc(doc(db, 'rooms', room, 'chatMessages', fileNoticeId), fileNotice).catch(() => {});
      }

      setToastMessage(`Sent "${file.name}"`);
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err) {
      console.error("Failed to send file:", err);
      setSharedFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, status: 'failed' } : f)));
    }
  };

  const openSendFileFor = (targetIdentity?: string) => {
    setSendFileTarget(targetIdentity);
    setIsSendFileDialogOpen(true);
  };

  // Data Channel: Collaborative Joint Workspace (Files, Real Cursor Sync, Whiteboard Strokes)
  const [workspaceIncomingMsg, setWorkspaceIncomingMsg] = useState<any>(null);
  const { send: sendWorkspacePayload } = useDataChannel("workspace-sync", (msg) => {
    try {
      const payloadText = new TextDecoder().decode(msg.payload);
      const data = JSON.parse(payloadText);
      setWorkspaceIncomingMsg({ ...data, _ts: Date.now() });
    } catch (err) {
      console.warn("Workspace sync message parsing error:", err);
    }
  });

  const handleBroadcastWorkspace = useCallback(async (data: any) => {
    if (lkRoom?.state !== ConnectionState.Connected) return;
    try {
      const payloadText = JSON.stringify(data);
      const encoded = new TextEncoder().encode(payloadText);
      await sendWorkspacePayload(encoded, { reliable: true });
    } catch (err) {
      console.warn("Failed to broadcast workspace sync payload:", err);
    }
  }, [sendWorkspacePayload, lkRoom]);

  // Sync active isolated feed exports from Firestore
  useEffect(() => {
    if (!room) return;
    const q = collection(db, 'rooms', room, 'feedExports');
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list: FeedExportItem[] = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() } as FeedExportItem);
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setFeedExports(list);
    }, (err) => {
      console.warn('[MeetingPage] feedExports snapshot error:', err);
    });
    return () => unsubscribe();
  }, [room]);

  // Monitor outbound video telemetry from localParticipant (only while Settings tab is open to avoid periodic re-renders)
  useEffect(() => {
    if (!localParticipant || activeTab !== 'settings') return;
    const updateTelemetry = () => {
      const camPub = localParticipant.getTrackPublication(Track.Source.Camera);
      if (camPub?.videoTrack) {
        const mediaStreamTrack = camPub.videoTrack.mediaStreamTrack;
        const settings = mediaStreamTrack ? mediaStreamTrack.getSettings() : null;
        if (settings?.width && settings?.height) {
          setLiveResolution(`${settings.width} × ${settings.height}`);
        } else {
          setLiveResolution(selectedResolution === '1080p' ? '1920 × 1080' : selectedResolution === '720p' ? '1280 × 720' : '640 × 360');
        }
        if (settings?.frameRate) {
          setLiveFps(Math.round(settings.frameRate));
        } else {
          setLiveFps(streamProfile === 'high' && selectedResolution !== '360p' ? 60 : 30);
        }
        setLiveBitrate(streamProfile === 'high' ? '~4.5 Mbps' : '~3.5 Mbps');
      } else {
        setLiveResolution(selectedResolution === '1080p' ? '1920 × 1080' : selectedResolution === '720p' ? '1280 × 720' : '640 × 360');
        setLiveFps(streamProfile === 'high' && selectedResolution !== '360p' ? 60 : 30);
        setLiveBitrate('0.0 Mbps (Camera Off)');
      }
    };

    updateTelemetry();
    const interval = setInterval(updateTelemetry, 3000);
    return () => clearInterval(interval);
  }, [localParticipant, streamProfile, selectedResolution, localParticipant?.isCameraEnabled, activeTab]);

  const copyIsolatedFeedLink = async (participant: Participant) => {
    if (!room || !participant) return;
    const exportId = `exp_${Math.random().toString(36).substring(2, 9)}_${Date.now()}`;
    const exportToken = `tok_${Math.random().toString(36).substring(2, 12)}`;
    const identity = participant.identity;
    const participantName = participant.identity.split('#')[0] || (participant.isLocal ? 'You' : 'Participant');
    
    const feedUrl = `${window.location.origin}/isolated-feed/${encodeURIComponent(room)}/${encodeURIComponent(identity)}?token=${exportToken}`;
    
    // 1. Immediate synchronous / direct clipboard copy to preserve user gesture
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(feedUrl);
        copied = true;
      }
    } catch (err) {
      console.warn("Direct clipboard write failed, attempting fallback textarea copy:", err);
    }

    if (!copied) {
      try {
        const textArea = document.createElement("textarea");
        textArea.value = feedUrl;
        textArea.style.position = "fixed";
        textArea.style.left = "-9999px";
        textArea.style.top = "-9999px";
        textArea.setAttribute("readonly", "");
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textArea);
      } catch (fallbackErr) {
        console.warn("Fallback copy error:", fallbackErr);
      }
    }

    setToastMessage("Feed link copied to clipboard! Ready to paste into OBS or browser.");
    setTimeout(() => {
      setToastMessage(null);
    }, 3500);

    // 2. Background async save to Firestore
    try {
      setDoc(doc(db, 'rooms', room, 'feedExports', exportId), {
        id: exportId,
        token: exportToken,
        roomId: room,
        participantIdentity: identity,
        participantName: participantName,
        isLocal: participant.isLocal,
        createdAt: Date.now(),
        active: true,
      }).catch(e => console.warn("Could not persist feed export to Firestore:", e));
    } catch (err) {
      console.warn("Could not save feed export to Firestore:", err);
    }
  };

  const copyVideoFrameSnapshot = async (participant: Participant) => {
    if (!participant) return;
    try {
      // Find video element matching this participant
      const videos = document.querySelectorAll('video');
      let targetVideo: HTMLVideoElement | null = null;
      for (let i = 0; i < videos.length; i++) {
        const v = videos[i];
        const pSid = (v.closest('[data-participant-identity]') as HTMLElement)?.dataset?.participantIdentity;
        if (pSid === participant.identity || (!pSid && participant.isLocal)) {
          targetVideo = v;
          break;
        }
      }

      if (!targetVideo && videos.length > 0) {
        targetVideo = videos[0];
      }

      if (targetVideo && targetVideo.videoWidth > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = targetVideo.videoWidth;
        canvas.height = targetVideo.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(targetVideo, 0, 0);
          canvas.toBlob(async (blob) => {
            if (blob && navigator.clipboard && (window as any).ClipboardItem) {
              try {
                await navigator.clipboard.write([
                  new ClipboardItem({ 'image/png': blob })
                ]);
                setToastMessage("Video snapshot copied to clipboard as image!");
                setTimeout(() => setToastMessage(null), 3000);
                return;
              } catch (clipErr) {
                console.warn("ClipboardItem write failed:", clipErr);
              }
            }
            // Fallback download if clipboard item not supported
            const dataUrl = canvas.toDataURL('image/png');
            const link = document.createElement('a');
            link.href = dataUrl;
            link.download = `snapshot_${participant.identity.split('#')[0]}_${Date.now()}.png`;
            link.click();
            setToastMessage("Video snapshot saved!");
            setTimeout(() => setToastMessage(null), 3000);
          }, 'image/png');
          return;
        }
      }
      setToastMessage("Snapshot copied!");
      setTimeout(() => setToastMessage(null), 2500);
    } catch (err) {
      console.warn("Snapshot capture error:", err);
      setToastMessage("Could not capture frame snapshot");
      setTimeout(() => setToastMessage(null), 2500);
    }
  };

  const revokeExportToken = async (exportId: string) => {
    if (!room || !exportId) return;
    try {
      await updateDoc(doc(db, 'rooms', room, 'feedExports', exportId), {
        active: false,
        revokedAt: Date.now()
      });
    } catch (err) {
      try {
        await deleteDoc(doc(db, 'rooms', room, 'feedExports', exportId));
      } catch {}
    }
  };

  const copyExportLinkAgain = async (item: FeedExportItem) => {
    const feedUrl = `${window.location.origin}/isolated-feed/${encodeURIComponent(room)}/${encodeURIComponent(item.participantIdentity)}?token=${item.token}`;
    await navigator.clipboard.writeText(feedUrl);
    setCopiedExportId(item.id);
    setToastMessage("Feed link copied to clipboard. Ready for OBS.");
    setTimeout(() => {
      setCopiedExportId(null);
    }, 2000);
    setTimeout(() => {
      setToastMessage((prev) => (prev === "Feed link copied to clipboard. Ready for OBS." ? null : prev));
    }, 3500);
  };

  const activeFeedCount = useMemo(() => {
    return feedExports.filter(f => f.active !== false).length;
  }, [feedExports]);

  const handleTileContextMenu = (e: React.MouseEvent, trackRef: TrackReferenceOrPlaceholder) => {
    e.preventDefault();
    e.stopPropagation();
    if (!trackRef?.participant) return;
    const x = Math.min(e.clientX, window.innerWidth - 270);
    const y = Math.min(e.clientY, window.innerHeight - 300);
    setContextMenu({
      isOpen: true,
      x: Math.max(10, x),
      y: Math.max(10, y),
      participant: trackRef.participant,
      isLocal: trackRef.participant.isLocal,
      trackKey: `${trackRef.participant.identity}::${trackRef.source}`,
    });
  };

  const bgImages = VIRTUAL_BG_PRESETS.map(p => ({ id: p.id, url: p.value, label: p.label }));

  // Clean formatted speaker attribution & Transcript Auto-save Logic
  const getMySpeakerName = useCallback(() => {
    const raw = localParticipant?.identity;
    if (raw) {
      const resolved = getDisplayName(raw);
      if (resolved && resolved !== 'Participant') return resolved;
    }
    if (user?.displayName) return user.displayName;
    if (typeof window !== 'undefined') {
      const guestStored = localStorage.getItem('forum_guest_username');
      if (guestStored?.trim()) return guestStored.trim();
    }
    return 'Speaker';
  }, [localParticipant?.identity, getDisplayName, user?.displayName]);

  const guestTranscriptKey = room ? `forum_guest_transcript_${room}` : '';
  const fullTranscriptLogRef = useRef<string>('');

  const persistGuestTranscriptLocal = useCallback((bodyText: string) => {
    if (!guestTranscriptKey || typeof window === 'undefined') return;
    try {
      const title = `Meeting Transcript: ${meetingDetails?.title || room} (${format(new Date(), 'PP')})`;
      localStorage.setItem(
        guestTranscriptKey,
        JSON.stringify({
          title,
          roomId: room,
          body: bodyText,
          updatedAt: Date.now(),
        })
      );
    } catch {}
  }, [guestTranscriptKey, meetingDetails?.title, room]);

  const safeRoomKey = (room || 'room').replace(/[^a-zA-Z0-9_-]/g, '_');

  const getTranscriptTitleAndHeader = useCallback(() => {
    const title = `Meeting Transcript: ${meetingDetails?.title || room} (${format(new Date(), 'PP')})`;
    const header = `# ${title}\n**Date:** ${transcriptSessionStartRef.current}\n**Room:** ${room}\n\n## Live Transcript\n`;
    return { title, header };
  }, [meetingDetails?.title, room]);

  const buildCompleteTranscriptText = useCallback((includeInterim = true) => {
    const { header } = getTranscriptTitleAndHeader();
    const baseHeader = existingTranscriptPrefixRef.current
      ? `${existingTranscriptPrefixRef.current.trimEnd()}\n`
      : header;

    const blocks = transcriptBlocksRef.current.map((b) => ({ ...b }));
    const interimClean = includeInterim ? localTranscriptRef.current.replace(/\s+/g, ' ').trim() : '';
    if (interimClean) {
      const mySpeaker = getMySpeakerName();
      const now = Date.now();
      const ts = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const last = blocks[blocks.length - 1];
      if (
        last &&
        last.speaker === mySpeaker &&
        now - last.timestamp < 120_000 &&
        last.text.length + 1 + interimClean.length <= MAX_TRANSCRIPT_BLOCK_CHARS
      ) {
        if (!(interimClean.length > 4 && last.text.toLowerCase().endsWith(interimClean.toLowerCase()))) {
          blocks[blocks.length - 1] = {
            ...last,
            text: `${last.text} ${interimClean}`.trim(),
          };
        }
      } else {
        blocks.push({
          id: 'interim',
          identity: localParticipant?.identity || mySpeaker,
          speaker: mySpeaker,
          timeLabel: ts,
          text: interimClean,
          timestamp: now,
        });
      }
    }

    const formattedBlocks = blocks
      .map((b) => `\n**[${b.timeLabel}] ${b.speaker}:** ${b.text}\n`)
      .join('');

    return `${baseHeader}${formattedBlocks}`;
  }, [getTranscriptTitleAndHeader, getMySpeakerName, localParticipant?.identity]);

  const flushTranscriptBuffer = useCallback(async () => {
    const activeUser = user || komuUser;
    if (!activeUser) return;
    if (!transcriptDirtyRef.current) return;

    if (isSyncingTranscriptRef.current) {
      transcriptNeedsResyncRef.current = true;
      return;
    }

    const deterministicId = transcriptNoteIdRef.current || `transcript_${activeUser.uid}_${safeRoomKey}`;
    isSyncingTranscriptRef.current = true;

    try {
      do {
        transcriptNeedsResyncRef.current = false;
        transcriptDirtyRef.current = false;

        if (!hasLoadedExistingTranscriptRef.current) {
          try {
            const snap = await getDoc(doc(komuDb, 'notes', deterministicId));
            if (snap.exists()) {
              hasCreatedTranscriptDocRef.current = true;
              const existingBody = (snap.data()?.body || '').trimEnd();
              if (existingBody && !existingTranscriptPrefixRef.current) {
                existingTranscriptPrefixRef.current = existingBody;
              }
            }
          } catch {}
          hasLoadedExistingTranscriptRef.current = true;
        }

        const { title } = getTranscriptTitleAndHeader();
        const canonicalBody = buildCompleteTranscriptText(false);
        fullTranscriptLogRef.current = canonicalBody;

        const payload: Record<string, any> = {
          uid: activeUser.uid,
          title,
          body: canonicalBody,
          type: 'transcript',
          roomId: room || '',
          isArchive: false,
          isTrash: false,
          updatedAt: serverTimestamp(),
          color: '#ffffff',
        };
        if (!hasCreatedTranscriptDocRef.current) {
          payload.createdAt = serverTimestamp();
        }

        await setDoc(doc(komuDb, 'notes', deterministicId), payload, { merge: true });
        hasCreatedTranscriptDocRef.current = true;
        transcriptNoteIdRef.current = deterministicId;
        setTranscriptNoteId(deterministicId);
        lastFlushTimeRef.current = Date.now();
      } while (transcriptNeedsResyncRef.current);
    } catch (err) {
      console.error("[MeetingPage] Failed to sync transcript note:", err);
      transcriptDirtyRef.current = true;
    } finally {
      isSyncingTranscriptRef.current = false;
    }
  }, [user, komuUser, safeRoomKey, getTranscriptTitleAndHeader, buildCompleteTranscriptText, room]);

  const createTranscriptNoteDocIfNeeded = useCallback(async () => {
    const activeUser = user || komuUser;
    if (!activeUser || isCreatingTranscriptRef.current) return;
    const deterministicId = `transcript_${activeUser.uid}_${safeRoomKey}`;
    if (transcriptNoteIdRef.current === deterministicId && hasCreatedTranscriptDocRef.current) return;

    isCreatingTranscriptRef.current = true;
    try {
      const noteRef = doc(komuDb, 'notes', deterministicId);
      if (!hasLoadedExistingTranscriptRef.current) {
        try {
          const snap = await getDoc(noteRef);
          if (snap.exists()) {
            hasCreatedTranscriptDocRef.current = true;
            const existingBody = (snap.data()?.body || '').trimEnd();
            if (existingBody && !existingTranscriptPrefixRef.current) {
              existingTranscriptPrefixRef.current = existingBody;
            }
          }
        } catch {}
        hasLoadedExistingTranscriptRef.current = true;
      }

      const { title } = getTranscriptTitleAndHeader();
      const canonicalBody = buildCompleteTranscriptText(false);
      fullTranscriptLogRef.current = canonicalBody;

      const payload: Record<string, any> = {
        uid: activeUser.uid,
        title,
        body: canonicalBody,
        type: 'transcript',
        roomId: room || '',
        isArchive: false,
        isTrash: false,
        updatedAt: serverTimestamp(),
        color: '#ffffff',
      };
      if (!hasCreatedTranscriptDocRef.current) {
        payload.createdAt = serverTimestamp();
      }
      await setDoc(noteRef, payload, { merge: true });
      hasCreatedTranscriptDocRef.current = true;
      transcriptNoteIdRef.current = deterministicId;
      setTranscriptNoteId(deterministicId);
      lastFlushTimeRef.current = Date.now();
    } catch (err) {
      console.error("[MeetingPage] Failed to create single transcript note:", err);
    } finally {
      isCreatingTranscriptRef.current = false;
    }
  }, [user, komuUser, safeRoomKey, getTranscriptTitleAndHeader, buildCompleteTranscriptText, room]);

  // Create/attach the single background transcript doc once connected (no duplicates)
  useEffect(() => {
    if (!autoSaveTranscript || !(user || komuUser) || connectionState !== ConnectionState.Connected) return;
    if (!transcriptNoteIdRef.current && !isCreatingTranscriptRef.current) {
      void createTranscriptNoteDocIfNeeded();
    }
  }, [autoSaveTranscript, user, komuUser, connectionState, createTranscriptNoteDocIfNeeded]);

  const appendToTranscriptNote = useCallback(async (speaker: string, text: string, identityArg?: string) => {
    const cleanText = text.replace(/\s+/g, ' ').trim();
    if (!autoSaveTranscriptRef.current || !cleanText) return;

    const cleanSpeaker = speaker && speaker !== 'You' ? speaker : getMySpeakerName();
    const now = Date.now();
    const prevCommit = lastCommittedSpeechRef.current;
    if (
      prevCommit &&
      prevCommit.speaker === cleanSpeaker &&
      now - prevCommit.at < 2500 &&
      (prevCommit.text.toLowerCase() === cleanText.toLowerCase() ||
        (cleanText.length > 5 && prevCommit.text.toLowerCase().endsWith(cleanText.toLowerCase())))
    ) {
      return;
    }
    lastCommittedSpeechRef.current = { speaker: cleanSpeaker, text: cleanText, at: now };

    const resolvedIdentity = identityArg || localParticipant?.identity || cleanSpeaker;
    const timeLabel = new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const chunks: string[] = [];
    if (cleanText.length <= MAX_TRANSCRIPT_BLOCK_CHARS) {
      chunks.push(cleanText);
    } else {
      let remaining = cleanText;
      while (remaining.length > MAX_TRANSCRIPT_BLOCK_CHARS) {
        let splitIdx = remaining.lastIndexOf('. ', MAX_TRANSCRIPT_BLOCK_CHARS);
        if (splitIdx < MAX_TRANSCRIPT_BLOCK_CHARS * 0.4) {
          splitIdx = remaining.lastIndexOf(' ', MAX_TRANSCRIPT_BLOCK_CHARS);
        }
        if (splitIdx <= 0) splitIdx = MAX_TRANSCRIPT_BLOCK_CHARS;
        chunks.push(remaining.slice(0, splitIdx + 1).trim());
        remaining = remaining.slice(splitIdx + 1).trim();
      }
      if (remaining) chunks.push(remaining);
    }

    const blocks = transcriptBlocksRef.current;
    for (const piece of chunks) {
      const currentLast = blocks[blocks.length - 1];
      const canMerge = Boolean(
        currentLast &&
        currentLast.speaker === cleanSpeaker &&
        now - currentLast.timestamp < 120_000 &&
        currentLast.text.length + 1 + piece.length <= MAX_TRANSCRIPT_BLOCK_CHARS
      );

      if (canMerge) {
        if (!(piece.length > 4 && currentLast.text.toLowerCase().endsWith(piece.toLowerCase()))) {
          blocks[blocks.length - 1] = {
            ...currentLast,
            text: `${currentLast.text} ${piece}`.trim(),
            timestamp: now,
          };
        }
      } else {
        blocks.push({
          id: `tb_${now}_${Math.random().toString(36).slice(2, 7)}`,
          identity: resolvedIdentity,
          speaker: cleanSpeaker,
          timeLabel,
          text: piece,
          timestamp: now,
        });
      }
    }

    setTranscriptions([...blocks.slice(-80)]);

    const fullBody = buildCompleteTranscriptText(false);
    fullTranscriptLogRef.current = fullBody;
    hasDownloadedTranscriptRef.current = false;
    transcriptDirtyRef.current = true;
    persistGuestTranscriptLocal(fullBody);

    const activeUser = user || komuUser;
    if (!activeUser) return;

    if (Date.now() - lastFlushTimeRef.current > 550) {
      void flushTranscriptBuffer();
    }
  }, [user, komuUser, localParticipant?.identity, getMySpeakerName, buildCompleteTranscriptText, persistGuestTranscriptLocal, flushTranscriptBuffer]);

  const persistTranscriptKeepalive = useCallback((includeInterim = true) => {
    if (!autoSaveTranscriptRef.current) return;
    const bodyText = buildCompleteTranscriptText(includeInterim);
    const hasSpokenLines =
      transcriptBlocksRef.current.length > 0 ||
      Boolean(localTranscriptRef.current.trim()) ||
      bodyText.includes('**[');
    if (!hasSpokenLines) return;

    persistGuestTranscriptLocal(bodyText);

    const activeUser = user || komuUser;
    if (!activeUser?.uid) return;

    const deterministicId = transcriptNoteIdRef.current || `transcript_${activeUser.uid}_${safeRoomKey}`;
    const { title } = getTranscriptTitleAndHeader();

    // Always write a local recovery entry synchronously in case browser kills network before completion
    try {
      const raw = localStorage.getItem('forum_pending_transcript_sync_v1');
      const existing = raw ? JSON.parse(raw) : {};
      existing[deterministicId] = {
        docId: deterministicId,
        uid: activeUser.uid,
        title,
        body: bodyText,
        roomId: room || '',
        updatedAt: Date.now(),
      };
      localStorage.setItem('forum_pending_transcript_sync_v1', JSON.stringify(existing));
    } catch {}

    const token = cachedIdTokenRef.current;
    if (!token) return;

    const dbId = (firebaseConfig as any).firestoreDatabaseId || '(default)';
    const url =
      `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(dbId)}/documents/notes/${encodeURIComponent(deterministicId)}` +
      `?updateMask.fieldPaths=uid&updateMask.fieldPaths=title&updateMask.fieldPaths=body&updateMask.fieldPaths=type&updateMask.fieldPaths=roomId&updateMask.fieldPaths=isArchive&updateMask.fieldPaths=isTrash&updateMask.fieldPaths=updatedAt`;

    const payload = JSON.stringify({
      fields: {
        uid: { stringValue: activeUser.uid },
        title: { stringValue: title },
        body: { stringValue: bodyText },
        type: { stringValue: 'transcript' },
        roomId: { stringValue: room || '' },
        isArchive: { booleanValue: false },
        isTrash: { booleanValue: false },
        updatedAt: { timestampValue: new Date().toISOString() },
      },
    });

    try {
      void fetch(url, {
        method: 'PATCH',
        keepalive: payload.length <= 60000,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: payload,
      }).then((res) => {
        if (res.ok) {
          try {
            const raw = localStorage.getItem('forum_pending_transcript_sync_v1');
            if (raw) {
              const map = JSON.parse(raw);
              delete map[deterministicId];
              if (Object.keys(map).length === 0) {
                localStorage.removeItem('forum_pending_transcript_sync_v1');
              } else {
                localStorage.setItem('forum_pending_transcript_sync_v1', JSON.stringify(map));
              }
            }
          } catch {}
        }
      }).catch(() => {});
    } catch {}
  }, [buildCompleteTranscriptText, persistGuestTranscriptLocal, user, komuUser, safeRoomKey, getTranscriptTitleAndHeader, room]);

  const downloadTranscriptFileIfNeeded = useCallback(() => {
    if (hasDownloadedTranscriptRef.current || !autoSaveTranscriptRef.current || !autoDownloadTranscriptRef.current) return;
    const bodyText = buildCompleteTranscriptText(true);
    const hasSpokenLines =
      transcriptBlocksRef.current.length > 0 ||
      Boolean(localTranscriptRef.current.trim()) ||
      bodyText.includes('**[');
    if (!hasSpokenLines) return;

    hasDownloadedTranscriptRef.current = true;
    try {
      const { title } = getTranscriptTitleAndHeader();
      downloadStyledTranscript({
        roomId: room || safeRoomKey,
        title,
        dateText: transcriptSessionStartRef.current,
        rawBody: bodyText,
      });
    } catch {
      hasDownloadedTranscriptRef.current = false;
    }
  }, [buildCompleteTranscriptText, getTranscriptTitleAndHeader, room, safeRoomKey]);

  transcriptAutoDownloadHelpersRef.current = {
    saveKeepalive: () => persistTranscriptKeepalive(true),
    downloadFile: downloadTranscriptFileIfNeeded,
  };

  const flushTranscriptBeforeExit = useCallback(async () => {
    const pendingInterim = localTranscriptRef.current.trim();
    if (pendingInterim) {
      const speakerName = getMySpeakerName();
      localTranscriptRef.current = "";
      setLocalTranscript("");
      await appendToTranscriptNote(speakerName, pendingInterim, localParticipant?.identity);
    }
    if (transcriptDirtyRef.current) {
      await flushTranscriptBuffer();
    }
  }, [getMySpeakerName, localParticipant?.identity, appendToTranscriptNote, flushTranscriptBuffer]);

  const flushTranscriptBeforeExitRef = useRef(flushTranscriptBeforeExit);
  flushTranscriptBeforeExitRef.current = flushTranscriptBeforeExit;

  // AI Meeting Summary State (Uses AI on-demand / end-of-meeting — NOT live background polling)
  const {
    selectedModel: selectedAiModel,
    setSelectedModel: setSelectedAiModel,
    models: aiModels,
    activeModel: activeAiModel,
    refreshStatus: refreshAiStatus,
  } = useAiModels();
  const [isAiSummarizing, setIsAiSummarizing] = useState(false);
  const [aiSummaryStatus, setAiSummaryStatus] = useState<string | null>(null);
  const [lastAiSyncedAt, setLastAiSyncedAt] = useState<number | null>(null);
  const [generatedAiNote, setGeneratedAiNote] = useState<string>(() => {
    if (typeof window === 'undefined' || !room) return '';
    try {
      return localStorage.getItem(`forum_guest_ai_notes_${room}`) || '';
    } catch {
      return '';
    }
  });

  const buildMeetingTranscriptSnapshot = useCallback(() => {
    const mySpeaker = getMySpeakerName();
    const transcriptLines: string[] = [];
    transcriptions.forEach((t) => {
      const speakerLabel =
        t.identity === localParticipant?.identity || t.identity === 'You'
          ? mySpeaker
          : getDisplayName(t.identity);
      const tsLabel = new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      transcriptLines.push(`[${tsLabel}] ${speakerLabel}: ${t.text}`);
    });
    if (localTranscriptRef.current.trim()) {
      transcriptLines.push(`[Live] ${mySpeaker}: ${localTranscriptRef.current.trim()}`);
    }
    if (transcriptBufferRef.current.length > 0) {
      transcriptLines.push(...transcriptBufferRef.current);
    }
    chatMessages.forEach((c) => {
      transcriptLines.push(`[Chat] ${getDisplayName(c.from?.identity)}: ${c.message}`);
    });

    const participantsList = Array.from(
      new Set([mySpeaker, ...remoteParticipants.map((p) => getDisplayName(p.identity))].filter(Boolean))
    );

    const transcriptSnapshot =
      transcriptLines.join("\n").trim() ||
      fullTranscriptLogRef.current.trim() ||
      `Meeting session "${meetingDetails?.title || room}" in room ${room}. Participants present: ${participantsList.join(', ')}.`;

    return { transcriptSnapshot, participantsList };
  }, [getMySpeakerName, transcriptions, localParticipant?.identity, getDisplayName, chatMessages, remoteParticipants, meetingDetails?.title, room]);

  useEffect(() => {
    if (!sessionSummaryDataRef) return;
    const { transcriptSnapshot, participantsList } = buildMeetingTranscriptSnapshot();
    sessionSummaryDataRef.current = {
      sessionSid: activeSessionSidRef.current || undefined,
      transcriptSnapshot,
      participants: participantsList,
      initialAiSummary: generatedAiNote || undefined,
    };
  }, [sessionSummaryDataRef, buildMeetingTranscriptSnapshot, generatedAiNote]);

  const persistAiNoteToFirestore = useCallback(async (noteText: string) => {
    if (!noteText.trim()) return;
    try {
      if (room) localStorage.setItem(`forum_guest_ai_notes_${room}`, noteText);
    } catch {}

    const activeUser = user || komuUser;
    if (!activeUser?.uid) {
      setLastAiSyncedAt(Date.now());
      return;
    }

    const summaryDocId = `summary_${activeUser.uid}_${safeRoomKey}`;
    const title = `AI Summary: ${meetingDetails?.title || room} (${format(new Date(), 'PP')})`;
    await setDoc(doc(komuDb, 'notes', summaryDocId), {
      uid: activeUser.uid,
      title,
      body: noteText,
      type: 'summary',
      roomId: room || '',
      isArchive: false,
      isTrash: false,
      updatedAt: serverTimestamp(),
      color: '#ffffff'
    }, { merge: true });
    setLastAiSyncedAt(Date.now());
  }, [user, komuUser, meetingDetails?.title, room, safeRoomKey]);

  const generateAiMeetingSummary = useCallback(async (
    formatType: 'summary' | 'action_items' | 'full_notes' = 'summary'
  ) => {
    if (isAiSummarizing || activeAiModel?.disabled) return;
    setIsAiSummarizing(true);
    setAiSummaryStatus("Generating AI meeting summary…");
    try {
      const { transcriptSnapshot, participantsList } = buildMeetingTranscriptSnapshot();

      const payload = JSON.stringify({
        transcript: transcriptSnapshot.slice(-28000),
        existingNotes: generatedAiNote ? generatedAiNote.slice(-8000) : undefined,
        meetingTitle: meetingDetails?.title || `Meeting ${room}`,
        participants: participantsList,
        formatType,
        model: selectedAiModel,
      });

      let res: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          res = await fetch('/api/ai/meeting-notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload
          });
          if (res.ok || (res.status !== 502 && res.status !== 503 && res.status !== 504)) {
            break;
          }
        } catch {
          // Silently retry once without surfacing API error popups
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }

      if (!res || !res.ok) {
        setAiSummaryStatus('Summary temporarily busy. Switch models or try again in a moment.');
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (data?.status === 'paused') {
        setAiSummaryStatus(
          typeof data?.message === 'string' && data.message.trim()
            ? data.message
            : 'AI model is cooling on its global timer. Switch models or retry shortly.'
        );
        return;
      }
      const generatedNote = data.result || data.summary || data.notes || "";
      if (!generatedNote) {
        setAiSummaryStatus('Add a bit more spoken or written notes, then try again.');
        return;
      }

      setGeneratedAiNote(generatedNote);
      await persistAiNoteToFirestore(generatedNote);

      const metaNote = [
        data?.model ? String(data.model) : '',
        data?.switchedFrom ? 'auto-backup' : '',
        Number(data?.chunksProcessed) > 1 ? `${data.chunksProcessed} parts` : '',
      ].filter(Boolean).join(' · ');

      setToastMessage(
        formatType === 'action_items'
          ? `Action items saved${metaNote ? ` (${metaNote})` : ''}`
          : `AI meeting summary saved${metaNote ? ` (${metaNote})` : ''}`
      );
      setTimeout(() => setToastMessage(null), 3200);
      setAiSummaryStatus(metaNote ? `Generated via ${metaNote}` : null);
    } catch (err: any) {
      console.warn("AI summary paused:", err?.message || err);
      setAiSummaryStatus('Could not reach the summary service. Please retry shortly.');
    } finally {
      setIsAiSummarizing(false);
      void refreshAiStatus(true);
    }
  }, [
    isAiSummarizing,
    activeAiModel?.disabled,
    selectedAiModel,
    refreshAiStatus,
    buildMeetingTranscriptSnapshot,
    generatedAiNote,
    meetingDetails?.title,
    room,
    persistAiNoteToFirestore,
  ]);

  // Periodic background flush & guaranteed keepalive save on tab hide / unload / unmount
  useEffect(() => {
    if (autoSaveTranscript) {
      flushIntervalRef.current = setInterval(() => {
        void flushTranscriptBuffer();
      }, 8000);
    } else {
      if (flushIntervalRef.current) clearInterval(flushIntervalRef.current);
      void flushTranscriptBuffer();
    }

    const handleVisibilityOrUnload = () => {
      if (document.visibilityState === 'hidden') {
        transcriptAutoDownloadHelpersRef.current.saveKeepalive();
        void flushTranscriptBuffer();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityOrUnload);

    return () => {
      if (flushIntervalRef.current) clearInterval(flushIntervalRef.current);
      document.removeEventListener('visibilitychange', handleVisibilityOrUnload);
      transcriptAutoDownloadHelpersRef.current.saveKeepalive();
      void flushTranscriptBeforeExitRef.current();
    };
  }, [autoSaveTranscript, flushTranscriptBuffer]);

  const getMySpeakerNameRef = useRef(getMySpeakerName);
  getMySpeakerNameRef.current = getMySpeakerName;
  const appendToTranscriptNoteRef = useRef(appendToTranscriptNote);
  appendToTranscriptNoteRef.current = appendToTranscriptNote;

  const isCaptionsEnabledRef = useRef(isCaptionsEnabled);
  isCaptionsEnabledRef.current = isCaptionsEnabled;
  const vocabularyRef = useRef<string[]>([]);
  vocabularyRef.current = useMemo(() => {
    const terms = new Set<string>();
    const myName = getMySpeakerName();
    if (myName && myName !== 'You') terms.add(myName);
    remoteParticipants.forEach((p) => {
      const n = getDisplayName(p.identity);
      if (n) terms.add(n);
    });
    if (meetingDetails?.title) {
      meetingDetails.title
        .split(/\s+/)
        .map((w) => w.replace(/[^a-zA-Z0-9'-]/g, ''))
        .filter((w) => w.length >= 3)
        .slice(0, 8)
        .forEach((w) => terms.add(w));
    }
    return Array.from(terms).slice(0, 25);
  }, [getMySpeakerName, remoteParticipants, getDisplayName, meetingDetails?.title]);

  // Live Captions & Always-On Background Transcription (Unified Desktop + Mobile)
  // Streams 16kHz PCM from a cloned LiveKit mic track directly to Gemini 3.5 Transcribe Live (WebSocket),
  // with automatic pre-roll VAD 16kHz WAV fallback to Gemini 3.5 Transcribe (/api/ai/transcribe).
  // Eliminates browser SpeechRecognition errors and mobile OS dictation chimes.
  useEffect(() => {
    const shouldTranscribe = (autoSaveTranscript || isCaptionsEnabled) && localParticipant?.isMicrophoneEnabled;
    if (!shouldTranscribe) {
      if (transcriptionControllerRef.current) {
        transcriptionControllerRef.current.stop();
        transcriptionControllerRef.current = null;
      }
      if (localTranscriptRef.current.trim()) {
        const pending = localTranscriptRef.current.trim();
        const mySpeaker = getMySpeakerNameRef.current();
        localTranscriptRef.current = "";
        setLocalTranscript("");
        void appendToTranscriptNoteRef.current(mySpeaker, pending, localParticipant?.identity);
      }
      void flushTranscriptBuffer();
      return;
    }

    let isCancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryCount = 0;
    let lastInterimBroadcastAt = 0;

    const bootTranscription = () => {
      if (isCancelled) return;
      const micPub = localParticipant?.getTrackPublication(Track.Source.Microphone);
      const rawTrack = micPub?.track?.mediaStreamTrack;

      if (!rawTrack || rawTrack.readyState !== 'live') {
        if (retryCount < 20) {
          retryCount++;
          retryTimer = setTimeout(bootTranscription, 250);
        }
        return;
      }

      if (transcriptionControllerRef.current) {
        transcriptionControllerRef.current.stop();
        transcriptionControllerRef.current = null;
      }

      transcriptionControllerRef.current = startLiveGeminiTranscription(rawTrack, {
        language: savedCaptionLanguage,
        getVocabulary: () => vocabularyRef.current,
        getPreviousContext: () => {
          const blocks = transcriptBlocksRef.current;
          if (!blocks.length) return '';
          return blocks
            .slice(-2)
            .map((b) => b.text)
            .join(' ')
            .slice(-180);
        },
        onInterim: (interimText) => {
          if (isCancelled) return;
          const cleaned = interimText.replace(/\s+/g, ' ').trim();
          localTranscriptRef.current = cleaned;
          setLocalTranscript(cleaned);

          if (!cleaned) return;
          const mySpeaker = getMySpeakerNameRef.current();
          if (isCaptionsEnabledRef.current) {
            showSingleCaption(mySpeaker, cleaned, true);
          }
          const now = Date.now();
          if (now - lastInterimBroadcastAt > 200) {
            lastInterimBroadcastAt = now;
            safeSendData(
              sendTranscription,
              {
                text: cleaned,
                identity: localParticipant?.identity,
                isFinal: false,
              },
              true
            );
          }
        },
        onFinal: (finalText) => {
          if (isCancelled) return;
          const cleaned = finalText.replace(/\s+/g, ' ').trim();
          if (!cleaned) return;

          localTranscriptRef.current = '';
          setLocalTranscript('');
          const mySpeaker = getMySpeakerNameRef.current();

          void appendToTranscriptNoteRef.current(mySpeaker, cleaned, localParticipant?.identity);
          safeSendData(
            sendTranscription,
            {
              text: cleaned,
              identity: localParticipant?.identity,
              isFinal: true,
            },
            true
          );
          if (isCaptionsEnabledRef.current) {
            showSingleCaption(mySpeaker, cleaned, true);
          }
        },
      });
    };

    const handleTrackPublished = () => {
      if (!isCancelled && !transcriptionControllerRef.current) {
        retryCount = 0;
        bootTranscription();
      }
    };

    lkRoom?.on(RoomEvent.LocalTrackPublished, handleTrackPublished);
    const initialBootTimer = setTimeout(bootTranscription, 150);

    return () => {
      isCancelled = true;
      clearTimeout(initialBootTimer);
      if (retryTimer) clearTimeout(retryTimer);
      lkRoom?.off(RoomEvent.LocalTrackPublished, handleTrackPublished);
      if (transcriptionControllerRef.current) {
        transcriptionControllerRef.current.stop();
        transcriptionControllerRef.current = null;
      }
    };
  }, [isCaptionsEnabled, autoSaveTranscript, savedCaptionLanguage, localParticipant?.isMicrophoneEnabled, localParticipant?.identity, localParticipant, lkRoom]);

  // Handle Incoming Transcriptions
  const { send: sendTranscription } = useDataChannel("transcription", (msg) => {
    try {
      const payload = JSON.parse(new TextDecoder().decode(msg.payload));
      const speakerLabel = getDisplayName(payload.identity);
      if (payload.text) {
        showSingleCaption(speakerLabel, payload.text, false);
      }

      if (payload.isFinal && payload.text) {
        void appendToTranscriptNoteRef.current(speakerLabel, payload.text, payload.identity);
      }
    } catch {}
  });

  // Apply Camera Device, Resolution & Profile Settings safely
  const prevCamSettingsRef = useRef<{ videoId: string; res: string; profile: string } | null>(null);
  useEffect(() => {
    const cur = { videoId: selectedVideoId, res: selectedResolution, profile: streamProfile };
    const prev = prevCamSettingsRef.current;
    prevCamSettingsRef.current = cur;
    if (!prev) return;
    if (prev.videoId === cur.videoId && prev.res === cur.res && prev.profile === cur.profile) return;
    if (localParticipant?.isCameraEnabled) {
      localParticipant.setCameraEnabled(true, {
        ...(selectedVideoId && selectedVideoId !== 'default' ? { deviceId: selectedVideoId } : {}),
        facingMode,
        resolution: getCameraVideoPreset(selectedResolution, streamProfile === 'high'),
      }).catch(err => {
        console.warn("Could not switch camera settings:", err?.message || err);
      });
    }
  }, [selectedVideoId, selectedResolution, streamProfile, localParticipant, facingMode, getCameraVideoPreset]);

  useEffect(() => {
    saveAudioSoundMode(audioSoundMode);
    if (audioSmoothProcessorRef.current) {
      audioSmoothProcessorRef.current.setMode(audioSoundMode);
    }
  }, [audioSoundMode]);

  useEffect(() => {
    savePerformanceAudioOptions(performanceAudioOptions);
    if (audioSmoothProcessorRef.current) {
      audioSmoothProcessorRef.current.setPerformanceOptions(performanceAudioOptions);
    }
  }, [performanceAudioOptions]);

  // Apply selected audio output device (sinkId) cleanly
  useEffect(() => {
    if (!lkRoom || !selectedSpeakerId || selectedSpeakerId === 'default') return;
    try {
      void lkRoom.switchActiveDevice('audiooutput', selectedSpeakerId).catch(() => {});
    } catch {}
  }, [lkRoom, selectedSpeakerId]);

  useEffect(() => {
    if (audioSmoothProcessorRef.current) {
      audioSmoothProcessorRef.current.setNoiseCancellation(noiseCancellation);
    }
  }, [noiseCancellation]);

  // Apply balanced jitter buffer & playout delay on subscribed remote audio tracks and recover video/screen shares on tab return
  useEffect(() => {
    if (!lkRoom) return;
    const applyAllRemoteAudioBuffers = () => {
      lkRoom.remoteParticipants.forEach((p) => {
        p.audioTrackPublications.forEach((pub) => {
          if (pub.track && pub.track.kind === Track.Kind.Audio) {
            applyUltraCleanRemoteTrackOptions(pub.track, ultraCleanAudioRef.current);
          }
        });
      });
    };

    const recoverRemoteMediaOnVisible = () => {
      if (document.visibilityState !== 'visible') return;
      applyAllRemoteAudioBuffers();
      lkRoom.remoteParticipants.forEach((p) => {
        p.videoTrackPublications.forEach((pub) => {
          try {
            if (pub.source === Track.Source.ScreenShare) {
              if (!pub.isSubscribed) pub.setSubscribed(true);
              if (typeof (pub as any).setEnabled === 'function') (pub as any).setEnabled(true);
              if (typeof (pub as any).setVideoQuality === 'function') (pub as any).setVideoQuality(VideoQuality.HIGH);
            } else if (pub.source === Track.Source.Camera && pub.isSubscribed && !pub.isMuted) {
              if (typeof (pub as any).setEnabled === 'function') (pub as any).setEnabled(true);
            }
          } catch {}
        });
      });
    };

    applyAllRemoteAudioBuffers();

    const handleRemoteTrackSubscribed = (track: Track) => {
      if (track.kind === Track.Kind.Audio) {
        applyUltraCleanRemoteTrackOptions(track, ultraCleanAudioRef.current);
        if (!isRoomSpeakerMutedRef.current) {
          keepMobileBackgroundAudioAlive({
            lkRoom,
            allowRemotePlayback: true,
          });
        }
      }
    };
    const handleRemoteTrackUnmuted = (pub: any) => {
      if (pub?.track && pub.track.kind === Track.Kind.Audio) {
        applyUltraCleanRemoteTrackOptions(pub.track, ultraCleanAudioRef.current);
      }
    };
    let recoverTimers: number[] = [];
    const scheduleRecover = () => {
      if (document.visibilityState !== 'visible') return;
      recoverTimers.forEach((id) => window.clearTimeout(id));
      recoverRemoteMediaOnVisible();
      recoverTimers = [
        window.setTimeout(recoverRemoteMediaOnVisible, 250),
        window.setTimeout(recoverRemoteMediaOnVisible, 850),
      ];
    };

    lkRoom.on(RoomEvent.TrackSubscribed, handleRemoteTrackSubscribed);
    lkRoom.on(RoomEvent.TrackUnmuted, handleRemoteTrackUnmuted);
    document.addEventListener('visibilitychange', scheduleRecover);
    window.addEventListener('focus', scheduleRecover);
    window.addEventListener('pageshow', scheduleRecover);
    return () => {
      recoverTimers.forEach((id) => window.clearTimeout(id));
      lkRoom.off(RoomEvent.TrackSubscribed, handleRemoteTrackSubscribed);
      lkRoom.off(RoomEvent.TrackUnmuted, handleRemoteTrackUnmuted);
      document.removeEventListener('visibilitychange', scheduleRecover);
      window.removeEventListener('focus', scheduleRecover);
      window.removeEventListener('pageshow', scheduleRecover);
    };
  }, [lkRoom, ultraCleanAudio]);

  useEffect(() => {
    if (audioSmoothProcessorRef.current) {
      audioSmoothProcessorRef.current.setMicInMix(isAppAudioSharing ? includeMicWithAppAudio : true);
    }
  }, [isAppAudioSharing, includeMicWithAppAudio]);

  useEffect(() => {
    if (audioSmoothProcessorRef.current) {
      audioSmoothProcessorRef.current.setExternalAudioGain(appAudioVolume);
    }
  }, [appAudioVolume]);

  const prevAudioDevicePrefsRef = useRef<{
    deviceId: string;
    echo: boolean;
    mode: AudioSoundMode;
    ultraClean: boolean;
  } | null>(null);

  useEffect(() => {
    if (!localParticipant || (!isMicEnabled && !isAppAudioSharing)) return;
    let cancelled = false;

    const attachAudioProcessor = async () => {
      if (cancelled) return;
      const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
      const audioTrack = micPub?.audioTrack as LocalAudioTrack | undefined;
      if (!audioTrack) return;

      // Boost WebRTC sender priority / bitrate cleanly when Ultra Clean Audio is active
      void applyUltraCleanSenderOptions(audioTrack, ultraCleanAudio, audioSoundMode);

      // CRITICAL: Never route a live microphone through Web Audio DSP when the tab/browser is backgrounded
      // (browsers suspend AudioContext when hidden, turning processed mic audio into dead silence).
      const isHiddenWithoutAppMix =
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden' &&
        !appAudioStreamRef.current;

      // Bypass processor completely for zero-overhead paths ONLY when Ultra Clean Audio is OFF, or when hidden:
      // 1) standard mode with noise cancellation off and no App/Tab mix
      // 2) Live Performance Pure Direct mode with no App/Tab mix
      // 3) browser/app backgrounded or screen locked
      const isPureDirectBypass =
        !ultraCleanAudio &&
        audioSoundMode === 'performance' &&
        performanceAudioOptions.profile === 'pure_direct' &&
        !appAudioStreamRef.current;

      if (
        isHiddenWithoutAppMix ||
        (!ultraCleanAudio && audioSoundMode === 'standard' && !noiseCancellation && !appAudioStreamRef.current) ||
        isPureDirectBypass
      ) {
        try {
          if (audioTrack.getProcessor()) {
            await audioTrack.stopProcessor();
          }
        } catch {}
        return;
      }

      try {
        // When Ultra Clean Audio is enabled, ensure AudioContext runs at 48kHz so GTCRN & RNNoise WASM lock at native fidelity
        if (
          ultraCleanAudio &&
          audioSmoothCtxRef.current &&
          audioSmoothCtxRef.current.state !== 'closed' &&
          audioSmoothCtxRef.current.sampleRate !== 48000
        ) {
          try {
            if (audioTrack.getProcessor()) {
              await audioTrack.stopProcessor();
            }
          } catch {}
          try {
            await audioSmoothCtxRef.current.close();
          } catch {}
          audioSmoothCtxRef.current = null;
        }

        if (!audioSmoothCtxRef.current || audioSmoothCtxRef.current.state === 'closed') {
          const prewarmed = consumeUnlockedMeetingAudioContext(ultraCleanAudio ? 48000 : undefined);
          if (prewarmed && prewarmed.state !== 'closed') {
            audioSmoothCtxRef.current = prewarmed;
          } else {
            const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
            if (ultraCleanAudio) {
              try {
                audioSmoothCtxRef.current = new AudioCtx({ sampleRate: 48000, latencyHint: 'playback' });
              } catch {
                audioSmoothCtxRef.current = new AudioCtx({ latencyHint: 'playback' });
              }
            } else {
              audioSmoothCtxRef.current = new AudioCtx({ latencyHint: 'playback' });
            }
          }
        }
        const ctx = audioSmoothCtxRef.current;
        if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
          await ctx.resume().catch(() => {});
        }
        // CRITICAL: Never route a live microphone through a suspended Web Audio graph (outputs dead silence).
        // If browser blocked AudioContext autoplay, keep raw mic audible and attach DSP automatically on first tap/resume.
        if (ctx.state !== 'running' && !appAudioStreamRef.current) {
          try {
            if (audioTrack.getProcessor()) {
              await audioTrack.stopProcessor();
            }
          } catch {}
          const retryWhenUnlocked = () => {
            if (cancelled || !audioSmoothCtxRef.current || audioSmoothCtxRef.current.state === 'closed') return;
            void audioSmoothCtxRef.current.resume().then(() => {
              if (!cancelled && audioSmoothCtxRef.current?.state === 'running') {
                window.removeEventListener('pointerdown', retryWhenUnlocked);
                window.removeEventListener('touchstart', retryWhenUnlocked);
                window.removeEventListener('keydown', retryWhenUnlocked);
                void attachAudioProcessor();
              }
            }).catch(() => {});
          };
          ctx.addEventListener('statechange', () => {
            if (!cancelled && ctx.state === 'running') {
              window.removeEventListener('pointerdown', retryWhenUnlocked);
              window.removeEventListener('touchstart', retryWhenUnlocked);
              window.removeEventListener('keydown', retryWhenUnlocked);
              void attachAudioProcessor();
            }
          }, { once: true });
          window.addEventListener('pointerdown', retryWhenUnlocked, { passive: true });
          window.addEventListener('touchstart', retryWhenUnlocked, { passive: true });
          window.addEventListener('keydown', retryWhenUnlocked, { passive: true });
          return;
        }
        ctx.onstatechange = () => {
          if (!cancelled && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
            void ctx.resume().catch(() => {});
          }
        };
        (audioTrack as any).setAudioContext?.(ctx);

        let shouldRebuildGraph = false;
        if (!audioSmoothProcessorRef.current) {
          audioSmoothProcessorRef.current = new ForumAudioSmoothingProcessor(
            audioSoundMode,
            performanceAudioOptions,
            noiseCancellation,
            ultraCleanAudio
          );
          shouldRebuildGraph = true;
        } else {
          if (audioSmoothProcessorRef.current.hasUltraNodesBuilt() !== ultraCleanAudio) {
            shouldRebuildGraph = true;
          }
          audioSmoothProcessorRef.current.setMode(audioSoundMode);
          audioSmoothProcessorRef.current.setPerformanceOptions(performanceAudioOptions);
          audioSmoothProcessorRef.current.setNoiseCancellation(noiseCancellation);
          audioSmoothProcessorRef.current.setUltraCleanAudio(ultraCleanAudio);
        }

        if (audioTrack.getProcessor() !== audioSmoothProcessorRef.current) {
          await audioTrack.setProcessor(audioSmoothProcessorRef.current as any);
        } else if (shouldRebuildGraph) {
          await audioTrack.stopProcessor().catch(() => {});
          await audioTrack.setProcessor(audioSmoothProcessorRef.current as any);
        }

        if (appAudioStreamRef.current) {
          audioSmoothProcessorRef.current.setExternalAudioStream(appAudioStreamRef.current, {
            mixWithMic: includeMicWithAppAudio,
            externalGain: appAudioVolume,
          });
        }
      } catch (procErr) {
        console.warn("[AudioSmoothing] Web Audio processor fallback:", procErr);
      }
    };

    const prevPrefs = prevAudioDevicePrefsRef.current;
    const prefsChanged =
      prevPrefs !== null &&
      (prevPrefs.deviceId !== selectedAudioId ||
        prevPrefs.echo !== echoCancellation ||
        prevPrefs.mode !== audioSoundMode ||
        prevPrefs.ultraClean !== ultraCleanAudio);
    prevAudioDevicePrefsRef.current = {
      deviceId: selectedAudioId,
      echo: echoCancellation,
      mode: audioSoundMode,
      ultraClean: ultraCleanAudio,
    };

    const applyAudioSetup = async () => {
      // Only re-capture hardware microphone if mic is already enabled and user switched device / echo / sound profile / ultraClean
      if (prefsChanged && !isSyntheticMicTrackRef.current && localParticipant.isMicrophoneEnabled) {
        const audioOpts = getCaptureOptionsForSoundMode(
          audioSoundMode,
          noiseCancellation,
          echoCancellation,
          selectedAudioId && selectedAudioId !== 'default' ? selectedAudioId : undefined,
          ultraCleanAudio
        );
        const publishOpts =
          audioSoundMode === 'performance'
            ? {
                audioPreset: ultraCleanAudio ? AudioPresets.musicHighQualityStereo : AudioPresets.musicStereo,
                dtx: false,
                red: true,
                stopMicTrackOnMute: false,
              }
            : { audioPreset: AudioPresets.speech, dtx: true, red: true, stopMicTrackOnMute: false };

        // Rebuild processor instance cleanly only when Ultra Clean toggles or AudioContext changes
        if (prevPrefs?.ultraClean !== ultraCleanAudio && audioTrackProcessorExists(localParticipant)) {
          try {
            const p = localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack as LocalAudioTrack | undefined;
            if (p?.getProcessor()) {
              await p.stopProcessor();
            }
          } catch {}
        }

        // Only cycle the mic track when switching between stereo performance and mono speech profiles
        if (
          prevPrefs !== null &&
          (prevPrefs.mode === 'performance') !== (audioSoundMode === 'performance') &&
          localParticipant.isMicrophoneEnabled
        ) {
          try {
            await localParticipant.setMicrophoneEnabled(false);
          } catch {}
        }

        try {
          await localParticipant.setMicrophoneEnabled(true, audioOpts, publishOpts);
        } catch (setupErr: any) {
          const setupMsg = String(setupErr?.message || setupErr || '').toLowerCase();
          if (setupMsg.includes('user gesture') || setupMsg.includes('activating capture')) {
            micBlockedByGestureRef.current = true;
            setIsMicEnabled(false);
            setToastMessage('Tap the Mic button to re-enable your microphone');
            setTimeout(() => setToastMessage(null), 3500);
            return;
          }
          // Strip Chromium-only goog* keys before falling back to bare capture so non-Chromium keeps raw stereo
          const {
            googEchoCancellation: _gec,
            googAutoGainControl: _gagc,
            googNoiseSuppression: _gns,
            googHighpassFilter: _ghpf,
            ...standardAudioOpts
          } = audioOpts;
          try {
            await localParticipant.setMicrophoneEnabled(true, standardAudioOpts, publishOpts);
          } catch (err: any) {
            const retryMsg = String(err?.message || err || '').toLowerCase();
            if (retryMsg.includes('user gesture') || retryMsg.includes('activating capture')) {
              micBlockedByGestureRef.current = true;
              setIsMicEnabled(false);
              return;
            }
            console.warn("Could not apply audio device/filter settings, retrying normal call audio:", err?.message || err);
            try {
              await localParticipant.setMicrophoneEnabled(true);
            } catch {}
          }
        }
      }
      await attachAudioProcessor();
    };

    const handleMicPublished = (pub: any) => {
      if (pub?.source === Track.Source.Microphone) {
        void attachAudioProcessor();
      }
    };
    const handleVisibilityOrFocus = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
      const audioTrack = micPub?.audioTrack as LocalAudioTrack | undefined;
      const ctx = audioSmoothCtxRef.current;
      if (ctx && ctx.state !== 'closed' && ctx.state !== 'running') {
        void ctx.resume().then(() => {
          if (!cancelled) void attachAudioProcessor();
        }).catch(() => {});
      } else if (audioTrack && !audioTrack.getProcessor?.()) {
        // Only attach if processor is missing so normal window focus clicks never interrupt live audio
        void attachAudioProcessor();
      }
    };
    lkRoom?.on(RoomEvent.LocalTrackPublished, handleMicPublished);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    void applyAudioSetup();
    return () => {
      cancelled = true;
      lkRoom?.off(RoomEvent.LocalTrackPublished, handleMicPublished);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [selectedAudioId, noiseCancellation, echoCancellation, audioSoundMode, ultraCleanAudio, performanceAudioOptions.profile, localParticipant, isMicEnabled, localParticipant?.isMicrophoneEnabled, lkRoom, isAppAudioSharing]);

  const toggleMicrophone = useCallback(
    async (desiredState?: boolean, opts?: { bypassSelfUnmuteLock?: boolean }): Promise<boolean> => {
      if (!localParticipant) return false;
      const currentlyEnabled = Boolean(localParticipant.isMicrophoneEnabled);
      const targetState = desiredState !== undefined ? desiredState : !currentlyEnabled;

      if (!targetState) {
        hostUnmuteBypassRef.current = false;
        setHostUnmutePrompt(null);
        setIsMicEnabled(false);
        try {
          await localParticipant.setMicrophoneEnabled(false);
        } catch (err: any) {
          console.warn("Mute microphone error:", err?.message || err);
        }
        return true;
      }

      const canBypassLock = Boolean(opts?.bypassSelfUnmuteLock || hostUnmuteBypassRef.current);
      if (!allowUnmuteSelf && !hasAdminAuthority && !canBypassLock) {
        setToastMessage("The host has muted participants and prevented unmuting");
        setTimeout(() => setToastMessage(null), 3000);
        return false;
      }
      hostUnmuteBypassRef.current = false;
      setHostUnmutePrompt(null);
      setIsMicEnabled(true);
      unlockMobileBackgroundAudio();
      unlockMeetingAudioContext(ultraCleanAudio ? 48000 : undefined);
      if (audioSmoothCtxRef.current && audioSmoothCtxRef.current.state === 'suspended') {
        void audioSmoothCtxRef.current.resume().catch(() => {});
      }

      // Fast path: reuse existing live mic track without triggering browser permission calls
      const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
      const mediaTrack = micPub?.track?.mediaStreamTrack;
      if (micPub?.track && mediaTrack && mediaTrack.readyState === 'live') {
        try {
          if (typeof (micPub as any).unmute === 'function') {
            await (micPub as any).unmute();
          } else {
            await localParticipant.setMicrophoneEnabled(true);
          }
          return true;
        } catch {
          // Fall through to full capture retry
        }
      }

      const safeAudioOpts = getCaptureOptionsForSoundMode(
        audioSoundMode,
        noiseCancellation,
        echoCancellation,
        selectedAudioId && selectedAudioId !== 'default' ? selectedAudioId : undefined,
        ultraCleanAudio
      );
      const publishOpts =
        audioSoundMode === 'performance'
          ? {
              audioPreset: ultraCleanAudio ? AudioPresets.musicHighQualityStereo : AudioPresets.musicStereo,
              dtx: false,
              red: true,
              stopMicTrackOnMute: false,
            }
          : { audioPreset: AudioPresets.speech, dtx: true, red: true, stopMicTrackOnMute: false };

      try {
        await localParticipant.setMicrophoneEnabled(true, safeAudioOpts, publishOpts);
        micBlockedByGestureRef.current = false;
        return true;
      } catch (err: any) {
        const errName = err?.name || '';
        const errMsg = String(err?.message || err || '');
        const lowerErrMsg = errMsg.toLowerCase();
        if (lowerErrMsg.includes('user gesture') || lowerErrMsg.includes('activating capture')) {
          micBlockedByGestureRef.current = true;
          setIsMicEnabled(false);
          setToastMessage("Tap the Mic button to enable your microphone");
          setTimeout(() => setToastMessage(null), 3500);
          return false;
        }
        if (errName !== 'NotAllowedError' && errName !== 'PermissionDeniedError') {
          const {
            googEchoCancellation: _gec,
            googAutoGainControl: _gagc,
            googNoiseSuppression: _gns,
            googHighpassFilter: _ghpf,
            ...standardAudioOpts
          } = safeAudioOpts;
          try {
            await localParticipant.setMicrophoneEnabled(true, standardAudioOpts, publishOpts);
            return true;
          } catch {}
          try {
            await localParticipant.setMicrophoneEnabled(true);
            return true;
          } catch (fallbackErr: any) {
            setIsMicEnabled(false);
            setToastMessage(fallbackErr?.message || "Could not access microphone");
            setTimeout(() => setToastMessage(null), 3500);
            return false;
          }
        }
        setIsMicEnabled(false);
        setToastMessage(
          errName === 'NotAllowedError' || errName === 'PermissionDeniedError'
            ? "Microphone access is blocked in browser settings — allow mic permission for this site to unmute."
            : errMsg || "Could not unmute microphone"
        );
        setTimeout(() => setToastMessage(null), 4000);
        return false;
      }
    },
    [
      localParticipant,
      allowUnmuteSelf,
      hasAdminAuthority,
      audioSoundMode,
      noiseCancellation,
      echoCancellation,
      selectedAudioId,
      ultraCleanAudio,
    ]
  );
  toggleMicrophoneRef.current = toggleMicrophone;

  const stopAppAudioShare = useCallback(async () => {
    if (appAudioStreamRef.current) {
      appAudioStreamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      appAudioStreamRef.current = null;
    }

    if (audioSmoothProcessorRef.current) {
      audioSmoothProcessorRef.current.setExternalAudioStream(null, { mixWithMic: true });
    }

    if (syntheticSilentOscRef.current) {
      try { syntheticSilentOscRef.current.osc.stop(); } catch {}
      try { syntheticSilentOscRef.current.osc.disconnect(); } catch {}
      try { syntheticSilentOscRef.current.gain.disconnect(); } catch {}
      syntheticSilentOscRef.current = null;
    }

    setIsAppAudioSharing(false);
    setAppAudioLabel('');

    if (localParticipant) {
      const micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
      if (isSyntheticMicTrackRef.current) {
        isSyntheticMicTrackRef.current = false;
        setIsMicEnabled(false);
        if (micPub?.track) {
          try {
            await localParticipant.unpublishTrack(micPub.track, true);
          } catch {}
        }
      } else if (micWasMutedBeforeAppAudioRef.current) {
        micWasMutedBeforeAppAudioRef.current = false;
        setIsMicEnabled(false);
        try {
          await localParticipant.setMicrophoneEnabled(false);
        } catch {}
      }
    } else {
      isSyntheticMicTrackRef.current = false;
      micWasMutedBeforeAppAudioRef.current = false;
    }
  }, [localParticipant]);

  const startAppAudioShare = useCallback(async () => {
    if (!localParticipant) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      setToastMessage('App audio capture is not supported in this browser');
      setTimeout(() => setToastMessage(null), 3500);
      return;
    }

    if (!allowUnmuteSelf && !hasAdminAuthority) {
      setToastMessage('The host has muted participants and prevented sending audio');
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }

    try {
      const displayAttempts: any[] = [
        {
          video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 5 } },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          systemAudio: 'include',
          windowAudio: 'window',
          surfaceSwitching: 'include',
          selfBrowserSurface: 'exclude',
          suppressLocalAudioPlayback: false,
        },
        {
          video: true,
          audio: true,
          systemAudio: 'include',
          suppressLocalAudioPlayback: false,
        },
        {
          video: true,
          audio: true,
        },
      ];

      let stream: MediaStream | null = null;
      let lastDisplayErr: any = null;
      for (const opts of displayAttempts) {
        try {
          stream = await navigator.mediaDevices.getDisplayMedia(opts);
          break;
        } catch (attemptErr: any) {
          lastDisplayErr = attemptErr;
          const errName = attemptErr?.name || '';
          const errMsg = String(attemptErr?.message || '').toLowerCase();
          if (
            errName === 'AbortError' ||
            errName === 'NotAllowedError' ||
            errMsg.includes('permissions policy') ||
            errMsg.includes('display-capture') ||
            errMsg.includes('permission denied')
          ) {
            throw attemptErr;
          }
        }
      }

      if (!stream) {
        throw lastDisplayErr || new Error('Could not open app or tab audio picker');
      }

      // Immediately stop & remove video tracks so only the app/tab digital audio is shared
      stream.getVideoTracks().forEach((vt) => {
        try { vt.stop(); } catch {}
        try { stream.removeTrack(vt); } catch {}
      });

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
        setToastMessage('No audio detected — check "Share audio" when choosing a tab or window');
        setTimeout(() => setToastMessage(null), 4000);
        return;
      }

      if (appAudioStreamRef.current) {
        appAudioStreamRef.current.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
      }

      const wasMicActive = Boolean(localParticipant.isMicrophoneEnabled) && !isSyntheticMicTrackRef.current;
      micWasMutedBeforeAppAudioRef.current = !wasMicActive;
      const mixMic = wasMicActive;

      appAudioStreamRef.current = stream;
      setIncludeMicWithAppAudio(mixMic);
      setAppAudioLabel(audioTracks[0]?.label || 'App / Tab Audio');
      setIsAppAudioSharing(true);

      if (!audioSmoothCtxRef.current || audioSmoothCtxRef.current.state === 'closed') {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        audioSmoothCtxRef.current = new AudioCtx({ latencyHint: 'playback' });
      }
      if (audioSmoothCtxRef.current.state === 'suspended') {
        await audioSmoothCtxRef.current.resume().catch(() => {});
      }

      if (!audioSmoothProcessorRef.current) {
        audioSmoothProcessorRef.current = new ForumAudioSmoothingProcessor(
          audioSoundMode,
          performanceAudioOptions,
          noiseCancellation,
          ultraCleanAudio
        );
      }
      audioSmoothProcessorRef.current.setExternalAudioStream(stream, {
        mixWithMic: mixMic,
        externalGain: appAudioVolume,
      });

      audioTracks[0].addEventListener('ended', () => {
        void stopAppAudioShare();
      }, { once: true });

      // Ensure a live Microphone publication exists as the WebRTC carrier (even if mic was muted or unavailable)
      let micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
      if (micPub?.track?.mediaStreamTrack?.readyState === 'live') {
        isSyntheticMicTrackRef.current = false;
        setIsMicEnabled(true);
        if (!localParticipant.isMicrophoneEnabled) {
          try {
            if (typeof (micPub as any).unmute === 'function') {
              await (micPub as any).unmute();
            } else {
              await localParticipant.setMicrophoneEnabled(true);
            }
          } catch {}
        }
      } else {
        let realMicReady = false;
        if (wasMicActive) {
          realMicReady = await toggleMicrophone(true, { bypassSelfUnmuteLock: true });
        }
        micPub = localParticipant.getTrackPublication(Track.Source.Microphone);
        if (!realMicReady || !micPub?.track) {
          const ctx = audioSmoothCtxRef.current;
          const silentOsc = ctx.createOscillator();
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0;
          const silentDest = ctx.createMediaStreamDestination();
          silentOsc.connect(silentGain);
          silentGain.connect(silentDest);
          silentOsc.start();
          syntheticSilentOscRef.current = { osc: silentOsc, gain: silentGain };

          const carrierTrack = new LocalAudioTrack(silentDest.stream.getAudioTracks()[0], undefined, false);
          (carrierTrack as any).setAudioContext?.(ctx);
          await localParticipant.publishTrack(carrierTrack, {
            source: Track.Source.Microphone,
            audioPreset: AudioPresets.musicStereo,
            dtx: false,
            red: true,
          });
          isSyntheticMicTrackRef.current = true;
          setIsMicEnabled(true);
        }
      }

      const activePub = localParticipant.getTrackPublication(Track.Source.Microphone);
      const activeAudioTrack = activePub?.audioTrack as LocalAudioTrack | undefined;
      if (activeAudioTrack && audioSmoothCtxRef.current && audioSmoothProcessorRef.current) {
        (activeAudioTrack as any).setAudioContext?.(audioSmoothCtxRef.current);
        if (activeAudioTrack.getProcessor() !== audioSmoothProcessorRef.current) {
          await activeAudioTrack.setProcessor(audioSmoothProcessorRef.current as any);
        }
        audioSmoothProcessorRef.current.setExternalAudioStream(stream, {
          mixWithMic: mixMic,
          externalGain: appAudioVolume,
        });
      }

      setToastMessage('App audio connected — plays even when your device volume is 0');
      setTimeout(() => setToastMessage(null), 3500);
    } catch (err: any) {
      const errName = err?.name || '';
      const errMsg = String(err?.message || '').toLowerCase();
      if (errMsg.includes('permissions policy') || errMsg.includes('display-capture')) {
        setToastMessage('Browser permissions policy blocked app audio capture in this frame');
        setTimeout(() => setToastMessage(null), 4000);
      } else if (errName !== 'AbortError' && errName !== 'NotAllowedError') {
        setToastMessage('Could not capture app audio in this browser');
        setTimeout(() => setToastMessage(null), 3500);
      }
    }
  }, [
    localParticipant,
    allowUnmuteSelf,
    hasAdminAuthority,
    audioSoundMode,
    performanceAudioOptions,
    noiseCancellation,
    ultraCleanAudio,
    appAudioVolume,
    stopAppAudioShare,
    toggleMicrophone,
  ]);

  useEffect(() => {
    return () => {
      if (appAudioStreamRef.current) {
        appAudioStreamRef.current.getTracks().forEach((t) => {
          try { t.stop(); } catch {}
        });
        appAudioStreamRef.current = null;
      }
      if (syntheticSilentOscRef.current) {
        try { syntheticSilentOscRef.current.osc.stop(); } catch {}
        try { syntheticSilentOscRef.current.osc.disconnect(); } catch {}
        try { syntheticSilentOscRef.current.gain.disconnect(); } catch {}
        syntheticSilentOscRef.current = null;
      }
    };
  }, []);

  const handleHostSetParticipantMuted = useCallback(
    async (targetIdentity: string, shouldMute: boolean) => {
      const targetName = getDisplayName(targetIdentity);
      if (shouldMute) {
        safeSendData(sendHostControl, { action: 'mute-participant', targetIdentity }, true);
        setToastMessage(`Muted ${targetName}`);
        setTimeout(() => setToastMessage(null), 2500);
        return;
      }

      const targetParticipant = remoteParticipants.find(
        (p) => p.identity === targetIdentity || p.identity.split('#')[0] === targetIdentity.split('#')[0]
      );
      const micPub = targetParticipant?.getTrackPublication(Track.Source.Microphone);
      if (micPub?.trackSid) {
        const myCreatorToken = getRoomCreatorToken(room) || '';
        void buildLiveKitAuthHeaders().then((headers) =>
          fetch('/api/livekit/mute-track', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              room,
              identity: targetParticipant?.identity || targetIdentity,
              trackSid: micPub.trackSid,
              muted: false,
              creatorToken: myCreatorToken,
            }),
          })
        ).catch(() => {});
      }

      safeSendData(
        sendHostControl,
        {
          action: 'host-unmute',
          targetIdentity: targetParticipant?.identity || targetIdentity,
          fromName: getDisplayName(localParticipant.identity),
        },
        true
      );
      setToastMessage(`Unmuting ${targetName}`);
      setTimeout(() => setToastMessage(null), 2500);
    },
    [getDisplayName, localParticipant.identity, remoteParticipants, room, safeSendData, sendHostControl]
  );

  const handleStartRecordingAction = useCallback(
    async (mode: 'video' | 'audio') => {
      if (!isHost && !(isCoHost && allowCoHostRecord)) return;
      try {
        const recorder = new MeetingCompositeRecorder();
        await recorder.start(getLiveAudioTracks, room, {
          mode,
          meetingTitle: meetingDetails?.title || `Meeting ${room}`,
          getParticipants: () => recorderParticipantsRef.current,
          getStageOverlay: () => stageOverlayRef.current,
          soundMode: audioSoundModeRef.current,
          getSoundMode: () => audioSoundModeRef.current,
          getAudioProcessor: () => audioSmoothProcessorRef.current,
        });
        meetingRecorderRef.current = recorder;
        setRecordingSeconds(0);
        setRecordingStatus('recording');
        onRecordingChange?.(true);
        updateDoc(doc(db, 'rooms', room), { recordingStatus: 'recording' }).catch(() => {});
        appendActivityLog(mode === 'audio' ? 'Audio recording started' : 'Recording started');
        setToastMessage(mode === 'audio' ? "Audio recording started" : "Recording started");
        setTimeout(() => setToastMessage(null), 2500);
      } catch (err: any) {
        setToastMessage(err?.message || "Could not start recording in this browser");
        setTimeout(() => setToastMessage(null), 3500);
      }
    },
    [isHost, isCoHost, allowCoHostRecord, getLiveAudioTracks, room, meetingDetails?.title, onRecordingChange, appendActivityLog]
  );

  const handlePauseRecordingAction = useCallback(async () => {
    if (!isHost && !(isCoHost && allowCoHostRecord)) return;
    meetingRecorderRef.current?.pause();
    setRecordingStatus('paused');
    onRecordingChange?.(false);
    updateDoc(doc(db, 'rooms', room), { recordingStatus: 'paused' }).catch(() => {});
    setToastMessage("Recording paused");
    setTimeout(() => setToastMessage(null), 2500);
  }, [isHost, isCoHost, allowCoHostRecord, onRecordingChange, room]);

  const handleResumeRecordingAction = useCallback(async () => {
    if (!isHost && !(isCoHost && allowCoHostRecord)) return;
    meetingRecorderRef.current?.resume();
    setRecordingStatus('recording');
    onRecordingChange?.(true);
    updateDoc(doc(db, 'rooms', room), { recordingStatus: 'recording' }).catch(() => {});
    setToastMessage("Recording resumed");
    setTimeout(() => setToastMessage(null), 2500);
  }, [isHost, isCoHost, allowCoHostRecord, onRecordingChange, room]);

  const handleStopRecordingAction = useCallback(async () => {
    if (!isHost && !(isCoHost && allowCoHostRecord)) return;
    await stopAndSaveRecordingNow();
    setToastMessage("Recording saved & downloaded");
    setTimeout(() => setToastMessage(null), 3000);
  }, [isHost, isCoHost, allowCoHostRecord, stopAndSaveRecordingNow]);

  const handleWheelDockSelect = useCallback(
    (id: WheelDockFeatureId) => {
      if (id === 'notes') {
        setNotesPanelTab('notes');
        setNotesPanelTabNonce((n) => n + 1);
        navigateSidebar(activeTab === 'notes' && notesPanelTab !== 'transcript' ? null : 'notes', null);
        return;
      }
      if (id === 'transcript') {
        setNotesPanelTab('transcript');
        setNotesPanelTabNonce((n) => n + 1);
        navigateSidebar(activeTab === 'notes' && notesPanelTab === 'transcript' ? null : 'notes', null);
        return;
      }
      if (id === 'recording') {
        if (!hasAdminAuthority) {
          setToastMessage("Only the host or co-host can open recording settings");
          setTimeout(() => setToastMessage(null), 2500);
          return;
        }
        setHostControlsInitialSection('recording');
        setHostControlsSectionNonce((n) => n + 1);
        navigateSidebar('host_controls', null);
        return;
      }
      if (id === 'livestream') {
        if (!hasAdminAuthority) {
          setToastMessage("Only the host or co-host can manage live streams");
          setTimeout(() => setToastMessage(null), 2500);
          return;
        }
        setHostControlsInitialSection('streaming');
        setHostControlsSectionNonce((n) => n + 1);
        navigateSidebar(activeTab === 'host_controls' && hostControlsInitialSection === 'streaming' ? null : 'host_controls', null);
        return;
      }
      if (id === 'captions') {
        setIsCaptionsEnabled((prev) => !prev);
        return;
      }
      if (id === 'host_controls') {
        setHostControlsInitialSection('home');
        setHostControlsSectionNonce((n) => n + 1);
        navigateSidebar(activeTab === 'host_controls' ? null : 'host_controls', null);
        return;
      }
      if (id === 'tools') {
        navigateSidebar(activeTab === 'tools' || activeTab === 'host_controls' ? null : 'tools', null);
        return;
      }
      navigateSidebar(activeTab === id ? null : id, null);
    },
    [activeTab, hasAdminAuthority, hostControlsInitialSection, navigateSidebar, notesPanelTab]
  );

  const sendReaction = (emoji: string) => {
    const id = Date.now();
    const x = 20 + Math.random() * 60; // Random horizontal position
    setReactions(prev => [...prev, { id, emoji, x }]);
    setTimeout(() => {
      setReactions(prev => prev.filter(r => r.id !== id));
    }, 4000);
    // Send to others via reaction data channel
    safeSendData(sendReactionData, { type: 'reaction', emoji }, true);
  };

  useEffect(() => {
    if (reactionMessage) {
      try {
        const data = JSON.parse(new TextDecoder().decode(reactionMessage.payload));
        if (data.type === 'reaction') {
          const id = Date.now();
          const x = 20 + Math.random() * 60;
          setReactions(prev => [...prev, { id, emoji: data.emoji, x }]);
          setTimeout(() => {
            setReactions(prev => prev.filter(r => r.id !== id));
          }, 4000);
        }
      } catch (e) {
        console.error("Failed to parse reaction", e);
      }
    }
  }, [reactionMessage]);

  useEffect(() => {
    if (handRaiseMessage) {
      try {
        const data = JSON.parse(new TextDecoder().decode(handRaiseMessage.payload));
        if (data.type === 'hand-raise' && data.identity) {
          setRaisedHands(prev => ({ ...prev, [data.identity]: data.raised }));
        }
      } catch (e) {
        console.error("Failed to parse hand raise", e);
      }
    }
  }, [handRaiseMessage]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, customTabMessages, activityLogs, activeChatTabId]);

  const toggleHandRaise = () => {
    if (connectionState !== ConnectionState.Connected) return;
    const newState = !isHandRaised;
    setIsHandRaised(newState);
    setRaisedHands(prev => ({ ...prev, [localParticipant.identity]: newState }));
    safeSendData(sendHandRaise, {
      type: 'hand-raise',
      raised: newState,
      identity: localParticipant.identity,
      displayName: localParticipant.identity.split('#')[0],
    }, true);
  };

  const getTrackKey = useCallback((t?: TrackReferenceOrPlaceholder | null) => {
    if (!t?.participant) return '';
    return `${t.participant.identity}::${t.source}`;
  }, []);

  // Sync existing annotations when a new screen share appears, and purge stale annotations when screen sharing ends
  const activeScreenShareKeysSig = useMemo(
    () =>
      tracks
        .filter((t) => t.source === Track.Source.ScreenShare && t.participant)
        .map((t) => `${t.participant.identity}::${t.source}`)
        .sort()
        .join('|'),
    [tracks]
  );
  const prevScreenShareKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const activeKeys = activeScreenShareKeysSig ? activeScreenShareKeysSig.split('|').filter(Boolean) : [];
    const activeSet = new Set(activeKeys);

    for (const k of activeKeys) {
      if (!prevScreenShareKeysRef.current.has(k)) {
        safeSendData(sendScreenAnnotationDataRef.current, { type: 'ann:sync-request', targetKey: k }, true);
      }
    }
    prevScreenShareKeysRef.current = activeSet;

    setScreenAnnotations((prev) => {
      const existingKeys = Object.keys(prev);
      if (existingKeys.every((k) => activeSet.has(k))) return prev;
      const next: Record<string, ScreenAnnotationStroke[]> = {};
      for (const k of existingKeys) {
        if (activeSet.has(k)) next[k] = prev[k];
      }
      return next;
    });
    setRemoteLiveScreenStrokes((prev) => {
      const existingKeys = Object.keys(prev);
      if (existingKeys.every((k) => activeSet.has(k))) return prev;
      const next: Record<string, Record<string, ScreenAnnotationStroke>> = {};
      for (const k of existingKeys) {
        if (activeSet.has(k)) next[k] = prev[k];
      }
      return next;
    });
  }, [activeScreenShareKeysSig, safeSendData]);

  const isKeyPinnedForAll = useCallback((key: string, participantIdentity?: string) => {
    if (pinnedForAllKeys.includes(key)) return true;
    if (participantIdentity) {
      const base = participantIdentity.split('#')[0];
      return pinnedForAllKeys.some(
        (k) => k === participantIdentity || k.startsWith(`${participantIdentity}::`) || k.split('::')[0].split('#')[0] === base
      );
    }
    return false;
  }, [pinnedForAllKeys]);

  const isTrackPinned = useCallback((t?: TrackReferenceOrPlaceholder | null) => {
    if (!t?.participant) return false;
    const key = getTrackKey(t);
    return pinnedIdentities.has(key) || pinnedIdentities.has(t.participant.identity) || isKeyPinnedForAll(key, t.participant.identity);
  }, [pinnedIdentities, getTrackKey, isKeyPinnedForAll]);

  const processedTracks = useMemo(() => {
    if (!tracks || tracks.length === 0) return [];

    // Filter out hidden non-video (always keep ScreenShare) and pending waiting-room participants
    const seenKeys = new Set<string>();
    const filtered = tracks.filter(t => {
      if (!t.participant) return false;
      // Deduplicate any transient duplicate camera/screen track references per participant
      const uniqueKey = `${t.participant.identity}::${t.source}`;
      if (seenKeys.has(uniqueKey)) return false;
      seenKeys.add(uniqueKey);

      if (hideNonVideo && !t.participant?.isCameraEnabled && !t.participant?.isLocal && t.source !== Track.Source.ScreenShare) return false;
      
      // Filter out pending participants
      try {
        const meta = JSON.parse(t.participant.metadata || "{}");
        if (t.participant.isLocal) return true;
        
        // Hosts and Admitted participants are always visible
        if (meta.isHost === true) return true;
        
        // Show if explicitly admitted by host locally OR if metadata is not pending
        if (meta.pending === true) {
          if (isHost && admittedSids.has(t.participant.sid)) return true;
          return false;
        }
      } catch {}

      return true;
    });

    // Strictly deterministic sort — NEVER reorder by isSpeaking so Grid cards never jump when someone talks
    return filtered.sort((a, b) => {
      const aId = a.participant?.identity || "";
      const bId = b.participant?.identity || "";
      
      // Screen shares always ordered consistently first
      const aScreen = a.source === Track.Source.ScreenShare ? 1 : 0;
      const bScreen = b.source === Track.Source.ScreenShare ? 1 : 0;
      if (aScreen !== bScreen) return bScreen - aScreen;

      // Pinned tracks next
      const aPinned = isTrackPinned(a) ? 1 : 0;
      const bPinned = isTrackPinned(b) ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;

      // Remote participants before local participant, then alphabetical identity for zero-jitter Grid stability
      if (a.participant.isLocal !== b.participant.isLocal) return a.participant.isLocal ? 1 : -1;
      if (aId !== bId) return aId.localeCompare(bId);
      return String(a.source).localeCompare(String(b.source));
    }).slice(0, maxParticipants);
  }, [tracks, isTrackPinned, hideNonVideo, maxParticipants, isHost, admittedSids]);

  const visibleTracks = useMemo(() => {
    const MAX_TILES = isMobile ? 6 : 12;
    if (processedTracks.length <= MAX_TILES) {
      return processedTracks;
    }
    return processedTracks.slice(0, MAX_TILES - 1);
  }, [processedTracks, isMobile]);

  const extraTrackCount = Math.max(0, processedTracks.length - visibleTracks.length);

  const participantGridColumns = useMemo(() => {
    if (visibleTracks.length <= 1) return "grid-cols-1";
    if (isMobile) return "grid-cols-2";
    if (visibleTracks.length === 2) return "grid-cols-1 md:grid-cols-2";
    if (visibleTracks.length <= 4) return "grid-cols-2 md:grid-cols-4";
    if (visibleTracks.length <= 6) return "grid-cols-3 md:grid-cols-4";
    return "grid-cols-4";
  }, [visibleTracks.length, isMobile]);

  type StageTileItem =
    | { kind: 'track'; key: string; trackRef: TrackReferenceOrPlaceholder }
    | { kind: 'stage_card'; key: 'stage-presentation-card'; overlay: StageOverlayState };

  const stageItems = useMemo<StageTileItem[]>(() => {
    const trackItems: StageTileItem[] = processedTracks.map((t) => ({
      kind: 'track',
      key: getTrackKey(t),
      trackRef: t,
    }));

    if (!stageOverlay.active) return trackItems;

    const stageItem: StageTileItem = {
      kind: 'stage_card',
      key: 'stage-presentation-card',
      overlay: stageOverlay,
    };

    // Place pinned items first (both local and host-pinned-for-all); otherwise keep Stage Card and Screen Shares at top
    const combined = [stageItem, ...trackItems];
    return combined.sort((a, b) => {
      const aPinned =
        pinnedIdentities.has(a.key) ||
        isKeyPinnedForAll(a.key, a.kind === 'track' ? a.trackRef.participant.identity : undefined) ||
        (a.kind === 'track' && pinnedIdentities.has(a.trackRef.participant.identity))
          ? 1
          : 0;
      const bPinned =
        pinnedIdentities.has(b.key) ||
        isKeyPinnedForAll(b.key, b.kind === 'track' ? b.trackRef.participant.identity : undefined) ||
        (b.kind === 'track' && pinnedIdentities.has(b.trackRef.participant.identity))
          ? 1
          : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      const aPri = a.kind === 'stage_card' ? 2 : a.trackRef.source === Track.Source.ScreenShare ? 1 : 0;
      const bPri = b.kind === 'stage_card' ? 2 : b.trackRef.source === Track.Source.ScreenShare ? 1 : 0;
      return bPri - aPri;
    });
  }, [processedTracks, stageOverlay, getTrackKey, pinnedIdentities, isKeyPinnedForAll]);

  const visibleStageItems = useMemo(() => {
    const MAX_TILES = isMobile ? 6 : 12;
    if (stageItems.length <= MAX_TILES) return stageItems;
    return stageItems.slice(0, MAX_TILES - 1);
  }, [stageItems, isMobile]);

  const extraStageItemCount = Math.max(0, stageItems.length - visibleStageItems.length);

  const mobilePrimaryItem = useMemo(() => {
    if (!visibleStageItems.length) return null;
    return (
      visibleStageItems.find((item) =>
        item.key === mobilePrimaryIdentity ||
        (item.kind === 'track' && item.trackRef.participant.identity === mobilePrimaryIdentity)
      ) || visibleStageItems[0]
    );
  }, [visibleStageItems, mobilePrimaryIdentity]);

  const mobileSecondaryItem = useMemo(() => {
    if (!visibleStageItems.length || !mobilePrimaryItem) return null;
    return visibleStageItems.find((item) => item.key !== mobilePrimaryItem.key) || visibleStageItems[1] || null;
  }, [visibleStageItems, mobilePrimaryItem]);

  const twoTileKeys =
    visibleStageItems.length === 2
      ? `${visibleStageItems[0]?.key || ''}|${visibleStageItems[1]?.key || ''}`
      : '';

  useEffect(() => {
    if (!isMobile || !twoTileKeys) return;
    const keys = twoTileKeys.split('|');
    if (!mobilePrimaryIdentity || !keys.includes(mobilePrimaryIdentity)) {
      setMobilePrimaryIdentity(keys[0]);
    }
  }, [isMobile, twoTileKeys, mobilePrimaryIdentity]);

  const isPortraitMobile = isMobile && !isMobileLandscape;

  const isStageItemPinned = useCallback(
    (item: StageTileItem) => {
      if (
        spotlightIdentity &&
        (item.key === spotlightIdentity ||
          (item.kind === 'track' && item.trackRef.participant.identity === spotlightIdentity))
      ) {
        return true;
      }
      if (item.kind === 'stage_card') {
        return pinnedIdentities.has(item.key) || isKeyPinnedForAll(item.key);
      }
      return (
        pinnedIdentities.has(item.key) ||
        pinnedIdentities.has(item.trackRef.participant.identity) ||
        isKeyPinnedForAll(item.key, item.trackRef.participant.identity)
      );
    },
    [spotlightIdentity, pinnedIdentities, isKeyPinnedForAll]
  );

  const hasAnyPinned =
    pinnedIdentities.size > 0 || pinnedForAllKeys.length > 0 || Boolean(spotlightIdentity);

  const computedLayout = useMemo(() => {
    const someoneIsSharing =
      processedTracks.some((t) => t.source === Track.Source.ScreenShare) || stageOverlay.active;
    if (layoutMode === 'auto') {
      if (hasAnyPinned && stageItems.length > 1) return 'paged';
      if (someoneIsSharing && stageItems.length > 1) return isMobile ? 'paged' : 'sidebar';
      if (isMobile && stageItems.length > 1) return 'paged';
      return 'tiled';
    }
    if (layoutMode === 'paged') {
      return stageItems.length > 1 ? 'paged' : 'tiled';
    }
    if (layoutMode === 'spotlight') return 'imo';
    return layoutMode;
  }, [layoutMode, hasAnyPinned, processedTracks, stageOverlay.active, stageItems.length, isMobile]);

  const stagePages = useMemo<
    {
      id: string;
      label: string;
      isPinnedPage?: boolean;
      isSpeakerFocusPage?: boolean;
      isOthersScrollPage?: boolean;
      items: StageTileItem[];
    }[]
  >(() => {
    if (stageItems.length === 0) return [];
    const pagedLimit = isMobile ? 4 : 6;
    const gridLimit = isMobile ? 4 : 9;

    if (computedLayout === 'paged') {
      if (hasAnyPinned) {
        const pinnedItems = stageItems.filter(isStageItemPinned).sort((a, b) => {
          const aSpot =
            spotlightIdentity &&
            (a.key === spotlightIdentity ||
              (a.kind === 'track' && a.trackRef.participant.identity === spotlightIdentity))
              ? 1
              : 0;
          const bSpot =
            spotlightIdentity &&
            (b.key === spotlightIdentity ||
              (b.kind === 'track' && b.trackRef.participant.identity === spotlightIdentity))
              ? 1
              : 0;
          return bSpot - aSpot;
        });
        const otherItems = stageItems.filter((item) => !isStageItemPinned(item));

        const pages: {
          id: string;
          label: string;
          isPinnedPage?: boolean;
          isSpeakerFocusPage?: boolean;
          isOthersScrollPage?: boolean;
          items: StageTileItem[];
        }[] = [];

        if (pinnedItems.length > 0) {
          if (isMobile) {
            pages.push({
              id: 'pinned-mobile',
              label: 'Pinned',
              isPinnedPage: true,
              isSpeakerFocusPage: pinnedItems.length === 1,
              isOthersScrollPage: pinnedItems.length > 2,
              items: pinnedItems,
            });
          } else {
            for (let i = 0; i < pinnedItems.length; i += pagedLimit) {
              pages.push({
                id: `pinned-${i}`,
                label: pinnedItems.length > pagedLimit ? `Pinned ${Math.floor(i / pagedLimit) + 1}` : 'Pinned',
                isPinnedPage: true,
                items: pinnedItems.slice(i, i + pagedLimit),
              });
            }
          }
        }
        if (otherItems.length > 0) {
          if (isMobile) {
            pages.push({
              id: 'others-all',
              label: 'Others',
              isOthersScrollPage: true,
              items: otherItems,
            });
          } else {
            const totalOtherPages = Math.ceil(otherItems.length / pagedLimit);
            for (let i = 0; i < otherItems.length; i += pagedLimit) {
              const pageNum = Math.floor(i / pagedLimit) + 1;
              pages.push({
                id: `others-${i}`,
                label: totalOtherPages > 1 ? `Others ${pageNum}` : 'Others',
                items: otherItems.slice(i, i + pagedLimit),
              });
            }
          }
        }
        return pages.length > 0 ? pages : [{ id: 'all-0', label: 'All', items: stageItems }];
      }

      // Speaker-led Paged Mode: active speaker / share stays solo on Active Speaker page, Gallery grid on next page
      const focalItem =
        stageItems.find((item) => item.kind === 'stage_card') ||
        stageItems.find((item) => item.kind === 'track' && item.trackRef.source === Track.Source.ScreenShare) ||
        (activeSpeakerIdentity
          ? stageItems.find(
              (item) =>
                item.kind === 'track' &&
                item.trackRef.participant.identity === activeSpeakerIdentity &&
                item.trackRef.source !== Track.Source.ScreenShare
            ) ||
            stageItems.find(
              (item) => item.kind === 'track' && item.trackRef.participant.identity === activeSpeakerIdentity
            )
          : undefined) ||
        stageItems.find((item) => item.kind === 'track' && !item.trackRef.participant.isLocal) ||
        stageItems[0];

      if (focalItem) {
        const otherItems = stageItems.filter((item) => item.key !== focalItem.key);
        const pages: {
          id: string;
          label: string;
          isPinnedPage?: boolean;
          isSpeakerFocusPage?: boolean;
          isOthersScrollPage?: boolean;
          items: StageTileItem[];
        }[] = [
          {
            id: 'speaker-focus',
            label: 'Speaker',
            isPinnedPage: true,
            isSpeakerFocusPage: true,
            items: [focalItem],
          },
        ];
        if (otherItems.length > 0) {
          if (isMobile || otherItems.length <= pagedLimit) {
            pages.push({
              id: 'others-all',
              label: 'Others',
              isOthersScrollPage: true,
              items: otherItems,
            });
          } else {
            const totalOtherPages = Math.ceil(otherItems.length / pagedLimit);
            for (let i = 0; i < otherItems.length; i += pagedLimit) {
              const pageNum = Math.floor(i / pagedLimit) + 1;
              pages.push({
                id: `others-${i}`,
                label: totalOtherPages > 1 ? `Others ${pageNum}` : 'Others',
                items: otherItems.slice(i, i + pagedLimit),
              });
            }
          }
        }
        return pages;
      }
    }

    if (computedLayout === 'tiled' && stageItems.length > gridLimit) {
      if (isMobile) {
        return [{ id: 'grid-scroll', label: 'Grid', isOthersScrollPage: true, items: stageItems }];
      }
      const pages: {
        id: string;
        label: string;
        isPinnedPage?: boolean;
        isSpeakerFocusPage?: boolean;
        isOthersScrollPage?: boolean;
        items: StageTileItem[];
      }[] = [];
      for (let i = 0; i < stageItems.length; i += gridLimit) {
        const pageNum = Math.floor(i / gridLimit) + 1;
        pages.push({
          id: `grid-${i}`,
          label: `Page ${pageNum}`,
          items: stageItems.slice(i, i + gridLimit),
        });
      }
      return pages;
    }

    return [
      {
        id: 'single',
        label: 'Speaker',
        isSpeakerFocusPage: stageItems.length === 1,
        isOthersScrollPage: isPortraitMobile && stageItems.length > 1,
        items: stageItems,
      },
    ];
  }, [stageItems, computedLayout, hasAnyPinned, isMobile, isPortraitMobile, isStageItemPinned, spotlightIdentity, activeSpeakerIdentity]);

  const safeActivePageIdx = Math.min(stagePageIndex, Math.max(0, stagePages.length - 1));

  const scrollToStagePage = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      const clamped = Math.max(0, Math.min(index, Math.max(0, stagePages.length - 1)));
      setStagePageIndex(clamped);
      const el = stageCarouselRef.current;
      if (el && el.clientWidth > 0) {
        el.scrollTo({ left: clamped * el.clientWidth, behavior });
      }
    },
    [stagePages.length]
  );

  // Snap back to Active Speaker / Pinned page whenever someone new is pinned
  const prevPinnedTriggerSigRef = useRef('');
  useEffect(() => {
    const sig = `${spotlightIdentity || ''}|${pinnedForAllKeys.join(',')}|${Array.from(pinnedIdentities).join(',')}`;
    const prevSig = prevPinnedTriggerSigRef.current;
    prevPinnedTriggerSigRef.current = sig;
    if (sig !== prevSig && hasAnyPinned) {
      setLayoutMode((prev) => (prev === 'tiled' ? 'auto' : prev));
      setStagePageIndex(0);
      requestAnimationFrame(() => {
        const el = stageCarouselRef.current;
        if (el && el.clientWidth > 0) {
          el.scrollTo({ left: 0, behavior: 'smooth' });
        }
      });
    }
  }, [spotlightIdentity, pinnedForAllKeys, pinnedIdentities, hasAnyPinned]);

  // Clamp active stage page if participants leave or page count shrinks
  useEffect(() => {
    if (stagePageIndex >= stagePages.length && stagePages.length > 0) {
      const nextIdx = Math.max(0, stagePages.length - 1);
      setStagePageIndex(nextIdx);
      const el = stageCarouselRef.current;
      if (el && el.clientWidth > 0) {
        el.scrollTo({ left: nextIdx * el.clientWidth, behavior: 'auto' });
      }
    }
  }, [stagePageIndex, stagePages.length]);

  // IMO View Spotlight Logic: preserve an active spotlight until cleared or participant leaves
  useEffect(() => {
    if (computedLayout !== 'imo') return;
    const currentStillExists = spotlightIdentity
      ? stageItems.some(
          (item) =>
            item.key === spotlightIdentity ||
            (item.kind === 'track' && item.trackRef.participant.identity === spotlightIdentity)
        )
      : false;
    if (currentStillExists) return;

    const speakingParticipants = processedTracks.filter(t => t.participant.isSpeaking && t.source !== Track.Source.ScreenShare);
    const candidateTrack = speakingParticipants[0] || processedTracks[0];
    const candidate = candidateTrack ? getTrackKey(candidateTrack) : stageItems[0]?.key || null;
    if (candidate) {
      setSpotlightIdentity(candidate);
      lastSpotlightChangeRef.current = Date.now();
    }
  }, [processedTracks, stageItems, computedLayout, spotlightIdentity, getTrackKey]);

  // Active speaker tracking with a deliberate hold interval + sustained-speech confirmation
  const pendingSpeakerTimeoutRef = useRef<any>(null);
  useEffect(() => {
    const SPEAKER_SWITCH_COOLDOWN_MS = 4800;
    const SUSTAINED_SPEECH_MS = 900;

    if (processedTracks.length === 0) return;

    const currentSpeakerExists = activeSpeakerIdentity
      ? processedTracks.some((t) => t.participant.identity === activeSpeakerIdentity)
      : false;

    if (!activeSpeakerIdentity || !currentSpeakerExists) {
      const initial =
        processedTracks.find((t) => !t.participant.isLocal && t.participant.isSpeaking && t.source !== Track.Source.ScreenShare) ||
        processedTracks.find((t) => !t.participant.isLocal && t.source !== Track.Source.ScreenShare) ||
        processedTracks.find((t) => t.source !== Track.Source.ScreenShare) ||
        processedTracks[0];
      if (initial) {
        setActiveSpeakerIdentity(initial.participant.identity);
        lastSpeakerChangeRef.current = Date.now();
      }
      return;
    }

    if (computedLayout === 'tiled' && !isMobile) return;

    const currentSpeakerStillSpeaking = processedTracks.some(
      (t) => t.participant.identity === activeSpeakerIdentity && t.participant.isSpeaking
    );
    if (currentSpeakerStillSpeaking) {
      if (pendingSpeakerTimeoutRef.current) {
        clearTimeout(pendingSpeakerTimeoutRef.current);
        pendingSpeakerTimeoutRef.current = null;
      }
      return;
    }

    const speakingTrack =
      processedTracks.find((t) => t.participant.isSpeaking && !t.participant.isLocal) ||
      processedTracks.find((t) => t.participant.isSpeaking);
    if (!speakingTrack) {
      if (pendingSpeakerTimeoutRef.current) {
        clearTimeout(pendingSpeakerTimeoutRef.current);
        pendingSpeakerTimeoutRef.current = null;
      }
      return;
    }

    const candidateId = speakingTrack.participant.identity;
    if (candidateId === activeSpeakerIdentity) return;

    const now = Date.now();
    if (now - lastSpeakerChangeRef.current < SPEAKER_SWITCH_COOLDOWN_MS) return;

    if (pendingSpeakerTimeoutRef.current) clearTimeout(pendingSpeakerTimeoutRef.current);
    pendingSpeakerTimeoutRef.current = setTimeout(() => {
      if (Date.now() - lastSpeakerChangeRef.current >= SPEAKER_SWITCH_COOLDOWN_MS) {
        setActiveSpeakerIdentity(candidateId);
        lastSpeakerChangeRef.current = Date.now();
      }
      pendingSpeakerTimeoutRef.current = null;
    }, SUSTAINED_SPEECH_MS);

    return () => {
      if (pendingSpeakerTimeoutRef.current) {
        clearTimeout(pendingSpeakerTimeoutRef.current);
        pendingSpeakerTimeoutRef.current = null;
      }
    };
  }, [processedTracks, activeSpeakerIdentity, computedLayout, isMobile]);

  // Reset workspace maximized mode when switching tabs
  useEffect(() => {
    if (activeTab !== 'whiteboard') {
      setIsWorkspaceMaximized(false);
    }
  }, [activeTab]);

  const activeSpeakerTrack = useMemo(() => {
    if (!activeSpeakerIdentity) return processedTracks[0] || null;
    return processedTracks.find(t => t.participant.identity === activeSpeakerIdentity && t.source !== Track.Source.ScreenShare)
      || processedTracks.find(t => t.participant.identity === activeSpeakerIdentity)
      || processedTracks[0] || null;
  }, [processedTracks, activeSpeakerIdentity]);

  const isSidebarOpenOnDesktop = !isMobile && !isMobileLandscape && !!activeTab && activeTab !== 'settings' && !isWorkspaceMaximized;
  const sidebarWidthStyle = isSidebarOpenOnDesktop
    ? activeTab === 'whiteboard'
      ? '56vw'
      : activeTab === 'stage'
        ? '480px'
        : '380px'
    : '0px';

  const sidebarStageFocusItem = useMemo(() => {
    if (sidebarStagePinnedIdentity) {
      const found = visibleStageItems.find(
        (item) => item.key === sidebarStagePinnedIdentity || (item.kind === 'track' && item.trackRef.participant.identity === sidebarStagePinnedIdentity)
      );
      if (found) return found;
    }
    if (spotlightIdentity) {
      const spotted = visibleStageItems.find(
        (item) => item.key === spotlightIdentity || (item.kind === 'track' && item.trackRef.participant.identity === spotlightIdentity)
      );
      if (spotted) return spotted;
    }
    if (pinnedForAllKeys.length > 0) {
      const pinnedAll = visibleStageItems.find((item) =>
        isKeyPinnedForAll(item.key, item.kind === 'track' ? item.trackRef.participant.identity : undefined)
      );
      if (pinnedAll) return pinnedAll;
    }
    if (pinnedIdentities.size > 0) {
      const pinnedLocal = visibleStageItems.find(
        (item) => pinnedIdentities.has(item.key) || (item.kind === 'track' && isTrackPinned(item.trackRef))
      );
      if (pinnedLocal) return pinnedLocal;
    }
    const stageCard = visibleStageItems.find((item) => item.kind === 'stage_card');
    if (stageCard) return stageCard;
    const screenItem = visibleStageItems.find((item) => item.kind === 'track' && item.trackRef.source === Track.Source.ScreenShare);
    if (screenItem) return screenItem;
    if (activeSpeakerIdentity) {
      const found = visibleStageItems.find((item) => item.kind === 'track' && item.trackRef.participant.identity === activeSpeakerIdentity);
      if (found) return found;
    }
    return visibleStageItems[0] || null;
  }, [visibleStageItems, sidebarStagePinnedIdentity, spotlightIdentity, pinnedForAllKeys, pinnedIdentities, isKeyPinnedForAll, isTrackPinned, activeSpeakerIdentity]);

  const focusItem = useMemo(() => {
    if (computedLayout === 'imo') {
      return stageItems.find((item) => item.key === spotlightIdentity || (item.kind === 'track' && item.trackRef.participant.identity === spotlightIdentity))
        || stageItems.find((item) => isKeyPinnedForAll(item.key, item.kind === 'track' ? item.trackRef.participant.identity : undefined))
        || stageItems.find((item) => item.kind === 'stage_card')
        || stageItems.find((item) => item.kind === 'track' && item.trackRef.source === Track.Source.ScreenShare)
        || stageItems[0];
    }
    if (spotlightIdentity) {
      const spotted = stageItems.find((item) => item.key === spotlightIdentity || (item.kind === 'track' && item.trackRef.participant.identity === spotlightIdentity));
      if (spotted) return spotted;
    }
    if (pinnedIdentities.size > 0) {
      const localPinned = stageItems.find((item) => pinnedIdentities.has(item.key) || (item.kind === 'track' && pinnedIdentities.has(item.trackRef.participant.identity)));
      if (localPinned) return localPinned;
    }
    if (pinnedForAllKeys.length > 0) {
      const hostPinned = stageItems.find((item) =>
        isKeyPinnedForAll(item.key, item.kind === 'track' ? item.trackRef.participant.identity : undefined)
      );
      if (hostPinned) return hostPinned;
    }
    const stageCard = stageItems.find((item) => item.kind === 'stage_card');
    if (stageCard) return stageCard;
    const screenItem = stageItems.find((item) => item.kind === 'track' && item.trackRef.source === Track.Source.ScreenShare);
    if (screenItem) return screenItem;
    if (activeSpeakerIdentity) {
      return stageItems.find((item) => item.kind === 'track' && item.trackRef.participant.identity === activeSpeakerIdentity) || stageItems[0];
    }
    return stageItems[0];
  }, [stageItems, pinnedIdentities, pinnedForAllKeys, isKeyPinnedForAll, computedLayout, spotlightIdentity, activeSpeakerIdentity]);

  const togglePin = (trackKey: string) => {
    const rawIdentity = trackKey.includes('::') ? trackKey.split('::')[0] : trackKey;
    const wasPinned = pinnedIdentities.has(trackKey) || pinnedIdentities.has(rawIdentity);
    setPinnedIdentities((prev) => {
      const next = new Set(prev);
      if (next.has(trackKey) || next.has(rawIdentity)) {
        next.delete(trackKey);
        next.delete(rawIdentity);
      } else if (next.size < 6) {
        next.add(trackKey);
      }
      return next;
    });
    if (!wasPinned) {
      if (layoutMode === 'tiled') setLayoutMode('auto');
      setStagePageIndex(0);
      requestAnimationFrame(() => {
        const el = stageCarouselRef.current;
        if (el && el.clientWidth > 0) {
          el.scrollTo({ left: 0, behavior: 'smooth' });
        }
      });
    }
  };

  const togglePinForEveryone = async (trackKey: string, participantIdentity?: string, label?: string) => {
    if (!hasAdminAuthority || !room) return;
    const base = participantIdentity?.split('#')[0];
    const currentlyPinned = isKeyPinnedForAll(trackKey, participantIdentity);
    const nextKeys = currentlyPinned
      ? pinnedForAllKeys.filter((k) => {
          if (k === trackKey || k === participantIdentity) return false;
          if (base && k.split('::')[0].split('#')[0] === base && (!trackKey.includes('::') || k === trackKey)) return false;
          return true;
        })
      : Array.from(new Set([...pinnedForAllKeys, trackKey])).slice(0, 6);

    setPinnedForAllKeys(nextKeys);
    if (!currentlyPinned) {
      setSpotlightIdentity(null);
      if (layoutMode === 'tiled') setLayoutMode('auto');
      setStagePageIndex(0);
      requestAnimationFrame(() => {
        const el = stageCarouselRef.current;
        if (el && el.clientWidth > 0) {
          el.scrollTo({ left: 0, behavior: 'smooth' });
        }
      });
    }
    const resolvedLabel = label || (participantIdentity ? getDisplayName(participantIdentity) : 'Tile');

    try {
      await setDoc(doc(db, 'rooms', room), { pinnedForAll: nextKeys }, { merge: true });
    } catch (err) {
      console.warn('Could not persist pinnedForAll:', err);
    }

    safeSendData(
      sendHostControl,
      {
        action: 'pin-for-all-sync',
        pinnedForAll: nextKeys,
        pinned: !currentlyPinned,
        label: resolvedLabel,
      },
      true
    );

    setToastMessage(
      !currentlyPinned ? `${resolvedLabel} pinned for everyone` : `${resolvedLabel} unpinned for everyone`
    );
    setTimeout(() => setToastMessage(null), 2600);
  };

  const handleSpotlightItem = (itemKey: string, participantIdentity?: string) => {
    const isCurrentlySpotlighted =
      spotlightIdentity === itemKey ||
      (participantIdentity && spotlightIdentity === participantIdentity);

    if (isCurrentlySpotlighted && (computedLayout === 'paged' || computedLayout === 'imo' || layoutMode === 'imo')) {
      setSpotlightIdentity(null);
      setLayoutMode('auto');
      return;
    }

    lastSpotlightChangeRef.current = Date.now();
    setSpotlightIdentity(itemKey);
    if (isSidebarOpenOnDesktop) {
      setSidebarStagePinnedIdentity(itemKey);
    } else {
      setLayoutMode('paged');
      setStagePageIndex(0);
      requestAnimationFrame(() => {
        const el = stageCarouselRef.current;
        if (el && el.clientWidth > 0) {
          el.scrollTo({ left: 0, behavior: 'smooth' });
        }
      });
    }
  };

  const openParticipantPortfolio = useCallback((participant: Participant, fromTab?: string | null) => {
    if (!participant) return;
    let meta: any = {};
    try {
      meta = JSON.parse(participant.metadata || '{}');
    } catch {}
    const pBase = participant.identity.split('#')[0];
    const pIsHost =
      meta.isHost === true ||
      (participant.isLocal ? isHost : !!roomHostIdentity && (participant.identity === roomHostIdentity || pBase === roomHostIdentity.split('#')[0]));
    const pIsCoHost = !pIsHost && (participant.isLocal ? isCoHost : coHosts.includes(participant.identity) || coHosts.includes(pBase));
    const avatarUrl = getHighResAvatarUrl(participant.isLocal && user?.photoURL ? user.photoURL : meta.avatar || '');
    const resolvedUid = meta.uid || (participant.isLocal ? user?.uid : undefined);

    setSelectedPortfolioTarget({
      identity: participant.identity,
      uid: resolvedUid,
      displayName: getDisplayName(participant.identity),
      avatarUrl,
      isLocal: participant.isLocal,
      isHostRole: pIsHost,
      isCoHostRole: pIsCoHost,
    });
    navigateSidebar('portfolio', fromTab ?? null);
  }, [isHost, isCoHost, roomHostIdentity, coHosts, user?.photoURL, user?.uid, getDisplayName, navigateSidebar]);

  const stopScreenShare = useCallback(async () => {
    try {
      await localParticipant.setScreenShareEnabled(false);
    } catch {}
    for (const pub of Array.from(localParticipant.trackPublications.values())) {
      if (pub.source === Track.Source.ScreenShare || pub.source === Track.Source.ScreenShareAudio) {
        try {
          if (pub.track) {
            await localParticipant.unpublishTrack(pub.track, true);
            pub.track.stop();
          }
        } catch {}
      }
    }
    setIsScreenSharing(false);
    appendActivityLog('You stopped sharing screen');
    setToastMessage("Stopped screen sharing");
    setTimeout(() => setToastMessage(null), 2000);
  }, [appendActivityLog, localParticipant]);

  const startScreenShare = useCallback(async (preferredSurface?: 'monitor' | 'window' | 'browser') => {
    if (!allowScreenShare && !hasAdminAuthority) {
      setToastMessage("Screen sharing is disabled by the host");
      setTimeout(() => setToastMessage(null), 3000);
      return;
    }

    const isMobileDevice = isMobile || isMobileBrowser();
    const hasGetDisplayMedia =
      typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

    if (!hasGetDisplayMedia) {
      if (isMobileDevice) {
        setToastMessage("This mobile browser doesn’t support screen capture. Use Chrome on Android or open Stage Slides to share files.");
      } else {
        setToastMessage("Screen sharing is not supported in this browser");
      }
      setTimeout(() => setToastMessage(null), 4500);
      return;
    }

    try {
      // Stop any active share before switching to a new monitor / app window / tab
      if (localParticipant.isScreenShareEnabled) {
        try {
          await localParticipant.setScreenShareEnabled(false);
        } catch {}
        for (const pub of Array.from(localParticipant.trackPublications.values())) {
          if (pub.source === Track.Source.ScreenShare || pub.source === Track.Source.ScreenShareAudio) {
            try {
              if (pub.track) {
                await localParticipant.unpublishTrack(pub.track, true);
                pub.track.stop();
              }
            } catch {}
          }
        }
      }

      const videoConstraint: any = preferredSurface && !isMobileDevice
        ? {
            displaySurface: preferredSurface,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          }
        : isMobileDevice
          ? {
              frameRate: { ideal: 24, max: 30 },
            }
          : {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
            };

      let displayStream: MediaStream | null = null;
      const attempts: any[] = isMobileDevice
        ? [
            { video: videoConstraint, audio: true },
            { video: videoConstraint, audio: false },
            { video: true, audio: false },
          ]
        : [
            {
              video: videoConstraint,
              audio: true,
              monitorTypeSurfaces: 'include',
              surfaceSwitching: 'include',
              selfBrowserSurface: 'exclude',
              systemAudio: 'include',
              suppressLocalAudioPlayback: true,
              preferCurrentTab: false,
            },
            {
              video: videoConstraint,
              audio: false,
              monitorTypeSurfaces: 'include',
              surfaceSwitching: 'include',
              selfBrowserSurface: 'exclude',
              preferCurrentTab: false,
            },
            {
              video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
              audio: false,
            },
            {
              video: true,
              audio: false,
            },
          ];

      let lastErr: any = null;
      for (const opts of attempts) {
        try {
          displayStream = await navigator.mediaDevices.getDisplayMedia(opts);
          break;
        } catch (err: any) {
          lastErr = err;
          const name = err?.name || '';
          const msg = String(err?.message || '').toLowerCase();
          // Abort immediately if the user explicitly cancelled or browser blocked permissions policy
          if (
            name === 'NotAllowedError' ||
            name === 'AbortError' ||
            msg.includes('display-capture') ||
            msg.includes('permissions policy') ||
            msg.includes('permission denied by system')
          ) {
            throw err;
          }
        }
      }

      if (!displayStream) {
        throw lastErr || new Error('Could not capture screen');
      }

      const rawVideoTrack = displayStream.getVideoTracks()[0];
      if (!rawVideoTrack) {
        displayStream.getTracks().forEach((t) => t.stop());
        throw new Error('No screen video track was returned');
      }

      try {
        rawVideoTrack.contentHint = 'detail';
      } catch {}

      const localScreenVideo = new LocalVideoTrack(rawVideoTrack, undefined, false);
      localScreenVideo.source = Track.Source.ScreenShare;

      const rawAudioTrack = displayStream.getAudioTracks()[0];
      let localScreenAudio: LocalAudioTrack | null = null;
      if (rawAudioTrack) {
        localScreenAudio = new LocalAudioTrack(rawAudioTrack, undefined, false);
        localScreenAudio.source = Track.Source.ScreenShareAudio;
      }

      await localParticipant.publishTrack(localScreenVideo, {
        source: Track.Source.ScreenShare,
        simulcast: isMobileDevice ? false : true,
      });

      if (localScreenAudio) {
        try {
          await localParticipant.publishTrack(localScreenAudio, {
            source: Track.Source.ScreenShareAudio,
          });
        } catch {}
      }

      rawVideoTrack.addEventListener('ended', () => {
        void (async () => {
          try {
            await localParticipant.unpublishTrack(localScreenVideo, true);
            localScreenVideo.stop();
          } catch {}
          if (localScreenAudio) {
            try {
              await localParticipant.unpublishTrack(localScreenAudio, true);
              localScreenAudio.stop();
            } catch {}
          }
          setIsScreenSharing(false);
          appendActivityLog('You stopped sharing screen');
        })();
      });

      setIsScreenSharing(true);
      appendActivityLog('You started sharing screen');
      setToastMessage("Screen sharing started");
      setTimeout(() => setToastMessage(null), 2000);
    } catch (err: any) {
      const errName = err?.name || '';
      const errMsg = String(err?.message || err || '');
      if (errMsg.toLowerCase().includes('display-capture') || errMsg.toLowerCase().includes('permissions policy')) {
        setToastMessage("Screen share is blocked inside this preview frame — open the meeting in a standalone browser tab to share screens or apps.");
      } else if (errName === 'NotAllowedError' || errName === 'AbortError') {
        setToastMessage("Screen sharing was cancelled or permission was denied");
      } else {
        setToastMessage(errMsg || "Could not start screen sharing");
      }
      setTimeout(() => setToastMessage(null), 4500);
    }
  }, [allowScreenShare, appendActivityLog, hasAdminAuthority, isMobile, localParticipant]);

  const toggleScreenShare = async () => {
    if (localParticipant.isScreenShareEnabled) {
      await stopScreenShare();
    } else {
      await startScreenShare();
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setToastMessage("Meeting link copied");
    setTimeout(() => setToastMessage(null), 2200);
    setTimeout(() => setCopied(false), 2000);
  };

  if (isRoomLockedBlocked && !hasAdminAuthority) {
    return (
      <div className={cn("flex-1 flex flex-col items-center justify-center p-6", isBright ? "bg-[#FAF8FD]" : "bg-[#13111C]")}>
        <div className={cn(
          "max-w-md w-full p-8 sm:p-10 rounded-3xl shadow-xl text-center space-y-5 border",
          isBright ? "bg-white border-[#EAE5F3]" : "bg-[#1C1B24] border-white/10"
        )}>
          <div className={cn(
            "w-14 h-14 rounded-full flex items-center justify-center mx-auto",
            isBright ? "bg-rose-500/10 text-rose-600" : "bg-rose-400/15 text-rose-400"
          )}>
            <Lock size={24} />
          </div>
          <div className="space-y-1.5">
            <h2 className={cn("text-xl font-medium tracking-tight", isBright ? "text-slate-900" : "text-white")}>Meeting is Locked</h2>
            <p className={cn("text-sm leading-relaxed", isBright ? "text-slate-600" : "text-slate-400")}>
              The host has locked this room to new participants.
            </p>
          </div>
          <div className="pt-2 flex flex-col gap-2.5">
            {!isHost && (
              <button
                type="button"
                onClick={() => setIsHostKeyModalOpen(true)}
                className={cn(
                  "w-full py-3 px-4 rounded-full text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer border",
                  isBright ? "bg-[#F5F1FC] hover:bg-[#EAE5F3] text-slate-800 border-[#EAE5F3]" : "bg-[#25242E] hover:bg-[#2E2D38] text-slate-200 border-white/10"
                )}
              >
                Claim Host with Host Key
              </button>
            )}
            <button 
              type="button"
              onClick={() => void requestExitWithRecordingGuard(user ? '/dashboard' : '/')}
              className="w-full py-3 px-4 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer shadow-xs"
            >
              Leave Meeting
            </button>
          </div>
        </div>
        <HostKeyModal
          isOpen={isHostKeyModalOpen}
          onClose={() => setIsHostKeyModalOpen(false)}
          currentHostName={roomHostName || meetingDetails?.hostName}
          canReclaimHost={canReclaimHost}
          onReclaimHost={handleReclaimHost}
          onClaimHost={async (enteredKey: string) => {
            const roomSnap = await getDoc(doc(db, 'rooms', room));
            const snapData = roomSnap.data() || {};
            const validKey = snapData?.hostKey || hostKey;
            if (enteredKey.trim() === String(validKey).trim()) {
              await setDoc(doc(db, 'rooms', room), {
                hostId: user?.uid || localParticipant.identity,
                hostIdentity: localParticipant.identity,
                hostEmail: user?.email || '',
                hostName: getDisplayName(localParticipant.identity),
                hostTransferredAt: Date.now(),
                ...(snapData?.originalHostId ? {} : { originalHostId: pmiOwnerUid || meetingDetails?.hostId || '' }),
              }, { merge: true });
              setIsHost(true);
              setIsAdmitted(true);
              setIsRoomLockedBlocked(false);
              return true;
            }
            return false;
          }}
        />
      </div>
    );
  }

  if (!isAdmitted && !hasAdminAuthority) {
    return (
      <div className={cn("flex-1 flex flex-col items-center justify-center p-6", isBright ? "bg-[#FAF8FD]" : "bg-[#13111C]")}>
        <div className={cn(
          "max-w-md w-full p-8 sm:p-10 rounded-3xl shadow-xl text-center space-y-5 border",
          isBright ? "bg-white border-[#EAE5F3]" : "bg-[#1C1B24] border-white/10"
        )}>
          <div className={cn(
            "w-14 h-14 rounded-full flex items-center justify-center mx-auto",
            isBright ? "bg-[#F5F1FC] text-[#5B2E91]" : "bg-[#5B2E91]/25 text-[#B59CF7]"
          )}>
            <Clock size={24} />
          </div>
          <div className="space-y-1.5">
            <h2 className={cn("text-xl font-medium tracking-tight", isBright ? "text-slate-900" : "text-white")}>Waiting to be admitted</h2>
            <p className={cn("text-sm leading-relaxed", isBright ? "text-slate-600" : "text-slate-400")}>
              The meeting host will let you in soon. Please stay on this screen.
            </p>
          </div>
          <div className="pt-2 flex flex-col gap-2.5">
            <button 
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-3 px-4 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer shadow-xs"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => setIsHostKeyModalOpen(true)}
              className={cn(
                "w-full py-2.5 px-4 rounded-full text-xs font-medium transition-colors whitespace-nowrap truncate cursor-pointer border",
                isBright ? "bg-[#F5F1FC] hover:bg-[#EAE5F3] text-slate-700 border-[#EAE5F3]" : "bg-[#25242E] hover:bg-[#2E2D38] text-slate-200 border-white/10"
              )}
            >
              Claim Host Role
            </button>
            <button 
              type="button"
              onClick={() => void requestExitWithRecordingGuard(user ? '/dashboard' : '/')}
              className={cn(
                "py-2 text-xs font-medium whitespace-nowrap truncate cursor-pointer",
                isBright ? "text-rose-600 hover:text-rose-700" : "text-rose-400 hover:text-rose-300"
              )}
            >
              Leave meeting
            </button>
          </div>
        </div>
        <HostKeyModal
          isOpen={isHostKeyModalOpen}
          onClose={() => setIsHostKeyModalOpen(false)}
          currentHostName={roomHostName || meetingDetails?.hostName}
          canReclaimHost={canReclaimHost}
          onReclaimHost={handleReclaimHost}
          onClaimHost={async (enteredKey: string) => {
            const roomSnap = await getDoc(doc(db, 'rooms', room));
            const snapData = roomSnap.data() || {};
            const validKey = snapData?.hostKey || hostKey;
            if (enteredKey.trim() === String(validKey).trim()) {
              await setDoc(doc(db, 'rooms', room), {
                hostId: user?.uid || localParticipant.identity,
                hostIdentity: localParticipant.identity,
                hostEmail: user?.email || '',
                hostName: getDisplayName(localParticipant.identity),
                hostTransferredAt: Date.now(),
                ...(snapData?.originalHostId ? {} : { originalHostId: pmiOwnerUid || meetingDetails?.hostId || '' }),
              }, { merge: true });
              setIsHost(true);
              setIsAdmitted(true);
              return true;
            }
            return false;
          }}
        />
      </div>
    );
  }

  uiBackCloseRef.current = () => {
    if (isThemeTipOpen) {
      dismissThemeTip();
      return true;
    }
    if (leaveConfirmModalOpen) {
      setLeaveConfirmModalOpen(false);
      return true;
    }
    if (isMoreMenuOpen) {
      setIsMoreMenuOpen(false);
      return true;
    }
    if (isMicMenuOpen) {
      setIsMicMenuOpen(false);
      return true;
    }
    if (isCamMenuOpen) {
      setIsCamMenuOpen(false);
      return true;
    }
    if (isScreenMenuOpen) {
      setIsScreenMenuOpen(false);
      return true;
    }
    if (isReactionsMenuOpen) {
      setIsReactionsMenuOpen(false);
      return true;
    }
    if (activeTab) {
      setActiveTab(null);
      return true;
    }
    return false;
  };

  return (
    <div className="flex-1 flex flex-col relative overflow-hidden h-full">
      {/* Host Unmute Request Fallback Bar (short auto-dismissing bottom slide-up) */}
      <AnimatePresence>
        {hostUnmutePrompt && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className="fixed bottom-[84px] sm:bottom-[94px] left-1/2 -translate-x-1/2 z-[150] px-3 max-w-[calc(100vw-1.5rem)] pointer-events-auto"
          >
            <div className={cn(
              "flex items-center gap-2.5 px-3.5 py-2 rounded-2xl shadow-xl text-xs",
              isBright ? "bg-white/95 text-slate-900" : "bg-[#1C1D22] text-white"
            )}>
              <Mic size={14} className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/80")} />
              <span className="font-medium truncate">
                {hostUnmutePrompt.fromName || 'Host'} asked to unmute
              </span>
              <button
                type="button"
                onClick={() => {
                  void toggleMicrophone(true, { bypassSelfUnmuteLock: true });
                }}
                className={cn(
                  "px-3 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0",
                  isBright ? "bg-slate-900 hover:bg-slate-800 text-white" : "bg-white text-slate-900 hover:bg-white/90"
                )}
              >
                Unmute
              </button>
              <button
                type="button"
                onClick={() => {
                  hostUnmuteBypassRef.current = false;
                  setHostUnmutePrompt(null);
                }}
                className={cn(
                  "px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0",
                  isBright ? "bg-slate-100 hover:bg-slate-200 text-slate-700" : "bg-white/10 hover:bg-white/20 text-slate-200"
                )}
              >
                Mute
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Breakout Room Indicator (top chip) */}
      <AnimatePresence>
        {currentBreakoutRoomId && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="absolute top-14 sm:top-3 left-1/2 -translate-x-1/2 z-[95] px-4 pointer-events-auto"
          >
            <div className={cn(
              "flex items-center gap-2.5 px-3.5 py-2 rounded-full shadow-md text-xs",
              isBright ? "bg-white/95 text-slate-900" : "bg-[#1C1D22] text-white"
            )}>
              <span className="font-medium whitespace-nowrap truncate">
                {breakoutRooms.find(r => r.id === currentBreakoutRoomId)?.name || 'Breakout Room'}
              </span>
              <button
                type="button"
                onClick={() => setCurrentBreakoutRoomId(null)}
                className="px-3 py-1 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-[11px] font-medium whitespace-nowrap truncate transition-colors cursor-pointer"
              >
                Return to Main Room
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Host Broadcast Bar (short auto-dismissing bottom slide-up) */}
      <AnimatePresence>
        {broadcastBanner && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className="fixed bottom-[84px] sm:bottom-[94px] left-1/2 -translate-x-1/2 z-[148] px-3 max-w-[calc(100vw-1.5rem)] pointer-events-auto"
          >
            <div className={cn(
              "flex items-center gap-2.5 px-3.5 py-2 rounded-2xl shadow-xl text-xs max-w-md",
              isBright ? "bg-white/95 text-slate-900" : "bg-[#1C1D22] text-white"
            )}>
              <span className={cn("text-[10px] font-semibold uppercase tracking-wider shrink-0", isBright ? "text-slate-500" : "text-white/55")}>
                Broadcast
              </span>
              <span className={cn("truncate min-w-0", isBright ? "text-slate-800" : "text-white/95")}>{broadcastBanner}</span>
              <button
                type="button"
                onClick={() => setBroadcastBanner(null)}
                className={cn(
                  "p-1 rounded-lg transition-colors cursor-pointer shrink-0",
                  isBright ? "text-slate-400 hover:text-slate-700" : "text-white/50 hover:text-white"
                )}
                title="Dismiss"
              >
                <X size={13} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Host & Co-Host Admit Notification — shows all pending participants + quick disable toggle */}
      <AnimatePresence>
        {hasAdminAuthority && lobbyEnabled && pendingParticipants.length > 0 && (
          <motion.div 
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className="absolute top-3 sm:top-16 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-1.5rem)] max-w-md pointer-events-auto"
          >
            <div className="bg-white/95 backdrop-blur-xl rounded-2xl shadow-xl overflow-hidden">
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                    Waiting to join ({pendingParticipants.length})
                  </p>
                  <p className="text-[11px] text-slate-500">Approval is currently required</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {pendingParticipants.length > 1 && (
                    <button 
                      type="button"
                      onClick={admitAllUsers}
                      className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                    >
                      Admit All
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      setLobbyEnabled(false);
                      try {
                        await setDoc(doc(db, 'rooms', room), { lobby: false }, { merge: true });
                      } catch {}
                      await admitAllUsers();
                      setToastMessage("Waiting room turned off — everyone can join freely");
                      setTimeout(() => setToastMessage(null), 3000);
                    }}
                    className="px-2.5 py-1.5 bg-stone-100 hover:bg-stone-200 text-slate-700 text-[11px] font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                    title="Turn off waiting room and let everyone join freely"
                  >
                    Turn off approval
                  </button>
                </div>
              </div>

              <div className="max-h-[210px] overflow-y-auto custom-scroll space-y-0.5 pb-1">
                {pendingParticipants.map((p) => {
                  let pAvatar = "";
                  try {
                    pAvatar = getHighResAvatarUrl(JSON.parse(p.metadata || "{}").avatar);
                  } catch {}
                  const displayName = p.identity.split('#')[0];
                  return (
                    <div key={p.sid} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {pAvatar ? (
                          <img src={pAvatar} alt={displayName} className="w-8 h-8 rounded-xl object-cover shrink-0" referrerPolicy="no-referrer" />
                        ) : (
                          <div className="w-8 h-8 bg-stone-100 rounded-xl flex items-center justify-center text-slate-700 font-medium text-xs shrink-0">
                            {displayName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <span className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                          {displayName}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button 
                          type="button"
                          onClick={() => declineUser({ sid: p.sid, identity: p.identity })}
                          className="px-2.5 py-1.5 bg-stone-100 hover:bg-stone-200/70 text-slate-600 text-xs font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Decline
                        </button>
                        <button 
                          type="button"
                          onClick={() => admitUser(p)}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Admit
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bright Theme Neural Expressive Bottom Ambient Wave (1/4 Screen, Voice-Reactive) */}
      <NeuralExpressiveWave isBright={isBright} colorId={meetingWaveColor} />

      {/* Main Grid Area */}
      <div className={cn(
        "flex-1 relative flex flex-col items-center justify-center p-2 sm:p-3 overflow-hidden min-h-0 transition-[padding,background-color] duration-200",
        isBright ? "bg-transparent" : "bg-[#13111C]",
        isMobileLandscape 
          ? (isToolbarCollapsed ? "pr-2 sm:pr-3 pb-2 sm:pb-3 pt-2" : "pr-[78px] sm:pr-[90px] pb-2 sm:pb-3 pt-2") 
          : isPortraitMobile
            ? (isToolbarCollapsed ? "pt-[calc(58px+env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] px-1.5" : "pt-[calc(58px+env(safe-area-inset-top))] pb-[calc(76px+env(safe-area-inset-bottom))] px-1.5")
            : cn(
                "pt-1.5 sm:pt-2",
                isToolbarCollapsed ? "pb-1.5 sm:pb-3" : "pb-[84px] sm:pb-[96px]",
                stageItems.length > 1
                  ? (hasAnyPinned ? "lg:pl-[140px] lg:pr-5" : "lg:pl-[116px] lg:pr-5")
                  : "lg:pl-[84px] lg:pr-5"
              )
      )}>
        {/* Floating Silence Alert: Isolated component so audio ticks never re-render the stage */}
        <UnmutedSilenceAlert
          localParticipant={localParticipant}
          isMicEnabled={isMicEnabled}
          isAppAudioSharing={isAppAudioSharing}
          isSidebarOpenOnDesktop={isSidebarOpenOnDesktop}
          sidebarWidthStyle={sidebarWidthStyle}
          onOpenMicTest={handleOpenMicTestFromAlert}
          isBright={isBright}
        />

        {/* Click Outside Backdrop for Dropdowns */}
        {(isMicMenuOpen || isCamMenuOpen || isScreenMenuOpen || isReactionsMenuOpen || isMoreMenuOpen) && (
          <div 
            className="fixed inset-0 z-[65]" 
            onClick={() => {
              setIsMicMenuOpen(false);
              setIsCamMenuOpen(false);
              setIsScreenMenuOpen(false);
              setIsReactionsMenuOpen(false);
              setIsMoreMenuOpen(false);
            }} 
          />
        )}
        <div 
          style={isSidebarOpenOnDesktop ? { width: `calc(100% - ${sidebarWidthStyle})`, maxWidth: `calc(100% - ${sidebarWidthStyle})`, marginRight: sidebarWidthStyle } : { width: '100%' }}
          className={cn(
            "relative z-[10] h-full transition-all duration-300 min-h-0 flex flex-col justify-center items-center overflow-hidden",
            isWorkspaceMaximized ? "hidden" : ""
          )}
        >
          {activeStagePoll && (
            <LiveStagePollCard
              poll={activeStagePoll}
              userId={user?.uid || localParticipant.identity}
              canManage={hasAdminAuthority}
              isBright={isBright}
              isPortraitMobile={isPortraitMobile}
              onVote={handleStagePollVote}
              onEndPoll={handleStagePollEnd}
              onHideFromScreen={handleStagePollHide}
            />
          )}
          {(() => {
            const renderStageItemTile = (
              item: StageTileItem,
              opts?: { isFocal?: boolean; isCompact?: boolean; isMobilePortrait?: boolean; isSeamlessStage?: boolean; interactive?: boolean }
            ) => {
              const isFocal = opts?.isFocal ?? false;
              const isCompact = opts?.isCompact ?? false;
              const interactive = opts?.interactive ?? !isCompact;

              if (item.kind === 'stage_card') {
                return (
                  <StagePresentationCard
                    overlay={item.overlay}
                    roomId={room}
                    isCompact={isCompact}
                    isPinned={pinnedIdentities.has(item.key) || isKeyPinnedForAll(item.key)}
                    canControl={interactive}
                    showName={showParticipantNames}
                    meetingTheme={meetingTheme}
                    onTogglePin={interactive ? () => togglePin(item.key) : undefined}
                    onDismiss={
                      interactive
                        ? () => void updateStageOverlay({ ...item.overlay, active: false, updatedAt: Date.now() })
                        : undefined
                    }
                    onChangePage={
                      interactive
                        ? (nextPage) => {
                            if (!item.overlay.document) return;
                            void updateStageOverlay({
                              ...item.overlay,
                              document: {
                                ...item.overlay.document,
                                currentPage: nextPage,
                              },
                              updatedAt: Date.now(),
                            });
                          }
                        : undefined
                    }
                  />
                );
              }

              const t = item.trackRef;
              const isScreenTrack = t.source === Track.Source.ScreenShare;
              const tilePinnedForAll = isKeyPinnedForAll(item.key, t.participant.identity);
              const tileSpotlighted =
                (computedLayout === 'imo' || layoutMode === 'imo') &&
                (spotlightIdentity === item.key || spotlightIdentity === t.participant.identity);

              return (
                <CustomParticipantTile
                  trackRef={t}
                  raisedHands={raisedHands}
                  isBright={isBright}
                  onTogglePin={interactive ? () => togglePin(item.key) : undefined}
                  isPinned={isTrackPinned(t)}
                  isPinnedForAll={tilePinnedForAll}
                  canPinForAll={hasAdminAuthority}
                  onTogglePinForAll={
                    interactive && hasAdminAuthority
                      ? () => void togglePinForEveryone(item.key, t.participant.identity, getDisplayName(t.participant.identity))
                      : undefined
                  }
                  isSpotlighted={tileSpotlighted}
                  onSpotlight={interactive ? () => handleSpotlightItem(item.key, t.participant.identity) : undefined}
                  onOpenPortfolio={interactive ? () => openParticipantPortfolio(t.participant) : undefined}
                  mirror={!isScreenTrack && t.participant.isLocal && videoMirroring}
                  aiVideoFilter={!isScreenTrack && t.participant.isLocal ? localAIVideoFilter : undefined}
                  showName={isCompact ? true : showParticipantNames}
                  isFocal={isFocal}
                  isCompact={isCompact}
                  isMobilePortrait={opts?.isMobilePortrait}
                  isSeamlessStage={opts?.isSeamlessStage}
                  onContextMenu={interactive ? (e: any) => handleTileContextMenu(e, t) : undefined}
                  onCopyIsolatedFeed={interactive ? () => copyIsolatedFeedLink(t.participant) : undefined}
                  onSendFile={interactive ? (identity: string) => openSendFileFor(identity) : undefined}
                  targetKey={item.key}
                  localIdentity={localParticipant.identity}
                  localDisplayName={getDisplayName(localParticipant.identity)}
                  canClearAllAnnotations={Boolean(t.participant.isLocal || hasAdminAuthority)}
                  screenStrokes={isScreenTrack ? (screenAnnotations[item.key] || []) : undefined}
                  remoteLiveStrokes={isScreenTrack ? (remoteLiveScreenStrokes[item.key] || {}) : undefined}
                  screenLasers={isScreenTrack ? Object.values(remoteScreenLasers[item.key] || {}) : undefined}
                  onAddScreenStroke={isScreenTrack ? (stroke: ScreenAnnotationStroke) => handleAddScreenAnnotationStroke(item.key, stroke) : undefined}
                  onBroadcastLiveScreenStroke={isScreenTrack ? (stroke: ScreenAnnotationStroke) => handleBroadcastLiveScreenStroke(item.key, stroke) : undefined}
                  onBroadcastScreenLaser={isScreenTrack ? (laser: ScreenAnnotationLaser) => handleBroadcastScreenLaser(item.key, laser) : undefined}
                  onUndoMyScreenAnnotation={isScreenTrack ? () => handleUndoMyScreenAnnotation(item.key) : undefined}
                  onClearScreenAnnotations={isScreenTrack ? (scope: 'mine' | 'all') => handleClearScreenAnnotations(item.key, scope) : undefined}
                />
              );
            };

            const isFocalStageItem = (item?: StageTileItem | null) =>
              Boolean(
                item &&
                  (item.kind === 'stage_card' ||
                    (item.kind === 'track' && item.trackRef.source === Track.Source.ScreenShare))
              );

            const getItemDisplayLabel = (item: StageTileItem) => {
              if (item.kind === 'stage_card') {
                return item.overlay.document?.title || item.overlay.title || 'Stage Card';
              }
              const name = item.trackRef.participant.identity.split('#')[0];
              return item.trackRef.source === Track.Source.ScreenShare ? `${name} (Screen)` : name;
            };

            const tileSurfaceCls = isBright ? "bg-[#F4F2F8]" : "bg-[#1C1D22]";
            const shareSurfaceCls = isBright ? "bg-[#EEECF5]" : "bg-[#15161B]";
            const seamlessSurfaceCls = isBright ? "bg-transparent" : "bg-[#13111C]";

            if (isSidebarOpenOnDesktop) {
              const singleItem = visibleStageItems[0];
              const singleIsShare = isFocalStageItem(singleItem);
              const focusIsShare = isFocalStageItem(sidebarStageFocusItem);
              return (
                <div className="relative w-full h-full flex flex-col items-center justify-center p-2 sm:p-3 min-h-0 min-w-0">
                  {visibleStageItems.length <= 1 ? (
                    singleItem ? (
                      <div className="w-full h-full flex items-center justify-center p-1 sm:p-2 min-h-0 min-w-0">
                        <div className={cn(
                          "relative overflow-hidden rounded-2xl",
                          isBright ? "shadow-sm" : "shadow-2xl",
                          singleIsShare
                            ? cn("w-full h-full", shareSurfaceCls)
                            : cn("w-full max-w-[min(1080px,calc((100vh-132px)*16/9))] aspect-video", tileSurfaceCls)
                        )}>
                          <div className="absolute inset-0 w-full h-full">
                            {renderStageItemTile(singleItem, { isFocal: true })}
                          </div>
                        </div>
                      </div>
                    ) : null
                  ) : (
                    <div className="w-full h-full flex items-center justify-center gap-3 p-1 sm:p-2 min-h-0 min-w-0">
                      {sidebarStageFocusItem && (
                        <div className="flex-1 min-w-0 h-full flex items-center justify-center">
                          <div className={cn(
                            "relative overflow-hidden rounded-2xl",
                            isBright ? "shadow-sm" : "shadow-2xl",
                            focusIsShare
                              ? cn("w-full h-full", shareSurfaceCls)
                              : cn("w-full max-w-[min(1040px,calc((100vh-136px)*16/9))] aspect-video", tileSurfaceCls)
                          )}>
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(sidebarStageFocusItem, { isFocal: true })}
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="w-[136px] xl:w-[156px] h-full max-h-[calc(100vh-128px)] flex flex-col md:justify-center gap-2.5 overflow-y-auto no-scrollbar shrink-0 py-1">
                        {visibleStageItems
                          .filter((item) => item.key !== sidebarStageFocusItem?.key)
                          .map((item) => (
                            <div
                              key={item.key}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSidebarStagePinnedIdentity(item.key)}
                              onKeyDown={(e) => { if (e.key === 'Enter') setSidebarStagePinnedIdentity(item.key); }}
                              className={cn(
                                "relative w-full aspect-video rounded-xl overflow-hidden transition-all shrink-0 cursor-pointer select-none",
                                isBright ? "bg-[#F4F2F8] hover:brightness-95 shadow-xs" : "bg-[#1C1D22] hover:brightness-110 shadow-md"
                              )}
                              title={`Click to focus on ${getItemDisplayLabel(item)}`}
                            >
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(item, { isCompact: true, interactive: false })}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            }

            const renderPageTileGrid = (
              items: StageTileItem[],
              pageOpts?: { isPinnedPage?: boolean; isSpeakerFocusPage?: boolean; isOthersScrollPage?: boolean }
            ) => {
              const count = items.length;
              const isPinnedPage = Boolean(pageOpts?.isPinnedPage);
              const isSpeakerFocusPage = Boolean(pageOpts?.isSpeakerFocusPage);
              const isOthersScrollPage = Boolean(pageOpts?.isOthersScrollPage);

              if (count === 1) {
                if (isOthersScrollPage && isPortraitMobile) {
                  return (
                    <div className="w-full h-full flex items-center justify-center min-h-0 min-w-0 px-1">
                      <div className={cn("relative w-full max-w-[340px] aspect-[3/4] max-h-full rounded-2xl overflow-hidden", tileSurfaceCls)}>
                        <div className="absolute inset-0 w-full h-full">
                          {renderStageItemTile(items[0], {
                            isFocal: false,
                            isMobilePortrait: true,
                            isSeamlessStage: false,
                          })}
                        </div>
                      </div>
                    </div>
                  );
                }

                const useSeamlessMobileStage = isPortraitMobile && (isSpeakerFocusPage || stagePages.length === 1);
                const soloIsShare = isFocalStageItem(items[0]);
                return (
                  <div className="w-full h-full flex items-center justify-center min-h-0 min-w-0">
                    <div
                      className={cn(
                        "relative w-full",
                        useSeamlessMobileStage
                          ? cn("h-full overflow-hidden", seamlessSurfaceCls)
                          : isPortraitMobile
                            ? cn("h-full rounded-2xl overflow-hidden", tileSurfaceCls)
                            : soloIsShare
                              ? cn("h-full rounded-2xl overflow-hidden", shareSurfaceCls)
                              : cn("max-w-[min(1160px,calc((100vh-155px)*16/9))] aspect-video rounded-2xl overflow-hidden", tileSurfaceCls, isBright ? "shadow-sm" : "shadow-xl")
                      )}
                    >
                      <div className="absolute inset-0 w-full h-full">
                        {renderStageItemTile(items[0], {
                          isFocal: true,
                          isMobilePortrait: isPortraitMobile,
                          isSeamlessStage: useSeamlessMobileStage,
                        })}
                      </div>
                    </div>
                  </div>
                );
              }

              // If any multi-tile page contains a ScreenShare or StageCard, give it hero space instead of squeezing into equal grid boxes
              const pageShareItems = items.filter(isFocalStageItem);
              const pageCamItems = items.filter((item) => !isFocalStageItem(item));
              if (pageShareItems.length > 0 && !isOthersScrollPage) {
                if (pageCamItems.length === 0) {
                  return (
                    <div className={cn(
                      "w-full h-full grid gap-3 min-h-0 min-w-0",
                      isPortraitMobile ? "grid-cols-1 grid-rows-2" : "grid-cols-2 items-center"
                    )}>
                      {pageShareItems.map((item) => (
                        <div key={item.key} className={cn("relative w-full h-full rounded-2xl overflow-hidden min-w-0 min-h-0", shareSurfaceCls)}>
                          <div className="absolute inset-0 w-full h-full">
                            {renderStageItemTile(item, { isFocal: true, isMobilePortrait: isPortraitMobile })}
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                }
                return (
                  <div className="w-full h-full flex flex-col gap-2.5 min-h-0 min-w-0">
                    <div className={cn(
                      "flex-1 min-h-0 w-full grid gap-2.5",
                      pageShareItems.length > 1 && !isPortraitMobile ? "grid-cols-2" : "grid-cols-1"
                    )}>
                      {pageShareItems.map((item) => (
                        <div key={item.key} className={cn("relative w-full h-full rounded-2xl overflow-hidden min-w-0 min-h-0", shareSurfaceCls)}>
                          <div className="absolute inset-0 w-full h-full">
                            {renderStageItemTile(item, { isFocal: true, isMobilePortrait: isPortraitMobile })}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="shrink-0 w-full flex items-center justify-center gap-2.5 overflow-x-auto no-scrollbar py-0.5">
                      {pageCamItems.map((item) => (
                        <div
                          key={item.key}
                          className={cn(
                            "relative rounded-xl overflow-hidden shrink-0",
                            tileSurfaceCls,
                            isPortraitMobile ? "w-[132px] h-[96px]" : "w-[164px] aspect-video"
                          )}
                        >
                          <div className="absolute inset-0 w-full h-full">
                            {renderStageItemTile(item, { isCompact: true, isMobilePortrait: isPortraitMobile })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }

              if (isOthersScrollPage && isPortraitMobile) {
                return (
                  <div className="w-full h-full overflow-y-auto overflow-x-hidden no-scrollbar overscroll-y-contain px-0.5 min-h-0 min-w-0">
                    <div className="grid grid-cols-2 gap-2 auto-rows-[minmax(168px,calc((100dvh-235px)/3))] content-start w-full">
                      {items.map((item) => (
                        <div
                          key={item.key}
                          className={cn("relative w-full h-full overflow-hidden rounded-xl min-w-0 min-h-0", tileSurfaceCls)}
                        >
                          <div className="absolute inset-0 w-full h-full">
                            {renderStageItemTile(item, { isMobilePortrait: true })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }

              if (count === 2) {
                return (
                  <div className="w-full h-full flex items-center justify-center min-h-0 min-w-0">
                    <div
                      className={cn(
                        "w-full max-w-[1340px] items-center justify-items-center",
                        isPortraitMobile
                          ? "h-full grid grid-cols-1 grid-rows-2 gap-2.5"
                          : "grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5"
                      )}
                    >
                      {items.map((item) => (
                        <div
                          key={item.key}
                          className={cn(
                            "relative w-full overflow-hidden min-w-0 min-h-0",
                            tileSurfaceCls,
                            isPortraitMobile
                              ? "h-full rounded-2xl"
                              : cn("max-w-[calc((100vh-165px)*16/9)] aspect-video rounded-2xl", isBright ? "shadow-sm" : "shadow-xl")
                          )}
                        >
                          <div className="absolute inset-0 w-full h-full">
                            {renderStageItemTile(item, { isFocal: isPinnedPage, isMobilePortrait: isPortraitMobile })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }
              if (count === 3 && isPortraitMobile) {
                return (
                  <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-2.5 min-h-0 min-w-0">
                    {items.slice(0, 2).map((item) => (
                      <div key={item.key} className={cn("relative w-full h-full overflow-hidden min-w-0 min-h-0 rounded-2xl", tileSurfaceCls)}>
                        <div className="absolute inset-0 w-full h-full">
                          {renderStageItemTile(item, { isMobilePortrait: true })}
                        </div>
                      </div>
                    ))}
                    <div className={cn("col-span-2 w-full h-full relative overflow-hidden min-w-0 min-h-0 rounded-2xl", tileSurfaceCls)}>
                      <div className="absolute inset-0 w-full h-full">
                        {renderStageItemTile(items[2], { isMobilePortrait: true })}
                      </div>
                    </div>
                  </div>
                );
              }
              if (count <= 4) {
                return (
                  <div
                    className={cn(
                      "w-full grid min-h-0 min-w-0",
                      isPortraitMobile
                        ? "h-full grid-cols-2 grid-rows-2 gap-2.5"
                        : "max-w-6xl grid-cols-2 gap-3.5 items-center justify-items-center"
                    )}
                  >
                    {items.map((item) => (
                      <div
                        key={item.key}
                        className={cn(
                          "relative w-full overflow-hidden min-w-0 min-h-0",
                          tileSurfaceCls,
                          isPortraitMobile
                            ? "h-full rounded-2xl"
                            : cn("max-w-[calc(((100vh-180px)/2)*16/9)] aspect-video rounded-2xl", isBright ? "shadow-sm" : "shadow-xl")
                        )}
                      >
                        <div className="absolute inset-0 w-full h-full">
                          {renderStageItemTile(item, { isMobilePortrait: isPortraitMobile })}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              }
              if (count <= 6) {
                return (
                  <div
                    className={cn(
                      "w-full grid min-h-0 min-w-0",
                      isPortraitMobile
                        ? "h-full grid-cols-2 grid-rows-3 gap-2.5"
                        : "max-w-6xl grid-cols-2 md:grid-cols-3 gap-3 max-h-[calc(100vh-165px)] items-center justify-items-center"
                    )}
                  >
                    {items.map((item) => (
                      <div
                        key={item.key}
                        className={cn(
                          "relative w-full overflow-hidden min-w-0 min-h-0",
                          tileSurfaceCls,
                          isPortraitMobile
                            ? "h-full rounded-2xl"
                            : cn("aspect-video max-h-[calc((100vh-195px)/2)] rounded-xl", isBright ? "shadow-xs" : "shadow-md")
                        )}
                      >
                        <div className="absolute inset-0 w-full h-full">
                          {renderStageItemTile(item, { isMobilePortrait: isPortraitMobile })}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              }
              return (
                <div
                  className={cn(
                    "w-full grid min-h-0 min-w-0",
                    isPortraitMobile
                      ? "h-full grid-cols-2 grid-rows-2 gap-2.5"
                      : "max-w-6xl grid-cols-3 gap-2.5 max-h-[calc(100vh-165px)] items-center justify-center"
                  )}
                >
                  {items.map((item) => (
                    <div
                      key={item.key}
                      className={cn(
                        "relative w-full overflow-hidden min-w-0 min-h-0",
                        tileSurfaceCls,
                        isPortraitMobile
                          ? "h-full rounded-2xl"
                          : cn("aspect-video max-h-[calc((100vh-195px)/3)] rounded-xl", isBright ? "shadow-xs" : "shadow-md")
                      )}
                    >
                      <div className="absolute inset-0 w-full h-full">
                        {renderStageItemTile(item, { isMobilePortrait: isPortraitMobile })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            };

            const isCarouselActive =
              (computedLayout === 'paged' ||
                (computedLayout === 'tiled' && stagePages.length > 1) ||
                (isPortraitMobile && stagePages.length > 1)) &&
              stagePages.length > 0;

            return (
              <>
                {/* Floating Icon-Only Layout Switcher */}
                {stageItems.length > 1 && !isMobile && (
                  <div className={cn(
                    "absolute top-2.5 left-2.5 lg:fixed lg:top-3 lg:left-3 z-[72] flex items-center gap-0.5 p-1 rounded-xl select-none",
                    isBright ? "bg-white/95 shadow-sm" : "bg-[#1C1D22]/95 shadow-lg"
                  )}>
                    {hasAnyPinned && (
                      <button
                        type="button"
                        onClick={() => {
                          setLayoutMode('paged');
                          scrollToStagePage(0);
                        }}
                        className={cn(
                          "w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer",
                          computedLayout === 'paged'
                            ? (isBright ? "bg-slate-200/90 text-slate-900" : "bg-white/15 text-white")
                            : (isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white")
                        )}
                        title="Pinned Page + Swipe Others"
                        aria-label="Pinned Pages View"
                      >
                        <Pin size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => { setLayoutMode('tiled'); setSpotlightIdentity(null); }}
                      className={cn(
                        "w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer",
                        computedLayout === 'tiled'
                          ? (isBright ? "bg-slate-200/90 text-slate-900" : "bg-white/15 text-white")
                          : (isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white")
                      )}
                      title="Grid View (Everyone Equal)"
                      aria-label="Grid View"
                    >
                      <LayoutGrid size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLayoutMode('imo');
                        lastSpotlightChangeRef.current = Date.now();
                        if (!spotlightIdentity && activeSpeakerTrack) {
                          setSpotlightIdentity(getTrackKey(activeSpeakerTrack));
                        }
                      }}
                      className={cn(
                        "w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer",
                        computedLayout === 'imo'
                          ? (isBright ? "bg-slate-200/90 text-slate-900" : "bg-white/15 text-white")
                          : (isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white")
                      )}
                      title="Speaker + Top Filmstrip Row"
                      aria-label="Speaker Row View"
                    >
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="2" y="2" width="3.2" height="2.6" rx="0.7" />
                        <rect x="6.4" y="2" width="3.2" height="2.6" rx="0.7" />
                        <rect x="10.8" y="2" width="3.2" height="2.6" rx="0.7" />
                        <rect x="2" y="6.2" width="12" height="7.8" rx="1.2" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLayoutMode('sidebar');
                        lastSpotlightChangeRef.current = Date.now();
                        if (!spotlightIdentity && activeSpeakerTrack) {
                          setSpotlightIdentity(getTrackKey(activeSpeakerTrack));
                        }
                      }}
                      className={cn(
                        "w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer",
                        computedLayout === 'sidebar'
                          ? (isBright ? "bg-slate-200/90 text-slate-900" : "bg-white/15 text-white")
                          : (isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white")
                      )}
                      title="Speaker + Side Column"
                      aria-label="Speaker Column View"
                    >
                      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="1.8" y="2.4" width="8.6" height="11.2" rx="1.2" />
                        <rect x="11.8" y="2.4" width="2.5" height="3.2" rx="0.6" />
                        <rect x="11.8" y="6.6" width="2.5" height="3.2" rx="0.6" />
                        <rect x="11.8" y="10.8" width="2.5" height="2.8" rx="0.6" />
                      </svg>
                    </button>
                  </div>
                )}

                {isCarouselActive ? (
                  <div className="relative w-full h-full flex flex-col min-h-0 min-w-0">
                    <div
                      ref={stageCarouselRef}
                      onScroll={(e) => {
                        const target = e.currentTarget;
                        if (stageScrollRafRef.current !== null) return;
                        stageScrollRafRef.current = requestAnimationFrame(() => {
                          stageScrollRafRef.current = null;
                          if (!target || target.clientWidth <= 0) return;
                          const nextPage = Math.round(target.scrollLeft / target.clientWidth);
                          const clamped = Math.max(0, Math.min(nextPage, stagePages.length - 1));
                          setStagePageIndex((prev) => (prev === clamped ? prev : clamped));
                        });
                      }}
                      className="flex-1 min-h-0 w-full flex overflow-x-auto snap-x snap-mandatory overscroll-x-contain scroll-smooth no-scrollbar"
                    >
                      {stagePages.map((page) => (
                        <div
                          key={page.id}
                          className={cn(
                            "w-full h-full shrink-0 snap-center snap-always flex items-center justify-center min-h-0 min-w-0",
                            isPortraitMobile
                              ? (page.isSpeakerFocusPage ? "px-0 py-0" : "p-0.5")
                              : "p-2 sm:p-4"
                          )}
                        >
                          {renderPageTileGrid(page.items, {
                            isPinnedPage: page.isPinnedPage,
                            isSpeakerFocusPage: page.isSpeakerFocusPage,
                            isOthersScrollPage: page.isOthersScrollPage,
                          })}
                        </div>
                      ))}
                    </div>

                    {stagePages.length > 1 && (
                      <div className="shrink-0 pt-1.5 pb-1 flex items-center justify-center gap-2 select-none z-30">
                        <button
                          type="button"
                          onClick={() => scrollToStagePage(safeActivePageIdx - 1)}
                          disabled={safeActivePageIdx === 0}
                          className={cn(
                            "hidden sm:flex w-7 h-7 rounded-lg disabled:opacity-25 items-center justify-center transition-colors cursor-pointer disabled:cursor-default",
                            isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white"
                          )}
                          title="Previous page"
                          aria-label="Previous page"
                        >
                          <ChevronLeft size={15} />
                        </button>

                        <div className="flex items-center justify-center gap-2">
                          {stagePages.map((page, idx) => {
                            const isActivePage = idx === safeActivePageIdx;
                            return (
                              <button
                                key={page.id}
                                type="button"
                                onClick={() => scrollToStagePage(idx)}
                                className="py-1.5 px-0.5 flex items-center justify-center cursor-pointer"
                                title={page.label}
                                aria-label={`Go to ${page.label}`}
                              >
                                <span
                                  className={cn(
                                    "rounded-full transition-all duration-200",
                                    isActivePage
                                      ? (isBright ? "w-2 h-2 bg-slate-800" : "w-2 h-2 bg-white")
                                      : (isBright ? "w-1.5 h-1.5 bg-slate-900/25 hover:bg-slate-900/45" : "w-1.5 h-1.5 bg-white/30 hover:bg-white/50")
                                  )}
                                />
                              </button>
                            );
                          })}
                        </div>

                        <button
                          type="button"
                          onClick={() => scrollToStagePage(safeActivePageIdx + 1)}
                          disabled={safeActivePageIdx >= stagePages.length - 1}
                          className={cn(
                            "hidden sm:flex w-7 h-7 rounded-lg disabled:opacity-25 items-center justify-center transition-colors cursor-pointer disabled:cursor-default",
                            isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white"
                          )}
                          title="Next page"
                          aria-label="Next page"
                        >
                          <ChevronRight size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                ) : computedLayout === 'imo' && focusItem ? (
                  <div className={cn(
                    "flex flex-col h-full w-full items-center justify-center min-h-0",
                    isPortraitMobile ? "gap-2 px-0.5 pt-1 pb-1" : "gap-2.5 p-1.5 sm:p-2"
                  )}>
                    <div className="w-full max-w-5xl overflow-x-auto overflow-y-hidden no-scrollbar scroll-smooth shrink-0">
                      <div className="flex items-center justify-center gap-2.5 min-w-full w-max px-1">
                        {stageItems
                          .filter((item) => item.key !== focusItem.key)
                          .map((item) => (
                            <div
                              key={item.key}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                lastSpotlightChangeRef.current = Date.now();
                                setSpotlightIdentity(item.key);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  lastSpotlightChangeRef.current = Date.now();
                                  setSpotlightIdentity(item.key);
                                }
                              }}
                              className={cn(
                                "relative w-[124px] sm:w-[148px] h-[70px] sm:h-[82px] rounded-xl overflow-hidden transition-all shrink-0 cursor-pointer select-none",
                                isBright ? "bg-[#F4F2F8] hover:brightness-95" : "bg-[#1C1D22] hover:brightness-110"
                              )}
                              title={`Focus on ${getItemDisplayLabel(item)}`}
                            >
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(item, { isCompact: true, interactive: false, isMobilePortrait: isPortraitMobile })}
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>

                    <div className="flex-1 min-h-0 w-full flex items-center justify-center">
                      <div className={cn(
                        "relative overflow-hidden",
                        isPortraitMobile
                          ? cn("w-full h-full rounded-2xl", isFocalStageItem(focusItem) ? shareSurfaceCls : tileSurfaceCls)
                          : isFocalStageItem(focusItem)
                            ? cn("w-full h-full rounded-2xl", shareSurfaceCls)
                            : cn("w-full max-w-[min(1160px,calc((100vh-195px)*16/9))] aspect-video rounded-2xl", tileSurfaceCls, isBright ? "shadow-sm" : "shadow-xl")
                      )}>
                        <div className="absolute inset-0 w-full h-full">
                          {renderStageItemTile(focusItem, {
                            isFocal: true,
                            isMobilePortrait: isPortraitMobile && !isFocalStageItem(focusItem),
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : computedLayout === 'sidebar' && focusItem ? (
                  <div className={cn(
                    "flex flex-col md:flex-row h-full w-full items-center justify-center min-h-0",
                    isFocalStageItem(focusItem) ? "max-w-[1720px]" : "max-w-6xl",
                    isPortraitMobile
                      ? "gap-2 px-1 pt-0.5 pb-1"
                      : "gap-3 sm:gap-4 px-1.5 sm:px-3 py-1.5 md:py-2"
                  )}>
                    <div className="flex-1 w-full h-full min-w-0 min-h-0 flex items-center justify-center">
                      {(() => {
                        const focusIsShareOrCard = isFocalStageItem(focusItem);
                        const isFocusPortraitCamera = isPortraitMobile && !focusIsShareOrCard;
                        return (
                          <div
                            className={cn(
                              "relative overflow-hidden",
                              isPortraitMobile
                                ? cn("w-full h-full rounded-2xl", focusIsShareOrCard ? shareSurfaceCls : tileSurfaceCls)
                                : focusIsShareOrCard
                                  ? cn("w-full h-full rounded-2xl", shareSurfaceCls)
                                  : cn("w-full max-w-[min(1160px,calc((100vh-135px)*16/9))] aspect-video rounded-2xl", tileSurfaceCls, isBright ? "shadow-sm" : "shadow-xl")
                            )}
                          >
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(focusItem, {
                                isFocal: true,
                                isMobilePortrait: isFocusPortraitCamera,
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                    {isPortraitMobile ? (
                      <div className="w-full overflow-x-auto overflow-y-hidden no-scrollbar shrink-0">
                        <div className="flex items-center justify-center gap-2 min-w-full w-max px-0.5">
                          {stageItems
                            .filter((item) => item.key !== focusItem.key)
                            .map((item) => (
                              <div
                                key={item.key}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                  lastSpotlightChangeRef.current = Date.now();
                                  setSpotlightIdentity(item.key);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    lastSpotlightChangeRef.current = Date.now();
                                    setSpotlightIdentity(item.key);
                                  }
                                }}
                                className={cn("relative w-[108px] h-[108px] aspect-square rounded-2xl overflow-hidden transition-all shrink-0 cursor-pointer select-none", tileSurfaceCls)}
                                title={`Focus on ${getItemDisplayLabel(item)}`}
                              >
                                <div className="absolute inset-0 w-full h-full">
                                  {renderStageItemTile(item, {
                                    isCompact: true,
                                    interactive: false,
                                    isMobilePortrait: true,
                                  })}
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    ) : (
                      <div className="flex md:flex-col md:justify-center gap-2.5 no-scrollbar shrink-0 w-full md:w-[152px] lg:w-[168px] xl:w-[184px] h-[84px] md:h-full max-h-[calc(100vh-145px)] overflow-x-auto overflow-y-hidden md:overflow-x-hidden md:overflow-y-auto">
                        {stageItems
                          .filter((item) => item.key !== focusItem.key)
                          .map((item) => (
                            <div
                              key={item.key}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                lastSpotlightChangeRef.current = Date.now();
                                setSpotlightIdentity(item.key);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  lastSpotlightChangeRef.current = Date.now();
                                  setSpotlightIdentity(item.key);
                                }
                              }}
                              className={cn(
                                "relative rounded-xl overflow-hidden transition-all shrink-0 cursor-pointer select-none w-[144px] sm:w-[156px] md:w-full h-full md:h-auto aspect-video",
                                isBright ? "bg-[#F4F2F8] hover:brightness-95 shadow-xs" : "bg-[#1C1D22] hover:brightness-110 shadow-md"
                              )}
                              title={`Focus on ${getItemDisplayLabel(item)}`}
                            >
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(item, {
                                  isCompact: true,
                                  interactive: false,
                                  isMobilePortrait: false,
                                })}
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                ) : isMobile && visibleStageItems.length === 2 && layoutMode !== 'tiled' && mobilePrimaryItem && mobileSecondaryItem ? (
                  <div ref={mobilePipStageRef} className="relative w-full h-full">
                    <div className={cn("absolute inset-0 overflow-hidden", seamlessSurfaceCls)}>
                      {renderStageItemTile(mobilePrimaryItem, { isFocal: true, isMobilePortrait: isPortraitMobile, isSeamlessStage: isPortraitMobile })}
                    </div>

                    <DraggableEdgeSnapCard
                      boundsMode="container"
                      containerRef={mobilePipStageRef}
                      padding={12}
                      initialCorner={mobileOverlaySide === 'left' ? 'bottom-left' : 'bottom-right'}
                      onSnapSideChange={setMobileOverlaySide}
                      className={cn("z-20 w-[132px] h-[176px] rounded-3xl overflow-hidden shadow-2xl", tileSurfaceCls)}
                    >
                      <div className="relative w-full h-full">
                        {renderStageItemTile(mobileSecondaryItem, { isCompact: true, isMobilePortrait: isPortraitMobile })}
                        <button
                          type="button"
                          data-no-drag="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMobilePrimaryIdentity(mobileSecondaryItem.key);
                          }}
                          className={cn(
                            "absolute top-2 right-2 p-1.5 rounded-full transition-colors shadow-md cursor-pointer",
                            isBright ? "bg-white/95 hover:bg-white text-slate-900" : "bg-black/65 hover:bg-black/90 text-white"
                          )}
                          title="Swap main view"
                        >
                          <ArrowLeftRight size={12} />
                        </button>
                      </div>
                    </DraggableEdgeSnapCard>
                  </div>
                ) : (() => {
                  const tiledShareItems = visibleStageItems.filter(isFocalStageItem);
                  const tiledOtherItems = visibleStageItems.filter((item) => !isFocalStageItem(item));

                  // Whenever ANY ScreenShare or StageCard is present in Grid/Tiled view, keep it large & dominant across all participant counts (1, 2, 3, 4, 5+)
                  if (tiledShareItems.length > 0) {
                    if (visibleStageItems.length === 1) {
                      return (
                        <div className={cn(
                          "w-full h-full flex items-center justify-center min-h-0 min-w-0",
                          isPortraitMobile ? "p-0" : "p-1.5 sm:p-2"
                        )}>
                          <div className={cn(
                            "relative w-full h-full overflow-hidden",
                            shareSurfaceCls,
                            isPortraitMobile ? "" : "max-w-[1720px] rounded-2xl"
                          )}>
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(tiledShareItems[0], {
                                isFocal: true,
                                isMobilePortrait: isPortraitMobile,
                                isSeamlessStage: isPortraitMobile,
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    if (tiledOtherItems.length === 0) {
                      return (
                        <div className="w-full h-full flex items-center justify-center p-1.5 sm:p-2 min-h-0 min-w-0">
                          <div className={cn(
                            "w-full h-full max-w-[1720px] grid gap-2.5 sm:gap-4 min-h-0",
                            isPortraitMobile ? "grid-cols-1 grid-rows-2" : "grid-cols-2 items-center"
                          )}>
                            {tiledShareItems.map((item) => (
                              <div key={item.key} className={cn("relative w-full h-full rounded-2xl overflow-hidden min-w-0 min-h-0", shareSurfaceCls)}>
                                <div className="absolute inset-0 w-full h-full">
                                  {renderStageItemTile(item, { isFocal: true, isMobilePortrait: isPortraitMobile })}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    }

                    if (tiledShareItems.length === 1 && tiledOtherItems.length === 1) {
                      return isPortraitMobile ? (
                        <div className="w-full h-full flex flex-col gap-2.5 p-1 min-h-0 min-w-0">
                          <div className={cn("relative flex-[2.3] w-full min-h-0 rounded-2xl overflow-hidden", shareSurfaceCls)}>
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(tiledShareItems[0], { isFocal: true, isMobilePortrait: false })}
                            </div>
                          </div>
                          <div className={cn("relative flex-1 w-full min-h-0 rounded-2xl overflow-hidden", tileSurfaceCls)}>
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(tiledOtherItems[0], { isMobilePortrait: true })}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="w-full h-full flex items-center justify-center p-1.5 sm:p-3 min-h-0 min-w-0">
                          <div className="w-full h-full max-w-[1720px] flex items-center gap-3 sm:gap-4 min-h-0">
                            <div className={cn("relative flex-1 h-full min-w-0 rounded-2xl overflow-hidden", shareSurfaceCls)}>
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(tiledShareItems[0], { isFocal: true })}
                              </div>
                            </div>
                            <div className={cn("relative w-[200px] lg:w-[236px] xl:w-[264px] aspect-video shrink-0 rounded-2xl overflow-hidden", tileSurfaceCls, isBright ? "shadow-sm" : "shadow-xl")}>
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(tiledOtherItems[0], { isCompact: false })}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    // 1+ ScreenShare(s) with 2+ Participants (e.g. 2 participants + 1 share, or larger calls in Grid mode)
                    return isPortraitMobile ? (
                      <div className="w-full h-full flex flex-col gap-2 p-1 min-h-0 min-w-0">
                        <div className={cn(
                          "h-[48%] min-h-[196px] w-full shrink-0 grid gap-2",
                          tiledShareItems.length > 1 ? "grid-cols-1 grid-rows-2" : "grid-cols-1"
                        )}>
                          {tiledShareItems.map((item) => (
                            <div key={item.key} className={cn("relative w-full h-full rounded-2xl overflow-hidden min-w-0 min-h-0", shareSurfaceCls)}>
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(item, { isFocal: true, isMobilePortrait: false })}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="flex-1 min-h-0 w-full overflow-y-auto no-scrollbar overscroll-y-contain">
                          <div className={cn(
                            "w-full grid gap-2.5",
                            tiledOtherItems.length === 2
                              ? "h-full grid-cols-2 grid-rows-1"
                              : "grid-cols-2 auto-rows-[minmax(132px,calc((100dvh-420px)/2))] content-start"
                          )}>
                            {tiledOtherItems.map((item) => (
                              <div key={item.key} className={cn("relative w-full h-full rounded-2xl overflow-hidden min-w-0 min-h-0", tileSurfaceCls)}>
                                <div className="absolute inset-0 w-full h-full">
                                  {renderStageItemTile(item, { isMobilePortrait: true })}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full h-full flex flex-col items-center gap-2.5 p-1.5 sm:p-2.5 min-h-0 min-w-0">
                        <div className={cn(
                          "flex-1 min-h-0 w-full max-w-[1720px] grid gap-3",
                          tiledShareItems.length > 1 ? "grid-cols-2" : "grid-cols-1"
                        )}>
                          {tiledShareItems.map((item) => (
                            <div key={item.key} className={cn("relative w-full h-full rounded-2xl overflow-hidden min-w-0 min-h-0", shareSurfaceCls)}>
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(item, { isFocal: true })}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="shrink-0 w-full max-w-[1720px] overflow-x-auto no-scrollbar py-0.5">
                          <div className="flex items-center justify-center gap-2.5 min-w-full w-max px-1">
                            {tiledOtherItems.map((item) => (
                              <div
                                key={item.key}
                                className={cn("relative w-[156px] xl:w-[176px] aspect-video rounded-xl overflow-hidden shrink-0", tileSurfaceCls, isBright ? "shadow-xs" : "shadow-md")}
                              >
                                <div className="absolute inset-0 w-full h-full">
                                  {renderStageItemTile(item, { isMobilePortrait: false })}
                                </div>
                              </div>
                            ))}
                            {extraStageItemCount > 0 && (
                              <div className={cn(
                                "w-[156px] xl:w-[176px] aspect-video rounded-xl flex flex-col items-center justify-center shrink-0",
                                isBright ? "bg-[#F4F2F8] text-slate-900" : "bg-[#1C1D22] text-white"
                              )}>
                                <span className="text-lg font-bold">+{extraStageItemCount}</span>
                                <span className={cn("text-[10px] uppercase tracking-widest", isBright ? "text-slate-500" : "text-white/60")}>more</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  }

                  return visibleStageItems.length === 1 ? (
                    <div className={cn(
                      "w-full h-full flex items-center justify-center min-h-0 min-w-0",
                      isPortraitMobile ? "p-0" : "p-2 sm:p-4"
                    )}>
                      <div
                        className={cn(
                          "relative w-full transition-all duration-300 ease-out",
                          isPortraitMobile
                            ? cn("h-full overflow-hidden", seamlessSurfaceCls)
                            : cn("max-w-[min(1160px,calc((100vh-140px)*16/9))] aspect-video rounded-2xl overflow-hidden", tileSurfaceCls, isBright ? "shadow-sm" : "shadow-xl")
                        )}
                      >
                        <div className="absolute inset-0 w-full h-full">
                          {renderStageItemTile(visibleStageItems[0], {
                            isFocal: true,
                            isMobilePortrait: isPortraitMobile,
                            isSeamlessStage: isPortraitMobile,
                          })}
                        </div>
                      </div>
                    </div>
                  ) : visibleStageItems.length === 2 ? (
                    <div className={cn(
                      "w-full h-full flex items-center justify-center min-h-0 min-w-0",
                      isPortraitMobile ? "p-1" : "p-2.5 sm:p-5"
                    )}>
                      <div
                        className={cn(
                          "w-full max-w-[1340px] items-center justify-items-center",
                          isPortraitMobile
                            ? "h-[82%] max-h-[580px] grid grid-cols-2 grid-rows-1 gap-2.5"
                            : "grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6"
                        )}
                      >
                        {visibleStageItems.map((item) => (
                          <div
                            key={item.key}
                            className={cn(
                              "relative w-full overflow-hidden min-w-0",
                              tileSurfaceCls,
                              isPortraitMobile
                                ? "h-full rounded-2xl"
                                : cn("max-w-[calc((100vh-155px)*16/9)] aspect-video rounded-2xl", isBright ? "shadow-sm" : "shadow-xl")
                            )}
                          >
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(item, { isFocal: true, isMobilePortrait: isPortraitMobile })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : visibleStageItems.length === 3 ? (
                    isPortraitMobile ? (
                      <div className="w-full h-full p-1 min-h-0 min-w-0">
                        <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-2.5">
                          {visibleStageItems.slice(0, 2).map((item) => (
                            <div
                              key={item.key}
                              className={cn("relative w-full h-full overflow-hidden min-w-0 min-h-0 rounded-2xl", tileSurfaceCls)}
                            >
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(item, { isMobilePortrait: true })}
                              </div>
                            </div>
                          ))}
                          <div className={cn("col-span-2 w-full h-full relative overflow-hidden min-w-0 min-h-0 rounded-2xl", tileSurfaceCls)}>
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(visibleStageItems[2], { isMobilePortrait: true })}
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-2.5 sm:p-4 min-h-0 min-w-0 gap-2.5 sm:gap-4">
                        <div className="w-full max-w-6xl grid grid-cols-2 gap-2.5 sm:gap-4 items-center justify-items-center">
                          {visibleStageItems.slice(0, 2).map((item) => (
                            <div
                              key={item.key}
                              className={cn("relative w-full overflow-hidden min-w-0 max-w-[calc(((100vh-165px)/2)*16/9)] aspect-video rounded-2xl", tileSurfaceCls, isBright ? "shadow-sm" : "shadow-xl")}
                            >
                              <div className="absolute inset-0 w-full h-full">
                                {renderStageItemTile(item, { isMobilePortrait: false })}
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="w-full max-w-6xl flex items-center justify-center">
                          <div className={cn("relative w-full overflow-hidden min-w-0 max-w-[min(50%,calc(((100vh-165px)/2)*16/9))] aspect-video rounded-2xl", tileSurfaceCls, isBright ? "shadow-sm" : "shadow-xl")}>
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(visibleStageItems[2], { isMobilePortrait: false })}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  ) : visibleStageItems.length === 4 ? (
                    <div className={cn(
                      "w-full h-full flex items-center justify-center min-h-0 min-w-0",
                      isPortraitMobile ? "p-1" : "p-2.5 sm:p-4"
                    )}>
                      <div
                        className={cn(
                          "w-full grid",
                          isPortraitMobile
                            ? "h-full grid-cols-2 grid-rows-2 gap-2.5"
                            : "max-w-6xl grid-cols-2 gap-4 items-center justify-items-center"
                        )}
                      >
                        {visibleStageItems.map((item) => (
                          <div
                            key={item.key}
                            className={cn(
                              "relative w-full overflow-hidden min-w-0",
                              tileSurfaceCls,
                              isPortraitMobile
                                ? "h-full min-h-0 rounded-2xl"
                                : cn("max-w-[calc(((100vh-170px)/2)*16/9)] aspect-video rounded-2xl", isBright ? "shadow-sm" : "shadow-xl")
                            )}
                          >
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(item, { isMobilePortrait: isPortraitMobile })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : visibleStageItems.length <= 6 ? (
                    <div className={cn(
                      "w-full h-full min-h-0 min-w-0",
                      isPortraitMobile
                        ? "p-1 overflow-y-auto overflow-x-hidden no-scrollbar overscroll-y-contain"
                        : "flex items-center justify-center p-2 sm:p-4"
                    )}>
                      <div
                        className={cn(
                          "w-full grid transition-all duration-300 ease-out",
                          isPortraitMobile
                            ? "grid-cols-2 gap-2.5 auto-rows-[minmax(168px,calc((100dvh-205px)/3))] content-start"
                            : "max-w-6xl grid-cols-2 md:grid-cols-3 gap-3 max-h-[calc(100vh-140px)] items-center justify-items-center"
                        )}
                      >
                        {visibleStageItems.map((item) => (
                          <div
                            key={item.key}
                            className={cn(
                              "relative w-full overflow-hidden min-w-0",
                              tileSurfaceCls,
                              isPortraitMobile
                                ? "h-full min-h-0 rounded-2xl"
                                : cn("aspect-video max-h-[calc((100vh-165px)/2)] rounded-xl", isBright ? "shadow-xs" : "shadow-md")
                            )}
                          >
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(item, { isMobilePortrait: isPortraitMobile })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : visibleStageItems.length <= 9 ? (
                    <div className={cn(
                      "w-full h-full min-h-0 min-w-0",
                      isPortraitMobile
                        ? "p-1 overflow-y-auto overflow-x-hidden no-scrollbar overscroll-y-contain"
                        : "flex items-center justify-center p-2 sm:p-3"
                    )}>
                      <div className={cn(
                        "w-full grid transition-all duration-300 ease-out",
                        isPortraitMobile
                          ? "grid-cols-2 gap-2.5 auto-rows-[minmax(168px,calc((100dvh-205px)/3))] content-start"
                          : "max-w-6xl grid-cols-3 gap-2.5 max-h-[calc(100vh-140px)] items-center justify-center"
                      )}>
                        {visibleStageItems.map((item) => (
                          <div
                            key={item.key}
                            className={cn(
                              "relative w-full overflow-hidden min-w-0",
                              tileSurfaceCls,
                              isPortraitMobile
                                ? "h-full min-h-0 rounded-2xl"
                                : cn("aspect-video max-h-[calc((100vh-165px)/3)] rounded-xl", isBright ? "shadow-xs" : "shadow-md")
                            )}
                          >
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(item, { isMobilePortrait: isPortraitMobile })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className={cn(
                      "w-full h-full min-h-0 min-w-0 overflow-y-auto no-scrollbar overscroll-y-contain",
                      isPortraitMobile ? "p-1" : "flex items-center justify-center p-2 sm:p-3"
                    )}>
                      <div className={cn(
                        "w-full grid transition-all duration-300 ease-out",
                        isPortraitMobile
                          ? "grid-cols-2 gap-2.5 auto-rows-[minmax(168px,calc((100dvh-205px)/3))] content-start"
                          : "max-w-6xl grid-cols-3 sm:grid-cols-4 gap-2 max-h-[calc(100vh-160px)] items-center justify-center"
                      )}>
                        {visibleStageItems.map((item) => (
                          <div
                            key={item.key}
                            className={cn(
                              "relative w-full overflow-hidden min-w-0",
                              tileSurfaceCls,
                              isPortraitMobile
                                ? "h-full min-h-0 rounded-2xl"
                                : cn("aspect-video max-h-[calc((100vh-190px)/4)] rounded-lg", isBright ? "shadow-xs" : "shadow-sm")
                            )}
                          >
                            <div className="absolute inset-0 w-full h-full">
                              {renderStageItemTile(item, { isMobilePortrait: isPortraitMobile })}
                            </div>
                          </div>
                        ))}
                        {extraStageItemCount > 0 && (
                          <div className={cn(
                            "w-full overflow-hidden flex flex-col items-center justify-center text-center p-2 min-w-0",
                            isBright ? "bg-[#F4F2F8] text-slate-900" : "bg-[#1C1D22] text-white",
                            isPortraitMobile
                              ? "h-full min-h-0 rounded-2xl"
                              : "aspect-video max-h-[calc((100vh-190px)/4)] rounded-lg"
                          )}>
                            <span className="text-xl sm:text-2xl font-bold">+{extraStageItemCount}</span>
                            <span className={cn("text-[10px] uppercase tracking-widest", isBright ? "text-slate-500" : "text-white/60")}>more</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </>
            );
          })()}
        </div>

        {/* Live Captions Display */}
        <div 
          style={isSidebarOpenOnDesktop ? { width: `calc(100% - ${sidebarWidthStyle})`, left: 0 } : undefined}
          className={cn(
            "fixed z-50 pointer-events-none transition-all duration-300",
            isSidebarOpenOnDesktop
              ? "left-0 flex justify-center px-4"
              : "left-1/2 -translate-x-1/2 w-full max-w-2xl px-4",
            isToolbarCollapsed ? "bottom-16" : "bottom-[95px]"
          )}
        >
          <AnimatePresence>
            {isCaptionsEnabled && activeCaption && (
              <motion.div 
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="flex justify-center text-center max-w-2xl mx-auto"
              >
                <div className={cn(
                  "px-5 py-2.5 rounded-2xl text-sm sm:text-base font-medium inline-flex items-baseline gap-2 max-w-full leading-snug",
                  isBright ? "bg-white/95 text-slate-900 shadow-lg" : "bg-[#1C1D22]/95 text-white shadow-2xl"
                )}>
                  <span className={cn(
                    "font-semibold text-xs uppercase tracking-wider shrink-0",
                    activeCaption.isLocal
                      ? (isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")
                      : (isBright ? "text-[#2B59C3]" : "text-[#8AB4F8]")
                  )}>
                    {activeCaption.identity}:
                  </span>
                  <span className="line-clamp-2 text-left">{activeCaption.text}</span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Unified Desktop Sidebar & Mobile Slide-Over Drawer */}
        {(() => {
          const staticFallback = (
            <div className="space-y-3 p-4">
              <div className="h-5 w-32 rounded-lg bg-stone-200/70" />
              <div className="h-24 w-full rounded-2xl bg-stone-100" />
              <div className="h-16 w-full rounded-2xl bg-stone-100" />
            </div>
          );

          const getPanelTitle = (tabKey: string | null) => {
            if (!tabKey) return '';
            if (tabKey === 'host_controls' || tabKey === 'tools') return 'Meeting Tools';
            if (tabKey === 'stage') return 'Stage Media & Docs';
            if (tabKey === 'info') return 'Meeting Details';
            if (tabKey === 'chat') return 'In-Call Chat';
            if (tabKey === 'participants' || tabKey === 'users') return `Participants (${remoteParticipants.length + 1})`;
            if (tabKey === 'waiting') return 'Waiting Room';
            if (tabKey === 'files') return 'Shared Files';
            if (tabKey === 'notes') return 'Notes';
            if (tabKey === 'qa') return 'Live Q&A';
            if (tabKey === 'polls') return 'Polls & Quizzes';
            if (tabKey === 'canvas') return 'Canvas Board';
            if (tabKey === 'breakout') return 'Breakout Rooms';
            if (tabKey === 'clips') return 'Clips Recording';
            return tabKey;
          };

          const renderSidebarPanelBody = (panelTab: string, isDarkMobileSheet: boolean) => (
            <>
              {panelTab === 'portfolio' && selectedPortfolioTarget && (
                  <Suspense fallback={staticFallback}>
                    <PortfolioSidebar
                      target={selectedPortfolioTarget}
                      currentUserId={user?.uid}
                      onBack={previousSidebarTab ? () => {
                        setActiveTab(previousSidebarTab as any);
                        setPreviousSidebarTab(null);
                      } : undefined}
                      onClose={() => {
                        setActiveTab(null);
                        setPreviousSidebarTab(null);
                      }}
                      onSendFile={!selectedPortfolioTarget.isLocal ? (identity) => openSendFileFor(identity) : undefined}
                      onPortfolioSaved={(nextPortfolio) => {
                        setSelectedPortfolioTarget((prev) =>
                          prev ? { ...prev, inlinePortfolio: nextPortfolio } : prev
                        );
                        try {
                          const curMeta = JSON.parse(localParticipant.metadata || '{}');
                          safeSetLocalMetadata({
                            ...curMeta,
                            uid: user?.uid || curMeta.uid || '',
                          });
                        } catch {}
                        safeSendData(sendHostControlRef.current, { action: 'portfolio-updated', uid: user?.uid || '' }, true);
                      }}
                      refreshNonce={portfolioRefreshNonce}
                    />
                  </Suspense>
                )}
              {panelTab === 'host_controls' && (
                <div className="contents">
                  <Suspense fallback={staticFallback}>
                    <HostControlsPanel
                    isBright={isBright}
                    isHost={isHost}
                    isCoHost={isCoHost}
                    room={room}
                    meetingTitle={meetingDetails?.title || `Meeting ${room}`}
                    hostKey={hostKey}
                    isLocked={isLocked}
                    allowUnmuteSelf={allowUnmuteSelf}
                    allowScreenShare={allowScreenShare}
                    allowChat={allowChat}
                    allowCoHostRecord={allowCoHostRecord}
                    whiteboardSavePolicy={whiteboardSavePolicy}
                    onChangeWhiteboardSavePolicy={handleChangeWhiteboardSavePolicy}
                    webinarMode={webinarMode}
                    isStreaming={isStreaming}
                    streamPlatform={streamPlatform}
                    recordingStatus={recordingStatus}
                    recordingSeconds={recordingSeconds}
                    latestRecording={latestRecording}
                    coHosts={coHosts}
                    panelists={panelists}
                    lobbyEnabled={lobbyEnabled}
                    pendingParticipants={pendingParticipants.map(p => ({ sid: p.sid, identity: p.identity }))}
                    participants={[
                      { identity: localParticipant.identity, name: getDisplayName(localParticipant.identity) + " (You)", isMuted: !localParticipant.isMicrophoneEnabled, isVideoOff: !localParticipant.isCameraEnabled },
                      ...remoteParticipants.map(p => ({
                        identity: p.identity,
                        name: getDisplayName(p.identity),
                        isMuted: !p.isMicrophoneEnabled,
                        isVideoOff: !p.isCameraEnabled
                      }))
                    ]}
                    localIdentity={localParticipant.identity}
                    displayNames={displayNames}
                    onToggleLock={async (locked) => {
                      setIsLocked(locked);
                      await updateDoc(doc(db, 'rooms', room), { isLocked: locked });
                      setToastMessage(locked ? "Meeting locked to new joins" : "Meeting unlocked");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onToggleAllowUnmuteSelf={async (allow) => {
                      setAllowUnmuteSelf(allow);
                      await updateDoc(doc(db, 'rooms', room), { allowUnmuteSelf: allow });
                      setToastMessage(allow ? "Participants can unmute themselves" : "Participants prevented from unmuting");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onToggleAllowScreenShare={async (allow) => {
                      setAllowScreenShare(allow);
                      await updateDoc(doc(db, 'rooms', room), { allowScreenShare: allow });
                      setToastMessage(allow ? "Participant screen sharing allowed" : "Participant screen sharing disabled");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onToggleAllowChat={async (allow) => {
                      setAllowChat(allow);
                      await updateDoc(doc(db, 'rooms', room), { allowChat: allow });
                      setToastMessage(allow ? "In-call chat enabled" : "In-call chat disabled for participants");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onToggleAllowCoHostRecord={async (allow) => {
                      if (!isHost) return;
                      setAllowCoHostRecord(allow);
                      await updateDoc(doc(db, 'rooms', room), { allowCoHostRecord: allow });
                      setToastMessage(allow ? "Co-hosts can control recording" : "Recording restricted to host only");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onToggleWebinarMode={async (webinar) => {
                      setWebinarMode(webinar);
                      await updateDoc(doc(db, 'rooms', room), { webinarMode: webinar });
                      setToastMessage(webinar ? "Webinar mode enabled" : "Standard meeting mode");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onToggleLobby={async (enabled) => {
                      setLobbyEnabled(enabled);
                      await setDoc(doc(db, 'rooms', room), { lobby: enabled }, { merge: true });
                      if (!enabled) {
                        await admitAllUsers();
                      }
                      setToastMessage(enabled ? "Waiting room enabled" : "Waiting room disabled — everyone can join freely");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onAdmitUser={(p) => {
                      const found = remoteParticipants.find(r => r.sid === p.sid || r.identity === p.identity);
                      if (found) admitUser(found);
                    }}
                    onDeclineUser={(p) => declineUser(p)}
                    onAdmitAllUsers={admitAllUsers}
                    onMuteAll={() => {
                      safeSendData(sendHostControl, { action: 'mute-all' }, true);
                      setToastMessage("Muted all participants");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onMuteParticipant={(targetId) => {
                      void handleHostSetParticipantMuted(targetId, true);
                    }}
                    onUnmuteParticipant={(targetId) => {
                      void handleHostSetParticipantMuted(targetId, false);
                    }}
                    onAskToUnmute={(targetId) => {
                      void handleHostSetParticipantMuted(targetId, false);
                    }}
                    onStopParticipantVideo={(targetId) => {
                      safeSendData(sendHostControl, { action: 'stop-video', targetIdentity: targetId }, true);
                      setToastMessage("Stopped participant video");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onRenameParticipant={async (targetId, newName) => {
                      if (!hasAdminAuthority || !newName.trim()) return;
                      const trimmed = newName.trim();
                      setDisplayNames(prev => ({ ...prev, [targetId]: trimmed }));
                      await updateDoc(doc(db, 'rooms', room), { [`displayNames.${targetId}`]: trimmed });
                      setToastMessage(`Renamed participant to ${trimmed}`);
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onRemoveParticipant={(targetId) => {
                      safeSendData(sendHostControl, { action: 'remove-participant', targetIdentity: targetId }, true);
                      setToastMessage("Removed participant");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onMakeCoHost={async (targetId) => {
                      if (!isHost) return;
                      const matched = remoteParticipants.find(
                        (p) => p.identity === targetId || p.identity.split('#')[0] === targetId
                      );
                      let targetUid = '';
                      try {
                        targetUid = JSON.parse(matched?.metadata || '{}')?.uid || '';
                      } catch {}
                      await updateDoc(doc(db, 'rooms', room), {
                        coHosts: arrayUnion(targetId),
                        ...(targetUid ? { coHostUids: arrayUnion(targetUid) } : {}),
                      });
                      setToastMessage(`Made ${getDisplayName(targetId)} a co-host`);
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onRemoveCoHost={async (targetId) => {
                      if (!isHost) return;
                      const matched = remoteParticipants.find(
                        (p) => p.identity === targetId || p.identity.split('#')[0] === targetId
                      );
                      let targetUid = '';
                      try {
                        targetUid = JSON.parse(matched?.metadata || '{}')?.uid || '';
                      } catch {}
                      const next = coHosts.filter(c => c !== targetId);
                      const nextUids = targetUid ? coHostUids.filter(u => u !== targetUid) : coHostUids;
                      await updateDoc(doc(db, 'rooms', room), {
                        coHosts: next,
                        coHostUids: nextUids,
                      });
                      setToastMessage(`Removed ${getDisplayName(targetId)} as co-host`);
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onPassHostRole={async (targetId, targetName) => {
                      if (!isHost) return;
                      const matched = remoteParticipants.find(
                        (p) => p.identity === targetId || p.identity.split('#')[0] === targetId
                      );
                      let targetMeta: any = {};
                      try {
                        targetMeta = JSON.parse(matched?.metadata || '{}');
                      } catch {}
                      const targetUid = targetMeta?.uid || targetId;
                      const targetEmail = targetMeta?.email || '';
                      await setDoc(doc(db, 'rooms', room), {
                        hostId: targetUid,
                        hostIdentity: targetId,
                        hostEmail: targetEmail,
                        hostName: targetName,
                        hostTransferredAt: Date.now(),
                        ...(roomOriginalHostId ? {} : { originalHostId: pmiOwnerUid || user?.uid || meetingDetails?.hostId || '' }),
                      }, { merge: true });
                      setIsHost(false);
                      setToastMessage(`Transferred host role to ${targetName}`);
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onTogglePanelist={async (targetId) => {
                      const isPan = panelists.includes(targetId);
                      const next = isPan ? panelists.filter(p => p !== targetId) : [...panelists, targetId];
                      setPanelists(next);
                      await updateDoc(doc(db, 'rooms', room), { panelists: next });
                    }}
                    onStartLiveStream={async (platform, rtmpUrl, streamKeyVal, streamLayoutVal) => {
                      if (!isHost) return;
                      const headers = await buildLiveKitAuthHeaders();
                      const myCreatorToken = getRoomCreatorToken(room) || '';
                      const res = await fetch('/api/livekit/egress-start', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({
                          room,
                          rtmpUrl,
                          streamKey: streamKeyVal,
                          layout: streamLayoutVal || 'grid',
                          creatorToken: myCreatorToken,
                        })
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) {
                        throw new Error(data?.error || 'Failed to start RTMP live stream. Check your RTMP URL and stream key.');
                      }
                      const egressId = data?.egressId || null;
                      setActiveEgressId(egressId);
                      setIsStreaming(true);
                      setStreamPlatform(platform);
                      updateDoc(doc(db, 'rooms', room), {
                        isStreaming: true,
                        streamPlatform: platform,
                        egressId
                      }).catch(() => {});
                      setToastMessage(`Live stream started on ${platform}`);
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onStopLiveStream={async () => {
                      if (!isHost) return;
                      const headers = await buildLiveKitAuthHeaders();
                      const myCreatorToken = getRoomCreatorToken(room) || '';
                      const res = await fetch('/api/livekit/egress-stop', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({
                          egressId: activeEgressId,
                          room,
                          creatorToken: myCreatorToken,
                        })
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) {
                        throw new Error(data?.error || 'Failed to stop live stream');
                      }
                      setActiveEgressId(null);
                      setIsStreaming(false);
                      updateDoc(doc(db, 'rooms', room), {
                        isStreaming: false,
                        egressId: null
                      }).catch(() => {});
                      setToastMessage("Live stream stopped");
                      setTimeout(() => setToastMessage(null), 2500);
                    }}
                    onStartRecording={handleStartRecordingAction}
                    onPauseRecording={handlePauseRecordingAction}
                    onResumeRecording={handleResumeRecordingAction}
                    onStopRecording={handleStopRecordingAction}
                    onEndMeetingForAll={() => {
                      if (!isHost) return;
                      setHostConfirmModal({ type: 'end-meeting' });
                    }}
                    onOpenBreakoutRoomsTab={() => navigateSidebar('breakout', 'host_controls')}
                    autoDownloadRecording={autoDownloadRecording}
                    onToggleAutoDownloadRecording={toggleAutoDownloadRecording}
                    onOpenStageMediaTab={() => navigateSidebar('stage', 'host_controls')}
                    initialSection={hostControlsInitialSection}
                    sectionNonce={hostControlsSectionNonce}
                  />
                  </Suspense>
                </div>
                )}

                {panelTab === 'tools' && (
                  <div className="space-y-2.5">
                    {[
                      {
                        id: 'notes' as const,
                        label: 'Notes, Transcripts & AI',
                        subtitle: 'Live transcript, personal notes & recap',
                        icon: <FileText size={17} />,
                        iconBg: isBright ? 'bg-[#5B2E91]/10 text-[#5B2E91]' : 'bg-[#B59CF7]/15 text-[#B59CF7]',
                      },
                      {
                        id: 'stage' as const,
                        label: 'Docs, Media & Templates',
                        subtitle: 'Present slides, PDFs & lower thirds',
                        icon: <Layers size={17} />,
                        iconBg: isBright ? 'bg-[#5B2E91]/10 text-[#5B2E91]' : 'bg-[#B59CF7]/15 text-[#B59CF7]',
                      },
                      {
                        id: 'whiteboard' as const,
                        label: 'Joint Workspace',
                        subtitle: 'Collaborate live on a shared board',
                        icon: <Monitor size={17} />,
                        iconBg: isBright ? 'bg-[#8AB4F8]/20 text-[#2563EB]' : 'bg-[#8AB4F8]/15 text-[#8AB4F8]',
                      },
                      {
                        id: 'files' as const,
                        label: 'Share Files',
                        subtitle: 'Send documents to everyone in the room',
                        icon: <Paperclip size={17} />,
                        iconBg: isBright ? 'bg-[#7ED2B8]/20 text-[#0F766E]' : 'bg-[#7ED2B8]/15 text-[#7ED2B8]',
                        count: sharedFiles.length > 0 ? sharedFiles.length : undefined,
                      },
                      {
                        id: 'qa' as const,
                        label: 'Live Q&A',
                        subtitle: 'Collect and answer audience questions',
                        icon: <HelpCircle size={17} />,
                        iconBg: isBright ? 'bg-[#5B2E91]/10 text-[#5B2E91]' : 'bg-[#B59CF7]/15 text-[#B59CF7]',
                      },
                      {
                        id: 'polls' as const,
                        label: 'Polls & Quizzes',
                        subtitle: 'Run quick live votes with participants',
                        icon: <BarChart2 size={17} />,
                        iconBg: isBright ? 'bg-[#5B2E91]/10 text-[#5B2E91]' : 'bg-[#B59CF7]/15 text-[#B59CF7]',
                      },
                      {
                        id: 'canvas' as const,
                        label: 'Canvas Board',
                        subtitle: 'Visual brainstorming board for the session',
                        icon: <LayoutDashboard size={17} />,
                        iconBg: isBright ? 'bg-[#C4B5FD]/25 text-[#5B2E91]' : 'bg-[#C4B5FD]/15 text-[#C4B5FD]',
                      },
                      {
                        id: 'breakout' as const,
                        label: 'Breakout Rooms',
                        subtitle: 'Split attendees into smaller discussion groups',
                        icon: <Radio size={17} />,
                        iconBg: isBright ? 'bg-[#5B2E91]/10 text-[#5B2E91]' : 'bg-[#B59CF7]/15 text-[#B59CF7]',
                      },
                      {
                        id: 'clips' as const,
                        label: 'Clips',
                        subtitle: 'Record short shareable video highlights',
                        icon: <Camera size={17} />,
                        iconBg: isBright ? 'bg-[#E88B84]/20 text-[#BE123C]' : 'bg-[#E88B84]/15 text-[#E88B84]',
                      },
                    ].map((tool) => (
                      <button
                        key={tool.id}
                        type="button"
                        onClick={() => navigateSidebar(tool.id, 'tools')}
                        className={cn(
                          "w-full px-4 py-3.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-colors cursor-pointer group",
                          isBright
                            ? "bg-[#FAF8FD] hover:bg-[#F5F1FC] border-[#EAE5F3]"
                            : "bg-[#25242E] hover:bg-[#2E2D38] border-white/10"
                        )}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <span className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", tool.iconBg)}>
                            {tool.icon}
                          </span>
                          <div className="min-w-0">
                            <span className={cn("text-sm font-medium block leading-snug", isBright ? "text-slate-900" : "text-white")}>
                              {tool.label}
                            </span>
                            <span className={cn("text-xs block leading-snug mt-0.5", isBright ? "text-slate-500" : "text-slate-400")}>
                              {tool.subtitle}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {tool.count !== undefined && (
                            <span className={cn(
                              "text-xs font-mono tabular-nums px-2 py-0.5 rounded-full",
                              isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-white/10 text-[#C4B5FD]"
                            )}>
                              {tool.count}
                            </span>
                          )}
                          <ChevronRight size={16} className={cn("transition-colors", isBright ? "text-slate-400 group-hover:text-slate-600" : "text-slate-500 group-hover:text-slate-300")} />
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {panelTab === 'stage' && (
                  <div className="contents">
                    <StageStudioPanel
                      isBright={isBright}
                      overlay={stageOverlay}
                      roomId={room}
                      presenterName={getDisplayName(localParticipant.identity)}
                      presenterIdentity={localParticipant.identity}
                      onChangeOverlay={updateStageOverlay}
                    />
                  </div>
                )}

                {panelTab === 'qa' && (
                  <div className="flex-1 min-h-0 flex flex-col">
                    <MeetingQA
                      isBright={isBright}
                      roomId={room}
                      userId={user?.uid || localParticipant.identity}
                      userName={getDisplayName(localParticipant.identity)}
                      isHost={isHost}
                      isCoHost={isCoHost}
                      selectedAnswerers={selectedAnswerers}
                      onUpdateAnswerers={async (answerers) => {
                        if (!hasAdminAuthority) return;
                        setSelectedAnswerers(answerers);
                        await updateDoc(doc(db, 'rooms', room), { selectedAnswerers: answerers });
                      }}
                      participants={[
                        { identity: localParticipant.identity, name: getDisplayName(localParticipant.identity) + " (You)" },
                        ...remoteParticipants.map(p => ({ identity: p.identity, name: getDisplayName(p.identity) }))
                      ]}
                    />
                  </div>
                )}

                {panelTab === 'polls' && (
                  <div className="flex-1 min-h-0 flex flex-col">
                    <MeetingPolls
                      isBright={isBright}
                      roomId={room}
                      userId={user?.uid || localParticipant.identity}
                      userName={getDisplayName(localParticipant.identity)}
                      isHost={isHost}
                      isCoHost={isCoHost}
                    />
                  </div>
                )}

                {panelTab === 'canvas' && (
                  <div className={cn("flex-1 min-h-0 flex flex-col p-2", isDarkMobileSheet && "rounded-2xl bg-white text-slate-900")}>
                    <Suspense fallback={staticFallback}>
                      <MeetingCanvas
                        roomId={room}
                        userId={user?.uid || localParticipant.identity}
                        userName={getDisplayName(localParticipant.identity)}
                        compact={true}
                      />
                    </Suspense>
                  </div>
                )}

                {panelTab === 'breakout' && (
                  <div className="flex-1 min-h-0 flex flex-col">
                    <BreakoutRoomControls
                      isBright={isBright}
                      isHost={isHost}
                      isCoHost={isCoHost}
                      isOpen={isBreakoutOpen}
                      rooms={breakoutRooms}
                      currentRoomId={currentBreakoutRoomId}
                      endsAt={breakoutEndsAt}
                      participants={[
                        { identity: localParticipant.identity, name: getDisplayName(localParticipant.identity) + " (You)" },
                        ...remoteParticipants.map(p => ({ identity: p.identity, name: getDisplayName(p.identity) }))
                      ]}
                      onStartBreakoutRooms={async (rooms, durationMinutes) => {
                        if (!isHost) return;
                        const endsAt = Date.now() + durationMinutes * 60 * 1000;
                        setBreakoutRooms(rooms);
                        setBreakoutEndsAt(endsAt);
                        setIsBreakoutOpen(true);
                        await updateDoc(doc(db, 'rooms', room), { breakoutRooms: rooms, isBreakoutOpen: true, breakoutEndsAt: endsAt });
                        setToastMessage(`Breakout rooms opened (${durationMinutes}m)`);
                        setTimeout(() => setToastMessage(null), 2500);
                      }}
                      onUpdateAssignments={async (rooms) => {
                        if (!isHost) return;
                        setBreakoutRooms(rooms);
                        await updateDoc(doc(db, 'rooms', room), { breakoutRooms: rooms });
                      }}
                      onCloseBreakoutRooms={async () => {
                        if (!isHost) return;
                        setIsBreakoutOpen(false);
                        setBreakoutEndsAt(null);
                        setCurrentBreakoutRoomId(null);
                        await updateDoc(doc(db, 'rooms', room), { isBreakoutOpen: false, breakoutEndsAt: null });
                        setToastMessage("All breakout rooms closed");
                        setTimeout(() => setToastMessage(null), 2500);
                      }}
                      onJoinRoom={(targetRoomId) => {
                        setCurrentBreakoutRoomId(targetRoomId);
                        const targetName = targetRoomId
                          ? (breakoutRooms.find(r => r.id === targetRoomId)?.name || 'Breakout Room')
                          : 'Main Room';
                        setToastMessage(`Moved to ${targetName}`);
                        setTimeout(() => setToastMessage(null), 2500);
                      }}
                      onBroadcastMessage={async (msg) => {
                        if (!isHost && !isCoHost) return;
                        setBroadcastBanner(msg);
                        await updateDoc(doc(db, 'rooms', room), { broadcastBanner: msg });
                        setToastMessage("Broadcast sent to all rooms");
                        setTimeout(() => setToastMessage(null), 2500);
                      }}
                    />
                  </div>
                )}

                {panelTab === 'clips' && (
                  <div className={cn("flex-1 min-h-0 overflow-y-auto p-3 custom-scroll", isDarkMobileSheet && "rounded-2xl bg-white text-slate-900")}>
                    <Suspense fallback={staticFallback}>
                      <ClipsBasic
                        userId={user?.uid || localParticipant.identity}
                        userName={getDisplayName(localParticipant.identity)}
                        onClose={() => navigateSidebar(null, null)}
                      />
                    </Suspense>
                  </div>
                )}

                {panelTab === 'info' && (
                  <div className="space-y-6">
                    <div className={cn(
                      "p-5 rounded-2xl border space-y-4",
                      isDarkMobileSheet ? "bg-[#25242E] border-white/10" : "bg-[#FAF8FD] border-[#EAE5F3]"
                    )}>
                      <p className={cn(
                        "text-xs font-semibold uppercase tracking-wider",
                        isDarkMobileSheet ? "text-slate-400" : "text-slate-600"
                      )}>
                        Joining info
                      </p>
                      <div className={cn(
                        "p-4 rounded-xl break-all text-sm font-mono leading-relaxed border",
                        isDarkMobileSheet ? "bg-[#15141A] border-white/8 text-slate-200" : "bg-white border-[#EAE5F3] text-slate-700"
                      )}>
                        {window.location.href}
                      </div>
                      <button 
                        onClick={handleCopy} 
                        className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-full bg-[#5B2E91] hover:bg-[#4B247A] text-white transition-all text-sm font-medium cursor-pointer active:scale-[0.98]"
                      >
                        {copied ? <Check size={16} /> : <Copy size={16} />}
                        <span>{copied ? 'Copied to Clipboard' : 'Copy Joining Link'}</span>
                      </button>
                    </div>
                  </div>
                )}
                {(panelTab === 'participants' || panelTab === 'users') && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between px-1">
                      <span className={cn("text-xs font-medium", isDarkMobileSheet ? "text-slate-400" : "text-slate-500")}>
                        In Call ({remoteParticipants.length + 1})
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={handleCopy}
                          className={cn(
                            "inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                            isDarkMobileSheet ? "text-slate-300 hover:text-white" : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          {copied ? <Check size={13} className={isDarkMobileSheet ? "text-[#7ED2B8]" : "text-[#5B2E91]"} /> : <Copy size={13} />}
                          <span>{copied ? 'Copied' : 'Copy link'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openParticipantPortfolio(localParticipant, 'participants')}
                          className={cn(
                            "inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                            isDarkMobileSheet ? "text-[#B59CF7] hover:text-[#C4B5FD]" : "text-[#5B2E91] hover:text-[#4B247A]"
                          )}
                        >
                          <UserIcon size={13} />
                          <span>My Profile</span>
                        </button>
                      </div>
                    </div>
                    <div className="space-y-2 overflow-hidden">
                      <ParticipantItem 
                        isBright={isBright}
                        participant={localParticipant} 
                        isLocal
                        displayName={getDisplayName(localParticipant.identity)}
                        isHostRole={isHost}
                        isCoHostRole={isCoHost}
                        isPinned={pinnedIdentities.has(`${localParticipant.identity}::${Track.Source.Camera}`) || pinnedIdentities.has(localParticipant.identity)}
                        isPinnedForAll={isKeyPinnedForAll(`${localParticipant.identity}::${Track.Source.Camera}`, localParticipant.identity)}
                        canPinForAll={hasAdminAuthority}
                        onTogglePin={() => togglePin(`${localParticipant.identity}::${Track.Source.Camera}`)}
                        onTogglePinForAll={hasAdminAuthority ? () => void togglePinForEveryone(`${localParticipant.identity}::${Track.Source.Camera}`, localParticipant.identity, getDisplayName(localParticipant.identity)) : undefined}
                        onOpenPortfolio={() => openParticipantPortfolio(localParticipant, 'participants')}
                      />
                      {remoteParticipants.map(p => {
                        let pMeta: any = {};
                        try { pMeta = JSON.parse(p.metadata || '{}'); } catch {}
                        const pBase = p.identity.split('#')[0];
                        const pIsHost =
                          pMeta.isHost === true ||
                          (!!roomHostIdentity && (p.identity === roomHostIdentity || pBase === roomHostIdentity.split('#')[0]));
                        const pIsCoHost =
                          !pIsHost && (coHosts.includes(p.identity) || coHosts.includes(pBase));
                        const camKey = `${p.identity}::${Track.Source.Camera}`;

                        return (
                          <ParticipantItem 
                            key={p.sid} 
                            isBright={isBright}
                            participant={p}
                            displayName={getDisplayName(p.identity)}
                            isHostRole={pIsHost}
                            isCoHostRole={pIsCoHost}
                            isPinned={pinnedIdentities.has(camKey) || pinnedIdentities.has(p.identity)}
                            isPinnedForAll={isKeyPinnedForAll(camKey, p.identity)}
                            canPinForAll={hasAdminAuthority}
                            onTogglePin={() => togglePin(camKey)}
                            onTogglePinForAll={hasAdminAuthority ? () => void togglePinForEveryone(camKey, p.identity, getDisplayName(p.identity)) : undefined}
                            onOpenPortfolio={() => openParticipantPortfolio(p, 'participants')}
                            onSendFile={(identity: string) => openSendFileFor(identity)}
                            canHostMute={hasAdminAuthority}
                            onHostMuteToggle={(shouldMute: boolean) => void handleHostSetParticipantMuted(p.identity, shouldMute)}
                          />
                        );
                      })}
                    </div>
                    {!isHost && (
                      <button
                        type="button"
                        onClick={() => setIsHostKeyModalOpen(true)}
                        className={cn(
                          "w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-full text-sm font-medium border transition-colors whitespace-nowrap truncate cursor-pointer",
                          isDarkMobileSheet
                            ? "bg-[#25242E] hover:bg-[#2E2D38] border-white/10 text-white"
                            : "bg-[#FAF8FD] hover:bg-[#F5F1FC] border-[#EAE5F3] text-slate-800"
                        )}
                      >
                        <Key size={15} className={isDarkMobileSheet ? "text-[#B59CF7] shrink-0" : "text-[#5B2E91] shrink-0"} />
                        <span>Claim Host Role</span>
                      </button>
                    )}
                  </div>
                )}
                {panelTab === 'chat' && (
                  <div className="flex flex-col h-full">
                    {/* Toggle: Messages / Shared Files */}
                    <div className={cn(
                      "grid grid-cols-2 gap-1 mb-3 p-1 rounded-xl shrink-0",
                      isDarkMobileSheet ? "bg-white/[0.06]" : "bg-stone-100/90"
                    )}>
                      <button
                        type="button"
                        onClick={() => setChatSubTab('messages')}
                        className={cn(
                          "py-1.5 text-[13px] font-medium rounded-lg transition-colors duration-150 cursor-pointer whitespace-nowrap",
                          isDarkMobileSheet
                            ? (chatSubTab === 'messages' ? "bg-white/[0.12] text-white" : "text-white/55 hover:text-white")
                            : (chatSubTab === 'messages' ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-900")
                        )}
                      >
                        Messages
                      </button>
                      <button
                        type="button"
                        onClick={() => setChatSubTab('files')}
                        className={cn(
                          "py-1.5 text-[13px] font-medium rounded-lg transition-colors duration-150 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap",
                          isDarkMobileSheet
                            ? (chatSubTab === 'files' ? "bg-white/[0.12] text-white" : "text-white/55 hover:text-white")
                            : (chatSubTab === 'files' ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-900")
                        )}
                      >
                        <span>Files</span>
                        {sharedFiles.length > 0 && (
                          <span className={cn("text-[11px] font-normal tabular-nums", isDarkMobileSheet ? "text-white/50" : "text-slate-400")}>
                            {sharedFiles.length}
                          </span>
                        )}
                      </button>
                    </div>

                    {chatSubTab === 'files' ? (
                      <FilesPanel 
                        files={sharedFiles} 
                        dark={isDarkMobileSheet}
                        onCancelFile={handleCancelFileTransfer}
                        onOpenSendDialog={() => openSendFileFor()} 
                      />
                    ) : (
                      <>
                        {/* Custom Multi-Tab Chat Bar */}
                        <div className={cn(
                          "flex items-center gap-1.5 pb-2.5 mb-2.5 border-b overflow-x-auto no-scrollbar shrink-0",
                          isDarkMobileSheet ? "border-white/[0.06]" : "border-neutral-100"
                        )}>
                          {chatTabs.map((tab) => {
                            const active = activeChatTabId === tab.id;
                            return (
                              <div
                                key={tab.id}
                                className={cn(
                                  "inline-flex items-center rounded-full transition-colors duration-150 shrink-0",
                                  isDarkMobileSheet
                                    ? (active ? "bg-[#5B2E91] text-white" : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12] hover:text-white")
                                    : (active ? "bg-[#5B2E91] text-white" : "bg-stone-100 text-slate-600 hover:bg-stone-200/70 hover:text-slate-900")
                                )}
                              >
                                <button
                                  type="button"
                                  onClick={() => setActiveChatTabId(tab.id)}
                                  className="px-3 py-1 text-[12px] font-medium cursor-pointer whitespace-nowrap"
                                >
                                  {tab.name}
                                </button>
                                {tab.id !== 'general' && (
                                  <button
                                    type="button"
                                    title="Close tab"
                                    onClick={() => {
                                      setChatTabs((prev) => prev.filter((t) => t.id !== tab.id));
                                      if (activeChatTabId === tab.id) setActiveChatTabId('general');
                                      safeSendData(sendMultiChatData, { type: 'close-tab', tabId: tab.id }, true);
                                      deleteDoc(doc(db, 'rooms', room, 'chatTabs', tab.id)).catch(() => {});
                                    }}
                                    className={cn(
                                      "pr-2 py-1 cursor-pointer transition-colors",
                                      active
                                        ? "text-white/75 hover:text-white"
                                        : isDarkMobileSheet
                                          ? "text-white/50 hover:text-white"
                                          : "text-slate-400 hover:text-slate-700"
                                    )}
                                  >
                                    <X size={12} />
                                  </button>
                                )}
                              </div>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => setIsAddingChatTab((prev) => !prev)}
                            title="New chat tab"
                            className={cn(
                              "w-7 h-7 rounded-full flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0",
                              isDarkMobileSheet
                                ? "bg-white/[0.07] hover:bg-white/[0.14] text-white/75 hover:text-white"
                                : "bg-stone-100 hover:bg-stone-200/70 text-slate-500 hover:text-slate-900"
                            )}
                          >
                            <Plus size={14} />
                          </button>
                        </div>

                        {isAddingChatTab && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              const clean = newChatTabName.trim();
                              if (!clean) return;
                              const newTab: ChatTabItem = {
                                id: `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
                                name: clean.slice(0, 24),
                                createdBy: getDisplayName(localParticipant.identity),
                                createdAt: Date.now(),
                              };
                              setChatTabs((prev) => [...prev, newTab]);
                              setActiveChatTabId(newTab.id);
                              setNewChatTabName('');
                              setIsAddingChatTab(false);
                              safeSendData(sendMultiChatData, { type: 'create-tab', tab: newTab }, true);
                              setDoc(doc(db, 'rooms', room, 'chatTabs', newTab.id), newTab).catch(() => {});
                            }}
                            className="flex items-center gap-1.5 mb-3 shrink-0"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={newChatTabName}
                              onChange={(e) => setNewChatTabName(e.target.value)}
                              placeholder="Tab name (e.g. Q&A, Links)..."
                              className={cn(
                                "flex-1 px-3 py-2 text-[13px] rounded-xl outline-none transition-colors border",
                                isDarkMobileSheet
                                  ? "bg-[#15141A] border-white/10 focus:border-[#B59CF7]/50 text-white placeholder:text-slate-500"
                                  : "bg-[#FAF8FD] border-[#EAE5F3] focus:bg-white focus:border-[#5B2E91]/40 text-slate-900"
                              )}
                            />
                            <button
                              type="submit"
                              className="px-4 py-2 text-[13px] font-medium rounded-full cursor-pointer whitespace-nowrap bg-[#5B2E91] hover:bg-[#4B247A] text-white"
                            >
                              Add
                            </button>
                          </form>
                        )}

                        <div className={cn("flex-1 space-y-3 mb-4 overflow-y-auto pr-1 select-text", isDarkMobileSheet ? "no-scrollbar" : "custom-scroll")}>
                          {(() => {
                            const persistedGeneral = customTabMessages.filter(
                              (m) => !m.tabId || m.tabId === 'general'
                            );
                            const liveOnlyGeneral: ExtendedChatMessage[] = chatMessages
                              .map((m, idx) => ({
                                id: `lk_${m.timestamp}_${idx}`,
                                tabId: 'general',
                                senderIdentity: m.from?.identity,
                                senderName: m.from?.identity === localParticipant.identity ? 'You' : getDisplayName(m.from?.identity),
                                text: m.message,
                                timestamp: m.timestamp,
                                isSystem: false,
                              }))
                              .filter(
                                (lm) =>
                                  !persistedGeneral.some(
                                    (pm) =>
                                      !pm.isSystem &&
                                      pm.text === lm.text &&
                                      pm.senderIdentity === lm.senderIdentity &&
                                      Math.abs((pm.timestamp || 0) - (lm.timestamp || 0)) < 15000
                                  )
                              );
                            const items: ExtendedChatMessage[] =
                              activeChatTabId === 'general'
                                ? [
                                    ...persistedGeneral,
                                    ...liveOnlyGeneral,
                                    ...activityLogs,
                                  ].sort((a, b) => a.timestamp - b.timestamp)
                                : customTabMessages.filter((m) => m.tabId === activeChatTabId);

                            if (items.length === 0) {
                              return (
                                <div className={cn(
                                  "h-full flex flex-col items-center justify-center text-center p-8 space-y-3",
                                  isDarkMobileSheet ? "text-white/45" : "text-slate-400"
                                )}>
                                  <MessageSquare size={28} />
                                  <p className="text-[13px]">
                                    {activeChatTabId === 'general'
                                      ? 'No messages yet. Activity logs and messages appear here.'
                                      : `No messages in ${chatTabs.find((t) => t.id === activeChatTabId)?.name || 'this tab'} yet.`}
                                  </p>
                                </div>
                              );
                            }

                            return items.map((item) => {
                              if (item.isSystem) {
                                return (
                                  <p
                                    key={item.id}
                                    className={cn(
                                      "text-xs text-center py-0.5 select-text cursor-text",
                                      isDarkMobileSheet ? "text-white/45" : "text-slate-400"
                                    )}
                                  >
                                    {item.text} · {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                  </p>
                                );
                              }
                              return (
                                <div key={item.id} className="group flex flex-col select-text">
                                  <div className="flex items-center justify-between gap-2 mb-1">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className={cn(
                                        "text-[13px] font-medium truncate",
                                        isDarkMobileSheet ? "text-white" : "text-slate-900"
                                      )}>
                                        {item.senderIdentity === localParticipant.identity ? 'You' : item.senderName}
                                      </span>
                                      <span className={cn(
                                        "text-[11px] shrink-0",
                                        isDarkMobileSheet ? "text-white/45" : "text-slate-400"
                                      )}>
                                        {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                    </div>
                                    <div className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity duration-150 shrink-0">
                                      <CopyMessageButton text={item.text} isDark={isDarkMobileSheet} />
                                    </div>
                                  </div>
                                  <ChatMessageContent text={item.text} isDark={isDarkMobileSheet} />
                                </div>
                              );
                            });
                          })()}
                          <div ref={chatEndRef} />
                        </div>
                        {!allowChat && !hasAdminAuthority ? (
                          <div className={cn(
                            "px-4 py-3 rounded-xl text-[13px] text-center shrink-0",
                            isDarkMobileSheet ? "bg-white/[0.08] text-white/60" : "bg-stone-100 text-slate-500"
                          )}>
                            Chat has been disabled by the host.
                          </div>
                        ) : (
                          <form 
                            onSubmit={(e) => { 
                              e.preventDefault(); 
                              if (!allowChat && !hasAdminAuthority) return;
                              const trimmed = chatInput.trim();
                              if (!trimmed) return;
                              if (activeChatTabId === 'general') {
                                const msgObj: ExtendedChatMessage = {
                                  id: `gm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                                  tabId: 'general',
                                  senderIdentity: localParticipant.identity,
                                  senderName: getDisplayName(localParticipant.identity),
                                  text: trimmed.slice(0, 4000),
                                  timestamp: Date.now(),
                                  isSystem: false,
                                };
                                setCustomTabMessages((prev) => [...prev, msgObj]);
                                sendChat(trimmed);
                                if (room) {
                                  setDoc(doc(db, 'rooms', room, 'chatMessages', msgObj.id), msgObj).catch(() => {});
                                }
                              } else {
                                const msgObj: ExtendedChatMessage = {
                                  id: `cm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                                  tabId: activeChatTabId,
                                  senderIdentity: localParticipant.identity,
                                  senderName: getDisplayName(localParticipant.identity),
                                  text: trimmed.slice(0, 4000),
                                  timestamp: Date.now(),
                                };
                                setCustomTabMessages((prev) => [...prev, msgObj]);
                                safeSendData(sendMultiChatData, { type: 'tab-message', msg: msgObj }, true);
                                if (room) {
                                  setDoc(doc(db, 'rooms', room, 'chatMessages', msgObj.id), msgObj).catch(() => {});
                                }
                              }
                              setChatInput(""); 
                            }}
                            className={cn(
                              "flex gap-1.5 items-center px-2.5 py-1.5 transition-colors duration-150 shrink-0 rounded-2xl border",
                              isDarkMobileSheet
                                ? "bg-white/[0.05] border-white/10 focus-within:bg-white/[0.08] focus-within:border-white/25"
                                : "bg-[#FBFBFA] border-neutral-200/80 focus-within:bg-white focus-within:border-slate-400/70"
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => openSendFileFor()}
                              title="Send file in call"
                              className={cn(
                                "w-8 h-8 rounded-xl flex items-center justify-center transition-colors duration-150 shrink-0 cursor-pointer",
                                isDarkMobileSheet
                                  ? "text-white/60 hover:text-white hover:bg-white/10"
                                  : "text-slate-400 hover:text-slate-800 hover:bg-stone-100"
                              )}
                            >
                              <Paperclip size={16} />
                            </button>
                            <input 
                              type="text" 
                              placeholder={`Message ${chatTabs.find((t) => t.id === activeChatTabId)?.name || 'chat'}...`}
                              className={cn(
                                "bg-transparent outline-none flex-1 text-[13px] h-9 min-w-0",
                                isDarkMobileSheet
                                  ? "text-white placeholder:text-white/40"
                                  : "text-slate-900 placeholder:text-slate-400"
                              )}
                              value={chatInput}
                              onChange={(e) => setChatInput(e.target.value)}
                            />
                            <button 
                              type="submit" 
                              disabled={!chatInput.trim()} 
                              className={cn(
                                "w-8 h-8 rounded-xl flex items-center justify-center transition-colors duration-150 disabled:opacity-30 shrink-0 cursor-pointer",
                                isDarkMobileSheet
                                  ? "text-white hover:bg-white/10"
                                  : "text-slate-800 hover:bg-stone-100"
                              )}
                            >
                              <Send size={15} />
                            </button>
                          </form>
                        )}
                      </>
                    )}
                  </div>
                )}
                {panelTab === 'files' && (
                  <FilesPanel 
                    files={sharedFiles} 
                    dark={isDarkMobileSheet}
                    onCancelFile={handleCancelFileTransfer}
                    onOpenSendDialog={() => openSendFileFor()} 
                  />
                )}
                {panelTab === 'waiting' && (
                  <div className="space-y-5">
                    {hasAdminAuthority && (
                      <div className={cn(
                        "flex items-center justify-between gap-3 p-3.5 rounded-2xl border",
                        isDarkMobileSheet ? "bg-[#25242E] border-white/10" : "bg-[#FAF8FD] border-[#EAE5F3]"
                      )}>
                        <div className="min-w-0">
                          <p className={cn("text-xs font-medium", isDarkMobileSheet ? "text-white" : "text-slate-900")}>Require approval to join</p>
                          <p className={cn("text-[11px] mt-0.5", isDarkMobileSheet ? "text-slate-400" : "text-slate-500")}>
                            {lobbyEnabled ? 'Guests wait for you to admit them' : 'Everyone can join freely'}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={lobbyEnabled}
                          onClick={async () => {
                            const next = !lobbyEnabled;
                            setLobbyEnabled(next);
                            await setDoc(doc(db, 'rooms', room), { lobby: next }, { merge: true });
                            if (!next) await admitAllUsers();
                            setToastMessage(next ? 'Waiting room enabled' : 'Waiting room disabled — everyone can join freely');
                            setTimeout(() => setToastMessage(null), 2500);
                          }}
                          className={cn(
                            "w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer p-0.5",
                            lobbyEnabled ? "bg-[#5B2E91]" : (isDarkMobileSheet ? "bg-white/15" : "bg-neutral-300")
                          )}
                        >
                          <span className={cn("w-5 h-5 bg-white rounded-full transition-transform shadow-xs block", lobbyEnabled ? "translate-x-5" : "translate-x-0")} />
                        </button>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className={cn("text-xs font-medium uppercase tracking-wider", isDarkMobileSheet ? "text-slate-300" : "text-slate-700")}>Waiting Room</p>
                        <p className={cn("text-xs", isDarkMobileSheet ? "text-slate-400" : "text-slate-500")}>{pendingParticipants.length} participant(s) waiting</p>
                      </div>
                      {pendingParticipants.length > 1 && (
                        <button
                          type="button"
                          onClick={admitAllUsers}
                          className="px-3 py-1.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full transition-colors whitespace-nowrap truncate cursor-pointer"
                        >
                          Admit All
                        </button>
                      )}
                    </div>
                    {pendingParticipants.length === 0 ? (
                      <div className="text-center py-12 space-y-3">
                        <div className={cn(
                          "w-14 h-14 rounded-2xl flex items-center justify-center mx-auto",
                          isDarkMobileSheet ? "bg-[#25242E] text-[#B59CF7]" : "bg-[#FAF8FD] text-[#5B2E91]"
                        )}>
                          <Users size={24} />
                        </div>
                        <p className={cn("text-sm font-normal", isDarkMobileSheet ? "text-slate-400" : "text-slate-500")}>No one is waiting in the lobby.</p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {pendingParticipants.map(p => (
                          <div key={p.sid} className={cn(
                            "flex items-center justify-between p-3 rounded-2xl border transition-colors gap-2",
                            isDarkMobileSheet ? "bg-[#25242E] border-white/10" : "bg-[#FAF8FD] border-[#EAE5F3]"
                          )}>
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={cn(
                                "w-9 h-9 rounded-full flex items-center justify-center font-medium text-xs shrink-0",
                                isDarkMobileSheet ? "bg-[#5B2E91]/30 text-[#C4B5FD]" : "bg-[#EFEAF9] text-[#5B2E91]"
                              )}>
                                {p.identity.charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <span className={cn("text-sm font-medium block truncate", isDarkMobileSheet ? "text-white" : "text-slate-900")}>{p.identity.split('#')[0]}</span>
                                <span className={cn("text-xs block", isDarkMobileSheet ? "text-slate-400" : "text-slate-500")}>Waiting for approval</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button 
                                type="button"
                                onClick={() => admitUser(p)}
                                className="px-3 py-1.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full transition-colors whitespace-nowrap truncate cursor-pointer"
                              >
                                Admit
                              </button>
                              <button 
                                type="button"
                                onClick={() => declineUser({ sid: p.sid, identity: p.identity })}
                                className={cn(
                                  "px-3 py-1.5 text-xs font-medium rounded-full transition-colors whitespace-nowrap truncate cursor-pointer",
                                  isDarkMobileSheet ? "bg-white/10 hover:bg-white/15 text-slate-200" : "bg-white hover:bg-stone-100 border border-[#EAE5F3] text-slate-700"
                                )}
                              >
                                Decline
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {panelTab === 'notes' && (
                  <div className="contents">
                    <NotesPanel 
                      isBright={isBright}
                      user={user} 
                      navigate={navigate} 
                      roomId={room}
                      initialPanelTab={notesPanelTab}
                      panelTabNonce={notesPanelTabNonce}
                      onPanelTabChange={setNotesPanelTab}
                      mySpeakerName={getMySpeakerName()}
                      resolveSpeakerName={getDisplayName}
                      autoSaveTranscript={autoSaveTranscript}
                      setAutoSaveTranscript={setAutoSaveTranscript}
                      liveTranscriptions={transcriptions}
                      liveInterim={localTranscript}
                      onFlushTranscript={flushTranscriptBeforeExit}
                      isAiSummarizing={isAiSummarizing}
                      aiSummaryStatus={aiSummaryStatus}
                      aiPaused={Boolean(activeAiModel?.disabled)}
                      aiModels={aiModels}
                      selectedAiModel={selectedAiModel}
                      onSelectAiModel={setSelectedAiModel}
                      activeAiModel={activeAiModel}
                      lastAiSyncedAt={lastAiSyncedAt}
                      generatedAiNote={generatedAiNote}
                      onUpdateGeneratedAiNote={(val: string) => {
                        setGeneratedAiNote(val);
                        try {
                          if (room) localStorage.setItem(`forum_guest_ai_notes_${room}`, val);
                        } catch {}
                      }}
                      onSaveAiNoteToCloud={() => void persistAiNoteToFirestore(generatedAiNote)}
                      onGenerateAiNote={(ft) => void generateAiMeetingSummary(ft)}
                    />
                  </div>
                )}
                {panelTab === 'whiteboard' && (
                  <div className="flex-1 flex flex-col min-h-0 bg-white p-0">
                    <Suspense fallback={staticFallback}>
                      <Whiteboard 
                        meetingId={room}
                        meetingTitle={meetingDetails?.title || `Meeting ${room}`}
                        isHost={isHost}
                        hostId={roomHostId || meetingDetails?.hostId}
                        hostName={roomHostName || meetingDetails?.hostName}
                        whiteboardSavePolicy={whiteboardSavePolicy}
                        remoteParticipants={remoteParticipants}
                        localParticipant={localParticipant}
                        user={user}
                        onBroadcast={handleBroadcastWorkspace}
                        incomingBroadcast={workspaceIncomingMsg}
                        onBack={previousSidebarTab ? () => {
                          setActiveTab(previousSidebarTab as any);
                          setPreviousSidebarTab(null);
                          setIsWorkspaceMaximized(false);
                        } : undefined}
                      onClose={() => { setActiveTab(null); setPreviousSidebarTab(null); setIsWorkspaceMaximized(false); }}
                      isMaximized={isWorkspaceMaximized}
                      onToggleMaximize={() => setIsWorkspaceMaximized(!isWorkspaceMaximized)}
                    />
                    </Suspense>
                  </div>
                )}
            </>
          );

          return (
            <>
              <AnimatePresence mode="wait">
                {activeTab && activeTab !== 'settings' && (
                  <motion.div
                    key="sidebar"
                    initial={{ x: '100%', opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    exit={{ x: '100%', opacity: 0 }}
                    transition={{ type: 'spring', damping: 25, stiffness: 200 }}
                    style={
                      !isPortraitMobile && !(isWorkspaceMaximized && activeTab === 'whiteboard') && isSidebarOpenOnDesktop
                        ? { width: sidebarWidthStyle }
                        : undefined
                    }
                    className={cn(
                      isPortraitMobile
                        ? cn("fixed inset-0 z-[100] overflow-hidden flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]", isBright ? "bg-white" : "bg-[#13111C]")
                        : isWorkspaceMaximized && activeTab === 'whiteboard'
                          ? cn("fixed inset-0 z-[110] p-2 sm:p-3 overflow-hidden flex flex-col transition-all duration-300", isBright ? "bg-[#FBFBFA]" : "bg-[#13111C]")
                          : "fixed top-0 right-0 bottom-0 z-[80] p-2.5 sm:p-3 overflow-hidden flex flex-col transition-all duration-300 bg-transparent pointer-events-none",
                      !(isWorkspaceMaximized && activeTab === 'whiteboard') && !isSidebarOpenOnDesktop && (
                        activeTab === 'whiteboard'
                          ? (isPortraitMobile ? "w-full" : "w-full md:w-[56vw]")
                          : activeTab === 'stage'
                            ? (isPortraitMobile ? "w-full" : "w-full md:w-[480px]")
                            : (isPortraitMobile ? "w-full" : "w-full md:w-[380px]")
                      )
                    )}
                  >
                    <div
                      className={cn(
                        "w-full h-full overflow-hidden flex flex-col pointer-events-auto",
                        isBright ? "bg-white text-slate-900" : (activeTab === 'whiteboard' || activeTab === 'portfolio' ? "bg-white text-slate-900" : "bg-[#1C1D22] text-white"),
                        !isPortraitMobile && (
                          isBright
                            ? "rounded-2xl border border-neutral-200/80 shadow-[0_12px_36px_rgba(15,23,42,0.08)]"
                            : "rounded-2xl border border-white/10 shadow-2xl"
                        )
                      )}
                    >
                      {activeTab !== 'whiteboard' && activeTab !== 'portfolio' && (
                        <div className={cn("sticky top-0 z-10 border-b", isBright ? "bg-white border-neutral-100" : "bg-[#1C1D22] border-white/[0.06]")}>
                          <div className="flex items-center justify-between px-5 py-3.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {previousSidebarTab && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveTab(previousSidebarTab as any);
                                    setPreviousSidebarTab(null);
                                  }}
                                  className={cn(
                                    "p-1.5 -ml-1.5 rounded-xl transition-colors cursor-pointer shrink-0",
                                    isBright ? "hover:bg-[#F5F1FC] text-slate-600 hover:text-slate-900" : "hover:bg-white/10 text-slate-400 hover:text-white"
                                  )}
                                  title="Back"
                                >
                                  <ChevronLeft size={19} />
                                </button>
                              )}
                              <h2 className={cn("font-serif text-lg font-semibold flex items-center gap-2.5 truncate", isBright ? "text-slate-900" : "text-white")}>
                                {!previousSidebarTab && (
                                  <>
                                    {activeTab === 'info' && <Info size={18} className="text-[#8AB4F8] shrink-0" />}
                                    {(activeTab === 'participants' || activeTab === 'users') && <Users size={18} className="text-[#8AB4F8] shrink-0" />}
                                    {activeTab === 'chat' && <MessageSquare size={18} className="text-[#C4B5FD] shrink-0" />}
                                    {activeTab === 'waiting' && <ShieldCheck size={18} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
                                    {activeTab === 'notes' && <FileText size={18} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
                                    {(activeTab === 'host_controls' || activeTab === 'tools') && <LayoutGrid size={18} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
                                    {activeTab === 'qa' && <HelpCircle size={18} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
                                    {activeTab === 'polls' && <BarChart2 size={18} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
                                    {activeTab === 'canvas' && <LayoutDashboard size={18} className="text-[#C4B5FD] shrink-0" />}
                                    {activeTab === 'breakout' && <Radio size={18} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
                                    {activeTab === 'clips' && <Camera size={18} className="text-[#E88B84] shrink-0" />}
                                    {activeTab === 'stage' && <Layers size={18} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
                                    {activeTab === 'files' && <Paperclip size={18} className="text-[#7ED2B8] shrink-0" />}
                                  </>
                                )}
                                <span className="truncate">{getPanelTitle(activeTab)}</span>
                              </h2>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveTab(null);
                                setPreviousSidebarTab(null);
                              }}
                              className={cn(
                                "p-1.5 rounded-xl transition-colors cursor-pointer shrink-0 flex items-center justify-center",
                                isBright ? "hover:bg-[#F5F1FC] text-slate-400 hover:text-slate-700" : "hover:bg-white/10 text-slate-400 hover:text-white"
                              )}
                              title="Close"
                            >
                              <X size={19} />
                            </button>
                          </div>

                          {hasAdminAuthority && !previousSidebarTab && (activeTab === 'tools' || activeTab === 'host_controls') && (
                            <div className="px-5 pb-3.5">
                              <div className={cn(
                                "grid grid-cols-2 gap-1 p-1 rounded-full",
                                isBright ? "bg-[#F4F2F8]" : "bg-[#15141A]"
                              )}>
                                <button
                                  type="button"
                                  onClick={() => setActiveTab('tools')}
                                  className={cn(
                                    "py-1.5 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap",
                                    activeTab === 'tools'
                                      ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25242E] text-white shadow-xs")
                                      : (isBright ? "text-slate-600 hover:text-slate-900" : "text-slate-400 hover:text-white")
                                  )}
                                >
                                  <LayoutGrid size={13} className="shrink-0" />
                                  <span>Meeting Tools</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setHostControlsInitialSection('home');
                                    setHostControlsSectionNonce((n) => n + 1);
                                    setActiveTab('host_controls');
                                  }}
                                  className={cn(
                                    "py-1.5 px-3 rounded-full text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap",
                                    activeTab === 'host_controls'
                                      ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25242E] text-white shadow-xs")
                                      : (isBright ? "text-slate-600 hover:text-slate-900" : "text-slate-400 hover:text-white")
                                  )}
                                >
                                  <ShieldCheck size={13} className="shrink-0" />
                                  <span>Host Controls</span>
                                  {pendingParticipants.length > 0 && (
                                    <span className="px-1.5 py-0.5 rounded-full bg-[#5B2E91] text-white text-[10px] font-semibold tabular-nums leading-none">
                                      {pendingParticipants.length}
                                    </span>
                                  )}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      <div
                        className={cn(
                          "flex-1 min-h-0 flex flex-col",
                          activeTab === 'whiteboard' || activeTab === 'portfolio'
                            ? "p-0 overflow-hidden bg-white"
                            : cn("overflow-y-auto p-4 sm:p-5 custom-scroll", isBright ? "bg-white text-slate-900" : "bg-[#1C1D22] text-white")
                        )}
                      >
                        {renderSidebarPanelBody(activeTab, !isBright)}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          );
        })()}

      {/* Floating Edge-Clipping Draggable PiP Meeting Card during Workspace Maximize Mode */}
      {isWorkspaceMaximized && (activeSpeakerTrack || visibleTracks[0]) && (() => {
        const workspacePipTrack = activeSpeakerTrack || visibleTracks[0];
        return (
          <DraggableEdgeSnapCard
            boundsMode="viewport"
            padding={16}
            initialCorner="bottom-right"
            className={cn(
              "z-[120] w-60 sm:w-72 aspect-video rounded-2xl overflow-hidden shadow-2xl",
              isBright ? "bg-white" : "bg-[#1C1D22]"
            )}
          >
            <div className="w-full h-full relative">
              <CustomParticipantTile 
                trackRef={workspacePipTrack} 
                raisedHands={raisedHands}
                isPinned={pinnedIdentities.has(workspacePipTrack.participant.identity)}
                mirror={workspacePipTrack.source !== Track.Source.ScreenShare && workspacePipTrack.participant.isLocal && videoMirroring}
                aiVideoFilter={workspacePipTrack.source !== Track.Source.ScreenShare && workspacePipTrack.participant.isLocal ? localAIVideoFilter : undefined}
                showName={false}
                isMiniCard
                isBright={isBright}
              />

              {/* Floating Top Header: Active speaker label & Restore button */}
              <div className="absolute top-2 left-2 right-2 flex items-center justify-between pointer-events-auto">
                <span className={cn(
                  "text-[11px] font-medium px-2.5 py-0.5 rounded-full truncate max-w-[140px]",
                  isBright ? "text-slate-900 bg-white/95 shadow-xs" : "text-white/95 bg-[#1C1D22]/90"
                )}>
                  {workspacePipTrack.participant.identity.split('#')[0]} {workspacePipTrack.participant.isLocal && "(You)"}
                </span>
                <button
                  type="button"
                  data-no-drag="true"
                  onClick={() => setIsWorkspaceMaximized(false)}
                  className={cn(
                    "p-1.5 rounded-full transition-colors cursor-pointer",
                    isBright ? "bg-white/95 hover:bg-white text-slate-700 hover:text-slate-900 shadow-xs" : "bg-[#1C1D22]/90 hover:bg-[#25262C] text-white/85 hover:text-white"
                  )}
                  title="Restore Side-by-Side View"
                >
                  <Minimize2 size={13} />
                </button>
              </div>

              {/* Floating Bottom: Audio & Video Icon Buttons */}
              <div className={cn(
                "absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-2 pointer-events-auto px-2.5 py-1 rounded-full shadow-xl",
                isBright ? "bg-white/95" : "bg-[#1C1D22]/95"
              )}>
                <button
                  type="button"
                  data-no-drag="true"
                  onClick={() => {
                    void toggleMicrophone();
                  }}
                  className={cn(
                    "w-8 h-8 rounded-xl flex items-center justify-center transition-colors cursor-pointer",
                    localParticipant.isMicrophoneEnabled
                      ? (isBright ? "bg-stone-100 text-slate-800 hover:bg-stone-200" : "bg-white/15 text-white hover:bg-white/25")
                      : "bg-red-500/90 text-white hover:bg-red-600"
                  )}
                  title={localParticipant.isMicrophoneEnabled ? "Mute Microphone" : "Unmute Microphone"}
                >
                  {localParticipant.isMicrophoneEnabled ? <Mic size={14} /> : <MicOff size={14} />}
                </button>

                <button
                  type="button"
                  data-no-drag="true"
                  onClick={async () => {
                    try {
                      const target = !localParticipant.isCameraEnabled;
                      setIsCamEnabled(target);
                      await localParticipant.setCameraEnabled(target, target ? {
                        ...(selectedVideoId && selectedVideoId !== 'default' ? { deviceId: selectedVideoId } : {}),
                        facingMode,
                        resolution: getCameraVideoPreset(selectedResolution, streamProfile === 'high'),
                      } : undefined);
                    } catch (err) {}
                  }}
                  className={cn(
                    "w-8 h-8 rounded-xl flex items-center justify-center transition-colors cursor-pointer",
                    localParticipant.isCameraEnabled
                      ? (isBright ? "bg-stone-100 text-slate-800 hover:bg-stone-200" : "bg-white/15 text-white hover:bg-white/25")
                      : "bg-red-500/90 text-white hover:bg-red-600"
                  )}
                  title={localParticipant.isCameraEnabled ? "Turn Off Camera" : "Turn On Camera"}
                >
                  {localParticipant.isCameraEnabled ? <VideoIcon size={14} /> : <VideoOff size={14} />}
                </button>
              </div>
            </div>
          </DraggableEdgeSnapCard>
        );
      })()}

        {/* Settings Central Modal with Full Mobile Optimization, Category Navigation & Custom Dropdowns */}
        <Suspense fallback={null}>
          <SettingsModal
          isOpen={activeTab === 'settings'}
          onClose={() => setActiveTab(null)}
          isMobile={isMobile}
          initialCategory={settingsCategory}
          localParticipant={localParticipant}
          audioDevices={audioDevices as any}
          speakerDevices={speakerDevices as any}
          videoDevices={videoDevices as any}
          selectedAudioId={selectedAudioId}
          setSelectedAudioId={setSelectedAudioId}
          selectedSpeakerId={selectedSpeakerId}
          setSelectedSpeakerId={setSelectedSpeakerId}
          selectedVideoId={selectedVideoId}
          setSelectedVideoId={setSelectedVideoId}
          noiseCancellation={noiseCancellation}
          setNoiseCancellation={setNoiseCancellation}
          echoCancellation={echoCancellation}
          setEchoCancellation={setEchoCancellation}
          audioSoundMode={audioSoundMode}
          setAudioSoundMode={setAudioSoundMode}
          ultraCleanAudio={ultraCleanAudio}
          setUltraCleanAudio={handleToggleUltraCleanAudio}
          performanceAudioOptions={performanceAudioOptions}
          setPerformanceAudioOptions={setPerformanceAudioOptions}
          aiDenoise={aiDenoise}
          setAiDenoise={setAiDenoise}
          hvacFilter={hvacFilter}
          setHvacFilter={setHvacFilter}
          vocalCompressor={vocalCompressor}
          setVocalCompressor={setVocalCompressor}
          videoMirroring={videoMirroring}
          setVideoMirroring={updateVideoMirroring}
          aiVideoOptions={aiVideoOptions}
          setAiVideoOptions={setAiVideoOptions}
          onFlipCamera={handleFlipCamera}
          facingMode={facingMode}
          showClock={showClock}
          setShowClock={setShowClock}
          lobbyEnabled={lobbyEnabled}
          setLobbyEnabled={setLobbyEnabled}
          isHost={isHost}
          room={room}
          isCaptionsEnabled={isCaptionsEnabled}
          setIsCaptionsEnabled={setIsCaptionsEnabled}
          captionLanguage={savedCaptionLanguage}
          onCaptionLanguageChange={handleCaptionLanguageChange}
          autoDownloadTranscript={autoDownloadTranscript}
          setAutoDownloadTranscript={updateAutoDownloadTranscript}
          selectedBg={selectedBg}
          setSelectedBg={setSelectedBg}
          selectedBgImage={selectedBgImage}
          setSelectedBgImage={setSelectedBgImage}
          customBgImage={customBgImage}
          setCustomBgImage={setCustomBgImage}
          bgImages={bgImages}
          activeFeedCount={activeFeedCount}
          feedExports={feedExports}
          streamProfile={streamProfile}
          setStreamProfile={setStreamProfile}
          selectedResolution={selectedResolution}
          setSelectedResolution={setSelectedResolution}
          liveResolution={liveResolution}
          liveFps={liveFps}
          liveBitrate={liveBitrate}
          copyIsolatedFeedLink={copyIsolatedFeedLink}
          copyExportLinkAgain={copyExportLinkAgain}
          revokeExportToken={revokeExportToken}
          copiedExportId={copiedExportId}
          isAppAudioSharing={isAppAudioSharing}
          appAudioLabel={appAudioLabel}
          includeMicWithAppAudio={includeMicWithAppAudio}
          onToggleIncludeMicWithAppAudio={() => setIncludeMicWithAppAudio((prev) => !prev)}
          appAudioVolume={appAudioVolume}
          onChangeAppAudioVolume={setAppAudioVolume}
          onStartAppAudioShare={() => { void startAppAudioShare(); }}
          onStopAppAudioShare={() => { void stopAppAudioShare(); }}
          meetingTheme={meetingTheme}
          onChangeMeetingTheme={onChangeMeetingTheme}
          meetingWaveColor={meetingWaveColor}
          onChangeMeetingWaveColor={onChangeMeetingWaveColor}
          whiteboardSavePolicy={whiteboardSavePolicy}
          onChangeWhiteboardSavePolicy={handleChangeWhiteboardSavePolicy}
        />
        </Suspense>

        {/* Host Action Confirmation Dialog */}
        <AnimatePresence>
          {hostConfirmModal && (
            <div className="fixed inset-0 bg-slate-900/35 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 10 }}
                className={cn(
                  "w-full max-w-sm rounded-3xl shadow-2xl p-6 space-y-4 border",
                  isBright ? "bg-white text-slate-900 border-[#EAE5F3]" : "bg-[#1C1B24] text-white border-white/10"
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className={cn("font-serif text-lg font-semibold", isBright ? "text-slate-900" : "text-white")}>
                    {hostConfirmModal.type === 'end-meeting' ? 'End Meeting for Everyone?' : 'Remove Participant?'}
                  </h3>
                  <button 
                    onClick={() => setHostConfirmModal(null)} 
                    className={cn(
                      "p-1.5 rounded-xl cursor-pointer transition-colors",
                      isBright ? "text-slate-400 hover:text-slate-700 hover:bg-[#F5F1FC]" : "text-slate-400 hover:text-white hover:bg-white/10"
                    )}
                  >
                    <X size={16} />
                  </button>
                </div>
                <p className={cn("text-[13px] leading-relaxed", isBright ? "text-slate-600" : "text-slate-300")}>
                  {hostConfirmModal.type === 'end-meeting'
                    ? 'This will disconnect all participants and wrap up the session.'
                    : `Remove ${hostConfirmModal.name || 'this participant'} from the meeting?`}
                </p>
                <div className="pt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setHostConfirmModal(null)}
                    className={cn(
                      "px-4 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                      isBright ? "bg-[#F5F1FC] hover:bg-[#EAE5F3] text-slate-700" : "bg-[#25242E] hover:bg-[#2E2D38] text-slate-200 border border-white/10"
                    )}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (hostConfirmModal.type === 'remove-participant' && hostConfirmModal.targetIdentity) {
                        safeSendData(sendHostControl, {
                          action: 'remove-participant',
                          targetIdentity: hostConfirmModal.targetIdentity
                        }, true);
                        setToastMessage(`Removed ${hostConfirmModal.name || 'participant'}`);
                        setTimeout(() => setToastMessage(null), 2500);
                      } else if (hostConfirmModal.type === 'end-meeting') {
                        setHostConfirmModal(null);
                        await requestExitWithRecordingGuard(user ? '/dashboard' : '/', true);
                        return;
                      }
                      setHostConfirmModal(null);
                    }}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-medium transition-colors shadow-xs cursor-pointer whitespace-nowrap"
                  >
                    {hostConfirmModal.type === 'end-meeting' ? 'End Meeting' : 'Remove'}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </div>

      {/* Taskbar - Unified Modern Control Dock */}
      <AnimatePresence>
        {!isToolbarCollapsed && !isWorkspaceMaximized && (
          <motion.div 
            initial={isMobileLandscape ? { x: 90, opacity: 0 } : { y: 88, opacity: 0 }}
            animate={isMobileLandscape ? { x: 0, opacity: 1 } : { y: 0, opacity: 1 }}
            exit={isMobileLandscape ? { x: 90, opacity: 0 } : { y: 88, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 350, damping: 30 }}
            style={!isMobileLandscape && isSidebarOpenOnDesktop ? { width: `calc(100% - ${sidebarWidthStyle})`, right: 'auto' } : undefined}
            className={cn(
              "z-[70] transition-[width] duration-200 select-none overflow-visible",
              isMobileLandscape 
                ? "bg-transparent absolute top-0 right-0 bottom-0 w-[70px] sm:w-[80px] flex flex-col items-center justify-between py-2 sm:py-3 px-1.5 overflow-visible" 
                : "bg-transparent absolute bottom-0 left-0 min-h-[72px] sm:h-[80px] md:h-[84px] pb-[env(safe-area-inset-bottom)] flex items-center justify-between gap-2 px-3 sm:px-6 md:px-8",
              !isMobileLandscape && !isSidebarOpenOnDesktop ? "w-full right-0" : ""
            )}
          >
            <>
            {/* Left: Meeting Name / Info or Centering Spacer */}
            {!isMobile && !isMobileLandscape && (
              <div className={cn(
                "items-center justify-start min-w-0 z-10 pointer-events-auto",
                isSidebarOpenOnDesktop
                  ? (activeTab === 'whiteboard' ? "hidden" : "hidden xl:flex flex-1")
                  : "hidden lg:flex flex-1"
              )}>
                {!isSidebarOpenOnDesktop && (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={cn("text-xs font-normal truncate max-w-[180px]", isBright ? "text-slate-600" : "text-slate-400")}>
                      {meetingDetails?.title || room}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className={cn(
                        "w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0",
                        copied
                          ? (isBright ? "text-[#0F766E] bg-[#7ED2B8]/25" : "text-[#7ED2B8] bg-[#7ED2B8]/15")
                          : (isBright ? "text-slate-500 hover:text-slate-900 hover:bg-[#F5F1FC]" : "text-slate-400 hover:text-white hover:bg-white/10")
                      )}
                      title={copied ? "Meeting link copied" : "Copy meeting link"}
                      aria-label="Copy meeting link"
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Main Controls: Clean flex centering without overlapping side buttons */}
            <div 
              className={cn(
                isMobileLandscape 
                  ? "flex flex-col gap-2 sm:gap-2.5 w-full my-auto flex-none items-center justify-center" 
                  : "flex items-center justify-center pointer-events-auto z-20 shrink-0",
                isMobile && !isMobileLandscape ? "flex-1" : ""
              )}
            >
              <div className={cn(
                "flex items-center justify-center pointer-events-auto",
                isMobile && !isMobileLandscape 
                  ? "flex-1 justify-around max-w-md mx-auto px-1" 
                  : isSidebarOpenOnDesktop
                    ? "gap-1.5 sm:gap-2"
                    : "gap-2 md:gap-3"
              )}>
              {/* Mic Control */}
              <div className="relative" data-tour="mic-btn">
                <ControlButton 
                  onClick={() => {
                    if (isAppAudioSharing) {
                      if (isSyntheticMicTrackRef.current) {
                        setIsMicMenuOpen(true);
                        setToastMessage('App audio active — use menu to stop or switch mic');
                        setTimeout(() => setToastMessage(null), 2600);
                        return;
                      }
                      const nextMix = !includeMicWithAppAudio;
                      setIncludeMicWithAppAudio(nextMix);
                      setToastMessage(nextMix ? 'Microphone added to app audio' : 'Microphone muted (app audio still live)');
                      setTimeout(() => setToastMessage(null), 2200);
                      return;
                    }
                    void toggleMicrophone();
                  }}
                  icon={
                    isAppAudioSharing ? (
                      includeMicWithAppAudio ? (
                        <Mic size={isMobile ? 18 : 22} className={isBright ? "text-slate-900" : "text-white"} />
                      ) : (
                        <Music size={isMobile ? 18 : 22} className={isBright ? "text-slate-900" : "text-white"} />
                      )
                    ) : localParticipant.isMicrophoneEnabled ? (
                      <Mic size={isMobile ? 18 : 22} />
                    ) : (
                      <MicOff size={isMobile ? 18 : 22} />
                    )
                  }
                  micVideo={true}
                  enabled={isAppAudioSharing ? true : localParticipant.isMicrophoneEnabled}
                  onDropdownClick={() => setIsMicMenuOpen(!isMicMenuOpen)}
                  hasDropdown={!isMobile}
                  size={isMobile || isSidebarOpenOnDesktop ? "small" : "normal"}
                  isLandscape={isMobileLandscape}
                  isBright={isBright}
                  title={
                    isAppAudioSharing
                      ? includeMicWithAppAudio
                        ? "App audio + Mic live (click to mute mic)"
                        : "Sharing App audio only (click to unmute mic)"
                      : "Microphone (m)"
                  }
                />
                <AnimatePresence>
                  {isMicMenuOpen && !isMobile && (
                    <>
                      <div className="fixed inset-0 z-[110]" onClick={() => setIsMicMenuOpen(false)} />
                      <motion.div
                        initial={{ opacity: 0, scale: 0.96, y: 4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: 4 }}
                        transition={{ duration: 0.14 }}
                        className={cn(
                          "w-[300px] sm:w-[312px] max-w-[calc(100vw-2rem)] rounded-2xl shadow-2xl p-2.5 z-[120] space-y-2.5 overflow-y-auto overscroll-contain custom-scroll",
                          isBright ? "bg-white text-slate-900" : "bg-[#1C1D22] text-white",
                          isMobileLandscape
                            ? "fixed right-[78px] sm:right-[88px] top-1/2 -translate-y-1/2 max-h-[85vh]"
                            : "absolute bottom-full mb-3 left-1/2 -translate-x-1/2 max-h-[min(440px,calc(100dvh-116px))]"
                        )}
                      >
                        <div className="space-y-1">
                          <p className={cn("text-[11px] font-medium px-2", isBright ? "text-slate-500" : "text-slate-400")}>Microphone</p>
                          <div className="max-h-28 overflow-y-auto custom-scroll space-y-0.5">
                            {audioDevices.map(d => {
                              const isSelected = selectedAudioId === d.deviceId;
                              return (
                                <button
                                  key={d.deviceId}
                                  type="button"
                                  onClick={() => { setSelectedAudioId(d.deviceId); setIsMicMenuOpen(false); }}
                                  className={cn(
                                    "w-full text-left px-2 py-1.5 rounded-xl text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer",
                                    isSelected
                                      ? (isBright ? "bg-slate-200/80 text-slate-900 font-medium" : "bg-white/15 text-white font-medium")
                                      : (isBright ? "text-slate-600 hover:bg-slate-100 hover:text-slate-900" : "text-slate-300 hover:bg-[#25262C] hover:text-white")
                                  )}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Mic size={13} className={isSelected ? (isBright ? "text-slate-900 shrink-0" : "text-white shrink-0") : (isBright ? "text-slate-500 shrink-0" : "text-white/70 shrink-0")} />
                                    <span className="truncate">{d.label || `Microphone ${d.deviceId.slice(0, 4)}`}</span>
                                  </div>
                                  {isSelected && <Check size={13} className={isBright ? "text-slate-900 shrink-0" : "text-white shrink-0"} />}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="pt-1.5">
                          {!isAppAudioSharing ? (
                            <button
                              type="button"
                              onClick={() => {
                                setIsMicMenuOpen(false);
                                void startAppAudioShare();
                              }}
                              className={cn(
                                "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer",
                                isBright ? "bg-slate-100 hover:bg-slate-200/70 text-slate-800" : "bg-[#25262C] hover:bg-[#2E2F36] text-slate-100"
                              )}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <Music size={13} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                                <span className="truncate">Share App Audio</span>
                              </span>
                            </button>
                          ) : (
                            <div className={cn(
                              "px-2.5 py-2 rounded-xl space-y-2",
                              isBright ? "bg-slate-50" : "bg-[#25262C]"
                            )}>
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Music size={13} className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/80")} />
                                  <span className={cn("text-xs font-medium truncate", isBright ? "text-slate-900" : "text-slate-100")}>
                                    {appAudioLabel || 'App Audio'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {!isSyntheticMicTrackRef.current && (
                                    <button
                                      type="button"
                                      onClick={() => setIncludeMicWithAppAudio((prev) => !prev)}
                                      className={cn(
                                        "px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap",
                                        includeMicWithAppAudio
                                          ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                                          : (isBright ? "bg-white text-slate-600 hover:text-slate-900" : "bg-white/10 text-slate-300 hover:text-white")
                                      )}
                                      title="Include my microphone"
                                    >
                                      {includeMicWithAppAudio ? "Mic on" : "Mic off"}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setIsMicMenuOpen(false);
                                      void stopAppAudioShare();
                                    }}
                                    className={cn(
                                      "px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap",
                                      isBright ? "bg-rose-100/90 hover:bg-rose-200/80 text-rose-700" : "bg-rose-500/20 hover:bg-rose-500/30 text-rose-200"
                                    )}
                                  >
                                    Stop
                                  </button>
                                </div>
                              </div>

                              <CompactVolumeSlider
                                value={Math.round(appAudioVolume * 100)}
                                min={0}
                                max={150}
                                step={5}
                                isBright={isBright}
                                onChange={(pctVal) => setAppAudioVolume(pctVal / 100)}
                              />
                            </div>
                          )}
                        </div>

                        <div className="pt-1.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 px-1">
                            <p className={cn("text-[11px] font-medium", isBright ? "text-slate-500" : "text-slate-400")}>Sound mode</p>
                            {audioSoundMode === 'performance' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsMicMenuOpen(false);
                                  setSettingsCategory('audio');
                                  setActiveTab('settings');
                                }}
                                className={cn("text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 truncate max-w-[170px]", isBright ? "text-slate-800 hover:text-slate-950" : "text-white/85 hover:text-white")}
                              >
                                {PERFORMANCE_PRESET_CONFIGS[performanceAudioOptions.profile].label} →
                              </button>
                            )}
                          </div>
                          <div className={cn("grid grid-cols-3 gap-1 p-1 rounded-full", isBright ? "bg-slate-100" : "bg-[#15161A]")}>
                            {([
                              { id: 'standard', label: 'Standard' },
                              { id: 'smooth', label: 'Smooth' },
                              { id: 'performance', label: 'Live Music' },
                            ] as const).map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => {
                                  setAudioSoundMode(m.id);
                                  if (m.id !== 'performance') setIsMicMenuOpen(false);
                                }}
                                className={cn(
                                  "py-1.5 px-2 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate",
                                  audioSoundMode === m.id
                                    ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25242E] text-white")
                                    : (isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-slate-200")
                                )}
                              >
                                {m.label}
                              </button>
                            ))}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleToggleUltraCleanAudio(!ultraCleanAudio)}
                            className={cn(
                              "w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl text-xs transition-colors cursor-pointer",
                              ultraCleanAudio
                                ? (isBright ? "bg-slate-200/80 text-slate-900 font-medium" : "bg-white/15 text-white font-medium")
                                : (isBright ? "text-slate-700 hover:bg-slate-100" : "text-slate-300 hover:bg-[#25242E]")
                            )}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <SlidersHorizontal size={13} className={cn("shrink-0", ultraCleanAudio ? (isBright ? "text-slate-900" : "text-white") : (isBright ? "text-slate-500" : "text-white/70"))} />
                              <span className="truncate font-medium">Ultra Clean Audio</span>
                            </span>
                            <span className={cn(
                              "text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0",
                              ultraCleanAudio
                                ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                                : "text-slate-400"
                            )}>
                              {ultraCleanAudio ? "On" : "Off"}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setIsRoomSpeakerMuted((prev) => !prev)}
                            className={cn(
                              "w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl text-xs transition-colors cursor-pointer",
                              isRoomSpeakerMuted
                                ? (isBright ? "bg-slate-200/80 text-slate-900" : "bg-white/15 text-white")
                                : (isBright ? "text-slate-700 hover:bg-stone-100/70" : "text-slate-300 hover:bg-white/5")
                            )}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              {isRoomSpeakerMuted ? <VolumeX size={13} className={cn("shrink-0", isBright ? "text-slate-900" : "text-white")} /> : <Volume2 size={13} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/70")} />}
                              <span className="truncate">{isRoomSpeakerMuted ? "Room speaker muted" : "Mute room speaker"}</span>
                            </span>
                            <span className="text-[10px] font-medium shrink-0">
                              {isRoomSpeakerMuted ? "On" : "Off"}
                            </span>
                          </button>
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>

              {/* Camera Control */}
              <div className="relative">
                <ControlButton 
                  onClick={async () => {
                    try {
                      const targetState = !localParticipant.isCameraEnabled;
                      setIsCamEnabled(targetState);
                      await localParticipant.setCameraEnabled(targetState, targetState ? {
                        ...(selectedVideoId && selectedVideoId !== 'default' ? { deviceId: selectedVideoId } : {}),
                        facingMode,
                        resolution: getCameraVideoPreset(selectedResolution, streamProfile === 'high'),
                      } : undefined);
                    } catch (err: any) {
                      console.warn("Camera toggle failed:", err?.message || err);
                    }
                  }}
                  icon={localParticipant.isCameraEnabled ? <VideoIcon size={isMobile ? 18 : 22} /> : <VideoOff size={isMobile ? 18 : 22} />}
                  micVideo={true}
                  enabled={localParticipant.isCameraEnabled}
                  onDropdownClick={() => setIsCamMenuOpen(!isCamMenuOpen)}
                  hasDropdown={!isMobile}
                  size={isMobile || isSidebarOpenOnDesktop ? "small" : "normal"}
                  isLandscape={isMobileLandscape}
                  isBright={isBright}
                  title="Camera (v)"
                />
                <AnimatePresence>
                  {isCamMenuOpen && !isMobile && (
                    <>
                      <div className="fixed inset-0 z-[110]" onClick={() => setIsCamMenuOpen(false)} />
                      <motion.div
                        initial={{ opacity: 0, scale: 0.96, y: 4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: 4 }}
                        transition={{ duration: 0.14 }}
                        className={cn(
                          "w-72 rounded-2xl shadow-2xl p-2 z-[120] space-y-1.5",
                          isBright ? "bg-white text-slate-900" : "bg-[#1C1D22] text-white",
                          isMobileLandscape 
                            ? "fixed right-[78px] sm:right-[88px] top-1/2 -translate-y-1/2 max-h-[85vh]" 
                            : "absolute bottom-full mb-3 left-1/2 -translate-x-1/2"
                        )}
                      >
                        <p className={cn("text-[11px] font-medium px-2.5 pt-1", isBright ? "text-slate-500" : "text-slate-400")}>Camera</p>
                        <div className="max-h-48 overflow-y-auto custom-scroll space-y-0.5">
                          {videoDevices.map(d => {
                            const isSelected = selectedVideoId === d.deviceId;
                            return (
                              <button 
                                key={d.deviceId}
                                type="button"
                                onClick={() => { setSelectedVideoId(d.deviceId); setIsCamMenuOpen(false); }}
                                className={cn(
                                  "w-full text-left px-2.5 py-2 rounded-xl text-xs transition-colors flex items-center justify-between gap-2.5 cursor-pointer",
                                  isSelected
                                    ? (isBright ? "bg-slate-200/80 text-slate-900 font-medium" : "bg-white/15 text-white font-medium")
                                    : (isBright ? "text-slate-700 hover:bg-slate-100" : "text-slate-300 hover:bg-[#25262C]")
                                )}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <VideoIcon size={13} className={isSelected ? (isBright ? "text-slate-900 shrink-0" : "text-white shrink-0") : (isBright ? "text-slate-500 shrink-0" : "text-white/70 shrink-0")} />
                                  <span className="truncate">{d.label || `Camera ${d.deviceId.slice(0, 4)}`}</span>
                                </span>
                                {isSelected && <Check size={14} className={isBright ? "text-slate-900 shrink-0" : "text-white shrink-0"} />}
                              </button>
                            );
                          })}
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>

              {/* Captions (Desktop / Landscape) - Hidden when sidebar is open to preserve the 4-control clean layout */}
              {!isMobile && !isSidebarOpenOnDesktop && (
                <ControlButton 
                  active={isCaptionsEnabled} 
                  onClick={() => setIsCaptionsEnabled(!isCaptionsEnabled)}
                  size="normal"
                  icon={<Languages size={22} />}
                  highlight={isCaptionsEnabled}
                  isLandscape={isMobileLandscape}
                  isBright={isBright}
                  title="Captions (c)"
                />
              )}

              {/* Hand Raise (Desktop) - Hidden when sidebar is open to preserve the 4-control clean layout */}
              {!isMobile && !isSidebarOpenOnDesktop && (
                <ControlButton 
                  active={isHandRaised} 
                  onClick={toggleHandRaise}
                  icon={<Hand size={22} />}
                  warning={isHandRaised}
                  isLandscape={isMobileLandscape}
                  isBright={isBright}
                  title="Raise hand"
                />
              )}

              {/* Screen Share (Desktop & mobile landscape viewports supporting display capture) */}
              {(!isMobile || (isMobileLandscape && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia)) && (
                <div className="relative" data-tour="screen-share-btn">
                  <ControlButton 
                    active={localParticipant.isScreenShareEnabled} 
                    onClick={toggleScreenShare}
                    onDropdownClick={() => setIsScreenMenuOpen(v => !v)}
                    hasDropdown={!isMobile}
                    icon={localParticipant.isScreenShareEnabled ? <MonitorOff size={isMobile ? 18 : 22} /> : <MonitorUp size={isMobile ? 18 : 22} />}
                    highlight={localParticipant.isScreenShareEnabled}
                    size={isMobile || isSidebarOpenOnDesktop ? "small" : "normal"}
                    isLandscape={isMobileLandscape}
                    isBright={isBright}
                    title={localParticipant.isScreenShareEnabled ? "Stop sharing" : "Share screen, projector, or app"}
                  />
                  <AnimatePresence>
                    {isScreenMenuOpen && !isMobile && (
                      <>
                        <div className="fixed inset-0 z-[110]" onClick={() => setIsScreenMenuOpen(false)} />
                        <motion.div
                          initial={{ opacity: 0, scale: 0.96, y: 4 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.96, y: 4 }}
                          transition={{ duration: 0.14 }}
                          className={cn(
                            "min-w-[260px] w-max rounded-2xl shadow-2xl p-1.5 z-[120] space-y-0.5",
                            isBright ? "bg-white text-slate-900" : "bg-[#1C1D22] text-white",
                            isMobileLandscape 
                              ? "fixed right-[78px] sm:right-[88px] top-1/2 -translate-y-1/2" 
                              : "absolute bottom-full mb-3 left-1/2 -translate-x-1/2"
                          )}
                        >
                          <p className={cn("text-[11px] font-medium px-3 py-1.5", isBright ? "text-slate-500" : "text-slate-400")}>Share source</p>
                          <button
                            type="button"
                            onClick={() => { setIsScreenMenuOpen(false); void startScreenShare('monitor'); }}
                            className={cn("w-full text-left px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            Entire Screen / Projector
                          </button>
                          <button
                            type="button"
                            onClick={() => { setIsScreenMenuOpen(false); void startScreenShare('window'); }}
                            className={cn("w-full text-left px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            Application Window
                          </button>
                          <button
                            type="button"
                            onClick={() => { setIsScreenMenuOpen(false); void startScreenShare('browser'); }}
                            className={cn("w-full text-left px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            Browser Tab
                          </button>
                          <div className={cn("h-px my-1", isBright ? "bg-neutral-200/80" : "bg-white/10")} />
                          <button
                            type="button"
                            onClick={() => {
                              setIsScreenMenuOpen(false);
                              if (isAppAudioSharing) void stopAppAudioShare();
                              else void startAppAudioShare();
                            }}
                            className={cn("w-full text-left px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap flex items-center justify-between gap-3", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span>{isAppAudioSharing ? 'Stop App / Tab Audio Only' : 'App / Tab Audio Only'}</span>
                            <Music size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                          </button>
                          {localParticipant.isScreenShareEnabled && (
                            <>
                              <div className={cn("h-px my-1", isBright ? "bg-neutral-200/80" : "bg-white/10")} />
                              <button
                                type="button"
                                onClick={() => { setIsScreenMenuOpen(false); void stopScreenShare(); }}
                                className={cn("w-full text-left px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-rose-600 hover:bg-rose-50" : "text-rose-300 hover:bg-rose-500/15")}
                              >
                                Stop Sharing
                              </button>
                            </>
                          )}
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Reactions & Smile (Mobile and Desktop) - Hidden when sidebar is open to preserve the 4-control clean layout */}
              {(!isSidebarOpenOnDesktop || isMobile) && (
                <div className="relative">
                  <ControlButton 
                    onClick={() => setIsReactionsMenuOpen(!isReactionsMenuOpen)}
                    icon={<Smile size={isMobile ? 18 : 22} />}
                    active={isReactionsMenuOpen}
                    size={isMobile || isSidebarOpenOnDesktop ? "small" : "normal"}
                    isLandscape={isMobileLandscape}
                    isBright={isBright}
                    title="Reactions"
                  />
                <AnimatePresence>
                  {isReactionsMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-[110]" onClick={() => setIsReactionsMenuOpen(false)} />
                      <motion.div
                        initial={{ opacity: 0, y: 10, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 10, scale: 0.96 }}
                        transition={{ duration: 0.14 }}
                        className={cn(
                          "rounded-2xl shadow-2xl px-2.5 py-2 z-[120] flex items-center gap-1 select-none",
                          isBright ? "bg-white" : "bg-[#1C1D22]",
                          isMobileLandscape 
                            ? "fixed right-[78px] sm:right-[88px] top-1/2 -translate-y-1/2" 
                            : "absolute bottom-full mb-3 left-1/2 -translate-x-1/2 max-w-[calc(100vw-24px)] overflow-x-auto no-scrollbar"
                        )}
                      >
                        {['💖', '👍', '🎉', '👏', '😂', '😮', '😢', '🤔', '👎'].map(emoji => (
                          <button 
                            key={emoji}
                            type="button"
                            onClick={() => { sendReaction(emoji); setIsReactionsMenuOpen(false); }}
                            className={cn("w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center text-lg sm:text-xl rounded-xl transition-transform active:scale-125 cursor-pointer shrink-0", isBright ? "hover:bg-slate-100" : "hover:bg-[#25242E]")}
                          >
                            {emoji}
                          </button>
                        ))}
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
              )}

              {/* More Options (3 Dots) - Houses Overflow Items with Slide-Up Sheet on Mobile */}
              <div className="relative" data-tour="dock-more">
                <ControlButton 
                  onClick={() => setIsMoreMenuOpen(!isMoreMenuOpen)}
                  icon={<MoreVertical size={isMobile ? 18 : 20} />}
                  active={isMoreMenuOpen}
                  size={isMobile || isSidebarOpenOnDesktop ? "small" : "normal"}
                  isLandscape={isMobileLandscape}
                  isBright={isBright}
                  title="More options"
                />
                {isMobile && !isMobileLandscape && (unreadChatCount > 0 || pendingParticipants.length > 0) && (
                  <span className={cn("absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 pointer-events-none", isBright ? "bg-slate-800 ring-[#FBFBFA]" : "bg-white ring-[#13111C]")} />
                )}

                {isPortraitMobile && typeof document !== 'undefined' && createPortal(
                  <AnimatePresence>
                    {isMoreMenuOpen && (
                      <>
                        <motion.div
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.16 }}
                          className={cn(
                            "fixed inset-0 z-[210]",
                            isBright ? "bg-slate-900/25" : "bg-black/60"
                          )}
                          onClick={() => setIsMoreMenuOpen(false)}
                        />
                        <motion.div
                          initial={{ y: '100%' }}
                          animate={{ y: 0 }}
                          exit={{ y: '100%' }}
                          transition={{ type: 'spring', damping: 32, stiffness: 360 }}
                          onClick={(e) => e.stopPropagation()}
                          className={cn(
                            "fixed inset-x-0 bottom-0 z-[220] rounded-t-[28px] shadow-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 px-4 max-h-[82dvh] overflow-y-auto overscroll-contain custom-scroll",
                            isBright ? "bg-white text-slate-900" : "bg-[#1C1D22] text-white"
                          )}
                        >
                          <div className="flex justify-center pb-4">
                            <div className={cn("w-9 h-1 rounded-full", isBright ? "bg-slate-300" : "bg-white/25")} />
                          </div>

                          {/* Top Action Row: Raise hand pill + circular reactions */}
                          <div className="flex items-center justify-between gap-2 pb-5">
                            <button
                              type="button"
                              onClick={() => { toggleHandRaise(); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "h-11 px-4 rounded-full flex items-center justify-center gap-2 text-[14px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0",
                                isHandRaised
                                  ? (isBright ? "bg-amber-100 text-amber-900" : "bg-amber-400/20 text-amber-300")
                                  : (isBright ? "bg-slate-100 hover:bg-slate-200/80 text-slate-900" : "bg-white/12 hover:bg-white/18 text-white")
                              )}
                            >
                              <Hand size={17} className={cn("shrink-0", isHandRaised ? (isBright ? "text-amber-700" : "text-amber-300") : "")} />
                              <span>{isHandRaised ? "Lower hand" : "Raise hand"}</span>
                            </button>

                            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                              {['🎉', '👍', '❤️', '👏', '😂'].map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => { sendReaction(emoji); setIsMoreMenuOpen(false); }}
                                  className={cn(
                                    "w-11 h-11 rounded-full flex items-center justify-center text-[20px] shrink-0 transition-transform active:scale-110 cursor-pointer",
                                    isBright ? "bg-slate-100 hover:bg-slate-200/80" : "bg-white/10 hover:bg-white/16"
                                  )}
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* 3-Column Icon Grid */}
                          <div className="grid grid-cols-3 gap-x-2 gap-y-5 pb-2">
                            <button
                              type="button"
                              onClick={() => { navigateSidebar('participants', null); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="relative flex items-center justify-center w-8 h-8">
                                <Users size={22} />
                                <span className={cn(
                                  "absolute -top-1 -right-2.5 text-[11px] font-semibold tabular-nums leading-none",
                                  isBright ? "text-slate-900" : "text-white"
                                )}>
                                  {remoteParticipants.length + 1}
                                </span>
                                {hasAdminAuthority && pendingParticipants.length > 0 && (
                                  <span className="absolute -bottom-0.5 -right-1 w-2 h-2 rounded-full bg-emerald-500" />
                                )}
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Participants</span>
                            </button>

                            {typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && (
                              <button
                                type="button"
                                onClick={() => { setIsMoreMenuOpen(false); void toggleScreenShare(); }}
                                className={cn(
                                  "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                  localParticipant.isScreenShareEnabled
                                    ? (isBright ? "text-emerald-700 bg-emerald-50" : "text-emerald-300 bg-emerald-500/12")
                                    : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6")
                                )}
                              >
                                <span className="flex items-center justify-center w-8 h-8">
                                  {localParticipant.isScreenShareEnabled ? <MonitorOff size={22} /> : <MonitorUp size={22} />}
                                </span>
                                <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">
                                  {localParticipant.isScreenShareEnabled ? "Stop share" : "Start share"}
                                </span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => { setIsCaptionsEnabled(!isCaptionsEnabled); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isCaptionsEnabled
                                  ? (isBright ? "text-emerald-700 bg-emerald-50" : "text-emerald-300 bg-emerald-500/12")
                                  : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6")
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <Languages size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">
                                {isCaptionsEnabled ? "Hide captions" : "Show captions"}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { navigateSidebar('chat', null); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="relative flex items-center justify-center w-8 h-8">
                                <MessageSquare size={22} />
                                {unreadChatCount > 0 && (
                                  <span className="absolute -top-1 -right-2.5 px-1.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-semibold tabular-nums leading-none">
                                    {unreadChatCount}
                                  </span>
                                )}
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Chat</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { navigateSidebar('whiteboard', null); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <Monitor size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Workspace</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { setIsRoomSpeakerMuted((prev) => !prev); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isRoomSpeakerMuted
                                  ? (isBright ? "text-rose-700 bg-rose-50" : "text-rose-300 bg-rose-500/12")
                                  : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6")
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                {isRoomSpeakerMuted ? <VolumeX size={22} /> : <Volume2 size={22} />}
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">
                                {isRoomSpeakerMuted ? "Unmute audio" : "Mute audio"}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { navigateSidebar('tools', null); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="relative flex items-center justify-center w-8 h-8">
                                <LayoutGrid size={22} />
                                {hasAdminAuthority && pendingParticipants.length > 0 && (
                                  <span className="absolute -top-1 -right-2.5 px-1.5 py-0.5 rounded-full bg-[#5B2E91] text-white text-[10px] font-semibold tabular-nums leading-none">
                                    {pendingParticipants.length}
                                  </span>
                                )}
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Apps</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setIsMoreMenuOpen(false);
                                setSettingsCategory('effects');
                                setActiveTab('settings');
                              }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                selectedBg !== 'none'
                                  ? (isBright ? "text-[#5B2E91] bg-[#F4F2F8]" : "text-[#C4B5FD] bg-white/10")
                                  : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6")
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <ImageIcon size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Effects</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { navigateSidebar('info', null); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <Info size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Meeting info</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { handleCopy(); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                {copied ? <Check size={22} className="text-emerald-500" /> : <Copy size={22} />}
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">
                                {copied ? "Copied" : "Copy link"}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { openParticipantPortfolio(localParticipant, null); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <UserIcon size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">My profile</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { setActiveTab('settings'); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <Settings size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Settings</span>
                            </button>

                            {localParticipant?.isCameraEnabled && (
                              <button
                                type="button"
                                onClick={() => { setIsMoreMenuOpen(false); void handleFlipCamera(); }}
                                className={cn(
                                  "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                  isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                                )}
                              >
                                <span className="flex items-center justify-center w-8 h-8">
                                  <SwitchCamera size={22} />
                                </span>
                                <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Flip camera</span>
                              </button>
                            )}

                            {!hasAdminAuthority && (
                              <button
                                type="button"
                                onClick={() => { setIsHostKeyModalOpen(true); setIsMoreMenuOpen(false); }}
                                className={cn(
                                  "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                  isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                                )}
                              >
                                <span className="flex items-center justify-center w-8 h-8">
                                  <Key size={22} />
                                </span>
                                <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">Claim host</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => { setLayoutMode(computedLayout === 'tiled' ? 'imo' : 'tiled'); setSpotlightIdentity(null); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6"
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <LayoutIcon size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">
                                {computedLayout === 'tiled' ? "Speaker view" : "Grid view"}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => { setHideNonVideo(!hideNonVideo); setIsMoreMenuOpen(false); }}
                              className={cn(
                                "flex flex-col items-center justify-start gap-1.5 py-1.5 px-1 rounded-2xl transition-colors cursor-pointer",
                                hideNonVideo
                                  ? (isBright ? "text-[#5B2E91] bg-[#F4F2F8]" : "text-[#C4B5FD] bg-white/10")
                                  : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white/90 hover:bg-white/6")
                              )}
                            >
                              <span className="flex items-center justify-center w-8 h-8">
                                <UserX size={22} />
                              </span>
                              <span className="text-[12.5px] font-medium leading-tight text-center whitespace-nowrap">
                                {hideNonVideo ? "Show all" : "Video only"}
                              </span>
                            </button>
                          </div>
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>,
                  document.body
                )}

                <AnimatePresence>
                  {isMoreMenuOpen && !isPortraitMobile && (
                    <>
                      <div className="fixed inset-0 z-[110]" onClick={() => setIsMoreMenuOpen(false)} />
                      <motion.div
                        initial={{ opacity: 0, scale: 0.96, y: 4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: 4 }}
                        transition={{ duration: 0.14 }}
                        className={cn(
                          "w-72 sm:w-80 rounded-2xl shadow-2xl p-2.5 z-[130] overflow-y-auto custom-scroll",
                          isBright ? "bg-white text-slate-900" : "bg-[#1C1D22] text-white",
                          isMobileLandscape 
                            ? "fixed right-[78px] sm:right-[88px] top-1/2 -translate-y-1/2 max-h-[90vh]" 
                            : "absolute bottom-full mb-3 right-0 sm:right-auto sm:left-1/2 sm:-translate-x-1/2 max-w-[min(340px,calc(100vw-24px))] max-h-[80vh]"
                        )}
                      >
                        {/* In-Call Quick Reactions */}
                        <div className={cn("p-1.5 rounded-xl mb-2", isBright ? "bg-slate-100/80" : "bg-[#25242E]")}>
                          <div className="flex items-center justify-between gap-1">
                            {['💖', '👍', '🎉', '👏', '😂', '😮', '😢', '👎'].map(emoji => (
                              <button 
                                key={emoji}
                                type="button"
                                onClick={() => { sendReaction(emoji); setIsMoreMenuOpen(false); }}
                                className={cn("w-7 h-7 flex items-center justify-center text-base rounded-lg transition-transform active:scale-125 cursor-pointer", isBright ? "hover:bg-white" : "hover:bg-white/10")}
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* In-Call Media & Actions */}
                        <div className="space-y-0.5 mb-1.5">
                          <button 
                            type="button"
                            onClick={() => { toggleHandRaise(); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <Hand size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>{isHandRaised ? "Lower Hand" : "Raise Hand"}</span>
                            </span>
                          </button>

                          <button 
                            type="button"
                            onClick={() => { setIsCaptionsEnabled(!isCaptionsEnabled); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <Languages size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>Live Captions</span>
                            </span>
                            <span className={cn("text-[11px] font-medium", isCaptionsEnabled ? (isBright ? "text-slate-900" : "text-white") : "text-slate-400")}>
                              {isCaptionsEnabled ? "On" : "Off"}
                            </span>
                          </button>

                          <button 
                            type="button"
                            onClick={() => { 
                              setIsMoreMenuOpen(false); 
                              setSettingsCategory('effects'); 
                              setActiveTab('settings'); 
                            }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <ImageIcon size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>Visual Effects</span>
                            </span>
                            <span className="text-[11px] text-slate-400 font-normal capitalize">
                              {selectedBg === 'none' ? 'Off' : selectedBg}
                            </span>
                          </button>
                        </div>

                        <div className={cn("h-px my-1.5", isBright ? "bg-neutral-200/80" : "bg-white/10")} />

                        {/* Activities & Host on Desktop */}
                        <div className="space-y-0.5 mb-1">
                          <button 
                            type="button"
                            onClick={() => { handleCopy(); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              {copied ? <Check size={15} className={cn("shrink-0", isBright ? "text-slate-900" : "text-white")} /> : <Copy size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />}
                              <span>{copied ? 'Link copied' : 'Copy meeting link'}</span>
                            </span>
                          </button>

                          <button 
                            type="button"
                            onClick={() => { openParticipantPortfolio(localParticipant, null); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <UserIcon size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>My Profile</span>
                            </span>
                          </button>

                          <button 
                            type="button"
                            onClick={() => { navigateSidebar('whiteboard', null); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <LayoutGrid size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>Joint Workspace</span>
                            </span>
                          </button>

                          <button 
                            type="button"
                            onClick={() => { navigateSidebar('chat', null); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <MessageSquare size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>In-Call Chat</span>
                            </span>
                          </button>

                          <button 
                            type="button"
                            onClick={() => { navigateSidebar('participants', null); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <Users size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>Participants</span>
                            </span>
                          </button>

                          {hasAdminAuthority ? (
                            <button 
                              type="button"
                              onClick={() => { navigateSidebar('tools', null); setIsMoreMenuOpen(false); }}
                              className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                            >
                              <span className="flex items-center gap-2.5">
                                <LayoutGrid size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                                <span>Meeting Tools</span>
                              </span>
                              {pendingParticipants.length > 0 && (
                                <span className={cn("text-[11px] font-semibold px-1.5 py-0.5 rounded-full", isBright ? "bg-slate-200 text-slate-900" : "bg-white/15 text-white")}>
                                  {pendingParticipants.length}
                                </span>
                              )}
                            </button>
                          ) : (
                            <button 
                              type="button"
                              onClick={() => { setIsHostKeyModalOpen(true); setIsMoreMenuOpen(false); }}
                              className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                            >
                              <span className="flex items-center gap-2.5">
                                <Key size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                                <span>Claim Host Role</span>
                              </span>
                            </button>
                          )}
                        </div>

                        <div className={cn("h-px my-1.5", isBright ? "bg-neutral-200/80" : "bg-white/10")} />

                        {/* Layout & View */}
                        <div className="space-y-0.5">
                          <p className={cn("text-[11px] font-medium px-3 py-1", isBright ? "text-slate-500" : "text-slate-400")}>
                            Layout & view
                          </p>
                          <button 
                            type="button"
                            onClick={() => { setLayoutMode('tiled'); setSpotlightIdentity(null); setIsMoreMenuOpen(false); }}
                            className={cn(
                              "w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap",
                              computedLayout === 'tiled'
                                ? (isBright ? "text-slate-900 bg-slate-200/80 font-medium" : "text-white bg-white/15 font-medium")
                                : (isBright ? "text-slate-700 hover:bg-slate-100" : "text-slate-300 hover:bg-[#25242E]")
                            )}
                          >
                            <LayoutIcon size={15} className={cn("shrink-0", computedLayout === 'tiled' ? (isBright ? "text-slate-900" : "text-white") : "text-slate-400")} />
                            <span>Grid layout</span>
                          </button>
                          <button 
                            type="button"
                            onClick={() => { setLayoutMode('sidebar'); setIsMoreMenuOpen(false); }}
                            className={cn(
                              "w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap",
                              computedLayout === 'sidebar'
                                ? (isBright ? "text-slate-900 bg-slate-200/80 font-medium" : "text-white bg-white/15 font-medium")
                                : (isBright ? "text-slate-700 hover:bg-slate-100" : "text-slate-300 hover:bg-[#25242E]")
                            )}
                          >
                            <Monitor size={15} className={cn("shrink-0", computedLayout === 'sidebar' ? (isBright ? "text-slate-900" : "text-white") : "text-slate-400")} />
                            <span>Speaker column</span>
                          </button>
                          <button 
                            type="button"
                            onClick={() => { setLayoutMode('imo'); setIsMoreMenuOpen(false); }}
                            className={cn(
                              "w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap",
                              computedLayout === 'imo'
                                ? (isBright ? "text-slate-900 bg-slate-200/80 font-medium" : "text-white bg-white/15 font-medium")
                                : (isBright ? "text-slate-700 hover:bg-slate-100" : "text-slate-300 hover:bg-[#25242E]")
                            )}
                          >
                            <LayoutIcon size={15} className={cn("rotate-90 shrink-0", computedLayout === 'imo' ? (isBright ? "text-slate-900" : "text-white") : "text-slate-400")} />
                            <span>Speaker row (spotlight)</span>
                          </button>
                          <button 
                            type="button"
                            onClick={() => { setHideNonVideo(!hideNonVideo); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-300 hover:bg-[#25242E] hover:text-white")}
                          >
                            <UserX size={15} className="text-slate-400 shrink-0" />
                            <span>{hideNonVideo ? "Show non-video" : "Hide non-video"}</span>
                          </button>
                          <button 
                            type="button"
                            onClick={() => { setIsMoreMenuOpen(false); void pipRef.current?.togglePiP(); }}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-300 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <PictureInPicture2 size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                              <span>Floating Mini View</span>
                            </span>
                            <span className="text-[11px] text-slate-400">{isPiPActive ? 'Active' : 'Pop out'}</span>
                          </button>
                          <button 
                            type="button"
                            onClick={() => toggleAutoPipOnTabLeave(!autoPipOnTabLeave)}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-300 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <Monitor size={15} className="text-slate-400 shrink-0" />
                              <span>Auto-float on tab switch</span>
                            </span>
                            <span className="text-[11px] text-slate-400">{autoPipOnTabLeave ? 'On' : 'Off'}</span>
                          </button>
                          <button 
                            type="button"
                            onClick={() => togglePipShowMedia(!pipShowMedia)}
                            className={cn("w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-300 hover:bg-[#25242E] hover:text-white")}
                          >
                            <span className="flex items-center gap-2.5">
                              <VideoIcon size={15} className="text-slate-400 shrink-0" />
                              <span>Mini view video / screen</span>
                            </span>
                            <span className="text-[11px] text-slate-400">{pipShowMedia ? 'On' : 'Off'}</span>
                          </button>
                          <div className="px-3 py-1.5">
                            <div className="flex items-center justify-between mb-1.5">
                              <span className="flex items-center gap-2 text-[12px] text-slate-400 whitespace-nowrap">
                                <Clock size={13} className="shrink-0" />
                                <span>Speaker switch timer</span>
                              </span>
                              <span className="text-[11px] font-medium text-slate-400 tabular-nums">{pipSwitchCooldownSec}s</span>
                            </div>
                            <div className="grid grid-cols-5 gap-1">
                              {[3, 5, 10, 15, 30].map((sec) => (
                                <button
                                  key={sec}
                                  type="button"
                                  onClick={() => updatePipSwitchCooldownSec(sec)}
                                  className={cn(
                                    "py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums",
                                    pipSwitchCooldownSec === sec
                                      ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                                      : (isBright ? "bg-slate-100 text-slate-600 hover:bg-slate-200" : "bg-white/8 text-slate-300 hover:bg-white/15")
                                  )}
                                >
                                  {sec}s
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className={cn("h-px my-1", isBright ? "bg-neutral-200/80" : "bg-white/10")} />
                          <button 
                            type="button"
                            onClick={() => { setActiveTab('settings'); setIsMoreMenuOpen(false); }}
                            className={cn("w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer whitespace-nowrap", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-300 hover:bg-[#25242E] hover:text-white")}
                          >
                            <Settings size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                            <span>Settings</span>
                          </button>
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>

              {/* End Call Button - Always prompts confirmation before exiting */}
              <button 
                type="button"
                onClick={() => setLeaveConfirmModalOpen(true)}
                className={cn(
                  "bg-[#ea4335] hover:bg-[#d93025] text-white flex items-center justify-center transition-all shadow-xs active:scale-95 cursor-pointer shrink-0",
                  isMobile || isMobileLandscape || isSidebarOpenOnDesktop
                    ? "w-[46px] h-[44px] rounded-[18px]" 
                    : "w-[48px] h-[48px] sm:w-[52px] sm:h-[48px] rounded-2xl"
                )}
                title="Leave Call"
              >
                <PhoneOff size={isMobile || isMobileLandscape ? 17 : 20} />
              </button>
            </div>
          </div>

          {/* Right: Tab Buttons (Host Controls, 4-Square Tools, Chat, Settings, Collapse) */}
          {!isMobile && (
            <div className={cn(
              "flex items-center z-10 pointer-events-auto",
              isMobileLandscape ? "flex-col gap-2 w-full mt-auto pt-2" : "flex-1 justify-end gap-1.5 sm:gap-2"
            )}>
              {!isMobileLandscape && (
                <div className="flex items-center gap-1.5 sm:gap-2">
                  {/* Unified Meeting Tools Button (Hosts can toggle between Meeting Tools & Host Controls inside) */}
                  <div data-tour="meeting-tools-btn">
                    <TabButton 
                      active={activeTab === 'tools' || activeTab === 'host_controls' || activeTab === 'whiteboard' || activeTab === 'files'} 
                      onClick={() => navigateSidebar(activeTab === 'tools' || activeTab === 'host_controls' || activeTab === 'whiteboard' || activeTab === 'files' ? null : 'tools', null)} 
                      icon={<LayoutGrid size={20} />} 
                      badge={
                        hasAdminAuthority && pendingParticipants.length > 0
                          ? pendingParticipants.length
                          : sharedFiles.length > 0
                            ? sharedFiles.length
                            : undefined
                      }
                      isBright={isBright}
                      title="Meeting Tools" 
                    />
                  </div>

                  {/* In-Call Chat */}
                  <TabButton 
                    active={activeTab === 'chat'} 
                    onClick={() => navigateSidebar(activeTab === 'chat' ? null : 'chat', null)} 
                    icon={<MessageSquare size={20} />} 
                    badge={unreadChatCount > 0 ? unreadChatCount : undefined} 
                    isBright={isBright}
                    title="In-call Chat" 
                  />

                  {/* Settings */}
                  <TabButton 
                    active={activeTab === 'settings'} 
                    onClick={() => navigateSidebar(activeTab === 'settings' ? null : 'settings', null)} 
                    icon={<Settings size={20} />} 
                    isBright={isBright}
                    title="Settings" 
                  />
                </div>
              )}

              {/* Collapse Toolbar Button */}
              <button
                type="button"
                onClick={() => setIsToolbarCollapsed(true)}
                className={cn(
                  "p-1.5 sm:p-2 rounded-full transition-colors cursor-pointer",
                  isBright ? "text-slate-500 hover:text-slate-900 hover:bg-[#F5F1FC]" : "text-slate-400 hover:text-white hover:bg-white/10"
                )}
                title="Collapse toolbar"
              >
                {isMobileLandscape ? <ChevronRight size={18} /> : <ChevronDown size={20} />}
              </button>
            </div>
          )}
            </>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Restore Controls Button when toolbar is collapsed */}
      {isToolbarCollapsed && (
        <div 
          onMouseEnter={() => setIsBottomHovered(true)}
          onMouseLeave={() => setIsBottomHovered(false)}
          className={cn(
            "fixed z-[75] pointer-events-auto flex items-center justify-center",
            isMobileLandscape 
              ? "right-3 sm:right-4 top-1/2 -translate-y-1/2" 
              : "bottom-4 left-1/2 -translate-x-1/2"
          )}
        >
          <motion.button
            initial={isMobileLandscape ? { x: 30, opacity: 0 } : { y: 30, opacity: 0 }}
            animate={{ x: 0, y: 0, opacity: 1 }}
            exit={isMobileLandscape ? { x: 30, opacity: 0 } : { y: 30, opacity: 0 }}
            transition={{ type: "spring", stiffness: 350, damping: 25 }}
            onClick={() => setIsToolbarCollapsed(false)}
            className={cn(
              "flex items-center gap-2 px-4 py-2.5 rounded-full shadow-2xl backdrop-blur-xl text-xs font-medium transition-colors cursor-pointer group whitespace-nowrap",
              isBright
                ? "bg-white/96 hover:bg-slate-100 text-slate-900 border border-neutral-200/80"
                : "bg-[#1C1B24]/96 hover:bg-[#25242E] text-white border border-white/10"
            )}
            title="Restore toolbar controls"
          >
            {isMobileLandscape ? (
              <ChevronLeft size={16} className={cn("group-hover:-translate-x-0.5 transition-transform", isBright ? "text-slate-700" : "text-white/80")} />
            ) : (
              <ChevronUp size={16} className={cn("group-hover:-translate-y-0.5 transition-transform", isBright ? "text-slate-700" : "text-white/80")} />
            )}
            <span>Show controls</span>
          </motion.button>
        </div>
      )}

      {/* Right-Click Context Menu for Tile Actions & Isolated Feed */}
      <AnimatePresence>
        {contextMenu && (
          <>
            <div 
              className="fixed inset-0 z-[120]" 
              onClick={() => setContextMenu(null)}
              onContextMenu={(e) => { e.preventDefault(); setContextMenu(null); }}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.12 }}
              style={{ top: contextMenu.y, left: contextMenu.x }}
              className={cn(
                "fixed z-[130] min-w-[244px] w-max backdrop-blur-2xl rounded-2xl shadow-2xl p-1.5 text-[13px]",
                isBright ? "bg-white/96 border border-neutral-200/80 text-slate-800" : "bg-[#1C1B24]/98 border border-white/10 text-slate-200"
              )}
            >
              <div className={cn("px-3 py-1.5 text-xs font-medium truncate max-w-[220px]", isBright ? "text-slate-500" : "text-slate-400")}>
                {getDisplayName(contextMenu.participant.identity)}{contextMenu.isLocal ? ' (You)' : ''}
              </div>
              <div className={cn("h-px my-1", isBright ? "bg-neutral-200/80" : "bg-white/10")} />
              <div className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    openParticipantPortfolio(contextMenu.participant);
                    setContextMenu(null);
                  }}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                    isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white"
                  )}
                >
                  <UserIcon size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                  <span>View Profile</span>
                </button>
                {(() => {
                  const ctxKey = contextMenu.trackKey || `${contextMenu.participant.identity}::${Track.Source.Camera}`;
                  const ctxLocalPinned = pinnedIdentities.has(ctxKey) || pinnedIdentities.has(contextMenu.participant.identity);
                  const ctxPinnedForAll = isKeyPinnedForAll(ctxKey, contextMenu.participant.identity);
                  const ctxSpotlighted =
                    (computedLayout === 'imo' || layoutMode === 'imo') &&
                    (spotlightIdentity === ctxKey || spotlightIdentity === contextMenu.participant.identity);

                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          handleSpotlightItem(ctxKey, contextMenu.participant.identity);
                          setContextMenu(null);
                        }}
                        className={cn(
                          "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                          ctxSpotlighted
                            ? (isBright ? "text-slate-900 bg-slate-200/80 hover:bg-slate-200" : "text-white bg-white/15 hover:bg-white/20")
                            : (isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")
                        )}
                      >
                        <Maximize2 size={14} className="shrink-0" />
                        <span>{ctxSpotlighted ? 'Remove spotlight' : 'Spotlight'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          togglePin(ctxKey);
                          setContextMenu(null);
                        }}
                        className={cn(
                          "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                          isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white"
                        )}
                      >
                        {ctxLocalPinned ? <PinOff size={14} className="shrink-0" /> : <Pin size={14} className="shrink-0" />}
                        <span>{ctxLocalPinned ? 'Unpin for me' : 'Pin for me'}</span>
                      </button>
                      {hasAdminAuthority && (
                        <button
                          type="button"
                          onClick={() => {
                            void togglePinForEveryone(ctxKey, contextMenu.participant.identity, getDisplayName(contextMenu.participant.identity));
                            setContextMenu(null);
                          }}
                          className={cn(
                            "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                            ctxPinnedForAll
                              ? (isBright ? "text-slate-900 bg-slate-200/80 hover:bg-slate-200" : "text-white bg-white/15 hover:bg-white/20")
                              : (isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")
                          )}
                        >
                          {ctxPinnedForAll ? <PinOff size={14} className="shrink-0" /> : <Pin size={14} className="shrink-0" />}
                          <span>{ctxPinnedForAll ? 'Unpin for everyone' : 'Pin for everyone'}</span>
                        </button>
                      )}
                    </>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => {
                    copyVideoFrameSnapshot(contextMenu.participant);
                    setContextMenu(null);
                  }}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                    isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white"
                  )}
                >
                  <Camera size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                  <span>Copy Frame Snapshot</span>
                </button>
                {!contextMenu.isLocal && (
                  <>
                    {hasAdminAuthority && (
                      <button
                        type="button"
                        onClick={() => {
                          const isMuted = !contextMenu.participant.isMicrophoneEnabled;
                          void handleHostSetParticipantMuted(contextMenu.participant.identity, !isMuted);
                          setContextMenu(null);
                        }}
                        className={cn(
                          "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                          isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white"
                        )}
                      >
                        {!contextMenu.participant.isMicrophoneEnabled ? (
                          <>
                            <Mic size={14} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                            <span>Unmute Participant</span>
                          </>
                        ) : (
                          <>
                            <MicOff size={14} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                            <span>Mute Participant</span>
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        openSendFileFor(contextMenu.participant.identity);
                        setContextMenu(null);
                      }}
                      className={cn(
                        "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                        isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white"
                      )}
                    >
                      <Paperclip size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                      <span>Send File in Call</span>
                    </button>
                  </>
                )}
                <div className={cn("h-px my-1", isBright ? "bg-neutral-200/80" : "bg-white/10")} />
                <button
                  type="button"
                  onClick={() => {
                    copyIsolatedFeedLink(contextMenu.participant);
                    setContextMenu(null);
                  }}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-xl transition-colors whitespace-nowrap cursor-pointer",
                    isBright ? "text-slate-700 hover:text-slate-900 hover:bg-slate-100" : "text-slate-300 hover:text-white hover:bg-[#25242E]"
                  )}
                >
                  <Radio size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                  <span>Copy Isolated Feed Link</span>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* In-Call Send File Dialog Modal */}
      <SendFileDialog
        isOpen={isSendFileDialogOpen}
        onClose={() => setIsSendFileDialogOpen(false)}
        onSendFile={handleSendFile}
        participants={participantOptions}
        defaultRecipient={sendFileTarget}
      />

      {/* File Received Slide-Up Bar (Short, Auto-Dismissing) */}
      <AnimatePresence>
        {fileTransferToast && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className={cn(
              "fixed left-1/2 -translate-x-1/2 z-[140] w-auto max-w-[calc(100vw-2rem)] flex items-center gap-2.5 px-4 py-2 rounded-full shadow-xl backdrop-blur-xl text-xs font-medium",
              isToolbarCollapsed ? "bottom-16" : "bottom-[84px] sm:bottom-[94px]",
              isBright ? "bg-white/96 text-slate-900 border border-neutral-200/80" : "bg-[#1C1B24]/96 text-white border border-white/10"
            )}
          >
            <ArrowDownToLine size={14} className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/80")} />
            <span className="truncate max-w-[190px]">
              {fileTransferToast.name} · {fileTransferToast.senderName}
            </span>
            {fileTransferToast.downloadUrl && (
              <a
                href={fileTransferToast.downloadUrl}
                download={fileTransferToast.name}
                className={cn(
                  "px-3 py-1 rounded-full text-[11px] font-medium transition-colors shrink-0 flex items-center gap-1 whitespace-nowrap",
                  isBright ? "bg-slate-900 hover:bg-slate-800 text-white" : "bg-white hover:bg-white/90 text-slate-900"
                )}
              >
                <Download size={12} />
                <span>Save</span>
              </a>
            )}
            <button 
              type="button"
              onClick={() => setFileTransferToast(null)}
              className={cn("p-1 rounded-lg transition-colors cursor-pointer shrink-0", isBright ? "text-slate-400 hover:text-slate-700" : "text-white/55 hover:text-white")}
            >
              <X size={13} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Short Auto-Dismissing Bottom Slide-Up Toast */}
      <AnimatePresence>
        {toastMessage && (() => {
          const isErrorToast = /\b(could not|failed|error|blocked|denied|not supported|prevented)\b/i.test(toastMessage);
          return (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ type: 'spring', damping: 28, stiffness: 320 }}
              className={cn(
                "fixed left-1/2 -translate-x-1/2 z-[140] w-auto max-w-[calc(100vw-2rem)] flex items-center gap-2 px-4 py-2 rounded-full shadow-xl backdrop-blur-xl text-xs font-medium",
                isToolbarCollapsed ? "bottom-16" : "bottom-[84px] sm:bottom-[94px]",
                isBright ? "bg-white/96 text-slate-900 border border-neutral-200/80" : "bg-[#1C1B24]/96 text-slate-100 border border-white/10"
              )}
            >
              {isErrorToast ? (
                <Lock className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/80")} size={14} />
              ) : (
                <Check className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/85")} size={14} />
              )}
              <span className="truncate">{toastMessage}</span>
              <button 
                type="button"
                onClick={() => setToastMessage(null)}
                className={cn("p-0.5 rounded-lg transition-colors cursor-pointer shrink-0", isBright ? "text-slate-400 hover:text-slate-700" : "text-slate-400 hover:text-white")}
              >
                <X size={12} />
              </button>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Floating Reactions Overlay */}
      <div className="fixed inset-0 pointer-events-none z-[100] overflow-hidden">
        <AnimatePresence>
          {reactions.map(r => (
            <motion.div
              key={r.id}
              initial={{ y: '100vh', opacity: 0, scale: 0.5, x: `${r.x}%` }}
              animate={{ y: '-10vh', opacity: [0, 1, 1, 0], scale: [0.5, 1.5, 1.5, 1], x: [`${r.x}%`, `${r.x + (Math.random() * 10 - 5)}%`] }}
              transition={{ duration: 4, ease: "easeOut" }}
              className="absolute text-4xl select-none"
            >
              {r.emoji}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Host Key Claim Modal */}
      <HostKeyModal
        isOpen={isHostKeyModalOpen}
        onClose={() => setIsHostKeyModalOpen(false)}
        currentHostName={roomHostName || meetingDetails?.hostName}
        canReclaimHost={canReclaimHost}
        onReclaimHost={handleReclaimHost}
        onClaimHost={async (enteredKey: string) => {
          const roomSnap = await getDoc(doc(db, 'rooms', room));
          const snapData = roomSnap.data() || {};
          const validKey = snapData?.hostKey || hostKey;
          if (enteredKey.trim() === String(validKey).trim()) {
            const newHostName = getDisplayName(localParticipant.identity);
            await setDoc(doc(db, 'rooms', room), {
              hostId: user?.uid || localParticipant.identity,
              hostIdentity: localParticipant.identity,
              hostEmail: user?.email || '',
              hostName: newHostName,
              hostTransferredAt: Date.now(),
              ...(snapData?.originalHostId ? {} : { originalHostId: pmiOwnerUid || meetingDetails?.hostId || '' }),
            }, { merge: true });
            setIsHost(true);
            setIsAdmitted(true);
            setIsRoomLockedBlocked(false);
            setToastMessage("You are now the meeting host");
            setTimeout(() => setToastMessage(null), 3000);
            return true;
          }
          return false;
        }}
      />

      {/* Duplicate Session Detection Modal */}
      <DuplicateSessionModal
        isOpen={isDuplicateSessionOpen}
        isReplacedNotice={isSessionReplaced}
        onTakeOver={async () => {
          const nextToken = Math.random().toString(36).substring(2) + Date.now().toString(36);
          sessionTokenRef.current = nextToken;
          onResetTabLockFlag?.();
          onClaimTabLock?.(getDisplayName(localParticipant.identity));
          setIsDuplicateSessionOpen?.(false);
          setIsSessionReplaced?.(false);
          const key = sessionKeyRef.current || (user?.uid ? `uid_${user.uid}` : getClientDeviceId());
          await setDoc(doc(db, 'rooms', room, 'activeSessions', key), {
            sessionToken: nextToken,
            identity: localParticipant.identity,
            lastSeen: Date.now()
          }, { merge: true }).catch(() => {});
          if (onRequestTokenRefresh) {
            await onRequestTokenRefresh();
          }
          setToastMessage("Session active on this tab");
          setTimeout(() => setToastMessage(null), 2500);
        }}
        onReturnToDashboard={() => void requestExitWithRecordingGuard(user ? '/dashboard' : '/')}
      />

      {/* Clean Minimal Centered Idle Check-In Modal */}
      <AnimatePresence>
        {idleWarningState && (() => {
          const mins = Math.floor(idleWarningState.secondsLeft / 60);
          const secs = String(idleWarningState.secondsLeft % 60).padStart(2, '0');
          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-[240] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby="idle-checkin-title"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 8 }}
                transition={{ duration: 0.16 }}
                className={cn(
                  "w-full max-w-[380px] rounded-[24px] p-6 sm:p-7 shadow-2xl border",
                  isBright
                    ? "bg-white border-[#EAE5F3] text-slate-900"
                    : "bg-[#292A2D] border-white/10 text-white"
                )}
              >
                <div className="w-14 h-14 rounded-full bg-[#2B59C3] text-white text-base font-semibold tabular-nums flex items-center justify-center mx-auto shadow-sm">
                  {mins}:{secs}
                </div>

                <h4
                  id="idle-checkin-title"
                  className={cn(
                    "mt-4 text-center text-lg font-medium tracking-tight",
                    isBright ? "text-slate-900" : "text-white"
                  )}
                >
                  Are you still there?
                </h4>

                <p className={cn("mt-3 text-sm leading-relaxed", isBright ? "text-slate-600" : "text-[#BDC1C6]")}>
                  {idleWarningState.reason === 'duration'
                    ? 'This call has run for 60 minutes, so it will end automatically soon. Do you want to stay in this call?'
                    : idleWarningState.reason === 'solo'
                      ? "You're the only one here, so this call will end automatically soon. Do you want to stay in this call?"
                      : 'No activity has been detected, so this call will end automatically soon. Do you want to stay in this call?'}
                </p>

                <p className={cn("mt-3 text-xs", isBright ? "text-slate-500" : "text-[#9AA0A6]")}>
                  To stop seeing this, go to Settings &gt; General.
                </p>

                <div className="mt-6 flex items-center justify-end gap-5">
                  <button
                    type="button"
                    onClick={() => {
                      const wasSolo = remoteHumanCountRef.current === 0;
                      setIdleWarningState(null);
                      if (wasSolo && room) {
                        const myCreatorToken = getRoomCreatorToken(room) || '';
                        const myIdentity = localParticipant?.identity || '';
                        void buildLiveKitAuthHeaders().then((headers) =>
                          fetch('/api/livekit/end-room', {
                            method: 'POST',
                            headers,
                            body: JSON.stringify({ room, creatorToken: myCreatorToken, participantIdentity: myIdentity }),
                            keepalive: true,
                          })
                        ).catch(() => {});
                      }
                      void requestExitWithRecordingGuard(user ? '/dashboard' : '/', false);
                    }}
                    className={cn(
                      "px-2 py-1.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap",
                      isBright ? "text-[#2B59C3] hover:text-[#1E449E]" : "text-[#8AB4F8] hover:text-[#AECBFA]"
                    )}
                  >
                    Leave now
                  </button>
                  <button
                    type="button"
                    onClick={cancelIdleCountdown}
                    className={cn(
                      "px-2 py-1.5 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap",
                      isBright ? "text-[#2B59C3] hover:text-[#1E449E]" : "text-[#8AB4F8] hover:text-[#AECBFA]"
                    )}
                  >
                    Stay in the call
                  </button>
                </div>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Leave Call Confirmation Modal */}
      <AnimatePresence>
        {leaveConfirmModalOpen && (
          <div
            className={cn("fixed inset-0 backdrop-blur-sm z-[245] flex items-center justify-center p-4", isBright ? "bg-slate-900/30" : "bg-black/65")}
            onClick={() => setLeaveConfirmModalOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "w-full max-w-sm rounded-3xl shadow-2xl p-6 space-y-5 border",
                isBright ? "bg-white text-slate-900 border-[#EAE5F3]" : "bg-[#1C1B24] text-white border-white/10"
              )}
            >
              <div className="space-y-1.5">
                <h3 className={cn("font-serif text-lg font-semibold", isBright ? "text-slate-900" : "text-white")}>Leave this meeting?</h3>
                <p className={cn("text-xs leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
                  Are you sure you want to exit the call?
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLeaveConfirmModalOpen(false);
                    void requestExitWithRecordingGuard(user ? '/dashboard' : '/', false);
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 bg-[#ea4335] hover:bg-[#d93025] text-white rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  Leave Call
                </button>
                {hasAdminAuthority && (
                  <button
                    type="button"
                    onClick={() => {
                      setLeaveConfirmModalOpen(false);
                      void requestExitWithRecordingGuard(user ? '/dashboard' : '/', true);
                    }}
                    className={cn(
                      "w-full min-h-[44px] px-4 py-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                      isBright ? "bg-rose-50 hover:bg-rose-100 text-rose-700" : "bg-rose-500/15 hover:bg-rose-500/25 text-rose-200"
                    )}
                  >
                    End Meeting for Everyone
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLeaveConfirmModalOpen(false)}
                  className={cn(
                    "w-full min-h-[44px] px-4 py-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                    isBright ? "bg-[#F5F1FC] hover:bg-[#EAE5F3] text-slate-700" : "bg-[#25242E] hover:bg-[#2E2D38] text-slate-200 border border-white/10"
                  )}
                >
                  Stay in Call
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Active Recording Exit Guard Modal */}
      <AnimatePresence>
        {recordingExitModal?.open && (
          <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[250] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className={cn(
                "w-full max-w-md rounded-3xl shadow-2xl p-6 space-y-5 border",
                isBright ? "bg-white text-slate-900 border-[#EAE5F3]" : "bg-[#1C1B24] text-white border-white/10"
              )}
            >
              <div className="space-y-1">
                <h3 className={cn("font-serif text-lg font-semibold", isBright ? "text-slate-900" : "text-white")}>Recording in Progress</h3>
                <p className={cn("text-xs leading-relaxed", isBright ? "text-slate-600" : "text-slate-300")}>
                  You have an active recording running. Download it before leaving so your recording is not lost.
                </p>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoDownloadRecording}
                  onChange={(e) => toggleAutoDownloadRecording(e.target.checked)}
                  className="mt-0.5 rounded border-neutral-300 text-[#5B2E91] focus:ring-[#5B2E91]/30 cursor-pointer"
                />
                <span className={cn("text-xs leading-relaxed", isBright ? "text-slate-700" : "text-slate-300")}>
                  Always auto-download recordings when leaving, ending a meeting, or closing this tab
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSavingRecordingBeforeExit}
                  onClick={() => setRecordingExitModal(null)}
                  className={cn(
                    "px-3.5 py-2 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap transition-colors",
                    isBright ? "bg-[#F5F1FC] hover:bg-[#EAE5F3] text-slate-700" : "bg-[#25242E] hover:bg-[#2E2D38] text-slate-200 border border-white/10"
                  )}
                >
                  Stay in Call
                </button>
                <button
                  type="button"
                  disabled={isSavingRecordingBeforeExit}
                  onClick={async () => {
                    const { destination, isEndForAll } = recordingExitModal;
                    setRecordingExitModal(null);
                    meetingRecorderRef.current?.cleanup();
                    meetingRecorderRef.current = null;
                    setRecordingStatus('idle');
                    onRecordingChange?.(false);
                    await executeExitAction(destination, isEndForAll);
                  }}
                  className={cn(
                    "px-3.5 py-2 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap transition-colors",
                    isBright ? "bg-rose-50 hover:bg-rose-100 text-rose-700" : "bg-rose-500/15 hover:bg-rose-500/25 text-rose-200"
                  )}
                >
                  Discard & Leave
                </button>
                <button
                  type="button"
                  disabled={isSavingRecordingBeforeExit}
                  onClick={async () => {
                    const { destination, isEndForAll } = recordingExitModal;
                    setIsSavingRecordingBeforeExit(true);
                    try {
                      await stopAndSaveRecordingNow();
                    } finally {
                      setIsSavingRecordingBeforeExit(false);
                    }
                    setRecordingExitModal(null);
                    await executeExitAction(destination, isEndForAll);
                  }}
                  className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {isSavingRecordingBeforeExit ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                  <span>{isSavingRecordingBeforeExit ? 'Finalizing...' : 'Download & Leave'}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <MeetingPictureInPicture
        ref={pipRef}
        activeTrack={activeSpeakerTrack || visibleTracks[0] || null}
        allTracks={processedTracks}
        participantCount={remoteParticipants.length + 1}
        roomTitle={meetingDetails?.title || room}
        isMicEnabled={localParticipant.isMicrophoneEnabled}
        isCamEnabled={localParticipant.isCameraEnabled}
        onToggleMic={() => {
          void toggleMicrophone();
        }}
        onToggleCam={async () => {
          try {
            const target = !localParticipant.isCameraEnabled;
            setIsCamEnabled(target);
            await localParticipant.setCameraEnabled(target, target ? {
              ...(selectedVideoId && selectedVideoId !== 'default' ? { deviceId: selectedVideoId } : {}),
              facingMode,
              resolution: getCameraVideoPreset(selectedResolution, streamProfile === 'high'),
            } : undefined);
          } catch {}
        }}
        onLeave={() => setLeaveConfirmModalOpen(true)}
        autoPipEnabled={autoPipOnTabLeave}
        showMedia={pipShowMedia}
        onToggleShowMedia={togglePipShowMedia}
        preferScreenShare={pipPreferScreenShare}
        onTogglePreferScreenShare={togglePipPreferScreenShare}
        switchCooldownSec={pipSwitchCooldownSec}
        onChangeSwitchCooldownSec={updatePipSwitchCooldownSec}
        videoMirroring={videoMirroring}
        onPiPStateChange={setIsPiPActive}
        theme={meetingTheme}
      />

      <RoomAudioRenderer volume={effectiveAudioVolume} muted={isRoomSpeakerMuted} />

      {/* Autoplay / Browser Speaker Audio Unlock Banner */}
      <AnimatePresence>
        {isAudioPlaybackBlocked && !isRoomSpeakerMuted && (
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 18 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className={cn(
              "fixed left-1/2 -translate-x-1/2 z-[95] flex items-center gap-3 px-4 py-2 rounded-full shadow-xl backdrop-blur-xl max-w-[calc(100vw-2rem)]",
              isToolbarCollapsed ? "bottom-16" : "bottom-[84px] sm:bottom-[94px]",
              isBright ? "bg-white/96 text-slate-900 border border-neutral-200/80" : "bg-[#1C1B24]/96 text-slate-100 border border-white/10"
            )}
          >
            <Volume2 size={15} className="text-[#5B2E91] shrink-0" />
            <span className="text-xs font-medium whitespace-nowrap truncate">
              Speaker audio paused by browser
            </span>
            <button
              type="button"
              onClick={async () => {
                unlockMobileBackgroundAudio();
                unlockMeetingAudioContext(ultraCleanAudio ? 48000 : undefined);
                try {
                  if (lkRoom && typeof lkRoom.startAudio === 'function') {
                    await lkRoom.startAudio();
                  }
                } catch {}
                keepMobileBackgroundAudioAlive({
                  audioCtx: audioSmoothCtxRef.current,
                  lkRoom,
                  allowRemotePlayback: true,
                });
                setIsAudioPlaybackBlocked(Boolean(lkRoom && lkRoom.canPlaybackAudio === false));
              }}
              className="px-3.5 py-1 rounded-full text-[11px] font-semibold bg-[#5B2E91] hover:bg-[#4B247A] text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Enable Audio
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Laptop Customizable Vertical Wheel Quick Dock */}
      {!isWorkspaceMaximized && isAdmitted && (
        <MeetingWheelDock
          pinnedItems={wheelDockItems}
          onChangePinnedItems={handleUpdateWheelDockItems}
          activeTab={activeTab}
          activeNotesSubTab={notesPanelTab}
          isCaptionsEnabled={isCaptionsEnabled}
          recordingStatus={recordingStatus}
          recordingSeconds={recordingSeconds}
          isStreaming={isStreaming}
          hasAdminAuthority={hasAdminAuthority}
          canRecord={isHost || (isCoHost && allowCoHostRecord)}
          unreadChatCount={unreadChatCount}
          pendingCount={pendingParticipants.length}
          sharedFilesCount={sharedFiles.length}
          onSelectFeature={handleWheelDockSelect}
          onStartRecording={handleStartRecordingAction}
          onPauseRecording={handlePauseRecordingAction}
          onResumeRecording={handleResumeRecordingAction}
          onStopRecording={handleStopRecordingAction}
          theme={meetingTheme}
        />
      )}

      {/* Same-room nearby device echo prevention prompt (short auto-dismissing bottom slide-up) */}
      <AnimatePresence>
        {duplicateInRoom && !isRoomSpeakerMuted && !dismissedSameRoomEchoBanner && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className={cn(
              "fixed left-1/2 -translate-x-1/2 z-[90] flex items-center gap-2.5 px-4 py-2 rounded-full shadow-xl max-w-[calc(100vw-2rem)]",
              isToolbarCollapsed ? "bottom-16" : "bottom-[84px] sm:bottom-[94px]",
              isBright ? "bg-white/95 text-slate-900" : "bg-[#1C1D22] text-slate-200"
            )}
          >
            <VolumeX size={14} className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/80")} />
            <span className="text-xs whitespace-nowrap truncate">
              <span className="sm:hidden">Same-room audio detected</span>
              <span className="hidden sm:inline">Nearby device detected — mute speaker?</span>
            </span>
            <button
              type="button"
              onClick={() => setIsRoomSpeakerMuted(true)}
              className={cn(
                "px-3 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0",
                isBright ? "bg-slate-900 hover:bg-slate-800 text-white" : "bg-white text-slate-900 hover:bg-white/90"
              )}
            >
              Mute
            </button>
            <button
              type="button"
              onClick={() => setDismissedSameRoomEchoBanner(true)}
              className={cn("p-1 rounded-lg cursor-pointer shrink-0", isBright ? "text-slate-400 hover:text-slate-700" : "text-slate-400 hover:text-white")}
              aria-label="Dismiss"
            >
              <X size={12} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Portrait Clean Top Header Bar */}
      {!isWorkspaceMaximized && isAdmitted && !isRoomLockedBlocked && isPortraitMobile && (
        <header
          className={cn(
            "fixed top-0 inset-x-0 px-3.5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2 select-none transition-colors duration-200",
            isBright
              ? "bg-[#FBFBFA]/92 text-slate-900"
              : "bg-[#13111C]/90 text-white",
            isThemeTipOpen ? "z-[250]" : "z-[72]"
          )}
        >
          <button
            type="button"
            onClick={() => navigateSidebar('info', null)}
            className="min-w-0 flex flex-col items-start text-left cursor-pointer py-0.5 pr-2"
            title="Meeting details"
          >
            <span className="flex items-center gap-1 max-w-full">
              <span className="text-[16px] font-semibold tracking-tight truncate max-w-[190px]">
                {meetingDetails?.title || `Meeting ${room}`}
              </span>
              <ChevronDown size={15} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
            </span>
            <span className={cn(
              "text-[12px] font-normal tabular-nums flex items-center gap-1.5 leading-tight",
              isBright ? "text-slate-500" : "text-white/65"
            )}>
              <CallElapsedClock />
              <span aria-hidden="true">·</span>
              <span>{remoteParticipants.length + 1} in call</span>
            </span>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            {onChangeMeetingTheme && (
              <button
                type="button"
                data-tour="mobile-theme-btn"
                onClick={() => {
                  onChangeMeetingTheme(isBright ? 'dark' : 'light');
                  if (isThemeTipOpen) dismissThemeTip();
                }}
                className={cn(
                  "relative w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer",
                  isBright
                    ? "text-slate-700 hover:bg-slate-200/70"
                    : "text-white/85 hover:bg-white/10",
                  isThemeTipOpen && cn(
                    "ring-2 ring-offset-2",
                    isBright ? "ring-slate-500 ring-offset-[#FBFBFA]" : "ring-white/70 ring-offset-[#13111C]"
                  )
                )}
                title={isBright ? "Switch to dark theme" : "Switch to bright theme"}
                aria-label={isBright ? "Switch to dark theme" : "Switch to bright theme"}
              >
                {isBright ? <Moon size={19} /> : <Sun size={19} />}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                const nextMuted = !isRoomSpeakerMuted;
                setIsRoomSpeakerMuted(nextMuted);
                setToastMessage(nextMuted ? 'Room speaker muted' : 'Room speaker unmuted');
                setTimeout(() => setToastMessage(null), 2000);
              }}
              className={cn(
                "w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer",
                isRoomSpeakerMuted
                  ? (isBright ? "bg-slate-200/80 text-slate-900" : "bg-white/15 text-white")
                  : (isBright ? "text-slate-700 hover:bg-slate-200/70" : "text-white/85 hover:bg-white/10")
              )}
              title={isRoomSpeakerMuted ? "Unmute room speaker" : "Mute room speaker"}
              aria-label={isRoomSpeakerMuted ? "Unmute room speaker" : "Mute room speaker"}
            >
              {isRoomSpeakerMuted ? <VolumeX size={19} /> : <Volume2 size={19} />}
            </button>

            <button
              type="button"
              onClick={async () => {
                if (localParticipant?.isCameraEnabled) {
                  await handleFlipCamera();
                  return;
                }
                if (stageItems.length > 1) {
                  const nextMode = computedLayout === 'tiled' ? 'imo' : 'tiled';
                  setLayoutMode(nextMode);
                  setToastMessage(nextMode === 'tiled' ? 'Grid view' : 'Speaker view');
                  setTimeout(() => setToastMessage(null), 1800);
                  return;
                }
                if (isPiPActive) {
                  await pipRef.current?.closePiP();
                  return;
                }
                const opened = await pipRef.current?.openPiP();
                if (!opened) {
                  setToastMessage('Turn on camera to flip lenses, or add participants to switch view');
                  setTimeout(() => setToastMessage(null), 2400);
                }
              }}
              className={cn(
                "w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer",
                isPiPActive
                  ? (isBright ? "bg-slate-200/80 text-slate-900" : "bg-white/15 text-white")
                  : (isBright ? "text-slate-700 hover:bg-slate-200/70" : "text-white/85 hover:bg-white/10")
              )}
              title={
                localParticipant?.isCameraEnabled
                  ? "Flip camera"
                  : stageItems.length > 1
                    ? "Switch layout"
                    : "Floating mini view"
              }
              aria-label={
                localParticipant?.isCameraEnabled
                  ? "Flip camera"
                  : stageItems.length > 1
                    ? "Switch layout"
                    : "Floating mini view"
              }
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="3" width="12" height="12" rx="3" />
                <path d="M9 15v3a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3v-6a3 3 0 0 0-3-3h-3" />
              </svg>
            </button>
          </div>
        </header>
      )}

      {/* Top-Right Call Count Pill & Quick Theme Toggle (Desktop & Landscape) */}
      {!isWorkspaceMaximized && isAdmitted && !isRoomLockedBlocked && !isPortraitMobile && onChangeMeetingTheme && (
        <div
          style={!isMobileLandscape && isSidebarOpenOnDesktop ? { right: `calc(${sidebarWidthStyle} + 12px)` } : undefined}
          className={cn(
            "fixed top-3 flex items-center gap-2 select-none transition-all duration-200",
            isMobileLandscape ? "right-[82px] sm:right-[92px]" : "right-3",
            isThemeTipOpen ? "z-[250]" : "z-[72]"
          )}
        >
          <div
            className={cn(
              "h-9 px-3 rounded-full flex items-center gap-1.5 text-xs font-medium border",
              isBright
                ? "bg-white/95 border-neutral-200/80 text-slate-900 shadow-xs"
                : "bg-[#1C1D22]/95 border-white/10 text-white/95 shadow-md"
            )}
          >
            <Users size={13} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/80")} />
            <span className="tabular-nums whitespace-nowrap">{remoteParticipants.length + 1} in call</span>
          </div>
          <button
            type="button"
            data-tour="theme-toggle-btn"
            onClick={() => {
              onChangeMeetingTheme(isBright ? 'dark' : 'light');
              if (isThemeTipOpen) dismissThemeTip();
            }}
            className={cn(
              "relative w-9 h-9 rounded-full flex items-center justify-center transition-colors duration-150 cursor-pointer select-none border",
              isBright
                ? "bg-white/95 border-neutral-200/80 text-slate-700 hover:bg-stone-50 hover:border-slate-300 shadow-xs"
                : "bg-[#1C1D22]/95 border-white/10 text-white/85 hover:bg-[#25262C] shadow-md",
              isThemeTipOpen && cn(
                "ring-2 ring-offset-2",
                isBright ? "ring-slate-900/60 ring-offset-[#FBFBFA]" : "ring-emerald-200/80 ring-offset-[#13111C]"
              )
            )}
            title={isBright ? "Switch to dark theme" : "Switch to bright theme"}
            aria-label={isBright ? "Switch to dark theme" : "Switch to bright theme"}
          >
            {isBright ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </div>
      )}

      {/* One-Time (Per Account + Per Browser) Theme Switcher Highlight Pop-up (Desktop) & Slide-up (Mobile) */}
      <ThemeTipTrigger
        eligible={
          shouldShowThemeTip &&
          isAdmitted &&
          !isRoomLockedBlocked &&
          connectionState === ConnectionState.Connected &&
          !isWorkspaceMaximized &&
          !isDuplicateSessionOpen &&
          !showMeetingTour &&
          !activeTab &&
          !themeTipDismissedLocallyRef.current
        }
        onOpen={openThemeTip}
      />

      <AnimatePresence>
        {isThemeTipOpen && !showMeetingTour && (
          <>
            <motion.div
              key="theme-tip-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={dismissThemeTip}
              className={cn(
                "fixed inset-0 z-[240]",
                isBright ? "bg-slate-950/25 backdrop-blur-[1.5px]" : "bg-black/50 backdrop-blur-[1.5px]"
              )}
            />

            {isPortraitMobile ? (
              <motion.div
                key="theme-tip-mobile-sheet"
                initial={{ y: '100%', opacity: 0.95 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: '100%', opacity: 0 }}
                transition={{ type: 'spring', damping: 30, stiffness: 320 }}
                role="dialog"
                aria-modal="true"
                aria-label="Room appearance"
                className="fixed inset-x-0 bottom-0 z-[248] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pointer-events-none"
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "pointer-events-auto max-w-md mx-auto rounded-2xl p-5 shadow-2xl border",
                    isBright
                      ? "bg-white text-slate-900 border-neutral-200/80"
                      : "bg-[#18181F] text-slate-100 border-white/12"
                  )}
                >
                  <div className="mx-auto mb-3.5 h-1 w-9 rounded-full bg-neutral-300/60 dark:bg-white/20" />
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={cn(
                          "w-8 h-8 rounded-xl flex items-center justify-center shrink-0",
                          isBright ? "bg-stone-100 text-slate-700" : "bg-white/10 text-slate-200"
                        )}
                      >
                        {isBright ? <Moon size={16} /> : <Sun size={16} />}
                      </div>
                      <h4 className="text-[15px] font-semibold tracking-tight truncate">
                        Switch room appearance
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={dismissThemeTip}
                      aria-label="Close"
                      className={cn(
                        "w-7 h-7 rounded-lg flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0",
                        isBright ? "text-slate-400 hover:text-slate-700 hover:bg-stone-100" : "text-slate-400 hover:text-white hover:bg-white/10"
                      )}
                    >
                      <X size={15} />
                    </button>
                  </div>

                  <p className={cn(
                    "mt-2.5 text-[13px] leading-relaxed",
                    isBright ? "text-slate-600" : "text-slate-300"
                  )}>
                    Tap the top-right theme icon anytime to switch between Bright and Dark mode.
                  </p>

                  <div className="mt-5 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={dismissThemeTip}
                      className={cn(
                        "flex-1 py-2.5 px-4 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer whitespace-nowrap truncate",
                        isBright
                          ? "border-neutral-200 text-slate-700 hover:bg-stone-50"
                          : "border-white/12 text-slate-200 hover:bg-white/10"
                      )}
                    >
                      Keep {isBright ? 'Bright' : 'Dark'}
                    </button>
                    {onChangeMeetingTheme && (
                      <button
                        type="button"
                        onClick={handleTryOtherThemeFromTip}
                        className={cn(
                          "flex-1 py-2.5 px-4 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap truncate",
                          isBright
                            ? "bg-slate-900 hover:bg-slate-800 text-white"
                            : "bg-emerald-50 hover:bg-white text-emerald-900"
                        )}
                      >
                        {isBright ? 'Try Dark' : 'Try Bright'}
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="theme-tip-desktop-popup"
                initial={{ opacity: 0, y: -6, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={{ duration: 0.15 }}
                role="dialog"
                aria-modal="true"
                aria-label="Room appearance"
                style={!isMobileLandscape && isSidebarOpenOnDesktop ? { right: `calc(${sidebarWidthStyle} + 12px)` } : undefined}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "fixed top-[58px] w-[312px] max-w-[calc(100vw-24px)] z-[248] rounded-2xl p-5 shadow-2xl border",
                  isMobileLandscape ? "right-[82px] sm:right-[92px]" : "right-3",
                  isBright
                    ? "bg-white text-slate-900 border-neutral-200/80 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.16)]"
                    : "bg-[#18181F] text-slate-100 border-white/12 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.65)]"
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={cn(
                        "w-8 h-8 rounded-xl flex items-center justify-center shrink-0",
                        isBright ? "bg-stone-100 text-slate-700" : "bg-white/10 text-slate-200"
                      )}
                    >
                      {isBright ? <Moon size={15} /> : <Sun size={15} />}
                    </div>
                    <h4 className="text-[15px] font-semibold tracking-tight truncate">
                      Switch room theme
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={dismissThemeTip}
                    aria-label="Close"
                    className={cn(
                      "w-7 h-7 -mr-1 -mt-1 rounded-lg flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0",
                      isBright ? "text-slate-400 hover:text-slate-700 hover:bg-stone-100" : "text-slate-400 hover:text-white hover:bg-white/10"
                    )}
                  >
                    <X size={15} />
                  </button>
                </div>

                <p className={cn(
                  "mt-2.5 text-[13px] leading-relaxed",
                  isBright ? "text-slate-600" : "text-slate-300"
                )}>
                  Use the highlighted button above anytime to toggle between Bright and Dark mode.
                </p>

                <div className={cn(
                  "mt-4 pt-3.5 border-t flex items-center justify-end gap-2",
                  isBright ? "border-neutral-200/60" : "border-white/10"
                )}>
                  <button
                    type="button"
                    onClick={dismissThemeTip}
                    className={cn(
                      "px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer whitespace-nowrap truncate",
                      isBright
                        ? "border-neutral-200 text-slate-700 hover:bg-stone-50"
                        : "border-white/12 text-slate-200 hover:bg-white/10"
                    )}
                  >
                    Got it
                  </button>
                  {onChangeMeetingTheme && (
                    <button
                      type="button"
                      onClick={handleTryOtherThemeFromTip}
                      className={cn(
                        "px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap truncate",
                        isBright
                          ? "bg-slate-900 hover:bg-slate-800 text-white"
                          : "bg-emerald-50 hover:bg-white text-emerald-900"
                      )}
                    >
                      {isBright ? 'Try Dark' : 'Try Bright'}
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </>
        )}
      </AnimatePresence>

      {/* One-Time Responsive Meeting Onboarding Tour (strictly sequenced after theme tip) */}
      <MeetingTourTrigger
        ready={
          isAdmitted &&
          !isRoomLockedBlocked &&
          connectionState === ConnectionState.Connected &&
          !isWorkspaceMaximized &&
          !isDuplicateSessionOpen &&
          !activeTab &&
          !isThemeTipOpen &&
          !shouldShowThemeTip
        }
        onTrigger={openMeetingTour}
      />

      <SpotlightTour
        isOpen={showMeetingTour && !isThemeTipOpen}
        onClose={completeMeetingTour}
        theme={meetingTheme}
        steps={(isPortraitMobile
          ? [
              {
                id: 'mobile-mic',
                title: 'Mic & audio sources',
                description: 'Tap the mic to mute or unmute, or open its menu to stream tab or app audio.',
                selector: ['[data-tour="mic-btn"]'],
              },
              {
                id: 'mobile-more',
                title: 'Tools, notes & recording',
                description: 'Open More to record the call, share your screen, take notes, or open the workspace.',
                selector: ['[data-tour="dock-more"]'],
              },
              {
                id: 'mobile-theme',
                title: 'Switch theme anytime',
                description: 'Toggle between Bright and Dark room modes from the top bar whenever you want.',
                selector: ['[data-tour="mobile-theme-btn"]', '[data-tour="theme-toggle-btn"]'],
              },
            ]
          : [
              {
                id: 'record',
                title: 'Record your meeting',
                description: 'Click REC on the dock to capture video (MP4) or audio only (MP3).',
                selector: ['[data-tour="wheel-recording"]', '[data-tour="dock-more"]'],
              },
              {
                id: 'screen-share',
                title: 'Screen share & app audio',
                description: 'Share a screen, window, or tab, or open the arrow menu for App audio only.',
                selector: ['[data-tour="screen-share-btn"]', '[data-tour="mic-btn"]'],
              },
              {
                id: 'slides',
                title: 'Present slides on stage',
                description: 'Open Stage Media from the dock to show slides, PDFs, or images on screen.',
                selector: ['[data-tour="wheel-stage"]', '[data-tour="meeting-tools-btn"]'],
              },
              {
                id: 'notes-transcript',
                title: 'Notes & live transcript',
                description: 'Take structured notes and capture spoken transcripts you can download later.',
                selector: ['[data-tour="wheel-notes"]', '[data-tour="wheel-transcript"]'],
              },
              {
                id: 'app-audio',
                title: 'Mic & background audio',
                description: 'Open the mic arrow menu to stream audio from any app or browser tab.',
                selector: ['[data-tour="mic-btn"]'],
              },
            ]) satisfies TourStep[]}
      />
    </div>
  );
}

function ThemeTipTrigger({
  eligible,
  onOpen,
}: {
  eligible: boolean;
  onOpen: () => void;
}) {
  useEffect(() => {
    if (!eligible) return;
    const timer = setTimeout(() => {
      onOpen();
    }, 550);
    return () => clearTimeout(timer);
  }, [eligible, onOpen]);
  return null;
}

function MeetingTourTrigger({
  ready,
  onTrigger,
}: {
  ready: boolean;
  onTrigger: () => void;
}) {
  useEffect(() => {
    if (!ready) return;
    try {
      if (localStorage.getItem('forum_onboarding_meeting_v1') === 'done') {
        return;
      }
    } catch {
      return;
    }
    const timer = setTimeout(() => {
      onTrigger();
    }, 750);
    return () => clearTimeout(timer);
  }, [ready, onTrigger]);
  return null;
}

const AVATAR_STUDIO_PALETTES = [
  { bg: 'bg-[#1d6352]', glow: 'rgba(29, 99, 82, 0.16)' },
  { bg: 'bg-[#364d7c]', glow: 'rgba(54, 77, 124, 0.16)' },
  { bg: 'bg-[#7a4b3a]', glow: 'rgba(122, 75, 58, 0.16)' },
  { bg: 'bg-[#5c4775]', glow: 'rgba(92, 71, 117, 0.16)' },
  { bg: 'bg-[#2c6473]', glow: 'rgba(44, 100, 115, 0.16)' },
  { bg: 'bg-[#7a5d2e]', glow: 'rgba(122, 93, 46, 0.16)' },
];

function getStudioAvatarPalette(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_STUDIO_PALETTES[hash % AVATAR_STUDIO_PALETTES.length];
}

const CustomParticipantTile = React.memo(function CustomParticipantTile({
  trackRef,
  targetKey,
  localIdentity,
  localDisplayName,
  canClearAllAnnotations,
  screenStrokes,
  remoteLiveStrokes,
  screenLasers,
  onAddScreenStroke,
  onBroadcastLiveScreenStroke,
  onBroadcastScreenLaser,
  onUndoMyScreenAnnotation,
  onClearScreenAnnotations,
  raisedHands,
  isPinned,
  isPinnedForAll,
  canPinForAll,
  onTogglePin,
  onTogglePinForAll,
  isSpotlighted,
  onSpotlight,
  onOpenPortfolio,
  mirror,
  aiVideoFilter,
  showName = true,
  isFocal,
  isCompact,
  isMiniCard,
  isMobilePortrait,
  isSeamlessStage,
  isBright = false,
  onContextMenu,
  onCopyIsolatedFeed,
  onSendFile,
}: any) {
  const { user } = useAuth();
  const isScreenShare = trackRef?.source === Track.Source.ScreenShare;
  const isLocalScreenShare = Boolean(isScreenShare && trackRef?.participant?.isLocal);
  const isSpeaking = useIsSpeaking(trackRef?.participant);
  const isVideoOff = isScreenShare && !isLocalScreenShare
    ? (!trackRef?.publication || trackRef.publication.isMuted)
    : (!trackRef?.publication || trackRef.publication.isMuted || !trackRef.publication.isEnabled);
  const isHandRaised = !isScreenShare && raisedHands?.[trackRef?.participant.identity];
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; isMobileSheet: boolean } | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const [showLocalScreenPreview, setShowLocalScreenPreview] = useState(false);

  useEffect(() => {
    if (!isLocalScreenShare || isVideoOff) {
      setShowLocalScreenPreview(false);
    }
  }, [isLocalScreenShare, isVideoOff]);

  // Pre-encode WebGL2 processor handles studio lighting without spawning duplicate hidden <video> loops per tile
  useFaceTracking(trackRef, false);

  // Parse metadata for avatar
  const metadata = useMemo(() => {
    try {
      return JSON.parse(trackRef?.participant.metadata || "{}");
    } catch {
      return {};
    }
  }, [trackRef?.participant.metadata]);

  const userAvatar = getHighResAvatarUrl((trackRef?.participant.isLocal && user?.photoURL) ? user.photoURL : metadata.avatar);
  const displayLabel = trackRef?.participant?.identity?.split('#')[0] || 'Participant';
  const avatarPalette = useMemo(
    () => getStudioAvatarPalette(displayLabel || trackRef?.participant?.identity || 'Forum'),
    [displayLabel, trackRef?.participant?.identity]
  );

  const openTileMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isMenuOpen) {
      setIsMenuOpen(false);
      return;
    }
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const isMobileSheet = vw < 768;
    if (isMobileSheet || !menuTriggerRef.current) {
      setMenuPos({ top: 0, left: 0, isMobileSheet: true });
    } else {
      const rect = menuTriggerRef.current.getBoundingClientRect();
      const menuWidth = 244;
      const estimatedMenuHeight = 280;
      const left = Math.max(12, Math.min(vw - menuWidth - 12, rect.right - menuWidth));
      const openAbove = rect.bottom + 8 + estimatedMenuHeight > vh - 16;
      const top = openAbove
        ? Math.max(12, rect.top - estimatedMenuHeight - 8)
        : Math.min(vh - estimatedMenuHeight - 12, rect.bottom + 8);
      setMenuPos({ top, left, isMobileSheet: false });
    }
    setIsMenuOpen(true);
  };

  return (
    <div 
      data-participant-identity={trackRef?.participant?.identity}
      data-track-source={isScreenShare ? 'screen' : 'camera'}
      onContextMenu={(e) => {
        if (onContextMenu && !isCompact) {
          e.preventDefault();
          onContextMenu(e);
        }
      }}
      className={cn(
        "group relative w-full h-full overflow-hidden transition-colors duration-150 select-none flex items-center justify-center",
        isSeamlessStage
          ? cn("rounded-none", isBright ? "bg-transparent" : "bg-[#13111C]")
          : cn(
              isMobilePortrait ? "rounded-xl" : "rounded-2xl",
              isBright
                ? "bg-[#F4F2F8]"
                : "bg-[#1C1D22]"
            ),
        !isSeamlessStage && !isScreenShare && isSpeaking
          ? "ring-2 ring-emerald-500"
          : ""
      )}
    >
      {isVideoOff ? (
        <div
          className={cn(
            "absolute inset-0 flex items-center justify-center",
            isSeamlessStage
              ? (isBright ? "bg-transparent" : "bg-[#13111C]")
              : (isBright ? "bg-[#F4F2F8]" : "bg-[#1C1D22]"),
            isCompact ? "pb-5" : isMiniCard ? "pb-7" : isSeamlessStage ? "pb-10" : "pb-5"
          )}
        >
          {userAvatar ? (
            <div className={cn(
              isSeamlessStage
                ? "w-36 h-36 sm:w-40 sm:h-40 shrink-0"
                : isCompact
                  ? "h-[46%] max-h-[42px] min-h-[26px] shrink-0 aspect-square"
                  : isMiniCard
                    ? "h-[42%] max-h-[56px] min-h-[34px] shrink-0 aspect-square"
                    : isFocal 
                      ? "h-[44%] max-h-[124px] min-h-[48px] shrink-0 aspect-square" 
                      : "h-[48%] max-h-[92px] min-h-[40px] shrink-0 aspect-square",
              "rounded-full overflow-hidden"
            )}>
              <img src={userAvatar} alt="Avatar" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
            </div>
          ) : (
            <div className={cn(
              isSeamlessStage
                ? "w-36 h-36 sm:w-40 sm:h-40 shrink-0 text-5xl"
                : isCompact
                  ? "h-[46%] max-h-[42px] min-h-[26px] shrink-0 aspect-square text-xs sm:text-sm"
                  : isMiniCard
                    ? "h-[42%] max-h-[56px] min-h-[34px] shrink-0 aspect-square text-lg"
                    : isFocal 
                      ? "h-[44%] max-h-[124px] min-h-[48px] shrink-0 aspect-square text-2xl sm:text-3xl" 
                      : "h-[48%] max-h-[92px] min-h-[40px] shrink-0 aspect-square text-xl sm:text-2xl",
              "rounded-full flex items-center justify-center font-semibold text-white",
              avatarPalette.bg
            )}>
              {displayLabel.charAt(0).toUpperCase()}
            </div>
          )}
        </div>
      ) : isScreenShare ? (
        <ScreenShareStageLayer
          trackRef={trackRef}
          targetKey={targetKey || `${trackRef?.participant?.identity || 'screen'}::screen`}
          isCompact={Boolean(isCompact || isMiniCard)}
          isSeamlessStage={Boolean(isSeamlessStage)}
          theme={isBright ? 'light' : 'dark'}
          isLocalScreenShare={isLocalScreenShare}
          showLocalScreenPreview={showLocalScreenPreview}
          onShowLocalScreenPreview={() => setShowLocalScreenPreview(true)}
          onHideLocalScreenPreview={() => setShowLocalScreenPreview(false)}
          localIdentity={localIdentity || ''}
          localName={localDisplayName || 'You'}
          canClearAll={Boolean(canClearAllAnnotations)}
          strokes={screenStrokes || []}
          remoteLiveStrokes={remoteLiveStrokes || {}}
          lasers={screenLasers || []}
          onAddStroke={onAddScreenStroke || (() => {})}
          onBroadcastLiveStroke={onBroadcastLiveScreenStroke || (() => {})}
          onBroadcastLaser={onBroadcastScreenLaser || (() => {})}
          onUndoLastMine={onUndoMyScreenAnnotation || (() => {})}
          onClearAnnotations={onClearScreenAnnotations || (() => {})}
        />
      ) : (
        <div 
          className={cn(
            "relative w-full h-full flex items-center justify-center transition-all duration-200",
            isSeamlessStage ? (isBright ? "bg-transparent" : "bg-[#13111C]") : (isBright ? "bg-[#F4F2F8]" : "bg-[#1C1D22]"),
            mirror ? "scale-x-[-1]" : ""
          )}
          style={{
            filter: aiVideoFilter || 'none'
          }}
        >
          <VideoTrack 
            trackRef={trackRef} 
            className={cn(
              "w-full h-full transition-[object-position] duration-150 ease-out",
              isSeamlessStage ? (isBright ? "bg-transparent" : "bg-[#13111C]") : (isBright ? "bg-[#F4F2F8]" : "bg-[#1C1D22]"),
              isMobilePortrait ? "object-cover" : "object-contain"
            )}
            style={{
              objectPosition: 'center center'
            }}
          />
        </div>
      )}

      {/* Overlay Info */}
      {showName && (
        onOpenPortfolio && !isCompact ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenPortfolio();
            }}
            title="View profile"
            className={cn(
              "absolute flex items-center gap-1.5 transition-colors cursor-pointer z-10",
              "bottom-2 sm:bottom-3 left-2 sm:left-3 px-2.5 sm:px-3 py-1 sm:py-1.5",
              isSeamlessStage ? "rounded-lg" : "rounded-xl",
              isBright
                ? "bg-white/92 hover:bg-white text-slate-900 shadow-xs"
                : (isSeamlessStage ? "bg-[#1C1D22]/90 hover:bg-[#25262C] text-white" : "bg-black/55 hover:bg-black/75 text-white"),
              isScreenShare && !isMiniCard
                ? "max-w-[calc(100%-195px)] sm:max-w-[calc(100%-260px)]"
                : "max-w-[calc(100%-16px)]"
            )}
          >
            {isScreenShare ? (
              <MonitorUp size={13} className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/80")} />
            ) : !trackRef?.participant.isMicrophoneEnabled ? (
              <MicOff size={13} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/70")} />
            ) : isSpeaking ? (
              <div className={cn("forum-soundbar", isBright ? "[&>span]:!bg-slate-800" : "[&>span]:!bg-white")}>
                <span />
                <span />
                <span />
              </div>
            ) : (
              <Mic size={13} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
            )}
            <span className={cn("font-medium truncate min-w-0 text-[12px] sm:text-[13px]", isBright ? "text-slate-900" : "text-white")}>
              {isScreenShare
                ? (trackRef?.participant.isLocal ? "Your screen" : `${displayLabel}'s screen`)
                : `${displayLabel}${trackRef?.participant.isLocal ? " (You)" : ""}`}
            </span>
          </button>
        ) : (
          <div className={cn(
            "absolute flex items-center gap-1.5 pointer-events-none z-10",
            isSeamlessStage ? "rounded-lg" : "rounded-xl",
            isBright
              ? "bg-white/92 text-slate-900 shadow-xs"
              : (isSeamlessStage ? "bg-[#1C1D22]/90 text-white" : "bg-black/55 text-white"),
            isCompact
              ? "bottom-1.5 left-1.5 px-2 py-0.5 max-w-[calc(100%-12px)]"
              : cn(
                  "bottom-2 sm:bottom-3 left-2 sm:left-3 px-2.5 sm:px-3 py-1 sm:py-1.5",
                  isScreenShare && !isMiniCard
                    ? "max-w-[calc(100%-195px)] sm:max-w-[calc(100%-260px)]"
                    : "max-w-[calc(100%-16px)]"
                )
          )}>
            {isScreenShare ? (
              <MonitorUp size={isCompact ? 11 : 13} className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/80")} />
            ) : !trackRef?.participant.isMicrophoneEnabled ? (
              <MicOff size={isCompact ? 12 : 13} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/70")} />
            ) : isSpeaking ? (
              <div className={cn("forum-soundbar", isBright ? "[&>span]:!bg-slate-800" : "[&>span]:!bg-white")}>
                <span />
                <span />
                <span />
              </div>
            ) : (
              <Mic size={isCompact ? 11 : 13} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
            )}
            <span className={cn(
              "font-medium truncate min-w-0",
              isBright ? "text-slate-900" : "text-white",
              isCompact ? "text-[11px]" : "text-[12px] sm:text-[13px]"
            )}>
              {isScreenShare
                ? (trackRef?.participant.isLocal ? "Your screen" : `${displayLabel}'s screen`)
                : `${displayLabel}${trackRef?.participant.isLocal ? " (You)" : ""}`}
            </span>
          </div>
        )
      )}

      {/* Action Buttons — clean trigger without border clutter */}
      {!isCompact && (
        <div className={cn(
          "absolute top-2.5 right-2.5 flex items-center gap-1.5 transition-opacity duration-150 z-20",
          isMenuOpen || isPinned ? "opacity-100" : "opacity-85 sm:opacity-0 sm:group-hover:opacity-100"
        )}>
          {onTogglePin && (
            <button 
              type="button"
              onClick={(e) => { e.stopPropagation(); onTogglePin(); }}
              className={cn(
                "w-8 h-8 rounded-xl transition-colors cursor-pointer flex items-center justify-center",
                isPinned
                  ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-white/20 text-white hover:bg-white/30")
                  : (isBright ? "bg-white/90 text-slate-700 hover:bg-white hover:text-slate-900 shadow-xs" : "bg-black/50 text-white/75 hover:bg-black/70 hover:text-white")
              )}
              title={isPinned ? "Unpin" : "Pin for me"}
            >
              {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
          )}
          <button 
            ref={menuTriggerRef}
            type="button"
            onClick={openTileMenu}
            className={cn(
              "w-8 h-8 rounded-xl transition-colors cursor-pointer flex items-center justify-center",
              isMenuOpen
                ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-white/20 text-white")
                : (isBright ? "bg-white/90 text-slate-700 hover:bg-white hover:text-slate-900 shadow-xs" : "bg-black/50 text-white/80 hover:bg-black/70 hover:text-white")
            )}
            title="More options"
          >
            <MoreVertical size={15} />
          </button>
        </div>
      )}

      {/* Unclipped Portal Tile Action Menu (Slide-up Bottom Sheet on Mobile, Viewport-Clamped Menu on Desktop) */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {isMenuOpen && menuPos && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className={cn(
                  "fixed inset-0 z-[210] cursor-default",
                  menuPos.isMobileSheet
                    ? (isBright ? "bg-slate-900/25 backdrop-blur-xs" : "bg-black/55")
                    : "bg-transparent"
                )}
                onClick={(e) => { e.stopPropagation(); setIsMenuOpen(false); }}
              />
              {menuPos.isMobileSheet ? (
                <motion.div
                  initial={{ y: '100%' }}
                  animate={{ y: 0 }}
                  exit={{ y: '100%' }}
                  transition={{ type: 'spring', damping: 28, stiffness: 300 }}
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "fixed inset-x-0 bottom-0 z-[220] rounded-t-[28px] shadow-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 px-4 space-y-1 max-h-[75dvh] overflow-y-auto",
                    isBright ? "bg-white text-slate-900" : "bg-[#1C1B24] text-white border-t border-white/10"
                  )}
                >
                  <div className="flex flex-col items-center pb-2">
                    <div className={cn("w-9 h-1 rounded-full mb-3.5", isBright ? "bg-slate-300" : "bg-white/30")} />
                    <div className="w-full flex items-center justify-between px-1">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {userAvatar ? (
                          <img src={userAvatar} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" referrerPolicy="no-referrer" />
                        ) : (
                          <div className={cn("w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0", avatarPalette.bg)}>
                            {displayLabel.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <span className={cn("text-sm font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>
                          {displayLabel}{trackRef?.participant?.isLocal ? ' (You)' : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsMenuOpen(false)}
                        className={cn("p-2 rounded-xl cursor-pointer", isBright ? "text-slate-400 hover:text-slate-700" : "text-white/60 hover:text-white")}
                      >
                        <X size={16} />
                      </button>
                    </div>
                  </div>
                  {onOpenPortfolio && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onOpenPortfolio(); setIsMenuOpen(false); }}
                      className={cn("w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors text-left cursor-pointer whitespace-nowrap", isBright ? "text-slate-800 hover:bg-slate-100" : "text-white hover:bg-[#25242E]")}
                    >
                      <UserIcon size={17} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                      <span>View Profile</span>
                    </button>
                  )}
                  {onSpotlight && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onSpotlight(); setIsMenuOpen(false); }}
                      className={cn(
                        "w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors text-left cursor-pointer whitespace-nowrap",
                        isSpotlighted
                          ? (isBright ? "bg-slate-200/80 text-slate-900" : "bg-white/15 text-white")
                          : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white hover:bg-[#25242E]")
                      )}
                    >
                      <LayoutIcon size={17} className={cn("shrink-0", isSpotlighted ? (isBright ? "text-slate-900" : "text-white") : (isBright ? "text-slate-600" : "text-white/75"))} />
                      <span>{isSpotlighted ? 'Remove spotlight' : 'Spotlight'}</span>
                    </button>
                  )}
                  {onTogglePin && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onTogglePin(); setIsMenuOpen(false); }}
                      className={cn(
                        "w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors text-left cursor-pointer whitespace-nowrap",
                        isPinned
                          ? (isBright ? "bg-slate-200/80 text-slate-900" : "bg-white/15 text-white")
                          : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white hover:bg-[#25242E]")
                      )}
                    >
                      {isPinned ? <PinOff size={17} className={cn("shrink-0", isBright ? "text-slate-900" : "text-white")} /> : <Pin size={17} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />}
                      <span>{isPinned ? 'Unpin for me' : 'Pin for me'}</span>
                    </button>
                  )}
                  {canPinForAll && onTogglePinForAll && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onTogglePinForAll(); setIsMenuOpen(false); }}
                      className={cn(
                        "w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors text-left cursor-pointer whitespace-nowrap",
                        isPinnedForAll
                          ? (isBright ? "bg-slate-200/80 text-slate-900" : "bg-white/15 text-white")
                          : (isBright ? "text-slate-800 hover:bg-slate-100" : "text-white hover:bg-[#25242E]")
                      )}
                    >
                      {isPinnedForAll ? <PinOff size={17} className={cn("shrink-0", isBright ? "text-slate-900" : "text-white")} /> : <Pin size={17} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />}
                      <span>{isPinnedForAll ? 'Unpin for everyone' : 'Pin for everyone'}</span>
                    </button>
                  )}
                  {!trackRef?.participant.isLocal && onSendFile && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onSendFile(trackRef?.participant.identity); setIsMenuOpen(false); }}
                      className={cn("w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors text-left cursor-pointer whitespace-nowrap", isBright ? "text-slate-800 hover:bg-slate-100" : "text-white hover:bg-[#25242E]")}
                    >
                      <Paperclip size={17} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                      <span>Send File</span>
                    </button>
                  )}
                  {onCopyIsolatedFeed && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onCopyIsolatedFeed(); setIsMenuOpen(false); }}
                      className={cn("w-full min-h-[48px] flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors text-left cursor-pointer whitespace-nowrap", isBright ? "text-slate-800 hover:bg-slate-100" : "text-white hover:bg-[#25242E]")}
                    >
                      <Radio size={17} className={cn("shrink-0", isBright ? "text-slate-600" : "text-white/75")} />
                      <span>Copy Isolated Feed Link</span>
                    </button>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 4 }}
                  transition={{ duration: 0.14 }}
                  style={{ top: menuPos.top, left: menuPos.left }}
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    "fixed w-[244px] backdrop-blur-2xl rounded-2xl shadow-2xl p-1.5 z-[220] space-y-0.5",
                    isBright ? "bg-white/96 border border-neutral-200/80 text-slate-900" : "bg-[#1C1B24]/98 border border-white/10 text-white"
                  )}
                >
                  {onOpenPortfolio && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onOpenPortfolio(); setIsMenuOpen(false); }}
                      className={cn("w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-normal rounded-xl transition-colors text-left whitespace-nowrap cursor-pointer", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                    >
                      <UserIcon size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                      <span>View Profile</span>
                    </button>
                  )}
                  {onSpotlight && (
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onSpotlight(); setIsMenuOpen(false); }}
                      className={cn(
                        "w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-normal rounded-xl transition-colors text-left whitespace-nowrap cursor-pointer",
                        isSpotlighted
                          ? (isBright ? "text-slate-900 bg-slate-200/80 hover:bg-slate-200" : "text-white bg-white/15 hover:bg-white/20")
                          : (isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")
                      )}
                    >
                      <LayoutIcon size={14} className="shrink-0" />
                      <span>{isSpotlighted ? 'Remove spotlight' : 'Spotlight'}</span>
                    </button>
                  )}
                  {onTogglePin && (
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onTogglePin(); setIsMenuOpen(false); }}
                      className={cn("w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-normal rounded-xl transition-colors text-left whitespace-nowrap cursor-pointer", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                    >
                      {isPinned ? <PinOff size={14} className={cn("shrink-0", isBright ? "text-slate-900" : "text-white")} /> : <Pin size={14} className="text-slate-400 shrink-0" />}
                      <span>{isPinned ? 'Unpin for me' : 'Pin for me'}</span>
                    </button>
                  )}
                  {canPinForAll && onTogglePinForAll && (
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onTogglePinForAll(); setIsMenuOpen(false); }}
                      className={cn(
                        "w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-normal rounded-xl transition-colors text-left whitespace-nowrap cursor-pointer",
                        isPinnedForAll
                          ? (isBright ? "text-slate-900 bg-slate-200/80 hover:bg-slate-200" : "text-white bg-white/15 hover:bg-white/20")
                          : (isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")
                      )}
                    >
                      {isPinnedForAll ? <PinOff size={14} className="shrink-0" /> : <Pin size={14} className="shrink-0" />}
                      <span>{isPinnedForAll ? 'Unpin for everyone' : 'Pin for everyone'}</span>
                    </button>
                  )}
                  {!trackRef?.participant.isLocal && onSendFile && (
                    <button 
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onSendFile(trackRef?.participant.identity); setIsMenuOpen(false); }}
                      className={cn("w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-normal rounded-xl transition-colors text-left whitespace-nowrap cursor-pointer", isBright ? "text-slate-700 hover:bg-slate-100 hover:text-slate-900" : "text-slate-200 hover:bg-[#25242E] hover:text-white")}
                    >
                      <Paperclip size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                      <span>Send File</span>
                    </button>
                  )}
                  {onCopyIsolatedFeed && (
                    <>
                      <div className={cn("h-px my-1", isBright ? "bg-neutral-200/80" : "bg-white/10")} />
                      <button 
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onCopyIsolatedFeed(); setIsMenuOpen(false); }}
                        className={cn("w-full flex items-center gap-2.5 px-3 py-2 text-[13px] font-normal rounded-xl transition-colors text-left whitespace-nowrap cursor-pointer", isBright ? "text-slate-700 hover:text-slate-900 hover:bg-slate-100" : "text-slate-300 hover:text-white hover:bg-[#25242E]")}
                      >
                        <Radio size={14} className={cn("shrink-0", isBright ? "text-slate-500" : "text-white/75")} />
                        <span>Copy Isolated Feed Link</span>
                      </button>
                    </>
                  )}
                </motion.div>
              )}
            </>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Top-Left Status Cluster: Raised Hand + Clean Pinned Indicator */}
      {(isHandRaised || (isPinnedForAll && !isCompact && (!isMobilePortrait || isFocal))) && (
        <div className={cn(
          "absolute flex items-center gap-1.5 pointer-events-none z-20",
          isCompact ? "top-1.5 left-1.5" : "top-2.5 left-2.5"
        )}>
          <AnimatePresence>
            {isHandRaised && (
              <motion.div
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.7, opacity: 0 }}
                transition={{ type: 'spring', damping: 24, stiffness: 320 }}
                className={cn(
                  "flex items-center justify-center",
                  isBright ? "bg-white/95 text-slate-800 border border-neutral-200/80 shadow-xs" : "bg-white/15 text-white",
                  isCompact ? "w-6 h-6 rounded-lg" : "w-7 h-7 rounded-xl"
                )}
                title="Hand raised"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className={isCompact ? "w-3.5 h-3.5" : "w-[15px] h-[15px]"}
                  aria-hidden="true"
                >
                  <path d="M12.25 2.5a1.15 1.15 0 0 0-1.15 1.15v6.1a.45.45 0 0 1-.9 0V4.9a1.15 1.15 0 1 0-2.3 0v5.55a.45.45 0 0 1-.9 0V6.65a1.15 1.15 0 1 0-2.3 0v7.15c0 3.7 2.68 6.7 6.55 6.7 3.74 0 6.45-2.76 6.45-6.48v-2.16c0-.94-.54-1.73-1.36-2.06a1.18 1.18 0 0 0-1.58.78l-.62 1.98a.45.45 0 0 1-.88-.13V4.85a1.15 1.15 0 1 0-2.3 0v4.9a.45.45 0 0 1-.9 0v-6.1a1.15 1.15 0 0 0-1.15-1.15Z" />
                </svg>
              </motion.div>
            )}
          </AnimatePresence>

          {isPinnedForAll && !isCompact && (!isMobilePortrait || isFocal) && (
            <div
              className={cn(
                "px-2.5 py-1 rounded-xl text-[11px] font-medium flex items-center gap-1.5 md:backdrop-blur-md",
                isBright ? "bg-white/95 text-slate-900 border border-neutral-200/80 shadow-xs" : "bg-black/55 text-white/95"
              )}
              title="Pinned for everyone by host"
            >
              <Pin size={11} className={cn("shrink-0", isBright ? "text-slate-700" : "text-white/80")} />
              <span>Pinned</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

function ParticipantItem(props: any) {
  const {
    participant,
    isLocal,
    displayName,
    isHostRole,
    isCoHostRole,
    isPinned,
    isPinnedForAll,
    canPinForAll,
    onTogglePin,
    onTogglePinForAll,
    onOpenPortfolio,
    onSendFile,
    canHostMute,
    onHostMuteToggle,
    isBright = true,
  } = props;
  const { user } = useAuth();
  const metadata = useMemo(() => {
    try {
      return JSON.parse(participant?.metadata || "{}");
    } catch {
      return {};
    }
  }, [participant?.metadata]);

  const avatarUrl = getHighResAvatarUrl((isLocal && user?.photoURL) ? user.photoURL : metadata.avatar);
  const resolvedLabel = displayName || participant?.identity?.split('#')[0] || "User";

  return (
    <div
      className={cn(
        "flex items-center justify-between py-3 px-3.5 rounded-2xl border transition-colors gap-2",
        isBright
          ? "bg-[#FAF8FD] hover:bg-[#F5F1FC] border-[#EAE5F3]"
          : "bg-[#25242E] hover:bg-[#2E2D38] border-white/10"
      )}
    >
      <button
        type="button"
        onClick={onOpenPortfolio}
        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
        title={`View ${resolvedLabel}'s profile`}
      >
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className="w-8 h-8 rounded-full object-cover shrink-0" referrerPolicy="no-referrer" />
        ) : (
          <div className={cn(
            "w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium shrink-0",
            isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#5B2E91]/30 text-[#C4B5FD]"
          )}>
            {resolvedLabel.charAt(0).toUpperCase()}
          </div>
        )}
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={cn(
            "text-sm font-medium transition-colors truncate",
            isBright ? "text-slate-900 group-hover:text-[#5B2E91]" : "text-white group-hover:text-[#C4B5FD]"
          )}>
            {resolvedLabel} {isLocal && "(You)"}
          </span>
          {(isHostRole || metadata.isHost === true) && (
            <span title="Host" className={cn("shrink-0 flex items-center", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>
              <Crown size={15} />
            </span>
          )}
          {!(isHostRole || metadata.isHost === true) && isCoHostRole && (
            <span title="Co-host" className={cn("shrink-0 flex items-center", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>
              <ShieldCheck size={15} />
            </span>
          )}
        </div>
      </button>
      <div className="flex items-center gap-1 shrink-0">
        {onOpenPortfolio && (
          <button
            type="button"
            onClick={onOpenPortfolio}
            title={`Open ${resolvedLabel}'s profile`}
            className={cn(
              "p-1.5 rounded-lg transition-colors cursor-pointer",
              isBright ? "text-slate-400 hover:text-slate-800 hover:bg-white" : "text-slate-400 hover:text-white hover:bg-white/10"
            )}
          >
            <UserIcon size={14} />
          </button>
        )}
        {canPinForAll && onTogglePinForAll ? (
          <button
            type="button"
            onClick={onTogglePinForAll}
            title={isPinnedForAll ? "Unpin for everyone" : "Pin for everyone"}
            className={cn(
              "p-1.5 rounded-lg transition-colors cursor-pointer",
              isPinnedForAll
                ? (isBright ? "text-[#5B2E91] bg-[#EFEAF9]" : "text-[#C4B5FD] bg-[#5B2E91]/30")
                : (isBright ? "text-slate-400 hover:text-slate-800 hover:bg-white" : "text-slate-400 hover:text-white hover:bg-white/10")
            )}
          >
            {isPinnedForAll ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        ) : onTogglePin && (
          <button
            type="button"
            onClick={onTogglePin}
            title={isPinned ? "Unpin for me" : "Pin for me"}
            className={cn(
              "p-1.5 rounded-lg transition-colors cursor-pointer",
              isPinned
                ? (isBright ? "text-[#5B2E91] bg-[#EFEAF9]" : "text-[#C4B5FD] bg-[#5B2E91]/30")
                : (isBright ? "text-slate-400 hover:text-slate-800 hover:bg-white" : "text-slate-400 hover:text-white hover:bg-white/10")
            )}
          >
            {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
        )}
        {!isLocal && onSendFile && participant?.identity && (
          <button
            type="button"
            onClick={() => onSendFile(participant.identity)}
            title={`Send file to ${resolvedLabel}`}
            className={cn(
              "p-1.5 rounded-lg transition-colors cursor-pointer",
              isBright ? "text-slate-400 hover:text-slate-800 hover:bg-white" : "text-slate-400 hover:text-white hover:bg-white/10"
            )}
          >
            <Paperclip size={14} />
          </button>
        )}
        {canHostMute && !isLocal && onHostMuteToggle ? (
          <button
            type="button"
            onClick={() => onHostMuteToggle(Boolean(participant?.isMicrophoneEnabled))}
            title={participant?.isMicrophoneEnabled ? `Mute ${resolvedLabel}` : `Unmute ${resolvedLabel}`}
            className={cn(
              "p-1.5 rounded-lg transition-colors cursor-pointer ml-0.5",
              participant?.isMicrophoneEnabled
                ? (isBright ? "text-slate-400 hover:text-rose-600 hover:bg-rose-50" : "text-slate-400 hover:text-rose-300 hover:bg-rose-500/15")
                : (isBright ? "text-[#5B2E91] bg-[#EFEAF9] hover:bg-[#E7DDF8]" : "text-[#C4B5FD] bg-[#5B2E91]/30 hover:bg-[#5B2E91]/40")
            )}
          >
            {!participant?.isMicrophoneEnabled ? <Mic size={14} /> : <MicOff size={14} />}
          </button>
        ) : (
          !participant?.isMicrophoneEnabled ? <MicOff size={14} className="text-rose-500 ml-0.5" /> : <Mic size={14} className="text-slate-400 ml-0.5" />
        )}
      </div>
    </div>
  );
}

function audioTrackProcessorExists(localParticipant: any): boolean {
  try {
    const pub = localParticipant?.getTrackPublication?.(Track.Source.Microphone);
    return Boolean(pub?.audioTrack?.getProcessor?.());
  } catch {
    return false;
  }
}

function CompactVolumeSlider({
  value,
  min = 0,
  max = 150,
  step = 5,
  isBright,
  onChange,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  isBright: boolean;
  onChange: (next: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const raw = min + ratio * (max - min);
      const snapped = Math.round(raw / step) * step;
      onChange(Math.max(min, Math.min(max, snapped)));
    },
    [min, max, step, onChange]
  );

  return (
    <div className="flex items-center gap-2">
      <Volume2 size={12} className="text-slate-400 shrink-0" />
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="App audio volume"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          updateFromClientX(e.clientX);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault();
            onChange(Math.min(max, value + step));
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault();
            onChange(Math.max(min, value - step));
          }
        }}
        className="relative flex-1 h-5 flex items-center cursor-pointer touch-none select-none outline-none group"
      >
        <div className={cn("w-full h-[3px] rounded-full overflow-hidden", isBright ? "bg-neutral-200" : "bg-white/15")}>
          <div
            className={cn("h-full rounded-full transition-[width] duration-75 ease-out", isBright ? "bg-slate-800" : "bg-white")}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div
          className={cn(
            "absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full shadow-xs ring-1 transition-transform group-hover:scale-110",
            isBright ? "bg-white ring-slate-400/50" : "bg-white ring-black/20"
          )}
          style={{ left: `${pct}%` }}
        />
      </div>
      <span className={cn("text-[11px] font-mono tabular-nums w-9 text-right shrink-0", isBright ? "text-slate-600" : "text-slate-300")}>
        {value}%
      </span>
    </div>
  );
}

function ControlButton({ active, onClick, icon, danger, warning, highlight, micVideo, enabled, title, hasDropdown, onDropdownClick, size, isLandscape, isBright }: any) {
  const isSmall = size === "small";
  return (
    <div className={cn("flex group/btn relative gap-px", isLandscape ? "flex-col items-center" : "flex-row items-center")}>
      <button 
        onClick={onClick}
        title={title}
        className={cn(
          "transition-colors duration-150 ease-out flex items-center justify-center flex-shrink-0 cursor-pointer active:scale-95",
          isSmall 
            ? "w-[48px] h-[46px] rounded-[18px]" 
            : (isLandscape ? "w-[46px] h-[44px] rounded-[18px]" : "w-[48px] h-[48px] sm:w-[52px] sm:h-[48px] rounded-2xl"),
          hasDropdown ? (isLandscape ? "rounded-b-none" : "rounded-r-none") : "",
          micVideo ? (
            enabled 
              ? (isBright ? "bg-[#EFEFF3] text-slate-800 hover:bg-[#E4E4EA]" : "bg-[#25262C] text-white hover:bg-[#2E2F36]")
              : "bg-[#fce8e6] text-[#b3261e] hover:bg-[#f6d6d3]"
          ) : (
            danger && !active ? "bg-[#ea4335] text-white hover:bg-[#d93025]" : 
            warning && active ? (isBright ? "bg-slate-200/90 text-slate-900 font-medium" : "bg-white/18 text-white font-medium") :
            highlight && active ? (isBright ? "bg-slate-200/90 text-slate-900 hover:bg-slate-300/80" : "bg-white/18 text-white hover:bg-white/25") :
            active ? (isBright ? "bg-slate-200/90 text-slate-900 hover:bg-slate-300/80" : "bg-white/18 text-white hover:bg-white/25") :
            (isBright ? "bg-[#EFEFF3] text-slate-800 hover:bg-[#E4E4EA]" : "bg-[#25262C] text-white hover:bg-[#2E2F36]")
          )
        )}
      >
        {icon}
      </button>
      {hasDropdown && (
        <button
          onClick={onDropdownClick}
          className={cn(
            "transition-colors flex items-center justify-center cursor-pointer",
            isBright ? "bg-[#EFEFF3] text-slate-600 hover:text-slate-900 hover:bg-[#E4E4EA]" : "bg-[#25262C] text-white/75 hover:text-white hover:bg-[#2E2F36]",
            isLandscape 
              ? "w-[46px] h-[16px] rounded-b-2xl" 
              : (isSmall ? "w-[18px] h-[46px] rounded-r-[18px]" : "w-[20px] h-[48px] rounded-r-2xl")
          )}
        >
          {isLandscape ? (
            <ChevronLeft size={13} className="group-hover/btn:translate-x-[-1px] transition-transform" />
          ) : (
            <ChevronUp size={15} className="group-hover/btn:translate-y-[-1px] transition-transform" />
          )}
        </button>
      )}
    </div>
  );
}

function TabButton({ active, onClick, icon, badge, title, isBright }: any) {
  return (
    <button 
      onClick={onClick}
      title={title}
      className={cn(
        "w-10 h-10 sm:w-11 sm:h-11 rounded-2xl transition-colors duration-150 ease-out relative flex items-center justify-center cursor-pointer",
        active
          ? (isBright ? "bg-slate-200/90 text-slate-900" : "bg-[#25262C] text-white")
          : (isBright ? "bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900" : "bg-white/[0.06] text-slate-300 hover:bg-white/12 hover:text-white")
      )}
    >
      {icon}
      {badge !== undefined && (
        <span className={cn(
          "absolute -top-1 -right-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full min-w-[18px] text-center shadow-xs ring-2",
          isBright ? "bg-slate-800 text-white ring-white/80" : "bg-white/90 text-slate-900 ring-[#13111C]/60"
        )}>
          {badge}
        </span>
      )}
    </button>
  );
}

const NotesPanel = React.memo(({
  user,
  roomId,
  initialPanelTab,
  panelTabNonce,
  onPanelTabChange,
  mySpeakerName = 'Speaker',
  resolveSpeakerName,
  autoSaveTranscript,
  setAutoSaveTranscript,
  liveTranscriptions = [],
  liveInterim = '',
  onFlushTranscript,
  isAiSummarizing = false,
  aiSummaryStatus,
  aiPaused = false,
  aiModels = [],
  selectedAiModel = 'auto',
  onSelectAiModel,
  activeAiModel,
  lastAiSyncedAt = null,
  generatedAiNote = '',
  onUpdateGeneratedAiNote,
  onSaveAiNoteToCloud,
  onGenerateAiNote,
  isBright = true,
}: {
  user: any;
  navigate: any;
  roomId?: string;
  initialPanelTab?: 'notes' | 'transcript' | 'summary';
  panelTabNonce?: number;
  onPanelTabChange?: (tab: 'notes' | 'transcript' | 'summary') => void;
  mySpeakerName?: string;
  resolveSpeakerName?: (identity?: string) => string;
  autoSaveTranscript: boolean;
  setAutoSaveTranscript: (v: boolean) => void;
  liveTranscriptions?: Array<{ id: string; identity: string; speaker?: string; timeLabel?: string; text: string; timestamp: number }>;
  liveInterim?: string;
  onFlushTranscript?: () => Promise<void> | void;
  isAiSummarizing?: boolean;
  aiSummaryStatus?: string | null;
  aiPaused?: boolean;
  aiModels?: LiveAiModelState[];
  selectedAiModel?: string;
  onSelectAiModel?: (modelId: string) => void;
  activeAiModel?: LiveAiModelState;
  lastAiSyncedAt?: number | null;
  generatedAiNote?: string;
  onUpdateGeneratedAiNote?: (val: string) => void;
  onSaveAiNoteToCloud?: () => Promise<void> | void;
  onGenerateAiNote?: (formatType: 'summary' | 'action_items' | 'full_notes') => void;
  isBright?: boolean;
}) => {
  const { komuLogin, komuUser } = useAuth();
  const [panelTab, setPanelTab] = useState<'notes' | 'transcript' | 'summary' | 'copilot'>(initialPanelTab || 'notes');
  useEffect(() => {
    if (initialPanelTab) {
      setPanelTab(initialPanelTab);
      if (initialPanelTab !== 'notes') {
        isDirtySelectedNoteRef.current = false;
        setSelectedNote(null);
      }
    }
  }, [initialPanelTab, panelTabNonce]);
  const [notes, setNotes] = useState<any[]>([]);
  const [isCreatingNote, setIsCreatingNote] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState("");
  const [newNoteBody, setNewNoteBody] = useState("");
  const [searchNotesTerm, setSearchNotesTerm] = useState("");
  const [selectedNote, setSelectedNote] = useState<any>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [copiedAiNote, setCopiedAiNote] = useState(false);
  const [isEditingAiSummary, setIsEditingAiSummary] = useState(false);
  const [savedCloudFlash, setSavedCloudFlash] = useState(false);
  const [savedTranscriptFlash, setSavedTranscriptFlash] = useState(false);
  const [sharePayload, setSharePayload] = useState<ShareDocumentPayload | null>(null);
  const isDirtySelectedNoteRef = useRef(false);

  const uid = (user || komuUser)?.uid;

  const formatEntrySpeaker = (rawIdentity?: string) => {
    if (!rawIdentity || rawIdentity === 'You') return mySpeakerName;
    if (resolveSpeakerName) return resolveSpeakerName(rawIdentity);
    return rawIdentity.split('#')[0] || mySpeakerName;
  };

  useEffect(() => {
    if (!uid) return;
    try {
      const q = query(
        collection(komuDb, 'notes'),
        where('uid', '==', uid),
        where('isTrash', '==', false)
      );

      const unsubscribe = onSnapshot(q, (snapshot) => {
        const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as any));
        data.sort((a: any, b: any) => {
          const tA = a.updatedAt?.toMillis?.() || 0;
          const tB = b.updatedAt?.toMillis?.() || 0;
          return tB - tA;
        });
        setNotes(data);

        // Only update the currently open note if user isn't actively editing unsaved text
        if (selectedNote && !isDirtySelectedNoteRef.current) {
          const updatedSelected = data.find(n => n.id === selectedNote.id);
          if (updatedSelected && updatedSelected.body !== selectedNote.body) {
            setSelectedNote(updatedSelected);
          }
        }
      }, (err) => {
        console.error("NotesPanel fetch error:", err);
      });
      return () => unsubscribe();
    } catch (err) {
      console.error("Firestore error in NotesPanel:", err);
    }
  }, [uid, selectedNote?.id]);

  const handleUpdateNote = async () => {
    if (!selectedNote || isSaving) return;
    setIsSaving(true);
    try {
      await updateDoc(doc(komuDb, 'notes', selectedNote.id), {
        title: selectedNote.title,
        body: selectedNote.body,
        updatedAt: serverTimestamp()
      });
      isDirtySelectedNoteRef.current = false;
    } catch (err) {
      console.error("Failed to update note:", err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddNote = async () => {
    if (!komuUser || (!newNoteTitle.trim() && !newNoteBody.trim())) return;
    try {
      await addDoc(collection(komuDb, 'notes'), {
        uid: komuUser.uid,
        title: newNoteTitle,
        body: newNoteBody,
        type: 'text',
        roomId: roomId || '',
        isArchive: false,
        isTrash: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        color: '#ffffff'
      });
      setNewNoteTitle("");
      setNewNoteBody("");
      setIsCreatingNote(false);
    } catch (err) {
      console.error("Failed to add note:", err);
    }
  };

  const toggleArchive = async (id: string, isArchive: boolean) => {
    try {
      await updateDoc(doc(komuDb, 'notes', id), { isArchive, updatedAt: serverTimestamp() });
    } catch (err) {
      console.error("Failed to archive note:", err);
    }
  };

  const toggleTrash = async (id: string, isTrash: boolean) => {
    try {
      await updateDoc(doc(komuDb, 'notes', id), { isTrash, updatedAt: serverTimestamp() });
      if (selectedNote?.id === id) {
        isDirtySelectedNoteRef.current = false;
        setSelectedNote(null);
      }
    } catch (err) {
      console.error("Failed to trash note:", err);
    }
  };

  // Note detail view (clean Back navigation — never loops back into a transcript)
  if (selectedNote && panelTab === 'notes') {
    return (
      <div className={cn("flex flex-col h-full -m-5 p-5 z-20", isBright ? "bg-white" : "bg-[#1C1B24]")}>
        <div className={cn("flex items-center gap-3 mb-4 sticky top-0 z-10 pb-2", isBright ? "bg-white" : "bg-[#1C1B24]")}>
          <button 
            type="button"
            onClick={() => {
              void handleUpdateNote();
              isDirtySelectedNoteRef.current = false;
              setSelectedNote(null);
            }} 
            className={cn(
              "p-2 rounded-full transition-colors flex items-center justify-center cursor-pointer",
              isBright ? "hover:bg-[#F5F1FC] text-slate-500 hover:text-[#5B2E91]" : "hover:bg-[#25242E] text-slate-400 hover:text-white"
            )}
            title="Back to notes list"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="flex-1 min-w-0">
            <input 
              value={selectedNote.title}
              onChange={(e) => {
                isDirtySelectedNoteRef.current = true;
                setSelectedNote({ ...selectedNote, title: e.target.value });
              }}
              placeholder="Title"
              className={cn(
                "w-full text-base font-semibold bg-transparent border-none outline-none",
                isBright ? "text-slate-900 placeholder:text-slate-300" : "text-white placeholder:text-slate-500"
              )}
              onBlur={() => void handleUpdateNote()}
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button 
              type="button"
              onClick={() =>
                setSharePayload({
                  kind: 'note',
                  title: selectedNote.title || 'Meeting Note',
                  content: selectedNote.body || '',
                  items: extractActionsFromNoteOrCards({ text: selectedNote.body || '' }),
                  sourceNoteId: selectedNote.id,
                  roomId: roomId || null,
                })
              }
              className={cn(
                "p-2 rounded-full transition-colors cursor-pointer",
                isBright ? "text-slate-500 hover:text-[#5B2E91] hover:bg-[#F5F1FC]" : "text-slate-400 hover:text-white hover:bg-[#25242E]"
              )}
              title="Share note"
            >
              <Share2 size={15} />
            </button>
            <button 
              type="button"
              onClick={() => {
                const blob = new Blob([`${selectedNote.title || 'Note'}\n\n${selectedNote.body || ''}`], { type: 'text/markdown;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `forum-note-${Date.now()}.md`;
                a.click();
                URL.revokeObjectURL(url);
              }}
              className={cn(
                "p-2 rounded-full transition-colors cursor-pointer",
                isBright ? "text-slate-500 hover:text-[#5B2E91] hover:bg-[#F5F1FC]" : "text-slate-400 hover:text-white hover:bg-[#25242E]"
              )}
              title="Download .md"
            >
              <Download size={15} />
            </button>
            <button 
              type="button"
              onClick={() => void handleUpdateNote()} 
              disabled={isSaving}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full disabled:opacity-50 transition-colors shadow-xs cursor-pointer whitespace-nowrap"
            >
              <Save size={13} />
              <span>{isSaving ? "Saving..." : "Save"}</span>
            </button>
            <button 
              type="button"
              onClick={() => void toggleTrash(selectedNote.id, true)} 
              className={cn(
                "p-2 rounded-full transition-colors cursor-pointer",
                isBright ? "text-slate-400 hover:text-rose-600 hover:bg-rose-50" : "text-slate-400 hover:text-rose-400 hover:bg-rose-500/15"
              )}
              title="Delete note"
            >
              <Trash2 size={16} />
            </button>
          </div>
        </div>
        <textarea 
          value={selectedNote.body}
          onChange={(e) => {
            isDirtySelectedNoteRef.current = true;
            setSelectedNote({ ...selectedNote, body: e.target.value });
          }}
          placeholder="Start writing..."
          className={cn(
            "flex-1 w-full text-sm bg-transparent border-none outline-none resize-none leading-relaxed custom-scroll font-sans",
            isBright ? "text-slate-800 placeholder:text-slate-300" : "text-slate-200 placeholder:text-slate-500"
          )}
          onBlur={() => void handleUpdateNote()}
        />
        <div className="mt-4 pt-2 flex items-center justify-between">
          <span className={cn("text-[10px] font-medium", isBright ? "text-slate-400" : "text-slate-500")}>
            Last edited {selectedNote.updatedAt?.toDate() ? format(selectedNote.updatedAt.toDate(), 'PPp') : 'Just now'}
          </span>
        </div>

        <ShareDocumentModal
          open={Boolean(sharePayload)}
          onClose={() => setSharePayload(null)}
          payload={sharePayload}
        />
      </div>
    );
  }

  const personalAndSavedNotes = notes.filter((n) => n.type !== 'transcript');
  const roomTranscriptDoc = notes.find(
    (n) => n.type === 'transcript' && (!roomId || n.roomId === roomId || n.id.includes(roomId.replace(/[^a-zA-Z0-9_-]/g, '_')))
  );

  return (
    <div className="flex flex-col h-full min-h-0 space-y-4">
      {/* Clean 4-Tab Separation: Notes | Transcript | Summary | Copilot */}
      <div className={cn(
        "grid grid-cols-4 gap-1 p-1 rounded-full shrink-0",
        isBright ? "bg-stone-100/90" : "bg-[#15161B]"
      )}>
        {([
          { id: 'notes' as const, label: 'Notes' },
          { id: 'transcript' as const, label: 'Transcript' },
          { id: 'summary' as const, label: 'Summary' },
          { id: 'copilot' as const, label: 'Copilot' },
        ]).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setPanelTab(tab.id);
              onPanelTabChange?.(tab.id as any);
              if (tab.id !== 'notes') {
                isDirtySelectedNoteRef.current = false;
                setSelectedNote(null);
              }
            }}
            className={cn(
              "py-1.5 px-1.5 rounded-full text-[12px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap truncate text-center",
              panelTab === tab.id
                ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25262C] text-white shadow-xs")
                : (isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-slate-200")
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scroll pr-1 space-y-4">
        {panelTab === 'copilot' && (
          <div className="space-y-5 pt-1">
            <div>
              <h4 className={cn("font-semibold text-sm tracking-tight", isBright ? "text-slate-900" : "text-white")}>
                Live Assist
              </h4>
              <p className={cn("text-xs mt-1 leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
                Turn live conversation into structured notes and tasks.
              </p>
            </div>

            <div className={cn("divide-y border-y", isBright ? "divide-neutral-200/70 border-neutral-200/70" : "divide-white/10 border-white/10")}>
              <div className="py-3.5 space-y-1">
                <p className={cn("text-xs font-medium", isBright ? "text-slate-800" : "text-slate-200")}>
                  Audio Clarity
                </p>
                <p className={cn("text-xs leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
                  48kHz voice mode with low-frequency hum attenuation active for clearer transcripts.
                </p>
              </div>
              <div className="py-3.5 space-y-1">
                <p className={cn("text-xs font-medium", isBright ? "text-slate-800" : "text-slate-200")}>
                  Live Actions
                </p>
                <p className={cn("text-xs leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
                  Extract decisions and follow-up tasks anytime without interrupting the call.
                </p>
              </div>
            </div>

            {aiModels.length > 0 && onSelectAiModel && (
              <div className="flex items-center justify-between gap-2">
                <span className={cn("text-xs font-medium", isBright ? "text-slate-500" : "text-slate-400")}>
                  Model
                </span>
                <div className="flex items-center gap-2">
                  {activeAiModel?.disabled && selectedAiModel !== 'auto' && (
                    <button
                      type="button"
                      onClick={() => onSelectAiModel('auto')}
                      className={cn(
                        "text-[11px] font-medium underline cursor-pointer whitespace-nowrap",
                        isBright ? "text-[#5B2E91]" : "text-[#C4B5FD]"
                      )}
                    >
                      Switch to Auto
                    </button>
                  )}
                  <AiModelSelector
                    models={aiModels}
                    selectedModel={selectedAiModel}
                    onSelectModel={onSelectAiModel}
                    theme={isBright ? 'light' : 'dark'}
                    variant="ghost"
                    align="right"
                    compact
                  />
                </div>
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="button"
                disabled={isAiSummarizing || aiPaused}
                onClick={() => {
                  onGenerateAiNote?.('action_items');
                }}
                className={cn(
                  "w-full py-2.5 px-4 rounded-full font-medium text-[13px] transition-colors duration-150 flex items-center justify-center gap-2 whitespace-nowrap",
                  aiPaused && !isAiSummarizing
                    ? isBright
                      ? "bg-neutral-200 text-slate-500 cursor-not-allowed"
                      : "bg-white/10 text-slate-400 cursor-not-allowed"
                    : "bg-[#5B2E91] hover:bg-[#4A2377] text-white cursor-pointer disabled:opacity-50"
                )}
              >
                {isAiSummarizing ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={14} />}
                <span>
                  {isAiSummarizing
                    ? 'Extracting…'
                    : aiPaused
                      ? `Cooling · ${activeAiModel?.remainingLabel || 'Wait'}`
                      : 'Extract Action Items'}
                </span>
              </button>
              <button
                type="button"
                disabled={isAiSummarizing || aiPaused}
                onClick={() => {
                  onGenerateAiNote?.('summary');
                }}
                className={cn(
                  "w-full py-2.5 px-4 rounded-full font-medium text-[13px] transition-colors duration-150 flex items-center justify-center gap-2 whitespace-nowrap border",
                  aiPaused && !isAiSummarizing
                    ? isBright
                      ? "bg-neutral-100 border-neutral-200/70 text-slate-400 cursor-not-allowed opacity-70"
                      : "bg-white/5 border-white/10 text-slate-500 cursor-not-allowed opacity-70"
                    : isBright
                      ? "bg-white border-neutral-200/80 hover:border-slate-300 text-slate-700 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                      : "bg-[#1C1D22] border-white/10 hover:border-white/20 text-slate-200 cursor-pointer disabled:opacity-50"
                )}
              >
                <FileText size={14} className={aiPaused ? "opacity-50" : isBright ? "text-slate-500" : "text-slate-400"} />
                <span>Write Recap</span>
              </button>
            </div>
          </div>
        )}
        {/* TAB 1: PERSONAL NOTES (separate from auto-updating transcripts) */}
        {panelTab === 'notes' && (
          <>
            {!uid ? (
              <div className={cn(
                "rounded-2xl p-5 text-center space-y-3",
                isBright ? "bg-[#F4F2F8]" : "bg-[#25262C]"
              )}>
                <p className={cn("text-sm font-medium", isBright ? "text-slate-900" : "text-white")}>Sync personal notes across meetings</p>
                <p className={cn("text-xs leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
                  Sign in with Google to save your notes, transcripts, and AI summaries in one place.
                </p>
                <button
                  type="button"
                  onClick={komuLogin}
                  className="w-full py-2.5 px-4 bg-[#5B2E91] hover:bg-[#4B247A] text-white font-medium text-[13px] rounded-full transition-colors cursor-pointer shadow-xs"
                >
                  Sign in with Google
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  <div className="relative">
                    <Search className={cn("absolute left-3.5 top-1/2 -translate-y-1/2 transition-colors", isBright ? "text-slate-400 peer-focus:text-[#5B2E91]" : "text-slate-400 peer-focus:text-[#C4B5FD]")} size={16} />
                    <input 
                      type="text"
                      placeholder="Search saved notes..."
                      value={searchNotesTerm}
                      onChange={(e) => setSearchNotesTerm(e.target.value)}
                      className={cn(
                        "peer w-full pl-10 pr-4 py-2.5 rounded-xl text-sm outline-none transition-all font-normal",
                        isBright
                          ? "bg-[#F4F2F8] focus:bg-white text-slate-900 focus:ring-1 focus:ring-[#5B2E91]/45 placeholder:text-slate-400"
                          : "bg-[#25262C] focus:bg-[#2E2F36] text-white focus:ring-1 focus:ring-[#A78BFA]/60 placeholder:text-slate-400"
                      )}
                    />
                  </div>
                  {!isCreatingNote ? (
                    <button 
                      type="button"
                      onClick={() => setIsCreatingNote(true)}
                      className="w-full flex items-center justify-center gap-2 bg-[#5B2E91] text-white px-4 py-2.5 rounded-full hover:bg-[#4B247A] transition-all font-medium text-[13px] shadow-xs cursor-pointer whitespace-nowrap"
                    >
                      <Plus size={16} />
                      <span>Take a note</span>
                    </button>
                  ) : (
                    <div className={cn(
                      "rounded-2xl p-4 space-y-3",
                      isBright ? "bg-[#F4F2F8]" : "bg-[#25262C]"
                    )}>
                      <input 
                        type="text"
                        placeholder="Title"
                        autoFocus
                        value={newNoteTitle}
                        onChange={(e) => setNewNoteTitle(e.target.value)}
                        className={cn(
                          "w-full text-sm font-semibold bg-transparent border-none outline-none",
                          isBright ? "text-slate-900 placeholder:text-slate-400" : "text-white placeholder:text-slate-500"
                        )}
                      />
                      <textarea 
                        placeholder="Take a note..."
                        value={newNoteBody}
                        onChange={(e) => setNewNoteBody(e.target.value)}
                        className={cn(
                          "w-full text-[13px] bg-transparent border-none outline-none resize-none min-h-[90px] leading-relaxed",
                          isBright ? "text-slate-700 placeholder:text-slate-400" : "text-slate-200 placeholder:text-slate-500"
                        )}
                      />
                      <div className="flex items-center justify-between pt-2">
                        <button 
                          type="button"
                          onClick={() => { setIsCreatingNote(false); setNewNoteTitle(""); setNewNoteBody(""); }}
                          className={cn("text-[13px] font-medium cursor-pointer", isBright ? "text-slate-500 hover:text-slate-800" : "text-slate-400 hover:text-white")}
                        >
                          Cancel
                        </button>
                        <button 
                          type="button"
                          disabled={!newNoteTitle.trim() && !newNoteBody.trim()}
                          onClick={() => void handleAddNote()}
                          className="px-4 py-2 bg-[#5B2E91] text-white text-[13px] font-medium rounded-full hover:bg-[#4B247A] disabled:opacity-40 transition-all cursor-pointer"
                        >
                          Save note
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  {personalAndSavedNotes
                    .filter(n => (n.title || '').toLowerCase().includes(searchNotesTerm.toLowerCase()) || (n.body || '').toLowerCase().includes(searchNotesTerm.toLowerCase()))
                    .map(note => (
                      <div 
                        key={note.id} 
                        onClick={() => {
                          isDirtySelectedNoteRef.current = false;
                          setSelectedNote(note);
                        }}
                        className={cn(
                          "group p-4 rounded-2xl transition-all relative cursor-pointer",
                          isBright ? "bg-[#F4F2F8] hover:bg-[#ECE8F4]" : "bg-[#25262C] hover:bg-[#2E2F36]"
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <h4 className={cn("font-semibold text-sm truncate", isBright ? "text-slate-900" : "text-white")}>{note.title || "Untitled"}</h4>
                          {note.type === 'summary' && (
                            <span className={cn(
                              "text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0",
                              isBright ? "bg-[#5B2E91]/10 text-[#5B2E91]" : "bg-[#B59CF7]/15 text-[#C4B5FD]"
                            )}>
                              Summary
                            </span>
                          )}
                        </div>
                        <p className={cn("text-[13px] line-clamp-3 leading-relaxed whitespace-pre-wrap", isBright ? "text-slate-600" : "text-slate-300")}>
                          {note.body}
                        </p>
                        <div className="mt-3 flex items-center justify-between opacity-0 group-hover:opacity-100 transition-opacity">
                          <span className={cn("text-xs font-medium", isBright ? "text-slate-400" : "text-slate-400")}>
                            {note.updatedAt?.toDate() ? new Date(note.updatedAt.toDate()).toLocaleDateString() : 'Just now'}
                          </span>
                          <div className="flex items-center gap-1">
                            <button 
                              type="button"
                              onClick={(e) => { e.stopPropagation(); void toggleArchive(note.id, !note.isArchive); }} 
                              className={cn(
                                "p-1.5 rounded-full transition-all cursor-pointer",
                                isBright ? "text-slate-400 hover:text-[#5B2E91] hover:bg-white" : "text-slate-400 hover:text-white hover:bg-white/10"
                              )}
                            >
                              <Archive size={14} />
                            </button>
                            <button 
                              type="button"
                              onClick={(e) => { e.stopPropagation(); void toggleTrash(note.id, true); }} 
                              className={cn(
                                "p-1.5 rounded-full transition-all cursor-pointer",
                                isBright ? "text-slate-400 hover:text-rose-600 hover:bg-rose-50" : "text-slate-400 hover:text-rose-400 hover:bg-rose-500/15"
                              )}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  {personalAndSavedNotes.length === 0 && !isCreatingNote && (
                    <div className={cn("py-8 flex flex-col items-center justify-center text-center p-6 space-y-2", isBright ? "text-slate-400" : "text-slate-500")}>
                      <FileText size={24} className={isBright ? "text-[#5B2E91]/60" : "text-[#B59CF7]/70"} />
                      <p className="text-[13px]">Personal notes and saved meeting summaries appear here.</p>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {/* TAB 2: ALWAYS-ON MEETING TRANSCRIPT (NO AI — Pure speech-to-text synced in background to ONE single file) */}
        {panelTab === 'transcript' && (
          <div className={cn(
            "rounded-2xl p-4 space-y-3.5",
            isBright ? "bg-[#F4F2F8]" : "bg-[#25262C]"
          )}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className={cn(
                  "w-9 h-9 rounded-full flex items-center justify-center shrink-0",
                  isBright ? "bg-sky-500/10 text-sky-600" : "bg-[#8AB4F8]/15 text-[#8AB4F8]"
                )}>
                  <Languages size={17} />
                </div>
                <div className="min-w-0">
                  <span className={cn("text-sm font-semibold block leading-snug", isBright ? "text-slate-900" : "text-white")}>Meeting Transcript</span>
                  <span className={cn("text-xs block leading-snug", isBright ? "text-slate-500" : "text-slate-400")}>
                    {autoSaveTranscript
                      ? uid
                        ? 'Auto-saving in background · 1 single file'
                        : 'Capturing locally · Auto-downloads on exit'
                      : 'Transcript paused'}
                  </span>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setAutoSaveTranscript(!autoSaveTranscript)}
                className={cn(
                  "w-10 h-5 rounded-full relative transition-all duration-200 cursor-pointer shrink-0",
                  autoSaveTranscript ? "bg-[#5B2E91]" : (isBright ? "bg-slate-300" : "bg-white/20")
                )}
                title="Toggle background transcript"
              >
                <div className={cn(
                  "absolute top-1 w-3 h-3 bg-white rounded-full transition-all duration-200",
                  autoSaveTranscript ? "left-6" : "left-1"
                )} />
              </button>
            </div>

            {(liveTranscriptions.length > 0 || liveInterim || roomTranscriptDoc?.body) ? (
              <div className="pt-2 space-y-3">
                <div className={cn(
                  "max-h-80 overflow-y-auto custom-scroll space-y-3 text-[13px] rounded-xl p-3.5",
                  isBright ? "text-slate-700 bg-white" : "text-slate-200 bg-[#15161B]"
                )}>
                  {liveTranscriptions.length > 0 ? (
                    liveTranscriptions.map((entry) => {
                      const ts = entry.timeLabel || new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                      const speakerText = entry.speaker || formatEntrySpeaker(entry.identity);
                      return (
                        <div key={entry.id} className="leading-relaxed space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className={cn("font-semibold", isBright ? "text-slate-900" : "text-white")}>{speakerText}</span>
                            <span className={cn("text-[11px] font-mono tabular-nums", isBright ? "text-slate-400" : "text-slate-500")}>{ts}</span>
                          </div>
                          <p className={cn("leading-relaxed", isBright ? "text-slate-700" : "text-slate-300")}>{entry.text}</p>
                        </div>
                      );
                    })
                  ) : roomTranscriptDoc?.body ? (
                    <pre className={cn("whitespace-pre-wrap font-sans text-[13px] leading-relaxed", isBright ? "text-slate-700" : "text-slate-300")}>
                      {roomTranscriptDoc.body}
                    </pre>
                  ) : null}
                  {liveInterim && (
                    <div className={cn("leading-relaxed italic space-y-0.5", isBright ? "text-slate-400" : "text-slate-400")}>
                      <span className={cn("font-semibold not-italic", isBright ? "text-slate-600" : "text-slate-300")}>{mySpeakerName} (speaking…)</span>
                      <p>{liveInterim}</p>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  {onFlushTranscript && uid && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onFlushTranscript();
                        setSavedTranscriptFlash(true);
                        setTimeout(() => setSavedTranscriptFlash(false), 1800);
                      }}
                      className={cn(
                        "text-[13px] font-medium cursor-pointer flex items-center gap-1.5 whitespace-nowrap",
                        isBright ? "text-[#5B2E91] hover:text-[#4B247A]" : "text-[#C4B5FD] hover:text-white"
                      )}
                    >
                      <Save size={13} />
                      <span>{savedTranscriptFlash ? 'Synced' : 'Sync File Now'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const textOut = liveTranscriptions.length > 0
                        ? [
                            ...liveTranscriptions.map((t) => `\n**[${t.timeLabel || new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}] ${t.speaker || formatEntrySpeaker(t.identity)}:** ${t.text}\n`),
                            ...(liveInterim ? [`\n**[Live] ${mySpeakerName}:** ${liveInterim}\n`] : [])
                          ].join('')
                        : (roomTranscriptDoc?.body || '');
                      downloadStyledTranscript({
                        roomId: roomId || 'meeting',
                        title: `Meeting Transcript — ${roomId || 'Session'}`,
                        dateText: format(new Date(), 'PPpp'),
                        rawBody: textOut,
                      });
                    }}
                    className={cn(
                      "text-[13px] font-medium cursor-pointer ml-auto flex items-center gap-1.5 whitespace-nowrap",
                      isBright ? "text-slate-700 hover:text-slate-950" : "text-slate-300 hover:text-white"
                    )}
                  >
                    <Download size={13} />
                    <span>Download Transcript</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className={cn("text-[13px] leading-relaxed pt-1", isBright ? "text-slate-500" : "text-slate-400")}>
                Transcript capture runs automatically in the background whenever participants speak and saves cleanly into one file without duplicates.
              </p>
            )}
          </div>
        )}

        {/* TAB 3: MEETING SUMMARY */}
        {panelTab === 'summary' && (
          <div className="space-y-4 pt-1">
            <div>
              <h4 className={cn("text-sm font-semibold tracking-tight", isBright ? "text-slate-900" : "text-white")}>
                Meeting Summary
              </h4>
              <p className={cn("text-xs mt-1 leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
                {isAiSummarizing
                  ? (aiSummaryStatus || 'Creating your summary…')
                  : aiSummaryStatus
                    ? aiSummaryStatus
                    : lastAiSyncedAt
                      ? `Saved ${new Date(lastAiSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : 'Turns your transcript into a readable recap.'}
              </p>
            </div>

            {aiModels.length > 0 && onSelectAiModel && (
              <div className={cn("flex items-center justify-between gap-2 py-2.5 border-y", isBright ? "border-neutral-200/70" : "border-white/10")}>
                <span className={cn("text-xs font-medium", isBright ? "text-slate-500" : "text-slate-400")}>
                  Model
                </span>
                <div className="flex items-center gap-2">
                  {activeAiModel?.disabled && selectedAiModel !== 'auto' && (
                    <button
                      type="button"
                      onClick={() => onSelectAiModel('auto')}
                      className={cn(
                        "text-[11px] font-medium underline cursor-pointer whitespace-nowrap",
                        isBright ? "text-[#5B2E91]" : "text-[#C4B5FD]"
                      )}
                    >
                      Switch to Auto
                    </button>
                  )}
                  <AiModelSelector
                    models={aiModels}
                    selectedModel={selectedAiModel}
                    onSelectModel={onSelectAiModel}
                    theme={isBright ? 'light' : 'dark'}
                    variant="ghost"
                    align="right"
                    compact
                  />
                </div>
              </div>
            )}

            {onGenerateAiNote && (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isAiSummarizing || aiPaused}
                  onClick={() => onGenerateAiNote('summary')}
                  className={cn(
                    "w-full py-2.5 px-4 rounded-full text-[13px] font-medium transition-colors duration-150 flex items-center justify-center gap-2 whitespace-nowrap",
                    aiPaused && !isAiSummarizing
                      ? isBright
                        ? "bg-neutral-200 text-slate-500 cursor-not-allowed"
                        : "bg-white/10 text-slate-400 cursor-not-allowed"
                      : "bg-[#5B2E91] hover:bg-[#4A2377] text-white cursor-pointer disabled:opacity-50"
                  )}
                >
                  {isAiSummarizing ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />}
                  <span>
                    {isAiSummarizing
                      ? 'Writing Recap…'
                      : aiPaused
                        ? `Cooling · ${activeAiModel?.remainingLabel || 'Wait'}`
                        : 'Write Meeting Recap'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isAiSummarizing || aiPaused}
                  onClick={() => onGenerateAiNote('action_items')}
                  className={cn(
                    "w-full py-2.5 px-4 rounded-full text-[13px] font-medium transition-colors duration-150 flex items-center justify-center gap-2 whitespace-nowrap border",
                    aiPaused && !isAiSummarizing
                      ? isBright
                        ? "bg-neutral-100 border-neutral-200/70 text-slate-400 cursor-not-allowed opacity-70"
                        : "bg-white/5 border-white/10 text-slate-500 cursor-not-allowed opacity-70"
                      : isBright
                        ? "bg-white border-neutral-200/80 hover:border-slate-300 text-slate-700 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                        : "bg-[#1C1D22] border-white/10 hover:border-white/20 text-slate-200 cursor-pointer disabled:opacity-50"
                  )}
                >
                  <CheckCheck size={14} className={aiPaused ? "opacity-50" : isBright ? "text-[#5B2E91]" : "text-[#C4B5FD]"} />
                  <span>
                    {aiPaused && !isAiSummarizing
                      ? `Tasks · ${activeAiModel?.remainingLabel || 'Wait'}`
                      : 'Extract Tasks & Next Steps'}
                  </span>
                </button>
              </div>
            )}

            {generatedAiNote ? (
              <div className={cn("space-y-3 pt-4 border-t", isBright ? "border-neutral-200/70" : "border-white/10")}>
                {isEditingAiSummary ? (
                  <textarea
                    rows={10}
                    value={generatedAiNote}
                    onChange={(e) => onUpdateGeneratedAiNote?.(e.target.value)}
                    className={cn(
                      "w-full p-3.5 rounded-xl text-[13px] leading-relaxed resize-y focus:outline-none focus:ring-1 custom-scroll transition-colors border",
                      isBright
                        ? "bg-white border-neutral-200/80 text-slate-800 focus:ring-[#5B2E91]/45"
                        : "bg-[#15141A] border-white/10 text-slate-100 focus:ring-[#A78BFA]/60"
                    )}
                  />
                ) : (
                  <div
                    className={cn(
                      "p-3.5 rounded-xl border max-h-[340px] overflow-y-auto custom-scroll",
                      isBright ? "bg-white border-neutral-200/80" : "bg-[#15141A] border-white/10"
                    )}
                  >
                    <FormattedMarkdown
                      content={generatedAiNote}
                      theme={isBright ? 'light' : 'dark'}
                      compact
                    />
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setSharePayload({
                          kind: 'note',
                          title: `Summary · ${roomId || 'Meeting'}`,
                          content: generatedAiNote,
                          items: extractActionsFromNoteOrCards({ text: generatedAiNote }),
                          roomId: roomId || null,
                        })
                      }
                      className={cn(
                        "text-[13px] font-medium cursor-pointer flex items-center gap-1 whitespace-nowrap",
                        isBright ? "text-[#5B2E91] hover:text-[#4B247A]" : "text-[#C4B5FD] hover:text-white"
                      )}
                    >
                      <Share2 size={13} />
                      <span>Share</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingAiSummary((prev) => !prev)}
                      className={cn(
                        "text-[13px] font-medium cursor-pointer flex items-center gap-1 whitespace-nowrap",
                        isBright ? "text-slate-600 hover:text-slate-900" : "text-slate-300 hover:text-white"
                      )}
                    >
                      {isEditingAiSummary ? <Eye size={13} /> : <Edit2 size={13} />}
                      <span>{isEditingAiSummary ? 'Preview' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(generatedAiNote).catch(() => {});
                        setCopiedAiNote(true);
                        setTimeout(() => setCopiedAiNote(false), 1800);
                      }}
                      className={cn(
                        "text-[13px] font-medium cursor-pointer flex items-center gap-1.5 whitespace-nowrap",
                        isBright ? "text-slate-600 hover:text-slate-900" : "text-slate-300 hover:text-white"
                      )}
                    >
                      {copiedAiNote ? <Check size={13} className={isBright ? "text-[#0F766E]" : "text-[#7ED2B8]"} /> : <Copy size={13} />}
                      <span>{copiedAiNote ? 'Copied' : 'Copy'}</span>
                    </button>
                    {onSaveAiNoteToCloud && uid && (
                      <button
                        type="button"
                        onClick={async () => {
                          await onSaveAiNoteToCloud();
                          setSavedCloudFlash(true);
                          setTimeout(() => setSavedCloudFlash(false), 1800);
                        }}
                        className={cn(
                          "text-[13px] font-medium cursor-pointer flex items-center gap-1.5 whitespace-nowrap",
                          isBright ? "text-[#5B2E91] hover:text-[#4B247A]" : "text-[#C4B5FD] hover:text-white"
                        )}
                      >
                        <Save size={13} />
                        <span>{savedCloudFlash ? 'Saved' : 'Save Summary'}</span>
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([generatedAiNote], { type: 'text/markdown;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `forum-summary-${Date.now()}.md`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className={cn(
                      "text-[13px] font-medium cursor-pointer flex items-center gap-1.5 whitespace-nowrap",
                      isBright ? "text-slate-600 hover:text-slate-900" : "text-slate-300 hover:text-white"
                    )}
                  >
                    <Download size={13} />
                    <span>Download .md</span>
                  </button>
                </div>
              </div>
            ) : (
              <p className={cn("text-xs leading-relaxed pt-2 border-t", isBright ? "text-slate-500 border-neutral-200/70" : "text-slate-400 border-white/10")}>
                Choose an option above to turn the transcript into a clean summary or list of follow-up tasks.
              </p>
            )}
          </div>
        )}
      </div>

      <ShareDocumentModal
        open={Boolean(sharePayload)}
        onClose={() => setSharePayload(null)}
        payload={sharePayload}
      />
    </div>
  );
});
