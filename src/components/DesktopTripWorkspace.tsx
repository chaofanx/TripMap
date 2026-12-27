import { Button, Dropdown, Spinner, ToggleButton } from '@heroui/react';
import {
  CalendarCheck2,
  CalendarDays,
  ChevronDown,
  Compass,
  FolderPlus,
  ListChecks,
  PanelLeftOpen,
  PlaneTakeoff,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import type React from 'react';
import { lazy, Suspense, useRef, useState } from 'react';
import type { PlacePoolSearchProps } from '@/components/PlacePoolPanel';
import { Segments } from '@/components/ui/ChoiceGroup';
import { CityCover } from '@/components/ui/CityCover';
import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { PersonAvatar } from '@/components/ui/PersonAvatar';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import type { AuthUser } from '@/services/authService';
import type {
  AmapConfig,
  PlaceItem,
  RouteSegment,
  TransportMode,
  TripBookingItem,
  TripChecklistGroup,
  TripDay,
  TripExpense,
  TripPlan,
  TripRole,
  TripSettlement,
  TripTransportLeg,
  TripWorkspaceTab,
} from '@/types/trip';
import { formatTripDateRange } from '@/utils/dayFormat';
import type { ExpensePrefill } from '@/utils/expense';
import { formatTripCitiesLabel, getTripCities } from '@/utils/geo';
import type { DayWeatherSummary } from '@/utils/scheduleGuard';
import { buildTripPath, type TripRouteSection } from '@/utils/tripRoute';

const RoutePreview = lazy(() => import('./RoutePreview'));
const TripMapCanvas = lazy(() =>
  import('./TripMapCanvas').then((m) => ({ default: m.TripMapCanvas }))
);
const PlanDrag = lazy(() =>
  import('./PlanDrag').then((m) => ({ default: m.PlanDrag }))
);
const PlacePoolPanel = lazy(() =>
  import('./PlacePoolPanel').then((m) => ({ default: m.PlacePoolPanel }))
);
const ItineraryWorkbench = lazy(() =>
  import('./ItineraryWorkbench').then((m) => ({
    default: m.ItineraryWorkbench,
  }))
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
const CostsView = lazy(() =>
  import('./CostsView').then((m) => ({ default: m.CostsView }))
);

interface DesktopTripWorkspaceProps {
  today: string;
  isTablet: boolean;
  trips: TripPlan[];
  tripRoles: Record<string, TripRole>;
  sharedTripIds: Set<string>;
  activeTrip: TripPlan;
  optimisticTrip: TripPlan;
  currentUser: AuthUser | null;
  config: AmapConfig;
  hasAmapKey: boolean;
  savingDb: boolean;
  dbSaveError: string | null;
  offlineBadge: React.ReactNode;
  saveNotice: React.ReactNode;
  routeSection: TripRouteSection;
  workspaceTab: TripWorkspaceTab;
  focusedDayId: string;
  selectedPlaceId: string | null;
  showPoolColumn: boolean;
  showWorkbenchColumn: boolean;
  pickMode: boolean;
  refreshingRoutes: boolean;
  assistantOpen: boolean;
  assistantRunning: boolean;
  weatherByDate: Record<string, DayWeatherSummary>;
  flyTarget: { lng: number; lat: number; zoom?: number; seq: number } | null;
  search: PlacePoolSearchProps;
  preview: { trip: TripPlan; day: TripDay; place?: PlaceItem } | null;
  undo: { before: TripDay; after: TripDay; places: PlaceItem[] } | null;
  onSetPreview: (v: { trip: TripPlan; day: TripDay; place?: PlaceItem } | null) => void;
  onSetUndo: (v: { before: TripDay; after: TripDay; places: PlaceItem[] } | null) => void;
  onNavigateHome: () => void;
  onNavigateToSection: (section: TripRouteSection) => void;
  onSwitchTrip: (tripId: string, nextPath: string) => void;
  onDeleteTrip: (tripId: string) => void;
  onImportJsonFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSetSelectedDayId: (id: string | null) => void;
  onSetSelectedPlaceId: (id: string | null) => void;
  onSetShowPoolColumn: React.Dispatch<React.SetStateAction<boolean>>;
  onSetShowWorkbenchColumn: React.Dispatch<React.SetStateAction<boolean>>;
  onSetPickMode: React.Dispatch<React.SetStateAction<boolean>>;
  onUpdateActiveTrip: (updater: (prev: TripPlan) => TripPlan) => void;
  onOpenNewTrip: () => void;
  onOpenTravelerModal: () => void;
  onOpenFlightModal: () => void;
  onOpenAiPlanner: (dayId?: string) => void;
  onToggleAssistant: () => void;
  onAskAssistant: (text: string) => void;
  onOpenPlanB: (dayId: string) => void;
  onOpenExportModal: () => void;
  onOpenAccountModal: () => void;
  onOpenBatchModal: () => void;
  onOpenEditPlace: (place: PlaceItem) => void;
  onOpenExpenseModal: (state: {
    expense: TripExpense | null;
    prefill?: ExpensePrefill | null;
  }) => void;
  onMapPickPoint: (lng: number, lat: number) => void;
  onQuickAddPlaceToDay: (placeId: string, dayId: string) => void;
  onDropItemToDay: (
    payload:
      | { type: 'pool_place'; placeId: string }
      | { type: 'day_stop'; fromDayId: string; stopId: string },
    targetDayId: string,
    targetIndex: number
  ) => void;
  onMoveStopOrder: (dayId: string, stopIndex: number, delta: -1 | 1) => void;
  onRemoveStop: (dayId: string, stopId: string) => void;
  onChangeSegmentMode: (
    dayId: string,
    segKey: string,
    fromPlaceId: string,
    toPlaceId: string,
    mode: TransportMode
  ) => void;
  onRefreshAllRealRoutes: () => void;
  onSetHotelAsDayEndpoint: (
    dayId: string,
    hotelId: string,
    position: 'start' | 'end'
  ) => void;
  onAddDay: () => void;
  onDeleteDay: (dayId: string) => void;
  onTogglePlaceVote: (placeId: string, wanted: boolean) => void;
  onToggleChecklistItem: (groupId: string, itemId: string, done: boolean) => void;
  onQuickRecordBookings: (items: TripBookingItem[]) => Promise<void>;
}

export function DesktopTripWorkspace({
  today,
  isTablet,
  trips,
  tripRoles,
  sharedTripIds,
  activeTrip,
  optimisticTrip,
  currentUser,
  config,
  hasAmapKey,
  savingDb,
  dbSaveError,
  offlineBadge,
  saveNotice,
  routeSection,
  workspaceTab,
  focusedDayId,
  selectedPlaceId,
  showPoolColumn,
  showWorkbenchColumn,
  pickMode,
  refreshingRoutes,
  assistantOpen,
  assistantRunning,
  weatherByDate,
  flyTarget,
  search,
  preview,
  undo,
  onSetPreview,
  onSetUndo,
  onNavigateHome,
  onNavigateToSection,
  onSwitchTrip,
  onDeleteTrip,
  onImportJsonFile,
  onSetSelectedDayId,
  onSetSelectedPlaceId,
  onSetShowPoolColumn,
  onSetShowWorkbenchColumn,
  onSetPickMode,
  onUpdateActiveTrip,
  onOpenNewTrip,
  onOpenTravelerModal,
  onOpenFlightModal,
  onOpenAiPlanner,
  onToggleAssistant,
  onAskAssistant,
  onOpenPlanB,
  onOpenExportModal,
  onOpenAccountModal,
  onOpenBatchModal,
  onOpenEditPlace,
  onOpenExpenseModal,
  onMapPickPoint,
  onQuickAddPlaceToDay,
  onDropItemToDay,
  onMoveStopOrder,
  onRemoveStop,
  onChangeSegmentMode,
  onRefreshAllRealRoutes,
  onSetHotelAsDayEndpoint,
  onAddDay,
  onDeleteDay,
  onTogglePlaceVote,
  onToggleChecklistItem,
  onQuickRecordBookings,
}: DesktopTripWorkspaceProps) {
  const headerImportInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingDeleteTrip, setPendingDeleteTrip] = useState<TripPlan | null>(null);

  const mapLeftInsetPx = showWorkbenchColumn ? (isTablet ? 364 : 410) + 16 : 0;
  // The open assistant docks on the right; page content and floating panels move out of its way.
  const assistantInsetPx = assistantOpen ? 400 : 0;
  const mapRightInsetPx = (!isTablet && showPoolColumn ? 300 + 16 : 0) + assistantInsetPx;
  const mapTopInsetPx = dbSaveError ? 112 : 76;

  const transportsCount =
    (activeTrip.outboundFlight ? 1 : 0) +
    (activeTrip.returnFlight ? 1 : 0) +
    (activeTrip.extraTransports?.length || 0);
  const bookedPlaceIds = new Set(
    (activeTrip.bookings || []).map((b) => b.placeId).filter(Boolean)
  );
  const pendingBookingsCount =
    (activeTrip.bookings || []).filter((b) => b.status === 'pending').length +
    activeTrip.places.filter(
      (p) => p.bookingRequired && !bookedPlaceIds.has(p.id)
    ).length;
  const remainingChecklistCount = (activeTrip.checklists || []).reduce(
    (sum, g) => sum + g.items.filter((i) => !i.done).length,
    0
  );
  const expensesCount = activeTrip.expenses?.length || 0;

  const workspaceTabs: Array<{
    id: TripWorkspaceTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'plan', label: '行程', icon: <Compass className="w-3.5 h-3.5" /> },
    {
      id: 'transports',
      label: '交通',
      icon: <PlaneTakeoff className="w-3.5 h-3.5" />,
      badge: transportsCount > 0 ? transportsCount : undefined,
    },
    {
      id: 'bookings',
      label: '预订',
      icon: <CalendarCheck2 className="w-3.5 h-3.5" />,
      badge: pendingBookingsCount > 0 ? pendingBookingsCount : undefined,
    },
    {
      id: 'lists',
      label: '清单',
      icon: <ListChecks className="w-3.5 h-3.5" />,
      badge: remainingChecklistCount > 0 ? remainingChecklistCount : undefined,
    },
    {
      id: 'costs',
      label: '费用',
      icon: <Wallet className="w-3.5 h-3.5" />,
      badge: expensesCount > 0 ? expensesCount : undefined,
    },
  ];

  const handleToggleHotelCircle = (placeId: string, km: number) =>
    onUpdateActiveTrip((prev) => ({
      ...prev,
      places: prev.places.map((p) => {
        if (p.id !== placeId) return p;
        const cur = p.radiusCircles || [];
        const next = cur.includes(km)
          ? cur.filter((x) => x !== km)
          : [...cur, km].sort();
        return { ...p, radiusCircles: next };
      }),
    }));

  const handleUpdateSegmentPatch = (
    dayId: string,
    segKey: string,
    patch: Partial<RouteSegment>
  ) =>
    onUpdateActiveTrip((prev) => ({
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
    }));

  return (
    <div className="tripmap-workspace tripmap-ambient-bg relative h-dvh w-screen overflow-hidden">
      <input
        ref={headerImportInputRef}
        type="file"
        accept=".json,application/json"
        onChange={onImportJsonFile}
        className="hidden"
      />

      {preview && preview.trip === activeTrip && (
        <Suspense fallback={null}>
          <RoutePreview
            trip={activeTrip}
            config={config}
            day={preview.day}
            place={preview.place}
            onClose={() => onSetPreview(null)}
            onApply={(after) => {
              const before = activeTrip.days.find((d) => d.id === after.id);
              if (!before) return;
              onUpdateActiveTrip((prev) =>
                prev !== activeTrip
                  ? prev
                  : {
                      ...prev,
                      days: prev.days.map((d) => (d === before ? after : d)),
                    }
              );
              onSetUndo({ before, after, places: activeTrip.places });
              onSetPreview(null);
              onSetSelectedDayId(after.id);
            }}
          />
        </Suspense>
      )}

      {workspaceTab === 'plan' &&
        undo &&
        activeTrip.places === undo.places &&
        activeTrip.days.includes(undo.after) && (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="absolute bottom-5 z-[800] bg-foreground px-4 py-2 text-sm text-background min-w-0 rounded-full shadow-lg"
            style={{
              right: `${mapRightInsetPx > 0 ? mapRightInsetPx + 64 : 68}px`,
            }}
            onPress={() => {
              onUpdateActiveTrip((prev) =>
                prev.places !== undo.places
                  ? prev
                  : {
                      ...prev,
                      days: prev.days.map((d) =>
                        d === undo.after ? undo.before : d
                      ),
                    }
              );
              onSetUndo(null);
            }}
          >
            撤销 D{undo.after.dayNumber} 路线调整
          </Button>
        )}

      {/* FULL-BLEED INTERACTIVE MAP CANVAS below 60px top bar */}
      <div
        className={
          workspaceTab === 'plan'
            ? 'absolute top-[60px] left-0 right-0 bottom-0 z-0'
            : 'hidden'
        }
      >
        <TripMapCanvas
          trip={activeTrip}
          focusedDayId={focusedDayId}
          selectedPlaceId={selectedPlaceId}
          flyTarget={flyTarget}
          pickMode={pickMode}
          leftInsetPx={mapLeftInsetPx}
          rightInsetPx={mapRightInsetPx}
          topInsetPx={0}
          onChangeFocusedDay={onSetSelectedDayId}
          onTogglePickMode={() => onSetPickMode((v) => !v)}
          onMapPickPoint={onMapPickPoint}
          onSelectPlace={onSetSelectedPlaceId}
          onEditPlace={onOpenEditPlace}
          onQuickAddToDay={onQuickAddPlaceToDay}
          onToggleHotelCircle={handleToggleHotelCircle}
        />
      </div>

      {/* FULL-BLEED FUSION 60PX FROSTED TOP BAR */}
      <header className="absolute top-0 left-0 right-0 z-[1200] flex flex-col pointer-events-none">
        <div className="tripmap-topbar pointer-events-auto h-[60px] px-[18px] flex items-center justify-between gap-3">
          {/* Left: CityCover + Trip Switcher */}
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            {offlineBadge}
            <Dropdown>
              <Button
                variant="ghost"
                size="sm"
                className="h-11 pl-1 pr-2 rounded-xl hover:bg-surface-secondary max-w-[260px] xl:max-w-[300px] gap-2.5"
              >
                <span className="w-9 h-9 rounded-[10px] overflow-hidden shrink-0 shadow-2xs">
                  <CityCover
                    seed={getTripCities(activeTrip)[0] || activeTrip.id}
                    city={getTripCities(activeTrip)[0]}
                  />
                </span>
                <span className="min-w-0 text-left flex flex-col leading-tight">
                  <span className="flex items-center gap-1 text-[15px] font-semibold text-foreground truncate">
                    <span className="truncate">{activeTrip.name}</span>
                    <ChevronDown className="size-3.5 text-subtle shrink-0" />
                  </span>
                  <span className="text-[12px] text-muted truncate mt-0.5 tabular-nums">
                    {formatTripDateRange(activeTrip.days)}
                    {' · '}
                    {activeTrip.travelers?.length || activeTrip.travelersCount}{' '}
                    人
                    {' · '}
                    <span
                      className={
                        savingDb
                          ? 'text-warning-soft-foreground'
                          : 'text-muted'
                      }
                    >
                      {savingDb ? '同步中' : '已同步'}
                    </span>
                  </span>
                </span>
              </Button>
              <Dropdown.Popover className="w-76 z-[1500]">
                <Dropdown.Menu aria-label="我的旅行方案与设置">
                  <Dropdown.Item id="manage" onAction={onNavigateHome}>
                    返回全部行程 ({trips.length})
                  </Dropdown.Item>
                  {trips.map((t) => (
                    <Dropdown.Item
                      key={t.id}
                      id={`trip:${t.id}`}
                      textValue={t.name}
                      className={
                        t.id === activeTrip.id
                          ? 'font-semibold text-accent'
                          : undefined
                      }
                      onAction={() =>
                        onSwitchTrip(t.id, buildTripPath(t.id, workspaceTab))
                      }
                    >
                      <div className="truncate">
                        <div>{t.name}</div>
                        <div className="text-xs text-muted">
                          {formatTripCitiesLabel(getTripCities(t))} ·{' '}
                          {t.days.length}天 · {t.places.length}个地点
                        </div>
                      </div>
                    </Dropdown.Item>
                  ))}
                  <Dropdown.Item
                    id="travelers"
                    textValue="同行人管理"
                    onAction={onOpenTravelerModal}
                  >
                    <Users className="size-4 text-accent" /> 同行人管理 (
                    {activeTrip.travelers?.length || activeTrip.travelersCount}{' '}
                    人)
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="new"
                    textValue="新建行程"
                    onAction={onOpenNewTrip}
                  >
                    <FolderPlus className="size-4" /> 新建行程
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="import"
                    textValue="导入行程文件"
                    onAction={() => headerImportInputRef.current?.click()}
                  >
                    <Upload className="size-4" /> 导入行程文件
                  </Dropdown.Item>
                  {trips.length > 1 &&
                    trips.some(
                      (t) => (tripRoles[t.id] ?? 'owner') === 'owner'
                    ) && (
                      <Dropdown.SubmenuTrigger>
                        <Dropdown.Item
                          id="delete"
                          textValue="删除行程"
                          variant="danger"
                        >
                          <Trash2 className="size-4" /> 删除行程
                          <Dropdown.SubmenuIndicator />
                        </Dropdown.Item>
                        <Dropdown.Popover className="z-[1501]">
                          <Dropdown.Menu aria-label="选择要删除的行程">
                            {trips
                              .filter(
                                (t) => (tripRoles[t.id] ?? 'owner') === 'owner'
                              )
                              .map((t) => (
                                <Dropdown.Item
                                  key={`delete:${t.id}`}
                                  id={`delete:${t.id}`}
                                  variant="danger"
                                  textValue={`删除 ${t.name}`}
                                  onAction={() => setPendingDeleteTrip(t)}
                                >
                                  <Trash2 className="size-4" /> 删除 {t.name}
                                </Dropdown.Item>
                              ))}
                          </Dropdown.Menu>
                        </Dropdown.Popover>
                      </Dropdown.SubmenuTrigger>
                    )}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>

          {/* Center: 5 Vertical Module Tabs */}
          <Segments
            label="行程功能视图切换"
            value={workspaceTab}
            onChange={(tab) => onNavigateToSection(tab)}
            className="flex gap-0.5 overflow-x-auto no-scrollbar"
          >
            {workspaceTabs.map((tab) => {
              const active = workspaceTab === tab.id;
              return (
                <ToggleButton
                  key={tab.id}
                  id={tab.id}
                  className="h-8 px-3.5 text-[13px] shrink-0"
                >
                  <span className={active ? 'text-accent' : 'text-subtle'}>
                    {tab.icon}
                  </span>
                  <span>{tab.label}</span>
                  {typeof tab.badge === 'number' && (
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full tabular-nums font-semibold ${
                        active
                          ? 'bg-accent-soft text-accent'
                          : 'bg-surface-tertiary text-muted'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </ToggleButton>
              );
            })}
          </Segments>

          {/* Right: Theme + AI Pill + Share CTA + Avatar */}
          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />

            <Button
              type="button"
              onPress={onToggleAssistant}
              variant="secondary"
              size="sm"
              className="tripmap-ai-pill h-[34px] px-3.5 text-[13px] font-medium flex gap-1.5"
              aria-label={assistantOpen ? '收起 AI 助手' : '打开 AI 助手'}
              aria-expanded={assistantOpen}
            >
              {assistantRunning ? (
                <Spinner aria-label="加载中" className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-accent" />
              )}
              <span className="hidden sm:inline">
                {assistantRunning ? 'AI 处理中' : 'AI 助手'}
              </span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              type="button"
              onPress={onOpenExportModal}
              aria-label={
                sharedTripIds.has(activeTrip.id)
                  ? '分享与导出行程单 · 当前已开启公开分享'
                  : '分享与导出行程单'
              }
              className="tripmap-dark-pill h-[34px] px-4 text-[13px] font-semibold flex gap-1.5"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">分享</span>
              {sharedTripIds.has(activeTrip.id) && (
                <span
                  className="w-1.5 h-1.5 rounded-full bg-success shrink-0"
                  title="当前已开启公开分享"
                />
              )}
            </Button>

            {currentUser && (
              <Button
                variant="ghost"
                isIconOnly
                size="sm"
                type="button"
                onPress={onOpenAccountModal}
                aria-label={`${currentUser.displayName} (@${currentUser.username}) · 账号与邀请管理`}
                className="w-[34px] h-[34px] p-0 rounded-full min-w-0 shrink-0"
              >
                <PersonAvatar
                  name={currentUser.displayName}
                  src={currentUser.avatarUrl}
                  color="#16181d"
                  className="size-[34px] rounded-full text-[13px]"
                />
              </Button>
            )}
          </div>
        </div>
        {saveNotice && (
          <div className="px-4 pt-2 pointer-events-auto">{saveNotice}</div>
        )}
      </header>

      {/* PLAN TAB: FLOATING LEFT SCHEDULE + FLOATING RIGHT CANDIDATE POOL */}
      {workspaceTab === 'plan' && (
        <PlanDrag onMove={onDropItemToDay}>
          {showPoolColumn && isTablet && (
            <button
              type="button"
              aria-label="关闭候选地点池"
              className="absolute inset-0 z-[1050] bg-black/25"
              onClick={() => onSetShowPoolColumn(false)}
            />
          )}

          {/* Left Floating Itinerary Workbench */}
          <div
            className="absolute bottom-4 left-4 z-[900] flex items-start pointer-events-none"
            style={{ top: `${mapTopInsetPx}px` }}
          >
            {showWorkbenchColumn ? (
              <div className="h-full shrink-0 pointer-events-auto">
                <ItineraryWorkbench
                  today={today}
                  weatherByDate={weatherByDate}
                  onOpenPlanB={onOpenPlanB}
                  trip={activeTrip}
                  focusedDayId={focusedDayId}
                  selectedPlaceId={selectedPlaceId}
                  showPoolColumn={showPoolColumn}
                  onTogglePoolColumn={() => onSetShowPoolColumn((v) => !v)}
                  onChangeFocusedDay={onSetSelectedDayId}
                  onSelectPlace={(pid) => onSetSelectedPlaceId(pid)}
                  onEditPlace={onOpenEditPlace}
                  onInsert={(place, day) =>
                    onSetPreview({ trip: activeTrip, place, day })
                  }
                  onOptimize={(day) => onSetPreview({ trip: activeTrip, day })}
                  onAddDay={onAddDay}
                  onDeleteDay={onDeleteDay}
                  onUpdateDayMeta={(dayId, patch) =>
                    onUpdateActiveTrip((prev) => ({
                      ...prev,
                      days: prev.days.map((d) =>
                        d.id === dayId ? { ...d, ...patch } : d
                      ),
                    }))
                  }
                  onDropItemToDay={onDropItemToDay}
                  onMoveStopOrder={onMoveStopOrder}
                  onRemoveStop={onRemoveStop}
                  onUpdateStopTimeSlot={(dayId, stopId, timeSlot) =>
                    onUpdateActiveTrip((prev) => ({
                      ...prev,
                      days: prev.days.map((d) =>
                        d.id === dayId
                          ? {
                              ...d,
                              stops: d.stops.map((s) =>
                                s.id === stopId
                                  ? { ...s, timeSlot, aiPlanned: false }
                                  : s
                              ),
                            }
                          : d
                      ),
                    }))
                  }
                  onChangeSegmentMode={onChangeSegmentMode}
                  onUpdateSegmentPatch={handleUpdateSegmentPatch}
                  onRefreshAllRealRoutes={onRefreshAllRealRoutes}
                  refreshingRoutes={refreshingRoutes}
                  hasAmapKey={hasAmapKey}
                  onToggleHotelCircle={handleToggleHotelCircle}
                  onSetHotelAsDayEndpoint={onSetHotelAsDayEndpoint}
                  config={config}
                  onOpenFlightManager={onOpenFlightModal}
                  onOpenAiPlanner={onOpenAiPlanner}
                  onOpenAddExpense={(prefill) =>
                    onOpenExpenseModal({
                      expense: null,
                      prefill: prefill || null,
                    })
                  }
                  onOpenEditExpense={(expense) =>
                    onOpenExpenseModal({ expense, prefill: null })
                  }
                  onOpenCostsTab={() => onNavigateToSection('costs')}
                  onOpenHotelCompare={() => onNavigateToSection('hotels')}
                  onCollapse={() => onSetShowWorkbenchColumn(false)}
                />
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onPress={() => onSetShowWorkbenchColumn(true)}
                aria-label="展开每日排程面板"
                className="tm-glass pointer-events-auto px-3 py-2 text-xs font-semibold text-foreground inline-flex items-center gap-1.5 min-w-0"
              >
                <PanelLeftOpen className="w-4 h-4 text-accent" />
                <CalendarDays className="w-3.5 h-3.5 text-accent" />
                <span>展开排程</span>
              </Button>
            )}
          </div>

          {/* Right Floating Place Candidate Pool */}
          {showPoolColumn && (
            <div
              className="absolute bottom-4 z-[900] flex items-start pointer-events-none"
              style={{
                top: `${mapTopInsetPx}px`,
                right: `${16 + assistantInsetPx}px`,
              }}
            >
              <div
                className={
                  isTablet
                    ? 'fixed bottom-4 z-[1100] pointer-events-auto'
                    : 'h-full shrink-0 pointer-events-auto'
                }
                style={
                  isTablet
                    ? {
                        top: `${mapTopInsetPx}px`,
                        right: `${16 + assistantInsetPx}px`,
                      }
                    : undefined
                }
              >
                <PlacePoolPanel
                  placeVotes={optimisticTrip.placeVotes}
                  travelers={activeTrip.travelers}
                  currentUserId={currentUser?.id}
                  onTogglePlaceVote={onTogglePlaceVote}
                  places={activeTrip.places}
                  days={activeTrip.days}
                  focusedDayId={focusedDayId}
                  selectedPlaceId={selectedPlaceId}
                  pickMode={pickMode}
                  onCollapse={() => onSetShowPoolColumn(false)}
                  onTogglePickMode={() => onSetPickMode((v) => !v)}
                  search={search}
                  onSelectPlace={(pid) => onSetSelectedPlaceId(pid)}
                  onEditPlace={onOpenEditPlace}
                  onTogglePriority={(placeId) =>
                    onUpdateActiveTrip((prev) => ({
                      ...prev,
                      places: prev.places.map((p) =>
                        p.id === placeId
                          ? {
                              ...p,
                              priority:
                                p.priority === 'confirmed'
                                  ? 'candidate'
                                  : 'confirmed',
                            }
                          : p
                      ),
                    }))
                  }
                  onInsert={(place, day) =>
                    onSetPreview({ trip: activeTrip, place, day })
                  }
                  onAddPlaceToDay={onQuickAddPlaceToDay}
                  onOpenBatchModal={onOpenBatchModal}
                />
              </div>
            </div>
          )}
        </PlanDrag>
      )}

      {/* DEDICATED VERTICAL MODULE VIEWS */}
      {workspaceTab !== 'plan' && (
        <main
          className="absolute inset-0 z-[500] overflow-y-auto"
          style={{
            paddingTop: `${mapTopInsetPx}px`,
            paddingRight: `${assistantInsetPx}px`,
          }}
        >
          <Suspense
            fallback={
              <div className="h-64 flex items-center justify-center text-muted gap-2 text-sm">
                <Spinner aria-label="加载中" className="w-4 h-4 text-accent" />
                正在加载视图…
              </div>
            }
          >
            {workspaceTab === 'transports' && (
              <TransportsView
                trip={activeTrip}
                hasAmapKey={hasAmapKey}
                refreshingRoutes={refreshingRoutes}
                onOpenFlightManager={onOpenFlightModal}
                onSaveExtraTransports={(extraTransports: TripTransportLeg[]) =>
                  onUpdateActiveTrip((prev) => ({ ...prev, extraTransports }))
                }
                onUpdateSegmentPatch={handleUpdateSegmentPatch}
                onRefreshAllRealRoutes={onRefreshAllRealRoutes}
                onOpenAddExpense={(prefill) =>
                  onOpenExpenseModal({
                    expense: null,
                    prefill: prefill || null,
                  })
                }
                onJumpToDay={(dayId) => {
                  onSetSelectedDayId(dayId);
                  onNavigateToSection('plan');
                }}
              />
            )}

            {workspaceTab === 'bookings' && (
              <BookingsView
                trip={activeTrip}
                initialSubView={
                  routeSection === 'hotels' ? 'hotels' : 'bookings'
                }
                onChangeSubView={(sub) =>
                  onNavigateToSection(sub === 'hotels' ? 'hotels' : 'bookings')
                }
                onSaveBookings={(bookings: TripBookingItem[]) =>
                  onUpdateActiveTrip((prev) => ({ ...prev, bookings }))
                }
                onUpdateDayMeta={(dayId, patch) =>
                  onUpdateActiveTrip((prev) => ({
                    ...prev,
                    days: prev.days.map((d) =>
                      d.id === dayId ? { ...d, ...patch } : d
                    ),
                  }))
                }
                onToggleHotelCircle={handleToggleHotelCircle}
                onEditPlace={onOpenEditPlace}
                onOpenFlightManager={onOpenFlightModal}
                onOpenAddExpense={(prefill) =>
                  onOpenExpenseModal({
                    expense: null,
                    prefill: prefill || null,
                  })
                }
                onQuickRecordBookings={onQuickRecordBookings}
                onSelectPlaceOnMap={(placeId) => {
                  onSetSelectedPlaceId(placeId);
                  onNavigateToSection('plan');
                }}
              />
            )}

            {workspaceTab === 'lists' && (
              <ListsView
                onToggleChecklistItem={onToggleChecklistItem}
                onAskAssistant={onAskAssistant}
                trip={optimisticTrip}
                currentUserId={currentUser?.id}
                onSaveChecklists={(checklists: TripChecklistGroup[]) =>
                  onUpdateActiveTrip((prev) => ({ ...prev, checklists }))
                }
              />
            )}

            {workspaceTab === 'costs' && (
              <CostsView
                trip={activeTrip}
                currentUser={
                  currentUser
                    ? {
                        id: currentUser.id,
                        displayName: currentUser.displayName,
                      }
                    : null
                }
                onExchange={(exchange) =>
                  onUpdateActiveTrip((prev) => ({ ...prev, exchange }))
                }
                onAddSettlement={(settlement: TripSettlement) =>
                  onUpdateActiveTrip((prev) => ({
                    ...prev,
                    settlements: [settlement, ...(prev.settlements || [])],
                  }))
                }
                onRemoveSettlement={(settlementId: string) =>
                  onUpdateActiveTrip((prev) => ({
                    ...prev,
                    settlements: (prev.settlements || []).filter(
                      (s) => s.id !== settlementId
                    ),
                  }))
                }
                onOpenAddExpense={(prefill) =>
                  onOpenExpenseModal({
                    expense: null,
                    prefill: prefill || null,
                  })
                }
                onOpenEditExpense={(expense) =>
                  onOpenExpenseModal({ expense, prefill: null })
                }
                onSelectPlace={(placeId) => {
                  onSetSelectedPlaceId(placeId);
                  onNavigateToSection('plan');
                }}
                onOpenTravelerManager={onOpenTravelerModal}
                onQuickImportBookings={onQuickRecordBookings}
              />
            )}
          </Suspense>
        </main>
      )}

      {/* Confirm delete trip from top-bar switcher */}
      <ConfirmAction
        open={Boolean(pendingDeleteTrip)}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteTrip(null);
        }}
        title="删除行程"
        description={`确定永久删除行程「${pendingDeleteTrip?.name ?? ''}」及其所有地点、排程与账单？此操作不可撤销。`}
        action="确认删除"
        onConfirm={() => {
          if (pendingDeleteTrip) {
            onDeleteTrip(pendingDeleteTrip.id);
            setPendingDeleteTrip(null);
          }
        }}
      />
    </div>
  );
}
