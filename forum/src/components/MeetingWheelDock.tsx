import * as React from 'react';
import { useState, useRef, useEffect, useCallback } from 'react';
import {
  FileText,
  Captions,
  CircleDot,
  Radio,
  LayoutGrid,
  HelpCircle,
  BarChart2,
  MessageSquare,
  Users,
  Paperclip,
  LayoutDashboard,
  Camera,
  Layers,
  Languages,
  ShieldCheck,
  Settings,
  SlidersHorizontal,
  Plus,
  Check,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  X,
  GripVertical,
  Square,
  Pause,
  Play,
  Mic,
  Video as VideoIcon,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';

export type WheelDockFeatureId =
  | 'notes'
  | 'transcript'
  | 'recording'
  | 'livestream'
  | 'whiteboard'
  | 'qa'
  | 'polls'
  | 'chat'
  | 'participants'
  | 'files'
  | 'canvas'
  | 'breakout'
  | 'clips'
  | 'stage'
  | 'captions'
  | 'host_controls'
  | 'settings';

export interface WheelDockFeatureMeta {
  id: WheelDockFeatureId;
  label: string;
  description: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  adminOnly?: boolean;
}

export const DEFAULT_WHEEL_DOCK_ITEMS: WheelDockFeatureId[] = [
  'notes',
  'transcript',
  'recording',
  'livestream',
  'whiteboard',
  'qa',
  'polls',
];

export const WHEEL_DOCK_CATALOG: WheelDockFeatureMeta[] = [
  { id: 'notes', label: 'Notes', description: 'Personal notes & AI summary', icon: FileText },
  { id: 'transcript', label: 'Transcript', description: 'Live meeting transcript', icon: Captions },
  { id: 'recording', label: 'Recording', description: 'Record video (MP4) or audio', icon: CircleDot },
  { id: 'livestream', label: 'Live Stream', description: 'Broadcast RTMP live stream', icon: Radio },
  { id: 'whiteboard', label: 'Workspace', description: 'Shared collaborative workspace', icon: LayoutGrid },
  { id: 'qa', label: 'Q&A', description: 'Live audience questions', icon: HelpCircle },
  { id: 'polls', label: 'Polls', description: 'Live votes & quizzes', icon: BarChart2 },
  { id: 'chat', label: 'Chat', description: 'In-call messages & threads', icon: MessageSquare },
  { id: 'participants', label: 'People', description: 'Participants & waiting room', icon: Users },
  { id: 'files', label: 'Files', description: 'Share files with everyone', icon: Paperclip },
  { id: 'canvas', label: 'Canvas', description: 'Visual brainstorming board', icon: LayoutDashboard },
  { id: 'stage', label: 'Stage Media', description: 'Present slides, PDFs & overlays', icon: Layers },
  { id: 'clips', label: 'Clips', description: 'Record quick video clips', icon: Camera },
  { id: 'breakout', label: 'Breakout Rooms', description: 'Manage breakout groups', icon: Radio },
  { id: 'captions', label: 'Captions', description: 'Toggle on-screen subtitles', icon: Languages },
  { id: 'host_controls', label: 'Host Controls', description: 'Moderation & room security', icon: ShieldCheck, adminOnly: true },
  { id: 'settings', label: 'Settings', description: 'Audio, camera & preferences', icon: Settings },
];

const FEATURE_MAP = new Map<WheelDockFeatureId, WheelDockFeatureMeta>(
  WHEEL_DOCK_CATALOG.map((item) => [item.id, item])
);

export function sanitizeWheelDockItems(raw: unknown): WheelDockFeatureId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WHEEL_DOCK_ITEMS];
  const seen = new Set<WheelDockFeatureId>();
  const valid: WheelDockFeatureId[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string' && FEATURE_MAP.has(entry as WheelDockFeatureId)) {
      const id = entry as WheelDockFeatureId;
      if (!seen.has(id)) {
        seen.add(id);
        valid.push(id);
      }
    }
  }
  return valid.length > 0 ? valid : [...DEFAULT_WHEEL_DOCK_ITEMS];
}

interface MeetingWheelDockProps {
  pinnedItems: WheelDockFeatureId[];
  onChangePinnedItems: (next: WheelDockFeatureId[]) => void;
  activeTab: string | null;
  activeNotesSubTab?: 'notes' | 'transcript' | 'summary';
  isCaptionsEnabled: boolean;
  recordingStatus: 'idle' | 'recording' | 'paused';
  recordingSeconds: number;
  isStreaming: boolean;
  hasAdminAuthority: boolean;
  canRecord: boolean;
  unreadChatCount?: number;
  pendingCount?: number;
  sharedFilesCount?: number;
  onSelectFeature: (id: WheelDockFeatureId) => void;
  onStartRecording: (mode: 'video' | 'audio') => void;
  onPauseRecording: () => void;
  onResumeRecording: () => void;
  onStopRecording: () => void;
}

export default function MeetingWheelDock({
  pinnedItems,
  onChangePinnedItems,
  activeTab,
  activeNotesSubTab = 'notes',
  isCaptionsEnabled,
  recordingStatus,
  recordingSeconds,
  isStreaming,
  hasAdminAuthority,
  canRecord,
  unreadChatCount = 0,
  pendingCount = 0,
  sharedFilesCount = 0,
  onSelectFeature,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onStopRecording,
}: MeetingWheelDockProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<WheelDockFeatureId, HTMLDivElement>>(new Map());
  const [transforms, setTransforms] = useState<Record<string, { scale: number; opacity: number }>>({});
  const [hoveredId, setHoveredId] = useState<WheelDockFeatureId | null>(null);
  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false);
  const [isRecordingPopoverOpen, setIsRecordingPopoverOpen] = useState(false);
  const [draggedId, setDraggedId] = useState<WheelDockFeatureId | null>(null);

  const visibleItems = pinnedItems.filter((id) => {
    const meta = FEATURE_MAP.get(id);
    if (!meta) return false;
    if (meta.adminOnly && !hasAdminAuthority) return false;
    return true;
  });

  const updateWheelTransforms = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.height <= 0) return;

    const centerY = rect.top + rect.height / 2;
    const maxDistance = Math.max(1, rect.height / 2);
    const isScrollable = container.scrollHeight > container.clientHeight + 6;
    const next: Record<string, { scale: number; opacity: number }> = {};

    visibleItems.forEach((id) => {
      const el = itemRefs.current.get(id);
      if (!el) return;
      const itemRect = el.getBoundingClientRect();
      const itemCenterY = itemRect.top + itemRect.height / 2;
      const distNorm = Math.min(1, Math.abs(itemCenterY - centerY) / maxDistance);

      // Gentle wheel arc: center item scales up, edge items softly recede
      const curve = Math.pow(distNorm, 1.25);
      const scale = isScrollable ? 1.1 - 0.32 * curve : 1.04 - 0.14 * curve;
      const opacity = isScrollable ? 1 - 0.42 * curve : 1 - 0.16 * curve;

      next[id] = {
        scale: Number(scale.toFixed(3)),
        opacity: Number(Math.max(0.45, opacity).toFixed(3)),
      };
    });

    setTransforms(next);
  }, [visibleItems]);

  useEffect(() => {
    const frame = requestAnimationFrame(updateWheelTransforms);
    const container = scrollRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(frame);
    }
    const ro = new ResizeObserver(() => {
      requestAnimationFrame(updateWheelTransforms);
    });
    ro.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [updateWheelTransforms]);

  const isFeatureActive = (id: WheelDockFeatureId): boolean => {
    if (id === 'notes') return activeTab === 'notes' && activeNotesSubTab !== 'transcript';
    if (id === 'transcript') return activeTab === 'notes' && activeNotesSubTab === 'transcript';
    if (id === 'recording') return recordingStatus !== 'idle';
    if (id === 'livestream') return isStreaming || activeTab === 'host_controls';
    if (id === 'captions') return isCaptionsEnabled;
    return activeTab === id;
  };

  const getBadgeText = (id: WheelDockFeatureId): string | undefined => {
    if (id === 'chat' && unreadChatCount > 0) return String(unreadChatCount > 99 ? '99+' : unreadChatCount);
    if (id === 'participants' && pendingCount > 0) return String(pendingCount);
    if (id === 'files' && sharedFilesCount > 0) return String(sharedFilesCount);
    if (id === 'recording' && recordingStatus !== 'idle') {
      const m = Math.floor(recordingSeconds / 60);
      const s = recordingSeconds % 60;
      return `${m}:${String(s).padStart(2, '0')}`;
    }
    return undefined;
  };

  const togglePinFeature = (id: WheelDockFeatureId) => {
    if (pinnedItems.includes(id)) {
      if (pinnedItems.length <= 1) return;
      onChangePinnedItems(pinnedItems.filter((item) => item !== id));
    } else {
      onChangePinnedItems([...pinnedItems, id]);
    }
  };

  const moveFeature = (id: WheelDockFeatureId, delta: -1 | 1) => {
    const idx = pinnedItems.indexOf(id);
    if (idx === -1) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= pinnedItems.length) return;
    const copy = [...pinnedItems];
    const [removed] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, removed);
    onChangePinnedItems(copy);
  };

  const handleDropOnItem = (targetId: WheelDockFeatureId) => {
    if (!draggedId || draggedId === targetId) return;
    const fromIdx = pinnedItems.indexOf(draggedId);
    const toIdx = pinnedItems.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const copy = [...pinnedItems];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onChangePinnedItems(copy);
    setDraggedId(null);
  };

  const availableToPin = WHEEL_DOCK_CATALOG.filter((item) => {
    if (item.adminOnly && !hasAdminAuthority) return false;
    return !pinnedItems.includes(item.id);
  });

  return (
    <div className="hidden lg:flex fixed left-2.5 top-1/2 -translate-y-1/2 z-[68] items-center select-none pointer-events-auto">
      {/* Main Borderless Floating Vertical Wheel Dock (fully transparent, zero button backgrounds) */}
      <div className="relative flex flex-col items-center justify-between bg-transparent min-h-[min(640px,calc(100vh-72px))] py-3 px-1 w-[52px]">
        <div
          ref={scrollRef}
          onScroll={() => requestAnimationFrame(updateWheelTransforms)}
          style={{
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
            maskImage:
              'linear-gradient(to bottom, transparent 0%, black 7%, black 93%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to bottom, transparent 0%, black 7%, black 93%, transparent 100%)',
          }}
          className="w-full max-h-[min(840px,calc(100vh-56px))] overflow-y-auto [&::-webkit-scrollbar]:hidden flex flex-col items-center gap-3.5 py-8 px-0.5 scroll-smooth"
        >
          {visibleItems.map((id) => {
            const meta = FEATURE_MAP.get(id);
            if (!meta) return null;
            const Icon = meta.icon;
            const active = isFeatureActive(id);
            const badge = getBadgeText(id);
            const t = transforms[id] || { scale: 1, opacity: 1 };
            const isHovered = hoveredId === id;

            return (
              <div
                key={id}
                ref={(el) => {
                  if (el) itemRefs.current.set(id, el);
                  else itemRefs.current.delete(id);
                }}
                style={{
                  transform: `scale(${isHovered ? Math.min(1.18, t.scale + 0.08) : t.scale})`,
                  opacity: isHovered ? 1 : t.opacity,
                }}
                className="relative shrink-0 transition-[transform,opacity] duration-150 ease-out"
                onMouseEnter={() => setHoveredId(id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === id ? null : prev))}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (id === 'recording') {
                      setIsCustomizeOpen(false);
                      setIsRecordingPopoverOpen((prev) => !prev);
                      return;
                    }
                    setIsRecordingPopoverOpen(false);
                    onSelectFeature(id);
                  }}
                  aria-label={meta.label}
                  className={cn(
                    "w-10 h-10 bg-transparent flex items-center justify-center transition-all duration-150 cursor-pointer relative group drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]",
                    active
                      ? id === 'recording'
                        ? "text-rose-400 scale-110"
                        : id === 'livestream' && isStreaming
                          ? "text-emerald-400 scale-110"
                          : "text-emerald-400 scale-110"
                      : "text-white/85 hover:text-white"
                  )}
                >
                  <Icon size={20} />
                  {active && id !== 'recording' && !(id === 'livestream' && isStreaming) && (
                    <span className="absolute right-0.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  )}
                  {id === 'recording' && recordingStatus === 'recording' && (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
                  )}
                  {id === 'livestream' && isStreaming && (
                    <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                  {badge && id !== 'recording' && (
                    <span className="absolute -top-0.5 -right-0.5 px-1 min-w-[15px] h-[15px] rounded-md bg-emerald-600 text-white text-[9px] font-semibold flex items-center justify-center">
                      {badge}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* Customize Trigger (transparent, no button box) */}
        <button
          type="button"
          onClick={() => {
            setIsRecordingPopoverOpen(false);
            setIsCustomizeOpen((prev) => !prev);
          }}
          onMouseEnter={() => setHoveredId(null)}
          title="Pin & customize sidebar features"
          aria-label="Pin and customize sidebar features"
          className={cn(
            "w-9 h-9 bg-transparent flex items-center justify-center transition-all duration-150 cursor-pointer drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] mt-2",
            isCustomizeOpen
              ? "text-emerald-400 scale-110"
              : "text-white/75 hover:text-white hover:scale-105"
          )}
        >
          <SlidersHorizontal size={17} />
        </button>
      </div>

      {/* Floating Tooltip for Currently Hovered Wheel Item */}
      <AnimatePresence>
        {hoveredId && !isCustomizeOpen && !isRecordingPopoverOpen && (() => {
          const meta = FEATURE_MAP.get(hoveredId);
          if (!meta) return null;
          const badge = getBadgeText(hoveredId);
          return (
            <motion.div
              key={hoveredId}
              initial={{ opacity: 0, x: -6, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -4, scale: 0.96 }}
              transition={{ duration: 0.12 }}
              className="ml-2.5 px-3 py-1.5 bg-[#18191d]/95 backdrop-blur-xl text-white rounded-xl shadow-xl pointer-events-none whitespace-nowrap flex items-center gap-2"
            >
              <span className="text-xs font-medium">{meta.label}</span>
              {badge && (
                <span className="text-[11px] font-mono text-rose-300">{badge}</span>
              )}
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Quick Recording Popover beside Dock */}
      <AnimatePresence>
        {isRecordingPopoverOpen && (
          <>
            <div className="fixed inset-0 z-[67]" onClick={() => setIsRecordingPopoverOpen(false)} />
            <motion.div
              initial={{ opacity: 0, x: -10, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -10, scale: 0.96 }}
              transition={{ duration: 0.15 }}
              className="ml-3 w-64 bg-[#18191d]/96 backdrop-blur-2xl rounded-2xl shadow-2xl p-3.5 text-white z-[69] space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CircleDot
                    size={15}
                    className={recordingStatus === 'recording' ? "text-rose-400 animate-pulse shrink-0" : "text-slate-300 shrink-0"}
                  />
                  <span className="text-xs font-semibold truncate">
                    {recordingStatus === 'idle'
                      ? 'Meeting Recording'
                      : recordingStatus === 'paused'
                        ? 'Recording Paused'
                        : 'Recording Active'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsRecordingPopoverOpen(false)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>

              {!canRecord ? (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Only the host or authorized co-hosts can start cloud/local recordings in this room.
                </p>
              ) : recordingStatus === 'idle' ? (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onStartRecording('video');
                      setIsRecordingPopoverOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/18 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <VideoIcon size={14} className="text-emerald-400 shrink-0" />
                    <span>Record Video + Audio (MP4)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onStartRecording('audio');
                      setIsRecordingPopoverOpen(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/14 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Mic size={14} className="text-sky-400 shrink-0" />
                    <span>Record Audio Only (MP3)</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/30 text-xs font-mono">
                    <span className="text-slate-300">Elapsed</span>
                    <span className="text-rose-300 font-semibold">
                      {Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {recordingStatus === 'recording' ? (
                      <button
                        type="button"
                        onClick={onPauseRecording}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium cursor-pointer"
                      >
                        <Pause size={13} />
                        <span>Pause</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onResumeRecording}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-emerald-600/80 hover:bg-emerald-600 text-xs font-medium cursor-pointer"
                      >
                        <Play size={13} />
                        <span>Resume</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onStopRecording();
                        setIsRecordingPopoverOpen(false);
                      }}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-xs font-medium cursor-pointer"
                    >
                      <Square size={12} />
                      <span>Stop &amp; Save</span>
                    </button>
                  </div>
                </div>
              )}

              {hasAdminAuthority && (
                <button
                  type="button"
                  onClick={() => {
                    setIsRecordingPopoverOpen(false);
                    onSelectFeature('recording');
                  }}
                  className="w-full py-1.5 text-[11px] text-slate-300 hover:text-white text-center pt-2 cursor-pointer"
                >
                  Open Recording Studio Panel →
                </button>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Customize / Pin Features Popover */}
      <AnimatePresence>
        {isCustomizeOpen && (
          <>
            <div className="fixed inset-0 z-[67]" onClick={() => setIsCustomizeOpen(false)} />
            <motion.div
              initial={{ opacity: 0, x: -10, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: -10, scale: 0.96 }}
              transition={{ duration: 0.16 }}
              className="ml-3 w-80 max-h-[min(520px,calc(100vh-140px))] bg-[#18191d]/96 backdrop-blur-2xl rounded-2xl shadow-2xl text-white z-[69] flex flex-col overflow-hidden"
            >
              <div className="px-4 py-3 flex items-center justify-between gap-2 shrink-0">
                <div>
                  <h3 className="text-xs font-semibold text-white">Customize Quick Dock</h3>
                  <p className="text-[11px] text-slate-400">Pin, unpin &amp; reorder · Syncs to your account</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCustomizeOpen(false)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto custom-scroll p-3 space-y-4">
                {/* Pinned Items (Reorder + Unpin) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Pinned ({pinnedItems.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangePinnedItems([...DEFAULT_WHEEL_DOCK_ITEMS])}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition-colors cursor-pointer"
                    >
                      <RotateCcw size={11} />
                      <span>Reset</span>
                    </button>
                  </div>

                  <div className="space-y-1">
                    {pinnedItems.map((id, idx) => {
                      const meta = FEATURE_MAP.get(id);
                      if (!meta) return null;
                      const Icon = meta.icon;
                      return (
                        <div
                          key={id}
                          draggable
                          onDragStart={() => setDraggedId(id)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropOnItem(id)}
                          onDragEnd={() => setDraggedId(null)}
                          className={cn(
                            "flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white/[0.06] transition-colors",
                            draggedId === id && "opacity-50"
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <GripVertical size={13} className="text-slate-500 shrink-0 cursor-grab" />
                            <Icon size={15} className="text-emerald-300 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-white truncate">{meta.label}</p>
                              <p className="text-[10px] text-slate-400 truncate">{meta.description}</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveFeature(id, -1)}
                              title="Move up"
                              className="p-1 text-slate-400 hover:text-white disabled:opacity-25 rounded-lg cursor-pointer"
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === pinnedItems.length - 1}
                              onClick={() => moveFeature(id, 1)}
                              title="Move down"
                              className="p-1 text-slate-400 hover:text-white disabled:opacity-25 rounded-lg cursor-pointer"
                            >
                              <ArrowDown size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={pinnedItems.length <= 1}
                              onClick={() => togglePinFeature(id)}
                              title="Unpin feature"
                              className="p-1 text-slate-400 hover:text-rose-400 disabled:opacity-25 rounded-lg cursor-pointer ml-0.5"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Available to Pin */}
                {availableToPin.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1 block">
                      Add More Features
                    </span>
                    <div className="space-y-1">
                      {availableToPin.map((meta) => {
                        const Icon = meta.icon;
                        return (
                          <button
                            key={meta.id}
                            type="button"
                            onClick={() => togglePinFeature(meta.id)}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.09] text-left transition-colors cursor-pointer group"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Icon size={15} className="text-slate-400 group-hover:text-white shrink-0" />
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-slate-200 group-hover:text-white truncate">{meta.label}</p>
                                <p className="text-[10px] text-slate-400 truncate">{meta.description}</p>
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/10 group-hover:bg-emerald-500/20 text-[11px] text-slate-200 group-hover:text-emerald-300 shrink-0">
                              <Plus size={11} />
                              <span>Pin</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
