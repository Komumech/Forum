import * as React from 'react';
import { createPortal } from 'react-dom';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Pencil,
  Eraser,
  Type,
  Minus,
  Square,
  Circle,
  Undo,
  Trash2,
  Download,
  FileText,
  Plus,
  Copy,
  Check,
  Folder,
  FolderOpen,
  FolderPlus,
  Search,
  X,
  Edit2,
  Upload,
  FileCode2,
  CopyCheck,
  Loader2,
  CornerDownLeft,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Maximize2,
  Minimize2,
  Image as ImageIcon,
  Volume2,
  Video,
  File,
  SlidersHorizontal,
  HardDrive,
  WifiOff,
  RefreshCw,
  ExternalLink,
  AlertCircle,
  CloudUpload,
  PanelLeftClose,
  PanelLeftOpen,
  WrapText,
  MoreHorizontal,
  Eye,
  Code2,
  FileSpreadsheet,
  Archive,
  Link2,
  ArrowUp,
  PenLine,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  AlignLeft,
} from 'lucide-react';
import CustomDropdown from './CustomDropdown';
import WorkspaceRichPreview from './WorkspaceRichPreview';
import RichDocumentEditor, {
  RichRemoteCursor,
  plainTextToRichHtml,
  rtfToRichHtml,
  sanitizeRichDocumentHtml,
} from './RichDocumentEditor';
import { scanFileForThreats, FileScanStatus } from '../utils/fileSecurityScan';
import {
  LANGUAGE_OPTIONS,
  SyntaxLanguage,
  TOKEN_COLOR_MAP,
  detectLanguageFromFilename,
  getLanguageLabel,
  tokenizeCode,
} from '../utils/codeSyntaxHighlight';
import { cn } from '../lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import { collection, doc, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { useAiModels } from '../hooks/useAiModels';
import { AiModelSelector } from './AiModelSelector';
import {
  WhiteboardShape,
  WhiteboardSavePolicy,
  WhiteboardTabDoc,
  deleteRoomWhiteboardTab,
  saveRoomWhiteboardTab,
  saveRoomWhiteboardWorkspace,
  saveUserWhiteboardSnapshot,
} from '../utils/whiteboardSync';
import {
  DriveApiError,
  DriveFileItem,
  connectGoogleDrive,
  createDriveFolder,
  getDriveAuthState,
  getDriveFileMetadata,
  isLikelyNetworkError,
  listDriveFolderChildren,
  openDriveFileContent,
  renameDriveFile,
  subscribeDriveAuth,
  trashDriveFile,
  updateDriveFileContent,
  uploadNewFileToDrive,
} from '../utils/googleDriveSync';
import {
  WorkspaceFileRecord,
  deleteWorkspaceFileFromFirestore,
  deleteWorkspaceFileLocal,
  detectWorkspaceFileKind,
  fetchWorkspaceFilesFromFirestore,
  formatWorkspaceBytes,
  getFileExtension,
  getWorkspaceFilePreviewUrl,
  inspectBlobIsBinary,
  isBinaryFileKind,
  isTextSpreadsheet,
  loadDriveTreeCache,
  loadWorkspaceFilesLocal,
  revokeWorkspaceFilePreviewUrl,
  saveDriveTreeCache,
  saveWorkspaceFileLocal,
  saveWorkspaceFileToFirestore,
} from '../utils/workspaceStorage';
import DriveConfirmModal, { DriveConfirmAction } from './DriveConfirmModal';

export interface WorkspaceFile extends WorkspaceFileRecord {}

export interface RemoteCursor extends RichRemoteCursor {
  line: number;
  col: number;
}

interface WhiteboardRemoteCursor {
  senderId: string;
  name: string;
  color: string;
  boardId: string;
  x: number;
  y: number;
  tool?: string;
  lastSeen: number;
}

const COLLABORATOR_PALETTE = [
  '#0f766e',
  '#2563eb',
  '#b45309',
  '#be123c',
  '#6d28d9',
  '#047857',
  '#c2410c',
  '#0369a1',
];

function getCollaboratorColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return COLLABORATOR_PALETTE[Math.abs(hash) % COLLABORATOR_PALETTE.length];
}

function isRichCapableFile(file: WorkspaceFile): boolean {
  if (file.isRichHtml) return true;
  const ext = getFileExtension(file.name);
  return ['html', 'htm', 'md', 'markdown', 'txt', 'rtf', 'doc'].includes(ext);
}

function shouldDefaultToRichEditor(file: WorkspaceFile): boolean {
  if (file.isRichHtml) return true;
  const ext = getFileExtension(file.name);
  return ['html', 'htm', 'rtf'].includes(ext);
}

type Shape = WhiteboardShape;

type UploadTaskStage =
  | 'queued'
  | 'scanning'
  | 'reading'
  | 'saving'
  | 'uploading_drive'
  | 'downloading_drive'
  | 'done'
  | 'offline_queued'
  | 'blocked'
  | 'error';

interface UploadTaskItem {
  id: string;
  name: string;
  sizeBytes: number;
  progress: number;
  stage: UploadTaskStage;
  error?: string;
  scanStatus?: FileScanStatus;
  targetFileId?: string;
}

interface QueuedRawFile {
  taskId: string;
  file: File;
  targetDriveFolderId?: string | null;
  targetDriveFolderPath?: string;
}

interface JointWorkspaceProps {
  meetingId?: string;
  meetingTitle?: string;
  isHost?: boolean;
  hostId?: string;
  hostName?: string;
  whiteboardSavePolicy?: WhiteboardSavePolicy;
  remoteParticipants?: any[];
  localParticipant?: any;
  user?: any;
  onBroadcast?: (data: any) => void;
  incomingBroadcast?: any;
  defaultMode?: 'editor' | 'whiteboard';
  variant?: 'embedded' | 'modal';
  onBack?: () => void;
  onClose?: () => void;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 16));
}

function readTextFileWithProgress(file: File, onProgress: (pct: number) => void): Promise<string> {
  if (file.size < 128 * 1024) {
    onProgress(35);
    return file.text().then((txt) => {
      onProgress(48);
      return txt;
    });
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    let lastEmit = 0;
    reader.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const now = Date.now();
        if (now - lastEmit < 80) return;
        lastEmit = now;
        onProgress(Math.min(48, Math.max(8, Math.round((evt.loaded / evt.total) * 48))));
      }
    };
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      onProgress(48);
      resolve(String(reader.result || ''));
    };
    reader.readAsText(file);
  });
}

function NeutralFileIcon({ name, fileType, size = 15 }: { name: string; fileType?: string; size?: number }) {
  const ext = getFileExtension(name);
  if (fileType === 'image' || ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif', 'heic', 'heif', 'tif', 'tiff'].includes(ext)) {
    return <ImageIcon size={size} className="text-slate-500 shrink-0" />;
  }
  if (fileType === 'pdf' || ext === 'pdf') {
    return <File size={size} className="text-rose-600/85 shrink-0" />;
  }
  if (fileType === 'audio' || ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'weba', 'wma'].includes(ext)) {
    return <Volume2 size={size} className="text-slate-600 shrink-0" />;
  }
  if (fileType === 'video' || ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi', 'ogv', '3gp'].includes(ext)) {
    return <Video size={size} className="text-slate-600 shrink-0" />;
  }
  if (fileType === 'spreadsheet' || ['csv', 'tsv', 'xlsx', 'xlsm', 'xls', 'xlsb', 'ods'].includes(ext)) {
    return <FileSpreadsheet size={size} className="text-emerald-700/80 shrink-0" />;
  }
  if (fileType === 'archive' || ['zip', 'jar', 'apk', 'tar', 'gz', 'tgz', 'rar', '7z'].includes(ext)) {
    return <Archive size={size} className="text-amber-700/80 shrink-0" />;
  }
  if (fileType === 'document' || ['docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'odp', 'epub'].includes(ext)) {
    return <FileText size={size} className="text-slate-700 shrink-0" />;
  }
  if (fileType === 'binary') {
    return <File size={size} className="text-slate-500 shrink-0" />;
  }
  if (
    fileType === 'code' ||
    [
      'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx', 'json', 'jsonc', 'json5',
      'py', 'pyw', 'html', 'htm', 'xml', 'svg', 'vue', 'svelte', 'astro',
      'css', 'scss', 'sass', 'less', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env',
      'sh', 'bash', 'zsh', 'sql', 'java', 'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx',
      'cs', 'csx', 'kt', 'kts', 'go', 'rs', 'php', 'rb', 'swift', 'dart', 'lua', 'r', 'scala',
      'tf', 'proto', 'graphql', 'prisma',
    ].includes(ext)
  ) {
    return <FileCode2 size={size} className="text-slate-600 shrink-0" />;
  }
  return <FileText size={size} className="text-slate-500 shrink-0" />;
}

function GoogleMarkIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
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
  );
}

export default function JointWorkspace({
  meetingId,
  meetingTitle,
  isHost = false,
  hostId,
  hostName,
  whiteboardSavePolicy = 'host_only',
  localParticipant,
  user,
  onBroadcast,
  incomingBroadcast,
  defaultMode = 'editor',
  variant = 'modal',
  onBack,
  onClose,
  isMaximized = false,
  onToggleMaximize,
}: JointWorkspaceProps) {
  const scopeKey = meetingId || 'local';
  const [mode, setMode] = useState<'editor' | 'whiteboard'>(defaultMode);

  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const filesRef = useRef<WorkspaceFile[]>([]);
  filesRef.current = files;

  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [activeFileId, setActiveFileId] = useState<string>('');
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');

  // Connection & Sync state
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [driveAuth, setDriveAuth] = useState(() => getDriveAuthState());
  const [autoSyncToDrive, setAutoSyncToDrive] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('forum_workspace_drive_autosync');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [workspaceNotice, setWorkspaceNotice] = useState<{
    text: string;
    tone: 'info' | 'success' | 'warning' | 'error';
  } | null>(null);

  // Inline Google Drive folder tree state
  const [driveTreeByFolder, setDriveTreeByFolder] = useState<Record<string, DriveFileItem[]>>(() => {
    const cached = loadDriveTreeCache();
    return cached as Record<string, DriveFileItem[]>;
  });
  const driveTreeRef = useRef(driveTreeByFolder);
  driveTreeRef.current = driveTreeByFolder;

  const [expandedDriveFolders, setExpandedDriveFolders] = useState<Set<string>>(() => new Set(['root']));
  const [loadingDriveFolders, setLoadingDriveFolders] = useState<Set<string>>(() => new Set());
  const [driveFolderErrors, setDriveFolderErrors] = useState<Record<string, string>>({});
  const [selectedDriveFolder, setSelectedDriveFolder] = useState<{
    id: string;
    name: string;
    path: string;
  } | null>(null);
  const [openingDriveItemId, setOpeningDriveItemId] = useState<string | null>(null);
  const [openingDriveProgress, setOpeningDriveProgress] = useState<number>(0);

  // Global Drive search results when user types in search box
  const [driveSearchItems, setDriveSearchItems] = useState<DriveFileItem[] | null>(null);
  const [isSearchingDrive, setIsSearchingDrive] = useState(false);

  // Inline folder creation
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [isSubmittingFolder, setIsSubmittingFolder] = useState(false);

  // Upload queue with live per-file progress
  const [uploadTasks, setUploadTasks] = useState<UploadTaskItem[]>([]);
  const [isUploadPanelExpanded, setIsUploadPanelExpanded] = useState(true);
  const rawUploadQueueRef = useRef<QueuedRawFile[]>([]);
  const isUploadWorkerRunningRef = useRef(false);
  const pendingUploadFolderRef = useRef<{ id: string; path: string } | null>(null);

  // Confirmation modal state
  const [confirmAction, setConfirmAction] = useState<DriveConfirmAction | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);

  // Explorer & Editor state
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreatingFile, setIsCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [editingFileName, setEditingFileName] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [localSaveState, setLocalSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const splitContainerRef = useRef<HTMLDivElement>(null);
  const resizerHandleRef = useRef<HTMLDivElement>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);
  const [filesWidthPx, setFilesWidthPx] = useState<number>(() => {
    if (typeof window === 'undefined') return 224;
    try {
      const saved = Number(localStorage.getItem('forum_workspace_split_width_v1'));
      if (Number.isFinite(saved) && saved >= 160 && saved <= 480) {
        return Math.round(saved);
      }
    } catch {}
    return 224;
  });
  const [isExplorerCollapsed, setIsExplorerCollapsed] = useState(false);
  const [isDesktopMd, setIsDesktopMd] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const filesWidthRef = useRef(filesWidthPx);
  filesWidthRef.current = filesWidthPx;
  const activePointerIdRef = useRef<number | null>(null);

  // Code / Text Editor Enhancements & Progressive Menus
  const [languageOverrides, setLanguageOverrides] = useState<Record<string, SyntaxLanguage>>({});
  const [wordWrapPref, setWordWrapPref] = useState<Record<string, boolean>>({});
  const [textViewModeById, setTextViewModeById] = useState<Record<string, 'edit' | 'rich' | 'preview'>>({});
  const [isRenamingHeaderFile, setIsRenamingHeaderFile] = useState(false);
  const [headerRenameDraft, setHeaderRenameDraft] = useState('');
  const [isFileActionsOpen, setIsFileActionsOpen] = useState(false);
  const [mobileRowMenuFile, setMobileRowMenuFile] = useState<WorkspaceFile | null>(null);
  const fileActionsMenuRef = useRef<HTMLDivElement>(null);

  // Pop-out / Drag-out standalone document window (no file explorer sidebar)
  const [poppedOutFileId, setPoppedOutFileId] = useState<string | null>(null);
  const [isPopoutMaximized, setIsPopoutMaximized] = useState(false);
  const [popoutPos, setPopoutPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(24, Math.round((window.innerWidth - 880) / 2)) : 64,
    y: typeof window !== 'undefined' ? Math.max(24, Math.round((window.innerHeight - 620) / 2)) : 48,
  }));
  const [isPopoutDropTarget, setIsPopoutDropTarget] = useState(false);
  const popoutDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const draggedFileIdRef = useRef<string | null>(null);

  // Minimalist AI Assistance State
  const {
    selectedModel: selectedAiModel,
    setSelectedModel: setSelectedAiModel,
    models: aiModels,
    activeModel: activeAiModel,
    refreshStatus: refreshAiStatus,
  } = useAiModels();
  const [isAIAssistOpen, setIsAIAssistOpen] = useState(false);
  const [isAIMinimized, setIsAIMinimized] = useState(false);
  const [isAiDockHovered, setIsAiDockHovered] = useState(false);
  const [isAiInputFocused, setIsAiInputFocused] = useState(false);
  const [isAiMenuOpen, setIsAiMenuOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<string | null>(null);
  const [aiResultMeta, setAiResultMeta] = useState<string | null>(null);
  const [aiAction, setAiAction] = useState<string>('');
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const aiMinimizeTimerRef = useRef<number | null>(null);
  const aiDockRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isAiMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (aiDockRef.current && !aiDockRef.current.contains(e.target as Node)) {
        setIsAiMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isAiMenuOpen]);

  useEffect(() => {
    if (aiMinimizeTimerRef.current) {
      clearTimeout(aiMinimizeTimerRef.current);
      aiMinimizeTimerRef.current = null;
    }
    if (
      isAIAssistOpen &&
      !isAIMinimized &&
      !isAiDockHovered &&
      !isAiInputFocused &&
      !isAiMenuOpen &&
      !aiPrompt.trim() &&
      !aiResult &&
      !aiLoading &&
      !aiNotice
    ) {
      aiMinimizeTimerRef.current = window.setTimeout(() => {
        setIsAIMinimized(true);
      }, 900);
    }
    return () => {
      if (aiMinimizeTimerRef.current) {
        clearTimeout(aiMinimizeTimerRef.current);
        aiMinimizeTimerRef.current = null;
      }
    };
  }, [
    isAIAssistOpen,
    isAIMinimized,
    isAiDockHovered,
    isAiInputFocused,
    isAiMenuOpen,
    aiPrompt,
    aiResult,
    aiLoading,
    aiNotice,
  ]);

  // Remote cursors (documents + whiteboard)
  const [remoteCursors, setRemoteCursors] = useState<Map<string, RemoteCursor>>(new Map());
  const [wbRemoteCursors, setWbRemoteCursors] = useState<Map<string, WhiteboardRemoteCursor>>(new Map());
  const lastWbCursorEmitRef = useRef<number>(0);
  const isCodeTypingRef = useRef<boolean>(false);
  const codeTypingTimerRef = useRef<number | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileUploadInputRef = useRef<HTMLInputElement>(null);
  const localSaveTimersRef = useRef<Map<string, number>>(new Map());
  const cloudSaveTimersRef = useRef<Map<string, number>>(new Map());
  const dirtyTextFilesRef = useRef<Map<string, WorkspaceFile>>(new Map());
  const noticeTimerRef = useRef<number | null>(null);
  const textCommitGuardRef = useRef(false);

  const showNotice = useCallback(
    (text: string, tone: 'info' | 'success' | 'warning' | 'error' = 'info', durationMs = 4200) => {
      setWorkspaceNotice({ text, tone });
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
      if (durationMs > 0) {
        noticeTimerRef.current = window.setTimeout(() => {
          setWorkspaceNotice(null);
        }, durationMs);
      }
    },
    []
  );

  // Subscribe to Google Drive in-memory auth state
  useEffect(() => {
    return subscribeDriveAuth(setDriveAuth);
  }, []);

  // Network online / offline monitoring
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Load a specific Google Drive folder into tree state & cache metadata
  const loadDriveFolder = useCallback(
    async (folderId: string) => {
      if (!getDriveAuthState().connected || !isOnline) return;
      setLoadingDriveFolders((prev) => {
        const next = new Set(prev);
        next.add(folderId);
        return next;
      });
      setDriveFolderErrors((prev) => {
        if (!prev[folderId]) return prev;
        const copy = { ...prev };
        delete copy[folderId];
        return copy;
      });

      try {
        const res = await listDriveFolderChildren(folderId);
        setDriveTreeByFolder((prev) => {
          const next = { ...prev, [folderId]: res.items };
          saveDriveTreeCache(next);
          return next;
        });
      } catch (err: any) {
        if (isLikelyNetworkError(err)) {
          setIsOnline(false);
        } else if (err instanceof DriveApiError && err.needsReauth) {
          showNotice('Google Drive session expired — click Sign in with Google to reconnect.', 'warning');
        } else {
          setDriveFolderErrors((prev) => ({
            ...prev,
            [folderId]: err?.message || 'Could not load folder',
          }));
        }
      } finally {
        setLoadingDriveFolders((prev) => {
          const next = new Set(prev);
          next.delete(folderId);
          return next;
        });
      }
    },
    [isOnline, showNotice]
  );

  // Auto-load My Drive root (and any currently expanded folders) once Drive is connected
  useEffect(() => {
    if (!driveAuth.connected || !isOnline) return;
    void loadDriveFolder('root');
  }, [driveAuth.connected, isOnline, loadDriveFolder]);

  // Debounced Drive search when searchQuery is non-empty and Drive is connected
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !driveAuth.connected || !isOnline) {
      setDriveSearchItems(null);
      setIsSearchingDrive(false);
      return;
    }

    let cancelled = false;
    setIsSearchingDrive(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await listDriveFolderChildren('root', { searchQuery: q });
        if (!cancelled) {
          setDriveSearchItems(res.items);
        }
      } catch (err: any) {
        if (!cancelled) {
          if (isLikelyNetworkError(err)) setIsOnline(false);
          setDriveSearchItems([]);
        }
      } finally {
        if (!cancelled) setIsSearchingDrive(false);
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, driveAuth.connected, isOnline]);

  // Hydrate files from IndexedDB first (instant, works offline), then merge Firestore records when online
  useEffect(() => {
    let cancelled = false;
    setIsInitialLoading(true);

    const hydrate = async () => {
      const localList = await loadWorkspaceFilesLocal(scopeKey);
      if (cancelled) return;

      setFiles(localList);
      if (localList.length > 0) {
        setActiveFileId((prev) => (prev && localList.some((f) => f.id === prev) ? prev : localList[0].id));
        setMobileView('editor');
      } else {
        setActiveFileId('');
        setMobileView('list');
      }
      setIsInitialLoading(false);

      if (scopeKey !== 'local' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        const remoteList = await fetchWorkspaceFilesFromFirestore(scopeKey, user?.uid);
        if (cancelled || remoteList.length === 0) return;

        setFiles((currentLocal) => {
          const mergedMap = new Map<string, WorkspaceFile>();
          for (const lf of currentLocal) {
            mergedMap.set(lf.id, lf);
          }

          let changed = false;
          for (const rf of remoteList) {
            const existing = mergedMap.get(rf.id);
            if (!existing) {
              mergedMap.set(rf.id, rf);
              void saveWorkspaceFileLocal(rf);
              changed = true;
            } else {
              const hasUnsyncedLocal = Boolean(existing.pendingCloudSync || existing.pendingDriveSync);
              if (!hasUnsyncedLocal && rf.updatedAt > existing.updatedAt) {
                const updatedRec: WorkspaceFile = {
                  ...existing,
                  ...rf,
                  blob: existing.blob,
                  objectUrl: existing.objectUrl,
                  content: existing.blob ? '' : rf.content,
                };
                mergedMap.set(rf.id, updatedRec);
                void saveWorkspaceFileLocal(updatedRec);
                changed = true;
              }
            }
          }

          if (!changed) return currentLocal;
          return Array.from(mergedMap.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        });
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
    };
  }, [scopeKey, user?.uid]);

  // Flush any pending debounced text saves on unmount / pagehide so zero offline edits are lost
  const flushDirtyTextSaves = useCallback(() => {
    for (const timer of localSaveTimersRef.current.values()) {
      clearTimeout(timer);
    }
    localSaveTimersRef.current.clear();

    for (const file of dirtyTextFilesRef.current.values()) {
      void saveWorkspaceFileLocal(file);
    }
    dirtyTextFilesRef.current.clear();
  }, []);

  useEffect(() => {
    const onPageHide = () => flushDirtyTextSaves();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      flushDirtyTextSaves();
      for (const t of cloudSaveTimersRef.current.values()) {
        clearTimeout(t);
      }
      cloudSaveTimersRef.current.clear();
      filesRef.current.forEach((f) => revokeWorkspaceFilePreviewUrl(f));
    };
  }, [flushDirtyTextSaves]);

  // Track desktop vs mobile breakpoint accurately so sidebar width never clashes with mobile flex-1
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 768px)');
    const sync = () => setIsDesktopMd(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Reset cursor, menus & inline rename when switching active document
  useEffect(() => {
    setCursorPos({ line: 1, col: 1 });
    setIsRenamingHeaderFile(false);
    setIsFileActionsOpen(false);
  }, [activeFileId]);

  // Dismiss desktop file actions popover on outside click or Escape
  useEffect(() => {
    if (!isFileActionsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (fileActionsMenuRef.current && !fileActionsMenuRef.current.contains(e.target as Node)) {
        setIsFileActionsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFileActionsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isFileActionsOpen]);

  // Split pane drag resize (pointer-captured & smooth across textareas / iframes)
  useEffect(() => {
    if (!isResizingSplit) return;

    const updateFromClientX = (clientX: number) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const maxAllowed = Math.max(200, Math.min(480, rect.width - 280));
      const next = Math.round(Math.max(168, Math.min(maxAllowed, clientX - rect.left)));
      filesWidthRef.current = next;
      setFilesWidthPx(next);
    };

    const handlePointerMove = (e: PointerEvent) => {
      updateFromClientX(e.clientX);
    };

    const handleMouseMove = (e: MouseEvent) => {
      updateFromClientX(e.clientX);
    };

    const stopResize = () => {
      setIsResizingSplit(false);
      if (activePointerIdRef.current !== null && resizerHandleRef.current) {
        try {
          resizerHandleRef.current.releasePointerCapture(activePointerIdRef.current);
        } catch {}
      }
      activePointerIdRef.current = null;
      try {
        localStorage.setItem('forum_workspace_split_width_v1', String(filesWidthRef.current));
      } catch {}
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('mouseup', stopResize);
    window.addEventListener('pointercancel', stopResize);
    window.addEventListener('blur', stopResize);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('mouseup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
      window.removeEventListener('blur', stopResize);
    };
  }, [isResizingSplit]);

  const activeFile = files.find((f) => f.id === activeFileId) || null;

  const myName =
    user?.displayName ||
    localParticipant?.name ||
    (localParticipant?.identity ? localParticipant.identity.split('#')[0] : 'You');
  const myInitials =
    (myName || 'U')
      .split(' ')
      .filter(Boolean)
      .map((n: string) => n[0])
      .join('')
      .substring(0, 2)
      .toUpperCase() || 'U';
  const myId = localParticipant?.identity || user?.uid || 'local-user';
  const myColor = useMemo(() => getCollaboratorColor(myId), [myId]);

  // Persist file helper (updates state, IndexedDB, and schedules Firestore sync)
  const updateFileRecord = useCallback(
    (updated: WorkspaceFile, opts?: { skipCloud?: boolean }) => {
      setFiles((prev) => {
        const exists = prev.some((f) => f.id === updated.id);
        if (!exists) return [updated, ...prev];
        return prev.map((f) => (f.id === updated.id ? updated : f));
      });
      void saveWorkspaceFileLocal(updated);

      if (!opts?.skipCloud && scopeKey !== 'local') {
        void saveWorkspaceFileToFirestore(updated, user?.uid).then((status) => {
          if (status === 'offline') {
            setIsOnline(false);
            const markedOffline = { ...updated, pendingCloudSync: true };
            void saveWorkspaceFileLocal(markedOffline);
            setFiles((prev) => prev.map((f) => (f.id === updated.id ? markedOffline : f)));
          } else if (status === 'synced' && updated.pendingCloudSync) {
            const cleared = { ...updated, pendingCloudSync: false };
            void saveWorkspaceFileLocal(cleared);
            setFiles((prev) => prev.map((f) => (f.id === updated.id ? cleared : f)));
          }
        });
      }
    },
    [scopeKey, user?.uid]
  );

  // Sync queued cloud files and newly created offline Drive uploads automatically when back online
  const flushOfflineQueue = useCallback(async () => {
    if (!isOnline || isSyncingQueue) return;

    const currentFiles = filesRef.current;
    const cloudPending = currentFiles.filter((f) => f.pendingCloudSync && scopeKey !== 'local');
    const driveCreatePending = currentFiles.filter(
      (f) => f.pendingDriveSync === 'create' && !f.driveFileId
    );

    if (cloudPending.length === 0 && driveCreatePending.length === 0) return;

    setIsSyncingQueue(true);
    let syncedCount = 0;

    try {
      for (const item of cloudPending) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIsOnline(false);
          break;
        }
        const result = await saveWorkspaceFileToFirestore(item, user?.uid);
        if (result === 'synced') {
          syncedCount++;
          const cleared: WorkspaceFile = { ...item, pendingCloudSync: false, syncError: null };
          await saveWorkspaceFileLocal(cleared);
          setFiles((prev) => prev.map((f) => (f.id === cleared.id ? cleared : f)));
        } else if (result === 'offline') {
          setIsOnline(false);
          break;
        }
        await yieldToUi();
      }

      if (driveCreatePending.length > 0 && getDriveAuthState().connected) {
        for (const item of driveCreatePending) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setIsOnline(false);
            break;
          }
          const taskId = `sync-${item.id}`;
          setUploadTasks((prev) => [
            ...prev.filter((t) => t.id !== taskId),
            {
              id: taskId,
              name: item.name,
              sizeBytes: item.sizeBytes || item.blob?.size || item.content.length,
              progress: 12,
              stage: 'uploading_drive',
              targetFileId: item.id,
            },
          ]);
          try {
            const uploaded = await uploadNewFileToDrive({
              name: item.name,
              mimeType: item.mimeType,
              blob: item.blob,
              textContent: item.blob ? undefined : item.content,
              folderId: item.driveParentId,
              onProgress: (pct) => {
                setUploadTasks((prev) =>
                  prev.map((t) => (t.id === taskId ? { ...t, progress: pct, stage: 'uploading_drive' } : t))
                );
              },
            });
            const updatedRec: WorkspaceFile = {
              ...item,
              driveFileId: uploaded.id,
              driveWebViewLink: uploaded.webViewLink,
              driveSyncedAt: Date.now(),
              driveModifiedTime: uploaded.modifiedTime,
              pendingDriveSync: null,
              pendingCloudSync: false,
              syncError: null,
            };
            await saveWorkspaceFileLocal(updatedRec);
            if (scopeKey !== 'local') {
              await saveWorkspaceFileToFirestore(updatedRec, user?.uid);
            }
            setFiles((prev) => prev.map((f) => (f.id === updatedRec.id ? updatedRec : f)));
            setUploadTasks((prev) =>
              prev.map((t) => (t.id === taskId ? { ...t, progress: 100, stage: 'done' } : t))
            );
            syncedCount++;
          } catch (err: any) {
            if (isLikelyNetworkError(err)) {
              setIsOnline(false);
              setUploadTasks((prev) =>
                prev.map((t) => (t.id === taskId ? { ...t, stage: 'offline_queued' } : t))
              );
              break;
            }
            setUploadTasks((prev) =>
              prev.map((t) =>
                t.id === taskId ? { ...t, stage: 'error', error: err?.message || 'Drive sync failed' } : t
              )
            );
          }
          await yieldToUi();
        }
        void loadDriveFolder('root');
      }

      if (syncedCount > 0) {
        showNotice(`Synced ${syncedCount} queued file${syncedCount === 1 ? '' : 's'}`, 'success');
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [isOnline, isSyncingQueue, scopeKey, user?.uid, showNotice, loadDriveFolder]);

  useEffect(() => {
    if (isOnline) {
      const t = setTimeout(() => {
        void flushOfflineQueue();
      }, 450);
      return () => clearTimeout(t);
    }
  }, [isOnline, driveAuth.connected, flushOfflineQueue]);

  // Real-time LiveKit broadcast receiver
  useEffect(() => {
    if (!incomingBroadcast) return;
    const {
      type,
      senderId,
      fileId,
      content,
      name,
      initials,
      color,
      line,
      col,
      x,
      y,
      h,
      isTyping,
      selectionRects,
      shape,
      shapes: incomingShapes,
      boardId,
      tab,
      title,
      tool: remoteTool,
    } = incomingBroadcast;

    if (senderId === myId) return;

    if (type === 'cursor-move' && fileId && senderId) {
      setRemoteCursors((prev) => {
        const next = new Map(prev);
        next.set(senderId, {
          senderId,
          name: name || 'Collaborator',
          initials: initials || 'C',
          color: color || getCollaboratorColor(senderId),
          fileId,
          line: line || 1,
          col: col || 1,
          x: typeof x === 'number' ? x : undefined,
          y: typeof y === 'number' ? y : undefined,
          h: typeof h === 'number' ? h : undefined,
          isTyping: Boolean(isTyping),
          selectionRects: Array.isArray(selectionRects) ? selectionRects.slice(0, 12) : undefined,
          lastSeen: Date.now(),
        });
        return next;
      });
    } else if (type === 'file-edit' && fileId && content !== undefined) {
      setFiles((prev) =>
        prev.map((f) => {
          if (f.id !== fileId) return f;
          const updated = { ...f, content, updatedAt: Date.now() };
          void saveWorkspaceFileLocal(updated);
          return updated;
        })
      );
    } else if (type === 'file-create' && fileId && incomingBroadcast.file) {
      const incomingFile = incomingBroadcast.file as WorkspaceFile;
      setFiles((prev) => {
        if (prev.some((f) => f.id === fileId)) return prev;
        const normalized: WorkspaceFile = {
          ...incomingFile,
          scopeKey,
        };
        void saveWorkspaceFileLocal(normalized);
        return [normalized, ...prev];
      });
    } else if (type === 'file-delete' && fileId) {
      setFiles((prev) => {
        const target = prev.find((f) => f.id === fileId);
        revokeWorkspaceFilePreviewUrl(target);
        return prev.filter((f) => f.id !== fileId);
      });
      setPoppedOutFileId((prev) => (prev === fileId ? null : prev));
      void deleteWorkspaceFileLocal(scopeKey, fileId);
    } else if (type === 'file-rename' && fileId && name) {
      setFiles((prev) =>
        prev.map((f) => {
          if (f.id !== fileId) return f;
          const updated = { ...f, name, updatedAt: Date.now() };
          void saveWorkspaceFileLocal(updated);
          return updated;
        })
      );
    } else if (type === 'whiteboard-tab-create' && tab && tab.id) {
      setWbTabs((prev) => {
        if (prev.some((t) => t.id === tab.id)) return prev;
        return [...prev, tab as WhiteboardTabDoc].sort((a, b) => a.order - b.order);
      });
    } else if (type === 'whiteboard-tab-rename' && boardId && title) {
      setWbTabs((prev) =>
        prev.map((t) => (t.id === boardId ? { ...t, title: String(title).slice(0, 60), updatedAtMs: Date.now() } : t))
      );
    } else if (type === 'whiteboard-tab-delete' && boardId) {
      setWbTabs((prev) => {
        if (prev.length <= 1) return prev;
        const next = prev.filter((t) => t.id !== boardId);
        setActiveWbTabId((curr) => (curr === boardId ? next[0].id : curr));
        return next;
      });
    } else if (type === 'whiteboard-cursor' && senderId && boardId && typeof x === 'number' && typeof y === 'number') {
      setWbRemoteCursors((prev) => {
        const next = new Map(prev);
        next.set(senderId, {
          senderId,
          name: name || 'Collaborator',
          color: color || getCollaboratorColor(senderId),
          boardId,
          x,
          y,
          tool: remoteTool,
          lastSeen: Date.now(),
        });
        return next;
      });
    } else if (type === 'whiteboard-stroke' && shape) {
      const targetBoardId = boardId || activeWbTabIdRef.current;
      suppressNextRoomPersistRef.current.add(targetBoardId);
      setWbTabs((prev) => {
        const exists = prev.some((t) => t.id === targetBoardId);
        if (!exists) return prev;
        return prev.map((t) => {
          if (t.id !== targetBoardId) return t;
          if (t.shapes.some((s) => s.id === shape.id)) return t;
          const nextShapes = [...t.shapes, shape];
          return { ...t, shapes: nextShapes, shapeCount: nextShapes.length, updatedAtMs: Date.now() };
        });
      });
    } else if (type === 'whiteboard-clear') {
      const targetBoardId = boardId || activeWbTabIdRef.current;
      suppressNextRoomPersistRef.current.add(targetBoardId);
      setWbTabs((prev) =>
        prev.map((t) => (t.id === targetBoardId ? { ...t, shapes: [], shapeCount: 0, updatedAtMs: Date.now() } : t))
      );
    } else if (type === 'whiteboard-sync' && Array.isArray(incomingShapes)) {
      const targetBoardId = boardId || activeWbTabIdRef.current;
      suppressNextRoomPersistRef.current.add(targetBoardId);
      setWbTabs((prev) =>
        prev.map((t) =>
          t.id === targetBoardId
            ? { ...t, shapes: incomingShapes, shapeCount: incomingShapes.length, updatedAtMs: Date.now() }
            : t
        )
      );
    }
  }, [incomingBroadcast, myId, scopeKey]);

  // Periodically clean up stale remote cursors (documents + whiteboard)
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setRemoteCursors((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [key, cursor] of next.entries()) {
          if (now - cursor.lastSeen > 8000) {
            next.delete(key);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setWbRemoteCursors((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [key, cursor] of next.entries()) {
          if (now - cursor.lastSeen > 5000) {
            next.delete(key);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 2500);
    return () => clearInterval(timer);
  }, []);

  const broadcastCursorForFile = useCallback(
    (
      fileId: string,
      payload: {
        line: number;
        col: number;
        x?: number;
        y?: number;
        h?: number;
        isTyping?: boolean;
        selectionRects?: Array<{ x: number; y: number; w: number; h: number }>;
      }
    ) => {
      if (!onBroadcast || !fileId) return;
      onBroadcast({
        type: 'cursor-move',
        senderId: myId,
        name: myName,
        initials: myInitials,
        color: myColor,
        fileId,
        ...payload,
      });
    },
    [onBroadcast, myId, myName, myInitials, myColor]
  );

  // Local + Offline + Cloud debounced editing (works for both inline editor and popped-out window)
  const handleContentChangeForFile = useCallback(
    (targetFileId: string, newContent: string) => {
      const currentFile = filesRef.current.find((f) => f.id === targetFileId);
      if (!currentFile) return;
      const now = Date.now();
      const isDriveLinked = Boolean(currentFile.driveFileId);

      const nextFile: WorkspaceFile = {
        ...currentFile,
        content: newContent,
        updatedAt: now,
        sizeBytes: newContent.length,
        pendingCloudSync: scopeKey !== 'local',
        pendingDriveSync: isDriveLinked ? 'update' : currentFile.pendingDriveSync || null,
      };

      setFiles((prev) => prev.map((f) => (f.id === nextFile.id ? nextFile : f)));
      dirtyTextFilesRef.current.set(nextFile.id, nextFile);
      setLocalSaveState('saving');

      const prevLocalTimer = localSaveTimersRef.current.get(nextFile.id);
      if (prevLocalTimer) clearTimeout(prevLocalTimer);
      localSaveTimersRef.current.set(
        nextFile.id,
        window.setTimeout(() => {
          const latest = dirtyTextFilesRef.current.get(nextFile.id) || nextFile;
          dirtyTextFilesRef.current.delete(nextFile.id);
          void saveWorkspaceFileLocal(latest).then(() => {
            setLocalSaveState('saved');
          });
        }, 180)
      );

      if (scopeKey !== 'local') {
        const prevCloudTimer = cloudSaveTimersRef.current.get(nextFile.id);
        if (prevCloudTimer) clearTimeout(prevCloudTimer);
        cloudSaveTimersRef.current.set(
          nextFile.id,
          window.setTimeout(() => {
            const current = filesRef.current.find((f) => f.id === nextFile.id) || nextFile;
            void saveWorkspaceFileToFirestore(current, user?.uid).then((status) => {
              if (status === 'offline') {
                setIsOnline(false);
              } else if (status === 'synced') {
                setFiles((prev) =>
                  prev.map((f) => (f.id === current.id ? { ...f, pendingCloudSync: false } : f))
                );
                void saveWorkspaceFileLocal({ ...current, pendingCloudSync: false });
              }
            });
          }, 1200)
        );
      }

      if (onBroadcast && newContent.length <= 48_000) {
        onBroadcast({
          type: 'file-edit',
          senderId: myId,
          fileId: targetFileId,
          content: newContent,
        });
      }
    },
    [scopeKey, user?.uid, onBroadcast, myId]
  );

  const handleContentChange = (newContent: string) => {
    if (!activeFile) return;
    isCodeTypingRef.current = true;
    if (codeTypingTimerRef.current) clearTimeout(codeTypingTimerRef.current);
    codeTypingTimerRef.current = window.setTimeout(() => {
      isCodeTypingRef.current = false;
      broadcastCursorForFile(activeFile.id, {
        line: cursorPos.line,
        col: cursorPos.col,
        isTyping: false,
      });
    }, 1100);
    handleContentChangeForFile(activeFile.id, newContent);
  };

  const handleCursorMove = () => {
    if (!textareaRef.current || !activeFile) return;
    const { selectionStart, value } = textareaRef.current;
    const linesBefore = value.substring(0, selectionStart).split('\n');
    const currentLineNumber = linesBefore.length;
    const currentColNumber = linesBefore[linesBefore.length - 1].length + 1;
    setCursorPos({ line: currentLineNumber, col: currentColNumber });
    broadcastCursorForFile(activeFile.id, {
      line: currentLineNumber,
      col: currentColNumber,
      isTyping: isCodeTypingRef.current,
    });
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!activeFile) return;
    const el = e.currentTarget;
    const value = el.value;
    const start = el.selectionStart;
    const end = el.selectionEnd;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void saveWorkspaceFileLocal(activeFile).then(() => {
        setLocalSaveState('saved');
        showNotice('Document saved locally', 'success', 2000);
      });
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (start === end && !e.shiftKey) {
        const nextVal = `${value.slice(0, start)}  ${value.slice(end)}`;
        handleContentChange(nextVal);
        requestAnimationFrame(() => {
          if (!textareaRef.current) return;
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
          handleCursorMove();
        });
        return;
      }

      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const lineEndIdx = value.indexOf('\n', end);
      const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
      const block = value.slice(lineStart, lineEnd);
      const blockLines = block.split('\n');

      if (e.shiftKey) {
        let removedTotal = 0;
        let removedFirst = 0;
        const nextLines = blockLines.map((ln, idx) => {
          const match = ln.match(/^( {1,2}|\t)/);
          const cut = match ? match[0].length : 0;
          if (idx === 0) removedFirst = cut;
          removedTotal += cut;
          return ln.slice(cut);
        });
        const nextVal = `${value.slice(0, lineStart)}${nextLines.join('\n')}${value.slice(lineEnd)}`;
        handleContentChange(nextVal);
        requestAnimationFrame(() => {
          if (!textareaRef.current) return;
          textareaRef.current.selectionStart = Math.max(lineStart, start - removedFirst);
          textareaRef.current.selectionEnd = Math.max(lineStart, end - removedTotal);
          handleCursorMove();
        });
      } else {
        const nextLines = blockLines.map((ln) => `  ${ln}`);
        const nextVal = `${value.slice(0, lineStart)}${nextLines.join('\n')}${value.slice(lineEnd)}`;
        handleContentChange(nextVal);
        requestAnimationFrame(() => {
          if (!textareaRef.current) return;
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = end + blockLines.length * 2;
          handleCursorMove();
        });
      }
      return;
    }

    if (e.key === 'Enter' && start === end) {
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const currentLineBeforeCursor = value.slice(lineStart, start);
      const indentMatch = currentLineBeforeCursor.match(/^[ \t]+/);
      const indent = indentMatch ? indentMatch[0] : '';
      const extraIndent = /[{([]\s*$/.test(currentLineBeforeCursor) ? '  ' : '';
      if (indent || extraIndent) {
        e.preventDefault();
        const insertion = `\n${indent}${extraIndent}`;
        const nextVal = `${value.slice(0, start)}${insertion}${value.slice(end)}`;
        const nextCaret = start + insertion.length;
        handleContentChange(nextVal);
        requestAnimationFrame(() => {
          if (!textareaRef.current) return;
          textareaRef.current.selectionStart = nextCaret;
          textareaRef.current.selectionEnd = nextCaret;
          handleCursorMove();
        });
      }
    }
  };

  // Create new document (syncs directly into selected Drive folder when connected + autoSync enabled)
  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFileName.trim()) return;
    const name = newFileName.trim();
    const kind = detectWorkspaceFileKind(name);
    const targetFolderId = selectedDriveFolder?.id || (driveAuth.connected ? 'root' : undefined);
    const targetFolderPath = selectedDriveFolder?.path || (driveAuth.connected ? 'My Drive' : undefined);

    const newFile: WorkspaceFile = {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      scopeKey,
      name,
      content: '',
      updatedAt: Date.now(),
      fileType: kind,
      sizeBytes: 0,
      ...(targetFolderId ? { driveParentId: targetFolderId } : {}),
      ...(targetFolderPath ? { driveFolderPath: targetFolderPath } : {}),
      pendingCloudSync: scopeKey !== 'local',
      pendingDriveSync: autoSyncToDrive ? 'create' : null,
    };

    updateFileRecord(newFile);
    setActiveFileId(newFile.id);
    setMobileView('editor');
    setNewFileName('');
    setIsCreatingFile(false);

    if (onBroadcast) {
      onBroadcast({
        type: 'file-create',
        senderId: myId,
        fileId: newFile.id,
        file: newFile,
      });
    }

    if (autoSyncToDrive && getDriveAuthState().connected && isOnline) {
      try {
        const uploaded = await uploadNewFileToDrive({
          name: newFile.name,
          mimeType: 'text/plain; charset=utf-8',
          textContent: '',
          folderId: targetFolderId || 'root',
        });
        const linked: WorkspaceFile = {
          ...newFile,
          driveFileId: uploaded.id,
          driveWebViewLink: uploaded.webViewLink,
          driveSyncedAt: Date.now(),
          driveModifiedTime: uploaded.modifiedTime,
          pendingDriveSync: null,
          syncError: null,
        };
        updateFileRecord(linked);
        const refreshFolder = targetFolderId || 'root';
        void loadDriveFolder(refreshFolder);
        setExpandedDriveFolders((prev) => new Set(prev).add(refreshFolder));
      } catch (err: any) {
        if (isLikelyNetworkError(err)) {
          setIsOnline(false);
        }
      }
    }
  };

  // Create new folder directly inside Google Drive
  const handleCreateDriveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed || isSubmittingFolder) return;
    if (!getDriveAuthState().connected) {
      await handleConnectDrive();
      if (!getDriveAuthState().connected) return;
    }

    const parentId = selectedDriveFolder?.id || 'root';
    setIsSubmittingFolder(true);
    try {
      const created = await createDriveFolder(trimmed, parentId);
      setDriveTreeByFolder((prev) => {
        const existing = prev[parentId] || [];
        const updatedList = [created, ...existing.filter((item) => item.id !== created.id)].sort((a, b) => {
          if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        });
        const next = { ...prev, [parentId]: updatedList };
        saveDriveTreeCache(next);
        return next;
      });
      setExpandedDriveFolders((prev) => {
        const next = new Set(prev);
        next.add(parentId);
        next.add(created.id);
        return next;
      });
      const nextPath = selectedDriveFolder?.path ? `${selectedDriveFolder.path} / ${created.name}` : `My Drive / ${created.name}`;
      setSelectedDriveFolder({ id: created.id, name: created.name, path: nextPath });
      setNewFolderName('');
      setIsCreatingFolder(false);
      showNotice(`Created folder "${created.name}" in Google Drive`, 'success');
    } catch (err: any) {
      if (isLikelyNetworkError(err)) {
        setIsOnline(false);
        showNotice('Offline — reconnect to create Google Drive folders.', 'warning');
      } else {
        showNotice(err?.message || 'Could not create Drive folder.', 'error');
      }
    } finally {
      setIsSubmittingFolder(false);
    }
  };

  // Rename file
  const handleRenameSubmit = (fileId: string) => {
    if (!editingFileName.trim()) {
      setEditingFileId(null);
      return;
    }
    const newName = editingFileName.trim();
    const existing = filesRef.current.find((f) => f.id === fileId);
    setEditingFileId(null);
    if (!existing || existing.name === newName) return;

    const updated: WorkspaceFile = {
      ...existing,
      name: newName,
      updatedAt: Date.now(),
      pendingCloudSync: scopeKey !== 'local',
    };
    updateFileRecord(updated);

    if (existing.driveFileId && driveAuth.connected && isOnline) {
      void renameDriveFile(existing.driveFileId, newName)
        .then(() => {
          if (existing.driveParentId) {
            void loadDriveFolder(existing.driveParentId);
          } else {
            void loadDriveFolder('root');
          }
        })
        .catch((err) => {
          if (isLikelyNetworkError(err)) setIsOnline(false);
        });
    }

    if (onBroadcast) {
      onBroadcast({
        type: 'file-rename',
        senderId: myId,
        fileId,
        name: newName,
      });
    }
  };

  // Duplicate file
  const handleDuplicateFile = (file: WorkspaceFile, e: React.MouseEvent) => {
    e.stopPropagation();
    const parts = file.name.split('.');
    const ext = parts.length > 1 ? `.${parts.pop()}` : '';
    const baseName = parts.join('.');
    const dupName = `${baseName} (Copy)${ext}`;

    const newFile: WorkspaceFile = {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      scopeKey,
      name: dupName,
      content: file.content,
      updatedAt: Date.now(),
      fileType: file.fileType,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      blob: file.blob,
      objectUrl: file.blob ? URL.createObjectURL(file.blob) : undefined,
      pendingCloudSync: scopeKey !== 'local',
    };

    updateFileRecord(newFile);
    setActiveFileId(newFile.id);
    setMobileView('editor');

    if (onBroadcast && !newFile.blob && newFile.content.length <= 20_000) {
      onBroadcast({
        type: 'file-create',
        senderId: myId,
        fileId: newFile.id,
        file: newFile,
      });
    }
  };

  const executeLocalDelete = useCallback(
    (id: string) => {
      const current = filesRef.current;
      const target = current.find((f) => f.id === id);
      revokeWorkspaceFilePreviewUrl(target);

      const updated = current.filter((f) => f.id !== id);
      setFiles(updated);
      if (activeFileId === id) {
        if (updated.length > 0) {
          setActiveFileId(updated[0].id);
        } else {
          setActiveFileId('');
          setMobileView('list');
        }
      }

      void deleteWorkspaceFileLocal(scopeKey, id);
      if (scopeKey !== 'local') {
        void deleteWorkspaceFileFromFirestore(scopeKey, id, user?.uid);
      }

      if (onBroadcast) {
        onBroadcast({
          type: 'file-delete',
          senderId: myId,
          fileId: id,
        });
      }
    },
    [activeFileId, scopeKey, user?.uid, onBroadcast, myId]
  );

  // Delete file (prompts explicit Drive Trash confirmation if file is linked to Google Drive)
  const handleDeleteFile = (file: WorkspaceFile, e: React.MouseEvent) => {
    e.stopPropagation();
    if (file.driveFileId && driveAuth.connected && isOnline) {
      setConfirmAction({
        kind: 'delete_drive',
        localFileId: file.id,
        driveFileId: file.driveFileId,
        fileName: file.name,
      });
      return;
    }
    executeLocalDelete(file.id);
  };

  const updateTask = useCallback((taskId: string, patch: Partial<UploadTaskItem>) => {
    setUploadTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)));
  }, []);

  // Non-blocking sequential file upload worker
  const processUploadQueue = useCallback(async () => {
    if (isUploadWorkerRunningRef.current) return;
    isUploadWorkerRunningRef.current = true;
    let firstSelectedInBatch = Boolean(activeFileId);

    try {
      while (rawUploadQueueRef.current.length > 0) {
        const nextItem = rawUploadQueueRef.current.shift();
        if (!nextItem) break;

        const { taskId, file, targetDriveFolderId, targetDriveFolderPath } = nextItem;
        let detectedType = detectWorkspaceFileKind(file.name, file.type);
        let isBinary = isBinaryFileKind(detectedType, file.name, file.type);
        const fileId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        updateTask(taskId, { stage: 'scanning', progress: 6, targetFileId: fileId });

        try {
          // Non-blocking virus & malware safety scan before accepting/uploading
          const scanResult = await scanFileForThreats(file, file.name, {
            context: 'workspace',
            onProgress: (pct) => {
              updateTask(taskId, {
                stage: 'scanning',
                progress: Math.max(6, Math.min(28, Math.round(6 + pct * 0.22))),
              });
            },
          });

          if (scanResult.status === 'blocked') {
            updateTask(taskId, {
              stage: 'blocked',
              progress: 100,
              scanStatus: 'blocked',
              error: scanResult.findings[0] || 'Blocked by safety scan',
            });
            showNotice(
              `Blocked "${file.name}": ${scanResult.findings[0] || 'Potentially unsafe file.'}`,
              'error',
              6000
            );
            await yieldToUi();
            continue;
          }

          updateTask(taskId, { stage: 'reading', progress: 30, scanStatus: scanResult.status });

          if (!isBinary) {
            const looksBinary = await inspectBlobIsBinary(file);
            if (looksBinary) {
              detectedType = 'binary';
              isBinary = true;
            }
          }

          // Keep very large text files (> 450KB) as blobs so React/textarea/Firestore never freeze
          const storeLargeTextAsBlob = !isBinary && file.size > 450_000;
          let textContent = '';
          let blob: Blob | undefined;
          let objectUrl: string | undefined;

          if (isBinary || storeLargeTextAsBlob) {
            blob = file;
            objectUrl = URL.createObjectURL(file);
            updateTask(taskId, { progress: 48 });
          } else {
            textContent = await readTextFileWithProgress(file, (pct) => {
              updateTask(taskId, { progress: Math.max(30, pct), stage: 'reading' });
            });
          }

          updateTask(taskId, { stage: 'saving', progress: 55 });

          const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
          const shouldSyncToDrive = autoSyncToDrive;
          const driveReady = getDriveAuthState().connected;
          const effectiveFolderId = targetDriveFolderId || (driveReady ? 'root' : undefined);

          const newFile: WorkspaceFile = {
            id: fileId,
            scopeKey,
            name: file.name,
            content: textContent,
            updatedAt: Date.now(),
            fileType: detectedType,
            mimeType: file.type || (isBinary ? 'application/octet-stream' : 'text/plain'),
            sizeBytes: file.size,
            ...(blob ? { blob } : {}),
            ...(objectUrl ? { objectUrl } : {}),
            ...(effectiveFolderId ? { driveParentId: effectiveFolderId } : {}),
            ...(targetDriveFolderPath ? { driveFolderPath: targetDriveFolderPath } : {}),
            pendingCloudSync: scopeKey !== 'local',
            pendingDriveSync: shouldSyncToDrive ? 'create' : null,
            scanStatus: scanResult.status,
            scanFindings: scanResult.findings,
            ...(scanResult.sha256 ? { sha256: scanResult.sha256 } : {}),
          };

          if (scanResult.status === 'warning' && scanResult.findings.length > 0) {
            showNotice(`Caution on "${file.name}": ${scanResult.findings[0]}`, 'warning', 5200);
          }

          // Save locally to IndexedDB first so file is guaranteed safe even if internet drops
          await saveWorkspaceFileLocal(newFile);

          setFiles((prev) => [newFile, ...prev]);
          if (!firstSelectedInBatch) {
            firstSelectedInBatch = true;
            setActiveFileId(newFile.id);
            setMobileView('editor');
          }

          // Broadcast lightweight text/metadata to LiveKit call participants immediately so Drive/cloud never blocks in-call sharing
          if (onBroadcast) {
            const safeBroadcastFile: WorkspaceFile = {
              id: newFile.id,
              scopeKey,
              name: newFile.name,
              content: !isBinary && newFile.content.length <= 20_000 ? newFile.content : '',
              updatedAt: newFile.updatedAt,
              fileType: newFile.fileType,
              mimeType: newFile.mimeType,
              sizeBytes: newFile.sizeBytes,
            };
            onBroadcast({
              type: 'file-create',
              senderId: myId,
              fileId: newFile.id,
              file: safeBroadcastFile,
            });
          }

          // Firestore sync (graceful offline fallback)
          if (scopeKey !== 'local') {
            const cloudStatus = await saveWorkspaceFileToFirestore(newFile, user?.uid);
            if (cloudStatus === 'synced') {
              newFile.pendingCloudSync = false;
              await saveWorkspaceFileLocal(newFile);
              setFiles((prev) => prev.map((f) => (f.id === newFile.id ? { ...newFile } : f)));
            } else if (cloudStatus === 'offline') {
              setIsOnline(false);
            }
          }

          updateTask(taskId, { progress: 68 });

          // Google Drive direct upload with real XHR upload progress (isolated from local save & in-call broadcast)
          if (shouldSyncToDrive && driveReady) {
            if (!onlineNow) {
              updateTask(taskId, { stage: 'offline_queued', progress: 100 });
            } else {
              updateTask(taskId, { stage: 'uploading_drive', progress: 70 });
              try {
                const driveRes = await uploadNewFileToDrive({
                  name: newFile.name,
                  mimeType: newFile.mimeType,
                  blob: newFile.blob,
                  textContent: newFile.blob ? undefined : newFile.content,
                  folderId: effectiveFolderId || 'root',
                  onProgress: (pct) => {
                    const mapped = Math.min(99, 70 + Math.round(pct * 0.29));
                    updateTask(taskId, { stage: 'uploading_drive', progress: mapped });
                  },
                });
                const syncedFile: WorkspaceFile = {
                  ...newFile,
                  driveFileId: driveRes.id,
                  driveWebViewLink: driveRes.webViewLink,
                  driveSyncedAt: Date.now(),
                  driveModifiedTime: driveRes.modifiedTime,
                  pendingDriveSync: null,
                  syncError: null,
                };
                await saveWorkspaceFileLocal(syncedFile);
                if (scopeKey !== 'local') {
                  void saveWorkspaceFileToFirestore(syncedFile, user?.uid);
                }
                setFiles((prev) => prev.map((f) => (f.id === syncedFile.id ? syncedFile : f)));
                updateTask(taskId, { stage: 'done', progress: 100 });

                const refreshKey = effectiveFolderId || 'root';
                void loadDriveFolder(refreshKey);
                setExpandedDriveFolders((prev) => new Set(prev).add(refreshKey));
              } catch (driveErr: any) {
                if (isLikelyNetworkError(driveErr)) {
                  setIsOnline(false);
                  updateTask(taskId, { stage: 'offline_queued', progress: 100 });
                } else if (driveErr instanceof DriveApiError && driveErr.needsReauth) {
                  updateTask(taskId, {
                    stage: 'offline_queued',
                    progress: 100,
                    error: 'Drive session expired — saved locally. Reconnect Drive to sync.',
                  });
                } else {
                  const errMsg = driveErr?.message || 'Drive upload failed';
                  const erroredFile: WorkspaceFile = { ...newFile, syncError: errMsg };
                  await saveWorkspaceFileLocal(erroredFile);
                  setFiles((prev) => prev.map((f) => (f.id === erroredFile.id ? erroredFile : f)));
                  updateTask(taskId, { stage: 'error', progress: 100, error: errMsg });
                }
              }
            }
          } else if (!onlineNow) {
            updateTask(taskId, { stage: 'offline_queued', progress: 100 });
          } else {
            updateTask(taskId, { stage: 'done', progress: 100 });
          }
        } catch (err: any) {
          updateTask(taskId, {
            stage: 'error',
            progress: 100,
            error: err?.message || 'Failed to process file',
          });
        }

        await yieldToUi();
      }
    } finally {
      isUploadWorkerRunningRef.current = false;
    }
  }, [activeFileId, autoSyncToDrive, scopeKey, user?.uid, onBroadcast, myId, updateTask, loadDriveFolder, showNotice]);

  const handleFileUpload = (
    uploadedFiles: FileList | null,
    explicitFolder?: { id: string; path: string } | null
  ) => {
    if (!uploadedFiles || uploadedFiles.length === 0) return;
    const list = Array.from(uploadedFiles);
    const chosenFolder =
      explicitFolder ??
      pendingUploadFolderRef.current ??
      (selectedDriveFolder ? { id: selectedDriveFolder.id, path: selectedDriveFolder.path } : null);
    pendingUploadFolderRef.current = null;

    const newTasks: UploadTaskItem[] = [];
    for (const file of list) {
      const taskId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      newTasks.push({
        id: taskId,
        name: file.name,
        sizeBytes: file.size,
        progress: 2,
        stage: 'queued',
      });
      rawUploadQueueRef.current.push({
        taskId,
        file,
        targetDriveFolderId: chosenFolder?.id || (driveAuth.connected ? 'root' : undefined),
        targetDriveFolderPath: chosenFolder?.path || (driveAuth.connected ? 'My Drive' : undefined),
      });
    }

    setIsUploadPanelExpanded(true);
    setUploadTasks((prev) => [...newTasks, ...prev].slice(0, 40));
    void processUploadQueue();
  };

  // Connect Google Drive handler
  const handleConnectDrive = async () => {
    if (!isOnline) {
      showNotice('You are offline. Reconnect to the internet to link Google Drive.', 'warning');
      return;
    }
    setIsConnectingDrive(true);
    try {
      await connectGoogleDrive();
      showNotice('Google Drive connected. Your folders are loading into the sidebar.', 'success');
    } catch (err: any) {
      if (err?.code !== 'auth/popup-closed-by-user' && err?.code !== 'auth/cancelled-popup-request') {
        showNotice(err?.message || 'Could not connect Google Drive.', 'error');
      }
    } finally {
      setIsConnectingDrive(false);
    }
  };

  // Open selected file from Google Drive directly into Workspace editor
  const handleOpenDriveFile = async (driveItem: DriveFileItem, folderPath = 'My Drive') => {
    if (driveItem.isFolder) return;

    const existingLocal = filesRef.current.find((f) => f.driveFileId === driveItem.id);
    if (
      existingLocal &&
      (existingLocal.pendingDriveSync === 'update' ||
        (existingLocal.driveModifiedTime &&
          driveItem.modifiedTime &&
          existingLocal.driveModifiedTime === driveItem.modifiedTime &&
          (existingLocal.content || existingLocal.blob || existingLocal.objectUrl)))
    ) {
      setActiveFileId(existingLocal.id);
      setMobileView('editor');
      return;
    }

    if (!driveAuth.connected || !isOnline) {
      if (existingLocal) {
        setActiveFileId(existingLocal.id);
        setMobileView('editor');
        return;
      }
      showNotice('Connect Google Drive online to download and open this file.', 'warning');
      return;
    }

    setOpeningDriveItemId(driveItem.id);
    setOpeningDriveProgress(8);

    try {
      const downloaded = await openDriveFileContent(driveItem, (pct) => {
        setOpeningDriveProgress(Math.max(10, Math.min(96, pct)));
      });

      const localId = existingLocal?.id || `drive-${driveItem.id}`;
      if (existingLocal?.objectUrl) {
        revokeWorkspaceFilePreviewUrl(existingLocal);
      }
      const objectUrl = downloaded.blob ? URL.createObjectURL(downloaded.blob) : undefined;

      const record: WorkspaceFile = {
        id: localId,
        scopeKey,
        name: downloaded.name,
        content: downloaded.textContent ?? '',
        updatedAt: Date.now(),
        fileType: downloaded.fileType,
        mimeType: downloaded.mimeType,
        sizeBytes: downloaded.blob ? downloaded.blob.size : downloaded.textContent?.length || 0,
        ...(downloaded.blob ? { blob: downloaded.blob } : {}),
        ...(objectUrl ? { objectUrl } : {}),
        driveFileId: driveItem.id,
        driveWebViewLink: driveItem.webViewLink || downloaded.webViewLink,
        driveSyncedAt: Date.now(),
        driveModifiedTime: downloaded.modifiedTime || driveItem.modifiedTime,
        driveParentId: driveItem.parents?.[0] || existingLocal?.driveParentId,
        driveFolderPath: folderPath,
        isGoogleWorkspaceNative: downloaded.isGoogleWorkspaceNative,
        pendingCloudSync: scopeKey !== 'local',
        pendingDriveSync: null,
        syncError: null,
      };

      updateFileRecord(record);
      setActiveFileId(record.id);
      setMobileView('editor');
    } catch (err: any) {
      if (isLikelyNetworkError(err)) {
        setIsOnline(false);
        showNotice('Connection dropped while opening file from Google Drive.', 'warning');
      } else if (err instanceof DriveApiError && err.needsReauth) {
        showNotice('Drive session expired — sign in with Google to reopen this file.', 'warning');
      } else {
        showNotice(err?.message || `Could not open "${driveItem.name}".`, 'error');
      }
    } finally {
      setOpeningDriveItemId(null);
      setOpeningDriveProgress(0);
    }
  };

  // Toggle expand/collapse on a Google Drive folder
  const toggleDriveFolder = (folder: DriveFileItem, path: string) => {
    const isExpanded = expandedDriveFolders.has(folder.id);
    setSelectedDriveFolder({ id: folder.id, name: folder.name, path });

    if (isExpanded) {
      setExpandedDriveFolders((prev) => {
        const next = new Set(prev);
        next.delete(folder.id);
        return next;
      });
      return;
    }

    setExpandedDriveFolders((prev) => {
      const next = new Set(prev);
      next.add(folder.id);
      return next;
    });

    if (driveAuth.connected && isOnline && !driveTreeRef.current[folder.id]) {
      void loadDriveFolder(folder.id);
    }
  };

  // Sync a brand-new local file to Drive, OR trigger explicit confirmation dialog if updating existing Drive file
  const handleSaveOrSyncActiveToDrive = async (file: WorkspaceFile) => {
    if (!isOnline) {
      const queued: WorkspaceFile = {
        ...file,
        pendingDriveSync: file.driveFileId ? 'update' : 'create',
      };
      await saveWorkspaceFileLocal(queued);
      setFiles((prev) => prev.map((f) => (f.id === queued.id ? queued : f)));
      showNotice(`Offline — queued "${file.name}" to sync to Google Drive when back online.`, 'warning');
      return;
    }

    if (!getDriveAuthState().connected) {
      await handleConnectDrive();
      if (!getDriveAuthState().connected) return;
    }

    if (file.driveFileId) {
      let conflictWarning: string | undefined;
      try {
        const remoteMeta = await getDriveFileMetadata(file.driveFileId);
        if (
          remoteMeta?.modifiedTime &&
          file.driveModifiedTime &&
          remoteMeta.modifiedTime !== file.driveModifiedTime
        ) {
          const who = remoteMeta.lastModifyingUser?.displayName
            ? ` by ${remoteMeta.lastModifyingUser.displayName}`
            : '';
          conflictWarning = `This file was also updated in Google Drive${who} after you opened or last synced it. Saving now will overwrite those newer remote changes.`;
        }
      } catch (err: any) {
        if (err instanceof DriveApiError && err.needsReauth) {
          await handleConnectDrive();
          if (!getDriveAuthState().connected) return;
        }
      }

      setConfirmAction({
        kind: 'update_single',
        fileId: file.id,
        fileName: file.name,
        isGoogleWorkspaceNative: file.isGoogleWorkspaceNative,
        conflictWarning,
      });
      return;
    }

    const taskId = `up-drive-${file.id}`;
    setIsUploadPanelExpanded(true);
    setUploadTasks((prev) => [
      {
        id: taskId,
        name: file.name,
        sizeBytes: file.sizeBytes || file.blob?.size || file.content.length,
        progress: 10,
        stage: 'uploading_drive',
        targetFileId: file.id,
      },
      ...prev.filter((t) => t.id !== taskId),
    ]);

    try {
      const targetFolderId = file.driveParentId || selectedDriveFolder?.id || 'root';
      const uploaded = await uploadNewFileToDrive({
        name: file.name,
        mimeType: file.mimeType,
        blob: file.blob,
        textContent: file.blob ? undefined : file.content,
        folderId: targetFolderId,
        onProgress: (pct) => {
          updateTask(taskId, { progress: Math.max(10, pct), stage: 'uploading_drive' });
        },
      });
      const updatedRec: WorkspaceFile = {
        ...file,
        driveFileId: uploaded.id,
        driveWebViewLink: uploaded.webViewLink,
        driveSyncedAt: Date.now(),
        driveModifiedTime: uploaded.modifiedTime,
        driveParentId: targetFolderId,
        driveFolderPath: file.driveFolderPath || selectedDriveFolder?.path || 'My Drive',
        pendingDriveSync: null,
        syncError: null,
      };
      updateFileRecord(updatedRec);
      updateTask(taskId, { progress: 100, stage: 'done' });
      void loadDriveFolder(targetFolderId);
      showNotice(`Synced "${file.name}" to Google Drive`, 'success');
    } catch (err: any) {
      if (isLikelyNetworkError(err)) {
        setIsOnline(false);
        const queued: WorkspaceFile = { ...file, pendingDriveSync: 'create' };
        await saveWorkspaceFileLocal(queued);
        setFiles((prev) => prev.map((f) => (f.id === queued.id ? queued : f)));
        updateTask(taskId, { progress: 100, stage: 'offline_queued' });
        showNotice('Connection dropped — file saved locally and queued for Drive.', 'warning');
      } else {
        updateTask(taskId, {
          progress: 100,
          stage: 'error',
          error: err?.message || 'Drive sync failed',
        });
        showNotice(err?.message || 'Could not sync to Google Drive.', 'error');
      }
    }
  };

  // Execute confirmed Drive update/delete actions
  const executeConfirmedDriveAction = async () => {
    if (!confirmAction) return;
    setIsConfirmBusy(true);

    try {
      if (confirmAction.kind === 'delete_drive') {
        const localRec = filesRef.current.find((f) => f.id === confirmAction.localFileId);
        const parentToRefresh = localRec?.driveParentId || 'root';
        try {
          await trashDriveFile(confirmAction.driveFileId);
          void loadDriveFolder(parentToRefresh);
          showNotice(`Moved "${confirmAction.fileName}" to Google Drive Trash`, 'info');
        } catch (err: any) {
          if (err instanceof DriveApiError && err.needsReauth) {
            showNotice('Drive session expired — removed from workspace locally.', 'warning');
          } else {
            showNotice(err?.message || 'Could not trash in Drive, removed from workspace.', 'warning');
          }
        }
        executeLocalDelete(confirmAction.localFileId);
        setConfirmAction(null);
        return;
      }

      const targets =
        confirmAction.kind === 'update_single'
          ? filesRef.current.filter((f) => f.id === confirmAction.fileId)
          : filesRef.current.filter((f) => confirmAction.files.some((item) => item.id === f.id));

      let updatedCount = 0;
      for (const file of targets) {
        if (!file.driveFileId) continue;
        const taskId = `save-drive-${file.id}`;
        setIsUploadPanelExpanded(true);
        setUploadTasks((prev) => [
          {
            id: taskId,
            name: file.name,
            sizeBytes: file.sizeBytes || file.blob?.size || file.content.length,
            progress: 15,
            stage: 'uploading_drive',
            targetFileId: file.id,
          },
          ...prev.filter((t) => t.id !== taskId),
        ]);

        try {
          const res = await updateDriveFileContent({
            fileId: file.driveFileId,
            name: file.name,
            mimeType: file.mimeType,
            blob: file.blob,
            textContent: file.blob ? undefined : file.content,
            isGoogleWorkspaceNative: file.isGoogleWorkspaceNative,
            onProgress: (pct) => {
              updateTask(taskId, { progress: Math.max(15, pct), stage: 'uploading_drive' });
            },
          });

          const savedRec: WorkspaceFile = {
            ...file,
            driveWebViewLink: res.webViewLink || file.driveWebViewLink,
            driveSyncedAt: Date.now(),
            driveModifiedTime: res.modifiedTime || file.driveModifiedTime,
            pendingDriveSync: null,
            pendingCloudSync: false,
            syncError: null,
          };
          updateFileRecord(savedRec);
          updateTask(taskId, { progress: 100, stage: 'done' });
          updatedCount++;
          if (file.driveParentId) {
            void loadDriveFolder(file.driveParentId);
          }
        } catch (err: any) {
          if (isLikelyNetworkError(err)) {
            setIsOnline(false);
            updateTask(taskId, { progress: 100, stage: 'offline_queued' });
            showNotice('Connection dropped while saving. Edits remain queued locally.', 'warning');
            break;
          }
          updateTask(taskId, {
            progress: 100,
            stage: 'error',
            error: err?.message || 'Drive save failed',
          });
          showNotice(err?.message || `Failed to save "${file.name}" to Drive.`, 'error');
        }
      }

      if (updatedCount > 0) {
        showNotice(
          updatedCount === 1 ? 'Saved changes to Google Drive' : `Updated ${updatedCount} files in Google Drive`,
          'success'
        );
      }
      setConfirmAction(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  // Drag and Drop files (OS upload OR drag a workspace document out into the focused editor window)
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (draggedFileIdRef.current || e.dataTransfer.types.includes('application/x-komu-file')) {
      setIsPopoutDropTarget(true);
      return;
    }
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    setIsPopoutDropTarget(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    setIsPopoutDropTarget(false);
    const draggedId = e.dataTransfer.getData('application/x-komu-file') || draggedFileIdRef.current;
    draggedFileIdRef.current = null;
    if (draggedId && e.dataTransfer.files.length === 0) {
      setPoppedOutFileId(draggedId);
      setActiveFileId(draggedId);
      return;
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileUpload(e.dataTransfer.files);
    }
  };

  const handleCopyCode = () => {
    if (!activeFile) return;
    if (activeFile.blob || activeFile.content.startsWith('data:')) {
      navigator.clipboard.writeText(`[File: ${activeFile.name}]`);
    } else {
      navigator.clipboard.writeText(activeFile.content);
    }
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleDownloadFile = () => {
    if (!activeFile) return;
    const previewUrl = getWorkspaceFilePreviewUrl(activeFile);
    if (previewUrl) {
      const link = document.createElement('a');
      link.href = previewUrl;
      link.download = activeFile.name;
      link.click();
    } else {
      const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = activeFile.name;
      link.click();
      URL.revokeObjectURL(url);
    }
  };

  useEffect(() => {
    setAiNotice(null);
    setAiResult(null);
    setAiResultMeta(null);
  }, [activeFileId]);

  const handleRunAIAssist = async (actionType: string, customInstruction?: string) => {
    if (!activeFile || aiLoading || activeAiModel?.disabled) return;
    if (!isOnline) {
      setAiNotice('AI Assist requires an internet connection. Your document edits still save offline.');
      return;
    }
    const rawContent = activeFile.content || '';
    const promptText = (customInstruction || aiPrompt || '').trim();

    if (
      activeFile.blob ||
      rawContent.startsWith('data:') ||
      ['image', 'pdf', 'audio', 'video'].includes(activeFile.fileType || '')
    ) {
      setAiNotice('AI Assist works on text, markdown, and code files.');
      return;
    }

    if (!rawContent.trim() && !promptText) {
      setAiNotice('Write some text in the document or enter a prompt below first.');
      return;
    }

    setAiLoading(true);
    setAiAction(actionType);
    setAiResult(null);
    setAiResultMeta(null);
    setAiNotice(null);

    try {
      const payload = JSON.stringify({
        content: rawContent.slice(0, 26000),
        action: actionType,
        instruction: promptText,
        fileName: activeFile.name,
        model: selectedAiModel,
      });

      let response: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await fetch('/api/ai/workspace-assist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          });
          if (response.ok || (response.status !== 502 && response.status !== 503 && response.status !== 504)) {
            break;
          }
        } catch (err) {
          if (isLikelyNetworkError(err)) {
            setIsOnline(false);
          }
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }

      if (!response || !response.ok) {
        setAiNotice('AI Assist is temporarily busy. Switch to another ready model or retry shortly.');
        return;
      }

      const data = await response.json().catch(() => ({}));
      if (data?.status === 'paused' || !data?.result) {
        setAiNotice(
          typeof data?.message === 'string' && data.message.trim()
            ? data.message
            : 'Model is cooling on its global timer. Switch to another ready model or retry shortly.'
        );
        return;
      }

      const metaParts: string[] = [];
      if (data?.model) metaParts.push(String(data.model));
      if (data?.switchedFrom) metaParts.push('auto-backup');
      if (Number(data?.chunksProcessed) > 1) metaParts.push(`${data.chunksProcessed} parts`);
      setAiResultMeta(metaParts.length > 0 ? metaParts.join(' · ') : null);
      setAiResult(data.result);
    } catch (err: any) {
      console.warn('AI workspace assist paused:', err?.message || err);
      setAiNotice('Could not reach AI Assist. Please try again in a few seconds.');
    } finally {
      setAiLoading(false);
      void refreshAiStatus(true);
    }
  };

  const handleApplyAIResult = () => {
    if (!aiResult || !activeFile) return;
    handleContentChange(aiResult);
    setAiResult(null);
    setIsAIAssistOpen(false);
    setAiPrompt('');
  };

  const handleAppendAIResult = () => {
    if (!aiResult || !activeFile) return;
    const updatedContent = activeFile.content ? `${activeFile.content}\n\n${aiResult}` : aiResult;
    handleContentChange(updatedContent);
    setAiResult(null);
    setIsAIAssistOpen(false);
    setAiPrompt('');
  };

  // ==========================================
  // MULTI-TAB PERSISTENT WHITEBOARD ENGINE
  // ==========================================
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [tool, setTool] = useState<'pencil' | 'line' | 'rect' | 'circle' | 'text' | 'eraser'>('pencil');
  const [drawColor, setDrawColor] = useState('#1f1f1f');
  const [lineWidth, setLineWidth] = useState(3);

  const [wbTabs, setWbTabs] = useState<WhiteboardTabDoc[]>(() => [
    {
      id: 'board-1',
      roomId: scopeKey,
      title: 'Board 1',
      order: 0,
      shapes: [],
      shapeCount: 0,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
    },
  ]);
  const [activeWbTabId, setActiveWbTabId] = useState<string>('board-1');
  const [renamingWbTabId, setRenamingWbTabId] = useState<string | null>(null);
  const [renamingWbTabDraft, setRenamingWbTabDraft] = useState('');
  const [undoStacksByBoard, setUndoStacksByBoard] = useState<Record<string, Shape[][]>>({});
  const [textInput, setTextInput] = useState<{ x: number; y: number; value: string } | null>(null);
  const [wbSaveFeedback, setWbSaveFeedback] = useState<'idle' | 'saving' | 'saved' | 'restricted'>('idle');

  const wbTabsRef = useRef<WhiteboardTabDoc[]>(wbTabs);
  wbTabsRef.current = wbTabs;
  const activeWbTabIdRef = useRef<string>(activeWbTabId);
  activeWbTabIdRef.current = activeWbTabId;
  const activeWbTab = useMemo(
    () => wbTabs.find((t) => t.id === activeWbTabId) || wbTabs[0],
    [wbTabs, activeWbTabId]
  );
  const shapes = activeWbTab?.shapes || [];
  const undoStack = undoStacksByBoard[activeWbTab?.id || 'board-1'] || [];

  const shapesRef = useRef<Shape[]>([]);
  shapesRef.current = shapes;
  const currentShapeRef = useRef<Shape | null>(null);
  const suppressNextRoomPersistRef = useRef<Set<string>>(new Set());
  const wbSaveTimersRef = useRef<Map<string, number>>(new Map());
  const seededLegacyWbRef = useRef<boolean>(false);

  const updateActiveBoardShapes = useCallback(
    (updater: Shape[] | ((prev: Shape[]) => Shape[]), targetBoardId?: string) => {
      const id = targetBoardId || activeWbTabIdRef.current;
      setWbTabs((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t;
          const nextShapes = typeof updater === 'function' ? updater(t.shapes) : updater;
          return { ...t, shapes: nextShapes, shapeCount: nextShapes.length, updatedAtMs: Date.now() };
        })
      );
    },
    []
  );

  // Subscribe to persistent multi-tab whiteboards in Firestore
  useEffect(() => {
    if (!meetingId || meetingId.startsWith('personal-')) return;
    const boardsQ = query(
      collection(db, 'rooms', meetingId, 'workspaceBoards'),
      orderBy('order', 'asc'),
      limit(25)
    );
    const unsubBoards = onSnapshot(
      boardsQ,
      (snap) => {
        if (snap.empty) return;
        seededLegacyWbRef.current = true;
        const incoming: WhiteboardTabDoc[] = snap.docs
          .map((d) => {
            const data = d.data() as any;
            return {
              id: d.id,
              roomId: meetingId,
              title: String(data?.title || 'Board').slice(0, 60),
              order: typeof data?.order === 'number' ? data.order : 0,
              shapes: Array.isArray(data?.shapes) ? (data.shapes as Shape[]) : [],
              shapeCount: typeof data?.shapeCount === 'number' ? data.shapeCount : 0,
              createdAtMs: typeof data?.createdAtMs === 'number' ? data.createdAtMs : Date.now(),
              updatedAtMs: typeof data?.updatedAtMs === 'number' ? data.updatedAtMs : Date.now(),
              createdBy: data?.createdBy,
            };
          })
          .sort((a, b) => a.order - b.order);

        setWbTabs((prev) => {
          if (
            prev.length === incoming.length &&
            prev.every(
              (p, i) =>
                p.id === incoming[i].id &&
                p.title === incoming[i].title &&
                p.order === incoming[i].order &&
                JSON.stringify(p.shapes) === JSON.stringify(incoming[i].shapes)
            )
          ) {
            return prev;
          }
          incoming.forEach((tab) => suppressNextRoomPersistRef.current.add(tab.id));
          return incoming;
        });
        setActiveWbTabId((curr) => (incoming.some((t) => t.id === curr) ? curr : incoming[0].id));
      },
      () => {}
    );

    // Seed Board 1 from legacy single-whiteboard doc if workspaceBoards hasn't been created yet
    const legacyWbRef = doc(db, 'rooms', meetingId, 'workspace', 'whiteboard');
    const unsubLegacy = onSnapshot(
      legacyWbRef,
      (snap) => {
        if (seededLegacyWbRef.current || !snap.exists()) return;
        const data = snap.data();
        if (!Array.isArray(data?.shapes) || data.shapes.length === 0) return;
        const incoming = data.shapes as Shape[];
        setWbTabs((prev) => {
          if (prev.length !== 1 || prev[0].id !== 'board-1') return prev;
          if (JSON.stringify(prev[0].shapes) === JSON.stringify(incoming)) return prev;
          suppressNextRoomPersistRef.current.add('board-1');
          return [{ ...prev[0], shapes: incoming, shapeCount: incoming.length }];
        });
      },
      () => {}
    );

    return () => {
      unsubBoards();
      unsubLegacy();
    };
  }, [meetingId]);

  const persistWhiteboardNow = useCallback(
    async (shapesToSave: Shape[], isManual = false, tabToSave?: WhiteboardTabDoc) => {
      if (!meetingId) return;
      if (isManual) setWbSaveFeedback('saving');
      const targetTab = tabToSave || wbTabsRef.current.find((t) => t.id === activeWbTabIdRef.current) || wbTabsRef.current[0];
      try {
        if (targetTab) {
          await saveRoomWhiteboardTab(meetingId, {
            id: targetTab.id,
            title: targetTab.title,
            order: targetTab.order,
            shapes: shapesToSave,
            createdAtMs: targetTab.createdAtMs,
            createdBy: targetTab.createdBy || myId,
          });
        }
        // Mirror first tab to legacy room doc for full post-meeting snapshot compatibility
        if (!targetTab || targetTab.order === 0 || targetTab.id === wbTabsRef.current[0]?.id) {
          await saveRoomWhiteboardWorkspace(meetingId, shapesToSave, {
            meetingTitle,
            hostId,
            hostName,
            policy: whiteboardSavePolicy,
          });
        }
        const canSaveToMyAccount = Boolean(user?.uid) && (isHost || whiteboardSavePolicy === 'all_participants');
        if (canSaveToMyAccount && user?.uid && shapesToSave.length > 0) {
          await saveUserWhiteboardSnapshot(user.uid, meetingId, {
            meetingTitle,
            hostId,
            hostName,
            policy: whiteboardSavePolicy,
            shapes: shapesToSave,
          });
          if (isManual) {
            setWbSaveFeedback('saved');
            setTimeout(() => setWbSaveFeedback('idle'), 2200);
          }
        } else if (isManual) {
          setWbSaveFeedback(user?.uid && !isHost && whiteboardSavePolicy === 'host_only' ? 'restricted' : 'saved');
          setTimeout(() => setWbSaveFeedback('idle'), 2600);
        }
      } catch {
        if (isManual) setWbSaveFeedback('idle');
      }
    },
    [meetingId, meetingTitle, hostId, hostName, whiteboardSavePolicy, user?.uid, isHost, myId]
  );

  // Debounced auto-save for active whiteboard tab edits
  useEffect(() => {
    if (!meetingId || !activeWbTab) return;
    if (suppressNextRoomPersistRef.current.has(activeWbTab.id)) {
      suppressNextRoomPersistRef.current.delete(activeWbTab.id);
      return;
    }
    const prevTimer = wbSaveTimersRef.current.get(activeWbTab.id);
    if (prevTimer) clearTimeout(prevTimer);
    wbSaveTimersRef.current.set(
      activeWbTab.id,
      window.setTimeout(() => {
        void persistWhiteboardNow(activeWbTab.shapes, false, activeWbTab);
      }, 900)
    );
  }, [activeWbTab?.id, activeWbTab?.shapes, activeWbTab?.title, meetingId, persistWhiteboardNow]);

  useEffect(() => {
    return () => {
      wbSaveTimersRef.current.forEach((t) => clearTimeout(t));
    };
  }, []);

  const handleCreateWhiteboardTab = () => {
    const nextOrder = wbTabs.length > 0 ? Math.max(...wbTabs.map((t) => t.order)) + 1 : 0;
    const newId = `board-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const newTab: WhiteboardTabDoc = {
      id: newId,
      roomId: scopeKey,
      title: `Board ${wbTabs.length + 1}`,
      order: nextOrder,
      shapes: [],
      shapeCount: 0,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      createdBy: myId,
    };
    setWbTabs((prev) => [...prev, newTab]);
    setActiveWbTabId(newId);
    if (meetingId) {
      void saveRoomWhiteboardTab(meetingId, newTab);
    }
    if (onBroadcast) {
      onBroadcast({ type: 'whiteboard-tab-create', senderId: myId, tab: newTab });
    }
  };

  const handleDuplicateWhiteboardTab = (tab: WhiteboardTabDoc) => {
    const nextOrder = wbTabs.length > 0 ? Math.max(...wbTabs.map((t) => t.order)) + 1 : 0;
    const newId = `board-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const newTab: WhiteboardTabDoc = {
      id: newId,
      roomId: scopeKey,
      title: `${tab.title} copy`.slice(0, 60),
      order: nextOrder,
      shapes: tab.shapes.map((s) => ({ ...s, id: `${s.id}-c${Math.random().toString(36).slice(2, 5)}` })),
      shapeCount: tab.shapes.length,
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      createdBy: myId,
    };
    setWbTabs((prev) => [...prev, newTab]);
    setActiveWbTabId(newId);
    if (meetingId) {
      void saveRoomWhiteboardTab(meetingId, newTab);
    }
    if (onBroadcast) {
      onBroadcast({ type: 'whiteboard-tab-create', senderId: myId, tab: newTab });
    }
  };

  const handleRenameWhiteboardTabCommit = (boardId: string) => {
    const clean = renamingWbTabDraft.trim().slice(0, 60);
    setRenamingWbTabId(null);
    if (!clean) return;
    const target = wbTabsRef.current.find((t) => t.id === boardId);
    if (!target || target.title === clean) return;
    const updated = { ...target, title: clean, updatedAtMs: Date.now() };
    setWbTabs((prev) => prev.map((t) => (t.id === boardId ? updated : t)));
    if (meetingId) {
      void saveRoomWhiteboardTab(meetingId, updated);
    }
    if (onBroadcast) {
      onBroadcast({ type: 'whiteboard-tab-rename', senderId: myId, boardId, title: clean });
    }
  };

  const handleDeleteWhiteboardTab = (boardId: string) => {
    if (wbTabs.length <= 1) return;
    const remaining = wbTabs.filter((t) => t.id !== boardId);
    setWbTabs(remaining);
    if (activeWbTabId === boardId) {
      setActiveWbTabId(remaining[0].id);
    }
    if (meetingId) {
      void deleteRoomWhiteboardTab(meetingId, boardId).catch(() => {});
    }
    if (onBroadcast) {
      onBroadcast({ type: 'whiteboard-tab-delete', senderId: myId, boardId });
    }
  };

  const renderShapes = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const allShapes = [...shapesRef.current, ...(currentShapeRef.current ? [currentShapeRef.current] : [])];

    allShapes.forEach((shape) => {
      ctx.beginPath();
      ctx.strokeStyle = shape.type === 'eraser' ? '#ffffff' : shape.color;
      ctx.lineWidth = shape.type === 'eraser' ? shape.width * 4 : shape.width;

      if (shape.type === 'pencil' || shape.type === 'eraser') {
        if (shape.points.length < 2) {
          if (shape.points.length === 1) {
            ctx.fillStyle = shape.type === 'eraser' ? '#ffffff' : shape.color;
            ctx.arc(shape.points[0].x, shape.points[0].y, shape.width / 2, 0, Math.PI * 2);
            ctx.fill();
          }
          return;
        }
        ctx.moveTo(shape.points[0].x, shape.points[0].y);
        for (let i = 1; i < shape.points.length; i++) {
          ctx.lineTo(shape.points[i].x, shape.points[i].y);
        }
        ctx.stroke();
      } else if (shape.type === 'line') {
        if (shape.points.length < 2) return;
        const start = shape.points[0];
        const end = shape.points[shape.points.length - 1];
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
      } else if (shape.type === 'rect') {
        if (shape.points.length < 2) return;
        const start = shape.points[0];
        const end = shape.points[shape.points.length - 1];
        ctx.strokeRect(start.x, start.y, end.x - start.x, end.y - start.y);
      } else if (shape.type === 'circle') {
        if (shape.points.length < 2) return;
        const start = shape.points[0];
        const end = shape.points[shape.points.length - 1];
        const radius = Math.sqrt(Math.pow(end.x - start.x, 2) + Math.pow(end.y - start.y, 2));
        ctx.arc(start.x, start.y, radius, 0, 2 * Math.PI);
        ctx.stroke();
      } else if (shape.type === 'text' && shape.text) {
        ctx.font = `bold ${shape.width * 5}px Roboto, sans-serif`;
        ctx.fillStyle = shape.color;
        ctx.fillText(shape.text, shape.points[0].x, shape.points[0].y);
      }
    });
  }, []);

  useEffect(() => {
    if (mode !== 'whiteboard') return;

    const updateCanvasSize = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      if (canvas.width !== rect.width || canvas.height !== rect.height) {
        canvas.width = rect.width;
        canvas.height = rect.height;
        renderShapes();
      }
    };

    updateCanvasSize();
    const observer = new ResizeObserver(() => requestAnimationFrame(updateCanvasSize));
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [mode, renderShapes]);

  useEffect(() => {
    if (mode === 'whiteboard') {
      renderShapes();
    }
  }, [shapes, activeWbTabId, mode, renderShapes]);

  const getCanvasPos = (e: React.PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    const pos = getCanvasPos(e);
    setIsDrawing(true);
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);

    if (tool === 'text') {
      setTextInput({ x: pos.x, y: pos.y, value: '' });
      setIsDrawing(false);
      return;
    }

    const newShape: Shape = {
      id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: tool,
      points: [pos],
      color: tool === 'eraser' ? '#ffffff' : drawColor,
      width: lineWidth,
    };

    currentShapeRef.current = newShape;
    renderShapes();
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const pos = getCanvasPos(e);
    // Throttled live collaborator cursor broadcast on the active whiteboard tab
    const now = Date.now();
    if (onBroadcast && now - lastWbCursorEmitRef.current > 65) {
      lastWbCursorEmitRef.current = now;
      onBroadcast({
        type: 'whiteboard-cursor',
        senderId: myId,
        name: myName,
        color: myColor,
        boardId: activeWbTabIdRef.current,
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        tool,
      });
    }

    if (!isDrawing || !currentShapeRef.current) return;

    if (currentShapeRef.current.type === 'pencil' || currentShapeRef.current.type === 'eraser') {
      currentShapeRef.current.points.push(pos);
    } else {
      currentShapeRef.current.points = [currentShapeRef.current.points[0], pos];
    }
    renderShapes();
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!isDrawing || !currentShapeRef.current) return;
    setIsDrawing(false);

    try {
      (e.target as HTMLCanvasElement).releasePointerCapture(e.pointerId);
    } catch {}

    const finishedShape = currentShapeRef.current;
    currentShapeRef.current = null;
    const boardId = activeWbTabIdRef.current;

    setUndoStacksByBoard((prev) => ({
      ...prev,
      [boardId]: [...(prev[boardId] || []).slice(-30), shapesRef.current],
    }));
    updateActiveBoardShapes((prev) => [...prev, finishedShape], boardId);

    if (onBroadcast) {
      onBroadcast({
        type: 'whiteboard-stroke',
        senderId: myId,
        boardId,
        shape: finishedShape,
      });
    }
  };

  const clearCanvas = () => {
    const boardId = activeWbTabIdRef.current;
    setUndoStacksByBoard((prev) => ({
      ...prev,
      [boardId]: [...(prev[boardId] || []).slice(-30), shapes],
    }));
    updateActiveBoardShapes([], boardId);
    if (onBroadcast) {
      onBroadcast({
        type: 'whiteboard-clear',
        senderId: myId,
        boardId,
      });
    }
  };

  const undoCanvas = () => {
    const boardId = activeWbTabIdRef.current;
    const boardUndo = undoStacksByBoard[boardId] || [];
    if (boardUndo.length === 0) return;
    const prevShapes = boardUndo[boardUndo.length - 1];
    setUndoStacksByBoard((prev) => ({
      ...prev,
      [boardId]: boardUndo.slice(0, -1),
    }));
    updateActiveBoardShapes(prevShapes, boardId);
    if (onBroadcast) {
      onBroadcast({
        type: 'whiteboard-sync',
        senderId: myId,
        boardId,
        shapes: prevShapes,
      });
    }
  };

  const exportWhiteboard = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const safeTitle = (activeWbTab?.title || 'whiteboard').replace(/[^a-zA-Z0-9_-]/g, '_');
    const link = document.createElement('a');
    link.download = `${safeTitle}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const activeWbRemoteCursors = useMemo(
    () => Array.from(wbRemoteCursors.values()).filter((c) => c.boardId === activeWbTab?.id),
    [wbRemoteCursors, activeWbTab?.id]
  );

  // Convert a formatted preview file (.docx / .pptx / .odt / .rtf) into an editable rich HTML document
  const handleConvertToRichDoc = useCallback(
    (html: string, sourceName: string) => {
      const cleanHtml = sanitizeRichDocumentHtml(html);
      const baseName = sourceName.replace(/\.[^.]+$/, '').trim() || 'Document';
      const newName = `${baseName} (Edited).html`;
      const newFile: WorkspaceFile = {
        id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        scopeKey,
        name: newName,
        content: cleanHtml,
        updatedAt: Date.now(),
        fileType: 'document',
        mimeType: 'text/html',
        sizeBytes: cleanHtml.length,
        isRichHtml: true,
        scanStatus: 'clean',
        pendingCloudSync: scopeKey !== 'local',
        pendingDriveSync: autoSyncToDrive ? 'create' : null,
      };
      updateFileRecord(newFile);
      setActiveFileId(newFile.id);
      setTextViewModeById((prev) => ({ ...prev, [newFile.id]: 'rich' }));
      setMobileView('editor');
      showNotice(`Created editable rich copy "${newName}"`, 'success', 3200);
      if (onBroadcast) {
        onBroadcast({
          type: 'file-create',
          senderId: myId,
          fileId: newFile.id,
          file: newFile.content.length <= 40_000 ? newFile : { ...newFile, content: '' },
        });
      }
    },
    [scopeKey, autoSyncToDrive, updateFileRecord, showNotice, onBroadcast, myId]
  );

  // Drag handler for popped-out floating document window (desktop)
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!popoutDragRef.current) return;
      const dx = e.clientX - popoutDragRef.current.startX;
      const dy = e.clientY - popoutDragRef.current.startY;
      setPopoutPos({
        x: Math.max(8, Math.min(window.innerWidth - 260, popoutDragRef.current.origX + dx)),
        y: Math.max(8, Math.min(window.innerHeight - 100, popoutDragRef.current.origY + dy)),
      });
    };
    const onUp = () => {
      popoutDragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  // Track which Drive files are currently visible inside expanded Drive folders
  const visibleDriveFileIds = useMemo(() => {
    const ids = new Set<string>();
    if (!driveAuth.connected) return ids;
    const walk = (folderId: string, visited: Set<string>) => {
      if (visited.has(folderId)) return;
      visited.add(folderId);
      const children = driveTreeByFolder[folderId] || [];
      for (const item of children) {
        if (item.isFolder) {
          if (expandedDriveFolders.has(item.id)) {
            walk(item.id, visited);
          }
        } else {
          ids.add(item.id);
        }
      }
    };
    walk('root', new Set<string>());
    return ids;
  }, [driveAuth.connected, driveTreeByFolder, expandedDriveFolders]);

  const filteredFiles = files.filter((f) => f.name.toLowerCase().includes(searchQuery.toLowerCase()));
  const workspaceOnlyFiles = useMemo(() => {
    if (!driveAuth.connected) return filteredFiles;
    return filteredFiles.filter((f) => !f.driveFileId || !visibleDriveFileIds.has(f.driveFileId));
  }, [filteredFiles, driveAuth.connected, visibleDriveFileIds]);

  const localFileByDriveId = useMemo(() => {
    const map = new Map<string, WorkspaceFile>();
    for (const f of files) {
      if (f.driveFileId) map.set(f.driveFileId, f);
    }
    return map;
  }, [files]);

  const rootDriveItems = driveTreeByFolder.root || [];
  const hasAnyDriveItems = rootDriveItems.length > 0;

  const activeLanguage: SyntaxLanguage = useMemo(() => {
    if (!activeFile) return 'text';
    return languageOverrides[activeFile.id] || detectLanguageFromFilename(activeFile.name, activeFile.content || '');
  }, [activeFile, languageOverrides]);

  const isWordWrapEnabled = useMemo(() => {
    if (!activeFile) return true;
    if (activeFile.id in wordWrapPref) {
      return wordWrapPref[activeFile.id];
    }
    return activeLanguage === 'text' || activeLanguage === 'markdown';
  }, [activeFile, wordWrapPref, activeLanguage]);

  const tokenizedLines = useMemo(() => {
    if (!activeFile || activeFile.blob || activeFile.content.startsWith('data:')) {
      return [[]];
    }
    return tokenizeCode(activeFile.content || '', activeLanguage);
  }, [activeFile?.content, activeFile?.blob, activeLanguage]);

  const lines = (activeFile?.content || '').split('\n');
  const wordCount = (activeFile?.content || '').trim().split(/\s+/).filter(Boolean).length;
  const charCount = (activeFile?.content || '').length;
  const activeRemoteCursorsInFile = Array.from(remoteCursors.values()).filter((c) => c.fileId === activeFile?.id);

  // Derived offline/sync counts
  const pendingCloudFiles = files.filter((f) => f.pendingCloudSync);
  const pendingDriveCreateFiles = files.filter((f) => f.pendingDriveSync === 'create' && !f.driveFileId);
  const pendingDriveUpdateFiles = files.filter((f) => f.pendingDriveSync === 'update' && Boolean(f.driveFileId));
  const activeUploadTasks = uploadTasks.filter(
    (t) =>
      t.stage === 'queued' ||
      t.stage === 'scanning' ||
      t.stage === 'reading' ||
      t.stage === 'saving' ||
      t.stage === 'uploading_drive' ||
      t.stage === 'downloading_drive'
  );
  const overallUploadPct =
    uploadTasks.length > 0
      ? Math.round(uploadTasks.reduce((acc, t) => acc + t.progress, 0) / uploadTasks.length)
      : 0;

  // Recursive inline Google Drive folder tree renderer
  const renderDriveNodes = (folderId: string, depth: number, parentPath: string): React.ReactNode => {
    const items = driveTreeByFolder[folderId];
    const isFolderLoading = loadingDriveFolders.has(folderId);
    const folderErr = driveFolderErrors[folderId];

    if (isFolderLoading && (!items || items.length === 0)) {
      return (
        <div
          style={{ paddingLeft: `${12 + depth * 14}px` }}
          className="py-1.5 flex items-center gap-2 text-[11px] text-slate-500"
        >
          <Loader2 size={12} className="animate-spin text-slate-500 shrink-0" />
          <span>Loading…</span>
        </div>
      );
    }

    if (folderErr && (!items || items.length === 0)) {
      return (
        <div
          style={{ paddingLeft: `${12 + depth * 14}px` }}
          className="py-1.5 flex items-center justify-between gap-2 text-[11px] text-rose-600 pr-2"
        >
          <span className="truncate">{folderErr}</span>
          <button
            type="button"
            onClick={() => void loadDriveFolder(folderId)}
            className="text-slate-700 underline cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      );
    }

    if (!items || items.length === 0) {
      return (
        <div
          style={{ paddingLeft: `${12 + depth * 14}px` }}
          className="py-1.5 text-[11px] text-slate-400 italic"
        >
          Empty folder
        </div>
      );
    }

    return items.map((item) => {
      const itemPath = parentPath ? `${parentPath} / ${item.name}` : item.name;
      const padLeft = 8 + depth * 14;

      if (item.isFolder) {
        const isExpanded = expandedDriveFolders.has(item.id);
        const isSelectedFolder = selectedDriveFolder?.id === item.id;
        const isLoadingSub = loadingDriveFolders.has(item.id);

        return (
          <div key={item.id}>
            <div
              onClick={() => toggleDriveFolder(item, itemPath)}
              style={{ paddingLeft: `${padLeft}px` }}
              className={cn(
                'group flex items-center justify-between pr-1.5 py-1.5 min-h-[32px] rounded-xl text-xs cursor-pointer transition-colors duration-150',
                isSelectedFolder
                  ? 'bg-emerald-50/80 text-emerald-900 font-medium'
                  : 'text-slate-600 hover:bg-stone-100/80 hover:text-slate-900'
              )}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="w-4 h-4 flex items-center justify-center text-slate-400 shrink-0">
                  {isLoadingSub ? (
                    <Loader2 size={11} className="animate-spin text-slate-600" />
                  ) : isExpanded ? (
                    <ChevronDown size={13} />
                  ) : (
                    <ChevronRight size={13} />
                  )}
                </span>
                {isExpanded ? (
                  <FolderOpen size={14} className="text-amber-600/80 shrink-0" />
                ) : (
                  <Folder size={14} className="text-amber-600/80 shrink-0" />
                )}
                <span className="truncate">{item.name}</span>
              </div>

              <div className="opacity-100 md:opacity-0 md:group-hover:opacity-100 flex items-center gap-0.5 transition-opacity shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedDriveFolder({ id: item.id, name: item.name, path: itemPath });
                    pendingUploadFolderRef.current = { id: item.id, path: itemPath };
                    fileUploadInputRef.current?.click();
                  }}
                  className="p-1 text-slate-500 hover:text-slate-900 hover:bg-white/80 rounded cursor-pointer"
                  title={`Upload into ${item.name}`}
                >
                  <Upload size={11} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedDriveFolder({ id: item.id, name: item.name, path: itemPath });
                    setIsCreatingFolder(true);
                  }}
                  className="p-1 text-slate-500 hover:text-slate-900 hover:bg-white/80 rounded cursor-pointer"
                  title={`New subfolder inside ${item.name}`}
                >
                  <FolderPlus size={11} />
                </button>
              </div>
            </div>

            {isExpanded && (
              <div className="relative">
                {renderDriveNodes(item.id, depth + 1, itemPath)}
              </div>
            )}
          </div>
        );
      }

      const localTwin = localFileByDriveId.get(item.id);
      const isActive = Boolean(activeFile && activeFile.driveFileId === item.id);
      const isOpeningThis = openingDriveItemId === item.id;
      const hasPendingEdits = localTwin?.pendingDriveSync === 'update';

      return (
        <button
          key={item.id}
          type="button"
          onClick={() => void handleOpenDriveFile(item, parentPath)}
          style={{ paddingLeft: `${padLeft + 18}px` }}
          className={cn(
            'w-full group flex items-center justify-between pr-2 py-1.5 min-h-[32px] rounded-lg text-xs text-left cursor-pointer transition-colors duration-150',
            isActive
              ? 'bg-white text-slate-900 font-medium shadow-2xs'
              : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            <NeutralFileIcon name={item.name} size={14} />
            <span className="truncate">{item.name}</span>
            {item.isShortcut && (
              <Link2 size={11} className="text-slate-400 shrink-0" aria-label="Shortcut" />
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 ml-1">
            {isOpeningThis ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-700 font-medium tabular-nums">
                <Loader2 size={11} className="animate-spin" />
                {openingDriveProgress}%
              </span>
            ) : hasPendingEdits ? (
              <span
                className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                title="Unsaved local edits — click Save to Drive in editor"
              />
            ) : null}
          </div>
        </button>
      );
    });
  };

  const renderWorkspaceFileRow = (file: WorkspaceFile) => {
    const isActive = file.id === activeFileId;
    const isEditing = editingFileId === file.id;

    if (isEditing) {
      return (
        <div key={file.id} className="p-1 bg-white rounded-xl border border-neutral-200 flex items-center gap-1">
          <input
            autoFocus
            type="text"
            value={editingFileName}
            onChange={(e) => setEditingFileName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleRenameSubmit(file.id);
              if (e.key === 'Escape') setEditingFileId(null);
            }}
            className="flex-1 px-2 py-1 text-xs outline-none bg-transparent text-slate-900"
          />
          <button
            type="button"
            onClick={() => handleRenameSubmit(file.id)}
            className="p-1 text-slate-700 hover:bg-stone-100 rounded cursor-pointer"
          >
            <Check size={13} />
          </button>
          <button
            type="button"
            onClick={() => setEditingFileId(null)}
            className="p-1 text-slate-500 hover:bg-stone-100 rounded cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      );
    }

    const remoteEditorsCount = Array.from(remoteCursors.values()).filter((c) => c.fileId === file.id).length;

    return (
      <div
        key={file.id}
        draggable
        onDragStart={(e) => {
          draggedFileIdRef.current = file.id;
          e.dataTransfer.setData('application/x-komu-file', file.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          draggedFileIdRef.current = null;
          setIsPopoutDropTarget(false);
        }}
        onClick={() => {
          setActiveFileId(file.id);
          setMobileView('editor');
        }}
        title="Click to open or drag out to edit without the file list"
        className={cn(
          'group flex items-center justify-between px-2.5 py-1.5 min-h-[34px] rounded-xl text-xs cursor-pointer transition-colors duration-150',
          isActive
            ? 'bg-white text-slate-900 font-medium shadow-2xs'
            : 'text-slate-600 hover:bg-white/75 hover:text-slate-900'
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <NeutralFileIcon name={file.name} fileType={file.fileType} size={14} />
          <div className="min-w-0">
            <p className="truncate leading-snug">{file.name}</p>
            {(file.syncError || file.pendingDriveSync || file.pendingCloudSync || file.driveFileId || file.scanStatus === 'warning') && (
              <p className="text-[10px] text-slate-400 flex items-center gap-1 truncate">
                {file.scanStatus === 'warning' ? (
                  <span className="text-amber-700 inline-flex items-center gap-0.5"><ShieldAlert size={9} /> Caution</span>
                ) : file.syncError ? (
                  <span className="text-rose-600">Sync error</span>
                ) : file.pendingDriveSync === 'update' ? (
                  <span className="text-amber-700">Unsaved Drive edits</span>
                ) : file.pendingDriveSync === 'create' || file.pendingCloudSync ? (
                  <span className="text-amber-700">Queued offline</span>
                ) : file.driveFileId ? (
                  <span className="text-emerald-700">Drive</span>
                ) : null}
                {file.sizeBytes ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatWorkspaceBytes(file.sizeBytes)}</span>
                  </>
                ) : null}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {remoteEditorsCount > 0 && (
            <div className="w-4 h-4 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-bold flex items-center justify-center">
              {remoteEditorsCount}
            </div>
          )}

          <div className="hidden md:flex md:opacity-0 md:group-hover:opacity-100 items-center gap-0.5 transition-opacity">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveFileId(file.id);
                setPoppedOutFileId(file.id);
              }}
              className="p-1 text-slate-400 hover:text-emerald-800 hover:bg-emerald-50 rounded transition-colors cursor-pointer"
              title="Pop out document"
            >
              <ExternalLink size={12} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setEditingFileId(file.id);
                setEditingFileName(file.name);
              }}
              className="p-1 text-slate-400 hover:text-slate-900 hover:bg-stone-100 rounded transition-colors cursor-pointer"
              title="Rename"
            >
              <Edit2 size={12} />
            </button>
            <button
              type="button"
              onClick={(e) => handleDuplicateFile(file, e)}
              className="p-1 text-slate-400 hover:text-slate-900 hover:bg-stone-100 rounded transition-colors cursor-pointer"
              title="Duplicate"
            >
              <CopyCheck size={12} />
            </button>
            <button
              type="button"
              onClick={(e) => handleDeleteFile(file, e)}
              className="p-1 text-slate-400 hover:text-rose-600 hover:bg-stone-100 rounded transition-colors cursor-pointer"
              title="Delete"
            >
              <Trash2 size={12} />
            </button>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMobileRowMenuFile(file);
            }}
            aria-label={`Actions for ${file.name}`}
            className="md:hidden w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-stone-100 rounded-lg transition-colors cursor-pointer"
          >
            <MoreHorizontal size={15} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'flex flex-col h-full w-full bg-white overflow-hidden select-none transition-colors',
        variant === 'modal' && 'rounded-2xl',
        isDraggingOver && 'ring-2 ring-inset ring-emerald-700/40 bg-emerald-50/20'
      )}
    >
      {/* Hidden File Input for multi-file upload */}
      <input
        ref={fileUploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFileUpload(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Crisp Single-Row Top Header (zero overlap on mobile & desktop) */}
      <div
        className={cn(
          'bg-white border-b border-neutral-200/60 flex items-center justify-between gap-2 sm:gap-4 shrink-0',
          variant === 'embedded' ? 'px-3 sm:px-6 h-13' : 'px-3 sm:px-4 h-12'
        )}
      >
        <div className="flex items-center gap-2 sm:gap-3.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="w-9 h-9 sm:w-8 sm:h-8 flex items-center justify-center hover:bg-stone-100 rounded-xl text-slate-500 hover:text-slate-900 transition-colors duration-150 cursor-pointer shrink-0"
              title="Back"
            >
              <ChevronLeft size={18} />
            </button>
          )}

          {variant === 'embedded' && (
            <h1 className="hidden sm:block text-lg lg:text-xl font-light text-slate-900 tracking-tight leading-none whitespace-nowrap">
              Workspace
            </h1>
          )}

          <div className="inline-flex p-0.5 bg-stone-100 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setMode('editor')}
              className={cn(
                'flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-[10px] text-xs transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0',
                mode === 'editor'
                  ? 'bg-white text-slate-900 shadow-2xs font-medium'
                  : 'text-slate-500 hover:text-slate-900 font-normal'
              )}
            >
              <FileText size={13} className="shrink-0" />
              <span className="sm:hidden">Docs</span>
              <span className="hidden sm:inline">Documents</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('whiteboard')}
              className={cn(
                'flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-[10px] text-xs transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0',
                mode === 'whiteboard'
                  ? 'bg-white text-slate-900 shadow-2xs font-medium'
                  : 'text-slate-500 hover:text-slate-900 font-normal'
              )}
            >
              <Pencil size={13} className="shrink-0" />
              <span className="sm:hidden">Board</span>
              <span className="hidden sm:inline">Whiteboard</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {mode === 'editor' && (
            driveAuth.connected ? (
              <button
                type="button"
                onClick={() => void loadDriveFolder('root')}
                disabled={!isOnline || loadingDriveFolders.has('root')}
                className="w-9 h-9 sm:w-8 sm:h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-stone-100 rounded-xl transition-colors duration-150 cursor-pointer disabled:opacity-40"
                title="Refresh Drive files"
              >
                <RefreshCw size={14} className={loadingDriveFolders.has('root') ? 'animate-spin' : ''} />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleConnectDrive()}
                disabled={isConnectingDrive || !isOnline}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 sm:h-8 border border-neutral-200 bg-white hover:border-slate-300 hover:bg-stone-50 text-slate-800 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                title="Sign in with Google to browse and edit Drive folders"
              >
                {isConnectingDrive ? <Loader2 size={13} className="animate-spin text-slate-600" /> : <GoogleMarkIcon size={14} />}
                <span className="sm:hidden">Drive</span>
                <span className="hidden sm:inline">Connect Drive</span>
              </button>
            )
          )}

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              className="hidden sm:flex w-8 h-8 items-center justify-center hover:bg-stone-100 rounded-xl text-slate-500 hover:text-slate-900 transition-colors duration-150 cursor-pointer shrink-0"
              title={isMaximized ? 'Restore View' : 'Maximize Workspace'}
            >
              {isMaximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 sm:w-8 sm:h-8 flex items-center justify-center hover:bg-stone-100 rounded-xl text-slate-500 hover:text-slate-900 transition-colors duration-150 cursor-pointer shrink-0"
              title="Close Workspace"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Offline / Connection Drop Banner */}
      {!isOnline && (
        <div className="px-5 py-2 bg-amber-50/90 border-b border-amber-200/70 text-amber-900 flex items-center justify-between gap-3 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff size={14} className="text-amber-700 shrink-0" />
            <span className="truncate">
              Offline mode — edits are saved locally and queued to sync when back online.
            </span>
          </div>
          {(pendingCloudFiles.length > 0 || pendingDriveCreateFiles.length > 0 || pendingDriveUpdateFiles.length > 0) && (
            <span className="text-[11px] font-medium text-amber-800 tabular-nums whitespace-nowrap shrink-0">
              {pendingCloudFiles.length + pendingDriveCreateFiles.length + pendingDriveUpdateFiles.length} queued
            </span>
          )}
        </div>
      )}

      {/* Reconnected Pending Drive Edits Prompt Banner */}
      {isOnline && pendingDriveUpdateFiles.length > 0 && (
        <div className="px-5 py-2 bg-[#FBFBFA] border-b border-neutral-200/60 text-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <CloudUpload size={14} className="text-emerald-700 shrink-0" />
            <span>
              {pendingDriveUpdateFiles.length} Drive file{pendingDriveUpdateFiles.length === 1 ? '' : 's'} edited
              locally {driveAuth.connected ? '— ready to save back to Google Drive' : '— sign in with Google to save'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!driveAuth.connected) {
                void handleConnectDrive();
              } else {
                setConfirmAction({
                  kind: 'update_batch',
                  files: pendingDriveUpdateFiles.map((f) => ({ id: f.id, name: f.name })),
                });
              }
            }}
            className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap truncate"
          >
            {driveAuth.connected ? 'Save to Drive' : 'Connect Drive'}
          </button>
        </div>
      )}

      {/* Non-intrusive Workspace Notice Banner */}
      {workspaceNotice && (
        <div
          className={cn(
            'px-5 py-1.5 border-b text-xs flex items-center justify-between gap-2 shrink-0',
            workspaceNotice.tone === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : workspaceNotice.tone === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : workspaceNotice.tone === 'success'
                  ? 'bg-emerald-50/80 border-emerald-200/60 text-emerald-800'
                  : 'bg-[#FBFBFA] border-neutral-200/60 text-slate-700'
          )}
        >
          <span className="truncate">{workspaceNotice.text}</span>
          <button
            type="button"
            onClick={() => setWorkspaceNotice(null)}
            className="p-1 opacity-65 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main Flat Unified Workspace Surface (zero boxed nested wrappers) */}
      {mode === 'editor' ? (
        <div
          ref={splitContainerRef}
          className={cn(
            'flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden bg-white',
            isResizingSplit && 'select-none cursor-col-resize'
          )}
        >
          {/* Left Column: Slim Unified File Sidebar */}
          {(!isDesktopMd || !isExplorerCollapsed) && (
            <div
              style={isDesktopMd ? { width: `${filesWidthPx}px` } : undefined}
              className={cn(
                'w-full md:flex-none bg-[#FBFBFA] flex flex-col min-h-0 overflow-hidden',
                mobileView === 'editor' ? 'hidden md:flex' : 'flex flex-1 md:flex-none'
              )}
            >
              {/* Slim Search + Inline Actions */}
              <div className="px-3 pt-3 pb-2 space-y-1.5 shrink-0">
                <div className="flex items-center gap-1">
                  <div className="flex-1 min-w-0 flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-neutral-200/80 rounded-xl text-xs focus-within:border-emerald-700/50 transition-colors duration-150">
                    <Search size={12} className="text-slate-400 shrink-0" />
                    <input
                      type="text"
                      placeholder="Search files…"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full min-w-0 bg-transparent border-none outline-none text-xs text-slate-900 placeholder-slate-400"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="text-[#9890A8] hover:text-[#1E1A2B] cursor-pointer shrink-0"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingFolder(false);
                      setIsCreatingFile((v) => !v);
                    }}
                    className="w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-white rounded-xl transition-colors duration-150 cursor-pointer shrink-0"
                    title="New Document"
                  >
                    <Plus size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      pendingUploadFolderRef.current = null;
                      fileUploadInputRef.current?.click();
                    }}
                    className="w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-white rounded-xl transition-colors duration-150 cursor-pointer shrink-0"
                    title="Upload files"
                  >
                    <Upload size={13} />
                  </button>
                  {driveAuth.connected && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingFile(false);
                        setIsCreatingFolder((v) => !v);
                      }}
                      className="w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-white rounded-xl transition-colors duration-150 cursor-pointer shrink-0"
                      title="New Drive Folder"
                    >
                      <FolderPlus size={13} />
                    </button>
                  )}
                </div>

                {/* Active Target Folder Indicator */}
                {selectedDriveFolder && driveAuth.connected && (
                  <div className="flex items-center justify-between gap-2 px-2 py-1 bg-white/75 rounded-lg text-[11px] text-[#6E677D]">
                    <span className="truncate">
                      Folder: <span className="font-medium text-[#1E1A2B]">{selectedDriveFolder.name}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDriveFolder(null)}
                      className="text-[#9890A8] hover:text-[#1E1A2B] cursor-pointer shrink-0"
                      title="Reset target to My Drive root"
                    >
                      <X size={11} />
                    </button>
                  </div>
                )}
              </div>

              {/* Inline New File Form */}
              <AnimatePresence>
                {isCreatingFile && (
                  <motion.form
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    onSubmit={(e) => void handleCreateFile(e)}
                    className="px-2.5 pb-2 flex items-center gap-1 overflow-hidden"
                  >
                    <input
                      autoFocus
                      type="text"
                      placeholder="notes.md or app.js"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-neutral-200 rounded-xl text-xs outline-none text-slate-900"
                    />
                    <button
                      type="submit"
                      className="p-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs cursor-pointer shrink-0"
                    >
                      <Check size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingFile(false);
                        setNewFileName('');
                      }}
                      className="p-1 text-slate-500 hover:text-slate-900 rounded-lg text-xs cursor-pointer shrink-0"
                    >
                      <X size={12} />
                    </button>
                  </motion.form>
                )}
              </AnimatePresence>

              {/* Inline New Drive Folder Form */}
              <AnimatePresence>
                {isCreatingFolder && (
                  <motion.form
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    onSubmit={(e) => void handleCreateDriveFolder(e)}
                    className="px-3 pb-2 flex items-center gap-1 overflow-hidden"
                  >
                    <input
                      autoFocus
                      type="text"
                      placeholder={`Folder in ${selectedDriveFolder?.name || 'Drive'}`}
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-neutral-200 rounded-xl text-xs outline-none text-slate-900"
                    />
                    <button
                      type="submit"
                      disabled={isSubmittingFolder}
                      className="p-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {isSubmittingFolder ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreatingFolder(false);
                        setNewFolderName('');
                      }}
                      className="p-1 text-slate-500 hover:text-slate-900 rounded-lg text-xs cursor-pointer shrink-0"
                    >
                      <X size={12} />
                    </button>
                  </motion.form>
                )}
              </AnimatePresence>

              {/* Scrollable Folder & Files Tree */}
              <div className="flex-1 overflow-y-auto px-2.5 pb-4 space-y-3">
                {isInitialLoading ? (
                  <div className="flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 gap-2">
                    <Loader2 size={15} className="animate-spin text-slate-600" />
                    <span>Loading…</span>
                  </div>
                ) : (
                  <>
                    {/* Google Drive Section */}
                    {!driveAuth.connected ? (
                      <div className="bg-white border border-neutral-200/70 rounded-xl p-3 space-y-2">
                        <div className="flex items-center gap-2">
                          <HardDrive size={13} className="text-slate-600 shrink-0" />
                          <span className="text-xs font-medium text-slate-900">Google Drive</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleConnectDrive()}
                          disabled={isConnectingDrive || !isOnline}
                          className="w-full py-1.5 px-2.5 rounded-lg bg-stone-100 hover:bg-stone-200/70 text-slate-800 text-[11px] font-medium transition-colors duration-150 cursor-pointer disabled:opacity-50 whitespace-nowrap truncate"
                        >
                          {isConnectingDrive ? 'Connecting…' : 'Connect Drive'}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        <div className="px-1.5 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          <span>Google Drive</span>
                        </div>

                        {searchQuery.trim().length > 0 ? (
                          <div className="space-y-0.5">
                            {isSearchingDrive ? (
                              <div className="px-2 py-2 flex items-center gap-2 text-xs text-slate-500">
                                <Loader2 size={12} className="animate-spin text-slate-600" />
                                <span>Searching…</span>
                              </div>
                            ) : driveSearchItems && driveSearchItems.length > 0 ? (
                              driveSearchItems.map((item) => {
                                const isActive = Boolean(activeFile && activeFile.driveFileId === item.id);
                                const isOpeningThis = openingDriveItemId === item.id;
                                return item.isFolder ? (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      setSearchQuery('');
                                      setSelectedDriveFolder({ id: item.id, name: item.name, path: item.name });
                                      setExpandedDriveFolders((prev) => new Set(prev).add(item.id));
                                      void loadDriveFolder(item.id);
                                    }}
                                    className="w-full flex items-center gap-2 px-2 py-1.5 min-h-[32px] rounded-lg text-xs text-slate-600 hover:bg-white/80 text-left cursor-pointer"
                                  >
                                    <Folder size={13} className="text-amber-600/80 shrink-0" />
                                    <span className="truncate">{item.name}</span>
                                  </button>
                                ) : (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => void handleOpenDriveFile(item, 'Search Results')}
                                    className={cn(
                                      'w-full flex items-center justify-between px-2 py-1.5 min-h-[32px] rounded-lg text-xs text-left cursor-pointer transition-colors duration-150',
                                      isActive
                                        ? 'bg-white text-slate-900 font-medium shadow-2xs'
                                        : 'text-slate-600 hover:bg-white/75'
                                    )}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <NeutralFileIcon name={item.name} size={13} />
                                      <span className="truncate">{item.name}</span>
                                    </div>
                                    {isOpeningThis && (
                                      <span className="text-[10px] text-emerald-700 tabular-nums shrink-0">
                                        {openingDriveProgress}%
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            ) : (
                              <p className="px-2 py-1.5 text-[11px] text-slate-400">No matches.</p>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-0.5">{renderDriveNodes('root', 0, 'My Drive')}</div>
                        )}
                      </div>
                    )}

                    {/* Local Files Section */}
                    <div className="space-y-1">
                      <div className="px-1.5 py-0.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <span>Documents</span>
                        <span className="tabular-nums">{workspaceOnlyFiles.length}</span>
                      </div>
                      {workspaceOnlyFiles.length > 0 ? (
                        <div className="space-y-0.5">{workspaceOnlyFiles.map(renderWorkspaceFileRow)}</div>
                      ) : (
                        <p className="px-1.5 py-2 text-[11px] text-[#9890A8]">
                          No local files
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Live Per-File Upload & Sync Progress Panel */}
              {uploadTasks.length > 0 && (
                <div className="border-t border-neutral-200/60 bg-white/80">
                  <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setIsUploadPanelExpanded((v) => !v)}
                      className="flex items-center gap-1.5 font-medium text-slate-900 cursor-pointer min-w-0"
                    >
                      {activeUploadTasks.length > 0 ? (
                        <Loader2 size={13} className="animate-spin text-emerald-700 shrink-0" />
                      ) : (
                        <Check size={13} className="text-emerald-700 shrink-0" />
                      )}
                      <span className="truncate tabular-nums">
                        {activeUploadTasks.length > 0
                          ? `Uploading ${activeUploadTasks.length} of ${uploadTasks.length} · ${overallUploadPct}%`
                          : `${uploadTasks.length} file${uploadTasks.length === 1 ? '' : 's'} processed`}
                      </span>
                    </button>
                    {activeUploadTasks.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setUploadTasks([])}
                        className="text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {isUploadPanelExpanded && (
                    <div className="px-3 pb-2.5 max-h-36 overflow-y-auto space-y-2 custom-scroll">
                      {uploadTasks.map((task) => {
                        const stageLabel =
                          task.stage === 'queued'
                            ? 'Queued'
                            : task.stage === 'scanning'
                              ? 'Scanning'
                              : task.stage === 'reading'
                                ? 'Reading'
                                : task.stage === 'saving'
                                  ? 'Saving'
                                  : task.stage === 'uploading_drive'
                                    ? 'Syncing to Drive'
                                    : task.stage === 'downloading_drive'
                                      ? 'Opening from Drive'
                                      : task.stage === 'offline_queued'
                                        ? 'Saved offline · queued'
                                        : task.stage === 'blocked'
                                          ? task.error || 'Blocked by safety scan'
                                          : task.stage === 'error'
                                            ? task.error || 'Error'
                                            : task.scanStatus === 'warning'
                                              ? 'Saved · caution'
                                              : 'Clean · saved';
                        return (
                          <div key={task.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-slate-900 font-medium truncate inline-flex items-center gap-1 min-w-0">
                                {task.stage === 'blocked' && <ShieldX size={11} className="text-rose-600 shrink-0" />}
                                {task.stage === 'done' && task.scanStatus === 'clean' && (
                                  <ShieldCheck size={11} className="text-emerald-700 shrink-0" />
                                )}
                                {task.scanStatus === 'warning' && task.stage !== 'blocked' && (
                                  <ShieldAlert size={11} className="text-amber-600 shrink-0" />
                                )}
                                <span className="truncate">{task.name}</span>
                              </span>
                              <span
                                className={cn(
                                  'shrink-0 tabular-nums max-w-[55%] truncate',
                                  task.stage === 'error' || task.stage === 'blocked'
                                    ? 'text-rose-600'
                                    : task.stage === 'offline_queued' || task.scanStatus === 'warning'
                                      ? 'text-amber-700'
                                      : task.stage === 'done'
                                        ? 'text-emerald-700'
                                        : 'text-slate-500'
                                )}
                              >
                                {stageLabel}
                                {task.stage !== 'blocked' && task.stage !== 'error' ? ` · ${task.progress}%` : ''}
                              </span>
                            </div>
                            <div className="h-1 bg-stone-200/80 rounded-full overflow-hidden">
                              <div
                                className={cn(
                                  'h-full transition-all duration-150',
                                  task.stage === 'error' || task.stage === 'blocked'
                                    ? 'bg-rose-500'
                                    : task.stage === 'offline_queued' || task.scanStatus === 'warning'
                                      ? 'bg-amber-500'
                                      : 'bg-emerald-700'
                                )}
                                style={{ width: `${task.progress}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {isOnline && (pendingCloudFiles.length > 0 || pendingDriveCreateFiles.length > 0) && (
                    <button
                      type="button"
                      onClick={() => void flushOfflineQueue()}
                      disabled={isSyncingQueue}
                      className="w-full px-3 py-1.5 border-t border-neutral-200/60 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50/70 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw size={11} className={isSyncingQueue ? 'animate-spin' : ''} />
                      <span>Sync queued</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Reliable Pointer-Captured Split Divider (Desktop) */}
          {!isExplorerCollapsed && (
            <div
              ref={resizerHandleRef}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize file explorer and editor"
              aria-valuemin={168}
              aria-valuemax={480}
              aria-valuenow={filesWidthPx}
              tabIndex={0}
              title="Drag to resize · Double-click to reset"
              onPointerDown={(e) => {
                e.preventDefault();
                activePointerIdRef.current = e.pointerId;
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {}
                setIsResizingSplit(true);
              }}
              onDoubleClick={() => {
                setFilesWidthPx(224);
                filesWidthRef.current = 224;
                try {
                  localStorage.setItem('forum_workspace_split_width_v1', '224');
                } catch {}
              }}
              onKeyDown={(e) => {
                const containerWidth = splitContainerRef.current?.getBoundingClientRect().width || 960;
                const maxAllowed = Math.max(200, Math.min(480, containerWidth - 280));
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  const delta = e.key === 'ArrowLeft' ? -16 : 16;
                  const next = Math.round(Math.max(168, Math.min(maxAllowed, filesWidthPx + delta)));
                  setFilesWidthPx(next);
                  filesWidthRef.current = next;
                  try {
                    localStorage.setItem('forum_workspace_split_width_v1', String(next));
                  } catch {}
                }
              }}
              className={cn(
                'hidden md:flex items-center justify-center w-3 -mx-1.5 z-20 shrink-0 cursor-col-resize touch-none group select-none focus:outline-none relative',
                isResizingSplit ? 'bg-emerald-500/10' : 'hover:bg-slate-900/5'
              )}
            >
              <span
                className={cn(
                  'w-px h-full transition-colors duration-150',
                  isResizingSplit ? 'bg-emerald-600' : 'bg-neutral-200/70 group-hover:bg-slate-400'
                )}
              />
            </div>
          )}

          {/* Right Column: Maximized Flat Document, Rich Editor & Syntax-Highlighted Code Editor */}
          <div
            className={cn(
              'flex-1 flex flex-col min-w-0 min-h-0 bg-white overflow-hidden relative',
              mobileView === 'list' ? 'hidden md:flex' : 'flex flex-1',
              isPopoutDropTarget && 'ring-2 ring-inset ring-emerald-700/40'
            )}
          >
            {isPopoutDropTarget && (
              <div className="pointer-events-none absolute inset-3 z-50 rounded-2xl border-2 border-dashed border-emerald-600/60 bg-emerald-50/40 flex items-center justify-center">
                <span className="px-4 py-2 rounded-full bg-white border border-emerald-200 text-xs font-medium text-emerald-800">
                  Drop to open in focused window
                </span>
              </div>
            )}
            {activeFile ? (
              (() => {
                const ext = getFileExtension(activeFile.name);
                const isBinaryOrMedia =
                  Boolean(activeFile.blob) ||
                  activeFile.content.startsWith('data:') ||
                  isBinaryFileKind(activeFile.fileType, activeFile.name, activeFile.mimeType);
                const isRichCapable = !isBinaryOrMedia && isRichCapableFile(activeFile);
                const isPreviewCapableText =
                  !isBinaryOrMedia &&
                  (activeLanguage === 'markdown' ||
                    ext === 'html' ||
                    ext === 'htm' ||
                    ext === 'svg' ||
                    isTextSpreadsheet(activeFile.name, activeFile.mimeType));
                const activeTextViewMode: 'edit' | 'rich' | 'preview' =
                  textViewModeById[activeFile.id] ??
                  (isTextSpreadsheet(activeFile.name, activeFile.mimeType)
                    ? 'preview'
                    : shouldDefaultToRichEditor(activeFile) && !isBinaryOrMedia
                      ? 'rich'
                      : 'edit');
                const previewModeKind: 'formatted' | 'sandboxed' | undefined =
                  isPreviewCapableText && activeTextViewMode === 'preview'
                    ? activeLanguage === 'markdown'
                      ? 'formatted'
                      : ext === 'html' || ext === 'htm' || ext === 'svg'
                        ? 'sandboxed'
                        : undefined
                    : undefined;
                const isRichEditorRendered = isRichCapable && activeTextViewMode === 'rich';
                const isRichPreviewRendered =
                  isBinaryOrMedia || (isPreviewCapableText && activeTextViewMode === 'preview');
                const activeRichHtml = isRichEditorRendered
                  ? activeFile.isRichHtml || ext === 'html' || ext === 'htm'
                    ? activeFile.content
                    : ext === 'rtf'
                      ? rtfToRichHtml(activeFile.content)
                      : plainTextToRichHtml(activeFile.content)
                  : '';

                return (
              <>
                {/* Clean Google-style File Bar: primary controls visible, secondary tucked into ··· */}
                <div className="px-3 sm:px-5 h-12 bg-white border-b border-neutral-200/60 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setMobileView('list')}
                      className="md:hidden inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-stone-100 hover:bg-stone-200/70 rounded-xl transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
                      title="Back to files"
                    >
                      <ChevronLeft size={14} />
                      <span>Files</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsExplorerCollapsed((v) => !v)}
                      className="hidden md:flex w-8 h-8 items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-stone-100 rounded-xl transition-colors duration-150 cursor-pointer shrink-0"
                      title={isExplorerCollapsed ? 'Show file sidebar' : 'Hide file sidebar'}
                    >
                      {isExplorerCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
                    </button>

                    <NeutralFileIcon name={activeFile.name} fileType={activeFile.fileType} size={15} />

                    {isRenamingHeaderFile ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const trimmed = headerRenameDraft.trim();
                          setIsRenamingHeaderFile(false);
                          if (trimmed && trimmed !== activeFile.name) {
                            const updated: WorkspaceFile = {
                              ...activeFile,
                              name: trimmed,
                              fileType: detectWorkspaceFileKind(trimmed, activeFile.mimeType || ''),
                              updatedAt: Date.now(),
                              pendingCloudSync: scopeKey !== 'local',
                            };
                            updateFileRecord(updated);
                            if (onBroadcast) {
                              onBroadcast({
                                type: 'file-rename',
                                senderId: myId,
                                fileId: activeFile.id,
                                name: trimmed,
                              });
                            }
                          }
                        }}
                        className="flex items-center gap-1 min-w-0 flex-1 max-w-[240px]"
                      >
                        <input
                          autoFocus
                          type="text"
                          value={headerRenameDraft}
                          onChange={(e) => setHeaderRenameDraft(e.target.value)}
                          onBlur={() => setIsRenamingHeaderFile(false)}
                          className="w-full px-2.5 py-1 text-xs sm:text-sm font-medium text-slate-900 bg-stone-50 border border-neutral-300 rounded-xl outline-none"
                        />
                      </form>
                    ) : (
                      <div className="flex items-center gap-1.5 min-w-0 text-xs sm:text-sm">
                        {activeFile.driveFolderPath && (
                          <>
                            <span className="hidden xl:inline text-slate-400 truncate max-w-[140px]">
                              {activeFile.driveFolderPath}
                            </span>
                            <span className="hidden xl:inline text-slate-300">/</span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderRenameDraft(activeFile.name);
                            setIsRenamingHeaderFile(true);
                          }}
                          className="font-medium text-slate-900 truncate hover:underline decoration-neutral-300 underline-offset-4 cursor-pointer text-left"
                          title={activeFile.driveFolderPath ? `${activeFile.driveFolderPath} / ${activeFile.name}` : 'Click to rename file'}
                        >
                          {activeFile.name}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Right Primary Controls + Collaborator Presence + Progressive Overflow Menu */}
                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    {/* Live Collaborator Cursor Chips */}
                    {activeRemoteCursorsInFile.length > 0 && (
                      <div className="hidden lg:flex items-center -space-x-1.5 mr-1" title={activeRemoteCursorsInFile.map((c) => `${c.name}${c.isTyping ? ' (typing)' : ''}`).join(', ')}>
                        {activeRemoteCursorsInFile.slice(0, 4).map((c) => (
                          <span
                            key={c.senderId}
                            style={{ backgroundColor: c.color }}
                            className="w-6 h-6 rounded-full border-2 border-white text-white text-[10px] font-semibold flex items-center justify-center"
                          >
                            {c.initials}
                          </span>
                        ))}
                        {activeRemoteCursorsInFile.length > 4 && (
                          <span className="w-6 h-6 rounded-full border-2 border-white bg-slate-200 text-slate-700 text-[9px] font-semibold flex items-center justify-center">
                            +{activeRemoteCursorsInFile.length - 4}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Rich / Source Toggle for formatted docs */}
                    {isRichCapable && (
                      <button
                        type="button"
                        onClick={() => {
                          const nextMode = activeTextViewMode === 'rich' ? 'edit' : 'rich';
                          setTextViewModeById((prev) => ({ ...prev, [activeFile.id]: nextMode }));
                        }}
                        className={cn(
                          'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap',
                          activeTextViewMode === 'rich'
                            ? 'bg-emerald-50/90 border-emerald-200/80 text-emerald-800'
                            : 'bg-white border-neutral-200/80 hover:border-slate-300 text-slate-700'
                        )}
                        title={activeTextViewMode === 'rich' ? 'Switch to raw text source' : 'Edit with rich formatting toolbar'}
                      >
                        {activeTextViewMode === 'rich' ? <Code2 size={13} /> : <AlignLeft size={13} />}
                        <span className="hidden sm:inline">{activeTextViewMode === 'rich' ? 'Source' : 'Format'}</span>
                      </button>
                    )}

                    {isPreviewCapableText && (
                      <button
                        type="button"
                        onClick={() =>
                          setTextViewModeById((prev) => ({
                            ...prev,
                            [activeFile.id]: activeTextViewMode === 'preview' ? 'edit' : 'preview',
                          }))
                        }
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border border-neutral-200/80 bg-white hover:border-slate-300 text-xs font-medium text-slate-700 transition-colors duration-150 cursor-pointer whitespace-nowrap"
                        title={activeTextViewMode === 'preview' ? 'Switch to raw editor' : 'Open formatted preview'}
                      >
                        {activeTextViewMode === 'preview' ? <Code2 size={13} /> : <Eye size={13} />}
                        <span className="hidden sm:inline">{activeTextViewMode === 'preview' ? 'Edit' : 'Preview'}</span>
                      </button>
                    )}

                    {/* Pop out document without file explorer */}
                    <button
                      type="button"
                      onClick={() => setPoppedOutFileId(activeFile.id)}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border border-neutral-200/80 bg-white hover:border-slate-300 text-xs font-medium text-slate-700 transition-colors duration-150 cursor-pointer whitespace-nowrap"
                      title="Pop out document without file explorer"
                    >
                      <ExternalLink size={13} />
                      <span className="hidden xl:inline">Pop out</span>
                    </button>

                    {activeFile.pendingDriveSync === 'update' && (
                      <button
                        type="button"
                        onClick={() => void handleSaveOrSyncActiveToDrive(activeFile)}
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-xl text-xs font-medium bg-emerald-50/90 text-emerald-800 border border-emerald-200/80 hover:bg-emerald-100/80 transition-colors duration-150 cursor-pointer whitespace-nowrap"
                        title="Save changes back to Google Drive"
                      >
                        <HardDrive size={13} />
                        <span className="sm:hidden">Save</span>
                        <span className="hidden sm:inline">Save to Drive</span>
                      </button>
                    )}

                    {!isBinaryOrMedia ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsAIAssistOpen((prev) => !prev);
                          setIsAIMinimized(false);
                          setIsAiMenuOpen(false);
                        }}
                        className={cn(
                          'inline-flex items-center gap-1.5 h-8 px-3 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap',
                          isAIAssistOpen
                            ? 'bg-[#5B2E91] text-white'
                            : 'bg-[#FAF8FD] text-[#5B2E91] border border-[#EAE5F3] hover:bg-[#F5F1FC]'
                        )}
                        title="Ask AI"
                      >
                        <PenLine size={13} />
                        <span>Ask AI</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleDownloadFile}
                        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-stone-100 transition-colors duration-150 cursor-pointer whitespace-nowrap"
                        title="Download file"
                      >
                        <Download size={14} />
                        <span className="hidden sm:inline">Download</span>
                      </button>
                    )}

                    {/* Clean Progressive Disclosure Trigger (···) */}
                    <div className="relative" ref={fileActionsMenuRef}>
                      <button
                        type="button"
                        onClick={() => setIsFileActionsOpen((v) => !v)}
                        aria-label="More file options"
                        aria-expanded={isFileActionsOpen}
                        className={cn(
                          'w-8 h-8 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                          isFileActionsOpen
                            ? 'bg-stone-100 text-slate-900'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-stone-100'
                        )}
                        title="More options"
                      >
                        <MoreHorizontal size={16} />
                      </button>

                      {/* Desktop Popover Menu */}
                      {isFileActionsOpen && isDesktopMd && (
                        <div className="absolute right-0 mt-1.5 w-64 bg-white border border-neutral-200/90 rounded-2xl shadow-xl py-2 z-50 text-xs text-slate-700">
                          {activeRemoteCursorsInFile.length > 0 && (
                            <div className="px-3.5 py-2 border-b border-neutral-100 text-[11px] text-slate-500">
                              Editing now:{' '}
                              {activeRemoteCursorsInFile.map((c) => `${c.name} (L${c.line})`).join(', ')}
                            </div>
                          )}

                          {!isBinaryOrMedia && (
                            <div className="px-3.5 py-2 space-y-2 border-b border-neutral-100">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-slate-500">Syntax</span>
                                <div className="w-[136px]">
                                  <CustomDropdown
                                    options={LANGUAGE_OPTIONS.map((opt) => ({
                                      value: opt.id,
                                      label: opt.label,
                                    }))}
                                    value={activeLanguage}
                                    onChange={(nextVal) => {
                                      setLanguageOverrides((prev) => ({
                                        ...prev,
                                        [activeFile.id]: nextVal as SyntaxLanguage,
                                      }));
                                    }}
                                    compact
                                    isBright
                                  />
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  setWordWrapPref((prev) => ({ ...prev, [activeFile.id]: !isWordWrapEnabled }))
                                }
                                className="w-full flex items-center justify-between py-1 text-left text-slate-700 hover:text-slate-900 cursor-pointer"
                              >
                                <span className="flex items-center gap-2">
                                  <WrapText size={13} className="text-slate-500" />
                                  <span>Word wrap</span>
                                </span>
                                <span
                                  className={cn(
                                    'text-[11px] font-medium px-2 py-0.5 rounded-md',
                                    isWordWrapEnabled
                                      ? 'bg-emerald-50 text-emerald-800'
                                      : 'bg-stone-100 text-slate-500'
                                  )}
                                >
                                  {isWordWrapEnabled ? 'On' : 'Off'}
                                </span>
                              </button>
                            </div>
                          )}

                          <div className="py-1">
                            <button
                              type="button"
                              onClick={() => {
                                setIsFileActionsOpen(false);
                                void handleSaveOrSyncActiveToDrive(activeFile);
                              }}
                              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-stone-50 text-left cursor-pointer whitespace-nowrap"
                            >
                              <HardDrive size={13} className="text-slate-500 shrink-0" />
                              <span>{activeFile.driveFileId ? 'Save changes to Drive' : 'Sync to Google Drive'}</span>
                            </button>

                            {activeFile.driveWebViewLink && (
                              <a
                                href={activeFile.driveWebViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={() => setIsFileActionsOpen(false)}
                                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-stone-50 text-left whitespace-nowrap"
                              >
                                <ExternalLink size={13} className="text-slate-500 shrink-0" />
                                <span>Open in Google Drive</span>
                              </a>
                            )}

                            {!isBinaryOrMedia && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleCopyCode();
                                  setIsFileActionsOpen(false);
                                }}
                                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-stone-50 text-left cursor-pointer whitespace-nowrap"
                              >
                                {copiedCode ? (
                                  <Check size={13} className="text-emerald-700 shrink-0" />
                                ) : (
                                  <Copy size={13} className="text-slate-500 shrink-0" />
                                )}
                                <span>{copiedCode ? 'Copied content' : 'Copy content'}</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                handleDownloadFile();
                                setIsFileActionsOpen(false);
                              }}
                              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-stone-50 text-left cursor-pointer whitespace-nowrap"
                            >
                              <Download size={13} className="text-slate-500 shrink-0" />
                              <span>Download file</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setHeaderRenameDraft(activeFile.name);
                                setIsRenamingHeaderFile(true);
                                setIsFileActionsOpen(false);
                              }}
                              className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-stone-50 text-left cursor-pointer whitespace-nowrap"
                            >
                              <Edit2 size={13} className="text-slate-500 shrink-0" />
                              <span>Rename</span>
                            </button>
                          </div>

                          <div className="px-3.5 pt-2 pb-1 border-t border-neutral-100 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                            <span>{formatWorkspaceBytes(activeFile.sizeBytes ?? charCount)}</span>
                            {!isBinaryOrMedia && <span>{wordCount} words</span>}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Editor / Canvas Area with Floating AI Assist Dock */}
                <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">

                {/* Editor / Multi-Format Rich Preview / Rich Text Editor Canvas */}
                {isRichEditorRendered ? (
                  <RichDocumentEditor
                    html={activeRichHtml}
                    onChangeHtml={(nextHtml) => {
                      if (!activeFile.isRichHtml && ext !== 'html' && ext !== 'htm') {
                        setFiles((prev) =>
                          prev.map((f) => (f.id === activeFile.id ? { ...f, isRichHtml: true } : f))
                        );
                      }
                      handleContentChangeForFile(activeFile.id, nextHtml);
                    }}
                    remoteCursors={activeRemoteCursorsInFile}
                    onCursorReport={(payload) => broadcastCursorForFile(activeFile.id, payload)}
                  />
                ) : isRichPreviewRendered ? (
                  <WorkspaceRichPreview
                    file={activeFile}
                    isResizingSplit={isResizingSplit}
                    isOnline={isOnline}
                    onDownload={handleDownloadFile}
                    onConvertToRichDoc={handleConvertToRichDoc}
                    forceTextPreviewMode={previewModeKind}
                    onDownloadDriveFile={
                      activeFile.driveFileId
                        ? () =>
                            void handleOpenDriveFile({
                              id: activeFile.driveFileId!,
                              name: activeFile.name,
                              mimeType: activeFile.mimeType || 'application/octet-stream',
                              webViewLink: activeFile.driveWebViewLink,
                              isGoogleDoc: false,
                              isGoogleSheet: false,
                              isGoogleSlides: false,
                              isFolder: false,
                              isTextEditable: false,
                              isPreviewableMedia: true,
                            }).catch(() => {})
                        : undefined
                    }
                  />
                ) : (
                  (() => {
                    const rawValue = activeFile.content || '';
                    const endsWithNewline = rawValue.endsWith('\n');

                    return (
                      <div
                        ref={editorScrollRef}
                        onClick={() => textareaRef.current?.focus()}
                        className={cn(
                          'flex-1 min-h-0 bg-white relative select-text cursor-text',
                          isWordWrapEnabled ? 'overflow-y-auto overflow-x-hidden' : 'overflow-auto'
                        )}
                      >
                        <div className="min-h-full flex items-stretch">
                          {/* Sticky Line Number Gutter (shares the single scroll container cleanly) */}
                          <div
                            aria-hidden="true"
                            className="sticky left-0 z-10 w-10 sm:w-12 py-5 pr-2.5 sm:pr-3 pl-1.5 sm:pl-2 bg-white border-r border-neutral-100 text-right select-none shrink-0 font-mono text-[12px] leading-[22px] tabular-nums"
                          >
                            {lines.map((_, i) => (
                              <div
                                key={i}
                                className={cn(
                                  'h-[22px] flex items-center justify-end transition-colors duration-100',
                                  cursorPos.line === i + 1 ? 'text-slate-800 font-medium' : 'text-slate-300'
                                )}
                              >
                                {i + 1}
                              </div>
                            ))}
                          </div>

                          {/* Unified Syntax Layer + Transparent-Text Textarea (1:1 geometry) */}
                          <div className={cn('relative flex-1 min-w-0', !isWordWrapEnabled && 'w-max min-w-full')}>
                            {!isWordWrapEnabled && (
                              <div
                                aria-hidden="true"
                                style={{ top: `${(cursorPos.line - 1) * 22 + 20}px` }}
                                className="pointer-events-none absolute inset-x-0 h-[22px] bg-stone-50/80 z-0"
                              />
                            )}

                            <pre
                              aria-hidden="true"
                              style={{ tabSize: 2, fontVariantLigatures: 'none' }}
                              className={cn(
                                'relative z-[1] m-0 pt-5 pb-32 px-4 sm:px-6 font-mono text-[13px] leading-[22px] tracking-normal font-normal pointer-events-none select-none min-h-full',
                                isWordWrapEnabled ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                              )}
                            >
                              {rawValue.length === 0 ? (
                                <span className="text-slate-400">
                                  Start writing, paste notes, or drop code here...
                                </span>
                              ) : (
                                <>
                                  {tokenizedLines.map((lineTokens, lineIdx) => (
                                    <React.Fragment key={lineIdx}>
                                      {lineTokens.map((tok, tokIdx) => (
                                        <span key={tokIdx} style={{ color: TOKEN_COLOR_MAP[tok.kind] }}>
                                          {tok.text}
                                        </span>
                                      ))}
                                      {lineIdx < tokenizedLines.length - 1 ? '\n' : null}
                                    </React.Fragment>
                                  ))}
                                  {endsWithNewline ? '\n ' : null}
                                </>
                              )}
                            </pre>

                            <textarea
                              ref={textareaRef}
                              value={rawValue}
                              onChange={(e) => handleContentChange(e.target.value)}
                              onKeyDown={handleEditorKeyDown}
                              onKeyUp={handleCursorMove}
                              onClick={handleCursorMove}
                              onSelect={handleCursorMove}
                              spellCheck={activeLanguage === 'text' || activeLanguage === 'markdown'}
                              autoCapitalize="off"
                              autoComplete="off"
                              autoCorrect={activeLanguage === 'text' || activeLanguage === 'markdown' ? 'on' : 'off'}
                              style={{ tabSize: 2, fontVariantLigatures: 'none' }}
                              className={cn(
                                'absolute inset-0 z-[2] w-full h-full m-0 pt-5 pb-32 px-4 sm:px-6 font-mono text-[13px] leading-[22px] tracking-normal font-normal bg-transparent text-transparent caret-slate-900 selection:bg-emerald-500/20 resize-none outline-none border-none overflow-hidden',
                                isWordWrapEnabled ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                              )}
                            />

                            {/* Remote Collaborator Cursors */}
                            <div className="absolute inset-0 z-[3] pointer-events-none py-5 px-4 sm:px-6 overflow-hidden">
                              {activeRemoteCursorsInFile.map((cursor) => {
                                const topPx = (cursor.line - 1) * 22 + 20;
                                const colOffset = Math.max(0, cursor.col - 1);

                                return (
                                  <motion.div
                                    key={cursor.senderId}
                                    initial={false}
                                    animate={{ top: topPx }}
                                    style={{ left: `calc(24px + ${colOffset}ch)` }}
                                    transition={{ type: 'spring', stiffness: 440, damping: 34 }}
                                    className="absolute z-20 flex flex-col items-start"
                                  >
                                    <div
                                      style={{ backgroundColor: cursor.color || '#0f766e' }}
                                      className="px-1.5 py-0.5 rounded-md rounded-bl-none text-white text-[10px] font-medium whitespace-nowrap -translate-y-full leading-none shadow-xs"
                                      title={cursor.name}
                                    >
                                      {cursor.name}
                                      {cursor.isTyping ? ' · typing' : ''}
                                    </div>
                                    <div
                                      style={{ backgroundColor: cursor.color || '#0f766e' }}
                                      className="w-[2px] h-[20px] rounded-full"
                                    />
                                  </motion.div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()
                )}

                {/* Floating Google-Style AI Input Bar */}
                <AnimatePresence>
                  {isAIAssistOpen && !isBinaryOrMedia && (
                    isAIMinimized ? (
                      <motion.button
                        key="ai-dock-minimized"
                        initial={{ opacity: 0, scale: 0.94, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.94, y: 8 }}
                        transition={{ duration: 0.15, ease: 'easeOut' }}
                        type="button"
                        onMouseEnter={() => {
                          setIsAIMinimized(false);
                          setIsAiDockHovered(true);
                        }}
                        onClick={() => {
                          setIsAIMinimized(false);
                          setIsAiDockHovered(true);
                        }}
                        className="absolute bottom-4 right-4 z-40 inline-flex items-center gap-2 h-10 px-4 bg-white border border-neutral-200/80 rounded-full shadow-[0_2px_12px_rgba(15,23,42,0.08)] text-[13px] font-medium text-slate-800 hover:border-neutral-300 hover:shadow-[0_4px_16px_rgba(15,23,42,0.12)] transition-all cursor-pointer select-none"
                        title="Expand Ask AI"
                      >
                        <PenLine size={14} className="text-[#5B2E91]" />
                        <span>Ask AI</span>
                      </motion.button>
                    ) : (
                      <motion.div
                        ref={aiDockRef}
                        key="ai-dock-expanded"
                        initial={{ opacity: 0, y: 12, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 12, scale: 0.98 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        onMouseEnter={() => setIsAiDockHovered(true)}
                        onMouseLeave={() => setIsAiDockHovered(false)}
                        className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] sm:w-[calc(100%-2.5rem)] max-w-[640px] flex flex-col items-center gap-2.5 pointer-events-auto"
                      >
                        {/* AI Output Preview Sheet */}
                        {aiResult && (
                          <div className="w-full bg-white border border-neutral-200/80 rounded-2xl shadow-[0_8px_28px_rgba(15,23,42,0.1)] p-3.5 sm:p-4 space-y-2.5 text-xs text-slate-800">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="font-medium text-slate-900 text-[13px]">Suggested Edit</span>
                                {aiResultMeta && (
                                  <span className="text-[11px] text-slate-400 truncate">
                                    · {aiResultMeta}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={handleApplyAIResult}
                                  className="inline-flex items-center gap-1.5 h-8 px-3 bg-[#5B2E91] hover:bg-[#4A2377] text-white rounded-full text-xs font-medium cursor-pointer whitespace-nowrap transition-colors"
                                >
                                  <CheckCheck size={13} />
                                  <span>Replace</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={handleAppendAIResult}
                                  className="h-8 px-3 bg-stone-100 hover:bg-stone-200/80 text-slate-700 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap transition-colors"
                                >
                                  Append
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAiResult(null)}
                                  className="w-8 h-8 flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-full cursor-pointer transition-colors"
                                  title="Dismiss"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            </div>
                            <pre className="max-h-52 overflow-y-auto p-3 bg-[#FBFBFA] rounded-xl text-xs font-mono text-slate-800 whitespace-pre-wrap leading-relaxed border border-neutral-200/60 custom-scroll">
                              {aiResult}
                            </pre>
                          </div>
                        )}

                        {/* Cooldown Banner (only shown if selected model is currently unavailable) */}
                        {activeAiModel?.disabled && (
                          <div className="w-full flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-900 text-xs">
                            <span>
                              {activeAiModel.label} is {activeAiModel.status === 'exhausted' ? 'out of quota' : 'cooling down'} ({activeAiModel.remainingLabel || 'wait'}).
                            </span>
                            {selectedAiModel !== 'auto' && (
                              <button
                                type="button"
                                onClick={() => setSelectedAiModel('auto')}
                                className="px-2.5 py-1 rounded-full bg-white border border-amber-300 text-slate-800 font-medium hover:border-amber-400 cursor-pointer whitespace-nowrap text-[11px]"
                              >
                                Switch to Auto
                              </button>
                            )}
                          </div>
                        )}

                        {/* Main Google-Crafted Floating Input Pill */}
                        <div className="relative w-full">
                          <AnimatePresence>
                            {isAiMenuOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: 6, scale: 0.97 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 6, scale: 0.97 }}
                                transition={{ duration: 0.14 }}
                                className="absolute bottom-full left-0 mb-2 w-56 bg-white border border-neutral-200/80 rounded-2xl shadow-[0_8px_28px_rgba(15,23,42,0.12)] p-1.5 z-50"
                              >
                                <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400">
                                  Quick actions
                                </div>
                                {[
                                  { id: 'improve', label: 'Improve clarity' },
                                  { id: 'fix', label: 'Fix grammar' },
                                  { id: 'format', label: 'Format structure' },
                                  { id: 'summarize', label: 'Summarize' },
                                ].map((act) => (
                                  <button
                                    key={act.id}
                                    type="button"
                                    disabled={aiLoading || Boolean(activeAiModel?.disabled)}
                                    onClick={() => {
                                      setIsAiMenuOpen(false);
                                      void handleRunAIAssist(act.id);
                                    }}
                                    className="w-full text-left px-3 py-2 rounded-xl text-[13px] text-slate-700 hover:bg-[#FAF8FD] hover:text-[#5B2E91] transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                                  >
                                    {act.label}
                                  </button>
                                ))}
                                <div className="my-1 border-t border-neutral-100" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsAiMenuOpen(false);
                                    setIsAIMinimized(true);
                                  }}
                                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] text-slate-600 hover:bg-stone-50 hover:text-slate-900 transition-colors cursor-pointer"
                                >
                                  <span>Minimize</span>
                                  <Minus size={14} className="text-slate-400" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setIsAiMenuOpen(false);
                                    setIsAIAssistOpen(false);
                                    setAiResult(null);
                                  }}
                                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] text-slate-600 hover:bg-stone-50 hover:text-slate-900 transition-colors cursor-pointer"
                                >
                                  <span>Close AI</span>
                                  <X size={14} className="text-slate-400" />
                                </button>
                              </motion.div>
                            )}
                          </AnimatePresence>

                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (aiPrompt.trim() && !activeAiModel?.disabled) {
                                setIsAiMenuOpen(false);
                                void handleRunAIAssist('custom', aiPrompt.trim());
                              }
                            }}
                            className={cn(
                              'w-full flex items-center gap-1.5 sm:gap-2 bg-white rounded-full pl-2.5 pr-2 py-1.5 min-h-[52px] transition-shadow duration-150',
                              isAiInputFocused
                                ? 'shadow-[0_4px_24px_rgba(91,46,145,0.12),0_0_0_1.5px_rgba(91,46,145,0.38)]'
                                : 'shadow-[0_2px_14px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.06)] hover:shadow-[0_4px_18px_rgba(15,23,42,0.1),0_0_0_1px_rgba(15,23,42,0.1)]'
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => setIsAiMenuOpen((prev) => !prev)}
                              aria-label="Quick AI actions"
                              aria-expanded={isAiMenuOpen}
                              className={cn(
                                'w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer',
                                isAiMenuOpen
                                  ? 'bg-[#F5F1FC] text-[#5B2E91]'
                                  : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
                              )}
                              title="Actions & options"
                            >
                              <Plus size={18} strokeWidth={1.75} />
                            </button>

                            <input
                              type="text"
                              value={aiPrompt}
                              onFocus={() => setIsAiInputFocused(true)}
                              onBlur={() => setIsAiInputFocused(false)}
                              onChange={(e) => setAiPrompt(e.target.value)}
                              placeholder="Ask AI to write or edit..."
                              className="flex-1 min-w-0 bg-transparent px-1.5 py-2 text-[14px] text-slate-900 outline-none placeholder:text-[#5F6368] font-normal"
                            />

                            <div className="flex items-center gap-1 shrink-0">
                              <AiModelSelector
                                models={aiModels}
                                selectedModel={selectedAiModel}
                                onSelectModel={setSelectedAiModel}
                                variant="ghost"
                                placement="top"
                                align="right"
                              />

                              <button
                                type="submit"
                                disabled={aiLoading || !aiPrompt.trim() || Boolean(activeAiModel?.disabled)}
                                className={cn(
                                  'w-9 h-9 flex items-center justify-center rounded-full transition-colors shrink-0',
                                  aiLoading
                                    ? 'bg-[#F5F1FC] text-[#5B2E91]'
                                    : aiPrompt.trim() && !activeAiModel?.disabled
                                      ? 'bg-[#5B2E91] hover:bg-[#4A2377] text-white cursor-pointer'
                                      : 'text-slate-400 hover:bg-stone-100 cursor-default'
                                )}
                                title="Send"
                                aria-label="Send prompt"
                              >
                                {aiLoading ? (
                                  <Loader2 size={16} className="animate-spin" />
                                ) : (
                                  <ArrowUp size={17} strokeWidth={2} />
                                )}
                              </button>
                            </div>
                          </form>
                        </div>

                        {aiNotice && (
                          <p className="text-[11px] text-slate-600 bg-white border border-neutral-200/80 rounded-full px-3.5 py-1 shadow-xs">
                            {aiNotice}
                          </p>
                        )}
                      </motion.div>
                    )
                  )}
                </AnimatePresence>
              </div>

                {/* Quiet Single-Line Editor Footer */}
                <div className="px-3.5 sm:px-5 py-1.5 bg-[#FBFBFA] border-t border-neutral-200/60 flex items-center justify-between gap-3 text-[11px] text-slate-400 shrink-0">
                  <div className="flex items-center gap-2 tabular-nums truncate">
                    {isBinaryOrMedia ? (
                      <span className="font-medium text-slate-600 capitalize truncate">
                        {activeFile.fileType || 'File'}
                        {activeFile.sizeBytes ? ` · ${formatWorkspaceBytes(activeFile.sizeBytes)}` : ''}
                      </span>
                    ) : (
                      <>
                        <span>
                          Ln {cursorPos.line}, Col {cursorPos.col}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{lines.length} lines</span>
                        <span aria-hidden="true" className="hidden sm:inline">·</span>
                        <span className="hidden sm:inline">{wordCount} words</span>
                        <span aria-hidden="true" className="hidden md:inline">·</span>
                        <span className="hidden md:inline text-slate-500">{getLanguageLabel(activeLanguage)}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                    {!isOnline ? (
                      <span className="text-amber-700 font-medium">Saved offline</span>
                    ) : activeFile.pendingDriveSync === 'update' ? (
                      <span className="text-amber-700 font-medium">Unsaved Drive edits</span>
                    ) : activeFile.driveFileId ? (
                      <span className="text-emerald-700 font-medium">Drive synced</span>
                    ) : localSaveState === 'saving' ? (
                      <span>Saving…</span>
                    ) : (
                      <span>Saved</span>
                    )}
                  </div>
                </div>
              </>
                );
              })()
            ) : (
              /* Calm Minimalist Empty State */
              <div className="flex-1 flex flex-col items-center justify-center p-10 text-center bg-white my-auto space-y-5">
                <div className="w-12 h-12 rounded-2xl bg-stone-100 flex items-center justify-center text-slate-600">
                  <FileText size={20} />
                </div>
                <div className="space-y-1.5 max-w-sm">
                  <h3 className="text-xl font-light text-slate-900 tracking-tight">
                    Start a document or open a file
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Create notes or code with full syntax highlighting, or drop files anywhere here.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsCreatingFile(true)}
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 rounded-xl text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors duration-150 whitespace-nowrap"
                  >
                    <Plus size={14} />
                    <span>New Document</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileUploadInputRef.current?.click()}
                    className="px-4 py-2 bg-white border border-neutral-200 hover:border-slate-300 hover:bg-stone-50 rounded-xl text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer transition-colors duration-150 whitespace-nowrap"
                  >
                    <Upload size={13} className="text-slate-500" />
                    <span>Upload Files</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Multi-Tab Persistent Whiteboard Canvas Mode */
        <div className="flex-1 flex flex-col min-h-0 bg-white">
          {/* Persistent Board Tabs Strip */}
          <div className="px-3 sm:px-5 h-10 bg-[#FBFBFA] border-b border-neutral-200/60 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
            {wbTabs.map((tab) => {
              const isTabActive = tab.id === activeWbTab?.id;
              const isRenaming = renamingWbTabId === tab.id;
              const tabCursors = Array.from(wbRemoteCursors.values()).filter((c) => c.boardId === tab.id);

              return (
                <div
                  key={tab.id}
                  onClick={() => {
                    if (!isRenaming) setActiveWbTabId(tab.id);
                  }}
                  onDoubleClick={() => {
                    setRenamingWbTabId(tab.id);
                    setRenamingWbTabDraft(tab.title);
                  }}
                  className={cn(
                    'group inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-xs cursor-pointer transition-colors shrink-0 border',
                    isTabActive
                      ? 'bg-white text-slate-900 border-neutral-200/80 font-medium shadow-2xs'
                      : 'bg-transparent text-slate-500 border-transparent hover:bg-stone-100/80 hover:text-slate-800'
                  )}
                >
                  {isRenaming ? (
                    <input
                      autoFocus
                      type="text"
                      value={renamingWbTabDraft}
                      onChange={(e) => setRenamingWbTabDraft(e.target.value)}
                      onBlur={() => handleRenameWhiteboardTabCommit(tab.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameWhiteboardTabCommit(tab.id);
                        if (e.key === 'Escape') setRenamingWbTabId(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="w-24 bg-transparent outline-none text-xs text-slate-900"
                    />
                  ) : (
                    <span className="max-w-[120px] truncate">{tab.title}</span>
                  )}

                  {tabCursors.length > 0 && (
                    <span className="flex items-center -space-x-1">
                      {tabCursors.slice(0, 2).map((c) => (
                        <span
                          key={c.senderId}
                          style={{ backgroundColor: c.color }}
                          className="w-2 h-2 rounded-full ring-1 ring-white"
                          title={c.name}
                        />
                      ))}
                    </span>
                  )}

                  {!isRenaming && isTabActive && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDuplicateWhiteboardTab(tab);
                      }}
                      title="Duplicate board"
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-stone-100 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <Copy size={11} />
                    </button>
                  )}

                  {!isRenaming && wbTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteWhiteboardTab(tab.id);
                      }}
                      title="Delete board"
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <X size={11} />
                    </button>
                  )}
                </div>
              );
            })}

            <button
              type="button"
              onClick={handleCreateWhiteboardTab}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-xs text-slate-600 hover:text-slate-900 hover:bg-stone-100 cursor-pointer whitespace-nowrap shrink-0"
              title="Create new whiteboard tab"
            >
              <Plus size={13} />
              <span>New board</span>
            </button>
          </div>

          <div className="px-3 sm:px-5 h-12 bg-[#FBFBFA] border-b border-neutral-200/60 flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={undoCanvas}
                disabled={undoStack.length === 0}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 bg-white border border-neutral-200/70 hover:border-slate-300 hover:bg-stone-50 text-slate-700 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap disabled:opacity-45 shrink-0"
                title="Undo last stroke"
              >
                <Undo size={13} />
                <span>Undo</span>
              </button>
              <button
                type="button"
                onClick={clearCanvas}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 bg-white border border-neutral-200/70 hover:border-rose-200 hover:bg-rose-50 text-slate-700 hover:text-rose-600 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
                title="Clear Canvas"
              >
                <Trash2 size={13} />
                <span>Clear</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {user?.uid && (
                <button
                  type="button"
                  onClick={() => void persistWhiteboardNow(shapesRef.current, true)}
                  disabled={wbSaveFeedback === 'saving'}
                  className={cn(
                    'inline-flex items-center gap-1.5 h-8 px-3 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0',
                    wbSaveFeedback === 'saved'
                      ? 'bg-emerald-50/90 text-emerald-800 border border-emerald-200/80'
                      : 'bg-white border border-neutral-200/70 hover:border-slate-300 hover:bg-stone-50 text-slate-800'
                  )}
                  title={
                    isHost || whiteboardSavePolicy === 'all_participants'
                      ? 'Save whiteboard to your account library'
                      : 'Host set saving to host-only (click to sync board)'
                  }
                >
                  {wbSaveFeedback === 'saving' ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Check size={13} className={wbSaveFeedback === 'saved' ? 'text-emerald-700' : 'text-slate-600'} />
                  )}
                  <span>
                    {wbSaveFeedback === 'saved' ? 'Saved' : wbSaveFeedback === 'restricted' ? 'Host-only' : 'Save'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={exportWhiteboard}
                className="inline-flex items-center gap-1.5 h-8 px-3 bg-white border border-neutral-200/70 hover:border-slate-300 hover:bg-stone-50 text-slate-800 rounded-xl text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0"
                title="Download PNG"
              >
                <Download size={13} />
                <span>Export</span>
              </button>
            </div>
          </div>

          <div className="px-3 sm:px-5 h-11 bg-white border-b border-neutral-200/60 flex items-center justify-between gap-3 shrink-0 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setTool('pencil')}
                className={cn(
                  'w-8 h-8 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                  tool === 'pencil'
                    ? 'bg-stone-200/80 text-slate-900'
                    : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
                )}
                title="Pencil (Draw)"
              >
                <Pencil size={15} />
              </button>
              <button
                type="button"
                onClick={() => setTool('eraser')}
                className={cn(
                  'w-8 h-8 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                  tool === 'eraser'
                    ? 'bg-stone-200/80 text-slate-900'
                    : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
                )}
                title="Eraser"
              >
                <Eraser size={15} />
              </button>
              <button
                type="button"
                onClick={() => setTool('text')}
                className={cn(
                  'w-8 h-8 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                  tool === 'text'
                    ? 'bg-stone-200/80 text-slate-900'
                    : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
                )}
                title="Text"
              >
                <Type size={15} />
              </button>
              <div className="w-px h-5 bg-neutral-200/80 mx-1 shrink-0" />
              <button
                type="button"
                onClick={() => setTool('line')}
                className={cn(
                  'w-8 h-8 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                  tool === 'line'
                    ? 'bg-stone-200/80 text-slate-900'
                    : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
                )}
                title="Line"
              >
                <Minus size={15} />
              </button>
              <button
                type="button"
                onClick={() => setTool('rect')}
                className={cn(
                  'w-8 h-8 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                  tool === 'rect'
                    ? 'bg-stone-200/80 text-slate-900'
                    : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
                )}
                title="Rectangle"
              >
                <Square size={15} />
              </button>
              <button
                type="button"
                onClick={() => setTool('circle')}
                className={cn(
                  'w-8 h-8 flex items-center justify-center rounded-xl transition-colors duration-150 cursor-pointer shrink-0',
                  tool === 'circle'
                    ? 'bg-stone-200/80 text-slate-900'
                    : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
                )}
                title="Circle"
              >
                <Circle size={15} />
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <input
                type="color"
                value={drawColor}
                onChange={(e) => setDrawColor(e.target.value)}
                className="w-7 h-7 rounded-full cursor-pointer border border-neutral-200 bg-transparent shrink-0"
                title="Color Picker"
              />
              <div className="w-24">
                <CustomDropdown
                  options={[2, 3, 5, 8, 12, 18].map((w) => ({
                    value: String(w),
                    label: `${w}px`,
                  }))}
                  value={String(lineWidth)}
                  onChange={(val) => setLineWidth(Number(val))}
                  compact
                  isBright
                />
              </div>
            </div>
          </div>

          <div ref={containerRef} className="flex-1 bg-white cursor-crosshair relative overflow-hidden select-none">
            <canvas
              ref={canvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="absolute inset-0 touch-none w-full h-full bg-white select-none"
            />

            {textInput && (
              <div
                className="absolute z-10 p-2 bg-white border border-neutral-200 rounded-xl shadow-lg min-w-[200px]"
                style={{ left: textInput.x, top: textInput.y }}
              >
                <input
                  autoFocus
                  className="w-full px-2 py-1 text-xs border-none outline-none text-slate-900"
                  placeholder="Type text and press Enter..."
                  value={textInput.value}
                  onChange={(e) => {
                    textCommitGuardRef.current = false;
                    setTextInput({ ...textInput, value: e.target.value });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!textCommitGuardRef.current && textInput.value.trim()) {
                        textCommitGuardRef.current = true;
                        const boardId = activeWbTabIdRef.current;
                        const newShape: Shape = {
                          id: `text-${Date.now()}`,
                          type: 'text',
                          points: [{ x: textInput.x, y: textInput.y }],
                          color: drawColor,
                          width: lineWidth,
                          text: textInput.value,
                        };
                        setUndoStacksByBoard((prev) => ({
                          ...prev,
                          [boardId]: [...(prev[boardId] || []).slice(-30), shapes],
                        }));
                        updateActiveBoardShapes((prev) => [...prev, newShape], boardId);
                        if (onBroadcast) {
                          onBroadcast({
                            type: 'whiteboard-stroke',
                            senderId: myId,
                            boardId,
                            shape: newShape,
                          });
                        }
                      }
                      setTextInput(null);
                    } else if (e.key === 'Escape') {
                      textCommitGuardRef.current = true;
                      setTextInput(null);
                    }
                  }}
                  onBlur={() => {
                    if (!textCommitGuardRef.current && textInput.value.trim()) {
                      textCommitGuardRef.current = true;
                      const boardId = activeWbTabIdRef.current;
                      const newShape: Shape = {
                        id: `text-${Date.now()}`,
                        type: 'text',
                        points: [{ x: textInput.x, y: textInput.y }],
                        color: drawColor,
                        width: lineWidth,
                        text: textInput.value,
                      };
                      setUndoStacksByBoard((prev) => ({
                        ...prev,
                        [boardId]: [...(prev[boardId] || []).slice(-30), shapes],
                      }));
                      updateActiveBoardShapes((prev) => [...prev, newShape], boardId);
                      if (onBroadcast) {
                        onBroadcast({
                          type: 'whiteboard-stroke',
                          senderId: myId,
                          boardId,
                          shape: newShape,
                        });
                      }
                    }
                    setTextInput(null);
                  }}
                />
              </div>
            )}

            {/* Live Remote Whiteboard Collaborator Cursors */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
              {activeWbRemoteCursors.map((cursor) => (
                <motion.div
                  key={cursor.senderId}
                  initial={false}
                  animate={{ left: cursor.x, top: cursor.y }}
                  transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                  className="absolute flex items-start gap-1"
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill={cursor.color} className="shrink-0 drop-shadow-xs">
                    <path d="M1 1l5 13 2-5 5-2L1 1z" />
                  </svg>
                  <span
                    style={{ backgroundColor: cursor.color }}
                    className="px-1.5 py-0.5 rounded-md text-white text-[10px] font-medium whitespace-nowrap leading-none shadow-xs mt-2"
                  >
                    {cursor.name}
                  </span>
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Sheet: Active File Overflow Menu (···) */}
      <AnimatePresence>
        {isFileActionsOpen && !isDesktopMd && activeFile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsFileActionsOpen(false)}
            className="fixed inset-0 z-[120] bg-slate-900/20 backdrop-blur-sm flex items-end md:hidden"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-white rounded-t-3xl border-t border-neutral-200 px-5 pt-3 pb-7 space-y-4 max-h-[82vh] overflow-y-auto"
            >
              <div className="w-10 h-1 rounded-full bg-neutral-300 mx-auto" />
              <div className="flex items-center gap-2.5 pb-1 border-b border-neutral-100">
                <NeutralFileIcon name={activeFile.name} fileType={activeFile.fileType} size={16} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900 truncate">{activeFile.name}</p>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {formatWorkspaceBytes(activeFile.sizeBytes ?? charCount)}
                    {activeFile.driveFolderPath ? ` · ${activeFile.driveFolderPath}` : ''}
                  </p>
                </div>
              </div>

              {!activeFile.blob &&
                !isBinaryFileKind(activeFile.fileType, activeFile.name, activeFile.mimeType) && (
                  <div className="space-y-2.5 pb-2 border-b border-neutral-100">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs text-slate-600">Syntax language</span>
                      <div className="w-36">
                        <CustomDropdown
                          options={LANGUAGE_OPTIONS.map((opt) => ({
                            value: opt.id,
                            label: opt.label,
                          }))}
                          value={activeLanguage}
                          onChange={(nextLang) => {
                            setLanguageOverrides((prev) => ({
                              ...prev,
                              [activeFile.id]: nextLang as SyntaxLanguage,
                            }));
                          }}
                          compact
                          isBright
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setWordWrapPref((prev) => ({ ...prev, [activeFile.id]: !isWordWrapEnabled }))
                      }
                      className="w-full h-11 px-3 rounded-xl bg-[#FBFBFA] border border-neutral-200/70 flex items-center justify-between text-xs font-medium text-slate-800 cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <WrapText size={14} className="text-slate-500" />
                        <span>Word wrap</span>
                      </span>
                      <span className={isWordWrapEnabled ? 'text-emerald-700' : 'text-slate-400'}>
                        {isWordWrapEnabled ? 'On' : 'Off'}
                      </span>
                    </button>
                  </div>
                )}

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setIsFileActionsOpen(false);
                    void handleSaveOrSyncActiveToDrive(activeFile);
                  }}
                  className="w-full h-11 px-3 rounded-xl hover:bg-stone-50 flex items-center gap-3 text-sm text-slate-800 cursor-pointer"
                >
                  <HardDrive size={16} className="text-slate-500" />
                  <span>{activeFile.driveFileId ? 'Save changes to Google Drive' : 'Sync to Google Drive'}</span>
                </button>

                {activeFile.driveWebViewLink && (
                  <a
                    href={activeFile.driveWebViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsFileActionsOpen(false)}
                    className="w-full h-11 px-3 rounded-xl hover:bg-stone-50 flex items-center gap-3 text-sm text-slate-800"
                  >
                    <ExternalLink size={16} className="text-slate-500" />
                    <span>Open in Google Drive</span>
                  </a>
                )}

                {!activeFile.blob &&
                  !isBinaryFileKind(activeFile.fileType, activeFile.name, activeFile.mimeType) && (
                    <button
                      type="button"
                      onClick={() => {
                        handleCopyCode();
                        setIsFileActionsOpen(false);
                      }}
                      className="w-full h-11 px-3 rounded-xl hover:bg-stone-50 flex items-center gap-3 text-sm text-slate-800 cursor-pointer"
                    >
                      <Copy size={16} className="text-slate-500" />
                      <span>Copy content</span>
                    </button>
                  )}

                <button
                  type="button"
                  onClick={() => {
                    handleDownloadFile();
                    setIsFileActionsOpen(false);
                  }}
                  className="w-full h-11 px-3 rounded-xl hover:bg-stone-50 flex items-center gap-3 text-sm text-slate-800 cursor-pointer"
                >
                  <Download size={16} className="text-slate-500" />
                  <span>Download file</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setHeaderRenameDraft(activeFile.name);
                    setIsRenamingHeaderFile(true);
                    setIsFileActionsOpen(false);
                  }}
                  className="w-full h-11 px-3 rounded-xl hover:bg-stone-50 flex items-center gap-3 text-sm text-slate-800 cursor-pointer"
                >
                  <Edit2 size={16} className="text-slate-500" />
                  <span>Rename file</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mobile Bottom Sheet: Explorer Row Actions (Rename / Duplicate / Delete) */}
      <AnimatePresence>
        {mobileRowMenuFile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMobileRowMenuFile(null)}
            className="fixed inset-0 z-[120] bg-slate-900/20 backdrop-blur-sm flex items-end md:hidden"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-white rounded-t-3xl border-t border-neutral-200 px-5 pt-3 pb-7 space-y-3"
            >
              <div className="w-10 h-1 rounded-full bg-neutral-300 mx-auto" />
              <div className="flex items-center gap-2.5 pb-2 border-b border-neutral-100">
                <NeutralFileIcon name={mobileRowMenuFile.name} fileType={mobileRowMenuFile.fileType} size={16} />
                <span className="text-sm font-medium text-slate-900 truncate">{mobileRowMenuFile.name}</span>
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveFileId(mobileRowMenuFile.id);
                    setPoppedOutFileId(mobileRowMenuFile.id);
                    setMobileRowMenuFile(null);
                  }}
                  className="w-full h-11 px-3 rounded-xl hover:bg-emerald-50/60 flex items-center gap-3 text-sm text-emerald-800 cursor-pointer"
                >
                  <ExternalLink size={16} className="text-emerald-700" />
                  <span>Open without file list</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingFileId(mobileRowMenuFile.id);
                    setEditingFileName(mobileRowMenuFile.name);
                    setMobileRowMenuFile(null);
                  }}
                  className="w-full h-11 px-3 rounded-xl hover:bg-stone-50 flex items-center gap-3 text-sm text-slate-800 cursor-pointer"
                >
                  <Edit2 size={16} className="text-slate-500" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    handleDuplicateFile(mobileRowMenuFile, e);
                    setMobileRowMenuFile(null);
                  }}
                  className="w-full h-11 px-3 rounded-xl hover:bg-stone-50 flex items-center gap-3 text-sm text-slate-800 cursor-pointer"
                >
                  <CopyCheck size={16} className="text-slate-500" />
                  <span>Duplicate</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    const target = mobileRowMenuFile;
                    setMobileRowMenuFile(null);
                    handleDeleteFile(target, e);
                  }}
                  className="w-full h-11 px-3 rounded-xl hover:bg-rose-50 flex items-center gap-3 text-sm text-rose-600 cursor-pointer"
                >
                  <Trash2 size={16} />
                  <span>Delete</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mandatory User Confirmation Dialog for Modifying/Deleting Google Drive Files */}
      <DriveConfirmModal
        action={confirmAction}
        isBusy={isConfirmBusy}
        onCancel={() => !isConfirmBusy && setConfirmAction(null)}
        onConfirmPrimary={() => void executeConfirmedDriveAction()}
        onConfirmLocalOnly={
          confirmAction?.kind === 'delete_drive'
            ? () => {
                executeLocalDelete(confirmAction.localFileId);
                setConfirmAction(null);
              }
            : undefined
        }
      />

      {/* Pop-Out / Drag-Out Focused Document Window (No File Explorer) */}
      {poppedOutFileId &&
        typeof document !== 'undefined' &&
        (() => {
          const poppedFile = files.find((f) => f.id === poppedOutFileId);
          if (!poppedFile) return null;
          const poppedExt = getFileExtension(poppedFile.name);
          const isPoppedBinary =
            Boolean(poppedFile.blob) ||
            poppedFile.content.startsWith('data:') ||
            isBinaryFileKind(poppedFile.fileType, poppedFile.name, poppedFile.mimeType);
          const isPoppedRichCapable = !isPoppedBinary && isRichCapableFile(poppedFile);
          const poppedMode: 'edit' | 'rich' | 'preview' =
            textViewModeById[poppedFile.id] ??
            (isRichCapableFile(poppedFile) && !isPoppedBinary ? 'rich' : 'edit');
          const poppedCursors = Array.from(remoteCursors.values()).filter((c) => c.fileId === poppedFile.id);
          const poppedHtml =
            poppedFile.isRichHtml || poppedExt === 'html' || poppedExt === 'htm'
              ? poppedFile.content
              : poppedExt === 'rtf'
                ? rtfToRichHtml(poppedFile.content)
                : plainTextToRichHtml(poppedFile.content);

          return createPortal(
            <div
              className={cn(
                'fixed z-[115] bg-white flex flex-col overflow-hidden shadow-2xl border border-neutral-200/80',
                isPopoutMaximized || !isDesktopMd
                  ? 'inset-0 rounded-none'
                  : 'rounded-2xl w-[min(92vw,920px)] h-[min(86vh,700px)]'
              )}
              style={
                !isPopoutMaximized && isDesktopMd
                  ? { left: popoutPos.x, top: popoutPos.y }
                  : undefined
              }
            >
              {/* Draggable Window Header (no explorer sidebar) */}
              <div
                onPointerDown={(e) => {
                  if (isPopoutMaximized || !isDesktopMd) return;
                  if ((e.target as HTMLElement).closest('button, input, select')) return;
                  popoutDragRef.current = {
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: popoutPos.x,
                    origY: popoutPos.y,
                  };
                }}
                className={cn(
                  'h-12 px-4 bg-[#FBFBFA] border-b border-neutral-200/70 flex items-center justify-between gap-3 shrink-0',
                  !isPopoutMaximized && isDesktopMd && 'cursor-grab active:cursor-grabbing'
                )}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <NeutralFileIcon name={poppedFile.name} fileType={poppedFile.fileType} size={15} />
                  <span className="text-sm font-medium text-slate-900 truncate">{poppedFile.name}</span>
                  <span className="hidden sm:inline text-[11px] text-slate-400 shrink-0">
                    {localSaveState === 'saving' ? 'Saving…' : 'Saved'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {poppedCursors.length > 0 && (
                    <div className="flex items-center -space-x-1.5 mr-1">
                      {poppedCursors.slice(0, 4).map((c) => (
                        <span
                          key={c.senderId}
                          style={{ backgroundColor: c.color }}
                          className="w-6 h-6 rounded-full border-2 border-white text-white text-[10px] font-semibold flex items-center justify-center"
                          title={`${c.name}${c.isTyping ? ' (typing)' : ''}`}
                        >
                          {c.initials}
                        </span>
                      ))}
                    </div>
                  )}

                  {isPoppedRichCapable && (
                    <button
                      type="button"
                      onClick={() =>
                        setTextViewModeById((prev) => ({
                          ...prev,
                          [poppedFile.id]: poppedMode === 'rich' ? 'edit' : 'rich',
                        }))
                      }
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-xl border border-neutral-200/80 bg-white hover:border-slate-300 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                    >
                      {poppedMode === 'rich' ? <Code2 size={13} /> : <AlignLeft size={13} />}
                      <span>{poppedMode === 'rich' ? 'Source' : 'Format'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setIsPopoutMaximized((v) => !v)}
                    className="hidden md:flex w-8 h-8 items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-stone-100 cursor-pointer"
                    title={isPopoutMaximized ? 'Restore window' : 'Maximize'}
                  >
                    {isPopoutMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setPoppedOutFileId(null)}
                    className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-stone-100 cursor-pointer"
                    title="Return to workspace"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Explorer-Free Full Editing Surface */}
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-white">
                {isPoppedBinary ? (
                  <WorkspaceRichPreview
                    file={poppedFile}
                    isOnline={isOnline}
                    onDownload={handleDownloadFile}
                    onConvertToRichDoc={(html, sourceName) => {
                      handleConvertToRichDoc(html, sourceName);
                    }}
                  />
                ) : isPoppedRichCapable && poppedMode === 'rich' ? (
                  <RichDocumentEditor
                    html={poppedHtml}
                    onChangeHtml={(nextHtml) => {
                      if (!poppedFile.isRichHtml && poppedExt !== 'html' && poppedExt !== 'htm') {
                        setFiles((prev) =>
                          prev.map((f) => (f.id === poppedFile.id ? { ...f, isRichHtml: true } : f))
                        );
                      }
                      handleContentChangeForFile(poppedFile.id, nextHtml);
                    }}
                    remoteCursors={poppedCursors}
                    onCursorReport={(payload) => broadcastCursorForFile(poppedFile.id, payload)}
                  />
                ) : (
                  <textarea
                    value={poppedFile.content || ''}
                    onChange={(e) => handleContentChangeForFile(poppedFile.id, e.target.value)}
                    onKeyUp={(e) => {
                      const linesBefore = e.currentTarget.value.substring(0, e.currentTarget.selectionStart).split('\n');
                      broadcastCursorForFile(poppedFile.id, {
                        line: linesBefore.length,
                        col: linesBefore[linesBefore.length - 1].length + 1,
                        isTyping: true,
                      });
                    }}
                    className="flex-1 w-full h-full p-6 sm:p-10 font-mono text-[13px] leading-relaxed text-slate-900 bg-white outline-none resize-none"
                    placeholder="Start writing..."
                  />
                )}
              </div>
            </div>,
            document.body
          );
        })()}
    </div>
  );
}
