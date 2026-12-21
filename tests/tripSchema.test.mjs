import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeStoredTrip, tripPlanSchema } from '../src/types/tripSchema.ts';
import { parseImportedTripsJson } from '../src/utils/tripImport.ts';
import { stateSchema } from '../server/schemas.ts';

test('legacy trips receive defaults for missing fields', () => {
  const parsed = tripPlanSchema.parse({ id: 'trip_1' });
  assert.equal(parsed.name, '未命名行程');
  assert.equal(parsed.city, '');
  assert.equal(parsed.centerLng, 105);
  assert.equal(parsed.centerLat, 35);
  assert.equal(parsed.zoom, 5);
  assert.equal(parsed.travelersCount, 2);
  assert.equal(parsed.startDate, '');
  assert.deepEqual(parsed.places, []);
  assert.deepEqual(parsed.days, []);
  assert.equal(parsed.updatedAt, 0);
});

test('nested legacy fields are filled while unknown fields pass through', () => {
  const parsed = tripPlanSchema.parse({
    id: 'trip_2',
    name: '泉州',
    places: [{ id: 'p1', lng: 118.5, lat: 24.9, futureFlag: 'keep' }],
    days: [{
      id: 'd1',
      stops: [{ id: 's1', placeId: 'p1' }],
      segments: { 's1__s2': { mode: 'taxi' } },
      extra: { nested: true },
    }],
    futureTopLevel: 42,
  });
  const place = parsed.places[0];
  assert.equal(place.category, 'spot');
  assert.equal(place.priority, 'confirmed');
  assert.equal(place.futureFlag, 'keep');
  assert.deepEqual(place.images, []);
  assert.equal(place.visitMinutes, 0);
  assert.equal(place.cost, 0);
  assert.equal(place.bookingRequired, false);

  const day = parsed.days[0];
  assert.equal(day.dayNumber, 1);
  assert.equal(day.stayHotelId, null);
  assert.deepEqual(day.luggageNote, '');
  assert.deepEqual(day.segments.s1__s2.cost, 0);
  assert.equal(day.segments.s1__s2.durationMinutes, 0);
  assert.deepEqual(day.extra, { nested: true });
  assert.equal(parsed.futureTopLevel, 42);
});

test('invalid trip structures are rejected', () => {
  assert.equal(tripPlanSchema.safeParse({ id: '' }).success, false);
  assert.equal(tripPlanSchema.safeParse({ id: 't', places: 'nope' }).success, false);
  assert.equal(
    tripPlanSchema.safeParse({ id: 't', places: [{ id: 'p', lng: '118', lat: 24 }] }).success,
    false
  );
  assert.equal(
    tripPlanSchema.safeParse({ id: 't', days: [{ id: 'd', stops: [{ id: 's' }] }] }).success,
    false
  );
  assert.equal(
    tripPlanSchema.safeParse({ id: 't', expenses: [{ id: 'e', category: 'unknown' }] }).success,
    false
  );
});

test('normalizeStoredTrip keeps unreadable legacy rows instead of dropping them', () => {
  const normalized = normalizeStoredTrip({ id: 'trip_3', places: [{ id: 'bad', lng: 'x' }] });
  assert.deepEqual(normalized, { id: 'trip_3', places: [{ id: 'bad', lng: 'x' }] });
  assert.deepEqual(normalizeStoredTrip('corrupt'), {});
  assert.deepEqual(normalizeStoredTrip(null), {});
  assert.equal(normalizeStoredTrip({ id: 'trip_4' }).name, '未命名行程');
});

test('stateSchema validates and normalizes trip payloads before writing', () => {
  const result = stateSchema.safeParse({
    changes: [{ trip: { id: 'trip_5' }, version: null, sortOrder: 0 }],
    removed: [],
    activeTripId: 'trip_5',
  });
  assert.equal(result.success, true);
  assert.equal(result.data.changes[0].trip.name, '未命名行程');
  assert.deepEqual(result.data.changes[0].trip.days, []);

  const invalid = stateSchema.safeParse({
    changes: [{ trip: { id: 'trip_6', days: 'broken' }, version: null, sortOrder: 0 }],
    removed: [],
    activeTripId: 'trip_6',
  });
  assert.equal(invalid.success, false);
});

test('parseImportedTripsJson strips traveler account userId bindings on import', () => {
  const imported = parseImportedTripsJson(JSON.stringify({
    id: 'trip_import',
    name: '导入行程',
    places: [],
    days: [],
    travelers: [
      { id: 't1', name: '小明', color: '#4A6FA5', userId: 'usr_secret_1' },
      { id: 't2', name: '爸爸', color: '#B8925A' },
    ],
  }));
  assert.equal(imported.length, 1);
  assert.equal(imported[0].travelers?.length, 2);
  assert.equal('userId' in imported[0].travelers[0], false);
  assert.equal(imported[0].travelers[0].name, '小明');
});
