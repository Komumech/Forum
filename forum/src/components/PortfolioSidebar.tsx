import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  X,
  Pencil,
  Globe,
  Github,
  Linkedin,
  Instagram,
  Youtube,
  ArrowUpRight,
  ImagePlus,
  Trash2,
  Check,
  Loader2,
  Paperclip
} from 'lucide-react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  MeetingProfileTarget,
  UserPortfolio,
  UserSocialLinks,
  loadLocalPortfolio,
  saveLocalPortfolio,
  normalizeSocialUrl,
} from '../types/portfolio';
import { compressImageFile } from '../utils/imageCompress';
import FocusTagsInput from './FocusTagsInput';

interface PortfolioSidebarProps {
  target: MeetingProfileTarget;
  currentUserId?: string;
  onClose: () => void;
  onBack?: () => void;
  onSendFile?: (identity: string) => void;
  onPortfolioSaved?: (portfolio: UserPortfolio) => void;
  refreshNonce?: number;
}

const EMPTY_SOCIALS: UserSocialLinks = {
  website: '',
  x: '',
  github: '',
  linkedin: '',
  instagram: '',
  youtube: '',
};

const SOCIAL_FIELDS: Array<{
  key: keyof UserSocialLinks;
  label: string;
  placeholder: string;
  icon: React.ReactNode;
}> = [
  { key: 'website', label: 'Website', placeholder: 'yourdomain.com', icon: <Globe size={15} /> },
  {
    key: 'x',
    label: 'X',
    placeholder: '@handle or x.com/handle',
    icon: (
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    ),
  },
  { key: 'github', label: 'GitHub', placeholder: 'username', icon: <Github size={15} /> },
  { key: 'linkedin', label: 'LinkedIn', placeholder: 'linkedin.com/in/username', icon: <Linkedin size={15} /> },
  { key: 'instagram', label: 'Instagram', placeholder: '@username', icon: <Instagram size={15} /> },
  { key: 'youtube', label: 'YouTube', placeholder: '@channel', icon: <Youtube size={15} /> },
];

export default function PortfolioSidebar({
  target,
  currentUserId,
  onClose,
  onBack,
  onSendFile,
  onPortfolioSaved,
  refreshNonce = 0,
}: PortfolioSidebarProps) {
  const effectiveUid = target.uid || (target.isLocal ? currentUserId : undefined);
  const targetKey = `${effectiveUid || ''}|${target.identity}|${target.isLocal ? '1' : '0'}`;

  const [portfolio, setPortfolio] = useState<UserPortfolio | null>(() => {
    if (target.isLocal) {
      return target.inlinePortfolio || loadLocalPortfolio() || null;
    }
    return target.inlinePortfolio || null;
  });
  const [loading, setLoading] = useState<boolean>(!!(target.uid || (target.isLocal && currentUserId)));
  const [isEditing, setIsEditing] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Draft form state
  const [headlineDraft, setHeadlineDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [whatIDoDraft, setWhatIDoDraft] = useState<string[]>([]);
  const [bannerDraft, setBannerDraft] = useState('');
  const [socialsDraft, setSocialsDraft] = useState<UserSocialLinks>(EMPTY_SOCIALS);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const isEditingRef = useRef(isEditing);
  isEditingRef.current = isEditing;
  const dirtyRef = useRef(false);
  const lastLocalSaveAtRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevTargetKeyRef = useRef<string>('');
  const onPortfolioSavedRef = useRef(onPortfolioSaved);
  onPortfolioSavedRef.current = onPortfolioSaved;
  const effectiveUidRef = useRef(effectiveUid);
  effectiveUidRef.current = effectiveUid;
  const isLocalRef = useRef(target.isLocal);
  isLocalRef.current = target.isLocal;

  const draftSnapshotRef = useRef({
    headline: '',
    bio: '',
    whatIDo: [] as string[],
    bannerImage: '',
    socials: EMPTY_SOCIALS,
  });
  draftSnapshotRef.current = {
    headline: headlineDraft,
    bio: bioDraft,
    whatIDo: whatIDoDraft,
    bannerImage: bannerDraft,
    socials: socialsDraft,
  };

  const buildCleanedPortfolio = useCallback(
    (source: typeof draftSnapshotRef.current): UserPortfolio => {
      const cleanedSocials: UserSocialLinks = {};
      (Object.keys(EMPTY_SOCIALS) as Array<keyof UserSocialLinks>).forEach((key) => {
        const val = (source.socials?.[key] || '').trim();
        if (val) cleanedSocials[key] = val;
      });
      return {
        headline: (source.headline || '').trim(),
        bio: (source.bio || '').trim(),
        whatIDo: Array.isArray(source.whatIDo)
          ? source.whatIDo.map((s) => s.trim()).filter(Boolean).slice(0, 8)
          : [],
        bannerImage: source.bannerImage || '',
        socials: cleanedSocials,
        updatedAt: Date.now(),
      };
    },
    []
  );

  const persistDraftNow = useCallback(
    async (overrideSource?: typeof draftSnapshotRef.current) => {
      if (!isLocalRef.current) return;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const nextPortfolio = buildCleanedPortfolio(overrideSource || draftSnapshotRef.current);
      dirtyRef.current = false;
      lastLocalSaveAtRef.current = nextPortfolio.updatedAt || Date.now();
      setSaveState('saving');
      setUploadError(null);

      try {
        saveLocalPortfolio(nextPortfolio);
        setPortfolio(nextPortfolio);
        onPortfolioSavedRef.current?.(nextPortfolio);

        const uid = effectiveUidRef.current;
        if (uid) {
          await setDoc(
            doc(db, 'userProfiles', uid),
            {
              portfolio: nextPortfolio,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        }

        setSaveState('saved');
        if (savedBadgeTimerRef.current) clearTimeout(savedBadgeTimerRef.current);
        savedBadgeTimerRef.current = setTimeout(() => {
          setSaveState((prev) => (prev === 'saved' ? 'idle' : prev));
        }, 2200);
      } catch (err) {
        console.error('[PortfolioSidebar] Save failed:', err);
        setSaveState('error');
        setUploadError('Saved locally on this device, but cloud sync hit an error.');
      }
    },
    [buildCleanedPortfolio]
  );

  const scheduleAutoSave = useCallback(() => {
    dirtyRef.current = true;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      void persistDraftNow();
    }, 550);
  }, [persistDraftNow]);

  // Reset editing state ONLY when switching between different people/targets
  useEffect(() => {
    if (prevTargetKeyRef.current !== targetKey) {
      if (prevTargetKeyRef.current && dirtyRef.current) {
        void persistDraftNow();
      }
      prevTargetKeyRef.current = targetKey;
      setIsEditing(false);
      isEditingRef.current = false;
      dirtyRef.current = false;
      setSaveState('idle');
      setUploadError(null);
    }
  }, [targetKey, persistDraftNow]);

  // Subscribe to Firestore profile without clobbering active user edits
  useEffect(() => {
    if (effectiveUid) {
      setLoading((prev) => prev && !portfolio);
      const unsub = onSnapshot(
        doc(db, 'userProfiles', effectiveUid),
        (snap) => {
          const data = snap.exists() ? snap.data() : undefined;
          const remotePortfolio =
            data?.portfolio && typeof data.portfolio === 'object'
              ? (data.portfolio as UserPortfolio)
              : null;

          if (target.isLocal && (isEditingRef.current || dirtyRef.current)) {
            setLoading(false);
            return;
          }

          if (remotePortfolio) {
            const remoteUpdatedAt = typeof remotePortfolio.updatedAt === 'number' ? remotePortfolio.updatedAt : 0;
            const localSavedAt = lastLocalSaveAtRef.current;
            if (target.isLocal && localSavedAt > 0 && remoteUpdatedAt < localSavedAt) {
              setLoading(false);
              return;
            }
            setPortfolio(remotePortfolio);
            if (target.isLocal) saveLocalPortfolio(remotePortfolio);
          } else if (target.isLocal) {
            setPortfolio((prev) => prev || loadLocalPortfolio() || target.inlinePortfolio || null);
          } else {
            setPortfolio(target.inlinePortfolio || null);
          }
          setLoading(false);
        },
        () => {
          if (target.isLocal) {
            setPortfolio((prev) => prev || loadLocalPortfolio() || target.inlinePortfolio || null);
          } else {
            setPortfolio(target.inlinePortfolio || null);
          }
          setLoading(false);
        }
      );
      return () => unsub();
    }

    if (target.isLocal) {
      if (!isEditingRef.current && !dirtyRef.current) {
        setPortfolio((prev) => loadLocalPortfolio() || target.inlinePortfolio || prev || null);
      }
    } else {
      setPortfolio(target.inlinePortfolio || null);
    }
    setLoading(false);
  }, [effectiveUid, target.identity, target.isLocal, refreshNonce]);

  // Sync non-local inlinePortfolio prop updates safely
  useEffect(() => {
    if (!target.isLocal && target.inlinePortfolio) {
      setPortfolio(target.inlinePortfolio);
    }
  }, [target.isLocal, target.inlinePortfolio]);

  // Flush any pending unsaved edits when closing/unmounting
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (savedBadgeTimerRef.current) {
        clearTimeout(savedBadgeTimerRef.current);
        savedBadgeTimerRef.current = null;
      }
      if (dirtyRef.current && isLocalRef.current) {
        void persistDraftNow();
      }
    };
  }, [persistDraftNow]);

  const startEditing = () => {
    const source = portfolio || (target.isLocal ? loadLocalPortfolio() : null);
    setHeadlineDraft(source?.headline || '');
    setBioDraft(source?.bio || '');
    setWhatIDoDraft(Array.isArray(source?.whatIDo) ? source.whatIDo : []);
    setBannerDraft(source?.bannerImage || '');
    setSocialsDraft({
      website: source?.socials?.website || '',
      x: source?.socials?.x || '',
      github: source?.socials?.github || '',
      linkedin: source?.socials?.linkedin || '',
      instagram: source?.socials?.instagram || '',
      youtube: source?.socials?.youtube || '',
    });
    dirtyRef.current = false;
    setUploadError(null);
    setSaveState('idle');
    setIsEditing(true);
    isEditingRef.current = true;
  };

  const handleDoneEditing = async () => {
    if (dirtyRef.current) {
      await persistDraftNow();
    }
    setIsEditing(false);
    isEditingRef.current = false;
  };

  const handleBannerChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    try {
      const compressed = await compressImageFile(file, 1080, 0.8);
      setBannerDraft(compressed);
      const nextDraft = { ...draftSnapshotRef.current, bannerImage: compressed };
      draftSnapshotRef.current = nextDraft;
      await persistDraftNow(nextDraft);
    } catch {
      setUploadError('Could not load that image. Try a JPG or PNG file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleRemoveBanner = async () => {
    setBannerDraft('');
    const nextDraft = { ...draftSnapshotRef.current, bannerImage: '' };
    draftSnapshotRef.current = nextDraft;
    await persistDraftNow(nextDraft);
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistDraftNow();
    setIsEditing(false);
    isEditingRef.current = false;
  };

  const activeBanner = isEditing ? bannerDraft : portfolio?.bannerImage;
  const activeSocialEntries = SOCIAL_FIELDS.map((field) => {
    const raw = portfolio?.socials?.[field.key]?.trim();
    if (!raw) return null;
    return {
      ...field,
      raw,
      href: normalizeSocialUrl(field.key, raw),
    };
  }).filter(Boolean) as Array<{
    key: keyof UserSocialLinks;
    label: string;
    icon: React.ReactNode;
    raw: string;
    href: string;
  }>;

  const hasContent = Boolean(
    portfolio?.bannerImage ||
      portfolio?.headline?.trim() ||
      portfolio?.bio?.trim() ||
      (portfolio?.whatIDo && portfolio.whatIDo.length > 0) ||
      activeSocialEntries.length > 0
  );

  return (
    <div className="h-full w-full flex flex-col bg-white overflow-y-auto custom-scroll">
      {/* Flush Edge-to-Edge Banner (Zero top, left, or right padding) */}
      <div className="relative w-full aspect-[16/6.5] min-h-[144px] bg-stone-100 shrink-0 overflow-hidden border-b border-neutral-200/70">
        {activeBanner ? (
          <img
            src={activeBanner}
            alt={`${target.displayName} banner`}
            className="w-full h-full object-cover block"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-stone-100 via-stone-50 to-emerald-50/40" />
        )}

        {/* Top Floating Controls Overlaid Flush on Banner */}
        <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
          <div className="flex items-center gap-1.5 pointer-events-auto">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="w-8 h-8 rounded-xl bg-white/90 hover:bg-white text-slate-800 border border-neutral-200/80 backdrop-blur-md shadow-xs flex items-center justify-center transition-colors cursor-pointer"
                title="Back"
              >
                <ChevronLeft size={17} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 pointer-events-auto">
            {isEditing && (
              <>
                <input
                  ref={bannerInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleBannerChange}
                />
                <button
                  type="button"
                  onClick={() => bannerInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-xl bg-white/90 hover:bg-white text-slate-800 border border-neutral-200/80 backdrop-blur-md shadow-xs text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ImagePlus size={13} />
                  <span>{bannerDraft ? 'Change Banner' : 'Add Banner'}</span>
                </button>
                {bannerDraft && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveBanner()}
                    className="w-8 h-8 rounded-xl bg-white/90 hover:bg-white text-rose-600 border border-neutral-200/80 backdrop-blur-md shadow-xs flex items-center justify-center transition-colors cursor-pointer"
                    title="Remove banner"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </>
            )}

            {target.isLocal && !isEditing && (
              <button
                type="button"
                onClick={startEditing}
                className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-xl bg-white/90 hover:bg-white text-slate-800 border border-neutral-200/80 backdrop-blur-md shadow-xs text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <Pencil size={12} />
                <span>{hasContent ? 'Edit' : 'Set up'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (dirtyRef.current) void persistDraftNow();
                onClose();
              }}
              className="w-8 h-8 rounded-xl bg-white/90 hover:bg-white text-slate-700 border border-neutral-200/80 backdrop-blur-md shadow-xs flex items-center justify-center transition-colors cursor-pointer"
              title="Close profile"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* Avatar Anchor Overlapping Banner Bottom Left */}
      <div className="px-6 flex items-end justify-between gap-3 -mt-8 relative z-10">
        <div className="w-16 h-16 rounded-2xl border-2 border-white bg-stone-100 shadow-sm overflow-hidden shrink-0 flex items-center justify-center">
          {target.avatarUrl ? (
            <img
              src={target.avatarUrl}
              alt={target.displayName}
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="text-xl font-medium text-slate-700">
              {target.displayName.charAt(0).toUpperCase()}
            </span>
          )}
        </div>

        <div className="pb-1 flex items-center gap-2">
          {saveState === 'saving' && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 whitespace-nowrap">
              <Loader2 size={12} className="animate-spin" />
              <span>Saving…</span>
            </span>
          )}
          {saveState === 'saved' && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
              <Check size={13} />
              <span>Saved</span>
            </span>
          )}
          {!target.isLocal && onSendFile && (
            <button
              type="button"
              onClick={() => onSendFile(target.identity)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-stone-50 border border-neutral-200 hover:border-slate-400 text-xs font-medium text-slate-700 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Paperclip size={13} />
              <span>Send file</span>
            </button>
          )}
        </div>
      </div>

      {/* Identity Header */}
      <div className="px-6 pt-3 pb-5 border-b border-neutral-200/60">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="text-xl font-medium tracking-tight text-slate-900 truncate">
            {target.displayName}
          </h2>
          {target.isLocal && (
            <span className="text-xs text-slate-400 shrink-0">You</span>
          )}
          {target.isHostRole && (
            <span className="text-xs font-medium text-emerald-700 shrink-0">· Host</span>
          )}
          {!target.isHostRole && target.isCoHostRole && (
            <span className="text-xs font-medium text-slate-500 shrink-0">· Co-host</span>
          )}
        </div>

        {!isEditing && portfolio?.headline?.trim() && (
          <p className="text-sm text-slate-700 font-medium mt-1 leading-snug">
            {portfolio.headline.trim()}
          </p>
        )}
      </div>

      {/* Main Content or Edit Form */}
      <div className="px-6 py-6 flex-1">
        {loading ? (
          <div className="space-y-4 py-2">
            <div className="h-3.5 w-2/3 bg-stone-100 rounded-md" />
            <div className="h-3 w-full bg-stone-100 rounded-md" />
            <div className="h-3 w-5/6 bg-stone-100 rounded-md" />
          </div>
        ) : isEditing ? (
          <form onSubmit={handleSaveSubmit} className="space-y-5">
            {uploadError && (
              <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200/70 rounded-xl px-3.5 py-2.5">
                {uploadError}
              </p>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                What you do
              </label>
              <input
                type="text"
                maxLength={80}
                value={headlineDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setHeadlineDraft(val);
                  draftSnapshotRef.current = { ...draftSnapshotRef.current, headline: val };
                  scheduleAutoSave();
                }}
                placeholder="e.g. Product Designer · Independent Studio"
                className="w-full py-2.5 px-3.5 bg-white border border-neutral-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                About
              </label>
              <textarea
                rows={4}
                maxLength={500}
                value={bioDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setBioDraft(val);
                  draftSnapshotRef.current = { ...draftSnapshotRef.current, bio: val };
                  scheduleAutoSave();
                }}
                placeholder="Share a short intro, what you are working on, or how people can collaborate with you."
                className="w-full py-2.5 px-3.5 bg-white border border-neutral-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50 resize-none leading-relaxed"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                Focus areas
              </label>
              <FocusTagsInput
                tags={whatIDoDraft}
                onChange={(nextTags) => {
                  setWhatIDoDraft(nextTags);
                  const nextDraft = { ...draftSnapshotRef.current, whatIDo: nextTags };
                  draftSnapshotRef.current = nextDraft;
                  void persistDraftNow(nextDraft);
                }}
                placeholder="Type an area and press comma..."
              />
            </div>

            <div className="space-y-2.5 pt-2 border-t border-neutral-200/60">
              <p className="text-xs font-medium text-slate-700">Social links</p>
              <div className="space-y-2">
                {SOCIAL_FIELDS.map((field) => (
                  <div key={field.key} className="flex items-center gap-2.5">
                    <div className="w-8 h-9 rounded-xl bg-stone-50 border border-neutral-200/80 flex items-center justify-center text-slate-500 shrink-0">
                      {field.icon}
                    </div>
                    <input
                      type="text"
                      value={socialsDraft[field.key] || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const nextSocials = { ...socialsDraft, [field.key]: val };
                        setSocialsDraft(nextSocials);
                        draftSnapshotRef.current = { ...draftSnapshotRef.current, socials: nextSocials };
                        scheduleAutoSave();
                      }}
                      placeholder={field.placeholder}
                      className="flex-1 min-w-0 py-2 px-3 bg-white border border-neutral-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-neutral-200/60 flex items-center justify-between gap-2.5">
              <span className="text-[11px] text-slate-400 whitespace-nowrap">
                {saveState === 'saving'
                  ? 'Saving changes…'
                  : saveState === 'saved'
                    ? 'Changes auto-saved'
                    : 'Auto-saves as you type'}
              </span>
              <button
                type="button"
                onClick={() => void handleDoneEditing()}
                disabled={saveState === 'saving'}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <span>Done</span>
              </button>
            </div>
          </form>
        ) : !hasContent ? (
          <div className="py-8 space-y-4">
            <p className="text-sm text-slate-500 leading-relaxed">
              {target.isLocal
                ? 'Add a banner image, a quick note on what you do, and your links so people in the meeting can get to know your work.'
                : `${target.displayName} hasn't added meeting portfolio details yet.`}
            </p>
            {target.isLocal && (
              <button
                type="button"
                onClick={startEditing}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <Pencil size={13} />
                <span>Set up my portfolio</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-7">
            {portfolio?.bio?.trim() && (
              <section className="space-y-2">
                <h3 className="text-xs font-medium uppercase tracking-wider text-slate-400">
                  About
                </h3>
                <p className="text-sm leading-relaxed text-slate-600 whitespace-pre-line">
                  {portfolio.bio.trim()}
                </p>
              </section>
            )}

            {portfolio?.whatIDo && portfolio.whatIDo.length > 0 && (
              <section className="space-y-2.5 pt-5 border-t border-neutral-200/60">
                <h3 className="text-xs font-medium uppercase tracking-wider text-slate-400">
                  What I do
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {portfolio.whatIDo.map((item, idx) => (
                    <span
                      key={`${item}-${idx}`}
                      className="inline-flex items-center px-2.5 py-1 rounded-full bg-stone-100 border border-neutral-200/70 text-xs font-medium text-slate-700 whitespace-nowrap"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {activeSocialEntries.length > 0 && (
              <section className="space-y-2 pt-5 border-t border-neutral-200/60">
                <h3 className="text-xs font-medium uppercase tracking-wider text-slate-400 pb-1">
                  Links
                </h3>
                <div className="divide-y divide-neutral-200/60 border border-neutral-200/70 rounded-2xl bg-white overflow-hidden">
                  {activeSocialEntries.map((item) => (
                    <a
                      key={item.key}
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-stone-50/80 transition-colors group"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-slate-500 group-hover:text-emerald-700 transition-colors shrink-0">
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <span className="text-xs font-medium text-slate-900 block">
                            {item.label}
                          </span>
                          <span className="text-xs text-slate-500 block truncate">
                            {item.raw.replace(/^https?:\/\//i, '')}
                          </span>
                        </div>
                      </div>
                      <ArrowUpRight
                        size={15}
                        className="text-slate-400 group-hover:text-slate-800 transition-colors shrink-0"
                      />
                    </a>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
