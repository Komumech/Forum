import { GoogleAuthProvider, User, signInWithPopup } from 'firebase/auth';
import { auth, driveGoogleProvider } from '../firebase';
import {
  WorkspaceFileKind,
  detectWorkspaceFileKind,
  inspectBlobIsBinary,
  isBinaryFileKind,
} from './workspaceStorage';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const DRIVE_WORKSPACE_FOLDER_NAME = 'Komu Forum Workspace';

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: number;
  modifiedTime?: string;
  webViewLink?: string;
  isGoogleDoc: boolean;
  isGoogleSheet: boolean;
  isGoogleSlides: boolean;
  isGoogleDrawing?: boolean;
  isShortcut?: boolean;
  shortcutDetails?: {
    targetId: string;
    targetMimeType: string;
  };
  isFolder: boolean;
  isTextEditable: boolean;
  isPreviewableMedia: boolean;
  parents?: string[];
}

export interface DriveAuthState {
  connected: boolean;
  userEmail: string | null;
  expiresAt: number;
}

// Persisted token cache across page reloads and meeting transitions
const STORAGE_KEY_TOKEN = 'forum_drive_access_token';
const STORAGE_KEY_EXP = 'forum_drive_token_expires_at';
const STORAGE_KEY_EMAIL = 'forum_drive_token_email';

let cachedDriveAccessToken: string | null = null;
let cachedDriveTokenExpiresAt = 0;
let cachedDriveEmail: string | null = null;
const workspaceFolderCacheByUid = new Map<string, string>();
const authListeners = new Set<(state: DriveAuthState) => void>();

function loadPersistedDriveToken() {
  if (typeof window === 'undefined') return;
  try {
    const exp = Number(sessionStorage.getItem(STORAGE_KEY_EXP) || localStorage.getItem(STORAGE_KEY_EXP) || 0);
    const token = sessionStorage.getItem(STORAGE_KEY_TOKEN) || localStorage.getItem(STORAGE_KEY_TOKEN);
    const email = sessionStorage.getItem(STORAGE_KEY_EMAIL) || localStorage.getItem(STORAGE_KEY_EMAIL);
    if (token && exp > Date.now()) {
      cachedDriveAccessToken = token;
      cachedDriveTokenExpiresAt = exp;
      cachedDriveEmail = email;
    }
  } catch {
    // ignore storage access issues
  }
}
loadPersistedDriveToken();

function emitAuthState() {
  const state = getDriveAuthState();
  authListeners.forEach((listener) => {
    try {
      listener(state);
    } catch {
      // ignore listener errors
    }
  });
}

export function getDriveAuthState(): DriveAuthState {
  if (!cachedDriveAccessToken && typeof window !== 'undefined') {
    loadPersistedDriveToken();
  }
  const valid = Boolean(cachedDriveAccessToken) && Date.now() < cachedDriveTokenExpiresAt;
  return {
    connected: valid,
    userEmail: valid ? cachedDriveEmail : null,
    expiresAt: valid ? cachedDriveTokenExpiresAt : 0,
  };
}

export function subscribeDriveAuth(listener: (state: DriveAuthState) => void): () => void {
  authListeners.add(listener);
  listener(getDriveAuthState());
  return () => {
    authListeners.delete(listener);
  };
}

export function setDriveAccessToken(token: string | null, email?: string | null, ttlMs = 52 * 60 * 1000) {
  if (!token) {
    clearDriveAccessToken();
    return;
  }
  cachedDriveAccessToken = token;
  cachedDriveTokenExpiresAt = Date.now() + ttlMs;
  cachedDriveEmail = email || auth.currentUser?.email || null;
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem(STORAGE_KEY_TOKEN, token);
      sessionStorage.setItem(STORAGE_KEY_EXP, String(cachedDriveTokenExpiresAt));
      if (cachedDriveEmail) sessionStorage.setItem(STORAGE_KEY_EMAIL, cachedDriveEmail);
      localStorage.setItem(STORAGE_KEY_TOKEN, token);
      localStorage.setItem(STORAGE_KEY_EXP, String(cachedDriveTokenExpiresAt));
      if (cachedDriveEmail) localStorage.setItem(STORAGE_KEY_EMAIL, cachedDriveEmail);
    } catch {}
  }
  emitAuthState();
}

export function clearDriveAccessToken() {
  cachedDriveAccessToken = null;
  cachedDriveTokenExpiresAt = 0;
  cachedDriveEmail = null;
  workspaceFolderCacheByUid.clear();
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.removeItem(STORAGE_KEY_TOKEN);
      sessionStorage.removeItem(STORAGE_KEY_EXP);
      sessionStorage.removeItem(STORAGE_KEY_EMAIL);
      localStorage.removeItem(STORAGE_KEY_TOKEN);
      localStorage.removeItem(STORAGE_KEY_EXP);
      localStorage.removeItem(STORAGE_KEY_EMAIL);
    } catch {}
  }
  emitAuthState();
}

export function getDriveAccessToken(): string | null {
  if (!cachedDriveAccessToken || Date.now() >= cachedDriveTokenExpiresAt) {
    if (cachedDriveAccessToken) {
      clearDriveAccessToken();
    }
    return null;
  }
  return cachedDriveAccessToken;
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err) return false;
  const msg = (
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : (err as any)?.message || ''
  ).toLowerCase();
  const code = String((err as any)?.code || '').toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'network-request-failed' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('offline') ||
    msg.includes('load failed') ||
    msg.includes('timed out') ||
    msg.includes('err_internet_disconnected')
  );
}

export class DriveApiError extends Error {
  status: number;
  needsReauth: boolean;
  isOffline: boolean;

  constructor(message: string, opts?: { status?: number; needsReauth?: boolean; isOffline?: boolean }) {
    super(message);
    this.name = 'DriveApiError';
    this.status = opts?.status ?? 0;
    this.needsReauth = Boolean(opts?.needsReauth);
    this.isOffline = Boolean(opts?.isOffline);
  }
}

export async function connectGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new DriveApiError('You appear to be offline. Connect to the internet to link Google Drive.', {
      isOffline: true,
    });
  }
  const result = await signInWithPopup(auth, driveGoogleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken;
  if (!token) {
    throw new DriveApiError('Google Drive permission was not granted. Please try again.');
  }
  setDriveAccessToken(token, result.user?.email || null);
  return { user: result.user, accessToken: token };
}

function requireToken(): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new DriveApiError('Offline: changes saved locally and queued for sync.', { isOffline: true });
  }
  const token = getDriveAccessToken();
  if (!token) {
    throw new DriveApiError('Google Drive is not connected yet.', { needsReauth: true, status: 401 });
  }
  return token;
}

async function driveJsonFetch<T = any>(url: string, init: RequestInit = {}): Promise<T> {
  const token = requireToken();
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        Authorization: `Bearer ${token}`,
      },
    });
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      throw new DriveApiError('Connection dropped while contacting Google Drive.', { isOffline: true });
    }
    throw new DriveApiError(err instanceof Error ? err.message : 'Drive request failed');
  }

  if (res.status === 401) {
    clearDriveAccessToken();
    throw new DriveApiError('Google Drive session expired. Reconnect Google Drive to continue.', {
      status: 401,
      needsReauth: true,
    });
  }

  if (!res.ok) {
    let message = `Google Drive returned status ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) message = errJson.error.message;
    } catch {
      // ignore json parse issue
    }
    throw new DriveApiError(message, { status: res.status });
  }

  if (res.status === 204) {
    return {} as T;
  }
  return (await res.json()) as T;
}

export function classifyDriveFile(raw: any): DriveFileItem {
  const mimeType = String(raw?.mimeType || 'application/octet-stream');
  const name = String(raw?.name || 'Untitled');
  const shortcutTargetMime = String(raw?.shortcutDetails?.targetMimeType || '');
  const effectiveMime =
    mimeType === 'application/vnd.google-apps.shortcut' && shortcutTargetMime
      ? shortcutTargetMime
      : mimeType;

  const isShortcut = mimeType === 'application/vnd.google-apps.shortcut';
  const isFolder = effectiveMime === 'application/vnd.google-apps.folder';
  const isGoogleDoc = effectiveMime === 'application/vnd.google-apps.document';
  const isGoogleSheet = effectiveMime === 'application/vnd.google-apps.spreadsheet';
  const isGoogleSlides = effectiveMime === 'application/vnd.google-apps.presentation';
  const isGoogleDrawing = effectiveMime === 'application/vnd.google-apps.drawing';

  const detectedKind = detectWorkspaceFileKind(name, effectiveMime);
  const isTextEditable =
    isGoogleDoc ||
    isGoogleSheet ||
    !isBinaryFileKind(detectedKind, name, effectiveMime);

  const isPreviewableMedia =
    isGoogleSlides ||
    isGoogleDrawing ||
    detectedKind === 'image' ||
    detectedKind === 'pdf' ||
    detectedKind === 'audio' ||
    detectedKind === 'video' ||
    detectedKind === 'document' ||
    detectedKind === 'spreadsheet' ||
    detectedKind === 'archive';

  return {
    id: String(raw?.id || ''),
    name,
    mimeType,
    size: raw?.size ? Number(raw.size) : undefined,
    modifiedTime: raw?.modifiedTime,
    webViewLink: raw?.webViewLink,
    isGoogleDoc,
    isGoogleSheet,
    isGoogleSlides,
    isGoogleDrawing,
    isShortcut,
    shortcutDetails:
      raw?.shortcutDetails?.targetId
        ? {
            targetId: String(raw.shortcutDetails.targetId),
            targetMimeType: shortcutTargetMime || 'application/octet-stream',
          }
        : undefined,
    isFolder,
    isTextEditable,
    isPreviewableMedia,
    parents: Array.isArray(raw?.parents) ? raw.parents.map(String) : undefined,
  };
}

export async function listDriveFolderChildren(
  folderId = 'root',
  options?: {
    searchQuery?: string;
    pageToken?: string;
  }
): Promise<{ items: DriveFileItem[]; nextPageToken?: string }> {
  const clauses: string[] = ['trashed = false'];
  const trimmedSearch = options?.searchQuery?.trim();

  if (trimmedSearch) {
    const escaped = trimmedSearch.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`name contains '${escaped}'`);
  } else {
    const safeFolderId = folderId.replace(/'/g, "\\'");
    clauses.push(`'${safeFolderId}' in parents`);
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,parents,shortcutDetails(targetId,targetMimeType))',
    orderBy: trimmedSearch ? 'folder,modifiedTime desc' : 'folder,name',
    pageSize: '100',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  if (options?.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const data = await driveJsonFetch<{ files?: any[]; nextPageToken?: string }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );

  const items = Array.isArray(data.files) ? data.files.map(classifyDriveFile) : [];
  items.sort((a, b) => {
    if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  return {
    items,
    nextPageToken: data.nextPageToken,
  };
}

export async function createDriveFolder(
  name: string,
  parentId?: string | null
): Promise<DriveFileItem> {
  const body: Record<string, any> = {
    name: name.trim(),
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId && parentId !== 'root') {
    body.parents = [parentId];
  }
  const created = await driveJsonFetch<any>(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,size,modifiedTime,webViewLink,parents',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return classifyDriveFile(created);
}

export async function listDriveFiles(options?: {
  searchQuery?: string;
  onlyKomuFolder?: boolean;
  pageToken?: string;
}): Promise<{ files: DriveFileItem[]; nextPageToken?: string }> {
  const clauses: string[] = [
    'trashed = false',
    "mimeType != 'application/vnd.google-apps.folder'",
  ];

  const trimmedSearch = options?.searchQuery?.trim();
  if (trimmedSearch) {
    const escaped = trimmedSearch.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    clauses.push(`name contains '${escaped}'`);
  }

  if (options?.onlyKomuFolder) {
    const folderId = await ensureKomuDriveFolder();
    if (folderId) {
      clauses.push(`'${folderId}' in parents`);
    }
  }

  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields:
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,parents,shortcutDetails(targetId,targetMimeType))',
    orderBy: 'modifiedTime desc',
    pageSize: '40',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  if (options?.pageToken) {
    params.set('pageToken', options.pageToken);
  }

  const data = await driveJsonFetch<{ files?: any[]; nextPageToken?: string }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );

  const items = Array.isArray(data.files) ? data.files.map(classifyDriveFile) : [];
  return {
    files: items,
    nextPageToken: data.nextPageToken,
  };
}

export async function ensureKomuDriveFolder(): Promise<string | null> {
  const uid = auth.currentUser?.uid || cachedDriveEmail || 'default';
  const cached = workspaceFolderCacheByUid.get(uid);
  if (cached) return cached;

  const q = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.folder' and name = '${DRIVE_WORKSPACE_FOLDER_NAME}' and trashed = false`
  );
  const existing = await driveJsonFetch<{ files?: Array<{ id: string }> }>(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`
  );

  if (existing.files && existing.files.length > 0) {
    const folderId = existing.files[0].id;
    workspaceFolderCacheByUid.set(uid, folderId);
    return folderId;
  }

  const created = await driveJsonFetch<{ id: string }>(
    'https://www.googleapis.com/drive/v3/files?fields=id,name',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: DRIVE_WORKSPACE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  if (created?.id) {
    workspaceFolderCacheByUid.set(uid, created.id);
    return created.id;
  }
  return null;
}

function xhrDownloadBlob(
  url: string,
  token: string,
  onProgress?: (pct: number) => void
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = 45000;
    xhr.responseType = 'blob';
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        onProgress?.(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onerror = () => {
      reject(new DriveApiError('Connection dropped while downloading file from Google Drive.', { isOffline: true }));
    };

    xhr.ontimeout = () => {
      reject(new DriveApiError('Download from Google Drive timed out.', { isOffline: true }));
    };

    xhr.onload = () => {
      if (xhr.status === 401) {
        clearDriveAccessToken();
        reject(new DriveApiError('Google Drive session expired. Reconnect Google Drive.', {
          status: 401,
          needsReauth: true,
        }));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new DriveApiError(`Could not download Drive file (status ${xhr.status}).`, { status: xhr.status }));
        return;
      }
      onProgress?.(100);
      resolve(xhr.response as Blob);
    };

    xhr.send();
  });
}

export interface DownloadedDriveFile {
  name: string;
  mimeType: string;
  fileType: WorkspaceFileKind;
  textContent?: string;
  blob?: Blob;
  isGoogleWorkspaceNative: boolean;
  webViewLink?: string;
  modifiedTime?: string;
}

export async function openDriveFileContent(
  file: DriveFileItem,
  onProgress?: (pct: number) => void,
  depth = 0
): Promise<DownloadedDriveFile> {
  const token = requireToken();
  onProgress?.(10);

  // Automatically resolve Google Drive shortcuts
  if (
    (file.isShortcut || file.mimeType === 'application/vnd.google-apps.shortcut') &&
    file.shortcutDetails?.targetId &&
    depth < 2
  ) {
    const targetRaw = await driveJsonFetch<any>(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.shortcutDetails.targetId)}?fields=id,name,mimeType,size,modifiedTime,webViewLink,parents,shortcutDetails(targetId,targetMimeType)&supportsAllDrives=true`
    );
    const resolvedTarget = classifyDriveFile(targetRaw);
    const result = await openDriveFileContent(resolvedTarget, onProgress, depth + 1);
    return {
      ...result,
      webViewLink: result.webViewLink || file.webViewLink,
    };
  }

  if (file.isGoogleDoc || file.mimeType === 'application/vnd.google-apps.document') {
    const blob = await xhrDownloadBlob(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain`,
      token,
      onProgress
    );
    const textContent = await blob.text();
    return {
      name: file.name,
      mimeType: file.mimeType,
      fileType: 'text',
      textContent,
      isGoogleWorkspaceNative: true,
      webViewLink: file.webViewLink,
      modifiedTime: file.modifiedTime,
    };
  }

  if (file.isGoogleSheet || file.mimeType === 'application/vnd.google-apps.spreadsheet') {
    const blob = await xhrDownloadBlob(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/csv`,
      token,
      onProgress
    );
    const textContent = await blob.text();
    return {
      name: file.name.toLowerCase().endsWith('.csv') ? file.name : `${file.name}.csv`,
      mimeType: file.mimeType,
      fileType: 'spreadsheet',
      textContent,
      isGoogleWorkspaceNative: true,
      webViewLink: file.webViewLink,
      modifiedTime: file.modifiedTime,
    };
  }

  if (file.isGoogleSlides || file.mimeType === 'application/vnd.google-apps.presentation') {
    const blob = await xhrDownloadBlob(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=application/pdf`,
      token,
      onProgress
    );
    return {
      name: file.name.toLowerCase().endsWith('.pdf') ? file.name : `${file.name}.pdf`,
      mimeType: 'application/pdf',
      fileType: 'pdf',
      blob,
      isGoogleWorkspaceNative: true,
      webViewLink: file.webViewLink,
      modifiedTime: file.modifiedTime,
    };
  }

  if (file.isGoogleDrawing || file.mimeType === 'application/vnd.google-apps.drawing') {
    const blob = await xhrDownloadBlob(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=image/png`,
      token,
      onProgress
    );
    return {
      name: file.name.toLowerCase().endsWith('.png') ? file.name : `${file.name}.png`,
      mimeType: 'image/png',
      fileType: 'image',
      blob,
      isGoogleWorkspaceNative: true,
      webViewLink: file.webViewLink,
      modifiedTime: file.modifiedTime,
    };
  }

  // Other non-exportable Google Workspace native types (Forms, Sites, Maps, Jamboard, etc.)
  if (file.mimeType.startsWith('application/vnd.google-apps.')) {
    return {
      name: file.name,
      mimeType: file.mimeType,
      fileType: 'binary',
      blob: new Blob([], { type: file.mimeType }),
      isGoogleWorkspaceNative: true,
      webViewLink: file.webViewLink,
      modifiedTime: file.modifiedTime,
    };
  }

  const blob = await xhrDownloadBlob(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
    token,
    onProgress
  );

  const resolvedMime = blob.type || file.mimeType || 'application/octet-stream';
  let kind = detectWorkspaceFileKind(file.name, resolvedMime);

  if (isBinaryFileKind(kind, file.name, resolvedMime)) {
    return {
      name: file.name,
      mimeType: resolvedMime,
      fileType: kind,
      blob,
      isGoogleWorkspaceNative: false,
      webViewLink: file.webViewLink,
      modifiedTime: file.modifiedTime,
    };
  }

  // Guard against binary files with missing or misleading extensions
  const looksBinary = await inspectBlobIsBinary(blob);
  if (looksBinary) {
    kind = 'binary';
    return {
      name: file.name,
      mimeType: resolvedMime,
      fileType: kind,
      blob,
      isGoogleWorkspaceNative: false,
      webViewLink: file.webViewLink,
      modifiedTime: file.modifiedTime,
    };
  }

  const textContent = await blob.text();
  return {
    name: file.name,
    mimeType: resolvedMime || 'text/plain',
    fileType: kind,
    textContent,
    isGoogleWorkspaceNative: false,
    webViewLink: file.webViewLink,
    modifiedTime: file.modifiedTime,
  };
}

export async function uploadNewFileToDrive(params: {
  name: string;
  mimeType?: string;
  textContent?: string;
  blob?: Blob;
  folderId?: string | null;
  onProgress?: (pct: number) => void;
}): Promise<{ id: string; name: string; webViewLink?: string; modifiedTime?: string }> {
  const token = requireToken();
  const resolvedFolderId =
    params.folderId === 'root'
      ? null
      : params.folderId ?? (await ensureKomuDriveFolder().catch(() => null));
  const contentMime = params.mimeType || params.blob?.type || 'text/plain; charset=utf-8';
  const payloadBlob = params.blob ?? new Blob([params.textContent ?? ''], { type: contentMime });

  const boundary = `komu_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const metadata: Record<string, any> = {
    name: params.name,
  };
  if (resolvedFolderId) {
    metadata.parents = [resolvedFolderId];
  }

  const multipartBody = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${contentMime}\r\n\r\n`,
      payloadBlob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,webViewLink',
      true
    );
    xhr.timeout = 45000;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        params.onProgress?.(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onerror = () => {
      reject(new DriveApiError('Connection dropped while uploading to Google Drive.', { isOffline: true }));
    };

    xhr.ontimeout = () => {
      reject(new DriveApiError('Upload to Google Drive timed out.', { isOffline: true }));
    };

    xhr.onload = () => {
      if (xhr.status === 401) {
        clearDriveAccessToken();
        reject(new DriveApiError('Google Drive session expired. Please reconnect Google Drive.', {
          status: 401,
          needsReauth: true,
        }));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        let msg = `Drive upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error?.message) msg = parsed.error.message;
        } catch {}
        reject(new DriveApiError(msg, { status: xhr.status }));
        return;
      }
      try {
        const result = JSON.parse(xhr.responseText);
        params.onProgress?.(100);
        resolve(result);
      } catch {
        reject(new DriveApiError('Invalid response from Google Drive upload.'));
      }
    };

    xhr.send(multipartBody);
  });
}

export async function updateDriveFileContent(params: {
  fileId: string;
  name?: string;
  mimeType?: string;
  textContent?: string;
  blob?: Blob;
  isGoogleWorkspaceNative?: boolean;
  onProgress?: (pct: number) => void;
}): Promise<{ id: string; name: string; webViewLink?: string; modifiedTime?: string }> {
  const token = requireToken();
  let uploadMime = params.mimeType || params.blob?.type || 'text/plain; charset=utf-8';
  if (params.isGoogleWorkspaceNative) {
    uploadMime = params.mimeType === 'application/vnd.google-apps.spreadsheet'
      ? 'text/csv; charset=utf-8'
      : 'text/plain; charset=utf-8';
  }
  const payloadBlob = params.blob ?? new Blob([params.textContent ?? ''], { type: uploadMime });

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'PATCH',
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(params.fileId)}?uploadType=media&fields=id,name,mimeType,size,modifiedTime,webViewLink`,
      true
    );
    xhr.timeout = 45000;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', uploadMime);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        params.onProgress?.(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onerror = () => {
      reject(new DriveApiError('Connection dropped while saving changes to Google Drive.', { isOffline: true }));
    };

    xhr.ontimeout = () => {
      reject(new DriveApiError('Saving changes to Google Drive timed out.', { isOffline: true }));
    };

    xhr.onload = () => {
      if (xhr.status === 401) {
        clearDriveAccessToken();
        reject(new DriveApiError('Google Drive session expired. Please reconnect Google Drive.', {
          status: 401,
          needsReauth: true,
        }));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        let msg = `Drive save failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error?.message) msg = parsed.error.message;
        } catch {}
        reject(new DriveApiError(msg, { status: xhr.status }));
        return;
      }
      try {
        const result = JSON.parse(xhr.responseText);
        params.onProgress?.(100);
        resolve(result);
      } catch {
        reject(new DriveApiError('Invalid response from Google Drive save.'));
      }
    };

    xhr.send(payloadBlob);
  });
}

export async function renameDriveFile(fileId: string, newName: string): Promise<void> {
  await driveJsonFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    }
  );
}

export async function getDriveFileMetadata(
  fileId: string
): Promise<{ id: string; name?: string; modifiedTime?: string; lastModifyingUser?: { displayName?: string } } | null> {
  try {
    return await driveJsonFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,modifiedTime,lastModifyingUser(displayName)`
    );
  } catch (err) {
    if (err instanceof DriveApiError && err.needsReauth) {
      throw err;
    }
    return null;
  }
}

export async function trashDriveFile(fileId: string): Promise<void> {
  await driveJsonFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,trashed`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }
  );
}
