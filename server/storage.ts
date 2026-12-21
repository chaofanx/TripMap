import type { TripChanges } from './schemas';
import { applyTripChanges, TripConflict } from './tripChanges.js';
import path from 'node:path';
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
      return applyTripChanges(tx.tripRecord, workspaceId, payload);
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

export async function loadUploadedImage(
  filename: string
): Promise<{ mimeType: string; data: Buffer } | null> {
  const safeName = path.basename(filename);
  if (!safeName) return null;

  const prisma = getPrisma();
  const file = await prisma.uploadedFile.findUnique({ where: { id: safeName } });
  if (!file) return null;
  return { mimeType: file.mimeType, data: Buffer.from(file.data) };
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
