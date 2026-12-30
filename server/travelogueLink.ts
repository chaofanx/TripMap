import { randomUUID } from 'node:crypto';
import type { Prisma } from './generated/prisma/client.ts';
import { getPrisma } from './prismaClient.ts';
import {
  buildTravelogueItinerary,
  cancelTravelogueQr,
  getTravelogueQrStatus,
  pairCodeSchema,
  pairTravelogue,
  resolveUsefulTravelogueApiUrl,
  revokeTravelogue,
  syncTravelogue,
  startTravelogueQr,
  type TravelogueLinkResponse,
  TravelogueError,
} from './services/usefulTravelogue.ts';

const statusSelect = {
  apiBaseUrl: true,
  bookId: true,
  bookTitle: true,
  startDate: true,
  endDate: true,
  lastSyncedAt: true,
} as const;

type LinkStatusRecord = Prisma.UsefulTravelogueLinkGetPayload<{ select: typeof statusSelect }>;

const pendingSelect = {
  apiBaseUrl: true,
  requestId: true,
  code: true,
  expiresAt: true,
} as const;

type PendingStatusRecord = Prisma.UsefulTraveloguePendingQrGetPayload<{ select: typeof pendingSelect }>;
type PendingQr = Prisma.UsefulTraveloguePendingQrGetPayload<object>;

function publicStatus(link: LinkStatusRecord | null, pending?: PendingStatusRecord | null) {
  const configured = resolveUsefulTravelogueApiUrl();
  const endpointChanged = Boolean(
    (link && link.apiBaseUrl !== configured) || (pending && pending.apiBaseUrl !== configured)
  );
  return {
    configured: Boolean(configured),
    endpointChanged,
    pending: pending ? {
      requestId: pending.requestId,
      // The QR code is not the status credential; never expose pollToken.
      code: !endpointChanged && pending.expiresAt.getTime() > Date.now() ? pending.code : null,
      expiresAt: pending.expiresAt.toISOString(),
    } : null,
    link: link ? {
      bookId: link.bookId,
      bookTitle: link.bookTitle,
      startDate: link.startDate,
      endDate: link.endDate,
      lastSyncedAt: link.lastSyncedAt?.toISOString() ?? null,
    } : null,
  };
}

export type TravelogueStatus = ReturnType<typeof publicStatus>;

function denied(): never {
  throw new TravelogueError('仅行程创建者可以管理好用旅记关联');
}

function errorMessage(err: unknown) {
  return err instanceof TravelogueError
    ? err.message
    : '操作未能确认完成，请刷新关联状态后重试；若小程序已有绑定可先在小程序撤销';
}

async function withOwnedTrip<T>(
  tripId: string,
  userId: string,
  fn: (tx: Prisma.TransactionClient, trip: { id: string; data: Prisma.JsonValue }) => Promise<T>,
): Promise<T> {
  return getPrisma().$transaction(async tx => {
    // Serialize integration writes and concurrent trip changes/deletion across
    // instances; network calls are bounded and never forwarded to user URLs.
    const [trip] = await tx.$queryRaw<{ id: string; data: Prisma.JsonValue }[]>`
      SELECT id, data FROM "TripRecord"
      WHERE id = ${tripId} AND "workspaceId" = ${userId} FOR UPDATE
    `;
    if (!trip) return denied();
    return fn(tx, trip);
  }, { maxWait: 3000, timeout: 25000 });
}

function configuredEndpoint() {
  const url = resolveUsefulTravelogueApiUrl();
  if (!url) throw new TravelogueError('好用旅记接口未配置，请联系站点管理员');
  return url;
}

function ensureSameEndpoint(storedUrl: string) {
  const url = configuredEndpoint();
  if (storedUrl !== url) {
    throw new TravelogueError('好用旅记服务地址已更改，请先在原小程序撤销关联，再解除本地关联');
  }
  return url;
}

export async function getTravelogueStatus(userId: string, tripId: string) {
  try {
    const row = await getPrisma().tripRecord.findFirst({
      where: { workspaceId: userId, id: tripId },
      select: { travelogueLink: { select: statusSelect }, travelogueQr: { select: pendingSelect } },
    });
    if (!row) return denied();
    return { ok: true as const, status: publicStatus(row.travelogueLink, row.travelogueQr) };
  } catch (err) {
    return { ok: false as const, message: errorMessage(err) };
  }
}

export async function linkTravelogueTrip(userId: string, tripId: string, code: unknown) {
  const parsed = pairCodeSchema.safeParse(code);
  if (!parsed.success) return { ok: false as const, message: '请输入好用旅记提供的 22 位有效授权码' };
  // If a remote operation succeeds but the local transaction fails, revoke
  // the orphaned authorization (best effort). The miniapp can also revoke it.
  let remote: { baseUrl: string; token: string } | undefined;
  try {
    const status = await withOwnedTrip(tripId, userId, async (tx, trip) => {
      if (await tx.usefulTravelogueLink.findUnique({ where: { tripId }, select: { tripId: true } })) {
        throw new TravelogueError('此行程已有好用旅记关联，请先解除原关联');
      }
      if (await tx.usefulTraveloguePendingQr.findUnique({ where: { tripId }, select: { tripId: true } })) {
        throw new TravelogueError('请先完成或取消现有扫码关联，再使用一次性授权码');
      }
      const baseUrl = configuredEndpoint();
      const itinerary = buildTravelogueItinerary(trip.data);
      if (itinerary.trip_id !== trip.id) throw new TravelogueError('行程数据编号不一致，请先检查保存状态');
      const linked = await pairTravelogue(baseUrl, {
        code: parsed.data,
        trip_id: trip.id,
        trip_name: itinerary.trip_name,
        start_date: itinerary.start_date,
        end_date: itinerary.end_date,
      });
      remote = { baseUrl, token: linked.token };
      if (linked.start_date !== itinerary.start_date || linked.end_date !== itinerary.end_date) {
        throw new TravelogueError('账本日期与行程不一致，请修改日期后重新授权');
      }
      const row = await tx.usefulTravelogueLink.create({
        data: {
          tripId,
          apiBaseUrl: baseUrl,
          token: linked.token,
          bookId: linked.book_id,
          bookTitle: linked.book_title,
          startDate: linked.start_date,
          endDate: linked.end_date,
        },
        select: statusSelect,
      });
      return publicStatus(row);
    });
    return { ok: true as const, status };
  } catch (err) {
    if (remote) {
      // A commit can succeed although its response is lost. Avoid revoking
      // a token that was persisted successfully on a committed transaction.
      const { baseUrl, token } = remote;
      try {
        const persisted = await getPrisma().usefulTravelogueLink.findUnique({
          where: { tripId }, select: { token: true },
        });
        if (persisted?.token !== token) await revokeTravelogue(baseUrl, token);
      } catch {
        // The response/message must remain free of tokens and remote bodies.
      }
    }
    return { ok: false as const, message: errorMessage(err) };
  }
}

export async function syncTravelogueTrip(userId: string, tripId: string) {
  try {
    return await withOwnedTrip(tripId, userId, async (tx, trip) => {
      const link = await tx.usefulTravelogueLink.findUnique({ where: { tripId } });
      if (!link) throw new TravelogueError('请先关联好用旅记账本');
      const baseUrl = ensureSameEndpoint(link.apiBaseUrl);
      const itinerary = buildTravelogueItinerary(trip.data);
      if (itinerary.trip_id !== trip.id) throw new TravelogueError('行程数据编号不一致，请先检查保存状态');
      if (itinerary.start_date !== link.startDate || itinerary.end_date !== link.endDate) {
        throw new TravelogueError('行程日期已变化，请先解除关联，调整好用旅记账本日期后重新绑定');
      }
      try {
        const result = await syncTravelogue(baseUrl, link.token, {
          trip_id: trip.id,
          trip_name: itinerary.trip_name,
          stops: itinerary.stops,
        });
        const updated = await tx.usefulTravelogueLink.update({
          where: { tripId },
          data: { lastSyncedAt: new Date() },
          select: statusSelect,
        });
        return { ok: true as const, status: publicStatus(updated), result };
      } catch (err) {
        if (!(err instanceof TravelogueError) || !err.revoked) throw err;
        await tx.usefulTravelogueLink.delete({ where: { tripId } });
        return { ok: false as const, message: err.message, status: publicStatus(null) };
      }
    });
  } catch (err) {
    return { ok: false as const, message: errorMessage(err) };
  }
}

export async function unlinkTravelogueTrip(userId: string, tripId: string, forget = false) {
  try {
    const status = await withOwnedTrip(tripId, userId, async (tx) => {
      const link = await tx.usefulTravelogueLink.findUnique({ where: { tripId } });
      if (!link) return publicStatus(null);
      if (forget) {
        // Only offer this explicit recovery when the configured endpoint has
        // changed/disappeared and a normal revoke cannot reach the old server.
        if (!publicStatus(link).endpointChanged) {
          throw new TravelogueError('当前服务地址可用，请使用正常解除关联操作');
        }
      } else {
        const baseUrl = ensureSameEndpoint(link.apiBaseUrl);
        try {
          await revokeTravelogue(baseUrl, link.token);
        } catch (err) {
          if (!(err instanceof TravelogueError) || !err.revoked) throw err;
        }
      }
      await tx.usefulTravelogueLink.delete({ where: { tripId } });
      return publicStatus(null);
    });
    return { ok: true as const, status };
  } catch (err) {
    return { ok: false as const, message: errorMessage(err) };
  }
}

type OwnedTrip = { id: string; data: Prisma.JsonValue };
export type TravelogueQrResult =
  | { ok: true; status: TravelogueStatus; message?: string }
  | { ok: false; message: string; status?: TravelogueStatus };

function currentTripMatches(trip: OwnedTrip, pending: PendingQr) {
  try {
    const itinerary = buildTravelogueItinerary(trip.data);
    return itinerary.trip_id === trip.id &&
      itinerary.trip_name === pending.tripName &&
      itinerary.start_date === pending.startDate &&
      itinerary.end_date === pending.endDate;
  } catch {
    return false;
  }
}

async function revokeClaimedToken(baseUrl: string, token: string) {
  try {
    await revokeTravelogue(baseUrl, token);
  } catch (err) {
    if (!(err instanceof TravelogueError) || !err.revoked) throw err;
  }
}

export async function startTravelogueQrTrip(userId: string, tripId: string): Promise<TravelogueQrResult> {
  let remote: { baseUrl: string; pollToken: string } | undefined;
  try {
    return await withOwnedTrip(tripId, userId, async (tx, trip) => {
      const linked = await tx.usefulTravelogueLink.findUnique({ where: { tripId }, select: statusSelect });
      if (linked) return { ok: true as const, status: publicStatus(linked) };
      const pending = await tx.usefulTraveloguePendingQr.findUnique({ where: { tripId }, select: pendingSelect });
      if (pending) return { ok: true as const, status: publicStatus(null, pending) };
      const baseUrl = configuredEndpoint();
      const itinerary = buildTravelogueItinerary(trip.data);
      if (itinerary.trip_id !== trip.id) throw new TravelogueError('行程数据编号不一致，请先检查保存状态');
      const started = await startTravelogueQr(baseUrl, {
        trip_id: tripId,
        trip_name: itinerary.trip_name,
        start_date: itinerary.start_date,
        end_date: itinerary.end_date,
      });
      remote = { baseUrl, pollToken: started.poll_token };
      const expiresAt = new Date(started.expires_at);
      if (expiresAt.getTime() <= Date.now() || expiresAt.getTime() > Date.now() + 6 * 60_000 ||
          started.code === started.poll_token) {
        throw new TravelogueError('扫码授权有效期或凭证无效，请稍后重试');
      }
      const row = await tx.usefulTraveloguePendingQr.create({
        data: {
          tripId,
          requestId: randomUUID(),
          apiBaseUrl: baseUrl,
          code: started.code,
          pollToken: started.poll_token,
          tripName: itinerary.trip_name,
          startDate: itinerary.start_date,
          endDate: itinerary.end_date,
          expiresAt,
        },
        select: pendingSelect,
      });
      return { ok: true as const, status: publicStatus(null, row) };
    });
  } catch (err) {
    if (remote) {
      // A lost commit response may mean the pending grant was persisted.
      // Serialize the compensating cancel with any concurrent poll/claim.
      const { baseUrl, pollToken } = remote;
      try {
        await withOwnedTrip(tripId, userId, async tx => {
          const pending = await tx.usefulTraveloguePendingQr.findUnique({ where: { tripId }, select: { pollToken: true } });
          if (pending?.pollToken !== pollToken) await cancelTravelogueQr(baseUrl, pollToken);
        });
      } catch {
        // No QR was delivered on a failed start; the unclaimed grant expires.
      }
    }
    return { ok: false as const, message: errorMessage(err) };
  }
}

type ClaimAttempt = { baseUrl: string; token: string; requestId: string };

// A normally completed claim persists the credential and removes the pending
// grant atomically under the trip lock. A failed local commit must never
// revoke a token that another committed result already owns.
async function compensateClaim(userId: string, tripId: string, claim: ClaimAttempt) {
  try {
    await withOwnedTrip(tripId, userId, async tx => {
      const existing = await tx.usefulTravelogueLink.findUnique({ where: { tripId }, select: { token: true } });
      if (existing?.token === claim.token) return;
      await revokeClaimedToken(claim.baseUrl, claim.token);
      await tx.usefulTraveloguePendingQr.deleteMany({
        where: { tripId, requestId: claim.requestId },
      });
    });
  } catch {
    // Keep the original pending credential when the remote/local outcome is
    // uncertain, so another status read can recover it.
  }
}

async function persistClaim(
  tx: Prisma.TransactionClient,
  trip: OwnedTrip,
  pending: PendingQr,
  linked: TravelogueLinkResponse,
  noteAttempt: (claim: ClaimAttempt) => void,
): Promise<TravelogueQrResult> {
  if (!currentTripMatches(trip, pending) ||
      linked.start_date !== pending.startDate || linked.end_date !== pending.endDate) {
    // The user authorized the old snapshot, not this changed itinerary.
    // Revoke before clearing the only recoverable poll credential.
    await revokeClaimedToken(pending.apiBaseUrl, linked.token);
    await tx.usefulTraveloguePendingQr.delete({ where: { tripId: trip.id } });
    return {
      ok: false,
      message: '扫码期间行程名称或日期已变化，旧关联已撤销，请重新生成二维码',
      status: publicStatus(null),
    };
  }
  noteAttempt({ baseUrl: pending.apiBaseUrl, token: linked.token, requestId: pending.requestId });
  const row = await tx.usefulTravelogueLink.create({
    data: {
      tripId: trip.id,
      apiBaseUrl: pending.apiBaseUrl,
      token: linked.token,
      bookId: linked.book_id,
      bookTitle: linked.book_title,
      startDate: linked.start_date,
      endDate: linked.end_date,
    },
    select: statusSelect,
  });
  await tx.usefulTraveloguePendingQr.delete({ where: { tripId: trip.id } });
  return {
    ok: true,
    status: publicStatus(row),
    message: '扫码关联成功，可以手动同步行程了。',
  };
}

async function readQr(
  tx: Prisma.TransactionClient,
  trip: OwnedTrip,
  pending: PendingQr,
  cancel: boolean,
  noteAttempt: (claim: ClaimAttempt) => void,
): Promise<TravelogueQrResult> {
  ensureSameEndpoint(pending.apiBaseUrl);
  const baseUrl = pending.apiBaseUrl;
  const changed = !currentTripMatches(trip, pending);
  if (cancel || changed) {
    const cancelled = await cancelTravelogueQr(baseUrl, pending.pollToken);
    if (cancelled.cancelled) {
      await tx.usefulTraveloguePendingQr.delete({ where: { tripId: trip.id } });
      return changed
        ? { ok: false, status: publicStatus(null), message: '扫码期间行程名称或日期已变化，旧二维码已取消，请重新生成' }
        : { ok: true, status: publicStatus(null), message: '扫码关联已取消。' };
    }
    // Cancellation can lose a race with miniapp confirmation. A false
    // result is not evidence of revocation: always read the claim first.
  }
  const result = await getTravelogueQrStatus(baseUrl, pending.pollToken);
  if (result.status === 'linked') {
    if (cancel) {
      // The user explicitly cancelled this still-pending local grant.
      // Confirmation may have won the remote race, so revoke the scoped
      // link before clearing it. A stale tab may not revoke an already
      // persisted link (checked in updateQr before reaching this branch).
      await revokeClaimedToken(baseUrl, result.link.token);
      await tx.usefulTraveloguePendingQr.delete({ where: { tripId: trip.id } });
      return { ok: true, status: publicStatus(null), message: '扫码关联已取消，刚确认的关联也已撤销。' };
    }
    return persistClaim(tx, trip, pending, result.link, noteAttempt);
  }
  if (result.status === 'expired' || result.status === 'cancelled') {
    await tx.usefulTraveloguePendingQr.delete({ where: { tripId: trip.id } });
    return {
      ok: true,
      status: publicStatus(null),
      message: result.status === 'expired'
        ? '二维码已过期。若小程序曾确认关联但此处未完成，请在小程序撤销旧关联后重试。'
        : '扫码关联已取消。',
    };
  }
  if (cancel || changed) {
    return {
      ok: false,
      status: publicStatus(null, pending),
      message: '尚未确认取消，请刷新扫码状态后再试',
    };
  }
  return { ok: true, status: publicStatus(null, pending) };
}

async function updateQr(
  userId: string, tripId: string, requestId: string, operation: 'poll' | 'cancel' | 'forget',
): Promise<TravelogueQrResult> {
  let claim: ClaimAttempt | undefined;
  try {
    return await withOwnedTrip(tripId, userId, async (tx, trip) => {
      const linked = await tx.usefulTravelogueLink.findUnique({ where: { tripId }, select: statusSelect });
      const pending = await tx.usefulTraveloguePendingQr.findUnique({ where: { tripId } });
      // A stale tab may not cancel a newer QR grant or replace an existing
      // confirmed link. Report the actual current state instead.
      if (linked || !pending || pending.requestId !== requestId) {
        return {
          ok: true as const,
          status: publicStatus(linked, pending),
          ...(linked && operation !== 'poll'
            ? { message: '已完成关联，如需取消请撤销关联。' }
            : {}),
        };
      }
      if (operation === 'forget') {
        if (pending.expiresAt.getTime() > Date.now()) {
          throw new TravelogueError('请先等待二维码过期或使用正常取消操作');
        }
        await tx.usefulTraveloguePendingQr.delete({ where: { tripId } });
        return { ok: true as const, status: publicStatus(null), message: '已解除本地扫码关联。' };
      }
      return readQr(tx, trip, pending, operation === 'cancel', attempt => { claim = attempt; });
    });
  } catch (err) {
    if (claim) await compensateClaim(userId, tripId, claim);
    return { ok: false as const, message: errorMessage(err) };
  }
}

export function pollTravelogueQrTrip(userId: string, tripId: string, requestId: string) {
  return updateQr(userId, tripId, requestId, 'poll');
}

export function cancelTravelogueQrTrip(userId: string, tripId: string, requestId: string, forget = false) {
  return updateQr(userId, tripId, requestId, forget ? 'forget' : 'cancel');
}
