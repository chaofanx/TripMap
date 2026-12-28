import { createOpenAI } from '@ai-sdk/openai';
import {
  APICallError,
  convertToModelMessages,
  createUIMessageStreamResponse,
  type ModelMessage,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from 'ai';
import { frontendTools } from 'assistant-stream/ai-sdk';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import {
  API_SECURITY_HEADERS,
  isHttpUrl,
  jsonResponse,
  modelTimeoutMs,
  normalizeBaseUrl,
  parseOrError,
  readRequestJson,
  withAuthRoute,
} from '@server/routeUtils.ts';
import { assistantChatSchema } from '@server/schemas.ts';
import { loadStoredConfig } from '@server/storage.ts';

export const maxDuration = 120;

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

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request, isAdmin, startedAt }) => {
    const limited = await enforceRateLimitResponse(request.headers, 'llm-api', 30, 60_000);
    if (limited) return limited;

    const parsed = parseOrError(assistantChatSchema, await readRequestJson(request));
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;

    const saved = await loadStoredConfig();
    const baseUrl = normalizeBaseUrl(saved.llmBaseUrl || '');
    const apiKey = String(saved.llmApiKey || '').trim();
    const model = String(saved.llmModel || '').trim();
    if (!baseUrl || !apiKey || !model || !isHttpUrl(baseUrl)) {
      return jsonResponse(503, {
        ok: false,
        message: isAdmin
          ? '尚未配置 LLM：请先在「服务配置 → LLM 模型」里填写 base_url、api_key 并选择模型'
          : 'AI 功能尚未开启，请联系管理员开启此功能',
      });
    }

    const tools = frontendTools(body.tools ?? {});
    let messages: ModelMessage[];
    try {
      messages = await convertToModelMessages(body.messages as unknown as UIMessage[], {
        tools,
        ignoreIncompleteToolCalls: true,
      });
    } catch {
      return jsonResponse(400, { ok: false, message: '对话内容格式不正确' });
    }

    const result = streamText({
      model: createOpenAI({ baseURL: baseUrl, apiKey }).responses(model),
      instructions: body.system,
      messages,
      tools,
      providerOptions: { openai: { store: false } },
      maxRetries: 0,
      onError: () => {},
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(modelTimeoutMs(startedAt))]),
    });

    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: result.stream,
        tools,
        onError: (error) => {
          if (!isAdmin) console.error('[assistant] stream failed', streamError(error, true));
          return streamError(error, isAdmin);
        },
      }),
      headers: API_SECURITY_HEADERS,
    });
  });
}
