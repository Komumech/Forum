export type MeetingAlarmToneId =
  | 'classic-alarm'
  | 'urgent-pulse'
  | 'morning-chime'
  | 'studio-bell';

export type MeetingAlarmLeadMinutes = 0 | 1 | 5 | 10;

export interface MeetingAlarmToneOption {
  id: MeetingAlarmToneId;
  label: string;
  description: string;
}

export const MEETING_ALARM_TONES: MeetingAlarmToneOption[] = [
  {
    id: 'classic-alarm',
    label: 'Classic Alarm',
    description: 'Clear twin-beep phone & desk alarm cadence',
  },
  {
    id: 'urgent-pulse',
    label: 'Priority Ring',
    description: 'Crisp four-pulse meeting wake tone',
  },
  {
    id: 'morning-chime',
    label: 'Morning Chime',
    description: 'Rising three-note harmonic alarm',
  },
  {
    id: 'studio-bell',
    label: 'Studio Bell',
    description: 'Resonant broadcast bell alert',
  },
];

export interface MeetingAlarmPrefs {
  enabled: boolean;
  leadMinutes: MeetingAlarmLeadMinutes;
  tone: MeetingAlarmToneId;
  volume: number;
  vibrate: boolean;
}

export interface MeetingAlarmTriggerPayload {
  meetingId: string;
  roomId: string;
  title: string;
  hostName?: string;
  startTimeMs: number;
  tone?: MeetingAlarmToneId;
  isTest?: boolean;
}

interface StoredAlarmRecord {
  dismissed?: boolean;
  snoozeUntilMs?: number;
  triggeredAtMs?: number;
}

const ALARM_PREFS_KEY = 'forum_meeting_alarm_prefs_v1';
const ALARM_STATE_KEY = 'forum_meeting_alarm_state_v1';
const MAX_ALARM_DURATION_MS = 90_000;

const DEFAULT_PREFS: MeetingAlarmPrefs = {
  enabled: true,
  leadMinutes: 1,
  tone: 'classic-alarm',
  volume: 0.85,
  vibrate: true,
};

let alarmAudioCtx: AudioContext | null = null;
let loopIntervalId: number | null = null;
let autoStopTimeoutId: number | null = null;
let vibrateIntervalId: number | null = null;
let originalTitle: string | null = null;

function ensureAlarmAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!alarmAudioCtx || alarmAudioCtx.state === 'closed') {
    alarmAudioCtx = new Ctx();
  }
  if (alarmAudioCtx.state === 'suspended') {
    void alarmAudioCtx.resume().catch(() => {});
  }
  return alarmAudioCtx;
}

function scheduleAlarmNote(
  ctx: AudioContext,
  freq: number,
  offsetSec: number,
  durationSec: number,
  peakGain: number,
  wave: OscillatorType = 'triangle'
) {
  const start = ctx.currentTime + offsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain), start + 0.015);
  gain.gain.setValueAtTime(Math.max(0.001, peakGain), Math.max(start + 0.02, start + durationSec - 0.04));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.03);
}

function playSingleAlarmCycle(tone: MeetingAlarmToneId, volume: number) {
  const ctx = ensureAlarmAudioContext();
  if (!ctx) return;
  const vol = Math.max(0.1, Math.min(1, volume));

  try {
    switch (tone) {
      case 'urgent-pulse': {
        scheduleAlarmNote(ctx, 880, 0, 0.14, 0.24 * vol, 'triangle');
        scheduleAlarmNote(ctx, 880, 0.19, 0.14, 0.24 * vol, 'triangle');
        scheduleAlarmNote(ctx, 1174.66, 0.38, 0.14, 0.24 * vol, 'triangle');
        scheduleAlarmNote(ctx, 1174.66, 0.57, 0.22, 0.24 * vol, 'triangle');
        break;
      }
      case 'morning-chime': {
        scheduleAlarmNote(ctx, 523.25, 0, 0.24, 0.22 * vol, 'sine');
        scheduleAlarmNote(ctx, 659.25, 0.18, 0.24, 0.22 * vol, 'sine');
        scheduleAlarmNote(ctx, 783.99, 0.36, 0.26, 0.22 * vol, 'sine');
        scheduleAlarmNote(ctx, 1046.5, 0.56, 0.45, 0.22 * vol, 'sine');
        break;
      }
      case 'studio-bell': {
        scheduleAlarmNote(ctx, 659.25, 0, 0.55, 0.24 * vol, 'sine');
        scheduleAlarmNote(ctx, 1318.5, 0, 0.35, 0.08 * vol, 'sine');
        scheduleAlarmNote(ctx, 987.77, 0.26, 0.65, 0.22 * vol, 'sine');
        break;
      }
      case 'classic-alarm':
      default: {
        scheduleAlarmNote(ctx, 932.33, 0, 0.16, 0.26 * vol, 'square');
        scheduleAlarmNote(ctx, 932.33, 0.21, 0.16, 0.26 * vol, 'square');
        scheduleAlarmNote(ctx, 932.33, 0.42, 0.16, 0.26 * vol, 'square');
        scheduleAlarmNote(ctx, 1174.66, 0.65, 0.32, 0.22 * vol, 'triangle');
        break;
      }
    }
  } catch {}
}

export function getMeetingAlarmPrefs(): MeetingAlarmPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(ALARM_PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw);
    const lead = [0, 1, 5, 10].includes(Number(parsed.leadMinutes))
      ? (Number(parsed.leadMinutes) as MeetingAlarmLeadMinutes)
      : 1;
    const tone = MEETING_ALARM_TONES.some((t) => t.id === parsed.tone)
      ? (parsed.tone as MeetingAlarmToneId)
      : 'classic-alarm';
    const volume =
      typeof parsed.volume === 'number' && parsed.volume >= 0.1 && parsed.volume <= 1
        ? parsed.volume
        : 0.85;
    return {
      enabled: parsed.enabled !== false,
      leadMinutes: lead,
      tone,
      volume,
      vibrate: parsed.vibrate !== false,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveMeetingAlarmPrefs(prefs: MeetingAlarmPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(ALARM_PREFS_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent('forum:alarm-prefs-changed', { detail: prefs }));
  } catch {}
}

export function previewMeetingAlarmTone(tone: MeetingAlarmToneId, volume = 0.85): void {
  playSingleAlarmCycle(tone, volume);
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([160, 80, 160]);
    } catch {}
  }
}

export function startMeetingAlarmLoop(
  toneOverride?: MeetingAlarmToneId,
  volumeOverride?: number,
  vibrateOverride?: boolean
): void {
  stopMeetingAlarmLoop();
  const prefs = getMeetingAlarmPrefs();
  const tone = toneOverride || prefs.tone;
  const volume = typeof volumeOverride === 'number' ? volumeOverride : prefs.volume;
  const shouldVibrate = typeof vibrateOverride === 'boolean' ? vibrateOverride : prefs.vibrate;

  playSingleAlarmCycle(tone, volume);
  loopIntervalId = window.setInterval(() => {
    playSingleAlarmCycle(tone, volume);
  }, 1750);

  if (shouldVibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    const pulseVibrate = () => {
      try {
        navigator.vibrate([320, 140, 320, 140, 420]);
      } catch {}
    };
    pulseVibrate();
    vibrateIntervalId = window.setInterval(pulseVibrate, 1900);
  }

  if (typeof document !== 'undefined') {
    if (originalTitle === null) {
      originalTitle = document.title;
    }
    document.title = 'Meeting Alarm Ringing — Komu Forum';
  }

  autoStopTimeoutId = window.setTimeout(() => {
    stopMeetingAlarmLoop();
  }, MAX_ALARM_DURATION_MS);
}

export function stopMeetingAlarmLoop(): void {
  if (loopIntervalId !== null) {
    window.clearInterval(loopIntervalId);
    loopIntervalId = null;
  }
  if (vibrateIntervalId !== null) {
    window.clearInterval(vibrateIntervalId);
    vibrateIntervalId = null;
  }
  if (autoStopTimeoutId !== null) {
    window.clearTimeout(autoStopTimeoutId);
    autoStopTimeoutId = null;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {}
  }
  if (typeof document !== 'undefined' && originalTitle !== null) {
    document.title = originalTitle;
    originalTitle = null;
  }
}

export function buildAlarmKey(meetingId: string, startTimeMs: number): string {
  return `${meetingId}:${Math.round(startTimeMs / 60_000)}`;
}

function readAlarmStateMap(): Record<string, StoredAlarmRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(ALARM_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAlarmStateMap(map: Record<string, StoredAlarmRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    const now = Date.now();
    const trimmedEntries = Object.entries(map)
      .filter(([, rec]) => !rec.triggeredAtMs || now - rec.triggeredAtMs < 7 * 24 * 60 * 60 * 1000)
      .slice(-60);
    localStorage.setItem(ALARM_STATE_KEY, JSON.stringify(Object.fromEntries(trimmedEntries)));
  } catch {}
}

export function getAlarmRecord(key: string): StoredAlarmRecord {
  const map = readAlarmStateMap();
  return map[key] || {};
}

export function markAlarmTriggered(key: string): void {
  const map = readAlarmStateMap();
  map[key] = {
    ...(map[key] || {}),
    triggeredAtMs: Date.now(),
  };
  writeAlarmStateMap(map);
}

export function snoozeMeetingAlarm(key: string, minutes = 5): number {
  const snoozeUntilMs = Date.now() + minutes * 60_000;
  const map = readAlarmStateMap();
  map[key] = {
    ...(map[key] || {}),
    dismissed: false,
    snoozeUntilMs,
    triggeredAtMs: Date.now(),
  };
  writeAlarmStateMap(map);
  return snoozeUntilMs;
}

export function dismissMeetingAlarm(key: string): void {
  const map = readAlarmStateMap();
  map[key] = {
    ...(map[key] || {}),
    dismissed: true,
    snoozeUntilMs: undefined,
    triggeredAtMs: Date.now(),
  };
  writeAlarmStateMap(map);
}

export function triggerManualMeetingAlarm(payload: MeetingAlarmTriggerPayload): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('forum:ring-meeting', { detail: payload }));
}
