import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { regeoQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(regeoQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;
    const { lng, lat } = parsed.data;

    const storedCfg = await loadStoredConfig();
    const queryKey = isAdmin ? url.searchParams.get('key')?.trim() : '';
    const wsKey = queryKey || storedCfg.amapWebServiceKey;
    if (wsKey) {
      const apiUrl = `https://restapi.amap.com/v3/geocode/regeo?key=${encodeURIComponent(
        wsKey
      )}&location=${lng.toFixed(6)},${lat.toFixed(6)}&extensions=base`;
      const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(6000) });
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
        const district = `${typeof comp.city === 'string' ? comp.city : comp.province || ''}${comp.district || ''}`;
        return jsonResponse(200, { ok: true, address: addr, district });
      }
    }
    return jsonResponse(200, {
      ok: true,
      address: `地图选点 (${lng.toFixed(4)}, ${lat.toFixed(4)})`,
      district: '',
    });
  });
}
