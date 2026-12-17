import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodType } from 'zod';
import { getPrisma } from './prismaClient.js';
import {
  acceptInviteSchema,
  adminUpdateUserSchema,
  createInviteSchema,
  invitePasskeyOptionsSchema,
  passkeyRegisterOptionsSchema,
  passkeyRenameSchema,
  passwordLoginSchema,
  setupAdminSchema,
  updatePasswordSchema,
  updateProfileSchema,
} from './schemas.js';
import {
  createInitialAdminUser,
  createInviteLinkRecord,
  createUserSession,
  generatePasskeyUserId,
  generateUserId,
  getAuthBootstrapState,
  getRequestOrigin,
  getSessionContext,
  getValidInviteByCode,
  getWebAuthnRpId,
  hashPassword,
  isValidUsername,
  loadUserDtoById,
  normalizeUsername,
  revokeAllUserSessions,
  revokeCurrentSession,
  verifyPassword,
  verifySetupAccessCode,
  type AuthenticatedContext,
} from './auth.js';
import {
  beginInvitePasskeyRegistration,
  beginPasskeyAuthentication,
  beginPasskeyRegistration,
  finishInvitePasskeyRegistration,
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  listUserPasskeys,
} from './passkey.js';
import {
  getConfiguredOAuthProviders,
  handleOAuthCallback,
  startOAuthFlow,
} from './oauth.js';
import { getStorageMode } from './storage.js';

export interface RouteHelpers {
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<Record<string, any>>;
  sendJson: (res: ServerResponse, status: number, payload: unknown) => void;
  parseOr400: <T>(res: ServerResponse, schema: ZodType<T>, data: unknown) => T | null;
  enforceRateLimit: (
    req: IncomingMessage,
    res: ServerResponse,
    name: string,
    limit: number,
    windowMs: number
  ) => boolean;
}

export async function handlePublicAuthRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  parsedUrl: URL,
  helpers: RouteHelpers
): Promise<boolean> {
  const { readJsonBody, sendJson, parseOr400, enforceRateLimit } = helpers;

  // GET /api/auth/status
  if (pathname === '/api/auth/status' && req.method === 'GET') {
    const [bootstrap, ctx] = await Promise.all([
      getAuthBootstrapState(),
      getSessionContext(req),
    ]);
    sendJson(res, 200, {
      ok: true,
      authenticated: Boolean(ctx),
      needsSetup: bootstrap.needsSetup,
      setupRequiresAccessCode: bootstrap.setupRequiresAccessCode,
      misconfigured: bootstrap.misconfigured,
      legacyTripCount: bootstrap.legacyTripCount,
      oauthProviders: getConfiguredOAuthProviders(),
      rpId: getWebAuthnRpId(req),
      user: ctx?.user ?? null,
      storageMode: getStorageMode(),
    });
    return true;
  }

  // POST /api/auth/setup (initial admin creation & legacy workspace migration)
  if (pathname === '/api/auth/setup' && req.method === 'POST') {
    if (!enforceRateLimit(req, res, 'auth-setup', 10, 5 * 60_000)) return true;
    const bootstrap = await getAuthBootstrapState();
    if (bootstrap.misconfigured) {
      sendJson(res, 503, {
        ok: false,
        authMisconfigured: true,
        message: '生产环境尚未设置 APP_ACCESS_CODE，请先在环境变量中配置初始口令后再初始化管理员',
      });
      return true;
    }
    if (!bootstrap.needsSetup) {
      sendJson(res, 409, { ok: false, message: '站点已完成初始化，请直接登录' });
      return true;
    }
    const rawBody = await readJsonBody(req, 32 * 1024);
    const body = parseOr400(res, setupAdminSchema, rawBody);
    if (!body) return true;

    if (bootstrap.setupRequiresAccessCode && !verifySetupAccessCode(body.accessCode)) {
      await new Promise((r) => setTimeout(r, 350));
      sendJson(res, 401, { ok: false, message: '初始部署口令（APP_ACCESS_CODE）不正确' });
      return true;
    }

    const username = normalizeUsername(body.username);
    if (!isValidUsername(username)) {
      sendJson(res, 400, {
        ok: false,
        message: '登录名需为 2～40 位字符（支持字母、数字、中文、点、下划线、短横线或 @）',
      });
      return true;
    }

    const passwordHash = await hashPassword(body.password);
    const admin = await createInitialAdminUser({
      username,
      displayName: body.displayName,
      passwordHash,
    });
    await createUserSession(req, res, admin.id);
    sendJson(res, 200, { ok: true, user: admin, migratedTrips: bootstrap.legacyTripCount });
    return true;
  }

  // POST /api/auth/login (username + password)
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!enforceRateLimit(req, res, 'auth-login', 15, 5 * 60_000)) return true;
    const rawBody = await readJsonBody(req, 16 * 1024);
    const body = parseOr400(res, passwordLoginSchema, rawBody);
    if (!body) return true;

    const username = normalizeUsername(body.username);
    const prisma = getPrisma();
    const userRow = await prisma.user.findUnique({ where: { username } });

    if (!userRow || !userRow.passwordHash) {
      await new Promise((r) => setTimeout(r, 350));
      sendJson(res, 401, { ok: false, message: '登录名或密码不正确' });
      return true;
    }

    const valid = await verifyPassword(body.password, userRow.passwordHash);
    if (!valid) {
      await new Promise((r) => setTimeout(r, 350));
      sendJson(res, 401, { ok: false, message: '登录名或密码不正确' });
      return true;
    }

    if (userRow.disabled) {
      sendJson(res, 403, { ok: false, message: '该账号已被管理员停用' });
      return true;
    }

    await createUserSession(req, res, userRow.id);
    const user = await loadUserDtoById(userRow.id);
    sendJson(res, 200, { ok: true, user });
    return true;
  }

  // POST /api/auth/logout
  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    await revokeCurrentSession(req, res);
    sendJson(res, 200, { ok: true });
    return true;
  }

  // GET /api/auth/invite/:code
  const inviteInfoMatch = pathname.match(/^\/api\/auth\/invite\/([^/]+)$/);
  if (inviteInfoMatch && req.method === 'GET') {
    if (!enforceRateLimit(req, res, 'auth-invite-check', 30, 5 * 60_000)) return true;
    const code = decodeURIComponent(inviteInfoMatch[1]);
    const invite = await getValidInviteByCode(code);
    if (!invite) {
      sendJson(res, 404, {
        ok: false,
        valid: false,
        message: '邀请链接无效、已被使用或已过期，请联系管理员重新生成',
      });
      return true;
    }

    let targetDisplayName = '';
    let targetUsername = '';
    if (invite.kind === 'recovery' && invite.targetUserId) {
      const targetUser = await loadUserDtoById(invite.targetUserId);
      if (!targetUser) {
        sendJson(res, 404, { ok: false, valid: false, message: '目标账号不存在或已被停用' });
        return true;
      }
      targetDisplayName = targetUser.displayName;
      targetUsername = targetUser.username;
    }

    sendJson(res, 200, {
      ok: true,
      valid: true,
      kind: invite.kind,
      label: invite.label,
      role: invite.role,
      inviterName: invite.createdBy.displayName || invite.createdBy.username,
      expiresAt: invite.expiresAt.toISOString(),
      targetDisplayName,
      targetUsername,
      oauthProviders: getConfiguredOAuthProviders(),
    });
    return true;
  }

  // POST /api/auth/invite/:code/accept (password join OR one-click recovery sign-in)
  const inviteAcceptMatch = pathname.match(/^\/api\/auth\/invite\/([^/]+)\/accept$/);
  if (inviteAcceptMatch && req.method === 'POST') {
    if (!enforceRateLimit(req, res, 'auth-invite-accept', 12, 5 * 60_000)) return true;
    const code = decodeURIComponent(inviteAcceptMatch[1]);
    const invite = await getValidInviteByCode(code);
    if (!invite) {
      sendJson(res, 400, { ok: false, message: '邀请链接无效、已被使用或已过期' });
      return true;
    }

    const prisma = getPrisma();

    // One-click recovery login for existing user
    if (invite.kind === 'recovery') {
      if (!invite.targetUserId) {
        sendJson(res, 400, { ok: false, message: '恢复链接缺少目标账号' });
        return true;
      }
      const targetUser = await loadUserDtoById(invite.targetUserId);
      if (!targetUser) {
        sendJson(res, 403, { ok: false, message: '该账号不存在或已被停用' });
        return true;
      }
      await prisma.inviteToken.update({
        where: { id: invite.id },
        data: { usedAt: new Date(), usedById: targetUser.id },
      });
      await createUserSession(req, res, targetUser.id);
      sendJson(res, 200, { ok: true, user: targetUser, recovery: true });
      return true;
    }

    const rawBody = await readJsonBody(req, 32 * 1024);
    const body = parseOr400(res, acceptInviteSchema, rawBody);
    if (!body) return true;

    const displayName = body.displayName.trim();
    const username = normalizeUsername(body.username);
    if (!displayName) {
      sendJson(res, 400, { ok: false, message: '请填写你的昵称' });
      return true;
    }
    if (!isValidUsername(username)) {
      sendJson(res, 400, {
        ok: false,
        message: '登录名需为 2～40 位字符（支持字母、数字、中文、点、下划线、短横线或 @）',
      });
      return true;
    }
    if (body.password.length < 6) {
      sendJson(res, 400, { ok: false, message: '密码至少需要 6 位' });
      return true;
    }

    const existing = await prisma.user.findUnique({
      where: { username },
      select: { id: true },
    });
    if (existing) {
      sendJson(res, 409, { ok: false, message: '该登录名已被占用，请换一个' });
      return true;
    }

    const userId = generateUserId();
    const passkeyUserId = generatePasskeyUserId();
    const passwordHash = await hashPassword(body.password);

    await prisma.$transaction([
      prisma.user.create({
        data: {
          id: userId,
          passkeyUserId,
          username,
          displayName,
          role: invite.role === 'admin' ? 'admin' : 'member',
          passwordHash,
        },
      }),
      prisma.inviteToken.update({
        where: { id: invite.id },
        data: { usedAt: new Date(), usedById: userId },
      }),
    ]);

    await createUserSession(req, res, userId);
    const user = await loadUserDtoById(userId);
    sendJson(res, 200, { ok: true, user });
    return true;
  }

  // POST /api/auth/passkey/login/options
  if (pathname === '/api/auth/passkey/login/options' && req.method === 'POST') {
    if (!enforceRateLimit(req, res, 'auth-passkey-opt', 30, 5 * 60_000)) return true;
    const options = await beginPasskeyAuthentication(req, res);
    sendJson(res, 200, { ok: true, options });
    return true;
  }

  // POST /api/auth/passkey/login/verify
  if (pathname === '/api/auth/passkey/login/verify' && req.method === 'POST') {
    if (!enforceRateLimit(req, res, 'auth-passkey-verify', 20, 5 * 60_000)) return true;
    const rawBody = await readJsonBody(req, 64 * 1024);
    const result = await finishPasskeyAuthentication(req, res, rawBody as any);
    if (!result.ok) {
      sendJson(res, result.status, {
        ok: false,
        code: result.code,
        message: result.message,
      });
      return true;
    }
    await createUserSession(req, res, result.user.id);
    sendJson(res, 200, { ok: true, user: result.user });
    return true;
  }

  // POST /api/auth/passkey/invite/options (one-step passwordless invite join!)
  if (pathname === '/api/auth/passkey/invite/options' && req.method === 'POST') {
    if (!enforceRateLimit(req, res, 'auth-passkey-invite', 15, 5 * 60_000)) return true;
    const rawBody = await readJsonBody(req, 32 * 1024);
    const body = parseOr400(res, invitePasskeyOptionsSchema, rawBody);
    if (!body) return true;

    const username = normalizeUsername(body.username);
    if (!isValidUsername(username)) {
      sendJson(res, 400, {
        ok: false,
        message: '登录名需为 2～40 位字符（支持字母、数字、中文、点、下划线、短横线或 @）',
      });
      return true;
    }

    const result = await beginInvitePasskeyRegistration(req, res, {
      inviteCode: body.inviteCode,
      displayName: body.displayName,
      username,
    });
    if (!result.ok) {
      sendJson(res, result.status, { ok: false, message: result.message });
      return true;
    }
    sendJson(res, 200, { ok: true, options: result.options });
    return true;
  }

  // POST /api/auth/passkey/invite/verify
  if (pathname === '/api/auth/passkey/invite/verify' && req.method === 'POST') {
    if (!enforceRateLimit(req, res, 'auth-passkey-invite', 15, 5 * 60_000)) return true;
    const rawBody = await readJsonBody(req, 64 * 1024);
    const result = await finishInvitePasskeyRegistration(req, res, rawBody as any);
    if (!result.ok) {
      sendJson(res, result.status, { ok: false, message: result.message });
      return true;
    }
    await createUserSession(req, res, result.user.id);
    sendJson(res, 200, { ok: true, user: result.user });
    return true;
  }

  // GET /api/auth/oauth/:provider/start
  const oauthStartMatch = pathname.match(/^\/api\/auth\/oauth\/(github|google)\/start$/);
  if (oauthStartMatch && req.method === 'GET') {
    if (!enforceRateLimit(req, res, 'auth-oauth', 20, 5 * 60_000)) return true;
    await startOAuthFlow(req, res, oauthStartMatch[1], parsedUrl);
    return true;
  }

  // GET /api/auth/oauth/:provider/callback
  const oauthCallbackMatch = pathname.match(/^\/api\/auth\/oauth\/(github|google)\/callback$/);
  if (oauthCallbackMatch && req.method === 'GET') {
    await handleOAuthCallback(req, res, oauthCallbackMatch[1], parsedUrl);
    return true;
  }

  return false;
}

export async function handleProtectedAccountRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  ctx: AuthenticatedContext,
  helpers: RouteHelpers
): Promise<boolean> {
  const { readJsonBody, sendJson, parseOr400, enforceRateLimit } = helpers;
  const prisma = getPrisma();
  const user = ctx.user;

  // GET /api/account/me
  if (pathname === '/api/account/me' && req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      user,
      rpId: getWebAuthnRpId(req),
      oauthProviders: getConfiguredOAuthProviders(),
    });
    return true;
  }

  // PUT /api/account/profile
  if (pathname === '/api/account/profile' && req.method === 'PUT') {
    const rawBody = await readJsonBody(req, 16 * 1024);
    const body = parseOr400(res, updateProfileSchema, rawBody);
    if (!body) return true;

    const nextUsername = normalizeUsername(body.username);
    if (!isValidUsername(nextUsername)) {
      sendJson(res, 400, {
        ok: false,
        message: '登录名需为 2～40 位字符（支持字母、数字、中文、点、下划线、短横线或 @）',
      });
      return true;
    }

    if (nextUsername !== user.username) {
      const conflict = await prisma.user.findUnique({
        where: { username: nextUsername },
        select: { id: true },
      });
      if (conflict && conflict.id !== user.id) {
        sendJson(res, 409, { ok: false, message: '该登录名已被其他成员使用' });
        return true;
      }
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        displayName: body.displayName,
        username: nextUsername,
      },
    });
    const updated = await loadUserDtoById(user.id);
    sendJson(res, 200, {
      ok: true,
      user: updated,
      rpId: getWebAuthnRpId(req),
      userId: updated?.passkeyUserId || user.passkeyUserId,
    });
    return true;
  }

  // PUT /api/account/password
  if (pathname === '/api/account/password' && req.method === 'PUT') {
    if (!enforceRateLimit(req, res, 'account-password', 10, 5 * 60_000)) return true;
    const rawBody = await readJsonBody(req, 16 * 1024);
    const body = parseOr400(res, updatePasswordSchema, rawBody);
    if (!body) return true;

    const row = await prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true },
    });
    if (row?.passwordHash) {
      if (!body.currentPassword) {
        sendJson(res, 400, { ok: false, message: '请输入当前密码' });
        return true;
      }
      const ok = await verifyPassword(body.currentPassword, row.passwordHash);
      if (!ok) {
        sendJson(res, 401, { ok: false, message: '当前密码不正确' });
        return true;
      }
    }

    const nextHash = await hashPassword(body.newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: nextHash },
    });
    const updated = await loadUserDtoById(user.id);
    sendJson(res, 200, { ok: true, user: updated });
    return true;
  }

  // GET /api/account/passkeys
  if (pathname === '/api/account/passkeys' && req.method === 'GET') {
    const credentials = await listUserPasskeys(user.id);
    sendJson(res, 200, {
      ok: true,
      rpId: getWebAuthnRpId(req),
      userId: user.passkeyUserId,
      credentials,
    });
    return true;
  }

  // POST /api/account/passkeys/register/options
  if (pathname === '/api/account/passkeys/register/options' && req.method === 'POST') {
    const rawBody = await readJsonBody(req, 16 * 1024);
    const body = parseOr400(res, passkeyRegisterOptionsSchema, rawBody);
    if (!body) return true;
    const options = await beginPasskeyRegistration(req, res, user, {
      promotion: body.promotion,
    });
    sendJson(res, 200, { ok: true, options });
    return true;
  }

  // POST /api/account/passkeys/register/verify
  if (pathname === '/api/account/passkeys/register/verify' && req.method === 'POST') {
    const rawBody = await readJsonBody(req, 64 * 1024);
    const result = await finishPasskeyRegistration(req, res, user, rawBody as any);
    if (!result.ok) {
      sendJson(res, result.status, { ok: false, message: result.message });
      return true;
    }
    const [credentials, updatedUser] = await Promise.all([
      listUserPasskeys(user.id),
      loadUserDtoById(user.id),
    ]);
    sendJson(res, 200, {
      ok: true,
      passkey: result.passkey,
      credentials,
      user: updatedUser,
      rpId: getWebAuthnRpId(req),
      userId: user.passkeyUserId,
    });
    return true;
  }

  // PUT /api/account/passkeys/:id (rename)
  const passkeyItemMatch = pathname.match(/^\/api\/account\/passkeys\/([^/]+)$/);
  if (passkeyItemMatch && req.method === 'PUT') {
    const credId = decodeURIComponent(passkeyItemMatch[1]);
    const rawBody = await readJsonBody(req, 16 * 1024);
    const body = parseOr400(res, passkeyRenameSchema, rawBody);
    if (!body) return true;

    const existing = await prisma.passkeyCredential.findUnique({ where: { id: credId } });
    if (!existing || existing.userId !== user.id) {
      sendJson(res, 404, { ok: false, message: '未找到该通行密钥' });
      return true;
    }
    await prisma.passkeyCredential.update({
      where: { id: credId },
      data: { name: body.name },
    });
    const credentials = await listUserPasskeys(user.id);
    sendJson(res, 200, {
      ok: true,
      credentials,
      rpId: getWebAuthnRpId(req),
      userId: user.passkeyUserId,
    });
    return true;
  }

  // DELETE /api/account/passkeys/:id
  if (passkeyItemMatch && req.method === 'DELETE') {
    const credId = decodeURIComponent(passkeyItemMatch[1]);
    const existing = await prisma.passkeyCredential.findUnique({ where: { id: credId } });
    if (!existing || existing.userId !== user.id) {
      sendJson(res, 404, { ok: false, message: '未找到该通行密钥' });
      return true;
    }

    const totalMethods =
      (user.hasPassword ? 1 : 0) + user.passkeyCount + user.oauthAccounts.length;
    if (totalMethods <= 1) {
      sendJson(res, 400, {
        ok: false,
        message: '至少需保留一种登录方式，请先设置密码或绑定其他方式后再删除此通行密钥',
      });
      return true;
    }

    await prisma.passkeyCredential.delete({ where: { id: credId } });
    const [credentials, updatedUser] = await Promise.all([
      listUserPasskeys(user.id),
      loadUserDtoById(user.id),
    ]);
    sendJson(res, 200, {
      ok: true,
      credentials,
      user: updatedUser,
      rpId: getWebAuthnRpId(req),
      userId: user.passkeyUserId,
    });
    return true;
  }

  // DELETE /api/account/oauth/:provider
  const oauthUnbindMatch = pathname.match(/^\/api\/account\/oauth\/(github|google)$/);
  if (oauthUnbindMatch && req.method === 'DELETE') {
    const provider = oauthUnbindMatch[1];
    const totalMethods =
      (user.hasPassword ? 1 : 0) + user.passkeyCount + user.oauthAccounts.length;
    if (totalMethods <= 1) {
      sendJson(res, 400, {
        ok: false,
        message: '至少需保留一种登录方式，请先设置密码或绑定通行密钥后再解绑',
      });
      return true;
    }
    await prisma.oAuthAccount.deleteMany({
      where: { userId: user.id, provider },
    });
    const updatedUser = await loadUserDtoById(user.id);
    sendJson(res, 200, { ok: true, user: updatedUser });
    return true;
  }

  // --- Admin-only endpoints ---
  if (pathname.startsWith('/api/admin/')) {
    if (user.role !== 'admin') {
      sendJson(res, 403, { ok: false, message: '仅管理员可执行此操作' });
      return true;
    }

    // GET /api/admin/overview
    if (pathname === '/api/admin/overview' && req.method === 'GET') {
      const [users, invites, tripCounts] = await Promise.all([
        prisma.user.findMany({
          orderBy: { createdAt: 'asc' },
          include: {
            _count: { select: { passkeys: true } },
            oauthAccounts: { select: { provider: true, providerEmail: true } },
            sessions: {
              orderBy: { lastSeenAt: 'desc' },
              take: 1,
              select: { lastSeenAt: true },
            },
          },
        }),
        prisma.inviteToken.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            createdBy: { select: { displayName: true, username: true } },
          },
        }),
        prisma.tripRecord.groupBy({
          by: ['workspaceId'],
          _count: { id: true },
        }),
      ]);

      const tripCountMap = new Map<string, number>();
      for (const tc of tripCounts) {
        tripCountMap.set(tc.workspaceId, tc._count.id);
      }

      const origin = getRequestOrigin(req);
      const now = Date.now();

      sendJson(res, 200, {
        ok: true,
        users: users.map((u) => ({
          id: u.id,
          username: u.username,
          displayName: u.displayName,
          avatarUrl: u.avatarUrl,
          role: u.role === 'admin' ? 'admin' : 'member',
          disabled: u.disabled,
          hasPassword: Boolean(u.passwordHash),
          passkeyCount: u._count.passkeys,
          oauthProviders: u.oauthAccounts.map((a) => a.provider),
          tripCount: tripCountMap.get(u.id) || 0,
          lastSeenAt: u.sessions[0]?.lastSeenAt?.toISOString() ?? null,
          createdAt: u.createdAt.toISOString(),
        })),
        invites: invites.map((inv) => {
          const status = inv.revokedAt
            ? 'revoked'
            : inv.usedAt
            ? 'used'
            : inv.expiresAt.getTime() <= now
            ? 'expired'
            : 'active';
          return {
            id: inv.id,
            code: status === 'active' ? inv.code : '',
            inviteUrl: status === 'active' ? `${origin}/invite/${inv.code}` : '',
            kind: inv.kind,
            label: inv.label,
            role: inv.role,
            targetUserId: inv.targetUserId,
            status,
            createdByName: inv.createdBy.displayName || inv.createdBy.username,
            expiresAt: inv.expiresAt.toISOString(),
            usedAt: inv.usedAt?.toISOString() ?? null,
            createdAt: inv.createdAt.toISOString(),
          };
        }),
      });
      return true;
    }

    // POST /api/admin/invites
    if (pathname === '/api/admin/invites' && req.method === 'POST') {
      const rawBody = await readJsonBody(req, 16 * 1024);
      const body = parseOr400(res, createInviteSchema, rawBody);
      if (!body) return true;

      let label = body.label;
      if (body.kind === 'recovery') {
        if (!body.targetUserId) {
          sendJson(res, 400, { ok: false, message: '请选择需要生成登录恢复链接的成员' });
          return true;
        }
        const target = await prisma.user.findUnique({
          where: { id: body.targetUserId },
          select: { id: true, displayName: true, disabled: true },
        });
        if (!target || target.disabled) {
          sendJson(res, 404, { ok: false, message: '目标成员不存在或已被停用' });
          return true;
        }
        if (!label) label = `${target.displayName} 快捷登录`;
      }

      const invite = await createInviteLinkRecord({
        createdById: user.id,
        kind: body.kind,
        label,
        role: body.role,
        targetUserId: body.kind === 'recovery' ? body.targetUserId : null,
        expiresHours: body.kind === 'recovery' ? Math.min(body.expiresHours, 24) : body.expiresHours,
      });

      const inviteUrl = `${getRequestOrigin(req)}/invite/${invite.code}`;
      sendJson(res, 200, {
        ok: true,
        invite: {
          id: invite.id,
          code: invite.code,
          inviteUrl,
          kind: invite.kind,
          label: invite.label,
          role: invite.role,
          expiresAt: invite.expiresAt.toISOString(),
        },
      });
      return true;
    }

    // DELETE /api/admin/invites/:id
    const inviteDelMatch = pathname.match(/^\/api\/admin\/invites\/([^/]+)$/);
    if (inviteDelMatch && req.method === 'DELETE') {
      const inviteId = decodeURIComponent(inviteDelMatch[1]);
      await prisma.inviteToken.updateMany({
        where: { id: inviteId, usedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      sendJson(res, 200, { ok: true });
      return true;
    }

    // PATCH /api/admin/users/:id
    const userPatchMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
    if (userPatchMatch && req.method === 'PATCH') {
      const targetId = decodeURIComponent(userPatchMatch[1]);
      const rawBody = await readJsonBody(req, 16 * 1024);
      const body = parseOr400(res, adminUpdateUserSchema, rawBody);
      if (!body) return true;

      const target = await prisma.user.findUnique({ where: { id: targetId } });
      if (!target) {
        sendJson(res, 404, { ok: false, message: '成员不存在' });
        return true;
      }

      if (target.id === user.id && body.disabled === true) {
        sendJson(res, 400, { ok: false, message: '不能停用当前自己的管理员账号' });
        return true;
      }

      // Prevent removing or disabling the last active admin
      const isDemotingAdmin =
        target.role === 'admin' &&
        (body.role === 'member' || body.disabled === true);
      if (isDemotingAdmin) {
        const activeAdmins = await prisma.user.count({
          where: { role: 'admin', disabled: false, id: { not: target.id } },
        });
        if (activeAdmins === 0) {
          sendJson(res, 400, { ok: false, message: '至少需要保留一位活跃的管理员账号' });
          return true;
        }
      }

      await prisma.user.update({
        where: { id: target.id },
        data: {
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.disabled !== undefined ? { disabled: body.disabled } : {}),
        },
      });

      if (body.disabled === true) {
        await revokeAllUserSessions(target.id);
      }

      sendJson(res, 200, { ok: true });
      return true;
    }
  }

  return false;
}
