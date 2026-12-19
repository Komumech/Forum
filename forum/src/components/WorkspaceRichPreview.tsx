import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import {
  AlertCircle,
  Archive,
  ChevronLeft,
  Download,
  ExternalLink,
  File,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  Loader2,
  Volume2,
} from 'lucide-react';
import FormattedMarkdown from './FormattedMarkdown';
import { WorkspaceFileRecord, formatWorkspaceBytes, getFileExtension, getWorkspaceFilePreviewUrl } from '../utils/workspaceStorage';
import { cn } from '../lib/utils';

interface WorkspaceRichPreviewProps {
  file: WorkspaceFileRecord;
  isResizingSplit?: boolean;
  isOnline?: boolean;
  onDownload: () => void;
  onDownloadDriveFile?: () => void;
  onConvertToRichDoc?: (html: string, sourceName: string) => void;
  /** Preview mode for files that also support text editing (markdown, html, svg, csv, tsv) */
  forceTextPreviewMode?: 'formatted' | 'sandboxed';
}

interface SheetData {
  name: string;
  rows: string[][];
  totalRows: number;
}

interface ArchiveEntry {
  name: string;
  dir: boolean;
  size: number;
}

const MAX_TABLE_ROWS = 400;
const MAX_TABLE_COLS = 40;

function sanitizeRichHtml(rawHtml: string): string {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    doc.querySelectorAll('script, style, iframe, object, embed, link, meta, base, form').forEach((el) => el.remove());
    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on') || name === 'srcdoc') {
          el.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && (val.startsWith('javascript:') || val.startsWith('data:text/html'))) {
          el.removeAttribute(attr.name);
        }
      }
    });
    return doc.body.innerHTML;
  } catch {
    return '';
  }
}

function stripRtfToPlainText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, '\n')
    .replace(/\\tab/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\{\\\*[^}]*\}/g, '')
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractXmlTextNodes(xmlText: string): string {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    const paragraphs: string[] = [];
    const pNodes = doc.querySelectorAll('p, a\\:p, text\\:p, text\\:h');
    if (pNodes.length > 0) {
      pNodes.forEach((node) => {
        const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt) paragraphs.push(txt);
      });
    }
    if (paragraphs.length > 0) return paragraphs.join('\n\n');
    return (doc.documentElement?.textContent || '').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

function decodeArchiveEntryBytes(bytes: Uint8Array): { isBinary: boolean; text: string } {
  const sample = bytes.subarray(0, 2048);
  let ctrl = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return { isBinary: true, text: '' };
    if (b < 0x09 || (b > 0x0d && b < 0x20)) ctrl++;
  }
  if (sample.length > 0 && ctrl / sample.length > 0.08) {
    return { isBinary: true, text: '' };
  }
  const decoder = new TextDecoder('utf-8', { fatal: false });
  return { isBinary: false, text: decoder.decode(bytes.subarray(0, 120_000)) };
}

export default function WorkspaceRichPreview({
  file,
  isResizingSplit,
  isOnline = true,
  onDownload,
  onDownloadDriveFile,
  onConvertToRichDoc,
  forceTextPreviewMode,
}: WorkspaceRichPreviewProps) {
  const ext = useMemo(() => getFileExtension(file.name), [file.name]);
  const previewUrl = getWorkspaceFilePreviewUrl(file);

  const [mediaLoadError, setMediaLoadError] = useState(false);
  const [loadingRich, setLoadingRich] = useState(false);
  const [richError, setRichError] = useState<string | null>(null);

  // Parsed Spreadsheet state
  const [sheets, setSheets] = useState<SheetData[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  // Parsed DOCX / PPTX / ODT / RTF state
  const [docHtml, setDocHtml] = useState<string>('');
  const [docPlainText, setDocPlainText] = useState<string>('');

  // Parsed ZIP Archive state
  const [zipInstance, setZipInstance] = useState<JSZip | null>(null);
  const [archiveEntries, setArchiveEntries] = useState<ArchiveEntry[]>([]);
  const [selectedArchiveItem, setSelectedArchiveItem] = useState<{
    name: string;
    text?: string;
    isBinary?: boolean;
  } | null>(null);

  useEffect(() => {
    setMediaLoadError(false);
    setRichError(null);
    setSheets([]);
    setActiveSheetIdx(0);
    setDocHtml('');
    setDocPlainText('');
    setZipInstance(null);
    setArchiveEntries([]);
    setSelectedArchiveItem(null);
  }, [file.id, file.updatedAt]);

  // Parse Spreadsheet (.csv, .tsv, .xlsx, .xlsm, .xls, .ods)
  useEffect(() => {
    if (file.fileType !== 'spreadsheet') return;
    let cancelled = false;

    const parseWorkbook = async () => {
      setLoadingRich(true);
      setRichError(null);
      try {
        let workbook: XLSX.WorkBook;
        if (file.blob && file.blob.size > 0) {
          const buf = await file.blob.arrayBuffer();
          workbook = XLSX.read(buf, { type: 'array' });
        } else if (typeof file.content === 'string') {
          workbook = XLSX.read(file.content, { type: 'string' });
        } else {
          return;
        }

        const parsedSheets: SheetData[] = workbook.SheetNames.map((sheetName) => {
          const ws = workbook.Sheets[sheetName];
          const aoa = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
          const totalRows = aoa.length;
          const sliced = aoa.slice(0, MAX_TABLE_ROWS).map((row) =>
            (Array.isArray(row) ? row : []).slice(0, MAX_TABLE_COLS).map((cell) =>
              cell === null || cell === undefined ? '' : String(cell)
            )
          );
          return { name: sheetName, rows: sliced, totalRows };
        });

        if (!cancelled) {
          setSheets(parsedSheets);
          setActiveSheetIdx(0);
        }
      } catch {
        if (!cancelled) {
          setRichError('Could not parse this spreadsheet cleanly in the browser.');
        }
      } finally {
        if (!cancelled) setLoadingRich(false);
      }
    };

    void parseWorkbook();
    return () => {
      cancelled = true;
    };
  }, [file.id, file.fileType, file.blob, file.content, file.updatedAt]);

  // Parse Rich Documents (.docx, .pptx, .odt, .rtf)
  useEffect(() => {
    if (file.fileType !== 'document') return;
    if (!file.blob || file.blob.size === 0) return;
    let cancelled = false;

    const parseDoc = async () => {
      setLoadingRich(true);
      setRichError(null);
      try {
        const buf = await file.blob!.arrayBuffer();
        if (ext === 'docx') {
          const res = await mammoth.convertToHtml({ arrayBuffer: buf });
          const clean = sanitizeRichHtml(res.value || '');
          if (!cancelled) {
            if (clean.trim()) {
              setDocHtml(clean);
            } else {
              const rawText = await mammoth.extractRawText({ arrayBuffer: buf });
              setDocPlainText(rawText.value || '');
            }
          }
        } else if (ext === 'pptx') {
          const zip = await JSZip.loadAsync(buf);
          const slidePaths = Object.keys(zip.files)
            .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
            .sort((a, b) => {
              const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
              const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
              return na - nb;
            });
          const sections: string[] = [];
          for (const path of slidePaths) {
            const xml = await zip.files[path].async('string');
            const slideText = extractXmlTextNodes(xml);
            const num = path.match(/slide(\d+)/i)?.[1] || '';
            if (slideText) {
              sections.push(`Slide ${num}\n${'-'.repeat(24)}\n${slideText}`);
            }
          }
          if (!cancelled) {
            setDocPlainText(sections.join('\n\n') || 'No readable text found in slides.');
          }
        } else if (ext === 'odt' || ext === 'odp') {
          const zip = await JSZip.loadAsync(buf);
          const contentXml = zip.files['content.xml'] ? await zip.files['content.xml'].async('string') : '';
          const extracted = contentXml ? extractXmlTextNodes(contentXml) : '';
          if (!cancelled) {
            setDocPlainText(extracted || 'No readable text found in document.');
          }
        } else if (ext === 'rtf') {
          const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
          if (!cancelled) {
            setDocPlainText(stripRtfToPlainText(text));
          }
        } else {
          if (!cancelled) {
            setRichError('Preview is not available for this legacy binary format.');
          }
        }
      } catch {
        if (!cancelled) {
          setRichError('Could not render document preview in the browser.');
        }
      } finally {
        if (!cancelled) setLoadingRich(false);
      }
    };

    void parseDoc();
    return () => {
      cancelled = true;
    };
  }, [file.id, file.fileType, file.blob, ext, file.updatedAt]);

  // Parse ZIP-compatible Archives (.zip, .jar, .apk, .epub)
  useEffect(() => {
    if (file.fileType !== 'archive') return;
    if (!file.blob || file.blob.size === 0) return;
    if (!['zip', 'jar', 'apk', 'epub', 'ipa'].includes(ext)) return;

    let cancelled = false;
    const parseArchive = async () => {
      setLoadingRich(true);
      setRichError(null);
      try {
        const zip = await JSZip.loadAsync(await file.blob!.arrayBuffer());
        const entries: ArchiveEntry[] = [];
        zip.forEach((relativePath, entry) => {
          const uncompressedSize = Number((entry as any)._data?.uncompressedSize || 0);
          entries.push({
            name: relativePath,
            dir: entry.dir,
            size: Number.isFinite(uncompressedSize) ? uncompressedSize : 0,
          });
        });
        entries.sort((a, b) => {
          if (a.dir !== b.dir) return a.dir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        if (!cancelled) {
          setZipInstance(zip);
          setArchiveEntries(entries);
        }
      } catch {
        if (!cancelled) {
          setRichError('Could not inspect archive contents.');
        }
      } finally {
        if (!cancelled) setLoadingRich(false);
      }
    };

    void parseArchive();
    return () => {
      cancelled = true;
    };
  }, [file.id, file.fileType, file.blob, ext, file.updatedAt]);

  const handleOpenArchiveEntry = async (entry: ArchiveEntry) => {
    if (!zipInstance || entry.dir) return;
    const fileObj = zipInstance.files[entry.name];
    if (!fileObj) return;
    try {
      const bytes = await fileObj.async('uint8array');
      const decoded = decodeArchiveEntryBytes(bytes);
      setSelectedArchiveItem({
        name: entry.name,
        isBinary: decoded.isBinary,
        text: decoded.isBinary ? undefined : decoded.text,
      });
    } catch {
      setSelectedArchiveItem({ name: entry.name, isBinary: true });
    }
  };

  // 1. Formatted Markdown or Sandboxed HTML/SVG Preview mode
  if (forceTextPreviewMode === 'formatted') {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto bg-white px-5 sm:px-10 py-6 sm:py-8 select-text">
        <div className="max-w-3xl mx-auto">
          <FormattedMarkdown content={file.content || ''} />
        </div>
      </div>
    );
  }

  if (forceTextPreviewMode === 'sandboxed') {
    const srcDoc =
      ext === 'svg'
        ? `<!doctype html><html><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FBFBFA;padding:24px;box-sizing:border-box;">${file.content || ''}</body></html>`
        : file.content || '';
    return (
      <div className="flex-1 min-h-0 bg-[#FBFBFA] flex flex-col overflow-hidden">
        <iframe
          sandbox=""
          srcDoc={srcDoc}
          title={file.name}
          className={cn('w-full h-full border-none bg-white', isResizingSplit && 'pointer-events-none')}
        />
      </div>
    );
  }

  // 2. Missing local blob for Drive/binary media
  const isMediaType = ['image', 'pdf', 'audio', 'video', 'document', 'archive', 'binary'].includes(file.fileType || '');
  if ((isMediaType || (file.fileType === 'spreadsheet' && !file.content)) && !previewUrl && !file.content) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-white text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-stone-100 flex items-center justify-center text-slate-500">
          <AlertCircle size={20} />
        </div>
        <div className="space-y-1 max-w-xs">
          <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
          <p className="text-xs text-slate-500 leading-relaxed">
            {file.driveFileId
              ? 'This Google Drive file has not been downloaded to this device yet.'
              : 'Binary preview is only stored locally on the uploading device.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {file.driveFileId && isOnline && onDownloadDriveFile && (
            <button
              type="button"
              onClick={onDownloadDriveFile}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              Load File from Drive
            </button>
          )}
          {file.driveWebViewLink && (
            <a
              href={file.driveWebViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-neutral-200 hover:border-slate-300 text-slate-700 rounded-xl text-xs font-medium whitespace-nowrap"
            >
              <ExternalLink size={13} />
              <span>Open in Drive</span>
            </a>
          )}
        </div>
      </div>
    );
  }

  // 3. Images (with graceful fallback for unsupported native codecs like HEIC/TIFF)
  if (file.fileType === 'image') {
    if (mediaLoadError) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-8 bg-[#FBFBFA] text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-white border border-neutral-200/70 flex items-center justify-center text-slate-500">
            <File size={20} />
          </div>
          <div className="space-y-1 max-w-sm">
            <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
            <p className="text-xs text-slate-500 leading-relaxed">
              Your browser cannot display {ext ? `.${ext.toUpperCase()}` : 'this image format'} inline. Download it to view in your device viewer.
            </p>
          </div>
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Download size={13} />
            <span>Download Image</span>
          </button>
        </div>
      );
    }

    return (
      <div className="flex-1 flex flex-col items-center justify-center p-5 sm:p-8 bg-[#FBFBFA] overflow-auto">
        <img
          src={previewUrl}
          alt={file.name}
          onError={() => setMediaLoadError(true)}
          className="max-w-full max-h-[68vh] object-contain rounded-xl shadow-xs select-none"
        />
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          <span className="truncate max-w-[260px]">{file.name}</span>
          {ext && (
            <>
              <span aria-hidden="true">·</span>
              <span className="uppercase text-[11px]">{ext}</span>
            </>
          )}
          {file.sizeBytes ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatWorkspaceBytes(file.sizeBytes)}</span>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  // 4. PDF
  if (file.fileType === 'pdf') {
    return (
      <div className="flex-1 w-full h-full bg-[#FBFBFA] flex flex-col overflow-hidden">
        <iframe
          src={previewUrl}
          title={file.name}
          className={cn('w-full flex-1 border-none', isResizingSplit && 'pointer-events-none')}
        />
      </div>
    );
  }

  // 5. Audio
  if (file.fileType === 'audio') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 bg-[#FBFBFA]">
        <div className="p-7 sm:p-8 bg-white border border-neutral-200/70 rounded-2xl max-w-md w-full space-y-5 text-center">
          <div className="w-12 h-12 rounded-2xl bg-stone-100 flex items-center justify-center mx-auto text-slate-700">
            <Volume2 size={22} />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-900 truncate">{file.name}</h4>
            <p className="text-xs text-slate-400 mt-1 uppercase tracking-wide">
              {ext || 'Audio'} {file.sizeBytes ? `· ${formatWorkspaceBytes(file.sizeBytes)}` : ''}
            </p>
          </div>
          {mediaLoadError ? (
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <Download size={13} />
              <span>Download Audio</span>
            </button>
          ) : (
            <audio
              src={previewUrl}
              controls
              onError={() => setMediaLoadError(true)}
              className="w-full outline-none"
            />
          )}
        </div>
      </div>
    );
  }

  // 6. Video
  if (file.fileType === 'video') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 bg-[#FBFBFA] overflow-auto">
        {mediaLoadError ? (
          <div className="p-7 bg-white border border-neutral-200/70 rounded-2xl max-w-sm w-full text-center space-y-3">
            <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
            <p className="text-xs text-slate-500">
              Inline playback is unsupported for .{ext || 'video'} in this browser.
            </p>
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <Download size={13} />
              <span>Download Video</span>
            </button>
          </div>
        ) : (
          <>
            <video
              src={previewUrl}
              controls
              onError={() => setMediaLoadError(true)}
              className="max-w-full sm:max-w-3xl max-h-[68vh] rounded-xl bg-black shadow-sm outline-none"
            />
            <p className="mt-3 text-xs text-slate-500 truncate max-w-full">{file.name}</p>
          </>
        )}
      </div>
    );
  }

  // 7. Spreadsheets (XLSX, XLS, ODS, CSV, TSV)
  if (file.fileType === 'spreadsheet') {
    if (loadingRich) {
      return (
        <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-500 bg-white">
          <Loader2 size={15} className="animate-spin" />
          <span>Loading spreadsheet…</span>
        </div>
      );
    }

    if (richError || sheets.length === 0) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-8 bg-[#FBFBFA] text-center space-y-3">
          <FileSpreadsheet size={24} className="text-slate-400" />
          <p className="text-sm font-medium text-slate-900">{file.name}</p>
          <p className="text-xs text-slate-500 max-w-xs">{richError || 'No spreadsheet cells found.'}</p>
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Download size={13} />
            <span>Download</span>
          </button>
        </div>
      );
    }

    const activeSheet = sheets[activeSheetIdx] || sheets[0];
    const colCount = activeSheet.rows.reduce((max, r) => Math.max(max, r.length), 0);
    const headerRow = activeSheet.rows[0] || [];
    const bodyRows = activeSheet.rows.slice(1);

    return (
      <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden select-text">
        {sheets.length > 1 && (
          <div className="px-4 py-2 bg-[#FBFBFA] border-b border-neutral-200/60 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
            {sheets.map((s, idx) => (
              <button
                key={s.name}
                type="button"
                onClick={() => setActiveSheetIdx(idx)}
                className={cn(
                  'px-3 py-1 rounded-lg text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0',
                  idx === activeSheetIdx
                    ? 'bg-white text-slate-900 font-medium border border-neutral-200/80 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-900 hover:bg-stone-100'
                )}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-auto">
          <table className="min-w-full border-collapse text-xs text-left">
            <thead className="sticky top-0 z-10 bg-[#FBFBFA] border-b border-neutral-200">
              <tr>
                <th className="w-10 px-2.5 py-2 text-[11px] font-medium text-slate-400 border-r border-neutral-200/70 text-center tabular-nums">
                  #
                </th>
                {Array.from({ length: Math.max(1, colCount) }).map((_, ci) => (
                  <th
                    key={ci}
                    className="px-3 py-2 font-semibold text-slate-800 border-r border-neutral-200/60 whitespace-nowrap max-w-[260px] truncate"
                  >
                    {headerRow[ci] || `Column ${ci + 1}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-stone-50/70 transition-colors">
                  <td className="px-2.5 py-2 text-[11px] text-slate-400 border-r border-neutral-200/50 text-center tabular-nums">
                    {ri + 2}
                  </td>
                  {Array.from({ length: Math.max(1, colCount) }).map((_, ci) => (
                    <td
                      key={ci}
                      className="px-3 py-2 text-slate-700 border-r border-neutral-100 whitespace-nowrap max-w-[320px] truncate tabular-nums"
                      title={row[ci] || ''}
                    >
                      {row[ci] || ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {activeSheet.totalRows > MAX_TABLE_ROWS && (
            <div className="px-4 py-2.5 text-[11px] text-slate-500 bg-[#FBFBFA] border-t border-neutral-200/60">
              Showing first {MAX_TABLE_ROWS} of {activeSheet.totalRows} rows. Download file for the complete sheet.
            </div>
          )}
        </div>
      </div>
    );
  }

  // 8. Rich Documents (.docx, .pptx, .odt, .rtf, etc.)
  if (file.fileType === 'document') {
    if (loadingRich) {
      return (
        <div className="flex-1 flex items-center justify-center gap-2 text-xs text-slate-500 bg-white">
          <Loader2 size={15} className="animate-spin" />
          <span>Opening document…</span>
        </div>
      );
    }

    if (docHtml) {
      return (
        <div className="flex-1 min-h-0 flex flex-col bg-[#FBFBFA] overflow-hidden">
          {onConvertToRichDoc && (
            <div className="px-4 sm:px-8 py-2 bg-white border-b border-neutral-200/60 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-slate-500">Formatted document preview</span>
              <button
                type="button"
                onClick={() => onConvertToRichDoc(docHtml, file.name)}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/70 rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                <span>Edit with formatting</span>
              </button>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-8 select-text">
            <div
              className="max-w-3xl mx-auto bg-white border border-neutral-200/70 rounded-2xl p-6 sm:p-10 text-sm text-slate-800 leading-relaxed space-y-3 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:text-slate-900 [&_h1]:mb-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-slate-900 [&_h2]:mt-5 [&_h3]:text-base [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-neutral-200 [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-neutral-200 [&_th]:bg-stone-50 [&_th]:px-2.5 [&_th]:py-1.5"
              dangerouslySetInnerHTML={{ __html: docHtml }}
            />
          </div>
        </div>
      );
    }

    if (docPlainText) {
      return (
        <div className="flex-1 min-h-0 flex flex-col bg-[#FBFBFA] overflow-hidden">
          {onConvertToRichDoc && (
            <div className="px-4 sm:px-8 py-2 bg-white border-b border-neutral-200/60 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-slate-500">Document preview</span>
              <button
                type="button"
                onClick={() =>
                  onConvertToRichDoc(
                    docPlainText
                      .split(/\n{2,}/)
                      .map((p) => `<p>${p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>`)
                      .join(''),
                    file.name
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/70 rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                <span>Edit with formatting</span>
              </button>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-8 select-text">
            <div className="max-w-3xl mx-auto bg-white border border-neutral-200/70 rounded-2xl p-6 sm:p-10">
              <pre className="whitespace-pre-wrap font-sans text-sm text-slate-800 leading-relaxed">
                {docPlainText}
              </pre>
            </div>
          </div>
        </div>
      );
    }
  }

  // 9. Archives (.zip, .jar, .apk, .epub, etc.)
  if (file.fileType === 'archive' && archiveEntries.length > 0) {
    if (selectedArchiveItem) {
      return (
        <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden select-text">
          <div className="px-4 py-2 bg-[#FBFBFA] border-b border-neutral-200/60 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedArchiveItem(null)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer whitespace-nowrap"
            >
              <ChevronLeft size={14} />
              <span>Archive contents</span>
            </button>
            <span className="text-xs font-mono text-slate-500 truncate">{selectedArchiveItem.name}</span>
          </div>
          {selectedArchiveItem.isBinary ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <File size={20} className="text-slate-400" />
              <p className="text-xs text-slate-600">Binary entry inside archive — download the archive to extract it.</p>
            </div>
          ) : (
            <pre className="flex-1 overflow-auto p-5 font-mono text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
              {selectedArchiveItem.text || '(Empty file)'}
            </pre>
          )}
        </div>
      );
    }

    return (
      <div className="flex-1 min-h-0 overflow-y-auto bg-[#FBFBFA] p-4 sm:p-8">
        <div className="max-w-2xl mx-auto bg-white border border-neutral-200/70 rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-neutral-200/60 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Archive size={16} className="text-slate-600 shrink-0" />
              <span className="text-xs font-semibold text-slate-900 truncate">{file.name}</span>
            </div>
            <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
              {archiveEntries.length} items
            </span>
          </div>
          <div className="divide-y divide-neutral-100 max-h-[60vh] overflow-y-auto">
            {archiveEntries.slice(0, 250).map((entry) => (
              <button
                key={entry.name}
                type="button"
                disabled={entry.dir}
                onClick={() => void handleOpenArchiveEntry(entry)}
                className={cn(
                  'w-full px-5 py-2.5 flex items-center justify-between gap-3 text-left text-xs transition-colors',
                  entry.dir
                    ? 'text-slate-400 cursor-default'
                    : 'text-slate-700 hover:bg-stone-50 cursor-pointer'
                )}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {entry.dir ? (
                    <Folder size={13} className="text-amber-600/80 shrink-0" />
                  ) : (
                    <FileCode2 size={13} className="text-slate-400 shrink-0" />
                  )}
                  <span className="truncate font-mono text-[11px]">{entry.name}</span>
                </span>
                {!entry.dir && entry.size > 0 && (
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    {formatWorkspaceBytes(entry.size)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // 10. Clean Binary / Unpreviewable Fallback Card (never dumps raw binary garbage into editor)
  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-[#FBFBFA] text-center space-y-4">
      <div className="w-12 h-12 rounded-2xl bg-white border border-neutral-200/70 flex items-center justify-center text-slate-600">
        {file.fileType === 'archive' ? (
          <Archive size={20} />
        ) : file.fileType === 'document' ? (
          <FileText size={20} />
        ) : (
          <File size={20} />
        )}
      </div>
      <div className="space-y-1 max-w-sm">
        <p className="text-sm font-medium text-slate-900 truncate">{file.name}</p>
        <p className="text-xs text-slate-500 leading-relaxed">
          {file.isGoogleWorkspaceNative && file.driveWebViewLink
            ? 'This Google Workspace item opens directly in Google Drive.'
            : richError ||
              `${ext ? `.${ext.toUpperCase()} file` : 'Binary file'}${
                file.sizeBytes ? ` · ${formatWorkspaceBytes(file.sizeBytes)}` : ''
              } — ready to download or open externally.`}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {!file.isGoogleWorkspaceNative && (
          <button
            type="button"
            onClick={onDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            <Download size={13} />
            <span>Download File</span>
          </button>
        )}
        {file.driveWebViewLink && (
          <a
            href={file.driveWebViewLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-neutral-200 hover:border-slate-300 text-slate-700 rounded-xl text-xs font-medium whitespace-nowrap"
          >
            <ExternalLink size={13} />
            <span>Open in Drive</span>
          </a>
        )}
      </div>
    </div>
  );
}
