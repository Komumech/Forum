import { handleProtectedEgressStart } from '../_livekitHandlers';

export default async function handler(req: any, res: any) {
  return handleProtectedEgressStart(req, res);
}
