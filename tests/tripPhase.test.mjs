import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beijingTime } from '../src/utils/nextStop.ts';
import { tripPhase } from '../src/utils/tripPhase.ts';
import { normalizeDayPlan } from '../src/services/llmService.ts';
import { planningDay } from '../src/utils/planning.ts';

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
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true,
    value: { getItem: () => JSON.stringify({ arrived: ['a'] }) } });
  try {
    const projected = planningDay(day, 'user', 'trip');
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
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});
