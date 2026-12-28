'use client';

import { toast } from '@heroui/react';
import { useRouter } from 'next/navigation';
import { mutateTransportsAction } from '@/actions/workspace';
import { TransportsView } from '@/components/TransportsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import type { TripTransportLeg } from '@/types/trip';

export function TransportsIsland() {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  const saveTransports = async (legs: TripTransportLeg[]) => {
    ws.setTripLocal({ ...trip, extraTransports: legs });
    const res = await mutateTransportsAction(trip.id, legs);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, extraTransports: legs }, res.version);
    router.refresh();
  };

  return (
    <TransportsView
      trip={trip}
      hasAmapKey={ws.hasAmapKey}
      refreshingRoutes={false}
      onOpenFlightManager={ws.openFlightModal}
      onSaveExtraTransports={(legs) => void saveTransports(legs)}
      onUpdateSegmentPatch={(dayId, segKey, patch) => {
        ws.updateTrip((prev) => ({
          ...prev,
          days: prev.days.map((d) =>
            d.id === dayId
              ? {
                  ...d,
                  segments: {
                    ...d.segments,
                    [segKey]: { ...(d.segments[segKey] || {}), ...patch },
                  },
                }
              : d
          ),
        }));
      }}
      onRefreshAllRealRoutes={() => {
        router.push(`/trip/${encodeURIComponent(trip.id)}/plan`);
      }}
      onOpenAddExpense={ws.openAddExpense}
      onJumpToDay={(dayId) => {
        ws.setSelectedDayId(dayId);
        router.push(`/trip/${encodeURIComponent(trip.id)}/plan`);
      }}
    />
  );
}
