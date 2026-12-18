import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beijingTime, nextStopDay, progressKey, readProgress, recommendStop } from '../src/utils/nextStop.ts';

const now = Date.parse('2027-01-01T02:30:00Z');
const day = {
  date: '2027-01-01',
  stops: [
    { id:'out', placeId:'hotel', timeSlot:'09:00' },
    { id:'visit', placeId:'spot', timeSlot:'10:00-11:00' },
    { id:'back', placeId:'hotel', timeSlot:'18:00' },
  ],
};

test('manual date wins, otherwise show only today in Beijing with no first-day fallback', () => {
  const days = [{ id:'one', date:'2026-12-31' }, { ...day, id:'two' }];
  const outside = Date.parse('2026-12-18T01:00:00Z');
  assert.equal(nextStopDay(days, 'all', outside), undefined);
  assert.equal(nextStopDay(days, 'two', outside), days[1]);
  assert.equal(nextStopDay(days, 'all', now), days[1]);
  assert.equal(nextStopDay(days, 'one', now), days[0]);
  assert.equal(nextStopDay([], 'all', now), undefined);
});

test('Beijing date, active time range, manual override and no implicit arrivals', () => {
  assert.equal(beijingTime(Date.parse('2026-12-31T16:00:00Z')).today, day.date);
  const progress = { arrived:[] };
  assert.equal(recommendStop(day, progress, now).id, 'visit');
  assert.deepEqual(progress.arrived, []);
  assert.equal(recommendStop(day, { ...progress, selected:'back' }, now).id, 'back');
  assert.equal(recommendStop(day, { arrived:['visit','back'] }, now).id, 'out');
  assert.equal(recommendStop(day, { arrived:['out','visit'] }, now).id, 'back');
  assert.equal(recommendStop(day, { arrived:['out','visit','back'] }, now), undefined);
  assert.equal(recommendStop({ ...day, date:'' }, progress, now).id, 'out');
  assert.equal(recommendStop({ ...day, stops:[{ id:'maybe', timeSlot:'上午' }, ...day.stops] }, progress, now).id, 'maybe');
  assert.equal(recommendStop({ ...day, stops:[] }, progress, now), undefined);
});

test('persisted mobile progress is scoped to user, trip and day', t => {
  const key = progressKey('alice', 'trip', 'day');
  const progress = { arrived:['out'], selected:'back' };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, value:{
    getItem(id) { return id === key ? JSON.stringify(progress) : null; },
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  assert.deepEqual(readProgress(key), progress);
  for (const id of [progressKey('bob','trip','day'), progressKey('alice','other','day'), progressKey('alice','trip','two')]) {
    assert.deepEqual(readProgress(id), { arrived:[] });
  }
});
