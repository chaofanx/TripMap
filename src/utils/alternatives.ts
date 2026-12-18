import type { PlaceItem, TripDay, TripPlan } from '../types/trip';

export function cleanAlternatives(day: TripDay, valid: Set<string>) {
  if (day.alternativeIds === undefined) return day;
  const formal = new Set(day.stops.map(s => s.placeId));
  const ids = Array.isArray(day.alternativeIds) ? day.alternativeIds : [];
  const alternativeIds = [...new Set(ids)].filter(id => valid.has(id) && !formal.has(id));
  // Keep unchanged day identities for route preview and undo.
  return ids === day.alternativeIds && ids.length === alternativeIds.length
    ? day : { ...day, alternativeIds };
}

export function normalizeAlternatives(trip: TripPlan): TripPlan {
  if (!trip.days.some(day => day.alternativeIds !== undefined)) return trip;
  const valid = new Set(trip.places.map(p => p.id));
  return { ...trip, days: trip.days.map(day => cleanAlternatives(day, valid)) };
}

export function alternativeNames(day: TripDay, places: Record<string, PlaceItem>) {
  return day.alternativeIds?.map(id => places[id]?.name).filter(Boolean).join('、') || '';
}

export function bookingPlaces(trip: TripPlan) {
  const alternatives = new Set(trip.days.flatMap(d => d.alternativeIds || []));
  for (const day of trip.days) {
    if (day.stayHotelId) alternatives.delete(day.stayHotelId);
    for (const stop of day.stops) alternatives.delete(stop.placeId);
  }
  return trip.places.filter(p => !alternatives.has(p.id) && (p.bookingRequired || p.bookingNote?.trim()));
}
