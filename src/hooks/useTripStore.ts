import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AmapConfig, TripPlan, TripRole } from '../types/trip';
import { normalizeAlternatives } from '../utils/alternatives';
import { mergeSharedFields, TripSync } from '../utils/tripSync';
import { loadInitialState, persistTripsState } from '../services/mapService';
import type { AuthUser } from '../services/authService';
import { OfflineError } from '../services/http';
import { persistMicroChange } from '../services/microChangeService';
import { persistExpense } from '../services/expenseService';
import {
  applyOfflineOp, enqueueOfflineOp, listOfflineOps, loadWorkspaceSnapshot,
  type PendingOfflineOp, replayOfflineQueue, saveWorkspaceSnapshot,
} from '../utils/offlineVault';

function persistOperation(op: PendingOfflineOp) {
  return op.kind === 'micro'
    ? persistMicroChange(op.change)
    : persistExpense(op.tripId, op.previous, op.expense);
}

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

  const [offlineMode, setOfflineMode] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const offline = useRef(false);
  const markOffline = useCallback((value: boolean) => {
    offline.current = value;
    setOfflineMode(value);
  }, []);
  const syncRef = useRef(new TripSync([], {}));
  const latestTrips = useRef(trips);
  const editing = useRef(busyEditing);
  useLayoutEffect(() => { latestTrips.current = trips; }, [trips]);
  useLayoutEffect(() => { editing.current = busyEditing; }, [busyEditing]);

  const loadWorkspaceState = useCallback(async (userId: string, disconnected = false) => {
    setHydrated(false);
    setDbLoadError(null);
    const res = disconnected ? null : await loadInitialState(userId);
    if (res?.authRequired) {
      onAuthRequired?.();
      return;
    }
    const snapshot = disconnected || res?.offline
      ? await loadWorkspaceSnapshot(userId).catch(() => undefined) : undefined;
    if (!res?.ok && !snapshot) {
      setDbLoadError(res?.error || '无法连接云端，当前账号也没有可用的离线备份，请检查网络后重试。');
      return;
    }
    const saved = snapshot ?? res?.savedTrips;
    const normalized = (saved?.trips ?? []).map(normalizeAlternatives);
    const pending = await listOfflineOps(userId).catch(() => []);
    try {
      syncRef.current = new TripSync(normalized, saved?.versions ?? {});
    } catch {
      setDbLoadError('行程版本缺失，请更新服务并重新加载。');
      return;
    }
    onWorkspaceLoaded?.();
    setConfig(snapshot?.config ?? res?.config ?? EMPTY_CONFIG);
    setTrips(normalized.map(trip => pending.reduce((t, op) => applyOfflineOp(t, op, userId), trip)));
    setTripRoles(saved?.roles ?? {});
    setSharedTripIds(new Set(saved?.sharedTripIds ?? []));
    setActiveTripId(saved?.activeTripId || normalized[0]?.id || '');
    setPendingCount(pending.length);
    markOffline(Boolean(snapshot || pending.length));
    setDbSaveError(null);
    setHydrated(true);
  }, [onAuthRequired, onWorkspaceLoaded, markOffline]);

  useEffect(() => {
    if (!currentUser || !hydrated || savingDb || syncRef.current.conflict || syncRef.current.changes(trips)) return;
    const { llmApiKey: _llm, airlabsApiKey: _air, aviationstackKey: _aviation, ...settings } = config;
    void saveWorkspaceSnapshot(currentUser.id, {
      trips, versions: syncRef.current.versions(), roles: tripRoles, sharedTripIds: [...sharedTripIds],
      activeTripId, savedAt: Date.now(),
      config: { ...settings, amapWebServiceKey: '', amapJsKey: '', amapSecurityCode: '' },
    }).catch(() => {});
  }, [currentUser, hydrated, savingDb, trips, tripRoles, sharedTripIds, activeTripId, config]);

  // The caller serializes operations with full-plan saves on the same TripSync queue.
  const commitOperation = async (op: PendingOfflineOp) => {
    if (!currentUser) throw new Error('请先登录。');
    const sync = syncRef.current;
    if (!offline.current && navigator.onLine) {
      try {
        const result = await persistOperation(op);
        if (sync !== syncRef.current) return;
        if (!sync.acceptMicroChange(normalizeAlternatives(result.trip), result.previousVersion, result.version)) {
          sync.conflict = true;
          setDbSaveError('修改已保存，云端行程有更新。');
        }
        setTrips(list => list.map(t => t.id === result.trip.id ? mergeSharedFields(t, result.trip) : t));
        return;
      } catch (error) {
        if (!(error instanceof OfflineError)) throw error;
      }
    }
    const queue = await enqueueOfflineOp(currentUser.id, op);
    if (sync !== syncRef.current) return;
    markOffline(true);
    setPendingCount(queue?.length ?? 0);
    setTrips(list => list.map(t => applyOfflineOp(t, op, currentUser.id)));
  };

  const readCloud = useCallback(async () => {
    if (!currentUser) throw new Error('请先登录。');
    const res = await loadInitialState(currentUser.id);
    if (res.offline) throw new OfflineError(res.error);
    if (!res.ok) throw new Error(res.error || '读取云端行程失败，请重试。');
    const trips = (res.savedTrips?.trips || []).map(normalizeAlternatives);
    const versions = res.savedTrips?.versions || {};
    const roles = res.savedTrips?.roles || {};
    return { trips, versions, roles, config: res.config, shared: res.savedTrips?.sharedTripIds ?? [], sync: new TripSync(trips, versions) };
  }, [currentUser]);

  const flushPersistToDb = useCallback((list: TripPlan[], activeId: string) => {
    const sync = syncRef.current;
    if (sync.conflict || offline.current) return sync.queue;
    sync.queue = sync.queue.then(async () => {
      if (sync !== syncRef.current || sync.conflict || offline.current) return;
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
          if (res.offline) markOffline(true);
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
  }, [readCloud, markOffline]);

  // Recompute against the last acknowledged versions when the queue drains.
  useEffect(() => {
    if (!hydrated) return;
    const sync = syncRef.current;
    const timer = offlineMode ? undefined : setTimeout(() => {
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
  }, [trips, activeTripId, hydrated, flushPersistToDb, offlineMode]);

  const installCloud = useCallback((sync: TripSync, list: TripPlan[], roles?: Record<string, TripRole>) => {
    syncRef.current = sync;
    setTrips(list);
    if (roles) setTripRoles(roles);
    setActiveTripId(id => list.some(t => t.id === id) ? id : list[0]?.id || '');
    setDbSaveError(null);
    onCloudInstalled?.();
  }, [onCloudInstalled]);

  const reconnect = useCallback(() => {
    if (!currentUser || !offline.current || !navigator.onLine) return;
    const sync = syncRef.current;
    const userId = currentUser.id;
    const task = sync.queue.then(async () => {
      if (sync !== syncRef.current || !offline.current) return;
      // Check the session's workspace before submitting anything from the device.
      let cloud = await readCloud();
      if (sync !== syncRef.current) return;
      const pending = await listOfflineOps(userId);
      if (pending.length) {
        const status = await replayOfflineQueue(userId, async op => {
          if (sync !== syncRef.current) return 'offline';
          try {
            await persistOperation(op);
            return 'ok';
          } catch (error) {
            if (error instanceof OfflineError) return 'offline';
            throw error;
          }
        });
        if (status === 'offline' || sync !== syncRef.current) return;
        cloud = await readCloud();
      }
      if (sync !== syncRef.current) return;
      setConfig(cloud.config);
      setSharedTripIds(new Set(cloud.shared));
      // Never drop local edits or operations queued while the refresh was in flight.
      if (sync.queue === task && !sync.conflict && !editing.current && !sync.changes(latestTrips.current)) {
        installCloud(cloud.sync, cloud.trips, cloud.roles);
      } else {
        const byId = new Map(cloud.trips.map(trip => [trip.id, trip]));
        setTrips(list => list.map(trip => {
          const remote = byId.get(trip.id);
          return remote ? mergeSharedFields(trip, remote) : trip;
        }));
      }
      markOffline(false);
      setPendingCount(0);
    }).catch(error => {
      if (sync === syncRef.current && !(error instanceof OfflineError)) {
        setDbSaveError(error instanceof Error ? error.message : '同步失败，待同步项已保留。');
      }
    }).finally(async () => {
      if (offline.current && sync === syncRef.current) {
        const remaining = await listOfflineOps(userId).catch(() => null);
        if (remaining && sync === syncRef.current) setPendingCount(remaining.length);
      }
    });
    sync.queue = task;
  }, [currentUser, readCloud, installCloud, markOffline]);

  useEffect(() => {
    if (!hydrated) return;
    const disconnect = () => markOffline(true);
    if (!navigator.onLine) disconnect();
    else if (offlineMode) reconnect();
    window.addEventListener('offline', disconnect);
    window.addEventListener('online', reconnect);
    window.addEventListener('focus', reconnect);
    return () => {
      window.removeEventListener('offline', disconnect);
      window.removeEventListener('online', reconnect);
      window.removeEventListener('focus', reconnect);
    };
  }, [hydrated, offlineMode, reconnect, markOffline]);

  // Pull remote changes when the page becomes active and idle.
  useEffect(() => {
    if (!hydrated || offlineMode || savingDb || resolving || busyEditing) return;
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
      } catch (error) {
        if (error instanceof OfflineError && !cancelled) markOffline(true);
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
  }, [hydrated, offlineMode, savingDb, resolving, busyEditing, trips, readCloud, installCloud, markOffline]);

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
    markOffline(false);
    setPendingCount(0);
    setTripRoles({});
    setSharedTripIds(new Set());
  }, [markOffline]);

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
    dbSaveError: dbSaveError || (offlineMode && syncRef.current.changes(trips)
      ? '离线时仅记账、投票、打卡和清单勾选可排队同步。其他编辑仅保留在当前页面，请联网保存后再离开。'
      : null),
    savingDb,
    resolving,
    syncRef,
    offlineMode,
    pendingCount,
    commitOperation,
    reconnect,
    loadWorkspaceState,
    flushPersistToDb,
    resolveConflict,
    updateActiveTrip,
    applyRemoteTripUpdate,
    removeSharedTripLocally,
    resetSync,
  };
}
