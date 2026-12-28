'use client';

import { toast } from '@heroui/react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { mutateBookingsAction, saveSettlementsAction } from '@/actions/workspace';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import type { Exchange } from '@/types/currency';
import type { TripBookingItem, TripSettlement } from '@/types/trip';

const CostsView = dynamic(
  () => import('@/components/CostsView').then((m) => ({ default: m.CostsView })),
  {
    ssr: false,
    loading: () => (
      <div className="p-6 text-center text-xs text-muted">正在加载费用图表与账本…</div>
    ),
  }
);

export function CostsIsland({ initialExchange }: { initialExchange?: Exchange }) {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  const saveSettlements = async (settlements: TripSettlement[]) => {
    ws.setTripLocal({ ...trip, settlements });
    const res = await saveSettlementsAction(trip.id, settlements);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, settlements }, res.version);
    router.refresh();
  };

  const handleQuickImportBookings = async (bookings: TripBookingItem[]) => {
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
    <CostsView
      trip={trip}
      currentUser={ws.currentUser}
      onExchange={() => {}}
      onAddSettlement={(settlement) => {
        void saveSettlements([...(trip.settlements ?? []), settlement]);
      }}
      onRemoveSettlement={(settlementId) => {
        void saveSettlements((trip.settlements ?? []).filter((s) => s.id !== settlementId));
      }}
      onOpenAddExpense={ws.openAddExpense}
      onOpenEditExpense={ws.openEditExpense}
      onSelectPlace={(placeId) => {
        ws.setSelectedPlaceId(placeId);
        router.push(`/trip/${encodeURIComponent(trip.id)}/plan?pane=map`);
      }}
      onOpenTravelerManager={ws.openTravelerModal}
      onQuickImportBookings={handleQuickImportBookings}
    />
  );
}
