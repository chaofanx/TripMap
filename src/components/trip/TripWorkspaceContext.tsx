'use client';

import { useRouter } from 'next/navigation';
import { toast } from '@heroui/react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { MicroChange } from '@server/schemas.ts';
import type { TripListOption } from '@server/storage.ts';
import { normalizeAlternatives } from '@/utils/alternatives';
import { markHomeNeedsRefresh } from '@/utils/homeRefresh';
import { mergeSharedFields } from '@/utils/tripSync';
import { useTripWeather } from '@/hooks/useTripWeather';
import { useTripActions } from '@/hooks/useTripActions';
import {
  importExpensesAction,
  microChangeAction,
  reclassifyExpensesAction,
  recordBookingsAction,
  saveExpenseAction,
} from '@/actions/workspace';
import type { ExpenseCategoryUpdate, ImportExpense } from '@/types/expenseImport';
import { saveAmapConfig, saveSingleTripSnapshot } from '@/services/mapService';
import type { AuthUser, OAuthProvider } from '@/services/authService';
import type {
  AmapConfig,
  PlaceItem,
  TripBookingItem,
  TripExpense,
  TripPlan,
  TripRole,
} from '@/types/trip';
import type { ExpensePrefill } from '@/utils/expense';
import type { AssistantRequest } from '@/components/assistant/TripAssistant';

export interface TripWorkspaceContextValue {
  trip: TripPlan;
  version: number;
  role: TripRole;
  isShared: boolean;
  setIsShared: (next: boolean) => void;
  tripsList: TripListOption[];
  currentUser: AuthUser;
  setCurrentUser: (user: AuthUser) => void;
  oauthProviders: OAuthProvider[];
  config: AmapConfig;
  setConfig: (cfg: AmapConfig) => void;
  saveConfig: (nextCfg: AmapConfig) => Promise<void>;
  hasAmapKey: boolean;
  saving: boolean;
  saveError: string | null;
  conflict: boolean;
  acceptRemote: (next: TripPlan, nextVersion: number) => void;
  recordBookings: (items: TripBookingItem[]) => Promise<void>;
  importExpenses: (rows: ImportExpense[]) => Promise<boolean>;
  reclassifyExpenses: (updates: ExpenseCategoryUpdate[]) => Promise<boolean>;
  weather: ReturnType<typeof useTripWeather>;
  tripActions: ReturnType<typeof useTripActions>;
  toggleHotelCircle: (placeId: string, km: number) => void;
  updateTrip: (updater: (prev: TripPlan) => TripPlan) => void;
  hasPendingSave: () => boolean;
  flushSave: () => Promise<boolean>;
  applyMicroChange: (change: MicroChange) => Promise<boolean>;
  saveExpense: (previous: TripExpense | null, expense: TripExpense | null) => Promise<boolean>;
  // Shared modals
  selectedDayId: string | null;
  setSelectedDayId: (id: string | null) => void;
  selectedPlaceId: string | null;
  setSelectedPlaceId: (id: string | null) => void;
  editingPlaceState: { place: PlaceItem; isNew: boolean } | null;
  openPlaceModal: (place: PlaceItem, isNew?: boolean) => void;
  closePlaceModal: () => void;
  expenseModalState: { expense: TripExpense | null; prefill?: ExpensePrefill | null } | null;
  openAddExpense: (prefill?: ExpensePrefill) => void;
  openEditExpense: (expense: TripExpense) => void;
  closeExpenseModal: () => void;
  showFlightModal: boolean;
  openFlightModal: () => void;
  closeFlightModal: () => void;
  showTravelerModal: boolean;
  openTravelerModal: () => void;
  closeTravelerModal: () => void;
  showExportModal: boolean;
  openExportModal: () => void;
  closeExportModal: () => void;
  showAccountModal: boolean;
  accountModalTab: 'profile' | 'admin';
  openAccountModal: (tab?: 'profile' | 'admin') => void;
  closeAccountModal: () => void;
  assistantOpen: boolean;
  assistantMounted: boolean;
  assistantRunning: boolean;
  setAssistantRunning: (running: boolean) => void;
  assistantRequest: AssistantRequest | null;
  clearAssistantRequest: () => void;
  openAssistant: (request?: Omit<AssistantRequest, 'id'>) => void;
  closeAssistant: () => void;
}

const TripWorkspaceContext = createContext<TripWorkspaceContextValue | null>(null);

export function TripWorkspaceProvider({
  initialTrip,
  initialVersion,
  role,
  initialIsShared,
  tripsList,
  initialUser,
  oauthProviders,
  initialConfig,
  children,
}: {
  initialTrip: TripPlan;
  initialVersion: number;
  role: TripRole;
  initialIsShared: boolean;
  tripsList: TripListOption[];
  initialUser: AuthUser;
  oauthProviders: OAuthProvider[];
  initialConfig: AmapConfig;
  children: ReactNode;
}) {
  const [trip, setTrip] = useState<TripPlan>(initialTrip);
  const [version, setVersion] = useState<number>(initialVersion);
  const [isShared, setIsShared] = useState<boolean>(initialIsShared);
  const [currentUser, setCurrentUser] = useState<AuthUser>(initialUser);
  const [config, setConfig] = useState<AmapConfig>(initialConfig);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const [selectedDayId, setSelectedDayId] = useState<string | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [editingPlaceState, setEditingPlaceState] = useState<{ place: PlaceItem; isNew: boolean } | null>(null);
  const [expenseModalState, setExpenseModalState] = useState<{ expense: TripExpense | null; prefill?: ExpensePrefill | null } | null>(null);
  const [showFlightModal, setShowFlightModal] = useState(false);
  const [showTravelerModal, setShowTravelerModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [accountModalTab, setAccountModalTab] = useState<'profile' | 'admin'>('profile');
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMounted, setAssistantMounted] = useState(false);
  const [assistantRunning, setAssistantRunning] = useState(false);
  const [assistantRequest, setAssistantRequest] = useState<AssistantRequest | null>(null);

  const tripRef = useRef(trip);
  const versionRef = useRef(version);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));

  const router = useRouter();
  const pending = useRef(0);
  const blocked = useRef(false);

  const acceptRemote = useCallback((next: TripPlan, nextVersion: number) => {
    if (nextVersion <= versionRef.current || next.id !== tripRef.current.id) return;
    if (dirtyRef.current) {
      blocked.current = true;
      setConflict(true);
      setSaveError('本地有未保存的编辑，云端行程已更新');
      return;
    }
    versionRef.current = nextVersion;
    setVersion(nextVersion);
    tripRef.current = next;
    setTrip(next);
  }, []);

  useEffect(() => {
    if (!dirtyRef.current && !pending.current) acceptRemote(initialTrip, initialVersion);
  }, [initialTrip, initialVersion, acceptRemote]);

  const runSave = useCallback((change?: (version: number) => ReturnType<typeof microChangeAction>) => {
    if (!change && !dirtyRef.current && pending.current === 0) return Promise.resolve(true);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    pending.current++;
    setSaving(true);
    const task = saveQueueRef.current.then(async () => {
      if (blocked.current && (dirtyRef.current || change)) return false;
      while (dirtyRef.current) {
        const snapshot = tripRef.current;
        const res = await saveSingleTripSnapshot(snapshot.id, snapshot, versionRef.current);
        if (!res.ok) {
          blocked.current = Boolean(res.conflict);
          setConflict(blocked.current);
          setSaveError(res.error);
          return false;
        }
        versionRef.current = res.version;
        setVersion(res.version);
        markHomeNeedsRefresh();
        if (tripRef.current === snapshot) dirtyRef.current = false;
        setSaveError(null);
      }
      if (!change) return true;
      const res = await change(versionRef.current);
      if (!res.ok) {
        toast.danger(res.message);
        if (res.conflict) {
          blocked.current = true;
          setConflict(true);
          setSaveError(res.message);
        }
        return false;
      }
      markHomeNeedsRefresh();
      if (dirtyRef.current && res.previousVersion === versionRef.current) {
        // Only merge the independently persisted fields into edits made during this request.
        tripRef.current = mergeSharedFields(tripRef.current, res.trip);
        setTrip(tripRef.current);
        versionRef.current = res.version;
        setVersion(res.version);
      } else {
        acceptRemote(res.trip, res.version);
      }
      return true;
    }).catch(() => {
      if (dirtyRef.current) setSaveError('保存请求失败，请重试');
      else toast.danger('操作失败，请重试');
      return false;
    }).finally(() => {
      if (--pending.current === 0) setSaving(false);
    });
    saveQueueRef.current = task;
    return task;
  }, [acceptRemote]);

  const hasPendingSave = useCallback(() => dirtyRef.current || pending.current > 0, []);

  const flushSave = useCallback(() => runSave(), [runSave]);

  const updateTrip = useCallback((updater: (prev: TripPlan) => TripPlan) => {
    const next = updater(tripRef.current);
    if (next === tripRef.current) return;
    tripRef.current = { ...normalizeAlternatives(next), updatedAt: Date.now() };
    setTrip(tripRef.current);
    dirtyRef.current = true;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushSave, 700);
  }, [flushSave]);

  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      if (!dirtyRef.current && !pending.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    function refresh() {
      if (!dirtyRef.current && !pending.current && !blocked.current &&
          !document.querySelector('[data-trip-draft], [role="dialog"]')) router.refresh();
    }
    window.addEventListener('beforeunload', warn);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('focus', refresh);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (dirtyRef.current && !blocked.current) void flushSave();
    };
  }, [flushSave, router]);

  const weather = useTripWeather(trip);
  const tripActions = useTripActions({
    activeTrip: trip, config, focusedDayId: selectedDayId ?? 'all',
    selectedPlaceId, setSelectedPlaceId, setSelectedDayId, setEditingPlaceState, updateActiveTrip: updateTrip,
  });

  function toggleHotelCircle(placeId: string, km: number) {
    updateTrip(prev => ({
      ...prev,
      places: prev.places.map(place => {
        if (place.id !== placeId) return place;
        const circles = place.radiusCircles ?? [];
        return { ...place, radiusCircles: circles.includes(km) ? circles.filter(r => r !== km) : [...circles, km] };
      }),
    }));
  }

  const saveConfig = useCallback(async (nextCfg: AmapConfig) => {
    const saved = await saveAmapConfig(nextCfg);
    setConfig(saved);
  }, []);

  const hasAmapKey = Boolean(
    config.amapWebServiceConfigured || config.amapWebServiceKey || config.amapJsKey
  );

  const value: TripWorkspaceContextValue = {
    trip,
    version,
    role,
    isShared,
    setIsShared,
    tripsList,
    currentUser,
    setCurrentUser,
    oauthProviders,
    config,
    setConfig,
    saveConfig,
    hasAmapKey,
    saving,
    saveError,
    conflict,
    acceptRemote,
    tripActions,
    weather,
    toggleHotelCircle,
    updateTrip,
    hasPendingSave,
    flushSave,
    applyMicroChange: change => runSave(() => microChangeAction(change)),
    saveExpense: (previous, expense) => runSave(() => saveExpenseAction({ tripId: trip.id, previous, expense })),
    importExpenses: rows => runSave(version => importExpensesAction(trip.id, rows, version)),
    reclassifyExpenses: updates => runSave(version => reclassifyExpensesAction(trip.id, updates, version)),
    recordBookings: async items => {
      const ok = await runSave(version => recordBookingsAction(trip.id, items.map(item => item.id), version));
      if (!ok) throw new Error('同步入账失败，请核对行程后重试');
    },
    selectedDayId,
    setSelectedDayId,
    selectedPlaceId,
    setSelectedPlaceId,
    editingPlaceState,
    openPlaceModal: (place, isNew = false) => setEditingPlaceState({ place, isNew }),
    closePlaceModal: () => setEditingPlaceState(null),
    expenseModalState,
    openAddExpense: (prefill) => setExpenseModalState({ expense: null, prefill: prefill ?? null }),
    openEditExpense: (expense) => setExpenseModalState({ expense, prefill: null }),
    closeExpenseModal: () => setExpenseModalState(null),
    showFlightModal,
    openFlightModal: () => setShowFlightModal(true),
    closeFlightModal: () => setShowFlightModal(false),
    showTravelerModal,
    openTravelerModal: () => setShowTravelerModal(true),
    closeTravelerModal: () => setShowTravelerModal(false),
    showExportModal,
    openExportModal: () => setShowExportModal(true),
    closeExportModal: () => setShowExportModal(false),
    showAccountModal,
    accountModalTab,
    openAccountModal: (tab = 'profile') => {
      setAccountModalTab(tab);
      setShowAccountModal(true);
    },
    closeAccountModal: () => setShowAccountModal(false),
    assistantOpen,
    assistantMounted,
    assistantRunning,
    setAssistantRunning,
    assistantRequest,
    clearAssistantRequest: () => setAssistantRequest(null),
    openAssistant: (request) => {
      if (request) setAssistantRequest({ ...request, id: Date.now() });
      setAssistantMounted(true);
      setAssistantOpen(true);
    },
    closeAssistant: () => setAssistantOpen(false),
  };

  return (
    <TripWorkspaceContext.Provider value={value}>
      {children}
    </TripWorkspaceContext.Provider>
  );
}

export function useTripWorkspace() {
  const ctx = useContext(TripWorkspaceContext);
  if (!ctx) {
    throw new Error('useTripWorkspace must be used within TripWorkspaceProvider');
  }
  return ctx;
}
