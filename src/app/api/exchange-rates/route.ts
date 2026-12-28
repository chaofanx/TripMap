import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, withAuthRoute } from '@server/routeUtils.ts';
import { getExchangeRates } from '@server/services/exchange.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    const refresh = url.searchParams.get('refresh') === '1';
    const rates = await getExchangeRates(refresh);
    if (!rates) {
      return jsonResponse(502, { error: '获取汇率失败，请稍后重试' });
    }
    return jsonResponse(200, rates);
  });
}
