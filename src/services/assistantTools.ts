import { z } from 'zod';
import { CATEGORY_META } from '../constants/ui.ts';
import type { AmapConfig, DayStop, PlaceItem, SearchPoiResult, TransportMode, TripDay, TripPlan } from '../types/trip.ts';
import { getStopMinutes } from '../types/trip.ts';
import { checklistAdditions } from '../utils/checklist.ts';
import {
  bookingCategorySchema, bookingStatusSchema, placeCategorySchema, transportKindSchema,
} from '../types/tripSchema.ts';
import { calcStraightDistanceMeters, getTripCities } from '../utils/geo.ts';
import { type PlanningDay, planningDay, protectedStopIds, reorderRemaining } from '../utils/planning.ts';
import {
  buildDayContext, type ChecklistSuggestion, checklistResponse, cleanSmartImport, type DayPlanResult, formatSlot, normalizeDayPlan,
  type PlanItem, type SmartImportResult,
} from './llmService.ts';
import { searchPoisAcrossCities } from './mapService.ts';
import { rankPoiCandidates } from './jevService.ts';

export const DEFAULT_REPLAN_NOTE = '根据当前时间、天气和已到站点调整剩余行程。';

// Tool parameters (what the model fills in)

const SECTIONS = ['plan', 'transports', 'bookings', 'lists', 'costs', 'map', 'pool', 'hotels'] as const;
export type AssistantSection = (typeof SECTIONS)[number];

const dayNumber = z.number().int().min(1).max(60).describe('Day 序号，从 1 开始');

export const navigateArgs = z.object({
  section: z.enum(SECTIONS).describe('plan=行程排程, transports=交通, bookings=预订, lists=清单, costs=费用, map=地图(移动端), pool=候选池(移动端), hotels=住宿(移动端)'),
  dayNumber: dayNumber.nullish(),
});
export type NavigateArgs = z.infer<typeof navigateArgs>;

export const dayContextArgs = z.object({
  dayNumber,
  replan: z.boolean().nullish().describe('Plan B 调整剩余行程时为 true'),
});
export type DayContextArgs = z.infer<typeof dayContextArgs>;

export const askUserArgs = z.object({
  questions: z.array(z.object({
    id: z.string().max(40),
    question: z.string().max(200),
    options: z.array(z.string().max(60)).max(6).nullish(),
    multiple: z.boolean().nullish().describe('可多选'),
    allowCustom: z.boolean().nullish(),
  })).min(1).max(6),
});
export type AskUserArgs = z.infer<typeof askUserArgs>;

const timelineItem = z.object({
  kind: z.enum(['existing', 'pool', 'hotel', 'search']),
  ref: z.string().nullish().describe('existing 站点的 stopId'),
  placeId: z.string().nullish().describe('pool/hotel 的 placeId'),
  searchKeyword: z.string().nullish().describe('search 的检索词，如「开元寺 附近 闽南小吃」'),
  name: z.string().nullish(),
  category: placeCategorySchema.nullish(),
  startTime: z.string().nullish().describe('HH:mm'),
  endTime: z.string().nullish().describe('HH:mm'),
  stayMinutes: z.number().nullish(),
  memo: z.string().nullish().describe('给这一站的提示，≤40 字'),
  reason: z.string().nullish().describe('新增或调整的理由'),
  modeToNext: z.enum(['taxi', 'transit', 'walk', 'train', 'flight']).nullish(),
  noteToNext: z.string().nullish(),
});

export const dayPlanArgs = z.object({
  dayNumber,
  replan: z.boolean().nullish().describe('Plan B：只重排未到达且未锁定的站点'),
  replanNote: z.string().max(300).nullish(),
  summary: z.string().nullish(),
  assumptions: z.array(z.string()).nullish(),
  warnings: z.array(z.string()).nullish(),
  timeline: z.array(timelineItem).max(40),
  removed: z.array(z.object({ ref: z.string(), reason: z.string().nullish() })).nullish(),
  dayNote: z.string().nullish(),
});
export type DayPlanArgs = z.infer<typeof dayPlanArgs>;

export const DAY_PLAN_RULES = `为某一天生成行程补全或 Plan B 预览，用户在卡片里勾选后才会写入。调用前先用 get_day_context 读取当天上下文（stops、segments、candidatePool、constraints）。
规则：
1. 常规规划不能改已有站点的相对顺序；replan=true 时已到达（arrived）站点锁定，只重排未到达且未锁定的站点，结合天气优先用 alternativeIds 中的当日备选（kind=pool），按要求可精简次要站点。
2. protectedStop 为 true 的站点保留原顺序、时间、停留和备注，不得移除；最后一个 arrived 站点之前不加站。timeSlotLocked 为 true 的站点 startTime/endTime 填 null，其余站点围绕它安排。
3. 其余站点给出 startTime/endTime（HH:mm）与合理的 stayMinutes，结合景点类型与节奏偏好。
4. modeLocked 为 false 的相邻段在 modeToNext 选择 taxi/transit/walk/train/flight，依据距离、durationMinutesByMode 和交通偏好；noteToNext 只写有把握的短说明（≤20 字），不要编造线路号、车次、航班号。
5. 时间可行：下一站 startTime ≥ 上一站 endTime + 交通耗时，并留 5-10 分钟缓冲；整天落在每天开始/结束时间内，航班与火车约束优先。
6. 根据 weekday、openingHours、bookingNote 避开闭馆或营业冲突，不确定写入 warnings，不要编造营业时间和票价；满足硬约束后优先安排 votesCount 更高的地点。
7. 午餐、晚餐时段附近没有餐饮站点时可建议新增一站。
8. 新增站点只有三种来源，不要编造店名或坐标：kind=pool 用 candidatePool 的 placeId；kind=hotel 用 startHotel/endHotel 的 placeId；kind=search 只给 searchKeyword 与 category。新增项必须写 reason。
9. 只有 Plan B 精简或替换、明显来不及、冲突或重复时才放进 removed，并写 reason。
10. 用到的默认假设写进 assumptions。timeline 按建议的先后顺序列出，每个已有站点要么在 timeline（kind=existing，ref=stopId），要么在 removed。`;

export const importArgs = z.object({
  places: z.array(z.object({
    name: z.string(), city: z.string().nullish(),
    category: placeCategorySchema.nullish(),
    visitMinutes: z.number().nullish(), cost: z.number().nullish().describe('人民币'),
    bookingRequired: z.boolean().nullish(), bookingNote: z.string().nullish(),
    openingHours: z.string().nullish(), notes: z.string().nullish(),
  })).max(100).nullish(),
  transports: z.array(z.object({
    kind: transportKindSchema.nullish(),
    code: z.string().nullish().describe('车次或航班号'), title: z.string().nullish(), carrier: z.string().nullish(),
    date: z.string().nullish().describe('YYYY-MM-DD'), depTime: z.string().nullish(), arrTime: z.string().nullish(),
    depLocation: z.string().nullish(), arrLocation: z.string().nullish(), seatInfo: z.string().nullish(),
    cost: z.number().nullish(), note: z.string().nullish(),
  })).max(50).nullish(),
  bookings: z.array(z.object({
    title: z.string(),
    category: bookingCategorySchema.nullish(),
    status: bookingStatusSchema.nullish(),
    date: z.string().nullish(), time: z.string().nullish(), endDate: z.string().nullish(),
    confirmationNo: z.string().nullish(), provider: z.string().nullish(), cost: z.number().nullish(), note: z.string().nullish(),
  })).max(50).nullish(),
});

export const checklistArgs = z.object({
  summary: z.string().nullish().describe('两地气候差异与时令要点，≤150 字'),
  groups: z.array(z.object({
    title: z.string(), icon: z.string().nullish().describe('一个 emoji'), items: z.array(z.string()).min(1).max(30),
  })).min(1).max(10),
});

// Day plan proposal

export interface ResolvedSearch {
  options: SearchPoiResult[];
  choice: number;
}

export interface DayPlanProposal {
  dayId: string;
  dayNumber: number;
  replanNote?: string;
  /** Ordered stop IDs used for the preview's order check; not a full day version. */
  stopsKey: string;
  plan: DayPlanResult;
  resolved: Record<string, ResolvedSearch>;
}

/** Confirmed day-plan changes to apply to the trip workspace. */
export interface DayApplyPayload {
  dayId: string;
  stops: DayStop[];
  newPlaces: PlaceItem[];
  segmentHints: Record<string, { mode: TransportMode; note: string }>;
  dayNote?: string;
}

export const stopsKey = (day: TripDay) => day.stops.map(s => s.id).join('|');

export function findDay(trip: TripPlan, n: number): TripDay {
  const day = trip.days.find(d => d.dayNumber === n);
  if (!day) throw new Error(`行程里没有 Day ${n}`);
  return day;
}

export function dayContextFor(trip: TripPlan, day: TripDay, replanNote?: string) {
  return buildDayContext(trip, planningDay(day, trip.stopArrivals), new Set(), replanNote);
}

/** Coordinates of a plan item: an existing stop, a pool/hotel place, or the chosen POI of a search item */
export function planItemPoint(
  trip: TripPlan, day: TripDay, item: PlanItem, resolved: Record<string, ResolvedSearch>
): { lng: number; lat: number } | null {
  const placeId = item.kind === 'existing' ? day.stops.find(s => s.id === item.stopId)?.placeId : item.placeId;
  if (item.kind !== 'search') {
    const place = placeId ? trip.places.find(p => p.id === placeId) : undefined;
    return place ? { lng: place.lng, lat: place.lat } : null;
  }
  const r = resolved[item.key];
  return r?.options[r.choice] ?? null;
}

export async function proposeDayPlan(trip: TripPlan, config: AmapConfig, args: DayPlanArgs): Promise<DayPlanProposal> {
  const day = findDay(trip, args.dayNumber);
  const replanNote = args.replan ? args.replanNote?.trim() || DEFAULT_REPLAN_NOTE : undefined;
  const projected = planningDay(day, trip.stopArrivals);
  const ctx = buildDayContext(trip, projected, new Set(), replanNote);
  const plan = normalizeDayPlan(args as unknown as Record<string, unknown>, projected, ctx);
  const resolved: Record<string, ResolvedSearch> = {};
  const cities = getTripCities(trip);
  await Promise.all(plan.items.map(async (it, idx) => {
    if (it.kind !== 'search') return;
    const neighbour = plan.items[idx - 1] || plan.items[idx + 1];
    const anchor = neighbour ? planItemPoint(trip, day, neighbour, resolved) : null;
    const res = await searchPoisAcrossCities(it.searchKeyword || it.name || '', cities, config, false)
      .catch(() => ({ items: [] as SearchPoiResult[] }));
    const options = anchor ? [...res.items].sort((a, b) =>
      calcStraightDistanceMeters(a.lng, a.lat, anchor.lng, anchor.lat) -
      calcStraightDistanceMeters(b.lng, b.lat, anchor.lng, anchor.lat)) : res.items;
    resolved[it.key] = { options: options.slice(0, 5), choice: 0 };
  }));
  if (config.jevApiKeyConfigured) {
    const rankItems = plan.items.flatMap((it, idx) => {
      if (it.kind !== 'search') return [];
      const r = resolved[it.key];
      if (!r || r.options.length < 2) return [];
      const neighbour = plan.items[idx - 1] || plan.items[idx + 1];
      const anchor = neighbour ? planItemPoint(trip, day, neighbour, resolved) : null;
      return [{
        key: it.key,
        queryName: it.searchKeyword || it.name || '',
        ...(it.memo ? { context: it.memo } : {}),
        ...(cities.length === 1 ? { targetCity: cities[0] } : {}),
        candidates: r.options.map(opt => ({
          ...opt,
          ...(anchor ? { distanceMeters: calcStraightDistanceMeters(opt.lng, opt.lat, anchor.lng, anchor.lat) } : {}),
        })),
      }];
    });
    if (rankItems.length > 0) {
      const picks = await rankPoiCandidates(rankItems);
      for (const [key, pick] of picks) {
        const entry = resolved[key];
        if (!entry) continue;
        const pickedIdx = entry.options.findIndex(o => o.id === pick.candidateId);
        if (pickedIdx >= 0) entry.choice = pickedIdx;
      }
    }
  }
  return { dayId: day.id, dayNumber: day.dayNumber, replanNote, stopsKey: stopsKey(day), plan, resolved };
}

export function describeDayPlan({ dayNumber, plan, resolved }: DayPlanProposal): string {
  const additions = plan.items.filter(i => i.kind !== 'existing').length;
  const unmatched = plan.items.filter(i => i.kind === 'search' && !resolved[i.key]?.options.length)
    .map(i => i.searchKeyword);
  return [
    `已向用户展示 Day ${dayNumber} 的预览：${plan.items.length} 个站点，其中新增 ${additions} 个，建议移除 ${plan.removed.length} 个。`,
    '用户需在卡片中勾选并点击应用才会写入行程，不要声称已修改。',
    unmatched.length ? `这些检索词没有搜到地点：${unmatched.join('、')}，可换个说法重新生成。` : '',
    plan.warnings.length ? `校验提示：${plan.warnings.join('；')}` : '',
  ].filter(Boolean).join('\n');
}

/** Pre-check the changes worth applying; removals are destructive and stay opt-in */
export function initPlanSelection(
  trip: TripPlan, day: TripDay, { plan, resolved }: Pick<DayPlanProposal, 'plan' | 'resolved'>
): Record<string, boolean> {
  const placeById = new Map(trip.places.map(p => [p.id, p]));
  const s: Record<string, boolean> = {};
  const order = plan.items.filter(it => it.kind === 'existing').map(it => it.key);
  const retained = day.stops.filter(stop => order.includes(stop.id));
  if (order.some((id, i) => retained[i]?.id !== id)) s.order = true;
  plan.items.forEach((it, i) => {
    if (it.kind === 'existing' && it.stopId) {
      const st = day.stops.find(x => x.id === it.stopId);
      if (!st) return;
      const locked = Boolean(st.timeSlot?.trim()) && !st.aiPlanned;
      const hasChange = (!locked && Boolean(it.startTime)) ||
        (it.stayMinutes !== null && it.stayMinutes !== getStopMinutes(st, placeById.get(st.placeId))) ||
        Boolean(it.memo);
      if (hasChange) s[`stop:${it.stopId}`] = true;
    } else {
      s[`add:${it.key}`] = it.kind !== 'search' || (resolved[it.key]?.options.length ?? 0) > 0;
    }
    const next = plan.items[i + 1];
    if (next && it.modeToNext && it.llmNextKey === next.key) {
      let changed = true;
      if (it.kind === 'existing' && next.kind === 'existing') {
        const seg = day.segments[`${it.stopId}__${next.stopId}`];
        if (seg?.modeUserSet) return;
        changed = seg ? seg.mode !== it.modeToNext || Boolean(it.noteToNext) : true;
      }
      if (changed) s[`seg:${it.key}`] = true;
    }
  });
  for (const r of plan.removed) s[`rm:${r.stopId}`] = false;
  if (plan.dayNote && !day.dayNote.trim()) s.daynote = true;
  return s;
}

const newId = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

export function buildDayApplyPayload(
  trip: TripPlan, day: TripDay, { plan, resolved }: Pick<DayPlanProposal, 'plan' | 'resolved'>,
  s: Record<string, boolean>, choices: Record<string, number>
): DayApplyPayload | null {
  if (!Object.values(s).some(Boolean)) return null;
  const projected: PlanningDay = planningDay(day, trip.stopArrivals);
  const fixed = protectedStopIds(projected);
  const removedChecked = new Set(plan.removed.filter(r => !fixed.has(r.stopId) && s[`rm:${r.stopId}`]).map(r => r.stopId));
  const itemByStop = new Map(plan.items.filter(i => i.kind === 'existing').map(i => [i.key, i]));

  // Where each addition goes: after the nearest preceding existing item in the plan
  const addsAfter = new Map<string, PlanItem[]>();
  let last = 'START';
  for (const it of plan.items) {
    if (it.kind === 'existing' && it.stopId) last = it.stopId;
    else if (s[`add:${it.key}`]) addsAfter.set(last, [...(addsAfter.get(last) ?? []), it]);
  }

  const newPlaces: PlaceItem[] = [];
  const seq: Array<{ key: string; item?: PlanItem; stop: DayStop }> = [];
  const makeAdd = (it: PlanItem): DayStop | null => {
    let placeId = it.placeId || '';
    if (it.kind === 'search') {
      const r = resolved[it.key];
      const poi = r?.options[choices[it.key] ?? r.choice];
      if (!poi) return null;
      const cat = poi.category || it.category || 'food';
      const place: PlaceItem = {
        id: newId('p'), name: poi.name, category: cat, priority: 'confirmed', lng: poi.lng, lat: poi.lat,
        address: poi.address || poi.district, district: poi.district,
        visitMinutes: it.stayMinutes ?? CATEGORY_META[cat].defaultMinutes, cost: poi.cost || 0,
        bookingRequired: false, bookingNote: '', openingHours: '',
        notes: it.reason ? `AI 建议：${it.reason}` : '', sourceUrl: '', images: [], createdAt: Date.now(),
      };
      newPlaces.push(place);
      placeId = place.id;
    }
    if (!placeId) return null;
    return {
      id: newId('st'), placeId, timeSlot: formatSlot(it.startTime, it.endTime),
      stayMinutes: it.stayMinutes ?? undefined, stopMemo: it.memo || it.reason || '', aiPlanned: true,
    };
  };
  const pushAdds = (anchor: string) => {
    for (const it of addsAfter.get(anchor) || []) {
      const stop = makeAdd(it);
      if (stop) seq.push({ key: it.key, item: it, stop });
    }
  };

  pushAdds('START');
  const ordered = s.order ? reorderRemaining(projected, [...itemByStop.keys()]) : day.stops;
  for (const orig of ordered) {
    if (!removedChecked.has(orig.id)) {
      const it = itemByStop.get(orig.id);
      let stop = orig;
      if (it && !fixed.has(orig.id) && s[`stop:${orig.id}`]) {
        const locked = Boolean(orig.timeSlot?.trim()) && !orig.aiPlanned;
        stop = {
          ...orig,
          ...(locked ? {} : { timeSlot: it.startTime ? formatSlot(it.startTime, it.endTime) : orig.timeSlot, aiPlanned: true }),
          stayMinutes: it.stayMinutes ?? orig.stayMinutes,
          stopMemo: it.memo || orig.stopMemo,
        };
      }
      seq.push({ key: orig.id, item: it, stop });
    }
    pushAdds(orig.id);
  }

  // Transport hints only where the model's own neighbour is still the neighbour
  const hints: DayApplyPayload['segmentHints'] = {};
  for (let i = 0; i < seq.length - 1; i++) {
    const cur = seq[i];
    const nxt = seq[i + 1];
    const it = cur.item;
    if (!it?.modeToNext || it.llmNextKey !== nxt.key || !s[`seg:${it.key}`]) continue;
    if (day.segments[`${cur.stop.id}__${nxt.stop.id}`]?.modeUserSet) continue;
    hints[`${cur.stop.id}__${nxt.stop.id}`] = { mode: it.modeToNext, note: it.noteToNext };
  }

  return {
    dayId: day.id,
    stops: seq.map(x => x.stop),
    newPlaces,
    segmentHints: hints,
    dayNote: s.daynote && plan.dayNote ? plan.dayNote : undefined,
  };
}

// Import and checklist proposals

export function proposeImport(args: unknown): SmartImportResult {
  const result = cleanSmartImport(args as Record<string, unknown>);
  if (!result.places.length && !result.transports.length && !result.bookings.length) {
    throw new Error('没有可导入的地点、交通或预订');
  }
  return result;
}

export interface ChecklistProposal {
  summary?: string;
  groups: ChecklistSuggestion[];
}

export function proposeChecklist(trip: TripPlan, args: unknown): ChecklistProposal & { newItems: number } {
  const parsed = checklistResponse.safeParse(args);
  if (!parsed.success) throw new Error('清单格式有误，请重新生成');
  const additions = checklistAdditions(trip.checklists ?? [], parsed.data.groups);
  return { ...parsed.data, newItems: additions.reduce((n, g) => n + g.items.length, 0) };
}
