export type UserRole = 'admin' | 'member';
export type OAuthProvider = 'github' | 'google';

export interface AuthUser {
  id: string;
  passkeyUserId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  role: UserRole;
  hasPassword: boolean;
  passkeyCount: number;
  oauthAccounts: Array<{
    provider: string;
    providerEmail: string;
    providerName: string;
  }>;
  createdAt: string;
}

export interface AuthStatus {
  ok: boolean;
  authenticated: boolean;
  needsSetup: boolean;
  setupRequiresAccessCode: boolean;
  misconfigured: boolean;
  legacyTripCount: number;
  oauthProviders: OAuthProvider[];
  rpId: string;
  user: AuthUser | null;
  storageMode: 'postgres';
  error?: string;
}

export interface InviteInfo {
  ok: boolean;
  valid: boolean;
  kind?: 'invite' | 'recovery';
  label?: string;
  role?: UserRole;
  inviterName?: string;
  expiresAt?: string;
  targetDisplayName?: string;
  targetUsername?: string;
  oauthProviders?: OAuthProvider[];
  message?: string;
}

export interface PasskeyCredentialItem {
  id: string;
  name: string;
  aaguid: string;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
  registeredAt: number;
  lastUsedAt: number | null;
}

export interface AdminUserItem {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  role: UserRole;
  disabled: boolean;
  hasPassword: boolean;
  passkeyCount: number;
  oauthProviders: string[];
  tripCount: number;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface AdminInviteItem {
  id: string;
  code: string;
  inviteUrl: string;
  kind: 'invite' | 'recovery';
  label: string;
  role: UserRole;
  targetUserId: string | null;
  status: 'active' | 'used' | 'expired' | 'revoked';
  createdByName: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  try {
    const resp = await fetch('/api/auth/status');
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      return {
        ok: true,
        authenticated: Boolean(data.authenticated),
        needsSetup: Boolean(data.needsSetup),
        setupRequiresAccessCode: Boolean(data.setupRequiresAccessCode),
        misconfigured: Boolean(data.misconfigured),
        legacyTripCount: Number(data.legacyTripCount) || 0,
        oauthProviders: Array.isArray(data.oauthProviders) ? data.oauthProviders : [],
        rpId: String(data.rpId || ''),
        user: data.user || null,
        storageMode: 'postgres',
      };
    }
    return {
      ok: false,
      authenticated: false,
      needsSetup: false,
      setupRequiresAccessCode: false,
      misconfigured: false,
      legacyTripCount: 0,
      oauthProviders: [],
      rpId: '',
      user: null,
      storageMode: 'postgres',
      error: data.message || data.error || `认证状态检查失败 (HTTP ${resp.status})`,
    };
  } catch (e) {
    return {
      ok: false,
      authenticated: false,
      needsSetup: false,
      setupRequiresAccessCode: false,
      misconfigured: false,
      legacyTripCount: 0,
      oauthProviders: [],
      rpId: '',
      user: null,
      storageMode: 'postgres',
      error: e instanceof Error ? `无法连接后端服务：${e.message}` : '无法连接后端服务',
    };
  }
}

export async function setupInitialAdmin(input: {
  accessCode?: string;
  username: string;
  displayName: string;
  password: string;
}): Promise<{ ok: boolean; user?: AuthUser; migratedTrips?: number; message?: string }> {
  try {
    const resp = await fetch('/api/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      return { ok: true, user: data.user, migratedTrips: data.migratedTrips };
    }
    return { ok: false, message: data.message || data.error || '初始化管理员失败' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '网络请求失败，请重试' };
  }
}

export async function loginWithPassword(
  username: string,
  password: string
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  try {
    const resp = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      return { ok: true, user: data.user };
    }
    return { ok: false, message: data.message || '登录名或密码不正确' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '网络请求失败，请重试' };
  }
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  }
}

export async function fetchInviteInfo(code: string): Promise<InviteInfo> {
  try {
    const resp = await fetch(`/api/auth/invite/${encodeURIComponent(code)}`);
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.valid) {
      return {
        ok: true,
        valid: true,
        kind: data.kind,
        label: data.label,
        role: data.role,
        inviterName: data.inviterName,
        expiresAt: data.expiresAt,
        targetDisplayName: data.targetDisplayName,
        targetUsername: data.targetUsername,
        oauthProviders: Array.isArray(data.oauthProviders) ? data.oauthProviders : [],
      };
    }
    return {
      ok: false,
      valid: false,
      message: data.message || '邀请链接无效、已使用或已过期',
    };
  } catch (e) {
    return {
      ok: false,
      valid: false,
      message: e instanceof Error ? e.message : '验证邀请链接失败',
    };
  }
}

export async function acceptInviteWithPassword(
  code: string,
  payload: { displayName: string; username: string; password: string }
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  try {
    const resp = await fetch(`/api/auth/invite/${encodeURIComponent(code)}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      return { ok: true, user: data.user };
    }
    return { ok: false, message: data.message || '接受邀请失败' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '网络异常，请重试' };
  }
}

export async function acceptRecoveryInvite(
  code: string
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  try {
    const resp = await fetch(`/api/auth/invite/${encodeURIComponent(code)}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok) {
      return { ok: true, user: data.user };
    }
    return { ok: false, message: data.message || '快捷登录链接已失效' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '网络异常，请重试' };
  }
}

export async function fetchCurrentAccount(): Promise<{
  ok: boolean;
  user?: AuthUser;
  rpId?: string;
  oauthProviders?: OAuthProvider[];
}> {
  const resp = await fetch('/api/account/me');
  if (resp.status === 401) {
    window.dispatchEvent(new Event('tripmap-auth-required'));
    return { ok: false };
  }
  const data = await resp.json().catch(() => ({}));
  return resp.ok && data.ok
    ? {
        ok: true,
        user: data.user,
        rpId: data.rpId,
        oauthProviders: data.oauthProviders,
      }
    : { ok: false };
}

export async function updateAccountProfile(payload: {
  displayName: string;
  username: string;
}): Promise<{ ok: boolean; user?: AuthUser; rpId?: string; userId?: string; message?: string }> {
  const resp = await fetch('/api/account/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return {
      ok: true,
      user: data.user,
      rpId: data.rpId,
      userId: data.userId,
    };
  }
  return { ok: false, message: data.message || '更新资料失败' };
}

export async function updateAccountPassword(payload: {
  currentPassword?: string;
  newPassword: string;
}): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const resp = await fetch('/api/account/password', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return { ok: true, user: data.user };
  }
  return { ok: false, message: data.message || '修改密码失败' };
}

export async function fetchUserPasskeys(): Promise<{
  ok: boolean;
  rpId: string;
  userId: string;
  credentials: PasskeyCredentialItem[];
}> {
  const resp = await fetch('/api/account/passkeys');
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return {
      ok: true,
      rpId: String(data.rpId || ''),
      userId: String(data.userId || ''),
      credentials: Array.isArray(data.credentials) ? data.credentials : [],
    };
  }
  return { ok: false, rpId: '', userId: '', credentials: [] };
}

export async function renameUserPasskey(
  id: string,
  name: string
): Promise<{ ok: boolean; credentials?: PasskeyCredentialItem[]; message?: string }> {
  const resp = await fetch(`/api/account/passkeys/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return { ok: true, credentials: data.credentials };
  }
  return { ok: false, message: data.message || '重命名失败' };
}

export async function deleteUserPasskey(id: string): Promise<{
  ok: boolean;
  credentials?: PasskeyCredentialItem[];
  user?: AuthUser;
  rpId?: string;
  userId?: string;
  message?: string;
}> {
  const resp = await fetch(`/api/account/passkeys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return {
      ok: true,
      credentials: data.credentials,
      user: data.user,
      rpId: data.rpId,
      userId: data.userId,
    };
  }
  return { ok: false, message: data.message || '删除通行密钥失败' };
}

export async function unbindOAuthAccount(
  provider: OAuthProvider
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const resp = await fetch(`/api/account/oauth/${encodeURIComponent(provider)}`, {
    method: 'DELETE',
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return { ok: true, user: data.user };
  }
  return { ok: false, message: data.message || '解绑失败' };
}

export async function fetchAdminOverview(): Promise<{
  ok: boolean;
  users: AdminUserItem[];
  invites: AdminInviteItem[];
  message?: string;
}> {
  const resp = await fetch('/api/admin/overview');
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return {
      ok: true,
      users: Array.isArray(data.users) ? data.users : [],
      invites: Array.isArray(data.invites) ? data.invites : [],
    };
  }
  return { ok: false, users: [], invites: [], message: data.message || '读取成员列表失败' };
}

export async function createAdminInvite(payload: {
  kind?: 'invite' | 'recovery';
  label?: string;
  role?: UserRole;
  targetUserId?: string;
  expiresHours?: number;
}): Promise<{
  ok: boolean;
  invite?: { id: string; code: string; inviteUrl: string; label: string; expiresAt: string };
  message?: string;
}> {
  const resp = await fetch('/api/admin/invites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.ok && data.ok) {
    return { ok: true, invite: data.invite };
  }
  return { ok: false, message: data.message || '生成邀请链接失败' };
}

export async function revokeAdminInvite(id: string): Promise<{ ok: boolean; message?: string }> {
  const resp = await fetch(`/api/admin/invites/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  const data = await resp.json().catch(() => ({}));
  return resp.ok && data.ok
    ? { ok: true }
    : { ok: false, message: data.message || '撤销邀请失败' };
}

export async function updateAdminUser(
  userId: string,
  patch: { role?: UserRole; disabled?: boolean }
): Promise<{ ok: boolean; message?: string }> {
  const resp = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await resp.json().catch(() => ({}));
  return resp.ok && data.ok
    ? { ok: true }
    : { ok: false, message: data.message || '更新成员状态失败' };
}

export function getOAuthStartUrl(
  provider: OAuthProvider,
  mode: 'login' | 'invite' | 'link' | 'setup',
  extra?: { invite?: string; setupCode?: string }
): string {
  const params = new URLSearchParams({ mode });
  if (extra?.invite) params.set('invite', extra.invite);
  if (extra?.setupCode) params.set('setupCode', extra.setupCode);
  return `/api/auth/oauth/${provider}/start?${params.toString()}`;
}

export function formatAuthErrorCode(code: string | null): string {
  if (!code) return '';
  const map: Record<string, string> = {
    oauth_not_configured: '该第三方登录尚未在环境变量中配置',
    oauth_cancelled: '已取消第三方登录授权',
    oauth_state_mismatch: '第三方登录安全校验未通过，请重试',
    oauth_expired: '第三方登录已过期，请重新发起',
    oauth_exchange_failed: '连接第三方登录服务失败，请检查网络或稍后再试',
    oauth_profile_invalid: '未能从第三方平台获取到有效账号信息',
    oauth_not_linked: '该第三方账号尚未加入本站点：请联系管理员获取邀请链接，或先登录后在账号设置中绑定',
    oauth_already_bound_other: '该第三方账号已绑定到其他成员账号',
    account_disabled: '该账号已被管理员停用',
    invalid_invite: '邀请链接无效、已使用或已过期',
    invalid_setup_code: '初始部署口令（APP_ACCESS_CODE）不正确',
    already_initialized: '站点已完成管理员初始化，请直接登录',
    login_required: '请先登录后再绑定第三方账号',
  };
  return map[code] || `登录失败：${code}`;
}
