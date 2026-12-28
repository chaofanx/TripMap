import { wgs84ToGcj02 } from '@/utils/geo.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { amapSearchQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(amapSearchQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;
    const { keywords, city, citylimit } = parsed.data;
    if (!keywords) {
      return jsonResponse(200, { ok: true, items: [] });
    }

    const storedCfg = await loadStoredConfig();
    const queryKey = isAdmin ? url.searchParams.get('key')?.trim() : '';
    const wsKey = queryKey || storedCfg.amapWebServiceKey;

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
        return jsonResponse(200, { ok: true, source: 'amap', items });
      }
    }

    try {
      const q = city && !keywords.includes(city) ? `${city} ${keywords}` : keywords;
      const osmUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=cn&limit=10&accept-language=zh-CN&q=${encodeURIComponent(q)}`;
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
        return jsonResponse(200, { ok: true, source: 'osm', items });
      }
    } catch {
      // Ignore OSM network timeout
    }

    return jsonResponse(200, {
      ok: true,
      source: 'none',
      items: [],
      notice: '没搜到，可换个名称重试，或直接在地图上点选',
    });
  });
}
