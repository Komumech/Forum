import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';

function normalizeLiveKitWsUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, 'wss://');
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'ws://');
  return `wss://${trimmed}`;
}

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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const room = String(req?.query?.room || req?.body?.room || '').trim();
  const username = String(req?.query?.username || req?.body?.username || '').trim();
  const rawMetadata = req?.query?.metadata ?? req?.body?.metadata ?? '';
  const metadata = typeof rawMetadata === 'object' ? JSON.stringify(rawMetadata) : String(rawMetadata);
  const subscriberOnly =
    req?.query?.subscriberOnly === 'true' || req?.body?.subscriberOnly === true;

  if (!room || !username) {
    return res.status(400).json({ error: 'Missing room or username parameter' });
  }

  if (room.length > 128 || username.length > 128 || metadata.length > 4096) {
    return res.status(400).json({ error: 'Invalid parameter length' });
  }

  const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
  const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
  const rawUrl = (
    process.env.LIVEKIT_URL ||
    process.env.NEXT_PUBLIC_LIVEKIT_URL ||
    process.env.VITE_LIVEKIT_URL ||
    ''
  ).trim();

  if (!apiKey || !apiSecret) {
    console.error('[api/get-participant-token] Missing LIVEKIT_API_KEY or LIVEKIT_API_SECRET');
    return res.status(500).json({ error: 'LiveKit server credentials are not configured.' });
  }

  const serverUrl = normalizeLiveKitWsUrl(rawUrl);
  const httpHost = normalizeLiveKitHttpUrl(rawUrl);

  try {
    // Enforce automatic empty/departure timeouts on room creation so orphan rooms never linger
    if (httpHost) {
      try {
        const roomService = new RoomServiceClient(httpHost, apiKey, apiSecret);
        await Promise.race([
          roomService.createRoom({
            name: room,
            emptyTimeout: 60,
            departureTimeout: 20,
          }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('ROOM_CREATE_TIMEOUT')), 1800)),
        ]);
      } catch (roomErr: any) {
        // Non-fatal if room already exists or transient timeout
        console.warn('[api/get-participant-token] createRoom notice:', roomErr?.message || roomErr);
      }
    }

    const at = new AccessToken(apiKey, apiSecret, {
      identity: username,
      metadata,
      ttl: '90m',
    });

    at.addGrant({
      roomJoin: true,
      room,
      canPublish: !subscriberOnly,
      canSubscribe: true,
      canPublishData: !subscriberOnly,
      canUpdateOwnMetadata: !subscriberOnly,
    });

    const token = await at.toJwt();
    return res.status(200).json({ token, room, username, serverUrl });
  } catch (err: any) {
    console.error('[api/get-participant-token] Error:', err);
    return res.status(500).json({ error: err?.message || 'Failed to generate token' });
  }
}
