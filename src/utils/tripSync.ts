import type { TripPlan } from '../types/trip';

export type Versions = Record<string, number>;

type SharedFields = Pick<TripPlan, 'expenses' | 'placeVotes' | 'stopArrivals' | 'checklists'>;

function sharedFields({ expenses, placeVotes, stopArrivals, checklists }: SharedFields): SharedFields {
  return { expenses, placeVotes, stopArrivals, checklists };
}

export function mergeSharedFields(local: TripPlan, remote: SharedFields) {
  const { checklists, ...shared } = sharedFields(remote);
  const next = { ...local, ...shared };
  if (local.checklists && checklists) {
    const groups = new Map(checklists.map(group => [group.id, group]));
    next.checklists = local.checklists.map(group => {
      const saved = groups.get(group.id);
      if (!saved) return group;
      const done = new Map(saved.items.map(item => [item.id, item.done]));
      return { ...group, items: group.items.map(item => ({ ...item, done: done.get(item.id) ?? item.done })) };
    });
  }
  if (!remote.placeVotes) delete next.placeVotes;
  if (!remote.stopArrivals) delete next.stopArrivals;
  return next;
}

function planSnapshot(trip: TripPlan) {
  // Independent writes also advance updatedAt. PostgreSQL JSONB can reorder object keys.
  const { updatedAt: _updated, expenses: _expenses, placeVotes: _votes, stopArrivals: _arrivals, ...plan } = trip;
  // Checklist structure and text are plan edits. Check marks are atomic writes.
  plan.checklists = trip.checklists?.map(group => ({
    ...group, items: group.items.map(item => ({ ...item, done: false })),
  }));
  return JSON.stringify(plan, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
}

// Keep the acknowledged version separate from the user's live edits and exports.
export class TripSync {
  private saved = new Map<string, { snapshot: string; version: number; shared: SharedFields }>();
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
        trip: base ? mergeSharedFields(trip, base.shared) : trip,
        version: base ? base.version : null,
        sortOrder,
      }];
    });
    const removed = Array.from(remaining, ([id, { version }]) => ({ id, version }));
    return changes.length || removed.length ? { changes, removed } : null;
  }

  // After a 409, only advance versions for edits whose saved route is still
  // identical. Never accept a newer deletion version without confirmation.
  reconcileExpenses(local: TripPlan[], cloud: TripPlan[], versions: Versions) {
    const delta = this.changes(local);
    if (!delta || delta.removed.some(r => versions[r.id] !== r.version)) return null;
    const byId = new Map(cloud.map(t => [t.id, t]));
    const refreshed = new Map<string, TripPlan>();
    for (const { trip, version } of delta.changes) {
      const remote = byId.get(trip.id);
      if (version === null) {
        if (remote) return null;
        continue;
      }
      if (!remote || !Number.isSafeInteger(versions[trip.id])) return null;
      if (version === versions[trip.id]) continue;
      const snapshot = planSnapshot(remote);
      if (snapshot !== this.saved.get(trip.id)?.snapshot && snapshot !== planSnapshot(trip)) return null;
      refreshed.set(trip.id, remote);
    }
    if (!refreshed.size) return null;
    this.accept([...refreshed.values()], versions);
    return refreshed;
  }

  // Explicit local override is scoped to pending edits. Other trips, including
  // remote creations and deletions, must follow the latest cloud snapshot.
  reapply(local: TripPlan[], cloud: TripPlan[]) {
    const delta = this.changes(local);
    if (!delta) return cloud;
    const removed = new Set(delta.removed.map(r => r.id));
    const pending = new Map(delta.changes.map(c => [c.trip.id, c.trip]));
    const merged = cloud.filter(t => !removed.has(t.id)).map(remote => {
      const draft = pending.get(remote.id);
      pending.delete(remote.id);
      return draft ? mergeSharedFields(draft, remote) : remote;
    });
    return [...pending.values(), ...merged];
  }

  accept(trips: TripPlan[], versions: Versions) {
    for (const trip of trips) {
      const version = versions[trip.id];
      if (!Number.isSafeInteger(version)) throw new Error('缺少行程版本，请重新载入');
      this.saved.set(trip.id, { snapshot: planSnapshot(trip), version, shared: sharedFields(trip) });
    }
  }

  remove(id: string) {
    this.saved.delete(id);
  }

  acceptExpense(trip: TripPlan, previousVersion: number, version: number) {
    return this.acceptMicroChange(trip, previousVersion, version);
  }

  acceptMicroChange(trip: TripPlan, previousVersion: number, version: number) {
    const base = this.saved.get(trip.id);
    // A change can merge into a remote itinerary we have never loaded.
    // Never grant that itinerary's version to our older local plan.
    if (!base || !Number.isSafeInteger(version) || version < base.version) return false;
    if (base.version !== previousVersion && planSnapshot(trip) !== base.snapshot) return false;
    base.version = version;
    base.shared = sharedFields(trip);
    return true;
  }

  versions(): Versions {
    return Object.fromEntries(Array.from(this.saved, ([id, entry]) => [id, entry.version]));
  }

  matches(versions: Versions) {
    return this.saved.size === Object.keys(versions).length &&
      Object.entries(versions).every(([id, version]) => this.saved.get(id)?.version === version);
  }

  has(id: string) {
    return this.saved.has(id);
  }
}
