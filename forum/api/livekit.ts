import {
  handleProtectedEgressStart,
  handleProtectedEgressStop,
  handleProtectedEndRoom,
  handleProtectedMuteTrack,
  handleProtectedRemoveParticipant,
  handleProtectedTokenRequest,
} from './_livekitHandlers';

function resolveAction(req: any): string {
  const qAction = req?.query?.action;
  if (typeof qAction === 'string' && qAction.trim()) {
    return qAction.trim().toLowerCase();
  }
  const rawUrl = String(req?.url || '').split('?')[0];
  const match = rawUrl.match(/\/api\/livekit\/([^/?#]+)/i);
  if (match?.[1]) {
    return decodeURIComponent(match[1]).trim().toLowerCase();
  }
  return '';
}

function normalizeJsonBody(req: any) {
  if (req && typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      if (parsed && typeof parsed === 'object') {
        req.body = parsed;
      }
    } catch {}
  }
}

export default async function handler(req: any, res: any) {
  normalizeJsonBody(req);
  const action = resolveAction(req);

  switch (action) {
    case 'token':
    case 'get-participant-token':
      return handleProtectedTokenRequest(req, res);
    case 'end-room':
      return handleProtectedEndRoom(req, res);
    case 'mute-track':
      return handleProtectedMuteTrack(req, res);
    case 'egress-start':
      return handleProtectedEgressStart(req, res);
    case 'egress-stop':
      return handleProtectedEgressStop(req, res);
    case 'remove-participant':
      return handleProtectedRemoveParticipant(req, res);
    default:
      return res.status(404).json({ error: `Unknown LiveKit action: ${action || 'none'}` });
  }
}
