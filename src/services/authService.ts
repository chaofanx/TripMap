import { api, apiError, failure } from './http';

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
  }>;
  createdAt: string;
}

export interface AuthStatus {
  offline?: boolean;
  ok: boolean;
  authenticated: boolean;
  needsSetup: boolean;
  setupRequiresAccessCode: boolean;
  misconfigured: boolean;
  legacyTripCount: number;
  oauthProviders: OAuthProvider[];
  rpId: string;
  user: AuthUser | null;
  error?: string;
}

export interface InviteInfo {
  ok: boolean;
  valid: boolean;
  kind?: 'invite' | 'recovery' | 'trip';
  label?: string;
  role?: UserRole;
  inviterName?: string;
  expiresAt?: string;
  targetDisplayName?: string;
  targetUsername?: string;
  tripId?: string | null;
  tripName?: string;
  tripCities?: string[];
  travelerId?: string | null;
  travelerName?: string;
  tripRole?: 'admin' | 'member';
  allowSignup?: boolean;
  maxUses?: number | null;
  useCount?: number;
  alreadyMember?: boolean;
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
  kind: 'invite' | 'recovery' | 'trip';
  label: string;
  role: UserRole;
  targetUserId: string | null;
  tripId?: string | null;
  tripName?: string;
  travelerId?: string | null;
  allowSignup?: boolean;
  maxUses?: number | null;
  useCount?: number;
  status: 'active' | 'used' | 'expired' | 'revoked';
  createdByName: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

interface AuthStatusResponse {
  authenticated?: boolean;
  needsSetup?: boolean;
  setupRequiresAccessCode?: boolean;
  misconfigured?: boolean;
  legacyTripCount?: number;
  oauthProviders?: OAuthProvider[];
  rpId?: string;
  user?: AuthUser | null;
}

interface AuthUserResponse {
  ok?: boolean;
  user?: AuthUser;
  migratedTrips?: number;
  tripId?: string;
  alreadyMember?: boolean;
}

interface InviteResponse {
  valid?: boolean;
  kind?: InviteInfo['kind'];
  label?: string;
  role?: UserRole;
  inviterName?: string;
  expiresAt?: string;
  targetDisplayName?: string;
  targetUsername?: string;
  tripId?: string | null;
  tripName?: string;
  tripCities?: string[];
  travelerId?: string | null;
  travelerName?: string;
  tripRole?: 'admin' | 'member';
  allowSignup?: boolean;
  maxUses?: number | null;
  useCount?: number;
  alreadyMember?: boolean;
}

interface CurrentAccountResponse {
  ok?: boolean;
  user?: AuthUser;
  rpId?: string;
  oauthProviders?: OAuthProvider[];
}

interface AccountProfileResponse {
  ok?: boolean;
  user?: AuthUser;
  rpId?: string;
  userId?: string;
}

interface PasskeysResponse {
  ok?: boolean;
  rpId?: string;
  userId?: string;
  credentials?: PasskeyCredentialItem[];
}

interface PasskeyMutationResponse {
  ok?: boolean;
  credentials?: PasskeyCredentialItem[];
  user?: AuthUser;
  rpId?: string;
  userId?: string;
}

interface AdminOverviewResponse {
  ok?: boolean;
  users?: AdminUserItem[];
  invites?: AdminInviteItem[];
}

interface AdminInviteResponse {
  ok?: boolean;
  invite?: { id: string; code: string; inviteUrl: string; label: string; expiresAt: string };
}

interface OkResponse {
  ok?: boolean;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const result = await api.get<AuthStatusResponse>('/api/auth/status');
  const data = result.data;
  if (result.ok) {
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
    };
  }
  return {
    ok: false,
    offline: result.offline,
    authenticated: false,
    needsSetup: false,
    setupRequiresAccessCode: false,
    misconfigured: false,
    legacyTripCount: 0,
    oauthProviders: [],
    rpId: '',
    user: null,
    error: result.offline
      ? '网络异常，请检查网络后重试'
      : apiError(result, '登录状态检查失败，请稍后重试'),
  };
}

export async function setupInitialAdmin(input: {
  accessCode?: string;
  username: string;
  displayName: string;
  password: string;
}): Promise<{ ok: boolean; user?: AuthUser; migratedTrips?: number; message?: string }> {
  const result = await api.post<AuthUserResponse>('/api/auth/setup', input);
  if (result.ok && result.data.ok) {
    return { ok: true, user: result.data.user, migratedTrips: result.data.migratedTrips };
  }
  return failure(result, '初始化管理员失败');
}

export async function loginWithPassword(
  username: string,
  password: string
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const result = await api.post<AuthUserResponse>('/api/auth/login', { username, password });
  if (result.ok && result.data.ok) {
    return { ok: true, user: result.data.user };
  }
  return failure(result, '登录名或密码不正确');
}

export async function logoutSession(): Promise<void> {
  await api.post('/api/auth/logout');
}

export async function fetchInviteInfo(code: string): Promise<InviteInfo> {
  const result = await api.get<InviteResponse>(`/api/auth/invite/${encodeURIComponent(code)}`);
  const data = result.data;
  if (result.ok && data.valid) {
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
      tripId: data.tripId ?? null,
      tripName: data.tripName || '',
      tripCities: Array.isArray(data.tripCities) ? data.tripCities : [],
      travelerId: data.travelerId ?? null,
      travelerName: data.travelerName || '',
      tripRole: data.tripRole === 'admin' ? 'admin' : 'member',
      allowSignup: data.allowSignup ?? true,
      maxUses: data.maxUses === undefined ? 1 : data.maxUses,
      useCount: Number(data.useCount) || 0,
      alreadyMember: Boolean(data.alreadyMember),
    };
  }
  return {
    valid: false,
    ...failure(result, '邀请链接无效、已使用或已过期'),
  };
}

export async function acceptInviteWithPassword(
  code: string,
  payload: { displayName: string; username: string; password: string }
): Promise<{ ok: boolean; user?: AuthUser; tripId?: string; message?: string }> {
  const result = await api.post<AuthUserResponse>(`/api/auth/invite/${encodeURIComponent(code)}/accept`, payload);
  if (result.ok && result.data.ok) {
    return { ok: true, user: result.data.user, tripId: result.data.tripId };
  }
  return failure(result, '接受邀请失败');
}

export async function acceptInviteAsCurrentUser(
  code: string
): Promise<{ ok: boolean; user?: AuthUser; tripId?: string; alreadyMember?: boolean; message?: string }> {
  const result = await api.post<AuthUserResponse>(`/api/auth/invite/${encodeURIComponent(code)}/accept`, {});
  if (result.ok && result.data.ok) {
    return {
      ok: true,
      user: result.data.user,
      tripId: result.data.tripId,
      alreadyMember: Boolean(result.data.alreadyMember),
    };
  }
  return failure(result, '加入行程失败');
}

export async function acceptRecoveryInvite(
  code: string
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const result = await api.post<AuthUserResponse>(`/api/auth/invite/${encodeURIComponent(code)}/accept`, {});
  if (result.ok && result.data.ok) {
    return { ok: true, user: result.data.user };
  }
  return failure(result, '快捷登录链接已失效');
}

export async function fetchCurrentAccount(): Promise<{
  ok: boolean;
  user?: AuthUser;
  rpId?: string;
  oauthProviders?: OAuthProvider[];
}> {
  const result = await api.get<CurrentAccountResponse>('/api/account/me');
  if (result.status === 401) {
    return { ok: false };
  }
  const data = result.data;
  return result.ok && data.ok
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
  const result = await api.put<AccountProfileResponse>('/api/account/profile', payload);
  const data = result.data;
  if (result.ok && data.ok) {
    return {
      ok: true,
      user: data.user,
      rpId: data.rpId,
      userId: data.userId,
    };
  }
  return failure(result, '更新资料失败');
}

export async function updateAccountPassword(payload: {
  currentPassword?: string;
  newPassword: string;
}): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const result = await api.put<AuthUserResponse>('/api/account/password', payload);
  if (result.ok && result.data.ok) {
    return { ok: true, user: result.data.user };
  }
  return failure(result, '修改密码失败');
}

export async function fetchUserPasskeys(): Promise<{
  ok: boolean;
  rpId: string;
  userId: string;
  credentials: PasskeyCredentialItem[];
}> {
  const result = await api.get<PasskeysResponse>('/api/account/passkeys');
  const data = result.data;
  if (result.ok && data.ok) {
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
  const result = await api.put<PasskeyMutationResponse>(`/api/account/passkeys/${encodeURIComponent(id)}`, { name });
  if (result.ok && result.data.ok) {
    return { ok: true, credentials: result.data.credentials };
  }
  return failure(result, '重命名失败');
}

export async function deleteUserPasskey(id: string): Promise<{
  ok: boolean;
  credentials?: PasskeyCredentialItem[];
  user?: AuthUser;
  rpId?: string;
  userId?: string;
  message?: string;
}> {
  const result = await api.delete<PasskeyMutationResponse>(`/api/account/passkeys/${encodeURIComponent(id)}`);
  const data = result.data;
  if (result.ok && data.ok) {
    return {
      ok: true,
      credentials: data.credentials,
      user: data.user,
      rpId: data.rpId,
      userId: data.userId,
    };
  }
  return failure(result, '删除通行密钥失败');
}

export async function unbindOAuthAccount(
  provider: OAuthProvider
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const result = await api.delete<AuthUserResponse>(`/api/account/oauth/${encodeURIComponent(provider)}`);
  if (result.ok && result.data.ok) {
    return { ok: true, user: result.data.user };
  }
  return failure(result, '解绑失败');
}

export async function fetchAdminOverview(): Promise<{
  ok: boolean;
  users: AdminUserItem[];
  invites: AdminInviteItem[];
  message?: string;
}> {
  const result = await api.get<AdminOverviewResponse>('/api/admin/overview');
  const data = result.data;
  if (result.ok && data.ok) {
    return {
      ok: true,
      users: Array.isArray(data.users) ? data.users : [],
      invites: Array.isArray(data.invites) ? data.invites : [],
    };
  }
  return { users: [], invites: [], ...failure(result, '读取成员列表失败') };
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
  const result = await api.post<AdminInviteResponse>('/api/admin/invites', payload);
  if (result.ok && result.data.ok) {
    return { ok: true, invite: result.data.invite };
  }
  return failure(result, '生成邀请链接失败');
}

export async function revokeAdminInvite(id: string): Promise<{ ok: boolean; message?: string }> {
  const result = await api.delete<OkResponse>(`/api/admin/invites/${encodeURIComponent(id)}`);
  return result.ok && result.data.ok ? { ok: true } : failure(result, '撤销邀请失败');
}

export async function updateAdminUser(
  userId: string,
  patch: { role?: UserRole; disabled?: boolean }
): Promise<{ ok: boolean; message?: string }> {
  const result = await api.patch<OkResponse>(`/api/admin/users/${encodeURIComponent(userId)}`, patch);
  return result.ok && result.data.ok ? { ok: true } : failure(result, '更新成员状态失败');
}

export function getOAuthStartUrl(
  provider: OAuthProvider,
  mode: 'login' | 'link'
): string {
  const params = new URLSearchParams({ mode });
  return `/api/auth/oauth/${provider}/start?${params.toString()}`;
}

const OFFLINE_USER = 'tripmap-offline-user';

export function offlineUser(): AuthUser | null {
  try {
    const user = JSON.parse(localStorage.getItem(OFFLINE_USER) ?? 'null');
    return typeof user?.id === 'string' ? user : null;
  } catch {
    return null;
  }
}

export function rememberOfflineUser(user: AuthUser | null) {
  if ('caches' in window) void caches.delete('tripmap-vouchers').catch(() => {});
  const previous = offlineUser();
  if (!user || previous?.id !== user.id) {
    if ('caches' in window) void caches.delete('tripmap-vouchers-v2').catch(() => {});
  }
  try {
    if (user) localStorage.setItem(OFFLINE_USER, JSON.stringify(user));
    else localStorage.removeItem(OFFLINE_USER);
  } catch {
    // Browser storage can be disabled even when an online session works.
  }
}
