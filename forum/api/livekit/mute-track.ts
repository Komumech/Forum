import { RoomServiceClient } from 'livekit-server-sdk';

function normalizeLiveKitHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^wss:\/\//i.test(trimmed)) return trimmed.replace(/^wss:\/\//i, 'https://');
  if (/^ws:\/\//i.test(trimmed)) return trimmed.replace(/^ws:\/\//i, 'http://');
  return `https://${trimmed}`;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const room = String(req?.body?.room || '').trim();
  const identity = String(req?.body?.identity || '').trim();
  const trackSid = String(req?.body?.trackSid || '').trim();
  const muted = req?.body?.muted !== false;

  if (!room || !identity || !trackSid || room.length > 128 || identity.length > 128 || trackSid.length > 128) {
    return res.status(400).json({ error: 'room, identity, and trackSid are required' });
  }

  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const rawUrl = (
    process.env.LIVEKIT_URL ||
    process.env.NEXT_PUBLIC_LIVEKIT_URL ||
    process.env.VITE_LIVEKIT_URL ||
    ''
  ).trim();
  const host = normalizeLiveKitHttpUrl(rawUrl);

  if (!apiKey || !apiSecret || !host) {
    return res.status(500).json({ error: 'LiveKit server configuration is missing.' });
  }

  try {
    const roomService = new RoomServiceClient(host, apiKey, apiSecret);
    await roomService.mutePublishedTrack(room, identity, trackSid, muted);
    return res.status(200).json({ status: 'ok', room, identity, trackSid, muted });
  } catch (err: any) {
    console.warn('[api/livekit/mute-track] Notice:', err?.message || err);
    return res.status(200).json({ status: 'fallback-data-channel', notice: err?.message });
  }
}
