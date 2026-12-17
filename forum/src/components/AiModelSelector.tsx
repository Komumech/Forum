import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Clock } from 'lucide-react';
import { cn } from '../lib/utils';
import { LiveAiModelState } from '../hooks/useAiModels';

interface AiModelSelectorProps {
  models: LiveAiModelState[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  theme?: 'light' | 'dark';
  variant?: 'default' | 'ghost';
  placement?: 'top' | 'bottom';
  compact?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

export const AiModelSelector: React.FC<AiModelSelectorProps> = ({
  models,
  selectedModel,
  onSelectModel,
  theme = 'light',
  variant = 'default',
  placement = 'bottom',
  compact = false,
  align = 'left',
  className,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const active = models.find((m) => m.id === selectedModel) || models[0];
  const isDark = theme === 'dark';
  const isGhost = variant === 'ghost';

  return (
    <div ref={rootRef} className={cn('relative inline-block text-left', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={
          active?.disabled && active?.remainingLabel
            ? `${active.label} (${active.status === 'exhausted' ? 'Quota reached' : 'Cooldown'} · ${active.remainingLabel})`
            : `Model: ${active?.label || 'Auto'}`
        }
        className={cn(
          'inline-flex items-center justify-between gap-1.5 transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate max-w-full select-none',
          isGhost
            ? cn(
                'h-8 px-2.5 rounded-full text-[13px] font-medium',
                isDark
                  ? 'text-slate-300 hover:bg-white/[0.08] hover:text-white'
                  : 'text-slate-700 hover:bg-stone-100/90 hover:text-slate-900',
                open && (isDark ? 'bg-white/[0.08] text-white' : 'bg-stone-100 text-slate-900')
              )
            : cn(
                'rounded-xl border',
                compact ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-xs',
                isDark
                  ? 'bg-[#181C26] border-white/10 text-slate-200 hover:border-white/20'
                  : 'bg-white border-neutral-200/80 text-slate-700 hover:border-slate-300 hover:text-slate-900'
              )
        )}
      >
        <span className="truncate max-w-[120px] sm:max-w-[150px]">
          {active?.label || 'Auto'}
        </span>

        {active?.disabled && active.remainingLabel && (
          <span className="text-[11px] font-mono tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
            {active.remainingLabel}
          </span>
        )}

        <ChevronDown
          size={14}
          className={cn(
            'transition-transform duration-150 shrink-0',
            isDark ? 'text-slate-400' : 'text-slate-500',
            open && 'rotate-180'
          )}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Select model"
          className={cn(
            'absolute z-50 w-[264px] sm:w-[280px] rounded-2xl border p-1.5 max-h-[290px] overflow-y-auto custom-scroll',
            placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-1.5',
            align === 'right' ? 'right-0' : 'left-0',
            isDark
              ? 'bg-[#181A22] border-white/10 text-slate-100 shadow-2xl'
              : 'bg-white border-neutral-200/80 text-slate-900 shadow-[0_8px_28px_rgba(15,23,42,0.12)]'
          )}
        >
          <div
            className={cn(
              'px-3 py-1.5 text-[11px] font-medium border-b mb-1 flex items-center justify-between',
              isDark ? 'text-slate-400 border-white/10' : 'text-slate-500 border-neutral-100'
            )}
          >
            <span>Model</span>
          </div>

          <div className="space-y-0.5">
            {models.map((m) => {
              const isSelected = m.id === selectedModel;
              const isDisabled = m.disabled;
              const isCooling = m.status === 'cooldown';
              const isExhausted = m.status === 'exhausted';

              return (
                <button
                  key={m.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={isDisabled}
                  onClick={() => {
                    if (isDisabled) return;
                    onSelectModel(m.id);
                    setOpen(false);
                  }}
                  className={cn(
                    'w-full text-left px-3 py-2 rounded-xl transition-colors duration-150 flex items-center justify-between gap-2.5',
                    isDisabled
                      ? isDark
                        ? 'opacity-40 cursor-not-allowed text-slate-500'
                        : 'opacity-45 cursor-not-allowed text-slate-400'
                      : isSelected
                        ? isDark
                          ? 'bg-white/[0.08] text-white font-medium cursor-pointer'
                          : 'bg-[#F5F1FC] text-[#5B2E91] font-medium cursor-pointer'
                        : isDark
                          ? 'hover:bg-white/[0.06] text-slate-300 cursor-pointer'
                          : 'hover:bg-stone-50 text-slate-700 hover:text-slate-900 cursor-pointer'
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] truncate">{m.label}</span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {m.providerLabel}
                      </span>
                    </div>
                    {m.description && (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate leading-tight mt-0.5">
                        {isCooling
                          ? `Ready in ${m.remainingLabel}`
                          : isExhausted
                            ? `Resets in ${m.remainingLabel}`
                            : m.description}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 flex items-center gap-1 text-[11px]">
                    {isDisabled ? (
                      <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-mono text-[10px] tabular-nums">
                        <Clock size={10} />
                        <span>{m.remainingLabel || 'wait'}</span>
                      </span>
                    ) : isSelected ? (
                      <Check size={15} className={isDark ? 'text-white' : 'text-[#5B2E91]'} />
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
