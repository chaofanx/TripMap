import type { TripChanges } from './schemas';
import { applyTripChanges, TripConflict } from './tripChanges.js';
import path from 'node:path';
import { getPrisma } from './prismaClient.js';

export interface SavedTripsPayload {
  versions: Record<string, number>;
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

export async function loadSavedTrips(workspaceId: string): Promise<SavedTripsPayload | null> {
  const prisma = getPrisma();
  const [ws, rows] = await Promise.all([
    prisma.workspaceState.findUnique({ where: { id: workspaceId } }),
    prisma.tripRecord.findMany({
      where: { workspaceId },
      orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }],
    }),
  ]);

  if (rows.length === 0) return null;

  return {
    versions: Object.fromEntries(rows.map(r => [r.id, r.updatedAt.getTime()])),
    trips: rows.map((r) => r.data as Record<string, any>),
    activeTripId: ws?.activeTripId || rows[0].id,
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
