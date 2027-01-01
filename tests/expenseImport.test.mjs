import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importExpenses } from '../server/expenseChange.ts';
import { expenseImportSchema } from '../src/types/expenseImport.ts';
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
