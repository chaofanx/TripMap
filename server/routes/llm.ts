import OpenAI from 'openai';
import { llmModelsSchema, llmRespondSchema } from '../schemas.js';
import { loadStoredConfig } from '../storage.js';
import {
  enforceRateLimit,
  isHttpUrl,
  normalizeBaseUrl,
  parseOr400,
  readJsonBody,
  sendJson,
} from '../routeUtils.js';
import { modelTimeoutMs, type RouteDefinition } from './types.js';

function createClient(baseURL: string, apiKey: string, timeout: number) {
  return new OpenAI({
    baseURL, apiKey, timeout, maxRetries: 0,
    organization: null, project: null, logLevel: 'off',
  });
}

const USER_UNAVAILABLE = 'AI 功能暂不可用，请稍后重试';

function requestError(error: unknown, endpoint: 'models' | 'responses'): string {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return '模型服务请求超时，请稍后重试';
  if (!(error instanceof OpenAI.APIError)) return '模型服务响应异常，请检查接口配置';
  switch (error.status) {
    case 401:
    case 403:
      return 'api_key 无效或无权限';
    case 404:
      return `找不到 /${endpoint} 接口，请检查 base_url 和模型服务配置`;
    case 429:
      return '触发限流或额度不足';
    default:
      return error.status ? `模型服务返回 ${error.status}，请检查模型和请求参数` : '无法连接模型服务';
  }
}

export const llmRoutes: RouteDefinition[] = [
  {
    // POST /api/llm/models -> GET {base}/models (admin only)
    method: 'POST',
    path: '/api/llm/models',
    handle: async ({ req, res, isAdmin }) => {
      if (!isAdmin) {
        sendJson(res, 403, { ok: false, message: '仅管理员可测试与配置 LLM 模型' });
        return;
      }
      if (!await enforceRateLimit(req, res, 'llm-api', 30, 60_000)) return;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, llmModelsSchema, rawBody);
      if (!body) return;
      const saved = await loadStoredConfig();
      const baseUrl = normalizeBaseUrl(body.baseUrl || saved.llmBaseUrl || '');
      const apiKey = String(body.apiKey || saved.llmApiKey || '').trim();
      if (!baseUrl || !isHttpUrl(baseUrl)) {
        sendJson(res, 200, {
          ok: false,
          message: '请先填写合法的 base_url（以 http:// 或 https:// 开头，通常以 /v1 结尾）',
        });
        return;
      }
      if (!apiKey) {
        sendJson(res, 200, { ok: false, message: '请先填写 api_key' });
        return;
      }
      try {
        const { data } = await createClient(baseUrl, apiKey, 20_000).models.list();
        const models = [...new Set(data.map(({ id }) => id).filter(Boolean))].sort();
        if (models.length === 0) {
          sendJson(res, 200, {
            ok: false,
            message: '接口可访问但没有返回模型列表，请直接手填模型名',
          });
          return;
        }
        sendJson(res, 200, { ok: true, models });
      } catch (error) {
        sendJson(res, 200, { ok: false, message: requestError(error, 'models') });
      }
    },
  },
  {
    // POST /api/llm/respond -> POST {base}/responses
    method: 'POST',
    path: '/api/llm/respond',
    handle: async ({ req, res, isAdmin, startedAt }) => {
      if (!await enforceRateLimit(req, res, 'llm-api', 30, 60_000)) return;
      const rawBody = await readJsonBody(req);
      const body = parseOr400(res, llmRespondSchema, rawBody);
      if (!body) return;
      const saved = await loadStoredConfig();
      const baseUrl = normalizeBaseUrl(
        (isAdmin ? body.baseUrl : '') || saved.llmBaseUrl || ''
      );
      const apiKey = String((isAdmin ? body.apiKey : '') || saved.llmApiKey || '').trim();
      const model = String((isAdmin ? body.model : '') || saved.llmModel || '').trim();
      if (!baseUrl || !apiKey || !model) {
        sendJson(res, 200, {
          ok: false,
          message: isAdmin
            ? '尚未配置 LLM：请先在「服务配置 → LLM 模型」里填写 base_url、api_key 并选择模型'
            : 'AI 功能尚未开启，请联系管理员开启此功能',
        });
        return;
      }
      if (!isHttpUrl(baseUrl)) {
        sendJson(res, 200, { ok: false, message: isAdmin ? 'base_url 格式不正确' : USER_UNAVAILABLE });
        return;
      }

      try {
        const client = createClient(baseUrl, apiKey, modelTimeoutMs(startedAt));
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
          sendJson(res, 200, { ok: false, message: isAdmin ? '模型调用失败，请检查模型服务配置' : USER_UNAVAILABLE });
          return;
        }
        if (response.status === 'incomplete' || !response.output_text) {
          sendJson(res, 200, {
            ok: false,
            message: response.status === 'incomplete'
              ? (isAdmin ? '模型输出被截断，请换用输出上限更大的模型或减少规划天数' : 'AI 回复不完整，请减少规划天数后重试')
              : (isAdmin ? '模型没有返回文本内容' : 'AI 没有给出回复，请稍后重试'),
          });
          return;
        }
        sendJson(res, 200, { ok: true, text: response.output_text, model: response.model || model });
      } catch (error) {
        if (!isAdmin) console.error('[llm] responses failed', requestError(error, 'responses'));
        sendJson(res, 200, { ok: false, message: isAdmin ? requestError(error, 'responses') : USER_UNAVAILABLE });
      }
    },
  },
];
