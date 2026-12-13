import React, { useEffect, useMemo, useState } from 'react';
import {
  addDays,
  endOfWeek,
  format,
  isSameDay,
  isToday,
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
  Trash2,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { downloadICSFile, getGoogleCalendarUrl } from '../utils/calendarExport';

export interface CalendarMeetingItem {
  id: string;
  title: string;
  description?: string;
  startTime: Date;
  endTime?: Date;
  recurrence?: 'none' | 'daily' | 'weekly' | 'monthly';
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
    return ['10:00 AM – 12:00 PM', '2:00 PM – 4:30 PM'];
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
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quickDraft, setQuickDraft] = useState<{
    date: string;
    time: string;
    durationMins: number;
    title: string;
  } | null>(null);
  const [isSavingQuick, setIsSavingQuick] = useState(false);
  const [inspectedMeeting, setInspectedMeeting] = useState<CalendarMeetingItem | null>(null);

  const filteredMeetings = useMemo(
    () =>
      meetings
        .filter((m) => showAllEvents || m.isMeeting !== false)
        .sort((a, b) => a.startTime.getTime() - b.startTime.getTime()),
    [meetings, showAllEvents]
  );

  // Compute Monday–Friday (and include weekend days only if they have scheduled sessions)
  const weekMonday = useMemo(
    () => startOfWeek(selectedDate, { weekStartsOn: 1 }),
    [selectedDate]
  );

  const weekColumns = useMemo(() => {
    const monToFri = Array.from({ length: 5 }, (_, i) => addDays(weekMonday, i));
    const sat = addDays(weekMonday, 5);
    const sun = addDays(weekMonday, 6);
    const hasSat = filteredMeetings.some((m) => isSameDay(m.startTime, sat));
    const hasSun = filteredMeetings.some((m) => isSameDay(m.startTime, sun));
    const list = [...monToFri];
    if (hasSat) list.push(sat);
    if (hasSun) list.push(sun);
    return list;
  }, [weekMonday, filteredMeetings]);

  const weekMeetings = useMemo(() => {
    const end = endOfWeek(weekMonday, { weekStartsOn: 1 });
    return filteredMeetings.filter(
      (m) => m.startTime.getTime() >= weekMonday.getTime() && m.startTime.getTime() <= end.getTime()
    );
  }, [weekMonday, filteredMeetings]);

  const selectedMeeting = useMemo(() => {
    if (selectedMeetingId) {
      const found = filteredMeetings.find((m) => m.id === selectedMeetingId);
      if (found) return found;
    }
    const todayMatch = filteredMeetings.find((m) => isSameDay(m.startTime, selectedDate));
    if (todayMatch) return todayMatch;
    if (weekMeetings.length > 0) return weekMeetings[0];
    const now = Date.now();
    return filteredMeetings.find((m) => m.startTime.getTime() >= now) || filteredMeetings[0] || null;
  }, [selectedMeetingId, filteredMeetings, selectedDate, weekMeetings]);

  const openFocusHours = useMemo(() => {
    const totalBusyMins = weekMeetings.reduce((acc, m) => {
      const endMs = m.endTime ? m.endTime.getTime() : m.startTime.getTime() + 45 * 60000;
      return acc + Math.max(15, Math.round((endMs - m.startTime.getTime()) / 60000));
    }, 0);
    return Math.max(0, Math.round((40 * 60 - totalBusyMins) / 60));
  }, [weekMeetings]);

  const weekSubtitle = useMemo(() => {
    const fri = addDays(weekMonday, 4);
    const rangeStr =
      weekMonday.getMonth() === fri.getMonth()
        ? `${format(weekMonday, 'MMM d')} – ${format(fri, 'd')}`
        : `${format(weekMonday, 'MMM d')} – ${format(fri, 'MMM d')}`;
    const count = weekMeetings.length;
    return `Week of ${rangeStr} · ${count} ${count === 1 ? 'session' : 'sessions'} scheduled, ${openFocusHours} hrs of open focus time.`;
  }, [weekMonday, weekMeetings.length, openFocusHours]);

  const activeDayMeetings = useMemo(
    () => filteredMeetings.filter((m) => isSameDay(m.startTime, selectedDate)),
    [filteredMeetings, selectedDate]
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
    return filteredMeetings.filter((m) => {
      const mStart = m.startTime.getTime();
      const mEnd = m.endTime ? m.endTime.getTime() : mStart + 30 * 60000;
      return mStart < draftEnd && mEnd > draftStart;
    });
  }, [quickDraft, filteredMeetings]);

  const normalizedSwitchView: 'week' | 'month' | 'agenda' =
    calendarView === 'month' ? 'month' : calendarView === 'agenda' || calendarView === 'day' ? 'agenda' : 'week';

  return (
    <div className="space-y-6 flex flex-col">
      {/* Editorial Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-serif text-3xl sm:text-[36px] font-semibold text-[#181326] tracking-tight leading-tight">
            {format(selectedDate, 'MMMM yyyy')}
          </h2>
          <p className="text-xs sm:text-sm text-[#645D75]">{weekSubtitle}</p>
        </div>

        <button
          type="button"
          onClick={() =>
            onOpenFullScheduler({
              date: format(selectedDate, 'yyyy-MM-dd'),
            })
          }
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#5B2E91] hover:bg-[#4A2378] text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto shadow-xs"
        >
          <Plus size={15} />
          <span>Schedule Meeting</span>
        </button>
      </div>

      {/* Controls Bar: < Today > on left, Week | Month | Agenda on right */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-full border border-[#EAE5F3] bg-white px-2 py-1">
          <button
            type="button"
            onClick={() => handleNavigate(-1)}
            aria-label="Previous"
            className="p-1.5 rounded-full text-[#6E677D] hover:text-[#181326] hover:bg-[#F5F1FC] transition-colors cursor-pointer"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            onClick={() => onSelectDate(new Date())}
            className={cn(
              'px-2.5 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              isToday(selectedDate)
                ? 'text-[#181326]'
                : 'text-[#5B2E91] hover:bg-[#F5F1FC]'
            )}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => handleNavigate(1)}
            aria-label="Next"
            className="p-1.5 rounded-full text-[#6E677D] hover:text-[#181326] hover:bg-[#F5F1FC] transition-colors cursor-pointer"
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="inline-flex items-center p-1 rounded-full border border-[#EAE5F3] bg-white">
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
                'px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                normalizedSwitchView === tab.id
                  ? 'bg-[#EFEAF9] text-[#5B2E91]'
                  : 'text-[#645D75] hover:text-[#181326]'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content Area */}
      {normalizedSwitchView === 'week' && (
        <div className="space-y-5 lg:space-y-6">
          {/* Mobile (<640px): Day switcher + spacious single-day card */}
          <div className="sm:hidden space-y-3">
            <div className="flex items-stretch gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {weekColumns.map((day) => {
                const dayIsToday = isToday(day);
                const daySelected = isSameDay(day, selectedDate);
                const count = filteredMeetings.filter((m) => isSameDay(m.startTime, day)).length;
                return (
                  <button
                    key={day.toISOString()}
                    type="button"
                    onClick={() => onSelectDate(day)}
                    className={cn(
                      'flex-1 min-w-[56px] py-2.5 px-1.5 rounded-2xl border flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer',
                      daySelected
                        ? 'bg-[#5B2E91] border-[#5B2E91] text-white'
                        : dayIsToday
                          ? 'bg-[#F5F1FC] border-[#D4C5EE] text-[#5B2E91]'
                          : 'bg-[#FAF8FD] border-[#F0ECF7] text-[#181326]'
                    )}
                  >
                    <span className={cn('text-[10px] font-medium uppercase whitespace-nowrap', daySelected ? 'text-white/80' : 'text-[#7D758F]')}>
                      {format(day, 'EEE')}
                    </span>
                    <span className="font-serif text-base font-semibold tabular-nums leading-tight">
                      {format(day, 'd')}
                    </span>
                    <span className={cn('w-1.5 h-1.5 rounded-full mt-0.5', count > 0 ? (daySelected ? 'bg-white' : 'bg-[#5B2E91]') : 'bg-transparent')} />
                  </button>
                );
              })}
            </div>

            {(() => {
              const activeDay = weekColumns.find((d) => isSameDay(d, selectedDate)) || selectedDate;
              const dayEvents = filteredMeetings
                .filter((m) => isSameDay(m.startTime, activeDay))
                .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
              return (
                <div className="rounded-2xl p-4 bg-[#FAF8FD] border border-[#EAE5F3] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-serif text-base font-semibold text-[#181326]">
                      {isToday(activeDay) ? `Today · ${format(activeDay, 'EEE, MMM d')}` : format(activeDay, 'EEEE, MMM d')}
                    </span>
                    <button
                      type="button"
                      onClick={() => openSlotScheduler(activeDay, 10, 0)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white border border-[#EAE5F3] text-xs font-medium text-[#5B2E91] cursor-pointer whitespace-nowrap"
                    >
                      <Plus size={12} />
                      <span>Book</span>
                    </button>
                  </div>
                  {dayEvents.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => openSlotScheduler(activeDay, 10, 0)}
                      className="w-full py-3.5 px-4 rounded-xl bg-white hover:bg-[#F5F1FC] border border-[#EAE5F3] text-xs font-medium text-[#645D75] text-center cursor-pointer"
                    >
                      Open day — tap to schedule a session
                    </button>
                  ) : (
                    <div className="space-y-2">
                      {dayEvents.map((m) => {
                        const isPicked = selectedMeeting?.id === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setSelectedMeetingId(m.id)}
                            className={cn(
                              'w-full text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-1',
                              isPicked
                                ? 'bg-[#5B2E91] border-[#5B2E91] text-white'
                                : 'bg-white border-[#EAE5F3] text-[#181326]'
                            )}
                          >
                            <p className={cn('text-[11px] font-medium tabular-nums', isPicked ? 'text-[#E5DDF5]' : 'text-[#7D758F]')}>
                              {format(m.startTime, 'h:mm a')}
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

          {/* Tablet & Desktop: Full-Width Spacious Week Columns */}
          <div
            className={cn(
              'hidden sm:grid gap-3',
              weekColumns.length <= 5
                ? 'sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5'
                : weekColumns.length === 6
                  ? 'sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6'
                  : 'sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7'
            )}
          >
            {weekColumns.map((day, dayIdx) => {
              const dayIsToday = isToday(day);
              const daySelected = isSameDay(day, selectedDate);
              const dayEvents = filteredMeetings
                .filter((m) => isSameDay(m.startTime, day))
                .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

              return (
                <div
                  key={day.toISOString()}
                  onClick={() => onSelectDate(day)}
                  className={cn(
                    'rounded-2xl p-3.5 sm:p-4 flex flex-col min-h-[168px] sm:min-h-[205px] border transition-colors cursor-pointer min-w-0',
                    dayIsToday
                      ? 'bg-[#F5F1FC] border-[#D4C5EE]'
                      : daySelected
                        ? 'bg-[#FAF8FD] border-[#C9B7EB]'
                        : 'bg-[#FAF8FD] border-[#F0ECF7] hover:border-[#DFD6F1]'
                  )}
                >
                  {/* Day Column Header */}
                  <div className="flex items-center justify-between gap-2 pb-3 min-w-0">
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <span
                        className={cn(
                          'text-xs font-medium whitespace-nowrap',
                          dayIsToday ? 'text-[#5B2E91] font-semibold' : 'text-[#7D758F]'
                        )}
                      >
                        {format(day, 'EEE')}
                      </span>
                      <span
                        className={cn(
                          'font-serif text-lg font-semibold tabular-nums leading-none',
                          dayIsToday ? 'text-[#5B2E91]' : 'text-[#181326]'
                        )}
                      >
                        {format(day, 'd')}
                      </span>
                    </div>
                    {dayIsToday && (
                      <span className="px-2 py-0.5 rounded-full bg-white text-[10px] font-medium text-[#5B2E91] shadow-2xs shrink-0 whitespace-nowrap">
                        Today
                      </span>
                    )}
                  </div>

                  {/* Events or Focus/Open Slot Button */}
                  <div className="space-y-2 flex-1 flex flex-col">
                    {dayEvents.length === 0 ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectDate(day);
                          openSlotScheduler(day, 10, 0);
                        }}
                        className="w-full py-2.5 px-3 rounded-xl bg-white hover:bg-[#F5F1FC] border border-[#EAE5F3] text-xs font-medium text-[#7D758F] hover:text-[#5B2E91] transition-colors cursor-pointer text-center whitespace-nowrap truncate"
                      >
                        {dayIdx === 1 ? 'Focus Day' : 'Open Slot'}
                      </button>
                    ) : (
                      dayEvents.map((m) => {
                        const isPicked = selectedMeeting?.id === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectDate(day);
                              setSelectedMeetingId(m.id);
                            }}
                            className={cn(
                              'w-full text-left p-2.5 rounded-xl border transition-colors cursor-pointer space-y-1',
                              isPicked
                                ? 'bg-[#5B2E91] border-[#5B2E91] text-white shadow-xs'
                                : 'bg-white border-[#EAE5F3] text-[#181326] hover:border-[#D4C5EE]'
                            )}
                          >
                            <p
                              className={cn(
                                'text-[11px] font-medium tabular-nums whitespace-nowrap',
                                isPicked ? 'text-[#E5DDF5]' : 'text-[#7D758F]'
                              )}
                            >
                              {format(m.startTime, 'h:mm a')}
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

          {/* Lower Summary Row: Selected Session + Open Slots side-by-side */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 bg-white border border-[#EAE5F3] rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4">
              {selectedMeeting ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#EFEAF9] text-[#5B2E91] text-[11px] font-medium whitespace-nowrap">
                          Selected Session
                        </span>
                        <span className="px-2.5 py-0.5 rounded-lg bg-[#F8F6FC] font-mono text-[11px] text-[#6E677D] truncate max-w-[160px]">
                          {selectedMeeting.roomId}
                        </span>
                      </div>
                      <h3 className="font-serif text-xl sm:text-2xl font-semibold text-[#181326] leading-snug break-words">
                        {selectedMeeting.title}
                      </h3>
                      <p className="text-xs sm:text-[13px] text-[#645D75] tabular-nums">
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
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <div className="flex items-center -space-x-2">
                        {(Array.isArray(selectedMeeting.acceptedNames) &&
                        selectedMeeting.acceptedNames.length > 0
                          ? selectedMeeting.acceptedNames
                          : [selectedMeeting.hostName || 'Host']
                        )
                          .slice(0, 3)
                          .map((person, idx) => (
                            <span
                              key={`${person}-${idx}`}
                              className={cn(
                                'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-semibold ring-2 ring-white',
                                idx === 0
                                  ? 'bg-[#EFEAF9] text-[#5B2E91]'
                                  : idx === 1
                                    ? 'bg-[#F5F1FC] text-[#5B2E91]'
                                    : 'bg-[#E5DDF5] text-[#3D1F63]'
                              )}
                            >
                              {person.charAt(0).toUpperCase()}
                            </span>
                          ))}
                      </div>
                      <span className="text-xs text-[#645D75] whitespace-nowrap">
                        Host: {selectedMeeting.hostName}
                      </span>
                    </div>
                  </div>

                  {selectedMeeting.description && (
                    <p className="text-xs sm:text-[13px] text-[#645D75] leading-relaxed line-clamp-2">
                      {selectedMeeting.description}
                    </p>
                  )}

                  <div className="pt-3 border-t border-[#F0ECF7] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onJoinMeeting(selectedMeeting.roomId)}
                        className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-full bg-[#5B2E91] hover:bg-[#4A2378] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Video size={13} />
                        <span>Join Waiting Room</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (onOpenNotes) onOpenNotes(selectedMeeting);
                          else setInspectedMeeting(selectedMeeting);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full border border-[#EAE5F3] bg-white hover:bg-[#F5F1FC] text-[#181326] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <FileText size={13} className="text-[#6E677D]" />
                        <span>Notes</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1 text-xs text-[#7D758F]">
                      <button
                        type="button"
                        onClick={() => copyInviteLink(selectedMeeting.roomId)}
                        className="px-2.5 py-1.5 rounded-lg hover:bg-[#F5F1FC] hover:text-[#5B2E91] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {copiedId === selectedMeeting.roomId ? (
                          <Check size={13} className="text-[#5B2E91]" />
                        ) : (
                          <Copy size={13} />
                        )}
                        <span>{copiedId === selectedMeeting.roomId ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onInviteMeeting(selectedMeeting)}
                        className="px-2.5 py-1.5 rounded-lg hover:bg-[#F5F1FC] hover:text-[#5B2E91] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <UserPlus size={13} />
                        <span>Invite</span>
                      </button>
                      {!selectedMeeting.isKomu && (
                        <button
                          type="button"
                          onClick={() => onEditMeeting(selectedMeeting)}
                          className="p-1.5 rounded-lg hover:bg-[#F5F1FC] hover:text-[#5B2E91] cursor-pointer"
                          title="Edit meeting"
                        >
                          <Edit2 size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteMeeting(selectedMeeting.id)}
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
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#F5F1FC] text-[#5B2E91] text-[11px] font-medium">
                      {format(selectedDate, 'EEEE, MMM d')}
                    </span>
                    <p className="font-serif text-lg font-semibold text-[#181326]">
                      No session selected
                    </p>
                    <p className="text-xs text-[#645D75]">
                      Your calendar looks open on this day. Book a call anytime.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSlotScheduler(selectedDate, 10, 0)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#5B2E91] hover:bg-[#4A2378] text-white text-xs font-medium cursor-pointer whitespace-nowrap self-start sm:self-center"
                  >
                    <Plus size={13} />
                    <span>Book Slot</span>
                  </button>
                </div>
              )}
            </div>

            {/* Open Today Card */}
            <div className="lg:col-span-4 bg-white border border-[#EAE5F3] rounded-2xl p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#181326]">
                  {isToday(selectedDate) ? 'Open Today' : `Open ${format(selectedDate, 'EEE')}`}
                </span>
                <span className="text-xs font-medium text-[#5B2E91] tabular-nums">
                  {openSlotsToday.length} {openSlotsToday.length === 1 ? 'slot' : 'slots'}
                </span>
              </div>
              <div className="space-y-2 flex-1 flex flex-col justify-center">
                {openSlotsToday.map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => openSlotScheduler(selectedDate, 13, 0)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#FAF8FD] hover:bg-[#F5F1FC] border border-[#EAE5F3] text-left text-xs font-medium text-[#645D75] hover:text-[#5B2E91] transition-colors cursor-pointer flex items-center justify-between gap-2"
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
          meetings={filteredMeetings}
          onInspectMeeting={(m) => {
            setSelectedMeetingId(m.id);
            setInspectedMeeting(m);
          }}
          onAddAtDate={(d) => openSlotScheduler(d, 10, 0)}
          onOpenDayView={(d) => {
            onSelectDate(d);
            onChangeView('agenda');
          }}
        />
      )}

      {/* Agenda List View */}
      {normalizedSwitchView === 'agenda' && (
        <div className="bg-white border border-[#EAE5F3] rounded-2xl overflow-hidden">
          {filteredMeetings.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-3">
              <CalendarIcon size={24} className="mx-auto text-[#5B2E91]/60" />
              <p className="font-serif text-lg font-semibold text-[#181326]">
                Your agenda is clear
              </p>
              <p className="text-xs text-[#645D75]">
                Schedule a session to see it listed chronologically here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#F0ECF7]">
              {filteredMeetings.map((m) => (
                <div
                  key={m.id}
                  onClick={() => {
                    onSelectDate(m.startTime);
                    setSelectedMeetingId(m.id);
                    setInspectedMeeting(m);
                  }}
                  className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FAF8FD] transition-colors cursor-pointer"
                >
                  <div className="flex items-start sm:items-center gap-4 min-w-0">
                    <div className="w-24 shrink-0">
                      <p className="text-xs font-semibold text-[#5B2E91]">
                        {isToday(m.startTime) ? 'Today' : format(m.startTime, 'EEE, MMM d')}
                      </p>
                      <p className="text-xs text-[#645D75] tabular-nums">
                        {format(m.startTime, 'h:mm a')}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#181326] truncate">{m.title}</p>
                      <p className="text-xs text-[#645D75] truncate">
                        Host: {m.hostName} · {m.roomId}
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
                      className="p-2 rounded-full border border-[#EAE5F3] text-[#645D75] hover:text-[#5B2E91] hover:bg-[#F5F1FC] cursor-pointer"
                      title="Copy invite link"
                    >
                      {copiedId === m.roomId ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onJoinMeeting(m.roomId);
                      }}
                      className="px-4 py-2 rounded-full bg-[#EFEAF9] hover:bg-[#5B2E91] text-[#5B2E91] hover:text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Join →
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Quick Click-Slot Scheduling Modal */}
      {quickDraft && (
        <div
          className="fixed inset-0 z-[210] bg-[#181326]/25 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setQuickDraft(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[#EAE5F3] shadow-xl p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-serif text-xl font-semibold text-[#181326]">
                  Quick Schedule
                </h3>
                <p className="text-xs text-[#645D75] mt-0.5 tabular-nums">
                  {format(new Date(`${quickDraft.date}T${quickDraft.time}`), 'EEE, MMM d')} ·{' '}
                  {formatSlotTimeLabel(quickDraft.time)} ({formatDurationLabel(quickDraft.durationMins)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickDraft(null)}
                className="p-1.5 rounded-full text-[#6E677D] hover:text-[#181326] hover:bg-[#F5F1FC] cursor-pointer"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleQuickSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="quick-cal-title" className="block text-xs font-medium text-[#4B4358]">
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
                  className="w-full px-3.5 py-2.5 bg-[#F8F6FC] focus:bg-white border border-[#EAE5F3] rounded-xl text-sm text-[#181326] placeholder:text-[#9890A8] focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/25"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label htmlFor="quick-cal-date" className="block text-[11px] font-medium text-[#645D75]">
                    Date
                  </label>
                  <input
                    id="quick-cal-date"
                    type="date"
                    value={quickDraft.date}
                    onChange={(e) =>
                      setQuickDraft((prev) => (prev ? { ...prev, date: e.target.value } : prev))
                    }
                    className="w-full px-3 py-2 bg-[#F8F6FC] border border-[#EAE5F3] rounded-xl text-xs text-[#181326] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/25"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="quick-cal-time" className="block text-[11px] font-medium text-[#645D75]">
                    Start time
                  </label>
                  <input
                    id="quick-cal-time"
                    type="time"
                    value={quickDraft.time}
                    onChange={(e) =>
                      setQuickDraft((prev) => (prev ? { ...prev, time: e.target.value } : prev))
                    }
                    className="w-full px-3 py-2 bg-[#F8F6FC] border border-[#EAE5F3] rounded-xl text-xs text-[#181326] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/25"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[#645D75]">Duration</span>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {QUICK_DURATIONS.map((d) => (
                    <button
                      key={d.mins}
                      type="button"
                      onClick={() =>
                        setQuickDraft((prev) =>
                          prev ? { ...prev, durationMins: d.mins } : prev
                        )
                      }
                      className={cn(
                        'py-2 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums',
                        quickDraft.durationMins === d.mins
                          ? 'bg-[#5B2E91] text-white'
                          : 'bg-[#F5F1FC] text-[#4B4358] hover:bg-[#EFEAF9]'
                      )}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              {quickDraftConflicts.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-[#F5F1FC] border border-[#E5DDF5] text-[#5B2E91] text-xs flex items-center gap-2">
                  <Clock size={14} className="shrink-0" />
                  <span className="truncate">
                    Overlaps with {quickDraftConflicts[0].title} ({format(quickDraftConflicts[0].startTime, 'h:mm a')})
                  </span>
                </div>
              )}

              <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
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
                  className="px-3 py-2 text-xs font-medium text-[#5B2E91] hover:bg-[#F5F1FC] rounded-full transition-colors cursor-pointer whitespace-nowrap"
                >
                  More options
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickDraft(null)}
                    className="px-4 py-2 bg-[#F5F1FC] hover:bg-[#EFEAF9] text-[#4B4358] rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingQuick || !quickDraft.title.trim()}
                    className="px-4 py-2 bg-[#5B2E91] hover:bg-[#4A2378] text-white rounded-full text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    {isSavingQuick ? 'Saving…' : 'Schedule & copy link'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspected Meeting Modal (Month / Agenda clicks) */}
      {inspectedMeeting && (
        <div
          className="fixed inset-0 z-[210] bg-[#181326]/25 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setInspectedMeeting(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-[#EAE5F3] shadow-xl p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h3 className="font-serif text-xl font-semibold text-[#181326] break-words">
                  {inspectedMeeting.title}
                </h3>
                <p className="text-xs text-[#645D75] tabular-nums">
                  {format(inspectedMeeting.startTime, 'EEE, MMM d, yyyy')} ·{' '}
                  {format(inspectedMeeting.startTime, 'h:mm a')} –{' '}
                  {format(
                    inspectedMeeting.endTime ||
                      new Date(inspectedMeeting.startTime.getTime() + 45 * 60000),
                    'h:mm a'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedMeeting(null)}
                className="p-1.5 rounded-full text-[#6E677D] hover:text-[#181326] hover:bg-[#F5F1FC] cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {inspectedMeeting.description && (
              <p className="text-xs text-[#4B4358] leading-relaxed bg-[#F8F6FC] rounded-2xl p-3.5 whitespace-pre-wrap">
                {inspectedMeeting.description}
              </p>
            )}

            <div className="flex items-center justify-between text-xs text-[#645D75] bg-[#F5F1FC] rounded-2xl px-4 py-2.5">
              <span>Host: {inspectedMeeting.hostName}</span>
              <span className="font-mono text-[#5B2E91]">{inspectedMeeting.roomId}</span>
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
                  className="flex-1 py-2.5 px-4 bg-[#5B2E91] hover:bg-[#4A2378] text-white rounded-full text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Video size={14} />
                  <span>Join Waiting Room</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyInviteLink(inspectedMeeting.roomId)}
                  className="py-2.5 px-4 border border-[#EAE5F3] hover:bg-[#F5F1FC] text-[#181326] rounded-full text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedId === inspectedMeeting.roomId ? (
                    <Check size={14} className="text-[#5B2E91]" />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>{copiedId === inspectedMeeting.roomId ? 'Copied' : 'Copy link'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectedMeeting;
                    setInspectedMeeting(null);
                    onInviteMeeting(target);
                  }}
                  className="py-2 px-2 bg-[#F8F6FC] hover:bg-[#EFEAF9] text-[#4B4358] rounded-xl text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <UserPlus size={13} />
                  <span>Invite</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectedMeeting;
                    setInspectedMeeting(null);
                    onEditMeeting(target);
                  }}
                  className="py-2 px-2 bg-[#F8F6FC] hover:bg-[#EFEAF9] text-[#4B4358] rounded-xl text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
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
                  className="py-2 px-2 bg-[#F8F6FC] hover:bg-[#EFEAF9] text-[#4B4358] rounded-xl text-[11px] font-medium transition-colors flex items-center justify-center gap-1 whitespace-nowrap"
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
                  className="py-2 px-2 bg-[#F8F6FC] hover:bg-[#EFEAF9] text-[#4B4358] rounded-xl text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
                >
                  <Download size={13} />
                  <span>.ICS</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const id = inspectedMeeting.id;
                  setInspectedMeeting(null);
                  onDeleteMeeting(id);
                }}
                className="w-full py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-full transition-colors cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Trash2 size={13} />
                <span>Delete meeting</span>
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
  meetings,
  onInspectMeeting,
  onAddAtDate,
  onOpenDayView,
}: {
  selectedDate: Date;
  meetings: CalendarMeetingItem[];
  onInspectMeeting: (m: CalendarMeetingItem) => void;
  onAddAtDate: (d: Date) => void;
  onOpenDayView: (d: Date) => void;
}) {
  const firstDay = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1).getDay();
  const totalCells = 42;
  const daysHeader = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const nowMs = Date.now();

  return (
    <div className="bg-white border border-[#EAE5F3] rounded-2xl overflow-hidden flex flex-col">
      <div className="grid grid-cols-7 border-b border-[#EAE5F3] bg-[#FAF8FD]">
        {daysHeader.map((day) => (
          <div
            key={day}
            className="py-2.5 sm:py-3 text-center text-[10px] sm:text-[11px] font-medium text-[#7D758F] uppercase tracking-wider"
          >
            <span className="sm:hidden">{day.charAt(0)}</span>
            <span className="hidden sm:inline">{day}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 auto-rows-fr divide-x divide-y divide-[#F0ECF7]">
        {Array.from({ length: totalCells }).map((_, i) => {
          const dateNum = i - firstDay + 1;
          const d = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), dateNum);
          const isDiffMonth = d.getMonth() !== selectedDate.getMonth();
          const isTodayCell = isToday(d);

          const dayMeetings = meetings
            .filter((m) => isSameDay(m.startTime, d))
            .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

          return (
            <div
              key={i}
              onClick={() => onAddAtDate(d)}
              className={cn(
                'min-h-[68px] sm:min-h-[108px] lg:min-h-[120px] p-1 sm:p-2.5 transition-colors group relative cursor-pointer flex flex-col gap-1 sm:gap-1.5',
                isDiffMonth ? 'bg-[#FAF8FD]/60 text-[#B9B2C7]' : 'bg-white hover:bg-[#FAF8FD]'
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
                    'text-[11px] sm:text-xs font-semibold w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full transition-colors tabular-nums cursor-pointer',
                    isTodayCell
                      ? 'bg-[#5B2E91] text-white'
                      : isDiffMonth
                        ? 'text-[#B9B2C7] font-normal'
                        : 'text-[#181326] hover:bg-[#F5F1FC]'
                  )}
                  title="Open Agenda view"
                >
                  {d.getDate()}
                </button>
                <span className="hidden sm:inline-flex opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded-full bg-[#F5F1FC] text-[#5B2E91]">
                  <Plus size={12} />
                </span>
              </div>

              {/* Mobile dots */}
              {dayMeetings.length > 0 && (
                <div className="sm:hidden flex flex-wrap items-center gap-0.5 px-0.5 pt-0.5">
                  {dayMeetings.slice(0, 3).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectMeeting(m);
                      }}
                      className="w-1.5 h-1.5 rounded-full bg-[#5B2E91]"
                      aria-label={m.title}
                    />
                  ))}
                  {dayMeetings.length > 3 && (
                    <span className="text-[9px] text-[#5B2E91] font-semibold leading-none">+</span>
                  )}
                </div>
              )}

              {/* Tablet/Desktop meeting chips */}
              <div className="hidden sm:block space-y-1">
                {dayMeetings.slice(0, 3).map((m) => {
                  const endMs = m.endTime ? m.endTime.getTime() : m.startTime.getTime() + 30 * 60000;
                  const isPast = endMs < nowMs;
                  const isLive = nowMs >= m.startTime.getTime() && nowMs <= endMs;

                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectMeeting(m);
                      }}
                      className={cn(
                        'w-full text-left text-[11px] px-2 py-1 rounded-lg transition-colors flex items-center gap-1.5 truncate cursor-pointer',
                        isLive
                          ? 'bg-[#5B2E91] text-white'
                          : isPast
                            ? 'bg-[#F8F6FC] text-[#7D758F] hover:bg-[#EFEAF9]'
                            : 'bg-[#F5F1FC] text-[#3D1F63] border border-[#E5DDF5] hover:bg-[#EFEAF9]'
                      )}
                    >
                      <span
                        className={cn(
                          'text-[10px] tabular-nums shrink-0 font-medium',
                          isLive ? 'text-[#E5DDF5]' : isPast ? 'text-[#9890A8]' : 'text-[#5B2E91]'
                        )}
                      >
                        {format(m.startTime, 'h:mm')}
                      </span>
                      <span className="truncate font-medium">{m.title}</span>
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
                    className="text-[10px] font-medium text-[#5B2E91] hover:underline px-1 cursor-pointer"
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
