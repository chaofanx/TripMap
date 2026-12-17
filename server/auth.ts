import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPrisma } from './prismaClient.js';

export const SESSION_COOKIE_NAME = 'tripmap_session';
export const WEBAUTHN_COOKIE_NAME = 'tripmap_webauthn';
export const OAUTH_STATE_COOKIE_NAME = 'tripmap_oauth';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

export type UserRole = 'admin' | 'member';
export type OAuthProvider = 'github' | 'google';

export interface AuthUserDTO {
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

export interface AuthenticatedContext {
  sessionId: string;
  user: AuthUserDTO;
}

export function getConfiguredAccessCode(): string {
  return String(process.env.APP_ACCESS_CODE || '').trim();
}

export function isAllowUnauthenticated(): boolean {
  return String(process.env.ALLOW_UNAUTHENTICATED || '').trim().toLowerCase() === 'true';
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

export function isHttpsRequest(req: IncomingMessage): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (xfProto === 'https') return true;
  if (xfProto === 'http') return false;
  return Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted);
}

export function getRequestOrigin(req: IncomingMessage): string {
  const configured = String(process.env.APP_ORIGIN || '').trim();
  if (configured) {
    try {
      const u = new URL(configured);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        return u.origin;
      }
    } catch {
      // ignore invalid APP_ORIGIN
    }
  }
  const proto = isHttpsRequest(req) ? 'https' : 'http';
  const xfHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = xfHost || String(req.headers.host || '127.0.0.1:5173').trim();
  return `${proto}://${host}`;
}

export function getWebAuthnRpId(req: IncomingMessage): string {
  const configured = String(process.env.WEBAUTHN_RP_ID || '').trim();
  if (configured) return configured;
  try {
    return new URL(getRequestOrigin(req)).hostname;
  } catch {
    return 'localhost';
  }
}

export function getWebAuthnRpName(): string {
  return String(process.env.WEBAUTHN_RP_NAME || 'TripMap 旅行路书').trim();
}

export function getWebAuthnExpectedOrigins(req: IncomingMessage): string[] {
  const origins = new Set<string>([getRequestOrigin(req)]);
  const configured = String(process.env.APP_ORIGIN || '').trim();
  if (configured) {
    try {
      origins.add(new URL(configured).origin);
    } catch {
      // ignore
    }
  }
  const reqOrigin = String(req.headers.origin || '').trim();
  if (reqOrigin) {
    try {
      const parsedReq = new URL(reqOrigin);
      const rpId = getWebAuthnRpId(req);
      if (
        (parsedReq.protocol === 'https:' || parsedReq.hostname === 'localhost') &&
        (parsedReq.hostname === rpId || parsedReq.hostname.endsWith(`.${rpId}`))
      ) {
        origins.add(parsedReq.origin);
      }
    } catch {
      // ignore
    }
  }
  return Array.from(origins);
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifySetupAccessCode(candidate: string): boolean {
  const expected = getConfiguredAccessCode();
  if (!expected) return true;
  return timingSafeEqualStr(String(candidate || '').trim(), expected);
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateUserId(): string {
  return `usr_${crypto.randomBytes(12).toString('base64url')}`;
}

export function generatePasskeyUserId(): string {
  // Unpadded Base64URL string (32 random bytes -> 43 chars, valid for WebAuthn & Signal API)
  return crypto.randomBytes(32).toString('base64url');
}

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16);
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`scrypt$${salt.toString('base64url')}$${derived.toString('base64url')}`);
    });
  });
}

export function verifyPassword(password: string, storedHash: string | null | undefined): Promise<boolean> {
  if (!storedHash) return Promise.resolve(false);
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return Promise.resolve(false);
  const [, saltB64, hashB64] = parts;
  const salt = Buffer.from(saltB64, 'base64url');
  const expected = Buffer.from(hashB64, 'base64url');
  return new Promise((resolve) => {
    crypto.scrypt(password, salt, expected.length, (err, derived) => {
      if (err || derived.length !== expected.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derived, expected));
    });
  });
}

export function normalizeUsername(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function isValidUsername(username: string): boolean {
  if (username.length < 2 || username.length > 40) return false;
  // Allow Unicode letters/digits plus common identifier characters (., _, -, @)
  return /^[\p{L}\p{N}._@-]+$/u.test(username);
}

export function suggestUniqueUsernameBase(raw: string): string {
  const cleaned = normalizeUsername(raw).replace(/[^\p{L}\p{N}._@-]/gu, '');
  if (cleaned.length >= 2) return cleaned.slice(0, 30);
  return `user_${crypto.randomBytes(3).toString('hex')}`;
}

export async function ensureUniqueUsername(desired: string): Promise<string> {
  const prisma = getPrisma();
  const base = suggestUniqueUsernameBase(desired);
  let candidate = base;
  for (let i = 0; i < 8; i++) {
    const exists = await prisma.user.findUnique({
      where: { username: candidate },
      select: { id: true },
    });
    if (!exists) return candidate;
    candidate = `${base.slice(0, 28)}_${crypto.randomBytes(2).toString('hex')}`;
  }
  return `u_${crypto.randomBytes(6).toString('hex')}`;
}

export function parseCookies(req: IncomingMessage): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function appendSetCookie(res: ServerResponse, cookieValue: string): void {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', cookieValue);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieValue]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieValue]);
  }
}

export function setCookie(
  req: IncomingMessage,
  res: ServerResponse,
  name: string,
  value: string,
  maxAgeSeconds: number
): void {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  appendSetCookie(res, parts.join('; '));
}

export function clearCookie(req: IncomingMessage, res: ServerResponse, name: string): void {
  setCookie(req, res, name, '', 0);
}

export function clearSessionCookie(req: IncomingMessage, res: ServerResponse): void {
  clearCookie(req, res, SESSION_COOKIE_NAME);
}

export async function createUserSession(
  req: IncomingMessage,
  res: ServerResponse,
  userId: string
): Promise<string> {
  const prisma = getPrisma();
  const rawToken = generateOpaqueToken(32);
  const sessionId = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 300);

  await prisma.userSession.create({
    data: {
      id: sessionId,
      userId,
      userAgent,
      expiresAt,
    },
  });

  setCookie(req, res, SESSION_COOKIE_NAME, rawToken, SESSION_TTL_SECONDS);
  return sessionId;
}

export async function revokeCurrentSession(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const cookies = parseCookies(req);
  const raw = cookies[SESSION_COOKIE_NAME];
  clearSessionCookie(req, res);
  if (!raw) return;
  const prisma = getPrisma();
  const sessionId = hashToken(raw);
  await prisma.userSession.deleteMany({ where: { id: sessionId } }).catch(() => {});
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  const prisma = getPrisma();
  await prisma.userSession.deleteMany({ where: { userId } });
}

export function serializeUser(row: {
  id: string;
  passkeyUserId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  role: string;
  passwordHash: string | null;
  createdAt: Date;
  _count?: { passkeys?: number };
  oauthAccounts?: Array<{
    provider: string;
    providerEmail: string;
    providerName: string;
  }>;
}): AuthUserDTO {
  return {
    id: row.id,
    passkeyUserId: row.passkeyUserId,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl || '',
    role: row.role === 'admin' ? 'admin' : 'member',
    hasPassword: Boolean(row.passwordHash),
    passkeyCount: row._count?.passkeys ?? 0,
    oauthAccounts: (row.oauthAccounts || []).map((a) => ({
      provider: a.provider,
      providerEmail: a.providerEmail,
      providerName: a.providerName,
    })),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function loadUserDtoById(userId: string): Promise<AuthUserDTO | null> {
  const prisma = getPrisma();
  const row = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      _count: { select: { passkeys: true } },
      oauthAccounts: {
        select: { provider: true, providerEmail: true, providerName: true },
      },
    },
  });
  if (!row || row.disabled) return null;
  return serializeUser(row);
}

export async function getSessionContext(
  req: IncomingMessage
): Promise<AuthenticatedContext | null> {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const prisma = getPrisma();
  const sessionId = hashToken(rawToken);
  const session = await prisma.userSession.findUnique({
    where: { id: sessionId },
    include: {
      user: {
        include: {
          _count: { select: { passkeys: true } },
          oauthAccounts: {
            select: { provider: true, providerEmail: true, providerName: true },
          },
        },
      },
    },
  });

  if (!session) return null;
  const now = new Date();
  if (session.expiresAt <= now || session.user.disabled) {
    await prisma.userSession.deleteMany({ where: { id: sessionId } }).catch(() => {});
    return null;
  }

  // Opportunistically refresh lastSeenAt at most once per 10 minutes
  if (now.getTime() - session.lastSeenAt.getTime() > 10 * 60 * 1000) {
    void prisma.userSession
      .update({
        where: { id: sessionId },
        data: { lastSeenAt: now },
      })
      .catch(() => {});
  }

  return {
    sessionId,
    user: serializeUser(session.user),
  };
}

export async function getUserCount(): Promise<number> {
  const prisma = getPrisma();
  return prisma.user.count();
}

export async function getLegacyTripCount(): Promise<number> {
  const prisma = getPrisma();
  return prisma.tripRecord.count({ where: { workspaceId: 'default' } });
}

/**
 * In production, before the first admin user is created, require APP_ACCESS_CODE
 * (unless ALLOW_UNAUTHENTICATED=true) so an uninitialized deployment cannot be claimed by strangers.
 */
export async function getAuthBootstrapState(): Promise<{
  userCount: number;
  needsSetup: boolean;
  setupRequiresAccessCode: boolean;
  misconfigured: boolean;
  legacyTripCount: number;
}> {
  const userCount = await getUserCount();
  const needsSetup = userCount === 0;
  const hasCode = Boolean(getConfiguredAccessCode());
  const misconfigured =
    needsSetup && isProductionRuntime() && !hasCode && !isAllowUnauthenticated();
  const legacyTripCount = needsSetup ? await getLegacyTripCount() : 0;

  return {
    userCount,
    needsSetup,
    setupRequiresAccessCode: needsSetup && hasCode,
    misconfigured,
    legacyTripCount,
  };
}

/**
 * Atomically creates the very first admin user and migrates any legacy "default"
 * workspace trips & workspace state into that admin user's personal workspace.
 */
export async function createInitialAdminUser(input: {
  username: string;
  displayName: string;
  passwordHash?: string | null;
  avatarUrl?: string;
}): Promise<AuthUserDTO> {
  const prisma = getPrisma();
  const userId = generateUserId();
  const passkeyUserId = generatePasskeyUserId();

  const existingCount = await prisma.user.count();
  if (existingCount > 0) {
    throw new Error('站点已完成管理员初始化，请直接登录');
  }

  const legacyWs = await prisma.workspaceState.findUnique({ where: { id: 'default' } });

  await prisma.$transaction([
    prisma.user.create({
      data: {
        id: userId,
        passkeyUserId,
        username: input.username,
        displayName: input.displayName,
        avatarUrl: input.avatarUrl || '',
        role: 'admin',
        passwordHash: input.passwordHash ?? null,
      },
    }),
    prisma.tripRecord.updateMany({
      where: { workspaceId: 'default' },
      data: { workspaceId: userId },
    }),
    ...(legacyWs
      ? [
          prisma.workspaceState.upsert({
            where: { id: userId },
            create: {
              id: userId,
              activeTripId: legacyWs.activeTripId,
              planPrefs: legacyWs.planPrefs ?? undefined,
            },
            update: {
              activeTripId: legacyWs.activeTripId,
              planPrefs: legacyWs.planPrefs ?? undefined,
            },
          }),
        ]
      : []),
  ]);

  const created = await loadUserDtoById(userId);
  if (!created) {
    throw new Error('创建管理员账号失败');
  }
  return created;
}

export async function createAuthChallenge(input: {
  kind: 'webauthn_reg' | 'webauthn_auth' | 'webauthn_invite' | 'oauth_state';
  challenge: string;
  userId?: string | null;
  metadata?: Record<string, unknown>;
  ttlMs?: number;
}): Promise<string> {
  const prisma = getPrisma();
  const now = new Date();
  // Opportunistic cleanup of expired challenges
  void prisma.authChallenge.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => {});

  const id = generateOpaqueToken(24);
  const expiresAt = new Date(Date.now() + (input.ttlMs ?? CHALLENGE_TTL_MS));
  await prisma.authChallenge.create({
    data: {
      id,
      kind: input.kind,
      challenge: input.challenge,
      userId: input.userId ?? null,
      metadata: (input.metadata ?? undefined) as any,
      expiresAt,
    },
  });
  return id;
}

export async function consumeAuthChallenge(
  id: string,
  expectedKind: string
): Promise<{
  id: string;
  challenge: string;
  userId: string | null;
  metadata: Record<string, any> | null;
} | null> {
  if (!id) return null;
  const prisma = getPrisma();
  const row = await prisma.authChallenge.findUnique({ where: { id } });
  if (!row) return null;
  await prisma.authChallenge.deleteMany({ where: { id } }).catch(() => {});
  if (row.kind !== expectedKind || row.expiresAt <= new Date()) {
    return null;
  }
  return {
    id: row.id,
    challenge: row.challenge,
    userId: row.userId,
    metadata: (row.metadata as Record<string, any> | null) ?? null,
  };
}

export async function getValidInviteByCode(code: string) {
  const trimmed = String(code || '').trim();
  if (!trimmed) return null;
  const prisma = getPrisma();
  const invite = await prisma.inviteToken.findUnique({
    where: { code: trimmed },
    include: {
      createdBy: { select: { id: true, displayName: true, username: true } },
    },
  });
  if (!invite) return null;
  if (invite.usedAt || invite.revokedAt || invite.expiresAt <= new Date()) {
    return null;
  }
  return invite;
}

export async function createInviteLinkRecord(input: {
  createdById: string;
  kind?: 'invite' | 'recovery';
  label?: string;
  role?: UserRole;
  targetUserId?: string | null;
  expiresHours?: number;
}) {
  const prisma = getPrisma();
  const id = `inv_${crypto.randomBytes(10).toString('base64url')}`;
  const code = crypto.randomBytes(20).toString('base64url');
  const hours = Math.min(24 * 30, Math.max(1, input.expiresHours ?? 24 * 7));
  const expiresAt = new Date(Date.now() + hours * 3600 * 1000);

  return prisma.inviteToken.create({
    data: {
      id,
      code,
      kind: input.kind || 'invite',
      label: String(input.label || '').trim().slice(0, 60),
      role: input.role === 'admin' ? 'admin' : 'member',
      createdById: input.createdById,
      targetUserId: input.targetUserId ?? null,
      expiresAt,
    },
  });
}
