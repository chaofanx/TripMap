'use client';

import { useEffect, useMemo, useState } from 'react';
import { checkScheduleRisksWithJev } from '@/services/jevService';
import type { PlaceItem, TripDay, TripPlan } from '@/types/trip';
import type { DayWeatherSummary, ScheduleRisk } from '@/utils/scheduleGuard';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const CACHE_LIMIT = 100;
const riskCache = new Map<string, Record<string, ScheduleRisk[]>>();

function setCache(key: string, value: Record<string, ScheduleRisk[]>) {
  if (riskCache.size >= CACHE_LIMIT) {
    const oldest = riskCache.keys().next().value;
    if (oldest !== undefined) riskCache.delete(oldest);
  }
  riskCache.set(key, value);
}

function hashText(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function formatWeather(w?: DayWeatherSummary): string | undefined {
  if (!w) return undefined;
  const temps = [w.dayTemp, w.nightTemp].filter(Boolean).join('/');
  return [
    w.dayWeather === w.nightWeather ? w.dayWeather : `${w.dayWeather}转${w.nightWeather}`,
    temps ? `${temps}°C` : '',
  ].filter(Boolean).join(' ');
}

function weekdayLabel(dateStr: string): string {
  const date = new Date(dateStr);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dateStr) return '';
  return WEEKDAYS[date.getUTCDay()];
}

function buildDayPayload(day: TripDay, placeMap: Map<string, PlaceItem>, weather?: DayWeatherSummary) {
  if (!day.date) return null;
  const weekday = weekdayLabel(day.date);
  if (!weekday) return null;
  const stops = day.stops.slice(0, 30).flatMap(stop => {
    const place = placeMap.get(stop.placeId);
    if (!place) return [];
    const openingHours = place.openingHours?.trim().slice(0, 500) || undefined;
    const bookingNote = place.bookingNote?.trim().slice(0, 500) || undefined;
    const notes = [place.notes?.trim(), stop.stopMemo?.trim()].filter(Boolean).join('；').slice(0, 800) || undefined;
    return [{
      stopId: stop.id,
      name: place.name.slice(0, 200),
      category: place.category,
      ...(stop.timeSlot?.trim() ? { timeSlot: stop.timeSlot.trim().slice(0, 100) } : {}),
      ...(openingHours ? { openingHours } : {}),
      ...(place.bookingRequired ? { bookingRequired: true } : {}),
      ...(bookingNote ? { bookingNote } : {}),
      ...(notes ? { notes } : {}),
    }];
  });
  if (!stops.length) return null;
  const weatherText = formatWeather(weather);
  const payload = {
    date: day.date,
    weekday,
    ...(weatherText ? { weather: weatherText.slice(0, 200) } : {}),
    stops,
  };
  const fingerprint = `${day.id}:${hashText(JSON.stringify(payload))}`;
  return { payload, fingerprint };
}

export function useJevDayRisks({
  trip,
  focusedDayId,
  weatherByDate,
  enabled,
}: {
  trip: TripPlan;
  focusedDayId: string;
  weatherByDate: Record<string, DayWeatherSummary>;
  enabled: boolean;
}): Record<string, ScheduleRisk[]> {
  const [risks, setRisks] = useState<Record<string, ScheduleRisk[]>>({});

  const jobs = useMemo(() => {
    if (!enabled) return [];
    const placeMap = new Map(trip.places.map(p => [p.id, p]));
    const targetDays = focusedDayId === 'all'
      ? trip.days.filter(d => d.date && d.stops.length > 0).slice(0, 3)
      : trip.days.filter(d => d.id === focusedDayId && d.date && d.stops.length > 0);
    return targetDays.flatMap(day => {
      const built = buildDayPayload(day, placeMap, day.date ? weatherByDate[day.date] : undefined);
      return built ? [built] : [];
    });
  }, [enabled, focusedDayId, trip.days, trip.places, weatherByDate]);

  const jobsKey = useMemo(() => jobs.map(j => j.fingerprint).join('|'), [jobs]);

  useEffect(() => {
    if (!enabled || !jobsKey) {
      setRisks({});
      return;
    }
    const mergedFromCache: Record<string, ScheduleRisk[]> = {};
    const pending = jobs.filter(job => {
      const cached = riskCache.get(job.fingerprint);
      if (cached) {
        Object.assign(mergedFromCache, cached);
        return false;
      }
      return true;
    });
    setRisks(mergedFromCache);
    if (!pending.length) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void Promise.all(
        pending.map(async job => {
          const result = await checkScheduleRisksWithJev(job.payload, controller.signal);
          if (!controller.signal.aborted) {
            setCache(job.fingerprint, result);
          }
          return result;
        })
      ).then(results => {
        if (controller.signal.aborted) return;
        setRisks(() => {
          const next: Record<string, ScheduleRisk[]> = { ...mergedFromCache };
          for (const res of results) {
            Object.assign(next, res);
          }
          return next;
        });
      });
    }, 400);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // biome-ignore lint/correctness/useExhaustiveDependencies: jobsKey hashes all payload fields
  }, [enabled, jobsKey]);

  return risks;
}
