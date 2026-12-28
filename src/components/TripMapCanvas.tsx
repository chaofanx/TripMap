'use client';

import { Button, Chip, Popover, Surface, ToggleButton, ToggleButtonGroup } from '@heroui/react';
import { MapDayFilter } from './DayTabs';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  AlertCircle,
  Banknote,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Lightbulb,
  LocateFixed,
  MapPinPlus,
  Minus,
  Navigation,
  Pencil,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { PlaceCategory, PlaceItem, TripDay, TripPlan } from '../types/trip';
import { CATEGORY_META } from '../constants/ui';
import { buildAmapNavUrl, buildCurvedArc, formatDuration } from '../utils/geo';
import {
  CategoryIcon,
  getCategorySvgString,
  getTransportSvgString,
} from '@/components/icons/TripIcons';

interface TripMapCanvasProps {
  trip: TripPlan;
  /** 'all' or specific day.id */
  focusedDayId: string;
  selectedPlaceId: string | null;
  flyTarget?: { lng: number; lat: number; zoom?: number; seq: number } | null;
  pickMode?: boolean;
  mobileLayout?: boolean;
  /** Desktop floating left side-panel inset in px so map controls & fitBounds never collide */
  leftInsetPx?: number;
  /** Desktop floating right side-panel inset in px so map controls & fitBounds never collide */
  rightInsetPx?: number;
  /** Desktop floating header top inset in px */
  topInsetPx?: number;
  onChangeFocusedDay?: (dayId: string) => void;
  onTogglePickMode?: () => void;
  onMapPickPoint?: (lng: number, lat: number) => void;
  onSelectPlace: (placeId: string | null) => void;
  onEditPlace?: (place: PlaceItem) => void;
  onViewPlaceDetail?: (place: PlaceItem) => void;
  onQuickAddToDay?: (placeId: string, dayId: string) => void;
  onToggleHotelCircle?: (placeId: string, km: number) => void;
}

const MAP_FILTER_CATEGORIES: PlaceCategory[] = [
  'spot',
  'food',
  'hotel',
  'photo',
  'transport_hub',
];

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const TripMapCanvas: React.FC<TripMapCanvasProps> = ({
  trip,
  focusedDayId,
  selectedPlaceId,
  flyTarget,
  pickMode = false,
  mobileLayout = false,
  leftInsetPx = 0,
  rightInsetPx = 0,
  topInsetPx = 0,
  onChangeFocusedDay,
  onTogglePickMode,
  onMapPickPoint,
  onSelectPlace,
  onEditPlace,
  onViewPlaceDetail,
  onQuickAddToDay,
  onToggleHotelCircle,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.LayerGroup | null>(null);
  const circlesLayerRef = useRef<L.LayerGroup | null>(null);
  const routesLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [satelliteMode, setSatelliteMode] = useState(false);
  const [hideCandidates, setHideCandidates] = useState(false);
  const [activeCategories, setActiveCategories] = useState<PlaceCategory[]>([]);
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const lastTripIdRef = useRef<string>('');

  const categoryCounts = useMemo(() => {
    const counts: Record<PlaceCategory, number> = {
      spot: 0,
      food: 0,
      hotel: 0,
      photo: 0,
      transport_hub: 0,
    };
    for (const p of trip.places) {
      if (p.category in counts) counts[p.category] += 1;
    }
    return counts;
  }, [trip.places]);

  const categoryFilters = (
    <ToggleButtonGroup isDetached selectionMode="multiple" aria-label="地点类别"
      selectedKeys={activeCategories}
      onSelectionChange={keys => setActiveCategories(Array.from(keys) as PlaceCategory[])}
      className={mobileLayout ? 'gap-1 shrink-0' : 'flex flex-wrap justify-start gap-1.5'}>
      {MAP_FILTER_CATEGORIES.map(cat => (
        <ToggleButton key={cat} id={cat} variant="ghost"
          className={`h-7 gap-1 rounded-full bg-surface-secondary font-medium text-ink-secondary hover:bg-surface-tertiary data-[selected=true]:bg-foreground data-[selected=true]:text-background ${
            mobileLayout ? 'px-2 text-[11px] font-semibold' : 'px-2.5 text-xs'
          }`}>
          <CategoryIcon category={cat} className="size-3 shrink-0" />
          <span>{CATEGORY_META[cat].shortLabel}</span>
          {(!mobileLayout || categoryCounts[cat] > 0) && (
            <span className="text-[10px] opacity-75 tabular-nums">{categoryCounts[cat]}</span>
          )}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );

  const placeById = useMemo(
    () => Object.fromEntries(trip.places.map((p) => [p.id, p])),
    [trip.places]
  );

  // Map placeId -> list of { dayNumber, order, color, dayId }
  const placeScheduleBadges = useMemo(() => {
    const map: Record<
      string,
      Array<{ dayNumber: number; order: number; color: string; dayId: string }>
    > = {};
    for (const d of trip.days) {
      d.stops.forEach((st, idx) => {
        if (!map[st.placeId]) map[st.placeId] = [];
        map[st.placeId].push({
          dayNumber: d.dayNumber,
          order: idx + 1,
          color: d.color,
          dayId: d.id,
        });
      });
    }
    return map;
  }, [trip.days]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [trip.centerLat, trip.centerLng],
      zoom: trip.zoom || 12,
      zoomControl: false,
      fadeAnimation: false,
      attributionControl: false,
    });

    baseLayerRef.current = L.layerGroup().addTo(map);
    circlesLayerRef.current = L.layerGroup().addTo(map);
    routesLayerRef.current = L.layerGroup().addTo(map);
    markersLayerRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;
    lastTripIdRef.current = trip.id;

    let disposed = false;
    const resizeObserver = new ResizeObserver(() => {
      if (!disposed && mapRef.current === map && mapContainerRef.current?.isConnected) {
        map.invalidateSize(false);
      }
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      mapRef.current = null;
      baseLayerRef.current = null;
      circlesLayerRef.current = null;
      routesLayerRef.current = null;
      markersLayerRef.current = null;
      map.stop();
      map.remove();
    };
  }, []);

  // Handle map click for custom point picking or right-click
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (pickMode && onMapPickPoint) {
        onMapPickPoint(
          Number(e.latlng.lng.toFixed(6)),
          Number(e.latlng.lat.toFixed(6))
        );
      } else {
        onSelectPlace(null);
      }
    };

    const handleContextMenu = (e: L.LeafletMouseEvent) => {
      if (mobileLayout || !onMapPickPoint) return;
      e.originalEvent.preventDefault();
      onMapPickPoint(
        Number(e.latlng.lng.toFixed(6)),
        Number(e.latlng.lat.toFixed(6))
      );
    };

    map.on('click', handleClick);
    map.on('contextmenu', handleContextMenu);
    return () => {
      map.off('click', handleClick);
      map.off('contextmenu', handleContextMenu);
    };
  }, [pickMode, mobileLayout, onMapPickPoint, onSelectPlace]);

  // Fly to trip center when active trip changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (lastTripIdRef.current !== trip.id) {
      lastTripIdRef.current = trip.id;
      setActiveCategories([]);
      if (trip.places.length > 1) {
        const bounds = L.latLngBounds(trip.places.map((p) => [p.lat, p.lng]));
        map.fitBounds(bounds, {
          animate: false,
          paddingTopLeft: [leftInsetPx + 40, topInsetPx + 64],
          paddingBottomRight: [rightInsetPx + 48, mobileLayout ? 124 : 56],
          maxZoom: 15,
        });
      } else {
        map.setView([trip.centerLat, trip.centerLng], trip.zoom || 12);
      }
    }
  }, [
    trip.id,
    trip.centerLat,
    trip.centerLng,
    trip.zoom,
    trip.places,
    leftInsetPx,
    rightInsetPx,
    topInsetPx,
    mobileLayout,
  ]);

  // Auto-fit map view when user switches Day 1 / Day 2 / Day 3 / All
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (focusedDayId === 'all') {
      if (trip.places.length > 1) {
        const bounds = L.latLngBounds(trip.places.map((p) => [p.lat, p.lng]));
        map.fitBounds(bounds, {
          animate: false,
          paddingTopLeft: [leftInsetPx + 40, topInsetPx + 64],
          paddingBottomRight: [rightInsetPx + 48, mobileLayout ? 124 : 56],
          maxZoom: 14,
        });
      }
      return;
    }
    const day = trip.days.find((d) => d.id === focusedDayId);
    if (!day || day.stops.length === 0) return;
    const pts = day.stops
      .map((s) => placeById[s.placeId])
      .filter(Boolean)
      .map((p) => [p.lat, p.lng] as [number, number]);
    if (pts.length === 1) {
      map.setView(pts[0], 14, { animate: true });
    } else if (pts.length > 1) {
      map.fitBounds(L.latLngBounds(pts), {
        animate: false,
        paddingTopLeft: [leftInsetPx + 48, topInsetPx + 68],
        paddingBottomRight: [rightInsetPx + 48, mobileLayout ? 124 : 60],
        maxZoom: 15,
      });
    }
  }, [focusedDayId, trip.id]);

  // Attach tiles after fitting the initial view to avoid fetching a second grid.
  useEffect(() => {
    const group = baseLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!satelliteMode) {
      L.tileLayer(
        'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
        {
          subdomains: ['1', '2', '3', '4'],
          maxZoom: 19,
        }
      ).addTo(group);
    } else {
      L.tileLayer(
        'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
        {
          subdomains: ['1', '2', '3', '4'],
          maxZoom: 18,
        }
      ).addTo(group);
      // Road & label overlay on satellite
      L.tileLayer(
        'https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}',
        {
          subdomains: ['1', '2', '3', '4'],
          maxZoom: 18,
        }
      ).addTo(group);
    }
  }, [satelliteMode]);

  // Pan (and zoom in if too zoomed out) smoothly when user selects a place
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedPlaceId) return;
    const p = placeById[selectedPlaceId];
    if (p) {
      if (map.getZoom() < 13) {
        map.setView([p.lat, p.lng], 14, { animate: true });
      } else {
        map.panTo([p.lat, p.lng], { animate: true });
      }
    }
  }, [selectedPlaceId, placeById]);

  // Fly to city when user clicks a city pill in multi-city trip
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTarget) return;
    map.setView([flyTarget.lat, flyTarget.lng], flyTarget.zoom || 12, {
      animate: true,
    });
  }, [flyTarget]);

  // Render Hotel Distance Circles (1km / 3km / 5km)
  useEffect(() => {
    const group = circlesLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const focusedDay =
      focusedDayId === 'all'
        ? null
        : trip.days.find((d) => d.id === focusedDayId) || null;
    trip.places.forEach((p) => {
      if (p.category !== 'hotel' || !p.radiusCircles?.length) return;
      if (activeCategories.length > 0 && !activeCategories.includes('hotel')) {
        return;
      }
      const schedules = placeScheduleBadges[p.id] || [];
      if (
        focusedDay &&
        selectedPlaceId !== p.id &&
        focusedDay.stayHotelId !== p.id &&
        schedules.length > 0 &&
        !schedules.some((s) => s.dayId === focusedDay.id)
      ) {
        return;
      }
      if (hideCandidates && p.priority === 'candidate' && schedules.length === 0) {
        return;
      }

      p.radiusCircles.forEach((km) => {
        const radiusMeters = km * 1000;
        L.circle([p.lat, p.lng], {
          radius: radiusMeters,
          color: '#1977DA',
          weight: 1.6,
          dashArray: '6 5',
          fillColor: '#1977DA',
          fillOpacity: km === 1 ? 0.08 : km === 3 ? 0.05 : 0.03,
          interactive: false,
        }).addTo(group);

        // Place distance label at top edge of the circle (1 deg lat ~ 111.32 km)
        const edgeLat = p.lat + km / 111.32;
        const labelHtml = `<div style="transform:translate(-50%,-50%);white-space:nowrap;background:rgba(25,119,218,0.95);border:1px solid rgba(255,255,255,0.45);color:#fff;font-size:10px;font-weight:600;padding:1.5px 8px;border-radius:999px;box-shadow:0 2px 8px rgba(30,41,59,0.16);">${escapeHtml(
          p.name.slice(0, 6)
        )} · ${km}km</div>`;
        L.marker([edgeLat, p.lng], {
          interactive: false,
          icon: L.divIcon({
            className: 'tripmap-circle-label',
            html: labelHtml,
            iconSize: [0, 0],
          }),
        }).addTo(group);
      });
    });
  }, [
    trip.places,
    trip.days,
    focusedDayId,
    selectedPlaceId,
    hideCandidates,
    placeScheduleBadges,
    activeCategories,
  ]);

  // Render Daily Ordered Routes & Midpoint Transport Badges
  useEffect(() => {
    const group = routesLayerRef.current;
    if (!group) return;
    group.clearLayers();

    // Render non-focused days as subtle ghost dashed routes when focusing a single day
    if (focusedDayId !== 'all') {
      trip.days
        .filter((d) => d.id !== focusedDayId)
        .forEach((day: TripDay) => {
          for (let i = 0; i < day.stops.length - 1; i++) {
            const fromStop = day.stops[i];
            const toStop = day.stops[i + 1];
            const p1 = placeById[fromStop.placeId];
            const p2 = placeById[toStop.placeId];
            if (!p1 || !p2) continue;
            const seg = day.segments[`${fromStop.id}__${toStop.id}`];
            const pathCoords: [number, number][] =
              seg?.polyline && seg.polyline.length > 1
                ? seg.polyline
                : buildCurvedArc(p1.lat, p1.lng, p2.lat, p2.lng, 0.08, 12);
            L.polyline(pathCoords, {
              color: day.color,
              weight: 3,
              opacity: 0.24,
              dashArray: '3 8',
              lineCap: 'round',
              interactive: false,
            }).addTo(group);
          }
        });
    }

    const orderedDays =
      focusedDayId === 'all'
        ? trip.days
        : trip.days.filter((d) => d.id === focusedDayId);

    orderedDays.forEach((day: TripDay) => {
      const lineOpacity = 0.96;
      const lineWeight = focusedDayId === 'all' ? 5 : 6;

      for (let i = 0; i < day.stops.length - 1; i++) {
        const fromStop = day.stops[i];
        const toStop = day.stops[i + 1];
        const p1 = placeById[fromStop.placeId];
        const p2 = placeById[toStop.placeId];
        if (!p1 || !p2) continue;

        const segKey = `${fromStop.id}__${toStop.id}`;
        const seg = day.segments[segKey];
        const mode = seg?.mode || 'taxi';

        let pathCoords: [number, number][];
        if (seg?.polyline && seg.polyline.length > 1 && mode !== 'flight' && mode !== 'train') {
          pathCoords = seg.polyline;
        } else if (mode === 'flight' || mode === 'train') {
          pathCoords = buildCurvedArc(p1.lat, p1.lng, p2.lat, p2.lng, 0.2);
        } else {
          pathCoords = buildCurvedArc(p1.lat, p1.lng, p2.lat, p2.lng, 0.08, 16);
        }

        // Crisp white halo casing for legibility
        L.polyline(pathCoords, {
          color: '#FFFFFF',
          weight: lineWeight + 5,
          opacity: 0.96,
          interactive: false,
        }).addTo(group);

        const isDashed = mode === 'walk' || mode === 'flight' || mode === 'train';
        L.polyline(pathCoords, {
          color: day.color,
          weight: lineWeight,
          opacity: lineOpacity,
          dashArray: isDashed ? '8 6' : undefined,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false,
        }).addTo(group);

        // Direction arrow (minimal chevron on focused single-day route; compact pill on all-days view)
        if (pathCoords.length >= 2) {
          const midIdx = Math.floor(pathCoords.length / 2);
          const midPt = pathCoords[midIdx];
          const prevPt = pathCoords[Math.max(0, midIdx - 1)];
          const nextPt = pathCoords[Math.min(pathCoords.length - 1, midIdx + 1)];
          // In screen space lat increases upward (-dy)
          const angleDeg =
            (Math.atan2(-(nextPt[0] - prevPt[0]), nextPt[1] - prevPt[1]) * 180) /
            Math.PI;

          if (focusedDayId !== 'all') {
            const arrowHtml = `
              <div style="transform:translate(-50%,-50%) rotate(${Math.round(angleDeg)}deg);width:18px;height:18px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                  <path d="M3 1.5L7 5L3 8.5" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
              </div>
            `;
            L.marker(midPt, {
              interactive: false,
              icon: L.divIcon({
                className: 'tripmap-seg-pill',
                html: arrowHtml,
                iconSize: [0, 0],
              }),
            }).addTo(group);
          } else {
            const tSvg = getTransportSvgString(mode, 11);
            const durText = seg?.durationMinutes ? `${seg.durationMinutes}m` : '';
            const badgeHtml = `
              <div style="transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:3px;background:var(--surface);border:1.5px solid ${day.color};color:var(--foreground);padding:2px 7px;border-radius:999px;font-size:10px;font-weight:600;white-space:nowrap;box-shadow:0 3px 10px rgba(16,24,40,0.18);">
                <span style="color:${day.color};display:inline-flex;">${tSvg}</span>
                <span>${durText}</span>
              </div>
            `;
            L.marker(midPt, {
              interactive: false,
              icon: L.divIcon({
                className: 'tripmap-seg-pill',
                html: badgeHtml,
                iconSize: [0, 0],
              }),
            }).addTo(group);
          }
        }
      }
    });
  }, [trip.days, focusedDayId, placeById]);

  // Render Place Markers
  useEffect(() => {
    const group = markersLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const alternatives = new Set(trip.days
      .filter(day => focusedDayId === 'all' || focusedDayId === day.id)
      .flatMap(day => day.alternativeIds || []));
    trip.places.forEach((place) => {
      const isSelected = selectedPlaceId === place.id;
      if (
        activeCategories.length > 0 &&
        !activeCategories.includes(place.category) &&
        !isSelected
      ) {
        return;
      }
      const schedules = placeScheduleBadges[place.id] || [];
      const isUnscheduledCandidate =
        schedules.length === 0 && place.priority === 'candidate';
      if (hideCandidates && isUnscheduledCandidate && !alternatives.has(place.id)) return;

      const focusedMatches =
        focusedDayId === 'all'
          ? schedules
          : schedules.filter((s) => s.dayId === focusedDayId);

      const backup = alternatives.has(place.id) && !focusedMatches.length;
      if (
        focusedDayId !== 'all' &&
        schedules.length > 0 &&
        focusedMatches.length === 0 &&
        !backup &&
        !isSelected
      ) {
        return;
      }

      const dimmed = backup;

      const meta = CATEGORY_META[place.category];

      const primaryBadge = backup ? undefined : focusedMatches[0] || schedules[0];
      const pinColor = primaryBadge ? primaryBadge.color : meta.color;

      const isScheduled = !backup && schedules.length > 0;
      const opacity = dimmed ? '0.45' : '1';
      const bookingDot = place.bookingRequired
        ? `<span title="需提前预约" style="position:absolute;top:-3px;right:-3px;width:10px;height:10px;border-radius:999px;background:#e11d48;border:2px solid #fff;"></span>`
        : '';

      let html = '';
      if (isScheduled) {
        const label =
          focusedDayId !== 'all' && focusedMatches.length > 0
            ? focusedMatches.map((m) => m.order).join(',')
            : `${schedules[0].dayNumber}·${schedules[0].order}`;
        const size = isSelected ? 38 : 30;
        const fontSize = isSelected ? 14 : label.length > 2 ? 10 : 12;
        const borderW = isSelected ? 3.5 : 3;
        const haloRing = isSelected
          ? `<span style="position:absolute;width:68px;height:68px;border-radius:999px;background:${pinColor}24;pointer-events:none;"></span>`
          : '';
        html = `
          <div style="transform:translate(-50%,-50%);opacity:${opacity};position:relative;display:flex;align-items:center;justify-content:center;cursor:pointer;">
            ${haloRing}
            <div style="position:relative;min-width:${size}px;height:${size}px;padding:0 ${label.length > 2 ? '6px' : '0'};border-radius:999px;background:${pinColor};border:${borderW}px solid #ffffff;color:#ffffff;font-weight:700;font-size:${fontSize}px;line-height:1;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(16,24,40,0.28);transition:transform 0.16s cubic-bezier(0.2,0.8,0.2,1);font-variant-numeric:tabular-nums;">
              ${label}
              ${bookingDot}
            </div>
          </div>
        `;
      } else {
        const catSvg = getCategorySvgString(place.category, 12);
        const size = isSelected ? 30 : 24;
        const borderStyle =
          place.priority === 'candidate'
            ? '2px dashed #ffffff'
            : '2px solid #ffffff';
        const haloRing = isSelected
          ? `<span style="position:absolute;width:52px;height:52px;border-radius:999px;background:${pinColor}24;pointer-events:none;"></span>`
          : '';
        html = `
          <div style="transform:translate(-50%,-50%);opacity:${opacity};position:relative;display:flex;align-items:center;justify-content:center;cursor:pointer;">
            ${haloRing}
            <div style="position:relative;width:${size}px;height:${size}px;border-radius:999px;background:${pinColor};border:${borderStyle};color:#ffffff;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(16,24,40,0.22);">
              ${backup ? '<span style="font-size:10px;font-weight:700;">备</span>' : catSvg}
              ${bookingDot}
            </div>
          </div>
        `;
      }

      const marker = L.marker([place.lat, place.lng], {
        title: place.name,
        zIndexOffset: isSelected ? 1000 : isScheduled ? 500 : 100,
        icon: L.divIcon({
          className: 'tripmap-custom-pin',
          html,
          iconSize: [0, 0],
        }),
      });

      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        onSelectPlace(place.id);
      });

      marker.addTo(group);
    });
  }, [
    trip.places,
    trip.days,
    placeScheduleBadges,
    focusedDayId,
    selectedPlaceId,
    hideCandidates,
    activeCategories,
    onSelectPlace,
  ]);

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map || trip.places.length === 0) return;
    let targetPlaces = trip.places;
    if (focusedDayId !== 'all') {
      const day = trip.days.find((d) => d.id === focusedDayId);
      const dayPlaces = (day?.stops || [])
        .map((s) => placeById[s.placeId])
        .filter(Boolean);
      if (dayPlaces.length > 0) targetPlaces = dayPlaces;
    }
    const visiblePlaces =
      activeCategories.length > 0
        ? targetPlaces.filter((p) => activeCategories.includes(p.category))
        : targetPlaces;
    const pts = (visiblePlaces.length > 0 ? visiblePlaces : targetPlaces).map(
      (p) => [p.lat, p.lng] as [number, number]
    );
    const bounds = L.latLngBounds(pts);
    map.fitBounds(bounds, {
      paddingTopLeft: [leftInsetPx + 40, topInsetPx + 68],
      paddingBottomRight: [rightInsetPx + 52, mobileLayout ? 124 : 56],
      maxZoom: 15,
    });
  };

  const selectedPlace = selectedPlaceId ? placeById[selectedPlaceId] : null;
  const selectedScheduleMeta = useMemo(() => {
    if (!selectedPlace) return null;
    for (const d of trip.days) {
      if (focusedDayId !== 'all' && d.id !== focusedDayId) continue;
      const idx = d.stops.findIndex((s) => s.placeId === selectedPlace.id);
      if (idx >= 0) {
        return {
          day: d,
          order: idx + 1,
          timeSlot: d.stops[idx].timeSlot || '',
        };
      }
    }
    for (const d of trip.days) {
      const idx = d.stops.findIndex((s) => s.placeId === selectedPlace.id);
      if (idx >= 0) {
        return {
          day: d,
          order: idx + 1,
          timeSlot: d.stops[idx].timeSlot || '',
        };
      }
    }
    return null;
  }, [selectedPlace, trip.days, focusedDayId]);
  const activeTargetDay =
    trip.days.find((d) => d.id === focusedDayId) || trip.days[0];

  return (
    <div
      className={`relative w-full h-full select-none ${
        pickMode ? 'cursor-crosshair' : ''
      } ${mobileLayout ? 'tripmap-readonly-map' : ''} ${
        !satelliteMode ? 'tripmap-map-muted-tiles' : ''
      }`}
    >
      <div ref={mapContainerRef} className="w-full h-full z-0" />

      {/* Top Floating Controls on Map */}
      {mobileLayout ? (
        <>
          {/* Mobile: Horizontal Day Filter Pills + Category Filter Pills */}
          <div className="absolute top-3 left-3 right-14 z-[500] pointer-events-none space-y-1.5">
            {onChangeFocusedDay && (
              <Surface className="tm-glass pointer-events-auto flex items-center gap-1.5 px-2 py-1.5 rounded-2xl">
                <MapDayFilter mobile days={trip.days} focusedDayId={focusedDayId} onChange={onChangeFocusedDay} />
              </Surface>
            )}

            {/* Mobile Category Filter Pills */}
            <Surface
              className="tm-glass pointer-events-auto inline-flex max-w-full items-center gap-1 overflow-x-auto no-scrollbar px-2 py-1 rounded-2xl"
            >
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => setActiveCategories([])}
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition ${
                  activeCategories.length === 0
                    ? 'bg-accent/10 text-accent-soft-foreground'
                    : 'text-muted hover:text-foreground'
                }`}
              >
                全部类
              </Button>
              {categoryFilters}
            </Surface>
          </div>

          {/* Mobile: Compact Vertical Icon Tool Rail (Top Right) */}
          <div className="absolute top-3 right-3 z-[500] flex flex-col gap-2">
            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              onPress={handleFitAll}
              aria-label="看全图"
              className="tm-glass w-10 h-10 rounded-xl text-foreground flex items-center justify-center min-w-0"
            >
              <LocateFixed className="w-4 h-4" />
            </Button>
            <ToggleButton variant="ghost" isIconOnly size="sm" isSelected={satelliteMode}
              onChange={setSatelliteMode}
              aria-label={satelliteMode ? '切换街道图' : '切换卫星图'}
              className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition ${
                satelliteMode
                  ? 'bg-foreground text-background shadow-xs hover:opacity-90'
                  : 'tm-glass text-foreground'
              }`}
            >
              <Layers className="w-4 h-4" />
            </ToggleButton>
            <ToggleButton variant="ghost" isIconOnly size="sm" isSelected={hideCandidates}
              onChange={setHideCandidates}
              aria-label={hideCandidates ? '显示备选点' : '隐藏备选点'}
              className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition ${
                hideCandidates
                  ? 'bg-foreground text-background shadow-xs hover:opacity-90'
                  : 'tm-glass text-foreground'
              }`}
            >
              {hideCandidates ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </ToggleButton>
          </div>
        </>
      ) : (
        <>
          {/* Desktop Top-Right Floating Day Legend Pill + Filter Popover */}
          <div
            className="absolute top-4 z-[500] pointer-events-none flex flex-col items-end gap-2 transition-[right] duration-200"
            style={{
              right: `${rightInsetPx > 0 ? rightInsetPx + 16 : 16}px`,
            }}
          >
            <div
              className="tripmap-map-pill pointer-events-auto p-1.5 rounded-[14px] flex items-center gap-1"
              style={{
                maxWidth: `max(160px, calc(100vw - ${leftInsetPx + rightInsetPx + 48}px))`,
              }}
            >
              {onChangeFocusedDay && (
                <>
                  <MapDayFilter days={trip.days} focusedDayId={focusedDayId} onChange={onChangeFocusedDay} />
                  <span className="w-px h-4 bg-hairline mx-0.5 shrink-0" aria-hidden="true" />
                </>
              )}

              <Popover isOpen={showFilterMenu} onOpenChange={setShowFilterMenu}>
                <Button variant="ghost" size="sm"
                  type="button"
                  aria-label="筛选地图图层与地点类别"
                  className={`h-auto flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-[9px] transition cursor-pointer shrink-0 ${
                    showFilterMenu || activeCategories.length > 0 || satelliteMode || hideCandidates || pickMode
                      ? 'bg-foreground text-background'
                      : 'text-muted hover:bg-surface-secondary hover:text-foreground'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>筛选</span>
                  {activeCategories.length > 0 && (
                    <span className="text-[10px] opacity-80 tabular-nums">
                      {activeCategories.length}
                    </span>
                  )}
                </Button>
                <Popover.Content placement="bottom end" offset={10} className="z-[2400] rounded-2xl">
                  <Popover.Dialog aria-label="筛选地图图层与地点类别" className="w-[264px] p-3 space-y-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-muted">
                        <span>地点类别</span>
                        {activeCategories.length > 0 && (
                          <Button variant="ghost"
                            type="button"
                            onPress={() => setActiveCategories([])}
                            className="h-auto px-0 text-[length:inherit] [font-weight:inherit] text-accent hover:underline cursor-pointer"
                          >
                            清空
                          </Button>
                        )}
                      </div>
                      {categoryFilters}
                    </div>

                    <div className="pt-2.5 border-t border-hairline grid grid-cols-2 gap-1.5">
                      <ToggleButton variant="ghost" isSelected={satelliteMode}
                        onChange={setSatelliteMode}
                        className={`w-full min-w-0 h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                          satelliteMode
                            ? 'bg-foreground text-background'
                            : 'bg-surface-secondary text-ink-secondary hover:bg-surface-tertiary'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5 shrink-0" />
                        {satelliteMode ? '街道图' : '卫星图'}
                      </ToggleButton>
                      <ToggleButton variant="ghost" isSelected={hideCandidates}
                        onChange={setHideCandidates}
                        className={`w-full min-w-0 h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                          hideCandidates
                            ? 'bg-foreground text-background'
                            : 'bg-surface-secondary text-ink-secondary hover:bg-surface-tertiary'
                        }`}
                      >
                        {hideCandidates ? (
                          <Eye className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5 shrink-0" />
                        )}
                        {hideCandidates ? '显示备选' : '隐藏备选'}
                      </ToggleButton>
                      {onTogglePickMode && (
                        <Button variant="ghost"
                          type="button"
                          onPress={() => {
                            onTogglePickMode();
                            setShowFilterMenu(false);
                          }}
                          className={`w-full min-w-0 h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            pickMode
                              ? 'bg-accent/10 text-accent-soft-foreground'
                              : 'bg-surface-secondary text-ink-secondary hover:bg-surface-tertiary'
                          }`}
                        >
                          <MapPinPlus className="w-3.5 h-3.5 shrink-0" />
                          {pickMode ? '退出标点' : '地图标点'}
                        </Button>
                      )}
                      <Button variant="ghost"
                        type="button"
                        onPress={() => {
                          handleFitAll();
                          setShowFilterMenu(false);
                        }}
                        className={`w-full min-w-0 h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 bg-surface-secondary text-ink-secondary hover:bg-surface-tertiary transition cursor-pointer ${
                          !onTogglePickMode ? 'col-span-2' : ''
                        }`}
                      >
                        <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                        看全图
                      </Button>
                    </div>
                  </Popover.Dialog>
                </Popover.Content>
              </Popover>
            </div>
          </div>

          {/* Desktop Bottom-Right Pure White Zoom Control + Locate */}
          <div
            className="absolute bottom-4 z-[500] pointer-events-auto flex flex-col items-end gap-2 transition-[right] duration-200"
            style={{
              right: `${rightInsetPx > 0 ? rightInsetPx + 16 : 16}px`,
            }}
          >
            {pickMode && onTogglePickMode && (
              <Button variant="ghost"
                type="button"
                onPress={onTogglePickMode}
                className="h-auto tm-glass px-3.5 py-2 rounded-full text-xs font-semibold text-foreground flex items-center gap-1.5 cursor-pointer"
              >
                <MapPinPlus className="w-3.5 h-3.5 text-accent" />
                点击落点 · 退出
              </Button>
            )}

            <Button variant="ghost" isIconOnly
              type="button"
              onPress={handleFitAll}
              aria-label="看全图"
              className="px-0 text-[length:inherit] [font-weight:inherit] tm-glass w-10 h-10 rounded-xl text-foreground hover:bg-surface-hover flex items-center justify-center transition cursor-pointer"
            >
              <LocateFixed className="w-4 h-4" />
            </Button>

            <div className="tm-glass rounded-xl overflow-hidden flex flex-col">
              <Button variant="ghost" isIconOnly
                type="button"
                onPress={() => mapRef.current?.zoomIn()}
                aria-label="放大地图"
                className="px-0 text-[length:inherit] [font-weight:inherit] rounded-none w-10 h-10 flex items-center justify-center text-foreground hover:bg-surface-hover transition cursor-pointer"
              >
                <Plus className="w-[18px] h-[18px]" />
              </Button>
              <div className="h-px bg-hairline" />
              <Button variant="ghost" isIconOnly
                type="button"
                onPress={() => mapRef.current?.zoomOut()}
                aria-label="缩小地图"
                className="px-0 text-[length:inherit] [font-weight:inherit] rounded-none w-10 h-10 flex items-center justify-center text-foreground hover:bg-surface-hover transition cursor-pointer"
              >
                <Minus className="w-[18px] h-[18px]" />
              </Button>
            </div>
          </div>
        </>
      )}

      {!mobileLayout && pickMode && (
        <div
          className="tm-glass absolute z-[500] inline-flex items-center gap-1.5 text-foreground text-xs font-semibold px-4 py-2 rounded-full pointer-events-none"
          style={{
            top: `${topInsetPx > 0 ? topInsetPx + 84 : 96}px`,
            left: `calc(${(leftInsetPx - rightInsetPx) / 2}px + 50%)`,
            transform: 'translateX(-50%)',
          }}
        >
          <MapPinPlus className="w-3.5 h-3.5 text-accent shrink-0" />
          请在地图上点击你要标记的野景点 / 机位 / 民宿位置（平时右键点击地图也可快速标点）
        </div>
      )}

      {/* Selected Place Floating Callout Card */}
      {selectedPlace && (
        <div
          className={`tripmap-map-float rounded-[20px] absolute z-[600] p-4 space-y-2.5 transition-[left] duration-200 ${
            mobileLayout
              ? 'bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] left-3 right-3 max-w-md mx-auto'
              : 'bottom-4 right-16 sm:right-auto sm:w-[356px]'
          }`}
          style={
            !mobileLayout
              ? { left: `${leftInsetPx > 0 ? leftInsetPx + 14 : 16}px` }
              : undefined
          }
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className="text-xs font-semibold tabular-nums"
                  style={{
                    color: selectedScheduleMeta
                      ? selectedScheduleMeta.day.color
                      : CATEGORY_META[selectedPlace.category].color,
                  }}
                >
                  {selectedScheduleMeta
                    ? `${
                        focusedDayId === 'all'
                          ? `D${selectedScheduleMeta.day.dayNumber} · `
                          : ''
                      }第 ${selectedScheduleMeta.order} 站${
                        selectedScheduleMeta.timeSlot
                          ? ` · ${selectedScheduleMeta.timeSlot}`
                          : ''
                      }`
                    : CATEGORY_META[selectedPlace.category].shortLabel}
                </span>
                {selectedPlace.bookingRequired && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-danger-soft text-danger-soft-foreground inline-flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" /> 需预约
                  </span>
                )}
              </div>
              <h3 className="text-[18px] font-semibold tracking-tight text-foreground mt-1 truncate">
                {selectedPlace.name}
              </h3>
              {selectedPlace.address && (
                <p className="text-xs text-muted mt-0.5 line-clamp-1">
                  {selectedPlace.address}
                </p>
              )}
            </div>

            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              onPress={() => onSelectPlace(null)}
              className="text-muted hover:text-foreground w-7 h-7 p-0 rounded-full shrink-0 min-w-0"
              aria-label="关闭"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          {(selectedPlace.visitMinutes > 0 ||
            selectedPlace.cost > 0 ||
            selectedPlace.openingHours) && (
            <div className="flex flex-wrap gap-3 text-[11px] text-muted bg-surface-secondary px-2.5 py-1.5 rounded-xl">
              {selectedPlace.visitMinutes > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-subtle" />
                  建议玩 {formatDuration(selectedPlace.visitMinutes)}
                </span>
              )}
              {selectedPlace.cost > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Banknote className="w-3 h-3 text-subtle" />
                  ¥{selectedPlace.cost}
                  {selectedPlace.category === 'hotel' ? '/晚' : '/人'}
                </span>
              )}
              {selectedPlace.openingHours && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-subtle" />
                  {selectedPlace.openingHours}
                </span>
              )}
            </div>
          )}

          {selectedPlace.bookingNote && (
            <div className="text-xs text-danger-soft-foreground bg-danger-soft px-2.5 py-1.5 rounded-xl line-clamp-2 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              <span>预约提示：{selectedPlace.bookingNote}</span>
            </div>
          )}

          {selectedPlace.notes && (
            <p className="text-xs text-muted leading-relaxed line-clamp-2 sm:line-clamp-3 flex items-start gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
              <span>{selectedPlace.notes}</span>
            </p>
          )}

          {!mobileLayout && selectedPlace.category === 'hotel' && onToggleHotelCircle && (
            <div className="flex items-center gap-1.5 pt-0.5">
              <span className="text-[11px] font-medium text-muted">
                距离参考圈
              </span>
              {[1, 3, 5].map((km) => {
                const on = (selectedPlace.radiusCircles || []).includes(km);
                return (
                  <Button
                    key={km}
                    type="button"
                    onPress={() => onToggleHotelCircle(selectedPlace.id, km)}
                    variant={on ? 'primary' : 'secondary'} size="sm" className="text-[11px]"
                  >
                    {km}km
                  </Button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-separator">
            {mobileLayout ? (
              <>
                <a
                  href={buildAmapNavUrl(selectedPlace)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 px-3 py-2.5 rounded-full text-xs font-semibold bg-accent hover:bg-accent-hover text-accent-foreground flex items-center justify-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5" /> 高德导航
                </a>

                {onViewPlaceDetail && (
                  <Button variant="secondary" size="sm"
                    type="button"
                    onPress={() => onViewPlaceDetail(selectedPlace)}
                    className="flex-1 text-xs flex gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    攻略详情
                    {selectedPlace.images.length > 0 && (
                      <Chip size="sm" className="h-auto leading-normal text-[10px] px-1.5 py-0.2 rounded-full bg-accent/10 text-accent-soft-foreground">{selectedPlace.images.length}图</Chip>
                    )}
                  </Button>
                )}
              </>
            ) : (
              <>
                {activeTargetDay && onQuickAddToDay && (
                  <Button variant="primary" size="sm"
                    type="button"
                    onPress={() => onQuickAddToDay(selectedPlace.id, activeTargetDay.id)}
                    className="flex-1 text-xs flex gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> 加入 Day {activeTargetDay.dayNumber}
                  </Button>
                )}

                {onEditPlace && (
                  <Button variant="secondary" size="sm"
                    type="button"
                    onPress={() => onEditPlace(selectedPlace)}
                    className="text-xs flex gap-1"
                  >
                    <Pencil className="w-3.5 h-3.5" /> 编辑卡片
                  </Button>
                )}

                <a
                  href={buildAmapNavUrl(selectedPlace)}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-full text-xs font-semibold bg-surface-secondary hover:bg-surface-tertiary text-foreground flex items-center gap-1 transition"
                  title="唤起高德地图查看详情或导航"
                >
                  <Navigation className="w-3.5 h-3.5 text-accent" /> 导航
                </a>
              </>
            )}
          </div>
        </div>
      )}

      {/* Subtle Place Count Pill on mobile only */}
      {mobileLayout && !selectedPlace && (
        <Surface
          className="tm-glass absolute z-[400] text-[11px] text-ink-secondary px-3 py-1 rounded-xl pointer-events-none bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] right-32 w-fit"
        >
          {`共 ${trip.places.length} 个收藏点`}
        </Surface>
      )}
    </div>
  );
};
