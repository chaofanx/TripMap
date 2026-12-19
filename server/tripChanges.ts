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
      await records.create({ data: { id, workspaceId, ...fields } });
    } else {
      const result = await records.updateMany({
        where: { id, workspaceId, updatedAt: new Date(version) },
        data: fields,
      });
      if (result.count !== 1) throw new TripConflict();
    }
    versions[id] = updatedAt.getTime();
  }
  return versions;
}
