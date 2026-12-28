'use client';

import { useRouter } from 'next/navigation';
import { TransportsView } from '@/components/TransportsView';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';

export function TransportsIsland() {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  const mainCount = Number(Boolean(trip.outboundFlight?.flightNo)) +
    Number(Boolean(trip.returnFlight?.flightNo));
  const extraCount = (trip.extraTransports ?? []).length;

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold text-foreground">大交通与衔接</h1>
        <p className="text-xs text-muted">
          主程交通 {mainCount} 段 · 其他交通 {extraCount} 段
        </p>
      </header>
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
    </div>
  );
}
