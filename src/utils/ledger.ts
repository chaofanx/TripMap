import type { Exchange, ExpenseFx } from '../types/currency';
import type { TripExpense, TripPlan } from '../types/trip';
import { splitAmountByShares, splitAmountEqually } from './expenseSplit.ts';

export function exchangeRate(exchange?: Exchange, fx?: ExpenseFx) {
  if (!exchange) return fx ? 1 / fx.rate : 1;
  return exchange.rates[exchange.currency] / exchange.rates[fx?.currency ?? 'CNY'];
}

export function converted(amount: number, rate: number) {
  return Math.round((amount * rate + Number.EPSILON) * 100) / 100;
}

export function settlementAmount(expense: TripExpense, exchange?: Exchange) {
  if (expense.settled) {
    const target = exchange?.currency ?? 'CNY';
    if (expense.settled.currency === target) return expense.settled.amount;
    if (exchange) {
      return converted(
        expense.settled.amount,
        exchange.rates[target] / exchange.rates[expense.settled.currency]
      );
    }
  }
  return converted(expense.amount, exchangeRate(exchange, expense.fx));
}

export function effectiveExchangeRate(expense: TripExpense, exchange?: Exchange) {
  if (expense.settled && expense.amount > 0) {
    return Number((settlementAmount(expense, exchange) / expense.amount).toPrecision(6));
  }
  return exchangeRate(exchange, expense.fx);
}

export function ledgerTotal({ expenses = [], exchange }: TripPlan) {
  return expenses.reduce((sum, e) => sum + Math.round(settlementAmount(e, exchange) * 100), 0) / 100;
}

export function convertExpense(expense: TripExpense, exchange?: Exchange): TripExpense {
  const amount = settlementAmount(expense, exchange);
  const target = exchange?.currency ?? 'CNY';
  const originalCurrency = expense.fx?.currency ?? 'CNY';
  if (!expense.settled && originalCurrency === target) return expense;
  const entries = expense.splits;
  if (!entries?.length) return { ...expense, amount };

  // Reallocate cents from the original weights, never round each share independently.
  const splits = expense.splitMode === 'equal'
    ? splitAmountEqually(amount, entries.map(s => s.travelerId))
    : splitAmountByShares(amount, entries.map(s => ({
        travelerId: s.travelerId, share: s.share ?? s.amount,
      }))).map(({ travelerId, amount, share }) =>
        expense.splitMode === 'shares' ? { travelerId, amount, share } : { travelerId, amount });
  return { ...expense, amount, splits };
}

// A read-only projection. Edits must use the original records for conflict detection.
export function settlementLedger(trip: TripPlan): TripPlan {
  const exchange = trip.exchange;
  return {
    ...trip,
    expenses: trip.expenses?.map(e => convertExpense(e, exchange)),
    settlements: exchange ? trip.settlements?.map(s => ({
      ...s, amount: converted(s.amount, exchange.rates[exchange.currency] / exchange.rates[s.currency ?? 'CNY']),
    })) : trip.settlements,
  };
}
