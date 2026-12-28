import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { trainLookupQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

const TRAIN_CACHE_TTL_MS = 30 * 60 * 1000;
const trainLookupCache = new Map<
  string,
  { expiresAt: number; payload: Record<string, unknown> }
>();

function formatBeijingIsoDate(offsetDays = 0): string {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
  return now.toISOString().slice(0, 10);
}

function daysBetweenIso(a: string, b: string): number {
  const t1 = Date.parse(`${a}T00:00:00Z`);
  const t2 = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(t1) || Number.isNaN(t2)) return 999;
  return Math.round((t2 - t1) / 86400000);
}

function formatAmapRailTime(raw: unknown): string {
  const s = String(raw || '').trim();
  const colon = s.match(/^(\d{1,2}):(\d{2})$/);
  if (colon) return `${colon[1].padStart(2, '0')}:${colon[2]}`;
  const compact = s.match(/^(\d{2})(\d{2})$/);
  if (compact) return `${compact[1]}:${compact[2]}`;
  return '';
}

interface Normalized12306Result {
  trainNo: string;
  trainClassName: string;
  stops: Array<{
    stationName: string;
    arriveTime: string;
    startTime: string;
    arriveDayDiff: number;
    runningTime: string;
    stopoverTime: string;
  }>;
}

async function query12306TrainOnce(
  trainNo: string,
  isoDate: string
): Promise<{ result: Normalized12306Result | null; unreachable: boolean }> {
  const ymd = isoDate.replace(/-/g, '');
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  try {
    const searchResp = await fetch(
      `https://search.12306.cn/search/v1/train/search?keyword=${encodeURIComponent(
        trainNo
      )}&date=${encodeURIComponent(ymd)}`,
      {
        headers: { 'User-Agent': ua, Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!searchResp.ok) {
      return { result: null, unreachable: searchResp.status === 403 || searchResp.status >= 500 };
    }
    const searchData = (await searchResp.json()) as {
      status?: boolean;
      data?: Array<Record<string, unknown>>;
    };
    const list = Array.isArray(searchData.data) ? searchData.data : [];
    const exact = list.find((item) => {
      const code = String(item.station_train_code || '').toUpperCase();
      return code === trainNo || code.split('/').includes(trainNo);
    });
    const internalTrainNo = String(exact?.train_no || '');
    if (!internalTrainNo) {
      return { result: null, unreachable: false };
    }

    const infoResp = await fetch(
      `https://kyfw.12306.cn/otn/queryTrainInfo/query?leftTicketDTO.train_no=${encodeURIComponent(
        internalTrainNo
      )}&leftTicketDTO.train_date=${encodeURIComponent(isoDate)}&rand_code=`,
      {
        headers: {
          'User-Agent': ua,
          Accept: 'application/json',
          Referer: 'https://kyfw.12306.cn/otn/queryTrainInfo/init',
        },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!infoResp.ok) {
      return { result: null, unreachable: infoResp.status === 403 || infoResp.status >= 500 };
    }
    const infoData = (await infoResp.json()) as {
      data?: { data?: Array<Record<string, unknown>> };
    };
    const rawStops = Array.isArray(infoData.data?.data) ? infoData.data.data : [];
    if (rawStops.length < 2) {
      return { result: null, unreachable: false };
    }

    const stops = rawStops.map((row) => ({
      stationName: String(row.station_name || '').trim(),
      arriveTime: String(row.arrive_time || '----').trim(),
      startTime: String(row.start_time || '----').trim(),
      arriveDayDiff: Math.max(0, Number(row.arrive_day_diff) || 0),
      runningTime: String(row.running_time || '').trim(),
      stopoverTime: String(row.stopover_time || '').trim(),
    }));
    const trainClassName = String(rawStops[0]?.train_class_name || '').trim();
    return {
      result: {
        trainNo: String(exact?.station_train_code || trainNo).toUpperCase(),
        trainClassName,
        stops,
      },
      unreachable: false,
    };
  } catch {
    return { result: null, unreachable: true };
  }
}

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(trainLookupQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;
    const query = parsed.data;

    const rawTrainNo = query.trainNo
      .toUpperCase()
      .replace(/\s+/g, '')
      .replace(/次$/, '');
    if (!rawTrainNo) {
      return jsonResponse(400, { ok: false, reason: 'empty_train_no' });
    }

    const storedCfg = await loadStoredConfig();
    const queryKey = isAdmin ? url.searchParams.get('key')?.trim() : '';
    const wsKey = queryKey || storedCfg.amapWebServiceKey;

    const todayIso = formatBeijingIsoDate(0);
    const tomorrowIso = formatBeijingIsoDate(1);
    const reqDate = /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : tomorrowIso;
    const { depCity, arrCity, depLoc, arrLoc } = query;

    const cacheKey = `${rawTrainNo}_${reqDate}`;
    const cached = trainLookupCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return jsonResponse(200, cached.payload);
    }

    const diffFromToday = daysBetweenIso(todayIso, reqDate);
    let isReferenceSchedule = false;
    let queryDate = reqDate;
    if (diffFromToday > 14 || diffFromToday < -1) {
      queryDate = tomorrowIso;
      isReferenceSchedule = true;
    }

    let unreachable = false;
    const firstTry = await query12306TrainOnce(rawTrainNo, queryDate);
    unreachable = firstTry.unreachable;
    let found12306 = firstTry.result;

    if (!found12306 && !unreachable && !isReferenceSchedule && queryDate !== tomorrowIso) {
      const refTry = await query12306TrainOnce(rawTrainNo, tomorrowIso);
      unreachable = refTry.unreachable;
      if (refTry.result) {
        found12306 = refTry.result;
        isReferenceSchedule = true;
      }
    }

    if (found12306) {
      const payload = {
        ok: true,
        source: '12306',
        isReferenceSchedule,
        train: found12306,
      };
      if (trainLookupCache.size > 200) {
        const oldestKey = trainLookupCache.keys().next().value;
        if (oldestKey) trainLookupCache.delete(oldestKey);
      }
      trainLookupCache.set(cacheKey, {
        expiresAt: Date.now() + TRAIN_CACHE_TTL_MS,
        payload,
      });
      return jsonResponse(200, payload);
    }

    let amapHint: {
      depStation?: string;
      arrStation?: string;
      durationMinutes?: number;
      cost?: number;
      sampleTrainNo?: string;
    } | null = null;

    if (wsKey && depLoc && arrLoc && depCity && arrCity && depCity !== arrCity) {
      try {
        const amapUrl =
          `https://restapi.amap.com/v3/direction/transit/integrated?key=${encodeURIComponent(
            wsKey
          )}&origin=${encodeURIComponent(depLoc)}&destination=${encodeURIComponent(
            arrLoc
          )}&city=${encodeURIComponent(depCity)}&cityd=${encodeURIComponent(
            arrCity
          )}&strategy=0&extensions=all`;
        const amapResp = await fetch(amapUrl, { signal: AbortSignal.timeout(7000) });
        const amapData = (await amapResp.json()) as {
          status?: string;
          route?: {
            transits?: Array<{
              segments?: Array<{
                railway?: {
                  trip?: string;
                  type?: string;
                  time?: string;
                  departure_stop?: { name?: string; time?: string };
                  arrival_stop?: { name?: string; time?: string };
                  spaces?: Array<{ cost?: string }>;
                };
              }>;
            }>;
          };
        };

        if (amapData.status === '1' && Array.isArray(amapData.route?.transits)) {
          for (const transit of amapData.route.transits) {
            for (const seg of transit.segments || []) {
              const rail = seg.railway;
              if (!rail?.trip) continue;
              const tripCode = String(rail.trip).toUpperCase().trim();
              const depName = String(rail.departure_stop?.name || '').trim();
              const arrName = String(rail.arrival_stop?.name || '').trim();
              const depTime = formatAmapRailTime(rail.departure_stop?.time);
              const arrTime = formatAmapRailTime(rail.arrival_stop?.time);
              const durationMinutes = Math.max(10, Math.round((Number(rail.time) || 0) / 60));
              const spaceCosts = (rail.spaces || [])
                .map((sp) => Number(sp.cost))
                .filter((n) => !Number.isNaN(n) && n > 0);
              const minCost = spaceCosts.length > 0 ? Math.round(Math.min(...spaceCosts)) : undefined;

              if (!amapHint && depName && arrName && durationMinutes > 0) {
                amapHint = {
                  depStation: depName,
                  arrStation: arrName,
                  durationMinutes,
                  cost: minCost,
                  sampleTrainNo: tripCode,
                };
              }

              if (tripCode === rawTrainNo || tripCode.split('/').includes(rawTrainNo)) {
                return jsonResponse(200, {
                  ok: true,
                  source: 'amap_rail',
                  isReferenceSchedule: true,
                  train: {
                    trainNo: tripCode,
                    trainClassName: String(rail.type || ''),
                    depStation: depName,
                    arrStation: arrName,
                    depTime,
                    arrTime,
                    durationMinutes,
                    cost: minCost,
                  },
                });
              }
            }
          }
        }
      } catch {
        // ignore AMap fallback error
      }
    }

    return jsonResponse(200, {
      ok: false,
      reason: unreachable ? '12306_unreachable' : 'not_found',
      amapHint,
    });
  });
}
