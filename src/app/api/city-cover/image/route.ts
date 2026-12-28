import {
  isAllowedCoverImageUrl,
  normalizeCityName,
  WIKIMEDIA_USER_AGENT,
} from '@server/cityCover.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { API_SECURITY_HEADERS, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { cityCoverImageQuerySchema } from '@server/schemas.ts';
import { loadCityCoverCache } from '@server/storage.ts';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(cityCoverImageQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;

    const city = normalizeCityName(parsed.data.city);
    if (!city) {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }

    const rec = await loadCityCoverCache(city);
    if (!rec || !rec.imageUrl || !isAllowedCoverImageUrl(rec.imageUrl)) {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }

    try {
      const resp = await fetch(rec.imageUrl, {
        headers: { 'User-Agent': WIKIMEDIA_USER_AGENT },
        signal: AbortSignal.timeout(10_000),
      });
      if (!resp.ok) {
        return new Response('Upstream image error', { status: 502, headers: API_SECURITY_HEADERS });
      }
      if (resp.url && !isAllowedCoverImageUrl(resp.url)) {
        return new Response('Upstream image error', { status: 502, headers: API_SECURITY_HEADERS });
      }
      const contentType = resp.headers.get('content-type') || '';
      if (!/^image\/(jpeg|jpg|png|webp|avif)/i.test(contentType)) {
        return new Response('Upstream image error', { status: 502, headers: API_SECURITY_HEADERS });
      }
      const contentLength = Number(resp.headers.get('content-length') || '0');
      if (contentLength > MAX_IMAGE_BYTES) {
        return new Response('Upstream image error', { status: 502, headers: API_SECURITY_HEADERS });
      }
      const buffer = Buffer.from(await resp.arrayBuffer());
      if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
        return new Response('Upstream image error', { status: 502, headers: API_SECURITY_HEADERS });
      }
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          ...API_SECURITY_HEADERS,
          'Content-Type': contentType.split(';')[0].trim(),
          'Cache-Control': 'private, max-age=86400',
        },
      });
    } catch {
      return new Response('Upstream image error', { status: 502, headers: API_SECURITY_HEADERS });
    }
  });
}
