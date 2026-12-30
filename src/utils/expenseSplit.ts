import { unit } from '../types/currency.ts';
import type {
  ExpenseSplitEntry,
  TripExpense,
  TripPlan,
  TripSettlement,
  TripTraveler,
} from '../types/trip';

export const TRAVELER_PALETTE = [
  '#1977DA', // mist blue
  '#D97757', // terracotta
  '#2F8F83', // jade teal
  '#8B6BB8', // soft iris
  '#C9963B', // warm ochre
  '#C85A7C', // muted rose
  '#3B82A6', // slate ocean
  '#5A8F5A', // sage green
];

export function pickTravelerColor(index: number): string {
  return TRAVELER_PALETTE[index % TRAVELER_PALETTE.length];
}

export function toCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Split an amount equally across participants using integer cents.
 * Any remainder cents (+0.01) are distributed to the first N participants
 * so the sum always matches `amount` exactly.
 */
export function splitAmountEqually(
  amount: number,
  travelerIds: string[]
): ExpenseSplitEntry[] {
  const uniqueIds = Array.from(new Set(travelerIds.filter(Boolean)));
  if (uniqueIds.length === 0) return [];
  const totalCents = Math.max(0, toCents(amount));
  const base = Math.floor(totalCents / uniqueIds.length);
  const remainder = totalCents - base * uniqueIds.length;
  return uniqueIds.map((travelerId, idx) => ({
    travelerId,
    amount: fromCents(base + (idx < remainder ? 1 : 0)),
  }));
}

/**
 * Split an amount by positive share weights using the largest-remainder method
 * in integer cents so the sum always equals `amount`.
 */
export function splitAmountByShares(
  amount: number,
  entries: Array<{ travelerId: string; share: number }>
): ExpenseSplitEntry[] {
  const valid = entries.filter(
    (e) => Boolean(e.travelerId) && Number.isFinite(e.share) && e.share > 0
  );
  if (valid.length === 0) return [];

  const totalCents = Math.max(0, toCents(amount));
  const totalShares = valid.reduce((sum, e) => sum + e.share, 0);
  if (totalShares <= 0) {
    return splitAmountEqually(
      amount,
      valid.map((v) => v.travelerId)
    );
  }

  const raw = valid.map((e, index) => {
    const exact = (totalCents * e.share) / totalShares;
    const floored = Math.floor(exact);
    return {
      travelerId: e.travelerId,
      share: e.share,
      cents: floored,
      frac: exact - floored,
      index,
    };
  });

  let remaining = totalCents - raw.reduce((sum, r) => sum + r.cents, 0);
  const byFrac = [...raw].sort((a, b) => {
    if (b.frac !== a.frac) return b.frac - a.frac;
    return a.index - b.index;
  });
  for (let i = 0; i < remaining && i < byFrac.length; i++) {
    byFrac[i].cents += 1;
  }

  return raw.map((r) => ({
    travelerId: r.travelerId,
    share: r.share,
    amount: fromCents(r.cents),
  }));
}

export function createDefaultTravelers(
  count: number,
  currentUser?: { id?: string; displayName?: string } | null
): TripTraveler[] {
  const safeCount = Math.max(1, Math.min(20, Math.round(count || 2)));
  const list: TripTraveler[] = [];
  for (let i = 0; i < safeCount; i++) {
    const isMe = i === 0 && Boolean(currentUser?.displayName);
    list.push({
      id: `trv_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
      name: isMe ? currentUser!.displayName! : i === 0 ? '我' : `同行人 ${i + 1}`,
      color: pickTravelerColor(i),
      userId: isMe ? currentUser?.id : undefined,
    });
  }
  return list;
}

export function resolveExpenseSplits(
  expense: TripExpense,
  travelers: TripTraveler[]
): ExpenseSplitEntry[] {
  if (expense.splits && expense.splits.length > 0) {
    return expense.splits
      .filter((s) => Boolean(s.travelerId) && Number.isFinite(s.amount) && s.amount >= 0)
      .map((s) => ({
        travelerId: s.travelerId,
        amount: fromCents(toCents(s.amount)),
        ...(typeof s.share === 'number' ? { share: s.share } : {}),
      }));
  }
  if (expense.splitMode === 'personal' && expense.paidBy) {
    return [{ travelerId: expense.paidBy, amount: fromCents(toCents(expense.amount)) }];
  }
  if (travelers.length === 0) return [];
  return splitAmountEqually(
    expense.amount,
    travelers.map((t) => t.id)
  );
}

export interface TravelerBalance {
  traveler: TripTraveler;
  /** Total amount actually paid by this traveler across assigned expenses */
  paid: number;
  /** Total amount consumed / owed by this traveler across assigned expenses */
  consumed: number;
  /** Total amount already transferred out in recorded settlements */
  settledOut: number;
  /** Total amount already received in recorded settlements */
  settledIn: number;
  /** Raw balance before settlements: paid - consumed */
  rawNet: number;
  /** Remaining net balance after recorded settlements: >0 means should receive, <0 means owes */
  net: number;
  /** Internal integer cents for exact settlement calculation */
  netCents: number;
  /** Count of expenses paid by this traveler */
  paidCount: number;
}

export interface SuggestedTransfer {
  fromId: string;
  toId: string;
  amount: number;
}

export interface SmartSplitSummary {
  balances: TravelerBalance[];
  transfers: SuggestedTransfer[];
  assignedCount: number;
  assignedTotal: number;
  unassignedCount: number;
  unassignedTotal: number;
  settledTotal: number;
}

export function computeSmartSplit(
  travelers: TripTraveler[],
  expenses: TripExpense[],
  settlements: TripSettlement[] = []
): SmartSplitSummary {
  const travelerMap = new Map<string, TripTraveler>();
  for (const t of travelers) {
    travelerMap.set(t.id, t);
  }

  // Keep any archived/removed traveler referenced in existing expenses or settlements
  // so numbers always balance instead of silently dropping money.
  const ensureTraveler = (id: string) => {
    if (!id || travelerMap.has(id)) return;
    travelerMap.set(id, {
      id,
      name: '已移除成员',
      color: '#94A3B8',
    });
  };

  const paidCents = new Map<string, number>();
  const paidCount = new Map<string, number>();
  const consumedCents = new Map<string, number>();
  const settledOutCents = new Map<string, number>();
  const settledInCents = new Map<string, number>();

  let assignedCount = 0;
  let assignedTotalCents = 0;
  let unassignedCount = 0;
  let unassignedTotalCents = 0;
  let settledTotalCents = 0;

  for (const exp of expenses) {
    const amountCents = Math.max(0, toCents(Number(exp.amount) || 0));
    if (!exp.paidBy) {
      unassignedCount += 1;
      unassignedTotalCents += amountCents;
      continue;
    }

    ensureTraveler(exp.paidBy);
    assignedCount += 1;
    assignedTotalCents += amountCents;

    paidCents.set(exp.paidBy, (paidCents.get(exp.paidBy) || 0) + amountCents);
    paidCount.set(exp.paidBy, (paidCount.get(exp.paidBy) || 0) + 1);

    const splits = resolveExpenseSplits(exp, Array.from(travelerMap.values()));
    if (splits.length === 0) {
      consumedCents.set(
        exp.paidBy,
        (consumedCents.get(exp.paidBy) || 0) + amountCents
      );
      continue;
    }

    for (const sp of splits) {
      ensureTraveler(sp.travelerId);
      const spCents = Math.max(0, toCents(sp.amount));
      consumedCents.set(
        sp.travelerId,
        (consumedCents.get(sp.travelerId) || 0) + spCents
      );
    }
  }

  for (const st of settlements) {
    const stCents = Math.max(0, toCents(Number(st.amount) || 0));
    if (!st.fromId || !st.toId || st.fromId === st.toId || stCents <= 0) continue;
    ensureTraveler(st.fromId);
    ensureTraveler(st.toId);
    settledTotalCents += stCents;
    settledOutCents.set(
      st.fromId,
      (settledOutCents.get(st.fromId) || 0) + stCents
    );
    settledInCents.set(st.toId, (settledInCents.get(st.toId) || 0) + stCents);
  }

  const orderedTravelers = Array.from(travelerMap.values());
  const balances: TravelerBalance[] = orderedTravelers.map((traveler) => {
    const p = paidCents.get(traveler.id) || 0;
    const c = consumedCents.get(traveler.id) || 0;
    const out = settledOutCents.get(traveler.id) || 0;
    const inn = settledInCents.get(traveler.id) || 0;
    const rawNetCents = p - c;
    const netCents = rawNetCents + out - inn;
    return {
      traveler,
      paid: fromCents(p),
      consumed: fromCents(c),
      settledOut: fromCents(out),
      settledIn: fromCents(inn),
      rawNet: fromCents(rawNetCents),
      net: fromCents(netCents),
      netCents,
      paidCount: paidCount.get(traveler.id) || 0,
    };
  });

  const transfers = computeMinimalTransfers(balances);

  return {
    balances,
    transfers,
    assignedCount,
    assignedTotal: fromCents(assignedTotalCents),
    unassignedCount,
    unassignedTotal: fromCents(unassignedTotalCents),
    settledTotal: fromCents(settledTotalCents),
  };
}

/**
 * Greedy settlement: pair the largest debtor and creditor to reduce transfer
 * operations. This does not guarantee the global minimum number of transfers.
 */
export function computeMinimalTransfers(
  balances: Pick<TravelerBalance, 'traveler' | 'netCents'>[]
): SuggestedTransfer[] {
  const creditors = balances
    .filter((b) => b.netCents >= 1)
    .map((b) => ({ id: b.traveler.id, cents: b.netCents }));
  const debtors = balances
    .filter((b) => b.netCents <= -1)
    .map((b) => ({ id: b.traveler.id, cents: -b.netCents }));

  const transfers: SuggestedTransfer[] = [];

  while (creditors.length > 0 && debtors.length > 0) {
    creditors.sort((a, b) => b.cents - a.cents);
    debtors.sort((a, b) => b.cents - a.cents);

    const creditor = creditors[0];
    const debtor = debtors[0];
    const amountCents = Math.min(creditor.cents, debtor.cents);
    if (amountCents >= 1) {
      transfers.push({
        fromId: debtor.id,
        toId: creditor.id,
        amount: fromCents(amountCents),
      });
    }

    creditor.cents -= amountCents;
    debtor.cents -= amountCents;
    if (creditor.cents < 1) creditors.shift();
    if (debtor.cents < 1) debtors.shift();
  }

  return transfers.sort((a, b) => b.amount - a.amount);
}

export function formatSettlementShareText(
  trip: Pick<TripPlan, 'name' | 'exchange'>,
  summary: SmartSplitSummary
): string {
  const prefix = unit(trip.exchange?.currency);
  const nameById = Object.fromEntries(
    summary.balances.map((b) => [b.traveler.id, b.traveler.name])
  );
  const lines: string[] = [
    `【${trip.name || '旅行行程'} · 智能分账结算单】`,
    `参与分账支出：${prefix}${summary.assignedTotal.toFixed(2)}（共 ${summary.assignedCount} 笔）`,
  ];

  if (summary.balances.length > 0) {
    lines.push('', '成员收支汇总：');
    summary.balances.forEach((b) => {
      const netStr =
        b.net > 0
          ? `应收 ${prefix}${b.net.toFixed(2)}`
          : b.net < 0
          ? `应付 ${prefix}${Math.abs(b.net).toFixed(2)}`
          : '已结平';
      lines.push(
        `- ${b.traveler.name}：实付 ${prefix}${b.paid.toFixed(2)} / 消费 ${prefix}${b.consumed.toFixed(2)}（${netStr}）`
      );
    });
  }

  if (summary.transfers.length > 0) {
    lines.push('', '最少转账结清方案：');
    summary.transfers.forEach((t, idx) => {
      lines.push(
        `${idx + 1}. ${nameById[t.fromId] || '未知'} → ${nameById[t.toId] || '未知'}：${prefix}${t.amount.toFixed(2)}`
      );
    });
  } else {
    lines.push('', '所有成员账目均已结清，无需转账！');
  }

  if (summary.unassignedCount > 0) {
    lines.push(
      '',
      `注：另有 ${summary.unassignedCount} 笔未指定付款人的账单（${prefix}${summary.unassignedTotal.toFixed(2)}）未计入分账。`
    );
  }

  return lines.join('\n');
}
