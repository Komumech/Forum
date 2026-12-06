import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Loader2,
  Mic,
  MicOff,
  Moon,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Video as VideoIcon,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '../lib/utils';
import {
  MEETING_WAVE_PALETTES,
  MeetingThemeMode,
  MeetingWaveColorId,
  getWavePalette,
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
  meetingWaveColor,
  onChangeMeetingWaveColor,
  onBack,
  onJoin,
}: PreJoinLobbyProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [micCheckActive, setMicCheckActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micCheckNotice, setMicCheckNotice] = useState<string | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopMicCheck = () => {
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
    setMicCheckActive(false);
  };

  useEffect(() => {
    if (!preJoinMic && micCheckActive) {
      stopMicCheck();
    }
  }, [preJoinMic, micCheckActive]);

  useEffect(() => {
    return () => {
      stopMicCheck();
    };
  }, []);

  const toggleMicCheck = async () => {
    setMicCheckNotice(null);
    if (micCheckActive) {
      stopMicCheck();
      return;
    }
    if (!preJoinMic) {
      onToggleMic();
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicCheckNotice('Mic test unavailable in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);
      setMicCheckActive(true);

      const sample = () => {
        if (!micStreamRef.current) return;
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
      setMicCheckNotice('Allow mic access to test input.');
      stopMicCheck();
    }
  };

  const handleCopyInvite = async () => {
    if (!room) return;
    const url = `${window.location.origin}/meeting/${room}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {}
  };

  const handleSubmitJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || isJoining) return;
    stopMicCheck();
    onJoin();
  };

  const handleNavigateBack = () => {
    stopMicCheck();
    onBack();
  };

  const activePalette = getWavePalette(meetingWaveColor);
  const displayName = name.trim() || user?.displayName || 'Guest';
  const avatarInitial = displayName.charAt(0).toUpperCase() || '?';

  const isPmi = Boolean(room?.startsWith('pmi-'));
  const recurrenceLabel =
    meetingDetails?.recurrence && meetingDetails.recurrence !== 'none'
      ? `Recurring · ${String(meetingDetails.recurrence)}`
      : null;
  const scheduledDate = meetingDetails?.startTime?.toDate
    ? meetingDetails.startTime.toDate()
    : meetingDetails?.startTime instanceof Date
      ? meetingDetails.startTime
      : null;

  const specialKindLabel = isPmi ? 'Personal Room' : recurrenceLabel;
  const ringScale = 1 + micLevel * 0.24;

  return (
    <div className="min-h-screen bg-[#F7F7F4] text-slate-900 relative overflow-x-hidden flex flex-col selection:bg-emerald-100 selection:text-emerald-950">
      {/* Subtle architectural emerald & warm-stone studio wash */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          backgroundImage:
            'radial-gradient(62% 50% at 12% 8%, rgba(4, 120, 87, 0.06), transparent 70%), radial-gradient(48% 42% at 90% 92%, rgba(16, 185, 129, 0.045), transparent 72%)',
        }}
      />

      {/* Clean Borderless Top Strip */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={handleNavigateBack}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 -ml-2 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-white/75 transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[44px]"
          >
            <ArrowLeft size={15} />
            <span>{user ? 'Dashboard' : 'Home'}</span>
          </button>

          <div className="hidden sm:flex items-center gap-2 whitespace-nowrap shrink-0">
            <img
              src="/forum-logo.png"
              alt="Komu Forum"
              className="w-5 h-5 object-contain"
              referrerPolicy="no-referrer"
            />
            <span className="text-sm font-semibold tracking-tight text-slate-900">
              Komu Forum
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {room && (
            <button
              type="button"
              onClick={handleCopyInvite}
              title="Copy invite link"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/80 hover:bg-white text-xs font-medium text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer whitespace-nowrap min-h-[44px]"
            >
              {copiedCode ? (
                <>
                  <Check size={13} className="text-emerald-700 shrink-0" />
                  <span className="text-emerald-800">Copied</span>
                </>
              ) : (
                <>
                  <Copy size={13} className="text-slate-400 shrink-0" />
                  <span className="font-mono tabular-nums max-w-[96px] sm:max-w-none truncate">
                    {room}
                  </span>
                </>
              )}
            </button>
          )}

          <div
            role="group"
            aria-label="Room appearance"
            className="inline-flex items-center p-1 rounded-xl bg-white/80 min-h-[44px]"
          >
            <button
              type="button"
              onClick={() => onChangeMeetingTheme('light')}
              title="Bright theme"
              aria-label="Bright theme"
              className={cn(
                'inline-flex items-center justify-center gap-1.5 px-2.5 min-h-[36px] rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                meetingTheme === 'light'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Sun size={14} />
              <span className="hidden sm:inline">Bright</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMeetingTheme('dark')}
              title="Dark theme"
              aria-label="Dark theme"
              className={cn(
                'inline-flex items-center justify-center gap-1.5 px-2.5 min-h-[36px] rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                meetingTheme === 'dark'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Moon size={14} />
              <span className="hidden sm:inline">Dark</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Stage */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pb-8 sm:pb-10 pt-2 sm:pt-4 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-7 lg:gap-10 items-stretch">
          {/* Left: Cinema Green Room Stage */}
          <section
            aria-label="Camera and microphone preview"
            className="lg:col-span-7 flex flex-col"
          >
            <div className="relative w-full aspect-[4/3] sm:aspect-video lg:aspect-auto lg:h-full lg:min-h-[520px] rounded-[24px] sm:rounded-[28px] overflow-hidden bg-[#101214] shadow-[0_20px_50px_-20px_rgba(15,23,42,0.26)] flex items-center justify-center">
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
                <div className="relative w-full h-full flex flex-col items-center justify-center px-5 pb-14 sm:pb-16 text-center overflow-hidden">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: `radial-gradient(60% 58% at 50% 45%, ${activePalette.primary}, rgba(16,18,20,0) 74%)`,
                    }}
                  />

                  {/* Borderless Acoustic Glow Discs (animate with voice during mic test) */}
                  <div className="relative flex items-center justify-center">
                    <div
                      aria-hidden="true"
                      className="absolute w-32 h-32 sm:w-40 sm:h-40 rounded-full bg-white/[0.05] transition-transform duration-100 ease-out"
                      style={{
                        transform: `scale(${ringScale})`,
                        opacity: micCheckActive ? 0.45 + micLevel * 0.45 : 0.2,
                      }}
                    />
                    <div
                      aria-hidden="true"
                      className="absolute w-44 h-44 sm:w-56 sm:h-56 rounded-full bg-white/[0.025] transition-transform duration-150 ease-out"
                      style={{
                        transform: `scale(${1 + micLevel * 0.32})`,
                        opacity: micCheckActive ? 0.25 + micLevel * 0.35 : 0.1,
                      }}
                    />

                    {user?.photoURL ? (
                      <div className="relative z-10 w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden shadow-2xl">
                        <img
                          src={user.photoURL}
                          alt={displayName}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    ) : (
                      <div className="relative z-10 w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-white/12 backdrop-blur-md flex items-center justify-center text-2xl sm:text-3xl font-medium text-white shadow-2xl">
                        {avatarInitial}
                      </div>
                    )}
                  </div>

                  {cameraPermissionError && (
                    <div className="relative z-10 mt-5 max-w-xs space-y-2.5">
                      <p className="text-slate-300 text-xs leading-relaxed">
                        Camera is off in browser settings.
                      </p>
                      <button
                        type="button"
                        onClick={onRequestCameraAccess}
                        className="px-4 py-2 min-h-[40px] bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded-xl transition-colors cursor-pointer"
                      >
                        Enable camera
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Subtle bottom scrim behind controls */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/75 via-black/30 to-transparent"
              />

              {/* Live mic input indicator only while actively testing mic */}
              {micCheckActive && (
                <div
                  aria-label="Live microphone input level"
                  className="absolute top-3.5 right-4 z-20 flex items-end gap-0.5 h-4 px-2.5 py-1 rounded-lg bg-black/50 backdrop-blur-md pointer-events-none"
                >
                  {[0.2, 0.45, 0.7, 0.9].map((threshold, idx) => (
                    <span
                      key={idx}
                      className={cn(
                        'w-1 rounded-full transition-all duration-75',
                        micLevel >= threshold ? 'bg-emerald-400' : 'bg-white/25'
                      )}
                      style={{ height: `${6 + idx * 2}px` }}
                    />
                  ))}
                </div>
              )}

              {/* Borderless Bottom Floating Control Dock */}
              <div className="absolute bottom-3.5 sm:bottom-5 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-1.5rem)]">
                <div className="flex items-center gap-1.5 sm:gap-2 p-1.5 rounded-2xl bg-[#16191c]/82 backdrop-blur-xl shadow-2xl">
                  <button
                    type="button"
                    onClick={onToggleMic}
                    className={cn(
                      'min-h-[44px] min-w-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      preJoinMic
                        ? 'bg-white/10 hover:bg-white/18 text-white'
                        : 'bg-rose-600 hover:bg-rose-700 text-white'
                    )}
                    title={preJoinMic ? 'Mute microphone' : 'Unmute microphone'}
                  >
                    {preJoinMic ? <Mic size={16} /> : <MicOff size={16} />}
                    <span className="hidden sm:inline">{preJoinMic ? 'Mic on' : 'Muted'}</span>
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
                      'min-h-[44px] min-w-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      preJoinCam
                        ? 'bg-white/10 hover:bg-white/18 text-white'
                        : 'bg-rose-600 hover:bg-rose-700 text-white'
                    )}
                    title={preJoinCam ? 'Turn camera off' : 'Turn camera on'}
                  >
                    {preJoinCam ? <VideoIcon size={16} /> : <VideoOff size={16} />}
                    <span className="hidden sm:inline">{preJoinCam ? 'Camera' : 'Cam off'}</span>
                  </button>

                  {preJoinCam && (
                    <button
                      type="button"
                      onClick={onToggleBg}
                      className={cn(
                        'min-h-[44px] min-w-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                        preJoinBg !== 'none'
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          : 'bg-white/10 hover:bg-white/18 text-white'
                      )}
                      title="Toggle background blur"
                    >
                      <SlidersHorizontal size={16} />
                      <span className="hidden sm:inline">Blur</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void toggleMicCheck()}
                    className={cn(
                      'min-h-[44px] min-w-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      micCheckActive
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-white/10 hover:bg-white/18 text-white'
                    )}
                    title={micCheckActive ? 'Stop mic check' : 'Test microphone'}
                  >
                    <Volume2 size={16} />
                    <span className="hidden sm:inline">
                      {micCheckActive ? 'Testing' : 'Test mic'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {micCheckNotice && (
              <p className="mt-2.5 px-2 text-xs text-slate-500">{micCheckNotice}</p>
            )}
          </section>

          {/* Right: Clean Borderless Join Console */}
          <section
            aria-label="Meeting details and join controls"
            className="lg:col-span-5 bg-white/95 lg:bg-white rounded-[24px] sm:rounded-[28px] p-5 sm:p-7 lg:p-9 shadow-[0_14px_40px_-16px_rgba(15,23,42,0.07)] flex flex-col justify-between gap-6"
          >
            <div className="space-y-5">
              {meetingDetails?.coverImage && (
                <div className="w-full aspect-video rounded-2xl overflow-hidden bg-stone-100">
                  <img
                    src={meetingDetails.coverImage}
                    alt={meetingDetails?.title || 'Meeting cover'}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
              )}

              {/* Heading & Essential Metadata Only */}
              <div className="space-y-1.5">
                {specialKindLabel && (
                  <p className="text-xs font-medium text-emerald-800">
                    {specialKindLabel}
                  </p>
                )}

                <h1 className="text-2xl sm:text-3xl font-semibold text-slate-900 tracking-tight leading-[1.15] text-balance">
                  {meetingDetails?.title || 'Ready to join'}
                </h1>

                {(meetingDetails?.hostName || scheduledDate) && (
                  <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                    {meetingDetails?.hostName && <>Hosted by {meetingDetails.hostName}</>}
                    {meetingDetails?.hostName && scheduledDate && (
                      <span aria-hidden="true"> · </span>
                    )}
                    {scheduledDate && (
                      <span className="tabular-nums">
                        {format(scheduledDate, 'EEE, MMM d · h:mm a')}
                      </span>
                    )}
                  </p>
                )}

                {meetingDetails?.waitingRoom === true && (
                  <div className="flex items-center gap-1.5 pt-1 text-xs text-slate-500">
                    <ShieldCheck size={14} className="text-emerald-700 shrink-0" />
                    <span>Waiting room active</span>
                  </div>
                )}
              </div>

              {/* Voice Glow Swatches (Borderless) */}
              <div className="flex items-center justify-between gap-3 py-1">
                <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
                  Voice glow
                </span>
                <div className="flex items-center gap-2.5">
                  {MEETING_WAVE_PALETTES.map((palette) => {
                    const selected = meetingWaveColor === palette.id;
                    return (
                      <button
                        key={palette.id}
                        type="button"
                        onClick={() => onChangeMeetingWaveColor(palette.id)}
                        title={palette.label}
                        aria-label={`Select ${palette.label} wave glow`}
                        aria-pressed={selected}
                        className={cn(
                          'w-6 h-6 rounded-full transition-transform cursor-pointer shrink-0',
                          selected
                            ? 'scale-110 ring-2 ring-offset-2 ring-emerald-700'
                            : 'hover:scale-105 opacity-85 hover:opacity-100'
                        )}
                        style={{ backgroundColor: palette.swatch }}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Join Form */}
              <form onSubmit={handleSubmitJoin} className="space-y-3.5">
                {peerTabLock.occupied && (
                  <div className="px-4 py-3 bg-amber-50/90 rounded-2xl text-xs text-amber-900 leading-relaxed">
                    Open in another tab
                    {peerTabLock.holderName ? ` (${peerTabLock.holderName})` : ''}. Joining switches it here.
                  </div>
                )}

                {joinError && (
                  <div className="px-4 py-3 bg-rose-50/90 rounded-2xl text-xs text-rose-800 leading-relaxed">
                    {joinError}
                  </div>
                )}

                <div className="relative flex items-center">
                  <div
                    aria-hidden="true"
                    className="absolute left-3.5 w-7 h-7 rounded-full overflow-hidden bg-stone-200/80 flex items-center justify-center text-[11px] font-semibold text-slate-700 shrink-0 pointer-events-none"
                  >
                    {user?.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt=""
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      avatarInitial
                    )}
                  </div>
                  <input
                    id="prejoin-display-name"
                    aria-label="Your name"
                    type="text"
                    required
                    placeholder="Your name"
                    value={name}
                    onChange={(e) => onNameChange(e.target.value)}
                    disabled={isJoining}
                    className="w-full h-12 sm:h-[52px] pl-13 pr-4 bg-[#F4F4F1] rounded-2xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/25 text-sm text-slate-900 placeholder:text-slate-400 transition-all disabled:opacity-60"
                  />
                </div>

                <button
                  type="submit"
                  disabled={!name.trim() || isJoining}
                  className="w-full min-h-[50px] py-3.5 px-6 bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white rounded-2xl text-sm font-semibold tracking-tight whitespace-nowrap transition-all shadow-[0_10px_24px_-6px_rgba(4,120,87,0.38)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isJoining ? (
                    <>
                      <Loader2 size={17} className="animate-spin shrink-0" />
                      <span>Connecting...</span>
                    </>
                  ) : peerTabLock.occupied ? (
                    <>
                      <span>Switch here & join</span>
                      <ArrowRight size={16} className="shrink-0" />
                    </>
                  ) : (
                    <>
                      <span>Join meeting</span>
                      <ArrowRight size={16} className="shrink-0" />
                    </>
                  )}
                </button>
              </form>
            </div>

            {/* Quiet Unboxed Identity Row */}
            <div className="pt-1">
              {user ? (
                <p className="text-xs text-slate-500 truncate">
                  Signed in as{' '}
                  <span className="text-slate-800 font-medium">
                    {user.displayName || user.email}
                  </span>
                </p>
              ) : (
                <button
                  type="button"
                  onClick={onLogin}
                  className="text-xs text-emerald-800 hover:text-emerald-900 hover:underline font-medium cursor-pointer whitespace-nowrap min-h-[32px]"
                >
                  Sign in with Google
                </button>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
