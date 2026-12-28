import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { loadUserDtoById } from '@server/auth.ts';
import { authRequestOptions, extractSetCookies, getAuth } from '@server/betterAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, readRequestJson, withPublicRoute } from '@server/routeUtils.ts';
import { authenticationSchema } from '@server/schemas.ts';

export async function POST(req: Request) {
  return withPublicRoute(req, async (request) => {
    const limited = await enforceRateLimitResponse(request.headers, 'auth-passkey-verify', 20, 5 * 60_000);
    if (limited) return limited;

    const parsed = parseOrError(authenticationSchema, await readRequestJson(request, 64 * 1024));
    if (!parsed.ok) return parsed.response;

    const response = await getAuth(request.headers).api.verifyPasskeyAuthentication({
      ...authRequestOptions(request.headers),
      body: { response: parsed.data as AuthenticationResponseJSON },
    });
    const result = (await response.json().catch(() => ({}))) as { user?: { id?: string } };
    const user = response.ok && result.user?.id ? await loadUserDtoById(result.user.id) : null;
    if (!user) {
      return jsonResponse(401, { ok: false, message: '通行密钥验证失败，请重新登录' });
    }
    await getPrisma().passkey.updateMany({
      where: { userId: user.id, credentialID: String(parsed.data.id) },
      data: { lastUsedAt: new Date() },
    });
    return jsonResponse(200, { ok: true, user }, { setCookies: extractSetCookies(response) });
  });
}
