import { notFound } from 'next/navigation';
import { requireServerSession } from '@server/nextAuth.ts';
import { getExchangeRates } from '@server/services/exchange.ts';
import { loadSingleTrip } from '@server/storage.ts';
import { CostsIsland } from '@/components/trip/CostsIsland';
import { unit } from '@/types/currency';

export const dynamic = 'force-dynamic';

function formatCny(amount: number): string {
  return `${unit('CNY')}${Math.round(amount).toLocaleString('zh-CN')}`;
}

export default async function TripCostsPage({
  params,
}: {
  params: Promise<{ tripId: string }>;
}) {
  const { tripId: rawTripId } = await params;
  const tripId = decodeURIComponent(rawTripId);
  const session = await requireServerSession(`/trip/${encodeURIComponent(tripId)}/costs`);

  const [loaded, rates] = await Promise.all([
    loadSingleTrip(session.user.id, tripId),
    getExchangeRates(false),
  ]);
  if (!loaded) notFound();

  const expenses = loaded.trip.expenses ?? [];
  const totalCny = expenses.reduce((sum, exp) => {
    const val = exp.fx ? exp.amount / exp.fx.rate : exp.amount;
    return sum + (Number.isFinite(val) ? val : 0);
  }, 0);
  const perPerson = totalCny / Math.max(1, loaded.trip.travelersCount || 1);

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
      <header className="rounded-3xl bg-surface shadow-surface border border-hairline/70 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-extrabold text-foreground">费用与 AA 结算</h1>
          <p className="text-xs text-muted mt-0.5">
            共 {expenses.length} 笔账目 · {loaded.trip.travelersCount || 1} 人同行
            {rates ? ` · 汇率基准 ${new Date(rates.fetchedAt).toLocaleDateString('zh-CN')}` : ''}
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

      <CostsIsland />
    </div>
  );
}
