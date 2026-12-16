import { handleProtectedTokenRequest } from './_livekitHandlers.js';

export default async function handler(req: any, res: any) {
  try {
    return await handleProtectedTokenRequest(req, res);
  } catch (err: any) {
    console.error('[get-participant-token] Unhandled error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ error: err?.message || 'Failed to issue participant token.' });
    }
  }
}
