/**
 * Single entry point for browser -> /api requests.
 *
 * `api` never rejects: a network failure is reported as `offline`, and a body that
 * is missing or not JSON becomes an empty object, so callers can read fields directly.
 */

/** Fired on `window` when the server reports that the saved session is no longer valid. */
export const AUTH_REQUIRED_EVENT = 'tripmap-auth-required';

export interface ApiResult<T = Record<string, any>> {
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

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function request<T>(
  path: string,
  init: RequestInit,
  body?: unknown
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(path, body === undefined ? init : {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, data: {} as T, offline: true, authRequired: false };
  }

  const raw = (await response.json().catch(() => null)) as unknown;
  const isObject = isRecord(raw);
  const data: Record<string, any> = isObject ? raw : {};

  // Sign-in routes also answer 401 for a wrong password or access code; only the
  // session check (which sets authRequired) may lock the page.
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

export async function api<T = Record<string, any>>(
  path: string,
  init: RequestInit = {}
): Promise<ApiResult<T>> {
  return request<T>(path, { ...init, method: init.method ?? 'GET' });
}

api.get = <T = Record<string, any>>(path: string, init: RequestInit = {}) =>
  request<T>(path, { ...init, method: 'GET' });

api.post = <T = Record<string, any>>(path: string, body?: unknown, init: RequestInit = {}) =>
  request<T>(path, { ...init, method: 'POST' }, body);

api.put = <T = Record<string, any>>(path: string, body?: unknown) =>
  request<T>(path, { method: 'PUT' }, body);

api.patch = <T = Record<string, any>>(path: string, body?: unknown) =>
  request<T>(path, { method: 'PATCH' }, body);

api.delete = <T = Record<string, any>>(path: string) =>
  request<T>(path, { method: 'DELETE' });

/** First human-readable error the API sent, or `fallback` when it sent none. */
export function apiError(result: ApiResult, fallback: string): string {
  return result.data.error || result.data.message || fallback;
}

/** Outcome of a simple mutation: `ok`, or a failure message ready to show the user. */
export function failure(result: ApiResult, fallback: string): { ok: false; message: string } {
  return { ok: false, message: result.offline ? '网络异常，请重试' : apiError(result, fallback) };
}
