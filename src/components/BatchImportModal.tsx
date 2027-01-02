'use client';

import { Button, Checkbox, Input, Spinner } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import type React from 'react';
import { useEffect, useState } from 'react';
import {
  Check,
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
import type { SmartImportPlace, SmartImportResult } from '../services/llmService';
import { lookupTrainSchedule, matchTrainStopPair } from '../services/trainService';
import { lookupFlightSchedule } from '../services/flightService';
import { rankPoiCandidates } from '../services/jevService';

interface BatchImportModalProps {
  /** What the assistant extracted; the user checks coordinates and picks what to keep here */
  result: SmartImportResult;
  /** Screenshots from the conversation, offered as booking vouchers */
  images: string[];
  onImportTransports?: (legs: TripTransportLeg[]) => void;
  onImportBookings?: (bookings: TripBookingItem[]) => void;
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
  jevPicked?: boolean;
}

const card = 'rounded-xl bg-surface-secondary p-3 text-sm text-ink-secondary';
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

const identity = () => ({ id: crypto.randomUUID(), createdAt: Date.now() });

export const BatchImportModal: React.FC<BatchImportModalProps> = ({
  result, images, cities, config, days, onClose, onImportPlaces, onImportBookings, onImportTransports,
}) => {
  const startDate = days[0]?.date ?? '';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [rows, setRows] = useState<CandidateRow[]>(() => result.places.map(info => ({
    rowId: crypto.randomUUID(), queryName: info.name, info,
    targetCity: cities.length === 1 ? cities[0] : info.city || 'all',
    category: info.category, priority: 'confirmed', selected: true, searching: false,
    searched: false, options: [], chosenOptionId: '',
  })));
  const [legs, setLegs] = useState<TripTransportLeg[]>(() =>
    result.transports.map(leg => ({ ...leg, ...identity(), date: leg.date ?? startDate })));
  const [bookings] = useState<TripBookingItem[]>(() => result.bookings.map(item => ({ ...item, ...identity() })));
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [attachments, setAttachments] = useState<Record<string, string[]>>({});
  const [newWord, setNewWord] = useState('');
  const [assignDayId, setAssignDayId] = useState('pool');
  const [batchSearching, setBatchSearching] = useState(false);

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

  const runBatchPoiLookup = async (targetRows: CandidateRow[]) => {
    setBatchSearching(true);
    try {
      const rankInputs: Array<{
        key: string;
        queryName: string;
        context?: string;
        targetCity?: string;
        candidates: SearchPoiResult[];
      }> = [];
      for (const row of targetRows) {
        const items = await handleSingleReSearch(row.rowId, row.queryName, row.targetCity, true);
        if (config.jevApiKeyConfigured && items.length > 1) {
          rankInputs.push({
            key: row.rowId,
            queryName: row.queryName,
            ...(row.info?.notes ? { context: row.info.notes } : {}),
            ...(row.targetCity !== 'all' ? { targetCity: row.targetCity } : {}),
            candidates: items.slice(0, 6),
          });
        }
      }
      if (rankInputs.length > 0) {
        const picks = await rankPoiCandidates(rankInputs);
        if (picks.size > 0) {
          setRows((prev) =>
            prev.map((r) => {
              const pick = picks.get(r.rowId);
              if (!pick) return r;
              const exists = r.options.some((o) => o.id === pick.candidateId);
              return {
                ...r,
                chosenOptionId: exists ? pick.candidateId : r.chosenOptionId,
                category: r.info?.category ?? pick.category ?? r.category,
                jevPicked: true,
              };
            })
          );
        }
      }
    } finally {
      setBatchSearching(false);
    }
  };

  const handleSingleReSearch = async (
    rowId: string,
    query: string,
    rowCity: string,
    skipJev = false,
  ): Promise<SearchPoiResult[]> => {
    setRows((prev) =>
      prev.map((r) => (r.rowId === rowId ? { ...r, searching: true, jevPicked: false } : r))
    );
    const res = await lookupForRow(query, rowCity).catch(() => ({ items: [] as SearchPoiResult[] }));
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
    if (!skipJev && config.jevApiKeyConfigured && res.items.length > 1) {
      const picks = await rankPoiCandidates([{
        key: rowId,
        queryName: query,
        ...(rowCity !== 'all' ? { targetCity: rowCity } : {}),
        candidates: res.items.slice(0, 6),
      }]);
      const pick = picks.get(rowId);
      if (pick) {
        setRows((prev) =>
          prev.map((r) => {
            if (r.rowId !== rowId) return r;
            const exists = r.options.some((o) => o.id === pick.candidateId);
            return {
              ...r,
              chosenOptionId: exists ? pick.candidateId : r.chosenOptionId,
              category: r.info?.category ?? pick.category ?? r.category,
              jevPicked: true,
            };
          })
        );
      }
    }
    return res.items;
  };

  const handleAddManualRow = async () => {
    const word = newWord.trim();
    if (!word) return;
    setNewWord('');
    const rowId = `row_${Date.now()}_m`;
    const defaultRowCity = cities.length === 1 ? cities[0] : 'all';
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

  // Locate every extracted place once when the review opens; the rows only exist in this modal.
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial lookup only
  useEffect(() => { void runBatchPoiLookup(rows); }, []);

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
      title="核对导入内容"
      locked={Boolean(busy)}
      onDismiss={onClose}
      className="w-full max-w-3xl max-h-[88dvh]"
    >
        <div className="flex items-center justify-between px-6 py-4 border-b border-separator shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-surface-secondary flex items-center justify-center text-ink-secondary">
              <Sparkles className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-foreground">核对导入内容</h2>
              <p className="text-xs text-muted">
                目的地范围：{cities.join(' · ')} · 地点、交通与预订
              </p>
            </div>
          </div>
          <Button variant="ghost" isIconOnly size="sm"
            type="button"
            isDisabled={Boolean(busy)} aria-label="关闭"
            onPress={onClose}
            className="p-1.5 text-muted hover:text-foreground hover:bg-surface-secondary min-w-0"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

          <div inert={Boolean(busy)} className="p-5 space-y-4 overflow-y-auto flex-1">
            {legs.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">车次 / 航班 / 交通</h3>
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
                  {leg.note && <p className="mt-1 text-xs text-muted">{leg.note}</p>}
                </div>
              ))}
            </section>}
            {bookings.length > 0 && <section className="space-y-2">
              <h3 className="text-sm font-semibold text-foreground">预订凭证</h3>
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
            <h3 className="text-sm font-semibold text-foreground">攻略地点</h3>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-secondary p-3 rounded-xl border border-hairline">
              <div className="flex items-center gap-2 text-xs text-ink-secondary">
                <span className="font-semibold">
                  共提取 {rows.length} 个地点，已匹配坐标 {matchedSelectedCount} 个
                </span>
                {batchSearching && (
                  <span className="inline-flex items-center gap-1 text-accent font-medium">
                    <Spinner aria-label="加载中" className="w-3.5 h-3.5" /> 正在跨城定位...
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
                  className="px-2.5 py-1.5 bg-[#272b34] text-white text-xs hover:bg-foreground flex items-center gap-1 min-w-0"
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
                        ? 'bg-surface border-hairline'
                        : 'bg-surface-secondary border-slate-200/60 opacity-60'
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
                            className="px-1.5 text-xs text-ink-secondary font-semibold"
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
                          className="p-1.5 text-muted hover:text-rose-600 hover:bg-rose-50 min-w-0"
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
                            {v.shortLabel}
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
                          <span className="text-xs text-subtle inline-flex items-center gap-1">
                            <Spinner aria-label="加载中" className="w-3.5 h-3.5" /> 搜索坐标中...
                          </span>
                        ) : row.options.length > 0 ? (
                          <div className="space-y-0.5">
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
                                          jevPicked: false,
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
                            {row.jevPicked && (
                              <p className="text-[11px] text-accent flex items-center gap-1 pl-1">
                                <Sparkles className="w-3 h-3" /> Jev 已优选匹配地点
                              </p>
                            )}
                          </div>
                        ) : row.searched ? (
                          <span className="text-xs text-amber-600 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" /> 未搜到精确点（可换个名称重搜，或在地图上点选）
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
                        className="p-1 text-subtle hover:text-red-500 min-w-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>

                    {row.info && (
                      <p className="mt-1.5 pl-6 text-xs text-muted">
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

        {error && <p role="alert" className="px-5 py-2 text-xs text-danger-soft-foreground">{error}</p>}
        {busy && <p role="status" className="px-5 py-2 text-xs text-accent-soft-foreground">{busy}</p>}
        <Modal.Footer className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap min-w-0 items-center gap-2 text-xs">
                <Button variant="ghost" size="sm"
                  type="button"
                  isDisabled={Boolean(busy)} onPress={onClose}
                  className="text-muted hover:text-foreground mr-2"
                >
                  取消
                </Button>
                {matchedSelectedCount > 0 && <TripSelect aria-label="地点导入位置"
                  value={assignDayId}
                  onValueChange={(nextValue) => setAssignDayId(nextValue)}
                  className="max-w-full px-2.5 font-medium"
                >
                  <Option value="pool">先放入「待定候选池」（推荐，看图后再排天）</Option>
                  {days.map((d) => (
                    <Option key={d.id} value={d.id}>
                      直接追加到 Day {d.dayNumber} 末尾并自动连线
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
        </Modal.Footer>
    </Modal>
  );
};
