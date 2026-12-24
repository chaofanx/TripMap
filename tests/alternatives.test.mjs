import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTripFile } from '../src/utils/tripFiles.ts';
import { parseImportedTripsJson } from '../src/utils/tripImport.ts';
import { bookingPlaces, normalizeAlternatives } from '../src/utils/alternatives.ts';
import { insertOptions, promotionIndex } from '../src/utils/routePreview.ts';
import { buildA4PrintablePages } from '../src/utils/exportLayout.ts';

const places = ['a','b','c'].map((id, i) => ({
  id, name: id, lng: 118 + i/100, lat: 24, visitMinutes: 15, bookingRequired: true, cost: 100,
}));
const map = Object.fromEntries(places.map(p => [p.id, p]));
const day = { id: 'one', stops: [{ id: '1', placeId: 'a', locked: true }, { id: '2', placeId: 'b' }],
  segments: {}, alternativeIds: ['a','c','c','gone'] };
const trip = { id:'t', name:'trip', places, days: [day, { id: 'two', stops: [], segments: {}, alternativeIds: ['c'] }] };

test('single, workspace and array import, deduplication, bookings and promotion', async () => {
  for (const raw of [trip, [trip], { trips:[trip] }]) {
    const [copy] = parseImportedTripsJson(JSON.stringify(raw));
    assert.deepEqual(copy.days[0].alternativeIds, ['c']);
    assert.equal(copy.days[0].stops[0].locked, true);
    assert.deepEqual(bookingPlaces(copy).map(p => p.id), ['a','b']);
    const [option] = await insertOptions(copy.days[0], map, { id: '3', placeId:'c' },
      async () => ({ durationMinutes:10, mode:'taxi' }));
    assert.deepEqual(copy.days[0].alternativeIds, ['c']);
    const result = normalizeAlternatives({ ...copy, days:[option.day, copy.days[1]] });
    assert.deepEqual(result.days[0].alternativeIds, []);
    assert.deepEqual(result.days[1].alternativeIds, ['c']);
    assert.equal(result.days[0], option.day);
    assert.equal(bookingPlaces(result).length, 3);
  }
});

test('import rejects malformed trips and keeps duplicate IDs distinct', () => {
  for (const [bad, path] of [
    [{ ...trip, days: [{ stops: [], segments: {} }] }, /days\.0\.id/],
    [{ ...trip, places: [{ ...places[0], lat: 91 }] }, /places\.0\.lat/],
    [{ ...trip, id: undefined }, /id/],
    [{ ...trip, days: undefined }, /days/],
    [{ ...trip, places: undefined }, /places/],
  ]) {
    assert.throws(() => parseImportedTripsJson(JSON.stringify([trip, bad])), path);
  }
  const ids = new Set([trip.id]);
  const copies = parseImportedTripsJson(JSON.stringify([trip, trip]), ids);
  assert.equal(new Set([trip.id, ...copies.map((copy) => copy.id)]).size, 3);
  assert.equal(ids.size, 1);
});

test('file imports require a valid backup envelope and fail atomically', async () => {
  const file = (data) => new File([JSON.stringify(data)], 'trips.json');
  const [copy] = await readTripFile(file({ trips: [trip] }));
  assert.equal(copy.id, trip.id);
  await assert.rejects(readTripFile(file({ trips: trip })), /备份文件格式不正确/);
  await assert.rejects(readTripFile(file({ trips: [] })), /没有包含/);
  await assert.rejects(readTripFile(file([trip, { ...trip, id: '' }])), /第 2 条/);
});

test('promotion goes before the return hotel without splitting protected legs', () => {
  const hotel = { ...map, b: { ...map.b, category: 'hotel' } };
  assert.equal(promotionIndex(day, map), 2);
  assert.equal(promotionIndex(day, hotel), 1);
  assert.equal(promotionIndex({ ...day, stops: [day.stops[1]] }, hotel), 1);
  for (const leg of [{ mode: 'train' }, { transportNote: '接送' }, { costUserSet: true }]) {
    assert.equal(promotionIndex({ ...day, segments: { '1__2': leg } }, hotel), null);
  }
  assert.equal(promotionIndex(day, { ...hotel, a: { ...map.a, lng: 105 } }), null);
});

test('A4 lists backups on an otherwise empty day without counting visits', () => {
  const plan = buildA4PrintablePages({ ...trip, days:[trip.days[1]] }, map, [],
    { sizeOverrides:{}, detailMode:'full', showCutLines:true, showMemoBox:false, showCost:true });
  const data = JSON.stringify(plan.pages);
  assert.match(data, /当天备选 · c/);
  assert.match(data, /"visitMinutes":0/);
});
