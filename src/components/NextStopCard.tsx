import { GlassOption, GlassSelect } from '@/components/glass/select';
import { Button } from '@/components/glass/button';
import { useEffect, useState } from 'react';
import { Navigation } from 'lucide-react';
import type { PlaceItem, TripDay, TripPlan } from '../types/trip';
import { TRANSPORT_META } from '../constants/ui';
import { formatDistance, formatDuration } from '../utils/geo';
import { type DayProgress, nextStopDay, progressKey, readProgress, recommendStop } from '../utils/nextStop';
import { Glass } from './glass/glass';

interface Props {
  preview?: boolean;
  userId: string;
  trip: TripPlan;
  focusedDayId: string;
  places: Record<string, PlaceItem>;
  navigationUrl: (place: PlaceItem) => string;
}

export function NextStopCard({ preview, userId, trip, focusedDayId, places, navigationUrl }: Props) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const day = nextStopDay(trip.days, focusedDayId, now);
  if (!day) return (
    <Glass intensity="regular" className="rounded-2xl p-4 text-sm text-slate-700">
      {trip.days.length ? '今天不在行程日期内。请在上方选择行程日，查看下一站。' : '暂无行程安排'}
    </Glass>
  );
  const storageKey = progressKey(userId, trip.id, day.id);
  return <DayCard preview={preview} key={storageKey} storageKey={storageKey} day={day}
    places={places} now={now} navigationUrl={navigationUrl} />;
}

function DayCard({ preview, storageKey, day, now, places, navigationUrl }: {
  preview?: boolean;
  storageKey: string;
  day: TripDay;
  now: number;
  places: Props['places'];
  navigationUrl: Props['navigationUrl'];
}) {
  const [progress, setProgress] = useState(() => readProgress(storageKey));
  const [failed, setFailed] = useState(false);
  const stop = recommendStop(day, progress, now);
  const index = day.stops.indexOf(stop);
  const place = stop && places[stop.placeId];
  const previous = day.stops[index - 1];
  const leg = previous && day.segments[previous.id + '__' + stop.id];
  const done = day.stops.filter(s => progress.arrived.includes(s.id)).length;

  function save(next: DayProgress) {
    setProgress(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return (
    <Glass intensity="regular" className="rounded-2xl p-4 space-y-2.5 text-xs text-slate-700">
      <div className="flex items-center gap-2">
        <strong className="mr-auto text-[#2E4D7B]">{preview ? '路书预览' : '下一站'} · D{day.dayNumber} {day.date}</strong>
        <span>本机 {done}/{day.stops.length}</span>
        {!preview && <button type="button" className="py-1 font-semibold" onClick={() => save({ arrived: [] })}>重置</button>}
      </div>
      {stop ? (
        <>
          <GlassSelect className="w-full min-w-0 truncate rounded-xl bg-white/75 p-2 text-sm font-bold"
            aria-label="手选下一站" value={stop.id} onValueChange={(nextValue) => save({ ...progress, selected: nextValue })}>
            {day.stops.map((s, i) => (
              <GlassOption key={s.id} value={s.id} disabled={progress.arrived.includes(s.id)}>
                {i + 1}. {s.timeSlot} {places[s.placeId]?.name || '地点已失效'}{progress.arrived.includes(s.id) && ' · 已到达'}
              </GlassOption>
            ))}
          </GlassSelect>
          {previous ? (
            <p>从 {places[previous.placeId]?.name || '上站'} 出发 · {leg
              ? `${TRANSPORT_META[leg.mode].short} ${formatDistance(leg.distanceMeters)} · ${formatDuration(leg.durationMinutes)}${!leg.isRealRoute && !leg.customDuration ? '（估算）' : ''}`
              : '暂无路程信息'}</p>
          ) : <p>当天首站</p>}
          {(place?.bookingRequired || place?.bookingNote) && (
            <p className="rounded-lg bg-amber-50 p-2 text-amber-900">预约提醒 · {place.bookingNote || '需提前预约'}</p>
          )}
          <div className="flex gap-2">
            {place && <a className="bg-fill hover:bg-fill-strong flex flex-1 items-center justify-center gap-1 rounded-full py-2.5"
              href={navigationUrl(place)} target="_blank" rel="noreferrer">
              <Navigation className="h-3.5 w-3.5" /> 高德导航
            </a>}
            {!preview && <Button variant="tinted" size="custom" type="button" className="flex-1 py-2.5 font-semibold"
              onClick={() => save({ arrived: [...progress.arrived, stop.id] })}>标记已到达</Button>}
          </div>
        </>
      ) : <p>{day.stops.length ? '当天行程已完成' : '当天暂无正式安排'}</p>}
      {failed && <p role="status">浏览器无法保存进度，刷新后可能丢失。</p>}
    </Glass>
  );
}
