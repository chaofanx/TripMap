import { getWebAuthnRpId } from '@server/auth.ts';
import { listUserPasskeys } from '@server/passkey.ts';
import { jsonResponse, withAuthRoute } from '@server/routeUtils.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, currentUser }) => {
    const credentials = await listUserPasskeys(currentUser.id);
    return jsonResponse(200, {
      ok: true,
      rpId: getWebAuthnRpId(request.headers),
      userId: currentUser.passkeyUserId,
      credentials,
    });
  });
}
