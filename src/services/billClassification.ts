import { BILL_CLASSIFICATION_BATCH, BILL_DESCRIPTION_LENGTH } from '../types/expenseImport.ts';
import type { ExpenseCategory, TripExpense, TripPlan } from '../types/trip.ts';
import type { BillPreview } from '../utils/billImport.ts';
import { reviewBill } from '../utils/billReview.ts';
import { recordedBookingIds } from '../utils/expense.ts';
import { api, apiError } from './http.ts';

export const LOW_CONFIDENCE_THRESHOLD = 0.7;

export interface ClassificationResult {
  category: ExpenseCategory;
  confidence?: number;
}

export interface BillJevMatches {
  duplicates: Map<number, { text: string; score: number }>;
  bookings: Map<number, { id: string; title: string; score: number }>;
}

const DAY_MS = 86_400_000;

function dayDiff(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return Number.POSITIVE_INFINITY;
  return Math.abs(ta - tb) / DAY_MS;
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

export async function classifyDescriptionWithJev(
  text: string,
  signal?: AbortSignal,
): Promise<ClassificationResult | null> {
  const description = sanitizeBillDescription(text);
  if (!description) return null;
  try {
    const result = await api.post<{ categories: ExpenseCategory[]; confidences?: number[] }>(
      '/api/bills/classify', { descriptions: [description] }, { signal }
    );
    if (!result.ok || !result.data.categories?.length) return null;
    const category = result.data.categories[0];
    const confidence = result.data.confidences?.[0];
    return typeof confidence === 'number' ? { category, confidence } : { category };
  } catch {
    return null;
  }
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

export async function matchBillLinesWithJev(
  bill: BillPreview,
  trip: TripPlan,
  signal: AbortSignal,
): Promise<BillJevMatches> {
  const duplicates = new Map<number, { text: string; score: number }>();
  const bookings = new Map<number, { id: string; title: string; score: number }>();
  const reviewed = reviewBill(bill, trip);
  const existing = trip.expenses ?? [];
  const payer = new Map(trip.travelers?.map(t => [t.id, t.name]));
  const recorded = recordedBookingIds(trip);
  const unrecordedBooked = (trip.bookings ?? []).filter(
    b => b.status === 'booked' && b.cost && b.cost > 0 && !recorded.has(b.id)
  );
  if (!existing.length && !unrecordedBooked.length) return { duplicates, bookings };

  const existingById = new Map(existing.map(e => [e.id, e]));
  const bookingById = new Map(unrecordedBooked.map(b => [b.id, b]));
  const candidates: Array<{
    line: number;
    date: string;
    amount: number;
    currency: typeof reviewed.lines[number]['expense']['currency'];
    category: ExpenseCategory;
    description: string;
    duplicateCandidates?: Array<{
      id: string;
      date: string;
      amount: number;
      currency: typeof reviewed.lines[number]['expense']['currency'];
      description: string;
    }>;
    bookingCandidates?: Array<{
      id: string;
      title: string;
      category: typeof unrecordedBooked[number]['category'];
      date?: string;
      cost: number;
    }>;
  }> = [];

  for (const item of reviewed.lines) {
    if (item.review || item.candidate) continue;
    const { date, amount, currency, category, note } = item.expense;
    if (!(amount > 0)) continue;
    const description = sanitizeBillDescription(note);
    if (!description) continue;

    const dupTolerance = Math.max(30, amount * 0.2);
    const duplicateCandidates = existing
      .filter(e => {
        const ec = e.fx?.currency ?? 'CNY';
        if (ec !== currency) return false;
        if (dayDiff(date, e.date) > 2) return false;
        return Math.abs(amount - e.amount) <= dupTolerance;
      })
      .map(e => ({
        e,
        desc: sanitizeBillDescription(e.note ?? ''),
        dist: Math.abs(amount - e.amount) + dayDiff(date, e.date) * 10,
      }))
      .filter(entry => Boolean(entry.desc))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 2)
      .map(({ e, desc }) => ({
        id: e.id,
        date: e.date,
        amount: e.amount,
        currency,
        description: desc,
      }));

    const bookingTolerance = Math.max(50, amount * 0.25);
    const bookingCandidates = currency === 'CNY'
      ? unrecordedBooked
          .filter(b => {
            const cost = b.cost ?? 0;
            if (Math.abs(amount - cost) > bookingTolerance) return false;
            if (!b.date) return true;
            return dayDiff(date, b.date) <= 30;
          })
          .map(b => ({
            b,
            title: sanitizeBillDescription(b.title),
            dist: Math.abs(amount - (b.cost ?? 0)),
          }))
          .filter(entry => Boolean(entry.title))
          .sort((a, b) => a.dist - b.dist)
          .slice(0, 6)
          .map(({ b, title }) => ({
            id: b.id,
            title,
            category: b.category,
            ...(b.date ? { date: b.date } : {}),
            cost: b.cost ?? 0,
          }))
      : [];

    if (!duplicateCandidates.length && !bookingCandidates.length) continue;
    candidates.push({
      line: item.line,
      date,
      amount,
      currency,
      category,
      description,
      ...(duplicateCandidates.length ? { duplicateCandidates } : {}),
      ...(bookingCandidates.length ? { bookingCandidates } : {}),
    });
  }

  for (let i = 0; i < candidates.length; i += BILL_CLASSIFICATION_BATCH) {
    if (signal.aborted) break;
    const batch = candidates.slice(i, i + BILL_CLASSIFICATION_BATCH);
    try {
      const result = await api.post<{
        matches: Array<{
          line: number;
          duplicateOf?: { id: string; score: number };
          booking?: { id: string; score: number };
        }>;
      }>('/api/jev/bill-match', { items: batch }, { signal });
      if (!result.ok || !Array.isArray(result.data.matches)) continue;
      for (const match of result.data.matches) {
        if (match.duplicateOf) {
          const existingExp = existingById.get(match.duplicateOf.id);
          if (existingExp) {
            const text = [existingExp.date, existingExp.note, payer.get(existingExp.paidBy ?? '')]
              .filter(Boolean).join(' · ') || existingExp.date;
            duplicates.set(match.line, { text, score: match.duplicateOf.score });
          }
        }
        if (match.booking) {
          const bk = bookingById.get(match.booking.id);
          if (bk) {
            bookings.set(match.line, { id: bk.id, title: bk.title, score: match.booking.score });
          }
        }
      }
    } catch {
      // Silent fallback on error
    }
  }
  return { duplicates, bookings };
}
