import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { amapTestQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    if (!isAdmin) {
      return jsonResponse(403, { ok: false, error: '仅管理员可测试高德 API Key' });
    }
    const parsed = parseOrError(amapTestQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;

    const storedCfg = await loadStoredConfig();
    const wsKey = parsed.data.key || storedCfg.amapWebServiceKey;
    if (!wsKey) {
      return jsonResponse(400, { ok: false, error: '请先输入高德 Web服务 Key' });
    }
    const testUrl = `https://restapi.amap.com/v3/config/district?keywords=${encodeURIComponent(
      '泉州'
    )}&subdistrict=0&key=${encodeURIComponent(wsKey)}`;
    const resp = await fetch(testUrl, { signal: AbortSignal.timeout(8000) });
    const data = (await resp.json()) as Record<string, unknown>;
    if (data.status === '1') {
      return jsonResponse(200, {
        ok: true,
        message: '高德 Web服务 Key 连接成功！可精确搜索全国小众店与规划路线',
      });
    }
    const infocode = String(data.infocode || '');
    let hint = `高德返回错误：${data.info || '未知错误'} (${infocode})`;
    if (infocode === '10009' || String(data.info).includes('PLAT_NOMATCH')) {
      hint =
        '检测到该 Key 是「Web端 (JS API)」平台类型！你有两个选择：① 在高德后台新建一个选择「Web服务」平台的 Key（最推荐，只需填上面一栏）；② 将此 Key 填入下方「Web端 JS API Key + 安全密钥」栏。';
    } else if (infocode === '10001') {
      hint = 'Key 无效或尚未生效，请检查是否复制完整（前后不要有多余空格）。';
    }
    return jsonResponse(200, { ok: false, infocode, info: data.info, hint });
  });
}
