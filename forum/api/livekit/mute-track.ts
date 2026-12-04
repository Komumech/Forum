import { handleProtectedMuteTrack } from '../_livekitHandlers';

export default async function handler(req: any, res: any) {
  return handleProtectedMuteTrack(req, res);
}
