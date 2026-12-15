import { handleVapidPublicKey } from './_webPush';

export default async function handler(req: any, res: any) {
  return handleVapidPublicKey(req, res);
}
