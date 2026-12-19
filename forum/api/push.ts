import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

// --- Self-contained Firebase / CORS / Rate-limit helpers (zero relative imports for Vercel Node 24 ESM compatibility) ---

const DEFAULT_FIREBASE_PROJECT_ID = 'forum-8f34e';
const DEFAULT_FIRESTORE_DB_ID = '(default)';

function loadFirebaseTarget(): { projectId: string; databaseId: string } {
  let projectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  let databaseId = (process.env.FIRESTORE_DATABASE_ID || '').trim();
  if (!projectId) {
    try {
      const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (typeof parsed?.projectId === 'string' && parsed.projectId.trim()) {
          projectId = parsed.projectId.trim();
        }
        if (typeof parsed?.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) {
          databaseId = parsed.firestoreDatabaseId.trim();
        }
      }
    } catch {}
  }
  return {
    projectId: projectId || DEFAULT_FIREBASE_PROJECT_ID,
    databaseId: databaseId || DEFAULT_FIRESTORE_DB_ID,
  };
}

const FIREBASE_TARGET = loadFirebaseTarget();
const FIREBASE_PROJECT_ID = FIREBASE_TARGET.projectId;
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_TARGET.projectId}/databases/${FIREBASE_TARGET.databaseId}/documents`;

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKET_KEYS = 5000;

function getClientIp(req: any): string {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  if (Array.isArray(fwd) && fwd[0]) {
    return String(fwd[0]).split(',')[0].trim().slice(0, 64);
  }
  const realIp = req?.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim().slice(0, 64);
  }
  return String(req?.socket?.remoteAddress || req?.ip || 'unknown').slice(0, 64);
}

function checkSlidingRateLimit(
  bucketKey: string,
  limit: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;

  if (rateBuckets.size > MAX_RATE_BUCKET_KEYS) {
    for (const [k, v] of rateBuckets.entries()) {
      const fresh = v.timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else v.timestamps = fresh;
      if (rateBuckets.size <= MAX_RATE_BUCKET_KEYS * 0.75) break;
    }
  }

  let bucket = rateBuckets.get(bucketKey);
  if (!bucket) {
    bucket = { timestamps: [] };
    rateBuckets.set(bucketKey, bucket);
  } else {
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
  }

  if (bucket.timestamps.length >= limit) {
    const oldest = bucket.timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  bucket.timestamps.push(now);
  return { allowed: true, retryAfterSec: 0 };
}

function parseOriginHost(rawOrigin: string): { origin: string; host: string } | null {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { origin: parsed.origin, host: parsed.host.toLowerCase() };
  } catch {
    return null;
  }
}

function getAllowedOriginSet(): Set<string> {
  const set = new Set<string>();
  const raw = String(process.env.ALLOWED_ORIGINS || '').trim();
  if (raw) {
    for (const entry of raw.split(',')) {
      const trimmed = entry.trim().replace(/\/+$/, '');
      if (trimmed) set.add(trimmed.toLowerCase());
    }
  }
  const autoHosts = [
    process.env.APP_URL,
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ];
  for (const h of autoHosts) {
    const trimmed = String(h || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
    if (trimmed) {
      set.add(trimmed);
      set.add(`https://${trimmed}`);
    }
  }
  return set;
}

function isRequestOriginAllowed(req: any): { allowed: boolean; allowOriginHeader: string | null } {
  const originHeader = typeof req?.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  const reqHostHeader = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  if (!originHeader) {
    const refererHeader = typeof req?.headers?.referer === 'string' ? req.headers.referer.trim() : '';
    if (refererHeader) {
      const parsedRef = parseOriginHost(refererHeader);
      if (!parsedRef) return { allowed: false, allowOriginHeader: null };
      const envAllow = getAllowedOriginSet();
      const sameHost = Boolean(reqHostHeader && parsedRef.host === reqHostHeader);
      const explicitAllowed = envAllow.has(parsedRef.origin.toLowerCase()) || envAllow.has(parsedRef.host);
      const isLocalReqHost =
        reqHostHeader.startsWith('localhost:') ||
        reqHostHeader === 'localhost' ||
        reqHostHeader.startsWith('127.0.0.1:');
      const isLocalPreviewRef =
        isLocalReqHost && /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(parsedRef.host);
      if (!sameHost && !explicitAllowed && !isLocalPreviewRef) {
        return { allowed: false, allowOriginHeader: null };
      }
    }
    return { allowed: true, allowOriginHeader: null };
  }

  if (originHeader === 'null') {
    return { allowed: false, allowOriginHeader: null };
  }

  const parsedOrigin = parseOriginHost(originHeader);
  if (!parsedOrigin) {
    return { allowed: false, allowOriginHeader: null };
  }

  const envAllow = getAllowedOriginSet();
  if (envAllow.has(parsedOrigin.origin.toLowerCase()) || envAllow.has(parsedOrigin.host)) {
    return { allowed: true, allowOriginHeader: parsedOrigin.origin };
  }

  if (reqHostHeader && parsedOrigin.host === reqHostHeader) {
    return { allowed: true, allowOriginHeader: parsedOrigin.origin };
  }

  const isLocalReqHost =
    reqHostHeader.startsWith('localhost:') ||
    reqHostHeader === 'localhost' ||
    reqHostHeader.startsWith('127.0.0.1:');
  const isLocalOrigin =
    parsedOrigin.host.startsWith('localhost:') ||
    parsedOrigin.host === 'localhost' ||
    parsedOrigin.host.startsWith('127.0.0.1:');
  const isLocalPreviewOrigin =
    /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(parsedOrigin.host);
  if (isLocalReqHost && (isLocalOrigin || isLocalPreviewOrigin)) {
    return { allowed: true, allowOriginHeader: parsedOrigin.origin };
  }

  return { allowed: false, allowOriginHeader: null };
}

function applyProtectedCors(
  req: any,
  res: any,
  allowedMethods: string = 'POST, OPTIONS'
): boolean {
  const { allowed, allowOriginHeader } = isRequestOriginAllowed(req);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (allowed && allowOriginHeader) {
    res.setHeader('Access-Control-Allow-Origin', allowOriginHeader);
    res.setHeader('Access-Control-Allow-Methods', allowedMethods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  if (!allowed) {
    if (typeof res.status === 'function') {
      res.status(403).json({ error: 'Origin not authorized for this endpoint.' });
    } else {
      res.statusCode = 403;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'Origin not authorized for this endpoint.' }));
    }
    return false;
  }

  if (req.method === 'OPTIONS') {
    if (typeof res.status === 'function') {
      res.status(204).end();
    } else {
      res.statusCode = 204;
      res.end();
    }
    return false;
  }

  return true;
}

interface CachedJwkStore {
  keysByKid: Map<string, crypto.KeyObject>;
  expiresAt: number;
}

let cachedJwkStore: CachedJwkStore | null = null;
const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

async function getFirebasePublicKeys(forceRefresh = false): Promise<Map<string, crypto.KeyObject>> {
  const now = Date.now();
  if (!forceRefresh && cachedJwkStore && now < cachedJwkStore.expiresAt && cachedJwkStore.keysByKid.size > 0) {
    return cachedJwkStore.keysByKid;
  }

  const resp = await fetch(FIREBASE_JWK_URL, { signal: AbortSignal.timeout(3500) });
  if (!resp.ok) {
    if (cachedJwkStore && cachedJwkStore.keysByKid.size > 0) {
      return cachedJwkStore.keysByKid;
    }
    throw new Error(`Failed to fetch Firebase JWK keys (${resp.status})`);
  }

  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Math.max(60, Math.min(21600, Number(maxAgeMatch[1]))) * 1000 : 3600_000;

  const json = (await resp.json()) as { keys?: Array<Record<string, any>> };
  const keysByKid = new Map<string, crypto.KeyObject>();
  if (Array.isArray(json?.keys)) {
    for (const jwk of json.keys) {
      if (jwk?.kid && jwk?.kty === 'RSA') {
        try {
          const keyObj = crypto.createPublicKey({ key: jwk as any, format: 'jwk' });
          keysByKid.set(String(jwk.kid), keyObj);
        } catch {}
      }
    }
  }

  cachedJwkStore = { keysByKid, expiresAt: now + maxAgeMs };
  return keysByKid;
}

function base64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

async function verifyFirebaseBearer(
  req: any
): Promise<{ status: 'none' } | { status: 'invalid'; error: string } | { status: 'valid'; user: VerifiedFirebaseUser }> {
  const authHeader = String(req?.headers?.authorization || '').trim();
  if (!authHeader) {
    return { status: 'none' };
  }
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    return { status: 'invalid', error: 'Malformed Authorization header' };
  }

  const token = match[1].trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { status: 'invalid', error: 'Malformed ID token' };
  }

  try {
    const header = JSON.parse(base64UrlToBuffer(parts[0]).toString('utf8'));
    const payload = JSON.parse(base64UrlToBuffer(parts[1]).toString('utf8'));
    const signature = base64UrlToBuffer(parts[2]);

    if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
      return { status: 'invalid', error: 'Unsupported token algorithm or key ID' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
    if (payload?.aud !== FIREBASE_PROJECT_ID || payload?.iss !== expectedIssuer) {
      return { status: 'invalid', error: 'Token project or issuer mismatch' };
    }
    if (typeof payload?.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
      return { status: 'invalid', error: 'Invalid token subject' };
    }
    if (typeof payload?.exp !== 'number' || payload.exp <= nowSec - 30) {
      return { status: 'invalid', error: 'Authentication token expired' };
    }
    if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
      return { status: 'invalid', error: 'Invalid token issue timestamp' };
    }

    let keys = await getFirebasePublicKeys(false);
    let pubKey = keys.get(header.kid);
    if (!pubKey) {
      keys = await getFirebasePublicKeys(true);
      pubKey = keys.get(header.kid);
    }
    if (!pubKey) {
      return { status: 'invalid', error: 'Unknown signing key' };
    }

    const signingInput = `${parts[0]}.${parts[1]}`;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();

    if (!verifier.verify(pubKey, signature)) {
      return { status: 'invalid', error: 'Invalid token signature' };
    }

    return {
      status: 'valid',
      user: {
        uid: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : '',
        emailVerified: payload?.email_verified === true,
        name: typeof payload.name === 'string' ? payload.name : '',
      },
    };
  } catch {
    return { status: 'invalid', error: 'Could not verify authentication token' };
  }
}

// --- RFC 8291 / 8292 Web Push + Encrypted Mailbox Storage ---

interface WebPushSubscriptionInput {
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

function getVapidConfig(): VapidBundle {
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

function extractBearerToken(req: any): string {
  const auth = String(req?.headers?.authorization || '').trim();
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || '';
}

async function readPushMailbox(uid: string, bearerToken?: string): Promise<string[]> {
  try {
    const headers: Record<string, string> = {};
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    const resp = await fetch(`${FIRESTORE_BASE}/pushMailboxes/${encodeURIComponent(uid)}`, {
      headers,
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

function parseJsonBody(req: any): Record<string, any> {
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

// --- Route Action Handlers ---

async function handleVapidPublicKey(req: any, res: any) {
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

async function handlePushSubscribe(req: any, res: any) {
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

async function handlePushSend(req: any, res: any) {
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
  const pushType =
    body.type === 'meeting-alarm'
      ? 'meeting-alarm'
      : body.type === 'meeting-reminder'
        ? 'meeting-reminder'
        : 'default';
  const roomId = String(body.roomId || '').slice(0, 120);
  const meetingId = String(body.meetingId || '').slice(0, 120);
  const requireInteraction = Boolean(
    body.requireInteraction || pushType === 'meeting-alarm' || pushType === 'meeting-reminder'
  );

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
            await sendNotification(decoded.sub, payloadStr, {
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

async function handleAdminPushStatus(req: any, res: any) {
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

async function handleAdminPushSubscribe(req: any, res: any) {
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

async function handleAdminPushTest(req: any, res: any) {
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
        await sendNotification(decoded.sub, payloadStr, {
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

async function handleAdminBugAlert(req: any, res: any) {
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
        await sendNotification(decoded.sub, payloadStr, {
          TTL: 60 * 15,
          urgency: 'high',
        });
        sent++;
      } catch {}
    })
  );

  return res.status(200).json({ status: 'ok', sent, category });
}

// --- Background Recurring & Upcoming Meeting Reminder Worker (Self-Contained) ---

type WorkerRecurrenceRule = 'none' | 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly';

const REMINDER_SWEEP_COOLDOWN_MS = 45_000;
let lastReminderSweepAtMs = 0;
let reminderSweepInFlight = false;
let cachedEmailToUidMap: { map: Map<string, string>; fetchedAtMs: number } | null = null;

function normalizeWorkerRecurrence(raw: unknown): WorkerRecurrenceRule {
  const val = String(raw || 'none').trim().toLowerCase();
  if (
    val === 'daily' ||
    val === 'weekdays' ||
    val === 'weekly' ||
    val === 'biweekly' ||
    val === 'monthly'
  ) {
    return val;
  }
  return 'none';
}

function advanceWorkerDate(baseMs: number, rule: WorkerRecurrenceRule, steps: number): number {
  if (steps === 0 || rule === 'none') return baseMs;
  const base = new Date(baseMs);
  const next = new Date(baseMs);

  if (rule === 'daily') {
    next.setDate(next.getDate() + steps);
    return next.getTime();
  }
  if (rule === 'weekdays') {
    let remaining = Math.abs(steps);
    const dir = steps > 0 ? 1 : -1;
    while (remaining > 0) {
      next.setDate(next.getDate() + dir);
      const day = next.getDay();
      if (day !== 0 && day !== 6) remaining--;
    }
    return next.getTime();
  }
  if (rule === 'weekly') {
    next.setDate(next.getDate() + 7 * steps);
    return next.getTime();
  }
  if (rule === 'biweekly') {
    next.setDate(next.getDate() + 14 * steps);
    return next.getTime();
  }
  if (rule === 'monthly') {
    const targetDay = base.getDate();
    const candidate = new Date(
      base.getFullYear(),
      base.getMonth() + steps,
      1,
      base.getHours(),
      base.getMinutes(),
      base.getSeconds(),
      base.getMilliseconds()
    );
    const daysInMonth = new Date(candidate.getFullYear(), candidate.getMonth() + 1, 0).getDate();
    candidate.setDate(Math.min(targetDay, daysInMonth));
    return candidate.getTime();
  }
  return baseMs;
}

function computeWorkerNextOccurrenceMs(
  baseStartMs: number,
  baseEndMs: number,
  rawRule: unknown,
  nowMs: number
): { startMs: number; endMs: number } {
  const rule = normalizeWorkerRecurrence(rawRule);
  const rawDur = baseEndMs > baseStartMs ? baseEndMs - baseStartMs : 45 * 60_000;
  const durationMs = rawDur >= 5 * 60_000 && rawDur <= 12 * 3600_000 ? rawDur : 45 * 60_000;

  if (rule === 'none') {
    return { startMs: baseStartMs, endMs: baseStartMs + durationMs };
  }
  if (baseStartMs + durationMs + 5 * 60_000 >= nowMs) {
    return { startMs: baseStartMs, endMs: baseStartMs + durationMs };
  }

  let step = 0;
  const elapsedMs = Math.max(0, nowMs - baseStartMs);
  if (rule === 'daily') step = Math.max(0, Math.floor(elapsedMs / 86_400_000) - 2);
  else if (rule === 'weekly') step = Math.max(0, Math.floor(elapsedMs / (7 * 86_400_000)) - 2);
  else if (rule === 'biweekly') step = Math.max(0, Math.floor(elapsedMs / (14 * 86_400_000)) - 2);
  else if (rule === 'weekdays') step = Math.max(0, Math.floor((elapsedMs / 86_400_000) * (5 / 7)) - 5);
  else if (rule === 'monthly') {
    const b = new Date(baseStartMs);
    const n = new Date(nowMs);
    step = Math.max(0, (n.getFullYear() - b.getFullYear()) * 12 + (n.getMonth() - b.getMonth()) - 2);
  }

  for (let i = 0; i < 4000; i++) {
    const occStartMs = advanceWorkerDate(baseStartMs, rule, step);
    const occEndMs = occStartMs + durationMs;
    if (occEndMs + 5 * 60_000 >= nowMs) {
      return { startMs: occStartMs, endMs: occEndMs };
    }
    step++;
  }
  return { startMs: baseStartMs, endMs: baseStartMs + durationMs };
}

function readFirestoreTimestampMs(field: any): number {
  if (!field) return 0;
  if (typeof field.timestampValue === 'string') {
    const t = Date.parse(field.timestampValue);
    return Number.isNaN(t) ? 0 : t;
  }
  if (field.integerValue !== undefined) {
    const n = Number(field.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if (field.doubleValue !== undefined) {
    const n = Number(field.doubleValue);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function readFirestoreStringArray(field: any): string[] {
  const vals = field?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals
    .map((v: any) => (typeof v?.stringValue === 'string' ? v.stringValue.trim() : ''))
    .filter(Boolean);
}

async function getEmailToUidMap(): Promise<Map<string, string>> {
  const now = Date.now();
  if (cachedEmailToUidMap && now - cachedEmailToUidMap.fetchedAtMs < 5 * 60_000) {
    return cachedEmailToUidMap.map;
  }
  const map = new Map<string, string>();
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/userProfiles?pageSize=300`, {
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      const json = await resp.json();
      const docs = Array.isArray(json?.documents) ? json.documents : [];
      for (const doc of docs) {
        const name = String(doc?.name || '');
        const docId = name.split('/').pop() || '';
        const uid = String(doc?.fields?.uid?.stringValue || docId).trim();
        const email = String(doc?.fields?.email?.stringValue || '').trim().toLowerCase();
        if (uid && email) {
          map.set(email, uid);
        }
      }
    }
  } catch {}
  cachedEmailToUidMap = { map, fetchedAtMs: now };
  return map;
}

function makeReminderLogId(meetingId: string, window: 'soon' | 'start', occStartMs: number): string {
  const cleanMeeting = meetingId.replace(/[^a-zA-Z0-9_.\-]/g, '_').slice(0, 72);
  return `rm_${cleanMeeting}_${window}_${Math.trunc(occStartMs)}`.slice(0, 128);
}

async function hasReminderBeenSent(logId: string): Promise<boolean> {
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/meetingReminderLogs/${encodeURIComponent(logId)}`, {
      signal: AbortSignal.timeout(3000),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function recordReminderSent(
  logId: string,
  meetingId: string,
  window: 'soon' | 'start',
  occStartMs: number,
  sentCount: number
): Promise<void> {
  try {
    await fetch(`${FIRESTORE_BASE}/meetingReminderLogs/${encodeURIComponent(logId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify({
        fields: {
          key: { stringValue: logId },
          meetingId: { stringValue: meetingId.slice(0, 128) },
          window: { stringValue: window },
          occStartMs: { integerValue: String(Math.trunc(occStartMs)) },
          sentCount: { integerValue: String(Math.max(0, Math.min(500, Math.trunc(sentCount)))) },
          sentAtMs: { integerValue: String(Date.now()) },
        },
      }),
    });
  } catch {}
}

async function processDueMeetingReminders(options: { force?: boolean } = {}): Promise<{
  ok: boolean;
  checked: number;
  sent: number;
  dueWindows: number;
  skippedReason?: string;
}> {
  const nowMs = Date.now();
  if (reminderSweepInFlight) {
    return { ok: true, checked: 0, sent: 0, dueWindows: 0, skippedReason: 'in-flight' };
  }
  if (!options.force && nowMs - lastReminderSweepAtMs < REMINDER_SWEEP_COOLDOWN_MS) {
    return { ok: true, checked: 0, sent: 0, dueWindows: 0, skippedReason: 'cooldown' };
  }

  const vapid = getVapidConfig();
  if (!vapid.configured) {
    return { ok: false, checked: 0, sent: 0, dueWindows: 0, skippedReason: 'vapid-unconfigured' };
  }

  reminderSweepInFlight = true;
  lastReminderSweepAtMs = nowMs;

  try {
    const resp = await fetch(`${FIRESTORE_BASE}/meetings?pageSize=200`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) {
      return { ok: false, checked: 0, sent: 0, dueWindows: 0, skippedReason: `firestore-${resp.status}` };
    }
    const json = await resp.json();
    const docs = Array.isArray(json?.documents) ? json.documents : [];

    let checked = 0;
    let dueWindows = 0;
    let totalSent = 0;
    let emailMap: Map<string, string> | null = null;

    for (const doc of docs) {
      const fields = doc?.fields || {};
      const status = String(fields?.status?.stringValue || '').toLowerCase();
      const recurrence = normalizeWorkerRecurrence(fields?.recurrence?.stringValue);
      const isRecurring = recurrence !== 'none' || fields?.isRecurring?.booleanValue === true;
      if (status === 'ended' && !isRecurring) continue;

      const baseStartMs = readFirestoreTimestampMs(fields?.startTime);
      if (!baseStartMs) continue;
      const baseEndMs = readFirestoreTimestampMs(fields?.endTime);

      const meetingId = String(doc?.name || '').split('/').pop() || '';
      const roomId = String(fields?.roomId?.stringValue || meetingId).trim();
      if (!meetingId || !roomId) continue;

      checked++;
      const occ = computeWorkerNextOccurrenceMs(baseStartMs, baseEndMs, recurrence, nowMs);
      const diffMs = occ.startMs - nowMs;

      let reminderWindow: 'soon' | 'start' | null = null;
      if (diffMs > 2 * 60_000 && diffMs <= 11 * 60_000) {
        reminderWindow = 'soon';
      } else if (diffMs >= -3 * 60_000 && diffMs <= 2 * 60_000) {
        reminderWindow = 'start';
      }
      if (!reminderWindow) continue;

      const logId = makeReminderLogId(meetingId, reminderWindow, occ.startMs);
      const alreadySent = await hasReminderBeenSent(logId);
      if (alreadySent) continue;

      dueWindows++;
      const uidSet = new Set<string>();
      const hostId = String(fields?.hostId?.stringValue || '').trim();
      if (hostId && hostId.length <= 128) uidSet.add(hostId);
      for (const listField of ['participants', 'acceptedUids', 'reminderSubscribers']) {
        for (const uid of readFirestoreStringArray(fields?.[listField])) {
          if (uid.length <= 128) uidSet.add(uid);
        }
      }

      const invitedEmails = readFirestoreStringArray(fields?.invitedEmails).map((e) => e.toLowerCase());
      if (invitedEmails.length > 0) {
        if (!emailMap) {
          emailMap = await getEmailToUidMap();
        }
        for (const email of invitedEmails) {
          const matchedUid = emailMap.get(email);
          if (matchedUid) uidSet.add(matchedUid);
        }
      }

      const recipientUids = Array.from(uidSet).slice(0, 60);
      const title = String(fields?.title?.stringValue || `Meeting ${roomId}`).trim().slice(0, 90);
      const minsLeft = Math.max(1, Math.round(diffMs / 60_000));
      const notifTitle =
        reminderWindow === 'start'
          ? `${title} is starting now`
          : `${title} starts in ${minsLeft} min`;
      const notifBody = isRecurring
        ? `Recurring session · Tap to join Room ${roomId}`
        : `Tap to join Room ${roomId}`;

      const payloadStr = JSON.stringify({
        title: notifTitle,
        body: notifBody,
        url: `/meeting/${encodeURIComponent(roomId)}`,
        tag: `reminder-${meetingId}-${reminderWindow}-${occ.startMs}`,
        soundId: 'amber-bell',
        type: 'meeting-reminder',
        roomId,
        meetingId,
        requireInteraction: true,
        sentAtMs: Date.now(),
      });

      let sentForMeeting = 0;
      await Promise.allSettled(
        recipientUids.map(async (uid) => {
          const sealedEntries = await readPushMailbox(uid);
          if (sealedEntries.length === 0) return;
          await Promise.allSettled(
            sealedEntries.map(async (entry) => {
              const decoded = unsealSubscription(entry, vapid.privateKey);
              if (!decoded) return;
              try {
                await sendNotification(decoded.sub, payloadStr, {
                  TTL: 60 * 15,
                  urgency: 'high',
                });
                sentForMeeting++;
              } catch {}
            })
          );
        })
      );

      totalSent += sentForMeeting;
      await recordReminderSent(logId, meetingId, reminderWindow, occ.startMs, sentForMeeting);
    }

    return { ok: true, checked, sent: totalSent, dueWindows };
  } catch (err: any) {
    return {
      ok: false,
      checked: 0,
      sent: 0,
      dueWindows: 0,
      skippedReason: String(err?.message || 'worker-error').slice(0, 120),
    };
  } finally {
    reminderSweepInFlight = false;
  }
}

async function handleProcessMeetingReminders(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'GET, POST, OPTIONS')) return;
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ip = getClientIp(req);
  const rl = checkSlidingRateLimit(`push-reminders:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    return res.status(429).json({ error: 'Too many reminder sweep requests.' });
  }

  const cronSecret = cleanEnvStr(process.env.CRON_SECRET);
  const bearer = extractBearerToken(req);
  const forceAuthorized = Boolean(cronSecret && bearer && bearer === cronSecret);

  const result = await processDueMeetingReminders({ force: forceAuthorized });
  return res.status(200).json(result);
}

// --- Entrypoint Dispatcher ---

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
  if (!req) return;
  if (Buffer.isBuffer(req.body)) {
    try {
      const parsed = JSON.parse(req.body.toString('utf8'));
      if (parsed && typeof parsed === 'object') {
        req.body = parsed;
      }
    } catch {}
    return;
  }
  if (typeof req.body === 'string') {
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
      case 'process-reminders':
        return await handleProcessMeetingReminders(req, res);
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
