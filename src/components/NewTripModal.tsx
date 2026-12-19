import { Button } from '@/components/glass/button';
import { Modal } from '@/components/glass/dialog';
import type React from 'react';
import { useState } from 'react';
import { Calendar, Compass, MapPin, PlaneTakeoff, Plus, Sparkles, X } from 'lucide-react';
import { CHINA_HOT_CITIES, DAY_PALETTE } from '../utils/geo';
import { POPULAR_DEPARTURE_CITIES } from '../data/airports';
import type { AmapConfig, TripDay, TripPlan } from '../types/trip';
import { searchPois } from '../services/mapService';

interface NewTripModalProps {
  isOpen: boolean;
  config: AmapConfig;
  onClose: () => void;
  onCreateTrip: (trip: TripPlan) => void;
}

const POPULAR_MULTI_COMBOS: Array<{ label: string; cities: string[] }> = [
  { label: '潮州 + 汕头', cities: ['潮州', '汕头'] },
  { label: '厦门 + 泉州 + 漳州', cities: ['厦门', '泉州', '漳州'] },
  { label: '哈尔滨 + 延吉 + 长白山', cities: ['哈尔滨', '延吉', '长白山'] },
  { label: '昆明 + 大理 + 丽江', cities: ['昆明', '大理', '丽江'] },
  { label: '杭州 + 苏州 + 上海', cities: ['杭州', '苏州', '上海'] },
];

export const NewTripModal: React.FC<NewTripModalProps> = ({
  isOpen,
  config,
  onClose,
  onCreateTrip,
}) => {
  const [departureCity, setDepartureCity] = useState('上海');
  const [cities, setCities] = useState<string[]>(['成都']);
  const [customCityInput, setCustomCityInput] = useState('');
  const [tripName, setTripName] = useState('成都 3天2晚行程');
  const [titleManuallyEdited, setTitleManuallyEdited] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [daysCount, setDaysCount] = useState(3);
  const [travelers, setTravelers] = useState(2);
  const [creating, setCreating] = useState(false);
  const [limitHint, setLimitHint] = useState('');

  if (!isOpen) return null;

  const buildAutoTitle = (nextCities: string[], days: number) => {
    if (nextCities.length === 0) return `旅行 ${days}天行程`;
    const joined = nextCities.join('·');
    return `${joined} ${days}天${Math.max(1, days - 1)}晚行程`;
  };

  const syncCities = (nextCities: string[]) => {
    setCities(nextCities);
    setLimitHint('');
    if (!titleManuallyEdited) {
      setTripName(buildAutoTitle(nextCities, daysCount));
    }
  };

  const handleToggleHotCity = (name: string) => {
    if (cities.includes(name)) {
      const next = cities.filter((c) => c !== name);
      syncCities(next);
      return;
    }
    if (cities.length >= 5) {
      setLimitHint('最多支持同时选择 5 个目的地城市（可先点 × 移除一个再选）');
      return;
    }
    syncCities([...cities, name]);
  };

  const handleAddCustomCity = () => {
    const raw = customCityInput.trim().replace(/市$/, '') || customCityInput.trim();
    if (!raw) return;
    // Allow user to paste multiple cities separated by space/comma/顿号
    const parts = raw
      .split(/[\s,，、/→-]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const next = [...cities];
    for (const p of parts) {
      if (next.includes(p)) continue;
      if (next.length >= 5) {
        setLimitHint('已达上限：最多支持选择 5 个目的地城市');
        break;
      }
      next.push(p);
    }
    setCustomCityInput('');
    syncCities(next);
  };

  const handleApplyCombo = (comboCities: string[]) => {
    const sliced = comboCities.slice(0, 5);
    setCities(sliced);
    setLimitHint('');
    if (!titleManuallyEdited) {
      setTripName(buildAutoTitle(sliced, daysCount));
    }
  };

  const handleDaysChange = (n: number) => {
    const clamped = Math.min(12, Math.max(1, n));
    setDaysCount(clamped);
    if (!titleManuallyEdited) {
      setTripName(buildAutoTitle(cities, clamped));
    }
  };

  const addDaysToDate = (base: string, offset: number): string => {
    const d = new Date(base);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };

  const resolveCityCoord = async (
    cityName: string
  ): Promise<{ lng: number; lat: number } | null> => {
    const preset = CHINA_HOT_CITIES.find(
      (c) => c.name === cityName || cityName.includes(c.name)
    );
    if (preset) return { lng: preset.lng, lat: preset.lat };
    const res = await searchPois(cityName, cityName, config, false);
    if (res.items[0]) {
      return { lng: res.items[0].lng, lat: res.items[0].lat };
    }
    return null;
  };

  const handleCreate = async () => {
    // If user typed in input box without clicking "+添加", auto-include it!
    const finalCities = [...cities];
    if (customCityInput.trim() && finalCities.length < 5) {
      const extra = customCityInput
        .trim()
        .split(/[\s,，、/→-]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const item of extra) {
        if (!finalCities.includes(item) && finalCities.length < 5) {
          finalCities.push(item);
        }
      }
    }
    if (finalCities.length === 0) return;

    setCreating(true);
    try {
      const coords = (
        await Promise.all(finalCities.map((c) => resolveCityCoord(c)))
      ).filter(Boolean) as Array<{ lng: number; lat: number }>;

      let centerLng = 116.4074;
      let centerLat = 39.9042;
      let zoom = 12;

      if (coords.length === 1) {
        centerLng = coords[0].lng;
        centerLat = coords[0].lat;
        zoom = 12;
      } else if (coords.length > 1) {
        centerLng = Number(
          (coords.reduce((s, c) => s + c.lng, 0) / coords.length).toFixed(6)
        );
        centerLat = Number(
          (coords.reduce((s, c) => s + c.lat, 0) / coords.length).toFixed(6)
        );
        zoom = 8;
      }

      const days: TripDay[] = Array.from({ length: daysCount }, (_, i) => {
        // Assign sensible default city hint per day for multi-city trips
        const cityForDay =
          finalCities[
            Math.min(
              finalCities.length - 1,
              Math.floor((i * finalCities.length) / daysCount)
            )
          ];
        return {
          id: `day_${Date.now()}_${i + 1}`,
          dayNumber: i + 1,
          date: startDate ? addDaysToDate(startDate, i) : '',
          title:
            i === 0
              ? `抵达${finalCities[0]} · 开启旅程`
              : i === daysCount - 1
              ? `${finalCities[finalCities.length - 1]}漫游 · 愉快返程`
              : `${cityForDay}深度探索 Day ${i + 1}`,
          color: DAY_PALETTE[i % DAY_PALETTE.length],
          stops: [],
          segments: {},
          stayHotelId: null,
          luggageNote: '',
          dayNote: '',
        };
      });

      const finalName =
        tripName.trim() || buildAutoTitle(finalCities, daysCount);

      const newTrip: TripPlan = {
        id: `trip_${Date.now()}`,
        name: finalName,
        departureCity: departureCity.trim() || '上海',
        outboundFlight: null,
        returnFlight: null,
        city: finalCities[0],
        cities: finalCities,
        centerLng,
        centerLat,
        zoom,
        travelersCount: Math.max(1, travelers),
        startDate,
        places: [],
        days,
        updatedAt: Date.now(),
      };

      onCreateTrip(newTrip);
      onClose();
    } finally {
      setCreating(false);
    }
  };

  const effectiveCount =
    cities.length + (customCityInput.trim() && cities.length < 5 ? 1 : 0);

  return (
    <Modal
      title="新建旅行行程"
      onDismiss={() => { if (!creating) onClose(); }}
      overlayClassName="z-[2000] flex items-center justify-center bg-slate-900/22 p-4"
      className="rounded-3xl w-full max-w-2xl overflow-hidden max-h-[95dvh] flex flex-col"
    >
        <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08]">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 flex items-center justify-center text-slate-700">
              <Compass className="w-4 h-4" />
            </span>
            <h2 className="text-base font-bold text-slate-900">新建旅行行程</h2>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/60 cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Departure City Picker */}
          <div className="space-y-2 bg-sky-50/70 border border-sky-200/80 rounded-xl p-3.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-sky-950 flex items-center gap-1.5">
                <PlaneTakeoff className="w-3.5 h-3.5 text-sky-600" />
                行程出发城市（用于识别往返机票/火车票与站点）
              </label>
              <input
                type="text"
                value={departureCity}
                onChange={(e) => setDepartureCity(e.target.value)}
                placeholder="如：上海 / 北京"
                className="w-36 px-2.5 py-1 text-xs font-bold bg-white border border-sky-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {POPULAR_DEPARTURE_CITIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setDepartureCity(c)}
                  className={`px-2 py-0.5 text-[11px] rounded-md border transition cursor-pointer ${
                    departureCity === c
                      ? 'bg-sky-600 text-white border-sky-600 font-bold'
                      : 'bg-white hover:bg-sky-100/70 text-slate-700 border-sky-200/70'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          {/* 1-5 Destination Cities Picker */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-orange-500" />
                选择目的地城市（支持选 1～5 个，适合单城深度游或多城联游）
              </label>
              <span
                className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                  cities.length >= 5
                    ? 'bg-orange-100 text-orange-800'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                已选 {cities.length} / 5 个
              </span>
            </div>

            {/* Selected Cities Chips + Custom Add Input */}
            <div className="p-2.5 rounded-xl border border-slate-300 bg-slate-50/60 focus-within:bg-white focus-within:ring-2 focus-within:ring-orange-500 transition space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {cities.map((c, idx) => (
                  <span
                    key={c}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-600 text-white text-xs font-bold shadow-2xs"
                  >
                    <span className="opacity-75 text-[10px]">{idx + 1}.</span>
                    <span>{c}</span>
                    <button
                      type="button"
                      onClick={() =>
                        syncCities(cities.filter((item) => item !== c))
                      }
                      className="ml-0.5 hover:bg-black/20 rounded-full p-0.5 cursor-pointer"
                      title="移除该城市"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}

                {cities.length < 5 && (
                  <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                    <input
                      type="text"
                      value={customCityInput}
                      onChange={(e) => setCustomCityInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCustomCity();
                        }
                      }}
                      placeholder={
                        cities.length === 0
                          ? '输入国内城市/县城名，按回车添加（最多5个）...'
                          : '继续输入第 ' +
                            (cities.length + 1) +
                            ' 个城市回车添加，或点下方标签...'
                      }
                      className="flex-1 bg-transparent text-xs text-slate-800 px-1.5 py-1 focus:outline-none"
                    />
                    {customCityInput.trim() && (
                      <button
                        type="button"
                        onClick={handleAddCustomCity}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                      >
                        + 添加
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {limitHint && (
              <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
                💡 {limitHint}
              </div>
            )}

            {/* Quick Multi-City Route Combos */}
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[11px] text-slate-400 font-medium">
                热门联游路线：
              </span>
              {POPULAR_MULTI_COMBOS.map((combo) => (
                <button
                  key={combo.label}
                  type="button"
                  onClick={() => handleApplyCombo(combo.cities)}
                  className="px-2 py-0.5 text-[11px] rounded-md bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200/80 font-medium transition cursor-pointer"
                >
                  {combo.label}
                </button>
              ))}
            </div>

            {/* Multi-toggle Hot Cities */}
            <div>
              <div className="text-[11px] text-slate-400 mb-1.5">
                点击点亮/取消热门城市（可多选 1～5 个）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CHINA_HOT_CITIES.map((c) => {
                  const selectedIdx = cities.indexOf(c.name);
                  const isSelected = selectedIdx !== -1;
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => handleToggleHotCity(c.name)}
                      className={`px-2.5 py-1 text-xs rounded-lg border transition cursor-pointer ${
                        isSelected
                          ? 'bg-orange-600 text-white border-orange-600 font-bold shadow-2xs'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {isSelected ? `${selectedIdx + 1}. ` : ''}
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              行程方案名称
            </label>
            <input
              type="text"
              value={tripName}
              onChange={(e) => {
                setTitleManuallyEdited(true);
                setTripName(e.target.value);
              }}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-xl"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" /> 出发日期
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                计划天数
              </label>
              <div className="flex items-center border border-slate-300 rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => handleDaysChange(daysCount - 1)}
                  className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-sm font-bold cursor-pointer"
                >
                  -
                </button>
                <span className="flex-1 text-center text-sm font-bold">
                  {daysCount} 天
                </span>
                <button
                  type="button"
                  onClick={() => handleDaysChange(daysCount + 1)}
                  className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 text-sm font-bold cursor-pointer"
                >
                  +
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                同行人数
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={travelers}
                onChange={(e) =>
                  setTravelers(Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 items-center justify-between px-4 py-3 bg-white/45 border-t border-white/70">
          <span className="text-xs text-slate-600 flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-orange-500" /> 支持跨城搜点、分段高铁/打车与按城切换视野
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-white/70 rounded-xl cursor-pointer transition"
            >
              取消
            </button>
            <Button variant="default" size="custom"
              type="button"
              disabled={creating || effectiveCount === 0}
              onClick={handleCreate}
              className="px-5 py-2 text-sm font-semibold disabled:opacity-40 flex gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />{' '}
              {creating ? '定位城市中...' : `创建行程 (${Math.min(5, effectiveCount)}城)`}
            </Button>
          </div>
        </div>
    </Modal>
  );
};
