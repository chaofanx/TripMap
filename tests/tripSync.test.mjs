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
    async findFirst({ where }) {
      const hasAccess =
        where.workspaceId === 'owner' ||
        (Array.isArray(where.OR) && where.OR.some((clause) => clause.workspaceId === 'owner'));
      return hasAccess && +where.updatedAt === +row.updatedAt ? { ...row, workspaceId: 'owner' } : null;
    },
    async updateMany({ where, data }) {
      assert.equal(where.id, 'a');
      if (where.workspaceId !== 'owner' || +where.updatedAt !== +row.updatedAt) return { count: 0 };
      row = data;
      return { count: 1 };
    },
    async deleteMany({ where }) {
      assert.deepEqual(where, { id: 'a', workspaceId: 'owner', updatedAt: new Date(1), travelogueLink: { is: null }, travelogueQr: { is: null } });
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

test('a phone expense automatically merges into an outstanding desktop plan write', async () => {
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
  const local = [{ ...a, name: 'local draft' }];
  const delta = desktop.changes(local);
  await assert.rejects(applyTripChanges(records, 'owner', delta), TripConflict);
  assert.deepEqual(row.data.expenses, [expense]);
  assert.ok(desktop.reconcileExpenses(local, [row.data], { a: result.version }));
  const retry = desktop.changes(local);
  assert.deepEqual(retry.changes[0].trip.expenses, [expense]);
  await applyTripChanges(records, 'owner', retry);
  assert.equal(row.data.name, 'local draft');
  assert.deepEqual(row.data.expenses, [expense]);
});

test('expense-only advances compare route data regardless of key order and timestamp', () => {
  const sync = new TripSync([a], versions);
  const expenses = [{ id: 'bill' }];
  assert.equal(sync.acceptExpense({ updatedAt: 11, expenses, name: a.name, id: a.id }, 8, 9), true);
  const draft = [{ ...a, name: 'local' }];
  assert.equal(sync.reconcileExpenses(draft, [{ ...a, name: 'remote' }], { a: 10 }), null);
  assert.equal(sync.reconcileExpenses([], [{ ...a, expenses }], { a: 10 }), null);
  assert.equal(sync.changes(draft).changes[0].version, 9);
});

test('only exact same-workspace create retries can reuse an existing version', async () => {
  const records = {
    async createMany({ skipDuplicates }) { assert.equal(skipDuplicates, true); return { count: 0 }; },
    async findFirst({ where }) {
      return where.workspaceId === 'owner' ? { data: { ...a }, updatedAt: new Date(42) } : null;
    },
  };
  const delta = new TripSync([], {}).changes([a]);
  assert.equal((await applyTripChanges(records, 'owner', delta)).a, 42);
  await assert.rejects(applyTripChanges(records, 'other', delta), TripConflict);
  delta.changes[0].trip = { ...a, name: 'different' };
  await assert.rejects(applyTripChanges(records, 'owner', delta), TripConflict);
});

test('confirmed overwrite only reapplies local changes against current cloud versions', () => {
  const sync = new TripSync([a, b, { id: 'gone' }], { ...versions, gone: 3 });
  const local = [{ ...a, name: 'draft' }, b, { id: 'new' }];
  const cloud = [{ ...a, name: 'remote', expenses: [{ id: 'bill' }] },
    { ...b, name: 'keep' }, { id: 'other' }, { id: 'gone' }];
  const latest = { a: 4, b: 5, other: 6, gone: 7 };
  const remoteSync = new TripSync(cloud, latest);
  const list = sync.reapply(local, cloud);
  assert.deepEqual(list, [{ id: 'new' }, { ...cloud[0], name: 'draft' }, cloud[1], cloud[2]]);
  const delta = remoteSync.changes(list);
  assert.deepEqual(delta.changes.map(c => c.version), [null, 4]);
  assert.deepEqual(delta.removed, [{ id: 'gone', version: 7 }]);
  assert.equal(remoteSync.matches(latest), true);
  assert.equal(remoteSync.matches({ ...latest, a: 8 }), false);
  assert.equal(remoteSync.matches({ ...latest, extra: 10 }), false);
  assert.equal(remoteSync.changes(cloud), null);
});

test('the route endpoint keeps the stored ledger even when the request supplies a different one', async () => {
  const expenses = [{ id: 'remote', amount: 60 }];
  const records = {
    async findFirst() { return { data: { ...a, expenses } }; },
    async updateMany({ where, data }) {
      assert.equal(where.workspaceId, 'owner');
      assert.equal(+where.updatedAt, 1);
      assert.deepEqual(data.data.expenses, expenses);
      return { count: 1 };
    },
  };
  const delta = new TripSync([a], versions).changes([{ ...a, name: 'draft' }]);
  await applyTripChanges(records, 'owner', delta);
  // Simulate a ledger write between the read and conditional update.
  records.updateMany = async () => ({ count: 0 });
  await assert.rejects(applyTripChanges(records, 'owner', delta), TripConflict);
});

test('a mixed batch with a genuine route conflict cannot advance even one version', () => {
  const sync = new TripSync([a, b], versions);
  const local = [{ ...a, name: 'draft A' }, { ...b, name: 'draft B' }];
  const cloud = [{ ...a, expenses: [{ id: 'new' }] }, { ...b, name: 'other route' }];
  assert.equal(sync.reconcileExpenses(local, cloud, { a: 3, b: 4 }), null);
  assert.equal(sync.matches(versions), true);
  assert.deepEqual(sync.changes(local).changes.map(c => c.version), [1, 2]);
});
