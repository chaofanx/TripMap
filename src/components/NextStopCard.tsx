'use client';

import { Button, Disclosure, Surface } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { useEffect, useState } from 'react';
import { Navigation } from 'lucide-react';
import type { PlaceItem, TripDay, TripPlan } from '../types/trip';
import { TRANSPORT_META } from '../constants/ui';
import { formatDistance, formatDuration } from '../utils/geo';
import { dayArrivedStopIds, nextStopDay, recommendStop } from '../utils/nextStop';
import { type PlanBPreset, planBPresets } from '../utils/planning';

export interface ArrivalActions {
  onToggleStopArrival: (stopId: string, arrivedAt: number | null) => Promise<void> | void;
  onResetDayArrivals?: (stopIds: string[]) => Promise<void> | void;
  onOpenPlanB?: (dayId: string, preset?: PlanBPreset) => void;
}

interface Props extends ArrivalActions {
  preview?: boolean;
  trip: TripPlan;
  focusedDayId: string;
  places: Record<string, PlaceItem>;
  navigationUrl: (place: PlaceItem) => string;
}

export function NextStopCard(props: Props) {
  const { trip, focusedDayId } = props;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const day = nextStopDay(trip.days, focusedDayId, now);
  if (!day) return (
    <Surface className="shadow-surface rounded-2xl p-4 text-sm text-ink-secondary">
      {trip.days.length ? '今天不在行程日期内。请在上方选择行程日，查看下一站。' : '暂无行程安排'}
    </Surface>
  );
  return <DayCard {...props} key={`${trip.id}:${day.id}`} day={day} now={now} />;
}

function DayCard({ preview, trip, day, now, places, navigationUrl, onToggleStopArrival,
  onResetDayArrivals, onOpenPlanB }: Props & { day: TripDay; now: number }) {
  const [selected, setSelected] = useState<string>();
  const arrived = dayArrivedStopIds(day, trip.stopArrivals);
  const stop = recommendStop(day, arrived, now, selected);
  const index = day.stops.indexOf(stop);
  const place = stop && places[stop.placeId];
  const previous = day.stops[index - 1];
  const leg = previous && day.segments[`${previous.id}__${stop.id}`];
  return (
    <Surface className="shadow-surface rounded-2xl p-4 space-y-2.5 text-xs text-ink-secondary">
      <div className="flex items-center gap-2">
        <strong className="mr-auto text-accent-soft-foreground">{preview ? '路书预览' : '下一站'} · D{day.dayNumber} {day.date}</strong>
        <span>同行 {arrived.size}/{day.stops.length}</span>
        {!preview && arrived.size > 0 && onResetDayArrivals && <Button variant="ghost" size="sm" type="button" className="py-1 font-semibold" onPress={() => onResetDayArrivals([...arrived])}>重置</Button>}
      </div>
      {stop ? (
        <>
          <TripSelect className="w-full min-w-0 truncate text-sm font-semibold"
            aria-label="手选下一站" value={stop.id} onValueChange={setSelected}>
            {day.stops.map((s, i) => (
              <Option key={s.id} value={s.id} disabled={arrived.has(s.id)}>
                {i + 1}. {s.timeSlot} {places[s.placeId]?.name || '地点已失效'}{arrived.has(s.id) && ' · 已到达'}
              </Option>
            ))}
          </TripSelect>
          {previous ? (
            <p>从 {places[previous.placeId]?.name || '上站'} 出发 · {leg
              ? `${TRANSPORT_META[leg.mode].short} ${formatDistance(leg.distanceMeters)} · ${formatDuration(leg.durationMinutes)}${!leg.isRealRoute && !leg.customDuration ? '（估算）' : ''}`
              : '暂无路程信息'}</p>
          ) : <p>当天首站</p>}
          {(place?.bookingRequired || place?.bookingNote) && (
            <p className="rounded-xl bg-warning-soft p-2 text-warning-soft-foreground">预约提醒 · {place.bookingNote || '需提前预约'}</p>
          )}
          <div className="flex gap-2">
            {place && <a className="bg-default hover:bg-default-hover text-foreground flex flex-1 items-center justify-center gap-1 rounded-full py-2.5 transition"
              href={navigationUrl(place)} target="_blank" rel="noreferrer">
              <Navigation className="h-3.5 w-3.5" /> 高德导航
            </a>}
            {!preview && <Button variant="primary" size="sm" type="button" className="flex-1"
              onPress={() => onToggleStopArrival(stop.id, Date.now())}>标记已到达</Button>}
          </div>
        </>
      ) : <p>{day.stops.length ? '当天行程已完成' : '当天暂无正式安排'}</p>}
      {!preview && arrived.size > 0 && (
        <Disclosure>
          <Disclosure.Trigger className="inline-flex items-center gap-1 cursor-pointer text-accent-soft-foreground">
            <Disclosure.Indicator className="size-3" />已到达 · 点击查看或取消
          </Disclosure.Trigger>
          <Disclosure.Content>
            {day.stops.filter(s => arrived.has(s.id)).map(s => (
              <div key={s.id} className="flex items-center justify-between gap-2">
                <span className="truncate">{s.timeSlot} {places[s.placeId]?.name}</span>
                <Button size="sm" variant="ghost" onPress={() => onToggleStopArrival(s.id, null)}>取消到达</Button>
              </div>
            ))}
          </Disclosure.Content>
        </Disclosure>
      )}
      {!preview && stop && onOpenPlanB && (
        <div className="flex flex-wrap items-center gap-1 border-t border-hairline pt-2">
          <Button size="sm" variant="ghost" className="w-full text-accent-soft-foreground font-semibold"
            onPress={() => onOpenPlanB(day.id)}>调整剩余行程</Button>
          {(Object.keys(planBPresets) as PlanBPreset[]).map(preset => (
            <Button key={preset} size="sm" variant="ghost"
              className="flex-1 min-w-0 rounded-full bg-surface-secondary hover:bg-surface-tertiary text-[11px] text-accent-soft-foreground"
              onPress={() => onOpenPlanB(day.id, preset)}>{planBPresets[preset].label}</Button>
          ))}
        </div>
      )}
    </Surface>
  );
}
