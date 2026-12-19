import type { IncomingMessage, ServerResponse } from 'node:http';
import { getAuthBootstrapState, getSessionContext } from './auth.js';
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
import { type RouteContext, dispatchRoutes } from './routes/types.js';
import { stateRoutes } from './routes/state.js';
import { configRoutes } from './routes/config.js';
import { llmRoutes } from './routes/llm.js';
import { uploadRoutes } from './routes/upload.js';
import { flightRoutes } from './routes/flight.js';
import { trainRoutes } from './routes/train.js';
import { amapRoutes } from './routes/amap.js';
import { handleUploadAssetRoute } from './routes/uploads.js';

const coreRoutes = [...stateRoutes, ...configRoutes, ...llmRoutes, ...uploadRoutes];
const externalRoutes = [...flightRoutes, ...trainRoutes, ...amapRoutes];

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

/**
 * Shared handler for both Vite dev middleware and Vercel Serverless Function.
 * Returns true if the request was handled, false if caller should fall through (Vite static routes).
 */
export async function handleTripMapRequest(
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  const parsedUrl = resolveRequestUrl(req);
  const pathname = parsedUrl.pathname;

  if (!pathname.startsWith('/api/') && !pathname.startsWith('/uploads/')) {
    return false;
  }

  try {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(self), payment=()'
    );

    // Public health endpoint
    if (pathname === '/api/health' && req.method === 'GET') {
      const bootstrap = await getAuthBootstrapState();
      sendJson(res, 200, {
        ok: true,
        needsSetup: bootstrap.needsSetup,
        authMisconfigured: bootstrap.misconfigured,
      });
      return true;
    }

    const routeHelpers = {
      readJsonBody,
      sendJson,
      parseOr400,
      enforceRateLimit,
    };

    // Public auth endpoints (status, setup, login, logout, invite, passkey, OAuth)
    if (pathname.startsWith('/api/auth/')) {
      const handled = await handlePublicAuthRoutes(
        req,
        res,
        pathname,
        parsedUrl,
        routeHelpers
      );
      if (handled) return true;
    }

    // Require valid user session for all data, account, upload, and external-API proxy routes
    const authCtx = await getSessionContext(req);
    if (!authCtx) {
      const bootstrap = await getAuthBootstrapState();
      if (bootstrap.misconfigured) {
        sendJson(res, 503, {
          ok: false,
          authMisconfigured: true,
          message: '生产环境尚未设置 APP_ACCESS_CODE，已拒绝访问以保护数据与密钥',
        });
        return true;
      }
      sendJson(res, 401, {
        ok: false,
        authRequired: true,
        needsSetup: bootstrap.needsSetup,
        message: bootstrap.needsSetup
          ? '请先创建管理员账号以完成站点初始化'
          : '请先登录账号后再访问',
      });
      return true;
    }

    const currentUser = authCtx.user;
    const isAdmin = currentUser.role === 'admin';

    // Authenticated account & admin management routes
    if (pathname.startsWith('/api/account/') || pathname.startsWith('/api/admin/')) {
      const handled = await handleProtectedAccountRoutes(
        req,
        res,
        pathname,
        authCtx,
        routeHelpers
      );
      if (handled) return true;
    }

    const ctx: RouteContext = { req, res, pathname, parsedUrl, currentUser, isAdmin };

    // Serve uploaded screenshots from /uploads/*
    if (await handleUploadAssetRoute(ctx)) return true;

    // Core data, config, LLM and upload routes
    if (await dispatchRoutes(coreRoutes, ctx)) return true;

    // External API proxy routes (flight, train, AMap) share a per-client rate limit
    if (!enforceRateLimit(req, res, 'external-api', 240, 60_000)) return true;
    if (await dispatchRoutes(externalRoutes, ctx)) return true;

    sendJson(res, 404, { error: 'API route not found' });
    return true;
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendJson(res, 413, { ok: false, error: '请求体积过大' });
      return true;
    }
    if (err instanceof SyntaxError) {
      sendJson(res, 400, { ok: false, error: '请求 JSON 格式不正确' });
      return true;
    }
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Internal server error',
    });
    return true;
  }
}
