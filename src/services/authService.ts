export interface AuthStatus {
  required: boolean;
  authenticated: boolean;
  storageMode: 'postgres' | 'local';
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  try {
    const resp = await fetch('/api/auth/status');
    if (resp.ok) {
      const data = await resp.json();
      return {
        required: Boolean(data.required),
        authenticated: Boolean(data.authenticated),
        storageMode: data.storageMode === 'postgres' ? 'postgres' : 'local',
      };
    }
  } catch {
    // Fallback if offline
  }
  return { required: false, authenticated: true, storageMode: 'local' };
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
