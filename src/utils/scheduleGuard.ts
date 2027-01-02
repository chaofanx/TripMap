import type { DayStop, PlaceItem, TripDay } from '../types/trip';
import { slotStart } from './routePreview.ts';

export interface DayWeatherSummary {
  date: string;
  dayWeather: string;
  nightWeather: string;
  dayTemp?: string;
  nightTemp?: string;
}

export interface ScheduleRisk {
  kind: 'closed_day' | 'opening_hours' | 'weather' | 'booking_hint';
  message: string;
}

const weekdays = '日一二三四五六';

function closureRule(text: string, weekday: number) {
  const normalized = text.replace(/\s/g, '').replace(/星期|礼拜/g, '周').replace(/周天/g, '周日');
  const rules = /周([日一二三四五六](?:[、,，和及至到~～—–-]周?[日一二三四五六])*)(?:全天)?(?:闭馆|闭园|休息|店休|休馆|不开放|停业)/g;
  for (const [rule, days] of normalized.matchAll(rules)) {
    for (const range of days.replaceAll('周', '').split(/[、,，和及]/)) {
      const start = weekdays.indexOf(range[0]);
      const end = weekdays.indexOf(range[range.length - 1]);
      if ((weekday - start + 7) % 7 <= (end - start + 7) % 7) return rule;
    }
  }
}

function outsideHours(text: string, minutes: number) {
  const ranges = /(?<!\d)([01]?\d|2[0-3])[:：]([0-5]\d)\s*[-~～至到–—－]\s*(?:次日\s*)?([01]?\d|2[0-3]|24)[:：]([0-5]\d)(?!\d)/g;
  let found = false;
  for (const [, h1, m1, h2, m2] of text.matchAll(ranges)) {
    const start = Number(h1) * 60 + Number(m1);
    const end = Number(h2) * 60 + Number(m2);
    if (start === end || end > 1440) continue;
    found = true;
    const open = minutes >= start;
    if (start < end ? open && minutes < end : open || minutes < end) return false;
  }
  return found;
}

export function assessStopScheduleRisks({ day, stop, place, weather }: {
  day: Pick<TripDay, 'date'>;
  stop: Pick<DayStop, 'timeSlot'>;
  place: Pick<PlaceItem, 'openingHours' | 'bookingNote' | 'category'>;
  weather?: DayWeatherSummary;
}): ScheduleRisk[] {
  const risks: ScheduleRisk[] = [];
  const date = new Date(day.date);
  if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day.date) {
    const weekday = date.getUTCDay();
    const rule = closureRule([place.openingHours, place.bookingNote].join('；'), weekday);
    if (rule) risks.push({
      kind: 'closed_day',
      message: `该日为周${weekdays[weekday]}，地点信息提及${rule}（节假日请核实）`,
    });
  }
  const start = slotStart(stop.timeSlot?.replaceAll('～', '~'));
  if (start !== undefined && outsideHours(place.openingHours || '', start)) {
    risks.push({ kind: 'opening_hours', message: `到访时间可能不在营业时段内，请核实 ${place.openingHours}` });
  }
  if (place.category === 'photo' && weather && weather.date === day.date &&
      /雨|雪|雷|台风|沙尘/.test(weather.dayWeather + weather.nightWeather)) {
    risks.push({ kind: 'weather', message: `${weather.dayWeather}转${weather.nightWeather}，户外拍摄请留意天气并准备室内备选` });
  }
  return risks;
}
