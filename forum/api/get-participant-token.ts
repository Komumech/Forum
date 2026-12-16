import { handleProtectedTokenRequest } from './_livekitHandlers';

export default async function handler(req: any, res: any) {
  return handleProtectedTokenRequest(req, res);
}
