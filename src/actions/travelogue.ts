'use server';

import { getServerHeaders, getServerSession } from '@server/nextAuth.ts';
import { checkRateLimit } from '@server/rateLimit.ts';
import {
  cancelTravelogueQrTrip,
  getTravelogueStatus,
  linkTravelogueTrip,
  pollTravelogueQrTrip,
  startTravelogueQrTrip,
  syncTravelogueTrip,
  unlinkTravelogueTrip,
  type TravelogueStatus,
  type TravelogueQrResult,
} from '@server/travelogueLink.ts';
import type { TravelogueSyncResult } from '@server/services/usefulTravelogue.ts';

const invalid = { ok: false as const, message: '行程编号无效' };
const unauthorized = { ok: false as const, message: '请先登录' };
const limited = { ok: false as const, message: '操作过于频繁，请稍后重试' };
const validTripId = (tripId: unknown): tripId is string =>
  typeof tripId === 'string' && tripId.length > 0 && tripId.length <= 200;

async function allowWrite() {
  const headers = await getServerHeaders();
  return (await checkRateLimit(headers, 'travelogue-write', 20, 60_000)).allowed;
}

export async function getTravelogueStatusAction(tripId: string) {
  const session = await getServerSession();
  if (!session) return unauthorized;
  if (!validTripId(tripId)) return invalid;
  return getTravelogueStatus(session.user.id, tripId);
}

// Next Server Actions enforce same-origin POSTs. Session and ownership are
// checked again for each action, not assumed from the client role.
export async function linkTravelogueAction(tripId: string, code: string) {
  const session = await getServerSession();
  if (!session) return unauthorized;
  if (!validTripId(tripId)) return invalid;
  if (!await allowWrite()) return limited;
  return linkTravelogueTrip(session.user.id, tripId, code);
}

export async function syncTravelogueAction(tripId: string): Promise<
  { ok: true; status: TravelogueStatus; result: TravelogueSyncResult } |
  { ok: false; message: string; status?: TravelogueStatus }
> {
  const session = await getServerSession();
  if (!session) return unauthorized;
  if (!validTripId(tripId)) return invalid;
  if (!await allowWrite()) return limited;
  return syncTravelogueTrip(session.user.id, tripId);
}

export async function unlinkTravelogueAction(tripId: string, forget = false) {
  const session = await getServerSession();
  if (!session) return unauthorized;
  if (!validTripId(tripId) || typeof forget !== 'boolean') return invalid;
  if (!await allowWrite()) return limited;
  return unlinkTravelogueTrip(session.user.id, tripId, forget);
}

function validRequestId(requestId: unknown): requestId is string {
  return typeof requestId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId);
}

export async function startTravelogueQrAction(tripId: string): Promise<TravelogueQrResult> {
  const session = await getServerSession();
  if (!session) return unauthorized;
  if (!validTripId(tripId)) return invalid;
  if (!await allowWrite()) return limited;
  return startTravelogueQrTrip(session.user.id, tripId);
}

export async function pollTravelogueQrAction(tripId: string, requestId: string): Promise<TravelogueQrResult> {
  const session = await getServerSession();
  if (!session) return unauthorized;
  if (!validTripId(tripId) || !validRequestId(requestId)) return invalid;
  const headers = await getServerHeaders();
  if (!(await checkRateLimit(headers, 'travelogue-qr-poll', 45, 60_000)).allowed) return limited;
  return pollTravelogueQrTrip(session.user.id, tripId, requestId);
}

export async function cancelTravelogueQrAction(tripId: string, requestId: string, forget = false): Promise<TravelogueQrResult> {
  const session = await getServerSession();
  if (!session) return unauthorized;
  if (!validTripId(tripId) || !validRequestId(requestId) || typeof forget !== 'boolean') return invalid;
  if (!await allowWrite()) return limited;
  return cancelTravelogueQrTrip(session.user.id, tripId, requestId, forget);
}
