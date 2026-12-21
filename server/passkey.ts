import { internalEmail } from './betterAuth.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  generateRegistrationOptions,
  getDefaultSupportedAlgorithmIDs,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  attachUserToTripTx,
  consumeInviteRecord,
  TripCollabError,
} from './tripCollaboration.js';
import { getPrisma } from './prismaClient.js';
import {
  clearCookie,
  consumeAuthChallenge,
  createAuthChallenge,
  generatePasskeyUserId,
  generateUserId,
  getValidInviteByCode,
  getWebAuthnExpectedOrigins,
  getWebAuthnRpId,
  getWebAuthnRpName,
  loadUserDtoById,
  parseCookies,
  setCookie,
  WEBAUTHN_COOKIE_NAME,
  type AuthUserDTO,
} from './auth.js';

const ZERO_AAGUID = '00000000-0000-0000-0000-000000000000';

/** Common authenticator AAGUIDs for friendly passkey provider names (UX hint only). */
const KNOWN_AAGUID_PROVIDERS: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iCloud 钥匙串',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome Touch ID',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google 密码管理工具',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '531126d6-e717-415c-9320-3d9aa6981239': 'Dashlane',
  'b5397666-4885-aa6b-cebf-e52262a439a2': 'Chromium 浏览器',
  '2fc0579f-8113-47ea-b116-bb5a8db9202a': 'YubiKey 5',
  'cb69481e-8ff7-4039-93ec-0a2729a154a8': 'YubiKey 5',
  '73bb0cd4-e502-49b8-9c6f-b59445bf720b': 'YubiKey 5 FIPS',
};

function inferDeviceLabelFromUserAgent(uaRaw: string): string {
  const ua = uaRaw.toLowerCase();
  if (ua.includes('iphone')) return 'iPhone 通行密钥';
  if (ua.includes('ipad')) return 'iPad 通行密钥';
  if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mac 通行密钥';
  if (ua.includes('android')) return 'Android 通行密钥';
  if (ua.includes('windows')) return 'Windows 通行密钥';
  if (ua.includes('linux')) return 'Linux 通行密钥';
  return '本机通行密钥';
}

export function resolvePasskeyDisplayName(aaguid: string, userAgent: string): string {
  const normalized = String(aaguid || ZERO_AAGUID).toLowerCase();
  if (normalized !== ZERO_AAGUID && KNOWN_AAGUID_PROVIDERS[normalized]) {
    return KNOWN_AAGUID_PROVIDERS[normalized];
  }
  return inferDeviceLabelFromUserAgent(userAgent);
}

export interface PasskeyItemDTO {
  id: string;
  name: string;
  aaguid: string;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
  registeredAt: number;
  lastUsedAt: number | null;
}

export async function listUserPasskeys(userId: string): Promise<PasskeyItemDTO[]> {
  const prisma = getPrisma();
  const rows = await prisma.passkey.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => ({
    id: r.credentialID,
    name: r.name || '通行密钥',
    aaguid: r.aaguid || ZERO_AAGUID,
    deviceType: r.deviceType,
    backedUp: r.backedUp,
    transports: r.transports?.split(',').filter(Boolean) ?? [],
    registeredAt: r.createdAt.getTime(),
    lastUsedAt: r.lastUsedAt ? r.lastUsedAt.getTime() : null,
  }));
}

/**
 * One-step passwordless invite acceptance with Passkey!
 * Friend opens /invite/<code>, types their nickname, touches Face ID / Touch ID / Windows Hello -> account created + signed in.
 */
export async function beginInvitePasskeyRegistration(
  req: IncomingMessage,
  res: ServerResponse,
  input: {
    inviteCode: string;
    displayName: string;
    username: string;
  }
) {
  const invite = await getValidInviteByCode(input.inviteCode);
  if (!invite || (invite.kind !== 'invite' && invite.kind !== 'trip')) {
    return { ok: false as const, status: 400, message: '邀请链接无效、已使用或已过期' };
  }
  if (!invite.allowSignup) {
    return {
      ok: false as const,
      status: 403,
      message: '此行程邀请链接仅限已注册成员加入，请先登录已有账号后再接受邀请',
    };
  }

  const prisma = getPrisma();
  const exists = await prisma.user.findUnique({
    where: { username: input.username },
    select: { id: true },
  });
  if (exists) {
    return { ok: false as const, status: 409, message: '该登录名已被使用，请换一个' };
  }

  const pendingUserId = generateUserId();
  const passkeyUserId = generatePasskeyUserId();
  const rpID = getWebAuthnRpId(req);
  const rpName = getWebAuthnRpName();
  const supportedAlgorithmIDs = getDefaultSupportedAlgorithmIDs();

  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userID: new Uint8Array(Buffer.from(passkeyUserId, 'base64url')),
    userName: input.username,
    userDisplayName: input.displayName,
    attestationType: 'none',
    supportedAlgorithmIDs,
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'preferred',
      authenticatorAttachment: 'platform',
    },
  });

  const challengeId = await createAuthChallenge({
    kind: 'webauthn_invite',
    challenge: options.challenge,
    metadata: {
      rpID,
      supportedAlgorithmIDs,
      inviteId: invite.id,
      inviteCode: invite.code,
      pendingUserId,
      passkeyUserId,
      username: input.username,
      displayName: input.displayName,
      role: invite.role,
    },
  });

  setCookie(req, res, WEBAUTHN_COOKIE_NAME, challengeId, 600);
  return { ok: true as const, options };
}

export async function finishInvitePasskeyRegistration(
  req: IncomingMessage,
  res: ServerResponse,
  responseBody: RegistrationResponseJSON
): Promise<{ ok: true; user: AuthUserDTO; tripId?: string } | { ok: false; status: number; message: string }> {
  const cookies = parseCookies(req);
  const challengeId = cookies[WEBAUTHN_COOKIE_NAME];
  clearCookie(req, res, WEBAUTHN_COOKIE_NAME);

  const stored = await consumeAuthChallenge(challengeId, 'webauthn_invite');
  if (!stored || !stored.metadata) {
    return { ok: false, status: 400, message: '注册会话已过期，请重试' };
  }

  const meta = stored.metadata;
  const invite = await getValidInviteByCode(String(meta.inviteCode || ''));
  if (!invite || invite.id !== meta.inviteId || (invite.kind !== 'invite' && invite.kind !== 'trip')) {
    return { ok: false, status: 400, message: '邀请链接已失效或已被使用' };
  }
  if (!invite.allowSignup) {
    return { ok: false, status: 403, message: '此行程邀请链接仅限已注册成员加入，请先登录已有账号' };
  }

  const expectedRPID = String(meta.rpID || getWebAuthnRpId(req));
  const supportedAlgorithmIDs = Array.isArray(meta.supportedAlgorithmIDs)
    ? meta.supportedAlgorithmIDs.map(Number)
    : getDefaultSupportedAlgorithmIDs();

  try {
    const verification = await verifyRegistrationResponse({
      response: responseBody,
      expectedChallenge: stored.challenge,
      expectedOrigin: getWebAuthnExpectedOrigins(req),
      expectedRPID,
      requireUserPresence: true,
      requireUserVerification: false,
      supportedAlgorithmIDs,
    });

    if (!verification.verified || !verification.registrationInfo) {
      return { ok: false, status: 400, message: '通行密钥验证失败' };
    }

    const { credential, credentialDeviceType, credentialBackedUp, aaguid } =
      verification.registrationInfo;
    const ua = String(req.headers['user-agent'] || '');
    const friendlyName = resolvePasskeyDisplayName(aaguid, ua);
    const transports = Array.isArray(credential.transports)
      ? credential.transports.map(String)
      : [];

    const prisma = getPrisma();
    const userId = String(meta.pendingUserId);

    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: userId,
          passkeyUserId: String(meta.passkeyUserId),
          username: String(meta.username),
          displayName: String(meta.displayName),
          role: meta.role === 'admin' ? 'admin' : 'member',
          email: internalEmail(userId),
        },
      });
      await tx.passkey.create({
        data: {
          credentialID: credential.id,
          userId,
          publicKey: Buffer.from(credential.publicKey).toString('base64'),
          counter: credential.counter,
          deviceType: credentialDeviceType,
          backedUp: credentialBackedUp,
          aaguid: aaguid || ZERO_AAGUID,
          name: friendlyName,
          transports: transports.join(','),
        },
      });
      await consumeInviteRecord(tx, invite, userId);
      if (invite.tripId) {
        await attachUserToTripTx(tx, {
          tripId: invite.tripId,
          userId,
          displayName: String(meta.displayName),
          tripRole: invite.tripRole,
          travelerId: invite.travelerId,
        });
      }
    });

    const createdUser = await loadUserDtoById(userId);
    if (!createdUser) {
      return { ok: false, status: 500, message: '账号创建成功但加载失败' };
    }
    return { ok: true, user: createdUser, tripId: invite.tripId || undefined };
  } catch (err) {
    if (err instanceof TripCollabError) {
      return { ok: false, status: err.status, message: err.message };
    }
    return {
      ok: false,
      status: 400,
      message: err instanceof Error ? `通行密钥加入失败：${err.message}` : '通行密钥加入失败',
    };
  }
}
