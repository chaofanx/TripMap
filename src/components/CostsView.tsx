import { Button, Input, Surface, toast } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { Bar, BarChart, CartesianGrid, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight, ArrowRightLeft, CalendarCheck2, ChartNoAxesColumn, ChartPie, Check, Copy,
  Download, MapPin, Pencil, Plus, ReceiptText, Users, Wallet, X,
} from 'lucide-react';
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
const muted = 'text-xs text-slate-500';
const money = (amount: number) => `¥${formatMoney(amount)}`;

function Pill({ active, onClick, children }: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button type="button" onPress={onClick} aria-pressed={active}
      variant={active ? 'primary' : 'secondary'} size="sm">
      {children}
    </Button>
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
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => startEdit(t)}
                aria-label="点击编辑昵称、备注与色标"
                className="inline-flex items-center gap-1.5 pr-1 text-left"
              >
                <Avatar traveler={t} />
                <span className="max-w-28 truncate font-medium text-slate-800">{t.name}</span>
                {currentUser?.id && t.userId === currentUser.id && (
                  <span className="rounded-full bg-[#4A6FA5]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#2E4D7B]">
                    我
                  </span>
                )}
                {t.note && (
                  <span className="max-w-24 truncate text-[10px] text-slate-500">
                    · {t.note}
                  </span>
                )}
                <Pencil className="size-3 text-slate-400 shrink-0" />
              </Button>
              {!t.userId && (
                <Button variant="danger-soft" isIconOnly size="sm"
                  type="button"
                  className="p-1 text-slate-400 hover:bg-white hover:text-rose-600 min-w-0"
                  aria-label={`移除${t.name}`}
                  onPress={() => {
                    if (editingId === t.id) setEditingId(null);
                    update(travelers.filter((member) => member.id !== t.id));
                  }}
                >
                  <X className="size-3" />
                </Button>
              )}
            </span>
          );
        })}
        {!travelers.length && (
          <Button
            type="button"
            variant="secondary" size="sm"
            onPress={() => update(createDefaultTravelers(trip.travelersCount, currentUser))}
          >
            快速初始化同行人 ({Math.min(20, Math.max(1, trip.travelersCount))}人)
          </Button>
        )}
        {travelers.length < 100 && (
          <>
            <form
              className="bg-field shadow-field inline-flex items-center rounded-full pl-3 pr-1 gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                add(name, undefined, note);
              }}
            >
              <Input
                className="w-20 sm:w-24 outline-none"
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-label="添加同行人昵称"
                placeholder="昵称"
              />
              <span className="h-3.5 w-px bg-slate-300/80" aria-hidden="true" />
              <Input
                className="w-20 sm:w-28 outline-none"
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                aria-label="同行人备注"
                placeholder="备注(选填)"
              />
              <Button variant="ghost" isIconOnly size="sm"
                type="submit"
                isDisabled={!name.trim()}
                aria-label="确认添加同行人"
                className="bg-[#4A6FA5]/12 hover:bg-[#4A6FA5]/22 p-1 text-[#4A6FA5] min-w-0"
              >
                <Plus className="size-4" />
              </Button>
            </form>
            {currentUser && !travelers.some((t) => t.userId === currentUser.id) && (
              <Button
                type="button"
                variant="secondary" size="sm"
                onPress={() => add(currentUser.displayName, currentUser.id)}
              >
                <Plus className="size-3" />添加我
              </Button>
            )}
          </>
        )}
        {onOpenTravelerManager && (
          <Button
            type="button"
            onPress={onOpenTravelerManager}
            variant="secondary"
            size="sm"
            className="ml-auto"
          >
            <Pencil className="size-3" />管理同行人
          </Button>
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
              <Button variant="ghost" isIconOnly size="sm"
                key={hex}
                type="button"
                onPress={() => setEditColor(hex)}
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
          <Input
            type="text"
            maxLength={100}
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="同行人昵称"
            className="w-28 sm:w-36 px-2.5 text-xs font-semibold"
          />
          <Input
            type="text"
            maxLength={200}
            value={editNote}
            onChange={(e) => setEditNote(e.target.value)}
            placeholder="备注（如：开车 / 管账 / 不吃辣）"
            className="flex-1 min-w-[140px] px-2.5 text-xs"
          />
          <div className="flex items-center gap-1.5 ml-auto">
            <Button
              type="button"
              onPress={() => setEditingId(null)}
              variant="secondary" size="sm"
            >
              取消
            </Button>
            <Button
              type="submit"
              isDisabled={!editName.trim()}
              variant="primary" size="sm"
            >
              <Check className="size-3.5" />保存
            </Button>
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
      <Surface className={`${card} bg-linear-to-br from-[#4A6FA5]/15 to-white/45`}>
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
      </Surface>
      <Surface className={card}>
        <h2 className={heading}><Users />人均消费</h2>
        <p className={value}>{money(total / Math.max(1, trip.travelersCount))}</p>
        <p className={muted}>{trip.travelersCount} 人 · 人均预估 {money(budget.perPerson)}</p>
      </Surface>
      <Surface className={card}>
        <h2 className={heading}><ReceiptText />账单笔数</h2>
        <p className={value}>{trip.expenses?.length ?? 0} 笔</p>
        <p className={muted}>{top ? `最高 · ${top.label} ${money(top.amount)}` : '暂无消费记录'}</p>
      </Surface>
      <Surface className={card}>
        <h2 className={heading}><ArrowRightLeft />待结清转账</h2>
        <p className={value}>{pending ? `${summary.transfers.length} 笔` : summary.assignedCount ? '已全部结清' : '暂无分账'}</p>
        <p className={muted}>{pending ? `总待结金额 ${money(pending)}` : `已结清 ${money(summary.settledTotal)}`}</p>
      </Surface>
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

  return (
    <Surface className={card}>
      <h2 className={heading}><ChartPie />消费类型统计</h2>
      <div className="flex flex-col sm:flex-row items-center gap-4 min-h-48">
        <div className="relative size-36 shrink-0">
          <PieChart width={144} height={144}>
            <Pie data={stats.map(s => ({ ...s, fill: s.color, opacity: active && active !== s ? 0.25 : 1 }))}
              dataKey="amount" nameKey="label" startAngle={90} endAngle={-270}
              innerRadius={51} outerRadius={68} stroke="transparent" paddingAngle={1}
              isAnimationActive={false} className="cursor-pointer"
              onClick={(_, index) => onSelect(stats[index].category)} />
            <Tooltip formatter={value => money(Number(value))} />
          </PieChart>
          <div className="absolute inset-5 flex flex-col items-center justify-center gap-1 text-center pointer-events-none">
            <span className={muted}>{active?.label ?? '总支出'}</span>
            <strong className="max-w-full wrap-anywhere text-sm text-slate-900">{money(active?.amount ?? total)}</strong>
          </div>
        </div>
        <div className="w-full min-w-0 space-y-1">
          {!stats.length && <p className={muted}>记一笔后查看分类占比</p>}
          {stats.map((s) => (
            <Button variant="ghost" size="sm" key={s.category} type="button" onPress={() => onSelect(s.category)}
              aria-pressed={s === active}
              className="block w-full space-y-1.5 p-2 hover:bg-white/45 aria-pressed:bg-white/75 min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
                <strong>{s.label}</strong><span className={muted}>{s.count} 笔 · {s.percent}%</span>
                <strong className="ml-auto">{money(s.amount)}</strong>
              </span>
              <Progress color={s.color} percent={s.percent} />
            </Button>
          ))}
        </div>
      </div>
    </Surface>
  );
}

function DailyChart({ days }: { days: DailyExpenseStat[] }) {
  return (
    <Surface className={`${card} flex flex-col`}>
      <h2 className={heading}><ChartNoAxesColumn />按日支出趋势</h2>
      <div className="flex flex-1 items-end overflow-x-auto">
        {!days.length && <p className="m-auto text-slate-500">暂无每日支出</p>}
        {!!days.length && (
          <div className="h-52 w-full" style={{ minWidth: days.length * 76 }}>
            <ResponsiveContainer>
              <BarChart data={days} margin={{ top: 24, right: 8, left: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 4" />
                <XAxis dataKey="label" interval={0} fontSize={12} />
                <XAxis xAxisId="date" dataKey="subLabel" interval={0} fontSize={11} axisLine={false} tickLine={false} />
                <Tooltip formatter={value => money(Number(value))}
                  labelFormatter={(label, entries) => `${label} · ${entries[0]?.payload.count} 笔`} />
                <Bar dataKey="total" name="支出" fill="#4A6FA5" maxBarSize={40} radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  <LabelList dataKey="total" position="top" fontSize={11} formatter={value => money(Number(value))} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </Surface>
  );
}

function Balances({ summary, myTravelerId }: { summary: SmartSplitSummary; myTravelerId?: string }) {
  return (
    <Surface className={card}>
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
            {summary.balances.map(({ traveler, paid, consumed, net }) => {
              const isMe = Boolean(myTravelerId && traveler.id === myTravelerId);
              return (
                <tr key={traveler.id} className={`border-t border-slate-900/6 ${isMe ? 'bg-[#4A6FA5]/[0.07]' : ''}`}>
                  <th className="flex items-center gap-1.5 py-3 pl-1 text-left">
                    <Avatar traveler={traveler} />
                    <div className="min-w-0">
                      <span className="flex items-center gap-1 font-semibold text-slate-900" title={traveler.name}>
                        <span className="max-w-24 truncate">{traveler.name}</span>
                        {isMe && (
                          <span className="rounded-full bg-[#4A6FA5]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#2E4D7B] shrink-0">
                            我
                          </span>
                        )}
                      </span>
                      {traveler.note && (
                        <span className="block max-w-28 truncate text-[10px] font-normal text-slate-400" title={traveler.note}>
                          {traveler.note}
                        </span>
                      )}
                    </div>
                  </th>
                  <td className="pl-2">{money(paid)}</td>
                  <td className="pl-2">{money(consumed)}</td>
                  <td className="pl-2 pr-1">
                    <span className={`inline-block rounded-full px-2 py-1 text-[11px] font-semibold ${
                      net > 0 ? 'bg-emerald-500/10 text-emerald-700' : net < 0 ? 'bg-rose-500/10 text-rose-600' : 'bg-slate-500/10 text-slate-500'
                    }`}>
                      {net > 0 ? `应收 +${money(net)}` : net < 0 ? `应付 -${money(-net)}` : '已结平'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Surface>
  );
}

type MemberLookup = Map<string, TripTraveler>;

function Settlements({ trip, summary, members, myTravelerId, onAddSettlement, onRemoveSettlement, showUnassigned }: Pick<CostsViewProps, 'trip' | 'onAddSettlement' | 'onRemoveSettlement'> & {
  summary: SmartSplitSummary;
  members: MemberLookup;
  myTravelerId?: string;
  showUnassigned: () => void;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatSettlementShareText(trip, summary));
      toast.success('结算单已复制');
    } catch {
      toast.danger('复制失败，请检查剪贴板权限');
    }
  };
  const myBalance = myTravelerId
    ? summary.balances.find((b) => b.traveler.id === myTravelerId)
    : undefined;
  const myOutgoing = myTravelerId
    ? summary.transfers.filter((t) => t.fromId === myTravelerId)
    : [];
  const myIncoming = myTravelerId
    ? summary.transfers.filter((t) => t.toId === myTravelerId)
    : [];
  const myActionLine = myOutgoing.length > 0
    ? `我需要转给 ${myOutgoing.map((t) => `${members.get(t.toId)?.name || '同伴'} ${money(t.amount)}`).join('、')}`
    : myIncoming.length > 0
    ? `${myIncoming.map((t) => `${members.get(t.fromId)?.name || '同伴'} 需转给我 ${money(t.amount)}`).join('、')}`
    : '';
  const transfer = ({ fromId, toId, amount }: Pick<TripSettlement, 'fromId' | 'toId' | 'amount'>) => (
    <>
      <span className="flex flex-1 min-w-0 items-center gap-1.5">
        <span className="truncate">
          {members.get(fromId)?.name}
          {myTravelerId && fromId === myTravelerId ? ' (我)' : ''}
        </span>
        <ArrowRight className="size-3.5 shrink-0 text-[#4A6FA5]" aria-label="转给" />
        <span className="truncate">
          {members.get(toId)?.name}
          {myTravelerId && toId === myTravelerId ? ' (我)' : ''}
        </span>
      </span>
      <strong className="text-slate-900">{money(amount)}</strong>
    </>
  );
  return (
    <Surface className={card}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className={heading}><ArrowRightLeft />智能分账结算方案</h2>
        <div className="relative">
          <Button type="button" variant="secondary" size="sm" onPress={copy}>
            <Copy className="size-3.5" />复制结算单
          </Button>
        </div>
      </div>
      {myBalance && summary.assignedCount > 0 && (
        <div className={`space-y-1 rounded-xl px-3 py-2 ${
          myBalance.net > 0
            ? 'bg-emerald-500/10 text-emerald-800'
            : myBalance.net < 0
            ? 'bg-rose-500/10 text-rose-700'
            : 'bg-[#4A6FA5]/10 text-[#2E4D7B]'
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span>
              {myActionLine ||
                (myBalance.net > 0
                  ? `我的净收付：应收回 ${money(myBalance.net)}`
                  : myBalance.net < 0
                  ? `我的净收付：需转出 ${money(-myBalance.net)}`
                  : '我的账目已结平')}
            </span>
            <span className="text-[11px] font-normal opacity-80">
              实付 {money(myBalance.paid)} · 消费 {money(myBalance.consumed)}
            </span>
          </div>
        </div>
      )}
      {summary.unassignedCount > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-400/12 px-3 py-2 text-amber-800">
          <span>{summary.unassignedCount} 笔账单未指定付款人，未计入分账。</span>
          <Button variant="ghost" size="sm" type="button" onPress={showUnassigned} className="shrink-0 font-semibold underline underline-offset-2">去指定</Button>
        </div>
      )}
      {!summary.transfers.length && (
        <p className="flex items-center justify-center gap-1.5 py-6 text-slate-500">
          <Check className="size-4 text-emerald-600" />{summary.assignedCount ? '已全部结清' : '暂无待结清转账'}
        </p>
      )}
      <div className="divide-y divide-slate-900/6">
        {summary.transfers.map((t) => {
          const involvesMe = Boolean(myTravelerId && (t.fromId === myTravelerId || t.toId === myTravelerId));
          return (
            <div
              className={`flex items-center gap-2 py-2.5 ${involvesMe ? 'rounded-xl bg-[#4A6FA5]/[0.07] px-2 -mx-2' : ''}`}
              key={`${t.fromId}_${t.toId}`}
            >
              {transfer(t)}
              <Button type="button" variant="secondary" size="sm"
                onPress={() => onAddSettlement({ ...t, id: `stl_${crypto.randomUUID()}`, settledAt: Date.now() })}>
                标记已结清
              </Button>
            </div>
          );
        })}
      </div>
      {Boolean(trip.settlements?.length) && (
        <details className="border-t border-slate-900/6 pt-3">
          <summary className="cursor-pointer text-slate-500">已结清记录 · {trip.settlements?.length} 笔 · {money(summary.settledTotal)}</summary>
          {trip.settlements?.slice().sort((a,b) => b.settledAt - a.settledAt).map((s) => (
            <div key={s.id} className="flex items-center gap-2 pt-3">
              <span className="hidden sm:block text-slate-500">{new Date(s.settledAt).toLocaleDateString('zh-CN')}</span>
              {transfer(s)}
              <Button type="button" variant="secondary" size="sm" onPress={() => onRemoveSettlement(s.id)}>撤销</Button>
            </div>
          ))}
        </details>
      )}
    </Surface>
  );
}

interface Filters {
  category?: ExpenseCategory;
  payer?: string;
  participant?: string;
  unassigned?: boolean;
  day?: string;
}

function Ledger({ trip, members, myTravelerId, stats, days, filters, onFilter, onOpenEditExpense, onSelectPlace }: Pick<CostsViewProps, 'trip' | 'onOpenEditExpense' | 'onSelectPlace'> & {
  members: MemberLookup;
  myTravelerId?: string;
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
    <Surface className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}><ReceiptText />账单明细 <span className={muted}>{filtered.length} 笔 · {money(groups.reduce((sum, g) => sum + g.total, 0))}</span></h2>
        <div className="flex items-center gap-2">
          {hasFilters && <Button variant="ghost" size="sm" className="text-[#4A6FA5]" type="button" onPress={() => onFilter({})}>清空筛选</Button>}
          <TripSelect aria-label="筛选日期" value={filters.day || ''} onValueChange={(nextValue) => onFilter({ ...filters, day: nextValue })}
            className="max-w-40 px-3">
            <Option value="">全部日期</Option>
            {days.map((d) => <Option key={d.key} value={d.key}>{d.label} {d.dayId ? d.date : d.subLabel}</Option>)}
          </TripSelect>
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
                    {myTravelerId && t.id === myTravelerId && (
                      <span className="text-[10px] opacity-80">我</span>
                    )}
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
            <span>{group.displayLabel} {group.dayBadge && <span className="bg-warning-soft text-warning-soft-foreground rounded-full px-2">{group.dayBadge}</span>}</span>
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
                  <Button variant="ghost" size="sm" type="button" onPress={() => onOpenEditExpense(e)}
                    className="flex flex-1 min-w-0 items-center gap-2.5 py-3 text-left">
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
                          <span className="max-w-24 truncate">
                            {payer.name}{myTravelerId && payer.id === myTravelerId ? ' (我)' : ''}
                          </span>
                          <span className="shrink-0">付 · {badge}</span>
                        </span>
                      ) : <span className="text-[11px] text-amber-700">未指定付款人</span>}
                    </span>
                    <strong className="sm:min-w-24 text-right text-sm text-slate-900">{money(e.amount)}</strong>
                  </Button>
                  {place && onSelectPlace && e.placeId && (
                    <Button variant="ghost" isIconOnly size="sm" type="button" aria-label={`查看地点 ${place}`}
                      className="p-1 text-[#4A6FA5] hover:bg-white min-w-0"
                      onPress={() => e.placeId && onSelectPlace(e.placeId)}>
                      <MapPin className="size-4" />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </Surface>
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
    <Surface className={card}>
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
                <Button type="button" variant="secondary" size="sm" onPress={() => onOpenAddExpense(line.prefill)}>转为实账</Button>
              </div>
            ))}
          </div>
        );
      })}
    </Surface>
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
  const myTravelerId = useMemo(
    () => (trip.travelers ?? []).find((t) => currentUser?.id && t.userId === currentUser.id)?.id,
    [trip.travelers, currentUser?.id]
  );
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
        <Surface className={card}>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="mr-auto text-xl font-bold tracking-tight text-slate-900">行程费用与智能分账</h1>
            <div className="flex gap-1 rounded-full border border-white/70 bg-white/30 p-1">
              <Pill active={!estimate} onClick={() => showLedger(filters)}>实际账本</Pill>
              <Pill active={estimate} onClick={() => { setEstimate(true); showDetails(); }}>预算预估对比</Pill>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" size="sm" isDisabled={!trip.expenses?.length}
                onPress={() => exportExpensesCsv(trip, trip.expenses ?? [])}>
                <Download className="size-3.5" />导出 CSV
              </Button>
              <Button type="button" variant="primary" size="sm" onPress={() => onOpenAddExpense()}>
                <Plus className="size-4" />记一笔
              </Button>
            </div>
          </div>
          <TravelerBar
            trip={trip}
            currentUser={currentUser}
            onUpdateTravelers={onUpdateTravelers}
            onOpenTravelerManager={onOpenTravelerManager}
          />
        </Surface>
        <SummaryCards trip={trip} total={total} top={stats[0]} budget={budget} summary={summary} />
        {unrecordedBookings.length > 0 && (
          <Surface className="shadow-surface rounded-3xl border border-[#4A6FA5]/25 bg-[#4A6FA5]/[0.06] p-4 space-y-3">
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
                <Button
                  type="button"
                  isDisabled={importingBookings}
                  onPress={() => void handleQuickImportAll()}
                  variant="primary" size="sm"
                >
                  <Plus className="size-3.5" />
                  {importingBookings ? '正在入账…' : '一键全部计入账单'}
                </Button>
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
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => onOpenAddExpense(buildExpensePrefillFromBooking(b, trip))}
                    className="text-[11px] font-semibold text-[#4A6FA5] hover:underline"
                  >
                    选付款人入账
                  </Button>
                </div>
              ))}
            </div>
          </Surface>
        )}
        <div className="grid gap-5 lg:grid-cols-2">
          <CategoryChart total={total} stats={stats} selected={filters.category}
            onSelect={(category) => showLedger({ ...filters, category: category === filters.category ? undefined : category })} />
          <DailyChart days={days} />
        </div>
        {members.size > 0 && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Balances summary={summary} myTravelerId={myTravelerId} />
            <Settlements trip={trip} members={members} summary={summary} myTravelerId={myTravelerId}
              onAddSettlement={onAddSettlement} onRemoveSettlement={onRemoveSettlement}
              showUnassigned={() => showLedger({ unassigned: true })} />
          </div>
        )}
        <div ref={details} className="scroll-mt-5">
          {estimate ? (
            <Estimate budget={budget} stats={stats} onOpenAddExpense={onOpenAddExpense} />
          ) : (
            <Ledger trip={trip} members={members} myTravelerId={myTravelerId} stats={stats} days={days} filters={filters}
              onFilter={setFilters} onOpenEditExpense={onOpenEditExpense} onSelectPlace={onSelectPlace} />
          )}
        </div>
      </div>
    </div>
  );
}

export const CostsView = (props: CostsViewProps) => <Dashboard key={props.trip.id} {...props} />;

export default CostsView;
