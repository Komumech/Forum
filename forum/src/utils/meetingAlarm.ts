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
const MAX_ALARM_DURATION_MS = 120_000;

const DEFAULT_PREFS: MeetingAlarmPrefs = {
  enabled: true,
  leadMinutes: 1,
  tone: 'classic-alarm',
  volume: 0.85,
  vibrate: true,
};

let alarmAudioCtx: AudioContext | null = null;
let alarmLoopAudioEl: HTMLAudioElement | null = null;
let alarmAudioUnlocked = false;
let loopIntervalId: number | null = null;
let autoStopTimeoutId: number | null = null;
let vibrateIntervalId: number | null = null;
let originalTitle: string | null = null;

const wavUrlCache = new Map<MeetingAlarmToneId | 'silent', string>();

function writeWavString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function encodeMonoWavUrl(samples: Float32Array, sampleRate: number): string {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeWavString(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeWavString(view, 8, 'WAVE');
  writeWavString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeWavString(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

function addSynthNote(
  buf: Float32Array,
  sampleRate: number,
  freq: number,
  offsetSec: number,
  durationSec: number,
  amp: number,
  wave: 'sine' | 'triangle' | 'square' = 'triangle'
) {
  const startIdx = Math.max(0, Math.floor(offsetSec * sampleRate));
  const totalSamples = Math.floor(durationSec * sampleRate);
  const fadeSamples = Math.max(1, Math.floor(0.015 * sampleRate));

  for (let i = 0; i < totalSamples; i++) {
    const idx = startIdx + i;
    if (idx >= buf.length) break;
    const t = i / sampleRate;
    const phase = 2 * Math.PI * freq * t;
    let raw = 0;
    if (wave === 'sine') {
      raw = Math.sin(phase);
    } else if (wave === 'square') {
      raw = Math.sin(phase) >= 0 ? 0.65 : -0.65;
    } else {
      raw = (2 / Math.PI) * Math.asin(Math.sin(phase));
    }

    let env = 1;
    if (i < fadeSamples) {
      env = i / fadeSamples;
    } else if (i > totalSamples - fadeSamples * 2) {
      env = Math.max(0, (totalSamples - i) / (fadeSamples * 2));
    }
    buf[idx] = Math.max(-0.95, Math.min(0.95, buf[idx] + raw * amp * env));
  }
}

function getToneWavUrl(tone: MeetingAlarmToneId | 'silent'): string | null {
  if (typeof window === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return null;
  }
  const existing = wavUrlCache.get(tone);
  if (existing) return existing;

  const sampleRate = 22050;
  if (tone === 'silent') {
    const silentSamples = new Float32Array(Math.floor(sampleRate * 0.08));
    const url = encodeMonoWavUrl(silentSamples, sampleRate);
    wavUrlCache.set('silent', url);
    return url;
  }

  // 1.75s loopable alarm cycle matching Web Audio cadences
  const cycleSeconds = 1.75;
  const buf = new Float32Array(Math.floor(sampleRate * cycleSeconds));

  switch (tone) {
    case 'urgent-pulse': {
      addSynthNote(buf, sampleRate, 880, 0, 0.14, 0.52, 'triangle');
      addSynthNote(buf, sampleRate, 880, 0.19, 0.14, 0.52, 'triangle');
      addSynthNote(buf, sampleRate, 1174.66, 0.38, 0.14, 0.56, 'triangle');
      addSynthNote(buf, sampleRate, 1174.66, 0.57, 0.24, 0.56, 'triangle');
      break;
    }
    case 'morning-chime': {
      addSynthNote(buf, sampleRate, 523.25, 0, 0.24, 0.45, 'sine');
      addSynthNote(buf, sampleRate, 659.25, 0.18, 0.24, 0.45, 'sine');
      addSynthNote(buf, sampleRate, 783.99, 0.36, 0.26, 0.48, 'sine');
      addSynthNote(buf, sampleRate, 1046.5, 0.56, 0.48, 0.5, 'sine');
      break;
    }
    case 'studio-bell': {
      addSynthNote(buf, sampleRate, 659.25, 0, 0.55, 0.48, 'sine');
      addSynthNote(buf, sampleRate, 1318.5, 0, 0.35, 0.18, 'sine');
      addSynthNote(buf, sampleRate, 987.77, 0.26, 0.65, 0.48, 'sine');
      break;
    }
    case 'classic-alarm':
    default: {
      addSynthNote(buf, sampleRate, 932.33, 0, 0.16, 0.48, 'square');
      addSynthNote(buf, sampleRate, 932.33, 0.21, 0.16, 0.48, 'square');
      addSynthNote(buf, sampleRate, 932.33, 0.42, 0.16, 0.48, 'square');
      addSynthNote(buf, sampleRate, 1174.66, 0.65, 0.34, 0.46, 'triangle');
      break;
    }
  }

  const url = encodeMonoWavUrl(buf, sampleRate);
  wavUrlCache.set(tone, url);
  return url;
}

function getOrCreateLoopAudioEl(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!alarmLoopAudioEl) {
    alarmLoopAudioEl = new Audio();
    alarmLoopAudioEl.preload = 'auto';
    (alarmLoopAudioEl as any).playsInline = true;
  }
  return alarmLoopAudioEl;
}

function emitAudioUnlockState() {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent('forum:alarm-audio-state', {
        detail: { unlocked: isMeetingAlarmAudioUnlocked() },
      })
    );
  } catch {}
}

function ensureAlarmAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!alarmAudioCtx || alarmAudioCtx.state === 'closed') {
    alarmAudioCtx = new Ctx();
  }
  if (alarmAudioCtx.state === 'suspended') {
    void alarmAudioCtx
      .resume()
      .then(() => {
        if (alarmAudioCtx?.state === 'running') {
          alarmAudioUnlocked = true;
          emitAudioUnlockState();
        }
      })
      .catch(() => {});
  } else if (alarmAudioCtx.state === 'running') {
    alarmAudioUnlocked = true;
  }
  return alarmAudioCtx;
}

export function isMeetingAlarmAudioUnlocked(): boolean {
  if (alarmAudioUnlocked) return true;
  if (alarmAudioCtx && alarmAudioCtx.state === 'running') return true;
  return false;
}

export async function unlockMeetingAlarmAudio(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  let unlockedAny = false;

  const ctx = ensureAlarmAudioContext();
  if (ctx) {
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (ctx.state === 'running') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.02);
        unlockedAny = true;
      }
    } catch {}
  }

  const el = getOrCreateLoopAudioEl();
  const silentUrl = getToneWavUrl('silent');
  if (el && silentUrl) {
    try {
      // Only play silent primer if an actual alarm isn't currently ringing
      if (loopIntervalId === null) {
        el.loop = false;
        el.src = silentUrl;
        el.volume = 0.01;
        await el.play();
        el.pause();
        el.currentTime = 0;
      }
      unlockedAny = true;
    } catch {}
  }

  if (unlockedAny) {
    alarmAudioUnlocked = true;
    emitAudioUnlockState();
  }
  return isMeetingAlarmAudioUnlocked();
}

export function bindAutoAudioUnlock(): () => void {
  if (typeof window === 'undefined') return () => {};
  const onGesture = () => {
    if (isMeetingAlarmAudioUnlocked()) {
      detach();
      return;
    }
    void unlockMeetingAlarmAudio().then((ok) => {
      if (ok) detach();
    });
  };
  const detach = () => {
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('touchstart', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
  return detach;
}

export function setAlarmAppBadge(count = 1): void {
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as any;
    if (typeof nav.setAppBadge === 'function') {
      void nav.setAppBadge(Math.max(1, Math.round(count))).catch(() => {});
    }
  } catch {}
}

export function clearAlarmAppBadge(): void {
  if (typeof navigator === 'undefined') return;
  try {
    const nav = navigator as any;
    if (typeof nav.clearAppBadge === 'function') {
      void nav.clearAppBadge().catch(() => {});
    }
  } catch {}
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
  gain.gain.setValueAtTime(
    Math.max(0.001, peakGain),
    Math.max(start + 0.02, start + durationSec - 0.04)
  );
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.03);
}

function playSingleAlarmCycle(tone: MeetingAlarmToneId, volume: number) {
  const ctx = ensureAlarmAudioContext();
  if (!ctx || ctx.state !== 'running') return;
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
  void unlockMeetingAlarmAudio();
  const vol = Math.max(0.1, Math.min(1, volume));
  const el = getOrCreateLoopAudioEl();
  const wavUrl = getToneWavUrl(tone);

  if (el && wavUrl) {
    try {
      el.pause();
      el.loop = false;
      el.src = wavUrl;
      el.volume = vol;
      el.currentTime = 0;
      void el
        .play()
        .then(() => {
          alarmAudioUnlocked = true;
          emitAudioUnlockState();
        })
        .catch(() => {
          playSingleAlarmCycle(tone, vol);
        });
    } catch {
      playSingleAlarmCycle(tone, vol);
    }
  } else {
    playSingleAlarmCycle(tone, vol);
  }

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([160, 80, 160]);
    } catch {}
  }
}

function updateAlarmMediaSession(meta?: { title?: string; subtitle?: string }) {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    const MediaMetadataCtor = (window as any).MediaMetadata;
    if (MediaMetadataCtor) {
      navigator.mediaSession.metadata = new MediaMetadataCtor({
        title: meta?.title || 'Meeting Alarm Ringing',
        artist: meta?.subtitle || 'Forum Admin Alarm',
        album: 'Komu Forum',
        artwork: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
    }
    navigator.mediaSession.playbackState = 'playing';
    const stopHandler = () => {
      stopMeetingAlarmLoop();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('forum:alarm-control', { detail: { type: 'FORUM_ALARM_STOP' } })
        );
      }
    };
    navigator.mediaSession.setActionHandler('stop', stopHandler);
    navigator.mediaSession.setActionHandler('pause', stopHandler);
  } catch {}
}

function clearAlarmMediaSession() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = 'none';
    navigator.mediaSession.setActionHandler('stop', null);
    navigator.mediaSession.setActionHandler('pause', null);
  } catch {}
}

export function startMeetingAlarmLoop(
  toneOverride?: MeetingAlarmToneId,
  volumeOverride?: number,
  vibrateOverride?: boolean,
  meta?: { title?: string; subtitle?: string }
): void {
  stopMeetingAlarmLoop();
  const prefs = getMeetingAlarmPrefs();
  const tone = toneOverride || prefs.tone;
  const volume = Math.max(0.1, Math.min(1, typeof volumeOverride === 'number' ? volumeOverride : prefs.volume));
  const shouldVibrate = typeof vibrateOverride === 'boolean' ? vibrateOverride : prefs.vibrate;

  setAlarmAppBadge(1);
  updateAlarmMediaSession(meta);

  // Primary reliable background playback via looping synthesized WAV HTMLAudioElement
  let htmlAudioPlaying = false;
  const el = getOrCreateLoopAudioEl();
  const wavUrl = getToneWavUrl(tone);
  if (el && wavUrl) {
    try {
      el.loop = true;
      el.src = wavUrl;
      el.volume = volume;
      el.currentTime = 0;
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        htmlAudioPlaying = true;
        void playPromise
          .then(() => {
            alarmAudioUnlocked = true;
            emitAudioUnlockState();
          })
          .catch(() => {
            htmlAudioPlaying = false;
            playSingleAlarmCycle(tone, volume);
          });
      }
    } catch {
      htmlAudioPlaying = false;
    }
  }

  // Fallback / reinforcement via Web Audio API when HTMLAudioElement cannot autoplay
  if (!htmlAudioPlaying) {
    playSingleAlarmCycle(tone, volume);
  }
  loopIntervalId = window.setInterval(() => {
    const audioEl = alarmLoopAudioEl;
    if (!audioEl || audioEl.paused) {
      playSingleAlarmCycle(tone, volume);
    }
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
    document.title = meta?.title ? `RINGING: ${meta.title} — Forum Alarm` : 'Meeting Alarm Ringing — Forum Alarm';
  }

  autoStopTimeoutId = window.setTimeout(() => {
    stopMeetingAlarmLoop();
  }, MAX_ALARM_DURATION_MS);
}

export function stopMeetingAlarmLoop(): void {
  if (alarmLoopAudioEl) {
    try {
      alarmLoopAudioEl.pause();
      alarmLoopAudioEl.loop = false;
      alarmLoopAudioEl.currentTime = 0;
    } catch {}
  }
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
  clearAlarmMediaSession();
  clearAlarmAppBadge();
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
