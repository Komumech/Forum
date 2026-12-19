/**
 * Mobile & Desktop Background Audio Keepalive Helper
 *
 * Keeps WebRTC meeting audio and Web Audio processing active on mobile Chrome (Android)
 * and mobile Safari (iOS) when users switch browser tabs, switch out of Chrome to other apps,
 * or lock their phone screen while remaining in a call.
 */

export type MobileAudioSessionMode = 'auto' | 'play-and-record' | 'playback' | 'transient';

let keepaliveAudioEl: HTMLAudioElement | null = null;
let keepaliveWavUrl: string | null = null;
let keepaliveDesired = false;
let resumeTimerId: number | null = null;
let lastResumeAttemptMs = 0;

function getKeepaliveWavDataUrl(): string {
  if (keepaliveWavUrl) return keepaliveWavUrl;

  const sampleRate = 8000;
  const numSamples = sampleRate; // 1.0 second loop
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  // Use +-1 LSB alternating sample rather than pure 0x0000 so mobile OS media-focus
  // pipelines treat this as active hardware playback while remaining completely inaudible (~-127 dBFS).
  for (let i = 0; i < numSamples; i++) {
    view.setInt16(44 + i * 2, (i & 1) === 0 ? 1 : -1, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 4096;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }

  keepaliveWavUrl = `data:audio/wav;base64,${btoa(binary)}`;
  return keepaliveWavUrl;
}

function handleUnexpectedPause() {
  if (!keepaliveDesired || !keepaliveAudioEl) return;
  const now = Date.now();
  if (now - lastResumeAttemptMs < 350) return;
  lastResumeAttemptMs = now;
  if (resumeTimerId !== null) {
    window.clearTimeout(resumeTimerId);
  }
  resumeTimerId = window.setTimeout(() => {
    resumeTimerId = null;
    if (keepaliveDesired && keepaliveAudioEl && keepaliveAudioEl.paused) {
      keepaliveAudioEl.play().catch(() => {});
    }
  }, 60);
}

function ensureKeepaliveAudioElement(): HTMLAudioElement | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;

  if (!keepaliveAudioEl) {
    const audio = document.createElement('audio');
    audio.setAttribute('data-komu-keepalive', 'true');
    audio.setAttribute('data-recorder-ignore', 'true');
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');
    audio.setAttribute('aria-hidden', 'true');
    audio.loop = true;
    audio.muted = false;
    audio.volume = 0.001;
    audio.preload = 'auto';
    audio.src = getKeepaliveWavDataUrl();
    audio.style.position = 'fixed';
    audio.style.width = '0px';
    audio.style.height = '0px';
    audio.style.opacity = '0';
    audio.style.pointerEvents = 'none';
    audio.addEventListener('pause', handleUnexpectedPause);
    audio.addEventListener('ended', handleUnexpectedPause);
    keepaliveAudioEl = audio;
  }

  if (document.body && !keepaliveAudioEl.isConnected) {
    document.body.appendChild(keepaliveAudioEl);
  }

  return keepaliveAudioEl;
}

export function configureMobileAudioSession(mode: MobileAudioSessionMode): void {
  if (typeof navigator === 'undefined') return;
  try {
    const audioSession = (navigator as any).audioSession;
    if (audioSession && 'type' in audioSession && audioSession.type !== mode) {
      audioSession.type = mode;
    }
  } catch {}
}

export function updateCallMediaSession(title = 'Komu Forum Meeting'): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    const ms = navigator.mediaSession;
    if (typeof (window as any).MediaMetadata === 'function') {
      ms.metadata = new (window as any).MediaMetadata({
        title,
        artist: 'Live voice & video call',
        album: 'Komu Forum',
        artwork: [{ src: '/forum-logo.png?v=2', sizes: '192x192', type: 'image/png' }],
      });
    }
    ms.playbackState = 'playing';
  } catch {}
}

export function clearCallMediaSession(): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = 'none';
    navigator.mediaSession.metadata = null;
  } catch {}
}

/**
 * Call synchronously inside a user tap/click handler (e.g. "Join meeting")
 * so iOS Safari and Android Chrome unlock unmuted background playback before async awaits.
 */
export function unlockMobileBackgroundAudio(): void {
  configureMobileAudioSession('play-and-record');
  updateCallMediaSession();
  const audio = ensureKeepaliveAudioElement();
  if (!audio) return;
  keepaliveDesired = true;
  try {
    audio.muted = false;
    audio.volume = 0.001;
    if (audio.paused) {
      audio.play().catch(() => {});
    }
  } catch {}
}

export function startMobileBackgroundAudio(): void {
  configureMobileAudioSession('play-and-record');
  updateCallMediaSession();
  const audio = ensureKeepaliveAudioElement();
  if (!audio) return;
  keepaliveDesired = true;
  try {
    audio.muted = false;
    audio.volume = 0.001;
    if (audio.paused) {
      audio.play().catch(() => {});
    }
  } catch {}
}

let prewarmedMeetingAudioCtx: AudioContext | null = null;

export function unlockMeetingAudioContext(preferredSampleRate?: number): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return null;

  if (
    prewarmedMeetingAudioCtx &&
    prewarmedMeetingAudioCtx.state !== 'closed' &&
    preferredSampleRate &&
    prewarmedMeetingAudioCtx.sampleRate !== preferredSampleRate
  ) {
    try {
      void prewarmedMeetingAudioCtx.close();
    } catch {}
    prewarmedMeetingAudioCtx = null;
  }

  if (!prewarmedMeetingAudioCtx || prewarmedMeetingAudioCtx.state === 'closed') {
    try {
      prewarmedMeetingAudioCtx = preferredSampleRate
        ? new AudioCtx({ sampleRate: preferredSampleRate, latencyHint: 'playback' })
        : new AudioCtx({ latencyHint: 'playback' });
    } catch {
      try {
        prewarmedMeetingAudioCtx = new AudioCtx({ latencyHint: 'playback' });
      } catch {
        try {
          prewarmedMeetingAudioCtx = new AudioCtx();
        } catch {
          return null;
        }
      }
    }
  }

  if (prewarmedMeetingAudioCtx.state === 'suspended' || (prewarmedMeetingAudioCtx.state as string) === 'interrupted') {
    void prewarmedMeetingAudioCtx.resume().catch(() => {});
  }
  return prewarmedMeetingAudioCtx;
}

export function consumeUnlockedMeetingAudioContext(preferredSampleRate?: number): AudioContext | null {
  const ctx = unlockMeetingAudioContext(preferredSampleRate);
  if (ctx && ctx === prewarmedMeetingAudioCtx) {
    prewarmedMeetingAudioCtx = null;
  }
  return ctx;
}

export function stopMobileBackgroundAudio(): void {
  keepaliveDesired = false;
  if (resumeTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(resumeTimerId);
    resumeTimerId = null;
  }
  if (keepaliveAudioEl) {
    try {
      keepaliveAudioEl.pause();
      keepaliveAudioEl.currentTime = 0;
    } catch {}
  }
  clearCallMediaSession();
  configureMobileAudioSession('auto');
}

export function keepMobileBackgroundAudioAlive(opts?: {
  audioCtx?: AudioContext | null;
  lkRoom?: any;
  allowRemotePlayback?: boolean;
}): void {
  if (keepaliveDesired) {
    configureMobileAudioSession('play-and-record');
    const audio = ensureKeepaliveAudioElement();
    if (audio && audio.paused) {
      audio.play().catch(() => {});
    }
  }

  const ctx = opts?.audioCtx;
  if (ctx && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
    ctx.resume().catch(() => {});
  }

  if (opts?.lkRoom && opts.lkRoom.canPlaybackAudio === false && typeof opts.lkRoom.startAudio === 'function') {
    Promise.resolve(opts.lkRoom.startAudio()).catch(() => {});
  }

  if (opts?.allowRemotePlayback !== false && typeof document !== 'undefined') {
    document.querySelectorAll('audio').forEach((el) => {
      if (el.getAttribute('data-komu-keepalive') === 'true') return;
      if (el.paused && el.srcObject) {
        el.play().catch(() => {});
      }
    });
  }
}
