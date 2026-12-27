import { Hono } from 'hono';
import { authOrigin, authSecret } from './betterAuth.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type AuthenticatedContext, getAuthBootstrapState, getSessionContext } from './auth.js';
import {
  handleProtectedAccountRoutes,
  handlePublicAuthRoutes,
} from './authRoutes.js';
import {
  PayloadTooLargeError,
  enforceRateLimit,
  parseOr400,
  readJsonBody,
  sendJson,
} from './routeUtils.js';
import type { RouteContext } from './routes/types.js';
import { stateRoutes } from './routes/state.js';
import { tripCollabRoutes } from './routes/trips.js';
import { configRoutes } from './routes/config.js';
import { llmRoutes } from './routes/llm.js';
import { assistantRoutes } from './routes/assistant.js';
import { uploadRoutes } from './routes/upload.js';
import { exchangeRoutes } from './routes/exchange.js';
import { flightRoutes } from './routes/flight.js';
import { trainRoutes } from './routes/train.js';
import { amapRoutes } from './routes/amap.js';
import { cityCoverRoutes } from './routes/cityCover.js';
import { protectedShareRoutes, publicShareRoutes } from './routes/shares.js';
import { handleUploadAssetRoute } from './routes/uploads.js';

const coreRoutes = [...stateRoutes, ...tripCollabRoutes, ...protectedShareRoutes, ...configRoutes, ...llmRoutes, ...assistantRoutes, ...uploadRoutes];
const externalRoutes = [...exchangeRoutes, ...flightRoutes, ...trainRoutes, ...amapRoutes, ...cityCoverRoutes];

function resolveRequestUrl(req: IncomingMessage): URL {
  const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
  const routeOverride = parsedUrl.searchParams.get('__route');
  if (routeOverride) {
    parsedUrl.searchParams.delete('__route');
    const cleanRoute = routeOverride.startsWith('/') ? routeOverride : `/${routeOverride}`;
    const qs = parsedUrl.searchParams.toString();
    return new URL(`${cleanRoute}${qs ? `?${qs}` : ''}`, 'http://127.0.0.1');
  }
  return parsedUrl;
}

type Bindings = { startedAt: number; req: IncomingMessage; res: ServerResponse; parsedUrl: URL };
const app = new Hono<{ Bindings: Bindings; Variables: { auth: AuthenticatedContext } }>();
const helpers = { readJsonBody, sendJson, parseOr400, enforceRateLimit };

// HTTP bodies and streaming responses stay on the original Node streams.
const done = () => new Response(null, { status: 204 });

app.use('*', async (c, next) => {
  const { req, res } = c.env;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=()');
  res.setHeader('Cache-Control', 'no-store');
  try {
    authSecret();
    const origin = authOrigin(req);
    if (req.method !== 'GET' && req.headers.origin && req.headers.origin !== origin) {
      sendJson(res, 403, { ok: false, message: '请求来源不匹配' });
      return done();
    }
  } catch {
    sendJson(res, 503, { ok: false, authMisconfigured: true, message: '请检查 BETTER_AUTH_SECRET 和 APP_ORIGIN' });
    return done();
  }
  await next();
});

app.get('/api/health', async c => {
  const bootstrap = await getAuthBootstrapState();
  sendJson(c.env.res, 200, { ok: true, needsSetup: bootstrap.needsSetup, authMisconfigured: bootstrap.misconfigured });
  return done();
});

app.all('/api/auth/*', async c => {
  const { req, res, parsedUrl } = c.env;
  if (!await handlePublicAuthRoutes(req, res, parsedUrl.pathname, parsedUrl, helpers)) {
    sendJson(res, 404, { ok: false, message: '页面不存在' });
  }
  return done();
});

for (const route of publicShareRoutes) {
  app.on(route.method, route.path, async c => {
    await route.handle({ ...c.env, pathname: c.env.parsedUrl.pathname });
    return done();
  });
}

app.use('*', async (c, next) => {
  const { req, res } = c.env;
  const auth = await getSessionContext(req);
  if (!auth) {
    const bootstrap = await getAuthBootstrapState();
    sendJson(res, bootstrap.misconfigured ? 503 : 401, {
      ok: false,
      authMisconfigured: bootstrap.misconfigured,
      authRequired: true,
      needsSetup: bootstrap.needsSetup,
      message: bootstrap.misconfigured ? '请配置 APP_ACCESS_CODE'
        : bootstrap.needsSetup ? '请先创建管理员账号以完成站点初始化' : '请先登录账号后再访问',
    });
    return done();
  }
  c.set('auth', auth);
  await next();
});

for (const prefix of ['/api/account/*', '/api/admin/*']) {
  app.all(prefix, async (c, next) => {
    const { req, res, parsedUrl } = c.env;
    if (await handleProtectedAccountRoutes(req, res, parsedUrl.pathname, c.get('auth'), helpers)) return done();
    await next();
  });
}

function context(env: Bindings, { user }: AuthenticatedContext): RouteContext {
  return { ...env, pathname: env.parsedUrl.pathname, currentUser: user, isAdmin: user.role === 'admin' };
}

app.get('/uploads/*', async c => {
  await handleUploadAssetRoute(context(c.env, c.get('auth')));
  return done();
});

for (const route of [...coreRoutes, ...externalRoutes]) {
  app.on(route.method, route.path, async c => {
    const { req, res } = c.env;
    if (externalRoutes.includes(route) && !await enforceRateLimit(req, res, 'external-api', 240, 60_000)) return done();
    await route.handle(context(c.env, c.get('auth')));
    return done();
  });
}

app.notFound(c => {
  sendJson(c.env.res, 404, { error: 'API route not found' });
  return done();
});

app.onError((err, c) => {
  const { res } = c.env;
  if (res.headersSent) res.end();
  else if (err instanceof PayloadTooLargeError) sendJson(res, 413, { ok: false, error: '请求体积过大' });
  else if (err instanceof SyntaxError) sendJson(res, 400, { ok: false, error: '请求内容格式不正确' });
  else sendJson(res, 500, { ok: false, error: '服务器内部错误' });
  return done();
});

export async function handleTripMapRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const startedAt = Date.now();
  const parsedUrl = resolveRequestUrl(req);
  if (!parsedUrl.pathname.startsWith('/api/') && !parsedUrl.pathname.startsWith('/uploads/')) return false;
  await app.fetch(new Request(parsedUrl, { method: req.method }), { startedAt, req, res, parsedUrl });
  return true;
}
