import { handleLinkPreviewRequest } from './_linkPreview';

export default async function handler(req: any, res: any) {
  return handleLinkPreviewRequest(req, res);
}
