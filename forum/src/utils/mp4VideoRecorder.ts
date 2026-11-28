import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

export const MP4_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4;codecs=avc1.4d401f,mp4a.40.2',
  'video/mp4;codecs=h264,aac',
  'video/mp4;codecs=avc1.42E01E,opus',
  'video/mp4;codecs=avc1,opus',
  'video/mp4;codecs=vp9,opus',
  'video/mp4',
] as const;

export function pickSupportedMp4Mime(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  for (const mime of MP4_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {}
  }
  return null;
}

const MP4_AUDIO_WORKLET_CODE = `
class ForumMp4AudioCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufSize = 2048;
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
registerProcessor('forum-mp4-audio-capture', ForumMp4AudioCaptureProcessor);
`;

const registeredMp4WorkletContexts = new WeakSet<AudioContext>();
let cachedMp4WorkletUrl: string | null = null;

async function ensureMp4AudioWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) return false;
  if (registeredMp4WorkletContexts.has(ctx)) return true;
  try {
    if (!cachedMp4WorkletUrl) {
      const blob = new Blob([MP4_AUDIO_WORKLET_CODE], { type: 'application/javascript' });
      cachedMp4WorkletUrl = URL.createObjectURL(blob);
    }
    await ctx.audioWorklet.addModule(cachedMp4WorkletUrl);
    registeredMp4WorkletContexts.add(ctx);
    return true;
  } catch {
    return false;
  }
}

class ContinuousStereoResampler {
  private prevL = 0;
  private prevR = 0;
  private phase = 0;
  private initialized = false;

  resample(
    inL: Float32Array,
    inR: Float32Array,
    srcRate: number,
    dstRate: number
  ): { left: Float32Array; right: Float32Array } {
    if (srcRate === dstRate || srcRate <= 0 || dstRate <= 0) {
      const outL = new Float32Array(inL.length);
      const outR = new Float32Array(inR.length);
      outL.set(inL);
      outR.set(inR);
      return { left: outL, right: outR };
    }

    const ratio = srcRate / dstRate;
    const len = inL.length;
    if (len === 0) {
      return { left: new Float32Array(0), right: new Float32Array(0) };
    }
    if (!this.initialized) {
      this.prevL = inL[0] ?? 0;
      this.prevR = inR[0] ?? 0;
      this.initialized = true;
    }

    const estimated = Math.ceil(len / ratio) + 4;
    const tmpL = new Float32Array(estimated);
    const tmpR = new Float32Array(estimated);
    let outIdx = 0;
    let pos = this.phase;

    while (pos < len) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const aL = idx < 0 ? this.prevL : inL[idx];
      const bL = idx + 1 < len ? inL[idx + 1] : inL[len - 1];
      const aR = idx < 0 ? this.prevR : inR[idx];
      const bR = idx + 1 < len ? inR[idx + 1] : inR[len - 1];
      tmpL[outIdx] = Math.max(-1, Math.min(1, aL + (bL - aL) * frac));
      tmpR[outIdx] = Math.max(-1, Math.min(1, aR + (bR - aR) * frac));
      outIdx++;
      pos += ratio;
    }

    this.phase = pos - len;
    this.prevL = inL[len - 1];
    this.prevR = inR[len - 1];

    return {
      left: tmpL.subarray(0, outIdx),
      right: tmpR.subarray(0, outIdx),
    };
  }
}

export interface Mp4RecorderOptions {
  stream: MediaStream;
  sourceCanvas?: HTMLCanvasElement | null;
  fps?: number;
  videoBitsPerSecond?: number;
  audioBitsPerSecond?: number;
}

export class Mp4VideoRecorder {
  private mode: 'native' | 'webcodecs' | null = null;

  // Native MediaRecorder fallback state
  private mediaRecorder: MediaRecorder | null = null;
  private nativeChunks: Blob[] = [];
  private nativeMime = 'video/mp4';

  // Primary WebCodecs + mp4-muxer (fastStart progressive MP4 with seek table & exact duration)
  private muxer: Muxer<ArrayBufferTarget> | null = null;
  private videoEncoder: VideoEncoder | null = null;
  private audioEncoder: AudioEncoder | null = null;
  private frameWorker: Worker | null = null;
  private frameWorkerUrl: string | null = null;
  private frameInterval: ReturnType<typeof setInterval> | null = null;
  private previewVideoEl: HTMLVideoElement | null = null;
  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;
  private audioCtx: AudioContext | null = null;
  private audioSource: MediaStreamAudioSourceNode | null = null;
  private audioWorkletNode: AudioWorkletNode | null = null;
  private audioProcessor: ScriptProcessorNode | null = null;
  private audioMuteSink: GainNode | null = null;
  private resampler: ContinuousStereoResampler | null = null;
  private audioChannels = 2;
  private startPerfMs = 0;
  private pausedAtPerfMs = 0;
  private totalPausedMs = 0;
  private frameCount = 0;
  private lastVideoTimestampUs = -1;
  private audioFramesWritten = 0;
  private audioSourceSampleRate = 48000;
  private audioEncodeSampleRate = 48000;
  private isPaused = false;
  private isStopping = false;
  private isFinalized = false;

  get state(): 'inactive' | 'recording' | 'paused' {
    if (this.mode === 'native' && this.mediaRecorder) {
      return this.mediaRecorder.state;
    }
    if (this.mode === 'webcodecs') {
      if (this.isStopping || this.isFinalized) return 'inactive';
      return this.isPaused ? 'paused' : 'recording';
    }
    return 'inactive';
  }

  async start(options: Mp4RecorderOptions): Promise<void> {
    this.cleanup();

    const {
      stream,
      sourceCanvas,
      fps = 30,
      videoBitsPerSecond = 3_500_000,
      audioBitsPerSecond = 192_000,
    } = options;

    // Prefer WebCodecs + mp4-muxer first because it writes a progressive MP4
    // with `moov` at the front (`fastStart: 'in-memory'`), full `mvhd` duration,
    // and keyframe seek tables (`stss`/`stco`) so VLC & players show length and fast-forward cleanly.
    const startedWebCodecs = await this.tryStartWebCodecs({
      stream,
      sourceCanvas,
      fps,
      videoBitsPerSecond,
      audioBitsPerSecond,
    });

    if (startedWebCodecs) {
      return;
    }

    // Fallback to native MediaRecorder MP4 (e.g., Safari/Firefox where WebCodecs H.264 is unavailable)
    const nativeMime = pickSupportedMp4Mime();
    if (nativeMime) {
      this.mode = 'native';
      this.nativeMime = nativeMime;
      this.nativeChunks = [];
      const recorder = new MediaRecorder(stream, {
        mimeType: nativeMime,
        videoBitsPerSecond,
        audioBitsPerSecond,
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.nativeChunks.push(ev.data);
        }
      };
      this.mediaRecorder = recorder;
      recorder.start(500);
      return;
    }

    throw new Error('MP4 recording is not supported in this browser. Please use Chrome, Edge, or Safari.');
  }

  private async tryStartWebCodecs(options: Required<Omit<Mp4RecorderOptions, 'sourceCanvas'>> & {
    sourceCanvas?: HTMLCanvasElement | null;
  }): Promise<boolean> {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      return false;
    }

    const { stream, sourceCanvas, fps, videoBitsPerSecond, audioBitsPerSecond } = options;

    let videoW = sourceCanvas?.width || 1280;
    let videoH = sourceCanvas?.height || 720;
    let videoEl: HTMLVideoElement | null = null;

    if (!sourceCanvas) {
      const vTrack = stream.getVideoTracks()[0];
      const settings = vTrack?.getSettings?.();
      if (settings?.width && settings?.height) {
        videoW = settings.width;
        videoH = settings.height;
      }
      videoEl = document.createElement('video');
      videoEl.setAttribute('data-recorder-ignore', 'true');
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.autoplay = true;
      videoEl.srcObject = stream;
      try {
        await videoEl.play();
      } catch {}
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        videoW = videoEl.videoWidth;
        videoH = videoEl.videoHeight;
      }
      this.previewVideoEl = videoEl;
    }

    // H.264 requires even width/height
    const encW = Math.max(2, videoW & ~1);
    const encH = Math.max(2, videoH & ~1);

    const videoCodecCandidates: Array<{ webcodec: string; muxerCodec: 'avc' | 'vp9' | 'av1' }> = [
      { webcodec: 'avc1.42001f', muxerCodec: 'avc' },
      { webcodec: 'avc1.42001e', muxerCodec: 'avc' },
      { webcodec: 'avc1.4d001f', muxerCodec: 'avc' },
      { webcodec: 'avc1.64001f', muxerCodec: 'avc' },
      { webcodec: 'vp09.00.10.08', muxerCodec: 'vp9' },
      { webcodec: 'av01.0.04M.08', muxerCodec: 'av1' },
    ];

    let chosenVideo: { webcodec: string; muxerCodec: 'avc' | 'vp9' | 'av1' } | null = null;
    for (const c of videoCodecCandidates) {
      try {
        const res = await VideoEncoder.isConfigSupported({
          codec: c.webcodec,
          width: encW,
          height: encH,
          bitrate: videoBitsPerSecond,
          framerate: fps,
        });
        if (res.supported) {
          chosenVideo = c;
          break;
        }
      } catch {}
    }

    if (!chosenVideo) {
      if (this.previewVideoEl) {
        try {
          this.previewVideoEl.srcObject = null;
        } catch {}
        this.previewVideoEl = null;
      }
      return false;
    }

    const hasAudio = stream.getAudioTracks().some((t) => t.readyState === 'live');
    let chosenAudio: { webcodec: string; muxerCodec: 'aac' | 'opus'; sampleRate: number; channels: number } | null = null;

    if (hasAudio && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        let ctx: AudioContext;
        try {
          ctx = new AudioCtx({ sampleRate: 48000, latencyHint: 'playback' });
        } catch {
          ctx = new AudioCtx({ latencyHint: 'playback' });
        }
        this.audioCtx = ctx;
        const hwRate = ctx.sampleRate || 48000;
        this.audioSourceSampleRate = hwRate;

        const rateCandidates = Array.from(new Set([hwRate, 48000, 44100]));
        const channelCandidates = [2, 1];
        const audioCandidates: Array<{ webcodec: string; muxerCodec: 'aac' | 'opus'; rates: number[] }> = [
          { webcodec: 'mp4a.40.2', muxerCodec: 'aac', rates: rateCandidates },
          { webcodec: 'opus', muxerCodec: 'opus', rates: [48000, hwRate] },
        ];

        outer: for (const channels of channelCandidates) {
          for (const ac of audioCandidates) {
            for (const sr of ac.rates) {
              try {
                const res = await AudioEncoder.isConfigSupported({
                  codec: ac.webcodec,
                  numberOfChannels: channels,
                  sampleRate: sr,
                  bitrate: audioBitsPerSecond,
                });
                if (res.supported) {
                  chosenAudio = {
                    webcodec: ac.webcodec,
                    muxerCodec: ac.muxerCodec,
                    sampleRate: sr,
                    channels,
                  };
                  break outer;
                }
              } catch {}
            }
          }
        }

        if (chosenAudio) {
          this.audioEncodeSampleRate = chosenAudio.sampleRate;
          this.audioChannels = chosenAudio.channels;
          this.resampler = new ContinuousStereoResampler();
        } else {
          try {
            await ctx.close();
          } catch {}
          this.audioCtx = null;
        }
      }
    }

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: chosenVideo.muxerCodec,
        width: encW,
        height: encH,
        frameRate: fps,
      },
      ...(chosenAudio
        ? {
            audio: {
              codec: chosenAudio.muxerCodec,
              numberOfChannels: chosenAudio.channels,
              sampleRate: chosenAudio.sampleRate,
            },
          }
        : {}),
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    this.muxer = muxer;

    try {
      const videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          if (!this.isFinalized) {
            muxer.addVideoChunk(chunk, meta);
          }
        },
        error: (err) => {
          console.warn('[Mp4VideoRecorder] VideoEncoder notice:', err);
        },
      });
      videoEncoder.configure({
        codec: chosenVideo.webcodec,
        width: encW,
        height: encH,
        bitrate: videoBitsPerSecond,
        framerate: fps,
      });
      this.videoEncoder = videoEncoder;
    } catch {
      this.cleanup();
      return false;
    }

    if (chosenAudio && this.audioCtx) {
      try {
        const audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            if (!this.isFinalized) {
              muxer.addAudioChunk(chunk, meta);
            }
          },
          error: (err) => {
            console.warn('[Mp4VideoRecorder] AudioEncoder notice:', err);
          },
        });
        audioEncoder.configure({
          codec: chosenAudio.webcodec,
          numberOfChannels: chosenAudio.channels,
          sampleRate: chosenAudio.sampleRate,
          bitrate: audioBitsPerSecond,
        });
        this.audioEncoder = audioEncoder;

        const audioOnlyStream = new MediaStream(stream.getAudioTracks());
        const src = this.audioCtx.createMediaStreamSource(audioOnlyStream);
        const sink = this.audioCtx.createGain();
        sink.gain.value = 0;

        this.audioFramesWritten = 0;
        const encodeStereoChunk = (rawL: Float32Array, rawR: Float32Array) => {
          if (this.isPaused || this.isStopping || this.isFinalized || !this.audioEncoder) return;
          if (this.audioEncoder.state !== 'configured') return;
          const resampler = this.resampler || new ContinuousStereoResampler();
          this.resampler = resampler;
          const { left, right } = resampler.resample(
            rawL,
            rawR,
            this.audioSourceSampleRate,
            this.audioEncodeSampleRate
          );
          const frames = left.length;
          if (frames === 0) return;

          const timestampUs = Math.round((this.audioFramesWritten / this.audioEncodeSampleRate) * 1_000_000);
          this.audioFramesWritten += frames;

          try {
            if (this.audioChannels === 2) {
              const planar = new Float32Array(frames * 2);
              planar.set(left, 0);
              planar.set(right, frames);
              const audioData = new AudioData({
                format: 'f32-planar',
                sampleRate: this.audioEncodeSampleRate,
                numberOfFrames: frames,
                numberOfChannels: 2,
                timestamp: timestampUs,
                data: planar,
              });
              this.audioEncoder.encode(audioData);
              audioData.close();
            } else {
              const audioData = new AudioData({
                format: 'f32',
                sampleRate: this.audioEncodeSampleRate,
                numberOfFrames: frames,
                numberOfChannels: 1,
                timestamp: timestampUs,
                data: new Float32Array(left),
              });
              this.audioEncoder.encode(audioData);
              audioData.close();
            }
          } catch {}
        };

        const workletLoaded = await ensureMp4AudioWorkletLoaded(this.audioCtx);
        if (workletLoaded && this.audioCtx && !this.isStopping) {
          const workletNode = new AudioWorkletNode(this.audioCtx, 'forum-mp4-audio-capture', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCount: 2,
            channelCountMode: 'explicit',
            channelInterpretation: 'speakers',
          });
          workletNode.port.onmessage = (ev) => {
            const payload = ev.data;
            if (Array.isArray(payload) && payload.length >= 2) {
              encodeStereoChunk(payload[0], payload[1]);
            }
          };
          src.connect(workletNode);
          workletNode.connect(sink);
          sink.connect(this.audioCtx.destination);
          this.audioWorkletNode = workletNode;
        } else if (this.audioCtx) {
          const proc = this.audioCtx.createScriptProcessor(4096, 2, 2);
          proc.onaudioprocess = (ev) => {
            const chL = ev.inputBuffer.getChannelData(0);
            const chR = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : chL;
            encodeStereoChunk(chL, chR);
          };
          src.connect(proc);
          proc.connect(sink);
          sink.connect(this.audioCtx.destination);
          this.audioProcessor = proc;
        }

        this.audioSource = src;
        this.audioMuteSink = sink;
        void this.audioCtx.resume().catch(() => {});
      } catch (audioErr) {
        console.warn('[Mp4VideoRecorder] Audio encoder fallback notice:', audioErr);
      }
    }

    if (!sourceCanvas) {
      const off = document.createElement('canvas');
      off.width = encW;
      off.height = encH;
      this.offscreenCanvas = off;
      this.offscreenCtx = off.getContext('2d');
    }

    this.mode = 'webcodecs';
    this.startPerfMs = performance.now();
    this.pausedAtPerfMs = 0;
    this.totalPausedMs = 0;
    this.frameCount = 0;
    this.lastVideoTimestampUs = -1;
    this.isPaused = false;
    this.isStopping = false;
    this.isFinalized = false;

    const minFrameStepUs = Math.max(1000, Math.round(1_000_000 / fps / 2));
    const frameDurationUs = Math.round(1_000_000 / fps);

    const captureFrame = () => {
      if (this.isPaused || this.isStopping || this.isFinalized || !this.videoEncoder) return;
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      if (this.videoEncoder.state !== 'configured') return;
      if (this.videoEncoder.encodeQueueSize > 8) return;

      let frameSource: CanvasImageSource | null = sourceCanvas || null;
      if (!frameSource && this.previewVideoEl && this.offscreenCanvas && this.offscreenCtx) {
        if (this.previewVideoEl.readyState < 2 || this.previewVideoEl.videoWidth === 0) return;
        this.offscreenCtx.fillStyle = '#000000';
        this.offscreenCtx.fillRect(0, 0, encW, encH);
        this.offscreenCtx.drawImage(this.previewVideoEl, 0, 0, encW, encH);
        frameSource = this.offscreenCanvas;
      }
      if (!frameSource) return;

      const elapsedMs = Math.max(0, performance.now() - this.startPerfMs - this.totalPausedMs);
      const rawTimestampUs = Math.round(elapsedMs * 1000);
      const timestampUs =
        this.lastVideoTimestampUs < 0
          ? 0
          : Math.max(rawTimestampUs, this.lastVideoTimestampUs + minFrameStepUs);
      this.lastVideoTimestampUs = timestampUs;

      try {
        const frame = new VideoFrame(frameSource, {
          timestamp: timestampUs,
          duration: frameDurationUs,
        });
        // 1-second keyframe interval for crisp, instant fast-forward/seeking in VLC
        const keyFrame = this.frameCount % Math.max(1, fps) === 0;
        this.frameCount += 1;
        this.videoEncoder.encode(frame, { keyFrame });
        frame.close();
      } catch {}
    };

    captureFrame();
    const intervalMs = Math.max(20, Math.round(1000 / fps));
    try {
      const workerBlob = new Blob([`setInterval(() => postMessage(1), ${intervalMs});`], {
        type: 'application/javascript',
      });
      const workerUrl = URL.createObjectURL(workerBlob);
      const worker = new Worker(workerUrl);
      worker.onmessage = captureFrame;
      this.frameWorker = worker;
      this.frameWorkerUrl = workerUrl;
    } catch {
      this.frameInterval = setInterval(captureFrame, intervalMs);
    }

    return true;
  }

  pause(): void {
    if (this.mode === 'native' && this.mediaRecorder?.state === 'recording') {
      this.mediaRecorder.pause();
      return;
    }
    if (this.mode === 'webcodecs' && !this.isPaused && !this.isStopping) {
      this.isPaused = true;
      this.pausedAtPerfMs = performance.now();
      if (this.audioCtx && this.audioCtx.state === 'running') {
        void this.audioCtx.suspend().catch(() => {});
      }
    }
  }

  resume(): void {
    if (this.mode === 'native' && this.mediaRecorder?.state === 'paused') {
      this.mediaRecorder.resume();
      return;
    }
    if (this.mode === 'webcodecs' && this.isPaused && !this.isStopping) {
      if (this.pausedAtPerfMs > 0) {
        this.totalPausedMs += performance.now() - this.pausedAtPerfMs;
        this.pausedAtPerfMs = 0;
      }
      this.isPaused = false;
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
    }
  }

  flushBestEffortBlob(): Blob | null {
    if (this.mode === 'native') {
      try {
        if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
          this.mediaRecorder.requestData();
        }
      } catch {}
      if (this.nativeChunks.length === 0) return null;
      return new Blob(this.nativeChunks, { type: 'video/mp4' });
    }

    if (this.mode === 'webcodecs' && this.muxer && !this.isFinalized) {
      try {
        this.isStopping = true;
        this.isFinalized = true;
        this.muxer.finalize();
        const buf = this.muxer.target.buffer;
        if (buf.byteLength > 0) {
          return new Blob([buf], { type: 'video/mp4' });
        }
      } catch {}
    }
    return null;
  }

  async stop(): Promise<Blob> {
    if (this.mode === 'native') {
      const recorder = this.mediaRecorder;
      if (!recorder || recorder.state === 'inactive') {
        const blob = new Blob(this.nativeChunks, { type: 'video/mp4' });
        this.cleanup();
        return blob;
      }
      return new Promise<Blob>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          const blob = new Blob(this.nativeChunks, { type: 'video/mp4' });
          this.cleanup();
          resolve(blob);
        };
        recorder.onstop = () => setTimeout(finish, 60);
        try {
          if (recorder.state === 'recording') {
            recorder.requestData();
          }
          recorder.stop();
        } catch {
          finish();
        }
      });
    }

    if (this.mode === 'webcodecs' && this.muxer) {
      this.isStopping = true;
      this.stopCaptureLoops();
      try {
        if (this.videoEncoder && this.videoEncoder.state === 'configured') {
          await this.videoEncoder.flush();
        }
      } catch {}
      try {
        if (this.audioEncoder && this.audioEncoder.state === 'configured') {
          await this.audioEncoder.flush();
        }
      } catch {}
      if (!this.isFinalized) {
        this.isFinalized = true;
        try {
          this.muxer.finalize();
        } catch {}
      }
      const buffer = this.muxer.target.buffer;
      const blob = new Blob([buffer], { type: 'video/mp4' });
      this.cleanup();
      return blob;
    }

    this.cleanup();
    return new Blob([], { type: 'video/mp4' });
  }

  private stopCaptureLoops(): void {
    if (this.frameInterval) {
      clearInterval(this.frameInterval);
      this.frameInterval = null;
    }
    if (this.frameWorker) {
      this.frameWorker.terminate();
      this.frameWorker = null;
    }
    if (this.frameWorkerUrl) {
      URL.revokeObjectURL(this.frameWorkerUrl);
      this.frameWorkerUrl = null;
    }
    if (this.audioWorkletNode) {
      try {
        this.audioWorkletNode.port.onmessage = null;
        this.audioWorkletNode.disconnect();
      } catch {}
      this.audioWorkletNode = null;
    }
    if (this.audioProcessor) {
      try {
        this.audioProcessor.disconnect();
        this.audioProcessor.onaudioprocess = null;
      } catch {}
      this.audioProcessor = null;
    }
    if (this.audioSource) {
      try {
        this.audioSource.disconnect();
      } catch {}
      this.audioSource = null;
    }
    if (this.audioMuteSink) {
      try {
        this.audioMuteSink.disconnect();
      } catch {}
      this.audioMuteSink = null;
    }
  }

  cleanup(): void {
    this.stopCaptureLoops();
    if (this.videoEncoder) {
      try {
        if (this.videoEncoder.state !== 'closed') this.videoEncoder.close();
      } catch {}
      this.videoEncoder = null;
    }
    if (this.audioEncoder) {
      try {
        if (this.audioEncoder.state !== 'closed') this.audioEncoder.close();
      } catch {}
      this.audioEncoder = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.previewVideoEl) {
      try {
        this.previewVideoEl.srcObject = null;
      } catch {}
      this.previewVideoEl = null;
    }
    this.resampler = null;
    this.offscreenCanvas = null;
    this.offscreenCtx = null;
    this.muxer = null;
    this.mediaRecorder = null;
    this.nativeChunks = [];
    this.mode = null;
    this.lastVideoTimestampUs = -1;
  }
}
