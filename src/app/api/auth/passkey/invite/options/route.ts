import { isValidUsername, normalizeUsername } from '@server/auth.ts';
import { beginInvitePasskeyRegistration } from '@server/passkey.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, readRequestJson, withPublicRoute } from '@server/routeUtils.ts';
import { invitePasskeyOptionsSchema } from '@server/schemas.ts';

export async function POST(req: Request) {
  return withPublicRoute(req, async (request) => {
    const limited = await enforceRateLimitResponse(request.headers, 'auth-passkey-invite', 15, 5 * 60_000);
    if (limited) return limited;

    const parsed = parseOrError(invitePasskeyOptionsSchema, await readRequestJson(request, 32 * 1024));
    if (!parsed.ok) return parsed.response;

    const username = normalizeUsername(parsed.data.username);
    if (!isValidUsername(username)) {
      return jsonResponse(400, {
        ok: false,
        message: '登录名需为 2～40 位字符（支持字母、数字、中文、点、下划线、短横线或 @）',
      });
    }

    const result = await beginInvitePasskeyRegistration(request.headers, {
      inviteCode: parsed.data.inviteCode,
      displayName: parsed.data.displayName,
      username,
    });
    if (!result.ok) {
      return jsonResponse(result.status, { ok: false, message: result.message }, { setCookies: result.setCookies });
    }
    return jsonResponse(200, { ok: true, options: result.options }, { setCookies: result.setCookies });
  });
}
