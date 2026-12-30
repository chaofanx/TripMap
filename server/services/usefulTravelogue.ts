import { z } from 'zod';

// These helpers are used only by the server-side integration. Never place a
// link credential or an integration URL in TripPlan or a browser DTO.
export function resolveUsefulTravelogueApiUrl(
  raw = process.env.USEFUL_TRAVELOGUE_API_URL ?? '',
): string | null {
  try {
    const url = new URL(raw.trim());
    const local = process.env.NODE_ENV !== 'production' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) return null;
    const path = url.pathname.replace(/\/+$/, '');
    if (!path.endsWith('/api/v1')) return null;
    return url.origin + path;
  } catch {
    return null;
  }
}

export class TravelogueError extends Error {
  readonly status?: number;
  readonly revoked: boolean;

  constructor(message: string, status?: number, revoked = false) {
    super(message);
    this.status = status;
    this.revoked = revoked;
  }
}

export const pairCodeSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{22}$/);
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const identifierSchema = z.string().min(1).max(128);
const exactTimeSlot = /^([01]?\d|2[0-3])[:：]([0-5]\d)(?:\s*[-~～至–—]\s*(?:[01]?\d|2[0-3])[:：][0-5]\d)?$/;
const dateSchema = z.iso.date();

const mapperSource = z.object({
  id: identifierSchema,
  name: z.string().trim().min(1).max(128),
  places: z.array(z.object({
    id: z.string().min(1),
    name: z.string(),
    address: z.string().optional(),
    priority: z.enum(['confirmed', 'candidate']).default('confirmed'),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })),
  days: z.array(z.object({
    date: dateSchema,
    stops: z.array(z.object({
      id: identifierSchema,
      placeId: z.string().min(1),
      timeSlot: z.string().optional(),
    })),
  })).min(1),
});

function timeAndPeriod(raw: string | undefined) {
  const value = raw?.trim();
  const exact = value?.match(exactTimeSlot);
  if (exact) {
    const hour = Number(exact[1]);
    return {
      start_time: `${exact[1].padStart(2, '0')}:${exact[2]}`,
      period: hour < 12 ? '上午' : hour < 18 ? '下午' : '晚上',
    };
  }
  return {
    start_time: null,
    period: value === '上午' || value === '下午' || value === '晚上' ? value : '全天',
  };
}

export interface TravelogueStop {
  external_id: string;
  location: string;
  address: string;
  latitude: number;
  longitude: number;
  date: string;
  period: string;
  notes: string;
  start_time: string | null;
  sort_order: number;
}

export interface TravelogueItinerary {
  trip_id: string;
  trip_name: string;
  start_date: string;
  end_date: string;
  stops: TravelogueStop[];
}

export function buildTravelogueItinerary(trip: unknown): TravelogueItinerary {
  const parsed = mapperSource.safeParse(trip);
  if (!parsed.success) throw new TravelogueError('行程编号、名称、地图坐标或每日日期无效，请先检查行程（每天需填写实际日期）');
  const { id, name, places, days } = parsed.data;
  const sortedDates = days.map(d => d.date).sort();
  if (new Set(sortedDates).size !== sortedDates.length) {
    throw new TravelogueError('行程包含重复日期，请先检查日程');
  }
  const byPlace = new Map(places.map(p => [p.id, p]));
  if (byPlace.size !== places.length) throw new TravelogueError('地点编号重复，请先检查行程');
  const seen = new Set<string>();
  const stops: TravelogueStop[] = [];
  for (const day of days) {
    let order = 0;
    for (const stop of day.stops) {
      if (seen.has(stop.id)) throw new TravelogueError('停靠点编号重复，请先检查行程');
      seen.add(stop.id);
      const place = byPlace.get(stop.placeId);
      if (!place) throw new TravelogueError('日程包含不存在的地点，请先检查行程');
      // The candidate pool and candidate-marked stops are deliberately excluded.
      if (place.priority === 'candidate') continue;
      if (!place.name.trim() || place.name.length > 100 || (place.address?.length ?? 0) > 200) {
        throw new TravelogueError('日程地点名称或地址过长（最多 100、200 字），请先修改后同步');
      }
      stops.push({
        external_id: stop.id,
        location: place.name,
        address: place.address ?? '',
        // Both apps use GCJ-02 for mainland China.
        latitude: place.lat,
        longitude: place.lng,
        date: day.date,
        ...timeAndPeriod(stop.timeSlot),
        // Day/place/stop memos may contain private information: never transfer them.
        notes: '',
        sort_order: order++,
      });
      if (stops.length > 500) throw new TravelogueError('一次最多同步 500 个停靠点，请先精简行程');
    }
  }
  return {
    trip_id: id,
    trip_name: name,
    start_date: sortedDates[0],
    end_date: sortedDates[sortedDates.length - 1],
    stops,
  };
}

const linkResponseSchema = z.object({
  token: tokenSchema,
  book_id: z.number().int().positive().max(2147483647),
  book_title: z.string().min(1).max(128),
  start_date: dateSchema,
  end_date: dateSchema,
});

export type TravelogueLinkResponse = z.infer<typeof linkResponseSchema>;

const syncResponseSchema = z.object({
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  stale: z.number().int().nonnegative(),
});

export type TravelogueSyncResult = z.infer<typeof syncResponseSchema>;

const responseEnvelope = z.object({ code: z.number().int(), message: z.string(), data: z.unknown() });
const MAX_RESPONSE_BYTES = 64 * 1024;

function responseError(status?: number, revoked = false): TravelogueError {
  let message = '好用旅记服务暂时不可用，请稍后重试';
  if (status === 401) message = revoked
    ? '好用旅记关联已撤销，请重新绑定'
    : '授权码无效、已使用或已过期，请重新生成';
  else if (status === 403) message = '账本已锁定或没有操作权限，请在好用旅记中检查';
  else if (status === 409) message = '账本状态或日期范围不匹配，请在好用旅记中检查';
  else if (status === 400 || status === 422) message = '好用旅记拒绝了同步数据，请检查行程及账本日期范围';
  else if (status === 429) message = '操作过于频繁，请稍后再试';
  return new TravelogueError(message, status, revoked);
}

async function readSmallResponse(res: Response) {
  if (Number(res.headers.get('content-length')) > MAX_RESPONSE_BYTES || !res.body) {
    throw responseError();
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw responseError();
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

async function requestTravelogue<T>(
  baseUrl: string,
  path: '/link' | '/sync' | '/qr/start' | '/qr/status' | '/qr/cancel',
  method: 'POST' | 'DELETE',
  schema: z.ZodType<T>,
  body?: object,
  token?: string,
): Promise<T> {
  const configured = resolveUsefulTravelogueApiUrl(baseUrl);
  if (configured !== baseUrl || (token !== undefined && !tokenSchema.safeParse(token).success)) {
    throw new TravelogueError('好用旅记服务配置或授权凭证无效');
  }
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const res = await fetch(`${baseUrl}/integrations/tripmap${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    const envelope = responseEnvelope.safeParse(await readSmallResponse(res));
    if (!envelope.success) throw responseError();
    if (!res.ok || envelope.data.code !== 0) {
      const status = res.ok ? envelope.data.code : res.status;
      // Only a definitive rejection from the expected API invalidates a saved
      // link; a proxy/login page or a transient network failure must not.
      throw responseError(status, Boolean(token && status === 401 && envelope.data.code === 401));
    }
    const parsed = schema.safeParse(envelope.data.data);
    if (!parsed.success) throw responseError();
    return parsed.data;
  } catch (err) {
    if (err instanceof TravelogueError) throw err;
    // Do not echo/log upstream error bodies, URLs, authorization headers or codes.
    throw responseError();
  }
}

export async function pairTravelogue(
  baseUrl: string,
  body: Omit<TravelogueItinerary, 'stops'> & { code: string },
) {
  const payload = {
    code: pairCodeSchema.parse(body.code),
    trip_id: body.trip_id,
    trip_name: body.trip_name,
    start_date: body.start_date,
    end_date: body.end_date,
  };
  return requestTravelogue(baseUrl, '/link', 'POST', linkResponseSchema, payload);
}

export function syncTravelogue(
  baseUrl: string,
  token: string,
  body: Pick<TravelogueItinerary, 'trip_id' | 'trip_name' | 'stops'>,
) {
  return requestTravelogue(baseUrl, '/sync', 'POST', syncResponseSchema, {
    trip_id: body.trip_id,
    trip_name: body.trip_name,
    stops: body.stops,
  }, token);
}

export async function revokeTravelogue(baseUrl: string, token: string) {
  await requestTravelogue(baseUrl, '/link', 'DELETE', z.unknown(), undefined, token);
}

const qrStartResponseSchema = z.object({
  code: pairCodeSchema,
  poll_token: tokenSchema,
  expires_at: z.iso.datetime({ offset: true }),
});

const qrStatusResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending'), link: z.null() }),
  z.object({ status: z.literal('linked'), link: linkResponseSchema }),
  z.object({ status: z.literal('expired'), link: z.null() }),
  z.object({ status: z.literal('cancelled'), link: z.null() }),
]);

export async function startTravelogueQr(
  baseUrl: string,
  body: Omit<TravelogueItinerary, 'stops'>,
) {
  return requestTravelogue(baseUrl, '/qr/start', 'POST', qrStartResponseSchema, {
    trip_id: body.trip_id,
    trip_name: body.trip_name,
    start_date: body.start_date,
    end_date: body.end_date,
  });
}

export function getTravelogueQrStatus(baseUrl: string, pollToken: string) {
  if (!tokenSchema.safeParse(pollToken).success) {
    throw new TravelogueError('扫码关联凭证无效');
  }
  return requestTravelogue(baseUrl, '/qr/status', 'POST', qrStatusResponseSchema, {
    poll_token: pollToken,
  });
}

export function cancelTravelogueQr(baseUrl: string, pollToken: string) {
  if (!tokenSchema.safeParse(pollToken).success) {
    throw new TravelogueError('扫码关联凭证无效');
  }
  return requestTravelogue(baseUrl, '/qr/cancel', 'POST', z.object({ cancelled: z.boolean() }), {
    poll_token: pollToken,
  });
}
