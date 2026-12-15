import { Mp3Encoder } from '@breezystack/lamejs';
import { Mp4VideoRecorder } from './mp4VideoRecorder';
import type { StageOverlayState } from '../components/StreamMediaOverlay';
import {
  createSoftClipCurve,
  type AudioSoundMode,
  type ForumAudioSmoothingProcessor,
} from './audioSmoothing';

export interface RecordedMeetingResult {
  blob: Blob;
  url: string;
  durationSeconds: number;
  filename: string;
  mode: 'video' | 'audio';
}

export interface RecorderParticipantSnapshot {
  identity: string;
  displayName: string;
  avatarUrl?: string;
  isSpeaking: boolean;
  isMuted?: boolean;
}

export interface RecorderStartOptions {
  mode?: 'video' | 'audio';
  meetingTitle?: string;
  soundMode?: AudioSoundMode;
  getSoundMode?: () => AudioSoundMode;
  getAudioProcessor?: () => ForumAudioSmoothingProcessor | null;
  getParticipants?: () => RecorderParticipantSnapshot[];
  getStageOverlay?: () => StageOverlayState | null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

const MP3_AUDIO_WORKLET_CODE = `
class ForumMp3AudioCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufSize = 2304;
    this.bufL = new Float32Array(this.bufSize);
    this.bufR = new Float32Array(this.bufSize);
    this.offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const chL = input[0];
    const chR = input[1] || input[0];
    let idx = 0;
    while (idx < chL.length) {
      const copyLen = Math.min(chL.length - idx, this.bufSize - this.offset);
      this.bufL.set(chL.subarray(idx, idx + copyLen), this.offset);
      this.bufR.set(chR.subarray(idx, idx + copyLen), this.offset);
      this.offset += copyLen;
      idx += copyLen;
      if (this.offset >= this.bufSize) {
        const outL = this.bufL.slice(0);
        const outR = this.bufR.slice(0);
        this.port.postMessage([outL, outR], [outL.buffer, outR.buffer]);
        this.offset = 0;
      }
    }
    return true;
  }
}

class ForumPcmInjectorProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 16384;
    this.mask = 16383;
    this.ringL = new Float32Array(this.cap);
    this.ringR = new Float32Array(this.cap);
    this.writeIdx = 0;
    this.readPos = 0;
    this.buffered = 0;
    this.started = false;
    this.lastL = 0;
    this.lastR = 0;
    this.srcRate = typeof sampleRate === 'number' && sampleRate > 0 ? sampleRate : 48000;
    this.dstRate = this.srcRate;

    this.port.onmessage = (ev) => {
      const d = ev.data;
      if (!d || !Array.isArray(d.ch)) return;
      const inL = d.ch[0];
      const inR = d.ch[1] || d.ch[0];
      if (!inL || inL.length === 0) return;
      if (typeof d.srcRate === 'number' && d.srcRate > 0) {
        this.srcRate = d.srcRate;
      }

      const n = inL.length;
      if (this.buffered + n >= this.cap - 256) {
        // Trim excess queued frames smoothly to stay low-latency if clock drifts slightly
        const drop = this.buffered + n - Math.floor(this.cap * 0.45);
        if (drop > 0) {
          this.readPos = (this.readPos + drop) & this.mask;
          this.buffered = Math.max(0, this.buffered - drop);
        }
      }

      for (let i = 0; i < n; i++) {
        const w = (this.writeIdx + i) & this.mask;
        this.ringL[w] = inL[i];
        this.ringR[w] = inR[i];
      }
      this.writeIdx = (this.writeIdx + n) & this.mask;
      this.buffered += n;

      if (!this.started && this.buffered >= 1024) {
        this.started = true;
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const frames = outL.length;

    if (!this.started || this.buffered < 4) {
      // Smooth exponential fade-out on underrun so stops/mutes never click
      for (let i = 0; i < frames; i++) {
        this.lastL *= 0.92;
        this.lastR *= 0.92;
        outL[i] = this.lastL;
        if (out[1]) outR[i] = this.lastR;
      }
      if (this.buffered < 4) {
        this.started = false;
      }
      return true;
    }

    const ratio = this.srcRate / this.dstRate;
    let consumedWhole = 0;
    for (let i = 0; i < frames; i++) {
      if (this.buffered <= 2) {
        this.lastL *= 0.92;
        this.lastR *= 0.92;
        outL[i] = this.lastL;
        if (out[1]) outR[i] = this.lastR;
        continue;
      }
      const idx0 = Math.floor(this.readPos) & this.mask;
      const idx1 = (idx0 + 1) & this.mask;
      const frac = this.readPos - Math.floor(this.readPos);
      const sL = this.ringL[idx0] + (this.ringL[idx1] - this.ringL[idx0]) * frac;
      const sR = this.ringR[idx0] + (this.ringR[idx1] - this.ringR[idx0]) * frac;
      outL[i] = sL;
      if (out[1]) outR[i] = sR;
      this.lastL = sL;
      this.lastR = sR;

      const prevFloor = Math.floor(this.readPos);
      this.readPos += ratio;
      const nextFloor = Math.floor(this.readPos);
      const step = nextFloor - prevFloor;
      if (step > 0) {
        consumedWhole += step;
        this.buffered = Math.max(0, this.buffered - step);
      }
      if (this.readPos >= this.cap) {
        this.readPos -= this.cap;
      }
    }
    void consumedWhole;
    return true;
  }
}

registerProcessor('forum-mp3-audio-capture', ForumMp3AudioCaptureProcessor);
registerProcessor('forum-pcm-injector', ForumPcmInjectorProcessor);
`;

const registeredMp3WorkletContexts = new WeakSet<AudioContext>();
let cachedMp3WorkletUrl: string | null = null;

async function ensureMp3AudioWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) return false;
  if (registeredMp3WorkletContexts.has(ctx)) return true;
  try {
    if (!cachedMp3WorkletUrl) {
      const blob = new Blob([MP3_AUDIO_WORKLET_CODE], { type: 'application/javascript' });
      cachedMp3WorkletUrl = URL.createObjectURL(blob);
    }
    await ctx.audioWorklet.addModule(cachedMp3WorkletUrl);
    registeredMp3WorkletContexts.add(ctx);
    return true;
  } catch {
    return false;
  }
}

class ContinuousStereoMp3Resampler {
  private prevL = 0;
  private prevR = 0;
  private phase = 0;
  private initialized = false;

  resampleToInt16(
    inL: Float32Array,
    inR: Float32Array,
    srcRate: number,
    dstRate: number
  ): { left: Int16Array; right: Int16Array } {
    const len = inL.length;
    if (len === 0) {
      return { left: new Int16Array(0), right: new Int16Array(0) };
    }
    if (srcRate === dstRate || srcRate <= 0 || dstRate <= 0) {
      const outL = new Int16Array(len);
      const outR = new Int16Array(len);
      for (let i = 0; i < len; i++) {
        const sL = Math.max(-1, Math.min(1, inL[i]));
        const sR = Math.max(-1, Math.min(1, inR[i]));
        outL[i] = sL < 0 ? sL * 0x8000 : sL * 0x7fff;
        outR[i] = sR < 0 ? sR * 0x8000 : sR * 0x7fff;
      }
      return { left: outL, right: outR };
    }

    if (!this.initialized) {
      this.prevL = inL[0] ?? 0;
      this.prevR = inR[0] ?? 0;
      this.initialized = true;
    }

    const ratio = srcRate / dstRate;
    const est = Math.ceil(len / ratio) + 4;
    const outL = new Int16Array(est);
    const outR = new Int16Array(est);
    let outIdx = 0;
    let pos = this.phase;

    while (pos < len) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const aL = idx < 0 ? this.prevL : inL[idx];
      const bL = idx + 1 < len ? inL[idx + 1] : inL[len - 1];
      const aR = idx < 0 ? this.prevR : inR[idx];
      const bR = idx + 1 < len ? inR[idx + 1] : inR[len - 1];
      const sL = Math.max(-1, Math.min(1, aL + (bL - aL) * frac));
      const sR = Math.max(-1, Math.min(1, aR + (bR - aR) * frac));
      outL[outIdx] = sL < 0 ? sL * 0x8000 : sL * 0x7fff;
      outR[outIdx] = sR < 0 ? sR * 0x8000 : sR * 0x7fff;
      outIdx++;
      pos += ratio;
    }

    this.phase = pos - len;
    this.prevL = inL[len - 1];
    this.prevR = inR[len - 1];

    return {
      left: outL.subarray(0, outIdx),
      right: outR.subarray(0, outIdx),
    };
  }
}

export class MeetingCompositeRecorder {
  private mp4Recorder: Mp4VideoRecorder | null = null;
  private mp3Encoder: Mp3Encoder | null = null;
  private mp3Chunks: Uint8Array[] = [];
  private mp3WorkletNode: AudioWorkletNode | null = null;
  private mp3ScriptNode: ScriptProcessorNode | null = null;
  private mp3Resampler: ContinuousStereoMp3Resampler | null = null;
  private mp3MixBus: GainNode | null = null;
  private mp3MuteSink: GainNode | null = null;
  private mp3TargetRate = 48000;
  private mp3SourceRate = 48000;

  private canvas: HTMLCanvasElement | null = null;
  private drawInterval: ReturnType<typeof setInterval> | null = null;
  private drawWorker: Worker | null = null;
  private drawWorkerUrl: string | null = null;
  private audioSyncInterval: ReturnType<typeof setInterval> | null = null;
  private audioCtx: AudioContext | null = null;
  private audioDest: MediaStreamAudioDestinationNode | null = null;
  private masterMixIn: GainNode | null = null;
  private speechBranchGain: GainNode | null = null;
  private perfBypassGain: GainNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private masterMakeup: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private masterSoftClip: WaveShaperNode | null = null;
  private localTapGain: GainNode | null = null;
  private pcmInjectorNode: AudioWorkletNode | null = null;
  private getAudioProcessorFn: (() => ForumAudioSmoothingProcessor | null) | null = null;
  private boundProcessor: ForumAudioSmoothingProcessor | null = null;
  private unbindProcessorTap: (() => void) | null = null;
  private getSoundModeFn: (() => AudioSoundMode) | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array | null = null;
  private connectedAudioSources = new Map<string, MediaStreamAudioSourceNode>();
  private keepaliveOsc: OscillatorNode | null = null;
  private compositeStream: MediaStream | null = null;
  private startedAt = 0;
  private pausedDurationMs = 0;
  private pausedAt = 0;
  private mode: 'video' | 'audio' = 'video';
  private logoImg: HTMLImageElement | null = null;
  private avatarCache = new Map<string, HTMLImageElement | 'failed'>();
  private displayedSpeakerId: string | null = null;
  private lastSpeakerSwitchAt = 0;
  private hasBestEffortFlushed = false;

  private preloadLogo(): HTMLImageElement {
    const img = new Image();
    img.src = '/forum-logo.png?v=2';
    img.onerror = () => {
      if (!img.src.endsWith('/forum-logo.svg')) {
        img.src = '/forum-logo.svg';
      }
    };
    return img;
  }

  private getCachedAvatar(url?: string): HTMLImageElement | null {
    if (!url) return null;
    const cached = this.avatarCache.get(url);
    if (cached === 'failed') return null;
    if (cached) {
      return cached.complete && cached.naturalWidth > 0 ? cached : null;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onerror = () => {
      this.avatarCache.set(url, 'failed');
    };
    img.src = url;
    this.avatarCache.set(url, img);
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  private applySoundModeRouting(): void {
    const audioCtx = this.audioCtx;
    if (!audioCtx || !this.speechBranchGain || !this.perfBypassGain) return;
    const isPerf = (this.getSoundModeFn ? this.getSoundModeFn() : 'standard') === 'performance';
    const now = audioCtx.currentTime;
    this.speechBranchGain.gain.setTargetAtTime(isPerf ? 0.0 : 1.0, now, 0.02);
    this.perfBypassGain.gain.setTargetAtTime(isPerf ? 0.84 : 0.0, now, 0.04);
  }

  private lastTargetHeadroom = 1.0;

  private rebindProcessedAudioTap(): void {
    const injector = this.pcmInjectorNode;
    if (!injector) return;
    const currentProc = this.getAudioProcessorFn ? this.getAudioProcessorFn() : null;
    if (currentProc === this.boundProcessor) return;

    if (this.unbindProcessorTap) {
      try {
        this.unbindProcessorTap();
      } catch {}
      this.unbindProcessorTap = null;
    }
    this.boundProcessor = currentProc;

    if (currentProc) {
      this.unbindProcessorTap = currentProc.addRecordingListener(({ left, right, sampleRate }) => {
        if (!this.pcmInjectorNode || this.pausedAt > 0) return;
        const copyL = left.slice(0);
        const copyR = right.slice(0);
        try {
          this.pcmInjectorNode.port.postMessage(
            { ch: [copyL, copyR], srcRate: sampleRate },
            [copyL.buffer, copyR.buffer]
          );
        } catch {}
      });
    }
  }

  private syncAudioTracks(getAudioTracks: (excludeLocalProcessed?: boolean) => MediaStreamTrack[]): void {
    const audioCtx = this.audioCtx;
    const busIn = this.masterMixIn;
    const dest = this.audioDest;
    const analyser = this.analyser;
    if (!audioCtx || !dest || !analyser || !busIn) return;

    if (audioCtx.state === 'suspended' && this.pausedAt === 0) {
      void audioCtx.resume().catch(() => {});
    }

    this.applySoundModeRouting();
    this.rebindProcessedAudioTap();

    const localTapActive = Boolean(this.pcmInjectorNode && this.boundProcessor?.hasLiveRecordingTap());
    const currentTracks = getAudioTracks(localTapActive).filter((t) => t && t.readyState === 'live');
    const liveIds = new Set(currentTracks.map((t) => t.id));

    for (const [trackId, source] of this.connectedAudioSources.entries()) {
      if (!liveIds.has(trackId)) {
        try {
          source.disconnect();
        } catch {}
        this.connectedAudioSources.delete(trackId);
      }
    }

    for (const track of currentTracks) {
      if (this.connectedAudioSources.has(track.id)) continue;
      try {
        const src = audioCtx.createMediaStreamSource(new MediaStream([track]));
        src.connect(busIn);
        this.connectedAudioSources.set(track.id, src);
      } catch {
        // Ignore transient track binding error
      }
    }

    // Dynamic headroom-aware gain prevents multi-speaker/multi-mic + App Audio summing from clipping
    const activeCount = Math.max(1, this.connectedAudioSources.size + (localTapActive ? 1 : 0));
    const targetHeadroom = activeCount === 1 ? 1.0 : Math.max(0.6, 1 / Math.sqrt(activeCount * 0.72));
    if (Math.abs(targetHeadroom - this.lastTargetHeadroom) > 0.01) {
      this.lastTargetHeadroom = targetHeadroom;
      busIn.gain.setTargetAtTime(targetHeadroom, audioCtx.currentTime, 0.08);
      if (this.localTapGain) {
        this.localTapGain.gain.setTargetAtTime(targetHeadroom, audioCtx.currentTime, 0.08);
      }
    }
  }

  private resolveDisplayedSpeaker(participants: RecorderParticipantSnapshot[]): RecorderParticipantSnapshot | null {
    if (!participants || participants.length === 0) {
      this.displayedSpeakerId = null;
      return null;
    }

    const now = Date.now();
    const SPEAKER_INTERVAL_MS = 7000;
    const current = participants.find((p) => p.identity === this.displayedSpeakerId);
    const activeSpeakers = participants.filter((p) => p.isSpeaking);

    if (!current) {
      const next = activeSpeakers[0] || participants.find((p) => !p.isMuted) || participants[0];
      this.displayedSpeakerId = next.identity;
      this.lastSpeakerSwitchAt = now;
      return next;
    }

    if (activeSpeakers.length > 0 && !current.isSpeaking && now - this.lastSpeakerSwitchAt >= SPEAKER_INTERVAL_MS) {
      const next = activeSpeakers[0];
      this.displayedSpeakerId = next.identity;
      this.lastSpeakerSwitchAt = now;
      return next;
    }

    if (activeSpeakers.length > 0 && current.identity !== activeSpeakers[0].identity && now - this.lastSpeakerSwitchAt >= SPEAKER_INTERVAL_MS) {
      const next = activeSpeakers[0];
      this.displayedSpeakerId = next.identity;
      this.lastSpeakerSwitchAt = now;
      return next;
    }

    return current;
  }

  private drawForumWatermark(ctx: CanvasRenderingContext2D, width: number, height: number, darkBg: boolean) {
    const padX = 28;
    const padY = 24;
    const boxW = 116;
    const boxH = 44;
    const bx = width - boxW - padX;
    const by = height - boxH - padY;

    ctx.save();
    drawRoundedRect(ctx, bx, by, boxW, boxH, 13);
    ctx.fillStyle = darkBg ? 'rgba(15, 23, 42, 0.78)' : 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = darkBg ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.08)';
    ctx.stroke();

    const iconSize = 26;
    const ix = bx + 11;
    const iy = by + (boxH - iconSize) / 2;

    if (this.logoImg && this.logoImg.complete && this.logoImg.naturalWidth > 0) {
      ctx.drawImage(this.logoImg, ix, iy, iconSize, iconSize);
    }

    ctx.fillStyle = darkBg ? '#F8FAFC' : '#0F172A';
    ctx.font = '600 15px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Forum', ix + iconSize + 9, by + boxH / 2 + 1);
    ctx.restore();
  }

  private drawAudioWave(
    ctx: CanvasRenderingContext2D,
    centerX: number,
    centerY: number,
    speakerIsActive: boolean
  ) {
    const barCount = 41;
    const barWidth = 10;
    const barGap = 8;
    const totalWidth = barCount * barWidth + (barCount - 1) * barGap;
    const startX = centerX - totalWidth / 2;
    const t = Date.now() / 1000;

    let avgEnergy = 0;
    if (this.analyser && this.freqData) {
      this.analyser.getByteFrequencyData(this.freqData);
      let sum = 0;
      const len = Math.min(32, this.freqData.length);
      for (let i = 0; i < len; i++) sum += this.freqData[i];
      avgEnergy = len > 0 ? sum / (len * 255) : 0;
    }

    const activeBoost = Math.max(avgEnergy, speakerIsActive ? 0.36 : 0.08);

    ctx.save();
    for (let i = 0; i < barCount; i++) {
      const distFromCenter = Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2);
      const centerEnvelope = Math.exp(-Math.pow(distFromCenter * 2.15, 2));

      let binVal = 0;
      if (this.freqData && this.freqData.length > 0) {
        const binIdx = Math.min(
          this.freqData.length - 1,
          Math.floor((Math.abs(i - (barCount - 1) / 2) / (barCount / 2)) * 28)
        );
        binVal = this.freqData[binIdx] / 255;
      }

      const harmonic =
        0.5 +
        0.3 * Math.sin(t * 7.2 + i * 0.55) +
        0.2 * Math.cos(t * 4.4 - i * 0.9);

      const energy = Math.min(1, Math.max(0.05, binVal * 0.85 + activeBoost * harmonic));
      const maxH = 128;
      const minDot = 8;
      const barH =
        distFromCenter > 0.72
          ? minDot + energy * 10 * (1 - distFromCenter)
          : minDot + centerEnvelope * energy * maxH;

      const x = startX + i * (barWidth + barGap);
      const y = centerY - barH / 2;

      if (distFromCenter > 0.68) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = `rgba(165, 180, 252, ${0.42 + (1 - distFromCenter) * 0.5})`;
      } else {
        const grad = ctx.createLinearGradient(x, y, x, y + barH);
        grad.addColorStop(0, '#818cf8');
        grad.addColorStop(0.5, '#2563eb');
        grad.addColorStop(1, '#6366f1');
        ctx.fillStyle = grad;
        ctx.shadowColor = 'rgba(59, 130, 246, 0.42)';
        ctx.shadowBlur = 14 * centerEnvelope;
      }

      drawRoundedRect(ctx, x, y, barWidth, barH, barWidth / 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSpeakerStudioCard(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    roomLabel: string,
    speaker: RecorderParticipantSnapshot | null
  ) {
    const bgGrad = ctx.createRadialGradient(width / 2, height / 2, 80, width / 2, height / 2, 820);
    bgGrad.addColorStop(0, '#ffffff');
    bgGrad.addColorStop(1, '#eef2f7');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const cardW = 1040;
    const cardH = 490;
    const cardX = (width - cardW) / 2;
    const cardY = (height - cardH) / 2 - 8;

    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 16;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.06)';
    ctx.stroke();
    ctx.restore();

    const avatarSize = 128;
    const avatarX = width / 2;
    const avatarY = cardY + 124;
    const speakerName = speaker?.displayName || 'Meeting Audio';
    const isSpeaking = Boolean(speaker?.isSpeaking);

    let liveLevel = 0;
    if (this.analyser && this.freqData) {
      this.analyser.getByteFrequencyData(this.freqData);
      let s = 0;
      for (let i = 0; i < 16; i++) s += this.freqData[i];
      liveLevel = s / (16 * 255);
    }

    const haloRadius = avatarSize / 2 + 10 + liveLevel * 18;
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, haloRadius, 0, Math.PI * 2);
    ctx.fillStyle = isSpeaking || liveLevel > 0.08 ? 'rgba(59, 130, 246, 0.12)' : 'rgba(148, 163, 184, 0.1)';
    ctx.fill();
    ctx.restore();

    const avatarImg = this.getCachedAvatar(speaker?.avatarUrl);
    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarSize / 2, 0, Math.PI * 2);
    ctx.clip();

    if (avatarImg) {
      ctx.drawImage(avatarImg, avatarX - avatarSize / 2, avatarY - avatarSize / 2, avatarSize, avatarSize);
    } else {
      const avGrad = ctx.createLinearGradient(avatarX - 60, avatarY - 60, avatarX + 60, avatarY + 60);
      avGrad.addColorStop(0, '#1e293b');
      avGrad.addColorStop(1, '#0f172a');
      ctx.fillStyle = avGrad;
      ctx.fillRect(avatarX - avatarSize / 2, avatarY - avatarSize / 2, avatarSize, avatarSize);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 48px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(speakerName.charAt(0).toUpperCase(), avatarX, avatarY + 2);
    }
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarSize / 2, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = isSpeaking || liveLevel > 0.08 ? '#3b82f6' : 'rgba(15, 23, 42, 0.12)';
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.font = '600 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(speakerName, width / 2, avatarY + 98);

    ctx.fillStyle = '#64748b';
    ctx.font = '400 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${roomLabel}  ·  ${isSpeaking ? 'Speaking' : 'Video recording'}`, width / 2, avatarY + 128);
    ctx.restore();

    this.drawAudioWave(ctx, width / 2, cardY + cardH - 102, isSpeaking);
  }

  private drawSpeakerCornerOverlay(
    ctx: CanvasRenderingContext2D,
    height: number,
    speaker: RecorderParticipantSnapshot | null
  ) {
    if (!speaker) return;
    const x = 28;
    const y = height - 72;
    const w = 248;
    const h = 48;

    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = speaker.isSpeaking ? 'rgba(59, 130, 246, 0.65)' : 'rgba(255, 255, 255, 0.12)';
    ctx.stroke();

    const r = 16;
    const ax = x + 24;
    const ay = y + h / 2;
    const avatarImg = this.getCachedAvatar(speaker.avatarUrl);

    ctx.save();
    ctx.beginPath();
    ctx.arc(ax, ay, r, 0, Math.PI * 2);
    ctx.clip();
    if (avatarImg) {
      ctx.drawImage(avatarImg, ax - r, ay - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(ax - r, ay - r, r * 2, r * 2);
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(speaker.displayName.charAt(0).toUpperCase(), ax, ay + 1);
    }
    ctx.restore();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '500 14px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const label = speaker.displayName.length > 18 ? `${speaker.displayName.slice(0, 17)}…` : speaker.displayName;
    ctx.fillText(label, ax + r + 10, ay + 1);
    ctx.restore();
  }

  private drawStageOverlay(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    overlay: StageOverlayState | null
  ) {
    if (!overlay || !overlay.active) return;

    const img = overlay.mediaUrl ? this.getCachedAvatar(overlay.mediaUrl) : null;
    const isDark = overlay.theme === 'dark';
    const isStone = overlay.theme === 'stone';
    const isEmerald = overlay.theme === 'emerald';
    const bgFill = isDark
      ? 'rgba(20, 21, 24, 0.94)'
      : isStone
        ? 'rgba(245, 245, 244, 0.96)'
        : isEmerald
          ? 'rgba(16, 36, 29, 0.95)'
          : 'rgba(251, 251, 250, 0.96)';
    const borderStroke = isDark
      ? 'rgba(255, 255, 255, 0.14)'
      : isEmerald
        ? 'rgba(167, 243, 208, 0.35)'
        : 'rgba(15, 23, 42, 0.12)';
    const titleColor = isDark ? '#f8fafc' : isEmerald ? '#ecfdf5' : '#0f172a';
    const bodyColor = isDark ? '#cbd5e1' : isEmerald ? '#a7f3d0' : '#475569';

    ctx.save();
    if (overlay.position === 'top-banner' || overlay.templateId === 'announcement') {
      const bw = Math.min(760, width - 160);
      const bh = 46;
      const bx = (width - bw) / 2;
      const by = 24;
      drawRoundedRect(ctx, bx, by, bw, bh, 12);
      ctx.fillStyle = bgFill;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = borderStroke;
      ctx.stroke();

      ctx.fillStyle = titleColor;
      ctx.font = '500 15px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const line = [overlay.title, overlay.subtitle].filter(Boolean).join(' · ');
      ctx.fillText(line.slice(0, 74), width / 2, by + bh / 2);
      ctx.restore();
      return;
    }

    if (
      overlay.position === 'bottom-left' ||
      overlay.templateId === 'lower-third' ||
      overlay.templateId === 'guest-spotlight' ||
      overlay.templateId === 'performance-title'
    ) {
      const lw = 480;
      const lh = 72;
      const lx = 28;
      const ly = height - 156;
      drawRoundedRect(ctx, lx, ly, lw, lh, 14);
      ctx.fillStyle = bgFill;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = borderStroke;
      ctx.stroke();

      let textX = lx + 18;
      if (img) {
        ctx.save();
        drawRoundedRect(ctx, lx + 14, ly + 12, 48, 48, 10);
        ctx.clip();
        ctx.drawImage(img, lx + 14, ly + 12, 48, 48);
        ctx.restore();
        textX = lx + 74;
      }

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = titleColor;
      ctx.font = '600 18px system-ui, -apple-system, sans-serif';
      ctx.fillText((overlay.title || '').slice(0, 36), textX, ly + 26);

      if (overlay.subtitle) {
        ctx.fillStyle = bodyColor;
        ctx.font = '400 13px system-ui, -apple-system, sans-serif';
        ctx.fillText(overlay.subtitle.slice(0, 48), textX, ly + 49);
      }
      ctx.restore();
      return;
    }

    const cw = Math.min(740, width - 200);
    const hasPoints = Array.isArray(overlay.points) && overlay.points.filter(Boolean).length > 0;
    const ch = img && (overlay.title || overlay.subtitle || overlay.body)
      ? 440
      : hasPoints
        ? 390
        : 340;
    const cx = (width - cw) / 2;
    const cy = (height - ch) / 2;

    drawRoundedRect(ctx, cx, cy, cw, ch, 20);
    ctx.fillStyle = bgFill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = borderStroke;
    ctx.stroke();

    let cursorY = cy + 36;
    if (img) {
      const imgH = overlay.title || overlay.subtitle || overlay.body ? 220 : ch - 48;
      const imgW = cw - 48;
      ctx.save();
      drawRoundedRect(ctx, cx + 24, cy + 24, imgW, imgH, 12);
      ctx.clip();
      const scale = Math.min(imgW / img.naturalWidth, imgH / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, cx + 24 + (imgW - dw) / 2, cy + 24 + (imgH - dh) / 2, dw, dh);
      ctx.restore();
      cursorY = cy + 24 + imgH + 28;
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (overlay.title) {
      ctx.fillStyle = titleColor;
      ctx.font = '500 28px system-ui, -apple-system, sans-serif';
      ctx.fillText(overlay.title.slice(0, 44), width / 2, cursorY + 4);
      cursorY += 38;
    }
    if (overlay.subtitle) {
      ctx.fillStyle = bodyColor;
      ctx.font = '400 16px system-ui, -apple-system, sans-serif';
      ctx.fillText(overlay.subtitle.slice(0, 62), width / 2, cursorY + 4);
      cursorY += 28;
    }
    if (hasPoints) {
      ctx.textAlign = 'left';
      const pts = overlay.points.filter(Boolean).slice(0, 4);
      pts.forEach((pt, idx) => {
        if (cursorY < cy + ch - 24) {
          ctx.fillStyle = bodyColor;
          ctx.font = '400 15px system-ui, -apple-system, sans-serif';
          ctx.fillText(`0${idx + 1}   ${pt.slice(0, 58)}`, cx + 48, cursorY + 6);
          cursorY += 30;
        }
      });
    } else if (overlay.body && cursorY < cy + ch - 30) {
      ctx.fillStyle = bodyColor;
      ctx.font = '400 14px system-ui, -apple-system, sans-serif';
      const firstLine = overlay.body.split('\n')[0] || '';
      ctx.fillText(firstLine.slice(0, 68), width / 2, cursorY + 4);
      cursorY += 24;
    }
    if (overlay.meta && cursorY < cy + ch - 18) {
      ctx.textAlign = 'center';
      ctx.fillStyle = bodyColor;
      ctx.font = '500 12px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(overlay.meta.slice(0, 52), width / 2, cy + ch - 28);
    }
    ctx.restore();
  }

  async start(
    getAudioTracks: (excludeLocalProcessed?: boolean) => MediaStreamTrack[],
    roomName: string,
    options?: RecorderStartOptions
  ): Promise<void> {
    this.cleanup();

    this.mode = options?.mode || 'video';
    this.getSoundModeFn = options?.getSoundMode || (() => options?.soundMode || 'standard');
    this.getAudioProcessorFn = options?.getAudioProcessor || null;
    this.displayedSpeakerId = null;
    this.lastSpeakerSwitchAt = 0;
    this.hasBestEffortFlushed = false;
    this.lastTargetHeadroom = 1.0;
    this.startedAt = Date.now();
    this.pausedDurationMs = 0;
    this.pausedAt = 0;

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    let audioCtx: AudioContext;
    try {
      audioCtx = new AudioCtx({ sampleRate: 48000, latencyHint: 'playback' });
    } catch {
      audioCtx = new AudioCtx({ latencyHint: 'playback' });
    }
    this.audioCtx = audioCtx;
    void audioCtx.resume().catch(() => {});

    const dest = audioCtx.createMediaStreamDestination();
    dest.channelCount = 2;
    dest.channelCountMode = 'explicit';
    dest.channelInterpretation = 'speakers';
    this.audioDest = dest;

    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    this.analyser = analyser;
    this.freqData = new Uint8Array(analyser.frequencyBinCount);

    // Zero-crackle Stereo Master Bus:
    // - Live Performance mode routes through direct perfBypassGain (0.84 = -1.5 dB stereo headroom, bypassing BOTH compressor & limiter/clipper)
    // - Standard/Smooth speech routes through 1.85:1 leveler + limiter (-1.8 dB) + 2x oversampled soft-clip
    const initialIsPerf = this.getSoundModeFn() === 'performance';

    const mixIn = audioCtx.createGain();
    mixIn.gain.value = 1.0;

    const speechBranchGain = audioCtx.createGain();
    speechBranchGain.gain.value = initialIsPerf ? 0.0 : 1.0;

    const perfBypassGain = audioCtx.createGain();
    perfBypassGain.gain.value = initialIsPerf ? 0.84 : 0.0;

    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 14;
    compressor.ratio.value = 1.85;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.16;

    const makeup = audioCtx.createGain();
    makeup.gain.value = 1.08;

    const limiter = audioCtx.createDynamicsCompressor();
    limiter.threshold.value = -1.8;
    limiter.knee.value = 8;
    limiter.ratio.value = 4.5;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.12;

    const softClip = audioCtx.createWaveShaper();
    softClip.curve = createSoftClipCurve(2048) as unknown as Float32Array<ArrayBuffer>;
    softClip.oversample = '2x';

    mixIn.connect(speechBranchGain);
    speechBranchGain.connect(compressor);
    compressor.connect(makeup);
    makeup.connect(limiter);
    limiter.connect(softClip);
    softClip.connect(analyser);
    softClip.connect(dest);

    mixIn.connect(perfBypassGain);
    perfBypassGain.connect(analyser);
    perfBypassGain.connect(dest);

    this.masterMixIn = mixIn;
    this.speechBranchGain = speechBranchGain;
    this.perfBypassGain = perfBypassGain;
    this.masterCompressor = compressor;
    this.masterMakeup = makeup;
    this.masterLimiter = limiter;
    this.masterSoftClip = softClip;

    // Direct processed local audio bus (Ultra Clean / Sound Mode / App Audio -> bypasses recorder re-compression)
    const localTapGain = audioCtx.createGain();
    localTapGain.gain.value = 1.0;
    localTapGain.channelCount = 2;
    localTapGain.channelCountMode = 'explicit';
    localTapGain.channelInterpretation = 'speakers';
    localTapGain.connect(analyser);
    localTapGain.connect(dest);
    this.localTapGain = localTapGain;

    const workletReady = await ensureMp3AudioWorkletLoaded(audioCtx);
    if (workletReady && this.audioCtx === audioCtx) {
      try {
        const injector = new AudioWorkletNode(audioCtx, 'forum-pcm-injector', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        injector.connect(localTapGain);
        this.pcmInjectorNode = injector;
      } catch {
        this.pcmInjectorNode = null;
      }
    }

    // Silent keepalive so stream clock stays continuous even when participants start muted
    const osc = audioCtx.createOscillator();
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0.00001;
    osc.frequency.value = 40;
    osc.connect(silentGain);
    silentGain.connect(dest);
    osc.start();
    this.keepaliveOsc = osc;

    if (this.mode === 'audio') {
      // Real stereo MP3 recording via off-thread AudioWorklet & @breezystack/lamejs at 224kbps
      this.mp3SourceRate = audioCtx.sampleRate || 48000;
      const validMp3Rates = [32000, 44100, 48000];
      this.mp3TargetRate = validMp3Rates.includes(this.mp3SourceRate) ? this.mp3SourceRate : 48000;
      this.mp3Encoder = new Mp3Encoder(2, this.mp3TargetRate, 224);
      this.mp3Resampler = new ContinuousStereoMp3Resampler();
      this.mp3Chunks = [];

      const mixBus = audioCtx.createGain();
      mixBus.gain.value = 1;
      mixBus.channelCount = 2;
      mixBus.channelCountMode = 'explicit';
      const muteSink = audioCtx.createGain();
      muteSink.gain.value = 0;

      const encodeStereoMp3Block = (chL: Float32Array, chR: Float32Array) => {
        if (this.pausedAt > 0 || !this.mp3Encoder || !this.mp3Resampler) return;
        const { left, right } = this.mp3Resampler.resampleToInt16(
          chL,
          chR,
          this.mp3SourceRate,
          this.mp3TargetRate
        );
        if (left.length === 0) return;
        const encoded = this.mp3Encoder.encodeBuffer(left, right);
        if (encoded && encoded.length > 0) {
          this.mp3Chunks.push(encoded);
        }
      };

      softClip.connect(mixBus);
      perfBypassGain.connect(mixBus);
      localTapGain.connect(mixBus);
      silentGain.connect(mixBus);

      if (workletReady && this.audioCtx === audioCtx) {
        const workletNode = new AudioWorkletNode(audioCtx, 'forum-mp3-audio-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        });
        workletNode.port.onmessage = (ev) => {
          const payload = ev.data;
          if (Array.isArray(payload) && payload.length >= 2) {
            encodeStereoMp3Block(payload[0], payload[1]);
          }
        };
        mixBus.connect(workletNode);
        workletNode.connect(muteSink);
        muteSink.connect(audioCtx.destination);
        this.mp3WorkletNode = workletNode;
      } else {
        const scriptNode = audioCtx.createScriptProcessor(4096, 2, 2);
        scriptNode.onaudioprocess = (ev) => {
          const chL = ev.inputBuffer.getChannelData(0);
          const chR = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : chL;
          encodeStereoMp3Block(chL, chR);
        };
        mixBus.connect(scriptNode);
        scriptNode.connect(muteSink);
        muteSink.connect(audioCtx.destination);
        this.mp3ScriptNode = scriptNode;
      }

      this.mp3MixBus = mixBus;
      this.mp3MuteSink = muteSink;

      this.syncAudioTracks(getAudioTracks);
      this.audioSyncInterval = setInterval(() => {
        this.syncAudioTracks(getAudioTracks);
      }, 350);
      return;
    }

    // Video + Audio mode -> Genuine 30fps MP4 with stereo 192kbps AAC audio
    this.logoImg = this.preloadLogo();
    this.syncAudioTracks(getAudioTracks);
    this.audioSyncInterval = setInterval(() => {
      this.syncAudioTracks(getAudioTracks);
    }, 350);

    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
    }
    const roomLabel = options?.meetingTitle || roomName;

    const collectUniqueVideos = (): Array<{
      video: HTMLVideoElement;
      area: number;
      inStage: boolean;
    }> => {
      const candidates = Array.from(document.querySelectorAll('video'));
      const deduped = new Map<string, { video: HTMLVideoElement; area: number; inStage: boolean }>();

      for (let i = 0; i < candidates.length; i++) {
        const v = candidates[i];
        if (v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) continue;
        if (v.offsetWidth < 16 || v.offsetHeight < 16) continue;
        if (v.hasAttribute('data-recorder-ignore') || v.closest('[data-recorder-ignore="true"]')) continue;
        if (v.closest('[aria-hidden="true"]')) continue;

        try {
          const cs = window.getComputedStyle(v);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) {
            continue;
          }
        } catch {}

        const tileEl = v.closest('[data-participant-identity]') as HTMLElement | null;
        const identity = tileEl?.getAttribute('data-participant-identity') || '';
        const trackSource = tileEl?.getAttribute('data-track-source') || 'camera';
        const srcStream = v.srcObject as MediaStream | null;
        const videoTrackId =
          srcStream && typeof srcStream.getVideoTracks === 'function'
            ? srcStream.getVideoTracks()[0]?.id || ''
            : '';

        // Skip stray non-meeting <video> elements when at least one participant tile exists,
        // or dedup cleanly by MediaStreamTrack ID / participant+source
        const dedupKey = videoTrackId
          ? `track:${videoTrackId}`
          : identity
            ? `participant:${identity}:${trackSource}`
            : `video:${v.currentSrc || i}`;

        const area = v.offsetWidth * v.offsetHeight;
        const inStage = Boolean(tileEl);
        const existing = deduped.get(dedupKey);
        if (!existing || (inStage && !existing.inStage) || (inStage === existing.inStage && area > existing.area)) {
          deduped.set(dedupKey, { video: v, area, inStage });
        }
      }

      // Secondary pass: never draw two tiles for the exact same participant + trackSource
      const byParticipantSource = new Map<string, { video: HTMLVideoElement; area: number; inStage: boolean }>();
      const finals: Array<{ video: HTMLVideoElement; area: number; inStage: boolean }> = [];

      for (const entry of deduped.values()) {
        const tileEl = entry.video.closest('[data-participant-identity]') as HTMLElement | null;
        const identity = tileEl?.getAttribute('data-participant-identity') || '';
        const trackSource = tileEl?.getAttribute('data-track-source') || 'camera';
        if (!identity) {
          finals.push(entry);
          continue;
        }
        const pKey = `${identity}::${trackSource}`;
        const prev = byParticipantSource.get(pKey);
        if (!prev || entry.area > prev.area) {
          byParticipantSource.set(pKey, entry);
        }
      }

      return [...byParticipantSource.values(), ...finals];
    };

    const drawFrame = () => {
      if (!ctx) return;
      if (this.pausedAt > 0) return;

      const participants = options?.getParticipants ? options.getParticipants() : [];
      const speaker = this.resolveDisplayedSpeaker(participants);

      const videos = collectUniqueVideos().map((entry) => entry.video);

      if (videos.length === 0) {
        this.drawSpeakerStudioCard(ctx, canvas.width, canvas.height, roomLabel, speaker);
        const overlay = options?.getStageOverlay ? options.getStageOverlay() : null;
        this.drawStageOverlay(ctx, canvas.width, canvas.height, overlay);
        this.drawForumWatermark(ctx, canvas.width, canvas.height, false);
        return;
      }

      ctx.fillStyle = '#131416';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const count = Math.min(videos.length, 9);
      const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
      const rows = Math.ceil(count / cols);
      const gap = count === 1 ? 0 : 12;
      const cellW = (canvas.width - gap * (cols + 1)) / cols;
      const cellH = (canvas.height - gap * (rows + 1)) / rows;

      for (let i = 0; i < count; i++) {
        const video = videos[i];
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = gap + col * (cellW + gap);
        const y = gap + row * (cellH + gap);

        ctx.save();
        if (count > 1) {
          drawRoundedRect(ctx, x, y, cellW, cellH, 16);
          ctx.clip();
        }

        ctx.fillStyle = '#1c1e22';
        ctx.fillRect(x, y, cellW, cellH);

        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const scale = Math.min(cellW / vw, cellH / vh);
        const dw = vw * scale;
        const dh = vh * scale;
        const dx = x + (cellW - dw) / 2;
        const dy = y + (cellH - dh) / 2;

        try {
          ctx.drawImage(video, dx, dy, dw, dh);
        } catch {
          // Ignore transient frame read error
        }
        ctx.restore();
      }

      const overlay = options?.getStageOverlay ? options.getStageOverlay() : null;
      this.drawStageOverlay(ctx, canvas.width, canvas.height, overlay);
      this.drawSpeakerCornerOverlay(ctx, canvas.height, speaker);
      this.drawForumWatermark(ctx, canvas.width, canvas.height, true);
    };

    drawFrame();

    try {
      const workerBlob = new Blob(['setInterval(() => postMessage(1), 33);'], { type: 'application/javascript' });
      const workerUrl = URL.createObjectURL(workerBlob);
      const worker = new Worker(workerUrl);
      worker.onmessage = drawFrame;
      this.drawWorker = worker;
      this.drawWorkerUrl = workerUrl;
    } catch {
      this.drawInterval = setInterval(drawFrame, 1000 / 30);
    }

    const canvasStream = canvas.captureStream(30);
    const allTracks = [...canvasStream.getVideoTracks(), ...dest.stream.getAudioTracks()];
    const compositeStream = new MediaStream(allTracks);
    this.compositeStream = compositeStream;

    const mp4Recorder = new Mp4VideoRecorder();
    this.mp4Recorder = mp4Recorder;
    await mp4Recorder.start({
      stream: compositeStream,
      sourceCanvas: canvas,
      fps: 30,
      videoBitsPerSecond: 3_500_000,
      audioBitsPerSecond: 192_000,
    });
  }

  pause(): void {
    if (this.pausedAt > 0) return;
    this.pausedAt = Date.now();
    this.mp4Recorder?.pause();
    if (this.audioCtx && this.audioCtx.state === 'running') {
      void this.audioCtx.suspend().catch(() => {});
    }
  }

  resume(): void {
    if (this.pausedAt === 0) return;
    this.pausedDurationMs += Date.now() - this.pausedAt;
    this.pausedAt = 0;
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    this.mp4Recorder?.resume();
  }

  flushBestEffortDownload(roomName: string): boolean {
    if (this.hasBestEffortFlushed) return false;
    const safeRoom = roomName.replace(/[^a-zA-Z0-9_-]/g, '_');

    try {
      if (this.mode === 'audio') {
        if (!this.mp3Encoder || this.mp3Chunks.length === 0) return false;
        this.hasBestEffortFlushed = true;
        const tail = this.mp3Encoder.flush();
        const parts: BlobPart[] = this.mp3Chunks.map((c) => new Uint8Array(c));
        if (tail && tail.length > 0) parts.push(new Uint8Array(tail));
        const blob = new Blob(parts, { type: 'audio/mpeg' });
        const filename = `forum-${safeRoom}-audio-${Date.now()}.mp3`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        return true;
      }

      const blob = this.mp4Recorder?.flushBestEffortBlob();
      if (!blob || blob.size === 0) return false;
      this.hasBestEffortFlushed = true;
      const filename = `forum-${safeRoom}-video-${Date.now()}.mp4`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return true;
    } catch {
      this.hasBestEffortFlushed = false;
      return false;
    }
  }

  async stop(roomName: string): Promise<RecordedMeetingResult> {
    const elapsedMs = Math.max(
      1000,
      Date.now() -
        this.startedAt -
        this.pausedDurationMs -
        (this.pausedAt ? Date.now() - this.pausedAt : 0)
    );
    const durationSeconds = Math.max(1, Math.round(elapsedMs / 1000));
    const currentMode = this.mode;
    const safeRoom = roomName.replace(/[^a-zA-Z0-9_-]/g, '_');

    if (currentMode === 'audio') {
      const parts: BlobPart[] = this.mp3Chunks.map((c) => new Uint8Array(c));
      if (this.mp3Encoder) {
        try {
          const tail = this.mp3Encoder.flush();
          if (tail && tail.length > 0) parts.push(new Uint8Array(tail));
        } catch {}
      }
      const blob = new Blob(parts, { type: 'audio/mpeg' });
      const filename = `forum-${safeRoom}-audio-${Date.now()}.mp3`;
      const url = URL.createObjectURL(blob);
      this.cleanup();
      return { blob, url, durationSeconds, filename, mode: 'audio' };
    }

    const blob = this.mp4Recorder
      ? await this.mp4Recorder.stop()
      : new Blob([], { type: 'video/mp4' });
    const filename = `forum-${safeRoom}-video-${Date.now()}.mp4`;
    const url = URL.createObjectURL(blob);
    this.cleanup();
    return { blob, url, durationSeconds, filename, mode: 'video' };
  }

  cleanup(): void {
    if (this.drawInterval) {
      clearInterval(this.drawInterval);
      this.drawInterval = null;
    }
    if (this.drawWorker) {
      this.drawWorker.terminate();
      this.drawWorker = null;
    }
    if (this.drawWorkerUrl) {
      URL.revokeObjectURL(this.drawWorkerUrl);
      this.drawWorkerUrl = null;
    }
    if (this.audioSyncInterval) {
      clearInterval(this.audioSyncInterval);
      this.audioSyncInterval = null;
    }
    if (this.mp3WorkletNode) {
      try {
        this.mp3WorkletNode.port.onmessage = null;
        this.mp3WorkletNode.disconnect();
      } catch {}
      this.mp3WorkletNode = null;
    }
    if (this.mp3ScriptNode) {
      try {
        this.mp3ScriptNode.disconnect();
        this.mp3ScriptNode.onaudioprocess = null;
      } catch {}
      this.mp3ScriptNode = null;
    }
    if (this.mp3MixBus) {
      try {
        this.mp3MixBus.disconnect();
      } catch {}
      this.mp3MixBus = null;
    }
    if (this.mp3MuteSink) {
      try {
        this.mp3MuteSink.disconnect();
      } catch {}
      this.mp3MuteSink = null;
    }
    this.mp3Resampler = null;
    this.mp3Encoder = null;
    this.mp3Chunks = [];
    if (this.unbindProcessorTap) {
      try {
        this.unbindProcessorTap();
      } catch {}
      this.unbindProcessorTap = null;
    }
    this.boundProcessor = null;
    this.getAudioProcessorFn = null;
    if (this.pcmInjectorNode) {
      try {
        this.pcmInjectorNode.disconnect();
      } catch {}
      this.pcmInjectorNode = null;
    }

    for (const source of this.connectedAudioSources.values()) {
      try {
        source.disconnect();
      } catch {}
    }
    this.connectedAudioSources.clear();
    [
      this.masterMixIn,
      this.speechBranchGain,
      this.perfBypassGain,
      this.masterCompressor,
      this.masterMakeup,
      this.masterLimiter,
      this.masterSoftClip,
      this.localTapGain,
    ].forEach((n) => {
      try {
        n?.disconnect();
      } catch {}
    });
    this.masterMixIn = null;
    this.speechBranchGain = null;
    this.perfBypassGain = null;
    this.masterCompressor = null;
    this.masterMakeup = null;
    this.masterLimiter = null;
    this.masterSoftClip = null;
    this.localTapGain = null;
    this.getSoundModeFn = null;
    if (this.keepaliveOsc) {
      try {
        this.keepaliveOsc.stop();
        this.keepaliveOsc.disconnect();
      } catch {}
      this.keepaliveOsc = null;
    }
    if (this.mp4Recorder) {
      this.mp4Recorder.cleanup();
      this.mp4Recorder = null;
    }
    if (this.compositeStream) {
      this.compositeStream.getTracks().forEach((t) => t.stop());
      this.compositeStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.audioDest = null;
    this.analyser = null;
    this.freqData = null;
    this.canvas = null;
  }
}
