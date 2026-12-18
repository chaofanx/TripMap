import { getStopMinutes, type DayStop, type PlaceItem, type RouteSegment, type TransportMode, type TripDay } from '../types/trip.ts';
import { calcStraightDistanceMeters, defaultTransportMode } from './geo.ts';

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

export function promotionIndex(day: TripDay, places: Record<string, PlaceItem>) {
  const last = day.stops.at(-1);
  const prev = day.stops.at(-2);
  // A lone hotel is the departure point, not a return leg.
  if (!prev || !last || places[last.placeId]?.category !== 'hotel') return day.stops.length;
  const leg = day.segments[edge(prev, last)];
  const from = places[prev.placeId];
  if (!from || protectedLeg(leg) || (!leg && distance(from, places[last.placeId]) > 55000)) return null;
  return day.stops.length - 1;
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
      day: { ...day, stops, segments, alternativeIds: day.alternativeIds?.filter(id => id !== stop.placeId) },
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

/** All fixed stops keep their absolute index. Protected links pin both endpoints. */
export function optimizedOrder(day: TripDay, places: Record<string, PlaceItem>) {
  const stops = [...day.stops];
  const dist = (a?: DayStop, b?: DayStop) =>
    a && b ? distance(places[a.placeId], places[b.placeId]) : 0;
  const fixed = new Set<number>();
  stops.forEach((stop, i) => {
    const type = places[stop.placeId]?.category;
    if (stop.locked || type === 'transport_hub' || (!stop.aiPlanned && stop.timeSlot?.trim()) ||
        (type === 'hotel' && (i === 0 || i === stops.length - 1))) fixed.add(i);
    const next = stops[i + 1];
    if (!next) return;
    const segment = day.segments[edge(stop, next)];
    if (protectedLeg(segment) || (!segment && dist(stop, next) > 55000)) {
      fixed.add(i);
      fixed.add(i + 1);
    }
  });

  let start = 0;
  for (let end = 0; end <= stops.length; end++) {
    if (end < stops.length && !fixed.has(end)) continue;
    // Greedy seed, followed by 2-opt including both boundary links.
    for (let i = start; i < end; i++) {
      let best = i;
      for (let j = i + 1; j < end; j++) {
        if (dist(stops[i - 1], stops[j]) < dist(stops[i - 1], stops[best])) best = j;
      }
      [stops[i], stops[best]] = [stops[best], stops[i]];
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = start; i < end; i++) {
        for (let j = i + 1; j < end; j++) {
          const prev = stops[i - 1];
          const next = stops[j + 1];
          if (dist(prev, stops[j]) + dist(stops[i], next) <
              dist(prev, stops[i]) + dist(stops[j], next) - 0.01) {
            stops.splice(i, j - i + 1, ...stops.slice(i, j + 1).reverse());
            changed = true;
          }
        }
      }
    }
    start = end + 1;
  }
  return stops;
}

export async function optimizeDay(day: TripDay, places: Record<string, PlaceItem>, lookup: RouteLookup) {
  if (day.stops.some(stop => !places[stop.placeId])) {
    return '当天有地点已失效，请先移除或补全对应站点再优化。';
  }
  const stops = optimizedOrder(day, places);
  if (stops.every((s, i) => s === day.stops[i])) return '固定站之间没有可改善的顺序。';
  const segments: Record<string, RouteSegment> = {};
  const original: Record<string, RouteSegment> = {};
  const resolve = (a: DayStop, b: DayStop, mode?: TransportMode) => {
    const from = places[a.placeId];
    const to = places[b.placeId];
    return lookup(from, to, mode ?? defaultTransportMode(distance(from, to)));
  };
  let before = 0;
  let after = 0;
  let estimated = false;
  for (let i = 1; i < stops.length; i++) {
    const a = day.stops[i - 1];
    const b = day.stops[i];
    const key = edge(a, b);
    const old = day.segments[key] || await resolve(a, b);
    original[key] = old;
    before += old.durationMinutes;
    estimated ||= !old.isRealRoute;
  }
  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1];
    const to = stops[i];
    const key = edge(from, to);
    // Reverse journeys keep their mode but need a fresh directional lookup.
    const leg = original[key] || await resolve(from, to, original[edge(to, from)]?.mode);
    segments[key] = leg;
    after += leg.durationMinutes;
    estimated ||= !leg.isRealRoute;
  }
  if (after >= before) return '复核后通勤没有缩短，保留原路线。' + (estimated ? '（含估算）' : '');
  return {
    day: { ...day, stops, segments }, estimated, delta: after - before,
    label: `通勤 ${before} → ${after} 分钟 · 节省 ${before - after} 分钟`,
  };
}
