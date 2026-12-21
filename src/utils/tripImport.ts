import type { TripPlan } from '../types/trip';
import { tripPlanSchema } from '../types/tripSchema.ts';
import { normalizeAlternatives } from './alternatives.ts';
import { generateTripId } from './tripId.ts';

// A backup must explicitly contain its itinerary, even when both lists are empty.
const importedTrip = tripPlanSchema.extend({
  name: tripPlanSchema.shape.name.removeDefault(),
  days: tripPlanSchema.shape.days.removeDefault(),
  places: tripPlanSchema.shape.places.removeDefault(),
});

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
  if (parsed && typeof parsed === 'object' && 'trips' in parsed) {
    if (!Array.isArray(parsed.trips)) throw new Error('备份中的 trips 必须是数组');
    candidates = parsed.trips;
  } else {
    candidates = Array.isArray(parsed) ? parsed : [parsed];
  }
  if (!candidates.length) throw new Error('JSON 文件中没有包含任何行程');

  const usedIds = new Set(existingIds);
  return candidates.map((candidate, index) => {
    const result = importedTrip.safeParse(candidate);
    if (!result.success) {
      const field = result.error.issues[0].path.join('.');
      throw new Error(`第 ${index + 1} 条行程格式无效${field ? `，请检查 ${field}` : ''}`);
    }
    const trip = result.data;
    const id = usedIds.has(trip.id) ? generateTripId(usedIds) : trip.id;
    usedIds.add(id);
    const travelers = trip.travelers?.map(({ userId: _removed, ...rest }) => rest);
    return normalizeAlternatives({
      ...trip,
      ...(travelers ? { travelers } : {}),
      id,
      updatedAt: Date.now(),
    });
  });
}
