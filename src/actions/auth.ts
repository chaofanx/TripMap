'use server';

import { hashPassword } from 'better-auth/crypto';
import {
  type AuthUserDTO,
  createInitialAdminUser,
  getAuthBootstrapState,
  getValidInviteByCode,
  isValidUsername,
  loadUserDtoById,
  normalizeUsername,
  revokeAllUserSessions,
  verifySetupAccessCode,
} from '@server/auth.ts';
import {
  authRequestOptions,
  createUserSession,
  extractSetCookies,
  getAuth,
  internalEmail,
  revokeCurrentSession,
} from '@server/betterAuth.ts';
import {
  applySetCookies,
  getServerHeaders,
  getServerSession,
} from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { checkRateLimit } from '@server/rateLimit.ts';
import {
  attachUserToTripTx,
  consumeInviteRecord,
  TripCollabError,
} from '@server/tripCollaboration.ts';
import {
  acceptInviteSchema,
  passwordLoginSchema,
  setupAdminSchema,
} from '@server/schemas.ts';

export type AuthActionResult =
  | { ok: true; user: AuthUserDTO; tripId?: string; migratedTrips?: number }
  | { ok: false; message: string };

export async function setupAdminAction(input: {
  accessCode?: string;
  username: string;
  displayName: string;
  password: string;
}): Promise<AuthActionResult> {
  const hdrs = await getServerHeaders();
  const rl = await checkRateLimit(hdrs, 'auth-setup', 10, 5 * 60_000);
  if (!rl.allowed) {
    return { ok: false, message: `请求过于频繁，请 ${rl.retryAfterSeconds} 秒后再试` };
  }

  const bootstrap = await getAuthBootstrapState();
  if (bootstrap.misconfigured) {
    return {
      ok: false,
      message: '生产环境尚未设置 APP_ACCESS_CODE，请先在环境变量中配置初始口令后再初始化管理员',
    };
  }
  if (!bootstrap.needsSetup) {
    return { ok: false, message: '站点已完成初始化，请直接登录' };
  }

  const parsed = setupAdminSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message || '填写信息有误' };
  }

  if (bootstrap.setupRequiresAccessCode && !verifySetupAccessCode(parsed.data.accessCode)) {
    await new Promise((r) => setTimeout(r, 350));
    return { ok: false, message: '初始部署口令（APP_ACCESS_CODE）不正确' };
  }

  const username = normalizeUsername(parsed.data.username);
  if (!isValidUsername(username)) {
    return {
      ok: false,
      message: '登录名需为 2～40 位字符（支持字母、数字、中文、点、下划线、短横线或 @）',
    };
  }

  try {
    const credentialHash = await hashPassword(parsed.data.password);
    const admin = await createInitialAdminUser({
      username,
      displayName: parsed.data.displayName,
      credentialHash,
    });
    const setCookies = await createUserSession(hdrs, admin.id);
    await applySetCookies(setCookies);
    return { ok: true, user: admin, migratedTrips: bootstrap.legacyTripCount };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '初始化失败，请重试' };
  }
}

export async function loginWithPasswordAction(input: {
  username: string;
  password: string;
}): Promise<AuthActionResult> {
  const hdrs = await getServerHeaders();
  const rl = await checkRateLimit(hdrs, 'auth-login', 15, 5 * 60_000);
  if (!rl.allowed) {
    return { ok: false, message: `请求过于频繁，请 ${rl.retryAfterSeconds} 秒后再试` };
  }

  const parsed = passwordLoginSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message || '请输入登录名和密码' };
  }

  const username = normalizeUsername(parsed.data.username);
  const prisma = getPrisma();
  const userRow = await prisma.user.findUnique({
    where: { username },
    select: { id: true, disabled: true },
  });

  const response = await getAuth(hdrs).api.signInEmail({
    ...authRequestOptions(hdrs),
    body: {
      email: internalEmail(userRow?.id ?? 'missing'),
      password: parsed.data.password,
    },
  });
  if (!response.ok || !userRow || userRow.disabled) {
    return { ok: false, message: '登录名或密码不正确，或账号已停用' };
  }

  await applySetCookies(extractSetCookies(response));
  const user = await loadUserDtoById(userRow.id);
  if (!user) {
    return { ok: false, message: '账号已停用或不存在' };
  }
  return { ok: true, user };
}

export async function logoutAction(): Promise<{ ok: true }> {
  const hdrs = await getServerHeaders();
  const setCookies = await revokeCurrentSession(hdrs);
  await applySetCookies(setCookies);
  return { ok: true };
}

export async function acceptInviteAction(
  inviteCode: string,
  input: {
    displayName?: string;
    username?: string;
    password?: string;
  }
): Promise<AuthActionResult> {
  const hdrs = await getServerHeaders();
  const rl = await checkRateLimit(hdrs, 'auth-invite', 20, 5 * 60_000);
  if (!rl.allowed) {
    return { ok: false, message: `请求过于频繁，请 ${rl.retryAfterSeconds} 秒后再试` };
  }

  const parsed = acceptInviteSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message || '参数无效' };
  }

  const invite = await getValidInviteByCode(inviteCode);
  if (!invite) {
    return { ok: false, message: '邀请链接无效、已使用或已过期' };
  }

  const prisma = getPrisma();
  const currentSession = await getServerSession();

  // Case 1: Recovery link -> reset password for target user
  if (invite.kind === 'recovery') {
    if (!invite.targetUserId) {
      return { ok: false, message: '恢复链接无效' };
    }
    if (!parsed.data.password || parsed.data.password.length < 6) {
      return { ok: false, message: '请设置至少 6 位的新密码' };
    }
    const targetUser = await prisma.user.findUnique({ where: { id: invite.targetUserId } });
    if (!targetUser || targetUser.disabled) {
      return { ok: false, message: '目标账号不存在或已停用' };
    }
    const credentialHash = await hashPassword(parsed.data.password);
    try {
      await prisma.$transaction(async (tx) => {
        await consumeInviteRecord(tx, invite, targetUser.id);
        await tx.account.upsert({
          where: {
            userId_providerId: { userId: targetUser.id, providerId: 'credential' },
          },
          create: {
            userId: targetUser.id,
            providerId: 'credential',
            accountId: targetUser.id,
            password: credentialHash,
          },
          update: { password: credentialHash },
        });
      });
    } catch (err) {
      if (err instanceof TripCollabError) return { ok: false, message: err.message };
      throw err;
    }
    await revokeAllUserSessions(targetUser.id);
    const setCookies = await createUserSession(hdrs, targetUser.id);
    await applySetCookies(setCookies);
    const user = await loadUserDtoById(targetUser.id);
    if (!user) return { ok: false, message: '账号加载失败' };
    return { ok: true, user };
  }

  // Case 2: Already logged-in user accepting a trip invite
  if (currentSession && invite.kind === 'trip' && invite.tripId) {
    try {
      await prisma.$transaction(async (tx) => {
        const existingMember = await tx.tripMember.findUnique({
          where: { tripId_userId: { tripId: invite.tripId!, userId: currentSession.user.id } },
        });
        const isOwner = invite.trip?.workspaceId === currentSession.user.id;
        if (!existingMember && !isOwner) {
          await consumeInviteRecord(tx, invite, currentSession.user.id);
        }
        await attachUserToTripTx(tx, {
          tripId: invite.tripId!,
          userId: currentSession.user.id,
          displayName: currentSession.user.displayName,
          tripRole: invite.tripRole,
          travelerId: invite.travelerId,
        });
      });
      return { ok: true, user: currentSession.user, tripId: invite.tripId };
    } catch (err) {
      if (err instanceof TripCollabError) return { ok: false, message: err.message };
      return { ok: false, message: '加入行程失败，请重试' };
    }
  }

  // Case 3: New user registering via invite or trip invite
  if (!invite.allowSignup) {
    return { ok: false, message: '此行程邀请链接仅限已注册成员加入，请先登录已有账号后再接受邀请' };
  }
  const username = normalizeUsername(parsed.data.username);
  const displayName = parsed.data.displayName.trim();
  if (!displayName) return { ok: false, message: '请输入显示昵称' };
  if (!isValidUsername(username)) {
    return {
      ok: false,
      message: '登录名需为 2～40 位字符（支持字母、数字、中文、点、下划线、短横线或 @）',
    };
  }
  if (!parsed.data.password || parsed.data.password.length < 6) {
    return { ok: false, message: '请设置至少 6 位的密码' };
  }
  const exists = await prisma.user.findUnique({ where: { username }, select: { id: true } });
  if (exists) {
    return { ok: false, message: '该登录名已被使用，请换一个' };
  }

  const { generatePasskeyUserId, generateUserId } = await import('@server/auth.ts');
  const userId = generateUserId();
  const passkeyUserId = generatePasskeyUserId();
  const credentialHash = await hashPassword(parsed.data.password);

  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: userId,
          passkeyUserId,
          username,
          displayName,
          role: invite.role === 'admin' ? 'admin' : 'member',
          email: internalEmail(userId),
          accounts: {
            create: {
              providerId: 'credential',
              accountId: userId,
              password: credentialHash,
            },
          },
        },
      });
      await consumeInviteRecord(tx, invite, userId);
      if (invite.tripId) {
        await attachUserToTripTx(tx, {
          tripId: invite.tripId,
          userId,
          displayName,
          tripRole: invite.tripRole,
          travelerId: invite.travelerId,
        });
      }
    });
  } catch (err) {
    if (err instanceof TripCollabError) return { ok: false, message: err.message };
    return { ok: false, message: '接受邀请失败，请重试' };
  }

  const setCookies = await createUserSession(hdrs, userId);
  await applySetCookies(setCookies);
  const user = await loadUserDtoById(userId);
  if (!user) return { ok: false, message: '账号创建成功但加载失败' };
  return { ok: true, user, tripId: invite.tripId || undefined };
}
