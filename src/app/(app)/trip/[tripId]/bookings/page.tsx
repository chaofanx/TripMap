import { BookingsIsland } from '@/components/trip/BookingsIsland';

export default async function TripBookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const query = await searchParams;
  const initialSubView = query.view === 'hotels' ? 'hotels' : 'bookings';
  return <BookingsIsland initialSubView={initialSubView} />;
}
