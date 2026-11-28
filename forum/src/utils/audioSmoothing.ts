import type { Track } from 'livekit-client';
import type { AudioProcessorOptions, TrackProcessor } from 'livekit-client';

export type AudioSoundMode = 'standard' | 'smooth' | 'performance';
export type PerformancePreset = 'mixer_clear' | 'vocal_acoustic' | 'instrument_band' | 'pure_direct';

export interface PerformanceAudioOptions {
  profile: PerformancePreset;
  inputGain: number;      // 0.5 to 1.8
  compressionMix: number; // 0.0 to 1.0 (parallel compression blend)
  warmthDb: number;       // -4 to +6 dB
  brillianceDb: number;   // -4 to +6 dB
  roomAmbience: number;   // 0.0 to 0.30 (studio stereo reverb wet send)
}

export const DEFAULT_PERFORMANCE_AUDIO_OPTIONS: PerformanceAudioOptions = {
  profile: 'mixer_clear',
  inputGain: 1.0,
  compressionMix: 0.0,
  warmthDb: 0.0,
  brillianceDb: 0.8,
  roomAmbience: 0.0,
};

export const PERFORMANCE_PRESET_CONFIGS: Record<
  PerformancePreset,
  Omit<PerformanceAudioOptions, 'profile'> & { label: string; description: string }
> = {
  mixer_clear: {
    label: 'Mixer & Multi-Mic',
    description: 'Carves multi-mic boxiness & sub-rumble while keeping mixer dynamics open, clear, and zero-squeeze.',
    inputGain: 1.0,
    compressionMix: 0.0,
    warmthDb: 0.0,
    brillianceDb: 0.8,
    roomAmbience: 0.0,
  },
  vocal_acoustic: {
    label: 'Voice & Guitar',
    description: 'Warm, balanced clarity for singing and acoustic instruments.',
    inputGain: 1.0,
    compressionMix: 0.28,
    warmthDb: 1.2,
    brillianceDb: 1.5,
    roomAmbience: 0.04,
  },
  instrument_band: {
    label: 'Full Band',
    description: 'Dry, natural definition with room for drums, keys, and groups.',
    inputGain: 1.0,
    compressionMix: 0.15,
    warmthDb: 0.6,
    brillianceDb: 1.2,
    roomAmbience: 0.0,
  },
  pure_direct: {
    label: 'Raw Direct',
    description: 'Uncolored full-range stereo audio with peak protection only.',
    inputGain: 1.0,
    compressionMix: 0.0,
    warmthDb: 0.0,
    brillianceDb: 0.0,
    roomAmbience: 0.0,
  },
};

export interface SoundCaptureSettings {
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  sampleRate: number;
  channelCount: number;
}

const SOUND_MODE_STORAGE_KEY = 'forum_audio_sound_mode_v1';
const PERF_OPTS_STORAGE_KEY = 'forum_perf_audio_opts_v1';

export function getSavedAudioSoundMode(): AudioSoundMode {
  if (typeof window === 'undefined') return 'standard';
  try {
    const val = localStorage.getItem(SOUND_MODE_STORAGE_KEY);
    if (val === 'standard' || val === 'smooth' || val === 'performance') {
      return val;
    }
  } catch {}
  return 'standard';
}

export function saveAudioSoundMode(mode: AudioSoundMode): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(SOUND_MODE_STORAGE_KEY, mode);
  } catch {}
}

export function getSavedPerformanceAudioOptions(): PerformanceAudioOptions {
  if (typeof window === 'undefined') return DEFAULT_PERFORMANCE_AUDIO_OPTIONS;
  try {
    const raw = localStorage.getItem(PERF_OPTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        profile:
          parsed.profile === 'mixer_clear' ||
          parsed.profile === 'vocal_acoustic' ||
          parsed.profile === 'instrument_band' ||
          parsed.profile === 'pure_direct'
            ? parsed.profile
            : 'mixer_clear',
        inputGain: typeof parsed.inputGain === 'number' ? Math.max(0.5, Math.min(1.8, parsed.inputGain)) : 1.0,
        compressionMix:
          typeof parsed.compressionMix === 'number' ? Math.max(0, Math.min(1, parsed.compressionMix)) : 0.0,
        warmthDb: typeof parsed.warmthDb === 'number' ? Math.max(-4, Math.min(6, parsed.warmthDb)) : 0.0,
        brillianceDb:
          typeof parsed.brillianceDb === 'number' ? Math.max(-4, Math.min(6, parsed.brillianceDb)) : 0.8,
        roomAmbience:
          typeof parsed.roomAmbience === 'number' ? Math.max(0, Math.min(0.35, parsed.roomAmbience)) : 0.0,
      };
    }
  } catch {}
  return DEFAULT_PERFORMANCE_AUDIO_OPTIONS;
}

export function savePerformanceAudioOptions(opts: PerformanceAudioOptions): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PERF_OPTS_STORAGE_KEY, JSON.stringify(opts));
  } catch {}
}

/**
 * Returns optimal browser WebRTC capture constraints for each sound profile.
 * In 'performance' mode, ALL Chromium/WebRTC speech DSP flags are explicitly disabled
 * so mixers, multiple mics, & instruments remain full-range, stereo, and uncompressed.
 */
export function getCaptureOptionsForSoundMode(
  mode: AudioSoundMode,
  userNoiseCancellation: boolean,
  userEchoCancellation: boolean,
  deviceId?: string
): Record<string, any> {
  const opts: Record<string, any> =
    mode === 'performance'
      ? {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
          sampleRate: 48000,
          // Explicit Chromium WebRTC raw flags prevent hardware/mixer auto-ducking & filtering
          googEchoCancellation: false,
          googAutoGainControl: false,
          googNoiseSuppression: false,
          googHighpassFilter: false,
        }
      : {
          echoCancellation: userEchoCancellation,
          noiseSuppression: userNoiseCancellation,
          autoGainControl: true,
        };

  if (deviceId && deviceId !== 'default') {
    opts.deviceId = deviceId;
  }

  return opts;
}

/**
 * Creates a transparent analog-style soft-clip safety curve:
 * Strictly linear 1:1 below 0.85 (-1.4 dBFS) with smooth asymptotic saturation from 0.85..1.0
 * so loud transients never hard-clip or digitally crackle.
 */
export function createSoftClipCurve(samples = 2048): Float32Array {
  const curve = new Float32Array(samples);
  const knee = 0.85;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const ax = Math.abs(x);
    if (ax <= knee) {
      curve[i] = x;
    } else {
      const sign = x < 0 ? -1 : 1;
      const excess = (ax - knee) / (1 - knee);
      const shaped = knee + (1 - knee) * Math.tanh(excess);
      curve[i] = sign * Math.min(0.992, shaped);
    }
  }
  return curve;
}

/**
 * Generates an algorithmic stereo acoustic studio impulse response buffer (~0.62s decay)
 */
function createStudioImpulseBuffer(ctx: AudioContext, durationSec = 0.62, decay = 3.2): AudioBuffer {
  const sampleRate = ctx.sampleRate || 48000;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const channelData = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      if (i < Math.floor(sampleRate * 0.014)) {
        channelData[i] = 0;
        continue;
      }
      const env = Math.pow(1 - t, decay);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.72 + white * 0.28;
      channelData[i] = lp * env * 0.45;
    }
  }
  return buffer;
}

/**
 * Self-contained AudioWorklet implementing real-time 512-point STFT (75% overlap, sqrt-Hann)
 * Ephraim-Malah Decision-Directed Spectral Wiener Noise Suppression.
 * Suppresses stationary fans, AC, laptop whine, hiss, and ambient room hum by ~28dB
 * in real time before compression/transmission with zero musical noise artifacts.
 */
const SPECTRAL_DENOISE_WORKLET_CODE = `
class ForumSpectralDenoiserProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.N = 512;
    this.H = 128;
    this.bins = 257;

    // Precompute sqrt-Hann analysis/synthesis window (4x OLA -> exact 2.0 normalization)
    this.win = new Float32Array(this.N);
    for (let i = 0; i < this.N; i++) {
      this.win[i] = Math.sin((Math.PI * (i + 0.5)) / this.N);
    }

    // FFT bit-reversal & twiddle tables
    this.bitRev = new Uint16Array(this.N);
    for (let i = 0; i < this.N; i++) {
      let x = i, r = 0;
      for (let b = 0; b < 9; b++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.bitRev[i] = r;
    }
    this.cosTable = new Float32Array(this.N / 2);
    this.sinTable = new Float32Array(this.N / 2);
    for (let i = 0; i < this.N / 2; i++) {
      const ang = (-2 * Math.PI * i) / this.N;
      this.cosTable[i] = Math.cos(ang);
      this.sinTable[i] = Math.sin(ang);
    }

    this.inRing = new Float32Array(this.N);
    this.outRing = new Float32Array(this.N);
    this.re = new Float32Array(this.N);
    this.im = new Float32Array(this.N);

    this.noisePsd = new Float32Array(this.bins);
    this.prevGain = new Float32Array(this.bins);
    this.prevPostSnr = new Float32Array(this.bins);
    this.smoothGain = new Float32Array(this.bins);
    this.rawGain = new Float32Array(this.bins);
    this.prevGain.fill(1.0);
    this.smoothGain.fill(1.0);
    this.prevPostSnr.fill(1.0);
    this.noisePsd.fill(1e-6);

    this.frameCount = 0;
    this.silenceHoldFrames = 0;
    this.broadbandAtten = 1.0;

    this.port.onmessage = (ev) => {
      if (ev.data && typeof ev.data.enabled === 'boolean') {
        this.enabled = ev.data.enabled;
      }
    };
  }

  fft(re, im, inverse) {
    const N = this.N;
    for (let i = 0; i < N; i++) {
      const j = this.bitRev[i];
      if (i < j) {
        const tr = re[i]; re[i] = re[j]; re[j] = tr;
        const ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1;
      const step = N / size;
      for (let i = 0; i < N; i += size) {
        let k = 0;
        for (let j = i; j < i + half; j++) {
          const c = this.cosTable[k];
          const s = inverse ? -this.sinTable[k] : this.sinTable[k];
          const tr = re[j + half] * c - im[j + half] * s;
          const ti = re[j + half] * s + im[j + half] * c;
          re[j + half] = re[j] - tr;
          im[j + half] = im[j] - ti;
          re[j] += tr;
          im[j] += ti;
          k += step;
        }
      }
    }
    if (inverse) {
      const invN = 1 / N;
      for (let i = 0; i < N; i++) {
        re[i] *= invN;
        im[i] *= invN;
      }
    }
  }

  processFrame() {
    const N = this.N;
    const bins = this.bins;
    const re = this.re;
    const im = this.im;

    for (let i = 0; i < N; i++) {
      re[i] = this.inRing[i] * this.win[i];
      im[i] = 0;
    }

    this.fft(re, im, false);
    this.frameCount++;

    // Evaluate speech-band SNR (~280Hz - 4.2kHz -> bins 3..45 at 48kHz)
    let speechSnrSum = 0;
    let speechBins = 0;
    for (let k = 3; k <= 45; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      speechSnrSum += p / Math.max(this.noisePsd[k], 1e-10);
      speechBins++;
    }
    const avgSpeechSnr = speechSnrSum / Math.max(1, speechBins);
    const isNoiseFrame = this.frameCount <= 22 || avgSpeechSnr < 2.25;

    if (isNoiseFrame) {
      this.silenceHoldFrames++;
    } else {
      this.silenceHoldFrames = 0;
    }

    // Update noise PSD continuously
    for (let k = 0; k < bins; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      if (this.frameCount <= 12) {
        this.noisePsd[k] = this.frameCount === 1 ? Math.max(p, 1e-8) : this.noisePsd[k] * 0.78 + p * 0.22;
      } else if (isNoiseFrame) {
        this.noisePsd[k] = this.noisePsd[k] * 0.93 + p * 0.07;
      } else if (p < this.noisePsd[k]) {
        this.noisePsd[k] = this.noisePsd[k] * 0.92 + p * 0.08;
      } else {
        // Very slow upward drift only if noise floor stays elevated
        this.noisePsd[k] = Math.min(this.noisePsd[k] * 1.0008, this.noisePsd[k] * 0.9992 + p * 0.0008);
      }
      if (this.noisePsd[k] < 1e-10) this.noisePsd[k] = 1e-10;
    }

    // Smooth broadband residual silence damper after ~320ms of non-speech (120 frames = 320ms)
    const targetBroadband = this.silenceHoldFrames > 110 ? 0.22 : 1.0;
    const attenCoeff = targetBroadband > this.broadbandAtten ? 0.28 : 0.03;
    this.broadbandAtten = this.broadbandAtten * (1 - attenCoeff) + targetBroadband * attenCoeff;

    // Decision-Directed Ephraim-Malah Wiener gain
    const alpha = 0.91;
    const overSub = 1.65;
    const minGain = 0.035; // ~-29dB noise floor suppression

    for (let k = 0; k < bins; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const postSnr = p / Math.max(this.noisePsd[k] * overSub, 1e-10);
      const mlSnr = postSnr > 1.0 ? postSnr - 1.0 : 0.0;
      const xi = alpha * (this.prevGain[k] * this.prevGain[k] * this.prevPostSnr[k]) + (1.0 - alpha) * mlSnr;
      const g = Math.max(minGain, Math.min(1.0, xi / (xi + 0.85)));
      this.rawGain[k] = g;
      this.prevPostSnr[k] = Math.min(postSnr, 25.0);
    }

    // 3-tap frequency smoothing eliminates musical chirps
    for (let k = 0; k < bins; k++) {
      const left = k > 0 ? this.rawGain[k - 1] : this.rawGain[k];
      const right = k < bins - 1 ? this.rawGain[k + 1] : this.rawGain[k];
      let g = 0.2 * left + 0.6 * this.rawGain[k] + 0.2 * right;
      // Preserve gentle DC & low-end speech warmth, apply extra attenuation above 7kHz hiss if quiet
      if (k > 75 && g < 0.35) {
        g = Math.max(minGain * 0.8, g * 0.85);
      }
      g *= this.broadbandAtten;
      this.smoothGain[k] = g;
      this.prevGain[k] = g;
    }

    // Apply symmetric spectral gains to positive & negative conjugate frequencies
    re[0] *= this.smoothGain[0];
    im[0] = 0;
    const nyq = N >> 1;
    re[nyq] *= this.smoothGain[nyq];
    im[nyq] = 0;
    for (let k = 1; k < nyq; k++) {
      const g = this.smoothGain[k];
      re[k] *= g;
      im[k] *= g;
      re[N - k] *= g;
      im[N - k] *= g;
    }

    this.fft(re, im, true);

    // 0.5 factor accounts for exact 4x sqrt-Hann overlap-add sum = 2.0
    for (let i = 0; i < N; i++) {
      this.outRing[i] += re[i] * this.win[i] * 0.5;
    }
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const inCh = input[0];
    const outCh = output[0];

    if (!this.enabled) {
      for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch] || inCh;
        output[ch].set(src);
      }
      return true;
    }

    const shiftLen = this.N - this.H;
    const frameCount = Math.floor(inCh.length / this.H);
    for (let f = 0; f < frameCount; f++) {
      const start = f * this.H;
      this.inRing.copyWithin(0, this.H, this.N);
      this.inRing.set(inCh.subarray(start, start + this.H), shiftLen);

      this.processFrame();

      for (let i = 0; i < this.H; i++) {
        const sample = this.outRing[i];
        outCh[start + i] = sample > 1 ? 1 : sample < -1 ? -1 : sample;
      }
      this.outRing.copyWithin(0, this.H, this.N);
      this.outRing.fill(0, shiftLen, this.N);
    }

    for (let ch = 1; ch < output.length; ch++) {
      output[ch].set(outCh);
    }

    return true;
  }
}

registerProcessor('forum-spectral-denoiser', ForumSpectralDenoiserProcessor);
`;

const registeredWorkletContexts = new WeakSet<AudioContext>();
let cachedWorkletBlobUrl: string | null = null;

async function ensureSpectralWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return false;
  }
  if (registeredWorkletContexts.has(ctx)) {
    return true;
  }
  try {
    if (!cachedWorkletBlobUrl) {
      const blob = new Blob([SPECTRAL_DENOISE_WORKLET_CODE], { type: 'application/javascript' });
      cachedWorkletBlobUrl = URL.createObjectURL(blob);
    }
    await ctx.audioWorklet.addModule(cachedWorkletBlobUrl);
    registeredWorkletContexts.add(ctx);
    return true;
  } catch (err) {
    console.warn('[AudioSmoothing] AudioWorklet spectral denoiser unavailable:', err);
    return false;
  }
}

/**
 * Multi-Stage Real-Time Studio Web Audio DSP Processor attached to LiveKit LocalAudioTrack.
 * Chain:
 *   Input -> [512-pt STFT Spectral Wiener Noise Suppressor Worklet] -> Input Gain Trim ->
 *   Sub-Rumble High-Pass -> Mud Cut -> Warmth Low-Shelf -> Presence Clarity -> De-Esser -> Air Shelf ->
 *   [Parallel Leveling Compression Bus] -> [Optional Performance Ambience Send] ->
 *   True-Peak Brickwall Limiter -> MediaStreamAudioDestination
 */
export class ForumAudioSmoothingProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = 'forum-audio-smoothing';
  processedTrack?: MediaStreamTrack;

  private mode: AudioSoundMode;
  private perfOptions: PerformanceAudioOptions;
  private noiseCancellationEnabled: boolean;
  private audioCtx: AudioContext | null = null;
  private ownsAudioContext = false;

  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private denoiseWorkletNode: AudioWorkletNode | null = null;
  private speechBranchGain: GainNode | null = null;
  private directBranchGain: GainNode | null = null;
  private inputGainNode: GainNode | null = null;
  private highPassNode: BiquadFilterNode | null = null;
  private mudCutNode: BiquadFilterNode | null = null;
  private mudCut2Node: BiquadFilterNode | null = null;
  private warmthShelfNode: BiquadFilterNode | null = null;
  private presenceNode: BiquadFilterNode | null = null;
  private deEsserNode: BiquadFilterNode | null = null;
  private airShelfNode: BiquadFilterNode | null = null;

  private compressorNode: DynamicsCompressorNode | null = null;
  private compWetGainNode: GainNode | null = null;
  private dryGainNode: GainNode | null = null;
  private sumBusNode: GainNode | null = null;

  private reverbHighPassNode: BiquadFilterNode | null = null;
  private reverbLowPassNode: BiquadFilterNode | null = null;
  private convolverNode: ConvolverNode | null = null;
  private reverbSendGainNode: GainNode | null = null;

  private softClipNode: WaveShaperNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private speechOutGainNode: GainNode | null = null;
  private perfOutGainNode: GainNode | null = null;
  private destNode: MediaStreamAudioDestinationNode | null = null;

  // Independent Mic Gate + Uncompressed Stereo External App/Tab Audio Bus
  private micGateGainNode: GainNode | null = null;
  private externalStream: MediaStream | null = null;
  private externalSourceNode: MediaStreamAudioSourceNode | null = null;
  private externalGainNode: GainNode | null = null;
  private extLimiterNode: DynamicsCompressorNode | null = null;
  private mixWithMic = true;
  private externalGain = 1.0;

  constructor(
    initialMode: AudioSoundMode = 'standard',
    initialPerfOptions: PerformanceAudioOptions = DEFAULT_PERFORMANCE_AUDIO_OPTIONS,
    initialNoiseCancellation = true
  ) {
    this.mode = initialMode;
    this.perfOptions = initialPerfOptions;
    this.noiseCancellationEnabled = initialNoiseCancellation;
  }

  private syncDenoiserState() {
    const active = this.mode !== 'performance' && this.noiseCancellationEnabled && Boolean(this.denoiseWorkletNode);
    try {
      this.denoiseWorkletNode?.port.postMessage({ enabled: active });
    } catch {}
    if (this.audioCtx && this.speechBranchGain && this.directBranchGain) {
      const now = this.audioCtx.currentTime;
      // In Live Performance mode, route straight stereo signal cleanly bypassing mono STFT denoiser completely
      this.speechBranchGain.gain.setTargetAtTime(active ? 1 : 0, now, 0.015);
      this.directBranchGain.gain.setTargetAtTime(active ? 0 : 1, now, 0.015);
    }
  }

  private applyPresetParameters() {
    this.syncDenoiserState();
    if (
      !this.audioCtx ||
      !this.inputGainNode ||
      !this.highPassNode ||
      !this.mudCutNode ||
      !this.mudCut2Node ||
      !this.warmthShelfNode ||
      !this.presenceNode ||
      !this.deEsserNode ||
      !this.airShelfNode ||
      !this.compressorNode ||
      !this.compWetGainNode ||
      !this.dryGainNode ||
      !this.sumBusNode ||
      !this.reverbSendGainNode ||
      !this.limiterNode
    ) {
      return;
    }

    const now = this.audioCtx.currentTime;

    if (this.audioCtx && this.speechOutGainNode && this.perfOutGainNode) {
      const isPerf = this.mode === 'performance';
      // In Live Performance mode, bypass WaveShaper soft-clipping completely so mixer harmonics stay crystal clean
      this.speechOutGainNode.gain.setTargetAtTime(isPerf ? 0.0 : 1.0, now, 0.02);
      this.perfOutGainNode.gain.setTargetAtTime(isPerf ? 1.0 : 0.0, now, 0.02);
    }

    if (this.mode === 'performance') {
      const p = this.perfOptions;
      const isPure = p.profile === 'pure_direct';
      const isMixer = p.profile === 'mixer_clear';

      // -2.5 dB digital headroom trim in mixer mode keeps multi-mic hardware sums out of WebRTC Opus clipping
      const headroomTrim = isMixer ? 0.75 : 1.0;
      this.inputGainNode.gain.setTargetAtTime(p.inputGain * headroomTrim, now, 0.03);
      this.highPassNode.frequency.setTargetAtTime(
        isPure ? 20 : isMixer ? 82 : p.profile === 'vocal_acoustic' ? 68 : 45,
        now,
        0.03
      );
      this.highPassNode.Q.setTargetAtTime(0.707, now, 0.03);

      // Primary mud carve (multi-mic stage & room resonance around 235Hz)
      this.mudCutNode.frequency.setTargetAtTime(isMixer ? 235 : 270, now, 0.03);
      this.mudCutNode.Q.setTargetAtTime(isMixer ? 0.95 : 1.15, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(
        isPure ? 0 : isMixer ? -3.6 : p.profile === 'instrument_band' ? -2.4 : -1.8,
        now,
        0.03
      );

      // Secondary upper-mud / boxiness carve specifically for multi-mic mixers
      this.mudCut2Node.frequency.setTargetAtTime(460, now, 0.03);
      this.mudCut2Node.Q.setTargetAtTime(1.05, now, 0.03);
      this.mudCut2Node.gain.setTargetAtTime(isMixer ? -2.2 : 0, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(isMixer ? 140 : 175, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(isPure ? 0 : p.warmthDb, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(3200, now, 0.03);
      this.presenceNode.Q.setTargetAtTime(isMixer ? 0.75 : 0.85, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(
        isPure ? 0 : isMixer ? 1.4 : p.profile === 'vocal_acoustic' ? 1.6 : 1.0,
        now,
        0.03
      );

      this.deEsserNode.frequency.setTargetAtTime(6600, now, 0.03);
      this.deEsserNode.Q.setTargetAtTime(1.8, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(isPure || isMixer ? 0 : -0.8, now, 0.03);

      this.airShelfNode.frequency.setTargetAtTime(11000, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(isPure ? 0 : p.brillianceDb, now, 0.03);

      // Zero squeezed/pressed compression on Raw Direct & Mixer Clear default
      const compMix = isPure ? 0 : Math.max(0, Math.min(1, p.compressionMix));
      this.compressorNode.threshold.setTargetAtTime(-16, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(30, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(1.6, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.025, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.45, now, 0.03);

      // Constant-sum blend <= 1.0 prevents gain overs & limiter pumping
      this.dryGainNode.gain.setTargetAtTime(1 - compMix * 0.65, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(compMix * 0.65, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.0, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(
        !isPure && !isMixer && p.roomAmbience > 0.01 ? p.roomAmbience : 0,
        now,
        0.03
      );

      // Ultra-transparent peak guard: high threshold (-0.5dB), soft knee, gentle 2:1 ratio -> never squeezed or pumped
      this.limiterNode.threshold.setTargetAtTime(-0.5, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(18, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(2.0, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.012, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.35, now, 0.02);
    } else if (this.mode === 'smooth') {
      // Balanced studio tone with gentle dynamics & zero squashing/crackling
      this.inputGainNode.gain.setTargetAtTime(1.02, now, 0.03);

      this.highPassNode.frequency.setTargetAtTime(88, now, 0.03);
      this.highPassNode.Q.setTargetAtTime(0.7, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(280, now, 0.03);
      this.mudCutNode.Q.setTargetAtTime(1.2, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(-1.8, now, 0.03);

      this.mudCut2Node.gain.setTargetAtTime(0, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(195, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(0.8, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(3000, now, 0.03);
      this.presenceNode.Q.setTargetAtTime(0.85, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(1.2, now, 0.03);

      this.deEsserNode.frequency.setTargetAtTime(6300, now, 0.03);
      this.deEsserNode.Q.setTargetAtTime(1.8, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(-1.5, now, 0.03);

      this.airShelfNode.frequency.setTargetAtTime(10000, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(0.4, now, 0.03);

      this.compressorNode.threshold.setTargetAtTime(-17, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(24, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(2.0, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.014, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.24, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(0.55, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(0.45, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.0, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(0, now, 0.03);

      this.limiterNode.threshold.setTargetAtTime(-1.5, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(6, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(6.0, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.005, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.12, now, 0.02);
    } else {
      // Standard speech mode: spectral noise suppression + open, non-clipping vocal presence
      this.inputGainNode.gain.setTargetAtTime(1.0, now, 0.03);

      this.highPassNode.frequency.setTargetAtTime(84, now, 0.03);
      this.highPassNode.Q.setTargetAtTime(0.7, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(270, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(-1.0, now, 0.03);
      this.mudCut2Node.gain.setTargetAtTime(0, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(195, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(0.5, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(2900, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(0.9, now, 0.03);

      this.deEsserNode.frequency.setTargetAtTime(6400, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(-1.0, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(0.2, now, 0.03);

      this.compressorNode.threshold.setTargetAtTime(-18, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(24, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(1.9, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.012, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.22, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(0.58, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(0.42, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.0, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(0, now, 0.03);

      this.limiterNode.threshold.setTargetAtTime(-1.5, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(6, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(6.0, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.005, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.12, now, 0.02);
    }
  }

  setMode(mode: AudioSoundMode) {
    this.mode = mode;
    this.applyPresetParameters();
  }

  setPerformanceOptions(opts: PerformanceAudioOptions) {
    this.perfOptions = opts;
    this.applyPresetParameters();
  }

  setNoiseCancellation(enabled: boolean) {
    this.noiseCancellationEnabled = enabled;
    this.syncDenoiserState();
  }

  setMicInMix(enabled: boolean) {
    this.mixWithMic = enabled;
    if (this.audioCtx && this.micGateGainNode) {
      this.micGateGainNode.gain.setTargetAtTime(enabled ? 1.0 : 0.0, this.audioCtx.currentTime, 0.015);
    }
  }

  setExternalAudioGain(gain: number) {
    const clamped = Math.max(0, Math.min(1.5, gain));
    this.externalGain = clamped;
    if (this.audioCtx && this.externalGainNode) {
      this.externalGainNode.gain.setTargetAtTime(clamped, this.audioCtx.currentTime, 0.02);
    }
  }

  setExternalAudioStream(
    stream: MediaStream | null,
    opts?: { mixWithMic?: boolean; externalGain?: number }
  ) {
    if (opts?.mixWithMic !== undefined) {
      this.mixWithMic = opts.mixWithMic;
    }
    if (opts?.externalGain !== undefined) {
      this.externalGain = Math.max(0, Math.min(1.5, opts.externalGain));
    }

    if (this.externalSourceNode) {
      try {
        this.externalSourceNode.disconnect();
      } catch {}
      this.externalSourceNode = null;
    }

    this.externalStream = stream;

    if (
      this.audioCtx &&
      this.externalGainNode &&
      stream &&
      stream.getAudioTracks().some((t) => t.readyState === 'live')
    ) {
      try {
        this.externalSourceNode = this.audioCtx.createMediaStreamSource(stream);
        this.externalSourceNode.connect(this.externalGainNode);
      } catch (err) {
        console.warn('[AudioSmoothing] Failed to attach external audio stream:', err);
        this.externalSourceNode = null;
      }
    }

    this.setMicInMix(this.mixWithMic);
    this.setExternalAudioGain(this.externalGain);
  }

  async init(opts: AudioProcessorOptions): Promise<void> {
    await this.destroy();

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (opts.audioContext) {
      this.audioCtx = opts.audioContext;
      this.ownsAudioContext = false;
    } else {
      try {
        this.audioCtx = new AudioCtx({ sampleRate: 48000, latencyHint: 'balanced' });
      } catch {
        this.audioCtx = new AudioCtx({ latencyHint: 'balanced' });
      }
      this.ownsAudioContext = true;
    }

    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume().catch(() => {});
    }

    const ctx = this.audioCtx;
    const workletReady = await ensureSpectralWorkletLoaded(ctx);

    const source = ctx.createMediaStreamSource(new MediaStream([opts.track]));
    let workletNode: AudioWorkletNode | null = null;
    if (workletReady) {
      try {
        workletNode = new AudioWorkletNode(ctx, 'forum-spectral-denoiser', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
      } catch (err) {
        console.warn('[AudioSmoothing] Could not instantiate AudioWorkletNode:', err);
        workletNode = null;
      }
    }

    const micGateGain = ctx.createGain();
    micGateGain.gain.value = this.mixWithMic ? 1.0 : 0.0;

    const speechBranch = ctx.createGain();
    const directBranch = ctx.createGain();

    const inputGain = ctx.createGain();
    inputGain.channelCount = 2;
    inputGain.channelCountMode = 'explicit';

    const highPass = ctx.createBiquadFilter();
    highPass.type = 'highpass';

    const mudCut = ctx.createBiquadFilter();
    mudCut.type = 'peaking';

    const mudCut2 = ctx.createBiquadFilter();
    mudCut2.type = 'peaking';

    const warmth = ctx.createBiquadFilter();
    warmth.type = 'lowshelf';

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';

    const deEsser = ctx.createBiquadFilter();
    deEsser.type = 'peaking';

    const airShelf = ctx.createBiquadFilter();
    airShelf.type = 'highshelf';

    const compressor = ctx.createDynamicsCompressor();
    const compWet = ctx.createGain();
    const dryGain = ctx.createGain();
    const sumBus = ctx.createGain();

    const reverbHP = ctx.createBiquadFilter();
    reverbHP.type = 'highpass';
    reverbHP.frequency.value = 260;

    const reverbLP = ctx.createBiquadFilter();
    reverbLP.type = 'lowpass';
    reverbLP.frequency.value = 5200;

    const convolver = ctx.createConvolver();
    convolver.buffer = createStudioImpulseBuffer(ctx, 0.62, 3.2);

    const reverbSend = ctx.createGain();
    const softClip = ctx.createWaveShaper();
    softClip.curve = createSoftClipCurve();
    softClip.oversample = '2x';

    const limiter = ctx.createDynamicsCompressor();
    const speechOutGain = ctx.createGain();
    const perfOutGain = ctx.createGain();
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2;
    dest.channelCountMode = 'explicit';

    // Dedicated External App/Tab Audio Bus (bypasses speech denoiser/EQ/waveshaper completely)
    const externalGain = ctx.createGain();
    externalGain.gain.value = this.externalGain;
    externalGain.channelCount = 2;
    externalGain.channelCountMode = 'explicit';

    const extLimiter = ctx.createDynamicsCompressor();
    extLimiter.threshold.value = -0.5;
    extLimiter.knee.value = 18;
    extLimiter.ratio.value = 2.0;
    extLimiter.attack.value = 0.01;
    extLimiter.release.value = 0.35;

    externalGain.connect(extLimiter);
    extLimiter.connect(dest);

    // Parallel Switchable Pre-Stage: Direct Stereo (Live Performance) OR STFT Spectral Noise Suppressor (Speech)
    source.connect(micGateGain);
    micGateGain.connect(directBranch);
    directBranch.connect(inputGain);

    if (workletNode) {
      micGateGain.connect(workletNode);
      workletNode.connect(speechBranch);
      speechBranch.connect(inputGain);
    }

    inputGain.connect(highPass);
    highPass.connect(mudCut);
    mudCut.connect(mudCut2);
    mudCut2.connect(warmth);
    warmth.connect(presence);
    presence.connect(deEsser);
    deEsser.connect(airShelf);

    // Parallel Compression Split -> Sum Bus
    airShelf.connect(dryGain);
    dryGain.connect(sumBus);

    airShelf.connect(compressor);
    compressor.connect(compWet);
    compWet.connect(sumBus);

    // Studio Room Ambience Parallel Send
    sumBus.connect(reverbHP);
    reverbHP.connect(reverbLP);
    reverbLP.connect(convolver);
    convolver.connect(reverbSend);
    reverbSend.connect(limiter);

    // Speech Output -> Limiter -> Soft Clipper -> Destination
    // Live Performance Output -> Transparent Limiter -> Direct Clean Output (bypasses WaveShaper completely)
    sumBus.connect(limiter);
    limiter.connect(softClip);
    softClip.connect(speechOutGain);
    speechOutGain.connect(dest);

    limiter.connect(perfOutGain);
    perfOutGain.connect(dest);

    this.sourceNode = source;
    this.micGateGainNode = micGateGain;
    this.denoiseWorkletNode = workletNode;
    this.speechBranchGain = speechBranch;
    this.directBranchGain = directBranch;
    this.inputGainNode = inputGain;
    this.highPassNode = highPass;
    this.mudCutNode = mudCut;
    this.mudCut2Node = mudCut2;
    this.warmthShelfNode = warmth;
    this.presenceNode = presence;
    this.deEsserNode = deEsser;
    this.airShelfNode = airShelf;
    this.compressorNode = compressor;
    this.compWetGainNode = compWet;
    this.dryGainNode = dryGain;
    this.sumBusNode = sumBus;
    this.reverbHighPassNode = reverbHP;
    this.reverbLowPassNode = reverbLP;
    this.convolverNode = convolver;
    this.reverbSendGainNode = reverbSend;
    this.softClipNode = softClip;
    this.limiterNode = limiter;
    this.speechOutGainNode = speechOutGain;
    this.perfOutGainNode = perfOutGain;
    this.externalGainNode = externalGain;
    this.extLimiterNode = extLimiter;
    this.destNode = dest;

    if (
      this.externalStream &&
      this.externalStream.getAudioTracks().some((t) => t.readyState === 'live')
    ) {
      try {
        this.externalSourceNode = ctx.createMediaStreamSource(this.externalStream);
        this.externalSourceNode.connect(externalGain);
      } catch (err) {
        console.warn('[AudioSmoothing] Failed to re-attach external audio stream:', err);
        this.externalSourceNode = null;
      }
    }

    this.applyPresetParameters();
    this.processedTrack = dest.stream.getAudioTracks()[0];
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts);
  }

  async destroy(): Promise<void> {
    const nodes: Array<{ disconnect: () => void } | null> = [
      this.sourceNode,
      this.micGateGainNode,
      this.denoiseWorkletNode,
      this.speechBranchGain,
      this.directBranchGain,
      this.inputGainNode,
      this.highPassNode,
      this.mudCutNode,
      this.mudCut2Node,
      this.warmthShelfNode,
      this.presenceNode,
      this.deEsserNode,
      this.airShelfNode,
      this.compressorNode,
      this.compWetGainNode,
      this.dryGainNode,
      this.sumBusNode,
      this.reverbHighPassNode,
      this.reverbLowPassNode,
      this.convolverNode,
      this.reverbSendGainNode,
      this.softClipNode,
      this.limiterNode,
      this.speechOutGainNode,
      this.perfOutGainNode,
      this.externalSourceNode,
      this.externalGainNode,
      this.extLimiterNode,
      this.destNode,
    ];
    nodes.forEach((n) => {
      try {
        n?.disconnect();
      } catch {}
    });

    this.sourceNode = null;
    this.micGateGainNode = null;
    this.denoiseWorkletNode = null;
    this.speechBranchGain = null;
    this.directBranchGain = null;
    this.inputGainNode = null;
    this.highPassNode = null;
    this.mudCutNode = null;
    this.mudCut2Node = null;
    this.warmthShelfNode = null;
    this.presenceNode = null;
    this.deEsserNode = null;
    this.airShelfNode = null;
    this.compressorNode = null;
    this.compWetGainNode = null;
    this.dryGainNode = null;
    this.sumBusNode = null;
    this.reverbHighPassNode = null;
    this.reverbLowPassNode = null;
    this.convolverNode = null;
    this.reverbSendGainNode = null;
    this.softClipNode = null;
    this.limiterNode = null;
    this.speechOutGainNode = null;
    this.perfOutGainNode = null;
    this.externalSourceNode = null;
    this.externalGainNode = null;
    this.extLimiterNode = null;
    this.destNode = null;
    this.processedTrack = undefined;

    if (this.ownsAudioContext && this.audioCtx) {
      try {
        await this.audioCtx.close();
      } catch {}
    }
    this.audioCtx = null;
    this.ownsAudioContext = false;
  }
}
