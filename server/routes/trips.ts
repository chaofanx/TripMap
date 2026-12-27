import { getPrisma } from '../prismaClient.js';
import { createInviteLinkRecord, getRequestOrigin } from '../auth.js';
import {
  bindTravelerSchema,
  createTripInviteSchema,
  unbindTravelerSchema,
  updateTripMemberRoleSchema,
} from '../schemas.js';
import {
  enforceRateLimit,
  parseOr400,
  readJsonBody,
  sendJson,
} from '../routeUtils.js';
import {
  attachUserToTripTx,
  isTripAdminRole,
  leaveTripTx,
  resolveTripRole,
  TripCollabError,
  unbindTravelerFromTripTx,
} from '../tripCollaboration.js';
import { normalizeStoredTrip } from '../../src/types/tripSchema.ts';
import type { RouteDefinition } from './types.js';

function extractTripId(pathname: string, pattern: RegExp): string | null {
  const m = pathname.match(pattern);
  return m ? decodeURIComponent(m[1]) : null;
}

async function loadTripWithRole(tripId: string, userId: string) {
  const prisma = getPrisma();
  const trip = await prisma.tripRecord.findUnique({
    where: { id: tripId },
    include: {
      members: { where: { userId }, select: { role: true } },
    },
  });
  if (!trip) return null;
  const role = resolveTripRole(trip.workspaceId, trip.members[0]?.role, userId);
  if (!role) return null;
  return { trip, role };
}

function handleCollabError(res: Parameters<typeof sendJson>[0], err: unknown) {
  if (err instanceof TripCollabError) {
    sendJson(res, err.status, { ok: false, message: err.message });
    return;
  }
  throw err;
}

export const tripCollabRoutes: RouteDefinition[] = [
  // GET /api/members — lightweight directory of active site members for traveler binding
  {
    method: 'GET',
    path: '/api/members',
    handle: async ({ res }) => {
      const prisma = getPrisma();
      const users = await prisma.user.findMany({
        where: { disabled: false },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
        },
      });
      sendJson(res, 200, { ok: true, members: users });
    },
  },

  // GET /api/trips/:tripId/collaboration
  {
    method: 'GET',
    path: '/api/trips/:tripId/collaboration',
    handle: async ({ req, res, pathname, currentUser, isAdmin }) => {
      const tripId = extractTripId(pathname, /^\/api\/trips\/([^/]+)\/collaboration$/);
      if (!tripId) {
        sendJson(res, 400, { ok: false, message: '缺少行程 ID' });
        return;
      }
      const access = await loadTripWithRole(tripId, currentUser.id);
      if (!access) {
        sendJson(res, 404, { ok: false, message: '行程不存在或无权访问' });
        return;
      }

      const prisma = getPrisma();
      const isTripAdmin = isTripAdminRole(access.role);
      const now = new Date();

      const [owner, memberRows, inviteRows] = await Promise.all([
        prisma.user.findUnique({
          where: { id: access.trip.workspaceId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        }),
        prisma.tripMember.findMany({
          where: { tripId },
          orderBy: { createdAt: 'asc' },
          include: {
            user: {
              select: { id: true, username: true, displayName: true, avatarUrl: true, disabled: true },
            },
          },
        }),
        isTripAdmin
          ? prisma.inviteToken.findMany({
              where: {
                tripId,
                revokedAt: null,
                expiresAt: { gt: now },
              },
              orderBy: { createdAt: 'desc' },
              include: {
                createdBy: { select: { displayName: true, username: true } },
              },
            })
          : Promise.resolve([]),
      ]);

      const origin = getRequestOrigin(req);
      const activeInvites = inviteRows
        .filter((inv) => inv.maxUses === null || (inv.useCount < inv.maxUses && !inv.usedAt))
        .map((inv) => ({
          id: inv.id,
          code: inv.code,
          inviteUrl: `${origin}/invite/${inv.code}`,
          label: inv.label,
          travelerId: inv.travelerId,
          tripRole: inv.tripRole === 'admin' ? 'admin' : 'member',
          allowSignup: inv.allowSignup,
          maxUses: inv.maxUses,
          useCount: inv.useCount,
          createdByName: inv.createdBy.displayName || inv.createdBy.username,
          expiresAt: inv.expiresAt.toISOString(),
          createdAt: inv.createdAt.toISOString(),
        }));

      sendJson(res, 200, {
        ok: true,
        myRole: access.role,
        canInviteNewUsers: isAdmin,
        owner: owner ?? null,
        members: memberRows
          .filter((m) => !m.user.disabled)
          .map((m) => ({
            userId: m.userId,
            role: m.role === 'admin' ? 'admin' : 'member',
            username: m.user.username,
            displayName: m.user.displayName,
            avatarUrl: m.user.avatarUrl,
            joinedAt: m.createdAt.toISOString(),
          })),
        invites: activeInvites,
      });
    },
  },

  // POST /api/trips/:tripId/invites
  {
    method: 'POST',
    path: '/api/trips/:tripId/invites',
    handle: async ({ req, res, pathname, currentUser, isAdmin }) => {
      if (!await enforceRateLimit(req, res, 'trip-invite-create', 30, 5 * 60_000)) return;
      const tripId = extractTripId(pathname, /^\/api\/trips\/([^/]+)\/invites$/);
      if (!tripId) {
        sendJson(res, 400, { ok: false, message: '缺少行程 ID' });
        return;
      }
      const access = await loadTripWithRole(tripId, currentUser.id);
      if (!access) {
        sendJson(res, 404, { ok: false, message: '行程不存在或无权访问' });
        return;
      }
      if (!isTripAdminRole(access.role)) {
        sendJson(res, 403, { ok: false, message: '仅行程管理员可生成邀请链接' });
        return;
      }

      const rawBody = await readJsonBody(req, 16 * 1024);
      const body = parseOr400(res, createTripInviteSchema, rawBody);
      if (!body) return;

      const prisma = getPrisma();
      const data = normalizeStoredTrip(access.trip.data);
      const travelers = Array.isArray(data.travelers) ? data.travelers : [];
      let label = body.label;

      if (body.travelerId) {
        const target = travelers.find(
          (t): t is { id: string; name?: string; userId?: string } =>
            Boolean(t && typeof t === 'object' && !Array.isArray(t) && (t as { id?: unknown }).id === body.travelerId)
        );
        if (!target) {
          sendJson(res, 404, { ok: false, message: '指定的同行人不存在，请先保存行程后重试' });
          return;
        }
        if (target.userId) {
          sendJson(res, 409, { ok: false, message: '该同行人已绑定账号，无需重复生成邀请' });
          return;
        }
        if (!label) {
          label = String(target.name || '').slice(0, 60);
        }
        // Replace any previous active invite for the same traveler slot
        await prisma.inviteToken.updateMany({
          where: {
            tripId,
            travelerId: body.travelerId,
            revokedAt: null,
            usedAt: null,
          },
          data: { revokedAt: new Date() },
        });
      }

      // Only site admins may issue signup-capable invites (2A);
      // Targeted traveler invites are single-use, general trip invites are multi-use (5A).
      const invite = await createInviteLinkRecord({
        createdById: currentUser.id,
        kind: 'trip',
        label: label || access.trip.name.slice(0, 60),
        role: 'member',
        tripId,
        travelerId: body.travelerId ?? null,
        tripRole: body.tripRole,
        allowSignup: isAdmin,
        maxUses: body.travelerId ? 1 : null,
        expiresHours: body.expiresHours,
      });

      sendJson(res, 200, {
        ok: true,
        invite: {
          id: invite.id,
          code: invite.code,
          inviteUrl: `${getRequestOrigin(req)}/invite/${invite.code}`,
          label: invite.label,
          travelerId: invite.travelerId,
          tripRole: invite.tripRole === 'admin' ? 'admin' : 'member',
          allowSignup: invite.allowSignup,
          maxUses: invite.maxUses,
          useCount: invite.useCount,
          expiresAt: invite.expiresAt.toISOString(),
          createdAt: invite.createdAt.toISOString(),
        },
      });
    },
  },

  // DELETE /api/trips/:tripId/invites/:inviteId
  {
    method: 'DELETE',
    path: '/api/trips/:tripId/invites/:inviteId',
    handle: async ({ res, pathname, currentUser }) => {
      const m = pathname.match(/^\/api\/trips\/([^/]+)\/invites\/([^/]+)$/);
      if (!m) {
        sendJson(res, 400, { ok: false, message: '无效请求路径' });
        return;
      }
      const tripId = decodeURIComponent(m[1]);
      const inviteId = decodeURIComponent(m[2]);
      const access = await loadTripWithRole(tripId, currentUser.id);
      if (!access) {
        sendJson(res, 404, { ok: false, message: '行程不存在或无权访问' });
        return;
      }
      if (!isTripAdminRole(access.role)) {
        sendJson(res, 403, { ok: false, message: '仅行程管理员可撤销邀请链接' });
        return;
      }
      await getPrisma().inviteToken.updateMany({
        where: { id: inviteId, tripId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      sendJson(res, 200, { ok: true });
    },
  },

  // POST /api/trips/:tripId/bind-traveler
  {
    method: 'POST',
    path: '/api/trips/:tripId/bind-traveler',
    handle: async ({ req, res, pathname, currentUser }) => {
      const tripId = extractTripId(pathname, /^\/api\/trips\/([^/]+)\/bind-traveler$/);
      if (!tripId) {
        sendJson(res, 400, { ok: false, message: '缺少行程 ID' });
        return;
      }
      const access = await loadTripWithRole(tripId, currentUser.id);
      if (!access) {
        sendJson(res, 404, { ok: false, message: '行程不存在或无权访问' });
        return;
      }
      if (!isTripAdminRole(access.role)) {
        sendJson(res, 403, { ok: false, message: '仅行程管理员可绑定同行人账号' });
        return;
      }

      const rawBody = await readJsonBody(req, 16 * 1024);
      const body = parseOr400(res, bindTravelerSchema, rawBody);
      if (!body) return;

      const prisma = getPrisma();
      const targetUser = await prisma.user.findUnique({
        where: { id: body.userId },
        select: { id: true, displayName: true, username: true, disabled: true },
      });
      if (!targetUser || targetUser.disabled) {
        sendJson(res, 404, { ok: false, message: '目标成员不存在或已被停用' });
        return;
      }

      try {
        const result = await prisma.$transaction((tx) =>
          attachUserToTripTx(tx, {
            tripId,
            userId: targetUser.id,
            displayName: targetUser.displayName || targetUser.username,
            tripRole: body.tripRole,
            travelerId: body.travelerId ?? null,
          })
        );
        sendJson(res, 200, { ok: true, trip: result.trip, version: result.version });
      } catch (err) {
        handleCollabError(res, err);
      }
    },
  },

  // POST /api/trips/:tripId/unbind-traveler
  {
    method: 'POST',
    path: '/api/trips/:tripId/unbind-traveler',
    handle: async ({ req, res, pathname, currentUser }) => {
      const tripId = extractTripId(pathname, /^\/api\/trips\/([^/]+)\/unbind-traveler$/);
      if (!tripId) {
        sendJson(res, 400, { ok: false, message: '缺少行程 ID' });
        return;
      }
      const access = await loadTripWithRole(tripId, currentUser.id);
      if (!access) {
        sendJson(res, 404, { ok: false, message: '行程不存在或无权访问' });
        return;
      }
      if (!isTripAdminRole(access.role)) {
        sendJson(res, 403, { ok: false, message: '仅行程管理员可解绑同行人账号' });
        return;
      }

      const rawBody = await readJsonBody(req, 16 * 1024);
      const body = parseOr400(res, unbindTravelerSchema, rawBody);
      if (!body) return;

      try {
        const result = await getPrisma().$transaction((tx) =>
          unbindTravelerFromTripTx(tx, { tripId, travelerId: body.travelerId })
        );
        sendJson(res, 200, { ok: true, trip: result.trip, version: result.version });
      } catch (err) {
        handleCollabError(res, err);
      }
    },
  },

  // PATCH /api/trips/:tripId/members/:userId
  {
    method: 'PATCH',
    path: '/api/trips/:tripId/members/:userId',
    handle: async ({ req, res, pathname, currentUser }) => {
      const m = pathname.match(/^\/api\/trips\/([^/]+)\/members\/([^/]+)$/);
      if (!m) {
        sendJson(res, 400, { ok: false, message: '无效请求路径' });
        return;
      }
      const tripId = decodeURIComponent(m[1]);
      const targetUserId = decodeURIComponent(m[2]);
      const access = await loadTripWithRole(tripId, currentUser.id);
      if (!access) {
        sendJson(res, 404, { ok: false, message: '行程不存在或无权访问' });
        return;
      }
      if (!isTripAdminRole(access.role)) {
        sendJson(res, 403, { ok: false, message: '仅行程管理员可修改成员权限' });
        return;
      }
      if (targetUserId === access.trip.workspaceId) {
        sendJson(res, 400, { ok: false, message: '不能修改行程创建者的权限' });
        return;
      }

      const rawBody = await readJsonBody(req, 16 * 1024);
      const body = parseOr400(res, updateTripMemberRoleSchema, rawBody);
      if (!body) return;

      const updated = await getPrisma().tripMember.updateMany({
        where: { tripId, userId: targetUserId },
        data: { role: body.role },
      });
      if (updated.count === 0) {
        sendJson(res, 404, { ok: false, message: '未找到该行程成员' });
        return;
      }
      sendJson(res, 200, { ok: true });
    },
  },

  // POST /api/trips/:tripId/leave
  {
    method: 'POST',
    path: '/api/trips/:tripId/leave',
    handle: async ({ res, pathname, currentUser }) => {
      const tripId = extractTripId(pathname, /^\/api\/trips\/([^/]+)\/leave$/);
      if (!tripId) {
        sendJson(res, 400, { ok: false, message: '缺少行程 ID' });
        return;
      }
      try {
        await getPrisma().$transaction((tx) =>
          leaveTripTx(tx, { tripId, userId: currentUser.id })
        );
        sendJson(res, 200, { ok: true });
      } catch (err) {
        handleCollabError(res, err);
      }
    },
  },
];
