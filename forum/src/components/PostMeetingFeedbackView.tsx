import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Star,
  Check,
  ArrowRight,
  Radio,
  Disc,
  FileText,
  Languages,
  CheckSquare,
  BarChart3,
  Copy,
  Download,
  Loader2,
  Layers,
} from 'lucide-react';
import { collection, addDoc, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, komuDb, komuAuth } from '../firebase';
import { cn } from '../lib/utils';

interface PostMeetingFeedbackViewProps {
  roomId: string;
  sessionSid?: string;
  meetingTitle?: string;
  user: any;
  transcriptSnapshot?: string;
  participants?: string[];
  initialAiSummary?: string;
  onLogin: () => Promise<void> | void;
  onDone: () => void;
}

interface ParsedCanvasDraft {
  columnId: 'ideas' | 'todo' | 'decisions';
  title: string;
  description: string | null;
  tag: string;
}

function cleanMarkdownInline(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAiNotesToCanvasCards(markdown: string, meetingLabel: string): ParsedCanvasDraft[] {
  const drafts: ParsedCanvasDraft[] = [];
  const seenTitles = new Set<string>();
  const lines = String(markdown || '').split('\n');
  let section: 'none' | 'overview' | 'decisions' | 'tasks' | 'other' = 'none';
  const overviewBuffer: string[] = [];

  const pushCard = (columnId: ParsedCanvasDraft['columnId'], rawText: string, tag: string) => {
    const cleaned = cleanMarkdownInline(rawText);
    if (!cleaned || cleaned.length < 3) return;
    const key = `${columnId}:${cleaned.toLowerCase()}`;
    if (seenTitles.has(key)) return;
    seenTitles.add(key);

    const title = cleaned.length > 140 ? `${cleaned.slice(0, 137).trim()}...` : cleaned;
    const description = cleaned.length > 140 ? cleaned.slice(0, 1900) : null;
    drafts.push({ columnId, title: title.slice(0, 300), description, tag });
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#{1,3}\s+/i.test(line)) {
      const heading = line.replace(/^#{1,3}\s+/, '').toLowerCase();
      if (/overview|summary/.test(heading)) section = 'overview';
      else if (/decision/.test(heading) && !/next steps|action/.test(heading)) section = 'decisions';
      else if (/action|task|next steps|deliverable|to[\s-]?do/.test(heading)) section = 'tasks';
      else section = 'other';
      continue;
    }

    if (/^[-*]\s*\[[ xX]?\]\s+/.test(line)) {
      pushCard('todo', line.replace(/^[-*]\s*\[[ xX]?\]\s+/, ''), 'Task');
      continue;
    }

    if (/^([-*]|\d+\.)\s+/.test(line)) {
      const bulletText = line.replace(/^([-*]|\d+\.)\s+/, '');
      if (section === 'decisions') {
        pushCard('decisions', bulletText, 'Decision');
      } else if (section === 'tasks') {
        pushCard('todo', bulletText, 'Task');
      } else if (section === 'overview') {
        overviewBuffer.push(cleanMarkdownInline(bulletText));
      }
      continue;
    }

    if (section === 'overview' && !line.startsWith('**Date**') && !line.startsWith('**Attendees**')) {
      overviewBuffer.push(cleanMarkdownInline(line));
    }
  }

  if (overviewBuffer.length > 0) {
    const overviewText = overviewBuffer.join(' ').trim();
    if (overviewText) {
      drafts.unshift({
        columnId: 'ideas',
        title: `Summary: ${meetingLabel}`.slice(0, 300),
        description: overviewText.slice(0, 1950),
        tag: 'AI Summary',
      });
    }
  } else if (drafts.length === 0 && markdown.trim()) {
    const stripped = cleanMarkdownInline(markdown).slice(0, 1950);
    if (stripped) {
      drafts.push({
        columnId: 'ideas',
        title: `Summary: ${meetingLabel}`.slice(0, 300),
        description: stripped,
        tag: 'AI Summary',
      });
    }
  }

  return drafts.slice(0, 14);
}

const FORUM_FEATURES = [
  {
    icon: Radio,
    title: 'Live Streaming',
    desc: 'Broadcast straight to YouTube, Twitch, or OBS clean feeds.',
  },
  {
    icon: Disc,
    title: 'HD Recording',
    desc: 'Capture full video and audio with active speaker switching.',
  },
  {
    icon: FileText,
    title: 'Presentations & Docs',
    desc: 'Share multi-page PDFs, slides, and stage templates cleanly.',
  },
  {
    icon: Languages,
    title: 'Live Transcripts',
    desc: 'Always-on speaker-attributed transcripts saved cleanly in one file.',
  },
  {
    icon: CheckSquare,
    title: 'Meeting Summary',
    desc: 'End-of-meeting overview of key points, decisions, and action items.',
  },
];

export default function PostMeetingFeedbackView({
  roomId,
  sessionSid = '',
  meetingTitle,
  user,
  transcriptSnapshot = '',
  participants = [],
  initialAiSummary = '',
  onLogin,
  onDone,
}: PostMeetingFeedbackViewProps) {
  const navigate = useNavigate();
  const isAdmin =
    user?.email === 'komumech@gmail.com' || user?.email === 'komumechupdates@gmail.com';
  const [rating, setRating] = useState<number>(0);
  const [hoveredRating, setHoveredRating] = useState<number>(0);
  const [comment, setComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [summaryText, setSummaryText] = useState(initialAiSummary);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [aiPausedUntil, setAiPausedUntil] = useState<number>(0);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [savedSummaryToNotes, setSavedSummaryToNotes] = useState(false);
  const [savedCanvasCount, setSavedCanvasCount] = useState(0);

  const activeStar = hoveredRating || rating;
  const isLowRating = rating > 0 && rating < 3;
  const isHighRating = rating >= 3;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rating < 1 || isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const displayName =
        user?.displayName ||
        (typeof window !== 'undefined' ? localStorage.getItem('forum_guest_username') : null) ||
        'Guest Participant';

      await addDoc(collection(db, 'meetingFeedback'), {
        category: 'meeting_rating',
        roomId: roomId || 'unknown',
        ...(sessionSid ? { sessionSid } : {}),
        meetingTitle: meetingTitle || `Meeting ${roomId || ''}`.trim(),
        rating,
        comment: comment.trim(),
        userId: user?.uid || 'guest',
        userName: displayName,
        userEmail: user?.email || '',
        isGuest: !user,
        createdAt: serverTimestamp(),
        createdAtMs: Date.now(),
      });
      setIsSubmitted(true);
    } catch (err: any) {
      console.error('[PostMeetingFeedback] Submit error:', err);
      setErrorMsg('Could not save your rating right now. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const syncSummaryCardsToCanvas = async (markdown: string) => {
    const label = (meetingTitle || `Meeting ${roomId || 'Session'}`).trim();
    const drafts = parseAiNotesToCanvasCards(markdown, label);
    if (drafts.length === 0) return 0;

    const authorName = (
      user?.displayName ||
      auth.currentUser?.displayName ||
      'Forum AI'
    ).slice(0, 120);

    const personalUid = auth.currentUser?.uid || user?.uid;
    const isValidRoomId = /^[a-zA-Z0-9_.\-]+$/.test(roomId || '') && (roomId?.length || 0) <= 128;

    let addedCount = 0;
    const writes: Promise<any>[] = [];

    drafts.forEach((draft) => {
      const cardPayload = {
        columnId: draft.columnId,
        title: draft.title,
        description: draft.description,
        tag: draft.tag.slice(0, 60),
        authorName,
        createdAt: serverTimestamp(),
      };

      if (personalUid) {
        writes.push(
          addDoc(collection(db, `users/${personalUid}/canvas`), cardPayload).then(() => {
            addedCount += 1;
          })
        );
      }
      if (isValidRoomId) {
        writes.push(
          addDoc(collection(db, `rooms/${roomId}/canvas`), cardPayload).then(() => {
            if (!personalUid) addedCount += 1;
          })
        );
      }
    });

    await Promise.allSettled(writes);
    return addedCount;
  };

  const handleGenerateEndSummary = async (formatType: 'summary' | 'action_items' | 'full_notes' = 'full_notes') => {
    if (isGeneratingSummary || Date.now() < aiPausedUntil) return;
    setIsGeneratingSummary(true);
    try {
      const sourceText = (
        transcriptSnapshot.trim() ||
        `Meeting "${meetingTitle || roomId}" wrapped up with participants: ${participants.join(', ') || 'Attendees'}.`
      ).slice(-28000);

      const payload = JSON.stringify({
        transcript: sourceText,
        meetingTitle: meetingTitle || `Meeting ${roomId}`,
        participants,
        formatType,
      });

      let res: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          res = await fetch('/api/ai/meeting-notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });
          if (res.ok || (res.status !== 502 && res.status !== 503 && res.status !== 504)) {
            break;
          }
        } catch {
          // Silently handle retry without surfacing API error popups
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }

      if (!res || !res.ok) {
        setAiPausedUntil(Date.now() + 90_000);
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (data?.status === 'paused') {
        const pauseMs = typeof data?.retryAfterMs === 'number' ? data.retryAfterMs : 90_000;
        setAiPausedUntil(Date.now() + Math.max(30_000, pauseMs));
        return;
      }
      const result = data.summary || data.notes || data.result || '';
      if (!result) {
        setAiPausedUntil(Date.now() + 45_000);
        return;
      }

      setSummaryText(result);
      try {
        if (roomId) localStorage.setItem(`forum_guest_ai_summary_${roomId}`, result);
      } catch {}

      const activeUid = komuAuth.currentUser?.uid || user?.uid;
      if (activeUid && roomId) {
        const safeRoomKey = roomId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
        const summaryDocId = `summary_${activeUid}_${safeRoomKey}`;
        await setDoc(
          doc(komuDb, 'notes', summaryDocId),
          {
            uid: activeUid,
            title: `Meeting Summary: ${meetingTitle || roomId}`,
            body: result,
            type: 'summary',
            roomId,
            isArchive: false,
            isTrash: false,
            updatedAt: serverTimestamp(),
            color: '#ffffff',
          },
          { merge: true }
        );
        setSavedSummaryToNotes(true);
      }

      const canvasAdded = await syncSummaryCardsToCanvas(result);
      if (canvasAdded > 0) {
        setSavedCanvasCount(canvasAdded);
      }
    } catch (err: any) {
      console.warn('[PostMeetingFeedbackView] Summary paused:', err?.message || err);
      setAiPausedUntil(Date.now() + 90_000);
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#FBFBFA] text-slate-900 flex flex-col justify-between px-4 py-5 sm:px-8 sm:py-8 md:p-12 overflow-y-auto">
      {/* Minimal Header */}
      <header className="w-full max-w-3xl mx-auto flex items-center justify-between gap-4">
        <div className="inline-flex items-center gap-2.5">
          <img src="/forum-logo.png" alt="Komu" className="w-6 h-6 rounded-md object-contain" />
          <span className="text-sm font-semibold text-slate-900 tracking-tight">Komu</span>
        </div>

        <button
          type="button"
          onClick={onDone}
          className="px-3.5 py-2 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
        >
          {user ? 'Back to Dashboard' : 'Return Home'}
        </button>
      </header>

      {/* Main Content */}
      <main className="w-full max-w-2xl mx-auto my-6 sm:my-10 space-y-5 sm:space-y-6">
        <section className="bg-white rounded-2xl shadow-sm p-5 sm:p-8 space-y-6">
          <div className="space-y-1.5">
            <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400 truncate">
              {meetingTitle || `Room ${roomId}`}
            </p>
            <h1 className="text-xl sm:text-2xl font-medium tracking-tight text-slate-900">
              {isSubmitted ? 'Thank you for rating this session' : 'How was your meeting?'}
            </h1>
            <p className="text-sm text-slate-500 leading-relaxed">
              {isSubmitted
                ? 'Generate your AI summary & tasks and sync them straight to your Canvas board.'
                : 'Rate the audio, video, and call reliability.'}
            </p>
          </div>

          {!isSubmitted ? (
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* 1-5 Star Selector */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 sm:justify-start" role="radiogroup" aria-label="Meeting rating">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    {[1, 2, 3, 4, 5].map((starVal) => {
                      const filled = starVal <= activeStar;
                      return (
                        <button
                          key={starVal}
                          type="button"
                          role="radio"
                          aria-checked={rating === starVal}
                          aria-label={`${starVal} ${starVal === 1 ? 'star' : 'stars'}`}
                          onMouseEnter={() => setHoveredRating(starVal)}
                          onMouseLeave={() => setHoveredRating(0)}
                          onClick={() => setRating(starVal)}
                          className={cn(
                            'w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                            filled
                              ? 'bg-stone-200/80 text-slate-900'
                              : 'bg-stone-50 text-slate-300 hover:bg-stone-100 hover:text-slate-500'
                          )}
                        >
                          <Star
                            size={18}
                            className={cn(filled ? 'fill-slate-900 text-slate-900' : 'text-current')}
                          />
                        </button>
                      );
                    })}
                  </div>
                  {rating > 0 && (
                    <span className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap shrink-0 sm:ml-2">
                      {rating}/5
                    </span>
                  )}
                </div>

                {isLowRating && (
                  <div className="pt-1 space-y-0.5 text-sm">
                    <p className="font-medium text-slate-900">We&apos;ll do better next time.</p>
                    <p className="text-xs text-slate-500">
                      Let us know what felt off — audio, connection, controls, or layout.
                    </p>
                  </div>
                )}

                {isHighRating && (
                  <div className="pt-1 space-y-0.5 text-sm">
                    <p className="font-medium text-slate-900">
                      {rating === 5
                        ? 'Glad everything ran smoothly — thank you!'
                        : rating === 4
                          ? 'Glad you had a great session — thanks for the rating.'
                          : 'Thanks for sharing — tell us what we can improve to make it a 5.'}
                    </p>
                    <p className="text-xs text-slate-500">
                      Optional feedback helps shape upcoming releases.
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="post-meeting-feedback-text" className="text-xs font-medium text-slate-700 block">
                  {isLowRating ? 'What could we improve?' : 'Share quick feedback (optional)'}
                </label>
                <textarea
                  id="post-meeting-feedback-text"
                  rows={3}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder={
                    isLowRating
                      ? 'Share what interrupted your call...'
                      : 'Tell us what stood out or what feature you want next...'
                  }
                  className="w-full py-3 px-3.5 bg-stone-50 focus:bg-white rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900/20 resize-none transition-colors"
                />
              </div>

              {errorMsg && (
                <div className="pt-1">
                  <p className="text-xs text-rose-700">{errorMsg}</p>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={onDone}
                  className="px-3.5 py-2.5 rounded-xl text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Skip for now
                </button>

                <button
                  type="submit"
                  disabled={rating < 1 || isSubmitting}
                  className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
                >
                  {isSubmitting ? 'Saving…' : 'Submit Feedback'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-5 pt-1">
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center gap-2 text-slate-900">
                  <Check size={16} className="text-emerald-700 shrink-0" />
                  <p className="text-sm font-medium text-slate-900">
                    Rated <span className="whitespace-nowrap font-mono tabular-nums">{rating}/5</span>{' '}
                    <span className="text-slate-500 font-normal">
                      {isLowRating ? "— We'll do better next time." : '— Feedback saved.'}
                    </span>
                  </p>
                </div>
                {comment.trim() && (
                  <p className="text-xs text-slate-500 pl-6 break-words">“{comment.trim()}”</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 pt-1">
                {Date.now() >= aiPausedUntil && (
                  <button
                    type="button"
                    disabled={isGeneratingSummary}
                    onClick={() => void handleGenerateEndSummary('full_notes')}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
                  >
                    {isGeneratingSummary ? <Loader2 size={14} className="animate-spin" /> : <Layers size={15} />}
                    <span>
                      {isGeneratingSummary
                        ? 'Generating Summary & Tasks…'
                        : savedCanvasCount > 0
                          ? 'Regenerate AI Summary & Tasks'
                          : 'Generate AI Summary & Tasks'}
                    </span>
                  </button>
                )}
                {savedCanvasCount > 0 && user && (
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard?tab=canvas')}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200/70 hover:bg-emerald-100/70 text-xs sm:text-sm font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Layers size={14} />
                    <span>Open Canvas ({savedCanvasCount})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDone}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-slate-800 text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap text-center"
                >
                  {user ? 'Go to Dashboard' : 'Back to Home'}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => navigate('/feedback')}
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-slate-700 text-xs sm:text-sm font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <BarChart3 size={15} />
                    <span>View Feedback &amp; Stats</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* End-of-Meeting Summary & Canvas Card */}
        <section className="bg-white rounded-2xl shadow-sm p-5 sm:p-8 space-y-5">
          <div className="space-y-1.5">
            <h2 className="text-base sm:text-lg font-medium text-slate-900 tracking-tight">
              AI Meeting Summary &amp; Canvas Tasks
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
              Generate a structured recap and automatically add decisions and follow-up tasks directly to your Canvas board.
            </p>
          </div>

          {Date.now() >= aiPausedUntil && (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2.5">
              <button
                type="button"
                disabled={isGeneratingSummary}
                onClick={() => void handleGenerateEndSummary('full_notes')}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                {isGeneratingSummary && <Loader2 size={13} className="animate-spin" />}
                <span>{summaryText ? 'Regenerate & Sync Canvas' : 'Generate Summary & Tasks'}</span>
              </button>
              <button
                type="button"
                disabled={isGeneratingSummary}
                onClick={() => void handleGenerateEndSummary('action_items')}
                className="px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-slate-700 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 inline-flex items-center justify-center whitespace-nowrap"
              >
                Extract Tasks Only
              </button>
              {savedCanvasCount > 0 && user && (
                <button
                  type="button"
                  onClick={() => navigate('/dashboard?tab=canvas')}
                  className="col-span-2 sm:col-span-1 px-4 py-2.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200/70 hover:bg-emerald-100/70 text-xs font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Layers size={13} />
                  <span>View in Canvas</span>
                </button>
              )}
            </div>
          )}

          {summaryText && (
            <div className="space-y-3 pt-3">
              <textarea
                rows={8}
                value={summaryText}
                onChange={(e) => setSummaryText(e.target.value)}
                className="w-full p-3.5 rounded-xl bg-stone-50 focus:bg-white text-xs sm:text-sm text-slate-800 leading-relaxed resize-y focus:outline-none focus:ring-1 focus:ring-slate-900/20 transition-colors"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-500">
                  {savedCanvasCount > 0
                    ? `Added ${savedCanvasCount} card${savedCanvasCount === 1 ? '' : 's'} to Canvas${savedSummaryToNotes ? ' & Notes' : ''}`
                    : savedSummaryToNotes
                      ? 'Saved to your Notes'
                      : 'Ready to copy or download'}
                </span>
                <div className="flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(summaryText).catch(() => {});
                      setCopiedSummary(true);
                      setTimeout(() => setCopiedSummary(false), 1800);
                    }}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    {copiedSummary ? <Check size={13} className="text-slate-900" /> : <Copy size={13} />}
                    <span>{copiedSummary ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const blob = new Blob([summaryText], { type: 'text/markdown;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `komu-summary-${Date.now()}.md`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Download size={13} />
                    <span>Download .md</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Guest Feature Prompt Card — shown specifically when user is not signed in */}
        {!user && (
          <section className="bg-white rounded-2xl shadow-sm p-5 sm:p-8 space-y-5">
            <div className="space-y-1.5">
              <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                Explore Komu
              </p>
              <h2 className="text-lg sm:text-xl font-medium tracking-tight text-slate-900">
                Hey, don&apos;t leave yet — try our other features
              </h2>
              <p className="text-sm text-slate-500 leading-relaxed">
                Sign in with Google to save every transcript, summary, recording, presentation, and calendar schedule across devices.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {FORUM_FEATURES.map((feat) => {
                const Icon = feat.icon;
                return (
                  <div
                    key={feat.title}
                    className="p-3.5 rounded-xl bg-stone-50/80 flex items-start gap-3"
                  >
                    <div className="w-8 h-8 rounded-lg bg-white shadow-2xs flex items-center justify-center text-slate-700 shrink-0">
                      <Icon size={15} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900">{feat.title}</p>
                      <p className="text-xs text-slate-500 leading-snug mt-0.5">{feat.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void onLogin()}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <span>Sign in with Google to Try All Features</span>
                <ArrowRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => navigate('/count')}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-slate-700 text-xs sm:text-sm font-medium transition-colors cursor-pointer text-center whitespace-nowrap"
              >
                Meeting Stats
              </button>
            </div>
          </section>
        )}
      </main>

      <footer className="w-full max-w-3xl mx-auto text-center">
        <p className="text-xs text-slate-400">Komu Video Conferencing</p>
      </footer>
    </div>
  );
}
