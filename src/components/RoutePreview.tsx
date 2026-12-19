import { GlassOption, GlassSelect } from '@/components/glass/select';
import { useEffect, useRef, useState } from 'react';
import type { AmapConfig, PlaceItem, TripDay, TripPlan } from '../types/trip';
import { computeRouteSegment } from '../services/mapService';
import { insertOptions, optimizeDay, scheduleWarnings, type RouteLookup, type RouteOption } from '../utils/routePreview';
import { TripMapCanvas } from './TripMapCanvas';

interface Props {
  trip: TripPlan;
  config: AmapConfig;
  place?: PlaceItem;
  day: TripDay;
  onClose: () => void;
  onApply: (day: TripDay) => void;
}

function signed(minutes: number) {
  return (minutes >= 0 ? '+' : '') + minutes + ' 分钟';
}

export default function RoutePreview({ trip, config, day, place, onClose, onApply }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [dayId, setDayId] = useState(day.id);
  const [options, setOptions] = useState<RouteOption[]>([]);
  const [index, setIndex] = useState(0);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [original, setOriginal] = useState(false);
  const source = trip.days.find(d => d.id === dayId) || day;
  const places = Object.fromEntries(trip.places.map(p => [p.id, p]));
  const selected = options[index];
  const shown = original || !selected ? source : selected.day;
  const visible = new Set(shown.stops.map(s => s.placeId));

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const order = (d: TripDay) => d.stops.map(s => places[s.placeId]?.name).join(' → ');

  async function compare() {
    setMessage('');
    setLoading(true);
    setOriginal(false);
    setIndex(0);
    try {
      const lookup: RouteLookup = (a, b, mode) => computeRouteSegment(a, b, mode, trip.city, config);
      if (!place) {
        const result = await optimizeDay(source, places, lookup);
        if (typeof result === 'string') setMessage(result);
        else setOptions([result]);
        return;
      }
      const result = await insertOptions(source, places,
        { id: 'st_' + crypto.randomUUID(), placeId: place.id }, lookup);
      setOptions(result);
      if (!result.length) setMessage(source.stops.length < 2
        ? '当天不足两站，请在候选池直接追加。'
        : '没有可拆分的路段，已跳过大交通及手工维护的路段。可直接追加。');
    } catch {
      setMessage('暂时无法比较，请重试。');
    } finally {
      setLoading(false);
    }
  }

  return (
    <dialog ref={dialog} onCancel={onClose} aria-label="路线预览"
      className="m-auto w-[min(94vw,960px)] max-h-[90dvh] overflow-auto rounded-3xl bg-slate-50 p-5 text-sm text-slate-800 shadow-xl backdrop:bg-slate-900/35">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto font-bold text-base">{place ? '顺路插入 · ' + place.name : '优化路线'}</h2>
        <GlassSelect aria-label="选择日期" className="rounded-lg border bg-white p-2" value={dayId}
          disabled={loading} onValueChange={(nextValue) => {
            setDayId(nextValue);
            setOptions([]);
            setMessage('');
          }}>
          {trip.days.map(d => <GlassOption key={d.id} value={d.id}>D{d.dayNumber} {d.date}</GlassOption>)}
        </GlassSelect>
        {!selected && <button type="button" className="rounded-xl bg-[#2E4D7B] px-4 py-2 text-white"
          disabled={loading} onClick={compare}>{loading ? '正在复核…' : place ? '比较位置' : '一键优化'}</button>}
        <button type="button" className="px-2 py-2" onClick={onClose}>取消</button>
      </div>
      {!place && <p className="mb-3 text-xs text-slate-500">固定首尾酒店、机场车站、手填时段、已锁定站点和受保护路段。仅调整站序。
        {selected && source.stops.some(s => s.aiPlanned && s.timeSlot?.trim()) && '请复核调整后的 AI 时段。'}
      </p>}
      {message && <p role="status">{message}</p>}
      {selected && (
        <div className="grid gap-4 md:grid-cols-[2fr_3fr]">
          <div className="space-y-3">
            {options.map((option, i) => (
              <button type="button" key={option.label} aria-pressed={index === i}
                onClick={() => { setIndex(i); setOriginal(false); }}
                className="block w-full text-left rounded-2xl border border-slate-200 bg-white p-3 aria-pressed:border-blue-500 aria-pressed:bg-blue-50">
                <strong>{option.label}</strong>
                <span className="block mt-1 text-xs leading-5">
                  {place ? <>通勤 {signed(option.delta)} · 停留 {signed(place.visitMinutes)} · 共 {signed(option.delta + place.visitMinutes)}</>
                    : <>原路线 · {order(source)}<br />建议 · {order(option.day)}</>}
                  {option.estimated && '（估算）'}
                </span>
              </button>
            ))}
            <p className="whitespace-pre-line text-xs text-amber-800 empty:hidden">
              {scheduleWarnings(selected.day, places).join('\n')}
            </p>
            <button type="button" onClick={() => onApply(selected.day)}
              className="rounded-xl bg-[#2E4D7B] px-4 py-2 font-semibold text-white">{place ? '确认插入' : '应用优化'}</button>
          </div>
          <div>
            <button type="button" className="mb-2 text-xs text-blue-800" onClick={() => setOriginal(!original)}>
              当前为{original ? '原路线' : '建议路线'} · 切换对比
            </button>
            <div className="h-[45vh] min-h-72 overflow-hidden rounded-2xl">
              <TripMapCanvas mobileLayout selectedPlaceId={null} onSelectPlace={() => {}}
                focusedDayId={dayId} trip={{ ...trip, days: [shown], places: trip.places.filter(p => visible.has(p.id)) }} />
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
