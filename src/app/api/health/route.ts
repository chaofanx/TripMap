import { getAuthBootstrapState } from '@server/auth.ts';
import { jsonResponse, withPublicRoute } from '@server/routeUtils.ts';

export async function GET(req: Request) {
  return withPublicRoute(req, async () => {
    const bootstrap = await getAuthBootstrapState();
    return jsonResponse(200, {
      ok: true,
      needsSetup: bootstrap.needsSetup,
      authMisconfigured: bootstrap.misconfigured,
    });
  });
}
