import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Download,
  Check,
  AlertCircle,
  Layers,
  RefreshCw,
  Columns3,
  List as ListIcon,
  ChevronDown,
  Share2,
} from 'lucide-react';
import { auth, db } from '../firebase';
import {
  collection,
  query,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  serverTimestamp,
  orderBy,
  where,
  getDocs,
} from 'firebase/firestore';
import { cn } from '../lib/utils';
import ShareDocumentModal, { ShareDocumentPayload } from './ShareDocumentModal';
import { extractActionsFromNoteOrCards } from '../utils/sharedWorkspaceItems';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function logFirestoreError(error: unknown, operationType: OperationType, path: string | null): string {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return errInfo.error;
}

export interface CanvasCard {
  id: string;
  columnId: 'ideas' | 'todo' | 'inprogress' | 'decisions';
  title: string;
  description?: string;
  tag?: string;
  color?: string;
  authorName?: string;
  createdAt: any;
}

interface MeetingCanvasProps {
  roomId?: string;
  userId?: string;
  userName?: string;
  compact?: boolean;
}

const COLUMNS: Array<{
  id: CanvasCard['columnId'];
  label: string;
  subtitle: string;
  emptyAction: string;
  dotColor: string;
}> = [
  {
    id: 'ideas',
    label: 'Ideas',
    subtitle: 'Raw brainstorms and unvetted sparks from calls.',
    emptyAction: 'Add first idea',
    dotColor: '#5B2E91',
  },
  {
    id: 'todo',
    label: 'To Do',
    subtitle: 'Approved action items ready to be picked up.',
    emptyAction: 'Add first task',
    dotColor: '#E59838',
  },
  {
    id: 'inprogress',
    label: 'In Progress',
    subtitle: 'Tasks currently being worked on by participants.',
    emptyAction: 'Add active item',
    dotColor: '#4B4358',
  },
  {
    id: 'decisions',
    label: 'Decisions',
    subtitle: 'Finalized agreements locked in during calls.',
    emptyAction: 'Record decision',
    dotColor: '#3D1F63',
  },
];

const SAMPLE_CARDS: Array<{
  columnId: CanvasCard['columnId'];
  title: string;
  description: string;
  tag: string;
}> = [
  {
    columnId: 'ideas',
    title: 'Explore one-tap waiting room audio check',
    description: 'Let guests confirm mic clarity without visual clutter.',
    tag: 'Waiting Room',
  },
  {
    columnId: 'todo',
    title: 'Sync weekly design takeaways into Board',
    description: 'Link call notes so action items land directly in To Do.',
    tag: 'Weekly Sync',
  },
  {
    columnId: 'inprogress',
    title: 'Refine editorial calendar week column spacing',
    description: 'Keep focus blocks clear alongside active sessions.',
    tag: 'Workspace',
  },
  {
    columnId: 'decisions',
    title: 'Adopt warm lavender surfaces across non-call pages',
    description: 'Keep in-room call canvas dark and distractions off.',
    tag: 'Design',
  },
];

export default function MeetingCanvas({
  roomId,
  userId = 'user',
  userName = 'Member',
  compact = false,
}: MeetingCanvasProps) {
  const [cards, setCards] = useState<CanvasCard[]>([]);
  const [selectedCompactColumn, setSelectedCompactColumn] = useState<CanvasCard['columnId']>('ideas');
  const [activeColumnForNew, setActiveColumnForNew] = useState<CanvasCard['columnId'] | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newTag, setNewTag] = useState('');
  const [copiedExport, setCopiedExport] = useState(false);
  const [canvasNotice, setCanvasNotice] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [selectedFilter, setSelectedFilter] = useState<string>('all');
  const [isSyncingNotes, setIsSyncingNotes] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<CanvasCard['columnId'] | null>(null);
  const [sharePayload, setSharePayload] = useState<ShareDocumentPayload | null>(null);

  const openShareActions = () => {
    const items = extractActionsFromNoteOrCards({ canvasCards: filteredCards.length > 0 ? filteredCards : cards });
    setSharePayload({
      kind: 'actions',
      title: roomId ? `Room ${roomId} Actions` : 'Canvas Board Actions',
      items,
      roomId: roomId || null,
    });
  };

  const hasValidPersonalUser = Boolean(!roomId && userId && userId !== 'user');
  const canSyncFirestore = Boolean(roomId || hasValidPersonalUser);
  const collectionPath = roomId ? `rooms/${roomId}/canvas` : `users/${userId}/canvas`;

  useEffect(() => {
    if (!canSyncFirestore) {
      setCards([]);
      return;
    }
    setCanvasNotice(null);
    const q = query(collection(db, collectionPath), orderBy('createdAt', 'asc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map((d) => ({ id: d.id, ...d.data() })) as CanvasCard[];
        setCards(items);
        setCanvasNotice(null);
      },
      (err) => {
        const msg = logFirestoreError(err, OperationType.LIST, collectionPath);
        setCanvasNotice(
          msg.includes('permission')
            ? 'Canvas sync paused — check sign-in or room permissions.'
            : msg
        );
      }
    );
    return () => unsubscribe();
  }, [collectionPath, canSyncFirestore]);

  const filterOptions = useMemo(() => {
    const tags = new Set<string>();
    const authors = new Set<string>();
    cards.forEach((c) => {
      if (c.tag) tags.add(c.tag);
      if (c.authorName) authors.add(c.authorName);
    });
    return {
      tags: Array.from(tags),
      authors: Array.from(authors),
    };
  }, [cards]);

  const filteredCards = useMemo(() => {
    if (selectedFilter === 'all') return cards;
    if (selectedFilter.startsWith('tag:')) {
      const target = selectedFilter.slice(4);
      return cards.filter((c) => c.tag === target);
    }
    if (selectedFilter.startsWith('author:')) {
      const target = selectedFilter.slice(7);
      return cards.filter((c) => c.authorName === target);
    }
    return cards;
  }, [cards, selectedFilter]);

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !activeColumnForNew) return;

    if (!canSyncFirestore) {
      setCanvasNotice('Sign in with Google to save personal Canvas cards.');
      return;
    }

    try {
      setCanvasNotice(null);
      await addDoc(collection(db, collectionPath), {
        columnId: activeColumnForNew,
        title: newTitle.trim().slice(0, 300),
        description: newDesc.trim() ? newDesc.trim().slice(0, 2000) : null,
        tag: newTag.trim() ? newTag.trim().slice(0, 60) : null,
        authorName: (userName || 'Member').slice(0, 120),
        createdAt: serverTimestamp(),
      });
      setNewTitle('');
      setNewDesc('');
      setNewTag('');
      setActiveColumnForNew(null);
    } catch (err) {
      const msg = logFirestoreError(err, OperationType.CREATE, collectionPath);
      setCanvasNotice(
        msg.includes('permission')
          ? 'Could not save card due to permissions. Please refresh or sign in again.'
          : 'Could not save card.'
      );
    }
  };

  const handleMoveCardToColumn = async (cardId: string, targetCol: CanvasCard['columnId']) => {
    if (!canSyncFirestore) return;
    try {
      await updateDoc(doc(db, collectionPath, cardId), {
        columnId: targetCol,
      });
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `${collectionPath}/${cardId}`);
    }
  };

  const handleMoveCard = async (
    cardId: string,
    currentCol: CanvasCard['columnId'],
    direction: 'left' | 'right'
  ) => {
    const order: CanvasCard['columnId'][] = ['ideas', 'todo', 'inprogress', 'decisions'];
    const idx = order.indexOf(currentCol);
    const targetIdx = direction === 'left' ? idx - 1 : idx + 1;
    if (targetIdx >= 0 && targetIdx < order.length) {
      await handleMoveCardToColumn(cardId, order[targetIdx]);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    if (!canSyncFirestore) return;
    try {
      await deleteDoc(doc(db, collectionPath, cardId));
    } catch (err) {
      logFirestoreError(err, OperationType.DELETE, `${collectionPath}/${cardId}`);
    }
  };

  const handleSyncFromNotes = async () => {
    if (!canSyncFirestore || !hasValidPersonalUser) {
      setCanvasNotice('Sign in to sync takeaways from your saved Notes.');
      return;
    }
    setIsSyncingNotes(true);
    setCanvasNotice(null);
    try {
      const q = query(collection(db, 'notes'), where('uid', '==', userId));
      const snap = await getDocs(q);
      const existingTitles = new Set(cards.map((c) => c.title.trim().toLowerCase()));
      const candidates: Array<{ title: string; tag: string; columnId: CanvasCard['columnId'] }> = [];

      snap.docs.forEach((d) => {
        const data = d.data() as any;
        const noteTag = (data.meetingTitle || data.title || 'Notes').slice(0, 48);
        if (Array.isArray(data.takeaways)) {
          data.takeaways.forEach((t: any) => {
            const text = typeof t === 'string' ? t : t?.text;
            const done = Boolean(typeof t === 'object' && t?.done);
            if (text && !existingTitles.has(text.trim().toLowerCase())) {
              existingTitles.add(text.trim().toLowerCase());
              candidates.push({
                title: text.trim().slice(0, 300),
                tag: noteTag,
                columnId: done ? 'decisions' : 'ideas',
              });
            }
          });
        } else if (data.title && !existingTitles.has(String(data.title).trim().toLowerCase())) {
          existingTitles.add(String(data.title).trim().toLowerCase());
          candidates.push({
            title: String(data.title).trim().slice(0, 300),
            tag: data.type === 'transcript' ? 'Call Transcript' : 'Note',
            columnId: 'ideas',
          });
        }
      });

      if (candidates.length === 0) {
        setCanvasNotice('All takeaways from your Notes are already on this Canvas Board.');
      } else {
        await Promise.all(
          candidates.slice(0, 12).map((item) =>
            addDoc(collection(db, collectionPath), {
              columnId: item.columnId,
              title: item.title,
              description: null,
              tag: item.tag,
              authorName: (userName || 'Member').slice(0, 120),
              createdAt: serverTimestamp(),
            })
          )
        );
      }
    } catch {
      setCanvasNotice('Could not sync notes right now.');
    } finally {
      setIsSyncingNotes(false);
    }
  };

  const handleLoadSampleBoard = async () => {
    if (!canSyncFirestore) {
      setCanvasNotice('Sign in with Google to add sample cards to your board.');
      return;
    }
    setIsLoadingSample(true);
    setCanvasNotice(null);
    try {
      const existingTitles = new Set(cards.map((c) => c.title.trim().toLowerCase()));
      const toCreate = SAMPLE_CARDS.filter(
        (item) => !existingTitles.has(item.title.trim().toLowerCase())
      );
      await Promise.all(
        toCreate.map((item) =>
          addDoc(collection(db, collectionPath), {
            columnId: item.columnId,
            title: item.title,
            description: item.description,
            tag: item.tag,
            authorName: (userName || 'Member').slice(0, 120),
            createdAt: serverTimestamp(),
          })
        )
      );
    } catch {
      setCanvasNotice('Could not load sample cards.');
    } finally {
      setIsLoadingSample(false);
    }
  };

  const handleExportMarkdown = () => {
    const lines = [
      `# Canvas Board Export`,
      `Exported: ${new Date().toLocaleString()}`,
      ``,
    ];

    COLUMNS.forEach((col) => {
      lines.push(`## ${col.label}`);
      const colCards = filteredCards.filter((c) => c.columnId === col.id);
      if (colCards.length === 0) {
        lines.push(`_No items_`);
      } else {
        colCards.forEach((c) => {
          lines.push(`- **${c.title}**${c.tag ? ` [${c.tag}]` : ''}`);
          if (c.description) lines.push(`  ${c.description}`);
        });
      }
      lines.push(``);
    });

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `canvas-board-${Date.now()}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setCopiedExport(true);
    setTimeout(() => setCopiedExport(false), 2000);
  };

  const columnsToRender = compact
    ? COLUMNS.filter((c) => c.id === selectedCompactColumn)
    : COLUMNS;

  /* Compact In-Meeting Sidebar Variant */
  if (compact) {
    return (
      <div className="flex flex-col h-full space-y-3.5">
        <div className="flex items-center justify-between gap-2 shrink-0">
          <h3 className="text-sm font-semibold text-slate-900 truncate">
            Canvas Board ({cards.length})
          </h3>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={openShareActions}
              className="px-2.5 py-1.5 bg-[#F5F1FC] hover:bg-[#EFEAF9] text-[#5B2E91] text-xs font-medium rounded-full transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Share2 size={12} />
              <span>Share</span>
            </button>
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="px-3 py-1.5 bg-[#F5F1FC] hover:bg-[#EFEAF9] text-[#5B2E91] text-xs font-medium rounded-full transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedExport ? <Check size={13} /> : <Download size={13} />}
              <span>{copiedExport ? 'Exported' : 'Export'}</span>
            </button>
          </div>
        </div>

        {canvasNotice && (
          <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200/70 text-amber-900 text-xs flex items-center gap-2 shrink-0">
            <AlertCircle size={14} className="shrink-0 text-amber-700" />
            <span className="leading-snug">{canvasNotice}</span>
          </div>
        )}

        <div className="grid grid-cols-4 gap-1.5 shrink-0">
          {COLUMNS.map((col) => {
            const count = cards.filter((c) => c.columnId === col.id).length;
            return (
              <button
                key={col.id}
                type="button"
                onClick={() => {
                  setSelectedCompactColumn(col.id);
                  setActiveColumnForNew(null);
                }}
                className={cn(
                  'py-2 px-2 rounded-xl text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap truncate text-center',
                  selectedCompactColumn === col.id
                    ? 'bg-[#5B2E91] text-white'
                    : 'bg-[#F5F1FC] text-[#4B4358] hover:bg-[#EFEAF9]'
                )}
              >
                {col.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-h-0 flex flex-col">
          {columnsToRender.map((col) => {
            const columnCards = cards.filter((c) => c.columnId === col.id);
            return (
              <div
                key={col.id}
                className="bg-[#F8F6FC] rounded-2xl p-3.5 flex flex-col flex-1 min-h-0"
              >
                <div className="flex items-center justify-between pb-2.5 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: col.dotColor }}
                    />
                    <span className="text-xs font-semibold text-[#181326] truncate">
                      {col.label} ({columnCards.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveColumnForNew(activeColumnForNew === col.id ? null : col.id)
                    }
                    className="px-2.5 py-1 text-[#5B2E91] bg-white hover:bg-[#EFEAF9] rounded-full text-[11px] font-medium transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus size={12} />
                    <span>Add</span>
                  </button>
                </div>

                {activeColumnForNew === col.id && (
                  <form onSubmit={handleAddCard} className="mb-3 p-3 bg-white rounded-xl space-y-2 shrink-0 border border-[#EAE2F8]">
                    <input
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Card title..."
                      autoFocus
                      className="w-full py-1.5 px-2.5 bg-[#F8F6FC] rounded-lg text-xs text-[#181326] placeholder-[#9890A8] focus:outline-none focus:ring-1 focus:ring-[#5B2E91]/40"
                      required
                    />
                    <textarea
                      rows={2}
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="Details (optional)..."
                      className="w-full py-1.5 px-2.5 bg-[#F8F6FC] rounded-lg text-[11px] text-[#4B4358] placeholder-[#9890A8] focus:outline-none focus:ring-1 focus:ring-[#5B2E91]/40 resize-none"
                    />
                    <input
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      placeholder="Tag (optional)"
                      className="w-full py-1.5 px-2.5 bg-[#F8F6FC] rounded-lg text-[11px] text-[#4B4358] placeholder-[#9890A8] focus:outline-none focus:ring-1 focus:ring-[#5B2E91]/40"
                    />
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setActiveColumnForNew(null)}
                        className="px-2.5 py-1 bg-stone-100 text-slate-600 rounded-full text-[11px] font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!newTitle.trim()}
                        className="px-3 py-1 bg-[#5B2E91] hover:bg-[#4A2378] text-white rounded-full text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                )}

                <div className="flex-1 overflow-y-auto space-y-2 custom-scroll">
                  {columnCards.length === 0 && activeColumnForNew !== col.id && (
                    <div className="py-10 text-center text-[#9890A8] text-xs space-y-2.5">
                      <p>No items in {col.label}</p>
                      <button
                        type="button"
                        onClick={() => setActiveColumnForNew(col.id)}
                        className="px-3 py-1.5 rounded-full bg-[#EFEAF9] text-[#5B2E91] text-xs font-medium cursor-pointer"
                      >
                        + {col.emptyAction}
                      </button>
                    </div>
                  )}
                  {columnCards.map((card) => (
                    <div key={card.id} className="bg-white p-3 rounded-xl space-y-2 border border-[#EAE2F8]/80 group">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-medium text-[#181326] leading-snug break-words">
                          {card.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteCard(card.id)}
                          className="opacity-60 group-hover:opacity-100 p-0.5 text-slate-400 hover:text-rose-700 cursor-pointer shrink-0"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      {card.description && (
                        <p className="text-[11px] text-[#645D75] leading-relaxed whitespace-pre-wrap">
                          {card.description}
                        </p>
                      )}
                      <div className="flex items-center justify-between pt-0.5">
                        {card.tag ? (
                          <span className="text-[11px] font-medium text-[#5B2E91]">#{card.tag}</span>
                        ) : (
                          <span />
                        )}
                        <div className="flex items-center gap-1">
                          {col.id !== 'ideas' && (
                            <button
                              type="button"
                              onClick={() => handleMoveCard(card.id, card.columnId, 'left')}
                              className="p-1 hover:bg-[#F5F1FC] rounded-lg text-slate-500 hover:text-[#5B2E91] cursor-pointer"
                            >
                              <ArrowLeft size={12} />
                            </button>
                          )}
                          {col.id !== 'decisions' && (
                            <button
                              type="button"
                              onClick={() => handleMoveCard(card.id, card.columnId, 'right')}
                              className="p-1 hover:bg-[#F5F1FC] rounded-lg text-slate-500 hover:text-[#5B2E91] cursor-pointer"
                            >
                              <ArrowRight size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <ShareDocumentModal
          open={Boolean(sharePayload)}
          onClose={() => setSharePayload(null)}
          payload={sharePayload}
          onSharedSuccess={({ notifiedCount }) => {
            setCanvasNotice(
              notifiedCount > 0
                ? `Actions shared and ${notifiedCount} account${notifiedCount === 1 ? '' : 's'} notified.`
                : 'Share link ready.'
            );
          }}
        />
      </div>
    );
  }

  /* Full-Page Editorial Canvas Board */
  const mobileActiveCol = COLUMNS.find((c) => c.id === selectedCompactColumn) || COLUMNS[0];

  return (
    <div className="flex flex-col space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
        <div className="space-y-1 max-w-xl">
          <h2 className="font-serif text-2xl sm:text-3xl lg:text-[34px] font-semibold text-[#181326] tracking-tight leading-tight">
            Canvas Board ({filteredCards.length})
          </h2>
        </div>

        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2.5 sm:gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* Filter Dropdown — soft input rectangle, distinct from pills */}
            <div className="relative">
              <select
                aria-label="Filter canvas cards"
                value={selectedFilter}
                onChange={(e) => setSelectedFilter(e.target.value)}
                className="appearance-none pl-3 pr-8 py-2 rounded-xl border border-[#EAE5F3] bg-[#FAF8FD] hover:bg-white text-xs font-medium text-[#3A3248] focus:outline-none focus:ring-2 focus:ring-[#5B2E91]/20 cursor-pointer"
              >
                <option value="all">All meetings &amp; people</option>
                {filterOptions.tags.map((t) => (
                  <option key={`tag:${t}`} value={`tag:${t}`}>
                    Topic: {t}
                  </option>
                ))}
                {filterOptions.authors.map((a) => (
                  <option key={`author:${a}`} value={`author:${a}`}>
                    By: {a}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={13}
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E677D]"
              />
            </div>

            {/* Board / List Segmented Tab Switch */}
            <div className="inline-flex items-center p-1 rounded-xl border border-[#EAE2F8] bg-[#F5F1FC]">
              <button
                type="button"
                onClick={() => setViewMode('board')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  viewMode === 'board'
                    ? 'bg-white text-[#181326] shadow-2xs'
                    : 'text-[#6E677D] hover:text-[#181326]'
                )}
              >
                <Columns3 size={12} />
                <span>Board</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={cn(
                  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  viewMode === 'list'
                    ? 'bg-white text-[#181326] shadow-2xs'
                    : 'text-[#6E677D] hover:text-[#181326]'
                )}
              >
                <ListIcon size={12} />
                <span>List</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleLoadSampleBoard()}
              disabled={isLoadingSample}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg hover:bg-[#F5F1FC] text-[#5B2E91] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <span>{isLoadingSample ? 'Loading...' : 'Load sample board'}</span>
            </button>

            {/* Ghost Utility Action — text-link affordance, not a pill */}
            <button
              type="button"
              onClick={() => void handleSyncFromNotes()}
              disabled={isSyncingNotes}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg hover:bg-[#F5F1FC] text-[#5B2E91] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw size={13} className={isSyncingNotes ? 'animate-spin' : ''} />
              <span>Sync from Notes</span>
            </button>

            {/* Share Actions */}
            <button
              type="button"
              onClick={openShareActions}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#EAE5F3] bg-white hover:bg-[#FAF8FD] text-[#181326] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Share2 size={13} className="text-[#5B2E91]" />
              <span>Share Actions</span>
            </button>

            {/* Primary Pill CTA */}
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#5B2E91] hover:bg-[#4A2378] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shadow-xs"
            >
              {copiedExport ? <Check size={13} /> : <Download size={13} />}
              <span>{copiedExport ? 'Exported' : 'Export'}</span>
            </button>
          </div>
        </div>
      </div>

      {canvasNotice && (
        <div className="px-4 py-2.5 rounded-xl bg-[#FEF5E4] border border-amber-200/70 text-[#9A6715] text-xs flex items-center gap-2">
          <AlertCircle size={14} className="shrink-0" />
          <span>{canvasNotice}</span>
        </div>
      )}

      {viewMode === 'board' ? (
        <div className="space-y-3 sm:space-y-0">
          {/* Mobile (<640px) Stage Selector */}
          <div className="grid grid-cols-4 gap-1.5 sm:hidden">
            {COLUMNS.map((col) => {
              const count = filteredCards.filter((c) => c.columnId === col.id).length;
              const isSelected = mobileActiveCol.id === col.id;
              return (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => {
                    setSelectedCompactColumn(col.id);
                    setActiveColumnForNew(null);
                  }}
                  className={cn(
                    'px-2 py-2 rounded-xl border text-[11px] font-medium transition-colors cursor-pointer flex items-center justify-center gap-1 min-w-0',
                    isSelected
                      ? 'bg-[#5B2E91] border-[#5B2E91] text-white'
                      : 'bg-[#F8F6FC] border-[#EAE5F3] text-[#4B4358]'
                  )}
                >
                  <span className="truncate">{col.label}</span>
                  <span className={cn('text-[10px] tabular-nums shrink-0', isSelected ? 'text-white/80' : 'text-[#8A829B]')}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
            {COLUMNS.map((col) => {
              const columnCards = filteredCards.filter((c) => c.columnId === col.id);
              const isDropTarget = dragOverCol === col.id;
              const isMobileHidden = col.id !== mobileActiveCol.id;

              return (
                <div
                  key={col.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverCol(col.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverCol === col.id) setDragOverCol(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverCol(null);
                    if (draggedCardId) {
                      void handleMoveCardToColumn(draggedCardId, col.id);
                      setDraggedCardId(null);
                    }
                  }}
                  className={cn(
                    'bg-[#F8F6FC] rounded-2xl p-4 flex-col min-h-[260px] xl:min-h-[410px] border transition-colors',
                    isMobileHidden ? 'hidden sm:flex' : 'flex',
                    isDropTarget ? 'border-[#5B2E91]/40 bg-[#F3EEFC]' : 'border-[#F0ECF7]'
                  )}
                >
                {/* Column Header */}
                <div className="flex items-center justify-between gap-2 pb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: col.dotColor }}
                    />
                    <span className="text-[13px] font-semibold text-[#181326] truncate">
                      {col.label}
                    </span>
                    <span className="text-xs text-[#8A829B] font-normal tabular-nums">
                      ({columnCards.length})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveColumnForNew(activeColumnForNew === col.id ? null : col.id)
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[#5B2E91] hover:bg-[#EFEAF9] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus size={12} />
                    <span>Add</span>
                  </button>
                </div>

                {/* Inline New Card Composer */}
                {activeColumnForNew === col.id && (
                  <form
                    onSubmit={handleAddCard}
                    className="mb-3 p-3 bg-white rounded-xl space-y-2 border border-[#E5DDF5] shadow-2xs"
                  >
                    <input
                      type="text"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="Card title..."
                      autoFocus
                      className="w-full py-1.5 px-2.5 bg-[#F8F6FC] rounded-lg text-xs text-[#181326] placeholder-[#9890A8] focus:outline-none focus:ring-1 focus:ring-[#5B2E91]/40"
                      required
                    />
                    <textarea
                      rows={2}
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="Details (optional)..."
                      className="w-full py-1.5 px-2.5 bg-[#F8F6FC] rounded-lg text-[11px] text-[#4B4358] placeholder-[#9890A8] focus:outline-none focus:ring-1 focus:ring-[#5B2E91]/40 resize-none"
                    />
                    <input
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      placeholder="Meeting or tag (optional)"
                      className="w-full py-1.5 px-2.5 bg-[#F8F6FC] rounded-lg text-[11px] text-[#4B4358] placeholder-[#9890A8] focus:outline-none focus:ring-1 focus:ring-[#5B2E91]/40"
                    />
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setActiveColumnForNew(null)}
                        className="px-2.5 py-1 bg-[#F5F1FC] text-[#645D75] rounded-full text-[11px] font-medium cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!newTitle.trim()}
                        className="px-3 py-1 bg-[#5B2E91] hover:bg-[#4A2378] text-white rounded-full text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  </form>
                )}

                {/* Inner Card List or Centered Empty Card Area */}
                <div className="flex-1 bg-white/65 rounded-xl p-2.5 flex flex-col">
                  {columnCards.length === 0 && activeColumnForNew !== col.id ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-3 py-10 space-y-3">
                      <p className="text-xs text-[#8A829B]">No items in {col.label}</p>
                      <button
                        type="button"
                        onClick={() => setActiveColumnForNew(col.id)}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-[#EFEAF9] hover:bg-[#E5DDF5] text-[#5B2E91] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Plus size={12} />
                        <span>{col.emptyAction}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5 overflow-y-auto custom-scroll pr-0.5">
                      {columnCards.map((card) => (
                        <div
                          key={card.id}
                          draggable
                          onDragStart={() => setDraggedCardId(card.id)}
                          onDragEnd={() => {
                            setDraggedCardId(null);
                            setDragOverCol(null);
                          }}
                          className="bg-white p-3 rounded-xl space-y-2 border border-[#EAE5F3] hover:border-[#D4C5EE] transition-colors group cursor-grab active:cursor-grabbing shadow-2xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-medium text-[#181326] leading-snug break-words">
                              {card.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteCard(card.id)}
                              className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 p-0.5 text-[#9890A8] hover:text-rose-600 transition-opacity cursor-pointer shrink-0"
                              title="Delete card"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>

                          {card.description && (
                            <p className="text-[11px] text-[#645D75] leading-relaxed whitespace-pre-wrap">
                              {card.description}
                            </p>
                          )}

                          <div className="flex items-center justify-between pt-0.5 gap-2">
                            {card.tag ? (
                              <span className="inline-block px-2 py-0.5 rounded-full bg-[#F5F1FC] text-[10px] font-medium text-[#5B2E91] truncate max-w-[130px]">
                                {card.tag}
                              </span>
                            ) : (
                              <span />
                            )}

                            <div className="flex items-center gap-1 shrink-0">
                              {col.id !== 'ideas' && (
                                <button
                                  type="button"
                                  onClick={() => handleMoveCard(card.id, card.columnId, 'left')}
                                  className="p-1 hover:bg-[#F5F1FC] rounded-lg text-[#7D758F] hover:text-[#5B2E91] cursor-pointer"
                                  title="Move to previous column"
                                >
                                  <ArrowLeft size={12} />
                                </button>
                              )}
                              {col.id !== 'decisions' && (
                                <button
                                  type="button"
                                  onClick={() => handleMoveCard(card.id, card.columnId, 'right')}
                                  className="p-1 hover:bg-[#F5F1FC] rounded-lg text-[#7D758F] hover:text-[#5B2E91] cursor-pointer"
                                  title="Move to next column"
                                >
                                  <ArrowRight size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          </div>
        </div>
      ) : (
        /* Structured List View */
        <div className="bg-white border border-[#EAE5F3] rounded-2xl divide-y divide-[#F0ECF7] overflow-hidden">
          {filteredCards.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-3">
              <p className="text-sm font-medium text-[#181326]">Your Canvas Board is empty</p>
              <p className="text-xs text-[#645D75]">
                Switch to Board view or click Load sample board above to add items.
              </p>
            </div>
          ) : (
            filteredCards.map((card) => {
              const colMeta = COLUMNS.find((c) => c.id === card.columnId) || COLUMNS[0];
              return (
                <div
                  key={card.id}
                  className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 hover:bg-[#FAF8FD] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: colMeta.dotColor }}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#181326] truncate">{card.title}</p>
                      {card.description && (
                        <p className="text-xs text-[#645D75] truncate mt-0.5">
                          {card.description}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    {card.tag && (
                      <span className="inline-block px-2.5 py-1 rounded-full bg-[#F5F1FC] text-[11px] font-medium text-[#5B2E91] truncate max-w-[140px]">
                        {card.tag}
                      </span>
                    )}
                    <div className="flex items-center gap-2 ml-auto">
                      <select
                        aria-label={`Move ${card.title}`}
                        value={card.columnId}
                        onChange={(e) =>
                          void handleMoveCardToColumn(
                            card.id,
                            e.target.value as CanvasCard['columnId']
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-[#EAE5F3] bg-[#FAF8FD] text-xs text-[#3A3248] cursor-pointer"
                      >
                        {COLUMNS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleDeleteCard(card.id)}
                        className="p-1.5 text-[#9890A8] hover:text-rose-600 rounded-lg cursor-pointer"
                        title="Delete card"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      <ShareDocumentModal
        open={Boolean(sharePayload)}
        onClose={() => setSharePayload(null)}
        payload={sharePayload}
        onSharedSuccess={({ notifiedCount }) => {
          setCanvasNotice(
            notifiedCount > 0
              ? `Actions shared and ${notifiedCount} account${notifiedCount === 1 ? '' : 's'} notified.`
              : 'Share link ready.'
          );
        }}
      />
    </div>
  );
}
