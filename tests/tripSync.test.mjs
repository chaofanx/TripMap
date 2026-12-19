import { saveExpenseChange } from '../server/expenseChange.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stateSchema } from '../server/schemas.ts';
import { applyTripChanges, TripConflict } from '../server/tripChanges.ts';
import { TripSync } from '../src/utils/tripSync.ts';

const a = { id: 'a', name: '泉州', expenses: [] };
const b = { id: 'b', name: '厦门' };
const versions = { a: 1, b: 2 };

test('viewing and switching trips is read-only, deletion and creation are explicit', () => {
  const sync = new TripSync([a, b], versions);
  assert.equal(sync.changes([b, a]), null);
  const delta = sync.changes([a, { id: 'c' }]);
  assert.deepEqual(delta.removed, [{ id: 'b', version: 2 }]);
  assert.deepEqual(delta.changes, [{ trip: { id: 'c' }, version: null, sortOrder: 1 }]);
  assert.equal(stateSchema.safeParse({ trips: [a], activeTripId: 'a' }).success, false);
  assert.equal(stateSchema.safeParse({ ...delta, activeTripId: 'a' }).success, true);
  assert.equal(stateSchema.safeParse({ ...delta, activeTripId: 'a', removed: [{ id: 'b' }] }).success, false);
});

test('a queued edit keeps the acknowledged ledger and cannot inherit a remote itinerary version', () => {
  const sync = new TripSync([a], versions);
  const edited = { ...a, name: '编辑中' };
  const expenses = [{ id: 'first' }];
  assert.equal(sync.acceptExpense({ ...a, expenses }, 1, 2), true);
  assert.equal(sync.changes([{ ...a, expenses }]), null);
  const [change] = sync.changes([edited]).changes;
  assert.deepEqual(change.trip.expenses, expenses);
  assert.equal(change.version, 2);
  sync.accept([change.trip], { a: 3 });
  assert.equal(sync.acceptExpense({ ...a, name: 'remote' }, 4, 5), false);
  assert.equal(sync.changes([a]).changes[0].version, 3);
});

test('compare and swap on owner and row version rejects stale saves and deletes', async () => {
  let row = { data: a, updatedAt: new Date(1) };
  const records = {
    async updateMany({ where, data }) {
      assert.equal(where.id, 'a');
      if (where.workspaceId !== 'owner' || +where.updatedAt !== +row.updatedAt) return { count: 0 };
      row = data;
      return { count: 1 };
    },
    async deleteMany({ where }) {
      assert.deepEqual(where, { id: 'a', workspaceId: 'owner', updatedAt: new Date(1) });
      return { count: 0 };
    },
  };
  const delta = new TripSync([a, b], versions).changes([{ ...a, name: 'new' }, b]);
  await assert.rejects(applyTripChanges(records, 'other', delta), TripConflict);
  const updated = await applyTripChanges(records, 'owner', delta);
  assert.equal(updated.a, +row.updatedAt);
  assert.equal(row.data.name, 'new');
  await assert.rejects(applyTripChanges(records, 'owner', delta), TripConflict);
  await assert.rejects(applyTripChanges(records, 'owner', {
    changes: [], removed: [{ id: 'a', version: 1 }],
  }), TripConflict);
});

test('an expense on the phone invalidates an outstanding desktop plan write', async () => {
  const desktop = new TripSync([a], versions);
  const expense = { id: 'bill', amount: 50 };
  let row = { data: a, updatedAt: new Date(1) };
  const records = {
    async findFirst() { return row; },
    async updateMany({ where, data }) {
      if (+where.updatedAt !== +row.updatedAt) return { count: 0 };
      row = data;
      return { count: 1 };
    },
  };
  const result = await saveExpenseChange(records, 'owner', { tripId: 'a', expense, previous: null });
  assert.equal(result.previousVersion, 1);
  assert.equal(result.version, +row.updatedAt);
  const delta = desktop.changes([{ ...a, name: 'local draft' }]);
  await assert.rejects(applyTripChanges(records, 'owner', delta), TripConflict);
  assert.deepEqual(row.data.expenses, [expense]);
  assert.equal(delta.changes[0].trip.name, 'local draft');
});
