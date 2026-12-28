import { authOrigin, authRequestOptions, extractSetCookies, getAuth } from './betterAuth.ts';
import { getSessionContext } from './auth.ts';

function redirectResponse(location: string, setCookies: string[] = []): Response {
  const headers = new Headers({
    Location: location,
    'Cache-Control': 'no-store',
  });
  for (const cookie of setCookies) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(null, { status: 302, headers });
}

export async function startOAuthFlow(
  req: Request,
  provider: string,
  mode: 'link' | 'login',
  nextPath: string
): Promise<Response> {
  const link = mode === 'link';
  if (link && !(await getSessionContext(req.headers))) {
    return redirectResponse('/login?authError=oauth_failed');
  }
  const api = getAuth(req.headers).api;
  const options = {
    ...authRequestOptions(req.headers),
    body: {
      provider,
      callbackURL: link ? '/?linked=1' : nextPath,
      errorCallbackURL: '/login?authError=oauth_failed',
      disableRedirect: true,
    },
  };
  const response = link ? await api.linkSocialAccount(options) : await api.signInSocial(options);
  const cookies = extractSetCookies(response);
  const payload = response.ok ? ((await response.json().catch(() => null)) as { url?: string } | null) : null;
  return redirectResponse(payload?.url || '/login?authError=oauth_failed', cookies);
}

export async function handleOAuthCallback(req: Request, provider: string): Promise<Response> {
  const incomingUrl = new URL(req.url);
  const callback = new URL(`/api/auth/callback/${provider}`, authOrigin(req.headers));
  callback.search = incomingUrl.search;
  const response = await getAuth(req.headers).handler(
    new Request(callback, { headers: req.headers })
  );
  const cookies = extractSetCookies(response);
  return redirectResponse(response.headers.get('location') || '/login?authError=oauth_failed', cookies);
}
