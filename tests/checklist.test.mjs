import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sectionContext } from '../src/services/assistantContext.ts';
import { proposeChecklist } from '../src/services/assistantTools.ts';
import { additionItemKey, appendChecklist, checklistAdditions, filterChecklistAdditions } from '../src/utils/checklist.ts';
import { solarTerms, tripSeason } from '../src/utils/season.ts';

const groups = [{ title: '行前待办', id: 'g', items: [
  { id: 'i', text: '护照', done: true, assigneeId: 'me', quantity: '1', note: 'private' },
] }];
const trip = {
  city: '成都', travelersCount: 2, places: [{ id: 'p', name: '熊猫基地' }],
  days: [{ dayNumber: 1, stops: [{ placeId: 'p' }] }], checklists: groups,
};

test('the lists page shares existing items without private fields and previews distinct additions', () => {
  const context = sectionContext('lists', trip, 'all', {});
  assert.match(context, /护照/);
  assert.doesNotMatch(context, /private|assigneeId/);
  const proposal = proposeChecklist(trip, { groups: [
    { title: ' 行前待办 ', items: ['护 照', '预约门票'] },
    { title: '打包', items: ['预约门票', ' USB 线 '] },
    { title: '打 包', items: ['ｕｓｂ线', '雨伞'] },
  ] });
  assert.equal(proposal.newItems, 3);
  const preview = checklistAdditions(groups, proposal.groups);
  assert.deepEqual(preview.map(g => g.items), [['预约门票'], ['USB 线', '雨伞']]);
  assert.equal(groups[0].items.length, 1);
  const next = appendChecklist(groups, preview);
  assert.equal(next[0].items[0], groups[0].items[0]);
  assert.equal(next[0].items[1].done, false);
  assert.equal(next[0].id, 'g');
  assert.deepEqual(checklistAdditions(next, preview), []);
});

test('solar terms and forecasts reach the model on the lists page', () => {
  const winterTrip = {
    ...trip, city: '哈尔滨', departureCity: '杭州', startDate: '2026-12-20',
    days: [1, 2, 3, 4, 5, 6, 7].map(n => ({ dayNumber: n, date: '', stops: [] })),
  };
  const weather = { '2026-12-20': { date: '2026-12-20', dayWeather: '晴', nightWeather: '晴', dayTemp: '-15', nightTemp: '-26' } };
  const sent = JSON.parse(sectionContext('lists', winterTrip, 'all', weather));
  assert.deepEqual(sent.目的地, ['哈尔滨']);
  assert.equal(sent.节气.dates, '2026-12-20 至 2026-12-26');
  assert.deepEqual(sent.节气.solarTermAtDeparture, { name: '大雪', date: '2026-12-07' });
  assert.deepEqual(sent.节气.solarTermsDuringTrip, [{ name: '冬至', date: '2026-12-22' }]);
  assert.equal(sent.天气预报[0].nightTemp, '-26');
});

test('solar terms match published dates, including formula corrections and year boundaries', () => {
  const dates = year => Object.fromEntries(solarTerms(year).map(t => [t.name, t.date]));
  assert.equal(dates(2026).雨水, '2026-02-18');
  assert.equal(dates(2026).清明, '2026-04-05');
  assert.equal(dates(2026).立秋, '2026-08-07');
  assert.equal(dates(2021).冬至, '2021-12-21');
  assert.equal(dates(2019).小寒, '2019-01-05');
  assert.equal(dates(2027).立春, '2027-02-04');
  assert.deepEqual(solarTerms(1999), []);
  const newYear = tripSeason({ startDate: '2027-01-02', days: [{}, {}, {}, {}] });
  assert.deepEqual(newYear.current, { name: '冬至', date: '2026-12-22' });
  assert.deepEqual(newYear.within, [{ name: '小寒', date: '2027-01-05' }]);
  assert.equal(tripSeason({ startDate: '', days: [] }), undefined);
});

test('unusable model output does not produce a checklist preview', () => {
  assert.throws(() => proposeChecklist(trip, { groups: [{ title: '行前', items: [' '] }] }), /格式/);
  assert.throws(() => proposeChecklist(trip, { groups: [] }), /格式/);
});

test('limits still allow appending to existing groups', () => {
  const full = Array.from({ length: 100 }, (_, i) => ({ id: String(i), title: String(i), items: [] }));
  full[0].items = Array(499).fill({ text: '护照' });
  const preview = checklistAdditions(full, [{ title: '新组', items: ['a'] }, { title: '0', items: ['b', 'c'] }]);
  assert.deepEqual(preview.map(g => g.items), [['b']]);
});

test('deselected preview items are excluded and empty groups are dropped on append', () => {
  const preview = checklistAdditions(groups, [
    { title: '行前待办', items: ['预约门票', '换汇'] },
    { title: '打包', items: ['雨伞'] },
  ]);
  const deselected = new Set([
    additionItemKey('行前待办', '换汇'),
    additionItemKey('打包', '雨伞'),
  ]);
  const selected = filterChecklistAdditions(preview, deselected);
  assert.deepEqual(selected.map(g => ({ title: g.title, items: g.items })), [
    { title: '行前待办', items: ['预约门票'] },
  ]);
  const next = appendChecklist(groups, selected);
  assert.equal(next.length, 1);
  assert.deepEqual(next[0].items.map(i => i.text), ['护照', '预约门票']);
});
