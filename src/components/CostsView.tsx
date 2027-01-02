'use client';

import { Button, Chip, Disclosure, Surface, Table, ToggleButton, ToggleButtonGroup, toast } from '@heroui/react';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { RatioMeter } from '@/components/ui/RatioMeter';
import { Segments } from '@/components/ui/ChoiceGroup';
import { CurrencySelect } from './CurrencySelect';
import { loadRates } from '@/services/expenseService';
import { copyTextToClipboard } from '@/utils/clipboard';
import { settlementLedger, settlementAmount, converted, exchangeRate } from '@/utils/ledger';
import { unit, type Currency, type Exchange } from '@/types/currency';
import { Option, TripSelect } from '@/components/ui/Select';
import { Bar, BarChart, CartesianGrid, LabelList, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { ExpenseCategoryUpdate, ImportExpense } from '@/types/expenseImport';
import {
  ArrowRight, ArrowRightLeft, CalendarCheck2, ChartNoAxesColumn, ChartPie, Check, Copy,
  Download, Link2, MapPin, Pencil, Plus, ReceiptText, RefreshCw, Sparkles, Upload, Users, Wallet,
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
  computeSmartSplit, formatSettlementShareText,
  resolveExpenseSplits, type SmartSplitSummary,
} from '@/utils/expenseSplit';

export interface CostsViewProps {
  trip: TripPlan;
  currentUser?: { id: string; displayName: string } | null;
  onExchange: (exchange: Exchange) => void;
  onAddSettlement: (settlement: TripSettlement) => void;
  onRemoveSettlement: (settlementId: string) => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onOpenEditExpense: (expense: TripExpense) => void;
  onSelectPlace?: (placeId: string) => void;
  onOpenTravelerManager?: () => void;
  onOpenTravelogue?: () => void;
  onQuickImportBookings?: (bookings: TripBookingItem[]) => Promise<void>;
  onImportExpenses: (rows: ImportExpense[]) => Promise<boolean>;
  jevConfigured?: boolean;
  onReclassifyExpenses?: (updates: ExpenseCategoryUpdate[]) => Promise<boolean>;
}

const ExpenseImportModal = dynamic(() => import('./ExpenseImportModal'));
const ExpenseReclassifyModal = dynamic(() => import('./ExpenseReclassifyModal'));

const card = 'min-w-0 rounded-3xl p-4 sm:p-5 space-y-4';
const heading = 'flex items-center gap-2 text-sm font-semibold text-foreground [&>svg]:size-4 [&>svg]:text-accent';
const muted = 'text-xs text-muted';
const CurrencyContext = createContext<Currency>('CNY');
function useMoney() {
  const prefix = unit(useContext(CurrencyContext));
  return (amount: number) => prefix + formatMoney(amount);
}

function SummaryCards({ trip, total, top, budget, summary }: {
  trip: TripPlan;
  total: number;
  top?: ExpenseCategoryStat;
  budget: BudgetEstimateSummary;
  summary: SmartSplitSummary;
}) {
  const money = useMoney();
  const estimated = budget.grandTotal;
  const usage = estimated ? Math.round(total / estimated * 100) : 0;
  const over = estimated > 0 && total > estimated;
  const pending = summary.transfers.reduce((sum, t) => sum + t.amount, 0);
  const value = 'text-xl sm:text-2xl font-bold tracking-tight text-foreground wrap-anywhere';
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
      <Surface className={card}>
        <h2 className={heading}><Wallet />实际总支出</h2>
        <p className={`${value} ${over ? 'text-danger' : ''}`}>{money(total)}</p>
        {estimated ? (
          <div className="space-y-2">
            <p className={over ? 'text-xs text-danger' : muted}>
              预算占比 {usage}% · {over ? `超支 ${money(total - estimated)}` : `预估 ${money(estimated)}`}
            </p>
            <RatioMeter label="预算占比" percent={usage} color={over ? 'var(--danger)' : 'var(--accent)'} />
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
  const money = useMoney();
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
            <Tooltip
              formatter={value => money(Number(value))}
              contentStyle={{
                backgroundColor: 'var(--overlay)',
                borderColor: 'var(--glass-border)',
                borderRadius: 12,
                color: 'var(--foreground)',
              }}
              itemStyle={{ color: 'var(--foreground)' }}
            />
          </PieChart>
          <div className="absolute inset-5 flex flex-col items-center justify-center gap-1 text-center pointer-events-none">
            <span className={muted}>{active?.label ?? '总支出'}</span>
            <strong className="max-w-full wrap-anywhere text-sm text-foreground">{money(active?.amount ?? total)}</strong>
          </div>
        </div>
        <div className="w-full min-w-0 space-y-1">
          {!stats.length && <p className={muted}>记一笔后查看分类占比</p>}
          {stats.map((s) => (
            <ToggleButton variant="ghost" size="sm" key={s.category} onChange={() => onSelect(s.category)}
              isSelected={s === active}
              className="block h-auto w-full space-y-1.5 p-2 hover:bg-surface-secondary aria-pressed:bg-surface-secondary min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
                <strong>{s.label}</strong><span className={muted}>{s.count} 笔 · {s.percent}%</span>
                <strong className="ml-auto">{money(s.amount)}</strong>
              </span>
              <RatioMeter label={`${s.label}支出占比`} color={s.color} percent={s.percent} />
            </ToggleButton>
          ))}
        </div>
      </div>
    </Surface>
  );
}

function DailyChart({ days }: { days: DailyExpenseStat[] }) {
  const money = useMoney();
  return (
    <Surface className={`${card} flex flex-col`}>
      <h2 className={heading}><ChartNoAxesColumn />按日支出趋势</h2>
      <div className="flex flex-1 items-end overflow-x-auto">
        {!days.length && <p className="m-auto text-muted">暂无每日支出</p>}
        {!!days.length && (
          <div className="h-52 w-full" style={{ minWidth: days.length * 76 }}>
            <ResponsiveContainer>
              <BarChart data={days} margin={{ top: 24, right: 8, left: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="var(--separator)" />
                <XAxis dataKey="label" interval={0} fontSize={12} tick={{ fill: 'var(--muted)' }} axisLine={{ stroke: 'var(--separator)' }} tickLine={false} />
                <XAxis xAxisId="date" dataKey="subLabel" interval={0} fontSize={11} tick={{ fill: 'var(--subtle)' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={value => money(Number(value))}
                  labelFormatter={(label, entries) => `${label} · ${entries[0]?.payload.count} 笔`}
                  contentStyle={{
                    backgroundColor: 'var(--overlay)',
                    borderColor: 'var(--glass-border)',
                    borderRadius: 12,
                    color: 'var(--foreground)',
                  }}
                  labelStyle={{ color: 'var(--muted)' }}
                  itemStyle={{ color: 'var(--foreground)' }}
                />
                <Bar dataKey="total" name="支出" fill="var(--accent)" maxBarSize={40} radius={[6, 6, 0, 0]} isAnimationActive={false}>
                  <LabelList dataKey="total" position="top" fontSize={11} fill="var(--muted)" formatter={value => money(Number(value))} />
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
  const money = useMoney();
  return (
    <Surface className={card}>
      <h2 className={heading}><Users />成员收支看板</h2>
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content aria-label="成员收支看板" className="w-full whitespace-nowrap text-xs">
            <Table.Header className={muted}>
              <Table.Column id="name" isRowHeader className="bg-transparent text-left p-0 pb-2">同行人</Table.Column>
              {['实付总额', '实际消费', '净收支'].map(item => (
                <Table.Column key={item} id={item} className="bg-transparent text-right p-0 pl-2 pb-2 font-medium">{item}</Table.Column>
              ))}
            </Table.Header>
            <Table.Body>
              {summary.balances.map(({ traveler, paid, consumed, net }) => {
                const isMe = Boolean(myTravelerId && traveler.id === myTravelerId);
                return (
                  <Table.Row key={traveler.id} id={traveler.id} className={`border-t border-separator ${isMe ? 'bg-accent/[0.07]' : ''}`}>
                    <Table.Cell className="text-left py-3 pl-1 pr-0">
                      <div className="flex items-center gap-1.5">
                        <PersonAvatar name={traveler.name} color={traveler.color} className="size-6 text-[11px]" />
                        <div className="min-w-0">
                          <span className="flex items-center gap-1 font-semibold text-foreground" title={traveler.name}>
                            <span className="max-w-24 truncate">{traveler.name}</span>
                            {isMe && (
                              <Chip size="sm" className="h-auto bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent-soft-foreground">我</Chip>
                            )}
                          </span>
                          {traveler.note && (
                            <span className="block max-w-28 truncate text-[10px] font-normal text-subtle" title={traveler.note}>
                              {traveler.note}
                            </span>
                          )}
                        </div>
                      </div>
                    </Table.Cell>
                    <Table.Cell className="text-xs text-right p-0 pl-2">{money(paid)}</Table.Cell>
                    <Table.Cell className="text-xs text-right p-0 pl-2">{money(consumed)}</Table.Cell>
                    <Table.Cell className="text-xs text-right p-0 pl-2 pr-1">
                      <Chip size="sm" className={`h-auto rounded-full px-2 py-1 text-[11px] font-semibold ${
                        net > 0 ? 'bg-success-soft text-success-soft-foreground' : net < 0 ? 'bg-danger-soft text-rose-600' : 'bg-surface-tertiary text-muted'
                      }`}>
                        {net > 0 ? `应收 +${money(net)}` : net < 0 ? `应付 -${money(-net)}` : '已结平'}
                      </Chip>
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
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
  const money = useMoney();
  const copy = async () => {
    const ok = await copyTextToClipboard(formatSettlementShareText(trip, summary));
    if (ok) toast.success('结算单已复制');
    else toast.danger('复制失败，请检查剪贴板权限');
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
        <ArrowRight className="size-3.5 shrink-0 text-accent" aria-label="转给" />
        <span className="truncate">
          {members.get(toId)?.name}
          {myTravelerId && toId === myTravelerId ? ' (我)' : ''}
        </span>
      </span>
      <strong className="text-foreground">{money(amount)}</strong>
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
            ? 'bg-success-soft text-success-soft-foreground'
            : myBalance.net < 0
            ? 'bg-danger-soft text-danger-soft-foreground'
            : 'bg-accent/10 text-accent-soft-foreground'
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
        <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-400/12 px-3 py-2 text-warning-soft-foreground">
          <span>{summary.unassignedCount} 笔账单未指定付款人，未计入分账。</span>
          <Button variant="ghost" size="sm" type="button" onPress={showUnassigned} className="shrink-0 font-semibold underline underline-offset-2">去指定</Button>
        </div>
      )}
      {!summary.transfers.length && (
        <p className="flex items-center justify-center gap-1.5 py-6 text-muted">
          <Check className="size-4 text-emerald-600" />{summary.assignedCount ? '已全部结清' : '暂无待结清转账'}
        </p>
      )}
      <div className="divide-y divide-separator">
        {summary.transfers.map((t) => {
          const involvesMe = Boolean(myTravelerId && (t.fromId === myTravelerId || t.toId === myTravelerId));
          return (
            <div
              className={`flex items-center gap-2 py-2.5 ${involvesMe ? 'rounded-xl bg-accent/[0.07] px-2 -mx-2' : ''}`}
              key={`${t.fromId}_${t.toId}`}
            >
              {transfer(t)}
              <Button type="button" variant="secondary" size="sm"
                onPress={() => onAddSettlement({ ...t, currency: trip.exchange?.currency ?? 'CNY', id: `stl_${crypto.randomUUID()}`, settledAt: Date.now() })}>
                标记已结清
              </Button>
            </div>
          );
        })}
      </div>
      {Boolean(trip.settlements?.length) && (
        <Disclosure className="border-t border-separator pt-3">
          <Disclosure.Trigger className="inline-flex items-center gap-1 cursor-pointer text-muted">
            <Disclosure.Indicator className="size-3" />已结清记录 · {trip.settlements?.length} 笔 · {money(summary.settledTotal)}
          </Disclosure.Trigger>
          <Disclosure.Content>
            {trip.settlements?.slice().sort((a,b) => b.settledAt - a.settledAt).map((s) => (
              <div key={s.id} className="flex items-center gap-2 pt-3">
                <span className="hidden sm:block text-muted">{new Date(s.settledAt).toLocaleDateString('zh-CN')}</span>
                {transfer(s)}
                <Button type="button" variant="secondary" size="sm" onPress={() => onRemoveSettlement(s.id)}>撤销</Button>
              </div>
            ))}
          </Disclosure.Content>
        </Disclosure>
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
  const money = useMoney();
  const places = new Map(trip.places.map((p) => [p.id, p.name]));
  const entries = (expense: TripExpense) => expense.paidBy ? resolveExpenseSplits(expense, trip.travelers ?? []) : [];
  const filtered = (trip.expenses ?? []).filter((e) =>
    (!filters.category || e.category === filters.category) &&
    (!filters.payer || e.paidBy === filters.payer) &&
    (!filters.participant || entries(e).some((s) => s.travelerId === filters.participant)) &&
    (!filters.unassigned || !e.paidBy) &&
    (!filters.day || expenseDayKey(e, trip.days) === filters.day)
  );
  const groups = groupExpensesByDate(filtered, trip.days, trip.exchange);
  const filterRow = 'flex flex-wrap items-center gap-1.5';
  const hasFilters = Object.values(filters).some(Boolean);
  return (
    <Surface className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}><ReceiptText />账单明细 <span className={muted}>{filtered.length} 笔 · {money(groups.reduce((sum, g) => sum + g.total, 0))}</span></h2>
        <div className="flex items-center gap-2">
          {hasFilters && <Button variant="ghost" size="sm" className="text-accent" type="button" onPress={() => onFilter({})}>清空筛选</Button>}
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
            <span className="w-10 text-muted">分类</span>
            <ToggleButtonGroup aria-label="分类" isDetached selectionMode="single" className="tm-choices"
              selectedKeys={[filters.category ?? 'all']}
              onSelectionChange={keys => {
                const [key] = keys;
                const category = stats.find(item => item.category === key)?.category;
                onFilter({ ...filters, category });
              }}>
              <ToggleButton id="all">全部</ToggleButton>
              {stats.map(({ category, label }) => (
                <ToggleButton key={category} id={category}>{label}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </div>
          {(['payer', 'participant'] as const).map((key) => (
            (key === 'payer' || members.size > 0) && (
              <div key={key} className={filterRow}>
                <span className="w-10 text-muted">{key === 'payer' ? '付款人' : '参与人'}</span>
                <ToggleButtonGroup isDetached selectionMode="single" className="tm-choices"
                  aria-label={key === 'payer' ? '付款人' : '参与人'}
                  selectedKeys={[key === 'payer' && filters.unassigned ? 'unassigned' : filters[key] ? `:${filters[key]}` : 'all']}
                  onSelectionChange={keys => {
                    const [choice] = keys;
                    if (choice === 'unassigned') {
                      onFilter({ ...filters, payer: undefined, participant: undefined, unassigned: true });
                    } else {
                      const id = typeof choice === 'string' && choice.startsWith(':') ? choice.slice(1) : undefined;
                      onFilter({ ...filters, [key]: id, unassigned: key === 'payer' || id ? false : filters.unassigned });
                    }
                  }}>
                  <ToggleButton id="all">全部</ToggleButton>
                  {Array.from(members.values()).map(t => (
                    <ToggleButton key={t.id} id={`:${t.id}`}>
                      <span className="size-2 rounded-full" style={{ backgroundColor: t.color }} />
                      <span className="max-w-28 truncate">{t.name}</span>
                      {myTravelerId === t.id && <span className="text-[10px] opacity-80">我</span>}
                    </ToggleButton>
                  ))}
                  {key === 'payer' && <ToggleButton id="unassigned">仅未指定</ToggleButton>}
                </ToggleButtonGroup>
              </div>
            )
          ))}
        </div>
      )}
      {!filtered.length && (
        <p className="py-8 text-center text-muted">{hasFilters ? '没有符合筛选条件的账单' : '还没有账单，点击「记一笔」记录第一笔支出。'}</p>
      )}
      {groups.map((group) => (
        <div key={group.groupKey} className="overflow-hidden rounded-xl bg-surface-secondary">
          <div className="flex items-center justify-between gap-2 bg-surface-tertiary px-3 py-2 font-semibold">
            <span>{group.displayLabel} {group.dayBadge && <Chip size="sm" className="h-auto leading-normal bg-warning-soft text-warning-soft-foreground rounded-full px-2">{group.dayBadge}</Chip>}</span>
            <span className="text-accent-soft-foreground">小计 {money(group.total)}</span>
          </div>
          <div className="divide-y divide-separator">
            {group.items.map((e) => {
              const meta = EXPENSE_CATEGORY_META[e.category] || EXPENSE_CATEGORY_META.other;
              const payer = e.paidBy ? members.get(e.paidBy) : undefined;
              const place = e.placeId && places.get(e.placeId);
              const mode = e.splitMode || 'equal';
              const badge = mode === 'equal' ? `${entries(e).length}人AA` : SPLIT_MODE_LABELS[mode];
              return (
                <div key={e.id} className="flex items-center gap-2 px-3 hover:bg-surface-hover transition">
                  <Button variant="ghost" size="sm" type="button" onPress={() => onOpenEditExpense(e)}
                    className="flex h-auto flex-1 min-w-0 items-center justify-start gap-2.5 px-0 py-3 text-left">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl"
                      style={{ backgroundColor: meta.softBg, color: meta.color }}>
                      <ExpenseCategoryIcon category={e.category} customIcon={e.customIcon} />
                    </span>
                    <span className="flex flex-1 min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-foreground">{e.note || place || meta.label}</span>
                        <span className="block truncate text-[11px] text-muted">{e.time} · {meta.label}{place && e.note && ` · ${place}`}</span>
                      </span>
                      {payer ? (
                        <span className="inline-flex max-w-full w-fit items-center gap-1 rounded-full bg-surface pr-2 text-[11px]">
                          <PersonAvatar name={payer.name} color={payer.color} className="size-6 text-[11px]" />
                          <span className="max-w-24 truncate">
                            {payer.name}{myTravelerId && payer.id === myTravelerId ? ' (我)' : ''}
                          </span>
                          <span className="shrink-0">付 · {badge}</span>
                        </span>
                      ) : <span className="text-[11px] text-amber-700">未指定付款人</span>}
                    </span>
                    <strong className="sm:min-w-24 text-right text-sm text-foreground">
                      {money(settlementAmount(e, trip.exchange))}
                      {((e.fx?.currency ?? 'CNY') !== (trip.exchange?.currency ?? 'CNY') || e.settled) && (
                        <span className="block text-xs font-normal text-muted">
                          {(e.fx?.currency ?? 'CNY') !== (trip.exchange?.currency ?? 'CNY') && (
                            <>{unit(e.fx?.currency)}{formatMoney(e.amount)}</>
                          )}
                          {e.settled && (
                            <Chip size="sm" className="h-auto leading-normal ml-1 rounded bg-accent/12 px-1 py-0.5 text-[10px] font-medium text-accent-soft-foreground">实付锁定</Chip>
                          )}
                        </span>
                      )}
                    </strong>
                  </Button>
                  {place && onSelectPlace && e.placeId && (
                    <Button variant="ghost" isIconOnly size="sm" type="button" aria-label={`查看地点 ${place}`}
                      className="p-1 text-accent hover:bg-surface-hover min-w-0"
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
  const money = useMoney();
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
          <div key={section.label} className="rounded-xl bg-surface-secondary p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-foreground">{section.label}</h3>
              <span>预估 {money(section.total)} · 实际 {money(actual)}</span>
            </div>
            {!section.lines.length && <p className="pt-2 text-muted">暂无预估项目</p>}
            {section.lines.map((line) => (
              <div key={line.key} className="mt-2 flex items-center gap-2 border-t border-separator pt-2">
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

function Dashboard({ trip: source, onExchange, currentUser, onAddSettlement, onRemoveSettlement, onOpenAddExpense, onOpenEditExpense, onSelectPlace, onOpenTravelerManager, onOpenTravelogue, onQuickImportBookings, onImportExpenses, jevConfigured, onReclassifyExpenses }: CostsViewProps) {
  const money = useMoney();
  const trip = useMemo(() => settlementLedger(source), [source]);
  const [switching, setSwitching] = useState(false);
  const currency = trip.exchange?.currency ?? 'CNY';
  const changeCurrency = async (next: Currency) => {
    if (next === currency || switching) return;
    setSwitching(true);
    try {
      onExchange({ ...await loadRates(), currency: next });
    } catch {
      toast.danger('获取汇率失败，已保留原结算币种，请重试');
    } finally {
      setSwitching(false);
    }
  };
  const refreshRates = async () => {
    if (switching) return;
    setSwitching(true);
    try {
      const latest = await loadRates({ refresh: true });
      const unchanged = latest.fetchedAt === trip.exchange?.fetchedAt;
      onExchange({ ...latest, currency });
      toast.success(unchanged ? '当前已是最新汇率' : '汇率已更新');
    } catch {
      toast.danger('刷新汇率失败，请稍后重试');
    } finally {
      setSwitching(false);
    }
  };
  const [estimate, setEstimate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showReclassify, setShowReclassify] = useState(false);
  const [filters, setFilters] = useState<Filters>({});
  const [importingBookings, setImportingBookings] = useState(false);
  const [importError, setImportError] = useState('');
  const details = useRef<HTMLDivElement>(null);
  const budget = useMemo(() => calcBudgetEstimate(trip), [trip]);
  const unrecordedBookings = useMemo(() => findUnrecordedBookedItems(trip), [trip]);
  const cnyRate = exchangeRate(trip.exchange);
  const unrecordedBookingsTotal = useMemo(
    () => unrecordedBookings.reduce((sum, b) => sum + converted(b.cost || 0, cnyRate), 0),
    [unrecordedBookings, cnyRate]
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
    <div className="h-full min-h-0 overflow-y-auto text-xs text-ink-secondary tabular-nums">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-5 space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto flex items-center gap-2 text-xl font-bold text-foreground">
            <Wallet className="text-accent" />
            费用分账
          </h1>
          <Segments label="费用视图" value={estimate ? 'estimate' : 'ledger'} className="gap-0.5"
            onChange={next => {
              if (next === 'ledger') showLedger(filters);
              else {
                setEstimate(true);
                showDetails();
              }
            }}>
            <ToggleButton id="ledger">实际账本</ToggleButton>
            <ToggleButton id="estimate">预算预估对比</ToggleButton>
          </Segments>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenTravelogue && (
              <Button type="button" variant="secondary" size="sm" onPress={onOpenTravelogue}>
                <Link2 className="size-3.5" />好用旅记
              </Button>
            )}
            {onOpenTravelerManager && (
              <Button type="button" variant="secondary" size="sm" onPress={onOpenTravelerManager}>
                <Pencil className="size-3.5" />管理同行人
              </Button>
            )}
            <Button type="button" variant="secondary" size="sm" isDisabled={!trip.expenses?.length}
              onPress={() => exportExpensesCsv(source, source.expenses ?? [])}>
              <Download className="size-3.5" />导出 CSV
            </Button>
            {jevConfigured && onReclassifyExpenses && (
              <Button type="button" variant="secondary" size="sm" isDisabled={!source.expenses?.length}
                onPress={() => setShowReclassify(true)}>
                <Sparkles className="size-3.5" />Jev 分类
              </Button>
            )}
            <Button type="button" variant="secondary" size="sm" onPress={() => setShowImport(true)}>
              <Upload className="size-3.5" />导入账单
            </Button>
            <Button type="button" variant="primary" size="sm" onPress={() => onOpenAddExpense()}>
              <Plus className="size-4" />记一笔
            </Button>
          </div>
        </div>
        <Surface className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">结算币种</span>
            <CurrencySelect label="结算币种" value={currency} onChange={changeCurrency} disabled={switching} />
            <Button type="button" variant="secondary" size="sm" isDisabled={switching} onPress={() => void refreshRates()}>
              <RefreshCw className={`size-3.5 ${switching ? 'animate-spin' : ''}`} />
              刷新汇率
            </Button>
            <span className={muted}>
              {switching ? '正在获取汇率…' : '切换或刷新时按最新参考汇率重算未锁定账目，已锁定实付金额的账单不变。'}
              {trip.exchange && ` 汇率更新于 ${new Date(trip.exchange.fetchedAt).toLocaleString('zh-CN')}`}
            </span>
          </div>
        </Surface>
        {showImport && (
          <ExpenseImportModal trip={source} myTravelerId={myTravelerId} onRefreshRates={refreshRates}
            onClose={() => setShowImport(false)} onImport={async rows => {
              if (!await onImportExpenses(rows)) return false;
              setShowImport(false);
              showLedger({});
              toast.success(`已导入 ${rows.length} 笔费用`);
              return true;
            }} />
        )}
        {showReclassify && jevConfigured && onReclassifyExpenses && (
          <ExpenseReclassifyModal trip={source} onClose={() => setShowReclassify(false)}
            onApply={async updates => {
              if (!await onReclassifyExpenses(updates)) return false;
              setShowReclassify(false);
              toast.success(`已更新 ${updates.length} 笔账单分类`);
              return true;
            }} />
        )}
        <SummaryCards trip={trip} total={total} top={stats[0]} budget={budget} summary={summary} />
        {unrecordedBookings.length > 0 && (
          <Surface className="shadow-surface rounded-3xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarCheck2 className="size-4 text-accent shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    有 {unrecordedBookings.length} 笔「已预订」费用尚未计入实际账单（合计 {money(unrecordedBookingsTotal)}）
                  </h2>
                  <p className="text-[11px] text-muted">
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
              <p role="alert" className="text-xs font-medium text-danger">
                {importError}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {unrecordedBookings.map((b) => (
                <div
                  key={b.id}
                  className="inline-flex items-center gap-2 rounded-xl bg-surface-secondary px-3 py-1.5 text-xs"
                >
                  <span className="max-w-44 truncate font-semibold text-foreground">{b.title}</span>
                  <strong className="text-accent-soft-foreground">{money(converted(b.cost || 0, cnyRate))}</strong>
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => onOpenAddExpense(buildExpensePrefillFromBooking(b, trip))}
                    className="text-[11px] font-semibold text-accent hover:underline"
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
            <Ledger trip={source} members={members} myTravelerId={myTravelerId} stats={stats} days={days} filters={filters}
              onFilter={setFilters} onOpenEditExpense={onOpenEditExpense} onSelectPlace={onSelectPlace} />
          )}
        </div>
      </div>
    </div>
  );
}

export const CostsView = (props: CostsViewProps) => (
  <CurrencyContext.Provider value={props.trip.exchange?.currency ?? 'CNY'}>
    <Dashboard key={props.trip.id} {...props} />
  </CurrencyContext.Provider>
);

export default CostsView;
