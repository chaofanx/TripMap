import { tripPlanSchema } from '../src/types/tripSchema.ts';
import type { Prisma, PrismaClient } from './generated/prisma/client';
import type { MicroChange } from './schemas';

export async function saveMicroChange(
  records: PrismaClient['tripRecord'], userId: string, change: MicroChange
) {
  const where = {
    id: change.tripId,
    OR: [{ workspaceId: userId }, { members: { some: { userId } } }],
  };
  for (let attempt = 0; attempt <= 3; attempt++) {
    const row = await records.findFirst({ where, select: { data: true, updatedAt: true } });
    if (!row) return null;
    const parsed = tripPlanSchema.safeParse(row.data);
    if (!parsed.success) return null;
    const trip = parsed.data;
    switch (change.kind) {
      case 'place_vote': {
        const { placeId, wanted } = change;
        if (!trip.places.some(p => p.id === placeId)) return null;
        const votes = trip.placeVotes ?? {};
        const voters = new Set(Object.hasOwn(votes, placeId) ? votes[placeId] : []);
        if (wanted) voters.add(userId);
        else voters.delete(userId);
        trip.placeVotes = { ...votes, [placeId]: [...voters] };
        if (!voters.size) delete trip.placeVotes[placeId];
        break;
      }
      case 'stop_arrival': {
        const { stopId, arrivedAt } = change;
        if (!trip.days.some(day => day.stops.some(stop => stop.id === stopId))) return null;
        if (arrivedAt === null) delete trip.stopArrivals?.[stopId];
        else trip.stopArrivals = { ...trip.stopArrivals, [stopId]: arrivedAt };
        break;
      }
      case 'checklist_toggle': {
        const group = trip.checklists?.find(g => g.id === change.groupId);
        const item = group?.items.find(i => i.id === change.itemId);
        if (!item) return null;
        item.done = change.done;
        break;
      }
    }
    const previousVersion = row.updatedAt.getTime();
    const version = Math.max(Date.now(), previousVersion + 1);
    trip.updatedAt = version;
    const result = await records.updateMany({
      where: { ...where, updatedAt: row.updatedAt },
      data: { data: trip as Prisma.InputJsonObject, updatedAt: new Date(version) },
    });
    if (result.count === 1) return { trip, previousVersion, version };
  }
  return null;
}
