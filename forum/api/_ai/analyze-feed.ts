import {
  evaluateProviderStatus,
  getGeminiClient,
  isProviderConfigured,
  parseRequestBody,
  recordProviderFailure,
  recordProviderSuccess,
  reserveProviderSlot,
  syncAllQuotaDocsFromFirestore,
} from './_multiProvider.js';

function isRateLimitMessage(err: unknown): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  );
}

async function callGroqVision(base64Data: string, promptText: string): Promise<any> {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) throw new Error('GROQ_NOT_CONFIGURED');

  const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      model: 'meta-llama/llama-4-scout-17b-16e-instruct',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: promptText },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Data}` } },
          ],
        },
      ],
      temperature: 0.1,
      max_tokens: 512,
    }),
  });
  const retryAfterHeader = resp.headers.get('retry-after');
  const rawBody = await resp.text().catch(() => '');
  if (!resp.ok) {
    const err = new Error(`GROQ_VISION_${resp.status}: ${rawBody.slice(0, 200)}`);
    (err as any).statusCode = resp.status;
    (err as any).retryAfterHeader = retryAfterHeader;
    throw err;
  }
  const parsed = JSON.parse(rawBody);
  const content = String(parsed?.choices?.[0]?.message?.content || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(content);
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

  await syncAllQuotaDocsFromFirestore(false);

  const now = Date.now();
  const geminiStatus = evaluateProviderStatus('gemini', now);
  const groqStatus = evaluateProviderStatus('groq', now);
  const ai = getGeminiClient();
  const hasGemini = Boolean(ai) && isProviderConfigured('gemini');
  const hasGroq = isProviderConfigured('groq');

  if (!hasGemini && !hasGroq) {
    return res.status(200).json({ status: 'paused', enhancements: null, retryAfterMs: 300_000 });
  }

  if (geminiStatus.status !== 'ready' && groqStatus.status !== 'ready') {
    const retryAfterMs = Math.max(
      15_000,
      Math.min(
        hasGemini ? geminiStatus.remainingMs || 60_000 : 300_000,
        hasGroq ? groqStatus.remainingMs || 60_000 : 300_000
      )
    );
    return res.status(200).json({ status: 'paused', enhancements: null, retryAfterMs });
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

  const callGeminiVision = async (modelId: string) => {
    if (!ai) throw new Error('GEMINI_NOT_CONFIGURED');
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

  if (hasGemini && geminiStatus.status === 'ready') {
    await reserveProviderSlot('gemini', 'gemini-4-hydrogen', true);
    try {
      let parsed: any;
      let usedModel = 'gemini-4-hydrogen';
      try {
        parsed = await withTimeout(callGeminiVision('gemini-4-hydrogen'), 11_000, 'PRIMARY');
      } catch (firstErr) {
        if (isRateLimitMessage(firstErr)) throw firstErr;
        usedModel = 'gemini-3.5-flash-lite';
        parsed = await withTimeout(callGeminiVision('gemini-3.5-flash-lite'), 11_000, 'FALLBACK');
      }
      await recordProviderSuccess('gemini', usedModel, true);
      return res.status(200).json({ status: 'success', source: 'gemini', model: usedModel, enhancements: parsed });
    } catch (err: any) {
      await recordProviderFailure('gemini', err, 'gemini-4-hydrogen');
    }
  }

  if (hasGroq && evaluateProviderStatus('groq', Date.now()).status === 'ready') {
    await reserveProviderSlot('groq', 'meta-llama/llama-4-scout-17b-16e-instruct', true);
    try {
      const parsed = await callGroqVision(base64Data, promptText);
      await recordProviderSuccess('groq', 'meta-llama/llama-4-scout-17b-16e-instruct', true);
      return res.status(200).json({
        status: 'success',
        source: 'groq',
        model: 'meta-llama/llama-4-scout-17b-16e-instruct',
        enhancements: parsed,
      });
    } catch (err: any) {
      await recordProviderFailure('groq', err, 'meta-llama/llama-4-scout-17b-16e-instruct');
    }
  }

  const nextCheck = Math.max(
    20_000,
    Math.min(
      hasGemini ? evaluateProviderStatus('gemini', Date.now()).remainingMs || 60_000 : 300_000,
      hasGroq ? evaluateProviderStatus('groq', Date.now()).remainingMs || 60_000 : 300_000
    )
  );
  return res.status(200).json({ status: 'paused', enhancements: null, retryAfterMs: nextCheck });
}
