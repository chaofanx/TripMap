import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight, ArrowRightLeft, CalendarCheck2, ChartNoAxesColumn, ChartPie, Check, Copy,
  Download, MapPin, Pencil, Plus, ReceiptText, Users, Wallet, X,
} from 'lucide-react';
import { Glass } from '@/components/glass/glass';
import { ExpenseCategoryIcon } from '@/components/icons/TripIcons';
import type {
  ExpenseCategory, TripBookingItem, TripExpense, TripPlan, TripSettlement, TripTraveler,
} from '@/types/trip';
import {
  buildExpensePrefillFromBooking,
  calcBudgetEstimate, calcDailyExpenseStats, calcExpenseCategoryStats,
  EXPENSE_CATEGORY_META, expenseDayKey, exportExpensesCsv, findUnrecordedBookedItems, formatMoney,
  groupExpensesByDate, SPLIT_MODE_LABELS,
  type BudgetEstimateSummary, type DailyExpenseStat, type ExpenseCategoryStat, type ExpensePrefill,
} from '@/utils/expense';
import {
  computeSmartSplit, createDefaultTravelers, formatSettlementShareText,
  pickTravelerColor, resolveExpenseSplits, TRAVELER_PALETTE, type SmartSplitSummary,
} from '@/utils/expenseSplit';

export interface CostsViewProps {
  trip: TripPlan;
  currentUser?: { id: string; displayName: string } | null;
  onUpdateTravelers: (travelers: TripTraveler[], travelersCount: number) => void;
  onAddSettlement: (settlement: TripSettlement) => void;
  onRemoveSettlement: (settlementId: string) => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onOpenEditExpense: (expense: TripExpense) => void;
  onSelectPlace?: (placeId: string) => void;
  onOpenTravelerManager?: () => void;
  onQuickImportBookings?: (bookings: TripBookingItem[]) => Promise<void>;
}

const card = 'min-w-0 rounded-3xl p-4 sm:p-5 space-y-4';
const heading = 'flex items-center gap-2 text-sm font-bold text-slate-900 [&>svg]:size-4 [&>svg]:text-[#4A6FA5]';
const button = 'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-default';
const secondary = `${button} glass-btn`;
const muted = 'text-xs text-slate-500';
const money = (amount: number) => `¥${formatMoney(amount)}`;

function Pill({ active, onClick, children }: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`${button} ${active ? 'glass-btn-active' : 'glass-btn'}`}>
      {children}
    </button>
  );
}

function Avatar({ traveler }: { traveler: TripTraveler }) {
  return (
    <span aria-hidden="true" className="inline-grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold text-white"
      style={{ backgroundColor: traveler.color }}>
      {Array.from(traveler.name)[0]}
    </span>
  );
}

function TravelerBar({
  trip,
  currentUser,
  onUpdateTravelers,
  onOpenTravelerManager,
}: Pick<CostsViewProps, 'trip' | 'currentUser' | 'onUpdateTravelers' | 'onOpenTravelerManager'>) {
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editColor, setEditColor] = useState(TRAVELER_PALETTE[0]);

  const travelers = trip.travelers ?? [];
  const update = (next: TripTraveler[]) => onUpdateTravelers(next, Math.max(1, next.length));

  const add = (value: string, userId?: string, remark?: string) => {
    const trimmed = value.trim();
    if (!trimmed || travelers.length >= 100) return;
    update([...travelers, {
      id: `trv_${crypto.randomUUID()}`,
      name: trimmed.slice(0, 100),
      color: pickTravelerColor(travelers.length),
      note: remark?.trim().slice(0, 200) || undefined,
      userId,
    }]);
    if (!userId) {
      setName('');
      setNote('');
    }
  };

  const startEdit = (t: TripTraveler) => {
    if (editingId === t.id) {
      setEditingId(null);
      return;
    }
    setEditingId(t.id);
    setEditName(t.name);
    setEditNote(t.note || '');
    setEditColor(t.color || TRAVELER_PALETTE[0]);
  };

  const saveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    const trimmed = editName.trim();
    if (!trimmed) return;
    update(
      travelers.map((t) =>
        t.id === editingId
          ? {
              ...t,
              name: trimmed.slice(0, 100),
              note: editNote.trim().slice(0, 200) || undefined,
              color: editColor,
            }
          : t
      )
    );
    setEditingId(null);
  };

  return (
    <div className="space-y-3 border-t border-slate-900/6 pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Users className="size-4 text-[#4A6FA5]" />同行人
        </span>
        {travelers.map((t) => {
          const isEditing = editingId === t.id;
          return (
            <span
              key={t.id}
              className={`inline-flex items-center gap-1 rounded-full border p-1 transition ${
                isEditing
                  ? 'border-[#4A6FA5]/50 bg-[#4A6FA5]/10'
                  : 'border-white/75 bg-white/55 hover:bg-white/80'
              }`}
            >
              <button
                type="button"
                onClick={() => startEdit(t)}
                title="点击编辑昵称、备注与色标"
                className="inline-flex items-center gap-1.5 pr-1 cursor-pointer text-left"
              >
                <Avatar traveler={t} />
                <span className="max-w-28 truncate font-medium text-slate-800">{t.name}</span>
                {t.note && (
                  <span className="max-w-24 truncate text-[10px] text-slate-500">
                    · {t.note}
                  </span>
                )}
                <Pencil className="size-3 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                className="cursor-pointer rounded-full p-1 text-slate-400 hover:bg-white hover:text-rose-600"
                aria-label={`移除${t.name}`}
                onClick={() => {
                  if (editingId === t.id) setEditingId(null);
                  update(travelers.filter((member) => member.id !== t.id));
                }}
              >
                <X className="size-3" />
              </button>
            </span>
          );
        })}
        {!travelers.length && (
          <button
            type="button"
            className={secondary}
            onClick={() => update(createDefaultTravelers(trip.travelersCount, currentUser))}
          >
            快速初始化同行人 ({Math.min(20, Math.max(1, trip.travelersCount))}人)
          </button>
        )}
        {travelers.length < 100 && (
          <>
            <form
              className="tripmap-glass-input inline-flex items-center rounded-full pl-3 pr-1 gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                add(name, undefined, note);
              }}
            >
              <input
                className="w-20 sm:w-24 bg-transparent py-1.5 outline-none"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label="添加同行人昵称"
                placeholder="昵称"
              />
              <span className="h-3.5 w-px bg-slate-300/80" aria-hidden="true" />
              <input
                className="w-20 sm:w-28 bg-transparent py-1.5 outline-none text-slate-600 placeholder:text-slate-400"
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                aria-label="同行人备注"
                placeholder="备注(选填)"
              />
              <button
                type="submit"
                disabled={!name.trim()}
                aria-label="确认添加同行人"
                className="cursor-pointer rounded-full bg-[#4A6FA5]/12 p-1 text-[#4A6FA5] disabled:opacity-45"
              >
                <Plus className="size-4" />
              </button>
            </form>
            {currentUser && !travelers.some((t) => t.userId === currentUser.id) && (
              <button
                type="button"
                className={secondary}
                onClick={() => add(currentUser.displayName, currentUser.id)}
              >
                <Plus className="size-3" />添加我
              </button>
            )}
          </>
        )}
        {onOpenTravelerManager && (
          <button
            type="button"
            onClick={onOpenTravelerManager}
            className={`${secondary} ml-auto`}
          >
            <Pencil className="size-3" />管理同行人
          </button>
        )}
      </div>

      {/* Inline Editor for Selected Traveler */}
      {editingId && (
        <form
          onSubmit={saveEdit}
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#4A6FA5]/25 bg-white/65 px-3 py-2.5"
        >
          <div className="flex items-center gap-1">
            {TRAVELER_PALETTE.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setEditColor(hex)}
                aria-label={`选择色标 ${hex}`}
                className={`size-5 rounded-full cursor-pointer transition ${
                  editColor === hex
                    ? 'ring-2 ring-slate-900 ring-offset-1 scale-110'
                    : 'opacity-70 hover:opacity-100'
                }`}
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>
          <input
            type="text"
            maxLength={100}
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="同行人昵称"
            className="tripmap-glass-input w-28 sm:w-36 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-900"
          />
          <input
            type="text"
            maxLength={200}
            value={editNote}
            onChange={(e) => setEditNote(e.target.value)}
            placeholder="备注（如：开车 / 管账 / 不吃辣）"
            className="tripmap-glass-input flex-1 min-w-[140px] rounded-xl px-2.5 py-1.5 text-xs text-slate-700"
          />
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className={secondary}
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!editName.trim()}
              className={`${button} glass-btn-primary`}
            >
              <Check className="size-3.5" />保存
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Progress({ percent, color }: { percent: number; color: string }) {
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-900/6">
      <span className="block h-full rounded-full transition-all" style={{ width: `${Math.min(100, percent)}%`, backgroundColor: color }} />
    </span>
  );
}

function SummaryCards({ trip, total, top, budget, summary }: {
  trip: TripPlan;
  total: number;
  top?: ExpenseCategoryStat;
  budget: BudgetEstimateSummary;
  summary: SmartSplitSummary;
}) {
  const estimated = budget.grandTotal;
  const usage = estimated ? Math.round(total / estimated * 100) : 0;
  const over = estimated > 0 && total > estimated;
  const pending = summary.transfers.reduce((sum, t) => sum + t.amount, 0);
  const value = 'text-xl sm:text-2xl font-bold tracking-tight text-slate-900 wrap-anywhere';
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <Glass className={`${card} bg-linear-to-br from-[#4A6FA5]/15 to-white/45`}>
        <h2 className={heading}><Wallet />实际总支出</h2>
        <p className={`${value} ${over ? 'text-rose-600' : ''}`}>{money(total)}</p>
        {estimated ? (
          <div className="space-y-2">
            <p className={over ? 'text-rose-600' : muted}>
              预算占比 {usage}% · {over ? `超支 ${money(total - estimated)}` : `预估 ${money(estimated)}`}
            </p>
            <Progress percent={usage} color={over ? '#E05D5D' : '#4A6FA5'} />
          </div>
        ) : <p className={muted}>暂无预算预估</p>}
      </Glass>
      <Glass className={card}>
        <h2 className={heading}><Users />人均消费</h2>
        <p className={value}>{money(total / Math.max(1, trip.travelersCount))}</p>
        <p className={muted}>{trip.travelersCount} 人 · 人均预估 {money(budget.perPerson)}</p>
      </Glass>
      <Glass className={card}>
        <h2 className={heading}><ReceiptText />账单笔数</h2>
        <p className={value}>{trip.expenses?.length ?? 0} 笔</p>
        <p className={muted}>{top ? `最高 · ${top.label} ${money(top.amount)}` : '暂无消费记录'}</p>
      </Glass>
      <Glass className={card}>
        <h2 className={heading}><ArrowRightLeft />待结清转账</h2>
        <p className={value}>{pending ? `${summary.transfers.length} 笔` : summary.assignedCount ? '已全部结清' : '暂无分账'}</p>
        <p className={muted}>{pending ? `总待结金额 ${money(pending)}` : `已结清 ${money(summary.settledTotal)}`}</p>
      </Glass>
    </div>
  );
}

function CategoryChart({ stats, total, selected, onSelect }: {
  stats: ExpenseCategoryStat[];
  total: number;
  selected?: ExpenseCategory;
  onSelect: (category: ExpenseCategory) => void;
}) {
  const active = stats.find((s) => s.category === selected);
  let offset = 0;
  return (
    <Glass className={card}>
      <h2 className={heading}><ChartPie />消费类型统计</h2>
      <div className="flex flex-col sm:flex-row items-center gap-4 min-h-48">
        <div className="relative size-36 shrink-0">
          <svg viewBox="0 0 120 120" className="size-full -rotate-90" fill="none" strokeWidth={13}>
            <title>消费占比，选择分类筛选账单</title>
            <circle cx={60} cy={60} r={50} stroke="#94a3b826" />
            {stats.map((s) => {
              const start = offset;
              const length = total ? 100 * s.amount / total : 0;
              offset += length;
              return (
                <circle key={s.category} cx={60} cy={60} r={50} pathLength={100}
                  stroke={s.color} strokeDashoffset={-start}
                  strokeDasharray={`${stats.length > 1 ? length - Math.min(length / 4, 0.65) : length} 100`}
                  className="cursor-pointer transition-all hover:stroke-[16]"
                  opacity={active && active !== s ? 0.25 : 1}
                  role="button" tabIndex={0} aria-pressed={active === s} aria-label={`筛选${s.label}`}
                  onClick={() => onSelect(s.category)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelect(s.category);
                    }
                  }}>
                  <title>{s.label} · {s.percent}% · {money(s.amount)}</title>
                </circle>
              );
            })}
          </svg>
          <div className="absolute inset-5 flex flex-col items-center justify-center gap-1 text-center pointer-events-none">
            <span className={muted}>{active?.label ?? '总支出'}</span>
            <strong className="max-w-full wrap-anywhere text-sm text-slate-900">{money(active?.amount ?? total)}</strong>
          </div>
        </div>
        <div className="w-full min-w-0 space-y-1">
          {!stats.length && <p className={muted}>记一笔后查看分类占比</p>}
          {stats.map((s) => (
            <button key={s.category} type="button" onClick={() => onSelect(s.category)}
              aria-pressed={s === active}
              className="block w-full space-y-1.5 rounded-xl p-2 cursor-pointer hover:bg-white/45 aria-pressed:bg-white/75">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
                <strong>{s.label}</strong><span className={muted}>{s.count} 笔 · {s.percent}%</span>
                <strong className="ml-auto">{money(s.amount)}</strong>
              </span>
              <Progress color={s.color} percent={s.percent} />
            </button>
          ))}
        </div>
      </div>
    </Glass>
  );
}

function DailyChart({ days }: { days: DailyExpenseStat[] }) {
  const peak = Math.max(0, ...days.map((d) => d.total));
  return (
    <Glass className={`${card} flex flex-col`}>
      <h2 className={heading}><ChartNoAxesColumn />按日支出趋势</h2>
      <div className="flex flex-1 items-end overflow-x-auto">
        {!days.length && <p className="m-auto text-slate-500">暂无每日支出</p>}
        {days.map((day) => (
          <div key={day.key} className="group flex-1 min-w-16 text-center"
            title={`${day.date || day.label} · ${day.count} 笔 · ${money(day.total)}`}>
            <div className="flex h-40 flex-col items-center justify-end gap-1 border-b border-slate-300/60 bg-[linear-gradient(to_top,rgba(148,163,184,.14)_1px,transparent_1px)] bg-size-[100%_25%]">
              <span className="text-[11px] font-semibold text-[#2E4D7B]">{money(day.total)}</span>
              <div className="w-1/2 max-w-10 rounded-t-lg bg-linear-to-t from-[#4A6FA5]/55 to-[#4A6FA5] transition-opacity group-hover:opacity-75"
                style={{ height: peak ? `${day.total / peak * 82}%` : 0, minHeight: day.total ? 2 : 0 }} />
            </div>
            <p className="pt-2 font-semibold">{day.label}</p>
            <p className="h-4 truncate text-[11px] text-slate-500">{day.subLabel}</p>
          </div>
        ))}
      </div>
    </Glass>
  );
}

function Balances({ summary }: { summary: SmartSplitSummary }) {
  return (
    <Glass className={card}>
      <h2 className={heading}><Users />成员收支看板</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-right whitespace-nowrap">
          <thead className={muted}>
            <tr>
              <th className="text-left pb-2">同行人</th>
              {['实付总额', '实际消费', '净收支'].map((item) => (
                <th key={item} className="pl-2 pb-2 font-medium">{item}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.balances.map(({ traveler, paid, consumed, net }) => (
              <tr key={traveler.id} className="border-t border-slate-900/6">
                <th className="flex items-center gap-1.5 py-3 text-left">
                  <Avatar traveler={traveler} />
                  <div className="min-w-0">
                    <span className="block max-w-28 truncate font-semibold text-slate-900" title={traveler.name}>{traveler.name}</span>
                    {traveler.note && (
                      <span className="block max-w-28 truncate text-[10px] font-normal text-slate-400" title={traveler.note}>
                        {traveler.note}
                      </span>
                    )}
                  </div>
                </th>
                <td className="pl-2">{money(paid)}</td>
                <td className="pl-2">{money(consumed)}</td>
                <td className="pl-2">
                  <span className={`inline-block rounded-full px-2 py-1 text-[11px] font-semibold ${
                    net > 0 ? 'bg-emerald-500/10 text-emerald-700' : net < 0 ? 'bg-rose-500/10 text-rose-600' : 'bg-slate-500/10 text-slate-500'
                  }`}>
                    {net > 0 ? `应收 +${money(net)}` : net < 0 ? `应付 -${money(-net)}` : '已结平'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Glass>
  );
}

type MemberLookup = Map<string, TripTraveler>;

function Settlements({ trip, summary, members, onAddSettlement, onRemoveSettlement, showUnassigned }: Pick<CostsViewProps, 'trip' | 'onAddSettlement' | 'onRemoveSettlement'> & {
  summary: SmartSplitSummary;
  members: MemberLookup;
  showUnassigned: () => void;
}) {
  const [toast, setToast] = useState('');
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatSettlementShareText(trip, summary));
      setToast('结算单已复制');
    } catch {
      setToast('复制失败，请检查剪贴板权限');
    }
  };
  const transfer = ({ fromId, toId, amount }: Pick<TripSettlement, 'fromId' | 'toId' | 'amount'>) => (
    <>
      <span className="flex flex-1 min-w-0 items-center gap-1.5">
        <span className="truncate">{members.get(fromId)?.name}</span>
        <ArrowRight className="size-3.5 shrink-0 text-[#4A6FA5]" aria-label="转给" />
        <span className="truncate">{members.get(toId)?.name}</span>
      </span>
      <strong className="text-slate-900">{money(amount)}</strong>
    </>
  );
  return (
    <Glass className={card}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className={heading}><ArrowRightLeft />智能分账结算方案</h2>
        <div className="relative">
          <button type="button" className={secondary} onClick={copy}>
            <Copy className="size-3.5" />复制结算单
          </button>
          {toast && (
            <div role="status" className="absolute top-full right-0 z-10 mt-1 w-max max-w-52 rounded-xl bg-slate-800 px-3 py-2 text-white shadow-lg">{toast}</div>
          )}
        </div>
      </div>
      {summary.unassignedCount > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-400/12 px-3 py-2 text-amber-800">
          <span>{summary.unassignedCount} 笔账单未指定付款人，未计入分账。</span>
          <button type="button" onClick={showUnassigned} className="shrink-0 font-semibold underline underline-offset-2 cursor-pointer">去指定</button>
        </div>
      )}
      {!summary.transfers.length && (
        <p className="flex items-center justify-center gap-1.5 py-6 text-slate-500">
          <Check className="size-4 text-emerald-600" />{summary.assignedCount ? '已全部结清' : '暂无待结清转账'}
        </p>
      )}
      <div className="divide-y divide-slate-900/6">
        {summary.transfers.map((t) => (
          <div className="flex items-center gap-2 py-2.5" key={`${t.fromId}_${t.toId}`}>
            {transfer(t)}
            <button type="button" className={secondary}
              onClick={() => onAddSettlement({ ...t, id: `stl_${crypto.randomUUID()}`, settledAt: Date.now() })}>
              标记已结清
            </button>
          </div>
        ))}
      </div>
      {Boolean(trip.settlements?.length) && (
        <details className="border-t border-slate-900/6 pt-3">
          <summary className="cursor-pointer text-slate-500">已结清记录 · {trip.settlements?.length} 笔 · {money(summary.settledTotal)}</summary>
          {trip.settlements?.slice().sort((a,b) => b.settledAt - a.settledAt).map((s) => (
            <div key={s.id} className="flex items-center gap-2 pt-3">
              <span className="hidden sm:block text-slate-500">{new Date(s.settledAt).toLocaleDateString('zh-CN')}</span>
              {transfer(s)}
              <button type="button" className={secondary} onClick={() => onRemoveSettlement(s.id)}>撤销</button>
            </div>
          ))}
        </details>
      )}
    </Glass>
  );
}

interface Filters {
  category?: ExpenseCategory;
  payer?: string;
  participant?: string;
  unassigned?: boolean;
  day?: string;
}

function Ledger({ trip, members, stats, days, filters, onFilter, onOpenEditExpense, onSelectPlace }: Pick<CostsViewProps, 'trip' | 'onOpenEditExpense' | 'onSelectPlace'> & {
  members: MemberLookup;
  stats: ExpenseCategoryStat[];
  days: DailyExpenseStat[];
  filters: Filters;
  onFilter: (filters: Filters) => void;
}) {
  const places = new Map(trip.places.map((p) => [p.id, p.name]));
  const entries = (expense: TripExpense) => expense.paidBy ? resolveExpenseSplits(expense, trip.travelers ?? []) : [];
  const filtered = (trip.expenses ?? []).filter((e) =>
    (!filters.category || e.category === filters.category) &&
    (!filters.payer || e.paidBy === filters.payer) &&
    (!filters.participant || entries(e).some((s) => s.travelerId === filters.participant)) &&
    (!filters.unassigned || !e.paidBy) &&
    (!filters.day || expenseDayKey(e, trip.days) === filters.day)
  );
  const groups = groupExpensesByDate(filtered, trip.days);
  const filterRow = 'flex flex-wrap items-center gap-1.5';
  const hasFilters = Object.values(filters).some(Boolean);
  return (
    <Glass className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}><ReceiptText />账单明细 <span className={muted}>{filtered.length} 笔 · {money(groups.reduce((sum, g) => sum + g.total, 0))}</span></h2>
        <div className="flex items-center gap-2">
          {hasFilters && <button className="text-[#4A6FA5] cursor-pointer" type="button" onClick={() => onFilter({})}>清空筛选</button>}
          <select aria-label="筛选日期" value={filters.day || ''} onChange={(e) => onFilter({ ...filters, day: e.target.value })}
            className="tripmap-glass-input max-w-40 rounded-full px-3 py-1.5">
            <option value="">全部日期</option>
            {days.map((d) => <option key={d.key} value={d.key}>{d.label} {d.dayId ? d.date : d.subLabel}</option>)}
          </select>
        </div>
      </div>
      {stats.length > 0 && (
        <div className="space-y-2">
          <div className={filterRow}>
            <span className="w-10 text-slate-500">分类</span>
            <Pill active={!filters.category} onClick={() => onFilter({ ...filters, category: undefined })}>全部</Pill>
            {stats.map(({ category, label }) => (
              <Pill key={category} active={filters.category === category}
                onClick={() => onFilter({ ...filters, category: filters.category === category ? undefined : category })}>
                {label}
              </Pill>
            ))}
          </div>
          {(['payer', 'participant'] as const).map((key) => (
            (key === 'payer' || members.size > 0) && (
              <div key={key} className={filterRow}>
                <span className="w-10 text-slate-500">{key === 'payer' ? '付款人' : '参与人'}</span>
                <Pill active={!filters[key] && !(key === 'payer' && filters.unassigned)}
                  onClick={() => onFilter({ ...filters, [key]: undefined, unassigned: key === 'payer' ? false : filters.unassigned })}>
                  全部
                </Pill>
                {Array.from(members.values()).map((t) => (
                  <Pill key={t.id} active={filters[key] === t.id}
                    onClick={() => onFilter({ ...filters, [key]: filters[key] === t.id ? undefined : t.id, unassigned: false })}>
                    <span className="size-2 rounded-full" style={{ backgroundColor: t.color }} />
                    <span className="max-w-28 truncate">{t.name}</span>
                  </Pill>
                ))}
                {key === 'payer' && (
                  <Pill active={Boolean(filters.unassigned)} onClick={() => onFilter({
                    ...filters, payer: undefined, participant: undefined, unassigned: !filters.unassigned,
                  })}>仅未指定</Pill>
                )}
              </div>
            )
          ))}
        </div>
      )}
      {!filtered.length && (
        <p className="py-8 text-center text-slate-500">{hasFilters ? '没有符合筛选条件的账单' : '还没有账单，点击「记一笔」记录第一笔支出。'}</p>
      )}
      {groups.map((group) => (
        <div key={group.groupKey} className="overflow-hidden rounded-2xl border border-white/75 bg-white/30">
          <div className="flex items-center justify-between gap-2 bg-white/50 px-3 py-2 font-semibold">
            <span>{group.displayLabel} {group.dayBadge && <span className="glass-pill-sand rounded-full px-2">{group.dayBadge}</span>}</span>
            <span className="text-[#2E4D7B]">小计 {money(group.total)}</span>
          </div>
          <div className="divide-y divide-slate-900/5">
            {group.items.map((e) => {
              const meta = EXPENSE_CATEGORY_META[e.category] || EXPENSE_CATEGORY_META.other;
              const payer = e.paidBy ? members.get(e.paidBy) : undefined;
              const place = e.placeId && places.get(e.placeId);
              const mode = e.splitMode || 'equal';
              const badge = mode === 'equal' ? `${entries(e).length}人AA` : SPLIT_MODE_LABELS[mode];
              return (
                <div key={e.id} className="flex items-center gap-2 px-3 hover:bg-white/55 transition">
                  <button type="button" onClick={() => onOpenEditExpense(e)}
                    className="flex flex-1 min-w-0 cursor-pointer items-center gap-2.5 py-3 text-left">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl"
                      style={{ backgroundColor: meta.softBg, color: meta.color }}>
                      <ExpenseCategoryIcon category={e.category} customIcon={e.customIcon} />
                    </span>
                    <span className="flex flex-1 min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-slate-900">{e.note || place || meta.label}</span>
                        <span className="block truncate text-[11px] text-slate-500">{e.time} · {meta.label}{place && e.note && ` · ${place}`}</span>
                      </span>
                      {payer ? (
                        <span className="inline-flex max-w-full w-fit items-center gap-1 rounded-full bg-white/60 pr-2 text-[11px]">
                          <Avatar traveler={payer} />
                          <span className="max-w-24 truncate">{payer.name}</span>
                          <span className="shrink-0">付 · {badge}</span>
                        </span>
                      ) : <span className="text-[11px] text-amber-700">未指定付款人</span>}
                    </span>
                    <strong className="sm:min-w-24 text-right text-sm text-slate-900">{money(e.amount)}</strong>
                  </button>
                  {place && onSelectPlace && e.placeId && (
                    <button type="button" aria-label={`查看地点 ${place}`} title={place}
                      className="cursor-pointer rounded-full p-1 text-[#4A6FA5] hover:bg-white"
                      onClick={() => e.placeId && onSelectPlace(e.placeId)}>
                      <MapPin className="size-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </Glass>
  );
}

function Estimate({ budget, stats, onOpenAddExpense }: {
  budget: BudgetEstimateSummary;
  stats: ExpenseCategoryStat[];
  onOpenAddExpense: CostsViewProps['onOpenAddExpense'];
}) {
  const sections = [
    { label: '住宿', total: budget.hotelTotal, lines: budget.hotelLines, categories: ['hotel'] },
    { label: '交通', total: budget.transportGroupTotal, lines: budget.transportLines, categories: ['transport'] },
    { label: '门票餐饮', total: budget.ticketFoodTotal, lines: budget.ticketLines, categories: ['ticket', 'food'] },
  ];
  return (
    <Glass className={card}>
      <div className="flex items-center justify-between gap-2">
        <h2 className={heading}><Wallet />预算预估对比</h2>
        <strong>预估合计 {money(budget.grandTotal)}</strong>
      </div>
      {sections.map((section) => {
        const actual = stats.filter((s) => section.categories.includes(s.category)).reduce((sum, s) => sum + s.amount, 0);
        return (
          <div key={section.label} className="rounded-2xl bg-white/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900">{section.label}</h3>
              <span>预估 {money(section.total)} · 实际 {money(actual)}</span>
            </div>
            {!section.lines.length && <p className="pt-2 text-slate-500">暂无预估项目</p>}
            {section.lines.map((line) => (
              <div key={line.key} className="mt-2 flex items-center gap-2 border-t border-slate-900/6 pt-2">
                <span className="flex-1 wrap-anywhere">{line.label}</span>
                <strong>{money(line.amount)}</strong>
                <button type="button" className={secondary} onClick={() => onOpenAddExpense(line.prefill)}>转为实账</button>
              </div>
            ))}
          </div>
        );
      })}
    </Glass>
  );
}

function Dashboard({ trip, currentUser, onUpdateTravelers, onAddSettlement, onRemoveSettlement, onOpenAddExpense, onOpenEditExpense, onSelectPlace, onOpenTravelerManager, onQuickImportBookings }: CostsViewProps) {
  const [estimate, setEstimate] = useState(false);
  const [filters, setFilters] = useState<Filters>({});
  const [importingBookings, setImportingBookings] = useState(false);
  const [importError, setImportError] = useState('');
  const details = useRef<HTMLDivElement>(null);
  const budget = useMemo(() => calcBudgetEstimate(trip), [trip]);
  const unrecordedBookings = useMemo(() => findUnrecordedBookedItems(trip), [trip]);
  const unrecordedBookingsTotal = useMemo(
    () => unrecordedBookings.reduce((sum, b) => sum + (b.cost || 0), 0),
    [unrecordedBookings]
  );
  const { total, stats } = useMemo(() => calcExpenseCategoryStats(trip.expenses ?? []), [trip.expenses]);
  const days = useMemo(() => calcDailyExpenseStats(trip.expenses ?? [], trip.days), [trip.expenses, trip.days]);
  const summary = useMemo(() => computeSmartSplit(trip.travelers ?? [], trip.expenses ?? [], trip.settlements),
    [trip.travelers, trip.expenses, trip.settlements]);
  const members = useMemo(() => new Map(summary.balances.map(({ traveler }) => [traveler.id, traveler])), [summary]);
  const showDetails = () => requestAnimationFrame(() => details.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const showLedger = (next: Filters) => {
    setEstimate(false);
    setFilters(next);
    showDetails();
  };

  const handleQuickImportAll = async () => {
    if (!onQuickImportBookings || unrecordedBookings.length === 0 || importingBookings) return;
    setImportingBookings(true);
    setImportError('');
    try {
      await onQuickImportBookings(unrecordedBookings);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '导入预订费用失败，请重试');
    } finally {
      setImportingBookings(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto text-xs text-slate-700 tabular-nums">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <Glass className={card}>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="mr-auto text-xl font-bold tracking-tight text-slate-900">行程费用与智能分账</h1>
            <div className="flex gap-1 rounded-full border border-white/70 bg-white/30 p-1">
              <Pill active={!estimate} onClick={() => showLedger(filters)}>实际账本</Pill>
              <Pill active={estimate} onClick={() => { setEstimate(true); showDetails(); }}>预算预估对比</Pill>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className={secondary} disabled={!trip.expenses?.length}
                onClick={() => exportExpensesCsv(trip, trip.expenses ?? [])}>
                <Download className="size-3.5" />导出 CSV
              </button>
              <button type="button" className={`${button} glass-btn-primary px-4 py-2`} onClick={() => onOpenAddExpense()}>
                <Plus className="size-4" />记一笔
              </button>
            </div>
          </div>
          <TravelerBar
            trip={trip}
            currentUser={currentUser}
            onUpdateTravelers={onUpdateTravelers}
            onOpenTravelerManager={onOpenTravelerManager}
          />
        </Glass>
        <SummaryCards trip={trip} total={total} top={stats[0]} budget={budget} summary={summary} />
        {unrecordedBookings.length > 0 && (
          <Glass className="rounded-3xl border border-[#4A6FA5]/25 bg-[#4A6FA5]/[0.06] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarCheck2 className="size-4 text-[#4A6FA5] shrink-0" />
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    有 {unrecordedBookings.length} 笔「已预订」费用尚未计入实际账单（合计 {money(unrecordedBookingsTotal)}）
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    一键入账将自动记入账单并{trip.travelers?.length ? '默认按全员AA均摊（入账后可点击修改付款人）' : '汇总到支出统计'}
                  </p>
                </div>
              </div>
              {onQuickImportBookings && (
                <button
                  type="button"
                  disabled={importingBookings}
                  onClick={() => void handleQuickImportAll()}
                  className={`${button} glass-btn-primary px-4 py-2`}
                >
                  <Plus className="size-3.5" />
                  {importingBookings ? '正在入账…' : '一键全部计入账单'}
                </button>
              )}
            </div>
            {importError && (
              <p role="alert" className="text-xs font-medium text-rose-600">
                {importError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {unrecordedBookings.map((b) => (
                <div
                  key={b.id}
                  className="inline-flex items-center gap-2 rounded-2xl border border-white/80 bg-white/70 px-3 py-1.5 text-xs"
                >
                  <span className="max-w-44 truncate font-semibold text-slate-800">{b.title}</span>
                  <strong className="text-[#2E4D7B]">{money(b.cost || 0)}</strong>
                  <button
                    type="button"
                    onClick={() => onOpenAddExpense(buildExpensePrefillFromBooking(b, trip))}
                    className="text-[11px] font-semibold text-[#4A6FA5] hover:underline cursor-pointer"
                  >
                    选付款人入账
                  </button>
                </div>
              ))}
            </div>
          </Glass>
        )}
        <div className="grid gap-5 lg:grid-cols-2">
          <CategoryChart total={total} stats={stats} selected={filters.category}
            onSelect={(category) => showLedger({ ...filters, category: category === filters.category ? undefined : category })} />
          <DailyChart days={days} />
        </div>
        {members.size > 0 && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Balances summary={summary} />
            <Settlements trip={trip} members={members} summary={summary}
              onAddSettlement={onAddSettlement} onRemoveSettlement={onRemoveSettlement}
              showUnassigned={() => showLedger({ unassigned: true })} />
          </div>
        )}
        <div ref={details} className="scroll-mt-5">
          {estimate ? (
            <Estimate budget={budget} stats={stats} onOpenAddExpense={onOpenAddExpense} />
          ) : (
            <Ledger trip={trip} members={members} stats={stats} days={days} filters={filters}
              onFilter={setFilters} onOpenEditExpense={onOpenEditExpense} onSelectPlace={onSelectPlace} />
          )}
        </div>
      </div>
    </div>
  );
}

export const CostsView = (props: CostsViewProps) => <Dashboard key={props.trip.id} {...props} />;

export default CostsView;
