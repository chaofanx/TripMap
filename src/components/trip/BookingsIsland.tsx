'use client';

import { toast } from '@heroui/react';
import { useRouter } from 'next/navigation';
import { mutateBookingsAction } from '@/actions/workspace';
import { BookingsView } from '@/components/BookingsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import type { TripBookingItem } from '@/types/trip';

export function BookingsIsland({ initialSubView }: { initialSubView: 'bookings' | 'hotels' }) {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  const bookings = trip.bookings ?? [];
  const confirmedCount = bookings.filter((b) => b.status === 'booked').length;

  const saveBookings = async (nextBookings: TripBookingItem[]) => {
    ws.setTripLocal({ ...trip, bookings: nextBookings });
    const res = await mutateBookingsAction(trip.id, nextBookings);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, bookings: nextBookings }, res.version);
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold text-foreground">预订与住宿对比</h1>
        <p className="text-xs text-muted">
          共 {bookings.length} 条预订 · 已确认 {confirmedCount} 条
        </p>
      </header>
      <BookingsView
        trip={trip}
        initialSubView={initialSubView}
        onChangeSubView={(sub) => {
          const nextUrl = sub === 'hotels'
            ? `/trip/${encodeURIComponent(trip.id)}/bookings?view=hotels`
            : `/trip/${encodeURIComponent(trip.id)}/bookings`;
          router.replace(nextUrl);
        }}
        onSaveBookings={(nextBookings) => void saveBookings(nextBookings)}
        onUpdateDayMeta={(dayId, patch) => {
          ws.updateTrip((prev) => ({
            ...prev,
            days: prev.days.map((d) => (d.id === dayId ? { ...d, ...patch } : d)),
          }));
        }}
        onEditPlace={(place) => ws.openPlaceModal(place)}
        onOpenFlightManager={ws.openFlightModal}
        onOpenAddExpense={ws.openAddExpense}
        onQuickRecordBookings={saveBookings}
        onSelectPlaceOnMap={(placeId) => {
          ws.setSelectedPlaceId(placeId);
          router.push(`/trip/${encodeURIComponent(trip.id)}/plan?pane=map`);
        }}
      />
    </div>
  );
}
