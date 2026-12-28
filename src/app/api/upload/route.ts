import { randomUUID } from 'node:crypto';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import {
  jsonResponse,
  parseOrError,
  readRequestBytes,
  readRequestJson,
  requestMediaType,
  withAuthRoute,
} from '@server/routeUtils.ts';
import { uploadSchema } from '@server/schemas.ts';
import { saveUploadedImage } from '@server/storage.ts';

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request, currentUser }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'upload', 30, 60_000);
    if (limited) return limited;

    const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
    const type = requestMediaType(request.headers);
    let format = /^image\/(png|jpeg|jpg|webp|gif)$/.exec(type)?.[1];
    let buf: Buffer;

    if (format) {
      buf = await readRequestBytes(request, MAX_IMAGE_BYTES);
    } else {
      const parsed = parseOrError(uploadSchema, await readRequestJson(request));
      if (!parsed.ok) return parsed.response;
      const match = parsed.data.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
      if (!match) {
        return jsonResponse(400, { ok: false, error: '仅支持 PNG/JPG/WebP/GIF 图片' });
      }
      format = match[1].toLowerCase();
      buf = Buffer.from(match[2], 'base64');
    }

    const ext = format === 'jpeg' ? 'jpg' : format;
    const mimeType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
      return jsonResponse(413, { ok: false, error: '单张图片大小不能超过 4MB' });
    }
    const filename = `guide_${randomUUID()}.${ext}`;
    const url = await saveUploadedImage(filename, mimeType, buf, currentUser.id);
    return jsonResponse(200, { ok: true, url });
  });
}
