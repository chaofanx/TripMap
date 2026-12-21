import { z } from 'zod';

export const currencies = [
  'CNY', 'USD', 'EUR', 'JPY', 'HKD', 'MOP', 'TWD', 'GBP', 'KRW', 'THB', 'SGD',
  'MYR', 'AUD', 'CAD', 'NZD', 'CHF', 'IDR', 'VND', 'PHP', 'AED', 'INR',
] as const;
export const currencySchema = z.enum(currencies);
export type Currency = z.infer<typeof currencySchema>;

export function unit(code: Currency = 'CNY') {
  return code === 'CNY' ? '¥' : `${code} `;
}

// Rates are units of each currency per CNY.
const rate = z.number().min(0.000001).max(1_000_000);
export const ratesSchema = z.object({
  fetchedAt: z.number().int().positive(),
  rates: z.record(currencySchema, rate)
    .refine(rates => rates.CNY === 1),
});
export type Rates = z.infer<typeof ratesSchema>;
export const exchangeSchema = ratesSchema.extend({ currency: currencySchema });
export type Exchange = z.infer<typeof exchangeSchema>;
export const expenseFxSchema = z.object({
  currency: currencySchema.exclude(['CNY']),
  rate,
});
export type ExpenseFx = z.infer<typeof expenseFxSchema>;
export const lockedSettlementSchema = z.object({
  currency: currencySchema,
  amount: z.number().positive().max(9_999_999),
});
export type LockedSettlement = z.infer<typeof lockedSettlementSchema>;
