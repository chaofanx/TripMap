'use client';

import { useSearchParams } from 'next/navigation';
import { BookingsView } from '@/components/BookingsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { navigateTripUrl } from '@/utils/tripRoute';

export function BookingsIsland() {
  const ws = useTripWorkspace();
  const searchParams = useSearchParams();
  const { trip } = ws;
  const initialSubView = searchParams.get('view') === 'hotels' ? 'hotels' : 'bookings';

  return (
    <BookingsView
      trip={trip}
      initialSubView={initialSubView}
      onChangeSubView={(sub) => {
        const nextUrl = sub === 'hotels'
          ? `/trip/${encodeURIComponent(trip.id)}/bookings?view=hotels`
          : `/trip/${encodeURIComponent(trip.id)}/bookings`;
        navigateTripUrl(nextUrl, { replace: true });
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
        navigateTripUrl(`/trip/${encodeURIComponent(trip.id)}/plan?pane=map`);
      }}
    />
  );
}
