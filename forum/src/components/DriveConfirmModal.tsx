import * as React from 'react';
import { useEffect } from 'react';
import { AlertTriangle, Check, HardDrive, Loader2, Trash2, X } from 'lucide-react';

export type DriveConfirmAction =
  | {
      kind: 'update_single';
      fileId: string;
      fileName: string;
      isGoogleWorkspaceNative?: boolean;
      conflictWarning?: string;
    }
  | {
      kind: 'update_batch';
      files: Array<{ id: string; name: string }>;
    }
  | {
      kind: 'delete_drive';
      localFileId: string;
      driveFileId: string;
      fileName: string;
    };

interface DriveConfirmModalProps {
  action: DriveConfirmAction | null;
  isBusy?: boolean;
  onCancel: () => void;
  onConfirmPrimary: () => void;
  onConfirmLocalOnly?: () => void;
}

export default function DriveConfirmModal({
  action,
  isBusy = false,
  onCancel,
  onConfirmPrimary,
  onConfirmLocalOnly,
}: DriveConfirmModalProps) {
  useEffect(() => {
    if (!action) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [action, isBusy, onCancel]);

  if (!action) return null;

  const isDelete = action.kind === 'delete_drive';

  return (
    <div
      className="fixed inset-0 z-[260] flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drive-confirm-title"
    >
      <div className="absolute inset-0" onClick={() => !isBusy && onCancel()} />
      <div className="relative z-10 w-full max-w-md bg-white rounded-[24px] border border-[#EAE5F3] shadow-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                isDelete ? 'bg-rose-50 text-rose-700' : 'bg-[#F5F1FC] text-[#5B2E91]'
              }`}
            >
              {isDelete ? <Trash2 size={18} /> : <HardDrive size={18} />}
            </div>
            <div className="min-w-0">
              <h3 id="drive-confirm-title" className="text-base font-semibold text-slate-900 leading-snug">
                {action.kind === 'update_single' && 'Save changes to Google Drive?'}
                {action.kind === 'update_batch' &&
                  `Save ${action.files.length} pending edit${action.files.length === 1 ? '' : 's'} to Google Drive?`}
                {action.kind === 'delete_drive' && 'Remove file from Google Drive?'}
              </h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {action.kind === 'update_single' && (
                  <>
                    This will overwrite <span className="font-medium text-slate-800">{action.fileName}</span> in your
                    Google Drive with your current workspace edits.
                  </>
                )}
                {action.kind === 'update_batch' && (
                  <>
                    Your offline edits to the files below will update their matching files in Google Drive.
                  </>
                )}
                {action.kind === 'delete_drive' && (
                  <>
                    You can remove <span className="font-medium text-slate-800">{action.fileName}</span> only from this
                    workspace, or also move it to your Google Drive Trash.
                  </>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-stone-100 rounded-xl transition-colors cursor-pointer disabled:opacity-40"
            aria-label="Close confirmation"
          >
            <X size={18} />
          </button>
        </div>

        {action.kind === 'update_batch' && action.files.length > 0 && (
          <div className="bg-stone-50 rounded-xl border border-neutral-200/80 divide-y divide-neutral-200/70 max-h-40 overflow-y-auto custom-scroll">
            {action.files.slice(0, 8).map((f) => (
              <div key={f.id} className="px-3.5 py-2 text-xs font-medium text-slate-800 truncate">
                {f.name}
              </div>
            ))}
            {action.files.length > 8 && (
              <div className="px-3.5 py-2 text-xs text-slate-500">
                +{action.files.length - 8} more file(s)
              </div>
            )}
          </div>
        )}

        {action.kind === 'update_single' && action.conflictWarning && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50/80 border border-rose-200/80 text-xs text-rose-900 leading-relaxed">
            <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-700" />
            <span>{action.conflictWarning}</span>
          </div>
        )}

        {action.kind === 'update_single' && action.isGoogleWorkspaceNative && (
          <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F5F1FC] border border-[#E5DDF5] text-xs text-[#3D1F63] leading-relaxed">
            <AlertTriangle size={15} className="shrink-0 mt-0.5 text-[#5B2E91]" />
            <span>
              This updates the Google Doc or Sheet text content directly in Drive. Complex formatting from the native
              editor may be simplified to plain text.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="min-h-[44px] px-4 py-2 rounded-full text-xs font-medium text-slate-700 bg-[#F5F1FC] hover:bg-[#EFEAF9] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            Cancel
          </button>

          {action.kind === 'delete_drive' && onConfirmLocalOnly && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onConfirmLocalOnly}
              className="min-h-[44px] px-4 py-2 rounded-full text-xs font-medium text-slate-800 bg-white border border-[#EAE5F3] hover:bg-[#FAF8FD] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              Workspace Only
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={onConfirmPrimary}
            className={`min-h-[44px] px-5 py-2 rounded-full text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
              isDelete ? 'bg-rose-700 hover:bg-rose-800' : 'bg-[#5B2E91] hover:bg-[#4B247A]'
            }`}
          >
            {isBusy ? (
              <Loader2 size={14} className="animate-spin" />
            ) : isDelete ? (
              <Trash2 size={14} />
            ) : (
              <Check size={14} />
            )}
            <span>
              {action.kind === 'delete_drive'
                ? 'Move to Drive Trash'
                : action.kind === 'update_batch'
                  ? 'Update Drive Files'
                  : 'Save to Drive'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
