import { Button, Dropdown, Spinner, Surface, ToggleButton, toast } from '@heroui/react';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { Segments } from '@/components/ui/ChoiceGroup';
import { useBeijingDate } from './hooks/useBeijingDate';
import { useAuth } from './hooks/useAuth';
import { CityCover } from './components/ui/CityCover';
import { useTripStore } from './hooks/useTripStore';
import { AUTH_REQUIRED_EVENT } from './services/http';
import type { MicroChange } from '../server/schemas';
import { beijingTime } from './utils/nextStop';
import { type PlanBPreset, planBPresets } from './utils/planning';
import type { DayWeatherSummary } from './utils/scheduleGuard';
import type React from 'react';
import { lazy, startTransition, Suspense, useOptimistic, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  CalendarDays,
  ChevronDown,
  Compass,
  FolderPlus,
  ListChecks,
  PanelLeftOpen,
  PlaneTakeoff,
  RefreshCw,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import {
  isTrainTransport,
  type AmapConfig,
  type DayStop,
  type FlightInfo,
  type PlaceItem,
  type RouteSegment,
  type SearchPoiResult,
  type TransportMode,
  type TripBookingItem,
  type TripChecklistGroup,
  type TripDay,
  type TripExpense,
  type TripPlan,
  type TripSettlement,
  type TripTransportLeg,
  type TripTraveler,
  type TripWorkspaceTab,
} from './types/trip';
import { applyMicroChange, prewarmTripVouchers } from './utils/offlineVault';
import {
  buildExpenseFromBooking,
  type ExpensePrefill,
} from './utils/expense';
import {
  fetchTripWeather,
  computeRouteSegment,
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
import type { DayApplyPayload } from './services/assistantTools';
import type { SmartImportResult } from './services/llmService';
import type { AssistantBridge } from './components/assistant/bridge';
import type { AssistantRequest } from './components/assistant/TripAssistant';
import { useViewport } from './hooks/useViewport';
import { compressImageForLlm } from './utils/imageCompress';
import { isLlmConfigured } from './services/llmService';
import {
  fetchAuthStatus,
  offlineUser,
  rememberOfflineUser,
  logoutSession,
} from './services/authService';
import { leaveSharedTrip } from './services/tripCollabService';
import { downloadAllTripsJson, readTripFile } from './utils/tripFiles';
import { generateTripId } from './utils/tripId';
import {
  buildTripPath,
  parseTripRoute,
  toDesktopTab,
  type TripRouteSection,
} from './utils/tripRoute';
import { resolveFocusedDayId } from './utils/tripPhase';
import { matchPath, useLocation, useNavigate } from 'react-router';

// Heavy views and modals are split into async chunks so the initial bundle stays small.
const AccessGateModal = lazy(() =>
  import('./components/AccessGateModal').then((m) => ({
    default: m.AccessGateModal,
  }))
);
const ConflictActions = lazy(() => import('./components/ConflictActions'));
const RoutePreview = lazy(() => import('./components/RoutePreview'));
const TripMapCanvas = lazy(() =>
  import('./components/TripMapCanvas').then((m) => ({ default: m.TripMapCanvas }))
);
const PlanDrag = lazy(() => import('./components/PlanDrag').then(m => ({ default: m.PlanDrag })));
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
const TripAssistant = lazy(() => import('./components/assistant/TripAssistant'));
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
const TransportsView = lazy(() =>
  import('./components/TransportsView').then((m) => ({
    default: m.TransportsView,
  }))
);
const BookingsView = lazy(() =>
  import('./components/BookingsView').then((m) => ({
    default: m.BookingsView,
  }))
);
const ListsView = lazy(() =>
  import('./components/ListsView').then((m) => ({
    default: m.ListsView,
  }))
);
const CostsView = lazy(() =>
  import('./components/CostsView').then((m) => ({
    default: m.CostsView,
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
  <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-[#5f6672] gap-2">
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
    matchPath('/invite/:inviteCode', location.pathname)?.params.inviteCode ?? null;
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
  const headerImportInputRef = useRef<HTMLInputElement | null>(null);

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
  const setWorkspaceTab = useCallback(
    (tab: TripWorkspaceTab) => {
      navigateToSection(tab);
    },
    [navigateToSection]
  );
  const [selectedDayId, setSelectedDayId] = useState<string | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [showPoolColumn, setShowPoolColumn] = useState(false);
  const [showWorkbenchColumn, setShowWorkbenchColumn] = useState(true);
  const [routeEdits, setRouteEdits] = useState(0);
  const [pickMode, setPickMode] = useState(false);
  const [refreshingRoutes, setRefreshingRoutes] = useState(false);

  // Instant search & multi-city scope state (hosted inside right PlacePoolPanel)
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScopeCity, setSearchScopeCity] = useState<string>('all');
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

  // Modals
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyModalInitialTab, setKeyModalInitialTab] = useState<'amap' | 'flight' | 'llm'>('amap');
  const [showFlightModal, setShowFlightModal] = useState(false);
  // The assistant stays mounted after its first opening so the conversation survives page switches.
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMounted, setAssistantMounted] = useState(false);
  const [assistantRunning, setAssistantRunning] = useState(false);
  const [assistantRequest, setAssistantRequest] = useState<AssistantRequest | null>(null);
  const clearAssistantRequest = useCallback(() => setAssistantRequest(null), []);
  const openAssistant = useCallback((request?: Omit<AssistantRequest, 'id'>) => {
    if (request) setAssistantRequest({ ...request, id: Date.now() });
    setAssistantMounted(true);
    setAssistantOpen(true);
  }, []);
  const [showTravelerModal, setShowTravelerModal] = useState(false);
  const [importReview, setImportReview] = useState<{ result: SmartImportResult; images: string[] } | null>(null);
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
    trip: TripPlan; day: TripDay; place?: PlaceItem;
  } | null>(null);
  const [undo, setUndo] = useState<{
    before: TripDay; after: TripDay; places: PlaceItem[];
  } | null>(null);
  const busyEditing = Boolean(routeEdits || refreshingRoutes || editingPlaceState || expenseModalState ||
    showTravelerModal || showNewTripModal || showBatchModal || showFlightModal || showExportModal || preview);
  const handleCloudInstalled = useCallback(() => { setUndo(null); setPreview(null); }, []);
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
        setAuthGateError('第三方认证失败，请先用密码登录并在账号设置中绑定第三方账号');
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
    return () => { cancelled = true; };
  }, [unlock, applyStatus, loadWorkspaceState, markCheckingDone, openAccountModal, setAuthGateError, setDbLoadError]);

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
    const canonicalSection: TripRouteSection = isMobile
      ? section
      : toDesktopTab(section);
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

  // ESC cancels pickMode or dropdowns
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        setPickMode(false);
        setShowSearchDropdown(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const routeTrip = routeTripId
    ? trips.find((t) => t.id === routeTripId) || null
    : null;
  const activeTrip = useMemo(() => {
    if (viewPage === 'editor' && routeTripId) return routeTrip;
    return trips.find((t) => t.id === activeTripId) || trips[0] || null;
  }, [viewPage, routeTripId, routeTrip, trips, activeTripId]);
  const focusedDayId = resolveFocusedDayId(activeTrip?.days ?? [], selectedDayId, isMobile ? today : undefined);

  useEffect(() => {
    if (!hydrated || !currentUser || !activeTrip || viewPage !== 'editor' || routeShareToken ||
        routeInviteCode || busyEditing || showKeyModal || showAccountModal) return;
    let cancelled = false;
    const paste = async (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || event.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"]') ||
          document.activeElement?.closest('input, textarea, select, [contenteditable]')) return;
      const files = Array.from(data.files).filter(file => file.type.startsWith('image/')).slice(0, 3);
      const text = data.getData('text/plain').trim();
      if (!files.length && text.length < 20) return;
      event.preventDefault();
      try {
        const images = await Promise.all(files.map(file => compressImageForLlm(file)));
        if (!cancelled && !document.querySelector('[role="dialog"]')) {
          openAssistant({
            text: text ? `请从下面的内容提取地点、交通和预订：\n${text}` : '请从截图中提取地点、交通和预订。',
            images, send: false,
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
  }, [hydrated, currentUser, activeTrip, viewPage, routeShareToken, routeInviteCode, busyEditing, showKeyModal, showAccountModal,
    openAssistant]);

  const [optimisticTrip, showMicroChange] = useOptimistic(
    activeTrip,
    (trip, change: MicroChange) => trip && currentUser ? applyMicroChange(trip, change, currentUser.id) : trip
  );

  useEffect(() => {
    if (!activeTrip || viewPage !== 'editor' || !hydrated || offlineMode || !('serviceWorker' in navigator)) return;
    let cancelled = false;
    const prewarm = () => { if (!cancelled) void prewarmTripVouchers(activeTrip, today); };
    if (navigator.serviceWorker.controller) prewarm();
    else navigator.serviceWorker.addEventListener('controllerchange', prewarm, { once: true });
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', prewarm);
    };
  }, [activeTrip, viewPage, today, hydrated, offlineMode]);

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

  const forecastStart = hasAmapKey && activeTrip?.days.some(day => {
    const offset = (Date.parse(day.date) - Date.parse(today)) / 86400000;
    return offset >= 0 && offset < 4;
  }) ? today : null;
  const weatherCities = tripCities.join(',');
  const [forecasts, setForecasts] = useState<Record<string, DayWeatherSummary[]>>({});
  useEffect(() => {
    setForecasts({});
    if (!forecastStart) return;
    let cancelled = false;
    void fetchTripWeather(weatherCities.split(',')).then(result => {
      if (!cancelled) setForecasts(result);
    });
    return () => { cancelled = true; };
  }, [weatherCities, forecastStart]);

  const weatherByDate = useMemo(() => {
    const byDate: Record<string, DayWeatherSummary> = {};
    if (!activeTrip || !forecastStart) return byDate;
    const places = new Map(activeTrip.places.map(p => [p.id, p]));
    for (const day of activeTrip.days) {
      let city: string | undefined;
      for (const stop of day.stops) {
        const place = places.get(stop.placeId);
        city = tripCities.find(c => place?.district?.includes(c) || place?.address?.includes(c));
        if (city) break;
      }
      const match = (name: string) => forecasts[name]?.find(f => f.date === day.date);
      const forecast = (city && match(city)) || match(tripCities[0]);
      if (forecast) byDate[day.date] = forecast;
    }
    return byDate;
  }, [activeTrip, forecasts, tripCities, forecastStart]);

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
    setSelectedDayId(newDay.id);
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
    if (focusedDayId === dayId) setSelectedDayId('all');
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
      return;
    }
    const nextCities = [...cur, clean].slice(0, 5);
    updateActiveTrip((prev) => ({
      ...prev,
      city: nextCities[0],
      cities: nextCities,
    }));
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
    const trainStations = isTrain ? await import('./data/trainStations') : null;
    const targetCore = trainStations
      ? trainStations.stripStationSuffix(targetAirportName)
      : '';

    // 1. Check if matching airport or train station already exists in trip.places
    let airportPlace = activeTrip.places.find(
      (p) =>
        p.category === 'transport_hub' &&
        (p.name.includes(targetAirportName) ||
          targetAirportName.includes(p.name) ||
          (trainStations &&
            targetCore.length >= 2 &&
            trainStations.stripStationSuffix(p.name).includes(targetCore)) ||
          (targetIata && p.name.includes(targetIata)))
    );

    let nextPlaces = [...activeTrip.places];

    if (!airportPlace) {
      // Resolve GCJ-02 coordinates from built-in hub DB or AMap search
      let lng: number | undefined;
      let lat: number | undefined;
      let address = targetCity;

      if (trainStations) {
        const dbStation = trainStations.findTrainStationByName(targetAirportName);
        if (dbStation) {
          lng = dbStation.lng;
          lat = dbStation.lat;
          address = `${dbStation.city} · ${dbStation.name}`;
        }
      } else {
        const { findAirportByIata, findAirportByNameKeyword } = await import(
          './data/airports'
        );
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

  const handleHeaderImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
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
          onBackHome={() => {
            navigate('/');
          }}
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
      <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-[#5f6672] gap-2">
        <Spinner aria-label="加载中" className="w-5 h-5 text-accent" />
        <span className="text-sm font-semibold">正在检查登录状态...</span>
      </div>
    );
  }

  // Visiting /invite/:code while logged out (or while logged in to accept a trip invite) shows the invite gate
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
              navigate(buildTripPath(redirectTripId, 'plan'), { replace: true });
            } else if (routeInviteCode) {
              navigate('/', { replace: true });
            }
            void loadWorkspaceState(user.id);
          }}
          onExitInvite={() => {
            navigate('/', { replace: true });
          }}
        />
      </Suspense>
    );
  }

  if (dbLoadError) {
    return (
      <div className="min-h-dvh w-screen flex items-center justify-center tripmap-ambient-bg p-4">
        <Surface className="shadow-surface max-w-md w-full rounded-3xl p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/12 border border-rose-500/20 text-rose-600 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-extrabold text-[#16181d]">
              行程加载失败
            </h1>
            <p className="text-xs text-rose-700 bg-rose-50/80 border border-rose-200 rounded-xl px-3 py-2 break-words">
              {dbLoadError}
            </p>
            <p className="text-xs text-[#5f6672]">
              请检查网络连接或登录状态后重试。
            </p>
          </div>
          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => window.location.reload()}
            className="w-full py-2.5 bg-[#16181d] hover:bg-[#272b34] text-white text-sm font-semibold flex items-center justify-center gap-2 min-w-0"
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
      <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-[#363b45]">
        <Surface className="shadow-surface px-5 py-3 rounded-2xl flex items-center gap-2.5">
          <Spinner aria-label="加载中" className="w-5 h-5 text-accent" />
          <span className="text-sm font-semibold">正在加载 TripMap 行程...</span>
        </Surface>
      </div>
    );
  }

  const isAdmin = currentUser?.role === 'admin';

  const accountModalNode = currentUser && showAccountModal ? (
    <AccountModal
      user={currentUser}
      oauthProviders={oauthProviders}
      initialTab={accountModalTab}
      onClose={() => setShowAccountModal(false)}
      onUserUpdated={(nextUser) => setCurrentUser(nextUser)}
      hasUnsavedChanges={hasUnsavedChanges}
      onLogout={handleSignOut}
      onOpenServiceConfig={isAdmin ? () => {
        setShowAccountModal(false);
        setKeyModalInitialTab('amap');
        setShowKeyModal(true);
      } : undefined}
    />
  ) : null;

  const offlineBadge = offlineMode && (
    <span role="status" className="shrink-0 rounded-full bg-amber-500/12 px-2 py-1 text-[11px] font-semibold text-amber-800">
      {pendingCount ? `离线 · 待同步 ${pendingCount} 项` : '离线模式'}
    </span>
  );
  const saveNotice = dbSaveError && (
    <div role="alert" className="tm-glass flex flex-wrap items-center gap-2 text-rose-800 px-3 py-2 text-xs rounded-xl pointer-events-auto">
      <span className="flex-1 min-w-40">{dbSaveError} {syncRef.current.conflict && '已暂停自动保存。本机修改已保留，请核对后选择要保留的版本。'}</span>
      {syncRef.current.conflict ? (
        <>
          <Button variant="ghost" size="sm" type="button" className="font-semibold py-2" onPress={() => downloadAllTripsJson(trips, activeTripId)}>备份本地</Button>
          <a className="font-semibold py-2 underline" target="_blank" rel="noreferrer" href={location.pathname}>查看新版</a>
          <Suspense fallback={null}>
            <ConflictActions
              resolving={resolving}
              busyEditing={busyEditing}
              hasLocalChanges={Boolean(syncRef.current.changes(trips))}
              resolveConflict={resolveConflict}
            />
          </Suspense>
        </>
      ) : <Button variant="ghost" size="sm" type="button" className="font-semibold" onPress={() => offlineMode ? reconnect() : void flushPersistToDb(trips, activeTripId)}>重试保存</Button>}
    </div>
  );

  const sharedModals = (
    <>
      <AmapKeyModal
        isOpen={showKeyModal}
        initialTab={keyModalInitialTab}
        config={config}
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
          setTripRoles((prev) => ({ ...prev, [newTrip.id]: 'owner' }));
          setActiveTripId(newTrip.id);
          setSearchScopeCity('all');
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
          saveNotice={offlineMode ? <>{offlineBadge}{saveNotice}</> : saveNotice}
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
              travelers: src.travelers?.map(({ userId: _removed, ...rest }) => ({ ...rest })),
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
          onLeaveTrip={handleLeaveTrip}
          onLoadDemoTrip={() => {
            void import('./data/sampleTrip').then(({ createSampleQuanzhouTrip }) => {
              const demo = createSampleQuanzhouTrip();
              demo.id = generateTripId(new Set(trips.map((t) => t.id)));
              demo.updatedAt = Date.now();
              setTrips((prev) => [demo, ...prev]);
              setTripRoles((prev) => ({ ...prev, [demo.id]: 'owner' }));
              setActiveTripId(demo.id);
            });
          }}
          onOpenAccountSettings={(tab = 'profile') => {
            openAccountModal(tab);
          }}
        />
        {sharedModals}
      </Suspense>
    );
  }

  const saveMicroChange = (change: MicroChange) => {
    const sync = syncRef.current;
    const tripId = activeTrip.id;
    // Persist new places, stops or checklist items before validating their IDs.
    if (sync.changes(trips)) void flushPersistToDb(trips, tripId);
    startTransition(async () => {
      showMicroChange(change);
      sync.queue = sync.queue.then(async () => {
        if (sync !== syncRef.current) return;
        await commitOperation({ kind: 'micro', id: crypto.randomUUID(), createdAt: Date.now(), change });
      }).catch(error => {
        // Ending the transition discards the optimistic change without undoing later clicks.
        if (sync === syncRef.current) toast.danger(error instanceof Error ? error.message : '保存修改失败');
      });
      await sync.queue;
    });
  };

  const togglePlaceVote = (placeId: string, wanted: boolean) =>
    saveMicroChange({ kind: 'place_vote', tripId: activeTrip.id, placeId, wanted });

  const handleToggleStopArrival = (stopId: string, arrivedAt: number | null) =>
    saveMicroChange({ kind: 'stop_arrival', tripId: activeTrip.id, stopId, arrivedAt });

  const handleResetDayArrivals = (stopIds: string[]) => {
    for (const id of stopIds) handleToggleStopArrival(id, null);
  };

  const handleToggleChecklistItem = (groupId: string, itemId: string, done: boolean) =>
    saveMicroChange({ kind: 'checklist_toggle', tripId: activeTrip.id, groupId, itemId, done });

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
        kind: 'expense', id: crypto.randomUUID(), createdAt: Date.now(), tripId: activeTrip.id,
        previous, expense: saved,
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

  const openAiPlanner = (dayId?: string) => {
    const day = activeTrip.days.find(d => d.id === dayId);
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
    const day = activeTrip.days.find(d => d.id === dayId);
    if (!day) return;
    const { minutes } = beijingTime(Date.now());
    const startTime = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
    const weather = weatherByDate[day.date];
    openAssistant({
      text: [
        `Plan B：请调整 Day ${day.dayNumber} 的剩余行程，从现在 ${startTime} 开始安排，仅重排未到达且未锁定的站点。`,
        preset ? planBPresets[preset].note : '',
        weather ? `当日天气：${weather.dayWeather}，${weather.nightTemp ?? '?'}~${weather.dayTemp ?? '?'}℃。` : '',
      ].filter(Boolean).join(''),
      send: true,
    });
  };

  const openImportAssistant = () => openAssistant({ text: '请从下面的攻略、订单或截图中提取地点、交通和预订：\n', send: false });

  const assistantBridge: AssistantBridge = {
    trip: optimisticTrip ?? activeTrip,
    config,
    navigate: (section, dayId) => {
      if (dayId) setSelectedDayId(dayId);
      navigateToSection(section);
      if (isMobile) setAssistantOpen(false);
    },
    applyDayPlan: editRoute(handleApplyAiPlan),
    saveChecklists: checklists => updateActiveTrip(prev => ({ ...prev, checklists })),
    openImport: (result, images) => setImportReview({ result, images }),
  };

  const planningModals = (
    <>
      {assistantMounted && (
        <div
          hidden={!assistantOpen}
          className={isMobile
            ? 'fixed inset-0 z-[1600] pt-[env(safe-area-inset-top,0px)] bg-white'
            : 'absolute top-[60px] right-0 bottom-0 z-[1300] w-[400px] max-w-full border-l border-slate-900/[0.08] shadow-xl'}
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
              onSavePrefs={async planPrefs => setConfig(await saveAmapConfig({ ...config, planPrefs }))}
              onOpenLlmSettings={isAdmin ? () => { setKeyModalInitialTab('llm'); setShowKeyModal(true); } : undefined}
              onClose={() => setAssistantOpen(false)}
            />
          </Suspense>
        </div>
      )}
      {isMobile && !assistantOpen && (
        <Button variant="secondary" isIconOnly type="button" onPress={() => openAssistant()}
          aria-label={assistantRunning ? 'AI 助手处理中' : '打开 AI 助手'}
          className="tripmap-ai-pill fixed z-[1400] right-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] w-11 h-11 rounded-full shadow-lg">
          {assistantRunning ? <Spinner aria-label="加载中" className="w-4 h-4" /> : <Sparkles className="w-4 h-4 text-[#ff5b36]" />}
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

      {importReview && <BatchImportModal
        result={importReview.result}
        images={importReview.images}
        onImportTransports={legs => updateActiveTrip(prev => ({
          ...prev, extraTransports: [...(prev.extraTransports ?? []), ...legs],
        }))}
        onImportBookings={items => updateActiveTrip(prev => ({
          ...prev, bookings: [...(prev.bookings ?? []), ...items],
        }))}
        cities={tripCities}
        config={config}
        days={activeTrip.days}
        onClose={() => setImportReview(null)}
        onImportPlaces={editRoute(handleBatchImportPlaces)}
      />}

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
        {routeEdits > 0 && <div className="fixed inset-0 z-[3000] bg-slate-900/20 grid place-items-center"><span className="tm-glass rounded-full px-5 py-3 text-sm text-[#16181d]">正在更新路线…</span></div>}
        <MobileTripViewer
          offlineBadge={offlineBadge}
          today={today}
          saveNotice={saveNotice}
          saving={savingDb}
          config={config}
          hasAmapKey={hasAmapKey}
          refreshingRoutes={refreshingRoutes}
          currentUser={
            currentUser
              ? { id: currentUser.id, displayName: currentUser.displayName }
              : null
          }
          onPick={editRoute(handleMapPickPoint)}
          onBatch={openImportAssistant}
          onPlan={id => openAiPlanner(id)}
          onOpenTravelerManager={() => setShowTravelerModal(true)}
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
          onExchange={exchange => updateActiveTrip(prev => ({ ...prev, exchange }))}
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
          onRefreshAllRealRoutes={handleRefreshAllRealRoutes}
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
          onAskAssistant={text => openAssistant({ text, send: true })}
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
          onOpenServiceConfig={isAdmin ? () => { setKeyModalInitialTab('flight'); setShowKeyModal(true); } : undefined}
        />
      </Suspense>
    );
  }

  // Compute unobstructed left, right & top offsets for full-bleed map overlays
  const mapLeftInsetPx = showWorkbenchColumn ? (isTablet ? 364 : 410) + 16 : 0;
  // The open assistant docks on the right; page content and floating panels move out of its way.
  const assistantInsetPx = assistantOpen ? 400 : 0;
  const mapRightInsetPx = (!isTablet && showPoolColumn ? 300 + 16 : 0) + assistantInsetPx;
  const mapTopInsetPx = dbSaveError ? 112 : 76;

  // Lightweight badge metrics for top vertical navigation tabs
  const transportsCount =
    (activeTrip.outboundFlight ? 1 : 0) +
    (activeTrip.returnFlight ? 1 : 0) +
    (activeTrip.extraTransports?.length || 0);
  const bookedPlaceIds = new Set(
    (activeTrip.bookings || []).map((b) => b.placeId).filter(Boolean)
  );
  const pendingBookingsCount =
    (activeTrip.bookings || []).filter((b) => b.status === 'pending').length +
    activeTrip.places.filter(
      (p) => p.bookingRequired && !bookedPlaceIds.has(p.id)
    ).length;
  const remainingChecklistCount = (activeTrip.checklists || []).reduce(
    (sum, g) => sum + g.items.filter((i) => !i.done).length,
    0
  );
  const expensesCount = activeTrip.expenses?.length || 0;

  const workspaceTabs: Array<{
    id: TripWorkspaceTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'plan',
      label: '行程',
      icon: <Compass className="w-3.5 h-3.5" />,
    },
    {
      id: 'transports',
      label: '交通',
      icon: <PlaneTakeoff className="w-3.5 h-3.5" />,
      badge: transportsCount > 0 ? transportsCount : undefined,
    },
    {
      id: 'bookings',
      label: '预订',
      icon: <CalendarCheck2 className="w-3.5 h-3.5" />,
      badge: pendingBookingsCount > 0 ? pendingBookingsCount : undefined,
    },
    {
      id: 'lists',
      label: '清单',
      icon: <ListChecks className="w-3.5 h-3.5" />,
      badge: remainingChecklistCount > 0 ? remainingChecklistCount : undefined,
    },
    {
      id: 'costs',
      label: '费用',
      icon: <Wallet className="w-3.5 h-3.5" />,
      badge: expensesCount > 0 ? expensesCount : undefined,
    },
  ];

  return (
    <Suspense fallback={lazyFallback}>
      <div className="tripmap-workspace tripmap-ambient-bg relative h-dvh w-screen overflow-hidden">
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
              setSelectedDayId(after.id);
            }} />
        </Suspense>
      )}
      {workspaceTab === 'plan' && undo && activeTrip.places === undo.places && activeTrip.days.includes(undo.after) && (
        <Button variant="ghost" size="sm"
          type="button"
          className="absolute bottom-5 z-[800] bg-[#16181d] px-4 py-2 text-sm text-white min-w-0"
          style={{ right: `${mapRightInsetPx > 0 ? mapRightInsetPx + 64 : 68}px` }}
          onPress={() => {
            updateActiveTrip(prev => prev.places !== undo.places ? prev : {
              ...prev, days: prev.days.map(d => d === undo.after ? undo.before : d),
            });
            setUndo(null);
          }}>撤销 D{undo.after.dayNumber} 路线调整</Button>
      )}

      {/* FULL-BLEED INTERACTIVE MAP CANVAS below 60px top bar */}
      <div className={workspaceTab === 'plan' ? 'absolute top-[60px] left-0 right-0 bottom-0 z-0' : 'hidden'}>
        <TripMapCanvas
          trip={activeTrip}
          focusedDayId={focusedDayId}
          selectedPlaceId={selectedPlaceId}
          flyTarget={flyTarget}
          pickMode={pickMode}
          leftInsetPx={mapLeftInsetPx}
          rightInsetPx={mapRightInsetPx}
          topInsetPx={0}
          onChangeFocusedDay={setSelectedDayId}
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

      {/* FULL-BLEED FUSION 60PX FROSTED TOP BAR */}
      <header className="absolute top-0 left-0 right-0 z-[1200] flex flex-col pointer-events-none">
        <div className="tripmap-topbar pointer-events-auto h-[60px] px-[18px] flex items-center justify-between gap-3">
          {/* Left: CityCover + Trip Switcher (secondary tools tucked inside menu) */}
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            {offlineBadge}
            <Dropdown>
              <Button
                variant="ghost"
                size="sm"
                className="h-11 pl-1 pr-2 rounded-xl hover:bg-black/[0.04] max-w-[260px] xl:max-w-[300px] gap-2.5"
              >
                <span className="w-9 h-9 rounded-[10px] overflow-hidden shrink-0 shadow-2xs">
                  <CityCover seed={getTripCities(activeTrip)[0] || activeTrip.id} />
                </span>
                <span className="min-w-0 text-left flex flex-col leading-tight">
                  <span className="flex items-center gap-1 text-[15px] font-semibold text-[#16181d] truncate">
                    <span className="truncate">{activeTrip.name}</span>
                    <ChevronDown className="size-3.5 text-[#9aa1ad] shrink-0" />
                  </span>
                  <span className="text-[12px] text-[#5f6672] truncate mt-0.5 tabular-nums">
                    {activeTrip.days[0]?.date
                      ? `${Number(activeTrip.days[0].date.slice(5, 7))}月${Number(activeTrip.days[0].date.slice(8, 10))}日${
                          activeTrip.days.length > 1 && activeTrip.days[activeTrip.days.length - 1]?.date
                            ? ` – ${Number(activeTrip.days[activeTrip.days.length - 1].date.slice(8, 10))}日`
                            : ''
                        }`
                      : `${activeTrip.days.length} 天`}
                    {' · '}
                    {activeTrip.travelers?.length || activeTrip.travelersCount} 人
                    {' · '}
                    <span className={savingDb ? 'text-amber-700' : 'text-[#5f6672]'}>
                      {savingDb ? '同步中' : '已同步'}
                    </span>
                  </span>
                </span>
              </Button>
              <Dropdown.Popover className="w-76 z-[1500]">
                <Dropdown.Menu aria-label="我的旅行方案与设置">
                  <Dropdown.Item id="manage" onAction={() => navigate('/')}>
                    返回全部行程 ({trips.length})
                  </Dropdown.Item>
                  {trips.map((t) => (
                    <Dropdown.Item
                      key={t.id}
                      id={`trip:${t.id}`}
                      textValue={t.name}
                      className={t.id === activeTrip.id ? 'font-semibold text-accent' : undefined}
                      onAction={() => {
                        setActiveTripId(t.id);
                        setSelectedDayId(null);
                        setSelectedPlaceId(null);
                        navigate(buildTripPath(t.id, workspaceTab));
                      }}
                    >
                      <div className="truncate">
                        <div>{t.name}</div>
                        <div className="text-xs text-muted">
                          {formatTripCitiesLabel(getTripCities(t))} · {t.days.length}天 · {t.places.length}个地点
                        </div>
                      </div>
                    </Dropdown.Item>
                  ))}
                  <Dropdown.Item
                    id="travelers"
                    textValue="同行人管理"
                    onAction={() => setShowTravelerModal(true)}
                  >
                    <Users className="size-4 text-[#1a6dff]" /> 同行人管理 ({activeTrip.travelers?.length || activeTrip.travelersCount} 人)
                  </Dropdown.Item>
                  <Dropdown.Item id="new" textValue="新建行程" onAction={() => setShowNewTripModal(true)}>
                    <FolderPlus className="size-4" /> 新建行程
                  </Dropdown.Item>
                  <Dropdown.Item id="import" textValue="导入行程文件" onAction={() => headerImportInputRef.current?.click()}>
                    <Upload className="size-4" /> 导入行程文件
                  </Dropdown.Item>
                  {trips.length > 1 && trips.some((t) => (tripRoles[t.id] ?? 'owner') === 'owner') && (
                    <Dropdown.SubmenuTrigger>
                      <Dropdown.Item id="delete" textValue="删除行程" variant="danger">
                        <Trash2 className="size-4" /> 删除行程
                        <Dropdown.SubmenuIndicator />
                      </Dropdown.Item>
                      <Dropdown.Popover className="z-[1501]">
                        <Dropdown.Menu aria-label="选择要删除的行程">
                          {trips
                            .filter((t) => (tripRoles[t.id] ?? 'owner') === 'owner')
                            .map((t) => (
                              <Dropdown.Item
                                key={`delete:${t.id}`}
                                id={`delete:${t.id}`}
                                variant="danger"
                                textValue={`删除 ${t.name}`}
                                onAction={() => {
                                  const next = trips.filter((x) => x.id !== t.id);
                                  setTrips(next);
                                  if (activeTrip.id === t.id) {
                                    setActiveTripId(next[0].id);
                                    navigate(buildTripPath(next[0].id, workspaceTab));
                                  }
                                }}
                              >
                                <Trash2 className="size-4" /> 删除 {t.name}
                              </Dropdown.Item>
                            ))}
                        </Dropdown.Menu>
                      </Dropdown.Popover>
                    </Dropdown.SubmenuTrigger>
                  )}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>

          {/* Center: 5 Vertical Module Tabs (Fusion Segmented Track) */}
          <Segments label="行程功能视图切换" value={workspaceTab} onChange={setWorkspaceTab}
            className="flex gap-0.5 overflow-x-auto no-scrollbar">
            {workspaceTabs.map((tab) => {
              const active = workspaceTab === tab.id;
              return (
                <ToggleButton key={tab.id} id={tab.id} className="h-8 px-3.5 text-[13px] shrink-0">
                  <span className={active ? 'text-[#1a6dff]' : 'text-[#9aa1ad]'}>
                    {tab.icon}
                  </span>
                  <span>{tab.label}</span>
                  {typeof tab.badge === 'number' && (
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full tabular-nums font-semibold ${
                        active
                          ? 'bg-[#1a6dff]/12 text-[#1a6dff]'
                          : 'bg-black/[0.06] text-[#5f6672]'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </ToggleButton>
              );
            })}
          </Segments>

          {/* Right: Clean 3-item Action Group (AI Pill + Share Dark Pill + Avatar) */}
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              onPress={() => assistantOpen ? setAssistantOpen(false) : openAssistant()}
              variant="secondary"
              size="sm"
              className="tripmap-ai-pill h-[34px] px-3.5 text-[13px] font-medium flex gap-1.5"
              aria-label={assistantOpen ? '收起 AI 助手' : '打开 AI 助手'}
              aria-expanded={assistantOpen}
            >
              {assistantRunning
                ? <Spinner aria-label="加载中" className="w-3.5 h-3.5" />
                : <Sparkles className="w-3.5 h-3.5 text-[#ff5b36]" />}
              <span className="hidden sm:inline">{assistantRunning ? 'AI 处理中' : 'AI 助手'}</span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              type="button"
              onPress={() => setShowExportModal(true)}
              aria-label={
                activeTrip && sharedTripIds.has(activeTrip.id)
                  ? '分享与导出行程单 · 当前已开启公开分享'
                  : '分享与导出行程单'
              }
              className="tripmap-dark-pill h-[34px] px-4 text-[13px] font-semibold flex gap-1.5"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">分享</span>
              {activeTrip && sharedTripIds.has(activeTrip.id) && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-[#12a150] shrink-0"
                  title="当前已开启公开分享"
                />
              )}
            </Button>

            {currentUser && (
              <Button
                variant="ghost"
                isIconOnly
                size="sm"
                type="button"
                onPress={() => openAccountModal('profile')}
                aria-label={`${currentUser.displayName} (@${currentUser.username}) · 账号与邀请管理`}
                className="w-[34px] h-[34px] p-0 rounded-full min-w-0 shrink-0"
              >
                <PersonAvatar name={currentUser.displayName} src={currentUser.avatarUrl} color="#16181d" className="size-[34px] rounded-full text-[13px]" />
              </Button>
            )}
          </div>
        </div>
        {saveNotice && <div className="px-4 pt-2 pointer-events-auto">{saveNotice}</div>}
      </header>

      {/* PLAN TAB: FLOATING LEFT SCHEDULE + FLOATING RIGHT CANDIDATE POOL */}
      {workspaceTab === 'plan' && (
        <PlanDrag onMove={editRoute(handleDropItemToDay)}>
          {showPoolColumn && isTablet && (
            <button type="button" aria-label="关闭候选地点池"
              className="absolute inset-0 z-[1050] bg-slate-900/20"
              onClick={() => setShowPoolColumn(false)}
            />
          )}

          {/* Left Floating Itinerary Workbench */}
          <div
            className="absolute bottom-4 left-4 z-[900] flex items-start pointer-events-none"
            style={{ top: `${mapTopInsetPx}px` }}
          >
            {showWorkbenchColumn ? (
              <div className="h-full shrink-0 pointer-events-auto">
                <ItineraryWorkbench
                  today={today}
                  weatherByDate={weatherByDate}
                  onOpenPlanB={openPlanB}
                  trip={activeTrip}
                  focusedDayId={focusedDayId}
                  selectedPlaceId={selectedPlaceId}
                  showPoolColumn={showPoolColumn}
                  onTogglePoolColumn={() => setShowPoolColumn((v) => !v)}
                  onChangeFocusedDay={setSelectedDayId}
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
                  config={config}
                  onOpenFlightManager={() => setShowFlightModal(true)}
                  onOpenAiPlanner={(dayId) => openAiPlanner(dayId)}
                  onOpenAddExpense={(prefill) =>
                    setExpenseModalState({ expense: null, prefill: prefill || null })
                  }
                  onOpenEditExpense={(expense) =>
                    setExpenseModalState({ expense, prefill: null })
                  }
                  onOpenCostsTab={() => setWorkspaceTab('costs')}
                  onCollapse={() => setShowWorkbenchColumn(false)}
                />
              </div>
            ) : (
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => setShowWorkbenchColumn(true)}
                aria-label="展开每日排程面板"
                className="tm-glass pointer-events-auto px-3 py-2 text-xs font-semibold text-[#16181d] inline-flex items-center gap-1.5 min-w-0"
              >
                <PanelLeftOpen className="w-4 h-4 text-accent" />
                <CalendarDays className="w-3.5 h-3.5 text-accent" />
                <span>展开排程</span>
              </Button>
            )}
          </div>

          {/* Right Floating Place Candidate Pool (opens on demand via + 添加地点) */}
          {showPoolColumn && (
            <div
              className="absolute bottom-4 z-[900] flex items-start pointer-events-none"
              style={{ top: `${mapTopInsetPx}px`, right: `${16 + assistantInsetPx}px` }}
            >
              <div
                className={
                  isTablet
                    ? 'fixed bottom-4 z-[1100] pointer-events-auto'
                    : 'h-full shrink-0 pointer-events-auto'
                }
                style={isTablet ? { top: `${mapTopInsetPx}px`, right: `${16 + assistantInsetPx}px` } : undefined}
              >
                <PlacePoolPanel
                  placeVotes={optimisticTrip?.placeVotes}
                  travelers={activeTrip.travelers}
                  currentUserId={currentUser?.id}
                  onTogglePlaceVote={togglePlaceVote}
                  places={activeTrip.places}
                  days={activeTrip.days}
                  focusedDayId={focusedDayId}
                  selectedPlaceId={selectedPlaceId}
                  pickMode={pickMode}
                  onCollapse={() => setShowPoolColumn(false)}
                  onTogglePickMode={() => setPickMode((v) => !v)}
                  search={{
                    tripCities,
                    searchScopeCity,
                    onChangeSearchScopeCity: setSearchScopeCity,
                    onFlyToCity: (city) => {
                      void handleFlyToCity(city);
                    },
                    onAddTripCity: (city) => {
                      void handleAddTripCity(city);
                    },
                    onRemoveTripCity: handleRemoveTripCity,
                    searchQuery,
                    onChangeSearchQuery: setSearchQuery,
                    searching,
                    searchResults,
                    searchNotice,
                    showSearchDropdown,
                    onChangeShowSearchDropdown: setShowSearchDropdown,
                    cityLimitOnly,
                    onChangeCityLimitOnly: setCityLimitOnly,
                    onRunSearch: handleRunSearch,
                    onAddSearchResult: (poi, targetDayId) => {
                      if (targetDayId) {
                        void editRoute(handleAddSearchResult)(poi, targetDayId);
                      } else {
                        void handleAddSearchResult(poi, null);
                      }
                    },
                  }}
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
                                p.priority === 'confirmed'
                                  ? 'candidate'
                                  : 'confirmed',
                            }
                          : p
                      ),
                    }))
                  }
                  onInsert={(place, day) =>
                    setPreview({ trip: activeTrip, place, day })
                  }
                  onAddPlaceToDay={editRoute(handleQuickAddPlaceToDay)}
                  onOpenBatchModal={openImportAssistant}
                />
              </div>
            </div>
          )}
        </PlanDrag>
      )}

      {/* DEDICATED VERTICAL MODULE VIEWS */}
      {workspaceTab !== 'plan' && (
        <main
          className="absolute inset-0 z-[500] overflow-y-auto"
          style={{ paddingTop: `${mapTopInsetPx}px`, paddingRight: `${assistantInsetPx}px` }}
        >
          <Suspense
            fallback={
              <div className="h-64 flex items-center justify-center text-[#5f6672] gap-2 text-sm">
                <Spinner aria-label="加载中" className="w-4 h-4 text-accent" />
                正在加载视图…
              </div>
            }
          >
            {workspaceTab === 'transports' && (
              <TransportsView
                trip={activeTrip}
                hasAmapKey={hasAmapKey}
                refreshingRoutes={refreshingRoutes}
                onOpenFlightManager={() => setShowFlightModal(true)}
                onSaveExtraTransports={(extraTransports: TripTransportLeg[]) =>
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
                onRefreshAllRealRoutes={handleRefreshAllRealRoutes}
                onOpenAddExpense={(prefill) =>
                  setExpenseModalState({
                    expense: null,
                    prefill: prefill || null,
                  })
                }
                onJumpToDay={(dayId) => {
                  setSelectedDayId(dayId);
                  setWorkspaceTab('plan');
                }}
              />
            )}

            {workspaceTab === 'bookings' && (
              <BookingsView
                trip={activeTrip}
                onSaveBookings={(bookings: TripBookingItem[]) =>
                  updateActiveTrip((prev) => ({ ...prev, bookings }))
                }
                onEditPlace={(place) =>
                  setEditingPlaceState({ place, isNew: false })
                }
                onOpenFlightManager={() => setShowFlightModal(true)}
                onOpenAddExpense={(prefill) =>
                  setExpenseModalState({
                    expense: null,
                    prefill: prefill || null,
                  })
                }
                onQuickRecordBookings={handleQuickRecordBookings}
                onSelectPlaceOnMap={(placeId) => {
                  setSelectedPlaceId(placeId);
                  setWorkspaceTab('plan');
                }}
              />
            )}

            {workspaceTab === 'lists' && (
              <ListsView
                onToggleChecklistItem={handleToggleChecklistItem}
                onAskAssistant={text => openAssistant({ text, send: true })}
                trip={optimisticTrip ?? activeTrip}
                currentUserId={currentUser?.id}
                onSaveChecklists={(checklists: TripChecklistGroup[]) =>
                  updateActiveTrip((prev) => ({ ...prev, checklists }))
                }
              />
            )}

            {workspaceTab === 'costs' && (
              <CostsView
                trip={activeTrip}
                currentUser={
                  currentUser
                    ? {
                        id: currentUser.id,
                        displayName: currentUser.displayName,
                      }
                    : null
                }
                onExchange={exchange => updateActiveTrip(prev => ({ ...prev, exchange }))}
                onAddSettlement={(settlement: TripSettlement) =>
                  updateActiveTrip((prev) => ({
                    ...prev,
                    settlements: [settlement, ...(prev.settlements || [])],
                  }))
                }
                onRemoveSettlement={(settlementId: string) =>
                  updateActiveTrip((prev) => ({
                    ...prev,
                    settlements: (prev.settlements || []).filter(
                      (s) => s.id !== settlementId
                    ),
                  }))
                }
                onOpenAddExpense={(prefill) =>
                  setExpenseModalState({
                    expense: null,
                    prefill: prefill || null,
                  })
                }
                onOpenEditExpense={(expense) =>
                  setExpenseModalState({ expense, prefill: null })
                }
                onSelectPlace={(placeId) => {
                  setSelectedPlaceId(placeId);
                  setWorkspaceTab('plan');
                }}
                onOpenTravelerManager={() => setShowTravelerModal(true)}
                onQuickImportBookings={handleQuickRecordBookings}
              />
            )}
          </Suspense>
        </main>
      )}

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
        onOpenServiceConfig={isAdmin ? () => { setKeyModalInitialTab('flight'); setShowKeyModal(true); } : undefined}
      />

      {planningModals}

      <ExportItineraryModal
        isOpen={showExportModal}
        trip={activeTrip}
        existingTripIds={new Set(trips.map((t) => t.id))}
        shareActive={sharedTripIds.has(activeTrip.id)}
        onShareActiveChange={setTripShareActive}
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
