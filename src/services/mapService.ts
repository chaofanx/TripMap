import type { DayWeatherSummary } from '../utils/scheduleGuard';
import type {
  AmapConfig,
  PlaceCategory,
  RouteSegment,
  SearchPoiResult,
  TransportMode,
  TripPlan,
  TripRole,
} from '../types/trip';
import {
  CHINA_HOT_CITIES,
  estimateFallbackSegment,
  inferCategoryFromPoi,
} from '../utils/geo';
import { api } from './http';

declare global {
  interface Window {
    _AMapSecurityConfig?: { securityJsCode: string };
  }
}


export async function fetchTripWeather(cities: string[]): Promise<Record<string, DayWeatherSummary[]>> {
  const query = new URLSearchParams({ cities: cities.join(',') });
  const { ok, data } = await api.get<{ ok: boolean; forecastsByCity: Record<string, DayWeatherSummary[]> }>(
    `/api/amap/weather?${query}`
  );
  return ok && data.ok ? data.forecastsByCity ?? {} : {};
}

interface StateResponse {
  workspaceId?: string;
  savedTrips?: {
    versions: Record<string, number>;
    roles?: Record<string, TripRole>;
    sharedTripIds?: string[];
    trips: TripPlan[];
    activeTripId: string;
  } | null;
  config?: AmapConfig;
  error?: string;
  message?: string;
}

interface SaveStateResponse {
  ok?: boolean;
  versions?: Record<string, number>;
  error?: string;
  message?: string;
}

interface SaveConfigResponse {
  ok?: boolean;
  config: AmapConfig;
  error?: string;
  message?: string;
}

interface UploadResponse {
  ok?: boolean;
  url?: string;
  error?: string;
  message?: string;
}

interface PoiSearchResponse {
  ok?: boolean;
  source?: string;
  notice?: string;
  items?: Array<Record<string, unknown>>;
}

interface RegeoResponse {
  ok?: boolean;
  address?: string;
  district?: string;
}

interface RouteResponse {
  ok?: boolean;
  distanceMeters?: number;
  durationMinutes?: number;
  estimatedTaxiCost?: number;
  cost?: number;
  autoSummary?: string;
  polyline?: [number, number][];
}

const EMPTY_CONFIG: AmapConfig = {
  amapWebServiceKey: '',
  amapJsKey: '',
  amapSecurityCode: '',
};

export async function loadInitialState(expectedWorkspace?: string): Promise<{
  ok: boolean;
  authRequired?: boolean;
  error?: string;
  savedTrips: {
    versions: Record<string, number>;
    roles?: Record<string, TripRole>;
    sharedTripIds?: string[];
    trips: TripPlan[];
    activeTripId: string;
  } | null;
  config: AmapConfig;
}> {
  const result = await api.get<StateResponse>('/api/state', { cache: 'no-store' });
  if (result.status === 401) {
    return {
      ok: false,
      authRequired: true,
      savedTrips: null,
      config: { ...EMPTY_CONFIG },
    };
  }
  const data = result.data;
  if (!result.ok || (data.savedTrips !== null && !Array.isArray(data.savedTrips?.trips)) ||
    (expectedWorkspace && data.workspaceId !== expectedWorkspace)) {
    return {
      ok: false,
      error: result.offline
        ? '无法连接后端服务：网络异常，请重试'
        : data.error || data.message || '无法确认云端工作区，请检查登录状态后重试。',
      savedTrips: null,
      config: { ...EMPTY_CONFIG },
    };
  }
  return {
    ok: true,
    savedTrips: data.savedTrips || null,
    config: data.config || { ...EMPTY_CONFIG },
  };
}

export async function persistTripsState(
  payload: {
    changes: { trip: TripPlan; version: number | null; sortOrder: number }[];
    removed: { id: string; version: number }[];
    activeTripId: string;
  }
): Promise<{ ok: boolean; versions?: Record<string, number>; conflict?: boolean; error?: string; authRequired?: boolean }> {
  const result = await api.post<SaveStateResponse>('/api/state', payload);
  if (result.status === 401) {
    return { ok: false, authRequired: true, error: '访问会话已过期，请重新验证口令' };
  }
  const data = result.data;
  if (!result.ok || !data.ok || !data.versions) {
    return {
      ok: false,
      conflict: result.status === 409,
      error: result.offline
        ? '保存失败：网络异常'
        : data.error || data.message || `保存行程到数据库失败 (HTTP ${result.status})`,
    };
  }
  return { ok: true, versions: data.versions };
}

export async function saveAmapConfig(config: AmapConfig): Promise<AmapConfig> {
  const result = await api.post<SaveConfigResponse>('/api/config', config);
  if (result.status === 401) {
    throw new Error('访问会话已过期，请重新验证口令');
  }
  const data = result.data;
  if (!result.ok || data.ok === false) {
    throw new Error(
      result.offline
        ? '保存配置失败：网络异常'
        : data.error || data.message || `保存配置到数据库失败 (HTTP ${result.status})`
    );
  }
  return data.config;
}

export async function testAmapWebServiceKey(key: string): Promise<{
  ok: boolean;
  message?: string;
  hint?: string;
}> {
  const result = await api.get<{ ok: boolean; message?: string; hint?: string }>(
    `/api/amap/test?key=${encodeURIComponent(key.trim())}`
  );
  return result.offline ? { ok: false, message: '网络异常，请重试' } : result.data;
}

export async function uploadGuideImage(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  const result = await api.post<UploadResponse>('/api/upload', { dataUrl, filename: file.name });
  if (result.status === 401) {
    throw new Error('访问会话已过期，请重新验证口令');
  }
  const data = result.data;
  if (!result.ok || !data.ok || !data.url) {
    throw new Error(
      result.offline
        ? '上传图片失败：网络异常'
        : data.error || data.message || `上传图片到数据库失败 (HTTP ${result.status})`
    );
  }
  return data.url;
}

// The loader's runtime exposes reset(), but its bundled declarations omit it.
declare module '@amap/amap-jsapi-loader' {
  export function reset(): void;
}

let sdkConfig: { key: string; securityCode: string } | undefined;
let sdkQueue: Promise<unknown> = Promise.resolve();

async function ensureAmapJsSdk(key: string, securityCode: string) {
  if (!key) return null;
  // The SDK is a singleton. Never reset it while a previous key is still loading.
  const ready = sdkQueue.then(async () => {
    const { default: loader } = await import('@amap/amap-jsapi-loader');
    if (sdkConfig && (sdkConfig.key !== key || sdkConfig.securityCode !== securityCode)) {
      loader.reset();
    }
    sdkConfig = { key, securityCode };
    window._AMapSecurityConfig = { securityJsCode: securityCode };
    try {
      return await loader.load({
        key,
        version: '2.0',
        plugins: ['AMap.PlaceSearch', 'AMap.Geocoder'],
      });
    } catch {
      loader.reset();
      return null;
    }
  }).catch(() => null);
  sdkQueue = ready;
  return ready;
}

export async function searchPois(
  keywords: string,
  city: string,
  config: AmapConfig,
  citylimit = false
): Promise<{
  items: SearchPoiResult[];
  source: string;
  notice?: string;
}> {
  const q = keywords.trim();
  if (!q) return { items: [], source: 'empty' };

  // 1. If WebService Key is configured (or try server proxy which also handles OSM fallback)
  if (config.amapWebServiceKey || config.amapWebServiceConfigured || !config.amapJsKey) {
    const result = await api.get<PoiSearchResponse>(
      `/api/amap/search?keywords=${encodeURIComponent(q)}&city=${encodeURIComponent(
        city
      )}&citylimit=${citylimit ? 'true' : 'false'}`
    );
    if (result.ok) {
      const data = result.data;
      if (Array.isArray(data.items) && data.items.length > 0) {
        const mapped: SearchPoiResult[] = data.items.map((raw) => ({
          id: String(raw.id),
          name: String(raw.name),
          address: String(raw.address || ''),
          district: String(raw.district || ''),
          city: String(raw.city || city),
          lng: Number(raw.lng),
          lat: Number(raw.lat),
          category: inferCategoryFromPoi(
            String(raw.name || ''),
            String(raw.rawType || ''),
            String(raw.typecode || '')
          ),
          rawType: String(raw.rawType || ''),
          cost: raw.cost ? Number(raw.cost) : undefined,
          source: raw.source === 'amap' ? 'amap' : 'osm',
        }));
        return { items: mapped, source: data.source || 'amap', notice: data.notice };
      }
    }
  }

  // 2. If user filled Web端 JS API Key + Security Code
  if (config.amapJsKey) {
    const AMap = await ensureAmapJsSdk(config.amapJsKey, config.amapSecurityCode);
    if (AMap?.PlaceSearch) {
      const jsResults = await new Promise<SearchPoiResult[]>((resolve) => {
        const ps = new AMap.PlaceSearch({
          city: city || '全国',
          citylimit,
          pageSize: 15,
          pageIndex: 1,
          extensions: 'all',
        });
        ps.search(q, (status: string, result: { poiList?: { pois?: Array<Record<string, unknown> & {
          location?: { lng?: number; lat?: number; getLng?: () => number; getLat?: () => number };
        }> } }) => {
          if (status === 'complete' && result?.poiList?.pois) {
            const list = result.poiList.pois
              .map((poi) => {
                const lng = poi.location?.lng ?? poi.location?.getLng?.();
                const lat = poi.location?.lat ?? poi.location?.getLat?.();
                if (typeof lng !== 'number' || typeof lat !== 'number') return null;
                return {
                  id: String(poi.id),
                  name: String(poi.name),
                  address: String(poi.address || ''),
                  district: `${poi.cityname || ''}${poi.adname || ''}`,
                  city: String(poi.cityname || city),
                  lng,
                  lat,
                  category: inferCategoryFromPoi(
                    String(poi.name || ''),
                    String(poi.type || ''),
                    String(poi.typecode || '')
                  ),
                  rawType: String(poi.type || ''),
                  source: 'amap_js' as const,
                };
              })
              .filter(poi => poi !== null);
            resolve(list);
          } else {
            resolve([]);
          }
        });
      });
      if (jsResults.length > 0) {
        return { items: jsResults, source: 'amap_js' };
      }
    }
  }

  // 3. Built-in hot city fallback if searching city names offline
  const cityMatches = CHINA_HOT_CITIES.filter(
    (c) => c.name.includes(q) || q.includes(c.name)
  ).map((c) => ({
    id: `city_${c.name}`,
    name: `${c.name}市中心`,
    address: c.tag,
    district: c.name,
    city: c.name,
    lng: c.lng,
    lat: c.lat,
    category: 'spot' as PlaceCategory,
    source: 'preset' as const,
  }));

  return {
    items: cityMatches,
    source: 'fallback',
    notice:
      cityMatches.length === 0
        ? '未搜到匹配结果。建议点击右上角「高德 Key」填入免费密钥以精准搜索小红书小众店，或直接在地图上点击落点！'
        : undefined,
  };
}

/**
 * Search POIs across 1 to 5 destination cities simultaneously,
 * interleaving & prioritizing results belonging to the selected cities.
 */
export async function searchPoisAcrossCities(
  keywords: string,
  cities: string[],
  config: AmapConfig,
  citylimit = false
): Promise<{
  items: SearchPoiResult[];
  source: string;
  notice?: string;
}> {
  const cleanCities = cities.map((c) => c.trim()).filter(Boolean).slice(0, 5);
  if (cleanCities.length <= 1) {
    return searchPois(keywords, cleanCities[0] || '', config, citylimit);
  }

  const q = keywords.trim();
  if (!q) return { items: [], source: 'empty' };

  // Check if keyword explicitly mentions one of the selected cities
  const explicitCity = cleanCities.find((c) => q.includes(c));
  if (explicitCity) {
    return searchPois(q, explicitCity, config, citylimit);
  }

  // Query each selected city in parallel
  const batchResults = await Promise.all(
    cleanCities.map((c) => searchPois(q, c, config, citylimit))
  );

  // Interleave results fairly across cities while deduplicating
  const merged: SearchPoiResult[] = [];
  const seenIds = new Set<string>();
  const maxLen = Math.max(0, ...batchResults.map((r) => r.items.length));

  for (let idx = 0; idx < maxLen; idx++) {
    for (let cIdx = 0; cIdx < batchResults.length; cIdx++) {
      const item = batchResults[cIdx].items[idx];
      if (!item) continue;
      const dedupKey = `${item.id}_${item.lng.toFixed(4)}_${item.lat.toFixed(4)}`;
      if (seenIds.has(dedupKey)) continue;
      seenIds.add(dedupKey);
      merged.push(item);
    }
  }

  // Prioritize POIs whose city/district actually matches one of the selected cities
  merged.sort((a, b) => {
    const aIn = cleanCities.some(
      (c) => a.city.includes(c) || a.district.includes(c) || a.name.includes(c)
    )
      ? 1
      : 0;
    const bIn = cleanCities.some(
      (c) => b.city.includes(c) || b.district.includes(c) || b.name.includes(c)
    )
      ? 1
      : 0;
    return bIn - aIn;
  });

  const primarySource = batchResults.find((r) => r.items.length > 0)?.source || 'fallback';
  const notice =
    merged.length === 0
      ? batchResults.find((r) => r.notice)?.notice
      : undefined;

  return {
    items: merged.slice(0, 20),
    source: primarySource,
    notice,
  };
}

export async function reverseGeocode(
  lng: number,
  lat: number,
  config: AmapConfig
): Promise<{ address: string; district: string }> {
  const result = await api.get<RegeoResponse>(`/api/amap/regeo?lng=${lng}&lat=${lat}`);
  if (result.ok && result.data.ok && result.data.address) {
    return { address: result.data.address, district: result.data.district || '' };
  }

  if (config.amapJsKey) {
    const AMap = await ensureAmapJsSdk(config.amapJsKey, config.amapSecurityCode);
    if (AMap?.Geocoder) {
      const res = await new Promise<{ address: string; district: string } | null>((resolve) => {
        const geocoder = new AMap.Geocoder();
        geocoder.getAddress([lng, lat], (status: string, result: {
          regeocode?: { formattedAddress?: string; addressComponent?: { district?: string } };
        }) => {
          if (status === 'complete' && result?.regeocode) {
            resolve({
              address: String(result.regeocode.formattedAddress || ''),
              district: String(result.regeocode.addressComponent?.district || ''),
            });
          } else {
            resolve(null);
          }
        });
      });
      if (res) return res;
    }
  }

  return {
    address: `地图自定义选点 (${lng.toFixed(4)}, ${lat.toFixed(4)})`,
    district: '',
  };
}

export async function computeRouteSegment(
  p1: { lng: number; lat: number },
  p2: { lng: number; lat: number },
  mode: TransportMode,
  city: string,
  config: AmapConfig,
  prevSegment?: Partial<RouteSegment>
): Promise<RouteSegment> {
  const fallback = estimateFallbackSegment(p1.lng, p1.lat, p2.lng, p2.lat, mode);
  const provenance = {
    modeUserSet: prevSegment?.modeUserSet,
    costUserSet: prevSegment?.costUserSet ?? Boolean(prevSegment?.cost),
    aiPlanned: prevSegment?.aiPlanned,
  };

  // Train and Flight always use curved arc + fallback/manual time
  if (mode === 'train' || mode === 'flight') {
    return {
      mode,
      ...provenance,
      distanceMeters: fallback.distanceMeters,
      durationMinutes: prevSegment?.customDuration
        ? prevSegment.durationMinutes || fallback.durationMinutes
        : fallback.durationMinutes,
      customDuration: prevSegment?.customDuration,
      cost: prevSegment?.cost || 0,
      transportNote: prevSegment?.transportNote || '',
      autoSummary: fallback.autoSummary,
      isRealRoute: false,
    };
  }

  // Try AMap WebService route
  if (config.amapWebServiceKey || config.amapWebServiceConfigured) {
    const origin = `${p1.lng.toFixed(6)},${p1.lat.toFixed(6)}`;
    const destination = `${p2.lng.toFixed(6)},${p2.lat.toFixed(6)}`;
    const result = await api.get<RouteResponse>(
      `/api/amap/route?mode=${mode}&origin=${encodeURIComponent(
        origin
      )}&destination=${encodeURIComponent(destination)}&city=${encodeURIComponent(city)}`
    );
    if (result.ok && result.data.ok) {
      const data = result.data;
      const nextCost =
        prevSegment?.costUserSet || (prevSegment?.cost && prevSegment.cost > 0)
          ? prevSegment.cost ?? 0
          : mode === 'taxi' && data.estimatedTaxiCost
          ? data.estimatedTaxiCost
          : data.cost || 0;
      return {
        mode,
        ...provenance,
        distanceMeters: data.distanceMeters || fallback.distanceMeters,
        durationMinutes: prevSegment?.customDuration
          ? prevSegment.durationMinutes || data.durationMinutes || fallback.durationMinutes
          : data.durationMinutes || fallback.durationMinutes,
        customDuration: prevSegment?.customDuration,
        cost: nextCost,
        estimatedTaxiCost: data.estimatedTaxiCost,
        transportNote: prevSegment?.transportNote || '',
        autoSummary: data.autoSummary || fallback.autoSummary,
        polyline: Array.isArray(data.polyline) && data.polyline.length > 1 ? data.polyline : undefined,
        isRealRoute: Boolean(data.durationMinutes && data.distanceMeters),
      };
    }
  }

  return {
    mode,
    ...provenance,
    distanceMeters: fallback.distanceMeters,
    durationMinutes: prevSegment?.customDuration
      ? prevSegment.durationMinutes || fallback.durationMinutes
      : fallback.durationMinutes,
    customDuration: prevSegment?.customDuration,
    cost:
      prevSegment?.costUserSet || (prevSegment?.cost !== undefined && prevSegment.cost > 0)
        ? prevSegment.cost ?? 0
        : mode === 'taxi'
        ? fallback.estimatedTaxiCost || 0
        : 0,
    estimatedTaxiCost: fallback.estimatedTaxiCost,
    transportNote: prevSegment?.transportNote || '',
    autoSummary: fallback.autoSummary,
    isRealRoute: false,
  };
}

export interface ExtractedCandidateItem {
  name: string;
  hintNote: string;
  suggestedCategory: PlaceCategory;
  preferredCity?: string;
}

/**
 * Smart parser for Xiaohongshu guide text or multi-line place lists.
 * Extracts clean place names + optional parenthetical tips + city context!
 */
export function extractPlaceNamesFromGuideText(
  rawText: string,
  tripCities: string[] = []
): ExtractedCandidateItem[] {
  if (!rawText.trim()) return [];

  // Remove URLs and Xiaohongshu #话题[话题]# tags
  const cleaned = rawText
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/#[^#\n]+\[话题\]#/g, ' ')
    .replace(/#[^\s#]{1,18}/g, ' ');

  const results: ExtractedCandidateItem[] = [];
  const seen = new Set<string>();
  let activeCityContext: string | undefined =
    tripCities.length === 1 ? tripCities[0] : undefined;

  const ignorePatterns = [
    /^(day\s*\d+|d\d+|第[一二三四五六七八九十\d]+[天站日])$/i,
    /^(上午|中午|下午|傍晚|晚上|夜里|全天|早上|清晨|次日|返程|出发|抵达)$/,
    /^(住宿推荐|酒店推荐|必吃美食|美食推荐|景点推荐|出片机位|拍照机位|避坑指南|注意事项|交通攻略|路线安排|行程安排|参考路线|不绕路|特种兵|懒人版|保姆级|攻略|总结|必去|备选)$/,
    /^(打车|步行|地铁|公交|高铁|飞机|自驾|骑行|电动车|小白车)/,
    /^\d+(\.\d+)?(km|公里|米|分钟|小时|h|min|元|块|天|晚)$/i,
  ];

  const lines = cleaned.split(/\r?\n/);

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line) continue;

    // Detect if line switches city context e.g. "Day2 汕头：" or "【潮州篇】"
    for (const c of tripCities) {
      if (c && line.includes(c)) {
        activeCityContext = c;
        break;
      }
    }

    // Detect line-level category context
    let lineCategoryHint: PlaceCategory | null = null;
    if (/🏨|住宿|酒店|民宿|住：|住:/.test(line)) lineCategoryHint = 'hotel';
    else if (/🍜|🍲|☕|美食|必吃|餐厅|小吃|咖啡/.test(line)) lineCategoryHint = 'food';
    else if (/📸|📷|机位|拍照|出片/.test(line)) lineCategoryHint = 'photo';
    else if (/✈️|🚄|机场|高铁站|火车站/.test(line)) lineCategoryHint = 'transport_hub';

    // Strip common prefixes like "Day1 潮州：", "1.", "📍", "必吃美食："
    line = line
      .replace(
        /^(?:(?:\p{Extended_Pictographic}\uFE0F?|[•·\-*])+|\d+[.、)）]|[①②③④⑤⑥⑦⑧⑨⑩])\s*/gu,
        ''
      )
      .replace(
        /^(?:Day\s*\d+|D\d+|第[一二三四五六七八九十\d]+天|上午|中午|下午|傍晚|晚上|路线\d*|住宿(?:推荐)?|酒店(?:推荐)?|必吃(?:美食)?|美食(?:推荐)?|拍照(?:机位)?|出片(?:机位)?|景点(?:推荐)?)[^:：]{0,8}[:：]\s*/i,
        ''
      )
      .trim();

    if (!line) continue;

    // Split by arrows,顿号, commas, slashes, "或者", semicolons, numbered bullets inline
    const segments = line.split(
      /\s*(?:->|—>|→|➡|➡️|➜|~>|—|、|，|,|；|;|\||\/|\s+或者\s+|\s+或\s+|\s+\d+[.、)）]\s*|\s+[📍🏨🍜📸👉]\s*)\s*/u
    );

    for (let seg of segments) {
      seg = seg.trim();
      if (!seg) continue;

      // Extract parenthetical note e.g. "象峰巷（拍东塔绝美）"
      let hintNote = '';
      const parenMatch = seg.match(/^(.+?)[（(]([^）)]{1,40})[)）]$/);
      if (parenMatch) {
        seg = parenMatch[1].trim();
        hintNote = parenMatch[2].trim();
      }

      // Extract bracketed title if wrapped like 【开元寺】
      const bracketMatch = seg.match(/^[【「《](.+?)[】」》](.*)$/);
      if (bracketMatch) {
        seg = bracketMatch[1].trim();
        if (bracketMatch[2]?.trim() && !hintNote) {
          hintNote = bracketMatch[2].trim().replace(/^[:：\-—\s]+/, '');
        }
      }

      // Clean leading/trailing emojis or bullets
      seg = seg
        .replace(/^(?:\p{Extended_Pictographic}\uFE0F?|[•·\-*\d.、①②③④⑤⑥⑦⑧⑨⑩\s])+/u, '')
        .replace(/(?:\p{Extended_Pictographic}\uFE0F?|[！!。~～])+$/u, '')
        .trim();

      if (seg.length < 2 || seg.length > 20) continue;
      // Skip bare city name itself (e.g., "潮州", "汕头市")
      if (tripCities.some((c) => seg === c || seg === `${c}市` || seg === `${c}篇`)) {
        activeCityContext = tripCities.find((c) => seg.startsWith(c)) || activeCityContext;
        continue;
      }
      if (/[因为所以如果但是虽然建议大家一定记得不要千万真的超级非常可以]/.test(seg) && seg.length > 7) {
        continue;
      }
      if (ignorePatterns.some((re) => re.test(seg))) continue;

      const itemCity =
        tripCities.find((c) => seg.includes(c)) || activeCityContext;
      const normKey = `${itemCity || ''}_${seg.toLowerCase()}`;
      if (seen.has(normKey)) continue;
      seen.add(normKey);

      const cat = lineCategoryHint || inferCategoryFromPoi(seg);
      results.push({
        name: seg,
        hintNote,
        suggestedCategory: cat,
        preferredCity: itemCity,
      });
    }
  }

  return results;
}
