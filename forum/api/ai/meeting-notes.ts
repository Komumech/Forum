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

let meetingNotesCooldownUntil = 0;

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
  const { transcript, existingNotes, meetingTitle, formatType, participants, duration } = body;

  if (!transcript && !existingNotes) {
    return res.status(200).json({ status: 'paused', retryAfterMs: 5000 });
  }

  const now = Date.now();
  if (now < meetingNotesCooldownUntil) {
    return res.status(200).json({
      status: 'paused',
      retryAfterMs: Math.max(15000, meetingNotesCooldownUntil - now),
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(200).json({ status: 'paused', retryAfterMs: 300_000 });
  }

  const attendeesList =
    Array.isArray(participants) && participants.length > 0 ? participants.join(', ') : 'Meeting Attendees';
  const dateLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const safeTitle = String(meetingTitle || 'Meeting Session').slice(0, 140);
  const clippedTranscript = transcript ? String(transcript).slice(-28000) : '';
  const clippedNotes = existingNotes ? String(existingNotes).slice(-8000) : '';

  const sourceContent = [
    clippedTranscript ? `Spoken Transcript & Chat:\n${clippedTranscript}` : '',
    clippedNotes ? `Manual Notes:\n${clippedNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  let formatInstructions = '';
  if (formatType === 'action_items') {
    formatInstructions = `Extract a clean, specific checklist of Action Items & Decisions from the session:
# Action Items: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Action Items & Owners
- [ ] **[Speaker / Assignee]**: Exact concrete task, deadline or follow-up mentioned

## Key Decisions
- Concrete decisions made, attributed to who proposed/confirmed them`;
  } else if (formatType === 'summary') {
    formatInstructions = `Generate a crisp executive summary in Markdown (under 600 words):
# Meeting Summary: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Executive Overview
(2-4 clear sentences summarizing the goal and outcome of the meeting)

## Key Points by Speaker
- **Speaker Name**: Specific points, updates, or ideas they shared

## Decisions & Next Steps
- [ ] **Owner**: Clear next steps or deliverables`;
  } else {
    formatInstructions = `Generate comprehensive, cleanly formatted AI Meeting Notes in Markdown preserving exact speaker attribution (under 900 words):
# AI Meeting Notes: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Executive Overview
(Concise summary of the discussion and primary outcomes)

## Discussion Breakdown (Speaker Highlights)
- **Speaker Name**: Detailed summary of what they said and raised

## Key Decisions
- Explicit alignments or conclusions reached

## Action Items
- [ ] **Owner**: Specific deliverable or follow-up task

## Notable Context & Open Questions
- Any unresolved topics, links, or notes`;
  }

  try {
    const prompt = `You are an expert executive meeting assistant. Transform the following real meeting conversation into clean, accurate, well-structured GitHub-flavored Markdown. Only report facts, topics, quotes, and tasks present in the source content — attribute points accurately to the named speakers.

Meeting Title: ${safeTitle}
Attendees: ${attendeesList}
${duration ? `Duration: ${duration}` : ''}

"""
${sourceContent}
"""

Required Format:
${formatInstructions}

Return ONLY the formatted Markdown document without extra preamble or code fences.`;

    const outputText = await generateTextWithResilience(ai, prompt);
    return res.status(200).json({
      status: 'success',
      source: 'gemini',
      notes: outputText,
      summary: outputText,
      result: outputText,
    });
  } catch (err) {
    const { status, message } = extractGeminiError(err, 'AI notes paused');
    console.warn('[api/ai/meeting-notes] Gemini paused:', message);
    const pauseMs = status === 429 ? 180_000 : 45_000;
    meetingNotesCooldownUntil = Date.now() + pauseMs;
    return res.status(200).json({ status: 'paused', retryAfterMs: pauseMs });
  }
}
