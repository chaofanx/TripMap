'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';

const CostsView = dynamic(
  () => import('@/components/CostsView').then((m) => ({ default: m.CostsView })),
  {
    ssr: false,
    loading: () => (
      <div className="p-6 text-center text-xs text-muted">正在加载费用图表与账本…</div>
    ),
  }
);

export function CostsIsland() {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  return (
    <CostsView
      trip={trip}
      currentUser={ws.currentUser}
      onExchange={exchange => ws.updateTrip(prev => ({ ...prev, exchange }))}
      onAddSettlement={(settlement) => {
        ws.updateTrip(prev => ({ ...prev, settlements: [...(prev.settlements ?? []), settlement] }));
      }}
      onRemoveSettlement={(settlementId) => {
        ws.updateTrip(prev => ({ ...prev, settlements: prev.settlements?.filter(s => s.id !== settlementId) }));
      }}
      onOpenAddExpense={ws.openAddExpense}
      onOpenEditExpense={ws.openEditExpense}
      onSelectPlace={(placeId) => {
        ws.setSelectedPlaceId(placeId);
        router.push(`/trip/${encodeURIComponent(trip.id)}/plan?pane=map`);
      }}
      onOpenTravelerManager={ws.openTravelerModal}
      onQuickImportBookings={ws.recordBookings}
    />
  );
}
