import type React from 'react';
import { useMemo, useState } from 'react';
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
import { CategoryIcon } from '@/components/icons/TripIcons';

interface PlacePoolPanelProps {
  places: PlaceItem[];
  days: TripDay[];
  focusedDayId: string;
  selectedPlaceId: string | null;
  onSelectPlace: (placeId: string) => void;
  onEditPlace: (place: PlaceItem) => void;
  onTogglePriority: (placeId: string) => void;
  onInsert: (place: PlaceItem, day: TripDay) => void;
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
  onInsert,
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
      intensity="default"
      className="w-[244px] shrink-0 rounded-2xl flex flex-col h-full select-none overflow-hidden"
    >
      {/* Header */}
      <div className="px-3.5 py-3 border-b border-slate-900/[0.06] bg-white/15 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-bold tracking-tight text-slate-900">
              攻略候选池
            </span>
            <span className="text-[11px] font-medium text-slate-500">
              {places.length}
            </span>
          </div>
          {unscheduledCount > 0 && (
            <span className="text-[10px] font-medium text-slate-600 bg-white/50 border border-white/60 px-1.5 py-0.5 rounded-md">
              {unscheduledCount} 待排
            </span>
          )}
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap gap-1">
          {[
            { key: 'all', label: '全部' },
            { key: 'unscheduled', label: '待排' },
            { key: 'spot', label: '景点' },
            { key: 'hotel', label: '住宿' },
            { key: 'food', label: '美食' },
            { key: 'photo', label: '机位' },
            { key: 'transport_hub', label: '交通' },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setCatFilter(item.key as any)}
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer ${
                catFilter === item.key ? 'glass-btn-active' : 'glass-btn'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Subtle Drag Tip */}
      <div className="px-3.5 py-1.5 border-b border-slate-900/[0.05] text-[10px] text-slate-500">
        拖拽卡片至右侧日程即可自动连线
      </div>

      {/* Draggable Place List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filteredPlaces.length === 0 ? (
          <div className="text-center py-8 px-3 space-y-2.5">
            <p className="text-xs text-slate-500">
              {places.length === 0
                ? '还没有收藏地点，可在顶部搜索或粘贴攻略导入'
                : '该筛选分类下暂无地点'}
            </p>
            <button
              type="button"
              onClick={onOpenBatchModal}
              className="px-3 py-1.5 rounded-xl bg-white/55 hover:bg-white/85 border border-white/70 text-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
            >
              <Sparkles className="w-3.5 h-3.5 text-slate-600" /> 粘贴攻略识点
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
                    ? 'border-slate-900/25 bg-white/75 shadow-sm'
                    : 'border-white/60 bg-white/44 hover:bg-white/68 hover:border-white/80'
                }`}
              >
                <div className="flex items-start gap-1.5">
                  <GripVertical className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-md bg-white/55 border border-white/75 text-[#4A6FA5] flex items-center justify-center shrink-0">
                        <CategoryIcon category={place.category} className="w-3 h-3" />
                      </span>
                      <span className="text-xs font-semibold text-slate-800 truncate">
                        {place.name}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePriority(place.id);
                        }}
                        title="点击切换「必去」与「备选」"
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-medium cursor-pointer transition ${
                          place.priority === 'confirmed'
                            ? 'glass-pill-sand'
                            : 'bg-white/45 border border-white/60 text-slate-500'
                        }`}
                      >
                        {place.priority === 'confirmed' ? '必去' : '备选'}
                      </button>

                      {place.visitMinutes > 0 && (
                        <span className="text-[10px] text-slate-500">
                          {formatDuration(place.visitMinutes)}
                        </span>
                      )}

                      {place.bookingRequired && (
                        <span className="text-[10px] text-rose-600 font-medium">
                          需预约
                        </span>
                      )}

                      {daysUsed.length > 0 ? (
                        <span className="text-[10px] px-1.5 rounded-full bg-[#4A6FA5]/12 text-[#2E4D7B] font-semibold">
                          D{daysUsed.join(',D')}
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400">
                          待排
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quick Action Footer */}
                <div className="flex items-center justify-between gap-1 mt-2 pt-1.5 border-t border-slate-900/[0.06]">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditPlace(place);
                    }}
                    className="text-[11px] text-slate-500 hover:text-[#2E4D7B] inline-flex items-center gap-0.5 cursor-pointer transition"
                  >
                    <Pencil className="w-3 h-3" /> 详情
                  </button>

                  {targetDay && (
                    <button type="button" className="text-[11px] font-semibold text-[#2E4D7B] cursor-pointer"
                      onClick={e => { e.stopPropagation(); onInsert(place, targetDay); }}>顺路插入</button>
                  )}
                  {targetDay && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddPlaceToDay(place.id, targetDay.id);
                      }}
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-full glass-btn hover:!bg-[#4A6FA5]/15 hover:!text-[#2E4D7B] hover:!border-[#4A6FA5]/35 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: targetDay.color }}
                      />
                      <Plus className="w-2.5 h-2.5" /> D{targetDay.dayNumber}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Legend */}
      <div className="p-2.5 border-t border-slate-900/[0.06] bg-white/15 flex items-center justify-between text-[10px] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <Star className="w-3 h-3 text-slate-400" /> 点击标签切换必去 / 备选
        </span>
      </div>
    </Glass>
  );
};
