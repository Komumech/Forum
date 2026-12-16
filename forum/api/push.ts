import {
  handleAdminBugAlert,
  handleAdminPushSubscribe,
  handleAdminPushTest,
  handlePushSend,
  handlePushSubscribe,
  handleVapidPublicKey,
} from './_webPush.js';

function resolveAction(req: any): string {
  const qAction = req?.query?.action;
  if (typeof qAction === 'string' && qAction.trim()) {
    return qAction.trim().toLowerCase();
  }
  const rawUrl = String(req?.url || '').split('?')[0];
  const match = rawUrl.match(/\/api\/push\/([^/?#]+)/i);
  if (match?.[1]) {
    return decodeURIComponent(match[1]).trim().toLowerCase();
  }
  return '';
}

export default async function handler(req: any, res: any) {
  try {
    const action = resolveAction(req);

    switch (action) {
      case 'vapid-public-key':
        return await handleVapidPublicKey(req, res);
      case 'subscribe':
        return await handlePushSubscribe(req, res);
      case 'send':
        return await handlePushSend(req, res);
      case 'admin-subscribe':
        return await handleAdminPushSubscribe(req, res);
      case 'admin-test':
        return await handleAdminPushTest(req, res);
      case 'admin-bug-alert':
        return await handleAdminBugAlert(req, res);
      default:
        return res.status(404).json({ error: `Unknown push action: ${action || 'none'}` });
    }
  } catch (err: any) {
    console.error('[api/push] Unhandled error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ error: err?.message || 'Push service error.' });
    }
  }
}
