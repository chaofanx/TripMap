import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importExpenses, reclassifyExpenses } from '../server/expenseChange.ts';
import { expenseImportSchema, expenseReclassifySchema } from '../src/types/expenseImport.ts';
import { findUnrecordedBookedItems } from '../src/utils/expense.ts';
import { ledgerTotal } from '../src/utils/ledger.ts';
import { createTestDb } from './helpers/pgliteDb.mjs';

const first = {
  id: 'imp_excel_' + 'a'.repeat(64), amount: 70, currency: 'CNY', category: 'hotel', date: '2027-01-01',
  time: '10:00', note: '海景酒店', paidBy: 'a', participants: ['a', 'b', 'c'],
};
const second = { ...first, id: 'imp_wechat_' + 'b'.repeat(64), amount: 80, currency: 'HKD', paidBy: 'b', participants: ['b'] };

test('批量记账只接受有效字段和精确到分的正数', () => {
  const valid = rows => expenseImportSchema.safeParse({ tripId: 'trip', rows, version: 1 }).success;
  assert.ok(valid([first, second]));
  assert.equal(valid([]), false);
  for (const fields of [{ amount: 0 }, { amount: 0.001 }, { amount: 10_000_000 }, { currency: 'XYZ' },
    { date: '2027-02-29' }, { time: '00:61' }, { id: 'manual' }, { merchantAccount: 'private' }, { participants: [] }]) {
    assert.equal(valid([{ ...first, ...fields }]), false);
  }
});

test('导入原子写入，校验权限、版本、查重、预订、汇率与 AA 分摊', async t => {
  const { prisma } = await createTestDb(t);
  const data = {
    id: 'trip', name: '行程', days: [{ id: 'day1', date: first.date, dayNumber: 1 }],
    travelers: first.participants.map(id => ({ id, name: id })),
    exchange: { currency: 'CNY', rates: { CNY: 1, HKD: 1.25 }, fetchedAt: 1 },
    bookings: [{ id: 'stay', title: first.note, category: 'hotel', cost: 70, status: 'booked', createdAt: 1 }],
  };
  const row = await prisma.tripRecord.create({ data: { id: data.id, name: data.name, workspaceId: 'owner', data } });
  const save = (rows, version = +row.updatedAt, user = 'owner') => importExpenses(user, data.id, rows, version);
  assert.equal((await save([first], undefined, 'other')).ok, false);
  for (const fields of [{ id: first.id }, { paidBy: 'outsider' }, { participants: ['a', 'a'] },
    { participants: ['d'] }, { currency: 'USD' }, { bookingId: 'missing' }]) {
    assert.equal((await save([first, { ...second, ...fields }])).ok, false);
  }
  assert.equal((await save([{ ...first, bookingId: 'stay' }, { ...second, bookingId: 'stay' }])).ok, false);
  const saved = await save([first, second]);
  assert.ok(saved.ok, saved.message);
  const [a, b] = saved.trip.expenses;
  assert.equal(saved.trip.expenses.length, 2);
  assert.equal(a.dayId, 'day1');
  assert.deepEqual(a.splits.map(entry => entry.amount), [23.34, 23.33, 23.33]);
  assert.deepEqual(b.fx, { currency: 'HKD', rate: 1.25 });
  assert.equal(ledgerTotal(saved.trip), 134);
  assert.equal(findUnrecordedBookedItems(saved.trip).length, 1);
  assert.ok((await save([first])).conflict);
  assert.equal((await save([first], saved.version)).ok, false);
  const linked = await save([{ ...first, date: '2026-11-02', id: 'imp_excel_' + 'c'.repeat(64), bookingId: 'stay' }], saved.version);
  assert.ok(linked.ok, linked.message);
  assert.equal(linked.trip.expenses[0].date, '2026-11-02');
  assert.deepEqual(findUnrecordedBookedItems(linked.trip), []);
  assert.equal((await save([{ ...first, id: 'imp_excel_' + 'd'.repeat(64), bookingId: 'stay' }], linked.version)).ok, false);

  const solo = await prisma.tripRecord.create({ data: {
    id: 'solo', name: '独行', workspaceId: 'owner', data: { id: 'solo', days: [] },
  } });
  const { paidBy, participants, ...unassigned } = first;
  const soloResult = await importExpenses('owner', 'solo', [unassigned], +solo.updatedAt);
  assert.ok(soloResult.ok, soloResult.message);
  assert.equal(ledgerTotal(soloResult.trip), 70);
  assert.equal(soloResult.trip.expenses[0].splits, undefined);
});

test('批量重新分类校验格式并原子更新分类、清理 customIcon 且保留其余字段', async t => {
  const valid = updates => expenseReclassifySchema.safeParse({ tripId: 'trip', version: 1, updates }).success;
  assert.ok(valid([{ id: 'e1', category: 'food' }]));
  assert.equal(valid([]), false);
  assert.equal(valid([{ id: 'e1', category: 'food' }, { id: 'e1', category: 'ticket' }]), false);
  assert.equal(valid([{ id: 'e1', category: 'invalid' }]), false);
  assert.equal(valid([{ id: 'e1', category: 'food', amount: 10 }]), false);

  const { prisma } = await createTestDb(t);
  const expenses = [
    {
      id: 'imp_wechat_' + '1'.repeat(64),
      category: 'other',
      customIcon: '☕',
      amount: 32.5,
      fx: { currency: 'HKD', rate: 1.25 },
      settled: { currency: 'CNY', amount: 26 },
      paidBy: 'a',
      splitMode: 'equal',
      splits: [{ travelerId: 'a', amount: 32.5 }],
      bookingId: 'b1',
      placeId: 'p1',
      date: '2027-01-01',
      time: '09:15',
      note: '街角咖啡',
      createdAt: 100,
    },
    {
      id: 'exp_2',
      category: 'food',
      amount: 88,
      date: '2027-01-01',
      time: '12:00',
      note: '个人转账',
      createdAt: 200,
    },
  ];
  const row = await prisma.tripRecord.create({
    data: { id: 'trip', name: '行程', workspaceId: 'owner', data: { id: 'trip', name: '行程', days: [], expenses } },
  });
  const version = +row.updatedAt;
  assert.equal((await reclassifyExpenses('other', 'trip', [{ id: 'exp_2', category: 'other' }], version)).ok, false);
  assert.ok((await reclassifyExpenses('owner', 'trip', [{ id: 'exp_2', category: 'other' }], version + 1)).conflict);
  assert.equal((await reclassifyExpenses('owner', 'trip', [{ id: 'missing', category: 'food' }], version)).ok, false);

  const saved = await reclassifyExpenses('owner', 'trip', [
    { id: expenses[0].id, category: 'food' },
    { id: 'exp_2', category: 'other' },
  ], version);
  assert.ok(saved.ok, saved.message);
  const [updated, downgraded] = saved.trip.expenses;
  assert.equal(updated.category, 'food');
  assert.equal('customIcon' in updated, false);
  const { customIcon: _oldIcon, category: _oldCat, ...restOriginal } = expenses[0];
  const { category: _newCat, ...restUpdated } = updated;
  assert.deepEqual(restUpdated, restOriginal);
  assert.equal(downgraded.category, 'other');
  assert.equal(downgraded.amount, 88);
});
