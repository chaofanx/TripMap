import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, withAuthRoute } from '@server/routeUtils.ts';
import { unsplashTestQuerySchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export async function GET(req: Request) {
  return withAuthRoute(req, async ({ req: request, url, isAdmin }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'external-api', 240, 60_000);
    if (limited) return limited;

    if (!isAdmin) {
      return jsonResponse(403, { ok: false, error: '仅管理员可测试 Unsplash API Key' });
    }
    const parsed = parseOrError(unsplashTestQuerySchema, Object.fromEntries(url.searchParams));
    if (!parsed.ok) return parsed.response;

    const storedCfg = await loadStoredConfig();
    const key = parsed.data.key || storedCfg.unsplashAccessKey || '';
    if (!key) {
      return jsonResponse(400, { ok: false, error: '请先输入 Unsplash Access Key' });
    }

    try {
      const resp = await fetch(
        'https://api.unsplash.com/search/photos?query=hangzhou&per_page=1&orientation=landscape',
        {
          headers: {
            Authorization: `Client-ID ${key}`,
            'Accept-Version': 'v1',
          },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (resp.status === 200) {
        return jsonResponse(200, {
          ok: true,
          message: 'Unsplash Access Key 连接成功！维基百科未命中时将自动回退到 Unsplash 风景图',
        });
      }
      if (resp.status === 401 || resp.status === 403) {
        return jsonResponse(200, {
          ok: false,
          message: 'Access Key 无效或权限不足，请检查是否复制完整（不要粘贴 Secret Key）',
        });
      }
      if (resp.status === 429) {
        return jsonResponse(200, { ok: false, message: '已触发 Unsplash 请求频率限制，请稍后再试' });
      }
      return jsonResponse(200, { ok: false, message: `Unsplash 返回状态码 ${resp.status}，请稍后重试` });
    } catch {
      return jsonResponse(200, { ok: false, message: '连接 Unsplash 失败，请检查服务器网络环境' });
    }
  });
}
