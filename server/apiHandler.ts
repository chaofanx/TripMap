import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodType } from 'zod';
import {
  amapRouteQuerySchema,
  amapSearchQuerySchema,
  amapTestQuerySchema,
  configSchema,
  expenseChangeSchema,
  flightLookupQuerySchema,
  flightTestQuerySchema,
  formatZodIssues,
  llmModelsSchema,
  llmRespondSchema,
  regeoQuerySchema,
  stateSchema,
  trainLookupQuerySchema,
  uploadSchema,
} from './schemas.js';
import { checkRateLimit } from './rateLimit.js';
import { saveExpenseChange } from './expenseChange.js';
import { getPrisma } from './prismaClient.js';
import {
  getAuthBootstrapState,
  getSessionContext,
} from './auth.js';
import {
  handleProtectedAccountRoutes,
  handlePublicAuthRoutes,
} from './authRoutes.js';
import {
  getStorageMode,
  loadSavedTrips,
  loadStoredConfig,
  loadUploadedImage,
  loadUserPlanPrefs,
  saveStoredConfig,
  saveTripsState,
  saveUploadedImage,
  saveUserPlanPrefs,
  type StoredConfig,
} from './storage.js';

/** Never send the LLM api key back to the page; hide all server-side API keys from non-admin members. */
function sanitizeConfigForClient(
  cfg: StoredConfig,
  isAdmin: boolean,
  userPlanPrefs?: Record<string, any>
) {
  const { llmApiKey, ...rest } = cfg;
  const key = typeof llmApiKey === 'string' ? llmApiKey : '';
  const planPrefs = userPlanPrefs ?? cfg.planPrefs;
  if (!isAdmin) {
    return {
      amapWebServiceKey: '',
      amapWebServiceConfigured: Boolean(cfg.amapWebServiceKey),
      amapJsKey: cfg.amapJsKey || '',
      amapSecurityCode: cfg.amapSecurityCode || '',
      airlabsApiKey: '',
      aviationstackKey: '',
      flightApiConfigured: Boolean(cfg.airlabsApiKey || cfg.aviationstackKey),
      llmBaseUrl: cfg.llmBaseUrl ? 'shared' : '',
      llmModel: cfg.llmModel || '',
      llmApiKeyConfigured: Boolean(key),
      llmApiKeyHint: '',
      planPrefs,
      sharedByAdmin: true,
    };
  }
  return {
    ...rest,
    amapWebServiceConfigured: Boolean(cfg.amapWebServiceKey),
    flightApiConfigured: Boolean(cfg.airlabsApiKey || cfg.aviationstackKey),
    llmApiKeyConfigured: Boolean(key),
    llmApiKeyHint: key ? `••••${key.slice(-4)}` : '',
    planPrefs,
    sharedByAdmin: false,
  };
}

function normalizeBaseUrl(raw: string): string {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function pickModelIds(data: any): string[] {
  const list: any[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
    ? data.models
    : [];
  const ids = list
    .map((m) => (typeof m === 'string' ? m : m?.id || m?.name || m?.model))
    .filter((x) => typeof x === 'string' && x)
    .map((x: string) => x.replace(/^models\//, ''));
  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
}

/** Pull the assistant text out of an OpenAI Responses payload (with a chat-completions fallback) */
function extractResponsesText(data: any): string {
  if (typeof data?.output_text === 'string' && data.output_text) return data.output_text;
  const parts: string[] = [];
  if (Array.isArray(data?.output)) {
    for (const item of data.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) {
          if ((c?.type === 'output_text' || c?.type === 'text') && typeof c.text === 'string') {
            parts.push(c.text);
          }
        }
      }
    }
  }
  if (parts.length) return parts.join('');
  const chat = data?.choices?.[0]?.message?.content;
  return typeof chat === 'string' ? chat : '';
}

function extractUpstreamError(data: any, fallback: string): string {
  const msg = data?.error?.message || data?.message || data?.error;
  return typeof msg === 'string' && msg ? msg : fallback;
}

class PayloadTooLargeError extends Error {
  constructor(message = 'Payload too large') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes = 10 * 1024 * 1024
): Promise<Record<string, any>> {
  const maybePreparsed = (req as { body?: unknown }).body;
  if (maybePreparsed !== undefined && maybePreparsed !== null) {
    if (typeof maybePreparsed === 'string') {
      return maybePreparsed ? JSON.parse(maybePreparsed) : {};
    }
    if (Buffer.isBuffer(maybePreparsed)) {
      const s = maybePreparsed.toString('utf-8');
      return s ? JSON.parse(s) : {};
    }
    if (typeof maybePreparsed === 'object') {
      return maybePreparsed as Record<string, any>;
    }
  }

  const raw = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new PayloadTooLargeError());
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function parseOr400<T>(res: ServerResponse, schema: ZodType<T>, data: unknown): T | null {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const message = `请求参数无效：${formatZodIssues(parsed.error)}`;
    sendJson(res, 400, { ok: false, error: message, message });
    return null;
  }
  return parsed.data;
}

function queryObject(url: URL): Record<string, string> {
  return Object.fromEntries(url.searchParams);
}

function enforceRateLimit(
  req: IncomingMessage,
  res: ServerResponse,
  name: string,
  limit: number,
  windowMs: number
): boolean {
  const result = checkRateLimit(req, name, limit, windowMs);
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    const message = `请求过于频繁，请 ${result.retryAfterSeconds} 秒后再试`;
    sendJson(res, 429, { ok: false, error: message, message });
    return false;
  }
  return true;
}

// WGS-84 to GCJ-02 helper for OSM fallback
function wgs84ToGcj02Server(lng: number, lat: number): [number, number] {
  const PI = Math.PI;
  const AXIS = 6378245.0;
  // biome-ignore lint/correctness/noPrecisionLoss: standard GCJ-02 offset constant
  const OFFSET = 0.00669342162296594323;
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) {
    return [lng, lat];
  }
  const transformLat = (x: number, y: number) => {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
    return ret;
  };
  const transformLng = (x: number, y: number) => {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
    ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
    ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
    return ret;
  };
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - OFFSET * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((AXIS * (1 - OFFSET)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((AXIS / sqrtMagic) * Math.cos(radLat) * PI);
  return [Number((lng + dLng).toFixed(6)), Number((lat + dLat).toFixed(6))];
}

function parseAmapPolyline(polyStr: string): [number, number][] {
  if (!polyStr) return [];
  const pts: [number, number][] = [];
  for (const pair of polyStr.split(';')) {
    const [lngS, latS] = pair.split(',');
    const lng = Number(lngS);
    const lat = Number(latS);
    if (!Number.isNaN(lng) && !Number.isNaN(lat)) {
      pts.push([lat, lng]);
    }
  }
  return pts;
}

function downsamplePolyline(pts: [number, number][], maxPoints = 180): [number, number][] {
  if (pts.length <= maxPoints) return pts;
  const step = (pts.length - 1) / (maxPoints - 1);
  const result: [number, number][] = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    result.push(pts[Math.round(i * step)]);
  }
  result.push(pts[pts.length - 1]);
  return result;
}

const TRAIN_CACHE_TTL_MS = 30 * 60 * 1000;
const trainLookupCache = new Map<
  string,
  { expiresAt: number; payload: Record<string, unknown> }
>();

function formatBeijingIsoDate(offsetDays = 0): string {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return now.toISOString().slice(0, 10);
}

function daysBetweenIso(a: string, b: string): number {
  const t1 = Date.parse(`${a}T00:00:00Z`);
  const t2 = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 999;
  return Math.round((t2 - t1) / 86400000);
}

function formatAmapRailTime(raw: unknown): string {
  const s = String(raw || '').trim();
  const colon = s.match(/^(\d{1,2}):(\d{2})$/);
  if (colon) return `${colon[1].padStart(2, '0')}:${colon[2]}`;
  const compact = s.match(/^(\d{2})(\d{2})$/);
  if (compact) return `${compact[1]}:${compact[2]}`;
  return '';
}

interface Normalized12306Result {
  trainNo: string;
  trainClassName: string;
  stops: Array<{
    stationName: string;
    arriveTime: string;
    startTime: string;
    arriveDayDiff: number;
    runningTime: string;
    stopoverTime: string;
  }>;
}

async function query12306TrainOnce(
  trainNo: string,
  isoDate: string
): Promise<{ result: Normalized12306Result | null; unreachable: boolean }> {
  const ymd = isoDate.replace(/-/g, '');
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  try {
    const searchResp = await fetch(
      `https://search.12306.cn/search/v1/train/search?keyword=${encodeURIComponent(
        trainNo
      )}&date=${encodeURIComponent(ymd)}`,
      {
        headers: { 'User-Agent': ua, Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!searchResp.ok) {
      return { result: null, unreachable: searchResp.status === 403 || searchResp.status >= 500 };
    }
    const searchData = (await searchResp.json()) as {
      status?: boolean;
      data?: Array<Record<string, unknown>>;
    };
    const list = Array.isArray(searchData.data) ? searchData.data : [];
    // 12306 search uses prefix match (e.g. Z1 returns Z15 first) -> require exact train code match
    const exact = list.find((item) => {
      const code = String(item.station_train_code || '').toUpperCase();
      return code === trainNo || code.split('/').includes(trainNo);
    });
    const internalTrainNo = String(exact?.train_no || '');
    if (!internalTrainNo) {
      return { result: null, unreachable: false };
    }

    const infoResp = await fetch(
      `https://kyfw.12306.cn/otn/queryTrainInfo/query?leftTicketDTO.train_no=${encodeURIComponent(
        internalTrainNo
      )}&leftTicketDTO.train_date=${encodeURIComponent(isoDate)}&rand_code=`,
      {
        headers: {
          'User-Agent': ua,
          Accept: 'application/json',
          Referer: 'https://kyfw.12306.cn/otn/queryTrainInfo/init',
        },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!infoResp.ok) {
      return { result: null, unreachable: infoResp.status === 403 || infoResp.status >= 500 };
    }
    const infoData = (await infoResp.json()) as {
      data?: { data?: Array<Record<string, unknown>> };
    };
    const rawStops = Array.isArray(infoData.data?.data) ? infoData.data!.data : [];
    if (rawStops.length < 2) {
      return { result: null, unreachable: false };
    }

    const stops = rawStops.map((row) => ({
      stationName: String(row.station_name || '').trim(),
      arriveTime: String(row.arrive_time || '----').trim(),
      startTime: String(row.start_time || '----').trim(),
      arriveDayDiff: Math.max(0, Number(row.arrive_day_diff) || 0),
      runningTime: String(row.running_time || '').trim(),
      stopoverTime: String(row.stopover_time || '').trim(),
    }));
    const trainClassName = String(rawStops[0]?.train_class_name || '').trim();
    return {
      result: {
        trainNo: String(exact?.station_train_code || trainNo).toUpperCase(),
        trainClassName,
        stops,
      },
      unreachable: false,
    };
  } catch {
    return { result: null, unreachable: true };
  }
}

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
        storageMode: getStorageMode(),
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

    // Serve uploaded screenshots from /uploads/*
    if (pathname.startsWith('/uploads/') && req.method === 'GET') {
      const filename = decodeURIComponent(pathname.slice('/uploads/'.length));
      const asset = await loadUploadedImage(filename);
      if (asset) {
        res.statusCode = 200;
        res.setHeader('Content-Type', asset.mimeType);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.end(asset.data);
        return true;
      }
      res.statusCode = 404;
      res.end('Not found');
      return true;
    }

    // 1. GET /api/state (per-user trips + shared site config)
    if (pathname === '/api/state' && req.method === 'GET') {
      const [savedTrips, config, userPlanPrefs] = await Promise.all([
        loadSavedTrips(currentUser.id),
        loadStoredConfig(),
        loadUserPlanPrefs(currentUser.id),
      ]);
      sendJson(res, 200, {
        workspaceId: currentUser.id,
        savedTrips,
        config: sanitizeConfigForClient(config, isAdmin, userPlanPrefs),
      });
      return true;
    }

    // 2. POST /api/state (per-user trips)
    if (pathname === '/api/state' && req.method === 'POST') {
      if (!enforceRateLimit(req, res, 'state-save', 240, 60_000)) return true;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, stateSchema, rawBody);
      if (!body) return true;
      const versions = await saveTripsState(currentUser.id, body);
      if (versions) sendJson(res, 200, { ok: true, versions });
      else sendJson(res, 409, { error: '行程或账本已变化，未保存本机修改。' });
      return true;
    }

    if (pathname === '/api/expense' && req.method === 'POST') {
      if (!enforceRateLimit(req, res, 'expense-save', 120, 60_000)) return true;
      const change = parseOr400(res, expenseChangeSchema, await readJsonBody(req));
      if (!change) return true;
      const result = await saveExpenseChange(getPrisma().tripRecord, currentUser.id, change);
      if (result) sendJson(res, 200, { ok: true, ...result });
      else sendJson(res, 409, { error: '账本已变化或已达上限，请刷新行程后核对。' });
      return true;
    }

    // 3. POST /api/config (admins edit shared keys; members may only save personal planPrefs)
    if (pathname === '/api/config' && req.method === 'POST') {
      if (!enforceRateLimit(req, res, 'config-save', 60, 60_000)) return true;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, configSchema, rawBody);
      if (!body) return true;

      const touchesSharedKeys =
        body.amapWebServiceKey !== undefined ||
        body.amapJsKey !== undefined ||
        body.amapSecurityCode !== undefined ||
        body.airlabsApiKey !== undefined ||
        body.aviationstackKey !== undefined ||
        body.llmBaseUrl !== undefined ||
        body.llmModel !== undefined ||
        body.llmApiKey !== undefined ||
        body.clearLlmApiKey !== undefined;

      if (!isAdmin) {
        if (touchesSharedKeys && !body.planPrefs) {
          sendJson(res, 403, {
            ok: false,
            error: '仅管理员可修改站点共享 API 密钥配置',
            message: '仅管理员可修改站点共享 API 密钥配置',
          });
          return true;
        }
        if (body.planPrefs) {
          await saveUserPlanPrefs(currentUser.id, body.planPrefs);
        }
        const [savedCfg, userPrefs] = await Promise.all([
          loadStoredConfig(),
          loadUserPlanPrefs(currentUser.id),
        ]);
        sendJson(res, 200, {
          ok: true,
          config: sanitizeConfigForClient(savedCfg, false, userPrefs),
        });
        return true;
      }

      const prev = await loadStoredConfig();
      const nextConfig: StoredConfig = {
        ...prev,
        amapWebServiceKey: String(body.amapWebServiceKey ?? prev.amapWebServiceKey ?? '').trim(),
        amapJsKey: String(body.amapJsKey ?? prev.amapJsKey ?? '').trim(),
        amapSecurityCode: String(body.amapSecurityCode ?? prev.amapSecurityCode ?? '').trim(),
        airlabsApiKey: String(body.airlabsApiKey ?? prev.airlabsApiKey ?? '').trim(),
        aviationstackKey: String(body.aviationstackKey ?? prev.aviationstackKey ?? '').trim(),
        llmBaseUrl: normalizeBaseUrl(body.llmBaseUrl ?? prev.llmBaseUrl ?? ''),
        llmModel: String(body.llmModel ?? prev.llmModel ?? '').trim(),
      };
      if (body.planPrefs) {
        nextConfig.planPrefs = body.planPrefs;
        await saveUserPlanPrefs(currentUser.id, body.planPrefs);
      }
      if (body.clearLlmApiKey) {
        nextConfig.llmApiKey = '';
      } else if (body.llmApiKey && body.llmApiKey.trim()) {
        nextConfig.llmApiKey = body.llmApiKey.trim();
      }
      await saveStoredConfig(nextConfig);
      const userPrefs = await loadUserPlanPrefs(currentUser.id);
      sendJson(res, 200, {
        ok: true,
        config: sanitizeConfigForClient(nextConfig, true, userPrefs),
      });
      return true;
    }

    // 3.1 POST /api/llm/models -> GET {base}/models (admin only)
    if (pathname === '/api/llm/models' && req.method === 'POST') {
      if (!isAdmin) {
        sendJson(res, 403, { ok: false, message: '仅管理员可测试与配置 LLM 模型' });
        return true;
      }
      if (!enforceRateLimit(req, res, 'llm-api', 30, 60_000)) return true;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, llmModelsSchema, rawBody);
      if (!body) return true;
      const saved = await loadStoredConfig();
      const baseUrl = normalizeBaseUrl(body.baseUrl || saved.llmBaseUrl || '');
      const apiKey = String(body.apiKey || saved.llmApiKey || '').trim();
      if (!baseUrl || !isHttpUrl(baseUrl)) {
        sendJson(res, 200, {
          ok: false,
          message: '请先填写合法的 base_url（以 http:// 或 https:// 开头，通常以 /v1 结尾）',
        });
        return true;
      }
      if (!apiKey) {
        sendJson(res, 200, { ok: false, message: '请先填写 api_key' });
        return true;
      }
      try {
        const resp = await fetch(`${baseUrl}/models`, {
          headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(20000),
        });
        const text = await resp.text();
        let data: any = null;
        try {
          data = JSON.parse(text);
        } catch {
          // non-JSON body
        }
        if (!resp.ok) {
          const hint =
            resp.status === 401 || resp.status === 403
              ? 'api_key 无效或无权限'
              : resp.status === 404
              ? '找不到 /models，请检查 base_url 是否应带 /v1；也可以直接手填模型名'
              : `服务端返回 ${resp.status}`;
          sendJson(res, 200, {
            ok: false,
            message: `${hint}：${extractUpstreamError(data, text.slice(0, 160))}`,
          });
          return true;
        }
        const models = pickModelIds(data);
        if (models.length === 0) {
          sendJson(res, 200, {
            ok: false,
            message: '接口可访问但没有返回模型列表，请直接手填模型名',
          });
          return true;
        }
        sendJson(res, 200, { ok: true, models });
        return true;
      } catch (e) {
        sendJson(res, 200, {
          ok: false,
          message: `请求失败：${e instanceof Error ? e.message : '网络异常'}`,
        });
        return true;
      }
    }

    // 3.2 POST /api/llm/respond -> POST {base}/responses
    if (pathname === '/api/llm/respond' && req.method === 'POST') {
      if (!enforceRateLimit(req, res, 'llm-api', 30, 60_000)) return true;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, llmRespondSchema, rawBody);
      if (!body) return true;
      const saved = await loadStoredConfig();
      const baseUrl = normalizeBaseUrl(
        (isAdmin ? body.baseUrl : '') || saved.llmBaseUrl || ''
      );
      const apiKey = String((isAdmin ? body.apiKey : '') || saved.llmApiKey || '').trim();
      const model = String((isAdmin ? body.model : '') || saved.llmModel || '').trim();
      if (!baseUrl || !apiKey || !model) {
        sendJson(res, 200, {
          ok: false,
          message: '尚未配置 LLM：请先在「API 数据源 → LLM 模型」里填写 base_url、api_key 并选择模型',
        });
        return true;
      }
      if (!isHttpUrl(baseUrl)) {
        sendJson(res, 200, { ok: false, message: 'base_url 格式不正确' });
        return true;
      }

      const timeoutMs = process.env.VERCEL ? 56000 : 240000;
      const callOnce = async (jsonMode: boolean) => {
        const payload: Record<string, unknown> = {
          model,
          instructions: String(body.instructions || ''),
          input: String(body.input || ''),
        };
        if (jsonMode) payload.text = { format: { type: 'json_object' } };
        const resp = await fetch(`${baseUrl}/responses`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const raw = await resp.text();
        let data: any = null;
        try {
          data = JSON.parse(raw);
        } catch {
          // non-JSON body
        }
        return { resp, raw, data };
      };

      try {
        let attempt = await callOnce(Boolean(body.jsonMode));
        if (!attempt.resp.ok && body.jsonMode && attempt.resp.status === 400) {
          attempt = await callOnce(false);
        }
        const { resp, raw, data } = attempt;
        if (!resp.ok) {
          const hint =
            resp.status === 401 || resp.status === 403
              ? 'api_key 无效或无权限'
              : resp.status === 404
              ? '找不到 /responses 接口，请确认服务支持 OpenAI Responses API 且 base_url 正确'
              : resp.status === 429
              ? '触发限流或额度不足'
              : `服务端返回 ${resp.status}`;
          sendJson(res, 200, {
            ok: false,
            message: `${hint}：${extractUpstreamError(data, raw.slice(0, 200))}`,
          });
          return true;
        }
        if (data?.status === 'failed' || data?.error) {
          sendJson(res, 200, {
            ok: false,
            message: `模型调用失败：${extractUpstreamError(data, '未知错误')}`,
          });
          return true;
        }
        const text = extractResponsesText(data);
        if (!text) {
          sendJson(res, 200, {
            ok: false,
            message:
              data?.status === 'incomplete'
                ? '模型输出被截断（incomplete），可换一个输出上限更大的模型或减少规划天数后重试'
                : '模型没有返回文本内容',
          });
          return true;
        }
        sendJson(res, 200, { ok: true, text, model: data?.model || model });
        return true;
      } catch (e) {
        sendJson(res, 200, {
          ok: false,
          message: `请求失败：${e instanceof Error ? e.message : '网络异常'}`,
        });
        return true;
      }
    }

    // 4. POST /api/upload (base64 dataUrl image, max 4MB decoded)
    if (pathname === '/api/upload' && req.method === 'POST') {
      if (!enforceRateLimit(req, res, 'upload', 30, 60_000)) return true;
      const rawBody = await readJsonBody(req, 6 * 1024 * 1024);
      const body = parseOr400(res, uploadSchema, rawBody);
      if (!body) return true;
      const dataUrl = body.dataUrl;
      const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
      if (!match) {
        sendJson(res, 400, { ok: false, error: '仅支持 PNG/JPG/WebP/GIF 图片' });
        return true;
      }
      const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
      const mimeType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
      const buf = Buffer.from(match[2], 'base64');
      const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
        sendJson(res, 413, { ok: false, error: '单张图片大小不能超过 4MB' });
        return true;
      }
      const filename = `guide_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const url = await saveUploadedImage(filename, mimeType, buf, currentUser.id);
      sendJson(res, 200, { ok: true, url });
      return true;
    }

    const storedCfg = await loadStoredConfig();
    if (!enforceRateLimit(req, res, 'external-api', 240, 60_000)) return true;

    // 4.5 GET /api/flight/test (admin only)
    if (pathname === '/api/flight/test' && req.method === 'GET') {
      if (!isAdmin) {
        sendJson(res, 403, { ok: false, message: '仅管理员可测试航班 API Key' });
        return true;
      }
      const query = parseOr400(res, flightTestQuerySchema, queryObject(parsedUrl));
      if (!query) return true;
      const provider = query.provider;
      const testKey = query.key;
      if (!testKey) {
        sendJson(res, 400, { ok: false, message: '请先填入航班 API Key' });
        return true;
      }
      try {
        if (provider === 'airlabs') {
          const resp = await fetch(
            `https://airlabs.co/api/v9/schedules?flight_iata=MU5101&api_key=${encodeURIComponent(
              testKey
            )}`,
            { signal: AbortSignal.timeout(9000) }
          );
          const data = (await resp.json()) as { error?: { message?: string }; response?: unknown[] };
          if (data.error) {
            sendJson(res, 200, {
              ok: false,
              message: `AirLabs 验证失败：${data.error.message || 'Key 无效'}`,
            });
            return true;
          }
          sendJson(res, 200, {
            ok: true,
            message: 'AirLabs 航班时刻 API 连接成功！现在输入航班号即可自动获取起降时间与航站楼',
          });
          return true;
        } else {
          const resp = await fetch(
            `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(
              testKey
            )}&flight_iata=MU5101&limit=1`,
            { signal: AbortSignal.timeout(9000) }
          );
          const data = (await resp.json()) as { error?: { message?: string }; data?: unknown[] };
          if (data.error) {
            sendJson(res, 200, {
              ok: false,
              message: `Aviationstack 验证失败：${data.error.message || 'Key 无效'}`,
            });
            return true;
          }
          sendJson(res, 200, {
            ok: true,
            message: 'Aviationstack 航班时刻 API 连接成功！',
          });
          return true;
        }
      } catch (e) {
        sendJson(res, 200, {
          ok: false,
          message: `请求航班接口超时或网络异常：${e instanceof Error ? e.message : '未知错误'}`,
        });
        return true;
      }
    }

    // 4.6 GET /api/flight/lookup?flightNo=MU5655&date=2027-01-01
    if (pathname === '/api/flight/lookup' && req.method === 'GET') {
      const query = parseOr400(res, flightLookupQuerySchema, queryObject(parsedUrl));
      if (!query) return true;
      const rawFlightNo = query.flightNo.toUpperCase().replace(/\s+/g, '');
      if (!rawFlightNo) {
        sendJson(res, 400, { ok: false, reason: 'empty_flight_no' });
        return true;
      }

      const airlabsKey = storedCfg.airlabsApiKey?.trim();
      const avStackKey = storedCfg.aviationstackKey?.trim();

      if (airlabsKey) {
        try {
          const schedResp = await fetch(
            `https://airlabs.co/api/v9/schedules?flight_iata=${encodeURIComponent(
              rawFlightNo
            )}&api_key=${encodeURIComponent(airlabsKey)}`,
            { signal: AbortSignal.timeout(9000) }
          );
          const schedData = (await schedResp.json()) as {
            response?: Array<Record<string, any>>;
          };
          let item = Array.isArray(schedData.response) ? schedData.response[0] : null;

          if (!item) {
            const singleResp = await fetch(
              `https://airlabs.co/api/v9/flight?flight_iata=${encodeURIComponent(
                rawFlightNo
              )}&api_key=${encodeURIComponent(airlabsKey)}`,
              { signal: AbortSignal.timeout(9000) }
            );
            const singleData = (await singleResp.json()) as {
              response?: Record<string, any>;
            };
            if (singleData.response && singleData.response.dep_iata) {
              item = singleData.response;
            }
          }

          if (item && (item.dep_time || item.arr_time || item.dep_iata)) {
            const extractHHmm = (val: unknown) => {
              const s = String(val || '');
              const m = s.match(/(\d{2}:\d{2})/);
              return m ? m[1] : '';
            };
            sendJson(res, 200, {
              ok: true,
              source: 'airlabs',
              flight: {
                flightNo: String(item.flight_iata || rawFlightNo).toUpperCase(),
                depIata: String(item.dep_iata || '').toUpperCase(),
                depTerminal: item.dep_terminal
                  ? `T${String(item.dep_terminal).replace(/^T/i, '')}`
                  : '',
                depTime: extractHHmm(item.dep_time),
                arrIata: String(item.arr_iata || '').toUpperCase(),
                arrTerminal: item.arr_terminal
                  ? `T${String(item.arr_terminal).replace(/^T/i, '')}`
                  : '',
                arrTime: extractHHmm(item.arr_time),
                durationMinutes: Number(item.duration) || 0,
                airlineName: String(item.airline_name || ''),
              },
            });
            return true;
          }
        } catch {
          // fall through
        }
      }

      if (avStackKey) {
        try {
          const avResp = await fetch(
            `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(
              avStackKey
            )}&flight_iata=${encodeURIComponent(rawFlightNo)}&limit=3`,
            { signal: AbortSignal.timeout(9000) }
          );
          const avData = (await avResp.json()) as {
            data?: Array<Record<string, any>>;
          };
          const item = Array.isArray(avData.data) ? avData.data[0] : null;
          if (item && (item.departure || item.arrival)) {
            const extractHHmm = (val: unknown) => {
              const s = String(val || '');
              const m = s.match(/T(\d{2}:\d{2})/);
              return m ? m[1] : '';
            };
            sendJson(res, 200, {
              ok: true,
              source: 'aviationstack',
              flight: {
                flightNo: String(item.flight?.iata || rawFlightNo).toUpperCase(),
                depIata: String(item.departure?.iata || '').toUpperCase(),
                depTerminal: item.departure?.terminal
                  ? `T${String(item.departure.terminal).replace(/^T/i, '')}`
                  : '',
                depTime: extractHHmm(item.departure?.scheduled),
                arrIata: String(item.arrival?.iata || '').toUpperCase(),
                arrTerminal: item.arrival?.terminal
                  ? `T${String(item.arrival.terminal).replace(/^T/i, '')}`
                  : '',
                arrTime: extractHHmm(item.arrival?.scheduled),
                durationMinutes: 0,
                airlineName: String(item.airline?.name || ''),
              },
            });
            return true;
          }
        } catch {
          // fall through
        }
      }

      sendJson(res, 200, {
        ok: false,
        reason: airlabsKey || avStackKey ? 'not_found' : 'no_flight_key',
      });
      return true;
    }

    const queryKey = isAdmin ? parsedUrl.searchParams.get('key')?.trim() : '';
    const wsKey = queryKey || storedCfg.amapWebServiceKey;

    // 4.7 GET /api/train/lookup?trainNo=G1654&date=2027-01-01&depCity=上海&arrCity=泉州&depLoc=...&arrLoc=...
    if (pathname === '/api/train/lookup' && req.method === 'GET') {
      const query = parseOr400(res, trainLookupQuerySchema, queryObject(parsedUrl));
      if (!query) return true;
      const rawTrainNo = query.trainNo
        .toUpperCase()
        .replace(/\s+/g, '')
        .replace(/次$/, '');
      if (!rawTrainNo) {
        sendJson(res, 400, { ok: false, reason: 'empty_train_no' });
        return true;
      }

      const todayIso = formatBeijingIsoDate(0);
      const tomorrowIso = formatBeijingIsoDate(1);
      const reqDateRaw = query.date;
      const reqDate = /^\d{4}-\d{2}-\d{2}$/.test(reqDateRaw) ? reqDateRaw : tomorrowIso;
      const depCity = query.depCity;
      const arrCity = query.arrCity;
      const depLoc = query.depLoc;
      const arrLoc = query.arrLoc;

      const cacheKey = `${rawTrainNo}_${reqDate}`;
      const cached = trainLookupCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        sendJson(res, 200, cached.payload);
        return true;
      }

      // Engine 1: 12306 public timetable (with automatic reference-date fallback for >14d future dates)
      const diffFromToday = daysBetweenIso(todayIso, reqDate);
      let isReferenceSchedule = false;
      let queryDate = reqDate;
      if (diffFromToday > 14 || diffFromToday < -1) {
        queryDate = tomorrowIso;
        isReferenceSchedule = true;
      }

      let unreachable = false;
      const firstTry = await query12306TrainOnce(rawTrainNo, queryDate);
      unreachable = firstTry.unreachable;
      let found12306 = firstTry.result;

      if (!found12306 && !unreachable && !isReferenceSchedule && queryDate !== tomorrowIso) {
        const refTry = await query12306TrainOnce(rawTrainNo, tomorrowIso);
        unreachable = refTry.unreachable;
        if (refTry.result) {
          found12306 = refTry.result;
          isReferenceSchedule = true;
        }
      }

      if (found12306) {
        const payload = {
          ok: true,
          source: '12306',
          isReferenceSchedule,
          train: found12306,
        };
        if (trainLookupCache.size > 200) {
          const oldestKey = trainLookupCache.keys().next().value;
          if (oldestKey) trainLookupCache.delete(oldestKey);
        }
        trainLookupCache.set(cacheKey, {
          expiresAt: Date.now() + TRAIN_CACHE_TTL_MS,
          payload,
        });
        sendJson(res, 200, payload);
        return true;
      }

      // Engine 2: AMap v3 cross-city railway fallback (works reliably from Vercel overseas regions)
      let amapHint: {
        depStation?: string;
        arrStation?: string;
        durationMinutes?: number;
        cost?: number;
        sampleTrainNo?: string;
      } | null = null;

      if (wsKey && depLoc && arrLoc && depCity && arrCity && depCity !== arrCity) {
        try {
          const amapUrl =
            `https://restapi.amap.com/v3/direction/transit/integrated?key=${encodeURIComponent(
              wsKey
            )}&origin=${encodeURIComponent(depLoc)}&destination=${encodeURIComponent(
              arrLoc
            )}&city=${encodeURIComponent(depCity)}&cityd=${encodeURIComponent(
              arrCity
            )}&strategy=0&extensions=all`;
          const amapResp = await fetch(amapUrl, { signal: AbortSignal.timeout(7000) });
          const amapData = (await amapResp.json()) as {
            status?: string;
            route?: {
              transits?: Array<{
                segments?: Array<{
                  railway?: {
                    trip?: string;
                    name?: string;
                    type?: string;
                    time?: string;
                    departure_stop?: { name?: string; time?: string };
                    arrival_stop?: { name?: string; time?: string };
                    spaces?: Array<{ cost?: string }>;
                    alters?: Array<{ name?: string }>;
                  };
                }>;
              }>;
            };
          };

          if (amapData.status === '1' && Array.isArray(amapData.route?.transits)) {
            for (const transit of amapData.route.transits) {
              for (const seg of transit.segments || []) {
                const rail = seg.railway;
                if (!rail || !rail.trip) continue;
                const tripCode = String(rail.trip).toUpperCase().trim();
                const depName = String(rail.departure_stop?.name || '').trim();
                const arrName = String(rail.arrival_stop?.name || '').trim();
                const depTime = formatAmapRailTime(rail.departure_stop?.time);
                const arrTime = formatAmapRailTime(rail.arrival_stop?.time);
                const durationMinutes = Math.max(
                  10,
                  Math.round((Number(rail.time) || 0) / 60)
                );
                const spaceCosts = (rail.spaces || [])
                  .map((sp) => Number(sp.cost))
                  .filter((n) => !Number.isNaN(n) && n > 0);
                const minCost =
                  spaceCosts.length > 0 ? Math.round(Math.min(...spaceCosts)) : undefined;

                if (!amapHint && depName && arrName && durationMinutes > 0) {
                  amapHint = {
                    depStation: depName,
                    arrStation: arrName,
                    durationMinutes,
                    cost: minCost,
                    sampleTrainNo: tripCode,
                  };
                }

                if (tripCode === rawTrainNo || tripCode.split('/').includes(rawTrainNo)) {
                  sendJson(res, 200, {
                    ok: true,
                    source: 'amap_rail',
                    isReferenceSchedule: true,
                    train: {
                      trainNo: tripCode,
                      trainClassName: String(rail.type || ''),
                      depStation: depName,
                      arrStation: arrName,
                      depTime,
                      arrTime,
                      durationMinutes,
                      cost: minCost,
                    },
                  });
                  return true;
                }
              }
            }
          }
        } catch {
          // ignore AMap fallback error
        }
      }

      sendJson(res, 200, {
        ok: false,
        reason: unreachable ? '12306_unreachable' : 'not_found',
        amapHint,
      });
      return true;
    }

    // 5. GET /api/amap/test (admin only)
    if (pathname === '/api/amap/test' && req.method === 'GET') {
      if (!isAdmin) {
        sendJson(res, 403, { ok: false, error: '仅管理员可测试高德 API Key' });
        return true;
      }
      const query = parseOr400(res, amapTestQuerySchema, queryObject(parsedUrl));
      if (!query) return true;
      if (!wsKey) {
        sendJson(res, 400, { ok: false, error: '请先输入高德 Web服务 Key' });
        return true;
      }
      const url = `https://restapi.amap.com/v3/config/district?keywords=${encodeURIComponent(
        '泉州'
      )}&subdistrict=0&key=${encodeURIComponent(wsKey)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const data = (await resp.json()) as Record<string, unknown>;
      if (data.status === '1') {
        sendJson(res, 200, {
          ok: true,
          message: '高德 Web服务 Key 连接成功！可精确搜索全国小众店与规划路线',
        });
        return true;
      }
      const infocode = String(data.infocode || '');
      let hint = `高德返回错误：${data.info || '未知错误'} (${infocode})`;
      if (infocode === '10009' || String(data.info).includes('PLAT_NOMATCH')) {
        hint =
          '检测到该 Key 是「Web端 (JS API)」平台类型！你有两个选择：① 在高德后台新建一个选择「Web服务」平台的 Key（最推荐，只需填上面一栏）；② 将此 Key 填入下方「Web端 JS API Key + 安全密钥」栏。';
      } else if (infocode === '10001') {
        hint = 'Key 无效或尚未生效，请检查是否复制完整（前后不要有多余空格）。';
      }
      sendJson(res, 200, { ok: false, infocode, info: data.info, hint });
      return true;
    }

    // 6. GET /api/amap/search
    if (pathname === '/api/amap/search' && req.method === 'GET') {
      const query = parseOr400(res, amapSearchQuerySchema, queryObject(parsedUrl));
      if (!query) return true;
      const keywords = query.keywords;
      const city = query.city;
      const citylimit = query.citylimit;
      if (!keywords) {
        sendJson(res, 200, { ok: true, items: [] });
        return true;
      }

      if (wsKey) {
        const amapUrl = new URL('https://restapi.amap.com/v3/place/text');
        amapUrl.searchParams.set('key', wsKey);
        amapUrl.searchParams.set('keywords', keywords);
        if (city) amapUrl.searchParams.set('city', city);
        amapUrl.searchParams.set('citylimit', citylimit ? 'true' : 'false');
        amapUrl.searchParams.set('offset', '15');
        amapUrl.searchParams.set('page', '1');
        amapUrl.searchParams.set('extensions', 'all');

        const resp = await fetch(amapUrl.toString(), { signal: AbortSignal.timeout(9000) });
        const data = (await resp.json()) as {
          status?: string;
          pois?: Array<Record<string, unknown>>;
        };

        if (data.status === '1' && Array.isArray(data.pois)) {
          const items = data.pois
            .map((poi) => {
              const loc = String(poi.location || '');
              const [lngS, latS] = loc.split(',');
              const lng = Number(lngS);
              const lat = Number(latS);
              if (Number.isNaN(lng) || Number.isNaN(lat)) return null;
              const bizExt = (poi.biz_ext || {}) as Record<string, unknown>;
              const rawCost = Number(bizExt.cost);
              return {
                id: String(poi.id || `${lng}_${lat}`),
                name: String(poi.name || keywords),
                address: typeof poi.address === 'string' ? poi.address : String(poi.adname || ''),
                district: `${poi.cityname || ''}${poi.adname || ''}`,
                city: String(poi.cityname || city),
                lng,
                lat,
                rawType: String(poi.type || ''),
                typecode: String(poi.typecode || ''),
                cost: !Number.isNaN(rawCost) && rawCost > 0 ? Math.round(rawCost) : undefined,
                source: 'amap',
              };
            })
            .filter(Boolean);
          sendJson(res, 200, { ok: true, source: 'amap', items });
          return true;
        }
      }

      // Zero-key fallback: OpenStreetMap Nominatim (China) -> GCJ-02
      try {
        const q = city && !keywords.includes(city) ? `${city} ${keywords}` : keywords;
        const osmUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=cn&limit=10&accept-language=zh-CN&q=${encodeURIComponent(
          q
        )}`;
        const osmResp = await fetch(osmUrl, {
          headers: { 'User-Agent': 'TripMap-Itinerary-Planner/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        const osmData = (await osmResp.json()) as Array<Record<string, unknown>>;
        if (Array.isArray(osmData)) {
          const items = osmData
            .map((item) => {
              const wgsLng = Number(item.lon);
              const wgsLat = Number(item.lat);
              if (Number.isNaN(wgsLng) || Number.isNaN(wgsLat)) return null;
              const [lng, lat] = wgs84ToGcj02Server(wgsLng, wgsLat);
              const display = String(item.display_name || '');
              const shortName = String(item.name || display.split(',')[0] || keywords);
              return {
                id: `osm_${item.place_id}`,
                name: shortName,
                address: display.split(',').slice(0, 3).join(' · '),
                district: city,
                city,
                lng,
                lat,
                rawType: `${item.category || ''} ${item.type || ''}`,
                typecode: '',
                source: 'osm',
              };
            })
            .filter(Boolean);
          sendJson(res, 200, { ok: true, source: 'osm', items });
          return true;
        }
      } catch {
        // Ignore OSM network timeout
      }

      sendJson(res, 200, {
        ok: true,
        source: 'none',
        items: [],
        notice: '未配置高德 Key 且开源搜索暂不可达，建议右上角配置免费高德 Key 或使用地图直接点击打点',
      });
      return true;
    }

    // 7. GET /api/amap/regeo
    if (pathname === '/api/amap/regeo' && req.method === 'GET') {
      const query = parseOr400(res, regeoQuerySchema, queryObject(parsedUrl));
      if (!query) return true;
      const lng = query.lng;
      const lat = query.lat;
      if (wsKey) {
        const url = `https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(
          wsKey
        )}&location=${lng.toFixed(6)},${lat.toFixed(6)}&extensions=base`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
        const data = (await resp.json()) as {
          status?: string;
          regeocode?: {
            formatted_address?: string;
            addressComponent?: { city?: string | unknown[]; province?: string; district?: string };
          };
        };
        if (data.status === '1' && data.regeocode) {
          const addr = String(data.regeocode.formatted_address || '');
          const comp = data.regeocode.addressComponent || {};
          const district = `${typeof comp.city === 'string' ? comp.city : comp.province || ''}${
            comp.district || ''
          }`;
          sendJson(res, 200, { ok: true, address: addr, district });
          return true;
        }
      }
      sendJson(res, 200, {
        ok: true,
        address: `地图选点 (${lng.toFixed(4)}, ${lat.toFixed(4)})`,
        district: '',
      });
      return true;
    }

    // 8. GET /api/amap/route
    if (pathname === '/api/amap/route' && req.method === 'GET') {
      const query = parseOr400(res, amapRouteQuerySchema, queryObject(parsedUrl));
      if (!query) return true;
      const mode = query.mode;
      const origin = query.origin;
      const destination = query.destination;
      const city = query.city;

      if (!wsKey || !origin || !destination) {
        sendJson(res, 200, { ok: false, reason: 'no_key' });
        return true;
      }

      if (mode === 'taxi') {
        const url = `https://restapi.amap.com/v3/direction/driving?key=${encodeURIComponent(
          wsKey
        )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
          destination
        )}&extensions=all&strategy=0`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await resp.json()) as {
          status?: string;
          route?: {
            taxi_cost?: string;
            paths?: Array<{
              distance?: string;
              duration?: string;
              steps?: Array<{ polyline?: string }>;
            }>;
          };
        };
        const firstPath = data.route?.paths?.[0];
        if (data.status === '1' && firstPath) {
          const poly: [number, number][] = [];
          for (const step of firstPath.steps || []) {
            poly.push(...parseAmapPolyline(step.polyline || ''));
          }
          const distanceMeters = Number(firstPath.distance) || 0;
          const durationMinutes = Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60));
          const taxiCost = Math.round(Number(data.route?.taxi_cost) || 0);
          sendJson(res, 200, {
            ok: true,
            distanceMeters,
            durationMinutes,
            estimatedTaxiCost: taxiCost > 0 ? taxiCost : undefined,
            autoSummary: taxiCost > 0 ? `高德驾车路线 · 预估打车约 ¥${taxiCost}` : '高德驾车实时路线',
            polyline: downsamplePolyline(poly),
          });
          return true;
        }
      } else if (mode === 'walk') {
        const url = `https://restapi.amap.com/v3/direction/walking?key=${encodeURIComponent(
          wsKey
        )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await resp.json()) as {
          status?: string;
          route?: {
            paths?: Array<{
              distance?: string;
              duration?: string;
              steps?: Array<{ polyline?: string }>;
            }>;
          };
        };
        const firstPath = data.route?.paths?.[0];
        if (data.status === '1' && firstPath) {
          const poly: [number, number][] = [];
          for (const step of firstPath.steps || []) {
            poly.push(...parseAmapPolyline(step.polyline || ''));
          }
          sendJson(res, 200, {
            ok: true,
            distanceMeters: Number(firstPath.distance) || 0,
            durationMinutes: Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60)),
            autoSummary: '高德步行导航路线',
            polyline: downsamplePolyline(poly),
          });
          return true;
        }
      } else if (mode === 'transit') {
        const url = `https://restapi.amap.com/v3/direction/transit/integrated?key=${encodeURIComponent(
          wsKey
        )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
          destination
        )}&city=${encodeURIComponent(city)}&strategy=0`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await resp.json()) as {
          status?: string;
          route?: {
            taxi_cost?: string;
            transits?: Array<{
              cost?: string;
              duration?: string;
              distance?: string;
              walking_distance?: string;
              segments?: Array<{
                walking?: { steps?: Array<{ polyline?: string }> };
                bus?: {
                  buslines?: Array<{
                    name?: string;
                    polyline?: string;
                  }>;
                };
                railway?: { name?: string };
              }>;
            }>;
          };
        };
        const firstTransit = data.route?.transits?.[0];
        if (data.status === '1' && firstTransit) {
          const poly: [number, number][] = [];
          const lineNames: string[] = [];
          for (const seg of firstTransit.segments || []) {
            for (const wStep of seg.walking?.steps || []) {
              poly.push(...parseAmapPolyline(wStep.polyline || ''));
            }
            const mainBus = seg.bus?.buslines?.[0];
            if (mainBus) {
              const cleanName = String(mainBus.name || '').replace(/\(.*?\)/g, '').trim();
              if (cleanName) lineNames.push(cleanName);
              poly.push(...parseAmapPolyline(mainBus.polyline || ''));
            }
            if (seg.railway?.name) {
              lineNames.push(seg.railway.name);
            }
          }
          const transitCost = Math.round(Number(firstTransit.cost) || 0);
          const walkM = Number(firstTransit.walking_distance) || 0;
          const summary =
            lineNames.length > 0
              ? `${lineNames.join(' → ')}${walkM > 0 ? `（含步行 ${walkM}m）` : ''}`
              : '同城公共交通方案';
          sendJson(res, 200, {
            ok: true,
            distanceMeters: Number(firstTransit.distance) || 0,
            durationMinutes: Math.max(1, Math.round((Number(firstTransit.duration) || 60) / 60)),
            cost: transitCost > 0 ? transitCost : undefined,
            estimatedTaxiCost: Math.round(Number(data.route?.taxi_cost) || 0) || undefined,
            autoSummary: summary,
            polyline: downsamplePolyline(poly),
          });
          return true;
        }
      }

      sendJson(res, 200, { ok: false, reason: 'no_route' });
      return true;
    }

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
