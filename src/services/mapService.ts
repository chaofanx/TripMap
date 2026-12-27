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
} from '../utils/geo.ts';
import { api, binaryHeaders } from './http.ts';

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
  offline?: boolean;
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
      offline: result.offline,
      error: result.offline
        ? '网络异常，请检查网络后重试'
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
): Promise<{ ok: boolean; versions?: Record<string, number>; offline?: boolean; conflict?: boolean; error?: string; authRequired?: boolean }> {
  const result = await api.post<SaveStateResponse>('/api/state', payload);
  if (result.status === 401) {
    return { ok: false, authRequired: true, error: '访问会话已过期，请重新验证口令' };
  }
  const data = result.data;
  if (!result.ok || !data.ok || !data.versions) {
    return {
      ok: false,
      offline: result.offline,
      conflict: result.status === 409,
      error: result.offline
        ? '保存失败：网络异常'
        : data.error || data.message || '保存行程失败，请稍后重试',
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
        : data.error || data.message || '保存设置失败，请稍后重试'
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
  return uploadImage(file);
}

export async function uploadImageDataUrl(dataUrl: string): Promise<string> {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,/i.exec(dataUrl);
  if (!match) throw new Error('仅支持 PNG/JPG/WebP/GIF 图片');
  if (dataUrl.length > 6 * 1024 * 1024) throw new Error('图片过大，请压缩后重试');
  const bytes = Uint8Array.from(atob(dataUrl.slice(match[0].length)), c => c.charCodeAt(0));
  return uploadImage(new Blob([bytes], { type: match[1] }));
}

async function uploadImage(file: Blob): Promise<string> {
  if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) throw new Error('仅支持 PNG/JPG/WebP/GIF 图片');
  if (!file.size || file.size > 4 * 1024 * 1024) throw new Error('单张图片大小不能超过 4MB');
  const result = await api<UploadResponse>('/api/upload', { method: 'POST', headers: binaryHeaders(file.type), body: file });
  if (result.status === 401) {
    throw new Error('访问会话已过期，请重新验证口令');
  }
  const data = result.data;
  if (!result.ok || !data.ok || !data.url) {
    throw new Error(
      result.offline
        ? '上传图片失败：网络异常'
        : data.error || data.message || '上传图片失败，请稍后重试'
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
        ? '没搜到，可换个名称重试，或直接在地图上点选'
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
