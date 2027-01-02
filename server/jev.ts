import { z } from 'zod';
import { jevBaseUrlSchema } from './schemas.ts';
import { loadStoredConfig, type StoredConfig } from './storage.ts';

export type JevChoiceQuestion = {
  type: 'choice';
  instructions: string | Record<string, unknown> | unknown[];
  criteria: Record<string, string | Record<string, unknown>>;
};

export type JevNoulQuestion = {
  type: 'noul';
  instructions: string | Record<string, unknown> | unknown[];
  criteria?: {
    true: string | Record<string, unknown>;
    false: string | Record<string, unknown>;
  };
};

export type JevScoreQuestion = {
  type: 'score';
  instructions: string | Record<string, unknown> | unknown[];
  criteria: string[];
};

export type JevBoxQuestion = {
  type: 'box';
  instructions: string | Record<string, unknown> | unknown[];
};

export type JevQuestion = JevChoiceQuestion | JevNoulQuestion | JevScoreQuestion | JevBoxQuestion;

export type JevImageAsset = {
  type: 'image';
  format: 'png' | 'jpg' | 'jpeg';
  data_base64: string;
};

export const jevBoxSchema = z.object({
  top: z.number().min(0).max(1),
  bottom: z.number().min(0).max(1),
  left: z.number().min(0).max(1),
  right: z.number().min(0).max(1),
}).refine(b => b.left < b.right && b.top < b.bottom);

export type JevBox = z.infer<typeof jevBoxSchema>;

export function jevChoiceAnswer<T extends z.ZodType<string>>(choiceSchema: T) {
  return z.object({
    type: z.literal('choice'),
    choice: choiceSchema,
    confidence: z.number().min(0).max(1).optional(),
    probabilities: z.record(z.string(), z.number()).optional(),
  });
}

export const jevNoulAnswer = z.object({
  type: z.literal('noul'),
  noul: z.number().min(0).max(1),
});

export const jevScoreAnswer = z.object({
  type: z.literal('score'),
  score: z.number(),
  confidence: z.number().min(0).max(1).optional(),
});

export const jevBoxAnswer = z.object({
  type: z.literal('box'),
  box: jevBoxSchema,
  confidence: z.number().min(0).max(1).optional(),
});

export function parseDataImageAsset(dataUrl: string, maxDecodedBytes = 1_500_000): JevImageAsset | null {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const rawFormat = match[1].toLowerCase();
  const format: JevImageAsset['format'] = rawFormat === 'png' ? 'png' : rawFormat === 'jpg' ? 'jpg' : 'jpeg';
  const base64 = match[2].replace(/\s+/g, '');
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const decodedBytes = Math.floor((base64.length * 3) / 4) - padding;
  if (decodedBytes <= 0 || decodedBytes > maxDecodedBytes) return null;
  return { type: 'image', format, data_base64: base64 };
}

export type JevConfigSlice = Pick<StoredConfig, 'jevBaseUrl' | 'jevModel' | 'jevApiKey' | 'jevEnableImages'>;

export interface CallJevOptions {
  state: string | Record<string, unknown> | unknown[];
  questions: Record<string, JevQuestion>;
  assets?: Record<string, JevImageAsset>;
  signal?: AbortSignal;
  timeoutMs?: number;
  config?: JevConfigSlice;
  requireImages?: boolean;
}

export type CallJevResult =
  | { ok: true; answers: Record<string, unknown>; model?: string }
  | { ok: false; status: number; message: string };

export async function callJev(options: CallJevOptions): Promise<CallJevResult> {
  const cfg = options.config ?? await loadStoredConfig();
  if (!cfg.jevApiKey) {
    return { ok: false, status: 503, message: '管理员尚未开启 Jev 分类服务' };
  }
  const base = jevBaseUrlSchema.safeParse(cfg.jevBaseUrl);
  if (!base.success) {
    return { ok: false, status: 503, message: '请管理员检查 Jev 服务地址' };
  }
  const usesImages = Boolean(options.requireImages || (options.assets && Object.keys(options.assets).length > 0));
  if (usesImages && !cfg.jevEnableImages) {
    return { ok: false, status: 503, message: '管理员尚未开启 Jev 实验性图像能力' };
  }
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${cfg.jevApiKey}`,
    'Content-Type': 'application/json',
  };
  if (usesImages) headers['TypeSafe-Danger-Zone-Images'] = 'true';

  try {
    const response = await fetch(`${base.data}/systemone`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.jevModel,
        state: options.state,
        questions: options.questions,
        ...(options.assets && Object.keys(options.assets).length > 0 ? { assets: options.assets } : {}),
      }),
      signal,
      redirect: 'error',
      cache: 'no-store',
    });
    if (response.status === 429) {
      return { ok: false, status: 429, message: 'Jev 请求过于频繁，请稍后重试' };
    }
    if ([401, 402, 403].includes(response.status)) {
      return { ok: false, status: 502, message: '请管理员检查 Jev 密钥和额度' };
    }
    if (!response.ok) {
      return { ok: false, status: 502, message: 'Jev 服务返回异常' };
    }
    const body = await response.json().catch(() => null) as { answers?: unknown; model?: unknown } | null;
    if (!body?.answers || typeof body.answers !== 'object' || Array.isArray(body.answers)) {
      return { ok: false, status: 502, message: 'Jev 未返回有效结果' };
    }
    return {
      ok: true,
      answers: body.answers as Record<string, unknown>,
      model: typeof body.model === 'string' ? body.model : undefined,
    };
  } catch {
    return { ok: false, status: 502, message: 'Jev 请求超时或未返回有效结果' };
  }
}
