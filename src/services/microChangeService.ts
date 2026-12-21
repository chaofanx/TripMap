import type { MicroChange } from '../../server/schemas';
import type { TripPlan } from '../types/trip';
import { OfflineError, api, apiError } from './http';

export async function persistMicroChange(change: MicroChange) {
  const result = await api.post<{
    ok: boolean;
    trip: TripPlan;
    previousVersion: number;
    version: number;
  }>('/api/trips/micro-change', change);
  if (result.offline) throw new OfflineError('网络异常，无法保存修改。');
  const { data } = result;
  if (!result.ok || !data.ok || data.trip?.id !== change.tripId ||
      !Number.isSafeInteger(data.previousVersion) || !Number.isSafeInteger(data.version)) {
    throw new Error(apiError(result, '无法确认修改是否已保存，请重试。'));
  }
  return data;
}
