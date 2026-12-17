import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Disc,
  Download,
  Edit2,
  Eye,
  FileText,
  Languages,
  Layers,
  ListFilter,
  Loader2,
  Radio,
  RotateCcw,
  Share2,
  Star,
} from 'lucide-react';
import { collection, addDoc, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, komuDb, komuAuth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { cn } from '../lib/utils';
import FormattedMarkdown from './FormattedMarkdown';
import ShareDocumentModal, { ShareDocumentPayload } from './ShareDocumentModal';
import { extractActionsFromNoteOrCards } from '../utils/sharedWorkspaceItems';
import { useAiModels } from '../hooks/useAiModels';
import { AiModelSelector } from './AiModelSelector';
import { getHighResAvatarUrl } from '../utils/avatarUrl';

interface PostMeetingFeedbackViewProps {
  roomId: string;
  sessionSid?: string;
  meetingTitle?: string;
  hostName?: string;
  durationSeconds?: number;
  user: any;
  transcriptSnapshot?: string;
  participants?: string[];
  initialAiSummary?: string;
  onLogin: () => Promise<void> | void;
  onRejoin?: () => void;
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

function formatCallDuration(seconds?: number): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${secs}s`;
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
    icon: Layers,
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
  hostName = '',
  durationSeconds,
  user,
  transcriptSnapshot = '',
  participants = [],
  initialAiSummary = '',
  onLogin,
  onRejoin,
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
  const [avatarError, setAvatarError] = useState(false);

  const { authError, clearAuthError } = useAuth();
  const {
    selectedModel,
    setSelectedModel,
    models: aiModels,
    activeModel: activeAiModel,
    refreshStatus: refreshAiStatus,
  } = useAiModels();
  const [summaryText, setSummaryText] = useState(initialAiSummary);
  const [isEditingSummary, setIsEditingSummary] = useState(false);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [summaryNotice, setSummaryNotice] = useState<string | null>(null);
  const [summaryMetaNote, setSummaryMetaNote] = useState<string | null>(null);
  const [sharePayload, setSharePayload] = useState<ShareDocumentPayload | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [savedSummaryToNotes, setSavedSummaryToNotes] = useState(false);
  const [savedCanvasCount, setSavedCanvasCount] = useState(0);
  const [activeFeatureIdx, setActiveFeatureIdx] = useState<number>(4);

  const activeStar = hoveredRating || rating;
  const isLowRating = rating > 0 && rating < 3;
  const activeFeature = FORUM_FEATURES[activeFeatureIdx] || FORUM_FEATURES[4];

  const cleanTitle = (meetingTitle || (roomId ? `Room ${roomId}` : 'Meeting')).trim();
  const durationLabel = formatCallDuration(durationSeconds);
  const approxMinutes =
    typeof durationSeconds === 'number' && durationSeconds >= 60
      ? Math.max(1, Math.round(durationSeconds / 60))
      : null;
  const participantTotal = participants.length > 0 ? participants.length : null;
  const avatarInitial = (user?.displayName || user?.email || 'U').charAt(0).toUpperCase();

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
    if (isGeneratingSummary || activeAiModel?.disabled) return;
    setIsGeneratingSummary(true);
    setSummaryNotice(null);
    setSummaryMetaNote(null);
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
        model: selectedModel,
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
          // Silently retry once
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }

      if (!res || !res.ok) {
        setSummaryNotice('Summary service is temporarily busy. Please switch models or try again shortly.');
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (data?.status === 'paused') {
        setSummaryNotice(
          typeof data?.message === 'string' && data.message.trim()
            ? data.message
            : 'AI summary is cooling on its global timer. Switch to another ready model or retry shortly.'
        );
        return;
      }
      const result = data.summary || data.notes || data.result || '';
      if (!result) {
        setSummaryNotice('Not enough spoken content captured yet to create a recap.');
        return;
      }

      setSummaryText(result);
      const parts: string[] = [];
      if (data?.model) parts.push(String(data.model));
      if (data?.switchedFrom) parts.push('auto-backup');
      if (Number(data?.chunksProcessed) > 1) parts.push(`${data.chunksProcessed} parts`);
      if (parts.length > 0) setSummaryMetaNote(parts.join(' · '));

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
      setSummaryNotice('Could not reach the summary service. Please retry shortly.');
    } finally {
      setIsGeneratingSummary(false);
      void refreshAiStatus(true);
    }
  };

  const handleRejoin = () => {
    if (onRejoin) {
      onRejoin();
      return;
    }
    if (roomId) {
      navigate(`/meeting/${roomId}`);
    } else {
      onDone();
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-white text-[#181326] flex flex-col justify-between overflow-y-auto selection:bg-[#EDE6FA] selection:text-[#3D1F63]">
      {/* Header */}
      <header className="w-full max-w-[1140px] mx-auto px-4 sm:px-8 h-16 sm:h-20 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onDone}
            className="sm:hidden inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#EAE5F3] bg-white hover:bg-[#F5F1FC] text-xs font-medium text-[#4B4358] transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft size={13} />
            <span>Back</span>
          </button>

          <button
            type="button"
            onClick={onDone}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 -ml-2 rounded-lg text-xs font-medium text-[#6E677D] hover:text-[#181326] hover:bg-[#F5F1FC] transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft size={13} />
            <span>{user ? 'Dashboard' : 'Home'}</span>
          </button>

          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <img
              src="/forum-logo.png?v=2"
              alt="Komu Forum"
              referrerPolicy="no-referrer"
              className="w-7 h-7 object-contain shrink-0"
            />
            <span className="font-serif text-[18px] font-semibold tracking-tight text-[#181326]">
              Forum
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleRejoin}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-[#EAE5F3] bg-white hover:bg-[#F5F1FC] text-xs font-medium text-[#181326] transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw size={13} className="text-[#5B2E91] shrink-0" />
            <span className="sm:hidden">Rejoin</span>
            <span className="hidden sm:inline">Rejoin Call</span>
          </button>

          {user ? (
            user.photoURL && !avatarError ? (
              <img
                src={getHighResAvatarUrl(user.photoURL)}
                alt={user.displayName || 'Profile'}
                onError={() => setAvatarError(true)}
                className="w-8 h-8 rounded-full object-cover border border-[#EAE5F3]"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#EFEAF9] text-[#5B2E91] text-xs font-semibold flex items-center justify-center border border-[#EAE5F3]">
                {avatarInitial}
              </div>
            )
          ) : (
            <button
              type="button"
              onClick={() => void onLogin()}
              className="px-3.5 py-1.5 rounded-full border border-[#EAE5F3] bg-white hover:bg-[#F5F1FC] text-xs font-medium text-[#5B2E91] transition-colors cursor-pointer whitespace-nowrap"
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="w-full max-w-[1040px] mx-auto px-4 sm:px-8 pt-2 pb-6 sm:py-6 flex-1 flex flex-col justify-center">
        {/* Hero Grid: Illustration first on mobile, side-by-side on desktop */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-12 items-center">
          {/* Illustration Stage */}
          <div className="order-1 lg:order-2 lg:col-span-6">
            <div className="w-full bg-[#F7F4FC] border border-[#EFEAF9] rounded-[24px] sm:rounded-[28px] p-5 sm:p-8 flex items-center justify-center">
              <img
                src="/illustrations/post-meeting.png"
                alt="Call wrapped illustration"
                loading="eager"
                decoding="async"
                className="w-full max-w-[230px] sm:max-w-[290px] lg:max-w-[310px] aspect-square object-contain select-none pointer-events-none"
              />
            </div>
          </div>

          {/* Editorial Call Summary + Star Rating */}
          <div className="order-2 lg:order-1 lg:col-span-6 space-y-5">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 text-[11px] sm:text-xs font-mono text-[#6E677D]">
                <span className="w-2 h-2 rounded-full bg-[#E67E22] shrink-0" aria-hidden="true" />
                <span>
                  Call ended
                  {durationLabel ? ` · ${durationLabel}` : ''}
                  {participantTotal !== null && (
                    <>
                      <span className="hidden sm:inline">
                        {` · ${participantTotal} ${participantTotal === 1 ? 'participant' : 'participants'}`}
                      </span>
                      <span className="sm:hidden">
                        {` · ${participantTotal} ${participantTotal === 1 ? 'person' : 'people'}`}
                      </span>
                    </>
                  )}
                </span>
              </div>

              <h1 className="font-serif text-[30px] sm:text-[38px] lg:text-[42px] font-semibold tracking-tight leading-[1.1] text-[#181326]">
                {cleanTitle} wrapped
              </h1>

              <p className="hidden sm:block text-sm text-[#645D75] leading-relaxed">
                {hostName ? `Hosted by ${hostName} · ` : ''}
                Your recording and live transcript are saved.
              </p>
              <p className="sm:hidden text-xs text-[#645D75] leading-relaxed">
                Transcript &amp; recording saved to Workspace.
              </p>
            </div>

            <div className="border-t border-[#F0ECF7]" />

            {/* Rating Block */}
            {!isSubmitted ? (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#181326]">How was the call?</span>
                  <span className="text-xs font-medium text-[#5B2E91] tabular-nums">
                    {rating > 0 ? (
                      `Rated ${rating}/5`
                    ) : (
                      <>
                        <span className="hidden sm:inline">Tap a star to rate</span>
                        <span className="sm:hidden">Tap a star</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="flex items-center justify-between sm:justify-start sm:gap-3" role="radiogroup" aria-label="Meeting rating">
                  {[1, 2, 3, 4, 5].map((starVal) => {
                    const selected = starVal <= activeStar;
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
                          'w-12 h-12 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-all duration-150 cursor-pointer shrink-0',
                          selected
                            ? 'bg-[#5B2E91] text-white shadow-xs scale-[1.03]'
                            : 'bg-[#F5F1FC] text-[#5B2E91]/65 hover:bg-[#EFEAF9] hover:text-[#5B2E91]'
                        )}
                      >
                        <Star
                          size={18}
                          className={cn(selected ? 'fill-white text-white' : 'text-current')}
                        />
                      </button>
                    );
                  })}
                </div>

                {rating > 0 && (
                  <div className="pt-1 space-y-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder={
                          isLowRating
                            ? 'What could we improve?'
                            : 'Add quick feedback (optional)...'
                        }
                        className="flex-1 px-3.5 py-2.5 bg-[#FAF8FD] focus:bg-white border border-[#EAE5F3] rounded-full text-xs sm:text-sm text-[#181326] placeholder:text-[#9890A8] focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/25 transition-colors"
                      />
                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="px-5 py-2.5 rounded-full bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {isSubmitting ? 'Saving…' : 'Submit'}
                      </button>
                    </div>
                    {errorMsg && <p className="text-xs text-rose-600">{errorMsg}</p>}
                  </div>
                )}
              </form>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 py-1">
                <div className="flex items-center gap-2 text-sm text-[#181326]">
                  <span className="w-7 h-7 rounded-full bg-[#EFEAF9] text-[#5B2E91] flex items-center justify-center shrink-0">
                    <Check size={14} />
                  </span>
                  <span className="font-medium">
                    Rated <span className="font-mono tabular-nums">{rating}/5</span>
                  </span>
                  <span className="text-xs text-[#645D75]">
                    {isLowRating ? "— We'll improve this." : '— Thank you!'}
                  </span>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => navigate('/feedback')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#F5F1FC] hover:bg-[#EFEAF9] text-[#5B2E91] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <BarChart3 size={13} />
                    <span>View Stats</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Model Picker Bar */}
        <div className="mt-7 sm:mt-10 flex flex-wrap items-center justify-between gap-2.5 border-b border-neutral-200/70 pb-3">
          <div className="flex items-center gap-2 text-xs text-[#645D75]">
            <span className="font-medium text-[#181326]">Model</span>
            {summaryMetaNote && <span className="font-mono text-[11px] text-[#7E7691]">· {summaryMetaNote}</span>}
          </div>
          <div className="flex items-center gap-2">
            {activeAiModel?.disabled && selectedModel !== 'auto' && (
              <button
                type="button"
                onClick={() => setSelectedModel('auto')}
                className="px-2.5 py-1 rounded-full bg-[#EFEAF9] hover:bg-[#E4DCF7] text-[#5B2E91] text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                Switch to Auto
              </button>
            )}
            <AiModelSelector
              models={aiModels}
              selectedModel={selectedModel}
              onSelectModel={setSelectedModel}
              variant="ghost"
              compact
              align="right"
            />
          </div>
        </div>

        {/* Two Action Cards */}
        <section className="grid grid-cols-1 md:grid-cols-12 gap-3.5 sm:gap-4 mt-4">
            {/* Card 1: Create Overview */}
            <div className="md:col-span-7 bg-white border border-neutral-200/70 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0">
                  <FileText size={17} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#181326]">Create Overview</h2>
                  <p className="text-xs text-[#645D75] leading-relaxed mt-0.5">
                    <span className="sm:hidden">Distill key decisions &amp; call highlights</span>
                    <span className="hidden sm:inline">
                      Distill key decisions, highlights, and a clean recap
                      {approxMinutes ? ` from the ${approxMinutes}-minute call.` : ' from this call.'}
                    </span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={isGeneratingSummary || Boolean(activeAiModel?.disabled)}
                onClick={() => void handleGenerateEndSummary('full_notes')}
                className={cn(
                  'w-full sm:w-auto px-5 py-2.5 rounded-full text-xs font-medium transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0',
                  activeAiModel?.disabled && !isGeneratingSummary
                    ? 'bg-neutral-200 text-slate-500 cursor-not-allowed'
                    : 'bg-[#5B2E91] hover:bg-[#4B247A] text-white cursor-pointer disabled:opacity-50'
                )}
              >
                {isGeneratingSummary ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <FileText size={14} />
                )}
                <span>
                  {isGeneratingSummary
                    ? 'Generating…'
                    : activeAiModel?.disabled
                      ? `Cooling · ${activeAiModel.remainingLabel || 'Wait'}`
                      : summaryText
                        ? 'Regenerate Overview'
                        : 'Generate Overview'}
                </span>
              </button>
            </div>

            {/* Card 2: Extract Tasks */}
            <div className="md:col-span-5 bg-white border border-neutral-200/70 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center shrink-0">
                  <CheckCircle2 size={17} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#181326]">Extract Tasks</h2>
                  <p className="text-xs text-[#645D75] truncate mt-0.5">
                    {savedCanvasCount > 0
                      ? `${savedCanvasCount} synced to Canvas`
                      : 'Follow-ups ready for Notes'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {savedCanvasCount > 0 && user ? (
                  <button
                    type="button"
                    onClick={() => navigate('/dashboard?tab=canvas')}
                    className="px-4 py-2 rounded-full bg-[#EFEAF9] hover:bg-[#E4DCF7] text-[#5B2E91] text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Layers size={13} />
                    <span>Canvas ({savedCanvasCount})</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isGeneratingSummary || Boolean(activeAiModel?.disabled)}
                    onClick={() => void handleGenerateEndSummary('action_items')}
                    className={cn(
                      'px-4 py-2 rounded-full text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap',
                      activeAiModel?.disabled && !isGeneratingSummary
                        ? 'bg-neutral-200 text-slate-500 cursor-not-allowed'
                        : 'bg-[#EFEAF9] hover:bg-[#E4DCF7] text-[#5B2E91] cursor-pointer disabled:opacity-50'
                    )}
                  >
                    <ListFilter size={13} />
                    <span>
                      {activeAiModel?.disabled && !isGeneratingSummary
                        ? activeAiModel.remainingLabel || 'Wait'
                        : 'Extract'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </section>

        {(summaryNotice || authError) && (
          <div className="mt-4 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200/70 flex items-center justify-between gap-3 text-xs text-amber-900">
            <span>{authError || summaryNotice}</span>
            <button
              type="button"
              onClick={() => {
                clearAuthError();
                setSummaryNotice(null);
              }}
              className="text-xs font-medium underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Formatted AI Overview (with clean Edit toggle) */}
        {summaryText && (
          <section className="mt-4 bg-white border border-[#EAE5F3] rounded-[22px] overflow-hidden shadow-2xs">
            <div className="px-5 sm:px-6 py-3.5 border-b border-[#F0ECF7] flex flex-wrap items-center justify-between gap-2 bg-[#FAF8FD]/60">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold uppercase tracking-wider text-[#5B2E91]">
                  Meeting Overview
                </span>
                <span className="text-xs text-[#7E7691] truncate">
                  {savedCanvasCount > 0
                    ? `· ${savedCanvasCount} card${savedCanvasCount === 1 ? '' : 's'} added to Canvas${savedSummaryToNotes ? ' & Notes' : ''}`
                    : savedSummaryToNotes
                      ? '· Saved to Notes'
                      : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setSharePayload({
                      kind: 'note',
                      title: `${cleanTitle} Overview`,
                      content: summaryText,
                      items: extractActionsFromNoteOrCards({ text: summaryText }),
                      roomId,
                    })
                  }
                  className="text-xs font-medium text-[#5B2E91] hover:text-[#4B247A] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Share2 size={13} />
                  <span>Share Note</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSharePayload({
                      kind: 'actions',
                      title: `${cleanTitle} Actions`,
                      content: summaryText,
                      items: extractActionsFromNoteOrCards({ text: summaryText }),
                      roomId,
                    })
                  }
                  className="text-xs font-medium text-[#4B4358] hover:text-[#181326] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Layers size={13} />
                  <span>Share Actions</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingSummary((prev) => !prev)}
                  className="text-xs font-medium text-[#4B4358] hover:text-[#181326] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  {isEditingSummary ? <Eye size={13} /> : <Edit2 size={13} />}
                  <span>{isEditingSummary ? 'Preview' : 'Edit'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(summaryText).catch(() => {});
                    setCopiedSummary(true);
                    setTimeout(() => setCopiedSummary(false), 1800);
                  }}
                  className="text-xs font-medium text-[#5B2E91] hover:text-[#4B247A] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  {copiedSummary ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedSummary ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob([summaryText], { type: 'text/markdown;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `forum-summary-${Date.now()}.md`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="text-xs font-medium text-[#4B4358] hover:text-[#181326] cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Download size={13} />
                  <span>Download .md</span>
                </button>
              </div>
            </div>
            <div className="p-5 sm:p-6">
              {isEditingSummary ? (
                <textarea
                  rows={8}
                  value={summaryText}
                  onChange={(e) => setSummaryText(e.target.value)}
                  className="w-full p-3.5 rounded-xl bg-[#FAF8FD] border border-[#EAE5F3] text-xs sm:text-sm text-[#181326] leading-relaxed resize-y focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/20 transition-colors"
                />
              ) : (
                <FormattedMarkdown content={summaryText} theme="light" />
              )}
            </div>
          </section>
        )}

        {/* Compact Guest Sign-In Strip */}
        {!user && (
          <section className="mt-4 rounded-[22px] bg-[#FAF8FD] border border-[#EAE5F3] px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[#645D75] leading-relaxed">
              Sign in with Google to save transcripts, summaries, recordings, and tasks across devices.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => navigate('/count')}
                className="px-3.5 py-2 rounded-full border border-[#EAE5F3] bg-white hover:bg-[#F5F1FC] text-xs font-medium text-[#4B4358] transition-colors cursor-pointer whitespace-nowrap"
              >
                Meeting Stats
              </button>
              <button
                type="button"
                onClick={() => void onLogin()}
                className="px-4 py-2 rounded-full bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                Sign in with Google
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Feature Dock Footer */}
      <footer className="w-full max-w-[1040px] mx-auto px-4 sm:px-8 pb-6 pt-2 flex flex-col items-center gap-3 shrink-0">
        <p className="text-[11px] sm:text-xs text-[#645D75] text-center max-w-xl">
          <strong className="font-semibold text-[#181326]">{activeFeature.title}</strong>
          <span aria-hidden="true"> · </span>
          <span>{activeFeature.desc}</span>
        </p>

        {/* Desktop & Tablet labeled pill dock */}
        <div className="hidden sm:inline-flex items-center p-1 rounded-full bg-[#F5F1FC] border border-[#EAE5F3] gap-0.5">
          {FORUM_FEATURES.map((feat, idx) => {
            const Icon = feat.icon;
            const active = idx === activeFeatureIdx;
            return (
              <button
                key={feat.title}
                type="button"
                onClick={() => setActiveFeatureIdx(idx)}
                className={cn(
                  'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs transition-all cursor-pointer whitespace-nowrap',
                  active
                    ? 'bg-white text-[#5B2E91] font-medium border border-[#E5DDF5] shadow-2xs'
                    : 'text-[#645D75] hover:text-[#181326]'
                )}
              >
                <Icon size={13} className="shrink-0" />
                <span>{feat.title}</span>
              </button>
            );
          })}
        </div>

        {/* Mobile compact 5-icon pill dock */}
        <div className="sm:hidden grid grid-cols-5 items-center w-full max-w-[330px] p-1 rounded-full bg-[#F5F1FC] border border-[#EAE5F3]">
          {FORUM_FEATURES.map((feat, idx) => {
            const Icon = feat.icon;
            const active = idx === activeFeatureIdx;
            return (
              <button
                key={feat.title}
                type="button"
                aria-label={feat.title}
                onClick={() => setActiveFeatureIdx(idx)}
                className={cn(
                  'h-9 rounded-full flex items-center justify-center transition-all cursor-pointer',
                  active
                    ? 'bg-white text-[#5B2E91] border border-[#E5DDF5] shadow-2xs'
                    : 'text-[#645D75] hover:text-[#181326]'
                )}
              >
                <Icon size={15} />
              </button>
            );
          })}
        </div>
      </footer>

      <ShareDocumentModal
        open={Boolean(sharePayload)}
        onClose={() => setSharePayload(null)}
        payload={sharePayload}
        onSharedSuccess={({ notifiedCount }) => {
          setSummaryNotice(
            notifiedCount > 0
              ? `Shared link ready — notified ${notifiedCount} account${notifiedCount === 1 ? '' : 's'}.`
              : 'Share link ready.'
          );
        }}
      />
    </div>
  );
}
