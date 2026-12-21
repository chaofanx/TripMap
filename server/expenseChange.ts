import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient } from './generated/prisma/client';
import type { ExpenseChange } from './schemas';

// Each client only sends a single change. Merge into the latest trip without replacing the workspace.
export async function saveExpenseChange(
  records: PrismaClient['tripRecord'], workspaceId: string, { tripId, previous, expense }: ExpenseChange
) {
  const row = await records.findFirst({
    where: {
      id: tripId,
      OR: [
        { workspaceId },
        { members: { some: { userId: workspaceId } } },
      ],
    },
    select: { data: true, updatedAt: true, workspaceId: true },
  });
  const trip = row?.data;
  if (!row || !trip || typeof trip !== 'object' || Array.isArray(trip)) return null;
  const expenses = trip.expenses ?? [];
  if (!Array.isArray(expenses)) return null;
  const id = previous?.id ?? expense?.id;
  const index = expenses.findIndex(item =>
    item && typeof item === 'object' && !Array.isArray(item) && item.id === id);
  const current = expenses[index] ?? null;
  // A lost response can lead to a retry after the first write succeeded.
  const previousVersion = Number(row.updatedAt);
  if (isDeepStrictEqual(current, expense)) return { trip, previousVersion, version: previousVersion };
  if (!isDeepStrictEqual(current, previous)) return null;
  const next = [...expenses];
  if (!expense) next.splice(index, 1);
  else if (index < 0) next.unshift(expense);
  else next[index] = expense;
  if (next.length > 10000) return null;
  const data = { ...trip, expenses: next, updatedAt: Date.now() };
  const version = Math.max(Date.now(), previousVersion + 1);
  const ownerWorkspaceId = row.workspaceId ?? workspaceId;
  const result = await records.updateMany({
    where: { id: tripId, workspaceId: ownerWorkspaceId, updatedAt: row.updatedAt },
    data: { data, updatedAt: new Date(version) },
  });
  return result.count === 1 ? { trip: data, previousVersion, version } : null;
}
