import { PlanWorkspaceIsland } from '@/components/trip/PlanWorkspaceIsland';

function getBeijingToday(): string {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export default async function TripPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ pane?: string }>;
}) {
  const query = await searchParams;
  const initialPane: 'schedule' | 'map' | 'pool' =
    query.pane === 'map' || query.pane === 'pool' ? query.pane : 'schedule';

  return (
    <PlanWorkspaceIsland
      today={getBeijingToday()}
      initialPane={initialPane}
    />
  );
}
