import { handleOAuthCallback } from '@server/oauth.ts';
import { jsonResponse, withPublicRoute } from '@server/routeUtils.ts';

export async function GET(
  req: Request,
  context: { params: Promise<{ provider: string }> }
) {
  return withPublicRoute(req, async (request) => {
    const { provider } = await context.params;
    if (provider !== 'github' && provider !== 'google') {
      return jsonResponse(404, { ok: false, message: '不支持的登录方式' });
    }
    return handleOAuthCallback(request, provider);
  });
}
