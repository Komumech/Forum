export type NotificationSoundId =
  | 'forum-chime'
  | 'soft-glass'
  | 'marimba-pulse'
  | 'amber-bell'
  | 'silent';

export interface NotificationSoundOption {
  id: NotificationSoundId;
  label: string;
  description: string;
}

export const NOTIFICATION_SOUND_OPTIONS: NotificationSoundOption[] = [
  { id: 'forum-chime', label: 'Forum Chime', description: 'Warm two-note harmonic chime' },
  { id: 'soft-glass', label: 'Soft Glass', description: 'Crisp high crystal tone' },
  { id: 'marimba-pulse', label: 'Marimba Pulse', description: 'Grounded wooden triad tap' },
  { id: 'amber-bell', label: 'Amber Bell', description: 'Calm resonant studio bell' },
  { id: 'silent', label: 'Silent', description: 'Visual alerts without audio' },
];

const SOUND_PREF_KEY = 'forum_notification_sound_v1';
const VOLUME_PREF_KEY = 'forum_notification_volume_v1';

let sharedAudioCtx: AudioContext | null = null;
let lastChimePlayedAt = 0;

export function getNotificationSoundPreference(): NotificationSoundId {
  if (typeof window === 'undefined') return 'forum-chime';
  try {
    const saved = localStorage.getItem(SOUND_PREF_KEY) as NotificationSoundId | null;
    if (saved && NOTIFICATION_SOUND_OPTIONS.some((o) => o.id === saved)) {
      return saved;
    }
  } catch {}
  return 'forum-chime';
}

export function saveNotificationSoundPreference(soundId: NotificationSoundId): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SOUND_PREF_KEY, soundId);
  } catch {}
}

export function getNotificationSoundVolume(): number {
  if (typeof window === 'undefined') return 0.72;
  try {
    const raw = Number(localStorage.getItem(VOLUME_PREF_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  } catch {}
  return 0.72;
}

export function saveNotificationSoundVolume(volume: number): void {
  if (typeof window === 'undefined') return;
  try {
    const clamped = Math.max(0, Math.min(1, volume));
    localStorage.setItem(VOLUME_PREF_KEY, String(clamped));
  } catch {}
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
) {
  const start = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.03);
}

export function playNotificationSound(
  overrideId?: NotificationSoundId,
  overrideVolume?: number,
  bypassDebounce = false
): void {
  const soundId = overrideId || getNotificationSoundPreference();
  if (soundId === 'silent') return;

  const now = Date.now();
  if (!bypassDebounce && now - lastChimePlayedAt < 450) {
    return;
  }
  lastChimePlayedAt = now;

  const ctx = getAudioContext();
  if (!ctx) return;

  const vol = Math.max(0.05, Math.min(1, overrideVolume ?? getNotificationSoundVolume()));

  try {
    switch (soundId) {
      case 'soft-glass': {
        scheduleTone(ctx, 1046.5, 0, 0.24, 0.14 * vol, 'sine');
        scheduleTone(ctx, 1567.98, 0.075, 0.32, 0.11 * vol, 'sine');
        break;
      }
      case 'marimba-pulse': {
        scheduleTone(ctx, 523.25, 0, 0.16, 0.18 * vol, 'triangle');
        scheduleTone(ctx, 659.25, 0.085, 0.18, 0.16 * vol, 'triangle');
        scheduleTone(ctx, 783.99, 0.17, 0.28, 0.15 * vol, 'triangle');
        break;
      }
      case 'amber-bell': {
        scheduleTone(ctx, 698.46, 0, 0.48, 0.16 * vol, 'sine');
        scheduleTone(ctx, 1396.91, 0, 0.30, 0.05 * vol, 'sine');
        scheduleTone(ctx, 880.0, 0.14, 0.42, 0.11 * vol, 'sine');
        break;
      }
      case 'forum-chime':
      default: {
        scheduleTone(ctx, 587.33, 0, 0.22, 0.15 * vol, 'sine');
        scheduleTone(ctx, 880.0, 0.095, 0.36, 0.14 * vol, 'sine');
        break;
      }
    }
  } catch {}
}
