import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Clock, Cpu } from 'lucide-react';
import { cn } from '../lib/utils';
import { LiveAiModelState } from '../hooks/useAiModels';

interface AiModelSelectorProps {
  models: LiveAiModelState[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  theme?: 'light' | 'dark';
  compact?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

export const AiModelSelector: React.FC<AiModelSelectorProps> = ({
  models,
  selectedModel,
  onSelectModel,
  theme = 'light',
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

  const statusDotClass =
    active?.status === 'ready'
      ? 'bg-emerald-600'
      : active?.status === 'cooldown'
        ? 'bg-amber-500'
        : 'bg-neutral-400';

  return (
    <div ref={rootRef} className={cn('relative inline-block text-left', className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={
          active?.disabled && active?.remainingLabel
            ? `${active.label} (${active.status === 'exhausted' ? 'Quota out' : 'Timer'} · ${active.remainingLabel})`
            : `AI Model: ${active?.label}`
        }
        className={cn(
          'inline-flex items-center justify-between gap-2 rounded-xl border transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate max-w-full',
          compact ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 text-xs sm:text-[13px]',
          isDark
            ? 'bg-[#1C1B24] border-white/15 text-slate-200 hover:border-white/30'
            : 'bg-white border-neutral-200/80 text-slate-800 hover:border-slate-400'
        )}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <span className={cn('w-2 h-2 rounded-full shrink-0', statusDotClass)} aria-hidden="true" />
          <Cpu size={13} className={cn('shrink-0', isDark ? 'text-slate-400' : 'text-slate-500')} />
          <span className="font-medium truncate">{active?.label || 'Auto (Smart Backup)'}</span>
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {active && active.id !== 'auto' && (
            <span
              className={cn(
                'text-[11px] font-mono tabular-nums',
                active.disabled
                  ? isDark
                    ? 'text-slate-400'
                    : 'text-slate-500'
                  : isDark
                    ? 'text-emerald-400'
                    : 'text-emerald-700'
              )}
            >
              {active.disabled ? active.remainingLabel : active.providerLabel}
            </span>
          )}
          {active && active.id === 'auto' && active.remainingLabel && (
            <span
              className={cn(
                'text-[11px] font-mono tabular-nums',
                active.disabled
                  ? isDark
                    ? 'text-amber-300'
                    : 'text-amber-700'
                  : isDark
                    ? 'text-emerald-400'
                    : 'text-emerald-700'
              )}
            >
              {active.remainingLabel}
            </span>
          )}
          <ChevronDown
            size={13}
            className={cn(
              'transition-transform duration-150 shrink-0',
              open && 'rotate-180',
              isDark ? 'text-slate-400' : 'text-slate-400'
            )}
          />
        </span>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Choose AI model"
          className={cn(
            'absolute z-50 mt-1.5 w-[290px] sm:w-[320px] rounded-2xl border p-1.5 shadow-lg max-h-[340px] overflow-y-auto custom-scroll',
            align === 'right' ? 'right-0' : 'left-0',
            isDark
              ? 'bg-[#1B1A23] border-white/15 text-slate-100'
              : 'bg-white border-neutral-200/80 text-slate-900'
          )}
        >
          <div
            className={cn(
              'px-2.5 py-1.5 flex items-center justify-between text-[11px] font-medium border-b mb-1',
              isDark ? 'text-slate-400 border-white/10' : 'text-slate-500 border-neutral-100'
            )}
          >
            <span>Select AI Model</span>
            <span>Global Timers Synced</span>
          </div>

          <div className="space-y-1">
            {models.map((m) => {
              const isSelected = m.id === selectedModel;
              const isDisabled = m.disabled;
              const isCooling = m.status === 'cooldown';
              const isExhausted = m.status === 'exhausted';
              const isUnconfigured = m.status === 'unconfigured';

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
                    'w-full text-left px-2.5 py-2 rounded-xl border transition-colors duration-150 flex items-start justify-between gap-2',
                    isDisabled
                      ? isDark
                        ? 'bg-white/[0.03] border-white/5 text-slate-500 opacity-55 cursor-not-allowed'
                        : 'bg-neutral-100/80 border-neutral-200/60 text-slate-400 opacity-60 cursor-not-allowed'
                      : isSelected
                        ? isDark
                          ? 'bg-emerald-950/40 border-emerald-500/40 text-white cursor-pointer'
                          : 'bg-emerald-50/80 border-emerald-200/80 text-slate-900 cursor-pointer'
                        : isDark
                          ? 'bg-transparent border-transparent hover:bg-white/[0.06] hover:border-white/10 text-slate-200 cursor-pointer'
                          : 'bg-transparent border-transparent hover:bg-stone-50 hover:border-neutral-200/70 text-slate-800 cursor-pointer'
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold truncate">{m.label}</span>
                      <span
                        className={cn(
                          'text-[10px] font-medium px-1.5 py-0.5 rounded-md shrink-0',
                          isDisabled
                            ? isDark
                              ? 'bg-white/5 text-slate-500'
                              : 'bg-neutral-200/70 text-slate-500'
                            : isDark
                              ? 'bg-white/10 text-slate-300'
                              : 'bg-stone-100 text-slate-600'
                        )}
                      >
                        {m.providerLabel}
                      </span>
                    </div>
                    <p
                      className={cn(
                        'text-[11px] leading-snug mt-0.5 truncate',
                        isDisabled
                          ? isDark
                            ? 'text-slate-500'
                            : 'text-slate-400'
                          : isDark
                            ? 'text-slate-400'
                            : 'text-slate-500'
                      )}
                    >
                      {isCooling
                        ? `Timer active · ready in ${m.remainingLabel}`
                        : isExhausted
                          ? `Quota limit · resets in ${m.remainingLabel}`
                          : isUnconfigured
                            ? 'API key not added on server'
                            : m.description}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    {isDisabled ? (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-mono tabular-nums whitespace-nowrap',
                          isCooling
                            ? isDark
                              ? 'bg-amber-500/10 text-amber-300'
                              : 'bg-amber-50 text-amber-700 border border-amber-200/70'
                            : isDark
                              ? 'bg-white/5 text-slate-500'
                              : 'bg-neutral-200/70 text-slate-500'
                        )}
                      >
                        <Clock size={10} />
                        <span>{m.remainingLabel || 'Out'}</span>
                      </span>
                    ) : (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium whitespace-nowrap',
                          isDark
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-emerald-50 text-emerald-800 border border-emerald-200/60'
                        )}
                      >
                        {isSelected && <Check size={10} />}
                        <span>{m.id === 'auto' ? m.remainingLabel || 'Ready' : 'Ready'}</span>
                      </span>
                    )}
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
