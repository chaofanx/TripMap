import { Button, Surface, Tabs } from '@heroui/react';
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
} from 'lucide-react';
import type { PlaceCategory, PlaceItem, TripDay, TripPlan } from '../types/trip';
import { CATEGORY_META } from '../constants/ui';
import { buildCurvedArc, formatDuration } from '../utils/geo';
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

  const toggleCategoryFilter = (cat: PlaceCategory) => {
    setActiveCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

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

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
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
              <div style="transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:3px;background:#ffffff;border:1.5px solid ${day.color};color:#16181d;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:600;white-space:nowrap;box-shadow:0 3px 10px rgba(16,24,40,0.14);">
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
            <Surface className="tm-glass pointer-events-auto flex items-center gap-1.5 px-2 py-1.5 rounded-2xl">
              <Tabs
                selectedKey={focusedDayId}
                onSelectionChange={(key) => {
                  if (key != null) onChangeFocusedDay?.(String(key));
                }}
                className="min-w-0 flex-1 w-full gap-0"
              >
                <Tabs.ListContainer className="bg-transparent rounded-none">
                  <Tabs.List
                    aria-label="按天筛选地图行程"
                    className="items-center gap-1.5 p-0"
                  >
                    {onChangeFocusedDay && (
                      <Tabs.Tab
                        id="all"
                        className={`w-auto h-7 inline-flex items-center justify-center px-2.5 rounded-xl text-[11px] font-semibold whitespace-nowrap shrink-0 transition cursor-pointer opacity-100 ${
                          focusedDayId === 'all'
                            ? 'bg-[#16181d] text-white hover:bg-[#272b34]'
                            : 'bg-surface-secondary text-[#363b45] hover:bg-surface-tertiary'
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
                      return (
                        <Tabs.Tab
                          key={d.id}
                          id={d.id}
                          className={`w-auto h-9 md:h-8 inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-xl shrink-0 transition cursor-pointer border whitespace-nowrap opacity-100 ${
                            active
                              ? 'bg-[#16181d] text-white border-transparent'
                              : 'bg-surface-secondary text-[#16181d] border-transparent'
                          }`}
                          style={{
                            opacity: focusedDayId === 'all' || active ? 1 : 0.72,
                            color: active ? '#ffffff' : undefined,
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: d.color }}
                          />
                          D{d.dayNumber}
                          <span className="opacity-70 text-[10px]">({d.stops.length})</span>
                        </Tabs.Tab>
                      );
                    })}
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </Surface>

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
                    : 'text-[#5f6672] hover:text-[#16181d]'
                }`}
              >
                全部类
              </Button>
              {MAP_FILTER_CATEGORIES.map((cat) => {
                const active = activeCategories.includes(cat);
                const meta = CATEGORY_META[cat];
                const count = categoryCounts[cat];
                return (
                  <Button variant="ghost" size="sm"
                    key={cat}
                    type="button"
                    onPress={() => toggleCategoryFilter(cat)}
                    className={`h-7 inline-flex items-center gap-1 px-2 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition ${
                      active
                        ? 'bg-[#16181d] text-white hover:bg-[#272b34]'
                        : 'bg-surface-secondary text-[#363b45] hover:bg-surface-tertiary'
                    }`}
                  >
                    <CategoryIcon category={cat} className="w-3 h-3" />
                    <span>{meta.shortLabel}</span>
                    {count > 0 && (
                      <span className="text-[10px] opacity-75">{count}</span>
                    )}
                  </Button>
                );
              })}
            </Surface>
          </div>

          {/* Mobile: Compact Vertical Icon Tool Rail (Top Right) */}
          <div className="absolute top-3 right-3 z-[500] flex flex-col gap-2">
            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              onPress={handleFitAll}
              aria-label="看全图"
              className="tm-glass w-10 h-10 rounded-xl text-[#16181d] flex items-center justify-center min-w-0"
            >
              <LocateFixed className="w-4 h-4" />
            </Button>
            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              onPress={() => setSatelliteMode(!satelliteMode)}
              aria-label={satelliteMode ? '切换街道图' : '切换卫星图'}
              className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition ${
                satelliteMode
                  ? 'bg-[#16181d] text-white shadow-xs hover:bg-[#272b34]'
                  : 'tm-glass text-[#16181d]'
              }`}
            >
              <Layers className="w-4 h-4" />
            </Button>
            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              onPress={() => setHideCandidates(!hideCandidates)}
              aria-label={hideCandidates ? '显示备选点' : '隐藏备选点'}
              className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition ${
                hideCandidates
                  ? 'bg-[#16181d] text-white shadow-xs hover:bg-[#272b34]'
                  : 'tm-glass text-[#16181d]'
              }`}
            >
              {hideCandidates ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </Button>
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
            <div className="tripmap-map-pill pointer-events-auto p-1.5 rounded-[14px] flex items-center gap-1 max-w-[calc(100vw-460px)] overflow-x-auto no-scrollbar">
              {trip.days.map((d) => {
                const active = focusedDayId === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onChangeFocusedDay?.(active ? 'all' : d.id)}
                    className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-[9px] transition cursor-pointer shrink-0 tabular-nums ${
                      active
                        ? 'bg-surface-secondary text-[#16181d]'
                        : focusedDayId === 'all'
                          ? 'text-[#5f6672] hover:bg-surface-secondary hover:text-[#16181d]'
                          : 'text-[#9aa1ad] hover:bg-surface-secondary hover:text-[#16181d]'
                    }`}
                  >
                    <span
                      className="w-[14px] h-[4px] rounded-full shrink-0"
                      style={{
                        backgroundColor: d.color,
                        opacity: active || focusedDayId === 'all' ? 1 : 0.45,
                      }}
                    />
                    D{d.dayNumber}
                  </button>
                );
              })}

              <span className="w-px h-4 bg-[#eceef2] mx-0.5 shrink-0" aria-hidden="true" />

              <button
                type="button"
                onClick={() => setShowFilterMenu((v) => !v)}
                aria-expanded={showFilterMenu}
                aria-label="筛选地图图层与地点类别"
                className={`flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 rounded-[9px] transition cursor-pointer shrink-0 ${
                  showFilterMenu || activeCategories.length > 0 || satelliteMode || hideCandidates || pickMode
                    ? 'bg-[#16181d] text-white'
                    : 'text-[#5f6672] hover:bg-surface-secondary hover:text-[#16181d]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>筛选</span>
                {activeCategories.length > 0 && (
                  <span className="text-[10px] opacity-80 tabular-nums">
                    {activeCategories.length}
                  </span>
                )}
              </button>
            </div>

            {showFilterMenu && (
              <div className="tripmap-map-float pointer-events-auto w-[264px] rounded-2xl p-3 space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#5f6672]">
                    <span>地点类别</span>
                    {activeCategories.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveCategories([])}
                        className="text-[#1a6dff] hover:underline cursor-pointer"
                      >
                        清空
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {MAP_FILTER_CATEGORIES.map((cat) => {
                      const active = activeCategories.includes(cat);
                      const meta = CATEGORY_META[cat];
                      const count = categoryCounts[cat];
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => toggleCategoryFilter(cat)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium transition cursor-pointer ${
                            active
                              ? 'bg-[#16181d] text-white'
                              : 'bg-surface-secondary text-[#363b45] hover:bg-surface-tertiary'
                          }`}
                        >
                          <CategoryIcon category={cat} className="w-3 h-3 shrink-0" />
                          <span>{meta.shortLabel}</span>
                          <span
                            className={`text-[10px] tabular-nums ${
                              active ? 'text-white/80' : 'text-[#9aa1ad]'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2.5 border-t border-[#eceef2] grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSatelliteMode(!satelliteMode)}
                    className={`h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      satelliteMode
                        ? 'bg-[#16181d] text-white'
                        : 'bg-surface-secondary text-[#363b45] hover:bg-surface-tertiary'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {satelliteMode ? '街道图' : '卫星图'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHideCandidates(!hideCandidates)}
                    className={`h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                      hideCandidates
                        ? 'bg-[#16181d] text-white'
                        : 'bg-surface-secondary text-[#363b45] hover:bg-surface-tertiary'
                    }`}
                  >
                    {hideCandidates ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5" />
                    )}
                    {hideCandidates ? '显示备选' : '隐藏备选'}
                  </button>
                  {onTogglePickMode && (
                    <button
                      type="button"
                      onClick={() => {
                        onTogglePickMode();
                        setShowFilterMenu(false);
                      }}
                      className={`h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
                        pickMode
                          ? 'bg-accent/10 text-accent-soft-foreground'
                          : 'bg-surface-secondary text-[#363b45] hover:bg-surface-tertiary'
                      }`}
                    >
                      <MapPinPlus className="w-3.5 h-3.5" />
                      {pickMode ? '退出标点' : '地图标点'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      handleFitAll();
                      setShowFilterMenu(false);
                    }}
                    className="h-8 px-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 bg-surface-secondary text-[#363b45] hover:bg-surface-tertiary transition cursor-pointer"
                  >
                    <LocateFixed className="w-3.5 h-3.5" />
                    看全图
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Desktop Bottom-Right Pure White Zoom Control + Locate */}
          <div
            className="absolute bottom-4 z-[500] pointer-events-auto flex flex-col items-end gap-2 transition-[right] duration-200"
            style={{
              right: `${rightInsetPx > 0 ? rightInsetPx + 16 : 16}px`,
            }}
          >
            {pickMode && onTogglePickMode && (
              <button
                type="button"
                onClick={onTogglePickMode}
                className="tm-glass px-3.5 py-2 rounded-full text-xs font-semibold text-[#16181d] flex items-center gap-1.5 cursor-pointer"
              >
                <MapPinPlus className="w-3.5 h-3.5 text-accent" />
                点击落点 · 退出
              </button>
            )}

            <button
              type="button"
              onClick={handleFitAll}
              aria-label="看全图"
              title="看全图"
              className="tm-glass w-10 h-10 rounded-xl text-[#16181d] hover:bg-white flex items-center justify-center transition cursor-pointer"
            >
              <LocateFixed className="w-4 h-4" />
            </button>

            <div className="tm-glass rounded-xl overflow-hidden flex flex-col">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                aria-label="放大地图"
                className="w-10 h-10 flex items-center justify-center text-[#16181d] hover:bg-white transition cursor-pointer"
              >
                <Plus className="w-[18px] h-[18px]" />
              </button>
              <div className="h-px bg-[#eceef2]" />
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                aria-label="缩小地图"
                className="w-10 h-10 flex items-center justify-center text-[#16181d] hover:bg-white transition cursor-pointer"
              >
                <Minus className="w-[18px] h-[18px]" />
              </button>
            </div>
          </div>
        </>
      )}

      {!mobileLayout && pickMode && (
        <div
          className="tm-glass absolute z-[500] inline-flex items-center gap-1.5 text-[#16181d] text-xs font-semibold px-4 py-2 rounded-full pointer-events-none"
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
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#e11d48]/10 text-[#be123c] inline-flex items-center gap-1">
                    <AlertCircle className="w-3 h-3" /> 需预约
                  </span>
                )}
              </div>
              <h3 className="text-[18px] font-semibold tracking-tight text-[#16181d] mt-1 truncate">
                {selectedPlace.name}
              </h3>
              {selectedPlace.address && (
                <p className="text-xs text-[#5f6672] mt-0.5 line-clamp-1">
                  {selectedPlace.address}
                </p>
              )}
            </div>

            <Button variant="ghost" size="sm"
              type="button"
              onPress={() => onSelectPlace(null)}
              className="text-xs text-[#9aa1ad] hover:text-[#16181d] w-7 h-7 p-0 rounded-full shrink-0 min-w-0"
              aria-label="关闭"
            >
              ✕
            </Button>
          </div>

          {(selectedPlace.visitMinutes > 0 ||
            selectedPlace.cost > 0 ||
            selectedPlace.openingHours) && (
            <div className="flex flex-wrap gap-3 text-[11px] text-[#5f6672] bg-surface-secondary px-2.5 py-1.5 rounded-xl">
              {selectedPlace.visitMinutes > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[#9aa1ad]" />
                  建议玩 {formatDuration(selectedPlace.visitMinutes)}
                </span>
              )}
              {selectedPlace.cost > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Banknote className="w-3 h-3 text-[#9aa1ad]" />
                  ¥{selectedPlace.cost}
                  {selectedPlace.category === 'hotel' ? '/晚' : '/人'}
                </span>
              )}
              {selectedPlace.openingHours && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-[#9aa1ad]" />
                  {selectedPlace.openingHours}
                </span>
              )}
            </div>
          )}

          {selectedPlace.bookingNote && (
            <div className="text-xs text-rose-800 bg-rose-500/8 px-2.5 py-1.5 rounded-xl line-clamp-2 flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              <span>预约提示：{selectedPlace.bookingNote}</span>
            </div>
          )}

          {selectedPlace.notes && (
            <p className="text-xs text-[#5f6672] leading-relaxed line-clamp-2 sm:line-clamp-3 flex items-start gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
              <span>{selectedPlace.notes}</span>
            </p>
          )}

          {!mobileLayout && selectedPlace.category === 'hotel' && onToggleHotelCircle && (
            <div className="flex items-center gap-1.5 pt-0.5">
              <span className="text-[11px] font-medium text-[#5f6672]">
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

          <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-900/[0.06]">
            {mobileLayout ? (
              <>
                <a
                  href={`https://uri.amap.com/marker?position=${selectedPlace.lng},${
                    selectedPlace.lat
                  }&name=${encodeURIComponent(selectedPlace.name)}`}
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
                      <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-accent/10 text-accent-soft-foreground">
                        {selectedPlace.images.length}图
                      </span>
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
                  href={`https://uri.amap.com/marker?position=${selectedPlace.lng},${
                    selectedPlace.lat
                  }&name=${encodeURIComponent(selectedPlace.name)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-full text-xs font-semibold bg-surface-secondary hover:bg-surface-tertiary text-[#16181d] flex items-center gap-1 transition"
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
          className="tm-glass absolute z-[400] text-[11px] text-[#363b45] px-3 py-1 rounded-xl pointer-events-none bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] right-32 w-fit"
        >
          {`共 ${trip.places.length} 个收藏点`}
        </Surface>
      )}
    </div>
  );
};
