import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expenseChangeSchema } from '../server/schemas.ts';
import { ledgerTotal, settlementLedger } from '../src/utils/ledger.ts';
import { calcBudgetEstimate, buildExpenseFromBooking, exportExpensesCsv, groupExpensesByDate } from '../src/utils/expense.ts';
import { computeSmartSplit, formatSettlementShareText } from '../src/utils/expenseSplit.ts';
import { tripPlanSchema } from '../src/types/tripSchema.ts';
import { currencies } from '../src/types/currency.ts';

const rates = { ...Object.fromEntries(currencies.map(code => [code, 1])), USD: 0.125, JPY: 20 };
const travelers = ['a', 'b', 'c'].map(id => ({ id, name: id }));
const expense = {
  id: 'dinner', amount: 10, fx: { currency: 'USD', rate: 0.1 }, category: 'food',
  date: '2026-10-05', time: '16:50', createdAt: 1, paidBy: 'a', splitMode: 'equal',
  splits: travelers.map(({ id }, i) => ({ travelerId: id, amount: i ? 3.33 : 3.34 })),
};

test('expense and trip persistence validate currencies and reject unusable rates', () => {
  const change = { previous: null, tripId: 't', expense };
  assert.deepEqual(expenseChangeSchema.parse(change).expense, expense);
  for (const fx of [{ currency: 'USD', rate: 0 }, { currency: 'ABC', rate: 1 }, { currency: 'USD' }]) {
    assert.equal(expenseChangeSchema.safeParse({ ...change, expense: { ...expense, fx } }).success, false);
  }
  const exchange = { currency: 'USD', fetchedAt: 123, rates };
  assert.deepEqual(tripPlanSchema.parse({ id: 't', exchange }).exchange, exchange);
  assert.equal(tripPlanSchema.safeParse({ id: 't', exchange: { ...exchange, rates: { USD: 1 } } }).success, false);
});

test('currency switches reprice original bills and transfers without mutating them or losing cents', () => {
  const trip = { travelers, expenses: [expense, { id: 'bus', amount: 12 }],
    settlements: [{ fromId: 'b', toId: 'a', amount: 2, currency: 'USD' }, { fromId: 'c', toId: 'a', amount: 1 }] };
  assert.equal(ledgerTotal(trip), 112);
  for (const [currency, total, settled] of [['JPY', 1840, 340], ['USD', 11.5, 2.13], ['CNY', 92, 17]]) {
    const source = { ...trip, exchange: { currency, rates } };
    const ledger = settlementLedger(source);
    const summary = computeSmartSplit(travelers, ledger.expenses, ledger.settlements);
    assert.equal(ledgerTotal(source), total);
    assert.equal(summary.assignedTotal + summary.unassignedTotal, total);
    assert.equal(summary.settledTotal, settled);
    assert.equal(summary.balances.reduce((sum, b) => sum + b.netCents, 0), 0);
    assert.ok(formatSettlementShareText(ledger, summary).includes(currency === 'CNY' ? '¥' : currency));
  }
  assert.equal(trip.expenses[0].amount, 10);
  assert.equal(trip.settlements[0].amount, 2);
  assert.equal(trip.expenses[0].splits[0].amount, 3.34);
});

test('exact splits, weighted shares and personal expenses use original proportions', () => {
  const splits = [{ travelerId: 'a', amount: 7 }, { travelerId: 'b', amount: 3 }];
  const expenses = [
    { ...expense, splits, splitMode: 'exact' },
    { ...expense, splits: splits.map((s, i) => ({ ...s, share: i + 1 })), splitMode: 'shares' },
    { ...expense, splits: [{ travelerId: 'b', amount: 10 }], splitMode: 'personal' },
  ];
  const ledger = settlementLedger({ expenses });
  assert.deepEqual(ledger.expenses.map(e => e.splits.map(s => s.amount)), [[70, 30], [33.33, 66.67], [100]]);
});

test('booking budget and quick entry use the same rate and preserve the original prefill', () => {
  const booking = { id: 'h', category: 'hotel', title: '酒店', status: 'booked', cost: 80 };
  const trip = { days: [], places: [], travelersCount: 2, bookings: [booking], exchange: { rates, currency: 'USD' } };
  const budget = calcBudgetEstimate(trip);
  assert.equal(budget.grandTotal, 10);
  assert.equal(budget.hotelLines[0].prefill.amount, 80);
  assert.equal(ledgerTotal({ ...trip, expenses: [buildExpenseFromBooking(booking, trip)] }), 10);
});

test('ledger details keep original bills editable and export both amounts with converted splits', async t => {
  const trip = { days: [], places: [], travelers, expenses: [expense], exchange: { currency: 'JPY', rates } };
  const [day] = groupExpensesByDate(trip.expenses, trip.days, trip.exchange);
  assert.equal(day.total, 1600);
  assert.equal(day.items[0], expense);
  let csv;
  t.mock.method(URL, 'createObjectURL', blob => { csv = blob.text(); return 'blob:trip'; });
  globalThis.document = { createElement: () => ({ click() {} }) };
  try {
    exportExpensesCsv(trip, trip.expenses);
  } finally {
    delete globalThis.document;
  }
  assert.match(await csv, /金额\(JPY\),原币,原币金额,折算汇率/);
  assert.match(await csv, /1600.00,USD,10.00,160/);
  assert.match(await csv, /a JPY 533.34；b JPY 533.33；c JPY 533.33/);
});

test('locked settled amount stays fixed on rate refresh and converts from locked base on currency switch', async t => {
  const locked = {
    ...expense,
    amount: 10000,
    fx: { currency: 'JPY', rate: 20 },
    settled: { currency: 'CNY', amount: 465.2 },
  };
  const change = { previous: null, tripId: 't', expense: locked };
  assert.deepEqual(expenseChangeSchema.parse(change).expense.settled, locked.settled);
  assert.equal(
    expenseChangeSchema.safeParse({ ...change, expense: { ...locked, settled: { currency: 'CNY', amount: 0 } } }).success,
    false
  );
  assert.deepEqual(tripPlanSchema.parse({ id: 't', expenses: [locked] }).expenses[0].settled, locked.settled);

  // Even when JPY rate moves dramatically, locked CNY settled amount does not drift.
  const movedRates = { ...rates, JPY: 25, USD: 0.1 };
  const cnyTrip = { travelers, expenses: [locked], exchange: { currency: 'CNY', fetchedAt: 2, rates: movedRates } };
  assert.equal(ledgerTotal(cnyTrip), 465.2);
  const cnyLedger = settlementLedger(cnyTrip);
  assert.equal(cnyLedger.expenses[0].amount, 465.2);
  assert.deepEqual(cnyLedger.expenses[0].splits.map(s => s.amount), [155.07, 155.07, 155.06]);

  // Switching settlement currency to USD converts the locked 465.20 CNY at the new CNY->USD rate (0.1).
  const usdTrip = { travelers, expenses: [locked], exchange: { currency: 'USD', fetchedAt: 2, rates: movedRates } };
  assert.equal(ledgerTotal(usdTrip), 46.52);

  // A CNY original bill can also lock an actual settled amount in a foreign settlement currency.
  const cnyLockedInJpy = {
    id: 'hotel', amount: 100, category: 'hotel', date: '2026-10-05', time: '18:00', createdAt: 2,
    settled: { currency: 'JPY', amount: 2450 },
  };
  const jpyTrip = { travelers, expenses: [cnyLockedInJpy], exchange: { currency: 'JPY', fetchedAt: 2, rates: movedRates } };
  assert.equal(ledgerTotal(jpyTrip), 2450);

  let csv;
  t.mock.method(URL, 'createObjectURL', blob => { csv = blob.text(); return 'blob:trip'; });
  globalThis.document = { createElement: () => ({ click() {} }) };
  try {
    exportExpensesCsv({ ...cnyTrip, days: [], places: [] }, cnyTrip.expenses);
  } finally {
    delete globalThis.document;
  }
  assert.match(await csv, /465.20,JPY,10000.00,0.04652/);
});
