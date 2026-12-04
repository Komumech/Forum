import { EgressClient, EncodingOptionsPreset, StreamOutput, StreamProtocol } from 'livekit-server-sdk';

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
  const rtmpUrl = String(req?.body?.rtmpUrl || '').trim();
  const streamKey = String(req?.body?.streamKey || '').trim();
  const layout = String(req?.body?.layout || 'grid').trim();

  if (!room || !rtmpUrl || room.length > 128) {
    return res.status(400).json({ error: 'Room ID and RTMP URL are required.' });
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
    const base = rtmpUrl.replace(/\/+$/, '');
    const fullUrl = streamKey ? `${base}/${streamKey.replace(/^\/+/, '')}` : base;
    const streamOutput = new StreamOutput({
      protocol: StreamProtocol.RTMP,
      urls: [fullUrl],
    });
    const info = await egressClient.startRoomCompositeEgress(
      room,
      { stream: streamOutput },
      {
        layout: layout || 'grid',
        encodingOptions: EncodingOptionsPreset.H264_1080P_30,
      }
    );
    return res.status(200).json({ status: 'started', egressId: info.egressId, info });
  } catch (err: any) {
    console.error('[api/livekit/egress-start] Error:', err?.message || err);
    return res.status(502).json({
      error: err?.message || 'Failed to start LiveKit RTMP Egress stream.',
    });
  }
}
