import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';

export type TextProviderId = 'groq' | 'mistral' | 'nvidia' | 'gemini';
export type AiModelStatusKind = 'ready' | 'cooldown' | 'exhausted' | 'unconfigured';

export interface AiModelMeta {
  id: string;
  provider: TextProviderId | 'auto';
  modelId: string;
  label: string;
  providerLabel: string;
  description: string;
  tierNote: string;
}

export interface LiveProviderSnapshot {
  id: TextProviderId;
  configured: boolean;
  cooldownUntilMs: number;
  exhaustedUntilMs: number;
  rpmWindowStartMs: number;
  rpmCount: number;
  rpmLimit: number;
  statusReason?: string;
}

export interface LiveAiModelState extends AiModelMeta {
  status: AiModelStatusKind;
  remainingMs: number;
  remainingLabel: string;
  disabled: boolean;
  reason?: string;
}

const STORAGE_KEY = 'forum_ai_selected_model';
const MODEL_CHANGE_EVENT = 'forum:ai-model-changed';

export const CLIENT_AI_MODELS: AiModelMeta[] = [
  {
    id: 'auto',
    provider: 'auto',
    modelId: 'auto',
    label: 'Auto (Smart Backup)',
    providerLabel: 'All Providers',
    description: 'Rotates across ready models and skips cooling or out-of-quota providers',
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
    description: 'Balanced writing and large monthly token pool',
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
    description: 'Deep synthesis and structured Markdown notes',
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

const DEFAULT_RPM_LIMITS: Record<TextProviderId, number> = {
  groq: 18,
  mistral: 24,
  nvidia: 24,
  gemini: 10,
};

const TEXT_PROVIDERS: TextProviderId[] = ['groq', 'mistral', 'nvidia', 'gemini'];

export function formatRemainingDuration(ms: number): string {
  if (ms <= 0) return '';
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 && mins < 5 ? `${mins}m ${secs}s` : `${mins}m`;
  const hrs = Math.ceil(mins / 60);
  return `${hrs}h`;
}

function getInitialSelectedModel(): string {
  if (typeof window === 'undefined') return 'auto';
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && CLIENT_AI_MODELS.some((m) => m.id === saved)) {
      return saved;
    }
  } catch {}
  return 'auto';
}

function createInitialProviderMap(): Record<TextProviderId, LiveProviderSnapshot> {
  return {
    groq: { id: 'groq', configured: true, cooldownUntilMs: 0, exhaustedUntilMs: 0, rpmWindowStartMs: 0, rpmCount: 0, rpmLimit: 18 },
    mistral: { id: 'mistral', configured: true, cooldownUntilMs: 0, exhaustedUntilMs: 0, rpmWindowStartMs: 0, rpmCount: 0, rpmLimit: 24 },
    nvidia: { id: 'nvidia', configured: true, cooldownUntilMs: 0, exhaustedUntilMs: 0, rpmWindowStartMs: 0, rpmCount: 0, rpmLimit: 24 },
    gemini: { id: 'gemini', configured: true, cooldownUntilMs: 0, exhaustedUntilMs: 0, rpmWindowStartMs: 0, rpmCount: 0, rpmLimit: 10 },
  };
}

export function useAiModels() {
  const [selectedModel, setSelectedModelState] = useState<string>(getInitialSelectedModel);
  const [providers, setProviders] = useState<Record<TextProviderId, LiveProviderSnapshot>>(createInitialProviderMap);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [statusLoaded, setStatusLoaded] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setSelectedModel = useCallback((modelId: string) => {
    const valid = CLIENT_AI_MODELS.some((m) => m.id === modelId) ? modelId : 'auto';
    setSelectedModelState(valid);
    try {
      localStorage.setItem(STORAGE_KEY, valid);
      window.dispatchEvent(new CustomEvent(MODEL_CHANGE_EVENT, { detail: valid }));
    } catch {}
  }, []);

  useEffect(() => {
    const onSyncModel = (ev: Event) => {
      const next = (ev as CustomEvent<string>).detail;
      if (typeof next === 'string' && CLIENT_AI_MODELS.some((m) => m.id === next)) {
        setSelectedModelState(next);
      }
    };
    window.addEventListener(MODEL_CHANGE_EVENT, onSyncModel);
    return () => window.removeEventListener(MODEL_CHANGE_EVENT, onSyncModel);
  }, []);

  const refreshStatus = useCallback(async (force = false) => {
    try {
      const resp = await fetch(`/api/ai/status${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
      if (!resp.ok || !mountedRef.current) return;
      const data = await resp.json().catch(() => null);
      if (!data?.providers || !mountedRef.current) return;

      setProviders((prev) => {
        const next = { ...prev };
        for (const pid of TEXT_PROVIDERS) {
          const remote = data.providers[pid];
          if (!remote) continue;
          next[pid] = {
            id: pid,
            configured: Boolean(remote.configured),
            cooldownUntilMs: Math.max(prev[pid].cooldownUntilMs || 0, Number(remote.cooldownUntilMs || 0)),
            exhaustedUntilMs: Math.max(prev[pid].exhaustedUntilMs || 0, Number(remote.exhaustedUntilMs || 0)),
            rpmWindowStartMs: Number(remote.rpmWindowStartMs || 0),
            rpmCount: Number(remote.rpmCount || 0),
            rpmLimit: Number(remote.rpmLimit || DEFAULT_RPM_LIMITS[pid]),
            statusReason: typeof remote.statusReason === 'string' ? remote.statusReason : prev[pid].statusReason,
          };
        }
        return next;
      });
      setNowMs(Date.now());
      setStatusLoaded(true);
    } catch {
      // Non-fatal: keep existing snapshot
    }
  }, []);

  useEffect(() => {
    void refreshStatus(false);
  }, [refreshStatus]);

  // Real-time global cooldown listener from Firestore (/aiQuota)
  useEffect(() => {
    let unsub: (() => void) | undefined;
    try {
      unsub = onSnapshot(
        collection(db, 'aiQuota'),
        (snap) => {
          if (!mountedRef.current) return;
          setProviders((prev) => {
            const next = { ...prev };
            let changed = false;
            snap.forEach((docSnap) => {
              const pid = docSnap.id as TextProviderId;
              if (!TEXT_PROVIDERS.includes(pid)) return;
              const d = docSnap.data() || {};
              changed = true;
              const windowStart = Number(d.rpmWindowStartMs || 0);
              const rpmCount = Number(d.rpmCount || 0);
              const rpmBlockedUntil =
                windowStart > 0 && Date.now() - windowStart < 60_000 && rpmCount >= (prev[pid].rpmLimit || DEFAULT_RPM_LIMITS[pid])
                  ? windowStart + 60_000
                  : 0;

              next[pid] = {
                ...prev[pid],
                id: pid,
                cooldownUntilMs: Math.max(Number(d.cooldownUntilMs || 0), rpmBlockedUntil),
                exhaustedUntilMs: Number(d.exhaustedUntilMs || 0),
                rpmWindowStartMs: windowStart,
                rpmCount,
                statusReason: typeof d.statusReason === 'string' ? d.statusReason : undefined,
              };
            });
            return changed ? next : prev;
          });
          setNowMs(Date.now());
        },
        (err) => {
          console.warn('[useAiModels] Firestore quota listener fallback:', err?.message || err);
        }
      );
    } catch {
      // Safe fallback to /api/ai/status polling on action
    }
    return () => {
      if (unsub) unsub();
    };
  }, []);

  // Only tick every 1s while at least one configured provider has an active timer
  const hasActiveTimers = useMemo(() => {
    return TEXT_PROVIDERS.some((pid) => {
      const p = providers[pid];
      if (!p.configured) return false;
      return (p.cooldownUntilMs || 0) > nowMs || (p.exhaustedUntilMs || 0) > nowMs;
    });
  }, [providers, nowMs]);

  useEffect(() => {
    if (!hasActiveTimers) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [hasActiveTimers]);

  const models = useMemo<LiveAiModelState[]>(() => {
    const providerComputed: Record<TextProviderId, { status: AiModelStatusKind; remainingMs: number; reason?: string }> = {
      groq: { status: 'ready', remainingMs: 0 },
      mistral: { status: 'ready', remainingMs: 0 },
      nvidia: { status: 'ready', remainingMs: 0 },
      gemini: { status: 'ready', remainingMs: 0 },
    };

    for (const pid of TEXT_PROVIDERS) {
      const p = providers[pid];
      if (!p.configured) {
        providerComputed[pid] = { status: 'unconfigured', remainingMs: 0, reason: 'Key not configured' };
      } else if ((p.exhaustedUntilMs || 0) > nowMs) {
        providerComputed[pid] = {
          status: 'exhausted',
          remainingMs: p.exhaustedUntilMs - nowMs,
          reason: p.statusReason || 'Free quota reached',
        };
      } else if ((p.cooldownUntilMs || 0) > nowMs) {
        providerComputed[pid] = {
          status: 'cooldown',
          remainingMs: p.cooldownUntilMs - nowMs,
          reason: p.statusReason || 'Global timer',
        };
      } else {
        providerComputed[pid] = { status: 'ready', remainingMs: 0 };
      }
    }

    const configuredProviders = TEXT_PROVIDERS.filter((pid) => providerComputed[pid].status !== 'unconfigured');
    const readyProviders = configuredProviders.filter((pid) => providerComputed[pid].status === 'ready');

    return CLIENT_AI_MODELS.map((meta) => {
      if (meta.provider === 'auto') {
        if (configuredProviders.length === 0) {
          return {
            ...meta,
            status: 'unconfigured',
            remainingMs: 0,
            remainingLabel: 'No Key',
            disabled: true,
            reason: 'No AI providers configured',
          };
        }
        if (readyProviders.length > 0) {
          return {
            ...meta,
            status: 'ready',
            remainingMs: 0,
            remainingLabel: `${readyProviders.length}/${configuredProviders.length} ready`,
            disabled: false,
          };
        }
        const earliestPid = configuredProviders.sort(
          (a, b) => providerComputed[a].remainingMs - providerComputed[b].remainingMs
        )[0];
        const earliest = providerComputed[earliestPid];
        return {
          ...meta,
          status: earliest.status,
          remainingMs: earliest.remainingMs,
          remainingLabel: formatRemainingDuration(earliest.remainingMs),
          disabled: true,
          reason: earliest.reason,
        };
      }

      const st = providerComputed[meta.provider];
      return {
        ...meta,
        status: st.status,
        remainingMs: st.remainingMs,
        remainingLabel:
          st.status === 'unconfigured'
            ? 'No Key'
            : st.remainingMs > 0
              ? formatRemainingDuration(st.remainingMs)
              : 'Ready',
        disabled: st.status !== 'ready',
        reason: st.reason,
      };
    });
  }, [providers, nowMs]);

  const activeModel = useMemo(
    () => models.find((m) => m.id === selectedModel) || models[0],
    [models, selectedModel]
  );

  const readyCount = useMemo(
    () => TEXT_PROVIDERS.filter((pid) => providers[pid].configured && (providers[pid].cooldownUntilMs || 0) <= nowMs && (providers[pid].exhaustedUntilMs || 0) <= nowMs).length,
    [providers, nowMs]
  );

  const configuredCount = useMemo(
    () => TEXT_PROVIDERS.filter((pid) => providers[pid].configured).length,
    [providers]
  );

  return {
    selectedModel,
    setSelectedModel,
    models,
    activeModel,
    readyCount,
    configuredCount,
    statusLoaded,
    refreshStatus,
  };
}
