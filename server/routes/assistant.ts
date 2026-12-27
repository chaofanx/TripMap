import { createOpenAI } from '@ai-sdk/openai';
import {
  APICallError, convertToModelMessages, type ModelMessage, pipeUIMessageStreamToResponse, streamText, toUIMessageStream, type UIMessage,
} from 'ai';
import { frontendTools } from 'assistant-stream/ai-sdk';
import { assistantChatSchema } from '../schemas.js';
import { loadStoredConfig } from '../storage.js';
import { enforceRateLimit, isHttpUrl, normalizeBaseUrl, parseOr400, readJsonBody, sendJson } from '../routeUtils.js';
import { modelTimeoutMs, type RouteDefinition } from './types.js';

const USER_UNAVAILABLE = 'AI 功能暂不可用，请稍后重试';

function streamError(error: unknown, isAdmin: boolean): string {
  if (!isAdmin) return USER_UNAVAILABLE;
  if (error instanceof DOMException && error.name === 'TimeoutError') return '模型服务请求超时，请稍后重试';
  if (!APICallError.isInstance(error)) return '模型服务响应异常，请检查接口配置';
  switch (error.statusCode) {
    case 401:
    case 403:
      return 'api_key 无效或无权限';
    case 404:
      return '找不到 /responses 接口，请检查 base_url 和模型服务配置';
    case 429:
      return '触发限流或额度不足';
    default:
      return error.statusCode ? `模型服务返回 ${error.statusCode}，请检查模型和请求参数` : '无法连接模型服务';
  }
}

export const assistantRoutes: RouteDefinition[] = [
  {
    // POST /api/assistant/chat -> streamed {base}/responses with browser-side tools
    method: 'POST',
    path: '/api/assistant/chat',
    handle: async ({ req, res, isAdmin, startedAt }) => {
      if (!await enforceRateLimit(req, res, 'llm-api', 30, 60_000)) return;
      const body = parseOr400(res, assistantChatSchema, await readJsonBody(req));
      if (!body) return;
      const saved = await loadStoredConfig();
      const baseUrl = normalizeBaseUrl(saved.llmBaseUrl || '');
      const apiKey = String(saved.llmApiKey || '').trim();
      const model = String(saved.llmModel || '').trim();
      if (!baseUrl || !apiKey || !model || !isHttpUrl(baseUrl)) {
        sendJson(res, 503, {
          ok: false,
          message: isAdmin ? '尚未配置 LLM：请先在「服务配置 → LLM 模型」里填写 base_url、api_key 并选择模型' : 'AI 功能尚未开启，请联系管理员开启此功能',
        });
        return;
      }

      const tools = frontendTools(body.tools ?? {});
      let messages: ModelMessage[];
      try {
        // A question the user skipped by typing a new message has no result; drop it instead of failing.
        messages = await convertToModelMessages(body.messages as unknown as UIMessage[], { tools, ignoreIncompleteToolCalls: true });
      } catch {
        sendJson(res, 400, { ok: false, message: '对话内容格式不正确' });
        return;
      }

      const aborted = new AbortController();
      res.on('close', () => aborted.abort());
      const result = streamText({
        model: createOpenAI({ baseURL: baseUrl, apiKey }).responses(model),
        instructions: body.system,
        messages,
        tools,
        providerOptions: { openai: { store: false } },
        maxRetries: 0,
        // The default logger prints the provider's response body; the stream's onError logs a redacted line instead.
        onError: () => {},
        abortSignal: AbortSignal.any([aborted.signal, AbortSignal.timeout(modelTimeoutMs(startedAt))]),
      });
      await pipeUIMessageStreamToResponse({
        response: res,
        stream: toUIMessageStream({
          stream: result.stream,
          tools,
          onError: error => {
            if (!isAdmin) console.error('[assistant] stream failed', streamError(error, true));
            return streamError(error, isAdmin);
          },
        }),
      });
    },
  },
];
