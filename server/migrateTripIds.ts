import type { Prisma, PrismaClient } from './generated/prisma/client.ts';
import { generateTripId, isShortTripId } from '../src/utils/tripId.ts';

export interface TripIdMigrationEntry {
  oldId: string;
  newId: string;
  name: string;
}

export interface TripIdMigrationResult {
  dryRun: boolean;
  totalTrips: number;
  migrated: TripIdMigrationEntry[];
  skipped: number;
  updatedMembers: number;
  updatedInvites: number;
  updatedWorkspaces: number;
}

function replaceDataTripId(data: unknown, newId: string): Prisma.InputJsonValue {
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    return { ...(data as Record<string, unknown>), id: newId } as Prisma.InputJsonValue;
  }
  return data as Prisma.InputJsonValue;
}

export async function migrateLegacyTripIds(
  prisma: PrismaClient,
  options: { dryRun?: boolean } = {}
): Promise<TripIdMigrationResult> {
  const dryRun = options.dryRun ?? true;
  const rows = await prisma.tripRecord.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const usedIds = new Set(rows.map((r) => r.id));
  const plan: Array<{ row: (typeof rows)[number]; newId: string }> = [];

  for (const row of rows) {
    if (isShortTripId(row.id)) continue;
    const newId = generateTripId(usedIds);
    usedIds.add(newId);
    plan.push({ row, newId });
  }

  const migrated: TripIdMigrationEntry[] = plan.map(({ row, newId }) => ({
    oldId: row.id,
    newId,
    name: row.name,
  }));
  const skipped = rows.length - plan.length;

  if (plan.length === 0) {
    return {
      dryRun,
      totalTrips: rows.length,
      migrated: [],
      skipped,
      updatedMembers: 0,
      updatedInvites: 0,
      updatedWorkspaces: 0,
    };
  }

  if (dryRun) {
    const oldIds = plan.map((item) => item.row.id);
    const [updatedMembers, updatedInvites, updatedWorkspaces] = await Promise.all([
      prisma.tripMember.count({ where: { tripId: { in: oldIds } } }),
      prisma.inviteToken.count({ where: { tripId: { in: oldIds } } }),
      prisma.workspaceState.count({ where: { activeTripId: { in: oldIds } } }),
    ]);
    return {
      dryRun: true,
      totalTrips: rows.length,
      migrated,
      skipped,
      updatedMembers,
      updatedInvites,
      updatedWorkspaces,
    };
  }

  let updatedMembers = 0;
  let updatedInvites = 0;
  let updatedWorkspaces = 0;

  await prisma.$transaction(
    async (tx) => {
      for (const { row, newId } of plan) {
        const oldId = row.id;
        await tx.tripRecord.create({
          data: {
            id: newId,
            workspaceId: row.workspaceId,
            name: row.name,
            departureCity: row.departureCity,
            city: row.city,
            cities: row.cities as Prisma.InputJsonValue,
            startDate: row.startDate,
            travelersCount: row.travelersCount,
            data: replaceDataTripId(row.data, newId),
            sortOrder: row.sortOrder,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        });

        const [membersRes, invitesRes, workspacesRes] = await Promise.all([
          tx.tripMember.updateMany({
            where: { tripId: oldId },
            data: { tripId: newId },
          }),
          tx.inviteToken.updateMany({
            where: { tripId: oldId },
            data: { tripId: newId },
          }),
          tx.workspaceState.updateMany({
            where: { activeTripId: oldId },
            data: { activeTripId: newId },
          }),
        ]);

        updatedMembers += membersRes.count;
        updatedInvites += invitesRes.count;
        updatedWorkspaces += workspacesRes.count;

        await tx.tripRecord.delete({ where: { id: oldId } });
      }
    },
    { timeout: 60000 }
  );

  return {
    dryRun: false,
    totalTrips: rows.length,
    migrated,
    skipped,
    updatedMembers,
    updatedInvites,
    updatedWorkspaces,
  };
}
