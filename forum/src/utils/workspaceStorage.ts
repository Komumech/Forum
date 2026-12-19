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

export type WorkspaceFileKind =
  | 'text'
  | 'code'
  | 'image'
  | 'pdf'
  | 'audio'
  | 'video'
  | 'spreadsheet'
  | 'document'
  | 'archive'
  | 'binary';

export interface WorkspaceFileRecord {
  id: string;
  scopeKey: string;
  name: string;
  content: string; // plain text for text/code/csv, or '' when stored in blob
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
  scanStatus?: 'clean' | 'warning' | 'blocked';
  scanFindings?: string[];
  sha256?: string;
  isRichHtml?: boolean;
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

const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic', 'heif', 'tif', 'tiff',
]);
const AUDIO_EXTS = new Set([
  'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba', 'wma', 'aiff', 'mid', 'midi',
]);
const VIDEO_EXTS = new Set([
  'mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi', 'ogv', '3gp', 'flv', 'wmv',
]);
const SPREADSHEET_TEXT_EXTS = new Set(['csv', 'tsv']);
const SPREADSHEET_BIN_EXTS = new Set(['xlsx', 'xlsm', 'xls', 'xlsb', 'ods']);
const DOCUMENT_BIN_EXTS = new Set(['docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'odp', 'pages', 'key', 'epub']);
const ARCHIVE_EXTS = new Set(['zip', 'jar', 'apk', 'ipa', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'rar', '7z', 'zst']);
const BINARY_EXTS = new Set([
  'exe', 'dll', 'so', 'dylib', 'bin', 'dat', 'wasm', 'class', 'pyc', 'pyo', 'o', 'a', 'obj', 'lib',
  'iso', 'dmg', 'pkg', 'deb', 'rpm', 'msi', 'ttf', 'otf', 'woff', 'woff2', 'eot', 'psd', 'ai',
  'sketch', 'fig', 'xd', 'blend', 'fbx', 'glb', 'gltf', 'stl', 'db', 'sqlite', 'sqlite3', 'db3',
  'mdb', 'accdb', 'lockb',
]);
const CODE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx', 'json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'geojson',
  'py', 'pyw', 'pyi', 'html', 'htm', 'xhtml', 'xml', 'xsl', 'xsd', 'plist', 'vue', 'svelte', 'astro',
  'css', 'scss', 'sass', 'less', 'styl', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'sql', 'psql',
  'java', 'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'cs', 'csx',
  'kt', 'kts', 'go', 'rs', 'php', 'phtml', 'rb', 'erb', 'swift', 'dart', 'lua', 'r', 'scala', 'sc',
  'clj', 'ex', 'exs', 'erl', 'hs', 'zig', 'nim', 'v', 'tf', 'tfvars', 'hcl', 'proto', 'graphql', 'gql',
  'prisma', 'sol', 'tex', 'bib', 'md', 'mdx', 'markdown', 'rst', 'adoc', 'diff', 'patch',
]);
const SPECIAL_TEXT_FILENAMES = new Set([
  'dockerfile', 'makefile', 'procfile', 'gemfile', 'rakefile', 'podfile', 'vagrantfile',
  'license', 'readme', '.env', '.gitignore', '.gitattributes', '.dockerignore', '.editorconfig',
  '.prettierrc', '.eslintrc', '.babelrc', '.npmrc',
]);

export function getFileExtension(name: string): string {
  const base = (name.split('/').pop() || name).trim().toLowerCase();
  if (!base.includes('.')) return '';
  return base.split('.').pop() || '';
}

export function isTextSpreadsheet(name: string, mimeType = ''): boolean {
  const ext = getFileExtension(name);
  const lowerMime = mimeType.toLowerCase();
  return SPREADSHEET_TEXT_EXTS.has(ext) || lowerMime === 'text/csv' || lowerMime === 'text/tab-separated-values';
}

export function isBinaryFileKind(fileType?: WorkspaceFileKind, name = '', mimeType = ''): boolean {
  if (
    fileType === 'image' ||
    fileType === 'pdf' ||
    fileType === 'audio' ||
    fileType === 'video' ||
    fileType === 'document' ||
    fileType === 'archive' ||
    fileType === 'binary'
  ) {
    return true;
  }
  if (fileType === 'spreadsheet') {
    return !isTextSpreadsheet(name, mimeType);
  }
  const ext = getFileExtension(name);
  return (
    IMAGE_EXTS.has(ext) ||
    ext === 'pdf' ||
    AUDIO_EXTS.has(ext) ||
    VIDEO_EXTS.has(ext) ||
    SPREADSHEET_BIN_EXTS.has(ext) ||
    DOCUMENT_BIN_EXTS.has(ext) ||
    ARCHIVE_EXTS.has(ext) ||
    BINARY_EXTS.has(ext)
  );
}

export function detectWorkspaceFileKind(name: string, mimeType = ''): WorkspaceFileKind {
  const base = (name.split('/').pop() || name).trim().toLowerCase();
  const ext = getFileExtension(base);
  const lowerMime = (mimeType || '').toLowerCase();

  if (lowerMime.startsWith('image/') || IMAGE_EXTS.has(ext)) {
    return 'image';
  }
  if (lowerMime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (lowerMime.startsWith('audio/') || AUDIO_EXTS.has(ext)) {
    return 'audio';
  }
  if (lowerMime.startsWith('video/') || VIDEO_EXTS.has(ext)) {
    return 'video';
  }
  if (
    SPREADSHEET_TEXT_EXTS.has(ext) ||
    SPREADSHEET_BIN_EXTS.has(ext) ||
    lowerMime === 'text/csv' ||
    lowerMime === 'text/tab-separated-values' ||
    lowerMime.includes('spreadsheetml') ||
    lowerMime === 'application/vnd.ms-excel' ||
    lowerMime === 'application/vnd.oasis.opendocument.spreadsheet' ||
    lowerMime === 'application/vnd.google-apps.spreadsheet'
  ) {
    return 'spreadsheet';
  }
  if (
    DOCUMENT_BIN_EXTS.has(ext) ||
    lowerMime.includes('wordprocessingml') ||
    lowerMime.includes('presentationml') ||
    lowerMime === 'application/msword' ||
    lowerMime === 'application/vnd.ms-powerpoint' ||
    lowerMime === 'application/rtf' ||
    lowerMime === 'text/rtf' ||
    lowerMime === 'application/epub+zip' ||
    lowerMime === 'application/vnd.oasis.opendocument.text' ||
    lowerMime === 'application/vnd.oasis.opendocument.presentation'
  ) {
    return 'document';
  }
  if (
    ARCHIVE_EXTS.has(ext) ||
    lowerMime === 'application/zip' ||
    lowerMime === 'application/x-zip-compressed' ||
    lowerMime === 'application/x-tar' ||
    lowerMime === 'application/gzip' ||
    lowerMime === 'application/x-7z-compressed' ||
    lowerMime === 'application/vnd.rar'
  ) {
    return 'archive';
  }
  if (
    BINARY_EXTS.has(ext) ||
    lowerMime === 'application/wasm' ||
    lowerMime.startsWith('font/') ||
    lowerMime === 'application/vnd.microsoft.portable-executable'
  ) {
    return 'binary';
  }
  if (
    CODE_EXTS.has(ext) ||
    SPECIAL_TEXT_FILENAMES.has(base) ||
    base.startsWith('.env.') ||
    base.startsWith('dockerfile.') ||
    lowerMime === 'application/json' ||
    lowerMime === 'application/javascript' ||
    lowerMime === 'text/javascript' ||
    lowerMime === 'application/xml' ||
    lowerMime === 'text/xml' ||
    lowerMime === 'text/html' ||
    lowerMime === 'text/css' ||
    lowerMime === 'text/markdown'
  ) {
    return 'code';
  }
  return 'text';
}

export async function inspectBlobIsBinary(blob: Blob): Promise<boolean> {
  try {
    const slice = blob.slice(0, 4096);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length === 0) return false;

    // Known magic byte headers (ZIP/Office/JAR, PDF, PNG, JPEG, GIF, GZIP, 7z, RAR, WASM, ELF)
    if (
      (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) ||
      (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) ||
      (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ||
      (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
      (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) ||
      (bytes[0] === 0x1f && bytes[1] === 0x8b) ||
      (bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf) ||
      (bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21) ||
      (bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d) ||
      (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46)
    ) {
      return true;
    }

    let controlCount = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b === 0) return true; // NUL byte strongly indicates binary
      if ((b < 0x09) || (b > 0x0d && b < 0x20)) {
        controlCount++;
      }
    }
    return controlCount / bytes.length > 0.08;
  } catch {
    return false;
  }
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
              scanStatus: r.scanStatus,
              scanFindings: Array.isArray(r.scanFindings) ? r.scanFindings : undefined,
              sha256: r.sha256,
              isRichHtml: Boolean(r.isRichHtml),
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

  const isBinary = isBinaryFileKind(file.fileType, file.name, file.mimeType) || Boolean(file.blob);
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
    ...(file.scanStatus ? { scanStatus: file.scanStatus } : {}),
    ...(file.sha256 ? { sha256: file.sha256.slice(0, 64) } : {}),
    ...(file.isRichHtml ? { isRichHtml: true } : {}),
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
        scanStatus: data.scanStatus || undefined,
        sha256: data.sha256 || undefined,
        isRichHtml: Boolean(data.isRichHtml),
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
