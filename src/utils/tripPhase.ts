import type { TripDay } from '../types/trip';

export function tripPhase(days: TripDay[], today: string) {
  const dates = days.map(day => day.date);
  const incomplete = !dates.length || dates.some((date, i) =>
    !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date || (i > 0 && date <= dates[i - 1]));
  if (incomplete) return { kind: 'plan', label: '行前 · 日期待定' } as const;
  if (today < dates[0]) {
    const count = (Date.parse(dates[0]) - Date.parse(today)) / 86400000;
    return { kind: 'plan', label: '行前 · ' + count + ' 天后出发' } as const;
  }
  if (today > dates[dates.length - 1]) return { kind: 'review', label: '已结束' } as const;
  const current = days.find(d => d.date === today);
  return { kind: 'road', label: current ? '行中 · 第 ' + current.dayNumber + ' 天' : '行中 · 今日空档', current } as const;
}
