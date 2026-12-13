import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { isLikelyNetworkError } from './googleDriveSync';

export type WorkspaceFileKind = 'text' | 'image' | 'pdf' | 'audio' | 'video' | 'code';

export interface WorkspaceFileRecord {
  id: string;
  scopeKey: string;
  name: string;
  content: string; // plain text for text/code, or '' when stored in blob
  updatedAt: number;
  fileType?: WorkspaceFileKind;
  mimeType?: string;
  sizeBytes?: number;
  blob?: Blob;
  objectUrl?: string; // transient in-memory preview URL (not serialized)
  driveFileId?: string;
  driveWebViewLink?: string;
  driveSyncedAt?: number;
  driveModifiedTime?: string;
  driveParentId?: string;
  driveFolderPath?: string;
  isGoogleWorkspaceNative?: boolean;
  pendingCloudSync?: boolean;
  pendingDriveSync?: 'create' | 'update' | null;
  syncError?: string | null;
}

const DB_NAME = 'komu_workspace_v2';
const DB_VERSION = 1;
const STORE_FILES = 'files';

const memoryFallbackStore = new Map<string, WorkspaceFileRecord>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
const personalRoomsFallbackUsers = new Set<string>();

function makeCompositeKey(scopeKey: string, id: string): string {
  return `${scopeKey}::${id}`;
}

function openWorkspaceDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const idb = req.result;
          if (!idb.objectStoreNames.contains(STORE_FILES)) {
            const store = idb.createObjectStore(STORE_FILES, { keyPath: 'compositeKey' });
            store.createIndex('byScope', 'scopeKey', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export function isBinaryFileKind(fileType?: WorkspaceFileKind, name = ''): boolean {
  if (fileType === 'image' || fileType === 'pdf' || fileType === 'audio' || fileType === 'video') {
    return true;
  }
  const ext = (name.split('.').pop() || '').toLowerCase();
  return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'pdf', 'mp3', 'wav', 'ogg', 'm4a', 'aac', 'mp4', 'webm', 'mov'].includes(ext);
}

export function detectWorkspaceFileKind(name: string, mimeType = ''): WorkspaceFileKind {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (mimeType.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) {
    return 'image';
  }
  if (mimeType === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (mimeType.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac'].includes(ext)) {
    return 'audio';
  }
  if (mimeType.startsWith('video/') || ['mp4', 'webm', 'mov'].includes(ext)) {
    return 'video';
  }
  if (
    [
      'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx', 'json', 'jsonc',
      'py', 'pyw', 'html', 'htm', 'xml', 'svg', 'vue', 'svelte',
      'css', 'scss', 'sass', 'less', 'yaml', 'yml', 'toml', 'sh', 'bash', 'zsh', 'sql',
      'java', 'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'cs', 'csx',
      'kt', 'kts', 'go', 'rs', 'php', 'rb', 'swift', 'dart', 'md', 'mdx',
    ].includes(ext)
  ) {
    return 'code';
  }
  return 'text';
}

export function getWorkspaceFilePreviewUrl(file: WorkspaceFileRecord): string {
  if (file.objectUrl) return file.objectUrl;
  if (file.blob) {
    const url = URL.createObjectURL(file.blob);
    file.objectUrl = url;
    return url;
  }
  if (file.content && file.content.startsWith('data:')) {
    return file.content;
  }
  return '';
}

export function revokeWorkspaceFilePreviewUrl(file?: WorkspaceFileRecord | null) {
  if (!file?.objectUrl) return;
  try {
    URL.revokeObjectURL(file.objectUrl);
  } catch {
    // ignore
  }
  file.objectUrl = undefined;
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    const header = parts[0];
    const mimeMatch = header.match(/data:([^;]+)/);
    const mime = mimeMatch?.[1] || 'application/octet-stream';
    const isBase64 = header.includes(';base64');
    if (isBase64) {
      const binaryStr = atob(parts[1]);
      const len = binaryStr.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(parts[1])], { type: mime });
  } catch {
    return null;
  }
}

function toPersistableRecord(file: WorkspaceFileRecord) {
  const { objectUrl: _unused, ...rest } = file;
  return {
    ...rest,
    compositeKey: makeCompositeKey(file.scopeKey, file.id),
  };
}

export async function saveWorkspaceFileLocal(file: WorkspaceFileRecord): Promise<void> {
  const compositeKey = makeCompositeKey(file.scopeKey, file.id);
  memoryFallbackStore.set(compositeKey, file);

  const idb = await openWorkspaceDb();
  if (!idb) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_FILES, 'readwrite');
      const store = tx.objectStore(STORE_FILES);
      store.put(toPersistableRecord(file));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteWorkspaceFileLocal(scopeKey: string, id: string): Promise<void> {
  const compositeKey = makeCompositeKey(scopeKey, id);
  const existing = memoryFallbackStore.get(compositeKey);
  revokeWorkspaceFilePreviewUrl(existing);
  memoryFallbackStore.delete(compositeKey);

  const idb = await openWorkspaceDb();
  if (!idb) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).delete(compositeKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function migrateLegacyLocalStorage(scopeKey: string): Promise<WorkspaceFileRecord[]> {
  if (typeof window === 'undefined') return [];
  const legacyKey = `forum_workspace_files_${scopeKey}`;
  try {
    const raw = localStorage.getItem(legacyKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      localStorage.removeItem(legacyKey);
      return [];
    }

    const migrated: WorkspaceFileRecord[] = [];
    for (const item of parsed) {
      if (!item || !item.id || !item.name) continue;
      if (item.name === 'Untitled.txt' && !item.content && item.id === 'file-1') continue;

      const fileType = item.fileType || detectWorkspaceFileKind(item.name, item.mimeType || '');
      let blob: Blob | undefined;
      let content = typeof item.content === 'string' ? item.content : '';
      let sizeBytes = content.length;

      if (content.startsWith('data:')) {
        const converted = dataUrlToBlob(content);
        if (converted) {
          blob = converted;
          sizeBytes = converted.size;
          content = '';
        }
      }

      const record: WorkspaceFileRecord = {
        id: String(item.id),
        scopeKey,
        name: String(item.name),
        content,
        updatedAt: Number(item.updatedAt || Date.now()),
        fileType,
        mimeType: item.mimeType || blob?.type || undefined,
        sizeBytes,
        ...(blob ? { blob } : {}),
        pendingCloudSync: true,
      };
      if (record.blob) {
        record.objectUrl = URL.createObjectURL(record.blob);
      }
      migrated.push(record);
      await saveWorkspaceFileLocal(record);
    }

    // Free bloated localStorage entry once migrated to IndexedDB
    localStorage.removeItem(legacyKey);
    return migrated;
  } catch {
    return [];
  }
}

export async function loadWorkspaceFilesLocal(scopeKey: string): Promise<WorkspaceFileRecord[]> {
  const idb = await openWorkspaceDb();
  let results: WorkspaceFileRecord[] = [];

  if (idb) {
    results = await new Promise<WorkspaceFileRecord[]>((resolve) => {
      try {
        const tx = idb.transaction(STORE_FILES, 'readonly');
        const index = tx.objectStore(STORE_FILES).index('byScope');
        const req = index.getAll(IDBKeyRange.only(scopeKey));
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          const normalized: WorkspaceFileRecord[] = rows.map((r: any) => {
            const rec: WorkspaceFileRecord = {
              id: r.id,
              scopeKey: r.scopeKey,
              name: r.name,
              content: typeof r.content === 'string' ? r.content : '',
              updatedAt: Number(r.updatedAt || Date.now()),
              fileType: r.fileType,
              mimeType: r.mimeType,
              sizeBytes: r.sizeBytes,
              blob: r.blob instanceof Blob ? r.blob : undefined,
              driveFileId: r.driveFileId,
              driveWebViewLink: r.driveWebViewLink,
              driveSyncedAt: r.driveSyncedAt,
              driveModifiedTime: r.driveModifiedTime,
              driveParentId: r.driveParentId,
              driveFolderPath: r.driveFolderPath,
              isGoogleWorkspaceNative: Boolean(r.isGoogleWorkspaceNative),
              pendingCloudSync: Boolean(r.pendingCloudSync),
              pendingDriveSync: r.pendingDriveSync || null,
              syncError: r.syncError || null,
            };
            if (rec.blob) {
              const prevMem = memoryFallbackStore.get(makeCompositeKey(scopeKey, rec.id));
              rec.objectUrl = prevMem?.objectUrl || URL.createObjectURL(rec.blob);
            }
            memoryFallbackStore.set(makeCompositeKey(scopeKey, rec.id), rec);
            return rec;
          });
          resolve(normalized);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  } else {
    for (const val of memoryFallbackStore.values()) {
      if (val.scopeKey === scopeKey) results.push(val);
    }
  }

  const migrated = await migrateLegacyLocalStorage(scopeKey);
  if (migrated.length > 0) {
    const byId = new Map(results.map((r) => [r.id, r]));
    for (const m of migrated) {
      if (!byId.has(m.id)) {
        byId.set(m.id, m);
      }
    }
    results = Array.from(byId.values());
  }

  results.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return results;
}

function getFirestoreWorkspaceCollectionRef(scopeKey: string, userId?: string | null) {
  if (!scopeKey || scopeKey === 'local') return null;
  if (scopeKey.startsWith('personal-') && userId && !personalRoomsFallbackUsers.has(userId)) {
    return collection(db, 'users', userId, 'workspaceFiles');
  }
  return collection(db, 'rooms', scopeKey, 'workspaceFiles');
}

function getFirestoreWorkspaceDocRef(scopeKey: string, fileId: string, userId?: string | null) {
  if (!scopeKey || scopeKey === 'local') return null;
  if (scopeKey.startsWith('personal-') && userId && !personalRoomsFallbackUsers.has(userId)) {
    return doc(db, 'users', userId, 'workspaceFiles', fileId);
  }
  return doc(db, 'rooms', scopeKey, 'workspaceFiles', fileId);
}

export async function saveWorkspaceFileToFirestore(
  file: WorkspaceFileRecord,
  userId?: string | null
): Promise<'synced' | 'offline' | 'skipped'> {
  if (!file.scopeKey || file.scopeKey === 'local') return 'skipped';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline';
  }

  const isBinary = isBinaryFileKind(file.fileType, file.name) || Boolean(file.blob);
  const safeContent = isBinary ? '' : (file.content || '').slice(0, 420_000);
  const payload = {
    id: file.id.slice(0, 128),
    name: file.name.slice(0, 200),
    content: safeContent,
    updatedAt: Number(file.updatedAt || Date.now()),
    fileType: file.fileType || detectWorkspaceFileKind(file.name, file.mimeType || ''),
    mimeType: (file.mimeType || '').slice(0, 120),
    sizeBytes: Number(file.sizeBytes ?? (file.blob ? file.blob.size : safeContent.length)),
    storageKind: isBinary ? 'blob' : 'text',
    driveFileId: file.driveFileId || null,
    driveWebViewLink: file.driveWebViewLink || null,
    driveSyncedAt: file.driveSyncedAt || null,
    isGoogleWorkspaceNative: Boolean(file.isGoogleWorkspaceNative),
    updatedBy: userId || null,
  };

  try {
    const ref = getFirestoreWorkspaceDocRef(file.scopeKey, file.id, userId);
    if (!ref) return 'skipped';
    await setDoc(ref, payload, { merge: true });
    return 'synced';
  } catch (err: any) {
    const code = String(err?.code || '').toLowerCase();
    if (
      code === 'permission-denied' &&
      file.scopeKey.startsWith('personal-') &&
      userId &&
      !personalRoomsFallbackUsers.has(userId)
    ) {
      personalRoomsFallbackUsers.add(userId);
      try {
        await setDoc(doc(db, 'rooms', file.scopeKey, 'workspaceFiles', file.id), payload, { merge: true });
        return 'synced';
      } catch (fallbackErr) {
        return isLikelyNetworkError(fallbackErr) ? 'offline' : 'skipped';
      }
    }
    if (isLikelyNetworkError(err)) {
      return 'offline';
    }
    return 'skipped';
  }
}

export async function deleteWorkspaceFileFromFirestore(
  scopeKey: string,
  fileId: string,
  userId?: string | null
): Promise<void> {
  if (!scopeKey || scopeKey === 'local') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  try {
    const ref = getFirestoreWorkspaceDocRef(scopeKey, fileId, userId);
    if (!ref) return;
    await deleteDoc(ref);
  } catch (err: any) {
    const code = String(err?.code || '').toLowerCase();
    if (
      code === 'permission-denied' &&
      scopeKey.startsWith('personal-') &&
      userId &&
      !personalRoomsFallbackUsers.has(userId)
    ) {
      personalRoomsFallbackUsers.add(userId);
      await deleteDoc(doc(db, 'rooms', scopeKey, 'workspaceFiles', fileId)).catch(() => {});
    }
  }
}

export async function fetchWorkspaceFilesFromFirestore(
  scopeKey: string,
  userId?: string | null
): Promise<WorkspaceFileRecord[]> {
  if (!scopeKey || scopeKey === 'local') return [];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return [];

  const runRead = async (colRef: ReturnType<typeof collection>) => {
    const snap = await getDocs(query(colRef, limit(100)));
    return snap.docs.map((d) => {
      const data = d.data() as any;
      return {
        id: String(data.id || d.id),
        scopeKey,
        name: String(data.name || 'Untitled'),
        content: typeof data.content === 'string' ? data.content : '',
        updatedAt: Number(data.updatedAt || 0),
        fileType: data.fileType || detectWorkspaceFileKind(String(data.name || ''), String(data.mimeType || '')),
        mimeType: data.mimeType || undefined,
        sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : undefined,
        driveFileId: data.driveFileId || undefined,
        driveWebViewLink: data.driveWebViewLink || undefined,
        driveSyncedAt: typeof data.driveSyncedAt === 'number' ? data.driveSyncedAt : undefined,
        isGoogleWorkspaceNative: Boolean(data.isGoogleWorkspaceNative),
        pendingCloudSync: false,
      } as WorkspaceFileRecord;
    });
  };

  try {
    const colRef = getFirestoreWorkspaceCollectionRef(scopeKey, userId);
    if (!colRef) return [];
    return await runRead(colRef);
  } catch (err: any) {
    const code = String(err?.code || '').toLowerCase();
    if (
      code === 'permission-denied' &&
      scopeKey.startsWith('personal-') &&
      userId &&
      !personalRoomsFallbackUsers.has(userId)
    ) {
      personalRoomsFallbackUsers.add(userId);
      try {
        return await runRead(collection(db, 'rooms', scopeKey, 'workspaceFiles'));
      } catch {
        return [];
      }
    }
    return [];
  }
}

export function formatWorkspaceBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

const DRIVE_TREE_CACHE_KEY = 'forum_drive_tree_cache_v1';

export function loadDriveTreeCache(): Record<string, any[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(DRIVE_TREE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveDriveTreeCache(tree: Record<string, any[]>) {
  if (typeof window === 'undefined') return;
  try {
    // Cap cached folders to keep localStorage tiny and fast
    const entries = Object.entries(tree).slice(0, 40);
    localStorage.setItem(DRIVE_TREE_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // ignore storage quota errors
  }
}
