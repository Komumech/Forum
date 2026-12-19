import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Repeat,
  Upload,
  X,
} from 'lucide-react';
import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  isTomorrow,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subMonths,
} from 'date-fns';
import { cn } from '../lib/utils';
import {
  RECURRENCE_OPTIONS,
  RecurrenceRule,
  isRecurringRule,
} from '../utils/recurrence';

export interface ScheduleMeetingFormState {
  title: string;
  description: string;
  date: string;
  time: string;
  durationMins: number;
  recurrence?: RecurrenceRule;
  coverImage: string;
  invitedEmails?: string;
  waitingRoom?: boolean;
}

interface ScheduleContact {
  id: string;
  email?: string;
  displayName?: string;
}

interface ScheduleMeetingSidebarProps<T extends ScheduleMeetingFormState> {
  isOpen: boolean;
  mode?: 'create' | 'edit';
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  newMeeting: T;
  setNewMeeting: React.Dispatch<React.SetStateAction<T>>;
  contacts?: ScheduleContact[];
  compressCoverImageFile: (file: File) => Promise<string>;
  getRoundedScheduleTime: (offsetMins?: number) => string;
  getNextHourTime: () => string;
  formatTimePreview: (dateStr: string, timeStr: string, durationMins: number) => string;
}

type OpenDropdown = 'date' | 'time' | 'duration' | 'recurrence' | null;

function formatReadableDate(dateStr: string): string {
  if (!dateStr) return 'Select date';
  const parsed = parseISO(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  if (isToday(parsed)) return `Today · ${format(parsed, 'EEE, MMM d')}`;
  if (isTomorrow(parsed)) return `Tomorrow · ${format(parsed, 'EEE, MMM d')}`;
  return format(parsed, 'EEE, MMM d, yyyy');
}

function formatReadableTime(timeStr: string): string {
  if (!timeStr) return 'Select time';
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return timeStr;
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return format(d, 'h:mm a');
}

const DURATION_OPTIONS = [
  { value: 15, label: '15 mins' },
  { value: 30, label: '30 mins' },
  { value: 45, label: '45 mins' },
  { value: 60, label: '1 hour' },
  { value: 90, label: '1 hr 30m' },
  { value: 120, label: '2 hours' },
];

export default function ScheduleMeetingSidebar<T extends ScheduleMeetingFormState>({
  isOpen,
  mode = 'create',
  onClose,
  onSubmit,
  newMeeting,
  setNewMeeting,
  contacts = [],
  compressCoverImageFile,
  getRoundedScheduleTime,
  getNextHourTime,
  formatTimePreview,
}: ScheduleMeetingSidebarProps<T>) {
  const [openDropdown, setOpenDropdown] = useState<OpenDropdown>(null);
  const [showNotesAndCover, setShowNotesAndCover] = useState(
    mode === 'edit' || Boolean(newMeeting.description || newMeeting.coverImage)
  );
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const parsed = newMeeting.date ? parseISO(newMeeting.date) : new Date();
    return Number.isNaN(parsed.getTime()) ? new Date() : startOfMonth(parsed);
  });

  const sidebarRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);
  const newMeetingRef = useRef(newMeeting);
  newMeetingRef.current = newMeeting;

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      setOpenDropdown(null);
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      const latest = newMeetingRef.current;
      setShowNotesAndCover(
        mode === 'edit' || Boolean(latest.description || latest.coverImage)
      );
      const parsed = latest.date ? parseISO(latest.date) : new Date();
      if (!Number.isNaN(parsed.getTime())) {
        setCalendarMonth(startOfMonth(parsed));
      }
    }
  }, [isOpen, mode]);

  useEffect(() => {
    if (!openDropdown) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-schedule-dropdown]')) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [openDropdown]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openDropdown) setOpenDropdown(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, openDropdown, onClose]);

  const calendarDays = useMemo(() => {
    const monthStart = startOfMonth(calendarMonth);
    const monthEnd = endOfMonth(monthStart);
    const start = startOfWeek(monthStart, { weekStartsOn: 0 });
    const end = endOfWeek(monthEnd, { weekStartsOn: 0 });
    return eachDayOfInterval({ start, end });
  }, [calendarMonth]);

  const timeSlots = useMemo(() => {
    const quick = [
      { value: getRoundedScheduleTime(15), label: `In 15 mins (${formatReadableTime(getRoundedScheduleTime(15))})` },
      { value: getNextHourTime(), label: `Next hour (${formatReadableTime(getNextHourTime())})` },
    ];
    const standard: Array<{ value: string; label: string }> = [];
    for (let hour = 0; hour <= 23; hour++) {
      for (const mins of [0, 15, 30, 45]) {
        const hh = String(hour).padStart(2, '0');
        const mm = String(mins).padStart(2, '0');
        const val = `${hh}:${mm}`;
        standard.push({ value: val, label: formatReadableTime(val) });
      }
    }
    return { quick, standard };
  }, [getRoundedScheduleTime, getNextHourTime]);

  const selectedDateObj = useMemo(() => {
    const d = newMeeting.date ? parseISO(newMeeting.date) : new Date();
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }, [newMeeting.date]);

  const todayStart = startOfDay(new Date());

  const durationLabel =
    DURATION_OPTIONS.find((d) => d.value === newMeeting.durationMins)?.label ||
    `${newMeeting.durationMins} mins`;

  const recurrenceLabel =
    RECURRENCE_OPTIONS.find((r) => r.value === (newMeeting.recurrence || 'none'))?.label ||
    'Does not repeat';

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[200] flex justify-end">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/20 backdrop-blur-xs"
          />

          {/* Meeting Room Sidebar Shell */}
          <motion.aside
            ref={sidebarRef}
            aria-label={mode === 'edit' ? 'Edit Meeting' : 'Schedule Meeting'}
            initial={{ x: '100%', opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '100%', opacity: 0 }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="relative z-10 w-full md:w-[410px] h-full md:p-2.5 overflow-hidden flex flex-col"
          >
            {/* Inner Container matching MeetingPage Sidebar */}
            <div className="h-full w-full md:rounded-2xl md:shadow-2xl overflow-hidden flex flex-col bg-white">
              {/* Compact Meeting Room Sidebar Header */}
              <div className="flex items-center justify-between px-5 py-4 bg-white border-b border-neutral-200/70 sticky top-0 z-10 shrink-0">
                <h2 className="text-lg font-medium tracking-tight text-slate-900 flex items-center gap-2.5 truncate">
                  <CalendarIcon size={18} className="text-emerald-700 shrink-0" />
                  <span className="truncate">
                    {mode === 'edit' ? 'Edit Meeting' : 'Schedule Meeting'}
                  </span>
                </h2>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close scheduling sidebar"
                  className="p-1.5 hover:bg-stone-100 rounded-xl text-slate-400 hover:text-slate-700 transition-colors cursor-pointer shrink-0"
                  title="Close"
                >
                  <X size={19} />
                </button>
              </div>

              {/* Body matching MeetingPage Sidebar */}
              <form onSubmit={onSubmit} className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 custom-scroll bg-white space-y-5">
                  {/* Title */}
                  <div className="space-y-1.5">
                    <label htmlFor="schedule-meeting-title" className="block text-xs font-medium text-slate-600">
                      Meeting title
                    </label>
                    <input
                      id="schedule-meeting-title"
                      type="text"
                      required
                      placeholder="e.g. Design check-in or Weekly sync"
                      className="w-full px-3.5 py-2.5 bg-stone-50 focus:bg-white rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/40 transition-colors"
                      value={newMeeting.title}
                      onChange={(e) => setNewMeeting((prev) => ({ ...prev, title: e.target.value }))}
                    />
                  </div>

                  {/* Date & Time Group Card */}
                  <div className="bg-stone-50/70 rounded-2xl p-4 space-y-3">
                    {/* Date */}
                    <div className="relative" data-schedule-dropdown>
                      <span className="block text-[11px] font-medium text-slate-500 mb-1">Date</span>
                      <button
                        type="button"
                        onClick={() => setOpenDropdown((prev) => (prev === 'date' ? null : 'date'))}
                        className={cn(
                          'w-full px-3 py-2 rounded-xl text-[13px] text-slate-900 flex items-center justify-between gap-2 transition-colors cursor-pointer text-left',
                          openDropdown === 'date'
                            ? 'ring-1 ring-emerald-700/40 bg-white shadow-xs'
                            : 'bg-white hover:bg-stone-100/70'
                        )}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <CalendarIcon size={15} className="text-slate-400 shrink-0" />
                          <span className="truncate font-medium">{formatReadableDate(newMeeting.date)}</span>
                        </span>
                        <ChevronDown
                          size={15}
                          className={cn(
                            'text-slate-400 transition-transform duration-150 shrink-0',
                            openDropdown === 'date' && 'rotate-180'
                          )}
                        />
                      </button>

                      <AnimatePresence>
                        {openDropdown === 'date' && (
                          <motion.div
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: 4 }}
                            transition={{ duration: 0.14 }}
                            className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white rounded-2xl shadow-xl p-3.5 space-y-3"
                          >
                            <div className="grid grid-cols-3 gap-1.5">
                              {[
                                { label: 'Today', date: format(new Date(), 'yyyy-MM-dd') },
                                { label: 'Tomorrow', date: format(addDays(new Date(), 1), 'yyyy-MM-dd') },
                                { label: 'Next week', date: format(addDays(new Date(), 7), 'yyyy-MM-dd') },
                              ].map((preset) => (
                                <button
                                  key={preset.label}
                                  type="button"
                                  onClick={() => {
                                    setNewMeeting((prev) => ({ ...prev, date: preset.date }));
                                    setOpenDropdown(null);
                                  }}
                                  className={cn(
                                    'py-1.5 px-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                                    newMeeting.date === preset.date
                                      ? 'bg-emerald-50 text-emerald-800'
                                      : 'bg-stone-50 text-slate-700 hover:bg-stone-100'
                                  )}
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>

                            <div className="pt-2">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-xs font-semibold text-slate-900">
                                  {format(calendarMonth, 'MMMM yyyy')}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => setCalendarMonth((m) => subMonths(m, 1))}
                                    className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-stone-100 cursor-pointer"
                                    aria-label="Previous month"
                                  >
                                    <ChevronLeft size={15} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setCalendarMonth((m) => addMonths(m, 1))}
                                    className="p-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-stone-100 cursor-pointer"
                                    aria-label="Next month"
                                  >
                                    <ChevronRight size={15} />
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-7 text-center text-[11px] font-medium text-slate-400 mb-1">
                                {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                                  <span key={d} className="py-0.5">
                                    {d}
                                  </span>
                                ))}
                              </div>

                              <div className="grid grid-cols-7 gap-0.5">
                                {calendarDays.map((day) => {
                                  const isSelected = isSameDay(day, selectedDateObj);
                                  const inMonth = isSameMonth(day, calendarMonth);
                                  const isPast = day < todayStart;
                                  return (
                                    <button
                                      key={day.toISOString()}
                                      type="button"
                                      disabled={isPast}
                                      onClick={() => {
                                        setNewMeeting((prev) => ({
                                          ...prev,
                                          date: format(day, 'yyyy-MM-dd'),
                                        }));
                                        setOpenDropdown(null);
                                      }}
                                      className={cn(
                                        'h-8 rounded-lg text-xs font-medium transition-colors flex items-center justify-center tabular-nums',
                                        isPast && 'text-slate-300 cursor-not-allowed',
                                        !isPast && 'cursor-pointer',
                                        !isPast && !isSelected && inMonth && 'text-slate-800 hover:bg-stone-100',
                                        !isPast && !isSelected && !inMonth && 'text-slate-400 hover:bg-stone-50',
                                        isSelected && 'bg-slate-900 text-white'
                                      )}
                                    >
                                      {format(day, 'd')}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {/* Start time & Duration */}
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="relative" data-schedule-dropdown>
                        <span className="block text-[11px] font-medium text-slate-500 mb-1">Start time</span>
                        <button
                          type="button"
                          onClick={() => setOpenDropdown((prev) => (prev === 'time' ? null : 'time'))}
                          className={cn(
                            'w-full px-3 py-2 rounded-xl text-[13px] text-slate-900 flex items-center justify-between gap-1.5 transition-colors cursor-pointer text-left',
                            openDropdown === 'time'
                              ? 'ring-1 ring-emerald-700/40 bg-white shadow-xs'
                              : 'bg-white hover:bg-stone-100/70'
                          )}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Clock size={14} className="text-slate-400 shrink-0" />
                            <span className="truncate font-medium tabular-nums">{formatReadableTime(newMeeting.time)}</span>
                          </span>
                          <ChevronDown
                            size={14}
                            className={cn(
                              'text-slate-400 transition-transform duration-150 shrink-0',
                              openDropdown === 'time' && 'rotate-180'
                            )}
                          />
                        </button>

                        <AnimatePresence>
                          {openDropdown === 'time' && (
                            <motion.div
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: 4 }}
                              transition={{ duration: 0.14 }}
                              className="absolute left-0 w-56 top-full mt-1.5 z-30 bg-white rounded-2xl shadow-xl max-h-56 overflow-y-auto p-1.5 custom-scroll"
                            >
                              <div className="pb-1 mb-1 space-y-0.5">
                                {timeSlots.quick.map((slot) => (
                                  <button
                                    key={slot.label}
                                    type="button"
                                    onClick={() => {
                                      setNewMeeting((prev) => ({ ...prev, time: slot.value }));
                                      setOpenDropdown(null);
                                    }}
                                    className={cn(
                                      'w-full px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between transition-colors cursor-pointer text-left whitespace-nowrap',
                                      newMeeting.time === slot.value
                                        ? 'bg-emerald-50 text-emerald-800'
                                        : 'text-slate-700 hover:bg-stone-50'
                                    )}
                                  >
                                    <span>{slot.label}</span>
                                    {newMeeting.time === slot.value && <Check size={14} className="text-emerald-700 shrink-0" />}
                                  </button>
                                ))}
                              </div>

                              <div className="space-y-0.5">
                                {timeSlots.standard.map((slot) => (
                                  <button
                                    key={slot.value}
                                    type="button"
                                    onClick={() => {
                                      setNewMeeting((prev) => ({ ...prev, time: slot.value }));
                                      setOpenDropdown(null);
                                    }}
                                    className={cn(
                                      'w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer text-left tabular-nums whitespace-nowrap',
                                      newMeeting.time === slot.value
                                        ? 'bg-emerald-50 text-emerald-800 font-medium'
                                        : 'text-slate-700 hover:bg-stone-50'
                                    )}
                                  >
                                    <span>{slot.label}</span>
                                    {newMeeting.time === slot.value && <Check size={14} className="text-emerald-700 shrink-0" />}
                                  </button>
                                ))}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      <div className="relative" data-schedule-dropdown>
                        <span className="block text-[11px] font-medium text-slate-500 mb-1">Duration</span>
                        <button
                          type="button"
                          onClick={() => setOpenDropdown((prev) => (prev === 'duration' ? null : 'duration'))}
                          className={cn(
                            'w-full px-3 py-2 rounded-xl text-[13px] text-slate-900 flex items-center justify-between gap-1.5 transition-colors cursor-pointer text-left',
                            openDropdown === 'duration'
                              ? 'ring-1 ring-emerald-700/40 bg-white shadow-xs'
                              : 'bg-white hover:bg-stone-100/70'
                          )}
                        >
                          <span className="truncate font-medium">{durationLabel}</span>
                          <ChevronDown
                            size={14}
                            className={cn(
                              'text-slate-400 transition-transform duration-150 shrink-0',
                              openDropdown === 'duration' && 'rotate-180'
                            )}
                          />
                        </button>

                        <AnimatePresence>
                          {openDropdown === 'duration' && (
                            <motion.div
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, y: 4 }}
                              transition={{ duration: 0.14 }}
                              className="absolute right-0 left-0 top-full mt-1.5 z-30 bg-white rounded-2xl shadow-xl p-1.5 space-y-0.5"
                            >
                              {DURATION_OPTIONS.map((opt) => (
                                <button
                                  key={opt.value}
                                  type="button"
                                  onClick={() => {
                                    setNewMeeting((prev) => ({ ...prev, durationMins: opt.value }));
                                    setOpenDropdown(null);
                                  }}
                                  className={cn(
                                    'w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer text-left whitespace-nowrap',
                                    newMeeting.durationMins === opt.value
                                      ? 'bg-emerald-50 text-emerald-800 font-medium'
                                      : 'text-slate-700 hover:bg-stone-50'
                                  )}
                                >
                                  <span>{opt.label}</span>
                                  {newMeeting.durationMins === opt.value && <Check size={14} className="text-emerald-700 shrink-0" />}
                                </button>
                              ))}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    {/* Quick One-Tap Duration Chips */}
                    <div className="grid grid-cols-6 gap-1.5 pt-0.5">
                      {[
                        { value: 15, label: '15m' },
                        { value: 30, label: '30m' },
                        { value: 45, label: '45m' },
                        { value: 60, label: '1h' },
                        { value: 90, label: '1.5h' },
                        { value: 120, label: '2h' },
                      ].map((chip) => (
                        <button
                          key={chip.value}
                          type="button"
                          onClick={() => setNewMeeting((prev) => ({ ...prev, durationMins: chip.value }))}
                          className={cn(
                            'py-1.5 rounded-xl text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap tabular-nums border',
                            newMeeting.durationMins === chip.value
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-neutral-200/70 text-slate-700 hover:border-slate-400'
                          )}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>

                    <p className="text-xs text-emerald-800 font-medium tabular-nums pt-0.5">
                      {formatTimePreview(newMeeting.date, newMeeting.time, newMeeting.durationMins)}
                    </p>
                  </div>

                  {/* Invite Attendees (Create Mode) */}
                  {mode === 'create' && (
                    <div className="space-y-1.5">
                      <label htmlFor="schedule-invited-emails" className="block text-xs font-medium text-slate-600">
                        Invite people (optional)
                      </label>
                      <input
                        id="schedule-invited-emails"
                        type="text"
                        placeholder="Add emails separated by commas"
                        className="w-full px-3.5 py-2.5 bg-stone-50 focus:bg-white rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/40 transition-colors"
                        value={newMeeting.invitedEmails || ''}
                        onChange={(e) => setNewMeeting((prev) => ({ ...prev, invitedEmails: e.target.value }))}
                      />
                      {contacts.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {contacts.slice(0, 6).map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                if (!c.email) return;
                                setNewMeeting((prev) => {
                                  const current = (prev.invitedEmails || '')
                                    .split(/[\s,;]+/)
                                    .map((s) => s.trim().toLowerCase())
                                    .filter(Boolean);
                                  if (current.includes(c.email!.toLowerCase())) return prev;
                                  return {
                                    ...prev,
                                    invitedEmails: prev.invitedEmails ? `${prev.invitedEmails}, ${c.email}` : c.email!,
                                  };
                                });
                              }}
                              className="px-2.5 py-1 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-lg text-xs font-medium transition-colors cursor-pointer truncate max-w-[170px] whitespace-nowrap"
                            >
                              + {c.displayName || c.email}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Repeat & Lobby Settings */}
                  <div className="bg-stone-50/70 rounded-2xl border border-neutral-200/60 px-4 divide-y divide-neutral-200/60">
                    <div className="py-3.5 relative" data-schedule-dropdown>
                      <button
                        type="button"
                        onClick={() => setOpenDropdown((prev) => (prev === 'recurrence' ? null : 'recurrence'))}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <span className="flex items-center gap-2 text-sm text-slate-800">
                          <Repeat size={15} className={isRecurringRule(newMeeting.recurrence) ? 'text-emerald-700 shrink-0' : 'text-slate-400 shrink-0'} />
                          <span>Repeat</span>
                        </span>
                        <span className={cn(
                          'flex items-center gap-1.5 text-xs font-medium',
                          isRecurringRule(newMeeting.recurrence) ? 'text-emerald-800' : 'text-slate-600'
                        )}>
                          <span className="whitespace-nowrap">{recurrenceLabel}</span>
                          <ChevronDown
                            size={14}
                            className={cn(
                              'text-slate-400 transition-transform duration-150 shrink-0',
                              openDropdown === 'recurrence' && 'rotate-180'
                            )}
                          />
                        </span>
                      </button>

                      {isRecurringRule(newMeeting.recurrence) && (
                        <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                          Reminds all invitees and past attendees ~10 min before and at start time, even when closed.
                        </p>
                      )}

                      <AnimatePresence>
                        {openDropdown === 'recurrence' && (
                          <motion.div
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: 4 }}
                            transition={{ duration: 0.14 }}
                            className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white border border-neutral-200/80 rounded-2xl shadow-lg p-1.5 space-y-0.5"
                          >
                            {RECURRENCE_OPTIONS.map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  setNewMeeting((prev) => ({ ...prev, recurrence: opt.value }));
                                  setOpenDropdown(null);
                                }}
                                className={cn(
                                  'w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer text-left whitespace-nowrap',
                                  (newMeeting.recurrence || 'none') === opt.value
                                    ? 'bg-emerald-50 text-emerald-800 font-medium'
                                    : 'text-slate-700 hover:bg-stone-50'
                                )}
                              >
                                <span>{opt.label}</span>
                                {(newMeeting.recurrence || 'none') === opt.value && (
                                  <Check size={14} className="text-emerald-700 shrink-0" />
                                )}
                              </button>
                            ))}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>

                    {mode === 'create' && (
                      <div className="flex items-center justify-between gap-3 py-3.5">
                        <div className="min-w-0">
                          <span className="text-sm text-slate-800 block">Wait for host approval</span>
                          <span className="text-xs text-slate-500 block">
                            {newMeeting.waitingRoom ? 'Guests wait in lobby' : 'Anyone with link joins directly'}
                          </span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(newMeeting.waitingRoom)}
                          onClick={() => setNewMeeting((prev) => ({ ...prev, waitingRoom: !prev.waitingRoom }))}
                          className={cn(
                            'w-10 h-5 rounded-full transition-colors relative inline-flex items-center shrink-0 cursor-pointer p-0.5',
                            newMeeting.waitingRoom ? 'bg-emerald-700' : 'bg-neutral-300'
                          )}
                        >
                          <span
                            className={cn(
                              'w-4 h-4 rounded-full bg-white transition-transform shadow-xs block',
                              newMeeting.waitingRoom ? 'translate-x-5' : 'translate-x-0'
                            )}
                          />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Agenda & Cover Image */}
                  <div className="bg-stone-50/70 rounded-2xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowNotesAndCover((prev) => !prev)}
                      className="w-full px-4 py-3 flex items-center justify-between text-xs font-medium text-slate-700 hover:bg-stone-100/70 transition-colors cursor-pointer"
                    >
                      <span>Agenda & link preview image</span>
                      <ChevronDown
                        size={15}
                        className={cn('text-slate-400 transition-transform duration-150', showNotesAndCover && 'rotate-180')}
                      />
                    </button>

                    {showNotesAndCover && (
                      <div className="px-4 pb-4 pt-1 space-y-3.5">
                        <div className="space-y-1.5 pt-2">
                          <label htmlFor="schedule-agenda" className="block text-xs font-medium text-slate-600">
                            Agenda or notes
                          </label>
                          <textarea
                            id="schedule-agenda"
                            placeholder="Share talking points or prep notes..."
                            rows={2}
                            className="w-full px-3 py-2 bg-white rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/40 transition-colors resize-none leading-relaxed"
                            value={newMeeting.description}
                            onChange={(e) => setNewMeeting((prev) => ({ ...prev, description: e.target.value }))}
                          />
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-slate-600">Link preview image</span>
                            {newMeeting.coverImage && (
                              <button
                                type="button"
                                onClick={() => setNewMeeting((prev) => ({ ...prev, coverImage: '' }))}
                                className="text-xs text-slate-500 hover:text-rose-600 transition-colors cursor-pointer"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                          {newMeeting.coverImage ? (
                            <div className="relative h-28 rounded-xl overflow-hidden bg-stone-100">
                              <img src={newMeeting.coverImage} alt="Meeting cover" className="w-full h-full object-cover" />
                              <label className="absolute top-2 right-2 px-2.5 py-1 bg-white/95 hover:bg-white text-slate-800 rounded-lg text-[11px] font-medium shadow-xs cursor-pointer flex items-center gap-1 whitespace-nowrap">
                                <Upload size={12} />
                                <span>Replace</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    if (!file) return;
                                    try {
                                      const compressed = await compressCoverImageFile(file);
                                      setNewMeeting((prev) => ({ ...prev, coverImage: compressed }));
                                    } catch {}
                                  }}
                                />
                              </label>
                            </div>
                          ) : (
                            <label className="flex items-center justify-between gap-2 px-3 py-2.5 bg-white hover:bg-stone-100/70 rounded-xl cursor-pointer transition-colors">
                              <span className="flex items-center gap-2 min-w-0">
                                <Upload size={14} className="text-slate-400 shrink-0" />
                                <span className="text-xs text-slate-600 truncate">Upload invite cover photo</span>
                              </span>
                              <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">Choose</span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={async (e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  try {
                                    const compressed = await compressCoverImageFile(file);
                                    setNewMeeting((prev) => ({ ...prev, coverImage: compressed }));
                                  } catch {}
                                }}
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-5 py-3.5 bg-white flex items-center justify-end gap-2 shrink-0 border-t border-neutral-200/70">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 bg-stone-100 hover:bg-stone-200/70 text-slate-700 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {mode === 'edit' ? 'Save changes' : 'Schedule & copy link'}
                  </button>
                </div>
              </form>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
