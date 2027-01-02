'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { TravelogueModal } from './TravelogueModal';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { navigateTripUrl } from '@/utils/tripRoute';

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
  const { trip } = ws;
  const [showTravelogue, setShowTravelogue] = useState(false);

  return (
    <>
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
        navigateTripUrl(`/trip/${encodeURIComponent(trip.id)}/plan?pane=map`);
      }}
      onOpenTravelerManager={ws.openTravelerModal}
      onOpenTravelogue={ws.role === 'owner' ? () => setShowTravelogue(true) : undefined}
      onQuickImportBookings={ws.recordBookings}
      onImportExpenses={ws.importExpenses}
      jevConfigured={Boolean(ws.config.jevApiKeyConfigured)}
      onReclassifyExpenses={ws.reclassifyExpenses}
    />
    {ws.role === 'owner' && showTravelogue && (
      <TravelogueModal tripId={trip.id} flushSave={ws.flushSave} onClose={() => setShowTravelogue(false)} />
    )}
    </>
  );
}
