import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { Hono } from 'hono';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { PrismaClient } from '../server/generated/prisma/client.ts';
import { fake, resetFake } from './helpers/fakeServer.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeServerUrl = pathToFileURL(path.join(here, 'helpers', 'fakeServer.mjs')).href;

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

const { cityCoverRoutes } = await import('../server/routes/cityCover.ts');
const { configRoutes } = await import('../server/routes/config.ts');
const { stateRoutes } = await import('../server/routes/state.ts');
const {
  isAllowedCoverImageUrl,
  isValidScenicImage,
  normalizeCityName,
  WIKIMEDIA_USER_AGENT,
} = await import('../server/cityCover.ts');

function makeReq(method, url, body) {
  return {
    method,
    url,
    headers: { 'x-forwarded-for': '10.1.0.1' },
    socket: { remoteAddress: '127.0.0.1' },
    body,
  };
}

function makeRes() {
  const chunks = [];
  return {
    statusCode: 200,
    headers: {},
    body: '',
    rawChunks: chunks,
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
    },
    end(chunk) {
      if (chunk !== undefined) {
        if (Buffer.isBuffer(chunk)) {
          chunks.push(chunk);
          this.body += chunk.toString('utf8');
        } else {
          const text = String(chunk);
          chunks.push(Buffer.from(text));
          this.body += text;
        }
      }
    },
  };
}

async function call(routes, { method = 'GET', url, body, user = { id: 'user_1', role: 'member' } }) {
  const parsedUrl = new URL(url, 'http://127.0.0.1');
  const req = makeReq(method, url, body);
  const res = makeRes();
  const router = new Hono();
  for (const route of routes) {
    router.on(route.method, route.path, async (c) => {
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
  let json = null;
  if (
    res.headers['content-type']?.includes('application/json') &&
    res.body
  ) {
    json = JSON.parse(res.body);
  }
  return { handled: response.status === 204, res, json };
}

const admin = { id: 'admin_1', role: 'admin' };
const realFetch = globalThis.fetch;

beforeEach(() => resetFake());
afterEach(() => {
  globalThis.fetch = realFetch;
});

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

test('Wikipedia hit returns wikimedia cover with compliant User-Agent and skips Unsplash and AMap', async () => {
  fake.config.unsplashAccessKey = 'unsplash-key';
  fake.config.amapWebServiceKey = 'amap-key';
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

  const res = await call(cityCoverRoutes, { url: '/api/city-cover?cities=泉州市' });
  assert.equal(res.res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].ua, WIKIMEDIA_USER_AGENT);
  assert.equal(res.json.covers['泉州'].source, 'wikimedia');
  assert.match(res.json.covers['泉州'].imageUrl, /^\/api\/city-cover\/image\?city=%E6%B3%89%E5%B7%9E&v=\d+$/);
  assert.equal(fake.cityCoverCache.get('泉州').source, 'wikimedia');
});

test('SVG/map Wikipedia image falls through Commons to Unsplash using langlinks title', async () => {
  fake.config.unsplashAccessKey = 'unsplash-secret';
  fake.config.amapWebServiceKey = 'amap-key';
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

  const res = await call(cityCoverRoutes, { url: '/api/city-cover?cities=大理' });
  assert.equal(res.json.covers['大理'].source, 'unsplash');
  assert.equal(res.json.covers['大理'].creditName, 'Ada Zhang');
  assert.match(res.json.covers['大理'].creditUrl, /utm_source=tripmap/);
  assert.equal(seenUrls.some((u) => u.includes('restapi.amap.com')), false);
});

test('falls back to AMap POI (upgrading http to https) and negative caches when all providers fail', async () => {
  fake.config.amapWebServiceKey = 'amap-key';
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

  const amapRes = await call(cityCoverRoutes, { url: '/api/city-cover?cities=宏村' });
  assert.equal(amapRes.json.covers['宏村'].source, 'amap');
  assert.equal(amapRes.json.covers['宏村'].creditName, '宏村景区');
  assert.equal(
    fake.cityCoverCache.get('宏村').imageUrl,
    'https://store.is.autonavi.com/showpic/hongcun123'
  );

  // Negative cache test: all 3 providers return empty
  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return Response.json({ status: '1', pois: [], query: { pages: [] } });
  };
  const firstMiss = await call(cityCoverRoutes, { url: '/api/city-cover?cities=火星小镇' });
  assert.equal(firstMiss.json.covers['火星小镇'], null);
  assert.equal(fake.cityCoverCache.get('火星小镇').source, 'none');
  const callsAfterFirst = upstreamCalls;
  assert.ok(callsAfterFirst > 0);

  const secondMiss = await call(cityCoverRoutes, { url: '/api/city-cover?cities=火星小镇' });
  assert.equal(secondMiss.json.covers['火星小镇'], null);
  assert.equal(upstreamCalls, callsAfterFirst);
});

test('coalesces concurrent city lookups and respects 30-day positive TTL', async (t) => {
  let now = 1_000_000;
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
    call(cityCoverRoutes, { url: '/api/city-cover?cities=杭州' }),
    call(cityCoverRoutes, { url: '/api/city-cover?cities=杭州市' }),
  ]);
  assert.equal(wikiCalls, 1);
  assert.equal(r1.json.covers['杭州'].source, 'wikimedia');
  assert.equal(r2.json.covers['杭州'].source, 'wikimedia');

  // Within 30 days -> cache hit
  now += 30 * 24 * 60 * 60_000 - 1;
  await call(cityCoverRoutes, { url: '/api/city-cover?cities=杭州' });
  assert.equal(wikiCalls, 1);

  // Past 30 days -> refresh
  now += 1;
  await call(cityCoverRoutes, { url: '/api/city-cover?cities=杭州' });
  assert.equal(wikiCalls, 2);
});

test('image proxy sets cache headers, guards SSRF allowlist and rejects non-image payloads', async () => {
  fake.cityCoverCache.set('泉州', {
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

  const ok = await call(cityCoverRoutes, { url: '/api/city-cover/image?city=泉州' });
  assert.equal(ok.res.statusCode, 200);
  assert.equal(ok.res.headers['content-type'], 'image/jpeg');
  assert.equal(ok.res.headers['cache-control'], 'private, max-age=86400');
  assert.deepEqual(Buffer.concat(ok.res.rawChunks), fakeJpeg);

  // Disallowed host -> 404 without calling fetch
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response(fakeJpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
  };
  fake.cityCoverCache.set('坏城市', {
    city: '坏城市',
    imageUrl: 'http://127.0.0.1/internal.jpg',
    source: 'wikimedia',
    creditName: '',
    creditUrl: '',
    fetchedAt: 1000,
  });
  const blockedLocal = await call(cityCoverRoutes, { url: '/api/city-cover/image?city=坏城市' });
  assert.equal(blockedLocal.res.statusCode, 404);
  assert.equal(fetchCalled, false);

  fake.cityCoverCache.set('坏域名', {
    city: '坏域名',
    imageUrl: 'https://evil.example/a.jpg',
    source: 'unsplash',
    creditName: '',
    creditUrl: '',
    fetchedAt: 1000,
  });
  const blockedEvil = await call(cityCoverRoutes, { url: '/api/city-cover/image?city=坏域名' });
  assert.equal(blockedEvil.res.statusCode, 404);
  assert.equal(fetchCalled, false);

  // Non-image upstream content-type -> 502
  globalThis.fetch = async () =>
    new Response('<html>error</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  const badType = await call(cityCoverRoutes, { url: '/api/city-cover/image?city=泉州' });
  assert.equal(badType.res.statusCode, 502);
});

test('config and unsplash test routes enforce admin access and clear negative cache on key update', async () => {
  fake.config.unsplashAccessKey = 'unsplash-secret-key';
  fake.cityCoverCache.set('无图城', {
    city: '无图城',
    imageUrl: '',
    source: 'none',
    creditName: '',
    creditUrl: '',
    fetchedAt: Date.now(),
  });

  // Member sees unsplashConfigured but empty key
  const memberState = await call(stateRoutes, { url: '/api/state' });
  assert.equal(memberState.json.config.unsplashAccessKey, '');
  assert.equal(memberState.json.config.unsplashConfigured, true);

  // Member cannot save unsplashAccessKey or test it
  const memberSave = await call(configRoutes, {
    method: 'POST',
    url: '/api/config',
    body: { unsplashAccessKey: 'hijack' },
  });
  assert.equal(memberSave.res.statusCode, 403);

  const memberTest = await call(cityCoverRoutes, {
    url: '/api/city-cover/test-unsplash?key=abc',
  });
  assert.equal(memberTest.res.statusCode, 403);

  // Admin saves new key -> negative cache cleared
  const adminSave = await call(configRoutes, {
    method: 'POST',
    url: '/api/config',
    user: admin,
    body: { unsplashAccessKey: 'new-unsplash-key' },
  });
  assert.equal(adminSave.res.statusCode, 200);
  assert.equal(adminSave.json.config.unsplashAccessKey, 'new-unsplash-key');
  assert.equal(adminSave.json.config.unsplashConfigured, true);
  assert.equal(fake.cityCoverCache.has('无图城'), false);

  // Admin tests Unsplash key
  globalThis.fetch = async (input, init) => {
    assert.equal(init?.headers?.Authorization, 'Client-ID new-unsplash-key');
    return Response.json({ results: [] }, { status: 200 });
  };
  const adminTest = await call(cityCoverRoutes, {
    url: '/api/city-cover/test-unsplash',
    user: admin,
  });
  assert.equal(adminTest.res.statusCode, 200);
  assert.equal(adminTest.json.ok, true);
});

test('Prisma migration 0002_city_cover_cache applies cleanly and supports CityCoverCache persistence', async (t) => {
  const db = new PGlite();
  const readSql = (name) => readFileSync(`prisma/migrations/${name}/migration.sql`, 'utf8');
  await db.exec(readSql('0000_baseline'));
  await db.exec(readSql('0001_shared_limits_and_uploads'));
  await db.exec(readSql('0002_city_cover_cache'));

  // Verify schema.prisma matches migrated DB layout with no unexpected SQL errors
  const prisma = new PrismaClient({ adapter: new PrismaPGlite(db) });
  t.after(async () => {
    await prisma.$disconnect();
    await db.close();
  });

  await prisma.appConfig.create({
    data: { id: 'default', unsplashAccessKey: 'test-key' },
  });
  const cfg = await prisma.appConfig.findUnique({ where: { id: 'default' } });
  assert.equal(cfg.unsplashAccessKey, 'test-key');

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
  // Sanity check that schema.prisma generates valid SQL matching our tables
  const script = execFileSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'],
    { encoding: 'utf8' }
  );
  assert.match(script, /"CityCoverCache"/);
  assert.match(script, /"unsplashAccessKey"/);
});
