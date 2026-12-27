import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ZodType } from 'zod';
import { getPrisma } from './prismaClient.js';
import {
  acceptInviteSchema,
  authenticationSchema,
  registrationSchema,
  adminUpdateUserSchema,
  createInviteSchema,
  invitePasskeyOptionsSchema,
  passkeyRenameSchema,
  passwordLoginSchema,
  oauthModeSchema,
  setupAdminSchema,
  updatePasswordSchema,
  updateProfileSchema,
} from './schemas.js';
import {
  createInitialAdminUser,
  createInviteLinkRecord,
  generatePasskeyUserId,
  generateUserId,
  getAuthBootstrapState,
  getRequestOrigin,
  getSessionContext,
  getValidInviteByCode,
  getWebAuthnRpId,
  isValidUsername,
  loadUserDtoById,
  normalizeUsername,
  revokeAllUserSessions,
  verifySetupAccessCode,
  type AuthenticatedContext,
} from './auth.js';
import {
  beginInvitePasskeyRegistration,
  finishInvitePasskeyRegistration,
  listUserPasskeys,
} from './passkey.js';
import { hashPassword, verifyPassword as verifyCredential } from 'better-auth/crypto';
import {
  createUserSession, revokeCurrentSession, getAuth, internalEmail, requestOptions,
  forwardCookies, getConfiguredOAuthProviders,
} from './betterAuth.js';
import {
  attachUserToTripTx,
  consumeInviteRecord,
  TripCollabError,
} from './tripCollaboration.js';
import { normalizeStoredTrip } from '../src/types/tripSchema.ts';
import { handleOAuthCallback, startOAuthFlow } from './oauth.js';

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
  ) => Promise<boolean>;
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
    });
    return true;
  }

  // POST /api/auth/setup (initial admin creation & legacy workspace migration)
  if (pathname === '/api/auth/setup' && req.method === 'POST') {
    if (!await enforceRateLimit(req, res, 'auth-setup', 10, 5 * 60_000)) return true;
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

    const credentialHash = await hashPassword(body.password);
    const admin = await createInitialAdminUser({
      username,
      displayName: body.displayName,
      credentialHash,
    });
    await createUserSession(req, res, admin.id);
    sendJson(res, 200, { ok: true, user: admin, migratedTrips: bootstrap.legacyTripCount });
    return true;
  }

  // POST /api/auth/login (username + password)
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    if (!await enforceRateLimit(req, res, 'auth-login', 15, 5 * 60_000)) return true;
    const rawBody = await readJsonBody(req, 16 * 1024);
    const body = parseOr400(res, passwordLoginSchema, rawBody);
    if (!body) return true;

    const username = normalizeUsername(body.username);
    const prisma = getPrisma();
    const userRow = await prisma.user.findUnique({
      where: { username },
      select: { id: true, disabled: true },
    });
    const response = await getAuth(req).api.signInEmail({
      ...requestOptions(req),
      body: { email: internalEmail(userRow?.id ?? 'missing'), password: body.password },
    });
    if (!response.ok || !userRow || userRow.disabled) {
      sendJson(res, 401, { ok: false, message: '登录名或密码不正确，或账号已停用' });
      return true;
    }
    forwardCookies(res, response);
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
    if (!await enforceRateLimit(req, res, 'auth-invite-check', 30, 5 * 60_000)) return true;
    const code = decodeURIComponent(inviteInfoMatch[1]);
    const [invite, sessionCtx] = await Promise.all([
      getValidInviteByCode(code),
      getSessionContext(req),
    ]);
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

    let tripName = '';
    let tripCities: string[] = [];
    let travelerName = '';
    let alreadyMember = false;

    if (invite.tripId) {
      if (!invite.trip) {
        sendJson(res, 404, { ok: false, valid: false, message: '该行程已不存在' });
        return true;
      }
      tripName = invite.trip.name;
      const rawCities = Array.isArray(invite.trip.cities)
        ? invite.trip.cities.map(String).filter(Boolean)
        : [];
      tripCities = rawCities.length ? rawCities : invite.trip.city ? [invite.trip.city] : [];
      const normalizedTrip = normalizeStoredTrip(invite.trip.data);
      const travelers = Array.isArray(normalizedTrip.travelers) ? normalizedTrip.travelers : [];

      if (invite.travelerId) {
        const matched = travelers.find((t: any) => t && t.id === invite.travelerId) as
          | { id: string; name?: string; userId?: string }
          | undefined;
        if (!matched) {
          sendJson(res, 404, { ok: false, valid: false, message: '指定的同行人已不存在' });
          return true;
        }
        if (matched.userId && matched.userId !== sessionCtx?.user.id) {
          sendJson(res, 404, { ok: false, valid: false, message: '该同行人已被其他账号认领' });
          return true;
        }
        travelerName = String(matched.name || '');
      }

      if (sessionCtx) {
        if (invite.trip.workspaceId === sessionCtx.user.id) {
          alreadyMember = true;
        } else {
          const membership = await getPrisma().tripMember.findUnique({
            where: { tripId_userId: { tripId: invite.tripId, userId: sessionCtx.user.id } },
            select: { id: true },
          });
          alreadyMember = Boolean(membership);
        }
      }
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
      tripId: invite.tripId,
      tripName,
      tripCities,
      travelerId: invite.travelerId,
      travelerName,
      tripRole: invite.tripRole === 'admin' ? 'admin' : 'member',
      allowSignup: invite.allowSignup,
      maxUses: invite.maxUses,
      useCount: invite.useCount,
      alreadyMember,
    });
    return true;
  }

  // POST /api/auth/invite/:code/accept (password join, existing-user trip join, OR one-click recovery sign-in)
  const inviteAcceptMatch = pathname.match(/^\/api\/auth\/invite\/([^/]+)\/accept$/);
  if (inviteAcceptMatch && req.method === 'POST') {
    if (!await enforceRateLimit(req, res, 'auth-invite-accept', 12, 5 * 60_000)) return true;
    const code = decodeURIComponent(inviteAcceptMatch[1]);
    const [invite, sessionCtx] = await Promise.all([
      getValidInviteByCode(code),
      getSessionContext(req),
    ]);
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
      try {
        await prisma.$transaction((tx) => consumeInviteRecord(tx, invite, targetUser.id));
      } catch (err) {
        if (err instanceof TripCollabError) {
          sendJson(res, err.status, { ok: false, message: err.message });
          return true;
        }
        throw err;
      }
      await createUserSession(req, res, targetUser.id);
      sendJson(res, 200, { ok: true, user: targetUser, recovery: true });
      return true;
    }

    // Authenticated user accepting a trip invite directly
    if (sessionCtx && invite.tripId) {
      try {
        const result = await prisma.$transaction(async (tx) => {
          const attached = await attachUserToTripTx(tx, {
            tripId: invite.tripId!,
            userId: sessionCtx.user.id,
            displayName: sessionCtx.user.displayName || sessionCtx.user.username,
            tripRole: invite.tripRole,
            travelerId: invite.travelerId,
          });
          if (!attached.alreadyBound) {
            await consumeInviteRecord(tx, invite, sessionCtx.user.id);
          }
          return attached;
        });
        sendJson(res, 200, {
          ok: true,
          user: sessionCtx.user,
          tripId: invite.tripId,
          alreadyMember: result.alreadyBound,
        });
      } catch (err) {
        if (err instanceof TripCollabError) {
          sendJson(res, err.status, { ok: false, message: err.message });
          return true;
        }
        throw err;
      }
      return true;
    }

    if (!invite.allowSignup) {
      sendJson(res, 403, {
        ok: false,
        message: '此行程邀请链接仅限已注册成员加入，请先登录已有账号后再接受邀请',
      });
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
    const credentialHash = await hashPassword(body.password);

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
            accounts: { create: { providerId: 'credential', accountId: userId, password: credentialHash } },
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
      if (err instanceof TripCollabError) {
        sendJson(res, err.status, { ok: false, message: err.message });
        return true;
      }
      throw err;
    }

    await createUserSession(req, res, userId);
    const user = await loadUserDtoById(userId);
    sendJson(res, 200, { ok: true, user, tripId: invite.tripId || undefined });
    return true;
  }

  // POST /api/auth/passkey/login/options
  if (pathname === '/api/auth/passkey/login/options' && req.method === 'POST') {
    if (!await enforceRateLimit(req, res, 'auth-passkey-opt', 30, 5 * 60_000)) return true;
    const response = await getAuth(req).api.generatePasskeyAuthenticationOptions(requestOptions(req));
    forwardCookies(res, response);
    if (!response.ok) {
      sendJson(res, 400, { ok: false, message: '无法发起通行密钥验证' });
      return true;
    }
    const options = await response.json();
    sendJson(res, 200, { ok: true, options });
    return true;
  }

  // POST /api/auth/passkey/login/verify
  if (pathname === '/api/auth/passkey/login/verify' && req.method === 'POST') {
    if (!await enforceRateLimit(req, res, 'auth-passkey-verify', 20, 5 * 60_000)) return true;
    const rawBody = parseOr400(res, authenticationSchema, await readJsonBody(req, 64 * 1024));
    if (!rawBody) return true;
    const response = await getAuth(req).api.verifyPasskeyAuthentication({
      ...requestOptions(req), body: { response: rawBody as AuthenticationResponseJSON },
    });
    const result = await response.json();
    const user = response.ok && result.user?.id && await loadUserDtoById(result.user.id);
    if (!user) {
      sendJson(res, 401, { ok: false, message: '通行密钥验证失败，请重新登录' });
      return true;
    }
    forwardCookies(res, response);
    await getPrisma().passkey.updateMany({
      where: { userId: user.id, credentialID: String(rawBody.id) }, data: { lastUsedAt: new Date() },
    });
    sendJson(res, 200, { ok: true, user });
    return true;
  }

  // POST /api/auth/passkey/invite/options (one-step passwordless invite join!)
  if (pathname === '/api/auth/passkey/invite/options' && req.method === 'POST') {
    if (!await enforceRateLimit(req, res, 'auth-passkey-invite', 15, 5 * 60_000)) return true;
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
    if (!await enforceRateLimit(req, res, 'auth-passkey-invite', 15, 5 * 60_000)) return true;
    const rawBody = parseOr400(res, registrationSchema, await readJsonBody(req, 64 * 1024));
    if (!rawBody) return true;
    const result = await finishInvitePasskeyRegistration(req, res, rawBody as RegistrationResponseJSON);
    if (!result.ok) {
      sendJson(res, result.status, { ok: false, message: result.message });
      return true;
    }
    await createUserSession(req, res, result.user.id);
    sendJson(res, 200, { ok: true, user: result.user, tripId: result.tripId || undefined });
    return true;
  }

  // GET /api/auth/oauth/:provider/start
  const oauthStartMatch = pathname.match(/^\/api\/auth\/oauth\/(github|google)\/start$/);
  if (oauthStartMatch && req.method === 'GET') {
    if (!await enforceRateLimit(req, res, 'auth-oauth', 20, 5 * 60_000)) return true;
    const mode = parseOr400(res, oauthModeSchema, parsedUrl.searchParams.get('mode'));
    if (!mode) return true;
    await startOAuthFlow(req, res, oauthStartMatch[1], mode);
    return true;
  }

  // GET /api/auth/callback/:provider
  const oauthCallbackMatch = pathname.match(/^\/api\/auth\/callback\/(github|google)$/);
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
    if (!await enforceRateLimit(req, res, 'account-password', 10, 5 * 60_000)) return true;
    const rawBody = await readJsonBody(req, 16 * 1024);
    const body = parseOr400(res, updatePasswordSchema, rawBody);
    if (!body) return true;

    const credential = await prisma.account.findUnique({
      where: { userId_providerId: { userId: user.id, providerId: 'credential' } },
      select: { password: true },
    });
    if (credential?.password) {
      if (!body.currentPassword) {
        sendJson(res, 400, { ok: false, message: '请输入当前密码' });
        return true;
      }
      const ok = await verifyCredential({ password: body.currentPassword, hash: credential.password });
      if (!ok) {
        sendJson(res, 401, { ok: false, message: '当前密码不正确' });
        return true;
      }
    }

    const nextHash = await hashPassword(body.newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        accounts: { upsert: {
          where: { userId_providerId: { userId: user.id, providerId: 'credential' } },
          create: { providerId: 'credential', accountId: user.id, password: nextHash },
          update: { password: nextHash },
        } },
        sessions: { deleteMany: { id: { not: ctx.sessionId } } },
      },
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
    await readJsonBody(req, 16 * 1024);
    const response = await getAuth(req).api.generatePasskeyRegistrationOptions(requestOptions(req));
    forwardCookies(res, response);
    if (!response.ok) {
      sendJson(res, 400, { ok: false, message: '无法发起通行密钥验证' });
      return true;
    }
    const options = await response.json();
    // Keep the stable handle used by the browser credential synchronization APIs.
    options.user.id = user.passkeyUserId;
    options.user.name = user.username;
    sendJson(res, 200, { ok: true, options });
    return true;
  }

  // POST /api/account/passkeys/register/verify
  if (pathname === '/api/account/passkeys/register/verify' && req.method === 'POST') {
    const rawBody = parseOr400(res, registrationSchema, await readJsonBody(req, 64 * 1024));
    if (!rawBody) return true;
    const response = await getAuth(req).api.verifyPasskeyRegistration({
      ...requestOptions(req), body: { response: rawBody as RegistrationResponseJSON },
    });
    forwardCookies(res, response);
    if (!response.ok) {
      sendJson(res, 400, { ok: false, message: '通行密钥注册失败，请重试' });
      return true;
    }
    const [credentials, updatedUser] = await Promise.all([
      listUserPasskeys(user.id),
      loadUserDtoById(user.id),
    ]);
    sendJson(res, 200, {
      ok: true,
      passkey: credentials.find(c => c.id === rawBody.id),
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

    const existing = await prisma.passkey.findUnique({ where: { credentialID: credId } });
    if (!existing || existing.userId !== user.id) {
      sendJson(res, 404, { ok: false, message: '未找到该通行密钥' });
      return true;
    }
    await prisma.passkey.update({
      where: { credentialID: credId },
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
    const existing = await prisma.passkey.findUnique({ where: { credentialID: credId } });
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

    await prisma.passkey.delete({ where: { credentialID: credId } });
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
    await prisma.account.deleteMany({
      where: { userId: user.id, providerId: provider },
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
            accounts: { select: { providerId: true } },
            sessions: {
              orderBy: { updatedAt: 'desc' },
              take: 1,
              select: { updatedAt: true },
            },
          },
        }),
        prisma.inviteToken.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            createdBy: { select: { displayName: true, username: true } },
            trip: { select: { name: true } },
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
          hasPassword: u.accounts.some(a => a.providerId === 'credential'),
          passkeyCount: u._count.passkeys,
          oauthProviders: u.accounts.map(a => a.providerId).filter(p => p !== 'credential'),
          tripCount: tripCountMap.get(u.id) || 0,
          lastSeenAt: u.sessions[0]?.updatedAt?.toISOString() ?? null,
          createdAt: u.createdAt.toISOString(),
        })),
        invites: invites.map((inv) => {
          const isUsedUp =
            inv.maxUses !== null && (inv.useCount >= inv.maxUses || Boolean(inv.usedAt));
          const status = inv.revokedAt
            ? 'revoked'
            : isUsedUp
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
            tripId: inv.tripId,
            tripName: inv.trip?.name ?? '',
            travelerId: inv.travelerId,
            allowSignup: inv.allowSignup,
            maxUses: inv.maxUses,
            useCount: inv.useCount,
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
