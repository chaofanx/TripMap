import { randomUUID } from 'node:crypto';
import { uploadSchema } from '../schemas.js';
import { saveUploadedImage } from '../storage.js';
import { enforceRateLimit, parseOr400, readBytes, readJsonBody, requestMediaType, sendJson } from '../routeUtils.js';
import type { RouteDefinition } from './types.js';

export const uploadRoutes: RouteDefinition[] = [
  {
    // POST /api/upload (raw image, legacy data URLs for older clients)
    method: 'POST',
    path: '/api/upload',
    handle: async ({ req, res, currentUser }) => {
      if (!await enforceRateLimit(req, res, 'upload', 30, 60_000)) return;
      const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
      const type = requestMediaType(req) ?? '';
      let format = /^image\/(png|jpeg|jpg|webp|gif)$/.exec(type)?.[1];
      let buf: Buffer;
      if (format) {
        buf = await readBytes(req, MAX_IMAGE_BYTES);
      } else {
        const body = parseOr400(res, uploadSchema, await readJsonBody(req));
        if (!body) return;
        const match = body.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
        if (!match) {
          sendJson(res, 400, { ok: false, error: '仅支持 PNG/JPG/WebP/GIF 图片' });
          return;
        }
        format = match[1].toLowerCase();
        buf = Buffer.from(match[2], 'base64');
      }
      const ext = format === 'jpeg' ? 'jpg' : format;
      const mimeType = 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
        sendJson(res, 413, { ok: false, error: '单张图片大小不能超过 4MB' });
        return;
      }
      const filename = 'guide_' + randomUUID() + '.' + ext;
      const url = await saveUploadedImage(filename, mimeType, buf, currentUser.id);
      sendJson(res, 200, { ok: true, url });
    },
  },
];
