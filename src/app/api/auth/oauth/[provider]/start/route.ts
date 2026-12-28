import { startOAuthFlow } from '@server/oauth.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, safeNextPath, withPublicRoute } from '@server/routeUtils.ts';
import { oauthModeSchema } from '@server/schemas.ts';

export async function GET(
  req: Request,
  context: { params: Promise<{ provider: string }> }
) {
  return withPublicRoute(req, async (request, url) => {
    const limited = await enforceRateLimitResponse(request.headers, 'auth-oauth', 20, 5 * 60_000);
    if (limited) return limited;

    const { provider } = await context.params;
    if (provider !== 'github' && provider !== 'google') {
      return jsonResponse(404, { ok: false, message: '不支持的登录方式' });
    }
    const mode = parseOrError(oauthModeSchema, url.searchParams.get('mode'));
    if (!mode.ok) return mode.response;

    return startOAuthFlow(request, provider, mode.data, safeNextPath(url.searchParams.get('next')));
  });
}
