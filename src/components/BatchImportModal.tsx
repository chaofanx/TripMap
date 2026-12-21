import { Button, Checkbox, Input, TextArea } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import type React from 'react';
import { useRef, useState } from 'react';
import {
  Check,
  ImagePlus,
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
  TripBookingItem,
  TripTransportLeg,
} from '../types/trip';
import {
  uploadImageDataUrl,
  searchPois,
  searchPoisAcrossCities,
} from '../services/mapService';
import { CATEGORY_META } from '../constants/ui';
import { isLlmConfigured, parseSmartImportContent, type SmartImportPlace } from '../services/llmService';
import { lookupTrainSchedule, matchTrainStopPair } from '../services/trainService';
import { lookupFlightSchedule } from '../services/flightService';
import { compressImageForLlm } from '../utils/imageCompress';

interface BatchImportModalProps {
  isAdmin?: boolean;
  onOpenLlmSettings?: () => void;
  initialInput?: { text?: string; images?: string[] } | null;
  onImportTransports?: (legs: TripTransportLeg[]) => void;
  onImportBookings?: (bookings: TripBookingItem[]) => void;
  isOpen: boolean;
  cities: string[];
  config: AmapConfig;
  days: TripDay[];
  onClose: () => void;
  onImportPlaces: (places: PlaceItem[], assignToDayId: string | null) => void | Promise<void>;
}

interface CandidateRow {
  rowId: string;
  queryName: string;
  targetCity: string; // specific city or 'all'
  info?: SmartImportPlace;
  category: PlaceCategory;
  priority: PlacePriority;
  selected: boolean;
  searching: boolean;
  searched: boolean;
  options: SearchPoiResult[];
  chosenOptionId: string;
}

const card = 'rounded-2xl border border-white/80 bg-white/55 p-3 text-sm text-[#363b45] shadow-2xs backdrop-blur-md';
const categories = { hotel: '住宿', ticket: '门票', restaurant: '餐厅', transport: '交通', activity: '活动', other: '其他' };

function Tick({ checked, onChange, children }: {
  checked: boolean; onChange: (checked: boolean) => void; children: React.ReactNode;
}) {
  return (
    <Checkbox isSelected={checked} onChange={onChange}>
      <Checkbox.Content>
        <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
        <span className="text-xs">{children}</span>
      </Checkbox.Content>
    </Checkbox>
  );
}

export const BatchImportModal: React.FC<BatchImportModalProps> = ({
  isOpen, cities, config, days, onClose, onImportPlaces,
  isAdmin, onOpenLlmSettings, initialInput, onImportBookings, onImportTransports,
}) => {
  const [step, setStep] = useState<'paste' | 'match'>('paste');
  const [rawText, setRawText] = useState(initialInput?.text ?? '');
  const [images, setImages] = useState(() => [...new Set(initialInput?.images)].slice(0, 3));
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [scopeCity, setScopeCity] = useState(cities.length === 1 ? cities[0] : 'all');
  const [rows, setRows] = useState<CandidateRow[]>([]);
  const [legs, setLegs] = useState<TripTransportLeg[]>([]);
  const [bookings, setBookings] = useState<TripBookingItem[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [attachments, setAttachments] = useState<Record<string, string[]>>({});
  const [newWord, setNewWord] = useState('');
  const [assignDayId, setAssignDayId] = useState('pool');
  const [batchSearching, setBatchSearching] = useState(false);

  if (!isOpen) return null;
  if (!isLlmConfigured(config)) {
    return (
      <Modal title="AI 智能导入" onDismiss={onClose} className="max-w-sm rounded-3xl">
        <div className={`${card} space-y-4 p-6 max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]`}>
          <h2 className="font-bold text-accent-soft-foreground">AI 智能导入需要配置模型</h2>
          <p>{isAdmin ? '请选择支持图片的 LLM 模型，再导入攻略或订单。' : '请联系管理员配置支持图片的 LLM 模型。'}</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onPress={onClose}>关闭</Button>
            {isAdmin && <Button onPress={() => { onClose(); onOpenLlmSettings?.(); }}>去配置 LLM 模型</Button>}
          </div>
        </div>
      </Modal>
    );
  }

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : '处理失败，请重试');
    } finally {
      setBusy('');
    }
  };

  const addImages = (files: FileList) => {
    const selected = Array.from(files).filter(f => f.type.startsWith('image/'));
    if (busy || !selected.length) return;
    void run('压缩中…', async () => {
      const urls = await Promise.all(selected.slice(0, 3 - images.length).map(f => compressImageForLlm(f)));
      setImages([...new Set([...images, ...urls])]);
      if (selected.length + images.length > 3) setError('最多保留 3 张截图');
    });
  };

  const toggle = (id: string, selected: boolean) => {
    const next = new Set(excluded);
    if (selected) next.delete(id);
    else next.add(id);
    setExcluded(next);
  };

  const lookup = (leg: TripTransportLeg) => run('查询时刻中…', async () => {
    const query = leg.kind === 'train' ? lookupTrainSchedule : lookupFlightSchedule;
    const result = await query(leg.code || '', leg.date, leg.depLocation, leg.arrLocation, config);
    if (!result?.isLiveExact || result.flight.isReferenceSchedule) {
      throw new Error('没有当天的准确时刻，已保留票面信息。');
    }
    const flight = result.flight;
    const stops = flight.stops;
    const pair = stops && matchTrainStopPair(stops, leg.depLocation, leg.arrLocation);
    if (pair && !pair.matchedBoth && (leg.depLocation || leg.arrLocation)) {
      throw new Error('车次与乘车区间不匹配，请核对站名。');
    }
    const via = stops && pair && stops.slice(pair.depIdx + 1, pair.arrIdx)
      .map(stop => `${stop.stationName} ${stop.arriveTime}`).join('、');
    setLegs(list => list.map(item => item.id !== leg.id ? item : {
      ...leg, depLocation: flight.depAirport || leg.depLocation, arrLocation: flight.arrAirport || leg.arrLocation,
      carrier: flight.airline || leg.carrier, depTime: flight.depTime || leg.depTime, arrTime: flight.arrTime || leg.arrTime,
      durationMinutes: flight.durationMinutes, arriveDayDiff: flight.arriveDayDiff,
      note: via && !leg.note?.includes(via) ? [leg.note, `经停：${via}`].filter(Boolean).join(' · ').slice(0, 2000) : leg.note,
    }));
  });

  const lookupForRow = async (query: string, rowCity: string) => {
    if (rowCity && rowCity !== 'all') {
      return searchPois(query, rowCity, config, false);
    }
    return searchPoisAcrossCities(query, cities, config, false);
  };

  const handleExtract = () => run('识别中…', async () => {
    const startDate = days[0]?.date ?? '';
    const result = await parseSmartImportContent({ text: rawText, images, cities, startDate, dayCount: days.length });
    if (!result.places.length && !result.transports.length && !result.bookings.length) {
      throw new Error('未识别到地点、交通或预订，请补充文字或更换截图。');
    }
    const identity = () => ({ id: crypto.randomUUID(), createdAt: Date.now() });
    const nextRows: CandidateRow[] = result.places.map(info => ({
      rowId: crypto.randomUUID(), queryName: info.name, info,
      targetCity: scopeCity === 'all' ? info.city || 'all' : scopeCity,
      category: info.category, priority: 'confirmed', selected: true, searching: false,
      searched: false, options: [], chosenOptionId: '',
    }));
    setRows(nextRows);
    setLegs(result.transports.map(leg => ({ ...leg, ...identity(), date: leg.date ?? startDate })));
    setBookings(result.bookings.map(item => ({ ...item, ...identity() })));
    setAttachments({});
    setExcluded(new Set());
    setStep('match');
    void runBatchPoiLookup(nextRows);
  });

  const runBatchPoiLookup = async (targetRows: CandidateRow[]) => {
    setBatchSearching(true);
    try {
      for (const row of targetRows) {
        await handleSingleReSearch(row.rowId, row.queryName, row.targetCity);
      }
    } finally {
      setBatchSearching(false);
    }
  };

  const handleSingleReSearch = async (
    rowId: string,
    query: string,
    rowCity: string
  ) => {
    setRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, searching: true } : r))
    );
    const res = await lookupForRow(query, rowCity).catch(() => ({ items: [] }));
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
              category: r.info?.category ?? first?.category ?? r.category,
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
      category: 'spot',
      priority: 'confirmed',
      selected: true,
      searching: true,
      searched: false,
      options: [],
      chosenOptionId: '',
    };
    setRows((prev) => [...prev, newRow]);
    await handleSingleReSearch(rowId, word, defaultRowCity);
  };

  const selectedLegs = legs.filter(item => !excluded.has(item.id));
  const selectedBookings = bookings.filter(item => !excluded.has(item.id));
  const handleConfirmImport = () => run('导入中…', async () => {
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
        visitMinutes: r.info?.visitMinutes ?? meta.defaultMinutes,
        cost: r.info?.cost ?? poi.cost ?? 0,
        bookingRequired: r.info?.bookingRequired ?? false,
        bookingNote: r.info?.bookingNote ?? '',
        openingHours: r.info?.openingHours ?? '',
        notes: r.info?.notes ?? '',
        sourceUrl: '',
        images: [],
        radiusCircles: r.category === 'hotel' ? [3] : [],
        createdAt: Date.now() + idx,
      });
    });

    const uploads = new Map<string, string>();
    for (const item of selectedBookings) {
      for (const url of attachments[item.id] ?? []) {
        if (!uploads.has(url)) uploads.set(url, await uploadImageDataUrl(url));
      }
    }
    if (validPlaces.length) await onImportPlaces(validPlaces, assignDayId === 'pool' ? null : assignDayId);
    if (selectedLegs.length) onImportTransports?.(selectedLegs);
    if (selectedBookings.length) onImportBookings?.(selectedBookings.map(item => ({
      ...item, images: (attachments[item.id] ?? []).map(url => uploads.get(url) ?? '').filter(Boolean),
    })));
    onClose();
  });

  const matchedSelectedCount = rows.filter(
    (r) => r.selected && r.options.length > 0
  ).length;

  const count = matchedSelectedCount + selectedLegs.length + selectedBookings.length;

  return (
    <Modal
      title="AI 智能导入（文本 / 截图）"
      locked={Boolean(busy)}
      onPaste={event => {
        if (step !== 'paste' || busy) return;
        const data = event.clipboardData;
        if (data.files.length) {
          event.preventDefault();
          addImages(data.files);
        } else if (!(event.target instanceof HTMLTextAreaElement)) {
          const text = data.getData('text/plain');
          if (text) {
            event.preventDefault();
            setRawText(previous => [previous, text].filter(Boolean).join('\n'));
          }
        }
      }}
      onDismiss={onClose}
      className="rounded-3xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[88vh]"
    >
        <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 flex items-center justify-center text-[#363b45]">
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-[#16181d]">AI 智能导入（文本 / 截图）</h2>
              <p className="text-xs text-[#5f6672]">
                目的地范围：{cities.join(' · ')} · 地点、交通与预订
              </p>
            </div>
          </div>
          <Button variant="ghost" isIconOnly size="sm"
            type="button"
            isDisabled={Boolean(busy)} aria-label="关闭"
            onPress={onClose}
            className="p-1.5 text-[#5f6672] hover:text-[#16181d] hover:bg-white/60 min-w-0"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {step === 'paste' ? (
          <div inert={Boolean(busy)} className="p-6 space-y-4 overflow-y-auto">
            {cities.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 bg-accent/10 border border-accent/22 px-3 py-2 rounded-xl text-xs">
                <span className="font-bold text-accent-soft-foreground">默认检索城市范围：</span>
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => setScopeCity('all')}
                  className={`h-7 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                    scopeCity === 'all'
                      ? 'bg-accent text-white hover:bg-[#3B5D8F]'
                      : 'bg-white/75 text-[#363b45] border border-white/80 hover:bg-white'
                  }`}
                >
                  全部 {cities.length} 城智能联搜
                </Button>
                {cities.map((c) => (
                  <Button variant="ghost" size="sm"
                    key={c}
                    type="button"
                    onPress={() => setScopeCity(c)}
                    className={`h-7 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                      scopeCity === c
                        ? 'bg-accent text-white hover:bg-[#3B5D8F]'
                        : 'bg-white/75 text-[#363b45] border border-white/80 hover:bg-white'
                    }`}
                  >
                    仅 {c}
                  </Button>
                ))}
              </div>
            )}

            <TextArea aria-label="攻略或订单文本" value={rawText} onChange={e => setRawText(e.target.value)}
              rows={6} placeholder="粘贴旅行攻略、车票、航班或预订短信，也可以只导入截图…"
              className="w-full text-sm leading-relaxed" />
            <fieldset className={`${card} border-dashed border-accent/40 text-center`}
              onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addImages(e.dataTransfer.files); }}>
              <input hidden multiple ref={fileInput} type="file" accept="image/*" onChange={e => {
                if (e.target.files) addImages(e.target.files);
                e.target.value = '';
              }} />
              <Button variant="secondary" size="sm" isDisabled={images.length >= 3}
                onPress={() => fileInput.current?.click()}><ImagePlus size={15} />选择截图 · {images.length}/3</Button>
              <p className="mt-2 text-xs text-[#5f6672]">可拖入或直接粘贴截图，最多 3 张</p>
              <div className="flex justify-center gap-2">
                {images.map((url, i) => (
                  <Button key={url} variant="ghost" className="mt-2 h-20" aria-label={`移除截图 ${i + 1}`}
                    onPress={() => setImages(images.filter(image => image !== url))}>
                    <img src={url} alt={`截图 ${i + 1}`} className="h-16 max-w-16 object-contain" /><X size={14} />
                  </Button>
                ))}
              </div>
            </fieldset>
          </div>
        ) : (
          <div inert={Boolean(busy)} className="p-5 space-y-4 overflow-y-auto flex-1">
            {legs.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-bold text-accent-soft-foreground">车次 / 航班 / 交通</h3>
              {legs.map(leg => (
                <div key={leg.id} className={card}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Tick checked={!excluded.has(leg.id)} onChange={v => toggle(leg.id, v)}>
                      {leg.title} {leg.code !== leg.title && leg.code} · {leg.date}
                    </Tick>
                    {leg.code && (leg.kind === 'flight' || leg.kind === 'train') &&
                      <Button size="sm" variant="secondary" onPress={() => lookup(leg)}>补全时刻</Button>}
                  </div>
                  <p className="mt-1 text-xs">{leg.depLocation} {leg.depTime} → {leg.arrLocation} {leg.arrTime} {leg.seatInfo}</p>
                  {leg.cost != null && <p className="mt-1 text-xs">¥{leg.cost}</p>}
                  {leg.note && <p className="mt-1 text-xs text-[#5f6672]">{leg.note}</p>}
                </div>
              ))}
            </section>}
            {bookings.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-bold text-accent-soft-foreground">预订凭证</h3>
              {bookings.map(item => {
                const attached = attachments[item.id] ?? [];
                const attach = (urls: string[]) => setAttachments({ ...attachments, [item.id]: urls });
                return (
                  <div className={`${card} space-y-2`} key={item.id}>
                    <Tick checked={!excluded.has(item.id)} onChange={v => toggle(item.id, v)}>
                      {categories[item.category]} · {item.title} {item.date} {item.time}
                    </Tick>
                    <p className="text-xs">{({ booked: '已预订', pending: '待预订', cancelled: '已取消' })[item.status]} · 确认号 {item.confirmationNo || '未知'} · {item.cost == null ? '金额未知' : `¥${item.cost}`}</p>
                    {images.length > 0 && !excluded.has(item.id) && <>
                      <Tick checked={!!attached.length} onChange={v => attach(v ? images : [])}>
                        同时将截图保存为该预订凭证附件
                      </Tick>
                      {!!attached.length && images.length > 1 && <div className="flex gap-2">
                        {images.map((url, i) => (
                          <Tick key={url} checked={attached.includes(url)}
                            onChange={v => attach(v ? [...attached, url] : attached.filter(other => other !== url))}>
                            <img className="h-12 w-10 object-contain" src={url} alt={`截图 ${i + 1}`} />
                          </Tick>
                        ))}
                      </div>}
                    </>}
                  </div>
                );
              })}
            </section>}
            <h3 className="text-sm font-bold text-accent-soft-foreground">攻略地点</h3>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f7f8fa] p-3 rounded-xl border border-[#eceef2]">
              <div className="flex items-center gap-2 text-xs text-[#363b45]">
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
                <Input
                  type="text"
                  value={newWord}
                  onChange={(e) => setNewWord(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddManualRow()}
                  placeholder="补充漏掉的地名..."
                  className="px-2.5 text-xs w-40"
                />
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={handleAddManualRow}
                  className="px-2.5 py-1.5 bg-[#272b34] text-white text-xs hover:bg-[#16181d] flex items-center gap-1 min-w-0"
                >
                  <Plus className="w-3.5 h-3.5" /> 添加
                </Button>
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
                        ? 'bg-white border-[#eceef2] shadow-2xs'
                        : 'bg-[#f7f8fa] border-slate-200/60 opacity-60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Checkbox
                        aria-label="选择导入地点"
                        isSelected={row.selected}
                        onChange={selected =>
                          setRows((prev) =>
                            prev.map((r) =>
                              r.rowId === row.rowId
                                ? { ...r, selected: selected }
                                : r
                            )
                          )
                        }
                      >
                        <Checkbox.Content>
                          <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                        </Checkbox.Content>
                      </Checkbox>

                      <div className="flex flex-wrap items-center gap-1">
                        <Input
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
                          className="px-2 text-sm font-semibold w-32"
                        />

                        {cities.length > 1 && (
                          <TripSelect
                            value={row.targetCity}
                            onValueChange={(nextValue) =>
                              handleSingleReSearch(
                                row.rowId,
                                row.queryName,
                                nextValue
                              )
                            }
                            className="px-1.5 text-xs text-orange-800 font-semibold"
                            aria-label="切换该地点所属城市"
                          >
                            <Option value="all">全选城</Option>
                            {cities.map((c) => (
                              <Option key={c} value={c}>
                                {c}
                              </Option>
                            ))}
                          </TripSelect>
                        )}

                        <Button variant="danger-soft" isIconOnly size="sm"
                          type="button"
                          aria-label="重新搜索该词"
                          onPress={() =>
                            handleSingleReSearch(
                              row.rowId,
                              row.queryName,
                              row.targetCity
                            )
                          }
                          className="p-1.5 text-[#5f6672] hover:text-rose-600 hover:bg-rose-50 min-w-0"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </Button>
                      </div>

                      <TripSelect aria-label="地点类别"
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
                        className="px-2 text-xs"
                      >
                        {Object.entries(CATEGORY_META).map(([k, v]) => (
                          <Option key={k} value={k}>
                            {v.emoji} {v.shortLabel}
                          </Option>
                        ))}
                      </TripSelect>

                      <TripSelect aria-label="地点优先级"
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
                        className="px-2 text-xs"
                      >
                        <Option value="confirmed">⭐ 必去</Option>
                        <Option value="candidate">🤔 备选</Option>
                      </TripSelect>

                      <div className="flex-1 min-w-[80%] sm:min-w-[190px]">
                        {row.searching ? (
                          <span className="text-xs text-[#9aa1ad] inline-flex items-center gap-1">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" /> 搜索坐标中...
                          </span>
                        ) : row.options.length > 0 ? (
                          <TripSelect aria-label="匹配地点"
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
                            className="w-full px-2.5 text-xs text-emerald-900 truncate"
                          >
                            {row.options.map((opt) => (
                              <Option key={opt.id} value={opt.id}>
                                📍 {opt.city ? `[${opt.city}] ` : ''}
                                {opt.name} — {opt.address || opt.district}
                              </Option>
                            ))}
                          </TripSelect>
                        ) : row.searched ? (
                          <span className="text-xs text-amber-600 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" /> 未搜到精确点（可改名重搜或配置高德Key）
                          </span>
                        ) : null}
                      </div>

                      <Button variant="danger-soft" isIconOnly size="sm"
                        type="button"
                        onPress={() =>
                          setRows((prev) =>
                            prev.filter((r) => r.rowId !== row.rowId)
                          )
                        }
                        className="p-1 text-[#9aa1ad] hover:text-red-500 min-w-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>

                    {row.info && (
                      <p className="mt-1.5 pl-6 text-xs text-[#5f6672]">
                        {[
                          row.info.visitMinutes && `停留 ${row.info.visitMinutes} 分钟`,
                          row.info.cost != null && `¥${row.info.cost}`,
                          row.info.openingHours,
                          row.info.bookingRequired && '需预约',
                          row.info.bookingNote,
                          row.info.notes,
                        ].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && <p role="alert" className="px-5 py-2 text-xs text-rose-700">{error}</p>}
        {busy && <p role="status" className="px-5 py-2 text-xs text-accent-soft-foreground">{busy}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] bg-[#f7f8fa] border-t border-[#eceef2] shrink-0">
          {step === 'paste' ? (
            <>
              <span className="text-xs text-[#5f6672]">
                内容将交给配置的模型识别，仅勾选附件时保存截图。
              </span>
              <div className="flex gap-2.5">
                <Button variant="ghost" size="sm"
                  type="button"
                  isDisabled={Boolean(busy)} onPress={onClose}
                  className="px-4 py-2 text-sm text-[#5f6672] hover:bg-slate-200/70 min-w-0"
                >
                  取消
                </Button>
                <Button variant="primary" size="sm"
                  type="button"
                  isDisabled={Boolean(busy) || (!rawText.trim() && !images.length)}
                  onPress={handleExtract}
                  className="text-sm flex gap-1.5"
                >
                  <Sparkles className="w-4 h-4" /> 智能提取并定位
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap min-w-0 items-center gap-2 text-xs">
                <Button variant="ghost" size="sm"
                  type="button"
                  isDisabled={Boolean(busy) || batchSearching} onPress={() => { setStep('paste'); setError(''); }}
                  className="text-[#5f6672] hover:text-[#16181d] underline mr-2"
                >
                  ← 返回修改
                </Button>
                {matchedSelectedCount > 0 && <TripSelect aria-label="地点导入位置"
                  value={assignDayId}
                  onValueChange={(nextValue) => setAssignDayId(nextValue)}
                  className="max-w-full px-2.5 font-medium"
                >
                  <Option value="pool">📥 先放入「待定候选池」（推荐，看图后再排天）</Option>
                  {days.map((d) => (
                    <Option key={d.id} value={d.id}>
                      📅 直接追加到 Day {d.dayNumber} 末尾并自动连线
                    </Option>
                  ))}
                </TripSelect>}
              </div>

              <Button variant="primary" size="sm"
                type="button"
                isDisabled={!count || Boolean(busy) || batchSearching || rows.some(row => row.searching)}
                onPress={handleConfirmImport}
                className="text-sm flex gap-1.5"
              >
                <Check className="w-4 h-4" /> 确认导入 ({count})
              </Button>
            </>
          )}
        </div>
    </Modal>
  );
};
