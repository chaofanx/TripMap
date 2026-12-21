import type { DayWeatherSummary } from '../../src/utils/scheduleGuard.js';
import { wgs84ToGcj02 } from '../../src/utils/geo.js';
import {
  amapRouteQuerySchema,
  amapSearchQuerySchema,
  amapTestQuerySchema,
  amapWeatherQuerySchema,
  regeoQuerySchema,
} from '../schemas.js';
import { loadStoredConfig } from '../storage.js';
import { parseOr400, queryObject, sendJson } from '../routeUtils.js';
import type { RouteDefinition } from './types.js';

function parseAmapPolyline(polyStr: string): [number, number][] {
  if (!polyStr) return [];
  const pts: [number, number][] = [];
  for (const pair of polyStr.split(';')) {
    const [lngS, latS] = pair.split(',');
    const lng = Number(lngS);
    const lat = Number(latS);
    if (!Number.isNaN(lng) && !Number.isNaN(lat)) {
      pts.push([lat, lng]);
    }
  }
  return pts;
}

function downsamplePolyline(pts: [number, number][], maxPoints = 180): [number, number][] {
  if (pts.length <= maxPoints) return pts;
  const step = (pts.length - 1) / (maxPoints - 1);
  const result: [number, number][] = [];
  for (let i = 0; i < maxPoints - 1; i++) {
    result.push(pts[Math.round(i * step)]);
  }
  result.push(pts[pts.length - 1]);
  return result;
}

async function resolveAmapKey(parsedUrl: URL, isAdmin: boolean): Promise<string> {
  const storedCfg = await loadStoredConfig();
  const queryKey = isAdmin ? parsedUrl.searchParams.get('key')?.trim() : '';
  return queryKey || storedCfg.amapWebServiceKey;
}

const adcodeCache = new Map<string, string>();
const weatherCache = new Map<string, { expiresAt: number; forecasts: DayWeatherSummary[] }>();

async function cityForecast(city: string, key: string) {
  let adcode = adcodeCache.get(city);
  if (!adcode) {
    const query = new URLSearchParams({ keywords: city, subdistrict: '0', key });
    const response = await fetch(`https://restapi.amap.com/v3/config/district?${query}`, {
      signal: AbortSignal.timeout(6000),
    });
    const data = await response.json() as { status: string; districts?: { adcode: string }[] };
    adcode = data.districts?.[0]?.adcode;
    if (!response.ok || data.status !== '1' || !adcode) return [];
    adcodeCache.set(city, adcode);
  }
  const cached = weatherCache.get(adcode);
  if (cached && cached.expiresAt > Date.now()) return cached.forecasts;

  const query = new URLSearchParams({ city: adcode, extensions: 'all', key });
  const response = await fetch(`https://restapi.amap.com/v3/weather/weatherInfo?${query}`, {
    signal: AbortSignal.timeout(6000),
  });
  const data = await response.json() as {
    status: string;
    forecasts?: { casts?: Record<string, string>[] }[];
  };
  const casts = data.forecasts?.[0]?.casts;
  if (!response.ok || data.status !== '1' || !casts?.length) return [];
  const forecasts = casts.map(cast => ({
    date: cast.date,
    dayWeather: cast.dayweather,
    nightWeather: cast.nightweather,
    dayTemp: cast.daytemp,
    nightTemp: cast.nighttemp,
  }));
  weatherCache.set(adcode, { forecasts, expiresAt: Date.now() + 30 * 60_000 });
  return forecasts;
}

export const amapRoutes: RouteDefinition[] = [
  {
    method: 'GET',
    path: '/api/amap/weather',
    handle: async ({ res, parsedUrl, isAdmin }) => {
      const query = parseOr400(res, amapWeatherQuerySchema, queryObject(parsedUrl));
      if (!query) return;
      const key = await resolveAmapKey(parsedUrl, isAdmin);
      if (!key) {
        sendJson(res, 200, { ok: true, weatherByDate: {}, forecastsByCity: {} });
        return;
      }
      const cities = [...new Set(query.cities.split(',').map(c => c.trim()).filter(Boolean))].slice(0, 5);
      const forecastsByCity: Record<string, DayWeatherSummary[]> = Object.create(null);
      await Promise.all(cities.map(async city => {
        const forecasts = await cityForecast(city, key).catch(() => []);
        if (forecasts.length) forecastsByCity[city] = forecasts;
      }));
      sendJson(res, 200, { ok: true, forecastsByCity });
    },
  },
  {
    // GET /api/amap/test (admin only)
    method: 'GET',
    path: '/api/amap/test',
    handle: async ({ res, parsedUrl, isAdmin }) => {
      if (!isAdmin) {
        sendJson(res, 403, { ok: false, error: '仅管理员可测试高德 API Key' });
        return;
      }
      const query = parseOr400(res, amapTestQuerySchema, queryObject(parsedUrl));
      if (!query) return;
      const wsKey = await resolveAmapKey(parsedUrl, isAdmin);
      if (!wsKey) {
        sendJson(res, 400, { ok: false, error: '请先输入高德 Web服务 Key' });
        return;
      }
      const url = `https://restapi.amap.com/v3/config/district?keywords=${encodeURIComponent(
        '泉州'
      )}&subdistrict=0&key=${encodeURIComponent(wsKey)}`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const data = (await resp.json()) as Record<string, unknown>;
      if (data.status === '1') {
        sendJson(res, 200, {
          ok: true,
          message: '高德 Web服务 Key 连接成功！可精确搜索全国小众店与规划路线',
        });
        return;
      }
      const infocode = String(data.infocode || '');
      let hint = `高德返回错误：${data.info || '未知错误'} (${infocode})`;
      if (infocode === '10009' || String(data.info).includes('PLAT_NOMATCH')) {
        hint =
          '检测到该 Key 是「Web端 (JS API)」平台类型！你有两个选择：① 在高德后台新建一个选择「Web服务」平台的 Key（最推荐，只需填上面一栏）；② 将此 Key 填入下方「Web端 JS API Key + 安全密钥」栏。';
      } else if (infocode === '10001') {
        hint = 'Key 无效或尚未生效，请检查是否复制完整（前后不要有多余空格）。';
      }
      sendJson(res, 200, { ok: false, infocode, info: data.info, hint });
    },
  },
  {
    // GET /api/amap/search
    method: 'GET',
    path: '/api/amap/search',
    handle: async ({ res, parsedUrl, isAdmin }) => {
      const query = parseOr400(res, amapSearchQuerySchema, queryObject(parsedUrl));
      if (!query) return;
      const keywords = query.keywords;
      const city = query.city;
      const citylimit = query.citylimit;
      if (!keywords) {
        sendJson(res, 200, { ok: true, items: [] });
        return;
      }
      const wsKey = await resolveAmapKey(parsedUrl, isAdmin);

      if (wsKey) {
        const amapUrl = new URL('https://restapi.amap.com/v3/place/text');
        amapUrl.searchParams.set('key', wsKey);
        amapUrl.searchParams.set('keywords', keywords);
        if (city) amapUrl.searchParams.set('city', city);
        amapUrl.searchParams.set('citylimit', citylimit ? 'true' : 'false');
        amapUrl.searchParams.set('offset', '15');
        amapUrl.searchParams.set('page', '1');
        amapUrl.searchParams.set('extensions', 'all');

        const resp = await fetch(amapUrl.toString(), { signal: AbortSignal.timeout(9000) });
        const data = (await resp.json()) as {
          status?: string;
          pois?: Array<Record<string, unknown>>;
        };

        if (data.status === '1' && Array.isArray(data.pois)) {
          const items = data.pois
            .map((poi) => {
              const loc = String(poi.location || '');
              const [lngS, latS] = loc.split(',');
              const lng = Number(lngS);
              const lat = Number(latS);
              if (Number.isNaN(lng) || Number.isNaN(lat)) return null;
              const bizExt = (poi.biz_ext || {}) as Record<string, unknown>;
              const rawCost = Number(bizExt.cost);
              return {
                id: String(poi.id || `${lng}_${lat}`),
                name: String(poi.name || keywords),
                address: typeof poi.address === 'string' ? poi.address : String(poi.adname || ''),
                district: `${poi.cityname || ''}${poi.adname || ''}`,
                city: String(poi.cityname || city),
                lng,
                lat,
                rawType: String(poi.type || ''),
                typecode: String(poi.typecode || ''),
                cost: !Number.isNaN(rawCost) && rawCost > 0 ? Math.round(rawCost) : undefined,
                source: 'amap',
              };
            })
            .filter(Boolean);
          sendJson(res, 200, { ok: true, source: 'amap', items });
          return;
        }
      }

      // Zero-key fallback: OpenStreetMap Nominatim (China) -> GCJ-02
      try {
        const q = city && !keywords.includes(city) ? `${city} ${keywords}` : keywords;
        const osmUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=cn&limit=10&accept-language=zh-CN&q=${encodeURIComponent(
          q
        )}`;
        const osmResp = await fetch(osmUrl, {
          headers: { 'User-Agent': 'TripMap-Itinerary-Planner/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        const osmData = (await osmResp.json()) as Array<Record<string, unknown>>;
        if (Array.isArray(osmData)) {
          const items = osmData
            .map((item) => {
              const wgsLng = Number(item.lon);
              const wgsLat = Number(item.lat);
              if (Number.isNaN(wgsLng) || Number.isNaN(wgsLat)) return null;
              const [lng, lat] = wgs84ToGcj02(wgsLng, wgsLat);
              const display = String(item.display_name || '');
              const shortName = String(item.name || display.split(',')[0] || keywords);
              return {
                id: `osm_${item.place_id}`,
                name: shortName,
                address: display.split(',').slice(0, 3).join(' · '),
                district: city,
                city,
                lng,
                lat,
                rawType: `${item.category || ''} ${item.type || ''}`,
                typecode: '',
                source: 'osm',
              };
            })
            .filter(Boolean);
          sendJson(res, 200, { ok: true, source: 'osm', items });
          return;
        }
      } catch {
        // Ignore OSM network timeout
      }

      sendJson(res, 200, {
        ok: true,
        source: 'none',
        items: [],
        notice: '未配置高德 Key 且开源搜索暂不可达，建议右上角配置免费高德 Key 或使用地图直接点击打点',
      });
    },
  },
  {
    // GET /api/amap/regeo
    method: 'GET',
    path: '/api/amap/regeo',
    handle: async ({ res, parsedUrl, isAdmin }) => {
      const query = parseOr400(res, regeoQuerySchema, queryObject(parsedUrl));
      if (!query) return;
      const lng = query.lng;
      const lat = query.lat;
      const wsKey = await resolveAmapKey(parsedUrl, isAdmin);
      if (wsKey) {
        const url = `https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(
          wsKey
        )}&location=${lng.toFixed(6)},${lat.toFixed(6)}&extensions=base`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
        const data = (await resp.json()) as {
          status?: string;
          regeocode?: {
            formatted_address?: string;
            addressComponent?: { city?: string | unknown[]; province?: string; district?: string };
          };
        };
        if (data.status === '1' && data.regeocode) {
          const addr = String(data.regeocode.formatted_address || '');
          const comp = data.regeocode.addressComponent || {};
          const district = `${typeof comp.city === 'string' ? comp.city : comp.province || ''}${
            comp.district || ''
          }`;
          sendJson(res, 200, { ok: true, address: addr, district });
          return;
        }
      }
      sendJson(res, 200, {
        ok: true,
        address: `地图选点 (${lng.toFixed(4)}, ${lat.toFixed(4)})`,
        district: '',
      });
    },
  },
  {
    // GET /api/amap/route
    method: 'GET',
    path: '/api/amap/route',
    handle: async ({ res, parsedUrl, isAdmin }) => {
      const query = parseOr400(res, amapRouteQuerySchema, queryObject(parsedUrl));
      if (!query) return;
      const mode = query.mode;
      const origin = query.origin;
      const destination = query.destination;
      const city = query.city;
      const wsKey = await resolveAmapKey(parsedUrl, isAdmin);

      if (!wsKey || !origin || !destination) {
        sendJson(res, 200, { ok: false, reason: 'no_key' });
        return;
      }

      if (mode === 'taxi') {
        const url = `https://restapi.amap.com/v3/direction/driving?key=${encodeURIComponent(
          wsKey
        )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
          destination
        )}&extensions=all&strategy=0`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await resp.json()) as {
          status?: string;
          route?: {
            taxi_cost?: string;
            paths?: Array<{
              distance?: string;
              duration?: string;
              steps?: Array<{ polyline?: string }>;
            }>;
          };
        };
        const firstPath = data.route?.paths?.[0];
        if (data.status === '1' && firstPath) {
          const poly: [number, number][] = [];
          for (const step of firstPath.steps || []) {
            poly.push(...parseAmapPolyline(step.polyline || ''));
          }
          const distanceMeters = Number(firstPath.distance) || 0;
          const durationMinutes = Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60));
          const taxiCost = Math.round(Number(data.route?.taxi_cost) || 0);
          sendJson(res, 200, {
            ok: true,
            distanceMeters,
            durationMinutes,
            estimatedTaxiCost: taxiCost > 0 ? taxiCost : undefined,
            autoSummary: taxiCost > 0 ? `高德驾车路线 · 预估打车约 ¥${taxiCost}` : '高德驾车实时路线',
            polyline: downsamplePolyline(poly),
          });
          return;
        }
      } else if (mode === 'walk') {
        const url = `https://restapi.amap.com/v3/direction/walking?key=${encodeURIComponent(
          wsKey
        )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await resp.json()) as {
          status?: string;
          route?: {
            paths?: Array<{
              distance?: string;
              duration?: string;
              steps?: Array<{ polyline?: string }>;
            }>;
          };
        };
        const firstPath = data.route?.paths?.[0];
        if (data.status === '1' && firstPath) {
          const poly: [number, number][] = [];
          for (const step of firstPath.steps || []) {
            poly.push(...parseAmapPolyline(step.polyline || ''));
          }
          sendJson(res, 200, {
            ok: true,
            distanceMeters: Number(firstPath.distance) || 0,
            durationMinutes: Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60)),
            autoSummary: '高德步行导航路线',
            polyline: downsamplePolyline(poly),
          });
          return;
        }
      } else if (mode === 'transit') {
        const url = `https://restapi.amap.com/v3/direction/transit/integrated?key=${encodeURIComponent(
          wsKey
        )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
          destination
        )}&city=${encodeURIComponent(city)}&strategy=0`;
        const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = (await resp.json()) as {
          status?: string;
          route?: {
            taxi_cost?: string;
            transits?: Array<{
              cost?: string;
              duration?: string;
              distance?: string;
              walking_distance?: string;
              segments?: Array<{
                walking?: { steps?: Array<{ polyline?: string }> };
                bus?: {
                  buslines?: Array<{
                    name?: string;
                    polyline?: string;
                  }>;
                };
                railway?: { name?: string };
              }>;
            }>;
          };
        };
        const firstTransit = data.route?.transits?.[0];
        if (data.status === '1' && firstTransit) {
          const poly: [number, number][] = [];
          const lineNames: string[] = [];
          for (const seg of firstTransit.segments || []) {
            for (const wStep of seg.walking?.steps || []) {
              poly.push(...parseAmapPolyline(wStep.polyline || ''));
            }
            const mainBus = seg.bus?.buslines?.[0];
            if (mainBus) {
              const cleanName = String(mainBus.name || '').replace(/\(.*?\)/g, '').trim();
              if (cleanName) lineNames.push(cleanName);
              poly.push(...parseAmapPolyline(mainBus.polyline || ''));
            }
            if (seg.railway?.name) {
              lineNames.push(seg.railway.name);
            }
          }
          const transitCost = Math.round(Number(firstTransit.cost) || 0);
          const walkM = Number(firstTransit.walking_distance) || 0;
          const summary =
            lineNames.length > 0
              ? `${lineNames.join(' → ')}${walkM > 0 ? `（含步行 ${walkM}m）` : ''}`
              : '同城公共交通方案';
          sendJson(res, 200, {
            ok: true,
            distanceMeters: Number(firstTransit.distance) || 0,
            durationMinutes: Math.max(1, Math.round((Number(firstTransit.duration) || 60) / 60)),
            cost: transitCost > 0 ? transitCost : undefined,
            estimatedTaxiCost: Math.round(Number(data.route?.taxi_cost) || 0) || undefined,
            autoSummary: summary,
            polyline: downsamplePolyline(poly),
          });
          return;
        }
      }

      sendJson(res, 200, { ok: false, reason: 'no_route' });
    },
  },
];
