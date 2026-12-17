import livekitHandler from './livekit';

export default async function handler(req: any, res: any) {
  if (!req.query) req.query = {};
  req.query.action = 'token';
  return livekitHandler(req, res);
}

