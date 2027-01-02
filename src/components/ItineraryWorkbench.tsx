'use client';

import { Button, Disclosure, Dropdown, Input, Label, Separator, Surface, ToggleButton } from '@heroui/react';
import { RatioMeter } from '@/components/ui/RatioMeter';
import { TripDateField } from '@/components/ui/ScheduleFields';
import { ChoiceGroup } from '@/components/ui/ChoiceGroup';
import { DayTabs } from './DayTabs';
import {
  ArrowDown,
  ArrowUp,
  BedDouble,
  Ellipsis,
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
  TransportIcon,
} from '@/components/icons/TripIcons';
import { AddDayButton, DeleteDayButton } from '@/components/DayActions';
import { Option, TripSelect } from '@/components/ui/Select';
import {
  assessDayWorkload,
  CATEGORY_META,
  TRANSPORT_META,
} from '../constants/ui';
import { lookupFlightSchedule } from '../services/flightService';
import { isLlmConfigured } from '../services/llmService';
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
import { formatDuration } from '../utils/geo';
import {
  formatCompactDuration,
  summarizeDay,
  TIME_SLOT_RANGE,
} from '../utils/dayFormat';
import { ledgerTotal } from '../utils/ledger';
import { promotionIndex } from '../utils/routePreview';
import {
  assessStopScheduleRisks,
  type DayWeatherSummary,
} from '../utils/scheduleGuard';
import dynamic from 'next/dynamic';
import { DayHeaderSummary } from './timeline/DayHeaderSummary';
import { StopRiskBadges } from './timeline/StopRiskBadges';
import { DayList, StopRow } from './PlanDrag';
import { useJevDayRisks } from '@/hooks/useJevDayRisks';

const DayInspectModal = dynamic(() => import('./DayInspectModal'), { ssr: false });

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
  onOpenAiPlanner: (dayId?: string, task?: 'events' | 'inspect') => void;
  onOpenAddExpense: (prefill?: ExpensePrefill) => void;
  onOpenEditExpense?: (expense: TripExpense) => void;
  onOpenCostsTab?: () => void;
  onOpenHotelCompare?: () => void;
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
  onOpenHotelCompare,
  onCollapse,
}) => {
  const [expandedSegKey, setExpandedSegKey] = useState<string | null>(null);
  const [expandedToolsDayId, setExpandedToolsDayId] = useState<string | null>(
    null
  );
  const [inspectDayModal, setInspectDayModal] = useState<TripDay | null>(null);
  const jevRisksByStopId = useJevDayRisks({
    trip,
    focusedDayId,
    weatherByDate,
    enabled: Boolean(config.jevApiKeyConfigured),
  });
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
    <Surface className="tripmap-map-float w-full flex-1 min-h-0 rounded-none lg:rounded-[24px] flex flex-col overflow-hidden">
          <DayTabs
            days={trip.days}
            focusedDayId={focusedDayId}
            onChange={onChangeFocusedDay}
            className="flex-1 min-h-0 gap-0"
            headerClassName="tm-glass-bar px-3.5 pt-3.5 pb-1.5 shrink-0 flex items-center gap-1.5"
            panelClassName="flex-1 overflow-y-auto pb-3 space-y-2"
            headerExtra={(
              <>
                <AddDayButton trip={trip} onConfirm={onAddDay} />
                {onCollapse && (
                  <Button
                    isIconOnly
                    type="button"
                    variant="ghost"
                    onPress={onCollapse}
                    aria-label="收起排程面板"
                    className="hidden! lg:flex! h-[38px] w-[30px] rounded-xl text-subtle hover:text-foreground hover:bg-surface-secondary shrink-0"
                  >
                    <PanelLeftClose className="w-4 h-4" />
                  </Button>
                )}
              </>
            )}
          >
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
                    visibleIdx > 0 ? 'pt-3 border-t border-hairline' : ''
                  }
                >
                  <Disclosure isExpanded={toolsOpen} onExpandedChange={open => setExpandedToolsDayId(open ? day.id : null)}>
                    <DayHeaderSummary
                      day={day}
                      showColorDot={visibleDays.length > 1}
                      visitMins={visitMins}
                      transitMins={transitMins}
                      dayCostPerPerson={dayCostPerPerson}
                      weather={weatherByDate[day.date]}
                      toolsOpen={toolsOpen}
                      toolsLabel="当日设置与路线工具"
                      showTitleAndHotel={!toolsOpen}
                      tonightHotel={tonightHotel}
                    />

                    {/* Collapsible Day Settings & Route Tools Drawer */}
                    <Disclosure.Content>
                      {toolsOpen && (
                        <div className="mx-4 mb-2.5 p-3 rounded-2xl bg-surface-secondary border border-hairline space-y-2.5 text-xs">
                          <div className="grid grid-cols-[minmax(0,1fr)_138px] gap-2">
                            <Input
                              type="text"
                              value={day.title}
                              onChange={(e) =>
                                onUpdateDayMeta(day.id, { title: e.target.value })
                              }
                              placeholder="当日主题..."
                              className="text-xs font-medium bg-surface"
                            />
                            <TripDateField label={`第 ${day.dayNumber} 天日期`} value={day.date}
                              onChange={date => onUpdateDayMeta(day.id, { date })} />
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
                              <Route className="w-3 h-3 text-accent" /> 优化路线
                            </Button>
                            {config.qianfanApiKeyConfigured && isLlmConfigured(config) && (
                              <>
                                <Button variant="secondary" size="sm" type="button" className="h-7 px-2.5 text-[11px] rounded-full"
                                  onPress={() => onOpenAiPlanner(day.id, 'events')}>发现附近活动</Button>
                                <Button variant="secondary" size="sm" type="button" className="h-7 px-2.5 text-[11px] rounded-full"
                                  onPress={() => onOpenAiPlanner(day.id, 'inspect')}>行程巡检</Button>
                              </>
                            )}
                            {config.qianfanApiKeyConfigured && config.jevApiKeyConfigured && !isLlmConfigured(config) && (
                              <Button variant="secondary" size="sm" type="button" className="h-7 px-2.5 text-[11px] rounded-full"
                                onPress={() => setInspectDayModal(day)}>快速巡检</Button>
                            )}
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
                                <BulletTrainIcon className="w-3 h-3 text-accent" />
                              ) : (
                                <FlightIcon className="w-3 h-3 text-accent" />
                              )}
                              往返大交通
                            </Button>
                            {onOpenHotelCompare && (
                              <Button
                                variant="secondary"
                                size="sm"
                                type="button"
                                onPress={onOpenHotelCompare}
                                className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                              >
                                <BedDouble className="w-3 h-3 text-[#8b5cf6]" />
                                住宿选址 ({hotels.length})
                              </Button>
                            )}
                            <Button
                              variant="secondary"
                              size="sm"
                              type="button"
                              onPress={() => onOpenAddExpense()}
                              className="h-7 px-2.5 text-[11px] rounded-full gap-1"
                            >
                              <Plus className="w-3 h-3 text-success" /> 记一笔
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              type="button"
                              onPress={() => onOpenCostsTab?.()}
                              className="h-7 px-2.5 text-[11px] rounded-full gap-1 tabular-nums"
                            >
                              <Wallet className="w-3 h-3 text-muted" />
                              {unit(trip.exchange?.currency)}
                              {formatMoney(
                                actualExpenseTotal > 0
                                  ? actualExpenseTotal
                                  : budgetEstimate.grandTotal
                              )}
                            </Button>
                            {trip.days.length > 1 && (
                              <DeleteDayButton dayNumber={day.dayNumber} onConfirm={() => onDeleteDay(day.id)} />
                            )}
                          </div>

                          {/* Anti-Burnout Workload Meter */}
                          <div className="tm-inset rounded-xl p-2.5">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-semibold text-foreground flex items-center gap-1.5">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: workload.barColor }}
                                />
                                {workload.badge}
                              </span>
                              <span className="text-muted tabular-nums">
                                玩 {formatDuration(visitMins)} + 路途{' '}
                                {formatDuration(transitMins)}
                              </span>
                            </div>
                            <RatioMeter label="行程强度" percent={workload.percent} color={workload.barColor} track="h-1.5 bg-surface-tertiary" className="my-1.5" />
                            <p className="text-[11px] text-muted">
                              {workload.advice}
                            </p>
                          </div>

                          {/* Stay Hotel Selector & Endpoints */}
                          <div className="tm-inset rounded-xl p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-muted flex items-center gap-1 shrink-0">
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
                              <div className="text-[11px] font-medium px-2 py-1 rounded-lg bg-warning-soft text-warning-soft-foreground">
                                换酒店日：{prevHotel.name} → {tonightHotel.name}
                              </div>
                            )}
                            {isSameMultiNight && tonightHotel && (
                              <div className="text-[11px] text-muted">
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
                              <Luggage className="w-3.5 h-3.5 text-subtle shrink-0" />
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
                          <div className="tm-inset rounded-xl p-2.5 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <strong className="shrink-0 text-[11px] text-muted">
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
                              <p className="text-[11px] text-warning-soft-foreground">
                                返程酒店前的路段不可拆分，已保留备选。
                              </p>
                            )}
                            {day.alternativeIds?.map((id) => (
                              <div
                                key={id}
                                className="flex items-center gap-1.5 text-[11px] text-accent-soft-foreground"
                              >
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  type="button"
                                  className="block min-w-0 flex-1 truncate text-left font-semibold h-6 px-1"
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
                                  className="h-6 px-1.5 text-[11px] text-muted"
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

                          <div className="flex items-center gap-1.5 tm-inset rounded-xl px-2.5 py-1.5">
                            <StickyNote className="w-3.5 h-3.5 text-subtle shrink-0" />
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
                    </Disclosure.Content>
                  </Disclosure>

                  {/* Two-Column Vertical Journey Timeline */}
                  <div className="px-3.5 pb-1">
                    <DayList dayId={day.id} stops={day.stops}>
                      {day.stops.length === 0 ? (
                        <div className="border-2 border-dashed border-hairline rounded-2xl p-6 text-center text-[13px] text-subtle">
                          点击下方「添加地点」从候选池加入 第 {day.dayNumber}{' '}
                          天
                        </div>
                      ) : (
                        day.stops.map((stop, idx) => {
                          const place = placeById[stop.placeId];
                          if (!place) return null;
                          const localRisks = assessStopScheduleRisks({
                            day,
                            stop,
                            place,
                            weather: weatherByDate[day.date],
                          });
                          const seenKinds = new Set(localRisks.map((r) => r.kind));
                          const risks = [
                            ...localRisks,
                            ...(jevRisksByStopId[stop.id] ?? []).filter((r) => !seenKinds.has(r.kind)),
                          ];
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
                                    <div className="text-[11px] text-subtle mt-0.5 px-0.5 tabular-nums">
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
                                  <span
                                    aria-hidden="true"
                                    className="absolute -left-[5px] top-[19px] w-3 h-3 rounded-full border-[2.5px] border-white z-10"
                                    style={{
                                      backgroundColor: day.color,
                                      boxShadow: `0 0 0 1px ${day.color}66`,
                                    }}
                                  />

                                  <div
                                    className={`group relative flex items-center gap-3 p-2.5 rounded-2xl transition cursor-pointer ${
                                      isSelected ? '' : 'hover:bg-surface-secondary'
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

                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-start gap-1.5 min-w-0">
                                        <span
                                          title={place.name}
                                          className="text-[15px] font-semibold text-foreground break-words leading-snug min-w-0"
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
                                          <Lock className="mt-[5px] w-3 h-3 text-accent shrink-0" />
                                        )}
                                      </div>
                                      <p
                                        title={subtitle}
                                        className="flex items-baseline gap-1.5 min-w-0 text-[12.5px] text-muted mt-0.5 leading-snug"
                                      >
                                        <span
                                          className={`shrink-0 font-semibold tabular-nums ${
                                            place.cost > 0
                                              ? 'text-foreground'
                                              : 'text-subtle'
                                          }`}
                                        >
                                          {place.cost > 0
                                            ? `¥${place.cost}`
                                            : '免费'}
                                        </span>
                                        <span className="text-subtle/70">·</span>
                                        <span className="truncate">{subtitle}</span>
                                      </p>
                                      <StopRiskBadges place={{ ...place, bookingRequired: false }} risks={risks} />
                                    </div>

                                    {/* Right: actions live in a fixed-width menu so hover never reflows or covers content */}
                                    <div className="relative z-10 shrink-0 self-start">
                                      <Dropdown>
                                        <Button
                                          isIconOnly
                                          size="sm"
                                          variant="ghost"
                                          aria-label={`${place.name}更多操作`}
                                          className="-mr-1 size-6 min-w-6 text-muted opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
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
                                  <Disclosure isExpanded={isSegExpanded}
                                    onExpandedChange={open => setExpandedSegKey(open ? `${day.id}_${segKey}` : null)}
                                    className="border-l-2 border-dashed ml-1.5 py-1.5 pl-5 space-y-2"
                                    style={{ borderColor: `${day.color}55` }}
                                  >
                                    <Disclosure.Trigger type="button"
                                      className="inline-flex items-center gap-1.5 text-xs text-muted bg-surface-secondary hover:bg-surface-tertiary px-2.5 py-1 rounded-full transition cursor-pointer max-w-full"
                                    >
                                      <TransportIcon
                                        mode={seg.mode}
                                        className="w-3.5 h-3.5 text-muted shrink-0"
                                      />
                                      <span className="truncate">
                                        {seg.transportNote ||
                                          TRANSPORT_META[seg.mode].short}
                                      </span>
                                      <span className="text-subtle/70">·</span>
                                      <span className="font-semibold text-foreground tabular-nums shrink-0">
                                        {formatDuration(seg.durationMinutes)}
                                      </span>
                                      {seg.cost > 0 && (
                                        <span className="text-accent font-semibold tabular-nums shrink-0">
                                          ¥{seg.cost}
                                        </span>
                                      )}
                                    </Disclosure.Trigger>

                                    <Disclosure.Content>
                                      {isSegExpanded && (
                                        <div className="bg-surface-secondary rounded-2xl p-2.5 space-y-2 border border-hairline text-xs mr-1">
                                          <ChoiceGroup label="交通方式" value={seg.mode} className="gap-0.5 p-0.5 rounded-full tm-inset"
                                            onChange={mode => onChangeSegmentMode(day.id, segKey, stop.placeId, nextStop.placeId, mode)}>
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
                                                <ToggleButton key={m} id={m} variant="ghost"
                                                  aria-label={tm.label}
                                                  className={`h-7 px-0 inline-flex items-center justify-center gap-1 rounded-full transition cursor-pointer ${
                                                    active
                                                      ? 'bg-accent-soft text-accent px-2.5 py-1 text-[11px] font-semibold'
                                                      : 'w-7 h-7 text-subtle hover:text-foreground hover:bg-surface-secondary'
                                                  }`}
                                                >
                                                  <TransportIcon
                                                    mode={m}
                                                    className="w-3.5 h-3.5 shrink-0"
                                                  />
                                                  {active && (
                                                    <span>{tm.short}</span>
                                                  )}
                                                </ToggleButton>
                                              );
                                            })}
                                          </ChoiceGroup>

                                          <div className="grid grid-cols-2 gap-2">
                                            <div>
                                              <label
                                                htmlFor={`segment-duration-${segKey}`}
                                                className="block text-[10px] font-semibold text-muted mb-0.5"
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
                                                className="w-full px-2 text-xs bg-surface"
                                              />
                                            </div>
                                            <div>
                                              <label
                                                htmlFor={`segment-cost-${segKey}`}
                                                className="block text-[10px] font-semibold text-muted mb-0.5"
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
                                                className="w-full px-2 text-xs bg-surface"
                                              />
                                            </div>
                                          </div>

                                          <div>
                                            <label
                                              htmlFor={`segment-note-${segKey}`}
                                              className="block text-[10px] font-semibold text-muted mb-0.5"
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
                                                className="flex-1 px-2 text-xs bg-surface"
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
                                                      ? 'bg-violet-500/10 hover:bg-violet-500/15 text-violet-700 dark:text-violet-300'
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
                                    </Disclosure.Content>
                                  </Disclosure>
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
          </DayTabs>

          {/* Bottom Sticky Two-Button Action Bar */}
          <div className="border-t px-4 py-3 flex items-center gap-2 shrink-0 tm-glass-bar">
            <Button variant="ghost"
              type="button"
              onPress={() => onTogglePoolColumn?.()}
              className={`px-0 flex-1 h-[38px] rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                showPoolColumn
                  ? 'bg-foreground text-background'
                  : 'bg-surface-secondary hover:bg-surface-tertiary text-foreground'
              }`}
            >
              <Plus className="w-4 h-4" />
              {showPoolColumn ? '收起地点池' : '添加地点'}
            </Button>

            <Button variant="ghost"
              type="button"
              onPress={() =>
                onOpenAiPlanner(
                  focusedDayId !== 'all' ? focusedDayId : trip.days[0]?.id
                )
              }
              className="px-0 tripmap-ai-btn flex-1 h-[38px] rounded-xl text-[13px] font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              AI 补全空档
            </Button>
          </div>
      {inspectDayModal && (
        <DayInspectModal
          trip={trip}
          day={inspectDayModal}
          onClose={() => setInspectDayModal(null)}
        />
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
      <Input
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
        className="w-full min-w-0 bg-surface-secondary text-[13px] font-semibold text-foreground placeholder:text-subtle tabular-nums leading-tight rounded px-0.5 focus:outline-none"
      />
    );
  }

  const range = value.match(TIME_SLOT_RANGE);
  return (
    <Button variant="ghost"
      type="button"
      onPress={() => setEditing(true)}
      aria-label={`${label}：${value || '未设置'}，点击编辑`}
      className="block h-auto w-full whitespace-normal rounded px-0.5 text-left tabular-nums leading-tight hover:bg-surface-secondary cursor-text"
    >
      {range ? (
        <>
          <span className="block text-[13px] font-semibold text-foreground">
            {range[1]}
          </span>
          <span className="block text-[12px] text-muted">
            {range[2]}
          </span>
        </>
      ) : (
        <span
          className={`block text-[13px] font-semibold break-words line-clamp-2 ${
            value ? 'text-foreground' : 'text-subtle/70'
          }`}
        >
          {value || '--:--'}
        </span>
      )}
    </Button>
  );
}
