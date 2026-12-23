import { Button, Surface, Tabs, toast } from '@heroui/react';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BedDouble,
  Clock,
  CopyPlus,
  ExternalLink,
  Home,
  Loader2,
  Luggage,
  MapPin,
  Navigation,
  ShieldCheck,
  StickyNote,
} from 'lucide-react';
import {
  CategoryIcon,
  TransportIcon,
} from '@/components/icons/TripIcons';
import { ImagePreview } from '@/components/ImagePreview';
import { TripMapCanvas } from '@/components/TripMapCanvas';
import { CityCover } from '@/components/ui/CityCover';
import {
  assessDayWorkload,
  CATEGORY_META,
  TRANSPORT_META,
} from '@/constants/ui';
import { useViewport } from '@/hooks/useViewport';
import type { AuthUser } from '@/services/authService';
import {
  clonePublicShare,
  fetchPublicShare,
  type PublicShareMeta,
} from '@/services/shareService';
import {
  getStopMinutes,
  type PlaceItem,
  type TripDay,
  type TripPlan,
} from '@/types/trip';
import { alternativeNames } from '@/utils/alternatives';
import {
  formatDistance,
  formatDuration,
  formatTripCitiesLabel,
  getTripCities,
} from '@/utils/geo';

interface PublicSharePageProps {
  token: string;
  currentUser: AuthUser | null;
  onBackHome: () => void;
  onClonedTrip: (tripId: string) => Promise<void>;
}

function buildAmapNavUrl(place: PlaceItem): string {
  return `https://uri.amap.com/marker?position=${place.lng},${
    place.lat
  }&name=${encodeURIComponent(place.name)}&coordinate=gaode&callnative=1`;
}

export function PublicSharePage({
  token,
  currentUser,
  onBackHome,
  onClonedTrip,
}: PublicSharePageProps) {
  const { isMobile } = useViewport();
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');
  const [trip, setTrip] = useState<TripPlan | null>(null);
  const [shareMeta, setShareMeta] = useState<PublicShareMeta | null>(null);
  const [focusedDayId, setFocusedDayId] = useState<string>('all');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [flyTarget, setFlyTarget] = useState<{
    lng: number;
    lat: number;
    zoom?: number;
    seq: number;
  } | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setError('');
    void fetchPublicShare(token).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.trip || !res.share) {
        setNotFound(Boolean(res.notFound));
        setError(res.message || '分享链接不存在或已关闭');
        setTrip(null);
        return;
      }
      setTrip(res.trip);
      setShareMeta(res.share);
      setFocusedDayId('all');
      setSelectedPlaceId(null);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const placeById = useMemo(() => {
    const map: Record<string, PlaceItem> = {};
    if (trip) {
      for (const p of trip.places) map[p.id] = p;
    }
    return map;
  }, [trip]);

  const visibleDays: TripDay[] = useMemo(() => {
    if (!trip) return [];
    if (focusedDayId === 'all') return trip.days;
    return trip.days.filter((d) => d.id === focusedDayId);
  }, [trip, focusedDayId]);

  const handleFocusPlace = (place: PlaceItem) => {
    setSelectedPlaceId(place.id);
    setFlyTarget((prev) => ({
      lng: place.lng,
      lat: place.lat,
      zoom: 15,
      seq: (prev?.seq ?? 0) + 1,
    }));
  };

  const handleClone = async () => {
    if (!currentUser || cloning) return;
    setCloning(true);
    const res = await clonePublicShare(token);
    setCloning(false);
    if (!res.ok || !res.tripId) {
      toast.danger(res.message || '复制为我的行程失败');
      return;
    }
    toast.success('已复制到你的行程列表');
    await onClonedTrip(res.tripId);
  };

  if (loading) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center tripmap-ambient-bg text-[#5f6672] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-accent" />
        <span className="text-sm font-semibold">正在加载分享行程...</span>
      </div>
    );
  }

  if (!trip) {
    return (
      <div className="min-h-dvh w-screen flex items-center justify-center tripmap-ambient-bg p-4">
        <Surface className="shadow-surface max-w-md w-full rounded-3xl p-7 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-accent/10 text-accent-soft-foreground flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-[#16181d]">
              {notFound ? '分享链接不存在或已关闭' : '加载分享行程失败'}
            </h1>
            <p className="text-xs text-[#5f6672]">
              {error || '作者可能已重置链接或关闭公开分享。'}
            </p>
          </div>
          {currentUser && (
            <Button variant="primary" size="sm" type="button" onPress={onBackHome}>
              <Home className="w-3.5 h-3.5 mr-1.5" />
              返回我的行程
            </Button>
          )}
        </Surface>
      </div>
    );
  }

  const citiesLabel = formatTripCitiesLabel(getTripCities(trip));

  const renderDayCard = (day: TripDay) => {
    const stayHotel = day.stayHotelId ? placeById[day.stayHotelId] : null;
    const totalVisitMins = day.stops.reduce(
      (sum, stop) => sum + getStopMinutes(stop, placeById[stop.placeId]),
      0
    );
    const totalTransitMins = day.stops.reduce((sum, stop, idx) => {
      if (idx === 0) return sum;
      const prev = day.stops[idx - 1];
      const seg = day.segments[`${prev.id}__${stop.id}`];
      return sum + (seg?.durationMinutes || 0);
    }, 0);
    const workload = assessDayWorkload(totalVisitMins, totalTransitMins, day.stops.length);
    const altText = alternativeNames(day, placeById);

    return (
      <Surface
        key={day.id}
        className={`rounded-2xl overflow-hidden ${isMobile ? '' : 'tripmap-map-float'}`}
      >
        <div
          className="h-1 w-full"
          style={{ backgroundColor: day.color || '#1977DA' }}
        />
        <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold text-white"
                style={{ backgroundColor: day.color || '#1977DA' }}
              >
                Day {day.dayNumber}
              </span>
              {shareMeta?.showDate && day.date && (
                <span className="text-[11px] font-semibold text-[#5f6672]">
                  {day.date}
                </span>
              )}
              <span
                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${workload.bgClass} ${workload.textClass}`}
              >
                {workload.badge}
              </span>
            </div>
            {day.title && (
              <h3 className="text-sm font-semibold text-[#16181d] mt-1 leading-snug">
                {day.title}
              </h3>
            )}
          </div>
          <span className="text-[11px] text-[#5f6672] shrink-0">
            {day.stops.length} 站
          </span>
        </div>

        {(stayHotel || day.luggageNote) && (
          <div className="rounded-xl bg-surface-secondary px-3 py-2 text-[11.5px] text-[#363b45] space-y-1">
            {stayHotel && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => handleFocusPlace(stayHotel)}
                  className="inline-flex items-center gap-1.5 font-semibold text-accent-soft-foreground hover:underline text-left truncate"
                >
                  <BedDouble className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">当晚入住：{stayHotel.name}</span>
                </button>
                <a
                  href={buildAmapNavUrl(stayHotel)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-accent hover:underline shrink-0"
                >
                  导航
                </a>
              </div>
            )}
            {day.luggageNote && (
              <div className="flex items-start gap-1.5 text-[#5f6672]">
                <Luggage className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#9aa1ad]" />
                <span>{day.luggageNote}</span>
              </div>
            )}
          </div>
        )}

        {day.stops.length === 0 ? (
          <p className="text-xs text-[#5f6672] py-2">当天暂无安排站点</p>
        ) : (
          <div className="space-y-2">
            {day.stops.map((stop, idx) => {
              const place = placeById[stop.placeId];
              if (!place) return null;
              const cat = CATEGORY_META[place.category];
              const stayMins = getStopMinutes(stop, place);
              const nextStop = day.stops[idx + 1];
              const seg = nextStop ? day.segments[`${stop.id}__${nextStop.id}`] : null;
              const isSelected = selectedPlaceId === place.id;

              return (
                <div key={stop.id} className="space-y-1.5">
                  <div
                    className={`rounded-xl p-3 transition ${
                      isSelected
                        ? 'bg-white ring-[1.5px] ring-accent'
                        : 'bg-surface-secondary hover:bg-surface-tertiary'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleFocusPlace(place)}
                        className="flex items-start gap-2 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span
                          className="w-5 h-5 rounded-full text-[11px] font-semibold text-white flex items-center justify-center shrink-0 mt-0.5"
                          style={{ backgroundColor: day.color || '#1977DA' }}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {stop.timeSlot && (
                              <span className="text-[11px] font-semibold text-accent-soft-foreground bg-accent/10 px-1.5 py-0.5 rounded-md">
                                {stop.timeSlot}
                              </span>
                            )}
                            <span className="text-sm font-semibold text-[#16181d] break-words">
                              {place.name}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-[#5f6672]">
                            <span className="inline-flex items-center gap-1">
                              <CategoryIcon category={place.category} className="w-3 h-3" />
                              {cat.label}
                            </span>
                            {stayMins > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="w-3 h-3" />
                                约 {formatDuration(stayMins)}
                              </span>
                            )}
                            {place.cost > 0 && <span>参考 ¥{place.cost}</span>}
                          </div>
                        </div>
                      </button>

                      <a
                        href={buildAmapNavUrl(place)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white shadow-xs text-[11px] font-semibold text-accent-soft-foreground shrink-0 transition"
                      >
                        <Navigation className="w-3 h-3" />
                        导航
                      </a>
                    </div>

                    {place.openingHours && (
                      <p className="text-[11px] text-[#5f6672] mt-1.5">
                        营业：{place.openingHours}
                      </p>
                    )}

                    {(place.bookingRequired || place.bookingNote) && (
                      <p className="mt-1.5 rounded-xl bg-amber-500/8 px-2.5 py-1.5 text-[11px] text-amber-800">
                        预约提醒：{place.bookingNote || '需提前预约'}
                      </p>
                    )}

                    {stop.stopMemo && (
                      <p className="mt-1.5 text-[11.5px] text-[#363b45] bg-(--card-bg) rounded-xl px-2.5 py-1.5">
                        {stop.stopMemo}
                      </p>
                    )}

                    {place.notes && (
                      <p className="mt-1.5 text-[11.5px] text-[#5f6672] leading-relaxed whitespace-pre-wrap">
                        {place.notes}
                      </p>
                    )}

                    {place.sourceUrl && (
                      <a
                        href={place.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 mt-1.5 text-[11px] font-medium text-accent hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
                        查看攻略来源
                      </a>
                    )}

                    {shareMeta?.includeImages && place.images.length > 0 && (
                      <div className="flex gap-2 overflow-x-auto pt-2">
                        {place.images.map((src) => (
                          <button
                            key={src}
                            type="button"
                            onClick={() => setPreviewImage(src)}
                            className="shrink-0 rounded-xl overflow-hidden cursor-pointer hover:opacity-90 transition"
                          >
                            <img
                              src={src}
                              alt={`${place.name} 攻略配图`}
                              className="w-16 h-16 object-cover block"
                            />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {seg && (
                    <div className="flex items-center gap-1.5 pl-6 text-[11px] text-[#5f6672]">
                      <TransportIcon mode={seg.mode} className="w-3 h-3 text-[#9aa1ad]" />
                      <span>
                        {TRANSPORT_META[seg.mode].short} · {formatDistance(seg.distanceMeters)} · 约{' '}
                        {formatDuration(seg.durationMinutes)}
                        {seg.cost > 0 ? ` · ¥${seg.cost}` : ''}
                      </span>
                      {seg.transportNote && (
                        <span className="truncate text-[#9aa1ad]">
                          （{seg.transportNote}）
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {altText && (
          <p className="text-[11px] text-[#5f6672] bg-surface-secondary rounded-xl px-3 py-1.5">
            当天备选：{altText}
          </p>
        )}

        {day.dayNote && (
          <div className="flex items-start gap-1.5 text-[11.5px] text-[#5f6672] bg-surface-secondary rounded-xl px-3 py-2">
            <StickyNote className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#9aa1ad]" />
            <span className="whitespace-pre-wrap">{day.dayNote}</span>
          </div>
        )}
        </div>
      </Surface>
    );
  };

  if (isMobile) {
    return (
      <div className="min-h-dvh w-full tripmap-ambient-bg safe-pb">
        <header className="sticky top-0 z-30 safe-pt px-3 pt-2.5 pb-2">
          <div className="tm-glass rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <img src="/tripmap.svg" alt="TripMap" className="w-5 h-5 rounded-md shrink-0" />
                <h1 className="text-sm font-semibold text-[#16181d] truncate">
                  {trip.name}
                </h1>
              </div>
              <p className="text-[11px] text-[#5f6672] truncate mt-0.5">
                {citiesLabel} · {trip.days.length} 天 · 只读脱敏攻略
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {currentUser && (
                <Button
                  variant="primary"
                  size="sm"
                  type="button"
                  isDisabled={cloning}
                  onPress={() => void handleClone()}
                  className="text-xs flex items-center gap-1"
                >
                  {cloning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CopyPlus className="w-3.5 h-3.5" />
                  )}
                  复制行程
                </Button>
              )}
            </div>
          </div>
        </header>

        <div className="px-3 space-y-3 pb-8">
          <Tabs
            selectedKey={focusedDayId}
            onSelectionChange={(key) => {
              if (key != null) setFocusedDayId(String(key));
            }}
            className="w-full min-w-0 gap-0"
          >
            <Tabs.ListContainer className="bg-transparent rounded-none">
              <Tabs.List
                aria-label="按天筛选行程"
                className="items-center gap-1.5 p-0 py-0.5"
              >
                <Tabs.Tab
                  id="all"
                  className={`w-auto h-auto inline-flex items-center justify-center px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer opacity-100 border ${
                    focusedDayId === 'all'
                      ? 'bg-[#16181d] text-white border-[#16181d]'
                      : 'bg-(--card-bg) text-[#363b45] border-(--glass-border)'
                  }`}
                  style={
                    focusedDayId === 'all' ? { color: '#ffffff' } : undefined
                  }
                >
                  全部 ({trip.days.length}天)
                </Tabs.Tab>
                {trip.days.map((d) => (
                  <Tabs.Tab
                    key={d.id}
                    id={d.id}
                    className={`w-auto h-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer opacity-100 border ${
                      focusedDayId === d.id
                        ? 'bg-[#16181d] text-white border-[#16181d]'
                        : 'bg-(--card-bg) text-[#363b45] border-(--glass-border)'
                    }`}
                    style={
                      focusedDayId === d.id ? { color: '#ffffff' } : undefined
                    }
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: d.color || '#1977DA' }}
                    />
                    D{d.dayNumber}
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>

          <div className="h-[36vh] min-h-[240px] rounded-3xl overflow-hidden border border-[#eceef2] shadow-surface tripmap-readonly-map">
            <TripMapCanvas
              trip={trip}
              focusedDayId={focusedDayId}
              selectedPlaceId={selectedPlaceId}
              flyTarget={flyTarget}
              mobileLayout
              onChangeFocusedDay={setFocusedDayId}
              onSelectPlace={setSelectedPlaceId}
            />
          </div>

          <div className="space-y-3">
            {visibleDays.map(renderDayCard)}
          </div>
        </div>
        {previewImage && (
          <ImagePreview src={previewImage} onDismiss={() => setPreviewImage(null)} />
        )}
      </div>
    );
  }

  return (
    <div className="relative h-dvh w-screen overflow-hidden tripmap-ambient-bg">
      {/* Fullscreen interactive read-only map */}
      <div className="absolute inset-0">
        <TripMapCanvas
          trip={trip}
          focusedDayId={focusedDayId}
          selectedPlaceId={selectedPlaceId}
          flyTarget={flyTarget}
          leftInsetPx={404}
          topInsetPx={84}
          onChangeFocusedDay={setFocusedDayId}
          onSelectPlace={setSelectedPlaceId}
        />
      </div>

      {/* Floating top header */}
      <header className="pointer-events-none absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-3">
        <Surface className="pointer-events-auto tripmap-map-float rounded-2xl px-3.5 py-2 flex items-center gap-3 min-w-0 max-w-2xl">
          <span className="w-9 h-9 rounded-[10px] overflow-hidden shrink-0 shadow-2xs">
            <CityCover seed={getTripCities(trip)[0] || trip.id} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold text-[#16181d] truncate">
                {trip.name}
              </h1>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1a6dff]/10 text-[#1252cc] text-[10.5px] font-semibold shrink-0">
                <ShieldCheck className="w-3 h-3" />
                只读脱敏分享
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[#5f6672] mt-0.5">
              <span className="inline-flex items-center gap-1">
                <MapPin className="w-3 h-3" />
                {citiesLabel}
              </span>
              <span>·</span>
              <span>{trip.days.length} 天</span>
              <span>·</span>
              <span>{trip.places.length} 个地点</span>
            </div>
          </div>
        </Surface>

        <Surface className="pointer-events-auto tripmap-map-float rounded-2xl px-2.5 py-2 flex items-center gap-2 shrink-0">
          {currentUser ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onPress={onBackHome}
                className="text-xs rounded-full flex items-center gap-1.5"
              >
                <Home className="w-3.5 h-3.5" />
                我的行程
              </Button>
              <Button
                variant="primary"
                size="sm"
                type="button"
                isDisabled={cloning}
                onPress={() => void handleClone()}
                className="tripmap-dark-pill text-xs px-3.5 flex items-center gap-1.5"
              >
                {cloning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CopyPlus className="w-3.5 h-3.5" />
                )}
                复制为我的行程
              </Button>
            </>
          ) : (
            <span className="px-2 text-xs text-[#5f6672] font-medium">
              隐私账单与预订凭证已自动隐藏
            </span>
          )}
        </Surface>
      </header>

      {/* Floating left itinerary stream */}
      <aside className="pointer-events-none absolute top-[84px] left-3 bottom-3 w-[380px] z-20 flex flex-col gap-2.5">
        <div className="pointer-events-auto tm-glass rounded-2xl p-2 flex items-center gap-1 shrink-0">
          <Tabs
            selectedKey={focusedDayId}
            onSelectionChange={(key) => {
              if (key != null) setFocusedDayId(String(key));
            }}
            className="min-w-0 flex-1 w-full gap-0"
          >
            <Tabs.ListContainer className="bg-transparent rounded-none">
              <Tabs.List
                aria-label="按天筛选行程"
                className="items-center gap-1 p-0"
              >
                <Tabs.Tab
                  id="all"
                  className={`w-auto h-auto inline-flex items-center justify-center px-2.5 py-1 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer opacity-100 ${
                    focusedDayId === 'all'
                      ? 'bg-[#16181d] text-white'
                      : 'text-[#5f6672] hover:bg-[#16181d]/5'
                  }`}
                  style={
                    focusedDayId === 'all' ? { color: '#ffffff' } : undefined
                  }
                >
                  全部
                </Tabs.Tab>
                {trip.days.map((d) => (
                  <Tabs.Tab
                    key={d.id}
                    id={d.id}
                    className={`w-auto h-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer opacity-100 ${
                      focusedDayId === d.id
                        ? 'bg-[#16181d] text-white'
                        : 'text-[#5f6672] hover:bg-[#16181d]/5'
                    }`}
                    style={
                      focusedDayId === d.id ? { color: '#ffffff' } : undefined
                    }
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: d.color || '#1977DA' }}
                    />
                    D{d.dayNumber}
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>

        <div className="pointer-events-auto flex-1 overflow-y-auto pr-0.5 space-y-3">
          {visibleDays.map(renderDayCard)}
        </div>
      </aside>
      {previewImage && (
        <ImagePreview src={previewImage} onDismiss={() => setPreviewImage(null)} />
      )}
    </div>
  );
}
