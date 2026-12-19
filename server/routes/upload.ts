import { uploadSchema } from '../schemas.js';
import { saveUploadedImage } from '../storage.js';
import { enforceRateLimit, parseOr400, readJsonBody, sendJson } from '../routeUtils.js';
import type { RouteDefinition } from './types.js';

export const uploadRoutes: RouteDefinition[] = [
  {
    // POST /api/upload (base64 dataUrl image, max 4MB decoded)
    method: 'POST',
    path: '/api/upload',
    handle: async ({ req, res, currentUser }) => {
      if (!enforceRateLimit(req, res, 'upload', 30, 60_000)) return;
      const rawBody = await readJsonBody(req, 6 * 1024 * 1024);
      const body = parseOr400(res, uploadSchema, rawBody);
      if (!body) return;
      const dataUrl = body.dataUrl;
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
      if (!match) {
        sendJson(res, 400, { ok: false, error: '仅支持 PNG/JPG/WebP/GIF 图片' });
        return;
      }
      const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
      const mimeType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
      const buf = Buffer.from(match[2], 'base64');
      const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
        sendJson(res, 413, { ok: false, error: '单张图片大小不能超过 4MB' });
        return;
      }
      const filename = `guide_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const url = await saveUploadedImage(filename, mimeType, buf, currentUser.id);
      sendJson(res, 200, { ok: true, url });
    },
  },
];
