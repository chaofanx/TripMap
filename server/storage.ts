import path from 'node:path';
import { getPrisma } from './prismaClient.js';

export interface SavedTripsPayload {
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
  planPrefs?: Record<string, any>;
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

export function getStorageMode(): 'postgres' {
  return 'postgres';
}

export async function loadSavedTrips(): Promise<SavedTripsPayload | null> {
  const prisma = getPrisma();
  const [ws, rows] = await Promise.all([
    prisma.workspaceState.findUnique({ where: { id: 'default' } }),
    prisma.tripRecord.findMany({
      where: { workspaceId: 'default' },
      orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }],
    }),
  ]);

  if (rows.length === 0) return null;

  return {
    trips: rows.map((r) => r.data as Record<string, any>),
    activeTripId: ws?.activeTripId || rows[0].id,
  };
}

export async function saveTripsState(payload: SavedTripsPayload): Promise<void> {
  const rawTrips = Array.isArray(payload.trips) ? payload.trips : [];
  const activeTripId = String(payload.activeTripId || '');
  const prisma = getPrisma();

  const normalized = rawTrips.map((trip, i) => ({
    id: String(trip.id || `trip_${Date.now()}_${i}`),
    trip,
    sortOrder: i,
  }));
  const ids = normalized.map((x) => x.id);

  // Use batch array $transaction to pipeline queries atomically without Prisma's 5s interactive TX timeout
  await prisma.$transaction([
    prisma.workspaceState.upsert({
      where: { id: 'default' },
      create: { id: 'default', activeTripId },
      update: { activeTripId },
    }),
    prisma.tripRecord.deleteMany({
      where: {
        workspaceId: 'default',
        id: { notIn: ids.length ? ids : ['__none__'] },
      },
    }),
    ...normalized.map(({ id, trip, sortOrder }) => {
      const cities = Array.isArray(trip.cities)
        ? trip.cities.map(String)
        : trip.city
        ? [String(trip.city)]
        : [];
      const rowData = {
        workspaceId: 'default',
        name: String(trip.name || '未命名行程'),
        departureCity: String(trip.departureCity || ''),
        city: String(trip.city || cities[0] || ''),
        cities,
        startDate: String(trip.startDate || ''),
        travelersCount: Math.max(1, Number(trip.travelersCount) || 2),
        data: trip,
        sortOrder,
      };
      return prisma.tripRecord.upsert({
        where: { id },
        create: { id, ...rowData },
        update: rowData,
      });
    }),
  ]);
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
    planPrefs: (row.planPrefs as Record<string, any> | null) ?? undefined,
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
      planPrefs: nextConfig.planPrefs ?? undefined,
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
      planPrefs: nextConfig.planPrefs ?? undefined,
    },
  });
}

export async function saveUploadedImage(
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<string> {
  const prisma = getPrisma();
  await prisma.uploadedFile.create({
    data: {
      id: filename,
      mimeType,
      data: new Uint8Array(buffer),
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
