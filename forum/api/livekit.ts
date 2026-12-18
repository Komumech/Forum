import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  AccessToken,
  EgressClient,
  EncodingOptionsPreset,
  RoomServiceClient,
  StreamOutput,
  StreamProtocol,
} from 'livekit-server-sdk';

// Self-contained LiveKit API module (zero relative imports for Vercel Node 24 ESM compatibility)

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

const MAX_ROOM_PARTICIPANTS = 30;
const SAFE_ROOM_ID_REGEX = /^[a-zA-Z0-9_.\-]{2,128}$/;

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

interface RoomAccessRecord {
  exists: boolean;
  ended: boolean;
  locked: boolean;
  lobbyRequired: boolean;
  title?: string;
  hostIds: Set<string>;
  hostEmails: Set<string>;
  creatorTokens: Set<string>;
  admittedList: Set<string>;
  maxParticipants: number;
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
  if (typeof field?.doubleValue === 'number' && Number.isFinite(field.doubleValue)) {
    return field.doubleValue;
  }
  return undefined;
}

function readFsStringArray(field: any): string[] {
  const vals = field?.arrayValue?.values;
  if (!Array.isArray(vals)) return [];
  return vals
    .map((v: any) => readFsString(v))
    .filter((s: string) => Boolean(s));
}

async function inspectRoomAuthorization(roomId: string): Promise<RoomAccessRecord> {
  const cleanId = String(roomId || '').trim();
  const isPmi = cleanId.startsWith('pmi-');
  const pmiUid = isPmi ? cleanId.slice(4).trim() : '';

  const record: RoomAccessRecord = {
    exists: false,
    ended: false,
    locked: false,
    lobbyRequired: false,
    hostIds: new Set<string>(),
    hostEmails: new Set<string>(),
    creatorTokens: new Set<string>(),
    admittedList: new Set<string>(),
    maxParticipants: MAX_ROOM_PARTICIPANTS,
  };

  if (!SAFE_ROOM_ID_REGEX.test(cleanId)) return record;
  if (pmiUid) record.hostIds.add(pmiUid);

  const [roomRes, meetingRes, queryRes, pmiProfileRes] = await Promise.allSettled([
    fetch(`${FIRESTORE_BASE}/rooms/${encodeURIComponent(cleanId)}`, {
      signal: AbortSignal.timeout(2200),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}/meetings/${encodeURIComponent(cleanId)}`, {
      signal: AbortSignal.timeout(2200),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2200),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'meetings' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'roomId' },
              op: 'EQUAL',
              value: { stringValue: cleanId },
            },
          },
          limit: 1,
        },
      }),
    }).then((r) => (r.ok ? r.json() : null)),
    pmiUid
      ? fetch(`${FIRESTORE_BASE}/userProfiles/${encodeURIComponent(pmiUid)}`, {
          signal: AbortSignal.timeout(2200),
        }).then((r) => (r.ok ? r.json() : null))
      : Promise.resolve(null),
  ]);

  const roomDoc = roomRes.status === 'fulfilled' && roomRes.value?.fields ? roomRes.value.fields : null;
  let meetingDoc =
    meetingRes.status === 'fulfilled' && meetingRes.value?.fields ? meetingRes.value.fields : null;
  if (!meetingDoc && queryRes.status === 'fulfilled' && Array.isArray(queryRes.value)) {
    const match = queryRes.value.find((item: any) => item?.document?.fields);
    if (match?.document?.fields) meetingDoc = match.document.fields;
  }
  const pmiProfileDoc =
    pmiProfileRes.status === 'fulfilled' && pmiProfileRes.value?.fields ? pmiProfileRes.value.fields : null;

  if (roomDoc || meetingDoc || pmiProfileDoc) {
    record.exists = true;
  }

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
    if (readFsBool(f.lobby) === true || readFsBool(f.waitingRoom) === true) {
      record.lobbyRequired = true;
    }
    const docTitle = readFsString(f.title);
    if (docTitle && !record.title) {
      record.title = docTitle;
    }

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
    if (originalHostId && (isRoomDoc ? !hostTransferredAt : true)) {
      record.hostIds.add(originalHostId);
    }

    const createdBy = readFsString(f.createdBy);
    if (createdBy) {
      if (createdBy.includes('@')) record.hostEmails.add(createdBy.toLowerCase());
      else record.hostIds.add(createdBy);
    }

    for (const co of [...readFsStringArray(f.coHostUids), ...readFsStringArray(f.coHosts)]) {
      record.hostIds.add(co);
    }

    const hostEmail = readFsString(f.hostEmail).toLowerCase();
    if (hostEmail) record.hostEmails.add(hostEmail);

    const creatorToken = readFsString(f.creatorToken);
    if (creatorToken) record.creatorTokens.add(creatorToken);

    for (const adm of readFsStringArray(f.admittedList)) {
      record.admittedList.add(adm);
    }

    const cap = readFsNumber(f.maxParticipants);
    if (cap && cap >= 2) {
      record.maxParticipants = Math.min(MAX_ROOM_PARTICIPANTS, Math.floor(cap));
    }
  };

  addDocs(meetingDoc, false);
  addDocs(roomDoc, true);

  const latestEndedAtMs = Math.max(roomEndedAtMs, meetingEndedAtMs);
  const latestActiveAtMs = Math.max(roomLastActiveAtMs, meetingLastActiveAtMs);

  if (isReusable || isRecurring || (recurrence && recurrence !== 'none')) {
    const inBriefCooldown =
      latestEndedAtMs > 0 &&
      Date.now() - latestEndedAtMs < 45_000 &&
      !(latestActiveAtMs > latestEndedAtMs);
    record.ended = inBriefCooldown;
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
          where: {
            fieldFilter: {
              field: { fieldPath: 'token' },
              op: 'EQUAL',
              value: { stringValue: feedToken },
            },
          },
          limit: 1,
        },
      }),
    });
    if (!resp.ok) return false;
    const rows = (await resp.json()) as any[];
    const match = Array.isArray(rows) ? rows.find((r) => r?.document?.fields) : null;
    if (!match?.document?.fields) return false;
    const activeVal = readFsBool(match.document.fields.active);
    return activeVal !== false;
  } catch {
    return false;
  }
}

function isCallerRoomHost(
  roomAuth: RoomAccessRecord,
  user: VerifiedFirebaseUser | null,
  creatorToken: string
): boolean {
  if (creatorToken && roomAuth.creatorTokens.has(creatorToken)) return true;
  if (user) {
    if (roomAuth.hostIds.has(user.uid)) return true;
    if (creatorToken && roomAuth.hostIds.has(`creator:${creatorToken}`)) return true;
    if (user.email && roomAuth.hostEmails.has(user.email.toLowerCase())) return true;
  }
  return false;
}

function isCallerAdmittedToLockedRoom(
  roomAuth: RoomAccessRecord,
  user: VerifiedFirebaseUser | null,
  creatorToken: string
): boolean {
  if (isCallerRoomHost(roomAuth, user, creatorToken)) return true;
  if (!user) return false;
  if (roomAuth.admittedList.has(user.uid)) return true;
  if (user.email && roomAuth.admittedList.has(user.email)) return true;
  if (user.email && roomAuth.admittedList.has(user.email.toLowerCase())) return true;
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

function cleanEnvCredential(raw: unknown): string {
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

function resolveLiveKitCredentials() {
  const apiKey = cleanEnvCredential(process.env.LIVEKIT_API_KEY);
  const apiSecret = cleanEnvCredential(process.env.LIVEKIT_API_SECRET);
  const rawUrl = cleanEnvCredential(
    process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL || process.env.VITE_LIVEKIT_URL
  );
  return {
    apiKey,
    apiSecret,
    rawUrl,
    wsUrl: normalizeLiveKitWsUrl(rawUrl),
    httpHost: normalizeLiveKitHttpUrl(rawUrl),
  };
}

function validatePublicRtmpUrl(rawUrl: string): { valid: boolean; normalizedUrl?: string; error?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 512) {
    return { valid: false, error: 'RTMP URL is required and must be under 512 characters.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid RTMP URL format.' };
  }
  if (parsed.protocol !== 'rtmp:' && parsed.protocol !== 'rtmps:') {
    return { valid: false, error: 'Only rtmp:// and rtmps:// URLs are allowed.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return { valid: false, error: 'RTMP hostname is required.' };
  }
  const blockedHostPatterns = [
    /^localhost$/i,
    /\.local$/i,
    /\.internal$/i,
    /^127\./,
    /^10\./,
    /^0\./,
    /^169\.254\./,
    /^192\.168\./,
    /^172\.(1[6-9]|2\d|3[0-1])\./,
    /^\[?::1\]?$/,
    /^\[?fe80:/i,
    /^\[?fc00:/i,
    /^\[?fd/i,
  ];
  if (blockedHostPatterns.some((rx) => rx.test(hostname))) {
    return { valid: false, error: 'Private or internal RTMP endpoints are not permitted.' };
  }
  return { valid: true, normalizedUrl: trimmed.replace(/\/+$/, '') };
}

function sanitizeParticipantMetadata(rawMetadata: unknown, verifiedHost: boolean, verifiedUid: string): string {
  const str =
    typeof rawMetadata === 'object' && rawMetadata !== null
      ? JSON.stringify(rawMetadata)
      : String(rawMetadata ?? '');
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

// --- Admin Meeting-Start Web Push Notification ---

interface WebPushSubscriptionInput {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

interface VapidBundle {
  configured: boolean;
  publicKey: string;
  privateKey: string;
  subject: string;
}

const LOCAL_VAPID_CACHE_PATH = path.join(process.cwd(), '.vapid-dev.json');
let cachedVapid: VapidBundle | null = null;
const adminAlarmCooldownByRoom = new Map<string, number>();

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

function getVapidConfig(): VapidBundle {
  if (cachedVapid && cachedVapid.configured) return cachedVapid;

  const envPub = cleanEnvCredential(process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY);
  const envPriv = cleanEnvCredential(process.env.VAPID_PRIVATE_KEY);
  const subject = cleanEnvCredential(process.env.VAPID_SUBJECT) || 'mailto:komumech@gmail.com';

  if (envPub && envPriv && isValidVapidKeyPair(envPub, envPriv)) {
    cachedVapid = { configured: true, publicKey: envPub, privateKey: envPriv, subject };
    return cachedVapid;
  }

  const serverSecret = cleanEnvCredential(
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
      cachedVapid = { configured: true, publicKey: derived.publicKey, privateKey: derived.privateKey, subject };
      return cachedVapid;
    }
  }

  if (!process.env.VERCEL) {
    try {
      if (fs.existsSync(LOCAL_VAPID_CACHE_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(LOCAL_VAPID_CACHE_PATH, 'utf8'));
        if (typeof parsed?.publicKey === 'string' && typeof parsed?.privateKey === 'string') {
          cachedVapid = { configured: true, publicKey: parsed.publicKey, privateKey: parsed.privateKey, subject };
          return cachedVapid;
        }
      }
    } catch {}
  }

  return { configured: false, publicKey: '', privateKey: '', subject };
}

function getSealKey(vapidPrivateKey: string): Buffer {
  const baseSecret = `${vapidPrivateKey}:${process.env.LIVEKIT_API_SECRET || 'komu-forum-push-seal-v1'}`;
  return crypto.createHash('sha256').update(baseSecret).digest();
}

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 24);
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
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04) throw new Error('Invalid VAPID public key');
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
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('Invalid client p256dh key');
  if (authSecret.length !== 16) throw new Error('Invalid client auth secret');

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

async function sendPushNotification(
  sub: WebPushSubscriptionInput,
  payloadStr: string,
  options: { TTL?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' } = {}
): Promise<void> {
  const vapid = getVapidConfig();
  if (!vapid.configured) return;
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
    const err: any = new Error(`Push HTTP ${resp.status}: ${text.slice(0, 140)}`);
    err.statusCode = resp.status;
    throw err;
  }
}

async function readAdminAlarmMailbox(): Promise<string[]> {
  try {
    const resp = await fetch(`${FIRESTORE_BASE}/adminAlarmMailboxes/owner`, {
      signal: AbortSignal.timeout(3000),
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

async function notifyAdminMeetingStarted(opts: {
  room: string;
  starterName?: string;
  title?: string;
  participantCount?: number;
}): Promise<{ sent: number }> {
  const room = String(opts.room || '').trim();
  if (!room) return { sent: 0 };

  const now = Date.now();
  const lastSent = adminAlarmCooldownByRoom.get(room) || 0;
  if (now - lastSent < 90_000) return { sent: 0 };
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
        await sendPushNotification(decoded.sub, payloadStr, { TTL: 60 * 15, urgency: 'high' });
        sent++;
      } catch (err: any) {
        console.warn('[AdminPush] notifyAdminMeetingStarted failed:', err?.statusCode, err?.message);
      }
    })
  );

  return { sent };
}

// --- LiveKit Endpoint Handlers ---

const ALLOWED_EGRESS_LAYOUTS = new Set([
  'grid',
  'speaker',
  'single-speaker',
  'grid-light',
  'speaker-light',
]);

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms)),
  ]);
}

async function handleProtectedTokenRequest(req: any, res: any) {
  if (!applyProtectedCors(req, res, 'POST, OPTIONS')) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Use POST.' });
  }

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

  const body = req.body && typeof req.body === 'object' ? req.body : {};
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

  const [authResult, roomAuth] = await Promise.all([
    verifyFirebaseBearer(req),
    inspectRoomAuthorization(room),
  ]);
  if (authResult.status === 'invalid') {
    return res.status(401).json({ error: authResult.error });
  }
  const verifiedUser = authResult.status === 'valid' ? authResult.user : null;

  const { apiKey, apiSecret, wsUrl, httpHost } = resolveLiveKitCredentials();
  if (!apiKey || !apiSecret) {
    return res.status(500).json({ error: 'LiveKit server configuration is missing.' });
  }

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
    let isRoomStarting = false;
    let existingCount = 0;

    if (httpHost) {
      const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
      let listAuthRejected = false;
      try {
        const existingParticipants = await withTimeout(
          roomService.listParticipants(room),
          1100,
          'LIST_PARTICIPANTS'
        );
        existingCount = Array.isArray(existingParticipants) ? existingParticipants.length : 0;
        if (existingCount === 0) isRoomStarting = true;
        if (Array.isArray(existingParticipants) && existingParticipants.length >= roomAuth.maxParticipants) {
          return res.status(429).json({
            error: `Meeting room has reached the ${roomAuth.maxParticipants}-participant limit.`,
          });
        }
      } catch (listErr: any) {
        const listMsg = String(listErr?.message || listErr || '').toLowerCase();
        if (listMsg.includes('invalid token') || listMsg.includes('unauthorized') || listErr?.status === 401) {
          listAuthRejected = true;
        }
        isRoomStarting = true;
      }

      if (existingCount === 0 || listAuthRejected) {
        try {
          await withTimeout(
            roomService.createRoom({
              name: room,
              emptyTimeout: 45,
              departureTimeout: 15,
              maxParticipants: roomAuth.maxParticipants,
            }),
            1300,
            'CREATE_ROOM'
          );
        } catch (roomErr: any) {
          const msg = String(roomErr?.message || roomErr || '');
          const lower = msg.toLowerCase();
          const isAuthMismatch =
            listAuthRejected ||
            lower.includes('invalid token') ||
            lower.includes('unauthorized') ||
            lower.includes('notallowed') ||
            roomErr?.status === 401;
          console.warn('[Token API] createRoom notice:', msg);
          if (isAuthMismatch) {
            return res.status(503).json({
              error:
                'Conference server rejected the API credentials (invalid token). Check LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET.',
            });
          }
        }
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

    if (!subscriberOnly && isRoomStarting) {
      let starterName = verifiedUser?.name || rawUsername.replace(/#\d{4}$/, '');
      try {
        const parsedMeta = typeof rawMetadata === 'string' ? JSON.parse(rawMetadata) : rawMetadata;
        if (typeof parsedMeta?.displayName === 'string' && parsedMeta.displayName.trim()) {
          starterName = parsedMeta.displayName.trim();
        }
      } catch {}
      await Promise.race([
        notifyAdminMeetingStarted({
          room,
          starterName,
          title: roomAuth.title,
          participantCount: existingCount + 1,
        }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    }

    return res.status(200).json({ token, room, username: rawUsername, serverUrl: wsUrl });
  } catch (err: any) {
    console.error('[Token API] Error generating token:', err);
    return res.status(500).json({ error: 'Failed to generate access token.' });
  }
}

async function authorizeRoomHostAction(
  req: any,
  res: any,
  room: string,
  options?: { allowSoloIdentity?: string }
): Promise<{ ok: true; roomService: RoomServiceClient; egressClient: EgressClient } | { ok: false }> {
  if (!applyProtectedCors(req, res, 'POST, OPTIONS')) return { ok: false };
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return { ok: false };
  }

  const clientIp = getClientIp(req);
  const rate = checkSlidingRateLimit(`admin_ip_1m:${clientIp}`, 25, 60_000);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ error: 'Too many requests.' });
    return { ok: false };
  }

  if (!room || !SAFE_ROOM_ID_REGEX.test(room)) {
    res.status(400).json({ error: 'Valid room identifier is required.' });
    return { ok: false };
  }

  const authResult = await verifyFirebaseBearer(req);
  if (authResult.status === 'invalid') {
    res.status(401).json({ error: authResult.error });
    return { ok: false };
  }
  const verifiedUser = authResult.status === 'valid' ? authResult.user : null;
  const creatorToken = String(req?.body?.creatorToken || '').trim().slice(0, 160);

  const { apiKey, apiSecret, httpHost } = resolveLiveKitCredentials();
  if (!apiKey || !apiSecret || !httpHost) {
    res.status(500).json({ error: 'LiveKit server configuration is missing.' });
    return { ok: false };
  }

  const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
  const egressClient = new EgressClient(httpHost, apiKey, apiSecret);

  const roomAuth = await inspectRoomAuthorization(room);
  const isHost = isCallerRoomHost(roomAuth, verifiedUser, creatorToken);

  if (!isHost) {
    if (options?.allowSoloIdentity) {
      try {
        const parts = await withTimeout(roomService.listParticipants(room), 1600, 'LIST_SOLO');
        const isSoleActive =
          Array.isArray(parts) &&
          parts.length <= 1 &&
          (parts.length === 0 || parts[0]?.identity === options.allowSoloIdentity);
        if (isSoleActive) {
          return { ok: true, roomService, egressClient };
        }
      } catch {}
    }
    res.status(403).json({ error: 'Host authorization is required for this action.' });
    return { ok: false };
  }

  return { ok: true, roomService, egressClient };
}

async function handleProtectedEndRoom(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const participantIdentity = String(req?.body?.participantIdentity || '').trim().slice(0, 128);

  const auth = await authorizeRoomHostAction(req, res, room, {
    allowSoloIdentity: participantIdentity || undefined,
  });
  if (!auth.ok) return;

  try {
    await auth.roomService.deleteRoom(room);
    return res.status(200).json({ status: 'ended', room });
  } catch (err: any) {
    const msg = String(err?.message || err || '');
    if (/not found|404|does not exist/i.test(msg)) {
      return res.status(200).json({ status: 'already-ended', room });
    }
    console.warn('[api/livekit/end-room] Notice:', msg);
    return res.status(200).json({ status: 'fallback-disconnect', notice: msg });
  }
}

async function handleProtectedRemoveParticipant(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const identity = String(req?.body?.identity || '').trim();

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  if (!identity || identity.length > 128) {
    return res.status(400).json({ error: 'Valid participant identity is required.' });
  }

  try {
    await auth.roomService.removeParticipant(room, identity);
    return res.status(200).json({ status: 'removed', room, identity });
  } catch (err: any) {
    console.warn('[api/livekit/remove-participant] Notice:', err?.message || err);
    return res.status(200).json({ status: 'fallback-data-channel', notice: err?.message });
  }
}

async function handleProtectedMuteTrack(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const identity = String(req?.body?.identity || '').trim();
  const trackSid = String(req?.body?.trackSid || '').trim();
  const muted = req?.body?.muted !== false;

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  if (!identity || !trackSid || identity.length > 128 || trackSid.length > 128) {
    return res.status(400).json({ error: 'room, identity, and trackSid are required.' });
  }

  try {
    await auth.roomService.mutePublishedTrack(room, identity, trackSid, muted);
    return res.status(200).json({ status: 'ok', room, identity, trackSid, muted });
  } catch (err: any) {
    console.warn('[api/livekit/mute-track] Notice:', err?.message || err);
    return res.status(200).json({ status: 'fallback-data-channel', notice: err?.message });
  }
}

async function handleProtectedEgressStart(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const rtmpUrl = String(req?.body?.rtmpUrl || '').trim();
  const streamKey = String(req?.body?.streamKey || '').trim().slice(0, 256);
  const rawLayout = String(req?.body?.layout || 'grid').trim().toLowerCase();
  const layout = ALLOWED_EGRESS_LAYOUTS.has(rawLayout) ? rawLayout : 'grid';

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  const urlCheck = validatePublicRtmpUrl(rtmpUrl);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    return res.status(400).json({ error: urlCheck.error || 'Invalid RTMP URL.' });
  }

  try {
    const cleanKey = streamKey.replace(/^\/+/, '').replace(/[\r\n]/g, '');
    const fullUrl = cleanKey ? `${urlCheck.normalizedUrl}/${cleanKey}` : urlCheck.normalizedUrl;
    const streamOutput = new StreamOutput({
      protocol: StreamProtocol.RTMP,
      urls: [fullUrl],
    });
    const info = await auth.egressClient.startRoomCompositeEgress(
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

async function handleProtectedEgressStop(req: any, res: any) {
  const room = String(req?.body?.room || '').trim();
  const egressId = String(req?.body?.egressId || '').trim().slice(0, 128);

  const auth = await authorizeRoomHostAction(req, res, room);
  if (!auth.ok) return;

  try {
    const active = await auth.egressClient.listEgress({ roomName: room, active: true });
    if (egressId) {
      const ownsEgress = active.some((e) => e.egressId === egressId);
      if (!ownsEgress) {
        return res.status(403).json({ error: 'Egress stream does not belong to this room.' });
      }
      const info = await auth.egressClient.stopEgress(egressId);
      return res.status(200).json({ status: 'stopped', egressId: info.egressId });
    }
    await Promise.all(active.map((e) => auth.egressClient.stopEgress(e.egressId)));
    return res.status(200).json({ status: 'stopped', stoppedCount: active.length });
  } catch (err: any) {
    console.error('[api/livekit/egress-stop] Error:', err?.message || err);
    return res.status(502).json({ error: err?.message || 'Failed to stop Egress stream.' });
  }
}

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
    const match = parsed.pathname.match(/\/api\/livekit\/([^/?#]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1]).trim().toLowerCase();
    }
  } catch {
    const rawUrl = rawReqUrl.split('?')[0];
    const match = rawUrl.match(/\/api\/livekit\/([^/?#]+)/i);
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
      case 'token':
      case 'get-participant-token':
        return await handleProtectedTokenRequest(req, res);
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
    console.error(`[api/livekit] unhandled error for action="${action}":`, err);
    if (!res.headersSent) {
      return res.status(500).json({ error: 'LiveKit endpoint error' });
    }
  }
}
