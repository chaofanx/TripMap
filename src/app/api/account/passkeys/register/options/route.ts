import { authRequestOptions, extractSetCookies, getAuth } from '@server/betterAuth.ts';
import { jsonResponse, readRequestJson, withAuthRoute } from '@server/routeUtils.ts';

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request, currentUser }) => {
    await readRequestJson(request, 16 * 1024).catch(() => ({}));
    const response = await getAuth(request.headers).api.generatePasskeyRegistrationOptions(
      authRequestOptions(request.headers)
    );
    const setCookies = extractSetCookies(response);
    if (!response.ok) {
      return jsonResponse(400, { ok: false, message: '无法发起通行密钥验证' }, { setCookies });
    }
    const options = (await response.json()) as { user: { id: string; name: string } };
    // Keep the stable handle used by the browser credential synchronization APIs.
    options.user.id = currentUser.passkeyUserId;
    options.user.name = currentUser.username;
    return jsonResponse(200, { ok: true, options }, { setCookies });
  });
}
