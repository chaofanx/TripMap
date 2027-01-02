import type { JevConfigSlice } from '@server/jev.ts';
import {
  normalizeCityName,
  resolveCityCover,
} from '@server/cityCover.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { cityCoverQuerySchema } from '@server/schemas.ts';
import {
  type CityCoverRecord,
  loadCityCoverCaches,
  loadStoredConfig,
  saveCityCoverCache,
} from '@server/storage.ts';

const POSITIVE_TTL_MS = 30 * 24 * 60 * 60_000;
const NEGATIVE_TTL_MS = 60 * 60_000;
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
  keys: { unsplashAccessKey: string; amapWebServiceKey: string },
  jev?: JevConfigSlice,
): Promise<CityCoverRecord> {
  const existing = pendingLookups.get(city);
  if (existing) return existing;

  const task = resolveCityCover(city, keys, jev)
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
  keys: { unsplashAccessKey: string; amapWebServiceKey: string },
  jev?: JevConfigSlice,
): Promise<CityCoverRecord[]> {
  const results: CityCoverRecord[] = [];
  let idx = 0;

  async function worker() {
    while (idx < cities.length) {
      const current = idx;
      idx += 1;
      const city = cities[current];
      results[current] = await lookupCityCoalesced(city, keys, jev);
    }
  }

  const workers = Array.from(
    { length: Math.min(LOOKUP_CONCURRENCY, cities.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(cityCoverQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;

    const uniqueCities = [
      ...new Set(
        parsed.data.cities
          .split(',')
          .map((raw) => normalizeCityName(raw))
          .filter(Boolean)
      ),
    ].slice(0, MAX_CITIES_PER_REQUEST);

    if (uniqueCities.length === 0) {
      return jsonResponse(200, { ok: true, covers: {} });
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
        unsplashAccessKey: cfg.unsplashAccessKey || '',
        amapWebServiceKey: cfg.amapWebServiceKey || '',
      };
      const jev: JevConfigSlice | undefined = cfg.jevApiKey
        ? {
            jevBaseUrl: cfg.jevBaseUrl,
            jevModel: cfg.jevModel,
            jevApiKey: cfg.jevApiKey,
            jevEnableImages: Boolean(cfg.jevEnableImages),
          }
        : undefined;
      const resolved = await resolveWithConcurrency(misses, keys, jev);
      for (const rec of resolved) {
        covers[rec.city] = toClientCover(rec);
      }
    }

    return jsonResponse(200, { ok: true, covers: { ...covers } });
  });
}
