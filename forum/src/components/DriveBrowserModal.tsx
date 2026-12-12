import * as React from 'react';
import { useCallback, useEffect, useState } from 'react';
import {
  File,
  FileCode2,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Video,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { cn } from '../lib/utils';
import {
  DriveApiError,
  DriveFileItem,
  connectGoogleDrive,
  getDriveAuthState,
  listDriveFiles,
  subscribeDriveAuth,
} from '../utils/googleDriveSync';
import { formatWorkspaceBytes } from '../utils/workspaceStorage';

interface DriveBrowserModalProps {
  isOpen: boolean;
  isOnline: boolean;
  onClose: () => void;
  onSelectFile: (file: DriveFileItem) => Promise<void>;
}

function DriveItemIcon({ item }: { item: DriveFileItem }) {
  if (item.mimeType.startsWith('image/')) return <ImageIcon size={16} className="text-slate-600 shrink-0" />;
  if (item.mimeType === 'application/pdf' || item.isGoogleSlides) {
    return <File size={16} className="text-rose-600 shrink-0" />;
  }
  if (item.mimeType.startsWith('audio/')) return <Volume2 size={16} className="text-emerald-700 shrink-0" />;
  if (item.mimeType.startsWith('video/')) return <Video size={16} className="text-indigo-600 shrink-0" />;
  if (item.isTextEditable && !item.isGoogleDoc && !item.isGoogleSheet) {
    return <FileCode2 size={16} className="text-slate-600 shrink-0" />;
  }
  return <FileText size={16} className="text-slate-600 shrink-0" />;
}

function getDriveTypeLabel(item: DriveFileItem): string {
  if (item.isGoogleDoc) return 'Google Doc';
  if (item.isGoogleSheet) return 'Google Sheet';
  if (item.isGoogleSlides) return 'Google Slides (PDF preview)';
  if (item.mimeType === 'application/pdf') return 'PDF';
  if (item.mimeType.startsWith('image/')) return 'Image';
  if (item.mimeType.startsWith('audio/')) return 'Audio';
  if (item.mimeType.startsWith('video/')) return 'Video';
  return 'File';
}

export default function DriveBrowserModal({
  isOpen,
  isOnline,
  onClose,
  onSelectFile,
}: DriveBrowserModalProps) {
  const [driveAuth, setDriveAuth] = useState(() => getDriveAuthState());
  const [scopeFilter, setScopeFilter] = useState<'all' | 'komu'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [openingFileId, setOpeningFileId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    return subscribeDriveAuth(setDriveAuth);
  }, []);

  const loadFiles = useCallback(
    async (opts?: { append?: boolean; pageToken?: string }) => {
      if (!isOnline) {
        setErrorMsg('You are currently offline. Connect to the internet to browse Google Drive.');
        return;
      }
      if (!getDriveAuthState().connected) return;

      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await listDriveFiles({
          searchQuery,
          onlyKomuFolder: scopeFilter === 'komu',
          pageToken: opts?.pageToken,
        });
        setFiles((prev) => (opts?.append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err: any) {
        if (err instanceof DriveApiError && err.needsReauth) {
          setErrorMsg('Please connect Google Drive to browse your files.');
        } else {
          setErrorMsg(err?.message || 'Could not load Google Drive files.');
        }
      } finally {
        setIsLoading(false);
      }
    },
    [isOnline, scopeFilter, searchQuery]
  );

  useEffect(() => {
    if (!isOpen) return;
    if (driveAuth.connected && isOnline) {
      const timer = setTimeout(() => {
        void loadFiles();
      }, 180);
      return () => clearTimeout(timer);
    }
  }, [isOpen, driveAuth.connected, isOnline, scopeFilter, searchQuery, loadFiles]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !openingFileId) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, openingFileId, onClose]);

  if (!isOpen) return null;

  const handleConnectDrive = async () => {
    setIsConnecting(true);
    setErrorMsg(null);
    try {
      await connectGoogleDrive();
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user' && err?.code !== 'auth/cancelled-popup-request') {
        setErrorMsg(err?.message || 'Could not connect Google Drive.');
      }
    } finally {
      setIsConnecting(false);
    }
  };

  const handleOpen = async (item: DriveFileItem) => {
    if (openingFileId) return;
    setOpeningFileId(item.id);
    setErrorMsg(null);
    try {
      await onSelectFile(item);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || `Could not open "${item.name}".`);
    } finally {
      setOpeningFileId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[250] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-browser-title"
    >
      <div className="absolute inset-0" onClick={() => !openingFileId && onClose()} />
      <div className="relative z-10 w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-[24px] border border-[#EAE5F3] shadow-2xl flex flex-col max-h-[88dvh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#F0ECF7] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F5F1FC] flex items-center justify-center text-[#5B2E91] shrink-0">
              <HardDrive size={18} />
            </div>
            <div className="min-w-0">
              <h3 id="drive-browser-title" className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                Google Drive Files
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {driveAuth.connected
                  ? `Open a file to view, edit, and save changes back to Drive`
                  : 'Connect your Google account to access Drive files'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(openingFileId)}
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
            aria-label="Close Google Drive browser"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        {!isOnline ? (
          <div className="p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-[#F5F1FC] text-[#5B2E91] flex items-center justify-center mx-auto">
              <WifiOff size={22} />
            </div>
            <p className="text-sm font-semibold text-slate-900">No internet connection</p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
              Your already opened Drive files remain available locally in Workspace. Reconnect to browse more files from
              Google Drive.
            </p>
          </div>
        ) : !driveAuth.connected ? (
          <div className="p-8 sm:p-10 flex flex-col items-center text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-stone-100 text-slate-700 flex items-center justify-center">
              <FolderOpen size={22} />
            </div>
            <div className="space-y-1.5 max-w-sm">
              <h4 className="text-base font-semibold text-slate-900">Connect Google Drive</h4>
              <p className="text-xs text-slate-500 leading-relaxed">
                Browse your Drive folders, open documents and media right inside Komu Forum, and sync edits back to
                Drive.
              </p>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200/70 rounded-xl px-3.5 py-2 max-w-sm">
                {errorMsg}
              </p>
            )}

            <button
              type="button"
              onClick={handleConnectDrive}
              disabled={isConnecting}
              className="gsi-material-button inline-flex items-center justify-center gap-3 min-h-[44px] px-5 py-2.5 bg-white border border-neutral-300 hover:bg-stone-50 text-slate-800 rounded-xl text-sm font-medium shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              <svg
                version="1.1"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 48 48"
                className="w-5 h-5 shrink-0"
                style={{ display: 'block' }}
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{isConnecting ? 'Connecting…' : 'Sign in with Google'}</span>
            </button>
          </div>
        ) : (
          <>
            {/* Search & Scope Controls */}
            <div className="px-4 sm:px-5 py-3 bg-stone-50/70 border-b border-neutral-200/70 flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0">
              <div className="flex-1 flex items-center gap-2 px-3 py-2 bg-white border border-neutral-200 rounded-xl">
                <Search size={14} className="text-slate-400 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Drive files by name..."
                  className="w-full bg-transparent text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex p-1 bg-stone-200/70 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setScopeFilter('all')}
                    className={cn(
                      'min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      scopeFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    All Drive
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeFilter('komu')}
                    className={cn(
                      'min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                      scopeFilter === 'komu' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    Workspace Folder
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void loadFiles()}
                  disabled={isLoading}
                  className="min-w-[40px] min-h-[40px] flex items-center justify-center bg-white border border-neutral-200 hover:bg-stone-100 rounded-xl text-slate-600 cursor-pointer disabled:opacity-50"
                  title="Refresh Drive files"
                >
                  <RefreshCw size={15} className={isLoading ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="mx-5 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-2 shrink-0">
                <span>{errorMsg}</span>
                <button
                  type="button"
                  onClick={handleConnectDrive}
                  className="font-semibold underline whitespace-nowrap cursor-pointer"
                >
                  Reconnect
                </button>
              </div>
            )}

            {/* File List */}
            <div className="flex-1 overflow-y-auto divide-y divide-neutral-100 custom-scroll">
              {isLoading && files.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
                  <Loader2 size={20} className="animate-spin text-emerald-700" />
                  <span>Loading your Google Drive files…</span>
                </div>
              ) : files.length === 0 ? (
                <div className="py-12 px-6 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-800">No matching files found</p>
                  <p className="text-xs text-slate-500">
                    {scopeFilter === 'komu'
                      ? 'Files you sync from Komu Workspace will appear here, or switch to All Drive.'
                      : 'Try clearing your search filter or upload a file to sync it to Drive.'}
                  </p>
                </div>
              ) : (
                files.map((item) => {
                  const isOpening = openingFileId === item.id;
                  const modifiedStr = item.modifiedTime
                    ? new Date(item.modifiedTime).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })
                    : '';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={Boolean(openingFileId)}
                      onClick={() => void handleOpen(item)}
                      className="w-full px-5 py-3.5 min-h-[56px] flex items-center justify-between gap-3 text-left hover:bg-stone-50 active:bg-stone-100 transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-stone-100 flex items-center justify-center shrink-0">
                          <DriveItemIcon item={item} />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-medium text-slate-900 truncate">{item.name}</p>
                          <p className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5 tabular-nums">
                            <span>{getDriveTypeLabel(item)}</span>
                            {item.size ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{formatWorkspaceBytes(item.size)}</span>
                              </>
                            ) : null}
                            {modifiedStr ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Updated {modifiedStr}</span>
                              </>
                            ) : null}
                          </p>
                        </div>
                      </div>

                      <span className="shrink-0 text-xs font-medium text-emerald-700 whitespace-nowrap">
                        {isOpening ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-600">
                            <Loader2 size={14} className="animate-spin" />
                            Opening…
                          </span>
                        ) : (
                          'Open'
                        )}
                      </span>
                    </button>
                  );
                })
              )}

              {nextPageToken && (
                <div className="p-4 flex justify-center">
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => void loadFiles({ append: true, pageToken: nextPageToken })}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-stone-100 hover:bg-stone-200/70 text-xs font-medium text-slate-700 cursor-pointer disabled:opacity-50"
                  >
                    {isLoading ? 'Loading more…' : 'Load more files'}
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
