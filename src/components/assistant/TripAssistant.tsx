'use client';

import {
  type AttachmentAdapter, AssistantRuntimeProvider, AuiConfig, Tools, useAssistantContext, useAssistantInstructions, useAui,
  useAuiState,
} from '@assistant-ui/react';
import { AssistantChatTransport, useChatRuntime } from '@assistant-ui/ai-sdk';
import { lastAssistantMessageIsCompleteWithToolCalls } from 'ai';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ASSISTANT_INSTRUCTIONS, SEARCH_INSTRUCTIONS, SECTION_LABELS, sectionContext, tripContext } from '@/services/assistantContext';
import type { AssistantSection } from '@/services/assistantTools';
import { AUTH_REQUIRED_EVENT, fetchJson } from '@/services/http';
import { isLlmConfigured } from '@/services/llmService';
import { DEFAULT_PLAN_PREFS, type PlanPrefs } from '@/types/trip';
import { compressImageForLlm } from '@/utils/imageCompress';
import type { DayWeatherSummary } from '@/utils/scheduleGuard';
import { AssistantPanel, type AssistantSuggestion } from './AssistantPanel';
import { type AssistantBridge, AssistantBridgeContext } from './bridge';
import { createAssistantToolkit } from './toolkit';

/** A message another part of the app hands to the assistant, e.g. from an "AI 补全空档" button */
export interface AssistantRequest {
  id: number;
  text: string;
  images?: string[];
  /** Send right away; otherwise only fill the composer for the user to finish. */
  send: boolean;
}

export interface TripAssistantProps {
  bridge: AssistantBridge;
  section: AssistantSection;
  focusedDayId: string;
  weatherByDate: Record<string, DayWeatherSummary>;
  offline: boolean;
  request: AssistantRequest | null;
  /** The request was put into this conversation; a later conversation must not replay it. */
  onRequestHandled: () => void;
  onRunningChange: (running: boolean) => void;
  onSavePrefs: (prefs: PlanPrefs) => Promise<void>;
  onOpenLlmSettings?: () => void;
  onClose: () => void;
}

const imageAttachments: AttachmentAdapter = {
  accept: 'image/png,image/jpeg,image/webp',
  async add({ file }) {
    return { id: crypto.randomUUID(), type: 'image', name: file.name || '截图', contentType: file.type, file,
      status: { type: 'requires-action', reason: 'composer-send' } };
  },
  async send(attachment) {
    const image = await compressImageForLlm(attachment.file);
    return { ...attachment, contentType: 'image/jpeg', status: { type: 'complete' }, content: [{ type: 'image', image }] };
  },
  async remove() {},
};

// Report the server's own message instead of the raw JSON body, and lock the page when the session expired.
const assistantFetch: typeof fetch = async (input, init) => {
  const response = typeof init?.body === 'string'
    ? await fetchJson(input, init, init.body)
    : await fetch(input, init);
  if (response.ok) return response;
  const body = await response.json().catch(() => null) as { message?: string; authRequired?: boolean } | null;
  if (response.status === 401 && body?.authRequired) window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT));
  return new Response(body?.message || `AI 请求失败（${response.status}）`, { status: response.status });
};

const SUGGESTIONS: Record<AssistantSection, AssistantSuggestion[]> = {
  plan: [
    { label: '补全当前这天的空档', prompt: '帮我补全当前选中这天的空档：游玩时段、停留时长和交通方式。' },
    { label: '检查行程是否太赶', prompt: '帮我检查整趟行程，哪几天太赶或有营业时间冲突？' },
  ],
  map: [{ label: '补全当前这天的空档', prompt: '帮我补全当前选中这天的空档：游玩时段、停留时长和交通方式。' }],
  pool: [{ label: '候选地点怎么排', prompt: '候选池里的地点适合排进哪几天？给我建议。' }],
  hotels: [{ label: '住宿位置合理吗', prompt: '结合每天的行程，现在的住宿位置合理吗？' }],
  transports: [{ label: '交通衔接检查', prompt: '检查大交通和每天行程的衔接，有没有时间太紧的地方？' }],
  bookings: [{ label: '还有什么要预约', prompt: '还有哪些地点需要提前预约或购票？按紧急程度列出来。' }],
  lists: [{ label: '生成推荐清单', prompt: '根据目的地气候、节气和行程，帮我生成行前待办和打包清单。' }],
  costs: [{ label: '花费分析', prompt: '分析一下目前的花费结构，有哪些可以节省？' }],
};

function ModelContext({ section, focusedDayId, weatherByDate, bridge, prefs }: Pick<TripAssistantProps,
  'section' | 'focusedDayId' | 'weatherByDate' | 'bridge'> & { prefs: PlanPrefs }) {
  const latest = useRef({ section, focusedDayId, weatherByDate, trip: bridge.trip, prefs });
  latest.current = { section, focusedDayId, weatherByDate, trip: bridge.trip, prefs };
  useAssistantInstructions(bridge.config.qianfanApiKeyConfigured
    ? `${ASSISTANT_INSTRUCTIONS}\n${SEARCH_INSTRUCTIONS}`
    : `${ASSISTANT_INSTRUCTIONS}\n当前未开启联网搜索。需要实时资料时说明限制，提示管理员在服务配置的 LLM 模型中填写百度千帆搜索密钥。`);
  useAssistantContext({
    getContext: () => {
      const { trip, ...rest } = latest.current;
      const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
      const page = sectionContext(rest.section, trip, rest.focusedDayId, rest.weatherByDate);
      return [`行程资料：${tripContext({ trip, ...rest, now })}`, page && `当前页面资料：${page}`].filter(Boolean).join('\n\n');
    },
  });
  return null;
}

function RequestRelay({ request, onRequestHandled, onRunningChange }: Pick<TripAssistantProps,
  'request' | 'onRequestHandled' | 'onRunningChange'>) {
  const aui = useAui();
  const running = useAuiState(s => s.thread.isRunning);
  const handled = useRef(0);
  useEffect(() => {
    onRunningChange(running);
    return () => onRunningChange(false);
  }, [running, onRunningChange]);
  useEffect(() => {
    if (!request || handled.current === request.id) return;
    handled.current = request.id;
    onRequestHandled();
    void (async () => {
      aui.composer.setText(request.text);
      for (const [i, image] of (request.images ?? []).entries()) {
        await aui.composer.addAttachment({ name: `截图 ${i + 1}`, contentType: 'image/jpeg', type: 'image', content: [{ type: 'image', image }] });
      }
      if (request.send && !aui.thread.getState().isRunning) aui.composer.send();
    })();
  }, [request, aui, onRequestHandled]);
  return null;
}

function AssistantThread(props: TripAssistantProps & { onNewThread: () => void }) {
  const bridgeRef = useRef(props.bridge);
  bridgeRef.current = props.bridge;
  const searchEnabled = Boolean(props.bridge.config.qianfanApiKeyConfigured);
  const toolkit = useMemo(() => createAssistantToolkit(bridgeRef, searchEnabled), [searchEnabled]);
  const transport = useMemo(() => new AssistantChatTransport({ api: '/api/assistant/chat', fetch: assistantFetch }), []);
  const runtime = useChatRuntime({
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    adapters: { attachments: imageAttachments },
  });
  const { config } = props.bridge;
  const prefs = config.planPrefs || DEFAULT_PLAN_PREFS;
  return (
    <AssistantRuntimeProvider runtime={runtime} config={AuiConfig({ tools: Tools({ toolkit }) })}>
      <AssistantBridgeContext value={props.bridge}>
        <ModelContext {...props} prefs={prefs} />
        <RequestRelay request={props.request} onRequestHandled={props.onRequestHandled} onRunningChange={props.onRunningChange} />
        <AssistantPanel
          pageLabel={SECTION_LABELS[props.section]}
          suggestions={searchEnabled && ['plan', 'map'].includes(props.section) ? [
            { label: '发现附近活动', prompt: '联网查当前选中这天沿途的活动，核对日期、场馆和路程，推荐适合空档的活动。' },
            { label: '行程巡检', prompt: '联网巡检当前选中这天的景点，核实临时闭馆、开放时间和预约要求。选中全部天数时逐天检查。' },
            ...SUGGESTIONS[props.section],
          ] : SUGGESTIONS[props.section]}
          searchEnabled={searchEnabled}
          configured={isLlmConfigured(config)}
          offline={props.offline}
          prefs={prefs}
          onSavePrefs={props.onSavePrefs}
          onOpenLlmSettings={props.onOpenLlmSettings}
          onNewThread={props.onNewThread}
          onClose={props.onClose}
        />
      </AssistantBridgeContext>
    </AssistantRuntimeProvider>
  );
}

/** One in-memory conversation per trip, shared by every page of it */
export default function TripAssistant(props: TripAssistantProps) {
  const [thread, setThread] = useState(0);
  return <AssistantThread key={thread} {...props} onNewThread={() => setThread(n => n + 1)} />;
}
