import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';

const DEFAULT_FIREBASE_PROJECT_ID = 'forum-8f34e';
const DEFAULT_FIRESTORE_DB_ID = '(default)';
const MAX_ROOM_PARTICIPANTS = 30;
const SAFE_ROOM_ID_REGEX = /^[a-zA-Z0-9_.\-]{2,128}$/;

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
  name: string;
}

interface RoomAccessRecord {
  exists: boolean;
  ended: boolean;
  locked: boolean;
  hostIds: Set<string>;
  hostEmails: Set<string>;
  creatorTokens: Set<string>;
  admittedList: Set<string>;
  maxParticipants: number;
}

const rateBuckets = new Map<string, { timestamps: number[] }>();
const MAX_RATE_BUCKET_KEYS = 5000;

function parseRequestBody(req: any): Record<string, any> {
  if (!req?.body) return {};
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? req.body : {};
}

function getClientIp(req: any): string {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim().slice(0, 64);
  if (Array.isArray(fwd) && fwd[0]) return String(fwd[0]).split(',')[0].trim().slice(0, 64);
  const realIp = req?.headers?.['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim().slice(0, 64);
  return String(req?.socket?.remoteAddress || req?.ip || 'unknown').slice(0, 64);
}

function checkSlidingRateLimit(bucketKey: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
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
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) };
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

function applyProtectedCors(req: any, res: any): boolean {
  const originHeader = typeof req?.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  const reqHostHeader = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  let allowed = true;
  let allowOriginHeader: string | null = null;
  const envAllow = getAllowedOriginSet();
  const isLocalReqHost =
    reqHostHeader.startsWith('localhost:') || reqHostHeader === 'localhost' || reqHostHeader.startsWith('127.0.0.1:');

  if (!originHeader) {
    const refererHeader = typeof req?.headers?.referer === 'string' ? req.headers.referer.trim() : '';
    if (refererHeader) {
      const parsedRef = parseOriginHost(refererHeader);
      if (!parsedRef) {
        allowed = false;
      } else {
        const sameHost = Boolean(reqHostHeader && parsedRef.host === reqHostHeader);
        const explicitAllowed = envAllow.has(parsedRef.origin.toLowerCase()) || envAllow.has(parsedRef.host);
        const isLocalPreviewRef =
          isLocalReqHost && /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(parsedRef.host);
        if (!sameHost && !explicitAllowed && !isLocalPreviewRef) allowed = false;
      }
    }
  } else if (originHeader === 'null') {
    allowed = false;
  } else {
    const parsedOrigin = parseOriginHost(originHeader);
    if (!parsedOrigin) {
      allowed = false;
    } else if (
      envAllow.has(parsedOrigin.origin.toLowerCase()) ||
      envAllow.has(parsedOrigin.host) ||
      (reqHostHeader && parsedOrigin.host === reqHostHeader)
    ) {
      allowOriginHeader = parsedOrigin.origin;
    } else if (
      isLocalReqHost &&
      (parsedOrigin.host.startsWith('localhost:') ||
        parsedOrigin.host === 'localhost' ||
        parsedOrigin.host.startsWith('127.0.0.1:') ||
        /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i.test(parsedOrigin.host))
    ) {
      allowOriginHeader = parsedOrigin.origin;
    } else {
      allowed = false;
    }
  }

  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (allowed && allowOriginHeader) {
    res.setHeader('Access-Control-Allow-Origin', allowOriginHeader);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (!allowed) {
    res.status(403).json({ error: 'Origin not authorized for this endpoint.' });
    return false;
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return false;
  }
  return true;
}

let cachedJwkStore: { keysByKid: Map<string, crypto.KeyObject>; expiresAt: number } | null = null;
const FIREBASE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

async function getFirebasePublicKeys(forceRefresh = false): Promise<Map<string, crypto.KeyObject>> {
  const now = Date.now();
  if (!forceRefresh && cachedJwkStore && now < cachedJwkStore.expiresAt && cachedJwkStore.keysByKid.size > 0) {
    return cachedJwkStore.keysByKid;
  }
  const resp = await fetch(FIREBASE_JWK_URL, { signal: AbortSignal.timeout(3500) });
  if (!resp.ok) {
    if (cachedJwkStore && cachedJwkStore.keysByKid.size > 0) return cachedJwkStore.keysByKid;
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
          keysByKid.set(String(jwk.kid), crypto.createPublicKey({ key: jwk as any, format: 'jwk' }));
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
  if (!authHeader) return { status: 'none' };
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) return { status: 'invalid', error: 'Malformed Authorization header' };
  const parts = match[1].trim().split('.');
  if (parts.length !== 3) return { status: 'invalid', error: 'Malformed ID token' };
  try {
    const header = JSON.parse(base64UrlToBuffer(parts[0]).toString('utf8'));
    const payload = JSON.parse(base64UrlToBuffer(parts[1]).toString('utf8'));
    const signature = base64UrlToBuffer(parts[2]);
    if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
      return { status: 'invalid', error: 'Unsupported token algorithm' };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload?.aud !== FIREBASE_PROJECT_ID || payload?.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      return { status: 'invalid', error: 'Token project or issuer mismatch' };
    }
    if (typeof payload?.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
      return { status: 'invalid', error: 'Invalid token subject' };
    }
    if (typeof payload?.exp !== 'number' || payload.exp <= nowSec - 30) {
      return { status: 'invalid', error: 'Authentication token expired' };
    }
    if (typeof payload?.iat !== 'number' || payload.iat > nowSec + 300) {
      return { status: 'invalid', error: 'Invalid token timestamp' };
    }
    let keys = await getFirebasePublicKeys(false);
    let pubKey = keys.get(header.kid);
    if (!pubKey) {
      keys = await getFirebasePublicKeys(true);
      pubKey = keys.get(header.kid);
    }
    if (!pubKey) return { status: 'invalid', error: 'Unknown signing key' };
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    if (!verifier.verify(pubKey, signature)) {
      return { status: 'invalid', error: 'Invalid token signature' };
    }
    return {
      status: 'valid',
      user: {
        uid: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : '',
        name: typeof payload.name === 'string' ? payload.name : '',
      },
    };
  } catch {
    return { status: 'invalid', error: 'Could not verify authentication token' };
  }
}

function readFsString(field: any): string {
  return typeof field?.stringValue === 'string' ? field.stringValue.trim() : '';
}
function readFsBool(field: any): boolean | undefined {
  return typeof field?.booleanValue === 'boolean' ? field.booleanValue : undefined;
}
function readFsNumber(field: any): number | undefined {
  if (typeof field?.integerValue === 'string' || typeof field?.integerValue === 'number') {
    const n = Number(field.integerValue);
    return Number.isFinite(n) ? n : undefined;
  }
  if (typeof field?.doubleValue === 'number' && Number.isFinite(field.doubleValue)) return field.doubleValue;
  return undefined;
}
function readFsStringArray(field: any): string[] {
  const vals = field?.arrayValue?.values;
  return Array.isArray(vals) ? vals.map((v: any) => readFsString(v)).filter(Boolean) : [];
}

async function inspectRoomAuthorization(roomId: string): Promise<RoomAccessRecord> {
  const cleanId = String(roomId || '').trim();
  const isPmi = cleanId.startsWith('pmi-');
  const pmiUid = isPmi ? cleanId.slice(4).trim() : '';
  const record: RoomAccessRecord = {
    exists: false,
    ended: false,
    locked: false,
    hostIds: new Set<string>(),
    hostEmails: new Set<string>(),
    creatorTokens: new Set<string>(),
    admittedList: new Set<string>(),
    maxParticipants: MAX_ROOM_PARTICIPANTS,
  };
  if (!SAFE_ROOM_ID_REGEX.test(cleanId)) return record;
  if (pmiUid) record.hostIds.add(pmiUid);

  const [roomRes, meetingRes, queryRes, pmiProfileRes] = await Promise.allSettled([
    fetch(`${FIRESTORE_BASE}/rooms/${encodeURIComponent(cleanId)}`, { signal: AbortSignal.timeout(2200) }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}/meetings/${encodeURIComponent(cleanId)}`, { signal: AbortSignal.timeout(2200) }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2200),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'meetings' }],
          where: { fieldFilter: { field: { fieldPath: 'roomId' }, op: 'EQUAL', value: { stringValue: cleanId } } },
          limit: 1,
        },
      }),
    }).then((r) => (r.ok ? r.json() : null)),
    pmiUid
      ? fetch(`${FIRESTORE_BASE}/userProfiles/${encodeURIComponent(pmiUid)}`, { signal: AbortSignal.timeout(2200) }).then((r) => (r.ok ? r.json() : null))
      : Promise.resolve(null),
  ]);

  const roomDoc = roomRes.status === 'fulfilled' && roomRes.value?.fields ? roomRes.value.fields : null;
  let meetingDoc = meetingRes.status === 'fulfilled' && meetingRes.value?.fields ? meetingRes.value.fields : null;
  if (!meetingDoc && queryRes.status === 'fulfilled' && Array.isArray(queryRes.value)) {
    const match = queryRes.value.find((item: any) => item?.document?.fields);
    if (match?.document?.fields) meetingDoc = match.document.fields;
  }
  const pmiProfileDoc = pmiProfileRes.status === 'fulfilled' && pmiProfileRes.value?.fields ? pmiProfileRes.value.fields : null;
  if (roomDoc || meetingDoc || pmiProfileDoc) record.exists = true;

  let recurrence = '';
  let isRecurring = false;
  let isReusable = isPmi;
  let roomStatus = '';
  let meetingStatus = '';
  let hostEndedFlag = false;
  let roomEndedAtMs = 0;
  let meetingEndedAtMs = 0;
  let roomLastActiveAtMs = 0;
  let meetingLastActiveAtMs = 0;

  const addDocs = (f: any, isRoomDoc: boolean) => {
    if (!f) return;
    const status = readFsString(f.status).toLowerCase();
    if (isRoomDoc) roomStatus = status;
    else meetingStatus = status;
    if (readFsBool(f.hostEnded) === true) hostEndedFlag = true;
    if (readFsBool(f.locked) === true) record.locked = true;

    const rec = readFsString(f.recurrence).toLowerCase();
    if (rec && rec !== 'none') {
      recurrence = rec;
      isRecurring = true;
      isReusable = true;
    }
    if (readFsBool(f.isRecurring) === true) {
      isRecurring = true;
      isReusable = true;
    }
    if (readFsBool(f.isReusable) === true) {
      isReusable = true;
    }

    const endedAt = Math.max(readFsNumber(f.endedAtMs) || 0, readFsNumber(f.lastEndedAtMs) || 0);
    const activeAt = readFsNumber(f.lastActiveAtMs) || 0;
    if (isRoomDoc) {
      roomEndedAtMs = Math.max(roomEndedAtMs, endedAt);
      roomLastActiveAtMs = Math.max(roomLastActiveAtMs, activeAt);
    } else {
      meetingEndedAtMs = Math.max(meetingEndedAtMs, endedAt);
      meetingLastActiveAtMs = Math.max(meetingLastActiveAtMs, activeAt);
    }

    const hostId = readFsString(f.hostId);
    const originalHostId = readFsString(f.originalHostId);
    const hostTransferredAt = readFsNumber(f.hostTransferredAt);
    if (hostId) record.hostIds.add(hostId);
    if (originalHostId && (isRoomDoc ? !hostTransferredAt : true)) record.hostIds.add(originalHostId);
    const createdBy = readFsString(f.createdBy);
    if (createdBy) {
      if (createdBy.includes('@')) record.hostEmails.add(createdBy.toLowerCase());
      else record.hostIds.add(createdBy);
    }
    for (const co of [...readFsStringArray(f.coHostUids), ...readFsStringArray(f.coHosts)]) record.hostIds.add(co);
    const hostEmail = readFsString(f.hostEmail).toLowerCase();
    if (hostEmail) record.hostEmails.add(hostEmail);
    const creatorToken = readFsString(f.creatorToken);
    if (creatorToken) record.creatorTokens.add(creatorToken);
    for (const adm of readFsStringArray(f.admittedList)) record.admittedList.add(adm);
    const cap = readFsNumber(f.maxParticipants);
    if (cap && cap >= 2) record.maxParticipants = Math.min(MAX_ROOM_PARTICIPANTS, Math.floor(cap));
  };

  addDocs(meetingDoc, false);
  addDocs(roomDoc, true);

  const latestEndedAtMs = Math.max(roomEndedAtMs, meetingEndedAtMs);
  const latestActiveAtMs = Math.max(roomLastActiveAtMs, meetingLastActiveAtMs);

  if (isReusable || isRecurring || (recurrence && recurrence !== 'none')) {
    record.ended =
      latestEndedAtMs > 0 &&
      Date.now() - latestEndedAtMs < 45_000 &&
      !(latestActiveAtMs > latestEndedAtMs);
  } else if (roomStatus === 'active' && !hostEndedFlag) {
    record.ended = false;
  } else if (meetingStatus === 'active' && meetingLastActiveAtMs > roomEndedAtMs) {
    record.ended = false;
  } else if (roomStatus === 'ended' || meetingStatus === 'ended' || hostEndedFlag) {
    record.ended = true;
  }

  return record;
}

async function verifyFeedExportToken(roomId: string, feedToken: string): Promise<boolean> {
  if (!SAFE_ROOM_ID_REGEX.test(roomId) || !feedToken || feedToken.length > 256) return false;
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/rooms/${encodeURIComponent(roomId)}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2200),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'feedExports' }],
          where: { fieldFilter: { field: { fieldPath: 'token' }, op: 'EQUAL', value: { stringValue: feedToken } } },
          limit: 1,
        },
      }),
    });
    if (!resp.ok) return false;
    const rows = (await resp.json()) as any[];
    const match = Array.isArray(rows) ? rows.find((r) => r?.document?.fields) : null;
    if (!match?.document?.fields) return false;
    return readFsBool(match.document.fields.active) !== false;
  } catch {
    return false;
  }
}

function isCallerRoomHost(roomAuth: RoomAccessRecord, user: VerifiedFirebaseUser | null, creatorToken: string): boolean {
  if (creatorToken && roomAuth.creatorTokens.has(creatorToken)) return true;
  if (user) {
    if (roomAuth.hostIds.has(user.uid)) return true;
    if (creatorToken && roomAuth.hostIds.has(`creator:${creatorToken}`)) return true;
    if (user.email && roomAuth.hostEmails.has(user.email.toLowerCase())) return true;
  }
  return false;
}

function isCallerAdmittedToLockedRoom(roomAuth: RoomAccessRecord, user: VerifiedFirebaseUser | null, creatorToken: string): boolean {
  if (isCallerRoomHost(roomAuth, user, creatorToken)) return true;
  if (!user) return false;
  if (roomAuth.admittedList.has(user.uid)) return true;
  if (user.email && (roomAuth.admittedList.has(user.email) || roomAuth.admittedList.has(user.email.toLowerCase()))) return true;
  return false;
}

function normalizeLiveKitWsUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, 'wss://');
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'ws://');
  return `wss://${trimmed}`;
}

function normalizeLiveKitHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^wss:\/\//i.test(trimmed)) return trimmed.replace(/^wss:\/\//i, 'https://');
  if (/^ws:\/\//i.test(trimmed)) return trimmed.replace(/^ws:\/\//i, 'http://');
  return `https://${trimmed}`;
}

function sanitizeParticipantMetadata(rawMetadata: unknown, verifiedHost: boolean, verifiedUid: string): string {
  const str = typeof rawMetadata === 'object' && rawMetadata !== null ? JSON.stringify(rawMetadata) : String(rawMetadata ?? '');
  if (!str) return '';
  try {
    const parsed = JSON.parse(str);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const cleaned = { ...parsed };
      cleaned.isHost = verifiedHost && parsed.isHost === true;
      if (verifiedUid) cleaned.uid = verifiedUid;
      else if (cleaned.uid) cleaned.uid = '';
      return JSON.stringify(cleaned).slice(0, 4096);
    }
  } catch {}
  return str.slice(0, 4096);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms))]);
}

export default async function handler(req: any, res: any) {
  if (!applyProtectedCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed. Use POST.' });

  const clientIp = getClientIp(req);
  const ipShort = checkSlidingRateLimit(`token_ip_1m:${clientIp}`, 18, 60_000);
  if (!ipShort.allowed) {
    res.setHeader('Retry-After', String(ipShort.retryAfterSec));
    return res.status(429).json({ error: 'Too many token requests. Please wait a moment and retry.' });
  }
  const ipLong = checkSlidingRateLimit(`token_ip_10m:${clientIp}`, 60, 600_000);
  if (!ipLong.allowed) {
    res.setHeader('Retry-After', String(ipLong.retryAfterSec));
    return res.status(429).json({ error: 'Rate limit exceeded for token requests.' });
  }

  const body = parseRequestBody(req);
  const room = String(body.room || '').trim();
  const rawUsername = String(body.username || '').trim();
  const rawMetadata = body.metadata ?? '';
  const subscriberOnly = body.subscriberOnly === true;
  const creatorToken = String(body.creatorToken || '').trim().slice(0, 160);
  const feedToken = String(body.feedToken || '').trim().slice(0, 256);

  if (!room || !SAFE_ROOM_ID_REGEX.test(room)) {
    return res.status(400).json({ error: 'Valid room identifier is required.' });
  }
  if (!rawUsername || rawUsername.length > 128) {
    return res.status(400).json({ error: 'Valid participant username is required.' });
  }

  const roomRate = checkSlidingRateLimit(`token_room_1m:${room}`, 30, 60_000);
  if (!roomRate.allowed) {
    res.setHeader('Retry-After', String(roomRate.retryAfterSec));
    return res.status(429).json({ error: 'This room is receiving too many join requests.' });
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status === 'invalid') return res.status(401).json({ error: authResult.error });
  const verifiedUser = authResult.status === 'valid' ? authResult.user : null;

  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const rawUrl = (process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL || process.env.VITE_LIVEKIT_URL || '').trim();
  const wsUrl = normalizeLiveKitWsUrl(rawUrl);
  const httpHost = normalizeLiveKitHttpUrl(rawUrl);

  if (!apiKey || !apiSecret) {
    return res.status(500).json({ error: 'LiveKit server configuration is missing.' });
  }

  const roomAuth = await inspectRoomAuthorization(room);
  const isHost = isCallerRoomHost(roomAuth, verifiedUser, creatorToken);

  if (subscriberOnly) {
    if (!roomAuth.exists || roomAuth.ended) {
      return res.status(403).json({ error: 'Isolated feed is unavailable because this meeting is not active.' });
    }
    const feedAuthorized = feedToken ? await verifyFeedExportToken(room, feedToken) : isHost;
    if (!feedAuthorized) {
      return res.status(403).json({ error: 'Valid feed export authorization is required.' });
    }
  } else if (!roomAuth.exists) {
    if (!verifiedUser) {
      return res.status(403).json({ error: 'Meeting room not found or host has not started it yet.' });
    }
    const createRate = checkSlidingRateLimit(`create_room_uid:${verifiedUser.uid}`, 8, 600_000);
    if (!createRate.allowed) {
      res.setHeader('Retry-After', String(createRate.retryAfterSec));
      return res.status(429).json({ error: 'Room creation limit reached. Please wait a few minutes.' });
    }
  } else {
    if (roomAuth.ended && !isHost) {
      return res.status(403).json({ error: 'This meeting has ended. Ask the host to reopen or start a new session.' });
    }
    if (roomAuth.locked && !isCallerAdmittedToLockedRoom(roomAuth, verifiedUser, creatorToken)) {
      return res.status(403).json({ error: 'This meeting is locked by the host.' });
    }
  }

  try {
    if (httpHost) {
      const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
      try {
        const existingParticipants = await withTimeout(roomService.listParticipants(room), 1600, 'LIST_PARTICIPANTS');
        if (Array.isArray(existingParticipants) && existingParticipants.length >= roomAuth.maxParticipants) {
          return res.status(429).json({
            error: `Meeting room has reached the ${roomAuth.maxParticipants}-participant limit.`,
          });
        }
      } catch {}

      try {
        await withTimeout(
          roomService.createRoom({
            name: room,
            emptyTimeout: 45,
            departureTimeout: 15,
            maxParticipants: roomAuth.maxParticipants,
          }),
          1800,
          'CREATE_ROOM'
        );
      } catch (roomErr: any) {
        console.warn('[api/get-participant-token] createRoom notice:', roomErr?.message || roomErr);
      }
    }

    const safeMetadata = sanitizeParticipantMetadata(rawMetadata, isHost, verifiedUser?.uid || '');
    const at = new AccessToken(apiKey, apiSecret, {
      identity: rawUsername,
      metadata: safeMetadata,
      ttl: '45m',
    });

    at.addGrant({
      roomJoin: true,
      room,
      canPublish: !subscriberOnly,
      canSubscribe: true,
      canPublishData: !subscriberOnly,
      canUpdateOwnMetadata: !subscriberOnly,
    });

    const token = await at.toJwt();
    return res.status(200).json({ token, room, username: rawUsername, serverUrl: wsUrl });
  } catch (err: any) {
    console.error('[api/get-participant-token] Error:', err);
    return res.status(500).json({ error: 'Failed to generate access token.' });
  }
}
