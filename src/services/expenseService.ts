import { ratesSchema } from '../types/currency.ts';
import type { TripExpense, TripPlan } from '../types/trip';
import { OfflineError, api } from './http';

interface ExpenseResponse {
  ok?: boolean;
  trip?: TripPlan;
  previousVersion?: number;
  version?: number;
  error?: string;
  message?: string;
}

export async function persistExpense(
  tripId: string, previous: TripExpense | null, expense: TripExpense | null
): Promise<{ trip: TripPlan; previousVersion: number; version: number }> {
  const result = await api.post<ExpenseResponse>('/api/expense', { tripId, previous, expense });
  if (result.offline) {
    throw new OfflineError('网络异常，无法确认是否已保存，请重试。');
  }
  if (result.status === 401) {
    throw new Error('登录已过期，请重新登录。');
  }
  const data = result.data;
  if (
    !result.ok ||
    !data.ok ||
    data.trip?.id !== tripId ||
    typeof data.previousVersion !== 'number' ||
    typeof data.version !== 'number'
  ) {
    throw new Error(data.error || data.message || '无法确认账目是否已保存，请重试。');
  }
  return {
    trip: data.trip,
    previousVersion: data.previousVersion,
    version: data.version,
  };
}

export async function loadRates(options?: { refresh?: boolean }) {
  const url = options?.refresh ? '/api/exchange-rates?refresh=1' : '/api/exchange-rates';
  const result = await api.get(url);
  const data = ratesSchema.safeParse(result.data);
  if (!result.ok || !data.success) throw new Error('获取汇率失败，请稍后重试');
  return data.data;
}
