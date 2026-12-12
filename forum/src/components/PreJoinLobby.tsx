import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Moon,
  Share,
  SlidersHorizontal,
  Sun,
  Video as VideoIcon,
  VideoOff,
} from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '../lib/utils';
import {
  MeetingThemeMode,
  MeetingWaveColorId,
} from '../utils/meetingAppearance';

interface PreJoinLobbyProps {
  room?: string;
  name: string;
  onNameChange: (nextName: string) => void;
  user: {
    uid?: string | null;
    displayName?: string | null;
    email?: string | null;
    photoURL?: string | null;
  } | null;
  onLogin: () => void;
  meetingDetails: any;
  preJoinMic: boolean;
  onToggleMic: () => void;
  preJoinCam: boolean;
  onToggleCam: () => void;
  preJoinBg: 'none' | 'blur' | 'image';
  onToggleBg: () => void;
  cameraPermissionError: string | null;
  onRequestCameraAccess: () => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  isMirrored: boolean;
  isJoining: boolean;
  joinError: string | null;
  peerTabLock: { occupied: boolean; holderName?: string };
  meetingTheme: MeetingThemeMode;
  onChangeMeetingTheme: (next: MeetingThemeMode) => void;
  meetingWaveColor: MeetingWaveColorId;
  onChangeMeetingWaveColor: (next: MeetingWaveColorId) => void;
  onBack: () => void;
  onJoin: () => void;
}

export default function PreJoinLobby({
  room,
  name,
  onNameChange,
  user,
  onLogin,
  meetingDetails,
  preJoinMic,
  onToggleMic,
  preJoinCam,
  onToggleCam,
  preJoinBg,
  onToggleBg,
  cameraPermissionError,
  onRequestCameraAccess,
  videoRef,
  isMirrored,
  isJoining,
  joinError,
  peerTabLock,
  meetingTheme,
  onChangeMeetingTheme,
  onBack,
  onJoin,
}: PreJoinLobbyProps) {
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speakerDevices, setSpeakerDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [selectedSpeakerId, setSelectedSpeakerId] = useState<string>('default');
  const [speakerMenuOpen, setSpeakerMenuOpen] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [avatarLoadError, setAvatarLoadError] = useState(false);

  useEffect(() => {
    setAvatarLoadError(false);
  }, [user?.photoURL]);

  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const speakerDropdownRef = useRef<HTMLDivElement | null>(null);
  const mobileSpeakerDropdownRef = useRef<HTMLDivElement | null>(null);

  const stopMicMonitor = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  };

  useEffect(() => {
    let cancelled = false;

    const startMicMonitor = async () => {
      if (!preJoinMic || preJoinCam) {
        stopMicMonitor();
        return;
      }
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const buffer = new Uint8Array(analyser.frequencyBinCount);

        const sample = () => {
          if (cancelled || !micStreamRef.current) return;
          analyser.getByteFrequencyData(buffer);
          let sum = 0;
          for (let i = 0; i < buffer.length; i++) {
            sum += buffer[i];
          }
          const avg = sum / Math.max(1, buffer.length);
          const normalized = Math.min(1, Math.max(0, (avg - 4) / 48));
          setMicLevel(normalized);
          rafRef.current = requestAnimationFrame(sample);
        };
        rafRef.current = requestAnimationFrame(sample);
      } catch {
        // Silent if mic permission not yet granted
      }
    };

    void startMicMonitor();

    return () => {
      cancelled = true;
      stopMicMonitor();
    };
  }, [preJoinMic, preJoinCam]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    let active = true;
    const loadSpeakers = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!active) return;
        const outputs = devices
          .filter((d) => d.kind === 'audiooutput')
          .map((d, i) => ({
            deviceId: d.deviceId || `speaker-${i}`,
            label: d.label || (i === 0 ? 'Default Speakers' : `Speakers ${i + 1}`),
          }));
        setSpeakerDevices(outputs);
      } catch {}
    };
    void loadSpeakers();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!speakerMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      const inDesktop = speakerDropdownRef.current?.contains(target);
      const inMobile = mobileSpeakerDropdownRef.current?.contains(target);
      if (!inDesktop && !inMobile) {
        setSpeakerMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [speakerMenuOpen]);

  const handleCopyInvite = async () => {
    if (!room) return;
    const url = `${window.location.origin}/meeting/${room}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {}
  };

  const handleSubmitJoin = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!name.trim() || isJoining) return;
    stopMicMonitor();
    onJoin();
  };

  const handleNavigateBack = () => {
    stopMicMonitor();
    onBack();
  };

  const isDark = meetingTheme === 'dark';
  const displayName = name.trim() || user?.displayName || 'Guest';
  const firstName = displayName.split(' ')[0] || displayName;
  const avatarInitial = displayName.charAt(0).toUpperCase() || '?';

  const isPmi = Boolean(room?.startsWith('pmi-'));
  const scheduledDate = meetingDetails?.startTime?.toDate
    ? meetingDetails.startTime.toDate()
    : meetingDetails?.startTime instanceof Date
      ? meetingDetails.startTime
      : null;

  const hostName = meetingDetails?.hostName || 'the host';
  const titleText =
    meetingDetails?.title || (isPmi ? 'Personal Meeting Room' : 'Ready to join');

  const attendeeNames: string[] = Array.isArray(meetingDetails?.acceptedNames)
    ? meetingDetails.acceptedNames.filter(Boolean)
    : [];

  const speakerLabel =
    speakerDevices.find((d) => d.deviceId === selectedSpeakerId)?.label || 'Default Speakers';

  const outerRingScale = 1 + micLevel * 0.16;
  const innerRingScale = 1 + micLevel * 0.08;

  return (
    <div
      className={cn(
        'min-h-[100dvh] flex flex-col transition-colors duration-300',
        isDark
          ? 'bg-[#13111C] text-[#F5F2FA] selection:bg-[#5B2E91]/40 selection:text-white'
          : 'bg-white text-[#181326] selection:bg-[#EDE6FA] selection:text-[#3D1F63]'
      )}
    >
      {/* Top Bar */}
      <header className="w-full max-w-[1160px] mx-auto px-4 sm:px-8 h-16 sm:h-20 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
          {/* Mobile labeled pill back button; Desktop labeled back link */}
          <button
            type="button"
            onClick={handleNavigateBack}
            aria-label={user ? 'Back to Dashboard' : 'Back to Home'}
            className={cn(
              'lg:hidden px-3 py-1.5 rounded-full border inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer shrink-0',
              isDark
                ? 'bg-white/5 border-white/15 text-white hover:bg-white/10'
                : 'bg-white border-[#EAE5F3] text-[#4B4358] hover:bg-[#F5F1FC]'
            )}
          >
            <ArrowLeft size={14} />
            <span>Back</span>
          </button>

          <button
            type="button"
            onClick={handleNavigateBack}
            className={cn(
              'hidden lg:inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap px-2 py-1.5 -ml-2 rounded-lg',
              isDark
                ? 'text-[#B5AEC4] hover:text-white hover:bg-white/10'
                : 'text-[#6E677D] hover:text-[#181326] hover:bg-[#F5F1FC]'
            )}
          >
            <ArrowLeft size={14} />
            <span>{user ? 'Dashboard' : 'Home'}</span>
          </button>

          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 rounded-full bg-[#5B2E91] flex items-center justify-center shadow-xs">
              <VideoIcon size={14} className="text-white" />
            </div>
            <span className="font-serif text-[18px] sm:text-[19px] font-semibold tracking-tight">
              Forum
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Mobile circular theme icon button; Desktop pill */}
          <button
            type="button"
            onClick={() => onChangeMeetingTheme(isDark ? 'light' : 'dark')}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className={cn(
              'lg:hidden w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0',
              isDark
                ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                : 'bg-white border-[#EAE5F3] text-[#4B4358] hover:bg-[#F5F1FC]'
            )}
          >
            {isDark ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <button
            type="button"
            onClick={() => onChangeMeetingTheme(isDark ? 'light' : 'dark')}
            className={cn(
              'hidden lg:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap',
              isDark
                ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                : 'bg-white border-[#EAE5F3] text-[#4B4358] hover:bg-[#F5F1FC]'
            )}
          >
            {isDark ? <Sun size={13} /> : <Moon size={13} />}
            <span>{isDark ? 'Light' : 'Dark'}</span>
          </button>

          {user ? (
            <button
              type="button"
              onClick={() => setIsEditingName((v) => !v)}
              title="Edit display name"
              className={cn(
                'inline-flex items-center gap-2 p-0.5 lg:pl-1.5 lg:pr-3.5 lg:py-1 rounded-full border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                isDark
                  ? 'bg-white/5 border-white/15 text-white hover:bg-white/10'
                  : 'bg-white border-[#EAE5F3] text-[#181326] hover:bg-[#F5F1FC]'
              )}
            >
              {user.photoURL && !avatarLoadError ? (
                <img
                  src={user.photoURL}
                  alt={firstName}
                  onError={() => setAvatarLoadError(true)}
                  className="w-8 h-8 lg:w-6 lg:h-6 rounded-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="w-8 h-8 lg:w-6 lg:h-6 rounded-full bg-[#EFEAF9] text-[#5B2E91] text-xs lg:text-[11px] font-semibold flex items-center justify-center">
                  {avatarInitial}
                </span>
              )}
              <span className="hidden lg:inline max-w-[110px] truncate">{firstName}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onLogin}
              className={cn(
                'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                isDark
                  ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                  : 'bg-white border-[#EAE5F3] text-[#5B2E91] hover:bg-[#F5F1FC]'
              )}
            >
              <span>Sign in</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Waiting Room Stage */}
      <main className="flex-1 w-full max-w-[1060px] mx-auto px-4 sm:px-8 pt-2 pb-24 sm:pt-6 lg:py-10 flex flex-col lg:justify-center">
        <div className="w-full flex-1 lg:flex-initial flex flex-col lg:grid lg:grid-cols-12 gap-4 sm:gap-6 lg:gap-12 lg:items-center max-w-xl mx-auto lg:max-w-none">
          {/* Mobile & Tablet (< lg) Meeting Header Above Video */}
          <div className="lg:hidden space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#645D75]">
              <span className={cn('w-2 h-2 rounded-full shrink-0', isDark ? 'bg-[#B59CF7]' : 'bg-[#5B2E91]')} aria-hidden="true" />
              <span className={isDark ? 'text-[#B5AEC4]' : 'text-[#645D75]'}>
                {meetingDetails?.waitingRoom === true
                  ? 'Waiting for host'
                  : isPmi
                    ? 'Personal room ready'
                    : 'Waiting room ready'}
              </span>
            </div>

            <div className="space-y-1">
              <h1 className="font-serif text-[26px] sm:text-3xl font-semibold tracking-tight leading-[1.15]">
                {titleText}
              </h1>
              <div className={cn('flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs', isDark ? 'text-[#B5AEC4]' : 'text-[#645D75]')}>
                <span className="truncate max-w-[140px]">
                  {meetingDetails?.hostName || 'Forum Call'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {scheduledDate ? format(scheduledDate, 'EEE, MMM d · h:mm a') : 'Today'}
                </span>
                {room && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={handleCopyInvite}
                      className={cn(
                        'inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] transition-colors cursor-pointer max-w-[130px]',
                        isDark
                          ? 'bg-white/10 text-[#D4C5EE] hover:bg-white/15'
                          : 'bg-[#F5F1FC] text-[#5B2E91] hover:bg-[#EFEAF9]'
                      )}
                      title="Copy room link"
                    >
                      <span className="truncate">{room}</span>
                      {copiedInvite ? <Check size={11} className="shrink-0" /> : <Copy size={10} className="shrink-0 opacity-75" />}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Left: Video / Avatar Stage + Device Controls */}
          <section
            aria-label="Camera and microphone preview"
            className="lg:col-span-6 flex flex-col items-center"
          >
            <div className="w-full aspect-[4/3] rounded-[22px] sm:rounded-[24px] overflow-hidden bg-[#1B1626] relative flex items-center justify-center shadow-[0_24px_48px_-22px_rgba(27,22,38,0.45)]">
              {preJoinCam && !cameraPermissionError ? (
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className={cn(
                    'w-full h-full object-cover',
                    isMirrored && 'scale-x-[-1]',
                    preJoinBg === 'blur' && 'blur-md scale-105'
                  )}
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center px-6 text-center select-none">
                  {/* Concentric Bronze/Amber Audio Ring */}
                  <div className="relative flex items-center justify-center mb-4 sm:mb-5">
                    <div
                      aria-hidden="true"
                      className="w-[100px] h-[100px] sm:w-[110px] sm:h-[110px] rounded-full border border-[#8C6239]/55 flex items-center justify-center transition-transform duration-100 ease-out"
                      style={{ transform: `scale(${outerRingScale})` }}
                    >
                      <div
                        className="w-[84px] h-[84px] sm:w-[94px] sm:h-[94px] rounded-full border-2 border-[#C48A47]/80 flex items-center justify-center p-1 transition-transform duration-100 ease-out"
                        style={{ transform: `scale(${innerRingScale})` }}
                      >
                        {user?.photoURL && !avatarLoadError ? (
                          <img
                            src={user.photoURL}
                            alt={displayName}
                            onError={() => setAvatarLoadError(true)}
                            className="w-full h-full rounded-full object-cover bg-[#D4C5EE]"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full rounded-full bg-[#3A2F52] flex items-center justify-center text-2xl font-serif font-semibold text-white">
                            {avatarInitial}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <p className="text-sm font-semibold text-white">
                    {cameraPermissionError ? 'Camera access needed' : 'Camera is off'}
                  </p>
                  <p className="mt-1 text-xs text-[#AEA7BF] max-w-[270px] sm:max-w-[300px] leading-relaxed">
                    {cameraPermissionError
                      ? 'Allow camera access in your browser to preview video before joining.'
                      : preJoinMic
                        ? 'Mic is active — tap camera below to preview video.'
                        : 'Microphone is muted — unmute or turn on your camera below.'}
                  </p>

                  {cameraPermissionError && (
                    <button
                      type="button"
                      onClick={onRequestCameraAccess}
                      className="mt-3.5 px-4 py-2 rounded-full bg-[#5B2E91] hover:bg-[#4A2378] text-white text-xs font-medium transition-colors cursor-pointer"
                    >
                      Enable camera
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Desktop 3-Button Row Below Video (mobile uses fixed Waiting Room bottom menu) */}
            <div className="hidden lg:flex lg:flex-wrap items-center lg:justify-between gap-2.5 mt-4 w-full">
              <button
                type="button"
                onClick={onToggleMic}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap min-w-0',
                  preJoinMic
                    ? isDark
                      ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                      : 'bg-white border-[#EAE5F3] text-[#181326] hover:bg-[#F5F1FC]'
                    : isDark
                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-300 hover:bg-rose-500/20'
                      : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                )}
              >
                {preJoinMic ? (
                  <Mic size={13} className={cn('shrink-0', isDark ? 'text-[#A78BFA]' : 'text-[#5B2E91]')} />
                ) : (
                  <MicOff size={13} className={cn('shrink-0', isDark ? 'text-rose-400' : 'text-rose-600')} />
                )}
                <span className="truncate">{preJoinMic ? 'Mic On' : 'Mic Off'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!preJoinCam && cameraPermissionError) {
                    onRequestCameraAccess();
                  } else {
                    onToggleCam();
                  }
                }}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap min-w-0',
                  preJoinCam
                    ? 'bg-[#EFEAF9] border-[#D4C5EE] text-[#5B2E91] hover:bg-[#E5DDF5]'
                    : isDark
                      ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                      : 'bg-white border-[#EAE5F3] text-[#181326] hover:bg-[#F5F1FC]'
                )}
              >
                {preJoinCam ? (
                  <VideoIcon size={13} className="shrink-0" />
                ) : (
                  <VideoOff size={13} className="text-[#6E677D] shrink-0" />
                )}
                <span className="lg:hidden truncate">{preJoinCam ? 'Cam On' : 'Cam Off'}</span>
                <span className="hidden lg:inline truncate">{preJoinCam ? 'Camera On' : 'Camera Off'}</span>
              </button>

              {/* Audio Output / Speaker Picker */}
              <div className="relative" ref={speakerDropdownRef}>
                <button
                  type="button"
                  onClick={() => setSpeakerMenuOpen((v) => !v)}
                  className={cn(
                    'w-full lg:w-auto inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-4 py-2 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap lg:max-w-[200px]',
                    isDark
                      ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                      : 'bg-white border-[#EAE5F3] text-[#4B4358] hover:bg-[#F5F1FC]'
                  )}
                >
                  <Headphones size={13} className="shrink-0 text-[#6E677D]" />
                  <span className="lg:hidden truncate">Speakers</span>
                  <span className="hidden lg:inline truncate">{speakerLabel}</span>
                  <ChevronDown size={13} className="hidden lg:inline shrink-0 text-[#6E677D]" />
                </button>

                {speakerMenuOpen && (
                  <div
                    className={cn(
                      'absolute right-0 bottom-full mb-2 w-60 max-w-[calc(100vw-2rem)] rounded-2xl shadow-xl border p-1.5 z-30',
                      isDark
                        ? 'bg-[#1E1A2D] border-white/15 text-white'
                        : 'bg-white border-[#EAE5F3] text-[#181326]'
                    )}
                  >
                    {speakerDevices.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-[#6E677D]">
                        Default browser audio output
                      </div>
                    ) : (
                      speakerDevices.map((dev) => (
                        <button
                          key={dev.deviceId}
                          type="button"
                          onClick={() => {
                            setSelectedSpeakerId(dev.deviceId);
                            setSpeakerMenuOpen(false);
                          }}
                          className={cn(
                            'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs text-left cursor-pointer transition-colors',
                            selectedSpeakerId === dev.deviceId
                              ? 'bg-[#F5F1FC] text-[#5B2E91] font-medium'
                              : isDark
                                ? 'hover:bg-white/10'
                                : 'hover:bg-[#F8F6FC]'
                          )}
                        >
                          <span className="truncate">{dev.label}</span>
                          {selectedSpeakerId === dev.deviceId && (
                            <Check size={13} className="shrink-0 text-[#5B2E91]" />
                          )}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {preJoinCam && (
                <button
                  type="button"
                  onClick={onToggleBg}
                  className={cn(
                    'col-span-3 lg:col-span-1 justify-self-center inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 lg:py-2 rounded-full text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap',
                    preJoinBg !== 'none'
                      ? 'bg-[#5B2E91] border-[#5B2E91] text-white'
                      : isDark
                        ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                        : 'bg-white border-[#EAE5F3] text-[#4B4358] hover:bg-[#F5F1FC]'
                  )}
                  title="Toggle background blur"
                >
                  <SlidersHorizontal size={13} />
                  <span>Background blur</span>
                </button>
              )}
            </div>
          </section>

          {/* Right / Lower Mobile Strip: Editorial Details, Attendee Strip & Join CTA */}
          <section
            aria-label="Meeting details and join controls"
            className="lg:col-span-6 flex-1 lg:flex-initial flex flex-col items-stretch lg:items-start space-y-4 lg:space-y-5"
          >
            {/* Desktop Editorial Details (hidden on < lg because shown above video) */}
            <div className="hidden lg:flex lg:flex-col lg:items-start lg:space-y-4 w-full">
              <div className={cn(
                'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium',
                isDark ? 'bg-[#5B2E91]/25 text-[#C4B5FD]' : 'bg-[#F5F1FC] text-[#5B2E91]'
              )}>
                <Clock size={12} className="shrink-0" />
                <span>
                  {meetingDetails?.waitingRoom === true
                    ? 'Waiting for host to start'
                    : isPmi
                      ? 'Personal room ready'
                      : 'Waiting room ready'}
                </span>
              </div>

              <div className="space-y-2 w-full">
                <h1 className="font-serif text-[38px] font-semibold tracking-tight leading-[1.15]">
                  {titleText}
                </h1>

                <p className={cn('text-sm', isDark ? 'text-[#B5AEC4]' : 'text-[#645D75]')}>
                  {meetingDetails?.hostName ? `Hosted by ${meetingDetails.hostName}` : 'Forum Call'}
                  {scheduledDate ? (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span className="tabular-nums">
                        {format(scheduledDate, 'EEE, MMM d · h:mm a')}
                      </span>
                    </>
                  ) : (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>Today</span>
                    </>
                  )}
                </p>

                {room && (
                  <div className="pt-1">
                    <span
                      className={cn(
                        'inline-block px-2.5 py-1 rounded-lg font-mono text-xs',
                        isDark
                          ? 'bg-white/10 text-[#D4C5EE]'
                          : 'bg-[#F5F1FC] text-[#5B2E91]'
                      )}
                    >
                      {room}
                    </span>
                  </div>
                )}
              </div>

              {/* Desktop Participant Stack */}
              <div className="flex items-center gap-2.5">
                <div className="flex items-center -space-x-2">
                  {attendeeNames.length > 0 ? (
                    attendeeNames.slice(0, 3).map((person, idx) => {
                      const initials = person
                        .split(/\s+/)
                        .map((p) => p[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase();
                      return (
                        <span
                          key={`${person}-${idx}`}
                          className={cn(
                            'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold ring-2',
                            isDark ? 'ring-[#13111C]' : 'ring-white',
                            idx === 0
                              ? 'bg-[#EFEAF9] text-[#5B2E91]'
                              : idx === 1
                                ? 'bg-[#E8EFFD] text-[#3157B5]'
                                : 'bg-[#E5DDF5] text-[#3D1F63]'
                          )}
                        >
                          {initials || 'P'}
                        </span>
                      );
                    })
                  ) : (
                    <span
                      className={cn(
                        'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold ring-2 bg-[#EFEAF9] text-[#5B2E91]',
                        isDark ? 'ring-[#13111C]' : 'ring-white'
                      )}
                    >
                      {avatarInitial}
                    </span>
                  )}
                </div>
                <span className={cn('text-xs', isDark ? 'text-[#B5AEC4]' : 'text-[#645D75]')}>
                  {attendeeNames.length > 1
                    ? `${attendeeNames.length} people on the invite`
                    : attendeeNames.length === 1
                      ? `${attendeeNames[0]} is on the invite`
                      : `Joining as ${displayName}`}
                </span>
              </div>
            </div>

            {/* Mobile & Tablet (< lg) Compact Lavender Attendee Strip */}
            <div
              className={cn(
                'lg:hidden w-full rounded-full px-4 py-2.5 flex items-center justify-between gap-3 border',
                isDark
                  ? 'bg-white/5 border-white/10'
                  : 'bg-[#F5F1FC] border-[#EAE2F8]'
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex items-center -space-x-2 shrink-0">
                  {attendeeNames.length > 0 ? (
                    attendeeNames.slice(0, 2).map((person, idx) => {
                      const initials = person
                        .split(/\s+/)
                        .map((p) => p[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase();
                      return (
                        <span
                          key={`${person}-${idx}`}
                          className={cn(
                            'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold ring-2',
                            isDark ? 'ring-[#13111C]' : 'ring-[#F5F1FC]',
                            idx === 0
                              ? 'bg-[#E5DDF5] text-[#5B2E91]'
                              : 'bg-[#E8EFFD] text-[#3157B5]'
                          )}
                        >
                          {initials || 'P'}
                        </span>
                      );
                    })
                  ) : (
                    <span
                      className={cn(
                        'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold ring-2 bg-[#E5DDF5] text-[#5B2E91]',
                        isDark ? 'ring-[#13111C]' : 'ring-[#F5F1FC]'
                      )}
                    >
                      {avatarInitial}
                    </span>
                  )}
                </div>
                <span className={cn('text-xs truncate', isDark ? 'text-[#B5AEC4]' : 'text-[#645D75]')}>
                  {attendeeNames.length > 0
                    ? `${attendeeNames.length} invited`
                    : meetingDetails?.waitingRoom === true
                      ? 'Waiting room'
                      : 'Room ready'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setIsEditingName((v) => !v)}
                className={cn(
                  'text-xs font-medium truncate max-w-[165px] cursor-pointer hover:underline',
                  isDark ? 'text-white' : 'text-[#181326]'
                )}
                title="Tap to edit display name"
              >
                Joining as {firstName}
              </button>
            </div>

            {/* Editable Name Field for Guests or when Editing */}
            {(!user || isEditingName || !name.trim()) && (
              <form onSubmit={handleSubmitJoin} className="w-full lg:max-w-sm">
                <label
                  htmlFor="prejoin-display-name"
                  className={cn(
                    'block text-[11px] font-medium mb-1',
                    isDark ? 'text-[#B5AEC4]' : 'text-[#645D75]'
                  )}
                >
                  Your display name
                </label>
                <input
                  id="prejoin-display-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => onNameChange(e.target.value)}
                  disabled={isJoining}
                  placeholder="Enter your name to join..."
                  className={cn(
                    'w-full px-4 py-2.5 rounded-xl text-sm border focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/25 transition-colors',
                    isDark
                      ? 'bg-white/10 border-white/15 text-white placeholder:text-white/40'
                      : 'bg-[#F8F6FC] border-[#E5DDF5] text-[#181326] placeholder:text-[#9890A8] focus:bg-white'
                  )}
                />
              </form>
            )}

            {peerTabLock.occupied && (
              <div className={cn(
                'w-full px-4 py-2.5 rounded-2xl border text-xs leading-relaxed',
                isDark
                  ? 'bg-[#5B2E91]/20 border-[#B59CF7]/30 text-[#D4C5EE]'
                  : 'bg-[#F5F1FC] border-[#E5DDF5] text-[#3D1F63]'
              )}>
                This room is open in another tab
                {peerTabLock.holderName ? ` (${peerTabLock.holderName})` : ''}. Joining switches it here.
              </div>
            )}

            {joinError && (
              <div className="w-full px-4 py-2.5 rounded-2xl bg-rose-50 text-rose-700 text-xs leading-relaxed">
                {joinError}
              </div>
            )}

            {/* Action Pills: Mobile full-width bottom bar + circular Share button; Desktop standard row */}
            <div className="mt-auto lg:mt-0 pt-3 lg:pt-1 flex items-center gap-2.5 sm:gap-3 w-full">
              <button
                type="button"
                onClick={() => handleSubmitJoin()}
                disabled={!name.trim() || isJoining}
                className="flex-1 lg:flex-initial inline-flex items-center justify-center gap-2 px-6 py-3.5 lg:py-3 rounded-full bg-[#5B2E91] hover:bg-[#4A2378] text-white text-sm lg:text-sm font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shadow-xs"
              >
                {isJoining ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Connecting...</span>
                  </>
                ) : (
                  <>
                    <VideoIcon size={15} />
                    <span>{peerTabLock.occupied ? 'Switch Here & Join' : 'Join Meeting'}</span>
                  </>
                )}
              </button>

              {room && (
                <>
                  {/* Mobile circular Share icon button */}
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    aria-label={copiedInvite ? 'Invite copied' : 'Share or copy invite link'}
                    className={cn(
                      'lg:hidden w-12 h-12 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0',
                      isDark
                        ? 'bg-white/5 border-white/15 text-white hover:bg-white/10'
                        : 'bg-white border-[#EAE5F3] text-[#4B4358] hover:bg-[#F5F1FC]'
                    )}
                  >
                    {copiedInvite ? <Check size={16} className="text-[#5B2E91]" /> : <Share size={16} />}
                  </button>

                  {/* Desktop Copy Invite pill */}
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    className={cn(
                      'hidden lg:inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full border text-sm font-medium transition-colors cursor-pointer whitespace-nowrap',
                      isDark
                        ? 'bg-white/5 border-white/15 text-white hover:bg-white/10'
                        : 'bg-white border-[#EAE5F3] text-[#181326] hover:bg-[#F5F1FC]'
                    )}
                  >
                    {copiedInvite ? (
                      <>
                        <Check size={14} className="text-[#5B2E91]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={14} className="text-[#6E677D]" />
                        <span>Copy Invite</span>
                      </>
                    )}
                  </button>
                </>
              )}
            </div>

            {/* Desktop Lavender Waiting Card with Walker Illustration */}
            <div
              className={cn(
                'hidden lg:flex w-full rounded-2xl px-5 py-4 items-center justify-between gap-4 border',
                isDark
                  ? 'bg-white/5 border-white/10'
                  : 'bg-[#F5F1FC] border-[#EAE2F8]'
              )}
            >
              <p
                className={cn(
                  'text-[13px] leading-relaxed max-w-[230px]',
                  isDark ? 'text-[#D4C5EE]' : 'text-[#645D75]'
                )}
              >
                {meetingDetails?.waitingRoom === true
                  ? `Hang tight — ${hostName} will let you in shortly.`
                  : `Your audio and video are set — step into the room whenever you're ready.`}
              </p>

              <img
                src="/illustrations/waiting-walker.png"
                alt=""
                loading="eager"
                decoding="async"
                className="w-[74px] h-[88px] object-contain shrink-0 select-none pointer-events-none"
              />
            </div>
          </section>
        </div>
      </main>

      {/* Waiting Room Mobile Bottom Menu */}
      <nav
        aria-label="Waiting room controls"
        className={cn(
          'lg:hidden fixed inset-x-0 bottom-0 z-[75] border-t backdrop-blur-md pb-[max(0.35rem,env(safe-area-inset-bottom))]',
          isDark
            ? 'bg-[#1B1826]/96 border-white/10 text-white'
            : 'bg-white/96 border-[#F0ECF7] text-[#181326]'
        )}
      >
        <div className="relative max-w-md mx-auto grid grid-cols-4 items-center h-[60px] px-2" ref={mobileSpeakerDropdownRef}>
          {speakerMenuOpen && (
            <div
              className={cn(
                'absolute bottom-full right-2 mb-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl shadow-xl border p-1.5 z-30',
                isDark
                  ? 'bg-[#1E1A2D] border-white/15 text-white'
                  : 'bg-white border-[#EAE5F3] text-[#181326]'
              )}
            >
              {speakerDevices.length === 0 ? (
                <div className="px-3 py-2 text-xs text-[#6E677D]">
                  Default browser audio output
                </div>
              ) : (
                speakerDevices.map((dev) => (
                  <button
                    key={dev.deviceId}
                    type="button"
                    onClick={() => {
                      setSelectedSpeakerId(dev.deviceId);
                      setSpeakerMenuOpen(false);
                    }}
                    className={cn(
                      'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs text-left cursor-pointer transition-colors',
                      selectedSpeakerId === dev.deviceId
                        ? (isDark ? 'bg-[#5B2E91]/30 text-[#C4B5FD] font-medium' : 'bg-[#F5F1FC] text-[#5B2E91] font-medium')
                        : (isDark ? 'hover:bg-white/10' : 'hover:bg-[#F8F6FC]')
                    )}
                  >
                    <span className="truncate">{dev.label}</span>
                    {selectedSpeakerId === dev.deviceId && (
                      <Check size={13} className={cn('shrink-0', isDark ? 'text-[#C4B5FD]' : 'text-[#5B2E91]')} />
                    )}
                  </button>
                ))
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleMic}
            className={cn(
              'flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer',
              preJoinMic
                ? (isDark ? 'text-[#C4B5FD]' : 'text-[#5B2E91]')
                : (isDark ? 'text-rose-400' : 'text-rose-600')
            )}
          >
            {preJoinMic ? <Mic size={20} strokeWidth={1.85} /> : <MicOff size={20} strokeWidth={1.85} />}
            <span className="text-[11px] font-medium leading-none">{preJoinMic ? 'Mic' : 'Muted'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!preJoinCam && cameraPermissionError) {
                onRequestCameraAccess();
              } else {
                onToggleCam();
              }
            }}
            className={cn(
              'flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer',
              preJoinCam
                ? (isDark ? 'text-[#C4B5FD]' : 'text-[#5B2E91]')
                : (isDark ? 'text-[#9890A8]' : 'text-[#6E677D]')
            )}
          >
            {preJoinCam ? <VideoIcon size={20} strokeWidth={1.85} /> : <VideoOff size={20} strokeWidth={1.85} />}
            <span className="text-[11px] font-medium leading-none">{preJoinCam ? 'Camera' : 'Cam Off'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSpeakerMenuOpen((v) => !v)}
            className={cn(
              'flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer',
              speakerMenuOpen
                ? (isDark ? 'text-[#C4B5FD]' : 'text-[#5B2E91]')
                : (isDark ? 'text-[#9890A8]' : 'text-[#6E677D]')
            )}
          >
            <Headphones size={20} strokeWidth={1.85} />
            <span className="text-[11px] font-medium leading-none">Speakers</span>
          </button>

          {preJoinCam ? (
            <button
              type="button"
              onClick={onToggleBg}
              className={cn(
                'flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer',
                preJoinBg !== 'none'
                  ? (isDark ? 'text-[#C4B5FD]' : 'text-[#5B2E91]')
                  : (isDark ? 'text-[#9890A8]' : 'text-[#6E677D]')
              )}
            >
              <SlidersHorizontal size={20} strokeWidth={1.85} />
              <span className="text-[11px] font-medium leading-none">Effects</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCopyInvite}
              className={cn(
                'flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors cursor-pointer',
                copiedInvite
                  ? (isDark ? 'text-[#C4B5FD]' : 'text-[#5B2E91]')
                  : (isDark ? 'text-[#9890A8]' : 'text-[#6E677D]')
              )}
            >
              {copiedInvite ? <Check size={20} strokeWidth={1.85} /> : <Copy size={20} strokeWidth={1.85} />}
              <span className="text-[11px] font-medium leading-none">{copiedInvite ? 'Copied' : 'Invite'}</span>
            </button>
          )}
        </div>
      </nav>
    </div>
  );
}
