import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { amapRouteQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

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

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(amapRouteQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;
    const { mode, origin, destination, city } = parsed.data;

    const storedCfg = await loadStoredConfig();
    const queryKey = isAdmin ? url.searchParams.get('key')?.trim() : '';
    const wsKey = queryKey || storedCfg.amapWebServiceKey;
    if (!wsKey || !origin || !destination) {
      return jsonResponse(200, { ok: false, reason: 'no_key' });
    }

    if (mode === 'taxi') {
      const apiUrl = `https://restapi.amap.com/v3/direction/driving?key=${encodeURIComponent(
        wsKey
      )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
        destination
      )}&extensions=all&strategy=0`;
      const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(8000) });
      const data = (await resp.json()) as {
        status?: string;
        route?: {
          taxi_cost?: string;
          paths?: Array<{ distance?: string; duration?: string; steps?: Array<{ polyline?: string }> }>;
        };
      };
      const firstPath = data.route?.paths?.[0];
      if (data.status === '1' && firstPath) {
        const poly: [number, number][] = [];
        for (const step of firstPath.steps || []) {
          poly.push(...parseAmapPolyline(step.polyline || ''));
        }
        const taxiCost = Math.round(Number(data.route?.taxi_cost) || 0);
        return jsonResponse(200, {
          ok: true,
          distanceMeters: Number(firstPath.distance) || 0,
          durationMinutes: Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60)),
          estimatedTaxiCost: taxiCost > 0 ? taxiCost : undefined,
          autoSummary: taxiCost > 0 ? `高德驾车路线 · 预估打车约 ¥${taxiCost}` : '高德驾车实时路线',
          polyline: downsamplePolyline(poly),
        });
      }
    } else if (mode === 'walk') {
      const apiUrl = `https://restapi.amap.com/v3/direction/walking?key=${encodeURIComponent(
        wsKey
      )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`;
      const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(8000) });
      const data = (await resp.json()) as {
        status?: string;
        route?: {
          paths?: Array<{ distance?: string; duration?: string; steps?: Array<{ polyline?: string }> }>;
        };
      };
      const firstPath = data.route?.paths?.[0];
      if (data.status === '1' && firstPath) {
        const poly: [number, number][] = [];
        for (const step of firstPath.steps || []) {
          poly.push(...parseAmapPolyline(step.polyline || ''));
        }
        return jsonResponse(200, {
          ok: true,
          distanceMeters: Number(firstPath.distance) || 0,
          durationMinutes: Math.max(1, Math.round((Number(firstPath.duration) || 60) / 60)),
          autoSummary: '高德步行导航路线',
          polyline: downsamplePolyline(poly),
        });
      }
    } else if (mode === 'transit') {
      const apiUrl = `https://restapi.amap.com/v3/direction/transit/integrated?key=${encodeURIComponent(
        wsKey
      )}&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(
        destination
      )}&city=${encodeURIComponent(city)}&strategy=0`;
      const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(8000) });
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
              bus?: { buslines?: Array<{ name?: string; polyline?: string }> };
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
          if (seg.railway?.name) lineNames.push(seg.railway.name);
        }
        const transitCost = Math.round(Number(firstTransit.cost) || 0);
        const walkM = Number(firstTransit.walking_distance) || 0;
        const summary =
          lineNames.length > 0
            ? `${lineNames.join(' → ')}${walkM > 0 ? `（含步行 ${walkM}m）` : ''}`
            : '同城公共交通方案';
        return jsonResponse(200, {
          ok: true,
          distanceMeters: Number(firstTransit.distance) || 0,
          durationMinutes: Math.max(1, Math.round((Number(firstTransit.duration) || 60) / 60)),
          cost: transitCost > 0 ? transitCost : undefined,
          estimatedTaxiCost: Math.round(Number(data.route?.taxi_cost) || 0) || undefined,
          autoSummary: summary,
          polyline: downsamplePolyline(poly),
        });
      }
    }

    return jsonResponse(200, { ok: false, reason: 'no_route' });
  });
}
