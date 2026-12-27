import type { TripChanges } from './schemas';
import { applyTripChanges, TripConflict } from './tripChanges.js';
import type { Prisma } from './generated/prisma/client';
import { getPrisma } from './prismaClient.js';
import { ratesSchema, type Rates } from '../src/types/currency.ts';
import type { TripRole } from '../src/types/trip.ts';
import { normalizeStoredTrip } from '../src/types/tripSchema.ts';

export interface SavedTripsPayload {
  versions: Record<string, number>;
  roles: Record<string, TripRole>;
  sharedTripIds?: string[];
  trips: Array<Record<string, any>>;
  activeTripId: string;
}

export interface StoredConfig {
  amapWebServiceKey: string;
  amapJsKey: string;
  amapSecurityCode: string;
  airlabsApiKey: string;
  aviationstackKey: string;
  llmBaseUrl?: string;
  llmApiKey?: string;
  llmModel?: string;
  unsplashAccessKey: string;
}

const DEFAULT_CONFIG: StoredConfig = {
  amapWebServiceKey: '',
  amapJsKey: '',
  amapSecurityCode: '',
  airlabsApiKey: '',
  aviationstackKey: '',
  llmBaseUrl: '',
  llmApiKey: '',
  llmModel: '',
  unsplashAccessKey: '',
};

export async function loadSavedTrips(workspaceId: string): Promise<SavedTripsPayload | null> {
  const prisma = getPrisma();
  const [ws, rows] = await Promise.all([
    prisma.workspaceState.findUnique({ where: { id: workspaceId } }),
    prisma.tripRecord.findMany({
      where: {
        OR: [
          { workspaceId },
          { members: { some: { userId: workspaceId } } },
        ],
      },
      include: {
        members: { where: { userId: workspaceId }, select: { role: true } },
        shares: { select: { id: true }, take: 1 },
      },
      orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }],
    }),
  ]);

  if (rows.length === 0) return null;

  const roles: Record<string, TripRole> = {};
  for (const r of rows) {
    roles[r.id] = r.workspaceId === workspaceId
      ? 'owner'
      : r.members[0]?.role === 'admin'
      ? 'admin'
      : 'member';
  }

  return {
    versions: Object.fromEntries(rows.map(r => [r.id, r.updatedAt.getTime()])),
    roles,
    sharedTripIds: rows.filter(r => r.shares.length > 0).map(r => r.id),
    trips: rows.map((r) => normalizeStoredTrip(r.data)),
    activeTripId: ws?.activeTripId && rows.some(r => r.id === ws.activeTripId)
      ? ws.activeTripId
      : rows[0].id,
  };
}

export async function saveTripsState(workspaceId: string, payload: TripChanges) {
  try {
    return await getPrisma().$transaction(async tx => {
      const { activeTripId } = payload;
      await tx.workspaceState.upsert({
        where: { id: workspaceId },
        create: { id: workspaceId, activeTripId },
        update: { activeTripId },
      });
      const versions = await applyTripChanges(tx.tripRecord, workspaceId, payload);
      for (const { trip } of payload.changes) {
        await syncTripUploads(tx, workspaceId, trip);
      }
      return versions;
    }, { timeout: 30000 });
  } catch (error) {
    if (error instanceof TripConflict || (error as { code?: string }).code === 'P2002') return null;
    throw error;
  }
}

export async function loadUserPlanPrefs(
  workspaceId: string
): Promise<Record<string, any> | undefined> {
  const prisma = getPrisma();
  const ws = await prisma.workspaceState.findUnique({
    where: { id: workspaceId },
    select: { planPrefs: true },
  });
  return (ws?.planPrefs as Record<string, any> | null) ?? undefined;
}

export async function saveUserPlanPrefs(
  workspaceId: string,
  planPrefs: Record<string, any>
): Promise<void> {
  const prisma = getPrisma();
  await prisma.workspaceState.upsert({
    where: { id: workspaceId },
    create: {
      id: workspaceId,
      activeTripId: '',
      planPrefs,
    },
    update: {
      planPrefs,
    },
  });
}

export async function loadStoredConfig(): Promise<StoredConfig> {
  const prisma = getPrisma();
  const row = await prisma.appConfig.findUnique({ where: { id: 'default' } });
  if (!row) return { ...DEFAULT_CONFIG };

  return {
    amapWebServiceKey: row.amapWebServiceKey,
    amapJsKey: row.amapJsKey,
    amapSecurityCode: row.amapSecurityCode,
    airlabsApiKey: row.airlabsApiKey,
    aviationstackKey: row.aviationstackKey,
    llmBaseUrl: row.llmBaseUrl,
    llmApiKey: row.llmApiKey,
    llmModel: row.llmModel,
    unsplashAccessKey: row.unsplashAccessKey,
  };
}

export async function saveStoredConfig(nextConfig: StoredConfig): Promise<void> {
  const prisma = getPrisma();
  await prisma.appConfig.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      amapWebServiceKey: nextConfig.amapWebServiceKey || '',
      amapJsKey: nextConfig.amapJsKey || '',
      amapSecurityCode: nextConfig.amapSecurityCode || '',
      airlabsApiKey: nextConfig.airlabsApiKey || '',
      aviationstackKey: nextConfig.aviationstackKey || '',
      llmBaseUrl: nextConfig.llmBaseUrl || '',
      llmApiKey: nextConfig.llmApiKey || '',
      llmModel: nextConfig.llmModel || '',
      unsplashAccessKey: nextConfig.unsplashAccessKey || '',
    },
    update: {
      amapWebServiceKey: nextConfig.amapWebServiceKey || '',
      amapJsKey: nextConfig.amapJsKey || '',
      amapSecurityCode: nextConfig.amapSecurityCode || '',
      airlabsApiKey: nextConfig.airlabsApiKey || '',
      aviationstackKey: nextConfig.aviationstackKey || '',
      llmBaseUrl: nextConfig.llmBaseUrl || '',
      llmApiKey: nextConfig.llmApiKey || '',
      llmModel: nextConfig.llmModel || '',
      unsplashAccessKey: nextConfig.unsplashAccessKey || '',
    },
  });
}

export async function saveUploadedImage(
  filename: string,
  mimeType: string,
  buffer: Buffer,
  uploadedById?: string
): Promise<string> {
  const prisma = getPrisma();
  await prisma.uploadedFile.create({
    data: {
      id: filename,
      mimeType,
      data: new Uint8Array(buffer),
      uploadedById: uploadedById ?? null,
    },
  });
  return `/uploads/${filename}`;
}

// Trip JSON is editable by members. A URL alone must never grant access to a
// foreign upload. Keep established links when another collaborator saves.
async function syncTripUploads(
  tx: Prisma.TransactionClient, userId: string, trip: TripChanges['changes'][number]['trip']
) {
  const ids = new Set<string>();
  for (const item of [...trip.places, ...(trip.bookings ?? [])]) {
    for (const url of item.images ?? []) {
      const match = /^\/uploads\/([\w.-]+)$/.exec(url);
      if (match) ids.add(match[1]);
    }
  }
  const tripId = trip.id;
  const previous = await tx.tripUpload.findMany({ where: { tripId }, select: { fileId: true } });
  const removed = previous.filter(row => !ids.delete(row.fileId));
  if (removed.length) {
    await tx.tripUpload.deleteMany({ where: { tripId, fileId: { in: removed.map(r => r.fileId) } } });
  }
  if (!ids.size) return;
  const owned = await tx.uploadedFile.findMany({
    where: { id: { in: [...ids] }, uploadedById: userId }, select: { id: true },
  });
  // Imported backups may contain missing or inaccessible files. Do not claim them.
  if (owned.length) {
    await tx.tripUpload.createMany({ data: owned.map(({ id }) => ({ tripId, fileId: id })) });
  }
}

export async function loadUploadedImage(
  filename: string, access: { userId: string } | { sharedTripId: string; token: string }
): Promise<{ mimeType: string; data: Buffer } | null> {
  if (!/^[\w.-]+$/.test(filename)) return null;
  const scope: Prisma.UploadedFileWhereInput = 'userId' in access
    ? { OR: [
        { uploadedById: access.userId },
        { trips: { some: { trip: { OR: [
          { workspaceId: access.userId }, { members: { some: { userId: access.userId } } },
        ] } } } },
      ] }
    : { trips: { some: { tripId: access.sharedTripId, trip: {
        shares: { some: { token: access.token, includeImages: true } },
      } } } };
  const file = await getPrisma().uploadedFile.findFirst({
    where: { id: filename, ...scope }, select: { mimeType: true, data: true },
  });
  return file ? { mimeType: file.mimeType, data: Buffer.from(file.data) } : null;
}

export async function loadExchangeRatesCache(): Promise<Rates | null> {
  const prisma = getPrisma();
  const row = await prisma.exchangeRateCache.findUnique({ where: { id: 'default' } });
  if (!row) return null;
  const parsed = ratesSchema.safeParse({
    fetchedAt: Number(row.fetchedAt),
    rates: row.rates,
  });
  return parsed.success ? parsed.data : null;
}

export async function saveExchangeRatesCache(next: Rates): Promise<void> {
  const prisma = getPrisma();
  await prisma.exchangeRateCache.upsert({
    where: { id: 'default' },
    create: {
      id: 'default',
      rates: next.rates,
      fetchedAt: BigInt(next.fetchedAt),
    },
    update: {
      rates: next.rates,
      fetchedAt: BigInt(next.fetchedAt),
    },
  });
}

export type CityCoverSource = 'wikimedia' | 'unsplash' | 'amap' | 'none';

export interface CityCoverRecord {
  city: string;
  imageUrl: string;
  source: CityCoverSource;
  creditName: string;
  creditUrl: string;
  fetchedAt: number;
}

function toCityCoverRecord(row: {
  city: string;
  imageUrl: string;
  source: string;
  creditName: string;
  creditUrl: string;
  fetchedAt: bigint;
}): CityCoverRecord {
  const source: CityCoverSource =
    row.source === 'wikimedia' || row.source === 'unsplash' || row.source === 'amap'
      ? row.source
      : 'none';
  return {
    city: row.city,
    imageUrl: row.imageUrl,
    source,
    creditName: row.creditName,
    creditUrl: row.creditUrl,
    fetchedAt: Number(row.fetchedAt),
  };
}

export async function loadCityCoverCache(city: string): Promise<CityCoverRecord | null> {
  const prisma = getPrisma();
  const row = await prisma.cityCoverCache.findUnique({ where: { city } });
  return row ? toCityCoverRecord(row) : null;
}

export async function loadCityCoverCaches(cities: string[]): Promise<Map<string, CityCoverRecord>> {
  const map = new Map<string, CityCoverRecord>();
  if (cities.length === 0) return map;
  const prisma = getPrisma();
  const rows = await prisma.cityCoverCache.findMany({ where: { city: { in: cities } } });
  for (const row of rows) {
    map.set(row.city, toCityCoverRecord(row));
  }
  return map;
}

export async function saveCityCoverCache(record: CityCoverRecord): Promise<void> {
  const prisma = getPrisma();
  await prisma.cityCoverCache.upsert({
    where: { city: record.city },
    create: {
      city: record.city,
      imageUrl: record.imageUrl,
      source: record.source,
      creditName: record.creditName,
      creditUrl: record.creditUrl,
      fetchedAt: BigInt(record.fetchedAt),
    },
    update: {
      imageUrl: record.imageUrl,
      source: record.source,
      creditName: record.creditName,
      creditUrl: record.creditUrl,
      fetchedAt: BigInt(record.fetchedAt),
    },
  });
}

export async function clearNegativeCityCoverCache(): Promise<void> {
  const prisma = getPrisma();
  await prisma.cityCoverCache.deleteMany({ where: { source: 'none' } });
}
