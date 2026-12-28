import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { createUserSession } from '@server/betterAuth.ts';
import { finishInvitePasskeyRegistration } from '@server/passkey.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, readRequestJson, withPublicRoute } from '@server/routeUtils.ts';
import { registrationSchema } from '@server/schemas.ts';

export async function POST(req: Request) {
  return withPublicRoute(req, async (request) => {
    const limited = await enforceRateLimitResponse(request.headers, 'auth-passkey-invite', 15, 5 * 60_000);
    if (limited) return limited;

    const parsed = parseOrError(registrationSchema, await readRequestJson(request, 64 * 1024));
    if (!parsed.ok) return parsed.response;

    const result = await finishInvitePasskeyRegistration(
      request.headers,
      parsed.data as RegistrationResponseJSON
    );
    if (!result.ok) {
      return jsonResponse(result.status, { ok: false, message: result.message }, { setCookies: result.setCookies });
    }
    const sessionCookies = await createUserSession(request.headers, result.user.id);
    return jsonResponse(
      200,
      { ok: true, user: result.user, tripId: result.tripId || undefined },
      { setCookies: [...result.setCookies, ...sessionCookies] }
    );
  });
}
