import { parseRequestBody, transcribeAudioResilient } from './_multiProvider.js';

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

  try {
    const result = await transcribeAudioResilient({
      audioBase64,
      mimeType,
      language,
      previousContext,
      customVocabulary,
    });
    return res.status(200).json(result);
  } catch (err: any) {
    console.warn('[api/ai/transcribe] Unexpected error:', err?.message || err);
    return res.status(200).json({ status: 'paused', text: '', retryAfterMs: 15_000 });
  }
}
