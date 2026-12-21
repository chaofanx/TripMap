import { WeatherBadge } from './WeatherBadge';
import type { ListsViewProps } from './ListsView';
import { type DayWeatherSummary, assessStopScheduleRisks } from '../utils/scheduleGuard';
import { Button, Input, Surface } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import { ImagePreview } from '@/components/ImagePreview';
import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Banknote,
  BedDouble,
  Bookmark,
  CalendarCheck2,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  Lightbulb,
  ListChecks,
  Loader2,
  Luggage,
  Map as MapIcon,
  MapPin,
  Navigation,
  PlaneTakeoff,
  Sparkles,
  StickyNote,
  TrainFront,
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
  getTransportEmoji,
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
import { type ArrivalActions, NextStopCard } from './NextStopCard';
import { tripPhase } from '../utils/tripPhase';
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
      className={`rounded-xl border p-3 space-y-1.5 backdrop-blur-sm ${
        isTrain
          ? 'bg-violet-50/75 border-violet-200/80'
          : 'bg-sky-50/75 border-sky-200/80'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-bold text-white shrink-0 ${
              isTrain ? 'bg-violet-600' : 'bg-sky-600'
            }`}
          >
            {label}
          </span>
          <span className="text-xs font-extrabold text-slate-900 truncate">
            {getTransportEmoji(info)}{' '}
            {info.flightNo || getTransportTypeLabel(info)}
          </span>
          {info.airline && (
            <span className="text-[11px] text-slate-500 truncate">
              {info.airline}
            </span>
          )}
        </div>
        <div className="text-[11px] text-slate-500 shrink-0">
          {info.date}
          {info.cost ? ` · ¥${info.cost}` : ''}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 bg-white/80 rounded-lg px-2.5 py-2">
        <div className="min-w-0">
          <div className="text-sm font-extrabold text-slate-900 leading-tight">
            {info.depTime || '--:--'}
          </div>
          <div className="text-[11px] text-slate-600 truncate">
            {info.depAirport || info.depCity}
            {info.depTerminal ? ` ${info.depTerminal}` : ''}
          </div>
        </div>

        <div className="text-center px-2 shrink-0">
          <div className="text-[10px] text-slate-400">
            {info.durationMinutes > 0 ? formatDuration(info.durationMinutes) : '直达'}
          </div>
          <div className="text-xs text-slate-400 leading-none">───▶</div>
        </div>

        <div className="min-w-0 text-right">
          <div className="text-sm font-extrabold text-slate-900 leading-tight">
            {info.arrTime || '--:--'}
            {info.arriveDayDiff ? (
              <span className="text-[10px] text-orange-600 font-bold ml-0.5">
                +{info.arriveDayDiff}天
              </span>
            ) : null}
          </div>
          <div className="text-[11px] text-slate-600 truncate">
            {info.arrAirport || info.arrCity}
            {info.arrTerminal ? ` ${info.arrTerminal}` : ''}
          </div>
        </div>
      </div>

      {(info.seatInfo || info.note) && (
        <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2 gap-y-0.5">
          {info.seatInfo && <span>💺 {info.seatInfo}</span>}
          {info.note && <span>📝 {info.note}</span>}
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
      {/* Compact Mobile Frosted Header */}
      <header className="sticky top-0 z-[1000] bg-surface backdrop-blur-xl border-b border-white/75 shadow-surface safe-pt rounded-none border-x-0 border-t-0">
        <div className="px-3 h-14 flex items-center justify-between gap-2">
          <Button variant="ghost" isIconOnly size="sm"
            type="button"
            onPress={onBackHome}
            aria-label="返回行程主页"
            className="w-9 h-9 bg-white/50 active:bg-white/80 text-slate-700 flex items-center justify-center shrink-0 min-w-0"
          >
            <Home className="w-4 h-4 text-slate-700" />
          </Button>

          {/* Trip Switcher Button */}
          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => setShowTripMenu((v) => !v)}
            className="flex-1 min-w-0 px-2.5 py-1.5 bg-white/45 active:bg-white/75 flex items-center justify-between gap-1.5 text-left min-w-0"
          >
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate leading-tight">
                {trip.name}
              </div>
              <div className="text-[10px] text-slate-500 truncate leading-tight mt-0.5">
                {citiesLabel} · {trip.days.length}天
              </div>
            </div>
            {trips.length > 1 && (
              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
            )}
          </Button>

          {offlineBadge || <span className="px-2 py-1 rounded-lg bg-white/50 border border-white/65 text-slate-700 text-[10px] font-semibold shrink-0">
            {phase.label}{saving && ' · 同步中'}
          </span>}
        </div>
      </header>

      {/* Trip Switcher Dropdown */}
      {showTripMenu && (
        <Modal
          title="切换行程"
          onDismiss={() => setShowTripMenu(false)} closeOnBackdrop
          placement="top" className="w-full rounded-2xl p-2 z-[1200] max-h-[60dvh] overflow-y-auto overscroll-contain space-y-1"
        >
            <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-bold text-slate-500">
              <span>切换行程 ({trips.length})</span>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => {
                  setShowTripMenu(false);
                  onBackHome();
                }}
                className="text-orange-600"
              >
                全部主页 →
              </Button>
            </div>
            {trips.map((t) => (
              <Button variant="ghost" size="sm"
                key={t.id}
                type="button"
                onPress={() => {
                  onSwitchTrip(t.id);
                  setShowTripMenu(false);
                }}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition cursor-pointer ${
                  t.id === trip.id
                    ? 'bg-orange-500/12 text-orange-900 font-bold'
                    : 'active:bg-white/60 text-slate-700'
                }`}
              >
                <div className="truncate">{t.name}</div>
                <div className="text-[10px] text-slate-500 font-normal mt-0.5">
                  📍 {formatTripCitiesLabel(getTripCities(t))} · {t.days.length}天 ·{' '}
                  {t.places.length}处收藏
                </div>
              </Button>
            ))}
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
            <Button variant="primary" size="sm" type="button" className="absolute right-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-[500] bg-slate-900 text-white px-4 py-2.5 text-xs font-bold min-w-0"
              onPress={() => { onSelectPlace(null); setPicking(!picking); }}>
              {picking ? '轻点地图选址 · 取消' : '＋ 地图选点'}
            </Button>
          )}
        </div>
      )}

      {/* Scroll the document on every tab except the fixed map. */}
      <main className="relative z-10 flex-1 flex flex-col">
        {/* Daily schedule */}
        {activeTab === 'schedule' && (
          <div className="flex-1 flex flex-col">
            {/* Sticky Day Filter Bar */}
            <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-20 px-3 py-2 bg-white/45 backdrop-blur-md border-b border-white/55 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <Button
                type="button"
                onPress={() => handleSelectScheduleDay('all')}
                variant={focusedDayId === 'all' ? 'primary' : 'secondary'} size="sm" className="text-xs shrink-0"
              >
                全部 ({trip.days.length}天)
              </Button>

              {trip.days.map((d) => {
                const active = focusedDayId === d.id;
                return (
                  <Button
                    key={d.id}
                    type="button"
                    onPress={() => handleSelectScheduleDay(d.id)}
                    variant={active ? 'primary' : 'secondary'} size="sm" className="text-xs shrink-0 gap-1.5"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: d.color }}
                    />
                    D{d.dayNumber} {current?.id === d.id ? '今天' : d.date?.slice(5)}
                  </Button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 px-3 py-2 text-xs font-semibold overflow-x-auto shrink-0 whitespace-nowrap">
              {current && (focusedDayId !== current.id || preview) && (
                <Button variant="primary" size="sm" type="button" onPress={() => {
                  handleSelectScheduleDay(current.id);
                  setPreview(false);
                }}>回到今天</Button>
              )}
              <Button variant="primary" size="sm" type="button" onPress={() => handleSwitchTab('pool')}>
                ＋ {current && current.id === focusedDayId ? '临时加站' : '添加地点'}
              </Button>
              {target && <Button variant="secondary" size="sm" type="button" onPress={() => onPlan(target.id)}>AI 排程</Button>}
              {!current && target && <Button variant="secondary" size="sm" type="button" onPress={() => {
                if (!preview) onChangeFocusedDay(target.id);
                setPreview(!preview);
              }}>{preview ? '返回安排' : '预览路书'}</Button>}
              <Button variant="secondary" size="sm" type="button" onPress={onAddDay}>增加一天</Button>
            </div>
            <div key={focusedDayId} className="p-3 space-y-3.5 pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">
              {phase.kind === 'review' && !preview && (
                <Button variant="ghost" size="sm" type="button" onPress={() => handleSwitchTab('costs')} className="w-full h-auto bg-default hover:bg-default-hover border border-white/75 p-4 text-left text-sm font-semibold min-w-0">
                  路线回顾 · {trip.days.length} 天 {trip.days.reduce((n, d) => n + d.stops.length, 0)} 站
                  <span className="block mt-1 text-sky-800">实际开销 {unit(trip.exchange?.currency)}{ledgerTotal(trip).toFixed(2)} · 查看账本 →</span>
                </Button>
              )}
              {(current || preview) && <NextStopCard
                onToggleStopArrival={onToggleStopArrival} onResetDayArrivals={onResetDayArrivals}
                onOpenPlanB={onOpenPlanB} trip={trip} places={placeById}
                focusedDayId={target?.id || focusedDayId} preview={preview || target?.id !== current?.id} navigationUrl={buildAmapNavUrl} />}
              {/* Round-Trip Big Transport Summary Card */}
              {(trip.outboundFlight || trip.returnFlight) && (
                <Surface className="shadow-surface rounded-2xl overflow-hidden">
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={() => setShowBigTransport((v) => !v)}
                    className="w-full text-left bg-white/30 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-xs font-extrabold text-sky-950 flex items-center gap-1.5">
                        {isTrainTransport(
                          trip.outboundFlight || trip.returnFlight
                        ) ? (
                          <TrainFront className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                        ) : (
                          <PlaneTakeoff className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                        )}
                        <span className="truncate">
                          {trip.departureCity || '出发地'}往返大交通
                        </span>
                      </div>
                      <div className="text-[11px] text-sky-800/85 truncate">
                        {trip.outboundFlight
                          ? `${getTransportEmoji(trip.outboundFlight)} 去 ${
                              trip.outboundFlight.flightNo ||
                              getTransportTypeLabel(trip.outboundFlight)
                            } ${trip.outboundFlight.depTime || '--:--'}→${
                              trip.outboundFlight.arrTime || '--:--'
                            }`
                          : '去程待填'}
                        {' ｜ '}
                        {trip.returnFlight
                          ? `${getTransportEmoji(trip.returnFlight)} 返 ${
                              trip.returnFlight.flightNo ||
                              getTransportTypeLabel(trip.returnFlight)
                            } ${trip.returnFlight.depTime || '--:--'}→${
                              trip.returnFlight.arrTime || '--:--'
                            }`
                          : '返程待填'}
                      </div>
                    </div>
                    <span className="text-sky-700 shrink-0">
                      {showBigTransport ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </span>
                  </Button>

                  {showBigTransport && (
                    <div className="p-3 space-y-2 border-t border-sky-100">
                      {trip.outboundFlight && (
                        <BigTransportReadCard
                          label="去程"
                          info={trip.outboundFlight}
                        />
                      )}
                      {trip.returnFlight && (
                        <BigTransportReadCard
                          label="返程"
                          info={trip.returnFlight}
                        />
                      )}
                    </div>
                  )}
                </Surface>
              )}

              {/* Day Cards */}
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

                let visitMins = 0;
                day.stops.forEach((st) => {
                  const p = placeById[st.placeId];
                  visitMins += getStopMinutes(st, p);
                });
                let transitMins = 0;
                for (let i = 0; i < day.stops.length - 1; i++) {
                  const seg =
                    day.segments[`${day.stops[i].id}__${day.stops[i + 1].id}`];
                  if (seg) transitMins += seg.durationMinutes || 0;
                }

                const workload = assessDayWorkload(
                  visitMins,
                  transitMins,
                  day.stops.length
                );

                return (
                  <Surface
                    key={day.id}
                    className="shadow-surface rounded-2xl overflow-hidden"
                  >
                    {/* Editorial Translucent Day Header */}
                    <div className="px-3.5 py-2.5 bg-white/30 border-b border-slate-900/[0.06] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-40">
                        <span
                          className="w-1 h-4 rounded-full shrink-0"
                          style={{ backgroundColor: day.color }}
                        />
                        <span className="font-bold text-xs text-slate-900 shrink-0">
                          Day {day.dayNumber}
                        </span>
                        <WeatherBadge weather={weatherByDate[day.date]} />
                        <span className="text-xs font-medium text-slate-700 truncate">
                          {day.title || '当日行程'}
                        </span>
                      </div>
                      <Input type="date" aria-label={`第${day.dayNumber}天日期`} value={day.date || ''}
                        className="text-xs px-2 w-32"
                        onChange={e => onDate(day.id, e.target.value)} />
                    </div>

                    {/* Quiet Workload Meter */}
                    {day.stops.length > 0 && (
                      <div className="px-3.5 py-2 bg-white/15 border-b border-slate-900/[0.06] text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[11px] text-slate-700 flex items-center gap-1.5">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: workload.barColor }}
                            />
                            {workload.badge}
                          </span>
                          <span className="text-[11px] text-slate-500 font-medium">
                            玩 {formatDuration(visitMins)} + 路途{' '}
                            {formatDuration(transitMins)}
                          </span>
                        </div>
                        <div className="w-full h-1 bg-slate-900/[0.07] rounded-full overflow-hidden mt-1.5">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${workload.percent}%`,
                              backgroundColor: workload.barColor,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Tonight Hotel & Luggage Memo (shown only if set) */}
                    {(tonightHotel || day.luggageNote) && (
                      <div className="px-3.5 py-2.5 bg-white/15 border-b border-slate-900/[0.06] space-y-1.5">
                        {tonightHotel && (
                          <div className="flex items-center justify-between gap-2">
                            <Button variant="ghost" size="sm"
                              type="button"
                              onPress={() => setDetailPlace(tonightHotel)}
                              className="flex items-center gap-1.5 min-w-0 text-left"
                            >
                              <BedDouble className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span className="text-xs font-semibold text-slate-800 truncate">
                                当晚住：{tonightHotel.name}
                              </span>
                            </Button>
                            <a
                              href={buildAmapNavUrl(tonightHotel)}
                              target="_blank"
                              rel="noreferrer"
                              className="px-2 py-1 rounded-lg bg-white/60 border border-slate-900/10 text-slate-700 text-[10px] font-semibold shrink-0 inline-flex items-center gap-0.5"
                            >
                              <Navigation className="w-3 h-3" /> 导航
                            </a>
                          </div>
                        )}

                        {(isSameMultiNight || isSwitchingHotel) && (
                          <div className="flex flex-wrap gap-1.5">
                            {isSameMultiNight && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                                ✨ 与前一晚连住（免搬行李）
                              </span>
                            )}
                            {isSwitchingHotel && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">
                                🔄 今日换酒店：{prevHotel?.name.slice(0, 8)} →{' '}
                                {tonightHotel?.name.slice(0, 8)}
                              </span>
                            )}
                          </div>
                        )}

                        {day.luggageNote && (
                          <div className="flex items-start gap-1.5 text-[11px] text-slate-600">
                            <Luggage className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span>{day.luggageNote}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Stops List */}
                    <div className="p-3 space-y-1">
                      {day.stops.length === 0 ? (
                        <div className="py-6 text-center text-xs text-slate-400">
                          当天暂未安排站点
                        </div>
                      ) : (
                        day.stops.map((stop, idx) => {
                          const place = placeById[stop.placeId];
                          if (!place) return null;
                          const risks = assessStopScheduleRisks({ day, stop, place, weather: weatherByDate[day.date] });
                          const nextStop = day.stops[idx + 1];
                          const segKey = nextStop
                            ? `${stop.id}__${nextStop.id}`
                            : '';
                          const seg = segKey ? day.segments[segKey] : undefined;
                          const mins = getStopMinutes(stop, place);

                          return (
                            <React.Fragment key={stop.id}>
                              {/* Stop Card */}
                              <div className="rounded-xl border border-white/65 bg-white/50 p-3 space-y-2">
                                <div className="relative flex items-start gap-2.5">
                                  <button type="button" aria-label={`查看${place.name}详情`}
                                    className="absolute inset-0 cursor-pointer rounded-lg"
                                    onClick={() => setDetailPlace(place)} />
                                  <span
                                    className="w-6 h-6 rounded-full text-white text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 shadow-2xs"
                                    style={{ backgroundColor: day.color }}
                                  >
                                    {idx + 1}
                                  </span>

                                  <div className="flex-1 min-w-0 space-y-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {stop.timeSlot && (
                                        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/60 border border-white/75 text-slate-600 shrink-0">
                                          {stop.timeSlot}
                                        </span>
                                      )}
                                      <h3 className="text-sm font-semibold text-slate-900 leading-snug inline-flex items-center gap-1.5">
                                        <CategoryIcon category={place.category} className="w-3.5 h-3.5 text-[#4A6FA5] shrink-0" />
                                        <span>{place.name}{stop.locked && ' · 已锁定'}</span>
                                      </h3>
                                    </div>

                                    {place.address && (
                                      <p className="text-[11px] text-slate-500 line-clamp-1">
                                        {place.address}
                                      </p>
                                    )}

                                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500">
                                      {mins > 0 && (
                                        <span className="inline-flex items-center gap-1">
                                          <Clock className="w-3 h-3 text-slate-400" /> 玩 {formatDuration(mins)}
                                        </span>
                                      )}
                                      {place.cost > 0 && (
                                        <span className="inline-flex items-center gap-0.5 tabular-nums">
                                          <Banknote className="w-3 h-3 text-slate-400" /> ¥{place.cost}
                                          {place.category === 'hotel' ? '/晚' : ''}
                                        </span>
                                      )}
                                      {place.openingHours && (
                                        <span className="inline-flex items-center gap-1">
                                          <Clock className="w-3 h-3 text-slate-400" /> {place.openingHours}
                                        </span>
                                      )}
                                      {place.images.length > 0 && (
                                        <span className="text-[#4A6FA5] font-medium inline-flex items-center gap-0.5">
                                          <ImageIcon className="w-3 h-3" />
                                          {place.images.length}张攻略图
                                        </span>
                                      )}
                                    </div>

                                    {place.bookingRequired && (
                                      <div className="text-[11px] text-rose-700 bg-rose-500/[0.07] border border-rose-500/18 px-2 py-1 rounded-lg font-medium flex items-center gap-1">
                                        <AlertCircle className="w-3 h-3 shrink-0" />
                                        <span>{place.bookingNote || '需提前预约'}</span>
                                      </div>
                                    )}

                                    {risks.map(risk => (
                                      <div key={risk.kind} title={risk.message}
                                        className="mt-1 flex items-center gap-1 rounded-lg border border-amber-500/20 bg-amber-100/60 px-2 py-1 text-[11px] font-medium text-amber-900">
                                        <AlertCircle className="size-3 shrink-0" />
                                        <span className="truncate">{risk.message}</span>
                                      </div>
                                    ))}

                                    {stop.stopMemo && (
                                      <p className="text-[11px] text-[#35527C] bg-[#4A6FA5]/[0.08] border border-[#4A6FA5]/15 px-2 py-1 rounded-lg flex items-start gap-1.5">
                                        <Sparkles className="w-3 h-3 text-[#4A6FA5] shrink-0 mt-0.5" />
                                        <span>{stop.stopMemo}</span>
                                      </p>
                                    )}

                                    {place.notes && (
                                      <p className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed flex items-start gap-1.5">
                                        <Lightbulb className="w-3 h-3 text-[#B8925A] shrink-0 mt-0.5" />
                                        <span>{place.notes}</span>
                                      </p>
                                    )}
                                  </div>
                                </div>

                                {editId === stop.id && (
                                  <div data-trip-draft className="rounded-xl bg-white/75 p-3 space-y-3 text-xs">
                                    <div className="flex gap-2">
                                      <Button variant="secondary" size="sm" type="button" className="flex-1" isDisabled={!idx}
                                        onPress={() => void onMove(day.id, idx, -1)}>↑ 上移</Button>
                                      <Button variant="secondary" size="sm" type="button" className="flex-1" isDisabled={!nextStop}
                                        onPress={() => void onMove(day.id, idx, 1)}>↓ 下移</Button>
                                      <Button variant="secondary" size="sm" type="button" className="flex-1" onPress={() => onPatch(day.id, stop.id, { locked: !stop.locked })}>
                                        {stop.locked ? '取消锁定' : '锁定站点'}
                                      </Button>
                                    </div>
                                    <form className="flex gap-2 items-center" onSubmit={e => {
                                      e.preventDefault();
                                      onPatch(day.id, stop.id, { stayMinutes: Number(new FormData(e.currentTarget).get('minutes')) });
                                      setEditId('');
                                    }}>
                                      <label htmlFor={`minutes-${stop.id}`}>停留 <Input id={`minutes-${stop.id}`} name="minutes" type="number" required min={0} max={1440} defaultValue={mins}
                                        className="w-20" /> 分钟</label>
                                      <Button variant="primary" size="sm" type="submit" className="ml-auto">保存</Button>
                                    </form>
                                    <div className="flex gap-2 items-center justify-between">
                                      <TripSelect aria-label="移到另一天" value="" onValueChange={(nextValue) => {
                                        const dest = trip.days.find(d => d.id === nextValue);
                                        if (dest) void onTransfer(day.id, stop.id, dest);
                                        setEditId('');
                                      }}>
                                        <Option value="" disabled>移到另一天</Option>
                                        {trip.days.filter(d => d !== day).map(d => <Option key={d.id} value={d.id}>D{d.dayNumber} {d.date}</Option>)}
                                      </TripSelect>
                                      <Button variant="danger-soft" size="sm" type="button" className="py-2 text-rose-700" onPress={() => void onRemove(day.id, stop.id)}>移回候选</Button>
                                    </div>
                                  </div>
                                )}
                                {/* Thumb-friendly Action Strip */}
                                <div className="flex items-center gap-1 pt-2 border-t border-slate-900/[0.06] whitespace-nowrap">
                                  <Button variant="ghost" size="sm" type="button" className="text-xs font-bold text-sky-900 p-2 min-w-0" onPress={() => setEditId(editId === stop.id ? '' : stop.id)}>
                                    {editId === stop.id ? '收起' : '调整'}
                                  </Button>
                                  <Button variant="secondary" size="sm"
                                    type="button"
                                    onPress={() => setDetailPlace(place)}
                                    className="flex-1 text-xs gap-1"
                                  >
                                    <FileText className="w-3.5 h-3.5 text-slate-500" /> 详情
                                  </Button>

                                  <Button variant="secondary" size="sm"
                                    type="button"
                                    onPress={() => handleLocateOnMap(place.id, day.id)}
                                    className="flex-1 text-xs gap-1"
                                  >
                                    <MapPin className="w-3.5 h-3.5 text-slate-500" /> 定位
                                  </Button>

                                  <a
                                    href={buildAmapNavUrl(place)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex-1 py-2 px-2.5 rounded-full bg-accent/16 text-accent text-xs font-semibold inline-flex items-center justify-center gap-1"
                                  >
                                    <Navigation className="w-3.5 h-3.5" /> 导航
                                  </a>
                                </div>
                              </div>

                              {/* Connected Transport Segment Bar (Read-Only) */}
                              {nextStop && seg && (
                                <div className="pl-5 py-1">
                                  <div
                                    className="border-l border-dashed pl-3 py-1 space-y-0.5"
                                    style={{ borderColor: `${day.color}70` }}
                                  >
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="px-2 py-0.5 rounded-full bg-accent/16 text-accent font-semibold inline-flex items-center gap-1 text-[10px]">
                                        <TransportIcon mode={seg.mode} className="w-3 h-3" />
                                        {TRANSPORT_META[seg.mode].short}
                                      </span>
                                      <span className="font-medium text-slate-600 tabular-nums">
                                        {formatDistance(seg.distanceMeters)} ·{' '}
                                        {formatDuration(seg.durationMinutes)}
                                      </span>
                                      {seg.cost > 0 && (
                                        <span className="text-[#2E4D7B] font-semibold tabular-nums">
                                          · ¥{seg.cost}
                                        </span>
                                      )}
                                    </div>
                                    {(seg.transportNote || seg.autoSummary) && (
                                      <div className="text-[11px] text-slate-500 leading-snug flex items-center gap-1">
                                        <StickyNote className="w-3 h-3 text-slate-400 shrink-0" />
                                        <span>{seg.transportNote || seg.autoSummary}</span>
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
                      <details className="border-t border-slate-200 bg-white/40 px-4 py-3 text-xs text-slate-700">
                        <summary className="font-semibold">当天备选 · {day.alternativeIds.length}</summary>
                        {day.alternativeIds.map(id => (
                          <Button variant="ghost" size="sm" type="button" key={id} className="block w-full pt-3 text-left text-blue-900 min-w-0"
                            onPress={() => setDetailPlace(placeById[id])}>{placeById[id]?.name}</Button>
                        ))}
                      </details>
                    )}
                    {/* Day Note Footer */}
                    {day.dayNote && (
                      <div className="px-3.5 py-2.5 bg-amber-50/70 border-t border-amber-200/50 text-xs text-amber-950">
                        📝 {day.dayNote}
                      </div>
                    )}
                  </Surface>
                );
              })}

            </div>
          </div>
        )}

        {activeTab === 'pool' && (
          <div className="p-3 space-y-3 text-xs pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">
            <Surface className="shadow-surface rounded-2xl p-3 space-y-3">
              <form className="flex gap-2" onSubmit={async e => {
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
                <Input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索地点"
                  placeholder={`搜索地点 · ${citiesLabel}`} className="min-w-0 flex-1 text-sm" />
                <Button variant="primary" size="sm" type="submit" isDisabled={searching}>{searching ? '搜索中' : '搜索'}</Button>
              </form>
              <div className="flex gap-2 items-center flex-wrap">
                <Button variant="secondary" size="sm" type="button" onPress={onBatch}>AI 智能导入</Button>
                <Button variant="secondary" size="sm" type="button" onPress={() => handleSwitchTab('map', true)}>地图选点</Button>
                {target ? <TripSelect aria-label="加入哪一天" className="ml-auto font-bold" value={target.id}
                  onValueChange={(nextValue) => onChangeFocusedDay(nextValue)}>
                  {trip.days.map(d => <Option key={d.id} value={d.id}>D{d.dayNumber} {d.date?.slice(5)}</Option>)}
                </TripSelect> : <Button variant="ghost" size="sm" type="button" onPress={onAddDay}>增加一天</Button>}
              </div>
              {notice && <p role="status">{notice}</p>}
              {results.map(poi => (
                <div key={poi.id} className="flex gap-2 items-center border-t border-white/70 pt-3">
                  <div className="flex-1 min-w-0"><b>{poi.name}</b><p className="truncate text-slate-500">{poi.address}</p></div>
                  <Button variant="secondary" size="sm" type="button" onPress={async () => {
                    await onAdd(poi, null);
                    setResults(items => items.filter(x => x !== poi));
                    setNotice(`已收藏 ${poi.name}`);
                  }}>收藏</Button>
                  {target && <Button variant="primary" size="sm" type="button" onPress={async () => {
                    await onAdd(poi, target.id);
                    onChangeFocusedDay(target.id);
                    handleSwitchTab('schedule');
                  }}>加入 D{target.dayNumber}</Button>}
                </div>
              ))}
            </Surface>
            <h2 className="font-bold text-slate-700 px-1">候选池 · {unscheduledPlaces.length} 处未安排</h2>
            {unscheduledPlaces.length === 0 && <p className="p-4 text-center text-slate-500">搜索收藏地点，或从行程中移回候选。</p>}
            {unscheduledPlaces.map(place => (
              <Surface className="shadow-surface rounded-xl p-3 flex items-center gap-2" key={place.id}>
                <Button variant="ghost" size="sm" type="button" className="flex-1 min-w-0 text-left" onPress={() => setDetailPlace(place)}>
                  <b>{CATEGORY_META[place.category].emoji} {place.name}</b>
                  <p className="truncate text-slate-500">{place.address || place.notes}</p>
                </Button>
                <Button variant="ghost" size="sm" type="button" className="py-2 px-1 min-w-0" onPress={() => handleLocateOnMap(place.id, 'all')}>定位</Button>
                {target && <Button variant="primary" size="sm" type="button" onPress={async () => {
                  await onSchedule(place.id, target.id);
                  onChangeFocusedDay(target.id);
                  handleSwitchTab('schedule');
                }}>加入 D{target.dayNumber}</Button>}
              </Surface>
            ))}
          </div>
        )}

        {/* Costs & Smart Split Tab */}
        {activeTab === 'costs' && (
          <div className="pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">
            <Suspense
              fallback={
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#4A6FA5]" />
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
              <Surface
                className="shadow-surface rounded-2xl p-1 grid grid-cols-4 gap-1"
              >
                {(
                  [
                    {
                      id: 'transports',
                      label: '交通',
                      icon: <PlaneTakeoff className="w-3.5 h-3.5" />,
                    },
                    {
                      id: 'bookings',
                      label: '预订',
                      icon: <CalendarCheck2 className="w-3.5 h-3.5" />,
                    },
                    {
                      id: 'lists',
                      label: '清单',
                      icon: <ListChecks className="w-3.5 h-3.5" />,
                    },
                    {
                      id: 'hotels',
                      label: '住宿',
                      icon: <BedDouble className="w-3.5 h-3.5" />,
                    },
                  ] as const
                ).map((item) => {
                  const active = moreSection === item.id;
                  return (
                    <Button variant="ghost" size="sm"
                      key={item.id}
                      type="button"
                      onPress={() => {
                        setLastMoreSection(item.id);
                        if (activeTab === 'more' && moreSection === item.id) return;
                        onChangeSection(item.id);
                      }}
                      className={`py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                        active
                          ? 'bg-slate-900 text-white shadow-xs hover:bg-slate-800'
                          : 'text-slate-600 hover:bg-white/60'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </Button>
                  );
                })}
              </Surface>
            </div>

            <Suspense
              fallback={
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#4A6FA5]" />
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
                  trip={trip}
                  currentUserId={currentUser?.id}
                  onToggleChecklistItem={onToggleChecklistItem}
                  onSaveChecklists={onSaveChecklists}
                />
              )}

              {moreSection === 'hotels' && (
                <div className="p-3">
                  <Surface className="shadow-surface rounded-2xl p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                        <HotelIcon className="w-4 h-4 text-[#4A6FA5]" />
                        住宿安排与候选酒店 ({hotels.length})
                      </h2>
                    </div>

                    {hotels.length === 0 ? (
                      <p className="text-xs text-slate-400">暂无保存的酒店信息</p>
                    ) : (
                      <div className="space-y-2.5">
                        {hotels.map((h) => {
                          const m = hotelMetrics[h.id];
                          const assignedDays = trip.days.filter(
                            (d) => d.stayHotelId === h.id
                          );
                          return (
                            <div
                              key={h.id}
                              className={`rounded-xl border p-3 space-y-2 ${
                                assignedDays.length > 0
                                  ? 'border-[#4A6FA5]/30 bg-white/58'
                                  : 'border-white/65 bg-white/40'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span
                                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                        assignedDays.length > 0
                                          ? 'bg-accent/16 text-accent'
                                          : 'bg-white/55 border border-white/70 text-slate-500'
                                      }`}
                                    >
                                      {assignedDays.length > 0
                                        ? `已定 ${assignedDays
                                            .map((d) => `D${d.dayNumber}`)
                                            .join('/')}`
                                        : '备选酒店'}
                                    </span>
                                    {m?.isBest && (
                                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-warning-soft text-warning-soft-foreground inline-flex items-center gap-1">
                                        <Award className="w-3 h-3" /> 距景点最近
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-sm font-semibold text-slate-900 mt-1">
                                    {h.name}
                                  </div>
                                  {h.address && (
                                    <div className="text-[11px] text-slate-500 mt-0.5">
                                      {h.address}
                                    </div>
                                  )}
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-sm font-bold text-[#2E4D7B] tabular-nums">
                                    {h.cost ? `¥${h.cost}` : '待定'}
                                  </div>
                                  <div className="text-[10px] text-slate-400">每晚</div>
                                </div>
                              </div>

                              {coreSpots.length > 0 && m && (
                                <div className="flex items-center justify-between text-[11px] text-slate-600 bg-white/45 rounded-lg px-2.5 py-1.5 border border-white/65">
                                  <span>
                                    距必去点平均{' '}
                                    <strong className="text-slate-800 tabular-nums">
                                      {formatDistance(m.avgMeters)}
                                    </strong>
                                  </span>
                                  <span>
                                    3km 内{' '}
                                    <strong className="text-[#2E4D7B] tabular-nums">
                                      {m.within3km}/{coreSpots.length}
                                    </strong>
                                  </span>
                                </div>
                              )}

                              <div className="flex items-center gap-2 pt-1">
                                <Button variant="secondary" size="sm"
                                  type="button"
                                  onPress={() => setDetailPlace(h)}
                                  className="flex-1 text-xs"
                                >
                                  详情
                                </Button>
                                <Button variant="secondary" size="sm"
                                  type="button"
                                  onPress={() => handleLocateOnMap(h.id, 'all')}
                                  className="flex-1 text-xs"
                                >
                                  看位置
                                </Button>
                                <a
                                  href={buildAmapNavUrl(h)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="flex-1 py-1.5 rounded-full bg-accent/16 text-accent text-xs font-semibold text-center"
                                >
                                  高德导航
                                </a>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </Surface>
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
              'linear-gradient(to top, #e6ecf3 0%, rgba(230, 236, 243, 0.92) 40%, rgba(230, 236, 243, 0) 100%)',
          }}
        />
      )}

      {/* Bottom Tab Bar */}
      <div className="fixed inset-x-0 bottom-[calc(0.625rem+env(safe-area-inset-bottom,0px))] px-3 z-[1000] pointer-events-none bg-transparent">
        <Surface
          className="shadow-surface pointer-events-auto rounded-2xl grid grid-cols-5 p-1"
        >
          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => handleSwitchTab('schedule')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'schedule'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <CalendarDays className="w-5 h-5" />
            <span>行程</span>
          </Button>

          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => handleSwitchTab('map')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'map'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <MapIcon className="w-5 h-5" />
            <span>地图</span>
          </Button>

          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => handleSwitchTab('pool')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'pool'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <Bookmark className="w-5 h-5" />
            <span>候选池</span>
          </Button>

          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => handleSwitchTab('costs')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'costs'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <Wallet className="w-5 h-5" />
            <span>费用</span>
          </Button>

          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => handleSwitchTab('more')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'more'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <LayoutGrid className="w-5 h-5" />
            <span>更多</span>
          </Button>
        </Surface>
      </div>

      {/* Place detail bottom sheet */}
      {detailPlace && (
        <Modal
          title="地点详情" placement="bottom"
          onDismiss={() => setDetailPlace(null)} closeOnBackdrop
          className="w-full max-w-lg rounded-t-3xl rounded-b-none flex flex-col max-h-[86dvh] overflow-hidden"
        >
            <Button variant="ghost" size="sm" type="button" className="pt-3 text-xs text-sky-800 font-bold" onPress={() => {
              onEditPlace(detailPlace);
              setDetailPlace(null);
            }}>编辑地点</Button>
            {/* Grabber & Sheet Header */}
            <div className="pt-2.5 pb-3 px-4 border-b border-slate-100 shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-2.5" />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                        CATEGORY_META[detailPlace.category].bgLight
                      } ${CATEGORY_META[detailPlace.category].textDark}`}
                    >
                      {CATEGORY_META[detailPlace.category].emoji}{' '}
                      {CATEGORY_META[detailPlace.category].label}
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                        detailPlace.priority === 'confirmed'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {detailPlace.priority === 'confirmed' ? '⭐ 必去/已定' : '🤔 备选'}
                    </span>
                    {detailPlace.bookingRequired && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-red-100 text-red-700">
                        ⚠️ 需预约
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-extrabold text-slate-900 mt-1.5 leading-snug">
                    {detailPlace.name}
                  </h2>
                  {detailPlace.address && (
                    <p className="text-xs text-slate-500 mt-0.5 flex items-start gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span>{detailPlace.address}</span>
                    </p>
                  )}
                </div>

                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => setDetailPlace(null)}
                  className="p-2 bg-slate-100 text-slate-500 shrink-0 min-w-0"
                  aria-label="关闭详情"
                >
                  <X className="w-4 h-4" />
                </Button>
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
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <div className="text-[10px] text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" /> 建议停留
                      </div>
                      <div className="font-bold text-slate-800 mt-0.5">
                        {formatDuration(detailPlace.visitMinutes)}
                      </div>
                    </div>
                  )}
                  {detailPlace.cost > 0 && (
                    <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <div className="text-[10px] text-slate-400">预估费用</div>
                      <div className="font-bold text-slate-800 mt-0.5">
                        ¥{detailPlace.cost}
                        {detailPlace.category === 'hotel' ? ' / 晚' : ' / 人'}
                      </div>
                    </div>
                  )}
                  {detailPlace.openingHours && (
                    <div className="col-span-2 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <div className="text-[10px] text-slate-400">营业 / 开放时间</div>
                      <div className="font-bold text-slate-800 mt-0.5">
                        🕒 {detailPlace.openingHours}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Booking Alert */}
              {(detailPlace.bookingRequired || detailPlace.bookingNote) && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 space-y-1">
                  <div className="text-xs font-extrabold text-red-700 flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" /> 预约与闭馆提醒
                  </div>
                  <p className="text-xs text-red-900 leading-relaxed whitespace-pre-wrap">
                    {detailPlace.bookingNote || '该地点需要提前预约，请留意放票时间。'}
                  </p>
                </div>
              )}

              {/* Guide Notes */}
              {detailPlace.notes && (
                <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 space-y-1">
                  <div className="text-xs font-extrabold text-amber-900">
                    💡 攻略贴士 & 避坑备注
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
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
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold"
                >
                  <span className="truncate">📕 打开小红书 / 攻略原帖链接</span>
                  <ExternalLink className="w-4 h-4 shrink-0" />
                </a>
              )}

              {/* Screenshots Gallery */}
              {detailPlace.images && detailPlace.images.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-orange-500" />
                    攻略截图 ({detailPlace.images.length})
                    <span className="text-[10px] font-normal text-slate-400">
                      点击查看大图
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {detailPlace.images.map((url, idx) => (
                      <Button variant="ghost" size="sm"
                        key={url}
                        type="button"
                        onPress={() => setPreviewImg(url)}
                        className="overflow-hidden bg-slate-50 aspect-[4/3]"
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
                  <p className="text-xs text-slate-400 text-center py-4">
                    暂无更多攻略备注与截图
                  </p>
                )}
            </div>

            {/* Sticky Bottom Actions */}
            <div className="px-3.5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))] border-t border-white/60 bg-white/55 flex items-center gap-2.5 shrink-0">
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => handleLocateOnMap(detailPlace.id)}
                className="flex-1 py-3 bg-orange-500/12 active:bg-orange-500/20 text-orange-800 text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <MapPin className="w-4 h-4" /> 在地图定位
              </Button>
              <a
                href={buildAmapNavUrl(detailPlace)}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-3 rounded-xl bg-sky-600 active:bg-sky-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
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
