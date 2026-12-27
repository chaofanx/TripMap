import { api } from './http';

export interface CityCoverInfo {
  city: string;
  imageUrl: string;
  source: 'wikimedia' | 'unsplash' | 'amap';
  creditName?: string;
  creditUrl?: string;
}

interface CityCoverApiResponse {
  ok?: boolean;
  covers?: Record<string, CityCoverInfo | null>;
}

const coverCache = new Map<string, CityCoverInfo | null>();
const pendingResolvers = new Map<string, Array<(info: CityCoverInfo | null) => void>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
const MAX_BATCH_SIZE = 20;
const BATCH_DELAY_MS = 16;

export function normalizeCityClient(raw: string): string {
  let s = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!s) return '';
  if (s.length > 60) s = s.slice(0, 60).trim();
  if (/^trip[_-]/i.test(s)) return '';
  if (s.endsWith('特别行政区') && s.length > 5) {
    s = s.slice(0, -5);
  } else if (s.endsWith('市') && s.length >= 3) {
    s = s.slice(0, -1);
  }
  return s.trim();
}

export function getCachedCityCover(city: string): CityCoverInfo | null | undefined {
  const key = normalizeCityClient(city);
  if (!key) return null;
  if (!coverCache.has(key)) return undefined;
  return coverCache.get(key) ?? null;
}

export function clearCityCoverClientCache(): void {
  coverCache.clear();
}

async function flushCityCoverBatch(): Promise<void> {
  flushTimer = null;
  const allCities = Array.from(pendingResolvers.keys());
  if (allCities.length === 0) return;

  const chunks: string[][] = [];
  for (let i = 0; i < allCities.length; i += MAX_BATCH_SIZE) {
    chunks.push(allCities.slice(i, i + MAX_BATCH_SIZE));
  }

  for (const chunk of chunks) {
    const callbacksByCity = new Map<string, Array<(info: CityCoverInfo | null) => void>>();
    for (const city of chunk) {
      callbacksByCity.set(city, pendingResolvers.get(city) || []);
      pendingResolvers.delete(city);
    }

    const query = encodeURIComponent(chunk.join(','));
    const result = await api.get<CityCoverApiResponse>(`/api/city-cover?cities=${query}`);
    const covers = result.ok && result.data.ok ? result.data.covers : undefined;

    for (const city of chunk) {
      let resolved: CityCoverInfo | null = null;
      if (covers && Object.prototype.hasOwnProperty.call(covers, city)) {
        resolved = covers[city] ?? null;
        coverCache.set(city, resolved);
      }
      const cbs = callbacksByCity.get(city) || [];
      for (const cb of cbs) cb(resolved);
    }
  }
}

export function requestCityCover(city: string): Promise<CityCoverInfo | null> {
  const key = normalizeCityClient(city);
  if (!key) return Promise.resolve(null);
  if (coverCache.has(key)) {
    return Promise.resolve(coverCache.get(key) ?? null);
  }
  return new Promise<CityCoverInfo | null>((resolve) => {
    const existing = pendingResolvers.get(key);
    if (existing) {
      existing.push(resolve);
    } else {
      pendingResolvers.set(key, [resolve]);
    }
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        void flushCityCoverBatch();
      }, BATCH_DELAY_MS);
    }
  });
}

export async function testUnsplashAccessKey(
  key: string
): Promise<{ ok: boolean; message: string }> {
  const result = await api.get<{ ok?: boolean; message?: string; error?: string }>(
    `/api/city-cover/test-unsplash?key=${encodeURIComponent(key.trim())}`
  );
  if (result.offline) {
    return { ok: false, message: '网络异常，请检查网络连接后重试' };
  }
  return {
    ok: Boolean(result.ok && result.data.ok),
    message:
      result.data.message || result.data.error || '测试失败，请稍后重试',
  };
}
