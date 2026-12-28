'use client';

import { useCallback, useState } from 'react';
import type { DayApplyPayload } from '@/services/assistantTools';
import { CATEGORY_META } from '@/constants/ui';
import {
  computeRouteSegment,
  reverseGeocode,
  searchPois,
} from '@/services/mapService';
import {
  isTrainTransport,
  type AmapConfig,
  type DayStop,
  type FlightInfo,
  type PlaceItem,
  type RouteSegment,
  type SearchPoiResult,
  type TransportMode,
  type TripDay,
  type TripPlan,
} from '@/types/trip';
import {
  calcStraightDistanceMeters,
  DAY_PALETTE,
  defaultTransportMode,
} from '@/utils/geo';

interface UseTripActionsOptions {
  activeTrip: TripPlan | null;
  config: AmapConfig;
  focusedDayId: string;
  selectedPlaceId: string | null;
  setSelectedPlaceId: (id: string | null) => void;
  setSelectedDayId: (id: string | null) => void;
  setEditingPlaceState: (v: { place: PlaceItem; isNew: boolean } | null) => void;
  updateActiveTrip: (updater: (prev: TripPlan) => TripPlan) => void;
}

export function useTripActions({
  activeTrip,
  config,
  focusedDayId,
  selectedPlaceId,
  setSelectedPlaceId,
  setSelectedDayId,
  setEditingPlaceState,
  updateActiveTrip,
}: UseTripActionsOptions) {
  const [refreshingRoutes, setRefreshingRoutes] = useState(false);

  const rebuildDaySegments = useCallback(
    async (
      day: TripDay,
      places: PlaceItem[],
      city: string,
      cfg: AmapConfig,
      forceRefreshAll = false
    ): Promise<Record<string, RouteSegment>> => {
      const pMap = Object.fromEntries(places.map((p) => [p.id, p]));
      const nextSegs: Record<string, RouteSegment> = {};

      for (let i = 0; i < day.stops.length - 1; i++) {
        const s1 = day.stops[i];
        const s2 = day.stops[i + 1];
        const key = `${s1.id}__${s2.id}`;
        const existing = day.segments[key];

        if (existing && !forceRefreshAll) {
          nextSegs[key] = existing;
          continue;
        }

        const p1 = pMap[s1.placeId];
        const p2 = pMap[s2.placeId];
        if (!p1 || !p2) continue;

        const straightM = calcStraightDistanceMeters(p1.lng, p1.lat, p2.lng, p2.lat);
        const mode = existing?.mode || defaultTransportMode(straightM);
        nextSegs[key] = await computeRouteSegment(p1, p2, mode, city, cfg, existing);
      }

      return nextSegs;
    },
    []
  );

  const handleAddSearchResult = async (
    poi: SearchPoiResult,
    targetDayId: string | null
  ) => {
    if (!activeTrip) return;
    const meta = CATEGORY_META[poi.category];
    const newPlace: PlaceItem = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: poi.name,
      category: poi.category,
      priority: 'confirmed',
      lng: poi.lng,
      lat: poi.lat,
      address: poi.address || poi.district,
      district: poi.district,
      visitMinutes: meta.defaultMinutes,
      cost: poi.cost || 0,
      bookingRequired: false,
      bookingNote: '',
      openingHours: '',
      notes: '',
      sourceUrl: '',
      images: [],
      radiusCircles: poi.category === 'hotel' ? [3] : [],
      createdAt: Date.now(),
    };

    const nextPlaces = [newPlace, ...activeTrip.places];

    if (!targetDayId) {
      updateActiveTrip((prev) => ({
        ...prev,
        places: [newPlace, ...prev.places],
      }));
    } else {
      const targetDay = activeTrip.days.find((d) => d.id === targetDayId);
      if (targetDay) {
        const newStop: DayStop = {
          id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          placeId: newPlace.id,
        };
        const updatedDay: TripDay = {
          ...targetDay,
          stops: [...targetDay.stops, newStop],
        };
        const newSegs = await rebuildDaySegments(
          updatedDay,
          nextPlaces,
          activeTrip.city,
          config
        );
        updateActiveTrip((prev) => ({
          ...prev,
          places: [newPlace, ...prev.places],
          days: prev.days.map((d) =>
            d.id === targetDayId ? { ...updatedDay, segments: newSegs } : d
          ),
        }));
      }
    }

    setSelectedPlaceId(newPlace.id);
  };

  const handleMapPickPoint = async (lng: number, lat: number) => {
    const geo = await reverseGeocode(lng, lat, config);
    const draftPlace: PlaceItem = {
      id: `p_${Date.now()}_map`,
      name: '',
      category: 'photo',
      priority: 'confirmed',
      lng,
      lat,
      address: geo.address,
      district: geo.district,
      visitMinutes: 45,
      cost: 0,
      bookingRequired: false,
      bookingNote: '',
      openingHours: '',
      notes: '',
      sourceUrl: '',
      images: [],
      createdAt: Date.now(),
    };
    setEditingPlaceState({ place: draftPlace, isNew: true });
  };

  const handleSavePlaceModal = (saved: PlaceItem) => {
    if (!activeTrip) return;
    const exists = activeTrip.places.some((p) => p.id === saved.id);
    updateActiveTrip((prev) => ({
      ...prev,
      places: exists
        ? prev.places.map((p) => (p.id === saved.id ? saved : p))
        : [saved, ...prev.places],
    }));
    setSelectedPlaceId(saved.id);
  };

  const handleDeletePlace = async (placeId: string) => {
    if (!activeTrip) return;
    const remainingPlaces = activeTrip.places.filter((p) => p.id !== placeId);
    const nextDays: TripDay[] = [];
    for (const d of activeTrip.days) {
      const filteredStops = d.stops.filter((s) => s.placeId !== placeId);
      const tempDay: TripDay = {
        ...d,
        stops: filteredStops,
        stayHotelId: d.stayHotelId === placeId ? null : d.stayHotelId,
      };
      const segs = await rebuildDaySegments(
        tempDay,
        remainingPlaces,
        activeTrip.city,
        config
      );
      nextDays.push({ ...tempDay, segments: segs });
    }
    updateActiveTrip((prev) => ({
      ...prev,
      places: remainingPlaces,
      days: nextDays,
    }));
    if (selectedPlaceId === placeId) setSelectedPlaceId(null);
  };

  const handleQuickAddPlaceToDay = async (placeId: string, dayId: string) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;

    const newStop: DayStop = {
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      placeId,
    };
    const nextDay: TripDay = {
      ...day,
      stops: [...day.stops, newStop],
    };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleDropItemToDay = async (
    payload:
      | { type: 'pool_place'; placeId: string }
      | { type: 'day_stop'; fromDayId: string; stopId: string },
    targetDayId: string,
    targetIndex: number
  ) => {
    if (!activeTrip) return;

    if (payload.type === 'pool_place') {
      const day = activeTrip.days.find((d) => d.id === targetDayId);
      if (!day) return;
      const newStop: DayStop = {
        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        placeId: payload.placeId,
      };
      const nextStops = [...day.stops];
      nextStops.splice(targetIndex, 0, newStop);
      const nextDay = { ...day, stops: nextStops };
      const segs = await rebuildDaySegments(
        nextDay,
        activeTrip.places,
        activeTrip.city,
        config
      );
      updateActiveTrip((prev) => ({
        ...prev,
        days: prev.days.map((d) =>
          d.id === targetDayId ? { ...nextDay, segments: segs } : d
        ),
      }));
    } else if (payload.type === 'day_stop') {
      const fromDay = activeTrip.days.find((d) => d.id === payload.fromDayId);
      const toDay = activeTrip.days.find((d) => d.id === targetDayId);
      if (!fromDay || !toDay) return;

      const movingStop = fromDay.stops.find((s) => s.id === payload.stopId);
      if (!movingStop) return;

      if (fromDay.id === toDay.id) {
        const oldIdx = fromDay.stops.findIndex((s) => s.id === payload.stopId);
        if (oldIdx === -1 || oldIdx === targetIndex) return;
        const nextStops = [...fromDay.stops];
        nextStops.splice(oldIdx, 1);
        const insertAt = oldIdx < targetIndex ? targetIndex - 1 : targetIndex;
        nextStops.splice(insertAt, 0, movingStop);
        const nextDay = { ...fromDay, stops: nextStops };
        const segs = await rebuildDaySegments(
          nextDay,
          activeTrip.places,
          activeTrip.city,
          config
        );
        updateActiveTrip((prev) => ({
          ...prev,
          days: prev.days.map((d) =>
            d.id === fromDay.id ? { ...nextDay, segments: segs } : d
          ),
        }));
      } else {
        const nextFromStops = fromDay.stops.filter((s) => s.id !== payload.stopId);
        const nextToStops = [...toDay.stops];
        nextToStops.splice(targetIndex, 0, movingStop);

        const nextFromDay = { ...fromDay, stops: nextFromStops };
        const nextToDay = { ...toDay, stops: nextToStops };
        const [fromSegs, toSegs] = await Promise.all([
          rebuildDaySegments(nextFromDay, activeTrip.places, activeTrip.city, config),
          rebuildDaySegments(nextToDay, activeTrip.places, activeTrip.city, config),
        ]);

        updateActiveTrip((prev) => ({
          ...prev,
          days: prev.days.map((d) => {
            if (d.id === fromDay.id) return { ...nextFromDay, segments: fromSegs };
            if (d.id === toDay.id) return { ...nextToDay, segments: toSegs };
            return d;
          }),
        }));
      }
    }
  };

  const handleMoveStopOrder = async (
    dayId: string,
    stopIndex: number,
    delta: -1 | 1
  ) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;
    const newIndex = stopIndex + delta;
    if (newIndex < 0 || newIndex >= day.stops.length) return;

    const nextStops = [...day.stops];
    const [moved] = nextStops.splice(stopIndex, 1);
    nextStops.splice(newIndex, 0, moved);

    const nextDay = { ...day, stops: nextStops };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleRemoveStop = async (dayId: string, stopId: string) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;
    const nextDay = {
      ...day,
      stops: day.stops.filter((s) => s.id !== stopId),
    };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleChangeSegmentMode = async (
    dayId: string,
    segKey: string,
    fromPlaceId: string,
    toPlaceId: string,
    mode: TransportMode
  ) => {
    if (!activeTrip) return;
    const p1 = activeTrip.places.find((p) => p.id === fromPlaceId);
    const p2 = activeTrip.places.find((p) => p.id === toPlaceId);
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!p1 || !p2 || !day) return;

    const prevSeg = day.segments[segKey];
    const computed = await computeRouteSegment(p1, p2, mode, activeTrip.city, config, {
      transportNote: prevSeg?.transportNote || '',
    });

    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId
          ? {
              ...d,
              segments: {
                ...d.segments,
                [segKey]: { ...computed, modeUserSet: true, aiPlanned: false },
              },
            }
          : d
      ),
    }));
  };

  const handleApplyAiPlan = async (payloads: DayApplyPayload[]) => {
    if (!activeTrip || payloads.length === 0) return;

    const allNewPlaces: PlaceItem[] = [];
    for (const p of payloads) allNewPlaces.push(...p.newPlaces);
    const combinedPlaces = [...allNewPlaces, ...activeTrip.places];
    const placeMap = new Map(combinedPlaces.map((p) => [p.id, p]));
    const payloadMap = new Map(payloads.map((p) => [p.dayId, p]));

    const changes = new Map<TripDay, TripDay>();
    for (const day of activeTrip.days) {
      const pl = payloadMap.get(day.id);
      if (!pl) continue;

      const nextSegments: Record<string, RouteSegment> = {};
      for (let i = 0; i < pl.stops.length - 1; i++) {
        const s1 = pl.stops[i];
        const s2 = pl.stops[i + 1];
        const key = `${s1.id}__${s2.id}`;
        const existing = day.segments[key];
        const hint = pl.segmentHints[key];
        const p1 = placeMap.get(s1.placeId);
        const p2 = placeMap.get(s2.placeId);

        if (hint && p1 && p2 && !existing?.modeUserSet) {
          const computed = await computeRouteSegment(
            p1,
            p2,
            hint.mode,
            activeTrip.city,
            config,
            { transportNote: hint.note || existing?.transportNote || '' }
          );
          nextSegments[key] = { ...computed, aiPlanned: true, modeUserSet: false };
        } else if (existing) {
          nextSegments[key] = existing;
        } else if (p1 && p2) {
          const straightM = calcStraightDistanceMeters(p1.lng, p1.lat, p2.lng, p2.lat);
          const defaultMode = defaultTransportMode(straightM);
          nextSegments[key] = await computeRouteSegment(
            p1,
            p2,
            defaultMode,
            activeTrip.city,
            config
          );
        }
      }

      changes.set(day, {
        ...day,
        stops: pl.stops,
        segments: nextSegments,
        dayNote: pl.dayNote !== undefined ? pl.dayNote : day.dayNote,
      });
    }

    updateActiveTrip((prev) => {
      if (prev.places !== activeTrip.places || changes.size !== payloadMap.size ||
          [...changes.keys()].some(day => !prev.days.includes(day))) {
        throw new Error('路线计算期间行程已变化，请重新核对方案');
      }
      return {
        ...prev,
        places: combinedPlaces,
        days: prev.days.map(day => changes.get(day) ?? day),
      };
    });
  };

  const handleRefreshAllRealRoutes = async () => {
    if (!activeTrip) return;
    setRefreshingRoutes(true);
    try {
      const updatedDays = new Map<TripDay, TripDay>();
      for (const d of activeTrip.days) {
        const segs = await rebuildDaySegments(
          d,
          activeTrip.places,
          activeTrip.city,
          config,
          true
        );
        updatedDays.set(d, { ...d, segments: segs });
      }
      updateActiveTrip(prev => {
        if (prev.places !== activeTrip.places) return prev;
        return {
          ...prev,
          days: prev.days.map(day => updatedDays.get(day) ?? day),
        };
      });
    } finally {
      setRefreshingRoutes(false);
    }
  };

  const handleBatchImportPlaces = async (
    newPlaces: PlaceItem[],
    assignDayId: string | null
  ) => {
    if (!activeTrip || newPlaces.length === 0) return;
    const combinedPlaces = [...newPlaces, ...activeTrip.places];

    if (!assignDayId) {
      updateActiveTrip((prev) => ({
        ...prev,
        places: [...newPlaces, ...prev.places],
      }));
    } else {
      const day = activeTrip.days.find((d) => d.id === assignDayId);
      if (!day) return;
      const addedStops: DayStop[] = newPlaces.map((p, idx) => ({
        id: `st_${Date.now()}_${idx}`,
        placeId: p.id,
      }));
      const nextDay = { ...day, stops: [...day.stops, ...addedStops] };
      const segs = await rebuildDaySegments(
        nextDay,
        combinedPlaces,
        activeTrip.city,
        config
      );
      updateActiveTrip((prev) => ({
        ...prev,
        places: [...newPlaces, ...prev.places],
        days: prev.days.map((d) =>
          d.id === assignDayId ? { ...nextDay, segments: segs } : d
        ),
      }));
    }
    setSelectedPlaceId(newPlaces[0].id);
  };

  const handleSetHotelAsDayEndpoint = async (
    dayId: string,
    hotelId: string,
    position: 'start' | 'end'
  ) => {
    if (!activeTrip) return;
    const day = activeTrip.days.find((d) => d.id === dayId);
    if (!day) return;
    const newStop: DayStop = {
      id: `st_${Date.now()}_${position}`,
      placeId: hotelId,
      timeSlot: position === 'start' ? '出发' : '回宿',
    };
    const nextStops =
      position === 'start' ? [newStop, ...day.stops] : [...day.stops, newStop];
    const nextDay = { ...day, stops: nextStops };
    const segs = await rebuildDaySegments(
      nextDay,
      activeTrip.places,
      activeTrip.city,
      config
    );
    updateActiveTrip((prev) => ({
      ...prev,
      days: prev.days.map((d) =>
        d.id === dayId ? { ...nextDay, segments: segs } : d
      ),
    }));
  };

  const handleAddDay = () => {
    if (!activeTrip) return;
    const nextNum = activeTrip.days.length + 1;
    const lastDay = activeTrip.days[activeTrip.days.length - 1];
    let nextDate = '';
    if (lastDay?.date) {
      const d = new Date(lastDay.date);
      if (!Number.isNaN(d.getTime())) {
        d.setUTCDate(d.getUTCDate() + 1);
        nextDate = d.toISOString().slice(0, 10);
      }
    }
    const newDay: TripDay = {
      id: `day_${Date.now()}`,
      dayNumber: nextNum,
      date: nextDate,
      title: `城市漫游 Day ${nextNum}`,
      color: DAY_PALETTE[(nextNum - 1) % DAY_PALETTE.length],
      stops: [],
      segments: {},
      stayHotelId: lastDay?.stayHotelId || null,
      luggageNote: '',
      dayNote: '',
    };
    updateActiveTrip((prev) => ({
      ...prev,
      days: [...prev.days, newDay],
    }));
    setSelectedDayId(newDay.id);
  };

  const handleDeleteDay = (dayId: string) => {
    if (!activeTrip || activeTrip.days.length <= 1) return;
    updateActiveTrip((prev) => {
      const remaining = prev.days
        .filter((d) => d.id !== dayId)
        .map((d, i) => ({
          ...d,
          dayNumber: i + 1,
          color: DAY_PALETTE[i % DAY_PALETTE.length],
        }));
      return { ...prev, days: remaining };
    });
    if (focusedDayId === dayId) setSelectedDayId('all');
  };

  const handleSyncAirportToItinerary = async (
    direction: 'outbound' | 'return',
    flight: FlightInfo
  ) => {
    if (!activeTrip || activeTrip.days.length === 0) return;

    const isTrain = isTrainTransport(flight);
    const targetAirportName =
      direction === 'outbound' ? flight.arrAirport : flight.depAirport;
    const targetIata = direction === 'outbound' ? flight.arrIata : flight.depIata;
    const targetCity = direction === 'outbound' ? flight.arrCity : flight.depCity;
    const targetTerminal =
      direction === 'outbound' ? flight.arrTerminal : flight.depTerminal;
    const trainStations = isTrain ? await import('@/data/trainStations') : null;
    const targetCore = trainStations
      ? trainStations.stripStationSuffix(targetAirportName)
      : '';

    let airportPlace = activeTrip.places.find(
      (p) =>
        p.category === 'transport_hub' &&
        (p.name.includes(targetAirportName) ||
          targetAirportName.includes(p.name) ||
          (trainStations &&
            targetCore.length >= 2 &&
            trainStations.stripStationSuffix(p.name).includes(targetCore)) ||
          (targetIata && p.name.includes(targetIata)))
    );

    let nextPlaces = [...activeTrip.places];

    if (!airportPlace) {
      let lng: number | undefined;
      let lat: number | undefined;
      let address = targetCity;

      if (trainStations) {
        const dbStation = trainStations.findTrainStationByName(targetAirportName);
        if (dbStation) {
          lng = dbStation.lng;
          lat = dbStation.lat;
          address = `${dbStation.city} · ${dbStation.name}`;
        }
      } else {
        const { findAirportByIata, findAirportByNameKeyword } = await import(
          '@/data/airports'
        );
        const dbAirport =
          (targetIata ? findAirportByIata(targetIata) : undefined) ||
          findAirportByNameKeyword(targetAirportName);
        if (dbAirport) {
          lng = dbAirport.lng;
          lat = dbAirport.lat;
          address = `${dbAirport.city} · ${dbAirport.name}`;
        }
      }

      if (lng === undefined || lat === undefined) {
        const res = await searchPois(
          targetAirportName,
          targetCity || activeTrip.city,
          config,
          false
        );
        if (res.items[0]) {
          lng = res.items[0].lng;
          lat = res.items[0].lat;
          address = res.items[0].address || address;
        }
      }

      if (lng === undefined || lat === undefined) {
        lng = activeTrip.centerLng;
        lat = activeTrip.centerLat;
      }

      const displayName =
        !isTrain && targetTerminal
          ? `${targetAirportName} ${targetTerminal}`
          : targetAirportName;
      const daySuffix =
        flight.arriveDayDiff && flight.arriveDayDiff > 0
          ? `(+${flight.arriveDayDiff}天)`
          : '';
      const seatPart = flight.seatInfo ? ` · ${flight.seatInfo}` : '';
      const gatePart = flight.depTerminal ? `(${flight.depTerminal})` : '';
      const flightMemo = isTrain
        ? direction === 'outbound'
          ? `去程${flight.airline || '火车'} ${flight.flightNo} ${flight.depTime || ''} ${flight.depAirport}${gatePart} → ${flight.arrTime || ''}${daySuffix} 抵达${seatPart}`
          : `返程${flight.airline || '火车'} ${flight.flightNo} ${flight.depTime || ''} 发车${gatePart} → ${flight.arrTime || ''}${daySuffix} 抵达 ${flight.arrAirport}${seatPart}`
        : direction === 'outbound'
        ? `去程航班 ${flight.flightNo} (${flight.airline}) ${flight.depTime || ''} ${flight.depAirport}${flight.depTerminal || ''} → ${flight.arrTime || ''} 抵达`
        : `返程航班 ${flight.flightNo} (${flight.airline}) ${flight.depTime || ''} 起飞 → ${flight.arrTime || ''} 抵达 ${flight.arrAirport}${flight.arrTerminal || ''}`;

      airportPlace = {
        id: `p_${isTrain ? 'station' : 'airport'}_${Date.now()}_${direction}`,
        name: displayName,
        category: 'transport_hub',
        priority: 'confirmed',
        lng,
        lat,
        address,
        district: targetCity,
        visitMinutes: isTrain ? 15 : 30,
        cost: 0,
        bookingRequired: false,
        bookingNote: '',
        openingHours: '全天开放',
        notes: flightMemo,
        sourceUrl: '',
        images: [],
        createdAt: Date.now(),
      };
      nextPlaces = [airportPlace, ...nextPlaces];
    }

    const targetDay =
      direction === 'outbound'
        ? activeTrip.days[0]
        : activeTrip.days[activeTrip.days.length - 1];

    const timeSlot =
      direction === 'outbound'
        ? flight.arrTime
          ? `${flight.arrTime} 抵达`
          : '抵达'
        : flight.depTime
        ? `${flight.depTime} ${isTrain ? '发车' : '起飞'}`
        : '返程';

    let nextStops = [...targetDay.stops];
    if (direction === 'outbound') {
      if (nextStops[0]?.placeId === airportPlace.id) {
        nextStops[0] = { ...nextStops[0], timeSlot };
      } else {
        nextStops = [
          {
            id: `st_${Date.now()}_arr`,
            placeId: airportPlace.id,
            timeSlot,
          },
          ...nextStops,
        ];
      }
    } else {
      const lastIdx = nextStops.length - 1;
      if (lastIdx >= 0 && nextStops[lastIdx].placeId === airportPlace.id) {
        nextStops[lastIdx] = { ...nextStops[lastIdx], timeSlot };
      } else {
        nextStops = [
          ...nextStops,
          {
            id: `st_${Date.now()}_dep`,
            placeId: airportPlace.id,
            timeSlot,
          },
        ];
      }
    }

    const nextDay: TripDay = { ...targetDay, stops: nextStops };
    const segs = await rebuildDaySegments(
      nextDay,
      nextPlaces,
      activeTrip.city,
      config
    );

    updateActiveTrip((prev) => ({
      ...prev,
      places: nextPlaces,
      days: prev.days.map((d) =>
        d.id === targetDay.id ? { ...nextDay, segments: segs } : d
      ),
    }));
    setSelectedPlaceId(airportPlace.id);
  };

  return {
    refreshingRoutes,
    handleAddSearchResult,
    handleMapPickPoint,
    handleSavePlaceModal,
    handleDeletePlace,
    handleQuickAddPlaceToDay,
    handleDropItemToDay,
    handleMoveStopOrder,
    handleRemoveStop,
    handleChangeSegmentMode,
    handleApplyAiPlan,
    handleRefreshAllRealRoutes,
    handleBatchImportPlaces,
    handleSetHotelAsDayEndpoint,
    handleAddDay,
    handleDeleteDay,
    handleSyncAirportToItinerary,
  };
}
