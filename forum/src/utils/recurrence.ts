export type RecurrenceRule =
  | 'none'
  | 'daily'
  | 'weekdays'
  | 'weekly'
  | 'biweekly'
  | 'monthly';

export const RECURRENCE_OPTIONS: Array<{
  value: RecurrenceRule;
  label: string;
  shortLabel: string;
}> = [
  { value: 'none', label: 'Does not repeat', shortLabel: '' },
  { value: 'daily', label: 'Every day', shortLabel: 'Daily' },
  { value: 'weekdays', label: 'Every weekday (Mon–Fri)', shortLabel: 'Weekdays' },
  { value: 'weekly', label: 'Every week', shortLabel: 'Weekly' },
  { value: 'biweekly', label: 'Every 2 weeks', shortLabel: 'Biweekly' },
  { value: 'monthly', label: 'Every month', shortLabel: 'Monthly' },
];

export function normalizeRecurrence(raw: unknown): RecurrenceRule {
  const val = String(raw || 'none').trim().toLowerCase();
  if (
    val === 'daily' ||
    val === 'weekdays' ||
    val === 'weekly' ||
    val === 'biweekly' ||
    val === 'monthly'
  ) {
    return val;
  }
  return 'none';
}

export function isRecurringRule(raw: unknown): boolean {
  return normalizeRecurrence(raw) !== 'none';
}

export function getRecurrenceLabel(raw: unknown): string {
  const rule = normalizeRecurrence(raw);
  return RECURRENCE_OPTIONS.find((o) => o.value === rule)?.label || 'Does not repeat';
}

export function getRecurrenceShortLabel(raw: unknown): string {
  const rule = normalizeRecurrence(raw);
  return RECURRENCE_OPTIONS.find((o) => o.value === rule)?.shortLabel || '';
}

export function advanceByRecurrence(base: Date, rule: RecurrenceRule, steps = 1): Date {
  if (steps === 0 || rule === 'none') return new Date(base.getTime());
  const next = new Date(base.getTime());

  if (rule === 'daily') {
    next.setDate(next.getDate() + steps);
    return next;
  }

  if (rule === 'weekdays') {
    let remaining = Math.abs(steps);
    const dir = steps > 0 ? 1 : -1;
    while (remaining > 0) {
      next.setDate(next.getDate() + dir);
      const day = next.getDay();
      if (day !== 0 && day !== 6) {
        remaining--;
      }
    }
    return next;
  }

  if (rule === 'weekly') {
    next.setDate(next.getDate() + 7 * steps);
    return next;
  }

  if (rule === 'biweekly') {
    next.setDate(next.getDate() + 14 * steps);
    return next;
  }

  if (rule === 'monthly') {
    const targetDay = base.getDate();
    const targetYear = base.getFullYear();
    const targetMonth = base.getMonth() + steps;
    const candidate = new Date(
      targetYear,
      targetMonth,
      1,
      base.getHours(),
      base.getMinutes(),
      base.getSeconds(),
      base.getMilliseconds()
    );
    const daysInMonth = new Date(
      candidate.getFullYear(),
      candidate.getMonth() + 1,
      0
    ).getDate();
    candidate.setDate(Math.min(targetDay, daysInMonth));
    return candidate;
  }

  return next;
}

export interface MeetingOccurrenceWindow {
  startTime: Date;
  endTime: Date;
  occurrenceKey: string;
  occurrenceIndex: number;
  isLive: boolean;
  isPast: boolean;
}

export function getMeetingDurationMs(startTime: Date, endTime?: Date | null): number {
  if (endTime instanceof Date && !Number.isNaN(endTime.getTime())) {
    const diff = endTime.getTime() - startTime.getTime();
    if (diff >= 5 * 60000 && diff <= 12 * 3600000) return diff;
  }
  return 45 * 60000;
}

export function getNextOccurrence(
  baseStart: Date,
  baseEnd: Date | undefined | null,
  rawRule: unknown,
  nowMs = Date.now(),
  gracePastMs = 10 * 60000
): MeetingOccurrenceWindow {
  const rule = normalizeRecurrence(rawRule);
  const durationMs = getMeetingDurationMs(baseStart, baseEnd);
  const baseStartMs = baseStart.getTime();
  const baseEndMs = baseStartMs + durationMs;

  if (rule === 'none') {
    return {
      startTime: new Date(baseStartMs),
      endTime: new Date(baseEndMs),
      occurrenceKey: `${baseStartMs}`,
      occurrenceIndex: 0,
      isLive: nowMs >= baseStartMs && nowMs <= baseEndMs,
      isPast: nowMs > baseEndMs + gracePastMs,
    };
  }

  // If the first occurrence hasn't ended (within grace window), return it directly
  if (baseEndMs + gracePastMs >= nowMs) {
    return {
      startTime: new Date(baseStartMs),
      endTime: new Date(baseEndMs),
      occurrenceKey: `${baseStartMs}`,
      occurrenceIndex: 0,
      isLive: nowMs >= baseStartMs && nowMs <= baseEndMs,
      isPast: false,
    };
  }

  // Fast-forward close to nowMs to avoid iterating thousands of days for old recurring rooms
  let step = 0;
  const elapsedMs = Math.max(0, nowMs - baseStartMs);
  if (rule === 'daily') {
    step = Math.max(0, Math.floor(elapsedMs / 86_400_000) - 2);
  } else if (rule === 'weekly') {
    step = Math.max(0, Math.floor(elapsedMs / (7 * 86_400_000)) - 2);
  } else if (rule === 'biweekly') {
    step = Math.max(0, Math.floor(elapsedMs / (14 * 86_400_000)) - 2);
  } else if (rule === 'weekdays') {
    const approxWeekdays = Math.floor((elapsedMs / 86_400_000) * (5 / 7)) - 5;
    step = Math.max(0, approxWeekdays);
  } else if (rule === 'monthly') {
    const nowDate = new Date(nowMs);
    const monthsDiff =
      (nowDate.getFullYear() - baseStart.getFullYear()) * 12 +
      (nowDate.getMonth() - baseStart.getMonth()) -
      2;
    step = Math.max(0, monthsDiff);
  }

  const maxIterations = 4000;
  for (let i = 0; i < maxIterations; i++) {
    const occStart = advanceByRecurrence(baseStart, rule, step);
    const occStartMs = occStart.getTime();
    const occEndMs = occStartMs + durationMs;
    if (occEndMs + gracePastMs >= nowMs) {
      return {
        startTime: occStart,
        endTime: new Date(occEndMs),
        occurrenceKey: `${occStartMs}`,
        occurrenceIndex: step,
        isLive: nowMs >= occStartMs && nowMs <= occEndMs,
        isPast: false,
      };
    }
    step++;
  }

  return {
    startTime: new Date(baseStartMs),
    endTime: new Date(baseEndMs),
    occurrenceKey: `${baseStartMs}`,
    occurrenceIndex: 0,
    isLive: false,
    isPast: true,
  };
}

export function expandMeetingOccurrencesInRange<
  T extends {
    id: string;
    startTime: Date;
    endTime?: Date;
    recurrence?: string;
    status?: string;
  }
>(
  meetings: T[],
  rangeStart: Date,
  rangeEnd: Date,
  maxOccurrencesPerMeeting = 90
): Array<T & { seriesId: string; occurrenceKey: string; isRecurringInstance: boolean }> {
  const startMs = rangeStart.getTime();
  const endMs = rangeEnd.getTime();
  const out: Array<T & { seriesId: string; occurrenceKey: string; isRecurringInstance: boolean }> = [];

  for (const m of meetings) {
    if (!m.startTime || Number.isNaN(m.startTime.getTime())) continue;
    const rule = normalizeRecurrence(m.recurrence);
    const durationMs = getMeetingDurationMs(m.startTime, m.endTime);

    if (rule === 'none') {
      const s = m.startTime.getTime();
      const e = s + durationMs;
      if (e >= startMs && s <= endMs) {
        out.push({
          ...m,
          seriesId: m.id,
          occurrenceKey: `${m.id}_${s}`,
          isRecurringInstance: false,
        });
      }
      continue;
    }

    // Skip series whose very first occurrence starts after rangeEnd
    if (m.startTime.getTime() > endMs) continue;

    // Fast-forward step to rangeStart
    let step = 0;
    if (m.startTime.getTime() < startMs) {
      const elapsedMs = startMs - m.startTime.getTime();
      if (rule === 'daily') {
        step = Math.max(0, Math.floor(elapsedMs / 86_400_000) - 2);
      } else if (rule === 'weekly') {
        step = Math.max(0, Math.floor(elapsedMs / (7 * 86_400_000)) - 2);
      } else if (rule === 'biweekly') {
        step = Math.max(0, Math.floor(elapsedMs / (14 * 86_400_000)) - 2);
      } else if (rule === 'weekdays') {
        step = Math.max(0, Math.floor((elapsedMs / 86_400_000) * (5 / 7)) - 5);
      } else if (rule === 'monthly') {
        const monthsDiff =
          (rangeStart.getFullYear() - m.startTime.getFullYear()) * 12 +
          (rangeStart.getMonth() - m.startTime.getMonth()) -
          2;
        step = Math.max(0, monthsDiff);
      }
    }

    let emitted = 0;
    for (let i = 0; i < 400 && emitted < maxOccurrencesPerMeeting; i++) {
      const occStart = advanceByRecurrence(m.startTime, rule, step);
      const occStartMs = occStart.getTime();
      if (occStartMs > endMs) break;
      const occEndMs = occStartMs + durationMs;
      if (occEndMs >= startMs) {
        out.push({
          ...m,
          id: m.id,
          startTime: occStart,
          endTime: new Date(occEndMs),
          seriesId: m.id,
          occurrenceKey: `${m.id}_${occStartMs}`,
          isRecurringInstance: true,
        });
        emitted++;
      }
      step++;
    }
  }

  return out.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
}
