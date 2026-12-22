import { Button, Checkbox, Input } from '@heroui/react';
import { Option, TripSelect } from '@/components/ui/Select';
import { Modal } from '@/components/ui/Modal';
import { WeatherBadge } from './WeatherBadge';
import { type DayPlannerReplanContext, planBPresets, planningDay, protectedStopIds, reorderRemaining } from '../utils/planning';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  KeyRound,
  Lightbulb,
  Loader2,
  Lock,
  Maximize2,
  MessageCircle,
  MessageCircleQuestion,
  Minimize2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AmapConfig,
  DayStop,
  PlaceItem,
  PlanPrefs,
  SearchPoiResult,
  TransportMode,
  TripDay,
  TripPlan,
} from '../types/trip';
import { DEFAULT_PLAN_PREFS, getStopMinutes } from '../types/trip';
import { CATEGORY_META, TRANSPORT_META } from '../constants/ui';
import { CategoryIcon, TransportIcon } from '@/components/icons/TripIcons';
import {
  calcStraightDistanceMeters,
  estimateFallbackSegment,
  formatDuration,
  getTripCities,
} from '../utils/geo';
import { searchPoisAcrossCities } from '../services/mapService';
import {
  cleanHHmm,
  type DayPlanResult,
  formatSlot,
  generatePlanningQuestions,
  hhmmToMinutes,
  isLlmConfigured,
  type PlanAnswer,
  type PlanChatTurn,
  type PlanItem,
  type PlanQuestion,
  planOneDay,
  refineDayPlan,
} from '../services/llmService';
import { PlanPrefsForm } from './PlanPrefsForm';

/** What the App needs in order to write one day's accepted plan into the trip */
export interface DayApplyPayload {
  dayId: string;
  stops: DayStop[];
  newPlaces: PlaceItem[];
  segmentHints: Record<string, { mode: TransportMode; note: string }>;
  dayNote?: string;
}

interface DayPlannerModalProps {
  isOpen: boolean;
  minimized?: boolean;
  trip: TripPlan;
  config: AmapConfig;
  replanContext?: DayPlannerReplanContext | null;
  initialDayId: string;
  onClose: () => void;
  onMinimizedChange?: (minimized: boolean) => void;
  onOpenLlmSettings: () => void;
  onSaveDefaultPrefs: (prefs: PlanPrefs) => Promise<void>;
  onApply: (payloads: DayApplyPayload[]) => Promise<void>;
}

type Stage = 'setup' | 'asking' | 'questions' | 'planning' | 'preview';

interface Resolved {
  options: SearchPoiResult[];
  choice: number;
  loading: boolean;
}

interface DayRun {
  status: 'pending' | 'running' | 'done' | 'error';
  plan?: DayPlanResult;
  error?: string;
  resolved: Record<string, Resolved>;
}

const firstTimeIn = (s?: string): string | null => {
  const m = (s || '').match(/([01]?\d|2[0-3]):([0-5]\d)/);
  return m ? cleanHHmm(`${m[1]}:${m[2]}`) : null;
};

export const DayPlannerModal: React.FC<DayPlannerModalProps> = ({
  isOpen,
  minimized = false,
  trip,
  config,
  replanContext,
  initialDayId,
  onClose,
  onMinimizedChange,
  onOpenLlmSettings,
  onSaveDefaultPrefs,
  onApply,
}) => {
  const [stage, setStage] = useState<Stage>('setup');
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [prefs, setPrefs] = useState<PlanPrefs>(config.planPrefs || DEFAULT_PLAN_PREFS);
  const [prefsSaved, setPrefsSaved] = useState(false);
  const [questions, setQuestions] = useState<PlanQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<Record<string, DayRun>>({});
  const [previewDay, setPreviewDay] = useState('');
  const [sel, setSel] = useState<Record<string, Record<string, boolean>>>({});
  const [chats, setChats] = useState<Record<string, PlanChatTurn[]>>({});
  const [followUps, setFollowUps] = useState<Record<string, string[]>>({});
  const [chatInput, setChatInput] = useState('');
  const [refining, setRefining] = useState(false);
  const [refineError, setRefineError] = useState('');
  const [fatal, setFatal] = useState('');
  const [applying, setApplying] = useState(false);
  const opened = useRef<DayPlannerReplanContext | null | undefined>(undefined);
  const replanNote = replanContext?.preset ? planBPresets[replanContext.preset].note
    : replanContext ? '根据当前时间、天气和已到站点调整剩余行程。' : undefined;

  const placeById = useMemo(
    () => new Map(trip.places.map((p) => [p.id, p])),
    [trip.places]
  );
  const tripCities = useMemo(() => getTripCities(trip), [trip]);
  const configured = isLlmConfigured(config);

  useEffect(() => {
    if (!isOpen) {
      opened.current = undefined;
      return;
    }
    if (opened.current === (replanContext ?? null)) return;
    opened.current = replanContext ?? null;
    const dayId = replanContext?.dayId ?? initialDayId;
    setStage('setup');
    setSelectedDays(
      trip.days.some((d) => d.id === dayId)
        ? [dayId]
        : trip.days[0]
        ? [trip.days[0].id]
        : []
    );
    const defaults = config.planPrefs || DEFAULT_PLAN_PREFS;
    const start = replanContext?.startTime;
    setPrefs(start && start > defaults.dayStart && start < defaults.dayEnd
      ? { ...defaults, dayStart: start } : defaults);
    setPrefsSaved(false);
    setQuestions([]);
    setAnswers({});
    setRuns({});
    setSel({});
    setChats({});
    setFollowUps({});
    setChatInput('');
    setRefining(false);
    setRefineError('');
    setFatal('');
    setApplying(false);
  }, [isOpen, initialDayId, replanContext, config.planPrefs, trip.days]);

  if (!isOpen) return null;

  const orderedSelected = trip.days.filter((d) => selectedDays.includes(d.id));

  /* ------------------------------ step 1 -> 2 ------------------------------ */

  const startFlow = async () => {
    setFatal('');
    if (replanContext) return runPlanning([]);
    setStage('asking');
    try {
      const qs = await generatePlanningQuestions({
        trip,
        days: orderedSelected.map(day => planningDay(day, trip.stopArrivals)),
        prefs,
      });
      setQuestions(qs);
      if (qs.length === 0) {
        await runPlanning([]);
      } else {
        setStage('questions');
      }
    } catch (e) {
      setFatal(e instanceof Error ? e.message : '提问阶段失败');
      setStage('setup');
    }
  };

  /* ------------------------------ step 3: plan ----------------------------- */

  const resolveSearchItems = async (
    dayId: string,
    plan: DayPlanResult
  ): Promise<Record<string, Resolved>> => {
    const resolved: Record<string, Resolved> = {};
    const searchItems = plan.items.filter((i) => i.kind === 'search');
    await Promise.all(
      searchItems.map(async (it, _n) => {
        const idx = plan.items.indexOf(it);
        const anchorItem = plan.items[idx - 1] || plan.items[idx + 1];
        const anchorPlace = anchorItem ? placeOfItem(anchorItem, dayId, plan, resolved) : null;
        try {
          const res = await searchPoisAcrossCities(
            it.searchKeyword || it.name || '',
            tripCities,
            config,
            false
          );
          let opts = res.items;
          if (anchorPlace) {
            opts = [...opts].sort(
              (a, b) =>
                calcStraightDistanceMeters(a.lng, a.lat, anchorPlace.lng, anchorPlace.lat) -
                calcStraightDistanceMeters(b.lng, b.lat, anchorPlace.lng, anchorPlace.lat)
            );
          }
          resolved[it.key] = { options: opts.slice(0, 5), choice: 0, loading: false };
        } catch {
          resolved[it.key] = { options: [], choice: 0, loading: false };
        }
      })
    );
    return resolved;
  };

  const runOneDay = async (
    day: TripDay,
    answerList: PlanAnswer[],
    exclude: Set<string>
  ): Promise<DayRun> => {
    try {
      const plan = await planOneDay({
        trip,
        day: planningDay(day, trip.stopArrivals),
        weather: replanContext?.weather,
        replanNote,
        prefs,
        answers: answerList,
        excludePlaceIds: exclude,
      });
      plan.items.forEach((i) => {
        if (i.placeId) exclude.add(i.placeId);
      });
      const resolved = await resolveSearchItems(day.id, plan);
      return { status: 'done', plan, resolved };
    } catch (e) {
      return {
        status: 'error',
        error: e instanceof Error ? e.message : '规划失败',
        resolved: {},
      };
    }
  };

  const runPlanning = async (answerList: PlanAnswer[]) => {
    setStage('planning');
    const exclude = new Set<string>();
    const initial: Record<string, DayRun> = {};
    orderedSelected.forEach((d) => {
      initial[d.id] = { status: 'pending', resolved: {} };
    });
    setRuns(initial);

    const finalRuns: Record<string, DayRun> = { ...initial };
    for (const d of orderedSelected) {
      finalRuns[d.id] = { status: 'running', resolved: {} };
      setRuns({ ...finalRuns });
      finalRuns[d.id] = await runOneDay(d, answerList, exclude);
      setRuns({ ...finalRuns });
    }

    const nextSel: Record<string, Record<string, boolean>> = {};
    orderedSelected.forEach((d) => {
      const r = finalRuns[d.id];
      if (r.plan) nextSel[d.id] = initSelection(d, r.plan, r.resolved);
    });
    setSel(nextSel);
    setChats({});
    setFollowUps({});
    setRefineError('');
    const firstDone = orderedSelected.find((d) => finalRuns[d.id].status === 'done');
    setPreviewDay(firstDone?.id || orderedSelected[0]?.id || '');
    setStage('preview');
  };

  const retryDay = async (day: TripDay) => {
    const answerList = collectAnswers();
    const exclude = new Set<string>();
    Object.entries(runs).forEach(([id, r]) => {
      if (id !== day.id) r.plan?.items.forEach((i) => { if (i.placeId) exclude.add(i.placeId); });
    });
    setRuns((p) => ({ ...p, [day.id]: { status: 'running', resolved: {} } }));
    const r = await runOneDay(day, answerList, exclude);
    setRuns((p) => ({ ...p, [day.id]: r }));
    const plan = r.plan;
    if (plan) {
      setSel((p) => ({ ...p, [day.id]: initSelection(day, plan, r.resolved) }));
    }
  };

  const collectAnswers = (): PlanAnswer[] =>
    questions.map((q) => ({ question: q.question, answer: (answers[q.id] || '').trim() }));

  const handleSendFollowUp = async (customText?: string) => {
    const msg = (customText ?? chatInput).trim();
    const day = trip.days.find((d) => d.id === previewDay);
    const curRun = day ? runs[day.id] : undefined;
    if (!msg || !day || !curRun?.plan || refining) return;

    const history = chats[day.id] || [];
    const exclude = new Set<string>();
    Object.entries(runs).forEach(([id, r]) => {
      if (id !== day.id) r.plan?.items.forEach((i) => { if (i.placeId) exclude.add(i.placeId); });
    });

    setRefining(true);
    setRefineError('');
    if (!customText) setChatInput('');

    const turnId = crypto.randomUUID();
    setChats((p) => ({
      ...p,
      [day.id]: [...(p[day.id] || []), { id: turnId, role: 'user', text: msg }],
    }));

    try {
      const outcome = await refineDayPlan({
        trip,
        day: planningDay(day, trip.stopArrivals),
        weather: replanContext?.weather,
        replanNote,
        prefs,
        answers: collectAnswers(),
        currentPlan: curRun.plan,
        history,
        userMessage: msg,
        excludePlaceIds: exclude,
      });

      const plan = outcome.plan;
      if (outcome.didUpdatePlan && plan) {
        const nextResolved = await resolveSearchItems(day.id, plan);
        setRuns((p) => ({
          ...p,
          [day.id]: { status: 'done', plan, resolved: nextResolved },
        }));
        setSel((p) => ({
          ...p,
          [day.id]: initSelection(day, plan, nextResolved),
        }));
      }

      setChats((p) => ({
        ...p,
        [day.id]: [
          ...(p[day.id] || []),
          {
            id: `${turnId}:reply`,
            role: 'assistant',
            text: outcome.reply,
            updatedPlan: outcome.didUpdatePlan,
          },
        ],
      }));
      if (outcome.followUpSuggestions.length > 0) {
        setFollowUps((p) => ({ ...p, [day.id]: outcome.followUpSuggestions }));
      }
    } catch (e) {
      setRefineError(e instanceof Error ? e.message : '追问请求失败，请重试');
    } finally {
      setRefining(false);
    }
  };

  /* --------------------------- selection + resolve -------------------------- */

  function placeOfItem(
    item: PlanItem,
    dayId: string,
    plan: DayPlanResult,
    resolvedMap: Record<string, Resolved>
  ): { lng: number; lat: number; name: string } | null {
    void plan;
    if (item.kind === 'existing') {
      const day = trip.days.find((d) => d.id === dayId);
      const st = day?.stops.find((s) => s.id === item.stopId);
      const p = st ? placeById.get(st.placeId) : undefined;
      return p ? { lng: p.lng, lat: p.lat, name: p.name } : null;
    }
    if (item.kind === 'pool' || item.kind === 'hotel') {
      const p = item.placeId ? placeById.get(item.placeId) : undefined;
      return p ? { lng: p.lng, lat: p.lat, name: p.name } : null;
    }
    const r = resolvedMap[item.key];
    const poi = r?.options[r.choice];
    return poi ? { lng: poi.lng, lat: poi.lat, name: poi.name } : null;
  }

  function initSelection(
    day: TripDay,
    plan: DayPlanResult,
    resolvedMap: Record<string, Resolved>
  ): Record<string, boolean> {
    const s: Record<string, boolean> = {};
    const order = plan.items.filter(it => it.kind === 'existing').map(it => it.key);
    const retained = day.stops.filter(stop => order.includes(stop.id));
    if (order.some((id, i) => retained[i]?.id !== id)) s.order = true;
    plan.items.forEach((it, i) => {
      if (it.kind === 'existing' && it.stopId) {
        const st = day.stops.find((x) => x.id === it.stopId);
        if (!st) return;
        const locked = Boolean(st.timeSlot?.trim()) && !st.aiPlanned;
        const hasChange =
          (!locked && Boolean(it.startTime)) ||
          (it.stayMinutes !== null && it.stayMinutes !== getStopMinutes(st, placeById.get(st.placeId))) ||
          Boolean(it.memo);
        if (hasChange) s[`stop:${it.stopId}`] = true;
      } else {
        const ok = it.kind !== 'search' || (resolvedMap[it.key]?.options.length ?? 0) > 0;
        s[`add:${it.key}`] = ok;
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
    plan.removed.forEach((r) => {
      s[`rm:${r.stopId}`] = false; // destructive: opt-in
    });
    if (plan.dayNote && !day.dayNote.trim()) s.daynote = true;
    return s;
  }

  const toggle = (dayId: string, key: string, v?: boolean) =>
    setSel((p) => ({
      ...p,
      [dayId]: { ...p[dayId], [key]: v ?? !p[dayId]?.[key] },
    }));

  const bulk = (dayId: string, value: boolean) =>
    setSel((p) => ({
      ...p,
      [dayId]: Object.fromEntries(
        Object.keys(p[dayId] || {}).map((k) => [k, k.startsWith('rm:') ? false : value])
      ),
    }));

  const setChoice = (dayId: string, key: string, choice: number) => {
    setRuns((p) => {
      const r = p[dayId];
      if (!r) return p;
      return {
        ...p,
        [dayId]: {
          ...r,
          resolved: { ...r.resolved, [key]: { ...r.resolved[key], choice } },
        },
      };
    });
  };

  /* --------------------------------- apply --------------------------------- */

  const buildPayload = (day: TripDay): DayApplyPayload | null => {
    const run = runs[day.id];
    const plan = run?.plan;
    if (!plan) return null;
    const s = sel[day.id] || {};
    if (!Object.values(s).some(Boolean)) return null;
    const projected = planningDay(day, trip.stopArrivals);
    const fixed = protectedStopIds(projected);
    const removedChecked = new Set(plan.removed.filter(r => !fixed.has(r.stopId) && s[`rm:${r.stopId}`]).map(r => r.stopId));
    const itemByStop = new Map(
      plan.items.filter(i => i.kind === 'existing').map(i => [i.key, i])
    );

    // Where each addition goes: after the nearest preceding existing item in the plan
    const addsAfter = new Map<string, PlanItem[]>();
    let last = 'START';
    plan.items.forEach((it) => {
      if (it.kind === 'existing' && it.stopId) {
        last = it.stopId;
      } else if (s[`add:${it.key}`]) {
        addsAfter.set(last, [...(addsAfter.get(last) ?? []), it]);
      }
    });

    const newPlaces: PlaceItem[] = [];
    const seq: Array<{ key: string; item?: PlanItem; stop: DayStop }> = [];

    const makeAdd = (it: PlanItem): DayStop | null => {
      let placeId = it.placeId || '';
      if (it.kind === 'search') {
        const r = run.resolved[it.key];
        const poi = r?.options[r.choice];
        if (!poi) return null;
        const cat = poi.category || it.category || 'food';
        const np: PlaceItem = {
          id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: poi.name,
          category: cat,
          priority: 'confirmed',
          lng: poi.lng,
          lat: poi.lat,
          address: poi.address || poi.district,
          district: poi.district,
          visitMinutes: it.stayMinutes ?? CATEGORY_META[cat].defaultMinutes,
          cost: poi.cost || 0,
          bookingRequired: false,
          bookingNote: '',
          openingHours: '',
          notes: it.reason ? `AI 建议：${it.reason}` : '',
          sourceUrl: '',
          images: [],
          createdAt: Date.now(),
        };
        newPlaces.push(np);
        placeId = np.id;
      }
      if (!placeId) return null;
      return {
        id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        placeId,
        timeSlot: formatSlot(it.startTime, it.endTime),
        stayMinutes: it.stayMinutes ?? undefined,
        stopMemo: it.memo || it.reason || '',
        aiPlanned: true,
      };
    };

    const pushAdds = (anchor: string) => {
      for (const it of addsAfter.get(anchor) || []) {
        const st = makeAdd(it);
        if (st) seq.push({ key: it.key, item: it, stop: st });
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
            ...(locked
              ? {}
              : {
                  timeSlot: it.startTime ? formatSlot(it.startTime, it.endTime) : orig.timeSlot,
                  aiPlanned: true,
                }),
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
      if (!it?.modeToNext || it.llmNextKey !== nxt.key) continue;
      if (!s[`seg:${it.key}`]) continue;
      const existing = day.segments[`${cur.stop.id}__${nxt.stop.id}`];
      if (existing?.modeUserSet) continue;
      hints[`${cur.stop.id}__${nxt.stop.id}`] = { mode: it.modeToNext, note: it.noteToNext };
    }

    return {
      dayId: day.id,
      stops: seq.map((x) => x.stop),
      newPlaces,
      segmentHints: hints,
      dayNote: s.daynote && plan.dayNote ? plan.dayNote : undefined,
    };
  };

  const checkedCount = Object.values(sel).reduce(
    (n, m) => n + Object.values(m).filter(Boolean).length,
    0
  );

  const handleApply = async () => {
    setApplying(true);
    try {
      const payloads = orderedSelected
        .map((d) => buildPayload(d))
        .filter((p): p is DayApplyPayload => Boolean(p));
      await onApply(payloads);
      onClose();
    } finally {
      setApplying(false);
    }
  };

  /* --------------------------------- render -------------------------------- */

  const headerSub =
    stage === 'setup'
      ? '选择要规划的天数，确认偏好'
      : stage === 'asking'
      ? 'AI 正在检查还缺哪些信息…'
      : stage === 'questions'
      ? '先回答几个会影响规划的问题'
      : stage === 'planning'
      ? 'AI 正在逐天规划…'
      : '预览建议，勾选需要的改动后应用';

  const isThinking = stage === 'asking' || stage === 'planning' || refining;
  const totalSelectedCount = orderedSelected.length;
  const doneDaysCount = orderedSelected.filter(
    (d) => runs[d.id]?.status === 'done'
  ).length;
  const errorDaysCount = orderedSelected.filter(
    (d) => runs[d.id]?.status === 'error'
  ).length;
  const runningDay = orderedSelected.find(
    (d) => runs[d.id]?.status === 'running'
  );
  const needsUserAction =
    !isThinking &&
    (stage === 'questions' ||
      Boolean(fatal) ||
      Boolean(refineError) ||
      (stage === 'preview' && errorDaysCount > 0 && doneDaysCount === 0));
  const isResultReady =
    !isThinking && stage === 'preview' && !refineError && doneDaysCount > 0;

  if (minimized) {
    let badgeTitle = 'AI 规划已收起';
    let badgeSub = '点击恢复规划窗口';
    let badgeAccent: 'thinking' | 'action' | 'ready' | 'idle' = 'idle';

    if (isThinking) {
      badgeAccent = 'thinking';
      if (stage === 'asking') {
        badgeTitle = 'AI 正在思考分析…';
        badgeSub = '正在整理需要确认的规划问题';
      } else if (refining) {
        const pd = trip.days.find((d) => d.id === previewDay);
        badgeTitle = `AI 正在微调 Day ${pd?.dayNumber ?? ''}…`;
        badgeSub = '后台处理中，完成后会提示你';
      } else {
        badgeTitle = runningDay
          ? `AI 正在规划 Day ${runningDay.dayNumber}…`
          : 'AI 正在逐天规划…';
        badgeSub = `已完成 ${doneDaysCount}/${totalSelectedCount} 天 · 点击查看进度`;
      }
    } else if (needsUserAction) {
      badgeAccent = 'action';
      if (stage === 'questions') {
        badgeTitle = `AI 有 ${questions.length} 个问题需要确认`;
        badgeSub = '点击打开窗口回答后继续规划';
      } else {
        badgeTitle = 'AI 规划需要你处理';
        badgeSub = fatal || refineError || '部分天数规划失败，点击查看';
      }
    } else if (isResultReady) {
      badgeAccent = 'ready';
      badgeTitle = `AI 规划完成（${doneDaysCount} 天方案）`;
      badgeSub =
        checkedCount > 0
          ? `已预选 ${checkedCount} 项建议，点击打开查看并应用`
          : '点击打开窗口预览并应用方案';
    }

    const progressPercent =
      stage === 'planning' && totalSelectedCount > 0
        ? Math.max(
            12,
            Math.round(
              ((doneDaysCount + (runningDay ? 0.45 : 0)) / totalSelectedCount) *
                100
            )
          )
        : 0;

    return (
      <div className="fixed z-[1400] bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] sm:bottom-5 left-3 right-3 sm:left-auto sm:right-5 sm:w-[336px] pointer-events-none">
        <div
          className={`tm-glass pointer-events-auto rounded-2xl p-3 transition-all ${
            badgeAccent === 'ready'
              ? 'ring-1 ring-emerald-500/30'
              : badgeAccent === 'action'
              ? 'ring-1 ring-amber-500/35'
              : ''
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Button variant="ghost" size="sm"
              type="button"
              onPress={() => onMinimizedChange?.(false)}
              className="flex-1 min-w-0 flex items-center gap-2.5 text-left group"
            >
              <span
                className={`relative w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  badgeAccent === 'ready'
                    ? 'bg-emerald-500/14 text-emerald-700'
                    : badgeAccent === 'action'
                    ? 'bg-amber-500/15 text-amber-700'
                    : badgeAccent === 'thinking'
                    ? 'bg-accent/14 text-accent-soft-foreground'
                    : 'bg-slate-900/[0.06] text-[#5f6672]'
                }`}
              >
                {badgeAccent === 'thinking' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : badgeAccent === 'ready' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : badgeAccent === 'action' ? (
                  stage === 'questions' ? (
                    <MessageCircleQuestion className="w-4 h-4" />
                  ) : (
                    <AlertTriangle className="w-4 h-4" />
                  )
                ) : (
                  <Bot className="w-4 h-4" />
                )}

                {(badgeAccent === 'ready' || badgeAccent === 'action') && (
                  <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                    <span
                      className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                        badgeAccent === 'ready'
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                      }`}
                    />
                    <span
                      className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                        badgeAccent === 'ready'
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                      }`}
                    />
                  </span>
                )}
              </span>

              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[#16181d] truncate group-hover:text-accent-soft-foreground transition">
                  {badgeTitle}
                </div>
                <div className="text-[11px] text-[#5f6672] truncate mt-0.5">
                  {badgeSub}
                </div>
              </div>

              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 ${
                  badgeAccent === 'ready' || badgeAccent === 'action'
                    ? 'bg-accent text-white'
                    : 'bg-white border border-[#e2e5eb] text-[#363b45]'
                }`}
              >
                <Maximize2 className="w-3 h-3" />
                <span>
                  {badgeAccent === 'ready'
                    ? '查看'
                    : badgeAccent === 'action'
                    ? '处理'
                    : '展开'}
                </span>
              </span>
            </Button>

            {!isThinking && (
              <Button variant="ghost" isIconOnly size="sm"
                type="button"
                onPress={onClose}
                aria-label="关闭 AI 规划窗口"
                className="p-1.5 text-[#9aa1ad] hover:text-[#363b45] hover:bg-surface-secondary shrink-0 min-w-0"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>

          {stage === 'planning' && totalSelectedCount > 0 && (
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-900/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  const handleBackdropClick = () => {
    if (onMinimizedChange && stage !== 'setup') {
      onMinimizedChange(true);
    } else {
      onClose();
    }
  };

  return (
    <Modal
      title="行程规划"
      onDismiss={handleBackdropClick} closeOnBackdrop
      className="sm:rounded-3xl w-full max-w-3xl overflow-hidden flex flex-col h-dvh sm:h-auto sm:max-h-[92vh]"
    >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-surface-secondary flex items-center justify-center text-[#363b45]">
              <Bot className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[#16181d]">{replanContext ? '调整剩余行程' : 'AI 规划行程'}</h2>
              <p className="text-xs text-[#5f6672]">{headerSub}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {onMinimizedChange && (
              <Button variant="secondary" size="sm"
                type="button"
                onPress={() => onMinimizedChange(true)}
                aria-label="收起到页面角落，后台继续运行"
                className="text-xs gap-1"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>{isThinking ? '后台规划' : '收起'}</span>
              </Button>
            )}
            <Button variant="ghost" isIconOnly size="sm"
              type="button"
              onPress={onClose}
              aria-label="关闭 AI 规划"
              className="p-1.5 text-[#5f6672] hover:text-[#16181d] hover:bg-surface-secondary min-w-0"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-4">
          {stage === 'setup' && (
            <>
              {!configured && (
                <div className="flex items-center justify-between gap-3 bg-amber-500/8 rounded-xl p-3.5 text-xs text-amber-900">
                  <span>
                    还没有配置 LLM。请先填写 OpenAI Responses 兼容的 base_url / api_key，并识别、选择模型。
                  </span>
                  <Button variant="primary" size="sm"
                    type="button"
                    onPress={onOpenLlmSettings}
                    className="px-3 py-1.5 font-semibold shrink-0 inline-flex items-center gap-1 min-w-0"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> 去配置
                  </Button>
                </div>
              )}
              {configured && (
                <div className="text-[11px] text-[#5f6672]">
                  当前模型：<span className="font-mono font-semibold text-[#363b45]">{config.llmModel}</span>
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={onOpenLlmSettings}
                    className="ml-2 text-accent hover:underline"
                  >
                    更换
                  </Button>
                </div>
              )}

              {fatal && (
                <div className="flex items-start gap-2 bg-red-500/8 rounded-xl p-3 text-xs text-red-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{fatal}</span>
                </div>
              )}

              <section className="bg-white rounded-2xl border border-[#eceef2] p-4 space-y-2.5">
                {replanContext ? (
                  <div className="space-y-2 text-xs text-accent-soft-foreground">
                    <div className="flex items-center gap-2 font-semibold">
                      Day {orderedSelected[0]?.dayNumber} · {orderedSelected[0]?.date}
                      <WeatherBadge weather={replanContext.weather} />
                    </div>
                    <p>{replanNote}</p>
                    <p>从 {prefs.dayStart} 开始，仅重排未到达且未锁定的站点。删除建议需逐项确认。</p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-[#16181d]">规划哪几天</h3>
                      <div className="flex gap-2 text-[11px]">
                        <Button variant="ghost" size="sm"
                          type="button"
                          onPress={() => setSelectedDays(trip.days.map((d) => d.id))}
                          className="text-accent hover:underline"
                        >
                          全部天数
                        </Button>
                        <Button variant="ghost" size="sm"
                          type="button"
                          onPress={() => setSelectedDays(initialDayId ? [initialDayId] : [])}
                          className="text-[#5f6672] hover:underline"
                        >
                          只当前这天
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {trip.days.map((d) => {
                        const on = selectedDays.includes(d.id);
                        return (
                          <Button variant="ghost" size="sm"
                            key={d.id}
                            type="button"
                            onPress={() =>
                              setSelectedDays((p) =>
                                on ? p.filter((x) => x !== d.id) : [...p, d.id]
                              )
                            }
                            className="px-3 py-1.5 text-xs font-semibold min-w-0"
                            style={{
                              backgroundColor: on ? d.color : '#fff',
                              color: on ? '#fff' : d.color,
                              borderColor: d.color,
                            }}
                          >
                            Day {d.dayNumber}
                            <span className="opacity-80 font-normal"> · {d.stops.length}站</span>
                          </Button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-[#5f6672]">
                      只会补全空白：你手动填过的时段和交通方式会保留；景点顺序不会被改动；新增或删除景点需要你逐项确认。
                      {trip.outboundFlight || trip.returnFlight
                        ? ' 已填的往返大交通（航班/火车）会用来限定首日和末日的可用时段。'
                        : ' 提示：填好往返大交通（航班/火车）后，首日和末日的时段会更准。'}
                    </p>
                  </>
                )}
              </section>

              <section className="bg-white rounded-2xl border border-[#eceef2] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#16181d]">本次规划偏好</h3>
                  <Button variant="ghost" size="sm"
                    type="button"
                    onPress={async () => {
                      await onSaveDefaultPrefs(prefs);
                      setPrefsSaved(true);
                      setTimeout(() => setPrefsSaved(false), 2000);
                    }}
                    className="text-[11px] text-accent hover:underline"
                  >
                    {prefsSaved ? '已存为默认 ✓' : '存为默认偏好'}
                  </Button>
                </div>
                <PlanPrefsForm value={prefs} onChange={setPrefs} />
              </section>
            </>
          )}

          {stage === 'asking' && (
            <div className="py-16 text-center space-y-3 text-[#5f6672]">
              <Loader2 className="w-8 h-8 animate-spin text-accent mx-auto" />
              <p className="text-sm font-semibold">正在分析行程，看看还有哪些信息需要向你确认…</p>
            </div>
          )}

          {stage === 'questions' && (
            <>
              <div className="flex items-start gap-2 bg-surface-secondary rounded-xl p-3 text-xs text-[#363b45]">
                <MessageCircleQuestion className="w-4 h-4 shrink-0 mt-0.5 text-accent" />
                <span>
                  这些问题会影响时段和交通安排。不想回答的可以留空，AI 会按默认假设处理并在结果里写明。
                </span>
              </div>
              {questions.map((q, idx) => (
                <div key={q.id} className="bg-white rounded-2xl border border-[#eceef2] p-4 space-y-2.5">
                  <div className="text-sm font-semibold text-[#16181d]">
                    <span className="text-accent mr-1.5">Q{idx + 1}</span>
                    {q.question}
                  </div>
                  {q.options.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {q.options.map((o) => {
                        const on = answers[q.id] === o;
                        return (
                          <Button variant="ghost" size="sm"
                            key={o}
                            type="button"
                            onPress={() =>
                              setAnswers((p) => ({ ...p, [q.id]: on ? '' : o }))
                            }
                            className={`px-3 py-1.5 rounded-full text-xs border transition cursor-pointer ${
                              on
                                ? 'bg-[#16181d] text-white border-[#16181d] font-semibold'
                                : 'bg-[#f7f8fa] hover:bg-[#f1f3f6] text-[#363b45] border-[#eceef2]'
                            }`}
                          >
                            {o}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                  {q.allowCustom && (
                    <Input
                      type="text"
                      value={q.options.includes(answers[q.id] || '') ? '' : answers[q.id] || ''}
                      onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                      placeholder="或者自己填写…"
                      className="w-full px-3 text-xs"
                    />
                  )}
                </div>
              ))}
            </>
          )}

          {stage === 'planning' && (
            <div className="space-y-2">
              {orderedSelected.map((d) => {
                const r = runs[d.id];
                return (
                  <div
                    key={d.id}
                    className="flex items-center gap-3 bg-white rounded-xl border border-[#eceef2] px-4 py-3 text-sm"
                  >
                    <span
                      className="w-14 text-center text-xs font-semibold text-white rounded-md py-0.5"
                      style={{ backgroundColor: d.color }}
                    >
                      Day {d.dayNumber}
                    </span>
                    <span className="flex-1 truncate text-[#363b45]">{d.title}</span>
                    {(!r || r.status === 'pending') && (
                      <span className="text-xs text-[#9aa1ad]">等待中</span>
                    )}
                    {r?.status === 'running' && (
                      <span className="text-xs text-accent inline-flex items-center gap-1">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> 规划中
                      </span>
                    )}
                    {r?.status === 'done' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    )}
                    {r?.status === 'error' && (
                      <span className="text-xs text-red-600">失败</span>
                    )}
                  </div>
                );
              })}
              <p className="text-[11px] text-[#5f6672] text-center pt-2">
                多天按顺序逐天规划，前一天用到的候选点不会重复出现在后一天。
              </p>
            </div>
          )}

          {stage === 'preview' && (
            <PreviewPane
              trip={trip}
              days={orderedSelected}
              runs={runs}
              sel={sel}
              chats={chats}
              previewDay={previewDay}
              setPreviewDay={(id) => {
                setPreviewDay(id);
                setRefineError('');
              }}
              toggle={toggle}
              bulk={bulk}
              setChoice={setChoice}
              retryDay={retryDay}
              placeById={placeById}
              placeOfItem={placeOfItem}
            />
          )}
        </div>

        {/* Sticky Follow-up Q&A / Refinement Bar in Preview Stage */}
        {stage === 'preview' && runs[previewDay]?.plan && (
          <div className="px-5 py-3 bg-surface-secondary border-t border-slate-900/[0.06] space-y-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[#363b45]">继续微调或提问：</span>
              {(followUps[previewDay]?.length
                ? followUps[previewDay]
                : [
                    '感觉太赶了，帮我放慢节奏',
                    '中午顺路加一家特色餐厅',
                    '如果下雨有哪些室内备选？',
                  ]
              ).map((chip) => (
                <Button variant="ghost" size="sm"
                  key={chip}
                  type="button"
                  isDisabled={refining}
                  onPress={() => void handleSendFollowUp(chip)}
                  className="px-2 py-0.5 rounded-full bg-white border border-[#e2e5eb] hover:bg-[#f1f3f6] text-[11px] text-[#363b45] min-w-0"
                >
                  {chip}
                </Button>
              ))}
            </div>

            {refineError && (
              <div className="text-[11px] text-red-700 bg-red-500/8 px-2.5 py-1 rounded-lg flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0" /> {refineError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendFollowUp();
              }}
              className="flex gap-2"
            >
              <Input
                type="text"
                value={chatInput}
                disabled={refining}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={`针对 Day ${
                  trip.days.find((d) => d.id === previewDay)?.dayNumber || ''
                } 继续提问或提修改建议（如：中午加个菌子火锅 / 改10点出发）...`}
                className="min-w-0 flex-1 px-3 text-xs"
              />
              <Button variant="primary" size="sm"
                type="submit"
                isDisabled={refining || !chatInput.trim()}
                className="px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1 shrink-0 min-w-0"
              >
                {refining ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {refining ? '思考中' : '发送'}
              </Button>
            </form>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 p-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] border-t border-slate-900/[0.08] shrink-0">
          {stage === 'setup' && (
            <>
              <span className="text-[11px] text-[#5f6672]">
                保留同行已到达和手动锁定的站点。
              </span>
              <Button variant="primary" size="sm"
                type="button"
                isDisabled={!configured || selectedDays.length === 0}
                onPress={() => void startFlow()}
                className="text-sm gap-1.5"
              >
                <Sparkles className="w-4 h-4" /> {replanContext ? '生成剩余行程' : '开始（先问我几个问题）'}
              </Button>
            </>
          )}
          {stage === 'questions' && (
            <>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => setStage('setup')}
                className="text-xs text-[#5f6672] hover:underline"
              >
                ← 返回
              </Button>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm"
                  type="button"
                  onPress={() => void runPlanning([])}
                  className="px-4 py-2 text-sm text-[#5f6672] hover:bg-[#f1f3f6] min-w-0"
                >
                  跳过，直接规划
                </Button>
                <Button variant="primary" size="sm"
                  type="button"
                  onPress={() => void runPlanning(collectAnswers())}
                  className="px-5 py-2 text-sm font-semibold inline-flex items-center gap-1.5 min-w-0"
                >
                  <Sparkles className="w-4 h-4" /> 提交并规划
                </Button>
              </div>
            </>
          )}
          {(stage === 'asking' || stage === 'planning') && (
            <>
              <span className="text-xs text-[#5f6672] inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> 请稍候，可收起到角落先操作页面
              </span>
              {onMinimizedChange && (
                <Button variant="secondary" size="sm"
                  type="button"
                  onPress={() => onMinimizedChange(true)}
                  className="text-xs gap-1.5 shrink-0"
                >
                  <Minimize2 className="w-3.5 h-3.5 text-accent" />
                  <span>后台规划，先逛逛地图</span>
                </Button>
              )}
            </>
          )}
          {stage === 'preview' && (
            <>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => setStage(questions.length ? 'questions' : 'setup')}
                className="text-xs text-[#5f6672] hover:underline inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> 调整后重新规划
              </Button>
              <Button variant="primary" size="sm"
                type="button"
                isDisabled={applying || checkedCount === 0}
                onPress={() => void handleApply()}
                className="px-5 py-2 text-sm font-semibold inline-flex items-center gap-1.5 min-w-0"
              >
                {applying ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                应用已勾选的 {checkedCount} 项改动
              </Button>
            </>
          )}
        </div>
    </Modal>
  );
};

/* -------------------------------------------------------------------------- */
/*  Preview                                                                   */
/* -------------------------------------------------------------------------- */

interface PreviewPaneProps {
  trip: TripPlan;
  days: TripDay[];
  runs: Record<string, DayRun>;
  sel: Record<string, Record<string, boolean>>;
  chats: Record<string, PlanChatTurn[]>;
  previewDay: string;
  setPreviewDay: (id: string) => void;
  toggle: (dayId: string, key: string, v?: boolean) => void;
  bulk: (dayId: string, v: boolean) => void;
  setChoice: (dayId: string, key: string, choice: number) => void;
  retryDay: (day: TripDay) => Promise<void>;
  placeById: Map<string, PlaceItem>;
  placeOfItem: (
    item: PlanItem,
    dayId: string,
    plan: DayPlanResult,
    resolved: Record<string, Resolved>
  ) => { lng: number; lat: number; name: string } | null;
}

const PreviewPane: React.FC<PreviewPaneProps> = ({
  days,
  runs,
  sel,
  chats,
  previewDay,
  setPreviewDay,
  toggle,
  bulk,
  setChoice,
  retryDay,
  placeById,
  placeOfItem,
}) => {
  const day = days.find((d) => d.id === previewDay) || days[0];
  if (!day) return null;
  const run = runs[day.id];
  const plan = run?.plan;
  const s = sel[day.id] || {};
  const dayChat = chats[day.id] || [];

  return (
    <div className="space-y-3">
      {days.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {days.map((d) => {
            const r = runs[d.id];
            const on = d.id === day.id;
            return (
              <Button variant="ghost" size="sm"
                key={d.id}
                type="button"
                onPress={() => setPreviewDay(d.id)}
                className="px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 min-w-0"
                style={{
                  backgroundColor: on ? d.color : '#fff',
                  color: on ? '#fff' : d.color,
                  borderColor: d.color,
                }}
              >
                Day {d.dayNumber}
                {r?.status === 'error' && <AlertTriangle className="w-3 h-3" />}
              </Button>
            );
          })}
        </div>
      )}

      {run?.status === 'error' && (
        <div className="bg-red-500/8 rounded-xl p-4 text-xs text-red-800 space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>这一天规划失败：{run.error}</span>
          </div>
          <Button variant="danger" size="sm"
            type="button"
            onPress={() => void retryDay(day)}
            className="px-3 py-1.5 font-semibold inline-flex items-center gap-1 min-w-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重试这一天
          </Button>
        </div>
      )}

      {run?.status === 'running' && (
        <div className="py-10 text-center text-sm text-[#5f6672]">
          <Loader2 className="w-6 h-6 animate-spin text-accent mx-auto mb-2" />
          重新规划中…
        </div>
      )}

      {plan && (
        <>
          {plan.summary && (
            <div className="bg-surface-secondary rounded-xl p-3 text-xs text-[#16181d] font-medium flex items-start gap-1.5">
              <Bot className="w-3.5 h-3.5 text-accent shrink-0 mt-px" /> {plan.summary}
            </div>
          )}

          {plan.assumptions.length > 0 && (
            <div className="bg-white border border-[#eceef2] rounded-xl p-3 text-xs space-y-1">
              <div className="font-semibold text-[#363b45]">AI 用到的假设（不对请调整后重新规划）</div>
              <ul className="list-disc pl-4 text-[#5f6672] space-y-0.5">
                {[...new Set(plan.assumptions)].map(a => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          )}

          {plan.warnings.length > 0 && (
            <div className="bg-amber-500/8 rounded-xl p-3 text-xs space-y-1">
              <div className="font-semibold text-amber-900 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> 需要你留意
              </div>
              <ul className="list-disc pl-4 text-amber-900/90 space-y-0.5">
                {[...new Set(plan.warnings)].map(w => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#5f6672]">
              勾选的改动才会写入；未勾选的保持原样
            </span>
            <span className="space-x-3">
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => bulk(day.id, true)}
                className="text-accent hover:underline"
              >
                全选
              </Button>
              <Button variant="ghost" size="sm"
                type="button"
                onPress={() => bulk(day.id, false)}
                className="text-[#5f6672] hover:underline"
              >
                全不选
              </Button>
            </span>
          </div>

          {'order' in s && (
            <Checkbox isSelected={s.order} onChange={() => toggle(day.id, 'order')}>
              <Checkbox.Content>
                <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                <span className="text-xs text-accent-soft-foreground">按预览顺序调整剩余站点</span>
              </Checkbox.Content>
            </Checkbox>
          )}
          <div className="space-y-1">
            {plan.items.map((it, i) => {
              const next = plan.items[i + 1];
              const stop =
                it.kind === 'existing' ? day.stops.find((x) => x.id === it.stopId) : undefined;
              const place =
                it.kind === 'existing'
                  ? stop && placeById.get(stop.placeId)
                  : it.placeId
                  ? placeById.get(it.placeId)
                  : undefined;
              const locked = Boolean(stop?.timeSlot?.trim()) && !stop?.aiPlanned;
              const resolved = run.resolved[it.key];
              const poi = resolved?.options[resolved.choice];
              const category = place?.category || poi?.category || it.category || 'spot';
              const name = place?.name || poi?.name || it.name || it.searchKeyword || '';
              const stopKey = it.kind === 'existing' ? `stop:${it.stopId}` : `add:${it.key}`;
              const hasCheck = stopKey in s;
              const oldMin = stop ? getStopMinutes(stop, place) : null;
              const newSlot = formatSlot(it.startTime, it.endTime);
              const isAdd = it.kind !== 'existing';

              // segment to next
              const segKey = `seg:${it.key}`;
              const pairIntact = Boolean(next && it.modeToNext && it.llmNextKey === next.key);
              let segOld: TransportMode | undefined;
              if (it.kind === 'existing' && next?.kind === 'existing') {
                segOld = day.segments[`${it.stopId}__${next.stopId}`]?.mode;
              }
              const segLockedByUser =
                it.kind === 'existing' &&
                next?.kind === 'existing' &&
                day.segments[`${it.stopId}__${next.stopId}`]?.modeUserSet;

              // feasibility
              let tight: string | null = null;
              if (next) {
                const a = placeOfItem(it, day.id, plan, run.resolved);
                const b = placeOfItem(next, day.id, plan, run.resolved);
                const aEnd =
                  it.endTime ||
                  (() => {
                    const t0 = firstTimeIn(stop?.timeSlot);
                    return t0 && oldMin !== null
                      ? `${String(Math.floor((hhmmToMinutes(t0) + oldMin) / 60) % 24).padStart(2, '0')}:${String((hhmmToMinutes(t0) + oldMin) % 60).padStart(2, '0')}`
                      : null;
                  })();
                const nextStop =
                  next.kind === 'existing' ? day.stops.find((x) => x.id === next.stopId) : undefined;
                const bStart =
                  next.startTime ||
                  (nextStop?.timeSlot?.trim() && !nextStop.aiPlanned
                    ? firstTimeIn(nextStop.timeSlot)
                    : null);
                if (a && b && aEnd && bStart) {
                  const mode = (pairIntact && it.modeToNext) || segOld || 'taxi';
                  const need = estimateFallbackSegment(a.lng, a.lat, b.lng, b.lat, mode).durationMinutes;
                  const gap = hhmmToMinutes(bStart) - hhmmToMinutes(aEnd);
                  if (gap < need - 3) {
                    tight = `间隔只有 ${Math.max(gap, 0)} 分钟，预估路上要 ${need} 分钟`;
                  }
                }
              }

              return (
                <React.Fragment key={it.key}>
                  <div
                    className={`rounded-xl border p-3 ${
                      isAdd ? 'bg-emerald-500/5 border-emerald-500/30' : 'bg-white border-[#eceef2]'
                    } ${hasCheck && !s[stopKey] ? 'opacity-60' : ''}`}
                  >
                    <div className="flex items-start gap-2.5">
                      {hasCheck ? (
                        <Checkbox
                          aria-label="选择行程项目"
                          isSelected={Boolean(s[stopKey])}
                          isDisabled={isAdd && it.kind === 'search' && !poi}
                          onChange={() => toggle(day.id, stopKey)}
                        >
                          <Checkbox.Content>
                            <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                          </Checkbox.Content>
                        </Checkbox>
                      ) : (
                        <span className="w-4 mt-1" />
                      )}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isAdd && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 text-[10px] font-semibold inline-flex items-center gap-0.5">
                              <Plus className="w-3 h-3" /> 新增
                            </span>
                          )}
                          <span className="text-sm font-semibold text-[#16181d] inline-flex items-center gap-1">
                            <CategoryIcon category={category} className="w-3.5 h-3.5 text-[#5f6672] shrink-0" /> {name}
                          </span>
                          {locked && (
                            <span className="px-1.5 py-0.5 rounded bg-[#f1f3f6] text-[#5f6672] text-[10px] font-semibold inline-flex items-center gap-0.5">
                              <Lock className="w-3 h-3" /> 时段已由你设定：{stop?.timeSlot}
                            </span>
                          )}
                        </div>

                        {(newSlot || it.stayMinutes !== null) && (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                            {newSlot && (
                              <span className="inline-flex items-center gap-1 text-[#16181d]">
                                <Clock className="w-3.5 h-3.5 text-accent" />
                                {stop?.timeSlot && !locked && (
                                  <span className="text-[#9aa1ad] line-through">{stop.timeSlot}</span>
                                )}
                                <b>{newSlot}</b>
                              </span>
                            )}
                            {it.stayMinutes !== null && (
                              <span className="text-[#363b45]">
                                停留{' '}
                                {oldMin !== null && oldMin !== it.stayMinutes && (
                                  <span className="text-[#9aa1ad] line-through mr-1">
                                    {formatDuration(oldMin)}
                                  </span>
                                )}
                                <b>{formatDuration(it.stayMinutes)}</b>
                              </span>
                            )}
                          </div>
                        )}

                        {it.memo && (
                          <div className="text-xs text-[#5f6672] flex items-start gap-1">
                            <Lightbulb className="w-3.5 h-3.5 shrink-0 mt-px text-amber-600" /> {it.memo}
                          </div>
                        )}
                        {isAdd && it.reason && (
                          <div className="text-xs text-emerald-900">为什么加：{it.reason}</div>
                        )}

                        {it.kind === 'search' && (
                          <div className="space-y-1">
                            {resolved?.options.length ? (
                              <TripSelect aria-label="选择规划方案"
                                value={resolved.choice}
                                onValueChange={(nextValue) => setChoice(day.id, it.key, Number(nextValue))}
                                className="w-full px-2 text-xs"
                              >
                                {resolved.options.map((o, oi) => (
                                  <Option key={o.id} value={oi}>
                                    {o.name} — {o.address || o.district}
                                  </Option>
                                ))}
                              </TripSelect>
                            ) : (
                              <div className="text-xs text-amber-700">
                                没搜到「{it.searchKeyword}」的结果，无法加入（可配置高德 Key 后重试）
                              </div>
                            )}
                          </div>
                        )}
                        {it.kind !== 'search' && isAdd && place && (
                          <div className="text-[11px] text-[#5f6672]">
                            {it.kind === 'hotel' ? '来自你的住宿：' : '来自候选池：'}
                            {place.address}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {next && (
                    <div className="flex items-center gap-2 pl-8 py-0.5 text-[11px]">
                      {pairIntact && it.modeToNext && !segLockedByUser ? (
                        <>
                          {segKey in s ? (
                            <Checkbox
                              aria-label="选择交通段"
                              isSelected={Boolean(s[segKey])}
                              onChange={() => toggle(day.id, segKey)}
                            >
                              <Checkbox.Content>
                                <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                              </Checkbox.Content>
                            </Checkbox>
                          ) : (
                            <span className="w-3.5" />
                          )}
                          <span className="inline-flex items-center gap-1 text-[#363b45]">
                            <ArrowRight className="w-3 h-3 text-[#9aa1ad]" />
                            {segOld && segOld !== it.modeToNext && (
                              <span className="text-[#9aa1ad] line-through inline-flex items-center gap-0.5">
                                <TransportIcon mode={segOld} className="w-3 h-3" />
                                {TRANSPORT_META[segOld].short}
                              </span>
                            )}
                            <b className="inline-flex items-center gap-0.5">
                              <TransportIcon mode={it.modeToNext} className="w-3 h-3" />
                              {TRANSPORT_META[it.modeToNext].short}
                            </b>
                            {it.noteToNext && <span className="text-[#5f6672]">· {it.noteToNext}</span>}
                          </span>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#9aa1ad]">
                          <ArrowRight className="w-3 h-3" />
                          {segLockedByUser ? (
                            <>
                              <Lock className="w-3 h-3" /> 交通方式由你设定，保持不变
                            </>
                          ) : (
                            '交通保持原样'
                          )}
                        </span>
                      )}
                      {tight && (
                        <span className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-800 font-semibold">
                          <AlertTriangle className="w-3 h-3" /> {tight}
                        </span>
                      )}
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {plan.removed.length > 0 && (
            <div className="bg-red-500/8 rounded-xl p-3 space-y-2">
              <div className="text-xs font-semibold text-red-900 flex items-center gap-1">
                <Trash2 className="w-3.5 h-3.5" /> AI 建议移除（默认不勾选，只会从当天移除，候选池仍保留）
              </div>
              {plan.removed.map((r) => {
                const st = day.stops.find((x) => x.id === r.stopId);
                const p = st && placeById.get(st.placeId);
                return (
                  <Checkbox key={r.stopId} className="flex items-start gap-2 text-xs cursor-pointer"
                    isSelected={Boolean(s[`rm:${r.stopId}`])}
                    onChange={() => toggle(day.id, `rm:${r.stopId}`)}
                  >
                    <Checkbox.Content>
                      <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                      <span>
                      <b className="text-[#16181d]">{p?.name || '该站点'}</b>
                      <span className="text-[#5f6672]"> — {r.reason || '未说明原因'}</span>
                    </span>
                    </Checkbox.Content>
                  </Checkbox>
                );
              })}
            </div>
          )}

          {'daynote' in s && (
            <Checkbox className="flex items-start gap-2 text-xs bg-white border border-[#eceef2] rounded-xl p-3 cursor-pointer"
              isSelected={Boolean(s.daynote)}
              onChange={() => toggle(day.id, 'daynote')}
            >
              <Checkbox.Content>
                <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                <span>
                <b className="text-[#16181d]">写入今日备忘：</b>
                <span className="text-[#5f6672]">{plan.dayNote}</span>
              </span>
              </Checkbox.Content>
            </Checkbox>
          )}

          {dayChat.length > 0 && (
            <div className="bg-white border border-[#eceef2] rounded-xl p-3 space-y-2">
              <div className="text-[11px] font-semibold text-[#16181d] flex items-center gap-1">
                <MessageCircle className="w-3.5 h-3.5 text-[#5f6672]" /> 追问与微调记录
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {dayChat.map((turn) => (
                  <div
                    key={turn.id}
                    className={`text-xs rounded-xl px-3 py-2 ${
                      turn.role === 'user'
                        ? 'bg-[#f1f3f6] text-[#16181d] ml-6'
                        : 'bg-accent/8 text-[#16181d] mr-6'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="text-[10px] font-semibold opacity-70">
                        {turn.role === 'user' ? '你' : 'AI 规划师'}
                      </span>
                      {turn.updatedPlan && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-700 font-semibold">
                          已更新上方预览方案
                        </span>
                      )}
                    </div>
                    <div className="leading-relaxed whitespace-pre-wrap">{turn.text}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
