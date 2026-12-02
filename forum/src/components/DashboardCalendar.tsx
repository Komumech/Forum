import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Grid,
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

interface DashboardCalendarProps {
  meetings: CalendarMeetingItem[];
  selectedDate: Date;
  onSelectDate: (d: Date) => void;
  calendarView: 'day' | 'week' | 'month';
  onChangeView: (v: 'day' | 'week' | 'month') => void;
  showAllEvents: boolean;
  onToggleShowAllEvents: (v: boolean) => void;
  onOpenFullScheduler: (prefill?: { date?: string; time?: string; durationMins?: number; title?: string }) => void;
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
}

const HOUR_HEIGHT = 76; // px per hour (1.266px per minute)
const HOURS = Array.from({ length: 24 }, (_, i) => i);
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

function formatHourShort(h: number): string {
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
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

interface PositionedMeeting {
  meeting: CalendarMeetingItem;
  startMins: number;
  endMins: number;
  durationMins: number;
  colIndex: number;
  colCount: number;
  topPx: number;
  heightPx: number;
}

function computeDayLayout(day: Date, dayMeetings: CalendarMeetingItem[]): PositionedMeeting[] {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0);
  const dayEndMs = dayStart.getTime() + 24 * 60 * 60 * 1000;

  const normalized = dayMeetings
    .map((m) => {
      const rawStartMs = m.startTime.getTime();
      const rawEndMs = m.endTime && m.endTime.getTime() > rawStartMs
        ? m.endTime.getTime()
        : rawStartMs + 30 * 60 * 1000;

      const clampedStartMs = Math.max(dayStart.getTime(), rawStartMs);
      const clampedEndMs = Math.min(dayEndMs, Math.max(clampedStartMs + 15 * 60 * 1000, rawEndMs));

      const startMins = (clampedStartMs - dayStart.getTime()) / 60000;
      const endMins = (clampedEndMs - dayStart.getTime()) / 60000;
      const durationMins = Math.max(15, Math.round((rawEndMs - rawStartMs) / 60000));

      return {
        meeting: m,
        startMins,
        endMins,
        durationMins,
      };
    })
    .sort((a, b) => a.startMins - b.startMins || b.endMins - a.endMins);

  if (normalized.length === 0) return [];

  // Connected-component clustering so non-overlapping meetings stay 100% full width
  const clusters: Array<typeof normalized> = [];
  let currentCluster: typeof normalized = [];
  let clusterMaxEnd = -1;

  for (const item of normalized) {
    if (currentCluster.length === 0 || item.startMins < clusterMaxEnd) {
      currentCluster.push(item);
      clusterMaxEnd = Math.max(clusterMaxEnd, item.endMins);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterMaxEnd = item.endMins;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  const positioned: PositionedMeeting[] = [];
  for (const cluster of clusters) {
    const columnsEnd: number[] = [];
    const assignments: Array<{ item: (typeof normalized)[number]; colIndex: number }> = [];

    for (const item of cluster) {
      let assignedCol = -1;
      for (let c = 0; c < columnsEnd.length; c++) {
        if (item.startMins >= columnsEnd[c]) {
          assignedCol = c;
          columnsEnd[c] = item.endMins;
          break;
        }
      }
      if (assignedCol === -1) {
        assignedCol = columnsEnd.length;
        columnsEnd.push(item.endMins);
      }
      assignments.push({ item, colIndex: assignedCol });
    }

    const totalCols = Math.max(1, columnsEnd.length);
    for (const { item, colIndex } of assignments) {
      const topPx = (item.startMins / 60) * HOUR_HEIGHT;
      const rawHeightPx = ((item.endMins - item.startMins) / 60) * HOUR_HEIGHT;
      const heightPx = Math.max(rawHeightPx - 2, 26);

      positioned.push({
        meeting: item.meeting,
        startMins: item.startMins,
        endMins: item.endMins,
        durationMins: item.durationMins,
        colIndex,
        colCount: totalCols,
        topPx,
        heightPx,
      });
    }
  }

  return positioned;
}

export default function DashboardCalendar({
  meetings,
  selectedDate,
  onSelectDate,
  calendarView,
  onChangeView,
  showAllEvents,
  onToggleShowAllEvents,
  onOpenFullScheduler,
  onQuickCreateMeeting,
  onJoinMeeting,
  onEditMeeting,
  onDeleteMeeting,
  onInviteMeeting,
}: DashboardCalendarProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [inspectedMeeting, setInspectedMeeting] = useState<CalendarMeetingItem | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quickDraft, setQuickDraft] = useState<{
    date: string;
    time: string;
    durationMins: number;
    title: string;
  } | null>(null);
  const [isSavingQuick, setIsSavingQuick] = useState(false);

  const timeGridScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  const filteredMeetings = useMemo(
    () => meetings.filter((m) => showAllEvents || m.isMeeting !== false),
    [meetings, showAllEvents]
  );

  // Auto-scroll to working morning / current time when switching into Day or Week view
  useEffect(() => {
    if (calendarView === 'month') return;
    const el = timeGridScrollRef.current;
    if (!el) return;

    const nowDate = new Date();
    const defaultHour = isToday(selectedDate)
      ? Math.max(6, Math.min(18, nowDate.getHours() - 1.5))
      : 7.5;
    const targetScrollTop = Math.max(0, defaultHour * HOUR_HEIGHT - 16);
    requestAnimationFrame(() => {
      if (timeGridScrollRef.current) {
        timeGridScrollRef.current.scrollTop = targetScrollTop;
      }
    });
  }, [calendarView, selectedDate]);

  const handleNavigate = (dir: -1 | 1) => {
    const next = new Date(selectedDate);
    if (calendarView === 'month') {
      next.setMonth(next.getMonth() + dir);
    } else if (calendarView === 'week') {
      next.setDate(next.getDate() + dir * 7);
    } else {
      next.setDate(next.getDate() + dir);
    }
    onSelectDate(next);
  };

  const rangeLabel = useMemo(() => {
    if (calendarView === 'month') {
      return format(selectedDate, 'MMMM yyyy');
    }
    if (calendarView === 'day') {
      return format(selectedDate, 'EEE, MMM d, yyyy');
    }
    const ws = startOfWeek(selectedDate, { weekStartsOn: 0 });
    const we = endOfWeek(selectedDate, { weekStartsOn: 0 });
    if (ws.getMonth() === we.getMonth()) {
      return `${format(ws, 'MMM d')} – ${format(we, 'd, yyyy')}`;
    }
    return `${format(ws, 'MMM d')} – ${format(we, 'MMM d, yyyy')}`;
  }, [calendarView, selectedDate]);

  const weekDays = useMemo(() => {
    const ws = startOfWeek(selectedDate, { weekStartsOn: 0 });
    return Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  }, [selectedDate]);

  const activeTimeDays = useMemo(
    () => (calendarView === 'day' ? [selectedDate] : weekDays),
    [calendarView, selectedDate, weekDays]
  );

  const openSlotScheduler = (day: Date, hour: number, minute: number) => {
    const hh = String(hour).padStart(2, '0');
    const mm = String(minute).padStart(2, '0');
    setQuickDraft({
      date: format(day, 'yyyy-MM-dd'),
      time: `${hh}:${mm}`,
      durationMins: 30,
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

  const copyInviteLink = (roomId: string) => {
    const url = `${window.location.origin}/invite/${roomId}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedId(roomId);
    setTimeout(() => {
      setCopiedId((prev) => (prev === roomId ? null : prev));
    }, 2000);
  };

  const nowDate = new Date(nowMs);
  const currentTimeTopPx = ((nowDate.getHours() * 60 + nowDate.getMinutes()) / 60) * HOUR_HEIGHT;

  return (
    <div className="space-y-5 h-full flex flex-col">
      {/* Header Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 shrink-0">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <h2 className="text-2xl sm:text-3xl font-light text-slate-900 tracking-tight">Calendar</h2>

          {/* View Switcher */}
          <div className="inline-flex bg-stone-100 p-1 rounded-xl shrink-0">
            {(['day', 'week', 'month'] as const).map((viewKey) => (
              <button
                key={viewKey}
                type="button"
                onClick={() => onChangeView(viewKey)}
                className={cn(
                  'px-3 sm:px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap capitalize',
                  calendarView === viewKey
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                {viewKey}
              </button>
            ))}
          </div>

          {/* Filter Toggle */}
          <div className="inline-flex bg-stone-100 p-1 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => onToggleShowAllEvents(true)}
              className={cn(
                'px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap',
                showAllEvents ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
              )}
            >
              <Grid size={12} />
              <span>All</span>
            </button>
            <button
              type="button"
              onClick={() => onToggleShowAllEvents(false)}
              className={cn(
                'px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap',
                !showAllEvents ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
              )}
            >
              <Video size={12} />
              <span>Meetings</span>
            </button>
          </div>
        </div>

        {/* Date Navigation & Primary CTA */}
        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
          <button
            type="button"
            onClick={() => onSelectDate(new Date())}
            className={cn(
              'px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap',
              isToday(selectedDate)
                ? 'bg-emerald-50/80 text-emerald-800 border-emerald-200/70'
                : 'bg-white text-slate-700 border-neutral-200/80 hover:border-slate-300'
            )}
          >
            Today
          </button>

          <div className="flex items-center gap-1 bg-white border border-neutral-200/70 rounded-xl px-1.5 py-1">
            <button
              type="button"
              onClick={() => handleNavigate(-1)}
              aria-label="Previous"
              className="p-1.5 hover:bg-stone-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-xs sm:text-sm font-medium px-2 whitespace-nowrap min-w-[130px] sm:min-w-[164px] text-center text-slate-900 tabular-nums">
              {rangeLabel}
            </span>
            <button
              type="button"
              onClick={() => handleNavigate(1)}
              aria-label="Next"
              className="p-1.5 hover:bg-stone-100 rounded-lg text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              onOpenFullScheduler({
                date: format(selectedDate, 'yyyy-MM-dd'),
              })
            }
            className="px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-medium text-xs transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus size={14} />
            <span>Schedule Meeting</span>
          </button>
        </div>
      </div>

      {/* Main Calendar Canvas */}
      <div className="flex-1 min-h-[560px] bg-white border border-neutral-200/70 rounded-2xl overflow-hidden flex flex-col">
        {calendarView === 'month' ? (
          <MonthGridView
            selectedDate={selectedDate}
            meetings={filteredMeetings}
            onInspectMeeting={setInspectedMeeting}
            onAddAtDate={(d) =>
              onOpenFullScheduler({
                date: format(d, 'yyyy-MM-dd'),
              })
            }
            onOpenDayView={(d) => {
              onSelectDate(d);
              onChangeView('day');
            }}
          />
        ) : (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Day view compact week strip so mobile/desktop can hop days in 1 tap */}
            {calendarView === 'day' && (
              <div className="grid grid-cols-7 border-b border-neutral-200/60 bg-[#FBFBFA] px-2 py-2 gap-1 shrink-0">
                {weekDays.map((day) => {
                  const active = isSameDay(day, selectedDate);
                  const todayFlag = isToday(day);
                  const hasMeetings = filteredMeetings.some((m) => isSameDay(m.startTime, day));
                  return (
                    <button
                      key={day.toISOString()}
                      type="button"
                      onClick={() => onSelectDate(day)}
                      className={cn(
                        'py-1.5 rounded-xl flex flex-col items-center gap-0.5 transition-colors cursor-pointer',
                        active
                          ? 'bg-slate-900 text-white'
                          : todayFlag
                            ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100/70'
                            : 'text-slate-600 hover:bg-stone-100'
                      )}
                    >
                      <span className={cn('text-[10px] font-medium uppercase', active ? 'text-slate-300' : 'text-slate-400')}>
                        {format(day, 'EEE')}
                      </span>
                      <span className="text-xs font-semibold tabular-nums">{format(day, 'd')}</span>
                      <span
                        className={cn(
                          'w-1 h-1 rounded-full',
                          hasMeetings ? (active ? 'bg-emerald-400' : 'bg-emerald-600') : 'bg-transparent'
                        )}
                      />
                    </button>
                  );
                })}
              </div>
            )}

            {/* Time Grid Scroll Container */}
            <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden flex flex-col">
              <div className={cn('flex-1 min-h-0 flex flex-col', calendarView === 'week' && 'min-w-[740px]')}>
                {/* Sticky Column Headers */}
                <div
                  className={cn(
                    'grid border-b border-neutral-200/60 bg-[#FBFBFA] shrink-0',
                    calendarView === 'day' ? 'grid-cols-[64px_1fr] sm:grid-cols-[76px_1fr]' : 'grid-cols-[64px_1fr] sm:grid-cols-[76px_1fr]'
                  )}
                >
                  <div className="py-3 px-2 text-[10px] font-medium text-slate-400 text-right self-end tabular-nums">
                    {format(new Date(), 'zzz')}
                  </div>
                  <div
                    className={cn(
                      'grid divide-x divide-neutral-200/50',
                      calendarView === 'day' ? 'grid-cols-1' : 'grid-cols-7'
                    )}
                  >
                    {activeTimeDays.map((day) => {
                      const todayFlag = isToday(day);
                      const count = filteredMeetings.filter((m) => isSameDay(m.startTime, day)).length;
                      return (
                        <div
                          key={day.toISOString()}
                          onClick={() => {
                            if (calendarView === 'week') {
                              onSelectDate(day);
                              onChangeView('day');
                            }
                          }}
                          className={cn(
                            'py-2.5 px-3 flex items-center justify-between gap-2 transition-colors',
                            calendarView === 'week' && 'cursor-pointer hover:bg-stone-100/60',
                            todayFlag && 'bg-emerald-50/40'
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={cn(
                                'text-[11px] font-medium uppercase tracking-wide',
                                todayFlag ? 'text-emerald-700' : 'text-slate-400'
                              )}
                            >
                              {format(day, 'EEE')}
                            </span>
                            <span
                              className={cn(
                                'w-7 h-7 rounded-lg text-sm font-semibold flex items-center justify-center tabular-nums',
                                todayFlag ? 'bg-emerald-700 text-white' : 'text-slate-900'
                              )}
                            >
                              {format(day, 'd')}
                            </span>
                          </div>
                          {count > 0 && (
                            <span className="text-[11px] text-slate-400 font-medium tabular-nums">
                              {count}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Scrollable 24-Hour Grid */}
                <div
                  ref={timeGridScrollRef}
                  className="flex-1 min-h-0 overflow-y-auto custom-scroll relative bg-white"
                >
                  <div
                    className="grid grid-cols-[64px_1fr] sm:grid-cols-[76px_1fr] relative"
                    style={{ height: `${HOURS.length * HOUR_HEIGHT}px` }}
                  >
                    {/* Left Hour Gutter */}
                    <div className="relative border-r border-neutral-200/60 bg-[#FBFBFA]/60 select-none">
                      {HOURS.map((h) => (
                        <div
                          key={h}
                          style={{ height: `${HOUR_HEIGHT}px` }}
                          className="relative pr-2.5 text-right"
                        >
                          {h > 0 && (
                            <span className="text-[11px] font-medium text-slate-400 tabular-nums -translate-y-2 inline-block">
                              {formatHourShort(h)}
                            </span>
                          )}
                        </div>
                      ))}

                      {/* Current Time Pill on Gutter */}
                      {activeTimeDays.some((d) => isToday(d)) && (
                        <div
                          style={{ top: `${currentTimeTopPx}px` }}
                          className="absolute right-1.5 -translate-y-1/2 pointer-events-none z-20"
                        >
                          <span className="text-[10px] font-semibold text-rose-600 bg-white px-1 rounded tabular-nums">
                            {format(nowDate, 'h:mm')}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Day Columns */}
                    <div
                      className={cn(
                        'grid divide-x divide-neutral-200/50 relative',
                        calendarView === 'day' ? 'grid-cols-1' : 'grid-cols-7'
                      )}
                    >
                      {activeTimeDays.map((day) => {
                        const dayStr = format(day, 'yyyy-MM-dd');
                        const dayMeetings = filteredMeetings.filter((m) => isSameDay(m.startTime, day));
                        const positioned = computeDayLayout(day, dayMeetings);
                        const isTodayCol = isToday(day);

                        // Draft preview block if user clicked a slot on this day
                        const draftPreview =
                          quickDraft && quickDraft.date === dayStr
                            ? (() => {
                                const [dh, dm] = quickDraft.time.split(':').map(Number);
                                const startM = (dh || 0) * 60 + (dm || 0);
                                return {
                                  topPx: (startM / 60) * HOUR_HEIGHT,
                                  heightPx: Math.max((quickDraft.durationMins / 60) * HOUR_HEIGHT - 2, 26),
                                };
                              })()
                            : null;

                        return (
                          <div
                            key={dayStr}
                            className={cn('relative', isTodayCol && 'bg-emerald-50/15')}
                          >
                            {/* Interactive 30-Min Time Slots */}
                            {HOURS.map((h) => (
                              <div
                                key={h}
                                style={{ height: `${HOUR_HEIGHT}px` }}
                                className="border-t border-neutral-200/50 first:border-t-0 flex flex-col"
                              >
                                <button
                                  type="button"
                                  onClick={() => openSlotScheduler(day, h, 0)}
                                  className="flex-1 w-full text-left group/slot hover:bg-emerald-50/50 transition-colors cursor-pointer px-2 flex items-center"
                                  aria-label={`Schedule meeting on ${format(day, 'MMM d')} at ${formatHourShort(h)}`}
                                >
                                  <span className="opacity-0 group-hover/slot:opacity-100 transition-opacity text-[10px] font-medium text-emerald-700 tabular-nums whitespace-nowrap">
                                    + {formatSlotTimeLabel(`${String(h).padStart(2, '0')}:00`)}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openSlotScheduler(day, h, 30)}
                                  className="flex-1 w-full text-left border-t border-dashed border-neutral-100 group/slot hover:bg-emerald-50/50 transition-colors cursor-pointer px-2 flex items-center"
                                  aria-label={`Schedule meeting on ${format(day, 'MMM d')} at ${h}:30`}
                                >
                                  <span className="opacity-0 group-hover/slot:opacity-100 transition-opacity text-[10px] font-medium text-emerald-700 tabular-nums whitespace-nowrap">
                                    + {formatSlotTimeLabel(`${String(h).padStart(2, '0')}:30`)}
                                  </span>
                                </button>
                              </div>
                            ))}

                            {/* Draft Slot Preview (scales proportionally as user picks duration) */}
                            {draftPreview && (
                              <div
                                style={{
                                  top: `${draftPreview.topPx}px`,
                                  height: `${draftPreview.heightPx}px`,
                                }}
                                className="absolute left-1 right-1 z-20 rounded-xl border border-dashed border-emerald-600 bg-emerald-50/90 px-2.5 py-1.5 pointer-events-none flex items-center justify-between gap-2 overflow-hidden"
                              >
                                <span className="text-[11px] font-semibold text-emerald-900 truncate">
                                  {quickDraft?.title.trim() || 'New meeting'}
                                </span>
                                <span className="text-[10px] font-medium text-emerald-700 tabular-nums shrink-0">
                                  {formatDurationLabel(quickDraft?.durationMins || 30)}
                                </span>
                              </div>
                            )}

                            {/* Proportional Meeting Cards */}
                            {positioned.map((item) => {
                              const m = item.meeting;
                              const startMs = m.startTime.getTime();
                              const endMs = m.endTime ? m.endTime.getTime() : startMs + 30 * 60000;
                              const isLive = nowMs >= startMs && nowMs <= endMs;
                              const isPast = endMs < nowMs;
                              const isCompactCard = item.heightPx < 44;
                              const isTallCard = item.heightPx >= 86;

                              const widthPct = 100 / item.colCount;
                              const leftPct = item.colIndex * widthPct;

                              return (
                                <div
                                  key={m.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setInspectedMeeting(m);
                                  }}
                                  style={{
                                    top: `${item.topPx}px`,
                                    height: `${item.heightPx}px`,
                                    left: `calc(${leftPct}% + 3px)`,
                                    width: `calc(${widthPct}% - 6px)`,
                                  }}
                                  className={cn(
                                    'absolute z-10 rounded-xl px-2.5 transition-colors duration-150 cursor-pointer overflow-hidden flex flex-col group/card',
                                    isCompactCard ? 'py-1 justify-center' : 'py-1.5',
                                    isLive
                                      ? 'bg-emerald-700 text-white border border-emerald-800 shadow-sm hover:bg-emerald-800'
                                      : isPast
                                        ? 'bg-stone-100/90 hover:bg-stone-200/80 text-slate-600 border border-neutral-200/80'
                                        : m.isKomu || m.isGoogle
                                          ? 'bg-white hover:bg-stone-50 text-slate-900 border border-neutral-200 shadow-2xs'
                                          : 'bg-emerald-50/95 hover:bg-emerald-100/90 text-slate-900 border border-emerald-200/80'
                                  )}
                                >
                                  {isCompactCard ? (
                                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        {isLive && <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />}
                                        <span
                                          className={cn(
                                            'text-[10px] font-medium tabular-nums shrink-0',
                                            isLive ? 'text-emerald-100' : isPast ? 'text-slate-500' : 'text-emerald-800'
                                          )}
                                        >
                                          {format(m.startTime, 'h:mm')}
                                        </span>
                                        <span className="text-[11px] font-semibold truncate">{m.title}</span>
                                      </div>
                                      {!isPast && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onJoinMeeting(m.roomId);
                                          }}
                                          className={cn(
                                            'opacity-0 group-hover/card:opacity-100 px-1.5 py-0.5 rounded-md text-[10px] font-medium transition-opacity whitespace-nowrap shrink-0 cursor-pointer',
                                            isLive
                                              ? 'bg-white text-emerald-800'
                                              : 'bg-emerald-700 text-white'
                                          )}
                                        >
                                          Join
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <>
                                      <div className="flex items-start justify-between gap-1.5 min-w-0">
                                        <p className="text-xs font-semibold truncate leading-tight flex items-center gap-1.5">
                                          {isLive && <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />}
                                          <span className="truncate">{m.title}</span>
                                        </p>
                                        {!isPast && (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              onJoinMeeting(m.roomId);
                                            }}
                                            className={cn(
                                              'opacity-0 group-hover/card:opacity-100 px-2 py-0.5 rounded-lg text-[10px] font-medium transition-opacity whitespace-nowrap shrink-0 cursor-pointer',
                                              isLive
                                                ? 'bg-white text-emerald-800'
                                                : 'bg-emerald-700 text-white hover:bg-emerald-800'
                                            )}
                                          >
                                            Join
                                          </button>
                                        )}
                                      </div>

                                      <p
                                        className={cn(
                                          'text-[11px] tabular-nums truncate mt-0.5',
                                          isLive ? 'text-emerald-100' : isPast ? 'text-slate-500' : 'text-emerald-800/90'
                                        )}
                                      >
                                        {format(m.startTime, 'h:mm a')} – {format(new Date(endMs), 'h:mm a')} · {formatDurationLabel(item.durationMins)}
                                      </p>

                                      {isTallCard && m.description && (
                                        <p
                                          className={cn(
                                            'text-[11px] line-clamp-2 mt-1.5 leading-snug',
                                            isLive ? 'text-emerald-50/90' : 'text-slate-500'
                                          )}
                                        >
                                          {m.description}
                                        </p>
                                      )}

                                      {isTallCard && !isPast && (
                                        <div className="mt-auto pt-1.5 flex items-center justify-between gap-2">
                                          <span className={cn('text-[10px] truncate', isLive ? 'text-emerald-100' : 'text-slate-400')}>
                                            {m.hostName}
                                          </span>
                                          <span className={cn('text-[10px] font-mono truncate', isLive ? 'text-emerald-100' : 'text-slate-400')}>
                                            {m.roomId}
                                          </span>
                                        </div>
                                      )}
                                    </>
                                  )}
                                </div>
                              );
                            })}

                            {/* Current Time Horizontal Indicator Line */}
                            {isTodayCol && (
                              <div
                                style={{ top: `${currentTimeTopPx}px` }}
                                className="absolute left-0 right-0 h-[1.5px] bg-rose-600 z-20 pointer-events-none"
                              >
                                <span className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full bg-rose-600" />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Quick Click-Slot Scheduling Modal */}
      {quickDraft && (
        <div
          className="fixed inset-0 z-[210] bg-slate-900/25 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setQuickDraft(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-neutral-200/80 shadow-xl p-6 space-y-5"
          >
            <div className="w-10 h-1 bg-neutral-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-medium text-slate-900 tracking-tight">Quick Schedule</h3>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {format(new Date(`${quickDraft.date}T${quickDraft.time}`), 'EEE, MMM d')} · {formatSlotTimeLabel(quickDraft.time)} ({formatDurationLabel(quickDraft.durationMins)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQuickDraft(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-800 hover:bg-stone-100 cursor-pointer"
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
                  placeholder="e.g. Product review or 1:1 sync"
                  value={quickDraft.title}
                  onChange={(e) => setQuickDraft((prev) => (prev ? { ...prev, title: e.target.value } : prev))}
                  className="w-full px-3.5 py-2.5 bg-stone-50 focus:bg-white border border-neutral-200/80 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50"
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
                    onChange={(e) => setQuickDraft((prev) => (prev ? { ...prev, date: e.target.value } : prev))}
                    className="w-full px-3 py-2 bg-stone-50 border border-neutral-200/80 rounded-xl text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-700/50"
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
                    onChange={(e) => setQuickDraft((prev) => (prev ? { ...prev, time: e.target.value } : prev))}
                    className="w-full px-3 py-2 bg-stone-50 border border-neutral-200/80 rounded-xl text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-700/50"
                  />
                </div>
              </div>

              {/* One-tap Duration Chips */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-slate-500">Duration</span>
                <div className="grid grid-cols-6 gap-1.5">
                  {QUICK_DURATIONS.map((d) => (
                    <button
                      key={d.mins}
                      type="button"
                      onClick={() => setQuickDraft((prev) => (prev ? { ...prev, durationMins: d.mins } : prev))}
                      className={cn(
                        'py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums',
                        quickDraft.durationMins === d.mins
                          ? 'bg-emerald-700 text-white'
                          : 'bg-stone-100 text-slate-700 hover:bg-stone-200/70'
                      )}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              {quickDraftConflicts.length > 0 && (
                <div className="px-3 py-2 rounded-xl bg-amber-50/90 border border-amber-200/70 text-amber-900 text-xs flex items-center gap-2">
                  <Clock size={14} className="shrink-0 text-amber-700" />
                  <span className="truncate">
                    Overlaps with {quickDraftConflicts[0].title} ({format(quickDraftConflicts[0].startTime, 'h:mm a')})
                  </span>
                </div>
              )}

              <div className="pt-1 flex items-center justify-between gap-2">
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
                  className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  More options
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
                    className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
                  >
                    {isSavingQuick ? 'Saving…' : 'Schedule & copy link'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Meeting Detail & Quick Actions Popover */}
      {inspectedMeeting && (
        <div
          className="fixed inset-0 z-[210] bg-slate-900/25 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setInspectedMeeting(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-neutral-200/80 shadow-xl p-6 space-y-5"
          >
            <div className="w-10 h-1 bg-neutral-200 rounded-full mx-auto sm:hidden" />

            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h3 className="text-lg font-medium text-slate-900 tracking-tight break-words">
                  {inspectedMeeting.title}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  {format(inspectedMeeting.startTime, 'EEE, MMM d, yyyy')} · {format(inspectedMeeting.startTime, 'h:mm a')} –{' '}
                  {format(
                    inspectedMeeting.endTime || new Date(inspectedMeeting.startTime.getTime() + 30 * 60000),
                    'h:mm a'
                  )}{' '}
                  (
                  {formatDurationLabel(
                    Math.max(
                      15,
                      Math.round(
                        ((inspectedMeeting.endTime?.getTime() ||
                          inspectedMeeting.startTime.getTime() + 30 * 60000) -
                          inspectedMeeting.startTime.getTime()) /
                          60000
                      )
                    )
                  )}
                  )
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedMeeting(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-800 hover:bg-stone-100 cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {inspectedMeeting.description && (
              <p className="text-xs text-slate-600 leading-relaxed bg-stone-50 rounded-xl p-3 whitespace-pre-wrap">
                {inspectedMeeting.description}
              </p>
            )}

            <div className="flex items-center justify-between text-xs text-slate-500 bg-stone-50/80 rounded-xl px-3.5 py-2.5">
              <span>Host: {inspectedMeeting.hostName}</span>
              <span className="font-mono text-slate-700">{inspectedMeeting.roomId}</span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const room = inspectedMeeting.roomId;
                    setInspectedMeeting(null);
                    onJoinMeeting(room);
                  }}
                  className="flex-1 py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Video size={14} />
                  <span>Join Meeting</span>
                </button>
                <button
                  type="button"
                  onClick={() => copyInviteLink(inspectedMeeting.roomId)}
                  className="py-2.5 px-3.5 bg-stone-100 hover:bg-stone-200/70 text-slate-800 rounded-xl text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                >
                  {copiedId === inspectedMeeting.roomId ? (
                    <Check size={14} className="text-emerald-700" />
                  ) : (
                    <Copy size={14} />
                  )}
                  <span>{copiedId === inspectedMeeting.roomId ? 'Copied' : 'Copy link'}</span>
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectedMeeting;
                    setInspectedMeeting(null);
                    onInviteMeeting(target);
                  }}
                  className="py-2 px-2 bg-stone-50 hover:bg-stone-100 text-slate-700 rounded-xl text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap"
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
                  const id = inspectedMeeting.id;
                  setInspectedMeeting(null);
                  onDeleteMeeting(id);
                }}
                className="w-full py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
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
    <div className="flex-1 flex flex-col h-full bg-white">
      <div className="grid grid-cols-7 border-b border-neutral-200/60 bg-[#FBFBFA]">
        {daysHeader.map((day) => (
          <div key={day} className="py-3 text-center text-[11px] font-medium text-slate-400 uppercase tracking-wider">
            {day}
          </div>
        ))}
      </div>
      <div className="flex-1 grid grid-cols-7 auto-rows-fr divide-x divide-y divide-neutral-200/50 overflow-y-auto custom-scroll">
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
                'min-h-[116px] sm:min-h-[132px] p-2 sm:p-2.5 transition-colors group relative cursor-pointer flex flex-col gap-1.5',
                isDiffMonth ? 'bg-stone-50/40 text-slate-300' : 'bg-white hover:bg-stone-50/60'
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
                    'text-xs font-semibold w-7 h-7 flex items-center justify-center rounded-lg transition-colors tabular-nums cursor-pointer',
                    isTodayCell
                      ? 'bg-emerald-700 text-white'
                      : isDiffMonth
                        ? 'text-slate-300 font-normal'
                        : 'text-slate-700 hover:bg-stone-100'
                  )}
                  title="Open Day view"
                >
                  {d.getDate()}
                </button>
                <span className="opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded-lg bg-emerald-50 text-emerald-700">
                  <Plus size={12} />
                </span>
              </div>

              <div className="space-y-1">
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
                          ? 'bg-emerald-700 text-white'
                          : isPast
                            ? 'bg-stone-100 text-slate-500 hover:bg-stone-200/70'
                            : 'bg-emerald-50/90 text-emerald-950 border border-emerald-200/60 hover:bg-emerald-100/90'
                      )}
                    >
                      <span
                        className={cn(
                          'text-[10px] tabular-nums shrink-0 font-medium',
                          isLive ? 'text-emerald-100' : isPast ? 'text-slate-400' : 'text-emerald-700'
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
