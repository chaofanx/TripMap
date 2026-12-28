'use client';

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
import { microChangeAction, saveExpenseAction } from '@/actions/workspace';
import { saveAmapConfig, saveSingleTripSnapshot } from '@/services/mapService';
import type { AuthUser, OAuthProvider } from '@/services/authService';
import type {
  AmapConfig,
  PlaceItem,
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
  setTripLocal: (next: TripPlan, nextVersion?: number) => void;
  updateTrip: (updater: (prev: TripPlan) => TripPlan) => void;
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

  const [selectedDayId, setSelectedDayId] = useState<string | null>(initialTrip.days[0]?.id ?? null);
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

  useEffect(() => {
    tripRef.current = trip;
  }, [trip]);
  useEffect(() => {
    versionRef.current = version;
  }, [version]);

  // Keep local state in sync when switching trips
  const prevTripIdRef = useRef(initialTrip.id);
  useEffect(() => {
    if (prevTripIdRef.current !== initialTrip.id) {
      prevTripIdRef.current = initialTrip.id;
      setTrip(initialTrip);
      setVersion(initialVersion);
      setIsShared(initialIsShared);
      setSelectedDayId(initialTrip.days[0]?.id ?? null);
      setSelectedPlaceId(null);
      setConflict(false);
      setSaveError(null);
      dirtyRef.current = false;
    }
  }, [initialTrip, initialVersion, initialIsShared]);

  const flushSave = useCallback((): Promise<boolean> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current || conflict) return Promise.resolve(!conflict);

    saveQueueRef.current = saveQueueRef.current.then(async () => {
      if (!dirtyRef.current) return true;
      setSaving(true);
      try {
        const snapshot = tripRef.current;
        const expectedVersion = versionRef.current;
        const res = await saveSingleTripSnapshot(snapshot.id, snapshot, expectedVersion);
        if (!res.ok) {
          if (res.conflict) setConflict(true);
          setSaveError(res.error);
          return false;
        }
        versionRef.current = res.version;
        setVersion(res.version);
        if (tripRef.current === snapshot) dirtyRef.current = false;
        setSaveError(null);
        setConflict(false);
        return true;
      } finally {
        setSaving(false);
      }
    });
    return saveQueueRef.current;
  }, [conflict]);

  const setTripLocal = useCallback((next: TripPlan, nextVersion?: number) => {
    tripRef.current = next;
    setTrip(next);
    if (typeof nextVersion === 'number') {
      versionRef.current = nextVersion;
      setVersion(nextVersion);
      dirtyRef.current = false;
    }
    setConflict(false);
    setSaveError(null);
  }, []);

  const updateTrip = useCallback(
    (updater: (prev: TripPlan) => TripPlan) => {
      setTrip((prev) => {
        const next = updater(prev);
        if (next === prev) return prev;
        const stamped = { ...next, updatedAt: Date.now() };
        tripRef.current = stamped;
        dirtyRef.current = true;
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
          void flushSave();
        }, 700);
        return stamped;
      });
    },
    [flushSave]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  const applyMicroChange = useCallback(async (change: MicroChange): Promise<boolean> => {
    const res = await microChangeAction(change);
    if (!res.ok) {
      toast.danger(res.message);
      if (res.conflict) setConflict(true);
      return false;
    }
    setTripLocal(res.trip, res.version);
    return true;
  }, [setTripLocal]);

  const saveExpense = useCallback(
    async (previous: TripExpense | null, expense: TripExpense | null): Promise<boolean> => {
      const res = await saveExpenseAction({ tripId: tripRef.current.id, previous, expense });
      if (!res.ok) {
        toast.danger(res.message);
        if (res.conflict) setConflict(true);
        return false;
      }
      setTripLocal(res.trip, res.version);
      return true;
    },
    [setTripLocal]
  );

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
    setTripLocal,
    updateTrip,
    flushSave,
    applyMicroChange,
    saveExpense,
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
