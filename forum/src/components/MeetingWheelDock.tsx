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
  Wrench,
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
  | 'tools'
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
  { id: 'tools', label: 'Meeting Tools', description: 'Tools, workspace & host suite', icon: Wrench },
  { id: 'host_controls', label: 'Host Controls', description: 'Moderation & room security', icon: ShieldCheck, adminOnly: true },
  { id: 'settings', label: 'Settings', description: 'Audio, camera & preferences', icon: Settings },
];

const FEATURE_MAP = new Map<WheelDockFeatureId, WheelDockFeatureMeta>(
  WHEEL_DOCK_CATALOG.map((item) => [item.id, item])
);

function getFeatureIconColor(id: WheelDockFeatureId, isBright: boolean): string {
  switch (id) {
    case 'notes':
      return isBright ? 'text-[#5B2E91]' : 'text-[#B59CF7]';
    case 'transcript':
    case 'recording':
    case 'livestream':
    case 'clips':
      return isBright ? 'text-rose-600' : 'text-[#E88B84]';
    case 'whiteboard':
    case 'captions':
      return isBright ? 'text-sky-600' : 'text-[#8AB4F8]';
    case 'files':
      return isBright ? 'text-teal-600' : 'text-[#7ED2B8]';
    case 'canvas':
    case 'chat':
    case 'participants':
      return isBright ? 'text-indigo-600' : 'text-[#C4B5FD]';
    case 'qa':
    case 'polls':
    case 'stage':
    case 'breakout':
    case 'tools':
    case 'host_controls':
    case 'settings':
    default:
      return isBright ? 'text-[#5B2E91]' : 'text-[#B59CF7]';
  }
}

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
  theme?: 'dark' | 'light';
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
  theme = 'dark',
}: MeetingWheelDockProps) {
  const isBright = theme === 'light';
  const dockRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const customizeBtnRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<Map<WheelDockFeatureId, HTMLDivElement>>(new Map());
  const pinnedItemsRef = useRef<WheelDockFeatureId[]>(pinnedItems);
  pinnedItemsRef.current = pinnedItems;

  const [transforms, setTransforms] = useState<Record<string, { scale: number; opacity: number }>>({});
  const [hoveredId, setHoveredId] = useState<WheelDockFeatureId | '__customize__' | null>(null);
  const [hoveredAnchorY, setHoveredAnchorY] = useState<number | null>(null);
  const [isCustomizeOpen, setIsCustomizeOpen] = useState(false);
  const [isRecordingPopoverOpen, setIsRecordingPopoverOpen] = useState(false);
  const [drawerDragId, setDrawerDragId] = useState<WheelDockFeatureId | null>(null);

  // Direct pointer drag-to-reorder directly on the vertical dock icons
  const [activeDockDragId, setActiveDockDragId] = useState<WheelDockFeatureId | null>(null);
  const pointerDragRef = useRef<{
    id: WheelDockFeatureId;
    startY: number;
    hasMoved: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const visibleItems = pinnedItems.filter((id) => {
    const meta = FEATURE_MAP.get(id);
    if (!meta) return false;
    if (meta.adminOnly && !hasAdminAuthority) return false;
    return true;
  });

  const updateHoveredAnchor = useCallback((targetId: WheelDockFeatureId | '__customize__' | null) => {
    if (!targetId || !dockRef.current) {
      setHoveredAnchorY(null);
      return;
    }
    const dockRect = dockRef.current.getBoundingClientRect();
    const el =
      targetId === '__customize__'
        ? customizeBtnRef.current
        : itemRefs.current.get(targetId);
    if (!el) {
      setHoveredAnchorY(null);
      return;
    }
    const elRect = el.getBoundingClientRect();
    setHoveredAnchorY(elRect.top - dockRect.top + elRect.height / 2);
  }, []);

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
    const frame = requestAnimationFrame(() => {
      updateWheelTransforms();
      if (hoveredId) updateHoveredAnchor(hoveredId);
    });
    const container = scrollRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(frame);
    }
    const ro = new ResizeObserver(() => {
      requestAnimationFrame(() => {
        updateWheelTransforms();
        if (hoveredId) updateHoveredAnchor(hoveredId);
      });
    });
    ro.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [hoveredId, updateHoveredAnchor, updateWheelTransforms]);

  // Global pointer tracking for smooth drag-reordering directly on the vertical dock
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag) return;

      if (!drag.hasMoved) {
        if (Math.abs(e.clientY - drag.startY) < 7) return;
        drag.hasMoved = true;
        suppressNextClickRef.current = true;
        setActiveDockDragId(drag.id);
        setHoveredId(null);
      }

      // Live reorder based on pointer Y relative to other visible dock items
      const currentOrder = pinnedItemsRef.current;
      const dragIdx = currentOrder.indexOf(drag.id);
      if (dragIdx === -1) return;

      let targetId: WheelDockFeatureId | null = null;
      let bestDist = Infinity;
      itemRefs.current.forEach((el, id) => {
        const rect = el.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        const dist = Math.abs(e.clientY - midY);
        if (dist < bestDist && dist < rect.height * 0.75) {
          bestDist = dist;
          targetId = id;
        }
      });

      if (targetId && targetId !== drag.id) {
        const targetIdx = currentOrder.indexOf(targetId);
        if (targetIdx !== -1 && targetIdx !== dragIdx) {
          const next = [...currentOrder];
          const [moved] = next.splice(dragIdx, 1);
          next.splice(targetIdx, 0, moved);
          onChangePinnedItems(next);
        }
      }
    };

    const handlePointerUp = () => {
      if (!pointerDragRef.current) return;
      const moved = pointerDragRef.current.hasMoved;
      pointerDragRef.current = null;
      setActiveDockDragId(null);
      if (moved) {
        setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 120);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [onChangePinnedItems]);

  const isFeatureActive = (id: WheelDockFeatureId): boolean => {
    if (id === 'notes') return activeTab === 'notes' && activeNotesSubTab !== 'transcript';
    if (id === 'transcript') return activeTab === 'notes' && activeNotesSubTab === 'transcript';
    if (id === 'recording') return recordingStatus !== 'idle';
    if (id === 'livestream') return isStreaming || activeTab === 'host_controls';
    if (id === 'tools') return activeTab === 'tools' || activeTab === 'host_controls';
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

  const handleDropOnDrawerItem = (targetId: WheelDockFeatureId) => {
    if (!drawerDragId || drawerDragId === targetId) return;
    const fromIdx = pinnedItems.indexOf(drawerDragId);
    const toIdx = pinnedItems.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const copy = [...pinnedItems];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onChangePinnedItems(copy);
    setDrawerDragId(null);
  };

  const availableToPin = WHEEL_DOCK_CATALOG.filter((item) => {
    if (item.adminOnly && !hasAdminAuthority) return false;
    return !pinnedItems.includes(item.id);
  });

  const hoveredMeta =
    hoveredId && hoveredId !== '__customize__' ? FEATURE_MAP.get(hoveredId) : null;

  return (
    <div
      ref={dockRef}
      className="hidden lg:flex fixed left-3 top-[60px] bottom-[90px] z-[72] items-center select-none pointer-events-auto"
    >
      {/* Main Borderless Floating Vertical Wheel Dock (fully transparent, zero button backgrounds) */}
      <div className="relative flex flex-col items-center justify-center bg-transparent max-h-full py-1 px-1 w-[52px]">
        <div
          ref={scrollRef}
          onScroll={() => {
            requestAnimationFrame(() => {
              updateWheelTransforms();
              if (hoveredId) updateHoveredAnchor(hoveredId);
            });
          }}
          style={{
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
            maskImage:
              'linear-gradient(to bottom, transparent 0%, black 7%, black 93%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to bottom, transparent 0%, black 7%, black 93%, transparent 100%)',
          }}
          className="w-full flex-1 min-h-0 max-h-full overflow-y-auto [&::-webkit-scrollbar]:hidden flex flex-col items-center gap-3 py-4 px-0.5 scroll-smooth"
        >
          {visibleItems.map((id) => {
            const meta = FEATURE_MAP.get(id);
            if (!meta) return null;
            const Icon = meta.icon;
            const active = isFeatureActive(id);
            const badge = getBadgeText(id);
            const t = transforms[id] || { scale: 1, opacity: 1 };
            const isHovered = hoveredId === id;
            const isBeingDragged = activeDockDragId === id;

            return (
              <div
                key={id}
                data-tour={`wheel-${id}`}
                ref={(el) => {
                  if (el) itemRefs.current.set(id, el);
                  else itemRefs.current.delete(id);
                }}
                style={{
                  transform: `scale(${
                    isBeingDragged
                      ? 1.2
                      : isHovered
                        ? Math.min(1.18, t.scale + 0.08)
                        : t.scale
                  })`,
                  opacity: isBeingDragged ? 0.95 : isHovered ? 1 : t.opacity,
                }}
                className={cn(
                  "relative shrink-0 transition-[transform,opacity] duration-150 ease-out touch-none",
                  isBeingDragged && "z-20 cursor-grabbing"
                )}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  pointerDragRef.current = {
                    id,
                    startY: e.clientY,
                    hasMoved: false,
                  };
                }}
                onMouseEnter={() => {
                  if (activeDockDragId) return;
                  setHoveredId(id);
                  updateHoveredAnchor(id);
                }}
                onMouseLeave={() => {
                  setHoveredId((prev) => {
                    if (prev === id) {
                      setHoveredAnchorY(null);
                      return null;
                    }
                    return prev;
                  });
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setIsRecordingPopoverOpen(false);
                  setHoveredId(null);
                  setIsCustomizeOpen(true);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (suppressNextClickRef.current) return;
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
                    "w-10 h-10 bg-transparent flex items-center justify-center transition-all duration-150 relative group",
                    !isBright && "drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]",
                    isBeingDragged
                      ? cn("cursor-grabbing", isBright ? "text-slate-900" : "text-white")
                      : "cursor-pointer",
                    active
                      ? id === 'recording'
                        ? (isBright ? "text-rose-600 scale-110" : "text-[#E88B84] scale-110")
                        : (isBright ? "text-slate-900 scale-110" : "text-white scale-110")
                      : isBright
                        ? "text-slate-600 hover:text-slate-900 opacity-90 hover:opacity-100"
                        : "text-white/80 hover:text-white opacity-90 hover:opacity-100"
                  )}
                >
                  {id === 'recording' ? (
                    <span
                      className={cn(
                        "text-[11px] font-bold tracking-wider leading-none px-1.5 py-1 rounded-md border transition-colors whitespace-nowrap",
                        recordingStatus === 'recording'
                          ? (isBright ? "bg-rose-50 text-rose-700 border-rose-300" : "bg-[#E88B84]/20 text-[#E88B84] border-[#E88B84]/50")
                          : recordingStatus === 'paused'
                            ? (isBright ? "bg-slate-200 text-slate-900 border-slate-300" : "bg-white/15 text-white border-white/30")
                            : isBright
                              ? "text-slate-600 border-slate-300/80 group-hover:text-slate-900 group-hover:border-slate-500"
                              : "text-white/80 border-white/25 group-hover:text-white group-hover:border-white/55"
                      )}
                    >
                      REC
                    </span>
                  ) : (
                    <Icon size={20} />
                  )}
                  {active && id !== 'recording' && !(id === 'livestream' && isStreaming) && (
                    <span className={cn("absolute right-0.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full", isBright ? "bg-slate-800" : "bg-white/90")} />
                  )}
                  {id === 'recording' && recordingStatus === 'recording' && (
                    <span className={cn("absolute top-0.5 right-0.5 w-2 h-2 rounded-full", isBright ? "bg-rose-600" : "bg-[#E88B84]")} />
                  )}
                  {id === 'livestream' && isStreaming && (
                    <span className={cn("absolute top-1.5 right-1.5 w-2 h-2 rounded-full", isBright ? "bg-rose-600" : "bg-[#E88B84]")} />
                  )}
                  {badge && id !== 'recording' && (
                    <span className={cn("absolute -top-0.5 -right-0.5 px-1 min-w-[15px] h-[15px] rounded-md text-[9px] font-semibold flex items-center justify-center", isBright ? "bg-slate-800 text-white" : "bg-white/90 text-slate-900")}>
                      {badge}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* Customize / Pin Trigger (transparent, no button box) */}
        <button
          ref={customizeBtnRef}
          type="button"
          onClick={() => {
            setIsRecordingPopoverOpen(false);
            setHoveredId(null);
            setIsCustomizeOpen((prev) => !prev);
          }}
          onMouseEnter={() => {
            if (activeDockDragId) return;
            setHoveredId('__customize__');
            updateHoveredAnchor('__customize__');
          }}
          onMouseLeave={() => {
            setHoveredId((prev) => {
              if (prev === '__customize__') {
                setHoveredAnchorY(null);
                return null;
              }
              return prev;
            });
          }}
          aria-label="Pin and edit sidebar dock"
          className={cn(
            "w-9 h-9 bg-transparent flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0 mt-1.5",
            !isBright && "drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]",
            isCustomizeOpen
              ? (isBright ? "text-slate-900 scale-110" : "text-white scale-110")
              : isBright
                ? "text-slate-500 hover:text-slate-900 hover:scale-105"
                : "text-white/75 hover:text-white hover:scale-105"
          )}
        >
          <SlidersHorizontal size={17} />
        </button>
      </div>

      {/* Floating Tooltip Precisely Aligned Next to Currently Hovered Wheel Item */}
      <AnimatePresence>
        {hoveredId && hoveredAnchorY !== null && !isCustomizeOpen && !isRecordingPopoverOpen && !activeDockDragId && (
          <motion.div
            key={hoveredId}
            initial={{ opacity: 0, x: -6, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: -4, scale: 0.96 }}
            transition={{ duration: 0.12 }}
            style={{ top: hoveredAnchorY }}
            className={cn(
              "absolute left-[58px] -translate-y-1/2 px-3 py-1.5 backdrop-blur-xl rounded-xl shadow-xl pointer-events-none whitespace-nowrap flex items-center gap-2 z-[72]",
              isBright
                ? "bg-white/95 border border-[#EAE5F3] text-slate-900"
                : "bg-[#1C1B24]/96 border border-white/10 text-white"
            )}
          >
            {hoveredId === '__customize__' ? (
              <span className="text-xs font-medium">Pin &amp; Edit Dock</span>
            ) : hoveredMeta ? (
              <>
                <span className="text-xs font-medium">{hoveredMeta.label}</span>
                {getBadgeText(hoveredMeta.id) && (
                  <span className={cn("text-[11px] font-mono", isBright ? "text-rose-600" : "text-[#E88B84]")}>
                    {getBadgeText(hoveredMeta.id)}
                  </span>
                )}
                <span className={cn("text-[10px]", isBright ? "text-slate-500" : "text-white/45")}>· Drag to move</span>
              </>
            ) : null}
          </motion.div>
        )}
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
              className={cn(
                "ml-3 w-64 backdrop-blur-2xl rounded-2xl shadow-2xl p-3.5 z-[69] space-y-3",
                isBright
                  ? "bg-white/98 border border-[#EAE5F3] text-slate-900"
                  : "bg-[#1C1B24]/96 border border-white/10 text-white"
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CircleDot
                    size={15}
                    className={recordingStatus === 'recording' ? (isBright ? "text-rose-600 shrink-0" : "text-rose-400 shrink-0") : (isBright ? "text-slate-600 shrink-0" : "text-slate-300 shrink-0")}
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
                  className={cn("p-1 rounded-lg cursor-pointer", isBright ? "text-slate-400 hover:text-slate-800" : "text-slate-400 hover:text-white")}
                >
                  <X size={14} />
                </button>
              </div>

              {!canRecord ? (
                <p className={cn("text-[11px] leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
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
                    className={cn(
                      "w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer",
                      isBright ? "bg-stone-100 hover:bg-stone-200/80 text-slate-900" : "bg-white/10 hover:bg-white/18 text-white"
                    )}
                  >
                    <VideoIcon size={14} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")} />
                    <span>Record Video + Audio (MP4)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onStartRecording('audio');
                      setIsRecordingPopoverOpen(false);
                    }}
                    className={cn(
                      "w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer",
                      isBright ? "bg-[#FAF8FD] hover:bg-[#F5F1FC] text-slate-800" : "bg-white/[0.06] hover:bg-white/14 text-white"
                    )}
                  >
                    <Mic size={14} className={cn("shrink-0", isBright ? "text-sky-600" : "text-[#8AB4F8]")} />
                    <span>Record Audio Only (MP3)</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className={cn("flex items-center justify-between px-3 py-2 rounded-xl text-xs font-mono", isBright ? "bg-[#FAF8FD]" : "bg-[#25242E]")}>
                    <span className={isBright ? "text-slate-600" : "text-white/75"}>Elapsed</span>
                    <span className={cn("font-semibold", isBright ? "text-rose-600" : "text-[#E88B84]")}>
                      {Math.floor(recordingSeconds / 60)}:{String(recordingSeconds % 60).padStart(2, '0')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {recordingStatus === 'recording' ? (
                      <button
                        type="button"
                        onClick={onPauseRecording}
                        className={cn(
                          "flex-1 flex items-center justify-center gap-1.5 py-2 rounded-full text-xs font-medium cursor-pointer",
                          isBright ? "bg-[#FAF8FD] hover:bg-[#F5F1FC] text-slate-800" : "bg-[#25242E] hover:bg-[#2E2D38] text-white"
                        )}
                      >
                        <Pause size={13} />
                        <span>Pause</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onResumeRecording}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-full bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium cursor-pointer"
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
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer"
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
                  className={cn(
                    "w-full py-1.5 text-[11px] text-center pt-2 cursor-pointer",
                    isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-300 hover:text-white"
                  )}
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
              className={cn(
                "ml-3 w-80 max-h-[min(540px,calc(100vh-120px))] backdrop-blur-2xl rounded-2xl shadow-2xl z-[69] flex flex-col overflow-hidden",
                isBright
                  ? "bg-white/98 border border-[#EAE5F3] text-slate-900"
                  : "bg-[#1C1B24]/96 border border-white/10 text-white"
              )}
            >
              <div className="px-4 py-3 flex items-center justify-between gap-2 shrink-0">
                <div>
                  <h3 className={cn("text-xs font-semibold", isBright ? "text-slate-900" : "text-white")}>Pin &amp; Edit Quick Dock</h3>
                  <p className={cn("text-[11px]", isBright ? "text-slate-500" : "text-slate-400")}>Drag icons directly on the dock or reorder here</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCustomizeOpen(false)}
                  className={cn("p-1 rounded-lg cursor-pointer", isBright ? "text-slate-400 hover:text-slate-800" : "text-slate-400 hover:text-white")}
                >
                  <X size={15} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto custom-scroll p-3 space-y-4">
                {/* Pinned Items (Reorder + Unpin) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className={cn("text-[10px] font-semibold uppercase tracking-wider", isBright ? "text-slate-500" : "text-slate-400")}>
                      Pinned ({pinnedItems.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => onChangePinnedItems([...DEFAULT_WHEEL_DOCK_ITEMS])}
                      className={cn(
                        "inline-flex items-center gap-1 text-[11px] transition-colors cursor-pointer",
                        isBright ? "text-slate-500 hover:text-slate-900" : "text-slate-400 hover:text-white"
                      )}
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
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = 'move';
                            setDrawerDragId(id);
                          }}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => handleDropOnDrawerItem(id)}
                          onDragEnd={() => setDrawerDragId(null)}
                          className={cn(
                            "flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl transition-colors",
                            isBright ? "bg-stone-50" : "bg-white/[0.06]",
                            drawerDragId === id && "opacity-50"
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <GripVertical size={13} className={cn("shrink-0 cursor-grab", isBright ? "text-slate-400" : "text-white/40")} />
                            <Icon size={15} className={cn("shrink-0", getFeatureIconColor(id, isBright))} />
                            <div className="min-w-0">
                              <p className={cn("text-xs font-medium truncate", isBright ? "text-slate-900" : "text-white")}>{meta.label}</p>
                              <p className={cn("text-[10px] truncate", isBright ? "text-slate-500" : "text-white/50")}>{meta.description}</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveFeature(id, -1)}
                              title="Move up"
                              className={cn("p-1 disabled:opacity-25 rounded-lg cursor-pointer", isBright ? "text-slate-400 hover:text-slate-900" : "text-white/50 hover:text-white")}
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === pinnedItems.length - 1}
                              onClick={() => moveFeature(id, 1)}
                              title="Move down"
                              className={cn("p-1 disabled:opacity-25 rounded-lg cursor-pointer", isBright ? "text-slate-400 hover:text-slate-900" : "text-white/50 hover:text-white")}
                            >
                              <ArrowDown size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={pinnedItems.length <= 1}
                              onClick={() => togglePinFeature(id)}
                              title="Unpin feature"
                              className={cn("p-1 disabled:opacity-25 rounded-lg cursor-pointer ml-0.5", isBright ? "text-slate-400 hover:text-rose-600" : "text-white/50 hover:text-rose-400")}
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
                    <span className={cn("text-[10px] font-semibold uppercase tracking-wider px-1 block", isBright ? "text-slate-500" : "text-white/50")}>
                      Pin Sidebar Features
                    </span>
                    <div className="space-y-1">
                      {availableToPin.map((meta) => {
                        const Icon = meta.icon;
                        return (
                          <button
                            key={meta.id}
                            type="button"
                            onClick={() => togglePinFeature(meta.id)}
                            className={cn(
                              "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer group",
                              isBright ? "bg-[#FAF8FD] hover:bg-[#F5F1FC]" : "bg-[#25242E] hover:bg-[#2E2D38]"
                            )}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Icon size={15} className={cn("shrink-0", getFeatureIconColor(meta.id, isBright))} />
                              <div className="min-w-0">
                                <p className={cn("text-xs font-medium truncate", isBright ? "text-slate-800 group-hover:text-slate-900" : "text-white/90 group-hover:text-white")}>{meta.label}</p>
                                <p className={cn("text-[10px] truncate", isBright ? "text-slate-500" : "text-white/50")}>{meta.description}</p>
                              </div>
                            </div>
                            <span className={cn(
                              "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] shrink-0 transition-colors",
                              isBright ? "bg-[#F5F1FC] text-[#5B2E91] group-hover:bg-[#5B2E91] group-hover:text-white" : "bg-white/10 group-hover:bg-[#5B2E91] text-white/85 group-hover:text-white"
                            )}>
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
