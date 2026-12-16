import { GoogleGenAI, ThinkingLevel } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI | null {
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

export function extractGeminiError(err: unknown, fallbackMessage: string): { status: number; message: string } {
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

export async function generateWithResilience(
  ai: GoogleGenAI,
  promptText: string
): Promise<string> {
  const attemptModel = async (modelId: string, useLowThinking: boolean) => {
    const resp = await ai.models.generateContent({
      model: modelId,
      contents: promptText,
      config: useLowThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : undefined,
    });
    const text = resp.text?.trim() || '';
    if (!text) throw new Error('EMPTY_MODEL_RESPONSE');
    return text;
  };

  const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms)),
    ]);

  try {
    return await withTimeout(attemptModel('gemini-4-hydrogen', true), 4500, 'PRIMARY');
  } catch {
    return await withTimeout(attemptModel('gemini-3.1-flash-lite', false), 6500, 'FALLBACK');
  }
}
