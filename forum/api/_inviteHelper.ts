import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const FIREBASE_PROJECT_ID = 'forum-8f34e';
const FIRESTORE_DB_ID = '(default)';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;

export interface InviteMeetingMeta {
  roomId: string;
  title: string;
  hostName: string;
  description: string;
  coverImage: string;
  startTimeIso: string;
  acceptedCount: number;
}

function readFsString(field: any): string {
  if (!field || typeof field !== 'object') return '';
  if (typeof field.stringValue === 'string') return field.stringValue;
  return '';
}

function readFsTimestamp(field: any): string {
  if (!field || typeof field !== 'object') return '';
  if (typeof field.timestampValue === 'string') return field.timestampValue;
  return '';
}

function readFsArrayCount(field: any): number {
  const vals = field?.arrayValue?.values;
  return Array.isArray(vals) ? vals.length : 0;
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeDocFields(docJson: any, roomId: string): InviteMeetingMeta {
  const f = docJson?.fields || {};
  const acceptedCount = readFsArrayCount(f.acceptedUids) || readFsArrayCount(f.participants);
  const hostName = readFsString(f.hostName) || 'Forum Host';
  const title = readFsString(f.title) || 'Forum Meeting';
  return {
    roomId,
    title,
    hostName,
    description: readFsString(f.description) || '',
    coverImage: readFsString(f.coverImage) || '',
    startTimeIso: readFsTimestamp(f.startTime),
    acceptedCount,
  };
}

export async function fetchMeetingForInvite(roomId: string): Promise<InviteMeetingMeta> {
  const cleanId = decodeURIComponent(String(roomId || '').split('?')[0].trim());
  const fallback: InviteMeetingMeta = {
    roomId: cleanId,
    title: 'Forum Meeting',
    hostName: 'Forum Host',
    description: '',
    coverImage: '',
    startTimeIso: '',
    acceptedCount: 0,
  };
  if (!cleanId) return fallback;

  const [directRes, queryRes, roomRes] = await Promise.allSettled([
    fetch(`${FIRESTORE_BASE}/meetings/${encodeURIComponent(cleanId)}`, {
      signal: AbortSignal.timeout(1800),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(1800),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'meetings' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'roomId' },
              op: 'EQUAL',
              value: { stringValue: cleanId },
            },
          },
          limit: 1,
        },
      }),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}/rooms/${encodeURIComponent(cleanId)}`, {
      signal: AbortSignal.timeout(1800),
    }).then((r) => (r.ok ? r.json() : null)),
  ]);

  if (directRes.status === 'fulfilled' && directRes.value?.fields) {
    return decodeDocFields(directRes.value, cleanId);
  }
  if (queryRes.status === 'fulfilled' && Array.isArray(queryRes.value)) {
    const docMatch = queryRes.value.find((r: any) => r?.document?.fields);
    if (docMatch?.document) {
      return decodeDocFields(docMatch.document, cleanId);
    }
  }
  if (roomRes.status === 'fulfilled' && roomRes.value?.fields) {
    const f = roomRes.value.fields;
    return {
      ...fallback,
      title: readFsString(f.title) || fallback.title,
      hostName: readFsString(f.hostName) || fallback.hostName,
      description: readFsString(f.description) || fallback.description,
      coverImage: readFsString(f.coverImage) || fallback.coverImage,
    };
  }

  return fallback;
}

async function loadRawLogoBuffer(origin: string): Promise<Buffer> {
  const logoCandidates = [
    path.join(process.cwd(), 'public', 'forum-logo.png'),
    path.join(process.cwd(), 'dist', 'forum-logo.png'),
  ];
  for (const p of logoCandidates) {
    try {
      if (fs.existsSync(p)) {
        return fs.readFileSync(p);
      }
    } catch {}
  }

  const fallbackResp = await fetch(`${origin.replace(/\/+$/, '')}/forum-logo.png`, {
    signal: AbortSignal.timeout(3500),
  });
  const arr = await fallbackResp.arrayBuffer();
  return Buffer.from(arr);
}

async function normalizeCoverToOgJpeg(rawBuffer: Buffer): Promise<Buffer | null> {
  try {
    // Baseline 1200x630 JPEG (no progressive flag, crisp cover crop, well under WhatsApp 300KB limit)
    let out = await sharp(rawBuffer)
      .rotate()
      .resize(1200, 630, { fit: 'cover', position: 'centre' })
      .flatten({ background: '#141517' })
      .jpeg({ quality: 82, progressive: false })
      .toBuffer();

    if (out.length > 260_000) {
      out = await sharp(rawBuffer)
        .rotate()
        .resize(1200, 630, { fit: 'cover', position: 'centre' })
        .flatten({ background: '#141517' })
        .jpeg({ quality: 68, progressive: false })
        .toBuffer();
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  }
}

async function renderForumIconCardPng(origin: string): Promise<{ buffer: Buffer; contentType: string; width: number; height: number }> {
  const rawLogo = await loadRawLogoBuffer(origin);
  try {
    const resizedLogo = await sharp(rawLogo)
      .resize(360, 360, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .png()
      .toBuffer();

    const cardPng = await sharp({
      create: {
        width: 512,
        height: 512,
        channels: 4,
        background: { r: 251, g: 251, b: 250, alpha: 1 },
      },
    })
      .composite([{ input: resizedLogo, gravity: 'center' }])
      .png({ compressionLevel: 9 })
      .toBuffer();

    if (cardPng.length > 0) {
      return { buffer: cardPng, contentType: 'image/png', width: 512, height: 512 };
    }
  } catch {}

  return { buffer: rawLogo, contentType: 'image/png', width: 327, height: 327 };
}

export async function resolveInvitePreviewImage(
  roomId: string,
  origin: string
): Promise<{ buffer: Buffer; contentType: string }> {
  const meta = await fetchMeetingForInvite(roomId);
  const coverImage = String(meta.coverImage || '').trim();

  if (coverImage.startsWith('data:image/')) {
    const match = coverImage.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
    if (match) {
      const rawBuf = Buffer.from(match[2], 'base64');
      if (rawBuf.length > 0) {
        const normalized = await normalizeCoverToOgJpeg(rawBuf);
        if (normalized) {
          return { buffer: normalized, contentType: 'image/jpeg' };
        }
        return { buffer: rawBuf, contentType: match[1].toLowerCase() };
      }
    }
  }

  if (/^https?:\/\//i.test(coverImage)) {
    try {
      const r = await fetch(coverImage, {
        signal: AbortSignal.timeout(4500),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KomuForumPreview/1.0)' },
      });
      if (r.ok) {
        const arr = await r.arrayBuffer();
        const rawBuf = Buffer.from(arr);
        const contentType = r.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
        if (rawBuf.length > 0 && contentType.startsWith('image/')) {
          const normalized = await normalizeCoverToOgJpeg(rawBuf);
          if (normalized) {
            return { buffer: normalized, contentType: 'image/jpeg' };
          }
          return { buffer: rawBuf, contentType };
        }
      }
    } catch {}
  }

  const icon = await renderForumIconCardPng(origin);
  return { buffer: icon.buffer, contentType: icon.contentType };
}

export async function renderInviteOgPng(roomId: string, origin = 'https://komu-forum.vercel.app'): Promise<Buffer> {
  const { buffer } = await resolveInvitePreviewImage(roomId, origin);
  return buffer;
}

export function injectInviteMetaHtml(
  html: string,
  origin: string,
  roomId: string,
  meta: InviteMeetingMeta
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanTitle = (meta.title || '').trim();
  const isGenericTitle =
    !cleanTitle || cleanTitle === 'Forum Meeting' || cleanTitle === 'Forum Meeting Invite';
  const titleText = isGenericTitle
    ? 'Join this meeting · Komu Forum'
    : `Join this meeting: ${cleanTitle} · Komu Forum`;

  const customDesc = (meta.description || '').trim();
  const hostLabel = meta.hostName || 'Forum Host';
  const descText = customDesc
    ? `Join this meeting hosted by ${hostLabel}. ${customDesc}`
    : `Join this meeting hosted by ${hostLabel} on Komu Forum. Open to view details, add it to your calendar, and join the call.`;

  const hasCover = Boolean(meta.coverImage && meta.coverImage.trim().length > 0);
  const coverHash = meta.coverImage
    ? `${meta.coverImage.length}-${meta.coverImage.slice(-12).replace(/[^a-zA-Z0-9]/g, '')}`
    : 'logo';
  const ogImageUrl = `${cleanOrigin}/api/invite-og?id=${encodeURIComponent(roomId)}&v=${encodeURIComponent(coverHash)}`;
  const inviteUrl = `${cleanOrigin}/invite/${encodeURIComponent(roomId)}`;

  const imgWidth = hasCover ? '1200' : '512';
  const imgHeight = hasCover ? '630' : '512';
  const imgType = hasCover ? 'image/jpeg' : 'image/png';
  const imgAlt = isGenericTitle ? 'Join this meeting on Komu Forum' : `${cleanTitle} — Komu Forum`;

  const escapedTitle = escapeXml(titleText);
  const escapedDesc = escapeXml(descText);
  const escapedImg = escapeXml(ogImageUrl);
  const escapedUrl = escapeXml(inviteUrl);
  const escapedAlt = escapeXml(imgAlt);

  // Strip any existing title, canonical, description, image_src, og:*, and twitter:* tags
  const cleaned = html
    .replace(/<title>[\s\S]*?<\/title>/gi, '')
    .replace(/<link\s+rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<link\s+rel=["']image_src["'][^>]*>/gi, '')
    .replace(/<meta\s+name=["']description["'][^>]*>/gi, '')
    .replace(/<meta\s+property=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<meta\s+name=["']twitter:[^"']+["'][^>]*>/gi, '')
    .replace(/<meta\s+itemprop=["']image["'][^>]*>/gi, '');

  const inviteMetaTags = `
    <title>${escapedTitle}</title>
    <meta name="description" content="${escapedDesc}" />
    <link rel="canonical" href="${escapedUrl}" />
    <link rel="image_src" href="${escapedImg}" />
    <meta itemprop="image" content="${escapedImg}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Komu Forum" />
    <meta property="og:url" content="${escapedUrl}" />
    <meta property="og:title" content="${escapedTitle}" />
    <meta property="og:description" content="${escapedDesc}" />
    <meta property="og:image" content="${escapedImg}" />
    <meta property="og:image:secure_url" content="${escapedImg}" />
    <meta property="og:image:type" content="${imgType}" />
    <meta property="og:image:width" content="${imgWidth}" />
    <meta property="og:image:height" content="${imgHeight}" />
    <meta property="og:image:alt" content="${escapedAlt}" />
    <meta name="twitter:card" content="${hasCover ? 'summary_large_image' : 'summary'}" />
    <meta name="twitter:url" content="${escapedUrl}" />
    <meta name="twitter:title" content="${escapedTitle}" />
    <meta name="twitter:description" content="${escapedDesc}" />
    <meta name="twitter:image" content="${escapedImg}" />`;

  // Inject right after <head> so crawlers that inspect only initial bytes (e.g., WhatsApp) always read all OG tags
  if (/<head[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head[^>]*>/i, (match) => `${match}${inviteMetaTags}`);
  }
  return cleaned.replace('</head>', `${inviteMetaTags}\n  </head>`);
}
