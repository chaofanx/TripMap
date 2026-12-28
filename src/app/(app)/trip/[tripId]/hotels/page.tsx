import { redirect } from 'next/navigation';

export default async function TripHotelsRedirectPage({
  params,
}: {
  params: Promise<{ tripId: string }>;
}) {
  const { tripId } = await params;
  redirect(`/trip/${encodeURIComponent(tripId)}/bookings?view=hotels`);
}
