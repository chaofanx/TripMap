import type { TripPlan } from '../types/trip';

export type Versions = Record<string, number>;

function planSnapshot(trip: TripPlan) {
  return JSON.stringify({ ...trip, expenses: undefined });
}

// Keep the acknowledged version separate from the user's live edits and exports.
export class TripSync {
  private saved = new Map<string, { snapshot: string; version: number; expenses: TripPlan['expenses'] }>();
  queue = Promise.resolve();
  conflict = false;

  constructor(trips: TripPlan[], versions: Versions) {
    this.accept(trips, versions);
  }

  changes(trips: TripPlan[]) {
    const remaining = new Map(this.saved);
    const changes = trips.flatMap((trip, sortOrder) => {
      const base = remaining.get(trip.id);
      remaining.delete(trip.id);
      if (base?.snapshot === planSnapshot(trip)) return [];
      return [{
        trip: base ? { ...trip, expenses: base.expenses } : trip,
        version: base ? base.version : null,
        sortOrder,
      }];
    });
    const removed = Array.from(remaining, ([id, { version }]) => ({ id, version }));
    return changes.length || removed.length ? { changes, removed } : null;
  }

  accept(trips: TripPlan[], versions: Versions) {
    for (const trip of trips) {
      const version = versions[trip.id];
      if (!Number.isSafeInteger(version)) throw new Error('缺少行程版本，请重新载入');
      this.saved.set(trip.id, { snapshot: planSnapshot(trip), version, expenses: trip.expenses });
    }
  }

  remove(id: string) {
    this.saved.delete(id);
  }

  acceptExpense(trip: TripPlan, previousVersion: number, version: number) {
    const base = this.saved.get(trip.id);
    // An expense can merge into a remote itinerary we have never loaded.
    // Never grant that itinerary's version to our older local plan.
    if (!base || base.version !== previousVersion || !Number.isSafeInteger(version)) return false;
    base.version = version;
    base.expenses = trip.expenses;
    return true;
  }

  has(id: string) {
    return this.saved.has(id);
  }
}
