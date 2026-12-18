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
  const rawReqUrl = String(req?.url || '');
  try {
    const parsed = new URL(rawReqUrl, 'http://localhost');
    const urlAction = parsed.searchParams.get('action');
    if (urlAction && urlAction.trim()) {
      return urlAction.trim().toLowerCase();
    }
    const match = parsed.pathname.match(/\/api\/push\/([^/?#]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1]).trim().toLowerCase();
    }
  } catch {
    const rawPath = rawReqUrl.split('?')[0];
    const match = rawPath.match(/\/api\/push\/([^/?#]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1]).trim().toLowerCase();
    }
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

function ensureResponseHelpers(res: any) {
  if (!res || typeof res.status === 'function') return res;
  res.status = (code: number) => {
    res.statusCode = code;
    return res;
  };
  if (typeof res.json !== 'function') {
    res.json = (payload: any) => {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify(payload));
      return res;
    };
  }
  if (typeof res.send !== 'function') {
    res.send = (payload: any) => {
      if (typeof payload === 'object' && payload !== null && !Buffer.isBuffer(payload)) {
        return res.json(payload);
      }
      res.end(payload ?? '');
      return res;
    };
  }
  return res;
}

export default async function handler(req: any, res: any) {
  ensureResponseHelpers(res);
  normalizeJsonBody(req);
  const action = resolveAction(req);

  try {
    switch (action) {
      case 'vapid-public-key':
        return await handleVapidPublicKey(req, res);
      case 'subscribe':
        return await handlePushSubscribe(req, res);
      case 'send':
        return await handlePushSend(req, res);
      case 'admin-status':
        return await handleAdminPushStatus(req, res);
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
    console.error(`[api/push] unhandled error for action="${action}":`, err);
    if (!res.headersSent) {
      return res.status(500).json({
        error: 'Push endpoint error',
        detail: String(err?.message || 'Unexpected error').slice(0, 160),
      });
    }
  }
}
