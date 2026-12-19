import { GlassOption, GlassSelect } from '@/components/glass/select';
import { Button } from '@/components/glass/button';
import { Modal } from '@/components/glass/dialog';
import type React from 'react';
import { useEffect, useState } from 'react';
import {
  Check,
  FileText,
  Loader2,
  MapPin,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AmapConfig,
  PlaceCategory,
  PlaceItem,
  PlacePriority,
  SearchPoiResult,
  TripDay,
} from '../types/trip';
import {
  extractPlaceNamesFromGuideText,
  searchPois,
  searchPoisAcrossCities,
} from '../services/mapService';
import { CATEGORY_META } from '../constants/ui';

interface BatchImportModalProps {
  isOpen: boolean;
  cities: string[];
  config: AmapConfig;
  days: TripDay[];
  onClose: () => void;
  onImportPlaces: (places: PlaceItem[], assignToDayId: string | null) => void;
}

interface CandidateRow {
  rowId: string;
  queryName: string;
  targetCity: string; // specific city or 'all'
  note: string;
  category: PlaceCategory;
  priority: PlacePriority;
  selected: boolean;
  searching: boolean;
  searched: boolean;
  options: SearchPoiResult[];
  chosenOptionId: string;
}

export const BatchImportModal: React.FC<BatchImportModalProps> = ({
  isOpen,
  cities,
  config,
  days,
  onClose,
  onImportPlaces,
}) => {
  const [step, setStep] = useState<'paste' | 'match'>('paste');
  const [rawText, setRawText] = useState('');
  const [scopeCity, setScopeCity] = useState<string>('all');
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [newWord, setNewWord] = useState('');
  const [assignDayId, setAssignDayId] = useState<string>('pool');
  const [batchSearching, setBatchSearching] = useState(false);

  useEffect(() => {
    setScopeCity(cities.length > 1 ? 'all' : cities[0] || 'all');
  }, [cities]);

  if (!isOpen) return null;

  const sampleGuideText =
    cities.length > 1
      ? `${cities.join('+')}联游不绕路攻略🔥\nDay1 ${cities[0]}：牌坊街 -> 开元寺 -> 广济桥（晚20点灯光秀）\nDay2 ${cities[1]}：小公园 -> 汕头旅社（打卡机位） -> 南澳岛`
      : `泉州元旦不绕路攻略🔥\nDay1：泉州晋江国际机场 -> 开元寺（看东西塔红墙） -> 西街 -> 钟楼 -> 斯丹姜母鸭 -> 通淮关岳庙\n🏨住宿推荐：西街民宿 或者 浦西万达亚朵酒店\n📸出片机位：象峰巷（拍东塔绝美视角）\nDay2：蟳埔村（簪花围40元） -> 洛伽寺`;

  const lookupForRow = async (query: string, rowCity: string) => {
    if (rowCity && rowCity !== 'all') {
      return searchPois(query, rowCity, config, false);
    }
    return searchPoisAcrossCities(query, cities, config, false);
  };

  const handleExtract = () => {
    const items = extractPlaceNamesFromGuideText(rawText, cities);
    const nextRows: CandidateRow[] = items.map((it, idx) => ({
      rowId: `row_${Date.now()}_${idx}`,
      queryName: it.name,
      targetCity:
        scopeCity !== 'all'
          ? scopeCity
          : it.preferredCity || (cities.length === 1 ? cities[0] : 'all'),
      note: it.hintNote,
      category: it.suggestedCategory,
      priority: 'confirmed',
      selected: true,
      searching: false,
      searched: false,
      options: [],
      chosenOptionId: '',
    }));
    setRows(nextRows);
    setStep('match');
    if (nextRows.length > 0) {
      void runBatchPoiLookup(nextRows);
    }
  };

  const runBatchPoiLookup = async (targetRows: CandidateRow[]) => {
    setBatchSearching(true);
    const updated = [...targetRows];
    for (let i = 0; i < updated.length; i++) {
      const r = updated[i];
      if (!r.queryName.trim()) continue;
      setRows((prev) =>
        prev.map((item) =>
          item.rowId === r.rowId ? { ...item, searching: true } : item
        )
      );
      try {
        const res = await lookupForRow(r.queryName, r.targetCity);
        const first = res.items[0];
        updated[i] = {
          ...r,
          searching: false,
          searched: true,
          options: res.items,
          chosenOptionId: first ? first.id : '',
          category: first ? first.category : r.category,
        };
      } catch {
        updated[i] = { ...r, searching: false, searched: true };
      }
      setRows([...updated]);
    }
    setBatchSearching(false);
  };

  const handleSingleReSearch = async (
    rowId: string,
    query: string,
    rowCity: string
  ) => {
    setRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, searching: true } : r))
    );
    const res = await lookupForRow(query, rowCity);
    const first = res.items[0];
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId
          ? {
              ...r,
              targetCity: rowCity,
              searching: false,
              searched: true,
              options: res.items,
              chosenOptionId: first ? first.id : '',
              category: first ? first.category : r.category,
            }
          : r
      )
    );
  };

  const handleAddManualRow = async () => {
    const word = newWord.trim();
    if (!word) return;
    setNewWord('');
    const rowId = `row_${Date.now()}_m`;
    const defaultRowCity =
      scopeCity !== 'all'
        ? scopeCity
        : cities.length === 1
        ? cities[0]
        : 'all';
    const newRow: CandidateRow = {
      rowId,
      queryName: word,
      targetCity: defaultRowCity,
      note: '',
      category: 'spot',
      priority: 'confirmed',
      selected: true,
      searching: true,
      searched: false,
      options: [],
      chosenOptionId: '',
    };
    setRows((prev) => [...prev, newRow]);
    const res = await lookupForRow(word, defaultRowCity);
    const first = res.items[0];
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId
          ? {
              ...r,
              searching: false,
              searched: true,
              options: res.items,
              chosenOptionId: first ? first.id : '',
              category: first ? first.category : r.category,
            }
          : r
      )
    );
  };

  const handleConfirmImport = () => {
    const validPlaces: PlaceItem[] = [];
    rows.forEach((r, idx) => {
      if (!r.selected) return;
      const poi =
        r.options.find((o) => o.id === r.chosenOptionId) || r.options[0];
      if (!poi) return;
      const meta = CATEGORY_META[r.category];
      validPlaces.push({
        id: `p_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        name: poi.name,
        category: r.category,
        priority: r.priority,
        lng: poi.lng,
        lat: poi.lat,
        address: poi.address || poi.district,
        district: poi.district || poi.city,
        visitMinutes: meta.defaultMinutes,
        cost: poi.cost || 0,
        bookingRequired: false,
        bookingNote: '',
        openingHours: '',
        notes: r.note,
        sourceUrl: '',
        images: [],
        radiusCircles: r.category === 'hotel' ? [3] : [],
        createdAt: Date.now() + idx,
      });
    });

    if (validPlaces.length === 0) return;
    onImportPlaces(validPlaces, assignDayId === 'pool' ? null : assignDayId);
    setRawText('');
    setRows([]);
    setStep('paste');
    onClose();
  };

  const matchedSelectedCount = rows.filter(
    (r) => r.selected && r.options.length > 0
  ).length;

  return (
    <Modal
      title="批量导入攻略"
      onDismiss={onClose}
      overlayClassName="z-[2000] flex items-center justify-center bg-slate-900/22 p-4"
      className="rounded-3xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[88vh]"
    >
        <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 flex items-center justify-center text-slate-700">
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">粘贴攻略 · 批量识点落图</h2>
              <p className="text-xs text-slate-500">
                目的地范围：{cities.join(' · ')} · 自动归属城市与提取备注
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/60 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'paste' ? (
          <div className="p-6 space-y-4 overflow-y-auto">
            {cities.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 bg-orange-50/70 border border-orange-200/80 px-3 py-2 rounded-xl text-xs">
                <span className="font-bold text-orange-900">默认检索城市范围：</span>
                <button
                  type="button"
                  onClick={() => setScopeCity('all')}
                  className={`px-2.5 py-0.5 rounded-lg font-bold transition cursor-pointer ${
                    scopeCity === 'all'
                      ? 'bg-orange-600 text-white'
                      : 'bg-white text-slate-700 border border-slate-200'
                  }`}
                >
                  全部 {cities.length} 城智能联搜
                </button>
                {cities.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setScopeCity(c)}
                    className={`px-2.5 py-0.5 rounded-lg font-bold transition cursor-pointer ${
                      scopeCity === c
                        ? 'bg-orange-600 text-white'
                        : 'bg-white text-slate-700 border border-slate-200'
                    }`}
                  >
                    仅 {c}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-slate-800 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-rose-500" />
                直接粘贴小红书攻略正文，或每行/顿号分隔的地名清单：
              </label>
              <button
                type="button"
                onClick={() => setRawText(sampleGuideText)}
                className="text-xs px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 font-medium transition cursor-pointer"
              >
                填入攻略示例试试
              </button>
            </div>

            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={9}
              placeholder={`支持单城或多城联游攻略直接粘贴：\n1. 跨城路线：Day1 潮州：牌坊街 -> 广济桥；Day2 汕头：小公园 -> 南澳岛\n2. 攻略段落：🏨住宿：西街民宿；🍜美食：斯丹姜母鸭、秉正堂\n3. 纯地名列表，括号内的备注会自动存为避坑贴士！`}
              className="w-full p-4 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500 leading-relaxed"
            />
          </div>
        ) : (
          <div className="p-5 space-y-4 overflow-y-auto flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <div className="flex items-center gap-2 text-xs text-slate-700">
                <span className="font-semibold">
                  共提取 {rows.length} 个地点，已匹配坐标 {matchedSelectedCount} 个
                </span>
                {batchSearching && (
                  <span className="inline-flex items-center gap-1 text-orange-600 font-medium">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> 正在跨城定位...
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newWord}
                  onChange={(e) => setNewWord(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddManualRow()}
                  placeholder="补充漏掉的地名..."
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white w-40"
                />
                <button
                  type="button"
                  onClick={handleAddManualRow}
                  className="px-2.5 py-1.5 bg-slate-800 text-white text-xs rounded-lg hover:bg-slate-900 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> 添加
                </button>
              </div>
            </div>

            <div className="space-y-2.5">
              {rows.map((row) => {
                const chosenPoi =
                  row.options.find((o) => o.id === row.chosenOptionId) ||
                  row.options[0];
                return (
                  <div
                    key={row.rowId}
                    className={`p-3 rounded-xl border transition ${
                      row.selected
                        ? 'bg-white border-slate-200 shadow-2xs'
                        : 'bg-slate-50 border-slate-200/60 opacity-60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(e) =>
                          setRows((prev) =>
                            prev.map((r) =>
                              r.rowId === row.rowId
                                ? { ...r, selected: e.target.checked }
                                : r
                            )
                          )
                        }
                        className="w-4 h-4 accent-rose-600 rounded cursor-pointer"
                      />

                      <div className="flex flex-wrap items-center gap-1">
                        <input
                          type="text"
                          value={row.queryName}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r) =>
                                r.rowId === row.rowId
                                  ? { ...r, queryName: e.target.value }
                                  : r
                              )
                            )
                          }
                          className="px-2 py-1 text-sm font-semibold text-slate-800 border border-slate-200 rounded-lg w-32"
                        />

                        {cities.length > 1 && (
                          <GlassSelect
                            value={row.targetCity}
                            onValueChange={(nextValue) =>
                              handleSingleReSearch(
                                row.rowId,
                                row.queryName,
                                nextValue
                              )
                            }
                            className="px-1.5 py-1 text-xs border border-orange-200 bg-orange-50 text-orange-800 font-semibold rounded-lg"
                            title="切换该地点所属城市"
                          >
                            <GlassOption value="all">全选城</GlassOption>
                            {cities.map((c) => (
                              <GlassOption key={c} value={c}>
                                {c}
                              </GlassOption>
                            ))}
                          </GlassSelect>
                        )}

                        <button
                          type="button"
                          title="重新搜索该词"
                          onClick={() =>
                            handleSingleReSearch(
                              row.rowId,
                              row.queryName,
                              row.targetCity
                            )
                          }
                          className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <GlassSelect
                        value={row.category}
                        onValueChange={(nextValue) =>
                          setRows((prev) =>
                            prev.map((r) =>
                              r.rowId === row.rowId
                                ? {
                                    ...r,
                                    category: nextValue as PlaceCategory,
                                  }
                                : r
                            )
                          )
                        }
                        className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-slate-50"
                      >
                        {Object.entries(CATEGORY_META).map(([k, v]) => (
                          <GlassOption key={k} value={k}>
                            {v.emoji} {v.shortLabel}
                          </GlassOption>
                        ))}
                      </GlassSelect>

                      <GlassSelect
                        value={row.priority}
                        onValueChange={(nextValue) =>
                          setRows((prev) =>
                            prev.map((r) =>
                              r.rowId === row.rowId
                                ? {
                                    ...r,
                                    priority: nextValue as PlacePriority,
                                  }
                                : r
                            )
                          )
                        }
                        className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-slate-50"
                      >
                        <GlassOption value="confirmed">⭐ 必去</GlassOption>
                        <GlassOption value="candidate">🤔 备选</GlassOption>
                      </GlassSelect>

                      <div className="flex-1 min-w-[80%] sm:min-w-[190px]">
                        {row.searching ? (
                          <span className="text-xs text-slate-400 inline-flex items-center gap-1">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" /> 搜索坐标中...
                          </span>
                        ) : row.options.length > 0 ? (
                          <GlassSelect
                            value={chosenPoi?.id || ''}
                            onValueChange={(nextValue) => {
                              const picked = row.options.find(
                                (o) => o.id === nextValue
                              );
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.rowId === row.rowId
                                    ? {
                                        ...r,
                                        chosenOptionId: nextValue,
                                        category: picked
                                          ? picked.category
                                          : r.category,
                                      }
                                    : r
                                )
                              );
                            }}
                            className="w-full px-2.5 py-1 text-xs border border-emerald-200 bg-emerald-50/50 text-emerald-900 rounded-lg truncate"
                          >
                            {row.options.map((opt) => (
                              <GlassOption key={opt.id} value={opt.id}>
                                📍 {opt.city ? `[${opt.city}] ` : ''}
                                {opt.name} — {opt.address || opt.district}
                              </GlassOption>
                            ))}
                          </GlassSelect>
                        ) : row.searched ? (
                          <span className="text-xs text-amber-600 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" /> 未搜到精确点（可改名重搜或配置高德Key）
                          </span>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setRows((prev) =>
                            prev.filter((r) => r.rowId !== row.rowId)
                          )
                        }
                        className="p-1 text-slate-400 hover:text-red-500 rounded cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {row.note && (
                      <div className="mt-1.5 pl-6 text-xs text-slate-500">
                        💡 自动提取攻略备注：{row.note}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 bg-slate-50 border-t border-slate-200 shrink-0">
          {step === 'paste' ? (
            <>
              <span className="text-xs text-slate-500">
                支持单城或 1～5 城联游攻略智能拆词与分城归属
              </span>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200/70 rounded-xl cursor-pointer"
                >
                  取消
                </button>
                <Button variant="default" size="custom"
                  type="button"
                  disabled={!rawText.trim()}
                  onClick={handleExtract}
                  className="px-5 py-2 text-sm font-semibold disabled:opacity-40 flex gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" /> 智能提取并定位
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap min-w-0 items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setStep('paste')}
                  className="text-slate-600 hover:text-slate-900 underline mr-2 cursor-pointer"
                >
                  ← 返回修改文本
                </button>
                <span className="text-slate-700 font-medium">导入位置：</span>
                <GlassSelect
                  value={assignDayId}
                  onValueChange={(nextValue) => setAssignDayId(nextValue)}
                  className="max-w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-medium text-slate-800"
                >
                  <GlassOption value="pool">📥 先放入「待定候选池」（推荐，看图后再排天）</GlassOption>
                  {days.map((d) => (
                    <GlassOption key={d.id} value={d.id}>
                      📅 直接追加到 Day {d.dayNumber} 末尾并自动连线
                    </GlassOption>
                  ))}
                </GlassSelect>
              </div>

              <Button variant="default" size="custom"
                type="button"
                disabled={matchedSelectedCount === 0 || batchSearching}
                onClick={handleConfirmImport}
                className="px-5 py-2 text-sm font-semibold disabled:opacity-40 flex gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" /> 一键落点到地图 ({matchedSelectedCount})
              </Button>
            </>
          )}
        </div>
    </Modal>
  );
};
