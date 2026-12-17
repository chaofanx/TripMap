import type React from 'react';
import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  MapPin,
  Plus,
  ReceiptText,
  Ticket,
  Users,
  Wallet,
} from 'lucide-react';
import {
  ExpenseCategoryIcon,
  HotelIcon,
  TaxiIcon,
} from '@/components/icons/TripIcons';
import type {
  ExpenseCategory,
  PlaceItem,
  TripExpense,
  TripPlan,
} from '@/types/trip';
import {
  calcBudgetEstimate,
  calcExpenseCategoryStats,
  EXPENSE_CATEGORY_META,
  exportExpensesCsv,
  formatMoney,
  groupExpensesByDate,
  type ExpenseCategoryStat,
  type ExpensePrefill,
} from '@/utils/expense';

interface ExpenseRingChartProps {
  stats: ExpenseCategoryStat[];
  total: number;
  count: number;
  selectedCategory: ExpenseCategory | 'all';
}

const ExpenseRingChart: React.FC<ExpenseRingChartProps> = ({
  stats,
  total,
  count,
  selectedCategory,
}) => {
  const size = 128;
  const strokeWidth = 16;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    if (total <= 0 || stats.length === 0) return [];
    let offset = 0;
    const gap = stats.length > 1 ? 2.5 : 0;
    return stats.map((s) => {
      const rawLen = (s.amount / total) * circumference;
      const len = Math.max(2, rawLen - gap);
      const seg = {
        ...s,
        dashArray: `${len} ${Math.max(0, circumference - len)}`,
        dashOffset: -offset,
      };
      offset += rawLen;
      return seg;
    });
  }, [stats, total, circumference]);

  const activeStat =
    selectedCategory !== 'all'
      ? stats.find((s) => s.category === selectedCategory)
      : null;

  return (
    <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        role="img"
        aria-label={`实际支出分类占比环形图，总支出 ¥${formatMoney(total)}`}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(148, 163, 184, 0.18)"
          strokeWidth={strokeWidth}
        />
        {segments.map((seg) => {
          const dimmed =
            selectedCategory !== 'all' && selectedCategory !== seg.category;
          return (
            <circle
              key={seg.category}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={
                selectedCategory === seg.category
                  ? strokeWidth + 2
                  : strokeWidth
              }
              strokeDasharray={seg.dashArray}
              strokeDashoffset={seg.dashOffset}
              strokeLinecap="butt"
              opacity={dimmed ? 0.28 : 0.94}
              className="transition-all duration-200"
            />
          );
        })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
        <span className="text-[10px] font-medium text-slate-500 truncate max-w-full">
          {activeStat ? activeStat.label : '总支出'}
        </span>
        <span className="text-sm font-bold text-slate-900 tabular-nums leading-tight mt-0.5">
          ¥{formatMoney(activeStat ? activeStat.amount : total)}
        </span>
        <span className="text-[10px] text-slate-400 tabular-nums mt-0.5">
          {activeStat ? `${activeStat.percent}%` : `${count} 笔`}
        </span>
      </div>
    </div>
  );
};

export interface ExpenseLedgerPanelProps {
  trip: TripPlan;
  placeById: Record<string, PlaceItem>;
  editableTravelers?: boolean;
  onUpdateTravelersCount?: (count: number) => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onOpenEditExpense: (expense: TripExpense) => void;
  onSelectPlace?: (placeId: string) => void;
}

export const ExpenseLedgerPanel: React.FC<ExpenseLedgerPanelProps> = ({
  trip,
  placeById,
  editableTravelers = false,
  onUpdateTravelersCount,
  onOpenAddExpense,
  onOpenEditExpense,
  onSelectPlace,
}) => {
  const [subTab, setSubTab] = useState<'ledger' | 'estimate'>('ledger');
  const [filterCategory, setFilterCategory] = useState<ExpenseCategory | 'all'>(
    'all'
  );

  const expenses = trip.expenses || [];
  const travelersCount = Math.max(1, trip.travelersCount || 1);

  const estimateSummary = useMemo(
    () => calcBudgetEstimate(trip, placeById),
    [trip, placeById]
  );

  const { total: actualTotal, stats: categoryStats } = useMemo(
    () => calcExpenseCategoryStats(expenses),
    [expenses]
  );

  const filteredExpenses = useMemo(() => {
    if (filterCategory === 'all') return expenses;
    return expenses.filter((e) => e.category === filterCategory);
  }, [expenses, filterCategory]);

  const groupedExpenses = useMemo(
    () => groupExpensesByDate(filteredExpenses, trip.days),
    [filteredExpenses, trip.days]
  );

  const actualPerPerson = Math.round(actualTotal / travelersCount);
  const estimateTotal = estimateSummary.grandTotal;
  const usagePercent =
    estimateTotal > 0 ? Math.round((actualTotal / estimateTotal) * 100) : 0;
  const isOverBudget = estimateTotal > 0 && actualTotal > estimateTotal;

  // Reset category filter if filtered category has no items left
  const activeFilter: ExpenseCategory | 'all' =
    filterCategory !== 'all' &&
    !categoryStats.some((s) => s.category === filterCategory)
      ? 'all'
      : filterCategory;

  return (
    <div className="space-y-3">
      {/* Hero Summary Card */}
      <div className="bg-gradient-to-br from-[#4A6FA5]/16 via-white/55 to-[#B8925A]/12 border border-white/75 shadow-[0_8px_24px_rgba(30,41,59,0.06),inset_0_1px_0_rgba(255,255,255,0.9)] text-slate-900 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-600 font-semibold inline-flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-[#4A6FA5]" />
            {subTab === 'ledger' ? '行程实际支出' : '行程预估开销'}
          </span>

          {editableTravelers && onUpdateTravelersCount ? (
            <div className="flex items-center gap-1.5 bg-white/55 border border-white/75 px-2.5 py-1 rounded-full text-xs text-slate-700">
              <Users className="w-3.5 h-3.5 text-[#4A6FA5]" />
              <span>同行</span>
              <input
                type="number"
                min={1}
                max={20}
                value={trip.travelersCount}
                onChange={(e) =>
                  onUpdateTravelersCount(
                    Math.max(1, Number(e.target.value) || 1)
                  )
                }
                aria-label="同行人数"
                className="w-9 text-center font-semibold bg-white/70 rounded-md px-1 text-slate-900 focus:outline-none"
              />
              <span>人</span>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1 bg-white/55 border border-white/75 px-2.5 py-0.5 rounded-full text-xs font-semibold text-slate-700">
              <Users className="w-3 h-3 text-[#4A6FA5]" /> {travelersCount}{' '}
              人同行
            </span>
          )}
        </div>

        {/* Big Numbers */}
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              ¥
              {formatMoney(
                subTab === 'ledger' ? actualTotal : estimateSummary.grandTotal
              )}
              <span className="text-xs font-normal text-slate-500 ml-1.5">
                总计
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
              人均 ¥
              {formatMoney(
                subTab === 'ledger' ? actualPerPerson : estimateSummary.perPerson
              )}
              {subTab === 'ledger' && expenses.length > 0 && (
                <span className="ml-2 text-slate-400">
                  · 共 {expenses.length} 笔账单
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {expenses.length > 0 && (
              <button
                type="button"
                onClick={() => exportExpensesCsv(trip, expenses)}
                title="导出账单明细为 CSV 表格"
                className="px-2.5 py-1.5 rounded-full glass-btn text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#4A6FA5]" />
                <span>CSV</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenAddExpense()}
              className="px-3.5 py-1.5 rounded-full glass-btn-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>记一笔</span>
            </button>
          </div>
        </div>

        {/* Actual vs Estimate Progress Strip */}
        {estimateTotal > 0 && (
          <div className="pt-2 border-t border-slate-900/[0.06] space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">
                已实花{' '}
                <strong className="text-slate-800 tabular-nums">
                  ¥{formatMoney(actualTotal)}
                </strong>{' '}
                / 行程预估{' '}
                <span className="tabular-nums">
                  ¥{formatMoney(estimateTotal)}
                </span>
              </span>
              <span
                className={`font-semibold tabular-nums ${
                  isOverBudget ? 'text-rose-600' : 'text-[#2E4D7B]'
                }`}
              >
                {isOverBudget
                  ? `超支 ¥${formatMoney(actualTotal - estimateTotal)}`
                  : `${usagePercent}%`}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-white/70 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, usagePercent)}%`,
                  backgroundColor: isOverBudget ? '#E05D5D' : '#4A6FA5',
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Sub-tab Segmented Control: Actual Ledger vs Trip Estimate */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/38 border border-white/65 shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)]">
        <button
          type="button"
          onClick={() => setSubTab('ledger')}
          className={`py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            subTab === 'ledger'
              ? 'glass-btn-active'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/45'
          }`}
        >
          <ReceiptText className="w-3.5 h-3.5" />
          <span>记账流水</span>
          {expenses.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-white/70 text-[#2E4D7B] tabular-nums">
              {expenses.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSubTab('estimate')}
          className={`py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            subTab === 'estimate'
              ? 'glass-btn-active'
              : 'text-slate-600 hover:text-slate-900 hover:bg-white/45'
          }`}
        >
          <Wallet className="w-3.5 h-3.5" />
          <span>行程预估</span>
          {estimateTotal > 0 && (
            <span className="text-[10px] text-slate-500 tabular-nums">
              ¥{formatMoney(estimateTotal)}
            </span>
          )}
        </button>
      </div>

      {/* SUBTAB 1: ACTUAL EXPENSE LEDGER */}
      {subTab === 'ledger' && (
        <div className="space-y-3">
          {expenses.length === 0 ? (
            <div className="bg-white/42 rounded-2xl border border-white/68 p-6 text-center space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-[#4A6FA5]/12 text-[#4A6FA5] flex items-center justify-center mx-auto">
                <ReceiptText className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-800">
                  还没有记账记录
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  随时记录餐饮、打车、伴手礼等自定义花销，自动按日汇总与分类统计。
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenAddExpense()}
                  className="px-4 py-2 rounded-full glass-btn-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  记第一笔账
                </button>
                {estimateTotal > 0 && (
                  <button
                    type="button"
                    onClick={() => setSubTab('estimate')}
                    className="px-3.5 py-2 rounded-full glass-btn text-xs font-semibold cursor-pointer"
                  >
                    从预估转入
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Category Ring Chart + Ranking Card */}
              <div className="bg-white/44 rounded-2xl border border-white/70 p-3.5 space-y-3">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                  <span>支出分类统计</span>
                  {activeFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setFilterCategory('all')}
                      className="text-[11px] font-medium text-[#4A6FA5] hover:underline cursor-pointer"
                    >
                      查看全部
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3.5">
                  <ExpenseRingChart
                    stats={categoryStats}
                    total={actualTotal}
                    count={expenses.length}
                    selectedCategory={activeFilter}
                  />

                  <div className="flex-1 min-w-0 space-y-2">
                    {categoryStats.map((st) => {
                      const active = activeFilter === st.category;
                      return (
                        <button
                          key={st.category}
                          type="button"
                          onClick={() =>
                            setFilterCategory(active ? 'all' : st.category)
                          }
                          className={`w-full text-left rounded-xl px-2 py-1 transition cursor-pointer ${
                            active
                              ? 'bg-white/80 shadow-2xs ring-1 ring-[#4A6FA5]/30'
                              : 'hover:bg-white/55'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 truncate">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: st.color }}
                              />
                              <span>{st.label}</span>
                              <span className="text-[10px] font-normal text-slate-400">
                                {st.percent}%
                              </span>
                            </span>
                            <span className="font-semibold text-slate-800 tabular-nums shrink-0">
                              ¥{formatMoney(st.amount)}
                            </span>
                          </div>
                          <div className="h-1 w-full rounded-full bg-slate-900/[0.06] mt-1 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.max(4, st.percent)}%`,
                                backgroundColor: st.color,
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Filter Pills */}
              {categoryStats.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                  <button
                    type="button"
                    onClick={() => setFilterCategory('all')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer ${
                      activeFilter === 'all' ? 'glass-btn-active' : 'glass-btn'
                    }`}
                  >
                    全部 ({expenses.length})
                  </button>
                  {categoryStats.map((st) => {
                    const active = activeFilter === st.category;
                    return (
                      <button
                        key={st.category}
                        type="button"
                        onClick={() =>
                          setFilterCategory(active ? 'all' : st.category)
                        }
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 cursor-pointer ${
                          active ? 'glass-btn-active' : 'glass-btn'
                        }`}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: st.color }}
                        />
                        {st.label} ({st.count})
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Grouped Expense List */}
              <div className="space-y-2.5">
                {groupedExpenses.map((group) => (
                  <div
                    key={group.groupKey}
                    className="bg-white/44 rounded-2xl border border-white/70 overflow-hidden"
                  >
                    {/* Date Header */}
                    <div className="px-3.5 py-2 bg-white/35 border-b border-slate-900/[0.06] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          {group.displayLabel}
                        </span>
                        {group.dayBadge && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full glass-pill-sand shrink-0">
                            {group.dayBadge}
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-semibold text-[#2E4D7B] tabular-nums shrink-0">
                        小计 ¥{formatMoney(group.total)}
                      </span>
                    </div>

                    {/* Items */}
                    <div className="divide-y divide-slate-900/[0.05]">
                      {group.items.map((item) => {
                        const meta =
                          EXPENSE_CATEGORY_META[item.category] ||
                          EXPENSE_CATEGORY_META.other;
                        const linkedPlace = item.placeId
                          ? placeById[item.placeId]
                          : undefined;

                        return (
                          <div
                            key={item.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-white/55 transition"
                          >
                            <button
                              type="button"
                              onClick={() => onOpenEditExpense(item)}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <span
                                className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                                style={{
                                  backgroundColor: meta.softBg,
                                  color: meta.color,
                                }}
                              >
                                <ExpenseCategoryIcon
                                  category={item.category}
                                  customIcon={item.customIcon}
                                  className="w-4 h-4"
                                />
                              </span>

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-900 truncate">
                                    {item.note || meta.label}
                                  </span>
                                  {item.note && (
                                    <span
                                      className="text-[10px] font-semibold px-1.5 py-0.2 rounded-md shrink-0"
                                      style={{
                                        backgroundColor: meta.softBg,
                                        color: meta.softText,
                                      }}
                                    >
                                      {meta.label}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                                  {item.time && (
                                    <span className="tabular-nums shrink-0">
                                      {item.time}
                                    </span>
                                  )}
                                  {linkedPlace && !onSelectPlace && (
                                    <span className="inline-flex items-center gap-0.5 text-[#4A6FA5] truncate">
                                      <MapPin className="w-3 h-3 shrink-0" />
                                      <span className="truncate">
                                        {linkedPlace.name}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>

                            <div className="flex items-center gap-2 shrink-0">
                              {linkedPlace && onSelectPlace && (
                                <button
                                  type="button"
                                  onClick={() => onSelectPlace(linkedPlace.id)}
                                  title={`在地图中查看 ${linkedPlace.name}`}
                                  className="max-w-[92px] px-2 py-0.5 rounded-full glass-btn text-[10px] font-medium text-[#4A6FA5] inline-flex items-center gap-0.5 cursor-pointer"
                                >
                                  <MapPin className="w-3 h-3 shrink-0" />
                                  <span className="truncate">
                                    {linkedPlace.name}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenEditExpense(item)}
                                className="text-sm font-bold text-slate-900 tabular-nums cursor-pointer"
                              >
                                ¥{formatMoney(item.amount)}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* SUBTAB 2: TRIP AUTO-ESTIMATE (with 1-click convert to expense) */}
      {subTab === 'estimate' && (
        <div className="space-y-3">
          {/* Hotel Estimate */}
          <div className="bg-white/42 rounded-2xl border border-white/68 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <HotelIcon className="w-3.5 h-3.5 text-[#4A6FA5]" />
                住宿开销（按晚累计）
              </span>
              <span className="text-[#2E4D7B] tabular-nums">
                ¥{formatMoney(estimateSummary.hotelTotal)}
              </span>
            </div>
            {estimateSummary.hotelLines.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                暂未指定每晚入住酒店或未填写每晚房价
              </p>
            ) : (
              estimateSummary.hotelLines.map((line) => (
                <div
                  key={line.key}
                  className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1.5 border-t border-slate-900/[0.06]"
                >
                  <span className="truncate">{line.label}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-semibold tabular-nums">
                      ¥{formatMoney(line.amount)}
                    </span>
                    {line.amount > 0 && (
                      <button
                        type="button"
                        onClick={() => onOpenAddExpense(line.prefill)}
                        title="按此预估记入实际账单"
                        className="px-2 py-0.5 rounded-full glass-btn text-[10px] font-semibold text-[#2E4D7B] inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        记入
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Transport Estimate */}
          <div className="bg-white/42 rounded-2xl border border-white/68 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <TaxiIcon className="w-3.5 h-3.5 text-[#4A6FA5]" />
                交通与大交通开销
              </span>
              <span className="text-[#2E4D7B] tabular-nums">
                ¥{formatMoney(estimateSummary.transportGroupTotal)}
              </span>
            </div>
            {estimateSummary.transportLines.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                点击每日路线连线上的耗时可展开填写机票/高铁/打车费
              </p>
            ) : (
              estimateSummary.transportLines.map((line) => (
                <div
                  key={line.key}
                  className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1.5 border-t border-slate-900/[0.06]"
                >
                  <span className="truncate">{line.label}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-semibold tabular-nums">
                      ¥{formatMoney(line.amount)}
                    </span>
                    {line.amount > 0 && (
                      <button
                        type="button"
                        onClick={() => onOpenAddExpense(line.prefill)}
                        title="按此预估记入实际账单"
                        className="px-2 py-0.5 rounded-full glass-btn text-[10px] font-semibold text-[#2E4D7B] inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        记入
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Ticket & Food Estimate */}
          <div className="bg-white/42 rounded-2xl border border-white/68 p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
              <span className="inline-flex items-center gap-1.5">
                <Ticket className="w-3.5 h-3.5 text-[#4A6FA5]" />
                门票与美食预算
              </span>
              <span className="text-[#2E4D7B] tabular-nums">
                ¥{formatMoney(estimateSummary.ticketFoodTotal)}
              </span>
            </div>
            {estimateSummary.ticketLines.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                在地点详情卡片填写门票或人均餐饮后自动汇总
              </p>
            ) : (
              estimateSummary.ticketLines.map((line) => (
                <div
                  key={line.key}
                  className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1.5 border-t border-slate-900/[0.06]"
                >
                  <span className="truncate">{line.label}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-semibold tabular-nums">
                      ¥{formatMoney(line.amount)}
                    </span>
                    {line.amount > 0 && (
                      <button
                        type="button"
                        onClick={() => onOpenAddExpense(line.prefill)}
                        title="按此预估记入实际账单"
                        className="px-2 py-0.5 rounded-full glass-btn text-[10px] font-semibold text-[#2E4D7B] inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        记入
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
