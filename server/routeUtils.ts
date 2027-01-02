import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import type { ZodType } from 'zod';
import { formatZodIssues } from './schemas.ts';
import type { StoredConfig } from './storage.ts';
import { authOrigin, authSecret } from './betterAuth.ts';
import { type AuthenticatedContext, getAuthBootstrapState, getSessionContext } from './auth.ts';

function keyHint(raw: unknown): string {
  const key = typeof raw === 'string' ? raw.trim() : '';
  return key ? `••••${key.slice(-4)}` : '';
}

/**
 * Never send server-side API keys back to the browser — even for admins.
 * Only `amapJsKey` and `amapSecurityCode` (required by the browser Amap JS SDK) are exposed.
 */
export function sanitizeConfigForClient(
  cfg: StoredConfig,
  isAdmin: boolean,
  userPlanPrefs?: Record<string, unknown>
) {
  const amapWsConfigured = Boolean(cfg.amapWebServiceKey);
  const flightConfigured = Boolean(cfg.airlabsApiKey || cfg.aviationstackKey);
  const llmConfigured = Boolean(cfg.llmApiKey?.trim());
  const unsplashConfigured = Boolean(cfg.unsplashAccessKey);

  if (!isAdmin) {
    return {
      amapWebServiceKey: '',
      amapWebServiceConfigured: amapWsConfigured,
      amapJsKey: cfg.amapJsKey || '',
      amapSecurityCode: cfg.amapSecurityCode || '',
      airlabsApiKey: '',
      aviationstackKey: '',
      flightApiConfigured: flightConfigured,
      llmBaseUrl: cfg.llmBaseUrl ? 'shared' : '',
      llmModel: cfg.llmModel || '',
      llmApiKeyConfigured: llmConfigured,
      llmApiKeyHint: '',
      qianfanApiKeyConfigured: Boolean(cfg.qianfanApiKey),
      jevApiKeyConfigured: Boolean(cfg.jevApiKey),
      jevEnableImages: Boolean(cfg.jevApiKey && cfg.jevEnableImages),
      unsplashAccessKey: '',
      unsplashConfigured,
      planPrefs: userPlanPrefs,
      sharedByAdmin: true,
    };
  }

  return {
    amapWebServiceKey: '',
    amapWebServiceConfigured: amapWsConfigured,
    amapWebServiceKeyHint: keyHint(cfg.amapWebServiceKey),
    amapJsKey: cfg.amapJsKey || '',
    amapSecurityCode: cfg.amapSecurityCode || '',
    airlabsApiKey: '',
    airlabsApiKeyConfigured: Boolean(cfg.airlabsApiKey),
    airlabsApiKeyHint: keyHint(cfg.airlabsApiKey),
    aviationstackKey: '',
    aviationstackKeyConfigured: Boolean(cfg.aviationstackKey),
    aviationstackKeyHint: keyHint(cfg.aviationstackKey),
    flightApiConfigured: flightConfigured,
    llmBaseUrl: cfg.llmBaseUrl || '',
    llmModel: cfg.llmModel || '',
    llmApiKeyConfigured: llmConfigured,
    llmApiKeyHint: keyHint(cfg.llmApiKey),
    qianfanApiKeyConfigured: Boolean(cfg.qianfanApiKey),
    jevApiKeyConfigured: Boolean(cfg.jevApiKey),
    jevEnableImages: Boolean(cfg.jevEnableImages),
    qianfanApiKeyHint: keyHint(cfg.qianfanApiKey),
    jevBaseUrl: cfg.jevBaseUrl,
    jevModel: cfg.jevModel,
    jevApiKeyHint: keyHint(cfg.jevApiKey),
    unsplashAccessKey: '',
    unsplashConfigured,
    unsplashAccessKeyHint: keyHint(cfg.unsplashAccessKey),
    planPrefs: userPlanPrefs,
    sharedByAdmin: false,
  };
}

export function normalizeBaseUrl(raw: string): string {
  return String(raw || '').trim().replace(/\/+$/, '');
}

export function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export class PayloadTooLargeError extends Error {
  constructor(message = 'Payload too large') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

const unzip = promisify(gunzip);
const MAX_WIRE_BYTES = 4 * 1024 * 1024;

export function requestMediaType(headers: Headers): string {
  const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  const binaryType = headers.get('x-tripmap-content-type');
  return type === 'application/octet-stream' && binaryType ? binaryType.trim().toLowerCase() : type;
}

export async function readRequestBytes(req: Request, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(req.headers.get('content-length') || 0);
  if (contentLength > maxBytes) throw new PayloadTooLargeError();

  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export async function readRequestJson<T = Record<string, unknown>>(
  req: Request,
  maxBytes = 10 * 1024 * 1024
): Promise<T> {
  let bytes = await readRequestBytes(req, Math.min(maxBytes, MAX_WIRE_BYTES));
  if (requestMediaType(req.headers) === 'application/gzip') {
    try {
      bytes = await unzip(bytes, { maxOutputLength: maxBytes });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
        throw new PayloadTooLargeError();
      }
      throw new SyntaxError('Invalid compressed payload');
    }
  }
  return (bytes.length ? JSON.parse(bytes.toString('utf8')) : {}) as T;
}

export const API_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=()',
  'Cache-Control': 'no-store',
};

export function jsonResponse(
  status: number,
  body: unknown,
  options?: { setCookies?: string[]; headers?: HeadersInit }
): Response {
  const headers = new Headers(API_SECURITY_HEADERS);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (options?.headers) {
    new Headers(options.headers).forEach((value, key) => {
      headers.set(key, value);
    });
  }
  if (options?.setCookies) {
    for (const cookie of options.setCookies) {
      headers.append('Set-Cookie', cookie);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function parseOrError<T>(
  schema: ZodType<T>,
  raw: unknown
): { ok: true; data: T } | { ok: false; response: Response; message: string } {
  const result = schema.safeParse(raw);
  if (!result.success) {
    const message = formatZodIssues(result.error);
    return {
      ok: false,
      message,
      response: jsonResponse(400, { ok: false, error: message, message }),
    };
  }
  return { ok: true, data: result.data };
}

export function safeNextPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return fallback;
  }
  return trimmed;
}

/** Leave 20s of the 120s Vercel budget for startup, teardown and network overhead. */
export function modelTimeoutMs(startedAt: number): number {
  return process.env.VERCEL ? Math.max(1, 100_000 - (Date.now() - startedAt)) : 240_000;
}

export interface ApiRouteAuthContext {
  startedAt: number;
  req: Request;
  url: URL;
  auth: AuthenticatedContext;
  currentUser: AuthenticatedContext['user'];
  isAdmin: boolean;
}

export function checkOriginAndConfig(req: Request): Response | null {
  try {
    authSecret();
    const origin = authOrigin(req.headers);
    const reqOrigin = req.headers.get('origin');
    if (req.method !== 'GET' && req.method !== 'HEAD' && reqOrigin && reqOrigin !== origin) {
      return jsonResponse(403, { ok: false, error: '请求来源不匹配', message: '请求来源不匹配' });
    }
  } catch {
    return jsonResponse(503, {
      ok: false,
      authMisconfigured: true,
      message: '请检查 BETTER_AUTH_SECRET 和 APP_ORIGIN',
    });
  }
  return null;
}

export function handleRouteError(err: unknown): Response {
  if (err instanceof PayloadTooLargeError) {
    return jsonResponse(413, { ok: false, error: '请求体积过大', message: '请求体积过大' });
  }
  if (err instanceof SyntaxError) {
    return jsonResponse(400, { ok: false, error: '请求内容格式不正确', message: '请求内容格式不正确' });
  }
  console.error('[api] unhandled error', err);
  return jsonResponse(500, { ok: false, error: '服务器内部错误', message: '服务器内部错误' });
}

export async function withPublicRoute(
  req: Request,
  handler: (req: Request, url: URL, startedAt: number) => Promise<Response>
): Promise<Response> {
  const startedAt = Date.now();
  const guard = checkOriginAndConfig(req);
  if (guard) return guard;
  try {
    return await handler(req, new URL(req.url), startedAt);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function withAuthRoute(
  req: Request,
  handler: (ctx: ApiRouteAuthContext) => Promise<Response>
): Promise<Response> {
  const startedAt = Date.now();
  const guard = checkOriginAndConfig(req);
  if (guard) return guard;
  try {
    const auth = await getSessionContext(req.headers);
    if (!auth) {
      const bootstrap = await getAuthBootstrapState();
      return jsonResponse(bootstrap.misconfigured ? 503 : 401, {
        ok: false,
        authMisconfigured: bootstrap.misconfigured,
        authRequired: true,
        needsSetup: bootstrap.needsSetup,
        message: bootstrap.misconfigured
          ? '请配置 APP_ACCESS_CODE'
          : bootstrap.needsSetup
            ? '请先创建管理员账号以完成站点初始化'
            : '请先登录账号后再访问',
      });
    }
    return await handler({
      startedAt,
      req,
      url: new URL(req.url),
      auth,
      currentUser: auth.user,
      isAdmin: auth.user.role === 'admin',
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
