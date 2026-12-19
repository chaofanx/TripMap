import { useBeijingDate } from './hooks/useBeijingDate';
import { tripPhase } from './utils/tripPhase';
import { TripSync } from './utils/tripSync';
import type React from 'react';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronDown,
  FolderPlus,
  Home,
  KeyRound,
  Loader2,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  PlaneTakeoff,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  TrainFront,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Glass } from '@/components/glass/glass';
import { CategoryIcon } from '@/components/icons/TripIcons';
import {
  isTrainTransport,
  type AmapConfig,
  type DayStop,
  type FlightInfo,
  type PlaceItem,
  type RouteSegment,
  type SearchPoiResult,
  type TransportMode,
  type TripDay,
  type TripExpense,
  type TripPlan,
} from './types/trip';
import { normalizeAlternatives } from './utils/alternatives';
import type { ExpensePrefill } from './utils/expense';
import { persistExpense } from './services/expenseService';
import { createSampleQuanzhouTrip } from './data/sampleTrip';
import {
  computeRouteSegment,
  loadInitialState,
  persistTripsState,
  reverseGeocode,
  saveAmapConfig,
  searchPois,
  searchPoisAcrossCities,
} from './services/mapService';
import { CATEGORY_META } from './constants/ui';
import {
  calcStraightDistanceMeters,
  defaultTransportMode,
  CHINA_HOT_CITIES,
  DAY_PALETTE,
  formatTripCitiesLabel,
  getTripCities,
} from './utils/geo';
import type { DayApplyPayload } from './components/DayPlannerModal';
import { AccessGateModal } from './components/AccessGateModal';
import { useViewport } from './hooks/useViewport';
import { isLlmConfigured } from './services/llmService';
import {
  fetchAuthStatus,
  formatAuthErrorCode,
  logoutSession,
  type AuthUser,
  type OAuthProvider,
} from './services/authService';
import { findAirportByIata, findAirportByNameKeyword } from './data/airports';
import {
  findTrainStationByName,
  stripStationSuffix,
} from './data/trainStations';
import { downloadAllTripsJson, parseImportedTripsJson } from './utils/tripImport';
import { matchPath, useLocation, useNavigate } from 'react-router';

// Heavy views and modals are split into async chunks so the initial bundle stays small.
const RoutePreview = lazy(() => import('./components/RoutePreview'));
const TripMapCanvas = lazy(() =>
  import('./components/TripMapCanvas').then((m) => ({ default: m.TripMapCanvas }))
);
const PlacePoolPanel = lazy(() =>
  import('./components/PlacePoolPanel').then((m) => ({ default: m.PlacePoolPanel }))
);
const ItineraryWorkbench = lazy(() =>
  import('./components/ItineraryWorkbench').then((m) => ({ default: m.ItineraryWorkbench }))
);
const AmapKeyModal = lazy(() =>
  import('./components/AmapKeyModal').then((m) => ({ default: m.AmapKeyModal }))
);
const BatchImportModal = lazy(() =>
  import('./components/BatchImportModal').then((m) => ({ default: m.BatchImportModal }))
);
const PlaceDetailModal = lazy(() =>
  import('./components/PlaceDetailModal').then((m) => ({ default: m.PlaceDetailModal }))
);
const NewTripModal = lazy(() =>
  import('./components/NewTripModal').then((m) => ({ default: m.NewTripModal }))
);
const ExportItineraryModal = lazy(() =>
  import('./components/ExportItineraryModal').then((m) => ({ default: m.ExportItineraryModal }))
);
const FlightManagerModal = lazy(() =>
  import('./components/FlightManagerModal').then((m) => ({ default: m.FlightManagerModal }))
);
const DayPlannerModal = lazy(() =>
  import('./components/DayPlannerModal').then((m) => ({ default: m.DayPlannerModal }))
);
const TripsHomePage = lazy(() =>
  import('./components/TripsHomePage').then((m) => ({ default: m.TripsHomePage }))
);
const MobileTripViewer = lazy(() =>
  import('./components/MobileTripViewer').then((m) => ({ default: m.MobileTripViewer }))
);
const AccountModal = lazy(() =>
  import('./components/AccountModal').then((m) => ({ default: m.AccountModal }))
);
const ExpenseFormModal = lazy(() =>
  import('./components/ExpenseFormModal').then((m) => ({
    default: m.ExpenseFormModal,
  }))
);

const lazyFallback = (
  <div className="h-dvh w-screen flex items-center justify-center bg-slate-50 text-slate-600 gap-2">
    <Loader2 className="w-5 h-5 animate-spin text-orange-500" />
    <span className="text-sm font-semibold">正在加载…</span>
  </div>
);

export function App() {
  const { isMobile, isTablet } = useViewport();
  const today = useBeijingDate();
  const navigate = useNavigate();
  const location = useLocation();
  const routeTripId = matchPath('/trip/:tripId', location.pathname)?.params.tripId ?? null;
  const routeInviteCode =
    matchPath('/invite/:inviteCode', location.pathname)?.params.inviteCode ?? null;
  const viewPage: 'home' | 'editor' = routeTripId ? 'editor' : 'home';
  const [trips, setTrips] = useState<TripPlan[]>([]);
  const [activeTripId, setActiveTripId] = useState<string>('');
  const [config, setConfig] = useState<AmapConfig>({
    amapWebServiceKey: '',
    amapJsKey: '',
    amapSecurityCode: '',
  });
  const [hydrated, setHydrated] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [setupRequiresAccessCode, setSetupRequiresAccessCode] = useState(false);
  const [legacyTripCount, setLegacyTripCount] = useState(0);
  const [oauthProviders, setOAuthProviders] = useState<OAuthProvider[]>([]);
  const [authLocked, setAuthLocked] = useState(false);
  const [authMisconfigured, setAuthMisconfigured] = useState(false);
  const [authGateError, setAuthGateError] = useState('');
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accountModalTab, setAccountModalTab] = useState<'profile' | 'admin'>('profile');
  const [dbLoadError, setDbLoadError] = useState<string | null>(null);
  const [dbSaveError, setDbSaveError] = useState<string | null>(null);
  const [savingDb, setSavingDb] = useState(false);
  const headerImportInputRef = useRef<HTMLInputElement | null>(null);

  // UI view state
  const [focusedDayId, setFocusedDayId] = useState<string>('all');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [showPoolColumn, setShowPoolColumn] = useState(true);
  const [showWorkbenchColumn, setShowWorkbenchColumn] = useState(true);
  const [routeEdits, setRouteEdits] = useState(0);
  const [pickMode, setPickMode] = useState(false);
  const [refreshingRoutes, setRefreshingRoutes] = useState(false);

  // Top instant search & multi-city scope state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScopeCity, setSearchScopeCity] = useState<string>('all');
  const [showCityPopover, setShowCityPopover] = useState(false);
  const [newCityInput, setNewCityInput] = useState('');
  const [flyTarget, setFlyTarget] = useState<{
    lng: number;
    lat: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchPoiResult[]>([]);
  const [searchNotice, setSearchNotice] = useState<string | undefined>();
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);
  const [cityLimitOnly, setCityLimitOnly] = useState(false);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Modals
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyModalInitialTab, setKeyModalInitialTab] = useState<'amap' | 'flight' | 'llm'>('amap');
  const [showFlightModal, setShowFlightModal] = useState(false);
  const [showAiPlannerModal, setShowAiPlannerModal] = useState(false);
  const [aiPlannerDayId, setAiPlannerDayId] = useState<string>('');
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showNewTripModal, setShowNewTripModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showTripMenu, setShowTripMenu] = useState(false);
  const [editingPlaceState, setEditingPlaceState] = useState<{
    place: PlaceItem;
    isNew: boolean;
  } | null>(null);
  const [expenseModalState, setExpenseModalState] = useState<{
    expense: TripExpense | null;
    prefill?: ExpensePrefill | null;
  } | null>(null);
  const syncRef = useRef(new TripSync([], {}));
  const [resolving, setResolving] = useState(false);
  const latestTrips = useRef(trips);
  useLayoutEffect(() => { latestTrips.current = trips; }, [trips]);

  const loadWorkspaceState = useCallback(async () => {
    setHydrated(false);
    setDbLoadError(null);
    const res = await loadInitialState();
    if (res.authRequired) {
      setCurrentUser(null);
      setAuthLocked(true);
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
    setFocusedDayId('all');
    setTrips(normalized);
    setActiveTripId(initActiveId);
    setDbSaveError(null);
    setHydrated(true);
  }, []);

  const readCloud = useCallback(async () => {
    if (!currentUser) throw new Error('请先登录。');
    const res = await loadInitialState(currentUser.id);
    if (!res.ok) throw new Error(res.error || '读取云端行程失败，请重试。');
    const trips = (res.savedTrips?.trips || []).map(normalizeAlternatives);
    const versions = res.savedTrips?.versions || {};
    return { trips, versions, sync: new TripSync(trips, versions) };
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
              setTrips(current => current.map(t => refreshed.has(t.id)
                ? { ...t, expenses: refreshed.get(t.id)?.expenses } : t));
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

  // Check account session + load saved state on mount
  useEffect(() => {
    void (async () => {
      const searchParams = new URLSearchParams(window.location.search);
      const errParam = searchParams.get('authError');
      const linkedParam = searchParams.get('linked');
      const welcomeParam = searchParams.get('welcome');
      if (errParam) {
        setAuthGateError(formatAuthErrorCode(errParam));
      }
      if (errParam || linkedParam || welcomeParam) {
        window.history.replaceState({}, '', window.location.pathname);
      }

      const status = await fetchAuthStatus();
      if (!status.ok) {
        setDbLoadError(status.error || '无法连接后端服务');
        setAuthChecking(false);
        return;
      }
      setNeedsSetup(status.needsSetup);
      setSetupRequiresAccessCode(status.setupRequiresAccessCode);
      setLegacyTripCount(status.legacyTripCount);
      setOAuthProviders(status.oauthProviders);
      setAuthMisconfigured(status.misconfigured);

      if (status.misconfigured || !status.authenticated || !status.user) {
        setCurrentUser(null);
        setAuthLocked(true);
        setAuthChecking(false);
        return;
      }
      setCurrentUser(status.user);
      setAuthLocked(false);
      setAuthChecking(false);
      if (linkedParam) {
        setAccountModalTab('profile');
        setShowAccountModal(true);
      }
      await loadWorkspaceState();
    })();
  }, [loadWorkspaceState]);

  // Listen for 401 session-expired events from API helpers
  useEffect(() => {
    const onAuthRequired = () => {
      setExpenseModalState(null);
      setCurrentUser(null);
      setAuthLocked(true);
      setHydrated(false);
    };
    window.addEventListener('tripmap-auth-required', onAuthRequired);
    return () => window.removeEventListener('tripmap-auth-required', onAuthRequired);
  }, []);

  // Auto-collapse candidate pool on tablet so map keeps comfortable width
  useEffect(() => {
    if (isTablet) {
      setShowPoolColumn(false);
    }
  }, [isTablet]);

  // Keep the URL and active trip in sync (`/trip/:tripId` is shareable / deep-linkable)
  useEffect(() => {
    if (!hydrated || !routeTripId) return;
    const exists = trips.some((t) => t.id === routeTripId);
    if (!exists) {
      navigate('/', { replace: true });
      return;
    }
    if (activeTripId !== routeTripId) {
      setActiveTripId(routeTripId);
    }
  }, [hydrated, routeTripId, trips, activeTripId, navigate]);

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

  // ESC cancels pickMode or dropdowns
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickMode(false);
        setShowSearchDropdown(false);
        setShowCityPopover(false);
        setShowTripMenu(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Click outside search dropdown
  useEffect(() => {
    const onClickDoc = (e: MouseEvent) => {
      if (
        searchBoxRef.current &&
        !searchBoxRef.current.contains(e.target as Node)
      ) {
        setShowSearchDropdown(false);
        setShowCityPopover(false);
      }
    };
    document.addEventListener('mousedown', onClickDoc);
    return () => document.removeEventListener('mousedown', onClickDoc);
  }, []);

  const routeTrip = routeTripId
    ? trips.find((t) => t.id === routeTripId) || null
    : null;
  const activeTrip = useMemo(() => {
    if (viewPage === 'editor' && routeTripId) return routeTrip;
    return trips.find((t) => t.id === activeTripId) || trips[0] || null;
  }, [viewPage, routeTripId, routeTrip, trips, activeTripId]);

  const [preview, setPreview] = useState<{
    trip: TripPlan; day: TripDay; place?: PlaceItem;
  } | null>(null);
  const [undo, setUndo] = useState<{
    before: TripDay; after: TripDay; places: PlaceItem[];
  } | null>(null);

  const installCloud = useCallback((sync: TripSync, list: TripPlan[]) => {
    syncRef.current = sync;
    setTrips(list);
    setActiveTripId(id => list.some(t => t.id === id) ? id : list[0]?.id || '');
    setDbSaveError(null);
    setUndo(null);
    setPreview(null);
  }, []);

  const busyEditing = Boolean(routeEdits || refreshingRoutes || editingPlaceState || expenseModalState ||
    showAiPlannerModal || showNewTripModal || showBatchModal || showFlightModal || showExportModal || preview);
  const editing = useRef(busyEditing);
  useLayoutEffect(() => { editing.current = busyEditing; }, [busyEditing]);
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
          installCloud(cloud.sync, cloud.trips);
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
    if (!window.confirm(useLocal
      ? '准备使用本机修改覆盖云端行程。建议先备份，继续核对吗？'
      : '载入云端版本将放弃本页所有未保存修改。已备份或确认放弃？')) return;
    setResolving(true);
    try {
      const queue = sync.queue;
      await queue;
      const cloud = await readCloud();
      if (editing.current || syncRef.current !== sync || queue !== sync.queue || latestTrips.current !== trips) {
        setDbSaveError('处理期间本机内容有变化，请重新核对。');
        return;
      }
      if (!useLocal) {
        installCloud(cloud.sync, cloud.trips);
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
        if (!window.confirm(message)) return;
      }
      installCloud(cloud.sync, list);
      if (delta) await flushPersistToDb(list, activeTripId);
    } catch (error) {
      setDbSaveError(error instanceof Error ? error.message : '读取云端失败，请重试。');
    } finally {
      setResolving(false);
    }
  };

  const tripCities = useMemo(
    () => (activeTrip ? getTripCities(activeTrip) : ['北京']),
    [activeTrip]
  );

  // Reset searchScopeCity if active trip changes and old scoped city isn't in new trip
  useEffect(() => {
    if (
      searchScopeCity !== 'all' &&
      !tripCities.includes(searchScopeCity)
    ) {
      setSearchScopeCity('all');
    }
  }, [tripCities, searchScopeCity]);

  const hasAmapKey = Boolean(
    config.amapWebServiceConfigured || config.amapWebServiceKey || config.amapJsKey
  );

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

  /** Recompute missing segments for a day's stop list */
  const rebuildDaySegments = useCallback(
    async (
      day: TripDay,
      places: PlaceItem[],
      city: string,
      cfg: AmapConfig,
      forceRefreshAll = false
    ): Promise<Record<string, RouteSegment>> => {
      const pMap = Object.fromEntries(places.map((p) => [p.id, p]));
      const nextSegs: Record<string, RouteSegment> = {};

      for (let i = 0; i < day.stops.length - 1; i++) {
        const s1 = day.stops[i];
        const s2 = day.stops[i + 1];
        const key = `${s1.id}__${s2.id}`;
        const existing = day.segments[key];

        if (existing && !forceRefreshAll) {
          nextSegs[key] = existing;
          continue;
        }

        const p1 = pMap[s1.placeId];
        const p2 = pMap[s2.placeId];
        if (!p1 || !p2) continue;

        const straightM = calcStraightDistanceMeters(
          p1.lng,
          p1.lat,
          p2.lng,
          p2.lat
        );
        const mode = existing?.mode || defaultTransportMode(straightM);
        nextSegs[key] = await computeRouteSegment(
          p1,
          p2,
          mode,
          city,
          cfg,
          existing
        );
      }

      return nextSegs;
    },
    []
  );

  // Instant POI Search (supports 1..5 cities joint search or single scoped city)
  const handleRunSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeTrip || !searchQuery.trim()) return;
    setSearching(true);
    setShowCityPopover(false);
    setShowSearchDropdown(true);
    try {
      const res =
        searchScopeCity !== 'all'
          ? await searchPois(
              searchQuery,
              searchScopeCity,
              config,
              cityLimitOnly
            )
          : await searchPoisAcrossCities(
              searchQuery,
              tripCities,
              config,
              cityLimitOnly
            );
      setSearchResults(res.items);
      setSearchNotice(res.notice);
    } finally {
      setSearching(false);
    }
  };

  const handleAddSearchResult = async (
    poi: SearchPoiResult,
    targetDayId: string | null
  ) => {
    if (!activeTrip) return;
    const meta = CATEGORY_META[poi.category];
    const newPlace: PlaceItem = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: poi.name,
      category: poi.category,
      priority: 'confirmed',
      lng: poi.lng,
      lat: poi.lat,
      address: poi.address || poi.district,
      district: poi.district,
      visitMinutes: meta.defaultMinutes,
      cost: poi.cost || 0,
      bookingRequired: false,
      bookingNote: '',
      openingHours: '',
      notes: '',
      sourceUrl: '',
      images: [],
      radiusCircles: poi.category === 'hotel' ? [3] : [],
      createdAt: Date.now(),
    };

    const nextPlaces = [newPlace, ...activeTrip.places];

    if (!targetDayId) {
      updateActiveTrip((prev) => ({
        ...prev,
        places: [newPlace, ...prev.places],
      }));
    } else {
      const targetDay = activeTrip.days.find((d) => d.id === targetDayId);
      if (targetDay) {
        const newStop: DayStop = {
          id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          placeId: newPlace.id,
        };
        const updatedDay: TripDay = {
          ...targetDay,
          stops: [...targetDay.stops, newStop],
        };
        const newSegs = await rebuildDaySegments(
          updatedDay,
          nextPlaces,
          activeTrip.city,
          config
        );
        updateActiveTrip((prev) => ({
          ...prev,
          places: [newPlace, ...prev.places],
          days: prev.days.map((d) =>
            d.id === targetDayId
              ? { ...updatedDay, segments: newSegs }
              : d
          ),
        }));
      }
    }

    setSelectedPlaceId(newPlace.id);
    setShowSearchDropdown(false);
    setSearchQuery('');
  };

  // Click on map to pick custom spot
  const handleMapPickPoint = async (lng: number, lat: number) => {
    setPickMode(false);
    const geo = await reverseGeocode(lng, lat, config);
    const draftPlace: PlaceItem = {
      id: `p_${Date.now()}_map`,
      name: '',
      category: 'photo',
      priority: 'confirmed',
      lng,
      lat,
      address: geo.address,
      district: geo.district,
      visitMinutes: 45,
      cost: 0,
      bookingRequired: false,
      bookingNote: '',
      openingHours: '',
      notes: '',
      sourceUrl: '',
      images: [],
      createdAt: Date.now(),
    };
    setEditingPlaceState({ place: draftPlace, isNew: true });
  };

  const handleSavePlaceModal = (saved: PlaceItem) => {
    if (!activeTrip) return;
    const exists = activeTrip.places.some((p) => p.id === saved.id);
    updateActiveTrip((prev) => ({
      ...prev,
      places: exists
        ? prev.places.map((p) => (p.id === saved.id ? saved : p))
        : [saved, ...prev.places],
    }));
    setSelectedPlaceId(saved.id);
  };

  const handleDeletePlace = async (placeId: string) => {
    if (!activeTrip) return;
    const remainingPlaces = activeTrip.places.filter((p) => p.id !== placeId);
    const nextDays: TripDay[] = [];
    for (const d of activeTrip.days) {
      const filteredStops = d.stops.filter((s) => s.placeId !== placeId);
      const tempDay: TripDay = {
        ...d,
        stops: filteredStops,
        stayHotelId: d.stayHotelId === placeId ? null : d.stayHotelId,
      };
      const segs = await rebuildDaySegments(
        tempDay,
        remainingPlaces,
        activeTrip.city,
        config
      );
      nextDays.push({ ...tempDay, segments: segs });
    }
    updateActiveTrip((prev) => ({
      ...prev,
      places: remainingPlaces,
      days: nextDays,
    }));
    if (selectedPlaceId === placeId) setSelectedPlaceId(null);
  };

  const handleQuickAddPlaceToDay = async (placeId: string, dayId: string) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;

    const newStop: DayStop = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      placeId,
    };
    const nextDay: TripDay = {
      ...day,
      stops: [...day.stops, newStop],
    };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleDropItemToDay = async (
    payload:
      | { type: 'pool_place'; placeId: string }
      | { type: 'day_stop'; fromDayId: string; stopId: string },
    targetDayId: string,
    targetIndex: number
  ) => {
    if (!activeTrip) return;

    if (payload.type === 'pool_place') {
      const day = activeTrip.days.find((d) => d.id === targetDayId);
      if (!day) return;
      const newStop: DayStop = {
        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        placeId: payload.placeId,
      };
      const nextStops = [...day.stops];
      nextStops.splice(targetIndex, 0, newStop);
      const nextDay = { ...day, stops: nextStops };
      const segs = await rebuildDaySegments(
        nextDay,
        activeTrip.places,
        activeTrip.city,
        config
      );
      updateActiveTrip((prev) => ({
        ...prev,
        days: prev.days.map((d) =>
          d.id === targetDayId ? { ...nextDay, segments: segs } : d
        ),
      }));
    } else if (payload.type === 'day_stop') {
      const fromDay = activeTrip.days.find((d) => d.id === payload.fromDayId);
      const toDay = activeTrip.days.find((d) => d.id === targetDayId);
      if (!fromDay || !toDay) return;

      const movingStop = fromDay.stops.find((s) => s.id === payload.stopId);
      if (!movingStop) return;

      if (fromDay.id === toDay.id) {
        const oldIdx = fromDay.stops.findIndex((s) => s.id === payload.stopId);
        if (oldIdx === -1 || oldIdx === targetIndex) return;
        const nextStops = [...fromDay.stops];
        nextStops.splice(oldIdx, 1);
        const insertAt = oldIdx < targetIndex ? targetIndex - 1 : targetIndex;
        nextStops.splice(insertAt, 0, movingStop);
        const nextDay = { ...fromDay, stops: nextStops };
        const segs = await rebuildDaySegments(
          nextDay,
          activeTrip.places,
          activeTrip.city,
          config
        );
        updateActiveTrip((prev) => ({
          ...prev,
          days: prev.days.map((d) =>
            d.id === fromDay.id ? { ...nextDay, segments: segs } : d
          ),
        }));
      } else {
        const nextFromStops = fromDay.stops.filter(
          (s) => s.id !== payload.stopId
        );
        const nextToStops = [...toDay.stops];
        nextToStops.splice(targetIndex, 0, movingStop);

        const nextFromDay = { ...fromDay, stops: nextFromStops };
        const nextToDay = { ...toDay, stops: nextToStops };
        const [fromSegs, toSegs] = await Promise.all([
          rebuildDaySegments(
            nextFromDay,
            activeTrip.places,
            activeTrip.city,
            config
          ),
          rebuildDaySegments(
            nextToDay,
            activeTrip.places,
            activeTrip.city,
            config
          ),
        ]);

        updateActiveTrip((prev) => ({
          ...prev,
          days: prev.days.map((d) => {
            if (d.id === fromDay.id) return { ...nextFromDay, segments: fromSegs };
            if (d.id === toDay.id) return { ...nextToDay, segments: toSegs };
            return d;
          }),
        }));
      }
    }
  };

  const handleMoveStopOrder = async (
    dayId: string,
    stopIndex: number,
    delta: -1 | 1
  ) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;
    const newIndex = stopIndex + delta;
    if (newIndex < 0 || newIndex >= day.stops.length) return;

    const nextStops = [...day.stops];
    const [moved] = nextStops.splice(stopIndex, 1);
    nextStops.splice(newIndex, 0, moved);

    const nextDay = { ...day, stops: nextStops };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleRemoveStop = async (dayId: string, stopId: string) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;
    const nextDay = {
      ...day,
      stops: day.stops.filter((s) => s.id !== stopId),
    };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleChangeSegmentMode = async (
    dayId: string,
    segKey: string,
    fromPlaceId: string,
    toPlaceId: string,
    mode: TransportMode
  ) => {
    if (!activeTrip) return;
    const p1 = activeTrip.places.find((p) => p.id === fromPlaceId);
    const p2 = activeTrip.places.find((p) => p.id === toPlaceId);
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!p1 || !p2 || !day) return;

    const prevSeg = day.segments[segKey];
    const computed = await computeRouteSegment(
      p1,
      p2,
      mode,
      activeTrip.city,
      config,
      {
        transportNote: prevSeg?.transportNote || '',
      }
    );

    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId
          ? {
              ...d,
              segments: {
                ...d.segments,
                [segKey]: { ...computed, modeUserSet: true, aiPlanned: false },
              },
            }
          : d
      ),
    }));
  };

  const handleApplyAiPlan = async (payloads: DayApplyPayload[]) => {
    if (!activeTrip || payloads.length === 0) return;

    const allNewPlaces: PlaceItem[] = [];
    payloads.forEach((p) => {
      allNewPlaces.push(...p.newPlaces);
    });
    const combinedPlaces = [...allNewPlaces, ...activeTrip.places];
    const placeMap = new Map(combinedPlaces.map((p) => [p.id, p]));
    const payloadMap = new Map(payloads.map((p) => [p.dayId, p]));

    const nextDays: TripDay[] = [];
    for (const day of activeTrip.days) {
      const pl = payloadMap.get(day.id);
      if (!pl) {
        nextDays.push(day);
        continue;
      }

      const nextSegments: Record<string, RouteSegment> = {};
      for (let i = 0; i < pl.stops.length - 1; i++) {
        const s1 = pl.stops[i];
        const s2 = pl.stops[i + 1];
        const key = `${s1.id}__${s2.id}`;
        const existing = day.segments[key];
        const hint = pl.segmentHints[key];
        const p1 = placeMap.get(s1.placeId);
        const p2 = placeMap.get(s2.placeId);

        if (hint && p1 && p2 && !existing?.modeUserSet) {
          const computed = await computeRouteSegment(
            p1,
            p2,
            hint.mode,
            activeTrip.city,
            config,
            {
              transportNote: hint.note || existing?.transportNote || '',
            }
          );
          nextSegments[key] = { ...computed, aiPlanned: true, modeUserSet: false };
        } else if (existing) {
          nextSegments[key] = existing;
        } else if (p1 && p2) {
          const straightM = calcStraightDistanceMeters(p1.lng, p1.lat, p2.lng, p2.lat);
          const defaultMode = defaultTransportMode(straightM);
          nextSegments[key] = await computeRouteSegment(
            p1,
            p2,
            defaultMode,
            activeTrip.city,
            config
          );
        }
      }

      nextDays.push({
        ...day,
        stops: pl.stops,
        segments: nextSegments,
        dayNote: pl.dayNote !== undefined ? pl.dayNote : day.dayNote,
      });
    }

    updateActiveTrip((prev) => ({
      ...prev,
      places: combinedPlaces,
      days: nextDays,
    }));
  };

  const handleRefreshAllRealRoutes = async () => {
    if (!activeTrip) return;
    setRefreshingRoutes(true);
    try {
      const updatedDays: TripDay[] = [];
      for (const d of activeTrip.days) {
        const segs = await rebuildDaySegments(
          d,
          activeTrip.places,
          activeTrip.city,
          config,
          true
        );
        updatedDays.push({ ...d, segments: segs });
      }
      updateActiveTrip((prev) => ({ ...prev, days: updatedDays }));
    } finally {
      setRefreshingRoutes(false);
    }
  };

  const handleBatchImportPlaces = async (
    newPlaces: PlaceItem[],
    assignDayId: string | null
  ) => {
    if (!activeTrip || newPlaces.length === 0) return;
    const combinedPlaces = [...newPlaces, ...activeTrip.places];

    if (!assignDayId) {
      updateActiveTrip((prev) => ({
        ...prev,
        places: [...newPlaces, ...prev.places],
      }));
    } else {
      const day = activeTrip.days.find((d) => d.id === assignDayId);
      if (!day) return;
      const addedStops: DayStop[] = newPlaces.map((p, idx) => ({
        id: `st_${Date.now()}_${idx}`,
        placeId: p.id,
      }));
      const nextDay = { ...day, stops: [...day.stops, ...addedStops] };
      const segs = await rebuildDaySegments(
        nextDay,
        combinedPlaces,
        activeTrip.city,
        config
      );
      updateActiveTrip((prev) => ({
        ...prev,
        places: [...newPlaces, ...prev.places],
        days: prev.days.map((d) =>
          d.id === assignDayId ? { ...nextDay, segments: segs } : d
        ),
      }));
    }
    setSelectedPlaceId(newPlaces[0].id);
  };

  const handleSetHotelAsDayEndpoint = async (
    dayId: string,
    hotelId: string,
    position: 'start' | 'end'
  ) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;
    const newStop: DayStop = {
      id: `st_${Date.now()}_${position}`,
      placeId: hotelId,
      timeSlot: position === 'start' ? '出发' : '回宿',
    };
    const nextStops =
      position === 'start' ? [newStop, ...day.stops] : [...day.stops, newStop];
    const nextDay = { ...day, stops: nextStops };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleAddDay = () => {
    if (!activeTrip) return;
    const nextNum = activeTrip.days.length + 1;
    const lastDay = activeTrip.days[activeTrip.days.length - 1];
    let nextDate = '';
    if (lastDay?.date) {
      const d = new Date(lastDay.date);
      if (!Number.isNaN(d.getTime())) {
        d.setUTCDate(d.getUTCDate() + 1);
        nextDate = d.toISOString().slice(0, 10);
      }
    }
    const newDay: TripDay = {
      id: `day_${Date.now()}`,
      dayNumber: nextNum,
      date: nextDate,
      title: `城市漫游 Day ${nextNum}`,
      color: DAY_PALETTE[(nextNum - 1) % DAY_PALETTE.length],
      stops: [],
      segments: {},
      stayHotelId: lastDay?.stayHotelId || null,
      luggageNote: '',
      dayNote: '',
    };
    updateActiveTrip((prev) => ({
      ...prev,
      days: [...prev.days, newDay],
    }));
    setFocusedDayId(newDay.id);
  };

  const handleDeleteDay = (dayId: string) => {
    if (!activeTrip || activeTrip.days.length <= 1) return;
    updateActiveTrip((prev) => {
      const remaining = prev.days
        .filter((d) => d.id !== dayId)
        .map((d, i) => ({
          ...d,
          dayNumber: i + 1,
          color: DAY_PALETTE[i % DAY_PALETTE.length],
        }));
      return { ...prev, days: remaining };
    });
    if (focusedDayId === dayId) setFocusedDayId('all');
  };

  const handleFlyToCity = async (cityName: string) => {
    setSearchScopeCity(cityName);
    const preset = CHINA_HOT_CITIES.find(
      (c) => c.name === cityName || cityName.includes(c.name)
    );
    if (preset) {
      setFlyTarget({
        lng: preset.lng,
        lat: preset.lat,
        zoom: 12,
        seq: Date.now(),
      });
      return;
    }
    const res = await searchPois(cityName, cityName, config, false);
    if (res.items[0]) {
      setFlyTarget({
        lng: res.items[0].lng,
        lat: res.items[0].lat,
        zoom: 12,
        seq: Date.now(),
      });
    }
  };

  const handleAddTripCity = async (rawName: string) => {
    const clean = rawName.trim().replace(/市$/, '') || rawName.trim();
    if (!clean || !activeTrip) return;
    const cur = getTripCities(activeTrip);
    if (cur.includes(clean) || cur.length >= 5) {
      setNewCityInput('');
      return;
    }
    const nextCities = [...cur, clean].slice(0, 5);
    updateActiveTrip((prev) => ({
      ...prev,
      city: nextCities[0],
      cities: nextCities,
    }));
    setNewCityInput('');
    await handleFlyToCity(clean);
  };

  const handleRemoveTripCity = (cityName: string) => {
    if (!activeTrip) return;
    const cur = getTripCities(activeTrip);
    if (cur.length <= 1) return;
    const nextCities = cur.filter((c) => c !== cityName);
    updateActiveTrip((prev) => ({
      ...prev,
      city: nextCities[0],
      cities: nextCities,
    }));
    if (searchScopeCity === cityName) {
      setSearchScopeCity('all');
    }
  };

  const handleSyncAirportToItinerary = async (
    direction: 'outbound' | 'return',
    flight: FlightInfo
  ) => {
    if (!activeTrip || activeTrip.days.length === 0) return;

    const isTrain = isTrainTransport(flight);
    const targetAirportName =
      direction === 'outbound' ? flight.arrAirport : flight.depAirport;
    const targetIata = direction === 'outbound' ? flight.arrIata : flight.depIata;
    const targetCity = direction === 'outbound' ? flight.arrCity : flight.depCity;
    const targetTerminal =
      direction === 'outbound' ? flight.arrTerminal : flight.depTerminal;
    const targetCore = stripStationSuffix(targetAirportName);

    // 1. Check if matching airport or train station already exists in trip.places
    let airportPlace = activeTrip.places.find(
      (p) =>
        p.category === 'transport_hub' &&
        (p.name.includes(targetAirportName) ||
          targetAirportName.includes(p.name) ||
          (isTrain &&
            targetCore.length >= 2 &&
            stripStationSuffix(p.name).includes(targetCore)) ||
          (targetIata && p.name.includes(targetIata)))
    );

    let nextPlaces = [...activeTrip.places];

    if (!airportPlace) {
      // Resolve GCJ-02 coordinates from built-in hub DB or AMap search
      let lng: number | undefined;
      let lat: number | undefined;
      let address = targetCity;

      if (isTrain) {
        const dbStation = findTrainStationByName(targetAirportName);
        if (dbStation) {
          lng = dbStation.lng;
          lat = dbStation.lat;
          address = `${dbStation.city} · ${dbStation.name}`;
        }
      } else {
        const dbAirport =
          (targetIata ? findAirportByIata(targetIata) : undefined) ||
          findAirportByNameKeyword(targetAirportName);
        if (dbAirport) {
          lng = dbAirport.lng;
          lat = dbAirport.lat;
          address = `${dbAirport.city} · ${dbAirport.name}`;
        }
      }

      if (lng === undefined || lat === undefined) {
        const res = await searchPois(
          targetAirportName,
          targetCity || activeTrip.city,
          config,
          false
        );
        if (res.items[0]) {
          lng = res.items[0].lng;
          lat = res.items[0].lat;
          address = res.items[0].address || address;
        }
      }

      if (lng === undefined || lat === undefined) {
        lng = activeTrip.centerLng;
        lat = activeTrip.centerLat;
      }

      const displayName =
        !isTrain && targetTerminal
          ? `${targetAirportName} ${targetTerminal}`
          : targetAirportName;
      const daySuffix =
        flight.arriveDayDiff && flight.arriveDayDiff > 0
          ? `(+${flight.arriveDayDiff}天)`
          : '';
      const seatPart = flight.seatInfo ? ` · ${flight.seatInfo}` : '';
      const gatePart = flight.depTerminal ? `(${flight.depTerminal})` : '';
      const flightMemo = isTrain
        ? direction === 'outbound'
          ? `去程${flight.airline || '火车'} ${flight.flightNo} ${flight.depTime || ''} ${flight.depAirport}${gatePart} → ${flight.arrTime || ''}${daySuffix} 抵达${seatPart}`
          : `返程${flight.airline || '火车'} ${flight.flightNo} ${flight.depTime || ''} 发车${gatePart} → ${flight.arrTime || ''}${daySuffix} 抵达 ${flight.arrAirport}${seatPart}`
        : direction === 'outbound'
        ? `去程航班 ${flight.flightNo} (${flight.airline}) ${flight.depTime || ''} ${flight.depAirport}${flight.depTerminal || ''} → ${flight.arrTime || ''} 抵达`
        : `返程航班 ${flight.flightNo} (${flight.airline}) ${flight.depTime || ''} 起飞 → ${flight.arrTime || ''} 抵达 ${flight.arrAirport}${flight.arrTerminal || ''}`;

      airportPlace = {
        id: `p_${isTrain ? 'station' : 'airport'}_${Date.now()}_${direction}`,
        name: displayName,
        category: 'transport_hub',
        priority: 'confirmed',
        lng,
        lat,
        address,
        district: targetCity,
        visitMinutes: isTrain ? 15 : 30,
        cost: 0,
        bookingRequired: false,
        bookingNote: '',
        openingHours: '全天开放',
        notes: flightMemo,
        sourceUrl: '',
        images: [],
        createdAt: Date.now(),
      };
      nextPlaces = [airportPlace, ...nextPlaces];
    }

    const targetDay =
      direction === 'outbound'
        ? activeTrip.days[0]
        : activeTrip.days[activeTrip.days.length - 1];

    const timeSlot =
      direction === 'outbound'
        ? flight.arrTime
          ? `${flight.arrTime} 抵达`
          : '抵达'
        : flight.depTime
        ? `${flight.depTime} ${isTrain ? '发车' : '起飞'}`
        : '返程';

    let nextStops = [...targetDay.stops];
    if (direction === 'outbound') {
      if (nextStops[0]?.placeId === airportPlace.id) {
        nextStops[0] = { ...nextStops[0], timeSlot };
      } else {
        nextStops = [
          {
            id: `st_${Date.now()}_arr`,
            placeId: airportPlace.id,
            timeSlot,
          },
          ...nextStops,
        ];
      }
    } else {
      const lastIdx = nextStops.length - 1;
      if (lastIdx >= 0 && nextStops[lastIdx].placeId === airportPlace.id) {
        nextStops[lastIdx] = { ...nextStops[lastIdx], timeSlot };
      } else {
        nextStops = [
          ...nextStops,
          {
            id: `st_${Date.now()}_dep`,
            placeId: airportPlace.id,
            timeSlot,
          },
        ];
      }
    }

    const nextDay: TripDay = { ...targetDay, stops: nextStops };
    const segs = await rebuildDaySegments(
      nextDay,
      nextPlaces,
      activeTrip.city,
      config
    );

    updateActiveTrip((prev) => ({
      ...prev,
      places: nextPlaces,
      days: prev.days.map((d) =>
        d.id === targetDay.id ? { ...nextDay, segments: segs } : d
      ),
    }));
    setSelectedPlaceId(airportPlace.id);
  };

  const handleImportTripsList = (source: TripPlan[], openEditor = false) => {
    // Imported files can come from another account. Record ids are globally unique.
    const imported = source.map((trip, i) => ({ ...trip, id: `trip_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 10)}` }));
    if (imported.length === 0) return;
    setTrips((prev) => [...imported, ...prev]);
    setActiveTripId(imported[0].id);
    setFocusedDayId('all');
    setSelectedPlaceId(null);
    if (openEditor) {
      navigate(`/trip/${encodeURIComponent(imported[0].id)}`);
    }
  };

  const handleHeaderImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = parseImportedTripsJson(
          String(reader.result || ''),
          new Set(trips.map((t) => t.id))
        );
        handleImportTripsList(imported, true);
        setShowTripMenu(false);
      } catch (err) {
        alert(err instanceof Error ? err.message : '导入 JSON 失败');
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleSignOut = async () => {
    await flushPersistToDb(trips, activeTripId);
    if (syncRef.current.changes(trips) && !window.confirm('还有未保存的行程修改，退出会丢失这些修改。确定退出？')) return;
    syncRef.current = new TripSync([], {});
    await logoutSession();
    setShowAccountModal(false);
    setCurrentUser(null);
    setTrips([]);
    setActiveTripId('');
    setAuthLocked(true);
    setHydrated(false);
    navigate('/', { replace: true });
  };

  if (authChecking) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center bg-slate-50 text-slate-600 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-orange-500" />
        <span className="text-sm font-semibold">正在检查登录状态...</span>
      </div>
    );
  }

  // Visiting /invite/:code while logged out (or even while logged in to switch/accept) shows the invite gate
  if (authLocked || routeInviteCode) {
    return (
      <AccessGateModal
        misconfigured={authMisconfigured}
        needsSetup={needsSetup}
        setupRequiresAccessCode={setupRequiresAccessCode}
        legacyTripCount={legacyTripCount}
        oauthProviders={oauthProviders}
        inviteCode={routeInviteCode}
        initialError={authGateError}
        onUnlocked={(user) => {
          setCurrentUser(user);
          setNeedsSetup(false);
          setAuthMisconfigured(false);
          setAuthGateError('');
          setAuthLocked(false);
          if (routeInviteCode) {
            navigate('/', { replace: true });
          }
          void loadWorkspaceState();
        }}
        onExitInvite={() => {
          navigate('/', { replace: true });
        }}
      />
    );
  }

  if (dbLoadError) {
    return (
      <div className="min-h-dvh w-screen flex items-center justify-center tripmap-ambient-bg p-4">
        <Glass intensity="thick" className="max-w-md w-full rounded-3xl p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/12 border border-rose-500/20 text-rose-600 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-extrabold text-slate-900">
              读取 Prisma Postgres 数据库失败
            </h1>
            <p className="text-xs text-rose-700 bg-rose-50/80 border border-rose-200 rounded-xl px-3 py-2 break-words">
              {dbLoadError}
            </p>
            <p className="text-xs text-slate-600">
              当前模式仅从云端数据库读写，不使用本地兜底文件。请检查数据库连接后重试。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadWorkspaceState()}
            className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            重试连接数据库
          </button>
        </Glass>
      </div>
    );
  }

  if (!hydrated) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-slate-700">
        <Glass variant="liquid" className="px-5 py-3 rounded-2xl flex items-center gap-2.5">
          <Loader2 className="w-5 h-5 animate-spin text-orange-500" />
          <span className="text-sm font-semibold">正在从数据库加载 TripMap 行程...</span>
        </Glass>
      </div>
    );
  }

  const isAdmin = currentUser?.role === 'admin';

  const accountModalNode = currentUser ? (
    <AccountModal
      isOpen={showAccountModal}
      user={currentUser}
      oauthProviders={oauthProviders}
      initialTab={accountModalTab}
      onClose={() => setShowAccountModal(false)}
      onUserUpdated={(nextUser) => setCurrentUser(nextUser)}
      onLogout={handleSignOut}
    />
  ) : null;

  const saveNotice = dbSaveError && (
    <div role="alert" className="flex flex-wrap items-center gap-2 bg-rose-50 text-rose-900 px-3 py-2 text-xs rounded-xl shadow pointer-events-auto">
      <span className="flex-1 min-w-40">{dbSaveError} {syncRef.current.conflict && '已暂停自动保存。本机修改已保留，请核对后选择要保留的版本。'}</span>
      {syncRef.current.conflict ? (
        <>
          <button type="button" className="font-bold py-2" onClick={() => downloadAllTripsJson(trips, activeTripId)}>备份本地</button>
          <a className="font-bold py-2 underline" target="_blank" rel="noreferrer" href={location.pathname}>查看新版</a>
          <button type="button" disabled={resolving || busyEditing} className="font-bold py-2 disabled:opacity-50"
            onClick={() => void resolveConflict(false)}>{resolving ? '处理中…' : '载入云端版本'}</button>
          {syncRef.current.changes(trips) && (
            <button type="button" disabled={resolving || busyEditing} className="rounded-lg bg-rose-800 text-white p-2 font-bold disabled:opacity-50"
              onClick={() => void resolveConflict(true)}>用本机版本覆盖</button>
          )}
        </>
      ) : <button type="button" className="font-bold" onClick={() => void flushPersistToDb(trips, activeTripId)}>重试保存</button>}
    </div>
  );

  const sharedModals = (
    <>
      <AmapKeyModal
        isOpen={showKeyModal}
        initialTab={keyModalInitialTab}
        config={config}
        readOnly={!isAdmin}
        onClose={() => setShowKeyModal(false)}
        onSave={async (nextCfg) => {
          const saved = await saveAmapConfig(nextCfg);
          setConfig(saved);
        }}
      />

      <NewTripModal
        isOpen={showNewTripModal}
        config={config}
        onClose={() => setShowNewTripModal(false)}
        onCreateTrip={(newTrip) => {
          setTrips((prev) => [newTrip, ...prev]);
          setActiveTripId(newTrip.id);
          setSearchScopeCity('all');
          setFocusedDayId(newTrip.days[0]?.id || 'all');
          setSelectedPlaceId(null);
          navigate(`/trip/${encodeURIComponent(newTrip.id)}`);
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
          activeTripId={activeTripId}
          config={config}
          currentUser={currentUser}
          savingDb={savingDb}
          today={today}
          saveNotice={saveNotice}
          onOpenTrip={(tripId) => {
            setActiveTripId(tripId);
            setFocusedDayId('all');
            setSelectedPlaceId(null);
            navigate(`/trip/${encodeURIComponent(tripId)}`);
          }}
          onCreateNewTrip={() => setShowNewTripModal(true)}
          onImportTrips={(imported) => handleImportTripsList(imported, false)}
          onDuplicateTrip={(src) => {
            const copy: TripPlan = {
              ...JSON.parse(JSON.stringify(src)),
              id: `trip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: `${src.name} (副本)`,
              expenses: [],
              updatedAt: Date.now(),
            };
            setTrips((prev) => [copy, ...prev]);
            setActiveTripId(copy.id);
          }}
          onRenameTrip={(tripId, newName) => {
            setTrips((prev) =>
              prev.map((t) =>
                t.id === tripId ? { ...t, name: newName, updatedAt: Date.now() } : t
              )
            );
          }}
          onDeleteTrip={(tripId) => {
            setTrips((prev) => {
              const next = prev.filter((t) => t.id !== tripId);
              if (activeTripId === tripId) {
                setActiveTripId(next[0]?.id || '');
              }
              return next;
            });
          }}
          onLoadDemoTrip={() => {
            const demo = createSampleQuanzhouTrip();
            demo.id = `trip_${Date.now()}`;
            demo.updatedAt = Date.now();
            setTrips((prev) => [demo, ...prev]);
            setActiveTripId(demo.id);
          }}
          onOpenKeySettings={() => {
            setKeyModalInitialTab('amap');
            setShowKeyModal(true);
          }}
          onOpenAccountSettings={(tab = 'profile') => {
            setAccountModalTab(tab);
            setShowAccountModal(true);
          }}
        />
        {sharedModals}
      </Suspense>
    );
  }

  const expenseModalNode = expenseModalState ? (
    <Suspense fallback={null}>
      <ExpenseFormModal
        isOpen
        expense={expenseModalState.expense}
        prefill={expenseModalState.prefill}
        days={activeTrip.days}
        places={activeTrip.places}
        onClose={() => setExpenseModalState(null)}
        onCommit={async (saved) => {
          const previous = expenseModalState.expense;
          const sync = syncRef.current;
          if (!sync.has(activeTrip.id)) void flushPersistToDb(trips, activeTrip.id);
          const commit = sync.queue.then(async () => {
            if (sync !== syncRef.current || !sync.has(activeTrip.id)) throw new Error('请先保存新行程，再重试记账。');
            const result = await persistExpense(activeTrip.id, previous, saved);
            if (sync !== syncRef.current) return;
            if (!sync.acceptExpense(normalizeAlternatives(result.trip), result.previousVersion, result.version)) {
              sync.conflict = true;
              setDbSaveError('账目已保存，云端行程有更新。');
            }
            setTrips(list => list.map(t => t.id === activeTrip.id
              ? { ...t, expenses: result.trip.expenses } : t));
          });
          sync.queue = commit.catch(() => {});
          await commit;
        }}
      />
    </Suspense>
  ) : null;

  // Route calculations can finish after focus returns, before any trip has
  // changed in React. Keep the original version until all calculations settle.
  const editRoute = <Args extends unknown[]>(action: (...args: Args) => Promise<void>) =>
    async (...args: Args) => {
      setRouteEdits(n => n + 1);
      try {
        await action(...args);
      } finally {
        setRouteEdits(n => n - 1);
      }
    };

  const planningModals = (
    <>
      <DayPlannerModal
        isOpen={showAiPlannerModal}
        trip={activeTrip}
        config={config}
        userId={currentUser?.id || ''}
        initialDayId={aiPlannerDayId}
        onClose={() => setShowAiPlannerModal(false)}
        onOpenLlmSettings={() => {
          setShowAiPlannerModal(false);
          setKeyModalInitialTab('llm');
          setShowKeyModal(true);
        }}
        onSaveDefaultPrefs={async (planPrefs) => {
          const saved = await saveAmapConfig({ ...config, planPrefs });
          setConfig(saved);
        }}
        onApply={editRoute(handleApplyAiPlan)}
      />

      <BatchImportModal
        isOpen={showBatchModal}
        cities={tripCities}
        config={config}
        days={activeTrip.days}
        onClose={() => setShowBatchModal(false)}
        onImportPlaces={editRoute(handleBatchImportPlaces)}
      />

      <PlaceDetailModal
        isOpen={Boolean(editingPlaceState)}
        place={editingPlaceState?.place || null}
        isNew={editingPlaceState?.isNew}
        onClose={() => setEditingPlaceState(null)}
        onSave={handleSavePlaceModal}
        onDelete={editRoute(handleDeletePlace)}
      />

    </>
  );

  if (isMobile) {
    return (
      <Suspense fallback={lazyFallback}>
        {routeEdits > 0 && <div className="fixed inset-0 z-[3000] bg-slate-900/20 grid place-items-center"><span className="rounded-full bg-white p-4 text-sm">正在更新路线…</span></div>}
        <MobileTripViewer
          today={today}
          saveNotice={saveNotice}
          saving={savingDb}
          config={config}
          onPick={editRoute(handleMapPickPoint)}
          onBatch={() => setShowBatchModal(true)}
          onPlan={id => {
            setAiPlannerDayId(id);
            setShowAiPlannerModal(true);
          }}
          onAddDay={handleAddDay}
          onDate={(id, date) => updateActiveTrip(t => ({
            ...t,
            startDate: t.days[0]?.id === id ? date : t.startDate,
            days: t.days.map(d => d.id === id ? { ...d, date } : d),
          }))}
          onAdd={editRoute(handleAddSearchResult)}
          onSchedule={editRoute(handleQuickAddPlaceToDay)}
          onEditPlace={place => setEditingPlaceState({ place, isNew: false })}
          onMove={editRoute(handleMoveStopOrder)}
          onTransfer={editRoute((fromDayId: string, stopId: string, day: TripDay) =>
            handleDropItemToDay({ type: 'day_stop', fromDayId, stopId }, day.id, day.stops.length))}
          onRemove={editRoute(handleRemoveStop)}
          onPatch={(day, id, patch) => updateActiveTrip(t => ({
            ...t,
            days: t.days.map(d => d.id === day ? {
              ...d, stops: d.stops.map(stop => stop.id === id ? { ...stop, ...patch } : stop),
            } : d),
          }))}
          key={JSON.stringify([currentUser?.id, activeTrip.id])}
          userId={currentUser?.id || ''}
          trip={activeTrip}
          trips={trips}
          focusedDayId={focusedDayId}
          selectedPlaceId={selectedPlaceId}
          onBackHome={() => navigate('/')}
          onSwitchTrip={(tripId) => {
            setActiveTripId(tripId);
            setFocusedDayId('all');
            setSelectedPlaceId(null);
            navigate(`/trip/${encodeURIComponent(tripId)}`);
          }}
          onChangeFocusedDay={setFocusedDayId}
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
      </Suspense>
    );
  }

  const activeTargetDay =
    activeTrip.days.find((d) => d.id === focusedDayId) || activeTrip.days[0];

  // Compute unobstructed left & top offsets for full-bleed map overlays
  const mapLeftInsetPx = (() => {
    let w = 0;
    if (!isTablet && showPoolColumn) w += 254;
    if (showWorkbenchColumn) w += isTablet ? 358 : 402;
    return w > 0 ? w + 12 : 0;
  })();
  const mapTopInsetPx = dbSaveError ? 114 : 76;

  return (
    <Suspense fallback={lazyFallback}>
      <div className="tripmap-workspace relative h-dvh w-screen overflow-hidden bg-slate-200">
      <input
        ref={headerImportInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleHeaderImportJsonFile}
        className="hidden"
      />

      {preview && preview.trip === activeTrip && (
        <Suspense fallback={null}>
          <RoutePreview trip={activeTrip} config={config} day={preview.day} place={preview.place}
            onClose={() => setPreview(null)}
            onApply={after => {
              const before = activeTrip.days.find(d => d.id === after.id);
              if (!before) return;
              updateActiveTrip(prev => prev !== activeTrip ? prev : {
                ...prev, days: prev.days.map(d => d === before ? after : d),
              });
              setUndo({ before, after, places: activeTrip.places });
              setPreview(null);
              setFocusedDayId(after.id);
            }} />
        </Suspense>
      )}
      {undo && activeTrip.places === undo.places && activeTrip.days.includes(undo.after) && (
        <button type="button" className="absolute bottom-5 right-5 z-[800] rounded-full bg-slate-900 px-4 py-2 text-sm text-white shadow-lg"
          onClick={() => {
            updateActiveTrip(prev => prev.places !== undo.places ? prev : {
              ...prev, days: prev.days.map(d => d === undo.after ? undo.before : d),
            });
            setUndo(null);
          }}>撤销 D{undo.after.dayNumber} 路线调整</button>
      )}

      {/* FULL-BLEED INTERACTIVE MAP CANVAS AS LIVE BACKDROP */}
      <div className="absolute inset-0 z-0">
        <TripMapCanvas
          trip={activeTrip}
          focusedDayId={focusedDayId}
          selectedPlaceId={selectedPlaceId}
          flyTarget={flyTarget}
          pickMode={pickMode}
          leftInsetPx={mapLeftInsetPx}
          topInsetPx={mapTopInsetPx}
          onTogglePickMode={() => setPickMode(!pickMode)}
          onMapPickPoint={editRoute(handleMapPickPoint)}
          onSelectPlace={setSelectedPlaceId}
          onEditPlace={(place) =>
            setEditingPlaceState({ place, isNew: false })
          }
          onQuickAddToDay={editRoute(handleQuickAddPlaceToDay)}
          onToggleHotelCircle={(placeId, km) =>
            updateActiveTrip((prev) => ({
              ...prev,
              places: prev.places.map((p) => {
                if (p.id !== placeId) return p;
                const cur = p.radiusCircles || [];
                const next = cur.includes(km)
                  ? cur.filter((x) => x !== km)
                  : [...cur, km].sort();
                return { ...p, radiusCircles: next };
              }),
            }))
          }
        />
      </div>

      {/* TOP FLOATING STACK: OPTIONAL DB ERROR + LIQUID GLASS NAVIGATION & SEARCH BAR */}
      <div className="absolute top-3 left-3 right-3 z-[1200] flex flex-col gap-2 pointer-events-none">
        {saveNotice}

        <Glass
          variant="liquid"
          className="pointer-events-auto h-13 rounded-2xl px-3 flex items-center justify-between gap-2.5"
        >
          {/* Brand + Home + Panel Toggles + Trip Switcher */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              title="返回行程管理主页"
              className="px-2.5 py-1.5 rounded-full glass-btn text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Home className="w-3.5 h-3.5 text-[#4A6FA5]" />
              <span className="hidden xl:inline">主页</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPoolColumn(!showPoolColumn)}
              title={showPoolColumn ? '收起候选池面板' : '展开候选池面板'}
              className={`p-1.5 rounded-full cursor-pointer ${
                showPoolColumn ? 'glass-btn-active' : 'glass-btn'
              }`}
            >
              {showPoolColumn ? (
                <PanelLeftClose className="w-4 h-4" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowWorkbenchColumn(!showWorkbenchColumn)}
              title={showWorkbenchColumn ? '收起排程面板（全屏看地图）' : '展开每日排程面板'}
              className={`px-2 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                showWorkbenchColumn ? 'glass-btn-active' : 'glass-btn'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">排程</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/')}
              className="flex items-center gap-1.5 cursor-pointer pl-0.5"
              title="返回行程主页"
            >
              <img src="/tripmap.svg" alt="返回行程主页" className="size-7" />
            </button>

            {/* Trip Selector Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowTripMenu(!showTripMenu)}
                className="px-2.5 py-1.5 rounded-full glass-btn text-xs font-semibold flex items-center gap-1.5 max-w-[180px] cursor-pointer"
              >
                <span className="truncate">{activeTrip.name} · {tripPhase(activeTrip.days, today).label}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>

              {showTripMenu && (
                <Glass
                  intensity="thick"
                  className="absolute left-0 top-11 w-76 rounded-2xl p-2 z-[1500] space-y-1"
                >
                  <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-bold text-slate-500">
                    <span>我的旅行方案 ({trips.length})</span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowTripMenu(false);
                        navigate('/');
                      }}
                      className="text-orange-600 hover:underline cursor-pointer"
                    >
                      全部管理 →
                    </button>
                  </div>
                  {trips.map((t) => (
                    <div
                      key={t.id}
                      className={`flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer transition ${
                        t.id === activeTrip.id
                          ? 'bg-orange-500/14 text-orange-950 font-bold'
                          : 'hover:bg-white/70 text-slate-700'
                      }`}
                      onClick={() => {
                        setActiveTripId(t.id);
                        setFocusedDayId('all');
                        setSelectedPlaceId(null);
                        setShowTripMenu(false);
                        navigate(`/trip/${encodeURIComponent(t.id)}`);
                      }}
                    >
                      <div className="truncate pr-2">
                        <div>{t.name}</div>
                        <div className="text-[10px] text-slate-500 font-normal">
                          📍 {formatTripCitiesLabel(getTripCities(t))} · {t.days.length}天 ·{' '}
                          {t.places.length}个地点
                        </div>
                      </div>
                      {trips.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const next = trips.filter((x) => x.id !== t.id);
                            setTrips(next);
                            if (activeTrip.id === t.id) {
                              const fallback = next[0];
                              setActiveTripId(fallback?.id || '');
                              if (fallback) {
                                navigate(`/trip/${encodeURIComponent(fallback.id)}`);
                              } else {
                                navigate('/');
                              }
                            }
                          }}
                          className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}

                  <div className="border-t border-slate-900/8 pt-1.5 mt-1 grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowTripMenu(false);
                        setShowNewTripModal(true);
                      }}
                      className="px-2.5 py-2 rounded-xl text-xs font-bold bg-orange-600 hover:bg-orange-700 text-white flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5" /> 新建行程
                    </button>
                    <button
                      type="button"
                      onClick={() => headerImportInputRef.current?.click()}
                      className="px-2.5 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" /> 导入 JSON
                    </button>
                  </div>
                </Glass>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowNewTripModal(true)}
              className="px-2.5 py-1.5 rounded-full glass-btn text-xs font-semibold hidden xl:inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#4A6FA5]" /> 新建
            </button>
          </div>

          {/* Center Search + Batch Xiaohongshu Import */}
          <div
            ref={searchBoxRef}
            className="flex-1 max-w-xl flex items-center gap-2 relative"
          >
            <form
              onSubmit={handleRunSearch}
              className="flex-1 flex items-center bg-white/46 focus-within:bg-white/80 focus-within:ring-2 focus-within:ring-[#4A6FA5]/20 border border-white/75 rounded-full px-3 py-1 transition"
            >
              <button
                type="button"
                onClick={() => {
                  setShowSearchDropdown(false);
                  setShowCityPopover(!showCityPopover);
                }}
                title="切换搜索城市视野或增删目的地城市（支持 1～5 个）"
                className="flex items-center gap-1 pr-2 mr-2 border-r border-slate-900/10 text-xs font-semibold text-slate-700 hover:text-[#2E4D7B] shrink-0 cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5 text-[#4A6FA5]" />
                <span className="max-w-[96px] truncate">
                  {searchScopeCity !== 'all'
                    ? searchScopeCity
                    : tripCities.length === 1
                    ? tripCities[0]
                    : `全部(${tripCities.length}城)`}
                </span>
                <ChevronDown className="w-3 h-3 text-slate-400" />
              </button>

              <input
                type="text"
                value={searchQuery}
                onFocus={() => {
                  setShowCityPopover(false);
                  if (searchResults.length > 0) setShowSearchDropdown(true);
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`在${
                  searchScopeCity !== 'all'
                    ? searchScopeCity
                    : formatTripCitiesLabel(tripCities)
                }搜景点、酒店、机场、美食...`}
                className="flex-1 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none py-1"
              />

              <button
                type="submit"
                disabled={searching}
                className="px-2.5 py-1 rounded-full glass-btn-active text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                搜索
              </button>
            </form>

            <button
              type="button"
              onClick={() => setShowBatchModal(true)}
              className="px-3 py-1.5 rounded-full glass-btn text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#4A6FA5]" />
              <span>粘贴攻略识点</span>
            </button>

            {/* Multi-City Scope & 1..5 Cities Manager Popover */}
            {showCityPopover && (
              <Glass
                intensity="thick"
                className="absolute left-0 top-12 w-[360px] rounded-2xl p-3.5 z-[1650] space-y-3"
              >
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-800">
                  📍 目的地城市管理 ({tripCities.length}/5)
                </span>
                <span className="text-[10px] text-slate-400">
                  点击城市可飞跃地图并限定搜索
                </span>
              </div>

              {/* Scope Selector + Fly Buttons */}
              <div className="flex flex-wrap gap-1.5">
                {tripCities.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchScopeCity('all');
                      setShowCityPopover(false);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                      searchScopeCity === 'all'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    🌏 全部联搜 ({tripCities.length}城)
                  </button>
                )}

                {tripCities.map((c, idx) => {
                  const isScoped =
                    searchScopeCity === c ||
                    (tripCities.length === 1 && searchScopeCity === 'all');
                  return (
                    <div
                      key={c}
                      className={`inline-flex items-center rounded-lg border text-xs font-bold overflow-hidden ${
                        isScoped
                          ? 'bg-orange-600 text-white border-orange-600'
                          : 'bg-orange-50/70 text-orange-900 border-orange-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          void handleFlyToCity(c);
                          setShowCityPopover(false);
                        }}
                        className="px-2.5 py-1 hover:opacity-90 cursor-pointer"
                        title={`将地图视野移动到${c}并优先搜${c}`}
                      >
                        {idx + 1}. {c}
                      </button>
                      {tripCities.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveTripCity(c);
                          }}
                          title="从本行程移除该城市"
                          className={`px-1.5 py-1 border-l cursor-pointer ${
                            isScoped
                              ? 'border-orange-400 hover:bg-black/15 text-white'
                              : 'border-orange-200 hover:bg-orange-200/60 text-orange-700'
                          }`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Add 2nd..5th City */}
              {tripCities.length < 5 ? (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={newCityInput}
                      onChange={(e) => setNewCityInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddTripCity(newCityInput);
                        }
                      }}
                      placeholder={`添加第 ${tripCities.length + 1} 个目的地城市（最多5个）...`}
                      className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                    />
                    <button
                      type="button"
                      disabled={!newCityInput.trim()}
                      onClick={() => void handleAddTripCity(newCityInput)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                    >
                      + 添加
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {CHINA_HOT_CITIES.filter(
                      (hc) => !tripCities.includes(hc.name)
                    )
                      .slice(0, 10)
                      .map((hc) => (
                        <button
                          key={hc.name}
                          type="button"
                          onClick={() => void handleAddTripCity(hc.name)}
                          className="px-2 py-0.5 rounded bg-slate-100 hover:bg-orange-100 hover:text-orange-800 text-[11px] text-slate-600 transition cursor-pointer"
                        >
                          +{hc.name}
                        </button>
                      ))}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-amber-800 bg-amber-50/80 px-2.5 py-1.5 rounded-lg">
                  已选满 5 个目的地城市（如需替换可先点城市右侧 × 移除）
                </div>
              )}
            </Glass>
          )}

          {/* Search Results Dropdown */}
          {showSearchDropdown && (
            <Glass
              intensity="thick"
              className="absolute left-0 right-0 top-12 rounded-2xl p-3 z-[1600] max-h-[420px] overflow-y-auto space-y-2"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-500 px-1">
                <span>
                  搜索结果 ({searchResults.length})
                  {!hasAmapKey && ' · 当前为免Key基础搜索'}
                </span>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cityLimitOnly}
                    onChange={(e) => setCityLimitOnly(e.target.checked)}
                    className="rounded accent-orange-600"
                  />
                  仅限所选城市内
                </label>
              </div>

              {searchNotice && (
                <div className="text-xs bg-amber-50 border border-amber-200 text-amber-900 p-2.5 rounded-xl">
                  {searchNotice}
                </div>
              )}

              {searchResults.map((poi) => {
                const meta = CATEGORY_META[poi.category];
                return (
                  <div
                    key={poi.id}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl hover:bg-slate-50 border border-slate-100 transition"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <CategoryIcon category={poi.category} className="w-3.5 h-3.5 text-[#4A6FA5] shrink-0" />
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          {poi.name}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-white/60 border border-white/75 text-slate-500 shrink-0">
                          {meta.shortLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {poi.district} {poi.address}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleAddSearchResult(poi, null)}
                        className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
                      >
                        +候选池
                      </button>
                      {activeTargetDay && (
                        <button
                          type="button"
                          onClick={() =>
                            editRoute(handleAddSearchResult)(poi, activeTargetDay.id)
                          }
                          className="px-2.5 py-1 rounded-lg text-xs font-bold text-white cursor-pointer"
                          style={{ backgroundColor: activeTargetDay.color }}
                        >
                          +Day {activeTargetDay.dayNumber}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </Glass>
          )}
        </div>

        {/* Right Actions: Unified Soft Optical Glass Pills + Single Soft Mist-Blue Primary CTA */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowFlightModal(true)}
            className="px-2.5 py-1.5 rounded-full glass-btn text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            title="设置行程出发城市、往返机票或火车票时刻"
          >
            {isTrainTransport(
              activeTrip.outboundFlight || activeTrip.returnFlight
            ) ? (
              <TrainFront className="w-3.5 h-3.5 text-[#4A6FA5]" />
            ) : (
              <PlaneTakeoff className="w-3.5 h-3.5 text-[#4A6FA5]" />
            )}
            <span>{activeTrip.departureCity || '上海'}出发</span>
            {activeTrip.outboundFlight?.flightNo && (
              <span className="hidden xl:inline text-[11px] px-1.5 py-0.2 rounded-full bg-[#4A6FA5]/12 text-[#2E4D7B] font-mono">
                {activeTrip.outboundFlight.flightNo}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setAiPlannerDayId(
                focusedDayId !== 'all' ? focusedDayId : activeTrip.days[0]?.id || ''
              );
              setShowAiPlannerModal(true);
            }}
            className="px-2.5 py-1.5 rounded-full glass-btn text-xs font-semibold flex items-center gap-1 cursor-pointer"
            title={
              isLlmConfigured(config)
                ? `当前模型：${config.llmModel}，点击用 AI 规划行程`
                : '使用 AI 规划当日空白时段与交通方式'
            }
          >
            <Sparkles className="w-3.5 h-3.5 text-[#4A6FA5]" />
            <span className="hidden lg:inline">AI 规划</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setKeyModalInitialTab('amap');
              setShowKeyModal(true);
            }}
            className="px-2.5 py-1.5 rounded-full glass-btn text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                hasAmapKey ? 'bg-emerald-500' : 'bg-[#B8925A]'
              }`}
            />
            <KeyRound className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden md:inline">
              {hasAmapKey ? (isAdmin ? '高德已连接' : '共享服务') : 'API 配置'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            className="px-3.5 py-1.5 rounded-full glass-btn-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>导出行程单</span>
          </button>

          {currentUser && (
            <button
              type="button"
              onClick={() => {
                setAccountModalTab('profile');
                setShowAccountModal(true);
              }}
              title={`${currentUser.displayName} (@${currentUser.username}) · 账号与邀请管理`}
              className="pl-1 pr-2.5 py-1 rounded-full glass-btn text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {currentUser.avatarUrl ? (
                <img
                  src={currentUser.avatarUrl}
                  alt={currentUser.displayName}
                  className="w-5 h-5 rounded-full object-cover border border-white/80"
                />
              ) : (
                <span className="w-5 h-5 rounded-full bg-[#4A6FA5] text-white text-[10px] font-bold flex items-center justify-center">
                  {currentUser.displayName.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="hidden 2xl:inline max-w-[76px] truncate text-slate-800">
                {currentUser.displayName}
              </span>
            </button>
          )}
        </div>
        </Glass>
      </div>

      {/* FLOATING FROSTED SIDE PANELS OVER FULL-BLEED MAP */}
      {showPoolColumn && isTablet && (
        <div
          className="absolute inset-0 z-[1050] bg-slate-900/20"
          onClick={() => setShowPoolColumn(false)}
        />
      )}

      <div
        className="absolute bottom-3 left-3 z-[900] flex items-stretch gap-2.5 pointer-events-none"
        style={{ top: `${mapTopInsetPx}px` }}
      >
        {showPoolColumn && (
          <div
            className={
              isTablet
                ? 'fixed left-3 bottom-3 z-[1100] pointer-events-auto'
                : 'h-full shrink-0 pointer-events-auto'
            }
            style={isTablet ? { top: `${mapTopInsetPx}px` } : undefined}
          >
            <PlacePoolPanel
              places={activeTrip.places}
              days={activeTrip.days}
              focusedDayId={focusedDayId}
              selectedPlaceId={selectedPlaceId}
              onSelectPlace={(pid) => setSelectedPlaceId(pid)}
              onEditPlace={(place) =>
                setEditingPlaceState({ place, isNew: false })
              }
              onTogglePriority={(placeId) =>
                updateActiveTrip((prev) => ({
                  ...prev,
                  places: prev.places.map((p) =>
                    p.id === placeId
                      ? {
                          ...p,
                          priority:
                            p.priority === 'confirmed' ? 'candidate' : 'confirmed',
                        }
                      : p
                  ),
                }))
              }
              onInsert={(place, day) => setPreview({ trip: activeTrip, place, day })}
              onAddPlaceToDay={editRoute(handleQuickAddPlaceToDay)}
              onOpenBatchModal={() => setShowBatchModal(true)}
            />
          </div>
        )}

        {showWorkbenchColumn && (
          <div className="h-full shrink-0 pointer-events-auto">
            <ItineraryWorkbench
              trip={activeTrip}
              focusedDayId={focusedDayId}
              onChangeFocusedDay={setFocusedDayId}
              onSelectPlace={(pid) => setSelectedPlaceId(pid)}
              onEditPlace={(place) => setEditingPlaceState({ place, isNew: false })}
              onInsert={(place, day) => setPreview({ trip: activeTrip, place, day })}
              onOptimize={day => setPreview({ trip: activeTrip, day })}
              onAddDay={handleAddDay}
              onDeleteDay={handleDeleteDay}
              onUpdateDayMeta={(dayId, patch) =>
                updateActiveTrip((prev) => ({
                  ...prev,
                  days: prev.days.map((d) =>
                    d.id === dayId ? { ...d, ...patch } : d
                  ),
                }))
              }
              onDropItemToDay={editRoute(handleDropItemToDay)}
              onMoveStopOrder={editRoute(handleMoveStopOrder)}
              onRemoveStop={editRoute(handleRemoveStop)}
              onUpdateStopTimeSlot={(dayId, stopId, timeSlot) =>
                updateActiveTrip((prev) => ({
                  ...prev,
                  days: prev.days.map((d) =>
                    d.id === dayId
                      ? {
                          ...d,
                          stops: d.stops.map((s) =>
                            s.id === stopId ? { ...s, timeSlot, aiPlanned: false } : s
                          ),
                        }
                      : d
                  ),
                }))
              }
              onChangeSegmentMode={editRoute(handleChangeSegmentMode)}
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
              onRefreshAllRealRoutes={handleRefreshAllRealRoutes}
              refreshingRoutes={refreshingRoutes}
              hasAmapKey={hasAmapKey}
              onToggleHotelCircle={(placeId, km) =>
                updateActiveTrip((prev) => ({
                  ...prev,
                  places: prev.places.map((p) => {
                    if (p.id !== placeId) return p;
                    const cur = p.radiusCircles || [];
                    const next = cur.includes(km)
                      ? cur.filter((x) => x !== km)
                      : [...cur, km].sort();
                    return { ...p, radiusCircles: next };
                  }),
                }))
              }
              onSetHotelAsDayEndpoint={editRoute(handleSetHotelAsDayEndpoint)}
              onUpdateTravelersCount={(count) =>
                updateActiveTrip((prev) => ({ ...prev, travelersCount: count }))
              }
              config={config}
              onOpenFlightManager={() => setShowFlightModal(true)}
              onOpenAiPlanner={(dayId) => {
                setAiPlannerDayId(dayId || activeTrip.days[0]?.id || '');
                setShowAiPlannerModal(true);
              }}
              onOpenAddExpense={(prefill) =>
                setExpenseModalState({ expense: null, prefill: prefill || null })
              }
              onOpenEditExpense={(expense) =>
                setExpenseModalState({ expense, prefill: null })
              }
            />
          </div>
        )}
      </div>

      {/* MODALS */}
      {sharedModals}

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
        onSyncAirportToItinerary={editRoute(handleSyncAirportToItinerary)}
        onOpenApiKeySettings={(tab) => {
          setKeyModalInitialTab(tab);
          setShowKeyModal(true);
        }}
      />

      {planningModals}

      <ExportItineraryModal
        isOpen={showExportModal}
        trip={activeTrip}
        existingTripIds={new Set(trips.map((t) => t.id))}
        onClose={() => setShowExportModal(false)}
        onImportTripJson={(imported) => {
          handleImportTripsList(imported, true);
        }}
      />

      {expenseModalNode}
      </div>
    </Suspense>
  );
}
export default App;
