import { randomBytes } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { prismaAdapter } from '@better-auth/prisma-adapter';
import { passkey } from '@better-auth/passkey';
import { z } from 'zod';
import { getPrisma } from './prismaClient.ts';

const devSecret = randomBytes(48).toString('hex');

export function authOrigin(headers: Headers): string {
  const configured = process.env.BETTER_AUTH_URL || process.env.APP_ORIGIN;
  if (configured) return new URL(configured).origin;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  if (process.env.NODE_ENV === 'production') throw new Error('请配置 APP_ORIGIN');
  const host = headers.get('x-forwarded-host') || headers.get('host') || '127.0.0.1:5173';
  const proto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() || 'http';
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

export function authSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret && !process.env.VERCEL && process.env.NODE_ENV !== 'production') return devSecret;
  if (!secret || secret.length < 32) throw new Error('请配置至少 32 位的 BETTER_AUTH_SECRET');
  return secret;
}

// TripMap accepts usernames, including Chinese. This address is never used for delivery.
export function internalEmail(id: string) {
  return `${Buffer.from(id).toString('hex')}@tripmap.invalid`;
}

function provider(name: 'GITHUB' | 'GOOGLE') {
  const clientId = process.env[`${name}_CLIENT_ID`]?.trim();
  const clientSecret = process.env[`${name}_CLIENT_SECRET`]?.trim();
  return clientId && clientSecret ? { clientId, clientSecret, disableSignUp: true } : undefined;
}

export function getConfiguredOAuthProviders(): Array<'github' | 'google'> {
  return (['github', 'google'] as const).filter(id => provider(id === 'github' ? 'GITHUB' : 'GOOGLE'));
}

function buildAuth(origin: string, db = getPrisma()) {
  return betterAuth({
    appName: 'TripMap',
    baseURL: origin,
    secret: authSecret(),
    database: prismaAdapter(db, { provider: 'postgresql' }),
    user: { fields: { name: 'displayName', image: 'avatarUrl' } },
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 6 },
    socialProviders: { github: provider('GITHUB'), google: provider('GOOGLE') },
    account: {
      accountLinking: { enabled: true, disableImplicitLinking: true, allowDifferentEmails: true },
      encryptOAuthTokens: true,
    },
    // Passkey registration otherwise rejects sessions older than one day; ours last 30 days without refresh.
    session: { expiresIn: 30 * 86400, disableSessionRefresh: true, freshAge: 0 },
    databaseHooks: {
      session: {
        create: {
          before: async session => {
            const user = await db.user.findUnique({ where: { id: session.userId }, select: { disabled: true } });
            return user && !user.disabled ? { data: session } : false;
          },
        },
      },
    },
    plugins: [
      passkey({
        origin,
        rpID: process.env.WEBAUTHN_RP_ID || new URL(origin).hostname,
        rpName: process.env.WEBAUTHN_RP_NAME || 'TripMap',
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      }),
      {
        id: 'tripmap',
        endpoints: {
          // No HTTP path. Only trusted server flows (setup, redeemed invites) may issue sessions.
          issueTripSession: createAuthEndpoint({
            method: 'POST',
            body: z.object({ id: z.string() }),
          }, async ctx => {
            const adapter = ctx.context.internalAdapter;
            const user = await adapter.findUserById(ctx.body.id);
            if (!user) throw new Error('账号不存在');
            const session = await adapter.createSession(user.id);
            if (!session) throw new Error('无法创建会话');
            await setSessionCookie(ctx, { user, session });
            return ctx.json({ ok: true });
          }),
          verifySessionToken: createAuthEndpoint({
            method: 'GET',
            requireHeaders: true,
          }, async ctx => {
            const token = await ctx.getSignedCookie(
              ctx.context.authCookies.sessionToken.name,
              ctx.context.secret
            );
            return ctx.json({ token: typeof token === 'string' && token ? token : null });
          }),
        },
      },
    ],
  });
}

let cached:
  | { origin: string; db: ReturnType<typeof getPrisma>; auth: ReturnType<typeof buildAuth> }
  | undefined;
export function getAuth(headers: Headers) {
  const origin = authOrigin(headers);
  const db = getPrisma();
  if (cached?.origin !== origin || cached.db !== db) {
    cached = { origin, db, auth: buildAuth(origin, db) };
  }
  return cached.auth;
}

export function authRequestOptions(headers: Headers) {
  return { headers, asResponse: true as const };
}

export function extractSetCookies(response: Response): string[] {
  return response.headers.getSetCookie();
}

export function appendSetCookies(target: Headers, setCookies: string[]) {
  for (const cookie of setCookies) {
    target.append('Set-Cookie', cookie);
  }
}

export async function createUserSession(headers: Headers, id: string): Promise<string[]> {
  const response = await getAuth(headers).api.issueTripSession({
    ...authRequestOptions(headers),
    body: { id },
  });
  if (!response.ok) throw new Error('无法创建会话');
  return extractSetCookies(response);
}

export async function revokeCurrentSession(headers: Headers): Promise<string[]> {
  const response = await getAuth(headers).api.signOut(authRequestOptions(headers));
  return extractSetCookies(response);
}

export async function extractVerifiedSessionToken(headers: Headers): Promise<string | null> {
  const res = await getAuth(headers).api.verifySessionToken({ headers });
  return typeof res?.token === 'string' && res.token ? res.token : null;
}
