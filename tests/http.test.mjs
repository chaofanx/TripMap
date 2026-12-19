import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTH_REQUIRED_EVENT, api, apiError, failure } from '../src/services/http.ts';

const realFetch = globalThis.fetch;

function stubFetch(handler, events) {
  globalThis.fetch = (path, init) => Promise.resolve().then(() => handler(path, init));
  globalThis.window = {
    dispatchEvent: (e) => {
      events.push(e.type);
      return true;
    },
  };
}

test.afterEach(() => {
  globalThis.fetch = realFetch;
  delete globalThis.window;
});

test('sends JSON bodies with the content type and returns the parsed body', async () => {
  const calls = [];
  const events = [];
  stubFetch((path, init) => {
    calls.push({ path, init });
    return new Response('{"ok":true,"user":{"id":"u1"}}', { status: 200 });
  }, events);

  const r = await api.post('/api/auth/login', { username: 'a', password: 'b' });
  assert.equal(r.ok, true);
  assert.equal(r.status, 200);
  assert.equal(r.offline, false);
  assert.equal(r.authRequired, false);
  assert.equal(r.data.user.id, 'u1');

  const { method, headers, body } = calls[0].init;
  assert.equal(method, 'POST');
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(body, JSON.stringify({ username: 'a', password: 'b' }));
  assert.deepEqual(events, []);
});

test('keeps the method, extra init and a body-less request intact', async () => {
  const calls = [];
  stubFetch((path, init) => {
    calls.push({ path, init });
    return new Response(null, { status: 204 });
  }, []);

  const r = await api.get('/api/state', { cache: 'no-store' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, {});
  assert.equal(calls[0].path, '/api/state');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal('body' in calls[0].init, false);

  await api.delete('/api/admin/invites/x');
  assert.equal(calls[1].init.method, 'DELETE');
  await api.post('/api/auth/logout');
  assert.equal(calls[2].init.method, 'POST');
  assert.equal('body' in calls[2].init, false);
});

test('a non-JSON or empty body becomes an empty object', async () => {
  stubFetch(() => new Response('<html>Bad gateway</html>', { status: 502 }), []);
  const r = await api.get('/api/amap/search');
  assert.equal(r.ok, false);
  assert.equal(r.status, 502);
  assert.deepEqual(r.data, {});
});

test('a network failure is reported as offline instead of rejecting', async () => {
  stubFetch(() => {
    throw new TypeError('Failed to fetch');
  }, []);
  const r = await api.post('/api/state', {});
  assert.deepEqual(r, { ok: false, status: 0, data: {}, offline: true, authRequired: false });
  assert.equal(failure(r, '保存失败').message, '网络异常，请重试');
});

test('only the session-check 401 locks the page; wrong-password 401s do not', async () => {
  const events = [];
  stubFetch((path) => {
    if (path === '/api/state') {
      return new Response(JSON.stringify({ ok: false, authRequired: true }), { status: 401 });
    }
    if (path === '/api/auth/login') {
      return new Response(JSON.stringify({ ok: false, message: '登录名或密码不正确' }), { status: 401 });
    }
    return new Response('Unauthorized', { status: 401, headers: { 'Content-Type': 'text/plain' } });
  }, events);

  const state = await api.get('/api/state');
  assert.equal(state.authRequired, true);
  assert.deepEqual(events, [AUTH_REQUIRED_EVENT]);

  const login = await api.post('/api/auth/login', {});
  assert.equal(login.authRequired, false);
  assert.deepEqual(events, [AUTH_REQUIRED_EVENT]);
  assert.equal(failure(login, '登录失败').message, '登录名或密码不正确');

  // A 401 without a JSON body (e.g. from a proxy) is treated as an expired session.
  const plain = await api.get('/api/proxy');
  assert.equal(plain.authRequired, true);
  assert.deepEqual(events, [AUTH_REQUIRED_EVENT, AUTH_REQUIRED_EVENT]);
});

test('apiError prefers the server error, then its message, then the fallback', async () => {
  stubFetch((path) => {
    const body = path.endsWith('both') ? { error: 'e', message: 'm' } : path.endsWith('msg') ? { message: 'm' } : {};
    return new Response(JSON.stringify(body), { status: 409 });
  }, []);

  assert.equal(apiError(await api.get('/x/both'), 'f'), 'e');
  assert.equal(apiError(await api.get('/x/msg'), 'f'), 'm');
  assert.equal(apiError(await api.get('/x/none'), 'f'), 'f');
  assert.equal(failure(await api.get('/x/none'), 'f').message, 'f');
});
