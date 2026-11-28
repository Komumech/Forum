export interface LiveTranscriptionCallbacks {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
  getVocabulary?: () => string[];
  getPreviousContext?: () => string;
  language?: string;
}

export interface LiveTranscriptionController {
  stop: () => void;
}

const TARGET_SAMPLE_RATE = 16000;
const PRE_ROLL_MS = 750;
const HEALTHY_MAX_REST_UTTERANCE_MS = 5000;
const COOLDOWN_MAX_REST_UTTERANCE_MS = 13500;
const MICRO_PAUSE_FLUSH_MS = 2400;
const MIN_VOICED_MS = 150;
const REST_SILENCE_TAIL_MS = 260;
const WS_SILENCE_TAIL_MS = 400;
const WS_STALL_RECOVERY_MS = 3200;
const WS_MAX_UNCOMMITTED_SPEECH_MS = 10000;
const MIN_REST_GAP_MS = 4000;
const MAX_QUEUED_CHUNKS = 96;
const MAX_BATCH_SECONDS = 26;
const WS_UNSUPPORTED_STORAGE_KEY = 'forum_ws_transcribe_unsupported';
const QUOTA_STATE_STORAGE_KEY = 'forum_transcribe_quota_v1';

// Dedicated AudioWorklet capture avoids Chrome throttling/GC bugs seen with ScriptProcessorNode in long calls.
const CAPTURE_WORKLET_CODE = `
class ForumTranscriptCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufSize = 1024;
    this.buf = new Float32Array(this.bufSize);
    this.offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    let idx = 0;
    while (idx < ch.length) {
      const copyLen = Math.min(ch.length - idx, this.bufSize - this.offset);
      this.buf.set(ch.subarray(idx, idx + copyLen), this.offset);
      this.offset += copyLen;
      idx += copyLen;
      if (this.offset >= this.bufSize) {
        const out = this.buf.slice(0);
        this.port.postMessage(out, [out.buffer]);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('forum-transcript-capture', ForumTranscriptCaptureProcessor);
`;

const registeredCaptureContexts = new WeakSet<AudioContext>();
let cachedCaptureWorkletUrl: string | null = null;
// Strong module-level retention set prevents GC collection of audio capture nodes on long meetings
const retainedCaptureNodes = new Set<any>();

async function ensureCaptureWorkletLoaded(ctx: AudioContext): Promise<boolean> {
  if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) return false;
  if (registeredCaptureContexts.has(ctx)) return true;
  try {
    if (!cachedCaptureWorkletUrl) {
      const blob = new Blob([CAPTURE_WORKLET_CODE], { type: 'application/javascript' });
      cachedCaptureWorkletUrl = URL.createObjectURL(blob);
    }
    await ctx.audioWorklet.addModule(cachedCaptureWorkletUrl);
    registeredCaptureContexts.add(ctx);
    return true;
  } catch {
    return false;
  }
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

function downsampleTo16kInt16(input: Float32Array, inputSampleRate: number): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLength);

  // Linear interpolation over cascaded low-pass filtered samples avoids stair-step aliasing
  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[Math.min(idx, input.length - 1)];
    const s1 = input[Math.min(idx + 1, input.length - 1)];
    const sample = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  return out;
}

function int16ArrayToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function normalizeSpeechInt16Chunks(chunks: Int16Array[]): Int16Array[] {
  if (!chunks || chunks.length === 0) return chunks;
  let totalSamples = 0;
  let sum = 0;
  for (const chunk of chunks) {
    totalSamples += chunk.length;
    for (let i = 0; i < chunk.length; i++) {
      sum += chunk[i];
    }
  }
  if (totalSamples === 0) return chunks;

  // Remove subtle hardware DC offset before RMS calculation
  const dcOffset = sum / totalSamples;
  let sumSq = 0;
  let peak = 0;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const centered = chunk[i] - dcOffset;
      sumSq += centered * centered;
      const a = Math.abs(centered);
      if (a > peak) peak = a;
    }
  }

  const rmsNorm = Math.sqrt(sumSq / totalSamples) / 32768;
  const peakNorm = peak / 32768;
  if (peakNorm <= 0.004 || rmsNorm <= 0.0012) {
    return chunks;
  }

  // Level speech smoothly toward -18 dBFS RMS (0.125) with capped 5.0x gain & soft-knee peak guard
  const targetRms = 0.125;
  const gain = rmsNorm < targetRms ? Math.min(5.0, targetRms / rmsNorm) : Math.min(1.0, 0.90 / peakNorm);

  return chunks.map((chunk) => {
    const out = new Int16Array(chunk.length);
    for (let i = 0; i < chunk.length; i++) {
      let norm = ((chunk[i] - dcOffset) / 32768) * gain;
      const absNorm = Math.abs(norm);
      if (absNorm > 0.86) {
        const sign = norm < 0 ? -1 : 1;
        norm = sign * (0.86 + (1 - 0.86) * Math.tanh((absNorm - 0.86) / (1 - 0.86)));
      }
      const scaled = Math.round(Math.max(-0.992, Math.min(0.992, norm)) * 32767);
      out[i] = scaled;
    }
    return out;
  });
}

function encodeWavBase64(chunks: Int16Array[], sampleRate = TARGET_SAMPLE_RATE): string {
  const normalizedChunks = normalizeSpeechInt16Chunks(chunks);
  let totalSamples = 0;
  for (const c of normalizedChunks) totalSamples += c.length;
  const dataLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);

  let byteOffset = 44;
  for (const chunk of normalizedChunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(byteOffset, chunk[i], true);
      byteOffset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function mergeIncrementalText(existing: string, incoming: string): string {
  const prev = existing.replace(/\s+/g, ' ').trim();
  const next = incoming.replace(/\s+/g, ' ').trim();
  if (!prev) return next;
  if (!next) return prev;
  if (next.toLowerCase().startsWith(prev.toLowerCase())) return next;
  if (prev.toLowerCase().endsWith(next.toLowerCase())) return prev;
  return `${prev} ${next}`.replace(/\s+/g, ' ').trim();
}

export function startLiveGeminiTranscription(
  rawTrack: MediaStreamTrack,
  callbacks: LiveTranscriptionCallbacks
): LiveTranscriptionController {
  let isStopped = false;
  let clonedTrack: MediaStreamTrack | null = null;
  let audioCtx: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let highPassNode: BiquadFilterNode | null = null;
  let lowPassNode: BiquadFilterNode | null = null;
  let lowPassNode2: BiquadFilterNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let fallbackScriptNode: ScriptProcessorNode | null = null;
  let muteGain: GainNode | null = null;
  let watchdogInterval: ReturnType<typeof setInterval> | null = null;
  let visibilityHandler: (() => void) | null = null;

  const isVercelHost =
    typeof window !== 'undefined' &&
    (window.location.hostname.endsWith('.vercel.app') ||
      (() => {
        try {
          return sessionStorage.getItem(WS_UNSUPPORTED_STORAGE_KEY) === '1';
        } catch {
          return false;
        }
      })());

  // Live WebSocket state (primary when host supports persistent WS)
  let ws: WebSocket | null = null;
  let wsSupported = typeof WebSocket !== 'undefined' && !isVercelHost;
  let wsEverReady = false;
  let wsConnecting = false;
  let wsReady = false;
  let wsFailureStreak = 0;
  let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingTurnBuffer = '';
  let lastWsPongAt = Date.now();
  let lastWsPingSentAt = 0;

  // Dual-safety backup buffer while WS is streaming so ZERO speech is lost if Live WS stalls
  let wsSafetyChunks: Int16Array[] = [];
  let wsSafetyVoicedMs = 0;
  let wsSafetyStartedAt = 0;
  let wsSafetyEndedAt = 0;
  let wsReceivedResultForCurrentTurn = false;

  // Audio VAD & Buffering state
  let noiseFloor = 0.0026;
  const preRollFrames: Int16Array[] = [];
  let preRollSamples = 0;
  const maxPreRollSamples = Math.round((PRE_ROLL_MS / 1000) * TARGET_SAMPLE_RATE);

  // Live WS VAD tail state
  let wsSpeechActive = false;
  let wsSilenceMs = 0;

  // REST WAV Paced Queue (Zero-loss speech preservation + persisted adaptive rest gap)
  let restUtteranceChunks: Int16Array[] = [];
  let restUtteranceSamples = 0;
  let restVoicedMs = 0;
  let restSilenceMs = 0;
  let restRecording = false;
  const restUploadQueue: Int16Array[][] = [];
  let restUploading = false;
  let lastRestCallEndedAt = 0;
  let restCooldownUntil = 0;
  let adaptiveRestGapMs = MIN_REST_GAP_MS;
  let restConsecutiveErrors = 0;
  let restRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let committedContext = callbacks.getPreviousContext?.() || '';

  try {
    const savedQuota = localStorage.getItem(QUOTA_STATE_STORAGE_KEY);
    if (savedQuota) {
      const parsed = JSON.parse(savedQuota);
      if (typeof parsed?.cooldownUntil === 'number' && parsed.cooldownUntil > Date.now()) {
        restCooldownUntil = Math.min(parsed.cooldownUntil, Date.now() + 180_000);
      }
      if (typeof parsed?.adaptiveGapMs === 'number') {
        adaptiveRestGapMs = Math.max(MIN_REST_GAP_MS, Math.min(18000, parsed.adaptiveGapMs));
      }
    }
  } catch {}

  const persistQuotaState = () => {
    try {
      localStorage.setItem(
        QUOTA_STATE_STORAGE_KEY,
        JSON.stringify({ cooldownUntil: restCooldownUntil, adaptiveGapMs: adaptiveRestGapMs })
      );
    } catch {}
  };

  const commitFinalText = (rawText: string) => {
    const clean = rawText.replace(/\s+/g, ' ').trim();
    if (!clean || isStopped) return;
    committedContext = `${committedContext} ${clean}`.trim().slice(-220);
    callbacks.onInterim('');
    callbacks.onFinal(clean);
  };

  const resetWsSafetyBuffer = () => {
    wsSafetyChunks = [];
    wsSafetyVoicedMs = 0;
    wsSafetyStartedAt = 0;
    wsSafetyEndedAt = 0;
    wsReceivedResultForCurrentTurn = false;
  };

  const coalesceQueuedPairAtFront = () => {
    if (restUploadQueue.length < 2) return;
    const first = restUploadQueue.shift() || [];
    const second = restUploadQueue.shift() || [];
    restUploadQueue.unshift([...first, ...second]);
  };

  const scheduleRestRetry = (delayMs: number) => {
    if (isStopped) return;
    if (restRetryTimer) clearTimeout(restRetryTimer);
    restRetryTimer = setTimeout(() => {
      restRetryTimer = null;
      if (!isStopped && restUploadQueue.length > 0) {
        void processRestQueue();
      }
    }, Math.max(400, delayMs));
  };

  const enqueueRestChunks = (chunks: Int16Array[]) => {
    if (!chunks || chunks.length === 0) return;
    // Keep up to ~32 queued phrases (~8 minutes), coalescing oldest pairs so zero words are ever dropped
    if (restUploadQueue.length >= MAX_QUEUED_CHUNKS) {
      coalesceQueuedPairAtFront();
    }
    restUploadQueue.push(chunks);
    void processRestQueue();
  };

  const processRestQueue = async () => {
    if (restUploading || isStopped) return;
    restUploading = true;
    try {
      while (restUploadQueue.length > 0 && !isStopped) {
        const now = Date.now();
        if (now < restCooldownUntil) {
          scheduleRestRetry(restCooldownUntil - now);
          break;
        }

        // Adaptive rest gap keeps RPM safely under quota limits and paces slower if limits approach
        const requiredGapMs = Math.max(MIN_REST_GAP_MS, adaptiveRestGapMs);
        const sinceLastCall = now - lastRestCallEndedAt;
        if (lastRestCallEndedAt > 0 && sinceLastCall < requiredGapMs) {
          await new Promise((r) => setTimeout(r, requiredGapMs - sinceLastCall));
          if (isStopped) break;
        }

        // Coalesce queued chunks up to ~26 seconds per request so catch-up never loses a word
        const maxBatchSamples = TARGET_SAMPLE_RATE * MAX_BATCH_SECONDS;
        const batch: Int16Array[] = [];
        let batchSamples = 0;
        while (restUploadQueue.length > 0) {
          const nextChunk = restUploadQueue[0];
          const nextSamples = nextChunk.reduce((acc, c) => acc + c.length, 0);
          if (batch.length > 0 && batchSamples + nextSamples > maxBatchSamples) {
            break;
          }
          const popped = restUploadQueue.shift();
          if (popped) {
            batch.push(...popped);
            batchSamples += nextSamples;
          }
        }
        if (batch.length === 0) continue;

        const audioBase64 = encodeWavBase64(batch, TARGET_SAMPLE_RATE);
        const vocab = callbacks.getVocabulary?.() || [];
        const previousContext = (callbacks.getPreviousContext?.() || committedContext).slice(-200);

        let shouldPauseAndRequeue = false;
        let requestedBackoffMs = 0;

        try {
          const resp = await fetch('/api/ai/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: 'audio/wav',
              language: callbacks.language && callbacks.language !== 'auto' ? callbacks.language : undefined,
              previousContext: previousContext || undefined,
              customVocabulary: vocab.length > 0 ? vocab : undefined,
            }),
          });

          lastRestCallEndedAt = Date.now();
          const data = await resp.json().catch(() => ({}));

          if (data?.status === 'paused' || resp.status === 429 || resp.status === 503 || !resp.ok) {
            shouldPauseAndRequeue = true;
            requestedBackoffMs = typeof data?.retryAfterMs === 'number' ? data.retryAfterMs : 0;
          } else {
            restConsecutiveErrors = 0;
            if (adaptiveRestGapMs > MIN_REST_GAP_MS) {
              adaptiveRestGapMs = Math.max(MIN_REST_GAP_MS, Math.round(adaptiveRestGapMs * 0.88));
            }
            restCooldownUntil = 0;
            persistQuotaState();
            const text = String(data?.text || '').replace(/\s+/g, ' ').trim();
            if (text && !isStopped) {
              commitFinalText(text);
            }
          }
        } catch (err: any) {
          lastRestCallEndedAt = Date.now();
          shouldPauseAndRequeue = true;
          if (!isStopped) {
            console.warn('[Transcription REST] Temporary pause, holding speech queued:', err?.message || err);
          }
        }

        if (shouldPauseAndRequeue) {
          // Never drop speech — return this exact batch to the front of the queue and cool down cleanly
          restUploadQueue.unshift(batch);
          if (restUploadQueue.length > MAX_QUEUED_CHUNKS) {
            coalesceQueuedPairAtFront();
          }
          restConsecutiveErrors = Math.min(4, restConsecutiveErrors + 1);
          adaptiveRestGapMs = [7500, 11500, 15000, 18000][restConsecutiveErrors - 1] || 15000;
          const fallbackBackoff = [15000, 28000, 45000, 65000][restConsecutiveErrors - 1] || 45000;
          const waitMs = Math.max(10000, Math.min(90000, requestedBackoffMs || fallbackBackoff));
          restCooldownUntil = Date.now() + waitMs;
          persistQuotaState();
          scheduleRestRetry(waitMs);
          break;
        }
      }
    } finally {
      restUploading = false;
    }
  };

  const flushRestUtterance = () => {
    if (!restRecording) return;
    const chunks = restUtteranceChunks;
    const voicedMs = restVoicedMs;
    restUtteranceChunks = [];
    restUtteranceSamples = 0;
    restVoicedMs = 0;
    restSilenceMs = 0;
    restRecording = false;

    if (voicedMs < MIN_VOICED_MS || chunks.length === 0) {
      return;
    }
    enqueueRestChunks(chunks);
  };

  const flushWsSafetyToRestAndReset = (recycleWs: boolean) => {
    if (pendingTurnBuffer.trim()) {
      const partial = pendingTurnBuffer;
      pendingTurnBuffer = '';
      commitFinalText(partial);
      resetWsSafetyBuffer();
    } else if (wsSafetyVoicedMs >= MIN_VOICED_MS && wsSafetyChunks.length > 0 && !wsReceivedResultForCurrentTurn) {
      const recovered = wsSafetyChunks;
      resetWsSafetyBuffer();
      enqueueRestChunks(recovered);
    } else {
      resetWsSafetyBuffer();
    }

    if (recycleWs && ws) {
      try {
        ws.close();
      } catch {}
    }
  };

  const connectLiveWs = () => {
    if (isStopped || !wsSupported || wsConnecting || wsReady) return;
    wsConnecting = true;

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams();
      const vocab = (callbacks.getVocabulary?.() || []).filter(Boolean).slice(0, 20);
      if (vocab.length > 0) params.set('vocab', vocab.join(','));
      if (callbacks.language && callbacks.language !== 'auto') params.set('lang', callbacks.language);
      const query = params.toString();
      const url = `${protocol}//${window.location.host}/api/ai/transcribe-live${query ? `?${query}` : ''}`;

      const socket = new WebSocket(url);
      ws = socket;

      const connectTimeout = setTimeout(() => {
        if (!wsReady && socket.readyState !== WebSocket.OPEN) {
          try { socket.close(); } catch {}
        }
      }, 1800);

      socket.onopen = () => {
        wsConnecting = false;
        lastWsPongAt = Date.now();
      };

      socket.onmessage = (event) => {
        if (isStopped) return;
        lastWsPongAt = Date.now();
        try {
          const msg = JSON.parse(String(event.data || '{}'));
          if (msg.type === 'pong') {
            return;
          }
          if (msg.type === 'ready') {
            clearTimeout(connectTimeout);
            wsReady = true;
            wsEverReady = true;
            wsConnecting = false;
            wsFailureStreak = 0;
            lastWsPongAt = Date.now();
            return;
          }
          if (msg.type === 'interim' && typeof msg.text === 'string') {
            const cleaned = msg.text.replace(/\s+/g, ' ').trim();
            if (cleaned) {
              const display = pendingTurnBuffer ? mergeIncrementalText(pendingTurnBuffer, cleaned) : cleaned;
              callbacks.onInterim(display);
            }
            return;
          }
          if (msg.type === 'final' && typeof msg.text === 'string') {
            const cleaned = msg.text.replace(/\s+/g, ' ').trim();
            if (!cleaned) {
              if (msg.finished && pendingTurnBuffer) {
                const full = pendingTurnBuffer;
                pendingTurnBuffer = '';
                wsReceivedResultForCurrentTurn = true;
                commitFinalText(full);
                resetWsSafetyBuffer();
              }
              return;
            }
            if (msg.finished === false) {
              pendingTurnBuffer = mergeIncrementalText(pendingTurnBuffer, cleaned);
              callbacks.onInterim(pendingTurnBuffer);
            } else {
              const full = pendingTurnBuffer ? mergeIncrementalText(pendingTurnBuffer, cleaned) : cleaned;
              pendingTurnBuffer = '';
              wsReceivedResultForCurrentTurn = true;
              commitFinalText(full);
              resetWsSafetyBuffer();
            }
            return;
          }
          if (msg.type === 'turnComplete') {
            if (pendingTurnBuffer) {
              const full = pendingTurnBuffer;
              pendingTurnBuffer = '';
              wsReceivedResultForCurrentTurn = true;
              commitFinalText(full);
            }
            resetWsSafetyBuffer();
            return;
          }
          if (msg.type === 'error' && msg.message) {
            console.warn('[Live Transcribe WS] Server notice:', msg.message);
            // Quietly fall back to REST queue rather than flashing an API error popup
            flushWsSafetyToRestAndReset(true);
          }
        } catch {}
      };

      socket.onerror = () => {
        clearTimeout(connectTimeout);
      };

      socket.onclose = () => {
        clearTimeout(connectTimeout);
        const wasReady = wsReady;
        wsReady = false;
        wsConnecting = false;
        wsSpeechActive = false;
        wsSilenceMs = 0;
        if (ws === socket) {
          ws = null;
        }

        // Recover any speech that hadn't been committed yet when WS dropped
        flushWsSafetyToRestAndReset(false);

        if (isStopped) return;

        wsFailureStreak++;
        if (!wsEverReady && wsFailureStreak >= 2) {
          wsSupported = false;
          try {
            sessionStorage.setItem(WS_UNSUPPORTED_STORAGE_KEY, '1');
          } catch {}
          return;
        }

        const delay = wasReady || wsEverReady
          ? Math.min(800 * Math.pow(1.6, Math.min(wsFailureStreak - 1, 4)), 6000)
          : 600;
        if (wsReconnectTimer) clearTimeout(wsReconnectTimer);
        wsReconnectTimer = setTimeout(connectLiveWs, delay);
      };
    } catch {
      wsConnecting = false;
      wsSupported = false;
    }
  };

  const handlePcmFrame = (inputData: Float32Array) => {
    if (isStopped || !inputData || inputData.length === 0) return;

    const frameRate = audioCtx?.sampleRate || 48000;
    const frameMs = (inputData.length / frameRate) * 1000;
    const rms = computeRms(inputData);

    // Tightly bounded adaptive noise floor prevents quiet rooms from creeping threshold above normal speech
    if (rms < 0.010) {
      noiseFloor = Math.max(0.0012, Math.min(0.0075, noiseFloor * 0.96 + Math.max(0.0012, rms) * 0.04));
    }
    const onsetThreshold = Math.max(0.0048, Math.min(0.014, noiseFloor * 1.85));
    const sustainThreshold = Math.max(0.0032, Math.min(0.010, noiseFloor * 1.35));

    const pcm16k = downsampleTo16kInt16(inputData, frameRate);
    if (pcm16k.length === 0) return;

    const isVoiced = rms >= (wsSpeechActive || restRecording ? sustainThreshold : onsetThreshold);

    // Maintain generous 950ms pre-roll ring buffer so initial soft words ("What...", "So...") never get clipped
    preRollFrames.push(pcm16k);
    preRollSamples += pcm16k.length;
    while (preRollSamples > maxPreRollSamples && preRollFrames.length > 1) {
      const dropped = preRollFrames.shift();
      if (dropped) preRollSamples -= dropped.length;
    }

    // PRIMARY TRANSPORT: Gemini Live Streaming Transcription (gemini-3.5-transcribe-live)
    if (wsReady && ws && ws.readyState === WebSocket.OPEN) {
      if (restRecording) {
        flushRestUtterance();
      }

      if (isVoiced) {
        if (!wsSpeechActive) {
          wsSpeechActive = true;
          wsSafetyStartedAt = Date.now();
          wsSafetyEndedAt = 0;
          wsReceivedResultForCurrentTurn = false;
          wsSafetyChunks = [...preRollFrames];
          wsSafetyVoicedMs = frameMs;
          for (const pre of preRollFrames) {
            try {
              ws.send(JSON.stringify({ audio: int16ArrayToBase64(pre) }));
            } catch {}
          }
        } else {
          wsSafetyChunks.push(pcm16k);
          wsSafetyVoicedMs += frameMs;
          try {
            ws.send(JSON.stringify({ audio: int16ArrayToBase64(pcm16k) }));
          } catch {}
        }
        wsSilenceMs = 0;
      } else if (wsSpeechActive) {
        wsSafetyChunks.push(pcm16k);
        try {
          ws.send(JSON.stringify({ audio: int16ArrayToBase64(pcm16k) }));
        } catch {}
        wsSilenceMs += frameMs;
        if (wsSilenceMs >= WS_SILENCE_TAIL_MS) {
          wsSpeechActive = false;
          wsSilenceMs = 0;
          wsSafetyEndedAt = Date.now();
          try {
            ws.send(JSON.stringify({ audioStreamEnd: true }));
          } catch {}
        }
      }
      return;
    }

    // FALLBACK TRANSPORT: Clean 16kHz PCM WAV VAD Utterance Queue -> /api/ai/transcribe (gemini-3.5-transcribe)
    if (isVoiced) {
      if (!restRecording) {
        restRecording = true;
        restUtteranceChunks = [...preRollFrames];
        restUtteranceSamples = preRollSamples;
        restVoicedMs = frameMs;
        restSilenceMs = 0;
      } else {
        restUtteranceChunks.push(pcm16k);
        restUtteranceSamples += pcm16k.length;
        restVoicedMs += frameMs;
        restSilenceMs = 0;
      }
    } else if (restRecording) {
      restUtteranceChunks.push(pcm16k);
      restUtteranceSamples += pcm16k.length;
      restSilenceMs += frameMs;
    }

    if (restRecording) {
      const totalMs = (restUtteranceSamples / TARGET_SAMPLE_RATE) * 1000;
      const inCooldown = Date.now() < restCooldownUntil;
      const maxCapMs = inCooldown ? COOLDOWN_MAX_REST_UTTERANCE_MS : HEALTHY_MAX_REST_UTTERANCE_MS;
      const naturalPauseFlush = !inCooldown && !isVoiced && restSilenceMs >= REST_SILENCE_TAIL_MS;
      const microPauseFlush = !inCooldown && totalMs >= MICRO_PAUSE_FLUSH_MS && rms < onsetThreshold * 1.15;
      const hardCapFlush = totalMs >= maxCapMs;

      if (naturalPauseFlush || microPauseFlush || hardCapFlush) {
        flushRestUtterance();
      }
    }
  };

  const startAudioCapture = async () => {
    try {
      clonedTrack = rawTrack.clone();
      const stream = new MediaStream([clonedTrack]);
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) {
        throw new Error('AudioContext is not supported in this browser.');
      }

      try {
        audioCtx = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE, latencyHint: 'balanced' });
      } catch {
        try {
          audioCtx = new AudioCtx({ latencyHint: 'balanced' });
        } catch {
          audioCtx = new AudioCtx();
        }
      }
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (isStopped) return;

      sourceNode = audioCtx.createMediaStreamSource(stream);
      highPassNode = audioCtx.createBiquadFilter();
      highPassNode.type = 'highpass';
      highPassNode.frequency.value = 85;
      highPassNode.Q.value = 0.707;

      // Cascaded 4th-order anti-aliasing low-pass filter before 16kHz decimation keeps consonants crisp & clean
      lowPassNode = audioCtx.createBiquadFilter();
      lowPassNode.type = 'lowpass';
      lowPassNode.frequency.value = 7000;
      lowPassNode.Q.value = 0.707;

      lowPassNode2 = audioCtx.createBiquadFilter();
      lowPassNode2.type = 'lowpass';
      lowPassNode2.frequency.value = 7000;
      lowPassNode2.Q.value = 0.707;

      muteGain = audioCtx.createGain();
      muteGain.gain.value = 0;

      sourceNode.connect(highPassNode);
      highPassNode.connect(lowPassNode);
      lowPassNode.connect(lowPassNode2);

      const useWorklet = await ensureCaptureWorkletLoaded(audioCtx);
      if (isStopped) return;

      if (useWorklet) {
        workletNode = new AudioWorkletNode(audioCtx, 'forum-transcript-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
        });
        workletNode.port.onmessage = (ev) => {
          if (isStopped) return;
          if (ev.data instanceof Float32Array) {
            handlePcmFrame(ev.data);
          } else if (ev.data?.buffer) {
            handlePcmFrame(new Float32Array(ev.data.buffer));
          }
        };
        retainedCaptureNodes.add(workletNode);
        lowPassNode2.connect(workletNode);
        workletNode.connect(muteGain);
      } else {
        fallbackScriptNode = audioCtx.createScriptProcessor(1024, 1, 1);
        fallbackScriptNode.onaudioprocess = (ev) => {
          handlePcmFrame(ev.inputBuffer.getChannelData(0));
        };
        retainedCaptureNodes.add(fallbackScriptNode);
        lowPassNode2.connect(fallbackScriptNode);
        fallbackScriptNode.connect(muteGain);
      }

      muteGain.connect(audioCtx.destination);

      if (wsSupported) {
        connectLiveWs();
      }

      visibilityHandler = () => {
        if (audioCtx && audioCtx.state === 'suspended' && !isStopped) {
          void audioCtx.resume().catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', visibilityHandler);

      // Watchdog ensures AudioContext never sleeps, WS stays alive, and hung WS turns recover via REST WAV
      watchdogInterval = setInterval(() => {
        if (isStopped) return;
        const now = Date.now();

        if (audioCtx && audioCtx.state === 'suspended') {
          void audioCtx.resume().catch(() => {});
        }

        if (wsReady && ws && ws.readyState === WebSocket.OPEN) {
          // Heartbeat keepalive every 15s during silent gaps
          if (now - lastWsPingSentAt >= 15000) {
            lastWsPingSentAt = now;
            try {
              ws.send(JSON.stringify({ ping: true }));
            } catch {}
          }

          // Detect dead/unresponsive WS
          if (now - lastWsPongAt > 28000 && !wsSpeechActive) {
            flushWsSafetyToRestAndReset(true);
            return;
          }

          // Recovery 1: Speech ended > 5.0s ago and WS didn't emit a final -> recover immediately via REST WAV
          if (!wsSpeechActive && wsSafetyEndedAt > 0 && now - wsSafetyEndedAt >= WS_STALL_RECOVERY_MS) {
            flushWsSafetyToRestAndReset(true);
            return;
          }

          // Recovery 2: Continuous monologue > 14s without WS commit -> flush clean chunk via REST & recycle turn
          if (
            wsSpeechActive &&
            wsSafetyStartedAt > 0 &&
            now - wsSafetyStartedAt >= WS_MAX_UNCOMMITTED_SPEECH_MS &&
            !pendingTurnBuffer.trim()
          ) {
            const recovered = wsSafetyChunks;
            wsSafetyChunks = [...preRollFrames];
            wsSafetyStartedAt = now;
            wsSafetyEndedAt = 0;
            wsReceivedResultForCurrentTurn = false;
            if (recovered.length > 0) {
              enqueueRestChunks(recovered);
            }
            try {
              ws.send(JSON.stringify({ audioStreamEnd: true }));
            } catch {}
          }
        }
      }, 1500);
    } catch (err: any) {
      console.warn('[Transcription Engine] Could not initialize audio capture:', err?.message || err);
    }
  };

  void startAudioCapture();

  return {
    stop: () => {
      if (isStopped) return;
      isStopped = true;

      if (watchdogInterval) {
        clearInterval(watchdogInterval);
        watchdogInterval = null;
      }
      if (visibilityHandler) {
        document.removeEventListener('visibilitychange', visibilityHandler);
        visibilityHandler = null;
      }
      if (wsReconnectTimer) {
        clearTimeout(wsReconnectTimer);
        wsReconnectTimer = null;
      }
      if (restRetryTimer) {
        clearTimeout(restRetryTimer);
        restRetryTimer = null;
      }

      if (wsReady && ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ audioStreamEnd: true }));
        } catch {}
      }

      if (pendingTurnBuffer) {
        const finalTail = pendingTurnBuffer.replace(/\s+/g, ' ').trim();
        pendingTurnBuffer = '';
        if (finalTail) {
          callbacks.onFinal(finalTail);
        }
      } else if (wsSafetyVoicedMs >= MIN_VOICED_MS && wsSafetyChunks.length > 0 && !wsReceivedResultForCurrentTurn) {
        const trailingWs = wsSafetyChunks;
        wsSafetyChunks = [];
        const audioBase64 = encodeWavBase64(trailingWs, TARGET_SAMPLE_RATE);
        const vocab = callbacks.getVocabulary?.() || [];
        void fetch('/api/ai/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: 'audio/wav',
            language: callbacks.language || undefined,
            previousContext: committedContext.slice(-180) || undefined,
            customVocabulary: vocab.length > 0 ? vocab : undefined,
          }),
          keepalive: true,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            const text = String(data?.text || '').replace(/\s+/g, ' ').trim();
            if (text) callbacks.onFinal(text);
          })
          .catch(() => {});
      }

      if (!wsReady && restRecording && restVoicedMs >= MIN_VOICED_MS && restUtteranceChunks.length > 0) {
        const trailingChunks = restUtteranceChunks;
        restUtteranceChunks = [];
        restRecording = false;
        const audioBase64 = encodeWavBase64(trailingChunks, TARGET_SAMPLE_RATE);
        const vocab = callbacks.getVocabulary?.() || [];
        void fetch('/api/ai/transcribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: 'audio/wav',
            language: callbacks.language || undefined,
            previousContext: committedContext.slice(-180) || undefined,
            customVocabulary: vocab.length > 0 ? vocab : undefined,
          }),
          keepalive: true,
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            const text = String(data?.text || '').replace(/\s+/g, ' ').trim();
            if (text) callbacks.onFinal(text);
          })
          .catch(() => {});
      }

      if (ws) {
        try {
          ws.close();
        } catch {}
        ws = null;
      }

      if (workletNode) {
        retainedCaptureNodes.delete(workletNode);
        try {
          workletNode.port.onmessage = null;
          workletNode.disconnect();
        } catch {}
        workletNode = null;
      }
      if (fallbackScriptNode) {
        retainedCaptureNodes.delete(fallbackScriptNode);
        try {
          fallbackScriptNode.onaudioprocess = null;
          fallbackScriptNode.disconnect();
        } catch {}
        fallbackScriptNode = null;
      }
      if (highPassNode) {
        try {
          highPassNode.disconnect();
        } catch {}
        highPassNode = null;
      }
      if (lowPassNode) {
        try {
          lowPassNode.disconnect();
        } catch {}
        lowPassNode = null;
      }
      if (lowPassNode2) {
        try {
          lowPassNode2.disconnect();
        } catch {}
        lowPassNode2 = null;
      }
      if (sourceNode) {
        try {
          sourceNode.disconnect();
        } catch {}
        sourceNode = null;
      }
      if (muteGain) {
        try {
          muteGain.disconnect();
        } catch {}
        muteGain = null;
      }
      if (clonedTrack) {
        try {
          clonedTrack.stop();
        } catch {}
        clonedTrack = null;
      }
      if (audioCtx) {
        audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      callbacks.onInterim('');
    },
  };
}
