import type { TripDay } from '../types/trip';
import { progressKey, readProgress } from './nextStop.ts';

// This projection is only sent to the planner. Arrival state stays on this device.
export function planningDay(day: TripDay, userId: string, tripId: string) {
  const { arrived } = readProgress(progressKey(userId, tripId, day.id));
  return {
    ...day,
    stops: day.stops.map(stop => arrived.includes(stop.id) ? { ...stop, locked: true } : stop),
  };
}

export function protectedStopIds(day: TripDay) {
  return new Set(day.stops.filter(s => s.locked).map(s => s.id));
}
