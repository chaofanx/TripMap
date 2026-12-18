import type { TripDay } from '../types/trip';
import { slotStart } from './routePreview.ts';

export interface DayProgress {
  arrived: string[];
  selected?: string;
}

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

export function progressKey(userId: string, tripId: string, dayId: string) {
  return 'tripmap:progress:' + JSON.stringify([userId, tripId, dayId]);
}

export function readProgress(key: string): DayProgress {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(saved?.arrived)) {
      return {
        arrived: saved.arrived.filter((id: unknown) => typeof id === 'string'),
        selected: typeof saved.selected === 'string' ? saved.selected : undefined,
      };
    }
  } catch {
    // Storage may be blocked in private browsing.
  }
  return { arrived: [] };
}

export function recommendStop(day: TripDay, progress: DayProgress, now: number) {
  const { today, minutes } = beijingTime(now);
  const pending = day.stops.filter(s => !progress.arrived.includes(s.id));
  const chosen = pending.find(s => s.id === progress.selected);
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
