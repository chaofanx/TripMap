import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beijingTime, nextStopDay, dayArrivedStopIds, recommendStop } from '../src/utils/nextStop.ts';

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
  const progress = new Set();
  assert.equal(recommendStop(day, progress, now).id, 'visit');
  assert.deepEqual(progress, new Set());
  assert.equal(recommendStop(day, progress, now, 'back').id, 'back');
  assert.equal(recommendStop(day, new Set(['visit','back']), now).id, 'out');
  assert.equal(recommendStop(day, new Set(['out','visit']), now).id, 'back');
  assert.equal(recommendStop(day, new Set(['out','visit','back']), now), undefined);
  assert.equal(recommendStop({ ...day, date:'' }, progress, now).id, 'out');
  assert.equal(recommendStop({ ...day, stops:[{ id:'maybe', timeSlot:'上午' }, ...day.stops] }, progress, now).id, 'maybe');
  assert.equal(recommendStop({ ...day, stops:[] }, progress, now), undefined);
});

test('shared arrivals count only this day and use stop IDs even on repeat visits', () => {
  assert.deepEqual(dayArrivedStopIds(day), new Set());
  const arrivals = dayArrivedStopIds(day, { out: 0, visit: now, other: now });
  assert.deepEqual(arrivals, new Set(['out', 'visit']));
  assert.equal(recommendStop(day, arrivals, now, 'out').id, 'back');
});
