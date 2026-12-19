import type { TripExpense, TripPlan } from '../types/trip';

export async function persistExpense(
  tripId: string, previous: TripExpense | null, expense: TripExpense | null
): Promise<{ trip: TripPlan; previousVersion: number; version: number }> {
  const response = await fetch('/api/expense', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tripId, previous, expense }),
  }).catch(() => {
    throw new Error('网络异常，无法确认是否已保存，请重试。');
  });
  if (response.status === 401) {
    window.dispatchEvent(new Event('tripmap-auth-required'));
    throw new Error('登录已过期，请重新登录。');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok || data.trip?.id !== tripId) {
    throw new Error(data?.error || '无法确认账目是否已保存，请重试。');
  }
  return data;
}
