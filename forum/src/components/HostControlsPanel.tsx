import React, { useState, useEffect } from 'react';
import {
  Shield, Users, Radio, CircleDot, LayoutGrid, ChevronRight, ChevronLeft,
  Copy, Check, Key, Mic, VideoOff, VolumeX, MoreHorizontal, PhoneOff,
  Square, Pause, Play, Download, AlertCircle, Loader2, Layers
} from 'lucide-react';
import { cn } from '../lib/utils';
import CustomDropdown from './CustomDropdown';
import { SendErrorFeedbackButton } from './ErrorFeedbackModal';
import type { WhiteboardSavePolicy } from '../utils/whiteboardSync';

export interface ParticipantItem {
  identity: string;
  name: string;
  isMuted?: boolean;
  isVideoOff?: boolean;
}

export interface LatestRecordingInfo {
  url: string;
  filename: string;
  durationSeconds: number;
  mode?: 'video' | 'audio';
}

export type HostSection = 'home' | 'waiting' | 'security' | 'participants' | 'recording' | 'streaming';

interface HostControlsPanelProps {
  isHost: boolean;
  isCoHost: boolean;
  room: string;
  meetingTitle?: string;
  hostKey?: string;
  isLocked: boolean;
  allowUnmuteSelf: boolean;
  allowScreenShare: boolean;
  allowChat: boolean;
  allowCoHostRecord: boolean;
  webinarMode: boolean;
  isStreaming: boolean;
  streamPlatform?: string;
  recordingStatus: 'idle' | 'recording' | 'paused';
  recordingSeconds?: number;
  latestRecording?: LatestRecordingInfo | null;
  coHosts: string[];
  panelists: string[];
  lobbyEnabled: boolean;
  pendingParticipants: Array<{ sid: string; identity: string }>;
  participants: ParticipantItem[];
  localIdentity: string;
  displayNames?: Record<string, string>;
  onToggleLock: (locked: boolean) => void;
  onToggleAllowUnmuteSelf: (allow: boolean) => void;
  onToggleAllowScreenShare: (allow: boolean) => void;
  onToggleAllowChat: (allow: boolean) => void;
  onToggleAllowCoHostRecord: (allow: boolean) => void;
  onToggleWebinarMode: (webinar: boolean) => void;
  onToggleLobby: (enabled: boolean) => void;
  onAdmitUser: (p: { sid: string; identity: string }) => void;
  onDeclineUser: (p: { sid: string; identity: string }) => void;
  onAdmitAllUsers: () => void;
  onMuteAll: () => void;
  onMuteParticipant: (identity: string) => void;
  onUnmuteParticipant?: (identity: string) => void;
  onAskToUnmute: (identity: string) => void;
  onStopParticipantVideo: (identity: string) => void;
  onRenameParticipant: (identity: string, newName: string) => void;
  onRemoveParticipant: (identity: string) => void;
  onMakeCoHost: (identity: string) => void;
  onRemoveCoHost: (identity: string) => void;
  onPassHostRole: (identity: string, name: string) => void;
  onTogglePanelist: (identity: string) => void;
  onStartLiveStream: (platform: string, rtmpUrl: string, streamKey: string, layout: string) => Promise<void>;
  onStopLiveStream: () => Promise<void>;
  onStartRecording: (mode: 'video' | 'audio') => void;
  onPauseRecording: () => void;
  onResumeRecording: () => void;
  onStopRecording: () => void;
  onEndMeetingForAll: () => void;
  onOpenBreakoutRoomsTab: () => void;
  autoDownloadRecording?: boolean;
  onToggleAutoDownloadRecording?: (auto: boolean) => void;
  whiteboardSavePolicy?: WhiteboardSavePolicy;
  onChangeWhiteboardSavePolicy?: (policy: WhiteboardSavePolicy) => void;
  onOpenStageMediaTab?: () => void;
  initialSection?: HostSection;
  sectionNonce?: number;
  isBright?: boolean;
}

const STREAM_PRESETS: Record<string, string> = {
  youtube: 'rtmp://a.rtmp.youtube.com/live2',
  facebook: 'rtmps://live-api-s.facebook.com:443/rtmp/',
  rtmp: ''
};

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  isBright = true,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  isBright?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        "w-10 h-5 rounded-full transition-colors relative inline-flex items-center shrink-0 cursor-pointer p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-[#5B2E91]/40",
        checked
          ? "bg-[#5B2E91]"
          : isBright
            ? "bg-[#E2DCEB]"
            : "bg-white/15",
        disabled && "opacity-40 cursor-not-allowed"
      )}
    >
      <span
        className={cn(
          "w-4 h-4 rounded-full bg-white transition-transform shadow-xs block",
          checked ? "translate-x-5" : "translate-x-0"
        )}
      />
    </button>
  );
}

export default function HostControlsPanel({
  isHost,
  isCoHost,
  meetingTitle,
  hostKey,
  isLocked,
  allowUnmuteSelf,
  allowScreenShare,
  allowChat,
  allowCoHostRecord,
  webinarMode,
  isStreaming,
  streamPlatform,
  recordingStatus,
  recordingSeconds = 0,
  latestRecording,
  coHosts = [],
  panelists = [],
  lobbyEnabled,
  pendingParticipants = [],
  participants = [],
  localIdentity,
  displayNames = {},
  onToggleLock,
  onToggleAllowUnmuteSelf,
  onToggleAllowScreenShare,
  onToggleAllowChat,
  onToggleAllowCoHostRecord,
  onToggleWebinarMode,
  onToggleLobby,
  onAdmitUser,
  onDeclineUser,
  onAdmitAllUsers,
  onMuteAll,
  onMuteParticipant,
  onUnmuteParticipant,
  onAskToUnmute,
  onStopParticipantVideo,
  onRenameParticipant,
  onRemoveParticipant,
  onMakeCoHost,
  onRemoveCoHost,
  onPassHostRole,
  onTogglePanelist,
  onStartLiveStream,
  onStopLiveStream,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onStopRecording,
  onEndMeetingForAll,
  onOpenBreakoutRoomsTab,
  autoDownloadRecording = false,
  onToggleAutoDownloadRecording,
  whiteboardSavePolicy = 'host_only',
  onChangeWhiteboardSavePolicy,
  onOpenStageMediaTab,
  initialSection,
  sectionNonce,
  isBright = true,
}: HostControlsPanelProps) {
  const [section, setSection] = useState<HostSection>(initialSection || 'home');
  useEffect(() => {
    if (initialSection) {
      setSection(initialSection);
    }
  }, [initialSection, sectionNonce]);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  // Streaming state
  const [targetPlatform, setTargetPlatform] = useState<'youtube' | 'facebook' | 'rtmp'>('youtube');
  const [streamLayout, setStreamLayout] = useState<'grid' | 'speaker' | 'single-speaker'>('grid');
  const [rtmpUrlInput, setRtmpUrlInput] = useState(STREAM_PRESETS.youtube);
  const [streamKeyInput, setStreamKeyInput] = useState('');
  const [isStreamBusy, setIsStreamBusy] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);

  // Recording & Playback state
  const [recordingMode, setRecordingMode] = useState<'video' | 'audio'>('video');
  const playbackMediaRef = React.useRef<HTMLMediaElement | null>(null);

  // Participant editing state
  const [openMenuIdentity, setOpenMenuIdentity] = useState<string | null>(null);
  const [renamingIdentity, setRenamingIdentity] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const seekRecordingBy = (deltaSeconds: number) => {
    const el = playbackMediaRef.current;
    if (!el) return;
    const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (latestRecording?.durationSeconds || 0);
    const nextTime = Math.max(0, Math.min(maxDur || el.currentTime + deltaSeconds, el.currentTime + deltaSeconds));
    el.currentTime = nextTime;
  };

  const canControlRecording = isHost || (isCoHost && allowCoHostRecord);

  const handleCopyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyHostKey = () => {
    if (!hostKey) return;
    navigator.clipboard.writeText(hostKey);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handlePlatformChange = (platform: string) => {
    const p = (platform as 'youtube' | 'facebook' | 'rtmp') || 'youtube';
    setTargetPlatform(p);
    setRtmpUrlInput(STREAM_PRESETS[p] ?? '');
    setStreamError(null);
  };

  const handleStartStreamSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedUrl = rtmpUrlInput.trim();
    const cleanedKey = streamKeyInput.trim();
    if (!cleanedUrl || (targetPlatform !== 'rtmp' && !cleanedKey)) return;

    setStreamError(null);
    setIsStreamBusy(true);
    try {
      await onStartLiveStream(targetPlatform, cleanedUrl, cleanedKey, streamLayout);
      setStreamKeyInput('');
    } catch (err: any) {
      setStreamError(err?.message || 'Unable to start live stream. Check RTMP URL and stream key.');
    } finally {
      setIsStreamBusy(false);
    }
  };

  const handleStopStreamClick = async () => {
    setStreamError(null);
    setIsStreamBusy(true);
    try {
      await onStopLiveStream();
    } catch (err: any) {
      setStreamError(err?.message || 'Unable to stop live stream.');
    } finally {
      setIsStreamBusy(false);
    }
  };

  const commitRename = (identity: string) => {
    const cleaned = renameDraft.trim();
    if (cleaned) onRenameParticipant(identity, cleaned);
    setRenamingIdentity(null);
    setRenameDraft('');
  };

  const sectionTitles: Record<Exclude<HostSection, 'home'>, string> = {
    waiting: 'Waiting Room',
    security: 'Security & Access',
    participants: 'Participants',
    recording: 'Recording',
    streaming: 'Live Stream'
  };

  const rowCardCls = isBright
    ? "w-full rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3 text-left bg-[#FAF8FD] hover:bg-[#F5F1FC] border border-[#EAE5F3] transition-colors cursor-pointer"
    : "w-full rounded-2xl px-3.5 py-3 flex items-center justify-between gap-3 text-left bg-[#25242E] hover:bg-[#2E2D38] border border-white/10 transition-colors cursor-pointer";

  const secondaryBtnCls = isBright
    ? "bg-[#FAF8FD] hover:bg-[#F5F1FC] border border-[#EAE5F3] text-slate-700"
    : "bg-[#25242E] hover:bg-[#2E2D38] border border-white/10 text-white/85";

  const surfaceCardCls = isBright
    ? "rounded-2xl bg-[#FAF8FD] border border-[#EAE5F3]"
    : "rounded-2xl bg-[#25242E] border border-white/10";

  const inputCls = isBright
    ? "w-full py-2.5 px-3 bg-[#FAF8FD] border border-[#EAE5F3] rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#5B2E91]/50"
    : "w-full py-2.5 px-3 bg-[#25242E] border border-white/10 rounded-xl text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-[#A78BFA]/60";

  // Sub-view Header (Settings-style Back Navigation)
  if (section !== 'home') {
    return (
      <div className={cn("space-y-5", isBright ? "text-slate-900" : "text-white")}>
        <div className="flex items-center gap-2 pb-1">
          <button
            type="button"
            onClick={() => {
              setSection('home');
              setOpenMenuIdentity(null);
            }}
            className={cn(
              "p-1.5 -ml-1.5 rounded-xl transition-colors cursor-pointer",
              isBright ? "hover:bg-[#F5F1FC] text-slate-600 hover:text-slate-900" : "hover:bg-white/10 text-white/70 hover:text-white"
            )}
            title="Back"
          >
            <ChevronLeft size={18} />
          </button>
          <span className={cn("text-sm font-semibold", isBright ? "text-slate-900" : "text-white")}>
            {sectionTitles[section]}
          </span>
        </div>

        {/* WAITING ROOM */}
        {section === 'waiting' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className={cn("text-xs", isBright ? "text-slate-500" : "text-white/55")}>
                {pendingParticipants.length} {pendingParticipants.length === 1 ? 'person waiting' : 'people waiting'}
              </span>
              {pendingParticipants.length > 1 && (
                <button
                  type="button"
                  onClick={onAdmitAllUsers}
                  className={cn(
                    "text-xs font-medium hover:underline cursor-pointer",
                    isBright ? "text-[#5B2E91]" : "text-[#B59CF7]"
                  )}
                >
                  Admit all
                </button>
              )}
            </div>

            {pendingParticipants.length === 0 ? (
              <p className={cn("text-xs py-8 text-center", isBright ? "text-slate-400" : "text-white/45")}>
                No one is waiting.
              </p>
            ) : (
              <div className="space-y-2">
                {pendingParticipants.map(p => (
                  <div key={p.sid} className={cn("flex items-center justify-between gap-2 px-3.5 py-3", surfaceCardCls)}>
                    <span className={cn("text-xs font-medium truncate", isBright ? "text-slate-800" : "text-white")}>
                      {p.identity.split('#')[0]}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onDeclineUser(p)}
                        className={cn(
                          "text-xs font-medium px-2 py-1 cursor-pointer",
                          isBright ? "text-slate-500 hover:text-rose-700" : "text-white/60 hover:text-rose-300"
                        )}
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        onClick={() => onAdmitUser(p)}
                        className="px-3.5 py-1.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full cursor-pointer transition-colors"
                      >
                        Admit
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'security' && (
          <div className="space-y-2">
            {[
              { label: 'Lock meeting', checked: isLocked, onChange: () => onToggleLock(!isLocked), show: true },
              { label: 'Waiting room', checked: lobbyEnabled, onChange: () => onToggleLobby(!lobbyEnabled), show: true },
              { label: 'Allow self-unmute', checked: allowUnmuteSelf, onChange: () => onToggleAllowUnmuteSelf(!allowUnmuteSelf), show: true },
              { label: 'Allow screen sharing', checked: allowScreenShare, onChange: () => onToggleAllowScreenShare(!allowScreenShare), show: true },
              { label: 'Allow in-call chat', checked: allowChat, onChange: () => onToggleAllowChat(!allowChat), show: true },
              { label: 'Webinar mode', checked: webinarMode, onChange: () => onToggleWebinarMode(!webinarMode), show: isHost },
              { label: 'Co-host recording', checked: allowCoHostRecord, onChange: () => onToggleAllowCoHostRecord(!allowCoHostRecord), show: isHost },
            ]
              .filter((row) => row.show)
              .map((row) => (
                <div key={row.label} className={cn("flex items-center justify-between px-3.5 py-3", surfaceCardCls)}>
                  <span className={cn("text-xs font-medium", isBright ? "text-slate-800" : "text-white/90")}>{row.label}</span>
                  <ToggleSwitch checked={row.checked} onChange={row.onChange} isBright={isBright} />
                </div>
              ))}

            {isHost && onChangeWhiteboardSavePolicy && (
              <div className={cn("flex flex-col gap-2.5 p-3.5", surfaceCardCls)}>
                <div className="flex items-center justify-between gap-2">
                  <span className={cn("text-xs font-medium", isBright ? "text-slate-800" : "text-white/90")}>
                    Save whiteboard to
                  </span>
                </div>
                <div className={cn("grid grid-cols-2 gap-1 p-1 rounded-full", isBright ? "bg-[#F5F1FC]" : "bg-[#15141A]")}>
                  <button
                    type="button"
                    onClick={() => onChangeWhiteboardSavePolicy('host_only')}
                    className={cn(
                      "py-1.5 px-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate",
                      whiteboardSavePolicy === 'host_only'
                        ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25242E] text-white shadow-xs")
                        : (isBright ? "text-slate-600 hover:text-slate-900" : "text-white/55 hover:text-white")
                    )}
                  >
                    Host only
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeWhiteboardSavePolicy('all_participants')}
                    className={cn(
                      "py-1.5 px-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate",
                      whiteboardSavePolicy === 'all_participants'
                        ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25242E] text-white shadow-xs")
                        : (isBright ? "text-slate-600 hover:text-slate-900" : "text-white/55 hover:text-white")
                    )}
                  >
                    All accounts
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PARTICIPANTS ROSTER */}
        {section === 'participants' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className={cn("text-xs", isBright ? "text-slate-500" : "text-white/55")}>
                {participants.length} in call
              </span>
              <button
                type="button"
                onClick={onMuteAll}
                className={cn(
                  "text-xs font-medium px-3.5 py-1.5 rounded-full cursor-pointer transition-colors",
                  secondaryBtnCls
                )}
              >
                Mute all
              </button>
            </div>

            <div className="space-y-2">
              {participants.map(p => {
                const isSelf = p.identity === localIdentity;
                const resolvedName = displayNames[p.identity] || p.name || p.identity.split('#')[0];
                const isTargetCoHost = coHosts.includes(p.identity) || coHosts.includes(p.name);
                const isTargetPanelist = panelists.includes(p.identity) || panelists.includes(p.name);
                const isRenaming = renamingIdentity === p.identity;
                const isMenuOpen = openMenuIdentity === p.identity;

                return (
                  <div key={p.identity} className={cn("px-3.5 py-2.5 space-y-2 relative", surfaceCardCls)}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {isRenaming ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              commitRename(p.identity);
                            }}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              autoFocus
                              className={cn(
                                "flex-1 min-w-0 py-1 px-2.5 rounded-lg text-xs focus:outline-none",
                                isBright
                                  ? "bg-white border border-[#EAE5F3] text-slate-900 focus:border-[#5B2E91]/50"
                                  : "bg-[#1C1B24] border border-white/10 text-white focus:border-[#A78BFA]/60"
                              )}
                            />
                            <button
                              type="submit"
                              className="px-2.5 py-1 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingIdentity(null)}
                              className={cn("px-2 py-1 text-xs cursor-pointer", isBright ? "text-slate-500" : "text-white/55")}
                            >
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className={cn("text-xs font-medium truncate", isBright ? "text-slate-900" : "text-white")}>
                              {resolvedName} {isSelf && '(You)'}
                            </span>
                            {isTargetCoHost && (
                              <span className={cn("text-[11px] shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>
                                · Co-host
                              </span>
                            )}
                            {webinarMode && isTargetPanelist && (
                              <span className={cn("text-[11px] shrink-0", isBright ? "text-slate-500" : "text-white/50")}>
                                · Panelist
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {!isSelf && !isRenaming && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => p.isMuted ? (onUnmuteParticipant ? onUnmuteParticipant(p.identity) : onAskToUnmute(p.identity)) : onMuteParticipant(p.identity)}
                            title={p.isMuted ? 'Unmute participant' : 'Mute'}
                            className={cn(
                              "p-1.5 rounded-lg cursor-pointer transition-colors",
                              isBright ? "text-slate-500 hover:text-slate-900 hover:bg-white" : "text-white/60 hover:text-white hover:bg-white/10"
                            )}
                          >
                            {p.isMuted ? <Mic size={14} className={isBright ? "text-[#5B2E91]" : "text-[#B59CF7]"} /> : <VolumeX size={14} />}
                          </button>

                          <button
                            type="button"
                            onClick={() => onStopParticipantVideo(p.identity)}
                            title="Stop video"
                            className={cn(
                              "p-1.5 rounded-lg cursor-pointer transition-colors",
                              isBright ? "text-slate-500 hover:text-slate-900 hover:bg-white" : "text-white/60 hover:text-white hover:bg-white/10"
                            )}
                          >
                            <VideoOff size={14} />
                          </button>

                          <button
                            type="button"
                            onClick={() => setOpenMenuIdentity(isMenuOpen ? null : p.identity)}
                            title="More actions"
                            className={cn(
                              "p-1.5 rounded-lg cursor-pointer transition-colors",
                              isBright ? "text-slate-500 hover:text-slate-900 hover:bg-white" : "text-white/60 hover:text-white hover:bg-white/10"
                            )}
                          >
                            <MoreHorizontal size={14} />
                          </button>
                        </div>
                      )}
                    </div>

                    {isMenuOpen && !isSelf && (
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingIdentity(p.identity);
                            setRenameDraft(resolvedName);
                            setOpenMenuIdentity(null);
                          }}
                          className={cn(
                            "px-2.5 py-1 text-[11px] font-medium rounded-full cursor-pointer transition-colors",
                            isBright ? "bg-white hover:bg-[#F5F1FC] text-slate-700 border border-[#EAE5F3]" : "bg-white/10 hover:bg-white/15 text-white/85"
                          )}
                        >
                          Rename
                        </button>

                        {webinarMode && (
                          <button
                            type="button"
                            onClick={() => {
                              onTogglePanelist(p.identity);
                              setOpenMenuIdentity(null);
                            }}
                            className={cn(
                              "px-2.5 py-1 text-[11px] font-medium rounded-full cursor-pointer transition-colors",
                              isBright ? "bg-white hover:bg-[#F5F1FC] text-slate-700 border border-[#EAE5F3]" : "bg-white/10 hover:bg-white/15 text-white/85"
                            )}
                          >
                            {isTargetPanelist ? 'Demote Attendee' : 'Make Panelist'}
                          </button>
                        )}

                        {isHost && (
                          <button
                            type="button"
                            onClick={() => {
                              isTargetCoHost ? onRemoveCoHost(p.identity) : onMakeCoHost(p.identity);
                              setOpenMenuIdentity(null);
                            }}
                            className={cn(
                              "px-2.5 py-1 text-[11px] font-medium rounded-full cursor-pointer transition-colors",
                              isBright ? "bg-white hover:bg-[#F5F1FC] text-slate-700 border border-[#EAE5F3]" : "bg-white/10 hover:bg-white/15 text-white/85"
                            )}
                          >
                            {isTargetCoHost ? 'Remove Co-host' : 'Make Co-host'}
                          </button>
                        )}

                        {isHost && (
                          <button
                            type="button"
                            onClick={() => {
                              onPassHostRole(p.identity, resolvedName);
                              setOpenMenuIdentity(null);
                            }}
                            className={cn(
                              "px-2.5 py-1 text-[11px] font-medium rounded-full cursor-pointer transition-colors",
                              isBright ? "bg-white hover:bg-[#F5F1FC] text-slate-700 border border-[#EAE5F3]" : "bg-white/10 hover:bg-white/15 text-white/85"
                            )}
                          >
                            Pass Host
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            onRemoveParticipant(p.identity);
                            setOpenMenuIdentity(null);
                          }}
                          className={cn(
                            "px-2.5 py-1 text-[11px] font-medium rounded-full cursor-pointer transition-colors",
                            isBright ? "bg-rose-50 hover:bg-rose-100 text-rose-700" : "bg-rose-500/20 hover:bg-rose-500/30 text-rose-300"
                          )}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* RECORDING */}
        {section === 'recording' && (
          <div className="space-y-4">
            <div className={cn("flex items-center justify-between px-3.5 py-3", surfaceCardCls)}>
              <span className={cn("text-xs font-medium", isBright ? "text-slate-800" : "text-white")}>
                {recordingStatus === 'recording'
                  ? 'Recording active'
                  : recordingStatus === 'paused'
                    ? 'Recording paused'
                    : canControlRecording
                      ? 'Ready to record call'
                      : 'Restricted to host'}
              </span>
              {recordingStatus !== 'idle' && (
                <span className={cn(
                  "text-xs font-mono tabular-nums font-medium",
                  recordingStatus === 'recording' ? (isBright ? "text-rose-600" : "text-[#E88B84]") : (isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")
                )}>
                  {formatTimer(recordingSeconds)}
                </span>
              )}
            </div>

            {canControlRecording && (
              <div className="space-y-3">
                {recordingStatus === 'idle' ? (
                  <>
                    <div className={cn("grid grid-cols-2 gap-1.5 p-1 rounded-full", isBright ? "bg-[#F5F1FC]" : "bg-[#15141A]")}>
                      <button
                        type="button"
                        onClick={() => setRecordingMode('video')}
                        className={cn(
                          "py-2 px-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate",
                          recordingMode === 'video'
                            ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25242E] text-white shadow-xs")
                            : (isBright ? "text-slate-600 hover:text-slate-900" : "text-white/55 hover:text-white")
                        )}
                      >
                        Video (MP4)
                      </button>
                      <button
                        type="button"
                        onClick={() => setRecordingMode('audio')}
                        className={cn(
                          "py-2 px-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate",
                          recordingMode === 'audio'
                            ? (isBright ? "bg-white text-slate-900 shadow-xs" : "bg-[#25242E] text-white shadow-xs")
                            : (isBright ? "text-slate-600 hover:text-slate-900" : "text-white/55 hover:text-white")
                        )}
                      >
                        Audio (MP3)
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onStartRecording(recordingMode)}
                      className="w-full py-2.5 px-4 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap truncate"
                    >
                      <CircleDot size={14} />
                      <span>{recordingMode === 'audio' ? 'Start MP3 Recording' : 'Start MP4 Recording'}</span>
                    </button>
                  </>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={recordingStatus === 'recording' ? onPauseRecording : onResumeRecording}
                      className={cn(
                        "flex-1 py-2.5 px-3 rounded-full text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors",
                        secondaryBtnCls
                      )}
                    >
                      {recordingStatus === 'recording' ? <Pause size={13} /> : <Play size={13} />}
                      <span>{recordingStatus === 'recording' ? 'Pause' : 'Resume'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onStopRecording}
                      className="flex-1 py-2.5 px-3 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Square size={13} />
                      <span>Stop & Save</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {onToggleAutoDownloadRecording && (
              <div className={cn("p-3.5 flex items-center justify-between gap-4", surfaceCardCls)}>
                <div className="space-y-0.5 pr-2">
                  <span className={cn("text-xs font-medium block", isBright ? "text-slate-900" : "text-white")}>
                    Auto-download on leave or end
                  </span>
                  <p className={cn("text-[11px]", isBright ? "text-slate-500" : "text-white/55")}>
                    Save recording file automatically when ending call or closing tab
                  </p>
                </div>
                <ToggleSwitch
                  checked={autoDownloadRecording}
                  onChange={() => onToggleAutoDownloadRecording(!autoDownloadRecording)}
                  isBright={isBright}
                />
              </div>
            )}

            {latestRecording && recordingStatus === 'idle' && (
              <div className="pt-2 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className={cn("font-medium", isBright ? "text-slate-800" : "text-white")}>
                    {latestRecording.mode === 'audio' ? 'Last Audio Recording (MP3)' : 'Last Video Recording (MP4)'}
                  </span>
                  <span className={cn("font-mono tabular-nums", isBright ? "text-slate-500" : "text-white/55")}>
                    {formatTimer(latestRecording.durationSeconds)}
                  </span>
                </div>
                {latestRecording.mode === 'audio' ? (
                  <div className={cn("p-3", surfaceCardCls)}>
                    <audio
                      ref={playbackMediaRef as React.RefObject<HTMLAudioElement>}
                      src={latestRecording.url}
                      controls
                      preload="metadata"
                      className="w-full h-10"
                    />
                  </div>
                ) : (
                  <div className="rounded-xl overflow-hidden bg-[#13111C] aspect-video">
                    <video
                      data-recorder-ignore="true"
                      ref={playbackMediaRef as React.RefObject<HTMLVideoElement>}
                      src={latestRecording.url}
                      controls
                      preload="metadata"
                      className="w-full h-full object-contain"
                    />
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => seekRecordingBy(-10)}
                    className={cn("px-3 py-2 rounded-full text-xs font-medium cursor-pointer tabular-nums", secondaryBtnCls)}
                  >
                    -10s
                  </button>
                  <button
                    type="button"
                    onClick={() => seekRecordingBy(10)}
                    className={cn("px-3 py-2 rounded-full text-xs font-medium cursor-pointer tabular-nums", secondaryBtnCls)}
                  >
                    +10s
                  </button>
                  <a
                    href={latestRecording.url}
                    download={latestRecording.filename}
                    className="flex-1 py-2 px-3 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Download size={14} />
                    <span>Download</span>
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        {/* LIVE STREAM (Host Only — Wired to LiveKit RTMP Egress) */}
        {section === 'streaming' && isHost && (
          <div className="space-y-4">
            {streamError && (
              <div className={cn(
                "p-3 rounded-xl text-xs flex items-center justify-between gap-2 flex-wrap",
                isBright ? "bg-rose-50 text-rose-700" : "bg-rose-500/15 text-rose-200 border border-rose-500/20"
              )}>
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{streamError}</span>
                </div>
                <SendErrorFeedbackButton errorMessage={streamError} source="Live Stream Controls" />
              </div>
            )}

            {isStreaming ? (
              <div className="space-y-4">
                <div className={cn("flex items-center justify-between px-3.5 py-3", surfaceCardCls)}>
                  <span className={cn("text-xs font-medium", isBright ? "text-slate-900" : "text-white")}>Broadcast active</span>
                  <span className={cn("text-xs font-medium capitalize", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>
                    Live · {streamPlatform || 'RTMP'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isStreamBusy}
                  onClick={handleStopStreamClick}
                  className="w-full py-2.5 px-4 bg-rose-600 hover:bg-rose-700 text-white rounded-full text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isStreamBusy && <Loader2 size={14} className="animate-spin" />}
                  <span>{isStreamBusy ? 'Stopping...' : 'Stop Live Stream'}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleStartStreamSubmit} className="space-y-4">
                <div>
                  <label className={cn("block text-xs font-medium mb-1.5", isBright ? "text-slate-700" : "text-white/75")}>
                    Platform
                  </label>
                  <CustomDropdown
                    compact
                    isBright={isBright}
                    value={targetPlatform}
                    onChange={handlePlatformChange}
                    options={[
                      { value: 'youtube', label: 'YouTube Live' },
                      { value: 'facebook', label: 'Facebook Live' },
                      { value: 'rtmp', label: 'Custom RTMP' }
                    ]}
                  />
                </div>

                <div>
                  <label className={cn("block text-xs font-medium mb-1.5", isBright ? "text-slate-700" : "text-white/75")}>
                    Broadcast Layout
                  </label>
                  <CustomDropdown
                    compact
                    isBright={isBright}
                    value={streamLayout}
                    onChange={(val) => setStreamLayout((val as 'grid' | 'speaker' | 'single-speaker') || 'grid')}
                    options={[
                      { value: 'grid', label: 'Grid · All Active Videos' },
                      { value: 'speaker', label: 'Speaker + Strip' },
                      { value: 'single-speaker', label: 'Single Speaker' }
                    ]}
                  />
                </div>

                <div>
                  <label className={cn("block text-xs font-medium mb-1.5", isBright ? "text-slate-700" : "text-white/75")}>
                    RTMP Server URL
                  </label>
                  <input
                    type="text"
                    value={rtmpUrlInput}
                    onChange={(e) => setRtmpUrlInput(e.target.value)}
                    placeholder="rtmp://..."
                    className={inputCls}
                    required
                  />
                </div>

                <div>
                  <label className={cn("block text-xs font-medium mb-1.5", isBright ? "text-slate-700" : "text-white/75")}>
                    Stream Key {targetPlatform === 'rtmp' && '(optional if in URL)'}
                  </label>
                  <input
                    type="password"
                    value={streamKeyInput}
                    onChange={(e) => setStreamKeyInput(e.target.value)}
                    placeholder="Paste your stream key..."
                    className={inputCls}
                    required={targetPlatform !== 'rtmp'}
                  />
                </div>

                <button
                  type="submit"
                  disabled={isStreamBusy || !rtmpUrlInput.trim() || (targetPlatform !== 'rtmp' && !streamKeyInput.trim())}
                  className="w-full py-2.5 px-4 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full cursor-pointer disabled:opacity-40 transition-colors flex items-center justify-center gap-2"
                >
                  {isStreamBusy && <Loader2 size={14} className="animate-spin" />}
                  <span>{isStreamBusy ? 'Starting Stream...' : 'Go Live'}</span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    );
  }

  // HOME MENU VIEW
  return (
    <div className={cn("space-y-4", isBright ? "text-slate-900" : "text-white")}>
      {/* Compact Room Link & Host Key Row */}
      <div className="space-y-2.5 pb-1">
        {meetingTitle && (
          <p className={cn("text-sm font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>
            {meetingTitle}
          </p>
        )}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyLink}
            className={cn(
              "flex-1 py-2 px-3 text-xs font-medium rounded-full flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap truncate transition-colors",
              secondaryBtnCls
            )}
          >
            {copiedLink ? <Check size={13} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} /> : <Copy size={13} className="shrink-0" />}
            <span>{copiedLink ? 'Link Copied' : 'Copy Link'}</span>
          </button>

          {hostKey && isHost && (
            <button
              type="button"
              onClick={handleCopyHostKey}
              title="Copy 6-digit Host Key"
              className={cn(
                "py-2 px-3 font-mono text-xs rounded-full flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors",
                secondaryBtnCls
              )}
            >
              <Key size={13} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />
              <span>{hostKey}</span>
              {copiedKey && <Check size={12} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />}
            </button>
          )}
        </div>
      </div>

      {/* Category Navigation List */}
      <div className="space-y-2.5">
        {pendingParticipants.length > 0 && (
          <button
            type="button"
            onClick={() => setSection('waiting')}
            className={rowCardCls}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#B59CF7]/15 text-[#B59CF7]")}>
                <Users size={16} />
              </div>
              <span className={cn("text-xs font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>Waiting Room</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={cn("text-xs font-semibold tabular-nums", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>
                {pendingParticipants.length}
              </span>
              <ChevronRight size={15} className={isBright ? "text-slate-400" : "text-white/40"} />
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={() => setSection('security')}
          className={rowCardCls}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#B59CF7]/15 text-[#B59CF7]")}>
              <Shield size={16} />
            </div>
            <span className={cn("text-xs font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>Security & Access</span>
          </div>
          <ChevronRight size={15} className={cn("shrink-0", isBright ? "text-slate-400" : "text-white/40")} />
        </button>

        <button
          type="button"
          onClick={() => setSection('participants')}
          className={rowCardCls}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", isBright ? "bg-sky-50 text-sky-600" : "bg-[#8AB4F8]/15 text-[#8AB4F8]")}>
              <Users size={16} />
            </div>
            <span className={cn("text-xs font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>Manage Participants</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className={cn("text-xs tabular-nums", isBright ? "text-slate-500" : "text-white/50")}>{participants.length}</span>
            <ChevronRight size={15} className={isBright ? "text-slate-400" : "text-white/40"} />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSection('recording')}
          className={rowCardCls}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", isBright ? "bg-rose-50 text-rose-600" : "bg-[#E88B84]/15 text-[#E88B84]")}>
              <CircleDot size={16} />
            </div>
            <span className={cn("text-xs font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>Recording</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {recordingStatus !== 'idle' && (
              <span className={cn(
                "text-[11px] font-medium",
                recordingStatus === 'recording' ? (isBright ? "text-rose-600" : "text-[#E88B84]") : (isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")
              )}>
                {recordingStatus === 'recording' ? 'Active' : 'Paused'}
              </span>
            )}
            <ChevronRight size={15} className={isBright ? "text-slate-400" : "text-white/40"} />
          </div>
        </button>

        {isHost && (
          <button
            type="button"
            onClick={() => setSection('streaming')}
            className={rowCardCls}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", isBright ? "bg-rose-50 text-rose-600" : "bg-[#E88B84]/15 text-[#E88B84]")}>
                <Radio size={16} />
              </div>
              <span className={cn("text-xs font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>Live Stream</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {isStreaming && (
                <span className={cn("text-[11px] font-medium", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>
                  Live
                </span>
              )}
              <ChevronRight size={15} className={isBright ? "text-slate-400" : "text-white/40"} />
            </div>
          </button>
        )}

        {onOpenStageMediaTab && (
          <button
            type="button"
            onClick={onOpenStageMediaTab}
            className={rowCardCls}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#B59CF7]/15 text-[#B59CF7]")}>
                <Layers size={16} />
              </div>
              <span className={cn("text-xs font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>Media & Stage Templates</span>
            </div>
            <ChevronRight size={15} className={cn("shrink-0", isBright ? "text-slate-400" : "text-white/40")} />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenBreakoutRoomsTab}
          className={rowCardCls}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className={cn("w-9 h-9 rounded-full flex items-center justify-center shrink-0", isBright ? "bg-teal-50 text-teal-600" : "bg-[#7ED2B8]/15 text-[#7ED2B8]")}>
              <LayoutGrid size={16} />
            </div>
            <span className={cn("text-xs font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>Breakout Rooms</span>
          </div>
          <ChevronRight size={15} className={cn("shrink-0", isBright ? "text-slate-400" : "text-white/40")} />
        </button>
      </div>

      {/* End Meeting for Everyone (Host Only) */}
      {isHost && (
        <button
          type="button"
          onClick={onEndMeetingForAll}
          className={cn(
            "w-full py-2.5 px-4 rounded-full text-xs font-medium transition-colors flex items-center justify-center gap-2 cursor-pointer",
            isBright
              ? "bg-rose-50 hover:bg-rose-100 text-rose-700"
              : "bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/20"
          )}
        >
          <PhoneOff size={14} />
          <span>End Meeting for Everyone</span>
        </button>
      )}
    </div>
  );
}
