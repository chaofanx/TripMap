import './helpers/registerAliases.mjs';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  createInitialAdminUser,
  generatePasskeyUserId,
  generateUserId,
} from '../server/auth.ts';
import { createUserSession, internalEmail } from '../server/betterAuth.ts';
import { callJev, parseDataImageAsset } from '../server/jev.ts';
import { POST as billMatchPost } from '../src/app/api/jev/bill-match/route.ts';
import { POST as poiPost } from '../src/app/api/jev/poi/route.ts';
import { POST as privacyScanPost } from '../src/app/api/jev/privacy-scan/route.ts';
import { POST as receiptVerifyPost } from '../src/app/api/jev/receipt-verify/route.ts';
import { POST as scheduleRisksPost } from '../src/app/api/jev/schedule-risks/route.ts';
import { POST as searchTriagePost } from '../src/app/api/jev/search-triage/route.ts';
import { collectPublicShareNotes, detectLocalPrivacyRisks } from '../src/utils/sharePrivacy.ts';
import { createTestDb } from './helpers/pgliteDb.mjs';

const origin = 'http://127.0.0.1:5173';
const realFetch = globalThis.fetch;
const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let ipCounter = 0;
function nextIp() {
  ipCounter += 1;
  return `10.1.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

function setupEnv() {
  process.env.APP_ORIGIN = origin;
  process.env.BETTER_AUTH_URL = origin;
  process.env.BETTER_AUTH_SECRET = 'test-only-secret-used-for-isolated-tests-only';
}

function cookieFromSetCookies(setCookies) {
  const tokenCookie = setCookies.find((v) => v.includes('session_token='));
  return tokenCookie ? tokenCookie.split(';')[0] : '';
}

async function seedMember(prisma) {
  await createInitialAdminUser({
    username: 'admin_jev',
    displayName: 'Admin',
    credentialHash: 'hash',
  });
  const memberId = generateUserId();
  await prisma.user.create({
    data: {
      id: memberId,
      passkeyUserId: generatePasskeyUserId(),
      username: 'member_jev',
      displayName: 'Member',
      role: 'member',
      email: internalEmail(memberId),
    },
  });
  const baseHeaders = new Headers({ origin, host: '127.0.0.1:5173' });
  const cookie = cookieFromSetCookies(await createUserSession(baseHeaders, memberId));
  return (extra = {}) => ({
    cookie,
    origin,
    host: '127.0.0.1:5173',
    'x-forwarded-for': nextIp(),
    ...extra,
  });
}

function jsonRequest(path, body, headers = {}) {
  return new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function mockFetch(fn) {
  globalThis.fetch = fn;
}

test('server/jev.ts enforces gating, Danger-Zone header, redirect error, error mapping, and DataURL validation', async () => {
  const asset = parseDataImageAsset(TINY_PNG_DATA_URL);
  assert.ok(asset);
  assert.equal(asset.format, 'png');
  assert.equal(parseDataImageAsset('data:image/jpeg;base64,/9j/4AAQ')?.format, 'jpeg');
  assert.equal(parseDataImageAsset('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(parseDataImageAsset('data:image/webp;base64,UklGRg=='), null);
  assert.equal(parseDataImageAsset('https://example.com/a.png'), null);
  assert.equal(parseDataImageAsset(TINY_PNG_DATA_URL, 4), null);

  const missingKey = await callJev({
    state: 's',
    questions: { q: { type: 'noul', instructions: 'ok?' } },
    config: { jevBaseUrl: 'https://api.typesafe.ai/v1', jevModel: 'jev-1.16.0', jevApiKey: '', jevEnableImages: false },
  });
  assert.equal(missingKey.ok, false);
  assert.equal(missingKey.status, 503);

  const imagesDisabled = await callJev({
    state: 's',
    questions: { q: { type: 'noul', instructions: 'ok?' } },
    assets: { img: asset },
    config: { jevBaseUrl: 'https://api.typesafe.ai/v1', jevModel: 'jev-1.16.0', jevApiKey: 'secret-key', jevEnableImages: false },
  });
  assert.equal(imagesDisabled.ok, false);
  assert.equal(imagesDisabled.status, 503);

  let seenReq;
  mockFetch(async (url, init) => {
    seenReq = { url: String(url), init };
    return Response.json({ answers: { q: { type: 'noul', noul: 0.9 } }, model: 'jev-1.16.0' });
  });
  const okRes = await callJev({
    state: 's',
    questions: { q: { type: 'noul', instructions: 'ok?' } },
    assets: { img: asset },
    requireImages: true,
    config: { jevBaseUrl: 'https://api.typesafe.ai/v1', jevModel: 'jev-1.16.0', jevApiKey: 'secret-key', jevEnableImages: true },
  });
  assert.equal(okRes.ok, true);
  assert.equal(seenReq.url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(seenReq.init.redirect, 'error');
  assert.equal(seenReq.init.headers['TypeSafe-Danger-Zone-Images'], 'true');

  for (const [httpStatus, expected] of [[429, 429], [401, 502], [402, 502], [403, 502], [500, 502]]) {
    mockFetch(async () => new Response('leak secret-key here', { status: httpStatus }));
    const errRes = await callJev({
      state: 's',
      questions: { q: { type: 'noul', instructions: 'ok?' } },
      config: { jevBaseUrl: 'https://api.typesafe.ai/v1', jevModel: 'jev-1.16.0', jevApiKey: 'secret-key', jevEnableImages: false },
    });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.status, expected);
    assert.doesNotMatch(errRes.message, /secret-key/);
  }
});

test('/api/jev/bill-match enforces auth, scrubbing, and duplicate/booking thresholds', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const makeMemberHeaders = await seedMember(prisma);
  await prisma.appConfig.create({ data: { jevApiKey: 'jev-test-key' } });

  const body = {
    items: [
      {
        line: 2,
        date: '2026-05-01',
        amount: 98,
        currency: 'CNY',
        category: 'hotel',
        description: '海边民宿',
        duplicateCandidates: [
          { id: 'exp_1', date: '2026-05-01', amount: 100, currency: 'CNY', description: '海边客栈尾款' },
          { id: 'exp_2', date: '2026-05-02', amount: 95, currency: 'CNY', description: '咖啡馆' },
        ],
        bookingCandidates: [
          { id: 'bk_1', title: '海边民宿预订', category: 'hotel', date: '2026-05-01', cost: 100 },
        ],
      },
      {
        line: 3,
        date: '2026-05-01',
        amount: 20,
        currency: 'CNY',
        category: 'food',
        description: '面馆',
        duplicateCandidates: [
          { id: 'exp_3', date: '2026-05-01', amount: 20, currency: 'CNY', description: '茶饮' },
        ],
        bookingCandidates: [
          { id: 'bk_2', title: '景区门票', category: 'ticket', cost: 20 },
        ],
      },
    ],
  };

  assert.equal((await billMatchPost(jsonRequest('/api/jev/bill-match', body, { origin }))).status, 401);
  assert.equal((await billMatchPost(jsonRequest('/api/jev/bill-match', body, makeMemberHeaders({ origin: 'https://evil.example' })))).status, 403);
  for (const badDesc of ['https://x.com', 'a@b.com', '123456']) {
    assert.equal((await billMatchPost(jsonRequest('/api/jev/bill-match', {
      items: [{ ...body.items[0], description: badDesc }],
    }, makeMemberHeaders()))).status, 400);
  }

  mockFetch(async () => Response.json({
    answers: {
      dup_0_0: { type: 'noul', noul: 0.85 },
      dup_0_1: { type: 'noul', noul: 0.2 },
      bkn_0: { type: 'noul', noul: 0.88 },
      bkc_0: { type: 'choice', choice: 'bk_1', confidence: 0.8 },
      dup_1_0: { type: 'noul', noul: 0.71 },
      bkn_1: { type: 'noul', noul: 0.8 },
      bkc_1: { type: 'choice', choice: 'bk_2', confidence: 0.6 },
    },
  }));
  const res = await billMatchPost(jsonRequest('/api/jev/bill-match', body, makeMemberHeaders()));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    matches: [{ line: 2, duplicateOf: { id: 'exp_1', score: 0.85 }, booking: { id: 'bk_1', score: 0.8 } }],
  });
});

test('/api/jev/poi supports classify and rank actions with auth and validation', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const makeMemberHeaders = await seedMember(prisma);
  await prisma.appConfig.create({ data: { jevApiKey: 'jev-test-key' } });

  const classifyBody = {
    action: 'classify',
    items: [{ id: 'osm_1', name: '面线糊老店', rawType: 'amenity:unknown' }],
  };
  assert.equal((await poiPost(jsonRequest('/api/jev/poi', classifyBody, { origin }))).status, 401);
  assert.equal((await poiPost(jsonRequest('/api/jev/poi', { action: 'rank', items: [] }, makeMemberHeaders()))).status, 400);

  mockFetch(async () => Response.json({
    answers: { cat_0: { type: 'choice', choice: 'food', confidence: 0.9 } },
  }));
  const clsRes = await poiPost(jsonRequest('/api/jev/poi', classifyBody, makeMemberHeaders()));
  assert.equal(clsRes.status, 200);
  assert.deepEqual(await clsRes.json(), { categories: { osm_1: 'food' } });

  const rankBody = {
    action: 'rank',
    items: [{
      key: 'row_1',
      queryName: '开元寺',
      targetCity: '泉州',
      candidates: [
        { id: 'c1', name: '开元寺停车场', distanceMeters: 50 },
        { id: 'c2', name: '泉州开元寺', distanceMeters: 120 },
      ],
    }],
  };
  mockFetch(async () => Response.json({
    answers: {
      pick_0: { type: 'choice', choice: 'c2', confidence: 0.94 },
      cat_0: { type: 'choice', choice: 'spot', confidence: 0.97 },
    },
  }));
  const rankRes = await poiPost(jsonRequest('/api/jev/poi', rankBody, makeMemberHeaders()));
  assert.equal(rankRes.status, 200);
  assert.deepEqual(await rankRes.json(), {
    picks: { row_1: { candidateId: 'c2', category: 'spot', confidence: 0.94 } },
  });
});

test('/api/jev/schedule-risks skips inapplicable questions and enforces 0.75 threshold', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const makeMemberHeaders = await seedMember(prisma);
  await prisma.appConfig.create({ data: { jevApiKey: 'jev-test-key' } });

  const body = {
    date: '2026-05-04',
    weekday: '周一',
    weather: '大雨 28/21°C',
    stops: [
      {
        stopId: 's1',
        name: '博物馆',
        category: 'spot',
        openingHours: '周二至周日开放，周一闭馆',
        bookingRequired: false,
        notes: '需提前在公众号实名预约',
      },
      {
        stopId: 's2',
        name: '市区酒店',
        category: 'hotel',
        bookingRequired: true,
        bookingNote: '已订',
      },
    ],
  };

  assert.equal((await scheduleRisksPost(jsonRequest('/api/jev/schedule-risks', body, { origin }))).status, 401);
  let sentBody;
  mockFetch(async (_url, init) => {
    sentBody = JSON.parse(init.body);
    return Response.json({
      answers: {
        closed_0: { type: 'noul', noul: 0.92 },
        weather_0: { type: 'noul', noul: 0.74 },
        booking_0: { type: 'noul', noul: 0.88 },
      },
    });
  });
  const res = await scheduleRisksPost(jsonRequest('/api/jev/schedule-risks', body, makeMemberHeaders()));
  assert.equal(res.status, 200);
  assert.equal('weather_1' in sentBody.questions, false);
  assert.equal('booking_1' in sentBody.questions, false);
  const json = await res.json();
  assert.deepEqual(json.risksByStopId.s1.map((r) => r.kind), ['closed_day', 'booking_hint']);
  assert.equal(json.risksByStopId.s2, undefined);
});

test('/api/jev/search-triage handles inspect and events modes', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const makeMemberHeaders = await seedMember(prisma);
  await prisma.appConfig.create({ data: { jevApiKey: 'jev-test-key' } });

  const inspectBody = {
    mode: 'inspect',
    targetDate: '2026-05-04',
    city: '泉州',
    items: [
      { id: '0', title: '开元寺闭馆维护公告', snippet: '5月4日临时闭园' },
      { id: '1', title: '2020年旧活动', snippet: '往年过期资讯' },
    ],
  };
  assert.equal((await searchTriagePost(jsonRequest('/api/jev/search-triage', inspectBody, { origin }))).status, 401);

  mockFetch(async () => Response.json({
    answers: {
      rel_0: { type: 'noul', noul: 0.96 },
      qual_0: { type: 'score', score: 2.8 },
      cls_0: { type: 'noul', noul: 0.93 },
      bk_0: { type: 'noul', noul: 0.22 },
      rel_1: { type: 'noul', noul: 0.15 },
      qual_1: { type: 'score', score: 0.3 },
      cls_1: { type: 'noul', noul: 0.05 },
      bk_1: { type: 'noul', noul: 0.05 },
    },
  }));
  const inspectRes = await searchTriagePost(jsonRequest('/api/jev/search-triage', inspectBody, makeMemberHeaders()));
  assert.equal(inspectRes.status, 200);
  const inspectJson = await inspectRes.json();
  assert.equal(inspectJson.items[0].filtered, false);
  assert.equal(inspectJson.items[0].closureAlert, 0.93);
  assert.equal(inspectJson.items[1].filtered, true);

  mockFetch(async () => Response.json({
    answers: {
      rel_0: { type: 'noul', noul: 0.85 },
      qual_0: { type: 'score', score: 2.4 },
    },
  }));
  const eventsRes = await searchTriagePost(jsonRequest('/api/jev/search-triage', {
    mode: 'events',
    items: [{ id: '0', title: '音乐市集', snippet: '本周末开放' }],
  }, makeMemberHeaders()));
  assert.equal(eventsRes.status, 200);
  const eventsJson = await eventsRes.json();
  assert.equal(eventsJson.items[0].closureAlert, undefined);
  assert.equal(eventsJson.items[0].filtered, false);
});

test('sharePrivacy local detection and /api/jev/privacy-scan detect contact and secret risks', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const makeMemberHeaders = await seedMember(prisma);
  await prisma.appConfig.create({ data: { jevApiKey: 'jev-test-key' } });

  const snippets = collectPublicShareNotes({
    places: [
      { id: 'p1', name: '民宿', notes: '联系电话 13812345678，门锁密码：123456#', bookingNote: '邮箱 test@example.com' },
      { id: 'p2', name: '景点', notes: '身份证 11010119900101123X', bookingNote: '' },
    ],
    days: [{ id: 'd1', dayNumber: 1, dayNote: '公开攻略备注', luggageNote: '', stops: [] }],
  });
  const local = detectLocalPrivacyRisks(snippets);
  assert.ok(local.some((f) => f.id === 'place_notes_p1' && f.kind === 'contact'));
  assert.ok(local.some((f) => f.id === 'place_notes_p1' && f.kind === 'secret'));
  assert.ok(local.some((f) => f.id === 'place_booking_p1' && f.kind === 'contact'));
  assert.ok(local.some((f) => f.id === 'place_notes_p2' && f.kind === 'contact'));
  assert.equal(local.some((f) => f.id === 'day_note_d1'), false);

  assert.equal((await privacyScanPost(jsonRequest('/api/jev/privacy-scan', { snippets }, { origin }))).status, 401);
  mockFetch(async () => Response.json({
    answers: {
      contact_0: { type: 'noul', noul: 0.91 },
      secret_0: { type: 'noul', noul: 0.65 },
      contact_1: { type: 'noul', noul: 0.1 },
      secret_1: { type: 'noul', noul: 0.82 },
    },
  }));
  const res = await privacyScanPost(jsonRequest('/api/jev/privacy-scan', {
    snippets: [
      { id: 's0', label: '备注0', text: '找房东老张拿钥匙' },
      { id: 's1', label: '备注1', text: '入门输入四位数字暗号' },
    ],
  }, makeMemberHeaders()));
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.deepEqual(json.findings.map((f) => `${f.id}:${f.kind}`), ['s0:contact', 's1:secret']);
});

test('/api/jev/receipt-verify gates on jevEnableImages, validates PNG/JPEG, and handles screen/verify', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const makeMemberHeaders = await seedMember(prisma);
  await prisma.appConfig.create({ data: { jevApiKey: 'jev-test-key', jevEnableImages: false } });

  const screenBody = { action: 'screen', imageDataUrl: TINY_PNG_DATA_URL };
  assert.equal((await receiptVerifyPost(jsonRequest('/api/jev/receipt-verify', screenBody, { origin }))).status, 401);
  assert.equal((await receiptVerifyPost(jsonRequest('/api/jev/receipt-verify', screenBody, makeMemberHeaders()))).status, 503);

  await prisma.appConfig.update({ where: { id: 'default' }, data: { jevEnableImages: true } });
  assert.equal((await receiptVerifyPost(jsonRequest('/api/jev/receipt-verify', {
    action: 'screen',
    imageDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
  }, makeMemberHeaders()))).status, 400);
  assert.equal((await receiptVerifyPost(jsonRequest('/api/jev/receipt-verify', {
    action: 'screen',
    imageDataUrl: 'https://example.com/receipt.png',
  }, makeMemberHeaders()))).status, 400);

  let seenHeaders;
  mockFetch(async (_url, init) => {
    seenHeaders = init.headers;
    return Response.json({ answers: { is_receipt: { type: 'noul', noul: 0.2 } } });
  });
  const notReceipt = await receiptVerifyPost(jsonRequest('/api/jev/receipt-verify', screenBody, makeMemberHeaders()));
  assert.equal(notReceipt.status, 200);
  assert.equal(seenHeaders['TypeSafe-Danger-Zone-Images'], 'true');
  assert.deepEqual(await notReceipt.json(), { isReceipt: false, score: 0.2 });

  mockFetch(async () => Response.json({
    answers: {
      amount_ok: { type: 'noul', noul: 0.91 },
      amount_box: { type: 'box', box: { top: 0.1, bottom: 0.2, left: 0.3, right: 0.6 }, confidence: 0.88 },
      date_ok: { type: 'noul', noul: 0.45 },
      date_box: { type: 'box', box: { top: 0.5, bottom: 0.6, left: 0.1, right: 0.4 }, confidence: 0.7 },
    },
  }));
  const verifyRes = await receiptVerifyPost(jsonRequest('/api/jev/receipt-verify', {
    action: 'verify',
    imageDataUrl: TINY_PNG_DATA_URL,
    amount: 'CNY 58.5',
    date: '2026-05-01',
    note: '面线糊',
  }, makeMemberHeaders()));
  assert.equal(verifyRes.status, 200);
  assert.deepEqual(await verifyRes.json(), {
    fields: [
      { field: 'amount', label: '金额', verified: true, score: 0.91, box: { top: 0.1, bottom: 0.2, left: 0.3, right: 0.6 } },
      { field: 'date', label: '日期', verified: false, score: 0.45, box: { top: 0.5, bottom: 0.6, left: 0.1, right: 0.4 } },
    ],
  });
});
