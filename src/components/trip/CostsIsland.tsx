'use client';

import { toast } from '@heroui/react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { mutateBookingsAction, saveSettlementsAction } from '@/actions/workspace';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { unit } from '@/types/currency';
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

function formatCny(amount: number): string {
  return `${unit('CNY')}${Math.round(amount).toLocaleString('zh-CN')}`;
}

export function CostsIsland() {
  const ws = useTripWorkspace();
  const router = useRouter();
  const { trip } = ws;

  const expenses = trip.expenses ?? [];
  const totalCny = expenses.reduce((sum, exp) => {
    const val = exp.fx ? exp.amount / exp.fx.rate : exp.amount;
    return sum + (Number.isFinite(val) ? val : 0);
  }, 0);
  const perPerson = totalCny / Math.max(1, trip.travelersCount || 1);

  const saveSettlements = async (settlements: TripSettlement[]) => {
    ws.setTripLocal({ ...trip, settlements });
    const res = await saveSettlementsAction(trip.id, settlements);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, settlements }, res.version);
  };

  const handleQuickImportBookings = async (bookings: TripBookingItem[]) => {
    ws.setTripLocal({ ...trip, bookings });
    const res = await mutateBookingsAction(trip.id, bookings);
    if (!res.ok) {
      toast.danger(res.message);
      return;
    }
    ws.setTripLocal({ ...trip, bookings }, res.version);
  };

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="rounded-3xl bg-surface shadow-surface border border-hairline/70 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-extrabold text-foreground">费用与 AA 结算</h1>
          <p className="text-xs text-muted mt-0.5">
            共 {expenses.length} 笔账目 · {trip.travelersCount || 1} 人同行
            {trip.exchange
              ? ` · 汇率基准 ${new Date(trip.exchange.fetchedAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-5 text-right">
          <div>
            <div className="text-[11px] text-muted">累计支出（CNY）</div>
            <div className="text-xl font-extrabold text-foreground tabular-nums">
              {formatCny(totalCny)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted">人均估算</div>
            <div className="text-base font-bold text-accent tabular-nums">
              {formatCny(perPerson)}
            </div>
          </div>
        </div>
      </header>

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
    </div>
  );
}
