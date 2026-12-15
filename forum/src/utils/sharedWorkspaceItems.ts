import { User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { sendBackgroundPushNotification } from './pushNotifications';

export type SharedItemKind = 'note' | 'actions';
export type SharedItemPermission = 'view' | 'edit';
export type SharedActionColumnId = 'ideas' | 'todo' | 'inprogress' | 'decisions';

export interface SharedActionItem {
  id: string;
  text: string;
  description?: string;
  tag?: string;
  owner?: string;
  columnId: SharedActionColumnId;
  done: boolean;
}

export interface SharedWorkspaceItem {
  id: string;
  kind: SharedItemKind;
  ownerUid: string;
  ownerName: string | null;
  ownerEmail: string | null;
  title: string;
  content: string | null;
  items: SharedActionItem[];
  permission: SharedItemPermission;
  recipientEmails: string[];
  recipientUids: string[];
  sourceNoteId: string | null;
  roomId: string | null;
  updatedByUid: string | null;
  updatedByName: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ResolvedAccountRecipient {
  uid: string;
  email: string;
  displayName: string;
}

export function normalizeEmailList(rawEmails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  rawEmails.forEach((raw) => {
    const email = String(raw || '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) return;
    seen.add(email);
    if (out.length < 50) out.push(email);
  });
  return out;
}

export async function lookupRegisteredUsersByEmails(emails: string[]): Promise<{
  resolvedAccounts: ResolvedAccountRecipient[];
  unresolvedEmails: string[];
}> {
  const normalized = normalizeEmailList(emails);
  if (normalized.length === 0) {
    return { resolvedAccounts: [], unresolvedEmails: [] };
  }

  const byEmail = new Map<string, ResolvedAccountRecipient>();
  const chunks: string[][] = [];
  for (let i = 0; i < normalized.length; i += 10) {
    chunks.push(normalized.slice(i, i + 10));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const q = query(collection(db, 'userProfiles'), where('email', 'in', chunk));
        const snap = await getDocs(q);
        snap.docs.forEach((d) => {
          const data = d.data() as any;
          const email = String(data.email || '').trim().toLowerCase();
          const uid = String(data.uid || d.id || '').trim();
          if (email && uid && !byEmail.has(email)) {
            byEmail.set(email, {
              uid,
              email,
              displayName: String(data.displayName || email.split('@')[0] || 'Member'),
            });
          }
        });
      } catch (err) {
        console.warn('[SharedItems] Account lookup notice:', err);
      }
    })
  );

  const resolvedAccounts = normalized
    .map((e) => byEmail.get(e))
    .filter((v): v is ResolvedAccountRecipient => Boolean(v));
  const unresolvedEmails = normalized.filter((e) => !byEmail.has(e));

  return { resolvedAccounts, unresolvedEmails };
}

function cleanMarkdownText(input: string): string {
  return input
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractActionsFromNoteOrCards(params: {
  text?: string;
  existingTakeaways?: Array<{ id?: string; text?: string; done?: boolean }>;
  canvasCards?: Array<{
    id?: string;
    title?: string;
    description?: string | null;
    tag?: string | null;
    columnId?: SharedActionColumnId;
    authorName?: string | null;
  }>;
}): SharedActionItem[] {
  const out: SharedActionItem[] = [];
  const seen = new Set<string>();

  if (Array.isArray(params.canvasCards) && params.canvasCards.length > 0) {
    params.canvasCards.forEach((card, idx) => {
      const title = cleanMarkdownText(String(card.title || ''));
      if (!title) return;
      const key = `${card.columnId || 'todo'}:${title.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      const col = card.columnId && ['ideas', 'todo', 'inprogress', 'decisions'].includes(card.columnId)
        ? card.columnId
        : 'todo';
      out.push({
        id: card.id || `act-${Date.now()}-${idx}`,
        text: title.slice(0, 280),
        ...(card.description ? { description: String(card.description).slice(0, 800) } : {}),
        ...(card.tag ? { tag: String(card.tag).slice(0, 60) } : {}),
        ...(card.authorName ? { owner: String(card.authorName).slice(0, 80) } : {}),
        columnId: col,
        done: col === 'decisions',
      });
    });
  }

  if (out.length === 0 && Array.isArray(params.existingTakeaways) && params.existingTakeaways.length > 0) {
    params.existingTakeaways.forEach((tk, idx) => {
      const text = cleanMarkdownText(String(tk?.text || ''));
      if (!text) return;
      const done = Boolean(tk?.done);
      out.push({
        id: tk?.id || `act-${Date.now()}-${idx}`,
        text: text.slice(0, 280),
        columnId: done ? 'decisions' : 'todo',
        done,
      });
    });
  }

  if (out.length === 0 && params.text) {
    const lines = String(params.text).split('\n');
    let section: SharedActionColumnId = 'todo';
    lines.forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line) return;
      if (/^#{1,3}\s+/i.test(line)) {
        const heading = line.toLowerCase();
        if (/decision/.test(heading) && !/action|next/.test(heading)) section = 'decisions';
        else if (/idea|spark|overview|summary/.test(heading)) section = 'ideas';
        else if (/progress/.test(heading)) section = 'inprogress';
        else section = 'todo';
        return;
      }
      if (/^[-*]\s*\[[ xX]?\]\s+/.test(line)) {
        const done = /^[-*]\s*\[[xX]\]\s+/.test(line);
        const text = cleanMarkdownText(line.replace(/^[-*]\s*\[[ xX]?\]\s+/, ''));
        if (text && !seen.has(text.toLowerCase())) {
          seen.add(text.toLowerCase());
          out.push({
            id: `act-${Date.now()}-${idx}`,
            text: text.slice(0, 280),
            columnId: done ? 'decisions' : 'todo',
            done,
          });
        }
        return;
      }
      if (/^([-*]|\d+\.)\s+/.test(line)) {
        const text = cleanMarkdownText(line.replace(/^([-*]|\d+\.)\s+/, ''));
        if (text && text.length >= 3 && !seen.has(text.toLowerCase())) {
          seen.add(text.toLowerCase());
          out.push({
            id: `act-${Date.now()}-${idx}`,
            text: text.slice(0, 280),
            columnId: section,
            done: section === 'decisions',
          });
        }
      }
    });
  }

  return out.slice(0, 150);
}

function generateShareId(kind: SharedItemKind): string {
  const prefix = kind === 'actions' ? 'act' : 'note';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export async function publishSharedWorkspaceItem(params: {
  ownerUser: User;
  existingShareId?: string | null;
  kind: SharedItemKind;
  title: string;
  content?: string | null;
  items?: SharedActionItem[];
  permission: SharedItemPermission;
  recipientEmails: string[];
  sourceNoteId?: string | null;
  roomId?: string | null;
}): Promise<{
  shareId: string;
  shareUrl: string;
  resolvedAccounts: ResolvedAccountRecipient[];
  unresolvedEmails: string[];
}> {
  const { ownerUser, kind, permission } = params;
  const shareId = (params.existingShareId || generateShareId(kind)).slice(0, 128);
  const nowMs = Date.now();
  const normalizedEmails = normalizeEmailList(params.recipientEmails);
  const { resolvedAccounts, unresolvedEmails } = await lookupRegisteredUsersByEmails(normalizedEmails);
  const recipientUids = resolvedAccounts
    .map((acc) => acc.uid)
    .filter((uid) => uid !== ownerUser.uid)
    .slice(0, 50);

  const cleanTitle = (params.title || (kind === 'actions' ? 'Shared Actions' : 'Shared Note')).trim().slice(0, 240);
  const cleanContent = params.content ? String(params.content).slice(0, 200000) : null;
  const cleanItems = Array.isArray(params.items)
    ? params.items.slice(0, 150).map((it, idx) => ({
        id: String(it.id || `item-${idx}`).slice(0, 80),
        text: String(it.text || '').trim().slice(0, 300),
        ...(it.description ? { description: String(it.description).slice(0, 1000) } : {}),
        ...(it.tag ? { tag: String(it.tag).slice(0, 60) } : {}),
        ...(it.owner ? { owner: String(it.owner).slice(0, 80) } : {}),
        columnId: (['ideas', 'todo', 'inprogress', 'decisions'].includes(it.columnId) ? it.columnId : 'todo') as SharedActionColumnId,
        done: Boolean(it.done),
      })).filter((it) => it.text.length > 0)
    : [];

  const ownerName = (ownerUser.displayName || ownerUser.email?.split('@')[0] || 'Member').slice(0, 120);
  const ownerEmail = ownerUser.email ? ownerUser.email.toLowerCase().slice(0, 200) : null;

  const docPayload: SharedWorkspaceItem = {
    id: shareId,
    kind,
    ownerUid: ownerUser.uid,
    ownerName,
    ownerEmail,
    title: cleanTitle || 'Shared Workspace Item',
    content: cleanContent,
    items: cleanItems,
    permission,
    recipientEmails: normalizedEmails,
    recipientUids,
    sourceNoteId: params.sourceNoteId ? String(params.sourceNoteId).slice(0, 128) : null,
    roomId: params.roomId ? String(params.roomId).slice(0, 128) : null,
    updatedByUid: ownerUser.uid,
    updatedByName: ownerName,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };

  await setDoc(doc(db, 'sharedItems', shareId), docPayload, { merge: true });

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const sharePath = `/shared/${shareId}`;
  const shareUrl = `${origin}${sharePath}`;

  if (recipientUids.length > 0) {
    const notifTitle =
      kind === 'actions'
        ? `${ownerName} shared actions: ${cleanTitle}`
        : `${ownerName} shared a note: ${cleanTitle}`;
    const notifMsg =
      permission === 'edit'
        ? 'You can view, edit with live sync, or save to your account.'
        : 'Open to preview or save a copy to your account.';

    await Promise.all(
      recipientUids.map((uid) =>
        addDoc(collection(db, 'notifications'), {
          userId: uid,
          type: kind === 'actions' ? 'shared_actions' : 'shared_note',
          title: notifTitle.slice(0, 140),
          message: notifMsg,
          shareId,
          url: sharePath,
          read: false,
          createdAt: serverTimestamp(),
        }).catch(() => {})
      )
    );

    try {
      const idToken = await ownerUser.getIdToken();
      await sendBackgroundPushNotification(idToken, {
        recipientUids,
        title: notifTitle.slice(0, 140),
        body: notifMsg,
        url: sharePath,
        tag: `shared-${shareId}`,
      });
    } catch {}
  }

  return {
    shareId,
    shareUrl,
    resolvedAccounts,
    unresolvedEmails,
  };
}

export async function updateSharedWorkspaceItemContent(params: {
  shareId: string;
  editorUser: User;
  isOwner: boolean;
  title: string;
  content?: string | null;
  items?: SharedActionItem[];
  permission?: SharedItemPermission;
}): Promise<void> {
  const editorName = (params.editorUser.displayName || params.editorUser.email?.split('@')[0] || 'Collaborator').slice(0, 120);
  const patch: Record<string, any> = {
    title: (params.title || 'Untitled').trim().slice(0, 240) || 'Untitled',
    content: params.content !== undefined ? (params.content ? String(params.content).slice(0, 200000) : null) : null,
    items: Array.isArray(params.items) ? params.items.slice(0, 150) : [],
    updatedByUid: params.editorUser.uid,
    updatedByName: editorName,
    updatedAtMs: Date.now(),
  };
  if (params.isOwner && params.permission) {
    patch.permission = params.permission;
  }
  await updateDoc(doc(db, 'sharedItems', params.shareId), patch);
}

export async function saveSharedItemToMyAccount(
  user: User,
  item: SharedWorkspaceItem
): Promise<{ savedKind: SharedItemKind; count: number }> {
  const authorName = (user.displayName || user.email?.split('@')[0] || 'Member').slice(0, 120);

  if (item.kind === 'actions') {
    const actionItems = Array.isArray(item.items) && item.items.length > 0
      ? item.items
      : extractActionsFromNoteOrCards({ text: item.content || item.title });

    const cardsToSave = actionItems.slice(0, 25);
    await Promise.all(
      cardsToSave.map((act) =>
        addDoc(collection(db, 'users', user.uid, 'canvas'), {
          columnId: act.columnId || (act.done ? 'decisions' : 'todo'),
          title: String(act.text || item.title).trim().slice(0, 300),
          description: act.description
            ? String(act.description).slice(0, 2000)
            : `Saved from ${item.ownerName || 'shared actions'}: ${item.title}`.slice(0, 2000),
          tag: (act.tag || item.title || 'Shared').slice(0, 60),
          authorName,
          createdAt: serverTimestamp(),
        })
      )
    );

    const summaryBody = cardsToSave
      .map((a) => `- [${a.done ? 'x' : ' '}] ${a.text}${a.owner ? ` (${a.owner})` : ''}`)
      .join('\n');

    await addDoc(collection(db, 'notes'), {
      uid: user.uid,
      title: item.title,
      body: summaryBody || item.content || '',
      sourceTitle: item.ownerName ? `Shared by ${item.ownerName}` : 'Shared Actions',
      type: 'note',
      roomId: item.roomId || '',
      sharedFromId: item.id,
      takeaways: cardsToSave.map((a, idx) => ({
        id: a.id || `tk-${Date.now()}-${idx}`,
        text: a.text,
        done: Boolean(a.done),
      })),
      isArchive: false,
      isTrash: false,
      color: '#ffffff',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return { savedKind: 'actions', count: cardsToSave.length };
  }

  const takeaways = Array.isArray(item.items)
    ? item.items.map((a, idx) => ({
        id: a.id || `tk-${Date.now()}-${idx}`,
        text: a.text,
        done: Boolean(a.done),
      }))
    : [];

  await addDoc(collection(db, 'notes'), {
    uid: user.uid,
    title: item.title,
    body: item.content || '',
    sourceTitle: item.ownerName ? `Shared by ${item.ownerName}` : 'Shared Note',
    type: 'note',
    roomId: item.roomId || '',
    sharedFromId: item.id,
    takeaways,
    isArchive: false,
    isTrash: false,
    color: '#ffffff',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return { savedKind: 'note', count: 1 };
}
