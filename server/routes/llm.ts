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
import type { RouteDefinition } from './types.js';

function pickModelIds(data: any): string[] {
  const list: any[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.data)
    ? data.data
    : Array.isArray(data?.models)
    ? data.models
    : [];
  const ids = list
    .map((m) => (typeof m === 'string' ? m : m?.id || m?.name || m?.model))
    .filter((x) => typeof x === 'string' && x)
    .map((x: string) => x.replace(/^models\//, ''));
  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
}

/** Pull the assistant text out of an OpenAI Responses payload (with a chat-completions fallback) */
function extractResponsesText(data: any): string {
  if (typeof data?.output_text === 'string' && data.output_text) return data.output_text;
  const parts: string[] = [];
  if (Array.isArray(data?.output)) {
    for (const item of data.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        for (const c of item.content) {
          if ((c?.type === 'output_text' || c?.type === 'text') && typeof c.text === 'string') {
            parts.push(c.text);
          }
        }
      }
    }
  }
  if (parts.length) return parts.join('');
  const chat = data?.choices?.[0]?.message?.content;
  return typeof chat === 'string' ? chat : '';
}

function extractUpstreamError(data: any, fallback: string): string {
  const msg = data?.error?.message || data?.message || data?.error;
  return typeof msg === 'string' && msg ? msg : fallback;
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
      if (!enforceRateLimit(req, res, 'llm-api', 30, 60_000)) return;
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
        const resp = await fetch(`${baseUrl}/models`, {
          headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(20000),
        });
        const text = await resp.text();
        let data: any = null;
        try {
          data = JSON.parse(text);
        } catch {
          // non-JSON body
        }
        if (!resp.ok) {
          const hint =
            resp.status === 401 || resp.status === 403
              ? 'api_key 无效或无权限'
              : resp.status === 404
              ? '找不到 /models，请检查 base_url 是否应带 /v1；也可以直接手填模型名'
              : `服务端返回 ${resp.status}`;
          sendJson(res, 200, {
            ok: false,
            message: `${hint}：${extractUpstreamError(data, text.slice(0, 160))}`,
          });
          return;
        }
        const models = pickModelIds(data);
        if (models.length === 0) {
          sendJson(res, 200, {
            ok: false,
            message: '接口可访问但没有返回模型列表，请直接手填模型名',
          });
          return;
        }
        sendJson(res, 200, { ok: true, models });
      } catch (e) {
        sendJson(res, 200, {
          ok: false,
          message: `请求失败：${e instanceof Error ? e.message : '网络异常'}`,
        });
      }
    },
  },
  {
    // POST /api/llm/respond -> POST {base}/responses
    method: 'POST',
    path: '/api/llm/respond',
    handle: async ({ req, res, isAdmin }) => {
      if (!enforceRateLimit(req, res, 'llm-api', 30, 60_000)) return;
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
          message: '尚未配置 LLM：请先在「API 数据源 → LLM 模型」里填写 base_url、api_key 并选择模型',
        });
        return;
      }
      if (!isHttpUrl(baseUrl)) {
        sendJson(res, 200, { ok: false, message: 'base_url 格式不正确' });
        return;
      }

      const timeoutMs = process.env.VERCEL ? 56000 : 240000;
      const callOnce = async (jsonMode: boolean) => {
        const payload: Record<string, unknown> = {
          model,
          instructions: String(body.instructions || ''),
          input: String(body.input || ''),
        };
        if (jsonMode) payload.text = { format: { type: 'json_object' } };
        const resp = await fetch(`${baseUrl}/responses`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const raw = await resp.text();
        let data: any = null;
        try {
          data = JSON.parse(raw);
        } catch {
          // non-JSON body
        }
        return { resp, raw, data };
      };

      try {
        let attempt = await callOnce(Boolean(body.jsonMode));
        if (!attempt.resp.ok && body.jsonMode && attempt.resp.status === 400) {
          attempt = await callOnce(false);
        }
        const { resp, raw, data } = attempt;
        if (!resp.ok) {
          const hint =
            resp.status === 401 || resp.status === 403
              ? 'api_key 无效或无权限'
              : resp.status === 404
              ? '找不到 /responses 接口，请确认服务支持 OpenAI Responses API 且 base_url 正确'
              : resp.status === 429
              ? '触发限流或额度不足'
              : `服务端返回 ${resp.status}`;
          sendJson(res, 200, {
            ok: false,
            message: `${hint}：${extractUpstreamError(data, raw.slice(0, 200))}`,
          });
          return;
        }
        if (data?.status === 'failed' || data?.error) {
          sendJson(res, 200, {
            ok: false,
            message: `模型调用失败：${extractUpstreamError(data, '未知错误')}`,
          });
          return;
        }
        const text = extractResponsesText(data);
        if (!text) {
          sendJson(res, 200, {
            ok: false,
            message:
              data?.status === 'incomplete'
                ? '模型输出被截断（incomplete），可换一个输出上限更大的模型或减少规划天数后重试'
                : '模型没有返回文本内容',
          });
          return;
        }
        sendJson(res, 200, { ok: true, text, model: data?.model || model });
      } catch (e) {
        sendJson(res, 200, {
          ok: false,
          message: `请求失败：${e instanceof Error ? e.message : '网络异常'}`,
        });
      }
    },
  },
];
