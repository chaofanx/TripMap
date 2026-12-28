import { notFound } from 'next/navigation';
import { requireServerSession } from '@server/nextAuth.ts';
import { loadSingleTrip } from '@server/storage.ts';
import { BookingsIsland } from '@/components/trip/BookingsIsland';

export const dynamic = 'force-dynamic';

export default async function TripBookingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tripId: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { tripId: rawTripId } = await params;
  const query = await searchParams;
  const tripId = decodeURIComponent(rawTripId);
  const session = await requireServerSession(`/trip/${encodeURIComponent(tripId)}/bookings`);
  const loaded = await loadSingleTrip(session.user.id, tripId);
  if (!loaded) notFound();

  const initialSubView = query.view === 'hotels' ? 'hotels' : 'bookings';
  const bookings = loaded.trip.bookings ?? [];
  const confirmedCount = bookings.filter((b) => b.status === 'booked').length;

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold text-foreground">预订与住宿对比</h1>
        <p className="text-xs text-muted">
          共 {bookings.length} 条预订 · 已确认 {confirmedCount} 条
        </p>
      </header>
      <BookingsIsland initialSubView={initialSubView} />
    </div>
  );
}
