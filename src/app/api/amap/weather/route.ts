import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { amapWeatherQuerySchema } from '@server/schemas.ts';
import { getForecastsForCities } from '@server/services/weather.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(amapWeatherQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;

    const overrideKey = isAdmin ? url.searchParams.get('key')?.trim() : undefined;
    const cities = parsed.data.cities.split(',').map((c) => c.trim()).filter(Boolean);
    const forecastsByCity = await getForecastsForCities(cities, overrideKey);
    return jsonResponse(200, { ok: true, forecastsByCity });
  });
}
