import { getAuth, internalEmail, requestOptions, authOrigin } from './betterAuth.js';
import { parseCookie, stringifySetCookie } from 'cookie';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPrisma } from './prismaClient.js';

export const WEBAUTHN_COOKIE_NAME = 'tripmap_webauthn';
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
  return authOrigin(req);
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
  return [getRequestOrigin(req)];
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

export function parseCookies(req: IncomingMessage) {
  return parseCookie(req.headers.cookie ?? '');
}

export function setCookie(
  req: IncomingMessage,
  res: ServerResponse,
  name: string,
  value: string,
  maxAgeSeconds: number
): void {
  res.appendHeader('Set-Cookie', stringifySetCookie({
    name,
    value,
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: maxAgeSeconds,
    secure: isHttpsRequest(req),
  }, { encode: encodeURIComponent }));
}

export function clearCookie(req: IncomingMessage, res: ServerResponse, name: string): void {
  setCookie(req, res, name, '', 0);
}

export async function revokeAllUserSessions(userId: string): Promise<void> {
  const prisma = getPrisma();
  await prisma.session.deleteMany({ where: { userId } });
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
  accounts: Array<{ providerId: string }>;
}): AuthUserDTO {
  return {
    id: row.id,
    passkeyUserId: row.passkeyUserId,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl || '',
    role: row.role === 'admin' ? 'admin' : 'member',
    passkeyCount: row._count?.passkeys ?? 0,
    hasPassword: Boolean(row.passwordHash) || row.accounts.some(a => a.providerId === 'credential'),
    oauthAccounts: row.accounts.filter(a => a.providerId !== 'credential').map(a => ({
      provider: a.providerId,
      providerEmail: '',
      providerName: '',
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
      accounts: { select: { providerId: true } },
    },
  });
  if (!row || row.disabled) return null;
  return serializeUser(row);
}

export async function getSessionContext(
  req: IncomingMessage
): Promise<AuthenticatedContext | null> {
  if (!req.headers.cookie) return null;
  const session = await getAuth(req).api.getSession({ headers: requestOptions(req).headers });
  if (!session) return null;
  const user = await loadUserDtoById(session.user.id);
  return user ? { sessionId: session.session.id, user } : null;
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
  passwordHash: string;
  avatarUrl?: string;
}): Promise<AuthUserDTO> {
  const prisma = getPrisma();
  const userId = generateUserId();
  const passkeyUserId = generatePasskeyUserId();

  await prisma.$transaction(async tx => {
    if (await tx.user.count()) throw new Error('站点已完成管理员初始化，请直接登录');
    await tx.user.create({
      data: {
        id: userId,
        passkeyUserId,
        username: input.username,
        displayName: input.displayName,
        avatarUrl: input.avatarUrl || '',
        role: 'admin',
        email: internalEmail(userId),
        accounts: { create: { providerId: 'credential', accountId: userId, password: input.passwordHash } },
      },
    });
    await tx.tripRecord.updateMany({
      where: { workspaceId: 'default' },
      data: { workspaceId: userId },
    });
    const legacy = await tx.workspaceState.findUnique({ where: { id: 'default' } });
    if (legacy) {
      await tx.workspaceState.create({
        data: { id: userId, activeTripId: legacy.activeTripId, planPrefs: legacy.planPrefs ?? undefined },
      });
    }
  }, { isolationLevel: 'Serializable' });

  const created = await loadUserDtoById(userId);
  if (!created) {
    throw new Error('创建管理员账号失败');
  }
  return created;
}

export async function createAuthChallenge(input: {
  kind: 'webauthn_invite';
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
  id: string | undefined,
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
  if (!(await prisma.authChallenge.deleteMany({ where: { id } })).count) return null;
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
