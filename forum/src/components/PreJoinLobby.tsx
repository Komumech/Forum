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
      setMicCheckNotice('Microphone testing is unavailable in this browser.');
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
      setMicCheckNotice('Allow microphone access in your browser to test input levels.');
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

  const sessionKindLabel = isPmi
    ? 'Personal Room'
    : recurrenceLabel || 'Video Session';

  const ringScale = 1 + micLevel * 0.24;

  return (
    <div className="min-h-screen bg-[#F7F7F4] text-slate-900 relative overflow-x-hidden flex flex-col selection:bg-emerald-100 selection:text-emerald-950">
      {/* Subtle architectural emerald & warm-stone studio wash */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          backgroundImage:
            'radial-gradient(62% 50% at 12% 8%, rgba(4, 120, 87, 0.065), transparent 70%), radial-gradient(48% 42% at 90% 92%, rgba(16, 185, 129, 0.05), transparent 72%)',
        }}
      />

      {/* Top Navigation & Studio Context Strip */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={handleNavigateBack}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 -ml-2 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-white/80 transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <ArrowLeft size={15} />
            <span>{user ? 'Dashboard' : 'Home'}</span>
          </button>

          <span aria-hidden="true" className="h-4 w-px bg-stone-200 hidden sm:block" />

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
              title="Copy meeting invite link"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/90 hover:bg-white border border-stone-200/80 text-xs font-medium text-slate-700 hover:text-emerald-800 transition-colors cursor-pointer whitespace-nowrap min-h-[40px] shadow-2xs"
            >
              {copiedCode ? (
                <>
                  <Check size={13} className="text-emerald-700 shrink-0" />
                  <span className="text-emerald-800">Link copied</span>
                </>
              ) : (
                <>
                  <Copy size={13} className="text-slate-400 shrink-0" />
                  <span className="font-mono tabular-nums max-w-[110px] sm:max-w-none truncate">
                    {room}
                  </span>
                </>
              )}
            </button>
          )}

          {/* Live Room Appearance Quick Switch */}
          <div
            role="group"
            aria-label="Room appearance"
            className="inline-flex items-center p-1 rounded-xl bg-white/90 border border-stone-200/80 shadow-2xs"
          >
            <button
              type="button"
              onClick={() => onChangeMeetingTheme('light')}
              title="Bright room theme"
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                meetingTheme === 'light'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Sun size={13} />
              <span className="hidden sm:inline">Bright</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMeetingTheme('dark')}
              title="Dark room theme"
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                meetingTheme === 'dark'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Moon size={13} />
              <span className="hidden sm:inline">Dark</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Stage */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 pb-6 sm:pb-10 pt-1 sm:pt-4 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 lg:gap-9 items-stretch">
          {/* Left: Cinema Green Room Stage (Camera + Acoustic Standby + Dock) */}
          <section
            aria-label="Camera and microphone preview"
            className="lg:col-span-7 flex flex-col"
          >
            <div className="relative w-full aspect-[16/10] sm:aspect-video lg:aspect-auto lg:h-full lg:min-h-[540px] rounded-[24px] sm:rounded-[28px] overflow-hidden bg-[#101214] shadow-[0_22px_55px_-18px_rgba(15,23,42,0.28)] flex items-center justify-center">
              {preJoinCam && !cameraPermissionError ? (
                <>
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
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/65 via-black/25 to-transparent"
                  />
                </>
              ) : (
                <div className="relative w-full h-full flex flex-col items-center justify-center px-5 pt-4 pb-16 sm:pb-20 text-center overflow-hidden">
                  {/* Atmospheric emerald studio glow tailored to wave tint */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: `radial-gradient(60% 58% at 50% 44%, ${activePalette.primary}, rgba(16,18,20,0) 74%)`,
                    }}
                  />

                  {/* Concentric Acoustic Rings driven by live micLevel */}
                  <div className="relative flex items-center justify-center">
                    <div
                      aria-hidden="true"
                      className="absolute w-32 h-32 sm:w-40 sm:h-40 rounded-full border border-white/10 transition-transform duration-100 ease-out"
                      style={{
                        transform: `scale(${ringScale})`,
                        opacity: micCheckActive ? 0.35 + micLevel * 0.5 : 0.16,
                      }}
                    />
                    <div
                      aria-hidden="true"
                      className="absolute w-44 h-44 sm:w-56 sm:h-56 rounded-full border border-white/6 transition-transform duration-150 ease-out"
                      style={{
                        transform: `scale(${1 + micLevel * 0.32})`,
                        opacity: micCheckActive ? 0.2 + micLevel * 0.35 : 0.08,
                      }}
                    />

                    {user?.photoURL ? (
                      <div className="relative z-10 w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden ring-2 ring-white/20 shadow-2xl">
                        <img
                          src={user.photoURL}
                          alt={displayName}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    ) : (
                      <div className="relative z-10 w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-white/10 backdrop-blur-md ring-1 ring-white/20 flex items-center justify-center text-2xl sm:text-3xl font-medium text-white shadow-2xl">
                        {avatarInitial}
                      </div>
                    )}
                  </div>

                  {cameraPermissionError ? (
                    <div className="relative z-10 mt-4 max-w-xs space-y-2.5">
                      <p className="text-slate-300 text-xs leading-relaxed">
                        Camera access is off in browser settings. You can still join with audio only.
                      </p>
                      <button
                        type="button"
                        onClick={onRequestCameraAccess}
                        className="px-4 py-2 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded-xl transition-colors cursor-pointer"
                      >
                        Enable camera
                      </button>
                    </div>
                  ) : (
                    <p className="relative z-10 mt-3 text-slate-300/80 text-xs font-normal tracking-wide">
                      Camera off · Ready with audio
                    </p>
                  )}
                </div>
              )}

              {/* Bottom gradient scrim for dock legibility */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/80 via-black/35 to-transparent"
              />

              {/* Top-left live identity & audio state readout (unboxed typography) */}
              <div className="absolute top-3.5 left-4 right-4 sm:top-5 sm:left-5 sm:right-5 flex items-center justify-between gap-3 z-20 pointer-events-none">
                <div className="min-w-0 flex items-center gap-2 text-xs text-white/95 font-medium drop-shadow-xs">
                  <span className="truncate max-w-[160px] sm:max-w-[240px]">
                    {displayName}
                  </span>
                  <span aria-hidden="true" className="text-white/40">
                    ·
                  </span>
                  <span className="text-white/75 font-normal whitespace-nowrap">
                    {preJoinMic ? 'Mic on' : 'Muted'}
                  </span>
                </div>

                {micCheckActive && (
                  <div
                    aria-label="Live microphone input level"
                    className="flex items-end gap-0.5 h-3.5 px-2 py-0.5 rounded-lg bg-black/45 backdrop-blur-md"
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
              </div>

              {/* Bottom Floating Studio Control Bar */}
              <div className="absolute bottom-3.5 sm:bottom-5 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-1.5rem)]">
                <div className="flex items-center gap-1.5 sm:gap-2 p-1.5 rounded-2xl bg-[#16191c]/85 backdrop-blur-xl border border-white/12 shadow-2xl">
                  <button
                    type="button"
                    onClick={onToggleMic}
                    className={cn(
                      'min-h-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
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
                      'min-h-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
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
                        'min-h-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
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
                      'min-h-[44px] px-3 sm:px-3.5 rounded-xl flex items-center justify-center gap-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      micCheckActive
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        : 'bg-white/10 hover:bg-white/18 text-white'
                    )}
                    title={micCheckActive ? 'Stop mic check' : 'Test microphone input'}
                  >
                    <Volume2 size={16} />
                    <span className="hidden sm:inline">
                      {micCheckActive ? 'Testing mic' : 'Test mic'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {micCheckNotice && (
              <p className="mt-2 px-2 text-xs text-slate-500">{micCheckNotice}</p>
            )}
          </section>

          {/* Right: Editorial Join Console */}
          <section
            aria-label="Meeting details and join controls"
            className="lg:col-span-5 bg-white rounded-[24px] sm:rounded-[28px] p-5 sm:p-7 lg:p-9 border border-stone-200/75 shadow-[0_14px_40px_-14px_rgba(15,23,42,0.08)] flex flex-col justify-between gap-6"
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

              {/* Meeting Heading & Clean Unboxed Metadata */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium text-emerald-800">{sessionKindLabel}</span>
                  {room && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-500">{room}</span>
                    </>
                  )}
                </div>

                <h1 className="text-2xl sm:text-3xl lg:text-[2rem] font-semibold text-slate-900 tracking-tight leading-[1.15] text-balance">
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
                  <div className="flex items-center gap-2 pt-1 text-xs text-slate-600">
                    <ShieldCheck size={14} className="text-emerald-700 shrink-0" />
                    <span>Waiting room active · Host will admit you on entry</span>
                  </div>
                )}
              </div>

              {/* Room Voice Wave Tint Selection */}
              <div className="flex items-center justify-between gap-3 py-3 border-y border-stone-100">
                <span className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  Voice glow color
                </span>
                <div className="flex items-center gap-2">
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

              {/* Form */}
              <form onSubmit={handleSubmitJoin} className="space-y-4">
                {peerTabLock.occupied && (
                  <div className="p-3.5 bg-amber-50 border border-amber-200/80 rounded-2xl text-xs text-amber-900 leading-relaxed">
                    <p>
                      This meeting is already open in another tab
                      {peerTabLock.holderName ? ` (${peerTabLock.holderName})` : ''}. Joining here will switch the call to this tab.
                    </p>
                  </div>
                )}

                {joinError && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200/80 rounded-2xl text-xs text-rose-800 leading-relaxed">
                    <p>{joinError}</p>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="prejoin-display-name"
                    className="block text-xs font-medium text-slate-600 mb-2"
                  >
                    Your display name
                  </label>
                  <div className="relative flex items-center">
                    <div
                      aria-hidden="true"
                      className="absolute left-3 w-7 h-7 rounded-full overflow-hidden bg-stone-200/80 flex items-center justify-center text-[11px] font-semibold text-slate-700 shrink-0 pointer-events-none"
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
                      type="text"
                      required
                      placeholder="Enter your name"
                      value={name}
                      onChange={(e) => onNameChange(e.target.value)}
                      disabled={isJoining}
                      className="w-full h-12 sm:h-[52px] pl-12 pr-4 bg-[#F7F7F4] border border-stone-200/90 rounded-2xl focus:bg-white focus:outline-none focus:border-emerald-700 focus:ring-4 focus:ring-emerald-700/10 text-sm text-slate-900 placeholder:text-slate-400 transition-all disabled:opacity-60"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!name.trim() || isJoining}
                  className="w-full min-h-[50px] py-3.5 px-6 bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white rounded-2xl text-sm font-semibold tracking-tight whitespace-nowrap transition-all shadow-[0_10px_24px_-6px_rgba(4,120,87,0.42)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isJoining ? (
                    <>
                      <Loader2 size={17} className="animate-spin shrink-0" />
                      <span>Connecting...</span>
                    </>
                  ) : peerTabLock.occupied ? (
                    <>
                      <span>Switch Here & Join</span>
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

            {/* Footer Identity Row */}
            <div className="pt-4 border-t border-stone-100">
              {user ? (
                <p className="text-xs text-slate-500 truncate">
                  Signed in as{' '}
                  <span className="text-slate-800 font-medium">
                    {user.displayName || user.email}
                  </span>
                </p>
              ) : (
                <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
                  <span>Guest mode</span>
                  <button
                    type="button"
                    onClick={onLogin}
                    className="text-emerald-800 hover:text-emerald-900 hover:underline font-medium cursor-pointer whitespace-nowrap"
                  >
                    Sign in with Google
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
