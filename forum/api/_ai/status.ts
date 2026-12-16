import { getGlobalAiStatusSnapshot } from './_multiProvider.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const force = req.query?.refresh === '1' || req.query?.refresh === 'true';
    const snapshot = await getGlobalAiStatusSnapshot(force);
    return res.status(200).json(snapshot);
  } catch (err: any) {
    return res.status(200).json({
      timestampMs: Date.now(),
      providers: {},
      models: [],
      error: String(err?.message || 'Status temporarily unavailable'),
    });
  }
}
