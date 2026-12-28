'use client';

import { useRouter } from 'next/navigation';
import { BookingsView } from '@/components/BookingsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';

export function BookingsIsland({ initialSubView }: { initialSubView: 'bookings' | 'hotels' }) {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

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
      onSaveBookings={(bookings) => ws.updateTrip(prev => ({ ...prev, bookings }))}
      onToggleHotelCircle={ws.toggleHotelCircle}
      onUpdateDayMeta={(dayId, patch) => {
        ws.updateTrip((prev) => ({
          ...prev,
          days: prev.days.map((d) => (d.id === dayId ? { ...d, ...patch } : d)),
        }));
      }}
      onEditPlace={(place) => ws.openPlaceModal(place)}
      onOpenFlightManager={ws.openFlightModal}
      onOpenAddExpense={ws.openAddExpense}
      onQuickRecordBookings={ws.recordBookings}
      onSelectPlaceOnMap={(placeId) => {
        ws.setSelectedPlaceId(placeId);
        router.push(`/trip/${encodeURIComponent(trip.id)}/plan?pane=map`);
      }}
    />
  );
}
