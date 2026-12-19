import { scryptSync } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.includes('/server/') && specifier.startsWith('.') && specifier.endsWith('.js')) {
      try { return next(specifier, context); } catch { return next(specifier.slice(0, -3) + '.ts', context); }
    }
    return next(specifier, context);
  },
});

test('Hono and Better Auth enforce invite-only login and workspace access', async t => {
  const sql = execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'diff',
    '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'], { encoding: 'utf8' });
  const db = new PGlite();
  await db.exec(sql);
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  globalThis.__tripmapPrisma = prisma;
  const { handleTripMapRequest } = await import('../server/apiHandler.ts');
  const server = createServer(handleTripMapRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.close();
    await prisma.$disconnect();
    await db.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.APP_ACCESS_CODE = 'setup';
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';
  process.env.GITHUB_CLIENT_ID = 'local-only';
  process.env.GITHUB_CLIENT_SECRET = 'local-only';
  let cookie = '';
  async function request(path, status, body, method = body ? 'POST' : 'GET') {
    const res = await fetch(origin + path, {
      method, headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, status, path + ' ' + (data.message || data.error || ''));
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const session = res.headers.getSetCookie().find(value => value.includes('session_token='));
    if (session) cookie = session.split(';')[0];
    return data;
  }
  const admin = { username: '管理者', password: 'admin-test-only', displayName: 'Admin', accessCode: 'setup' };
  await request('/api/state', 401);
  await request('/api?__route=%2Fapi%2Fstate', 401);
  const crossSite = await fetch(origin + '/api/auth/setup', {
    method: 'POST', headers: { origin: 'https://example.invalid' }, body: JSON.stringify(admin),
  });
  assert.equal(crossSite.status, 403);
  await request('/api/auth/sign-up/email', 404, {});
  await request('/api/auth/setup', 401, { ...admin, accessCode: '' });
  const { user } = await request('/api/auth/setup', 200, admin);
  assert.equal(user.role, 'admin');
  assert.equal((await request('/api/auth/status', 200)).user.id, user.id);
  await request('/api/admin/overview', 200);
  await request('/api/auth/setup', 409, admin);
  await request('/api?__route=%2Fapi%2Fstate', 200);
  const old = cookie;
  await request('/api/auth/logout', 200, {});
  cookie = old;
  await request('/api/admin/overview', 401);
  await request('/api/auth/login', 401, { ...admin, password: 'wrong-password' });
  await request('/api/auth/login', 200, admin);
  const options = await request('/api/account/passkeys/register/options', 200, {});
  assert.ok(options.options.challenge);
  assert.equal(options.options.user.id, user.passkeyUserId);
  const redirect = await fetch(origin + '/api/auth/oauth/github/start?mode=link', {
    redirect: 'manual', headers: { cookie, origin },
  });
  assert.equal(redirect.status, 302);
  const location = new URL(redirect.headers.get('location'), origin);
  assert.equal(location.hostname, 'github.com');
  assert.equal(location.searchParams.get('redirect_uri'), origin + '/api/auth/callback/github');
  await request('/api/account/password', 200, { currentPassword: admin.password, newPassword: 'changed-password' }, 'PUT');
  await request('/api/admin/overview', 200);
  const { invite } = await request('/api/admin/invites', 200, {});
  await request('/api/auth/logout', 200, {});
  const join = '/api/auth/invite/' + invite.code + '/accept';
  await request(join, 200, { ...admin, username: 'member' });
  await request('/api/admin/overview', 403);
  await request('/api/account/me', 200);
  await request(join, 400, { ...admin, username: 'another' });
  await request('/api/auth/logout', 200, {});
  await request('/api/auth/login', 200, { ...admin, password: 'changed-password' });
  await request('/api/auth/logout', 200, {});

  const salt = Buffer.from('legacy-test-salt');
  const digest = scryptSync(admin.password, salt, 64);
  const legacy = await prisma.user.create({ data: {
    id: 'old-admin', username: 'previous', displayName: 'Previous', passkeyUserId: 'old-key',
    passwordHash: ['scrypt', salt.toString('base64url'), digest.toString('base64url')].join('$'),
  } });
  const upgraded = await request('/api/auth/login', 200, { ...admin, username: legacy.username });
  assert.equal(upgraded.user.id, legacy.id);
  assert.equal((await prisma.user.findUnique({ where: { id: legacy.id } })).passwordHash, null);
  assert.equal(await prisma.account.count({ where: { userId: legacy.id, providerId: 'credential' } }), 1);
});
