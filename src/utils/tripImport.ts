import type { TripPlan } from '../types/trip';
import { normalizeAlternatives } from './alternatives.ts';

/**
 * Parse TripMap JSON exports of any supported shape:
 * 1) Single TripPlan object: { name, days: [...], places: [...] }
 * 2) Workspace / data/trips.json backup: { trips: TripPlan[], activeTripId?: string }
 * 3) Array of TripPlan objects: TripPlan[]
 */
export function parseImportedTripsJson(
  rawText: string,
  existingIds: Set<string> = new Set()
): TripPlan[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('JSON 解析失败：文件不是合法的 JSON 格式');
  }

  let candidates: unknown[];
  if (Array.isArray(parsed)) {
    candidates = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.trips)) {
      candidates = obj.trips;
    } else if (Array.isArray(obj.days) && Array.isArray(obj.places)) {
      candidates = [obj];
    } else {
      throw new Error(
        'JSON 结构不支持：未找到 trips 数组或有效的 days / places 行程字段'
      );
    }
  } else {
    throw new Error('JSON 根结构无效');
  }

  if (candidates.length === 0) {
    throw new Error('JSON 文件中没有包含任何行程');
  }

  const usedIds = new Set(existingIds);
  const now = Date.now();

  return candidates.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`第 ${idx + 1} 条行程格式无效`);
    }
    const raw = item as Record<string, any>;
    if (!Array.isArray(raw.days) || !Array.isArray(raw.places)) {
      throw new Error(
        `行程「${String(raw.name || idx + 1)}」缺少 days 或 places 数组`
      );
    }

    const baseId =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `trip_${now}_${idx}`;
    let finalId = baseId;
    if (usedIds.has(finalId)) {
      finalId = `trip_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
    }
    usedIds.add(finalId);

    const cities =
      Array.isArray(raw.cities) && raw.cities.length > 0
        ? raw.cities.map(String)
        : raw.city
        ? [String(raw.city)]
        : ['未指定'];

    return normalizeAlternatives({
      ...(raw as TripPlan),
      id: finalId,
      name: String(raw.name || `导入行程 ${idx + 1}`),
      city: String(raw.city || cities[0]),
      cities,
      travelersCount: Math.max(1, Number(raw.travelersCount) || 2),
      updatedAt: now,
    });
  });
}

export function downloadTripJson(trip: TripPlan): void {
  const safeName = (trip.name || '行程').replace(/[\\/:*?"<>|]/g, '_');
  const blob = new Blob([JSON.stringify(trip, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}_tripmap.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadAllTripsJson(
  trips: TripPlan[],
  activeTripId: string
): void {
  const blob = new Blob(
    [JSON.stringify({ trips, activeTripId }, null, 2)],
    { type: 'application/json' }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const dateTag = new Date().toISOString().slice(0, 10);
  a.download = `tripmap_全部行程备份_${dateTag}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
