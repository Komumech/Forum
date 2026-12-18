import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  FIRESTORE_BASE,
  applyProtectedCors,
  checkSlidingRateLimit,
  getClientIp,
  verifyFirebaseBearer,
} from './_livekitAuth';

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

function deriveDeterministicVapidPair(seedSecret: string): { publicKey: string; privateKey: string } | null {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const priv = crypto
        .createHash('sha256')
        .update(`komu-forum-vapid-v1:${seedSecret}:${attempt}`)
        .digest();
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.setPrivateKey(priv);
      const pub = ecdh.getPublicKey(null, 'uncompressed');
      if (pub.length === 65 && priv.length === 32) {
        return {
          publicKey: pub.toString('base64url'),
          privateKey: priv.toString('base64url'),
        };
      }
    } catch {}
  }
  return null;
}

function generateRandomVapidPair(): { publicKey: string; privateKey: string } {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey(null, 'uncompressed').toString('base64url'),
    privateKey: ecdh.getPrivateKey().toString('base64url'),
  };
}

function buildVapidJwt(
  endpoint: string,
  subject: string,
  publicKeyB64: string,
  privateKeyB64: string
): string {
  const parsed = new URL(endpoint);
  const audience = `${parsed.protocol}//${parsed.host}`;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const pubBuf = Buffer.from(publicKeyB64, 'base64url');
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) {
    throw new Error('Invalid VAPID public key');
  }
  const x = pubBuf.subarray(1, 33).toString('base64url');
  const y = pubBuf.subarray(33, 65).toString('base64url');

  const privKey = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', x, y, d: privateKeyB64 },
    format: 'jwk',
  });

  const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ aud: audience, exp, sub: subject })).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: privKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${signature.toString('base64url')}`;
}

function encryptWebPushPayload(sub: WebPushSubscriptionInput, payloadStr: string): Buffer {
  const uaPublic = Buffer.from(sub.keys.p256dh, 'base64url');
  const authSecret = Buffer.from(sub.keys.auth, 'base64url');
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid client p256dh key');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid client auth secret');
  }

  const localEcdh = crypto.createECDH('prime256v1');
  localEcdh.generateKeys();
  const asPublic = localEcdh.getPublicKey(null, 'uncompressed');
  const sharedSecret = localEcdh.computeSecret(uaPublic);
  const salt = crypto.randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\x00', 'utf8'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\x00', 'utf8'), 16)
  );
  const nonce = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\x00', 'utf8'), 12)
  );

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const paddedPlaintext = Buffer.concat([Buffer.from(payloadStr, 'utf8'), Buffer.from([0x02])]);
  const encrypted = Buffer.concat([cipher.update(paddedPlaintext), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);

  return Buffer.concat([header, asPublic, encrypted]);
}

async function sendNotification(
  sub: WebPushSubscriptionInput,
  payloadStr: string,
  options: { TTL?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' } = {}
): Promise<void> {
  const vapid = getVapidConfig();
  if (!vapid.configured) {
    const err: any = new Error('VAPID not configured');
    err.statusCode = 500;
    throw err;
  }
  const jwt = buildVapidJwt(sub.endpoint, vapid.subject, vapid.publicKey, vapid.privateKey);
  const body = encryptWebPushPayload(sub, payloadStr);

  const resp = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      TTL: String(options.TTL ?? 3600),
      Urgency: options.urgency || 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length),
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
    },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(8000),
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    const err: any = new Error(`Push endpoint HTTP ${resp.status}: ${text.slice(0, 140)}`);
    err.statusCode = resp.status;
    err.body = text;
    throw err;
  }
}

function setVapidDetails(_subject: string, _publicKey: string, _privateKey: string): void {
  // Handled directly per request inside sendNotification using active VAPID bundle
}

function cleanEnvStr(raw: unknown): string {
  let val = String(raw || '').replace(/[\r\n]/g, '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'")) ||
    (val.startsWith('`') && val.endsWith('`'))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function isValidVapidKeyPair(pub: string, priv: string): boolean {
  try {
    const pubBuf = Buffer.from(pub, 'base64url');
    const privBuf = Buffer.from(priv, 'base64url');
    return pubBuf.length === 65 && pubBuf[0] === 0x04 && privBuf.length === 32;
  } catch {
    return false;
  }
}

export function getVapidConfig(): VapidBundle {
  if (cachedVapid && cachedVapid.configured) {
    return cachedVapid;
  }

  const envPub = cleanEnvStr(process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY);
  const envPriv = cleanEnvStr(process.env.VAPID_PRIVATE_KEY);
  const subject = cleanEnvStr(process.env.VAPID_SUBJECT) || 'mailto:komumech@gmail.com';

  if (envPub && envPriv && isValidVapidKeyPair(envPub, envPriv)) {
    cachedVapid = {
      configured: true,
      publicKey: envPub,
      privateKey: envPriv,
      subject,
    };
    return cachedVapid;
  }

  // Persistent deterministic VAPID pair derived from server-side secret env var when explicit VAPID vars are omitted
  const serverSecret = cleanEnvStr(
    process.env.VAPID_SEED_SECRET ||
    process.env.LIVEKIT_API_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.GEMINI_API_KEY ||
    process.env.GROQ_API_KEY ||
    process.env.MISTRAL_API_KEY ||
    process.env.NVIDIA_API_KEY ||
    ''
  );

  if (serverSecret) {
    const derived = deriveDeterministicVapidPair(serverSecret);
    if (derived) {
      cachedVapid = {
        configured: true,
        publicKey: derived.publicKey,
        privateKey: derived.privateKey,
        subject,
      };
      return cachedVapid;
    }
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
      const generated = generateRandomVapidPair();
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
  const pushType = body.type === 'meeting-alarm' ? 'meeting-alarm' : 'default';
  const roomId = String(body.roomId || '').slice(0, 120);
  const meetingId = String(body.meetingId || '').slice(0, 120);
  const requireInteraction = Boolean(body.requireInteraction || pushType === 'meeting-alarm');

  const payloadStr = JSON.stringify({
    title,
    body: messageBody,
    url,
    tag,
    soundId,
    type: pushType,
    roomId,
    meetingId,
    requireInteraction,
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

const STATS_OWNER_EMAIL = 'komumech@gmail.com';
const adminAlarmCooldownByRoom = new Map<string, number>();

function isStatsOwnerVerified(user: { email: string; emailVerified?: boolean } | null | undefined): boolean {
  if (!user) return false;
  return user.email.trim().toLowerCase() === STATS_OWNER_EMAIL && user.emailVerified === true;
}

async function readAdminAlarmMailboxMeta(bearerToken?: string): Promise<{
  entries: string[];
  updatedAtMs: number;
  httpStatus: number;
}> {
  try {
    const headers: Record<string, string> = {};
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    const resp = await fetch(`${FIRESTORE_BASE}/adminAlarmMailboxes/owner`, {
      headers,
      signal: AbortSignal.timeout(3000),
    });
    if (!resp.ok) {
      return { entries: [], updatedAtMs: 0, httpStatus: resp.status };
    }
    const doc = await resp.json();
    const values = doc?.fields?.sealedSubscriptions?.arrayValue?.values;
    const entries = Array.isArray(values)
      ? values
          .map((v: any) => (typeof v?.stringValue === 'string' ? v.stringValue : ''))
          .filter(Boolean)
      : [];
    const updatedAtMs = Number(doc?.fields?.updatedAtMs?.integerValue || 0);
    return { entries, updatedAtMs, httpStatus: resp.status };
  } catch {
    return { entries: [], updatedAtMs: 0, httpStatus: 0 };
  }
}

async function readAdminAlarmMailbox(bearerToken?: string): Promise<string[]> {
  const meta = await readAdminAlarmMailboxMeta(bearerToken);
  return meta.entries;
}

async function writeAdminAlarmMailbox(
  uid: string,
  bearerToken: string,
  sealedList: string[]
): Promise<{ ok: boolean; status: number; detail?: string }> {
  const trimmed = sealedList.slice(-10);
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/adminAlarmMailboxes/owner`, {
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
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { ok: false, status: resp.status, detail: errText.slice(0, 220) };
    }
    return { ok: true, status: resp.status };
  } catch (err: any) {
    return { ok: false, status: 0, detail: err?.message || 'Network timeout' };
  }
}

export async function handleAdminPushStatus(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'GET, OPTIONS')) return;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status !== 'valid') {
    return res.status(401).json({ error: 'Sign in required.' });
  }
  if (!isStatsOwnerVerified(authResult.user)) {
    return res.status(403).json({ error: 'Restricted to verified Komu Forum creator account.' });
  }

  const vapid = getVapidConfig();
  const bearerToken = extractBearerToken(req);
  const mailbox = await readAdminAlarmMailboxMeta(bearerToken);

  return res.status(200).json({
    configured: vapid.configured,
    deviceCount: mailbox.entries.length,
    updatedAtMs: mailbox.updatedAtMs,
    mailboxStatus: mailbox.httpStatus,
  });
}

export async function handleAdminPushSubscribe(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'POST, DELETE, OPTIONS')) return;

  const ip = getClientIp(req);
  const rl = checkSlidingRateLimit(`admin-push-sub:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status !== 'valid') {
    return res.status(401).json({ error: 'Sign in required.' });
  }
  if (!isStatsOwnerVerified(authResult.user)) {
    return res.status(403).json({ error: 'Restricted to verified Komu Forum creator account.' });
  }

  const vapid = getVapidConfig();
  if (!vapid.configured) {
    return res.status(200).json({ status: 'unconfigured', saved: false, error: 'Missing VAPID keys on server' });
  }

  const bearerToken = extractBearerToken(req);
  const body = parseJsonBody(req);
  const uid = authResult.user.uid;

  if (req.method === 'DELETE' || body.action === 'unsubscribe') {
    const endpoint = String(body.endpoint || '').trim();
    const existing = await readAdminAlarmMailbox(bearerToken);
    const targetHash = endpoint ? hashEndpoint(endpoint) : '';
    const nextList = endpoint
      ? existing.filter((entry) => {
          const decoded = unsealSubscription(entry, vapid.privateKey);
          return decoded ? decoded.eh !== targetHash : false;
        })
      : [];
    const writeRes = await writeAdminAlarmMailbox(uid, bearerToken, nextList);
    return res.status(writeRes.ok ? 200 : 502).json({
      status: writeRes.ok ? 'removed' : 'error',
      count: nextList.length,
      error: writeRes.ok ? undefined : `Mailbox write ${writeRes.status}`,
    });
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

  const existing = await readAdminAlarmMailbox(bearerToken);
  const newHash = hashEndpoint(sub.endpoint);
  const retained: string[] = [];

  for (const entry of existing) {
    const decoded = unsealSubscription(entry, vapid.privateKey);
    if (decoded && decoded.eh !== newHash) {
      retained.push(entry);
    }
  }

  retained.push(sealSubscription(sub, vapid.privateKey));
  const writeRes = await writeAdminAlarmMailbox(uid, bearerToken, retained.slice(-10));
  return res.status(writeRes.ok ? 200 : 502).json({
    status: writeRes.ok ? 'subscribed' : 'error',
    saved: writeRes.ok,
    devices: Math.min(10, retained.length),
    error: writeRes.ok ? undefined : `Firestore ${writeRes.status}: ${writeRes.detail || 'save failed'}`,
  });
}

export async function handleAdminPushTest(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status !== 'valid') {
    return res.status(401).json({ error: 'Sign in required.' });
  }
  if (!isStatsOwnerVerified(authResult.user)) {
    return res.status(403).json({ error: 'Restricted to verified Komu Forum creator account.' });
  }

  const vapid = getVapidConfig();
  if (!vapid.configured) {
    return res.status(200).json({ status: 'unconfigured', sent: 0 });
  }

  setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  const bearerToken = extractBearerToken(req);
  const sealedEntries = await readAdminAlarmMailbox(bearerToken);
  if (sealedEntries.length === 0) {
    return res.status(200).json({ status: 'no-devices', sent: 0 });
  }

  const payloadStr = JSON.stringify({
    title: 'Admin Alarm Active — Komu Forum',
    body: 'Live meeting-start alarm test. You will be alerted whenever any room opens.',
    url: '/stats',
    tag: `admin-alarm-test-${Date.now()}`,
    soundId: 'amber-bell',
    type: 'meeting-alarm',
    roomId: '',
    meetingId: 'admin-test',
    requireInteraction: true,
    sentAtMs: Date.now(),
  });

  let sent = 0;
  let failed = 0;
  let lastError = '';
  const retained: string[] = [];
  let shouldPrune = false;

  await Promise.allSettled(
    sealedEntries.map(async (entry) => {
      const decoded = unsealSubscription(entry, vapid.privateKey);
      if (!decoded) {
        shouldPrune = true;
        lastError = 'Stored subscription could not be unsealed (VAPID key changed).';
        return;
      }
      try {
        await sendNotification(decoded.sub as any, payloadStr, {
          TTL: 60 * 10,
          urgency: 'high',
        });
        sent++;
        retained.push(entry);
      } catch (err: any) {
        failed++;
        const statusCode = Number(err?.statusCode || 0);
        lastError = `Push HTTP ${statusCode || 'err'}: ${String(err?.body || err?.message || 'rejected').slice(0, 120)}`;
        if (statusCode === 404 || statusCode === 410 || statusCode === 401 || statusCode === 403) {
          shouldPrune = true;
        } else {
          retained.push(entry);
        }
      }
    })
  );

  if (shouldPrune) {
    await writeAdminAlarmMailbox(authResult.user.uid, bearerToken, retained);
  }

  return res.status(200).json({
    status: sent > 0 ? 'ok' : failed > 0 ? 'delivery-failed' : 'no-devices',
    sent,
    failed,
    lastError: lastError || undefined,
  });
}

export async function notifyAdminMeetingStarted(opts: {
  room: string;
  starterName?: string;
  title?: string;
  participantCount?: number;
}): Promise<{ sent: number }> {
  const room = String(opts.room || '').trim();
  if (!room) return { sent: 0 };

  const now = Date.now();
  const lastSent = adminAlarmCooldownByRoom.get(room) || 0;
  if (now - lastSent < 90_000) {
    return { sent: 0 };
  }
  adminAlarmCooldownByRoom.set(room, now);

  if (adminAlarmCooldownByRoom.size > 400) {
    const cutoff = now - 120_000;
    for (const [key, ts] of adminAlarmCooldownByRoom.entries()) {
      if (ts < cutoff) adminAlarmCooldownByRoom.delete(key);
    }
  }

  const vapid = getVapidConfig();
  if (!vapid.configured) return { sent: 0 };

  const sealedEntries = await readAdminAlarmMailbox();
  if (sealedEntries.length === 0) return { sent: 0 };

  setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const starter =
    String(opts.starterName || 'Someone')
      .replace(/#\d{4}$/, '')
      .trim()
      .slice(0, 64) || 'Someone';
  const roomLabel = String(opts.title || `Room ${room}`).trim().slice(0, 90);
  const isPmi = room.startsWith('pmi-');
  const payloadStr = JSON.stringify({
    title: isPmi ? `PMI Room Live: ${starter}` : `Meeting Started: ${roomLabel}`,
    body: `${starter} just opened ${roomLabel} on Komu Forum. Tap to open room.`,
    url: `/meeting/${encodeURIComponent(room)}`,
    tag: `admin-meeting-${room}`,
    soundId: 'amber-bell',
    type: 'meeting-alarm',
    roomId: room,
    meetingId: room,
    requireInteraction: true,
    sentAtMs: now,
  });

  let sent = 0;
  await Promise.allSettled(
    sealedEntries.map(async (entry) => {
      const decoded = unsealSubscription(entry, vapid.privateKey);
      if (!decoded) return;
      try {
        await sendNotification(decoded.sub as any, payloadStr, {
          TTL: 60 * 15,
          urgency: 'high',
        });
        sent++;
      } catch (err: any) {
        console.warn('[AdminPush] notifyAdminMeetingStarted failed:', err?.statusCode, err?.message);
      }
    })
  );

  return { sent };
}

const adminBugCooldownByCat = new Map<string, number>();

function classifyBugCategoryForPush(errorMessage: string, source: string): 'connection' | 'audio' | 'join' | 'runtime' {
  const hay = `${errorMessage} ${source}`.toLowerCase();
  if (/(signal|websocket|connectionerror|notallowed|region|livekit|ice|401|token|network)/i.test(hay)) {
    return 'connection';
  }
  if (/(microphone|audio|audioworklet|denois|speaker|capture|track)/i.test(hay)) {
    return 'audio';
  }
  if (/(join|lobby|prejoin|camera|screenshare|room)/i.test(hay)) {
    return 'join';
  }
  return 'runtime';
}

export async function handleAdminBugAlert(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ip = getClientIp(req);
  const rl = checkSlidingRateLimit(`admin-bug-ip:${ip}`, 10, 60_000);
  if (!rl.allowed) {
    return res.status(429).json({ error: 'Rate limit exceeded.' });
  }

  const body = parseJsonBody(req);
  const errorMessage = String(body.errorMessage || '').trim().slice(0, 240);
  const source = String(body.source || 'App').trim().slice(0, 60);
  const pageUrl = String(body.pageUrl || '').trim().slice(0, 100);
  if (!errorMessage) {
    return res.status(400).json({ error: 'Missing errorMessage.' });
  }

  const category = classifyBugCategoryForPush(errorMessage, source);
  const now = Date.now();
  const lastAt = adminBugCooldownByCat.get(category) || 0;
  if (now - lastAt < 60_000) {
    return res.status(200).json({ status: 'cooldown', sent: 0 });
  }
  adminBugCooldownByCat.set(category, now);

  const vapid = getVapidConfig();
  if (!vapid.configured) {
    return res.status(200).json({ status: 'unconfigured', sent: 0 });
  }

  const sealedEntries = await readAdminAlarmMailbox();
  if (sealedEntries.length === 0) {
    return res.status(200).json({ status: 'no-devices', sent: 0 });
  }

  setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  const catLabels: Record<string, string> = {
    connection: 'Connection Bug',
    audio: 'Audio / Mic Bug',
    join: 'Join / Media Bug',
    runtime: 'Runtime Bug',
  };

  const payloadStr = JSON.stringify({
    title: `${catLabels[category] || 'Bug Alert'} · ${source || 'Forum'}`,
    body: `${errorMessage}${pageUrl ? ` (${pageUrl})` : ''}`.slice(0, 220),
    url: '/stats?tab=bugs',
    tag: `admin-bug-${category}`,
    soundId: 'urgent-pulse',
    type: 'bug-alarm',
    bugCategory: category,
    roomId: String(body.roomId || '').slice(0, 120),
    requireInteraction: true,
    sentAtMs: now,
  });

  let sent = 0;
  await Promise.allSettled(
    sealedEntries.map(async (entry) => {
      const decoded = unsealSubscription(entry, vapid.privateKey);
      if (!decoded) return;
      try {
        await sendNotification(decoded.sub as any, payloadStr, {
          TTL: 60 * 15,
          urgency: 'high',
        });
        sent++;
      } catch {}
    })
  );

  return res.status(200).json({ status: 'ok', sent, category });
}

