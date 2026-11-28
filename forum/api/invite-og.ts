import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const FIREBASE_PROJECT_ID = 'forum-8f34e';
const FIRESTORE_DB_ID = '(default)';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/${FIRESTORE_DB_ID}/documents`;

function readFsString(field: any): string {
  if (!field || typeof field !== 'object') return '';
  return typeof field.stringValue === 'string' ? field.stringValue : '';
}

async function fetchCoverImageForRoom(roomId: string): Promise<string> {
  const cleanId = decodeURIComponent(String(roomId || '').split('?')[0].trim());
  if (!cleanId) return '';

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

  if (directRes.status === 'fulfilled') {
    const cover = readFsString(directRes.value?.fields?.coverImage);
    if (cover) return cover;
  }
  if (queryRes.status === 'fulfilled' && Array.isArray(queryRes.value)) {
    const docMatch = queryRes.value.find((r: any) => r?.document?.fields);
    const cover = readFsString(docMatch?.document?.fields?.coverImage);
    if (cover) return cover;
  }
  if (roomRes.status === 'fulfilled') {
    const cover = readFsString(roomRes.value?.fields?.coverImage);
    if (cover) return cover;
  }

  return '';
}

async function loadRawLogoFallback(origin: string): Promise<Buffer> {
  const candidates = [
    path.join(process.cwd(), 'public', 'forum-logo.png'),
    path.join(process.cwd(), 'dist', 'forum-logo.png'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        return fs.readFileSync(p);
      }
    } catch {}
  }

  const resp = await fetch(`${origin.replace(/\/+$/, '')}/forum-logo.png`, {
    signal: AbortSignal.timeout(3500),
  });
  const arr = await resp.arrayBuffer();
  return Buffer.from(arr);
}

async function normalizeCoverToOgJpeg(rawBuffer: Buffer): Promise<Buffer | null> {
  try {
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

async function renderForumIconCardPng(origin: string): Promise<Buffer> {
  const rawLogo = await loadRawLogoFallback(origin);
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

    if (cardPng.length > 0) return cardPng;
  } catch {}
  return rawLogo;
}

export default async function handler(req: any, res: any) {
  const rawId = req?.query?.id || '';
  const roomId = Array.isArray(rawId) ? rawId[0] : String(rawId).trim();
  const proto = String(req?.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(
    req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'komu-forum.vercel.app'
  ).split(',')[0].trim();
  const origin = `${proto}://${host}`;

  try {
    const coverImage = roomId ? (await fetchCoverImageForRoom(roomId)).trim() : '';

    if (coverImage.startsWith('data:image/')) {
      const match = coverImage.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
      if (match) {
        const rawBuf = Buffer.from(match[2], 'base64');
        if (rawBuf.length > 0) {
          const normalized = await normalizeCoverToOgJpeg(rawBuf);
          const outBuf = normalized || rawBuf;
          const outType = normalized ? 'image/jpeg' : match[1].toLowerCase();
          res.setHeader('Content-Type', outType);
          res.setHeader('Content-Length', String(outBuf.length));
          res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
          res.setHeader('Access-Control-Allow-Origin', '*');
          return res.status(200).send(outBuf);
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
            const outBuf = normalized || rawBuf;
            const outType = normalized ? 'image/jpeg' : contentType;
            res.setHeader('Content-Type', outType);
            res.setHeader('Content-Length', String(outBuf.length));
            res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
            res.setHeader('Access-Control-Allow-Origin', '*');
            return res.status(200).send(outBuf);
          }
        }
      } catch {}
    }

    const iconBuffer = await renderForumIconCardPng(origin);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Length', String(iconBuffer.length));
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(200).send(iconBuffer);
  } catch (err) {
    console.error('[api/invite-og] Error serving OG image:', err);
    try {
      const rawLogo = await loadRawLogoFallback(origin);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Length', String(rawLogo.length));
      return res.status(200).send(rawLogo);
    } catch {
      return res.redirect(302, `${origin}/forum-logo.png`);
    }
  }
}
