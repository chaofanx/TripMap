import { notFound } from 'next/navigation';
import { requireServerSession } from '@server/nextAuth.ts';
import { loadSingleTrip } from '@server/storage.ts';
import { TransportsIsland } from '@/components/trip/TransportsIsland';

export const dynamic = 'force-dynamic';

export default async function TripTransportsPage({
  params,
}: {
  params: Promise<{ tripId: string }>;
}) {
  const { tripId: rawTripId } = await params;
  const tripId = decodeURIComponent(rawTripId);
  const session = await requireServerSession(`/trip/${encodeURIComponent(tripId)}/transports`);
  const loaded = await loadSingleTrip(session.user.id, tripId);
  if (!loaded) notFound();

  const flightCount = Number(Boolean(loaded.trip.outboundFlight?.flightNo)) +
    Number(Boolean(loaded.trip.returnFlight?.flightNo));
  const extraCount = (loaded.trip.extraTransports ?? []).length;

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold text-foreground">大交通与衔接</h1>
        <p className="text-xs text-muted">
          主程航班 {flightCount} 段 · 其他交通 {extraCount} 段
        </p>
      </header>
      <TransportsIsland />
    </div>
  );
}
