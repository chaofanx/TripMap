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

  const flightCount = Number(Boolean(trip.outboundFlight?.flightNo)) +
    Number(Boolean(trip.returnFlight?.flightNo));
  const extraCount = (trip.extraTransports ?? []).length;

  const saveTransports = async (legs: TripTransportLeg[]) => {
    ws.setTripLocal({ ...trip, extraTransports: legs });
    const res = await mutateTransportsAction(trip.id, legs);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, extraTransports: legs }, res.version);
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold text-foreground">大交通与衔接</h1>
        <p className="text-xs text-muted">
          主程航班 {flightCount} 段 · 其他交通 {extraCount} 段
        </p>
      </header>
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
    </div>
  );
}
