import type { RemoteAudioTrack, Track } from 'livekit-client';
import type { AudioProcessorOptions, TrackProcessor } from 'livekit-client';
import {
  createNeuralDenoiserNode,
  ensureUltraCleanWorkletsLoaded,
  type NeuralDenoiserInstance,
} from './ultraCleanWorklet';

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
    compressionMix: 0.25,
    warmthDb: 1.2,
    brillianceDb: 1.5,
    roomAmbience: 0.04,
  },
  instrument_band: {
    label: 'Full Band',
    description: 'Dry, natural definition with room for drums, keys, and groups.',
    inputGain: 1.0,
    compressionMix: 0.12,
    warmthDb: 0.6,
    brillianceDb: 1.2,
    roomAmbience: 0.0,
  },
  pure_direct: {
    label: 'Raw Direct',
    description: 'Uncolored full-range direct audio with zero processing.',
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
const ULTRA_CLEAN_STORAGE_KEY = 'forum_ultra_clean_audio_v1';

export function getSavedUltraCleanAudio(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(ULTRA_CLEAN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveUltraCleanAudio(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(ULTRA_CLEAN_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {}
}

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
 * Configures balanced WebRTC jitter buffer & playout delay on remote audio tracks.
 * - Standard mode: 80ms cushion prevents minor Wi-Fi underrun crackles with imperceptible latency.
 * - Ultra Clean mode: 160ms cushion smooths bursty jitter WITHOUT multi-second lag or aggressive
 *   NetEq time-scale ("fast-forward catch-up") acceleration.
 */
export function applyUltraCleanRemoteTrackOptions(
  track: RemoteAudioTrack | Track | undefined | null,
  ultraCleanAudio: boolean
): void {
  if (!track) return;
  try {
    const delaySec = ultraCleanAudio ? 0.16 : 0.08;
    const targetMs = ultraCleanAudio ? 160 : 80;
    const trackAny = track as any;

    if (trackAny.__komuPlayoutDelaySec !== delaySec) {
      if (typeof trackAny.setPlayoutDelay === 'function') {
        trackAny.setPlayoutDelay(delaySec);
      }
      const receiver = trackAny.receiver as RTCRtpReceiver | undefined;
      if (receiver) {
        if ('playoutDelayHint' in receiver) {
          (receiver as any).playoutDelayHint = delaySec;
        }
        if ('jitterBufferTarget' in receiver) {
          (receiver as any).jitterBufferTarget = targetMs;
        }
      }
      trackAny.__komuPlayoutDelaySec = delaySec;
    }

    // Ensure attached audio elements never stay stuck at a non-1.0 playbackRate
    const attached = Array.isArray(trackAny.attachedElements) ? trackAny.attachedElements : [];
    for (const el of attached) {
      if (el && typeof el.playbackRate === 'number' && el.playbackRate !== 1) {
        el.playbackRate = 1;
      }
    }
  } catch {}
}

/**
 * Elevates RTCRtpSender network priority & packet pacing for microphone track
 * when Ultra Clean Audio is enabled so congested uplinks preserve voice packets.
 */
export async function applyUltraCleanSenderOptions(
  track: Track | undefined | null,
  ultraCleanAudio: boolean,
  mode: AudioSoundMode
): Promise<void> {
  if (!track) return;
  try {
    const sender = (track as any).sender as RTCRtpSender | undefined;
    if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
      return;
    }
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) return;
    let changed = false;
    params.encodings = params.encodings.map((enc: any) => {
      const next = { ...enc };
      if (ultraCleanAudio) {
        next.networkPriority = 'high';
        next.priority = 'high';
        next.maxBitrate = mode === 'performance' ? 128000 : 96000;
        changed = true;
      } else if (enc.networkPriority === 'high') {
        next.networkPriority = 'medium';
        next.priority = 'medium';
        changed = true;
      }
      return next;
    });
    if (changed) {
      await sender.setParameters(params).catch(() => {});
    }
  } catch {}
}

/**
 * Optimal WebRTC capture constraints per sound profile.
 * In 'performance' mode OR when Ultra Clean Audio is enabled, browser AGC & WebRTC NS are
 * disabled so dirty mixers never trigger Chrome AGC pumping or double-NS watery grain,
 * while our 48kHz surgical DSP + neural denoiser handles clean leveling and noise removal.
 */
export function getCaptureOptionsForSoundMode(
  mode: AudioSoundMode,
  userNoiseCancellation: boolean,
  userEchoCancellation: boolean,
  deviceId?: string,
  ultraCleanAudio = false
): Record<string, any> {
  let opts: Record<string, any>;

  if (mode === 'performance') {
    opts = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
      sampleRate: { ideal: 48000 },
      googEchoCancellation: false,
      googAutoGainControl: false,
      googNoiseSuppression: false,
      googHighpassFilter: false,
    };
  } else if (ultraCleanAudio) {
    opts = {
      echoCancellation: userEchoCancellation,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 1 },
      sampleRate: { ideal: 48000 },
      googEchoCancellation: userEchoCancellation,
      googAutoGainControl: false,
      googNoiseSuppression: false,
      googHighpassFilter: false,
    };
  } else {
    opts = {
      echoCancellation: userEchoCancellation,
      noiseSuppression: userNoiseCancellation,
      autoGainControl: true,
    };
  }

  if (deviceId && deviceId !== 'default') {
    opts.deviceId = deviceId;
  }

  return opts;
}

/**
 * Transparent analog-style soft-clip safety curve (strictly linear 1:1 below -1.4 dBFS).
 */
export function createSoftClipCurve(samples = 2048): Float32Array {
  const curve = new Float32Array(samples);
  const knee = 0.88;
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

function createStudioImpulseBuffer(ctx: AudioContext, durationSec = 0.52, decay = 3.4): AudioBuffer {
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
      channelData[i] = lp * env * 0.42;
    }
  }
  return buffer;
}

/**
 * Zero-FFT Time-Domain Anti-Grain Expander Worklet.
 * Unlike STFT Wiener filters (which synthesize 375Hz musical-noise grain when stacked on WebRTC NS),
 * this processor tracks a smooth adaptive RMS noise floor in the time domain and gently expands
 * idle self-noise / hiss / electrical grain down by -22 dB between phrases with silky smooth envelopes
 * and zero phase distortion, zero latency, and negligible CPU cost.
 */
const ANTI_GRAIN_GATE_WORKLET_CODE = `
class ForumAntiGrainExpanderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = true;
    this.floorGain = 0.55;
    this.envRms = 0;
    this.noiseFloorRms = 0.0018;
    this.gain = 1.0;
    this.holdCounter = 0;
    this.warmupBlocks = 0;

    // 1-pole DC blocker state per channel (removes constant electrical DC offset / grain)
    this.dcPrevX = [0, 0];
    this.dcPrevY = [0, 0];

    this.port.onmessage = (ev) => {
      if (ev.data && typeof ev.data.enabled === 'boolean') {
        this.enabled = ev.data.enabled;
      }
      if (ev.data && typeof ev.data.floorGain === 'number') {
        this.floorGain = Math.max(0.25, Math.min(0.85, ev.data.floorGain));
      }
    };
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input[0] || !output || !output[0]) return true;

    const frames = input[0].length;
    if (!this.enabled) {
      for (let ch = 0; ch < output.length; ch++) {
        output[ch].set(input[ch] || input[0]);
      }
      return true;
    }

    // Measure block RMS on primary mic channel after DC removal
    let sumSq = 0;
    const ch0 = input[0];
    for (let i = 0; i < frames; i++) {
      const s = ch0[i];
      sumSq += s * s;
    }
    const blockRms = Math.sqrt(sumSq / Math.max(1, frames));

    // Smooth fast-attack / moderate-release envelope (~3ms per 128-sample block @ 44.1-48kHz)
    if (blockRms > this.envRms) {
      this.envRms = this.envRms * 0.55 + blockRms * 0.45;
    } else {
      this.envRms = this.envRms * 0.88 + blockRms * 0.12;
    }

    // Track stationary noise floor conservatively so quiet voices or laptop mics never lock the gate
    this.warmupBlocks++;
    if (this.warmupBlocks <= 20) {
      const clampedInit = Math.min(0.0035, Math.max(0.0004, blockRms));
      this.noiseFloorRms = this.noiseFloorRms * 0.85 + clampedInit * 0.15;
    } else if (blockRms < this.noiseFloorRms) {
      this.noiseFloorRms = this.noiseFloorRms * 0.88 + blockRms * 0.12;
    } else if (this.envRms < this.noiseFloorRms * 1.25) {
      this.noiseFloorRms = this.noiseFloorRms * 0.992 + Math.min(0.0045, blockRms) * 0.008;
    }
    if (this.noiseFloorRms < 0.0004) this.noiseFloorRms = 0.0004;

    // Open reliably even for soft voices, hold ~320ms across breaths, and keep a safe audible floor
    const openThresh = Math.max(0.0012, this.noiseFloorRms * 1.45);
    const floorGain = this.floorGain;

    let targetGain = floorGain;
    if (this.envRms >= openThresh) {
      targetGain = 1.0;
      this.holdCounter = 120; // ~320ms hold across syllables & breaths
    } else if (this.holdCounter > 0) {
      this.holdCounter--;
      targetGain = 1.0;
    } else if (this.envRms > this.noiseFloorRms * 1.05) {
      // Soft knee transition zone prevents abrupt noise pumping
      const t = (this.envRms - this.noiseFloorRms * 1.05) / Math.max(1e-5, openThresh - this.noiseFloorRms * 1.05);
      const clampedT = Math.max(0, Math.min(1, t));
      targetGain = floorGain + (1.0 - floorGain) * clampedT;
    }

    const startGain = this.gain;
    const coeff = targetGain > this.gain ? 0.36 : 0.065; // fast natural word onset, silky release
    this.gain = this.gain * (1 - coeff) + targetGain * coeff;
    const endGain = this.gain;
    const gainStep = (endGain - startGain) / Math.max(1, frames);

    const dcR = 0.996;
    for (let ch = 0; ch < output.length; ch++) {
      const src = input[ch] || ch0;
      const dst = output[ch];
      const idx = ch < 2 ? ch : 0;
      let px = this.dcPrevX[idx];
      let py = this.dcPrevY[idx];
      let g = startGain;
      for (let i = 0; i < frames; i++) {
        const rawX = src[i];
        const x = Number.isFinite(rawX) ? rawX : 0;
        let y = x - px + dcR * py;
        if (Math.abs(y) < 1e-12 || !Number.isFinite(y)) y = 0;
        px = Math.abs(x) < 1e-12 ? 0 : x;
        py = y;
        dst[i] = y * g;
        g += gainStep;
      }
      this.dcPrevX[idx] = px;
      this.dcPrevY[idx] = py;
    }

    return true;
  }
}

class ForumRecordingTapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = false;
    this.batchSize = 512;
    this.bufL = new Float32Array(this.batchSize);
    this.bufR = new Float32Array(this.batchSize);
    this.offset = 0;

    this.port.onmessage = (ev) => {
      if (ev.data && typeof ev.data.active === 'boolean') {
        this.active = ev.data.active;
        if (!this.active) {
          this.offset = 0;
        }
      }
    };
  }

  process(inputs) {
    if (!this.active) return true;
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const chL = input[0];
    const chR = input[1] || input[0];
    let idx = 0;

    while (idx < chL.length) {
      const copyLen = Math.min(chL.length - idx, this.batchSize - this.offset);
      this.bufL.set(chL.subarray(idx, idx + copyLen), this.offset);
      this.bufR.set(chR.subarray(idx, idx + copyLen), this.offset);
      this.offset += copyLen;
      idx += copyLen;

      if (this.offset >= this.batchSize) {
        const outL = this.bufL.slice(0);
        const outR = this.bufR.slice(0);
        this.port.postMessage([outL, outR], [outL.buffer, outR.buffer]);
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('forum-antigrain-expander', ForumAntiGrainExpanderProcessor);
registerProcessor('forum-recording-tap', ForumRecordingTapProcessor);
`;

const registeredWorkletContexts = new WeakSet<AudioContext>();
let cachedWorkletBlobUrl: string | null = null;

async function ensureAntiGrainWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) {
    return false;
  }
  if (registeredWorkletContexts.has(ctx)) {
    return true;
  }
  try {
    if (!cachedWorkletBlobUrl) {
      const blob = new Blob([ANTI_GRAIN_GATE_WORKLET_CODE], { type: 'application/javascript' });
      cachedWorkletBlobUrl = URL.createObjectURL(blob);
    }
    await ctx.audioWorklet.addModule(cachedWorkletBlobUrl);
    registeredWorkletContexts.add(ctx);
    return true;
  } catch (err) {
    console.warn('[AudioSmoothing] AudioWorklet expander unavailable:', err);
    return false;
  }
}

/**
 * Clean, zero-crackle Web Audio DSP Processor attached to LiveKit LocalAudioTrack.
 * - Speech modes: Native hardware WebRTC NS + Zero-FFT Anti-Grain RMS Expander + Highpass/De-Hiss Biquad.
 * - Live Performance mode: Completely bypasses speech worklets, waveshapers, and unused convolvers;
 *   runs lightweight native C++ Biquad EQ + generous peak headroom so mixers & instruments never crackle.
 * - External App/Tab Audio Bus: Uncompressed digital stereo path independent of device speaker volume.
 */
export class ForumAudioSmoothingProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = 'forum-audio-smoothing';
  processedTrack?: MediaStreamTrack;

  private mode: AudioSoundMode;
  private perfOptions: PerformanceAudioOptions;
  private noiseCancellationEnabled: boolean;
  private ultraCleanAudioEnabled: boolean;
  private audioCtx: AudioContext | null = null;
  private ownsAudioContext = false;

  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private gateWorkletNode: AudioWorkletNode | null = null;
  private speechBranchGain: GainNode | null = null;
  private directBranchGain: GainNode | null = null;

  // Ultra Clean Audio DSP & Neural Suppression Graph
  private ultraPreWorkletNode: AudioWorkletNode | null = null;
  private ultraPostWorkletNode: AudioWorkletNode | null = null;
  private ultraMonoSumNode: GainNode | null = null;
  private neuralDenoiser: NeuralDenoiserInstance | null = null;
  private ultraSpeechBranchGain: GainNode | null = null;
  private ultraCleanDirectBranchGain: GainNode | null = null;
  private ultraOutGainNode: GainNode | null = null;

  private inputGainNode: GainNode | null = null;
  private highPassNode: BiquadFilterNode | null = null;
  private mudCutNode: BiquadFilterNode | null = null;
  private mudCut2Node: BiquadFilterNode | null = null;
  private warmthShelfNode: BiquadFilterNode | null = null;
  private presenceNode: BiquadFilterNode | null = null;
  private deEsserNode: BiquadFilterNode | null = null;
  private airShelfNode: BiquadFilterNode | null = null;
  private hissTamerNode: BiquadFilterNode | null = null;

  private compressorNode: DynamicsCompressorNode | null = null;
  private compWetGainNode: GainNode | null = null;
  private dryGainNode: GainNode | null = null;
  private sumBusNode: GainNode | null = null;

  private reverbHighPassNode: BiquadFilterNode | null = null;
  private reverbLowPassNode: BiquadFilterNode | null = null;
  private convolverNode: ConvolverNode | null = null;
  private reverbSendGainNode: GainNode | null = null;
  private reverbConnected = false;

  private softClipNode: WaveShaperNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private speechOutGainNode: GainNode | null = null;
  private perfOutGainNode: GainNode | null = null;
  private masterOutBusNode: GainNode | null = null;
  private recordingTapNode: AudioWorkletNode | null = null;
  private recordingTapSinkNode: GainNode | null = null;
  private recordingListeners = new Set<
    (frame: { left: Float32Array; right: Float32Array; sampleRate: number }) => void
  >();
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
    initialNoiseCancellation = true,
    initialUltraCleanAudio = false
  ) {
    this.mode = initialMode;
    this.perfOptions = initialPerfOptions;
    this.noiseCancellationEnabled = initialNoiseCancellation;
    this.ultraCleanAudioEnabled = initialUltraCleanAudio;
  }

  addRecordingListener(
    listener: (frame: { left: Float32Array; right: Float32Array; sampleRate: number }) => void
  ): () => void {
    const wasEmpty = this.recordingListeners.size === 0;
    this.recordingListeners.add(listener);
    if (wasEmpty && this.masterOutBusNode && this.recordingTapNode && this.recordingTapSinkNode && this.audioCtx) {
      try {
        this.masterOutBusNode.connect(this.recordingTapNode);
        this.recordingTapNode.connect(this.recordingTapSinkNode);
        this.recordingTapSinkNode.connect(this.audioCtx.destination);
      } catch {}
    }
    try {
      this.recordingTapNode?.port.postMessage({ active: true });
    } catch {}
    return () => {
      this.recordingListeners.delete(listener);
      if (this.recordingListeners.size === 0) {
        try {
          this.recordingTapNode?.port.postMessage({ active: false });
        } catch {}
        try {
          if (this.masterOutBusNode && this.recordingTapNode) {
            this.masterOutBusNode.disconnect(this.recordingTapNode);
          }
        } catch {}
        try {
          this.recordingTapNode?.disconnect();
        } catch {}
        try {
          this.recordingTapSinkNode?.disconnect();
        } catch {}
      }
    };
  }

  hasLiveRecordingTap(): boolean {
    return Boolean(
      this.recordingTapNode &&
        this.masterOutBusNode &&
        this.audioCtx &&
        this.audioCtx.state !== 'closed'
    );
  }

  hasUltraNodesBuilt(): boolean {
    return Boolean(this.ultraPreWorkletNode && this.ultraPostWorkletNode);
  }

  private syncGateState() {
    const isPerf = this.mode === 'performance';
    const useUltra = this.ultraCleanAudioEnabled && Boolean(this.ultraPreWorkletNode);
    const useUltraNeuralSpeech = useUltra && !isPerf && Boolean(this.neuralDenoiser);
    const useUltraSurgicalOnly = useUltra && !useUltraNeuralSpeech;
    const useAntiGrainExpander = !useUltra && !isPerf && this.noiseCancellationEnabled && Boolean(this.gateWorkletNode);

    try {
      this.gateWorkletNode?.port.postMessage({
        enabled: useAntiGrainExpander,
        floorGain: this.mode === 'smooth' ? 0.38 : 0.58,
      });
    } catch {}
    try {
      this.ultraPreWorkletNode?.port.postMessage({ enabled: useUltra, isMusicMode: isPerf });
    } catch {}
    try {
      this.ultraPostWorkletNode?.port.postMessage({
        enabled: useUltra && Boolean(this.ultraPostWorkletNode),
        isMusicMode: isPerf,
        enableGate: !isPerf,
      });
    } catch {}

    if (this.audioCtx && this.speechBranchGain && this.directBranchGain) {
      const now = this.audioCtx.currentTime;
      this.speechBranchGain.gain.setTargetAtTime(useAntiGrainExpander ? 1 : 0, now, 0.015);
      this.directBranchGain.gain.setTargetAtTime(useUltra || useAntiGrainExpander ? 0 : 1, now, 0.015);
      if (this.ultraSpeechBranchGain) {
        this.ultraSpeechBranchGain.gain.setTargetAtTime(useUltraNeuralSpeech ? 1 : 0, now, 0.015);
      }
      if (this.ultraCleanDirectBranchGain) {
        this.ultraCleanDirectBranchGain.gain.setTargetAtTime(useUltraSurgicalOnly ? 1 : 0, now, 0.015);
      }
    }
  }

  private syncReverbConnection(shouldEnable: boolean) {
    if (!this.sumBusNode || !this.reverbHighPassNode) return;
    if (shouldEnable && !this.reverbConnected) {
      try {
        this.sumBusNode.connect(this.reverbHighPassNode);
        this.reverbConnected = true;
      } catch {}
    } else if (!shouldEnable && this.reverbConnected) {
      try {
        this.sumBusNode.disconnect(this.reverbHighPassNode);
      } catch {}
      this.reverbConnected = false;
    }
  }

  private applyPresetParameters() {
    this.syncGateState();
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
      !this.hissTamerNode ||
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
    const isPerf = this.mode === 'performance';
    const useUltraPost = this.ultraCleanAudioEnabled && Boolean(this.ultraPostWorkletNode);

    if (this.speechOutGainNode && this.perfOutGainNode) {
      if (useUltraPost && this.ultraOutGainNode) {
        this.speechOutGainNode.gain.setTargetAtTime(0.0, now, 0.02);
        this.perfOutGainNode.gain.setTargetAtTime(0.0, now, 0.02);
        this.ultraOutGainNode.gain.setTargetAtTime(1.0, now, 0.02);
      } else {
        if (this.ultraOutGainNode) {
          this.ultraOutGainNode.gain.setTargetAtTime(0.0, now, 0.02);
        }
        // In Live Performance mode, bypass WaveShaper completely so instruments & mixers stay crystal clean
        this.speechOutGainNode.gain.setTargetAtTime(isPerf ? 0.0 : 1.0, now, 0.02);
        this.perfOutGainNode.gain.setTargetAtTime(isPerf ? 1.0 : 0.0, now, 0.02);
      }
    }

    if (this.mode === 'performance') {
      const p = this.perfOptions;
      const isPure = p.profile === 'pure_direct';
      const isMixer = p.profile === 'mixer_clear';

      // -2 dB digital headroom trim in mixer mode keeps multi-mic hardware sums out of WebRTC Opus clipping
      const headroomTrim = isMixer ? 0.79 : 1.0;
      this.inputGainNode.gain.setTargetAtTime(p.inputGain * headroomTrim, now, 0.03);
      this.highPassNode.frequency.setTargetAtTime(
        isPure ? 18 : isMixer ? 80 : p.profile === 'vocal_acoustic' ? 68 : 42,
        now,
        0.03
      );
      this.highPassNode.Q.setTargetAtTime(0.707, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(isMixer ? 235 : 270, now, 0.03);
      this.mudCutNode.Q.setTargetAtTime(isMixer ? 0.95 : 1.15, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(
        isPure ? 0 : isMixer ? -3.2 : p.profile === 'instrument_band' ? -2.2 : -1.6,
        now,
        0.03
      );

      this.mudCut2Node.frequency.setTargetAtTime(460, now, 0.03);
      this.mudCut2Node.Q.setTargetAtTime(1.05, now, 0.03);
      this.mudCut2Node.gain.setTargetAtTime(isMixer ? -2.0 : 0, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(isMixer ? 140 : 175, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(isPure ? 0 : p.warmthDb, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(3200, now, 0.03);
      this.presenceNode.Q.setTargetAtTime(isMixer ? 0.75 : 0.85, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(
        isPure ? 0 : isMixer ? 1.2 : p.profile === 'vocal_acoustic' ? 1.4 : 1.0,
        now,
        0.03
      );

      this.deEsserNode.frequency.setTargetAtTime(6600, now, 0.03);
      this.deEsserNode.Q.setTargetAtTime(1.8, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(0, now, 0.03);

      this.airShelfNode.frequency.setTargetAtTime(11000, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(isPure ? 0 : p.brillianceDb, now, 0.03);

      // Keep full 20kHz bandwidth wide open in Live Performance
      this.hissTamerNode.frequency.setTargetAtTime(20000, now, 0.03);
      this.hissTamerNode.Q.setTargetAtTime(0.5, now, 0.03);

      const compMix = isPure ? 0 : Math.max(0, Math.min(1, p.compressionMix));
      this.compressorNode.threshold.setTargetAtTime(-16, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(30, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(1.6, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.025, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.45, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(1 - compMix * 0.65, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(compMix * 0.65, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.0, now, 0.03);

      const useAmbience = !isPure && !isMixer && p.roomAmbience > 0.01;
      this.syncReverbConnection(useAmbience);
      this.reverbSendGainNode.gain.setTargetAtTime(useAmbience ? p.roomAmbience : 0, now, 0.03);

      // Ultra-transparent peak guard: soft threshold -0.5dB, gentle 1.8:1 ratio -> zero pumping/crackling
      this.limiterNode.threshold.setTargetAtTime(-0.5, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(20, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(1.8, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.015, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.4, now, 0.02);
    } else if (this.mode === 'smooth') {
      // Smooth studio speech with gentle hiss/grain taming above 9.8kHz & natural warmth
      this.syncReverbConnection(false);
      this.inputGainNode.gain.setTargetAtTime(1.0, now, 0.03);

      this.highPassNode.frequency.setTargetAtTime(95, now, 0.03);
      this.highPassNode.Q.setTargetAtTime(0.7, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(280, now, 0.03);
      this.mudCutNode.Q.setTargetAtTime(1.15, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(-1.8, now, 0.03);

      this.mudCut2Node.gain.setTargetAtTime(0, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(195, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(0.8, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(2950, now, 0.03);
      this.presenceNode.Q.setTargetAtTime(0.85, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(1.0, now, 0.03);

      this.deEsserNode.frequency.setTargetAtTime(6400, now, 0.03);
      this.deEsserNode.Q.setTargetAtTime(1.8, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(-1.8, now, 0.03);

      // Trim ultrasonic mic grain/hiss cleanly (keep crisp 13.5kHz broadcast air when GTCRN is active)
      this.airShelfNode.frequency.setTargetAtTime(this.ultraCleanAudioEnabled ? 11200 : 8800, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(this.ultraCleanAudioEnabled ? -0.6 : -3.0, now, 0.03);
      this.hissTamerNode.frequency.setTargetAtTime(this.ultraCleanAudioEnabled ? 13800 : 9800, now, 0.03);
      this.hissTamerNode.Q.setTargetAtTime(0.55, now, 0.03);

      this.compressorNode.threshold.setTargetAtTime(-17, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(24, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(1.8, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.014, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.24, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(0.6, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(0.4, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.0, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(0, now, 0.03);

      this.limiterNode.threshold.setTargetAtTime(-1.2, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(10, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(4.0, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.008, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.18, now, 0.02);
    } else {
      // Standard mode: clean anti-grain RMS floor + hum highpass + high-frequency grain rolloff
      this.syncReverbConnection(false);
      this.inputGainNode.gain.setTargetAtTime(1.0, now, 0.03);

      this.highPassNode.frequency.setTargetAtTime(this.ultraCleanAudioEnabled ? 76 : 92, now, 0.03);
      this.highPassNode.Q.setTargetAtTime(0.7, now, 0.03);

      this.mudCutNode.frequency.setTargetAtTime(270, now, 0.03);
      this.mudCutNode.gain.setTargetAtTime(this.ultraCleanAudioEnabled ? -1.4 : -1.0, now, 0.03);
      this.mudCut2Node.gain.setTargetAtTime(0, now, 0.03);

      this.warmthShelfNode.frequency.setTargetAtTime(195, now, 0.03);
      this.warmthShelfNode.gain.setTargetAtTime(this.ultraCleanAudioEnabled ? 0.6 : 0.4, now, 0.03);

      this.presenceNode.frequency.setTargetAtTime(2950, now, 0.03);
      this.presenceNode.gain.setTargetAtTime(this.ultraCleanAudioEnabled ? 1.1 : 0.7, now, 0.03);

      this.deEsserNode.frequency.setTargetAtTime(6400, now, 0.03);
      this.deEsserNode.gain.setTargetAtTime(-1.8, now, 0.03);

      this.airShelfNode.frequency.setTargetAtTime(this.ultraCleanAudioEnabled ? 11200 : 9200, now, 0.03);
      this.airShelfNode.gain.setTargetAtTime(this.ultraCleanAudioEnabled ? -0.6 : -2.6, now, 0.03);
      this.hissTamerNode.frequency.setTargetAtTime(this.ultraCleanAudioEnabled ? 13800 : 10500, now, 0.03);
      this.hissTamerNode.Q.setTargetAtTime(0.5, now, 0.03);

      this.compressorNode.threshold.setTargetAtTime(-18, now, 0.03);
      this.compressorNode.knee.setTargetAtTime(24, now, 0.03);
      this.compressorNode.ratio.setTargetAtTime(1.7, now, 0.03);
      this.compressorNode.attack.setTargetAtTime(0.014, now, 0.03);
      this.compressorNode.release.setTargetAtTime(0.24, now, 0.03);

      this.dryGainNode.gain.setTargetAtTime(0.65, now, 0.03);
      this.compWetGainNode.gain.setTargetAtTime(0.35, now, 0.03);
      this.sumBusNode.gain.setTargetAtTime(1.0, now, 0.03);
      this.reverbSendGainNode.gain.setTargetAtTime(0, now, 0.03);

      this.limiterNode.threshold.setTargetAtTime(-1.2, now, 0.02);
      this.limiterNode.knee.setTargetAtTime(10, now, 0.02);
      this.limiterNode.ratio.setTargetAtTime(4.0, now, 0.02);
      this.limiterNode.attack.setTargetAtTime(0.008, now, 0.02);
      this.limiterNode.release.setTargetAtTime(0.18, now, 0.02);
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
    this.syncGateState();
  }

  setUltraCleanAudio(enabled: boolean) {
    this.ultraCleanAudioEnabled = enabled;
    this.applyPresetParameters();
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
      // Request native 48kHz when Ultra Clean Audio is active so GTCRN/RNNoise match hardware rate cleanly
      try {
        this.audioCtx = new AudioCtx(
          this.ultraCleanAudioEnabled
            ? { sampleRate: 48000, latencyHint: 'playback' }
            : { latencyHint: 'playback' }
        );
      } catch {
        try {
          this.audioCtx = new AudioCtx({ latencyHint: 'playback' });
        } catch {
          this.audioCtx = new AudioCtx();
        }
      }
      this.ownsAudioContext = true;
    }

    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume().catch(() => {});
    }

    const ctx = this.audioCtx;
    const workletReady = await ensureAntiGrainWorkletLoaded(ctx);

    let ultraWorkletsReady = false;
    let neuralDenoiser: NeuralDenoiserInstance | null = null;
    if (this.ultraCleanAudioEnabled) {
      ultraWorkletsReady = await ensureUltraCleanWorkletsLoaded(ctx);
      // Only instantiate neural speech denoiser inside Speech modes (never gate/crush live musical sustain)
      if (this.mode !== 'performance') {
        neuralDenoiser = await createNeuralDenoiserNode(ctx, 1);
      }
    }

    const source = ctx.createMediaStreamSource(new MediaStream([opts.track]));
    let workletNode: AudioWorkletNode | null = null;
    if (workletReady && !this.ultraCleanAudioEnabled) {
      try {
        workletNode = new AudioWorkletNode(ctx, 'forum-antigrain-expander', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
        });
      } catch (err) {
        console.warn('[AudioSmoothing] AudioWorklet expander unavailable:', err);
        workletNode = null;
      }
    }

    let ultraPreNode: AudioWorkletNode | null = null;
    let ultraPostNode: AudioWorkletNode | null = null;
    if (ultraWorkletsReady) {
      try {
        ultraPreNode = new AudioWorkletNode(ctx, 'forum-ultra-clean-pre', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'max',
        });
        ultraPostNode = new AudioWorkletNode(ctx, 'forum-ultra-clean-post', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'max',
        });
      } catch (err) {
        console.warn('[UltraCleanAudio] Could not instantiate ultra clean worklet:', err);
        ultraPreNode = null;
        ultraPostNode = null;
      }
    }

    const micGateGain = ctx.createGain();
    micGateGain.gain.value = this.mixWithMic ? 1.0 : 0.0;

    const speechBranch = ctx.createGain();
    const directBranch = ctx.createGain();
    const ultraSpeechBranch = ctx.createGain();
    const ultraCleanDirectBranch = ctx.createGain();

    // Mono summing bus before GTCRN/RNNoise fixes single-sided left-only XLR mixer channels cleanly
    const ultraMonoSum = ctx.createGain();
    ultraMonoSum.channelCount = 1;
    ultraMonoSum.channelCountMode = 'explicit';
    ultraMonoSum.channelInterpretation = 'speakers';

    const inputGain = ctx.createGain();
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

    const hissTamer = ctx.createBiquadFilter();
    hissTamer.type = 'lowpass';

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
    convolver.buffer = createStudioImpulseBuffer(ctx, 0.52, 3.4);

    const reverbSend = ctx.createGain();
    const softClip = ctx.createWaveShaper();
    softClip.curve = createSoftClipCurve();
    softClip.oversample = 'none';

    const limiter = ctx.createDynamicsCompressor();
    const speechOutGain = ctx.createGain();
    const perfOutGain = ctx.createGain();
    const ultraOutGain = ctx.createGain();
    ultraOutGain.gain.value = 0.0;

    const masterOutBus = ctx.createGain();
    masterOutBus.gain.value = 1.0;
    masterOutBus.channelCount = 2;
    masterOutBus.channelCountMode = 'explicit';
    masterOutBus.channelInterpretation = 'speakers';

    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2;
    dest.channelCountMode = 'explicit';
    dest.channelInterpretation = 'speakers';

    masterOutBus.connect(dest);

    let recordingTapNode: AudioWorkletNode | null = null;
    let recordingTapSink: GainNode | null = null;
    if (workletReady) {
      try {
        recordingTapNode = new AudioWorkletNode(ctx, 'forum-recording-tap', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
        });
        recordingTapSink = ctx.createGain();
        recordingTapSink.gain.value = 0;
        const activeRate = ctx.sampleRate || 48000;
        recordingTapNode.port.onmessage = (ev) => {
          if (this.recordingListeners.size === 0) return;
          const payload = ev.data;
          if (!Array.isArray(payload) || payload.length < 2) return;
          const left = payload[0] as Float32Array;
          const right = payload[1] as Float32Array;
          this.recordingListeners.forEach((cb) => {
            try {
              cb({ left, right, sampleRate: activeRate });
            } catch {}
          });
        };
        recordingTapNode.port.postMessage({ active: this.recordingListeners.size > 0 });
        if (this.recordingListeners.size > 0) {
          masterOutBus.connect(recordingTapNode);
          recordingTapNode.connect(recordingTapSink);
          recordingTapSink.connect(ctx.destination);
        }
      } catch {
        recordingTapNode = null;
        recordingTapSink = null;
      }
    }

    // Dedicated External App/Tab Audio Bus (uncompressed digital stereo, bypasses speech gates/EQ completely)
    const externalGain = ctx.createGain();
    externalGain.gain.value = this.externalGain;

    const extLimiter = ctx.createDynamicsCompressor();
    extLimiter.threshold.value = -0.5;
    extLimiter.knee.value = 18;
    extLimiter.ratio.value = 2.0;
    extLimiter.attack.value = 0.01;
    extLimiter.release.value = 0.35;

    externalGain.connect(extLimiter);
    extLimiter.connect(masterOutBus);

    // Parallel Switchable Pre-Stage:
    //  1) Direct Path (Live Performance / Raw)
    //  2) Zero-Grain RMS Expander (Standard/Smooth Speech)
    //  3) Ultra Clean Audio: Pre-Cleaner -> Neural Speech Denoiser OR Surgical Direct
    source.connect(micGateGain);
    micGateGain.connect(directBranch);
    directBranch.connect(inputGain);

    if (workletNode) {
      micGateGain.connect(workletNode);
      workletNode.connect(speechBranch);
      speechBranch.connect(inputGain);
    }

    if (ultraPreNode) {
      micGateGain.connect(ultraPreNode);
      ultraPreNode.connect(ultraCleanDirectBranch);
      ultraCleanDirectBranch.connect(inputGain);

      if (neuralDenoiser) {
        ultraPreNode.connect(ultraMonoSum);
        ultraMonoSum.connect(neuralDenoiser.node);
        neuralDenoiser.node.connect(ultraSpeechBranch);
        ultraSpeechBranch.connect(inputGain);
      }
    }

    inputGain.connect(highPass);
    highPass.connect(mudCut);
    mudCut.connect(mudCut2);
    mudCut2.connect(warmth);
    warmth.connect(presence);
    presence.connect(deEsser);
    deEsser.connect(airShelf);
    airShelf.connect(hissTamer);

    // Parallel Compression Split -> Sum Bus
    hissTamer.connect(dryGain);
    dryGain.connect(sumBus);

    hissTamer.connect(compressor);
    compressor.connect(compWet);
    compWet.connect(sumBus);

    // Convolver chain wired internally; only connected to sumBus when roomAmbience > 0.01
    reverbHP.connect(reverbLP);
    reverbLP.connect(convolver);
    convolver.connect(reverbSend);
    reverbSend.connect(limiter);

    // Normal Speech/Perf Output
    sumBus.connect(limiter);
    limiter.connect(softClip);
    softClip.connect(speechOutGain);
    speechOutGain.connect(masterOutBus);

    limiter.connect(perfOutGain);
    perfOutGain.connect(masterOutBus);

    // Ultra Clean Lookahead Output (Pre-Open Gate + RMS Auto-Leveler + 6ms Lookahead Peak Limiter)
    if (ultraPostNode) {
      sumBus.connect(ultraPostNode);
      ultraPostNode.connect(ultraOutGain);
      ultraOutGain.connect(masterOutBus);
    }

    this.sourceNode = source;
    this.micGateGainNode = micGateGain;
    this.gateWorkletNode = workletNode;
    this.speechBranchGain = speechBranch;
    this.directBranchGain = directBranch;
    this.ultraPreWorkletNode = ultraPreNode;
    this.ultraPostWorkletNode = ultraPostNode;
    this.ultraMonoSumNode = ultraMonoSum;
    this.neuralDenoiser = neuralDenoiser;
    this.ultraSpeechBranchGain = ultraSpeechBranch;
    this.ultraCleanDirectBranchGain = ultraCleanDirectBranch;
    this.ultraOutGainNode = ultraOutGain;

    this.inputGainNode = inputGain;
    this.highPassNode = highPass;
    this.mudCutNode = mudCut;
    this.mudCut2Node = mudCut2;
    this.warmthShelfNode = warmth;
    this.presenceNode = presence;
    this.deEsserNode = deEsser;
    this.airShelfNode = airShelf;
    this.hissTamerNode = hissTamer;
    this.compressorNode = compressor;
    this.compWetGainNode = compWet;
    this.dryGainNode = dryGain;
    this.sumBusNode = sumBus;
    this.reverbHighPassNode = reverbHP;
    this.reverbLowPassNode = reverbLP;
    this.convolverNode = convolver;
    this.reverbSendGainNode = reverbSend;
    this.reverbConnected = false;
    this.softClipNode = softClip;
    this.limiterNode = limiter;
    this.speechOutGainNode = speechOutGain;
    this.perfOutGainNode = perfOutGain;
    this.masterOutBusNode = masterOutBus;
    this.recordingTapNode = recordingTapNode;
    this.recordingTapSinkNode = recordingTapSink;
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
    try {
      this.neuralDenoiser?.destroy();
    } catch {}
    this.neuralDenoiser = null;

    if (this.recordingTapNode) {
      try {
        this.recordingTapNode.port.onmessage = null;
        this.recordingTapNode.port.postMessage({ active: false });
      } catch {}
    }

    const nodes: Array<{ disconnect: () => void } | null> = [
      this.sourceNode,
      this.micGateGainNode,
      this.gateWorkletNode,
      this.speechBranchGain,
      this.directBranchGain,
      this.ultraPreWorkletNode,
      this.ultraPostWorkletNode,
      this.ultraMonoSumNode,
      this.ultraSpeechBranchGain,
      this.ultraCleanDirectBranchGain,
      this.ultraOutGainNode,
      this.inputGainNode,
      this.highPassNode,
      this.mudCutNode,
      this.mudCut2Node,
      this.warmthShelfNode,
      this.presenceNode,
      this.deEsserNode,
      this.airShelfNode,
      this.hissTamerNode,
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
      this.masterOutBusNode,
      this.recordingTapNode,
      this.recordingTapSinkNode,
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
    this.gateWorkletNode = null;
    this.speechBranchGain = null;
    this.directBranchGain = null;
    this.ultraPreWorkletNode = null;
    this.ultraPostWorkletNode = null;
    this.ultraMonoSumNode = null;
    this.ultraSpeechBranchGain = null;
    this.ultraCleanDirectBranchGain = null;
    this.ultraOutGainNode = null;
    this.inputGainNode = null;
    this.highPassNode = null;
    this.mudCutNode = null;
    this.mudCut2Node = null;
    this.warmthShelfNode = null;
    this.presenceNode = null;
    this.deEsserNode = null;
    this.airShelfNode = null;
    this.hissTamerNode = null;
    this.compressorNode = null;
    this.compWetGainNode = null;
    this.dryGainNode = null;
    this.sumBusNode = null;
    this.reverbHighPassNode = null;
    this.reverbLowPassNode = null;
    this.convolverNode = null;
    this.reverbSendGainNode = null;
    this.reverbConnected = false;
    this.softClipNode = null;
    this.limiterNode = null;
    this.speechOutGainNode = null;
    this.perfOutGainNode = null;
    this.masterOutBusNode = null;
    this.recordingTapNode = null;
    this.recordingTapSinkNode = null;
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
