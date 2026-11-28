import { GoogleGenAI } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

function parseRequestBody(req: any): Record<string, any> {
  if (!req?.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? req.body : {};
}

function extractGeminiError(err: unknown, fallbackMessage: string): { status: number; message: string } {
  let msg = String((err as any)?.message || err || fallbackMessage);
  try {
    const parsed = JSON.parse(msg);
    if (parsed?.error?.message) {
      msg = parsed.error.message;
    }
  } catch {}

  const lower = msg.toLowerCase();
  const isRateLimit =
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    lower.includes('quota') ||
    lower.includes('rate limit');

  return {
    status: isRateLimit ? 429 : 502,
    message: msg || fallbackMessage,
  };
}

function sanitizeTranscriptOutput(raw: string): string {
  const cleaned = raw
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/^(?:\[(?:silence|noise|music|inaudible|applause|laughter|background[^\]]*|no speech)\]|\((?:silence|noise|music|inaudible|applause|laughter|background[^)]*|no speech)\))\s*/gi, '')
    .replace(/^(?:transcript|speaker\s*\d*|audio)\s*:\s*/i, '')
    .trim();

  if (
    !cleaned ||
    /^(?:no speech|silence|inaudible|background noise|music|applause|laughter|none|empty|subtitles by.*|thanks for watching\.?|thank you for watching\.?|\.+)$/i.test(
      cleaned
    )
  ) {
    return '';
  }
  return cleaned;
}

let transcribeCooldownUntil = 0;

function isRateLimitError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  );
}

function isModelUnavailableError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('not_found') ||
    msg.includes('unsupported')
  );
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(200).json({ status: 'paused', text: '', retryAfterMs: 30_000 });
  }

  const body = parseRequestBody(req);
  const { audioBase64, mimeType, language, previousContext, customVocabulary } = body;
  if (!audioBase64 || typeof audioBase64 !== 'string') {
    return res.status(200).json({ status: 'ok', text: '', model: 'empty' });
  }

  const now = Date.now();
  if (now < transcribeCooldownUntil) {
    return res.status(200).json({
      status: 'paused',
      text: '',
      retryAfterMs: Math.max(10_000, transcribeCooldownUntil - now),
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(200).json({ status: 'paused', text: '', retryAfterMs: 300_000 });
  }

  try {
    const cleanBase64 = audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '');
    const safeMime =
      typeof mimeType === 'string' && mimeType.startsWith('audio/')
        ? mimeType.split(';')[0]
        : 'audio/wav';

    if (safeMime === 'audio/wav') {
      const rawWav = Buffer.from(cleanBase64, 'base64');
      if (rawWav.length > 44) {
        let peak = 0;
        let sumSq = 0;
        const sampleCount = Math.floor((rawWav.length - 44) / 2);
        for (let i = 44; i + 1 < rawWav.length; i += 2) {
          const s = rawWav.readInt16LE(i) / 32768;
          const a = Math.abs(s);
          if (a > peak) peak = a;
          sumSq += s * s;
        }
        const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
        if (rms < 0.0022 && peak < 0.015) {
          return res.status(200).json({ status: 'ok', text: '', model: 'vad-silence-skip' });
        }
      }
    }

    const vocabList = Array.isArray(customVocabulary)
      ? customVocabulary
          .map((v) => String(v || '').trim())
          .filter((v) => v.length >= 2 && v.length <= 48)
          .slice(0, 25)
      : [];
    const contextText =
      typeof previousContext === 'string' ? previousContext.replace(/\s+/g, ' ').trim().slice(-180) : '';

    const prompt = [
      'Listen carefully to the spoken speech in this audio clip and produce a clean, accurate, verbatim transcript.',
      language && language !== 'auto'
        ? `Expected language: ${String(language).trim()}.`
        : 'Detect the exact spoken language automatically and write it in that same language.',
      vocabList.length > 0 ? `Names & domain vocabulary for exact spelling: ${vocabList.join(', ')}.` : '',
      contextText
        ? `Immediately preceding context (for continuity & spelling only — NEVER repeat these words): "${contextText}"`
        : '',
      'Transcribe ONLY what is clearly spoken in this clip. Never invent words, never translate, and return empty text if there is only background noise, breaths, clicks, or silence.',
      'Output ONLY the spoken words with proper punctuation and capitalization — no timestamps, no speaker prefixes, no commentary.',
    ]
      .filter(Boolean)
      .join(' ');

    const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms)),
      ]);

    const audioPart = {
      inlineData: {
        mimeType: safeMime,
        data: cleanBase64,
      },
    };

    const callTranscribe = async (modelId: string) => {
      const response = await ai.models.generateContent({
        model: modelId,
        contents: { parts: [audioPart, { text: prompt }] },
        ...(modelId === 'gemini-3.5-transcribe' ? {} : { config: { temperature: 0 } }),
      });
      return (response.text || '').trim();
    };

    let raw = '';
    let usedModel = 'gemini-3.5-transcribe';
    try {
      raw = await withTimeout(callTranscribe('gemini-3.5-transcribe'), 9500, 'TRANSCRIBE');
    } catch (primaryErr) {
      if (isRateLimitError(primaryErr)) {
        transcribeCooldownUntil = Date.now() + 45_000;
        return res.status(200).json({ status: 'paused', text: '', retryAfterMs: 45_000 });
      }
      if (isModelUnavailableError(primaryErr)) {
        usedModel = 'gemini-3.1-flash-lite';
        raw = await withTimeout(callTranscribe(usedModel), 9500, 'TRANSCRIBE_FALLBACK');
      } else {
        throw primaryErr;
      }
    }

    const normalized = sanitizeTranscriptOutput(raw);
    return res.status(200).json({ status: 'ok', text: normalized, model: usedModel });
  } catch (err) {
    const { status, message } = extractGeminiError(err, 'Audio transcription paused');
    if (status === 429) {
      transcribeCooldownUntil = Date.now() + 45_000;
      return res.status(200).json({ status: 'paused', text: '', retryAfterMs: 45_000 });
    }
    console.warn('[api/ai/transcribe] Gemini notice:', message);
    transcribeCooldownUntil = Date.now() + 20_000;
    return res.status(200).json({ status: 'paused', text: '', retryAfterMs: 20_000 });
  }
}
