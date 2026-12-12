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
          fill={isDark ? 'rgba(19, 17, 28, 0.72)' : 'rgba(24, 19, 38, 0.44)'}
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
            "fixed rounded-[16px] pointer-events-none transition-all duration-200 ease-out",
            isDark
              ? "ring-2 ring-[#A982E5] shadow-[0_0_0_4px_rgba(169,130,229,0.16)]"
              : "ring-2 ring-[#5B2E91] shadow-[0_0_0_4px_rgba(91,46,145,0.14)]"
          )}
        />
      )}

      {/* Editorial Forum Onboarding Card */}
      <div
        ref={tooltipRef}
        onClick={(e) => e.stopPropagation()}
        style={{
          top: cardTop,
          left: cardLeft,
          width: cardW,
        }}
        className={cn(
          "fixed z-[262] rounded-[22px] p-5 shadow-[0_24px_48px_-16px_rgba(30,26,43,0.22)] transition-all duration-200 ease-out",
          isDark
            ? "bg-[#1B1626] text-[#F5F2FA] border border-white/12"
            : "bg-white text-[#1E1A2B] border border-[#E6E0F2]"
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
                ? "bg-[#1B1626] border-white/12"
                : "bg-white border-[#E6E0F2]",
              arrowSide === 'top' && "border-t border-l",
              arrowSide === 'bottom' && "border-b border-r",
              arrowSide === 'left' && "border-b border-l",
              arrowSide === 'right' && "border-t border-r"
            )}
          />
        )}

        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <span
              className={cn(
                "inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium tracking-wide",
                isDark
                  ? "bg-white/10 text-[#D4C5EE]"
                  : "bg-[#F5F1FC] text-[#5B2E91]"
              )}
            >
              Step {stepIndex + 1} of {steps.length}
            </span>
            <h4 className="font-serif text-[18px] font-semibold leading-snug tracking-tight">
              {currentStep.title}
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Skip onboarding"
            className={cn(
              "p-1.5 -mr-1.5 -mt-1 rounded-full transition-colors cursor-pointer shrink-0",
              isDark
                ? "text-[#B5AEC4] hover:text-white hover:bg-white/10"
                : "text-[#8E86A0] hover:text-[#1E1A2B] hover:bg-[#F5F1FC]"
            )}
          >
            <X size={15} />
          </button>
        </div>

        <p
          className={cn(
            "mt-2 text-xs sm:text-[13px] leading-relaxed",
            isDark ? "text-[#C9C1D9]" : "text-[#645D75]"
          )}
        >
          {currentStep.description}
        </p>

        {/* Subtle Progress Dots */}
        <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
          {steps.map((s, idx) => (
            <span
              key={s.id}
              className={cn(
                "h-1.5 rounded-full transition-all duration-200",
                idx === stepIndex
                  ? isDark
                    ? "w-5 bg-[#A982E5]"
                    : "w-5 bg-[#5B2E91]"
                  : isDark
                    ? "w-1.5 bg-white/20"
                    : "w-1.5 bg-[#E6E0F2]"
              )}
            />
          ))}
        </div>

        <div className="mt-4 pt-3 border-t border-[#F3EEFC]/80 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate",
              isDark
                ? "text-[#B5AEC4] hover:text-white"
                : "text-[#7E7691] hover:text-[#1E1A2B]"
            )}
          >
            Skip onboarding
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                aria-label="Previous step"
                className={cn(
                  "p-1.5 rounded-full transition-colors cursor-pointer",
                  isDark
                    ? "text-[#C9C1D9] hover:text-white hover:bg-white/10"
                    : "text-[#6B637D] hover:text-[#1E1A2B] hover:bg-[#F5F1FC]"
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
                "inline-flex items-center gap-1 px-4 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-xs",
                isDark
                  ? "bg-[#7D4EC1] hover:bg-[#8E62CE] text-white"
                  : "bg-[#5B2E91] hover:bg-[#4B247A] text-white"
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
