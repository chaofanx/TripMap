import { loadUploadedImage } from '@server/storage.ts';
import { API_SECURITY_HEADERS, withAuthRoute } from '@server/routeUtils.ts';

export async function GET(
  req: Request,
  context: { params: Promise<{ filename: string }> }
) {
  return withAuthRoute(req, async ({ currentUser }) => {
    const { filename } = await context.params;
    let decoded: string;
    try {
      decoded = decodeURIComponent(filename);
    } catch {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }
    const asset = await loadUploadedImage(decoded, { userId: currentUser.id });
    if (!asset) {
      return new Response('Not found', { status: 404, headers: API_SECURITY_HEADERS });
    }
    return new Response(new Uint8Array(asset.data), {
      status: 200,
      headers: {
        ...API_SECURITY_HEADERS,
        'Content-Type': asset.mimeType,
        'Cache-Control': 'private, no-store',
      },
    });
  });
}
