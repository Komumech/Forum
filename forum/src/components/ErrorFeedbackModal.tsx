import React, { useEffect, useState } from 'react';
import { X, Check, AlertCircle, MessageSquarePlus } from 'lucide-react';
import { reportErrorAutomatically, submitManualErrorNote } from '../utils/autoErrorReport';

export interface ErrorFeedbackDetail {
  errorMessage: string;
  source?: string;
}

const ERROR_FEEDBACK_EVENT = 'forum-open-error-feedback';

export function triggerErrorFeedback(errorMessage: string, source?: string): void {
  if (typeof window === 'undefined') return;
  try {
    void reportErrorAutomatically({ errorMessage, source });
    window.dispatchEvent(
      new CustomEvent<ErrorFeedbackDetail>(ERROR_FEEDBACK_EVENT, {
        detail: { errorMessage, source },
      })
    );
  } catch {
    // never crash caller UI
  }
}

export function SendErrorFeedbackButton({
  errorMessage,
  source,
  className = '',
  variant = 'light',
}: {
  errorMessage: string;
  source?: string;
  className?: string;
  variant?: 'light' | 'dark';
}) {
  const [autoReported, setAutoReported] = useState(false);

  useEffect(() => {
    let active = true;
    const msg = errorMessage?.trim();
    if (!msg) return;
    void reportErrorAutomatically({ errorMessage: msg, source }).then((ok) => {
      if (active && ok) setAutoReported(true);
    });
    return () => {
      active = false;
    };
  }, [errorMessage, source]);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        triggerErrorFeedback(errorMessage, source);
      }}
      className={
        variant === 'dark'
          ? `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${className}`
          : `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/90 hover:bg-white text-rose-800 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-2xs ${className}`
      }
    >
      {autoReported ? <Check size={12} className="text-emerald-600 shrink-0" /> : <MessageSquarePlus size={12} />}
      <span>{autoReported ? 'Reported · Add note' : 'Add note'}</span>
    </button>
  );
}

export function ErrorFeedbackModal() {
  const [detail, setDetail] = useState<ErrorFeedbackDetail | null>(null);
  const [comment, setComment] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [sentSuccess, setSentSuccess] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const handler = (ev: Event) => {
      const custom = ev as CustomEvent<ErrorFeedbackDetail>;
      if (!custom.detail) return;
      setDetail(custom.detail);
      setComment('');
      setSentSuccess(false);
      setSubmitError(null);
    };
    window.addEventListener(ERROR_FEEDBACK_EVENT, handler);
    return () => window.removeEventListener(ERROR_FEEDBACK_EVENT, handler);
  }, []);

  if (!detail) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSending) return;
    setIsSending(true);
    setSubmitError(null);
    try {
      const ok = await submitManualErrorNote({
        errorMessage: detail.errorMessage,
        source: detail.source,
        note: comment,
      });
      if (ok) {
        setSentSuccess(true);
        setTimeout(() => {
          setDetail(null);
          setSentSuccess(false);
        }, 1400);
      } else {
        setSubmitError('Could not save your note right now. Please check your connection.');
      }
    } catch {
      setSubmitError('Could not save your note right now. Please check your connection.');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[500] bg-slate-900/35 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setDetail(null)}
    >
      <div
        className="w-full max-w-md bg-white rounded-[24px] border border-[#EAE5F3] shadow-2xl p-6 sm:p-7 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900 tracking-tight">
              Issue reported automatically
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              We already logged this error. Optionally add what you were doing when it happened.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDetail(null)}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-rose-50/70 text-xs text-rose-800 space-y-1">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertCircle size={13} className="shrink-0" />
            <span>{detail.source ? `Error in ${detail.source}` : 'Error details'}</span>
          </div>
          <p className="text-[11px] text-rose-700 break-words leading-relaxed">
            {detail.errorMessage}
          </p>
        </div>

        {sentSuccess ? (
          <div className="p-4 rounded-2xl bg-[#FAF8FD] text-slate-800 text-xs flex items-center gap-2.5">
            <div className="w-6 h-6 rounded-full bg-[#5B2E91] text-white flex items-center justify-center shrink-0">
              <Check size={13} />
            </div>
            <span className="font-medium">Details saved — thank you.</span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="error-feedback-notes" className="text-xs font-medium text-slate-700 block">
                Extra context (optional)
              </label>
              <textarea
                id="error-feedback-notes"
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Add any extra context..."
                className="w-full py-3 px-3.5 bg-[#FAF8FD] focus:bg-white rounded-xl border border-[#EAE5F3] text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/25 resize-none transition-colors"
              />
            </div>

            {submitError && (
              <p className="text-xs text-rose-600">{submitError}</p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="px-4 py-2.5 rounded-full bg-[#F5F1FC] hover:bg-[#EFEAF9] text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={isSending || !comment.trim()}
                className="px-5 py-2.5 rounded-full bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {isSending ? 'Saving…' : 'Save note'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
