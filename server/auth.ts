import { parseCookie, stringifySetCookie } from 'cookie';
import crypto from 'node:crypto';
import { authOrigin, extractVerifiedSessionToken, internalEmail } from './betterAuth.ts';
import { getPrisma } from './prismaClient.ts';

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

export function isHttpsHeaders(headers: Headers): boolean {
  const xfProto = String(headers.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (xfProto === 'https') return true;
  if (xfProto === 'http') return false;
  try {
    return authOrigin(headers).startsWith('https://');
  } catch {
    return isProductionRuntime();
  }
}

export function getRequestOrigin(headers: Headers): string {
  return authOrigin(headers);
}

export function getWebAuthnRpId(headers: Headers): string {
  const configured = String(process.env.WEBAUTHN_RP_ID || '').trim();
  if (configured) return configured;
  try {
    return new URL(getRequestOrigin(headers)).hostname;
  } catch {
    return 'localhost';
  }
}

export function getWebAuthnRpName(): string {
  return String(process.env.WEBAUTHN_RP_NAME || 'TripMap 旅行路书').trim();
}

export function getWebAuthnExpectedOrigins(headers: Headers): string[] {
  return [getRequestOrigin(headers)];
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

export function normalizeUsername(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

export function isValidUsername(username: string): boolean {
  if (username.length < 2 || username.length > 40) return false;
  return /^[\p{L}\p{N}._@-]+$/u.test(username);
}

export function parseCookies(headers: Headers) {
  return parseCookie(headers.get('cookie') ?? '');
}

export function buildSetCookieHeader(
  headers: Headers,
  name: string,
  value: string,
  maxAgeSeconds: number
): string {
  return stringifySetCookie({
    name,
    value,
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: maxAgeSeconds,
    secure: isHttpsHeaders(headers),
  }, { encode: encodeURIComponent });
}

export function buildClearCookieHeader(headers: Headers, name: string): string {
  return buildSetCookieHeader(headers, name, '', 0);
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
    hasPassword: row.accounts.some(a => a.providerId === 'credential'),
    oauthAccounts: row.accounts
      .filter(a => a.providerId !== 'credential')
      .map(a => ({ provider: a.providerId })),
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

interface SessionUserRawRow {
  sessionId: string;
  id: string;
  passkeyUserId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  role: string;
  createdAt: Date | string;
  passkeyCount: number;
  providers: unknown;
}

export async function getSessionContext(
  headers: Headers
): Promise<AuthenticatedContext | null> {
  if (!headers.get('cookie')) return null;
  const token = await extractVerifiedSessionToken(headers);
  if (!token) return null;
  const rows = await getPrisma().$queryRaw<SessionUserRawRow[]>`
    SELECT
      s.id AS "sessionId",
      u.id,
      u."passkeyUserId",
      u.username,
      u."displayName",
      u."avatarUrl",
      u.role,
      u."createdAt",
      (SELECT COUNT(*)::int FROM "Passkey" p WHERE p."userId" = u.id) AS "passkeyCount",
      COALESCE(
        (SELECT json_agg(a."providerId") FROM "Account" a WHERE a."userId" = u.id),
        '[]'::json
      ) AS "providers"
    FROM "Session" s
    JOIN "User" u ON u.id = s."userId"
    WHERE s.token = ${token}
      AND s."expiresAt" > ${new Date()}
      AND u.disabled = FALSE
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return null;
  const providers = Array.isArray(row.providers)
    ? row.providers.filter((p): p is string => typeof p === 'string')
    : [];
  return {
    sessionId: row.sessionId,
    user: serializeUser({
      id: row.id,
      passkeyUserId: row.passkeyUserId,
      username: row.username,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      role: row.role,
      createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt),
      _count: { passkeys: Number(row.passkeyCount) || 0 },
      accounts: providers.map(providerId => ({ providerId })),
    }),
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

export async function createInitialAdminUser(input: {
  username: string;
  displayName: string;
  credentialHash: string;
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
        accounts: { create: { providerId: 'credential', accountId: userId, password: input.credentialHash } },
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
      trip: { select: { id: true, name: true, city: true, cities: true, workspaceId: true, data: true } },
    },
  });
  if (!invite) return null;
  if (invite.revokedAt || invite.expiresAt <= new Date()) {
    return null;
  }
  if (invite.maxUses !== null && (invite.useCount >= invite.maxUses || Boolean(invite.usedAt))) {
    return null;
  }
  return invite;
}

export async function createInviteLinkRecord(input: {
  createdById: string;
  kind?: 'invite' | 'recovery' | 'trip';
  label?: string;
  role?: UserRole;
  targetUserId?: string | null;
  tripId?: string | null;
  travelerId?: string | null;
  tripRole?: 'admin' | 'member';
  allowSignup?: boolean;
  maxUses?: number | null;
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
      tripId: input.tripId ?? null,
      travelerId: input.travelerId ?? null,
      tripRole: input.tripRole === 'admin' ? 'admin' : 'member',
      allowSignup: input.allowSignup ?? true,
      maxUses: input.maxUses === undefined ? 1 : input.maxUses,
      expiresAt,
    },
  });
}
