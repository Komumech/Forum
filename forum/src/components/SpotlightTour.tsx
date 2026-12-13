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
    width: 320,
    height: 176,
  });
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const maskIdRef = useRef(`spotlight-mask-${Math.random().toString(36).slice(2, 9)}`);

  const safeIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const currentStep = steps[safeIndex];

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
    const t2 = setTimeout(measure, 300);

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
  }, [isOpen, currentStep, safeIndex, measure]);

  useLayoutEffect(() => {
    if (!isOpen || !tooltipRef.current) return;
    const r = tooltipRef.current.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      setTooltipSize({ width: r.width, height: r.height });
    }
  }, [isOpen, safeIndex, targetRect, viewport.width]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (safeIndex < steps.length - 1) setStepIndex((i) => i + 1);
        else onClose();
      } else if (e.key === 'ArrowLeft' && safeIndex > 0) {
        e.preventDefault();
        setStepIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, safeIndex, steps.length, onClose]);

  if (!isOpen || !currentStep) return null;

  const pad = 6;
  const spot = targetRect
    ? {
        top: Math.max(6, targetRect.top - pad),
        left: Math.max(6, targetRect.left - pad),
        width: Math.min(viewport.width - 12, targetRect.width + pad * 2),
        height: Math.min(viewport.height - 12, targetRect.height + pad * 2),
      }
    : null;

  const edgeGap = 16;
  const gapFromTarget = 16;
  const cardW = Math.min(328, viewport.width - edgeGap * 2);
  const cardH = tooltipSize.height || 176;

  let cardTop = Math.max(edgeGap, (viewport.height - cardH) / 2);
  let cardLeft = Math.max(edgeGap, (viewport.width - cardW) / 2);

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
    } else if (spaceAbove >= cardH + gapFromTarget && spot.top > viewport.height * 0.55) {
      chosen = 'top';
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
    } else if (chosen === 'top') {
      cardTop = Math.max(edgeGap, spot.top - cardH - gapFromTarget);
      cardLeft = Math.max(edgeGap, Math.min(viewport.width - cardW - edgeGap, spotCenterX - cardW / 2));
    } else if (chosen === 'right') {
      cardLeft = Math.min(viewport.width - cardW - edgeGap, spot.left + spot.width + gapFromTarget);
      cardTop = Math.max(edgeGap, Math.min(viewport.height - cardH - edgeGap, spotCenterY - cardH / 2));
    } else {
      cardLeft = Math.max(edgeGap, spot.left - cardW - gapFromTarget);
      cardTop = Math.max(edgeGap, Math.min(viewport.height - cardH - edgeGap, spotCenterY - cardH / 2));
    }
  }

  const isDark = theme === 'dark';
  const isLast = safeIndex === steps.length - 1;

  return (
    <div
      className="fixed inset-0 z-[260] pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-label={currentStep.title}
    >
      {/* Neutral Dimmed Mask with Crisp Spotlight Cutout */}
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
                rx="12"
                ry="12"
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
          fill={isDark ? 'rgba(9, 10, 15, 0.70)' : 'rgba(15, 23, 42, 0.36)'}
          mask={`url(#${maskIdRef.current})`}
        />
      </svg>

      {/* Clean Hairline Spotlight Frame (no glow / purple clutter) */}
      {spot && (
        <div
          style={{
            top: spot.top,
            left: spot.left,
            width: spot.width,
            height: spot.height,
          }}
          className={cn(
            'fixed rounded-[12px] pointer-events-none transition-all duration-150 ease-out',
            isDark
              ? 'ring-1 ring-white/75'
              : 'ring-1 ring-slate-900/25'
          )}
        />
      )}

      {/* Minimalist Guide Card */}
      <div
        ref={tooltipRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          top: cardTop,
          left: cardLeft,
          width: cardW,
        }}
        className={cn(
          'fixed z-[262] rounded-2xl p-6 transition-all duration-150 ease-out',
          isDark
            ? 'bg-[#18181F] text-slate-100 border border-white/12 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.65)]'
            : 'bg-white text-slate-900 border border-neutral-200/80 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.16)]'
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <span
              className={cn(
                'block text-[11px] font-medium tabular-nums',
                isDark ? 'text-slate-400' : 'text-slate-400'
              )}
            >
              {safeIndex + 1} of {steps.length}
            </span>
            <h4
              className={cn(
                'text-[16px] font-semibold tracking-tight leading-snug',
                isDark ? 'text-white' : 'text-slate-900'
              )}
            >
              {currentStep.title}
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className={cn(
              'w-7 h-7 -mr-1 -mt-1 rounded-lg flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0',
              isDark
                ? 'text-slate-400 hover:text-white hover:bg-white/10'
                : 'text-slate-400 hover:text-slate-700 hover:bg-stone-100'
            )}
          >
            <X size={15} />
          </button>
        </div>

        <p
          className={cn(
            'mt-2.5 text-[13px] leading-relaxed',
            isDark ? 'text-slate-300' : 'text-slate-600'
          )}
        >
          {currentStep.description}
        </p>

        <div
          className={cn(
            'mt-5 pt-4 border-t flex items-center justify-between gap-3',
            isDark ? 'border-white/10' : 'border-neutral-200/60'
          )}
        >
          <button
            type="button"
            onClick={onClose}
            className={cn(
              'text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap truncate',
              isDark
                ? 'text-slate-400 hover:text-white'
                : 'text-slate-500 hover:text-slate-900'
            )}
          >
            Skip
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {safeIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous step"
                className={cn(
                  'inline-flex items-center justify-center px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors duration-150 cursor-pointer whitespace-nowrap truncate',
                  isDark
                    ? 'border-white/12 text-slate-200 hover:bg-white/10'
                    : 'border-neutral-200 text-slate-700 hover:border-slate-300 hover:bg-stone-50'
                )}
              >
                <ChevronLeft size={14} className="mr-0.5" />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) onClose();
                else setStepIndex((i) => i + 1);
              }}
              className={cn(
                'inline-flex items-center justify-center gap-1 px-4 py-1.5 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap truncate',
                isDark
                  ? 'bg-emerald-50 text-emerald-900 hover:bg-white'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              )}
            >
              <span>{isLast ? 'Done' : 'Next'}</span>
              {!isLast && <ChevronRight size={13} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
