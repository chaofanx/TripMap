import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient, Prisma } from './generated/prisma/client';
import type { TripChanges } from './schemas';

export class TripConflict extends Error {}

function sanitizeTravelerBindings(
  incomingTravelers: unknown,
  currentTravelers: unknown,
  callerUserId: string
): unknown {
  if (!Array.isArray(incomingTravelers)) return incomingTravelers;
  const currentList = Array.isArray(currentTravelers) ? currentTravelers : [];
  const existingUserById = new Map<string, string>();
  const existingBoundTravelers = new Map<string, Record<string, unknown>>();
  let callerAlreadyBound = false;

  for (const item of currentList) {
    if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string') {
      if (typeof item.userId === 'string' && item.userId) {
        existingUserById.set(item.id, item.userId);
        existingBoundTravelers.set(item.id, item as Record<string, unknown>);
        if (item.userId === callerUserId) callerAlreadyBound = true;
      }
    }
  }

  const seenIds = new Set<string>();
  let callerUsedInIncoming = false;

  const result = incomingTravelers.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    const t = { ...(raw as Record<string, unknown>) };
    const id = typeof t.id === 'string' ? t.id : '';
    if (id) seenIds.add(id);

    const existingUid = id ? existingUserById.get(id) : undefined;
    if (existingUid) {
      // Preserve server-managed user binding; unbinding happens only via dedicated endpoints.
      t.userId = existingUid;
      if (existingUid === callerUserId) callerUsedInIncoming = true;
    } else if (t.userId === callerUserId && !callerAlreadyBound && !callerUsedInIncoming) {
      // Allow self-binding when initializing or adding self as a traveler.
      callerUsedInIncoming = true;
    } else {
      delete t.userId;
    }
    return t;
  });

  // A trip save must not drop an account-bound traveler; unbinding is explicit.
  for (const [id, bound] of existingBoundTravelers) {
    if (!seenIds.has(id)) {
      result.push(bound);
    }
  }

  return result;
}

// Run inside one transaction so a failed comparison rolls back the whole batch.
export async function applyTripChanges(
  records: PrismaClient['tripRecord'], workspaceId: string, payload: TripChanges
) {
  const versions: Record<string, number> = Object.create(null);
  for (const { id, version } of payload.removed) {
    // Only the trip owner (workspaceId) can delete a trip.
    const result = await records.deleteMany({ where: { workspaceId, id, updatedAt: new Date(version), travelogueLink: { is: null }, travelogueQr: { is: null } } });
    if (result.count !== 1) throw new TripConflict();
  }
  for (const { trip, version, sortOrder } of payload.changes) {
    const { placeVotes: _votes, stopArrivals: _arrivals, ...plan } = trip;
    const { id } = plan;
    const updatedAt = new Date(Math.max(Date.now(), (version ?? 0) + 1));
    const cities = trip.cities ?? (trip.city ? [trip.city] : []);
    const fields = {
      name: trip.name || '未命名行程',
      departureCity: trip.departureCity || '',
      city: trip.city || cities[0] || '',
      cities,
      startDate: trip.startDate || '',
      travelersCount: Math.max(1, Number(trip.travelersCount) || 2),
      data: plan as Prisma.InputJsonObject,
      sortOrder,
      updatedAt,
    };
    if (version === null) {
      // A collision, including another workspace's id, must never become an update.
      const sanitizedTrip = trip.travelers
        ? { ...plan, travelers: sanitizeTravelerBindings(trip.travelers, [], workspaceId) }
        : plan;
      const created = await records.createMany({
        data: [{ id, workspaceId, ...fields, data: sanitizedTrip as Prisma.InputJsonObject }],
        skipDuplicates: true,
      });
      if (!created.count) {
        // PostgreSQL aborts the transaction on P2002. ON CONFLICT DO NOTHING
        // lets us check whether this is an exact retry after a lost response.
        const existing = await records.findFirst({
          where: { id, workspaceId }, select: { data: true, updatedAt: true },
        });
        if (!existing || !isDeepStrictEqual(existing.data, sanitizedTrip)) throw new TripConflict();
        versions[id] = existing.updatedAt.getTime();
        continue;
      }
    } else {
      const existing = await records.findFirst({
        where: {
          id,
          updatedAt: new Date(version),
          OR: [
            { workspaceId },
            { members: { some: { userId: workspaceId } } },
          ],
        },
        select: { data: true, workspaceId: true },
      });
      const current = existing?.data;
      if (!current || typeof current !== 'object' || Array.isArray(current)) throw new TripConflict();
      const ownerWorkspaceId = existing.workspaceId ?? workspaceId;
      const sanitizedTravelers = fields.data.travelers !== undefined
        ? sanitizeTravelerBindings(fields.data.travelers, current.travelers, workspaceId)
        : current.travelers;
      const placeIds = new Set(trip.places?.map(p => p.id));
      const stopIds = new Set(trip.days?.flatMap(day => day.stops.map(s => s.id)));
      const nextData = {
        ...fields.data,
        placeVotes: Object.fromEntries(Object.entries(current.placeVotes ?? {}).filter(([id]) => placeIds.has(id))),
        stopArrivals: Object.fromEntries(Object.entries(current.stopArrivals ?? {}).filter(([id]) => stopIds.has(id))),
        ...(sanitizedTravelers !== undefined ? { travelers: sanitizedTravelers } : {}),
        // Only the single-expense endpoint may change an existing ledger.
        expenses: current.expenses ?? [],
      };
      const updateData = ownerWorkspaceId === workspaceId
        ? { ...fields, data: nextData }
        : {
            name: fields.name,
            departureCity: fields.departureCity,
            city: fields.city,
            cities: fields.cities,
            startDate: fields.startDate,
            travelersCount: fields.travelersCount,
            data: nextData,
            updatedAt: fields.updatedAt,
          };
      const result = await records.updateMany({
        where: { id, workspaceId: ownerWorkspaceId, updatedAt: new Date(version) },
        data: updateData,
      });
      if (result.count !== 1) throw new TripConflict();
    }
    versions[id] = updatedAt.getTime();
  }
  return versions;
}
