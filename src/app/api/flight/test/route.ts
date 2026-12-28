import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { flightTestQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    if (!isAdmin) {
      return jsonResponse(403, { ok: false, message: '仅管理员可测试航班 API Key' });
    }
    const parsed = parseOrError(flightTestQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;
    const { provider } = parsed.data;
    const storedCfg = await loadStoredConfig();
    const testKey =
      parsed.data.key ||
      (provider === 'airlabs' ? storedCfg.airlabsApiKey : storedCfg.aviationstackKey);
    if (!testKey) {
      return jsonResponse(400, { ok: false, message: '请先填入航班 API Key' });
    }
    try {
      if (provider === 'airlabs') {
        const resp = await fetch(
          `https://airlabs.co/api/v9/schedules?flight_iata=MU5101&api_key=${encodeURIComponent(testKey)}`,
          { signal: AbortSignal.timeout(9000) }
        );
        const data = (await resp.json()) as { error?: { message?: string } };
        if (data.error) {
          return jsonResponse(200, { ok: false, message: `AirLabs 验证失败：${data.error.message || 'Key 无效'}` });
        }
        return jsonResponse(200, {
          ok: true,
          message: 'AirLabs 航班时刻 API 连接成功！现在输入航班号即可自动获取起降时间与航站楼',
        });
      }
      const resp = await fetch(
        `http://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(testKey)}&flight_iata=MU5101&limit=1`,
        { signal: AbortSignal.timeout(9000) }
      );
      const data = (await resp.json()) as { error?: { message?: string } };
      if (data.error) {
        return jsonResponse(200, { ok: false, message: `Aviationstack 验证失败：${data.error.message || 'Key 无效'}` });
      }
      return jsonResponse(200, { ok: true, message: 'Aviationstack 航班时刻 API 连接成功！' });
    } catch (e) {
      return jsonResponse(200, {
        ok: false,
        message: `请求航班接口超时或网络异常：${e instanceof Error ? e.message : '未知错误'}`,
      });
    }
  });
}
