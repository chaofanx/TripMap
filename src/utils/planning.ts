import type { TripDay } from '../types/trip';
import { dayArrivedStopIds } from './nextStop.ts';
import type { DayWeatherSummary } from './scheduleGuard';

export type PlanBPreset = 'rain' | 'late' | 'tired';

export interface DayPlannerReplanContext {
  dayId: string;
  preset?: PlanBPreset;
  startTime?: string;
  weather?: DayWeatherSummary;
}

export const planBPresets = {
  rain: { label: '下雨换室内', note: '优先将未去过的户外或拍照点换成室内备选或室内地点。' },
  late: { label: '晚出发', note: '已晚出发，请围绕已到站点压缩剩余行程，避免超时。' },
  tired: { label: '太累精简', note: '体力偏累，请精简 1~2 个次要站点并减少步行。' },
};

export type PlanningDay = TripDay & { arrivedStopIds?: ReadonlySet<string> };

export function planningDay(day: TripDay, stopArrivals?: Record<string, number>): PlanningDay {
  return { ...day, arrivedStopIds: dayArrivedStopIds(day, stopArrivals) };
}

export function protectedStopIds(day: PlanningDay) {
  return new Set(day.stops.filter(s => s.locked || day.arrivedStopIds?.has(s.id)).map(s => s.id));
}

// Keep locked stops and declined removals in their slots, even if the model moved them.
export function reorderRemaining(day: PlanningDay, order: string[]) {
  const fixed = protectedStopIds(day);
  const available = new Map(day.stops.filter(s => !fixed.has(s.id)).map(s => [s.id, s]));
  const ordered = order.flatMap(id => available.get(id) ?? []);
  const moving = new Set(ordered.map(s => s.id));
  let index = 0;
  return day.stops.map(stop => moving.has(stop.id) ? ordered[index++] : stop);
}
