import { BILL_CLASSIFICATION_BATCH, BILL_DESCRIPTION_LENGTH } from '../types/expenseImport.ts';
import type { ExpenseCategory, TripExpense, TripPlan } from '../types/trip.ts';
import type { BillPreview } from '../utils/billImport.ts';
import { reviewBill } from '../utils/billReview.ts';
import { api, apiError } from './http.ts';

export const LOW_CONFIDENCE_THRESHOLD = 0.7;

export interface ClassificationResult {
  category: ExpenseCategory;
  confidence?: number;
}

export function sanitizeBillDescription(note: string): string {
  return note
    .replace(/https?:\/\/\S+|\S*@\S*|[a-z\d_-]*\d{6,}[a-z\d_-]*/gi, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, BILL_DESCRIPTION_LENGTH);
}

async function classifyExpenseDescriptions<K>(
  items: ReadonlyArray<{ key: K; text: string; currentCategory: ExpenseCategory }>,
  signal: AbortSignal,
  options?: { keepCurrentOnOther?: boolean },
): Promise<Map<K, ClassificationResult>> {
  const groups = new Map<string, Array<{ key: K; currentCategory: ExpenseCategory }>>();
  for (const item of items) {
    const description = sanitizeBillDescription(item.text);
    if (!description) continue;
    const bucket = groups.get(description) ?? [];
    bucket.push({ key: item.key, currentCategory: item.currentCategory });
    groups.set(description, bucket);
  }
  const entries = [...groups];
  const changes = new Map<K, ClassificationResult>();
  const keepCurrentOnOther = options?.keepCurrentOnOther ?? true;
  for (let i = 0; i < entries.length; i += BILL_CLASSIFICATION_BATCH) {
    signal.throwIfAborted();
    const batch = entries.slice(i, i + BILL_CLASSIFICATION_BATCH);
    const descriptions = batch.map(([description]) => description);
    const result = await api.post<{ categories: ExpenseCategory[]; confidences?: number[] }>(
      '/api/bills/classify', { descriptions }, { signal }
    );
    if (!result.ok || result.data.categories?.length !== batch.length) {
      throw new Error(apiError(result, 'Jev 分类失败'));
    }
    const confidences = result.data.confidences?.length === batch.length
      ? result.data.confidences
      : undefined;
    result.data.categories.forEach((category, index) => {
      if (keepCurrentOnOther && category === 'other') return;
      const confidence = confidences?.[index];
      for (const target of batch[index][1]) {
        if (category === target.currentCategory) continue;
        changes.set(target.key, typeof confidence === 'number' ? { category, confidence } : { category });
      }
    });
  }
  return changes;
}

export async function classifyBill(
  bill: BillPreview,
  trip: TripPlan,
  signal: AbortSignal,
  options?: { mode?: 'otherOnly' | 'all'; noteOverrides?: Record<number, string> },
): Promise<Map<number, ExpenseCategory>> {
  const mode = options?.mode ?? 'otherOnly';
  if (mode === 'otherOnly' && bill.source === 'excel') return new Map();
  const targets = reviewBill(bill, trip).lines
    .filter(({ expense }) => mode === 'all' || expense.category === 'other')
    .map(({ line, expense }) => ({
      key: line,
      text: options?.noteOverrides?.[line] ?? expense.note,
      currentCategory: expense.category,
    }));
  const results = await classifyExpenseDescriptions(targets, signal, { keepCurrentOnOther: true });
  return new Map(Array.from(results, ([line, item]) => [line, item.category]));
}

export async function classifyExistingExpenses(
  expenses: ReadonlyArray<TripExpense>,
  signal: AbortSignal,
  options?: { includeDowngradeToOther?: boolean; placeNames?: ReadonlyMap<string, string> },
): Promise<Map<string, ClassificationResult>> {
  const targets = expenses.map(expense => ({
    key: expense.id,
    text: expense.note?.trim() || (expense.placeId ? options?.placeNames?.get(expense.placeId) : '') || '',
    currentCategory: expense.category,
  }));
  return classifyExpenseDescriptions(targets, signal, {
    keepCurrentOnOther: !options?.includeDowngradeToOther,
  });
}
