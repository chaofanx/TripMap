'use client';

import { AuiIf, defineToolkit, ThreadPrimitive, type ToolCallMessagePartProps } from '@assistant-ui/react';
import { ExternalLink, Globe, MapPin } from 'lucide-react';
import type { RefObject } from 'react';
import { z } from 'zod';
import {
  checkEvent, discoverEvents, type EventArgs, eventArgs, inspectDay, type SearchResult, type SearchSource,
  searchDayArgs, searchWeb,
} from '@/services/assistantSearch';
import { findDay } from '@/services/assistantTools';
import { useAssistantBridge, type AssistantBridge } from './bridge';

type NumberedSearch = Omit<SearchResult, 'sources'> & { sources: (SearchSource & { sourceId: number })[] };

function Sources({ result, status, isError }: ToolCallMessagePartProps<Record<string, unknown>, NumberedSearch>) {
  if (status.type === 'running') return <p className="text-xs text-muted">正在检索公开资料…</p>;
  if (isError || !result) return <p className="text-xs text-muted">未能完成检索</p>;
  return (
    <div className="tm-inset rounded-xl px-3 py-2 text-xs space-y-1.5">
      <div className="flex items-center gap-1.5 text-ink-secondary">
        <Globe className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">{result.label}</span>
      </div>
      {result.warning && <p className="text-warning-soft-foreground">{result.warning}</p>}
      {Boolean(result.filteredCount) && (
        <p className="text-[11px] text-muted">Jev 已过滤 {result.filteredCount} 条过期/无关结果</p>
      )}
      {result.sources.length ? (
        <details>
          <summary className="cursor-pointer text-accent">{result.sources.length} 条搜索来源</summary>
          {result.sources.map(source => (
            <a key={source.sourceId} href={source.url} target="_blank" rel="noreferrer"
              className="block mt-2 text-ink-secondary hover:text-accent space-y-0.5">
              {(source.jev?.closureAlert || source.jev?.bookingHint) && (
                <span className="flex flex-wrap gap-1">
                  {source.jev?.closureAlert && (
                    <span className="rounded bg-danger-soft px-1.5 py-0.5 text-[10px] font-medium text-danger-soft-foreground">
                      疑似闭馆/变更
                    </span>
                  )}
                  {source.jev?.bookingHint && (
                    <span className="rounded bg-warning-soft px-1.5 py-0.5 text-[10px] font-medium text-warning-soft-foreground">
                      需预约购票
                    </span>
                  )}
                </span>
              )}
              <span className="block line-clamp-2">{source.title} <ExternalLink className="inline w-3 h-3" /></span>
              <span className="block text-[11px] text-muted">{new URL(source.url).hostname} {source.publishedAt}</span>
            </a>
          ))}
        </details>
      ) : !result.warning && <p className="text-muted">未找到可用来源</p>}
    </div>
  );
}

type EventResult = Awaited<ReturnType<typeof checkEvent>>;

function EventCard({ args, result, status, isError }: ToolCallMessagePartProps<EventArgs, EventResult>) {
  const { trip } = useAssistantBridge();
  if (status.type === 'running') return <p className="text-xs text-muted">正在核对活动地点和前后交通…</p>;
  if (isError || !result) return <p className="text-xs text-muted">未能核对活动</p>;
  if (!result.venue) return <p className="text-xs text-muted">{args.title} · {result.warning}</p>;
  const slot = args.visitStart && args.visitEnd ? `${args.visitStart}–${args.visitEnd}` : '时段待核实';
  const current = trip.days.some(d => d.dayNumber === args.dayNumber && d.date === result.date);
  return (
    <div className="rounded-2xl border border-hairline bg-surface p-3 text-xs space-y-1.5">
      <p className="text-muted">Day {args.dayNumber} · {result.date} · {slot}</p>
      <p className="font-semibold text-sm">{args.title}</p>
      <p className="text-muted">原文日期 · {args.dateEvidence}</p>
      <p className="text-ink-secondary"><MapPin className="inline w-3.5 h-3.5" /> {result.venue} {result.address}</p>
      {[result.toEvent, result.fromEvent].map((leg, i) => leg && (
        <p key={i === 0 ? 'to' : 'from'} className="text-muted">
          {i === 0 ? '从' : '前往'}{leg.stop}{i === 0 && '出发'} · {leg.mode === 'walk' ? '步行' : '打车'}
          {leg.estimated ? '估算' : '约'} {leg.minutes} 分钟
        </p>
      ))}
      {result.warning && <p className="text-warning-soft-foreground">{result.warning}</p>}
      <div className="flex justify-between items-center">
        <a className="text-accent hover:underline" href={result.source} target="_blank" rel="noreferrer">查看活动来源 ↗</a>
        {current && !result.warning && (
          <AuiIf condition={s => !s.thread.isRunning}>
            <ThreadPrimitive.Suggestion send
              prompt={`请预览把「${args.title}」加入 Day ${args.dayNumber}（${result.date}）${slot}，地点为${result.venue}，保留已有安排。`}
              className="rounded-full bg-surface-secondary px-2.5 py-1.5 text-foreground hover:bg-surface-tertiary">
              预览加入
            </ThreadPrimitive.Suggestion>
          </AuiIf>
        )}
      </div>
    </div>
  );
}

export function createSearchTools(bridge: RefObject<AssistantBridge>) {
  // IDs are scoped to the conversation. Only links returned by search can become card actions.
  const sources: SearchSource[] = [];
  function numbered(result: SearchResult) {
    return { ...result, sources: result.sources.map(s => ({ ...s, sourceId: sources.push(s) })) };
  }
  return defineToolkit({
    search_web: {
      type: 'frontend',
      description: '联网搜索公开旅行攻略或公告。只用必要的公开关键词，不传个人信息、链接或行程原文。',
      parameters: z.object({ query: z.string().trim().min(1).max(180) }),
      execute: async ({ query }, { abortSignal }) => numbered(
        await searchWeb(query, abortSignal, { useJev: Boolean(bridge.current.config.jevApiKeyConfigured) })
      ),
      render: Sources,
    },
    discover_events: {
      type: 'frontend',
      description: '按当天日期、行程城市及沿途站点发现附近展览、市集、演出等。返回搜索线索，须从原文提取举办日期和场馆，再用 check_event 核对。',
      parameters: searchDayArgs.extend({ city: z.string().describe('从 destinationCities 原样选取当天城市') }),
      execute: async ({ dayNumber, city }, { abortSignal }) => {
        const { trip, config } = bridge.current;
        return numbered(await discoverEvents(trip, findDay(trip, dayNumber), city, abortSignal, {
          useJev: Boolean(config.jevApiKeyConfigured),
        }));
      },
      render: Sources,
    },
    check_event: {
      type: 'frontend',
      description: '用搜索来源的 sourceId、原文场馆名 venue、举办起止日期（单日相同）核对活动和相邻交通。visitStart/visitEnd 是计划参加时段 HH:mm，场次不明填 null。每次最多核对三个候选。',
      parameters: eventArgs,
      execute: async (args: EventArgs) => checkEvent(bridge.current.trip, bridge.current.config, args, sources),
      render: EventCard,
    },
    inspect_day: {
      type: 'frontend',
      description: '逐站查当日景区公告、临时闭馆、预约购票要求，对照本地营业时间与预订。区分未查到和确认开放，列出未完成的检查。',
      parameters: searchDayArgs,
      execute: async ({ dayNumber }, { abortSignal }) => {
        const { trip, config } = bridge.current;
        return numbered(await inspectDay(trip, findDay(trip, dayNumber), abortSignal, {
          useJev: Boolean(config.jevApiKeyConfigured),
        }));
      },
      render: Sources,
    },
  });
}
