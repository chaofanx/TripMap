import { authRequestOptions, extractSetCookies, getAuth } from '@server/betterAuth.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, withPublicRoute } from '@server/routeUtils.ts';

export async function POST(req: Request) {
  return withPublicRoute(req, async (request) => {
    const limited = await enforceRateLimitResponse(request.headers, 'auth-passkey-opt', 30, 5 * 60_000);
    if (limited) return limited;

    const response = await getAuth(request.headers).api.generatePasskeyAuthenticationOptions(
      authRequestOptions(request.headers)
    );
    const setCookies = extractSetCookies(response);
    if (!response.ok) {
      return jsonResponse(400, { ok: false, message: '无法发起通行密钥验证' }, { setCookies });
    }
    const options = await response.json();
    return jsonResponse(200, { ok: true, options }, { setCookies });
  });
}
