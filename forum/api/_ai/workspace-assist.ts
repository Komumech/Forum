import { generateChunkedAiDocument, generateRoundRobinText, parseRequestBody } from './_multiProvider.js';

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
  const { content, instruction, action, fileName, model, preferredModel } = body;
  const rawContent = typeof content === 'string' ? content : '';
  const cleanInstruction = typeof instruction === 'string' ? instruction.trim() : '';
  const chosenModel = typeof preferredModel === 'string' && preferredModel.trim()
    ? preferredModel.trim()
    : typeof model === 'string' && model.trim()
      ? model.trim()
      : 'auto';

  if (rawContent.startsWith('data:')) {
    return res.status(200).json({ status: 'paused', retryAfterMs: 5000 });
  }
  if (!rawContent.trim() && !cleanInstruction) {
    return res.status(200).json({ status: 'paused', retryAfterMs: 5000 });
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

    const safeFile = String(fileName || 'document.txt').slice(0, 120);
    const systemPrompt = 'You are a precise technical and executive writing assistant.';

    if (!rawContent.trim()) {
      const prompt = `${taskPrompt}\nFile: ${safeFile}\n\nReturn ONLY the generated document content without introductory greetings or meta-commentary.`;
      const generated = await generateRoundRobinText({
        systemPrompt,
        prompt,
        preferredModel: chosenModel,
        temperature: 0.2,
        maxTokens: 1_250,
      });

      return res.status(200).json({
        status: 'success',
        source: generated.provider,
        model: generated.model,
        chunksProcessed: 1,
        cached: false,
        switchedFrom: generated.switchedFrom,
        result: generated.text,
      });
    }

    const clippedContent = rawContent.slice(0, 26000);
    const generated = await generateChunkedAiDocument({
      cacheScope: `workspace-assist:${action || 'custom'}:${cleanInstruction}:${safeFile}`,
      sourceText: clippedContent,
      systemPrompt,
      preferredModel: chosenModel,
      temperature: 0.2,
      maxOutputTokens: 1_250,
      maxChunks: 6,
      buildChunkPrompt: (chunkText, chunkIndex, totalChunks) => `${taskPrompt}
File: ${safeFile}${totalChunks > 1 ? ` (Part ${chunkIndex + 1} of ${totalChunks})` : ''}

Content to process:
\`\`\`
${chunkText}
\`\`\`

Return ONLY the processed text replacement without introductory greetings or meta-commentary.`,
      ...(action === 'summarize'
        ? {
            buildSynthesisPrompt: (chunkOutputs) => `Combine these section summaries of "${safeFile}" into one concise, well-structured summary using clean bullet points:

${chunkOutputs.map((out, idx) => `--- Part ${idx + 1} ---\n${out}`).join('\n\n')}

Return ONLY the final bulleted summary without meta-commentary.`,
          }
        : {
            joinChunksDirectly: (chunkOutputs) => chunkOutputs.join('\n\n'),
          }),
    });

    return res.status(200).json({
      status: 'success',
      source: generated.provider,
      model: generated.model,
      chunksProcessed: generated.chunksProcessed,
      cached: generated.cached,
      switchedFrom: generated.switchedFrom,
      result: generated.text,
    });
  } catch (err: any) {
    const code = err?.code;
    const msg = String(err?.message || err || 'Workspace assist paused');
    console.warn('[api/ai/workspace-assist] Providers paused:', msg.slice(0, 200));
    const retryAfterMs =
      code === 'NO_PROVIDERS'
        ? 300_000
        : Math.max(4_000, Number(err?.retryAfterMs) || (msg.includes('429') ? 30_000 : 12_000));
    return res.status(200).json({
      status: 'paused',
      code: code || 'ALL_COOLING',
      retryAfterMs,
      message:
        code === 'ALL_COOLING'
          ? `Models are cooling on their global timer (${Math.ceil(retryAfterMs / 1000)}s left).`
          : 'Writing assist is temporarily busy. Switch models or try again in a few seconds.',
    });
  }
}
