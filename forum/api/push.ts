import {
  handleAdminBugAlert,
  handleAdminPushStatus,
  handleAdminPushSubscribe,
  handleAdminPushTest,
  handlePushSend,
  handlePushSubscribe,
  handleVapidPublicKey,
} from './_webPush';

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
  const action = resolveAction(req);

  switch (action) {
    case 'vapid-public-key':
      return handleVapidPublicKey(req, res);
    case 'subscribe':
      return handlePushSubscribe(req, res);
    case 'send':
      return handlePushSend(req, res);
    case 'admin-status':
      return handleAdminPushStatus(req, res);
    case 'admin-subscribe':
      return handleAdminPushSubscribe(req, res);
    case 'admin-test':
      return handleAdminPushTest(req, res);
    case 'admin-bug-alert':
      return handleAdminBugAlert(req, res);
    default:
      return res.status(404).json({ error: `Unknown push action: ${action || 'none'}` });
  }
}
