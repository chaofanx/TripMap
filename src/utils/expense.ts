import {
  getTransportEmoji,
  getTransportTypeLabel,
  isTrainTransport,
  type ExpenseCategory,
  type ExpenseSplitMode,
  type PlaceItem,
  type TripDay,
  type TripExpense,
  type TripPlan,
} from '../types/trip';

export const SPLIT_MODE_LABELS: Record<ExpenseSplitMode, string> = {
  equal: 'AA 均摊',
  exact: '指定金额',
  shares: '按份数',
  personal: '个人专属',
};

export interface ExpenseCategoryMeta {
  id: ExpenseCategory;
  label: string;
  emoji: string;
  color: string;
  softBg: string;
  softText: string;
}

export const EXPENSE_CATEGORIES: ExpenseCategoryMeta[] = [
  {
    id: 'food',
    label: '餐饮',
    emoji: '🍽️',
    color: '#E07A5F',
    softBg: 'rgba(224, 122, 95, 0.14)',
    softText: '#A84830',
  },
  {
    id: 'transport',
    label: '交通',
    emoji: '🚗',
    color: '#3D9970',
    softBg: 'rgba(61, 153, 112, 0.14)',
    softText: '#236B4B',
  },
  {
    id: 'hotel',
    label: '住宿',
    emoji: '🏨',
    color: '#4A6FA5',
    softBg: 'rgba(74, 111, 165, 0.14)',
    softText: '#2C4A76',
  },
  {
    id: 'ticket',
    label: '门票',
    emoji: '🎫',
    color: '#7C65B8',
    softBg: 'rgba(124, 101, 184, 0.14)',
    softText: '#4F3B84',
  },
  {
    id: 'entertainment',
    label: '娱乐',
    emoji: '🎡',
    color: '#C9963B',
    softBg: 'rgba(201, 150, 59, 0.15)',
    softText: '#855E19',
  },
  {
    id: 'shopping',
    label: '购物',
    emoji: '🛍️',
    color: '#D97B43',
    softBg: 'rgba(217, 123, 67, 0.14)',
    softText: '#96491C',
  },
  {
    id: 'other',
    label: '其他',
    emoji: '📦',
    color: '#7B8794',
    softBg: 'rgba(123, 135, 148, 0.15)',
    softText: '#475569',
  },
];

export const EXPENSE_CATEGORY_META: Record<ExpenseCategory, ExpenseCategoryMeta> =
  Object.fromEntries(
    EXPENSE_CATEGORIES.map((c) => [c.id, c])
  ) as Record<ExpenseCategory, ExpenseCategoryMeta>;

export const OTHER_EXPENSE_EMOJIS = [
  '☕',
  '🎁',
  '🧋',
  '📷',
  '💊',
  '🧳',
  '📶',
  '🧴',
  '🧧',
  '☂️',
  '💐',
  '🐾',
];

const WEEKDAY_NAMES = [
  '星期日',
  '星期一',
  '星期二',
  '星期三',
  '星期四',
  '星期五',
  '星期六',
];

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function formatMoney(val: number): string {
  const rounded = roundMoney(val);
  if (Number.isInteger(rounded)) {
    return rounded.toLocaleString('zh-CN');
  }
  return rounded.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatDateLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayDateStr(): string {
  return formatDateLocal(new Date());
}

export function getYesterdayDateStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return formatDateLocal(d);
}

export function getNowTimeStr(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;
}

export function getWeekdayLabel(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return '';
  const dt = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  );
  if (Number.isNaN(dt.getTime())) return '';
  return WEEKDAY_NAMES[dt.getDay()] || '';
}

export function formatDisplayDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr || '未指定日期';
  const today = getTodayDateStr();
  const yesterday = getYesterdayDateStr();
  const base = `${Number(match[2])}月${Number(match[3])}日`;
  const wd = getWeekdayLabel(dateStr);
  if (dateStr === today) return `${base} · 今天`;
  if (dateStr === yesterday) return `${base} · 昨天`;
  return wd ? `${base} · ${wd}` : base;
}

export interface ExpensePrefill {
  category?: ExpenseCategory;
  amount?: number;
  date?: string;
  time?: string;
  dayId?: string;
  placeId?: string;
  note?: string;
  customIcon?: string;
}

export interface BudgetEstimateLine {
  key: string;
  label: string;
  amount: number;
  prefill: ExpensePrefill;
}

export interface BudgetEstimateSummary {
  hotelTotal: number;
  hotelLines: BudgetEstimateLine[];
  transportGroupTotal: number;
  transportLines: BudgetEstimateLine[];
  ticketFoodTotal: number;
  ticketLines: BudgetEstimateLine[];
  grandTotal: number;
  perPerson: number;
}

export function calcBudgetEstimate(
  trip: TripPlan,
  placeById?: Record<string, PlaceItem>
): BudgetEstimateSummary {
  const lookup =
    placeById || Object.fromEntries(trip.places.map((p) => [p.id, p]));
  const n = Math.max(1, trip.travelersCount || 1);

  let hotelTotal = 0;
  const hotelLines: BudgetEstimateLine[] = [];

  trip.days.forEach((d) => {
    if (d.stayHotelId && lookup[d.stayHotelId]) {
      const h = lookup[d.stayHotelId];
      const price = h.cost || 0;
      hotelTotal += price;
      hotelLines.push({
        key: `hotel_${d.id}_${h.id}`,
        label: `Day ${d.dayNumber} 晚 · ${h.name}`,
        amount: price,
        prefill: {
          category: 'hotel',
          amount: price,
          date: d.date || undefined,
          dayId: d.id,
          placeId: h.id,
          note: `Day ${d.dayNumber} 晚住宿 · ${h.name}`,
        },
      });
    }
  });

  let transportGroupTotal = 0;
  const transportLines: BudgetEstimateLine[] = [];
  const outbound = trip.outboundFlight;
  if (outbound?.cost) {
    const fTotal = roundMoney(outbound.cost * n);
    transportGroupTotal += fTotal;
    const labelNo = outbound.flightNo || getTransportTypeLabel(outbound);
    transportLines.push({
      key: 'transport_outbound',
      label: `${getTransportEmoji(outbound)} 去程 ${labelNo} (¥${outbound.cost}×${n}人)`,
      amount: fTotal,
      prefill: {
        category: 'transport',
        amount: fTotal,
        date: outbound.date || trip.days[0]?.date || undefined,
        dayId: trip.days[0]?.id,
        note: `去程 ${labelNo}${n > 1 ? ` (${n}人)` : ''}`,
      },
    });
  }
  const ret = trip.returnFlight;
  if (ret?.cost) {
    const fTotal = roundMoney(ret.cost * n);
    transportGroupTotal += fTotal;
    const labelNo = ret.flightNo || getTransportTypeLabel(ret);
    const lastDay = trip.days[trip.days.length - 1];
    transportLines.push({
      key: 'transport_return',
      label: `${isTrainTransport(ret) ? '🚄' : '🛬'} 返程 ${labelNo} (¥${ret.cost}×${n}人)`,
      amount: fTotal,
      prefill: {
        category: 'transport',
        amount: fTotal,
        date: ret.date || lastDay?.date || undefined,
        dayId: lastDay?.id,
        note: `返程 ${labelNo}${n > 1 ? ` (${n}人)` : ''}`,
      },
    });
  }

  trip.days.forEach((d) => {
    let dayTrans = 0;
    for (let i = 0; i < d.stops.length - 1; i++) {
      const seg = d.segments[`${d.stops[i].id}__${d.stops[i + 1].id}`];
      if (!seg?.cost) continue;
      const legTotal = seg.mode === 'taxi' ? seg.cost : seg.cost * n;
      dayTrans += legTotal;
    }
    if (dayTrans > 0) {
      const rounded = roundMoney(dayTrans);
      transportGroupTotal += rounded;
      transportLines.push({
        key: `transport_day_${d.id}`,
        label: `Day ${d.dayNumber} 交通合计`,
        amount: rounded,
        prefill: {
          category: 'transport',
          amount: rounded,
          date: d.date || undefined,
          dayId: d.id,
          note: `Day ${d.dayNumber} 市内交通`,
        },
      });
    }
  });

  // Unique non-hotel places visited across days for ticket/food cost
  const visitedPlaceFirstDay = new Map<string, TripDay>();
  trip.days.forEach((d) => {
    d.stops.forEach((s) => {
      if (!visitedPlaceFirstDay.has(s.placeId)) {
        visitedPlaceFirstDay.set(s.placeId, d);
      }
    });
  });

  let ticketFoodTotal = 0;
  const ticketLines: BudgetEstimateLine[] = [];
  visitedPlaceFirstDay.forEach((firstDay, pid) => {
    const p = lookup[pid];
    if (!p || p.category === 'hotel' || !p.cost) return;
    const itemTotal = roundMoney(p.cost * n);
    ticketFoodTotal += itemTotal;
    const suggestedCat: ExpenseCategory =
      p.category === 'food'
        ? 'food'
        : p.category === 'transport_hub'
        ? 'transport'
        : 'ticket';
    ticketLines.push({
      key: `place_${p.id}`,
      label: `${p.name} (¥${p.cost}×${n}人)`,
      amount: itemTotal,
      prefill: {
        category: suggestedCat,
        amount: itemTotal,
        date: firstDay.date || undefined,
        dayId: firstDay.id,
        placeId: p.id,
        note: `${p.name}${n > 1 ? ` (${n}人)` : ''}`,
      },
    });
  });

  const grandTotal = roundMoney(hotelTotal + transportGroupTotal + ticketFoodTotal);
  return {
    hotelTotal: roundMoney(hotelTotal),
    hotelLines,
    transportGroupTotal: roundMoney(transportGroupTotal),
    transportLines,
    ticketFoodTotal: roundMoney(ticketFoodTotal),
    ticketLines,
    grandTotal,
    perPerson: Math.round(grandTotal / n),
  };
}

export interface ExpenseCategoryStat {
  category: ExpenseCategory;
  label: string;
  color: string;
  softBg: string;
  softText: string;
  amount: number;
  percent: number;
  count: number;
}

export function calcExpenseCategoryStats(
  expenses: TripExpense[]
): { total: number; stats: ExpenseCategoryStat[] } {
  const total = roundMoney(
    expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0)
  );
  const map = new Map<ExpenseCategory, { amount: number; count: number }>();

  expenses.forEach((e) => {
    const cat: ExpenseCategory = EXPENSE_CATEGORY_META[e.category]
      ? e.category
      : 'other';
    const cur = map.get(cat) || { amount: 0, count: 0 };
    cur.amount += Number(e.amount) || 0;
    cur.count += 1;
    map.set(cat, cur);
  });

  const stats: ExpenseCategoryStat[] = Array.from(map.entries())
    .map(([category, data]) => {
      const meta = EXPENSE_CATEGORY_META[category];
      const amount = roundMoney(data.amount);
      return {
        category,
        label: meta.label,
        color: meta.color,
        softBg: meta.softBg,
        softText: meta.softText,
        amount,
        percent: total > 0 ? Math.round((amount / total) * 1000) / 10 : 0,
        count: data.count,
      };
    })
    .sort((a, b) => b.amount - a.amount);

  return { total, stats };
}

export interface DailyExpenseStat {
  key: string;
  label: string;
  subLabel: string;
  date: string;
  dayId?: string;
  total: number;
  count: number;
}

// Use the same day for the trend chart and ledger, including off-trip dates.
export function expenseDayKey(expense: TripExpense, days: TripDay[]): string {
  const day = (expense.dayId && days.find((d) => d.id === expense.dayId)) ||
    (expense.date && days.find((d) => d.date === expense.date));
  return day ? `day_${day.id}` : `date_${expense.date || ''}`;
}

export function calcDailyExpenseStats(
  expenses: TripExpense[],
  days: TripDay[]
): DailyExpenseStat[] {
  const groups = new Map<string, DailyExpenseStat>();
  for (const day of [...days].sort((a, b) => a.dayNumber - b.dayNumber)) {
    const key = `day_${day.id}`;
    groups.set(key, {
      key,
      label: `Day ${day.dayNumber}`,
      subLabel: day.date?.slice(5) || day.title || '',
      date: day.date || '',
      dayId: day.id,
      total: 0,
      count: 0,
    });
  }
  for (const expense of expenses) {
    const key = expenseDayKey(expense, days);
    const group = groups.get(key) ?? {
      key,
      label: expense.date?.slice(5) || '未指定',
      subLabel: expense.date ? '行程外' : '',
      date: expense.date || '',
      total: 0,
      count: 0,
    };
    group.total = roundMoney(group.total + (Number(expense.amount) || 0));
    group.count++;
    groups.set(key, group);
  }
  const ordered = [...groups.values()];
  const hasUndatedDays = days.some((d) => !d.date);
  return ordered.sort((a, b) => {
    // Keep the itinerary intact when some days have no calendar date.
    if (hasUndatedDays && (a.dayId || b.dayId)) {
      return Number(Boolean(b.dayId)) - Number(Boolean(a.dayId));
    }
    if (!a.date || !b.date) return Number(Boolean(b.date)) - Number(Boolean(a.date));
    return a.date.localeCompare(b.date);
  });
}

export interface ExpenseDateGroup {
  groupKey: string;
  date: string;
  displayLabel: string;
  dayBadge?: string;
  total: number;
  items: TripExpense[];
}

export function groupExpensesByDate(
  expenses: TripExpense[],
  days: TripDay[]
): ExpenseDateGroup[] {
  const dayByDate = new Map<string, TripDay>();
  const dayById = new Map<string, TripDay>();
  days.forEach((d) => {
    dayById.set(d.id, d);
    if (d.date) dayByDate.set(d.date, d);
  });

  const sorted = [...expenses].sort((a, b) => {
    const dCmp = (b.date || '').localeCompare(a.date || '');
    if (dCmp !== 0) return dCmp;
    const tCmp = (b.time || '').localeCompare(a.time || '');
    if (tCmp !== 0) return tCmp;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  const groupsMap = new Map<string, ExpenseDateGroup>();
  sorted.forEach((item) => {
    const dateKey = item.date || '';
    const linkedDay =
      (item.dayId ? dayById.get(item.dayId) : undefined) ||
      (dateKey ? dayByDate.get(dateKey) : undefined);

    const groupKey = dateKey || (linkedDay ? `day_${linkedDay.id}` : 'undated');
    let group = groupsMap.get(groupKey);
    if (!group) {
      const displayLabel = dateKey
        ? formatDisplayDate(dateKey)
        : linkedDay
        ? `Day ${linkedDay.dayNumber}${linkedDay.title ? ` · ${linkedDay.title}` : ''}`
        : '未指定日期';
      group = {
        groupKey,
        date: dateKey,
        displayLabel,
        dayBadge:
          dateKey && linkedDay ? `Day ${linkedDay.dayNumber}` : undefined,
        total: 0,
        items: [],
      };
      groupsMap.set(groupKey, group);
    }

    group.items.push(item);
    group.total = roundMoney(group.total + (Number(item.amount) || 0));
  });

  return Array.from(groupsMap.values());
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  // Guard against spreadsheet formula injection when opened in Excel
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportExpensesCsv(
  trip: TripPlan,
  expenses: TripExpense[]
): void {
  const dayById = Object.fromEntries(trip.days.map((d) => [d.id, d]));
  const dayByDate = Object.fromEntries(
    trip.days.filter((d) => d.date).map((d) => [d.date, d])
  );
  const placeById = Object.fromEntries(trip.places.map((p) => [p.id, p]));
  const names = new Map(trip.travelers?.map((t) => [t.id, t.name]));
  const travelerName = (id: string) => names.get(id) || '已移除成员';

  const sorted = [...expenses].sort((a, b) => {
    const dCmp = (a.date || '').localeCompare(b.date || '');
    if (dCmp !== 0) return dCmp;
    const tCmp = (a.time || '').localeCompare(b.time || '');
    if (tCmp !== 0) return tCmp;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });

  const headers = [
    '日期',
    '星期',
    '时间',
    '所属天数',
    '分类',
    '金额(CNY)',
    '关联地点',
    '备注',
    '付款人',
    '分摊方式',
    '分摊明细',
  ];

  const rows: string[][] = [headers];
  let total = 0;

  sorted.forEach((e) => {
    const amount = roundMoney(Number(e.amount) || 0);
    total = roundMoney(total + amount);
    const meta = EXPENSE_CATEGORY_META[e.category] || EXPENSE_CATEGORY_META.other;
    const day =
      (e.dayId ? dayById[e.dayId] : undefined) ||
      (e.date ? dayByDate[e.date] : undefined);
    const place = e.placeId ? placeById[e.placeId] : undefined;

    rows.push([
      e.date || '',
      e.date ? getWeekdayLabel(e.date) : '',
      e.time || '',
      day ? `Day ${day.dayNumber}` : '',
      meta.label,
      amount.toFixed(2),
      place ? place.name : '',
      e.note || '',
      e.paidBy ? travelerName(e.paidBy) : '',
      e.paidBy && e.splitMode ? SPLIT_MODE_LABELS[e.splitMode] : '',
      e.paidBy && e.splits
        ? e.splits.map((s) => {
            const share = s.share == null ? '' : `（${s.share} 份）`;
            return `${travelerName(s.travelerId)} ¥${s.amount.toFixed(2)}${share}`;
          }).join('；')
        : '',
    ]);
  });

  rows.push(['合计', '', '', '', `共 ${sorted.length} 笔`, total.toFixed(2), '', '', '', '', '']);

  const csvBody = rows
    .map((cols) => cols.map((cell) => escapeCsvCell(cell)).join(','))
    .join('\r\n');

  // Prepend UTF-8 BOM so Excel on Windows/macOS opens Chinese characters cleanly
  const blob = new Blob([`\uFEFF${csvBody}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = (trip.name || '行程').replace(/[\\/:*?"<>|]/g, '_');
  const dateTag = getTodayDateStr();
  a.href = url;
  a.download = `${safeName}_账单明细_${dateTag}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
