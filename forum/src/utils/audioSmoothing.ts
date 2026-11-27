import type { Track } from 'livekit-client';
import type { AudioProcessorOptions, TrackProcessor } from 'livekit-client';

export type AudioSoundMode = 'standard' | 'smooth' | 'performance';
export type PerformancePreset = 'vocal_acoustic' | 'instrument_band' | 'pure_direct';

export interface PerformanceAudioOptions {
  profile: PerformancePreset;
  inputGain: number;      // 0.6 to 1.8
  compressionMix: number; // 0.0 to 1.0 (parallel compression blend)
  warmthDb: number;       // -3 to +6 dB
  brillianceDb: number;   // -3 to +6 dB
  roomAmbience: number;   // 0.0 to 0.30 (studio stereo reverb wet send)
}

export const DEFAULT_PERFORMANCE_AUDIO_OPTIONS: PerformanceAudioOptions = {
  profile: 'vocal_acoustic',
  inputGain: 1.05,
  compressionMix: 0.55,
  warmthDb: 1.8,
  brillianceDb: 2.2,
  roomAmbience: 0.08,
};

export const PERFORMANCE_PRESET_CONFIGS: Record<
  PerformancePreset,
  Omit<PerformanceAudioOptions, 'profile'> & { label: string; description: string }
> = {
  vocal_acoustic: {
    label: 'Voice & Guitar',
    description: 'Warm, balanced clarity for singing and acoustic instruments.',
    inputGain: 1.05,
    compressionMix: 0.55,
    warmthDb: 1.8,
    brillianceDb: 2.2,
    roomAmbience: 0.08,
  },
  instrument_band: {
    label: 'Full Band',
    description: 'Dry, natural definition with room for drums, keys, and groups.',
    inputGain: 1.0,
    compressionMix: 0.35,
    warmthDb: 1.2,
    brillianceDb: 1.5,
    roomAmbience: 0.0,
  },
  pure_direct: {
    label: 'Raw Mic',
    description: 'Uncolored full-range microphone audio with peak protection only.',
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
          parsed.profile === 'vocal_acoustic' ||
          parsed.profile === 'instrument_band' ||
          parsed.profile === 'pure_direct'
            ? parsed.profile
            : 'vocal_acoustic',
        inputGain: typeof parsed.inputGain === 'number' ? Math.max(0.5, Math.min(2.0, parsed.inputGain)) : 1.05,
        compressionMix:
          typeof parsed.compressionMix === 'number' ? Math.max(0, Math.min(1, parsed.compressionMix)) : 0.55,
        warmthDb: typeof parsed.warmthDb === 'number' ? Math.max(-4, Math.min(6, parsed.warmthDb)) : 1.8,
        brillianceDb:
          typeof parsed.brillianceDb === 'number' ? Math.max(-4, Math.min(6, parsed.brillianceDb)) : 2.2,
        roomAmbience:
          typeof parsed.roomAmbience === 'number' ? Math.max(0, Math.min(0.35, parsed.roomAmbience)) : 0.08,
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
 * Returns cross-browser WebRTC capture constraints for each sound profile.
 * Performance mode requests stereo when available and disables speech processing.
 */
export function getCaptureOptionsForSoundMode(
  mode: AudioSoundMode,
  userNoiseCancellation: boolean,
  userEchoCancellation: boolean,
  deviceId?: string
): Record<string, any> {
  const opts: Record<string, any> = {
    noiseSuppression: mode === 'performance' ? false : userNoiseCancellation,
    autoGainControl: mode !== 'performance',
    echoCancellation: mode === 'performance' ? false : userEchoCancellation,
  };

  if (mode === 'performance') {
    opts.channelCount = { ideal: 2 };
  }

  if (deviceId && deviceId !== 'default') {
    opts.deviceId = deviceId;
  }

  return opts;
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

    // Shift 128-sample hop into 512-sample analysis ring
    const shiftLen = this.N - this.H;
    this.inRing.copyWithin(0, this.H, this.N);
    this.inRing.set(inCh.subarray(0, this.H), shiftLen);

    this.processFrame();

    // Emit oldest H samples and shift output OLA ring
    for (let i = 0; i < this.H; i++) {
      const sample = this.outRing[i];
      outCh[i] = sample > 1 ? 1 : sample < -1 ? -1 : sample;
    }
    this.outRing.copyWithin(0, this.H, this.N);
    this.outRing.fill(0, shiftLen, this.N);

    // Copy denoised mono signal cleanly to stereo output channels if present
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
  private inputGainNode: GainNode | null = null;
  private highPassNode: BiquadFilterNode | null = null;
  private mudCutNode: BiquadFilterNode | null = null;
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

  private limiterNode: DynamicsCompressorNode | null = null;
  private destNode: MediaStreamAudioDestinationNode | null = null;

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
    const active = this.mode !== 'performance' && this.noiseCancellationEnabled;
    try {
      this.denoiseWorkletNode?.port.postMessage({ enabled: active });
    } catch {}
  }

  private applyPresetParameters() {
    this.syncDenoiserState();
    if (
      !this.audioCtx ||
      !this.inputGainNode ||
      !this.highPassNode ||
      !this.mudCutNode ||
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

    if (this.mode === 'performance') {
      const p = this.perfOptions;
      const isPure = p.profile === 'pure_direct';

      this.inputGainNode.gain.setTargetAtTime(p.inputGain, now, 0.03);
      this.highPassNode.frequency.setTargetAtTime(isPure ? 22 : 34, now, 0.03);
      this.highPassNode.Q.setTargetAtTime(0.6, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(280, now, 0.03);
      this.mudCutNode.Q.setTargetAtTime(1.2, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(isPure ? 0 : -1.5, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(175, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(isPure ? 0 : p.warmthDb, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(3200, now, 0.03);
      this.presenceNode.Q.setTargetAtTime(0.95, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(isPure ? 0 : p.profile === 'vocal_acoustic' ? 1.8 : 1.0, now, 0.03);

      this.deEsserNode.frequency.setTargetAtTime(6500, now, 0.03);
      this.deEsserNode.Q.setTargetAtTime(2.0, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(isPure ? 0 : -1.2, now, 0.03);

      this.airShelfNode.frequency.setTargetAtTime(10500, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(isPure ? 0 : p.brillianceDb, now, 0.03);

      const compMix = isPure ? 0 : Math.max(0, Math.min(1, p.compressionMix));
      this.compressorNode.threshold.setTargetAtTime(-18, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(28, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(2.6, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.014, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.36, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(1 - compMix * 0.55, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(compMix * 0.72, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(isPure ? 1.0 : 1.08, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(isPure ? 0 : p.roomAmbience, now, 0.03);

      this.limiterNode.threshold.setTargetAtTime(-1.0, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(2, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(16, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.001, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.07, now, 0.02);
    } else if (this.mode === 'smooth') {
      // Spectral denoiser already cleaned background noise upstream, so gentle leveling won't boost room noise
      this.inputGainNode.gain.setTargetAtTime(1.18, now, 0.03);

      this.highPassNode.frequency.setTargetAtTime(92, now, 0.03);
      this.highPassNode.Q.setTargetAtTime(0.75, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(285, now, 0.03);
      this.mudCutNode.Q.setTargetAtTime(1.2, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(-1.8, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(200, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(1.2, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(3000, now, 0.03);
      this.presenceNode.Q.setTargetAtTime(0.9, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(1.4, now, 0.03);

      this.deEsserNode.frequency.setTargetAtTime(6200, now, 0.03);
      this.deEsserNode.Q.setTargetAtTime(1.8, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(-2.0, now, 0.03);

      this.airShelfNode.frequency.setTargetAtTime(10000, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(0.5, now, 0.03);

      this.compressorNode.threshold.setTargetAtTime(-18, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(22, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(2.6, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.010, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.22, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(0.38, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(0.68, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.24, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(0, now, 0.03);

      this.limiterNode.threshold.setTargetAtTime(-1.4, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(3, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(14, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.002, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.07, now, 0.02);
    } else {
      // Standard speech mode: spectral noise suppression + crisp vocal presence + healthy level
      this.inputGainNode.gain.setTargetAtTime(1.15, now, 0.03);

      this.highPassNode.frequency.setTargetAtTime(86, now, 0.03);
      this.highPassNode.Q.setTargetAtTime(0.7, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(270, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(-0.8, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(195, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(0.6, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(2900, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(1.0, now, 0.03);

      this.deEsserNode.frequency.setTargetAtTime(6400, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(-1.0, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(0.2, now, 0.03);

      this.compressorNode.threshold.setTargetAtTime(-19, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(22, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(2.6, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.008, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.20, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(0.35, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(0.72, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.22, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(0, now, 0.03);

      this.limiterNode.threshold.setTargetAtTime(-1.4, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(3, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(14, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.002, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.07, now, 0.02);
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

  async init(opts: AudioProcessorOptions): Promise<void> {
    await this.destroy();

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (opts.audioContext) {
      this.audioCtx = opts.audioContext;
      this.ownsAudioContext = false;
    } else {
      this.audioCtx = new AudioCtx({ sampleRate: 48000, latencyHint: 'interactive' });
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

    const inputGain = ctx.createGain();
    const highPass = ctx.createBiquadFilter();
    highPass.type = 'highpass';

    const mudCut = ctx.createBiquadFilter();
    mudCut.type = 'peaking';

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
    const limiter = ctx.createDynamicsCompressor();
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2;

    // Input -> [STFT Spectral Noise Suppressor] -> Gain -> 6-stage Studio EQ Chain
    if (workletNode) {
      source.connect(workletNode);
      workletNode.connect(inputGain);
    } else {
      source.connect(inputGain);
    }

    inputGain.connect(highPass);
    highPass.connect(mudCut);
    mudCut.connect(warmth);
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

    // Direct Dry+Compressed Bus -> True Peak Limiter -> Destination
    sumBus.connect(limiter);
    limiter.connect(dest);

    this.sourceNode = source;
    this.denoiseWorkletNode = workletNode;
    this.inputGainNode = inputGain;
    this.highPassNode = highPass;
    this.mudCutNode = mudCut;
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
    this.limiterNode = limiter;
    this.destNode = dest;

    this.applyPresetParameters();
    this.processedTrack = dest.stream.getAudioTracks()[0];
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts);
  }

  async destroy(): Promise<void> {
    const nodes: Array<{ disconnect: () => void } | null> = [
      this.sourceNode,
      this.denoiseWorkletNode,
      this.inputGainNode,
      this.highPassNode,
      this.mudCutNode,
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
      this.limiterNode,
      this.destNode,
    ];
    nodes.forEach((n) => {
      try {
        n?.disconnect();
      } catch {}
    });

    this.sourceNode = null;
    this.denoiseWorkletNode = null;
    this.inputGainNode = null;
    this.highPassNode = null;
    this.mudCutNode = null;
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
    this.limiterNode = null;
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
