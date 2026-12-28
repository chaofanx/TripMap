import OpenAI from 'openai';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import {
  isHttpUrl,
  jsonResponse,
  normalizeBaseUrl,
  parseOrError,
  readRequestJson,
  withAuthRoute,
} from '@server/routeUtils.ts';
import { llmModelsSchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

function requestError(error: unknown): string {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return '模型服务请求超时，请稍后重试';
  if (!(error instanceof OpenAI.APIError)) return '模型服务响应异常，请检查接口配置';
  switch (error.status) {
    case 401:
    case 403:
      return 'api_key 无效或无权限';
    case 404:
      return '找不到 /models 接口，请检查 base_url 和模型服务配置';
    case 429:
      return '触发限流或额度不足';
    default:
      return error.status ? `模型服务返回 ${error.status}，请检查模型和请求参数` : '无法连接模型服务';
  }
}

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request, isAdmin }) => {
    if (!isAdmin) {
      return jsonResponse(403, { ok: false, message: '仅管理员可测试与配置 LLM 模型' });
    }
    const limited = await enforceRateLimitResponse(request.headers, 'llm-api', 30, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(llmModelsSchema, await readRequestJson(request));
    if (!parsed.ok) return parsed.response;

    const saved = await loadStoredConfig();
    const baseUrl = normalizeBaseUrl(parsed.data.baseUrl || saved.llmBaseUrl || '');
    const apiKey = String(parsed.data.apiKey || saved.llmApiKey || '').trim();
    if (!baseUrl || !isHttpUrl(baseUrl)) {
      return jsonResponse(200, {
        ok: false,
        message: '请先填写合法的 base_url（以 http:// 或 https:// 开头，通常以 /v1 结尾）',
      });
    }
    if (!apiKey) {
      return jsonResponse(200, { ok: false, message: '请先填写 api_key' });
    }
    try {
      const client = new OpenAI({
        baseURL: baseUrl,
        apiKey,
        timeout: 20_000,
        maxRetries: 0,
        organization: null,
        project: null,
        logLevel: 'off',
      });
      const { data } = await client.models.list();
      const models = [...new Set(data.map(({ id }) => id).filter(Boolean))].sort();
      if (models.length === 0) {
        return jsonResponse(200, {
          ok: false,
          message: '接口可访问但没有返回模型列表，请直接手填模型名',
        });
      }
      return jsonResponse(200, { ok: true, models });
    } catch (error) {
      return jsonResponse(200, { ok: false, message: requestError(error) });
    }
  });
}
