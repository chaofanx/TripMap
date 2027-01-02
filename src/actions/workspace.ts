'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { importExpenses, reclassifyExpenses, recordBookingExpenses, saveExpenseChange } from '@server/expenseChange.ts';
import {
  expenseImportSchema,
  expenseReclassifySchema,
  type ExpenseCategoryUpdate,
  type ImportExpense,
} from '@/types/expenseImport.ts';
import { saveMicroChange } from '@server/microChange.ts';
import { getServerHeaders, getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { checkRateLimit } from '@server/rateLimit.ts';
import {
  expenseChangeSchema,
  microChangeSchema,
  type MicroChange,
} from '@server/schemas.ts';
import { saveUserPlanPrefs } from '@server/storage.ts';
import type { TripPlan } from '@/types/trip.ts';

function revalidateTrip(tripId: string) {
  revalidatePath(`/trip/${encodeURIComponent(tripId)}`, 'layout');
}

export async function microChangeAction(
  change: MicroChange
): Promise<{ ok: true; trip: TripPlan; version: number; previousVersion: number } | { ok: false; conflict?: boolean; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };

  const hdrs = await getServerHeaders();
  const rl = await checkRateLimit(hdrs, 'micro-change', 240, 60_000);
  if (!rl.allowed) return { ok: false, message: '操作过于频繁，请稍后再试' };

  const parsed = microChangeSchema.safeParse(change);
  if (!parsed.success) return { ok: false, message: '参数无效' };

  const result = await saveMicroChange(getPrisma().tripRecord, session.user.id, parsed.data);
  if (!result) {
    return { ok: false, conflict: true, message: '行程已变化，请刷新后重试' };
  }
  revalidateTrip(parsed.data.tripId);
  return {
    ok: true,
    trip: result.trip as unknown as TripPlan,
    version: result.version,
    previousVersion: result.previousVersion,
  };
}

export async function saveExpenseAction(
  change: {
    tripId: string;
    previous: import('@/types/trip.ts').TripExpense | null;
    expense: import('@/types/trip.ts').TripExpense | null;
  }
): Promise<{ ok: true; trip: TripPlan; version: number; previousVersion: number } | { ok: false; conflict?: boolean; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };

  const hdrs = await getServerHeaders();
  const rl = await checkRateLimit(hdrs, 'expense-save', 120, 60_000);
  if (!rl.allowed) return { ok: false, message: '操作过于频繁，请稍后再试' };

  const parsed = expenseChangeSchema.safeParse(change);
  if (!parsed.success) return { ok: false, message: '账目信息无效' };

  const result = await saveExpenseChange(getPrisma().tripRecord, session.user.id, parsed.data);
  if (!result) {
    return { ok: false, conflict: true, message: '账本已变化或已达上限，请刷新行程后核对' };
  }
  revalidateTrip(parsed.data.tripId);
  return {
    ok: true,
    trip: result.trip as unknown as TripPlan,
    version: result.version,
    previousVersion: result.previousVersion,
  };
}

export async function recordBookingsAction(tripId: string, ids: string[], version: number) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const rl = await checkRateLimit(await getServerHeaders(), 'expense-save', 120, 60_000);
  if (!rl.allowed) return { ok: false as const, message: '操作过于频繁，请稍后再试' };
  const id = z.string().min(1).max(200);
  const parsed = z.object({
    tripId: id, ids: z.array(id).min(1).max(1000), version: z.number().int().positive(),
  }).safeParse({ tripId, ids, version });
  if (!parsed.success) return { ok: false as const, message: '预订参数无效' };
  const result = await recordBookingExpenses(session.user.id, tripId, ids, version);
  if (result.ok) revalidateTrip(tripId);
  return result;
}

export async function importExpensesAction(tripId: string, rows: ImportExpense[], version: number) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const rl = await checkRateLimit(await getServerHeaders(), 'expense-save', 120, 60_000);
  if (!rl.allowed) return { ok: false as const, message: '操作过于频繁，请稍后再试' };
  const parsed = expenseImportSchema.safeParse({ tripId, rows, version });
  if (!parsed.success) return { ok: false as const, message: '导入账目信息无效，请核对后重试' };
  const result = await importExpenses(session.user.id, tripId, parsed.data.rows, version);
  if (result.ok) revalidateTrip(tripId);
  return result;
}

export async function reclassifyExpensesAction(
  tripId: string,
  updates: ExpenseCategoryUpdate[],
  version: number
) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const rl = await checkRateLimit(await getServerHeaders(), 'expense-save', 120, 60_000);
  if (!rl.allowed) return { ok: false as const, message: '操作过于频繁，请稍后再试' };
  const parsed = expenseReclassifySchema.safeParse({ tripId, updates, version });
  if (!parsed.success) return { ok: false as const, message: '分类变更信息无效，请刷新后重试' };
  const result = await reclassifyExpenses(session.user.id, parsed.data.tripId, parsed.data.updates, parsed.data.version);
  if (result.ok) revalidateTrip(parsed.data.tripId);
  return result;
}

export async function updatePlanPrefsAction(
  planPrefs: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };
  await saveUserPlanPrefs(session.user.id, planPrefs);
  return { ok: true };
}
