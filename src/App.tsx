import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  FolderPlus,
  KeyRound,
  Loader2,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  PlaneTakeoff,
  Plus,
  Search,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AmapConfig,
  DayStop,
  FlightInfo,
  PlaceItem,
  RouteSegment,
  SearchPoiResult,
  TransportMode,
  TripDay,
  TripPlan,
} from './types/trip';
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
  CHINA_HOT_CITIES,
  DAY_PALETTE,
  formatTripCitiesLabel,
  getTripCities,
} from './utils/geo';
import { TripMapCanvas } from './components/TripMapCanvas';
import { PlacePoolPanel } from './components/PlacePoolPanel';
import { ItineraryWorkbench } from './components/ItineraryWorkbench';
import { AmapKeyModal } from './components/AmapKeyModal';
import { BatchImportModal } from './components/BatchImportModal';
import { PlaceDetailModal } from './components/PlaceDetailModal';
import { NewTripModal } from './components/NewTripModal';
import { ExportItineraryModal } from './components/ExportItineraryModal';
import { FlightManagerModal } from './components/FlightManagerModal';
import { DayPlannerModal, type DayApplyPayload } from './components/DayPlannerModal';
import { isLlmConfigured } from './services/llmService';
import { findAirportByIata, findAirportByNameKeyword } from './data/airports';

export function App() {
  const [trips, setTrips] = useState<TripPlan[]>([]);
  const [activeTripId, setActiveTripId] = useState<string>('');
  const [config, setConfig] = useState<AmapConfig>({
    amapWebServiceKey: '',
    amapJsKey: '',
    amapSecurityCode: '',
  });
  const [hydrated, setHydrated] = useState(false);

  // UI view state
  const [focusedDayId, setFocusedDayId] = useState<string>('all');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [showPoolColumn, setShowPoolColumn] = useState(true);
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
  const lastPersistedSnapshotRef = useRef<string>('');

  // Load saved state on mount
  useEffect(() => {
    void (async () => {
      const { savedTrips, config: loadedCfg } = await loadInitialState();
      setConfig(loadedCfg);
      if (savedTrips && Array.isArray(savedTrips.trips) && savedTrips.trips.length > 0) {
        const initActiveId = savedTrips.activeTripId || savedTrips.trips[0].id;
        lastPersistedSnapshotRef.current = JSON.stringify({
          trips: savedTrips.trips,
          activeTripId: initActiveId,
        });
        setTrips(savedTrips.trips);
        setActiveTripId(initActiveId);
      } else {
        const demo = createSampleQuanzhouTrip();
        setTrips([demo]);
        setActiveTripId(demo.id);
      }
      setHydrated(true);
    })();
  }, []);

  // Auto-save whenever trips or activeTripId actually changes
  useEffect(() => {
    if (!hydrated || trips.length === 0) return;
    const nextSnapshot = JSON.stringify({ trips, activeTripId });
    if (nextSnapshot === lastPersistedSnapshotRef.current) return;

    const timer = setTimeout(() => {
      lastPersistedSnapshotRef.current = nextSnapshot;
      void persistTripsState(trips, activeTripId);
    }, 400);
    return () => clearTimeout(timer);
  }, [trips, activeTripId, hydrated]);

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

  const activeTrip = useMemo(
    () => trips.find((t) => t.id === activeTripId) || trips[0] || null,
    [trips, activeTripId]
  );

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

  const hasAmapKey = Boolean(config.amapWebServiceKey || config.amapJsKey);

  const updateActiveTrip = useCallback(
    (updater: (prev: TripPlan) => TripPlan) => {
      setTrips((prevTrips) =>
        prevTrips.map((t) =>
          t.id === activeTripId ? { ...updater(t), updatedAt: Date.now() } : t
        )
      );
    },
    [activeTripId]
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
        const defaultMode: TransportMode =
          straightM > 850000
            ? 'flight'
            : straightM > 55000
            ? 'train'
            : 'taxi';
        const mode = existing?.mode || defaultMode;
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
          const defaultMode: TransportMode =
            straightM > 850000 ? 'flight' : straightM > 55000 ? 'train' : 'taxi';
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
        d.setDate(d.getDate() + 1);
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

    const targetAirportName =
      direction === 'outbound' ? flight.arrAirport : flight.depAirport;
    const targetIata = direction === 'outbound' ? flight.arrIata : flight.depIata;
    const targetCity = direction === 'outbound' ? flight.arrCity : flight.depCity;
    const targetTerminal =
      direction === 'outbound' ? flight.arrTerminal : flight.depTerminal;

    // 1. Check if matching airport already exists in trip.places
    let airportPlace = activeTrip.places.find(
      (p) =>
        p.category === 'transport_hub' &&
        (p.name.includes(targetAirportName) ||
          targetAirportName.includes(p.name) ||
          (targetIata && p.name.includes(targetIata)))
    );

    let nextPlaces = [...activeTrip.places];

    if (!airportPlace) {
      // Resolve GCJ-02 coordinates from built-in airport DB or AMap search
      const dbAirport =
        (targetIata ? findAirportByIata(targetIata) : undefined) ||
        findAirportByNameKeyword(targetAirportName);
      let lng = dbAirport?.lng;
      let lat = dbAirport?.lat;
      let address = dbAirport ? `${dbAirport.city} · ${dbAirport.name}` : targetCity;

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

      const displayName = targetTerminal
        ? `${targetAirportName} ${targetTerminal}`
        : targetAirportName;
      const flightMemo =
        direction === 'outbound'
          ? `去程航班 ${flight.flightNo} (${flight.airline}) ${flight.depTime || ''} ${flight.depAirport}${flight.depTerminal || ''} → ${flight.arrTime || ''} 抵达`
          : `返程航班 ${flight.flightNo} (${flight.airline}) ${flight.depTime || ''} 起飞 → ${flight.arrTime || ''} 抵达 ${flight.arrAirport}${flight.arrTerminal || ''}`;

      airportPlace = {
        id: `p_airport_${Date.now()}_${direction}`,
        name: displayName,
        category: 'transport_hub',
        priority: 'confirmed',
        lng,
        lat,
        address,
        district: targetCity,
        visitMinutes: 30,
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
        ? `${flight.depTime} 起飞`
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

  if (!hydrated || !activeTrip) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-50 text-slate-600 gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-orange-500" />
        <span className="text-sm font-semibold">正在加载 TripMap 旅行攻略地图...</span>
      </div>
    );
  }

  const activeTargetDay =
    activeTrip.days.find((d) => d.id === focusedDayId) || activeTrip.days[0];

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-100 overflow-hidden">
      {/* TOP NAVIGATION & SEARCH BAR */}
      <header className="h-14 bg-white border-b border-slate-200 px-3.5 flex items-center justify-between gap-3 shrink-0 z-[1000]">
        {/* Brand + Trip Switcher */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPoolColumn(!showPoolColumn)}
            title={showPoolColumn ? '收起候选池侧栏' : '展开候选池侧栏'}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            {showPoolColumn ? (
              <PanelLeftClose className="w-4 h-4" />
            ) : (
              <PanelLeftOpen className="w-4 h-4" />
            )}
          </button>

          <div className="flex items-center gap-1.5">
            <div className="w-7 h-7 rounded-xl bg-gradient-to-br from-orange-500 to-rose-500 text-white flex items-center justify-center font-black text-sm shadow-2xs">
              图
            </div>
            <span className="font-extrabold text-sm text-slate-900 hidden sm:inline">
              TripMap
            </span>
          </div>

          {/* Trip Selector Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowTripMenu(!showTripMenu)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-xs font-bold text-slate-800 flex items-center gap-1.5 max-w-[220px] cursor-pointer"
            >
              <span className="truncate">{activeTrip.name}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            </button>

            {showTripMenu && (
              <div className="absolute left-0 top-10 w-72 bg-white rounded-2xl shadow-xl border border-slate-200 p-2 z-[1500] space-y-1">
                <div className="px-2.5 py-1 text-[11px] font-bold text-slate-400">
                  我的旅行方案 ({trips.length})
                </div>
                {trips.map((t) => (
                  <div
                    key={t.id}
                    className={`flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer ${
                      t.id === activeTrip.id
                        ? 'bg-orange-50 text-orange-900 font-bold'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                    onClick={() => {
                      setActiveTripId(t.id);
                      setFocusedDayId('all');
                      setSelectedPlaceId(null);
                      setShowTripMenu(false);
                    }}
                  >
                    <div className="truncate pr-2">
                      <div>{t.name}</div>
                      <div className="text-[10px] text-slate-400 font-normal">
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
                            setActiveTripId(next[0].id);
                          }
                        }}
                        className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}

                <div className="border-t border-slate-100 pt-1 mt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTripMenu(false);
                      setShowNewTripModal(true);
                    }}
                    className="w-full px-3 py-2 rounded-xl text-xs font-bold bg-orange-600 hover:bg-orange-700 text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FolderPlus className="w-3.5 h-3.5" /> 新建我的元旦行程
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowNewTripModal(true)}
            className="px-2.5 py-1.5 rounded-xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-700 text-xs font-bold hidden xl:inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> 新建行程
          </button>
        </div>

        {/* Center Search + Batch Xiaohongshu Import */}
        <div
          ref={searchBoxRef}
          className="flex-1 max-w-xl flex items-center gap-2 relative"
        >
          <form
            onSubmit={handleRunSearch}
            className="flex-1 flex items-center bg-slate-100 focus-within:bg-white focus-within:ring-2 focus-within:ring-orange-500 border border-slate-200 rounded-xl px-2.5 py-1 transition"
          >
            <button
              type="button"
              onClick={() => {
                setShowSearchDropdown(false);
                setShowCityPopover(!showCityPopover);
              }}
              title="切换搜索城市视野或增删目的地城市（支持 1～5 个）"
              className="flex items-center gap-1 pr-2 mr-2 border-r border-slate-300 text-xs font-bold text-slate-800 hover:text-orange-600 shrink-0 cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-orange-500" />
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
              className="flex-1 bg-transparent text-xs text-slate-800 focus:outline-none py-1"
            />

            <button
              type="submit"
              disabled={searching}
              className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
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
            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-orange-500 hover:opacity-95 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>粘贴攻略批量识点</span>
          </button>

          {/* Multi-City Scope & 1..5 Cities Manager Popover */}
          {showCityPopover && (
            <div className="absolute left-0 top-11 w-[360px] bg-white rounded-2xl shadow-2xl border border-slate-200 p-3.5 z-[1650] space-y-3">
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
                <div className="text-[11px] text-amber-700 bg-amber-50 px-2.5 py-1.5 rounded-lg">
                  已选满 5 个目的地城市（如需替换可先点城市右侧 × 移除）
                </div>
              )}
            </div>
          )}

          {/* Search Results Dropdown */}
          {showSearchDropdown && (
            <div className="absolute left-0 right-0 top-11 bg-white rounded-2xl shadow-2xl border border-slate-200 p-3 z-[1600] max-h-[420px] overflow-y-auto space-y-2">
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
                        <span className="text-sm">{meta.emoji}</span>
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {poi.name}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 shrink-0">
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
                            handleAddSearchResult(poi, activeTargetDay.id)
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
            </div>
          )}
        </div>

        {/* Right Actions: Departure & Flight + AMap Key Status + Export */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFlightModal(true)}
            className="px-2.5 py-1.5 rounded-xl text-xs font-bold border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 flex items-center gap-1.5 transition cursor-pointer"
            title="设置行程出发城市、输入航班号识别出发到达时间"
          >
            <PlaneTakeoff className="w-3.5 h-3.5 text-sky-600" />
            <span>{activeTrip.departureCity || '上海'}出发</span>
            {activeTrip.outboundFlight?.flightNo && (
              <span className="hidden xl:inline text-[11px] px-1.5 py-0.2 rounded bg-sky-600 text-white font-mono">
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
            className="px-2.5 py-1.5 rounded-xl text-xs font-bold border border-violet-200 bg-violet-50 hover:bg-violet-100 text-violet-800 flex items-center gap-1 transition cursor-pointer"
            title={
              isLlmConfigured(config)
                ? `当前模型：${config.llmModel}，点击用 AI 规划行程`
                : '使用 AI 规划当日空白时段与交通方式'
            }
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-600" />
            <span className="hidden lg:inline">AI 规划</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setKeyModalInitialTab('amap');
              setShowKeyModal(true);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition cursor-pointer ${
              hasAmapKey
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                hasAmapKey ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'
              }`}
            />
            <KeyRound className="w-3.5 h-3.5" />
            <span className="hidden md:inline">
              {hasAmapKey ? '高德已连接' : '配置高德Key'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>导出行程单</span>
          </button>
        </div>
      </header>

      {/* MAIN WORKSPACE: CANDIDATE POOL + DAILY/HOTEL/BUDGET WORKBENCH + INTERACTIVE MAP */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {showPoolColumn && (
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
            onAddPlaceToDay={handleQuickAddPlaceToDay}
            onOpenBatchModal={() => setShowBatchModal(true)}
          />
        )}

        <ItineraryWorkbench
          trip={activeTrip}
          focusedDayId={focusedDayId}
          onChangeFocusedDay={setFocusedDayId}
          onSelectPlace={(pid) => setSelectedPlaceId(pid)}
          onEditPlace={(place) => setEditingPlaceState({ place, isNew: false })}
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
          onDropItemToDay={handleDropItemToDay}
          onMoveStopOrder={handleMoveStopOrder}
          onRemoveStop={handleRemoveStop}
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
          onChangeSegmentMode={handleChangeSegmentMode}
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
          onSetHotelAsDayEndpoint={handleSetHotelAsDayEndpoint}
          onUpdateTravelersCount={(count) =>
            updateActiveTrip((prev) => ({ ...prev, travelersCount: count }))
          }
          config={config}
          onOpenFlightManager={() => setShowFlightModal(true)}
          onOpenAiPlanner={(dayId) => {
            setAiPlannerDayId(dayId || activeTrip.days[0]?.id || '');
            setShowAiPlannerModal(true);
          }}
        />

        <div className="flex-1 min-w-0 h-full relative">
          <TripMapCanvas
            trip={activeTrip}
            focusedDayId={focusedDayId}
            selectedPlaceId={selectedPlaceId}
            flyTarget={flyTarget}
            pickMode={pickMode}
            onTogglePickMode={() => setPickMode(!pickMode)}
            onMapPickPoint={handleMapPickPoint}
            onSelectPlace={setSelectedPlaceId}
            onEditPlace={(place) =>
              setEditingPlaceState({ place, isNew: false })
            }
            onQuickAddToDay={handleQuickAddPlaceToDay}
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
      </div>

      {/* MODALS */}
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
        onSyncAirportToItinerary={handleSyncAirportToItinerary}
        onOpenApiKeySettings={(tab) => {
          setKeyModalInitialTab(tab);
          setShowKeyModal(true);
        }}
      />

      <DayPlannerModal
        isOpen={showAiPlannerModal}
        trip={activeTrip}
        config={config}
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
        onApply={handleApplyAiPlan}
      />

      <BatchImportModal
        isOpen={showBatchModal}
        cities={tripCities}
        config={config}
        days={activeTrip.days}
        onClose={() => setShowBatchModal(false)}
        onImportPlaces={handleBatchImportPlaces}
      />

      <PlaceDetailModal
        isOpen={Boolean(editingPlaceState)}
        place={editingPlaceState?.place || null}
        isNew={editingPlaceState?.isNew}
        onClose={() => setEditingPlaceState(null)}
        onSave={handleSavePlaceModal}
        onDelete={handleDeletePlace}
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
        }}
      />

      <ExportItineraryModal
        isOpen={showExportModal}
        trip={activeTrip}
        onClose={() => setShowExportModal(false)}
        onImportTripJson={(imported) => {
          setTrips((prev) => [imported, ...prev]);
          setActiveTripId(imported.id);
          setFocusedDayId('all');
        }}
      />
    </div>
  );
}
export default App;
