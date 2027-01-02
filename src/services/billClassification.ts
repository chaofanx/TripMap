import { BILL_CLASSIFICATION_BATCH, BILL_DESCRIPTION_LENGTH } from '../types/expenseImport.ts';
import type { ExpenseCategory, TripPlan } from '../types/trip.ts';
import type { BillPreview } from '../utils/billImport.ts';
import { reviewBill } from '../utils/billReview.ts';
import { api, apiError } from './http.ts';

export async function classifyBill(bill: BillPreview, trip: TripPlan, signal: AbortSignal) {
  const groups = new Map<string, number[]>();
  if (bill.source !== 'excel') {
    for (const { line, expense } of reviewBill(bill, trip).lines) {
      if (expense.category !== 'other') continue;
      const description = expense.note
        .replace(/https?:\/\/\S+|\S*@\S*|[a-z\d_-]*\d{6,}[a-z\d_-]*/gi, ' ')
        .replace(/\s+/g, ' ').trim().slice(0, BILL_DESCRIPTION_LENGTH);
      if (!description) continue;
      const lines = groups.get(description) ?? [];
      lines.push(line);
      groups.set(description, lines);
    }
  }
  const entries = [...groups];
  const changes = new Map<number, ExpenseCategory>();
  for (let i = 0; i < entries.length; i += BILL_CLASSIFICATION_BATCH) {
    signal.throwIfAborted();
    const batch = entries.slice(i, i + BILL_CLASSIFICATION_BATCH);
    const descriptions = batch.map(([description]) => description);
    const result = await api.post<{ categories: ExpenseCategory[] }>(
      '/api/bills/classify', { descriptions }, { signal }
    );
    if (!result.ok || result.data.categories?.length !== batch.length) {
      throw new Error(apiError(result, 'Jev 分类失败'));
    }
    result.data.categories.forEach((category, index) => {
      if (category === 'other') return;
      for (const line of batch[index][1]) changes.set(line, category);
    });
  }
  return changes;
}
