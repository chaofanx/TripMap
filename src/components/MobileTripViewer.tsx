import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  Banknote,
  BedDouble,
  Bookmark,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  Home,
  Image as ImageIcon,
  Lightbulb,
  Luggage,
  Map as MapIcon,
  MapPin,
  Navigation,
  PlaneTakeoff,
  Sparkles,
  StickyNote,
  Ticket,
  TrainFront,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  CategoryIcon,
  HotelIcon,
  TaxiIcon,
  TransportIcon,
} from '@/components/icons/TripIcons';
import {
  getStopMinutes,
  getTransportEmoji,
  getTransportTypeLabel,
  isTrainTransport,
  type FlightInfo,
  type PlaceItem,
  type TripPlan,
} from '../types/trip';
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
import { Glass } from '@/components/glass/glass';

interface MobileTripViewerProps {
  trip: TripPlan;
  trips: TripPlan[];
  focusedDayId: string;
  selectedPlaceId: string | null;
  onBackHome: () => void;
  onSwitchTrip: (tripId: string) => void;
  onChangeFocusedDay: (dayId: string) => void;
  onSelectPlace: (placeId: string | null) => void;
}

type MobileTab = 'schedule' | 'map' | 'info';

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
  trip,
  trips,
  focusedDayId,
  selectedPlaceId,
  onBackHome,
  onSwitchTrip,
  onChangeFocusedDay,
  onSelectPlace,
}) => {
  const [activeTab, setActiveTab] = useState<MobileTab>('schedule');
  const [showTripMenu, setShowTripMenu] = useState(false);
  const [showBigTransport, setShowBigTransport] = useState(false);
  const [showUnscheduled, setShowUnscheduled] = useState(false);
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

  const budgetSummary = useMemo(() => {
    const n = Math.max(1, trip.travelersCount || 1);
    let hotelTotal = 0;
    const hotelLines: Array<{ label: string; amount: number }> = [];

    trip.days.forEach((d) => {
      if (d.stayHotelId && placeById[d.stayHotelId]) {
        const h = placeById[d.stayHotelId];
        const price = h.cost || 0;
        hotelTotal += price;
        hotelLines.push({
          label: `Day ${d.dayNumber} 晚 · ${h.name}`,
          amount: price,
        });
      }
    });

    let transportGroupTotal = 0;
    const transportLines: Array<{ label: string; amount: number }> = [];
    if (trip.outboundFlight?.cost) {
      const fTotal = trip.outboundFlight.cost * n;
      transportGroupTotal += fTotal;
      transportLines.push({
        label: `${getTransportEmoji(trip.outboundFlight)} 去程 ${
          trip.outboundFlight.flightNo || getTransportTypeLabel(trip.outboundFlight)
        } (¥${trip.outboundFlight.cost}×${n}人)`,
        amount: fTotal,
      });
    }
    if (trip.returnFlight?.cost) {
      const fTotal = trip.returnFlight.cost * n;
      transportGroupTotal += fTotal;
      transportLines.push({
        label: `${isTrainTransport(trip.returnFlight) ? '🚄' : '🛬'} 返程 ${
          trip.returnFlight.flightNo || getTransportTypeLabel(trip.returnFlight)
        } (¥${trip.returnFlight.cost}×${n}人)`,
        amount: fTotal,
      });
    }

    trip.days.forEach((d) => {
      let dayTrans = 0;
      for (let i = 0; i < d.stops.length - 1; i++) {
        const seg = d.segments[`${d.stops[i].id}__${d.stops[i + 1].id}`];
        if (!seg || !seg.cost) continue;
        dayTrans += seg.mode === 'taxi' ? seg.cost : seg.cost * n;
      }
      if (dayTrans > 0) {
        transportGroupTotal += dayTrans;
        transportLines.push({
          label: `Day ${d.dayNumber} 交通合计`,
          amount: dayTrans,
        });
      }
    });

    let ticketFoodTotal = 0;
    const ticketLines: Array<{ label: string; amount: number }> = [];
    scheduledPlaceIds.forEach((pid) => {
      const p = placeById[pid];
      if (!p || p.category === 'hotel' || !p.cost) return;
      const itemTotal = p.cost * n;
      ticketFoodTotal += itemTotal;
      ticketLines.push({
        label: `${p.name} (¥${p.cost}×${n}人)`,
        amount: itemTotal,
      });
    });

    const grandTotal = hotelTotal + transportGroupTotal + ticketFoodTotal;
    return {
      hotelTotal,
      hotelLines,
      transportGroupTotal,
      transportLines,
      ticketFoodTotal,
      ticketLines,
      grandTotal,
      perPerson: Math.round(grandTotal / n),
    };
  }, [trip, placeById, scheduledPlaceIds]);

  const visibleDays =
    focusedDayId === 'all'
      ? trip.days
      : trip.days.filter((d) => d.id === focusedDayId);

  const handleLocateOnMap = (placeId: string, dayId?: string) => {
    if (dayId) {
      onChangeFocusedDay(dayId);
    }
    onSelectPlace(placeId);
    setDetailPlace(null);
    setActiveTab('map');
  };

  return (
    <div className="h-dvh w-screen flex flex-col tripmap-ambient-bg overflow-hidden">
      {/* Compact Mobile Frosted Header */}
      <header className="glass-liquid px-3 h-14 flex items-center justify-between gap-2 shrink-0 z-[1000] safe-pt relative rounded-none border-x-0 border-t-0">
        <button
          type="button"
          onClick={onBackHome}
          aria-label="返回行程主页"
          className="w-9 h-9 rounded-xl bg-white/50 active:bg-white/80 border border-white/65 text-slate-700 flex items-center justify-center shrink-0 cursor-pointer"
        >
          <Home className="w-4 h-4 text-slate-700" />
        </button>

        {/* Trip Switcher Button */}
        <button
          type="button"
          onClick={() => setShowTripMenu((v) => !v)}
          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-white/45 active:bg-white/75 border border-white/65 flex items-center justify-between gap-1.5 text-left cursor-pointer"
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
        </button>

        <span className="px-2 py-1 rounded-lg bg-white/50 border border-white/65 text-slate-700 text-[10px] font-semibold shrink-0">
          路书
        </span>

        {/* Trip Switcher Dropdown */}
        {showTripMenu && (
          <>
            <div
              className="fixed inset-0 z-[1100] bg-slate-900/25"
              onClick={() => setShowTripMenu(false)}
            />
            <Glass
              intensity="thick"
              className="absolute left-3 right-3 top-15 rounded-2xl p-2 z-[1200] max-h-[60dvh] overflow-y-auto space-y-1"
            >
              <div className="flex items-center justify-between px-2.5 py-1.5 text-[11px] font-bold text-slate-500">
                <span>切换行程 ({trips.length})</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowTripMenu(false);
                    onBackHome();
                  }}
                  className="text-orange-600 cursor-pointer"
                >
                  全部主页 →
                </button>
              </div>
              {trips.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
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
                </button>
              ))}
            </Glass>
          </>
        )}
      </header>

      {/* Main Tab Viewport */}
      <main className="flex-1 min-h-0 relative overflow-hidden">
        {/* Keep Map Mounted underneath so Leaflet dimensions & panTo stay instant */}
        <div
          className={`absolute inset-0 transition-opacity duration-150 ${
            activeTab === 'map'
              ? 'z-20 opacity-100 pointer-events-auto'
              : 'z-0 opacity-0 pointer-events-none'
          }`}
        >
          <TripMapCanvas
            trip={trip}
            focusedDayId={focusedDayId}
            selectedPlaceId={selectedPlaceId}
            readOnly
            onChangeFocusedDay={onChangeFocusedDay}
            onSelectPlace={onSelectPlace}
            onViewPlaceDetail={(p) => setDetailPlace(p)}
          />
        </div>

        {/* TAB 1: DAILY SCHEDULE (READ-ONLY TIMELINE) */}
        {activeTab === 'schedule' && (
          <div className="absolute inset-0 z-10 flex flex-col tripmap-ambient-bg">
            {/* Day Filter Bar */}
            <div className="px-3 py-2 bg-white/30 backdrop-blur-md border-b border-white/55 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              <button
                type="button"
                onClick={() => onChangeFocusedDay('all')}
                className={`px-3 py-1 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                  focusedDayId === 'all' ? 'glass-btn-active' : 'glass-btn'
                }`}
              >
                全部 ({trip.days.length}天)
              </button>

              {trip.days.map((d) => {
                const active = focusedDayId === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onChangeFocusedDay(d.id)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                      active ? 'glass-btn-active' : 'glass-btn'
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: d.color }}
                    />
                    Day {d.dayNumber}
                  </button>
                );
              })}
            </div>

            {/* Scrollable Schedule Content */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3.5 pb-20">
              {/* Round-Trip Big Transport Summary Card */}
              {(trip.outboundFlight || trip.returnFlight) && (
                <Glass intensity="default" className="rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowBigTransport((v) => !v)}
                    className="w-full text-left bg-white/30 px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer"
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
                  </button>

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
                </Glass>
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
                  Boolean(prevHotel && tonightHotel) &&
                  prevHotel!.id !== tonightHotel!.id;
                const isSameMultiNight =
                  Boolean(prevHotel && tonightHotel) &&
                  prevHotel!.id === tonightHotel!.id;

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
                  <Glass
                    key={day.id}
                    intensity="default"
                    className="rounded-2xl overflow-hidden"
                  >
                    {/* Editorial Translucent Day Header */}
                    <div className="px-3.5 py-2.5 bg-white/30 border-b border-slate-900/[0.06] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-1 h-4 rounded-full shrink-0"
                          style={{ backgroundColor: day.color }}
                        />
                        <span className="font-bold text-xs text-slate-900 shrink-0">
                          Day {day.dayNumber}
                        </span>
                        <span className="text-xs font-medium text-slate-700 truncate">
                          {day.title || '当日行程'}
                        </span>
                      </div>
                      {day.date && (
                        <span className="text-[11px] text-slate-500 font-medium shrink-0">
                          {day.date}
                        </span>
                      )}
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
                            <button
                              type="button"
                              onClick={() => setDetailPlace(tonightHotel)}
                              className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
                            >
                              <BedDouble className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span className="text-xs font-semibold text-slate-800 truncate">
                                当晚住：{tonightHotel.name}
                              </span>
                            </button>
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
                          const meta = CATEGORY_META[place.category];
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
                                <div
                                  onClick={() => setDetailPlace(place)}
                                  className="flex items-start gap-2.5 cursor-pointer"
                                >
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
                                        <span>{place.name}</span>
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

                                {/* Thumb-friendly Action Strip */}
                                <div className="flex items-center gap-2 pt-2 border-t border-slate-900/[0.06]">
                                  <button
                                    type="button"
                                    onClick={() => setDetailPlace(place)}
                                    className="flex-1 py-2 px-2.5 rounded-full glass-btn text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <FileText className="w-3.5 h-3.5 text-slate-500" /> 详情
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleLocateOnMap(place.id, day.id)}
                                    className="flex-1 py-2 px-2.5 rounded-full glass-btn text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <MapPin className="w-3.5 h-3.5 text-slate-500" /> 定位
                                  </button>

                                  <a
                                    href={buildAmapNavUrl(place)}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex-1 py-2 px-2.5 rounded-full glass-btn-active text-xs font-semibold inline-flex items-center justify-center gap-1"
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
                                      <span className="px-2 py-0.5 rounded-full glass-btn-active font-semibold inline-flex items-center gap-1 text-[10px]">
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

                    {/* Day Note Footer */}
                    {day.dayNote && (
                      <div className="px-3.5 py-2.5 bg-amber-50/70 border-t border-amber-200/50 text-xs text-amber-950">
                        📝 {day.dayNote}
                      </div>
                    )}
                  </Glass>
                );
              })}

              {/* Collapsible Unscheduled / Backup Places Pool */}
              {unscheduledPlaces.length > 0 && (
                <Glass intensity="regular" className="rounded-2xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowUnscheduled((v) => !v)}
                    className="w-full px-4 py-3 flex items-center justify-between text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <Bookmark className="w-4 h-4 text-orange-500" />
                      <span className="text-xs font-extrabold text-slate-800">
                        备选 / 未排入日程的收藏点 ({unscheduledPlaces.length})
                      </span>
                    </div>
                    {showUnscheduled ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </button>

                  {showUnscheduled && (
                    <div className="px-3 pb-3 pt-1 border-t border-slate-100 space-y-2">
                      {unscheduledPlaces.map((place) => {
                        const meta = CATEGORY_META[place.category];
                        return (
                          <div
                            key={place.id}
                            className="rounded-xl border border-slate-200/80 p-2.5 flex items-center justify-between gap-2 bg-slate-50/50"
                          >
                            <button
                              type="button"
                              onClick={() => setDetailPlace(place)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {meta.emoji} {place.name}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {place.priority === 'confirmed' ? '⭐必去' : '🤔备选'}
                                {place.notes ? ` · ${place.notes}` : place.address ? ` · ${place.address}` : ''}
                              </div>
                            </button>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleLocateOnMap(place.id, 'all')}
                                className="p-2 rounded-lg bg-white border border-slate-200 text-orange-600 cursor-pointer"
                                aria-label="地图定位"
                              >
                                <MapPin className="w-3.5 h-3.5" />
                              </button>
                              <a
                                href={buildAmapNavUrl(place)}
                                target="_blank"
                                rel="noreferrer"
                                className="p-2 rounded-lg bg-sky-600 text-white"
                                aria-label="高德导航"
                              >
                                <Navigation className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Glass>
              )}

              <div className="text-center text-[11px] text-slate-500 py-2">
                手机端为只读随身路书 · 如需编辑路线请在电脑端打开
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: HOTELS & BUDGET (READ-ONLY) */}
        {activeTab === 'info' && (
          <div className="absolute inset-0 z-10 overflow-y-auto tripmap-ambient-bg p-3 space-y-3.5 pb-20">
            {/* Budget Summary Hero Card (Soft Translucent Mist-Blue & Sand Glass) */}
            <div className="bg-gradient-to-br from-[#4A6FA5]/16 via-white/55 to-[#B8925A]/12 backdrop-blur-xl border border-white/75 text-slate-900 rounded-2xl p-4 shadow-[0_8px_24px_rgba(30,41,59,0.06),inset_0_1px_0_rgba(255,255,255,0.9)] space-y-2.5">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span className="font-medium">行程预估固定开销</span>
                <span className="inline-flex items-center gap-1 bg-white/55 border border-white/75 px-2.5 py-0.5 rounded-full font-semibold text-slate-700">
                  <Users className="w-3 h-3 text-[#4A6FA5]" /> {trip.travelersCount || 1} 人同行
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="text-2xl font-bold tracking-tight tabular-nums text-slate-900">
                    ¥{budgetSummary.perPerson.toLocaleString()}
                    <span className="text-xs font-normal text-slate-500 ml-1">
                      / 人均
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    团队总计 ¥{budgetSummary.grandTotal.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            {/* Hotels Overview */}
            <Glass intensity="default" className="rounded-2xl p-3.5 space-y-2.5">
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
                                    ? 'glass-btn-active'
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
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full glass-pill-sand inline-flex items-center gap-1">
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
                          <button
                            type="button"
                            onClick={() => setDetailPlace(h)}
                            className="flex-1 py-1.5 rounded-full glass-btn text-xs font-semibold cursor-pointer"
                          >
                            详情
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLocateOnMap(h.id, 'all')}
                            className="flex-1 py-1.5 rounded-full glass-btn text-xs font-semibold cursor-pointer"
                          >
                            看位置
                          </button>
                          <a
                            href={buildAmapNavUrl(h)}
                            target="_blank"
                            rel="noreferrer"
                            className="flex-1 py-1.5 rounded-full glass-btn-active text-xs font-semibold text-center"
                          >
                            高德导航
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Glass>

            {/* Expense Breakdown Cards */}
            <Glass intensity="default" className="rounded-2xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <span className="inline-flex items-center gap-1.5">
                  <HotelIcon className="w-3.5 h-3.5 text-[#4A6FA5]" /> 住宿开销（按晚累计）
                </span>
                <span className="text-[#2E4D7B] tabular-nums">
                  ¥{budgetSummary.hotelTotal.toLocaleString()}
                </span>
              </div>
              {budgetSummary.hotelLines.length === 0 ? (
                <p className="text-[11px] text-slate-400">暂无住宿费用记录</p>
              ) : (
                budgetSummary.hotelLines.map((l, i) => (
                  <div
                    key={i}
                    className="flex justify-between text-xs text-slate-600 pt-1.5 border-t border-slate-900/6"
                  >
                    <span className="truncate pr-2">{l.label}</span>
                    <span className="font-semibold shrink-0 tabular-nums">¥{l.amount}</span>
                  </div>
                ))
              )}
            </Glass>

            <Glass intensity="default" className="rounded-2xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <span className="inline-flex items-center gap-1.5">
                  <TaxiIcon className="w-3.5 h-3.5 text-[#4A6FA5]" /> 交通与大交通开销
                </span>
                <span className="text-[#2E4D7B] tabular-nums">
                  ¥{budgetSummary.transportGroupTotal.toLocaleString()}
                </span>
              </div>
              {budgetSummary.transportLines.length === 0 ? (
                <p className="text-[11px] text-slate-400">暂无交通费用记录</p>
              ) : (
                budgetSummary.transportLines.map((l, i) => (
                  <div
                    key={i}
                    className="flex justify-between text-xs text-slate-600 pt-1.5 border-t border-slate-900/6"
                  >
                    <span className="truncate pr-2">{l.label}</span>
                    <span className="font-semibold shrink-0 tabular-nums">¥{l.amount}</span>
                  </div>
                ))
              )}
            </Glass>

            <Glass intensity="default" className="rounded-2xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                <span className="inline-flex items-center gap-1.5">
                  <Ticket className="w-3.5 h-3.5 text-[#4A6FA5]" /> 门票与餐饮预算
                </span>
                <span className="text-[#2E4D7B] tabular-nums">
                  ¥{budgetSummary.ticketFoodTotal.toLocaleString()}
                </span>
              </div>
              {budgetSummary.ticketLines.length === 0 ? (
                <p className="text-[11px] text-slate-400">暂无门票与餐饮费用记录</p>
              ) : (
                budgetSummary.ticketLines.map((l, i) => (
                  <div
                    key={i}
                    className="flex justify-between text-xs text-slate-600 pt-1.5 border-t border-slate-900/6"
                  >
                    <span className="truncate pr-2">{l.label}</span>
                    <span className="font-semibold shrink-0">¥{l.amount}</span>
                  </div>
                ))
              )}
            </Glass>
          </div>
        )}
      </main>

      {/* Bottom Floating Liquid Glass Tab Bar */}
      <div className="shrink-0 px-3 pt-1 pb-2.5 safe-pb z-[1000] pointer-events-none bg-transparent">
        <Glass
          variant="liquid"
          className="pointer-events-auto rounded-2xl grid grid-cols-3 p-1"
        >
          <button
            type="button"
            onClick={() => setActiveTab('schedule')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'schedule'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <CalendarDays className="w-5 h-5" />
            <span>行程</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'map'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <MapIcon className="w-5 h-5" />
            <span>地图</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('info')}
            className={`py-2 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition cursor-pointer ${
              activeTab === 'info'
                ? 'bg-white/75 text-slate-900 shadow-2xs'
                : 'text-slate-500'
            }`}
          >
            <Wallet className="w-5 h-5" />
            <span>住宿与预算</span>
          </button>
        </Glass>
      </div>

      {/* Read-Only Place Detail Bottom Sheet */}
      {detailPlace && (
        <div
          className="fixed inset-0 z-[1800] flex items-end justify-center bg-slate-900/35"
          onClick={() => setDetailPlace(null)}
        >
          <Glass
            intensity="thick"
            className="w-full max-w-lg rounded-t-3xl rounded-b-none flex flex-col max-h-[86dvh] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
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

                <button
                  type="button"
                  onClick={() => setDetailPlace(null)}
                  className="p-2 rounded-xl bg-slate-100 text-slate-500 cursor-pointer shrink-0"
                  aria-label="关闭详情"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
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
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setPreviewImg(url)}
                        className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50 aspect-[4/3] cursor-pointer"
                      >
                        <img
                          src={url}
                          alt={`${detailPlace.name} 攻略截图 ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </button>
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
            <div className="p-3.5 border-t border-white/60 bg-white/55 flex items-center gap-2.5 shrink-0 safe-pb">
              <button
                type="button"
                onClick={() => handleLocateOnMap(detailPlace.id)}
                className="flex-1 py-3 rounded-xl bg-orange-500/12 active:bg-orange-500/20 border border-orange-500/25 text-orange-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <MapPin className="w-4 h-4" /> 在地图定位
              </button>
              <a
                href={buildAmapNavUrl(detailPlace)}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-3 rounded-xl bg-sky-600 active:bg-sky-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm"
              >
                <Navigation className="w-4 h-4" /> 高德地图导航
              </a>
            </div>
          </Glass>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {previewImg && (
        <div
          className="fixed inset-0 z-[2200] bg-black/90 flex items-center justify-center p-4"
          onClick={() => setPreviewImg(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewImg(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer safe-pt"
            aria-label="关闭大图"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={previewImg}
            alt="攻略截图大图"
            className="max-w-full max-h-[88dvh] rounded-xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
