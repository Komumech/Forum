import React, { useState } from 'react';
import {
  Download,
  Smartphone,
  Share,
  PlusSquare,
  CheckCircle2,
  X,
  ExternalLink,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { cn } from '../lib/utils';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card' | 'icon';
  theme?: 'dark' | 'light';
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  theme = 'dark',
  className,
}) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  const handleAction = async () => {
    if (isInIframe && !isInstallable) {
      window.open(window.location.href, '_blank', 'noopener,noreferrer');
      return;
    }
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'unavailable') {
        setShowGuideModal(true);
      }
      return;
    }
    setShowGuideModal(true);
  };

  if (variant === 'icon') {
    if (isInstalled) {
      return (
        <span
          title="Installed on this device"
          className={cn(
            'inline-flex items-center justify-center w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400',
            className
          )}
        >
          <CheckCircle2 size={17} />
        </span>
      );
    }

    return (
      <>
        <button
          type="button"
          onClick={() => void handleAction()}
          aria-label={isInIframe ? 'Open standalone tab to install' : 'Install Forum Admin Alarm'}
          title={
            isInstallable
              ? 'Install Forum Admin Alarm App'
              : isInIframe
                ? 'Open in browser tab to install'
                : 'Install Admin Alarm App'
          }
          className={cn(
            'inline-flex items-center justify-center w-10 h-10 rounded-xl transition-colors cursor-pointer shrink-0',
            theme === 'dark'
              ? isInstallable
                ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                : 'bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
              : 'bg-stone-100 text-slate-800 hover:bg-stone-200',
            className
          )}
        >
          {isInIframe && !isInstallable ? <ExternalLink size={16} /> : <Download size={16} />}
        </button>
        {showGuideModal && (
          <InstallGuideSheet
            isIOS={isIOS}
            isInIframe={isInIframe}
            onClose={() => setShowGuideModal(false)}
          />
        )}
      </>
    );
  }

  if (variant === 'header') {
    if (isInstalled) return null;
    return (
      <>
        <button
          type="button"
          onClick={() => void handleAction()}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-xl px-3.5 min-h-[40px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate',
            theme === 'dark'
              ? isInstallable
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-white/[0.07] hover:bg-white/[0.12] text-slate-200'
              : 'border border-[#DCD3ED] bg-[#F5F1FC] hover:bg-[#EFEAF9] text-[#5B2E91]',
            className
          )}
          title="Install Forum Admin Alarm app on this device"
        >
          {isInIframe && !isInstallable ? (
            <ExternalLink size={13} className="shrink-0" />
          ) : (
            <Download size={13} className="shrink-0" />
          )}
          <span>{isInIframe && !isInstallable ? 'Open Tab to Install' : 'Install App'}</span>
        </button>
        {showGuideModal && (
          <InstallGuideSheet
            isIOS={isIOS}
            isInIframe={isInIframe}
            onClose={() => setShowGuideModal(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <div className={cn('flex flex-wrap items-center justify-between gap-3', className)}>
        {isInstalled ? (
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium whitespace-nowrap',
              theme === 'dark'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                : 'border border-emerald-200/80 bg-emerald-50/80 text-emerald-800'
            )}
          >
            <CheckCircle2 size={14} className="shrink-0" />
            <span>Installed on device</span>
          </span>
        ) : isInstallable ? (
          <button
            type="button"
            onClick={() => void handleAction()}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 min-h-[42px] text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download size={14} className="shrink-0" />
            <span>Install App</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleAction()}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-4 min-h-[42px] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              theme === 'dark'
                ? 'bg-white/[0.08] hover:bg-white/[0.14] text-slate-100 border border-white/[0.08]'
                : 'border border-[#DCD3ED] bg-white hover:bg-[#FAF8FD] text-[#1E1A2B]'
            )}
          >
            {isInIframe ? (
              <ExternalLink size={14} className="shrink-0 text-emerald-400" />
            ) : (
              <Smartphone size={14} className="shrink-0 text-emerald-400" />
            )}
            <span>
              {isInIframe
                ? 'Open Browser Tab to Install'
                : isIOS
                  ? 'Install on iPhone'
                  : 'Install App'}
            </span>
          </button>
        )}
      </div>

      {showGuideModal && (
        <InstallGuideSheet
          isIOS={isIOS}
          isInIframe={isInIframe}
          onClose={() => setShowGuideModal(false)}
        />
      )}
    </>
  );
};

export function InstallGuideSheet({
  isIOS,
  isInIframe,
  theme = 'light',
  onClose,
}: {
  isIOS: boolean;
  isInIframe?: boolean;
  theme?: 'dark' | 'light';
  onClose: () => void;
}) {
  const isDark = theme === 'dark';

  return (
    <div
      className="fixed inset-0 z-[210] flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-sm p-0 sm:p-6"
      onClick={onClose}
    >
      <div
        className={cn(
          'w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border p-6 sm:p-7 space-y-5 shadow-2xl',
          isDark
            ? 'bg-[#141720] text-slate-100 border-white/[0.08]'
            : 'bg-white text-slate-900 border-neutral-200/80'
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={cn(
            'w-10 h-1 rounded-full mx-auto sm:hidden',
            isDark ? 'bg-white/15' : 'bg-neutral-300'
          )}
        />
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-medium tracking-tight">
              {isIOS ? 'Install on iPhone / iPad' : 'Install Forum Admin Alarm'}
            </h3>
            <p className={cn('text-xs mt-1', isDark ? 'text-slate-400' : 'text-slate-500')}>
              Runs as a standalone alarm app on your phone and laptop.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install guide"
            className={cn(
              'w-9 h-9 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0',
              isDark
                ? 'text-slate-400 hover:text-white hover:bg-white/[0.08]'
                : 'text-slate-500 hover:text-slate-900 hover:bg-stone-100'
            )}
          >
            <X size={16} />
          </button>
        </div>

        {isInIframe && (
          <div
            className={cn(
              'rounded-xl border p-3.5 space-y-2.5',
              isDark
                ? 'bg-amber-500/10 border-amber-500/20 text-amber-200'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            )}
          >
            <p className="text-xs leading-relaxed">
              Browsers only show the native install prompt when this page is open in its own tab rather than an embedded preview frame.
            </p>
            <button
              type="button"
              onClick={() => window.open(window.location.href, '_blank', 'noopener,noreferrer')}
              className="inline-flex items-center gap-1.5 px-3.5 min-h-[38px] rounded-xl bg-[#5B2E91] hover:bg-[#4A2377] text-white text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <ExternalLink size={13} />
              <span>Open /stats in Own Tab</span>
            </button>
          </div>
        )}

        {isIOS ? (
          <ol className={cn('space-y-3 text-sm', isDark ? 'text-slate-300' : 'text-slate-700')}>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#F5F1FC] text-[#5B2E91] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>
                Open <strong>/stats</strong> in <strong>Safari</strong> and tap{' '}
                <strong className="inline-flex items-center gap-1">
                  Share <Share size={13} />
                </strong>
                .
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#F5F1FC] text-[#5B2E91] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span>
                Tap{' '}
                <strong className="inline-flex items-center gap-1">
                  Add to Home Screen <PlusSquare size={13} />
                </strong>
                .
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#F5F1FC] text-[#5B2E91] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <span>
                Launch <strong>Forum Alarm</strong> from your home screen and turn on{' '}
                <strong>Background Push</strong>.
              </span>
            </li>
          </ol>
        ) : (
          <ol className={cn('space-y-3 text-sm', isDark ? 'text-slate-300' : 'text-slate-700')}>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#F5F1FC] text-[#5B2E91] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>
                Open <strong>/stats</strong> directly in Chrome or Edge on desktop or Android.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#F5F1FC] text-[#5B2E91] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span>
                Click the <strong>Install</strong> icon in the address bar or open browser menu (<strong>⋮</strong>) → <strong>Install Forum Admin Alarm</strong>.
              </span>
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={onClose}
          className={cn(
            'w-full min-h-[44px] rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
            isDark
              ? 'bg-white/[0.1] hover:bg-white/[0.16] text-white'
              : 'bg-slate-900 hover:bg-slate-800 text-white'
          )}
        >
          Done
        </button>
      </div>
    </div>
  );
}
