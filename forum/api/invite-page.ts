import fs from 'fs';
import path from 'path';

const FIREBASE_PROJECT_ID = 'forum-8f34e';
const FIRESTORE_DB_ID = '(default)';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;

interface InviteMeta {
  roomId: string;
  title: string;
  hostName: string;
  description: string;
  coverImage: string;
}

function readFsString(field: any): string {
  if (!field || typeof field !== 'object') return '';
  return typeof field.stringValue === 'string' ? field.stringValue : '';
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeDocFields(docJson: any, roomId: string): InviteMeta {
  const f = docJson?.fields || {};
  const hostName = readFsString(f.hostName) || 'Forum Host';
  const title = readFsString(f.title) || 'Forum Meeting';
  return {
    roomId,
    title,
    hostName,
    description: readFsString(f.description) || '',
    coverImage: readFsString(f.coverImage) || '',
  };
}

async function fetchMeetingForInvite(roomId: string): Promise<InviteMeta> {
  const cleanId = decodeURIComponent(String(roomId || '').split('?')[0].trim());
  const fallback: InviteMeta = {
    roomId: cleanId,
    title: 'Forum Meeting',
    hostName: 'Forum Host',
    description: '',
    coverImage: '',
  };
  if (!cleanId) return fallback;

  const [directRes, queryRes, roomRes] = await Promise.allSettled([
    fetch(`${FIRESTORE_BASE}/meetings/${encodeURIComponent(cleanId)}`, {
      signal: AbortSignal.timeout(1600),
    }).then((r) => (r.ok ? r.json() : null)),
    fetch(`${FIRESTORE_BASE}:runQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(1600),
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
      signal: AbortSignal.timeout(1600),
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

function injectInviteMetaHtml(
  html: string,
  origin: string,
  roomId: string,
  meta: InviteMeta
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

  if (/<head[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<head[^>]*>/i, (match) => `${match}${inviteMetaTags}`);
  }
  return cleaned.replace('</head>', `${inviteMetaTags}\n  </head>`);
}

async function loadBaseIndexHtml(origin: string): Promise<string> {
  const candidates = [
    path.join(process.cwd(), 'dist', 'index.html'),
    path.resolve('/var/task', 'dist', 'index.html'),
    path.join(process.cwd(), 'index.html'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return fs.readFileSync(candidate, 'utf8');
      }
    } catch {}
  }

  try {
    const resp = await fetch(`${origin.replace(/\/+$/, '')}/index.html`, {
      signal: AbortSignal.timeout(1800),
    });
    if (resp.ok) {
      return await resp.text();
    }
  } catch {}

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Join this meeting · Komu Forum</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;
}

export default async function handler(req: any, res: any) {
  const rawId = req?.query?.id || '';
  let roomId = Array.isArray(rawId) ? rawId[0] : String(rawId).trim();
  if (!roomId && typeof req?.url === 'string') {
    const m = req.url.match(/\/invite\/([^/?#]+)/i);
    if (m) roomId = decodeURIComponent(m[1]).trim();
  }
  const proto = String(req?.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(
    req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'komu-forum.vercel.app'
  ).split(',')[0].trim();
  const origin = `${proto}://${host}`;

  try {
    const [baseHtml, meta] = await Promise.all([
      loadBaseIndexHtml(origin),
      fetchMeetingForInvite(roomId),
    ]);
    const finalHtml = injectInviteMetaHtml(baseHtml, origin, roomId, meta);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(200).send(finalHtml);
  } catch (err) {
    console.error('[api/invite-page] Error serving invite page:', err);
    const fallbackHtml = await loadBaseIndexHtml(origin);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(fallbackHtml);
  }
}
