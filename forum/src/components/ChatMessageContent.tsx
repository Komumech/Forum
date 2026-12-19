import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Globe } from 'lucide-react';
import { cn } from '../lib/utils';

interface LinkPreviewMeta {
  url: string;
  finalUrl: string;
  domain: string;
  title: string;
  description: string;
  image: string;
  siteName: string;
  favicon: string;
}

const clientPreviewCache = new Map<string, LinkPreviewMeta | null>();
const inflightRequests = new Map<string, Promise<LinkPreviewMeta | null>>();

const URL_REGEX = /(?:https?:\/\/|www\.)[^\s<>()"']+/gi;
const DIRECT_IMAGE_REGEX = /\.(png|jpe?g|webp|gif|avif|bmp)(?:[?#].*)?$/i;

function normalizeHref(raw: string): string {
  const cleaned = raw.replace(/[.,;:!?)\]}]+$/g, '');
  const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.href;
  } catch {
    return '';
  }
}

function getYouTubeThumbnail(href: string): { thumb: string; videoId: string } | null {
  try {
    const u = new URL(href);
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    let id = '';
    if (host === 'youtu.be') {
      id = u.pathname.replace(/^\//, '').split('/')[0];
    } else if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2] || '';
      else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] || '';
    }
    if (id && /^[a-zA-Z0-9_-]{8,15}$/.test(id)) {
      return { videoId: id, thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
    }
  } catch {}
  return null;
}

async function loadLinkPreview(href: string): Promise<LinkPreviewMeta | null> {
  if (clientPreviewCache.has(href)) {
    return clientPreviewCache.get(href) ?? null;
  }
  const existing = inflightRequests.get(href);
  if (existing) return existing;

  const promise = fetch(`/api/link-preview?url=${encodeURIComponent(href)}`)
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      const preview = (data?.preview as LinkPreviewMeta | null) || null;
      return preview;
    })
    .catch(() => null)
    .then((result) => {
      if (!result) {
        const yt = getYouTubeThumbnail(href);
        if (yt) {
          const fallback: LinkPreviewMeta = {
            url: href,
            finalUrl: href,
            domain: 'youtube.com',
            title: 'YouTube Video',
            description: '',
            image: yt.thumb,
            siteName: 'YouTube',
            favicon: 'https://www.youtube.com/favicon.ico',
          };
          clientPreviewCache.set(href, fallback);
          return fallback;
        }
      }
      clientPreviewCache.set(href, result);
      return result;
    })
    .finally(() => {
      inflightRequests.delete(href);
    });

  inflightRequests.set(href, promise);
  return promise;
}

function ChatLinkPreviewCard({
  href,
  isDark,
}: {
  href: string;
  isDark: boolean;
}) {
  const [preview, setPreview] = useState<LinkPreviewMeta | null | undefined>(() =>
    clientPreviewCache.has(href) ? clientPreviewCache.get(href) : undefined
  );
  const [imgFailed, setImgFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);

  const isDirectImage = useMemo(() => DIRECT_IMAGE_REGEX.test(href), [href]);

  useEffect(() => {
    if (isDirectImage) return;
    let active = true;
    void loadLinkPreview(href).then((res) => {
      if (active) setPreview(res);
    });
    return () => {
      active = false;
    };
  }, [href, isDirectImage]);

  if (isDirectImage) {
    if (imgFailed) return null;
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          'mt-2 block overflow-hidden rounded-xl border max-w-[280px] transition-opacity hover:opacity-95',
          isDark ? 'border-white/10 bg-black/20' : 'border-neutral-200/80 bg-white'
        )}
      >
        <img
          src={href}
          alt="Shared image"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="block w-full max-h-52 object-cover"
        />
      </a>
    );
  }

  if (preview === undefined) {
    let host = '';
    try {
      host = new URL(href).hostname.replace(/^www\./i, '');
    } catch {}
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          'mt-2 flex items-center gap-2 rounded-xl border px-3 py-2 max-w-[290px] text-[11px] transition-colors',
          isDark
            ? 'border-white/10 bg-white/[0.04] text-white/65 hover:bg-white/[0.08]'
            : 'border-neutral-200/70 bg-white text-slate-500 hover:border-slate-300'
        )}
      >
        <Globe size={12} className="shrink-0 opacity-70" />
        <span className="truncate">{host || href}</span>
      </a>
    );
  }

  if (!preview) return null;

  const showBanner = Boolean(preview.image) && !imgFailed;

  return (
    <a
      href={preview.finalUrl || href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'mt-2 block overflow-hidden rounded-xl border w-full max-w-[316px] transition-colors group',
        isDark
          ? 'border-white/12 bg-white/[0.05] hover:bg-white/[0.09]'
          : 'border-neutral-200/80 bg-white hover:border-slate-300'
      )}
    >
      {showBanner && (
        <div className={cn('w-full aspect-[16/9] overflow-hidden', isDark ? 'bg-black/30' : 'bg-stone-100')}>
          <img
            src={preview.image}
            alt={preview.title || preview.domain}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        </div>
      )}
      <div className="px-3 py-2 space-y-1">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            {preview.favicon && !faviconFailed ? (
              <img
                src={preview.favicon}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setFaviconFailed(true)}
                className="w-3.5 h-3.5 rounded-[3px] shrink-0 object-contain"
              />
            ) : (
              <Globe size={11} className={cn('shrink-0', isDark ? 'text-white/45' : 'text-slate-400')} />
            )}
            <span
              className={cn(
                'text-[10px] font-medium truncate',
                isDark ? 'text-white/55' : 'text-slate-500'
              )}
            >
              {preview.siteName || preview.domain}
            </span>
          </div>
          <ExternalLink
            size={10}
            className={cn('shrink-0 opacity-0 group-hover:opacity-70 transition-opacity', isDark ? 'text-white' : 'text-slate-600')}
          />
        </div>
        {preview.title && (
          <p
            className={cn(
              'text-[12px] font-medium leading-snug line-clamp-2',
              isDark ? 'text-white/95' : 'text-slate-900'
            )}
          >
            {preview.title}
          </p>
        )}
        {preview.description && (
          <p
            className={cn(
              'text-[11px] leading-snug line-clamp-2',
              isDark ? 'text-white/60' : 'text-slate-500'
            )}
          >
            {preview.description}
          </p>
        )}
      </div>
    </a>
  );
}

export function CopyMessageButton({
  text,
  isDark,
}: {
  text: string;
  isDark: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {}

    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {}
    }

    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      title={copied ? 'Copied' : 'Copy message'}
      aria-label={copied ? 'Copied' : 'Copy message'}
      className={cn(
        'inline-flex items-center justify-center w-6 h-6 rounded-lg transition-colors cursor-pointer shrink-0',
        isDark
          ? copied
            ? 'text-emerald-300 bg-emerald-500/15'
            : 'text-white/40 hover:text-white/90 hover:bg-white/10'
          : copied
            ? 'text-emerald-700 bg-emerald-50'
            : 'text-slate-400 hover:text-slate-800 hover:bg-stone-200/70'
      )}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

export default function ChatMessageContent({
  text,
  isDark,
}: {
  text: string;
  isDark: boolean;
}) {
  const { segments, uniqueUrls } = useMemo(() => {
    const parts: Array<{ type: 'text' | 'link'; value: string; href?: string }> = [];
    const urls: string[] = [];
    const seen = new Set<string>();

    let lastIndex = 0;
    const regex = new RegExp(URL_REGEX.source, 'gi');
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push({ type: 'text', value: text.slice(lastIndex, match.index) });
      }
      const raw = match[0];
      const cleaned = raw.replace(/[.,;:!?)\]}]+$/g, '');
      const trailing = raw.slice(cleaned.length);
      const href = normalizeHref(cleaned);

      if (href) {
        parts.push({ type: 'link', value: cleaned, href });
        if (!seen.has(href) && urls.length < 2) {
          seen.add(href);
          urls.push(href);
        }
      } else {
        parts.push({ type: 'text', value: cleaned });
      }
      if (trailing) {
        parts.push({ type: 'text', value: trailing });
      }
      lastIndex = match.index + raw.length;
    }

    if (lastIndex < text.length) {
      parts.push({ type: 'text', value: text.slice(lastIndex) });
    }

    return { segments: parts, uniqueUrls: urls };
  }, [text]);

  return (
    <div className="select-text cursor-text">
      <p
        className={cn(
          'text-[13px] px-3.5 py-2.5 rounded-2xl rounded-tl-sm inline-block max-w-full leading-relaxed whitespace-pre-wrap break-words select-text cursor-text border',
          isDark
            ? 'text-white/95 bg-white/[0.07] border-white/[0.06]'
            : 'text-slate-800 bg-stone-100/85 border-neutral-200/50'
        )}
      >
        {segments.map((seg, i) =>
          seg.type === 'link' && seg.href ? (
            <a
              key={i}
              href={seg.href}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                'underline underline-offset-2 break-all transition-opacity hover:opacity-80',
                isDark ? 'text-emerald-300' : 'text-emerald-800'
              )}
            >
              {seg.value}
            </a>
          ) : (
            <React.Fragment key={i}>{seg.value}</React.Fragment>
          )
        )}
      </p>

      {uniqueUrls.length > 0 && (
        <div className="space-y-1.5">
          {uniqueUrls.map((href) => (
            <ChatLinkPreviewCard key={href} href={href} isDark={isDark} />
          ))}
        </div>
      )}
    </div>
  );
}
