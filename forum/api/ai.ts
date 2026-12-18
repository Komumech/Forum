// Self-contained ESM module for Vercel nodejs24.x (zero relative imports).

// api/_ai/_multiProvider.ts
import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
var AI_MODEL_CATALOG = [
  {
    id: "auto",
    provider: "auto",
    modelId: "auto",
    label: "Auto (Smart Backup)",
    providerLabel: "All Providers",
    description: "Rotates across ready models and skips any cooling or exhausted provider",
    tierNote: "Recommended"
  },
  {
    id: "groq:llama-3.3-70b-versatile",
    provider: "groq",
    modelId: "llama-3.3-70b-versatile",
    label: "Llama 3.3 70B",
    providerLabel: "Groq",
    description: "Ultra-fast summaries and action extraction",
    tierNote: "Fastest"
  },
  {
    id: "groq:llama-3.1-8b-instant",
    provider: "groq",
    modelId: "llama-3.1-8b-instant",
    label: "Llama 3.1 8B Instant",
    providerLabel: "Groq",
    description: "High-volume lightweight backup with generous TPM",
    tierNote: "High Quota"
  },
  {
    id: "mistral:mistral-small-latest",
    provider: "mistral",
    modelId: "mistral-small-latest",
    label: "Mistral Small",
    providerLabel: "Mistral",
    description: "Balanced writing & large monthly token pool",
    tierNote: "Large Pool"
  },
  {
    id: "mistral:open-mistral-nemo",
    provider: "mistral",
    modelId: "open-mistral-nemo",
    label: "Mistral Nemo",
    providerLabel: "Mistral",
    description: "Fast lightweight Mistral fallback",
    tierNote: "Lightweight"
  },
  {
    id: "nvidia:meta/llama-3.3-70b-instruct",
    provider: "nvidia",
    modelId: "meta/llama-3.3-70b-instruct",
    label: "Llama 3.3 70B Instruct",
    providerLabel: "NVIDIA NIM",
    description: "High-throughput enterprise inference backup",
    tierNote: "High Throughput"
  },
  {
    id: "gemini:gemini-4-hydrogen",
    provider: "gemini",
    modelId: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    providerLabel: "Gemini",
    description: "Deep synthesis & structured Markdown via Interactions API",
    tierNote: "Deep Synthesis"
  },
  {
    id: "gemini:gemini-3.5-flash-lite",
    provider: "gemini",
    modelId: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
    providerLabel: "Gemini",
    description: "Low-latency Gemini backup model",
    tierNote: "Lite Backup"
  }
];
var PROVIDER_QUOTA_POLICIES = {
  groq: {
    minGapMs: 3500,
    rpmLimit: 18,
    maxInputTokens: 2600,
    maxOutputTokens: 1150
  },
  mistral: {
    minGapMs: 2800,
    rpmLimit: 24,
    maxInputTokens: 4200,
    maxOutputTokens: 1300
  },
  nvidia: {
    minGapMs: 3200,
    rpmLimit: 24,
    maxInputTokens: 4200,
    maxOutputTokens: 1300
  },
  gemini: {
    minGapMs: 4200,
    rpmLimit: 10,
    maxInputTokens: 5200,
    maxOutputTokens: 1400
  },
  groq_whisper: {
    minGapMs: 3200,
    rpmLimit: 16,
    maxInputTokens: 2e3,
    maxOutputTokens: 800
  },
  gemini_transcribe: {
    minGapMs: 4500,
    rpmLimit: 10,
    maxInputTokens: 2500,
    maxOutputTokens: 800
  }
};
var FIRESTORE_PROJECT_ID = "forum-8f34e";
var FIRESTORE_DB_ID = "(default)";
var FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;
var ALL_QUOTA_IDS = [
  "groq",
  "mistral",
  "nvidia",
  "gemini",
  "groq_whisper",
  "gemini_transcribe"
];
function createEmptyQuotaDoc(id) {
  return {
    id,
    lastRequestAtMs: 0,
    cooldownUntilMs: 0,
    exhaustedUntilMs: 0,
    rpmWindowStartMs: 0,
    rpmCount: 0,
    consecutiveErrors: 0,
    updatedAtMs: Date.now()
  };
}
var quotaCache = {
  groq: createEmptyQuotaDoc("groq"),
  mistral: createEmptyQuotaDoc("mistral"),
  nvidia: createEmptyQuotaDoc("nvidia"),
  gemini: createEmptyQuotaDoc("gemini"),
  groq_whisper: createEmptyQuotaDoc("groq_whisper"),
  gemini_transcribe: createEmptyQuotaDoc("gemini_transcribe")
};
var lastFirestoreSyncAt = 0;
var inFlightSyncPromise = null;
var lastTranscribeSyncAt = {
  groq_whisper: 0,
  gemini_transcribe: 0
};
function readFsInt(field) {
  if (!field || typeof field !== "object") return 0;
  const raw = field.integerValue ?? field.doubleValue ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
}
function readFsStr(field) {
  if (!field || typeof field !== "object") return void 0;
  return typeof field.stringValue === "string" && field.stringValue ? field.stringValue : void 0;
}
function mergeQuotaState(id, remote) {
  const local = quotaCache[id];
  const rUpdated = Number(remote.updatedAtMs || 0);
  const lUpdated = Number(local.updatedAtMs || 0);
  const base = rUpdated >= lUpdated ? { ...local, ...remote } : local;
  const now = Date.now();
  const mergedWindowStart = Math.max(local.rpmWindowStartMs || 0, Number(remote.rpmWindowStartMs || 0));
  const sameWindow = now - mergedWindowStart < 6e4;
  const merged = {
    id,
    lastRequestAtMs: Math.max(local.lastRequestAtMs || 0, Number(remote.lastRequestAtMs || 0)),
    cooldownUntilMs: Math.max(local.cooldownUntilMs || 0, Number(remote.cooldownUntilMs || 0)),
    exhaustedUntilMs: Math.max(local.exhaustedUntilMs || 0, Number(remote.exhaustedUntilMs || 0)),
    rpmWindowStartMs: mergedWindowStart,
    rpmCount: sameWindow ? Math.max(local.rpmCount || 0, Number(remote.rpmCount || 0)) : base.rpmCount || 0,
    consecutiveErrors: base.consecutiveErrors || 0,
    updatedAtMs: Math.max(now, lUpdated, rUpdated),
    lastModel: base.lastModel,
    statusReason: base.statusReason
  };
  quotaCache[id] = merged;
  return merged;
}
async function syncAllQuotaDocsFromFirestore(force = false) {
  const now = Date.now();
  if (!force && now - lastFirestoreSyncAt < 1500) return;
  if (inFlightSyncPromise) return inFlightSyncPromise;
  inFlightSyncPromise = (async () => {
    try {
      const resp = await fetch(`${FIRESTORE_BASE}:batchGet`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(2200),
        body: JSON.stringify({
          documents: ALL_QUOTA_IDS.map(
            (id) => `projects/${FIRESTORE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents/aiQuota/${id}`
          )
        })
      });
      if (!resp.ok) return;
      const rows = await resp.json().catch(() => []);
      if (!Array.isArray(rows)) return;
      for (const row of rows) {
        const docObj = row?.found;
        if (!docObj?.fields) continue;
        const f = docObj.fields;
        const id = readFsStr(f.id);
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
          statusReason: readFsStr(f.statusReason)
        });
      }
      lastFirestoreSyncAt = Date.now();
    } catch {
    } finally {
      inFlightSyncPromise = null;
    }
  })();
  return inFlightSyncPromise;
}
async function writeQuotaDocToFirestore(docData: any) {
  const fields: Record<string, any> = {
    id: { stringValue: docData.id },
    lastRequestAtMs: { integerValue: String(Math.max(0, Math.floor(docData.lastRequestAtMs))) },
    cooldownUntilMs: { integerValue: String(Math.max(0, Math.floor(docData.cooldownUntilMs))) },
    exhaustedUntilMs: { integerValue: String(Math.max(0, Math.floor(docData.exhaustedUntilMs))) },
    rpmWindowStartMs: { integerValue: String(Math.max(0, Math.floor(docData.rpmWindowStartMs))) },
    rpmCount: { integerValue: String(Math.max(0, Math.min(200, Math.floor(docData.rpmCount)))) },
    consecutiveErrors: { integerValue: String(Math.max(0, Math.min(30, Math.floor(docData.consecutiveErrors)))) },
    updatedAtMs: { integerValue: String(Math.max(1, Math.floor(docData.updatedAtMs))) }
  };
  if (docData.lastModel) {
    fields.lastModel = { stringValue: docData.lastModel.slice(0, 80) };
  }
  if (docData.statusReason) {
    fields.statusReason = { stringValue: docData.statusReason.slice(0, 120) };
  }
  try {
    await fetch(`${FIRESTORE_BASE}/aiQuota/${encodeURIComponent(docData.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(2500),
      body: JSON.stringify({ fields })
    });
  } catch {
  }
}
function isProviderConfigured(id) {
  switch (id) {
    case "groq":
    case "groq_whisper":
      return Boolean((process.env.GROQ_API_KEY || "").trim());
    case "mistral":
      return Boolean((process.env.MISTRAL_API_KEY || "").trim());
    case "nvidia":
      return Boolean((process.env.NVIDIA_API_KEY || "").trim());
    case "gemini":
    case "gemini_transcribe":
      return Boolean((process.env.GEMINI_API_KEY || "").trim());
    default:
      return false;
  }
}
function evaluateProviderStatus(id, now = Date.now()) {
  const configured = isProviderConfigured(id);
  const policy = PROVIDER_QUOTA_POLICIES[id];
  const state = quotaCache[id];
  const windowActive = state.rpmWindowStartMs > 0 && now - state.rpmWindowStartMs < 6e4;
  const activeRpmCount = windowActive ? state.rpmCount : 0;
  const rpmBlockedUntil = windowActive && activeRpmCount >= policy.rpmLimit ? state.rpmWindowStartMs + 6e4 : 0;
  const effectiveCooldownUntil = Math.max(state.cooldownUntilMs || 0, rpmBlockedUntil);
  const exhaustedUntil = state.exhaustedUntilMs || 0;
  let status = "ready";
  let remainingMs = 0;
  if (!configured) {
    status = "unconfigured";
  } else if (exhaustedUntil > now) {
    status = "exhausted";
    remainingMs = exhaustedUntil - now;
  } else if (effectiveCooldownUntil > now) {
    status = "cooldown";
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
    statusReason: status === "exhausted" ? state.statusReason || "Daily or monthly quota reached" : status === "cooldown" ? state.statusReason || "Global request spacing timer" : void 0
  };
}
async function reserveProviderSlot(id, modelId, persistToFirestore = true) {
  const now = Date.now();
  const policy = PROVIDER_QUOTA_POLICIES[id];
  const cur = quotaCache[id];
  const sameWindow = cur.rpmWindowStartMs > 0 && now - cur.rpmWindowStartMs < 6e4;
  const next = {
    ...cur,
    id,
    lastRequestAtMs: now,
    cooldownUntilMs: now + policy.minGapMs,
    rpmWindowStartMs: sameWindow ? cur.rpmWindowStartMs : now,
    rpmCount: sameWindow ? cur.rpmCount + 1 : 1,
    updatedAtMs: now,
    lastModel: modelId.slice(0, 80),
    statusReason: "Global request spacing timer"
  };
  quotaCache[id] = next;
  if (persistToFirestore) {
    await writeQuotaDocToFirestore(next);
  }
}
async function recordProviderSuccess(id, modelId, persistToFirestore = true) {
  const now = Date.now();
  const policy = PROVIDER_QUOTA_POLICIES[id];
  const cur = quotaCache[id];
  const next = {
    ...cur,
    id,
    consecutiveErrors: 0,
    exhaustedUntilMs: 0,
    cooldownUntilMs: Math.max(cur.cooldownUntilMs, now + policy.minGapMs),
    updatedAtMs: now,
    lastModel: modelId.slice(0, 80),
    statusReason: "Ready after brief timer"
  };
  quotaCache[id] = next;
  if (persistToFirestore) {
    await writeQuotaDocToFirestore(next);
  }
}
function parseRetryAfterMs(message, retryHeader) {
  if (retryHeader) {
    const sec = Number(retryHeader);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(36e5, Math.ceil(sec * 1e3));
    }
  }
  const secMatch = message.match(/try again in\s+(\d+(?:\.\d+)?)\s*s/i) || message.match(/retry[^\d]{0,12}(\d+(?:\.\d+)?)s/i);
  if (secMatch) {
    return Math.min(36e5, Math.ceil(Number(secMatch[1]) * 1e3));
  }
  const minMatch = message.match(/try again in\s+(\d+(?:\.\d+)?)\s*m/i);
  if (minMatch) {
    return Math.min(36e5, Math.ceil(Number(minMatch[1]) * 6e4));
  }
  return 0;
}
function isHardQuotaExhaustion(msg) {
  const lower = msg.toLowerCase();
  return lower.includes("daily") || lower.includes("per day") || lower.includes("rpd") || lower.includes("tpd") || lower.includes("monthly") || lower.includes("insufficient_quota") || lower.includes("exceeded your current quota") || lower.includes("credits") || lower.includes("billing");
}
async function recordProviderFailure(id, err, modelId) {
  const now = Date.now();
  const msg = String(err?.message || err || "");
  const isRateLimit = err?.statusCode === 429 || isRateLimitMessage(msg);
  const exhausted = isRateLimit && isHardQuotaExhaustion(msg);
  const cur = quotaCache[id];
  const nextErrors = Math.min(10, (cur.consecutiveErrors || 0) + 1);
  const headerRetryMs = parseRetryAfterMs(msg, err?.retryAfterHeader);
  const expBackoff = [35e3, 75e3, 18e4, 42e4, 9e5][Math.min(4, nextErrors - 1)] || 35e3;
  const cooldownMs = exhausted ? Math.max(headerRetryMs, 20 * 6e4) : isRateLimit ? Math.max(headerRetryMs, expBackoff) : Math.min(3e4, 1e4 * nextErrors);
  const next = {
    ...cur,
    id,
    consecutiveErrors: nextErrors,
    cooldownUntilMs: now + cooldownMs,
    exhaustedUntilMs: exhausted ? now + cooldownMs : cur.exhaustedUntilMs,
    updatedAtMs: now,
    lastModel: modelId.slice(0, 80),
    statusReason: exhausted ? "Free tier daily/monthly quota reached" : isRateLimit ? "Rate limit cooldown timer" : "Temporary provider recovery"
  };
  quotaCache[id] = next;
  await writeQuotaDocToFirestore(next);
  return { isRateLimit, cooldownMs, exhausted };
}
async function getGlobalAiStatusSnapshot(forceSync = false) {
  await syncAllQuotaDocsFromFirestore(forceSync);
  const now = Date.now();
  const providers = {
    groq: evaluateProviderStatus("groq", now),
    mistral: evaluateProviderStatus("mistral", now),
    nvidia: evaluateProviderStatus("nvidia", now),
    gemini: evaluateProviderStatus("gemini", now),
    groq_whisper: evaluateProviderStatus("groq_whisper", now),
    gemini_transcribe: evaluateProviderStatus("gemini_transcribe", now)
  };
  const configuredTextReady = ["groq", "mistral", "nvidia", "gemini"].filter(
    (p) => providers[p].status === "ready"
  );
  const configuredAny = ["groq", "mistral", "nvidia", "gemini"].some(
    (p) => providers[p].configured
  );
  const models = AI_MODEL_CATALOG.map((m) => {
    if (m.provider === "auto") {
      if (!configuredAny) {
        return {
          ...m,
          status: "unconfigured",
          remainingMs: 0,
          cooldownUntilMs: 0,
          exhaustedUntilMs: 0,
          reason: "No AI provider keys configured"
        };
      }
      if (configuredTextReady.length > 0) {
        return {
          ...m,
          status: "ready",
          remainingMs: 0,
          cooldownUntilMs: 0,
          exhaustedUntilMs: 0
        };
      }
      const earliest = ["groq", "mistral", "nvidia", "gemini"].filter((p) => providers[p].configured).sort((a, b) => providers[a].remainingMs - providers[b].remainingMs)[0];
      const st2 = providers[earliest];
      return {
        ...m,
        status: st2.status,
        remainingMs: st2.remainingMs,
        cooldownUntilMs: st2.cooldownUntilMs,
        exhaustedUntilMs: st2.exhaustedUntilMs,
        reason: st2.statusReason
      };
    }
    const st = providers[m.provider];
    return {
      ...m,
      status: st.status,
      remainingMs: st.remainingMs,
      cooldownUntilMs: st.cooldownUntilMs,
      exhaustedUntilMs: st.exhaustedUntilMs,
      reason: st.statusReason
    };
  });
  return { timestampMs: now, providers, models };
}
var cachedGeminiClient = null;
var cachedAudioGeminiClient = null;
function getGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return cachedGeminiClient;
}
function getAudioGeminiClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;
  if (!cachedAudioGeminiClient) {
    cachedAudioGeminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
  }
  return cachedAudioGeminiClient;
}
function parseRequestBody(req) {
  if (!req?.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return typeof req.body === "object" ? req.body : {};
}
var textRoundRobinCursor = 0;
var whisperModelCursor = 0;
var responseDedupeCache = /* @__PURE__ */ new Map();
function isRateLimitMessage(msg) {
  const lower = msg.toLowerCase();
  return msg.includes("429") || msg.includes("413") || msg.includes("RESOURCE_EXHAUSTED") || lower.includes("rate limit") || lower.includes("rate_limit") || lower.includes("too many requests") || lower.includes("tokens per minute") || lower.includes("tpm") || lower.includes("quota");
}
function compactTextForBudget(text) {
  const lines = String(text || "").split("\n");
  const out = [];
  let prevLine = "";
  for (const raw of lines) {
    const line = raw.replace(/[ \t]+/g, " ").trimEnd();
    if (!line.trim()) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    if (line === prevLine) continue;
    prevLine = line;
    out.push(line);
  }
  return out.join("\n").trim();
}
function splitTextIntoSafeChunks(text, maxTokensPerChunk, maxChunks = 6) {
  const clean = compactTextForBudget(text);
  if (!clean) return [];
  const maxChars = Math.max(1800, Math.floor(maxTokensPerChunk * 3.4));
  if (clean.length <= maxChars) return [clean];
  const paragraphs = clean.split(/\n+/);
  const chunks = [];
  let current = "";
  const pushCurrent = () => {
    const trimmed = current.trim();
    if (trimmed) chunks.push(trimmed);
    current = "";
  };
  for (const para of paragraphs) {
    if (para.length > maxChars) {
      const parts = para.match(new RegExp(`.{1,${maxChars}}(?:\\s|$)`, "g")) || [para.slice(0, maxChars)];
      for (const part of parts) {
        if (current.length + part.length + 1 > maxChars) pushCurrent();
        current += (current ? "\n" : "") + part.trim();
        if (chunks.length >= maxChunks - 1) break;
      }
      continue;
    }
    if (current && current.length + para.length + 1 > maxChars) {
      pushCurrent();
      if (chunks.length >= maxChunks) break;
    }
    current += (current ? "\n" : "") + para;
  }
  if (current.trim() && chunks.length < maxChunks) {
    pushCurrent();
  }
  return chunks.slice(0, maxChunks);
}
function getConfiguredTextProviders() {
  const list = [];
  if (isProviderConfigured("groq")) list.push("groq");
  if (isProviderConfigured("mistral")) list.push("mistral");
  if (isProviderConfigured("nvidia")) list.push("nvidia");
  if (isProviderConfigured("gemini")) list.push("gemini");
  return list;
}
function parseModelSelection(preferredModel) {
  const raw = String(preferredModel || "").trim();
  if (!raw || raw === "auto") return {};
  const idx = raw.indexOf(":");
  if (idx === -1) return {};
  const provider = raw.slice(0, idx);
  const modelId = raw.slice(idx + 1).trim();
  if (!["groq", "mistral", "nvidia", "gemini"].includes(provider) || !modelId) return {};
  return { provider, modelId };
}
async function callOpenAiCompatibleChat(params) {
  let lastError = null;
  for (const model of params.models) {
    try {
      const resp = await fetch(params.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${params.apiKey}`
        },
        signal: AbortSignal.timeout(params.timeoutMs ?? 15e3),
        body: JSON.stringify({
          model,
          messages: [
            ...params.systemPrompt ? [{ role: "system", content: params.systemPrompt }] : [],
            { role: "user", content: params.userPrompt }
          ],
          temperature: params.temperature ?? 0.2,
          max_tokens: params.maxTokens ?? 1200
        })
      });
      const retryAfterHeader = resp.headers.get("retry-after");
      const rawBody = await resp.text().catch(() => "");
      if (!resp.ok) {
        const err: any = new Error(`HTTP_${resp.status}: ${rawBody.slice(0, 300)}`);
        err.statusCode = resp.status;
        err.retryAfterHeader = retryAfterHeader;
        throw err;
      }
      const parsed = rawBody ? JSON.parse(rawBody) : {};
      const content = String(parsed?.choices?.[0]?.message?.content || "").trim();
      if (!content) {
        throw new Error("EMPTY_MODEL_RESPONSE");
      }
      return { text: content, model };
    } catch (err) {
      lastError = err;
      if (err?.statusCode === 429 || isRateLimitMessage(String(err?.message || ""))) {
        throw err;
      }
    }
  }
  throw lastError || new Error("CHAT_PROVIDER_FAILED");
}
async function callGeminiText(promptText, systemPrompt, preferredGeminiModel) {
  const ai = getGeminiClient();
  if (!ai) throw new Error("GEMINI_NOT_CONFIGURED");
  const combinedPrompt = systemPrompt ? `${systemPrompt}

${promptText}` : promptText;
  const preferLite = preferredGeminiModel && preferredGeminiModel !== "gemini-4-hydrogen";
  if (!preferLite) {
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model: "gemini-4-hydrogen",
          input: combinedPrompt,
          store: false,
          generation_config: {
            thinking_level: "low"
          }
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("GEMINI_INTERACTION_TIMEOUT")), 15e3))
      ]);
      const outputs = Array.isArray(interaction?.outputs) ? interaction.outputs : [];
      const textPart = outputs.find((o) => o?.type === "text" && typeof o?.text === "string")?.text;
      const text = String(textPart || "").trim();
      if (text) {
        return { text, model: "gemini-4-hydrogen" };
      }
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (isRateLimitMessage(msg)) throw err;
    }
  }
  const fallbackModels = preferredGeminiModel && preferredGeminiModel !== "gemini-4-hydrogen" ? [preferredGeminiModel, "gemini-3.5-flash-lite"] : ["gemini-3.5-flash-lite"];
  for (const fallbackModel of Array.from(new Set(fallbackModels))) {
    try {
      const resp = await Promise.race([
        ai.models.generateContent({
          model: fallbackModel,
          contents: combinedPrompt
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("GEMINI_TIMEOUT")), 14e3))
      ]);
      const text = (resp.text || "").trim();
      if (text) return { text, model: fallbackModel };
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (isRateLimitMessage(msg)) throw err;
    }
  }
  throw new Error("GEMINI_EMPTY_RESPONSE");
}
function getProviderModels(provider, preferredModelId) {
  const defaults = {
    groq: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    mistral: ["mistral-small-latest", "open-mistral-nemo"],
    nvidia: ["meta/llama-3.3-70b-instruct", "mistralai/mistral-small-24b-instruct"],
    gemini: ["gemini-4-hydrogen", "gemini-3.5-flash-lite"]
  };
  const list = defaults[provider];
  if (preferredModelId && list.includes(preferredModelId)) {
    return [preferredModelId, ...list.filter((m) => m !== preferredModelId)];
  }
  return list;
}
async function generateRoundRobinText(params) {
  const configured = getConfiguredTextProviders();
  if (configured.length === 0) {
    const err2: any = new Error("No AI providers configured. Add GROQ_API_KEY, MISTRAL_API_KEY, NVIDIA_API_KEY, or GEMINI_API_KEY.");
    err2.code = "NO_PROVIDERS";
    throw err2;
  }
  await syncAllQuotaDocsFromFirestore(!params.skipSync);
  const selection = parseModelSelection(params.preferredModel);
  const startIdx = textRoundRobinCursor % configured.length;
  textRoundRobinCursor = (textRoundRobinCursor + 1) % configured.length;
  const rotated = [];
  for (let i = 0; i < configured.length; i++) {
    rotated.push(configured[(startIdx + i) % configured.length]);
  }
  const orderedCandidates = selection.provider && configured.includes(selection.provider) ? [selection.provider, ...rotated.filter((p) => p !== selection.provider)] : rotated;
  const now = Date.now();
  const readyCandidates = [];
  let minRemainingMs = Infinity;
  for (const p of orderedCandidates) {
    const st = evaluateProviderStatus(p, now);
    if (st.status === "ready") {
      readyCandidates.push(p);
    } else if (st.remainingMs > 0) {
      minRemainingMs = Math.min(minRemainingMs, st.remainingMs);
    }
  }
  if (readyCandidates.length === 0) {
    const waitMs = Number.isFinite(minRemainingMs) ? Math.max(2500, minRemainingMs) : 12e3;
    const err2: any = new Error(`All AI providers are on cooldown timer (${Math.ceil(waitMs / 1e3)}s remaining).`);
    err2.code = "ALL_COOLING";
    err2.retryAfterMs = waitMs;
    throw err2;
  }
  const switchedFrom = selection.provider && readyCandidates[0] !== selection.provider ? params.preferredModel : void 0;
  let lastError = null;
  for (const provider of readyCandidates) {
    const policy = PROVIDER_QUOTA_POLICIES[provider];
    const models = getProviderModels(
      provider,
      selection.provider === provider ? selection.modelId : void 0
    );
    const chosenModelLabel = models[0];
    const safeMaxOut = Math.min(params.maxTokens ?? policy.maxOutputTokens, policy.maxOutputTokens);
    await reserveProviderSlot(provider, chosenModelLabel, true);
    try {
      let res;
      if (provider === "groq") {
        res = await callOpenAiCompatibleChat({
          url: "https://api.groq.com/openai/v1/chat/completions",
          apiKey: process.env.GROQ_API_KEY.trim(),
          models,
          systemPrompt: params.systemPrompt,
          userPrompt: params.prompt,
          temperature: params.temperature,
          maxTokens: safeMaxOut,
          timeoutMs: 13e3
        });
      } else if (provider === "mistral") {
        res = await callOpenAiCompatibleChat({
          url: "https://api.mistral.ai/v1/chat/completions",
          apiKey: process.env.MISTRAL_API_KEY.trim(),
          models,
          systemPrompt: params.systemPrompt,
          userPrompt: params.prompt,
          temperature: params.temperature,
          maxTokens: safeMaxOut,
          timeoutMs: 15e3
        });
      } else if (provider === "nvidia") {
        res = await callOpenAiCompatibleChat({
          url: "https://integrate.api.nvidia.com/v1/chat/completions",
          apiKey: process.env.NVIDIA_API_KEY.trim(),
          models,
          systemPrompt: params.systemPrompt,
          userPrompt: params.prompt,
          temperature: params.temperature,
          maxTokens: safeMaxOut,
          timeoutMs: 16e3
        });
      } else {
        res = await callGeminiText(
          params.prompt,
          params.systemPrompt,
          selection.provider === "gemini" ? selection.modelId : void 0
        );
      }
      await recordProviderSuccess(provider, res.model, true);
      return {
        ...res,
        provider,
        switchedFrom: switchedFrom || (selection.provider && provider !== selection.provider ? params.preferredModel : void 0)
      };
    } catch (err2) {
      lastError = err2;
      const failure = await recordProviderFailure(provider, err2, chosenModelLabel);
      console.warn(
        `[AI RoundRobin] ${provider} failed (${failure.exhausted ? "exhausted" : failure.isRateLimit ? "429" : "error"}), failing over:`,
        String(err2?.message || err2).slice(0, 180)
      );
    }
  }
  const err = lastError || new Error("ALL_AI_PROVIDERS_BUSY");
  if (!err.retryAfterMs) {
    err.retryAfterMs = 12e3;
  }
  throw err;
}
async function generateChunkedAiDocument(params) {
  const selection = parseModelSelection(params.preferredModel);
  const safeTokenBudget = selection.provider ? Math.min(2600, PROVIDER_QUOTA_POLICIES[selection.provider].maxInputTokens - 550) : 2100;
  const normalizedSource = compactTextForBudget(params.sourceText);
  const cacheKey = crypto.createHash("sha256").update(`${params.cacheScope}::${params.preferredModel || "auto"}::${normalizedSource}`).digest("hex").slice(0, 32);
  const now = Date.now();
  const cached = responseDedupeCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return {
      text: cached.text,
      provider: cached.provider,
      model: cached.model,
      chunksProcessed: cached.chunksProcessed,
      cached: true
    };
  }
  const chunks = splitTextIntoSafeChunks(normalizedSource, safeTokenBudget, params.maxChunks ?? 6);
  if (chunks.length <= 1) {
    const singlePrompt = params.buildChunkPrompt(chunks[0] || "", 0, 1);
    const res = await generateRoundRobinText({
      systemPrompt: params.systemPrompt,
      prompt: singlePrompt,
      temperature: params.temperature ?? 0.2,
      maxTokens: params.maxOutputTokens ?? 1200,
      preferredModel: params.preferredModel
    });
    saveCacheEntry(cacheKey, {
      text: res.text,
      provider: res.provider,
      model: res.model,
      chunksProcessed: 1,
      expiresAt: Date.now() + 5 * 6e4
    });
    return { ...res, chunksProcessed: 1, cached: false };
  }
  const bitOutputs = [];
  let lastProvider = "groq";
  let lastModel = "";
  let switchedFrom;
  for (let i = 0; i < chunks.length; i++) {
    const chunkPreferred = i === 0 || params.preferredModel && params.preferredModel !== "auto" ? params.preferredModel : "auto";
    const chunkPrompt = params.buildChunkPrompt(chunks[i], i, chunks.length);
    const res = await generateRoundRobinText({
      systemPrompt: params.systemPrompt,
      prompt: chunkPrompt,
      temperature: params.temperature ?? 0.2,
      maxTokens: Math.min(950, params.maxOutputTokens ?? 1100),
      preferredModel: chunkPreferred,
      skipSync: i > 0
    });
    bitOutputs.push(res.text);
    lastProvider = res.provider;
    lastModel = res.model;
    if (res.switchedFrom) switchedFrom = res.switchedFrom;
  }
  let finalText = "";
  if (params.buildSynthesisPrompt) {
    try {
      const synthPrompt = params.buildSynthesisPrompt(bitOutputs);
      const synthRes = await generateRoundRobinText({
        systemPrompt: params.systemPrompt,
        prompt: synthPrompt,
        temperature: params.temperature ?? 0.2,
        maxTokens: params.maxOutputTokens ?? 1300,
        preferredModel: params.preferredModel,
        skipSync: true
      });
      finalText = synthRes.text;
      lastProvider = synthRes.provider;
      lastModel = synthRes.model;
      if (synthRes.switchedFrom) switchedFrom = synthRes.switchedFrom;
    } catch {
      finalText = params.joinChunksDirectly ? params.joinChunksDirectly(bitOutputs) : bitOutputs.join("\n\n");
    }
  } else {
    finalText = params.joinChunksDirectly ? params.joinChunksDirectly(bitOutputs) : bitOutputs.join("\n\n");
  }
  saveCacheEntry(cacheKey, {
    text: finalText,
    provider: lastProvider,
    model: lastModel,
    chunksProcessed: chunks.length,
    expiresAt: Date.now() + 5 * 6e4
  });
  return {
    text: finalText,
    provider: lastProvider,
    model: lastModel,
    chunksProcessed: chunks.length,
    cached: false,
    switchedFrom
  };
}
function saveCacheEntry(key, value) {
  if (responseDedupeCache.size >= 120) {
    const oldestKey = responseDedupeCache.keys().next().value;
    if (oldestKey) responseDedupeCache.delete(oldestKey);
  }
  responseDedupeCache.set(key, value);
}
function extractStructuredActionsFromMarkdown(markdown) {
  const actions = [];
  const seen = /* @__PURE__ */ new Set();
  const lines = String(markdown || "").split("\n");
  let section = "none";
  const cleanInline = (s) => s.replace(/\*\*(.*?)\*\*/g, "$1").replace(/__(.*?)__/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\s+/g, " ").trim();
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#{1,4}\s+/i.test(line)) {
      const heading = line.replace(/^#{1,4}\s+/, "").toLowerCase();
      if (/action|task|next steps|deliverable|to[\s-]?do/.test(heading)) section = "actions";
      else if (/decision/.test(heading)) section = "decisions";
      else section = "other";
      continue;
    }
    const checkboxMatch = line.match(/^[-*]\s*\[([ xX]?)\]\s+(.+)$/);
    if (checkboxMatch) {
      const done = checkboxMatch[1].toLowerCase() === "x";
      const body = cleanInline(checkboxMatch[2]);
      if (body.length >= 3 && !seen.has(body.toLowerCase())) {
        seen.add(body.toLowerCase());
        const ownerMatch = body.match(/^([^:]{2,36}):\s+(.+)$/);
        actions.push({
          id: `act-${actions.length + 1}-${Math.abs(hashString(body))}`,
          owner: ownerMatch ? ownerMatch[1].trim() : void 0,
          text: ownerMatch ? ownerMatch[2].trim() : body,
          columnId: done ? "decisions" : "todo",
          done
        });
      }
      continue;
    }
    const bulletMatch = line.match(/^(?:[-*]|\d+\.)\s+(.+)$/);
    if (bulletMatch && (section === "actions" || section === "decisions")) {
      const body = cleanInline(bulletMatch[1]);
      if (body.length >= 3 && !seen.has(body.toLowerCase())) {
        seen.add(body.toLowerCase());
        const ownerMatch = body.match(/^([^:]{2,36}):\s+(.+)$/);
        actions.push({
          id: `act-${actions.length + 1}-${Math.abs(hashString(body))}`,
          owner: ownerMatch ? ownerMatch[1].trim() : void 0,
          text: ownerMatch ? ownerMatch[2].trim() : body,
          columnId: section === "decisions" ? "decisions" : "todo",
          done: false
        });
      }
    }
  }
  return actions.slice(0, 60);
}
function hashString(input) {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h << 5) - h + input.charCodeAt(i) | 0;
  }
  return h;
}
function sanitizeTranscriptOutput(raw) {
  const cleaned = String(raw || "").replace(/^["'`]+|["'`]+$/g, "").replace(
    /^(?:\[(?:silence|noise|music|inaudible|applause|laughter|background[^\]]*|no speech)\]|\((?:silence|noise|music|inaudible|applause|laughter|background[^)]*|no speech)\))\s*/gi,
    ""
  ).replace(/^(?:transcript|speaker\s*\d*|audio)\s*:\s*/i, "").trim();
  if (!cleaned || /^(?:no speech|silence|inaudible|background noise|music|applause|laughter|none|empty|subtitles by.*|thanks for watching\.?|thank you for watching\.?|bye\.?|\.+)$/i.test(
    cleaned
  )) {
    return "";
  }
  return cleaned;
}
function normalizeWhisperLang(language) {
  if (!language || language === "auto") return void 0;
  const code = String(language).trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(code) ? code : void 0;
}
function splitPcm16WavIntoChunks(wavBuffer, maxSecondsPerChunk = 22) {
  if (wavBuffer.length <= 44 || wavBuffer.toString("ascii", 0, 4) !== "RIFF") {
    return [wavBuffer];
  }
  const channels = wavBuffer.readUInt16LE(22) || 1;
  const sampleRate = wavBuffer.readUInt32LE(24) || 16e3;
  const bitsPerSample = wavBuffer.readUInt16LE(34) || 16;
  const bytesPerSample = bitsPerSample / 8 * channels;
  const maxDataBytes = Math.floor(sampleRate * maxSecondsPerChunk * bytesPerSample);
  const pcmData = wavBuffer.subarray(44);
  if (pcmData.length <= maxDataBytes) {
    return [wavBuffer];
  }
  const out = [];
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
async function callGroqWhisper(params) {
  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  if (!apiKey) throw new Error("GROQ_NOT_CONFIGURED");
  const models = whisperModelCursor % 4 === 3 ? ["whisper-large-v3", "whisper-large-v3-turbo"] : ["whisper-large-v3-turbo", "whisper-large-v3"];
  whisperModelCursor = (whisperModelCursor + 1) % 4;
  const ext = params.mimeType.includes("webm") ? "webm" : params.mimeType.includes("ogg") ? "ogg" : params.mimeType.includes("mp4") ? "m4a" : "wav";
  const isoLang = normalizeWhisperLang(params.language);
  let lastErr = null;
  for (const model of models) {
    try {
      const form = new FormData();
      const blob = new Blob([new Uint8Array(params.audioBuffer)], { type: params.mimeType });
      form.append("file", blob, `audio.${ext}`);
      form.append("model", model);
      form.append("response_format", "verbose_json");
      form.append("temperature", "0");
      if (isoLang) form.append("language", isoLang);
      if (params.promptHint) form.append("prompt", params.promptHint.slice(0, 420));
      const resp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`
        },
        signal: AbortSignal.timeout(12e3),
        body: form
      });
      const retryAfterHeader = resp.headers.get("retry-after");
      const rawText = await resp.text().catch(() => "");
      if (!resp.ok) {
        const err: any = new Error(`GROQ_WHISPER_${resp.status}: ${rawText.slice(0, 260)}`);
        err.statusCode = resp.status;
        err.retryAfterHeader = retryAfterHeader;
        throw err;
      }
      const data = rawText ? JSON.parse(rawText) : {};
      let combinedText = "";
      if (Array.isArray(data?.segments) && data.segments.length > 0) {
        const kept = data.segments.filter((seg) => {
          const noSpeechProb = typeof seg?.no_speech_prob === "number" ? seg.no_speech_prob : 0;
          const avgLogProb = typeof seg?.avg_logprob === "number" ? seg.avg_logprob : 0;
          return noSpeechProb < 0.78 && avgLogProb > -1.25;
        }).map((seg) => String(seg?.text || "").trim()).filter(Boolean);
        combinedText = kept.join(" ").trim();
      } else {
        combinedText = String(data?.text || "").trim();
      }
      return { text: sanitizeTranscriptOutput(combinedText), model };
    } catch (err) {
      lastErr = err;
      if (err?.statusCode === 429 || isRateLimitMessage(String(err?.message || ""))) {
        throw err;
      }
    }
  }
  throw lastErr || new Error("GROQ_WHISPER_FAILED");
}
async function callGeminiTranscribe(params) {
  const ai = getAudioGeminiClient() || getGeminiClient();
  if (!ai) throw new Error("GEMINI_NOT_CONFIGURED");
  const prompt = [
    "Listen carefully to the spoken speech in this audio clip and produce a clean, accurate, verbatim transcript.",
    params.language && params.language !== "auto" ? `Expected language: ${String(params.language).trim()}.` : "Detect the exact spoken language automatically and write it in that same language.",
    params.vocabList.length > 0 ? `Names & domain vocabulary for exact spelling: ${params.vocabList.join(", ")}.` : "",
    params.contextText ? `Immediately preceding context (for continuity & spelling only \u2014 NEVER repeat these words): "${params.contextText}"` : "",
    "Transcribe ONLY what is clearly spoken in this clip. Never invent words, never translate, and return empty text if there is only background noise, breaths, clicks, or silence.",
    "Output ONLY the spoken words with proper punctuation and capitalization \u2014 no timestamps, no speaker prefixes, no commentary."
  ].filter(Boolean).join(" ");
  const audioPart = {
    inlineData: {
      mimeType: params.mimeType,
      data: params.cleanBase64
    }
  };
  for (const modelId of ["gemini-3.5-transcribe", "gemini-3.5-flash-lite"]) {
    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: modelId,
          contents: { parts: [audioPart, { text: prompt }] },
          ...modelId === "gemini-3.5-transcribe" ? {} : { config: { temperature: 0 } }
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("GEMINI_TRANSCRIBE_TIMEOUT")), 1e4))
      ]);
      const normalized = sanitizeTranscriptOutput((response.text || "").trim());
      return { text: normalized, model: modelId };
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (isRateLimitMessage(msg)) throw err;
    }
  }
  throw new Error("GEMINI_TRANSCRIBE_FAILED");
}
async function transcribeAudioResilient(params) {
  const cleanBase64 = params.audioBase64.replace(/^data:audio\/[a-zA-Z0-9.+-]+;base64,/, "");
  const safeMime = typeof params.mimeType === "string" && params.mimeType.startsWith("audio/") ? params.mimeType.split(";")[0] : "audio/wav";
  const audioBuffer = Buffer.from(cleanBase64, "base64");
  if (safeMime === "audio/wav" && audioBuffer.length > 44) {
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
    if (rms < 22e-4 && peak < 0.015) {
      return { status: "ok", text: "", model: "vad-silence-skip" };
    }
  }
  await syncAllQuotaDocsFromFirestore(false);
  const hasGroq = isProviderConfigured("groq_whisper");
  const hasGemini = isProviderConfigured("gemini_transcribe");
  if (!hasGroq && !hasGemini) {
    return { status: "paused", text: "", retryAfterMs: 6e4 };
  }
  const vocabList = Array.isArray(params.customVocabulary) ? params.customVocabulary.map((v) => String(v || "").trim()).filter((v) => v.length >= 2 && v.length <= 48).slice(0, 25) : [];
  const contextText = typeof params.previousContext === "string" ? params.previousContext.replace(/\s+/g, " ").trim().slice(-180) : "";
  const promptHint = [vocabList.length > 0 ? vocabList.join(", ") : "", contextText].filter(Boolean).join(". ");
  const wavChunks = safeMime === "audio/wav" ? splitPcm16WavIntoChunks(audioBuffer, 22) : [audioBuffer];
  const transcriptParts = [];
  let usedModel = "";
  let usedProvider = "";
  for (let i = 0; i < wavChunks.length; i++) {
    const chunkBuf = wavChunks[i];
    const now = Date.now();
    const groqStatus = evaluateProviderStatus("groq_whisper", now);
    const geminiStatus = evaluateProviderStatus("gemini_transcribe", now);
    let chunkDone = false;
    if (groqStatus.status === "ready") {
      const shouldSync = now - lastTranscribeSyncAt.groq_whisper > 1e4;
      if (shouldSync) lastTranscribeSyncAt.groq_whisper = now;
      await reserveProviderSlot("groq_whisper", "whisper-large-v3-turbo", shouldSync);
      try {
        const res = await callGroqWhisper({
          audioBuffer: chunkBuf,
          mimeType: safeMime,
          language: params.language,
          promptHint: promptHint || void 0
        });
        await recordProviderSuccess("groq_whisper", res.model, shouldSync);
        if (res.text) transcriptParts.push(res.text);
        usedModel = res.model;
        usedProvider = "groq";
        chunkDone = true;
      } catch (err) {
        await recordProviderFailure("groq_whisper", err, "whisper-large-v3-turbo");
      }
    }
    if (!chunkDone && geminiStatus.status === "ready") {
      const shouldSync = now - lastTranscribeSyncAt.gemini_transcribe > 1e4;
      if (shouldSync) lastTranscribeSyncAt.gemini_transcribe = now;
      await reserveProviderSlot("gemini_transcribe", "gemini-3.5-transcribe", shouldSync);
      try {
        const res = await callGeminiTranscribe({
          cleanBase64: chunkBuf.toString("base64"),
          mimeType: safeMime,
          language: params.language,
          vocabList,
          contextText
        });
        await recordProviderSuccess("gemini_transcribe", res.model, shouldSync);
        if (res.text) transcriptParts.push(res.text);
        usedModel = res.model;
        usedProvider = "gemini";
        chunkDone = true;
      } catch (err) {
        await recordProviderFailure("gemini_transcribe", err, "gemini-3.5-transcribe");
      }
    }
    if (!chunkDone) {
      const nextRetry = Math.min(
        hasGroq ? Math.max(3500, evaluateProviderStatus("groq_whisper", Date.now()).remainingMs) : 6e4,
        hasGemini ? Math.max(3500, evaluateProviderStatus("gemini_transcribe", Date.now()).remainingMs) : 6e4
      );
      if (transcriptParts.length > 0) {
        return {
          status: "ok",
          text: transcriptParts.join(" ").trim(),
          model: usedModel,
          provider: usedProvider
        };
      }
      return { status: "paused", text: "", retryAfterMs: Math.max(3500, nextRetry) };
    }
  }
  return {
    status: "ok",
    text: transcriptParts.join(" ").trim(),
    model: usedModel || "whisper-large-v3-turbo",
    provider: usedProvider || "groq"
  };
}

// api/_ai/analyze-feed.ts
function isRateLimitMessage2(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("429") || msg.includes("resource_exhausted") || msg.includes("quota") || msg.includes("rate limit");
}
async function callGroqVision(base64Data, promptText) {
  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  if (!apiKey) throw new Error("GROQ_NOT_CONFIGURED");
  const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    signal: AbortSignal.timeout(1e4),
    body: JSON.stringify({
      model: "meta-llama/llama-4-scout-17b-16e-instruct",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: promptText },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64Data}` } }
          ]
        }
      ],
      temperature: 0.1,
      max_tokens: 512
    })
  });
  const retryAfterHeader = resp.headers.get("retry-after");
  const rawBody = await resp.text().catch(() => "");
  if (!resp.ok) {
    const err: any = new Error(`GROQ_VISION_${resp.status}: ${rawBody.slice(0, 200)}`);
    err.statusCode = resp.status;
    err.retryAfterHeader = retryAfterHeader;
    throw err;
  }
  const parsed = JSON.parse(rawBody);
  const content = String(parsed?.choices?.[0]?.message?.content || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  return JSON.parse(content);
}
async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const body = parseRequestBody(req);
  const { imageBase64 } = body;
  if (!imageBase64) {
    return res.status(400).json({ error: "Missing imageBase64 snapshot" });
  }
  await syncAllQuotaDocsFromFirestore(false);
  const now = Date.now();
  const geminiStatus = evaluateProviderStatus("gemini", now);
  const groqStatus = evaluateProviderStatus("groq", now);
  const ai = getGeminiClient();
  const hasGemini = Boolean(ai) && isProviderConfigured("gemini");
  const hasGroq = isProviderConfigured("groq");
  if (!hasGemini && !hasGroq) {
    return res.status(200).json({ status: "paused", enhancements: null, retryAfterMs: 3e5 });
  }
  if (geminiStatus.status !== "ready" && groqStatus.status !== "ready") {
    const retryAfterMs = Math.max(
      15e3,
      Math.min(
        hasGemini ? geminiStatus.remainingMs || 6e4 : 3e5,
        hasGroq ? groqStatus.remainingMs || 6e4 : 3e5
      )
    );
    return res.status(200).json({ status: "paused", enhancements: null, retryAfterMs });
  }
  const base64Data = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  const promptText = `You are an expert computational photography engineer and video colorist analyzing this webcam feed snapshot in real-time.
Evaluate the lighting and complexion conditions:
1. Is the scene underexposed / dark, overexposed, backlit (bright background, dim face), or normal?
2. Does the scene have a warm/yellow tungsten bulb cast, cool blue fluorescent shadow, or natural daylight?
3. What are the optimal color correction values?

Respond ONLY with valid JSON in this exact structure without markdown fences:
{
  "sceneCondition": "lowlight" | "backlit" | "normal" | "overexposed" | "warm_cast" | "cool_cast",
  "brightness": number between 90 and 135,
  "contrast": number between 95 and 125,
  "saturation": number between 100 and 125,
  "warmth": number between -15 and 15,
  "shadowLift": number between 0 and 35,
  "skinSmoothing": number between 0 and 100,
  "diagnosis": "Short 1-sentence explanation of detected lighting and what was adjusted"
}`;
  const withTimeout = (promise, ms, label) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), ms))
  ]);
  const callGeminiVision = async (modelId) => {
    if (!ai) throw new Error("GEMINI_NOT_CONFIGURED");
    const response = await ai.models.generateContent({
      model: modelId,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: "image/jpeg",
              data: base64Data
            }
          },
          { text: promptText }
        ]
      },
      config: {
        responseMimeType: "application/json"
      }
    });
    const raw = (response.text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    if (!raw) throw new Error("EMPTY_MODEL_RESPONSE");
    return JSON.parse(raw);
  };
  if (hasGemini && geminiStatus.status === "ready") {
    await reserveProviderSlot("gemini", "gemini-4-hydrogen", true);
    try {
      let parsed;
      let usedModel = "gemini-4-hydrogen";
      try {
        parsed = await withTimeout(callGeminiVision("gemini-4-hydrogen"), 11e3, "PRIMARY");
      } catch (firstErr) {
        if (isRateLimitMessage2(firstErr)) throw firstErr;
        usedModel = "gemini-3.5-flash-lite";
        parsed = await withTimeout(callGeminiVision("gemini-3.5-flash-lite"), 11e3, "FALLBACK");
      }
      await recordProviderSuccess("gemini", usedModel, true);
      return res.status(200).json({ status: "success", source: "gemini", model: usedModel, enhancements: parsed });
    } catch (err) {
      await recordProviderFailure("gemini", err, "gemini-4-hydrogen");
    }
  }
  if (hasGroq && evaluateProviderStatus("groq", Date.now()).status === "ready") {
    await reserveProviderSlot("groq", "meta-llama/llama-4-scout-17b-16e-instruct", true);
    try {
      const parsed = await callGroqVision(base64Data, promptText);
      await recordProviderSuccess("groq", "meta-llama/llama-4-scout-17b-16e-instruct", true);
      return res.status(200).json({
        status: "success",
        source: "groq",
        model: "meta-llama/llama-4-scout-17b-16e-instruct",
        enhancements: parsed
      });
    } catch (err) {
      await recordProviderFailure("groq", err, "meta-llama/llama-4-scout-17b-16e-instruct");
    }
  }
  const nextCheck = Math.max(
    2e4,
    Math.min(
      hasGemini ? evaluateProviderStatus("gemini", Date.now()).remainingMs || 6e4 : 3e5,
      hasGroq ? evaluateProviderStatus("groq", Date.now()).remainingMs || 6e4 : 3e5
    )
  );
  return res.status(200).json({ status: "paused", enhancements: null, retryAfterMs: nextCheck });
}

// api/_ai/meeting-notes.ts
async function handler2(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(200).json({ status: "paused", retryAfterMs: 6e4, message: "Method not allowed." });
  }
  const body = parseRequestBody(req);
  const { transcript, existingNotes, meetingTitle, formatType, participants, duration, model, preferredModel } = body;
  const chosenModel = typeof preferredModel === "string" && preferredModel.trim() ? preferredModel.trim() : typeof model === "string" && model.trim() ? model.trim() : "auto";
  if (!transcript && !existingNotes) {
    return res.status(200).json({
      status: "paused",
      retryAfterMs: 5e3,
      message: "Add notes or capture speech first so there is content to summarize."
    });
  }
  const attendeesList = Array.isArray(participants) && participants.length > 0 ? participants.join(", ") : "Meeting Attendees";
  const dateLabel = (/* @__PURE__ */ new Date()).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const safeTitle = String(meetingTitle || "Meeting Session").slice(0, 140);
  const clippedTranscript = transcript ? String(transcript).slice(-28e3) : "";
  const clippedNotes = existingNotes ? String(existingNotes).slice(-8e3) : "";
  const sourceContent = [
    clippedTranscript ? `Spoken Transcript & Chat:
${clippedTranscript}` : "",
    clippedNotes ? `Manual Notes:
${clippedNotes}` : ""
  ].filter(Boolean).join("\n\n");
  let formatInstructions = "";
  if (formatType === "action_items") {
    formatInstructions = `Extract a clean, specific checklist of Action Items & Decisions from the session:
# Action Items: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Action Items & Owners
- [ ] **[Speaker / Assignee]**: Exact concrete task, deadline or follow-up mentioned

## Key Decisions
- Concrete decisions made, attributed to who proposed/confirmed them`;
  } else if (formatType === "summary") {
    formatInstructions = `Generate a crisp executive summary in Markdown (under 600 words):
# Meeting Summary: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Executive Overview
(2-4 clear sentences summarizing the goal and outcome of the meeting)

## Key Points by Speaker
- **Speaker Name**: Specific points, updates, or ideas they shared

## Decisions & Next Steps
- [ ] **Owner**: Clear next steps or deliverables`;
  } else {
    formatInstructions = `Generate comprehensive, cleanly formatted AI Meeting Notes in Markdown preserving exact speaker attribution (under 900 words):
# AI Meeting Notes: ${safeTitle}
**Date**: ${dateLabel}
**Attendees**: ${attendeesList}

## Executive Overview
(Concise summary of the discussion and primary outcomes)

## Discussion Breakdown (Speaker Highlights)
- **Speaker Name**: Detailed summary of what they said and raised

## Key Decisions
- Explicit alignments or conclusions reached

## Action Items
- [ ] **Owner**: Specific deliverable or follow-up task

## Notable Context & Open Questions
- Any unresolved topics, links, or notes`;
  }
  try {
    const systemPrompt = "You are an expert executive meeting assistant. Produce accurate, concise GitHub-flavored Markdown strictly grounded in the provided meeting transcript and notes.";
    const generated = await generateChunkedAiDocument({
      cacheScope: `meeting-notes:${formatType || "full"}:${safeTitle}:${attendeesList}`,
      sourceText: sourceContent,
      systemPrompt,
      preferredModel: chosenModel,
      temperature: 0.2,
      maxOutputTokens: 1250,
      maxChunks: 6,
      buildChunkPrompt: (chunkText, chunkIndex, totalChunks) => {
        if (totalChunks === 1) {
          return `Transform the following real meeting conversation into clean, accurate, well-structured GitHub-flavored Markdown. Only report facts, topics, quotes, and tasks present in the source content \u2014 attribute points accurately to the named speakers.

Meeting Title: ${safeTitle}
Attendees: ${attendeesList}
${duration ? `Duration: ${duration}` : ""}

"""
${chunkText}
"""

Required Format:
${formatInstructions}

Return ONLY the formatted Markdown document without extra preamble or wrapping code fences.`;
        }
        return `Extract concise structured meeting notes (highlights by speaker, decisions, and checklist action items) from Segment ${chunkIndex + 1} of ${totalChunks} of "${safeTitle}" (Attendees: ${attendeesList}). Only state facts explicitly present in this segment:

"""
${chunkText}
"""

Return crisp Markdown bullet points grouped under:
- Highlights
- Decisions
- Action Items (- [ ] **Owner**: task)`;
      },
      buildSynthesisPrompt: (chunkOutputs) => `Combine these extracted segment notes into one cohesive, deduplicated final Markdown document for "${safeTitle}".

Meeting Title: ${safeTitle}
Attendees: ${attendeesList}
${duration ? `Duration: ${duration}` : ""}

Segment Notes:
${chunkOutputs.map((out, idx) => `--- Segment ${idx + 1} ---
${out}`).join("\n\n")}

Required Format:
${formatInstructions}

Return ONLY the final Markdown document without extra preamble or wrapping code fences.`
    });
    const cleanedText = generated.text.replace(/^```(?:markdown|md)?\s*/i, "").replace(/\s*```$/i, "").trim();
    const actions = extractStructuredActionsFromMarkdown(cleanedText);
    return res.status(200).json({
      status: "success",
      source: generated.provider,
      model: generated.model,
      chunksProcessed: generated.chunksProcessed,
      cached: generated.cached,
      switchedFrom: generated.switchedFrom,
      notes: cleanedText,
      summary: cleanedText,
      result: cleanedText,
      actions
    });
  } catch (err) {
    const code = err?.code;
    const msg = String(err?.message || err || "AI notes temporarily busy");
    if (code === "NO_PROVIDERS") {
      return res.status(200).json({
        status: "paused",
        code: "NO_PROVIDERS",
        retryAfterMs: 3e5,
        message: "AI providers are not configured on this deployment yet."
      });
    }
    const retryAfterMs = Math.max(4e3, Number(err?.retryAfterMs) || (msg.includes("429") ? 3e4 : 12e3));
    console.warn("[api/ai/meeting-notes] Providers cooling or busy:", msg.slice(0, 200));
    return res.status(200).json({
      status: "paused",
      code: code || "ALL_COOLING",
      retryAfterMs,
      message: code === "ALL_COOLING" ? `All AI models are cooling on their global timer (${Math.ceil(retryAfterMs / 1e3)}s left).` : "AI summary is temporarily busy across providers. Please switch models or retry in a few seconds."
    });
  }
}

// api/_ai/status.ts
async function handler3(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    const force = req.query?.refresh === "1" || req.query?.refresh === "true";
    const snapshot = await getGlobalAiStatusSnapshot(force);
    return res.status(200).json(snapshot);
  } catch (err) {
    return res.status(200).json({
      timestampMs: Date.now(),
      providers: {},
      models: [],
      error: String(err?.message || "Status temporarily unavailable")
    });
  }
}

// api/_ai/transcribe.ts
async function handler4(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(200).json({ status: "paused", text: "", retryAfterMs: 3e4 });
  }
  const body = parseRequestBody(req);
  const { audioBase64, mimeType, language, previousContext, customVocabulary } = body;
  if (!audioBase64 || typeof audioBase64 !== "string") {
    return res.status(200).json({ status: "ok", text: "", model: "empty" });
  }
  try {
    const result = await transcribeAudioResilient({
      audioBase64,
      mimeType,
      language,
      previousContext,
      customVocabulary
    });
    return res.status(200).json(result);
  } catch (err) {
    console.warn("[api/ai/transcribe] Unexpected error:", err?.message || err);
    return res.status(200).json({ status: "paused", text: "", retryAfterMs: 15e3 });
  }
}

// api/_ai/workspace-assist.ts
async function handler5(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(200).json({ status: "paused", retryAfterMs: 6e4 });
  }
  const body = parseRequestBody(req);
  const { content, instruction, action, fileName, model, preferredModel } = body;
  const rawContent = typeof content === "string" ? content : "";
  const cleanInstruction = typeof instruction === "string" ? instruction.trim() : "";
  const chosenModel = typeof preferredModel === "string" && preferredModel.trim() ? preferredModel.trim() : typeof model === "string" && model.trim() ? model.trim() : "auto";
  if (rawContent.startsWith("data:")) {
    return res.status(200).json({ status: "paused", retryAfterMs: 5e3 });
  }
  if (!rawContent.trim() && !cleanInstruction) {
    return res.status(200).json({ status: "paused", retryAfterMs: 5e3 });
  }
  try {
    let taskPrompt = "";
    switch (action) {
      case "improve":
        taskPrompt = "Improve the clarity, precision, and professional tone of this text. Keep the core meaning intact while making it clean, succinct, and natural:";
        break;
      case "fix":
        taskPrompt = "Fix all grammar, spelling, punctuation, and syntax errors in this text while preserving the original structure:";
        break;
      case "summarize":
        taskPrompt = "Summarize the key points in this document concisely using structured bullet points:";
        break;
      case "format":
        taskPrompt = "Clean up and format this content neatly with clean headers, bullet points, or code blocks where appropriate:";
        break;
      default:
        taskPrompt = cleanInstruction ? `Perform the following editing or writing task: ${cleanInstruction}` : "Improve and polish this text:";
    }
    const safeFile = String(fileName || "document.txt").slice(0, 120);
    const systemPrompt = "You are a precise technical and executive writing assistant.";
    if (!rawContent.trim()) {
      const prompt = `${taskPrompt}
File: ${safeFile}

Return ONLY the generated document content without introductory greetings or meta-commentary.`;
      const generated2 = await generateRoundRobinText({
        systemPrompt,
        prompt,
        preferredModel: chosenModel,
        temperature: 0.2,
        maxTokens: 1250
      });
      return res.status(200).json({
        status: "success",
        source: generated2.provider,
        model: generated2.model,
        chunksProcessed: 1,
        cached: false,
        switchedFrom: generated2.switchedFrom,
        result: generated2.text
      });
    }
    const clippedContent = rawContent.slice(0, 26e3);
    const generated = await generateChunkedAiDocument({
      cacheScope: `workspace-assist:${action || "custom"}:${cleanInstruction}:${safeFile}`,
      sourceText: clippedContent,
      systemPrompt,
      preferredModel: chosenModel,
      temperature: 0.2,
      maxOutputTokens: 1250,
      maxChunks: 6,
      buildChunkPrompt: (chunkText, chunkIndex, totalChunks) => `${taskPrompt}
File: ${safeFile}${totalChunks > 1 ? ` (Part ${chunkIndex + 1} of ${totalChunks})` : ""}

Content to process:
\`\`\`
${chunkText}
\`\`\`

Return ONLY the processed text replacement without introductory greetings or meta-commentary.`,
      ...action === "summarize" ? {
        buildSynthesisPrompt: (chunkOutputs) => `Combine these section summaries of "${safeFile}" into one concise, well-structured summary using clean bullet points:

${chunkOutputs.map((out, idx) => `--- Part ${idx + 1} ---
${out}`).join("\n\n")}

Return ONLY the final bulleted summary without meta-commentary.`
      } : {
        joinChunksDirectly: (chunkOutputs) => chunkOutputs.join("\n\n")
      }
    });
    return res.status(200).json({
      status: "success",
      source: generated.provider,
      model: generated.model,
      chunksProcessed: generated.chunksProcessed,
      cached: generated.cached,
      switchedFrom: generated.switchedFrom,
      result: generated.text
    });
  } catch (err) {
    const code = err?.code;
    const msg = String(err?.message || err || "Workspace assist paused");
    console.warn("[api/ai/workspace-assist] Providers paused:", msg.slice(0, 200));
    const retryAfterMs = code === "NO_PROVIDERS" ? 3e5 : Math.max(4e3, Number(err?.retryAfterMs) || (msg.includes("429") ? 3e4 : 12e3));
    return res.status(200).json({
      status: "paused",
      code: code || "ALL_COOLING",
      retryAfterMs,
      message: code === "ALL_COOLING" ? `Models are cooling on their global timer (${Math.ceil(retryAfterMs / 1e3)}s left).` : "Writing assist is temporarily busy. Switch models or try again in a few seconds."
    });
  }
}

// api/ai.ts
var config = {
  maxDuration: 60
};
function resolveAction(req) {
  const qAction = req?.query?.action;
  if (typeof qAction === "string" && qAction.trim()) {
    return qAction.trim().toLowerCase();
  }
  const rawReqUrl = String(req?.url || "");
  try {
    const parsed = new URL(rawReqUrl, "http://localhost");
    const urlAction = parsed.searchParams.get("action");
    if (urlAction && urlAction.trim()) {
      return urlAction.trim().toLowerCase();
    }
    const match = parsed.pathname.match(/\/api\/ai\/([^/?#]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1]).trim().toLowerCase();
    }
  } catch {
    const rawUrl = rawReqUrl.split("?")[0];
    const match = rawUrl.match(/\/api\/ai\/([^/?#]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1]).trim().toLowerCase();
    }
  }
  return "";
}
function ensureResponseHelpers(res) {
  if (!res || typeof res.status === "function") return res;
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  if (typeof res.json !== "function") {
    res.json = (payload) => {
      if (!res.headersSent) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      res.end(JSON.stringify(payload));
      return res;
    };
  }
  if (typeof res.send !== "function") {
    res.send = (payload) => {
      if (typeof payload === "object" && payload !== null && !Buffer.isBuffer(payload)) {
        return res.json(payload);
      }
      res.end(payload ?? "");
      return res;
    };
  }
  return res;
}
async function handler6(req, res) {
  ensureResponseHelpers(res);
  const action = resolveAction(req);
  try {
    switch (action) {
      case "analyze-feed":
        return await handler(req, res);
      case "meeting-notes":
        return await handler2(req, res);
      case "workspace-assist":
        return await handler5(req, res);
      case "transcribe":
        return await handler4(req, res);
      case "status":
        return await handler3(req, res);
      default:
        return res.status(404).json({ error: `Unknown AI action: ${action || "none"}` });
    }
  } catch (err) {
    console.error(`[api/ai] unhandled error for action="${action}":`, err);
    if (!res.headersSent) {
      return res.status(500).json({ error: "AI endpoint error" });
    }
  }
}
export {
  config,
  handler6 as default
};
