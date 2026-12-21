import type { TripDay } from '../types/trip';
import { slotStart } from './routePreview.ts';

export function beijingTime(now: number) {
  const date = new Date(now + 8 * 3600000);
  return {
    today: date.toISOString().slice(0, 10),
    minutes: date.getUTCHours() * 60 + date.getUTCMinutes(),
  };
}

export function nextStopDay(days: TripDay[], focusedDayId: string, now: number) {
  const { today } = beijingTime(now);
  return days.find(day => day.id === focusedDayId) ?? days.find(day => day.date === today);
}

export function dayArrivedStopIds(day: TripDay, stopArrivals: Record<string, number> = {}) {
  return new Set(day.stops.filter(stop => Object.hasOwn(stopArrivals, stop.id)).map(stop => stop.id));
}

export function recommendStop(day: TripDay, arrivedIds: ReadonlySet<string>, now: number, selectedStopId?: string) {
  const { today, minutes } = beijingTime(now);
  const pending = day.stops.filter(s => !arrivedIds.has(s.id));
  const chosen = pending.find(s => s.id === selectedStopId);
  if (chosen) return chosen;
  if (day.date === today) {
    // A clock can suggest a visit, but only a tap can finish one.
    for (const stop of pending) {
      const start = slotStart(stop.timeSlot);
      if (start == null || start >= minutes) return stop;
      const end = slotStart(stop.timeSlot?.split(/[-~至–—]/)[1]);
      if (end != null && minutes <= end) return stop;
    }
  }
  return pending[0];
}
