'use client';

import { Button, Checkbox, Spinner } from '@heroui/react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { AlertTriangle, ArrowRight, Bot, Check, Clock, Lightbulb, Lock, Plus, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { CategoryIcon, TransportIcon } from '@/components/icons/TripIcons';
import { Option, TripSelect } from '@/components/ui/Select';
import { TRANSPORT_META } from '@/constants/ui';
import {
  buildDayApplyPayload, type DayPlanArgs, type DayPlanProposal, initPlanSelection, planItemPoint, stopsKey,
} from '@/services/assistantTools';
import { cleanHHmm, formatSlot, hhmmToMinutes } from '@/services/llmService';
import { getStopMinutes, type TransportMode } from '@/types/trip';
import { estimateFallbackSegment, formatDuration } from '@/utils/geo';
import { useAssistantBridge } from './bridge';

const firstTimeIn = (s?: string): string | null => {
  const m = (s || '').match(/([01]?\d|2[0-3]):([0-5]\d)/);
  return m ? cleanHHmm(`${m[1]}:${m[2]}`) : null;
};

const addMinutes = (hhmm: string, minutes: number) => {
  const total = hhmmToMinutes(hhmm) + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

export function DayPlanCard({ args, result, status, isError }: ToolCallMessagePartProps<DayPlanArgs, DayPlanProposal>) {
  if (status.type === 'running' || (!result && status.type !== 'incomplete')) {
    return (
      <div className="tm-inset rounded-xl px-3 py-2 text-xs text-muted inline-flex items-center gap-1.5">
        <Spinner aria-label="加载中" className="w-3.5 h-3.5" /> 正在生成 Day {args?.dayNumber ?? ''} 的规划预览…
      </div>
    );
  }
  if (isError || !result) {
    return <p className="text-xs text-danger-soft-foreground">Day {args?.dayNumber ?? ''} 规划失败：{isError ? String(result) : '已中断'}</p>;
  }
  return <DayPlanPreview proposal={result} />;
}

function DayPlanPreview({ proposal }: { proposal: DayPlanProposal }) {
  const { trip, applyDayPlan } = useAssistantBridge();
  const day = trip.days.find(d => d.id === proposal.dayId);
  const [sel, setSel] = useState(() => (day ? initPlanSelection(trip, day, proposal) : {}));
  const [choices, setChoices] = useState<Record<string, number>>({});
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [applyError, setApplyError] = useState('');
  const { plan, resolved } = proposal;

  if (!day) return <p className="text-xs text-muted">Day {proposal.dayNumber} 已删除。</p>;
  const stale = !applied && stopsKey(day) !== proposal.stopsKey;
  const placeById = new Map(trip.places.map(p => [p.id, p]));
  const checked = Object.values(sel).filter(Boolean).length;
  const toggle = (key: string) => setSel(p => ({ ...p, [key]: !p[key] }));
  const resolvedNow = Object.fromEntries(Object.entries(resolved).map(([k, r]) => [k, { ...r, choice: choices[k] ?? r.choice }]));

  const apply = async () => {
    const payload = buildDayApplyPayload(trip, day, proposal, sel, choices);
    if (!payload) return;
    setApplying(true);
    setApplyError('');
    try {
      await applyDayPlan([payload]);
      setApplied(true);
    } catch (error) {
      setApplyError(error instanceof Error ? error.message : '应用失败，请重试');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="rounded-2xl border border-hairline bg-surface p-3 space-y-2.5 text-xs">
      {applyError && <p role="alert" className="text-danger">{applyError}</p>}
      <div className="flex items-center gap-2">
        <span className="px-2 py-0.5 rounded-md text-white font-semibold" style={{ backgroundColor: day.color }}>
          Day {day.dayNumber}
        </span>
        <span className="font-semibold text-foreground truncate">{proposal.replanNote ? '调整剩余行程' : '补全空档'}</span>
      </div>
      {plan.summary && (
        <div className="bg-surface-secondary rounded-xl p-2.5 text-foreground font-medium flex items-start gap-1.5">
          <Bot className="w-3.5 h-3.5 text-accent shrink-0 mt-px" /> {plan.summary}
        </div>
      )}
      {plan.assumptions.length > 0 && (
        <div className="tm-inset rounded-xl p-2.5 space-y-1">
          <div className="font-semibold text-ink-secondary">AI 用到的假设（不对可以直接告诉我）</div>
          <ul className="list-disc pl-4 text-muted space-y-0.5">
            {[...new Set(plan.assumptions)].map(a => <li key={a}>{a}</li>)}
          </ul>
        </div>
      )}
      {plan.warnings.length > 0 && (
        <div className="bg-warning-soft rounded-xl p-2.5 space-y-1">
          <div className="font-semibold text-warning-soft-foreground flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> 需要你留意</div>
          <ul className="list-disc pl-4 text-warning-soft-foreground space-y-0.5">
            {[...new Set(plan.warnings)].map(w => <li key={w}>{w}</li>)}
          </ul>
        </div>
      )}

      <fieldset disabled={applied} className="space-y-1">
        {'order' in sel && (
          <Checkbox isSelected={sel.order} onChange={() => toggle('order')}>
            <Checkbox.Content>
              <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
              <span className="text-accent-soft-foreground">按预览顺序调整剩余站点</span>
            </Checkbox.Content>
          </Checkbox>
        )}
        {plan.items.map((it, i) => {
          const next = plan.items[i + 1];
          const stop = it.kind === 'existing' ? day.stops.find(x => x.id === it.stopId) : undefined;
          const place = it.kind === 'existing' ? stop && placeById.get(stop.placeId) : it.placeId ? placeById.get(it.placeId) : undefined;
          const locked = Boolean(stop?.timeSlot?.trim()) && !stop?.aiPlanned;
          const search = resolvedNow[it.key];
          const poi = search?.options[search.choice];
          const category = place?.category || poi?.category || it.category || 'spot';
          const name = place?.name || poi?.name || it.name || it.searchKeyword || '';
          const stopKey = it.kind === 'existing' ? `stop:${it.stopId}` : `add:${it.key}`;
          const hasCheck = stopKey in sel;
          const oldMin = stop ? getStopMinutes(stop, place) : null;
          const newSlot = formatSlot(it.startTime, it.endTime);
          const isAdd = it.kind !== 'existing';

          const segKey = `seg:${it.key}`;
          const pairIntact = Boolean(next && it.modeToNext && it.llmNextKey === next.key);
          const nextSeg = it.kind === 'existing' && next?.kind === 'existing' ? day.segments[`${it.stopId}__${next.stopId}`] : undefined;
          const segOld: TransportMode | undefined = nextSeg?.mode;
          const segLockedByUser = Boolean(nextSeg?.modeUserSet);

          let tight: string | null = null;
          if (next) {
            const a = planItemPoint(trip, day, it, resolvedNow);
            const b = planItemPoint(trip, day, next, resolvedNow);
            const t0 = firstTimeIn(stop?.timeSlot);
            const aEnd = it.endTime || (t0 && oldMin !== null ? addMinutes(t0, oldMin) : null);
            const nextStop = next.kind === 'existing' ? day.stops.find(x => x.id === next.stopId) : undefined;
            const bStart = next.startTime || (nextStop?.timeSlot?.trim() && !nextStop.aiPlanned ? firstTimeIn(nextStop.timeSlot) : null);
            if (a && b && aEnd && bStart) {
              const mode = (pairIntact && it.modeToNext) || segOld || 'taxi';
              const need = estimateFallbackSegment(a.lng, a.lat, b.lng, b.lat, mode).durationMinutes;
              const gap = hhmmToMinutes(bStart) - hhmmToMinutes(aEnd);
              if (gap < need - 3) tight = `间隔只有 ${Math.max(gap, 0)} 分钟，预估路上要 ${need} 分钟`;
            }
          }

          return (
            <React.Fragment key={it.key}>
              <div className={`rounded-xl border p-2.5 ${isAdd ? 'bg-emerald-500/5 border-emerald-500/30' : 'bg-surface border-hairline'} ${hasCheck && !sel[stopKey] ? 'opacity-60' : ''}`}>
                <div className="flex items-start gap-2">
                  {hasCheck ? (
                    <Checkbox aria-label="选择行程项目" isSelected={Boolean(sel[stopKey])}
                      isDisabled={it.kind === 'search' && !poi} onChange={() => toggle(stopKey)}>
                      <Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control></Checkbox.Content>
                    </Checkbox>
                  ) : <span className="w-4 mt-1" />}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isAdd && (
                        <span className="px-1.5 py-0.5 rounded bg-success-soft text-success-soft-foreground text-[10px] font-semibold inline-flex items-center gap-0.5">
                          <Plus className="w-3 h-3" /> 新增
                        </span>
                      )}
                      <span className="text-[13px] font-semibold text-foreground inline-flex items-center gap-1">
                        <CategoryIcon category={category} className="w-3.5 h-3.5 text-muted shrink-0" /> {name}
                      </span>
                      {locked && (
                        <span className="px-1.5 py-0.5 rounded bg-surface-tertiary text-muted text-[10px] font-semibold inline-flex items-center gap-0.5">
                          <Lock className="w-3 h-3" /> 时段已由你设定：{stop?.timeSlot}
                        </span>
                      )}
                    </div>
                    {(newSlot || it.stayMinutes !== null) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        {newSlot && (
                          <span className="inline-flex items-center gap-1 text-foreground">
                            <Clock className="w-3.5 h-3.5 text-accent" />
                            {stop?.timeSlot && !locked && <span className="text-subtle line-through">{stop.timeSlot}</span>}
                            <b>{newSlot}</b>
                          </span>
                        )}
                        {it.stayMinutes !== null && (
                          <span className="text-ink-secondary">
                            停留{' '}
                            {oldMin !== null && oldMin !== it.stayMinutes && (
                              <span className="text-subtle line-through mr-1">{formatDuration(oldMin)}</span>
                            )}
                            <b>{formatDuration(it.stayMinutes)}</b>
                          </span>
                        )}
                      </div>
                    )}
                    {it.memo && (
                      <div className="text-muted flex items-start gap-1">
                        <Lightbulb className="w-3.5 h-3.5 shrink-0 mt-px text-amber-600" /> {it.memo}
                      </div>
                    )}
                    {isAdd && it.reason && <div className="text-emerald-900">为什么加：{it.reason}</div>}
                    {it.kind === 'search' && (search?.options.length ? (
                      <TripSelect aria-label="选择地点" value={search.choice}
                        onValueChange={v => setChoices(p => ({ ...p, [it.key]: Number(v) }))} className="w-full px-2 text-xs">
                        {search.options.map((o, oi) => (
                          <Option key={o.id} value={oi}>{o.name} — {o.address || o.district}</Option>
                        ))}
                      </TripSelect>
                    ) : (
                      <div className="text-amber-700">没搜到「{it.searchKeyword}」的结果，无法加入</div>
                    ))}
                    {it.kind !== 'search' && isAdd && place && (
                      <div className="text-[11px] text-muted">{it.kind === 'hotel' ? '来自你的住宿：' : '来自候选池：'}{place.address}</div>
                    )}
                  </div>
                </div>
              </div>
              {next && (
                <div className="flex items-center gap-2 pl-7 py-0.5 text-[11px]">
                  {pairIntact && it.modeToNext && !segLockedByUser ? (
                    <>
                      {segKey in sel ? (
                        <Checkbox aria-label="选择交通段" isSelected={Boolean(sel[segKey])} onChange={() => toggle(segKey)}>
                          <Checkbox.Content><Checkbox.Control><Checkbox.Indicator /></Checkbox.Control></Checkbox.Content>
                        </Checkbox>
                      ) : <span className="w-3.5" />}
                      <span className="inline-flex items-center gap-1 text-ink-secondary">
                        <ArrowRight className="w-3 h-3 text-subtle" />
                        {segOld && segOld !== it.modeToNext && (
                          <span className="text-subtle line-through inline-flex items-center gap-0.5">
                            <TransportIcon mode={segOld} className="w-3 h-3" />{TRANSPORT_META[segOld].short}
                          </span>
                        )}
                        <b className="inline-flex items-center gap-0.5">
                          <TransportIcon mode={it.modeToNext} className="w-3 h-3" />{TRANSPORT_META[it.modeToNext].short}
                        </b>
                        {it.noteToNext && <span className="text-muted">· {it.noteToNext}</span>}
                      </span>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-subtle">
                      <ArrowRight className="w-3 h-3" />
                      {segLockedByUser ? <><Lock className="w-3 h-3" /> 交通方式由你设定，保持不变</> : '交通保持原样'}
                    </span>
                  )}
                  {tight && (
                    <span className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-soft text-warning-soft-foreground font-semibold">
                      <AlertTriangle className="w-3 h-3" /> {tight}
                    </span>
                  )}
                </div>
              )}
            </React.Fragment>
          );
        })}

        {plan.removed.length > 0 && (
          <div className="bg-danger-soft rounded-xl p-2.5 space-y-1.5">
            <div className="font-semibold text-red-900 flex items-center gap-1">
              <Trash2 className="w-3.5 h-3.5" /> 建议移除（默认不勾选，候选池仍保留）
            </div>
            {plan.removed.map(r => {
              const st = day.stops.find(x => x.id === r.stopId);
              const p = st && placeById.get(st.placeId);
              return (
                <Checkbox key={r.stopId} isSelected={Boolean(sel[`rm:${r.stopId}`])} onChange={() => toggle(`rm:${r.stopId}`)}>
                  <Checkbox.Content>
                    <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
                    <span><b className="text-foreground">{p?.name || '该站点'}</b><span className="text-muted"> — {r.reason || '未说明原因'}</span></span>
                  </Checkbox.Content>
                </Checkbox>
              );
            })}
          </div>
        )}
        {'daynote' in sel && (
          <Checkbox isSelected={Boolean(sel.daynote)} onChange={() => toggle('daynote')}>
            <Checkbox.Content>
              <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
              <span><b className="text-foreground">写入今日备忘：</b><span className="text-muted">{plan.dayNote}</span></span>
            </Checkbox.Content>
          </Checkbox>
        )}
      </fieldset>

      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-muted">
          {applied ? '已写入行程' : stale ? '这一天的站点已变化，建议让我重新规划' : '只写入勾选的改动'}
        </span>
        <Button variant="primary" size="sm" isDisabled={applied || stale || applying || checked === 0} onPress={() => void apply()}
          className="text-xs gap-1 shrink-0">
          {applying ? <Spinner aria-label="加载中" className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
          {applied ? '已应用' : `应用 ${checked} 项`}
        </Button>
      </div>
    </div>
  );
}
