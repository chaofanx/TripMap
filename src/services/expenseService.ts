import type { TripExpense, TripPlan } from '../types/trip';
import { api } from './http';

export async function persistExpense(
  tripId: string, previous: TripExpense | null, expense: TripExpense | null
): Promise<{ trip: TripPlan; previousVersion: number; version: number }> {
  const result = await api.post('/api/expense', { tripId, previous, expense });
  if (result.offline) {
    throw new Error('网络异常，无法确认是否已保存，请重试。');
  }
  if (result.status === 401) {
    throw new Error('登录已过期，请重新登录。');
  }
  const data = result.data;
  if (!result.ok || !data.ok || data.trip?.id !== tripId) {
    throw new Error(data?.error || '无法确认账目是否已保存，请重试。');
  }
  return data as { trip: TripPlan; previousVersion: number; version: number };
}
