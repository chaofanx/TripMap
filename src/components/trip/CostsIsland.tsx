'use client';

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { unit } from '@/types/currency';
import { ledgerTotal } from '@/utils/ledger';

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

  const expenses = trip.expenses ?? [];
  const total = ledgerTotal(trip);
  const perPerson = total / Math.max(1, trip.travelers?.length || trip.travelersCount || 1);
  const currency = trip.exchange?.currency ?? 'CNY';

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
            <div className="text-[11px] text-muted">累计支出（{currency}）</div>
            <div className="text-xl font-extrabold text-foreground tabular-nums">
              {unit(currency)}{total.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted">人均估算</div>
            <div className="text-base font-bold text-accent tabular-nums">
              {unit(currency)}{perPerson.toFixed(2)}
            </div>
          </div>
        </div>
      </header>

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
    </div>
  );
}
