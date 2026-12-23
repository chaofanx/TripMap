import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beijingTime } from '../src/utils/nextStop.ts';
import { resolveFocusedDayId, tripPhase } from '../src/utils/tripPhase.ts';
import { normalizeDayPlan } from '../src/services/llmService.ts';
import { planningDay } from '../src/utils/planning.ts';

test('an explicit selection overrides the current day, including newly added days and all', () => {
  const days = [
    { id: 'd1', date: '2027-01-01', dayNumber: 1 },
    { id: 'd2', date: '2027-01-02', dayNumber: 2 },
  ];
  const today = days[0].date;
  assert.equal(resolveFocusedDayId(days, null, today), 'd1');
  assert.equal(resolveFocusedDayId(days, null), 'all');
  assert.equal(resolveFocusedDayId(days, 'all', today), 'all');
  assert.equal(resolveFocusedDayId(days, 'd2', today), 'd2');
  assert.equal(resolveFocusedDayId(days, 'd2'), 'd2');
  assert.equal(resolveFocusedDayId(days.slice(0, 1), 'd2', today), 'd1');
  assert.equal(resolveFocusedDayId(days, 'removed'), 'all');
  assert.equal(resolveFocusedDayId([], null, today), 'all');
});

test('phase follows Beijing midnight, inclusive daily dates and gaps', () => {
  const days = [{ date: '2027-01-01', dayNumber: 1 }, { date: '2027-01-03', dayNumber: 2 }];
  const start = Date.parse('2026-12-31T16:00:00Z');
  assert.equal(tripPhase(days, beijingTime(start - 1).today).label, '行前 · 1 天后出发');
  assert.equal(tripPhase(days, beijingTime(start).today).current, days[0]);
  assert.equal(tripPhase(days, '2027-01-02').current, undefined);
  assert.equal(tripPhase(days, '2027-01-03').current, days[1]);
  assert.equal(tripPhase(days, '2027-01-04').kind, 'review');
  for (const date of ['', 'bad', '2026-02-30', '2027-01-01']) {
    assert.equal(tripPhase([days[0], { date }], '2027-01-04').kind, 'plan');
  }
  assert.equal(tripPhase([], '2027-01-04').kind, 'plan');
});

test('planner cannot remove or change arrived and locked stops, even with hostile suggestions', () => {
  const day = { id: 'd', stops: [{ id: 'a' }, { id: 'b', locked: true }, { id: 'c' }] };
  const projected = planningDay(day, { a: Date.now() });
  const timeline = day.stops.map(s => ({ kind: 'existing', ref: s.id,
    startTime: '10:00', stayMinutes: 30, memo: 'change', modeToNext: 'walk' }));
  timeline.unshift({ kind: 'search', searchKeyword: 'extra' });
  const result = normalizeDayPlan({ timeline, removed: [{ ref: 'a' }, { ref: 'b' }] },
    projected, { stops: [], segments: [], candidatePool: [] });
  assert.equal(day.stops[0].locked, undefined);
  assert.equal(result.removed.length, 0);
  assert.deepEqual(result.items.map(i => i.stopId), ['a', 'b', 'c']);
  for (const item of result.items.slice(0, 2)) {
    assert.equal(item.startTime, null);
    assert.equal(item.stayMinutes, null);
    assert.equal(item.memo, '');
    assert.equal(item.modeToNext, null);
  }
  assert.equal(result.items[2].stayMinutes, 30);
});

test('a locked evening stop allows additions on both sides, after the last shared arrival', () => {
  const dinner = { id: 'dinner', locked: true, timeSlot: '18:00', stayMinutes: 90, stopMemo: '预约' };
  const day = { stops: [{ id: 'start' }, { id: 'museum' }, dinner], arrivedStopIds: new Set(['start']) };
  const extra = searchKeyword => ({ kind: 'search', searchKeyword });
  const timeline = [
    extra('before-arrival'), { kind: 'existing', ref: 'start' }, extra('coffee'),
    { kind: 'existing', ref: 'museum' }, extra('park'),
    { kind: 'existing', ref: dinner.id, stayMinutes: 10, startTime: '14:00', memo: 'change' },
    extra('night'),
  ];
  const context = { stops: [], segments: [], candidatePool: [] };
  const raw = { timeline, removed: [{ ref: dinner.id }] };
  const result = normalizeDayPlan(raw, day, context);
  assert.deepEqual(result.items.map(i => i.stopId || i.searchKeyword),
    ['start', 'coffee', 'museum', 'park', 'dinner', 'night']);
  const locked = result.items.find(i => i.stopId === dinner.id);
  assert.deepEqual([locked.startTime, locked.stayMinutes, locked.memo], [null, null, '']);
  assert.equal(result.removed.length, 0);
  const unstarted = normalizeDayPlan(raw, { stops: day.stops }, context);
  assert.equal(unstarted.items[0].searchKeyword, 'before-arrival');
});
