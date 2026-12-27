import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ServerResponse } from 'node:http';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fake, resetFake } from './helpers/fakeServer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeServerUrl = pathToFileURL(path.join(here, 'helpers', 'fakeServer.mjs')).href;
const fakeExpenseUrl = pathToFileURL(path.join(here, 'helpers', 'fakeExpense.mjs')).href;

// Map the server's ".js" runtime imports to their ".ts" sources and swap
// persistence modules for the in-memory fakes above.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromServer = context.parentURL?.includes('/server/');
    if (fromServer) {
      if (
        specifier === './storage.js' ||
        specifier === '../storage.js' ||
        specifier === './prismaClient.js' ||
        specifier === '../prismaClient.js'
      ) {
        return { url: fakeServerUrl, shortCircuit: true };
      }
      if (specifier === '../expenseChange.js') {
        return { url: fakeExpenseUrl, shortCircuit: true };
      }
      if (specifier.endsWith('.js')) {
        try {
          return nextResolve(specifier, context);
        } catch {
          return nextResolve(specifier.replace(/\.js$/, '.ts'), context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { llmRoutes } = await import('../server/routes/llm.ts');
const { assistantRoutes } = await import('../server/routes/assistant.ts');
const { setCookie, clearCookie, parseCookies } = await import('../server/auth.ts');
const { stateRoutes } = await import('../server/routes/state.ts');
const { configRoutes } = await import('../server/routes/config.ts');
const { uploadRoutes } = await import('../server/routes/upload.ts');
const { amapRoutes } = await import('../server/routes/amap.ts');
const { flightRoutes } = await import('../server/routes/flight.ts');
const { trainRoutes } = await import('../server/routes/train.ts');
import { Hono } from 'hono';
const { enforceRateLimit } = await import('../server/routeUtils.ts');

let ipCounter = 0;
function nextIp() {
  ipCounter += 1;
  return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

function makeReq(method, url, body) {
  return {
    method,
    url,
    headers: { 'x-forwarded-for': nextIp() },
    socket: { remoteAddress: '127.0.0.1' },
    body,
  };
}

function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
    },
    end(chunk) {
      if (chunk !== undefined) this.body += String(chunk);
    },
  };
}

async function call(routes, { method = 'GET', url, body, user = { id: 'user_1', role: 'member' } }) {
  const parsedUrl = new URL(url, 'http://127.0.0.1');
  const req = makeReq(method, url, body);
  const res = makeRes();
  const router = new Hono();
  for (const route of routes) {
    router.on(route.method, route.path, async c => {
      await route.handle(c.env);
      return c.body(null, 204);
    });
  }
  const response = await router.fetch(new Request(parsedUrl, { method }), {
    req,
    res,
    pathname: parsedUrl.pathname,
    parsedUrl,
    currentUser: user,
    isAdmin: user.role === 'admin',
  });
  return { handled: response.status === 204, res, json: res.body ? JSON.parse(res.body) : null };
}

const allRoutes = [...stateRoutes, ...configRoutes, ...uploadRoutes, ...amapRoutes, ...flightRoutes, ...trainRoutes];
const admin = { id: 'admin_1', role: 'admin' };

beforeEach(() => resetFake());

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('routes match by path and method and return false for unknown requests', async () => {
  const hit = await call(stateRoutes, { url: '/api/state' });
  assert.equal(hit.handled, true);
  assert.equal(hit.json.workspaceId, 'user_1');

  const miss = await call(stateRoutes, { url: '/api/state', method: 'DELETE' });
  assert.equal(miss.handled, false);
  assert.equal(miss.res.body, '');
});

test('GET /api/state hides shared keys from members and shows them to admins', async () => {
  fake.savedTrips = {
    versions: { trip_1: 10 },
    trips: [{ id: 'trip_1', name: '泉州' }],
    activeTripId: 'trip_1',
  };
  fake.config = {
    ...fake.config,
    amapWebServiceKey: 'amap-secret',
    amapJsKey: 'js-key',
    airlabsApiKey: 'airlabs-secret',
    llmBaseUrl: 'https://api.example.com/v1',
    llmApiKey: 'llm-secret',
    llmModel: 'gpt-test',
  };
  fake.prefs = { pace: 'relaxed' };

  const member = await call(stateRoutes, { url: '/api/state' });
  assert.equal(member.res.statusCode, 200);
  assert.equal(member.json.config.amapWebServiceKey, '');
  assert.equal(member.json.config.airlabsApiKey, '');
  assert.equal(member.json.config.amapWebServiceConfigured, true);
  assert.equal(member.json.config.llmBaseUrl, 'shared');
  assert.equal(member.json.config.llmApiKeyConfigured, true);
  assert.equal(member.json.config.llmApiKeyHint, '');
  assert.deepEqual(member.json.config.planPrefs, { pace: 'relaxed' });
  assert.equal(member.json.config.sharedByAdmin, true);
  assert.equal('llmApiKey' in member.json.config, false);

  const adminRes = await call(stateRoutes, { url: '/api/state', user: admin });
  assert.equal(adminRes.json.config.amapWebServiceKey, 'amap-secret');
  assert.equal(adminRes.json.config.llmApiKeyHint, '••••cret');
  assert.equal(adminRes.json.config.sharedByAdmin, false);
  assert.equal('llmApiKey' in adminRes.json.config, false);
});

test('POST /api/state validates, normalizes and saves trip changes', async () => {
  const result = await call(stateRoutes, {
    method: 'POST',
    url: '/api/state',
    body: {
      changes: [{ trip: { id: 'trip_1' }, version: null, sortOrder: 0 }],
      removed: [],
      activeTripId: 'trip_1',
    },
  });
  assert.equal(result.res.statusCode, 200);
  assert.deepEqual(result.json, { ok: true, versions: { trip_1: 123 } });
  assert.equal(fake.lastSavedState.workspaceId, 'user_1');
  assert.equal(fake.lastSavedState.payload.changes[0].trip.name, '未命名行程');
  assert.deepEqual(fake.lastSavedState.payload.changes[0].trip.days, []);

  const bad = await call(stateRoutes, {
    method: 'POST',
    url: '/api/state',
    body: { changes: [{ trip: { id: 'trip_1', days: 'broken' }, version: null, sortOrder: 0 }], removed: [], activeTripId: 'trip_1' },
  });
  assert.equal(bad.res.statusCode, 400);
  assert.match(bad.json.error, /请求参数无效/);
});

test('POST /api/state reports a conflict when the stored version is stale', async () => {
  fake.versions = null;
  const result = await call(stateRoutes, {
    method: 'POST',
    url: '/api/state',
    body: {
      changes: [{ trip: { id: 'trip_1' }, version: 1, sortOrder: 0 }],
      removed: [],
      activeTripId: 'trip_1',
    },
  });
  assert.equal(result.res.statusCode, 409);
  assert.match(result.json.error, /未保存本机修改/);
});

test('POST /api/expense saves a validated change and reports conflicts', async () => {
  fake.expenseResult = { trip: { id: 'trip_1', expenses: [] }, previousVersion: 1, version: 2 };
  const change = {
    tripId: 'trip_1',
    previous: null,
    expense: {
      id: 'e1',
      category: 'food',
      amount: 25,
      date: '2026-01-01',
      time: '12:30',
      createdAt: 1,
    },
  };
  const ok = await call(stateRoutes, { method: 'POST', url: '/api/expense', body: change });
  assert.equal(ok.res.statusCode, 200);
  assert.equal(ok.json.ok, true);
  assert.deepEqual(fake.lastExpense.change, change);

  fake.expenseResult = null;
  const conflict = await call(stateRoutes, { method: 'POST', url: '/api/expense', body: change });
  assert.equal(conflict.res.statusCode, 409);
});

test('POST /api/config restricts shared keys to admins and saves member plan preferences', async () => {
  const denied = await call(configRoutes, {
    method: 'POST',
    url: '/api/config',
    body: { amapWebServiceKey: 'hijack' },
  });
  assert.equal(denied.res.statusCode, 403);
  assert.equal(fake.lastSavedConfig, null);

  const prefs = await call(configRoutes, {
    method: 'POST',
    url: '/api/config',
    body: { planPrefs: { pace: 'packed' } },
  });
  assert.equal(prefs.res.statusCode, 200);
  assert.deepEqual(fake.lastSavedPrefs, { workspaceId: 'user_1', prefs: { pace: 'packed' } });
  assert.equal(prefs.json.config.sharedByAdmin, true);

  fake.config.llmApiKey = 'old-key';
  const saved = await call(configRoutes, {
    method: 'POST',
    url: '/api/config',
    user: admin,
    body: {
      amapWebServiceKey: '  new-amap  ',
      llmBaseUrl: 'https://api.example.com/v1///',
      llmModel: 'gpt-model',
      clearLlmApiKey: true,
    },
  });
  assert.equal(saved.res.statusCode, 200);
  assert.equal(fake.lastSavedConfig.amapWebServiceKey, 'new-amap');
  assert.equal(fake.lastSavedConfig.llmBaseUrl, 'https://api.example.com/v1');
  assert.equal(fake.lastSavedConfig.llmApiKey, '');
  assert.equal(saved.json.config.sharedByAdmin, false);
});

test('binary uploads preserve the full 4 MiB limit without base64 overhead', async () => {
  const route = uploadRoutes[0];
  const req = makeReq('POST', '/api/upload', Buffer.alloc(4 * 1024 * 1024));
  req.headers['content-type'] = 'application/octet-stream';
  req.headers['x-tripmap-content-type'] = 'image/png';
  const res = makeRes();
  await route.handle({ req, res, currentUser: admin });
  assert.equal(res.statusCode, 200);
  assert.equal(fake.uploaded.size, req.body.length);
  assert.equal(fake.uploaded.mimeType, 'image/png');
  req.body = Buffer.alloc(req.body.length + 1);
  await assert.rejects(route.handle({ req, res: makeRes(), currentUser: admin }), /Payload too large/);
});

test('POST /api/upload validates image types and forwards the decoded bytes', async () => {
  const png = Buffer.from('fake-png-bytes').toString('base64');
  const ok = await call(uploadRoutes, {
    method: 'POST',
    url: '/api/upload',
    body: { dataUrl: `data:image/png;base64,${png}` },
  });
  assert.equal(ok.res.statusCode, 200);
  assert.equal(ok.json.url, '/uploads/guide_test.png');
  assert.equal(fake.uploaded.mimeType, 'image/png');
  assert.equal(fake.uploaded.size, 'fake-png-bytes'.length);
  assert.equal(fake.uploaded.workspaceId, 'user_1');

  const bad = await call(uploadRoutes, {
    method: 'POST',
    url: '/api/upload',
    body: { dataUrl: 'data:text/html;base64,Zm9v' },
  });
  assert.equal(bad.res.statusCode, 400);
});

test('admin-only key test routes reject members', async () => {
  const flight = await call(flightRoutes, {
    url: '/api/flight/test?provider=airlabs&key=abc',
  });
  assert.equal(flight.res.statusCode, 403);

  const amap = await call(amapRoutes, {
    url: '/api/amap/test',
    user: admin,
  });
  assert.equal(amap.res.statusCode, 400);
  assert.match(amap.json.error, /请先输入高德/);
});

test('GET /api/amap/route returns no_key without a key and parses taxi routes with a key', async () => {
  const noKey = await call(amapRoutes, {
    url: '/api/amap/route?mode=taxi&origin=120,30&destination=120.1,30.1',
  });
  assert.deepEqual(noKey.json, { ok: false, reason: 'no_key' });

  fake.config.amapWebServiceKey = 'amap-key';
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        status: '1',
        route: {
          taxi_cost: '15',
          paths: [{ distance: '1200', duration: '300', steps: [{ polyline: '120.1,30.1;120.2,30.2' }] }],
        },
      }),
      { status: 200 }
    );
  const ok = await call(amapRoutes, {
    url: '/api/amap/route?mode=taxi&origin=120,30&destination=120.1,30.1',
  });
  assert.equal(ok.json.ok, true);
  assert.equal(ok.json.distanceMeters, 1200);
  assert.equal(ok.json.durationMinutes, 5);
  assert.equal(ok.json.estimatedTaxiCost, 15);
  assert.deepEqual(ok.json.polyline, [
    [30.1, 120.1],
    [30.2, 120.2],
  ]);
});

test('flight lookup reports missing keys and train lookup rejects empty numbers', async () => {
  const flight = await call(flightRoutes, { url: '/api/flight/lookup?flightNo=MU5101' });
  assert.deepEqual(flight.json, { ok: false, reason: 'no_flight_key' });

  const train = await call(trainRoutes, { url: '/api/train/lookup?trainNo=' });
  assert.equal(train.res.statusCode, 400);
  assert.equal(train.json.reason, 'empty_train_no');
});

test('enforceRateLimit returns 429 with rate limit headers after the limit is exceeded', async () => {
  const req = makeReq('POST', '/api/state');
  const res1 = makeRes();
  assert.equal(await enforceRateLimit(req, res1, 'test-limit', 1, 60_000), true);
  assert.equal(res1.headers['x-ratelimit-limit'], '1');
  assert.equal(res1.headers['x-ratelimit-remaining'], '0');

  const res2 = makeRes();
  assert.equal(await enforceRateLimit(req, res2, 'test-limit', 1, 60_000), false);
  assert.equal(res2.statusCode, 429);
  assert.equal(res2.headers['x-ratelimit-remaining'], '0');
});

test('cookie helpers append independent headers and round-trip encoded values', () => {
  const req = makeReq('GET', '/');
  const res = new ServerResponse(req);
  setCookie(req, res, 'session', 'a=b; 测试', 60);
  req.headers['x-forwarded-proto'] = 'https';
  clearCookie(req, res, 'challenge');
  const headers = res.getHeader('Set-Cookie');
  assert.equal(headers.length, 2);
  assert.match(headers[0], /Max-Age=60/);
  assert.doesNotMatch(headers[0], /Secure/);
  assert.match(headers[1], /Max-Age=0/);
  assert.match(headers[1], /Secure/);
  for (const header of headers) {
    assert.match(header, /Path=\//);
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Lax/);
  }
  req.headers.cookie = headers[0].split(';')[0] + '; raw=%zz';
  assert.equal(parseCookies(req).session, 'a=b; 测试');
  assert.equal(parseCookies(req).raw, '%zz');
});

function mockLlm(handler) {
  Object.assign(fake.config, {
    llmBaseUrl: 'https://models.example/v1',
    llmApiKey: 'test-key',
    llmModel: 'test-model',
  });
  globalThis.fetch = async (input, init) => handler(new Request(input, init));
}

test('Responses SDK uses saved settings for members and extracts text from messages', async () => {
  let request;
  mockLlm((req) => {
    request = req;
    return Response.json({
      object: 'response', status: 'completed', model: 'served-model',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'plan' }] }],
    });
  });
  const result = await call(llmRoutes, {
    method: 'POST', url: '/api/llm/respond',
    body: { input: 'test', jsonMode: true, baseUrl: 'https://other.example', model: 'other', apiKey: 'other' },
  });
  assert.deepEqual(result.json, { ok: true, text: 'plan', model: 'served-model' });
  assert.equal(request.url, 'https://models.example/v1/responses');
  assert.equal(request.headers.get('authorization'), 'Bearer test-key');
  const payload = await request.json();
  assert.equal(payload.model, 'test-model');
  assert.equal(payload.text.format.type, 'json_object');
});

test('model listing is admin-only and returns unique model IDs', async () => {
  let calls = 0;
  mockLlm(() => {
    calls++;
    return Response.json({ object: 'list', data: [{ id: 'b' }, { id: 'a' }, { id: 'a' }] });
  });
  const options = { method: 'POST', url: '/api/llm/models', body: {} };
  assert.equal((await call(llmRoutes, options)).res.statusCode, 403);
  assert.deepEqual((await call(llmRoutes, { ...options, user: admin })).json.models, ['a', 'b']);
  assert.equal(calls, 1);
});

test('model errors are not retried and never echo provider secrets', async () => {
  for (const status of [400, 401, 429, 503]) {
    let calls = 0;
    mockLlm(() => {
      calls++;
      return Response.json({ error: { message: 'secret test-key' } }, { status });
    });
    const { json } = await call(llmRoutes, {
      method: 'POST', url: '/api/llm/respond', body: { input: 'test', jsonMode: true },
    });
    assert.equal(json.ok, false);
    assert.doesNotMatch(json.message, /test-key/);
    assert.equal(calls, 1);
  }
});

test('truncated model output is rejected even if it contains partial text', async () => {
  mockLlm(() => Response.json({
    object: 'response', status: 'incomplete',
    output: [{ type: 'message', content: [{ type: 'output_text', text: 'partial' }] }],
  }));
  const { json } = await call(llmRoutes, {
    method: 'POST', url: '/api/llm/respond', body: { input: 'test' },
  });
  assert.equal(json.ok, false);
  assert.match(json.message, /回复不完整/);
  assert.equal(json.text, undefined);
  const detail = await call(llmRoutes, {
    method: 'POST', url: '/api/llm/respond', user: admin, body: { input: 'test' },
  });
  assert.equal(detail.json.ok, false);
  assert.match(detail.json.message, /截断/);
  assert.equal(detail.json.text, undefined);
});

function streamRes() {
  const res = new EventEmitter();
  Object.assign(res, {
    statusCode: 200, headers: {}, body: '', writableFinished: false, destroyed: false,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    setHeaders(map) { for (const [key, value] of map) this.setHeader(key, value); },
    writeHead(status) { this.statusCode = status; },
    write(chunk) { this.body += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk); return true; },
    end(chunk) { if (chunk !== undefined) this.body += String(chunk); this.writableFinished = true; },
  });
  return res;
}

async function chat(body, user = { id: 'user_1', role: 'member' }) {
  const route = assistantRoutes.find(r => r.path === '/api/assistant/chat');
  const res = streamRes();
  await route.handle({ req: makeReq('POST', '/api/assistant/chat', body), res, isAdmin: user.role === 'admin', currentUser: user });
  return res;
}

const userTurn = (parts) => ({ messages: [{ id: 'u1', role: 'user', parts }] });

test('assistant chat streams the configured model with page instructions and browser tools', async () => {
  let request;
  const events = [
    { type: 'response.created', response: { id: 'r1', created_at: 1, model: 'test-model' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm1' } },
    { type: 'response.output_text.delta', item_id: 'm1', delta: '好的' },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm1' } },
    { type: 'response.completed', response: { incomplete_details: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  ];
  mockLlm(async (req) => {
    request = await req.json();
    return new Response(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const res = await chat({
    ...userTurn([{ type: 'text', text: '补全 Day 1' }]),
    system: '你是旅行助手',
    tools: { navigate_to: { description: '切换页面', parameters: { type: 'object', properties: { section: { type: 'string' } } } } },
  });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /"delta":"好的"/);
  assert.equal(request.model, 'test-model');
  assert.equal(request.store, false);
  assert.deepEqual(request.input[0], { role: 'system', content: '你是旅行助手' });
  assert.deepEqual(request.tools.map(t => t.name), ['navigate_to']);
});

test('assistant chat refuses remote images, needs a configured model and hides provider errors from members', async () => {
  let calls = 0;
  const remote = userTurn([{ type: 'file', mediaType: 'image/png', url: 'https://internal.example/a.png' }]);
  assert.equal((await chat(remote)).statusCode, 400);
  assert.equal((await chat(userTurn([{ type: 'text', text: 'hi' }]))).statusCode, 503);
  mockLlm(() => {
    calls++;
    return Response.json({ error: { message: 'secret test-key' } }, { status: 401 });
  });
  const member = await chat(userTurn([{ type: 'text', text: 'hi' }]));
  assert.match(member.body, /AI 功能暂不可用/);
  assert.doesNotMatch(member.body, /test-key/);
  const adminRes = await chat(userTurn([{ type: 'text', text: 'hi' }]), admin);
  assert.match(adminRes.body, /api_key 无效或无权限/);
  assert.doesNotMatch(adminRes.body, /test-key/);
  assert.equal(calls, 2);
});

test('exchange rates persist in cache, coalesce requests, respect 60s refresh cooldown and expire after 12 hours', async t => {
  const { exchangeRoutes } = await import('../server/routes/exchange.ts');
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let requests = 0;
  globalThis.fetch = async url => {
    requests++;
    const query = new URL(url).searchParams;
    assert.equal(query.get('base'), 'CNY');
    const rows = query.get('quotes').split(',').map(quote => ({ base: 'CNY', quote, rate: requests }));
    return Response.json(requests === 1 ? rows.slice(1) : rows);
  };
  const get = (refresh = false) =>
    call(exchangeRoutes, { url: refresh ? '/api/exchange-rates?refresh=1' : '/api/exchange-rates' });
  assert.equal((await get()).res.statusCode, 502);
  assert.equal(fake.exchangeRatesCache, null);
  const [first, second] = await Promise.all([get(), get()]);
  assert.deepEqual(first.json, second.json);
  assert.equal(first.json.rates.USD, 2);
  assert.equal(first.json.rates.CNY, 1);
  assert.deepEqual(fake.exchangeRatesCache, first.json);

  // Within 60s cooldown, manual refresh returns cached rates without hitting upstream.
  now += 59_999;
  const cooled = await get(true);
  assert.equal(cooled.json.fetchedAt, 1000);
  assert.equal(requests, 2);

  // After 60s cooldown, manual refresh fetches fresh rates and overwrites DB cache.
  now += 1;
  const refreshed = await get(true);
  assert.equal(refreshed.json.fetchedAt, now);
  assert.equal(refreshed.json.rates.USD, 3);
  assert.equal(fake.exchangeRatesCache.fetchedAt, now);
  assert.equal(requests, 3);

  // Standard requests use cached rates until 12h TTL expires.
  const refreshedAt = now;
  now += 12 * 60 * 60_000 - 1;
  assert.equal((await get()).json.fetchedAt, refreshedAt);
  assert.equal(requests, 3);
  now++;
  assert.equal((await get()).json.fetchedAt, now);
  assert.equal(requests, 4);
});
