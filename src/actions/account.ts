'use server';

import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { revalidatePath } from 'next/cache';
import {
  createInviteLinkRecord,
  getRequestOrigin,
  isValidUsername,
  loadUserDtoById,
  normalizeUsername,
  revokeAllUserSessions,
} from '@server/auth.ts';
import { getServerHeaders, getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { normalizeBaseUrl, sanitizeConfigForClient } from '@server/routeUtils.ts';
import {
  adminUpdateUserSchema,
  configSchema,
  createInviteSchema,
  updatePasswordSchema,
  updateProfileSchema,
} from '@server/schemas.ts';
import {
  clearNegativeCityCoverCache,
  loadStoredConfig,
  loadUserPlanPrefs,
  saveStoredConfig,
  saveUserPlanPrefs,
  type StoredConfig,
} from '@server/storage.ts';

export async function updateProfileAction(input: { displayName: string; username: string }) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };

  const parsed = updateProfileSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0]?.message || '资料无效' };

  const username = normalizeUsername(parsed.data.username);
  if (!isValidUsername(username)) {
    return { ok: false as const, message: '登录名需为 2～40 位字符' };
  }

  const prisma = getPrisma();
  const clash = await prisma.user.findFirst({
    where: { username, id: { not: session.user.id } },
    select: { id: true },
  });
  if (clash) return { ok: false as const, message: '该登录名已被使用' };

  await prisma.user.update({
    where: { id: session.user.id },
    data: { displayName: parsed.data.displayName, username },
  });
  const user = await loadUserDtoById(session.user.id);
  const { getWebAuthnRpId } = await import('@server/auth.ts');
  const hdrs = await getServerHeaders();
  revalidatePath('/');
  return {
    ok: true as const,
    user,
    rpId: getWebAuthnRpId(hdrs),
    userId: user?.passkeyUserId ?? session.user.passkeyUserId,
  };
}

export async function updatePasswordAction(input: { currentPassword?: string; newPassword: string }) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };

  const parsed = updatePasswordSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: parsed.error.issues[0]?.message || '密码无效' };

  const prisma = getPrisma();
  const existing = await prisma.account.findUnique({
    where: { userId_providerId: { userId: session.user.id, providerId: 'credential' } },
  });
  if (existing?.password) {
    const valid = await verifyPassword({
      hash: existing.password,
      password: parsed.data.currentPassword || '',
    });
    if (!valid) return { ok: false as const, message: '原密码不正确' };
  }

  const nextHash = await hashPassword(parsed.data.newPassword);
  await prisma.account.upsert({
    where: { userId_providerId: { userId: session.user.id, providerId: 'credential' } },
    create: {
      userId: session.user.id,
      providerId: 'credential',
      accountId: session.user.id,
      password: nextHash,
    },
    update: { password: nextHash },
  });
  const user = await loadUserDtoById(session.user.id);
  return { ok: true as const, user };
}

export async function unbindOAuthAction(provider: 'github' | 'google') {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const u = session.user;
  const totalMethods = (u.hasPassword ? 1 : 0) + u.passkeyCount + u.oauthAccounts.length;
  if (totalMethods <= 1) {
    return { ok: false as const, message: '至少需保留一种登录方式' };
  }
  await getPrisma().account.deleteMany({
    where: { userId: u.id, providerId: provider },
  });
  const user = await loadUserDtoById(u.id);
  return { ok: true as const, user };
}

export async function getAdminOverviewAction() {
  const session = await getServerSession();
  if (!session || session.user.role !== 'admin') {
    return { ok: false as const, message: '仅管理员可访问' };
  }

  const prisma = getPrisma();
  const hdrs = await getServerHeaders();
  const origin = getRequestOrigin(hdrs);

  const [users, invites, tripCounts] = await Promise.all([
    prisma.user.findMany({
      include: {
        _count: { select: { passkeys: true } },
        accounts: { select: { providerId: true } },
        sessions: { select: { updatedAt: true }, orderBy: { updatedAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.inviteToken.findMany({
      where: { kind: { in: ['invite', 'recovery'] } },
      include: { createdBy: { select: { displayName: true, username: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    }),
    prisma.tripRecord.groupBy({ by: ['workspaceId'], _count: { _all: true } }),
  ]);

  const countMap = new Map(tripCounts.map((r) => [r.workspaceId, r._count._all]));
  const now = Date.now();

  return {
    ok: true as const,
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl || '',
      role: u.role === 'admin' ? ('admin' as const) : ('member' as const),
      disabled: u.disabled,
      hasPassword: u.accounts.some((a) => a.providerId === 'credential'),
      passkeyCount: u._count.passkeys,
      oauthProviders: u.accounts.filter((a) => a.providerId !== 'credential').map((a) => a.providerId),
      tripCount: countMap.get(u.id) ?? 0,
      lastSeenAt: u.sessions[0]?.updatedAt.toISOString() ?? null,
      createdAt: u.createdAt.toISOString(),
    })),
    invites: invites.map((inv) => {
      const status = inv.revokedAt
        ? 'revoked'
        : inv.expiresAt.getTime() <= now
          ? 'expired'
          : inv.maxUses !== null && (inv.useCount >= inv.maxUses || inv.usedAt)
            ? 'used'
            : 'active';
      return {
        id: inv.id,
        code: inv.code,
        inviteUrl: `${origin}/invite/${encodeURIComponent(inv.code)}`,
        kind: (inv.kind as 'invite' | 'recovery') || 'invite',
        label: inv.label,
        role: inv.role === 'admin' ? ('admin' as const) : ('member' as const),
        targetUserId: inv.targetUserId,
        status: status as 'active' | 'used' | 'expired' | 'revoked',
        createdByName: inv.createdBy.displayName || inv.createdBy.username,
        expiresAt: inv.expiresAt.toISOString(),
        usedAt: inv.usedAt ? inv.usedAt.toISOString() : null,
        createdAt: inv.createdAt.toISOString(),
      };
    }),
  };
}

export async function createAdminInviteAction(input: {
  kind?: 'invite' | 'recovery';
  label?: string;
  role?: 'member' | 'admin';
  targetUserId?: string;
  expiresHours?: number;
}) {
  const session = await getServerSession();
  if (!session || session.user.role !== 'admin') {
    return { ok: false as const, message: '仅管理员可创建邀请' };
  }
  const parsed = createInviteSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: '邀请参数无效' };

  const record = await createInviteLinkRecord({
    createdById: session.user.id,
    kind: parsed.data.kind,
    label: parsed.data.label,
    role: parsed.data.role,
    targetUserId: parsed.data.targetUserId ?? null,
    maxUses: 1,
    expiresHours: parsed.data.expiresHours,
  });
  const hdrs = await getServerHeaders();
  const origin = getRequestOrigin(hdrs);
  return {
    ok: true as const,
    invite: {
      id: record.id,
      code: record.code,
      inviteUrl: `${origin}/invite/${encodeURIComponent(record.code)}`,
      kind: record.kind as 'invite' | 'recovery',
      label: record.label,
      role: record.role === 'admin' ? ('admin' as const) : ('member' as const),
      targetUserId: record.targetUserId,
      status: 'active' as const,
      createdByName: session.user.displayName || session.user.username,
      expiresAt: record.expiresAt.toISOString(),
      usedAt: null,
      createdAt: record.createdAt.toISOString(),
    },
  };
}

export async function revokeAdminInviteAction(inviteId: string) {
  const session = await getServerSession();
  if (!session || session.user.role !== 'admin') {
    return { ok: false as const, message: '仅管理员可撤销邀请' };
  }
  await getPrisma().inviteToken.updateMany({
    where: { id: inviteId },
    data: { revokedAt: new Date() },
  });
  return { ok: true as const };
}

export async function updateAdminUserAction(
  userId: string,
  input: { role?: 'member' | 'admin'; disabled?: boolean }
) {
  const session = await getServerSession();
  if (!session || session.user.role !== 'admin') {
    return { ok: false as const, message: '仅管理员可修改用户' };
  }
  const parsed = adminUpdateUserSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: '参数无效' };
  if (userId === session.user.id && parsed.data.disabled) {
    return { ok: false as const, message: '不能停用当前登录的管理员账号' };
  }
  await getPrisma().user.update({
    where: { id: userId },
    data: {
      ...(parsed.data.role !== undefined ? { role: parsed.data.role } : {}),
      ...(parsed.data.disabled !== undefined ? { disabled: parsed.data.disabled } : {}),
    },
  });
  if (parsed.data.disabled) {
    await revokeAllUserSessions(userId);
  }
  return { ok: true as const };
}

/**
 * Save site config (admin only for shared keys; members may only save personal planPrefs).
 * Empty string preserves existing server-side API keys; clear flags explicitly remove them.
 */
export async function saveServiceConfigAction(input: Record<string, unknown>) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };

  const parsed = configSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === 'jevBaseUrl') return { ok: false as const, message: '请填写有效的 Jev HTTPS 基础地址，不含凭据、查询参数、片段或 /systemone' };
    if (field === 'jevModel') return { ok: false as const, message: '请填写 1 至 300 个字符的 Jev 模型名称' };
    return { ok: false as const, message: '配置格式无效' };
  }
  const body = parsed.data;
  const isAdmin = session.user.role === 'admin';

  if (!isAdmin) {
    if (body.planPrefs) {
      await saveUserPlanPrefs(session.user.id, body.planPrefs);
    }
    const [savedCfg, userPrefs] = await Promise.all([
      loadStoredConfig(),
      loadUserPlanPrefs(session.user.id),
    ]);
    return { ok: true as const, config: sanitizeConfigForClient(savedCfg, false, userPrefs) };
  }

  const prev = await loadStoredConfig();
  const jevBaseUrl = body.jevBaseUrl ?? prev.jevBaseUrl;
  if (jevBaseUrl !== prev.jevBaseUrl && prev.jevApiKey && !body.jevApiKey && !body.clearJevApiKey) {
    return { ok: false as const, message: '更换 Jev 地址时，请重新填写或清除分类密钥' };
  }
  const nextConfig: StoredConfig = {
    ...prev,
    amapJsKey: body.amapJsKey !== undefined ? body.amapJsKey.trim() : prev.amapJsKey,
    amapSecurityCode:
      body.amapSecurityCode !== undefined ? body.amapSecurityCode.trim() : prev.amapSecurityCode,
    llmBaseUrl:
      body.llmBaseUrl !== undefined ? normalizeBaseUrl(body.llmBaseUrl) : prev.llmBaseUrl,
    llmModel: body.llmModel !== undefined ? body.llmModel.trim() : prev.llmModel,
    amapWebServiceKey: body.clearAmapWebServiceKey
      ? ''
      : body.amapWebServiceKey?.trim()
        ? body.amapWebServiceKey.trim()
        : prev.amapWebServiceKey,
    airlabsApiKey: body.clearAirlabsApiKey
      ? ''
      : body.airlabsApiKey?.trim()
        ? body.airlabsApiKey.trim()
        : prev.airlabsApiKey,
    aviationstackKey: body.clearAviationstackKey
      ? ''
      : body.aviationstackKey?.trim()
        ? body.aviationstackKey.trim()
        : prev.aviationstackKey,
    llmApiKey: body.clearLlmApiKey
      ? ''
      : body.llmApiKey?.trim()
        ? body.llmApiKey.trim()
        : prev.llmApiKey,
    qianfanApiKey: body.clearQianfanApiKey ? '' : body.qianfanApiKey || prev.qianfanApiKey,
    jevBaseUrl,
    jevModel: body.jevModel ?? prev.jevModel,
    jevApiKey: body.clearJevApiKey ? '' : body.jevApiKey || prev.jevApiKey,
    jevEnableImages: body.jevEnableImages ?? prev.jevEnableImages,
    unsplashAccessKey: body.clearUnsplashAccessKey
      ? ''
      : body.unsplashAccessKey?.trim()
        ? body.unsplashAccessKey.trim()
        : prev.unsplashAccessKey,
  };

  if (body.planPrefs) {
    await saveUserPlanPrefs(session.user.id, body.planPrefs);
  }
  await saveStoredConfig(nextConfig);
  if (
    nextConfig.unsplashAccessKey !== prev.unsplashAccessKey ||
    nextConfig.amapWebServiceKey !== prev.amapWebServiceKey
  ) {
    await clearNegativeCityCoverCache();
  }
  const userPrefs = await loadUserPlanPrefs(session.user.id);
  revalidatePath('/');
  return { ok: true as const, config: sanitizeConfigForClient(nextConfig, true, userPrefs) };
}
