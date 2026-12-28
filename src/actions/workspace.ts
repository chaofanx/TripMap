'use server';

import { revalidatePath } from 'next/cache';
import { saveExpenseChange } from '@server/expenseChange.ts';
import { saveMicroChange } from '@server/microChange.ts';
import { getServerHeaders, getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { checkRateLimit } from '@server/rateLimit.ts';
import {
  expenseChangeSchema,
  type ExpenseChange,
  microChangeSchema,
  type MicroChange,
} from '@server/schemas.ts';
import {
  mutateTripData,
  saveUserPlanPrefs,
} from '@server/storage.ts';
import type {
  TripBookingItem,
  TripChecklistGroup,
  TripPlan,
  TripSettlement,
  TripTransportLeg,
  TripTraveler,
} from '@/types/trip.ts';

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

export async function mutateBookingsAction(
  tripId: string,
  bookings: TripBookingItem[]
): Promise<{ ok: true; version: number } | { ok: false; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };
  const res = await mutateTripData(session.user.id, tripId, (trip) => ({
    ...trip,
    bookings,
  }));
  if (!res.ok) return { ok: false, message: res.message };
  revalidateTrip(tripId);
  return { ok: true, version: res.version };
}

export async function mutateTransportsAction(
  tripId: string,
  transports: TripTransportLeg[]
): Promise<{ ok: true; version: number } | { ok: false; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };
  const res = await mutateTripData(session.user.id, tripId, (trip) => ({
    ...trip,
    transports,
  }));
  if (!res.ok) return { ok: false, message: res.message };
  revalidateTrip(tripId);
  return { ok: true, version: res.version };
}

export async function mutateChecklistAction(
  tripId: string,
  checklist: TripChecklistGroup[]
): Promise<{ ok: true; version: number } | { ok: false; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };
  const res = await mutateTripData(session.user.id, tripId, (trip) => ({
    ...trip,
    checklists: checklist,
  }));
  if (!res.ok) return { ok: false, message: res.message };
  revalidateTrip(tripId);
  return { ok: true, version: res.version };
}

export async function mutateTravelersAction(
  tripId: string,
  travelers: TripTraveler[],
  travelersCount: number
): Promise<{ ok: true; version: number } | { ok: false; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };
  const res = await mutateTripData(session.user.id, tripId, (trip) => ({
    ...trip,
    travelers,
    travelersCount: Math.max(1, travelersCount),
  }));
  if (!res.ok) return { ok: false, message: res.message };
  revalidateTrip(tripId);
  return { ok: true, version: res.version };
}

export async function saveSettlementsAction(
  tripId: string,
  settlements: TripSettlement[]
): Promise<{ ok: true; version: number } | { ok: false; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };
  const res = await mutateTripData(session.user.id, tripId, (trip) => ({
    ...trip,
    settlements,
  }));
  if (!res.ok) return { ok: false, message: res.message };
  revalidateTrip(tripId);
  return { ok: true, version: res.version };
}

export async function updatePlanPrefsAction(
  planPrefs: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; message: string }> {
  const session = await getServerSession();
  if (!session) return { ok: false, message: '请先登录' };
  await saveUserPlanPrefs(session.user.id, planPrefs);
  return { ok: true };
}
