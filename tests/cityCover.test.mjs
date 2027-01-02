import './helpers/registerAliases.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import {
  createInitialAdminUser,
  generatePasskeyUserId,
  generateUserId,
} from '../server/auth.ts';
import { createUserSession, internalEmail } from '../server/betterAuth.ts';
import {
  isAllowedCoverImageUrl,
  isValidScenicImage,
  normalizeCityName,
  resolveCityCover,
  WIKIMEDIA_USER_AGENT,
} from '../server/cityCover.ts';
import { PrismaClient } from '../server/generated/prisma/client.ts';
import { sanitizeConfigForClient } from '../server/routeUtils.ts';
import { clearNegativeCityCoverCache, loadCityCoverCache, saveCityCoverCache } from '../server/storage.ts';
import { GET as cityCoverGet } from '../src/app/api/city-cover/route.ts';
import { GET as cityCoverImageGet } from '../src/app/api/city-cover/image/route.ts';
import { GET as testUnsplashGet } from '../src/app/api/city-cover/test-unsplash/route.ts';
import { createTestDb } from './helpers/pgliteDb.mjs';

const origin = 'http://127.0.0.1:5173';
const realFetch = globalThis.fetch;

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

async function seedUsers(prisma) {
  const admin = await createInitialAdminUser({
    username: 'admin_cover',
    displayName: 'Admin',
    credentialHash: 'hash',
  });
  const memberId = generateUserId();
  await prisma.user.create({
    data: {
      id: memberId,
      passkeyUserId: generatePasskeyUserId(),
      username: 'member_cover',
      displayName: 'Member',
      role: 'member',
      email: internalEmail(memberId),
    },
  });
  const baseHeaders = new Headers({ origin, host: '127.0.0.1:5173' });
  const adminCookie = cookieFromSetCookies(await createUserSession(baseHeaders, admin.id));
  const memberCookie = cookieFromSetCookies(await createUserSession(baseHeaders, memberId));
  return {
    adminHeaders: { origin, host: '127.0.0.1:5173', cookie: adminCookie, 'x-forwarded-for': '10.1.0.2' },
    memberHeaders: { origin, host: '127.0.0.1:5173', cookie: memberCookie, 'x-forwarded-for': '10.1.0.1' },
  };
}

test('helper guards normalize city names, enforce SSRF allowlist and filter non-scenic images', () => {
  assert.equal(normalizeCityName(' 泉州市 '), '泉州');
  assert.equal(normalizeCityName('香港特别行政区'), '香港');
  assert.equal(normalizeCityName('沙市'), '沙市');
  assert.equal(normalizeCityName('trip_abc123'), '');
  assert.equal(normalizeCityName(''), '');

  assert.equal(isAllowedCoverImageUrl('https://upload.wikimedia.org/wikipedia/commons/a/ab/City.jpg'), true);
  assert.equal(isAllowedCoverImageUrl('https://images.unsplash.com/photo-123?w=1080'), true);
  assert.equal(isAllowedCoverImageUrl('https://aos-comment.amap.com/test.jpg'), true);
  assert.equal(isAllowedCoverImageUrl('https://store.is.autonavi.com/showpic/123'), true);
  assert.equal(isAllowedCoverImageUrl('http://upload.wikimedia.org/a.jpg'), false);
  assert.equal(isAllowedCoverImageUrl('http://127.0.0.1/secret.jpg'), false);
  assert.equal(isAllowedCoverImageUrl('https://evil.example/photo.jpg'), false);

  assert.equal(isValidScenicImage('https://upload.wikimedia.org/a/Quanzhou_skyline.jpg', 1200, 800, 'Quanzhou_skyline.jpg'), true);
  assert.equal(isValidScenicImage('https://upload.wikimedia.org/a/Map_of_China.svg', 1200, 800, 'Map_of_China.svg'), false);
  assert.equal(isValidScenicImage('https://upload.wikimedia.org/a/Quanzhou_location_map.png', 1200, 800, 'Quanzhou_location_map.png'), false);
  assert.equal(isValidScenicImage('https://upload.wikimedia.org/a/泉州行政区划图.png', 1200, 800, '泉州行政区划图.png'), false);
  assert.equal(isValidScenicImage('https://upload.wikimedia.org/a/Tiny.jpg', 200, 150, 'Tiny.jpg'), false);
  assert.equal(isValidScenicImage('https://upload.wikimedia.org/a/Portrait.jpg', 600, 1200, 'Portrait.jpg'), false);
});

test('Wikipedia hit returns wikimedia cover with compliant User-Agent and skips Unsplash and AMap', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { memberHeaders } = await seedUsers(prisma);
  await prisma.appConfig.create({
    data: { id: 'default', unsplashAccessKey: 'unsplash-key', amapWebServiceKey: 'amap-key' },
  });

  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, ua: init?.headers?.['User-Agent'] });
    if (url.includes('zh.wikipedia.org')) {
      return Response.json({
        query: {
          pages: [
            {
              title: '泉州市',
              fullurl: 'https://zh.wikipedia.org/wiki/%E6%B3%89%E5%B7%9E%E5%B8%82',
              pageimage: 'Quanzhou_West_Street.jpg',
              thumbnail: {
                source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Quanzhou_West_Street.jpg/1200px-Quanzhou_West_Street.jpg',
                width: 1200,
                height: 800,
              },
              langlinks: [{ title: 'Quanzhou' }],
            },
          ],
        },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await cityCoverGet(
    new Request(`${origin}/api/city-cover?cities=泉州市`, { headers: memberHeaders })
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ua, WIKIMEDIA_USER_AGENT);
  assert.equal(json.covers['泉州'].source, 'wikimedia');
  assert.match(json.covers['泉州'].imageUrl, /^\/api\/city-cover\/image\?city=%E6%B3%89%E5%B7%9E&v=\d+$/);
  const cached = await loadCityCoverCache('泉州');
  assert.equal(cached?.source, 'wikimedia');
});

test('SVG/map Wikipedia image falls through Commons to Unsplash using langlinks title', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { memberHeaders } = await seedUsers(prisma);
  await prisma.appConfig.create({
    data: { id: 'default', unsplashAccessKey: 'unsplash-secret', amapWebServiceKey: 'amap-key' },
  });

  const seenUrls = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    seenUrls.push(url);
    if (url.includes('zh.wikipedia.org')) {
      return Response.json({
        query: {
          pages: [
            {
              title: '大理市',
              pageimage: 'Dali_in_Yunnan.svg',
              thumbnail: {
                source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Dali_in_Yunnan.svg/1200px-Dali_in_Yunnan.svg.png',
                width: 1200,
                height: 900,
              },
              langlinks: [{ title: 'Dali, Yunnan' }],
            },
          ],
        },
      });
    }
    if (url.includes('en.wikipedia.org')) {
      return Response.json({ query: { pages: [{ missing: true }] } });
    }
    if (url.includes('commons.wikimedia.org')) {
      return Response.json({ query: { pages: [] } });
    }
    if (url.includes('api.unsplash.com/search/photos')) {
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('query'), 'Dali Yunnan city landscape');
      return Response.json({
        results: [
          {
            urls: { regular: 'https://images.unsplash.com/photo-dali?w=1080' },
            user: { name: 'Ada Zhang', links: { html: 'https://unsplash.com/@ada' } },
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await cityCoverGet(
    new Request(`${origin}/api/city-cover?cities=大理`, { headers: memberHeaders })
  );
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.covers['大理'].source, 'unsplash');
  assert.equal(json.covers['大理'].creditName, 'Ada Zhang');
  assert.match(json.covers['大理'].creditUrl, /utm_source=tripmap/);
  assert.equal(seenUrls.some((u) => u.includes('restapi.amap.com')), false);
});

test('falls back to AMap POI (upgrading http to https) and negative caches when all providers fail', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { memberHeaders } = await seedUsers(prisma);
  await prisma.appConfig.create({
    data: { id: 'default', amapWebServiceKey: 'amap-key' },
  });

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes('wikipedia.org') || url.includes('commons.wikimedia.org')) {
      return Response.json({ query: { pages: [] } });
    }
    if (url.includes('restapi.amap.com/v3/place/text')) {
      return Response.json({
        status: '1',
        pois: [
          {
            name: '宏村景区',
            photos: [{ url: 'http://store.is.autonavi.com/showpic/hongcun123' }],
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const amapRes = await cityCoverGet(
    new Request(`${origin}/api/city-cover?cities=宏村`, { headers: memberHeaders })
  );
  const amapJson = await amapRes.json();
  assert.equal(amapJson.covers['宏村'].source, 'amap');
  assert.equal(amapJson.covers['宏村'].creditName, '宏村景区');
  assert.equal(
    (await loadCityCoverCache('宏村'))?.imageUrl,
    'https://store.is.autonavi.com/showpic/hongcun123'
  );

  // Negative cache test: all 3 providers return empty
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return Response.json({ status: '1', pois: [], query: { pages: [] } });
  };
  const firstMiss = await cityCoverGet(
    new Request(`${origin}/api/city-cover?cities=火星小镇`, { headers: memberHeaders })
  );
  assert.equal((await firstMiss.json()).covers['火星小镇'], null);
  assert.equal((await loadCityCoverCache('火星小镇'))?.source, 'none');
  const callsAfterFirst = upstreamCalls;
  assert.ok(callsAfterFirst > 0);

  const secondMiss = await cityCoverGet(
    new Request(`${origin}/api/city-cover?cities=火星小镇`, { headers: memberHeaders })
  );
  assert.equal((await secondMiss.json()).covers['火星小镇'], null);
  assert.equal(upstreamCalls, callsAfterFirst);
});

test('coalesces concurrent city lookups and respects 30-day positive TTL', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { memberHeaders } = await seedUsers(prisma);

  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let wikiCalls = 0;

  globalThis.fetch = async () => {
    wikiCalls += 1;
    await new Promise((r) => setTimeout(r, 20));
    return Response.json({
      query: {
        pages: [
          {
            title: '杭州市',
            pageimage: 'West_Lake.jpg',
            thumbnail: {
              source: 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/West_Lake.jpg/1200px-West_Lake.jpg',
              width: 1200,
              height: 800,
            },
          },
        ],
      },
    });
  };

  const [r1, r2] = await Promise.all([
    cityCoverGet(new Request(`${origin}/api/city-cover?cities=杭州`, { headers: memberHeaders })),
    cityCoverGet(new Request(`${origin}/api/city-cover?cities=杭州市`, { headers: memberHeaders })),
  ]);
  assert.equal(wikiCalls, 1);
  assert.equal((await r1.json()).covers['杭州'].source, 'wikimedia');
  assert.equal((await r2.json()).covers['杭州'].source, 'wikimedia');

  // Within 30 days -> cache hit
  now += 30 * 24 * 60 * 60_000 - 1;
  await cityCoverGet(new Request(`${origin}/api/city-cover?cities=杭州`, { headers: memberHeaders }));
  assert.equal(wikiCalls, 1);

  // Past 30 days -> refresh
  now += 1;
  await cityCoverGet(new Request(`${origin}/api/city-cover?cities=杭州`, { headers: memberHeaders }));
  assert.equal(wikiCalls, 2);
});

test('image proxy sets cache headers, guards SSRF allowlist and rejects non-image payloads', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { memberHeaders } = await seedUsers(prisma);

  await saveCityCoverCache({
    city: '泉州',
    imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Quanzhou.jpg',
    source: 'wikimedia',
    creditName: 'Wikimedia Commons',
    creditUrl: '',
    fetchedAt: 1000,
  });

  const fakeJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.headers?.['User-Agent'], WIKIMEDIA_USER_AGENT);
    return new Response(fakeJpeg, {
      status: 200,
      headers: { 'content-type': 'image/jpeg; charset=binary' },
    });
  };

  const ok = await cityCoverImageGet(
    new Request(`${origin}/api/city-cover/image?city=泉州`, { headers: memberHeaders })
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  assert.equal(ok.headers.get('cache-control'), 'private, max-age=86400');
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), fakeJpeg);

  // Disallowed host -> 404 without calling fetch
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response(fakeJpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  };
  await saveCityCoverCache({
    city: '坏城市',
    imageUrl: 'http://127.0.0.1/internal.jpg',
    source: 'wikimedia',
    creditName: '',
    creditUrl: '',
    fetchedAt: 1000,
  });
  const blockedLocal = await cityCoverImageGet(
    new Request(`${origin}/api/city-cover/image?city=坏城市`, { headers: memberHeaders })
  );
  assert.equal(blockedLocal.status, 404);
  assert.equal(fetchCalled, false);

  await saveCityCoverCache({
    city: '坏域名',
    imageUrl: 'https://evil.example/a.jpg',
    source: 'unsplash',
    creditName: '',
    creditUrl: '',
    fetchedAt: 1000,
  });
  const blockedEvil = await cityCoverImageGet(
    new Request(`${origin}/api/city-cover/image?city=坏域名`, { headers: memberHeaders })
  );
  assert.equal(blockedEvil.status, 404);
  assert.equal(fetchCalled, false);

  // Non-image upstream content-type -> 502
  globalThis.fetch = async () =>
    new Response('<html>error</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  const badType = await cityCoverImageGet(
    new Request(`${origin}/api/city-cover/image?city=泉州`, { headers: memberHeaders })
  );
  assert.equal(badType.status, 502);
});

test('unsplash test route enforces admin access, masks key even for admins, and negative cache clears cleanly', async (t) => {
  setupEnv();
  const { prisma } = await createTestDb(t);
  const { adminHeaders, memberHeaders } = await seedUsers(prisma);
  await prisma.appConfig.create({
    data: { id: 'default', unsplashAccessKey: 'unsplash-secret-key' },
  });
  await saveCityCoverCache({
    city: '无图城',
    imageUrl: '',
    source: 'none',
    creditName: '',
    creditUrl: '',
    fetchedAt: Date.now(),
  });

  // sanitizeConfigForClient never exposes plaintext server-side keys even to admins
  const memberView = sanitizeConfigForClient({ unsplashAccessKey: 'unsplash-secret-key' }, false);
  assert.equal(memberView.unsplashAccessKey, '');
  assert.equal(memberView.unsplashConfigured, true);

  const adminView = sanitizeConfigForClient({ unsplashAccessKey: 'unsplash-secret-key' }, true);
  assert.equal(adminView.unsplashAccessKey, '');
  assert.equal(adminView.unsplashConfigured, true);
  assert.equal(adminView.unsplashAccessKeyHint, '••••-key');

  // Member cannot test Unsplash key
  const memberTest = await testUnsplashGet(
    new Request(`${origin}/api/city-cover/test-unsplash?key=abc`, { headers: memberHeaders })
  );
  assert.equal(memberTest.status, 403);

  // Negative cache clear removes only 'none' rows
  await clearNegativeCityCoverCache();
  assert.equal(await loadCityCoverCache('无图城'), null);

  // Admin tests stored Unsplash key
  globalThis.fetch = async (_input, init) => {
    assert.equal(init?.headers?.Authorization, 'Client-ID unsplash-secret-key');
    return Response.json({ results: [] }, { status: 200 });
  };
  const adminTest = await testUnsplashGet(
    new Request(`${origin}/api/city-cover/test-unsplash`, { headers: adminHeaders })
  );
  assert.equal(adminTest.status, 200);
  assert.equal((await adminTest.json()).ok, true);
});

test('Prisma migration 0002_city_cover_cache applies cleanly and supports CityCoverCache persistence', async (t) => {
  const db = new PGlite();
  const readSql = (name) => readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8');
  await db.exec(readSql('0000_baseline'));
  await db.exec(readSql('0001_shared_limits_and_uploads'));
  await db.exec(readSql('0002_city_cover_cache'));

  const prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  t.after(async () => {
    await prisma.$disconnect();
    await db.close();
  });

  // Seed the historical schema before using the current Prisma client.
  await db.exec(`INSERT INTO "AppConfig" ("unsplashAccessKey", "updatedAt") VALUES ('test-key', NOW())`);
  await db.exec(readSql('0003_useful_travelogue_link'));
  await db.exec(readSql('0004_useful_travelogue_pending_qr'));
  await db.exec(readSql('0005_qianfan_search'));
  await db.exec(readSql('0006_jev_bill_classification'));
  await db.exec(readSql('0007_jev_endpoint'));
  await db.exec(readSql('0008_jev_experimental_images'));
  const cfg = await prisma.appConfig.findUnique({ where: { id: 'default' } });
  assert.equal(cfg.unsplashAccessKey, 'test-key');
  assert.equal(cfg.qianfanApiKey, '');
  assert.equal(cfg.jevApiKey, '');
  assert.equal(cfg.jevBaseUrl, 'https://api.typesafe.ai/v1');
  assert.equal(cfg.jevModel, 'jev-1.16.0');
  assert.equal(cfg.jevEnableImages, false);

  await prisma.cityCoverCache.upsert({
    where: { city: '泉州' },
    create: {
      city: '泉州',
      imageUrl: 'https://upload.wikimedia.org/a.jpg',
      source: 'wikimedia',
      creditName: 'Wikimedia Commons',
      creditUrl: 'https://zh.wikipedia.org/wiki/泉州市',
      fetchedAt: BigInt(1_766_000_000_000),
    },
    update: {},
  });
  await prisma.cityCoverCache.create({
    data: {
      city: '无图',
      source: 'none',
      fetchedAt: BigInt(1_766_000_000_000),
    },
  });

  const saved = await prisma.cityCoverCache.findUnique({ where: { city: '泉州' } });
  assert.equal(saved.source, 'wikimedia');
  assert.equal(Number(saved.fetchedAt), 1_766_000_000_000);

  await prisma.cityCoverCache.deleteMany({ where: { source: 'none' } });
  assert.equal(await prisma.cityCoverCache.count(), 1);
  const script = execFileSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'],
    { encoding: 'utf8' }
  );
  assert.match(script, /"CityCoverCache"/);
  assert.match(script, /"unsplashAccessKey"/);
  assert.match(script, /"jevEnableImages"/);
});

test('resolveCityCover uses Jev text-metadata Score by default, experimental image Noul+Score when enabled, and falls back silently', async () => {
  const unsplashResults = [
    {
      alt_description: 'random street sign',
      width: 1200,
      height: 800,
      urls: { regular: 'https://images.unsplash.com/photo-sign?w=1080' },
      user: { name: 'First User', links: { html: 'https://unsplash.com/@first' } },
    },
    {
      alt_description: 'Quanzhou Kaiyuan Temple skyline panoramic',
      width: 1600,
      height: 900,
      urls: { regular: 'https://images.unsplash.com/photo-temple?w=1080' },
      user: { name: 'Second User', links: { html: 'https://unsplash.com/@second' } },
    },
  ];
  const baseJev = {
    jevBaseUrl: 'https://api.typesafe.ai/v1',
    jevModel: 'jev-1.16.0',
    jevApiKey: 'jev-cover-key',
    jevEnableImages: false,
  };

  let seenJevHeaders;
  let seenJevBody;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('wikipedia.org') || url.includes('commons.wikimedia.org')) {
      return Response.json({ query: { pages: [] } });
    }
    if (url.includes('api.unsplash.com/search/photos')) {
      return Response.json({ results: unsplashResults });
    }
    if (url.includes('api.typesafe.ai/v1/systemone')) {
      seenJevHeaders = init?.headers;
      seenJevBody = JSON.parse(String(init?.body || '{}'));
      return Response.json({
        answers: {
          score_0: { type: 'score', score: 0.5 },
          score_1: { type: 'score', score: 2.9 },
        },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const textPick = await resolveCityCover('泉州', { unsplashAccessKey: 'u-key', amapWebServiceKey: '' }, baseJev);
  assert.equal(textPick.imageUrl, 'https://images.unsplash.com/photo-temple?w=1080');
  assert.equal(seenJevHeaders['TypeSafe-Danger-Zone-Images'], undefined);
  assert.equal(seenJevBody.assets, undefined);
  assert.equal(seenJevBody.questions.score_0.type, 'score');

  // Experimental image mode fetches allowed thumbnails and sends Danger-Zone header + assets
  const tinyJpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('wikipedia.org') || url.includes('commons.wikimedia.org')) {
      return Response.json({ query: { pages: [] } });
    }
    if (url.includes('api.unsplash.com/search/photos')) {
      return Response.json({ results: unsplashResults });
    }
    if (url.startsWith('https://images.unsplash.com/photo-')) {
      return new Response(tinyJpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    if (url.includes('api.typesafe.ai/v1/systemone')) {
      seenJevHeaders = init?.headers;
      seenJevBody = JSON.parse(String(init?.body || '{}'));
      return Response.json({
        answers: {
          ok_0: { type: 'noul', noul: 0.9 },
          score_0: { type: 'score', score: 2.8 },
          ok_1: { type: 'noul', noul: 0.2 },
          score_1: { type: 'score', score: 3.0 },
        },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const imgPick = await resolveCityCover('泉州', { unsplashAccessKey: 'u-key', amapWebServiceKey: '' }, {
    ...baseJev,
    jevEnableImages: true,
  });
  assert.equal(imgPick.imageUrl, 'https://images.unsplash.com/photo-sign?w=1080');
  assert.equal(seenJevHeaders['TypeSafe-Danger-Zone-Images'], 'true');
  assert.ok(seenJevBody.assets.img_0);
  assert.ok(seenJevBody.assets.img_1);

  // Silent fallback to default landscape candidate when Jev and thumbnail fetch fail
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes('wikipedia.org') || url.includes('commons.wikimedia.org')) {
      return Response.json({ query: { pages: [] } });
    }
    if (url.includes('api.unsplash.com/search/photos')) {
      return Response.json({ results: unsplashResults });
    }
    return new Response('boom', { status: 502 });
  };
  const fallbackPick = await resolveCityCover('泉州', { unsplashAccessKey: 'u-key', amapWebServiceKey: '' }, {
    ...baseJev,
    jevEnableImages: true,
  });
  assert.equal(fallbackPick.imageUrl, 'https://images.unsplash.com/photo-sign?w=1080');
});
