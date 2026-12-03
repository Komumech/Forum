import React, { useState } from 'react';
import {
  BarChart2,
  Award,
  Check,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';
import { cn } from '../lib/utils';
import type { PollItem } from './MeetingPolls';

interface LiveStagePollCardProps {
  poll: PollItem;
  userId: string;
  canManage: boolean;
  isBright: boolean;
  isPortraitMobile: boolean;
  onVote: (pollId: string, optionIndex: number) => void;
  onEndPoll: (pollId: string) => void;
  onHideFromScreen: (pollId: string) => void;
}

export const LiveStagePollCard: React.FC<LiveStagePollCardProps> = ({
  poll,
  userId,
  canManage,
  isBright,
  isPortraitMobile,
  onVote,
  onEndPoll,
  onHideFromScreen,
}) => {
  const [isMinimized, setIsMinimized] = useState(false);

  const totalVotes = Object.keys(poll.votes || {}).length;
  const userVoteIndex = poll.votes?.[userId];
  const hasVoted = userVoteIndex !== undefined;
  const isEnded = poll.status === 'ended';

  if (isMinimized) {
    return (
      <div
        className={cn(
          'z-[45] pointer-events-auto',
          isPortraitMobile ? 'fixed top-[56px] right-3' : 'absolute top-14 right-3'
        )}
      >
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className={cn(
            'flex items-center gap-2 px-3.5 py-2 rounded-2xl backdrop-blur-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
            isBright
              ? 'bg-white/95 hover:bg-white text-slate-900 border border-neutral-200/80 shadow-sm'
              : 'bg-[#18191d]/95 hover:bg-[#22242a] text-white border border-white/10 shadow-xl'
          )}
        >
          {poll.type === 'quiz' ? (
            <Award size={14} className={isBright ? 'text-emerald-700 shrink-0' : 'text-emerald-400 shrink-0'} />
          ) : (
            <BarChart2 size={14} className={isBright ? 'text-emerald-700 shrink-0' : 'text-emerald-400 shrink-0'} />
          )}
          <span className="truncate max-w-[160px]">{poll.question}</span>
          <span className={cn('text-[11px] font-mono tabular-nums', isBright ? 'text-slate-400' : 'text-white/55')}>
            {totalVotes}
          </span>
          <ChevronDown size={14} className={isBright ? 'text-slate-400 shrink-0' : 'text-white/60 shrink-0'} />
        </button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'z-[45] pointer-events-auto rounded-2xl backdrop-blur-xl transition-colors duration-150',
        isPortraitMobile
          ? 'fixed top-[56px] inset-x-3 max-h-[46dvh] flex flex-col'
          : 'absolute top-14 right-3 w-[320px] xl:w-[348px] max-w-[calc(100%-1.5rem)] flex flex-col',
        isBright
          ? 'bg-white/95 border border-neutral-200/80 text-slate-900 shadow-lg'
          : 'bg-[#18191d]/95 border border-white/10 text-white shadow-2xl'
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="px-4 pt-3.5 pb-2.5 flex items-start justify-between gap-2.5 shrink-0">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 text-[11px]">
            {poll.type === 'quiz' ? (
              <Award size={13} className={isBright ? 'text-emerald-700 shrink-0' : 'text-emerald-400 shrink-0'} />
            ) : (
              <BarChart2 size={13} className={isBright ? 'text-emerald-700 shrink-0' : 'text-emerald-400 shrink-0'} />
            )}
            <span className={cn('font-medium', isBright ? 'text-slate-600' : 'text-white/75')}>
              {poll.type === 'quiz' ? 'Live Quiz' : 'Live Poll'}
            </span>
            <span className={isBright ? 'text-slate-300' : 'text-white/25'}>·</span>
            <span
              className={cn(
                'font-medium',
                isEnded
                  ? isBright
                    ? 'text-slate-400'
                    : 'text-white/50'
                  : isBright
                    ? 'text-emerald-700'
                    : 'text-emerald-400'
              )}
            >
              {isEnded ? 'Final results' : 'Live'}
            </span>
          </div>
          <h4
            className={cn(
              'text-[13px] font-semibold leading-snug break-words',
              isBright ? 'text-slate-900' : 'text-white'
            )}
          >
            {poll.question}
          </h4>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            className={cn(
              'p-1.5 rounded-xl transition-colors cursor-pointer',
              isBright ? 'text-slate-400 hover:text-slate-800 hover:bg-stone-100' : 'text-white/55 hover:text-white hover:bg-white/10'
            )}
            title="Minimize poll"
            aria-label="Minimize poll"
          >
            <ChevronUp size={15} />
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => onHideFromScreen(poll.id)}
              className={cn(
                'p-1.5 rounded-xl transition-colors cursor-pointer',
                isBright ? 'text-slate-400 hover:text-slate-800 hover:bg-stone-100' : 'text-white/55 hover:text-white hover:bg-white/10'
              )}
              title="Remove poll from screen"
              aria-label="Remove poll from screen"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Options & Live Result Bars */}
      <div className="px-4 pb-3 space-y-2 overflow-y-auto custom-scroll max-h-[240px]">
        {poll.options.map((optionText, optIdx) => {
          const voteCount = Object.values(poll.votes || {}).filter((v) => v === optIdx).length;
          const percent = totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;
          const isSelectedByUser = userVoteIndex === optIdx;
          const isCorrect = poll.type === 'quiz' && poll.correctOptionIndex === optIdx;

          return (
            <button
              key={optIdx}
              type="button"
              disabled={isEnded}
              onClick={() => onVote(poll.id, optIdx)}
              className={cn(
                'w-full text-left px-3 py-2.5 rounded-xl text-xs font-medium transition-colors relative overflow-hidden flex items-center justify-between gap-3 cursor-pointer disabled:cursor-default',
                isBright
                  ? cn(
                      'bg-stone-50/90 hover:bg-stone-100/80 text-slate-800',
                      isSelectedByUser && 'ring-1 ring-emerald-700/45 text-slate-900'
                    )
                  : cn(
                      'bg-white/[0.06] hover:bg-white/[0.11] text-white/90',
                      isSelectedByUser && 'ring-1 ring-emerald-400/50 text-white'
                    )
              )}
            >
              <div
                className={cn(
                  'absolute inset-y-0 left-0 transition-[width] duration-500 ease-out',
                  isBright
                    ? isSelectedByUser
                      ? 'bg-emerald-500/15'
                      : 'bg-slate-900/[0.06]'
                    : isSelectedByUser
                      ? 'bg-emerald-400/20'
                      : 'bg-white/[0.09]'
                )}
                style={{ width: `${percent}%` }}
              />

              <div className="relative z-10 flex items-center gap-2 min-w-0">
                <span
                  className={cn(
                    'w-4 h-4 rounded-md flex items-center justify-center shrink-0 transition-colors',
                    isSelectedByUser
                      ? isBright
                        ? 'bg-emerald-700 text-white'
                        : 'bg-emerald-500 text-slate-950'
                      : isBright
                        ? 'bg-white border border-neutral-200/80'
                        : 'bg-white/10'
                  )}
                >
                  {isSelectedByUser && <Check size={10} />}
                </span>
                <span className="truncate">{optionText}</span>
                {(isEnded || hasVoted) && isCorrect && (
                  <span title="Correct answer" className={isBright ? 'text-emerald-700 shrink-0' : 'text-emerald-400 shrink-0'}>
                    <CheckCircle2 size={13} />
                  </span>
                )}
              </div>

              <div
                className={cn(
                  'relative z-10 text-[11px] font-mono tabular-nums shrink-0',
                  isBright ? 'text-slate-600' : 'text-white/70'
                )}
              >
                {percent}% <span className={isBright ? 'text-slate-400' : 'text-white/40'}>({voteCount})</span>
              </div>
            </button>
          );
        })}

        {poll.type === 'quiz' && hasVoted && (
          <div
            className={cn(
              'p-2.5 rounded-xl text-[11px] space-y-1',
              userVoteIndex === poll.correctOptionIndex
                ? isBright
                  ? 'bg-emerald-50 text-emerald-800'
                  : 'bg-emerald-500/15 text-emerald-200'
                : isBright
                  ? 'bg-amber-50 text-amber-900'
                  : 'bg-amber-500/15 text-amber-200'
            )}
          >
            <div className="flex items-center gap-1.5 font-medium">
              {userVoteIndex === poll.correctOptionIndex ? (
                <>
                  <CheckCircle2 size={13} className="shrink-0" />
                  <span>Correct answer</span>
                </>
              ) : (
                <>
                  <XCircle size={13} className="shrink-0" />
                  <span className="truncate">Correct: {poll.options[poll.correctOptionIndex || 0]}</span>
                </>
              )}
            </div>
            {poll.explanation && (
              <p className={cn('leading-relaxed', isBright ? 'text-slate-600' : 'text-white/70')}>
                {poll.explanation}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div
        className={cn(
          'px-4 py-2.5 border-t flex items-center justify-between gap-2 text-[11px] shrink-0',
          isBright ? 'border-neutral-200/70 text-slate-500' : 'border-white/10 text-white/55'
        )}
      >
        <span className="tabular-nums truncate">
          {totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}
          {!isEnded && !hasVoted ? ' · Tap an option to vote' : ''}
        </span>
        {canManage && !isEnded && (
          <button
            type="button"
            onClick={() => onEndPoll(poll.id)}
            className={cn(
              'px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0',
              isBright ? 'bg-stone-100 hover:bg-stone-200/80 text-slate-800' : 'bg-white/10 hover:bg-white/15 text-white'
            )}
          >
            Close poll
          </button>
        )}
      </div>
    </div>
  );
};
