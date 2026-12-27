import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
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
      unsplashAccessKey: '',
      unsplashConfigured: Boolean(cfg.unsplashAccessKey),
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
    unsplashConfigured: Boolean(cfg.unsplashAccessKey),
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

export function requestMediaType(req: IncomingMessage) {
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase();
  const binaryType = req.headers['x-tripmap-content-type'];
  return type === 'application/octet-stream' && typeof binaryType === 'string' ? binaryType : type;
}

export async function readBytes(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const body = (req as { body?: unknown }).body;
  if (body != null) {
    const bytes = Buffer.isBuffer(body) ? body :
      Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    if (bytes.length > maxBytes) throw new PayloadTooLargeError();
    return bytes;
  }
  if (Number(req.headers['content-length']) > maxBytes) throw new PayloadTooLargeError();
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) {
      req.resume();
      throw new PayloadTooLargeError();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(
  req: IncomingMessage,
  maxBytes = 10 * 1024 * 1024
): Promise<Record<string, any>> {
  let bytes = await readBytes(req, Math.min(maxBytes, MAX_WIRE_BYTES));
  if (requestMediaType(req) === 'application/gzip') {
    try {
      bytes = await unzip(bytes, { maxOutputLength: maxBytes });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') throw new PayloadTooLargeError();
      throw new SyntaxError('Invalid compressed payload');
    }
  }
  return bytes.length ? JSON.parse(bytes.toString('utf8')) : {};
}

function* jsonChunks(bytes: Buffer) {
  const chunkSize = 64 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    yield bytes.subarray(offset, offset + chunkSize);
  }
}

export function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const json = JSON.stringify(payload);
  if (Buffer.byteLength(json) <= MAX_WIRE_BYTES) {
    res.end(json);
    return;
  }
  // Use a streamed response for large workspaces. Buffer slices preserve UTF-8.
  Readable.from(jsonChunks(Buffer.from(json)), { objectMode: false }).pipe(res);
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

export async function enforceRateLimit(
  req: IncomingMessage,
  res: ServerResponse,
  name: string,
  limit: number,
  windowMs: number
): Promise<boolean> {
  const result = await checkRateLimit(req, name, limit, windowMs);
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
