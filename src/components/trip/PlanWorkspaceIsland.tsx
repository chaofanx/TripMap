'use client';

import { toast } from '@heroui/react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ItineraryWorkbench } from '@/components/ItineraryWorkbench';
import { PlacePoolPanel, type PlacePoolSearchProps } from '@/components/PlacePoolPanel';
import { PlanDrag } from '@/components/PlanDrag';
import { useTripWorkspace } from '@/components/trip/TripWorkspaceContext';
import { usePoiSearch } from '@/hooks/usePoiSearch';
import { useTripActions } from '@/hooks/useTripActions';
import { fetchTripWeather } from '@/services/mapService';
import type { PlaceItem, RouteSegment, TripDay, TripPlan } from '@/types/trip';
import { getTripCities } from '@/utils/geo';
import type { DayWeatherSummary } from '@/utils/scheduleGuard';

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

export function PlanWorkspaceIsland({
  today,
  initialPane,
}: {
  today: string;
  initialPane: 'schedule' | 'map' | 'pool';
}) {
  const ws = useTripWorkspace();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { trip, config } = ws;

  const paneParam = searchParams.get('pane') || initialPane;
  const mobilePane: 'schedule' | 'map' | 'pool' =
    paneParam === 'map' || paneParam === 'pool' ? paneParam : 'schedule';

  const [showPoolColumn, setShowPoolColumn] = useState(false);
  const [pickMode, setPickMode] = useState(false);
  const [weatherByDate, setWeatherByDate] = useState<Record<string, DayWeatherSummary>>({});

  const focusedDayId = ws.selectedDayId || trip.days[0]?.id || '';
  const tripCities = useMemo(() => getTripCities(trip), [trip]);
  const tripCitiesKey = tripCities.join(',');

  const weatherTargetKey = useMemo(() => {
    const hasNearTermDay = trip.days.some((day) => {
      const offset = (Date.parse(day.date) - Date.parse(today)) / 86400000;
      return offset >= 0 && offset < 4;
    });
    return hasNearTermDay ? tripCitiesKey : '';
  }, [trip.days, today, tripCitiesKey]);

  const tripSnapshotRef = useRef({ days: trip.days, places: trip.places });
  tripSnapshotRef.current = { days: trip.days, places: trip.places };

  useEffect(() => {
    if (!weatherTargetKey) {
      setWeatherByDate({});
      return;
    }
    const cities = weatherTargetKey.split(',').filter(Boolean);
    let cancelled = false;
    void fetchTripWeather(cities).then((forecasts) => {
      if (cancelled) return;
      const snapshot = tripSnapshotRef.current;
      const next: Record<string, DayWeatherSummary> = {};
      const places = new Map(snapshot.places.map((p) => [p.id, p]));
      for (const day of snapshot.days) {
        let city: string | undefined;
        for (const stop of day.stops) {
          const place = places.get(stop.placeId);
          city = cities.find(
            (c) => place?.district?.includes(c) || place?.address?.includes(c)
          );
          if (city) break;
        }
        const match = (name: string) => forecasts[name]?.find((f) => f.date === day.date);
        const forecast = (city && match(city)) || match(cities[0]);
        if (forecast) next[day.date] = forecast;
      }
      setWeatherByDate(next);
    });
    return () => {
      cancelled = true;
    };
  }, [weatherTargetKey]);

  const updateActiveTrip = useCallback(
    (updater: (prev: TripPlan) => TripPlan) => ws.updateTrip(updater),
    [ws]
  );

  const poiSearch = usePoiSearch({
    activeTrip: trip,
    tripCities,
    config,
    updateActiveTrip,
  });

  const tripActions = useTripActions({
    activeTrip: trip,
    config,
    focusedDayId,
    selectedPlaceId: ws.selectedPlaceId,
    setSelectedPlaceId: ws.setSelectedPlaceId,
    setSelectedDayId: ws.setSelectedDayId,
    setPickMode,
    setEditingPlaceState: (state) => {
      if (state) ws.openPlaceModal(state.place, state.isNew);
      else ws.closePlaceModal();
    },
    clearSearchUi: poiSearch.clearSearchUi,
    updateActiveTrip,
  });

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

  const handleToggleHotelCircle = (placeId: string, km: number) => {
    ws.updateTrip((prev) => ({
      ...prev,
      places: prev.places.map((p) => {
        if (p.id !== placeId) return p;
        const curr = p.radiusCircles ?? [];
        const next = curr.includes(km) ? curr.filter((x) => x !== km) : [...curr, km];
        return { ...p, radiusCircles: next };
      }),
    }));
  };

  const handleSelectPlaceOnMap = (placeId: string | null) => {
    ws.setSelectedPlaceId(placeId);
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
    onAddSearchResult: (poi, targetDayId) => void tripActions.handleAddSearchResult(poi, targetDayId),
  };

  return (
    <PlanDrag onMove={tripActions.handleDropItemToDay}>
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row h-[calc(100dvh-6.75rem)] md:h-[calc(100dvh-3.5rem)] overflow-hidden">
        {/* Candidate Pool Column: desktop collapsible (lg+), mobile visible when ?pane=pool */}
        <aside
          className={`${
            mobilePane === 'pool' ? 'flex' : 'hidden'
          } ${
            showPoolColumn ? 'lg:flex' : 'lg:hidden'
          } w-full lg:w-[320px] xl:w-[340px] shrink-0 flex-col border-r border-hairline/80 bg-background/85 backdrop-blur-sm min-h-0 overflow-hidden`}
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
            onCollapse={() => setShowPoolColumn(false)}
            onTogglePickMode={() => setPickMode((v) => !v)}
            onSelectPlace={(id) => handleSelectPlaceOnMap(id)}
            onEditPlace={(place) => ws.openPlaceModal(place)}
            onTogglePriority={handleTogglePriority}
            onInsert={(place, day) => void tripActions.handleQuickAddPlaceToDay(place.id, day.id)}
            onAddPlaceToDay={(placeId, dayId) => void tripActions.handleQuickAddPlaceToDay(placeId, dayId)}
            onOpenBatchModal={() =>
              ws.openAssistant({ text: '请帮我从攻略文本或截图中提取地点', images: [], send: false })
            }
          />
        </aside>

        {/* Itinerary Workbench Column: desktop always visible (lg+), mobile visible when ?pane=schedule */}
        <section
          className={`${
            mobilePane === 'schedule' ? 'flex' : 'hidden'
          } lg:flex w-full lg:w-[420px] xl:w-[460px] shrink-0 flex-col border-r border-hairline/80 bg-background/85 backdrop-blur-sm min-h-0 overflow-hidden`}
        >
          <ItineraryWorkbench
            trip={trip}
            focusedDayId={focusedDayId}
            selectedPlaceId={ws.selectedPlaceId}
            showPoolColumn={showPoolColumn}
            onTogglePoolColumn={() => setShowPoolColumn((v) => !v)}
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
            onToggleHotelCircle={handleToggleHotelCircle}
            onSetHotelAsDayEndpoint={tripActions.handleSetHotelAsDayEndpoint}
            config={config}
            onOpenFlightManager={ws.openFlightModal}
            onInsert={(place, day) => void tripActions.handleQuickAddPlaceToDay(place.id, day.id)}
            onOptimize={() => {
              ws.openAssistant({ text: '请帮我优化今天这一天的游玩路线顺序', images: [], send: true });
            }}
            today={today}
            weatherByDate={weatherByDate}
            onOpenPlanB={() => {
              ws.openAssistant({ text: '请给今天准备一套室内/雨天 Plan B 方案', images: [], send: true });
            }}
            onOpenAiPlanner={() => ws.openAssistant()}
            onOpenAddExpense={ws.openAddExpense}
            onOpenEditExpense={ws.openEditExpense}
            onOpenCostsTab={() => router.push(`/trip/${encodeURIComponent(trip.id)}/costs`)}
            onOpenHotelCompare={() => router.push(`/trip/${encodeURIComponent(trip.id)}/bookings?view=hotels`)}
          />
        </section>

        {/* Interactive Map Column: desktop flex-1 (lg+), mobile visible when ?pane=map */}
        <section
          className={`${
            mobilePane === 'map' ? 'flex' : 'hidden'
          } lg:flex flex-1 min-w-0 min-h-0 relative bg-surface-secondary`}
        >
          <TripMapCanvas
            trip={trip}
            focusedDayId={focusedDayId}
            selectedPlaceId={ws.selectedPlaceId}
            flyTarget={poiSearch.flyTarget}
            pickMode={pickMode}
            onChangeFocusedDay={(dayId) => ws.setSelectedDayId(dayId)}
            onTogglePickMode={() => setPickMode((v) => !v)}
            onMapPickPoint={(lng, lat) => {
              void tripActions.handleMapPickPoint(lng, lat);
              toast.success('已在地图选取新地点');
            }}
            onSelectPlace={(id) => handleSelectPlaceOnMap(id)}
            onEditPlace={(place) => ws.openPlaceModal(place)}
            onQuickAddToDay={(placeId, dayId) => void tripActions.handleQuickAddPlaceToDay(placeId, dayId)}
            onToggleHotelCircle={handleToggleHotelCircle}
          />
        </section>
      </div>
    </PlanDrag>
  );
}
