import { z } from 'zod';
import { getStopMinutes, type AmapConfig, type PlaceItem, type TripDay, type TripPlan } from '../types/trip.ts';
import { TIME_SLOT_RANGE } from '../utils/dayFormat.ts';
import { calcStraightDistanceMeters } from '../utils/geo.ts';
import { slotStart } from '../utils/routePreview.ts';
import { assessStopScheduleRisks } from '../utils/scheduleGuard.ts';
import { dayContextArgs, findDay } from './assistantTools.ts';
import { api, apiError } from './http.ts';
import { triageSearchWithJev } from './jevService.ts';
import { hhmmToMinutes } from './llmService.ts';
import { computeRouteSegment, searchPois } from './mapService.ts';

export interface SearchSource {
  title: string;
  url: string;
  snippet: string;
  publishedAt: string;
  jev?: {
    relevant: number;
    qualityScore: number;
    closureAlert?: boolean;
    bookingHint?: boolean;
  };
}

export interface SearchResult {
  label: string;
  sources: SearchSource[];
  warning?: string;
  filteredCount?: number;
}

async function applySearchTriage(
  sources: SearchSource[],
  params: { mode: 'inspect' | 'events' | 'general'; targetDate?: string; city?: string; query?: string },
  signal: AbortSignal,
): Promise<{ sources: SearchSource[]; filteredCount: number }> {
  if (!sources.length) return { sources, filteredCount: 0 };
  const triaged = await triageSearchWithJev({
    ...params,
    items: sources.slice(0, 30).map((s, idx) => ({
      id: String(idx),
      title: s.title.slice(0, 300),
      snippet: s.snippet.slice(0, 1000),
      ...(s.publishedAt ? { date: s.publishedAt.slice(0, 60) } : {}),
      ...(s.url ? { url: s.url.slice(0, 500) } : {}),
    })),
  }, signal);
  if (!triaged?.length) return { sources, filteredCount: 0 };
  const byId = new Map(triaged.map(item => [item.id, item]));
  const annotated = sources.map((source, idx) => {
    const entry = byId.get(String(idx));
    if (!entry) return { source, filtered: false, closure: 0, quality: 1.5, relevant: 1 };
    return {
      source: {
        ...source,
        jev: {
          relevant: entry.relevant,
          qualityScore: entry.qualityScore,
          ...(params.mode === 'inspect' ? {
            closureAlert: (entry.closureAlert ?? 0) >= 0.7,
            bookingHint: (entry.bookingHint ?? 0) >= 0.7,
          } : {}),
        },
      },
      filtered: entry.filtered,
      closure: entry.closureAlert ?? 0,
      quality: entry.qualityScore,
      relevant: entry.relevant,
    };
  });
  const kept = annotated.filter(item => !item.filtered);
  const dropped = annotated.length - kept.length;
  const finalList = kept.length > 0 ? kept : [...annotated].sort((a, b) => b.relevant - a.relevant).slice(0, 1);
  const filteredCount = annotated.length - finalList.length;
  finalList.sort((a, b) => {
    if (params.mode === 'inspect') {
      const ca = a.source.jev?.closureAlert ? 1 : 0;
      const cb = b.source.jev?.closureAlert ? 1 : 0;
      if (ca !== cb) return cb - ca;
    }
    if (b.quality !== a.quality) return b.quality - a.quality;
    return b.relevant - a.relevant;
  });
  return {
    sources: finalList.map(item => item.source),
    filteredCount: dropped > 0 ? filteredCount : 0,
  };
}

// Models can call discovery and inspection in the same turn. Space out starts across both tools.
let nextSearch = 0;
export async function searchWeb(
  query: string,
  signal: AbortSignal,
  options?: { useJev?: boolean; mode?: 'inspect' | 'events' | 'general'; targetDate?: string; city?: string },
): Promise<SearchResult> {
  signal.throwIfAborted();
  const delay = Math.max(0, nextSearch - Date.now());
  nextSearch = Date.now() + delay + 1050;
  if (delay) await new Promise(resolve => setTimeout(resolve, delay));
  signal.throwIfAborted();
  const response = await api.post<{ sources: SearchSource[] }>('/api/assistant/search', { query }, { signal });
  signal.throwIfAborted();
  if (!response.ok) return { label: query, sources: [], warning: apiError(response, '联网搜索失败') };
  if (!options?.useJev) return { label: query, sources: response.data.sources };
  const triaged = await applySearchTriage(response.data.sources, {
    mode: options.mode ?? 'general',
    targetDate: options.targetDate,
    city: options.city,
    query,
  }, signal);
  return { label: query, sources: triaged.sources, filteredCount: triaged.filteredCount };
}

function publicStops(trip: TripPlan, day: TripDay) {
  const places = new Map(trip.places.map(p => [p.id, p]));
  return day.stops.flatMap(stop => {
    const place = places.get(stop.placeId);
    return place && (place.category === 'spot' || place.category === 'photo' || place.category === 'food')
      ? [{ place, stop }] : [];
  });
}

function cityFor(trip: TripPlan, place: PlaceItem) {
  const cities = trip.cities?.length ? trip.cities : [trip.city];
  if (cities.length === 1) return cities[0];
  const location = [place.district, place.address].join(' ');
  return cities.find(city => location.includes(city.replace(/市$/, ''))) || '';
}

export async function discoverEvents(
  trip: TripPlan,
  day: TripDay,
  city: string,
  signal: AbortSignal,
  options?: { useJev?: boolean },
) {
  const label = `Day ${day.dayNumber} · 附近活动`;
  if (!z.iso.date().safeParse(day.date).success) return { label, sources: [], warning: '请先设置当天日期' };
  if (![trip.city, ...(trip.cities ?? [])].includes(city)) return { label, sources: [], warning: '请选择行程中的目的地城市' };
  const names = publicStops(trip, day)
    .filter(({ place }) => (cityFor(trip, place) || city) === city)
    .map(({ place }) => place.name.slice(0, 24));
  const nearby = [...new Set(names)].slice(0, 2).join(' ');
  const date = day.date.replace(/(\d+)-(\d+)-(\d+)/, '$1年$2月$3日');
  const result = await searchWeb(
    `${city} ${date} ${nearby} 周边活动 展览 市集 演出 文旅 官方`,
    signal,
    options?.useJev ? { useJev: true, mode: 'events', targetDate: day.date, city } : undefined,
  );
  return { ...result, label: `${label} · ${day.date} ${city}`, city, date: day.date };
}

export async function inspectDay(
  trip: TripPlan,
  day: TripDay,
  signal: AbortSignal,
  options?: { useJev?: boolean },
) {
  const stops = publicStops(trip, day).filter(({ place }) => place.category !== 'food' || place.bookingRequired);
  const checks = stops.map(({ stop, place }) => ({
    place: place.name,
    visit: stop.timeSlot,
    localRisks: assessStopScheduleRisks({ day, stop, place }).map(risk => risk.message),
    bookingRequired: place.bookingRequired,
    booked: trip.bookings?.some(b => b.placeId === place.id && b.status === 'booked' && b.date === day.date) ?? false,
  }));
  const label = `Day ${day.dayNumber} · 景区巡检`;
  const results: SearchResult[] = [];
  const places = new Map(stops.map(({ place }) => [place.id, place]));
  if (!places.size) return { label, sources: [], warning: '当天没有可巡检的景点或需预约的餐厅' };
  if (!z.iso.date().safeParse(day.date).success) return { label, sources: [], warning: '请先设置当天日期', checks };
  const unchecked = [...places.values()];
  while (unchecked.length) {
    const place = unchecked[0];
    const city = cityFor(trip, place);
    const query = `${city} ${place.name.slice(0, 70)} ${day.date} 官方公告 临时闭馆 开放时间 预约购票`;
    const result = await searchWeb(
      query.trim(),
      signal,
      options?.useJev ? { useJev: true, mode: 'inspect', targetDate: day.date, city: city || undefined } : undefined,
    );
    results.push({ ...result, label: place.name, sources: result.sources.slice(0, 2) });
    if (result.warning) break;
    unchecked.shift();
  }
  const filteredCount = results.reduce((sum, r) => sum + (r.filteredCount ?? 0), 0);
  return {
    label, date: day.date, checks,
    noResults: results.filter(r => !r.warning && !r.sources.length).map(r => r.label),
    unchecked: unchecked.map(place => place.name),
    sources: results.flatMap(r => r.sources.map(s => ({ ...s, place: r.label }))),
    ...(filteredCount > 0 ? { filteredCount } : {}),
    warning: results.at(-1)?.warning,
  };
}

export const searchDayArgs = dayContextArgs.pick({ dayNumber: true });
export const eventArgs = searchDayArgs.extend({
  title: z.string().trim().min(1).max(100),
  sourceId: z.number().int().positive(),
  dateEvidence: z.string().trim().min(3).max(100).describe('从来源标题或摘要逐字摘取的举办日期原文，不得用网页发布日期'),
  city: z.string().trim().min(1).max(40),
  venue: z.string().trim().min(1).max(80),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  afterStopId: z.string().nullish().describe('插在哪个站点之后，首站之前传 null'),
  visitStart: z.iso.time({ precision: -1 }).nullish(),
  visitEnd: z.iso.time({ precision: -1 }).nullish(),
});
export type EventArgs = z.infer<typeof eventArgs>;

export async function checkEvent(trip: TripPlan, config: AmapConfig, input: EventArgs, sources: SearchSource[]) {
  const args = eventArgs.parse(input);
  const day = findDay(trip, args.dayNumber);
  const source = sources[args.sourceId - 1];
  if (!source) return { warning: '缺少本次搜索来源' };
  const evidence = [source.title, source.snippet];
  if (!evidence.some(text => text.includes(args.venue))) {
    return { warning: '来源中没有该场馆，请核实活动地点' };
  }
  if (!evidence.some(text => text.includes(args.dateEvidence)) || !/\d/.test(args.dateEvidence)) {
    return { warning: '来源缺少活动日期依据' };
  }
  const years = args.dateEvidence.match(/(?:19|20)\d{2}/g);
  if (years && (years[0] !== args.startDate.slice(0, 4) || (years.length > 1 && years.at(-1) !== args.endDate.slice(0, 4)))) {
    return { warning: '原文年份与活动日期不符' };
  }
  if (day.date < args.startDate || day.date > args.endDate) return { warning: '活动日期与行程日期不符' };
  if (![trip.city, ...(trip.cities ?? [])].includes(args.city)) return { warning: '场馆不在行程城市' };
  const index = args.afterStopId ? day.stops.findIndex(s => s.id === args.afterStopId) + 1 : 0;
  if (args.afterStopId && !index) return { warning: '站点已变化，请重新读取当日行程' };
  const before = day.stops[index - 1];
  const after = day.stops[index];
  const left = trip.places.find(p => p.id === before?.placeId);
  const right = trip.places.find(p => p.id === after?.placeId);
  const { items } = await searchPois(args.venue, args.city, config, true);
  const venue = items.find(p => p.source !== 'preset' && p.name === args.venue)
    ?? items.find(p => p.source !== 'preset' && p.name.includes(args.venue));
  if (!venue) return { warning: '未匹配到场馆，无法确认是否顺路' };
  const adjacent = [left, right].filter((p): p is PlaceItem => Boolean(p));
  if (adjacent.length && adjacent.every(p => calcStraightDistanceMeters(p.lng, p.lat, venue.lng, venue.lat) > 30_000)) {
    return { warning: '场馆距相邻站点均超过 30 公里，请核对位置' };
  }
  const leg = async (point: PlaceItem | undefined, inbound: boolean) => {
    if (!point) return;
    const meters = calcStraightDistanceMeters(point.lng, point.lat, venue.lng, venue.lat);
    const mode = meters < 1000 ? 'walk' : 'taxi';
    const route = await computeRouteSegment(inbound ? point : venue, inbound ? venue : point, mode, args.city, config);
    return { stop: point.name, meters, mode, minutes: route.durationMinutes, estimated: !route.isRealRoute };
  };
  const [toEvent, fromEvent] = await Promise.all([leg(left, true), leg(right, false)]);
  const slot = before?.timeSlot?.replaceAll('～', '~');
  const start = slotStart(slot);
  const end = slot?.match(TIME_SLOT_RANGE)?.[2];
  const departure = end ? hhmmToMinutes(end) : start != null ? start + getStopMinutes(before, left) : undefined;
  const next = slotStart(after?.timeSlot?.replaceAll('～', '~'));
  const earliest = departure != null && toEvent ? departure + toEvent.minutes : undefined;
  const latest = next != null && fromEvent ? next - fromEvent.minutes : undefined;
  const visit = args.visitStart && args.visitEnd ? [hhmmToMinutes(args.visitStart), hhmmToMinutes(args.visitEnd)] : null;
  const conflict = visit && (visit[0] >= visit[1] || (earliest != null && visit[0] < earliest) ||
    (latest != null && visit[1] > latest));
  const warning = conflict ? '与前后站点或交通时间冲突' :
    !visit || (before && earliest == null) || (after && latest == null) ? '时段不完整，需核实能否到达' : undefined;
  return { date: day.date, venue: venue.name, address: venue.address, toEvent, fromEvent, source: source.url, warning };
}
