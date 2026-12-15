import { handlePushSend } from './_webPush';

export default async function handler(req: any, res: any) {
  return handlePushSend(req, res);
}
