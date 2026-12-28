import { notFound } from 'next/navigation';
import { requireServerSession } from '@server/nextAuth.ts';
import { loadSingleTrip } from '@server/storage.ts';
import { ListsIsland } from '@/components/trip/ListsIsland';

export const dynamic = 'force-dynamic';

export default async function TripListsPage({
  params,
}: {
  params: Promise<{ tripId: string }>;
}) {
  const { tripId: rawTripId } = await params;
  const tripId = decodeURIComponent(rawTripId);
  const session = await requireServerSession(`/trip/${encodeURIComponent(tripId)}/lists`);
  const loaded = await loadSingleTrip(session.user.id, tripId);
  if (!loaded) notFound();

  const groups = loaded.trip.checklists ?? [];
  const total = groups.reduce((acc, g) => acc + g.items.length, 0);
  const done = groups.reduce((acc, g) => acc + g.items.filter((i) => i.done).length, 0);

  return (
    <div className="max-w-4xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold text-foreground">行前清单</h1>
        <p className="text-xs text-muted">
          已完成 {done}/{total} 项
        </p>
      </header>
      <ListsIsland />
    </div>
  );
}
