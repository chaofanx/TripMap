'use client';

import { Button, Surface } from '@heroui/react';
import {
  Award,
  BedDouble,
  CalendarPlus,
  Check,
  Compass,
  Lightbulb,
  MapPin,
  Navigation,
  Pencil,
} from 'lucide-react';
import { useMemo } from 'react';
import type { PlaceItem, TripDay, TripPlan } from '@/types/trip';
import { buildAmapNavUrl, formatDistance } from '@/utils/geo';
import { computeHotelMetrics } from '@/utils/hotels';

export interface HotelComparisonViewProps {
  trip: TripPlan;
  onUpdateDayMeta?: (
    dayId: string,
    patch: Partial<Pick<TripDay, 'stayHotelId'>>
  ) => void;
  onToggleHotelCircle?: (placeId: string, km: number) => void;
  onEditPlace?: (place: PlaceItem) => void;
  onSelectPlaceOnMap?: (placeId: string) => void;
  onCreateBookingForHotel?: (hotel: PlaceItem, assignedDays: TripDay[]) => void;
}

export function HotelComparisonView({
  trip,
  onUpdateDayMeta,
  onToggleHotelCircle,
  onEditPlace,
  onSelectPlaceOnMap,
  onCreateBookingForHotel,
}: HotelComparisonViewProps) {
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

  const hotelMetrics = useMemo(
    () => computeHotelMetrics(hotels, coreSpots),
    [hotels, coreSpots]
  );

  return (
    <div className="space-y-4">
      <Surface className="shadow-surface rounded-3xl p-4 text-xs text-ink-secondary flex items-start gap-2.5">
        <span className="size-8 rounded-xl bg-[#8b5cf6]/12 text-[#8b5cf6] dark:text-[#c4b5fd] flex items-center justify-center shrink-0">
          <BedDouble className="size-4" />
        </span>
        <div className="space-y-0.5 min-w-0">
          <div className="font-semibold text-foreground">备选酒店位置对比</div>
          <p className="text-muted leading-relaxed">
            按每家酒店到必去景点的平均直线距离测算位置优势。选定后可直接勾选入住晚数、开启地图参考圈，或一键转为住宿预订。
          </p>
        </div>
      </Surface>

      {hotels.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-separator p-10 text-center text-sm text-muted">
          还没有候选酒店。请在「行程 / 候选池」中搜索并收藏酒店后再来对比。
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {hotels.map((h) => {
            const m = hotelMetrics[h.id];
            const assignedDays = trip.days.filter((d) => d.stayHotelId === h.id);

            return (
              <Surface
                key={h.id}
                className={`shadow-surface flex min-w-0 flex-col gap-3 rounded-3xl p-4 sm:p-5 border transition ${
                  assignedDays.length > 0
                    ? 'border-accent/40'
                    : 'border-transparent'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="size-10 rounded-xl bg-[#8b5cf6]/12 text-[#8b5cf6] dark:text-[#c4b5fd] flex items-center justify-center shrink-0">
                    <BedDouble className="size-[18px]" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          assignedDays.length > 0
                            ? 'bg-accent-soft text-accent-soft-foreground'
                            : 'bg-surface-secondary text-muted'
                        }`}
                      >
                        {assignedDays.length > 0
                          ? `已定 ${assignedDays.map((d) => `D${d.dayNumber}`).join('/')} 晚`
                          : '备选对比'}
                      </span>
                      {m?.isBest && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-success-soft text-success-soft-foreground inline-flex items-center gap-1">
                          <Award className="size-3" /> 距景点最近
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-foreground mt-1.5 leading-snug break-words">
                      {h.name}
                    </h3>
                    {h.address && (
                      <p className="text-xs text-muted mt-0.5 break-words">{h.address}</p>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-semibold text-foreground tabular-nums">
                      {h.cost ? `¥${h.cost}` : '待填价'}
                    </div>
                    <div className="text-[11px] text-subtle">每晚</div>
                  </div>
                </div>

                {coreSpots.length > 0 && m && (
                  <div className="grid grid-cols-2 gap-2 bg-surface-secondary rounded-2xl px-3 py-2.5 text-xs">
                    <div>
                      <span className="text-muted">距必去平均 </span>
                      <span className="font-semibold text-foreground tabular-nums">
                        {formatDistance(m.avgMeters)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted">3km 内必去 </span>
                      <span className="font-semibold text-accent tabular-nums">
                        {m.within3km}/{coreSpots.length} 处
                      </span>
                    </div>
                  </div>
                )}

                {onToggleHotelCircle && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted inline-flex items-center gap-1">
                      <Compass className="size-3.5 text-subtle" />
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
                            className="text-xs h-7 px-2.5 rounded-full"
                          >
                            {km}km
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {onUpdateDayMeta && trip.days.length > 0 && (
                  <div className="pt-2.5 border-t border-hairline space-y-2">
                    <div className="text-xs font-medium text-muted">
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
                            className="text-xs h-7 px-2.5 rounded-full gap-1"
                          >
                            <span
                              className="size-1.5 rounded-full shrink-0"
                              style={{
                                backgroundColor: checked ? '#ffffff' : d.color,
                              }}
                            />
                            D{d.dayNumber} 晚
                            {checked && <Check className="size-3" />}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {h.notes && (
                  <p className="text-xs text-muted bg-surface-secondary px-3 py-2 rounded-xl flex items-start gap-1.5">
                    <Lightbulb className="size-3.5 text-warning shrink-0 mt-0.5" />
                    <span className="line-clamp-3">{h.notes}</span>
                  </p>
                )}

                <div className="mt-auto flex flex-wrap items-center gap-2 pt-2 border-t border-hairline">
                  {onCreateBookingForHotel && (
                    <Button
                      variant="primary"
                      size="sm"
                      type="button"
                      onPress={() => onCreateBookingForHotel(h, assignedDays)}
                      className="rounded-full text-xs gap-1"
                    >
                      <CalendarPlus className="size-3.5" /> 转为预订
                    </Button>
                  )}
                  {onSelectPlaceOnMap && (
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      onPress={() => onSelectPlaceOnMap(h.id)}
                      className="rounded-full text-xs gap-1"
                    >
                      <MapPin className="size-3.5 text-muted" /> 看位置
                    </Button>
                  )}
                  {onEditPlace && (
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      onPress={() => onEditPlace(h)}
                      className="rounded-full text-xs gap-1"
                    >
                      <Pencil className="size-3.5 text-muted" /> 编辑
                    </Button>
                  )}
                  <a
                    href={buildAmapNavUrl(h)}
                    target="_blank"
                    rel="noreferrer"
                    className="tripmap-dark-pill ml-auto h-8 px-3.5 text-xs font-medium inline-flex items-center justify-center gap-1"
                  >
                    <Navigation className="size-3.5" /> 导航
                  </a>
                </div>
              </Surface>
            );
          })}
        </div>
      )}
    </div>
  );
}
