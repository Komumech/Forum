import * as React from 'react';
import { useEffect, useState, useCallback, useLayoutEffect, useRef } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils';

export interface TourStep {
  id: string;
  title: string;
  description: string;
  selector: string | string[];
  placement?: 'auto' | 'top' | 'bottom' | 'left' | 'right';
}

interface SpotlightTourProps {
  steps: TourStep[];
  isOpen: boolean;
  onClose: () => void;
  theme?: 'light' | 'dark';
}

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleTarget(selector: string | string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const list = Array.isArray(selector) ? selector : [selector];
  for (const sel of list) {
    try {
      const nodes = document.querySelectorAll(sel);
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i] as HTMLElement;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        if (
          rect.width > 4 &&
          rect.height > 4 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          Number(style.opacity || 1) > 0
        ) {
          return el;
        }
      }
    } catch {
      // Ignore malformed selectors
    }
  }
  return null;
}

export default function SpotlightTour({
  steps,
  isOpen,
  onClose,
  theme = 'light',
}: SpotlightTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [tooltipSize, setTooltipSize] = useState<{ width: number; height: number }>({
    width: 304,
    height: 180,
  });
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const maskIdRef = useRef(`spotlight-mask-${Math.random().toString(36).slice(2, 9)}`);

  const currentStep = steps[stepIndex];

  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
    }
  }, [isOpen]);

  const measure = useCallback(() => {
    if (!isOpen || !currentStep) return;
    setViewport({ width: window.innerWidth, height: window.innerHeight });

    const el = findVisibleTarget(currentStep.selector);
    if (!el) {
      setTargetRect(null);
      return;
    }

    const r = el.getBoundingClientRect();
    setTargetRect({
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
    });
  }, [isOpen, currentStep]);

  useLayoutEffect(() => {
    if (!isOpen || !currentStep) return;
    const el = findVisibleTarget(currentStep.selector);
    if (el) {
      try {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      } catch {}
    }

    const frame = requestAnimationFrame(measure);
    const t1 = setTimeout(measure, 120);
    const t2 = setTimeout(measure, 320);

    const handleChange = () => {
      requestAnimationFrame(measure);
    };

    window.addEventListener('resize', handleChange);
    window.addEventListener('scroll', handleChange, true);

    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(handleChange);
      ro.observe(el);
    }

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener('resize', handleChange);
      window.removeEventListener('scroll', handleChange, true);
      ro?.disconnect();
    };
  }, [isOpen, currentStep, stepIndex, measure]);

  useLayoutEffect(() => {
    if (!isOpen || !tooltipRef.current) return;
    const r = tooltipRef.current.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      setTooltipSize({ width: r.width, height: r.height });
    }
  }, [isOpen, stepIndex, targetRect, viewport.width]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (stepIndex < steps.length - 1) setStepIndex((i) => i + 1);
        else onClose();
      } else if (e.key === 'ArrowLeft' && stepIndex > 0) {
        e.preventDefault();
        setStepIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, stepIndex, steps.length, onClose]);

  if (!isOpen || !currentStep) return null;

  const pad = 6;
  const spot = targetRect
    ? {
        top: Math.max(4, targetRect.top - pad),
        left: Math.max(4, targetRect.left - pad),
        width: Math.min(viewport.width - 8, targetRect.width + pad * 2),
        height: Math.min(viewport.height - 8, targetRect.height + pad * 2),
      }
    : null;

  // Smart responsive positioning clamped safely inside mobile/tablet/desktop viewports
  const edgeGap = 12;
  const gapFromTarget = 14;
  const cardW = Math.min(316, viewport.width - edgeGap * 2);
  const cardH = tooltipSize.height || 176;

  let cardTop = Math.max(edgeGap, (viewport.height - cardH) / 2);
  let cardLeft = Math.max(edgeGap, (viewport.width - cardW) / 2);
  let arrowSide: 'top' | 'bottom' | 'left' | 'right' | null = null;
  let arrowOffset = 24;

  if (spot) {
    const spaceAbove = spot.top - edgeGap;
    const spaceBelow = viewport.height - (spot.top + spot.height) - edgeGap;
    const spaceLeft = spot.left - edgeGap;
    const spaceRight = viewport.width - (spot.left + spot.width) - edgeGap;

    const spotCenterX = spot.left + spot.width / 2;
    const spotCenterY = spot.top + spot.height / 2;

    const isNarrow = viewport.width < 640;
    const preferred = currentStep.placement || 'auto';

    let chosen: 'top' | 'bottom' | 'left' | 'right' = 'bottom';

    if (preferred !== 'auto') {
      chosen = preferred;
      if (chosen === 'right' && spaceRight < cardW + gapFromTarget) {
        chosen = spaceBelow >= cardH + gapFromTarget ? 'bottom' : spaceAbove >= cardH + gapFromTarget ? 'top' : 'left';
      } else if (chosen === 'left' && spaceLeft < cardW + gapFromTarget) {
        chosen = spaceBelow >= cardH + gapFromTarget ? 'bottom' : spaceAbove >= cardH + gapFromTarget ? 'top' : 'right';
      } else if (chosen === 'bottom' && spaceBelow < cardH + gapFromTarget) {
        chosen = spaceAbove >= cardH + gapFromTarget ? 'top' : !isNarrow && spaceRight >= cardW + gapFromTarget ? 'right' : 'bottom';
      } else if (chosen === 'top' && spaceAbove < cardH + gapFromTarget) {
        chosen = spaceBelow >= cardH + gapFromTarget ? 'bottom' : !isNarrow && spaceRight >= cardW + gapFromTarget ? 'right' : 'top';
      }
    } else if (!isNarrow && spaceRight >= cardW + gapFromTarget && spot.width < 120) {
      chosen = 'right';
    } else if (!isNarrow && spaceLeft >= cardW + gapFromTarget && spot.width < 120) {
      chosen = 'left';
    } else if (spaceBelow >= cardH + gapFromTarget) {
      chosen = 'bottom';
    } else if (spaceAbove >= cardH + gapFromTarget) {
      chosen = 'top';
    } else if (spaceRight >= cardW + gapFromTarget) {
      chosen = 'right';
    } else if (spaceLeft >= cardW + gapFromTarget) {
      chosen = 'left';
    } else {
      chosen = spaceBelow >= spaceAbove ? 'bottom' : 'top';
    }

    if (chosen === 'bottom') {
      cardTop = Math.min(viewport.height - cardH - edgeGap, spot.top + spot.height + gapFromTarget);
      cardLeft = Math.max(edgeGap, Math.min(viewport.width - cardW - edgeGap, spotCenterX - cardW / 2));
      arrowSide = 'top';
      arrowOffset = Math.max(18, Math.min(cardW - 22, spotCenterX - cardLeft));
    } else if (chosen === 'top') {
      cardTop = Math.max(edgeGap, spot.top - cardH - gapFromTarget);
      cardLeft = Math.max(edgeGap, Math.min(viewport.width - cardW - edgeGap, spotCenterX - cardW / 2));
      arrowSide = 'bottom';
      arrowOffset = Math.max(18, Math.min(cardW - 22, spotCenterX - cardLeft));
    } else if (chosen === 'right') {
      cardLeft = Math.min(viewport.width - cardW - edgeGap, spot.left + spot.width + gapFromTarget);
      cardTop = Math.max(edgeGap, Math.min(viewport.height - cardH - edgeGap, spotCenterY - cardH / 2));
      arrowSide = 'left';
      arrowOffset = Math.max(18, Math.min(cardH - 22, spotCenterY - cardTop));
    } else {
      cardLeft = Math.max(edgeGap, spot.left - cardW - gapFromTarget);
      cardTop = Math.max(edgeGap, Math.min(viewport.height - cardH - edgeGap, spotCenterY - cardH / 2));
      arrowSide = 'right';
      arrowOffset = Math.max(18, Math.min(cardH - 22, spotCenterY - cardTop));
    }
  }

  const isDark = theme === 'dark';
  const isLast = stepIndex === steps.length - 1;

  return (
    <div
      className="fixed inset-0 z-[260] pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-label={currentStep.title}
    >
      {/* Dimmed Mask Overlay with Spotlight Cutout */}
      <svg
        className="fixed inset-0 w-full h-full pointer-events-auto"
        onClick={onClose}
      >
        <defs>
          <mask id={maskIdRef.current}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {spot && (
              <rect
                x={spot.left}
                y={spot.top}
                width={spot.width}
                height={spot.height}
                rx="14"
                ry="14"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill={isDark ? 'rgba(0, 0, 0, 0.68)' : 'rgba(15, 23, 42, 0.52)'}
          mask={`url(#${maskIdRef.current})`}
        />
      </svg>

      {/* Subtle Crisp Spotlight Frame */}
      {spot && (
        <div
          style={{
            top: spot.top,
            left: spot.left,
            width: spot.width,
            height: spot.height,
          }}
          className={cn(
            "fixed rounded-[14px] pointer-events-none transition-all duration-200 ease-out",
            isDark
              ? "ring-2 ring-emerald-400/90 shadow-[0_0_0_1px_rgba(255,255,255,0.12)]"
              : "ring-2 ring-emerald-600/90 shadow-[0_0_0_1px_rgba(255,255,255,0.5)]"
          )}
        />
      )}

      {/* Compact Responsive Tooltip Card */}
      <div
        ref={tooltipRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          top: cardTop,
          left: cardLeft,
          width: cardW,
        }}
        className={cn(
          "fixed z-[262] rounded-2xl p-4 sm:p-4.5 shadow-2xl transition-all duration-200 ease-out",
          isDark
            ? "bg-[#1d1f24] text-white border border-white/12"
            : "bg-white text-slate-900 border border-neutral-200/80"
        )}
      >
        {/* Pointer Arrow */}
        {arrowSide && (
          <div
            style={
              arrowSide === 'top'
                ? { top: -5, left: arrowOffset - 5 }
                : arrowSide === 'bottom'
                  ? { bottom: -5, left: arrowOffset - 5 }
                  : arrowSide === 'left'
                    ? { left: -5, top: arrowOffset - 5 }
                    : { right: -5, top: arrowOffset - 5 }
            }
            className={cn(
              "absolute w-2.5 h-2.5 rotate-45 pointer-events-none",
              isDark
                ? "bg-[#1d1f24] border-white/12"
                : "bg-white border-neutral-200/80",
              arrowSide === 'top' && "border-t border-l",
              arrowSide === 'bottom' && "border-b border-r",
              arrowSide === 'left' && "border-b border-l",
              arrowSide === 'right' && "border-t border-r"
            )}
          />
        )}

        <div className="flex items-start justify-between gap-3">
          <h4 className="text-sm font-semibold leading-snug tracking-tight">
            {currentStep.title}
          </h4>
          <button
            type="button"
            onClick={onClose}
            aria-label="Skip onboarding"
            className={cn(
              "p-1 -mr-1 -mt-1 rounded-lg transition-colors cursor-pointer shrink-0",
              isDark
                ? "text-slate-400 hover:text-white hover:bg-white/10"
                : "text-slate-400 hover:text-slate-700 hover:bg-stone-100"
            )}
          >
            <X size={15} />
          </button>
        </div>

        <p
          className={cn(
            "mt-1.5 text-xs sm:text-[13px] leading-relaxed",
            isDark ? "text-slate-300" : "text-slate-600"
          )}
        >
          {currentStep.description}
        </p>

        <div className="mt-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={cn(
                "text-[11px] font-medium tabular-nums shrink-0",
                isDark ? "text-slate-400" : "text-slate-400"
              )}
            >
              {stepIndex + 1}/{steps.length}
            </span>
            <button
              type="button"
              onClick={onClose}
              className={cn(
                "text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate",
                isDark
                  ? "text-slate-400 hover:text-white"
                  : "text-slate-500 hover:text-slate-900"
              )}
            >
              Skip onboarding
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous step"
                className={cn(
                  "p-1.5 rounded-xl transition-colors cursor-pointer",
                  isDark
                    ? "text-slate-300 hover:text-white hover:bg-white/10"
                    : "text-slate-600 hover:text-slate-900 hover:bg-stone-100"
                )}
              >
                <ChevronLeft size={15} />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) onClose();
                else setStepIndex((i) => i + 1);
              }}
              className={cn(
                "inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap",
                isDark
                  ? "bg-emerald-600 hover:bg-emerald-500 text-white"
                  : "bg-emerald-700 hover:bg-emerald-800 text-white"
              )}
            >
              <span>{isLast ? 'Got it' : 'Next'}</span>
              {!isLast && <ChevronRight size={13} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
