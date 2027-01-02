import { z } from 'zod';
import { currencySchema } from './currency.ts';
import { expenseCategorySchema } from './tripSchema.ts';

const id = z.string().min(1).max(200);

export const importExpenseSchema = z.strictObject({
  id: z.string().regex(/^imp_(wechat|alipay|excel)_[a-f0-9]{64}$/),
  date: z.iso.date(),
  time: z.iso.time({ precision: -1 }),
  amount: z.number().positive().max(9_999_999).multipleOf(0.01),
  currency: currencySchema,
  category: expenseCategorySchema,
  note: z.string().max(500),
  paidBy: id.optional(),
  participants: z.array(id).min(1).max(100).optional(),
  bookingId: id.optional(),
});

export type ImportExpense = z.infer<typeof importExpenseSchema>;
export const MAX_IMPORT_ROWS = 1000;
export const BILL_CLASSIFICATION_BATCH = 64;
export const BILL_DESCRIPTION_LENGTH = 160;

export const expenseImportSchema = z.object({
  tripId: id,
  version: z.number().int().positive(),
  rows: z.array(importExpenseSchema).min(1).max(MAX_IMPORT_ROWS),
});
