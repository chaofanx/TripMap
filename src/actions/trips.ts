'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { Prisma } from '@server/generated/prisma/client';
import { getServerHeaders, getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { checkRateLimit } from '@server/rateLimit.ts';
import { loadSavedTrips, loadSingleTrip, mutateTripData } from '@server/storage.ts';
import { leaveTripTx, TripCollabError } from '@server/tripCollaboration.ts';
import { generateTripId } from '@/utils/tripId.ts';
import { tripPlanSchema } from '@/types/tripSchema.ts';
import type { TripPlan } from '@/types/trip.ts';

type ActionResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; message: string };

async function requireUser() {
  const session = await getServerSession();
  if (!session) return null;
  return session.user;
}

export async function createTripAction(
  tripInput: TripPlan
): Promise<ActionResult<{ tripId: string }>> {
  const user = await requireUser();
  if (!user) return { ok: false, message: '请先登录' };

  const hdrs = await getServerHeaders();
  const rl = await checkRateLimit(hdrs, 'trips-write', 60, 60_000);
  if (!rl.allowed) return { ok: false, message: '操作过于频繁，请稍后再试' };

  const parsed = tripPlanSchema.safeParse(tripInput);
  if (!parsed.success) return { ok: false, message: '行程数据格式不正确' };

  const prisma = getPrisma();
  const existing = await prisma.tripRecord.findMany({
    where: { workspaceId: user.id },
    select: { id: true, sortOrder: true },
  });
  const usedIds = new Set(existing.map((r) => r.id));
  const id = parsed.data.id && !usedIds.has(parsed.data.id)
    ? parsed.data.id
    : generateTripId(usedIds);
  const minSort = existing.length ? Math.min(...existing.map((r) => r.sortOrder)) - 1 : 0;
  const now = new Date();
  const data = { ...parsed.data, id, updatedAt: now.getTime() };

  await prisma.$transaction([
    prisma.tripRecord.create({
      data: {
        id,
        workspaceId: user.id,
        name: data.name,
        departureCity: data.departureCity || '',
        city: data.city || '',
        cities: data.cities || [],
        startDate: data.startDate || '',
        travelersCount: Math.max(1, data.travelersCount || 1),
        data: data as unknown as Prisma.InputJsonValue,
        sortOrder: minSort,
        createdAt: now,
        updatedAt: now,
      },
    }),
    prisma.workspaceState.upsert({
      where: { id: user.id },
      create: { id: user.id, activeTripId: id },
      update: { activeTripId: id },
    }),
  ]);

  revalidatePath('/');
  return { ok: true, tripId: id };
}

export async function renameTripAction(
  tripId: string,
  rawName: string
): Promise<ActionResult> {
  const user = await requireUser();
  if (!user) return { ok: false, message: '请先登录' };

  const nameParsed = z.string().trim().min(1, '行程名称不能为空').max(100, '名称过长').safeParse(rawName);
  if (!nameParsed.success) {
    return { ok: false, message: nameParsed.error.issues[0]?.message || '名称无效' };
  }

  const res = await mutateTripData(user.id, tripId, (trip) => ({
    ...trip,
    name: nameParsed.data,
  }));
  if (!res.ok) return { ok: false, message: res.message };

  revalidatePath('/');
  revalidatePath(`/trip/${encodeURIComponent(tripId)}`, 'layout');
  return { ok: true };
}

export async function duplicateTripAction(
  sourceTripId: string
): Promise<ActionResult<{ tripId: string }>> {
  const user = await requireUser();
  if (!user) return { ok: false, message: '请先登录' };

  const prisma = getPrisma();
  const source = await prisma.tripRecord.findFirst({
    where: {
      id: sourceTripId,
      OR: [
        { workspaceId: user.id },
        { members: { some: { userId: user.id } } },
      ],
    },
  });
  if (!source) return { ok: false, message: '未找到要复制的行程' };

  const existing = await prisma.tripRecord.findMany({
    where: { workspaceId: user.id },
    select: { id: true, sortOrder: true },
  });
  const usedIds = new Set(existing.map((r) => r.id));
  const id = generateTripId(usedIds);
  const minSort = existing.length ? Math.min(...existing.map((r) => r.sortOrder)) - 1 : 0;
  const now = new Date();
  const sourceData = (source.data && typeof source.data === 'object' ? source.data : {}) as Record<string, any>;
  const { placeVotes: _v, stopArrivals: _a, ...rest } = sourceData;
  const nextName = `${source.name}（副本）`.slice(0, 100);
  const data = { ...rest, id, name: nextName, updatedAt: now.getTime() };

  await prisma.tripRecord.create({
    data: {
      id,
      workspaceId: user.id,
      name: nextName,
      departureCity: source.departureCity,
      city: source.city,
      cities: source.cities ?? [],
      startDate: source.startDate,
      travelersCount: source.travelersCount,
      data,
      sortOrder: minSort,
      createdAt: now,
      updatedAt: now,
    },
  });

  revalidatePath('/');
  return { ok: true, tripId: id };
}

export async function deleteTripAction(tripId: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!user) return { ok: false, message: '请先登录' };

  const prisma = getPrisma();
  const deleted = await prisma.tripRecord.deleteMany({
    where: { id: tripId, workspaceId: user.id, travelogueLink: { is: null }, travelogueQr: { is: null } },
  }).catch(err => {
    // A concurrent link may be inserted after the conditional delete begins.
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2003') return { count: 0 };
    throw err;
  });
  if (!deleted.count) {
    const linked = await prisma.tripRecord.findFirst({
      where: { id: tripId, workspaceId: user.id },
      select: { travelogueLink: { select: { tripId: true } }, travelogueQr: { select: { tripId: true } } },
    });
    return { ok: false, message: linked?.travelogueLink || linked?.travelogueQr
      ? '请先在费用页解除好用旅记关联或取消扫码关联'
      : '仅行程创建者可删除行程' };
  }

  revalidatePath('/');
  return { ok: true };
}

export async function importTripsAction(
  tripsInput: TripPlan[]
): Promise<ActionResult<{ tripIds: string[] }>> {
  const user = await requireUser();
  if (!user) return { ok: false, message: '请先登录' };

  const parsed = z.array(tripPlanSchema).min(1).max(20).safeParse(tripsInput);
  if (!parsed.success) return { ok: false, message: '导入文件格式不正确' };

  const prisma = getPrisma();
  const existing = await prisma.tripRecord.findMany({
    where: { workspaceId: user.id },
    select: { id: true, sortOrder: true },
  });
  const usedIds = new Set(existing.map((r) => r.id));
  let sortOrder = existing.length ? Math.min(...existing.map((r) => r.sortOrder)) - 1 : 0;
  const now = new Date();
  const createdIds: string[] = [];

  await prisma.$transaction(async (tx) => {
    for (const raw of parsed.data) {
      const id = generateTripId(usedIds);
      usedIds.add(id);
      createdIds.push(id);
      const { placeVotes: _v, stopArrivals: _a, ...plan } = raw as TripPlan;
      await tx.tripRecord.create({
        data: {
          id,
          workspaceId: user.id,
          name: plan.name,
          departureCity: plan.departureCity || '',
          city: plan.city || '',
          cities: plan.cities || [],
          startDate: plan.startDate || '',
          travelersCount: Math.max(1, plan.travelersCount || 1),
          data: { ...plan, id, updatedAt: now.getTime() } as unknown as Prisma.InputJsonValue,
          sortOrder: sortOrder--,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
    if (createdIds[0]) {
      await tx.workspaceState.upsert({
        where: { id: user.id },
        create: { id: user.id, activeTripId: createdIds[0] },
        update: { activeTripId: createdIds[0] },
      });
    }
  });

  revalidatePath('/');
  return { ok: true, tripIds: createdIds };
}

export async function leaveTripAction(tripId: string): Promise<ActionResult> {
  const user = await requireUser();
  if (!user) return { ok: false, message: '请先登录' };

  const prisma = getPrisma();
  try {
    await prisma.$transaction((tx) => leaveTripTx(tx, { tripId, userId: user.id }));
    revalidatePath('/');
    return { ok: true };
  } catch (err) {
    if (err instanceof TripCollabError) return { ok: false, message: err.message };
    return { ok: false, message: '退出行程失败' };
  }
}

export async function exportTripsAction(tripId?: string): Promise<ActionResult<{ trips: TripPlan[]; activeTripId: string }>> {
  const user = await requireUser();
  if (!user) return { ok: false, message: '请先登录' };
  const rl = await checkRateLimit(await getServerHeaders(), 'trips-export', 30, 60_000);
  if (!rl.allowed) return { ok: false, message: '操作过于频繁，请稍后再试' };
  if (tripId !== undefined) {
    if (!z.string().min(1).max(200).safeParse(tripId).success) return { ok: false, message: '行程编号无效' };
    const loaded = await loadSingleTrip(user.id, tripId);
    if (!loaded) return { ok: false, message: '未找到行程' };
    return { ok: true, trips: [loaded.trip], activeTripId: tripId };
  }
  const saved = await loadSavedTrips(user.id);
  if (!saved) return { ok: false, message: '没有可备份的行程' };
  return { ok: true, trips: saved.trips as TripPlan[], activeTripId: saved.activeTripId };
}
