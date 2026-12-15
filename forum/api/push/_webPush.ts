import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';
import {
  FIRESTORE_BASE,
  applyProtectedCors,
  checkSlidingRateLimit,
  getClientIp,
  verifyFirebaseBearer,
} from '../_livekitAuth';

export interface WebPushSubscriptionInput {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

interface VapidBundle {
  configured: boolean;
  publicKey: string;
  privateKey: string;
  subject: string;
}

const LOCAL_VAPID_CACHE_PATH = path.join(process.cwd(), '.vapid-dev.json');
let cachedVapid: VapidBundle | null = null;

export function getVapidConfig(): VapidBundle {
  if (cachedVapid && cachedVapid.configured) {
    return cachedVapid;
  }

  const envPub = (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:notifications@komu-forum.vercel.app').trim();

  if (envPub && envPriv) {
    cachedVapid = {
      configured: true,
      publicKey: envPub,
      privateKey: envPriv,
      subject,
    };
    return cachedVapid;
  }

  // Local non-Vercel development convenience: persist a local dev VAPID keypair so background push works out of the box
  if (!process.env.VERCEL) {
    try {
      if (fs.existsSync(LOCAL_VAPID_CACHE_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(LOCAL_VAPID_CACHE_PATH, 'utf8'));
        if (typeof parsed?.publicKey === 'string' && typeof parsed?.privateKey === 'string') {
          cachedVapid = {
            configured: true,
            publicKey: parsed.publicKey,
            privateKey: parsed.privateKey,
            subject,
          };
          return cachedVapid;
        }
      }
      const generated = generateVAPIDKeys();
      fs.writeFileSync(
        LOCAL_VAPID_CACHE_PATH,
        JSON.stringify({ publicKey: generated.publicKey, privateKey: generated.privateKey }, null, 2),
        'utf8'
      );
      cachedVapid = {
        configured: true,
        publicKey: generated.publicKey,
        privateKey: generated.privateKey,
        subject,
      };
      return cachedVapid;
    } catch {}
  }

  return {
    configured: false,
    publicKey: '',
    privateKey: '',
    subject,
  };
}

function getSealKey(vapidPrivateKey: string): Buffer {
  const baseSecret = `${vapidPrivateKey}:${process.env.LIVEKIT_API_SECRET || 'komu-forum-push-seal-v1'}`;
  return crypto.createHash('sha256').update(baseSecret).digest();
}

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 24);
}

function sealSubscription(sub: WebPushSubscriptionInput, vapidPrivateKey: string): string {
  const key = getSealKey(vapidPrivateKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = JSON.stringify({
    eh: hashEndpoint(sub.endpoint),
    sub,
  });
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    eh: hashEndpoint(sub.endpoint),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: enc.toString('base64'),
  });
}

function unsealSubscription(sealedEntry: string, vapidPrivateKey: string): { eh: string; sub: WebPushSubscriptionInput } | null {
  try {
    const parsed = JSON.parse(sealedEntry);
    if (parsed?.v !== 1 || !parsed?.iv || !parsed?.tag || !parsed?.ct) return null;
    const key = getSealKey(vapidPrivateKey);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(parsed.ct, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    const obj = JSON.parse(dec);
    if (!obj?.sub?.endpoint || !obj?.sub?.keys?.p256dh || !obj?.sub?.keys?.auth) return null;
    return { eh: String(obj.eh || hashEndpoint(obj.sub.endpoint)), sub: obj.sub };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: any): string {
  const auth = String(req?.headers?.authorization || '').trim();
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || '';
}

async function readPushMailbox(uid: string, bearerToken: string): Promise<string[]> {
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/pushMailboxes/${encodeURIComponent(uid)}`, {
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!resp.ok) return [];
    const doc = await resp.json();
    const values = doc?.fields?.sealedSubscriptions?.arrayValue?.values;
    if (!Array.isArray(values)) return [];
    return values
      .map((v: any) => (typeof v?.stringValue === 'string' ? v.stringValue : ''))
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function writePushMailbox(uid: string, bearerToken: string, sealedList: string[]): Promise<boolean> {
  const trimmed = sealedList.slice(-10);
  const resp = await fetch(`${FIRESTORE_BASE}/pushMailboxes/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${bearerToken}`,
    },
    signal: AbortSignal.timeout(4000),
    body: JSON.stringify({
      fields: {
        uid: { stringValue: uid },
        sealedSubscriptions: {
          arrayValue: {
            values: trimmed.map((s) => ({ stringValue: s })),
          },
        },
        updatedAtMs: { integerValue: String(Date.now()) },
      },
    }),
  });
  return resp.ok;
}

export function parseJsonBody(req: any): Record<string, any> {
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

export async function handleVapidPublicKey(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'GET, OPTIONS')) return;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const vapid = getVapidConfig();
  return res.status(200).json({
    configured: vapid.configured,
    publicKey: vapid.configured ? vapid.publicKey : '',
  });
}

export async function handlePushSubscribe(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'POST, DELETE, OPTIONS')) return;

  const ip = getClientIp(req);
  const rl = checkSlidingRateLimit(`push-sub:${ip}`, 40, 60_000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'Too many subscription updates. Try again shortly.' });
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status !== 'valid') {
    return res.status(401).json({ error: 'Sign in required to manage push notifications.' });
  }

  const vapid = getVapidConfig();
  if (!vapid.configured) {
    return res.status(200).json({ status: 'unconfigured', saved: false });
  }

  const bearerToken = extractBearerToken(req);
  const body = parseJsonBody(req);
  const uid = authResult.user.uid;

  if (req.method === 'DELETE' || body.action === 'unsubscribe') {
    const endpoint = String(body.endpoint || '').trim();
    const existing = await readPushMailbox(uid, bearerToken);
    const targetHash = endpoint ? hashEndpoint(endpoint) : '';
    const nextList = endpoint
      ? existing.filter((entry) => {
          const decoded = unsealSubscription(entry, vapid.privateKey);
          return decoded ? decoded.eh !== targetHash : false;
        })
      : [];
    const ok = await writePushMailbox(uid, bearerToken, nextList);
    return res.status(ok ? 200 : 502).json({ status: ok ? 'removed' : 'error', count: nextList.length });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const sub = body.subscription as WebPushSubscriptionInput | undefined;
  if (
    !sub ||
    typeof sub.endpoint !== 'string' ||
    !sub.endpoint.startsWith('https://') ||
    !sub.keys?.p256dh ||
    !sub.keys?.auth
  ) {
    return res.status(400).json({ error: 'Invalid PushSubscription payload.' });
  }

  const existing = await readPushMailbox(uid, bearerToken);
  const newHash = hashEndpoint(sub.endpoint);
  const retained: string[] = [];

  for (const entry of existing) {
    const decoded = unsealSubscription(entry, vapid.privateKey);
    if (decoded && decoded.eh !== newHash) {
      retained.push(entry);
    }
  }

  retained.push(sealSubscription(sub, vapid.privateKey));
  const ok = await writePushMailbox(uid, bearerToken, retained.slice(-10));
  return res.status(ok ? 200 : 502).json({
    status: ok ? 'subscribed' : 'error',
    saved: ok,
    devices: Math.min(10, retained.length),
  });
}

export async function handlePushSend(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ip = getClientIp(req);
  const rl = checkSlidingRateLimit(`push-send:${ip}`, 60, 60_000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'Too many push requests.' });
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status !== 'valid') {
    return res.status(401).json({ error: 'Authentication required to dispatch notifications.' });
  }

  const vapid = getVapidConfig();
  if (!vapid.configured) {
    return res.status(200).json({ status: 'unconfigured', sent: 0 });
  }

  setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const bearerToken = extractBearerToken(req);
  const body = parseJsonBody(req);
  const recipientUids: string[] = Array.isArray(body.recipientUids)
    ? Array.from(
        new Set(
          body.recipientUids
            .map((id: any) => String(id || '').trim())
            .filter((id: string) => Boolean(id) && id.length <= 128)
        )
      ).slice(0, 30)
    : [];

  if (recipientUids.length === 0) {
    return res.status(200).json({ status: 'ok', sent: 0 });
  }

  const title = String(body.title || 'Komu Forum').slice(0, 120);
  const messageBody = String(body.body || 'You have a new update.').slice(0, 260);
  const url = String(body.url || '/dashboard').startsWith('/') ? String(body.url || '/dashboard').slice(0, 240) : '/dashboard';
  const tag = String(body.tag || `forum-${Date.now()}`).slice(0, 80);
  const soundId = String(body.soundId || 'forum-chime').slice(0, 40);

  const payloadStr = JSON.stringify({
    title,
    body: messageBody,
    url,
    tag,
    soundId,
    senderName: authResult.user.name || authResult.user.email || 'Forum Member',
    sentAtMs: Date.now(),
  });

  let sentCount = 0;
  let failedCount = 0;

  await Promise.allSettled(
    recipientUids.map(async (targetUid) => {
      const sealedEntries = await readPushMailbox(targetUid, bearerToken);
      if (sealedEntries.length === 0) return;

      const validRemaining: string[] = [];
      let shouldPruneOwn = false;

      await Promise.allSettled(
        sealedEntries.map(async (entry) => {
          const decoded = unsealSubscription(entry, vapid.privateKey);
          if (!decoded) return;
          try {
            await sendNotification(decoded.sub as any, payloadStr, {
              TTL: 60 * 60 * 12,
              urgency: 'high',
            });
            sentCount++;
            validRemaining.push(entry);
          } catch (err: any) {
            failedCount++;
            const statusCode = Number(err?.statusCode || 0);
            if (statusCode === 404 || statusCode === 410) {
              shouldPruneOwn = true;
            } else {
              validRemaining.push(entry);
            }
          }
        })
      );

      if (shouldPruneOwn && targetUid === authResult.user.uid) {
        await writePushMailbox(targetUid, bearerToken, validRemaining);
      }
    })
  );

  return res.status(200).json({
    status: 'ok',
    sent: sentCount,
    failed: failedCount,
  });
}
