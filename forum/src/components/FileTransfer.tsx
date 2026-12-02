import * as React from 'react';
import { useState, useRef, useEffect, useMemo } from 'react';
import { 
  FileText, Image as ImageIcon, Film, Music, Archive, Code, FileCode,
  File, Download, Send, Paperclip, X, Check, ArrowDownToLine, Users, User,
  Clock, Shield, AlertCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';
import CustomDropdown from './CustomDropdown';

export interface SharedFileItem {
  id: string;
  name: string;
  size: number;
  type: string;
  senderIdentity: string;
  senderName: string;
  targetIdentity?: string; // empty means Everyone
  targetName?: string;
  downloadUrl?: string;
  progress: number;
  status: 'sending' | 'receiving' | 'completed' | 'failed';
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
    return <ImageIcon className="text-gray-600" size={20} />;
  }
  if (type.startsWith('video/') || ['mp4', 'webm', 'mov', 'mkv'].includes(ext)) {
    return <Film className="text-gray-600" size={20} />;
  }
  if (type.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a'].includes(ext)) {
    return <Music className="text-gray-600" size={20} />;
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) {
    return <Archive className="text-gray-600" size={20} />;
  }
  if (['js', 'ts', 'tsx', 'jsx', 'html', 'css', 'json', 'py', 'go', 'rs', 'cpp', 'c', 'java'].includes(ext)) {
    return <FileCode className="text-gray-600" size={20} />;
  }
  if (type.includes('pdf') || ext === 'pdf') {
    return <FileText className="text-gray-600" size={20} />;
  }
  return <File className="text-gray-600" size={20} />;
}

// Dialog for selecting recipient and sending file
interface SendFileDialogProps {
  isOpen: boolean;
  onClose: () => void;
  participants: Array<{ identity: string; name: string }>;
  defaultRecipient?: string;
  onSendFile: (file: File, targetIdentity?: string, targetName?: string) => Promise<void>;
}

export function SendFileDialog({ isOpen, onClose, participants, defaultRecipient, onSendFile }: SendFileDialogProps) {
  const [selectedRecipient, setSelectedRecipient] = useState<string>(defaultRecipient || 'everyone');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (defaultRecipient) {
      setSelectedRecipient(defaultRecipient);
    } else {
      setSelectedRecipient('everyone');
    }
  }, [defaultRecipient, isOpen]);

  const recipientOptions = useMemo(() => [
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
  ], [participants]);

  if (!isOpen) return null;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setSelectedFile(e.dataTransfer.files[0]);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || isSending) return;

    try {
      setIsSending(true);
      const target = selectedRecipient === 'everyone' ? undefined : selectedRecipient;
      const targetUser = participants.find(p => p.identity === target);
      const targetName = targetUser ? targetUser.name : (target ? target.split('#')[0] : undefined);
      
      await onSendFile(selectedFile, target, targetName);
      setSelectedFile(null);
      onClose();
    } catch (err) {
      console.error("Failed to send file", err);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-sm">
      <div className="absolute inset-0" onClick={onClose} />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-visible z-10"
      >
        <div className="flex items-center justify-between px-6 py-4">
          <div>
            <h3 className="text-base font-medium text-slate-900">Send File</h3>
            <p className="text-xs text-slate-500 mt-0.5">Direct peer-to-peer file transfer</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 pb-6 pt-2 space-y-4">
          {/* Recipient Selection */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">
              Send to
            </label>
            <CustomDropdown
              value={selectedRecipient}
              onChange={setSelectedRecipient}
              options={recipientOptions}
            />
          </div>

          {/* File Dropzone */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700">
              Select or drop file
            </label>
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "rounded-2xl p-6 text-center cursor-pointer transition-colors flex flex-col items-center justify-center gap-2",
                dragOver ? "bg-emerald-50/70 ring-1 ring-emerald-700/30" : "bg-stone-50 hover:bg-stone-100/80",
                selectedFile ? "bg-stone-50/90" : ""
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    setSelectedFile(e.target.files[0]);
                  }
                }}
              />

              {selectedFile ? (
                <div className="flex items-center gap-3 w-full p-2">
                  <div className="w-10 h-10 bg-stone-100 rounded-xl flex items-center justify-center shrink-0 text-slate-700">
                    {getFileIcon(selectedFile.type, selectedFile.name)}
                  </div>
                  <div className="flex-1 text-left min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{selectedFile.name}</p>
                    <p className="text-[11px] text-slate-500">{formatFileSize(selectedFile.size)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedFile(null);
                    }}
                    className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <>
                  <div className="w-10 h-10 rounded-xl bg-stone-100 text-slate-700 flex items-center justify-center mb-1">
                    <Paperclip size={18} />
                  </div>
                  <p className="text-xs font-medium text-slate-800">
                    Click to browse or drop file here
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Documents, images, slides, code, or archives
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="pt-3 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium text-slate-700 bg-stone-100 hover:bg-stone-200/70 transition-colors cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedFile || isSending}
              className="inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-medium text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
            >
              <Send size={14} />
              <span>{isSending ? "Sending..." : "Send"}</span>
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

// Card for displaying a single shared file
export function SharedFileCard({ file, dark = false }: { file: SharedFileItem; dark?: boolean }) {
  const isDirect = !!file.targetIdentity;

  const handleDownload = () => {
    if (!file.downloadUrl) return;
    const a = document.createElement('a');
    a.href = file.downloadUrl;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className={`p-3 rounded-2xl space-y-2 ${dark ? 'bg-white/[0.06]' : 'bg-stone-50/80'}`}>
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${dark ? 'bg-white/10 text-white' : 'bg-white text-slate-700 shadow-xs'}`}>
            {getFileIcon(file.type, file.name)}
          </div>
          <div className="min-w-0">
            <p className={`text-xs font-semibold truncate ${dark ? 'text-white' : 'text-slate-900'}`} title={file.name}>
              {file.name}
            </p>
            <div className={`flex items-center gap-1.5 mt-0.5 text-[11px] ${dark ? 'text-white/60' : 'text-slate-500'}`}>
              <span>{formatFileSize(file.size)}</span>
              <span>•</span>
              <span className="truncate">
                {file.isOutgoing ? (
                  isDirect ? `To ${file.targetName || 'Participant'}` : 'To Everyone'
                ) : (
                  `From ${file.senderName}`
                )}
              </span>
            </div>
          </div>
        </div>

        <div className={`shrink-0 text-[11px] font-medium ${dark ? 'text-white/55' : 'text-slate-500'}`}>
          {isDirect ? (
            <span>Direct</span>
          ) : (
            <span>Room</span>
          )}
        </div>
      </div>

      {file.status === 'receiving' || file.status === 'sending' ? (
        <div className="space-y-1">
          <div className={`w-full rounded-full h-1 overflow-hidden ${dark ? 'bg-white/15' : 'bg-stone-200/70'}`}>
            <div 
              className={`h-full rounded-full transition-all duration-200 ${dark ? 'bg-white' : 'bg-emerald-700'}`}
              style={{ width: `${Math.max(5, file.progress)}%` }} 
            />
          </div>
          <p className={`text-[10px] text-right ${dark ? 'text-white/55' : 'text-slate-400'}`}>{file.progress}%</p>
        </div>
      ) : file.downloadUrl ? (
        <div className="pt-1.5 flex items-center justify-between gap-2">
          <span className={`text-[10px] font-medium ${dark ? 'text-white/50' : 'text-slate-400'}`}>
            {new Date(file.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button
            onClick={handleDownload}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${dark ? 'bg-white/15 hover:bg-white/25 text-white' : 'bg-white hover:bg-stone-100 text-slate-700 shadow-xs'}`}
          >
            <ArrowDownToLine size={12} />
            <span>Download</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

// Dedicated In-Call Files Panel
interface FilesPanelProps {
  files: SharedFileItem[];
  onOpenSendDialog?: () => void;
  dark?: boolean;
}

export function FilesPanel({ files, dark = false }: FilesPanelProps) {
  return (
    <div className="flex flex-col h-full space-y-2.5">
      <div className="flex-1 overflow-y-auto space-y-2.5 custom-scroll pr-1">
        {files.length === 0 ? (
          <div className={`h-full min-h-[200px] flex flex-col items-center justify-center text-center p-6 space-y-3 rounded-2xl ${dark ? 'bg-white/[0.04]' : 'bg-stone-50/70'}`}>
            <div className={`w-10 h-10 rounded-full flex items-center justify-center ${dark ? 'bg-white/10 text-white/75' : 'bg-white text-slate-500 shadow-xs'}`}>
              <Paperclip size={18} />
            </div>
            <div>
              <p className={`text-xs font-semibold ${dark ? 'text-white' : 'text-slate-800'}`}>No files shared in this call</p>
              <p className={`text-[11px] mt-0.5 max-w-[220px] ${dark ? 'text-white/55' : 'text-slate-500'}`}>
                Received and shared files will appear here automatically.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {files.map(file => (
              <SharedFileCard key={file.id} file={file} dark={dark} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
