import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Eye, Lock, Pencil, Send, Users, X } from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import {
  normalizeEmailList,
  publishSharedWorkspaceItem,
  ResolvedAccountRecipient,
  SharedActionItem,
  SharedItemKind,
  SharedItemPermission,
} from '../utils/sharedWorkspaceItems';
import { cn } from '../lib/utils';

export interface ShareDocumentPayload {
  kind: SharedItemKind;
  title: string;
  content?: string | null;
  items?: SharedActionItem[];
  sourceNoteId?: string | null;
  roomId?: string | null;
}

interface ShareDocumentModalProps {
  open: boolean;
  onClose: () => void;
  payload: ShareDocumentPayload | null;
  contacts?: Array<{ id?: string; displayName?: string; name?: string; email?: string }>;
  onSharedSuccess?: (info: { shareUrl: string; notifiedCount: number }) => void;
}

export default function ShareDocumentModal({
  open,
  onClose,
  payload,
  contacts: initialContacts,
  onSharedSuccess,
}: ShareDocumentModalProps) {
  const { user, login, isLoggingIn, authError, clearAuthError } = useAuth();
  const [permission, setPermission] = useState<SharedItemPermission>('view');
  const [emailInput, setEmailInput] = useState('');
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [loadedContacts, setLoadedContacts] = useState<
    Array<{ id: string; displayName: string; email: string }>
  >([]);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [publishedShareId, setPublishedShareId] = useState<string | null>(null);
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [resolvedAccounts, setResolvedAccounts] = useState<ResolvedAccountRecipient[]>([]);
  const [unresolvedEmails, setUnresolvedEmails] = useState<string[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPermission('view');
    setEmailInput('');
    setSelectedEmails([]);
    setPublishError(null);
    setPublishedShareId(null);
    setPublishedUrl(null);
    setResolvedAccounts([]);
    setUnresolvedEmails([]);
    setCopiedLink(false);
  }, [open, payload?.title, payload?.kind, payload?.sourceNoteId]);

  useEffect(() => {
    if (!open || !user) return;
    if (Array.isArray(initialContacts) && initialContacts.length > 0) {
      const normalized = initialContacts
        .filter((c) => Boolean(c.email))
        .map((c, idx) => ({
          id: c.id || `c-${idx}`,
          displayName: c.displayName || c.name || String(c.email).split('@')[0],
          email: String(c.email).trim().toLowerCase(),
        }));
      setLoadedContacts(normalized);
      return;
    }

    let cancelled = false;
    void getDocs(query(collection(db, 'contacts'), where('ownerId', '==', user.uid)))
      .then((snap) => {
        if (cancelled) return;
        const rows = snap.docs
          .map((d) => {
            const data = d.data() as any;
            const email = String(data.email || '').trim().toLowerCase();
            if (!email) return null;
            return {
              id: d.id,
              displayName: String(data.displayName || data.name || email.split('@')[0]),
              email,
            };
          })
          .filter((v): v is { id: string; displayName: string; email: string } => Boolean(v));
        setLoadedContacts(rows);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [open, user, initialContacts]);

  const parsedTypedEmails = useMemo(() => {
    return normalizeEmailList(emailInput.split(/[\s,;]+/).filter(Boolean));
  }, [emailInput]);

  const allRecipients = useMemo(() => {
    return normalizeEmailList([...selectedEmails, ...parsedTypedEmails]);
  }, [selectedEmails, parsedTypedEmails]);

  if (!open || !payload) return null;

  const toggleContactEmail = (email: string) => {
    const clean = email.trim().toLowerCase();
    setSelectedEmails((prev) =>
      prev.includes(clean) ? prev.filter((item) => item !== clean) : [...prev, clean]
    );
  };

  const commitTypedEmails = () => {
    if (parsedTypedEmails.length === 0) return;
    setSelectedEmails((prev) => normalizeEmailList([...prev, ...parsedTypedEmails]));
    setEmailInput('');
  };

  const handlePublishAndCopy = async (copyLinkAfter = false) => {
    if (!user) return;
    setIsPublishing(true);
    setPublishError(null);
    try {
      const result = await publishSharedWorkspaceItem({
        ownerUser: user,
        existingShareId: publishedShareId,
        kind: payload.kind,
        title: payload.title,
        content: payload.content ?? null,
        items: payload.items ?? [],
        permission,
        recipientEmails: allRecipients,
        sourceNoteId: payload.sourceNoteId ?? null,
        roomId: payload.roomId ?? null,
      });

      setPublishedShareId(result.shareId);
      setPublishedUrl(result.shareUrl);
      setResolvedAccounts(result.resolvedAccounts);
      setUnresolvedEmails(result.unresolvedEmails);

      if (copyLinkAfter) {
        await navigator.clipboard.writeText(result.shareUrl).catch(() => {});
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2200);
      }

      onSharedSuccess?.({
        shareUrl: result.shareUrl,
        notifiedCount: result.resolvedAccounts.length,
      });
    } catch (err: any) {
      setPublishError(err?.message || 'Could not create share link right now. Please try again.');
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[360] bg-slate-900/20 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={payload.kind === 'actions' ? 'Share Actions' : 'Share Note'}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white border border-neutral-200/70 rounded-t-2xl sm:rounded-2xl p-6 sm:p-8 space-y-6 max-h-[90dvh] overflow-y-auto"
      >
        <div className="sm:hidden w-10 h-1 rounded-full bg-neutral-200 mx-auto -mt-2 mb-2" />

        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <h3 className="text-xl font-normal tracking-tight text-slate-900 truncate">
              {payload.kind === 'actions' ? 'Share actions' : 'Share note'}
            </h3>
            <p className="text-sm text-slate-600 truncate">{payload.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="p-2 rounded-xl border border-neutral-200/70 text-slate-500 hover:text-slate-900 hover:border-slate-400 transition-colors duration-150 ease-out cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {!user ? (
          <div className="p-5 rounded-xl bg-stone-50/70 border border-neutral-200/70 space-y-4">
            <p className="text-sm leading-relaxed text-slate-600">
              Sign in with your Google account to create live-synced share links and notify recipients directly.
            </p>
            {authError && <p className="text-xs text-rose-700">{authError}</p>}
            <button
              type="button"
              disabled={isLoggingIn}
              onClick={() => {
                clearAuthError();
                void login();
              }}
              className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium transition-colors duration-150 ease-out cursor-pointer disabled:opacity-50 whitespace-nowrap truncate"
            >
              {isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          </div>
        ) : (
          <>
            {/* Permission Selector */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-600 block">Link access</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPermission('view')}
                  className={cn(
                    'p-3.5 rounded-xl border text-left transition-colors duration-150 ease-out cursor-pointer space-y-1',
                    permission === 'view'
                      ? 'bg-emerald-50/80 border-emerald-200/60 text-emerald-900'
                      : 'bg-white border-neutral-200/70 text-slate-700 hover:border-slate-400'
                  )}
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap truncate">
                    <Eye size={13} />
                    <span>Preview only</span>
                  </span>
                  <span className="text-[11px] text-slate-500 block">View &amp; save to account</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPermission('edit')}
                  className={cn(
                    'p-3.5 rounded-xl border text-left transition-colors duration-150 ease-out cursor-pointer space-y-1',
                    permission === 'edit'
                      ? 'bg-emerald-50/80 border-emerald-200/60 text-emerald-900'
                      : 'bg-white border-neutral-200/70 text-slate-700 hover:border-slate-400'
                  )}
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap truncate">
                    <Pencil size={13} />
                    <span>Can edit (Live sync)</span>
                  </span>
                  <span className="text-[11px] text-slate-500 block">Real-time shared updates</span>
                </button>
              </div>
            </div>

            {/* Recipient Email Entry */}
            <div className="space-y-2.5">
              <label className="text-xs font-medium text-slate-600 block">
                Notify people by email
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      commitTypedEmails();
                    }
                  }}
                  onBlur={commitTypedEmails}
                  placeholder="Enter emails (comma or space separated)"
                  className="flex-1 py-3.5 px-4 bg-white border border-neutral-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50"
                />
                {parsedTypedEmails.length > 0 && (
                  <button
                    type="button"
                    onClick={commitTypedEmails}
                    className="px-4 py-3.5 rounded-xl border border-neutral-200 hover:border-slate-400 text-xs font-medium text-slate-700 transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate"
                  >
                    Add
                  </button>
                )}
              </div>

              {allRecipients.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {allRecipients.map((email) => (
                    <span
                      key={email}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-stone-50 border border-neutral-200/70 text-xs text-slate-700"
                    >
                      <span className="truncate max-w-[200px]">{email}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedEmails((prev) => prev.filter((item) => item !== email))
                        }
                        aria-label={`Remove ${email}`}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Contacts Quick Select */}
            {loadedContacts.length > 0 && (
              <div className="space-y-2">
                <span className="text-xs font-medium text-slate-500 inline-flex items-center gap-1.5">
                  <Users size={12} />
                  <span>Select from contacts</span>
                </span>
                <div className="flex flex-wrap gap-2 max-h-28 overflow-y-auto">
                  {loadedContacts.slice(0, 18).map((c) => {
                    const active = allRecipients.includes(c.email);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleContactEmail(c.email)}
                        className={cn(
                          'px-3 py-1.5 rounded-xl border text-xs transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate max-w-[220px]',
                          active
                            ? 'bg-emerald-50/80 text-emerald-800 border-emerald-200/60'
                            : 'bg-white text-slate-600 border-neutral-200/70 hover:border-slate-400'
                        )}
                      >
                        {c.displayName} · {c.email}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {publishError && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200/60 rounded-xl px-4 py-2.5">
                {publishError}
              </p>
            )}

            {/* Published Confirmation & Link */}
            {publishedUrl && (
              <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200/60 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-emerald-900">
                    Share link ready ({permission === 'edit' ? 'Live edit sync' : 'Preview only'})
                  </span>
                  <a
                    href={publishedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:underline whitespace-nowrap truncate"
                  >
                    <span>Open</span>
                    <ExternalLink size={12} />
                  </a>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={publishedUrl}
                    className="flex-1 py-2 px-3 bg-white border border-emerald-200/70 rounded-xl text-xs text-slate-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(publishedUrl).catch(() => {});
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-white border border-emerald-200/70 text-xs font-medium text-emerald-900 hover:border-emerald-400 transition-colors duration-150 ease-out cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap truncate"
                  >
                    {copiedLink ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedLink ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                {resolvedAccounts.length > 0 && (
                  <p className="text-xs text-emerald-800 leading-relaxed">
                    Notified {resolvedAccounts.length} registered account
                    {resolvedAccounts.length === 1 ? '' : 's'}:{' '}
                    {resolvedAccounts.map((a) => a.email).join(', ')}
                  </p>
                )}
                {unresolvedEmails.length > 0 && (
                  <p className="text-xs text-slate-600 leading-relaxed">
                    No Komu account found yet for {unresolvedEmails.join(', ')} — send them the link directly to preview or sign in and save.
                  </p>
                )}
              </div>
            )}

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-200/60">
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                <Lock size={12} />
                <span>{permission === 'edit' ? 'Live sync for link holders' : 'Read-only preview link'}</span>
              </span>

              <div className="flex items-center gap-2.5 ml-auto">
                <button
                  type="button"
                  disabled={isPublishing}
                  onClick={() => void handlePublishAndCopy(true)}
                  className="px-4 py-2.5 rounded-xl bg-white border border-neutral-200/70 hover:border-slate-400 text-xs font-medium text-slate-800 transition-colors duration-150 ease-out cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap truncate"
                >
                  {copiedLink ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedLink ? 'Link Copied' : 'Copy Link'}</span>
                </button>

                <button
                  type="button"
                  disabled={isPublishing}
                  onClick={() => void handlePublishAndCopy(false)}
                  className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium transition-colors duration-150 ease-out cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap truncate"
                >
                  <Send size={13} />
                  <span>
                    {isPublishing
                      ? 'Sharing...'
                      : allRecipients.length > 0
                        ? `Share & Notify (${allRecipients.length})`
                        : publishedUrl
                          ? 'Update Permissions'
                          : 'Create Share Link'}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
