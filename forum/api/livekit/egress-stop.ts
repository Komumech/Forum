import { handleProtectedEgressStop } from '../_livekitHandlers';

export default async function handler(req: any, res: any) {
  return handleProtectedEgressStop(req, res);
}
