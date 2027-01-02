import { getStopMinutes, type PlaceItem, type TripDay } from '../types/trip.ts';

const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** Matches "09:00-10:30" style slots so the start and end can be stacked. */
export const TIME_SLOT_RANGE = /^\s*(\d{1,2}:\d{2})\s*[-~至–—]\s*(\d{1,2}:\d{2})\s*$/;

export function formatShortMD(dateStr?: string): string {
  if (!dateStr) return '';
  const m = dateStr.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!m) return '';
  return `${Number(m[1])}/${Number(m[2])}`;
}

export function formatDateWithWeekday(dateStr?: string): string {
  if (!dateStr) return '日期待定';
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const wd = Number.isFinite(dt.getTime()) ? WEEKDAYS_ZH[dt.getDay()] : '';
  return `${Number(m[2])}月${Number(m[3])}日${wd ? ` ${wd}` : ''}`;
}

/** "1月1日 – 1月3日" for a trip's first and last day; "日期待定" without dates. */
export function formatTripDateRange(days: Pick<TripDay, 'date'>[]): string {
  const first = days[0]?.date;
  const last = days[days.length - 1]?.date;
  if (!first) return '日期待定';
  const fmt = (d: string) => {
    const parts = d.split('-');
    if (parts.length !== 3) return d;
    return `${Number(parts[1])}月${Number(parts[2])}日`;
  };
  if (!last || last === first) return fmt(first);
  return `${fmt(first)} – ${fmt(last)}`;
}

export function formatCompactDuration(minutes: number): string {
  if (!minutes || minutes <= 0) return '';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const h = minutes / 60;
  return Number.isInteger(h) ? `${h}h` : `${Math.round(h * 10) / 10}h`;
}

export function formatHoursDecimal(minutes: number): string {
  if (!minutes || minutes <= 0) return '0';
  const h = Math.round((minutes / 60) * 10) / 10;
  return String(h);
}

/** Visit / transit minutes and per-person spend of one day; taxi fares are split across travelers. */
export function summarizeDay(
  day: TripDay,
  placeById: Record<string, PlaceItem>,
  travelersCount: number
): { visitMins: number; transitMins: number; dayCostPerPerson: number } {
  let visitMins = 0;
  let cost = 0;
  for (const st of day.stops) {
    const p = placeById[st.placeId];
    visitMins += getStopMinutes(st, p);
    if (p && p.category !== 'hotel' && p.cost > 0) cost += p.cost;
  }
  let transitMins = 0;
  for (let i = 0; i < day.stops.length - 1; i++) {
    const seg = day.segments[`${day.stops[i].id}__${day.stops[i + 1].id}`];
    if (!seg) continue;
    transitMins += seg.durationMinutes || 0;
    if (seg.cost > 0) {
      cost += seg.mode === 'taxi' ? seg.cost / travelersCount : seg.cost;
    }
  }
  return { visitMins, transitMins, dayCostPerPerson: Math.round(cost) };
}
