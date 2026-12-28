import OpenAI from 'openai';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import {
  isHttpUrl,
  jsonResponse,
  modelTimeoutMs,
  normalizeBaseUrl,
  parseOrError,
  readRequestJson,
  withAuthRoute,
} from '@server/routeUtils.ts';
import { llmRespondSchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export const maxDuration = 120;

const USER_UNAVAILABLE = 'AI 功能暂不可用，请稍后重试';

function requestError(error: unknown): string {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return '模型服务请求超时，请稍后重试';
  if (!(error instanceof OpenAI.APIError)) return '模型服务响应异常，请检查接口配置';
  switch (error.status) {
    case 401:
    case 403:
      return 'api_key 无效或无权限';
    case 404:
      return '找不到 /responses 接口，请检查 base_url 和模型服务配置';
    case 429:
      return '触发限流或额度不足';
    default:
      return error.status ? `模型服务返回 ${error.status}，请检查模型和请求参数` : '无法连接模型服务';
  }
}

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request, isAdmin, startedAt }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'llm-api', 30, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(llmRespondSchema, await readRequestJson(request));
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const saved = await loadStoredConfig();
    const baseUrl = normalizeBaseUrl((isAdmin ? body.baseUrl : '') || saved.llmBaseUrl || '');
    const apiKey = String((isAdmin ? body.apiKey : '') || saved.llmApiKey || '').trim();
    const model = String((isAdmin ? body.model : '') || saved.llmModel || '').trim();
    if (!baseUrl || !apiKey || !model) {
      return jsonResponse(200, {
        ok: false,
        message: isAdmin
          ? '尚未配置 LLM：请先在「服务配置 → LLM 模型」里填写 base_url、api_key 并选择模型'
          : 'AI 功能尚未开启，请联系管理员开启此功能',
      });
    }
    if (!isHttpUrl(baseUrl)) {
      return jsonResponse(200, { ok: false, message: isAdmin ? 'base_url 格式不正确' : USER_UNAVAILABLE });
    }

    try {
      const client = new OpenAI({
        baseURL: baseUrl,
        apiKey,
        timeout: modelTimeoutMs(startedAt),
        maxRetries: 0,
        organization: null,
        project: null,
        logLevel: 'off',
      });
      const content: Array<
        | { type: 'input_text'; text: string }
        | { type: 'input_image'; image_url: string; detail: 'auto' }
      > = [];
      if (body.images?.length) {
        if (body.input?.trim()) content.push({ type: 'input_text', text: body.input });
        for (const url of body.images) {
          content.push({ type: 'input_image', image_url: url, detail: 'auto' });
        }
      }
      const response = await client.responses.create({
        model,
        input: content.length ? [{ role: 'user', content }] : body.input ?? '',
        store: false,
        instructions: body.instructions,
        text: body.jsonMode ? { format: { type: 'json_object' } } : undefined,
      });
      if (response.status === 'failed' || response.error) {
        return jsonResponse(200, {
          ok: false,
          message: isAdmin ? '模型调用失败，请检查模型服务配置' : USER_UNAVAILABLE,
        });
      }
      if (response.status === 'incomplete' || !response.output_text) {
        return jsonResponse(200, {
          ok: false,
          message:
            response.status === 'incomplete'
              ? isAdmin
                ? '模型输出被截断，请换用输出上限更大的模型或减少规划天数'
                : 'AI 回复不完整，请减少规划天数后重试'
              : isAdmin
                ? '模型没有返回文本内容'
                : 'AI 没有给出回复，请稍后重试',
        });
      }
      return jsonResponse(200, { ok: true, text: response.output_text, model: response.model || model });
    } catch (error) {
      if (!isAdmin) console.error('[llm] responses failed', requestError(error));
      return jsonResponse(200, { ok: false, message: isAdmin ? requestError(error) : USER_UNAVAILABLE });
    }
  });
}
