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
const PRE_ROLL_MS = 950;
const MAX_REST_UTTERANCE_MS = 9500;
const MIN_VOICED_MS = 180;
const REST_SILENCE_TAIL_MS = 750;
const WS_SILENCE_TAIL_MS = 1050;
const WS_STALL_RECOVERY_MS = 5000;
const WS_MAX_UNCOMMITTED_SPEECH_MS = 14000;

// Dedicated AudioWorklet capture avoids Chrome throttling/GC bugs seen with ScriptProcessorNode in long calls.
const CAPTURE_WORKLET_CODE = `
class ForumTranscriptCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufSize = 2048;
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

  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j];
      count++;
    }
    const sample = count > 0 ? sum / count : input[Math.min(start, input.length - 1)];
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

function encodeWavBase64(chunks: Int16Array[], sampleRate = TARGET_SAMPLE_RATE): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;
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
  for (const chunk of chunks) {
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
  let workletNode: AudioWorkletNode | null = null;
  let fallbackScriptNode: ScriptProcessorNode | null = null;
  let muteGain: GainNode | null = null;
  let watchdogInterval: ReturnType<typeof setInterval> | null = null;
  let visibilityHandler: (() => void) | null = null;

  // Live WebSocket state (primary: gemini-3.5-transcribe-live)
  let ws: WebSocket | null = null;
  let wsSupported = typeof WebSocket !== 'undefined';
  let wsEverReady = false;
  let wsConnecting = false;
  let wsReady = false;
  let wsFailureStreak = 0;
  let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingTurnBuffer = '';
  let lastErrorToastAt = 0;
  let lastWsPongAt = Date.now();
  let lastWsPingSentAt = 0;

  // Dual-safety backup buffer while WS is streaming so ZERO speech is lost if Gemini Live stalls/hangs
  let wsSafetyChunks: Int16Array[] = [];
  let wsSafetyVoicedMs = 0;
  let wsSafetyStartedAt = 0;
  let wsSafetyEndedAt = 0;
  let wsReceivedResultForCurrentTurn = false;

  // Audio VAD & Buffering state
  let noiseFloor = 0.0028;
  const preRollFrames: Int16Array[] = [];
  let preRollSamples = 0;
  const maxPreRollSamples = Math.round((PRE_ROLL_MS / 1000) * TARGET_SAMPLE_RATE);

  // Live WS VAD tail state
  let wsSpeechActive = false;
  let wsSilenceMs = 0;

  // REST WAV Fallback & Safety-Net queue (powered by gemini-3.5-transcribe)
  let restUtteranceChunks: Int16Array[] = [];
  let restUtteranceSamples = 0;
  let restVoicedMs = 0;
  let restSilenceMs = 0;
  let restRecording = false;
  const restUploadQueue: Int16Array[][] = [];
  let restUploading = false;
  let committedContext = callbacks.getPreviousContext?.() || '';

  const reportErrorOnce = (message: string) => {
    const now = Date.now();
    if (now - lastErrorToastAt > 20000) {
      lastErrorToastAt = now;
      callbacks.onError?.(message);
    }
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

  const enqueueRestChunks = (chunks: Int16Array[]) => {
    if (!chunks || chunks.length === 0) return;
    if (restUploadQueue.length >= 8) {
      const oldest = restUploadQueue.shift() || [];
      restUploadQueue.unshift([...oldest, ...chunks]);
    } else {
      restUploadQueue.push(chunks);
    }
    void processRestQueue();
  };

  const processRestQueue = async () => {
    if (restUploading || isStopped) return;
    restUploading = true;
    try {
      while (restUploadQueue.length > 0 && !isStopped) {
        let batch: Int16Array[];
        if (restUploadQueue.length > 2) {
          batch = restUploadQueue.splice(0, 2).flat();
        } else {
          batch = restUploadQueue.shift() || [];
        }
        if (batch.length === 0) continue;

        const audioBase64 = encodeWavBase64(batch, TARGET_SAMPLE_RATE);
        const vocab = callbacks.getVocabulary?.() || [];
        const previousContext = (callbacks.getPreviousContext?.() || committedContext).slice(-200);

        try {
          const resp = await fetch('/api/ai/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: 'audio/wav',
              language: callbacks.language || undefined,
              previousContext: previousContext || undefined,
              customVocabulary: vocab.length > 0 ? vocab : undefined,
            }),
          });

          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            if (resp.status === 429 || resp.status === 503 || resp.status === 401 || resp.status === 403) {
              reportErrorOnce(data?.error || `Transcription error (HTTP ${resp.status})`);
            }
            continue;
          }
          const text = String(data?.text || '').replace(/\s+/g, ' ').trim();
          if (text && !isStopped) {
            commitFinalText(text);
          }
        } catch (err: any) {
          if (!isStopped) {
            console.warn('[Transcription REST] Upload failed:', err?.message || err);
          }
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
      if (callbacks.language) params.set('lang', callbacks.language);
      const query = params.toString();
      const url = `${protocol}//${window.location.host}/api/ai/transcribe-live${query ? `?${query}` : ''}`;

      const socket = new WebSocket(url);
      ws = socket;

      const connectTimeout = setTimeout(() => {
        if (!wsReady && socket.readyState !== WebSocket.OPEN) {
          try { socket.close(); } catch {}
        }
      }, 4500);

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
            console.warn('[Live Transcribe WS] Server error:', msg.message);
            reportErrorOnce(String(msg.message));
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
          return;
        }

        const delay = wasReady || wsEverReady
          ? Math.min(500 * Math.pow(1.5, Math.min(wsFailureStreak - 1, 4)), 4000)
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
      const naturalPauseFlush = !isVoiced && restSilenceMs >= REST_SILENCE_TAIL_MS;
      const microPauseFlush = totalMs >= 7500 && rms < onsetThreshold * 1.1;
      const hardCapFlush = totalMs >= MAX_REST_UTTERANCE_MS;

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

      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (isStopped) return;

      sourceNode = audioCtx.createMediaStreamSource(stream);
      highPassNode = audioCtx.createBiquadFilter();
      highPassNode.type = 'highpass';
      highPassNode.frequency.value = 80;
      highPassNode.Q.value = 0.7;

      muteGain = audioCtx.createGain();
      muteGain.gain.value = 0;

      sourceNode.connect(highPassNode);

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
        highPassNode.connect(workletNode);
        workletNode.connect(muteGain);
      } else {
        fallbackScriptNode = audioCtx.createScriptProcessor(2048, 1, 1);
        fallbackScriptNode.onaudioprocess = (ev) => {
          handlePcmFrame(ev.inputBuffer.getChannelData(0));
        };
        retainedCaptureNodes.add(fallbackScriptNode);
        highPassNode.connect(fallbackScriptNode);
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
      callbacks.onError?.(err?.message || 'Microphone transcription could not start.');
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
