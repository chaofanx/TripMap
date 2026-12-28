'use client';

import { TransportsView } from '@/components/TransportsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { navigateTripUrl } from '@/utils/tripRoute';

export function TransportsIsland() {
  const ws = useTripWorkspace();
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
        navigateTripUrl(`/trip/${encodeURIComponent(trip.id)}/plan`);
      }}
    />
  );
}
