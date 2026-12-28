'use server';

import crypto from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { getRequestOrigin } from '@server/auth.ts';
import { getServerHeaders, getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import { tripShareUpdateSchema } from '@server/schemas.ts';
import { isTripAdminRole, resolveTripRole } from '@server/tripCollaboration.ts';
import { cloneSharedTripForUser } from '@server/tripShare.ts';

function generateShareToken(): string {
  return crypto.randomBytes(16).toString('base64url');
}

async function formatShareMeta(row: {
  token: string;
  showDate: boolean;
  includeImages: boolean;
  updatedAt: Date;
}) {
  const hdrs = await getServerHeaders();
  const origin = getRequestOrigin(hdrs);
  return {
    token: row.token,
    shareUrl: `${origin}/s/${encodeURIComponent(row.token)}`,
    showDate: row.showDate,
    includeImages: row.includeImages,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function loadTripWithRole(tripId: string, userId: string) {
  const prisma = getPrisma();
  const trip = await prisma.tripRecord.findUnique({
    where: { id: tripId },
    include: { members: { where: { userId }, select: { role: true } } },
  });
  if (!trip) return null;
  const role = resolveTripRole(trip.workspaceId, trip.members[0]?.role, userId);
  if (!role) return null;
  return { trip, role };
}

export async function getTripShareAction(tripId: string) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '仅行程创建者或管理员可管理公开分享' };
  }
  const row = await getPrisma().tripShare.findUnique({ where: { tripId } });
  return {
    ok: true as const,
    share: row ? await formatShareMeta(row) : null,
  };
}

export async function upsertTripShareAction(
  tripId: string,
  input: { showDate?: boolean; includeImages?: boolean; regenerate?: boolean }
) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '仅行程创建者或管理员可管理公开分享' };
  }
  const parsed = tripShareUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: '分享设置无效' };

  const prisma = getPrisma();
  const existing = await prisma.tripShare.findUnique({ where: { tripId } });
  const row = existing
    ? await prisma.tripShare.update({
        where: { tripId },
        data: {
          token: parsed.data.regenerate ? generateShareToken() : existing.token,
          showDate: parsed.data.showDate ?? existing.showDate,
          includeImages: parsed.data.includeImages ?? existing.includeImages,
        },
      })
    : await prisma.tripShare.create({
        data: {
          token: generateShareToken(),
          tripId,
          createdById: session.user.id,
          showDate: parsed.data.showDate ?? false,
          includeImages: parsed.data.includeImages ?? false,
        },
      });

  revalidatePath('/');
  return { ok: true as const, share: await formatShareMeta(row) };
}

export async function deleteTripShareAction(tripId: string) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '仅行程创建者或管理员可关闭分享' };
  }
  await getPrisma().tripShare.deleteMany({ where: { tripId } });
  revalidatePath('/');
  return { ok: true as const };
}

export async function clonePublicShareAction(token: string) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录后再复制到我的行程' };

  const prisma = getPrisma();
  const share = await prisma.tripShare.findUnique({
    where: { token },
    include: { trip: true },
  });
  if (!share?.trip) return { ok: false as const, message: '分享链接不存在或已关闭' };

  const cloned = cloneSharedTripForUser(share.trip.data);
  const existing = await prisma.tripRecord.findMany({
    where: { workspaceId: session.user.id },
    select: { sortOrder: true },
  });
  const minSort = existing.length ? Math.min(...existing.map((r) => r.sortOrder)) - 1 : 0;
  const now = new Date();
  await prisma.tripRecord.create({
    data: {
      id: cloned.id,
      workspaceId: session.user.id,
      name: cloned.name,
      departureCity: cloned.departureCity || '',
      city: cloned.city || '',
      cities: cloned.cities || [],
      startDate: cloned.startDate || '',
      travelersCount: Math.max(1, cloned.travelersCount || 1),
      data: { ...cloned, updatedAt: now.getTime() } as any,
      sortOrder: minSort,
      createdAt: now,
      updatedAt: now,
    },
  });

  revalidatePath('/');
  return { ok: true as const, tripId: cloned.id };
}
