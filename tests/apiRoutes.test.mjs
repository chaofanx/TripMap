import './helpers/registerAliases.mjs';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  buildClearCookieHeader,
  buildSetCookieHeader,
  createInitialAdminUser,
  generatePasskeyUserId,
  generateUserId,
  parseCookies,
} from '../server/auth.ts';
import { createUserSession, internalEmail } from '../server/betterAuth.ts';
import { enforceRateLimitResponse } from '../server/rateLimit.ts';
import { sanitizeConfigForClient } from '../server/routeUtils.ts';
import { configSchema } from '../server/schemas.ts';
import { GET as amapRouteGet } from '../src/app/api/amap/route/route.ts';
import { GET as amapTestGet } from '../src/app/api/amap/test/route.ts';
import { POST as assistantChatPost } from '../src/app/api/assistant/chat/route.ts';
import { POST as assistantSearchPost } from '../src/app/api/assistant/search/route.ts';
import { POST as classifyPost } from '../src/app/api/bills/classify/route.ts';
import { GET as exchangeRatesGet } from '../src/app/api/exchange-rates/route.ts';
import { GET as flightLookupGet } from '../src/app/api/flight/lookup/route.ts';
import { GET as flightTestGet } from '../src/app/api/flight/test/route.ts';
import { POST as llmModelsPost } from '../src/app/api/llm/models/route.ts';
import { POST as llmRespondPost } from '../src/app/api/llm/respond/route.ts';
import { GET as trainLookupGet } from '../src/app/api/train/lookup/route.ts';
import { POST as uploadPost } from '../src/app/api/upload/route.ts';
import { GET as uploadGet } from '../src/app/uploads/[filename]/route.ts';
import { createTestDb } from './helpers/pgliteDb.mjs';

const origin = 'http://127.0.0.1:5173';
const realFetch = globalThis.fetch;

let ipCounter = 0;
function nextIp() {
  ipCounter += 1;
  return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

function setupEnv() {
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';
}

function cookieFromSetCookies(setCookies) {
  const tokenCookie = setCookies.find((v) => v.includes('session_token='));
  return tokenCookie ? tokenCookie.split(';')[0] : '';
}

async function seedUsers(prisma) {
  const admin = await createInitialAdminUser({
    username: 'admin_api',
    displayName: 'Admin',
    credentialHash: 'hash',
  });
  const memberId = generateUserId();
  await prisma.user.create({
    data: {
      id: memberId,
      passkeyUserId: generatePasskeyUserId(),
      username: 'member_api',
      displayName: 'Member',
      role: 'member',
      email: internalEmail(memberId),
    },
  });
  const baseHeaders = new Headers({ origin, host: '127.0.0.1:5173' });
  const adminCookie = cookieFromSetCookies(await createUserSession(baseHeaders, admin.id));
  const memberCookie = cookieFromSetCookies(await createUserSession(baseHeaders, memberId));
  return {
    admin,
    memberId,
    makeAdminHeaders: (extra = {}) => ({
      origin,
      host: '127.0.0.1:5173',
      cookie: adminCookie,
      'x-forwarded-for': nextIp(),
      ...extra,
    }),
    makeMemberHeaders: (extra = {}) => ({
      origin,
      host: '127.0.0.1:5173',
      cookie: memberCookie,
      'x-forwarded-for': nextIp(),
      ...extra,
    }),
  };
}

function jsonRequest(path, body, headers) {
  return new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

test('sanitizeConfigForClient never returns plaintext server-side API keys even to admins', () => {
  const stored = {
    amapWebServiceKey: 'amap-secret-1234',
    amapJsKey: 'js-public-key',
    amapSecurityCode: 'js-sec-code',
    airlabsApiKey: 'airlabs-secret-5678',
    aviationstackKey: 'avstack-secret-9012',
    llmBaseUrl: 'https://api.example.com/v1',
    llmApiKey: 'llm-secret-3456',
    qianfanApiKey: 'qianfan-secret-2468',
    jevBaseUrl: 'https://gateway.example/v1',
    jevModel: 'custom/jev',
    jevApiKey: 'jev-secret-2537',
    jevEnableImages: true,
    llmModel: 'gpt-test',
    unsplashAccessKey: 'unsplash-secret-7890',
  };

  const member = sanitizeConfigForClient(stored, false, { pace: 'relaxed' });
  assert.equal(member.amapWebServiceKey, '');
  assert.equal(member.airlabsApiKey, '');
  assert.equal(member.aviationstackKey, '');
  assert.equal(member.unsplashAccessKey, '');
  assert.equal('llmApiKey' in member, false);
  assert.equal('qianfanApiKey' in member, false);
  assert.equal(member.qianfanApiKeyConfigured, true);
  assert.equal(member.qianfanApiKeyHint, undefined);
  assert.equal(member.jevApiKeyConfigured, true);
  assert.equal(member.jevApiKeyHint, undefined);
  assert.equal(member.jevBaseUrl, undefined);
  assert.equal(member.jevModel, undefined);
  assert.equal(member.jevEnableImages, true);
  assert.equal('jevApiKey' in member, false);
  assert.equal(member.amapJsKey, 'js-public-key');
  assert.equal(member.amapSecurityCode, 'js-sec-code');
  assert.equal(member.amapWebServiceConfigured, true);
  assert.equal(member.flightApiConfigured, true);
  assert.equal(member.llmBaseUrl, 'shared');
  assert.equal(member.llmApiKeyConfigured, true);
  assert.equal(member.llmApiKeyHint, '');
  assert.equal(member.unsplashConfigured, true);
  assert.deepEqual(member.planPrefs, { pace: 'relaxed' });
  assert.equal(member.sharedByAdmin, true);

  const admin = sanitizeConfigForClient(stored, true);
  assert.equal(admin.amapWebServiceKey, '');
  assert.equal(admin.airlabsApiKey, '');
  assert.equal(admin.aviationstackKey, '');
  assert.equal(admin.unsplashAccessKey, '');
  assert.equal('llmApiKey' in admin, false);
  assert.equal('qianfanApiKey' in admin, false);
  assert.equal(admin.qianfanApiKeyHint, '••••2468');
  assert.equal(admin.jevApiKeyHint, '••••2537');
  assert.equal(admin.jevBaseUrl, stored.jevBaseUrl);
  assert.equal(admin.jevModel, stored.jevModel);
  assert.equal(admin.jevEnableImages, true);
  assert.equal('jevApiKey' in admin, false);
  assert.equal(admin.amapWebServiceKeyHint, '••••1234');
  assert.equal(admin.airlabsApiKeyHint, '••••5678');
  assert.equal(admin.aviationstackKeyHint, '••••9012');
  assert.equal(admin.llmApiKeyHint, '••••3456');
  assert.equal(admin.unsplashAccessKeyHint, '••••7890');
  assert.equal(admin.amapJsKey, 'js-public-key');
  assert.equal(admin.sharedByAdmin, false);

  const noJevKey = { ...stored, jevApiKey: '', jevEnableImages: true };
  assert.equal(sanitizeConfigForClient(noJevKey, false).jevEnableImages, false);
  assert.equal(sanitizeConfigForClient(noJevKey, true).jevEnableImages, true);
});

test('binary and dataUrl uploads enforce 4 MiB limit, MIME validation, and authenticated private serving', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeAdminHeaders, makeMemberHeaders } = await seedUsers(prisma);

  // Full 4 MiB raw binary upload succeeds
  const maxBytes = Buffer.alloc(4 * 1024 * 1024, 1);
  const binaryRes = await uploadPost(
    new Request(`${origin}/api/upload`, {
      method: 'POST',
      headers: makeAdminHeaders({
        'content-type': 'application/octet-stream',
        'x-tripmap-content-type': 'image/png',
      }),
      body: maxBytes,
    })
  );
  assert.equal(binaryRes.status, 200);
  const binaryJson = await binaryRes.json();
  assert.match(binaryJson.url, /^\/uploads\/guide_.*\.png$/);

  // Private upload route requires auth and returns private, no-store
  const filename = binaryJson.url.replace('/uploads/', '');
  const unauthImg = await uploadGet(new Request(`${origin}${binaryJson.url}`), {
    params: Promise.resolve({ filename }),
  });
  assert.equal(unauthImg.status, 401);

  const authImg = await uploadGet(
    new Request(`${origin}${binaryJson.url}`, { headers: makeAdminHeaders() }),
    { params: Promise.resolve({ filename }) }
  );
  assert.equal(authImg.status, 200);
  assert.equal(authImg.headers.get('content-type'), 'image/png');
  assert.equal(authImg.headers.get('cache-control'), 'private, no-store');

  // 4 MiB + 1 byte is rejected with 413
  const tooLarge = await uploadPost(
    new Request(`${origin}/api/upload`, {
      method: 'POST',
      headers: makeAdminHeaders({
        'content-type': 'application/octet-stream',
        'x-tripmap-content-type': 'image/png',
      }),
      body: Buffer.alloc(4 * 1024 * 1024 + 1, 1),
    })
  );
  assert.equal(tooLarge.status, 413);

  // Valid dataUrl upload succeeds
  const pngBase64 = Buffer.from('fake-png-bytes').toString('base64');
  const dataUrlRes = await uploadPost(
    jsonRequest('/api/upload', { dataUrl: `data:image/png;base64,${pngBase64}` }, makeMemberHeaders())
  );
  assert.equal(dataUrlRes.status, 200);
  assert.match((await dataUrlRes.json()).url, /^\/uploads\/guide_.*\.png$/);

  // Invalid MIME rejected with 400
  const badMime = await uploadPost(
    jsonRequest('/api/upload', { dataUrl: 'data:text/html;base64,Zm9v' }, makeMemberHeaders())
  );
  assert.equal(badMime.status, 400);
});

test('admin-only key test routes reject members and validate required keys', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeAdminHeaders, makeMemberHeaders } = await seedUsers(prisma);

  const flight = await flightTestGet(
    new Request(`${origin}/api/flight/test?provider=airlabs&key=abc`, { headers: makeMemberHeaders() })
  );
  assert.equal(flight.status, 403);

  const amapMember = await amapTestGet(
    new Request(`${origin}/api/amap/test`, { headers: makeMemberHeaders() })
  );
  assert.equal(amapMember.status, 403);

  const amapAdmin = await amapTestGet(
    new Request(`${origin}/api/amap/test`, { headers: makeAdminHeaders() })
  );
  assert.equal(amapAdmin.status, 400);
  assert.match((await amapAdmin.json()).error, /请先输入高德/);
});

test('GET /api/amap/route returns no_key without a key and parses taxi routes with a key', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);

  const noKey = await amapRouteGet(
    new Request(`${origin}/api/amap/route?mode=taxi&origin=120,30&destination=120.1,30.1`, {
      headers: makeMemberHeaders(),
    })
  );
  assert.deepEqual(await noKey.json(), { ok: false, reason: 'no_key' });

  await prisma.appConfig.create({ data: { id: 'default', amapWebServiceKey: 'amap-key' } });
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
  const ok = await amapRouteGet(
    new Request(`${origin}/api/amap/route?mode=taxi&origin=120,30&destination=120.1,30.1`, {
      headers: makeMemberHeaders(),
    })
  );
  const json = await ok.json();
  assert.equal(json.ok, true);
  assert.equal(json.distanceMeters, 1200);
  assert.equal(json.durationMinutes, 5);
  assert.equal(json.estimatedTaxiCost, 15);
  assert.deepEqual(json.polyline, [
    [30.1, 120.1],
    [30.2, 120.2],
  ]);
});

test('flight lookup reports missing keys and train lookup rejects empty numbers', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);

  const flight = await flightLookupGet(
    new Request(`${origin}/api/flight/lookup?flightNo=MU5101`, { headers: makeMemberHeaders() })
  );
  assert.deepEqual(await flight.json(), { ok: false, reason: 'no_flight_key' });

  const train = await trainLookupGet(
    new Request(`${origin}/api/train/lookup?trainNo=`, { headers: makeMemberHeaders() })
  );
  assert.equal(train.status, 400);
  assert.equal((await train.json()).reason, 'empty_train_no');
});

test('enforceRateLimitResponse returns 429 with rate limit headers after the limit is exceeded', async (t) => {
  await createTestDb(t);
  const headers = new Headers({ 'x-forwarded-for': nextIp() });
  assert.equal(await enforceRateLimitResponse(headers, 'test-limit', 1, 60_000), null);

  const limited = await enforceRateLimitResponse(headers, 'test-limit', 1, 60_000);
  assert.ok(limited);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('x-ratelimit-limit'), '1');
  assert.equal(limited.headers.get('x-ratelimit-remaining'), '0');
});

test('Web Standard cookie helpers encode, set Secure dynamically, and round-trip values', () => {
  const httpHeaders = new Headers({ 'x-forwarded-proto': 'http' });
  const setCookie = buildSetCookieHeader(httpHeaders, 'session', 'a=b; 测试', 60);
  assert.match(setCookie, /Max-Age=60/);
  assert.doesNotMatch(setCookie, /Secure/);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);

  const httpsHeaders = new Headers({ 'x-forwarded-proto': 'https' });
  const clearCookie = buildClearCookieHeader(httpsHeaders, 'challenge');
  assert.match(clearCookie, /Max-Age=0/);
  assert.match(clearCookie, /Secure/);
  assert.match(clearCookie, /Path=\//);
  assert.match(clearCookie, /HttpOnly/);
  assert.match(clearCookie, /SameSite=Lax/);

  const parsed = parseCookies(new Headers({ cookie: `${setCookie.split(';')[0]}; raw=%zz` }));
  assert.equal(parsed.session, 'a=b; 测试');
  assert.equal(parsed.raw, '%zz');
});

test('assistant search requires a session and the saved key, and returns only bounded web references', async t => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);
  const search = (body, headers = makeMemberHeaders()) =>
    assistantSearchPost(jsonRequest('/api/assistant/search', body, headers));
  const query = '杭州 2027年4月3日 市集';
  assert.equal((await search({ query }, { origin })).status, 401);
  assert.equal((await search({ query }, makeMemberHeaders({ origin: 'https://evil.example' }))).status, 403);
  for (const body of [{ query: ' ' }, { query: 'a'.repeat(181) }, { query, apiKey: 'override' },
    { query: '查 https://site.example/private' }, { query: '订单 1234567891234' }, { query: '120.12345,30.12345' }]) {
    assert.equal((await search(body)).status, 400);
  }
  assert.equal((await search({ query })).status, 503);
  await prisma.appConfig.create({ data: { qianfanApiKey: 'server-only-key' } });
  let request;
  mockLlmFetch(req => {
    request = req;
    return Response.json({ references: [
      { title: '注入', url: 'javascript:alert(1)' },
      { title: '伪装', url: 'https://site.example@other.example/' },
      { title: '市集', url: 'https://city.example/market', date: '2027-03-01', snippet: '文'.repeat(700), secret: 'ignore' },
      { title: '重复', url: 'https://city.example/market' },
    ] });
  });
  const res = await search({ query });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(request.url, 'https://qianfan.baidubce.com/v2/ai_search/web_search');
  assert.equal(request.headers.get('authorization'), 'Bearer server-only-key');
  assert.deepEqual(await request.json(), {
    messages: [{ role: 'user', content: query }], search_source: 'baidu_search_v2', edition: 'standard',
    resource_type_filter: [{ type: 'web', top_k: 5 }],
  });
  assert.deepEqual(await res.json(), { sources: [
    { title: '市集', url: 'https://city.example/market', publishedAt: '2027-03-01', snippet: '文'.repeat(600) },
  ] });
  mockLlmFetch(() => Response.json({ references: [] }));
  assert.deepEqual(await (await search({ query })).json(), { sources: [] });
  for (const [status, expected] of [[401, 502], [429, 429], [500, 502], [200, 502]]) {
    mockLlmFetch(() => Response.json({ error: 'server-only-key' }, { status }));
    const error = await search({ query });
    assert.equal(error.status, expected);
    assert.doesNotMatch(await error.text(), /server-only-key/);
  }
});

test('Jev config normalizes a gateway prefix and rejects invalid endpoints and model names', () => {
  assert.deepEqual(configSchema.parse({
    jevBaseUrl: ' https://Gateway.example/proxy/v1/// ', jevModel: ' custom/jev ',
  }), { jevBaseUrl: 'https://gateway.example/proxy/v1', jevModel: 'custom/jev' });
  for (const jevBaseUrl of ['', 'not a URL', 'http://gateway.example/v1', 'https://user:key@gateway.example',
    'https://gateway.example/v1?token=key', 'https://gateway.example/#key', 'https://gateway.example/v1/systemone/']) {
    assert.equal(configSchema.safeParse({ jevBaseUrl }).success, false);
  }
  for (const jevModel of [' ', 'a'.repeat(301)]) assert.equal(configSchema.safeParse({ jevModel }).success, false);
});

test('Jev only accepts bounded descriptions from members and matches typed choices by question ID', async t => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);
  const descriptions = ['过桥米线', '个人转账'];
  const classify = (body = { descriptions }, headers = makeMemberHeaders()) =>
    classifyPost(jsonRequest('/api/bills/classify', body, headers));
  assert.equal((await classify(undefined, { origin })).status, 401);
  assert.equal((await classify(undefined, makeMemberHeaders({ origin: 'https://evil.example' }))).status, 403);
  for (const body of [{ descriptions, apiKey: 'override' }, { descriptions, amount: 11 },
    { descriptions, baseUrl: 'https://override.example' }, { descriptions, model: 'override' },
    { descriptions: ['123456789'] }, { descriptions: ['a'.repeat(161)] }, { descriptions: Array(65).fill('a') }]) {
    assert.equal((await classify(body)).status, 400);
  }
  assert.equal((await classify()).status, 503);
  await prisma.appConfig.create({ data: { jevApiKey: 'jev-only-key' } });
  let request;
  // Backwards-compatible fallback when companion noul answers are omitted
  mockLlmFetch(req => {
    request = req;
    return Response.json({ answers: {
      q1: { type: 'choice', choice: 'other' },
      q0: { type: 'choice', choice: 'food', amount: 1 },
    } });
  });
  const response = await classify();
  assert.deepEqual(await response.json(), { categories: ['food', 'other'] });
  assert.equal(request.url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(request.headers.get('authorization'), 'Bearer jev-only-key');
  const { model, questions } = await request.json();
  assert.equal(model, 'jev-1.16.0');
  assert.equal(questions.n0.type, 'noul');
  assert.equal(questions.n1.type, 'noul');
  assert.equal(questions.q0.type, 'choice');
  assert.equal(questions.q0.instructions.商户和商品描述, descriptions[0]);
  assert.deepEqual(Object.keys(questions.q0.criteria).sort(),
    ['entertainment', 'food', 'hotel', 'shopping', 'ticket', 'transport']);
  await prisma.appConfig.update({ where: { id: 'default' }, data: {
    jevBaseUrl: 'https://gateway.example/proxy/v1', jevModel: 'custom/jev', jevApiKey: 'gateway-key',
  } });
  assert.equal((await classify()).status, 200);
  assert.equal(request.url, 'https://gateway.example/proxy/v1/systemone');
  assert.equal(request.headers.get('authorization'), 'Bearer gateway-key');
  assert.equal((await request.json()).model, 'custom/jev');
  assert.equal(request.redirect, 'error');
  // Companion Noul mode: noul >= 0.5 uses min(choice.confidence, noul); noul < 0.5 yields 'other' with 1 - noul
  mockLlmFetch(() => Response.json({ answers: {
    n0: { type: 'noul', noul: 0.96 },
    q0: { type: 'choice', choice: 'food', confidence: 0.92 },
    n1: { type: 'noul', noul: 0.15 },
    q1: { type: 'choice', choice: 'shopping', confidence: 0.8 },
  } }));
  assert.deepEqual(await (await classify()).json(), {
    categories: ['food', 'other'],
    confidences: [0.92, 0.85],
  });
  for (const status of [200, 401, 429, 500]) {
    mockLlmFetch(() => Response.json({ answers: { q0: { type: 'choice', choice: 'jev-only-key' } } }, { status }));
    const failure = await classify();
    assert.equal(failure.status, status === 429 ? 429 : 502);
    assert.doesNotMatch(await failure.text(), /jev-only-key/);
  }
});

async function seedLlmConfig(prisma) {
  await prisma.appConfig.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      llmBaseUrl: 'https://models.example/v1',
      llmApiKey: 'test-key',
      llmModel: 'test-model',
    },
    update: {
      llmBaseUrl: 'https://models.example/v1',
      llmApiKey: 'test-key',
      llmModel: 'test-model',
    },
  });
}

function mockLlmFetch(handler) {
  globalThis.fetch = async (input, init) => handler(new Request(input, init));
}

test('Responses SDK uses saved settings for members and extracts text from messages', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);
  await seedLlmConfig(prisma);

  let request;
  mockLlmFetch((req) => {
    request = req;
    return Response.json({
      object: 'response',
      status: 'completed',
      model: 'served-model',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'plan' }] }],
    });
  });

  const res = await llmRespondPost(
    jsonRequest(
      '/api/llm/respond',
      { input: 'test', jsonMode: true, baseUrl: 'https://other.example', model: 'other', apiKey: 'other' },
      makeMemberHeaders()
    )
  );
  assert.deepEqual(await res.json(), { ok: true, text: 'plan', model: 'served-model' });
  assert.equal(request.url, 'https://models.example/v1/responses');
  assert.equal(request.headers.get('authorization'), 'Bearer test-key');
  const payload = await request.json();
  assert.equal(payload.model, 'test-model');
  assert.equal(payload.text.format.type, 'json_object');
});

test('model listing is admin-only and returns unique model IDs', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeAdminHeaders, makeMemberHeaders } = await seedUsers(prisma);
  await seedLlmConfig(prisma);

  let calls = 0;
  mockLlmFetch(() => {
    calls += 1;
    return Response.json({ object: 'list', data: [{ id: 'b' }, { id: 'a' }, { id: 'a' }] });
  });

  const memberRes = await llmModelsPost(jsonRequest('/api/llm/models', {}, makeMemberHeaders()));
  assert.equal(memberRes.status, 403);

  const adminRes = await llmModelsPost(jsonRequest('/api/llm/models', {}, makeAdminHeaders()));
  assert.equal(adminRes.status, 200);
  assert.deepEqual((await adminRes.json()).models, ['a', 'b']);
  assert.equal(calls, 1);
});

test('model errors are not retried and never echo provider secrets', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);
  await seedLlmConfig(prisma);

  for (const status of [400, 401, 429, 503]) {
    let calls = 0;
    mockLlmFetch(() => {
      calls += 1;
      return Response.json({ error: { message: 'secret test-key' } }, { status });
    });
    const res = await llmRespondPost(
      jsonRequest('/api/llm/respond', { input: 'test', jsonMode: true }, makeMemberHeaders())
    );
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.doesNotMatch(json.message, /test-key/);
    assert.equal(calls, 1);
  }
});

test('truncated model output is rejected even if it contains partial text', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeAdminHeaders, makeMemberHeaders } = await seedUsers(prisma);
  await seedLlmConfig(prisma);

  mockLlmFetch(() =>
    Response.json({
      object: 'response',
      status: 'incomplete',
      output: [{ type: 'message', content: [{ type: 'output_text', text: 'partial' }] }],
    })
  );

  const memberJson = await (
    await llmRespondPost(jsonRequest('/api/llm/respond', { input: 'test' }, makeMemberHeaders()))
  ).json();
  assert.equal(memberJson.ok, false);
  assert.match(memberJson.message, /回复不完整/);
  assert.equal(memberJson.text, undefined);

  const adminJson = await (
    await llmRespondPost(jsonRequest('/api/llm/respond', { input: 'test' }, makeAdminHeaders()))
  ).json();
  assert.equal(adminJson.ok, false);
  assert.match(adminJson.message, /截断/);
  assert.equal(adminJson.text, undefined);
});

const userTurn = (parts) => ({ messages: [{ id: 'u1', role: 'user', parts }] });

test('assistant chat streams the configured model with page instructions and browser tools', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);
  await seedLlmConfig(prisma);

  let request;
  const events = [
    { type: 'response.created', response: { id: 'r1', created_at: 1, model: 'test-model' } },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'm1' } },
    { type: 'response.output_text.delta', item_id: 'm1', delta: '好的' },
    { type: 'response.output_item.done', output_index: 0, item: { type: 'message', id: 'm1' } },
    { type: 'response.completed', response: { incomplete_details: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  ];
  mockLlmFetch(async (req) => {
    request = await req.json();
    return new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });

  const res = await assistantChatPost(
    jsonRequest(
      '/api/assistant/chat',
      {
        ...userTurn([{ type: 'text', text: '补全 Day 1' }]),
        system: '你是旅行助手',
        tools: {
          navigate_to: {
            description: '切换页面',
            parameters: { type: 'object', properties: { section: { type: 'string' } } },
          },
        },
      },
      makeMemberHeaders()
    )
  );
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.match(body, /"delta":"好的"/);
  assert.equal(request.model, 'test-model');
  assert.equal(request.store, false);
  assert.deepEqual(request.input[0], { role: 'system', content: '你是旅行助手' });
  assert.deepEqual(
    request.tools.map((tool) => tool.name),
    ['navigate_to']
  );
});

test('assistant chat requires auth, refuses remote images, needs a configured model, and hides provider errors from members', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeAdminHeaders, makeMemberHeaders } = await seedUsers(prisma);

  const unauth = await assistantChatPost(
    jsonRequest('/api/assistant/chat', userTurn([{ type: 'text', text: 'hi' }]), {})
  );
  assert.equal(unauth.status, 401);

  const remote = userTurn([{ type: 'file', mediaType: 'image/png', url: 'https://internal.example/a.png' }]);
  assert.equal(
    (await assistantChatPost(jsonRequest('/api/assistant/chat', remote, makeMemberHeaders()))).status,
    400
  );
  assert.equal(
    (
      await assistantChatPost(
        jsonRequest('/api/assistant/chat', userTurn([{ type: 'text', text: 'hi' }]), makeMemberHeaders())
      )
    ).status,
    503
  );

  await seedLlmConfig(prisma);
  let calls = 0;
  mockLlmFetch(() => {
    calls += 1;
    return Response.json({ error: { message: 'secret test-key' } }, { status: 401 });
  });

  const memberBody = await (
    await assistantChatPost(
      jsonRequest('/api/assistant/chat', userTurn([{ type: 'text', text: 'hi' }]), makeMemberHeaders())
    )
  ).text();
  assert.match(memberBody, /AI 功能暂不可用/);
  assert.doesNotMatch(memberBody, /test-key/);

  const adminBody = await (
    await assistantChatPost(
      jsonRequest('/api/assistant/chat', userTurn([{ type: 'text', text: 'hi' }]), makeAdminHeaders())
    )
  ).text();
  assert.match(adminBody, /api_key 无效或无权限/);
  assert.doesNotMatch(adminBody, /test-key/);
  assert.equal(calls, 2);
});

test('exchange rates persist in cache, coalesce requests, respect 60s refresh cooldown and expire after 12 hours', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { makeMemberHeaders } = await seedUsers(prisma);

  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let requests = 0;
  globalThis.fetch = async (url) => {
    requests += 1;
    const query = new URL(url).searchParams;
    assert.equal(query.get('base'), 'CNY');
    const rows = query
      .get('quotes')
      .split(',')
      .map((quote) => ({ base: 'CNY', quote, rate: requests }));
    return Response.json(requests === 1 ? rows.slice(1) : rows);
  };

  const get = (refresh = false) =>
    exchangeRatesGet(
      new Request(`${origin}/api/exchange-rates${refresh ? '?refresh=1' : ''}`, {
        headers: makeMemberHeaders(),
      })
    );

  const initialFail = await get();
  assert.equal(initialFail.status, 502);

  const [firstRes, secondRes] = await Promise.all([get(), get()]);
  const first = await firstRes.json();
  const second = await secondRes.json();
  assert.deepEqual(first, second);
  assert.equal(first.rates.USD, 2);
  assert.equal(first.rates.CNY, 1);

  const cachedRow = await prisma.exchangeRateCache.findUnique({ where: { id: 'default' } });
  assert.ok(cachedRow);

  // Within 60s cooldown, manual refresh returns cached rates without hitting upstream.
  now += 59_999;
  const cooled = await (await get(true)).json();
  assert.equal(cooled.fetchedAt, first.fetchedAt);
  assert.equal(requests, 2);

  // After 60s cooldown, manual refresh fetches fresh rates and overwrites DB cache.
  now += 1;
  const refreshed = await (await get(true)).json();
  assert.equal(refreshed.fetchedAt, now);
  assert.equal(refreshed.rates.USD, 3);
  assert.equal(requests, 3);

  // Standard requests use cached rates until 12h TTL expires.
  const refreshedAt = now;
  now += 12 * 60 * 60_000 - 1;
  assert.equal((await (await get()).json()).fetchedAt, refreshedAt);
  assert.equal(requests, 3);
  now += 1;
  assert.equal((await (await get()).json()).fetchedAt, now);
  assert.equal(requests, 4);
});
