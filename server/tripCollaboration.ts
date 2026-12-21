import crypto from 'node:crypto';
import type { Prisma } from './generated/prisma/client';
import type { TripRole, TripTraveler } from '../src/types/trip.ts';
import { normalizeStoredTrip } from '../src/types/tripSchema.ts';
import { pickTravelerColor } from '../src/utils/expenseSplit.ts';

export class TripCollabError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isTripAdminRole(role: TripRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export function resolveTripRole(
  workspaceId: string,
  memberRole: string | null | undefined,
  userId: string
): TripRole | null {
  if (workspaceId === userId) return 'owner';
  if (memberRole === 'admin') return 'admin';
  if (memberRole === 'member') return 'member';
  return null;
}

export interface InviteForConsume {
  id: string;
  maxUses: number | null;
  useCount: number;
}

export async function consumeInviteRecord(
  tx: Prisma.TransactionClient,
  invite: InviteForConsume,
  userId: string
): Promise<void> {
  const now = new Date();
  if (invite.maxUses === null) {
    const res = await tx.inviteToken.updateMany({
      where: { id: invite.id, revokedAt: null, expiresAt: { gt: now } },
      data: { useCount: { increment: 1 }, usedById: userId },
    });
    if (res.count !== 1) {
      throw new TripCollabError(400, '邀请链接已失效或已撤销');
    }
    return;
  }

  const nextUsedAt = invite.useCount + 1 >= invite.maxUses ? now : null;
  const res = await tx.inviteToken.updateMany({
    where: {
      id: invite.id,
      revokedAt: null,
      usedAt: null,
      expiresAt: { gt: now },
      useCount: { lt: invite.maxUses },
    },
    data: {
      useCount: { increment: 1 },
      usedById: userId,
      ...(nextUsedAt ? { usedAt: nextUsedAt } : {}),
    },
  });
  if (res.count !== 1) {
    throw new TripCollabError(400, '邀请链接无效、已被使用或已过期');
  }
}

function readTravelersFromData(data: Record<string, unknown>): TripTraveler[] {
  if (!Array.isArray(data.travelers)) return [];
  return data.travelers
    .filter((t): t is TripTraveler => Boolean(t && typeof t === 'object' && !Array.isArray(t)))
    .map((t) => ({ ...t }));
}

export async function attachUserToTripTx(
  tx: Prisma.TransactionClient,
  input: {
    tripId: string;
    userId: string;
    displayName: string;
    tripRole?: string | null;
    travelerId?: string | null;
  }
): Promise<{
  trip: Record<string, unknown>;
  version: number;
  alreadyBound: boolean;
}> {
  const { tripId, userId, displayName } = input;
  const targetTravelerId = input.travelerId || null;
  const targetRole = input.tripRole === 'admin' ? 'admin' : 'member';

  const tripRecord = await tx.tripRecord.findUnique({
    where: { id: tripId },
    include: {
      members: { where: { userId }, select: { id: true, role: true } },
    },
  });
  if (!tripRecord) {
    throw new TripCollabError(404, '目标行程不存在或已被删除');
  }

  const isOwner = tripRecord.workspaceId === userId;
  const existingMembership = tripRecord.members[0] ?? null;

  const data = normalizeStoredTrip(tripRecord.data);
  const travelers = readTravelersFromData(data);
  const existingBoundIdx = travelers.findIndex((t) => t.userId === userId);

  let travelersChanged = false;
  let alreadyBound = false;

  if (targetTravelerId) {
    const targetIdx = travelers.findIndex((t) => t.id === targetTravelerId);
    if (targetIdx < 0) {
      throw new TripCollabError(404, '指定的同行人已不存在');
    }
    if (existingBoundIdx >= 0 && existingBoundIdx !== targetIdx) {
      throw new TripCollabError(409, '该账号已绑定本行程的其他同行人，请先解绑后再操作');
    }
    const existingOwner = travelers[targetIdx].userId;
    if (existingOwner && existingOwner !== userId) {
      throw new TripCollabError(409, '该同行人已绑定其他账号');
    }
    if (existingOwner === userId) {
      alreadyBound = true;
    } else {
      travelers[targetIdx] = { ...travelers[targetIdx], userId };
      travelersChanged = true;
    }
    // Revoke any other active single-use invites targeting this traveler slot
    await tx.inviteToken.updateMany({
      where: {
        tripId,
        travelerId: targetTravelerId,
        revokedAt: null,
        usedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  } else if (existingBoundIdx >= 0) {
    alreadyBound = true;
  } else {
    // General trip join: if travelers list was empty, initialize owner first so AA splits include owner
    if (travelers.length === 0 && !isOwner) {
      const owner = await tx.user.findUnique({
        where: { id: tripRecord.workspaceId },
        select: { displayName: true, username: true },
      });
      travelers.push({
        id: `trv_${crypto.randomUUID()}`,
        name: (owner?.displayName || owner?.username || '房主').slice(0, 100),
        color: pickTravelerColor(0),
        userId: tripRecord.workspaceId,
      });
    }
    travelers.push({
      id: `trv_${crypto.randomUUID()}`,
      name: (displayName.trim() || '新成员').slice(0, 100),
      color: pickTravelerColor(travelers.length),
      userId,
    });
    travelersChanged = true;
  }

  // Ensure TripMember record for non-owner
  if (!isOwner) {
    if (!existingMembership) {
      await tx.tripMember.create({
        data: { tripId, userId, role: targetRole },
      });
    } else if (targetRole === 'admin' && existingMembership.role !== 'admin') {
      await tx.tripMember.update({
        where: { id: existingMembership.id },
        data: { role: 'admin' },
      });
    }
  }

  if (!travelersChanged) {
    return {
      trip: data,
      version: tripRecord.updatedAt.getTime(),
      alreadyBound,
    };
  }

  const updatedAt = new Date(Math.max(Date.now(), tripRecord.updatedAt.getTime() + 1));
  const travelersCount = Math.max(1, travelers.length);
  const nextData = {
    ...data,
    travelers,
    travelersCount,
    updatedAt: updatedAt.getTime(),
  };

  await tx.tripRecord.update({
    where: { id: tripId },
    data: {
      data: nextData as unknown as Prisma.InputJsonObject,
      travelersCount,
      updatedAt,
    },
  });

  return {
    trip: nextData,
    version: updatedAt.getTime(),
    alreadyBound: false,
  };
}

export async function unbindTravelerFromTripTx(
  tx: Prisma.TransactionClient,
  input: { tripId: string; travelerId: string }
): Promise<{ trip: Record<string, unknown>; version: number }> {
  const { tripId, travelerId } = input;
  const tripRecord = await tx.tripRecord.findUnique({ where: { id: tripId } });
  if (!tripRecord) {
    throw new TripCollabError(404, '行程不存在');
  }

  const data = normalizeStoredTrip(tripRecord.data);
  const travelers = readTravelersFromData(data);
  const idx = travelers.findIndex((t) => t.id === travelerId);
  if (idx < 0) {
    throw new TripCollabError(404, '未找到该同行人');
  }

  const boundUserId = travelers[idx].userId;
  if (!boundUserId) {
    throw new TripCollabError(400, '该同行人尚未绑定账号');
  }
  if (boundUserId === tripRecord.workspaceId) {
    throw new TripCollabError(400, '不能解绑行程创建者');
  }

  await tx.tripMember.deleteMany({
    where: { tripId, userId: boundUserId },
  });

  const { userId: _removed, ...rest } = travelers[idx];
  travelers[idx] = rest;

  const updatedAt = new Date(Math.max(Date.now(), tripRecord.updatedAt.getTime() + 1));
  const nextData = {
    ...data,
    travelers,
    updatedAt: updatedAt.getTime(),
  };

  await tx.tripRecord.update({
    where: { id: tripId },
    data: {
      data: nextData as unknown as Prisma.InputJsonObject,
      updatedAt,
    },
  });

  return { trip: nextData, version: updatedAt.getTime() };
}

export async function leaveTripTx(
  tx: Prisma.TransactionClient,
  input: { tripId: string; userId: string }
): Promise<void> {
  const { tripId, userId } = input;
  const tripRecord = await tx.tripRecord.findUnique({ where: { id: tripId } });
  if (!tripRecord) {
    throw new TripCollabError(404, '行程不存在');
  }
  if (tripRecord.workspaceId === userId) {
    throw new TripCollabError(400, '你是该行程的创建者，不能退出；如需移除请直接删除行程');
  }

  const deleted = await tx.tripMember.deleteMany({
    where: { tripId, userId },
  });
  if (deleted.count === 0) {
    throw new TripCollabError(404, '你不是该行程的协作成员');
  }

  const data = normalizeStoredTrip(tripRecord.data);
  const travelers = readTravelersFromData(data);
  let changed = false;
  const nextTravelers = travelers.map((t) => {
    if (t.userId !== userId) return t;
    changed = true;
    const { userId: _removed, ...rest } = t;
    return rest;
  });

  if (changed) {
    const updatedAt = new Date(Math.max(Date.now(), tripRecord.updatedAt.getTime() + 1));
    const nextData = {
      ...data,
      travelers: nextTravelers,
      updatedAt: updatedAt.getTime(),
    };
    await tx.tripRecord.update({
      where: { id: tripId },
      data: {
        data: nextData as unknown as Prisma.InputJsonObject,
        updatedAt,
      },
    });
  }
}
