import React, { useMemo, useState } from 'react';
import {
  GripVertical,
  Pencil,
  Plus,
  Sparkles,
  Star,
} from 'lucide-react';
import type { PlaceCategory, PlaceItem, TripDay } from '../types/trip';
import { CATEGORY_META } from '../constants/ui';
import { formatDuration } from '../utils/geo';
import { Glass } from '@/components/glass/glass';

interface PlacePoolPanelProps {
  places: PlaceItem[];
  days: TripDay[];
  focusedDayId: string;
  selectedPlaceId: string | null;
  onSelectPlace: (placeId: string) => void;
  onEditPlace: (place: PlaceItem) => void;
  onTogglePriority: (placeId: string) => void;
  onAddPlaceToDay: (placeId: string, dayId: string) => void;
  onOpenBatchModal: () => void;
}

export const PlacePoolPanel: React.FC<PlacePoolPanelProps> = ({
  places,
  days,
  focusedDayId,
  selectedPlaceId,
  onSelectPlace,
  onEditPlace,
  onTogglePriority,
  onAddPlaceToDay,
  onOpenBatchModal,
}) => {
  const [catFilter, setCatFilter] = useState<'all' | 'unscheduled' | PlaceCategory>(
    'all'
  );

  // Map placeId -> array of dayNumbers where it appears
  const scheduledDaysMap = useMemo(() => {
    const map: Record<string, number[]> = {};
    days.forEach((d) => {
      d.stops.forEach((s) => {
        if (!map[s.placeId]) map[s.placeId] = [];
        if (!map[s.placeId].includes(d.dayNumber)) {
          map[s.placeId].push(d.dayNumber);
        }
      });
    });
    return map;
  }, [days]);

  const filteredPlaces = useMemo(() => {
    return places.filter((p) => {
      if (catFilter === 'unscheduled') {
        return !(scheduledDaysMap[p.id]?.length > 0);
      }
      if (catFilter !== 'all') {
        return p.category === catFilter;
      }
      return true;
    });
  }, [places, catFilter, scheduledDaysMap]);

  const unscheduledCount = useMemo(
    () => places.filter((p) => !(scheduledDaysMap[p.id]?.length > 0)).length,
    [places, scheduledDaysMap]
  );

  const targetDay =
    days.find((d) => d.id === focusedDayId) || days[0] || null;

  const handleDragStart = (e: React.DragEvent, placeId: string) => {
    e.dataTransfer.setData(
      'application/tripmap-dnd',
      JSON.stringify({ type: 'pool_place', placeId })
    );
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  return (
    <Glass
      intensity="strong"
      className="w-[244px] shrink-0 rounded-2xl flex flex-col h-full select-none overflow-hidden"
    >
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-white/60 bg-white/30 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-extrabold text-slate-900">
              攻略候选池
            </span>
            <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-white/75 border border-white/80 text-slate-700">
              {places.length}
            </span>
          </div>
          {unscheduledCount > 0 && (
            <span className="text-[10px] font-semibold text-orange-700 bg-orange-500/12 border border-orange-500/20 px-1.5 py-0.5 rounded-md">
              {unscheduledCount} 待排
            </span>
          )}
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap gap-1">
          {[
            { key: 'all', label: '全部' },
            { key: 'unscheduled', label: '待排' },
            { key: 'spot', label: '🏞️景点' },
            { key: 'hotel', label: '🏨住宿' },
            { key: 'food', label: '🍜美食' },
            { key: 'photo', label: '📸机位' },
            { key: 'transport_hub', label: '✈️交通' },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setCatFilter(item.key as any)}
              className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                catFilter === item.key
                  ? 'bg-slate-900/90 text-white shadow-2xs'
                  : 'bg-white/60 hover:bg-white/90 border border-white/75 text-slate-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tip Banner */}
      <div className="px-3 py-1.5 bg-amber-500/10 border-b border-amber-500/15 text-[11px] text-amber-900">
        💡 按住卡片直接拖进右侧 <strong>Day 1/2/3</strong> 自动连线
      </div>

      {/* Draggable Place List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filteredPlaces.length === 0 ? (
          <div className="text-center py-8 px-3 space-y-2.5">
            <p className="text-xs text-slate-500">
              {places.length === 0
                ? '还没有收藏地点，快去顶部搜索或批量粘贴小红书攻略吧！'
                : '该筛选分类下暂无地点'}
            </p>
            <button
              type="button"
              onClick={onOpenBatchModal}
              className="px-3 py-1.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 border border-rose-500/20 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" /> 粘贴攻略批量识点
            </button>
          </div>
        ) : (
          filteredPlaces.map((place) => {
            const meta = CATEGORY_META[place.category];
            const daysUsed = scheduledDaysMap[place.id] || [];
            const isSelected = selectedPlaceId === place.id;

            return (
              <div
                key={place.id}
                draggable
                onDragStart={(e) => handleDragStart(e, place.id)}
                onClick={() => onSelectPlace(place.id)}
                className={`group rounded-xl p-2.5 border transition cursor-grab active:cursor-grabbing ${
                  isSelected
                    ? 'border-orange-400/80 bg-orange-50/75 shadow-sm ring-1 ring-orange-400/30'
                    : 'border-white/80 bg-white/68 hover:bg-white/92 hover:border-white shadow-2xs'
                }`}
              >
                <div className="flex items-start gap-1.5">
                  <GripVertical className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="text-xs shrink-0">{meta.emoji}</span>
                      <span className="text-xs font-bold text-slate-800 truncate">
                        {place.name}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 mt-1">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePriority(place.id);
                        }}
                        title="点击切换「必去」与「备选」"
                        className={`text-[10px] px-1.5 py-0.2 rounded font-semibold cursor-pointer ${
                          place.priority === 'confirmed'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {place.priority === 'confirmed' ? '⭐必去' : '🤔备选'}
                      </button>

                      {place.visitMinutes > 0 && (
                        <span className="text-[10px] text-slate-500">
                          {formatDuration(place.visitMinutes)}
                        </span>
                      )}

                      {place.bookingRequired && (
                        <span className="text-[10px] text-red-600 font-semibold">
                          ⚠️预约
                        </span>
                      )}

                      {daysUsed.length > 0 ? (
                        <span className="text-[10px] px-1.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                          D{daysUsed.join(',D')}
                        </span>
                      ) : (
                        <span className="text-[10px] px-1.5 rounded bg-slate-100 text-slate-400">
                          待排
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quick Action Footer on Hover / Selected */}
                <div className="flex items-center justify-between gap-1 mt-2 pt-1.5 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditPlace(place);
                    }}
                    className="text-[11px] text-slate-500 hover:text-slate-800 inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" /> 详情
                  </button>

                  {targetDay && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddPlaceToDay(place.id, targetDay.id);
                      }}
                      className="text-[11px] font-bold px-2 py-0.5 rounded-md text-white inline-flex items-center gap-0.5 shadow-2xs cursor-pointer hover:opacity-90"
                      style={{ backgroundColor: targetDay.color }}
                    >
                      <Plus className="w-3 h-3" /> D{targetDay.dayNumber}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Legend */}
      <div className="p-2.5 border-t border-white/60 bg-white/35 flex items-center justify-between text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1">
          <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> 点击标签可切必去/备选
        </span>
      </div>
    </Glass>
  );
};
