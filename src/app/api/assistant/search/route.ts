import { z } from 'zod';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, readRequestJson, withAuthRoute } from '@server/routeUtils.ts';
import { webSearchSchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

const reference = z.object({
  title: z.string().trim().min(1),
  url: z.httpUrl(),
  snippet: z.string().nullish(),
  date: z.string().nullish(),
});

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request }) => {
    const parsed = parseOrError(webSearchSchema, await readRequestJson(request, 2048));
    if (!parsed.ok) return parsed.response;
    const limited = await enforceRateLimitResponse(request.headers, 'assistant-search', 15, 60_000);
    if (limited) return limited;
    const { qianfanApiKey } = await loadStoredConfig();
    if (!qianfanApiKey) return jsonResponse(503, { message: '请管理员在服务配置的 LLM 模型中开启百度千帆搜索' });

    try {
      const response = await fetch('https://qianfan.baidubce.com/v2/ai_search/web_search', {
        method: 'POST',
        headers: { Authorization: `Bearer ${qianfanApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: parsed.data.query }],
          search_source: 'baidu_search_v2',
          edition: 'standard',
          resource_type_filter: [{ type: 'web', top_k: 5 }],
        }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]),
        redirect: 'error',
        cache: 'no-store',
      });
      if (response.status === 429) return jsonResponse(429, { message: '千帆搜索额度不足或请求频繁，请稍后再试' });
      if (response.status === 401 || response.status === 403) {
        return jsonResponse(502, { message: '请管理员检查千帆搜索密钥和服务权限' });
      }
      const body = response.ok ? await response.json() : null;
      if (!Array.isArray(body?.references)) return jsonResponse(502, { message: '千帆搜索未返回有效结果' });
      const seen = new Set<string>();
      const sources = [];
      for (const raw of body.references) {
        const item = reference.safeParse(raw);
        if (!item.success) continue;
        const { title, url, snippet, date } = item.data;
        const link = new URL(url);
        if (link.username || link.password || seen.has(link.href) || link.href.length > 2048) continue;
        seen.add(link.href);
        sources.push({
          title: title.slice(0, 150), url: link.href,
          snippet: snippet?.slice(0, 600) ?? '', publishedAt: date?.slice(0, 32) ?? '',
        });
        if (sources.length === 5) break;
      }
      return jsonResponse(200, { sources });
    } catch {
      return jsonResponse(502, { message: '千帆搜索超时或暂时不可用' });
    }
  });
}
