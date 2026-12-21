import type { MicroChange } from '../../server/schemas';
import type { AppStatePayload, TripExpense, TripPlan, TripRole } from '../types/trip';
import { beijingTime } from './nextStop.ts';

export interface WorkspaceSnapshot extends AppStatePayload {
  versions: Record<string, number>;
  roles: Record<string, TripRole>;
  sharedTripIds: string[];
  savedAt: number;
}

export type PendingOfflineOp = { id: string; createdAt: number } & (
  | { kind: 'micro'; change: MicroChange }
  | { kind: 'expense'; tripId: string; previous: TripExpense | null; expense: TripExpense | null }
);

type Value = WorkspaceSnapshot | PendingOfflineOp[];
type Store = <T extends Value>(key: string, update?: (value?: T) => T) => Promise<T | undefined>;

let database: Promise<IDBDatabase> | undefined;
const indexedStore: Store = async <T extends Value>(key: string, update?: (value?: T) => T) => {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tripmap-vault', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspaces');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const db = await database;
  // Read and update in one transaction so a replay cannot erase a concurrent append.
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction('workspaces', update ? 'readwrite' : 'readonly');
    const store = tx.objectStore('workspaces');
    const read = store.get(key);
    let value: T | undefined;
    read.onsuccess = () => {
      value = read.result;
      if (update) {
        value = update(value);
        store.put(value, key);
      }
    };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error);
  });
};

export function createOfflineVault(store: Store) {
  const listOfflineOps = async (userId: string) => await store<PendingOfflineOp[]>(`queue:${userId}`) ?? [];
  return {
    saveWorkspaceSnapshot(userId: string, snapshot: WorkspaceSnapshot) {
      return store<WorkspaceSnapshot>(`snapshot:${userId}`, () => snapshot);
    },
    loadWorkspaceSnapshot(userId: string) {
      return store<WorkspaceSnapshot>(`snapshot:${userId}`);
    },
    enqueueOfflineOp(userId: string, op: PendingOfflineOp) {
      return store<PendingOfflineOp[]>(`queue:${userId}`, (queue = []) => [...queue, op]);
    },
    listOfflineOps,
    async replayOfflineQueue(userId: string, executor: (op: PendingOfflineOp) => Promise<'ok' | 'offline'>) {
      const replay = async () => {
        for (const op of await listOfflineOps(userId)) {
          if (await executor(op) === 'offline') return 'offline' as const;
          await store<PendingOfflineOp[]>(`queue:${userId}`, (queue = []) => queue.filter(item => item.id !== op.id));
        }
        return 'ok' as const;
      };
      return globalThis.navigator?.locks
        ? navigator.locks.request(`tripmap-replay:${userId}`, replay)
        : replay();
    },
  };
}

export const {
  saveWorkspaceSnapshot, loadWorkspaceSnapshot, enqueueOfflineOp, listOfflineOps, replayOfflineQueue,
} = createOfflineVault(indexedStore);

export function applyMicroChange(trip: TripPlan, change: MicroChange, userId: string): TripPlan {
  if (trip.id !== change.tripId) return trip;
  if (change.kind === 'stop_arrival') {
    const stopArrivals = { ...trip.stopArrivals };
    if (change.arrivedAt === null) delete stopArrivals[change.stopId];
    else stopArrivals[change.stopId] = change.arrivedAt;
    return { ...trip, stopArrivals };
  }
  if (change.kind === 'checklist_toggle') {
    const checklists = trip.checklists?.map(group => group.id !== change.groupId ? group : {
      ...group, items: group.items.map(item => item.id === change.itemId ? { ...item, done: change.done } : item),
    });
    return { ...trip, checklists };
  }
  const voters = new Set(trip.placeVotes?.[change.placeId] ?? []);
  if (change.wanted) voters.add(userId);
  else voters.delete(userId);
  return { ...trip, placeVotes: { ...trip.placeVotes, [change.placeId]: [...voters] } };
}

export function applyOfflineOp(trip: TripPlan, op: PendingOfflineOp, userId: string): TripPlan {
  if (op.kind === 'micro') return applyMicroChange(trip, op.change, userId);
  if (op.tripId !== trip.id) return trip;
  const expenses = [...(trip.expenses ?? [])];
  const index = expenses.findIndex(item => item.id === (op.previous?.id ?? op.expense?.id));
  if (op.expense) {
    if (index < 0) expenses.unshift(op.expense);
    else expenses[index] = op.expense;
  } else if (index >= 0) expenses.splice(index, 1);
  return { ...trip, expenses };
}

export function collectTripVoucherUrls(trip: TripPlan): string[] {
  const urls = [...(trip.bookings ?? []), ...trip.places].flatMap(item => item.images ?? []);
  return [...new Set(urls.filter(url => /^\/uploads\/[\w.-]+$/.test(url) && !url.endsWith('/..') && !url.endsWith('/.')))];
}

export async function prewarmTripVouchers(trip: TripPlan, today = beijingTime(Date.now()).today) {
  const start = trip.days[0]?.date || trip.startDate;
  const end = trip.days.at(-1)?.date || start;
  if (!(Date.parse(start) - Date.parse(today) <= 7 * 86400000 && today <= end)) return;
  await Promise.allSettled(collectTripVoucherUrls(trip).map(url => fetch(url)));
}
