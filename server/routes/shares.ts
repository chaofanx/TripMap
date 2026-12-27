import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Prisma } from '../generated/prisma/client';
import { getRequestOrigin } from '../auth.js';
import { getPrisma } from '../prismaClient.js';
import {
  enforceRateLimit,
  parseOr400,
  readJsonBody,
  sendJson,
} from '../routeUtils.js';
import { tripShareUpdateSchema } from '../schemas.js';
import { loadUploadedImage } from '../storage.js';
import { isTripAdminRole, resolveTripRole } from '../tripCollaboration.js';
import {
  cloneSharedTripForUser,
  isAllowedSharePlaceImage,
  projectPublicTrip,
} from '../tripShare.js';
import type { RouteDefinition } from './types.js';

export interface PublicRouteContext {
  req: IncomingMessage;
  res: ServerResponse;
  pathname: string;
  parsedUrl: URL;
}

export interface PublicRouteDefinition {
  method: string;
  path: string;
  handle: (ctx: PublicRouteContext) => void | Promise<void>;
}

function generateShareToken(): string {
  return crypto.randomBytes(16).toString('base64url');
}

function formatShareMeta(
  req: IncomingMessage,
  row: {
    token: string;
    showDate: boolean;
    includeImages: boolean;
    updatedAt: Date;
  }
) {
  const origin = getRequestOrigin(req);
  return {
    token: row.token,
    shareUrl: `${origin}/s/${encodeURIComponent(row.token)}`,
    showDate: row.showDate,
    includeImages: row.includeImages,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function extractParam(pathname: string, pattern: RegExp, index = 1): string | null {
  const m = pathname.match(pattern);
  if (!m?.[index]) return null;
  try {
    return decodeURIComponent(m[index]);
  } catch {
    return null;
  }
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

export const publicShareRoutes: PublicRouteDefinition[] = [
  // GET /api/public/shares/:token
  {
    method: 'GET',
    path: '/api/public/shares/:token',
    handle: async ({ req, res, pathname }) => {
      if (!await enforceRateLimit(req, res, 'public-share', 60, 60_000)) return;
      const token = extractParam(pathname, /^\/api\/public\/shares\/([^/]+)$/);
      if (!token) {
        sendJson(res, 404, { ok: false, message: '分享链接不存在或已关闭' });
        return;
      }

      const prisma = getPrisma();
      const share = await prisma.tripShare.findUnique({
        where: { token },
        include: { trip: true },
      });
      if (!share?.trip) {
        sendJson(res, 404, { ok: false, message: '分享链接不存在或已关闭' });
        return;
      }

      const trip = projectPublicTrip(share.trip.data, {
        token: share.token,
        showDate: share.showDate,
        includeImages: share.includeImages,
      });

      sendJson(res, 200, {
        ok: true,
        share: {
          token: share.token,
          showDate: share.showDate,
          includeImages: share.includeImages,
          updatedAt: share.updatedAt.toISOString(),
        },
        trip,
      });
    },
  },

  // GET /api/public/shares/:token/image/:imageId
  {
    method: 'GET',
    path: '/api/public/shares/:token/image/:imageId',
    handle: async ({ req, res, pathname }) => {
      if (!await enforceRateLimit(req, res, 'public-share-img', 180, 60_000)) return;
      const match = pathname.match(/^\/api\/public\/shares\/([^/]+)\/image\/([^/]+)$/);
      if (!match) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      let token: string;
      let imageId: string;
      try {
        token = decodeURIComponent(match[1]);
        imageId = decodeURIComponent(match[2]);
      } catch {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }

      const prisma = getPrisma();
      const share = await prisma.tripShare.findUnique({
        where: { token },
        include: { trip: true },
      });
      if (
        !share?.trip ||
        !share.includeImages ||
        !isAllowedSharePlaceImage(share.trip.data, imageId)
      ) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }

      const asset = await loadUploadedImage(imageId, { sharedTripId: share.tripId, token });
      if (!asset) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', asset.mimeType);
      res.setHeader('Cache-Control', 'private, no-store');
      res.end(asset.data);
    },
  },
];

export const protectedShareRoutes: RouteDefinition[] = [
  // GET /api/trips/:tripId/share
  {
    method: 'GET',
    path: '/api/trips/:tripId/share',
    handle: async ({ req, res, pathname, currentUser }) => {
      const tripId = extractParam(pathname, /^\/api\/trips\/([^/]+)\/share$/);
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
      const share = await prisma.tripShare.findUnique({ where: { tripId } });
      sendJson(res, 200, {
        ok: true,
        canManage: isTripAdminRole(access.role),
        share: share ? formatShareMeta(req, share) : null,
      });
    },
  },

  // POST /api/trips/:tripId/share
  {
    method: 'POST',
    path: '/api/trips/:tripId/share',
    handle: async ({ req, res, pathname, currentUser }) => {
      if (!await enforceRateLimit(req, res, 'trip-share-manage', 60, 60_000)) return;
      const tripId = extractParam(pathname, /^\/api\/trips\/([^/]+)\/share$/);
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
        sendJson(res, 403, { ok: false, message: '仅行程创建者或管理员可管理公开分享' });
        return;
      }

      const body = parseOr400(res, tripShareUpdateSchema, await readJsonBody(req));
      if (!body) return;

      const prisma = getPrisma();
      const existing = await prisma.tripShare.findUnique({ where: { tripId } });
      const nextShowDate = body.showDate ?? existing?.showDate ?? false;
      const nextIncludeImages = body.includeImages ?? existing?.includeImages ?? false;
      const nextToken =
        !existing || body.regenerate ? generateShareToken() : existing.token;

      const saved = existing
        ? await prisma.tripShare.update({
            where: { tripId },
            data: {
              token: nextToken,
              showDate: nextShowDate,
              includeImages: nextIncludeImages,
            },
          })
        : await prisma.tripShare.create({
            data: {
              tripId,
              token: nextToken,
              createdById: currentUser.id,
              showDate: nextShowDate,
              includeImages: nextIncludeImages,
            },
          });

      sendJson(res, 200, {
        ok: true,
        canManage: true,
        share: formatShareMeta(req, saved),
      });
    },
  },

  // DELETE /api/trips/:tripId/share
  {
    method: 'DELETE',
    path: '/api/trips/:tripId/share',
    handle: async ({ req, res, pathname, currentUser }) => {
      if (!await enforceRateLimit(req, res, 'trip-share-manage', 60, 60_000)) return;
      const tripId = extractParam(pathname, /^\/api\/trips\/([^/]+)\/share$/);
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
        sendJson(res, 403, { ok: false, message: '仅行程创建者或管理员可管理公开分享' });
        return;
      }

      const prisma = getPrisma();
      await prisma.tripShare.deleteMany({ where: { tripId } });
      sendJson(res, 200, { ok: true });
    },
  },

  // POST /api/shares/:token/clone
  {
    method: 'POST',
    path: '/api/shares/:token/clone',
    handle: async ({ req, res, pathname, currentUser }) => {
      if (!await enforceRateLimit(req, res, 'share-clone', 30, 60_000)) return;
      const token = extractParam(pathname, /^\/api\/shares\/([^/]+)\/clone$/);
      if (!token) {
        sendJson(res, 404, { ok: false, message: '分享链接不存在或已关闭' });
        return;
      }

      const prisma = getPrisma();
      const share = await prisma.tripShare.findUnique({
        where: { token },
        include: { trip: true },
      });
      if (!share?.trip) {
        sendJson(res, 404, { ok: false, message: '分享链接不存在或已关闭' });
        return;
      }

      const cloned = cloneSharedTripForUser(share.trip.data);
      const cities = cloned.cities ?? (cloned.city ? [cloned.city] : []);

      await prisma.$transaction(async (tx) => {
        await tx.tripRecord.updateMany({
          where: { workspaceId: currentUser.id },
          data: { sortOrder: { increment: 1 } },
        });
        await tx.tripRecord.create({
          data: {
            id: cloned.id,
            workspaceId: currentUser.id,
            name: cloned.name || '未命名行程',
            departureCity: '',
            city: cloned.city || cities[0] || '',
            cities,
            startDate: '',
            travelersCount: Math.max(1, Number(cloned.travelersCount) || 2),
            data: cloned as unknown as Prisma.InputJsonObject,
            sortOrder: 0,
            updatedAt: new Date(cloned.updatedAt),
          },
        });
        await tx.workspaceState.upsert({
          where: { id: currentUser.id },
          create: { id: currentUser.id, activeTripId: cloned.id },
          update: { activeTripId: cloned.id },
        });
      });

      sendJson(res, 200, { ok: true, tripId: cloned.id, trip: cloned });
    },
  },
];
