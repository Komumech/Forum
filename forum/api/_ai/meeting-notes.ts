import {
  extractStructuredActionsFromMarkdown,
  generateChunkedAiDocument,
  parseRequestBody,
} from './_multiProvider.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(200).json({ status: 'paused', retryAfterMs: 60000, message: 'Method not allowed.' });
  }

  const body = parseRequestBody(req);
  const { transcript, existingNotes, meetingTitle, formatType, participants, duration, model, preferredModel } = body;
  const chosenModel = typeof preferredModel === 'string' && preferredModel.trim()
    ? preferredModel.trim()
    : typeof model === 'string' && model.trim()
      ? model.trim()
      : 'auto';

  if (!transcript && !existingNotes) {
    return res.status(200).json({
      status: 'paused',
      retryAfterMs: 5000,
      message: 'Add notes or capture speech first so there is content to summarize.',
    });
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
    const systemPrompt =
      'You are an expert executive meeting assistant. Produce accurate, concise GitHub-flavored Markdown strictly grounded in the provided meeting transcript and notes.';

    const generated = await generateChunkedAiDocument({
      cacheScope: `meeting-notes:${formatType || 'full'}:${safeTitle}:${attendeesList}`,
      sourceText: sourceContent,
      systemPrompt,
      preferredModel: chosenModel,
      temperature: 0.2,
      maxOutputTokens: 1_250,
      maxChunks: 6,
      buildChunkPrompt: (chunkText, chunkIndex, totalChunks) => {
        if (totalChunks === 1) {
          return `Transform the following real meeting conversation into clean, accurate, well-structured GitHub-flavored Markdown. Only report facts, topics, quotes, and tasks present in the source content — attribute points accurately to the named speakers.

Meeting Title: ${safeTitle}
Attendees: ${attendeesList}
${duration ? `Duration: ${duration}` : ''}

"""
${chunkText}
"""

Required Format:
${formatInstructions}

Return ONLY the formatted Markdown document without extra preamble or wrapping code fences.`;
        }

        return `Extract concise structured meeting notes (highlights by speaker, decisions, and checklist action items) from Segment ${chunkIndex + 1} of ${totalChunks} of "${safeTitle}" (Attendees: ${attendeesList}). Only state facts explicitly present in this segment:

"""
${chunkText}
"""

Return crisp Markdown bullet points grouped under:
- Highlights
- Decisions
- Action Items (- [ ] **Owner**: task)`;
      },
      buildSynthesisPrompt: (chunkOutputs) => `Combine these extracted segment notes into one cohesive, deduplicated final Markdown document for "${safeTitle}".

Meeting Title: ${safeTitle}
Attendees: ${attendeesList}
${duration ? `Duration: ${duration}` : ''}

Segment Notes:
${chunkOutputs.map((out, idx) => `--- Segment ${idx + 1} ---\n${out}`).join('\n\n')}

Required Format:
${formatInstructions}

Return ONLY the final Markdown document without extra preamble or wrapping code fences.`,
    });

    const cleanedText = generated.text
      .replace(/^```(?:markdown|md)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const actions = extractStructuredActionsFromMarkdown(cleanedText);

    return res.status(200).json({
      status: 'success',
      source: generated.provider,
      model: generated.model,
      chunksProcessed: generated.chunksProcessed,
      cached: generated.cached,
      switchedFrom: generated.switchedFrom,
      notes: cleanedText,
      summary: cleanedText,
      result: cleanedText,
      actions,
    });
  } catch (err: any) {
    const code = err?.code;
    const msg = String(err?.message || err || 'AI notes temporarily busy');
    if (code === 'NO_PROVIDERS') {
      return res.status(200).json({
        status: 'paused',
        code: 'NO_PROVIDERS',
        retryAfterMs: 300_000,
        message: 'AI providers are not configured on this deployment yet.',
      });
    }
    const retryAfterMs = Math.max(4_000, Number(err?.retryAfterMs) || (msg.includes('429') ? 30_000 : 12_000));
    console.warn('[api/ai/meeting-notes] Providers cooling or busy:', msg.slice(0, 200));
    return res.status(200).json({
      status: 'paused',
      code: code || 'ALL_COOLING',
      retryAfterMs,
      message:
        code === 'ALL_COOLING'
          ? `All AI models are cooling on their global timer (${Math.ceil(retryAfterMs / 1000)}s left).`
          : 'AI summary is temporarily busy across providers. Please switch models or retry in a few seconds.',
    });
  }
}
