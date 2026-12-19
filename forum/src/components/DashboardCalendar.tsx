import React, { useMemo, useState } from 'react';
import {
  addDays,
  endOfDay,
  endOfWeek,
  format,
  isSameDay,
  isToday,
  startOfDay,
  startOfWeek,
} from 'date-fns';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit2,
  ExternalLink,
  FileText,
  Plus,
  Repeat,
  Trash2,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { downloadICSFile, getGoogleCalendarUrl } from '../utils/calendarExport';
import {
  RecurrenceRule,
  expandMeetingOccurrencesInRange,
  getRecurrenceShortLabel,
  isRecurringRule,
} from '../utils/recurrence';

export interface CalendarMeetingItem {
  id: string;
  seriesId?: string;
  occurrenceKey?: string;
  isRecurringInstance?: boolean;
  title: string;
  description?: string;
  startTime: Date;
  endTime?: Date;
  recurrence?: RecurrenceRule;
  roomId: string;
  hostId: string;
  hostName: string;
  notes?: string;
  isKomu?: boolean;
  isGoogle?: boolean;
  isMeeting?: boolean;
  isInstant?: boolean;
  status?: string;
  type?: 'event' | 'task' | 'focus' | 'meeting';
  coverImage?: string;
  invitedEmails?: string[];
  participants?: string[];
  acceptedUids?: string[];
  acceptedNames?: string[];
}

export type CalendarViewType = 'day' | 'week' | 'month' | 'agenda';

interface DashboardCalendarProps {
  meetings: CalendarMeetingItem[];
  selectedDate: Date;
  onSelectDate: (d: Date) => void;
  calendarView: CalendarViewType;
  onChangeView: (v: CalendarViewType) => void;
  showAllEvents: boolean;
  onToggleShowAllEvents: (v: boolean) => void;
  onOpenFullScheduler: (prefill?: {
    date?: string;
    time?: string;
    durationMins?: number;
    title?: string;
  }) => void;
  onQuickCreateMeeting: (payload: {
    title: string;
    date: string;
    time: string;
    durationMins: number;
  }) => Promise<void>;
  onJoinMeeting: (roomId: string) => void;
  onEditMeeting: (meeting: CalendarMeetingItem) => void;
  onDeleteMeeting: (meetingId: string) => void;
  onInviteMeeting: (meeting: CalendarMeetingItem) => void;
  onOpenNotes?: (meeting?: CalendarMeetingItem) => void;
}

const QUICK_DURATIONS = [
  { mins: 15, label: '15m' },
  { mins: 30, label: '30m' },
  { mins: 45, label: '45m' },
  { mins: 60, label: '1h' },
  { mins: 90, label: '1.5h' },
  { mins: 120, label: '2h' },
];

function formatDurationLabel(mins: number): string {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

function formatSlotTimeLabel(time24: string): string {
  const [hStr, mStr] = time24.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time24;
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return format(d, 'h:mm a');
}

function computeOpenSlotsForDay(day: Date, dayMeetings: CalendarMeetingItem[]): string[] {
  const workStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0, 0, 0).getTime();
  const workEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 18, 0, 0, 0).getTime();

  const busy = dayMeetings
    .map((m) => {
      const s = m.startTime.getTime();
      const e = m.endTime && m.endTime.getTime() > s ? m.endTime.getTime() : s + 45 * 60000;
      return { start: Math.max(workStart, s), end: Math.min(workEnd, e) };
    })
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);

  if (busy.length === 0) {
    return ['9:00 AM – 12:00 PM', '1:30 PM – 5:00 PM'];
  }

  const slots: Array<{ start: number; end: number }> = [];
  let cursor = workStart;
  for (const b of busy) {
    if (b.start - cursor >= 30 * 60000) {
      slots.push({ start: cursor, end: b.start });
    }
    cursor = Math.max(cursor, b.end);
  }
  if (workEnd - cursor >= 30 * 60000) {
    slots.push({ start: cursor, end: workEnd });
  }

  return slots.slice(0, 2).map(
    (s) => `${format(new Date(s.start), 'h:mm a')} – ${format(new Date(s.end), 'h:mm a')}`
  );
}

export default function DashboardCalendar({
  meetings,
  selectedDate,
  onSelectDate,
  calendarView,
  onChangeView,
  showAllEvents,
  onOpenFullScheduler,
  onQuickCreateMeeting,
  onJoinMeeting,
  onEditMeeting,
  onDeleteMeeting,
  onInviteMeeting,
  onOpenNotes,
}: DashboardCalendarProps) {
  const [selectedMeetingKey, setSelectedMeetingKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quickDraft, setQuickDraft] = useState<{
    date: string;
    time: string;
    durationMins: number;
    title: string;
  } | null>(null);
  const [isSavingQuick, setIsSavingQuick] = useState(false);
  const [inspectedMeeting, setInspectedMeeting] = useState<CalendarMeetingItem | null>(null);

  const filteredBaseMeetings = useMemo(
    () =>
      meetings
        .filter((m) => showAllEvents || m.isMeeting !== false)
        .sort((a, b) => a.startTime.getTime() - b.startTime.getTime()),
    [meetings, showAllEvents]
  );

  const findBaseMeeting = (target: CalendarMeetingItem): CalendarMeetingItem => {
    const baseId = target.seriesId || target.id;
    return filteredBaseMeetings.find((m) => m.id === baseId) || target;
  };

  // Expanded occurrences for Week view (Monday–Sunday)
  const weekMonday = useMemo(
    () => startOfDay(startOfWeek(selectedDate, { weekStartsOn: 1 })),
    [selectedDate]
  );

  const weekEnd = useMemo(
    () => endOfDay(endOfWeek(weekMonday, { weekStartsOn: 1 })),
    [weekMonday]
  );

  const weekOccurrences = useMemo(
    () => expandMeetingOccurrencesInRange(filteredBaseMeetings, weekMonday, weekEnd, 20),
    [filteredBaseMeetings, weekMonday, weekEnd]
  );

  // Expanded occurrences for Month 42-cell grid
  const monthGridOccurrences = useMemo(() => {
    const firstDay = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1).getDay();
    const gridStart = startOfDay(
      new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1 - firstDay)
    );
    const gridEnd = endOfDay(
      new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 42 - firstDay)
    );
    return expandMeetingOccurrencesInRange(filteredBaseMeetings, gridStart, gridEnd, 60);
  }, [filteredBaseMeetings, selectedDate]);

  // Expanded occurrences for Agenda list (yesterday through +60 days)
  const agendaOccurrences = useMemo(() => {
    const now = new Date();
    const rangeStart = startOfDay(addDays(now, -1));
    const rangeEnd = endOfDay(addDays(now, 60));
    return expandMeetingOccurrencesInRange(filteredBaseMeetings, rangeStart, rangeEnd, 30);
  }, [filteredBaseMeetings]);

  const weekColumns = useMemo(() => {
    const monToFri = Array.from({ length: 5 }, (_, i) => addDays(weekMonday, i));
    const sat = addDays(weekMonday, 5);
    const sun = addDays(weekMonday, 6);
    const hasSat = weekOccurrences.some((m) => isSameDay(m.startTime, sat));
    const hasSun = weekOccurrences.some((m) => isSameDay(m.startTime, sun));
    const list = [...monToFri];
    if (hasSat) list.push(sat);
    if (hasSun) list.push(sun);
    return list;
  }, [weekMonday, weekOccurrences]);

  const selectedMeeting = useMemo(() => {
    const allPool = [...weekOccurrences, ...monthGridOccurrences, ...agendaOccurrences];
    if (selectedMeetingKey) {
      const found = allPool.find((m) => (m.occurrenceKey || m.id) === selectedMeetingKey);
      if (found) return found;
    }
    const dayMatch = weekOccurrences.find((m) => isSameDay(m.startTime, selectedDate));
    if (dayMatch) return dayMatch;
    if (weekOccurrences.length > 0) return weekOccurrences[0];
    const now = Date.now();
    return agendaOccurrences.find((m) => m.startTime.getTime() >= now) || agendaOccurrences[0] || null;
  }, [selectedMeetingKey, weekOccurrences, monthGridOccurrences, agendaOccurrences, selectedDate]);

  const openFocusHours = useMemo(() => {
    const totalBusyMins = weekOccurrences.reduce((acc, m) => {
      const endMs = m.endTime ? m.endTime.getTime() : m.startTime.getTime() + 45 * 60000;
      return acc + Math.max(15, Math.round((endMs - m.startTime.getTime()) / 60000));
    }, 0);
    return Math.max(0, Math.round((40 * 60 - totalBusyMins) / 60));
  }, [weekOccurrences]);

  const weekSubtitle = useMemo(() => {
    const fri = addDays(weekMonday, 4);
    const rangeStr =
      weekMonday.getMonth() === fri.getMonth()
        ? `${format(weekMonday, 'MMM d')} – ${format(fri, 'd')}`
        : `${format(weekMonday, 'MMM d')} – ${format(fri, 'MMM d')}`;
    const count = weekOccurrences.length;
    return `${rangeStr} · ${count} ${count === 1 ? 'session' : 'sessions'} · ${openFocusHours} hrs open`;
  }, [weekMonday, weekOccurrences.length, openFocusHours]);

  const activeDayMeetings = useMemo(
    () => weekOccurrences.filter((m) => isSameDay(m.startTime, selectedDate)),
    [weekOccurrences, selectedDate]
  );

  const openSlotsToday = useMemo(
    () => computeOpenSlotsForDay(selectedDate, activeDayMeetings),
    [selectedDate, activeDayMeetings]
  );

  const handleNavigate = (dir: -1 | 1) => {
    const next = new Date(selectedDate);
    if (calendarView === 'month') {
      next.setMonth(next.getMonth() + dir);
    } else if (calendarView === 'day') {
      next.setDate(next.getDate() + dir);
    } else {
      next.setDate(next.getDate() + dir * 7);
    }
    onSelectDate(next);
  };

  const openSlotScheduler = (day: Date, hour = 10, minute = 0) => {
    setQuickDraft({
      date: format(day, 'yyyy-MM-dd'),
      time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
      durationMins: 45,
      title: '',
    });
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickDraft || isSavingQuick) return;
    setIsSavingQuick(true);
    try {
      await onQuickCreateMeeting({
        title: quickDraft.title.trim() || 'Meeting',
        date: quickDraft.date,
        time: quickDraft.time,
        durationMins: quickDraft.durationMins,
      });
      setQuickDraft(null);
    } finally {
      setIsSavingQuick(false);
    }
  };

  const copyInviteLink = (roomId: string) => {
    const url = `${window.location.origin}/invite/${roomId}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedId(roomId);
    setTimeout(() => {
      setCopiedId((prev) => (prev === roomId ? null : prev));
    }, 2000);
  };

  const quickDraftConflicts = useMemo(() => {
    if (!quickDraft) return [];
    const draftStart = new Date(`${quickDraft.date}T${quickDraft.time}`).getTime();
    if (Number.isNaN(draftStart)) return [];
    const draftEnd = draftStart + quickDraft.durationMins * 60000;
    const dayStart = startOfDay(new Date(draftStart));
    const dayEnd = endOfDay(new Date(draftStart));
    return expandMeetingOccurrencesInRange(filteredBaseMeetings, dayStart, dayEnd, 10).filter((m) => {
      const mStart = m.startTime.getTime();
      const mEnd = m.endTime ? m.endTime.getTime() : mStart + 30 * 60000;
      return mStart < draftEnd && mEnd > draftStart;
    });
  }, [quickDraft, filteredBaseMeetings]);

  const normalizedSwitchView: 'week' | 'month' | 'agenda' =
    calendarView === 'month' ? 'month' : calendarView === 'agenda' || calendarView === 'day' ? 'agenda' : 'week';

  return (
    <div className="space-y-6 flex flex-col">
      {/* Clean Editorial Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-3xl sm:text-4xl font-light text-slate-900 tracking-tight leading-none">
            {format(selectedDate, 'MMMM yyyy')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 tabular-nums pt-0.5">{weekSubtitle}</p>
        </div>

        <button
          type="button"
          onClick={() =>
            onOpenFullScheduler({
              date: format(selectedDate, 'yyyy-MM-dd'),
            })
          }
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <Plus size={15} />
          <span>Schedule Meeting</span>
        </button>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-xl border border-neutral-200/80 bg-white p-0.5">
          <button
            type="button"
            onClick={() => handleNavigate(-1)}
            aria-label="Previous"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <ChevronLeft size={15} />
          </button>
          <button
            type="button"
            onClick={() => onSelectDate(new Date())}
            className={cn(
              'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              isToday(selectedDate)
                ? 'text-slate-900'
                : 'text-emerald-800 hover:bg-emerald-50/70'
            )}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => handleNavigate(1)}
            aria-label="Next"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <ChevronRight size={15} />
          </button>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-xl border border-neutral-200/80 bg-stone-50/80">
          {(
            [
              { id: 'week', label: 'Week' },
              { id: 'month', label: 'Month' },
              { id: 'agenda', label: 'Agenda' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeView(tab.id)}
              className={cn(
                'px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                normalizedSwitchView === tab.id
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Week View */}
      {normalizedSwitchView === 'week' && (
        <div className="space-y-6">
          {/* Mobile (<640px): Day Strip + Selected Day Agenda */}
          <div className="sm:hidden space-y-3">
            <div className="flex items-stretch gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {weekColumns.map((day) => {
                const dayIsToday = isToday(day);
                const daySelected = isSameDay(day, selectedDate);
                const count = weekOccurrences.filter((m) => isSameDay(m.startTime, day)).length;
                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    onClick={() => onSelectDate(day)}
                    className={cn(
                      'flex-1 min-w-[54px] py-2.5 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer',
                      daySelected
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : dayIsToday
                          ? 'bg-emerald-50/70 border-emerald-200/70 text-emerald-900'
                          : 'bg-white border-neutral-200/70 text-slate-700'
                    )}
                  >
                    <span className={cn('text-[10px] font-medium uppercase whitespace-nowrap', daySelected ? 'text-white/75' : 'text-slate-400')}>
                      {format(day, 'EEE')}
                    </span>
                    <span className="text-base font-medium tabular-nums leading-tight">
                      {format(day, 'd')}
                    </span>
                    <span className={cn('w-1 h-1 rounded-full mt-0.5', count > 0 ? (daySelected ? 'bg-white' : 'bg-emerald-600') : 'bg-transparent')} />
                  </button>
                );
              })}
            </div>

            {(() => {
              const activeDay = weekColumns.find((d) => isSameDay(d, selectedDate)) || selectedDate;
              const dayEvents = weekOccurrences
                .filter((m) => isSameDay(m.startTime, activeDay))
                .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
              return (
                <div className="rounded-2xl p-4 bg-white border border-neutral-200/70 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900">
                      {isToday(activeDay) ? `Today · ${format(activeDay, 'EEE, MMM d')}` : format(activeDay, 'EEEE, MMM d')}
                    </span>
                    <button
                      type="button"
                      onClick={() => openSlotScheduler(activeDay, 10, 0)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200/80 text-xs font-medium text-slate-700 hover:border-slate-400 cursor-pointer whitespace-nowrap"
                    >
                      <Plus size={12} />
                      <span>Book</span>
                    </button>
                  </div>
                  {dayEvents.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => openSlotScheduler(activeDay, 10, 0)}
                      className="w-full py-6 px-4 rounded-xl bg-stone-50/70 hover:bg-stone-100/70 text-xs text-slate-500 text-center cursor-pointer transition-colors"
                    >
                      Open day — tap to schedule
                    </button>
                  ) : (
                    <div className="space-y-2">
                      {dayEvents.map((m) => {
                        const occKey = m.occurrenceKey || m.id;
                        const isPicked = (selectedMeeting?.occurrenceKey || selectedMeeting?.id) === occKey;
                        const recLabel = getRecurrenceShortLabel(m.recurrence);
                        return (
                          <button
                            key={occKey}
                            type="button"
                            onClick={() => setSelectedMeetingKey(occKey)}
                            className={cn(
                              'w-full text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-0.5',
                              isPicked
                                ? 'bg-slate-900 border-slate-900 text-white'
                                : 'bg-stone-50/60 border-neutral-200/70 text-slate-900'
                            )}
                          >
                            <p className={cn('text-[11px] tabular-nums flex items-center gap-1.5', isPicked ? 'text-white/75' : 'text-slate-500')}>
                              <span>{format(m.startTime, 'h:mm a')}</span>
                              {recLabel && (
                                <span className="inline-flex items-center gap-1">
                                  <span>·</span>
                                  <Repeat size={10} />
                                  <span>{recLabel}</span>
                                </span>
                              )}
                            </p>
                            <p className="text-sm font-medium leading-snug">{m.title}</p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Desktop & Tablet: Clean Single-Elevation Hairline Week Grid */}
          <div className="hidden sm:block bg-white border border-neutral-200/80 rounded-2xl overflow-hidden">
            <div
              className={cn(
                'grid divide-x divide-neutral-200/70',
                weekColumns.length <= 5
                  ? 'grid-cols-5'
                  : weekColumns.length === 6
                    ? 'grid-cols-6'
                    : 'grid-cols-7'
              )}
            >
              {weekColumns.map((day) => {
                const dayIsToday = isToday(day);
                const daySelected = isSameDay(day, selectedDate);
                const dayEvents = weekOccurrences
                  .filter((m) => isSameDay(m.startTime, day))
                  .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

                return (
                  <div
                    key={day.toISOString()}
                    onClick={() => onSelectDate(day)}
                    className={cn(
                      'p-4 flex flex-col min-h-[210px] transition-colors cursor-pointer min-w-0 group',
                      dayIsToday
                        ? 'bg-emerald-50/25'
                        : daySelected
                          ? 'bg-stone-50/70'
                          : 'bg-white hover:bg-stone-50/50'
                    )}
                  >
                    {/* Day Header */}
                    <div className="flex items-center justify-between gap-2 pb-3 mb-2 border-b border-neutral-200/60 min-w-0">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span
                          className={cn(
                            'text-[11px] font-medium uppercase tracking-wide whitespace-nowrap',
                            dayIsToday ? 'text-emerald-800' : 'text-slate-400'
                          )}
                        >
                          {format(day, 'EEE')}
                        </span>
                        <span
                          className={cn(
                            'text-base font-medium tabular-nums leading-none',
                            dayIsToday ? 'text-emerald-800' : 'text-slate-900'
                          )}
                        >
                          {format(day, 'd')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectDate(day);
                          openSlotScheduler(day, 10, 0);
                        }}
                        aria-label={`Schedule on ${format(day, 'MMM d')}`}
                        className="opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-stone-100 cursor-pointer"
                      >
                        <Plus size={13} />
                      </button>
                    </div>

                    {/* Events */}
                    <div className="space-y-1.5 flex-1 flex flex-col">
                      {dayEvents.length === 0 ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectDate(day);
                            openSlotScheduler(day, 10, 0);
                          }}
                          className="w-full py-2 px-2 rounded-lg text-[11px] text-slate-400 hover:text-slate-700 hover:bg-stone-100/70 transition-colors cursor-pointer text-left whitespace-nowrap opacity-0 group-hover:opacity-100"
                        >
                          + Add session
                        </button>
                      ) : (
                        dayEvents.map((m) => {
                          const occKey = m.occurrenceKey || m.id;
                          const isPicked = (selectedMeeting?.occurrenceKey || selectedMeeting?.id) === occKey;
                          const recLabel = getRecurrenceShortLabel(m.recurrence);
                          return (
                            <button
                              key={occKey}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectDate(day);
                                setSelectedMeetingKey(occKey);
                              }}
                              className={cn(
                                'w-full text-left px-2.5 py-2 rounded-xl border transition-colors cursor-pointer space-y-0.5',
                                isPicked
                                  ? 'bg-slate-900 border-slate-900 text-white'
                                  : 'bg-stone-50/70 border-neutral-200/70 text-slate-900 hover:border-slate-400'
                              )}
                            >
                              <p
                                className={cn(
                                  'text-[11px] tabular-nums whitespace-nowrap flex items-center gap-1',
                                  isPicked ? 'text-white/75' : 'text-slate-500'
                                )}
                              >
                                <span>{format(m.startTime, 'h:mm a')}</span>
                                {recLabel && (
                                  <Repeat size={10} className={cn('shrink-0', isPicked ? 'text-emerald-300' : 'text-emerald-700')} />
                                )}
                              </p>
                              <p className="text-xs font-medium leading-snug line-clamp-2 break-words">
                                {m.title}
                              </p>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Lower Summary Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 bg-white border border-neutral-200/80 rounded-2xl p-6 flex flex-col justify-between gap-5">
              {selectedMeeting ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <p className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-slate-600">{selectedMeeting.roomId}</span>
                        {isRecurringRule(selectedMeeting.recurrence) && (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <span>·</span>
                            <Repeat size={11} />
                            <span>{getRecurrenceShortLabel(selectedMeeting.recurrence)}</span>
                          </span>
                        )}
                      </p>
                      <h3 className="text-xl sm:text-2xl font-normal tracking-tight text-slate-900 leading-snug break-words">
                        {selectedMeeting.title}
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-500 tabular-nums">
                        {isToday(selectedMeeting.startTime)
                          ? 'Today'
                          : format(selectedMeeting.startTime, 'EEE')}
                        , {format(selectedMeeting.startTime, 'MMM d')} ·{' '}
                        {format(selectedMeeting.startTime, 'h:mm a')} –{' '}
                        {format(
                          selectedMeeting.endTime ||
                            new Date(selectedMeeting.startTime.getTime() + 45 * 60000),
                          'h:mm a'
                        )}
                        {' · '}Host: {selectedMeeting.hostName}
                      </p>
                    </div>
                  </div>

                  {selectedMeeting.description && (
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed line-clamp-2">
                      {selectedMeeting.description}
                    </p>
                  )}

                  <div className="pt-4 border-t border-neutral-200/60 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onJoinMeeting(selectedMeeting.roomId)}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Video size={14} />
                        <span>Join Room</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenNotes) onOpenNotes(findBaseMeeting(selectedMeeting));
                          else setInspectedMeeting(selectedMeeting);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-neutral-200/80 bg-white hover:border-slate-400 text-slate-700 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <FileText size={13} className="text-slate-400" />
                        <span>Notes</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      <button
                        type="button"
                        onClick={() => copyInviteLink(selectedMeeting.roomId)}
                        className="px-2.5 py-1.5 rounded-lg hover:bg-stone-100 hover:text-slate-900 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {copiedId === selectedMeeting.roomId ? (
                          <Check size={13} className="text-emerald-700" />
                        ) : (
                          <Copy size={13} />
                        )}
                        <span>{copiedId === selectedMeeting.roomId ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onInviteMeeting(findBaseMeeting(selectedMeeting))}
                        className="px-2.5 py-1.5 rounded-lg hover:bg-stone-100 hover:text-slate-900 flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <UserPlus size={13} />
                        <span>Invite</span>
                      </button>
                      {!selectedMeeting.isKomu && (
                        <button
                          type="button"
                          onClick={() => onEditMeeting(findBaseMeeting(selectedMeeting))}
                          className="p-1.5 rounded-lg hover:bg-stone-100 hover:text-slate-900 cursor-pointer"
                          title="Edit meeting"
                        >
                          <Edit2 size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteMeeting(selectedMeeting.seriesId || selectedMeeting.id)}
                        className="p-1.5 rounded-lg hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        title="Delete meeting"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs text-slate-500">{format(selectedDate, 'EEEE, MMM d')}</p>
                    <p className="text-lg font-normal text-slate-900">No session scheduled</p>
                    <p className="text-xs text-slate-500">This day is completely open.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSlotScheduler(selectedDate, 10, 0)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer whitespace-nowrap self-start sm:self-center"
                  >
                    <Plus size={14} />
                    <span>Book Slot</span>
                  </button>
                </div>
              )}
            </div>

            {/* Open Windows Card */}
            <div className="lg:col-span-4 bg-white border border-neutral-200/80 rounded-2xl p-6 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-900">
                  {isToday(selectedDate) ? 'Open Today' : `Open ${format(selectedDate, 'EEE')}`}
                </span>
                <span className="text-xs text-slate-400 tabular-nums">
                  {openSlotsToday.length} {openSlotsToday.length === 1 ? 'window' : 'windows'}
                </span>
              </div>
              <div className="space-y-2 flex-1 flex flex-col justify-center">
                {openSlotsToday.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => openSlotScheduler(selectedDate, 13, 0)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-50/70 hover:bg-emerald-50/60 border border-neutral-200/60 hover:border-emerald-200/70 text-left text-xs font-medium text-slate-600 hover:text-emerald-800 transition-colors cursor-pointer flex items-center justify-between gap-2"
                  >
                    <span className="tabular-nums">{slot}</span>
                    <Plus size={12} className="shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Month Grid View */}
      {normalizedSwitchView === 'month' && (
        <MonthGridView
          selectedDate={selectedDate}
          occurrences={monthGridOccurrences}
          onInspectMeeting={(m) => {
            setSelectedMeetingKey(m.occurrenceKey || m.id);
            setInspectedMeeting(m);
          }}
          onAddAtDate={(d) => openSlotScheduler(d, 10, 0)}
          onOpenDayView={(d) => {
            onSelectDate(d);
            onChangeView('week');
          }}
        />
      )}

      {/* Agenda List View (Upcoming + Recurring over next 60 days) */}
      {normalizedSwitchView === 'agenda' && (
        <div className="bg-white border border-neutral-200/80 rounded-2xl overflow-hidden">
          {agendaOccurrences.length === 0 ? (
            <div className="py-14 px-6 text-center space-y-2.5">
              <CalendarIcon size={22} className="mx-auto text-slate-300" />
              <p className="text-base font-medium text-slate-900">Your agenda is clear</p>
              <p className="text-xs text-slate-500">
                Schedule a session or recurring call to see it listed here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-200/60">
              {agendaOccurrences.map((m) => {
                const occKey = m.occurrenceKey || m.id;
                const recLabel = getRecurrenceShortLabel(m.recurrence);
                return (
                  <div
                    key={occKey}
                    onClick={() => {
                      onSelectDate(m.startTime);
                      setSelectedMeetingKey(occKey);
                      setInspectedMeeting(m);
                    }}
                    className="px-5 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-stone-50/70 transition-colors cursor-pointer"
                  >
                    <div className="flex items-start sm:items-center gap-4 min-w-0">
                      <div className="w-28 shrink-0 tabular-nums">
                        <p className={cn('text-xs font-medium', isToday(m.startTime) ? 'text-emerald-800' : 'text-slate-900')}>
                          {isToday(m.startTime) ? 'Today' : format(m.startTime, 'EEE, MMM d')}
                        </p>
                        <p className="text-xs text-slate-500">{format(m.startTime, 'h:mm a')}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{m.title}</p>
                        <p className="text-xs text-slate-500 truncate flex items-center gap-1.5 mt-0.5">
                          <span>{m.hostName}</span>
                          <span>·</span>
                          <span className="font-mono text-[11px]">{m.roomId}</span>
                          {recLabel && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <span>·</span>
                              <Repeat size={11} />
                              <span>{recLabel}</span>
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          copyInviteLink(m.roomId);
                        }}
                        className="p-2 rounded-xl border border-neutral-200/70 text-slate-500 hover:text-slate-900 hover:border-slate-400 transition-colors cursor-pointer"
                        title="Copy invite link"
                      >
                        {copiedId === m.roomId ? <Check size={13} className="text-emerald-700" /> : <Copy size={13} />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJoinMeeting(m.roomId);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-stone-100 hover:bg-slate-900 text-slate-800 hover:text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Join →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Quick Click-Slot Scheduling Modal */}
      {quickDraft && (
        <div
          className="fixed inset-0 z-[210] bg-slate-900/20 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setQuickDraft(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-neutral-200/80 shadow-xl p-6 space-y-5"
          >
            <div className="w-10 h-1 rounded-full bg-neutral-200 mx-auto sm:hidden -mt-2" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-slate-900 tracking-tight">Quick Schedule</h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {format(new Date(`${quickDraft.date}T${quickDraft.time}`), 'EEE, MMM d')} ·{' '}
                  {formatSlotTimeLabel(quickDraft.time)} ({formatDurationLabel(quickDraft.durationMins)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickDraft(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-stone-100 cursor-pointer"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleQuickSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="quick-cal-title" className="block text-xs font-medium text-slate-600">
                  Meeting title
                </label>
                <input
                  id="quick-cal-title"
                  type="text"
                  autoFocus
                  required
                  placeholder="e.g. Weekly Design Sync"
                  value={quickDraft.title}
                  onChange={(e) =>
                    setQuickDraft((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                  }
                  className="w-full px-3.5 py-2.5 bg-white border border-neutral-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label htmlFor="quick-cal-date" className="block text-[11px] font-medium text-slate-500">
                    Date
                  </label>
                  <input
                    id="quick-cal-date"
                    type="date"
                    value={quickDraft.date}
                    onChange={(e) =>
                      setQuickDraft((prev) => (prev ? { ...prev, date: e.target.value } : prev))
                    }
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-xl text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-700/50"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="quick-cal-time" className="block text-[11px] font-medium text-slate-500">
                    Start time
                  </label>
                  <input
                    id="quick-cal-time"
                    type="time"
                    value={quickDraft.time}
                    onChange={(e) =>
                      setQuickDraft((prev) => (prev ? { ...prev, time: e.target.value } : prev))
                    }
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-xl text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-700/50"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-slate-500">Duration</span>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {QUICK_DURATIONS.map((d) => (
                    <button
                      key={d.mins}
                      type="button"
                      onClick={() =>
                        setQuickDraft((prev) => (prev ? { ...prev, durationMins: d.mins } : prev))
                      }
                      className={cn(
                        'py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums border',
                        quickDraft.durationMins === d.mins
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-neutral-200/70 text-slate-700 hover:border-slate-400'
                      )}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              {quickDraftConflicts.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-amber-50/70 border border-amber-200/70 text-amber-900 text-xs flex items-center gap-2">
                  <Clock size={14} className="shrink-0" />
                  <span className="truncate">
                    Overlaps with {quickDraftConflicts[0].title} ({format(quickDraftConflicts[0].startTime, 'h:mm a')})
                  </span>
                </div>
              )}

              <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const snap = quickDraft;
                    setQuickDraft(null);
                    onOpenFullScheduler({
                      date: snap.date,
                      time: snap.time,
                      durationMins: snap.durationMins,
                      title: snap.title,
                    });
                  }}
                  className="px-2.5 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-50/70 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  Repeat &amp; more options
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickDraft(null)}
                    className="px-3.5 py-2 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingQuick || !quickDraft.title.trim()}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    {isSavingQuick ? 'Saving…' : 'Schedule & copy link'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspected Meeting Modal */}
      {inspectedMeeting && (
        <div
          className="fixed inset-0 z-[210] bg-slate-900/20 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setInspectedMeeting(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-neutral-200/80 shadow-xl p-6 space-y-5"
          >
            <div className="w-10 h-1 rounded-full bg-neutral-200 mx-auto sm:hidden -mt-2" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h3 className="text-xl font-normal tracking-tight text-slate-900 break-words">
                  {inspectedMeeting.title}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    {format(inspectedMeeting.startTime, 'EEE, MMM d, yyyy')} ·{' '}
                    {format(inspectedMeeting.startTime, 'h:mm a')} –{' '}
                    {format(
                      inspectedMeeting.endTime ||
                        new Date(inspectedMeeting.startTime.getTime() + 45 * 60000),
                      'h:mm a'
                    )}
                  </span>
                  {isRecurringRule(inspectedMeeting.recurrence) && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                      <span>·</span>
                      <Repeat size={11} />
                      <span>{getRecurrenceShortLabel(inspectedMeeting.recurrence)}</span>
                    </span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedMeeting(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-stone-100 cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {inspectedMeeting.description && (
              <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                {inspectedMeeting.description}
              </p>
            )}

            <div className="flex items-center justify-between text-xs text-slate-500 border-t border-b border-neutral-200/60 py-2.5">
              <span>Host: {inspectedMeeting.hostName}</span>
              <span className="font-mono text-slate-700">{inspectedMeeting.roomId}</span>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const room = inspectedMeeting.roomId;
                    setInspectedMeeting(null);
                    onJoinMeeting(room);
                  }}
                  className="flex-1 py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Video size={14} />
                  <span>Join Room</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyInviteLink(inspectedMeeting.roomId)}
                  className="py-2.5 px-4 border border-neutral-200/80 hover:border-slate-400 text-slate-800 rounded-xl text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedId === inspectedMeeting.roomId ? (
                    <Check size={14} className="text-emerald-700" />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>{copiedId === inspectedMeeting.roomId ? 'Copied' : 'Copy link'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const base = findBaseMeeting(inspectedMeeting);
                    setInspectedMeeting(null);
                    onInviteMeeting(base);
                  }}
                  className="py-2 px-2 bg-stone-50 hover:bg-stone-100 text-slate-700 rounded-xl text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <UserPlus size={13} />
                  <span>Invite</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const base = findBaseMeeting(inspectedMeeting);
                    setInspectedMeeting(null);
                    onEditMeeting(base);
                  }}
                  className="py-2 px-2 bg-stone-50 hover:bg-stone-100 text-slate-700 rounded-xl text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Edit2 size={13} />
                  <span>Edit</span>
                </button>
                <a
                  href={getGoogleCalendarUrl({
                    title: inspectedMeeting.title,
                    description: inspectedMeeting.description,
                    location: `${window.location.origin}/meeting/${inspectedMeeting.roomId}`,
                    startTime: inspectedMeeting.startTime,
                    endTime: inspectedMeeting.endTime,
                    roomId: inspectedMeeting.roomId,
                    organizerName: inspectedMeeting.hostName,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-2 px-2 bg-stone-50 hover:bg-stone-100 text-slate-700 rounded-xl text-[11px] font-medium transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <ExternalLink size={13} />
                  <span>Google</span>
                </a>
                <button
                  type="button"
                  onClick={() =>
                    downloadICSFile({
                      title: inspectedMeeting.title,
                      description: inspectedMeeting.description,
                      location: `${window.location.origin}/meeting/${inspectedMeeting.roomId}`,
                      startTime: inspectedMeeting.startTime,
                      endTime: inspectedMeeting.endTime,
                      roomId: inspectedMeeting.roomId,
                      organizerName: inspectedMeeting.hostName,
                    })
                  }
                  className="py-2 px-2 bg-stone-50 hover:bg-stone-100 text-slate-700 rounded-xl text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Download size={13} />
                  <span>.ICS</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const id = inspectedMeeting.seriesId || inspectedMeeting.id;
                  setInspectedMeeting(null);
                  onDeleteMeeting(id);
                }}
                className="w-full py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Trash2 size={13} />
                <span>
                  {isRecurringRule(inspectedMeeting.recurrence)
                    ? 'Delete recurring series'
                    : 'Delete meeting'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MonthGridView({
  selectedDate,
  occurrences,
  onInspectMeeting,
  onAddAtDate,
  onOpenDayView,
}: {
  selectedDate: Date;
  occurrences: CalendarMeetingItem[];
  onInspectMeeting: (m: CalendarMeetingItem) => void;
  onAddAtDate: (d: Date) => void;
  onOpenDayView: (d: Date) => void;
}) {
  const firstDay = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1).getDay();
  const totalCells = 42;
  const daysHeader = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const nowMs = Date.now();

  return (
    <div className="bg-white border border-neutral-200/80 rounded-2xl overflow-hidden flex flex-col">
      <div className="grid grid-cols-7 border-b border-neutral-200/70 bg-stone-50/70">
        {daysHeader.map((day) => (
          <div
            key={day}
            className="py-2.5 sm:py-3 text-center text-[10px] sm:text-[11px] font-medium text-slate-400 uppercase tracking-wider"
          >
            <span className="sm:hidden">{day.charAt(0)}</span>
            <span className="hidden sm:inline">{day}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 auto-rows-fr divide-x divide-y divide-neutral-200/60">
        {Array.from({ length: totalCells }).map((_, i) => {
          const dateNum = i - firstDay + 1;
          const d = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), dateNum);
          const isDiffMonth = d.getMonth() !== selectedDate.getMonth();
          const isTodayCell = isToday(d);

          const dayMeetings = occurrences
            .filter((m) => isSameDay(m.startTime, d))
            .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

          return (
            <div
              key={i}
              onClick={() => onAddAtDate(d)}
              className={cn(
                'min-h-[68px] sm:min-h-[108px] lg:min-h-[118px] p-1 sm:p-2.5 transition-colors group relative cursor-pointer flex flex-col gap-1',
                isDiffMonth ? 'bg-stone-50/50 text-slate-300' : 'bg-white hover:bg-stone-50/60'
              )}
            >
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDayView(d);
                  }}
                  className={cn(
                    'text-[11px] sm:text-xs font-medium w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-lg transition-colors tabular-nums cursor-pointer',
                    isTodayCell
                      ? 'bg-emerald-700 text-white'
                      : isDiffMonth
                        ? 'text-slate-300 font-normal'
                        : 'text-slate-800 hover:bg-stone-100'
                  )}
                  title="Open Week view"
                >
                  {d.getDate()}
                </button>
                <span className="hidden sm:inline-flex opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-stone-100">
                  <Plus size={12} />
                </span>
              </div>

              {/* Mobile indicators */}
              {dayMeetings.length > 0 && (
                <div className="sm:hidden flex flex-wrap items-center gap-0.5 px-0.5 pt-0.5">
                  {dayMeetings.slice(0, 3).map((m) => (
                    <button
                      key={m.occurrenceKey || m.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectMeeting(m);
                      }}
                      className="w-1.5 h-1.5 rounded-full bg-emerald-600"
                      aria-label={m.title}
                    />
                  ))}
                  {dayMeetings.length > 3 && (
                    <span className="text-[9px] text-emerald-700 font-semibold leading-none">+</span>
                  )}
                </div>
              )}

              {/* Desktop / Tablet events */}
              <div className="hidden sm:block space-y-1">
                {dayMeetings.slice(0, 3).map((m) => {
                  const endMs = m.endTime ? m.endTime.getTime() : m.startTime.getTime() + 30 * 60000;
                  const isPast = endMs < nowMs;
                  const isLive = nowMs >= m.startTime.getTime() && nowMs <= endMs;
                  const recurring = isRecurringRule(m.recurrence);

                  return (
                    <button
                      key={m.occurrenceKey || m.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectMeeting(m);
                      }}
                      className={cn(
                        'w-full text-left text-[11px] px-2 py-1 rounded-lg transition-colors flex items-center gap-1.5 truncate cursor-pointer',
                        isLive
                          ? 'bg-emerald-700 text-white'
                          : isPast
                            ? 'bg-stone-50 text-slate-400 hover:bg-stone-100'
                            : 'bg-stone-100/80 text-slate-800 hover:bg-stone-200/70'
                      )}
                    >
                      <span
                        className={cn(
                          'text-[10px] tabular-nums shrink-0 font-medium',
                          isLive ? 'text-emerald-100' : isPast ? 'text-slate-400' : 'text-slate-500'
                        )}
                      >
                        {format(m.startTime, 'h:mm')}
                      </span>
                      <span className="truncate font-medium flex-1">{m.title}</span>
                      {recurring && (
                        <Repeat
                          size={9}
                          className={cn('shrink-0', isLive ? 'text-emerald-100' : 'text-emerald-700')}
                        />
                      )}
                    </button>
                  );
                })}
                {dayMeetings.length > 3 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenDayView(d);
                    }}
                    className="text-[10px] font-medium text-emerald-700 hover:underline px-1 cursor-pointer"
                  >
                    +{dayMeetings.length - 3} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
