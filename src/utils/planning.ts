import type { TripDay } from '../types/trip';
import { progressKey, readProgress } from './nextStop.ts';

// Only the planner receives this projection. Never persist local arrivals as locks.
export type PlanningDay = TripDay & { arrivedStopIds?: ReadonlySet<string> };

export function planningDay(day: TripDay, userId: string, tripId: string): PlanningDay {
  const { arrived } = readProgress(progressKey(userId, tripId, day.id));
  return { ...day, arrivedStopIds: new Set(arrived) };
}

export function protectedStopIds(day: PlanningDay) {
  return new Set(day.stops.filter(s => s.locked || day.arrivedStopIds?.has(s.id)).map(s => s.id));
}
