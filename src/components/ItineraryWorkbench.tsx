import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Award,
  Banknote,
  BedDouble,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  GripVertical,
  Lightbulb,
  Luggage,
  Moon,
  PanelLeftClose,
  Pencil,
  PlaneTakeoff,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  StickyNote,
  Sun,
  TrainFront,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  CategoryIcon,
  FlightIcon,
  HotelIcon,
  TransportIcon,
  BulletTrainIcon,
} from '@/components/icons/TripIcons';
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
  type TripExpense,
  type TripPlan,
} from '../types/trip';
import { promotionIndex } from '../utils/routePreview';
import {
  calcBudgetEstimate,
  calcExpenseCategoryStats,
  formatMoney,
  type ExpensePrefill,
} from '../utils/expense';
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
    patch: Partial<Pick<TripDay, 'title' | 'date' | 'stayHotelId' | 'luggageNote' | 'dayNote' | 'stops' | 'alternativeIds'>>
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
  onInsert: (place: PlaceItem, day: TripDay) => void;
  onOptimize: (day: TripDay) => void;
  onOpenAiPlanner: (dayId?: string) => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onOpenEditExpense?: (expense: TripExpense) => void;
  onOpenCostsTab?: () => void;
  onCollapse?: () => void;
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
  onInsert,
  onOptimize,
  onOpenAiPlanner,
  onOpenAddExpense,
  onOpenCostsTab,
  onCollapse,
}) => {
  const [activeTab, setActiveTab] = useState<'days' | 'hotels'>('days');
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

  // Actual recorded expenses & budget estimate for bottom summary bar
  const actualExpenseTotal = useMemo(
    () => calcExpenseCategoryStats(trip.expenses || []).total,
    [trip.expenses]
  );
  const budgetEstimate = useMemo(
    () => calcBudgetEstimate(trip, placeById),
    [trip, placeById]
  );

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
      intensity="default"
      className="w-[348px] lg:w-[392px] shrink-0 rounded-2xl flex flex-col h-full overflow-hidden"
    >
      {/* Top Workbench Segmented Control */}
      <div className="p-2 bg-white/15 border-b border-slate-900/[0.06] shrink-0 flex items-center gap-1.5">
        <div className="flex-1 grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/35 border border-white/60 shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)]">
          <button
            type="button"
            onClick={() => setActiveTab('days')}
            className={`py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              activeTab === 'days'
                ? 'glass-btn-active'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/45'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            每日排程
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('hotels')}
            className={`py-1.5 px-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              activeTab === 'hotels'
                ? 'glass-btn-active'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/45'
            }`}
          >
            <BedDouble className="w-3.5 h-3.5" />
            住宿选址 ({hotels.length})
          </button>
        </div>

        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            title="收起排程面板"
            aria-label="收起排程面板"
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white/60 transition cursor-pointer shrink-0"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* TAB 1: DAILY SCHEDULE & AUTO-CONNECTED ROUTES */}
      {activeTab === 'days' && (
        <>
          {/* Day Filter Bar */}
          <div className="px-2 py-2 bg-white/10 border-b border-slate-900/[0.06] flex items-center gap-0.5 shrink-0">
            <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => onChangeFocusedDay('all')}
                className={`px-1.5 py-1 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer ${
                  focusedDayId === 'all' ? 'glass-btn-active' : 'glass-btn'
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
                    className={`px-1.5 py-1 rounded-full text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 cursor-pointer ${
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

            <button
              type="button"
              onClick={onAddDay}
              title="增加一天"
              className="px-1.5 py-1 rounded-full text-[11px] font-medium glass-btn shrink-0 inline-flex items-center gap-0.5 cursor-pointer"
            >
              <Plus className="w-3 h-3" /> 加一天
            </button>

            {hasAmapKey && (
              <button
                type="button"
                onClick={onRefreshAllRealRoutes}
                disabled={refreshingRoutes}
                title="使用高德 API 刷新全部真实路线耗时"
                className="p-1.5 rounded-full glass-btn text-slate-600 shrink-0 cursor-pointer"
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
              className="ml-auto px-1.5 py-1 rounded-full text-[11px] font-semibold glass-btn shrink-0 inline-flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3 h-3 text-[#4A6FA5]" /> AI 规划
            </button>
          </div>

          {/* Departure City & Round-trip Big Transport Quick Banner */}
          <div className="px-3 pt-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenFlightManager}
              className="w-full text-left glass-btn rounded-xl px-3 py-2 flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-[11px] font-semibold text-slate-800 flex items-center gap-1.5">
                  {isTrainTransport(
                    trip.outboundFlight || trip.returnFlight
                  ) ? (
                    <BulletTrainIcon className="w-3.5 h-3.5 text-[#4A6FA5] shrink-0" />
                  ) : (
                    <FlightIcon className="w-3.5 h-3.5 text-[#4A6FA5] shrink-0" />
                  )}
                  <span className="truncate">
                    {trip.departureCity || '上海'}出发 · 往返大交通
                  </span>
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {trip.outboundFlight || trip.returnFlight ? (
                    <>
                      {trip.outboundFlight
                        ? `去 ${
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
                      {' · '}
                      {trip.returnFlight
                        ? `返 ${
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
                    '填航班号 / 火车车次或粘贴短信，自动识别时刻与站点'
                  )}
                </div>
              </div>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-white/60 text-slate-600 border border-white/80 shrink-0">
                {trip.outboundFlight || trip.returnFlight ? '管理' : '设置'}
              </span>
            </button>
          </div>

          {/* Days Scrollable Container */}
          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {visibleDays.map((day) => {
              const promoteAt = promotionIndex(day, placeById);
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
                  className="bg-white/44 rounded-2xl border border-white/65 shadow-2xs overflow-hidden"
                >
                  {/* Editorial Translucent Day Header (fine color accent bar, no heavy color block) */}
                  <div className="px-3.5 py-2.5 bg-white/35 border-b border-slate-900/[0.06] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span
                        className="w-1 h-4 rounded-full shrink-0"
                        style={{ backgroundColor: day.color }}
                      />
                      <span className="font-bold text-xs text-slate-900 shrink-0 tracking-tight">
                        Day {day.dayNumber}
                      </span>
                      <input
                        type="text"
                        value={day.title}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { title: e.target.value })
                        }
                        placeholder="点击输入当日主题..."
                        className="bg-transparent text-slate-700 placeholder:text-slate-400 text-xs font-medium border-b border-transparent focus:border-slate-400 focus:outline-none w-full truncate"
                      />
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" className="rounded-md bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-900 cursor-pointer"
                        onClick={() => onOptimize(day)}>优化路线</button>
                      <button
                        type="button"
                        onClick={() => onOpenAiPlanner(day.id)}
                        title={`AI 规划 Day ${day.dayNumber} 的空白时段与交通`}
                        className="px-2 py-0.5 rounded-md bg-white/60 hover:bg-white/90 border border-slate-900/10 text-slate-700 text-[10px] font-semibold inline-flex items-center gap-0.5 cursor-pointer transition"
                      >
                        <Sparkles className="w-2.5 h-2.5 text-slate-600" /> AI 排今日
                      </button>
                      <input
                        type="date"
                        value={day.date}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { date: e.target.value })
                        }
                        className="bg-white/50 text-slate-600 text-[10px] px-1.5 py-0.5 rounded-md border border-slate-900/10 focus:outline-none w-[98px]"
                      />
                      {trip.days.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteDay(day.id)}
                          title="删除这一天"
                          className="p-1 rounded hover:bg-slate-900/[0.06] text-slate-400 hover:text-rose-600 cursor-pointer transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Quiet Anti-Burnout Workload Meter */}
                  <div className="px-3.5 py-2 bg-white/20 border-b border-slate-900/[0.06] text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[11px] text-slate-700 flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: workload.barColor }}
                        />
                        {workload.badge}
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium">
                        玩 {formatDuration(visitMins)} + 路途 {formatDuration(transitMins)}
                      </span>
                    </div>
                    <div className="w-full h-1 bg-slate-900/[0.07] rounded-full overflow-hidden my-1.5">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${workload.percent}%`,
                          backgroundColor: workload.barColor,
                        }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-500">{workload.advice}</p>
                  </div>

                  {/* Accommodation & Luggage Bar */}
                  <div className="px-3.5 py-2 bg-white/15 border-b border-slate-900/[0.06] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-600 flex items-center gap-1 shrink-0">
                        <BedDouble className="w-3.5 h-3.5 text-slate-500" /> 当晚住:
                      </span>
                      <select
                        value={day.stayHotelId || ''}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, {
                            stayHotelId: e.target.value || null,
                          })
                        }
                        className="flex-1 text-xs bg-white/60 border border-slate-900/10 rounded-lg px-2 py-1 text-slate-800 font-medium truncate"
                      >
                        <option value="">-- 暂未定 / 返程不住宿 --</option>
                        {hotels.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name} {h.cost ? `(¥${h.cost}/晚)` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Multi-night or Switch badge + 1-click Start/End buttons */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isSameMultiNight && (
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-white/60 border border-slate-900/10 text-slate-700">
                          与前一晚连住（免搬行李）
                        </span>
                      )}
                      {isSwitchingHotel && (
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-amber-900">
                          今日换酒店：{prevHotel?.name.slice(0, 6)} →{' '}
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
                            className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-white/55 border border-slate-900/10 text-slate-700 hover:bg-white/90 inline-flex items-center gap-0.5 cursor-pointer transition"
                          >
                            <Sun className="w-3 h-3 text-slate-500" /> 设酒店为起点
                          </button>
                        )}

                      {tonightHotel && lastStopPlaceId !== tonightHotel.id && (
                        <button
                          type="button"
                          onClick={() =>
                            onSetHotelAsDayEndpoint(day.id, tonightHotel.id, 'end')
                          }
                          className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-white/55 border border-slate-900/10 text-slate-700 hover:bg-white/90 inline-flex items-center gap-0.5 cursor-pointer transition"
                        >
                          <Moon className="w-3 h-3 text-slate-500" /> 设酒店为终点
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
                        className="w-full text-[11px] bg-white/50 border border-slate-900/10 rounded-md px-2 py-1 text-slate-700"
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
                        把右侧「候选地点池」的地点拖到这里，或点击地图标点加入 Day{' '}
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
                              className={`group rounded-xl border p-2.5 bg-white/55 hover:bg-white/80 transition cursor-pointer ${
                                dropHighlight
                                  ? 'border-t-4 border-t-slate-900 border-white/70'
                                  : 'border-white/70'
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
                                      className="w-24 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-white/55 text-slate-700 border border-slate-900/[0.08] focus:border-[#4A6FA5]/40 focus:bg-white/90 focus:outline-none shrink-0"
                                    />
                                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 truncate">
                                      <CategoryIcon
                                        category={place.category}
                                        className="w-3.5 h-3.5 text-[#4A6FA5] shrink-0"
                                      />
                                      <span className="truncate">{place.name}</span>
                                    </span>
                                    {stop.aiPlanned && (
                                      <span
                                        title="由 AI 规划补全，手动修改或重新规划时可调整"
                                        className="text-[9px] px-1.5 py-0.2 rounded-full bg-[#4A6FA5]/12 text-[#2E4D7B] font-semibold shrink-0"
                                      >
                                        AI
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2.5 mt-1 text-[11px] text-slate-500">
                                    <button type="button" aria-pressed={!!stop.locked}
                                      className="cursor-pointer text-slate-500 aria-pressed:text-blue-800"
                                      title="锁定这次到访的顺序，仅用于路线优化"
                                      onClick={e => {
                                        e.stopPropagation();
                                        onUpdateDayMeta(day.id, {
                                          stops: day.stops.map(s => s === stop ? { ...s, locked: !stop.locked } : s),
                                        });
                                      }}>{stop.locked ? '已锁定' : '锁定'}</button>
                                    {getStopMinutes(stop, place) > 0 && (
                                      <span className="inline-flex items-center gap-1">
                                        <Clock className="w-3 h-3 text-slate-400" />
                                        玩 {formatDuration(getStopMinutes(stop, place))}
                                      </span>
                                    )}
                                    {place.cost > 0 && (
                                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                                        <Banknote className="w-3 h-3 text-slate-400" />
                                        ¥{place.cost}
                                        {place.category === 'hotel' ? '/晚' : ''}
                                      </span>
                                    )}
                                    {place.bookingRequired && (
                                      <span className="text-rose-600 font-medium inline-flex items-center gap-0.5">
                                        <AlertCircle className="w-3 h-3" />
                                        {place.bookingNote || '需提前预约'}
                                      </span>
                                    )}
                                  </div>

                                  {stop.stopMemo && (
                                    <p className="text-[11px] text-[#35527C] bg-[#4A6FA5]/[0.08] border border-[#4A6FA5]/15 px-2 py-1 rounded-lg mt-1.5 flex items-start gap-1.5">
                                      <Sparkles className="w-3 h-3 text-[#4A6FA5] shrink-0 mt-0.5" />
                                      <span>{stop.stopMemo}</span>
                                    </p>
                                  )}

                                  {place.notes && (
                                    <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                                      <Lightbulb className="w-3 h-3 text-[#B8925A] shrink-0" />
                                      <span className="truncate">{place.notes}</span>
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

                            {/* Redesigned Frosted Transport Segment Connector */}
                            {nextStop && seg && (
                              <div className="pl-3.5 py-1.5">
                                <div
                                  className="border-l border-dashed pl-3 py-1 space-y-1.5"
                                  style={{ borderColor: `${day.color}70` }}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    {/* Glass Segmented Pill Rail for Transport Mode */}
                                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white/45 border border-white/70 shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)]">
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
                                            aria-label={tm.label}
                                            className={`inline-flex items-center justify-center gap-1 rounded-full transition-all duration-200 cursor-pointer ${
                                              active
                                                ? 'glass-btn-active px-2 py-0.5 text-[10px] font-semibold'
                                                : 'w-6 h-6 text-slate-400 hover:text-slate-700 hover:bg-white/65'
                                            }`}
                                          >
                                            <TransportIcon mode={m} className="w-3.5 h-3.5 shrink-0" />
                                            {active && <span>{tm.short}</span>}
                                          </button>
                                        );
                                      })}
                                    </div>

                                    {/* Distance + Duration + Expand Pill */}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedSegKey(
                                          isSegExpanded
                                            ? null
                                            : `${day.id}_${segKey}`
                                        )
                                      }
                                      className="text-[11px] font-medium text-slate-600 hover:text-[#2E4D7B] bg-white/40 hover:bg-white/75 border border-white/65 px-2 py-0.5 rounded-full inline-flex items-center gap-1 cursor-pointer transition tabular-nums"
                                    >
                                      <span>{formatDistance(seg.distanceMeters)}</span>
                                      <span className="text-slate-300">·</span>
                                      <span>{formatDuration(seg.durationMinutes)}</span>
                                      {seg.cost > 0 && (
                                        <span className="text-[#2E4D7B] font-semibold">
                                          · ¥{seg.cost}
                                        </span>
                                      )}
                                      {isSegExpanded ? (
                                        <ChevronUp className="w-3 h-3 text-slate-400" />
                                      ) : (
                                        <ChevronDown className="w-3 h-3 text-slate-400" />
                                      )}
                                    </button>
                                  </div>

                                  {(seg.transportNote || seg.autoSummary) && (
                                    <div className="text-[10px] text-slate-500 flex items-center gap-1 truncate">
                                      <StickyNote className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                      <span className="truncate">
                                        {seg.transportNote || seg.autoSummary}
                                      </span>
                                    </div>
                                  )}

                                  {/* Expanded Segment Editor: Duration Override, Cost, Flight/Train Note */}
                                  {isSegExpanded && (
                                    <div className="bg-white/50 rounded-xl p-2.5 space-y-2 border border-white/75 text-xs">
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
                                                costUserSet: true,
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

                  <section className="mx-3 mb-3 rounded-xl border border-dashed border-slate-300 bg-white/40 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="shrink-0 text-slate-600">当天备选 · {day.alternativeIds?.length || 0}</strong>
                      <select className="min-w-0 max-w-[60%] rounded-lg bg-white/80 p-1 text-[11px]"
                        aria-label={`D${day.dayNumber} 添加备选`} value=""
                        onChange={e => onUpdateDayMeta(day.id, {
                          alternativeIds: [...(day.alternativeIds || []), e.target.value],
                        })}>
                        <option disabled value="">从候选池添加</option>
                        {trip.places.filter(p => !day.stops.some(s => s.placeId === p.id) &&
                          !day.alternativeIds?.includes(p.id)).map(p =>
                          <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                    {Boolean(day.alternativeIds?.length) && promoteAt === null && (
                      <p className="mt-2 text-amber-800">返程酒店前的路段不可拆分，已保留备选。可用「顺路插入」查看其他位置。</p>
                    )}
                    {day.alternativeIds?.map(id => (
                      <div key={id} className="mt-2 flex items-center gap-2 text-[11px] text-[#2E4D7B]">
                        <button type="button" className="min-w-0 flex-1 truncate text-left font-semibold"
                          onClick={() => onSelectPlace(id)}>{placeById[id]?.name}</button>
                        <button type="button" disabled={promoteAt === null} className="disabled:opacity-50"
                          onClick={() => {
                            if (promoteAt !== null) onDropItemToDay({ type: 'pool_place', placeId: id }, day.id, promoteAt);
                          }}>转正式</button>
                        <button type="button" onClick={() => onInsert(placeById[id], day)}>顺路插入</button>
                        <button type="button" className="text-slate-500" onClick={() =>
                          onUpdateDayMeta(day.id, { alternativeIds: day.alternativeIds?.filter(x => x !== id) })}>移除</button>
                      </div>
                    ))}
                  </section>

                  {/* Day Footer Memo */}
                  <div className="px-3.5 py-2 bg-white/20 border-t border-slate-900/[0.06] flex items-center gap-1.5">
                    <StickyNote className="w-3 h-3 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={day.dayNote}
                      onChange={(e) =>
                        onUpdateDayMeta(day.id, { dayNote: e.target.value })
                      }
                      placeholder="补充今日备忘（如：穿搭建议、伴手礼提醒）..."
                      className="w-full text-[11px] bg-transparent text-slate-600 placeholder:text-slate-400 focus:outline-none"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* TAB 2: CANDIDATE HOTELS COMPARISON (Soft Optical Glass, Zero Heavy Color Blocks) */}
      {activeTab === 'hotels' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          <div className="bg-white/36 border border-white/65 rounded-2xl p-3 text-xs text-slate-700 space-y-1">
            <div className="font-semibold text-slate-800 flex items-center gap-1.5">
              <HotelIcon className="w-3.5 h-3.5 text-[#4A6FA5]" />
              备选酒店位置对比
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              开启 1km / 3km / 5km 距离参考圈，自动测算每家酒店到必去景点的平均距离，选定后直接勾选入住晚数。
            </p>
          </div>

          {hotels.length === 0 ? (
            <div className="bg-white/38 rounded-2xl border border-white/65 p-6 text-center text-xs text-slate-500">
              还没有添加候选酒店，请在顶部搜索框搜索并加入备选酒店。
            </div>
          ) : (
            hotels.map((h) => {
              const m = hotelMetrics[h.id];
              const assignedDays = trip.days.filter((d) => d.stayHotelId === h.id);

              return (
                <div
                  key={h.id}
                  onClick={() => onSelectPlace(h.id)}
                  className={`rounded-2xl border p-3.5 space-y-2.5 transition cursor-pointer ${
                    assignedDays.length > 0
                      ? 'bg-white/56 border-[#4A6FA5]/32 shadow-[0_6px_20px_rgba(74,111,165,0.08)]'
                      : 'bg-white/40 border-white/68 hover:bg-white/58'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            assignedDays.length > 0
                              ? 'glass-btn-active'
                              : 'bg-white/50 border border-white/70 text-slate-500'
                          }`}
                        >
                          {assignedDays.length > 0
                            ? `已定连住 ${assignedDays.length} 晚`
                            : '备选对比'}
                        </span>
                        {m?.isBest && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full glass-pill-sand inline-flex items-center gap-1">
                            <Award className="w-3 h-3" /> 距景点最近
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-slate-900 mt-1.5 leading-snug">
                        {h.name}
                      </h4>
                      {h.address && (
                        <p className="text-[11px] text-slate-500 mt-0.5">{h.address}</p>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold text-[#2E4D7B] tabular-nums">
                        {h.cost ? `¥${h.cost}` : '待填价'}
                      </div>
                      <div className="text-[10px] text-slate-400">每晚</div>
                    </div>
                  </div>

                  {/* Smart Distance Metrics */}
                  {coreSpots.length > 0 && m && (
                    <div className="grid grid-cols-2 gap-2 bg-white/38 border border-white/60 rounded-xl px-2.5 py-2 text-[11px]">
                      <div>
                        <span className="text-slate-500">距必去点平均 </span>
                        <span className="font-semibold text-slate-800 tabular-nums">
                          {formatDistance(m.avgMeters)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">3km 内必去 </span>
                        <span className="font-semibold text-[#2E4D7B] tabular-nums">
                          {m.within3km}/{coreSpots.length} 处
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Map Radius Ring Toggles */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-2 pt-0.5"
                  >
                    <span className="text-[11px] font-medium text-slate-600 inline-flex items-center gap-1">
                      <Compass className="w-3.5 h-3.5 text-slate-400" />
                      地图参考圈
                    </span>
                    <div className="flex gap-1.5">
                      {[1, 3, 5].map((km) => {
                        const active = (h.radiusCircles || []).includes(km);
                        return (
                          <button
                            key={km}
                            type="button"
                            onClick={() => onToggleHotelCircle(h.id, km)}
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                              active ? 'glass-btn-active' : 'glass-btn'
                            }`}
                          >
                            {km}km
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Assign Nights (Soft Glass Pills) */}
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="pt-2 border-t border-slate-900/[0.06] space-y-1.5"
                  >
                    <div className="text-[11px] font-medium text-slate-600">
                      入住晚数（可连住或分晚切换）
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
                            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                              checked ? 'glass-btn-active' : 'glass-btn'
                            }`}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: d.color }}
                            />
                            Day {d.dayNumber} 晚
                            {checked && <Check className="w-3 h-3" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {h.notes && (
                    <p className="text-[11px] text-slate-600 bg-white/38 border border-white/60 px-2.5 py-2 rounded-xl flex items-start gap-1.5">
                      <Lightbulb className="w-3.5 h-3.5 text-[#B8925A] shrink-0 mt-0.5" />
                      <span>{h.notes}</span>
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Bottom Total Cost Bar (Trek-inspired footer linking to Costs tab) */}
      <div className="px-3 py-2 border-t border-slate-900/[0.06] bg-white/25 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onOpenCostsTab?.()}
          title="查看费用统计与智能分账"
          className="flex-1 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/55 hover:bg-white/85 border border-white/75 transition cursor-pointer text-left"
        >
          <span className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-[#4A6FA5]" />
            {actualExpenseTotal > 0 ? '实际总支出' : '预估总花销'}
          </span>
          <span className="text-xs font-bold text-slate-900 tabular-nums">
            ¥{formatMoney(actualExpenseTotal > 0 ? actualExpenseTotal : budgetEstimate.grandTotal)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenAddExpense()}
          title="快速记一笔"
          className="px-2.5 py-1.5 rounded-xl glass-btn-primary text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Plus className="w-3 h-3" /> 记一笔
        </button>
      </div>
    </Glass>
  );
};
