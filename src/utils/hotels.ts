import type { PlaceItem } from '../types/trip';
import { calcStraightDistanceMeters } from './geo';

export interface HotelMetric {
  avgMeters: number;
  within3km: number;
  isBest: boolean;
}

/**
 * Computes average straight-line distance from each hotel to core confirmed spots
 * and flags the single closest hotel when comparing multiple options.
 */
export function computeHotelMetrics(
  hotels: PlaceItem[],
  coreSpots: PlaceItem[]
): Record<string, HotelMetric> {
  const metrics: Record<string, HotelMetric> = {};
  let bestId = '';
  let minAvg = Infinity;

  for (const h of hotels) {
    if (coreSpots.length === 0) {
      metrics[h.id] = { avgMeters: 0, within3km: 0, isBest: false };
      continue;
    }
    let sum = 0;
    let near = 0;
    for (const sp of coreSpots) {
      const d = calcStraightDistanceMeters(h.lng, h.lat, sp.lng, sp.lat);
      sum += d;
      if (d <= 3000) near++;
    }
    const avg = Math.round(sum / coreSpots.length);
    metrics[h.id] = { avgMeters: avg, within3km: near, isBest: false };
    if (avg < minAvg) {
      minAvg = avg;
      bestId = h.id;
    }
  }

  if (bestId && hotels.length > 1 && coreSpots.length > 0) {
    metrics[bestId].isBest = true;
  }
  return metrics;
}
