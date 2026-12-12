import React, { useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  Layout,
  Link2,
  Loader2,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { cn } from '../lib/utils';
import StagePresentationCard from './StagePresentationCard';
import { SendErrorFeedbackButton } from './ErrorFeedbackModal';
import {
  DEFAULT_STAGE_OVERLAY,
  STAGE_TEMPLATES,
  type StageContentMode,
  type StageOverlayPosition,
  type StageOverlayState,
  type StageOverlayTheme,
  type StageTemplateDef,
} from '../types/stage';
import {
  processDocumentLink,
  processUploadedDocuments,
  saveDocumentPagesToFirestore,
} from '../utils/documentShare';

export {
  DEFAULT_STAGE_OVERLAY,
  STAGE_TEMPLATES,
  type StageContentMode,
  type StageOverlayPosition,
  type StageOverlayState,
  type StageOverlayTheme,
  type StageTemplateDef,
};

function compressOverlayMediaFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const maxSide = 1100;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        let quality = 0.82;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 140_000 && quality > 0.45) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function getThemeClasses(theme: StageOverlayTheme) {
  switch (theme) {
    case 'light':
      return 'bg-[#FBFBFA]/95 text-slate-900 shadow-xl';
    case 'stone':
      return 'bg-stone-100/95 text-slate-900 shadow-xl';
    case 'emerald':
      return 'bg-[#1D162B]/95 text-[#EDE9FE] shadow-xl';
    case 'dark':
    default:
      return 'bg-[#13111C]/94 text-slate-50 shadow-2xl';
  }
}

function getSubtextClass(theme: StageOverlayTheme) {
  return theme === 'light' || theme === 'stone' ? 'text-slate-500' : 'text-slate-300';
}

/**
 * Legacy overlay renderer retained for OBS / IsolatedFeed single-participant capture view.
 * In the main meeting room, active stage content renders via StagePresentationCard as its own stage tile.
 */
export function StageMediaOverlayRenderer({
  overlay,
  canDismiss,
  onDismiss,
}: {
  overlay: StageOverlayState | null;
  canDismiss?: boolean;
  onDismiss?: () => void;
}) {
  if (!overlay || !overlay.active) return null;

  if (overlay.mode === 'document' && overlay.document) {
    return (
      <div className="pointer-events-none absolute inset-4 z-30 flex items-center justify-center">
        <div className="pointer-events-auto relative w-full max-w-4xl max-h-[82vh] aspect-video">
          <div className="absolute inset-0 w-full h-full">
            <StagePresentationCard
              overlay={overlay}
              canControl={canDismiss}
              onDismiss={onDismiss}
            />
          </div>
        </div>
      </div>
    );
  }

  const isLightLike = overlay.theme === 'light' || overlay.theme === 'stone';
  const subCls = getSubtextClass(overlay.theme);
  const surfaceCls = getThemeClasses(overlay.theme);
  const hasVideo = /\.(mp4|webm|mov)(\?|$)/i.test(overlay.mediaUrl || '');

  if (overlay.position === 'top-banner' || overlay.templateId === 'announcement') {
    return (
      <div className="pointer-events-none absolute top-4 inset-x-4 z-30 flex justify-center">
        <div
          className={cn(
            'pointer-events-auto relative max-w-2xl px-5 py-2.5 rounded-xl backdrop-blur-md flex items-center gap-4',
            surfaceCls
          )}
        >
          <p className="text-xs sm:text-sm font-medium tracking-tight leading-snug">
            {overlay.title}
          </p>
          {canDismiss && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="p-1 opacity-60 hover:opacity-100 transition-opacity cursor-pointer shrink-0"
              title="Hide overlay"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
    );
  }

  if (
    overlay.position === 'bottom-left' ||
    overlay.templateId === 'lower-third' ||
    overlay.templateId === 'guest-spotlight' ||
    overlay.templateId === 'performance-title'
  ) {
    return (
      <div className="pointer-events-none absolute bottom-5 left-5 z-30 max-w-[calc(100%-2.5rem)] sm:max-w-md">
        <div
          className={cn(
            'pointer-events-auto relative rounded-2xl backdrop-blur-md px-5 py-3.5 flex items-center gap-3.5',
            surfaceCls
          )}
        >
          {overlay.mediaUrl && (
            <div className="w-11 h-11 rounded-xl overflow-hidden shrink-0">
              <img src={overlay.mediaUrl} alt={overlay.title} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="w-1.5 h-5 rounded-full bg-[#5B2E91] shrink-0" />
              <p className="text-sm sm:text-base font-medium tracking-tight truncate">
                {overlay.title}
              </p>
            </div>
            {overlay.subtitle && (
              <p className={cn('text-xs truncate pl-3.5', subCls)}>{overlay.subtitle}</p>
            )}
          </div>
          {canDismiss && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="p-1 opacity-60 hover:opacity-100 transition-opacity cursor-pointer shrink-0"
              title="Hide overlay"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>
    );
  }

  const isImageOnly = overlay.templateId === 'center-media';
  const maxWidthClass =
    overlay.mediaSize === 'lg'
      ? 'max-w-3xl w-[90%]'
      : overlay.mediaSize === 'sm'
        ? 'max-w-md w-[85%]'
        : 'max-w-xl w-[88%]';

  return (
    <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center p-4 sm:p-8">
      <div
        className={cn(
          'pointer-events-auto relative rounded-2xl backdrop-blur-md overflow-hidden',
          maxWidthClass,
          surfaceCls
        )}
      >
        {canDismiss && onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className={cn(
              'absolute top-3 right-3 z-10 p-1.5 rounded-lg transition-colors cursor-pointer',
              isLightLike ? 'text-slate-500 hover:text-slate-900 hover:bg-black/5' : 'text-slate-300 hover:text-white hover:bg-white/10'
            )}
            title="Hide from stage"
          >
            <X size={15} />
          </button>
        )}

        {isImageOnly ? (
          <div className="p-4 sm:p-5 space-y-3">
            {overlay.mediaUrl ? (
              <div className="w-full max-h-[54vh] rounded-xl overflow-hidden flex items-center justify-center bg-black/10">
                {hasVideo ? (
                  <video
                    src={overlay.mediaUrl}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className={cn(
                      'max-h-[54vh] w-full rounded-xl',
                      overlay.mediaFit === 'cover' ? 'object-cover' : 'object-contain'
                    )}
                  />
                ) : (
                  <img
                    src={overlay.mediaUrl}
                    alt={overlay.title || 'Stage Media'}
                    referrerPolicy="no-referrer"
                    className={cn(
                      'max-h-[54vh] w-full rounded-xl',
                      overlay.mediaFit === 'cover' ? 'object-cover' : 'object-contain'
                    )}
                  />
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-xs opacity-70">
                Add an image upload or URL to display media here
              </div>
            )}
            {overlay.title && (
              <p className="text-sm font-medium tracking-tight text-center">{overlay.title}</p>
            )}
          </div>
        ) : (
          <div className="p-8 sm:p-10 text-center space-y-3">
            <h3 className="text-2xl sm:text-3xl font-light tracking-tight leading-tight">
              {overlay.title}
            </h3>
            {overlay.subtitle && <p className={cn('text-sm', subCls)}>{overlay.subtitle}</p>}
            {overlay.body && (
              <p className={cn('text-xs sm:text-sm leading-relaxed max-w-md mx-auto whitespace-pre-line', subCls)}>
                {overlay.body}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface StageStudioPanelProps {
  overlay: StageOverlayState;
  roomId?: string;
  presenterName?: string;
  presenterIdentity?: string;
  onChangeOverlay: (next: StageOverlayState) => void;
  isBright?: boolean;
}

export function StageStudioPanel({
  overlay,
  roomId,
  presenterName,
  presenterIdentity,
  onChangeOverlay,
  isBright = true,
}: StageStudioPanelProps) {
  const [filterCat, setFilterCat] = useState<'all' | 'docs' | 'stage' | 'media' | 'overlay'>('all');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [docLinkInput, setDocLinkInput] = useState('');
  const [docStatus, setDocStatus] = useState<string | null>(null);
  const [isDocLoading, setIsDocLoading] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const docFileRef = useRef<HTMLInputElement>(null);

  const withPresenter = (next: StageOverlayState): StageOverlayState => ({
    ...next,
    presenterName: presenterName || next.presenterName,
    presenterIdentity: presenterIdentity || next.presenterIdentity,
    updatedAt: Date.now(),
  });

  const selectTemplate = (tpl: StageTemplateDef) => {
    onChangeOverlay(
      withPresenter({
        ...overlay,
        active: true,
        mode: tpl.defaults.mode || (tpl.category === 'media' ? 'media' : 'template'),
        templateId: tpl.id,
        position: tpl.position,
        theme: tpl.theme,
        title: tpl.defaults.title ?? '',
        subtitle: tpl.defaults.subtitle ?? '',
        body: tpl.defaults.body ?? '',
        meta: tpl.defaults.meta ?? '',
        mediaFit: tpl.defaults.mediaFit ?? overlay.mediaFit,
        mediaSize: tpl.defaults.mediaSize ?? overlay.mediaSize,
        points: tpl.defaults.points ? [...tpl.defaults.points] : [],
        document: null,
      })
    );
  };

  const handleMediaFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    try {
      const dataUrl = await compressOverlayMediaFile(file);
      let mediaStorageDocId: string | undefined;

      if (roomId && dataUrl.length > 25_000) {
        try {
          const candidateDocId = `media_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          await saveDocumentPagesToFirestore(roomId, candidateDocId, [
            { pageNumber: 1, kind: 'image', imageUrl: dataUrl },
          ]);
          mediaStorageDocId = candidateDocId;
        } catch (err) {
          console.warn('[StageMedia] Could not store image in stageDocs, using inline URL fallback:', err);
          mediaStorageDocId = undefined;
        }
      }

      onChangeOverlay(
        withPresenter({
          ...overlay,
          active: true,
          mode: 'media',
          templateId: overlay.templateId === 'media-split' ? 'media-split' : 'center-media',
          mediaUrl: mediaStorageDocId ? '' : dataUrl,
          mediaStorageDocId,
          document: null,
        })
      );
    } catch {
      setUploadError('Please select a valid image file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleDocumentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadError(null);
    setIsDocLoading(true);
    setDocStatus('Preparing document…');

    try {
      const docState = await processUploadedDocuments(files, roomId || 'local', (msg) =>
        setDocStatus(msg)
      );
      onChangeOverlay(
        withPresenter({
          ...overlay,
          active: true,
          mode: 'document',
          templateId: 'document',
          title: docState.title,
          document: docState,
        })
      );
      setDocStatus(null);
    } catch (err: any) {
      setUploadError(err?.message || 'Could not process this document.');
      setDocStatus(null);
    } finally {
      setIsDocLoading(false);
      e.target.value = '';
    }
  };

  const handleDocumentLinkLoad = async () => {
    if (!docLinkInput.trim()) return;
    setUploadError(null);
    setIsDocLoading(true);
    setDocStatus('Loading link…');
    try {
      const docState = await processDocumentLink(docLinkInput, roomId || 'local', (msg) =>
        setDocStatus(msg)
      );
      onChangeOverlay(
        withPresenter({
          ...overlay,
          active: true,
          mode: 'document',
          templateId: 'document',
          title: docState.title,
          document: docState,
        })
      );
      setDocLinkInput('');
      setDocStatus(null);
    } catch (err: any) {
      setUploadError(err?.message || 'Could not load document link.');
      setDocStatus(null);
    } finally {
      setIsDocLoading(false);
    }
  };

  const handlePageChange = (nextPage: number) => {
    if (!overlay.document) return;
    onChangeOverlay(
      withPresenter({
        ...overlay,
        document: {
          ...overlay.document,
          currentPage: Math.max(1, Math.min(overlay.document.totalPages, nextPage)),
        },
      })
    );
  };

  const filteredTemplates = STAGE_TEMPLATES.filter(
    (t) => filterCat === 'all' || t.category === filterCat
  );

  const isDocActive = overlay.mode === 'document' && !!overlay.document;

  const cardSurface = isBright
    ? 'bg-[#FAF8FD] border border-[#EAE5F3]'
    : 'bg-[#25242E] border border-white/10';
  const inputSurface = isBright
    ? 'bg-[#FAF8FD] focus:bg-white border border-[#EAE5F3] text-slate-900 placeholder:text-slate-400 focus:border-[#5B2E91]/50'
    : 'bg-[#25242E] border border-white/10 text-white placeholder:text-white/40 focus:border-[#A78BFA]/60';
  const labelText = isBright ? 'text-slate-800' : 'text-white/85';
  const subText = isBright ? 'text-slate-500' : 'text-white/55';

  return (
    <div className={cn('space-y-6', isBright ? 'text-slate-900' : 'text-white')}>
      {/* Live Card Preview & Stream Toggle */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className={cn('text-xs font-semibold', isBright ? 'text-slate-900' : 'text-white')}>Stage Card Preview</p>
            <p className={cn('text-[11px]', subText)}>
              {overlay.active
                ? overlay.broadcastToParticipants !== false
                  ? 'Live in its own card for everyone in the meeting'
                  : 'Shown on your stage only · Toggle below to share with others'
                : 'Previewing locally · Click Show on Stream to present'}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onChangeOverlay(
                withPresenter({
                  ...overlay,
                  active: !overlay.active,
                })
              )
            }
            className={cn(
              'px-4 py-2 rounded-full text-xs font-medium transition-colors duration-150 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0',
              overlay.active
                ? (isBright ? 'bg-[#FAF8FD] hover:bg-[#F5F1FC] border border-[#EAE5F3] text-slate-900' : 'bg-[#25242E] hover:bg-[#2E2D38] border border-white/10 text-white')
                : 'bg-[#5B2E91] text-white hover:bg-[#4B247A]'
            )}
          >
            {overlay.active ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>{overlay.active ? 'Hide from Stream' : 'Show on Stream'}</span>
          </button>
        </div>

        {/* Display Live View to Other Participants Toggle */}
        <div className={cn('flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl', cardSurface)}>
          <div className="min-w-0">
            <p className={cn('text-xs font-medium', isBright ? 'text-slate-900' : 'text-white')}>
              Display Live View to Other Participants
            </p>
            <p className={cn('text-[11px] truncate', subText)}>
              {overlay.broadcastToParticipants !== false
                ? 'Synced live with everyone in the room'
                : 'Private preview — hidden from remote participants'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={overlay.broadcastToParticipants !== false}
            onClick={() =>
              onChangeOverlay(
                withPresenter({
                  ...overlay,
                  broadcastToParticipants: overlay.broadcastToParticipants === false,
                })
              )
            }
            className={cn(
              'w-10 h-5.5 rounded-full transition-colors duration-150 relative inline-flex items-center shrink-0 cursor-pointer p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-[#5B2E91]/40',
              overlay.broadcastToParticipants !== false ? 'bg-[#5B2E91]' : isBright ? 'bg-[#E2DCEB]' : 'bg-white/15'
            )}
            title="Toggle visibility for other participants"
          >
            <span
              className={cn(
                'w-4.5 h-4.5 rounded-full bg-white transition-transform shadow-xs block',
                overlay.broadcastToParticipants !== false ? 'translate-x-4.5' : 'translate-x-0'
              )}
            />
          </button>
        </div>

        <div className={cn('relative w-full aspect-video rounded-2xl overflow-hidden shadow-sm', isBright ? 'bg-[#FBFBFA] border border-[#EAE5F3]' : 'bg-[#13111C] border border-white/10')}>
          <div className="absolute inset-0 w-full h-full">
            <StagePresentationCard
              overlay={overlay}
              roomId={roomId}
              isPreview
              onChangePage={handlePageChange}
            />
          </div>
        </div>

        {/* Inline Slide Pagination Controls when Document is Loaded */}
        {isDocActive && overlay.document && (
          <div className={cn('flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl', cardSurface)}>
            <div className="flex items-center gap-2 min-w-0">
              <FileText size={14} className={cn('shrink-0', isBright ? 'text-[#5B2E91]' : 'text-[#B59CF7]')} />
              <span className={cn('text-xs font-medium truncate', isBright ? 'text-slate-800' : 'text-white')}>
                {overlay.document.title}
              </span>
            </div>
            {overlay.document.sourceType === 'pages' && overlay.document.totalPages > 1 ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={overlay.document.currentPage <= 1}
                  onClick={() => handlePageChange(overlay.document!.currentPage - 1)}
                  className={cn(
                    'p-1.5 rounded-lg disabled:opacity-35 disabled:pointer-events-none cursor-pointer shadow-2xs',
                    isBright ? 'bg-white hover:bg-[#F5F1FC] text-slate-700' : 'bg-[#1C1B24] hover:bg-white/10 text-white'
                  )}
                  title="Previous page"
                >
                  <ChevronLeft size={14} />
                </button>
                <span className={cn('text-xs font-mono tabular-nums px-1.5 whitespace-nowrap', subText)}>
                  {overlay.document.currentPage} / {overlay.document.totalPages}
                </span>
                <button
                  type="button"
                  disabled={overlay.document.currentPage >= overlay.document.totalPages}
                  onClick={() => handlePageChange(overlay.document!.currentPage + 1)}
                  className={cn(
                    'p-1.5 rounded-lg disabled:opacity-35 disabled:pointer-events-none cursor-pointer shadow-2xs',
                    isBright ? 'bg-white hover:bg-[#F5F1FC] text-slate-700' : 'bg-[#1C1B24] hover:bg-white/10 text-white'
                  )}
                  title="Next page"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            ) : (
              <span className={cn('text-[11px] shrink-0 whitespace-nowrap', subText)}>
                {overlay.document.sourceType === 'embed' ? 'Interactive embed' : '1 page'}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Category Tabs — Generous Spacing, Zero Truncation */}
      <div className={cn('flex items-center gap-1 p-1 rounded-full overflow-x-auto no-scrollbar', isBright ? 'bg-[#F5F1FC]' : 'bg-[#15141A]')}>
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'docs', label: 'Docs & Slides' },
            { id: 'stage', label: 'Stage Cards' },
            { id: 'media', label: 'Media' },
            { id: 'overlay', label: 'Titles' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterCat(tab.id)}
            className={cn(
              'flex-1 py-1.5 px-2.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              filterCat === tab.id
                ? (isBright ? 'bg-white text-slate-900 shadow-xs' : 'bg-[#25242E] text-white shadow-xs')
                : (isBright ? 'text-slate-600 hover:text-slate-900' : 'text-white/55 hover:text-white')
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Document & Presentation Sharing */}
      {(filterCat === 'all' || filterCat === 'docs') && (
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between gap-2">
            <label className={cn('text-xs font-semibold', labelText)}>
              Share Document or Presentation
            </label>
            <span className={cn('text-[11px]', subText)}>PDF, Slides, Images, Links</span>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isDocLoading}
                onClick={() => docFileRef.current?.click()}
                className={cn(
                  'flex-1 py-3 px-4 rounded-2xl text-xs font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap disabled:opacity-70',
                  isBright ? 'bg-[#FAF8FD] hover:bg-[#F5F1FC] border border-[#EAE5F3] text-slate-800' : 'bg-[#25242E] hover:bg-[#2E2D38] border border-white/10 text-white'
                )}
              >
                {isDocLoading ? <Loader2 size={14} className="animate-spin text-[#B59CF7]" /> : <Upload size={14} className="text-[#B59CF7]" />}
                <span className="truncate">{docStatus || 'Upload Document (PDF, Images, Text)'}</span>
              </button>
              <input
                ref={docFileRef}
                type="file"
                multiple
                accept=".pdf,application/pdf,image/*,.txt,.md,.markdown,.csv,.json"
                onChange={handleDocumentUpload}
                className="hidden"
              />
            </div>
            {isDocLoading && (() => {
              const pctMatch = docStatus?.match(/(\d{1,3})%/);
              const pct = pctMatch ? Math.min(100, Math.max(8, Number(pctMatch[1]))) : 20;
              return (
                <div className="space-y-1 px-0.5">
                  <div className={cn('h-1.5 w-full rounded-full overflow-hidden', isBright ? 'bg-[#F5F1FC]' : 'bg-white/10')}>
                    <div
                      className="h-full bg-[#5B2E91] rounded-full transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Link2
                size={14}
                className={cn('absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none', isBright ? 'text-slate-400' : 'text-white/40')}
              />
              <input
                type="url"
                value={docLinkInput}
                onChange={(e) => setDocLinkInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleDocumentLinkLoad();
                  }
                }}
                placeholder="Paste Google Slides, PDF, Docs, Canva, or Figma link..."
                className={cn('w-full py-2.5 pl-9 pr-3 rounded-xl text-xs focus:outline-none transition-colors', inputSurface)}
              />
            </div>
            <button
              type="button"
              disabled={isDocLoading || !docLinkInput.trim()}
              onClick={() => void handleDocumentLinkLoad()}
              className="px-4 py-2.5 bg-[#5B2E91] hover:bg-[#4B247A] disabled:opacity-40 text-white rounded-full text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0"
            >
              Present Link
            </button>
          </div>
          {uploadError && (
            <div className={cn('p-2.5 rounded-xl flex items-center justify-between gap-2 flex-wrap', isBright ? 'bg-rose-50/70' : 'bg-rose-500/15')}>
              <p className={cn('text-xs', isBright ? 'text-rose-700' : 'text-rose-200')}>{uploadError}</p>
              <SendErrorFeedbackButton errorMessage={uploadError} source="Stage Media & Docs" />
            </div>
          )}
        </div>
      )}

      {/* Templates Grid — Full Readable Labels, No Cropped Text or Nested Scrollbar */}
      {filterCat !== 'docs' && (
        <div className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <label className={cn('text-xs font-semibold', labelText)}>
              Templates
            </label>
            <span className={cn('text-[11px]', subText)}>
              Opens in its own stage card
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {filteredTemplates.map((tpl) => {
              const isSelected = overlay.mode !== 'document' && overlay.templateId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => selectTemplate(tpl)}
                  className={cn(
                    'px-3.5 py-3 rounded-2xl text-left text-xs font-medium transition-colors cursor-pointer flex items-center gap-2.5 leading-snug border',
                    isSelected
                      ? (isBright ? 'bg-[#EFEAF9] text-[#5B2E91] border-[#5B2E91]/30' : 'bg-[#5B2E91]/25 text-white border-[#A78BFA]/50')
                      : (isBright ? 'bg-[#FAF8FD] text-slate-700 hover:bg-[#F5F1FC] border-[#EAE5F3]' : 'bg-[#25242E] text-white/80 hover:bg-[#2E2D38] border-white/10')
                  )}
                >
                  <Layout size={14} className={cn('shrink-0', isSelected ? (isBright ? 'text-[#5B2E91]' : 'text-[#B59CF7]') : 'text-[#B59CF7]')} />
                  <span>{tpl.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Style, Media & Content Editor (shown when editing Templates or Media) */}
      {filterCat !== 'docs' && !isDocActive && (
        <>
          <div className="space-y-2.5 pt-2">
            <label className={cn('text-xs font-semibold block', labelText)}>
              Card Surface
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(['light', 'dark', 'stone', 'emerald'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() =>
                    onChangeOverlay(
                      withPresenter({
                        ...overlay,
                        theme: t,
                      })
                    )
                  }
                  className={cn(
                    'py-2 px-3 rounded-full text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap border',
                    overlay.theme === t
                      ? 'bg-[#5B2E91] text-white border-[#5B2E91]'
                      : (isBright ? 'bg-[#FAF8FD] text-slate-600 hover:bg-[#F5F1FC] border-[#EAE5F3]' : 'bg-[#25242E] text-white/75 hover:bg-[#2E2D38] border-white/10')
                  )}
                >
                  {t === 'emerald' ? 'plum' : t}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 pt-2">
            <div className="flex items-center justify-between">
              <label className={cn('text-xs font-semibold', labelText)}>
                Stage Image or Video
              </label>
              {(overlay.mediaUrl || overlay.mediaStorageDocId) && (
                <button
                  type="button"
                  onClick={() =>
                    onChangeOverlay(
                      withPresenter({
                        ...overlay,
                        mediaUrl: '',
                        mediaStorageDocId: undefined,
                      })
                    )
                  }
                  className={cn('text-xs cursor-pointer whitespace-nowrap', isBright ? 'text-slate-500 hover:text-rose-700' : 'text-white/55 hover:text-rose-300')}
                >
                  Remove media
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={overlay.mediaUrl.startsWith('data:') ? '' : overlay.mediaUrl}
                onChange={(e) =>
                  onChangeOverlay(
                    withPresenter({
                      ...overlay,
                      active: true,
                      mode: overlay.templateId === 'center-media' ? 'media' : overlay.mode || 'template',
                      mediaUrl: e.target.value,
                      mediaStorageDocId: undefined,
                    })
                  )
                }
                placeholder={
                  overlay.mediaUrl.startsWith('data:') || overlay.mediaStorageDocId
                    ? 'Uploaded image active on card'
                    : 'Paste image or video URL...'
                }
                className={cn('flex-1 py-2.5 px-3 rounded-xl text-xs focus:outline-none transition-colors', inputSurface)}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className={cn(
                  'px-3.5 py-2.5 rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors border',
                  isBright ? 'bg-[#FAF8FD] hover:bg-[#F5F1FC] border-[#EAE5F3] text-slate-700' : 'bg-[#25242E] hover:bg-[#2E2D38] border-white/10 text-white'
                )}
              >
                <ImageIcon size={13} className="text-[#8AB4F8]" />
                <span>Upload Image</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={handleMediaFileUpload}
                className="hidden"
              />
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <div>
              <label className={cn('text-xs font-medium block mb-1', subText)}>Title</label>
              <input
                type="text"
                value={overlay.title}
                onChange={(e) =>
                  onChangeOverlay(withPresenter({ ...overlay, title: e.target.value }))
                }
                placeholder="Main headline..."
                className={cn('w-full py-2.5 px-3 rounded-xl text-xs focus:outline-none transition-colors', inputSurface)}
              />
            </div>

            {overlay.templateId !== 'announcement' && overlay.templateId !== 'center-media' && (
              <div>
                <label className={cn('text-xs font-medium block mb-1', subText)}>Subtitle</label>
                <input
                  type="text"
                  value={overlay.subtitle}
                  onChange={(e) =>
                    onChangeOverlay(withPresenter({ ...overlay, subtitle: e.target.value }))
                  }
                  placeholder="Subtitle or role..."
                  className={cn('w-full py-2.5 px-3 rounded-xl text-xs focus:outline-none transition-colors', inputSurface)}
                />
              </div>
            )}

            {(overlay.templateId === 'lyric' ||
              overlay.templateId === 'welcome' ||
              overlay.templateId === 'starting-soon' ||
              overlay.templateId === 'brb' ||
              overlay.templateId === 'closing' ||
              overlay.templateId === 'media-split' ||
              overlay.templateId === 'qa-prompt' ||
              overlay.templateId === 'contact-card') && (
              <div>
                <label className={cn('text-xs font-medium block mb-1', subText)}>Body Text</label>
                <textarea
                  rows={3}
                  value={overlay.body}
                  onChange={(e) =>
                    onChangeOverlay(withPresenter({ ...overlay, body: e.target.value }))
                  }
                  placeholder="Enter stage text..."
                  className={cn('w-full py-2.5 px-3 rounded-xl text-xs focus:outline-none resize-none transition-colors', inputSurface)}
                />
              </div>
            )}

            {(overlay.templateId === 'quote' ||
              overlay.templateId === 'closing' ||
              overlay.templateId === 'contact-card' ||
              overlay.templateId === 'performance-title') && (
              <div>
                <label className={cn('text-xs font-medium block mb-1', subText)}>
                  Credit / Link
                </label>
                <input
                  type="text"
                  value={overlay.meta}
                  onChange={(e) =>
                    onChangeOverlay(withPresenter({ ...overlay, meta: e.target.value }))
                  }
                  placeholder="Attribution or URL..."
                  className={cn('w-full py-2.5 px-3 rounded-xl text-xs focus:outline-none transition-colors', inputSurface)}
                />
              </div>
            )}

            {overlay.templateId === 'agenda' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className={cn('text-xs font-medium', subText)}>Agenda Items</label>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeOverlay(
                        withPresenter({
                          ...overlay,
                          points: [...(overlay.points || []), 'New agenda point'],
                        })
                      )
                    }
                    className={cn('text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap', isBright ? 'text-[#5B2E91] hover:text-[#4B247A]' : 'text-[#B59CF7] hover:text-white')}
                  >
                    <Plus size={12} />
                    <span>Add item</span>
                  </button>
                </div>
                <div className="space-y-1.5">
                  {(overlay.points || []).map((pt, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={pt}
                        onChange={(e) => {
                          const nextPts = [...(overlay.points || [])];
                          nextPts[i] = e.target.value;
                          onChangeOverlay(withPresenter({ ...overlay, points: nextPts }));
                        }}
                        className={cn('flex-1 py-2 px-3 rounded-xl text-xs focus:outline-none transition-colors', inputSurface)}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextPts = (overlay.points || []).filter((_, idx) => idx !== i);
                          onChangeOverlay(withPresenter({ ...overlay, points: nextPts }));
                        }}
                        className="p-2 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
