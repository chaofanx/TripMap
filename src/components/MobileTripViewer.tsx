import { WeatherBadge } from './WeatherBadge';
import type { ListsViewProps } from './ListsView';
import { type DayWeatherSummary, assessStopScheduleRisks } from '../utils/scheduleGuard';
import { Button, Dropdown, Input, Label, Separator, Tabs } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import { ImagePreview } from '@/components/ImagePreview';
import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Armchair,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Award,
  BedDouble,
  Bookmark,
  CalendarCheck2,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Ellipsis,
  ExternalLink,
  Home,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Loader2,
  Lock,
  LockOpen,
  Luggage,
  Map as MapIcon,
  MapPin,
  MapPinPlus,
  Navigation,
  Pencil,
  PlaneTakeoff,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  StickyNote,
  TrainFront,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  CategoryIcon,
  HotelIcon,
  TransportIcon,
} from '@/components/icons/TripIcons';
import {
  getStopMinutes,
  getTransportTypeLabel,
  isTrainTransport,
  type FlightInfo,
  type PlaceItem,
  type RouteSegment,
  type TripBookingItem,
  type TripChecklistGroup,
  type TripExpense,
  type TripPlan,
  type TripSettlement,
  type TripTransportLeg,
} from '../types/trip';
import type { ExpensePrefill } from '../utils/expense';
import {
  assessDayWorkload,
  CATEGORY_META,
  TRANSPORT_META,
} from '../constants/ui';
import {
  calcStraightDistanceMeters,
  formatDistance,
  formatDuration,
  formatTripCitiesLabel,
  getTripCities,
} from '../utils/geo';
import { TripMapCanvas } from './TripMapCanvas';
import { CityCover } from './ui/CityCover';
import { type ArrivalActions, NextStopCard } from './NextStopCard';
import { tripPhase } from '../utils/tripPhase';
import {
  formatCompactDuration,
  formatDateWithWeekday,
  formatHoursDecimal,
  formatShortMD,
  formatTripDateRange,
  summarizeDay,
  TIME_SLOT_RANGE,
} from '../utils/dayFormat';
import { ledgerTotal } from '../utils/ledger';
import { unit, type Exchange } from '../types/currency';
import { searchPoisAcrossCities } from '../services/mapService';
import type { AmapConfig, DayStop, SearchPoiResult, TripDay } from '../types/trip';
import {
  toMobileView,
  type MobileMoreSection,
  type MobileTab,
  type TripRouteSection,
} from '../utils/tripRoute';

const CostsView = lazy(() =>
  import('./CostsView').then((m) => ({ default: m.CostsView }))
);
const TransportsView = lazy(() =>
  import('./TransportsView').then((m) => ({ default: m.TransportsView }))
);
const BookingsView = lazy(() =>
  import('./BookingsView').then((m) => ({ default: m.BookingsView }))
);
const ListsView = lazy(() =>
  import('./ListsView').then((m) => ({ default: m.ListsView }))
);

interface MobileTripViewerProps extends ArrivalActions {
  today: string;
  config: AmapConfig;
  offlineBadge?: React.ReactNode;
  saving: boolean;
  saveNotice: React.ReactNode;
  hasAmapKey: boolean;
  refreshingRoutes: boolean;
  currentUser?: { id: string; displayName: string } | null;
  onPick: (lng: number, lat: number) => void;
  onBatch: () => void;
  onPlan: (id: string) => void;
  onAddDay: () => void;
  onDate: (id: string, date: string) => void;
  onAdd: (poi: SearchPoiResult, dayId: string | null) => Promise<void>;
  onSchedule: (id: string, dayId: string) => Promise<void>;
  onEditPlace: (place: PlaceItem) => void;
  onMove: (id: string, index: number, delta: -1 | 1) => Promise<void>;
  onTransfer: (id: string, stopId: string, day: TripDay) => Promise<void>;
  onRemove: (dayId: string, id: string) => Promise<void>;
  onPatch: (dayId: string, id: string, patch: Pick<DayStop, 'stayMinutes' | 'locked'>) => void;
  onExchange: (exchange: Exchange) => void;
  onAddSettlement: (settlement: TripSettlement) => void;
  onRemoveSettlement: (settlementId: string) => void;
  onOpenFlightManager: () => void;
  onSaveExtraTransports: (legs: TripTransportLeg[]) => void;
  onUpdateSegmentPatch: (dayId: string, segKey: string, patch: Partial<RouteSegment>) => void;
  onRefreshAllRealRoutes: () => void;
  onSaveBookings: (bookings: TripBookingItem[]) => void;
  onQuickRecordBookings?: (bookings: TripBookingItem[]) => Promise<void>;
  onSaveChecklists: (groups: TripChecklistGroup[]) => void;
  onOpenTravelerManager?: () => void;
  weatherByDate: Record<string, DayWeatherSummary>;
  onToggleChecklistItem: ListsViewProps['onToggleChecklistItem'];
  trip: TripPlan;
  trips: TripPlan[];
  section: TripRouteSection;
  focusedDayId: string;
  selectedPlaceId: string | null;
  onBackHome: () => void;
  onSwitchTrip: (tripId: string) => void;
  onChangeSection: (section: TripRouteSection) => void;
  onChangeFocusedDay: (dayId: string) => void;
  onSelectPlace: (placeId: string | null) => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onOpenEditExpense: (expense: TripExpense) => void;
}

function buildAmapNavUrl(place: Pick<PlaceItem, 'lng' | 'lat' | 'name'>): string {
  return `https://uri.amap.com/marker?position=${place.lng},${
    place.lat
  }&name=${encodeURIComponent(place.name)}`;
}

const BigTransportReadCard: React.FC<{
  label: string;
  info: FlightInfo;
}> = ({ label, info }) => {
  const isTrain = isTrainTransport(info);
  return (
    <div
      className="rounded-xl bg-surface-secondary p-3 space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
              isTrain ? 'bg-violet-500/10 text-violet-700' : 'bg-sky-500/10 text-sky-700'
            }`}
          >
            {label}
          </span>
          <span className="text-xs font-semibold text-[#16181d] truncate inline-flex items-center gap-1">
            {isTrain ? <TrainFront className="w-3.5 h-3.5 shrink-0" /> : <PlaneTakeoff className="w-3.5 h-3.5 shrink-0" />}
            {info.flightNo || getTransportTypeLabel(info)}
          </span>
          {info.airline && (
            <span className="text-[11px] text-[#5f6672] truncate">
              {info.airline}
            </span>
          )}
        </div>
        <div className="text-[11px] text-[#5f6672] shrink-0">
          {info.date}
          {info.cost ? ` · ¥${info.cost}` : ''}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 bg-white rounded-lg px-2.5 py-2">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-[#16181d] leading-tight">
            {info.depTime || '--:--'}
          </div>
          <div className="text-[11px] text-[#5f6672] truncate">
            {info.depAirport || info.depCity}
            {info.depTerminal ? ` ${info.depTerminal}` : ''}
          </div>
        </div>

        <div className="text-center px-2 shrink-0">
          <div className="text-[10px] text-[#9aa1ad]">
            {info.durationMinutes > 0 ? formatDuration(info.durationMinutes) : '直达'}
          </div>
          <div className="text-xs text-[#9aa1ad] leading-none">───▶</div>
        </div>

        <div className="min-w-0 text-right">
          <div className="text-sm font-semibold text-[#16181d] leading-tight">
            {info.arrTime || '--:--'}
            {info.arriveDayDiff ? (
              <span className="text-[10px] text-orange-600 font-semibold ml-0.5">
                +{info.arriveDayDiff}天
              </span>
            ) : null}
          </div>
          <div className="text-[11px] text-[#5f6672] truncate">
            {info.arrAirport || info.arrCity}
            {info.arrTerminal ? ` ${info.arrTerminal}` : ''}
          </div>
        </div>
      </div>

      {(info.seatInfo || info.note) && (
        <div className="text-[11px] text-[#5f6672] flex flex-wrap gap-x-2 gap-y-0.5">
          {info.seatInfo && <span className="inline-flex items-center gap-1"><Armchair className="w-3 h-3 shrink-0" />{info.seatInfo}</span>}
          {info.note && <span className="inline-flex items-center gap-1"><StickyNote className="w-3 h-3 shrink-0" />{info.note}</span>}
        </div>
      )}
    </div>
  );
};

export const MobileTripViewer: React.FC<MobileTripViewerProps> = ({
  today, config, offlineBadge, saving, saveNotice, hasAmapKey, refreshingRoutes, currentUser,
  onPick, onBatch, onPlan, onAddDay, onDate,
  onAdd, onSchedule, onEditPlace, onMove, onTransfer, onRemove, onPatch,
  onExchange, onAddSettlement, onRemoveSettlement,
  onOpenFlightManager, onSaveExtraTransports, onUpdateSegmentPatch,
  onRefreshAllRealRoutes, onSaveBookings, onQuickRecordBookings, onSaveChecklists, onOpenTravelerManager,
  weatherByDate, onToggleStopArrival, onResetDayArrivals, onOpenPlanB, onToggleChecklistItem,
  trip,
  trips,
  section,
  focusedDayId: initialFocus,
  selectedPlaceId,
  onBackHome,
  onSwitchTrip,
  onChangeSection,
  onChangeFocusedDay: changeFocus,
  onSelectPlace,
  onOpenAddExpense,
  onOpenEditExpense,
}) => {
  const phase = tripPhase(trip.days, today);
  const current = phase.current;
  const [focusedDayId, setFocusedDayId] = useState(() =>
    current?.id || (trip.days.some(d => d.id === initialFocus) ? initialFocus : 'all'));
  useEffect(() => {
    if (focusedDayId !== 'all' && !trip.days.some(d => d.id === focusedDayId)) {
      setFocusedDayId(current?.id || 'all');
    }
  }, [trip.days, focusedDayId, current?.id]);
  const [preview, setPreview] = useState(false);
  const [picking, setPicking] = useState(false);
  const [editId, setEditId] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchPoiResult[]>([]);
  const [notice, setNotice] = useState('');
  const [searching, setSearching] = useState(false);
  const target = trip.days.find(d => d.id === focusedDayId) || current || trip.days[0];
  const tabScrollRef = useRef({ schedule: 0, pool: 0, costs: 0, more: 0 });
  const onChangeFocusedDay = (id: string) => {
    if (id !== focusedDayId) tabScrollRef.current.schedule = 0;
    setFocusedDayId(id);
    changeFocus(id);
    setEditId('');
  };
  const { tab: activeTab, moreSection: routeMoreSection } = toMobileView(section);
  const [lastMoreSection, setLastMoreSection] = useState<MobileMoreSection>(
    routeMoreSection ?? 'transports'
  );
  const moreSection: MobileMoreSection = routeMoreSection ?? lastMoreSection;
  const [mapMounted, setMapMounted] = useState(activeTab === 'map');
  useEffect(() => {
    if (routeMoreSection) setLastMoreSection(routeMoreSection);
  }, [routeMoreSection]);
  useEffect(() => {
    if (activeTab === 'map') setMapMounted(true);
  }, [activeTab]);
  const [showTripMenu, setShowTripMenu] = useState(false);
  const [showBigTransport, setShowBigTransport] = useState(false);
  const [detailPlace, setDetailPlace] = useState<PlaceItem | null>(null);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [toolsDayId, setToolsDayId] = useState<string | null>(null);
  const [expandedSegKey, setExpandedSegKey] = useState<string | null>(null);
  const travelersCount = Math.max(1, trip.travelers?.length || trip.travelersCount || 1);

  const tripCities = useMemo(() => getTripCities(trip), [trip]);
  const citiesLabel = useMemo(
    () => formatTripCitiesLabel(tripCities),
    [tripCities]
  );

  const placeById = useMemo(
    () => Object.fromEntries(trip.places.map((p) => [p.id, p])),
    [trip.places]
  );

  const scheduledPlaceIds = useMemo(() => {
    const ids = new Set<string>();
    trip.days.forEach((d) => {
      d.stops.forEach((s) => {
        ids.add(s.placeId);
      });
    });
    return ids;
  }, [trip.days]);

  const unscheduledPlaces = useMemo(
    () => trip.places.filter((p) => !scheduledPlaceIds.has(p.id)),
    [trip.places, scheduledPlaceIds]
  );

  const hotels = useMemo(
    () => trip.places.filter((p) => p.category === 'hotel'),
    [trip.places]
  );

  const coreSpots = useMemo(
    () =>
      trip.places.filter(
        (p) =>
          p.category !== 'hotel' &&
          p.category !== 'transport_hub' &&
          p.priority === 'confirmed'
      ),
    [trip.places]
  );

  const hotelMetrics = useMemo(() => {
    const metrics: Record<
      string,
      { avgMeters: number; within3km: number; isBest: boolean }
    > = {};
    let bestId = '';
    let minAvg = Infinity;

    hotels.forEach((h) => {
      if (coreSpots.length === 0) {
        metrics[h.id] = { avgMeters: 0, within3km: 0, isBest: false };
        return;
      }
      let sum = 0;
      let near = 0;
      coreSpots.forEach((sp) => {
        const d = calcStraightDistanceMeters(h.lng, h.lat, sp.lng, sp.lat);
        sum += d;
        if (d <= 3000) near++;
      });
      const avg = Math.round(sum / coreSpots.length);
      metrics[h.id] = { avgMeters: avg, within3km: near, isBest: false };
      if (avg < minAvg) {
        minAvg = avg;
        bestId = h.id;
      }
    });

    if (bestId && hotels.length > 1 && coreSpots.length > 0) {
      metrics[bestId].isBest = true;
    }
    return metrics;
  }, [hotels, coreSpots]);

  const visibleDays =
    focusedDayId === 'all'
      ? trip.days
      : trip.days.filter((d) => d.id === focusedDayId);

  useLayoutEffect(() => {
    window.scrollTo(0, activeTab === 'map' ? 0 : tabScrollRef.current[activeTab]);
  }, [activeTab]);

  const handleSwitchTab = (nextTab: MobileTab, pickPoint = false) => {
    setPicking(pickPoint);
    if (pickPoint) onSelectPlace(null);
    if (nextTab === activeTab) return;
    if (nextTab === 'map') {
      setMapMounted(true);
    }
    if (activeTab !== 'map') {
      tabScrollRef.current[activeTab] = window.scrollY;
    }
    const nextSection: TripRouteSection =
      nextTab === 'schedule'
        ? 'plan'
        : nextTab === 'more'
        ? lastMoreSection
        : nextTab;
    onChangeSection(nextSection);
  };

  const handleSelectScheduleDay = (id: string) => {
    onChangeFocusedDay(id);
    tabScrollRef.current.schedule = 0;
    window.scrollTo(0, 0);
  };

  const handleLocateOnMap = (placeId: string, dayId?: string) => {
    if (dayId) {
      onChangeFocusedDay(dayId);
    }
    onSelectPlace(placeId);
    setDetailPlace(null);
    handleSwitchTab('map');
  };

  return (
    <div
      className={`w-full flex flex-col tripmap-ambient-bg ${
        activeTab === 'map' ? 'h-dvh overflow-hidden' : 'min-h-svh'
      }`}
    >
      {/* Frosted Header: same trip switcher block as the desktop top bar */}
      <header className="sticky top-0 z-[1000] tripmap-topbar safe-pt">
        <div className="px-2.5 h-14 flex items-center gap-1.5">
          <button
            type="button"
            onClick={onBackHome}
            aria-label="返回行程主页"
            className="w-9 h-9 rounded-full text-[#5f6672] active:bg-black/[0.05] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Home className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={() => setShowTripMenu((v) => !v)}
            aria-label={`切换行程，当前 ${trip.name}`}
            className="flex-1 min-w-0 h-11 pl-1 pr-2 rounded-xl active:bg-black/[0.04] flex items-center gap-2.5 text-left cursor-pointer"
          >
            <span className="w-9 h-9 rounded-[10px] overflow-hidden shrink-0 shadow-2xs">
              <CityCover seed={tripCities[0] || trip.id} />
            </span>
            <span className="min-w-0 flex flex-col leading-tight">
              <span className="flex items-center gap-1 text-[15px] font-semibold text-[#16181d]">
                <span className="truncate">{trip.name}</span>
                <ChevronDown className="size-3.5 text-[#9aa1ad] shrink-0" />
              </span>
              <span className="flex items-center gap-1.5 text-xs text-[#5f6672] mt-0.5 tabular-nums min-w-0">
                <span
                  role="img"
                  aria-label={saving ? '同步中' : '已同步'}
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${saving ? 'bg-[#f59e0b] animate-pulse' : 'bg-[#12a150]'}`}
                />
                <span className="truncate">
                  {formatTripDateRange(trip.days)} · {travelersCount} 人
                </span>
              </span>
            </span>
          </button>

          {offlineBadge || (
            <span
              title={phase.label}
              className="px-2.5 py-1 rounded-full bg-[#f1f3f6] text-[#363b45] text-[11px] font-semibold shrink-0 whitespace-nowrap"
            >
              {phase.label.split(' · ').pop()}
            </span>
          )}
        </div>
      </header>

      {/* Trip Switcher Dropdown */}
      {showTripMenu && (
        <Modal
          title="切换行程"
          onDismiss={() => setShowTripMenu(false)} closeOnBackdrop
          placement="top" className="w-full rounded-2xl p-2 z-[1200] max-h-[60dvh] overflow-y-auto overscroll-contain space-y-1"
        >
            <div className="flex items-center justify-between px-2.5 py-1.5">
              <span className="text-[13px] font-semibold text-[#16181d]">
                切换行程 <span className="text-[#9aa1ad] tabular-nums">{trips.length}</span>
              </span>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => {
                  setShowTripMenu(false);
                  onBackHome();
                }}
                className="text-xs font-semibold text-accent rounded-full"
              >
                全部行程 →
              </Button>
            </div>
            {trips.map((t) => {
              const cities = getTripCities(t);
              const isCurrent = t.id === trip.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onSwitchTrip(t.id);
                    setShowTripMenu(false);
                  }}
                  aria-current={isCurrent || undefined}
                  className={`w-full flex items-center gap-2.5 text-left p-2 rounded-xl transition cursor-pointer ${
                    isCurrent ? 'bg-[#16181d]/[0.05]' : 'active:bg-black/[0.04]'
                  }`}
                >
                  <span className="w-10 h-10 rounded-[10px] overflow-hidden shrink-0">
                    <CityCover seed={cities[0] || t.id} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-[#16181d] truncate">{t.name}</span>
                    <span className="block text-xs text-[#5f6672] truncate mt-0.5 tabular-nums">
                      {formatTripCitiesLabel(cities)} · {formatTripDateRange(t.days)} · {t.places.length} 地点
                    </span>
                  </span>
                  {isCurrent && <Check className="w-4 h-4 text-accent shrink-0" />}
                </button>
              );
            })}
        </Modal>
      )}

      {saveNotice && <div className="relative z-[900]">{saveNotice}</div>}

      {/* Lazy-mount Map on first visit, then keep mounted so Leaflet dimensions & panTo stay instant */}
      {mapMounted && (
        <div
          aria-hidden={activeTab !== 'map'}
          className={`fixed inset-x-0 bottom-0 top-[calc(3.5rem+env(safe-area-inset-top,0px))] transition-opacity duration-150 ${
            activeTab === 'map'
              ? 'z-[500] opacity-100 pointer-events-auto visible'
              : 'z-0 opacity-0 pointer-events-none invisible'
          }`}
        >
          <TripMapCanvas
            trip={trip}
            focusedDayId={focusedDayId}
            selectedPlaceId={selectedPlaceId}
            mobileLayout
            pickMode={picking && activeTab === 'map'}
            onMapPickPoint={(lng, lat) => {
              setPicking(false);
              onPick(lng, lat);
            }}
            onChangeFocusedDay={onChangeFocusedDay}
            onSelectPlace={onSelectPlace}
            onViewPlaceDetail={(p) => setDetailPlace(p)}
          />
          {activeTab === 'map' && !selectedPlaceId && (
            <Button size="sm" type="button"
              className="tripmap-dark-pill absolute right-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-[500] h-10 px-4 text-[13px] font-medium gap-1.5"
              onPress={() => { onSelectPlace(null); setPicking(!picking); }}>
              {picking ? <X className="w-4 h-4" /> : <MapPinPlus className="w-4 h-4" />}
              {picking ? '轻点地图选址 · 取消' : '地图选点'}
            </Button>
          )}
        </div>
      )}

      {/* Scroll the document on every tab except the fixed map. */}
      <main className="relative z-10 flex-1 flex flex-col">
        {/* Daily schedule */}
        {activeTab === 'schedule' && (
          <div className="flex-1 flex flex-col">
            {/* Sticky Day Strip (same pills as the desktop planner) */}
            <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-20 tripmap-topbar px-3 py-2 flex items-center gap-1.5">
              <Tabs
                selectedKey={focusedDayId}
                onSelectionChange={(key) => {
                  if (key != null) handleSelectScheduleDay(String(key));
                }}
                className="flex-1 min-w-0 gap-0"
              >
                <Tabs.ListContainer className="bg-transparent rounded-none">
                  <Tabs.List
                    aria-label="按天筛选行程"
                    className="items-center gap-2 p-0"
                  >
                    {trip.days.length > 1 && (
                      <Tabs.Tab
                        id="all"
                        className={`w-auto h-[38px] px-3 rounded-xl text-xs font-semibold shrink-0 transition cursor-pointer opacity-100 ${
                          focusedDayId === 'all'
                            ? 'bg-[#16181d] text-white shadow-xs'
                            : 'bg-[#f7f8fa] text-[#5f6672] active:bg-[#eef0f3]'
                        }`}
                        style={
                          focusedDayId === 'all' ? { color: '#ffffff' } : undefined
                        }
                      >
                        全部
                      </Tabs.Tab>
                    )}
                    {trip.days.map((d) => {
                      const active = focusedDayId === d.id;
                      const dateLabel = current?.id === d.id ? '今天' : formatShortMD(d.date);
                      return (
                        <Tabs.Tab
                          key={d.id}
                          id={d.id}
                          className={`w-auto h-[38px] px-2.5 rounded-xl text-[13px] font-semibold flex items-center gap-1.5 shrink-0 tabular-nums transition cursor-pointer opacity-100 ${
                            active
                              ? 'bg-[#16181d] text-white shadow-xs'
                              : 'bg-[#f7f8fa] text-[#16181d] active:bg-[#eef0f3]'
                          }`}
                          style={active ? { color: '#ffffff' } : undefined}
                        >
                          <span
                            className="w-[7px] h-[7px] rounded-full shrink-0"
                            style={{ backgroundColor: d.color }}
                          />
                          <span>D{d.dayNumber}</span>
                          {dateLabel && (
                            <span className={`text-xs font-medium ${active ? 'text-white/80' : 'text-[#9aa1ad]'}`}>
                              {dateLabel}
                            </span>
                          )}
                        </Tabs.Tab>
                      );
                    })}
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
              <button
                type="button"
                onClick={onAddDay}
                aria-label="增加一天"
                className="h-[38px] w-[38px] rounded-xl bg-[#f7f8fa] active:bg-[#eef0f3] text-[#5f6672] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {/* Day Actions */}
            <div className="flex items-center gap-2 px-3 pt-3 overflow-x-auto no-scrollbar whitespace-nowrap shrink-0">
              <Button
                size="sm"
                type="button"
                onPress={() => handleSwitchTab('pool')}
                className="tripmap-dark-pill h-[34px] px-3.5 text-[13px] font-medium gap-1.5 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {current && current.id === focusedDayId ? '临时加站' : '添加地点'}
              </Button>
              {target && (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onPress={() => onPlan(target.id)}
                  className="tripmap-ai-pill h-[34px] px-3.5 text-[13px] font-medium gap-1.5 shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                  AI 排程
                </Button>
              )}
              {current && (focusedDayId !== current.id || preview) && (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onPress={() => {
                    handleSelectScheduleDay(current.id);
                    setPreview(false);
                  }}
                  className="h-[34px] px-3.5 text-[13px] font-medium rounded-full gap-1.5 shrink-0"
                >
                  <CalendarCheck2 className="w-3.5 h-3.5 text-[#5f6672]" />
                  回到今天
                </Button>
              )}
              {!current && target && (
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onPress={() => {
                    if (!preview) onChangeFocusedDay(target.id);
                    setPreview(!preview);
                  }}
                  className="h-[34px] px-3.5 text-[13px] font-medium rounded-full gap-1.5 shrink-0"
                >
                  <Navigation className="w-3.5 h-3.5 text-[#5f6672]" />
                  {preview ? '返回安排' : '预览路书'}
                </Button>
              )}
            </div>

            <div key={focusedDayId} className="p-3 space-y-3 pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">
              {phase.kind === 'review' && !preview && (
                <button
                  type="button"
                  onClick={() => handleSwitchTab('costs')}
                  className="tripmap-card w-full p-4 text-left cursor-pointer"
                >
                  <div className="text-[15px] font-semibold text-[#16181d]">
                    路线回顾 · {trip.days.length} 天 {trip.days.reduce((n, d) => n + d.stops.length, 0)} 站
                  </div>
                  <div className="mt-1 text-[13px] text-[#5f6672] tabular-nums">
                    实际开销{' '}
                    <strong className="text-[#16181d] font-semibold">
                      {unit(trip.exchange?.currency)}{ledgerTotal(trip).toFixed(2)}
                    </strong>
                    <span className="text-accent font-medium"> · 查看账本 →</span>
                  </div>
                </button>
              )}
              {(current || preview) && <NextStopCard
                onToggleStopArrival={onToggleStopArrival} onResetDayArrivals={onResetDayArrivals}
                onOpenPlanB={onOpenPlanB} trip={trip} places={placeById}
                focusedDayId={target?.id || focusedDayId} preview={preview || target?.id !== current?.id} navigationUrl={buildAmapNavUrl} />}
              {/* Round-Trip Big Transport Summary Card */}
              {(trip.outboundFlight || trip.returnFlight) && (
                <div className="tripmap-card overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowBigTransport((v) => !v)}
                    aria-expanded={showBigTransport}
                    className="w-full text-left px-4 py-3 flex items-center gap-3 cursor-pointer"
                  >
                    <span className="w-9 h-9 rounded-xl bg-[#1a6dff]/10 text-[#1a6dff] flex items-center justify-center shrink-0">
                      {isTrainTransport(trip.outboundFlight || trip.returnFlight) ? (
                        <TrainFront className="w-[17px] h-[17px]" />
                      ) : (
                        <PlaneTakeoff className="w-[17px] h-[17px]" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[15px] font-semibold text-[#16181d] truncate">
                        {trip.departureCity || '出发地'}往返大交通
                      </div>
                      <div className="text-[12.5px] text-[#5f6672] truncate tabular-nums mt-0.5">
                        {trip.outboundFlight
                          ? `去 ${trip.outboundFlight.flightNo || getTransportTypeLabel(trip.outboundFlight)} ${trip.outboundFlight.depTime || '--:--'}→${trip.outboundFlight.arrTime || '--:--'}`
                          : '去程待填'}
                        <span className="text-[#c4c9d4]"> · </span>
                        {trip.returnFlight
                          ? `返 ${trip.returnFlight.flightNo || getTransportTypeLabel(trip.returnFlight)} ${trip.returnFlight.depTime || '--:--'}→${trip.returnFlight.arrTime || '--:--'}`
                          : '返程待填'}
                      </div>
                    </div>
                    {showBigTransport ? (
                      <ChevronUp className="w-4 h-4 text-[#9aa1ad] shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#9aa1ad] shrink-0" />
                    )}
                  </button>

                  {showBigTransport && (
                    <div className="px-3 pb-3 space-y-2">
                      {trip.outboundFlight && (
                        <BigTransportReadCard label="去程" info={trip.outboundFlight} />
                      )}
                      {trip.returnFlight && (
                        <BigTransportReadCard label="返程" info={trip.returnFlight} />
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Day Sections: editorial header + two-column journey timeline */}
              {visibleDays.map((day) => {
                const dayIdx = trip.days.findIndex((x) => x.id === day.id);
                const prevDay = dayIdx > 0 ? trip.days[dayIdx - 1] : null;
                const prevHotel = prevDay?.stayHotelId
                  ? placeById[prevDay.stayHotelId]
                  : null;
                const tonightHotel = day.stayHotelId
                  ? placeById[day.stayHotelId]
                  : null;
                const isSwitchingHotel =
                  Boolean(prevHotel && tonightHotel && prevHotel.id !== tonightHotel.id);
                const isSameMultiNight =
                  Boolean(prevHotel && tonightHotel && prevHotel.id === tonightHotel.id);

                const { visitMins, transitMins, dayCostPerPerson } = summarizeDay(
                  day,
                  placeById,
                  travelersCount
                );
                const workload = assessDayWorkload(
                  visitMins,
                  transitMins,
                  day.stops.length
                );
                const toolsOpen = toolsDayId === day.id;

                return (
                  <section key={day.id} className="tripmap-card overflow-hidden">
                    {/* Editorial Day Header */}
                    <div className="px-4 pt-4 pb-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <h2 className="text-[21px] font-semibold tracking-tight text-[#16181d] shrink-0 flex items-center gap-2">
                            {visibleDays.length > 1 && (
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: day.color }}
                              />
                            )}
                            第 {day.dayNumber} 天
                          </h2>
                          <span className="text-sm font-medium text-[#5f6672] truncate">
                            {formatDateWithWeekday(day.date)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <WeatherBadge weather={weatherByDate[day.date]} />
                          <button
                            type="button"
                            onClick={() => setToolsDayId(toolsOpen ? null : day.id)}
                            aria-expanded={toolsOpen}
                            aria-label="展开当日日期与强度"
                            className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                              toolsOpen
                                ? 'bg-[#16181d] text-white'
                                : 'text-[#9aa1ad] active:bg-[#f1f3f6]'
                            }`}
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <p className="text-[13px] text-[#5f6672] mt-1 tabular-nums flex flex-wrap items-center gap-x-1.5">
                        <span>{day.stops.length} 个地点</span>
                        <span className="text-[#c4c9d4]">·</span>
                        <span>约 {formatHoursDecimal(visitMins + transitMins)} 小时</span>
                        {transitMins > 0 && (
                          <>
                            <span className="text-[#c4c9d4]">·</span>
                            <span>交通 {transitMins} 分钟</span>
                          </>
                        )}
                        {dayCostPerPerson > 0 && (
                          <>
                            <span className="text-[#c4c9d4]">·</span>
                            <span>
                              <strong className="text-[#16181d] font-semibold">¥{dayCostPerPerson}</strong>/人
                            </span>
                          </>
                        )}
                      </p>

                      {(day.title || tonightHotel) && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-[#5f6672]">
                          {day.title && <span className="max-w-full">{day.title}</span>}
                          {tonightHotel && (
                            <button
                              type="button"
                              onClick={() => setDetailPlace(tonightHotel)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#8b5cf6]/10 text-[#6d28d9] text-[11px] font-medium max-w-full min-w-0 cursor-pointer"
                            >
                              <BedDouble className="w-3 h-3 shrink-0" />
                              <span className="truncate">住 {tonightHotel.name}</span>
                            </button>
                          )}
                          {isSwitchingHotel && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-800 text-[11px] font-medium">
                              <ArrowLeftRight className="w-3 h-3 shrink-0" /> 今日换酒店
                            </span>
                          )}
                        </div>
                      )}

                      {day.luggageNote && (
                        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-[#5f6672]">
                          <Luggage className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0 mt-px" />
                          <span>{day.luggageNote}</span>
                        </p>
                      )}
                    </div>

                    {/* Collapsible Day Settings: date + workload */}
                    {toolsOpen && (
                      <div className="mx-4 mb-2.5 p-3 rounded-2xl bg-[#f7f8fa] border border-[#eceef2] space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2 font-semibold text-[#5f6672]">
                          <label htmlFor={`day-date-${day.id}`} className="inline-flex items-center gap-1.5">
                            <CalendarDays className="w-3.5 h-3.5 text-[#9aa1ad]" /> 日期
                          </label>
                          <Input
                            id={`day-date-${day.id}`}
                            type="date"
                            value={day.date || ''}
                            onChange={(e) => onDate(day.id, e.target.value)}
                            className="w-36 text-xs px-2 bg-white"
                          />
                        </div>
                        {day.stops.length > 0 && (
                          <div className="bg-white rounded-xl p-2.5 border border-[#eceef2]">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-semibold text-[#16181d] flex items-center gap-1.5">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: workload.barColor }}
                                />
                                {workload.badge}
                              </span>
                              <span className="text-[#5f6672] tabular-nums">
                                玩 {formatDuration(visitMins)} + 路途 {formatDuration(transitMins)}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-[#f1f3f6] rounded-full overflow-hidden my-1.5">
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${workload.percent}%`, backgroundColor: workload.barColor }}
                              />
                            </div>
                            <p className="text-[11px] text-[#5f6672]">{workload.advice}</p>
                          </div>
                        )}
                        {isSameMultiNight && tonightHotel && (
                          <p className="text-[11px] text-[#5f6672]">
                            连住 {tonightHotel.name}（免收拾行李）
                          </p>
                        )}
                        {isSwitchingHotel && prevHotel && tonightHotel && (
                          <p className="text-[11px] font-medium px-2 py-1 rounded-lg bg-amber-500/12 text-amber-800">
                            换酒店日：{prevHotel.name} → {tonightHotel.name}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Two-Column Vertical Journey Timeline */}
                    <div className="px-3 pb-2">
                      {day.stops.length === 0 ? (
                        <div className="border-2 border-dashed border-[#eceef2] rounded-2xl p-6 mb-1 text-center text-[13px] text-[#9aa1ad]">
                          点击上方「添加地点」加入第 {day.dayNumber} 天
                        </div>
                      ) : (
                        day.stops.map((stop, idx) => {
                          const place = placeById[stop.placeId];
                          if (!place) return null;
                          const risks = assessStopScheduleRisks({ day, stop, place, weather: weatherByDate[day.date] });
                          const nextStop = day.stops[idx + 1];
                          const segKey = nextStop ? `${stop.id}__${nextStop.id}` : '';
                          const seg = segKey ? day.segments[segKey] : undefined;
                          const segOpenKey = `${day.id}_${segKey}`;
                          const isSegExpanded = expandedSegKey === segOpenKey;
                          const isFirst = idx === 0;
                          const isLast = idx === day.stops.length - 1;
                          const mins = getStopMinutes(stop, place);
                          const durText = formatCompactDuration(mins);
                          const catMeta = CATEGORY_META[place.category];
                          const subtitle =
                            place.notes ||
                            stop.stopMemo ||
                            place.bookingNote ||
                            place.address ||
                            catMeta.label;
                          const slot = stop.timeSlot || '';
                          const slotRange = slot.match(TIME_SLOT_RANGE);

                          return (
                            <React.Fragment key={stop.id}>
                              <div className="grid grid-cols-[48px_minmax(0,1fr)] items-stretch">
                                {/* Left Time Column */}
                                <div className="pt-3 pr-1 tabular-nums leading-tight">
                                  {slotRange ? (
                                    <>
                                      <span className="block text-[13px] font-semibold text-[#16181d]">{slotRange[1]}</span>
                                      <span className="block text-xs text-[#5f6672]">{slotRange[2]}</span>
                                    </>
                                  ) : (
                                    <span className={`block text-[13px] font-semibold break-words line-clamp-2 ${slot ? 'text-[#16181d]' : 'text-[#c4c9d4]'}`}>
                                      {slot || '--:--'}
                                    </span>
                                  )}
                                  {durText && (
                                    <span className="block text-[11px] text-[#9aa1ad] mt-0.5">{durText}</span>
                                  )}
                                </div>

                                {/* Right Timeline Rail + Stop Card */}
                                <div className="relative ml-1 pl-3.5 py-1">
                                  {!isFirst && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute left-0 top-0 h-[24px] w-[2px]"
                                      style={{ backgroundColor: `${day.color}55` }}
                                    />
                                  )}
                                  {!isLast && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute left-0 top-[24px] bottom-0 w-[2px]"
                                      style={{ backgroundColor: `${day.color}55` }}
                                    />
                                  )}
                                  <span
                                    aria-hidden="true"
                                    className="absolute -left-[5px] top-[19px] w-3 h-3 rounded-full border-[2.5px] border-white z-10"
                                    style={{ backgroundColor: day.color, boxShadow: `0 0 0 1px ${day.color}66` }}
                                  />

                                  <div className="relative flex items-center gap-3 p-2.5 rounded-2xl transition active:bg-[#f7f8fa]">
                                    <button
                                      type="button"
                                      aria-label={`查看${place.name}详情`}
                                      className="absolute inset-0 cursor-pointer rounded-[inherit]"
                                      onClick={() => setDetailPlace(place)}
                                    />
                                    <span
                                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 self-start"
                                      style={{ backgroundColor: `${catMeta.color}16`, color: catMeta.color }}
                                    >
                                      <CategoryIcon category={place.category} className="w-[17px] h-[17px]" />
                                    </span>

                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-start gap-1.5 min-w-0">
                                        <span className="text-[15px] font-semibold text-[#16181d] break-words leading-snug min-w-0">
                                          {place.name}
                                        </span>
                                        {stop.aiPlanned && (
                                          <span className="mt-[3px] text-[10px] leading-4 px-1.5 rounded-full bg-accent/10 text-accent-soft-foreground font-semibold shrink-0">
                                            AI
                                          </span>
                                        )}
                                        {stop.locked && (
                                          <Lock aria-label="已锁定顺序" className="mt-[5px] w-3 h-3 text-[#1a6dff] shrink-0" />
                                        )}
                                      </div>
                                      <p className="flex items-baseline gap-1.5 min-w-0 text-[12.5px] text-[#5f6672] mt-0.5 leading-snug">
                                        <span className={`shrink-0 font-semibold tabular-nums ${place.cost > 0 ? 'text-[#16181d]' : 'text-[#9aa1ad]'}`}>
                                          {place.cost > 0
                                            ? `¥${place.cost}${place.category === 'hotel' ? '/晚' : ''}`
                                            : '免费'}
                                        </span>
                                        <span className="text-[#c4c9d4]">·</span>
                                        <span className="truncate">{subtitle}</span>
                                      </p>
                                      {place.bookingRequired && (
                                        <div className="mt-1 inline-flex items-start gap-1 rounded-lg bg-rose-500/8 px-1.5 py-0.5 text-[11px] font-medium text-rose-700 max-w-full">
                                          <AlertCircle className="size-3 shrink-0 mt-[2px]" />
                                          <span className="line-clamp-2 break-words">{place.bookingNote || '需提前预约'}</span>
                                        </div>
                                      )}
                                      {risks.map((risk) => (
                                        <div
                                          key={risk.kind}
                                          className="mt-1 inline-flex items-start gap-1 rounded-lg bg-amber-100/70 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 max-w-full"
                                        >
                                          <AlertCircle className="size-3 shrink-0 mt-[2px]" />
                                          <span className="line-clamp-2 break-words">{risk.message}</span>
                                        </div>
                                      ))}
                                    </div>

                                    <div className="relative z-10 shrink-0 self-start">
                                      <Dropdown>
                                        <Button
                                          isIconOnly
                                          size="sm"
                                          variant="ghost"
                                          aria-label={`${place.name}更多操作`}
                                          className="-mr-1 size-7 min-w-7 text-[#5f6672]"
                                        >
                                          <Ellipsis className="size-4" />
                                        </Button>
                                        <Dropdown.Popover placement="bottom end" className="z-[2400] min-w-44">
                                          <Dropdown.Menu
                                            aria-label={`${place.name}操作`}
                                            disabledKeys={[
                                              ...(isFirst ? ['up'] : []),
                                              ...(isLast ? ['down'] : []),
                                            ]}
                                            onAction={(key) => {
                                              if (key === 'nav') window.open(buildAmapNavUrl(place), '_blank', 'noopener,noreferrer');
                                              else if (key === 'locate') handleLocateOnMap(place.id, day.id);
                                              else if (key === 'up') void onMove(day.id, idx, -1);
                                              else if (key === 'down') void onMove(day.id, idx, 1);
                                              else if (key === 'lock') onPatch(day.id, stop.id, { locked: !stop.locked });
                                              else if (key === 'adjust') setEditId(stop.id);
                                              else if (key === 'edit') onEditPlace(place);
                                              else if (key === 'remove') void onRemove(day.id, stop.id);
                                            }}
                                          >
                                            <Dropdown.Item id="nav" textValue="高德导航">
                                              <Navigation className="size-4 shrink-0 text-muted" />
                                              <Label>高德导航</Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item id="locate" textValue="在地图定位">
                                              <MapPin className="size-4 shrink-0 text-muted" />
                                              <Label>在地图定位</Label>
                                            </Dropdown.Item>
                                            <Separator />
                                            <Dropdown.Item id="up" textValue="上移">
                                              <ArrowUp className="size-4 shrink-0 text-muted" />
                                              <Label>上移</Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item id="down" textValue="下移">
                                              <ArrowDown className="size-4 shrink-0 text-muted" />
                                              <Label>下移</Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item id="lock" textValue={stop.locked ? '取消锁定顺序' : '锁定顺序'}>
                                              {stop.locked ? (
                                                <LockOpen className="size-4 shrink-0 text-muted" />
                                              ) : (
                                                <Lock className="size-4 shrink-0 text-muted" />
                                              )}
                                              <Label>{stop.locked ? '取消锁定顺序' : '锁定顺序'}</Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item id="adjust" textValue="停留时长 / 换到其他天">
                                              <Clock className="size-4 shrink-0 text-muted" />
                                              <Label>停留时长 / 换到其他天</Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item id="edit" textValue="编辑攻略卡片">
                                              <Pencil className="size-4 shrink-0 text-muted" />
                                              <Label>编辑攻略卡片</Label>
                                            </Dropdown.Item>
                                            <Separator />
                                            <Dropdown.Item id="remove" textValue="移回候选池" variant="danger">
                                              <Trash2 className="size-4 shrink-0 text-danger" />
                                              <Label>移回候选池</Label>
                                            </Dropdown.Item>
                                          </Dropdown.Menu>
                                        </Dropdown.Popover>
                                      </Dropdown>
                                    </div>
                                  </div>

                                  {editId === stop.id && (
                                    <div data-trip-draft className="mt-1 mb-1.5 rounded-2xl bg-[#f7f8fa] border border-[#eceef2] p-3 space-y-2.5 text-xs">
                                      <form
                                        className="flex items-center gap-2"
                                        onSubmit={(e) => {
                                          e.preventDefault();
                                          onPatch(day.id, stop.id, { stayMinutes: Number(new FormData(e.currentTarget).get('minutes')) });
                                          setEditId('');
                                        }}
                                      >
                                        <label htmlFor={`minutes-${stop.id}`} className="font-semibold text-[#5f6672] shrink-0">停留</label>
                                        <Input
                                          id={`minutes-${stop.id}`}
                                          name="minutes"
                                          type="number"
                                          required
                                          min={0}
                                          max={1440}
                                          defaultValue={mins}
                                          className="w-20 bg-white"
                                        />
                                        <span className="text-[#5f6672]">分钟</span>
                                        <Button variant="primary" size="sm" type="submit" className="ml-auto rounded-full">保存</Button>
                                      </form>
                                      {trip.days.length > 1 && (
                                        <TripSelect
                                          aria-label="换到其他天"
                                          value=""
                                          className="w-full"
                                          onValueChange={(nextValue) => {
                                            const dest = trip.days.find((d) => d.id === nextValue);
                                            if (dest) void onTransfer(day.id, stop.id, dest);
                                            setEditId('');
                                          }}
                                        >
                                          <Option value="" disabled>换到其他天…</Option>
                                          {trip.days.filter((d) => d !== day).map((d) => (
                                            <Option key={d.id} value={d.id}>D{d.dayNumber} {d.date}</Option>
                                          ))}
                                        </TripSelect>
                                      )}
                                      <Button variant="ghost" size="sm" type="button" className="w-full text-[#5f6672]" onPress={() => setEditId('')}>
                                        收起
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              </div>

                              {/* Transit Segment Connector Pill */}
                              {nextStop && seg && (
                                <div className="grid grid-cols-[48px_minmax(0,1fr)]">
                                  <div />
                                  <div
                                    className="border-l-2 border-dashed ml-1 py-1.5 pl-4 space-y-1.5"
                                    style={{ borderColor: `${day.color}55` }}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => setExpandedSegKey(isSegExpanded ? null : segOpenKey)}
                                      aria-expanded={isSegExpanded}
                                      className="inline-flex items-center gap-1.5 text-xs text-[#5f6672] bg-[#f7f8fa] active:bg-[#eef0f3] px-2.5 py-1 rounded-full max-w-full cursor-pointer"
                                    >
                                      <TransportIcon mode={seg.mode} className="w-3.5 h-3.5 shrink-0" />
                                      <span className="truncate">{seg.transportNote || TRANSPORT_META[seg.mode].short}</span>
                                      <span className="text-[#c4c9d4]">·</span>
                                      <span className="font-semibold text-[#16181d] tabular-nums shrink-0">
                                        {formatDuration(seg.durationMinutes)}
                                      </span>
                                      {seg.cost > 0 && (
                                        <span className="text-[#1a6dff] font-semibold tabular-nums shrink-0">¥{seg.cost}</span>
                                      )}
                                    </button>
                                    {isSegExpanded && (
                                      <div className="bg-[#f7f8fa] rounded-2xl border border-[#eceef2] p-2.5 mr-1 space-y-1 text-[11px] text-[#5f6672] leading-snug">
                                        <div className="tabular-nums">
                                          <span className="font-semibold text-[#16181d]">{TRANSPORT_META[seg.mode].label}</span>
                                          {' · '}{formatDistance(seg.distanceMeters)} · {formatDuration(seg.durationMinutes)}
                                          {seg.cost > 0 && ` · ¥${seg.cost}${seg.mode === 'taxi' ? '（整车）' : '/人'}`}
                                        </div>
                                        {seg.transportNote && <p className="break-words">{seg.transportNote}</p>}
                                        {seg.autoSummary && seg.autoSummary !== seg.transportNote && (
                                          <p className="break-words text-[#9aa1ad]">{seg.autoSummary}</p>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </div>

                    {!!day.alternativeIds?.length && (
                      <details className="border-t border-[#eceef2] px-4 py-3 text-xs text-[#363b45]">
                        <summary className="font-semibold text-[#5f6672] cursor-pointer">当天备选 · {day.alternativeIds.length}</summary>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {day.alternativeIds.map((id) => placeById[id] && (
                            <button
                              type="button"
                              key={id}
                              className="px-2.5 py-1 rounded-full bg-[#f7f8fa] active:bg-[#eef0f3] text-[#16181d] font-medium cursor-pointer"
                              onClick={() => setDetailPlace(placeById[id])}
                            >
                              {placeById[id].name}
                            </button>
                          ))}
                        </div>
                      </details>
                    )}
                    {day.dayNote && (
                      <div className="border-t border-[#eceef2] px-4 py-3 text-xs text-[#363b45] flex items-start gap-1.5">
                        <StickyNote className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0 mt-px" />
                        <span>{day.dayNote}</span>
                      </div>
                    )}
                  </section>
                );
              })}

            </div>
          </div>
        )}

        {activeTab === 'pool' && (
          <div className="p-3 space-y-3 pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">
            <div className="tripmap-card p-3 space-y-3">
              <form className="flex items-center gap-2" onSubmit={async e => {
                e.preventDefault();
                if (!query.trim() || searching) return;
                setSearching(true);
                setResults([]);
                setNotice('');
                try {
                  const res = await searchPoisAcrossCities(query.trim(), tripCities, config, false);
                  setResults(res.items);
                  setNotice(res.notice || (res.items.length ? '' : '没有找到地点，请换个关键词。'));
                } catch {
                  setNotice('搜索失败，请重试。');
                } finally {
                  setSearching(false);
                }
              }}>
                <div className="flex-1 min-w-0 flex items-center bg-[#f7f8fa] focus-within:bg-white focus-within:ring-2 focus-within:ring-accent/20 rounded-xl pl-3 transition">
                  <Search className="w-4 h-4 text-[#9aa1ad] shrink-0" />
                  <Input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索地点"
                    placeholder={`搜索${citiesLabel}的地点`}
                    className="min-w-0 flex-1 text-sm bg-transparent border-0 shadow-none" />
                </div>
                <Button size="sm" type="submit" isDisabled={searching || !query.trim()}
                  className="tripmap-dark-pill h-10 px-4 text-[13px] font-medium shrink-0">
                  {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : '搜索'}
                </Button>
              </form>
              <div className="flex gap-2 items-center">
                <Button size="sm" type="button" onPress={onBatch}
                  className="tripmap-ai-btn h-[34px] px-3 text-[13px] font-medium rounded-full gap-1.5 shrink-0">
                  <Sparkles className="w-3.5 h-3.5" /> AI 智能导入
                </Button>
                <Button variant="secondary" size="sm" type="button" onPress={() => handleSwitchTab('map', true)}
                  className="h-[34px] px-3 text-[13px] font-medium rounded-full gap-1.5 shrink-0">
                  <MapPinPlus className="w-3.5 h-3.5 text-[#5f6672]" /> 地图选点
                </Button>
                {target ? (
                  <TripSelect aria-label="加入哪一天" className="ml-auto min-w-0 text-[13px] font-semibold" value={target.id}
                    onValueChange={(nextValue) => onChangeFocusedDay(nextValue)}>
                    {trip.days.map(d => <Option key={d.id} value={d.id}>加入 D{d.dayNumber} {formatShortMD(d.date)}</Option>)}
                  </TripSelect>
                ) : (
                  <Button variant="ghost" size="sm" type="button" className="ml-auto rounded-full" onPress={onAddDay}>增加一天</Button>
                )}
              </div>
              {notice && (
                <p role="status" className="text-xs text-[#5f6672] bg-[#f7f8fa] rounded-xl px-3 py-2">{notice}</p>
              )}
              {results.length > 0 && (
                <div className="divide-y divide-[#eceef2] -mx-1">
                  {results.map(poi => {
                    const meta = CATEGORY_META[poi.category];
                    return (
                      <div key={poi.id} className="flex items-center gap-3 px-1 py-2.5">
                        <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${meta.color}16`, color: meta.color }}>
                          <CategoryIcon category={poi.category} className="w-[17px] h-[17px]" />
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold text-[#16181d] truncate">{poi.name}</div>
                          <p className="text-xs text-[#5f6672] truncate mt-0.5">
                            {[poi.district, poi.address].filter(Boolean).join(' ') || meta.label}
                          </p>
                        </div>
                        <Button variant="secondary" size="sm" type="button" className="h-8 px-3 rounded-full text-xs shrink-0"
                          onPress={async () => {
                            await onAdd(poi, null);
                            setResults(items => items.filter(x => x !== poi));
                            setNotice(`已收藏 ${poi.name}`);
                          }}>收藏</Button>
                        {target && (
                          <Button size="sm" type="button" className="tripmap-dark-pill h-8 px-3 text-xs gap-1 shrink-0"
                            onPress={async () => {
                              await onAdd(poi, target.id);
                              onChangeFocusedDay(target.id);
                              handleSwitchTab('schedule');
                            }}>
                            <Plus className="w-3 h-3" />D{target.dayNumber}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-baseline gap-2 px-1 pt-2">
              <h2 className="text-xl font-semibold tracking-tight text-[#16181d]">候选地点</h2>
              <span className="text-[13px] text-[#5f6672] tabular-nums">{unscheduledPlaces.length} 处待排</span>
            </div>
            {unscheduledPlaces.length === 0 ? (
              <div className="tripmap-card p-8 text-center text-[13px] text-[#9aa1ad]">
                搜索收藏地点，或从行程中移回候选。
              </div>
            ) : (
              <div className="tripmap-card overflow-hidden divide-y divide-[#eceef2]">
                {unscheduledPlaces.map(place => {
                  const meta = CATEGORY_META[place.category];
                  const detail = [
                    place.visitMinutes > 0 ? formatDuration(place.visitMinutes) : '',
                    place.address || place.notes || meta.label,
                  ].filter(Boolean).join(' · ');
                  return (
                    <div key={place.id} className="relative flex items-center gap-3 px-2.5 py-3">
                      <button type="button" aria-label={`查看${place.name}详情`}
                        className="absolute inset-0 cursor-pointer active:bg-[#f7f8fa]"
                        onClick={() => setDetailPlace(place)} />
                      <span className="relative pointer-events-none w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${meta.color}16`, color: meta.color }}>
                        <CategoryIcon category={place.category} className="w-[17px] h-[17px]" />
                      </span>
                      <div className="relative pointer-events-none flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[15px] font-semibold text-[#16181d] truncate">{place.name}</span>
                          {place.priority === 'confirmed' && (
                            <span className="text-[10px] leading-4 px-1.5 rounded-full bg-warning-soft text-warning-soft-foreground font-semibold shrink-0">必去</span>
                          )}
                          {place.bookingRequired && (
                            <span className="text-[10px] leading-4 px-1.5 rounded-full bg-rose-500/10 text-rose-700 font-semibold shrink-0">需预约</span>
                          )}
                        </div>
                        <p className="text-[12.5px] text-[#5f6672] truncate mt-0.5">{detail}</p>
                      </div>
                      <button type="button" aria-label={`在地图定位${place.name}`}
                        onClick={() => handleLocateOnMap(place.id, 'all')}
                        className="relative w-8 h-8 rounded-full text-[#9aa1ad] active:bg-[#f1f3f6] flex items-center justify-center shrink-0 cursor-pointer">
                        <MapPin className="w-4 h-4" />
                      </button>
                      {target && (
                        <Button size="sm" type="button" className="relative h-8 px-2.5 rounded-full text-xs font-semibold gap-1 shrink-0 bg-[#f7f8fa] text-[#16181d]"
                          onPress={async () => {
                            await onSchedule(place.id, target.id);
                            onChangeFocusedDay(target.id);
                            handleSwitchTab('schedule');
                          }}>
                          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: target.color }} />
                          <Plus className="w-3 h-3" />D{target.dayNumber}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Costs & Smart Split Tab */}
        {activeTab === 'costs' && (
          <div className="pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">
            <Suspense
              fallback={
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-[#5f6672]">
                  <Loader2 className="w-4 h-4 animate-spin text-accent" />
                  正在加载费用页…
                </div>
              }
            >
              <CostsView
                trip={trip}
                currentUser={currentUser}
                onExchange={onExchange}
                onAddSettlement={onAddSettlement}
                onRemoveSettlement={onRemoveSettlement}
                onOpenAddExpense={onOpenAddExpense}
                onOpenEditExpense={onOpenEditExpense}
                onSelectPlace={(pid) => handleLocateOnMap(pid, 'all')}
                onOpenTravelerManager={onOpenTravelerManager}
                onQuickImportBookings={onQuickRecordBookings}
              />
            </Suspense>
          </div>
        )}

        {/* More Vertical Modules: Transports / Bookings / Lists / Hotels */}
        {activeTab === 'more' && (
          <div className="pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">
            <div className="px-3 pt-3">
              <div
                className="tripmap-seg-track grid grid-cols-4 gap-1"
              >
                {(
                  [
                    {
                      id: 'transports',
                      label: '交通',
                      icon: <PlaneTakeoff className="size-3.5 m-0" />,
                    },
                    {
                      id: 'bookings',
                      label: '预订',
                      icon: <CalendarCheck2 className="size-3.5 m-0" />,
                    },
                    {
                      id: 'lists',
                      label: '清单',
                      icon: <ListChecks className="size-3.5 m-0" />,
                    },
                    {
                      id: 'hotels',
                      label: '住宿',
                      icon: <BedDouble className="size-3.5 m-0" />,
                    },
                  ] as const
                ).map((item) => {
                  const active = moreSection === item.id;
                  return (
                    <Button
                      variant="ghost"
                      key={item.id}
                      type="button"
                      onPress={() => {
                        setLastMoreSection(item.id);
                        if (activeTab === 'more' && moreSection === item.id) return;
                        onChangeSection(item.id);
                      }}
                      className={`w-full min-w-0 h-auto min-h-9 px-2 py-2 rounded-[9px] text-[13px] leading-tight flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        active
                          ? 'tripmap-seg-active'
                          : 'text-[#5f6672] font-medium hover:text-[#16181d]'
                      }`}
                    >
                      <span className={active ? 'text-[#1a6dff]' : 'text-[#9aa1ad]'}>{item.icon}</span>
                      <span>{item.label}</span>
                    </Button>
                  );
                })}
              </div>
            </div>

            <Suspense
              fallback={
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-[#5f6672]">
                  <Loader2 className="w-4 h-4 animate-spin text-accent" />
                  正在加载…
                </div>
              }
            >
              {moreSection === 'transports' && (
                <TransportsView
                  trip={trip}
                  hasAmapKey={hasAmapKey}
                  refreshingRoutes={refreshingRoutes}
                  onOpenFlightManager={onOpenFlightManager}
                  onSaveExtraTransports={onSaveExtraTransports}
                  onUpdateSegmentPatch={onUpdateSegmentPatch}
                  onRefreshAllRealRoutes={onRefreshAllRealRoutes}
                  onOpenAddExpense={onOpenAddExpense}
                  onJumpToDay={(dayId) => {
                    onChangeFocusedDay(dayId);
                    handleSwitchTab('schedule');
                  }}
                />
              )}

              {moreSection === 'bookings' && (
                <BookingsView
                  trip={trip}
                  onSaveBookings={onSaveBookings}
                  onEditPlace={onEditPlace}
                  onOpenFlightManager={onOpenFlightManager}
                  onOpenAddExpense={onOpenAddExpense}
                  onQuickRecordBookings={onQuickRecordBookings}
                  onSelectPlaceOnMap={(pid) => handleLocateOnMap(pid, 'all')}
                />
              )}

              {moreSection === 'lists' && (
                <ListsView config={config}
                  weatherByDate={weatherByDate}
                  trip={trip}
                  currentUserId={currentUser?.id}
                  onToggleChecklistItem={onToggleChecklistItem}
                  onSaveChecklists={onSaveChecklists}
                />
              )}

              {moreSection === 'hotels' && (
                <div className="p-3 space-y-3">
                  <div className="flex items-baseline gap-2 px-1 pt-1">
                    <h2 className="text-xl font-semibold tracking-tight text-[#16181d]">住宿选址</h2>
                    <span className="text-[13px] text-[#5f6672] tabular-nums">{hotels.length} 家</span>
                  </div>
                  <div className="bg-[#f7f8fa] rounded-2xl p-3 text-[12px] text-[#5f6672] leading-relaxed flex items-start gap-2">
                    <HotelIcon className="w-4 h-4 text-[#8b5cf6] shrink-0 mt-0.5" />
                    <span>按到必去景点的平均直线距离对比每家酒店，已入住的晚数显示在标签上。</span>
                  </div>

                  {hotels.length === 0 ? (
                    <div className="tripmap-card p-8 text-center text-[13px] text-[#9aa1ad]">
                      还没有候选酒店，去「候选池」搜索并收藏酒店。
                    </div>
                  ) : (
                    hotels.map((h) => {
                      const m = hotelMetrics[h.id];
                      const assignedDays = trip.days.filter((d) => d.stayHotelId === h.id);
                      return (
                        <div key={h.id} className="tripmap-card p-3.5 space-y-3">
                          <div className="flex items-start gap-3">
                            <span className="w-9 h-9 rounded-xl bg-[#8b5cf6]/10 text-[#8b5cf6] flex items-center justify-center shrink-0">
                              <BedDouble className="w-[17px] h-[17px]" />
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                    assignedDays.length > 0
                                      ? 'bg-[#1a6dff]/12 text-[#1a6dff]'
                                      : 'bg-[#f7f8fa] text-[#5f6672]'
                                  }`}
                                >
                                  {assignedDays.length > 0
                                    ? `已定 ${assignedDays.map((d) => `D${d.dayNumber}`).join('/')} 晚`
                                    : '备选对比'}
                                </span>
                                {m?.isBest && (
                                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 inline-flex items-center gap-1">
                                    <Award className="w-3 h-3" /> 距景点最近
                                  </span>
                                )}
                              </div>
                              <h3 className="text-[15px] font-semibold text-[#16181d] mt-1.5 leading-snug">{h.name}</h3>
                              {h.address && (
                                <p className="text-xs text-[#5f6672] mt-0.5">{h.address}</p>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-[15px] font-semibold text-[#16181d] tabular-nums">
                                {h.cost ? `¥${h.cost}` : '待填价'}
                              </div>
                              <div className="text-[10px] text-[#9aa1ad]">每晚</div>
                            </div>
                          </div>

                          {coreSpots.length > 0 && m && (
                            <div className="grid grid-cols-2 gap-2 bg-[#f7f8fa] rounded-xl px-3 py-2 text-xs">
                              <div>
                                <span className="text-[#5f6672]">距必去平均 </span>
                                <span className="font-semibold text-[#16181d] tabular-nums">{formatDistance(m.avgMeters)}</span>
                              </div>
                              <div>
                                <span className="text-[#5f6672]">3km 内必去 </span>
                                <span className="font-semibold text-[#1a6dff] tabular-nums">{m.within3km}/{coreSpots.length} 处</span>
                              </div>
                            </div>
                          )}

                          {h.notes && (
                            <p className="text-xs text-[#5f6672] bg-[#f7f8fa] px-3 py-2 rounded-xl flex items-start gap-1.5">
                              <Lightbulb className="w-3.5 h-3.5 text-[#f59e0b] shrink-0 mt-0.5" />
                              <span className="line-clamp-3">{h.notes}</span>
                            </p>
                          )}

                          <div className="flex items-center gap-2">
                            <Button variant="secondary" size="sm" type="button" onPress={() => setDetailPlace(h)}
                              className="flex-1 h-9 rounded-full text-xs gap-1">
                              <Info className="w-3.5 h-3.5 text-[#5f6672]" /> 详情
                            </Button>
                            <Button variant="secondary" size="sm" type="button" onPress={() => handleLocateOnMap(h.id, 'all')}
                              className="flex-1 h-9 rounded-full text-xs gap-1">
                              <MapPin className="w-3.5 h-3.5 text-[#5f6672]" /> 看位置
                            </Button>
                            <a
                              href={buildAmapNavUrl(h)}
                              target="_blank"
                              rel="noreferrer"
                              className="tripmap-dark-pill flex-1 h-9 text-xs font-medium inline-flex items-center justify-center gap-1"
                            >
                              <Navigation className="w-3.5 h-3.5" /> 导航
                            </a>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </Suspense>
          </div>
        )}
      </main>

      {/* Soft Bottom Scrim on scrollable tabs so cards blend seamlessly into the gesture bar */}
      {activeTab !== 'map' && (
        <div
          aria-hidden="true"
          className="fixed inset-x-0 bottom-0 h-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-[950] pointer-events-none"
          style={{
            background:
              'linear-gradient(to top, #f7f8fa 0%, rgba(247, 248, 250, 0.92) 40%, rgba(247, 248, 250, 0) 100%)',
          }}
        />
      )}

      {/* Bottom Tab Bar */}
      <div className="fixed inset-x-0 bottom-[calc(0.625rem+env(safe-area-inset-bottom,0px))] px-3 z-[1000] pointer-events-none bg-transparent">
        <div
          className="tm-glass pointer-events-auto rounded-2xl grid grid-cols-5 gap-1 p-1"
        >
          {(
            [
              { id: 'schedule', label: '行程', icon: CalendarDays },
              { id: 'map', label: '地图', icon: MapIcon },
              { id: 'pool', label: '候选池', icon: Bookmark },
              { id: 'costs', label: '费用', icon: Wallet },
              { id: 'more', label: '更多', icon: LayoutGrid },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <Button
              key={id}
              variant="ghost"
              type="button"
              onPress={() => handleSwitchTab(id)}
              className={`w-full h-auto min-h-[52px] px-1 py-2 rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] leading-tight transition cursor-pointer ${
                activeTab === id
                  ? 'tripmap-seg-active'
                  : 'text-[#5f6672] font-medium hover:text-[#16181d]'
              }`}
            >
              <Icon className={`size-5 m-0 ${activeTab === id ? 'text-[#1a6dff]' : 'text-[#9aa1ad]'}`} />
              <span>{label}</span>
            </Button>
          ))}
        </div>
      </div>

      {/* Place detail bottom sheet */}
      {detailPlace && (
        <Modal
          title="地点详情" placement="bottom"
          onDismiss={() => setDetailPlace(null)} closeOnBackdrop
          className="w-full max-w-lg rounded-t-3xl rounded-b-none flex flex-col max-h-[86dvh] overflow-hidden"
        >
            {/* Grabber & Sheet Header */}
            <div className="pt-2.5 pb-3.5 px-4 border-b border-[#eceef2] shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#d7dbe2] mx-auto mb-3" />
              <div className="flex items-start gap-3">
                <span
                  className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: `${CATEGORY_META[detailPlace.category].color}16`,
                    color: CATEGORY_META[detailPlace.category].color,
                  }}
                >
                  <CategoryIcon category={detailPlace.category} className="w-5 h-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-semibold tracking-tight text-[#16181d] leading-snug">
                    {detailPlace.name}
                  </h2>
                  <div className="flex items-center gap-1.5 flex-wrap mt-1">
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#f1f3f6] text-[#5f6672]">
                      {CATEGORY_META[detailPlace.category].label}
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
                        detailPlace.priority === 'confirmed'
                          ? 'bg-warning-soft text-warning-soft-foreground'
                          : 'bg-[#f1f3f6] text-[#5f6672]'
                      }`}
                    >
                      {detailPlace.priority === 'confirmed' && <Star className="w-3 h-3 shrink-0" />}
                      {detailPlace.priority === 'confirmed' ? '必去/已定' : '备选'}
                    </span>
                    {detailPlace.bookingRequired && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-700 inline-flex items-center gap-1">
                        <AlertCircle className="w-3 h-3 shrink-0" /> 需预约
                      </span>
                    )}
                  </div>
                  {detailPlace.address && (
                    <p className="text-xs text-[#5f6672] mt-1.5 flex items-start gap-1">
                      <MapPin className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0 mt-px" />
                      <span>{detailPlace.address}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onEditPlace(detailPlace);
                      setDetailPlace(null);
                    }}
                    aria-label="编辑地点"
                    className="w-8 h-8 rounded-full bg-[#f1f3f6] text-[#5f6672] flex items-center justify-center cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailPlace(null)}
                    aria-label="关闭详情"
                    className="w-8 h-8 rounded-full bg-[#f1f3f6] text-[#5f6672] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3.5">
              {/* Quick Stats */}
              {(detailPlace.visitMinutes > 0 ||
                detailPlace.cost > 0 ||
                detailPlace.openingHours) && (
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {detailPlace.visitMinutes > 0 && (
                    <div className="bg-surface-secondary rounded-xl p-2.5">
                      <div className="text-[10px] text-[#9aa1ad] flex items-center gap-1">
                        <Clock className="w-3 h-3" /> 建议停留
                      </div>
                      <div className="font-semibold text-[#16181d] mt-0.5">
                        {formatDuration(detailPlace.visitMinutes)}
                      </div>
                    </div>
                  )}
                  {detailPlace.cost > 0 && (
                    <div className="bg-surface-secondary rounded-xl p-2.5">
                      <div className="text-[10px] text-[#9aa1ad]">预估费用</div>
                      <div className="font-semibold text-[#16181d] mt-0.5">
                        ¥{detailPlace.cost}
                        {detailPlace.category === 'hotel' ? ' / 晚' : ' / 人'}
                      </div>
                    </div>
                  )}
                  {detailPlace.openingHours && (
                    <div className="col-span-2 bg-surface-secondary rounded-xl p-2.5">
                      <div className="text-[10px] text-[#9aa1ad] flex items-center gap-1">
                        <Clock className="w-3 h-3" /> 营业 / 开放时间
                      </div>
                      <div className="font-semibold text-[#16181d] mt-0.5">
                        {detailPlace.openingHours}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Booking Alert */}
              {(detailPlace.bookingRequired || detailPlace.bookingNote) && (
                <div className="bg-rose-500/8 rounded-xl p-3 space-y-1">
                  <div className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" /> 预约与闭馆提醒
                  </div>
                  <p className="text-xs text-red-900 leading-relaxed whitespace-pre-wrap">
                    {detailPlace.bookingNote || '该地点需要提前预约，请留意放票时间。'}
                  </p>
                </div>
              )}

              {/* Guide Notes */}
              {detailPlace.notes && (
                <div className="bg-surface-secondary rounded-xl p-3 space-y-1">
                  <div className="text-xs font-semibold text-[#16181d] flex items-center gap-1.5">
                    <Lightbulb className="w-4 h-4 text-amber-500 shrink-0" /> 攻略贴士 & 避坑备注
                  </div>
                  <p className="text-xs text-[#363b45] leading-relaxed whitespace-pre-wrap">
                    {detailPlace.notes}
                  </p>
                </div>
              )}

              {/* Source URL */}
              {detailPlace.sourceUrl && (
                <a
                  href={detailPlace.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-surface-secondary text-[#16181d] text-xs font-semibold"
                >
                  <span className="truncate">打开小红书 / 攻略原帖链接</span>
                  <ExternalLink className="w-4 h-4 shrink-0 text-[#5f6672]" />
                </a>
              )}

              {/* Screenshots Gallery */}
              {detailPlace.images && detailPlace.images.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#16181d] flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-accent" />
                    攻略截图 ({detailPlace.images.length})
                    <span className="text-[10px] font-normal text-[#9aa1ad]">
                      点击查看大图
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {detailPlace.images.map((url, idx) => (
                      <Button variant="ghost"
                        key={url}
                        type="button"
                        onPress={() => setPreviewImg(url)}
                        className="w-full h-auto p-0 rounded-xl overflow-hidden bg-[#f7f8fa] aspect-[4/3]"
                      >
                        <img
                          src={url}
                          alt={`${detailPlace.name} 攻略截图 ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              {!detailPlace.notes &&
                !detailPlace.bookingNote &&
                !detailPlace.sourceUrl &&
                (!detailPlace.images || detailPlace.images.length === 0) && (
                  <p className="text-xs text-[#9aa1ad] text-center py-4">
                    暂无更多攻略备注与截图
                  </p>
                )}
            </div>

            {/* Sticky Bottom Actions */}
            <div className="px-3.5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-[#eceef2] flex items-center gap-2.5 shrink-0">
              <Button variant="secondary"
                type="button"
                onPress={() => handleLocateOnMap(detailPlace.id)}
                className="flex-1 h-11 rounded-full text-[13px] font-medium gap-1.5"
              >
                <MapPin className="w-4 h-4 text-[#5f6672]" /> 在地图定位
              </Button>
              <a
                href={buildAmapNavUrl(detailPlace)}
                target="_blank"
                rel="noreferrer"
                className="tripmap-dark-pill flex-1 h-11 text-[13px] font-medium flex items-center justify-center gap-1.5"
              >
                <Navigation className="w-4 h-4" /> 高德地图导航
              </a>
            </div>
        </Modal>
      )}

      {/* Fullscreen Image Lightbox */}
      {previewImg && <ImagePreview src={previewImg} onDismiss={() => setPreviewImg(null)} />}
    </div>
  );
};
