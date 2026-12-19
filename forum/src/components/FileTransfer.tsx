import * as React from 'react';
import { useState, useRef, useEffect, useMemo } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Film,
  Music,
  Archive,
  FileCode,
  File,
  Download,
  Send,
  Paperclip,
  X,
  ArrowDownToLine,
  Users,
  User,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  Loader2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '../lib/utils';
import CustomDropdown from './CustomDropdown';
import { scanFileForThreats, FileScanResult, FileScanStatus } from '../utils/fileSecurityScan';
import { formatTransferSpeed } from '../utils/binaryFileTransfer';

export interface SharedFileItem {
  id: string;
  name: string;
  size: number;
  type: string;
  senderIdentity: string;
  senderName: string;
  targetIdentity?: string;
  targetName?: string;
  downloadUrl?: string;
  progress: number;
  speedBps?: number;
  status: 'scanning' | 'sending' | 'receiving' | 'completed' | 'failed' | 'blocked' | 'cancelled';
  scanStatus?: FileScanStatus;
  scanFindings?: string[];
  sha256?: string;
  timestamp: number;
  isOutgoing: boolean;
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function getFileIcon(type: string, name: string) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) {
    return <ImageIcon className="text-slate-600" size={18} />;
  }
  if (type.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(ext)) {
    return <Film className="text-slate-600" size={18} />;
  }
  if (type.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) {
    return <Music className="text-slate-600" size={18} />;
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
    return <Archive className="text-amber-700/80" size={18} />;
  }
  if (['js', 'ts', 'tsx', 'jsx', 'html', 'css', 'json', 'py', 'go', 'rs', 'cpp', 'c', 'java'].includes(ext)) {
    return <FileCode className="text-slate-700" size={18} />;
  }
  if (type.includes('pdf') || ext === 'pdf') {
    return <FileText className="text-rose-600/80" size={18} />;
  }
  return <File className="text-slate-600" size={18} />;
}

interface SendFileDialogProps {
  isOpen: boolean;
  onClose: () => void;
  participants: Array<{ identity: string; name: string }>;
  defaultRecipient?: string;
  onSendFile: (
    file: File,
    targetIdentity?: string,
    targetName?: string,
    scanResult?: FileScanResult
  ) => Promise<void>;
}

export function SendFileDialog({
  isOpen,
  onClose,
  participants,
  defaultRecipient,
  onSendFile,
}: SendFileDialogProps) {
  const [selectedRecipient, setSelectedRecipient] = useState<string>(defaultRecipient || 'everyone');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanResult, setScanResult] = useState<FileScanResult | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSelectedRecipient(defaultRecipient || 'everyone');
  }, [defaultRecipient, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      scanAbortRef.current?.abort();
      setSelectedFile(null);
      setScanResult(null);
      setIsScanning(false);
      setScanProgress(0);
    }
  }, [isOpen]);

  const recipientOptions = useMemo(
    () => [
      {
        value: 'everyone',
        label: 'Everyone in this call',
        sublabel: 'Broadcast to all participants',
        icon: <Users size={15} />,
      },
      ...participants.map((p) => ({
        value: p.identity,
        label: `Direct to ${p.name}`,
        icon: <User size={15} />,
      })),
    ],
    [participants]
  );

  const chooseFile = (file: File) => {
    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setSelectedFile(file);
    setScanResult(null);
    setIsScanning(true);
    setScanProgress(8);

    void scanFileForThreats(file, file.name, {
      context: 'chat',
      onProgress: setScanProgress,
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return;
      setScanResult(result);
      setIsScanning(false);
      setScanProgress(100);
    });
  };

  if (!isOpen) return null;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      chooseFile(e.dataTransfer.files[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || isSending || isScanning || scanResult?.status === 'blocked') return;

    try {
      setIsSending(true);
      const target = selectedRecipient === 'everyone' ? undefined : selectedRecipient;
      const targetUser = participants.find((p) => p.identity === target);
      const targetName = targetUser ? targetUser.name : target ? target.split('#')[0] : undefined;

      await onSendFile(selectedFile, target, targetName, scanResult || undefined);
      setSelectedFile(null);
      setScanResult(null);
      onClose();
    } catch (err) {
      console.error('Failed to send file', err);
    } finally {
      setIsSending(false);
    }
  };

  const isBlocked = scanResult?.status === 'blocked';

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/30 backdrop-blur-sm">
      <div className="absolute inset-0" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 6 }}
        className="relative w-full max-w-lg bg-white border border-neutral-200/70 rounded-2xl shadow-xl overflow-visible z-10"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200/60">
          <div>
            <h3 className="text-base font-medium text-slate-900">Send file</h3>
            <p className="text-xs text-slate-500 mt-0.5">Fast binary transfer with automatic safety scan</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 pb-6 pt-4 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">Send to</label>
            <CustomDropdown
              value={selectedRecipient}
              onChange={setSelectedRecipient}
              options={recipientOptions}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">File</label>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'rounded-2xl p-6 text-center cursor-pointer transition-colors flex flex-col items-center justify-center gap-2 border',
                dragOver
                  ? 'bg-emerald-50/50 border-emerald-300'
                  : 'bg-[#FBFBFA] border-neutral-200/80 hover:border-slate-300'
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    chooseFile(e.target.files[0]);
                  }
                }}
              />

              {selectedFile ? (
                <div className="w-full space-y-3 text-left">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-white border border-neutral-200/70 rounded-xl flex items-center justify-center shrink-0">
                      {getFileIcon(selectedFile.type, selectedFile.name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{selectedFile.name}</p>
                      <p className="text-[11px] text-slate-500 tabular-nums">{formatFileSize(selectedFile.size)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        scanAbortRef.current?.abort();
                        setSelectedFile(null);
                        setScanResult(null);
                        setIsScanning(false);
                      }}
                      className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
                    >
                      <X size={16} />
                    </button>
                  </div>

                  {/* Virus Scan Status */}
                  {isScanning ? (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <Loader2 size={12} className="animate-spin text-slate-500" />
                          Scanning for threats...
                        </span>
                        <span className="tabular-nums text-slate-400">{scanProgress}%</span>
                      </div>
                      <div className="w-full h-1 bg-neutral-200/70 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-700 rounded-full transition-all duration-150"
                          style={{ width: `${Math.max(8, scanProgress)}%` }}
                        />
                      </div>
                    </div>
                  ) : scanResult ? (
                    <div
                      className={cn(
                        'px-3 py-2 rounded-xl border text-[11px] space-y-1',
                        scanResult.status === 'clean' && 'bg-emerald-50/80 border-emerald-200/70 text-emerald-800',
                        scanResult.status === 'warning' && 'bg-amber-50/80 border-amber-200/70 text-amber-900',
                        scanResult.status === 'blocked' && 'bg-rose-50/90 border-rose-200/80 text-rose-800'
                      )}
                    >
                      <div className="flex items-center gap-1.5 font-medium">
                        {scanResult.status === 'clean' && <ShieldCheck size={13} />}
                        {scanResult.status === 'warning' && <ShieldAlert size={13} />}
                        {scanResult.status === 'blocked' && <ShieldX size={13} />}
                        <span>
                          {scanResult.status === 'clean' && 'Scanned · No threats detected'}
                          {scanResult.status === 'warning' && 'Scanned · Caution recommended'}
                          {scanResult.status === 'blocked' && 'Blocked · Unsafe file detected'}
                        </span>
                      </div>
                      {scanResult.findings.length > 0 && (
                        <p className="leading-snug opacity-90">{scanResult.findings[0]}</p>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : (
                <>
                  <div className="w-10 h-10 rounded-xl bg-white border border-neutral-200/70 text-slate-600 flex items-center justify-center mb-1">
                    <Paperclip size={17} />
                  </div>
                  <p className="text-xs font-medium text-slate-800">Click to browse or drop a file</p>
                  <p className="text-[11px] text-slate-500">Checked for unsafe executables, scripts, and archive risks</p>
                </>
              )}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-slate-700 bg-stone-100 hover:bg-stone-200/70 transition-colors cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedFile || isSending || isScanning || isBlocked}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-800 hover:bg-emerald-900 text-white rounded-xl font-medium text-xs transition-colors disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              <Send size={13} />
              <span>{isSending ? 'Sending...' : isScanning ? 'Scanning...' : isBlocked ? 'Blocked' : 'Send file'}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

export function SharedFileCard({
  file,
  dark = false,
  onCancel,
}: {
  file: SharedFileItem;
  dark?: boolean;
  onCancel?: (fileId: string) => void;
}) {
  const isDirect = Boolean(file.targetIdentity);
  const isTransferring = file.status === 'sending' || file.status === 'receiving' || file.status === 'scanning';

  const handleDownload = () => {
    if (!file.downloadUrl || file.status === 'blocked') return;
    const a = document.createElement('a');
    a.href = file.downloadUrl;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div
      className={cn(
        'p-3 rounded-2xl space-y-2 border',
        dark ? 'bg-white/[0.05] border-white/10' : 'bg-[#FBFBFA] border-neutral-200/70'
      )}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={cn(
              'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
              dark ? 'bg-white/10 text-white' : 'bg-white border border-neutral-200/60 text-slate-700'
            )}
          >
            {getFileIcon(file.type, file.name)}
          </div>
          <div className="min-w-0">
            <p
              className={cn('text-xs font-medium truncate', dark ? 'text-white' : 'text-slate-900')}
              title={file.name}
            >
              {file.name}
            </p>
            <div className={cn('flex items-center gap-1.5 mt-0.5 text-[11px]', dark ? 'text-white/60' : 'text-slate-500')}>
              <span className="tabular-nums">{formatFileSize(file.size)}</span>
              <span>·</span>
              <span className="truncate">
                {file.isOutgoing
                  ? isDirect
                    ? `To ${file.targetName || 'Participant'}`
                    : 'To Everyone'
                  : `From ${file.senderName}`}
              </span>
            </div>
          </div>
        </div>

        <span className={cn('shrink-0 text-[10px] font-medium', dark ? 'text-white/50' : 'text-slate-400')}>
          {isDirect ? 'Direct' : 'Room'}
        </span>
      </div>

      {/* Scan Badge / Findings */}
      {file.scanStatus && file.status !== 'scanning' && (
        <div
          className={cn(
            'inline-flex items-center gap-1 text-[10px] font-medium',
            file.scanStatus === 'clean' && (dark ? 'text-emerald-300' : 'text-emerald-700'),
            file.scanStatus === 'warning' && (dark ? 'text-amber-300' : 'text-amber-700'),
            file.scanStatus === 'blocked' && (dark ? 'text-rose-300' : 'text-rose-700')
          )}
          title={file.scanFindings?.join(' • ') || 'Scanned for safety'}
        >
          {file.scanStatus === 'clean' && <ShieldCheck size={11} />}
          {file.scanStatus === 'warning' && <ShieldAlert size={11} />}
          {file.scanStatus === 'blocked' && <ShieldX size={11} />}
          <span>
            {file.scanStatus === 'clean'
              ? 'Clean'
              : file.scanStatus === 'warning'
                ? file.scanFindings?.[0] || 'Review before opening'
                : file.scanFindings?.[0] || 'Blocked for safety'}
          </span>
        </div>
      )}

      {isTransferring ? (
        <div className="space-y-1">
          <div className={cn('w-full rounded-full h-1 overflow-hidden', dark ? 'bg-white/15' : 'bg-neutral-200/70')}>
            <div
              className={cn(
                'h-full rounded-full transition-all duration-150',
                dark ? 'bg-emerald-400' : 'bg-emerald-700'
              )}
              style={{ width: `${Math.max(4, file.progress)}%` }}
            />
          </div>
          <div className={cn('flex items-center justify-between text-[10px]', dark ? 'text-white/55' : 'text-slate-400')}>
            <span className="tabular-nums">
              {file.status === 'scanning'
                ? 'Scanning...'
                : `${file.progress}%${file.speedBps ? ` · ${formatTransferSpeed(file.speedBps)}` : ''}`}
            </span>
            {onCancel && file.status !== 'scanning' && (
              <button
                type="button"
                onClick={() => onCancel(file.id)}
                className={cn(
                  'cursor-pointer hover:underline whitespace-nowrap',
                  dark ? 'text-white/75' : 'text-slate-600'
                )}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      ) : file.status === 'failed' || file.status === 'cancelled' || file.status === 'blocked' ? (
        <p className={cn('text-[10px] font-medium', dark ? 'text-rose-300' : 'text-rose-600')}>
          {file.status === 'blocked'
            ? 'Blocked by safety scan'
            : file.status === 'cancelled'
              ? 'Transfer cancelled'
              : 'Transfer failed'}
        </p>
      ) : file.downloadUrl ? (
        <div className="pt-1 flex items-center justify-between gap-2">
          <span className={cn('text-[10px] font-medium tabular-nums', dark ? 'text-white/45' : 'text-slate-400')}>
            {new Date(file.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button
            type="button"
            onClick={handleDownload}
            className={cn(
              'inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap',
              dark
                ? 'bg-white/15 hover:bg-white/25 text-white'
                : 'bg-white border border-neutral-200/80 hover:border-slate-300 text-slate-700'
            )}
          >
            <ArrowDownToLine size={12} />
            <span>Download</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

interface FilesPanelProps {
  files: SharedFileItem[];
  onOpenSendDialog?: () => void;
  onCancelFile?: (fileId: string) => void;
  dark?: boolean;
}

export function FilesPanel({ files, onCancelFile, dark = false }: FilesPanelProps) {
  return (
    <div className="flex flex-col h-full space-y-2.5">
      <div className="flex-1 overflow-y-auto space-y-2.5 custom-scroll pr-1">
        {files.length === 0 ? (
          <div
            className={cn(
              'h-full min-h-[200px] flex flex-col items-center justify-center text-center p-6 space-y-3 rounded-2xl',
              dark ? 'bg-white/[0.04]' : 'bg-stone-50/70'
            )}
          >
            <div
              className={cn(
                'w-10 h-10 rounded-full flex items-center justify-center',
                dark ? 'bg-white/10 text-white/75' : 'bg-white text-slate-500 border border-neutral-200/60'
              )}
            >
              <Paperclip size={18} />
            </div>
            <div>
              <p className={cn('text-xs font-medium', dark ? 'text-white' : 'text-slate-800')}>No files shared yet</p>
              <p className={cn('text-[11px] mt-0.5 max-w-[220px]', dark ? 'text-white/55' : 'text-slate-500')}>
                Shared files are scanned automatically and appear here.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {files.map((file) => (
              <SharedFileCard key={file.id} file={file} dark={dark} onCancel={onCancelFile} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
