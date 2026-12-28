'use client';

import { Button, toast } from '@heroui/react';
import {
  Clock,
  CopyPlus,
  ExternalLink,
  MapPin,
  Navigation,
  StickyNote,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { clonePublicShareAction } from '@/actions/shares';
import { DayTabs } from '@/components/DayTabs';
import { CategoryIcon, TransportIcon } from '@/components/icons/TripIcons';
import { ImagePreview } from '@/components/ImagePreview';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { assessDayWorkload, CATEGORY_META, TRANSPORT_META } from '@/constants/ui';
import { getStopMinutes, type PlaceItem, type TripPlan } from '@/types/trip';
import { summarizeDay } from '@/utils/dayFormat';
import { buildAmapNavUrl, formatDistance, formatDuration } from '@/utils/geo';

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

export function PublicShareInteractive({
  token,
  trip,
  isAuthenticated,
  showDate,
  amapJsKey,
  amapSecurityCode,
}: {
  token: string;
  trip: TripPlan;
  isAuthenticated: boolean;
  showDate: boolean;
  amapJsKey: string;
  amapSecurityCode: string;
}) {
  const router = useRouter();
  const [focusedDayId, setFocusedDayId] = useState<string>('all');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const [flyTarget, setFlyTarget] = useState<{
    lng: number;
    lat: number;
    zoom?: number;
    seq: number;
  } | null>(null);

  const placeById = useMemo(
    () => new Map<string, PlaceItem>(trip.places.map((p) => [p.id, p])),
    [trip.places]
  );

  const visibleDays = useMemo(
    () => (focusedDayId === 'all' ? trip.days : trip.days.filter((d) => d.id === focusedDayId)),
    [trip.days, focusedDayId]
  );

  const handleClone = async () => {
    if (!isAuthenticated) {
      router.push(`/login?next=${encodeURIComponent(`/s/${token}`)}`);
      return;
    }
    setCloning(true);
    try {
      const res = await clonePublicShareAction(token);
      if (!res.ok) {
        toast.danger(res.message);
        return;
      }
      toast.success('已复制到你的行程空间');
      router.push(`/trip/${encodeURIComponent(res.tripId)}/plan`);
    } finally {
      setCloning(false);
    }
  };

  const actionBar = (
    <div className="flex items-center gap-2 shrink-0">
      <ThemeToggle />
      <Button
        type="button"
        size="sm"
        variant={showMap ? 'primary' : 'outline'}
        onPress={() => setShowMap((v) => !v)}
        className="rounded-xl text-xs font-semibold gap-1.5"
      >
        <MapPin className="w-3.5 h-3.5" />
        {showMap ? '收起地图' : '展开地图'}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="primary"
        isDisabled={cloning}
        onPress={() => void handleClone()}
        className="rounded-xl text-xs font-semibold gap-1.5"
      >
        <CopyPlus className="w-3.5 h-3.5" />
        {cloning ? '复制中…' : isAuthenticated ? '复制到我的行程' : '登录后复制'}
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      <DayTabs
        days={trip.days}
        focusedDayId={focusedDayId}
        onChange={(id) => setFocusedDayId(id)}
        shared
        headerExtra={actionBar}
        headerClassName="flex flex-wrap items-center justify-between gap-2"
        panelClassName="space-y-4 pt-4"
      >

      {showMap && (
        <div className="h-[360px] md:h-[460px] rounded-3xl overflow-hidden shadow-surface border border-hairline bg-surface">
          <TripMapCanvas
            trip={trip}
            focusedDayId={focusedDayId === 'all' ? trip.days[0]?.id || '' : focusedDayId}
            selectedPlaceId={selectedPlaceId}
            onSelectPlace={(id) => setSelectedPlaceId(id)}
            pickMode={false}
            flyTarget={flyTarget}
          />
        </div>
      )}

      <div className="space-y-5">
        {visibleDays.map((day, idx) => {
          const dayNum = trip.days.findIndex((d) => d.id === day.id) + 1 || idx + 1;
          const placeRecord = Object.fromEntries(trip.places.map((p) => [p.id, p]));
          const summary = summarizeDay(day, placeRecord, Math.max(1, trip.travelersCount || 1));
          const workload = assessDayWorkload(summary.visitMins, summary.transitMins, day.stops.length);
          return (
            <section
              key={day.id}
              className="rounded-3xl bg-surface shadow-surface border border-hairline/70 overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-hairline flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex items-center justify-center h-7 px-2.5 rounded-xl bg-accent-soft text-accent-soft-foreground text-xs font-extrabold">
                    D{dayNum}
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-extrabold text-foreground truncate">
                      {day.title || `第 ${dayNum} 天`}
                    </h2>
                    {showDate && day.date && (
                      <div className="text-[11px] text-muted">{day.date}</div>
                    )}
                  </div>
                </div>
                <span className="text-xs text-muted">
                  <span className={`mr-2 rounded-full px-2 py-1 text-xs ${workload.bgClass} ${workload.textClass}`}>
                    {workload.badge}
                  </span>
                  {day.stops.length} 站{summary.visitMins > 0 ? ` · 约 ${formatDuration(summary.visitMins)}` : ''}
                </span>
              </div>

              <div className="divide-y divide-hairline">
                {day.stops.map((stop, stopIdx) => {
                  const place = placeById.get(stop.placeId);
                  if (!place) return null;
                  const meta = CATEGORY_META[place.category] ?? CATEGORY_META.spot;
                  const navUrl =
                    place.lng && place.lat
                      ? buildAmapNavUrl(place)
                      : null;
                  const nextStop = day.stops[stopIdx + 1];
                  const seg = nextStop ? day.segments?.[`${stop.id}__${nextStop.id}`] : undefined;
                  const minutes = getStopMinutes(stop, place);
                  const noteText = stop.stopMemo || place.notes;

                  return (
                    <div key={stop.id} className="p-4 sm:px-5 space-y-2.5">
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPlaceId(place.id);
                            if (place.lng && place.lat) {
                              setShowMap(true);
                              setFlyTarget({
                                lng: place.lng,
                                lat: place.lat,
                                zoom: 15,
                                seq: Date.now(),
                              });
                            }
                          }}
                          className="w-7 h-7 rounded-full bg-surface-secondary text-foreground text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 hover:bg-accent-soft hover:text-accent"
                        >
                          {stopIdx + 1}
                        </button>

                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-foreground">{place.name}</span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-surface-secondary text-ink-secondary">
                              <CategoryIcon category={place.category} className="w-3 h-3" />
                              {meta.label}
                            </span>
                            {(stop.timeSlot || minutes > 0) && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-muted">
                                <Clock className="w-3 h-3" />
                                {stop.timeSlot || ''}
                                {stop.timeSlot && minutes > 0 ? ' · ' : ''}
                                {minutes > 0 ? `${minutes}分钟` : ''}
                              </span>
                            )}
                          </div>
                          {(place.address || place.district) && (
                            <p className="text-xs text-muted">{place.address || place.district}</p>
                          )}
                          {noteText && (
                            <p className="text-xs text-ink-secondary bg-surface-secondary/70 rounded-xl px-3 py-2 flex items-start gap-1.5">
                              <StickyNote className="w-3.5 h-3.5 shrink-0 mt-0.5 text-muted" />
                              <span>{noteText}</span>
                            </p>
                          )}
                          {Array.isArray(place.images) && place.images.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {place.images.map((src) => (
                                <button
                                  key={src}
                                  type="button"
                                  onClick={() => setPreviewImage(src)}
                                  className="w-20 h-20 rounded-xl overflow-hidden border border-hairline bg-surface-secondary"
                                >
                                  <img src={src} alt={place.name} className="w-full h-full object-cover" />
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {navUrl && (
                          <a
                            href={navUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="高德导航"
                            className="p-2 rounded-xl text-muted hover:text-accent hover:bg-accent-soft shrink-0"
                          >
                            <Navigation className="w-4 h-4" />
                          </a>
                        )}
                      </div>

                      {seg && nextStop && (
                        <div className="ml-10 flex items-center gap-2 text-[11px] text-muted">
                          <TransportIcon mode={seg.mode} className="w-3.5 h-3.5" />
                          <span>{TRANSPORT_META[seg.mode]?.label || seg.mode}</span>
                          {seg.durationMinutes ? <span>{formatDuration(seg.durationMinutes)}</span> : null}
                          {seg.distanceMeters ? <span>{formatDistance(seg.distanceMeters)}</span> : null}
                          {(seg.autoSummary || seg.transportNote) && (
                            <span className="truncate">{seg.autoSummary || seg.transportNote}</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      </DayTabs>

      {previewImage && (
        <ImagePreview src={previewImage} onDismiss={() => setPreviewImage(null)} />
      )}
    </div>
  );
}
