'use client';

import { Button, toast } from '@heroui/react';
import { CalendarDays, PanelLeftOpen } from 'lucide-react';
import { NextStopCard } from '@/components/NextStopCard';
import { unit } from '@/types/currency';
import { ledgerTotal } from '@/utils/ledger';
import { beijingTime } from '@/utils/nextStop';
import { type PlanBPreset, planBPresets } from '@/utils/planning';
import { resolveFocusedDayId, tripPhase } from '@/utils/tripPhase';
import { isPlainLeftClick, navigateTripUrl, normalizePlanPane } from '@/utils/tripRoute';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ItineraryWorkbench } from '@/components/ItineraryWorkbench';
import { PlacePoolPanel, type PlacePoolSearchProps } from '@/components/PlacePoolPanel';
import { PlanDrag } from '@/components/PlanDrag';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { usePoiSearch } from '@/hooks/usePoiSearch';
import type { PlaceItem, RouteSegment, TripDay, TripPlan } from '@/types/trip';
import { buildAmapNavUrl } from '@/utils/geo';

const RoutePreview = dynamic(() => import('@/components/RoutePreview'), { ssr: false });

const TripMapCanvas = dynamic(
  () => import('@/components/TripMapCanvas').then((m) => ({ default: m.TripMapCanvas })),
  {
    ssr: false,
    loading: () => (
      <div className="w-full h-full flex items-center justify-center text-xs text-muted bg-surface-secondary">
        正在加载地图…
      </div>
    ),
  }
);

const DESKTOP_MEDIA = '(min-width: 1024px)';

function subscribeDesktop(onChange: () => void) {
  const mql = window.matchMedia(DESKTOP_MEDIA);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

function getIsDesktop() {
  return window.matchMedia(DESKTOP_MEDIA).matches;
}

export function PlanWorkspaceIsland() {
  const ws = useTripWorkspace();
  const searchParams = useSearchParams();
  const isDesktop = useSyncExternalStore(subscribeDesktop, getIsDesktop, () => true);
  const { trip, config, tripActions, weather: { tripCities, weatherByDate, today } } = ws;
  const tripBase = `/trip/${encodeURIComponent(trip.id)}`;
  const mobilePane = normalizePlanPane(searchParams.get('pane'));
  const showPoolColumn = mobilePane === 'pool';
  const [collapsed, setCollapsed] = useState(false);
  const leftInsetPx = isDesktop && !collapsed ? 410 + 16 : 0;
  const rightInsetPx = isDesktop ? (showPoolColumn ? 320 + 16 : 0) + (ws.assistantOpen ? 400 : 0) : 0;
  const [pickMode, setPickMode] = useState(false);
  const [preview, setPreview] = useState<{ trip: TripPlan; day: TripDay; place?: PlaceItem } | null>(null);
  const [undo, setUndo] = useState<{ before: TripDay; after: TripDay; places: PlaceItem[] } | null>(null);
  const focusedDayId = resolveFocusedDayId(trip.days, ws.selectedDayId);
  const phase = tripPhase(trip.days, today);
  const current = phase.kind === 'road' ? phase.current : undefined;
  const { setSelectedDayId } = ws;
  useEffect(() => {
    if (ws.selectedDayId === null && current && window.matchMedia('(width < 64rem)').matches) {
      setSelectedDayId(current.id);
    }
  }, [current, ws.selectedDayId, setSelectedDayId]);

  function showPane(next: 'pool' | 'map' | 'schedule') {
    navigateTripUrl(next === 'schedule' ? `${tripBase}/plan` : `${tripBase}/plan?pane=${next}`, { replace: true });
  }

  function openPlanB(dayId: string, preset?: PlanBPreset) {
    const day = trip.days.find(d => d.id === dayId);
    if (!day) return;
    const { minutes } = beijingTime(Date.now());
    const time = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
    const weather = weatherByDate[day.date];
    ws.openAssistant({
      text: [
        `Plan B：请调整 Day ${day.dayNumber}（${day.date}）的剩余行程，从现在 ${time} 开始安排，仅重排未到达且未锁定的站点。`,
        preset ? planBPresets[preset].note : '',
        weather ? `当日天气：${weather.dayWeather}，${weather.nightTemp ?? '?'}~${weather.dayTemp ?? '?'}℃。` : '',
      ].join(''),
      send: true,
    });
  }

  const poiSearch = usePoiSearch({ activeTrip: trip, tripCities, config, updateActiveTrip: ws.updateTrip });

  const handleToggleVote = (placeId: string, wanted: boolean) => {
    void ws.applyMicroChange({
      kind: 'place_vote',
      tripId: trip.id,
      placeId,
      wanted,
    });
  };

  const handleTogglePriority = (placeId: string) => {
    ws.updateTrip((prev) => ({
      ...prev,
      places: prev.places.map((p) =>
        p.id === placeId
          ? { ...p, priority: p.priority === 'confirmed' ? 'candidate' : 'confirmed' }
          : p
      ),
    }));
  };

  const handleUpdateDayMeta = (
    dayId: string,
    patch: Partial<
      Pick<
        TripDay,
        'title' | 'date' | 'stayHotelId' | 'luggageNote' | 'dayNote' | 'stops' | 'alternativeIds'
      >
    >
  ) => {
    ws.updateTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) => (d.id === dayId ? { ...d, ...patch } : d)),
    }));
  };

  const handleUpdateStopTimeSlot = (dayId: string, stopId: string, timeSlot: string) => {
    ws.updateTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId
          ? { ...d, stops: d.stops.map((s) => (s.id === stopId ? { ...s, timeSlot } : s)) }
          : d
      ),
    }));
  };

  const handleUpdateSegmentPatch = (dayId: string, segKey: string, patch: Partial<RouteSegment>) => {
    ws.updateTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId
          ? {
              ...d,
              segments: {
                ...d.segments,
                [segKey]: { ...(d.segments[segKey] || {}), ...patch },
              },
            }
          : d
      ),
    }));
  };

  const handleSelectPlaceOnMap = (placeId: string | null) => {
    ws.setSelectedPlaceId(placeId);
    if (placeId && window.matchMedia('(width < 64rem)').matches) showPane('map');
  };

  const searchProps: PlacePoolSearchProps = {
    tripCities,
    searchScopeCity: poiSearch.searchScopeCity,
    onChangeSearchScopeCity: poiSearch.setSearchScopeCity,
    onFlyToCity: poiSearch.handleFlyToCity,
    onAddTripCity: poiSearch.handleAddTripCity,
    onRemoveTripCity: poiSearch.handleRemoveTripCity,
    searchQuery: poiSearch.searchQuery,
    onChangeSearchQuery: poiSearch.setSearchQuery,
    searching: poiSearch.searching,
    searchResults: poiSearch.searchResults,
    searchNotice: poiSearch.searchNotice,
    showSearchDropdown: poiSearch.showSearchDropdown,
    onChangeShowSearchDropdown: poiSearch.setShowSearchDropdown,
    cityLimitOnly: poiSearch.cityLimitOnly,
    onChangeCityLimitOnly: poiSearch.setCityLimitOnly,
    onRunSearch: poiSearch.handleRunSearch,
    onAddSearchResult: async (poi, targetDayId) => {
      await tripActions.handleAddSearchResult(poi, targetDayId);
      poiSearch.clearSearchUi();
    },
  };

  return (
    <PlanDrag onMove={tripActions.handleDropItemToDay}>
      {preview && preview.trip === trip && (
        <RoutePreview {...preview} config={config} onClose={() => setPreview(null)}
          onApply={after => {
            const before = trip.days.find(day => day.id === after.id);
            if (!before) return;
            ws.updateTrip(prev => prev !== trip ? prev : {
              ...prev, days: prev.days.map(day => day === before ? after : day),
            });
            setUndo({ before, after, places: trip.places });
            setPreview(null);
            setSelectedDayId(after.id);
            showPane('schedule');
          }}
        />
      )}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden isolate">
        {undo && trip.places === undo.places && trip.days.includes(undo.after) && (
          <Button
            size="sm"
            className="absolute bottom-20 lg:bottom-5 left-1/2 -translate-x-1/2 z-[800] shadow-lg"
            style={
              isDesktop
                ? { left: `calc(50% + ${(leftInsetPx - rightInsetPx) / 2}px)` }
                : undefined
            }
            onPress={() => {
              ws.updateTrip(prev => ({ ...prev, days: prev.days.map(day => day === undo.after ? undo.before : day) }));
              setUndo(null);
            }}
          >
            撤销 D{undo.after.dayNumber} 路线调整
          </Button>
        )}
        {collapsed && (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            aria-label="展开每日排程面板"
            className="hidden lg:inline-flex absolute left-4 top-4 z-[900] tm-glass px-3 py-2 text-xs font-semibold text-foreground items-center gap-1.5 min-w-0 rounded-xl"
            onPress={() => setCollapsed(false)}
          >
            <PanelLeftOpen className="w-4 h-4 text-accent" />
            <CalendarDays className="w-3.5 h-3.5 text-accent" />
            <span>展开排程</span>
          </Button>
        )}
        {/* Candidate Pool Column: desktop floating right (lg+), mobile visible when ?pane=pool */}
        <aside
          className={`${
            mobilePane === 'pool' ? 'flex' : 'hidden'
          } w-full h-full flex-col min-h-0 overflow-hidden lg:absolute lg:top-4 lg:bottom-4 lg:h-auto lg:w-[320px] lg:z-[900] lg:overflow-visible lg:transition-[right] lg:duration-200 ${
            ws.assistantOpen ? 'lg:right-[416px]' : 'lg:right-4'
          }`}
        >
          <PlacePoolPanel
            places={trip.places}
            placeVotes={trip.placeVotes}
            travelers={trip.travelers}
            currentUserId={ws.currentUser.id}
            onTogglePlaceVote={handleToggleVote}
            days={trip.days}
            focusedDayId={focusedDayId}
            selectedPlaceId={ws.selectedPlaceId}
            pickMode={pickMode}
            search={searchProps}
            onCollapse={() => showPane('schedule')}
            onTogglePickMode={() => {
              setPickMode(v => !v);
              if (window.matchMedia('(width < 64rem)').matches) showPane('map');
            }}
            onSelectPlace={(id) => handleSelectPlaceOnMap(id)}
            onEditPlace={(place) => ws.openPlaceModal(place)}
            onTogglePriority={handleTogglePriority}
            onInsert={(place, day) => setPreview({ trip, place, day })}
            onAddPlaceToDay={(placeId, dayId) => void tripActions.handleQuickAddPlaceToDay(placeId, dayId)}
            onOpenBatchModal={() =>
              ws.openAssistant({ text: '请帮我从攻略文本或截图中提取地点', images: [], send: false })
            }
          />
        </aside>

        {/* Itinerary Workbench Column: desktop floating left (lg+), mobile visible when ?pane=schedule */}
        <section
          className={`${
            mobilePane === 'schedule' ? 'flex' : 'hidden'
          } ${collapsed ? 'lg:hidden' : 'lg:flex'} w-full h-full flex-col min-h-0 overflow-hidden lg:absolute lg:top-4 lg:bottom-4 lg:left-4 lg:h-auto lg:w-[410px] lg:z-[900] lg:overflow-visible`}
        >
          <div className="lg:hidden max-h-[40%] shrink-0 overflow-y-auto">
            {phase.kind === 'review' && (
              <a
                href={`${tripBase}/costs`}
                onClick={event => {
                  if (!isPlainLeftClick(event)) return;
                  event.preventDefault();
                  navigateTripUrl(`${tripBase}/costs`);
                }}
                className="block tripmap-card p-3 text-sm font-semibold"
              >
                路线回顾 · {trip.days.length} 天 · {trip.days.reduce((sum, d) => sum + d.stops.length, 0)} 站
                <span className="ml-2 text-accent">实际开销 {unit(trip.exchange?.currency)}{ledgerTotal(trip).toFixed(2)} →</span>
              </a>
            )}
            {current && (
              <NextStopCard trip={trip} focusedDayId={focusedDayId} navigationUrl={buildAmapNavUrl}
                places={Object.fromEntries(trip.places.map(p => [p.id, p]))}
                preview={focusedDayId !== 'all' && focusedDayId !== current.id}
                onOpenPlanB={openPlanB}
                onToggleStopArrival={async (stopId, arrivedAt) => {
                  await ws.applyMicroChange({ kind: 'stop_arrival', tripId: trip.id, stopId, arrivedAt });
                }}
                onResetDayArrivals={async ids => {
                  for (const stopId of ids) {
                    if (!await ws.applyMicroChange({ kind: 'stop_arrival', tripId: trip.id, stopId, arrivedAt: null })) break;
                  }
                }}
              />
            )}
          </div>
          <ItineraryWorkbench
            trip={trip}
            focusedDayId={focusedDayId}
            selectedPlaceId={ws.selectedPlaceId}
            showPoolColumn={showPoolColumn}
            onTogglePoolColumn={() => showPane(showPoolColumn ? 'schedule' : 'pool')}
            onCollapse={() => setCollapsed(true)}
            onChangeFocusedDay={(dayId) => ws.setSelectedDayId(dayId)}
            onSelectPlace={(id) => handleSelectPlaceOnMap(id)}
            onEditPlace={(place) => ws.openPlaceModal(place)}
            onAddDay={tripActions.handleAddDay}
            onDeleteDay={tripActions.handleDeleteDay}
            onUpdateDayMeta={handleUpdateDayMeta}
            onDropItemToDay={tripActions.handleDropItemToDay}
            onMoveStopOrder={tripActions.handleMoveStopOrder}
            onRemoveStop={tripActions.handleRemoveStop}
            onUpdateStopTimeSlot={handleUpdateStopTimeSlot}
            onChangeSegmentMode={tripActions.handleChangeSegmentMode}
            onUpdateSegmentPatch={handleUpdateSegmentPatch}
            onRefreshAllRealRoutes={tripActions.handleRefreshAllRealRoutes}
            refreshingRoutes={tripActions.refreshingRoutes}
            hasAmapKey={ws.hasAmapKey}
            onToggleHotelCircle={ws.toggleHotelCircle}
            onSetHotelAsDayEndpoint={tripActions.handleSetHotelAsDayEndpoint}
            config={config}
            onOpenFlightManager={ws.openFlightModal}
            onInsert={(place, day) => setPreview({ trip, place, day })}
            onOptimize={day => setPreview({ trip, day })}
            today={today}
            weatherByDate={weatherByDate}
            onOpenPlanB={openPlanB}
            onOpenAiPlanner={(id, task) => {
              const day = trip.days.find(d => d.id === id);
              if (!day) return ws.openAssistant();
              const target = `Day ${day.dayNumber}（${day.date || '日期未定'}）`;
              const text = task === 'events' ? `请联网发现 ${target} 沿途的活动，核对日期、场馆和交通，推荐适合空档的活动。`
                : task === 'inspect' ? `请联网巡检 ${target}，逐站核实临时闭馆、开放时间和预约要求。`
                : `请帮我补全 ${target} 的空档：游玩时段、停留时长和交通方式。`;
              ws.openAssistant({ text, send: true });
            }}
            onOpenAddExpense={ws.openAddExpense}
            onOpenEditExpense={ws.openEditExpense}
            onOpenCostsTab={() => navigateTripUrl(`${tripBase}/costs`)}
            onOpenHotelCompare={() => navigateTripUrl(`${tripBase}/bookings?view=hotels`)}
          />
        </section>

        {/* Interactive Map Column: desktop full-bleed background (lg+), mobile visible when ?pane=map */}
        <section
          className={`${
            mobilePane === 'map' ? 'flex' : 'hidden'
          } lg:flex flex-1 w-full h-full min-w-0 min-h-0 relative bg-surface-secondary lg:absolute lg:inset-0 lg:z-0 isolate`}
        >
          <TripMapCanvas
            trip={trip}
            focusedDayId={focusedDayId}
            selectedPlaceId={ws.selectedPlaceId}
            flyTarget={poiSearch.flyTarget}
            pickMode={pickMode}
            mobileLayout={!isDesktop}
            leftInsetPx={leftInsetPx}
            rightInsetPx={rightInsetPx}
            topInsetPx={0}
            onChangeFocusedDay={(dayId) => ws.setSelectedDayId(dayId)}
            onTogglePickMode={() => setPickMode((v) => !v)}
            onMapPickPoint={(lng, lat) => {
              setPickMode(false);
              void tripActions.handleMapPickPoint(lng, lat);
              toast.success('已在地图选取新地点');
            }}
            onSelectPlace={(id) => handleSelectPlaceOnMap(id)}
            onEditPlace={(place) => ws.openPlaceModal(place)}
            onQuickAddToDay={(placeId, dayId) => void tripActions.handleQuickAddPlaceToDay(placeId, dayId)}
            onToggleHotelCircle={ws.toggleHotelCircle}
          />
        </section>
      </div>
    </PlanDrag>
  );
}
