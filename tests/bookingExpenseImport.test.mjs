import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildExpenseFromBooking,
  findUnrecordedBookedItems,
} from '../src/utils/expense.ts';

const first = {
  id: 'shuttle-a',
  title: '接驳车',
  category: 'transport',
  status: 'booked',
  cost: 100,
  placeId: 'station',
  date: '2027-01-01',
  createdAt: 1,
};
const second = { ...first, id: 'shuttle-b', date: '2027-01-02' };
const trip = { bookings: [first, second], days: [], expenses: [] };
const bookedIds = (value) => findUnrecordedBookedItems(value).map(({ id }) => id);
const legacy = {
  id: 'manual',
  category: 'transport',
  amount: 100,
  note: first.title,
  placeId: first.placeId,
  date: first.date,
  time: '10:00',
  createdAt: 1,
};

test('importing one of two same-price bookings leaves the other eligible', () => {
  assert.deepEqual(bookedIds(trip), [first.id, second.id]);

  const expenseA = buildExpenseFromBooking(first, trip);
  const afterFirst = { ...trip, expenses: [expenseA] };
  assert.deepEqual(bookedIds(afterFirst), [second.id]);

  const expenseB = buildExpenseFromBooking(second, trip);
  const expenses = [expenseA, expenseB];
  assert.deepEqual(expenses.map(({ bookingId }) => bookingId), [first.id, second.id]);
  assert.equal(expenses.reduce((sum, { amount }) => sum + amount, 0), 200);
  assert.deepEqual(bookedIds({ ...trip, expenses }), []);
});

test('an explicit booking link wins even after the expense amount and note change', () => {
  const expense = { ...buildExpenseFromBooking(first, trip), amount: 110, note: '改签后' };
  assert.deepEqual(bookedIds({ ...trip, expenses: [expense] }), [second.id]);
});

test('a legacy expense still deduplicates an unambiguous booking', () => {
  assert.deepEqual(bookedIds({ ...trip, bookings: [first], expenses: [legacy] }), []);
});

test('dates disambiguate a legacy expense without hiding a second booking', () => {
  assert.deepEqual(bookedIds({ ...trip, expenses: [legacy] }), [second.id]);
});

test('an ambiguous legacy row does not hide either booking', () => {
  const sameDay = { ...second, date: first.date };
  assert.deepEqual(
    bookedIds({ ...trip, bookings: [first, sameDay], expenses: [legacy] }),
    [first.id, second.id]
  );
});

test('a legacy row is not reassigned to the last unlinked candidate', () => {
  const sameDay = { ...second, date: first.date };
  const expense = buildExpenseFromBooking(first, trip);
  assert.deepEqual(
    bookedIds({ ...trip, bookings: [first, sameDay], expenses: [legacy, expense] }),
    [second.id]
  );
});

test('an unlinked foreign-currency amount does not match a CNY booking by number', () => {
  const foreign = { ...legacy, fx: { currency: 'JPY', rate: 25 } };
  assert.deepEqual(
    bookedIds({ ...trip, bookings: [first], expenses: [foreign] }),
    [first.id]
  );
});
