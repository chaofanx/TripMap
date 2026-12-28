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

  const saveBookings = async (bookings: TripBookingItem[]) => {
    ws.setTripLocal({ ...trip, bookings });
    const res = await mutateBookingsAction(trip.id, bookings);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, bookings }, res.version);
    router.refresh();
  };

  return (
    <BookingsView
      trip={trip}
      initialSubView={initialSubView}
      onChangeSubView={(sub) => {
        const nextUrl = sub === 'hotels'
          ? `/trip/${encodeURIComponent(trip.id)}/bookings?view=hotels`
          : `/trip/${encodeURIComponent(trip.id)}/bookings`;
        router.replace(nextUrl);
      }}
      onSaveBookings={(bookings) => void saveBookings(bookings)}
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
  );
}
