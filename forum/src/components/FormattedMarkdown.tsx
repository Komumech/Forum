import React from 'react';
import { cn } from '../lib/utils';

interface FormattedMarkdownProps {
  content: string;
  theme?: 'light' | 'dark';
  className?: string;
  compact?: boolean;
}

/**
 * Strips common Markdown syntax so card/list previews read like clean prose
 * instead of raw `#`, `**`, or backtick characters.
 */
export function stripMarkdownForPreview(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/(^|\s)\*(?!\s)([^*]+?)\*(?=\s|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s*\[[xX ]\]\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderInlineMarkdown(text: string, isDark: boolean): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Match **bold**, `code`, or *italic*
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong
          key={`b-${keyIdx++}`}
          className={cn('font-semibold', isDark ? 'text-white' : 'text-slate-900')}
        >
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`c-${keyIdx++}`}
          className={cn(
            'px-1.5 py-0.5 rounded text-[0.9em] font-mono',
            isDark ? 'bg-white/10 text-slate-200' : 'bg-stone-100 text-slate-800'
          )}
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`i-${keyIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.length > 0 ? nodes : [text];
}

export default function FormattedMarkdown({
  content,
  theme = 'light',
  className,
  compact = false,
}: FormattedMarkdownProps) {
  const isDark = theme === 'dark';
  const rawLines = String(content || '').replace(/\r\n/g, '\n').split('\n');

  const elements: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  const isMetadataLine = (line: string): { label: string; value: string } | null => {
    const trimmed = line.trim();
    // Matches `**Date**: ...` or `**Date:** ...` or `Date: ...` when short key
    const boldKv = trimmed.match(/^\*\*([^*:]{2,28}):?\*\*:?\s*(.+)$/);
    if (boldKv) {
      return { label: boldKv[1].trim(), value: boldKv[2].trim() };
    }
    return null;
  };

  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      elements.push(
        <hr
          key={`hr-${blockKey++}`}
          className={cn('my-3 border-t', isDark ? 'border-white/10' : 'border-neutral-200/70')}
        />
      );
      i++;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const headingText = hMatch[2].replace(/\*\*(.*?)\*\*/g, '$1').trim();
      if (level === 1) {
        elements.push(
          <h2
            key={`h1-${blockKey++}`}
            className={cn(
              'font-serif font-semibold tracking-tight leading-snug',
              compact ? 'text-[17px]' : 'text-[19px] sm:text-[21px]',
              elements.length > 0 && 'mt-4',
              isDark ? 'text-white' : 'text-slate-900'
            )}
          >
            {headingText}
          </h2>
        );
      } else if (level === 2) {
        elements.push(
          <h3
            key={`h2-${blockKey++}`}
            className={cn(
              'font-semibold tracking-tight leading-snug pt-2',
              compact ? 'text-[13px]' : 'text-[14px] sm:text-[15px]',
              elements.length > 0 && (compact ? 'mt-2.5' : 'mt-3.5'),
              isDark ? 'text-slate-100 border-b border-white/10 pb-1.5' : 'text-slate-900 border-b border-neutral-200/70 pb-1.5'
            )}
          >
            {headingText}
          </h3>
        );
      } else {
        elements.push(
          <h4
            key={`h3-${blockKey++}`}
            className={cn(
              'font-semibold uppercase tracking-wider text-[11px] pt-1',
              elements.length > 0 && 'mt-2.5',
              isDark ? 'text-slate-300' : 'text-slate-500'
            )}
          >
            {headingText}
          </h4>
        );
      }
      i++;
      continue;
    }

    // Group consecutive metadata key-value lines (e.g. **Date**: ..., **Attendees**: ..., **Room**: ...)
    const firstMeta = isMetadataLine(trimmed);
    if (firstMeta) {
      const metaItems: Array<{ label: string; value: string }> = [firstMeta];
      let j = i + 1;
      while (j < rawLines.length) {
        const nextMeta = isMetadataLine(rawLines[j].trim());
        if (!nextMeta) break;
        metaItems.push(nextMeta);
        j++;
      }
      if (metaItems.length >= 1) {
        elements.push(
          <div
            key={`meta-${blockKey++}`}
            className={cn(
              'flex flex-wrap gap-x-5 gap-y-1.5 rounded-xl px-3.5 py-2.5 text-xs',
              isDark ? 'bg-white/[0.04]' : 'bg-stone-50/90'
            )}
          >
            {metaItems.map((m, idx) => (
              <div key={idx} className="flex items-baseline gap-1.5 min-w-0">
                <span className={cn('font-medium shrink-0', isDark ? 'text-slate-400' : 'text-slate-500')}>
                  {m.label}:
                </span>
                <span className={cn('break-words', isDark ? 'text-slate-200' : 'text-slate-800')}>
                  {renderInlineMarkdown(m.value, isDark)}
                </span>
              </div>
            ))}
          </div>
        );
        i = j;
        continue;
      }
    }

    // Checklists (- [ ] or - [x])
    if (/^[-*]\s*\[[xX ]\]\s+/.test(trimmed)) {
      const items: Array<{ done: boolean; text: string }> = [];
      let j = i;
      while (j < rawLines.length) {
        const t = rawLines[j].trim();
        const m = t.match(/^[-*]\s*\[([xX ])\]\s+(.+)$/);
        if (!m) break;
        items.push({ done: m[1].toLowerCase() === 'x', text: m[2] });
        j++;
      }
      elements.push(
        <ul key={`chk-${blockKey++}`} className="space-y-1.5 pl-0.5">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2.5 text-[13px] sm:text-sm leading-relaxed">
              <span
                aria-hidden="true"
                className={cn(
                  'mt-1 w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 text-[9px]',
                  item.done
                    ? isDark
                      ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                      : 'bg-emerald-50 border-emerald-600/40 text-emerald-700'
                    : isDark
                      ? 'border-white/25'
                      : 'border-slate-300'
                )}
              >
                {item.done ? '✓' : ''}
              </span>
              <span
                className={cn(
                  item.done
                    ? isDark
                      ? 'line-through text-slate-400'
                      : 'line-through text-slate-400'
                    : isDark
                      ? 'text-slate-200'
                      : 'text-slate-700'
                )}
              >
                {renderInlineMarkdown(item.text, isDark)}
              </span>
            </li>
          ))}
        </ul>
      );
      i = j;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      let j = i;
      while (j < rawLines.length) {
        const t = rawLines[j].trim();
        const m = t.match(/^[-*•]\s+(.+)$/);
        if (!m || /^[-*]\s*\[[xX ]\]\s+/.test(t)) break;
        items.push(m[1]);
        j++;
      }
      elements.push(
        <ul key={`ul-${blockKey++}`} className="space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li
              key={idx}
              className={cn(
                'flex items-start gap-2.5 leading-relaxed',
                compact ? 'text-[12.5px]' : 'text-[13px] sm:text-sm',
                isDark ? 'text-slate-200' : 'text-slate-700'
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'mt-[0.52em] w-1.5 h-1.5 rounded-full shrink-0',
                  isDark ? 'bg-slate-400' : 'bg-slate-400'
                )}
              />
              <span className="min-w-0 flex-1">{renderInlineMarkdown(item, isDark)}</span>
            </li>
          ))}
        </ul>
      );
      i = j;
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: Array<{ num: string; text: string }> = [];
      let j = i;
      while (j < rawLines.length) {
        const t = rawLines[j].trim();
        const m = t.match(/^(\d+)\.\s+(.+)$/);
        if (!m) break;
        items.push({ num: m[1], text: m[2] });
        j++;
      }
      elements.push(
        <ol key={`ol-${blockKey++}`} className="space-y-1.5 pl-0.5">
          {items.map((item, idx) => (
            <li
              key={idx}
              className={cn(
                'flex items-start gap-2 leading-relaxed',
                compact ? 'text-[12.5px]' : 'text-[13px] sm:text-sm',
                isDark ? 'text-slate-200' : 'text-slate-700'
              )}
            >
              <span
                className={cn(
                  'font-mono text-[11px] mt-[0.2em] w-5 shrink-0 tabular-nums',
                  isDark ? 'text-slate-400' : 'text-slate-500'
                )}
              >
                {item.num}.
              </span>
              <span className="min-w-0 flex-1">{renderInlineMarkdown(item.text, isDark)}</span>
            </li>
          ))}
        </ol>
      );
      i = j;
      continue;
    }

    // Blockquote
    if (/^>\s*/.test(trimmed)) {
      const quoteLines: string[] = [];
      let j = i;
      while (j < rawLines.length && /^>\s*/.test(rawLines[j].trim())) {
        quoteLines.push(rawLines[j].trim().replace(/^>\s*/, ''));
        j++;
      }
      elements.push(
        <blockquote
          key={`bq-${blockKey++}`}
          className={cn(
            'border-l-2 pl-3.5 py-0.5 italic leading-relaxed',
            compact ? 'text-[12.5px]' : 'text-[13px] sm:text-sm',
            isDark ? 'border-white/25 text-slate-300' : 'border-slate-300 text-slate-600'
          )}
        >
          {renderInlineMarkdown(quoteLines.join(' '), isDark)}
        </blockquote>
      );
      i = j;
      continue;
    }

    // Timestamped transcript line e.g. "[10:23:32 AM] Speaker: text" or "10:23 AM · Speaker: text"
    const transcriptMatch = trimmed.match(/^\[([^\]]+)\]\s*([^:]{1,48}):\s*(.+)$/);
    if (transcriptMatch) {
      elements.push(
        <div
          key={`tr-${blockKey++}`}
          className={cn(
            'flex items-baseline gap-2.5 leading-relaxed py-0.5',
            compact ? 'text-[12.5px]' : 'text-[13px] sm:text-sm'
          )}
        >
          <span
            className={cn(
              'text-[11px] font-mono tabular-nums shrink-0',
              isDark ? 'text-slate-500' : 'text-slate-400'
            )}
          >
            {transcriptMatch[1]}
          </span>
          <p className={cn('min-w-0 flex-1', isDark ? 'text-slate-200' : 'text-slate-700')}>
            <span className={cn('font-semibold mr-1.5', isDark ? 'text-white' : 'text-slate-900')}>
              {transcriptMatch[2]}:
            </span>
            {renderInlineMarkdown(transcriptMatch[3], isDark)}
          </p>
        </div>
      );
      i++;
      continue;
    }

    // Regular paragraph (group contiguous plain lines)
    const paraLines: string[] = [trimmed];
    let j = i + 1;
    while (j < rawLines.length) {
      const next = rawLines[j].trim();
      if (
        !next ||
        /^#{1,3}\s+/.test(next) ||
        /^[-*•]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        /^>\s*/.test(next) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
        /^\[([^\]]+)\]\s*([^:]{1,48}):\s*/.test(next) ||
        isMetadataLine(next)
      ) {
        break;
      }
      paraLines.push(next);
      j++;
    }

    elements.push(
      <p
        key={`p-${blockKey++}`}
        className={cn(
          'leading-relaxed',
          compact ? 'text-[12.5px]' : 'text-[13px] sm:text-[14px]',
          isDark ? 'text-slate-200' : 'text-slate-700'
        )}
      >
        {renderInlineMarkdown(paraLines.join(' '), isDark)}
      </p>
    );
    i = j;
  }

  return (
    <div className={cn('space-y-2.5 select-text', className)}>
      {elements}
    </div>
  );
}
