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

let analyzeFeedCooldownUntil = 0;

function isRateLimitMessage(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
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
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = parseRequestBody(req);
  const { imageBase64 } = body;
  if (!imageBase64) {
    return res.status(400).json({ error: 'Missing imageBase64 snapshot' });
  }

  const now = Date.now();
  if (now < analyzeFeedCooldownUntil) {
    return res.status(200).json({
      status: 'paused',
      enhancements: null,
      retryAfterMs: Math.max(30_000, analyzeFeedCooldownUntil - now),
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(200).json({ status: 'paused', enhancements: null, retryAfterMs: 300_000 });
  }

  const base64Data = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const promptText = `You are an expert computational photography engineer and video colorist analyzing this webcam feed snapshot in real-time.
Evaluate the lighting and complexion conditions:
1. Is the scene underexposed / dark, overexposed, backlit (bright background, dim face), or normal?
2. Does the scene have a warm/yellow tungsten bulb cast, cool blue fluorescent shadow, or natural daylight?
3. What are the optimal color correction values?

Respond ONLY with valid JSON in this exact structure without markdown fences:
{
  "sceneCondition": "lowlight" | "backlit" | "normal" | "overexposed" | "warm_cast" | "cool_cast",
  "brightness": number between 90 and 135,
  "contrast": number between 95 and 125,
  "saturation": number between 100 and 125,
  "warmth": number between -15 and 15,
  "shadowLift": number between 0 and 35,
  "skinSmoothing": number between 0 and 100,
  "diagnosis": "Short 1-sentence explanation of detected lighting and what was adjusted"
}`;

  const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms)),
    ]);

  const callModel = async (modelId: string) => {
    const response = await ai.models.generateContent({
      model: modelId,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: 'image/jpeg',
              data: base64Data,
            },
          },
          { text: promptText },
        ],
      },
      config: {
        responseMimeType: 'application/json',
      },
    });
    const raw = (response.text || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!raw) throw new Error('EMPTY_MODEL_RESPONSE');
    return JSON.parse(raw);
  };

  try {
    let parsed: any;
    try {
      parsed = await withTimeout(callModel('gemini-4-hydrogen'), 4000, 'PRIMARY');
    } catch (firstErr) {
      if (isRateLimitMessage(firstErr)) throw firstErr;
      parsed = await withTimeout(callModel('gemini-3.1-flash-lite'), 5000, 'FALLBACK');
    }

    return res.status(200).json({
      status: 'success',
      source: 'gemini',
      enhancements: parsed,
    });
  } catch (err) {
    const { status, message } = extractGeminiError(err, 'Frame analysis paused');
    if (status === 429) {
      analyzeFeedCooldownUntil = Date.now() + 5 * 60 * 1000;
      return res.status(200).json({ status: 'paused', enhancements: null, retryAfterMs: 300_000 });
    }
    console.warn('[api/ai/analyze-feed] Gemini notice:', message);
    return res.status(200).json({ status: 'paused', enhancements: null, retryAfterMs: 120_000 });
  }
}
