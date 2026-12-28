import { microChangeAction } from '@/actions/workspace';
import type { MicroChange } from '../../server/schemas';
import type { TripPlan } from '../types/trip';

export async function persistMicroChange(change: MicroChange): Promise<{
  ok: true;
  trip: TripPlan;
  previousVersion: number;
  version: number;
}> {
  const result = await microChangeAction(change);
  if (!result.ok) {
    throw new Error(result.message || '无法确认修改是否已保存，请重试。');
  }
  return result;
}
