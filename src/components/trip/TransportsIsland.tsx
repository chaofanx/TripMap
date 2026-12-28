'use client';

import { useRouter } from 'next/navigation';
import { TransportsView } from '@/components/TransportsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';

export function TransportsIsland() {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  return (
    <TransportsView
      trip={trip}
      hasAmapKey={ws.hasAmapKey}
      refreshingRoutes={ws.tripActions.refreshingRoutes}
      onOpenFlightManager={ws.openFlightModal}
      onSaveExtraTransports={extraTransports => ws.updateTrip(prev => ({ ...prev, extraTransports }))}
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
      onRefreshAllRealRoutes={ws.tripActions.handleRefreshAllRealRoutes}
      onOpenAddExpense={ws.openAddExpense}
      onJumpToDay={(dayId) => {
        ws.setSelectedDayId(dayId);
        router.push(`/trip/${encodeURIComponent(trip.id)}/plan`);
      }}
    />
  );
}
