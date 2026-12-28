import { getPrisma } from '@server/prismaClient.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { API_SECURITY_HEADERS, withPublicRoute } from '@server/routeUtils.ts';
import { loadUploadedImage } from '@server/storage.ts';
import { isAllowedSharePlaceImage } from '@server/tripShare.ts';

export async function GET(
  req: Request,
  context: { params: Promise<{ token: string; imageId: string }> }
) {
  return withPublicRoute(req, async (request) => {
    const limited = await enforceRateLimitResponse(request.headers, 'public-share-img', 180, 60_000);
    if (limited) return limited;

    const { token: rawToken, imageId: rawImageId } = await context.params;
    let token: string;
    let imageId: string;
    try {
      token = decodeURIComponent(rawToken);
      imageId = decodeURIComponent(rawImageId);
    } catch {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }

    const prisma = getPrisma();
    const share = await prisma.tripShare.findUnique({
      where: { token },
      include: { trip: true },
    });
    if (!share?.trip || !share.includeImages) {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }
    if (!isAllowedSharePlaceImage(share.trip.data, imageId)) {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }
    const asset = await loadUploadedImage(imageId, { sharedTripId: share.tripId, token });
    if (!asset) {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }
    return new Response(new Uint8Array(asset.data), {
      status: 200,
      headers: {
        ...API_SECURITY_HEADERS,
        'Content-Type': asset.mimeType,
        'Cache-Control': 'public, max-age=300',
      },
    });
  });
}
