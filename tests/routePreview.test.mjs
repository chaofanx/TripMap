import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertOptions, scheduleWarnings } from '../src/utils/routePreview.ts';

const places = Object.fromEntries([0,1,2,3,4,5,6].map(i => [i, {
  id: String(i), name: String(i), lng: 118 + i / 100, lat: 25, visitMinutes: i === 6 ? 30 : 0,
}]));
const leg = { mode: 'walk', cost: 0, durationMinutes: 12, isRealRoute: true };
const day = {
  stops: [0,1,2,3,4,5].map(i => ({ id: String(i), placeId: String(i) })),
  segments: Object.fromEntries([0,1,2,3,4].map(i => [i + '__' + (i + 1), leg])),
};
const stop = { id: 'new', placeId: '6' };

test('only shortlist three gaps, reuse unchanged legs and preserve the source', async () => {
  let calls = 0;
  const options = await insertOptions(day, places, stop, async (_, __, mode) => {
    calls++;
    assert.equal(mode, 'walk');
    return { ...leg, durationMinutes: 10, isRealRoute: false };
  });
  assert.equal(calls, 6);
  assert.equal(options.length, 3);
  assert.equal(options[0].delta, 8);
  assert.ok(options[0].estimated);
  assert.equal(Object.values(options[0].day.segments).filter(s => s === leg).length, 4);
  assert.equal(day.stops.length, 6);
  assert.equal(Object.keys(day.segments).length, 5);
});

test('manual zero, unknown fares and reserved legs are protected', async () => {
  for (const patch of [{ costUserSet: true }, { cost: 12 }, { modeUserSet: true }, { customDuration: true },
    { transportNote: '车次' }, { mode: 'train' }, { mode: 'flight' }]) {
    assert.deepEqual(await insertOptions({ stops: day.stops.slice(0, 2), segments: {
      '0__1': { ...leg, ...patch },
    } }, places, stop, assert.fail), []);
  }
});

test('late only with known start, includes stay and travel', () => {
  const route = { stops: [{ ...stop, timeSlot: '09:00' }, { ...day.stops[1], timeSlot: '09:35' }],
    segments: { new__1: leg } };
  assert.match(scheduleWarnings(route, places)[0], /迟到 7 分钟/);
  route.stops[0].timeSlot = '上午';
  assert.deepEqual(scheduleWarnings(route, places), []);
});

import { optimizeDay, optimizedOrder } from '../src/utils/routePreview.ts';

test('fixed boundaries and protected directions survive optimization', async () => {
  const stops = [0, 2, 1, 3, 5, 4].map(i => ({ ...day.stops[i] }));
  stops[0].locked = true;
  stops[1].aiPlanned = true;
  stops[1].timeSlot = '上午';
  const segments = { '0__2': leg, '2__1': leg, '1__3': leg,
    '3__5': { ...leg, cost: 18, transportNote: '保留' }, '5__4': leg };
  const source = { stops, segments };
  const option = await optimizeDay(source, places, async () => ({ ...leg, durationMinutes: 5 }));
  assert.deepEqual(option.day.stops.map(s => s.id), ['0','1','2','3','5','4']);
  assert.equal(option.day.stops[2].timeSlot, '上午');
  assert.equal(option.day.segments['3__5'], segments['3__5']);
  assert.equal(option.delta, -21);
  assert.match(await optimizeDay(source, places, async () => leg), /没有缩短/);
  stops[1].aiPlanned = false;
  assert.deepEqual(optimizedOrder(source, places), stops);
});

test('optimization uses the visit pair, not the old position, for each mode', async () => {
  const stops = [0,2,1,3,4].map(i => ({ ...day.stops[i], locked: i === 0 || i === 4 }));
  const taxi = { ...leg, mode: 'taxi' };
  const segments = { '0__2': taxi, '2__1': { ...leg, mode: 'transit' }, '1__3': leg, '3__4': taxi };
  const calls = [];
  const option = await optimizeDay({ stops, segments }, places, async (from, to, mode) => {
    calls.push([from.id, to.id, mode]);
    return { ...leg, mode, durationMinutes: mode === 'walk' ? 60 : 5 };
  });
  assert.deepEqual(calls, [['0','1','taxi'], ['1','2','transit'], ['2','3','taxi']]);
  assert.equal(option.day.segments['3__4'], taxi);
  assert.equal(option.delta, -21);
});

test('missing places stop optimization before requesting routes', async () => {
  assert.match(await optimizeDay(day, { ...places, 1: undefined }, assert.fail), /地点已失效/);
});
