import './helpers/registerAliases.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword } from 'better-auth/crypto';
import { createTestDb } from './helpers/pgliteDb.mjs';
import {
  createInitialAdminUser,
  createInviteLinkRecord,
  getAuthBootstrapState,
  getSessionContext,
  getValidInviteByCode,
  revokeAllUserSessions,
} from '../server/auth.ts';
import {
  authRequestOptions,
  createUserSession,
  extractSetCookies,
  getAuth,
  internalEmail,
  revokeCurrentSession,
} from '../server/betterAuth.ts';
import { checkOriginAndConfig } from '../server/routeUtils.ts';
import { POST as passkeyRegisterOptions } from '../src/app/api/account/passkeys/register/options/route.ts';
import { GET as oauthStart } from '../src/app/api/auth/oauth/[provider]/start/route.ts';
import { GET as healthGet } from '../src/app/api/health/route.ts';
import { GET as amapSearchGet } from '../src/app/api/amap/search/route.ts';

function cookieHeaderFromSetCookies(setCookies) {
  const tokenCookie = setCookies.find(v => v.includes('session_token='));
  return tokenCookie ? tokenCookie.split(';')[0] : '';
}

test('Web Standard Better Auth enforces setup, invite-only access, origin guard, passkey options, and OAuth redirect', async t => {
  const { prisma } = await createTestDb(t);
  const origin = 'http://127.0.0.1:5173';
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.APP_ACCESS_CODE = 'setup-code';
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';
  process.env.GITHUB_CLIENT_ID = 'local-only';
  process.env.GITHUB_CLIENT_SECRET = 'local-only';
  t.after(() => {
    delete process.env.GITHUB_CLIENT_ID;
    delete process.env.GITHUB_CLIENT_SECRET;
  });

  // Uninitialized state
  const healthRes = await healthGet(new Request(`${origin}/api/health`));
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.needsSetup, true);
  assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');

  // Unauthenticated protected route returns 401
  const unauthRes = await amapSearchGet(new Request(`${origin}/api/amap/search?keywords=test`));
  assert.equal(unauthRes.status, 401);

  // Cross-site Origin on non-GET is blocked with 403
  const crossSiteGuard = checkOriginAndConfig(
    new Request(`${origin}/api/upload`, {
      method: 'POST',
      headers: { origin: 'https://evil.invalid' },
    })
  );
  assert.ok(crossSiteGuard);
  assert.equal(crossSiteGuard.status, 403);

  // Initial admin creation
  const passwordHash = await hashPassword('admin-test-only');
  const admin = await createInitialAdminUser({
    username: '管理者',
    displayName: 'Admin',
    credentialHash: passwordHash,
  });
  assert.equal(admin.role, 'admin');
  assert.equal((await getAuthBootstrapState()).needsSetup, false);
  await assert.rejects(() =>
    createInitialAdminUser({ username: 'second', displayName: 'Second', credentialHash: passwordHash })
  );

  // Issue session cookie
  const baseHeaders = new Headers({ origin, host: '127.0.0.1:5173' });
  const setCookies = await createUserSession(baseHeaders, admin.id);
  const cookie = cookieHeaderFromSetCookies(setCookies);
  assert.ok(cookie, 'session cookie must be issued');

  const sessionHeaders = new Headers({ origin, host: '127.0.0.1:5173', cookie });
  const ctx = await getSessionContext(sessionHeaders);
  assert.equal(ctx?.user.id, admin.id);
  assert.equal(ctx?.user.hasPassword, true);
  assert.equal(ctx?.user.passkeyCount, 0);
  assert.deepEqual(ctx?.user.oauthAccounts, []);
  assert.equal(
    await getSessionContext(new Headers({ origin, host: '127.0.0.1:5173', cookie: `${cookie}x` })),
    null
  );

  // Passkey registration options (both fresh and >1 day old session)
  const optRes1 = await passkeyRegisterOptions(
    new Request(`${origin}/api/account/passkeys/register/options`, {
      method: 'POST',
      headers: sessionHeaders,
    })
  );
  assert.equal(optRes1.status, 200);
  const optData1 = await optRes1.json();
  assert.ok(optData1.options.challenge);
  assert.equal(optData1.options.user.id, admin.passkeyUserId);

  await prisma.session.updateMany({
    where: { userId: admin.id },
    data: { createdAt: new Date(Date.now() - 2 * 86400_000) },
  });
  const optRes2 = await passkeyRegisterOptions(
    new Request(`${origin}/api/account/passkeys/register/options`, {
      method: 'POST',
      headers: sessionHeaders,
    })
  );
  assert.equal(optRes2.status, 200);

  // OAuth link redirect
  const oauthRes = await oauthStart(
    new Request(`${origin}/api/auth/oauth/github/start?mode=link`, { headers: sessionHeaders }),
    { params: Promise.resolve({ provider: 'github' }) }
  );
  assert.equal(oauthRes.status, 302);
  const location = new URL(oauthRes.headers.get('location'), origin);
  assert.equal(location.hostname, 'github.com');
  assert.equal(location.searchParams.get('redirect_uri'), `${origin}/api/auth/callback/github`);

  // Password sign-in works and wrong password fails
  const wrongSignIn = await getAuth(baseHeaders).api.signInEmail({
    ...authRequestOptions(baseHeaders),
    body: { email: internalEmail(admin.id), password: 'wrong' },
  });
  assert.equal(wrongSignIn.ok, false);

  const okSignIn = await getAuth(baseHeaders).api.signInEmail({
    ...authRequestOptions(baseHeaders),
    body: { email: internalEmail(admin.id), password: 'admin-test-only' },
  });
  assert.equal(okSignIn.ok, true);
  assert.ok(cookieHeaderFromSetCookies(extractSetCookies(okSignIn)));

  // Invite creation & lookup
  const invite = await createInviteLinkRecord({ createdById: admin.id, kind: 'invite', role: 'member' });
  assert.ok(await getValidInviteByCode(invite.code));
  assert.equal(await getValidInviteByCode('nonexistent'), null);

  // Revoke session
  await revokeCurrentSession(sessionHeaders);
  assert.equal(await getSessionContext(sessionHeaders), null);

  // Revoking all sessions invalidates every session
  const newCookie = cookieHeaderFromSetCookies(await createUserSession(baseHeaders, admin.id));
  const newSessionHeaders = new Headers({ origin, host: '127.0.0.1:5173', cookie: newCookie });
  assert.equal((await getSessionContext(newSessionHeaders))?.user.id, admin.id);

  // Disabled users and expired sessions return null immediately from single-query lookup
  await prisma.user.update({ where: { id: admin.id }, data: { disabled: true } });
  assert.equal(await getSessionContext(newSessionHeaders), null);
  await prisma.user.update({ where: { id: admin.id }, data: { disabled: false } });
  assert.equal((await getSessionContext(newSessionHeaders))?.user.id, admin.id);

  await prisma.session.updateMany({
    where: { userId: admin.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal(await getSessionContext(newSessionHeaders), null);

  await revokeAllUserSessions(admin.id);
  assert.equal(await getSessionContext(new Headers({ origin, cookie: newCookie })), null);
});
