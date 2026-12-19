import { fake } from './fakeServer.mjs';

export async function saveExpenseChange(tripRecord, workspaceId, change) {
  fake.lastExpense = { workspaceId, change };
  void tripRecord;
  return fake.expenseResult;
}
