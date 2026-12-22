import type { TripPlan } from '../types/trip';

export interface SolarTerm {
  name: string;
  /** YYYY-MM-DD */
  date: string;
}

// 21st-century coefficients for the "寿星通用公式", starting from 小寒 in January.
const TERMS = [
  ['小寒', 5.4055], ['大寒', 20.12], ['立春', 3.87], ['雨水', 18.73],
  ['惊蛰', 5.63], ['春分', 20.646], ['清明', 4.81], ['谷雨', 20.1],
  ['立夏', 5.52], ['小满', 21.04], ['芒种', 5.678], ['夏至', 21.37],
  ['小暑', 7.108], ['大暑', 22.83], ['立秋', 7.5], ['处暑', 23.13],
  ['白露', 7.646], ['秋分', 23.042], ['寒露', 8.318], ['霜降', 23.438],
  ['立冬', 7.438], ['小雪', 22.36], ['大雪', 7.18], ['冬至', 21.94],
] as const;

// Known one-day errors of the formula in 2000-2099, keyed `${year}-${termIndex}`.
const CORRECTIONS: Record<string, number> = {
  '2002-14': 1, '2008-9': 1, '2016-12': 1, '2019-0': -1, '2021-23': -1,
  '2026-3': -1, '2082-1': 1, '2084-5': 1, '2089-19': 1, '2089-20': 1,
};

/** The 24 solar terms of a year (Beijing time), supported for 2000-2099. */
export function solarTerms(year: number): SolarTerm[] {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return [];
  const y = year % 100;
  return TERMS.map(([name, c], i) => {
    // Terms in January and February precede the leap day.
    const leap = Math.floor((i < 4 ? y - 1 : y) / 4);
    const day = Math.floor(y * 0.2422 + c) - leap + (CORRECTIONS[`${year}-${i}`] ?? 0);
    const month = String(Math.floor(i / 2) + 1).padStart(2, '0');
    return { name, date: `${year}-${month}-${String(day).padStart(2, '0')}` };
  });
}

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Trip dates with the solar term in effect at departure and the ones that begin during the trip. */
export function tripSeason(trip: Pick<TripPlan, 'startDate' | 'days'>) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trip.startDate ?? '') || Number.isNaN(Date.parse(trip.startDate))) return undefined;
  const start = trip.startDate;
  const end = addDays(start, Math.max(trip.days.length - 1, 0));
  const year = Number(start.slice(0, 4));
  const terms = [year - 1, year, year + 1].flatMap(solarTerms);
  const current = terms.filter(term => term.date <= start).at(-1);
  const within = terms.filter(term => term.date > start && term.date <= end);
  return { start, end, current, within };
}
