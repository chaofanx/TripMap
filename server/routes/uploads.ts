import { loadUploadedImage } from '../storage.js';
import type { RouteContext } from './types.js';

/** Serves uploaded screenshots from `/uploads/*`. Returns false when the path is unrelated. */
export async function handleUploadAssetRoute(ctx: RouteContext): Promise<boolean> {
  const { req, res, pathname } = ctx;
  if (!pathname.startsWith('/uploads/') || req.method !== 'GET') return false;
  const filename = decodeURIComponent(pathname.slice('/uploads/'.length));
  const asset = await loadUploadedImage(filename, { userId: ctx.currentUser.id });
  if (asset) {
    res.statusCode = 200;
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(asset.data);
    return true;
  }
  res.statusCode = 404;
  res.end('Not found');
  return true;
}
