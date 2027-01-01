import type { TripPlan } from '../types/trip.ts';
import type { BillLine, BillPreview } from './billImport.ts';
import { BOOKING_TO_EXPENSE_CATEGORY, recordedBookingIds } from './expense.ts';

export interface ReviewLine extends BillLine {
  outside: boolean;
  candidate?: string;
}

export function reviewBill(bill: BillPreview, trip: TripPlan) {
  const existing = trip.expenses ?? [];
  const ids = new Set(existing.map(e => e.id));
  const key = (date: string, currency: string, amount: number) => `${date}:${currency}:${amount}`;
  const similar = new Map(existing.map(e => [key(e.date, e.fx?.currency ?? 'CNY', e.amount), e]));
  const payer = new Map(trip.travelers?.map(t => [t.id, t.name]));
  const recorded = recordedBookingIds(trip);
  const booked = (trip.bookings ?? []).filter(b => b.status === 'booked' && b.cost && b.cost > 0);
  const dates = trip.days.map(d => d.date).filter((date): date is string => !!date).sort();
  const lines: ReviewLine[] = [];
  const skipped = [...bill.skipped];
  for (const line of bill.lines) {
    const { id, date, currency, amount, category, note } = line.expense;
    if (ids.has(id)) {
      skipped.push({ line: line.line, reason: line.partial ? '已入账，存在退款，请修改原账' : '已导入' });
      continue;
    }
    const match = similar.get(key(date, currency, amount));
    const warnings = [line.review];
    if (match) {
      const text = [match.time, match.note, payer.get(match.paidBy ?? '')].filter(Boolean).join(' · ');
      warnings.push(`疑似重复，已有同日同额账目 ${text}`);
    }
    const candidate = currency === 'CNY' && booked.find(b =>
      b.cost === amount && (BOOKING_TO_EXPENSE_CATEGORY[b.category] === category || note.includes(b.title)));
    if (candidate && recorded.has(candidate.id)) warnings.push(`预订「${candidate.title}」已入账，建议跳过`);
    lines.push({
      ...line,
      review: warnings.filter(Boolean).join(' · '),
      outside: dates.length > 0 && (date < dates[0] || date > dates[dates.length - 1]),
      candidate: candidate && !recorded.has(candidate.id) ? candidate.title : undefined,
    });
  }
  return { lines, skipped, bookings: booked.filter(b => !recorded.has(b.id)), hasDates: dates.length > 0 };
}
