import type { IncomingMessage, ServerResponse } from 'node:http';
import { authOrigin, forwardCookies, getAuth, requestOptions } from './betterAuth.js';
import { getSessionContext } from './auth.js';

function redirect(res: ServerResponse, url: string) {
  res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
  res.end();
}

export async function startOAuthFlow(req: IncomingMessage, res: ServerResponse, provider: string, mode: 'link' | 'login') {
  const link = mode === 'link';
  if (link && !(await getSessionContext(req))) return redirect(res, '/?authError=oauth_failed');
  const api = getAuth(req).api;
  const options = {
    ...requestOptions(req),
    body: { provider, callbackURL: link ? '/?linked=1' : '/', errorCallbackURL: '/?authError=oauth_failed', disableRedirect: true },
  };
  const response = link ? await api.linkSocialAccount(options) : await api.signInSocial(options);
  forwardCookies(res, response);
  const target = response.ok && (await response.json()).url;
  redirect(res, target || '/?authError=oauth_failed');
}

export async function handleOAuthCallback(req: IncomingMessage, res: ServerResponse, provider: string, url: URL) {
  const callback = new URL(`/api/auth/callback/${provider}`, authOrigin(req));
  callback.search = url.search;
  const response = await getAuth(req).handler(new Request(callback, { headers: requestOptions(req).headers }));
  forwardCookies(res, response);
  redirect(res, response.headers.get('location') || '/?authError=oauth_failed');
}
