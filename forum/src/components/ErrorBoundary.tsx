import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertCircle, RefreshCw, MessageSquarePlus, Check } from 'lucide-react';
import {
  extractErrorMessage,
  reportErrorAutomatically,
  submitManualErrorNote,
} from '../utils/autoErrorReport';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorStack: string;
  autoReportStatus: 'idle' | 'sending' | 'sent' | 'failed';
  showFeedbackForm: boolean;
  feedbackText: string;
  isSendingNote: boolean;
  sentNote: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  private lastAutoReportedSignature = '';

  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorStack: '',
      autoReportStatus: 'idle',
      showFeedbackForm: false,
      feedbackText: '',
      isSendingNote: false,
      sentNote: false,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return {
      hasError: true,
      error,
      errorStack: typeof error?.stack === 'string' ? error.stack : '',
      showFeedbackForm: false,
      sentNote: false,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    try {
      console.error('Uncaught error:', error, errorInfo);
      const message = extractErrorMessage(error, 'An unexpected error occurred.');
      const stack = (errorInfo?.componentStack || error?.stack || '').trim().slice(0, 500);
      const signature = `${message}::${stack.slice(0, 120)}`;

      if (this.lastAutoReportedSignature === signature) {
        return;
      }
      this.lastAutoReportedSignature = signature;

      this.setState({ autoReportStatus: 'sending', errorStack: stack });
      void reportErrorAutomatically({
        errorMessage: message,
        source: 'Application Crash',
        roomId: 'app-crash',
        stack,
        ignoreNoise: true,
      })
        .then((ok) => {
          this.setState({ autoReportStatus: ok ? 'sent' : 'failed' });
        })
        .catch(() => {
          this.setState({ autoReportStatus: 'failed' });
        });
    } catch {
      // Never throw inside componentDidCatch
    }
  }

  private getErrorMessage(): string {
    return extractErrorMessage(this.state.error, 'An unexpected error occurred.');
  }

  private handleSendNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (this.state.isSendingNote) return;
    const note = this.state.feedbackText.trim();
    if (!note) {
      this.setState({ showFeedbackForm: false });
      return;
    }

    this.setState({ isSendingNote: true });
    try {
      const ok = await submitManualErrorNote({
        errorMessage: this.getErrorMessage(),
        source: 'Application Crash',
        note,
        stack: this.state.errorStack,
      });
      this.setState({
        sentNote: ok,
        showFeedbackForm: !ok,
        isSendingNote: false,
      });
    } catch {
      this.setState({ isSendingNote: false });
    }
  };

  render() {
    if (this.state.hasError) {
      const errorMessage = this.getErrorMessage();

      return (
        <div className="min-h-screen bg-[#FBFBFA] flex items-center justify-center p-6 text-center">
          <div className="max-w-md w-full bg-white shadow-xl p-8 rounded-2xl space-y-6">
            <div className="w-14 h-14 bg-rose-50 rounded-2xl flex items-center justify-center mx-auto">
              <AlertCircle className="text-rose-600" size={26} />
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-medium text-slate-900 tracking-tight">Something went wrong</h2>
              <p className="text-slate-600 text-xs sm:text-sm leading-relaxed break-words">
                {errorMessage}
              </p>
            </div>

            {this.state.autoReportStatus === 'sent' && (
              <div className="p-3 rounded-xl bg-stone-50 text-slate-700 text-xs flex items-center justify-center gap-2">
                <Check size={14} className="text-emerald-700 shrink-0" />
                <span>Error report sent automatically.</span>
              </div>
            )}

            {this.state.autoReportStatus === 'sending' && (
              <div className="p-3 rounded-xl bg-stone-50 text-slate-500 text-xs">
                Sending automatic error report…
              </div>
            )}

            {this.state.sentNote ? (
              <div className="p-3.5 rounded-xl bg-emerald-50/70 text-emerald-900 text-xs flex items-center justify-center gap-2">
                <Check size={14} className="text-emerald-700 shrink-0" />
                <span>Extra details added — thank you.</span>
              </div>
            ) : this.state.showFeedbackForm ? (
              <form onSubmit={this.handleSendNote} className="space-y-3 text-left">
                <textarea
                  rows={3}
                  value={this.state.feedbackText}
                  onChange={(e) => this.setState({ feedbackText: e.target.value })}
                  placeholder="Optional: what happened right before this error?"
                  className="w-full py-2.5 px-3 bg-stone-50 focus:bg-white rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/40 resize-none transition-colors"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => this.setState({ showFeedbackForm: false })}
                    className="px-3.5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-xs font-medium text-slate-600 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={this.state.isSendingNote}
                    className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    {this.state.isSendingNote ? 'Saving…' : 'Save note'}
                  </button>
                </div>
              </form>
            ) : null}

            <div className="flex flex-col sm:flex-row items-stretch gap-2.5">
              {!this.state.sentNote && !this.state.showFeedbackForm && (
                <button
                  type="button"
                  onClick={() => this.setState({ showFeedbackForm: true })}
                  className="flex-1 flex items-center justify-center gap-2 bg-stone-100 hover:bg-stone-200/70 text-slate-800 font-medium text-xs py-3 px-4 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  <MessageSquarePlus size={15} />
                  <span>Add details</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex-1 flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white font-medium text-xs py-3 px-4 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
              >
                <RefreshCw size={15} />
                <span>Reload App</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
