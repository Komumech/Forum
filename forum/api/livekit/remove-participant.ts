import { handleProtectedRemoveParticipant } from '../_livekitHandlers';

export default async function handler(req: any, res: any) {
  return handleProtectedRemoveParticipant(req, res);
}
