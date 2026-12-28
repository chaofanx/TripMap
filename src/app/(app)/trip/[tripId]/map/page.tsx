import { redirect } from 'next/navigation';

export default async function TripMapRedirectPage({
  params,
}: {
  params: Promise<{ tripId: string }>;
}) {
  const { tripId } = await params;
  redirect(`/trip/${encodeURIComponent(tripId)}/plan?pane=map`);
}
