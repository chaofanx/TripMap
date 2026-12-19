import 'webauthn-polyfills';
import type { AuthUser, PasskeyCredentialItem } from './authService';
import { api } from './http';

interface ClientCapabilities {
  conditionalGet?: boolean;
  passkeyPlatformAuthenticator?: boolean;
}

type ExtendedPublicKeyCredentialStatic = typeof PublicKeyCredential & {
  getClientCapabilities?: () => Promise<ClientCapabilities>;
  parseCreationOptionsFromJSON?: (options: Record<string, unknown>) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (options: Record<string, unknown>) => PublicKeyCredentialRequestOptions;
  signalUnknownCredential?: (opts: { rpId: string; credentialId: string }) => Promise<void>;
  signalAllAcceptedCredentials?: (opts: {
    rpId: string;
    userId: string;
    allAcceptedCredentialIds: string[];
  }) => Promise<void>;
  signalCurrentUserDetails?: (opts: {
    rpId: string;
    userId: string;
    name: string;
    displayName: string;
  }) => Promise<void>;
};

function getPKC(): ExtendedPublicKeyCredentialStatic | null {
  if (typeof window === 'undefined' || !('PublicKeyCredential' in window)) return null;
  return window.PublicKeyCredential as ExtendedPublicKeyCredentialStatic;
}

/** Valid unpadded Base64URL: non-empty, [A-Za-z0-9_-] only, no '=' padding, length % 4 !== 1 */
export function isValidBase64Url(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length % 4 !== 1 &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}

export interface PasskeyCapabilities {
  supported: boolean;
  platformAuthenticator: boolean;
  conditionalGet: boolean;
}

export async function getPasskeyCapabilities(): Promise<PasskeyCapabilities> {
  const PKC = getPKC();
  if (!PKC || !navigator.credentials) {
    return { supported: false, platformAuthenticator: false, conditionalGet: false };
  }
  try {
    if (typeof PKC.getClientCapabilities === 'function') {
      const caps = await PKC.getClientCapabilities();
      return {
        supported: Boolean(caps.passkeyPlatformAuthenticator || caps.conditionalGet),
        platformAuthenticator: Boolean(caps.passkeyPlatformAuthenticator),
        conditionalGet: Boolean(caps.conditionalGet),
      };
    }
    const platform =
      typeof PKC.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
        ? await PKC.isUserVerifyingPlatformAuthenticatorAvailable()
        : false;
    const conditional =
      typeof PKC.isConditionalMediationAvailable === 'function'
        ? await PKC.isConditionalMediationAvailable()
        : false;
    return {
      supported: platform || conditional,
      platformAuthenticator: platform,
      conditionalGet: conditional,
    };
  } catch {
    return { supported: false, platformAuthenticator: false, conditionalGet: false };
  }
}

async function safeSignalUnknownCredential(rpId: string | undefined, credentialId: string | undefined) {
  const PKC = getPKC();
  if (!PKC?.signalUnknownCredential || !rpId || !isValidBase64Url(credentialId)) return;
  try {
    await PKC.signalUnknownCredential({ rpId, credentialId });
  } catch (e) {
    console.warn('SignalUnknownCredential sync warning:', e);
  }
}

export async function syncAcceptedPasskeys(
  rpId: string,
  userId: string,
  credentials: Array<{ id: string }>
): Promise<void> {
  const PKC = getPKC();
  if (!PKC?.signalAllAcceptedCredentials) return;
  const credentialIds = credentials.map((c) => c.id);
  if (!rpId || !isValidBase64Url(userId) || !credentialIds.every(isValidBase64Url)) {
    return;
  }
  try {
    await PKC.signalAllAcceptedCredentials({
      rpId,
      userId,
      allAcceptedCredentialIds: credentialIds,
    });
  } catch (e) {
    console.warn('SignalAllAcceptedCredentials sync warning:', e);
  }
}

export async function syncCurrentUserPasskeyDetails(
  rpId: string,
  userId: string,
  name: string,
  displayName: string
): Promise<void> {
  const PKC = getPKC();
  if (!PKC?.signalCurrentUserDetails) return;
  if (!rpId || !isValidBase64Url(userId)) return;
  try {
    await PKC.signalCurrentUserDetails({
      rpId,
      userId,
      name,
      displayName,
    });
  } catch (e) {
    console.warn('SignalCurrentUserDetails sync warning:', e);
  }
}

function serializeCredentialToJson(cred: PublicKeyCredential): Record<string, any> {
  const withToJson = cred as PublicKeyCredential & { toJSON?: () => Record<string, any> };
  if (typeof withToJson.toJSON === 'function') {
    return withToJson.toJSON();
  }
  throw new Error('当前浏览器不支持通行密钥序列化，请升级浏览器后重试');
}

function explainWebAuthnError(err: unknown): { cancelled: boolean; message: string } {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError') {
    return { cancelled: true, message: '已取消通行密钥验证或操作超时' };
  }
  if (name === 'AbortError') {
    return { cancelled: true, message: '' };
  }
  if (name === 'InvalidStateError') {
    return { cancelled: false, message: '当前设备或密码管理器已经为该账号绑定过通行密钥了' };
  }
  if (name === 'SecurityError') {
    return {
      cancelled: false,
      message: '当前访问地址不支持通行密钥（请使用 https:// 域名或 http://localhost 访问）',
    };
  }
  return {
    cancelled: false,
    message: err instanceof Error ? err.message : '通行密钥操作失败',
  };
}

/**
 * Starts silent Conditional UI autofill on the sign-in screen.
 * Resolves with `{ ok: true, user }` if the user picks a passkey from the browser autofill menu.
 */
interface PasskeyOptionsResponse {
  ok?: boolean;
  options?: Record<string, unknown>;
  message?: string;
}

interface PasskeyLoginResponse {
  ok?: boolean;
  user?: AuthUser;
  message?: string;
}

interface PasskeyRegisterResponse {
  ok?: boolean;
  passkey?: PasskeyCredentialItem;
  credentials?: PasskeyCredentialItem[];
  user?: AuthUser;
  message?: string;
}

export async function startConditionalPasskeyLogin(
  signal: AbortSignal
): Promise<{ ok: true; user: AuthUser } | { ok: false; silent: boolean; message?: string }> {
  const PKC = getPKC();
  if (!PKC?.parseRequestOptionsFromJSON) {
    return { ok: false, silent: true };
  }
  const caps = await getPasskeyCapabilities();
  if (!caps.conditionalGet) {
    return { ok: false, silent: true };
  }

  let optionsJson: Record<string, unknown>;
  const optResult = await api.post<PasskeyOptionsResponse>('/api/auth/passkey/login/options');
  if (!optResult.ok || !optResult.data.ok || !optResult.data.options) {
    return { ok: false, silent: true };
  }
  optionsJson = optResult.data.options;

  const publicKey = PKC.parseRequestOptionsFromJSON(optionsJson);
  let credential: Credential | null = null;
  try {
    credential = await navigator.credentials.get({
      publicKey,
      signal,
      mediation: 'conditional',
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return { ok: false, silent: true };
    }
    return { ok: false, silent: true };
  }

  if (!credential) {
    return { ok: false, silent: true };
  }

  const encoded = serializeCredentialToJson(credential as PublicKeyCredential);
  const verifyResult = await api.post<PasskeyLoginResponse>('/api/auth/passkey/login/verify', encoded);
  const verifyData = verifyResult.data;
  if (verifyResult.ok && verifyData.ok && verifyData.user) {
    return { ok: true, user: verifyData.user };
  }
  if (verifyResult.status === 404) {
    await safeSignalUnknownCredential(publicKey.rpId, encoded.id);
  }
  return {
    ok: false,
    silent: false,
    message: verifyResult.offline ? '网络异常，通行密钥验证失败' : verifyData.message || '通行密钥登录失败',
  };
}

/** Explicit button-triggered discoverable passkey login */
export async function loginWithPasskeyButton(
  signal?: AbortSignal
): Promise<{ ok: boolean; user?: AuthUser; cancelled?: boolean; message?: string }> {
  const PKC = getPKC();
  if (!PKC?.parseRequestOptionsFromJSON) {
    return { ok: false, message: '当前浏览器不支持通行密钥，请使用账号密码登录' };
  }

  const optResult = await api.post<PasskeyOptionsResponse>('/api/auth/passkey/login/options');
  const optData = optResult.data;
  if (!optResult.ok || !optData.ok || !optData.options) {
    return {
      ok: false,
      message: optResult.offline ? '网络异常，请重试' : optData.message || '无法发起通行密钥登录',
    };
  }

  const publicKey = PKC.parseRequestOptionsFromJSON(optData.options);
  let credential: Credential | null = null;
  try {
    credential = await navigator.credentials.get({
      publicKey,
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    const info = explainWebAuthnError(err);
    return { ok: false, cancelled: info.cancelled, message: info.message };
  }

  if (!credential) {
    return { ok: false, cancelled: true, message: '未选择通行密钥' };
  }

  const encoded = serializeCredentialToJson(credential as PublicKeyCredential);
  const verifyResult = await api.post<PasskeyLoginResponse>('/api/auth/passkey/login/verify', encoded);
  const verifyData = verifyResult.data;
  if (verifyResult.ok && verifyData.ok && verifyData.user) {
    return { ok: true, user: verifyData.user };
  }
  if (verifyResult.status === 404) {
    await safeSignalUnknownCredential(publicKey.rpId, encoded.id);
  }
  return {
    ok: false,
    message: verifyResult.offline
      ? '验证请求失败：网络异常'
      : verifyData.message || '通行密钥验证失败',
  };
}

/** Register a new passkey for the currently signed-in user */
export async function registerNewPasskey(promotion = false): Promise<{
  ok: boolean;
  passkey?: PasskeyCredentialItem;
  credentials?: PasskeyCredentialItem[];
  user?: AuthUser;
  cancelled?: boolean;
  message?: string;
}> {
  const PKC = getPKC();
  if (!PKC?.parseCreationOptionsFromJSON) {
    return { ok: false, message: '当前浏览器不支持创建通行密钥' };
  }

  const optResult = await api.post<PasskeyOptionsResponse>('/api/account/passkeys/register/options', { promotion });
  const optData = optResult.data;
  if (!optResult.ok || !optData.ok || !optData.options) {
    return {
      ok: false,
      message: optResult.offline ? '网络异常，请重试' : optData.message || '无法获取通行密钥注册参数',
    };
  }

  const publicKey = PKC.parseCreationOptionsFromJSON(optData.options);
  let credential: Credential | null = null;
  try {
    credential = await navigator.credentials.create({ publicKey });
  } catch (err) {
    const info = explainWebAuthnError(err);
    return { ok: false, cancelled: info.cancelled, message: info.message };
  }

  if (!credential) {
    return { ok: false, cancelled: true, message: '未完成通行密钥创建' };
  }

  const encoded = serializeCredentialToJson(credential as PublicKeyCredential);
  const verifyResult = await api.post<PasskeyRegisterResponse>('/api/account/passkeys/register/verify', encoded);
  const verifyData = verifyResult.data;
  if (!verifyResult.ok || !verifyData.ok) {
    await safeSignalUnknownCredential(publicKey.rp?.id, encoded.id);
    return {
      ok: false,
      message: verifyResult.offline
        ? '绑定请求失败：网络异常'
        : verifyData.message || '通行密钥绑定校验失败',
    };
  }
  return {
    ok: true,
    passkey: verifyData.passkey,
    credentials: verifyData.credentials,
    user: verifyData.user,
  };
}

/** One-step passwordless invite acceptance with Passkey */
export async function joinInviteWithPasskey(input: {
  inviteCode: string;
  displayName: string;
  username: string;
}): Promise<{ ok: boolean; user?: AuthUser; cancelled?: boolean; message?: string }> {
  const PKC = getPKC();
  if (!PKC?.parseCreationOptionsFromJSON) {
    return { ok: false, message: '当前浏览器不支持通行密钥，请切换到密码加入' };
  }

  const optResult = await api.post<PasskeyOptionsResponse>('/api/auth/passkey/invite/options', input);
  const optData = optResult.data;
  if (!optResult.ok || !optData.ok || !optData.options) {
    return {
      ok: false,
      message: optResult.offline ? '网络异常，请重试' : optData.message || '无法发起通行密钥加入',
    };
  }

  const publicKey = PKC.parseCreationOptionsFromJSON(optData.options);
  let credential: Credential | null = null;
  try {
    credential = await navigator.credentials.create({ publicKey });
  } catch (err) {
    const info = explainWebAuthnError(err);
    return { ok: false, cancelled: info.cancelled, message: info.message };
  }

  if (!credential) {
    return { ok: false, cancelled: true, message: '已取消通行密钥创建' };
  }

  const encoded = serializeCredentialToJson(credential as PublicKeyCredential);
  const verifyResult = await api.post<PasskeyLoginResponse>('/api/auth/passkey/invite/verify', encoded);
  const verifyData = verifyResult.data;
  if (!verifyResult.ok || !verifyData.ok || !verifyData.user) {
    await safeSignalUnknownCredential(publicKey.rp?.id, encoded.id);
    return {
      ok: false,
      message: verifyResult.offline
        ? '加入请求失败：网络异常'
        : verifyData.message || '通行密钥加入校验失败',
    };
  }
  return { ok: true, user: verifyData.user };
}
