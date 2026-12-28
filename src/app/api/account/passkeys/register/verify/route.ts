import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { getWebAuthnRpId, loadUserDtoById } from '@server/auth.ts';
import { authRequestOptions, extractSetCookies, getAuth } from '@server/betterAuth.ts';
import { listUserPasskeys } from '@server/passkey.ts';
import { jsonResponse, parseOrError, readRequestJson, withAuthRoute } from '@server/routeUtils.ts';
import { registrationSchema } from '@server/schemas.ts';

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request, currentUser }) => {
    const parsed = parseOrError(registrationSchema, await readRequestJson(request, 64 * 1024));
    if (!parsed.ok) return parsed.response;

    const response = await getAuth(request.headers).api.verifyPasskeyRegistration({
      ...authRequestOptions(request.headers),
      body: { response: parsed.data as RegistrationResponseJSON },
    });
    const setCookies = extractSetCookies(response);
    if (!response.ok) {
      return jsonResponse(400, { ok: false, message: '通行密钥注册失败，请重试' }, { setCookies });
    }
    const [credentials, updatedUser] = await Promise.all([
      listUserPasskeys(currentUser.id),
      loadUserDtoById(currentUser.id),
    ]);
    return jsonResponse(
      200,
      {
        ok: true,
        passkey: credentials.find((c) => c.id === parsed.data.id),
        credentials,
        user: updatedUser,
        rpId: getWebAuthnRpId(request.headers),
        userId: currentUser.passkeyUserId,
      },
      { setCookies }
    );
  });
}
