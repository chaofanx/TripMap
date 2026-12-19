import assert from 'node:assert/strict';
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

const { stateRoutes } = await import('../server/routes/state.ts');
const { configRoutes } = await import('../server/routes/config.ts');
const { uploadRoutes } = await import('../server/routes/upload.ts');
const { amapRoutes } = await import('../server/routes/amap.ts');
const { flightRoutes } = await import('../server/routes/flight.ts');
const { trainRoutes } = await import('../server/routes/train.ts');
const { dispatchRoutes } = await import('../server/routes/types.ts');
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
  const handled = await dispatchRoutes(routes, {
    req,
    res,
    pathname: parsedUrl.pathname,
    parsedUrl,
    currentUser: user,
    isAdmin: user.role === 'admin',
  });
  return { handled, res, json: res.body ? JSON.parse(res.body) : null };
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

test('enforceRateLimit returns 429 with rate limit headers after the limit is exceeded', () => {
  const req = makeReq('POST', '/api/state');
  const res1 = makeRes();
  assert.equal(enforceRateLimit(req, res1, 'test-limit', 1, 60_000), true);
  assert.equal(res1.headers['x-ratelimit-limit'], '1');
  assert.equal(res1.headers['x-ratelimit-remaining'], '0');

  const res2 = makeRes();
  assert.equal(enforceRateLimit(req, res2, 'test-limit', 1, 60_000), false);
  assert.equal(res2.statusCode, 429);
  assert.equal(res2.headers['x-ratelimit-remaining'], '0');
});
