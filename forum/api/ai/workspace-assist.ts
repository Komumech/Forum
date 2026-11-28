import { GoogleGenAI, ThinkingLevel } from '@google/genai';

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

async function generateTextWithResilience(ai: GoogleGenAI, promptText: string): Promise<string> {
  const withTimeout = <T,>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
    Promise.race([
      promise,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms)),
    ]);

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

  try {
    return await withTimeout(attemptModel('gemini-4-hydrogen', true), 4200, 'PRIMARY');
  } catch (firstErr) {
    const errMsg = String((firstErr as any)?.message || firstErr || '').toLowerCase();
    if (errMsg.includes('429') || errMsg.includes('resource_exhausted') || errMsg.includes('quota')) {
      throw firstErr;
    }
    return await withTimeout(attemptModel('gemini-3.1-flash-lite', false), 5200, 'FALLBACK');
  }
}

let workspaceAssistCooldownUntil = 0;

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(200).json({ status: 'paused', retryAfterMs: 60000 });
  }

  const body = parseRequestBody(req);
  const { content, instruction, action, fileName } = body;
  const rawContent = typeof content === 'string' ? content : '';
  const cleanInstruction = typeof instruction === 'string' ? instruction.trim() : '';

  if (rawContent.startsWith('data:')) {
    return res.status(200).json({ status: 'paused', retryAfterMs: 5000 });
  }
  if (!rawContent.trim() && !cleanInstruction) {
    return res.status(200).json({ status: 'paused', retryAfterMs: 5000 });
  }

  const now = Date.now();
  if (now < workspaceAssistCooldownUntil) {
    return res.status(200).json({
      status: 'paused',
      retryAfterMs: Math.max(15000, workspaceAssistCooldownUntil - now),
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(200).json({ status: 'paused', retryAfterMs: 300_000 });
  }

  try {
    let taskPrompt = '';
    switch (action) {
      case 'improve':
        taskPrompt =
          'Improve the clarity, precision, and professional tone of this text. Keep the core meaning intact while making it clean, succinct, and natural:';
        break;
      case 'fix':
        taskPrompt =
          'Fix all grammar, spelling, punctuation, and syntax errors in this text while preserving the original structure:';
        break;
      case 'summarize':
        taskPrompt = 'Summarize the key points in this document concisely using structured bullet points:';
        break;
      case 'format':
        taskPrompt =
          'Clean up and format this content neatly with clean headers, bullet points, or code blocks where appropriate:';
        break;
      default:
        taskPrompt = cleanInstruction
          ? `Perform the following editing or writing task: ${cleanInstruction}`
          : 'Improve and polish this text:';
    }

    const clippedContent = rawContent.slice(0, 24000);
    const fullPrompt = clippedContent.trim()
      ? `${taskPrompt}
File: ${fileName || 'document.txt'}

Content to process:
\`\`\`
${clippedContent}
\`\`\`

Return ONLY the processed text replacement without introductory greetings or meta-commentary.`
      : `${taskPrompt}
File: ${fileName || 'document.txt'}

Return ONLY the generated document content without introductory greetings or meta-commentary.`;

    const resultText = await generateTextWithResilience(ai, fullPrompt);
    return res.status(200).json({
      status: 'success',
      source: 'gemini',
      result: resultText,
    });
  } catch (err) {
    const { status, message } = extractGeminiError(err, 'Workspace assist paused');
    console.warn('[api/ai/workspace-assist] Gemini paused:', message);
    const pauseMs = status === 429 ? 180_000 : 45_000;
    workspaceAssistCooldownUntil = Date.now() + pauseMs;
    return res.status(200).json({ status: 'paused', retryAfterMs: pauseMs });
  }
}
