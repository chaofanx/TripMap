import crypto from 'node:crypto';
import path from 'node:path';
import type { DayStop, PlaceItem, RouteSegment, TripDay, TripPlan } from '../src/types/trip.ts';
import { type ParsedTripPlan, tripPlanSchema } from '../src/types/tripSchema.ts';
import { generateTripId } from '../src/utils/tripId.ts';

function parseTripForShare(rawTrip: unknown): ParsedTripPlan {
  const parsed = tripPlanSchema.safeParse(rawTrip);
  if (parsed.success) return parsed.data;
  return tripPlanSchema.parse({ id: 'shared_trip' });
}

export interface PublicShareProjectionOptions {
  token: string;
  showDate: boolean;
  includeImages: boolean;
}

const UPLOAD_PREFIX = '/uploads/';

function extractSafeUploadFilename(url: string): string | null {
  if (!url.startsWith(UPLOAD_PREFIX)) return null;
  const raw = url.slice(UPLOAD_PREFIX.length);
  if (!raw || raw.includes('/') || raw.includes('\\') || raw.includes('..')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const safe = path.basename(decoded);
  if (!safe || safe !== decoded || safe === '.' || safe === '..') return null;
  return safe;
}

function projectPlaceImages(
  images: string[],
  options: PublicShareProjectionOptions
): string[] {
  if (!options.includeImages || !options.token) return [];
  const projected: string[] = [];
  for (const raw of images) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const uploadName = extractSafeUploadFilename(trimmed);
    if (uploadName) {
      projected.push(
        `/api/public/shares/${encodeURIComponent(options.token)}/image/${encodeURIComponent(uploadName)}`
      );
      continue;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      projected.push(trimmed);
    }
  }
  return projected;
}

function projectSegment(seg: RouteSegment): RouteSegment {
  return {
    mode: seg.mode,
    distanceMeters: seg.distanceMeters,
    durationMinutes: seg.durationMinutes,
    ...(seg.customDuration !== undefined ? { customDuration: seg.customDuration } : {}),
    cost: seg.cost,
    ...(seg.estimatedTaxiCost !== undefined ? { estimatedTaxiCost: seg.estimatedTaxiCost } : {}),
    transportNote: seg.transportNote,
    ...(seg.autoSummary !== undefined ? { autoSummary: seg.autoSummary } : {}),
    ...(seg.polyline !== undefined ? { polyline: seg.polyline } : {}),
    ...(seg.isRealRoute !== undefined ? { isRealRoute: seg.isRealRoute } : {}),
  };
}

function projectStop(stop: DayStop): DayStop {
  return {
    id: stop.id,
    placeId: stop.placeId,
    ...(stop.timeSlot !== undefined ? { timeSlot: stop.timeSlot } : {}),
    ...(stop.stopMemo !== undefined ? { stopMemo: stop.stopMemo } : {}),
    ...(stop.stayMinutes !== undefined ? { stayMinutes: stop.stayMinutes } : {}),
  };
}

/**
 * Whitelist for public read-only sharing. Omits expenses, settlements, bookings,
 * flights/trains, departure city, traveler profiles and checklists. It retains
 * itinerary/place notes, guide links, estimated costs and opted-in images.
 */
export function projectPublicTrip(
  rawTrip: unknown,
  options: PublicShareProjectionOptions
): TripPlan {
  const trip = parseTripForShare(rawTrip);
  const placeIds = new Set<string>();

  const places: PlaceItem[] = trip.places.map((p) => {
    placeIds.add(p.id);
    return {
      id: p.id,
      name: p.name,
      category: p.category,
      priority: p.priority,
      lng: p.lng,
      lat: p.lat,
      address: p.address,
      ...(p.district !== undefined ? { district: p.district } : {}),
      visitMinutes: p.visitMinutes,
      cost: p.cost,
      bookingRequired: p.bookingRequired,
      bookingNote: p.bookingNote,
      openingHours: p.openingHours,
      notes: p.notes,
      sourceUrl: p.sourceUrl,
      images: projectPlaceImages(p.images, options),
      ...(p.radiusCircles !== undefined ? { radiusCircles: p.radiusCircles } : {}),
      createdAt: p.createdAt,
    };
  });

  const days: TripDay[] = trip.days.map((d) => {
    const stops = d.stops.filter((s) => placeIds.has(s.placeId)).map(projectStop);
    const validStopIds = new Set(stops.map((s) => s.id));
    const segments: Record<string, RouteSegment> = {};
    for (const [key, seg] of Object.entries(d.segments)) {
      const [fromId, toId] = key.split('__');
      if (fromId && toId && validStopIds.has(fromId) && validStopIds.has(toId)) {
        segments[key] = projectSegment(seg);
      }
    }
    const alternativeIds = Array.isArray(d.alternativeIds)
      ? d.alternativeIds.filter((id) => placeIds.has(id))
      : undefined;

    return {
      id: d.id,
      dayNumber: d.dayNumber,
      date: options.showDate ? d.date : '',
      title: d.title,
      color: d.color,
      stops,
      ...(alternativeIds && alternativeIds.length > 0 ? { alternativeIds } : {}),
      segments,
      stayHotelId: d.stayHotelId && placeIds.has(d.stayHotelId) ? d.stayHotelId : null,
      luggageNote: d.luggageNote,
      dayNote: d.dayNote,
    };
  });

  return {
    id: 'shared_trip',
    name: trip.name,
    city: trip.city,
    ...(trip.cities ? { cities: trip.cities } : {}),
    centerLng: trip.centerLng,
    centerLat: trip.centerLat,
    zoom: trip.zoom,
    travelersCount: trip.travelersCount,
    startDate: options.showDate ? trip.startDate : '',
    places,
    days,
    updatedAt: trip.updatedAt,
  };
}

/**
 * Checks whether an uploaded image filename belongs strictly to a place's guide
 * images (never booking vouchers) of the shared trip.
 */
export function isAllowedSharePlaceImage(rawTrip: unknown, filename: string): boolean {
  const safeName = path.basename(filename);
  if (!safeName || safeName !== filename || safeName === '.' || safeName === '..') {
    return false;
  }
  const trip = parseTripForShare(rawTrip);
  if (trip.bookings?.some(b => b.images?.some(img => extractSafeUploadFilename(img) === safeName))) {
    return false;
  }
  for (const place of trip.places) {
    for (const img of place.images) {
      if (extractSafeUploadFilename(img) === safeName) {
        return true;
      }
    }
  }
  return false;
}

function shortRand(): string {
  return crypto.randomBytes(4).toString('hex');
}

/**
 * Clones a shared trip into a fresh template for a logged-in user.
 * Reuses the public projection, without dates or images, to exclude private
 * records and foreign upload references; itinerary notes remain.
 */
export function cloneSharedTripForUser(rawTrip: unknown): TripPlan {
  const sanitized = projectPublicTrip(rawTrip, {
    token: '',
    showDate: false,
    includeImages: false,
  });

  const now = Date.now();
  const placeIdMap = new Map<string, string>();
  const places: PlaceItem[] = sanitized.places.map((p, idx) => {
    const nextId = `p_${now}_${idx}_${shortRand()}`;
    placeIdMap.set(p.id, nextId);
    return {
      ...p,
      id: nextId,
      images: [],
      createdAt: now,
    };
  });

  const days: TripDay[] = sanitized.days.map((d, dIdx) => {
    const stopIdMap = new Map<string, string>();
    const stops: DayStop[] = d.stops.map((s, sIdx) => {
      const nextStopId = `s_${now}_${dIdx}_${sIdx}_${shortRand()}`;
      stopIdMap.set(s.id, nextStopId);
      return {
        ...s,
        id: nextStopId,
        placeId: placeIdMap.get(s.placeId) ?? s.placeId,
      };
    });

    const segments: Record<string, RouteSegment> = {};
    for (const [key, seg] of Object.entries(d.segments)) {
      const [fromId, toId] = key.split('__');
      const nextFrom = stopIdMap.get(fromId);
      const nextTo = stopIdMap.get(toId);
      if (nextFrom && nextTo) {
        segments[`${nextFrom}__${nextTo}`] = { ...seg };
      }
    }

    const alternativeIds = d.alternativeIds
      ?.map((id) => placeIdMap.get(id))
      .filter((id): id is string => Boolean(id));

    return {
      ...d,
      id: `day_${now}_${dIdx}_${shortRand()}`,
      date: '',
      stops,
      ...(alternativeIds && alternativeIds.length > 0 ? { alternativeIds } : {}),
      segments,
      stayHotelId: d.stayHotelId ? placeIdMap.get(d.stayHotelId) ?? null : null,
    };
  });

  return {
    ...sanitized,
    id: generateTripId(),
    startDate: '',
    places,
    days,
    updatedAt: now,
  };
}
