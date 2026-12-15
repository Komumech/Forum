import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';

export type TextProviderId = 'groq' | 'mistral' | 'nvidia' | 'gemini';
export type AllAiQuotaId = TextProviderId | 'groq_whisper' | 'gemini_transcribe';

export interface StructuredActionItem {
  id: string;
  text: string;
  owner?: string;
  columnId: 'todo' | 'decisions' | 'ideas';
  done: boolean;
}

export interface AiModelOptionMeta {
  id: string; // e.g. 'auto' | 'groq:llama-3.3-70b-versatile'
  provider: TextProviderId | 'auto';
  modelId: string;
  label: string;
  providerLabel: string;
  description: string;
  tierNote: string;
}

export const AI_MODEL_CATALOG: AiModelOptionMeta[] = [
  {
    id: 'auto',
    provider: 'auto',
    modelId: 'auto',
    label: 'Auto (Smart Backup)',
    providerLabel: 'All Providers',
    description: 'Rotates across ready models and skips any cooling or exhausted provider',
    tierNote: 'Recommended',
  },
  {
    id: 'groq:llama-3.3-70b-versatile',
    provider: 'groq',
    modelId: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B',
    providerLabel: 'Groq',
    description: 'Ultra-fast summaries and action extraction',
    tierNote: 'Fastest',
  },
  {
    id: 'groq:llama-3.1-8b-instant',
    provider: 'groq',
    modelId: 'llama-3.1-8b-instant',
    label: 'Llama 3.1 8B Instant',
    providerLabel: 'Groq',
    description: 'High-volume lightweight backup with generous TPM',
    tierNote: 'High Quota',
  },
  {
    id: 'mistral:mistral-small-latest',
    provider: 'mistral',
    modelId: 'mistral-small-latest',
    label: 'Mistral Small',
    providerLabel: 'Mistral',
    description: 'Balanced writing & large monthly token pool',
    tierNote: 'Large Pool',
  },
  {
    id: 'mistral:open-mistral-nemo',
    provider: 'mistral',
    modelId: 'open-mistral-nemo',
    label: 'Mistral Nemo',
    providerLabel: 'Mistral',
    description: 'Fast lightweight Mistral fallback',
    tierNote: 'Lightweight',
  },
  {
    id: 'nvidia:meta/llama-3.3-70b-instruct',
    provider: 'nvidia',
    modelId: 'meta/llama-3.3-70b-instruct',
    label: 'Llama 3.3 70B Instruct',
    providerLabel: 'NVIDIA NIM',
    description: 'High-throughput enterprise inference backup',
    tierNote: 'High Throughput',
  },
  {
    id: 'gemini:gemini-4-hydrogen',
    provider: 'gemini',
    modelId: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    providerLabel: 'Gemini',
    description: 'Deep synthesis & structured Markdown via Interactions API',
    tierNote: 'Deep Synthesis',
  },
  {
    id: 'gemini:gemini-3.5-flash-lite',
    provider: 'gemini',
    modelId: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    providerLabel: 'Gemini',
    description: 'Low-latency Gemini backup model',
    tierNote: 'Lite Backup',
  },
];

export interface ProviderQuotaPolicy {
  minGapMs: number; // Global inter-request timer between worldwide requests
  rpmLimit: number; // Conservative free-tier requests per 60s window
  maxInputTokens: number; // Safe per-request input token budget (forces chunking above this)
  maxOutputTokens: number; // Conservative output cap to protect TPM/TPD
}

export const PROVIDER_QUOTA_POLICIES: Record<AllAiQuotaId, ProviderQuotaPolicy> = {
  groq: {
    minGapMs: 3_500,
    rpmLimit: 18,
    maxInputTokens: 2_600,
    maxOutputTokens: 1_150,
  },
  mistral: {
    minGapMs: 2_800,
    rpmLimit: 24,
    maxInputTokens: 4_200,
    maxOutputTokens: 1_300,
  },
  nvidia: {
    minGapMs: 3_200,
    rpmLimit: 24,
    maxInputTokens: 4_200,
    maxOutputTokens: 1_300,
  },
  gemini: {
    minGapMs: 4_200,
    rpmLimit: 10,
    maxInputTokens: 5_200,
    maxOutputTokens: 1_400,
  },
  groq_whisper: {
    minGapMs: 3_200,
    rpmLimit: 16,
    maxInputTokens: 2_000,
    maxOutputTokens: 800,
  },
  gemini_transcribe: {
    minGapMs: 4_500,
    rpmLimit: 10,
    maxInputTokens: 2_500,
    maxOutputTokens: 800,
  },
};

export interface GlobalAiQuotaDoc {
  id: AllAiQuotaId;
  lastRequestAtMs: number;
  cooldownUntilMs: number;
  exhaustedUntilMs: number;
  rpmWindowStartMs: number;
  rpmCount: number;
  consecutiveErrors: number;
  updatedAtMs: number;
  lastModel?: string;
  statusReason?: string;
}

export interface ProviderRuntimeStatus {
  id: AllAiQuotaId;
  configured: boolean;
  status: 'ready' | 'cooldown' | 'exhausted' | 'unconfigured';
  cooldownUntilMs: number;
  exhaustedUntilMs: number;
  remainingMs: number;
  rpmCount: number;
  rpmLimit: number;
  minGapMs: number;
  lastRequestAtMs: number;
  lastModel?: string;
  statusReason?: string;
}

const FIRESTORE_PROJECT_ID = 'forum-8f34e';
const FIRESTORE_DB_ID = '(default)';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;
const ALL_QUOTA_IDS: AllAiQuotaId[] = [
  'groq',
  'mistral',
  'nvidia',
  'gemini',
  'groq_whisper',
  'gemini_transcribe',
];

function createEmptyQuotaDoc(id: AllAiQuotaId): GlobalAiQuotaDoc {
  return {
    id,
    lastRequestAtMs: 0,
    cooldownUntilMs: 0,
    exhaustedUntilMs: 0,
    rpmWindowStartMs: 0,
    rpmCount: 0,
    consecutiveErrors: 0,
    updatedAtMs: Date.now(),
  };
}

const quotaCache: Record<AllAiQuotaId, GlobalAiQuotaDoc> = {
  groq: createEmptyQuotaDoc('groq'),
  mistral: createEmptyQuotaDoc('mistral'),
  nvidia: createEmptyQuotaDoc('nvidia'),
  gemini: createEmptyQuotaDoc('gemini'),
  groq_whisper: createEmptyQuotaDoc('groq_whisper'),
  gemini_transcribe: createEmptyQuotaDoc('gemini_transcribe'),
};

let lastFirestoreSyncAt = 0;
let inFlightSyncPromise: Promise<void> | null = null;
let lastTranscribeSyncAt: Record<'groq_whisper' | 'gemini_transcribe', number> = {
  groq_whisper: 0,
  gemini_transcribe: 0,
};

function readFsInt(field: any): number {
  if (!field || typeof field !== 'object') return 0;
  const raw = field.integerValue ?? field.doubleValue ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}

function readFsStr(field: any): string | undefined {
  if (!field || typeof field !== 'object') return undefined;
  return typeof field.stringValue === 'string' && field.stringValue ? field.stringValue : undefined;
}

function mergeQuotaState(id: AllAiQuotaId, remote: Partial<GlobalAiQuotaDoc>): GlobalAiQuotaDoc {
  const local = quotaCache[id];
  const rUpdated = Number(remote.updatedAtMs || 0);
  const lUpdated = Number(local.updatedAtMs || 0);

  // Use newer window/error counts while preserving the strictest active cooldown/exhausted ceiling
  const base = rUpdated >= lUpdated ? { ...local, ...remote } : local;
  const now = Date.now();
  const mergedWindowStart = Math.max(local.rpmWindowStartMs || 0, Number(remote.rpmWindowStartMs || 0));
  const sameWindow = now - mergedWindowStart < 60_000;

  const merged: GlobalAiQuotaDoc = {
    id,
    lastRequestAtMs: Math.max(local.lastRequestAtMs || 0, Number(remote.lastRequestAtMs || 0)),
    cooldownUntilMs: Math.max(local.cooldownUntilMs || 0, Number(remote.cooldownUntilMs || 0)),
    exhaustedUntilMs: Math.max(local.exhaustedUntilMs || 0, Number(remote.exhaustedUntilMs || 0)),
    rpmWindowStartMs: mergedWindowStart,
    rpmCount: sameWindow
      ? Math.max(local.rpmCount || 0, Number(remote.rpmCount || 0))
      : base.rpmCount || 0,
    consecutiveErrors: base.consecutiveErrors || 0,
    updatedAtMs: Math.max(now, lUpdated, rUpdated),
    lastModel: base.lastModel,
    statusReason: base.statusReason,
  };
  quotaCache[id] = merged;
  return merged;
}

export async function syncAllQuotaDocsFromFirestore(force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastFirestoreSyncAt < 1_500) return;
  if (inFlightSyncPromise) return inFlightSyncPromise;

  inFlightSyncPromise = (async () => {
    try {
      const resp = await fetch(`${FIRESTORE_BASE}:batchGet`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(2_200),
        body: JSON.stringify({
          documents: ALL_QUOTA_IDS.map(
            (id) => `projects/${FIRESTORE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents/aiQuota/${id}`
          ),
        }),
      });
      if (!resp.ok) return;
      const rows = await resp.json().catch(() => []);
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        const docObj = row?.found;
        if (!docObj?.fields) continue;
        const f = docObj.fields;
        const id = readFsStr(f.id) as AllAiQuotaId | undefined;
        if (!id || !ALL_QUOTA_IDS.includes(id)) continue;
        mergeQuotaState(id, {
          id,
          lastRequestAtMs: readFsInt(f.lastRequestAtMs),
          cooldownUntilMs: readFsInt(f.cooldownUntilMs),
          exhaustedUntilMs: readFsInt(f.exhaustedUntilMs),
          rpmWindowStartMs: readFsInt(f.rpmWindowStartMs),
          rpmCount: readFsInt(f.rpmCount),
          consecutiveErrors: readFsInt(f.consecutiveErrors),
          updatedAtMs: readFsInt(f.updatedAtMs),
          lastModel: readFsStr(f.lastModel),
          statusReason: readFsStr(f.statusReason),
        });
      }
      lastFirestoreSyncAt = Date.now();
    } catch {
      // Fall back safely to in-memory quota cache if network/Firestore is slow
    } finally {
      inFlightSyncPromise = null;
    }
  })();

  return inFlightSyncPromise;
}

async function writeQuotaDocToFirestore(docData: GlobalAiQuotaDoc): Promise<void> {
  const fields: Record<string, any> = {
    id: { stringValue: docData.id },
    lastRequestAtMs: { integerValue: String(Math.max(0, Math.floor(docData.lastRequestAtMs))) },
    cooldownUntilMs: { integerValue: String(Math.max(0, Math.floor(docData.cooldownUntilMs))) },
    exhaustedUntilMs: { integerValue: String(Math.max(0, Math.floor(docData.exhaustedUntilMs))) },
    rpmWindowStartMs: { integerValue: String(Math.max(0, Math.floor(docData.rpmWindowStartMs))) },
    rpmCount: { integerValue: String(Math.max(0, Math.min(200, Math.floor(docData.rpmCount)))) },
    consecutiveErrors: { integerValue: String(Math.max(0, Math.min(30, Math.floor(docData.consecutiveErrors)))) },
    updatedAtMs: { integerValue: String(Math.max(1, Math.floor(docData.updatedAtMs))) },
  };
  if (docData.lastModel) {
    fields.lastModel = { stringValue: docData.lastModel.slice(0, 80) };
  }
  if (docData.statusReason) {
    fields.statusReason = { stringValue: docData.statusReason.slice(0, 120) };
  }

  try {
    await fetch(`${FIRESTORE_BASE}/aiQuota/${encodeURIComponent(docData.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2_500),
      body: JSON.stringify({ fields }),
    });
  } catch {
    // Non-fatal: in-memory guard still protects this instance
  }
}

export function isProviderConfigured(id: AllAiQuotaId): boolean {
  switch (id) {
    case 'groq':
    case 'groq_whisper':
      return Boolean((process.env.GROQ_API_KEY || '').trim());
    case 'mistral':
      return Boolean((process.env.MISTRAL_API_KEY || '').trim());
    case 'nvidia':
      return Boolean((process.env.NVIDIA_API_KEY || '').trim());
    case 'gemini':
    case 'gemini_transcribe':
      return Boolean((process.env.GEMINI_API_KEY || '').trim());
    default:
      return false;
  }
}

export function evaluateProviderStatus(id: AllAiQuotaId, now = Date.now()): ProviderRuntimeStatus {
  const configured = isProviderConfigured(id);
  const policy = PROVIDER_QUOTA_POLICIES[id];
  const state = quotaCache[id];

  const windowActive = state.rpmWindowStartMs > 0 && now - state.rpmWindowStartMs < 60_000;
  const activeRpmCount = windowActive ? state.rpmCount : 0;
  const rpmBlockedUntil = windowActive && activeRpmCount >= policy.rpmLimit ? state.rpmWindowStartMs + 60_000 : 0;

  const effectiveCooldownUntil = Math.max(state.cooldownUntilMs || 0, rpmBlockedUntil);
  const exhaustedUntil = state.exhaustedUntilMs || 0;

  let status: ProviderRuntimeStatus['status'] = 'ready';
  let remainingMs = 0;

  if (!configured) {
    status = 'unconfigured';
  } else if (exhaustedUntil > now) {
    status = 'exhausted';
    remainingMs = exhaustedUntil - now;
  } else if (effectiveCooldownUntil > now) {
    status = 'cooldown';
    remainingMs = effectiveCooldownUntil - now;
  }

  return {
    id,
    configured,
    status,
    cooldownUntilMs: effectiveCooldownUntil,
    exhaustedUntilMs: exhaustedUntil,
    remainingMs,
    rpmCount: activeRpmCount,
    rpmLimit: policy.rpmLimit,
    minGapMs: policy.minGapMs,
    lastRequestAtMs: state.lastRequestAtMs,
    lastModel: state.lastModel,
    statusReason:
      status === 'exhausted'
        ? state.statusReason || 'Daily or monthly quota reached'
        : status === 'cooldown'
          ? state.statusReason || 'Global request spacing timer'
          : undefined,
  };
}

export async function reserveProviderSlot(id: AllAiQuotaId, modelId: string, persistToFirestore = true): Promise<void> {
  const now = Date.now();
  const policy = PROVIDER_QUOTA_POLICIES[id];
  const cur = quotaCache[id];
  const sameWindow = cur.rpmWindowStartMs > 0 && now - cur.rpmWindowStartMs < 60_000;

  const next: GlobalAiQuotaDoc = {
    ...cur,
    id,
    lastRequestAtMs: now,
    cooldownUntilMs: now + policy.minGapMs,
    rpmWindowStartMs: sameWindow ? cur.rpmWindowStartMs : now,
    rpmCount: sameWindow ? cur.rpmCount + 1 : 1,
    updatedAtMs: now,
    lastModel: modelId.slice(0, 80),
    statusReason: 'Global request spacing timer',
  };
  quotaCache[id] = next;

  if (persistToFirestore) {
    await writeQuotaDocToFirestore(next);
  }
}

export async function recordProviderSuccess(id: AllAiQuotaId, modelId: string, persistToFirestore = true): Promise<void> {
  const now = Date.now();
  const policy = PROVIDER_QUOTA_POLICIES[id];
  const cur = quotaCache[id];
  const next: GlobalAiQuotaDoc = {
    ...cur,
    id,
    consecutiveErrors: 0,
    exhaustedUntilMs: 0,
    cooldownUntilMs: Math.max(cur.cooldownUntilMs, now + policy.minGapMs),
    updatedAtMs: now,
    lastModel: modelId.slice(0, 80),
    statusReason: 'Ready after brief timer',
  };
  quotaCache[id] = next;
  if (persistToFirestore) {
    await writeQuotaDocToFirestore(next);
  }
}

function parseRetryAfterMs(message: string, retryHeader?: string | null): number {
  if (retryHeader) {
    const sec = Number(retryHeader);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(3_600_000, Math.ceil(sec * 1_000));
    }
  }
  const secMatch = message.match(/try again in\s+(\d+(?:\.\d+)?)\s*s/i) || message.match(/retry[^\d]{0,12}(\d+(?:\.\d+)?)s/i);
  if (secMatch) {
    return Math.min(3_600_000, Math.ceil(Number(secMatch[1]) * 1_000));
  }
  const minMatch = message.match(/try again in\s+(\d+(?:\.\d+)?)\s*m/i);
  if (minMatch) {
    return Math.min(3_600_000, Math.ceil(Number(minMatch[1]) * 60_000));
  }
  return 0;
}

function isHardQuotaExhaustion(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('daily') ||
    lower.includes('per day') ||
    lower.includes('rpd') ||
    lower.includes('tpd') ||
    lower.includes('monthly') ||
    lower.includes('insufficient_quota') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('credits') ||
    lower.includes('billing')
  );
}

export async function recordProviderFailure(
  id: AllAiQuotaId,
  err: any,
  modelId: string
): Promise<{ isRateLimit: boolean; cooldownMs: number; exhausted: boolean }> {
  const now = Date.now();
  const msg = String(err?.message || err || '');
  const isRateLimit = err?.statusCode === 429 || isRateLimitMessage(msg);
  const exhausted = isRateLimit && isHardQuotaExhaustion(msg);
  const cur = quotaCache[id];
  const nextErrors = Math.min(10, (cur.consecutiveErrors || 0) + 1);

  const headerRetryMs = parseRetryAfterMs(msg, err?.retryAfterHeader);
  const expBackoff = [35_000, 75_000, 180_000, 420_000, 900_000][Math.min(4, nextErrors - 1)] || 35_000;
  const cooldownMs = exhausted
    ? Math.max(headerRetryMs, 20 * 60_000)
    : isRateLimit
      ? Math.max(headerRetryMs, expBackoff)
      : Math.min(30_000, 10_000 * nextErrors);

  const next: GlobalAiQuotaDoc = {
    ...cur,
    id,
    consecutiveErrors: nextErrors,
    cooldownUntilMs: now + cooldownMs,
    exhaustedUntilMs: exhausted ? now + cooldownMs : cur.exhaustedUntilMs,
    updatedAtMs: now,
    lastModel: modelId.slice(0, 80),
    statusReason: exhausted
      ? 'Free tier daily/monthly quota reached'
      : isRateLimit
        ? 'Rate limit cooldown timer'
        : 'Temporary provider recovery',
  };
  quotaCache[id] = next;
  await writeQuotaDocToFirestore(next);

  return { isRateLimit, cooldownMs, exhausted };
}

export async function getGlobalAiStatusSnapshot(forceSync = false): Promise<{
  timestampMs: number;
  providers: Record<AllAiQuotaId, ProviderRuntimeStatus>;
  models: Array<
    AiModelOptionMeta & {
      status: 'ready' | 'cooldown' | 'exhausted' | 'unconfigured';
      remainingMs: number;
      cooldownUntilMs: number;
      exhaustedUntilMs: number;
      reason?: string;
    }
  >;
}> {
  await syncAllQuotaDocsFromFirestore(forceSync);
  const now = Date.now();
  const providers = {
    groq: evaluateProviderStatus('groq', now),
    mistral: evaluateProviderStatus('mistral', now),
    nvidia: evaluateProviderStatus('nvidia', now),
    gemini: evaluateProviderStatus('gemini', now),
    groq_whisper: evaluateProviderStatus('groq_whisper', now),
    gemini_transcribe: evaluateProviderStatus('gemini_transcribe', now),
  };

  const configuredTextReady = (['groq', 'mistral', 'nvidia', 'gemini'] as TextProviderId[]).filter(
    (p) => providers[p].status === 'ready'
  );
  const configuredAny = (['groq', 'mistral', 'nvidia', 'gemini'] as TextProviderId[]).some(
    (p) => providers[p].configured
  );

  const models = AI_MODEL_CATALOG.map((m) => {
    if (m.provider === 'auto') {
      if (!configuredAny) {
        return {
          ...m,
          status: 'unconfigured' as const,
          remainingMs: 0,
          cooldownUntilMs: 0,
          exhaustedUntilMs: 0,
          reason: 'No AI provider keys configured',
        };
      }
      if (configuredTextReady.length > 0) {
        return {
          ...m,
          status: 'ready' as const,
          remainingMs: 0,
          cooldownUntilMs: 0,
          exhaustedUntilMs: 0,
        };
      }
      const earliest = (['groq', 'mistral', 'nvidia', 'gemini'] as TextProviderId[])
        .filter((p) => providers[p].configured)
        .sort((a, b) => providers[a].remainingMs - providers[b].remainingMs)[0];
      const st = providers[earliest];
      return {
        ...m,
        status: st.status,
        remainingMs: st.remainingMs,
        cooldownUntilMs: st.cooldownUntilMs,
        exhaustedUntilMs: st.exhaustedUntilMs,
        reason: st.statusReason,
      };
    }

    const st = providers[m.provider];
    return {
      ...m,
      status: st.status,
      remainingMs: st.remainingMs,
      cooldownUntilMs: st.cooldownUntilMs,
      exhaustedUntilMs: st.exhaustedUntilMs,
      reason: st.statusReason,
    };
  });

  return { timestampMs: now, providers, models };
}

let cachedGeminiClient: GoogleGenAI | null = null;
let cachedAudioGeminiClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGeminiClient;
}

export function getAudioGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedAudioGeminiClient) {
    cachedAudioGeminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioGeminiClient;
}

export function parseRequestBody(req: any): Record<string, any> {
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

// Module-level round-robin cursor + short-TTL deduplication cache (saves duplicate tokens!)
let textRoundRobinCursor = 0;
let whisperModelCursor = 0;

interface CachedResponseEntry {
  text: string;
  provider: TextProviderId;
  model: string;
  chunksProcessed: number;
  expiresAt: number;
}
const responseDedupeCache = new Map<string, CachedResponseEntry>();

function isRateLimitMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('413') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('tokens per minute') ||
    lower.includes('tpm') ||
    lower.includes('quota')
  );
}

export function estimateTokenCount(text: string): number {
  const clean = String(text || '');
  if (!clean) return 0;
  return Math.ceil(clean.length / 3.6);
}

export function compactTextForBudget(text: string): string {
  const lines = String(text || '').split('\n');
  const out: string[] = [];
  let prevLine = '';
  for (const raw of lines) {
    const line = raw.replace(/[ \t]+/g, ' ').trimEnd();
    if (!line.trim()) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (line === prevLine) continue;
    prevLine = line;
    out.push(line);
  }
  return out.join('\n').trim();
}

export function splitTextIntoSafeChunks(text: string, maxTokensPerChunk: number, maxChunks = 6): string[] {
  const clean = compactTextForBudget(text);
  if (!clean) return [];
  const maxChars = Math.max(1_800, Math.floor(maxTokensPerChunk * 3.4));
  if (clean.length <= maxChars) return [clean];

  const paragraphs = clean.split(/\n+/);
  const chunks: string[] = [];
  let current = '';

  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = '';
  };

  for (const para of paragraphs) {
    if (para.length > maxChars) {
      // Split extra-long single line on sentence or word boundaries
      const parts = para.match(new RegExp(`.{1,${maxChars}}(?:\\s|$)`, 'g')) || [para.slice(0, maxChars)];
      for (const part of parts) {
        if (current.length + part.length + 1 > maxChars) pushCurrent();
        current += (current ? '\n' : '') + part.trim();
        if (chunks.length >= maxChunks - 1) break;
      }
      continue;
    }

    if (current && current.length + para.length + 1 > maxChars) {
      pushCurrent();
      if (chunks.length >= maxChunks) break;
    }
    current += (current ? '\n' : '') + para;
  }
  if (current.trim() && chunks.length < maxChunks) {
    pushCurrent();
  }
  return chunks.slice(0, maxChunks);
}

function getConfiguredTextProviders(): TextProviderId[] {
  const list: TextProviderId[] = [];
  if (isProviderConfigured('groq')) list.push('groq');
  if (isProviderConfigured('mistral')) list.push('mistral');
  if (isProviderConfigured('nvidia')) list.push('nvidia');
  if (isProviderConfigured('gemini')) list.push('gemini');
  return list;
}

function parseModelSelection(preferredModel?: string): { provider?: TextProviderId; modelId?: string } {
  const raw = String(preferredModel || '').trim();
  if (!raw || raw === 'auto') return {};
  const idx = raw.indexOf(':');
  if (idx === -1) return {};
  const provider = raw.slice(0, idx) as TextProviderId;
  const modelId = raw.slice(idx + 1).trim();
  if (!['groq', 'mistral', 'nvidia', 'gemini'].includes(provider) || !modelId) return {};
  return { provider, modelId };
}

async function callOpenAiCompatibleChat(params: {
  url: string;
  apiKey: string;
  models: string[];
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ text: string; model: string }> {
  let lastError: any = null;
  for (const model of params.models) {
    try {
      const resp = await fetch(params.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.apiKey}`,
        },
        signal: AbortSignal.timeout(params.timeoutMs ?? 15_000),
        body: JSON.stringify({
          model,
          messages: [
            ...(params.systemPrompt ? [{ role: 'system', content: params.systemPrompt }] : []),
            { role: 'user', content: params.userPrompt },
          ],
          temperature: params.temperature ?? 0.2,
          max_tokens: params.maxTokens ?? 1_200,
        }),
      });

      const retryAfterHeader = resp.headers.get('retry-after');
      const rawBody = await resp.text().catch(() => '');
      if (!resp.ok) {
        const err = new Error(`HTTP_${resp.status}: ${rawBody.slice(0, 300)}`);
        (err as any).statusCode = resp.status;
        (err as any).retryAfterHeader = retryAfterHeader;
        throw err;
      }

      const parsed = rawBody ? JSON.parse(rawBody) : {};
      const content = String(parsed?.choices?.[0]?.message?.content || '').trim();
      if (!content) {
        throw new Error('EMPTY_MODEL_RESPONSE');
      }
      return { text: content, model };
    } catch (err: any) {
      lastError = err;
      if (err?.statusCode === 429 || isRateLimitMessage(String(err?.message || ''))) {
        throw err;
      }
    }
  }
  throw lastError || new Error('CHAT_PROVIDER_FAILED');
}

async function callGeminiText(
  promptText: string,
  systemPrompt?: string,
  preferredGeminiModel?: string
): Promise<{ text: string; model: string }> {
  const ai = getGeminiClient();
  if (!ai) throw new Error('GEMINI_NOT_CONFIGURED');

  const combinedPrompt = systemPrompt ? `${systemPrompt}\n\n${promptText}` : promptText;
  const preferLite = preferredGeminiModel && preferredGeminiModel !== 'gemini-4-hydrogen';

  if (!preferLite) {
    try {
      const interaction: any = await Promise.race([
        (ai as any).interactions.create({
          model: 'gemini-4-hydrogen',
          input: combinedPrompt,
          store: false,
          generation_config: {
            thinking_level: 'low',
          },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('GEMINI_INTERACTION_TIMEOUT')), 15_000)),
      ]);

      const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
      const textPart = outputs.find((o: any) => o?.type === 'text' && typeof o?.text === 'string')?.text;
      const text = String(textPart || '').trim();
      if (text) {
        return { text, model: 'gemini-4-hydrogen' };
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (isRateLimitMessage(msg)) throw err;
    }
  }

  const fallbackModels = preferredGeminiModel && preferredGeminiModel !== 'gemini-4-hydrogen'
    ? [preferredGeminiModel, 'gemini-3.5-flash-lite']
    : ['gemini-3.5-flash-lite'];

  for (const fallbackModel of Array.from(new Set(fallbackModels))) {
    try {
      const resp = await Promise.race([
        ai.models.generateContent({
          model: fallbackModel,
          contents: combinedPrompt,
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('GEMINI_TIMEOUT')), 14_000)),
      ]);
      const text = (resp.text || '').trim();
      if (text) return { text, model: fallbackModel };
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (isRateLimitMessage(msg)) throw err;
    }
  }

  throw new Error('GEMINI_EMPTY_RESPONSE');
}

function getProviderModels(provider: TextProviderId, preferredModelId?: string): string[] {
  const defaults: Record<TextProviderId, string[]> = {
    groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
    mistral: ['mistral-small-latest', 'open-mistral-nemo'],
    nvidia: ['meta/llama-3.3-70b-instruct', 'mistralai/mistral-small-24b-instruct'],
    gemini: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
  };
  const list = defaults[provider];
  if (preferredModelId && list.includes(preferredModelId)) {
    return [preferredModelId, ...list.filter((m) => m !== preferredModelId)];
  }
  return list;
}

export async function generateRoundRobinText(params: {
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  preferredModel?: string;
  skipSync?: boolean;
}): Promise<{
  text: string;
  provider: TextProviderId;
  model: string;
  switchedFrom?: string;
}> {
  const configured = getConfiguredTextProviders();
  if (configured.length === 0) {
    const err = new Error('No AI providers configured. Add GROQ_API_KEY, MISTRAL_API_KEY, NVIDIA_API_KEY, or GEMINI_API_KEY.');
    (err as any).code = 'NO_PROVIDERS';
    throw err;
  }

  await syncAllQuotaDocsFromFirestore(!params.skipSync);

  const selection = parseModelSelection(params.preferredModel);
  const startIdx = textRoundRobinCursor % configured.length;
  textRoundRobinCursor = (textRoundRobinCursor + 1) % configured.length;

  const rotated: TextProviderId[] = [];
  for (let i = 0; i < configured.length; i++) {
    rotated.push(configured[(startIdx + i) % configured.length]);
  }

  const orderedCandidates = selection.provider && configured.includes(selection.provider)
    ? [selection.provider, ...rotated.filter((p) => p !== selection.provider)]
    : rotated;

  const now = Date.now();
  const readyCandidates: TextProviderId[] = [];
  let minRemainingMs = Infinity;

  for (const p of orderedCandidates) {
    const st = evaluateProviderStatus(p, now);
    if (st.status === 'ready') {
      readyCandidates.push(p);
    } else if (st.remainingMs > 0) {
      minRemainingMs = Math.min(minRemainingMs, st.remainingMs);
    }
  }

  if (readyCandidates.length === 0) {
    const waitMs = Number.isFinite(minRemainingMs) ? Math.max(2_500, minRemainingMs) : 12_000;
    const err = new Error(`All AI providers are on cooldown timer (${Math.ceil(waitMs / 1000)}s remaining).`);
    (err as any).code = 'ALL_COOLING';
    (err as any).retryAfterMs = waitMs;
    throw err;
  }

  const switchedFrom =
    selection.provider && readyCandidates[0] !== selection.provider
      ? params.preferredModel
      : undefined;

  let lastError: any = null;

  for (const provider of readyCandidates) {
    const policy = PROVIDER_QUOTA_POLICIES[provider];
    const models = getProviderModels(
      provider,
      selection.provider === provider ? selection.modelId : undefined
    );
    const chosenModelLabel = models[0];
    const safeMaxOut = Math.min(params.maxTokens ?? policy.maxOutputTokens, policy.maxOutputTokens);

    // Reserve global timer slot BEFORE upstream call so concurrent requests never stampede
    await reserveProviderSlot(provider, chosenModelLabel, true);

    try {
      let res: { text: string; model: string };
      if (provider === 'groq') {
        res = await callOpenAiCompatibleChat({
          url: 'https://api.groq.com/openai/v1/chat/completions',
          apiKey: process.env.GROQ_API_KEY!.trim(),
          models,
          systemPrompt: params.systemPrompt,
          userPrompt: params.prompt,
          temperature: params.temperature,
          maxTokens: safeMaxOut,
          timeoutMs: 13_000,
        });
      } else if (provider === 'mistral') {
        res = await callOpenAiCompatibleChat({
          url: 'https://api.mistral.ai/v1/chat/completions',
          apiKey: process.env.MISTRAL_API_KEY!.trim(),
          models,
          systemPrompt: params.systemPrompt,
          userPrompt: params.prompt,
          temperature: params.temperature,
          maxTokens: safeMaxOut,
          timeoutMs: 15_000,
        });
      } else if (provider === 'nvidia') {
        res = await callOpenAiCompatibleChat({
          url: 'https://integrate.api.nvidia.com/v1/chat/completions',
          apiKey: process.env.NVIDIA_API_KEY!.trim(),
          models,
          systemPrompt: params.systemPrompt,
          userPrompt: params.prompt,
          temperature: params.temperature,
          maxTokens: safeMaxOut,
          timeoutMs: 16_000,
        });
      } else {
        res = await callGeminiText(
          params.prompt,
          params.systemPrompt,
          selection.provider === 'gemini' ? selection.modelId : undefined
        );
      }

      await recordProviderSuccess(provider, res.model, true);
      return {
        ...res,
        provider,
        switchedFrom:
          switchedFrom || (selection.provider && provider !== selection.provider ? params.preferredModel : undefined),
      };
    } catch (err: any) {
      lastError = err;
      const failure = await recordProviderFailure(provider, err, chosenModelLabel);
      console.warn(
        `[AI RoundRobin] ${provider} failed (${failure.exhausted ? 'exhausted' : failure.isRateLimit ? '429' : 'error'}), failing over:`,
        String(err?.message || err).slice(0, 180)
      );
    }
  }

  const err = lastError || new Error('ALL_AI_PROVIDERS_BUSY');
  if (!(err as any).retryAfterMs) {
    (err as any).retryAfterMs = 12_000;
  }
  throw err;
}

export async function generateChunkedAiDocument(params: {
  cacheScope: string;
  sourceText: string;
  buildChunkPrompt: (chunkText: string, chunkIndex: number, totalChunks: number) => string;
  buildSynthesisPrompt?: (chunkOutputs: string[]) => string;
  joinChunksDirectly?: (chunkOutputs: string[]) => string;
  systemPrompt: string;
  preferredModel?: string;
  temperature?: number;
  maxOutputTokens?: number;
  maxChunks?: number;
}): Promise<{
  text: string;
  provider: TextProviderId;
  model: string;
  chunksProcessed: number;
  cached: boolean;
  switchedFrom?: string;
}> {
  const selection = parseModelSelection(params.preferredModel);
  const safeTokenBudget = selection.provider
    ? Math.min(2_600, PROVIDER_QUOTA_POLICIES[selection.provider].maxInputTokens - 550)
    : 2_100;

  const normalizedSource = compactTextForBudget(params.sourceText);
  const cacheKey = crypto
    .createHash('sha256')
    .update(`${params.cacheScope}::${params.preferredModel || 'auto'}::${normalizedSource}`)
    .digest('hex')
    .slice(0, 32);

  const now = Date.now();
  const cached = responseDedupeCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return {
      text: cached.text,
      provider: cached.provider,
      model: cached.model,
      chunksProcessed: cached.chunksProcessed,
      cached: true,
    };
  }

  const chunks = splitTextIntoSafeChunks(normalizedSource, safeTokenBudget, params.maxChunks ?? 6);
  if (chunks.length <= 1) {
    const singlePrompt = params.buildChunkPrompt(chunks[0] || '', 0, 1);
    const res = await generateRoundRobinText({
      systemPrompt: params.systemPrompt,
      prompt: singlePrompt,
      temperature: params.temperature ?? 0.2,
      maxTokens: params.maxOutputTokens ?? 1_200,
      preferredModel: params.preferredModel,
    });
    saveCacheEntry(cacheKey, {
      text: res.text,
      provider: res.provider,
      model: res.model,
      chunksProcessed: 1,
      expiresAt: Date.now() + 5 * 60_000,
    });
    return { ...res, chunksProcessed: 1, cached: false };
  }

  // Multi-chunk processing: distribute bits across providers (rotation + automatic backup)
  const bitOutputs: string[] = [];
  let lastProvider: TextProviderId = 'groq';
  let lastModel = '';
  let switchedFrom: string | undefined;

  for (let i = 0; i < chunks.length; i++) {
    // Rotate preferred model across chunks when in auto mode so no single provider burns its TPM
    const chunkPreferred =
      i === 0 || (params.preferredModel && params.preferredModel !== 'auto')
        ? params.preferredModel
        : 'auto';

    const chunkPrompt = params.buildChunkPrompt(chunks[i], i, chunks.length);
    const res = await generateRoundRobinText({
      systemPrompt: params.systemPrompt,
      prompt: chunkPrompt,
      temperature: params.temperature ?? 0.2,
      maxTokens: Math.min(950, params.maxOutputTokens ?? 1_100),
      preferredModel: chunkPreferred,
      skipSync: i > 0,
    });
    bitOutputs.push(res.text);
    lastProvider = res.provider;
    lastModel = res.model;
    if (res.switchedFrom) switchedFrom = res.switchedFrom;
  }

  let finalText = '';
  if (params.buildSynthesisPrompt) {
    try {
      const synthPrompt = params.buildSynthesisPrompt(bitOutputs);
      const synthRes = await generateRoundRobinText({
        systemPrompt: params.systemPrompt,
        prompt: synthPrompt,
        temperature: params.temperature ?? 0.2,
        maxTokens: params.maxOutputTokens ?? 1_300,
        preferredModel: params.preferredModel,
        skipSync: true,
      });
      finalText = synthRes.text;
      lastProvider = synthRes.provider;
      lastModel = synthRes.model;
      if (synthRes.switchedFrom) switchedFrom = synthRes.switchedFrom;
    } catch {
      finalText = params.joinChunksDirectly
        ? params.joinChunksDirectly(bitOutputs)
        : bitOutputs.join('\n\n');
    }
  } else {
    finalText = params.joinChunksDirectly
      ? params.joinChunksDirectly(bitOutputs)
      : bitOutputs.join('\n\n');
  }

  saveCacheEntry(cacheKey, {
    text: finalText,
    provider: lastProvider,
    model: lastModel,
    chunksProcessed: chunks.length,
    expiresAt: Date.now() + 5 * 60_000,
  });

  return {
    text: finalText,
    provider: lastProvider,
    model: lastModel,
    chunksProcessed: chunks.length,
    cached: false,
    switchedFrom,
  };
}

function saveCacheEntry(key: string, value: CachedResponseEntry) {
  if (responseDedupeCache.size >= 120) {
    const oldestKey = responseDedupeCache.keys().next().value;
    if (oldestKey) responseDedupeCache.delete(oldestKey);
  }
  responseDedupeCache.set(key, value);
}

export function extractStructuredActionsFromMarkdown(markdown: string): StructuredActionItem[] {
  const actions: StructuredActionItem[] = [];
  const seen = new Set<string>();
  const lines = String(markdown || '').split('\n');
  let section: 'none' | 'actions' | 'decisions' | 'other' = 'none';

  const cleanInline = (s: string) =>
    s
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#{1,4}\s+/i.test(line)) {
      const heading = line.replace(/^#{1,4}\s+/, '').toLowerCase();
      if (/action|task|next steps|deliverable|to[\s-]?do/.test(heading)) section = 'actions';
      else if (/decision/.test(heading)) section = 'decisions';
      else section = 'other';
      continue;
    }

    const checkboxMatch = line.match(/^[-*]\s*\[([ xX]?)\]\s+(.+)$/);
    if (checkboxMatch) {
      const done = checkboxMatch[1].toLowerCase() === 'x';
      const body = cleanInline(checkboxMatch[2]);
      if (body.length >= 3 && !seen.has(body.toLowerCase())) {
        seen.add(body.toLowerCase());
        const ownerMatch = body.match(/^([^:]{2,36}):\s+(.+)$/);
        actions.push({
          id: `act-${actions.length + 1}-${Math.abs(hashString(body))}`,
          owner: ownerMatch ? ownerMatch[1].trim() : undefined,
          text: ownerMatch ? ownerMatch[2].trim() : body,
          columnId: done ? 'decisions' : 'todo',
          done,
        });
      }
      continue;
    }

    const bulletMatch = line.match(/^(?:[-*]|\d+\.)\s+(.+)$/);
    if (bulletMatch && (section === 'actions' || section === 'decisions')) {
      const body = cleanInline(bulletMatch[1]);
      if (body.length >= 3 && !seen.has(body.toLowerCase())) {
        seen.add(body.toLowerCase());
        const ownerMatch = body.match(/^([^:]{2,36}):\s+(.+)$/);
        actions.push({
          id: `act-${actions.length + 1}-${Math.abs(hashString(body))}`,
          owner: ownerMatch ? ownerMatch[1].trim() : undefined,
          text: ownerMatch ? ownerMatch[2].trim() : body,
          columnId: section === 'decisions' ? 'decisions' : 'todo',
          done: false,
        });
      }
    }
  }

  return actions.slice(0, 60);
}

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) - h + input.charCodeAt(i)) | 0;
  }
  return h;
}

// --- High-Accuracy Transcription Engine (Groq Whisper Large v3 / Turbo + Gemini Failover + Global Timer + WAV Splitting) ---

export function sanitizeTranscriptOutput(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(
      /^(?:\[(?:silence|noise|music|inaudible|applause|laughter|background[^\]]*|no speech)\]|\((?:silence|noise|music|inaudible|applause|laughter|background[^)]*|no speech)\))\s*/gi,
      ''
    )
    .replace(/^(?:transcript|speaker\s*\d*|audio)\s*:\s*/i, '')
    .trim();

  if (
    !cleaned ||
    /^(?:no speech|silence|inaudible|background noise|music|applause|laughter|none|empty|subtitles by.*|thanks for watching\.?|thank you for watching\.?|bye\.?|\.+)$/i.test(
      cleaned
    )
  ) {
    return '';
  }
  return cleaned;
}

function normalizeWhisperLang(language?: string): string | undefined {
  if (!language || language === 'auto') return undefined;
  const code = String(language).trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(code) ? code : undefined;
}

function splitPcm16WavIntoChunks(wavBuffer: Buffer, maxSecondsPerChunk = 22): Buffer[] {
  if (wavBuffer.length <= 44 || wavBuffer.toString('ascii', 0, 4) !== 'RIFF') {
    return [wavBuffer];
  }
  const channels = wavBuffer.readUInt16LE(22) || 1;
  const sampleRate = wavBuffer.readUInt32LE(24) || 16_000;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  const bytesPerSample = (bitsPerSample / 8) * channels;
  const maxDataBytes = Math.floor(sampleRate * maxSecondsPerChunk * bytesPerSample);
  const pcmData = wavBuffer.subarray(44);

  if (pcmData.length <= maxDataBytes) {
    return [wavBuffer];
  }

  const out: Buffer[] = [];
  for (let offset = 0; offset < pcmData.length && out.length < 4; offset += maxDataBytes) {
    const slice = pcmData.subarray(offset, Math.min(pcmData.length, offset + maxDataBytes));
    const header = Buffer.alloc(44);
    wavBuffer.copy(header, 0, 0, 44);
    header.writeUInt32LE(36 + slice.length, 4);
    header.writeUInt32LE(slice.length, 40);
    out.push(Buffer.concat([header, slice]));
  }
  return out.length > 0 ? out : [wavBuffer];
}

async function callGroqWhisper(params: {
  audioBuffer: Buffer;
  mimeType: string;
  language?: string;
  promptHint?: string;
}): Promise<{ text: string; model: string }> {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) throw new Error('GROQ_NOT_CONFIGURED');

  const models =
    whisperModelCursor % 4 === 3
      ? ['whisper-large-v3', 'whisper-large-v3-turbo']
      : ['whisper-large-v3-turbo', 'whisper-large-v3'];
  whisperModelCursor = (whisperModelCursor + 1) % 4;

  const ext = params.mimeType.includes('webm')
    ? 'webm'
    : params.mimeType.includes('ogg')
      ? 'ogg'
      : params.mimeType.includes('mp4')
        ? 'm4a'
        : 'wav';

  const isoLang = normalizeWhisperLang(params.language);
  let lastErr: any = null;

  for (const model of models) {
    try {
      const form = new FormData();
      const blob = new Blob([new Uint8Array(params.audioBuffer)], { type: params.mimeType });
      form.append('file', blob, `audio.${ext}`);
      form.append('model', model);
      form.append('response_format', 'verbose_json');
      form.append('temperature', '0');
      if (isoLang) form.append('language', isoLang);
      if (params.promptHint) form.append('prompt', params.promptHint.slice(0, 420));

      const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(12_000),
        body: form,
      });

      const retryAfterHeader = resp.headers.get('retry-after');
      const rawText = await resp.text().catch(() => '');
      if (!resp.ok) {
        const err = new Error(`GROQ_WHISPER_${resp.status}: ${rawText.slice(0, 260)}`);
        (err as any).statusCode = resp.status;
        (err as any).retryAfterHeader = retryAfterHeader;
        throw err;
      }

      const data = rawText ? JSON.parse(rawText) : {};
      let combinedText = '';

      if (Array.isArray(data?.segments) && data.segments.length > 0) {
        const kept = data.segments
          .filter((seg: any) => {
            const noSpeechProb = typeof seg?.no_speech_prob === 'number' ? seg.no_speech_prob : 0;
            const avgLogProb = typeof seg?.avg_logprob === 'number' ? seg.avg_logprob : 0;
            return noSpeechProb < 0.78 && avgLogProb > -1.25;
          })
          .map((seg: any) => String(seg?.text || '').trim())
          .filter(Boolean);
        combinedText = kept.join(' ').trim();
      } else {
        combinedText = String(data?.text || '').trim();
      }

      return { text: sanitizeTranscriptOutput(combinedText), model };
    } catch (err: any) {
      lastErr = err;
      if (err?.statusCode === 429 || isRateLimitMessage(String(err?.message || ''))) {
        throw err;
      }
    }
  }

  throw lastErr || new Error('GROQ_WHISPER_FAILED');
}

async function callGeminiTranscribe(params: {
  cleanBase64: string;
  mimeType: string;
  language?: string;
  vocabList: string[];
  contextText: string;
}): Promise<{ text: string; model: string }> {
  const ai = getAudioGeminiClient() || getGeminiClient();
  if (!ai) throw new Error('GEMINI_NOT_CONFIGURED');

  const prompt = [
    'Listen carefully to the spoken speech in this audio clip and produce a clean, accurate, verbatim transcript.',
    params.language && params.language !== 'auto'
      ? `Expected language: ${String(params.language).trim()}.`
      : 'Detect the exact spoken language automatically and write it in that same language.',
    params.vocabList.length > 0 ? `Names & domain vocabulary for exact spelling: ${params.vocabList.join(', ')}.` : '',
    params.contextText
      ? `Immediately preceding context (for continuity & spelling only — NEVER repeat these words): "${params.contextText}"`
      : '',
    'Transcribe ONLY what is clearly spoken in this clip. Never invent words, never translate, and return empty text if there is only background noise, breaths, clicks, or silence.',
    'Output ONLY the spoken words with proper punctuation and capitalization — no timestamps, no speaker prefixes, no commentary.',
  ]
    .filter(Boolean)
    .join(' ');

  const audioPart = {
    inlineData: {
      mimeType: params.mimeType,
      data: params.cleanBase64,
    },
  };

  for (const modelId of ['gemini-3.5-transcribe', 'gemini-3.5-flash-lite']) {
    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: modelId,
          contents: { parts: [audioPart, { text: prompt }] },
          ...(modelId === 'gemini-3.5-transcribe' ? {} : { config: { temperature: 0 } }),
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('GEMINI_TRANSCRIBE_TIMEOUT')), 10_000)),
      ]);
      const normalized = sanitizeTranscriptOutput((response.text || '').trim());
      return { text: normalized, model: modelId };
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      if (isRateLimitMessage(msg)) throw err;
    }
  }

  throw new Error('GEMINI_TRANSCRIBE_FAILED');
}

export async function transcribeAudioResilient(params: {
  audioBase64: string;
  mimeType?: string;
  language?: string;
  previousContext?: string;
  customVocabulary?: unknown;
}): Promise<{ status: 'ok' | 'paused'; text: string; model?: string; provider?: string; retryAfterMs?: number }> {
  const cleanBase64 = params.audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, '');
  const safeMime =
    typeof params.mimeType === 'string' && params.mimeType.startsWith('audio/')
      ? params.mimeType.split(';')[0]
      : 'audio/wav';

  const audioBuffer = Buffer.from(cleanBase64, 'base64');
  if (safeMime === 'audio/wav' && audioBuffer.length > 44) {
    let peak = 0;
    let sumSq = 0;
    const sampleCount = Math.floor((audioBuffer.length - 44) / 2);
    for (let i = 44; i + 1 < audioBuffer.length; i += 2) {
      const s = audioBuffer.readInt16LE(i) / 32768;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      sumSq += s * s;
    }
    const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
    if (rms < 0.0022 && peak < 0.015) {
      return { status: 'ok', text: '', model: 'vad-silence-skip' };
    }
  }

  await syncAllQuotaDocsFromFirestore(false);

  const hasGroq = isProviderConfigured('groq_whisper');
  const hasGemini = isProviderConfigured('gemini_transcribe');
  if (!hasGroq && !hasGemini) {
    return { status: 'paused', text: '', retryAfterMs: 60_000 };
  }

  const vocabList = Array.isArray(params.customVocabulary)
    ? params.customVocabulary
        .map((v) => String(v || '').trim())
        .filter((v) => v.length >= 2 && v.length <= 48)
        .slice(0, 25)
    : [];
  const contextText =
    typeof params.previousContext === 'string' ? params.previousContext.replace(/\s+/g, ' ').trim().slice(-180) : '';
  const promptHint = [vocabList.length > 0 ? vocabList.join(', ') : '', contextText].filter(Boolean).join('. ');

  const wavChunks = safeMime === 'audio/wav' ? splitPcm16WavIntoChunks(audioBuffer, 22) : [audioBuffer];
  const transcriptParts: string[] = [];
  let usedModel = '';
  let usedProvider = '';

  for (let i = 0; i < wavChunks.length; i++) {
    const chunkBuf = wavChunks[i];
    const now = Date.now();
    const groqStatus = evaluateProviderStatus('groq_whisper', now);
    const geminiStatus = evaluateProviderStatus('gemini_transcribe', now);

    let chunkDone = false;

    if (groqStatus.status === 'ready') {
      const shouldSync = now - lastTranscribeSyncAt.groq_whisper > 10_000;
      if (shouldSync) lastTranscribeSyncAt.groq_whisper = now;
      await reserveProviderSlot('groq_whisper', 'whisper-large-v3-turbo', shouldSync);
      try {
        const res = await callGroqWhisper({
          audioBuffer: chunkBuf,
          mimeType: safeMime,
          language: params.language,
          promptHint: promptHint || undefined,
        });
        await recordProviderSuccess('groq_whisper', res.model, shouldSync);
        if (res.text) transcriptParts.push(res.text);
        usedModel = res.model;
        usedProvider = 'groq';
        chunkDone = true;
      } catch (err: any) {
        await recordProviderFailure('groq_whisper', err, 'whisper-large-v3-turbo');
      }
    }

    if (!chunkDone && geminiStatus.status === 'ready') {
      const shouldSync = now - lastTranscribeSyncAt.gemini_transcribe > 10_000;
      if (shouldSync) lastTranscribeSyncAt.gemini_transcribe = now;
      await reserveProviderSlot('gemini_transcribe', 'gemini-3.5-transcribe', shouldSync);
      try {
        const res = await callGeminiTranscribe({
          cleanBase64: chunkBuf.toString('base64'),
          mimeType: safeMime,
          language: params.language,
          vocabList,
          contextText,
        });
        await recordProviderSuccess('gemini_transcribe', res.model, shouldSync);
        if (res.text) transcriptParts.push(res.text);
        usedModel = res.model;
        usedProvider = 'gemini';
        chunkDone = true;
      } catch (err: any) {
        await recordProviderFailure('gemini_transcribe', err, 'gemini-3.5-transcribe');
      }
    }

    if (!chunkDone) {
      const nextRetry = Math.min(
        hasGroq ? Math.max(3_500, evaluateProviderStatus('groq_whisper', Date.now()).remainingMs) : 60_000,
        hasGemini ? Math.max(3_500, evaluateProviderStatus('gemini_transcribe', Date.now()).remainingMs) : 60_000
      );
      if (transcriptParts.length > 0) {
        return {
          status: 'ok',
          text: transcriptParts.join(' ').trim(),
          model: usedModel,
          provider: usedProvider,
        };
      }
      return { status: 'paused', text: '', retryAfterMs: Math.max(3_500, nextRetry) };
    }
  }

  return {
    status: 'ok',
    text: transcriptParts.join(' ').trim(),
    model: usedModel || 'whisper-large-v3-turbo',
    provider: usedProvider || 'groq',
  };
}
