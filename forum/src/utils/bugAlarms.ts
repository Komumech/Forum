import {
  MeetingAlarmToneId,
  previewMeetingAlarmTone,
  startMeetingAlarmLoop,
} from './meetingAlarm';

export type BugAlarmCategoryId = 'connection' | 'audio' | 'join' | 'runtime';

export interface BugAlarmCategoryPrefs {
  enabled: boolean;
  tone: MeetingAlarmToneId;
  volume: number;
  vibrate: boolean;
}

export type BugAlarmConfigMap = Record<BugAlarmCategoryId, BugAlarmCategoryPrefs>;

export interface BugCategoryMeta {
  id: BugAlarmCategoryId;
  label: string;
  shortLabel: string;
  description: string;
  defaultTone: MeetingAlarmToneId;
}

export const BUG_ALARM_CATEGORIES: BugCategoryMeta[] = [
  {
    id: 'connection',
    label: 'Connection & Signal',
    shortLabel: 'Connection',
    description: 'LiveKit signal drops, 401/503 token rejections, WebSocket failures.',
    defaultTone: 'urgent-pulse',
  },
  {
    id: 'audio',
    label: 'Audio & Mic',
    shortLabel: 'Audio',
    description: 'Microphone capture errors, AudioWorklet denoiser, echo & mute alerts.',
    defaultTone: 'classic-alarm',
  },
  {
    id: 'join',
    label: 'Join & Media',
    shortLabel: 'Join',
    description: 'Pre-join room timeouts, camera/device allocation, screen share failures.',
    defaultTone: 'studio-bell',
  },
  {
    id: 'runtime',
    label: 'App & Auth',
    shortLabel: 'App',
    description: 'Runtime crashes, unhandled rejections, sign-in & Firestore errors.',
    defaultTone: 'morning-chime',
  },
];

const BUG_ALARM_STORAGE_KEY = 'forum_admin_bug_alarms_v1';

export const DEFAULT_BUG_ALARM_CONFIG: BugAlarmConfigMap = {
  connection: { enabled: true, tone: 'urgent-pulse', volume: 0.9, vibrate: true },
  audio: { enabled: true, tone: 'classic-alarm', volume: 0.85, vibrate: true },
  join: { enabled: true, tone: 'studio-bell', volume: 0.85, vibrate: true },
  runtime: { enabled: true, tone: 'morning-chime', volume: 0.8, vibrate: true },
};

export function getBugAlarmConfig(): BugAlarmConfigMap {
  if (typeof window === 'undefined') return DEFAULT_BUG_ALARM_CONFIG;
  try {
    const raw = localStorage.getItem(BUG_ALARM_STORAGE_KEY);
    if (!raw) return DEFAULT_BUG_ALARM_CONFIG;
    const parsed = JSON.parse(raw);
    const result: BugAlarmConfigMap = { ...DEFAULT_BUG_ALARM_CONFIG };
    (Object.keys(DEFAULT_BUG_ALARM_CONFIG) as BugAlarmCategoryId[]).forEach((cat) => {
      const item = parsed?.[cat];
      if (item && typeof item === 'object') {
        result[cat] = {
          enabled: item.enabled !== false,
          tone:
            item.tone === 'classic-alarm' ||
            item.tone === 'urgent-pulse' ||
            item.tone === 'morning-chime' ||
            item.tone === 'studio-bell'
              ? item.tone
              : DEFAULT_BUG_ALARM_CONFIG[cat].tone,
          volume:
            typeof item.volume === 'number' && item.volume >= 0.1 && item.volume <= 1
              ? item.volume
              : DEFAULT_BUG_ALARM_CONFIG[cat].volume,
          vibrate: item.vibrate !== false,
        };
      }
    });
    return result;
  } catch {
    return DEFAULT_BUG_ALARM_CONFIG;
  }
}

export function saveBugAlarmConfig(config: BugAlarmConfigMap): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(BUG_ALARM_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}

export function classifyBugReport(report: {
  source?: string;
  errorMessage?: string;
  stack?: string;
}): BugAlarmCategoryId {
  const text = `${report.source || ''} ${report.errorMessage || ''} ${report.stack || ''}`.toLowerCase();
  if (
    /livekit|signal connection|401|notallowed|invalid token|websocket|serverunreachable|reconnect|ice|turn|pc connection/.test(
      text
    )
  ) {
    return 'connection';
  }
  if (
    /microphone|audio|audioworklet|rnnoise|noise|echo|speaker|mute|getusermedia.*audio|setmicrophone/.test(
      text
    )
  ) {
    return 'audio';
  }
  if (/join|camera|video|screenshare|screen share|isolated feed|device|token request/.test(text)) {
    return 'join';
  }
  return 'runtime';
}

export function previewBugCategoryTone(category: BugAlarmCategoryId, config: BugAlarmConfigMap): void {
  const pref = config[category] || DEFAULT_BUG_ALARM_CONFIG[category];
  previewMeetingAlarmTone(pref.tone, pref.volume);
}

export function ringBugCategoryAlarm(
  category: BugAlarmCategoryId,
  config: BugAlarmConfigMap,
  meta?: { title?: string; subtitle?: string }
): boolean {
  const pref = config[category] || DEFAULT_BUG_ALARM_CONFIG[category];
  if (!pref.enabled) return false;
  startMeetingAlarmLoop(pref.tone, pref.volume, pref.vibrate, meta);
  return true;
}
