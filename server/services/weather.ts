import type { DayWeatherSummary } from '../../src/utils/scheduleGuard.ts';
import { loadStoredConfig } from '../storage.js';

const adcodeCache = new Map<string, string>();
const weatherCache = new Map<string, { expiresAt: number; forecasts: DayWeatherSummary[] }>();

async function cityForecast(city: string, key: string): Promise<DayWeatherSummary[]> {
  let adcode = adcodeCache.get(city);
  if (!adcode) {
    const query = new URLSearchParams({ keywords: city, subdistrict: '0', key });
    const response = await fetch(`https://restapi.amap.com/v3/config/district?${query}`, {
      signal: AbortSignal.timeout(5000),
    });
    const data = (await response.json()) as { status: string; districts?: { adcode: string }[] };
    adcode = data.districts?.[0]?.adcode;
    if (!response.ok || data.status !== '1' || !adcode) return [];
    adcodeCache.set(city, adcode);
  }
  const cached = weatherCache.get(adcode);
  if (cached && cached.expiresAt > Date.now()) return cached.forecasts;

  const query = new URLSearchParams({ city: adcode, extensions: 'all', key });
  const response = await fetch(`https://restapi.amap.com/v3/weather/weatherInfo?${query}`, {
    signal: AbortSignal.timeout(5000),
  });
  const data = (await response.json()) as {
    status: string;
    forecasts?: { casts?: Record<string, string>[] }[];
  };
  const casts = data.forecasts?.[0]?.casts;
  if (!response.ok || data.status !== '1' || !casts?.length) return [];
  const forecasts: DayWeatherSummary[] = casts.map((cast) => ({
    date: cast.date,
    dayWeather: cast.dayweather,
    nightWeather: cast.nightweather,
    dayTemp: cast.daytemp,
    nightTemp: cast.nighttemp,
  }));
  weatherCache.set(adcode, { forecasts, expiresAt: Date.now() + 30 * 60_000 });
  return forecasts;
}

export async function getForecastsForCities(
  cities: string[],
  overrideKey?: string
): Promise<Record<string, DayWeatherSummary[]>> {
  const key = overrideKey?.trim() || (await loadStoredConfig()).amapWebServiceKey;
  if (!key) return {};
  const unique = [...new Set(cities.map((c) => c.trim()).filter(Boolean))].slice(0, 5);
  const forecastsByCity: Record<string, DayWeatherSummary[]> = Object.create(null);
  await Promise.all(
    unique.map(async (city) => {
      const forecasts = await cityForecast(city, key).catch(() => []);
      if (forecasts.length) forecastsByCity[city] = forecasts;
    })
  );
  return { ...forecastsByCity };
}
