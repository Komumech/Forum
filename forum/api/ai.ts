import analyzeFeedHandler from './_ai/analyze-feed.js';
import meetingNotesHandler from './_ai/meeting-notes.js';
import statusHandler from './_ai/status.js';
import transcribeHandler from './_ai/transcribe.js';
import workspaceAssistHandler from './_ai/workspace-assist.js';

export const config = {
  maxDuration: 60,
};

function resolveAction(req: any): string {
  const qAction = req?.query?.action;
  if (typeof qAction === 'string' && qAction.trim()) {
    return qAction.trim().toLowerCase();
  }
  const rawUrl = String(req?.url || '').split('?')[0];
  const match = rawUrl.match(/\/api\/ai\/([^/?#]+)/i);
  if (match?.[1]) {
    return decodeURIComponent(match[1]).trim().toLowerCase();
  }
  return '';
}

export default async function handler(req: any, res: any) {
  try {
    const action = resolveAction(req);

    switch (action) {
      case 'analyze-feed':
        return await analyzeFeedHandler(req, res);
      case 'meeting-notes':
        return await meetingNotesHandler(req, res);
      case 'workspace-assist':
        return await workspaceAssistHandler(req, res);
      case 'transcribe':
        return await transcribeHandler(req, res);
      case 'status':
        return await statusHandler(req, res);
      default:
        return res.status(404).json({ error: `Unknown AI action: ${action || 'none'}` });
    }
  } catch (err: any) {
    console.error('[api/ai] Unhandled error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ error: err?.message || 'AI service error.' });
    }
  }
}
