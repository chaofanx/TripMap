import { ledgerTotal } from '../utils/ledger';
import { unit } from '../types/currency';
import { WeatherBadge } from './WeatherBadge';
import { type DayWeatherSummary, assessStopScheduleRisks } from '../utils/scheduleGuard';
import { Button, Input, Surface } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { DayList, DragHandle, StopRow } from './PlanDrag';
import type React from 'react';
import { useMemo, useState } from 'react';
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

  Lightbulb,
  Luggage,
  Moon,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  StickyNote,
  Sun,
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
  config: AmapConfig;
  onOpenFlightManager: () => void;
  onInsert: (place: PlaceItem, day: TripDay) => void;
  onOptimize: (day: TripDay) => void;
  today: string;
  weatherByDate: Record<string, DayWeatherSummary>;
  onOpenPlanB: (dayId: string) => void;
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
  config,
  onOpenFlightManager,
  onInsert,
  onOptimize,
  today, weatherByDate, onOpenPlanB,
  onOpenAiPlanner,
  onOpenAddExpense,
  onOpenCostsTab,
  onCollapse,
}) => {
  const [activeTab, setActiveTab] = useState<'days' | 'hotels'>('days');
  const [expandedSegKey, setExpandedSegKey] = useState<string | null>(null);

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
    () => ledgerTotal(trip),
    [trip]
  );
  const budgetEstimate = useMemo(
    () => calcBudgetEstimate(trip, placeById),
    [trip, placeById]
  );

  const visibleDays =
    focusedDayId === 'all'
      ? trip.days
      : trip.days.filter((d) => d.id === focusedDayId);

  return (
    <Surface
      className="tripmap-map-float w-[356px] lg:w-[404px] shrink-0 rounded-[24px] flex flex-col h-full overflow-hidden"
    >
      {/* Top Workbench Segmented Control */}
      <div className="p-2.5 bg-white border-b border-[#eceef2] shrink-0 flex items-center gap-1.5">
        <div className="flex-1 grid grid-cols-2 gap-1 tripmap-seg-track">
          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => setActiveTab('days')}
            className={`w-full min-w-0 py-1.5 px-2 rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              activeTab === 'days'
                ? 'tripmap-seg-active'
                : 'text-[#5f6672] hover:text-[#16181d]'
            }`}
          >
            <CalendarDays className={`size-3.5 m-0 ${activeTab === 'days' ? 'text-[#1a6dff]' : 'text-[#9aa1ad]'}`} />
            每日排程
          </Button>

          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => setActiveTab('hotels')}
            className={`w-full min-w-0 py-1.5 px-2 rounded-[9px] text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              activeTab === 'hotels'
                ? 'tripmap-seg-active'
                : 'text-[#5f6672] hover:text-[#16181d]'
            }`}
          >
            <BedDouble className={`size-3.5 m-0 ${activeTab === 'hotels' ? 'text-[#8b5cf6]' : 'text-[#9aa1ad]'}`} />
            住宿选址 ({hotels.length})
          </Button>
        </div>

        {onCollapse && (
          <Button variant="ghost" isIconOnly size="sm"
            type="button"
            onPress={onCollapse}
            aria-label="收起排程面板"
            className="p-1.5 text-[#9aa1ad] hover:text-[#16181d] hover:bg-[#f1f3f6] rounded-full shrink-0 min-w-0"
          >
            <PanelLeftClose className="w-4 h-4" />
          </Button>
        )}
      </div>

      {/* TAB 1: DAILY SCHEDULE & AUTO-CONNECTED ROUTES */}
      {activeTab === 'days' && (
        <>
          {/* Day Filter Bar */}
          <div className="px-3 py-2.5 bg-white border-b border-[#eceef2] space-y-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                onPress={() => onChangeFocusedDay('all')}
                variant="ghost"
                size="sm"
                className={`h-7.5 px-3 rounded-xl text-xs font-semibold shrink-0 transition ${
                  focusedDayId === 'all'
                    ? 'bg-[#16181d] text-white shadow-xs hover:bg-[#272b34]'
                    : 'bg-[#f7f8fa] text-[#16181d] hover:bg-[#eef0f3]'
                }`}
              >
                全部
              </Button>

              {trip.days.map((d) => {
                const active = focusedDayId === d.id;
                return (
                  <Button
                    key={d.id}
                    type="button"
                    onPress={() => onChangeFocusedDay(d.id)}
                    variant="ghost"
                    size="sm"
                    className={`h-7.5 px-2.5 rounded-xl text-xs font-semibold shrink-0 gap-1.5 transition ${
                      active ? 'text-white' : 'bg-[#f7f8fa] text-[#16181d] hover:bg-[#eef0f3]'
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: d.color,
                            boxShadow: `0 4px 12px -4px ${d.color}bb`,
                          }
                        : undefined
                    }
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: active ? '#ffffff' : d.color }}
                    />
                    D{d.dayNumber}
                  </Button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <Button variant="secondary" size="sm"
                type="button"
                onPress={onAddDay}
                aria-label="增加一天"
                className="h-7 px-2.5 rounded-full text-[11px] font-medium text-[#5f6672] shrink-0 gap-1"
              >
                <Plus className="w-3 h-3" /> 加一天
              </Button>

              <div className="flex items-center gap-1.5 shrink-0">
                {hasAmapKey && (
                  <Button variant="secondary" isIconOnly size="sm"
                    type="button"
                    onPress={onRefreshAllRealRoutes}
                    isDisabled={refreshingRoutes}
                    aria-label="使用高德 API 刷新全部真实路线耗时"
                    className="h-7 w-7 rounded-full shrink-0 min-w-0 text-[#5f6672]"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${refreshingRoutes ? 'animate-spin' : ''}`}
                    />
                  </Button>
                )}

                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() =>
                    onOpenAiPlanner(
                      focusedDayId !== 'all' ? focusedDayId : trip.days[0]?.id
                    )
                  }
                  aria-label="使用 AI 补全游玩时段、停留时长与交通方式，并支持建议增删景点"
                  className="h-7 px-3 rounded-full bg-[#ff5b36]/10 hover:bg-[#ff5b36]/16 text-[#ff5b36] text-[11px] font-semibold shrink-0 gap-1"
                >
                  <Sparkles className="w-3 h-3 text-[#ff5b36]" /> AI 补全空档
                </Button>
              </div>
            </div>
          </div>

          {/* Departure City & Round-trip Big Transport Quick Banner */}
          <div className="px-3 pt-2.5 shrink-0">
            <Button variant="ghost" size="sm"
              type="button"
              onPress={onOpenFlightManager}
              className="w-full h-auto text-left bg-[#f7f8fa] hover:bg-[#f1f3f6] border border-[#eceef2] rounded-2xl px-3 py-2 flex items-center justify-between gap-2 min-w-0"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-[11px] font-semibold text-[#16181d] flex items-center gap-1.5">
                  {isTrainTransport(
                    trip.outboundFlight || trip.returnFlight
                  ) ? (
                    <BulletTrainIcon className="w-3.5 h-3.5 text-[#1a6dff] shrink-0" />
                  ) : (
                    <FlightIcon className="w-3.5 h-3.5 text-[#1a6dff] shrink-0" />
                  )}
                  <span className="truncate">
                    {trip.departureCity || '上海'}出发 · 往返大交通
                  </span>
                </div>
                <div className="text-[11px] text-[#5f6672] truncate">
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
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-white text-[#16181d] border border-[#e2e5eb] shrink-0">
                {trip.outboundFlight || trip.returnFlight ? '管理' : '设置'}
              </span>
            </Button>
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
                Boolean(prevHotel && tonightHotel && prevHotel.id !== tonightHotel.id);
              const isSameMultiNight =
                Boolean(prevHotel && tonightHotel && prevHotel.id === tonightHotel.id);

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
                  className="bg-white rounded-[20px] border border-[#eceef2] shadow-[0_1px_2px_rgba(16,24,40,0.03),0_8px_22px_-12px_rgba(16,24,40,0.12)] overflow-hidden"
                >
                  {/* Crisp Top Day Accent Ribbon */}
                  <div
                    className="h-1 w-full"
                    style={{ backgroundColor: day.color }}
                  />
                  {/* Editorial Day Header */}
                  <div className="px-3.5 py-2.5 bg-[#fafbfd] border-b border-[#eceef2] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-1 min-w-60">
                      <span
                        className="w-1 h-4 rounded-full shrink-0"
                        style={{ backgroundColor: day.color }}
                      />
                      <span className="font-semibold text-[15px] text-[#16181d] shrink-0 tracking-tight">
                        第 {day.dayNumber} 天
                      </span>
                      <WeatherBadge weather={weatherByDate[day.date]} />
                      <Input
                        type="text"
                        value={day.title}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { title: e.target.value })
                        }
                        placeholder="点击输入当日主题..."
                        className="text-xs font-medium w-full truncate"
                      />
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {(day.date === today || day.id === focusedDayId) && day.stops.some(s => !Object.hasOwn(trip.stopArrivals ?? {}, s.id)) && (
                        <Button variant="ghost" size="sm" className="min-w-0 rounded-full border border-white/70 bg-white/50 px-2 text-[10px] font-semibold text-accent-soft-foreground backdrop-blur-md"
                          onPress={() => onOpenPlanB(day.id)}>调整剩余</Button>
                      )}
                      <Button variant="ghost" size="sm" type="button" className="bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-900 min-w-0"
                        onPress={() => onOptimize(day)}>优化路线</Button>
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() => onOpenAiPlanner(day.id)}
                        aria-label={`AI 规划 Day ${day.dayNumber} 的空白时段与交通`}
                        className="px-2 py-0.5 bg-white/60 hover:bg-white/90 text-[#363b45] text-[10px] font-semibold inline-flex items-center gap-0.5 min-w-0"
                      >
                        <Sparkles className="w-2.5 h-2.5 text-[#5f6672]" /> AI 排今日
                      </Button>
                      <Input
                        type="date"
                        value={day.date}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { date: e.target.value })
                        }
                        className="text-[10px] px-1.5 w-[98px]"
                      />
                      {trip.days.length > 1 && (
                        <Button variant="danger-soft" isIconOnly size="sm"
                          type="button"
                          onPress={() => onDeleteDay(day.id)}
                          aria-label="删除这一天"
                          className="p-1 hover:bg-slate-900/[0.06] text-[#9aa1ad] hover:text-rose-600 min-w-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Quiet Anti-Burnout Workload Meter */}
                  <div className="px-3.5 py-2 bg-white/20 border-b border-slate-900/[0.06] text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[11px] text-[#363b45] flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: workload.barColor }}
                        />
                        {workload.badge}
                      </span>
                      <span className="text-[11px] text-[#5f6672] font-medium">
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
                    <p className="text-[10px] text-[#5f6672]">{workload.advice}</p>
                  </div>

                  {/* Accommodation & Luggage Bar */}
                  <div className="px-3.5 py-2 bg-white/15 border-b border-slate-900/[0.06] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-[#5f6672] flex items-center gap-1 shrink-0">
                        <BedDouble className="w-3.5 h-3.5 text-[#5f6672]" /> 当晚住:
                      </span>
                      <TripSelect aria-label="当晚住宿"
                        value={day.stayHotelId || ''}
                        onValueChange={(nextValue) =>
                          onUpdateDayMeta(day.id, {
                            stayHotelId: nextValue || null,
                          })
                        }
                        className="flex-1 text-xs px-2 font-medium truncate"
                      >
                        <Option value="">-- 暂未定 / 返程不住宿 --</Option>
                        {hotels.map((h) => (
                          <Option key={h.id} value={h.id}>
                            {h.name} {h.cost ? `(¥${h.cost}/晚)` : ''}
                          </Option>
                        ))}
                      </TripSelect>
                    </div>

                    {/* Multi-night or Switch badge + 1-click Start/End buttons */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isSameMultiNight && (
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-white/60 border border-slate-900/10 text-[#363b45]">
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
                          <Button variant="ghost" size="sm"
                            type="button"
                            onPress={() =>
                              onSetHotelAsDayEndpoint(
                                day.id,
                                startCandidateHotel.id,
                                'start'
                              )
                            }
                            className="text-[10px] font-medium px-2 py-0.5 bg-white/55 text-[#363b45] hover:bg-white/90 inline-flex items-center gap-0.5 min-w-0"
                          >
                            <Sun className="w-3 h-3 text-[#5f6672]" /> 设酒店为起点
                          </Button>
                        )}

                      {tonightHotel && lastStopPlaceId !== tonightHotel.id && (
                        <Button variant="ghost" size="sm"
                          type="button"
                          onPress={() =>
                            onSetHotelAsDayEndpoint(day.id, tonightHotel.id, 'end')
                          }
                          className="text-[10px] font-medium px-2 py-0.5 bg-white/55 text-[#363b45] hover:bg-white/90 inline-flex items-center gap-0.5 min-w-0"
                        >
                          <Moon className="w-3 h-3 text-[#5f6672]" /> 设酒店为终点
                        </Button>
                      )}
                    </div>

                    {/* Luggage Memo */}
                    <div className="flex items-center gap-1.5">
                      <Luggage className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0" />
                      <Input
                        type="text"
                        value={day.luggageNote}
                        onChange={(e) =>
                          onUpdateDayMeta(day.id, { luggageNote: e.target.value })
                        }
                        placeholder="行李寄存/退房备注（如：退房存前台，返程顺路取）"
                        className="w-full text-[11px] px-2"
                      />
                    </div>
                  </div>

                  {/* Stops & Connected Segments List */}
                  <DayList dayId={day.id} stops={day.stops}>
                    {day.stops.length === 0 ? (
                      <div
                        className="border-2 border-dashed rounded-xl p-5 text-center text-xs transition border-[#eceef2] text-[#9aa1ad]"
                      >
                        把右侧「候选地点池」的地点拖到这里，或点击地图标点加入 Day{' '}
                        {day.dayNumber}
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
                        const isSegExpanded = expandedSegKey === `${day.id}_${segKey}`;
                        return (
                          <StopRow key={stop.id} id={stop.id} dayId={day.id} index={idx} label={place.name}>
                            {/* Stop Card */}
                            <div
                              className="group relative rounded-2xl border p-2.5 bg-white hover:bg-[#fafbfd] transition cursor-pointer border-[#eceef2] hover:border-[#d8dde6]"
                            >
                              <button type="button" data-card-select aria-label={`在地图上查看${place.name}`}
                                className="absolute inset-0 cursor-pointer rounded-[inherit]" onClick={() => onSelectPlace(place.id)} />
                              <div className="flex items-start gap-2.5">
                                <div className="flex flex-col items-center gap-1 pt-0.5 shrink-0">
                                  <span
                                    className="w-5.5 h-5.5 rounded-full text-white text-[11px] font-bold flex items-center justify-center shadow-2xs"
                                    style={{ backgroundColor: day.color }}
                                  >
                                    {idx + 1}
                                  </span>
                                  <DragHandle />
                                </div>

                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                      <span
                                        className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
                                        style={{
                                          backgroundColor: `${CATEGORY_META[place.category].color}16`,
                                          color: CATEGORY_META[place.category].color,
                                        }}
                                      >
                                        <CategoryIcon
                                          category={place.category}
                                          className="w-3.5 h-3.5"
                                        />
                                      </span>
                                      <span className="text-[13px] font-semibold text-[#16181d] truncate">
                                        {place.name}
                                      </span>
                                      {stop.aiPlanned && (
                                        <span
                                          title="由 AI 规划补全，手动修改或重新规划时可调整"
                                          className="text-[10px] px-1.5 py-0.2 rounded-full bg-[#ff5b36]/12 text-[#ff5b36] font-semibold shrink-0"
                                        >
                                          AI
                                        </span>
                                      )}
                                    </div>

                                    {/* Reorder & Edit & Delete Controls */}
                                    <div
                                      className="relative flex items-center gap-0.5 opacity-70 group-hover:opacity-100 shrink-0"
                                    >
                                      <Button variant="ghost" isIconOnly size="sm"
                                        type="button"
                                        isDisabled={idx === 0}
                                        onPress={() => onMoveStopOrder(day.id, idx, -1)}
                                        className="h-6 w-6 md:h-6 md:w-6 p-0 text-[#9aa1ad] hover:text-[#363b45] min-w-0"
                                        aria-label="上移"
                                      >
                                        <ArrowUp className="w-3 h-3" />
                                      </Button>
                                      <Button variant="ghost" isIconOnly size="sm"
                                        type="button"
                                        isDisabled={idx === day.stops.length - 1}
                                        onPress={() => onMoveStopOrder(day.id, idx, 1)}
                                        className="h-6 w-6 md:h-6 md:w-6 p-0 text-[#9aa1ad] hover:text-[#363b45] min-w-0"
                                        aria-label="下移"
                                      >
                                        <ArrowDown className="w-3 h-3" />
                                      </Button>
                                      <Button variant="ghost" isIconOnly size="sm"
                                        type="button"
                                        onPress={() => onEditPlace(place)}
                                        className="h-6 w-6 md:h-6 md:w-6 p-0 text-[#9aa1ad] hover:text-[#363b45] min-w-0"
                                        aria-label="编辑攻略卡片"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </Button>
                                      <Button variant="danger-soft" isIconOnly size="sm"
                                        type="button"
                                        onPress={() => onRemoveStop(day.id, stop.id)}
                                        className="h-6 w-6 md:h-6 md:w-6 p-0 text-[#9aa1ad] hover:text-red-600 min-w-0"
                                        aria-label="从当天移除（保留在候选池）"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </Button>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-[11px] text-[#5f6672]">
                                    <Input
                                      type="text"
                                      value={stop.timeSlot || ''}
                                      onChange={(e) =>
                                        onUpdateStopTimeSlot(
                                          day.id,
                                          stop.id,
                                          e.target.value
                                        )
                                      }
                                      placeholder="时段"
                                      aria-label={`${place.name}游玩时段`}
                                      className="relative h-6 w-[84px] rounded-md px-1.5 py-0 text-[11px] sm:text-[11px] font-medium leading-tight focus:bg-white/90 shrink-0 tabular-nums"
                                    />
                                    <Button variant="ghost" size="sm" type="button" aria-pressed={!!stop.locked}
                                      className="relative h-6 md:h-6 px-1.5 text-[11px] text-[#5f6672] aria-pressed:text-blue-800"
                                      aria-label="锁定这次到访的顺序，仅用于路线优化"
                                      onClick={e => {
                                        e.stopPropagation();
                                        onUpdateDayMeta(day.id, {
                                          stops: day.stops.map(s => s === stop ? { ...s, locked: !stop.locked } : s),
                                        });
                                      }}>{stop.locked ? '已锁定' : '锁定'}</Button>
                                    {getStopMinutes(stop, place) > 0 && (
                                      <span className="inline-flex items-center gap-1">
                                        <Clock className="w-3 h-3 text-[#9aa1ad]" />
                                        玩 {formatDuration(getStopMinutes(stop, place))}
                                      </span>
                                    )}
                                    {place.cost > 0 && (
                                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                                        <Banknote className="w-3 h-3 text-[#9aa1ad]" />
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

                                  {risks.map(risk => (
                                    <div key={risk.kind} title={risk.message}
                                      className="mt-1 flex items-center gap-1 rounded-lg border border-amber-500/20 bg-amber-100/60 px-2 py-1 text-[11px] font-medium text-amber-900">
                                      <AlertCircle className="size-3 shrink-0" />
                                      <span className="truncate">{risk.message}</span>
                                    </div>
                                  ))}

                                  {stop.stopMemo && (
                                    <p className="text-[11px] text-[#35527C] bg-accent/[0.08] border border-accent/15 px-2 py-1 rounded-lg mt-1.5 flex items-start gap-1.5">
                                      <Sparkles className="w-3 h-3 text-accent shrink-0 mt-0.5" />
                                      <span>{stop.stopMemo}</span>
                                    </p>
                                  )}

                                  {place.notes && (
                                    <p className="text-[11px] text-[#5f6672] mt-1 flex items-center gap-1">
                                      <Lightbulb className="w-3 h-3 text-amber-500 shrink-0" />
                                      <span className="truncate">{place.notes}</span>
                                    </p>
                                  )}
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
                                    {/* Transport mode */}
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
                                          <Button variant="ghost" size="sm"
                                            key={m}
                                            type="button"
                                            onPress={() =>
                                              onChangeSegmentMode(
                                                day.id,
                                                segKey,
                                                stop.placeId,
                                                nextStop.placeId,
                                                m
                                              )
                                            }
                                            aria-label={tm.label}
                                            className={`inline-flex items-center justify-center gap-1 rounded-full transition-all duration-200 cursor-pointer ${
                                              active
                                                ? 'bg-accent/16 text-accent px-2 py-0.5 text-[10px] font-semibold'
                                                : 'w-6 h-6 text-[#9aa1ad] hover:text-[#363b45] hover:bg-white/65'
                                            }`}
                                          >
                                            <TransportIcon mode={m} className="w-3.5 h-3.5 shrink-0" />
                                            {active && <span>{tm.short}</span>}
                                          </Button>
                                        );
                                      })}
                                    </div>

                                    {/* Distance + Duration + Expand Pill */}
                                    <Button variant="ghost" size="sm"
                                      type="button"
                                      onPress={() =>
                                        setExpandedSegKey(
                                          isSegExpanded
                                            ? null
                                            : `${day.id}_${segKey}`
                                        )
                                      }
                                      className="text-[11px] font-medium text-[#5f6672] hover:text-accent-soft-foreground bg-white/40 hover:bg-white/75 px-2 py-0.5 inline-flex items-center gap-1 tabular-nums min-w-0"
                                    >
                                      <span>{formatDistance(seg.distanceMeters)}</span>
                                      <span className="text-[#c4c9d4]">·</span>
                                      <span>{formatDuration(seg.durationMinutes)}</span>
                                      {seg.cost > 0 && (
                                        <span className="text-accent-soft-foreground font-semibold">
                                          · ¥{seg.cost}
                                        </span>
                                      )}
                                      {isSegExpanded ? (
                                        <ChevronUp className="w-3 h-3 text-[#9aa1ad]" />
                                      ) : (
                                        <ChevronDown className="w-3 h-3 text-[#9aa1ad]" />
                                      )}
                                    </Button>
                                  </div>

                                  {(seg.transportNote || seg.autoSummary) && (
                                    <div className="text-[10px] text-[#5f6672] flex items-center gap-1 truncate">
                                      <StickyNote className="w-2.5 h-2.5 text-[#9aa1ad] shrink-0" />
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
                                          <label htmlFor={`segment-duration-${segKey}`} className="block text-[10px] font-semibold text-[#5f6672] mb-0.5">
                                            预计耗时 (分钟)
                                          </label>
                                          <Input id={`segment-duration-${segKey}`}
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
                                            className="w-full px-2 text-xs"
                                          />
                                        </div>
                                        <div>
                                          <label htmlFor={`segment-cost-${segKey}`} className="block text-[10px] font-semibold text-[#5f6672] mb-0.5">
                                            {seg.mode === 'taxi'
                                              ? '整车打车费 (¥)'
                                              : '单人票价 (¥/人)'}
                                          </label>
                                          <Input id={`segment-cost-${segKey}`}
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
                                            className="w-full px-2 text-xs"
                                          />
                                        </div>
                                      </div>
                                      <div>
                                        <label htmlFor={`segment-note-${segKey}`} className="block text-[10px] font-semibold text-[#5f6672] mb-0.5">
                                          车次 / 航班号 / 换乘备注
                                        </label>
                                        <div className="flex gap-1.5">
                                          <Input id={`segment-note-${segKey}`}
                                            type="text"
                                            value={seg.transportNote}
                                            onChange={(e) =>
                                              onUpdateSegmentPatch(day.id, segKey, {
                                                transportNote: e.target.value,
                                              })
                                            }
                                            placeholder="如：MU5655 / G1654 / 地铁2号线转1号线"
                                            className="flex-1 px-2 text-xs"
                                          />
                                          {(seg.mode === 'flight' || seg.mode === 'train') && (
                                            <Button variant="ghost" size="sm"
                                              type="button"
                                              isDisabled={
                                                segFlightLookingKey === `${day.id}_${segKey}` ||
                                                !seg.transportNote.trim()
                                              }
                                              onPress={async () => {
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
                                              aria-label={
                                                seg.mode === 'train'
                                                  ? '按火车车次或粘贴 12306 短信自动识别发到时间与耗时'
                                                  : '按航班号或粘贴文本自动识别起降时间与飞行时长'
                                              }
                                            >
                                              <Search className="w-3 h-3" />
                                              {segFlightLookingKey === `${day.id}_${segKey}`
                                                ? '识别中'
                                                : '识时刻'}
                                            </Button>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </StopRow>
                        );
                      })
                    )}
                  </DayList>

                  <section className="mx-3 mb-3 rounded-xl border border-dashed border-[#dde1e8] bg-white/40 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="shrink-0 text-[#5f6672]">当天备选 · {day.alternativeIds?.length || 0}</strong>
                      <TripSelect className="min-w-0 max-w-[60%] text-[11px]"
                        aria-label={`D${day.dayNumber} 添加备选`} value=""
                        onValueChange={(nextValue) => onUpdateDayMeta(day.id, {
                          alternativeIds: [...(day.alternativeIds || []), nextValue],
                        })}>
                        <Option disabled value="">从候选池添加</Option>
                        {trip.places.filter(p => !day.stops.some(s => s.placeId === p.id) &&
                          !day.alternativeIds?.includes(p.id)).map(p =>
                          <Option key={p.id} value={p.id}>{p.name}</Option>)}
                      </TripSelect>
                    </div>
                    {Boolean(day.alternativeIds?.length) && promoteAt === null && (
                      <p className="mt-2 text-amber-800">返程酒店前的路段不可拆分，已保留备选。可用「顺路插入」查看其他位置。</p>
                    )}
                    {day.alternativeIds?.map(id => (
                      <div key={id} className="mt-2 flex items-center gap-2 text-[11px] text-accent-soft-foreground">
                        <Button variant="ghost" size="sm" type="button" className="min-w-0 flex-1 truncate text-left font-semibold"
                          onPress={() => onSelectPlace(id)}>{placeById[id]?.name}</Button>
                        <Button variant="ghost" size="sm" type="button" isDisabled={promoteAt === null}
                          onPress={() => {
                            if (promoteAt !== null) onDropItemToDay({ type: 'pool_place', placeId: id }, day.id, promoteAt);
                          }}>转正式</Button>
                        <Button variant="ghost" size="sm" type="button" onPress={() => onInsert(placeById[id], day)}>顺路插入</Button>
                        <Button variant="ghost" size="sm" type="button" className="text-[#5f6672]" onPress={() =>
                          onUpdateDayMeta(day.id, { alternativeIds: day.alternativeIds?.filter(x => x !== id) })}>移除</Button>
                      </div>
                    ))}
                  </section>

                  {/* Day Footer Memo */}
                  <div className="px-3.5 py-2 bg-white/20 border-t border-slate-900/[0.06] flex items-center gap-1.5">
                    <StickyNote className="w-3 h-3 text-[#9aa1ad] shrink-0" />
                    <Input
                      type="text"
                      value={day.dayNote}
                      onChange={(e) =>
                        onUpdateDayMeta(day.id, { dayNote: e.target.value })
                      }
                      placeholder="补充今日备忘（如：穿搭建议、伴手礼提醒）..."
                      className="w-full text-[11px]"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* TAB 2: CANDIDATE HOTELS COMPARISON */}
      {activeTab === 'hotels' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          <div className="bg-white/36 border border-white/65 rounded-2xl p-3 text-xs text-[#363b45] space-y-1">
            <div className="font-semibold text-[#16181d] flex items-center gap-1.5">
              <HotelIcon className="w-3.5 h-3.5 text-accent" />
              备选酒店位置对比
            </div>
            <p className="text-[11px] text-[#5f6672] leading-relaxed">
              开启 1km / 3km / 5km 距离参考圈，自动测算每家酒店到必去景点的平均距离，选定后直接勾选入住晚数。
            </p>
          </div>

          {hotels.length === 0 ? (
            <div className="bg-white/38 rounded-2xl border border-white/65 p-6 text-center text-xs text-[#5f6672]">
              还没有添加候选酒店，请在顶部搜索框搜索并加入备选酒店。
            </div>
          ) : (
            hotels.map((h) => {
              const m = hotelMetrics[h.id];
              const assignedDays = trip.days.filter((d) => d.stayHotelId === h.id);

              return (
                <div
                  key={h.id}
                  className={`relative rounded-2xl border p-3.5 space-y-2.5 transition cursor-pointer ${
                    assignedDays.length > 0
                      ? 'bg-white/56 border-accent/32 shadow-[0_6px_20px_rgba(25,119,218,0.10)]'
                      : 'bg-white/40 border-white/68 hover:bg-white/58'
                  }`}
                >
                  <button type="button" data-card-select aria-label={`在地图上查看${h.name}`}
                    className="absolute inset-0 cursor-pointer rounded-[inherit]" onClick={() => onSelectPlace(h.id)} />
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                            assignedDays.length > 0
                              ? 'bg-accent/16 text-accent'
                              : 'bg-white/50 border border-white/70 text-[#5f6672]'
                          }`}
                        >
                          {assignedDays.length > 0
                            ? `已定连住 ${assignedDays.length} 晚`
                            : '备选对比'}
                        </span>
                        {m?.isBest && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-warning-soft text-warning-soft-foreground inline-flex items-center gap-1">
                            <Award className="w-3 h-3" /> 距景点最近
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm font-semibold text-[#16181d] mt-1.5 leading-snug">
                        {h.name}
                      </h4>
                      {h.address && (
                        <p className="text-[11px] text-[#5f6672] mt-0.5">{h.address}</p>
                      )}
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold text-accent-soft-foreground tabular-nums">
                        {h.cost ? `¥${h.cost}` : '待填价'}
                      </div>
                      <div className="text-[10px] text-[#9aa1ad]">每晚</div>
                    </div>
                  </div>

                  {/* Smart Distance Metrics */}
                  {coreSpots.length > 0 && m && (
                    <div className="grid grid-cols-2 gap-2 bg-white/38 border border-white/60 rounded-xl px-2.5 py-2 text-[11px]">
                      <div>
                        <span className="text-[#5f6672]">距必去点平均 </span>
                        <span className="font-semibold text-[#16181d] tabular-nums">
                          {formatDistance(m.avgMeters)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#5f6672]">3km 内必去 </span>
                        <span className="font-semibold text-accent-soft-foreground tabular-nums">
                          {m.within3km}/{coreSpots.length} 处
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Map Radius Ring Toggles */}
                  <div
                    className="relative flex items-center justify-between gap-2 pt-0.5"
                  >
                    <span className="text-[11px] font-medium text-[#5f6672] inline-flex items-center gap-1">
                      <Compass className="w-3.5 h-3.5 text-[#9aa1ad]" />
                      地图参考圈
                    </span>
                    <div className="flex gap-1.5">
                      {[1, 3, 5].map((km) => {
                        const active = (h.radiusCircles || []).includes(km);
                        return (
                          <Button
                            key={km}
                            type="button"
                            onPress={() => onToggleHotelCircle(h.id, km)}
                            variant={active ? 'primary' : 'secondary'} size="sm" className="text-[11px]"
                          >
                            {km}km
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Assign Nights */}
                  <div
                    className="relative pt-2 border-t border-slate-900/[0.06] space-y-1.5"
                  >
                    <div className="text-[11px] font-medium text-[#5f6672]">
                      入住晚数（可连住或分晚切换）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {trip.days.map((d) => {
                        const checked = d.stayHotelId === h.id;
                        return (
                          <Button
                            key={d.id}
                            type="button"
                            onPress={() =>
                              onUpdateDayMeta(d.id, {
                                stayHotelId: checked ? null : h.id,
                              })
                            }
                            variant={checked ? 'primary' : 'secondary'} size="sm" className="text-[11px] gap-1"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: d.color }}
                            />
                            Day {d.dayNumber} 晚
                            {checked && <Check className="w-3 h-3" />}
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  {h.notes && (
                    <p className="text-[11px] text-[#5f6672] bg-white/38 border border-white/60 px-2.5 py-2 rounded-xl flex items-start gap-1.5">
                      <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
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
        <Button variant="ghost" size="sm"
          type="button"
          onPress={() => onOpenCostsTab?.()}
          aria-label="查看费用统计与智能分账"
          className="flex-1 flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white/55 hover:bg-white/85 text-left min-w-0"
        >
          <span className="text-[11px] font-semibold text-[#5f6672] inline-flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-accent" />
            {actualExpenseTotal > 0 ? '实际总支出' : '预估总花销'}
          </span>
          <span className="text-xs font-bold text-[#16181d] tabular-nums">
            {unit(trip.exchange?.currency)}{formatMoney(actualExpenseTotal > 0 ? actualExpenseTotal : budgetEstimate.grandTotal)}
          </span>
        </Button>

        <Button variant="primary" size="sm"
          type="button"
          onPress={() => onOpenAddExpense()}
          aria-label="快速记一笔"
          className="text-[11px] gap-1 shrink-0"
        >
          <Plus className="w-3 h-3" /> 记一笔
        </Button>
      </div>
    </Surface>
  );
};
