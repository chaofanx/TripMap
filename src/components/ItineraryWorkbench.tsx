import {
  Button,
  Dropdown,
  Input,
  Label,
  Popover,
  Separator,
  Surface,
  Tabs,
} from '@heroui/react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Award,
  BedDouble,
  Check,
  Compass,
  Ellipsis,
  Lightbulb,
  Lock,
  LockOpen,
  Luggage,
  Moon,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Route,
  Search,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Sun,
  Trash2,
  Wallet,
} from 'lucide-react';
import type React from 'react';
import { useMemo, useState } from 'react';
import {
  BulletTrainIcon,
  CategoryIcon,
  FlightIcon,
  HotelIcon,
  TransportIcon,
} from '@/components/icons/TripIcons';
import { Option, TripSelect } from '@/components/ui/Select';
import {
  assessDayWorkload,
  CATEGORY_META,
  TRANSPORT_META,
} from '../constants/ui';
import { lookupFlightSchedule } from '../services/flightService';
import { lookupTrainSchedule } from '../services/trainService';
import { unit } from '../types/currency';
import {
  type AmapConfig,
  getStopMinutes,
  isTrainTransport,
  type PlaceItem,
  type RouteSegment,
  type TransportMode,
  type TripDay,
  type TripExpense,
  type TripPlan,
} from '../types/trip';
import {
  calcBudgetEstimate,
  type ExpensePrefill,
  formatMoney,
} from '../utils/expense';
import {
  calcStraightDistanceMeters,
  formatDistance,
  formatDuration,
} from '../utils/geo';
import {
  formatCompactDuration,
  formatDateWithWeekday,
  formatHoursDecimal,
  formatShortMD,
  summarizeDay,
  TIME_SLOT_RANGE,
} from '../utils/dayFormat';
import { ledgerTotal } from '../utils/ledger';
import { promotionIndex } from '../utils/routePreview';
import {
  assessStopScheduleRisks,
  type DayWeatherSummary,
} from '../utils/scheduleGuard';
import { DayList, StopRow } from './PlanDrag';
import { WeatherBadge } from './WeatherBadge';

interface ItineraryWorkbenchProps {
  trip: TripPlan;
  focusedDayId: string;
  selectedPlaceId?: string | null;
  showPoolColumn?: boolean;
  onTogglePoolColumn?: () => void;
  onChangeFocusedDay: (dayId: string) => void;
  onSelectPlace: (placeId: string) => void;
  onEditPlace: (place: PlaceItem) => void;
  onAddDay: () => void;
  onDeleteDay: (dayId: string) => void;
  onUpdateDayMeta: (
    dayId: string,
    patch: Partial<
      Pick<
        TripDay,
        | 'title'
        | 'date'
        | 'stayHotelId'
        | 'luggageNote'
        | 'dayNote'
        | 'stops'
        | 'alternativeIds'
      >
    >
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
  onUpdateStopTimeSlot: (
    dayId: string,
    stopId: string,
    timeSlot: string
  ) => void;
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
  selectedPlaceId,
  showPoolColumn = false,
  onTogglePoolColumn,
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
  today,
  weatherByDate,
  onOpenPlanB,
  onOpenAiPlanner,
  onOpenAddExpense,
  onOpenCostsTab,
  onCollapse,
}) => {
  const [activeTab, setActiveTab] = useState<'days' | 'hotels'>('days');
  const [expandedSegKey, setExpandedSegKey] = useState<string | null>(null);
  const [expandedToolsDayId, setExpandedToolsDayId] = useState<string | null>(
    null
  );
  const [segFlightLookingKey, setSegFlightLookingKey] = useState<string | null>(
    null
  );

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

  const actualExpenseTotal = useMemo(() => ledgerTotal(trip), [trip]);
  const budgetEstimate = useMemo(
    () => calcBudgetEstimate(trip, placeById),
    [trip, placeById]
  );

  const visibleDays =
    focusedDayId === 'all'
      ? trip.days
      : trip.days.filter((d) => d.id === focusedDayId);

  const travelersCount = Math.max(
    1,
    trip.travelers?.length || trip.travelersCount || 1
  );

  return (
    <Surface className="tripmap-map-float w-[364px] lg:w-[410px] shrink-0 rounded-[24px] flex flex-col h-full overflow-hidden bg-white">
      {activeTab === 'days' ? (
        <>
          {/* Top Row: Sleek Colored Day Strip */}
          <div className="px-3.5 pt-3.5 pb-1.5 shrink-0 flex items-center gap-1.5">
            <Tabs
              selectedKey={focusedDayId}
              onSelectionChange={(key) => {
                if (key != null) onChangeFocusedDay(String(key));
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
                          : 'bg-[#f7f8fa] text-[#5f6672] hover:bg-[#eef0f3] hover:text-[#16181d]'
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
                    const shortDate = formatShortMD(d.date);
                    return (
                      <Tabs.Tab
                        key={d.id}
                        id={d.id}
                        className={`w-auto flex-1 min-w-[86px] h-[38px] px-2.5 rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer shrink-0 tabular-nums opacity-100 ${
                          active
                            ? 'bg-[#16181d] text-white shadow-xs'
                            : 'bg-[#f7f8fa] text-[#16181d] hover:bg-[#eef0f3]'
                        }`}
                        style={active ? { color: '#ffffff' } : undefined}
                      >
                        <span
                          className="w-[7px] h-[7px] rounded-full shrink-0"
                          style={{ backgroundColor: d.color }}
                        />
                        <span>D{d.dayNumber}</span>
                        {shortDate && (
                          <span
                            className={`text-xs font-medium ${
                              active ? 'text-white/80' : 'text-[#9aa1ad]'
                            }`}
                          >
                            {shortDate}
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
              title="增加一天"
              className="h-[38px] w-[38px] rounded-xl bg-[#f7f8fa] hover:bg-[#eef0f3] text-[#5f6672] hover:text-[#16181d] flex items-center justify-center shrink-0 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>

            {onCollapse && (
              <button
                type="button"
                onClick={onCollapse}
                aria-label="收起排程面板"
                title="收起排程面板"
                className="h-[38px] w-[30px] rounded-xl text-[#9aa1ad] hover:text-[#16181d] hover:bg-[#f7f8fa] flex items-center justify-center shrink-0 transition cursor-pointer"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Scrollable Editorial Days & Two-Column Journey Timeline */}
          <div className="flex-1 overflow-y-auto pb-3 space-y-2">
            {visibleDays.map((day, visibleIdx) => {
              const promoteAt = promotionIndex(day, placeById);
              const dayIdx = trip.days.findIndex((x) => x.id === day.id);
              const prevDay = dayIdx > 0 ? trip.days[dayIdx - 1] : null;
              const prevHotel = prevDay?.stayHotelId
                ? placeById[prevDay.stayHotelId]
                : null;
              const tonightHotel = day.stayHotelId
                ? placeById[day.stayHotelId]
                : null;
              const isSwitchingHotel = Boolean(
                prevHotel && tonightHotel && prevHotel.id !== tonightHotel.id
              );
              const isSameMultiNight = Boolean(
                prevHotel && tonightHotel && prevHotel.id === tonightHotel.id
              );
              const startCandidateHotel = prevHotel || tonightHotel;
              const firstStopPlaceId = day.stops[0]?.placeId;
              const lastStopPlaceId = day.stops[day.stops.length - 1]?.placeId;

              const { visitMins, transitMins, dayCostPerPerson } = summarizeDay(
                day,
                placeById,
                travelersCount
              );
              const totalHours = formatHoursDecimal(visitMins + transitMins);
              const workload = assessDayWorkload(
                visitMins,
                transitMins,
                day.stops.length
              );
              const toolsOpen = expandedToolsDayId === day.id;
              const hasAlternatives = Boolean(day.alternativeIds?.length);
              const hasPendingStop =
                (day.date === today || day.id === focusedDayId) &&
                day.stops.some(
                  (s) => !Object.hasOwn(trip.stopArrivals ?? {}, s.id)
                );

              return (
                <section
                  key={day.id}
                  className={
                    visibleIdx > 0 ? 'pt-3 border-t border-[#eceef2]' : ''
                  }
                >
                  {/* Editorial Day Header */}
                  <div className="px-5 pt-3.5 pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-baseline gap-2 min-w-0">
                        <h2 className="text-[22px] font-semibold tracking-tight text-[#16181d] shrink-0 flex items-center gap-2">
                          {visibleDays.length > 1 && (
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: day.color }}
                            />
                          )}
                          第 {day.dayNumber} 天
                        </h2>
                        <span className="text-[15px] font-medium text-[#5f6672] truncate">
                          {formatDateWithWeekday(day.date)}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <WeatherBadge weather={weatherByDate[day.date]} />
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedToolsDayId(toolsOpen ? null : day.id)
                          }
                          aria-expanded={toolsOpen}
                          aria-label="展开当日设置与路线工具"
                          title="当日设置与路线工具"
                          className={`w-7 h-7 rounded-full flex items-center justify-center transition cursor-pointer ${
                            toolsOpen
                              ? 'bg-[#16181d] text-white'
                              : 'text-[#9aa1ad] hover:text-[#16181d] hover:bg-[#f1f3f6]'
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-[13px] text-[#5f6672] mt-1 tabular-nums flex flex-wrap items-center gap-x-1.5">
                      <span>{day.stops.length} 个地点</span>
                      <span className="text-[#c4c9d4]">·</span>
                      <span>约 {totalHours} 小时</span>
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
                            <strong className="text-[#16181d] font-semibold">
                              ¥{dayCostPerPerson}
                            </strong>
                            /人
                          </span>
                        </>
                      )}
                    </p>

                    {!toolsOpen && (day.title || tonightHotel) && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-[#5f6672]">
                        {day.title && (
                          <span title={day.title} className="truncate max-w-full">
                            {day.title}
                          </span>
                        )}
                        {tonightHotel && (
                          <span
                            title={`住 ${tonightHotel.name}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#8b5cf6]/10 text-[#6d28d9] text-[11px] font-medium max-w-full min-w-0"
                          >
                            <BedDouble className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              住 {tonightHotel.name}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Collapsible Day Settings & Route Tools Drawer */}
                  {toolsOpen && (
                    <div className="mx-4 mb-2.5 p-3 rounded-2xl bg-[#f7f8fa] border border-[#eceef2] space-y-2.5 text-xs">
                      <div className="grid grid-cols-[1fr_118px] gap-2">
                        <Input
                          type="text"
                          value={day.title}
                          onChange={(e) =>
                            onUpdateDayMeta(day.id, { title: e.target.value })
                          }
                          placeholder="当日主题..."
                          className="text-xs font-medium bg-white"
                        />
                        <Input
                          type="date"
                          value={day.date}
                          onChange={(e) =>
                            onUpdateDayMeta(day.id, { date: e.target.value })
                          }
                          className="text-xs bg-white px-2"
                        />
                      </div>

                      {/* Quick Action Chips */}
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onPress={() => onOptimize(day)}
                          className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                        >
                          <Route className="w-3 h-3 text-[#1a6dff]" /> 优化路线
                        </Button>
                        {hasPendingStop && (
                          <Button
                            variant="secondary"
                            size="sm"
                            type="button"
                            onPress={() => onOpenPlanB(day.id)}
                            className="h-7 px-2.5 text-[11px] rounded-full"
                          >
                            调整剩余
                          </Button>
                        )}
                        {hasAmapKey && (
                          <Button
                            variant="secondary"
                            size="sm"
                            type="button"
                            onPress={onRefreshAllRealRoutes}
                            isDisabled={refreshingRoutes}
                            className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${
                                refreshingRoutes ? 'animate-spin' : ''
                              }`}
                            />
                            刷新耗时
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onPress={onOpenFlightManager}
                          className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                        >
                          {isTrainTransport(
                            trip.outboundFlight || trip.returnFlight
                          ) ? (
                            <BulletTrainIcon className="w-3 h-3 text-[#1a6dff]" />
                          ) : (
                            <FlightIcon className="w-3 h-3 text-[#1a6dff]" />
                          )}
                          往返大交通
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onPress={() => setActiveTab('hotels')}
                          className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                        >
                          <BedDouble className="w-3 h-3 text-[#8b5cf6]" />
                          住宿选址 ({hotels.length})
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onPress={() => onOpenAddExpense()}
                          className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                        >
                          <Plus className="w-3 h-3 text-[#12a150]" /> 记一笔
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          onPress={() => onOpenCostsTab?.()}
                          className="h-7 px-2.5 text-[11px] rounded-full gap-1 tabular-nums"
                        >
                          <Wallet className="w-3 h-3 text-[#5f6672]" />
                          {unit(trip.exchange?.currency)}
                          {formatMoney(
                            actualExpenseTotal > 0
                              ? actualExpenseTotal
                              : budgetEstimate.grandTotal
                          )}
                        </Button>
                        {trip.days.length > 1 && (
                          <Popover>
                            <Button
                              variant="danger-soft"
                              size="sm"
                              type="button"
                              className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                            >
                              <Trash2 className="w-3 h-3" /> 删除当天
                            </Button>
                            <Popover.Content placement="top" className="z-[2400] rounded-2xl">
                              <Popover.Arrow />
                              <Popover.Dialog className="w-52 p-3">
                                <Popover.Heading className="text-sm font-semibold">
                                  确定删除第 {day.dayNumber} 天的行程？
                                </Popover.Heading>
                                <div className="mt-3 flex justify-end gap-2">
                                  <Button slot="close" variant="secondary" size="sm" type="button">
                                    取消
                                  </Button>
                                  <Button
                                    slot="close"
                                    variant="danger"
                                    size="sm"
                                    type="button"
                                    onPress={() => onDeleteDay(day.id)}
                                  >
                                    确认删除
                                  </Button>
                                </div>
                              </Popover.Dialog>
                            </Popover.Content>
                          </Popover>
                        )}
                      </div>

                      {/* Anti-Burnout Workload Meter */}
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
                            玩 {formatDuration(visitMins)} + 路途{' '}
                            {formatDuration(transitMins)}
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[#f1f3f6] rounded-full overflow-hidden my-1.5">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${workload.percent}%`,
                              backgroundColor: workload.barColor,
                            }}
                          />
                        </div>
                        <p className="text-[11px] text-[#5f6672]">
                          {workload.advice}
                        </p>
                      </div>

                      {/* Stay Hotel Selector & Endpoints */}
                      <div className="bg-white rounded-xl p-2.5 border border-[#eceef2] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-[#5f6672] flex items-center gap-1 shrink-0">
                            <BedDouble className="w-3.5 h-3.5 text-[#8b5cf6]" />{' '}
                            当晚住
                          </span>
                          <TripSelect
                            aria-label="当晚住宿"
                            value={day.stayHotelId || ''}
                            onValueChange={(nextValue) =>
                              onUpdateDayMeta(day.id, {
                                stayHotelId: nextValue || null,
                              })
                            }
                            className="flex-1 min-w-0 max-w-[230px] text-[11px]"
                          >
                            <Option value="">暂未选定当晚住宿</Option>
                            {hotels.map((h) => (
                              <Option key={h.id} value={h.id}>
                                {h.name} {h.cost ? `(¥${h.cost}/晚)` : ''}
                              </Option>
                            ))}
                          </TripSelect>
                        </div>

                        {isSwitchingHotel && prevHotel && tonightHotel && (
                          <div className="text-[11px] font-medium px-2 py-1 rounded-lg bg-amber-500/12 text-amber-800">
                            换酒店日：{prevHotel.name} → {tonightHotel.name}
                          </div>
                        )}
                        {isSameMultiNight && tonightHotel && (
                          <div className="text-[11px] text-[#5f6672]">
                            连住 {tonightHotel.name}（免收拾行李）
                          </div>
                        )}

                        {startCandidateHotel && (
                          <div className="flex flex-wrap gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                firstStopPlaceId === startCandidateHotel.id
                                  ? 'primary'
                                  : 'secondary'
                              }
                              onPress={() =>
                                onSetHotelAsDayEndpoint(
                                  day.id,
                                  startCandidateHotel.id,
                                  'start'
                                )
                              }
                              className="h-6 px-2 text-[11px] rounded-full gap-1"
                            >
                              <Sun className="w-3 h-3" /> 设为首站
                            </Button>
                            {tonightHotel && (
                              <Button
                                type="button"
                                size="sm"
                                variant={
                                  lastStopPlaceId === tonightHotel.id
                                    ? 'primary'
                                    : 'secondary'
                                }
                                onPress={() =>
                                  onSetHotelAsDayEndpoint(
                                    day.id,
                                    tonightHotel.id,
                                    'end'
                                  )
                                }
                                className="h-6 px-2 text-[11px] rounded-full gap-1"
                              >
                                <Moon className="w-3 h-3" /> 设为尾站
                              </Button>
                            )}
                          </div>
                        )}

                        <div className="flex items-center gap-1.5">
                          <Luggage className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0" />
                          <Input
                            type="text"
                            value={day.luggageNote}
                            onChange={(e) =>
                              onUpdateDayMeta(day.id, {
                                luggageNote: e.target.value,
                              })
                            }
                            placeholder="行李备注（如：寄存前台）..."
                            className="w-full text-[11px] px-2"
                          />
                        </div>
                      </div>

                      {/* Day Backups */}
                      <div className="bg-white rounded-xl p-2.5 border border-[#eceef2] space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <strong className="shrink-0 text-[11px] text-[#5f6672]">
                            当天备选 · {day.alternativeIds?.length || 0}
                          </strong>
                          <TripSelect
                            className="min-w-0 max-w-[60%] text-[11px]"
                            aria-label={`D${day.dayNumber} 添加备选`}
                            value=""
                            onValueChange={(nextValue) =>
                              onUpdateDayMeta(day.id, {
                                alternativeIds: [
                                  ...(day.alternativeIds || []),
                                  nextValue,
                                ],
                              })
                            }
                          >
                            <Option disabled value="">
                              从候选池添加
                            </Option>
                            {trip.places
                              .filter(
                                (p) =>
                                  !day.stops.some((s) => s.placeId === p.id) &&
                                  !day.alternativeIds?.includes(p.id)
                              )
                              .map((p) => (
                                <Option key={p.id} value={p.id}>
                                  {p.name}
                                </Option>
                              ))}
                          </TripSelect>
                        </div>
                        {hasAlternatives && promoteAt === null && (
                          <p className="text-[11px] text-[#b45309]">
                            返程酒店前的路段不可拆分，已保留备选。
                          </p>
                        )}
                        {day.alternativeIds?.map((id) => (
                          <div
                            key={id}
                            className="flex items-center gap-1.5 text-[11px] text-[#1252cc]"
                          >
                            <Button
                              variant="ghost"
                              size="sm"
                              type="button"
                              className="min-w-0 flex-1 truncate text-left font-semibold h-6 px-1"
                              onPress={() => onSelectPlace(id)}
                            >
                              {placeById[id]?.name}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              type="button"
                              isDisabled={promoteAt === null}
                              className="h-6 px-1.5 text-[11px]"
                              onPress={() => {
                                if (promoteAt !== null) {
                                  onDropItemToDay(
                                    { type: 'pool_place', placeId: id },
                                    day.id,
                                    promoteAt
                                  );
                                }
                              }}
                            >
                              转正式
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              type="button"
                              className="h-6 px-1.5 text-[11px]"
                              onPress={() => onInsert(placeById[id], day)}
                            >
                              顺路插入
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              type="button"
                              className="h-6 px-1.5 text-[11px] text-[#5f6672]"
                              onPress={() =>
                                onUpdateDayMeta(day.id, {
                                  alternativeIds: day.alternativeIds?.filter(
                                    (x) => x !== id
                                  ),
                                })
                              }
                            >
                              移除
                            </Button>
                          </div>
                        ))}
                      </div>

                      {/* Day Memo */}
                      <div className="flex items-center gap-1.5 bg-white rounded-xl px-2.5 py-1.5 border border-[#eceef2]">
                        <StickyNote className="w-3.5 h-3.5 text-[#9aa1ad] shrink-0" />
                        <Input
                          type="text"
                          value={day.dayNote}
                          onChange={(e) =>
                            onUpdateDayMeta(day.id, { dayNote: e.target.value })
                          }
                          placeholder="补充今日备忘（穿搭、伴手礼等）..."
                          className="w-full text-[11px] bg-transparent border-0 shadow-none"
                        />
                      </div>
                    </div>
                  )}

                  {/* Two-Column Vertical Journey Timeline */}
                  <div className="px-3.5 pb-1">
                    <DayList dayId={day.id} stops={day.stops}>
                      {day.stops.length === 0 ? (
                        <div className="border-2 border-dashed border-[#eceef2] rounded-2xl p-6 text-center text-[13px] text-[#9aa1ad]">
                          点击下方「添加地点」从候选池加入 第 {day.dayNumber}{' '}
                          天
                        </div>
                      ) : (
                        day.stops.map((stop, idx) => {
                          const place = placeById[stop.placeId];
                          if (!place) return null;
                          const risks = assessStopScheduleRisks({
                            day,
                            stop,
                            place,
                            weather: weatherByDate[day.date],
                          });
                          const nextStop = day.stops[idx + 1];
                          const segKey = nextStop
                            ? `${stop.id}__${nextStop.id}`
                            : '';
                          const seg = segKey ? day.segments[segKey] : undefined;
                          const isSegExpanded =
                            expandedSegKey === `${day.id}_${segKey}`;
                          const isSelected = selectedPlaceId === place.id;
                          const isFirst = idx === 0;
                          const isLast = idx === day.stops.length - 1;
                          const catMeta = CATEGORY_META[place.category];
                          const subtitle =
                            place.notes ||
                            stop.stopMemo ||
                            place.bookingNote ||
                            place.address ||
                            catMeta.label;
                          const durText = formatCompactDuration(
                            getStopMinutes(stop, place)
                          );

                          return (
                            <StopRow
                              key={stop.id}
                              id={stop.id}
                              dayId={day.id}
                              index={idx}
                              label={place.name}
                            >
                              {/* Stop Row: Two-column [52px time | dot + card] */}
                              <div className="grid grid-cols-[52px_minmax(0,1fr)] items-stretch">
                                {/* Left Time Column */}
                                <div className="pt-3 pr-1.5 text-left">
                                  <TimeSlotField
                                    value={stop.timeSlot || ''}
                                    label={`${place.name}游玩时段`}
                                    onChange={(value) =>
                                      onUpdateStopTimeSlot(
                                        day.id,
                                        stop.id,
                                        value
                                      )
                                    }
                                  />
                                  {durText && (
                                    <div className="text-[11px] text-[#9aa1ad] mt-0.5 px-0.5 tabular-nums">
                                      {durText}
                                    </div>
                                  )}
                                </div>

                                {/* Right Timeline Rail + Stop Card */}
                                <div className="relative ml-1.5 pl-4 py-1">
                                  {/* Upper vertical rail segment */}
                                  {!isFirst && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute left-0 top-0 h-[24px] w-[2px]"
                                      style={{
                                        backgroundColor: `${day.color}55`,
                                      }}
                                    />
                                  )}
                                  {/* Lower vertical rail segment */}
                                  {!isLast && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute left-0 top-[24px] bottom-0 w-[2px]"
                                      style={{
                                        backgroundColor: `${day.color}55`,
                                      }}
                                    />
                                  )}
                                  {/* Colored Dot */}
                                  <span
                                    aria-hidden="true"
                                    className="absolute -left-[5px] top-[19px] w-3 h-3 rounded-full border-[2.5px] border-white z-10"
                                    style={{
                                      backgroundColor: day.color,
                                      boxShadow: `0 0 0 1px ${day.color}66`,
                                    }}
                                  />

                                  {/* Stop Item Surface */}
                                  <div
                                    className={`group relative flex items-center gap-3 p-2.5 rounded-2xl transition cursor-pointer ${
                                      isSelected ? '' : 'hover:bg-[#f7f8fa]'
                                    }`}
                                    style={
                                      isSelected
                                        ? {
                                            backgroundColor: `${day.color}12`,
                                            boxShadow: `inset 0 0 0 1px ${day.color}40`,
                                          }
                                        : undefined
                                    }
                                  >
                                    <button
                                      type="button"
                                      data-card-select
                                      aria-label={`在地图上查看${place.name}`}
                                      className="absolute inset-0 cursor-pointer rounded-[inherit]"
                                      onClick={() => onSelectPlace(place.id)}
                                    />

                                    {/* 36x36 Tinted Category Icon */}
                                    <span
                                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                                      style={{
                                        backgroundColor: `${catMeta.color}16`,
                                        color: catMeta.color,
                                      }}
                                    >
                                      <CategoryIcon
                                        category={place.category}
                                        className="w-[17px] h-[17px]"
                                      />
                                    </span>

                                    {/* Title + Subtitle + Risks */}
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-start gap-1.5 min-w-0">
                                        <span
                                          title={place.name}
                                          className="text-[15px] font-semibold text-[#16181d] break-words leading-snug min-w-0"
                                        >
                                          {place.name}
                                        </span>
                                        {stop.aiPlanned && (
                                          <span
                                            title="由 AI 规划补全"
                                            className="mt-[3px] text-[10px] leading-4 px-1.5 rounded-full bg-accent/10 text-accent-soft-foreground font-semibold shrink-0"
                                          >
                                            AI
                                          </span>
                                        )}
                                        {stop.locked && (
                                          <Lock className="mt-[5px] w-3 h-3 text-[#1a6dff] shrink-0" />
                                        )}
                                      </div>
                                      <p
                                        title={subtitle}
                                        className="flex items-baseline gap-1.5 min-w-0 text-[12.5px] text-[#5f6672] mt-0.5 leading-snug"
                                      >
                                        <span
                                          className={`shrink-0 font-semibold tabular-nums ${
                                            place.cost > 0
                                              ? 'text-[#16181d]'
                                              : 'text-[#9aa1ad]'
                                          }`}
                                        >
                                          {place.cost > 0
                                            ? `¥${place.cost}`
                                            : '免费'}
                                        </span>
                                        <span className="text-[#c4c9d4]">·</span>
                                        <span className="truncate">{subtitle}</span>
                                      </p>
                                      {risks.map((risk) => (
                                        <div
                                          key={risk.kind}
                                          title={risk.message}
                                          className="mt-1 inline-flex items-start gap-1 rounded-lg bg-amber-100/70 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 max-w-full"
                                        >
                                          <AlertCircle className="size-3 shrink-0 mt-[2px]" />
                                          <span className="line-clamp-2 break-words">
                                            {risk.message}
                                          </span>
                                        </div>
                                      ))}
                                    </div>

                                    {/* Right: actions live in a fixed-width menu so hover never reflows or covers content */}
                                    <div className="relative z-10 shrink-0 self-start">
                                      <Dropdown>
                                        <Button
                                          isIconOnly
                                          size="sm"
                                          variant="ghost"
                                          aria-label={`${place.name}更多操作`}
                                          className="-mr-1 size-6 min-w-6 text-[#5f6672] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
                                        >
                                          <Ellipsis className="size-4" />
                                        </Button>
                                        <Dropdown.Popover
                                          placement="bottom end"
                                          className="z-[2400] min-w-44"
                                        >
                                          <Dropdown.Menu
                                            aria-label={`${place.name}操作`}
                                            disabledKeys={[
                                              ...(idx === 0 ? ['up'] : []),
                                              ...(isLast ? ['down'] : []),
                                            ]}
                                            onAction={(key) => {
                                              if (key === 'up')
                                                onMoveStopOrder(day.id, idx, -1);
                                              else if (key === 'down')
                                                onMoveStopOrder(day.id, idx, 1);
                                              else if (key === 'lock')
                                                onUpdateDayMeta(day.id, {
                                                  stops: day.stops.map((s) =>
                                                    s === stop
                                                      ? { ...s, locked: !stop.locked }
                                                      : s
                                                  ),
                                                });
                                              else if (key === 'edit')
                                                onEditPlace(place);
                                              else if (key === 'remove')
                                                onRemoveStop(day.id, stop.id);
                                            }}
                                          >
                                            <Dropdown.Item id="up" textValue="上移">
                                              <ArrowUp className="size-4 shrink-0 text-muted" />
                                              <Label>上移</Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item id="down" textValue="下移">
                                              <ArrowDown className="size-4 shrink-0 text-muted" />
                                              <Label>下移</Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item
                                              id="lock"
                                              textValue={
                                                stop.locked
                                                  ? '取消锁定顺序'
                                                  : '锁定顺序'
                                              }
                                            >
                                              {stop.locked ? (
                                                <LockOpen className="size-4 shrink-0 text-muted" />
                                              ) : (
                                                <Lock className="size-4 shrink-0 text-muted" />
                                              )}
                                              <Label>
                                                {stop.locked
                                                  ? '取消锁定顺序'
                                                  : '锁定顺序（路线优化时保持）'}
                                              </Label>
                                            </Dropdown.Item>
                                            <Dropdown.Item id="edit" textValue="编辑攻略卡片">
                                              <Pencil className="size-4 shrink-0 text-muted" />
                                              <Label>编辑攻略卡片</Label>
                                            </Dropdown.Item>
                                            <Separator />
                                            <Dropdown.Item
                                              id="remove"
                                              textValue="从当天移除"
                                              variant="danger"
                                            >
                                              <Trash2 className="size-4 shrink-0 text-danger" />
                                              <Label>从当天移除（保留在候选池）</Label>
                                            </Dropdown.Item>
                                          </Dropdown.Menu>
                                        </Dropdown.Popover>
                                      </Dropdown>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* Transit Segment Connector Pill */}
                              {nextStop && seg && (
                                <div className="grid grid-cols-[52px_minmax(0,1fr)]">
                                  <div />
                                  <div
                                    className="border-l-2 border-dashed ml-1.5 py-1.5 pl-5 space-y-2"
                                    style={{ borderColor: `${day.color}55` }}
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedSegKey(
                                          isSegExpanded
                                            ? null
                                            : `${day.id}_${segKey}`
                                        )
                                      }
                                      aria-expanded={isSegExpanded}
                                      className="inline-flex items-center gap-1.5 text-xs text-[#5f6672] bg-[#f7f8fa] hover:bg-[#eef0f3] px-2.5 py-1 rounded-full transition cursor-pointer max-w-full"
                                    >
                                      <TransportIcon
                                        mode={seg.mode}
                                        className="w-3.5 h-3.5 text-[#5f6672] shrink-0"
                                      />
                                      <span className="truncate">
                                        {seg.transportNote ||
                                          TRANSPORT_META[seg.mode].short}
                                      </span>
                                      <span className="text-[#c4c9d4]">·</span>
                                      <span className="font-semibold text-[#16181d] tabular-nums shrink-0">
                                        {formatDuration(seg.durationMinutes)}
                                      </span>
                                      {seg.cost > 0 && (
                                        <span className="text-[#1a6dff] font-semibold tabular-nums shrink-0">
                                          ¥{seg.cost}
                                        </span>
                                      )}
                                    </button>

                                    {/* Expanded Segment Editor */}
                                    {isSegExpanded && (
                                      <div className="bg-[#f7f8fa] rounded-2xl p-2.5 space-y-2 border border-[#eceef2] text-xs mr-1">
                                        {/* Mode Switcher */}
                                        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-white border border-[#eceef2]">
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
                                                aria-label={tm.label}
                                                className={`inline-flex items-center justify-center gap-1 rounded-full transition cursor-pointer ${
                                                  active
                                                    ? 'bg-[#1a6dff]/12 text-[#1a6dff] px-2.5 py-1 text-[11px] font-semibold'
                                                    : 'w-7 h-7 text-[#9aa1ad] hover:text-[#16181d] hover:bg-[#f7f8fa]'
                                                }`}
                                              >
                                                <TransportIcon
                                                  mode={m}
                                                  className="w-3.5 h-3.5 shrink-0"
                                                />
                                                {active && (
                                                  <span>{tm.short}</span>
                                                )}
                                              </button>
                                            );
                                          })}
                                        </div>

                                        <div className="grid grid-cols-2 gap-2">
                                          <div>
                                            <label
                                              htmlFor={`segment-duration-${segKey}`}
                                              className="block text-[10px] font-semibold text-[#5f6672] mb-0.5"
                                            >
                                              预计耗时 (分钟)
                                            </label>
                                            <Input
                                              id={`segment-duration-${segKey}`}
                                              type="number"
                                              min={1}
                                              value={seg.durationMinutes}
                                              onChange={(e) =>
                                                onUpdateSegmentPatch(
                                                  day.id,
                                                  segKey,
                                                  {
                                                    durationMinutes: Math.max(
                                                      1,
                                                      Number(e.target.value) ||
                                                        1
                                                    ),
                                                    customDuration: true,
                                                  }
                                                )
                                              }
                                              className="w-full px-2 text-xs bg-white"
                                            />
                                          </div>
                                          <div>
                                            <label
                                              htmlFor={`segment-cost-${segKey}`}
                                              className="block text-[10px] font-semibold text-[#5f6672] mb-0.5"
                                            >
                                              {seg.mode === 'taxi'
                                                ? '整车打车费 (¥)'
                                                : '单人票价 (¥/人)'}
                                            </label>
                                            <Input
                                              id={`segment-cost-${segKey}`}
                                              type="number"
                                              min={0}
                                              value={seg.cost || ''}
                                              placeholder="0"
                                              onChange={(e) =>
                                                onUpdateSegmentPatch(
                                                  day.id,
                                                  segKey,
                                                  {
                                                    costUserSet: true,
                                                    cost: Math.max(
                                                      0,
                                                      Number(e.target.value) ||
                                                        0
                                                    ),
                                                  }
                                                )
                                              }
                                              className="w-full px-2 text-xs bg-white"
                                            />
                                          </div>
                                        </div>

                                        <div>
                                          <label
                                            htmlFor={`segment-note-${segKey}`}
                                            className="block text-[10px] font-semibold text-[#5f6672] mb-0.5"
                                          >
                                            车次 / 航班号 / 换乘备注
                                          </label>
                                          <div className="flex gap-1.5">
                                            <Input
                                              id={`segment-note-${segKey}`}
                                              type="text"
                                              value={seg.transportNote}
                                              onChange={(e) =>
                                                onUpdateSegmentPatch(
                                                  day.id,
                                                  segKey,
                                                  {
                                                    transportNote:
                                                      e.target.value,
                                                  }
                                                )
                                              }
                                              placeholder="如：地铁 4 号线 / MU5655 / G1654"
                                              className="flex-1 px-2 text-xs bg-white"
                                            />
                                            {(seg.mode === 'flight' ||
                                              seg.mode === 'train') && (
                                              <Button
                                                variant="primary"
                                                size="sm"
                                                type="button"
                                                isDisabled={
                                                  segFlightLookingKey ===
                                                    `${day.id}_${segKey}` ||
                                                  !seg.transportNote.trim()
                                                }
                                                onPress={async () => {
                                                  const lk = `${day.id}_${segKey}`;
                                                  setSegFlightLookingKey(lk);
                                                  try {
                                                    const p2 =
                                                      placeById[
                                                        nextStop.placeId
                                                      ];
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
                                                            day.date ||
                                                              trip.startDate,
                                                            depCtx,
                                                            arrCtx,
                                                            config
                                                          )
                                                        : await lookupFlightSchedule(
                                                            seg.transportNote,
                                                            day.date ||
                                                              trip.startDate,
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
                                                      onUpdateSegmentPatch(
                                                        day.id,
                                                        segKey,
                                                        {
                                                          transportNote:
                                                            formatted,
                                                          durationMinutes:
                                                            f.durationMinutes ||
                                                            seg.durationMinutes,
                                                          customDuration: true,
                                                          cost:
                                                            f.cost ?? seg.cost,
                                                        }
                                                      );
                                                    }
                                                  } finally {
                                                    setSegFlightLookingKey(
                                                      null
                                                    );
                                                  }
                                                }}
                                                className={`px-2.5 h-8 rounded-lg disabled:opacity-40 text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 ${
                                                  seg.mode === 'train'
                                                    ? 'bg-violet-500/10 hover:bg-violet-500/15 text-violet-700'
                                                    : 'bg-accent/10 hover:bg-accent/15 text-accent-soft-foreground'
                                                }`}
                                                aria-label={
                                                  seg.mode === 'train'
                                                    ? '按火车车次或粘贴 12306 短信自动识别发到时间与耗时'
                                                    : '按航班号或粘贴文本自动识别起降时间与飞行时长'
                                                }
                                              >
                                                <Search className="w-3 h-3" />
                                                {segFlightLookingKey ===
                                                `${day.id}_${segKey}`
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
                  </div>
                </section>
              );
            })}
          </div>

          {/* Bottom Sticky Two-Button Action Bar */}
          <div className="border-t border-[#eceef2] px-4 py-3 flex items-center gap-2 shrink-0 bg-white">
            <button
              type="button"
              onClick={() => onTogglePoolColumn?.()}
              className={`flex-1 h-[38px] rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                showPoolColumn
                  ? 'bg-[#16181d] text-white'
                  : 'bg-[#f7f8fa] hover:bg-[#eef0f3] text-[#16181d]'
              }`}
            >
              <Plus className="w-4 h-4" />
              {showPoolColumn ? '收起地点池' : '添加地点'}
            </button>

            <button
              type="button"
              onClick={() =>
                onOpenAiPlanner(
                  focusedDayId !== 'all' ? focusedDayId : trip.days[0]?.id
                )
              }
              className="tripmap-ai-btn flex-1 h-[38px] rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              AI 补全空档
            </button>
          </div>
        </>
      ) : (
        /* HOTELS COMPARISON VIEW (with sleek back-to-timeline header) */
        <>
          <div className="px-4 py-3 border-b border-[#eceef2] flex items-center justify-between gap-2 shrink-0 bg-white">
            <button
              type="button"
              onClick={() => setActiveTab('days')}
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#16181d] hover:text-[#1a6dff] transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              返回排程时间轴
            </button>
            <span className="text-xs text-[#5f6672] font-medium tabular-nums">
              住宿选址 ({hotels.length})
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            <div className="bg-[#f7f8fa] rounded-2xl p-3 text-xs text-[#363b45] space-y-1">
              <div className="font-semibold text-[#16181d] flex items-center gap-1.5">
                <HotelIcon className="w-3.5 h-3.5 text-[#8b5cf6]" />
                备选酒店位置对比
              </div>
              <p className="text-[11px] text-[#5f6672] leading-relaxed">
                开启 1km / 3km / 5km
                距离参考圈，自动测算每家酒店到必去景点的平均距离，选定后直接勾选入住晚数。
              </p>
            </div>

            {hotels.length === 0 ? (
              <div className="bg-[#f7f8fa] rounded-2xl p-6 text-center text-xs text-[#5f6672]">
                还没有添加候选酒店，点击下方「添加地点」搜索并加入备选酒店。
              </div>
            ) : (
              hotels.map((h) => {
                const m = hotelMetrics[h.id];
                const assignedDays = trip.days.filter(
                  (d) => d.stayHotelId === h.id
                );

                return (
                  <div
                    key={h.id}
                    className={`relative rounded-2xl border p-3.5 space-y-2.5 transition cursor-pointer bg-white ${
                      assignedDays.length > 0
                        ? 'border-[#1a6dff]/35 shadow-xs'
                        : 'border-[#eceef2] hover:border-[#d8dde6]'
                    }`}
                  >
                    <button
                      type="button"
                      data-card-select
                      aria-label={`在地图上查看${h.name}`}
                      className="absolute inset-0 cursor-pointer rounded-[inherit]"
                      onClick={() => onSelectPlace(h.id)}
                    />
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              assignedDays.length > 0
                                ? 'bg-[#1a6dff]/12 text-[#1a6dff]'
                                : 'bg-[#f7f8fa] text-[#5f6672]'
                            }`}
                          >
                            {assignedDays.length > 0
                              ? `已定连住 ${assignedDays.length} 晚`
                              : '备选对比'}
                          </span>
                          {m?.isBest && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 inline-flex items-center gap-1">
                              <Award className="w-3 h-3" /> 距景点最近
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-semibold text-[#16181d] mt-1.5 leading-snug">
                          {h.name}
                        </h4>
                        {h.address && (
                          <p className="text-[11px] text-[#5f6672] mt-0.5">
                            {h.address}
                          </p>
                        )}
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-semibold text-[#16181d] tabular-nums">
                          {h.cost ? `¥${h.cost}` : '待填价'}
                        </div>
                        <div className="text-[10px] text-[#9aa1ad]">每晚</div>
                      </div>
                    </div>

                    {coreSpots.length > 0 && m && (
                      <div className="grid grid-cols-2 gap-2 bg-[#f7f8fa] rounded-xl px-2.5 py-2 text-[11px]">
                        <div>
                          <span className="text-[#5f6672]">距必去平均 </span>
                          <span className="font-semibold text-[#16181d] tabular-nums">
                            {formatDistance(m.avgMeters)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#5f6672]">3km 内必去 </span>
                          <span className="font-semibold text-[#1a6dff] tabular-nums">
                            {m.within3km}/{coreSpots.length} 处
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="relative flex items-center justify-between gap-2 pt-0.5">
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
                              variant={active ? 'primary' : 'secondary'}
                              size="sm"
                              className="text-[11px] h-7 px-2.5 rounded-full"
                            >
                              {km}km
                            </Button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="relative pt-2 border-t border-[#eceef2] space-y-1.5">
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
                              variant={checked ? 'primary' : 'secondary'}
                              size="sm"
                              className="text-[11px] h-7 px-2.5 rounded-full gap-1"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor: checked
                                    ? '#ffffff'
                                    : d.color,
                                }}
                              />
                              D{d.dayNumber} 晚
                              {checked && <Check className="w-3 h-3" />}
                            </Button>
                          );
                        })}
                      </div>
                    </div>

                    {h.notes && (
                      <p className="text-[11px] text-[#5f6672] bg-[#f7f8fa] px-2.5 py-2 rounded-xl flex items-start gap-1.5">
                        <Lightbulb className="w-3.5 h-3.5 text-[#f59e0b] shrink-0 mt-0.5" />
                        <span>{h.notes}</span>
                      </p>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="border-t border-[#eceef2] px-4 py-3 flex items-center gap-2 shrink-0 bg-white">
            <button
              type="button"
              onClick={() => onTogglePoolColumn?.()}
              className={`flex-1 h-[38px] rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                showPoolColumn
                  ? 'bg-[#16181d] text-white'
                  : 'bg-[#f7f8fa] hover:bg-[#eef0f3] text-[#16181d]'
              }`}
            >
              <Plus className="w-4 h-4" />
              {showPoolColumn ? '收起地点池' : '添加酒店'}
            </button>
          </div>
        </>
      )}
    </Surface>
  );
};

/** Shows "start / end" stacked so ranges fit the narrow column; click to edit the raw text. */
function TimeSlotField({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <input
        type="text"
        // biome-ignore lint/a11y/noAutofocus: opened by an explicit click on the time label
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') setEditing(false);
        }}
        placeholder="09:00-10:30"
        aria-label={label}
        className="w-full min-w-0 bg-[#f7f8fa] text-[13px] font-semibold text-[#16181d] placeholder:text-[#c4c9d4] tabular-nums leading-tight rounded px-0.5 focus:outline-none"
      />
    );
  }

  const range = value.match(TIME_SLOT_RANGE);
  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      aria-label={`${label}：${value || '未设置'}，点击编辑`}
      className="block w-full rounded px-0.5 text-left tabular-nums leading-tight hover:bg-[#f7f8fa] cursor-text"
    >
      {range ? (
        <>
          <span className="block text-[13px] font-semibold text-[#16181d]">
            {range[1]}
          </span>
          <span className="block text-[12px] text-[#5f6672]">
            {range[2]}
          </span>
        </>
      ) : (
        <span
          className={`block text-[13px] font-semibold break-words line-clamp-2 ${
            value ? 'text-[#16181d]' : 'text-[#c4c9d4]'
          }`}
        >
          {value || '--:--'}
        </span>
      )}
    </button>
  );
}
