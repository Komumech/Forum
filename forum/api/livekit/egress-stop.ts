import { EgressClient } from 'livekit-server-sdk';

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

  const egressId = String(req?.body?.egressId || '').trim();
  const room = String(req?.body?.room || '').trim();

  if (!egressId && !room) {
    return res.status(400).json({ error: 'egressId or room is required.' });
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
    const egressClient = new EgressClient(host, apiKey, apiSecret);
    if (egressId) {
      const info = await egressClient.stopEgress(egressId);
      return res.status(200).json({ status: 'stopped', egressId: info.egressId });
    }
    const active = await egressClient.listEgress({ roomName: room, active: true });
    await Promise.all(active.map((e) => egressClient.stopEgress(e.egressId)));
    return res.status(200).json({ status: 'stopped', stoppedCount: active.length });
  } catch (err: any) {
    console.error('[api/livekit/egress-stop] Error:', err?.message || err);
    return res.status(502).json({ error: err?.message || 'Failed to stop Egress stream' });
  }
}
