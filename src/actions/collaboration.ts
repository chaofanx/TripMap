'use server';

import { revalidatePath } from 'next/cache';
import { createInviteLinkRecord, getRequestOrigin } from '@server/auth.ts';
import { getServerHeaders, getServerSession } from '@server/nextAuth.ts';
import { getPrisma } from '@server/prismaClient.ts';
import {
  bindTravelerSchema,
  createTripInviteSchema,
  unbindTravelerSchema,
  updateTripMemberRoleSchema,
} from '@server/schemas.ts';
import {
  attachUserToTripTx,
  isTripAdminRole,
  resolveTripRole,
  TripCollabError,
  unbindTravelerFromTripTx,
} from '@server/tripCollaboration.ts';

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

export async function listWorkspaceMembersAction() {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const users = await getPrisma().user.findMany({
    where: { disabled: false },
    select: { id: true, username: true, displayName: true, avatarUrl: true, role: true },
    orderBy: { createdAt: 'asc' },
  });
  return { ok: true as const, users };
}

export async function getTripCollaborationAction(tripId: string) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded) return { ok: false as const, message: '行程不存在或无权限' };

  const hdrs = await getServerHeaders();
  const origin = getRequestOrigin(hdrs);
  const prisma = getPrisma();
  const [owner, members, invites] = await Promise.all([
    prisma.user.findUnique({
      where: { id: loaded.trip.workspaceId },
      select: { id: true, username: true, displayName: true, avatarUrl: true },
    }),
    prisma.tripMember.findMany({
      where: { tripId },
      include: {
        user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    isTripAdminRole(loaded.role)
      ? prisma.inviteToken.findMany({
          where: { tripId, kind: 'trip' },
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
      : Promise.resolve([]),
  ]);

  const now = Date.now();
  return {
    ok: true as const,
    role: loaded.role,
    owner,
    members: members.map((m) => ({
      userId: m.userId,
      role: m.role === 'admin' ? ('admin' as const) : ('member' as const),
      joinedAt: m.createdAt.toISOString(),
      user: m.user,
    })),
    invites: invites.map((inv) => {
      const status = inv.revokedAt
        ? 'revoked'
        : inv.expiresAt.getTime() <= now
          ? 'expired'
          : inv.maxUses !== null && (inv.useCount >= inv.maxUses || inv.usedAt)
            ? 'used'
            : 'active';
      return {
        id: inv.id,
        code: inv.code,
        inviteUrl: `${origin}/invite/${encodeURIComponent(inv.code)}`,
        label: inv.label,
        travelerId: inv.travelerId,
        tripRole: inv.tripRole === 'admin' ? ('admin' as const) : ('member' as const),
        allowSignup: inv.allowSignup,
        status: status as 'active' | 'used' | 'expired' | 'revoked',
        expiresAt: inv.expiresAt.toISOString(),
        createdAt: inv.createdAt.toISOString(),
      };
    }),
  };
}

export async function createTripInviteAction(
  tripId: string,
  input: { travelerId?: string; label?: string; tripRole?: 'member' | 'admin'; expiresHours?: number }
) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '仅行程创建者或管理员可创建邀请链接' };
  }
  const parsed = createTripInviteSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: '邀请参数无效' };

  const record = await createInviteLinkRecord({
    createdById: session.user.id,
    kind: 'trip',
    label: parsed.data.label,
    role: 'member',
    tripId,
    travelerId: parsed.data.travelerId ?? null,
    tripRole: parsed.data.tripRole,
    allowSignup: session.user.role === 'admin',
    maxUses: 1,
    expiresHours: parsed.data.expiresHours,
  });
  const hdrs = await getServerHeaders();
  const origin = getRequestOrigin(hdrs);
  return {
    ok: true as const,
    invite: {
      id: record.id,
      code: record.code,
      inviteUrl: `${origin}/invite/${encodeURIComponent(record.code)}`,
      label: record.label,
      travelerId: record.travelerId,
      tripRole: record.tripRole === 'admin' ? ('admin' as const) : ('member' as const),
      allowSignup: record.allowSignup,
      status: 'active' as const,
      expiresAt: record.expiresAt.toISOString(),
      createdAt: record.createdAt.toISOString(),
    },
  };
}

export async function revokeTripInviteAction(tripId: string, inviteId: string) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '仅行程创建者或管理员可撤销邀请' };
  }
  await getPrisma().inviteToken.updateMany({
    where: { id: inviteId, tripId },
    data: { revokedAt: new Date() },
  });
  return { ok: true as const };
}

export async function bindTravelerAction(
  tripId: string,
  input: { travelerId?: string; userId: string; tripRole?: 'member' | 'admin' }
) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '无权限绑定同行人' };
  }
  const parsed = bindTravelerSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, message: '参数无效' };

  const prisma = getPrisma();
  const targetUser = await prisma.user.findUnique({ where: { id: parsed.data.userId } });
  if (!targetUser || targetUser.disabled) return { ok: false as const, message: '目标用户不存在' };

  try {
    const result = await prisma.$transaction((tx) =>
      attachUserToTripTx(tx, {
        tripId,
        userId: targetUser.id,
        displayName: targetUser.displayName,
        tripRole: parsed.data.tripRole,
        travelerId: parsed.data.travelerId,
      })
    );
    revalidatePath(`/trip/${encodeURIComponent(tripId)}`, 'layout');
    return {
      ok: true as const,
      trip: result.trip as unknown as import('@/types/trip.ts').TripPlan,
      version: result.version,
    };
  } catch (err) {
    if (err instanceof TripCollabError) return { ok: false as const, message: err.message };
    return { ok: false as const, message: '绑定失败' };
  }
}

export async function unbindTravelerAction(tripId: string, travelerId: string) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '无权限解绑同行人' };
  }
  const parsed = unbindTravelerSchema.safeParse({ travelerId });
  if (!parsed.success) return { ok: false as const, message: '参数无效' };

  try {
    const result = await getPrisma().$transaction((tx) =>
      unbindTravelerFromTripTx(tx, { tripId, travelerId: parsed.data.travelerId })
    );
    revalidatePath(`/trip/${encodeURIComponent(tripId)}`, 'layout');
    return {
      ok: true as const,
      trip: result.trip as unknown as import('@/types/trip.ts').TripPlan,
      version: result.version,
    };
  } catch (err) {
    if (err instanceof TripCollabError) return { ok: false as const, message: err.message };
    return { ok: false as const, message: '解绑失败' };
  }
}

export async function updateTripMemberRoleAction(
  tripId: string,
  userId: string,
  role: 'member' | 'admin'
) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || loaded.role !== 'owner') {
    return { ok: false as const, message: '仅行程创建者可修改协作者角色' };
  }
  const parsed = updateTripMemberRoleSchema.safeParse({ role });
  if (!parsed.success) return { ok: false as const, message: '角色无效' };

  await getPrisma().tripMember.updateMany({
    where: { tripId, userId },
    data: { role: parsed.data.role },
  });
  return { ok: true as const };
}

export async function removeTripMemberAction(tripId: string, userId: string) {
  const session = await getServerSession();
  if (!session) return { ok: false as const, message: '请先登录' };
  const loaded = await loadTripWithRole(tripId, session.user.id);
  if (!loaded || !isTripAdminRole(loaded.role)) {
    return { ok: false as const, message: '无权限移除成员' };
  }
  await getPrisma().tripMember.deleteMany({ where: { tripId, userId } });
  revalidatePath(`/trip/${encodeURIComponent(tripId)}`, 'layout');
  return { ok: true as const };
}
