import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VideoTrack, TrackReferenceOrPlaceholder, isTrackReference } from '@livekit/components-react';
import { VideoQuality } from 'livekit-client';
import {
  Pencil,
  Highlighter,
  ArrowUpRight,
  Undo2,
  Trash2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Eye,
  EyeOff,
  Check,
  MonitorUp,
} from 'lucide-react';
import { cn } from '../lib/utils';

export type ScreenAnnotationTool = 'pen' | 'highlighter' | 'arrow' | 'laser';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface ScreenAnnotationStroke {
  id: string;
  targetKey: string;
  authorIdentity: string;
  authorName: string;
  tool: 'pen' | 'highlighter' | 'arrow';
  color: string;
  width: number;
  points: NormalizedPoint[];
  createdAt: number;
}

export interface ScreenAnnotationLaser {
  id: string;
  targetKey: string;
  authorIdentity: string;
  authorName: string;
  color: string;
  x: number;
  y: number;
  ts: number;
}

const ANNOTATION_COLORS = [
  { id: 'red', hex: '#EF4444', label: 'Red' },
  { id: 'white', hex: '#FFFFFF', label: 'White' },
  { id: 'amber', hex: '#F59E0B', label: 'Amber' },
  { id: 'blue', hex: '#3B82F6', label: 'Blue' },
  { id: 'emerald', hex: '#10B981', label: 'Green' },
];

interface VideoContentRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function buildSmoothPath(points: NormalizedPoint[], vbW: number, vbH: number): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const x = points[0].x * vbW;
    const y = points[0].y * vbH;
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.1).toFixed(1)} ${(y + 0.1).toFixed(1)}`;
  }
  let d = `M ${(points[0].x * vbW).toFixed(1)} ${(points[0].y * vbH).toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const midX = ((p1.x + p2.x) / 2) * vbW;
    const midY = ((p1.y + p2.y) / 2) * vbH;
    d += ` Q ${(p1.x * vbW).toFixed(1)} ${(p1.y * vbH).toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${(last.x * vbW).toFixed(1)} ${(last.y * vbH).toFixed(1)}`;
  return d;
}

function buildArrowHeadPoints(start: NormalizedPoint, end: NormalizedPoint, vbW: number, vbH: number): string {
  const x1 = start.x * vbW;
  const y1 = start.y * vbH;
  const x2 = end.x * vbW;
  const y2 = end.y * vbH;
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const headLen = 18;
  const a1 = angle - Math.PI / 6.5;
  const a2 = angle + Math.PI / 6.5;
  const p1x = x2 - headLen * Math.cos(a1);
  const p1y = y2 - headLen * Math.sin(a1);
  const p2x = x2 - headLen * Math.cos(a2);
  const p2y = y2 - headLen * Math.sin(a2);
  return `${p1x.toFixed(1)},${p1y.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
}

interface ScreenShareStageLayerProps {
  trackRef: TrackReferenceOrPlaceholder;
  targetKey: string;
  isCompact?: boolean;
  isSeamlessStage?: boolean;
  isLocalScreenShare: boolean;
  showLocalScreenPreview: boolean;
  onShowLocalScreenPreview: () => void;
  onHideLocalScreenPreview: () => void;
  localIdentity: string;
  localName: string;
  canClearAll: boolean;
  strokes: ScreenAnnotationStroke[];
  remoteLiveStrokes: Record<string, ScreenAnnotationStroke>;
  lasers: ScreenAnnotationLaser[];
  onAddStroke: (stroke: ScreenAnnotationStroke) => void;
  onBroadcastLiveStroke: (stroke: ScreenAnnotationStroke) => void;
  onBroadcastLaser: (laser: ScreenAnnotationLaser) => void;
  onUndoLastMine: () => void;
  onClearAnnotations: (scope: 'mine' | 'all') => void;
  theme?: 'dark' | 'light';
}

export const ScreenShareStageLayer: React.FC<ScreenShareStageLayerProps> = React.memo(({
  trackRef,
  targetKey,
  isCompact = false,
  isSeamlessStage = false,
  isLocalScreenShare,
  showLocalScreenPreview,
  onShowLocalScreenPreview,
  onHideLocalScreenPreview,
  localIdentity,
  localName,
  canClearAll,
  strokes,
  remoteLiveStrokes,
  lasers,
  onAddStroke,
  onBroadcastLiveStroke,
  onBroadcastLaser,
  onUndoLastMine,
  onClearAnnotations,
  theme = 'dark',
}) => {
  const isBright = theme === 'light';
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [scaleMode, setScaleMode] = useState<'fit' | 'fill'>('fit');
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [videoRect, setVideoRect] = useState<VideoContentRect | null>(null);

  const [isAnnotating, setIsAnnotating] = useState(false);
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [activeTool, setActiveTool] = useState<ScreenAnnotationTool>('pen');
  const [activeColor, setActiveColor] = useState<string>('#EF4444');
  const [draftStroke, setDraftStroke] = useState<ScreenAnnotationStroke | null>(null);
  const [localLaser, setLocalLaser] = useState<ScreenAnnotationLaser | null>(null);

  const isPanningRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lastLiveEmitRef = useRef<number>(0);
  const lastLaserEmitRef = useRef<number>(0);
  const draftStrokeRef = useRef<ScreenAnnotationStroke | null>(null);
  draftStrokeRef.current = draftStroke;

  const isShowingLocalPlaceholder = isLocalScreenShare && !showLocalScreenPreview;

  // Clamp pan within container bounds for current zoom
  const clampPan = useCallback((nextX: number, nextY: number, z: number) => {
    const el = stageRef.current;
    if (!el || z <= 1) return { x: 0, y: 0 };
    const maxX = ((z - 1) * el.clientWidth) / 2;
    const maxY = ((z - 1) * el.clientHeight) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, nextX)),
      y: Math.max(-maxY, Math.min(maxY, nextY)),
    };
  }, []);

  const applyZoom = useCallback(
    (nextZoom: number) => {
      const clamped = Math.max(1, Math.min(3, Math.round(nextZoom * 100) / 100));
      setZoom(clamped);
      setPan((prev) => clampPan(prev.x, prev.y, clamped));
    },
    [clampPan]
  );

  // Compute exact rendered video rectangle inside container so annotations align across all devices & aspect ratios
  const recomputeVideoRect = useCallback(() => {
    const container = stageRef.current;
    if (!container) return;
    const bw = container.clientWidth;
    const bh = container.clientHeight;
    if (bw <= 0 || bh <= 0) return;

    const videoEl = container.querySelector('video') as HTMLVideoElement | null;
    const vw = videoEl?.videoWidth || 0;
    const vh = videoEl?.videoHeight || 0;

    if (!vw || !vh) {
      setVideoRect({ left: 0, top: 0, width: bw, height: bh });
      return;
    }

    const videoAspect = vw / vh;
    const boxAspect = bw / bh;
    let width = bw;
    let height = bh;
    let left = 0;
    let top = 0;

    if (scaleMode === 'fit') {
      if (boxAspect > videoAspect) {
        height = bh;
        width = bh * videoAspect;
        left = (bw - width) / 2;
      } else {
        width = bw;
        height = bw / videoAspect;
        top = (bh - height) / 2;
      }
    } else {
      if (boxAspect > videoAspect) {
        width = bw;
        height = bw / videoAspect;
        top = (bh - height) / 2;
      } else {
        height = bh;
        width = bh * videoAspect;
        left = (bw - width) / 2;
      }
    }

    setVideoRect((prev) => {
      if (
        prev &&
        Math.abs(prev.left - left) < 0.5 &&
        Math.abs(prev.top - top) < 0.5 &&
        Math.abs(prev.width - width) < 0.5 &&
        Math.abs(prev.height - height) < 0.5
      ) {
        return prev;
      }
      return { left, top, width, height };
    });
  }, [scaleMode]);

  useEffect(() => {
    recomputeVideoRect();
    const container = stageRef.current;
    if (!container) return;

    const ro = new ResizeObserver(() => recomputeVideoRect());
    ro.observe(container);

    const videoEl = container.querySelector('video');
    const onMeta = () => recomputeVideoRect();
    if (videoEl) {
      videoEl.addEventListener('loadedmetadata', onMeta);
      videoEl.addEventListener('resize', onMeta);
    }

    const mo = new MutationObserver(() => {
      const nextVideo = container.querySelector('video');
      if (nextVideo) {
        nextVideo.addEventListener('loadedmetadata', onMeta);
        nextVideo.addEventListener('resize', onMeta);
        recomputeVideoRect();
      }
    });
    mo.observe(container, { childList: true, subtree: true });

    return () => {
      ro.disconnect();
      mo.disconnect();
      if (videoEl) {
        videoEl.removeEventListener('loadedmetadata', onMeta);
        videoEl.removeEventListener('resize', onMeta);
      }
    };
  }, [recomputeVideoRect, showLocalScreenPreview]);

  // Recover remote screen share stream & <video> element after returning from another tab or backgrounded window
  useEffect(() => {
    if (!isTrackReference(trackRef)) return;
    const pub = trackRef.publication as any;
    const track = pub?.track;
    let timers: number[] = [];

    const recoverScreenShare = () => {
      if (document.visibilityState !== 'visible') return;
      if (!isLocalScreenShare) {
        try {
          if (pub && !pub.isSubscribed && typeof pub.setSubscribed === 'function') {
            pub.setSubscribed(true);
          }
          if (pub && typeof pub.setEnabled === 'function') {
            pub.setEnabled(true);
          }
          if (pub && typeof pub.setVideoQuality === 'function') {
            pub.setVideoQuality(VideoQuality.HIGH);
          }
        } catch {}
      }

      const container = stageRef.current;
      const videoEl = container?.querySelector('video') as HTMLVideoElement | null;
      if (videoEl && track) {
        const src = videoEl.srcObject as MediaStream | null;
        const hasLiveVideoTrack = Boolean(
          src &&
          typeof src.getVideoTracks === 'function' &&
          src.getVideoTracks().some((t) => t.readyState === 'live')
        );
        if (!hasLiveVideoTrack || videoEl.paused || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
          try {
            if (typeof track.detach === 'function') track.detach(videoEl);
            if (typeof track.attach === 'function') track.attach(videoEl);
          } catch {}
          videoEl.play().catch(() => {});
        }
      }
      recomputeVideoRect();
    };

    const scheduleRecover = () => {
      if (document.visibilityState !== 'visible') return;
      timers.forEach((id) => window.clearTimeout(id));
      recoverScreenShare();
      timers = [
        window.setTimeout(recoverScreenShare, 250),
        window.setTimeout(recoverScreenShare, 800),
      ];
    };

    recoverScreenShare();
    document.addEventListener('visibilitychange', scheduleRecover);
    window.addEventListener('focus', scheduleRecover);
    window.addEventListener('pageshow', scheduleRecover);
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      document.removeEventListener('visibilitychange', scheduleRecover);
      window.removeEventListener('focus', scheduleRecover);
      window.removeEventListener('pageshow', scheduleRecover);
    };
  }, [
    trackRef,
    trackRef.participant.identity,
    trackRef.publication?.trackSid,
    isLocalScreenShare,
    recomputeVideoRect,
  ]);

  // Clear local laser indicator after short idle
  useEffect(() => {
    if (!localLaser) return;
    const timer = setTimeout(() => setLocalLaser(null), 1500);
    return () => clearTimeout(timer);
  }, [localLaser]);

  const toNormalizedPoint = useCallback((clientX: number, clientY: number): NormalizedPoint | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  }, []);

  // SVG Drawing Handlers
  const handleDrawPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isAnnotating || isCompact) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'laser') {
      const laserEvt: ScreenAnnotationLaser = {
        id: `${localIdentity}-${Date.now()}`,
        targetKey,
        authorIdentity: localIdentity,
        authorName: localName,
        color: activeColor,
        x: pt.x,
        y: pt.y,
        ts: Date.now(),
      };
      setLocalLaser(laserEvt);
      onBroadcastLaser(laserEvt);
      return;
    }

    const strokeId = `${localIdentity}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const baseWidth = activeTool === 'highlighter' ? 14 : activeTool === 'arrow' ? 4 : 3.5;
    const newStroke: ScreenAnnotationStroke = {
      id: strokeId,
      targetKey,
      authorIdentity: localIdentity,
      authorName: localName,
      tool: activeTool,
      color: activeColor,
      width: baseWidth,
      points: [pt],
      createdAt: Date.now(),
    };
    setDraftStroke(newStroke);
    setShowAnnotations(true);
  };

  const handleDrawPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isAnnotating || isCompact) return;
    const pt = toNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === 'laser') {
      if (e.buttons === 0 && e.pointerType === 'mouse') return;
      const now = Date.now();
      const laserEvt: ScreenAnnotationLaser = {
        id: `${localIdentity}-laser`,
        targetKey,
        authorIdentity: localIdentity,
        authorName: localName,
        color: activeColor,
        x: pt.x,
        y: pt.y,
        ts: now,
      };
      setLocalLaser(laserEvt);
      if (now - lastLaserEmitRef.current > 45) {
        lastLaserEmitRef.current = now;
        onBroadcastLaser(laserEvt);
      }
      return;
    }

    const cur = draftStrokeRef.current;
    if (!cur) return;
    e.stopPropagation();

    let nextPoints: NormalizedPoint[];
    if (cur.tool === 'arrow') {
      nextPoints = [cur.points[0], pt];
    } else {
      const prev = cur.points[cur.points.length - 1];
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      if (dx * dx + dy * dy < 0.000004) return;
      nextPoints = [...cur.points, pt];
    }

    const updated: ScreenAnnotationStroke = { ...cur, points: nextPoints };
    setDraftStroke(updated);

    const now = Date.now();
    if (now - lastLiveEmitRef.current > 65) {
      lastLiveEmitRef.current = now;
      onBroadcastLiveStroke(updated);
    }
  };

  const finishDrawing = (e?: React.PointerEvent<SVGSVGElement>) => {
    if (e) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {}
    }
    const cur = draftStrokeRef.current;
    if (!cur) return;
    setDraftStroke(null);
    if (cur.points.length >= 1) {
      onAddStroke(cur);
    }
  };

  // Zoom & Pan Handlers (active when NOT annotating)
  const handleContainerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isAnnotating || isCompact || zoom <= 1) return;
    if ((e.target as HTMLElement)?.closest('[data-screenshare-ui="true"]')) return;
    e.stopPropagation();
    isPanningRef.current = true;
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isPanningRef.current || !panStartRef.current || isAnnotating || zoom <= 1) return;
    e.stopPropagation();
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan(clampPan(panStartRef.current.origX + dx, panStartRef.current.origY + dy, zoom));
  };

  const handleContainerPointerUp = () => {
    isPanningRef.current = false;
    panStartRef.current = null;
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isAnnotating || isCompact) return;
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartRef.current = { dist: Math.hypot(dx, dy), zoom };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isAnnotating || isCompact) return;
    if (e.touches.length === 2 && pinchStartRef.current) {
      e.stopPropagation();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (pinchStartRef.current.dist > 10) {
        const ratio = dist / pinchStartRef.current.dist;
        applyZoom(pinchStartRef.current.zoom * ratio);
      }
    }
  };

  const handleTouchEnd = () => {
    pinchStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (isCompact || isShowingLocalPlaceholder) return;
    if (e.ctrlKey || e.metaKey || zoom > 1) {
      e.preventDefault();
      e.stopPropagation();
      const delta = -e.deltaY * 0.002;
      applyZoom(zoom + delta);
    }
  };

  const vbW = 1000;
  const vbH = useMemo(() => {
    if (!videoRect || videoRect.width <= 0) return 562;
    return Math.max(100, Math.round(1000 * (videoRect.height / videoRect.width)));
  }, [videoRect]);

  const allStrokesToRender = useMemo(() => {
    const liveList = Object.values(remoteLiveStrokes);
    return draftStroke ? [...strokes, ...liveList, draftStroke] : [...strokes, ...liveList];
  }, [strokes, remoteLiveStrokes, draftStroke]);

  const activeLasers = useMemo(() => {
    return localLaser ? [...lasers, localLaser] : lasers;
  }, [lasers, localLaser]);

  const hasAnyAnnotations = strokes.length > 0 || activeLasers.length > 0;
  const myStrokeCount = useMemo(
    () => strokes.filter((s) => s.authorIdentity === localIdentity).length,
    [strokes, localIdentity]
  );

  return (
    <div
      ref={stageRef}
      onPointerDown={handleContainerPointerDown}
      onPointerMove={handleContainerPointerMove}
      onPointerUp={handleContainerPointerUp}
      onPointerCancel={handleContainerPointerUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onWheel={handleWheel}
      onDoubleClick={() => {
        if (isCompact || isAnnotating || isShowingLocalPlaceholder) return;
        applyZoom(zoom > 1.05 ? 1 : 1.75);
      }}
      className={cn(
        "relative w-full h-full flex items-center justify-center overflow-hidden select-none",
        isSeamlessStage
          ? (isBright ? "bg-[#FBFBFA]" : "bg-black")
          : (isBright ? "bg-[#F4F4F0]" : "bg-[#141518]"),
        !isAnnotating && zoom > 1 ? "cursor-grab active:cursor-grabbing touch-none" : ""
      )}
    >
      {/* Scaled & Panned Wrapper (Video + Aligned SVG Annotations transform together) */}
      <div
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
          transformOrigin: 'center center',
        }}
        className="relative w-full h-full flex items-center justify-center transition-transform duration-75 ease-out will-change-transform"
      >
        {isTrackReference(trackRef) && (
          <VideoTrack
            key={`${trackRef.participant.identity}-${trackRef.publication?.trackSid || 'screen'}`}
            trackRef={trackRef}
            className={cn(
              "w-full h-full bg-transparent",
              scaleMode === 'fill' ? "object-cover" : "object-contain"
            )}
            style={{ objectPosition: 'center center' }}
          />
        )}

        {/* Real-time SVG Annotations Overlay aligned 1:1 with the rendered video box */}
        {!isShowingLocalPlaceholder && videoRect && (showAnnotations || isAnnotating) && (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${vbW} ${vbH}`}
            preserveAspectRatio="none"
            style={{
              left: `${videoRect.left}px`,
              top: `${videoRect.top}px`,
              width: `${videoRect.width}px`,
              height: `${videoRect.height}px`,
            }}
            onPointerDown={handleDrawPointerDown}
            onPointerMove={handleDrawPointerMove}
            onPointerUp={finishDrawing}
            onPointerCancel={finishDrawing}
            className={cn(
              "absolute z-10",
              isAnnotating && !isCompact
                ? "pointer-events-auto touch-none cursor-crosshair"
                : "pointer-events-none"
            )}
          >
            {allStrokesToRender.map((stroke) => {
              if (!stroke.points.length) return null;
              if (stroke.tool === 'arrow' && stroke.points.length >= 2) {
                const start = stroke.points[0];
                const end = stroke.points[stroke.points.length - 1];
                return (
                  <g key={stroke.id}>
                    <line
                      x1={start.x * vbW}
                      y1={start.y * vbH}
                      x2={end.x * vbW}
                      y2={end.y * vbH}
                      stroke={stroke.color}
                      strokeWidth={stroke.width}
                      strokeLinecap="round"
                    />
                    <polyline
                      points={buildArrowHeadPoints(start, end, vbW, vbH)}
                      fill="none"
                      stroke={stroke.color}
                      strokeWidth={stroke.width}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                );
              }
              return (
                <path
                  key={stroke.id}
                  d={buildSmoothPath(stroke.points, vbW, vbH)}
                  fill="none"
                  stroke={stroke.color}
                  strokeWidth={stroke.width}
                  strokeOpacity={stroke.tool === 'highlighter' ? 0.42 : 0.96}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}

            {activeLasers.map((laser) => (
              <g key={`${laser.authorIdentity}-${laser.id}`}>
                <circle
                  cx={laser.x * vbW}
                  cy={laser.y * vbH}
                  r={12}
                  fill={laser.color}
                  fillOpacity={0.28}
                />
                <circle
                  cx={laser.x * vbW}
                  cy={laser.y * vbH}
                  r={5.5}
                  fill={laser.color}
                  stroke="#FFFFFF"
                  strokeWidth={1.8}
                />
              </g>
            ))}
          </svg>
        )}
      </div>

      {/* Local Screen Share Anti-Mirror Card with Direct Preview & Annotate Actions */}
      {isShowingLocalPlaceholder && (
        <div className={cn(
          "absolute inset-0 z-[15] flex flex-col items-center justify-center text-center px-4 gap-3.5",
          isBright ? "bg-[#EFEFEA]" : "bg-[#1c1c1e]"
        )}>
          <div
            className={cn(
              "rounded-2xl flex items-center justify-center",
              isBright ? "bg-white text-slate-800 shadow-xs" : "bg-white/10 text-white",
              isCompact ? "w-9 h-9" : "w-12 h-12"
            )}
          >
            <MonitorUp size={isCompact ? 17 : 22} />
          </div>
          {!isCompact && (
            <div className="space-y-1 max-w-xs">
              <p className={cn("text-sm font-medium", isBright ? "text-slate-900" : "text-white")}>You’re sharing your screen</p>
              <p className={cn("text-xs leading-relaxed", isBright ? "text-slate-500" : "text-slate-400")}>
                Preview hidden to avoid mirror loop. Others see your screen live.
              </p>
            </div>
          )}
          {!isCompact && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-screenshare-ui="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onShowLocalScreenPreview();
                }}
                className={cn(
                  "px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                  isBright ? "bg-white hover:bg-stone-100 text-slate-800 shadow-xs" : "bg-white/12 hover:bg-white/20 text-white"
                )}
              >
                Show preview
              </button>
              <button
                type="button"
                data-screenshare-ui="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onShowLocalScreenPreview();
                  setIsAnnotating(true);
                }}
                className={cn(
                  "px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5",
                  isBright ? "bg-slate-900 text-white hover:bg-slate-800" : "bg-white text-slate-900 hover:bg-white/90"
                )}
              >
                <Pencil size={13} />
                <span>Annotate</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Annotation Drawing Toolbar (Top Center — Only Visible While Annotating) */}
      {!isCompact && !isShowingLocalPlaceholder && isAnnotating && (
        <div
          data-screenshare-ui="true"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 sm:gap-1.5 backdrop-blur-xl px-2 py-1.5 rounded-2xl max-w-[calc(100%-24px)] overflow-x-auto no-scrollbar",
            isBright ? "bg-white/95 border border-neutral-200/80 text-slate-800 shadow-md" : "bg-[#1c1c1e]/95 text-white shadow-2xl"
          )}
        >
          <button
            type="button"
            onClick={() => setActiveTool('pen')}
            className={cn(
              "p-2 rounded-xl transition-colors cursor-pointer shrink-0",
              activeTool === 'pen'
                ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                : (isBright ? "text-slate-600 hover:bg-stone-100" : "text-white/80 hover:bg-white/10")
            )}
            title="Pen"
          >
            <Pencil size={15} />
          </button>
          <button
            type="button"
            onClick={() => setActiveTool('highlighter')}
            className={cn(
              "p-2 rounded-xl transition-colors cursor-pointer shrink-0",
              activeTool === 'highlighter'
                ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                : (isBright ? "text-slate-600 hover:bg-stone-100" : "text-white/80 hover:bg-white/10")
            )}
            title="Highlighter"
          >
            <Highlighter size={15} />
          </button>
          <button
            type="button"
            onClick={() => setActiveTool('arrow')}
            className={cn(
              "p-2 rounded-xl transition-colors cursor-pointer shrink-0",
              activeTool === 'arrow'
                ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                : (isBright ? "text-slate-600 hover:bg-stone-100" : "text-white/80 hover:bg-white/10")
            )}
            title="Arrow"
          >
            <ArrowUpRight size={15} />
          </button>
          <button
            type="button"
            onClick={() => setActiveTool('laser')}
            className={cn(
              "w-8 h-8 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0",
              activeTool === 'laser'
                ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                : (isBright ? "text-slate-600 hover:bg-stone-100" : "text-white/80 hover:bg-white/10")
            )}
            title="Laser pointer"
          >
            <span
              className="w-3 h-3 rounded-full block"
              style={{
                backgroundColor: activeColor,
                boxShadow: `0 0 0 2px ${activeTool === 'laser' ? '#0f172a' : isBright ? 'rgba(15,23,42,0.28)' : 'rgba(255,255,255,0.6)'}`,
              }}
            />
          </button>

          <div className={cn("w-px h-5 mx-0.5 shrink-0", isBright ? "bg-neutral-200" : "bg-white/15")} />

          {ANNOTATION_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setActiveColor(c.hex)}
              className={cn(
                "w-6 h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer shrink-0",
                c.hex === '#FFFFFF' && isBright && "ring-1 ring-neutral-300",
                activeColor === c.hex
                  ? (isBright ? "scale-110 ring-2 ring-slate-900 ring-offset-1 ring-offset-white" : "scale-110 ring-2 ring-white ring-offset-1 ring-offset-[#1c1c1e]")
                  : "opacity-80 hover:opacity-100"
              )}
              style={{ backgroundColor: c.hex }}
              title={c.label}
              aria-label={c.label}
            />
          ))}

          <div className={cn("w-px h-5 mx-0.5 shrink-0", isBright ? "bg-neutral-200" : "bg-white/15")} />

          <button
            type="button"
            onClick={onUndoLastMine}
            disabled={myStrokeCount === 0}
            className={cn(
              "p-2 rounded-xl disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default shrink-0",
              isBright ? "text-slate-600 hover:bg-stone-100" : "text-white/80 hover:bg-white/10"
            )}
            title="Undo my last stroke"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            onClick={() => onClearAnnotations(canClearAll ? 'all' : 'mine')}
            disabled={canClearAll ? strokes.length === 0 : myStrokeCount === 0}
            className={cn(
              "p-2 rounded-xl disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default shrink-0",
              isBright ? "text-slate-600 hover:bg-stone-100" : "text-white/80 hover:bg-white/10"
            )}
            title={canClearAll ? "Clear all annotations" : "Clear my annotations"}
          >
            <Trash2 size={15} />
          </button>
          <button
            type="button"
            onClick={() => setIsAnnotating(false)}
            className={cn(
              "px-2.5 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0",
              isBright ? "bg-slate-900 hover:bg-slate-800 text-white" : "bg-white/15 hover:bg-white/25 text-white"
            )}
            title="Done annotating"
          >
            <Check size={14} />
            <span>Done</span>
          </button>
        </div>
      )}

      {/* Sleek Bottom-Right Screen Share Scaling & Annotation Bar */}
      {!isCompact && !isShowingLocalPlaceholder && (
        <div
          data-screenshare-ui="true"
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "absolute bottom-2 sm:bottom-3 right-2 sm:right-3 z-20 flex items-center gap-1 md:backdrop-blur-md px-1.5 py-1 rounded-xl transition-opacity duration-150",
            isBright
              ? "bg-white/95 border border-neutral-200/80 text-slate-800 shadow-xs"
              : "bg-black/65 text-white shadow-lg",
            isAnnotating || zoom > 1 || scaleMode === 'fill'
              ? "opacity-100"
              : "opacity-90 sm:opacity-0 sm:group-hover:opacity-100"
          )}
        >
          {isLocalScreenShare && (
            <button
              type="button"
              onClick={() => {
                setIsAnnotating(false);
                onHideLocalScreenPreview();
              }}
              className={cn(
                "px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap",
                isBright ? "text-slate-700 hover:text-slate-900 hover:bg-stone-100" : "text-white/85 hover:text-white hover:bg-white/15"
              )}
            >
              Hide preview
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsAnnotating((v) => !v)}
            className={cn(
              "px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap",
              isAnnotating
                ? (isBright ? "bg-slate-900 text-white" : "bg-white text-slate-900")
                : (isBright ? "text-slate-700 hover:bg-stone-100" : "text-white/90 hover:bg-white/15")
            )}
            title={isAnnotating ? "Exit annotate mode" : "Annotate shared screen"}
          >
            <Pencil size={12} />
            <span className="hidden sm:inline">Annotate</span>
          </button>

          {hasAnyAnnotations && !isAnnotating && (
            <button
              type="button"
              onClick={() => setShowAnnotations((v) => !v)}
              className={cn(
                "p-1.5 rounded-lg transition-colors cursor-pointer",
                isBright ? "text-slate-700 hover:text-slate-900 hover:bg-stone-100" : "text-white/85 hover:text-white hover:bg-white/15"
              )}
              title={showAnnotations ? "Hide annotations" : "Show annotations"}
            >
              {showAnnotations ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>
          )}

          <div className={cn("w-px h-3.5 mx-0.5", isBright ? "bg-neutral-200" : "bg-white/15")} />

          <button
            type="button"
            onClick={() => setScaleMode((m) => (m === 'fit' ? 'fill' : 'fit'))}
            className={cn(
              "p-1.5 rounded-lg transition-colors cursor-pointer",
              isBright ? "text-slate-700 hover:text-slate-900 hover:bg-stone-100" : "text-white/85 hover:text-white hover:bg-white/15"
            )}
            title={scaleMode === 'fit' ? "Fill stage" : "Fit whole screen"}
          >
            {scaleMode === 'fit' ? <Maximize2 size={13} /> : <Minimize2 size={13} />}
          </button>

          <button
            type="button"
            onClick={() => applyZoom(zoom - 0.25)}
            disabled={zoom <= 1}
            className={cn(
              "p-1.5 rounded-lg disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default",
              isBright ? "text-slate-700 hover:text-slate-900 hover:bg-stone-100" : "text-white/85 hover:text-white hover:bg-white/15"
            )}
            title="Zoom out"
          >
            <ZoomOut size={13} />
          </button>

          <button
            type="button"
            onClick={() => applyZoom(1)}
            className={cn(
              "px-1.5 py-0.5 rounded-lg text-[11px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap",
              isBright ? "text-slate-800 hover:bg-stone-100" : "text-white/90 hover:bg-white/15"
            )}
            title="Reset zoom to 100%"
          >
            {Math.round(zoom * 100)}%
          </button>

          <button
            type="button"
            onClick={() => applyZoom(zoom + 0.25)}
            disabled={zoom >= 3}
            className={cn(
              "p-1.5 rounded-lg disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-default",
              isBright ? "text-slate-700 hover:text-slate-900 hover:bg-stone-100" : "text-white/85 hover:text-white hover:bg-white/15"
            )}
            title="Zoom in"
          >
            <ZoomIn size={13} />
          </button>
        </div>
      )}
    </div>
  );
});
