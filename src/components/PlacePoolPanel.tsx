import { Button, Checkbox, Input, Surface } from '@heroui/react';
import { DragHandle, PoolCard } from './PlanDrag';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Heart,
  Loader2,
  MapPin,
  MapPinPlus,
  PanelRightClose,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type {
  PlaceCategory,
  PlaceItem,
  SearchPoiResult,
  TripDay,
  TripTraveler,
} from '../types/trip';
import { CATEGORY_META } from '../constants/ui';
import {
  CHINA_HOT_CITIES,
  formatDuration,
  formatTripCitiesLabel,
} from '../utils/geo';
import { CategoryIcon } from '@/components/icons/TripIcons';

export interface PlacePoolSearchProps {
  tripCities: string[];
  searchScopeCity: string;
  onChangeSearchScopeCity: (city: string) => void;
  onFlyToCity: (city: string) => void;
  onAddTripCity: (city: string) => void;
  onRemoveTripCity: (city: string) => void;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  searching: boolean;
  searchResults: SearchPoiResult[];
  searchNotice?: string;
  showSearchDropdown: boolean;
  onChangeShowSearchDropdown: (show: boolean) => void;
  cityLimitOnly: boolean;
  onChangeCityLimitOnly: (v: boolean) => void;
  hasAmapKey: boolean;
  onRunSearch: (e?: React.FormEvent) => void;
  onAddSearchResult: (poi: SearchPoiResult, targetDayId: string | null) => void;
}

interface PlacePoolPanelProps {
  places: PlaceItem[];
  placeVotes?: Record<string, string[]>;
  travelers?: TripTraveler[];
  currentUserId?: string;
  onTogglePlaceVote?: (placeId: string, wanted: boolean) => void;
  days: TripDay[];
  focusedDayId: string;
  selectedPlaceId: string | null;
  pickMode?: boolean;
  search?: PlacePoolSearchProps;
  onCollapse?: () => void;
  onTogglePickMode?: () => void;
  onSelectPlace: (placeId: string) => void;
  onEditPlace: (place: PlaceItem) => void;
  onTogglePriority: (placeId: string) => void;
  onInsert: (place: PlaceItem, day: TripDay) => void;
  onAddPlaceToDay: (placeId: string, dayId: string) => void;
  onOpenBatchModal: () => void;
}

export const PlacePoolPanel: React.FC<PlacePoolPanelProps> = ({
  places,
  placeVotes,
  travelers,
  currentUserId,
  onTogglePlaceVote,
  days,
  focusedDayId,
  selectedPlaceId,
  pickMode = false,
  search,
  onCollapse,
  onTogglePickMode,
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
  const [showCityPopover, setShowCityPopover] = useState(false);
  const [newCityInput, setNewCityInput] = useState('');
  const [sortByVotes, setSortByVotes] = useState(false);
  const [onlyMustGo, setOnlyMustGo] = useState(false);
  const searchAreaRef = useRef<HTMLDivElement | null>(null);

  // Close popovers when clicking outside search area
  useEffect(() => {
    const onClickDoc = (e: MouseEvent) => {
      if (
        searchAreaRef.current &&
        !searchAreaRef.current.contains(e.target as Node)
      ) {
        setShowCityPopover(false);
        search?.onChangeShowSearchDropdown(false);
      }
    };
    document.addEventListener('mousedown', onClickDoc);
    return () => document.removeEventListener('mousedown', onClickDoc);
  }, [search]);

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

  const localFilterKeyword = (search?.searchQuery || '').trim().toLowerCase();

  const filteredPlaces = useMemo(() => {
    const filtered = places.filter((p) => {
      if (onlyMustGo && p.priority !== 'confirmed') return false;
      if (catFilter === 'unscheduled') {
        if (scheduledDaysMap[p.id]?.length > 0) return false;
      } else if (catFilter !== 'all') {
        if (p.category !== catFilter) return false;
      }
      if (localFilterKeyword && !search?.showSearchDropdown) {
        const hay = `${p.name} ${p.address || ''} ${p.district || ''} ${p.notes || ''}`.toLowerCase();
        if (!hay.includes(localFilterKeyword)) return false;
      }
      return true;
    });
    if (sortByVotes) {
      filtered.sort((a, b) => (placeVotes?.[b.id]?.length ?? 0) - (placeVotes?.[a.id]?.length ?? 0));
    }
    return filtered;
  }, [
    places,
    placeVotes,
    sortByVotes,
    catFilter,
    onlyMustGo,
    scheduledDaysMap,
    localFilterKeyword,
    search?.showSearchDropdown,
  ]);

  const unscheduledCount = useMemo(
    () => places.filter((p) => !(scheduledDaysMap[p.id]?.length > 0)).length,
    [places, scheduledDaysMap]
  );

  const targetDay =
    days.find((d) => d.id === focusedDayId) || days[0] || null;

  return (
    <Surface
      className="tripmap-map-float shadow-surface w-[292px] shrink-0 rounded-2xl flex flex-col h-full select-none overflow-hidden"
    >
      {/* Header + Integrated Search & Quick Add */}
      <div
        ref={searchAreaRef}
        className="px-3.5 py-3 border-b border-slate-200/70 bg-white/65 space-y-2.5 relative"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13px] font-bold tracking-tight text-slate-900">
              候选地点池
            </span>
            <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
              {places.length}
            </span>
            {unscheduledCount > 0 && (
              <span className="text-[10px] font-semibold text-accent-soft-foreground bg-accent-soft border border-accent/15 px-1.5 py-0.5 rounded-md">
                {unscheduledCount} 待排
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {search && (
              <Button variant="secondary" size="sm"
                type="button"
                onPress={() => {
                  search.onChangeShowSearchDropdown(false);
                  setShowCityPopover((v) => !v);
                }}
                aria-label="切换搜索城市范围或增删目的地城市（支持 1～5 个）"
                className="gap-1 text-[11px] hover:text-accent-soft-foreground"
              >
                <MapPin className="w-3 h-3 text-accent shrink-0" />
                <span className="max-w-[70px] truncate">
                  {search.searchScopeCity !== 'all'
                    ? search.searchScopeCity
                    : search.tripCities.length === 1
                    ? search.tripCities[0]
                    : `${search.tripCities.length}城`}
                </span>
                <ChevronDown className="w-3 h-3 text-slate-400" />
              </Button>
            )}

            {onCollapse && (
              <Button variant="ghost" isIconOnly size="sm"
                type="button"
                onPress={onCollapse}
                aria-label="收起候选池"
                className="p-1 text-slate-400 hover:text-slate-700 hover:bg-white/60 min-w-0"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        </div>

        {/* Quick Actions Row: Batch Import + Map Pick */}
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="primary" size="sm"
            type="button"
            onPress={onOpenBatchModal}
            className="tripmap-ai-btn w-full min-w-0 px-2 text-[11px] flex gap-1"
          >
            <Sparkles className="size-3.5 m-0 shrink-0 text-white" />
            <span>AI 智能导入</span>
          </Button>
          {onTogglePickMode ? (
            <Button
              type="button"
              onPress={onTogglePickMode}
              variant={pickMode ? 'primary' : 'secondary'} size="sm" className="w-full min-w-0 px-2 text-[11px] flex gap-1"
            >
              <MapPinPlus
                className={`size-3.5 m-0 shrink-0 ${
                  pickMode ? 'text-white' : 'text-accent'
                }`}
              />
              <span>{pickMode ? '点击地图落点' : '地图标点'}</span>
            </Button>
          ) : (
            <div />
          )}
        </div>

        {/* Integrated POI Search Box */}
        {search && (
          <form
            onSubmit={search.onRunSearch}
            className="flex items-center bg-white/55 focus-within:bg-white/85 focus-within:ring-2 focus-within:ring-accent/20 border border-white/75 rounded-xl px-2.5 py-1 transition"
          >
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-1.5" />
            <Input
              type="text"
              value={search.searchQuery}
              onFocus={() => {
                setShowCityPopover(false);
                if (search.searchResults.length > 0) {
                  search.onChangeShowSearchDropdown(true);
                }
              }}
              onChange={(e) => search.onChangeSearchQuery(e.target.value)}
              placeholder={`搜${
                search.searchScopeCity !== 'all'
                  ? search.searchScopeCity
                  : formatTripCitiesLabel(search.tripCities)
              }地点，回车查高德...`}
              className="flex-1 min-w-0 text-xs"
            />
            {search.searchQuery && (
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => {
                  search.onChangeSearchQuery('');
                  search.onChangeShowSearchDropdown(false);
                }}
                aria-label="清空搜索"
                className="p-0.5 text-slate-400 hover:text-slate-700 mr-1 min-w-0"
              >
                <X className="w-3 h-3" />
              </Button>
            )}
            <Button variant="primary" size="sm"
              type="submit"
              isDisabled={search.searching || !search.searchQuery.trim()}
              className="text-[11px] flex gap-1 shrink-0"
            >
              {search.searching ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                '搜点'
              )}
            </Button>
          </form>
        )}

        {/* Multi-City Popover */}
        {search && showCityPopover && (
          <Surface
            className="shadow-surface absolute right-2 left-2 top-11 rounded-2xl p-3 z-[1650] space-y-2.5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">
                目的地城市 ({search.tripCities.length}/5)
              </span>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => setShowCityPopover(false)}
                className="p-0.5 text-slate-400 hover:text-slate-700 min-w-0"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {search.tripCities.length > 1 && (
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => {
                    search.onChangeSearchScopeCity('all');
                    setShowCityPopover(false);
                  }}
                  className={`h-7 px-2 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                    search.searchScopeCity === 'all'
                      ? 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                      : 'bg-white/60 text-slate-700 border-slate-200 hover:bg-white'
                  }`}
                >
                  全部联搜 ({search.tripCities.length}城)
                </Button>
              )}

              {search.tripCities.map((c, idx) => {
                const isScoped =
                  search.searchScopeCity === c ||
                  (search.tripCities.length === 1 &&
                    search.searchScopeCity === 'all');
                return (
                  <div
                    key={c}
                    className={`inline-flex items-center rounded-lg border text-[11px] font-semibold overflow-hidden ${
                      isScoped
                        ? 'bg-accent text-white border-accent'
                        : 'bg-white/70 text-slate-800 border-slate-200'
                    }`}
                  >
                    <Button variant="ghost" size="sm"
                      type="button"
                      onPress={() => {
                        search.onFlyToCity(c);
                        setShowCityPopover(false);
                      }}
                      className="px-2 py-1 hover:opacity-90 min-w-0"
                      aria-label={`飞跃地图到${c}并优先搜索`}
                    >
                      {idx + 1}. {c}
                    </Button>
                    {search.tripCities.length > 1 && (
                      <Button variant="ghost" size="sm"
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          search.onRemoveTripCity(c);
                        }}
                        aria-label="移除该城市"
                        className={`px-1 py-1 border-l cursor-pointer ${
                          isScoped
                            ? 'border-white/25 hover:bg-black/15 text-white'
                            : 'border-slate-200 hover:bg-slate-100 text-slate-500'
                        }`}
                      >
                        <X className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>

            {search.tripCities.length < 5 ? (
              <div className="pt-2 border-t border-slate-900/8 space-y-2">
                <div className="flex gap-1.5">
                  <Input
                    type="text"
                    value={newCityInput}
                    onChange={(e) => setNewCityInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (newCityInput.trim()) {
                          search.onAddTripCity(newCityInput.trim());
                          setNewCityInput('');
                        }
                      }
                    }}
                    placeholder="添加城市（最多5个）..."
                    className="flex-1 min-w-0 px-2.5 text-xs"
                  />
                  <Button variant="primary" size="sm"
                    type="button"
                    isDisabled={!newCityInput.trim()}
                    onPress={() => {
                      if (newCityInput.trim()) {
                        search.onAddTripCity(newCityInput.trim());
                        setNewCityInput('');
                      }
                    }}
                    className="px-2.5 py-1.5 bg-slate-900 text-white text-xs font-semibold shrink-0 min-w-0"
                  >
                    添加
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1">
                  {CHINA_HOT_CITIES.filter(
                    (hc) => !search.tripCities.includes(hc.name)
                  )
                    .slice(0, 8)
                    .map((hc) => (
                      <Button variant="ghost" size="sm"
                        key={hc.name}
                        type="button"
                        onPress={() => search.onAddTripCity(hc.name)}
                        className="px-2 py-0.5 bg-slate-100 hover:bg-accent/15 hover:text-accent-soft-foreground text-[10px] text-slate-600 min-w-0"
                      >
                        +{hc.name}
                      </Button>
                    ))}
                </div>
              </div>
            ) : (
              <div className="text-[10px] text-amber-800 bg-amber-50/80 px-2 py-1 rounded-lg">
                已选满 5 个目的地城市
              </div>
            )}
          </Surface>
        )}

        {/* POI Search Results Overlay inside Right Panel */}
        {search?.showSearchDropdown && (
          <Surface
            className="shadow-surface absolute right-2 left-2 top-[122px] rounded-2xl p-2.5 z-[1600] max-h-[380px] overflow-y-auto space-y-2 shadow-xl"
          >
            <div className="flex items-center justify-between text-[10px] text-slate-500 px-1">
              <span>
                搜索结果 ({search.searchResults.length})
                {!search.hasAmapKey && ' · 基础模式'}
              </span>
              <div className="flex items-center gap-2">
                <Checkbox className="flex items-center gap-1 cursor-pointer"
                  isSelected={search.cityLimitOnly}
                  onChange={selected =>
                    search.onChangeCityLimitOnly(selected)
                  }
                >
                  <Checkbox.Content>
                    <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                    限本城
                  </Checkbox.Content>
                </Checkbox>
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => search.onChangeShowSearchDropdown(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  关闭
                </Button>
              </div>
            </div>

            {search.searchNotice && (
              <div className="text-[11px] bg-amber-50 border border-amber-200 text-amber-900 p-2 rounded-xl">
                {search.searchNotice}
              </div>
            )}

            {search.searchResults.length === 0 && !search.searching && (
              <p className="text-xs text-slate-500 text-center py-4">
                未找到匹配地点，可尝试更换关键词或右键地图打点
              </p>
            )}

            {search.searchResults.map((poi) => {
              const meta = CATEGORY_META[poi.category];
              return (
                <div
                  key={poi.id}
                  className="p-2 rounded-xl bg-white/65 hover:bg-white border border-white/80 space-y-1.5 transition"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CategoryIcon
                      category={poi.category}
                      className="w-3.5 h-3.5 text-accent shrink-0"
                    />
                    <span className="text-xs font-semibold text-slate-800 truncate flex-1">
                      {poi.name}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-500 shrink-0">
                      {meta.shortLabel}
                    </span>
                  </div>
                  {(poi.district || poi.address) && (
                    <p className="text-[10px] text-slate-500 truncate">
                      {poi.district} {poi.address}
                    </p>
                  )}
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <Button variant="ghost" size="sm"
                      type="button"
                      onPress={() => search.onAddSearchResult(poi, null)}
                      className="flex-1 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800"
                    >
                      + 候选池
                    </Button>
                    {targetDay && (
                      <Button variant="ghost" size="sm"
                        type="button"
                        onPress={() =>
                          search.onAddSearchResult(poi, targetDay.id)
                        }
                        className="flex-1 py-1 text-[11px] font-bold text-white"
                        style={{ backgroundColor: targetDay.color }}
                      >
                        + Day {targetDay.dayNumber}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </Surface>
        )}

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1">
          {[
            { key: 'all', label: '全部' },
            { key: 'unscheduled', label: '待排' },
            { key: 'spot', label: '景点' },
            { key: 'hotel', label: '住宿' },
            { key: 'food', label: '美食' },
            { key: 'photo', label: '机位' },
            { key: 'transport_hub', label: '交通' },
          ].map((item) => (
            <Button
              key={item.key}
              type="button"
              onPress={() =>
                setCatFilter(item.key as 'all' | 'unscheduled' | PlaceCategory)
              }
              variant={catFilter === item.key ? 'primary' : 'secondary'} size="sm" className="h-7 px-2.5 text-[11px]"
            >
              {item.label}
            </Button>
          ))}
          <Button variant="ghost" size="sm"
            type="button"
            onPress={() => setOnlyMustGo((v) => !v)}
            aria-label="仅看标记为「必去」的地点"
            className={`h-7 px-2.5 rounded-full text-[11px] font-medium cursor-pointer inline-flex items-center gap-0.5 border ${
              onlyMustGo
                ? 'bg-warning-soft text-warning-soft-foreground border-warning/35'
                : 'bg-default hover:bg-default-hover text-slate-700 border-white/75'
            }`}
          >
            <Star className="w-2.5 h-2.5" /> 必去
          </Button>
          <Button variant="ghost" size="sm" type="button" aria-pressed={sortByVotes}
            onPress={() => setSortByVotes(v => !v)}
            className="h-7 gap-1 rounded-full px-2.5 text-[11px] text-slate-600 aria-pressed:bg-accent/15 aria-pressed:text-accent-soft-foreground">
            <Heart size={12} /> 按想去排序
          </Button>
        </div>
      </div>

      {/* Subtle Drag Tip */}
      <div className="px-3.5 py-1.5 border-b border-slate-900/[0.05] text-[10px] text-slate-500 flex items-center justify-between">
        <span>拖动卡片或左侧手柄到日程，自动连线</span>
        {filteredPlaces.length !== places.length && (
          <span className="tabular-nums font-medium text-accent-soft-foreground">
            显示 {filteredPlaces.length}/{places.length}
          </span>
        )}
      </div>

      {/* Draggable Place List */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filteredPlaces.length === 0 ? (
          <div className="text-center py-8 px-3 space-y-2.5">
            <p className="text-xs text-slate-500">
              {places.length === 0
                ? '还没有收藏地点，可在上方搜索或粘贴攻略导入'
                : '当前筛选条件下暂无地点'}
            </p>
            <Button variant="ghost" size="sm"
              type="button"
              onPress={onOpenBatchModal}
              className="px-3 py-1.5 bg-white/55 hover:bg-white/85 text-slate-800 text-xs font-semibold inline-flex items-center gap-1 min-w-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-slate-600" /> AI 智能导入
            </Button>
          </div>
        ) : (
          filteredPlaces.map((place) => {
            const meta = CATEGORY_META[place.category];
            const daysUsed = scheduledDaysMap[place.id] || [];
            const isSelected = selectedPlaceId === place.id;
            const voters = placeVotes?.[place.id] ?? [];
            const wanted = Boolean(currentUserId && voters.includes(currentUserId));

            return (
              <PoolCard key={place.id} id={place.id} label={place.name}
                onClick={() => onSelectPlace(place.id)}
                className={`group rounded-xl p-2.5 border transition cursor-pointer ${
                  isSelected
                    ? 'border-accent/45 bg-white/82 shadow-sm'
                    : 'border-white/60 bg-white/44 hover:bg-white/68 hover:border-white/80'
                }`}
              >
                <div className="flex items-start gap-1.5">
                  <DragHandle />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-5 h-5 rounded-md border border-white/80 flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: `${meta.color}18`,
                          color: meta.color,
                        }}
                      >
                        <CategoryIcon
                          category={place.category}
                          className="w-3 h-3"
                        />
                      </span>
                      <span className="text-xs font-semibold text-slate-800 truncate">
                        {place.name}
                      </span>
                    </div>

                    {place.address && (
                      <p className="text-[10px] text-slate-400 truncate mt-0.5 pl-6">
                        {place.address}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      <Button variant="ghost" size="sm"
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePriority(place.id);
                        }}
                        aria-label="点击切换「必去」与「备选」"
                        className={`relative text-[10px] px-1.5 py-0.2 rounded-full font-medium cursor-pointer transition ${
                          place.priority === 'confirmed'
                            ? 'bg-warning-soft text-warning-soft-foreground'
                            : 'bg-white/45 border border-white/60 text-slate-500'
                        }`}
                      >
                        {place.priority === 'confirmed' ? '必去' : '备选'}
                      </Button>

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
                        <span className="text-[10px] px-1.5 rounded-full bg-accent/12 text-accent-soft-foreground font-semibold">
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
                <div className="relative flex flex-wrap items-center justify-between gap-1 mt-2 pt-1.5 border-t border-slate-900/[0.06]">
                  <Button variant="ghost" size="sm"
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditPlace(place);
                    }}
                    className="text-[11px] text-slate-500 hover:text-accent-soft-foreground inline-flex items-center gap-0.5"
                  >
                    <Pencil className="w-3 h-3" /> 详情
                  </Button>

                  {targetDay && (
                    <Button variant="ghost" size="sm"
                      type="button"
                      className="text-[11px] font-semibold text-accent-soft-foreground hover:underline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInsert(place, targetDay);
                      }}
                    >
                      顺路插入
                    </Button>
                  )}
                  {targetDay && (
                    <Button variant="secondary" size="sm"
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddPlaceToDay(place.id, targetDay.id);
                      }}
                      className="text-[11px] hover:!bg-accent/15 hover:!text-accent-soft-foreground hover:!border-accent/35 gap-1"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: targetDay.color }}
                      />
                      <Plus className="w-2.5 h-2.5" /> D{targetDay.dayNumber}
                    </Button>
                  )}
                  {currentUserId && onTogglePlaceVote && (
                    <Button type="button" size="sm" variant="ghost" aria-pressed={wanted}
                      aria-label={`${wanted ? '取消想去' : '想去'}${place.name}，${voters.length} 票`}
                      onClick={e => {
                        e.stopPropagation();
                        onTogglePlaceVote(place.id, !wanted);
                      }}
                      className="ml-auto h-7 min-w-0 gap-1 rounded-full border border-white/75 bg-white/55 px-2 text-[11px] tabular-nums text-slate-600 backdrop-blur-md aria-pressed:border-accent/35 aria-pressed:bg-accent/15 aria-pressed:text-accent-soft-foreground">
                      <Heart size={13} fill={wanted ? 'currentColor' : 'none'} />
                      {voters.length}
                      {voters.map(uid => {
                        const traveler = travelers?.find(t => t.userId === uid);
                        return (
                          <span key={uid} title={traveler?.name || (uid === currentUserId ? '我' : '同行人')}
                            className="size-2 rounded-full bg-slate-400 ring-1 ring-white/80"
                            style={{ backgroundColor: traveler?.color }} />
                        );
                      })}
                    </Button>
                  )}
                </div>
              </PoolCard>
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
    </Surface>
  );
};
