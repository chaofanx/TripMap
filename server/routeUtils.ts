import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodType } from 'zod';
import { formatZodIssues } from './schemas.js';
import { checkRateLimit } from './rateLimit.js';
import type { StoredConfig } from './storage.js';

/** Never send the LLM api key back to the page; hide all server-side API keys from non-admin members. */
export function sanitizeConfigForClient(
  cfg: StoredConfig,
  isAdmin: boolean,
  userPlanPrefs?: Record<string, any>
) {
  const { llmApiKey, ...rest } = cfg;
  const key = typeof llmApiKey === 'string' ? llmApiKey : '';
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
      planPrefs: userPlanPrefs,
      sharedByAdmin: true,
    };
  }
  return {
    ...rest,
    amapWebServiceConfigured: Boolean(cfg.amapWebServiceKey),
    flightApiConfigured: Boolean(cfg.airlabsApiKey || cfg.aviationstackKey),
    llmApiKeyConfigured: Boolean(key),
    llmApiKeyHint: key ? `••••${key.slice(-4)}` : '',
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

export async function readJsonBody(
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

export function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function parseOr400<T>(res: ServerResponse, schema: ZodType<T>, data: unknown): T | null {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const message = `请求参数无效：${formatZodIssues(parsed.error)}`;
    sendJson(res, 400, { ok: false, error: message, message });
    return null;
  }
  return parsed.data;
}

export function queryObject(url: URL): Record<string, string> {
  return Object.fromEntries(url.searchParams);
}

export function enforceRateLimit(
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
