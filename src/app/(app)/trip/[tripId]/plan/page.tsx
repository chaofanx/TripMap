import { notFound } from 'next/navigation';
import { requireServerSession } from '@server/nextAuth.ts';
import { getForecastsForCities } from '@server/services/weather.ts';
import { loadSingleTrip } from '@server/storage.ts';
import { PlanWorkspaceIsland } from '@/components/trip/PlanWorkspaceIsland';
import { getTripCities } from '@/utils/geo';
import type { DayWeatherSummary } from '@/utils/scheduleGuard';

export const dynamic = 'force-dynamic';

function getBeijingToday(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export default async function TripPlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ tripId: string }>;
  searchParams: Promise<{ pane?: string }>;
}) {
  const { tripId: rawTripId } = await params;
  const query = await searchParams;
  const tripId = decodeURIComponent(rawTripId);
  const session = await requireServerSession(`/trip/${encodeURIComponent(tripId)}/plan`);

  const loaded = await loadSingleTrip(session.user.id, tripId);
  if (!loaded) notFound();

  const today = getBeijingToday();
  const tripCities = getTripCities(loaded.trip);
  const hasNearTermDay = loaded.trip.days.some((day) => {
    const offset = (Date.parse(day.date) - Date.parse(today)) / 86400000;
    return offset >= 0 && offset < 4;
  });

  const forecasts = hasNearTermDay ? await getForecastsForCities(tripCities) : {};
  const weatherByDate: Record<string, DayWeatherSummary> = {};
  if (hasNearTermDay) {
    const places = new Map(loaded.trip.places.map((p) => [p.id, p]));
    for (const day of loaded.trip.days) {
      let city: string | undefined;
      for (const stop of day.stops) {
        const place = places.get(stop.placeId);
        city = tripCities.find(
          (c) => place?.district?.includes(c) || place?.address?.includes(c)
        );
        if (city) break;
      }
      const match = (name: string) => forecasts[name]?.find((f) => f.date === day.date);
      const forecast = (city && match(city)) || match(tripCities[0]);
      if (forecast) weatherByDate[day.date] = forecast;
    }
  }

  const initialPane: 'schedule' | 'map' | 'pool' =
    query.pane === 'map' || query.pane === 'pool' ? query.pane : 'schedule';

  return (
    <PlanWorkspaceIsland
      today={today}
      weatherByDate={weatherByDate}
      initialPane={initialPane}
    />
  );
}
