import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expenseChangeSchema } from '../server/schemas.ts';
import { saveExpenseChange } from '../server/expenseChange.ts';

const expense = { id: 'item', amount: 10, category: 'food', date: '2026-12-18', time: '12:45', createdAt: 10 };
const create = { tripId: 'trip', previous: null, expense };

test('expense changes validate amounts, ids and permitted fields', () => {
  assert.deepEqual(expenseChangeSchema.parse({ ...create, days: [], workspaceId: 'other' }), create);
  for (const change of [{ ...create, expense: null }, { ...create, previous: { id: 'other' } },
    { ...create, expense: { ...expense, amount: -1 } }]) {
    assert.equal(expenseChangeSchema.safeParse(change).success, false);
  }
});

test('mobile writes only the owner’s trip, merges the latest data and handles retries and conflicts', async () => {
  const owner = { workspaceId: 'alice', id: 'trip' };
  const days = [{ id: 'newer-route' }];
  const other = { ...expense, id: 'other' };
  let row = { data: { id: 'trip', expenses: [other], days }, updatedAt: 1 };
  let concurrent = false;
  const records = {
    async findFirst({ where }) {
      const hasAccess =
        where.workspaceId === 'alice' ||
        (Array.isArray(where.OR) && where.OR.some((clause) => clause.workspaceId === 'alice'));
      return hasAccess && where.id === 'trip' ? { ...row, workspaceId: 'alice' } : null;
    },
    async updateMany({ where, data }) {
      assert.deepEqual(where, { ...owner, updatedAt: row.updatedAt });
      if (concurrent) return { count: 0 };
      row = { data: data.data, updatedAt: row.updatedAt + 1 };
      return { count: 1 };
    },
  };
  const save = change => saveExpenseChange(records, 'alice', expenseChangeSchema.parse(change));
  assert.equal(await saveExpenseChange(records, 'bob', create), null);
  assert.equal(await save({ ...create, tripId: 'unknown' }), null);
  await save(create);
  await save(create);
  assert.deepEqual(row.data.expenses, [expense, other]);
  assert.equal(row.updatedAt, 2);
  const edited = { ...expense, amount: 30 };
  await save({ ...create, previous: expense, expense: edited });
  assert.deepEqual(row.data.expenses, [edited, other]);
  assert.equal(await save({ ...create, previous: expense, expense: null }), null);
  const remove = { ...create, previous: edited, expense: null };
  concurrent = true;
  assert.equal(await save(remove), null);
  concurrent = false;
  await save(remove);
  assert.deepEqual(row.data.expenses, [other]);
  assert.deepEqual(row.data.days, days);
});
