import { planningDay } from '../utils/planning';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  Lock,
  Maximize2,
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
import { Glass } from '@/components/glass/glass';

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
  userId: string;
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
  userId,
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
  const wasOpenRef = useRef(false);

  const placeById = useMemo(
    () => new Map(trip.places.map((p) => [p.id, p])),
    [trip.places]
  );
  const tripCities = useMemo(() => getTripCities(trip), [trip]);
  const configured = isLlmConfigured(config);

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;
    setStage('setup');
    setSelectedDays(
      trip.days.some((d) => d.id === initialDayId)
        ? [initialDayId]
        : trip.days[0]
        ? [trip.days[0].id]
        : []
    );
    setPrefs(config.planPrefs || DEFAULT_PLAN_PREFS);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialDayId]);

  useEffect(() => {
    if (!isOpen || minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (onMinimizedChange && stage !== 'setup') {
        onMinimizedChange(true);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, minimized, stage, onMinimizedChange, onClose]);

  if (!isOpen) return null;

  const orderedSelected = trip.days.filter((d) => selectedDays.includes(d.id));

  /* ------------------------------ step 1 -> 2 ------------------------------ */

  const startFlow = async () => {
    setFatal('');
    setStage('asking');
    try {
      const qs = await generatePlanningQuestions({
        trip,
        days: orderedSelected.map(day => planningDay(day, userId, trip.id)),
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
        day: planningDay(day, userId, trip.id),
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
    if (r.plan) {
      setSel((p) => ({ ...p, [day.id]: initSelection(day, r.plan!, r.resolved) }));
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

    setChats((p) => ({
      ...p,
      [day.id]: [...(p[day.id] || []), { role: 'user', text: msg }],
    }));

    try {
      const outcome = await refineDayPlan({
        trip,
        day: planningDay(day, userId, trip.id),
        prefs,
        answers: collectAnswers(),
        currentPlan: curRun.plan,
        history,
        userMessage: msg,
        excludePlaceIds: exclude,
      });

      if (outcome.didUpdatePlan && outcome.plan) {
        const nextResolved = await resolveSearchItems(day.id, outcome.plan);
        setRuns((p) => ({
          ...p,
          [day.id]: { status: 'done', plan: outcome.plan, resolved: nextResolved },
        }));
        setSel((p) => ({
          ...p,
          [day.id]: initSelection(day, outcome.plan!, nextResolved),
        }));
      }

      setChats((p) => ({
        ...p,
        [day.id]: [
          ...(p[day.id] || []),
          {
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
    plan.items.forEach((it, i) => {
      if (it.kind === 'existing' && it.stopId) {
        const st = day.stops.find((x) => x.id === it.stopId)!;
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
    if (plan.dayNote && !day.dayNote.trim()) s['daynote'] = true;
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
    const removedChecked = new Set(plan.removed.filter((r) => s[`rm:${r.stopId}`]).map((r) => r.stopId));
    const itemByStop = new Map(
      plan.items.filter((i) => i.kind === 'existing' && i.stopId).map((i) => [i.stopId!, i])
    );

    // Where each addition goes: after the nearest preceding existing item in the plan
    const addsAfter = new Map<string, PlanItem[]>();
    let last = 'START';
    plan.items.forEach((it) => {
      if (it.kind === 'existing' && it.stopId) {
        last = it.stopId;
      } else if (s[`add:${it.key}`]) {
        if (!addsAfter.has(last)) addsAfter.set(last, []);
        addsAfter.get(last)!.push(it);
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
    for (const orig of day.stops) {
      if (!removedChecked.has(orig.id)) {
        const it = itemByStop.get(orig.id);
        let stop = orig;
        if (it && s[`stop:${orig.id}`]) {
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
      dayNote: s['daynote'] && plan.dayNote ? plan.dayNote : undefined,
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
        <Glass
          intensity="thick"
          className={`pointer-events-auto rounded-2xl p-3 shadow-[0_12px_32px_rgba(15,23,42,0.16)] border transition-all ${
            badgeAccent === 'ready'
              ? 'border-emerald-500/45 ring-2 ring-emerald-500/20'
              : badgeAccent === 'action'
              ? 'border-amber-500/50 ring-2 ring-amber-500/22'
              : badgeAccent === 'thinking'
              ? 'border-[#4A6FA5]/40'
              : 'border-white/80'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onMinimizedChange?.(false)}
              className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer group"
            >
              <span
                className={`relative w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  badgeAccent === 'ready'
                    ? 'bg-emerald-500/14 text-emerald-700'
                    : badgeAccent === 'action'
                    ? 'bg-amber-500/15 text-amber-700'
                    : badgeAccent === 'thinking'
                    ? 'bg-[#4A6FA5]/14 text-[#2E4D7B]'
                    : 'bg-slate-900/[0.06] text-slate-600'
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
                <div className="text-xs font-bold text-slate-900 truncate group-hover:text-[#2E4D7B] transition">
                  {badgeTitle}
                </div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                  {badgeSub}
                </div>
              </div>

              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 ${
                  badgeAccent === 'ready'
                    ? 'bg-emerald-600 text-white'
                    : badgeAccent === 'action'
                    ? 'bg-amber-600 text-white'
                    : 'glass-btn'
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
            </button>

            {!isThinking && (
              <button
                type="button"
                onClick={onClose}
                title="关闭 AI 规划窗口"
                aria-label="关闭 AI 规划窗口"
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white/60 transition cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {stage === 'planning' && totalSelectedCount > 0 && (
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-900/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#4A6FA5] transition-all duration-500"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}
        </Glass>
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
    <div
      className="fixed inset-0 z-[2000] flex items-center justify-center bg-slate-900/22 sm:p-4"
      onClick={handleBackdropClick}
    >
      <Glass
        intensity="thick"
        onClick={(e) => e.stopPropagation()}
        className="sm:rounded-3xl w-full max-w-3xl overflow-hidden flex flex-col h-dvh sm:h-auto sm:max-h-[92vh]"
      >
        <div className="flex items-center justify-between px-6 py-4 bg-white/35 border-b border-slate-900/[0.08] shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-white/65 border border-white/80 flex items-center justify-center text-slate-700">
              <Bot className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">AI 规划行程</h2>
              <p className="text-xs text-slate-500">{headerSub}</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {onMinimizedChange && (
              <button
                type="button"
                onClick={() => onMinimizedChange(true)}
                title="收起到页面角落，后台继续运行"
                className="px-2.5 py-1.5 rounded-xl glass-btn text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>{isThinking ? '后台规划' : '收起'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭 AI 规划"
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-white/60 cursor-pointer transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-4">
          {stage === 'setup' && (
            <>
              {!configured && (
                <div className="flex items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-xl p-3.5 text-xs text-amber-900">
                  <span>
                    还没有配置 LLM。请先填写 OpenAI Responses 兼容的 base_url / api_key，并识别、选择模型。
                  </span>
                  <button
                    type="button"
                    onClick={onOpenLlmSettings}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5" /> 去配置
                  </button>
                </div>
              )}
              {configured && (
                <div className="text-[11px] text-slate-500">
                  当前模型：<span className="font-mono font-bold text-slate-700">{config.llmModel}</span>
                  <button
                    type="button"
                    onClick={onOpenLlmSettings}
                    className="ml-2 text-violet-700 hover:underline cursor-pointer"
                  >
                    更换
                  </button>
                </div>
              )}

              {fatal && (
                <div className="flex items-start gap-2 bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{fatal}</span>
                </div>
              )}

              <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-extrabold text-slate-800">规划哪几天</h3>
                  <div className="flex gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedDays(trip.days.map((d) => d.id))}
                      className="text-violet-700 hover:underline cursor-pointer"
                    >
                      全部天数
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedDays(initialDayId ? [initialDayId] : [])}
                      className="text-slate-500 hover:underline cursor-pointer"
                    >
                      只当前这天
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {trip.days.map((d) => {
                    const on = selectedDays.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() =>
                          setSelectedDays((p) =>
                            on ? p.filter((x) => x !== d.id) : [...p, d.id]
                          )
                        }
                        className="px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition"
                        style={{
                          backgroundColor: on ? d.color : '#fff',
                          color: on ? '#fff' : d.color,
                          borderColor: d.color,
                        }}
                      >
                        Day {d.dayNumber}
                        <span className="opacity-80 font-normal"> · {d.stops.length}站</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500">
                  只会补全空白：你手动填过的时段和交通方式会保留；景点顺序不会被改动；新增或删除景点需要你逐项确认。
                  {trip.outboundFlight || trip.returnFlight
                    ? ' 已填的往返大交通（航班/火车）会用来限定首日和末日的可用时段。'
                    : ' 提示：填好往返大交通（航班/火车）后，首日和末日的时段会更准。'}
                </p>
              </section>

              <section className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-extrabold text-slate-800">本次规划偏好</h3>
                  <button
                    type="button"
                    onClick={async () => {
                      await onSaveDefaultPrefs(prefs);
                      setPrefsSaved(true);
                      setTimeout(() => setPrefsSaved(false), 2000);
                    }}
                    className="text-[11px] text-violet-700 hover:underline cursor-pointer"
                  >
                    {prefsSaved ? '已存为默认 ✓' : '存为默认偏好'}
                  </button>
                </div>
                <PlanPrefsForm value={prefs} onChange={setPrefs} />
              </section>
            </>
          )}

          {stage === 'asking' && (
            <div className="py-16 text-center space-y-3 text-slate-600">
              <Loader2 className="w-8 h-8 animate-spin text-violet-600 mx-auto" />
              <p className="text-sm font-semibold">正在分析行程，看看还有哪些信息需要向你确认…</p>
            </div>
          )}

          {stage === 'questions' && (
            <>
              <div className="flex items-start gap-2 bg-violet-50 border border-violet-200 rounded-xl p-3 text-xs text-violet-900">
                <MessageCircleQuestion className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  这些问题会影响时段和交通安排。不想回答的可以留空，AI 会按默认假设处理并在结果里写明。
                </span>
              </div>
              {questions.map((q, idx) => (
                <div key={q.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                  <div className="text-sm font-bold text-slate-900">
                    <span className="text-violet-600 mr-1.5">Q{idx + 1}</span>
                    {q.question}
                  </div>
                  {q.options.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {q.options.map((o) => {
                        const on = answers[q.id] === o;
                        return (
                          <button
                            key={o}
                            type="button"
                            onClick={() =>
                              setAnswers((p) => ({ ...p, [q.id]: on ? '' : o }))
                            }
                            className={`px-3 py-1.5 rounded-lg text-xs border transition cursor-pointer ${
                              on
                                ? 'bg-violet-600 text-white border-violet-600 font-bold'
                                : 'bg-slate-50 hover:bg-violet-50 text-slate-700 border-slate-200'
                            }`}
                          >
                            {o}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {q.allowCustom && (
                    <input
                      type="text"
                      value={q.options.includes(answers[q.id] || '') ? '' : answers[q.id] || ''}
                      onChange={(e) => setAnswers((p) => ({ ...p, [q.id]: e.target.value }))}
                      placeholder="或者自己填写…"
                      className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-500"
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
                    className="flex items-center gap-3 bg-white rounded-xl border border-slate-200 px-4 py-3 text-sm"
                  >
                    <span
                      className="w-14 text-center text-xs font-extrabold text-white rounded-md py-0.5"
                      style={{ backgroundColor: d.color }}
                    >
                      Day {d.dayNumber}
                    </span>
                    <span className="flex-1 truncate text-slate-700">{d.title}</span>
                    {(!r || r.status === 'pending') && (
                      <span className="text-xs text-slate-400">等待中</span>
                    )}
                    {r?.status === 'running' && (
                      <span className="text-xs text-violet-700 inline-flex items-center gap-1">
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
              <p className="text-[11px] text-slate-500 text-center pt-2">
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
          <div className="px-5 py-3 bg-violet-50/80 border-t border-violet-200/80 space-y-2 shrink-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-violet-900">继续微调或提问：</span>
              {(followUps[previewDay]?.length
                ? followUps[previewDay]
                : [
                    '感觉太赶了，帮我放慢节奏',
                    '中午顺路加一家特色餐厅',
                    '如果下雨有哪些室内备选？',
                  ]
              ).map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={refining}
                  onClick={() => void handleSendFollowUp(chip)}
                  className="px-2 py-0.5 rounded-md bg-white hover:bg-violet-100 border border-violet-200 text-[11px] text-violet-800 disabled:opacity-50 transition cursor-pointer"
                >
                  {chip}
                </button>
              ))}
            </div>

            {refineError && (
              <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg">
                ⚠️ {refineError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendFollowUp();
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={chatInput}
                disabled={refining}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={`针对 Day ${
                  trip.days.find((d) => d.id === previewDay)?.dayNumber || ''
                } 继续提问或提修改建议（如：中午加个菌子火锅 / 改10点出发）...`}
                className="min-w-0 flex-1 px-3 py-1.5 text-xs bg-white border border-violet-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-violet-500 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={refining || !chatInput.trim()}
                className="px-3.5 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {refining ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {refining ? '思考中' : '发送'}
              </button>
            </form>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-3 safe-pb bg-white/50 border-t border-white/75 shrink-0">
          {stage === 'setup' && (
            <>
              <span className="text-[11px] text-slate-500">
                锁定站点会保留。到达记录仅存本机，AI 无法识别其他设备的打卡。
              </span>
              <button
                type="button"
                disabled={!configured || selectedDays.length === 0}
                onClick={() => void startFlow()}
                className="px-5 py-2 text-sm font-semibold glass-btn-primary disabled:opacity-40 rounded-full inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" /> 开始（先问我几个问题）
              </button>
            </>
          )}
          {stage === 'questions' && (
            <>
              <button
                type="button"
                onClick={() => setStage('setup')}
                className="text-xs text-slate-600 hover:underline cursor-pointer"
              >
                ← 返回
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void runPlanning([])}
                  className="px-4 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  跳过，直接规划
                </button>
                <button
                  type="button"
                  onClick={() => void runPlanning(collectAnswers())}
                  className="px-5 py-2 text-sm font-bold bg-violet-600 hover:bg-violet-700 text-white rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" /> 提交并规划
                </button>
              </div>
            </>
          )}
          {(stage === 'asking' || stage === 'planning') && (
            <>
              <span className="text-xs text-slate-500 inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> 请稍候，可收起到角落先操作页面
              </span>
              {onMinimizedChange && (
                <button
                  type="button"
                  onClick={() => onMinimizedChange(true)}
                  className="px-3.5 py-1.5 rounded-full glass-btn text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Minimize2 className="w-3.5 h-3.5 text-[#4A6FA5]" />
                  <span>后台规划，先逛逛地图</span>
                </button>
              )}
            </>
          )}
          {stage === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setStage(questions.length ? 'questions' : 'setup')}
                className="text-xs text-slate-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> 调整后重新规划
              </button>
              <button
                type="button"
                disabled={applying || checkedCount === 0}
                onClick={() => void handleApply()}
                className="px-5 py-2 text-sm font-bold bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                {applying ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                应用已勾选的 {checkedCount} 项改动
              </button>
            </>
          )}
        </div>
      </Glass>
    </div>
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
              <button
                key={d.id}
                type="button"
                onClick={() => setPreviewDay(d.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer inline-flex items-center gap-1"
                style={{
                  backgroundColor: on ? d.color : '#fff',
                  color: on ? '#fff' : d.color,
                  borderColor: d.color,
                }}
              >
                Day {d.dayNumber}
                {r?.status === 'error' && <AlertTriangle className="w-3 h-3" />}
              </button>
            );
          })}
        </div>
      )}

      {run?.status === 'error' && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800 space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>这一天规划失败：{run.error}</span>
          </div>
          <button
            type="button"
            onClick={() => void retryDay(day)}
            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重试这一天
          </button>
        </div>
      )}

      {run?.status === 'running' && (
        <div className="py-10 text-center text-sm text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-violet-600 mx-auto mb-2" />
          重新规划中…
        </div>
      )}

      {plan && (
        <>
          {plan.summary && (
            <div className="bg-violet-50 border border-violet-200 rounded-xl p-3 text-xs text-violet-950 font-medium">
              🤖 {plan.summary}
            </div>
          )}

          {plan.assumptions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-3 text-xs space-y-1">
              <div className="font-bold text-slate-700">AI 用到的假设（不对请调整后重新规划）</div>
              <ul className="list-disc pl-4 text-slate-600 space-y-0.5">
                {plan.assumptions.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}

          {plan.warnings.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs space-y-1">
              <div className="font-bold text-amber-900 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" /> 需要你留意
              </div>
              <ul className="list-disc pl-4 text-amber-900/90 space-y-0.5">
                {plan.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500">
              勾选的改动才会写入；未勾选的保持原样
            </span>
            <span className="space-x-3">
              <button
                type="button"
                onClick={() => bulk(day.id, true)}
                className="text-violet-700 hover:underline cursor-pointer"
              >
                全选
              </button>
              <button
                type="button"
                onClick={() => bulk(day.id, false)}
                className="text-slate-500 hover:underline cursor-pointer"
              >
                全不选
              </button>
            </span>
          </div>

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
              const meta = CATEGORY_META[(place?.category || poi?.category || it.category || 'spot')];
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
                  (nextStop && nextStop.timeSlot?.trim() && !nextStop.aiPlanned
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
                      isAdd ? 'bg-emerald-50/60 border-emerald-300' : 'bg-white border-slate-200'
                    } ${hasCheck && !s[stopKey] ? 'opacity-60' : ''}`}
                  >
                    <div className="flex items-start gap-2.5">
                      {hasCheck ? (
                        <input
                          type="checkbox"
                          checked={Boolean(s[stopKey])}
                          disabled={isAdd && it.kind === 'search' && !poi}
                          onChange={() => toggle(day.id, stopKey)}
                          className="mt-1 w-4 h-4 accent-violet-600 cursor-pointer"
                        />
                      ) : (
                        <span className="w-4 mt-1" />
                      )}
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isAdd && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold inline-flex items-center gap-0.5">
                              <Plus className="w-3 h-3" /> 新增
                            </span>
                          )}
                          <span className="text-sm font-bold text-slate-900">
                            {meta.emoji} {name}
                          </span>
                          {locked && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold inline-flex items-center gap-0.5">
                              <Lock className="w-3 h-3" /> 时段已由你设定：{stop?.timeSlot}
                            </span>
                          )}
                        </div>

                        {(newSlot || it.stayMinutes !== null) && (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                            {newSlot && (
                              <span className="inline-flex items-center gap-1 text-slate-800">
                                <Clock className="w-3.5 h-3.5 text-violet-600" />
                                {stop?.timeSlot && !locked && (
                                  <span className="text-slate-400 line-through">{stop.timeSlot}</span>
                                )}
                                <b>{newSlot}</b>
                              </span>
                            )}
                            {it.stayMinutes !== null && (
                              <span className="text-slate-700">
                                停留{' '}
                                {oldMin !== null && oldMin !== it.stayMinutes && (
                                  <span className="text-slate-400 line-through mr-1">
                                    {formatDuration(oldMin)}
                                  </span>
                                )}
                                <b>{formatDuration(it.stayMinutes)}</b>
                              </span>
                            )}
                          </div>
                        )}

                        {it.memo && <div className="text-xs text-slate-600">💡 {it.memo}</div>}
                        {isAdd && it.reason && (
                          <div className="text-xs text-emerald-900">为什么加：{it.reason}</div>
                        )}

                        {it.kind === 'search' && (
                          <div className="space-y-1">
                            {resolved?.options.length ? (
                              <select
                                value={resolved.choice}
                                onChange={(e) => setChoice(day.id, it.key, Number(e.target.value))}
                                className="w-full px-2 py-1 text-xs border border-emerald-300 rounded-lg bg-white"
                              >
                                {resolved.options.map((o, oi) => (
                                  <option key={o.id + oi} value={oi}>
                                    📍 {o.name} — {o.address || o.district}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <div className="text-xs text-amber-700">
                                没搜到「{it.searchKeyword}」的结果，无法加入（可配置高德 Key 后重试）
                              </div>
                            )}
                          </div>
                        )}
                        {it.kind !== 'search' && isAdd && place && (
                          <div className="text-[11px] text-slate-500">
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
                            <input
                              type="checkbox"
                              checked={Boolean(s[segKey])}
                              onChange={() => toggle(day.id, segKey)}
                              className="w-3.5 h-3.5 accent-violet-600 cursor-pointer"
                            />
                          ) : (
                            <span className="w-3.5" />
                          )}
                          <span className="inline-flex items-center gap-1 text-slate-700">
                            <ArrowRight className="w-3 h-3 text-slate-400" />
                            {segOld && segOld !== it.modeToNext && (
                              <span className="text-slate-400 line-through">
                                {TRANSPORT_META[segOld].emoji}
                                {TRANSPORT_META[segOld].short}
                              </span>
                            )}
                            <b>
                              {TRANSPORT_META[it.modeToNext].emoji}
                              {TRANSPORT_META[it.modeToNext].short}
                            </b>
                            {it.noteToNext && <span className="text-slate-500">· {it.noteToNext}</span>}
                          </span>
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-400">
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
                        <span className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">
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
            <div className="bg-red-50/70 border border-red-200 rounded-xl p-3 space-y-2">
              <div className="text-xs font-bold text-red-900 flex items-center gap-1">
                <Trash2 className="w-3.5 h-3.5" /> AI 建议移除（默认不勾选，只会从当天移除，候选池仍保留）
              </div>
              {plan.removed.map((r) => {
                const st = day.stops.find((x) => x.id === r.stopId);
                const p = st && placeById.get(st.placeId);
                return (
                  <label key={r.stopId} className="flex items-start gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(s[`rm:${r.stopId}`])}
                      onChange={() => toggle(day.id, `rm:${r.stopId}`)}
                      className="mt-0.5 w-4 h-4 accent-red-600"
                    />
                    <span>
                      <b className="text-slate-900">{p?.name || '该站点'}</b>
                      <span className="text-slate-600"> — {r.reason || '未说明原因'}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}

          {'daynote' in s && (
            <label className="flex items-start gap-2 text-xs bg-white border border-slate-200 rounded-xl p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(s['daynote'])}
                onChange={() => toggle(day.id, 'daynote')}
                className="mt-0.5 w-4 h-4 accent-violet-600"
              />
              <span>
                <b className="text-slate-800">写入今日备忘：</b>
                <span className="text-slate-600">{plan.dayNote}</span>
              </span>
            </label>
          )}

          {dayChat.length > 0 && (
            <div className="bg-white border border-violet-200 rounded-xl p-3 space-y-2">
              <div className="text-[11px] font-bold text-violet-900">
                💬 追问与微调记录
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {dayChat.map((turn, idx) => (
                  <div
                    key={idx}
                    className={`text-xs rounded-xl px-3 py-2 ${
                      turn.role === 'user'
                        ? 'bg-slate-100 text-slate-900 ml-6'
                        : 'bg-violet-50 text-violet-950 mr-6 border border-violet-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="text-[10px] font-bold opacity-70">
                        {turn.role === 'user' ? '你' : 'AI 规划师'}
                      </span>
                      {turn.updatedPlan && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800 font-bold">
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
