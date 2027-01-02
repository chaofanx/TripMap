import { buildExpenseFromBooking, findUnrecordedBookedItems } from '../src/utils/expense.ts';
import { splitAmountEqually } from '../src/utils/expenseSplit.ts';
import type { TripExpense, TripPlan } from '../src/types/trip.ts';
import type { ExpenseCategoryUpdate, ImportExpense } from '../src/types/expenseImport.ts';
import { mutateTripData } from './storage.ts';
import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient } from './generated/prisma/client';
import type { ExpenseChange } from './schemas';

// Each client only sends a single change. Merge into the latest trip without replacing the workspace.
export async function saveExpenseChange(
  records: PrismaClient['tripRecord'], workspaceId: string, { tripId, previous, expense }: ExpenseChange
) {
  const row = await records.findFirst({
    where: {
      id: tripId,
      OR: [
        { workspaceId },
        { members: { some: { userId: workspaceId } } },
      ],
    },
    select: { data: true, updatedAt: true, workspaceId: true },
  });
  const trip = row?.data;
  if (!row || !trip || typeof trip !== 'object' || Array.isArray(trip)) return null;
  const expenses = trip.expenses ?? [];
  if (!Array.isArray(expenses)) return null;
  const id = previous?.id ?? expense?.id;
  const index = expenses.findIndex(item =>
    item && typeof item === 'object' && !Array.isArray(item) && item.id === id);
  const current = expenses[index] ?? null;
  // A lost response can lead to a retry after the first write succeeded.
  const previousVersion = Number(row.updatedAt);
  if (isDeepStrictEqual(current, expense)) return { trip, previousVersion, version: previousVersion };
  if (!isDeepStrictEqual(current, previous)) return null;
  const next = [...expenses];
  if (!expense) next.splice(index, 1);
  else if (index < 0) next.unshift(expense);
  else next[index] = expense;
  if (next.length > 10000) return null;
  const data = { ...trip, expenses: next, updatedAt: Date.now() };
  const version = Math.max(Date.now(), previousVersion + 1);
  const ownerWorkspaceId = row.workspaceId ?? workspaceId;
  const result = await records.updateMany({
    where: { id: tripId, workspaceId: ownerWorkspaceId, updatedAt: row.updatedAt },
    data: { data, updatedAt: new Date(version) },
  });
  return result.count === 1 ? { trip: data, previousVersion, version } : null;
}

export async function recordBookingExpenses(userId: string, tripId: string, ids: string[], version: number) {
  const selected = new Set(ids);
  return appendExpenses(userId, tripId, version, trip => {
    const expenses = findUnrecordedBookedItems(trip)
      .filter(item => selected.has(item.id))
      .map(item => buildExpenseFromBooking(item, trip, userId));
    return expenses.length ? expenses : '没有可入账的预订，请核对账单';
  });
}

export async function importExpenses(userId: string, tripId: string, rows: ImportExpense[], version: number) {
  return appendExpenses(userId, tripId, version, trip => {
    const members = new Set(trip.travelers?.map(t => t.id));
    const bookings = new Set(findUnrecordedBookedItems(trip).map(b => b.id));
    const ids = new Set(trip.expenses?.map(e => e.id));
    const expenses: TripExpense[] = [];
    for (const { currency, participants, ...row } of rows) {
      if (ids.has(row.id)) return '存在已导入的账目，请重新核对';
      ids.add(row.id);
      if (row.bookingId && !bookings.delete(row.bookingId)) return '预订已入账或不可关联，请重新核对';
      const expense: TripExpense = { ...row, createdAt: Date.now() };
      const day = trip.days.find(d => d.date === row.date);
      if (day) expense.dayId = day.id;
      if (currency !== 'CNY') {
        const rate = trip.exchange?.rates[currency];
        if (!rate) return '缺少原币汇率，请刷新汇率后重试';
        expense.fx = { currency, rate };
      }
      if (members.size || row.paidBy || participants) {
        if (!row.paidBy || !members.has(row.paidBy) || !participants?.length ||
            participants.some(id => !members.has(id)) || new Set(participants).size !== participants.length) {
          return '付款人或分摊人无效，请重新选择';
        }
        expense.splitMode = 'equal';
        expense.splits = splitAmountEqually(row.amount, participants);
      }
      expenses.push(expense);
    }
    return expenses;
  });
}

export async function reclassifyExpenses(
  userId: string, tripId: string, updates: ExpenseCategoryUpdate[], version: number
) {
  let error = '';
  const result = await mutateTripData(userId, tripId, current => {
    const trip = current as TripPlan;
    const existing = trip.expenses ?? [];
    const nextCategories = new Map(updates.map(item => [item.id, item.category]));
    if (nextCategories.size !== updates.length) {
      error = '存在重复账单编号，请刷新后重试';
      return null;
    }
    let matched = 0;
    const expenses = existing.map(expense => {
      const category = nextCategories.get(expense.id);
      if (!category) return expense;
      matched++;
      if (expense.category === category) return expense;
      if (category === 'other') return { ...expense, category };
      const { customIcon: _removed, ...rest } = expense;
      return { ...rest, category };
    });
    if (matched !== nextCategories.size) {
      error = '部分账单已变更或删除，请刷新后重试';
      return null;
    }
    return { ...trip, expenses };
  }, version);
  if (error) return { ok: false as const, message: error };
  if (!result.ok) return { ok: false as const, conflict: result.status === 409, message: result.message };
  return { ok: true as const, trip: result.trip as TripPlan, previousVersion: version, version: result.version };
}

async function appendExpenses(
  userId: string, tripId: string, version: number, build: (trip: TripPlan) => TripExpense[] | string
) {
  let error = '';
  const result = await mutateTripData(userId, tripId, current => {
    const trip = current as TripPlan;
    const expenses = build(trip);
    if (typeof expenses === 'string') {
      error = expenses;
      return null;
    }
    const all = [...expenses, ...(trip.expenses ?? [])];
    if (all.length > 10000) {
      error = '账单已达上限，未导入任何费用';
      return null;
    }
    return { ...trip, expenses: all };
  }, version);
  if (error) return { ok: false as const, message: error };
  if (!result.ok) return { ok: false as const, conflict: result.status === 409, message: result.message };
  return { ok: true as const, trip: result.trip as TripPlan, previousVersion: version, version: result.version };
}
