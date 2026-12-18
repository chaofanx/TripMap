import { getStopMinutes, type DayStop, type PlaceItem, type RouteSegment, type TransportMode, type TripDay } from '../types/trip.ts';
import { calcStraightDistanceMeters } from './geo.ts';

export type RouteLookup = (a: PlaceItem, b: PlaceItem, mode: TransportMode) => Promise<RouteSegment>;
export interface RouteOption {
  day: TripDay;
  label: string;
  delta: number;
  estimated: boolean;
}

function distance(a: PlaceItem, b: PlaceItem) {
  return calcStraightDistanceMeters(a.lng, a.lat, b.lng, b.lat);
}

function edge(a: DayStop, b: DayStop) {
  return a.id + '__' + b.id;
}

function protectedLeg(segment?: RouteSegment) {
  return segment && (segment.mode === 'train' || segment.mode === 'flight' ||
    segment.modeUserSet || segment.customDuration || segment.transportNote?.trim() ||
    (segment.costUserSet ?? Boolean(segment.cost)));
}

export async function insertOptions(
  day: TripDay, places: Record<string, PlaceItem>, stop: DayStop, lookup: RouteLookup
): Promise<RouteOption[]> {
  const via = places[stop.placeId];
  const gaps = day.stops.slice(1).flatMap((right, index) => {
    const left = day.stops[index];
    const a = places[left.placeId];
    const b = places[right.placeId];
    const original = day.segments[edge(left, right)];
    if (!a || !b || !via || protectedLeg(original) || (!original && distance(a, b) > 55000)) return [];
    return [{ left, right, a, b, original, index, extra: distance(a, via) + distance(via, b) - distance(a, b) }];
  });
  const best = gaps.sort((a, b) => a.extra - b.extra).slice(0, 3);
  const options = await Promise.all(best.map(async ({ left, right, a, b, original, index }) => {
    const mode = original?.mode || 'taxi';
    const [before, first, second] = await Promise.all([
      original || lookup(a, b, mode), lookup(a, via, mode), lookup(via, b, mode),
    ]);
    const stops = [...day.stops];
    stops.splice(index + 1, 0, stop);
    const segments = { ...day.segments };
    delete segments[edge(left, right)];
    segments[edge(left, stop)] = first;
    segments[edge(stop, right)] = second;
    return {
      day: { ...day, stops, segments },
      label: `${index + 1}. ${a.name} → ${via.name} → ${b.name}`,
      delta: first.durationMinutes + second.durationMinutes - before.durationMinutes,
      estimated: !before.isRealRoute || !first.isRealRoute || !second.isRealRoute,
    };
  }));
  return options.sort((a, b) => a.delta - b.delta);
}

export function slotStart(slot?: string) {
  const match = slot?.trim().match(/^([01]?\d|2[0-3])[:：]([0-5]\d)(?:$|\s|[-~至–—])/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined;
}

export function scheduleWarnings(day: TripDay, places: Record<string, PlaceItem>) {
  const messages: string[] = [];
  let arrival: number | undefined;
  let estimated = false;
  day.stops.forEach((stop, i) => {
    const place = places[stop.placeId];
    const time = slotStart(stop.timeSlot);
    if (!place) {
      arrival = undefined;
      return;
    }
    const booking = place.bookingNote || (place.bookingRequired ? '需预约' : '');
    if (booking) {
      messages.push(`${place.name} · ${booking}${time == null || arrival == null ? '（无法判断冲突）' : ''}`);
    }
    if (time != null) {
      if (arrival != null && arrival > time) {
        messages.push(`${place.name} · ${stop.timeSlot} 预计迟到 ${arrival - time} 分钟${estimated ? '（估算）' : ''}`);
      } else {
        arrival = time;
        estimated = false;
      }
    }
    const next = day.stops[i + 1];
    const leg = next && day.segments[edge(stop, next)];
    if (arrival != null && leg) {
      arrival += getStopMinutes(stop, place) + leg.durationMinutes;
      estimated ||= !leg.isRealRoute;
    } else {
      arrival = undefined;
    }
  });
  return messages;
}
