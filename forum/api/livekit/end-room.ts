import { handleProtectedEndRoom } from '../_livekitHandlers';

export default async function handler(req: any, res: any) {
  return handleProtectedEndRoom(req, res);
}
