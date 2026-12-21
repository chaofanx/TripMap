import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateChecklist } from '../src/services/llmService.ts';
import { additionItemKey, appendChecklist, checklistAdditions, filterChecklistAdditions } from '../src/utils/checklist.ts';

const groups = [{ title: '行前待办', id: 'g', items: [
  { id: 'i', text: '护照', done: true, assigneeId: 'me', quantity: '1', note: 'private' },
] }];
const trip = {
  city: '成都', travelersCount: 2, places: [{ id: 'p', name: '熊猫基地' }],
  days: [{ dayNumber: 1, stops: [{ placeId: 'p' }] }], checklists: groups,
};

test('AI requests itinerary context and previews distinct items before appending', async t => {
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/llm/respond');
    const { input, jsonMode } = JSON.parse(init.body);
    assert.equal(jsonMode, true);
    assert.match(input, /熊猫基地/);
    assert.match(input, /护照/);
    assert.doesNotMatch(input, /private|assigneeId/);
    return Response.json({ ok: true, text: JSON.stringify({ groups: [
      { title: ' 行前待办 ', items: ['护 照', '预约门票'] },
      { title: '打包', items: ['预约门票', ' USB 线 '] },
      { title: '打 包', items: ['ｕｓｂ线', '雨伞'] },
    ] }) });
  });
  const preview = checklistAdditions(groups, await generateChecklist(trip));
  assert.deepEqual(preview.map(g => g.items), [['预约门票'], ['USB 线', '雨伞']]);
  assert.equal(groups[0].items.length, 1);
  const next = appendChecklist(groups, preview);
  assert.equal(next[0].items[0], groups[0].items[0]);
  assert.equal(next[0].items[1].done, false);
  assert.equal(next[0].id, 'g');
  assert.deepEqual(checklistAdditions(next, preview), []);
});

test('unusable model output and failed requests do not add templates', async t => {
  let reply = { ok: true, text: '{"groups":[{"title":"行前","items":[" "]}]}' };
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply));
  await assert.rejects(generateChecklist(trip), /格式/);
  reply = { ok: false, message: '模型不可用' };
  await assert.rejects(generateChecklist(trip), /模型不可用/);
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
