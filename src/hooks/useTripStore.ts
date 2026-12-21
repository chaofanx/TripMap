import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AmapConfig, TripPlan, TripRole } from '../types/trip';
import { normalizeAlternatives } from '../utils/alternatives';
import { mergeSharedFields, TripSync } from '../utils/tripSync';
import { loadInitialState, persistTripsState } from '../services/mapService';
import type { AuthUser } from '../services/authService';

const EMPTY_CONFIG: AmapConfig = {
  amapWebServiceKey: '',
  amapJsKey: '',
  amapSecurityCode: '',
};

interface UseTripStoreOptions {
  currentUser: AuthUser | null;
  routeTripId: string | null;
  busyEditing: boolean;
  onCloudInstalled?: () => void;
  onWorkspaceLoaded?: () => void;
  onAuthRequired?: () => void;
}

export function useTripStore({
  currentUser,
  routeTripId,
  busyEditing,
  onCloudInstalled,
  onWorkspaceLoaded,
  onAuthRequired,
}: UseTripStoreOptions) {
  const [trips, setTrips] = useState<TripPlan[]>([]);
  const [tripRoles, setTripRoles] = useState<Record<string, TripRole>>({});
  const [sharedTripIds, setSharedTripIds] = useState<Set<string>>(() => new Set());
  const [activeTripId, setActiveTripId] = useState<string>('');
  const [config, setConfig] = useState<AmapConfig>(EMPTY_CONFIG);
  const [hydrated, setHydrated] = useState(false);
  const [dbLoadError, setDbLoadError] = useState<string | null>(null);
  const [dbSaveError, setDbSaveError] = useState<string | null>(null);
  const [savingDb, setSavingDb] = useState(false);
  const [resolving, setResolving] = useState(false);

  const syncRef = useRef(new TripSync([], {}));
  const latestTrips = useRef(trips);
  const editing = useRef(busyEditing);
  useLayoutEffect(() => { latestTrips.current = trips; }, [trips]);
  useLayoutEffect(() => { editing.current = busyEditing; }, [busyEditing]);

  const loadWorkspaceState = useCallback(async () => {
    setHydrated(false);
    setDbLoadError(null);
    const res = await loadInitialState();
    if (res.authRequired) {
      onAuthRequired?.();
      setHydrated(false);
      return;
    }
    if (!res.ok) {
      setDbLoadError(res.error || '读取数据库失败，请检查数据库连接配置');
      setHydrated(false);
      return;
    }
    setConfig(res.config);
    const loadedTrips =
      res.savedTrips && Array.isArray(res.savedTrips.trips)
        ? res.savedTrips.trips
        : [];
    const initActiveId =
      res.savedTrips?.activeTripId || loadedTrips[0]?.id || '';
    const normalized = loadedTrips.map(normalizeAlternatives);
    try {
      syncRef.current = new TripSync(normalized, res.savedTrips?.versions || {});
    } catch {
      setDbLoadError('行程版本缺失，请更新服务并重新加载。');
      return;
    }
    onWorkspaceLoaded?.();
    setTrips(normalized);
    setTripRoles(res.savedTrips?.roles || {});
    setSharedTripIds(new Set(res.savedTrips?.sharedTripIds || []));
    setActiveTripId(initActiveId);
    setDbSaveError(null);
    setHydrated(true);
  }, [onAuthRequired, onWorkspaceLoaded]);

  const readCloud = useCallback(async () => {
    if (!currentUser) throw new Error('请先登录。');
    const res = await loadInitialState(currentUser.id);
    if (!res.ok) throw new Error(res.error || '读取云端行程失败，请重试。');
    const trips = (res.savedTrips?.trips || []).map(normalizeAlternatives);
    const versions = res.savedTrips?.versions || {};
    const roles = res.savedTrips?.roles || {};
    return { trips, versions, roles, sync: new TripSync(trips, versions) };
  }, [currentUser]);

  const flushPersistToDb = useCallback((list: TripPlan[], activeId: string) => {
    const sync = syncRef.current;
    if (sync.conflict) return sync.queue;
    sync.queue = sync.queue.then(async () => {
      if (sync !== syncRef.current || sync.conflict) return;
      try {
        for (let attempt = 0; ; attempt++) {
          const delta = sync.changes(list);
          if (!delta) {
            setDbSaveError(null);
            return;
          }
          setSavingDb(true);
          const res = await persistTripsState({ ...delta, activeTripId: activeId });
          if (sync !== syncRef.current) return;
          if (res.conflict && attempt < 2) {
            const cloud = await readCloud();
            if (sync !== syncRef.current) return;
            const refreshed = sync.reconcileExpenses(list, cloud.trips, cloud.versions);
            if (refreshed) {
              // Keep edits made while the original request was in flight.
              setTrips(current => current.map(t => {
                const remote = refreshed.get(t.id);
                return remote ? mergeSharedFields(t, remote) : t;
              }));
              continue;
            }
          }
          if (!res.ok || !res.versions) {
            sync.conflict = Boolean(res.conflict);
            setDbSaveError(res.error || '保存失败');
            return;
          }
          sync.accept(delta.changes.map(c => c.trip), res.versions);
          for (const item of delta.removed) sync.remove(item.id);
          setDbSaveError(null);
          return;
        }
      } finally {
        setSavingDb(false);
      }
    }).catch(() => setDbSaveError('无法确认行程版本，请重试。'));
    return sync.queue;
  }, [readCloud]);

  // Recompute against the last acknowledged versions when the queue drains.
  useEffect(() => {
    if (!hydrated) return;
    const sync = syncRef.current;
    const timer = setTimeout(() => {
      if (syncRef.current === sync) void flushPersistToDb(trips, activeTripId);
    }, 400);
    const warn = (event: BeforeUnloadEvent) => {
      if (syncRef.current.changes(trips)) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeunload', warn);
    };
  }, [trips, activeTripId, hydrated, flushPersistToDb]);

  const installCloud = useCallback((sync: TripSync, list: TripPlan[], roles?: Record<string, TripRole>) => {
    syncRef.current = sync;
    setTrips(list);
    if (roles) setTripRoles(roles);
    setActiveTripId(id => list.some(t => t.id === id) ? id : list[0]?.id || '');
    setDbSaveError(null);
    onCloudInstalled?.();
  }, [onCloudInstalled]);

  // Pull remote changes when the page becomes active and idle.
  useEffect(() => {
    if (!hydrated || savingDb || resolving || busyEditing) return;
    const sync = syncRef.current;
    let cancelled = false;
    let fetching = false;
    const idle = () => !cancelled && !editing.current && sync === syncRef.current && !sync.conflict &&
      latestTrips.current === trips && !sync.changes(trips) && !document.querySelector('[data-trip-draft]');
    const refresh = async () => {
      if (fetching || document.hidden || !idle()) return;
      fetching = true;
      try {
        const queue = sync.queue;
        await queue;
        if (!idle() || queue !== sync.queue) return;
        const cloud = await readCloud();
        if (idle() && queue === sync.queue && !sync.matches(cloud.versions)) {
          installCloud(cloud.sync, cloud.trips, cloud.roles);
        }
      } catch {
        // Keep the current screen on transient errors. Writes still compare versions.
      } finally {
        fetching = false;
      }
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [hydrated, savingDb, resolving, busyEditing, trips, readCloud, installCloud]);

  const resolveConflict = async (useLocal: boolean) => {
    const sync = syncRef.current;
    if (resolving || !sync.conflict) return;
    setResolving(true);
    try {
      const queue = sync.queue;
      await queue;
      const cloud = await readCloud();
      const isCurrent = () => !editing.current && syncRef.current === sync &&
        sync.conflict && queue === sync.queue && latestTrips.current === trips;
      if (!isCurrent()) {
        setDbSaveError('处理期间本机内容有变化，请重新核对。');
        return;
      }
      if (!useLocal) {
        installCloud(cloud.sync, cloud.trips, cloud.roles);
        return;
      }
      const list = sync.reapply(trips, cloud.trips);
      const delta = cloud.sync.changes(list);
      if (delta) {
        const affected = delta.changes.map(c => c.trip.name);
        const deleted = delta.removed.map(r => cloud.trips.find(t => t.id === r.id)?.name);
        const message = [
          affected.length ? `将写入或恢复「${affected.join('」、「')}」。已有行程保留云端账目。` : '',
          deleted.length ? `将删除「${deleted.join('」、「')}」及全部账目。` : '',
          '确定按以上内容覆盖云端版本？',
        ].filter(Boolean).join('\n');
        // The confirmation stays open while other tabs or local edits may change the data.
        return {
          message,
          apply: async () => {
            if (!isCurrent()) {
              setDbSaveError('确认期间本机内容有变化，请重新核对。');
              return;
            }
            installCloud(cloud.sync, list, cloud.roles);
            await flushPersistToDb(list, activeTripId);
          },
        };
      }
      installCloud(cloud.sync, list, cloud.roles);
    } catch (error) {
      setDbSaveError(error instanceof Error ? error.message : '读取云端失败，请重试。');
    } finally {
      setResolving(false);
    }
  };

  const updateActiveTrip = useCallback(
    (updater: (prev: TripPlan) => TripPlan) => {
      setTrips((prevTrips) =>
        prevTrips.map((t) =>
          t.id === (routeTripId || activeTripId) ? { ...normalizeAlternatives(updater(t)), updatedAt: Date.now() } : t
        )
      );
    },
    [activeTripId, routeTripId]
  );

  const applyRemoteTripUpdate = useCallback((trip: TripPlan, version: number) => {
    const normalized = normalizeAlternatives(trip);
    syncRef.current.accept([normalized], { [normalized.id]: version });
    setTrips((prev) =>
      prev.some((t) => t.id === normalized.id)
        ? prev.map((t) => (t.id === normalized.id ? normalized : t))
        : [normalized, ...prev]
    );
    setDbSaveError(null);
  }, []);

  const removeSharedTripLocally = useCallback((tripId: string) => {
    syncRef.current.remove(tripId);
    setTrips((prev) => {
      const next = prev.filter((t) => t.id !== tripId);
      setActiveTripId((cur) => (cur === tripId ? next[0]?.id || '' : cur));
      return next;
    });
    setTripRoles((prev) => {
      const next = { ...prev };
      delete next[tripId];
      return next;
    });
  }, []);

  const setTripShareActive = useCallback((tripId: string, active: boolean) => {
    setSharedTripIds((prev) => {
      const has = prev.has(tripId);
      if (has === active) return prev;
      const next = new Set(prev);
      if (active) next.add(tripId);
      else next.delete(tripId);
      return next;
    });
  }, []);

  const resetSync = useCallback(() => {
    syncRef.current = new TripSync([], {});
    setTripRoles({});
    setSharedTripIds(new Set());
  }, []);

  return {
    trips,
    setTrips,
    tripRoles,
    setTripRoles,
    sharedTripIds,
    setTripShareActive,
    activeTripId,
    setActiveTripId,
    config,
    setConfig,
    hydrated,
    setHydrated,
    dbLoadError,
    setDbLoadError,
    dbSaveError,
    setDbSaveError,
    savingDb,
    resolving,
    syncRef,
    loadWorkspaceState,
    flushPersistToDb,
    resolveConflict,
    updateActiveTrip,
    applyRemoteTripUpdate,
    removeSharedTripLocally,
    resetSync,
  };
}
