/**
 * Single entry point for browser -> /api requests.
 *
 * `api` never rejects: a network failure is reported as `offline`, and a body that
 * is missing or not JSON becomes an empty object, so callers can read fields directly.
 */

/** Fired on `window` when the server reports that the saved session is no longer valid. */
export const AUTH_REQUIRED_EVENT = 'tripmap-auth-required';

export class OfflineError extends Error {}

export type ApiPayload = Record<string, unknown>;

export interface ApiResult<T = ApiPayload> {
  /** True only when the server answered with a 2xx status. */
  ok: boolean;
  /** HTTP status code, or 0 when no response was received. */
  status: number;
  /** Parsed JSON body; an empty object when the body is missing or not JSON. */
  data: T;
  /** True when the request could not reach the server. */
  offline: boolean;
  /** True when the server rejected the login session and the page must sign in again. */
  authRequired: boolean;
}

export interface ApiClient {
  <T = ApiPayload>(path: string, init?: RequestInit): Promise<ApiResult<T>>;
  get<T = ApiPayload>(path: string, init?: RequestInit): Promise<ApiResult<T>>;
  post<T = ApiPayload>(
    path: string,
    body?: unknown,
    init?: RequestInit
  ): Promise<ApiResult<T>>;
  put<T = ApiPayload>(path: string, body?: unknown): Promise<ApiResult<T>>;
  patch<T = ApiPayload>(path: string, body?: unknown): Promise<ApiResult<T>>;
  delete<T = ApiPayload>(path: string): Promise<ApiResult<T>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Preserve the logical media type for binary uploads and compressed JSON.
export function binaryHeaders(type: string) {
  return { 'Content-Type': 'application/octet-stream', 'X-TripMap-Content-Type': type };
}

// Keep a large JSON write atomic while staying under the request body limit.
export async function fetchJson(path: RequestInfo | URL, init: RequestInit, json: string): Promise<Response> {
  const limit = 4 * 1024 * 1024;
  if (json.length > limit / 3) {
    const data = new Blob([json]);
    if (data.size > limit) {
      if (data.size <= 10 * 1024 * 1024 && typeof CompressionStream !== 'undefined') {
        const packed = await new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob();
        if (packed.size <= limit) {
          const headers = new Headers(init.headers);
          for (const [key, value] of Object.entries(binaryHeaders('application/gzip'))) headers.set(key, value);
          return fetch(path, { ...init, headers, body: packed });
        }
      }
      const message = '请求内容过大，请减少图片或分批导入行程后重试。';
      return Response.json({ ok: false, error: message, message }, { status: 413 });
    }
  }
  return fetch(path, { ...init, body: json });
}

async function request<T>(
  path: string,
  init: RequestInit,
  body?: unknown
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = body === undefined ? await fetch(path, init) : await fetchJson(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    }, JSON.stringify(body));
  } catch {
    return { ok: false, status: 0, data: {} as T, offline: true, authRequired: false };
  }

  const raw = (await response.json().catch(() => null)) as unknown;
  const isObject = isRecord(raw);
  const data: ApiPayload = isObject ? raw : {};

  // Wrong-password JSON responses should not lock the page; an explicit
  // authRequired flag or a non-JSON 401 indicates an expired session.
  const authRequired = response.status === 401 && (!isObject || data.authRequired === true);
  if (authRequired) window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT));

  return {
    ok: response.ok,
    status: response.status,
    data: data as T,
    offline: false,
    authRequired,
  };
}

const requestApi = <T = ApiPayload>(path: string, init: RequestInit = {}) =>
  request<T>(path, { ...init, method: init.method ?? 'GET' });

export const api: ApiClient = Object.assign(requestApi, {
  get: <T = ApiPayload>(path: string, init: RequestInit = {}) =>
    request<T>(path, { ...init, method: 'GET' }),
  post: <T = ApiPayload>(path: string, body?: unknown, init: RequestInit = {}) =>
    request<T>(path, { ...init, method: 'POST' }, body),
  put: <T = ApiPayload>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT' }, body),
  patch: <T = ApiPayload>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH' }, body),
  delete: <T = ApiPayload>(path: string) =>
    request<T>(path, { method: 'DELETE' }),
});

/** First human-readable error the API sent, or `fallback` when it sent none. */
export function apiError(result: ApiResult<unknown>, fallback: string): string {
  const data = result.data as ApiPayload | null | undefined;
  if (!data || typeof data !== 'object') return fallback;
  const { error, message } = data;
  if (typeof error === 'string' && error) return error;
  if (typeof message === 'string' && message) return message;
  return fallback;
}

/** Outcome of a simple mutation: `ok`, or a failure message ready to show the user. */
export function failure(
  result: ApiResult<unknown>,
  fallback: string
): { ok: false; message: string } {
  return { ok: false, message: result.offline ? '网络异常，请重试' : apiError(result, fallback) };
}
