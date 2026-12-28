'use client';

import { useEffect, useMemo, useState } from 'react';
import { fetchTripWeather } from '@/services/mapService';
import type { TripPlan } from '@/types/trip';
import { getTripCities } from '@/utils/geo';
import type { DayWeatherSummary } from '@/utils/scheduleGuard';
import { useBeijingDate } from './useBeijingDate';

export function useTripWeather(trip: TripPlan) {
  const today = useBeijingDate();
  const [forecasts, setForecasts] = useState<Record<string, DayWeatherSummary[]>>({});

  const tripCities = useMemo(() => getTripCities(trip), [trip]);
  const tripCitiesKey = tripCities.join(',');

  const weatherTargetKey = useMemo(() => {
    const hasNearTermDay = trip.days.some((day) => {
      const offset = (Date.parse(day.date) - Date.parse(today)) / 86400000;
      return offset >= 0 && offset < 4;
    });
    return hasNearTermDay ? tripCitiesKey : '';
  }, [trip.days, today, tripCitiesKey]);

  useEffect(() => {
    if (!weatherTargetKey) {
      setForecasts({});
      return;
    }
    let cancelled = false;
    void fetchTripWeather(weatherTargetKey.split(',')).then(result => {
      if (!cancelled) setForecasts(result);
    });
    return () => { cancelled = true; };
  }, [weatherTargetKey, today]);

  const weatherByDate = useMemo(() => {
    const cities = tripCities;
    const next: Record<string, DayWeatherSummary> = {};
    const places = new Map(trip.places.map((p) => [p.id, p]));
    for (const day of trip.days) {
      let city: string | undefined;
      for (const stop of day.stops) {
        const place = places.get(stop.placeId);
        city = cities.find(
          (c) => place?.district?.includes(c) || place?.address?.includes(c)
        );
        if (city) break;
      }
      const match = (name: string) => forecasts[name]?.find((f) => f.date === day.date);
      const forecast = (city && match(city)) || match(cities[0]);
      if (forecast) next[day.date] = forecast;
    }
    return next;
  }, [trip.days, trip.places, tripCities, forecasts]);

  return { today, weatherByDate, tripCities };
}
