import React, { useState, useEffect } from 'react';
import {
  ThumbsUp, Send, Check, CheckCircle2,
  HelpCircle, UserCheck, Trash2
} from 'lucide-react';
import { db } from '../firebase';
import {
  collection, query, onSnapshot, addDoc, updateDoc,
  deleteDoc, doc, serverTimestamp, orderBy, arrayUnion, arrayRemove
} from 'firebase/firestore';
import { cn } from '../lib/utils';

export interface QAItem {
  id: string;
  question: string;
  authorName: string;
  authorId: string;
  createdAt: any;
  upvotes: string[];
  answer?: string;
  answeredBy?: string;
  answeredAt?: any;
  isAnsweredLive?: boolean;
  isDismissed?: boolean;
}

interface MeetingQAProps {
  roomId: string;
  userId: string;
  userName: string;
  isHost: boolean;
  isCoHost: boolean;
  selectedAnswerers: string[];
  onUpdateAnswerers?: (answerers: string[]) => Promise<void>;
  participants: Array<{ identity: string; name: string }>;
  isBright?: boolean;
}

export default function MeetingQA({
  roomId,
  userId,
  userName,
  isHost,
  isCoHost,
  selectedAnswerers = [],
  onUpdateAnswerers,
  participants = [],
  isBright = true,
}: MeetingQAProps) {
  const [questions, setQuestions] = useState<QAItem[]>([]);
  const [newQuestionText, setNewQuestionText] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [activeFilter, setActiveFilter] = useState<'all' | 'unanswered' | 'answered'>('all');
  const [answeringQuestionId, setAnsweringQuestionId] = useState<string | null>(null);
  const [answerDraft, setAnswerDraft] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showManageAnswerers, setShowManageAnswerers] = useState(false);

  const isAuthorizedAnswerer =
    isHost ||
    isCoHost ||
    selectedAnswerers.includes(userId) ||
    selectedAnswerers.includes(userName);

  useEffect(() => {
    if (!roomId) return;
    const q = query(
      collection(db, 'rooms', roomId, 'qa'),
      orderBy('createdAt', 'desc')
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as QAItem[];
      setQuestions(items);
    }, (err) => {
      console.warn('[MeetingQA] Snapshot error:', err);
    });
    return () => unsubscribe();
  }, [roomId]);

  const handleAskQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuestionText.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await addDoc(collection(db, 'rooms', roomId, 'qa'), {
        question: newQuestionText.trim(),
        authorName: isAnonymous ? 'Anonymous' : (userName || 'Participant'),
        authorId: userId,
        createdAt: serverTimestamp(),
        upvotes: [userId],
        isAnsweredLive: false,
        isDismissed: false
      });
      setNewQuestionText('');
      setIsAnonymous(false);
    } catch (err) {
      console.error('[MeetingQA] Ask error:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleUpvote = async (item: QAItem) => {
    try {
      const ref = doc(db, 'rooms', roomId, 'qa', item.id);
      const hasUpvoted = item.upvotes?.includes(userId);
      await updateDoc(ref, {
        upvotes: hasUpvoted ? arrayRemove(userId) : arrayUnion(userId)
      });
    } catch (err) {
      console.error('[MeetingQA] Upvote error:', err);
    }
  };

  const handleSubmitAnswer = async (questionId: string) => {
    if (!answerDraft.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const ref = doc(db, 'rooms', roomId, 'qa', questionId);
      await updateDoc(ref, {
        answer: answerDraft.trim(),
        answeredBy: userName || 'Host',
        answeredAt: serverTimestamp(),
        isAnsweredLive: false
      });
      setAnsweringQuestionId(null);
      setAnswerDraft('');
    } catch (err) {
      console.error('[MeetingQA] Answer error:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMarkAnsweredLive = async (questionId: string) => {
    try {
      const ref = doc(db, 'rooms', roomId, 'qa', questionId);
      await updateDoc(ref, {
        isAnsweredLive: true,
        answeredBy: userName || 'Host',
        answeredAt: serverTimestamp()
      });
    } catch (err) {
      console.error('[MeetingQA] Mark answered live error:', err);
    }
  };

  const handleDismiss = async (questionId: string) => {
    try {
      const ref = doc(db, 'rooms', roomId, 'qa', questionId);
      await updateDoc(ref, {
        isDismissed: true
      });
    } catch (err) {
      console.error('[MeetingQA] Dismiss error:', err);
    }
  };

  const handleDelete = async (questionId: string) => {
    try {
      await deleteDoc(doc(db, 'rooms', roomId, 'qa', questionId));
    } catch (err) {
      console.error('[MeetingQA] Delete error:', err);
    }
  };

  const filteredQuestions = questions.filter(q => {
    if (q.isDismissed && !isAuthorizedAnswerer) return false;
    if (activeFilter === 'answered') return !!q.answer || q.isAnsweredLive;
    if (activeFilter === 'unanswered') return !q.answer && !q.isAnsweredLive;
    return true;
  });

  const sortedQuestions = [...filteredQuestions].sort((a, b) => {
    const votesA = a.upvotes?.length || 0;
    const votesB = b.upvotes?.length || 0;
    return votesB - votesA;
  });

  return (
    <div className="flex flex-col h-full gap-4">
      {/* Header & Filter Controls */}
      <div className="space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <HelpCircle size={16} className={isBright ? "text-[#5B2E91] shrink-0" : "text-[#B59CF7] shrink-0"} />
            <h3 className={cn("text-sm font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>
              Q&A ({questions.length})
            </h3>
            {isAuthorizedAnswerer && !isHost && (
              <span className={cn("text-[11px] font-medium shrink-0", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>
                · Answerer
              </span>
            )}
          </div>

          {isHost && (
            <button
              type="button"
              onClick={() => setShowManageAnswerers(!showManageAnswerers)}
              className={cn(
                "px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap truncate shrink-0",
                isBright ? "bg-[#F5F1FC] hover:bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#25242E] hover:bg-[#2E2D38] text-white/85"
              )}
            >
              <UserCheck size={13} className="shrink-0" />
              <span>{showManageAnswerers ? 'Done' : 'Answerers'}</span>
            </button>
          )}
        </div>

        {isHost && showManageAnswerers && (
          <div className={cn("p-3 rounded-2xl text-xs space-y-2 border", isBright ? "bg-[#FAF8FD] border-[#EAE5F3]" : "bg-[#25242E] border-white/10")}>
            <p className={cn("leading-relaxed", isBright ? "text-slate-600" : "text-white/70")}>
              Allow selected participants to answer questions alongside Host & Co-hosts:
            </p>
            <div className="max-h-32 overflow-y-auto space-y-1.5">
              {participants.length === 0 ? (
                <p className={isBright ? "text-slate-400" : "text-white/45"}>No other participants in call</p>
              ) : (
                participants.map(p => {
                  const isChecked = selectedAnswerers.includes(p.identity) || selectedAnswerers.includes(p.name);
                  return (
                    <label key={p.identity} className={cn("flex items-center gap-2 cursor-pointer select-none py-0.5", isBright ? "text-slate-700 hover:text-slate-900" : "text-white/80 hover:text-white")}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          if (!onUpdateAnswerers) return;
                          const next = isChecked
                            ? selectedAnswerers.filter(x => x !== p.identity && x !== p.name)
                            : [...selectedAnswerers, p.identity];
                          onUpdateAnswerers(next);
                        }}
                        className="rounded accent-[#5B2E91]"
                      />
                      <span className="truncate">{p.name || p.identity.split('#')[0]}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {[
            { id: 'all', label: `All (${questions.length})` },
            { id: 'unanswered', label: `Open (${questions.filter(q => !q.answer && !q.isAnsweredLive).length})` },
            { id: 'answered', label: `Answered (${questions.filter(q => !!q.answer || q.isAnsweredLive).length})` }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id as any)}
              className={cn(
                "px-3 py-1.5 text-xs font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap truncate",
                activeFilter === tab.id
                  ? isBright ? "bg-[#5B2E91] text-white" : "bg-[#B59CF7] text-[#13111C]"
                  : isBright ? "bg-[#F5F1FC] text-slate-600 hover:bg-[#EFEAF9]" : "bg-[#25242E] text-white/75 hover:bg-[#2E2D38]"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Ask Question Form */}
      <form onSubmit={handleAskQuestion} className="space-y-3 shrink-0">
        <textarea
          rows={2}
          value={newQuestionText}
          onChange={(e) => setNewQuestionText(e.target.value)}
          placeholder="Ask a question for the speakers..."
          className={cn(
            "w-full py-3 px-3.5 rounded-2xl text-xs focus:outline-none border resize-none transition-colors",
            isBright
              ? "bg-[#FAF8FD] border-[#EAE5F3] text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#5B2E91]/50"
              : "bg-[#25242E] border-white/10 text-white placeholder-white/40 focus:border-[#A78BFA]/60"
          )}
        />
        <div className="flex items-center justify-between gap-2">
          <label className={cn("flex items-center gap-2 text-xs cursor-pointer select-none", isBright ? "text-slate-600" : "text-white/70")}>
            <input
              type="checkbox"
              checked={isAnonymous}
              onChange={(e) => setIsAnonymous(e.target.checked)}
              className="rounded accent-[#5B2E91]"
            />
            <span>Ask anonymously</span>
          </label>
          <button
            type="submit"
            disabled={!newQuestionText.trim() || isSubmitting}
            className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap truncate shrink-0"
          >
            <Send size={12} className="shrink-0" />
            <span>Post Question</span>
          </button>
        </div>
      </form>

      {/* Questions List */}
      <div className="flex-1 overflow-y-auto space-y-3 custom-scroll">
        {sortedQuestions.length === 0 ? (
          <div className={cn("py-10 text-center text-xs", isBright ? "text-slate-400" : "text-white/45")}>
            No questions match this filter yet.
          </div>
        ) : (
          sortedQuestions.map(item => {
            const hasUpvoted = item.upvotes?.includes(userId);
            const isAnswering = answeringQuestionId === item.id;

            return (
              <div
                key={item.id}
                className={cn(
                  "p-3.5 rounded-2xl border space-y-2.5",
                  isBright ? "bg-[#FAF8FD] border-[#EAE5F3]" : "bg-[#25242E] border-white/10",
                  item.isDismissed && "opacity-60"
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <p className={cn("text-xs font-medium leading-relaxed break-words", isBright ? "text-slate-900" : "text-white")}>
                      {item.question}
                    </p>
                    <p className={cn("text-[11px]", isBright ? "text-slate-400" : "text-white/45")}>
                      Asked by <span className={cn("font-medium", isBright ? "text-slate-600" : "text-white/75")}>{item.authorName}</span>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleUpvote(item)}
                    className={cn(
                      "flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap",
                      hasUpvoted
                        ? isBright ? "bg-[#EFEAF9] text-[#5B2E91]" : "bg-[#5B2E91]/35 text-[#D4C5EE]"
                        : isBright ? "bg-white text-slate-600 hover:bg-[#F5F1FC] border border-[#EAE5F3]" : "bg-white/10 text-white/75 hover:bg-white/15"
                    )}
                    title="Upvote question"
                  >
                    <ThumbsUp size={12} className={hasUpvoted ? (isBright ? "text-[#5B2E91]" : "text-[#B59CF7]") : (isBright ? "text-slate-400" : "text-white/50")} />
                    <span>{item.upvotes?.length || 0}</span>
                  </button>
                </div>

                {item.answer && (
                  <div className={cn("p-2.5 rounded-xl space-y-1", isBright ? "bg-[#EFEAF9]/70" : "bg-[#5B2E91]/20")}>
                    <div className={cn("flex items-center gap-1.5 text-[11px] font-medium", isBright ? "text-[#5B2E91]" : "text-[#D4C5EE]")}>
                      <CheckCircle2 size={13} className="shrink-0" />
                      <span>Answered by {item.answeredBy || 'Speaker'}</span>
                    </div>
                    <p className={cn("text-xs leading-relaxed whitespace-pre-wrap", isBright ? "text-slate-700" : "text-white/85")}>
                      {item.answer}
                    </p>
                  </div>
                )}

                {item.isAnsweredLive && !item.answer && (
                  <div className={cn("text-[11px] flex items-center gap-1.5", isBright ? "text-[#5B2E91]" : "text-[#7ED2B8]")}>
                    <Check size={13} className="shrink-0" />
                    <span>Answered live on video</span>
                  </div>
                )}

                {(isAuthorizedAnswerer || item.authorId === userId) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {isAuthorizedAnswerer ? (
                      <div className="flex items-center gap-1.5">
                        {!item.answer && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isAnswering) {
                                setAnsweringQuestionId(null);
                              } else {
                                setAnsweringQuestionId(item.id);
                                setAnswerDraft(item.answer || '');
                              }
                            }}
                            className={cn(
                              "px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap truncate",
                              isBright ? "bg-white hover:bg-[#F5F1FC] text-slate-700 border border-[#EAE5F3]" : "bg-white/10 hover:bg-white/15 text-white/85"
                            )}
                          >
                            {isAnswering ? 'Cancel' : 'Type Answer'}
                          </button>
                        )}

                        {!item.isAnsweredLive && !item.answer && (
                          <button
                            type="button"
                            onClick={() => handleMarkAnsweredLive(item.id)}
                            className={cn(
                              "px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap truncate",
                              isBright ? "bg-[#EFEAF9] hover:bg-[#E5DDF5] text-[#5B2E91]" : "bg-[#5B2E91]/30 hover:bg-[#5B2E91]/45 text-[#D4C5EE]"
                            )}
                          >
                            Answer Live
                          </button>
                        )}

                        {!item.isDismissed && (
                          <button
                            type="button"
                            onClick={() => handleDismiss(item.id)}
                            className={cn("px-2 py-1 text-[11px] font-medium rounded-full cursor-pointer whitespace-nowrap truncate", isBright ? "text-slate-400 hover:text-slate-700" : "text-white/45 hover:text-white")}
                          >
                            Dismiss
                          </button>
                        )}
                      </div>
                    ) : <span />}

                    {(isHost || item.authorId === userId) && (
                      <button
                        type="button"
                        onClick={() => handleDelete(item.id)}
                        className={cn("p-1 transition-colors cursor-pointer", isBright ? "text-slate-400 hover:text-rose-700" : "text-white/45 hover:text-rose-400")}
                        title="Delete question"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                )}

                {isAnswering && (
                  <div className="pt-1 space-y-2">
                    <textarea
                      rows={2}
                      value={answerDraft}
                      onChange={(e) => setAnswerDraft(e.target.value)}
                      placeholder="Write your answer..."
                      className={cn(
                        "w-full p-2.5 rounded-xl text-xs focus:outline-none border resize-none",
                        isBright
                          ? "bg-white border-[#EAE5F3] text-slate-800 placeholder-slate-400 focus:border-[#5B2E91]/50"
                          : "bg-[#1C1B24] border-white/10 text-white placeholder-white/40 focus:border-[#A78BFA]/60"
                      )}
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAnsweringQuestionId(null)}
                        className={cn(
                          "px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap truncate",
                          isBright ? "bg-white hover:bg-stone-100 text-slate-600 border border-[#EAE5F3]" : "bg-white/10 hover:bg-white/15 text-white/80"
                        )}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSubmitAnswer(item.id)}
                        disabled={!answerDraft.trim() || isSubmitting}
                        className="px-3.5 py-1.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap truncate"
                      >
                        Publish Answer
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
