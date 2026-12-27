import {
  isAllowedCoverImageUrl,
  normalizeCityName,
  resolveCityCover,
  WIKIMEDIA_USER_AGENT,
} from '../cityCover.js';
import { parseOr400, queryObject, sendJson } from '../routeUtils.js';
import {
  cityCoverImageQuerySchema,
  cityCoverQuerySchema,
  unsplashTestQuerySchema,
} from '../schemas.js';
import {
  type CityCoverRecord,
  loadCityCoverCache,
  loadCityCoverCaches,
  loadStoredConfig,
  saveCityCoverCache,
} from '../storage.js';
import type { RouteDefinition } from './types.js';

const POSITIVE_TTL_MS = 30 * 24 * 60 * 60_000;
const NEGATIVE_TTL_MS = 60 * 60_000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_CITIES_PER_REQUEST = 20;
const LOOKUP_CONCURRENCY = 3;

const pendingLookups = new Map<string, Promise<CityCoverRecord>>();

function isCacheFresh(record: CityCoverRecord, now: number): boolean {
  const ttl = record.source === 'none' ? NEGATIVE_TTL_MS : POSITIVE_TTL_MS;
  return now - record.fetchedAt < ttl;
}

function toClientCover(record: CityCoverRecord) {
  if (record.source === 'none' || !record.imageUrl) return null;
  return {
    city: record.city,
    imageUrl: `/api/city-cover/image?city=${encodeURIComponent(record.city)}&v=${record.fetchedAt}`,
    source: record.source,
    creditName: record.creditName,
    creditUrl: record.creditUrl,
  };
}

function lookupCityCoalesced(
  city: string,
  keys: { unsplashAccessKey: string; amapWebServiceKey: string }
): Promise<CityCoverRecord> {
  const existing = pendingLookups.get(city);
  if (existing) return existing;

  const task = resolveCityCover(city, keys)
    .then(async (record) => {
      await saveCityCoverCache(record).catch(() => {});
      return record;
    })
    .finally(() => {
      pendingLookups.delete(city);
    });

  pendingLookups.set(city, task);
  return task;
}

async function resolveWithConcurrency(
  cities: string[],
  keys: { unsplashAccessKey: string; amapWebServiceKey: string }
): Promise<CityCoverRecord[]> {
  const results: CityCoverRecord[] = [];
  let idx = 0;

  async function worker() {
    while (idx < cities.length) {
      const current = idx;
      idx += 1;
      const city = cities[current];
      results[current] = await lookupCityCoalesced(city, keys);
    }
  }

  const workers = Array.from(
    { length: Math.min(LOOKUP_CONCURRENCY, cities.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

export const cityCoverRoutes: RouteDefinition[] = [
  {
    method: 'GET',
    path: '/api/city-cover',
    handle: async ({ res, parsedUrl }) => {
      const query = parseOr400(res, cityCoverQuerySchema, queryObject(parsedUrl));
      if (!query) return;

      const uniqueCities = [
        ...new Set(
          query.cities
            .split(',')
            .map((raw) => normalizeCityName(raw))
            .filter(Boolean)
        ),
      ].slice(0, MAX_CITIES_PER_REQUEST);

      if (uniqueCities.length === 0) {
        sendJson(res, 200, { ok: true, covers: {} });
        return;
      }

      const now = Date.now();
      const cachedMap = await loadCityCoverCaches(uniqueCities);
      const covers: Record<string, ReturnType<typeof toClientCover>> = Object.create(null);
      const misses: string[] = [];

      for (const city of uniqueCities) {
        const cached = cachedMap.get(city);
        if (cached && isCacheFresh(cached, now)) {
          covers[city] = toClientCover(cached);
        } else {
          misses.push(city);
        }
      }

      if (misses.length > 0) {
        const cfg = await loadStoredConfig();
        const keys = {
          unsplashAccessKey:
            cfg.unsplashAccessKey || process.env.UNSPLASH_ACCESS_KEY || '',
          amapWebServiceKey: cfg.amapWebServiceKey || '',
        };
        const resolved = await resolveWithConcurrency(misses, keys);
        for (const rec of resolved) {
          covers[rec.city] = toClientCover(rec);
        }
      }

      sendJson(res, 200, { ok: true, covers });
    },
  },
  {
    method: 'GET',
    path: '/api/city-cover/image',
    handle: async ({ res, parsedUrl }) => {
      const query = parseOr400(res, cityCoverImageQuerySchema, queryObject(parsedUrl));
      if (!query) return;

      const city = normalizeCityName(query.city);
      if (!city) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }

      const rec = await loadCityCoverCache(city);
      if (!rec || !rec.imageUrl || !isAllowedCoverImageUrl(rec.imageUrl)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }

      try {
        const resp = await fetch(rec.imageUrl, {
          headers: { 'User-Agent': WIKIMEDIA_USER_AGENT },
          signal: AbortSignal.timeout(10_000),
        });
        if (!resp.ok) {
          res.statusCode = 502;
          res.end('Upstream image error');
          return;
        }
        if (resp.url && !isAllowedCoverImageUrl(resp.url)) {
          res.statusCode = 502;
          res.end('Upstream image error');
          return;
        }
        const contentType = resp.headers.get('content-type') || '';
        if (!/^image\/(jpeg|jpg|png|webp|avif)/i.test(contentType)) {
          res.statusCode = 502;
          res.end('Upstream image error');
          return;
        }
        const contentLength = Number(resp.headers.get('content-length') || '0');
        if (contentLength > MAX_IMAGE_BYTES) {
          res.statusCode = 502;
          res.end('Upstream image error');
          return;
        }
        const buffer = Buffer.from(await resp.arrayBuffer());
        if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
          res.statusCode = 502;
          res.end('Upstream image error');
          return;
        }

        res.statusCode = 200;
        res.setHeader('Content-Type', contentType.split(';')[0].trim());
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.end(buffer);
      } catch {
        res.statusCode = 502;
        res.end('Upstream image error');
      }
    },
  },
  {
    method: 'GET',
    path: '/api/city-cover/test-unsplash',
    handle: async ({ res, parsedUrl, isAdmin }) => {
      if (!isAdmin) {
        sendJson(res, 403, { ok: false, error: '仅管理员可测试 Unsplash API Key' });
        return;
      }
      const query = parseOr400(res, unsplashTestQuerySchema, queryObject(parsedUrl));
      if (!query) return;

      const storedCfg = await loadStoredConfig();
      const key =
        query.key ||
        storedCfg.unsplashAccessKey ||
        process.env.UNSPLASH_ACCESS_KEY ||
        '';
      if (!key) {
        sendJson(res, 400, { ok: false, error: '请先输入 Unsplash Access Key' });
        return;
      }

      try {
        const resp = await fetch(
          'https://api.unsplash.com/search/photos?query=hangzhou&per_page=1&orientation=landscape',
          {
            headers: {
              Authorization: `Client-ID ${key}`,
              'Accept-Version': 'v1',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (resp.status === 200) {
          sendJson(res, 200, {
            ok: true,
            message: 'Unsplash Access Key 连接成功！维基百科未命中时将自动回退到 Unsplash 风景图',
          });
          return;
        }
        if (resp.status === 401 || resp.status === 403) {
          sendJson(res, 200, {
            ok: false,
            message: 'Access Key 无效或权限不足，请检查是否复制完整（不要粘贴 Secret Key）',
          });
          return;
        }
        if (resp.status === 429) {
          sendJson(res, 200, {
            ok: false,
            message: '已触发 Unsplash 请求频率限制，请稍后再试',
          });
          return;
        }
        sendJson(res, 200, {
          ok: false,
          message: `Unsplash 返回状态码 ${resp.status}，请稍后重试`,
        });
      } catch {
        sendJson(res, 200, {
          ok: false,
          message: '连接 Unsplash 失败，请检查服务器网络环境',
        });
      }
    },
  },
];
