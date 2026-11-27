import { GoogleGenAI } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;
let cachedTranscribeClient: GoogleGenAI | null = null;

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

function getTranscribeClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!cachedTranscribeClient) {
    cachedTranscribeClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1alpha',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTranscribeClient;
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
    .replace(/^(\[[^\]]*\]|\([^)]*\))\s*/g, '')
    .replace(/^(?:transcript|speaker\s*\d*|audio)\s*:\s*/i, '')
    .trim();

  if (
    !cleaned ||
    /^(no speech|silence|inaudible|background noise|music|applause|laughter|none|empty|subtitles by.*|thanks for watching\.?|thank you for watching\.?|\.+)$/i.test(
      cleaned
    )
  ) {
    return '';
  }
  return cleaned;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = parseRequestBody(req);
  const { audioBase64, mimeType, language, previousContext, customVocabulary } = body;
  if (!audioBase64 || typeof audioBase64 !== 'string') {
    return res.status(400).json({ error: 'Missing audioBase64 payload' });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({ error: 'Gemini API key is not configured on this server.' });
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
        for (let i = 44; i + 1 < rawWav.length; i += 2) {
          const sample = Math.abs(rawWav.readInt16LE(i)) / 32768;
          if (sample > peak) peak = sample;
          if (peak >= 0.006) break;
        }
        if (peak < 0.006) {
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
      'Transcribe all clear human speech in this audio clip accurately and verbatim.',
      language
        ? `Language hint: ${String(language).trim()}.`
        : 'Automatically detect the spoken language or accent.',
      vocabList.length > 0 ? `Relevant names or terms: ${vocabList.join(', ')}.` : '',
      contextText
        ? `Prior context (DO NOT repeat this; use only for spelling and sentence flow): "${contextText}"`
        : '',
      'If the clip contains only silence, breathing, tapping, or background noise with no clear spoken words, return an empty string "".',
      'Return ONLY the spoken words with natural punctuation and capitalization—no brackets, timestamps, labels, or commentary.',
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

    const callTranscribe = async (modelId: string, client: GoogleGenAI = ai) => {
      const response = await client.models.generateContent({
        model: modelId,
        contents: { parts: [audioPart, { text: prompt }] },
        ...(modelId === 'gemini-3.5-transcribe' ? {} : { config: { temperature: 0 } }),
      });
      return (response.text || '').trim();
    };

    let raw = '';
    let usedModel = '';
    let lastErr: unknown = null;
    const transcribeClient = getTranscribeClient() || ai;
    const attempts: Array<{ model: string; client: GoogleGenAI }> = [
      { model: 'gemini-3.5-transcribe', client: transcribeClient },
      { model: 'gemini-4-hydrogen', client: ai },
      { model: 'gemini-3.1-flash-lite', client: ai },
    ];
    for (const attempt of attempts) {
      try {
        raw = await withTimeout(callTranscribe(attempt.model, attempt.client), 10000, attempt.model.toUpperCase());
        usedModel = attempt.model;
        lastErr = null;
        break;
      } catch (modelErr) {
        lastErr = modelErr;
      }
    }
    if (lastErr) {
      throw lastErr;
    }

    const normalized = sanitizeTranscriptOutput(raw);
    return res.status(200).json({ status: 'ok', text: normalized, model: usedModel });
  } catch (err) {
    const { status, message } = extractGeminiError(err, 'Audio transcription failed');
    console.warn('[api/ai/transcribe] Gemini error:', message);
    return res.status(status).json({ error: message });
  }
}
