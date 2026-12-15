import { handlePushSubscribe } from './_webPush';

export default async function handler(req: any, res: any) {
  return handlePushSubscribe(req, res);
}
