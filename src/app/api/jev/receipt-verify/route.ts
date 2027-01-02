import { z } from 'zod';
import { callJev, jevBoxAnswer, jevNoulAnswer, parseDataImageAsset, type JevBox, type JevQuestion } from '@server/jev.ts';
import { enforceRateLimitResponse } from '@server/rateLimit.ts';
import { jsonResponse, parseOrError, readRequestJson, withAuthRoute } from '@server/routeUtils.ts';

const screenSchema = z.strictObject({
  action: z.literal('screen'),
  imageDataUrl: z.string().min(1).max(2_200_000),
});

const verifySchema = z.strictObject({
  action: z.literal('verify'),
  imageDataUrl: z.string().min(1).max(2_200_000),
  amount: z.string().trim().max(80).optional(),
  date: z.string().trim().max(40).optional(),
  note: z.string().trim().max(200).optional(),
});

const inputSchema = z.discriminatedUnion('action', [screenSchema, verifySchema]);

export interface ReceiptVerifyFieldResponse {
  field: 'amount' | 'date';
  label: string;
  verified: boolean;
  score: number;
  box?: JevBox;
}

export async function POST(req: Request) {
  return withAuthRoute(req, async ({ req: request }) => {
    const parsed = parseOrError(inputSchema, await readRequestJson(request, 2 * 1024 * 1024));
    if (!parsed.ok) return parsed.response;
    const limited = await enforceRateLimitResponse(request.headers, 'jev-receipt-verify', 60, 60_000);
    if (limited) return limited;

    const data = parsed.data;
    const asset = parseDataImageAsset(data.imageDataUrl, 1_500_000);
    if (!asset) {
      return jsonResponse(400, { message: '仅支持不超过 1.5 MiB 的 PNG/JPEG 图片数据' });
    }

    if (data.action === 'screen') {
      const result = await callJev({
        state: '判断用户上传的图片是否是消费小票、电子账单、支付截图、发票或行程票据凭证。',
        assets: { receipt: asset },
        requireImages: true,
        timeoutMs: 12_000,
        signal: request.signal,
        questions: {
          is_receipt: {
            type: 'noul',
            instructions: {
              问题: '图片中是否为小票、发票、微信/支付宝账单截图、订单支付页、打车/餐饮/门票收据？',
              图片: 'receipt',
            },
            criteria: {
              true: '清晰或基本可辨识的支付凭证、小票、账单截图、发票或消费收据',
              false: '风景照、自拍、聊天记录、表情包、模糊空白图或其他非消费票据图片',
            },
          },
        },
      });
      if (!result.ok) return jsonResponse(result.status, { message: result.message });
      const ans = jevNoulAnswer.safeParse(result.answers.is_receipt);
      if (!ans.success) return jsonResponse(502, { message: 'Jev 未返回有效预筛结果' });
      const score = Number(ans.data.noul.toFixed(4));
      return jsonResponse(200, { isReceipt: score >= 0.25, score });
    }

    const questions: Record<string, JevQuestion> = {};
    if (data.amount) {
      questions.amount_ok = {
        type: 'noul',
        instructions: {
          问题: `图片中的实付/总计金额是否明确与「${data.amount}」一致？`,
          提取金额: data.amount,
          ...(data.note ? { 商户备注: data.note } : {}),
        },
        criteria: {
          true: '票据上的应付/实付/合计金额清楚匹配该数值',
          false: '金额不匹配、可能是单价/找零/折扣而非实付总额，或看不清',
        },
      };
      questions.amount_box = {
        type: 'box',
        instructions: `定位图片中实付金额或总计金额「${data.amount}」所在的文本区域。`,
      };
    }
    if (data.date) {
      questions.date_ok = {
        type: 'noul',
        instructions: {
          问题: `图片中的消费/交易/开票日期是否明确与「${data.date}」一致？`,
          提取日期: data.date,
        },
        criteria: {
          true: '票据上清晰展示该日期',
          false: '日期不匹配或图片中未明确显示',
        },
      };
      questions.date_box = {
        type: 'box',
        instructions: `定位图片中消费/交易日期「${data.date}」所在的文本区域。`,
      };
    }

    if (!Object.keys(questions).length) {
      return jsonResponse(200, { fields: [] });
    }

    const result = await callJev({
      state: '核对票据图片中已识别的金额和日期字段是否准确，并定位对应区域。',
      assets: { receipt: asset },
      requireImages: true,
      timeoutMs: 15_000,
      signal: request.signal,
      questions,
    });
    if (!result.ok) return jsonResponse(result.status, { message: result.message });

    const fields: ReceiptVerifyFieldResponse[] = [];
    if (data.amount) {
      const ok = jevNoulAnswer.safeParse(result.answers.amount_ok);
      const box = jevBoxAnswer.safeParse(result.answers.amount_box);
      const score = ok.success ? Number(ok.data.noul.toFixed(4)) : 0;
      fields.push({
        field: 'amount',
        label: '金额',
        verified: score >= 0.7,
        score,
        ...(box.success ? { box: box.data.box } : {}),
      });
    }
    if (data.date) {
      const ok = jevNoulAnswer.safeParse(result.answers.date_ok);
      const box = jevBoxAnswer.safeParse(result.answers.date_box);
      const score = ok.success ? Number(ok.data.noul.toFixed(4)) : 0;
      fields.push({
        field: 'date',
        label: '日期',
        verified: score >= 0.7,
        score,
        ...(box.success ? { box: box.data.box } : {}),
      });
    }

    return jsonResponse(200, { fields });
  });
}
