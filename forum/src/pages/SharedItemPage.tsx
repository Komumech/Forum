import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  Copy,
  Download,
  Edit2,
  Eye,
  Lock,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import FormattedMarkdown from '../components/FormattedMarkdown';
import {
  saveSharedItemToMyAccount,
  SharedActionColumnId,
  SharedActionItem,
  SharedWorkspaceItem,
  updateSharedWorkspaceItemContent,
} from '../utils/sharedWorkspaceItems';
import { useDocumentSeo } from '../utils/useDocumentSeo';
import { cn } from '../lib/utils';

const ACTION_COLUMNS: Array<{ id: SharedActionColumnId; label: string }> = [
  { id: 'ideas', label: 'Ideas' },
  { id: 'todo', label: 'To Do' },
  { id: 'inprogress', label: 'In Progress' },
  { id: 'decisions', label: 'Decisions' },
];

export default function SharedItemPage() {
  const { shareId } = useParams<{ shareId: string }>();
  const navigate = useNavigate();
  const { user, login, isLoggingIn, authError, clearAuthError } = useAuth();

  const [item, setItem] = useState<SharedWorkspaceItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [viewMode, setViewMode] = useState<'preview' | 'edit'>('preview');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftItems, setDraftItems] = useState<SharedActionItem[]>([]);
  const [newActionText, setNewActionText] = useState('');

  const [isSavingSync, setIsSavingSync] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSavingToAccount, setIsSavingToAccount] = useState(false);
  const [savedToAccountNotice, setSavedToAccountNotice] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  const pendingLocalEditRef = useRef(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useDocumentSeo({
    title: item ? `${item.title} · Shared in Komu Forum` : 'Shared Workspace · Komu Forum',
    description: 'Preview, collaborate with live sync, or save shared notes and actions to your Komu Forum account.',
    canonicalPath: shareId ? `/shared/${shareId}` : '/shared',
    noIndex: true,
  });

  useEffect(() => {
    if (!shareId) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    setNotFound(false);

    const unsubscribe = onSnapshot(
      doc(db, 'sharedItems', shareId),
      (snap) => {
        if (!snap.exists()) {
          setItem(null);
          setNotFound(true);
          setLoading(false);
          return;
        }
        const data = { id: snap.id, ...(snap.data() as any) } as SharedWorkspaceItem;
        setItem(data);
        setNotFound(false);
        setLoading(false);

        if (!pendingLocalEditRef.current) {
          setDraftTitle(data.title || '');
          setDraftContent(data.content || '');
          setDraftItems(Array.isArray(data.items) ? data.items : []);
        }
      },
      () => {
        setNotFound(true);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, [shareId]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, []);

  const isOwner = Boolean(user && item && user.uid === item.ownerUid);
  const canEdit = Boolean(item && user && (isOwner || item.permission === 'edit'));

  const scheduleLiveSync = (
    nextTitle: string,
    nextContent: string,
    nextItems: SharedActionItem[],
    nextPermission?: 'view' | 'edit'
  ) => {
    if (!item || !user || !canEdit) return;
    pendingLocalEditRef.current = true;
    setSyncError(null);
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(async () => {
      setIsSavingSync(true);
      try {
        await updateSharedWorkspaceItemContent({
          shareId: item.id,
          editorUser: user,
          isOwner,
          title: nextTitle,
          content: nextContent,
          items: nextItems,
          permission: nextPermission,
        });
      } catch (err: any) {
        setSyncError(err?.message || 'Could not sync changes right now.');
      } finally {
        pendingLocalEditRef.current = false;
        setIsSavingSync(false);
      }
    }, 350);
  };

  const handleSaveToMyAccount = async () => {
    if (!item) return;
    if (!user) {
      await login();
      return;
    }
    setIsSavingToAccount(true);
    setSavedToAccountNotice(null);
    setSyncError(null);
    try {
      const mergedItem: SharedWorkspaceItem = {
        ...item,
        title: draftTitle || item.title,
        content: draftContent,
        items: draftItems,
      };
      const res = await saveSharedItemToMyAccount(user, mergedItem);
      setSavedToAccountNotice(
        res.savedKind === 'actions'
          ? `Saved ${res.count} action${res.count === 1 ? '' : 's'} to your Canvas Board & Notes`
          : 'Saved a copy to your Notes'
      );
    } catch (err: any) {
      setSyncError(err?.message || 'Could not save to your account right now.');
    } finally {
      setIsSavingToAccount(false);
    }
  };

  const buildExportMarkdown = () => {
    if (!item) return '';
    if (item.kind === 'actions') {
      const lines = [`# ${draftTitle || item.title}`, ''];
      ACTION_COLUMNS.forEach((col) => {
        const colItems = draftItems.filter((it) => (it.columnId || 'todo') === col.id);
        if (colItems.length > 0) {
          lines.push(`## ${col.label}`);
          colItems.forEach((it) => {
            lines.push(`- [${it.done ? 'x' : ' '}] ${it.text}`);
            if (it.description) lines.push(`  ${it.description}`);
          });
          lines.push('');
        }
      });
      return lines.join('\n');
    }
    return `# ${draftTitle || item.title}\n\n${draftContent || ''}`;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FBFBFA] p-6 sm:p-12">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="h-8 w-40 rounded-xl bg-neutral-200/70" />
          <div className="h-64 rounded-2xl bg-white border border-neutral-200/70" />
        </div>
      </div>
    );
  }

  if (notFound || !item) {
    return (
      <div className="min-h-screen bg-[#FBFBFA] p-6 sm:p-12 flex items-center justify-center">
        <div className="max-w-md w-full bg-white border border-neutral-200/70 rounded-2xl p-8 space-y-4">
          <h1 className="text-2xl font-light tracking-tight text-slate-900">Link not found</h1>
          <p className="text-sm leading-relaxed text-slate-600">
            This shared note or action list may have been removed by its owner.
          </p>
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/')}
            className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate"
          >
            Go to Workspace
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FBFBFA] text-slate-900">
      <header className="border-b border-neutral-200/60 bg-white">
        <div className="max-w-4xl mx-auto px-6 sm:px-8 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/')}
            className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate"
          >
            <ArrowLeft size={14} />
            <img
              src="/forum-logo.png?v=2"
              alt="Komu Forum"
              referrerPolicy="no-referrer"
              className="w-5 h-5 object-contain shrink-0"
            />
            <span>{user ? 'Dashboard' : 'Komu Forum'}</span>
          </button>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(window.location.href).catch(() => {});
                setCopiedLink(true);
                setTimeout(() => setCopiedLink(false), 2000);
              }}
              className="px-3.5 py-2 rounded-xl border border-neutral-200/70 bg-white hover:border-slate-400 text-xs font-medium text-slate-700 transition-colors duration-150 ease-out cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap truncate"
            >
              {copiedLink ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedLink ? 'Link Copied' : 'Copy Link'}</span>
            </button>

            <button
              type="button"
              disabled={isSavingToAccount || isLoggingIn}
              onClick={() => void handleSaveToMyAccount()}
              className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium transition-colors duration-150 ease-out cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap truncate"
            >
              <BookmarkPlus size={13} />
              <span>
                {isSavingToAccount
                  ? 'Saving...'
                  : user
                    ? 'Save to My Account'
                    : 'Sign in & Save'}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 sm:px-8 py-8 sm:py-12 space-y-8">
        {(authError || syncError) && (
          <div className="rounded-xl bg-rose-50 border border-rose-200/70 px-4 py-3 flex items-center justify-between gap-3">
            <p className="text-xs text-rose-800">{authError || syncError}</p>
            <button
              type="button"
              onClick={() => {
                clearAuthError();
                setSyncError(null);
              }}
              className="text-xs font-medium text-rose-800 hover:underline cursor-pointer whitespace-nowrap truncate"
            >
              Dismiss
            </button>
          </div>
        )}

        {savedToAccountNotice && (
          <div className="rounded-xl bg-emerald-50/80 border border-emerald-200/60 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-emerald-900">{savedToAccountNotice}</span>
            <button
              type="button"
              onClick={() =>
                navigate(item.kind === 'actions' ? '/dashboard?tab=canvas' : '/dashboard?tab=notes')
              }
              className="text-xs font-medium text-emerald-800 hover:underline cursor-pointer whitespace-nowrap truncate"
            >
              Open in my workspace
            </button>
          </div>
        )}

        <article className="bg-white border border-neutral-200/70 rounded-2xl p-6 sm:p-10 space-y-6">
          {/* Metadata & Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-neutral-200/60">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span>{item.kind === 'actions' ? 'Shared Actions' : 'Shared Note'}</span>
                <span>·</span>
                <span>By {item.ownerName || 'Member'}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-emerald-800 bg-emerald-50/80 border border-emerald-200/60 px-2.5 py-0.5 rounded-xl">
                  {item.permission === 'edit' ? <Pencil size={11} /> : <Lock size={11} />}
                  <span>{item.permission === 'edit' ? 'Live edit sync' : 'Preview only'}</span>
                </span>
                {isSavingSync && <span className="text-slate-500">Syncing...</span>}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isOwner && (
                <button
                  type="button"
                  onClick={() => {
                    const nextPerm = item.permission === 'edit' ? 'view' : 'edit';
                    scheduleLiveSync(draftTitle, draftContent, draftItems, nextPerm);
                  }}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200/70 hover:border-slate-400 text-xs font-medium text-slate-700 transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate"
                >
                  {item.permission === 'edit' ? 'Switch to View Only' : 'Allow Live Editing'}
                </button>
              )}

              {canEdit && (
                <button
                  type="button"
                  onClick={() => setViewMode((prev) => (prev === 'edit' ? 'preview' : 'edit'))}
                  className={cn(
                    'px-3.5 py-1.5 rounded-xl border text-xs font-medium transition-colors duration-150 ease-out cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap truncate',
                    viewMode === 'edit'
                      ? 'bg-emerald-50/80 text-emerald-900 border-emerald-200/60'
                      : 'bg-white text-slate-700 border-neutral-200/70 hover:border-slate-400'
                  )}
                >
                  {viewMode === 'edit' ? <Eye size={13} /> : <Edit2 size={13} />}
                  <span>{viewMode === 'edit' ? 'Preview' : 'Edit'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(buildExportMarkdown()).catch(() => {});
                  setCopiedMarkdown(true);
                  setTimeout(() => setCopiedMarkdown(false), 1800);
                }}
                className="px-3 py-1.5 rounded-xl border border-neutral-200/70 hover:border-slate-400 text-xs font-medium text-slate-600 transition-colors duration-150 ease-out cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap truncate"
              >
                {copiedMarkdown ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedMarkdown ? 'Copied' : 'Copy text'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([buildExportMarkdown()], { type: 'text/markdown;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${(draftTitle || 'shared-item').replace(/\s+/g, '-').toLowerCase()}.md`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="px-3 py-1.5 rounded-xl border border-neutral-200/70 hover:border-slate-400 text-xs font-medium text-slate-600 transition-colors duration-150 ease-out cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap truncate"
              >
                <Download size={13} />
                <span>.md</span>
              </button>
            </div>
          </div>

          {item.permission === 'edit' && !user && (
            <div className="p-4 rounded-xl bg-stone-50/80 border border-neutral-200/70 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                Sign in with Google to edit this shared document in real time.
              </p>
              <button
                type="button"
                disabled={isLoggingIn}
                onClick={() => void login()}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-medium transition-colors duration-150 ease-out cursor-pointer whitespace-nowrap truncate"
              >
                {isLoggingIn ? 'Signing in...' : 'Sign in to Edit'}
              </button>
            </div>
          )}

          {/* Title */}
          {viewMode === 'edit' && canEdit ? (
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => {
                const nextTitle = e.target.value;
                setDraftTitle(nextTitle);
                scheduleLiveSync(nextTitle, draftContent, draftItems);
              }}
              placeholder="Document title"
              className="w-full text-2xl sm:text-3xl font-light tracking-tight text-slate-900 bg-white border border-neutral-200 rounded-xl py-3 px-4 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50"
            />
          ) : (
            <h1 className="text-3xl sm:text-4xl font-light tracking-tight text-slate-900 leading-tight">
              {draftTitle || item.title}
            </h1>
          )}

          {/* Body Content for Notes or Actions */}
          {item.kind === 'note' ? (
            viewMode === 'edit' && canEdit ? (
              <textarea
                rows={14}
                value={draftContent}
                onChange={(e) => {
                  const nextContent = e.target.value;
                  setDraftContent(nextContent);
                  scheduleLiveSync(draftTitle, nextContent, draftItems);
                }}
                placeholder="Write shared notes..."
                className="w-full text-sm sm:text-base leading-relaxed text-slate-800 bg-white border border-neutral-200 rounded-xl p-4 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50 resize-y"
              />
            ) : (
              <div className="pt-1">
                {draftContent?.trim() ? (
                  <FormattedMarkdown content={draftContent} theme="light" />
                ) : (
                  <p className="text-sm text-slate-400">No note body added yet.</p>
                )}
              </div>
            )
          ) : (
            <div className="space-y-6">
              {draftItems.length === 0 ? (
                <p className="text-sm text-slate-500">No action items added yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {draftItems.map((act) => (
                    <div
                      key={act.id}
                      className="p-4 rounded-xl border border-neutral-200/70 bg-stone-50/40 flex items-start justify-between gap-3"
                    >
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          if (!canEdit) return;
                          const nextItems = draftItems.map((row) =>
                            row.id === act.id
                              ? {
                                  ...row,
                                  done: !row.done,
                                  columnId: (!row.done ? 'decisions' : 'todo') as SharedActionColumnId,
                                }
                              : row
                          );
                          setDraftItems(nextItems);
                          scheduleLiveSync(draftTitle, draftContent, nextItems);
                        }}
                        className={cn(
                          'flex items-start gap-3 text-left flex-1 min-w-0',
                          canEdit ? 'cursor-pointer' : 'cursor-default'
                        )}
                      >
                        <span
                          className={cn(
                            'mt-0.5 w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors',
                            act.done
                              ? 'bg-emerald-700 border-emerald-700 text-white'
                              : 'bg-white border-neutral-300'
                          )}
                        >
                          {act.done && <Check size={11} />}
                        </span>
                        <div className="space-y-1 min-w-0">
                          <p
                            className={cn(
                              'text-sm leading-relaxed break-words',
                              act.done ? 'line-through text-slate-400' : 'text-slate-900'
                            )}
                          >
                            {act.text}
                          </p>
                          {(act.description || act.tag || act.owner) && (
                            <p className="text-xs text-slate-500 leading-relaxed">
                              {[act.description, act.tag, act.owner].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] text-slate-500 border border-neutral-200/70 bg-white px-2.5 py-1 rounded-xl">
                          {ACTION_COLUMNS.find((c) => c.id === act.columnId)?.label || 'To Do'}
                        </span>
                        {viewMode === 'edit' && canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextItems = draftItems.filter((row) => row.id !== act.id);
                              setDraftItems(nextItems);
                              scheduleLiveSync(draftTitle, draftContent, nextItems);
                            }}
                            aria-label="Remove action item"
                            className="p-1.5 text-slate-400 hover:text-rose-700 rounded-xl cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {canEdit && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const text = newActionText.trim();
                    if (!text) return;
                    const nextItems: SharedActionItem[] = [
                      ...draftItems,
                      {
                        id: `act-${Date.now()}`,
                        text,
                        columnId: 'todo',
                        done: false,
                      },
                    ];
                    setNewActionText('');
                    setDraftItems(nextItems);
                    scheduleLiveSync(draftTitle, draftContent, nextItems);
                  }}
                  className="flex items-center gap-2.5 pt-2"
                >
                  <input
                    type="text"
                    value={newActionText}
                    onChange={(e) => setNewActionText(e.target.value)}
                    placeholder="Add action item..."
                    className="flex-1 py-3 px-4 bg-white border border-neutral-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-emerald-700/50 focus:border-emerald-700/50"
                  />
                  <button
                    type="submit"
                    disabled={!newActionText.trim()}
                    className="px-4 py-3 rounded-xl border border-neutral-200/70 hover:border-slate-400 text-xs font-medium text-slate-800 transition-colors duration-150 ease-out cursor-pointer disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap truncate"
                  >
                    <Plus size={14} />
                    <span>Add Action</span>
                  </button>
                </form>
              )}
            </div>
          )}

          {item.updatedByName && (
            <p className="text-xs text-slate-400 pt-4 border-t border-neutral-200/60">
              Last updated by {item.updatedByName} · {new Date(item.updatedAtMs).toLocaleString()}
            </p>
          )}
        </article>
      </main>
    </div>
  );
}
