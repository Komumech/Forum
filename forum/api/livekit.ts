import {
  handleProtectedEgressStart,
  handleProtectedEgressStop,
  handleProtectedEndRoom,
  handleProtectedMuteTrack,
  handleProtectedRemoveParticipant,
} from './_livekitHandlers.js';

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
  try {
    normalizeJsonBody(req);
    const action = resolveAction(req);

    switch (action) {
      case 'end-room':
        return await handleProtectedEndRoom(req, res);
      case 'mute-track':
        return await handleProtectedMuteTrack(req, res);
      case 'egress-start':
        return await handleProtectedEgressStart(req, res);
      case 'egress-stop':
        return await handleProtectedEgressStop(req, res);
      case 'remove-participant':
        return await handleProtectedRemoveParticipant(req, res);
      default:
        return res.status(404).json({ error: `Unknown LiveKit action: ${action || 'none'}` });
    }
  } catch (err: any) {
    console.error('[api/livekit] Unhandled error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ error: err?.message || 'LiveKit service error.' });
    }
  }
}
