import { tripPhase } from '../src/utils/tripPhase.ts';
import { beijingTime } from '../src/utils/nextStop.ts';
import type { TripChanges } from './schemas';
import { applyTripChanges, TripConflict } from './tripChanges.ts';
import type { Prisma } from './generated/prisma/client';
import { getPrisma } from './prismaClient.ts';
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
  qianfanApiKey: string;
  jevBaseUrl: string;
  jevModel: string;
  jevApiKey: string;
  jevEnableImages: boolean;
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
  qianfanApiKey: '',
  jevBaseUrl: 'https://api.typesafe.ai/v1',
  jevModel: 'jev-1.16.0',
  jevApiKey: '',
  jevEnableImages: false,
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

export interface TripSummaryDTO {
  id: string;
  name: string;
  departureCity: string;
  city: string;
  cities: string[];
  startDate: string;
  endDate: string;
  dayCount: number;
  stopCount: number;
  phase: Pick<ReturnType<typeof tripPhase>, 'kind' | 'label'>;
  plannedDays: number;
  hotelCount: number;
  progress: { dayNumber: number; color: string; stops: number }[];
  placeCount: number;
  travelersCount: number;
  updatedAt: number;
  role: TripRole;
  isShared: boolean;
  hasFlight: boolean;
  hasTrain: boolean;
  checkedCount: number;
  totalChecklistCount: number;
  sortOrder: number;
}

export interface TripListOption {
  id: string;
  name: string;
  city: string;
  startDate: string;
  role: TripRole;
  isShared: boolean;
}

export interface SingleTripPayload {
  trip: import('../src/types/trip.ts').TripPlan;
  version: number;
  role: TripRole;
  isShared: boolean;
  tripsList: TripListOption[];
}

interface TripSummaryDayRaw {
  date: unknown;
  dayNumber: unknown;
  color: unknown;
  stopCount: unknown;
}

interface TripSummaryRawRow {
  id: string;
  workspaceId: string;
  name: string;
  departureCity: string;
  city: string;
  cities: unknown;
  startDate: string;
  travelersCount: number;
  sortOrder: number;
  updatedAt: Date | string;
  memberRole: string | null;
  isShared: boolean;
  daysSummary: unknown;
  placeCount: number;
  hotelCount: number;
  outboundFlightNo: string | null;
  outboundKind: string | null;
  returnFlightNo: string | null;
  returnKind: string | null;
  extraHasFlight: boolean;
  extraHasTrain: boolean;
  totalChecklistCount: number;
  checkedCount: number;
}

function mapTripSummaryRow(
  row: TripSummaryRawRow,
  workspaceId: string,
  today: string
): TripSummaryDTO {
  const days = Array.isArray(row.daysSummary)
    ? (row.daysSummary as TripSummaryDayRaw[]).map((d) => ({
        date: typeof d?.date === 'string' ? d.date : '',
        dayNumber: typeof d?.dayNumber === 'number' ? d.dayNumber : 0,
        color: typeof d?.color === 'string' ? d.color : '',
        stopCount: Math.max(0, Number(d?.stopCount) || 0),
      }))
    : [];
  const { kind, label } = tripPhase(
    days as unknown as Parameters<typeof tripPhase>[0],
    today
  );
  let stopCount = 0;
  let endDate = row.startDate || '';
  for (const day of days) {
    stopCount += day.stopCount;
    if (day.date && day.date > endDate) endDate = day.date;
  }
  const mainLegs = [
    row.outboundFlightNo ? { kind: row.outboundKind ?? undefined } : null,
    row.returnFlightNo ? { kind: row.returnKind ?? undefined } : null,
  ].filter((leg): leg is { kind: string | undefined } => leg !== null);
  const hasFlight = mainLegs.some(leg => leg.kind !== 'train') || Boolean(row.extraHasFlight);
  const hasTrain = mainLegs.some(leg => leg.kind === 'train') || Boolean(row.extraHasTrain);
  const cities = Array.isArray(row.cities)
    ? row.cities.filter((c): c is string => typeof c === 'string' && Boolean(c))
    : row.city ? [row.city] : [];
  const role: TripRole = row.workspaceId === workspaceId
    ? 'owner'
    : row.memberRole === 'admin'
      ? 'admin'
      : 'member';

  return {
    id: row.id,
    name: row.name,
    departureCity: row.departureCity || '',
    city: row.city || cities[0] || '',
    cities,
    startDate: days[0]?.date || row.startDate || '',
    endDate,
    phase: { kind, label },
    plannedDays: days.filter(day => day.stopCount > 0).length,
    hotelCount: Number(row.hotelCount) || 0,
    progress: days.slice(0, 5).map(day => ({
      dayNumber: day.dayNumber,
      color: day.color,
      stops: day.stopCount,
    })),
    dayCount: days.length,
    stopCount,
    placeCount: Number(row.placeCount) || 0,
    travelersCount: Math.max(1, row.travelersCount || 1),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.getTime() : new Date(row.updatedAt).getTime(),
    role,
    isShared: Boolean(row.isShared),
    hasFlight,
    hasTrain,
    checkedCount: Number(row.checkedCount) || 0,
    totalChecklistCount: Number(row.totalChecklistCount) || 0,
    sortOrder: row.sortOrder,
  };
}

export async function listTripSummaries(
  workspaceId: string,
  today = beijingTime(Date.now()).today
): Promise<{
  summaries: TripSummaryDTO[];
  activeTripId: string;
  planPrefs: Record<string, any> | undefined;
}> {
  const prisma = getPrisma();
  const [ws, rows] = await Promise.all([
    prisma.workspaceState.findUnique({
      where: { id: workspaceId },
      select: { activeTripId: true, planPrefs: true },
    }),
    prisma.$queryRaw<TripSummaryRawRow[]>`
      SELECT
        t.id,
        t."workspaceId",
        t.name,
        t."departureCity",
        t.city,
        t.cities,
        t."startDate",
        t."travelersCount",
        t."sortOrder",
        t."updatedAt",
        (SELECT m.role FROM "TripMember" m WHERE m."tripId" = t.id AND m."userId" = ${workspaceId} LIMIT 1) AS "memberRole",
        EXISTS (SELECT 1 FROM "TripShare" s WHERE s."tripId" = t.id) AS "isShared",
        CASE WHEN jsonb_typeof(t.data->'days') = 'array' THEN (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'date', CASE WHEN jsonb_typeof(d) = 'object' THEN d->>'date' ELSE NULL END,
              'dayNumber', CASE WHEN jsonb_typeof(d) = 'object' AND jsonb_typeof(d->'dayNumber') = 'number' THEN d->'dayNumber' ELSE NULL END,
              'color', CASE WHEN jsonb_typeof(d) = 'object' THEN d->>'color' ELSE NULL END,
              'stopCount', CASE WHEN jsonb_typeof(d) = 'object' AND jsonb_typeof(d->'stops') = 'array' THEN jsonb_array_length(d->'stops') ELSE 0 END
            ) ORDER BY ord
          ), '[]'::jsonb)
          FROM jsonb_array_elements(t.data->'days') WITH ORDINALITY AS arr(d, ord)
        ) ELSE '[]'::jsonb END AS "daysSummary",
        CASE WHEN jsonb_typeof(t.data->'places') = 'array'
          THEN jsonb_array_length(t.data->'places')
          ELSE 0
        END::int AS "placeCount",
        CASE WHEN jsonb_typeof(t.data->'places') = 'array' THEN (
          SELECT COUNT(*)::int
          FROM jsonb_array_elements(t.data->'places') AS p
          WHERE jsonb_typeof(p) = 'object' AND p->>'category' = 'hotel'
        ) ELSE 0 END AS "hotelCount",
        CASE WHEN jsonb_typeof(t.data->'outboundFlight') = 'object' THEN t.data->'outboundFlight'->>'flightNo' ELSE NULL END AS "outboundFlightNo",
        CASE WHEN jsonb_typeof(t.data->'outboundFlight') = 'object' THEN t.data->'outboundFlight'->>'kind' ELSE NULL END AS "outboundKind",
        CASE WHEN jsonb_typeof(t.data->'returnFlight') = 'object' THEN t.data->'returnFlight'->>'flightNo' ELSE NULL END AS "returnFlightNo",
        CASE WHEN jsonb_typeof(t.data->'returnFlight') = 'object' THEN t.data->'returnFlight'->>'kind' ELSE NULL END AS "returnKind",
        CASE WHEN jsonb_typeof(t.data->'extraTransports') = 'array' THEN EXISTS (
          SELECT 1
          FROM jsonb_array_elements(t.data->'extraTransports') AS tr
          WHERE jsonb_typeof(tr) = 'object' AND tr->>'kind' = 'flight'
        ) ELSE FALSE END AS "extraHasFlight",
        CASE WHEN jsonb_typeof(t.data->'extraTransports') = 'array' THEN EXISTS (
          SELECT 1
          FROM jsonb_array_elements(t.data->'extraTransports') AS tr
          WHERE jsonb_typeof(tr) = 'object' AND tr->>'kind' = 'train'
        ) ELSE FALSE END AS "extraHasTrain",
        CASE WHEN jsonb_typeof(t.data->'checklists') = 'array' THEN (
          SELECT COUNT(*)::int
          FROM jsonb_array_elements(t.data->'checklists') AS g
          CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(g) = 'object' AND jsonb_typeof(g->'items') = 'array'
              THEN g->'items'
              ELSE '[]'::jsonb
            END
          ) AS i
        ) ELSE 0 END AS "totalChecklistCount",
        CASE WHEN jsonb_typeof(t.data->'checklists') = 'array' THEN (
          SELECT COUNT(*)::int
          FROM jsonb_array_elements(t.data->'checklists') AS g
          CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(g) = 'object' AND jsonb_typeof(g->'items') = 'array'
              THEN g->'items'
              ELSE '[]'::jsonb
            END
          ) AS i
          WHERE jsonb_typeof(i) = 'object' AND i->'done' = 'true'::jsonb
        ) ELSE 0 END AS "checkedCount"
      FROM "TripRecord" t
      WHERE t."workspaceId" = ${workspaceId}
         OR EXISTS (
           SELECT 1 FROM "TripMember" m
           WHERE m."tripId" = t.id AND m."userId" = ${workspaceId}
         )
      ORDER BY t."sortOrder" ASC, t."updatedAt" DESC
    `,
  ]);
  const summaries = rows.map(row => mapTripSummaryRow(row, workspaceId, today));
  const activeTripId = ws?.activeTripId && summaries.some(s => s.id === ws.activeTripId)
    ? ws.activeTripId
    : '';
  const planPrefs = (ws?.planPrefs as Record<string, any> | null) ?? undefined;
  return { summaries, activeTripId, planPrefs };
}

export async function loadTripListOptions(workspaceId: string): Promise<TripListOption[]> {
  const prisma = getPrisma();
  const rows = await prisma.tripRecord.findMany({
    where: {
      OR: [
        { workspaceId },
        { members: { some: { userId: workspaceId } } },
      ],
    },
    select: {
      id: true,
      name: true,
      city: true,
      startDate: true,
      workspaceId: true,
      members: { where: { userId: workspaceId }, select: { role: true } },
      shares: { select: { id: true }, take: 1 },
    },
    orderBy: [{ sortOrder: 'asc' }, { updatedAt: 'desc' }],
  });
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    city: r.city,
    startDate: r.startDate,
    role: r.workspaceId === workspaceId
      ? 'owner'
      : r.members[0]?.role === 'admin'
        ? 'admin'
        : 'member',
    isShared: r.shares.length > 0,
  }));
}

export async function loadSingleTrip(
  workspaceId: string,
  tripId: string
): Promise<SingleTripPayload | null> {
  const prisma = getPrisma();
  const [row, tripsList] = await Promise.all([
    prisma.tripRecord.findFirst({
      where: {
        id: tripId,
        OR: [
          { workspaceId },
          { members: { some: { userId: workspaceId } } },
        ],
      },
      include: {
        members: { where: { userId: workspaceId }, select: { role: true } },
        shares: { select: { id: true }, take: 1 },
      },
    }),
    loadTripListOptions(workspaceId),
  ]);
  if (!row) return null;
  const role: TripRole = row.workspaceId === workspaceId
    ? 'owner'
    : row.members[0]?.role === 'admin'
      ? 'admin'
      : 'member';
  return {
    trip: normalizeStoredTrip(row.data) as unknown as import('../src/types/trip.ts').TripPlan,
    version: row.updatedAt.getTime(),
    role,
    isShared: row.shares.length > 0,
    tripsList,
  };
}

export async function saveSingleTrip(
  workspaceId: string,
  tripId: string,
  trip: TripChanges['changes'][number]['trip'],
  expectedVersion: number
): Promise<{ ok: true; version: number } | { ok: false; status: 404 | 409; message: string }> {
  const prisma = getPrisma();
  try {
    return await prisma.$transaction(async tx => {
      const existing = await tx.tripRecord.findFirst({
        where: {
          id: tripId,
          OR: [
            { workspaceId },
            { members: { some: { userId: workspaceId } } },
          ],
        },
        select: { id: true, sortOrder: true, updatedAt: true },
      });
      if (!existing) {
        return { ok: false as const, status: 404 as const, message: '行程不存在或无访问权限' };
      }
      if (existing.updatedAt.getTime() !== expectedVersion) {
        return { ok: false as const, status: 409 as const, message: '行程已在其他设备更新，请核对后再保存' };
      }
      const versions = await applyTripChanges(tx.tripRecord, workspaceId, {
        changes: [{ trip: { ...trip, id: tripId }, version: expectedVersion, sortOrder: existing.sortOrder }],
        removed: [],
        activeTripId: tripId,
      });
      await syncTripUploads(tx, workspaceId, { ...trip, id: tripId });
      await tx.workspaceState.upsert({
        where: { id: workspaceId },
        create: { id: workspaceId, activeTripId: tripId },
        update: { activeTripId: tripId },
      });
      return { ok: true as const, version: versions[tripId] ?? Date.now() };
    }, { timeout: 30000 });
  } catch (error) {
    if (error instanceof TripConflict || (error as { code?: string }).code === 'P2002') {
      return { ok: false, status: 409, message: '行程已变化，未覆盖云端更新' };
    }
    throw error;
  }
}

export async function mutateTripData(
  workspaceId: string,
  tripId: string,
  mutator: (current: Record<string, any>) => Record<string, any> | null,
  expectedVersion?: number
): Promise<{ ok: true; trip: Record<string, any>; version: number } | { ok: false; status: 404 | 409; message: string }> {
  const prisma = getPrisma();
  return prisma.$transaction(async tx => {
    const row = await tx.tripRecord.findFirst({
      where: {
        id: tripId,
        OR: [
          { workspaceId },
          { members: { some: { userId: workspaceId } } },
        ],
      },
      select: { id: true, data: true, updatedAt: true },
    });
    if (!row) {
      return { ok: false as const, status: 404 as const, message: '行程不存在或无权限' };
    }
    const prevVersion = row.updatedAt.getTime();
    if (expectedVersion !== undefined && prevVersion !== expectedVersion) {
      return { ok: false as const, status: 409 as const, message: '行程已被他人修改，请刷新后重试' };
    }
    const current = normalizeStoredTrip(row.data);
    const next = mutator(current);
    if (!next) {
      return { ok: false as const, status: 404 as const, message: '目标记录不存在' };
    }
    const updatedAt = new Date(Math.max(Date.now(), prevVersion + 1));
    const res = await tx.tripRecord.updateMany({
      where: { id: tripId, updatedAt: row.updatedAt },
      data: {
        name: typeof next.name === 'string' && next.name.trim() ? next.name.trim() : undefined,
        departureCity: typeof next.departureCity === 'string' ? next.departureCity : undefined,
        city: typeof next.city === 'string' ? next.city : undefined,
        cities: Array.isArray(next.cities) ? next.cities : undefined,
        startDate: typeof next.startDate === 'string' ? next.startDate : undefined,
        travelersCount: typeof next.travelersCount === 'number' ? Math.max(1, next.travelersCount) : undefined,
        data: { ...next, id: tripId, updatedAt: updatedAt.getTime() } as Prisma.InputJsonValue,
        updatedAt,
      },
    });
    if (res.count === 0) {
      return { ok: false as const, status: 409 as const, message: '行程已被他人修改，请刷新后重试' };
    }
    return {
      ok: true as const,
      trip: { ...next, id: tripId, updatedAt: updatedAt.getTime() },
      version: updatedAt.getTime(),
    };
  }, { timeout: 15000 });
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
    qianfanApiKey: row.qianfanApiKey,
    jevBaseUrl: row.jevBaseUrl,
    jevModel: row.jevModel,
    jevApiKey: row.jevApiKey,
    jevEnableImages: Boolean(row.jevEnableImages),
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
      qianfanApiKey: nextConfig.qianfanApiKey,
      jevBaseUrl: nextConfig.jevBaseUrl,
      jevModel: nextConfig.jevModel,
      jevApiKey: nextConfig.jevApiKey,
      jevEnableImages: Boolean(nextConfig.jevEnableImages),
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
      qianfanApiKey: nextConfig.qianfanApiKey,
      jevBaseUrl: nextConfig.jevBaseUrl,
      jevModel: nextConfig.jevModel,
      jevApiKey: nextConfig.jevApiKey,
      jevEnableImages: Boolean(nextConfig.jevEnableImages),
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
