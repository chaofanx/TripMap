import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computeSmartSplit,
  formatSettlementShareText,
  splitAmountByShares,
  splitAmountEqually,
} from '../src/utils/expenseSplit.ts';
import { expenseChangeSchema } from '../server/schemas.ts';

const travelers = [
  { id: 'alice', name: '小明', color: '#4A6FA5' },
  { id: 'bob', name: '小红', color: '#D97757' },
  { id: 'carol', name: '小李', color: '#2F8F83' },
];

test('splitAmountEqually distributes cent remainders without losing precision', () => {
  const splits = splitAmountEqually(100, ['alice', 'bob', 'carol']);
  assert.deepEqual(splits, [
    { travelerId: 'alice', amount: 33.34 },
    { travelerId: 'bob', amount: 33.33 },
    { travelerId: 'carol', amount: 33.33 },
  ]);
  const sum = splits.reduce((acc, s) => acc + Math.round(s.amount * 100), 0);
  assert.equal(sum, 10000);
});

test('splitAmountByShares uses largest-remainder method cleanly', () => {
  const splits = splitAmountByShares(100, [
    { travelerId: 'alice', share: 2 },
    { travelerId: 'bob', share: 1 },
    { travelerId: 'carol', share: 1 },
  ]);
  assert.deepEqual(splits, [
    { travelerId: 'alice', share: 2, amount: 50 },
    { travelerId: 'bob', share: 1, amount: 25 },
    { travelerId: 'carol', share: 1, amount: 25 },
  ]);

  const odd = splitAmountByShares(10, [
    { travelerId: 'alice', share: 1 },
    { travelerId: 'bob', share: 1 },
    { travelerId: 'carol', share: 1 },
  ]);
  assert.equal(
    odd.reduce((acc, s) => acc + Math.round(s.amount * 100), 0),
    1000
  );
});

test('computeSmartSplit calculates minimal transfers and applies settlements', () => {
  const expenses = [
    {
      id: 'e1',
      category: 'hotel',
      amount: 600,
      date: '2026-10-01',
      time: '14:00',
      paidBy: 'alice',
      splitMode: 'equal',
      splits: splitAmountEqually(600, ['alice', 'bob', 'carol']),
      createdAt: 1,
    },
    {
      id: 'e2',
      category: 'food',
      amount: 150,
      date: '2026-10-01',
      time: '19:00',
      paidBy: 'bob',
      splitMode: 'equal',
      splits: splitAmountEqually(150, ['alice', 'bob', 'carol']),
      createdAt: 2,
    },
    {
      id: 'e3',
      category: 'shopping',
      amount: 80,
      date: '2026-10-01',
      time: '20:00',
      // Legacy expense without paidBy
      createdAt: 3,
    },
  ];

  const summary = computeSmartSplit(travelers, expenses, []);
  assert.equal(summary.assignedCount, 2);
  assert.equal(summary.assignedTotal, 750);
  assert.equal(summary.unassignedCount, 1);
  assert.equal(summary.unassignedTotal, 80);

  const byId = Object.fromEntries(summary.balances.map((b) => [b.traveler.id, b]));
  // Alice paid 600, consumed 250 => +350
  assert.equal(byId.alice.net, 350);
  // Bob paid 150, consumed 250 => -100
  assert.equal(byId.bob.net, -100);
  // Carol paid 0, consumed 250 => -250
  assert.equal(byId.carol.net, -250);

  assert.deepEqual(summary.transfers, [
    { fromId: 'carol', toId: 'alice', amount: 250 },
    { fromId: 'bob', toId: 'alice', amount: 100 },
  ]);

  // After Carol pays Alice 250, only Bob -> Alice 100 remains
  const settled = computeSmartSplit(travelers, expenses, [
    { id: 's1', fromId: 'carol', toId: 'alice', amount: 250, settledAt: 10 },
  ]);
  assert.equal(settled.settledTotal, 250);
  assert.deepEqual(settled.transfers, [
    { fromId: 'bob', toId: 'alice', amount: 100 },
  ]);

  const text = formatSettlementShareText({ name: '泉州三日游' }, settled);
  assert.match(text, /小红 → 小明：¥100\.00/);
});

test('expenseChangeSchema accepts per-person payer and split fields', () => {
  const payload = {
    tripId: 'trip_1',
    previous: null,
    expense: {
      id: 'exp_1',
      category: 'food',
      amount: 120,
      date: '2026-10-01',
      time: '12:30',
      createdAt: 100,
      paidBy: 'alice',
      splitMode: 'equal',
      splits: [
        { travelerId: 'alice', amount: 60 },
        { travelerId: 'bob', amount: 60 },
      ],
    },
  };
  const parsed = expenseChangeSchema.parse(payload);
  assert.equal(parsed.expense?.paidBy, 'alice');
  assert.equal(parsed.expense?.splitMode, 'equal');
  assert.equal(parsed.expense?.splits?.length, 2);
});
