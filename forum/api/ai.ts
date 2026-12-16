import analyzeFeedHandler from './_ai/analyze-feed';
import meetingNotesHandler from './_ai/meeting-notes';
import statusHandler from './_ai/status';
import transcribeHandler from './_ai/transcribe';
import workspaceAssistHandler from './_ai/workspace-assist';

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
  const action = resolveAction(req);

  switch (action) {
    case 'analyze-feed':
      return analyzeFeedHandler(req, res);
    case 'meeting-notes':
      return meetingNotesHandler(req, res);
    case 'workspace-assist':
      return workspaceAssistHandler(req, res);
    case 'transcribe':
      return transcribeHandler(req, res);
    case 'status':
      return statusHandler(req, res);
    default:
      return res.status(404).json({ error: `Unknown AI action: ${action || 'none'}` });
  }
}
