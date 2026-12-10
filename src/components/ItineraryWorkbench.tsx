import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BedDouble,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Luggage,
  Moon,
  Pencil,
  PlaneTakeoff,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  TrainFront,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import {
  getStopMinutes,
  getTransportEmoji,
  getTransportTypeLabel,
  isTrainTransport,
  type AmapConfig,
  type PlaceItem,
  type RouteSegment,
  type TransportMode,
  type TripDay,
  type TripPlan,
} from '../types/trip';
import { lookupFlightSchedule } from '../services/flightService';
import { lookupTrainSchedule } from '../services/trainService';
import {
  assessDayWorkload,
  CATEGORY_META,
  TRANSPORT_META,
} from '../constants/ui';
import {
  calcStraightDistanceMeters,
  formatDistance,
  formatDuration,
} from '../utils/geo';
import { Glass } from '@/components/glass/glass';

interface ItineraryWorkbenchProps {
  trip: TripPlan;
  focusedDayId: string;
  onChangeFocusedDay: (dayId: string) => void;
  onSelectPlace: (placeId: string) => void;
  onEditPlace: (place: PlaceItem) => void;
  onAddDay: () => void;
  onDeleteDay: (dayId: string) => void;
  onUpdateDayMeta: (
    dayId: string,
    patch: Partial<Pick<TripDay, 'title' | 'date' | 'stayHotelId' | 'luggageNote' | 'dayNote'>>
  ) => void;
  onDropItemToDay: (
    payload:
      | { type: 'pool_place'; placeId: string }
      | { type: 'day_stop'; fromDayId: string; stopId: string },
    targetDayId: string,
    targetIndex: number
  ) => void;
  onMoveStopOrder: (dayId: string, stopIndex: number, delta: -1 | 1) => void;
  onRemoveStop: (dayId: string, stopId: string) => void;
  onUpdateStopTimeSlot: (dayId: string, stopId: string, timeSlot: string) => void;
  onChangeSegmentMode: (
    dayId: string,
    segKey: string,
    fromPlaceId: string,
    toPlaceId: string,
    mode: TransportMode
  ) => void;
  onUpdateSegmentPatch: (
    dayId: string,
    segKey: string,
    patch: Partial<RouteSegment>
  ) => void;
  onRefreshAllRealRoutes: () => void;
  refreshingRoutes: boolean;
  hasAmapKey: boolean;
  onToggleHotelCircle: (placeId: string, km: number) => void;
  onSetHotelAsDayEndpoint: (
    dayId: string,
    hotelId: string,
    position: 'start' | 'end'
  ) => void;
  onUpdateTravelersCount: (count: number) => void;
  config: AmapConfig;
  onOpenFlightManager: () => void;
  onOpenAiPlanner: (dayId?: string) => void;
}

export const ItineraryWorkbench: React.FC<ItineraryWorkbenchProps> = ({
  trip,
  focusedDayId,
  onChangeFocusedDay,
  onSelectPlace,
  onEditPlace,
  onAddDay,
  onDeleteDay,
  onUpdateDayMeta,
  onDropItemToDay,
  onMoveStopOrder,
  onRemoveStop,
  onUpdateStopTimeSlot,
  onChangeSegmentMode,
  onUpdateSegmentPatch,
  onRefreshAllRealRoutes,
  refreshingRoutes,
  hasAmapKey,
  onToggleHotelCircle,
  onSetHotelAsDayEndpoint,
  onUpdateTravelersCount,
  config,
  onOpenFlightManager,
  onOpenAiPlanner,
}) => {
  const [activeTab, setActiveTab] = useState<'days' | 'hotels' | 'budget'>('days');
  const [expandedSegKey, setExpandedSegKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [segFlightLookingKey, setSegFlightLookingKey] = useState<string | null>(null);

  const placeById = useMemo(
    () => Object.fromEntries(trip.places.map((p) => [p.id, p])),
    [trip.places]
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

  // Hotel location evaluation against confirmed spots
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

  // Budget calculation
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
        // Taxi is shared by car; train/flight/transit is per person
        const legTotal =
          seg.mode === 'taxi' ? seg.cost : seg.cost * n;
        dayTrans += legTotal;
      }
      if (dayTrans > 0) {
        transportGroupTotal += dayTrans;
        transportLines.push({
          label: `Day ${d.dayNumber} 交通合计`,
          amount: dayTrans,
        });
      }
    });

    // Unique non-hotel places visited across days for ticket/food cost
    const visitedPlaceIds = new Set<string>();
    trip.days.forEach((d) =>
      d.stops.forEach((s) => visitedPlaceIds.add(s.placeId))
    );
    let ticketFoodTotal = 0;
    const ticketLines: Array<{ label: string; amount: number }> = [];
    visitedPlaceIds.forEach((pid) => {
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
  }, [trip, placeById]);

  const visibleDays =
    focusedDayId === 'all'
      ? trip.days
      : trip.days.filter((d) => d.id === focusedDayId);

  const handleStopDragStart = (
    e: React.DragEvent,
    dayId: string,
    stopId: string
  ) => {
    e.dataTransfer.setData(
      'application/tripmap-dnd',
      JSON.stringify({ type: 'day_stop', fromDayId: dayId, stopId })
    );
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnTarget = (
    e: React.DragEvent,
    targetDayId: string,
    targetIndex: number
  ) => {
    e.preventDefault();
    setDragOverKey(null);
    const raw = e.dataTransfer.getData('application/tripmap-dnd');
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      onDropItemToDay(parsed, targetDayId, targetIndex);
    } catch {
      // ignore invalid dnd data
    }
  };

  return (
    <Glass
      intensity="strong"
      className="w-[348px] lg:w-[392px] shrink-0 rounded-2xl flex flex-col h-full overflow-hidden"
    >
      {/* Top Workbench View Tabs */}
      <div className="grid grid-cols-3 gap-1 p-2 bg-white/35 border-b border-white/60 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('days')}
          className={`py-2 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'days'
              ? 'bg-slate-900/92 text-white shadow-xs'
              : 'text-slate-700 hover:bg-white/65'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          每日排程
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('hotels')}
          className={`py-2 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'hotels'
              ? 'bg-violet-600/95 text-white shadow-xs'
              : 'text-slate-700 hover:bg-white/65'
          }`}
        >
          <BedDouble className="w-3.5 h-3.5" />
          住宿对比 ({hotels.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('budget')}
          className={`py-2 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeTab === 'budget'
              ? 'bg-emerald-600/95 text-white shadow-xs'
              : 'text-slate-700 hover:bg-white/65'
          }`}
        >
          <Wallet className="w-3.5 h-3.5" />
          开销 ¥{budgetSummary.perPerson}/人
        </button>
      </div>

      {/* TAB 1: DAILY SCHEDULE & AUTO-CONNECTED ROUTES */}
      {activeTab === 'days' && (
        <>
          {/* Day Filter Bar */}
          <div className="px-2.5 py-2 bg-white/25 border-b border-white/60 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
            <button
              type="button"
              onClick={() => onChangeFocusedDay('all')}
              className={`px-2 py-1 rounded-lg text-[11px] font-bold shrink-0 transition cursor-pointer ${
                focusedDayId === 'all'
                  ? 'bg-slate-900/90 text-white shadow-2xs'
                  : 'bg-white/65 border border-white/80 text-slate-700 hover:bg-white/90'
              }`}
            >
              全部
            </button>

            {trip.days.map((d) => {
              const active = focusedDayId === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onChangeFocusedDay(d.id)}
                  className="px-2 py-1 rounded-lg text-[11px] font-bold shrink-0 transition cursor-pointer border"
                  style={{
                    backgroundColor: active ? d.color : 'rgba(255,255,255,0.72)',
                    color: active ? '#fff' : d.color,
                    borderColor: d.color,
                  }}
                >
                  Day {d.dayNumber}
                </button>
              );
            })}

            <button
              type="button"
              onClick={onAddDay}
              title="增加一天"
              className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white/65 hover:bg-white/90 border border-white/80 text-slate-700 shrink-0 inline-flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> 加一天
            </button>

            {hasAmapKey && (
              <button
                type="button"
                onClick={onRefreshAllRealRoutes}
                disabled={refreshingRoutes}
                title="使用高德 API 刷新全部真实路线耗时"
                className="p-1.5 rounded-lg text-orange-600 hover:bg-orange-500/10 shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshingRoutes ? 'animate-spin' : ''}`}
                />
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onOpenAiPlanner(
                  focusedDayId !== 'all' ? focusedDayId : trip.days[0]?.id
                )
              }
              title="使用 AI 补全游玩时段、停留时长与交通方式，并支持建议增删景点"
              className="ml-auto px-2 py-1 rounded-lg text-[11px] font-bold bg-gradient-to-r from-violet-600 to-indigo-600 hover:opacity-95 text-white shrink-0 inline-flex items-center gap-1 shadow-2xs cursor-pointer"
            >
              <Sparkles className="w-3 h-3" /> AI 规划
            </button>
          </div>

          {/* Departure City & Round-trip Big Transport Quick Banner */}
          <div className="px-3 pt-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenFlightManager}
              className="w-full text-left bg-gradient-to-r from-sky-50/80 to-indigo-50/80 hover:from-sky-100/85 hover:to-indigo-100/85 border border-sky-200/80 rounded-xl px-3 py-2 transition flex items-center justify-between gap-2 cursor-pointer shadow-2xs"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-[11px] font-extrabold text-sky-950 flex items-center gap-1.5">
                  {isTrainTransport(
                    trip.outboundFlight || trip.returnFlight
                  ) ? (
                    <TrainFront className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                  ) : (
                    <PlaneTakeoff className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                  )}
                  <span className="truncate">
                    {trip.departureCity || '上海'}出发 · 往返大交通
                  </span>
                </div>
                <div className="text-[10px] text-sky-800/85 truncate">
                  {trip.outboundFlight || trip.returnFlight ? (
                    <>
                      {trip.outboundFlight
                        ? `${getTransportEmoji(trip.outboundFlight)} 去 ${
                            trip.outboundFlight.flightNo ||
                            getTransportTypeLabel(trip.outboundFlight)
                          } ${trip.outboundFlight.depTime || '--:--'}→${
                            trip.outboundFlight.arrTime || '--:--'
                          }${
                            trip.outboundFlight.arriveDayDiff
                              ? `(+${trip.outboundFlight.arriveDayDiff}天)`
                              : ''
                          }`
                        : '去程待填'}
                      {' ｜ '}
                      {trip.returnFlight
                        ? `${getTransportEmoji(trip.returnFlight)} 返 ${
                            trip.returnFlight.flightNo ||
                            getTransportTypeLabel(trip.returnFlight)
                          } ${trip.returnFlight.depTime || '--:--'}→${
                            trip.returnFlight.arrTime || '--:--'
                          }${
                            trip.returnFlight.arriveDayDiff
                              ? `(+${trip.returnFlight.arriveDayDiff}天)`
                              : ''
                          }`
                        : '返程待填'}
                    </>
                  ) : (
                    '点此填航班号/火车车次或粘贴短信，一键识别时刻并同步站点'
                  )}
                </div>
              </div>
              <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-white text-sky-700 border border-sky-200 shrink-0">
                {trip.outboundFlight || trip.returnFlight ? '管理' : '填大交通'}
              </span>
            </button>
          </div>

          {/* Days Scrollable Container */}
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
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

              // Workload stats
              let visitMins = 0;
              day.stops.forEach((st) => {
                const p = placeById[st.placeId];
                visitMins += getStopMinutes(st, p);
              });
              let transitMins = 0;
              for (let i = 0; i < day.stops.length - 1; i++) {
                const seg = day.segments[`${day.stops[i].id}__${day.stops[i + 1].id}`];
                if (seg) transitMins += seg.durationMinutes || 0;
              }

              const workload = assessDayWorkload(
                visitMins,
                transitMins,
                day.stops.length
              );

              const startCandidateHotel = prevHotel || tonightHotel;
              const firstStopPlaceId = day.stops[0]?.placeId;
              const lastStopPlaceId = day.stops[day.stops.length - 1]?.placeId;

              return (
                <div
                  key={day.id}
                  className="bg-white/70 rounded-2xl border border-white/85 shadow-sm overflow-hidden"
                >
                  {/* Day Header */}
                  <div
                    className="px-3.5 py-2.5 text-white flex items-center justify-between gap-2"
                    style={{ backgroundColor: day.color }}
                  >
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span className="font-extrabold text-sm shrink-0 bg-black/20 px-2 py-0.5 rounded-lg">
                        Day {day.dayNumber}
                      </span>
                      <input
                        type="text"
                        value={day.title}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { title: e.target.value })
                        }
                        placeholder="点击输入当日主题..."
                        className="bg-transparent text-white placeholder:text-white/70 text-xs font-bold border-b border-transparent focus:border-white/60 focus:outline-none w-full truncate"
                      />
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenAiPlanner(day.id)}
                        title={`AI 规划 Day ${day.dayNumber} 的空白时段与交通`}
                        className="px-2 py-0.5 rounded-md bg-white/20 hover:bg-white/30 text-white text-[10px] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" /> AI 排今日
                      </button>
                      <input
                        type="date"
                        value={day.date}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { date: e.target.value })
                        }
                        className="bg-black/15 text-white text-[10px] px-1.5 py-0.5 rounded border-0 focus:outline-none w-[102px]"
                      />
                      {trip.days.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteDay(day.id)}
                          title="删除这一天"
                          className="p-1 rounded hover:bg-black/20 text-white/85 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Anti-Burnout Workload Meter */}
                  <div className={`px-3.5 py-2 border-b text-xs ${workload.bgClass}`}>
                    <div className="flex items-center justify-between">
                      <span className={`font-bold ${workload.textClass}`}>
                        {workload.emoji} {workload.badge}
                      </span>
                      <span className="text-[11px] text-slate-600 font-medium">
                        玩 {formatDuration(visitMins)} + 路途 {formatDuration(transitMins)}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-white/80 rounded-full overflow-hidden my-1.5">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${workload.percent}%`,
                          backgroundColor: workload.barColor,
                        }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-600">{workload.advice}</p>
                  </div>

                  {/* Accommodation & Hotel-Switch / Luggage Bar */}
                  <div className="px-3.5 py-2.5 bg-violet-50/55 border-b border-slate-100 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-violet-900 flex items-center gap-1 shrink-0">
                        <BedDouble className="w-3.5 h-3.5 text-violet-600" /> 当晚住:
                      </span>
                      <select
                        value={day.stayHotelId || ''}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, {
                            stayHotelId: e.target.value || null,
                          })
                        }
                        className="flex-1 text-xs bg-white border border-violet-200 rounded-lg px-2 py-1 text-slate-800 font-medium truncate"
                      >
                        <option value="">-- 暂未定 / 返程不住宿 --</option>
                        {hotels.map((h) => (
                          <option key={h.id} value={h.id}>
                            🏨 {h.name} {h.cost ? `(¥${h.cost}/晚)` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Multi-night or Switch badge + 1-click Start/End buttons */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isSameMultiNight && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
                          ✨ 与前一晚连住（免搬行李）
                        </span>
                      )}
                      {isSwitchingHotel && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900">
                          🔄 今日换酒店：{prevHotel?.name.slice(0, 6)} →{' '}
                          {tonightHotel?.name.slice(0, 6)}
                        </span>
                      )}

                      {startCandidateHotel &&
                        firstStopPlaceId !== startCandidateHotel.id && (
                          <button
                            type="button"
                            onClick={() =>
                              onSetHotelAsDayEndpoint(
                                day.id,
                                startCandidateHotel.id,
                                'start'
                              )
                            }
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-violet-200 text-violet-700 hover:bg-violet-100 inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <Sun className="w-3 h-3" /> 设酒店为起点
                          </button>
                        )}

                      {tonightHotel && lastStopPlaceId !== tonightHotel.id && (
                        <button
                          type="button"
                          onClick={() =>
                            onSetHotelAsDayEndpoint(day.id, tonightHotel.id, 'end')
                          }
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-violet-200 text-violet-700 hover:bg-violet-100 inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <Moon className="w-3 h-3" /> 设酒店为终点
                        </button>
                      )}
                    </div>

                    {/* Luggage Memo */}
                    <div className="flex items-center gap-1.5">
                      <Luggage className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <input
                        type="text"
                        value={day.luggageNote}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { luggageNote: e.target.value })
                        }
                        placeholder="行李寄存/退房备注（如：退房存前台，返程顺路取）"
                        className="w-full text-[11px] bg-white/85 border border-slate-200 rounded-md px-2 py-1 text-slate-700"
                      />
                    </div>
                  </div>

                  {/* Stops & Connected Segments List */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverKey(`${day.id}__end`);
                    }}
                    onDragLeave={() => setDragOverKey(null)}
                    onDrop={(e) => handleDropOnTarget(e, day.id, day.stops.length)}
                    className="p-3 space-y-1 min-h-[84px]"
                  >
                    {day.stops.length === 0 ? (
                      <div
                        className={`border-2 border-dashed rounded-xl p-5 text-center text-xs transition ${
                          dragOverKey === `${day.id}__end`
                            ? 'border-orange-400 bg-orange-50 text-orange-700'
                            : 'border-slate-200 text-slate-400'
                        }`}
                      >
                        把左侧「候选池」的地点拖到这里，或点击地图标点加入 Day{' '}
                        {day.dayNumber}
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
                        const isSegExpanded = expandedSegKey === `${day.id}_${segKey}`;
                        const dropHighlight = dragOverKey === `${day.id}__${idx}`;

                        return (
                          <React.Fragment key={stop.id}>
                            {/* Stop Card */}
                            <div
                              draggable
                              onDragStart={(e) =>
                                handleStopDragStart(e, day.id, stop.id)
                              }
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setDragOverKey(`${day.id}__${idx}`);
                              }}
                              onDrop={(e) => {
                                e.stopPropagation();
                                handleDropOnTarget(e, day.id, idx);
                              }}
                              onClick={() => onSelectPlace(place.id)}
                              className={`group rounded-xl border p-2.5 bg-white/82 hover:bg-white transition cursor-pointer shadow-2xs ${
                                dropHighlight
                                  ? 'border-t-4 border-t-orange-500 border-white/80'
                                  : 'border-white/90'
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                                  <span
                                    className="w-5 h-5 rounded-full text-white text-[11px] font-extrabold flex items-center justify-center shadow-2xs"
                                    style={{ backgroundColor: day.color }}
                                  >
                                    {idx + 1}
                                  </span>
                                  <GripVertical className="w-3.5 h-3.5 text-slate-300 cursor-grab" />
                                </div>

                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={stop.timeSlot || ''}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={(e) =>
                                        onUpdateStopTimeSlot(
                                          day.id,
                                          stop.id,
                                          e.target.value
                                        )
                                      }
                                      placeholder="时段"
                                      className="w-24 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-transparent focus:border-slate-300 focus:bg-white focus:outline-none shrink-0"
                                    />
                                    <span className="text-xs font-bold text-slate-900 truncate">
                                      {meta.emoji} {place.name}
                                    </span>
                                    {stop.aiPlanned && (
                                      <span
                                        title="由 AI 规划补全，手动修改或重新规划时可调整"
                                        className="text-[9px] px-1 py-0.2 rounded bg-violet-100 text-violet-700 font-bold shrink-0"
                                      >
                                        AI
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500">
                                    {getStopMinutes(stop, place) > 0 && (
                                      <span>
                                        ⏱️ 玩 {formatDuration(getStopMinutes(stop, place))}
                                      </span>
                                    )}
                                    {place.cost > 0 && (
                                      <span>
                                        💰 ¥{place.cost}
                                        {place.category === 'hotel' ? '/晚' : ''}
                                      </span>
                                    )}
                                    {place.bookingRequired && (
                                      <span className="text-red-600 font-semibold">
                                        ⚠️ {place.bookingNote || '需提前预约'}
                                      </span>
                                    )}
                                  </div>

                                  {stop.stopMemo && (
                                    <p className="text-[11px] text-violet-800 bg-violet-50/70 px-2 py-0.5 rounded mt-1">
                                      🤖 {stop.stopMemo}
                                    </p>
                                  )}

                                  {place.notes && (
                                    <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">
                                      💡 {place.notes}
                                    </p>
                                  )}
                                </div>

                                {/* Reorder & Edit & Delete Controls */}
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100 shrink-0"
                                >
                                  <button
                                    type="button"
                                    disabled={idx === 0}
                                    onClick={() => onMoveStopOrder(day.id, idx, -1)}
                                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                                    title="上移"
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={idx === day.stops.length - 1}
                                    onClick={() => onMoveStopOrder(day.id, idx, 1)}
                                    className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-25 cursor-pointer"
                                    title="下移"
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onEditPlace(place)}
                                    className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                                    title="编辑攻略卡片"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onRemoveStop(day.id, stop.id)}
                                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                    title="从当天移除（保留在候选池）"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>

                            {/* Connected Transport Segment Bar */}
                            {nextStop && seg && (
                              <div className="pl-4 py-1">
                                <div
                                  className="border-l-2 border-dashed pl-3 py-1.5 space-y-1.5"
                                  style={{ borderColor: day.color }}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1">
                                    {/* Transport Mode Selector Pills */}
                                    <div className="flex items-center gap-1">
                                      {(
                                        [
                                          'taxi',
                                          'transit',
                                          'walk',
                                          'train',
                                          'flight',
                                        ] as TransportMode[]
                                      ).map((m) => {
                                        const tm = TRANSPORT_META[m];
                                        const active = seg.mode === m;
                                        return (
                                          <button
                                            key={m}
                                            type="button"
                                            onClick={() =>
                                              onChangeSegmentMode(
                                                day.id,
                                                segKey,
                                                stop.placeId,
                                                nextStop.placeId,
                                                m
                                              )
                                            }
                                            title={tm.label}
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                                              active
                                                ? 'bg-slate-800 text-white'
                                                : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                                            }`}
                                          >
                                            {tm.emoji}
                                            {active ? ` ${tm.short}` : ''}
                                          </button>
                                        );
                                      })}
                                    </div>

                                    {/* Distance + Duration + Expand Toggle */}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedSegKey(
                                          isSegExpanded
                                            ? null
                                            : `${day.id}_${segKey}`
                                        )
                                      }
                                      className="text-[11px] font-semibold text-slate-700 hover:text-orange-600 inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <span>{formatDistance(seg.distanceMeters)}</span>
                                      <span>·</span>
                                      <span>{formatDuration(seg.durationMinutes)}</span>
                                      {seg.cost > 0 && (
                                        <span className="text-emerald-700">
                                          · ¥{seg.cost}
                                        </span>
                                      )}
                                      {isSegExpanded ? (
                                        <ChevronUp className="w-3 h-3" />
                                      ) : (
                                        <ChevronDown className="w-3 h-3" />
                                      )}
                                    </button>
                                  </div>

                                  {(seg.transportNote || seg.autoSummary) && (
                                    <div className="text-[10px] text-slate-500 truncate">
                                      {seg.transportNote
                                        ? `📝 ${seg.transportNote}`
                                        : seg.autoSummary}
                                    </div>
                                  )}

                                  {/* Expanded Segment Editor: Duration Override, Cost, Flight/Train Note */}
                                  {isSegExpanded && (
                                    <div className="bg-slate-100/80 rounded-xl p-2.5 space-y-2 border border-slate-200 text-xs">
                                      <div className="grid grid-cols-2 gap-2">
                                        <div>
                                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                                            预计耗时 (分钟)
                                          </label>
                                          <input
                                            type="number"
                                            min={1}
                                            value={seg.durationMinutes}
                                            onChange={(e) =>
                                              onUpdateSegmentPatch(day.id, segKey, {
                                                durationMinutes: Math.max(
                                                  1,
                                                  Number(e.target.value) || 1
                                                ),
                                                customDuration: true,
                                              })
                                            }
                                            className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                                          />
                                        </div>
                                        <div>
                                          <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                                            {seg.mode === 'taxi'
                                              ? '整车打车费 (¥)'
                                              : '单人票价 (¥/人)'}
                                          </label>
                                          <input
                                            type="number"
                                            min={0}
                                            value={seg.cost || ''}
                                            placeholder="0"
                                            onChange={(e) =>
                                              onUpdateSegmentPatch(day.id, segKey, {
                                                cost: Math.max(
                                                  0,
                                                  Number(e.target.value) || 0
                                                ),
                                              })
                                            }
                                            className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                                          />
                                        </div>
                                      </div>
                                      <div>
                                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">
                                          车次 / 航班号 / 换乘备注
                                        </label>
                                        <div className="flex gap-1.5">
                                          <input
                                            type="text"
                                            value={seg.transportNote}
                                            onChange={(e) =>
                                              onUpdateSegmentPatch(day.id, segKey, {
                                                transportNote: e.target.value,
                                              })
                                            }
                                            placeholder="如：MU5655 / G1654 / 地铁2号线转1号线"
                                            className="flex-1 px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                                          />
                                          {(seg.mode === 'flight' || seg.mode === 'train') && (
                                            <button
                                              type="button"
                                              disabled={
                                                segFlightLookingKey === `${day.id}_${segKey}` ||
                                                !seg.transportNote.trim()
                                              }
                                              onClick={async () => {
                                                const lk = `${day.id}_${segKey}`;
                                                setSegFlightLookingKey(lk);
                                                try {
                                                  const p2 = placeById[nextStop.placeId];
                                                  const depCtx =
                                                    place.district ||
                                                    trip.departureCity ||
                                                    trip.city;
                                                  const arrCtx =
                                                    p2?.district || trip.city;
                                                  const outcome =
                                                    seg.mode === 'train'
                                                      ? await lookupTrainSchedule(
                                                          seg.transportNote,
                                                          day.date || trip.startDate,
                                                          depCtx,
                                                          arrCtx,
                                                          config
                                                        )
                                                      : await lookupFlightSchedule(
                                                          seg.transportNote,
                                                          day.date || trip.startDate,
                                                          depCtx,
                                                          arrCtx,
                                                          config
                                                        );
                                                  if (outcome) {
                                                    const f = outcome.flight;
                                                    const daySuffix =
                                                      f.arriveDayDiff &&
                                                      f.arriveDayDiff > 0
                                                        ? `(+${f.arriveDayDiff}天)`
                                                        : '';
                                                    const timeStr =
                                                      f.depTime && f.arrTime
                                                        ? `${f.depTime}-${f.arrTime}${daySuffix}`
                                                        : '';
                                                    const formatted =
                                                      seg.mode === 'train'
                                                        ? `${f.flightNo} ${f.airline} ${timeStr} ${f.depAirport}→${f.arrAirport}${
                                                            f.seatInfo
                                                              ? ` (${f.seatInfo})`
                                                              : ''
                                                          }`.trim()
                                                        : `${f.flightNo} ${f.airline} ${timeStr} ${f.depAirport}${f.depTerminal || ''}→${f.arrAirport}${f.arrTerminal || ''}`.trim();
                                                    onUpdateSegmentPatch(day.id, segKey, {
                                                      transportNote: formatted,
                                                      durationMinutes:
                                                        f.durationMinutes || seg.durationMinutes,
                                                      customDuration: true,
                                                      cost: f.cost ?? seg.cost,
                                                    });
                                                  }
                                                } finally {
                                                  setSegFlightLookingKey(null);
                                                }
                                              }}
                                              className={`px-2 py-1 rounded-md disabled:opacity-40 text-white text-[10px] font-bold shrink-0 inline-flex items-center gap-0.5 cursor-pointer ${
                                                seg.mode === 'train'
                                                  ? 'bg-violet-600 hover:bg-violet-700'
                                                  : 'bg-sky-600 hover:bg-sky-700'
                                              }`}
                                              title={
                                                seg.mode === 'train'
                                                  ? '按火车车次或粘贴 12306 短信自动识别发到时间与耗时'
                                                  : '按航班号或粘贴文本自动识别起降时间与飞行时长'
                                              }
                                            >
                                              <Search className="w-3 h-3" />
                                              {segFlightLookingKey === `${day.id}_${segKey}`
                                                ? '识别中'
                                                : '识时刻'}
                                            </button>
                                          )}
                                        </div>
                                      </div>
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

                  {/* Day Footer Memo */}
                  <div className="px-3.5 py-2 bg-white/45 border-t border-white/70">
                    <input
                      type="text"
                      value={day.dayNote}
                      onChange={(e) =>
                        onUpdateDayMeta(day.id, { dayNote: e.target.value })
                      }
                      placeholder="📝 补充今日备忘（如：穿红色衣服出片、提前买返程零食）..."
                      className="w-full text-[11px] bg-transparent text-slate-600 focus:outline-none"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* TAB 2: CANDIDATE HOTELS COMPARISON & MULTI-NIGHT ASSIGNMENT */}
      {activeTab === 'hotels' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          <div className="bg-violet-50 border border-violet-200 rounded-xl p-3 text-xs text-violet-900 space-y-1">
            <div className="font-bold">🏨 多家备选酒店位置同屏PK</div>
            <p className="text-[11px] text-violet-800/90 leading-relaxed">
              开启 <strong>1km / 3km / 5km 距离参考圈</strong>，系统还会自动测算每家酒店到全部「⭐必去景点」的平均直线距离，选定后直接勾选住哪几晚！
            </p>
          </div>

          {hotels.length === 0 ? (
            <div className="bg-white/65 rounded-2xl border border-white/80 p-6 text-center text-xs text-slate-600">
              还没有添加候选酒店。请在顶部搜索框搜索心仪的酒店/民宿，把多家候选都加进来对比位置吧！
            </div>
          ) : (
            hotels.map((h) => {
              const m = hotelMetrics[h.id];
              const assignedDays = trip.days.filter((d) => d.stayHotelId === h.id);

              return (
                <div
                  key={h.id}
                  onClick={() => onSelectPlace(h.id)}
                  className={`bg-white/75 rounded-2xl border p-3.5 space-y-2.5 transition cursor-pointer shadow-2xs ${
                    assignedDays.length > 0
                      ? 'border-violet-400/80 ring-1 ring-violet-300/40'
                      : 'border-white/85 hover:bg-white/90'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                            assignedDays.length > 0
                              ? 'bg-violet-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {assignedDays.length > 0
                            ? `已定连住 ${assignedDays.length} 晚`
                            : '🤔 备选对比'}
                        </span>
                        {m?.isBest && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                            🏆 距景点最近
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-bold text-slate-900 mt-1">
                        {h.name}
                      </h4>
                      {h.address && (
                        <p className="text-[11px] text-slate-500">{h.address}</p>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-sm font-extrabold text-violet-700">
                        {h.cost ? `¥${h.cost}` : '待填价'}
                      </div>
                      <div className="text-[10px] text-slate-400">每晚</div>
                    </div>
                  </div>

                  {/* Smart Distance Metrics */}
                  {coreSpots.length > 0 && m && (
                    <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-xl p-2 text-[11px]">
                      <div>
                        <span className="text-slate-500">距必去点平均：</span>
                        <span className="font-bold text-slate-800">
                          {formatDistance(m.avgMeters)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">3km内必去点：</span>
                        <span className="font-bold text-emerald-700">
                          {m.within3km}/{coreSpots.length} 个
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Map Radius Ring Toggles */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-2 pt-1"
                  >
                    <span className="text-[11px] font-semibold text-slate-600">
                      🎯 地图参考圈:
                    </span>
                    <div className="flex gap-1.5">
                      {[1, 3, 5].map((km) => {
                        const active = (h.radiusCircles || []).includes(km);
                        return (
                          <button
                            key={km}
                            type="button"
                            onClick={() => onToggleHotelCircle(h.id, km)}
                            className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                              active
                                ? 'bg-violet-600 text-white border-violet-600'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-violet-50'
                            }`}
                          >
                            {km}km
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Assign Nights (Multi-night Checkboxes) */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-2 border-t border-slate-100 space-y-1.5"
                  >
                    <div className="text-[11px] font-semibold text-slate-700">
                      勾选入住晚数（可连住或换酒店）：
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {trip.days.map((d) => {
                        const checked = d.stayHotelId === h.id;
                        return (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() =>
                              onUpdateDayMeta(d.id, {
                                stayHotelId: checked ? null : h.id,
                              })
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                              checked
                                ? 'bg-violet-600 text-white border-violet-600'
                                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            Day {d.dayNumber} 晚 {checked ? '✓' : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {h.notes && (
                    <p className="text-[11px] text-slate-500 bg-amber-50/50 p-2 rounded-lg">
                      💡 {h.notes}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: FIXED EXPENSE / BUDGET TRACKER */}
      {activeTab === 'budget' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {/* Summary Hero Card */}
          <div className="bg-gradient-to-br from-emerald-600 to-teal-700 text-white rounded-2xl p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-emerald-100 font-medium">
                顺手记账 · 行程预估总开销
              </span>
              <div className="flex items-center gap-1.5 bg-white/15 px-2.5 py-1 rounded-lg text-xs">
                <Users className="w-3.5 h-3.5" />
                <span>同行</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={trip.travelersCount}
                  onChange={(e) =>
                    onUpdateTravelersCount(Math.max(1, Number(e.target.value) || 1))
                  }
                  className="w-10 text-center font-bold bg-white/20 rounded px-1 focus:outline-none"
                />
                <span>人</span>
              </div>
            </div>

            <div className="flex items-baseline justify-between">
              <div>
                <div className="text-2xl font-extrabold">
                  ¥{budgetSummary.perPerson.toLocaleString()}
                  <span className="text-xs font-normal text-emerald-100 ml-1">
                    / 人均
                  </span>
                </div>
                <div className="text-xs text-emerald-100 mt-0.5">
                  团队总计：¥{budgetSummary.grandTotal.toLocaleString()}
                </div>
              </div>
            </div>
          </div>

          {/* Breakdown Sections */}
          <div className="bg-white/72 rounded-2xl border border-white/85 p-3.5 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>🏨 住宿开销（按晚累计）</span>
              <span className="text-violet-700">¥{budgetSummary.hotelTotal}</span>
            </div>
            {budgetSummary.hotelLines.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                暂未指定每晚入住酒店或未填写每晚房价
              </p>
            ) : (
              budgetSummary.hotelLines.map((l, i) => (
                <div
                  key={i}
                  className="flex justify-between text-xs text-slate-600 pt-1 border-t border-slate-900/6"
                >
                  <span className="truncate pr-2">{l.label}</span>
                  <span className="font-semibold shrink-0">¥{l.amount}</span>
                </div>
              ))
            )}
          </div>

          <div className="bg-white/72 rounded-2xl border border-white/85 p-3.5 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>🚕 交通连线开销（打车按车 / 票务按人）</span>
              <span className="text-blue-700">
                ¥{budgetSummary.transportGroupTotal}
              </span>
            </div>
            {budgetSummary.transportLines.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                点击每日路线连线上的耗时可展开填写机票/高铁/打车费
              </p>
            ) : (
              budgetSummary.transportLines.map((l, i) => (
                <div
                  key={i}
                  className="flex justify-between text-xs text-slate-600 pt-1 border-t border-slate-900/6"
                >
                  <span>{l.label}</span>
                  <span className="font-semibold">¥{l.amount}</span>
                </div>
              ))
            )}
          </div>

          <div className="bg-white/72 rounded-2xl border border-white/85 p-3.5 space-y-2 shadow-2xs">
            <div className="flex items-center justify-between text-xs font-bold text-slate-800">
              <span>🎫 门票与美食预算（按已排站点汇总）</span>
              <span className="text-orange-700">
                ¥{budgetSummary.ticketFoodTotal}
              </span>
            </div>
            {budgetSummary.ticketLines.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                在地点详情卡片填写门票或人均餐饮后自动汇总
              </p>
            ) : (
              budgetSummary.ticketLines.map((l, i) => (
                <div
                  key={i}
                  className="flex justify-between text-xs text-slate-600 pt-1 border-t border-slate-900/6"
                >
                  <span className="truncate pr-2">{l.label}</span>
                  <span className="font-semibold shrink-0">¥{l.amount}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </Glass>
  );
};
