import React, { useState, useEffect } from 'react';
import {
  BarChart2, Plus, CheckCircle2, XCircle, Trash2,
  Award, X, Check, Monitor
} from 'lucide-react';
import { db } from '../firebase';
import {
  collection, query, onSnapshot, addDoc, updateDoc,
  deleteDoc, doc, serverTimestamp, orderBy, writeBatch
} from 'firebase/firestore';
import { cn } from '../lib/utils';

export interface PollItem {
  id: string;
  type: 'poll' | 'quiz';
  question: string;
  options: string[];
  correctOptionIndex?: number;
  explanation?: string;
  votes: Record<string, number>;
  status: 'active' | 'ended';
  showOnStage?: boolean;
  stageShownAt?: number;
  createdBy: string;
  createdAt: any;
}

interface MeetingPollsProps {
  roomId: string;
  userId: string;
  userName: string;
  isHost: boolean;
  isCoHost: boolean;
  isBright?: boolean;
}

export default function MeetingPolls({
  roomId,
  userId,
  userName,
  isHost,
  isCoHost,
  isBright = true,
}: MeetingPollsProps) {
  const [polls, setPolls] = useState<PollItem[]>([]);
  const [isCreating, setIsCreating] = useState(false);
  const [pollType, setPollType] = useState<'poll' | 'quiz'>('poll');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [correctIndex, setCorrectIndex] = useState<number>(0);
  const [explanation, setExplanation] = useState('');
  const [showOnLaunch, setShowOnLaunch] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canManagePolls = isHost || isCoHost;

  useEffect(() => {
    if (!roomId) return;
    const q = query(
      collection(db, 'rooms', roomId, 'polls'),
      orderBy('createdAt', 'desc')
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as PollItem[];
      setPolls(items);
    }, (err) => {
      console.warn('[MeetingPolls] Snapshot notice:', err);
    });
    return () => unsubscribe();
  }, [roomId]);

  const handleAddOption = () => {
    if (options.length < 6) {
      setOptions([...options, '']);
    }
  };

  const handleRemoveOption = (index: number) => {
    if (options.length > 2) {
      const next = options.filter((_, i) => i !== index);
      setOptions(next);
      if (correctIndex >= next.length) {
        setCorrectIndex(0);
      }
    }
  };

  const handleOptionTextChange = (text: string, index: number) => {
    const next = [...options];
    next[index] = text;
    setOptions(next);
  };

  const clearOtherStagePolls = async (exceptPollId?: string) => {
    const activeOnStage = polls.filter((p) => p.showOnStage && p.id !== exceptPollId);
    if (activeOnStage.length === 0) return;
    const batch = writeBatch(db);
    activeOnStage.forEach((p) => {
      batch.update(doc(db, 'rooms', roomId, 'polls', p.id), { showOnStage: false });
    });
    await batch.commit();
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOptions = options.map(o => o.trim()).filter(Boolean);
    if (!question.trim() || cleanOptions.length < 2 || isSubmitting) return;

    setIsSubmitting(true);
    try {
      if (showOnLaunch) {
        await clearOtherStagePolls();
      }
      await addDoc(collection(db, 'rooms', roomId, 'polls'), {
        type: pollType,
        question: question.trim(),
        options: cleanOptions,
        correctOptionIndex: pollType === 'quiz' ? correctIndex : null,
        explanation: pollType === 'quiz' ? explanation.trim() : null,
        votes: {},
        status: 'active',
        showOnStage: showOnLaunch,
        stageShownAt: showOnLaunch ? Date.now() : null,
        createdBy: userName || 'Host',
        createdAt: serverTimestamp()
      });
      setQuestion('');
      setOptions(['', '']);
      setCorrectIndex(0);
      setExplanation('');
      setIsCreating(false);
    } catch (err) {
      console.error('[MeetingPolls] Create error:', err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVote = async (pollId: string, optionIndex: number) => {
    try {
      const pollRef = doc(db, 'rooms', roomId, 'polls', pollId);
      await updateDoc(pollRef, {
        [`votes.${userId}`]: optionIndex
      });
    } catch (err) {
      console.error('[MeetingPolls] Vote error:', err);
    }
  };

  const handleToggleStagePoll = async (item: PollItem) => {
    try {
      const nextShow = !item.showOnStage;
      if (nextShow) {
        await clearOtherStagePolls(item.id);
      }
      await updateDoc(doc(db, 'rooms', roomId, 'polls', item.id), {
        showOnStage: nextShow,
        ...(nextShow ? { stageShownAt: Date.now() } : {})
      });
    } catch (err) {
      console.error('[MeetingPolls] Toggle stage error:', err);
    }
  };

  const handleEndPoll = async (pollId: string) => {
    try {
      await updateDoc(doc(db, 'rooms', roomId, 'polls', pollId), {
        status: 'ended'
      });
    } catch (err) {
      console.error('[MeetingPolls] End poll error:', err);
    }
  };

  const handleDeletePoll = async (pollId: string) => {
    try {
      await deleteDoc(doc(db, 'rooms', roomId, 'polls', pollId));
    } catch (err) {
      console.error('[MeetingPolls] Delete poll error:', err);
    }
  };

  return (
    <div className="flex flex-col h-full gap-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart2 size={16} className={isBright ? "text-[#5B2E91] shrink-0" : "text-[#B59CF7] shrink-0"} />
          <h3 className={cn("text-sm font-semibold truncate", isBright ? "text-slate-900" : "text-white")}>
            Polls & Quizzes ({polls.length})
          </h3>
        </div>

        {canManagePolls && !isCreating && (
          <button
            type="button"
            onClick={() => setIsCreating(true)}
            className="px-3.5 py-1.5 bg-[#5B2E91] hover:bg-[#4B247A] text-white rounded-full text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap truncate shrink-0"
          >
            <Plus size={13} className="shrink-0" />
            <span>New Poll</span>
          </button>
        )}
      </div>

      {/* Creator Form */}
      {isCreating && canManagePolls && (
        <form onSubmit={handleCreatePoll} className="py-4 space-y-3.5 shrink-0">
          <div className="flex items-center justify-between">
            <span className={cn("text-xs font-semibold", isBright ? "text-slate-900" : "text-white")}>
              Create {pollType === 'quiz' ? 'Scored Quiz' : 'Live Poll'}
            </span>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className={cn("p-1 rounded-lg cursor-pointer", isBright ? "text-slate-400 hover:text-slate-700" : "text-white/55 hover:text-white")}
            >
              <X size={15} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPollType('poll')}
              className={cn(
                "py-2 px-3 text-xs font-medium rounded-full transition-colors cursor-pointer text-center whitespace-nowrap truncate",
                pollType === 'poll'
                  ? isBright ? "bg-[#5B2E91] text-white" : "bg-[#B59CF7] text-[#13111C]"
                  : isBright ? "bg-[#F5F1FC] text-slate-600 hover:bg-[#EFEAF9]" : "bg-[#25242E] text-white/75 hover:bg-[#2E2D38]"
              )}
            >
              Standard Poll
            </button>
            <button
              type="button"
              onClick={() => setPollType('quiz')}
              className={cn(
                "py-2 px-3 text-xs font-medium rounded-full transition-colors cursor-pointer text-center flex items-center justify-center gap-1.5 whitespace-nowrap truncate",
                pollType === 'quiz'
                  ? isBright ? "bg-[#5B2E91] text-white" : "bg-[#B59CF7] text-[#13111C]"
                  : isBright ? "bg-[#F5F1FC] text-slate-600 hover:bg-[#EFEAF9]" : "bg-[#25242E] text-white/75 hover:bg-[#2E2D38]"
              )}
            >
              <Award size={13} className="shrink-0" />
              <span>Scored Quiz</span>
            </button>
          </div>

          <div>
            <label className={cn("block text-xs font-medium mb-1", isBright ? "text-slate-700" : "text-white/75")}>
              Question
            </label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={pollType === 'quiz' ? "Enter quiz question..." : "What would you like to ask?"}
              className={cn(
                "w-full py-2.5 px-3.5 rounded-xl text-xs focus:outline-none border transition-colors",
                isBright
                  ? "bg-[#FAF8FD] border-[#EAE5F3] text-slate-800 focus:bg-white focus:border-[#5B2E91]/50"
                  : "bg-[#25242E] border-white/10 text-white placeholder:text-white/40 focus:border-[#A78BFA]/60"
              )}
              required
            />
          </div>

          <div className="space-y-2">
            <label className={cn("block text-xs font-medium", isBright ? "text-slate-700" : "text-white/75")}>
              Options {pollType === 'quiz' && <span className={cn("text-[11px]", isBright ? "text-[#5B2E91]" : "text-[#B59CF7]")}>(Mark correct answer)</span>}
            </label>
            {options.map((opt, i) => (
              <div key={i} className="flex items-center gap-2">
                {pollType === 'quiz' && (
                  <input
                    type="radio"
                    name="correct-option"
                    checked={correctIndex === i}
                    onChange={() => setCorrectIndex(i)}
                    className="accent-[#5B2E91] cursor-pointer"
                    title="Mark as correct answer"
                  />
                )}
                <input
                  type="text"
                  value={opt}
                  onChange={(e) => handleOptionTextChange(e.target.value, i)}
                  placeholder={`Option ${i + 1}`}
                  className={cn(
                    "flex-1 py-2 px-3 rounded-xl text-xs focus:outline-none border transition-colors",
                    isBright
                      ? "bg-[#FAF8FD] border-[#EAE5F3] text-slate-800 focus:bg-white focus:border-[#5B2E91]/50"
                      : "bg-[#25242E] border-white/10 text-white placeholder:text-white/40 focus:border-[#A78BFA]/60"
                  )}
                  required
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveOption(i)}
                    className={cn("p-1.5 rounded-lg cursor-pointer", isBright ? "text-slate-400 hover:text-rose-700" : "text-white/45 hover:text-rose-400")}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}

            {options.length < 6 && (
              <button
                type="button"
                onClick={handleAddOption}
                className={cn(
                  "text-xs font-medium py-1 px-2 rounded-lg flex items-center gap-1 cursor-pointer whitespace-nowrap truncate",
                  isBright ? "text-slate-600 hover:text-slate-900 hover:bg-[#F5F1FC]" : "text-white/70 hover:text-white hover:bg-white/10"
                )}
              >
                <Plus size={12} className="shrink-0" />
                <span>Add Option</span>
              </button>
            )}
          </div>

          {pollType === 'quiz' && (
            <div>
              <label className={cn("block text-xs font-medium mb-1", isBright ? "text-slate-700" : "text-white/75")}>
                Explanation (Optional)
              </label>
              <input
                type="text"
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
                placeholder="Briefly explain the correct answer..."
                className={cn(
                  "w-full py-2 px-3 rounded-xl text-xs focus:outline-none border transition-colors",
                  isBright
                    ? "bg-[#FAF8FD] border-[#EAE5F3] text-slate-800 focus:bg-white focus:border-[#5B2E91]/50"
                    : "bg-[#25242E] border-white/10 text-white placeholder:text-white/40 focus:border-[#A78BFA]/60"
                )}
              />
            </div>
          )}

          <label className="flex items-center justify-between gap-3 py-1.5 cursor-pointer select-none">
            <span className={cn("text-xs font-medium", isBright ? "text-slate-700" : "text-white/75")}>Show live results card on screen</span>
            <input
              type="checkbox"
              checked={showOnLaunch}
              onChange={(e) => setShowOnLaunch(e.target.checked)}
              className="w-4 h-4 rounded accent-[#5B2E91] cursor-pointer"
            />
          </label>

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className={cn(
                "px-3.5 py-2 text-xs font-medium rounded-full cursor-pointer whitespace-nowrap truncate",
                isBright ? "bg-stone-100 hover:bg-stone-200/70 text-slate-700" : "bg-white/10 hover:bg-white/15 text-white/85"
              )}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !question.trim() || options.filter(o => o.trim()).length < 2}
              className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4B247A] text-white text-xs font-medium rounded-full disabled:opacity-40 cursor-pointer whitespace-nowrap truncate"
            >
              {isSubmitting ? 'Launching...' : 'Launch to Call'}
            </button>
          </div>
        </form>
      )}

      {/* Polls List */}
      <div className="flex-1 overflow-y-auto space-y-3 custom-scroll">
        {polls.length === 0 ? (
          <div className={cn("py-10 text-center text-xs", isBright ? "text-slate-400" : "text-white/45")}>
            No active polls or quizzes right now.
          </div>
        ) : (
          polls.map(item => {
            const totalVotes = Object.keys(item.votes || {}).length;
            const userVoteIndex = item.votes?.[userId];
            const hasVoted = userVoteIndex !== undefined;
            const isEnded = item.status === 'ended';

            return (
              <div
                key={item.id}
                className={cn(
                  "p-3.5 rounded-2xl border space-y-3",
                  isBright ? "bg-[#FAF8FD] border-[#EAE5F3]" : "bg-[#25242E] border-white/10"
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className={cn(
                        "font-medium",
                        item.type === 'quiz'
                          ? isBright ? "text-[#5B2E91]" : "text-[#B59CF7]"
                          : isBright ? "text-slate-600" : "text-white/70"
                      )}>
                        {item.type === 'quiz' ? 'Quiz' : 'Poll'}
                      </span>
                      <span className={isBright ? "text-slate-300" : "text-white/25"}>·</span>
                      <span className={cn(
                        "font-medium",
                        isEnded
                          ? isBright ? "text-slate-400" : "text-white/45"
                          : isBright ? "text-[#5B2E91]" : "text-[#B59CF7]"
                      )}>
                        {isEnded ? 'Closed' : 'Active'}
                      </span>
                    </div>
                    <h4 className={cn("text-xs font-semibold leading-snug break-words", isBright ? "text-slate-900" : "text-white")}>
                      {item.question}
                    </h4>
                  </div>

                  {canManagePolls && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleStagePoll(item)}
                        className={cn(
                          "px-2.5 py-1 text-[11px] font-medium rounded-full transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap truncate",
                          item.showOnStage
                            ? isBright
                              ? "bg-[#EFEAF9] text-[#5B2E91] border border-[#D4C5EE] hover:bg-[#E5DDF5]"
                              : "bg-[#5B2E91]/35 text-[#D4C5EE] border border-[#A78BFA]/35 hover:bg-[#5B2E91]/50"
                            : isBright
                              ? "bg-white hover:bg-stone-100 text-slate-700 border border-[#EAE5F3]"
                              : "bg-white/10 hover:bg-white/15 text-white/80"
                        )}
                        title={item.showOnStage ? "Hide from stage screen" : "Show live results on stage screen"}
                      >
                        <Monitor size={11} className="shrink-0" />
                        <span>{item.showOnStage ? 'On screen' : 'Show'}</span>
                      </button>
                      {!isEnded && (
                        <button
                          type="button"
                          onClick={() => handleEndPoll(item.id)}
                          className={cn(
                            "px-2.5 py-1 text-[11px] font-medium rounded-full cursor-pointer whitespace-nowrap truncate",
                            isBright ? "bg-white hover:bg-stone-100 text-slate-700 border border-[#EAE5F3]" : "bg-white/10 hover:bg-white/15 text-white/85"
                          )}
                        >
                          Close
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeletePoll(item.id)}
                        className={cn("p-1 transition-colors cursor-pointer", isBright ? "text-slate-400 hover:text-rose-700" : "text-white/45 hover:text-rose-400")}
                        title="Delete"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {item.options.map((optionText, optIdx) => {
                    const voteCount = Object.values(item.votes || {}).filter(v => v === optIdx).length;
                    const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
                    const isSelectedByUser = userVoteIndex === optIdx;
                    const isCorrect = item.type === 'quiz' && item.correctOptionIndex === optIdx;

                    return (
                      <button
                        key={optIdx}
                        type="button"
                        disabled={isEnded}
                        onClick={() => handleVote(item.id, optIdx)}
                        className={cn(
                          "w-full text-left p-3 rounded-xl text-xs font-medium transition-colors relative overflow-hidden flex items-center justify-between gap-3 cursor-pointer disabled:cursor-default",
                          isBright
                            ? cn(
                                "bg-white border border-[#EAE5F3]",
                                isSelectedByUser
                                  ? "ring-1 ring-[#5B2E91]/45 text-slate-900"
                                  : "text-slate-700 hover:bg-[#F5F1FC]/60"
                              )
                            : cn(
                                "bg-[#1C1B24] border border-white/10",
                                isSelectedByUser
                                  ? "ring-1 ring-[#A78BFA]/55 text-white"
                                  : "text-white/85 hover:bg-white/[0.08]"
                              )
                        )}
                      >
                        <div
                          className={cn(
                            "absolute inset-y-0 left-0 transition-all duration-300",
                            isBright ? "bg-[#5B2E91]/10" : "bg-[#A78BFA]/20"
                          )}
                          style={{ width: `${percent}%` }}
                        />

                        <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                          <span className={cn(
                            "w-4 h-4 rounded-md flex items-center justify-center shrink-0",
                            isSelectedByUser
                              ? isBright ? "bg-[#5B2E91] text-white" : "bg-[#A78BFA] text-[#13111C]"
                              : isBright ? "bg-[#F5F1FC]" : "bg-white/10"
                          )}>
                            {isSelectedByUser && <Check size={10} />}
                          </span>
                          <span className="truncate">{optionText}</span>
                          {isEnded && isCorrect && (
                            <span title="Correct answer" className={isBright ? "text-[#5B2E91] shrink-0" : "text-[#7ED2B8] shrink-0"}>
                              <CheckCircle2 size={13} />
                            </span>
                          )}
                        </div>

                        <div className={cn("relative z-10 text-[11px] font-mono shrink-0", isBright ? "text-slate-500" : "text-white/65")}>
                          {percent}% ({voteCount})
                        </div>
                      </button>
                    );
                  })}
                </div>

                {item.type === 'quiz' && hasVoted && (
                  <div className={cn(
                    "p-2.5 rounded-xl text-xs space-y-1",
                    userVoteIndex === item.correctOptionIndex
                      ? isBright ? "bg-[#F5F1FC] text-[#5B2E91]" : "bg-[#5B2E91]/25 text-[#D4C5EE]"
                      : isBright ? "bg-rose-50/80 text-rose-800" : "bg-rose-500/15 text-rose-200"
                  )}>
                    <div className="flex items-center gap-1.5 font-medium">
                      {userVoteIndex === item.correctOptionIndex ? (
                        <>
                          <CheckCircle2 size={14} className={isBright ? "text-[#5B2E91] shrink-0" : "text-[#7ED2B8] shrink-0"} />
                          <span>Correct answer</span>
                        </>
                      ) : (
                        <>
                          <XCircle size={14} className={isBright ? "text-rose-600 shrink-0" : "text-rose-300 shrink-0"} />
                          <span>Correct answer: {item.options[item.correctOptionIndex || 0]}</span>
                        </>
                      )}
                    </div>
                    {item.explanation && (
                      <p className={cn("text-[11px] leading-relaxed", isBright ? "text-slate-600" : "text-white/75")}>
                        {item.explanation}
                      </p>
                    )}
                  </div>
                )}

                <div className={cn("text-[11px]", isBright ? "text-slate-400" : "text-white/45")}>
                  {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
