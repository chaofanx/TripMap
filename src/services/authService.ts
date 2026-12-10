export interface AuthStatus {
  ok: boolean;
  required: boolean;
  misconfigured: boolean;
  authenticated: boolean;
  storageMode: 'postgres';
  error?: string;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  try {
    const resp = await fetch('/api/auth/status');
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      return {
        ok: true,
        required: Boolean(data.required),
        misconfigured: Boolean(data.misconfigured),
        authenticated: Boolean(data.authenticated),
        storageMode: 'postgres',
      };
    }
    return {
      ok: false,
      required: false,
      misconfigured: false,
      authenticated: false,
      storageMode: 'postgres',
      error: data.message || data.error || `认证状态检查失败 (HTTP ${resp.status})`,
    };
  } catch (e) {
    return {
      ok: false,
      required: false,
      misconfigured: false,
      authenticated: false,
      storageMode: 'postgres',
      error: e instanceof Error ? `无法连接后端服务：${e.message}` : '无法连接后端服务',
    };
  }
}

export async function loginWithAccessCode(
  code: string
): Promise<{ ok: boolean; message?: string }> {
  try {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      message: data.message || '访问口令不正确',
    };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : '网络请求失败，请重试',
    };
  }
}

export async function logoutAccessCode(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  }
}
