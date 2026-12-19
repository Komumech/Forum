import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  ListOrdered,
  Link2,
  Table2,
  Quote,
  Undo2,
  Redo2,
  RemoveFormatting,
  Highlighter,
  Palette,
} from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '../lib/utils';

export interface RichRemoteCursor {
  senderId: string;
  name: string;
  initials: string;
  color: string;
  fileId: string;
  line?: number;
  col?: number;
  x?: number; // px relative to content surface
  y?: number; // px relative to content surface
  h?: number; // caret height px
  isTyping?: boolean;
  selectionRects?: Array<{ x: number; y: number; w: number; h: number }>;
  lastSeen: number;
}

const FONT_OPTIONS = [
  { label: 'Inter', value: 'Inter, system-ui, -apple-system, sans-serif' },
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Georgia', value: 'Georgia, Cambria, serif' },
  { label: 'Times', value: '"Times New Roman", Times, serif' },
  { label: 'Mono', value: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
];

const SIZE_OPTIONS = [
  { label: '12', value: '2' },
  { label: '14', value: '3' },
  { label: '16', value: '4' },
  { label: '18', value: '5' },
  { label: '24', value: '6' },
  { label: '32', value: '7' },
];

const TEXT_COLORS = [
  '#0f172a', '#475569', '#dc2626', '#d97706', '#059669', '#2563eb', '#7c3aed', '#db2777',
];

const HIGHLIGHT_COLORS = [
  'transparent', '#fef08a', '#bbf7d0', '#bfdbfe', '#e9d5ff', '#fecaca', '#fed7aa',
];

export function sanitizeRichDocumentHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    doc
      .querySelectorAll('script, style, iframe, object, embed, link, meta, base, form, input, button, textarea, select')
      .forEach((el) => el.remove());

    const allowedStyles = new Set([
      'color',
      'background-color',
      'font-family',
      'font-size',
      'font-weight',
      'font-style',
      'text-decoration',
      'text-align',
      'line-height',
      'margin-left',
    ]);

    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        const lowerVal = val.toLowerCase();

        if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === 'href' || name === 'src' || name === 'xlink:href') {
          const isSafeUrl =
            lowerVal.startsWith('http://') ||
            lowerVal.startsWith('https://') ||
            lowerVal.startsWith('mailto:') ||
            lowerVal.startsWith('#') ||
            (name === 'src' && lowerVal.startsWith('data:image/'));
          if (!isSafeUrl) {
            el.removeAttribute(attr.name);
          }
          continue;
        }
        if (name === 'style') {
          const cleaned = val
            .split(';')
            .map((part) => {
              const colon = part.indexOf(':');
              if (colon < 0) return '';
              const prop = part.slice(0, colon).trim().toLowerCase();
              const propVal = part.slice(colon + 1).trim();
              if (!allowedStyles.has(prop)) return '';
              if (/expression|url\s*\(|javascript:/i.test(propVal)) return '';
              return `${prop}: ${propVal}`;
            })
            .filter(Boolean)
            .join('; ');
          if (cleaned) {
            el.setAttribute('style', cleaned);
          } else {
            el.removeAttribute('style');
          }
          continue;
        }
        if (
          !['class', 'colspan', 'rowspan', 'border', 'cellpadding', 'cellspacing', 'target', 'rel', 'face', 'size', 'color', 'align'].includes(
            name
          )
        ) {
          el.removeAttribute(attr.name);
        }
      }
      if (el.tagName === 'A') {
        el.setAttribute('rel', 'noopener noreferrer');
        el.setAttribute('target', '_blank');
      }
    });
    return doc.body.innerHTML;
  } catch {
    return '';
  }
}

export function plainTextToRichHtml(text: string): string {
  if (!text) return '<p><br></p>';
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

export function rtfToRichHtml(rtf: string): string {
  if (!rtf) return '<p><br></p>';
  let out = rtf
    .replace(/\{\\\*[^}]*\}/g, '')
    .replace(/\\fonttbl\{[^}]*\}/g, '')
    .replace(/\\colortbl[^;]*;/g, '')
    .replace(/\\stylesheet\{[^}]*\}/g, '')
    .replace(/\\info\{[^}]*\}/g, '');
  out = out
    .replace(/\\b0\b/g, '</strong>')
    .replace(/\\b\b/g, '<strong>')
    .replace(/\\i0\b/g, '</em>')
    .replace(/\\i\b/g, '<em>')
    .replace(/\\ulnone\b|\\ul0\b/g, '</u>')
    .replace(/\\ul\b/g, '<u>')
    .replace(/\\par[d]?/g, '<br>')
    .replace(/\\tab/g, '&emsp;')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '')
    .trim();
  return sanitizeRichDocumentHtml(`<p>${out}</p>`);
}

interface RichDocumentEditorProps {
  html: string;
  onChangeHtml: (nextHtml: string) => void;
  remoteCursors: RichRemoteCursor[];
  onCursorReport?: (payload: {
    line: number;
    col: number;
    x: number;
    y: number;
    h: number;
    isTyping: boolean;
    selectionRects?: Array<{ x: number; y: number; w: number; h: number }>;
  }) => void;
  placeholder?: string;
  compact?: boolean;
  readOnly?: boolean;
}

export default function RichDocumentEditor({
  html,
  onChangeHtml,
  remoteCursors,
  onCursorReport,
  placeholder = 'Start typing your document...',
  compact = false,
  readOnly = false,
}: RichDocumentEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const lastExternalHtmlRef = useRef<string>('');
  const typingTimerRef = useRef<number | null>(null);
  const isTypingRef = useRef(false);
  const lastCursorEmitRef = useRef<number>(0);

  const [activeFormats, setActiveFormats] = useState({
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    ul: false,
    ol: false,
    align: 'left',
  });
  const [openColorMenu, setOpenColorMenu] = useState<'text' | 'highlight' | null>(null);
  const [isLinkPromptOpen, setIsLinkPromptOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');
  const savedRangeRef = useRef<Range | null>(null);

  const safeIncomingHtml = useMemo(() => sanitizeRichDocumentHtml(html), [html]);

  // Synchronize external updates (file switch or remote collaborator edits) without resetting caret unnecessarily
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (safeIncomingHtml === lastExternalHtmlRef.current) return;
    if (document.activeElement === el && el.innerHTML === safeIncomingHtml) {
      lastExternalHtmlRef.current = safeIncomingHtml;
      return;
    }
    const hadFocus = document.activeElement === el;
    el.innerHTML = safeIncomingHtml || '';
    lastExternalHtmlRef.current = safeIncomingHtml;
    if (hadFocus) {
      // Gently place caret at end if remote update replaced content
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      } catch {}
    }
  }, [safeIncomingHtml]);

  const measureAndEmitCursor = useCallback(
    (force = false) => {
      if (!onCursorReport) return;
      const now = Date.now();
      if (!force && now - lastCursorEmitRef.current < 55) return;

      const el = editorRef.current;
      const surface = surfaceRef.current;
      if (!el || !surface) return;

      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.startContainer)) return;

      const surfaceRect = surface.getBoundingClientRect();
      let x = 0;
      let y = 0;
      let h = 20;

      const endRange = range.cloneRange();
      endRange.collapse(false);
      const rect = endRange.getBoundingClientRect();
      if (rect && (rect.height > 0 || rect.top !== 0 || rect.left !== 0)) {
        x = Math.max(0, Math.round(rect.left - surfaceRect.left));
        y = Math.max(0, Math.round(rect.top - surfaceRect.top));
        h = Math.max(16, Math.min(48, Math.round(rect.height || 20)));
      } else {
        // Empty paragraph fallback via client rects
        const rects = endRange.getClientRects();
        if (rects.length > 0) {
          x = Math.max(0, Math.round(rects[0].left - surfaceRect.left));
          y = Math.max(0, Math.round(rects[0].top - surfaceRect.top));
          h = Math.max(16, Math.min(48, Math.round(rects[0].height || 20)));
        } else {
          return;
        }
      }

      // Compute selection highlight rectangles (capped to 12 rects for tiny payload)
      let selectionRects: Array<{ x: number; y: number; w: number; h: number }> | undefined;
      if (!range.collapsed) {
        const rawRects = Array.from(range.getClientRects()).slice(0, 12);
        const mapped = rawRects
          .filter((r) => r.width > 1 && r.height > 1)
          .map((r) => ({
            x: Math.round(r.left - surfaceRect.left),
            y: Math.round(r.top - surfaceRect.top),
            w: Math.round(r.width),
            h: Math.round(r.height),
          }));
        if (mapped.length > 0) selectionRects = mapped;
      }

      // Estimate approximate line/col
      const approxLine = Math.max(1, Math.floor(y / 24) + 1);
      const approxCol = Math.max(1, Math.floor(x / 8) + 1);

      lastCursorEmitRef.current = now;
      onCursorReport({
        line: approxLine,
        col: approxCol,
        x,
        y,
        h,
        isTyping: isTypingRef.current,
        selectionRects,
      });
    },
    [onCursorReport]
  );

  const syncToolbarState = useCallback(() => {
    try {
      setActiveFormats({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        strike: document.queryCommandState('strikeThrough'),
        ul: document.queryCommandState('insertUnorderedList'),
        ol: document.queryCommandState('insertOrderedList'),
        align: document.queryCommandState('justifyCenter')
          ? 'center'
          : document.queryCommandState('justifyRight')
            ? 'right'
            : document.queryCommandState('justifyFull')
              ? 'justify'
              : 'left',
      });
    } catch {}
  }, []);

  const emitHtmlChange = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const clean = sanitizeRichDocumentHtml(el.innerHTML);
    lastExternalHtmlRef.current = clean;
    onChangeHtml(clean);
  }, [onChangeHtml]);

  const exec = useCallback(
    (cmd: string, value?: string) => {
      if (readOnly) return;
      editorRef.current?.focus();
      try {
        document.execCommand(cmd, false, value);
      } catch {}
      syncToolbarState();
      emitHtmlChange();
      measureAndEmitCursor(true);
    },
    [readOnly, syncToolbarState, emitHtmlChange, measureAndEmitCursor]
  );

  const handleInput = useCallback(() => {
    isTypingRef.current = true;
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      isTypingRef.current = false;
      measureAndEmitCursor(true);
    }, 1200);
    emitHtmlChange();
    syncToolbarState();
    measureAndEmitCursor(false);
  }, [emitHtmlChange, syncToolbarState, measureAndEmitCursor]);

  const openLinkDialog = () => {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
    setLinkDraft('https://');
    setIsLinkPromptOpen(true);
  };

  const applyLink = () => {
    const trimmed = linkDraft.trim();
    if (!trimmed || !/^(https?:\/\/|mailto:)/i.test(trimmed)) {
      setIsLinkPromptOpen(false);
      return;
    }
    editorRef.current?.focus();
    if (savedRangeRef.current) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(savedRangeRef.current);
    }
    exec('createLink', trimmed);
    setIsLinkPromptOpen(false);
  };

  const insertTable = () => {
    const tableHtml =
      '<table style="border-collapse:collapse;width:100%;margin:12px 0"><tbody>' +
      '<tr><th style="border:1px solid #e2e8f0;padding:8px;background:#f8fafc;text-align:left">Column 1</th><th style="border:1px solid #e2e8f0;padding:8px;background:#f8fafc;text-align:left">Column 2</th><th style="border:1px solid #e2e8f0;padding:8px;background:#f8fafc;text-align:left">Column 3</th></tr>' +
      '<tr><td style="border:1px solid #e2e8f0;padding:8px"></td><td style="border:1px solid #e2e8f0;padding:8px"></td><td style="border:1px solid #e2e8f0;padding:8px"></td></tr>' +
      '<tr><td style="border:1px solid #e2e8f0;padding:8px"></td><td style="border:1px solid #e2e8f0;padding:8px"></td><td style="border:1px solid #e2e8f0;padding:8px"></td></tr>' +
      '</tbody></table><p><br></p>';
    exec('insertHTML', tableHtml);
  };

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, []);

  const isEmpty = !html || html.replace(/<[^>]*>/g, '').trim() === '';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#FBFBFA] overflow-hidden relative">
      {/* Clean Google-Docs-style Formatting Toolbar */}
      {!readOnly && (
        <div className="px-3 py-1.5 bg-white border-b border-neutral-200/70 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0 relative z-20">
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('undo'); }}
            title="Undo"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('redo'); }}
            title="Redo"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <Redo2 size={14} />
          </button>

          <div className="w-px h-4 bg-neutral-200 mx-1 shrink-0" />

          {/* Heading / Block style */}
          <select
            aria-label="Text style"
            defaultValue="P"
            onChange={(e) => {
              exec('formatBlock', e.target.value);
              e.currentTarget.blur();
            }}
            className="h-7 px-2 rounded-lg border border-neutral-200/80 bg-white text-[12px] text-slate-700 outline-none focus:border-emerald-700/50 cursor-pointer shrink-0"
          >
            <option value="P">Normal</option>
            <option value="H1">Heading 1</option>
            <option value="H2">Heading 2</option>
            <option value="H3">Heading 3</option>
            <option value="BLOCKQUOTE">Quote</option>
          </select>

          {/* Font family */}
          <select
            aria-label="Font family"
            defaultValue={FONT_OPTIONS[0].value}
            onChange={(e) => {
              exec('fontName', e.target.value);
              e.currentTarget.blur();
            }}
            className="h-7 px-2 rounded-lg border border-neutral-200/80 bg-white text-[12px] text-slate-700 outline-none focus:border-emerald-700/50 cursor-pointer shrink-0 max-w-[100px]"
          >
            {FONT_OPTIONS.map((f) => (
              <option key={f.label} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>

          {/* Font size */}
          <select
            aria-label="Font size"
            defaultValue="3"
            onChange={(e) => {
              exec('fontSize', e.target.value);
              e.currentTarget.blur();
            }}
            className="h-7 px-1.5 rounded-lg border border-neutral-200/80 bg-white text-[12px] text-slate-700 outline-none focus:border-emerald-700/50 cursor-pointer shrink-0 tabular-nums"
          >
            {SIZE_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}px
              </option>
            ))}
          </select>

          <div className="w-px h-4 bg-neutral-200 mx-1 shrink-0" />

          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('bold'); }}
            title="Bold"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0 transition-colors',
              activeFormats.bold ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
            )}
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('italic'); }}
            title="Italic"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0 transition-colors',
              activeFormats.italic ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
            )}
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('underline'); }}
            title="Underline"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0 transition-colors',
              activeFormats.underline ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
            )}
          >
            <Underline size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('strikeThrough'); }}
            title="Strikethrough"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0 transition-colors',
              activeFormats.strike ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-stone-100 hover:text-slate-900'
            )}
          >
            <Strikethrough size={14} />
          </button>

          {/* Text Color */}
          <div className="relative shrink-0">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setOpenColorMenu((prev) => (prev === 'text' ? null : 'text'));
              }}
              title="Text color"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 hover:text-slate-900 cursor-pointer"
            >
              <Palette size={14} />
            </button>
            {openColorMenu === 'text' && (
              <div className="fixed sm:absolute top-auto sm:top-full mt-1 left-0 z-50 bg-white border border-neutral-200 rounded-xl shadow-lg p-2 flex items-center gap-1.5">
                {TEXT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      exec('foreColor', hex);
                      setOpenColorMenu(null);
                    }}
                    className="w-5 h-5 rounded-full border border-neutral-200 cursor-pointer"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Highlight Color */}
          <div className="relative shrink-0">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setOpenColorMenu((prev) => (prev === 'highlight' ? null : 'highlight'));
              }}
              title="Highlight color"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 hover:text-slate-900 cursor-pointer"
            >
              <Highlighter size={14} />
            </button>
            {openColorMenu === 'highlight' && (
              <div className="fixed sm:absolute top-auto sm:top-full mt-1 left-0 z-50 bg-white border border-neutral-200 rounded-xl shadow-lg p-2 flex items-center gap-1.5">
                {HIGHLIGHT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      exec('hiliteColor', hex);
                      setOpenColorMenu(null);
                    }}
                    className="w-5 h-5 rounded-full border border-neutral-200 cursor-pointer"
                    style={{ backgroundColor: hex === 'transparent' ? '#ffffff' : hex }}
                    title={hex === 'transparent' ? 'No highlight' : hex}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="w-px h-4 bg-neutral-200 mx-1 shrink-0" />

          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('justifyLeft'); }}
            title="Align left"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0',
              activeFormats.align === 'left' ? 'bg-stone-200/70 text-slate-900' : 'text-slate-600 hover:bg-stone-100'
            )}
          >
            <AlignLeft size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('justifyCenter'); }}
            title="Align center"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0',
              activeFormats.align === 'center' ? 'bg-stone-200/70 text-slate-900' : 'text-slate-600 hover:bg-stone-100'
            )}
          >
            <AlignCenter size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('justifyRight'); }}
            title="Align right"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0',
              activeFormats.align === 'right' ? 'bg-stone-200/70 text-slate-900' : 'text-slate-600 hover:bg-stone-100'
            )}
          >
            <AlignRight size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('justifyFull'); }}
            title="Justify"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0',
              activeFormats.align === 'justify' ? 'bg-stone-200/70 text-slate-900' : 'text-slate-600 hover:bg-stone-100'
            )}
          >
            <AlignJustify size={14} />
          </button>

          <div className="w-px h-4 bg-neutral-200 mx-1 shrink-0" />

          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('insertUnorderedList'); }}
            title="Bullet list"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0',
              activeFormats.ul ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-stone-100'
            )}
          >
            <List size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('insertOrderedList'); }}
            title="Numbered list"
            className={cn(
              'w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0',
              activeFormats.ol ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600 hover:bg-stone-100'
            )}
          >
            <ListOrdered size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('formatBlock', 'BLOCKQUOTE'); }}
            title="Quote"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 cursor-pointer shrink-0"
          >
            <Quote size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); openLinkDialog(); }}
            title="Insert link"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 cursor-pointer shrink-0"
          >
            <Link2 size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); insertTable(); }}
            title="Insert table"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 cursor-pointer shrink-0"
          >
            <Table2 size={14} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => { e.preventDefault(); exec('removeFormat'); }}
            title="Clear formatting"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:bg-stone-100 cursor-pointer shrink-0"
          >
            <RemoveFormatting size={14} />
          </button>
        </div>
      )}

      {/* Inline Link Input Bar */}
      {isLinkPromptOpen && (
        <div className="px-3 py-2 bg-stone-50 border-b border-neutral-200 flex items-center gap-2 shrink-0">
          <input
            type="url"
            value={linkDraft}
            onChange={(e) => setLinkDraft(e.target.value)}
            placeholder="https://example.com"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              } else if (e.key === 'Escape') {
                setIsLinkPromptOpen(false);
              }
            }}
            className="flex-1 px-3 py-1.5 bg-white border border-neutral-200 rounded-xl text-xs text-slate-900 outline-none focus:border-emerald-700/50"
          />
          <button
            type="button"
            onClick={applyLink}
            className="px-3 py-1.5 bg-slate-900 text-white rounded-xl text-xs font-medium cursor-pointer whitespace-nowrap"
          >
            Apply
          </button>
          <button
            type="button"
            onClick={() => setIsLinkPromptOpen(false)}
            className="px-2.5 py-1.5 text-slate-600 hover:bg-stone-200 rounded-xl text-xs cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Paginated Google-Docs-Style Writing Surface + Live Remote Cursors */}
      <div
        className={cn(
          'flex-1 min-h-0 overflow-y-auto',
          compact ? 'px-4 py-5' : 'px-4 sm:px-10 py-6 sm:py-10'
        )}
        onClick={() => {
          setOpenColorMenu(null);
          editorRef.current?.focus();
        }}
      >
        <div
          ref={surfaceRef}
          className={cn(
            'relative mx-auto bg-white border border-neutral-200/70 rounded-2xl min-h-[520px]',
            compact ? 'max-w-full p-5 sm:p-7' : 'max-w-3xl p-7 sm:p-12'
          )}
        >
          {isEmpty && (
            <div className="pointer-events-none select-none absolute top-7 sm:top-12 left-7 sm:left-12 text-sm text-slate-400">
              {placeholder}
            </div>
          )}

          <div
            ref={editorRef}
            contentEditable={!readOnly}
            suppressContentEditableWarning
            onInput={handleInput}
            onKeyUp={() => {
              syncToolbarState();
              measureAndEmitCursor(false);
            }}
            onMouseUp={() => {
              syncToolbarState();
              measureAndEmitCursor(true);
            }}
            onPaste={(e) => {
              // Sanitize pasted rich HTML so Word/Google Docs bold/italic/headings/tables come through cleanly & safely
              const pastedHtml = e.clipboardData?.getData('text/html');
              if (pastedHtml) {
                e.preventDefault();
                const clean = sanitizeRichDocumentHtml(pastedHtml);
                if (clean) {
                  exec('insertHTML', clean);
                }
              }
            }}
            className="outline-none min-h-[440px] text-[15px] leading-relaxed text-slate-800 select-text [&_h1]:text-3xl [&_h1]:font-semibold [&_h1]:text-slate-900 [&_h1]:mb-3 [&_h1]:mt-4 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-slate-900 [&_h2]:mb-2 [&_h2]:mt-5 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-slate-900 [&_h3]:mb-2 [&_h3]:mt-4 [&_p]:mb-2.5 [&_blockquote]:border-l-2 [&_blockquote]:border-emerald-700/40 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-slate-600 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_a]:text-emerald-700 [&_a]:underline [&_table]:w-full [&_table]:border-collapse [&_table]:my-3 [&_td]:border [&_td]:border-neutral-200 [&_td]:px-2.5 [&_td]:py-1.5 [&_th]:border [&_th]:border-neutral-200 [&_th]:bg-stone-50 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:font-semibold"
          />

          {/* Live Google-Docs-Style Remote Carets & Selection Highlights */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl z-10">
            {remoteCursors.map((cursor) => (
              <React.Fragment key={cursor.senderId}>
                {cursor.selectionRects?.map((sr, idx) => (
                  <div
                    key={`${cursor.senderId}-sel-${idx}`}
                    style={{
                      left: sr.x,
                      top: sr.y,
                      width: sr.w,
                      height: sr.h,
                      backgroundColor: cursor.color || '#059669',
                      opacity: 0.16,
                    }}
                    className="absolute rounded-[2px]"
                  />
                ))}
                {typeof cursor.x === 'number' && typeof cursor.y === 'number' && (
                  <motion.div
                    initial={false}
                    animate={{ left: cursor.x, top: cursor.y }}
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute flex flex-col items-start"
                  >
                    <div
                      style={{ backgroundColor: cursor.color || '#059669' }}
                      className="px-1.5 py-0.5 rounded-md rounded-bl-none text-white text-[10px] font-medium whitespace-nowrap -translate-y-full leading-none shadow-xs"
                    >
                      {cursor.name}
                      {cursor.isTyping ? ' · typing' : ''}
                    </div>
                    <div
                      style={{
                        backgroundColor: cursor.color || '#059669',
                        height: cursor.h || 20,
                      }}
                      className="w-[2px] rounded-full"
                    />
                  </motion.div>
                )}
              </React.Fragment>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
