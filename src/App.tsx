import { Button, Spinner, Surface, toast } from '@heroui/react';
import { AlertTriangle, KeyRound, RefreshCw, Sparkles } from 'lucide-react';
import type React from 'react';
import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useOptimistic,
  useState,
} from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router';
import type { MicroChange } from '../server/schemas';
import { useAuth } from './hooks/useAuth';
import { useBeijingDate } from './hooks/useBeijingDate';
import { usePoiSearch } from './hooks/usePoiSearch';
import { useTripActions } from './hooks/useTripActions';
import { useTripStore } from './hooks/useTripStore';
import { useViewport } from './hooks/useViewport';
import {
  fetchAuthStatus,
  logoutSession,
  offlineUser,
  rememberOfflineUser,
} from './services/authService';
import { AUTH_REQUIRED_EVENT } from './services/http';
import type { AssistantBridge } from './components/assistant/bridge';
import type { AssistantRequest } from './components/assistant/TripAssistant';
import type { ServiceTab } from './components/ServiceConfigPanel';
import { Modal } from './components/ui/Modal';
import { clearCityCoverClientCache } from './services/cityCoverService';
import { isLlmConfigured, type SmartImportResult } from './services/llmService';
import { fetchTripWeather, saveAmapConfig } from './services/mapService';
import { leaveSharedTrip } from './services/tripCollabService';
import type {
  AmapConfig,
  PlaceItem,
  TripBookingItem,
  TripDay,
  TripExpense,
  TripPlan,
  TripTraveler,
} from './types/trip';
import {
  buildExpenseFromBooking,
  type ExpensePrefill,
} from './utils/expense';
import { getTripCities } from './utils/geo';
import { compressImageForLlm } from './utils/imageCompress';
import { beijingTime } from './utils/nextStop';
import { applyMicroChange, prewarmTripVouchers } from './utils/offlineVault';
import { type PlanBPreset, planBPresets } from './utils/planning';
import type { DayWeatherSummary } from './utils/scheduleGuard';
import { downloadAllTripsJson, readTripFile } from './utils/tripFiles';
import { generateTripId } from './utils/tripId';
import { resolveFocusedDayId } from './utils/tripPhase';
import {
  buildTripPath,
  parseTripRoute,
  toDesktopTab,
  type TripRouteSection,
} from './utils/tripRoute';

// Heavy views and modals are split into async chunks so the initial bundle stays small.
const AccessGateModal = lazy(() =>
  import('./components/AccessGateModal').then((m) => ({
    default: m.AccessGateModal,
  }))
);
const ConflictActions = lazy(() => import('./components/ConflictActions'));
const DesktopTripWorkspace = lazy(() =>
  import('./components/DesktopTripWorkspace').then((m) => ({
    default: m.DesktopTripWorkspace,
  }))
);
const ServiceConfigPanel = lazy(() => import('./components/ServiceConfigPanel'));
const BatchImportModal = lazy(() =>
  import('./components/BatchImportModal').then((m) => ({
    default: m.BatchImportModal,
  }))
);
const PlaceDetailModal = lazy(() =>
  import('./components/PlaceDetailModal').then((m) => ({
    default: m.PlaceDetailModal,
  }))
);
const NewTripModal = lazy(() =>
  import('./components/NewTripModal').then((m) => ({ default: m.NewTripModal }))
);
const ExportItineraryModal = lazy(() =>
  import('./components/ExportItineraryModal').then((m) => ({
    default: m.ExportItineraryModal,
  }))
);
const FlightManagerModal = lazy(() =>
  import('./components/FlightManagerModal').then((m) => ({
    default: m.FlightManagerModal,
  }))
);
const TripAssistant = lazy(() =>
  import('./components/assistant/TripAssistant')
);
const TripsHomePage = lazy(() =>
  import('./components/TripsHomePage').then((m) => ({
    default: m.TripsHomePage,
  }))
);
const MobileTripViewer = lazy(() =>
  import('./components/MobileTripViewer').then((m) => ({
    default: m.MobileTripViewer,
  }))
);
const AccountModal = lazy(() =>
  import('./components/AccountModal').then((m) => ({ default: m.AccountModal }))
);
const ExpenseFormModal = lazy(() =>
  import('./components/ExpenseFormModal').then((m) => ({
    default: m.ExpenseFormModal,
  }))
);
const TravelerManagerModal = lazy(() =>
  import('./components/TravelerManagerModal').then((m) => ({
    default: m.TravelerManagerModal,
  }))
);
const PublicSharePage = lazy(() =>
  import('./components/PublicSharePage').then((m) => ({
    default: m.PublicSharePage,
  }))
);

const lazyFallback = (
  <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-muted gap-2">
    <Spinner aria-label="加载中" className="w-5 h-5 text-accent" />
    <span className="text-sm font-semibold">正在加载…</span>
  </div>
);

export function App() {
  const { isMobile, isTablet } = useViewport();
  const today = useBeijingDate();
  const navigate = useNavigate();
  const location = useLocation();
  const parsedTripRoute = useMemo(
    () => parseTripRoute(location.pathname),
    [location.pathname]
  );
  const routeTripId = parsedTripRoute?.tripId ?? null;
  const routeSection: TripRouteSection = parsedTripRoute?.section ?? 'plan';
  const routeInviteCode =
    matchPath('/invite/:inviteCode', location.pathname)?.params.inviteCode ??
    null;
  const routeShareToken =
    matchPath('/s/:token', location.pathname)?.params.token ?? null;
  const viewPage: 'home' | 'editor' = routeTripId ? 'editor' : 'home';

  const {
    authChecking,
    currentUser,
    needsSetup,
    setupRequiresAccessCode,
    legacyTripCount,
    oauthProviders,
    authLocked,
    authMisconfigured,
    authGateError,
    showAccountModal,
    accountModalTab,
    setCurrentUser,
    setAuthGateError,
    setShowAccountModal,
    applyStatus,
    markCheckingDone,
    openAccountModal,
    unlock,
    lock,
  } = useAuth();

  // UI view state
  const workspaceTab = toDesktopTab(routeSection);
  const navigateToSection = useCallback(
    (section: TripRouteSection) => {
      if (!routeTripId) return;
      const nextPath = buildTripPath(routeTripId, section);
      if (nextPath === location.pathname && !location.search) return;
      navigate(nextPath);
    },
    [location.pathname, location.search, navigate, routeTripId]
  );

  const [selectedDayId, setSelectedDayId] = useState<string | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [showPoolColumn, setShowPoolColumn] = useState(false);
  const [showWorkbenchColumn, setShowWorkbenchColumn] = useState(true);
  const [routeEdits, setRouteEdits] = useState(0);
  const [pickMode, setPickMode] = useState(false);

  // Modals
  const [serviceShortcut, setServiceShortcut] = useState<ServiceTab | null>(null);
  const [showFlightModal, setShowFlightModal] = useState(false);
  // The assistant stays mounted after its first opening so the conversation survives page switches.
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMounted, setAssistantMounted] = useState(false);
  const [assistantRunning, setAssistantRunning] = useState(false);
  const [assistantRequest, setAssistantRequest] =
    useState<AssistantRequest | null>(null);
  const clearAssistantRequest = useCallback(() => setAssistantRequest(null), []);
  const openAssistant = useCallback(
    (request?: Omit<AssistantRequest, 'id'>) => {
      if (request) setAssistantRequest({ ...request, id: Date.now() });
      setAssistantMounted(true);
      setAssistantOpen(true);
    },
    []
  );
  const [showTravelerModal, setShowTravelerModal] = useState(false);
  const [importReview, setImportReview] = useState<{
    result: SmartImportResult;
    images: string[];
  } | null>(null);
  const showBatchModal = Boolean(importReview);
  const [showNewTripModal, setShowNewTripModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [editingPlaceState, setEditingPlaceState] = useState<{
    place: PlaceItem;
    isNew: boolean;
  } | null>(null);
  const [expenseModalState, setExpenseModalState] = useState<{
    expense: TripExpense | null;
    prefill?: ExpensePrefill | null;
  } | null>(null);
  const [preview, setPreview] = useState<{
    trip: TripPlan;
    day: TripDay;
    place?: PlaceItem;
  } | null>(null);
  const [undo, setUndo] = useState<{
    before: TripDay;
    after: TripDay;
    places: PlaceItem[];
  } | null>(null);

  const busyEditing = Boolean(
    routeEdits ||
      editingPlaceState ||
      expenseModalState ||
      showTravelerModal ||
      showNewTripModal ||
      showBatchModal ||
      showFlightModal ||
      showExportModal ||
      preview
  );
  const handleCloudInstalled = useCallback(() => {
    setUndo(null);
    setPreview(null);
  }, []);
  const handleWorkspaceLoaded = useCallback(() => setSelectedDayId(null), []);

  const {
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
  } = useTripStore({
    currentUser,
    routeTripId,
    busyEditing,
    onCloudInstalled: handleCloudInstalled,
    onWorkspaceLoaded: handleWorkspaceLoaded,
    onAuthRequired: lock,
  });

  // Check account session + load saved state on mount
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const searchParams = new URLSearchParams(window.location.search);
      const errParam = searchParams.get('authError');
      const linkedParam = searchParams.get('linked');
      if (errParam) {
        setAuthGateError(
          '第三方认证失败，请先用密码登录并在账号设置中绑定第三方账号'
        );
      }
      if (errParam || linkedParam) {
        window.history.replaceState({}, '', window.location.pathname);
      }

      const status = await fetchAuthStatus();
      if (cancelled) return;
      if (status.offline) {
        const user = offlineUser();
        if (user) {
          unlock(user);
          markCheckingDone();
          await loadWorkspaceState(user.id, true);
          return;
        }
      }
      if (!status.ok) {
        setDbLoadError(status.error || '无法连接云端，请检查网络后重试');
        markCheckingDone();
        return;
      }
      if (!applyStatus(status) || !status.user) {
        rememberOfflineUser(null);
        return;
      }
      rememberOfflineUser(status.user);
      if (linkedParam) {
        openAccountModal('profile');
      }
      await loadWorkspaceState(status.user.id);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    unlock,
    applyStatus,
    loadWorkspaceState,
    markCheckingDone,
    openAccountModal,
    setAuthGateError,
    setDbLoadError,
  ]);

  // Listen for 401 session-expired events from API helpers
  useEffect(() => {
    const onAuthRequired = () => {
      rememberOfflineUser(null);
      resetSync();
      setImportReview(null);
      setExpenseModalState(null);
      lock();
      setHydrated(false);
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  }, [lock, resetSync, setHydrated]);

  // Auto-collapse candidate pool on tablet so map keeps comfortable width
  useEffect(() => {
    if (isTablet) {
      setShowPoolColumn(false);
    }
  }, [isTablet]);

  // Keep the URL and active trip in sync (`/trip/:tripId/:section` is shareable / deep-linkable)
  useEffect(() => {
    if (!hydrated || !parsedTripRoute) return;
    const { tripId, section, needsCanonicalize } = parsedTripRoute;
    const exists = trips.some((t) => t.id === tripId);
    if (!exists) {
      navigate('/', { replace: true });
      return;
    }
    if (activeTripId !== tripId) {
      setActiveTripId(tripId);
    }
    const canonicalSection: TripRouteSection =
      isMobile || section === 'hotels' ? section : toDesktopTab(section);
    const canonicalPath = buildTripPath(tripId, canonicalSection);
    if (needsCanonicalize || location.pathname !== canonicalPath) {
      navigate(canonicalPath, { replace: true });
    }
  }, [
    hydrated,
    parsedTripRoute,
    trips,
    activeTripId,
    setActiveTripId,
    isMobile,
    location.pathname,
    navigate,
  ]);

  const routeTrip = routeTripId
    ? trips.find((t) => t.id === routeTripId) || null
    : null;
  const activeTrip = useMemo(() => {
    if (viewPage === 'editor' && routeTripId) return routeTrip;
    return trips.find((t) => t.id === activeTripId) || trips[0] || null;
  }, [viewPage, routeTripId, routeTrip, trips, activeTripId]);

  const focusedDayId = resolveFocusedDayId(
    activeTrip?.days ?? [],
    selectedDayId,
    isMobile ? today : undefined
  );

  const tripCities = useMemo(
    () => (activeTrip ? getTripCities(activeTrip) : ['北京']),
    [activeTrip]
  );

  const poiSearch = usePoiSearch({
    activeTrip,
    tripCities,
    config,
    updateActiveTrip,
  });

  const tripActions = useTripActions({
    activeTrip,
    config,
    focusedDayId,
    selectedPlaceId,
    setSelectedPlaceId,
    setSelectedDayId,
    setPickMode,
    setEditingPlaceState,
    clearSearchUi: poiSearch.clearSearchUi,
    updateActiveTrip,
  });

  // ESC cancels pickMode or dropdowns
  const setShowSearchDropdown = poiSearch.setShowSearchDropdown;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setPickMode(false);
        setShowSearchDropdown(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setShowSearchDropdown]);

  // Global clipboard paste → AI BatchImportModal
  useEffect(() => {
    if (
      !hydrated ||
      !currentUser ||
      !activeTrip ||
      viewPage !== 'editor' ||
      routeShareToken ||
      routeInviteCode ||
      busyEditing ||
      tripActions.refreshingRoutes ||
      serviceShortcut !== null ||
      showAccountModal
    ) {
      return;
    }
    let cancelled = false;
    const paste = async (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (
        !data ||
        event.defaultPrevented ||
        document.querySelector('[role="dialog"], [role="alertdialog"]') ||
        document.activeElement?.closest(
          'input, textarea, select, [contenteditable]'
        )
      ) {
        return;
      }
      const files = Array.from(data.files)
        .filter((file) => file.type.startsWith('image/'))
        .slice(0, 3);
      const text = data.getData('text/plain').trim();
      if (!files.length && text.length < 20) return;
      event.preventDefault();
      try {
        const images = await Promise.all(
          files.map((file) => compressImageForLlm(file))
        );
        if (!cancelled && !document.querySelector('[role="dialog"]')) {
          openAssistant({
            text: `请从下面的攻略、订单或截图中提取地点、交通和预订：\n${text}`,
            images,
            send: true,
          });
        }
      } catch {
        toast.danger('无法读取剪贴板图片，请重新选择。');
      }
    };
    window.addEventListener('paste', paste);
    return () => {
      cancelled = true;
      window.removeEventListener('paste', paste);
    };
  }, [
    hydrated,
    currentUser,
    activeTrip,
    viewPage,
    routeShareToken,
    routeInviteCode,
    busyEditing,
    tripActions.refreshingRoutes,
    serviceShortcut,
    showAccountModal,
    openAssistant,
  ]);

  const [optimisticTrip, showMicroChange] = useOptimistic(
    activeTrip,
    (trip, change: MicroChange) =>
      trip && currentUser ? applyMicroChange(trip, change, currentUser.id) : trip
  );

  useEffect(() => {
    if (
      !activeTrip ||
      viewPage !== 'editor' ||
      !hydrated ||
      offlineMode ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }
    let cancelled = false;
    const prewarm = () => {
      if (!cancelled) void prewarmTripVouchers(activeTrip, today);
    };
    if (navigator.serviceWorker.controller) prewarm();
    else {
      navigator.serviceWorker.addEventListener('controllerchange', prewarm, {
        once: true,
      });
    }
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', prewarm);
    };
  }, [activeTrip, viewPage, today, hydrated, offlineMode]);

  const hasAmapKey = Boolean(
    config.amapWebServiceConfigured || config.amapWebServiceKey || config.amapJsKey
  );

  const forecastStart =
    hasAmapKey &&
    activeTrip?.days.some((day) => {
      const offset = (Date.parse(day.date) - Date.parse(today)) / 86400000;
      return offset >= 0 && offset < 4;
    })
      ? today
      : null;
  const weatherCities = tripCities.join(',');
  const [forecasts, setForecasts] = useState<
    Record<string, DayWeatherSummary[]>
  >({});
  useEffect(() => {
    setForecasts({});
    if (!forecastStart) return;
    let cancelled = false;
    void fetchTripWeather(weatherCities.split(',')).then((result) => {
      if (!cancelled) setForecasts(result);
    });
    return () => {
      cancelled = true;
    };
  }, [weatherCities, forecastStart]);

  const weatherByDate = useMemo(() => {
    const byDate: Record<string, DayWeatherSummary> = {};
    if (!activeTrip || !forecastStart) return byDate;
    const places = new Map(activeTrip.places.map((p) => [p.id, p]));
    for (const day of activeTrip.days) {
      let city: string | undefined;
      for (const stop of day.stops) {
        const place = places.get(stop.placeId);
        city = tripCities.find(
          (c) => place?.district?.includes(c) || place?.address?.includes(c)
        );
        if (city) break;
      }
      const match = (name: string) =>
        forecasts[name]?.find((f) => f.date === day.date);
      const forecast = (city && match(city)) || match(tripCities[0]);
      if (forecast) byDate[day.date] = forecast;
    }
    return byDate;
  }, [activeTrip, forecasts, tripCities, forecastStart]);

  const handleImportTripsList = (source: TripPlan[], openEditor = false) => {
    const usedIds = new Set(trips.map((t) => t.id));
    const imported = source.map((trip) => {
      const id = generateTripId(usedIds);
      usedIds.add(id);
      const { placeVotes: _votes, stopArrivals: _arrivals, ...plan } = trip;
      return { ...plan, id };
    });
    if (imported.length === 0) return;
    setTrips((prev) => [...imported, ...prev]);
    setActiveTripId(imported[0].id);
    setSelectedDayId(null);
    setSelectedPlaceId(null);
    if (openEditor) {
      navigate(buildTripPath(imported[0].id, 'plan'));
    }
  };

  const handleHeaderImportJsonFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const imported = await readTripFile(file, new Set(trips.map((t) => t.id)));
      handleImportTripsList(imported, true);
    } catch (err) {
      toast.danger(err instanceof Error ? err.message : '导入行程文件失败');
    }
  };

  const hasUnsavedChanges = async () => {
    await flushPersistToDb(trips, activeTripId);
    return Boolean(syncRef.current.changes(trips));
  };

  const handleSignOut = async () => {
    rememberOfflineUser(null);
    resetSync();
    await logoutSession();
    setShowAccountModal(false);
    lock();
    setTrips([]);
    setActiveTripId('');
    setHydrated(false);
    navigate('/', { replace: true });
  };

  const handleLeaveTrip = async (tripId: string) => {
    const res = await leaveSharedTrip(tripId);
    if (!res.ok) {
      toast.danger(res.message || '退出行程失败');
      return;
    }
    removeSharedTripLocally(tripId);
    if (routeTripId === tripId) {
      navigate('/', { replace: true });
    }
    toast.success('已退出协作行程');
  };

  const handleDeleteTrip = (tripId: string) => {
    setTrips((prev) => {
      const next = prev.filter((t) => t.id !== tripId);
      if (activeTripId === tripId || routeTripId === tripId) {
        const nextId = next[0]?.id || '';
        setActiveTripId(nextId);
        if (routeTripId === tripId) {
          if (nextId) navigate(buildTripPath(nextId, workspaceTab));
          else navigate('/', { replace: true });
        }
      }
      return next;
    });
  };

  const handleFlushTravelers = async (
    travelers: TripTraveler[],
    travelersCount: number
  ): Promise<boolean> => {
    if (!activeTrip) return false;
    const nextTrips = trips.map((t) =>
      t.id === activeTrip.id
        ? {
            ...t,
            travelers,
            travelersCount: Math.max(1, travelersCount),
            updatedAt: Date.now(),
          }
        : t
    );
    setTrips(nextTrips);
    await flushPersistToDb(nextTrips, activeTripId);
    return !syncRef.current.conflict && !syncRef.current.changes(nextTrips);
  };

  if (routeShareToken) {
    return (
      <Suspense fallback={lazyFallback}>
        <PublicSharePage
          token={routeShareToken}
          currentUser={currentUser}
          onBackHome={() => navigate('/')}
          onClonedTrip={async (clonedTripId) => {
            if (currentUser) await loadWorkspaceState(currentUser.id);
            setActiveTripId(clonedTripId);
            navigate(buildTripPath(clonedTripId, 'plan'));
          }}
        />
      </Suspense>
    );
  }

  if (authChecking) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-muted gap-2">
        <Spinner aria-label="加载中" className="w-5 h-5 text-accent" />
        <span className="text-sm font-semibold">正在检查登录状态...</span>
      </div>
    );
  }

  if (authLocked || routeInviteCode) {
    return (
      <Suspense fallback={lazyFallback}>
        <AccessGateModal
          misconfigured={authMisconfigured}
          needsSetup={needsSetup}
          setupRequiresAccessCode={setupRequiresAccessCode}
          legacyTripCount={legacyTripCount}
          oauthProviders={oauthProviders}
          inviteCode={routeInviteCode}
          currentUser={currentUser}
          initialError={authGateError}
          onUnlocked={(user, redirectTripId) => {
            rememberOfflineUser(user);
            unlock(user);
            setHydrated(false);
            if (redirectTripId) {
              setActiveTripId(redirectTripId);
              navigate(buildTripPath(redirectTripId, 'plan'), {
                replace: true,
              });
            } else if (routeInviteCode) {
              navigate('/', { replace: true });
            }
            void loadWorkspaceState(user.id);
          }}
          onExitInvite={() => navigate('/', { replace: true })}
        />
      </Suspense>
    );
  }

  if (dbLoadError) {
    return (
      <div className="min-h-dvh w-screen flex items-center justify-center tripmap-ambient-bg p-4">
        <Surface className="shadow-surface max-w-md w-full rounded-3xl p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-danger-soft border border-danger/20 text-danger flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-extrabold text-foreground">
              行程加载失败
            </h1>
            <p className="text-xs text-danger-soft-foreground bg-danger-soft border border-danger/25 rounded-xl px-3 py-2 break-words">
              {dbLoadError}
            </p>
            <p className="text-xs text-muted">
              请检查网络连接或登录状态后重试。
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onPress={() => window.location.reload()}
            className="w-full py-2.5 bg-foreground hover:opacity-90 text-background text-sm font-semibold flex items-center justify-center gap-2 min-w-0"
          >
            <RefreshCw className="w-4 h-4" />
            重新加载
          </Button>
        </Surface>
      </div>
    );
  }

  if (!hydrated) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-ink-secondary">
        <Surface className="shadow-surface px-5 py-3 rounded-2xl flex items-center gap-2.5">
          <Spinner aria-label="加载中" className="w-5 h-5 text-accent" />
          <span className="text-sm font-semibold">正在加载 TripMap 行程...</span>
        </Surface>
      </div>
    );
  }

  const isAdmin = currentUser?.role === 'admin';
  const saveServiceConfig = async (nextCfg: AmapConfig) => {
    const saved = await saveAmapConfig(nextCfg);
    setConfig(saved);
    clearCityCoverClientCache();
  };
  const closeServiceShortcut = () => setServiceShortcut(null);

  const accountModalNode =
    currentUser && showAccountModal ? (
      <AccountModal
        user={currentUser}
        oauthProviders={oauthProviders}
        initialTab={accountModalTab}
        onClose={() => setShowAccountModal(false)}
        onUserUpdated={(nextUser) => setCurrentUser(nextUser)}
        hasUnsavedChanges={hasUnsavedChanges}
        onLogout={handleSignOut}
        serviceConfig={isAdmin ? { config, onSave: saveServiceConfig } : undefined}
      />
    ) : null;

  const offlineBadge = offlineMode && (
    <span
      role="status"
      className="shrink-0 rounded-full bg-warning-soft px-2 py-1 text-[11px] font-semibold text-warning-soft-foreground"
    >
      {pendingCount ? `离线 · 待同步 ${pendingCount} 项` : '离线模式'}
    </span>
  );

  const saveNotice = dbSaveError && (
    <div
      role="alert"
      className="tm-glass flex flex-wrap items-center gap-2 text-danger-soft-foreground px-3 py-2 text-xs rounded-xl pointer-events-auto"
    >
      <span className="flex-1 min-w-40">
        {dbSaveError}{' '}
        {syncRef.current.conflict &&
          '已暂停自动保存。本机修改已保留，请核对后选择要保留的版本。'}
      </span>
      {syncRef.current.conflict ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="font-semibold py-2"
            onPress={() => downloadAllTripsJson(trips, activeTripId)}
          >
            备份本地
          </Button>
          <a
            className="font-semibold py-2 underline"
            target="_blank"
            rel="noreferrer"
            href={location.pathname}
          >
            查看新版
          </a>
          <Suspense fallback={null}>
            <ConflictActions
              resolving={resolving}
              busyEditing={busyEditing || tripActions.refreshingRoutes}
              hasLocalChanges={Boolean(syncRef.current.changes(trips))}
              resolveConflict={resolveConflict}
            />
          </Suspense>
        </>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          type="button"
          className="font-semibold"
          onPress={() =>
            offlineMode
              ? reconnect()
              : void flushPersistToDb(trips, activeTripId)
          }
        >
          重试保存
        </Button>
      )}
    </div>
  );

  const sharedModals = (
    <>
      {isAdmin && serviceShortcut && (
        <Modal title="服务配置" onDismiss={closeServiceShortcut} className="w-full max-w-xl">
          <Modal.Header title="服务配置" icon={<KeyRound className="size-4" />} onClose={closeServiceShortcut} />
          <Suspense fallback={<Spinner aria-label="加载服务配置" className="my-8 self-center" />}>
            <ServiceConfigPanel
              initialTab={serviceShortcut}
              config={config}
              onClose={closeServiceShortcut}
              onSave={saveServiceConfig}
            />
          </Suspense>
        </Modal>
      )}

      <NewTripModal
        isOpen={showNewTripModal}
        config={config}
        onClose={() => setShowNewTripModal(false)}
        onCreateTrip={(newTrip) => {
          setTrips((prev) => [newTrip, ...prev]);
          setTripRoles((prev) => ({ ...prev, [newTrip.id]: 'owner' }));
          setActiveTripId(newTrip.id);
          poiSearch.setSearchScopeCity('all');
          setSelectedDayId(newTrip.days[0]?.id || 'all');
          setSelectedPlaceId(null);
          navigate(buildTripPath(newTrip.id, 'plan'));
        }}
      />

      {accountModalNode}
    </>
  );

  if (viewPage === 'home' || !activeTrip) {
    return (
      <Suspense fallback={lazyFallback}>
        <TripsHomePage
          trips={trips}
          tripRoles={tripRoles}
          activeTripId={activeTripId}
          currentUser={currentUser}
          savingDb={savingDb}
          today={today}
          saveNotice={
            offlineMode ? (
              <>
                {offlineBadge}
                {saveNotice}
              </>
            ) : (
              saveNotice
            )
          }
          onOpenTrip={(tripId) => {
            setActiveTripId(tripId);
            setSelectedDayId(null);
            setSelectedPlaceId(null);
            navigate(buildTripPath(tripId, 'plan'));
          }}
          onCreateNewTrip={() => setShowNewTripModal(true)}
          onImportTrips={(imported) => handleImportTripsList(imported, false)}
          onDuplicateTrip={(src) => {
            const copy: TripPlan = {
              ...JSON.parse(JSON.stringify(src)),
              id: generateTripId(new Set(trips.map((t) => t.id))),
              name: `${src.name} (副本)`,
              travelers: src.travelers?.map(
                ({ userId: _removed, ...rest }) => ({ ...rest })
              ),
              expenses: [],
              placeVotes: undefined,
              stopArrivals: undefined,
              settlements: [],
              updatedAt: Date.now(),
            };
            setTrips((prev) => [copy, ...prev]);
            setTripRoles((prev) => ({ ...prev, [copy.id]: 'owner' }));
            setActiveTripId(copy.id);
          }}
          onRenameTrip={(tripId, newName) => {
            setTrips((prev) =>
              prev.map((t) =>
                t.id === tripId
                  ? { ...t, name: newName, updatedAt: Date.now() }
                  : t
              )
            );
          }}
          onDeleteTrip={handleDeleteTrip}
          onLeaveTrip={handleLeaveTrip}
          onLoadDemoTrip={() => {
            void import('./data/sampleTrip').then(
              ({ createSampleQuanzhouTrip }) => {
                const demo = createSampleQuanzhouTrip();
                demo.id = generateTripId(new Set(trips.map((t) => t.id)));
                demo.updatedAt = Date.now();
                setTrips((prev) => [demo, ...prev]);
                setTripRoles((prev) => ({ ...prev, [demo.id]: 'owner' }));
                setActiveTripId(demo.id);
              }
            );
          }}
          onOpenAccountSettings={(tab = 'profile') => openAccountModal(tab)}
        />
        {sharedModals}
      </Suspense>
    );
  }

  const saveMicroChange = (change: MicroChange) => {
    const sync = syncRef.current;
    const tripId = activeTrip.id;
    if (sync.changes(trips)) void flushPersistToDb(trips, tripId);
    startTransition(async () => {
      showMicroChange(change);
      sync.queue = sync.queue
        .then(async () => {
          if (sync !== syncRef.current) return;
          await commitOperation({
            kind: 'micro',
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            change,
          });
        })
        .catch((error) => {
          if (sync === syncRef.current) {
            toast.danger(error instanceof Error ? error.message : '保存修改失败');
          }
        });
      await sync.queue;
    });
  };

  const togglePlaceVote = (placeId: string, wanted: boolean) =>
    saveMicroChange({
      kind: 'place_vote',
      tripId: activeTrip.id,
      placeId,
      wanted,
    });

  const handleToggleStopArrival = (stopId: string, arrivedAt: number | null) =>
    saveMicroChange({
      kind: 'stop_arrival',
      tripId: activeTrip.id,
      stopId,
      arrivedAt,
    });

  const handleResetDayArrivals = (stopIds: string[]) => {
    for (const id of stopIds) handleToggleStopArrival(id, null);
  };

  const handleToggleChecklistItem = (
    groupId: string,
    itemId: string,
    done: boolean
  ) =>
    saveMicroChange({
      kind: 'checklist_toggle',
      tripId: activeTrip.id,
      groupId,
      itemId,
      done,
    });

  const commitExpenseChange = async (
    previous: TripExpense | null,
    saved: TripExpense | null
  ) => {
    const sync = syncRef.current;
    if (!sync.has(activeTrip.id)) void flushPersistToDb(trips, activeTrip.id);
    const commit = sync.queue.then(async () => {
      if (sync !== syncRef.current || !sync.has(activeTrip.id)) {
        throw new Error('请先保存新行程，再重试记账。');
      }
      await commitOperation({
        kind: 'expense',
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        tripId: activeTrip.id,
        previous,
        expense: saved,
      });
    });
    sync.queue = commit.catch(() => {});
    await commit;
  };

  const handleQuickRecordBookings = async (items: TripBookingItem[]) => {
    for (const item of items) {
      if (!item.cost || item.cost <= 0) continue;
      const expense = buildExpenseFromBooking(item, activeTrip, currentUser?.id);
      await commitExpenseChange(null, expense);
    }
  };

  const editRoute =
    <Args extends unknown[]>(action: (...args: Args) => Promise<void>) =>
    async (...args: Args) => {
      setRouteEdits((n) => n + 1);
      try {
        await action(...args);
      } finally {
        setRouteEdits((n) => n - 1);
      }
    };

  const openAiPlanner = (dayId?: string) => {
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) {
      openAssistant();
      return;
    }
    openAssistant({
      text: `请帮我补全 Day ${day.dayNumber}${day.date ? `（${day.date}）` : ''} 的空档：游玩时段、停留时长和交通方式。`,
      send: true,
    });
  };

  const openPlanB = (dayId: string, preset?: PlanBPreset) => {
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;
    const { minutes } = beijingTime(Date.now());
    const startTime = [Math.floor(minutes / 60), minutes % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    const weather = weatherByDate[day.date];
    openAssistant({
      text: [
        `Plan B：请调整 Day ${day.dayNumber} 的剩余行程，从现在 ${startTime} 开始安排，仅重排未到达且未锁定的站点。`,
        preset ? planBPresets[preset].note : '',
        weather
          ? `当日天气：${weather.dayWeather}，${weather.nightTemp ?? '?'}~${weather.dayTemp ?? '?'}℃。`
          : '',
      ]
        .filter(Boolean)
        .join(''),
      send: true,
    });
  };

  const openImportAssistant = () =>
    openAssistant({
      text: '请从下面的攻略、订单或截图中提取地点、交通和预订：\n',
      send: false,
    });

  const assistantBridge: AssistantBridge = {
    trip: optimisticTrip ?? activeTrip,
    config,
    navigate: (section, dayId) => {
      if (dayId) setSelectedDayId(dayId);
      navigateToSection(section);
      if (isMobile) setAssistantOpen(false);
    },
    applyDayPlan: editRoute(tripActions.handleApplyAiPlan),
    saveChecklists: (checklists) =>
      updateActiveTrip((prev) => ({ ...prev, checklists })),
    openImport: (result, images) => setImportReview({ result, images }),
  };

  const expenseModalNode = expenseModalState ? (
    <Suspense fallback={null}>
      <ExpenseFormModal
        llmConfigured={isLlmConfigured(config)}
        isOpen
        exchange={activeTrip.exchange}
        expense={expenseModalState.expense}
        prefill={expenseModalState.prefill}
        days={activeTrip.days}
        places={activeTrip.places}
        travelers={activeTrip.travelers}
        currentUserId={currentUser?.id}
        onClose={() => setExpenseModalState(null)}
        onCommit={(saved) =>
          commitExpenseChange(expenseModalState.expense, saved)
        }
      />
    </Suspense>
  ) : null;

  const exportModalNode = (
    <ExportItineraryModal
      isOpen={showExportModal}
      trip={activeTrip}
      existingTripIds={new Set(trips.map((t) => t.id))}
      shareActive={sharedTripIds.has(activeTrip.id)}
      onShareActiveChange={setTripShareActive}
      onClose={() => setShowExportModal(false)}
      onImportTripJson={(imported) => handleImportTripsList(imported, true)}
    />
  );

  const flightModalNode = (
    <FlightManagerModal
      isOpen={showFlightModal}
      trip={activeTrip}
      config={config}
      onClose={() => setShowFlightModal(false)}
      onSaveTripFlightData={({
        departureCity,
        outboundFlight,
        returnFlight,
      }) => {
        updateActiveTrip((prev) => ({
          ...prev,
          departureCity,
          outboundFlight,
          returnFlight,
        }));
      }}
      onSyncAirportToItinerary={editRoute(tripActions.handleSyncAirportToItinerary)}
      onOpenServiceConfig={isAdmin ? () => setServiceShortcut('flight') : undefined}
    />
  );

  const planningModals = (
    <>
      {assistantMounted && (
        <div
          hidden={!assistantOpen}
          className={
            isMobile
              ? 'fixed inset-0 z-[1600] pt-[env(safe-area-inset-top,0px)] bg-surface'
              : 'absolute top-[60px] right-0 bottom-0 z-[1300] w-[400px] max-w-full border-l border-separator bg-surface shadow-xl'
          }
        >
          <Suspense fallback={null}>
            <TripAssistant
              key={`${currentUser?.id}:${activeTrip.id}`}
              bridge={assistantBridge}
              section={routeSection}
              focusedDayId={focusedDayId}
              weatherByDate={weatherByDate}
              offline={offlineMode}
              request={assistantRequest}
              onRequestHandled={clearAssistantRequest}
              onRunningChange={setAssistantRunning}
              onSavePrefs={async (planPrefs) =>
                setConfig(await saveAmapConfig({ ...config, planPrefs }))
              }
              onOpenLlmSettings={isAdmin ? () => setServiceShortcut('llm') : undefined}
              onClose={() => setAssistantOpen(false)}
            />
          </Suspense>
        </div>
      )}
      {isMobile && !assistantOpen && (
        <Button
          variant="secondary"
          isIconOnly
          type="button"
          onPress={() => openAssistant()}
          aria-label={assistantRunning ? 'AI 助手处理中' : '打开 AI 助手'}
          className={`tripmap-ai-pill fixed z-[1400] right-3 w-11 h-11 rounded-full shadow-lg ${
            routeSection === 'map' && !selectedPlaceId
              ? 'bottom-[calc(8.25rem+env(safe-area-inset-bottom,0px))]'
              : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {assistantRunning ? (
            <Spinner aria-label="加载中" className="w-4 h-4" />
          ) : (
            <Sparkles className="w-4 h-4 text-accent" />
          )}
        </Button>
      )}

      <TravelerManagerModal
        isOpen={showTravelerModal}
        trip={activeTrip}
        tripRole={tripRoles[activeTrip.id] ?? 'owner'}
        currentUser={
          currentUser
            ? {
                id: currentUser.id,
                displayName: currentUser.displayName,
                role: currentUser.role,
              }
            : null
        }
        onClose={() => setShowTravelerModal(false)}
        onSave={(travelers, travelersCount) =>
          updateActiveTrip((prev) => ({
            ...prev,
            travelers,
            travelersCount: Math.max(1, travelersCount),
          }))
        }
        onFlushTravelers={handleFlushTravelers}
        onRemoteTripUpdated={applyRemoteTripUpdate}
        onLeaveTrip={
          (tripRoles[activeTrip.id] ?? 'owner') !== 'owner'
            ? () => handleLeaveTrip(activeTrip.id)
            : undefined
        }
      />

      {importReview && (
        <BatchImportModal
          result={importReview.result}
          images={importReview.images}
          onImportTransports={(legs) =>
            updateActiveTrip((prev) => ({
              ...prev,
              extraTransports: [...(prev.extraTransports ?? []), ...legs],
            }))
          }
          onImportBookings={(items) =>
            updateActiveTrip((prev) => ({
              ...prev,
              bookings: [...(prev.bookings ?? []), ...items],
            }))
          }
          cities={tripCities}
          config={config}
          days={activeTrip.days}
          onClose={() => setImportReview(null)}
          onImportPlaces={editRoute(tripActions.handleBatchImportPlaces)}
        />
      )}

      <PlaceDetailModal
        isOpen={Boolean(editingPlaceState)}
        place={editingPlaceState?.place || null}
        isNew={editingPlaceState?.isNew}
        onClose={() => setEditingPlaceState(null)}
        onSave={tripActions.handleSavePlaceModal}
        onDelete={editRoute(tripActions.handleDeletePlace)}
      />
    </>
  );

  if (isMobile) {
    return (
      <Suspense fallback={lazyFallback}>
        {routeEdits > 0 && (
          <div className="fixed inset-0 z-[3000] bg-black/25 grid place-items-center">
            <span className="tm-glass rounded-full px-5 py-3 text-sm text-foreground">
              正在更新路线…
            </span>
          </div>
        )}
        <MobileTripViewer
          offlineBadge={offlineBadge}
          today={today}
          saveNotice={saveNotice}
          saving={savingDb}
          config={config}
          hasAmapKey={hasAmapKey}
          refreshingRoutes={tripActions.refreshingRoutes}
          shareActive={sharedTripIds.has(activeTrip.id)}
          currentUser={
            currentUser
              ? { id: currentUser.id, displayName: currentUser.displayName }
              : null
          }
          onPick={editRoute(tripActions.handleMapPickPoint)}
          onBatch={openImportAssistant}
          onPlan={(id) => openAiPlanner(id)}
          onOpenTravelerManager={() => setShowTravelerModal(true)}
          onOpenExport={() => setShowExportModal(true)}
          onOpenAccount={() => openAccountModal('profile')}
          onAddDay={tripActions.handleAddDay}
          onDate={(id, date) =>
            updateActiveTrip((t) => ({
              ...t,
              startDate: t.days[0]?.id === id ? date : t.startDate,
              days: t.days.map((d) => (d.id === id ? { ...d, date } : d)),
            }))
          }
          onUpdateDayMeta={(dayId, patch) =>
            updateActiveTrip((prev) => ({
              ...prev,
              days: prev.days.map((d) =>
                d.id === dayId ? { ...d, ...patch } : d
              ),
            }))
          }
          onAdd={editRoute(tripActions.handleAddSearchResult)}
          onSchedule={editRoute(tripActions.handleQuickAddPlaceToDay)}
          onEditPlace={(place) => setEditingPlaceState({ place, isNew: false })}
          onMove={editRoute(tripActions.handleMoveStopOrder)}
          onTransfer={editRoute(
            (fromDayId: string, stopId: string, day: TripDay) =>
              tripActions.handleDropItemToDay(
                { type: 'day_stop', fromDayId, stopId },
                day.id,
                day.stops.length
              )
          )}
          onRemove={editRoute(tripActions.handleRemoveStop)}
          onPatch={(day, id, patch) =>
            updateActiveTrip((t) => ({
              ...t,
              days: t.days.map((d) =>
                d.id === day
                  ? {
                      ...d,
                      stops: d.stops.map((stop) =>
                        stop.id === id ? { ...stop, ...patch } : stop
                      ),
                    }
                  : d
              ),
            }))
          }
          onExchange={(exchange) =>
            updateActiveTrip((prev) => ({ ...prev, exchange }))
          }
          onAddSettlement={(settlement) =>
            updateActiveTrip((prev) => ({
              ...prev,
              settlements: [settlement, ...(prev.settlements || [])],
            }))
          }
          onRemoveSettlement={(settlementId) =>
            updateActiveTrip((prev) => ({
              ...prev,
              settlements: (prev.settlements || []).filter(
                (s) => s.id !== settlementId
              ),
            }))
          }
          onOpenFlightManager={() => setShowFlightModal(true)}
          onSaveExtraTransports={(extraTransports) =>
            updateActiveTrip((prev) => ({ ...prev, extraTransports }))
          }
          onUpdateSegmentPatch={(dayId, segKey, patch) =>
            updateActiveTrip((prev) => ({
              ...prev,
              days: prev.days.map((d) =>
                d.id === dayId
                  ? {
                      ...d,
                      segments: {
                        ...d.segments,
                        [segKey]: { ...d.segments[segKey], ...patch },
                      },
                    }
                  : d
              ),
            }))
          }
          onRefreshAllRealRoutes={tripActions.handleRefreshAllRealRoutes}
          onSaveBookings={(bookings) =>
            updateActiveTrip((prev) => ({ ...prev, bookings }))
          }
          onQuickRecordBookings={handleQuickRecordBookings}
          onSaveChecklists={(checklists) =>
            updateActiveTrip((prev) => ({ ...prev, checklists }))
          }
          key={JSON.stringify([currentUser?.id, activeTrip.id])}
          weatherByDate={weatherByDate}
          onToggleStopArrival={handleToggleStopArrival}
          onResetDayArrivals={handleResetDayArrivals}
          onToggleChecklistItem={handleToggleChecklistItem}
          onAskAssistant={(text) => openAssistant({ text, send: true })}
          onOpenPlanB={openPlanB}
          trip={optimisticTrip ?? activeTrip}
          trips={trips}
          section={routeSection}
          focusedDayId={focusedDayId}
          selectedPlaceId={selectedPlaceId}
          onBackHome={() => navigate('/')}
          onSwitchTrip={(tripId) => {
            setActiveTripId(tripId);
            setSelectedDayId(null);
            setSelectedPlaceId(null);
            navigate(buildTripPath(tripId, routeSection));
          }}
          onChangeSection={navigateToSection}
          onChangeFocusedDay={setSelectedDayId}
          onSelectPlace={setSelectedPlaceId}
          onOpenAddExpense={(prefill) =>
            setExpenseModalState({ expense: null, prefill: prefill || null })
          }
          onOpenEditExpense={(expense) =>
            setExpenseModalState({ expense, prefill: null })
          }
        />
        {expenseModalNode}
        {planningModals}
        {sharedModals}
        {flightModalNode}
        {exportModalNode}
      </Suspense>
    );
  }

  return (
    <Suspense fallback={lazyFallback}>
      <DesktopTripWorkspace
        today={today}
        isTablet={isTablet}
        trips={trips}
        tripRoles={tripRoles}
        sharedTripIds={sharedTripIds}
        activeTrip={activeTrip}
        optimisticTrip={optimisticTrip ?? activeTrip}
        currentUser={currentUser}
        config={config}
        hasAmapKey={hasAmapKey}
        savingDb={savingDb}
        dbSaveError={dbSaveError}
        offlineBadge={offlineBadge}
        saveNotice={saveNotice}
        routeSection={routeSection}
        workspaceTab={workspaceTab}
        focusedDayId={focusedDayId}
        selectedPlaceId={selectedPlaceId}
        showPoolColumn={showPoolColumn}
        showWorkbenchColumn={showWorkbenchColumn}
        pickMode={pickMode}
        refreshingRoutes={tripActions.refreshingRoutes}
        assistantOpen={assistantOpen}
        assistantRunning={assistantRunning}
        weatherByDate={weatherByDate}
        flyTarget={poiSearch.flyTarget}
        search={{
          tripCities,
          searchScopeCity: poiSearch.searchScopeCity,
          onChangeSearchScopeCity: poiSearch.setSearchScopeCity,
          onFlyToCity: (city) => {
            void poiSearch.handleFlyToCity(city);
          },
          onAddTripCity: (city) => {
            void poiSearch.handleAddTripCity(city);
          },
          onRemoveTripCity: poiSearch.handleRemoveTripCity,
          searchQuery: poiSearch.searchQuery,
          onChangeSearchQuery: poiSearch.setSearchQuery,
          searching: poiSearch.searching,
          searchResults: poiSearch.searchResults,
          searchNotice: poiSearch.searchNotice,
          showSearchDropdown: poiSearch.showSearchDropdown,
          onChangeShowSearchDropdown: poiSearch.setShowSearchDropdown,
          cityLimitOnly: poiSearch.cityLimitOnly,
          onChangeCityLimitOnly: poiSearch.setCityLimitOnly,
          onRunSearch: poiSearch.handleRunSearch,
          onAddSearchResult: (poi, targetDayId) => {
            if (targetDayId) {
              void editRoute(tripActions.handleAddSearchResult)(
                poi,
                targetDayId
              );
            } else {
              void tripActions.handleAddSearchResult(poi, null);
            }
          },
        }}
        preview={preview}
        undo={undo}
        onSetPreview={setPreview}
        onSetUndo={setUndo}
        onNavigateHome={() => navigate('/')}
        onNavigateToSection={navigateToSection}
        onSwitchTrip={(tripId, nextPath) => {
          setActiveTripId(tripId);
          setSelectedDayId(null);
          setSelectedPlaceId(null);
          navigate(nextPath);
        }}
        onDeleteTrip={handleDeleteTrip}
        onImportJsonFile={handleHeaderImportJsonFile}
        onSetSelectedDayId={setSelectedDayId}
        onSetSelectedPlaceId={setSelectedPlaceId}
        onSetShowPoolColumn={setShowPoolColumn}
        onSetShowWorkbenchColumn={setShowWorkbenchColumn}
        onSetPickMode={setPickMode}
        onUpdateActiveTrip={updateActiveTrip}
        onOpenNewTrip={() => setShowNewTripModal(true)}
        onOpenTravelerModal={() => setShowTravelerModal(true)}
        onOpenFlightModal={() => setShowFlightModal(true)}
        onOpenAiPlanner={(dayId) => openAiPlanner(dayId)}
        onToggleAssistant={() =>
          assistantOpen ? setAssistantOpen(false) : openAssistant()
        }
        onAskAssistant={(text) => openAssistant({ text, send: true })}
        onOpenPlanB={openPlanB}
        onOpenExportModal={() => setShowExportModal(true)}
        onOpenAccountModal={() => openAccountModal('profile')}
        onOpenBatchModal={openImportAssistant}
        onOpenEditPlace={(place) => setEditingPlaceState({ place, isNew: false })}
        onOpenExpenseModal={setExpenseModalState}
        onMapPickPoint={editRoute(tripActions.handleMapPickPoint)}
        onQuickAddPlaceToDay={editRoute(tripActions.handleQuickAddPlaceToDay)}
        onDropItemToDay={editRoute(tripActions.handleDropItemToDay)}
        onMoveStopOrder={editRoute(tripActions.handleMoveStopOrder)}
        onRemoveStop={editRoute(tripActions.handleRemoveStop)}
        onChangeSegmentMode={editRoute(tripActions.handleChangeSegmentMode)}
        onRefreshAllRealRoutes={tripActions.handleRefreshAllRealRoutes}
        onSetHotelAsDayEndpoint={editRoute(tripActions.handleSetHotelAsDayEndpoint)}
        onAddDay={tripActions.handleAddDay}
        onDeleteDay={tripActions.handleDeleteDay}
        onTogglePlaceVote={togglePlaceVote}
        onToggleChecklistItem={handleToggleChecklistItem}
        onQuickRecordBookings={handleQuickRecordBookings}
      />

      {sharedModals}
      {flightModalNode}
      {planningModals}
      {exportModalNode}
      {expenseModalNode}
    </Suspense>
  );
}
export default App;
