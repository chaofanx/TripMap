import { saveExpenseAction } from '@/actions/workspace';
import { ratesSchema } from '../types/currency.ts';
import type { TripExpense, TripPlan } from '../types/trip';
import { api } from './http';

export async function persistExpense(
  tripId: string,
  previous: TripExpense | null,
  expense: TripExpense | null
): Promise<{ trip: TripPlan; previousVersion: number; version: number }> {
  const result = await saveExpenseAction({ tripId, previous, expense });
  if (!result.ok) {
    throw new Error(result.message || '无法确认账目是否已保存，请重试。');
  }
  return {
    trip: result.trip,
    previousVersion: result.previousVersion,
    version: result.version,
  };
}

export async function loadRates(options?: { refresh?: boolean }) {
  const url = options?.refresh ? '/api/exchange-rates?refresh=1' : '/api/exchange-rates';
  const result = await api.get(url);
  const data = ratesSchema.safeParse(result.data);
  if (!result.ok || !data.success) throw new Error('获取汇率失败，请稍后重试');
  return data.data;
}
