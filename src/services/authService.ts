import {
  createAdminInviteAction,
  getAdminOverviewAction,
  revokeAdminInviteAction,
  unbindOAuthAction,
  updateAdminUserAction,
  updatePasswordAction,
  updateProfileAction,
} from '@/actions/account';
import { logoutAction } from '@/actions/auth';
import { api, failure } from './http';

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
  oauthAccounts: Array<{ provider: string }>;
  createdAt: string;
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
  tripName?: string;
  travelerId?: string | null;
  maxUses?: number | null;
  useCount?: number;
  status: 'active' | 'used' | 'expired' | 'revoked';
  createdByName: string;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

interface PasskeysResponse {
  ok?: boolean;
  rpId?: string;
  userId?: string;
  credentials?: PasskeyCredentialItem[];
  user?: AuthUser;
}

export async function logoutSession(): Promise<void> {
  await logoutAction();
}

export async function updateAccountProfile(payload: {
  displayName: string;
  username: string;
}): Promise<{ ok: boolean; user?: AuthUser; rpId?: string; userId?: string; message?: string }> {
  const res = await updateProfileAction(payload);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, user: res.user ?? undefined, rpId: res.rpId, userId: res.userId };
}

export async function updateAccountPassword(payload: {
  currentPassword?: string;
  newPassword: string;
}): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const res = await updatePasswordAction(payload);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, user: res.user ?? undefined };
}

export async function fetchUserPasskeys(): Promise<{
  ok: boolean;
  rpId: string;
  userId: string;
  credentials: PasskeyCredentialItem[];
  message?: string;
}> {
  const result = await api.get<PasskeysResponse>('/api/account/passkeys', { cache: 'no-store' });
  if (result.ok && result.data.ok) {
    return {
      ok: true,
      rpId: result.data.rpId || '',
      userId: result.data.userId || '',
      credentials: result.data.credentials || [],
    };
  }
  return { rpId: '', userId: '', credentials: [], ...failure(result, '读取通行密钥列表失败') };
}

export async function renameUserPasskey(
  id: string,
  name: string
): Promise<{ ok: boolean; credentials?: PasskeyCredentialItem[]; message?: string }> {
  const result = await api.put<PasskeysResponse>(
    `/api/account/passkeys/${encodeURIComponent(id)}`,
    { name }
  );
  if (result.ok && result.data.ok) {
    return { ok: true, credentials: result.data.credentials || [] };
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
  const result = await api.delete<PasskeysResponse>(
    `/api/account/passkeys/${encodeURIComponent(id)}`
  );
  if (result.ok && result.data.ok) {
    return {
      ok: true,
      credentials: result.data.credentials || [],
      user: result.data.user,
      rpId: result.data.rpId,
      userId: result.data.userId,
    };
  }
  return failure(result, '删除通行密钥失败');
}

export async function unbindOAuthAccount(
  provider: OAuthProvider
): Promise<{ ok: boolean; user?: AuthUser; message?: string }> {
  const res = await unbindOAuthAction(provider);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, user: res.user ?? undefined };
}

export async function fetchAdminOverview(): Promise<{
  ok: boolean;
  users: AdminUserItem[];
  invites: AdminInviteItem[];
  message?: string;
}> {
  const res = await getAdminOverviewAction();
  if (!res.ok) return { ok: false, users: [], invites: [], message: res.message };
  return { ok: true, users: res.users, invites: res.invites };
}

export async function createAdminInvite(payload: {
  kind?: 'invite' | 'recovery';
  label?: string;
  role?: UserRole;
  targetUserId?: string;
  expiresHours?: number;
}): Promise<{ ok: boolean; invite?: AdminInviteItem; message?: string }> {
  const res = await createAdminInviteAction(payload);
  if (!res.ok) return { ok: false, message: res.message };
  return { ok: true, invite: res.invite };
}

export async function revokeAdminInvite(id: string): Promise<{ ok: boolean; message?: string }> {
  const res = await revokeAdminInviteAction(id);
  return res.ok ? { ok: true } : { ok: false, message: res.message };
}

export async function updateAdminUser(
  userId: string,
  payload: { role?: UserRole; disabled?: boolean }
): Promise<{ ok: boolean; message?: string }> {
  const res = await updateAdminUserAction(userId, payload);
  return res.ok ? { ok: true } : { ok: false, message: res.message };
}

export function getOAuthStartUrl(
  provider: OAuthProvider,
  mode: 'login' | 'link' = 'login'
): string {
  return `/api/auth/oauth/${provider}/start?mode=${mode}`;
}
