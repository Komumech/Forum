import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { EgressClient, EncodingOptionsPreset, StreamOutput, StreamProtocol } from 'livekit-server-sdk';

const DEFAULT_FIREBASE_PROJECT_ID = 'forum-8f34e';
const DEFAULT_FIRESTORE_DB_ID = '(default)';
const SAFE_ROOM_ID_REGEX = /^[a-zA-Z0-9_.\-]{2,128}$/;
const ALLOWED_EGRESS_LAYOUTS = new Set(['grid', 'speaker', 'single-speaker', 'grid-light', 'speaker-light']);

function loadFirebaseTarget(): { projectId: string; databaseId: string } {
  let projectId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  let databaseId = (process.env.FIRESTORE_DATABASE_ID || '').trim();
  if (!projectId) {
    try {
      const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
        if (typeof parsed?.projectId === 'string' && parsed.projectId.trim()) projectId = parsed.projectId.trim();
        if (typeof parsed?.firestoreDatabaseId === 'string' && parsed.firestoreDatabaseId.trim()) databaseId = parsed.firestoreDatabaseId.trim();
      }
    } catch {}
  }
  return { projectId: projectId || DEFAULT_FIREBASE_PROJECT_ID, databaseId: databaseId || DEFAULT_FIRESTORE_DB_ID };
}

const FIREBASE_TARGET = loadFirebaseTarget();
const FIREBASE_PROJECT_ID = FIREBASE_TARGET.projectId;
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_TARGET.projectId}/databases/${FIREBASE_TARGET.databaseId}/documents`;

const rateBuckets = new Map<string, { timestamps: number[] }>();
function parseRequestBody(req: any): Record<string, any> {
  if (!req?.body) return {};
  if (typeof req.body === 'string') {
    try { const parsed = JSON.parse(req.body); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; }
  }
  return typeof req.body === 'object' ? req.body : {};
}
function getClientIp(req: any): string {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim().slice(0, 64);
  if (Array.isArray(fwd) && fwd[0]) return String(fwd[0]).split(',')[0].trim().slice(0, 64);
  return String(req?.headers?.['x-real-ip'] || req?.socket?.remoteAddress || 'unknown').slice(0, 64);
}
function checkRateLimit(bucketKey: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  let bucket = rateBuckets.get(bucketKey);
  if (!bucket) { bucket = { timestamps: [] }; rateBuckets.set(bucketKey, bucket); }
  else bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
  if (bucket.timestamps.length >= limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(((bucket.timestamps[0] || now) + windowMs - now) / 1000)) };
  }
  bucket.timestamps.push(now);
  return { allowed: true, retryAfterSec: 0 };
}
function parseOriginHost(rawOrigin: string): { origin: string; host: string } | null {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return { origin: parsed.origin, host: parsed.host.toLowerCase() };
  } catch { return null; }
}
function applyProtectedCors(req: any, res: any): boolean {
  const originHeader = typeof req?.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  const reqHostHeader = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim().toLowerCase();
  const envAllow = new Set<string>();
  for (const h of [process.env.ALLOWED_ORIGINS || '', process.env.APP_URL || '', process.env.VERCEL_URL || '', process.env.VERCEL_BRANCH_URL || '', process.env.VERCEL_PROJECT_PRODUCTION_URL || '']) {
    for (const part of String(h).split(',')) {
      const cleaned = part.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
      if (cleaned) { envAllow.add(cleaned); envAllow.add(`https://${cleaned}`); }
    }
  }
  const isLocalReqHost = reqHostHeader.startsWith('localhost:') || reqHostHeader === 'localhost' || reqHostHeader.startsWith('127.0.0.1:');
  let allowed = true;
  let allowOriginHeader: string | null = null;
  if (!originHeader) {
    const refererHeader = typeof req?.headers?.referer === 'string' ? req.headers.referer.trim() : '';
    if (refererHeader) {
      const parsedRef = parseOriginHost(refererHeader);
      if (!parsedRef) allowed = false;
      else if (
        !(reqHostHeader && parsedRef.host === reqHostHeader) &&
        !envAllow.has(parsedRef.origin.toLowerCase()) &&
        !envAllow.has(parsedRef.host) &&
        !(isLocalReqHost && /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(parsedRef.host))
      ) allowed = false;
    }
  } else if (originHeader === 'null') {
    allowed = false;
  } else {
    const parsed = parseOriginHost(originHeader);
    if (!parsed) allowed = false;
    else if (
      envAllow.has(parsed.origin.toLowerCase()) ||
      envAllow.has(parsed.host) ||
      (reqHostHeader && parsed.host === reqHostHeader) ||
      (isLocalReqHost && (parsed.host.startsWith('localhost:') || parsed.host === 'localhost' || parsed.host.startsWith('127.0.0.1:') || /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(parsed.host)))
    ) {
      allowOriginHeader = parsed.origin;
    } else allowed = false;
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (allowed && allowOriginHeader) {
    res.setHeader('Access-Control-Allow-Origin', allowOriginHeader);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (!allowed) { res.status(403).json({ error: 'Origin not authorized.' }); return false; }
  if (req.method === 'OPTIONS') { res.status(204).end(); return false; }
  return true;
}

let cachedJwkStore: { keysByKid: Map<string, crypto.KeyObject>; expiresAt: number } | null = null;
async function getFirebasePublicKeys(forceRefresh = false): Promise<Map<string, crypto.KeyObject>> {
  const now = Date.now();
  if (!forceRefresh && cachedJwkStore && now < cachedJwkStore.expiresAt && cachedJwkStore.keysByKid.size > 0) return cachedJwkStore.keysByKid;
  const resp = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com', { signal: AbortSignal.timeout(3500) });
  if (!resp.ok) { if (cachedJwkStore?.keysByKid.size) return cachedJwkStore.keysByKid; throw new Error('Failed to load JWKs'); }
  const json = (await resp.json()) as { keys?: Array<Record<string, any>> };
  const keysByKid = new Map<string, crypto.KeyObject>();
  if (Array.isArray(json?.keys)) {
    for (const jwk of json.keys) {
      if (jwk?.kid && jwk?.kty === 'RSA') {
        try { keysByKid.set(String(jwk.kid), crypto.createPublicKey({ key: jwk as any, format: 'jwk' })); } catch {}
      }
    }
  }
  cachedJwkStore = { keysByKid, expiresAt: now + 3600_000 };
  return keysByKid;
}
function base64UrlToBuffer(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized + '='.repeat((4 - (normalized.length % 4)) % 4), 'base64');
}
async function verifyFirebaseBearer(req: any): Promise<{ status: 'none' } | { status: 'invalid'; error: string } | { status: 'valid'; user: { uid: string; email: string } }> {
  const authHeader = String(req?.headers?.authorization || '').trim();
  if (!authHeader) return { status: 'none' };
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) return { status: 'invalid', error: 'Malformed Authorization header' };
  const parts = match[1].trim().split('.');
  if (parts.length !== 3) return { status: 'invalid', error: 'Malformed ID token' };
  try {
    const header = JSON.parse(base64UrlToBuffer(parts[0]).toString('utf8'));
    const payload = JSON.parse(base64UrlToBuffer(parts[1]).toString('utf8'));
    const signature = base64UrlToBuffer(parts[2]);
    const nowSec = Math.floor(Date.now() / 1000);
    if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || payload?.aud !== FIREBASE_PROJECT_ID || payload?.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` || typeof payload?.sub !== 'string' || !payload.sub || typeof payload?.exp !== 'number' || payload.exp <= nowSec - 30) {
      return { status: 'invalid', error: 'Invalid or expired authentication token' };
    }
    let keys = await getFirebasePublicKeys(false);
    let pubKey = keys.get(header.kid);
    if (!pubKey) { keys = await getFirebasePublicKeys(true); pubKey = keys.get(header.kid); }
    if (!pubKey) return { status: 'invalid', error: 'Unknown signing key' };
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    if (!verifier.verify(pubKey, signature)) return { status: 'invalid', error: 'Invalid token signature' };
    return { status: 'valid', user: { uid: payload.sub, email: typeof payload.email === 'string' ? payload.email : '' } };
  } catch { return { status: 'invalid', error: 'Could not verify token' }; }
}

function readFsString(field: any): string { return typeof field?.stringValue === 'string' ? field.stringValue.trim() : ''; }
function readFsNumber(field: any): number | undefined {
  if (typeof field?.integerValue === 'string' || typeof field?.integerValue === 'number') {
    const n = Number(field.integerValue);
    return Number.isFinite(n) ? n : undefined;
  }
  return typeof field?.doubleValue === 'number' ? field.doubleValue : undefined;
}
function readFsStringArray(field: any): string[] {
  const vals = field?.arrayValue?.values;
  return Array.isArray(vals) ? vals.map((v: any) => readFsString(v)).filter(Boolean) : [];
}

async function isAuthorizedRoomHost(roomId: string, user: { uid: string; email: string } | null, creatorToken: string): Promise<boolean> {
  const pmiUid = roomId.startsWith('pmi-') ? roomId.slice(4).trim() : '';
  const hostIds = new Set<string>(pmiUid ? [pmiUid] : []);
  const hostEmails = new Set<string>();
  const creatorTokens = new Set<string>();
  const [roomRes, meetingRes, queryRes] = await Promise.allSettled([
    fetch(`${FIRESTORE_BASE}/rooms/${encodeURIComponent(roomId)}`, { signal: AbortSignal.timeout(2200) }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}/meetings/${encodeURIComponent(roomId)}`, { signal: AbortSignal.timeout(2200) }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2200),
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'meetings' }], where: { fieldFilter: { field: { fieldPath: 'roomId' }, op: 'EQUAL', value: { stringValue: roomId } } }, limit: 1 } }),
    }).then((r) => (r.ok ? r.json() : null)),
  ]);
  const addDocs = (f: any, isRoom: boolean) => {
    if (!f) return;
    const h = readFsString(f.hostId);
    const oh = readFsString(f.originalHostId);
    const ht = readFsNumber(f.hostTransferredAt);
    if (h) hostIds.add(h);
    if (oh && (isRoom ? !ht : true)) hostIds.add(oh);
    const cb = readFsString(f.createdBy);
    if (cb) { if (cb.includes('@')) hostEmails.add(cb.toLowerCase()); else hostIds.add(cb); }
    for (const co of [...readFsStringArray(f.coHostUids), ...readFsStringArray(f.coHosts)]) hostIds.add(co);
    const em = readFsString(f.hostEmail).toLowerCase();
    if (em) hostEmails.add(em);
    const ct = readFsString(f.creatorToken);
    if (ct) creatorTokens.add(ct);
  };
  if (meetingRes.status === 'fulfilled' && meetingRes.value?.fields) addDocs(meetingRes.value.fields, false);
  else if (queryRes.status === 'fulfilled' && Array.isArray(queryRes.value)) {
    const match = queryRes.value.find((i: any) => i?.document?.fields);
    if (match?.document?.fields) addDocs(match.document.fields, false);
  }
  if (roomRes.status === 'fulfilled' && roomRes.value?.fields) addDocs(roomRes.value.fields, true);
  if (creatorToken && creatorTokens.has(creatorToken)) return true;
  if (user) {
    if (hostIds.has(user.uid)) return true;
    if (creatorToken && hostIds.has(`creator:${creatorToken}`)) return true;
    if (user.email && hostEmails.has(user.email.toLowerCase())) return true;
  }
  return false;
}

function validatePublicRtmpUrl(rawUrl: string): { valid: boolean; normalizedUrl?: string; error?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 512) return { valid: false, error: 'RTMP URL is required and must be under 512 characters.' };
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { return { valid: false, error: 'Invalid RTMP URL format.' }; }
  if (parsed.protocol !== 'rtmp:' && parsed.protocol !== 'rtmps:') return { valid: false, error: 'Only rtmp:// and rtmps:// URLs are allowed.' };
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return { valid: false, error: 'RTMP hostname is required.' };
  const blocked = [/^localhost$/i, /\.local$/i, /\.internal$/i, /^127\./, /^10\./, /^0\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[0-1])\./, /^\[?::1\]?$/, /^\[?fe80:/i, /^\[?fc00:/i, /^\[?fd/i];
  if (blocked.some((rx) => rx.test(hostname))) return { valid: false, error: 'Private or internal RTMP endpoints are not permitted.' };
  return { valid: true, normalizedUrl: trimmed.replace(/\/+$/, '') };
}

function normalizeLiveKitHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^wss:\/\//i.test(trimmed)) return trimmed.replace(/^wss:\/\//i, 'https://');
  if (/^ws:\/\//i.test(trimmed)) return trimmed.replace(/^ws:\/\//i, 'http://');
  return `https://${trimmed}`;
}

export default async function handler(req: any, res: any) {
  if (!applyProtectedCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const rl = checkRateLimit(`admin_ip:${getClientIp(req)}`, 25, 60_000);
  if (!rl.allowed) { res.setHeader('Retry-After', String(rl.retryAfterSec)); return res.status(429).json({ error: 'Too many requests.' }); }

  const body = parseRequestBody(req);
  const room = String(body.room || '').trim();
  const rtmpUrl = String(body.rtmpUrl || '').trim();
  const streamKey = String(body.streamKey || '').trim().slice(0, 256);
  const rawLayout = String(body.layout || 'grid').trim().toLowerCase();
  const layout = ALLOWED_EGRESS_LAYOUTS.has(rawLayout) ? rawLayout : 'grid';
  const creatorToken = String(body.creatorToken || '').trim().slice(0, 160);

  if (!room || !SAFE_ROOM_ID_REGEX.test(room)) return res.status(400).json({ error: 'Valid room ID is required.' });

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status === 'invalid') return res.status(401).json({ error: authResult.error });
  const verifiedUser = authResult.status === 'valid' ? authResult.user : null;

  if (!(await isAuthorizedRoomHost(room, verifiedUser, creatorToken))) {
    return res.status(403).json({ error: 'Host authorization is required to start streaming.' });
  }

  const urlCheck = validatePublicRtmpUrl(rtmpUrl);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) return res.status(400).json({ error: urlCheck.error || 'Invalid RTMP URL.' });

  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const host = normalizeLiveKitHttpUrl((process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL || process.env.VITE_LIVEKIT_URL || '').trim());
  if (!apiKey || !apiSecret || !host) return res.status(500).json({ error: 'LiveKit server configuration is missing.' });

  try {
    const egressClient = new EgressClient(host, apiKey, apiSecret);
    const cleanKey = streamKey.replace(/^\/+/, '').replace(/[\r\n]/g, '');
    const fullUrl = cleanKey ? `${urlCheck.normalizedUrl}/${cleanKey}` : urlCheck.normalizedUrl;
    const streamOutput = new StreamOutput({ protocol: StreamProtocol.RTMP, urls: [fullUrl] });
    const info = await egressClient.startRoomCompositeEgress(
      room,
      { stream: streamOutput },
      { layout, encodingOptions: EncodingOptionsPreset.H264_1080P_30 }
    );
    return res.status(200).json({ status: 'started', egressId: info.egressId, info });
  } catch (err: any) {
    console.error('[api/livekit/egress-start] Error:', err?.message || err);
    return res.status(502).json({ error: err?.message || 'Failed to start LiveKit RTMP Egress stream.' });
  }
}
