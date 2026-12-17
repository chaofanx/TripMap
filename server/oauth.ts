import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getPrisma } from './prismaClient.js';
import {
  clearCookie,
  consumeAuthChallenge,
  createAuthChallenge,
  createInitialAdminUser,
  createUserSession,
  ensureUniqueUsername,
  generatePasskeyUserId,
  generateUserId,
  getRequestOrigin,
  getSessionContext,
  getUserCount,
  getValidInviteByCode,
  OAUTH_STATE_COOKIE_NAME,
  parseCookies,
  setCookie,
  verifySetupAccessCode,
  type OAuthProvider,
} from './auth.js';

interface OAuthProfile {
  provider: OAuthProvider;
  providerAccountId: string;
  email: string;
  displayName: string;
  usernameHint: string;
  avatarUrl: string;
}

export function getConfiguredOAuthProviders(): OAuthProvider[] {
  const providers: OAuthProvider[] = [];
  if (
    String(process.env.GITHUB_CLIENT_ID || '').trim() &&
    String(process.env.GITHUB_CLIENT_SECRET || '').trim()
  ) {
    providers.push('github');
  }
  if (
    String(process.env.GOOGLE_CLIENT_ID || '').trim() &&
    String(process.env.GOOGLE_CLIENT_SECRET || '').trim()
  ) {
    providers.push('google');
  }
  return providers;
}

function isProviderConfigured(provider: string): provider is OAuthProvider {
  return (getConfiguredOAuthProviders() as string[]).includes(provider);
}

function redirect(res: ServerResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.end();
}

function buildErrorRedirect(code: string, extraPath = '/'): string {
  const sep = extraPath.includes('?') ? '&' : '?';
  return `${extraPath}${sep}authError=${encodeURIComponent(code)}`;
}

function pkceChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

export async function startOAuthFlow(
  req: IncomingMessage,
  res: ServerResponse,
  providerRaw: string,
  parsedUrl: URL
): Promise<void> {
  if (!isProviderConfigured(providerRaw)) {
    redirect(res, buildErrorRedirect('oauth_not_configured'));
    return;
  }
  const provider: OAuthProvider = providerRaw;
  const mode = String(parsedUrl.searchParams.get('mode') || 'login').trim();
  const inviteCode = String(parsedUrl.searchParams.get('invite') || '').trim();
  const setupCode = String(parsedUrl.searchParams.get('setupCode') || '').trim();

  let linkUserId: string | null = null;
  if (mode === 'link') {
    const ctx = await getSessionContext(req);
    if (!ctx) {
      redirect(res, buildErrorRedirect('login_required'));
      return;
    }
    linkUserId = ctx.user.id;
  } else if (mode === 'invite') {
    const invite = await getValidInviteByCode(inviteCode);
    if (!invite || invite.kind !== 'invite') {
      redirect(res, buildErrorRedirect('invalid_invite'));
      return;
    }
  } else if (mode === 'setup') {
    const count = await getUserCount();
    if (count > 0) {
      redirect(res, buildErrorRedirect('already_initialized'));
      return;
    }
    if (!verifySetupAccessCode(setupCode)) {
      redirect(res, buildErrorRedirect('invalid_setup_code'));
      return;
    }
  } else if (mode !== 'login') {
    redirect(res, buildErrorRedirect('invalid_oauth_mode'));
    return;
  }

  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const stateId = await createAuthChallenge({
    kind: 'oauth_state',
    challenge: codeVerifier,
    userId: linkUserId,
    metadata: {
      provider,
      mode,
      inviteCode: mode === 'invite' ? inviteCode : undefined,
    },
  });

  setCookie(req, res, OAUTH_STATE_COOKIE_NAME, stateId, 600);
  const callbackUrl = `${getRequestOrigin(req)}/api/auth/oauth/${provider}/callback`;

  if (provider === 'github') {
    const authUrl = new URL('https://github.com/login/oauth/authorize');
    authUrl.searchParams.set('client_id', String(process.env.GITHUB_CLIENT_ID).trim());
    authUrl.searchParams.set('redirect_uri', callbackUrl);
    authUrl.searchParams.set('scope', 'read:user user:email');
    authUrl.searchParams.set('state', stateId);
    redirect(res, authUrl.toString());
    return;
  }

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', String(process.env.GOOGLE_CLIENT_ID).trim());
  authUrl.searchParams.set('redirect_uri', callbackUrl);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', stateId);
  authUrl.searchParams.set('code_challenge', pkceChallenge(codeVerifier));
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('prompt', 'select_account');
  redirect(res, authUrl.toString());
}

async function fetchGitHubProfile(code: string, callbackUrl: string): Promise<OAuthProfile> {
  const tokenResp = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: String(process.env.GITHUB_CLIENT_ID).trim(),
      client_secret: String(process.env.GITHUB_CLIENT_SECRET).trim(),
      code,
      redirect_uri: callbackUrl,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const tokenData = (await tokenResp.json()) as { access_token?: string; error?: string };
  if (!tokenResp.ok || !tokenData.access_token) {
    throw new Error(tokenData.error || 'GitHub 授权码换取令牌失败');
  }

  const headers = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'TripMap',
  };

  const userResp = await fetch('https://api.github.com/user', {
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!userResp.ok) {
    throw new Error('获取 GitHub 用户信息失败');
  }
  const userJson = (await userResp.json()) as {
    id?: number | string;
    login?: string;
    name?: string;
    email?: string | null;
    avatar_url?: string;
  };

  let email = String(userJson.email || '').trim();
  if (!email) {
    const emailResp = await fetch('https://api.github.com/user/emails', {
      headers,
      signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    if (emailResp?.ok) {
      const emails = (await emailResp.json()) as Array<{
        email?: string;
        primary?: boolean;
        verified?: boolean;
      }>;
      const primary = emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified);
      email = String(primary?.email || '').trim();
    }
  }

  const login = String(userJson.login || '').trim();
  const displayName = String(userJson.name || login || 'GitHub 用户').trim();
  return {
    provider: 'github',
    providerAccountId: String(userJson.id || ''),
    email,
    displayName,
    usernameHint: login || email.split('@')[0] || 'github_user',
    avatarUrl: String(userJson.avatar_url || ''),
  };
}

async function fetchGoogleProfile(
  code: string,
  codeVerifier: string,
  callbackUrl: string
): Promise<OAuthProfile> {
  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: String(process.env.GOOGLE_CLIENT_ID).trim(),
      client_secret: String(process.env.GOOGLE_CLIENT_SECRET).trim(),
      code,
      code_verifier: codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: callbackUrl,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const tokenData = (await tokenResp.json()) as { access_token?: string; error?: string };
  if (!tokenResp.ok || !tokenData.access_token) {
    throw new Error(tokenData.error || 'Google 授权码换取令牌失败');
  }

  const userResp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!userResp.ok) {
    throw new Error('获取 Google 用户信息失败');
  }
  const userJson = (await userResp.json()) as {
    sub?: string;
    email?: string;
    name?: string;
    picture?: string;
  };
  const email = String(userJson.email || '').trim();
  const displayName = String(userJson.name || email.split('@')[0] || 'Google 用户').trim();
  return {
    provider: 'google',
    providerAccountId: String(userJson.sub || ''),
    email,
    displayName,
    usernameHint: email.split('@')[0] || 'google_user',
    avatarUrl: String(userJson.picture || ''),
  };
}

export async function handleOAuthCallback(
  req: IncomingMessage,
  res: ServerResponse,
  providerRaw: string,
  parsedUrl: URL
): Promise<void> {
  const cookies = parseCookies(req);
  const cookieState = cookies[OAUTH_STATE_COOKIE_NAME];
  clearCookie(req, res, OAUTH_STATE_COOKIE_NAME);

  if (!isProviderConfigured(providerRaw)) {
    redirect(res, buildErrorRedirect('oauth_not_configured'));
    return;
  }
  const provider: OAuthProvider = providerRaw;

  const oauthErr = parsedUrl.searchParams.get('error');
  if (oauthErr) {
    redirect(res, buildErrorRedirect('oauth_cancelled'));
    return;
  }

  const code = String(parsedUrl.searchParams.get('code') || '').trim();
  const stateParam = String(parsedUrl.searchParams.get('state') || '').trim();

  if (!code || !stateParam || !cookieState || stateParam !== cookieState) {
    redirect(res, buildErrorRedirect('oauth_state_mismatch'));
    return;
  }

  const stored = await consumeAuthChallenge(stateParam, 'oauth_state');
  if (!stored || stored.metadata?.provider !== provider) {
    redirect(res, buildErrorRedirect('oauth_expired'));
    return;
  }

  const callbackUrl = `${getRequestOrigin(req)}/api/auth/oauth/${provider}/callback`;
  let profile: OAuthProfile;
  try {
    profile =
      provider === 'github'
        ? await fetchGitHubProfile(code, callbackUrl)
        : await fetchGoogleProfile(code, stored.challenge, callbackUrl);
  } catch {
    redirect(res, buildErrorRedirect('oauth_exchange_failed'));
    return;
  }

  if (!profile.providerAccountId) {
    redirect(res, buildErrorRedirect('oauth_profile_invalid'));
    return;
  }

  const prisma = getPrisma();
  const mode = String(stored.metadata?.mode || 'login');
  const existingLink = await prisma.oAuthAccount.findUnique({
    where: {
      provider_providerAccountId: {
        provider,
        providerAccountId: profile.providerAccountId,
      },
    },
    include: { user: true },
  });

  if (mode === 'login') {
    if (!existingLink) {
      redirect(res, buildErrorRedirect('oauth_not_linked'));
      return;
    }
    if (existingLink.user.disabled) {
      redirect(res, buildErrorRedirect('account_disabled'));
      return;
    }
    // Keep avatar/email fresh if user has no avatar yet
    if (!existingLink.user.avatarUrl && profile.avatarUrl) {
      void prisma.user
        .update({
          where: { id: existingLink.userId },
          data: { avatarUrl: profile.avatarUrl },
        })
        .catch(() => {});
    }
    await createUserSession(req, res, existingLink.userId);
    redirect(res, '/');
    return;
  }

  if (mode === 'link') {
    const ctx = await getSessionContext(req);
    if (!ctx || ctx.user.id !== stored.userId) {
      redirect(res, buildErrorRedirect('login_required'));
      return;
    }
    if (existingLink && existingLink.userId !== ctx.user.id) {
      redirect(res, buildErrorRedirect('oauth_already_bound_other'));
      return;
    }
    if (!existingLink) {
      await prisma.oAuthAccount.create({
        data: {
          id: `oa_${crypto.randomBytes(10).toString('base64url')}`,
          userId: ctx.user.id,
          provider,
          providerAccountId: profile.providerAccountId,
          providerEmail: profile.email,
          providerName: profile.displayName,
          avatarUrl: profile.avatarUrl,
        },
      });
      if (!ctx.user.avatarUrl && profile.avatarUrl) {
        await prisma.user.update({
          where: { id: ctx.user.id },
          data: { avatarUrl: profile.avatarUrl },
        });
      }
    }
    redirect(res, `/?linked=${encodeURIComponent(provider)}`);
    return;
  }

  if (mode === 'setup') {
    const count = await getUserCount();
    if (count > 0) {
      redirect(res, buildErrorRedirect('already_initialized'));
      return;
    }
    const username = await ensureUniqueUsername(profile.usernameHint);
    const admin = await createInitialAdminUser({
      username,
      displayName: profile.displayName,
      avatarUrl: profile.avatarUrl,
      passwordHash: null,
    });
    await prisma.oAuthAccount.create({
      data: {
        id: `oa_${crypto.randomBytes(10).toString('base64url')}`,
        userId: admin.id,
        provider,
        providerAccountId: profile.providerAccountId,
        providerEmail: profile.email,
        providerName: profile.displayName,
        avatarUrl: profile.avatarUrl,
      },
    });
    await createUserSession(req, res, admin.id);
    redirect(res, '/?welcome=1');
    return;
  }

  if (mode === 'invite') {
    const inviteCode = String(stored.metadata?.inviteCode || '');
    const invite = await getValidInviteByCode(inviteCode);
    if (!invite || invite.kind !== 'invite') {
      redirect(res, buildErrorRedirect('invalid_invite'));
      return;
    }
    if (existingLink) {
      // Already has an account -> sign them in directly rather than failing confusingly
      if (existingLink.user.disabled) {
        redirect(res, buildErrorRedirect('account_disabled'));
        return;
      }
      await createUserSession(req, res, existingLink.userId);
      redirect(res, '/');
      return;
    }

    const userId = generateUserId();
    const passkeyUserId = generatePasskeyUserId();
    const username = await ensureUniqueUsername(profile.usernameHint);
    const displayName = invite.label || profile.displayName;

    await prisma.$transaction([
      prisma.user.create({
        data: {
          id: userId,
          passkeyUserId,
          username,
          displayName,
          avatarUrl: profile.avatarUrl,
          role: invite.role === 'admin' ? 'admin' : 'member',
          passwordHash: null,
        },
      }),
      prisma.oAuthAccount.create({
        data: {
          id: `oa_${crypto.randomBytes(10).toString('base64url')}`,
          userId,
          provider,
          providerAccountId: profile.providerAccountId,
          providerEmail: profile.email,
          providerName: profile.displayName,
          avatarUrl: profile.avatarUrl,
        },
      }),
      prisma.inviteToken.update({
        where: { id: invite.id },
        data: { usedAt: new Date(), usedById: userId },
      }),
    ]);

    await createUserSession(req, res, userId);
    redirect(res, '/?welcome=1');
    return;
  }

  redirect(res, '/');
}
