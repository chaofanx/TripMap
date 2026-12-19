import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient, Prisma } from './generated/prisma/client';
import type { TripChanges } from './schemas';

export class TripConflict extends Error {}

// Run inside one transaction so a failed comparison rolls back the whole batch.
export async function applyTripChanges(
  records: PrismaClient['tripRecord'], workspaceId: string, payload: TripChanges
) {
  const versions: Record<string, number> = Object.create(null);
  for (const { id, version } of payload.removed) {
    const result = await records.deleteMany({ where: { workspaceId, id, updatedAt: new Date(version) } });
    if (result.count !== 1) throw new TripConflict();
  }
  for (const { trip, version, sortOrder } of payload.changes) {
    const { id } = trip;
    const updatedAt = new Date(Math.max(Date.now(), (version ?? 0) + 1));
    const cities = trip.cities ?? (trip.city ? [trip.city] : []);
    const fields = {
      name: trip.name || '未命名行程',
      departureCity: trip.departureCity || '',
      city: trip.city || cities[0] || '',
      cities,
      startDate: trip.startDate || '',
      travelersCount: Math.max(1, Number(trip.travelersCount) || 2),
      data: trip as Prisma.InputJsonObject,
      sortOrder,
      updatedAt,
    };
    if (version === null) {
      // A collision, including another workspace's id, must never become an update.
      const created = await records.createMany({
        data: [{ id, workspaceId, ...fields }], skipDuplicates: true,
      });
      if (!created.count) {
        // PostgreSQL aborts the transaction on P2002. ON CONFLICT DO NOTHING
        // lets us check whether this is an exact retry after a lost response.
        const existing = await records.findFirst({
          where: { id, workspaceId }, select: { data: true, updatedAt: true },
        });
        if (!existing || !isDeepStrictEqual(existing.data, trip)) throw new TripConflict();
        versions[id] = existing.updatedAt.getTime();
        continue;
      }
    } else {
      const where = { id, workspaceId, updatedAt: new Date(version) };
      const existing = await records.findFirst({ where, select: { data: true } });
      const current = existing?.data;
      if (!current || typeof current !== 'object' || Array.isArray(current)) throw new TripConflict();
      // Only the single-expense endpoint may change an existing ledger.
      const result = await records.updateMany({
        where,
        data: { ...fields, data: { ...fields.data, expenses: current.expenses ?? [] } },
      });
      if (result.count !== 1) throw new TripConflict();
    }
    versions[id] = updatedAt.getTime();
  }
  return versions;
}
