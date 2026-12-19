import dns from 'dns/promises';
import net from 'net';

export interface LinkPreviewData {
  url: string;
  finalUrl: string;
  domain: string;
  title: string;
  description: string;
  image: string;
  siteName: string;
  favicon: string;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 4000;

const previewCache = new Map<string, { expiresAt: number; data: LinkPreviewData | null }>();

function setCache(key: string, data: LinkPreviewData | null): void {
  if (previewCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey) previewCache.delete(oldestKey);
  }
  previewCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data });
}

function getCache(key: string): { hit: boolean; data: LinkPreviewData | null } {
  const entry = previewCache.get(key);
  if (!entry) return { hit: false, data: null };
  if (Date.now() > entry.expiresAt) {
    previewCache.delete(key);
    return { hit: false, data: null };
  }
  return { hit: true, data: entry.data };
}

function isPrivateOrReservedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(lower.slice(7));
    }
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
    if (lower.startsWith('fe80') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
      return true; // link-local
    }
    if (lower.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.arpa')
  ) {
    return true;
  }
  if (net.isIP(lower)) {
    return isPrivateOrReservedIp(lower);
  }
  return false;
}

async function validatePublicUrl(rawUrl: string): Promise<URL | null> {
  if (!rawUrl || rawUrl.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) return null;

  if (net.isIP(host)) {
    return isPrivateOrReservedIp(host) ? null : parsed;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) return null;
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return null;
      }
    }
  } catch {
    return null;
  }
  return parsed;
}

function resolveSafeHttpUrl(candidate: string, baseUrl: string): string {
  const raw = (candidate || '').trim();
  if (!raw) return '';
  try {
    const resolved = new URL(raw, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return '';
    if (resolved.username || resolved.password) return '';
    const host = resolved.hostname.replace(/^\[|\]$/g, '');
    if (isBlockedHostname(host)) return '';
    return resolved.href.slice(0, 1500);
  } catch {
    return '';
  }
}

function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code >= 32 && code <= 1114111 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 1114111 ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaTags(html: string): Record<string, string> {
  const meta: Record<string, string> = {};
  const metaRegex = /<meta\s+([^>]*?)>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = match[1];
    const keyMatch = attrs.match(/(?:property|name|itemprop)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const valMatch = attrs.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? keyMatch?.[3] ?? '').trim().toLowerCase();
    const val = decodeHtmlEntities(valMatch?.[1] ?? valMatch?.[2] ?? valMatch?.[3] ?? '');
    if (key && val && !meta[key]) {
      meta[key] = val;
    }
  }
  return meta;
}

function extractTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeHtmlEntities(m[1]).slice(0, 180) : '';
}

function extractFavicon(html: string, baseUrl: string): string {
  const linkRegex = /<link\s+([^>]*?)>/gi;
  let match: RegExpExecArray | null;
  let fallback = '';
  while ((match = linkRegex.exec(html)) !== null) {
    const attrs = match[1];
    const relMatch = attrs.match(/rel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const hrefMatch = attrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? '').toLowerCase();
    const href = decodeHtmlEntities(hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? '');
    if (!href) continue;
    if (rel.includes('apple-touch-icon')) {
      const safe = resolveSafeHttpUrl(href, baseUrl);
      if (safe) return safe;
    }
    if (rel.includes('icon') && !fallback) {
      fallback = resolveSafeHttpUrl(href, baseUrl);
    }
  }
  if (fallback) return fallback;
  try {
    const u = new URL(baseUrl);
    return `${u.origin}/favicon.ico`;
  } catch {
    return '';
  }
}

async function readHeadHtml(resp: Response): Promise<string> {
  const body = resp.body;
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let html = '';
  try {
    while (totalBytes < MAX_HTML_BYTES) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      totalBytes += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) {
        break;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {}
  }
  return html;
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreviewData | null> {
  const initialUrl = await validatePublicUrl(rawUrl.trim());
  if (!initialUrl) return null;

  const cacheKey = initialUrl.href;
  const cached = getCache(cacheKey);
  if (cached.hit) return cached.data;

  try {
    let currentUrl = initialUrl;
    let resp: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const candidate = await fetch(currentUrl.href, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; KomuForumLinkPreview/1.0; +https://komu-forum.vercel.app)',
          Accept: 'text/html,application/xhtml+xml,image/*;q=0.8,*/*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.8',
        },
      });

      if (candidate.status >= 300 && candidate.status < 400) {
        const location = candidate.headers.get('location');
        try {
          await candidate.body?.cancel();
        } catch {}
        if (!location || hop === MAX_REDIRECTS) {
          setCache(cacheKey, null);
          return null;
        }
        const nextUrlRaw = new URL(location, currentUrl.href).href;
        const validatedNext = await validatePublicUrl(nextUrlRaw);
        if (!validatedNext) {
          setCache(cacheKey, null);
          return null;
        }
        currentUrl = validatedNext;
        continue;
      }

      resp = candidate;
      break;
    }

    if (!resp || !resp.ok) {
      setCache(cacheKey, null);
      return null;
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const domain = currentUrl.hostname.replace(/^www\./i, '');

    if (contentType.startsWith('image/')) {
      try {
        await resp.body?.cancel();
      } catch {}
      const imgData: LinkPreviewData = {
        url: initialUrl.href,
        finalUrl: currentUrl.href,
        domain,
        title: domain,
        description: '',
        image: currentUrl.href,
        siteName: domain,
        favicon: `${currentUrl.origin}/favicon.ico`,
      };
      setCache(cacheKey, imgData);
      return imgData;
    }

    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      try {
        await resp.body?.cancel();
      } catch {}
      const basic: LinkPreviewData = {
        url: initialUrl.href,
        finalUrl: currentUrl.href,
        domain,
        title: decodeURIComponent(currentUrl.pathname.split('/').filter(Boolean).pop() || domain).slice(0, 120),
        description: '',
        image: '',
        siteName: domain,
        favicon: `${currentUrl.origin}/favicon.ico`,
      };
      setCache(cacheKey, basic);
      return basic;
    }

    const html = await readHeadHtml(resp);
    const meta = extractMetaTags(html);

    const rawTitle =
      meta['og:title'] ||
      meta['twitter:title'] ||
      extractTitle(html) ||
      domain;
    const rawDesc =
      meta['og:description'] ||
      meta['twitter:description'] ||
      meta['description'] ||
      '';
    const rawImage =
      meta['og:image:secure_url'] ||
      meta['og:image'] ||
      meta['twitter:image:src'] ||
      meta['twitter:image'] ||
      meta['image'] ||
      '';
    const siteName = (meta['og:site_name'] || domain).slice(0, 80);
    const safeImage = resolveSafeHttpUrl(rawImage, currentUrl.href);
    const safeFavicon = extractFavicon(html, currentUrl.href);

    const result: LinkPreviewData = {
      url: initialUrl.href,
      finalUrl: currentUrl.href,
      domain,
      title: rawTitle.slice(0, 180),
      description: rawDesc.slice(0, 260),
      image: safeImage,
      siteName,
      favicon: safeFavicon,
    };

    setCache(cacheKey, result);
    return result;
  } catch {
    setCache(cacheKey, null);
    return null;
  }
}

export async function handleLinkPreviewRequest(req: any, res: any): Promise<void> {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawParam = req.query?.url;
  const targetUrl = Array.isArray(rawParam) ? String(rawParam[0] || '') : String(rawParam || '');
  if (!targetUrl.trim()) {
    res.status(400).json({ error: 'Missing url parameter' });
    return;
  }

  const preview = await fetchLinkPreview(targetUrl);
  if (!preview) {
    res.setHeader('Cache-Control', 'public, max-age=180');
    res.status(200).json({ ok: false, preview: null });
    return;
  }

  res.setHeader('Cache-Control', 'public, max-age=900');
  res.status(200).json({ ok: true, preview });
}
