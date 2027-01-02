'use client';

import { Button, Spinner } from '@heroui/react';
import {
  AttachmentPrimitive, AuiIf, ComposerPrimitive, ErrorPrimitive, MessagePrimitive, ThreadPrimitive,
} from '@assistant-ui/react';
import { MarkdownTextPrimitive } from '@assistant-ui/react-markdown';
import { ArrowUp, Bot, ImagePlus, RotateCcw, Settings2, SlidersHorizontal, Square, X } from 'lucide-react';
import { useState } from 'react';
import { PlanPrefsForm } from '@/components/PlanPrefsForm';
import type { PlanPrefs } from '@/types/trip';

export interface AssistantSuggestion {
  label: string;
  prompt: string;
}

interface AssistantPanelProps {
  pageLabel: string;
  suggestions: AssistantSuggestion[];
  configured: boolean;
  searchEnabled: boolean;
  offline: boolean;
  prefs: PlanPrefs;
  onSavePrefs: (prefs: PlanPrefs) => Promise<void>;
  onOpenLlmSettings?: () => void;
  onNewThread: () => void;
  onClose: () => void;
}

function MarkdownText() {
  return <MarkdownTextPrimitive className="tm-markdown text-[13px] leading-relaxed text-foreground wrap-anywhere" />;
}

function UserMessage() {
  return (
    <MessagePrimitive.Root className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-1">
        <MessagePrimitive.Attachments>
          {() => (
            <AttachmentPrimitive.Root className="rounded-lg bg-surface-secondary px-2 py-1 text-[11px] text-muted">
              <AttachmentPrimitive.Name />
            </AttachmentPrimitive.Root>
          )}
        </MessagePrimitive.Attachments>
      </div>
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-surface-tertiary px-3 py-2 text-[13px] text-foreground whitespace-pre-wrap wrap-anywhere">
        <MessagePrimitive.Parts />
      </div>
    </MessagePrimitive.Root>
  );
}

function AssistantMessage() {
  return (
    <MessagePrimitive.Root className="space-y-2">
      <MessagePrimitive.Parts components={{ Text: MarkdownText }} />
      <MessagePrimitive.Error>
        <ErrorPrimitive.Root className="rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger-soft-foreground">
          <ErrorPrimitive.Message />
        </ErrorPrimitive.Root>
      </MessagePrimitive.Error>
    </MessagePrimitive.Root>
  );
}

export function AssistantPanel({
  pageLabel, suggestions, configured, searchEnabled, offline, prefs, onSavePrefs, onOpenLlmSettings, onNewThread, onClose,
}: AssistantPanelProps) {
  const [editingPrefs, setEditingPrefs] = useState(false);
  const [draftPrefs, setDraftPrefs] = useState(prefs);
  const [saving, setSaving] = useState(false);
  const unavailable = !configured ? (onOpenLlmSettings ? 'AI 功能尚未开启。' : 'AI 功能尚未开启，请联系管理员开启此功能。')
    : offline ? '当前离线，恢复网络后可继续使用 AI 助手。' : '';

  return (
    <section aria-label="AI 助手" className="flex h-full min-h-0 flex-col bg-surface">
      <header className="flex items-center gap-2 border-b border-separator px-4 py-3 shrink-0">
        <span className="w-8 h-8 rounded-xl bg-surface-secondary flex items-center justify-center text-ink-secondary">
          <Bot className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground">AI 助手</h2>
          <p className="text-[11px] text-muted truncate">正在看：{pageLabel} · 切换页面不会丢失对话</p>
        </div>
        <Button variant="ghost" isIconOnly size="sm" aria-label="规划偏好" className="min-w-0"
          onPress={() => { setDraftPrefs(prefs); setEditingPrefs(v => !v); }}>
          <SlidersHorizontal className="w-4 h-4" />
        </Button>
        <Button variant="ghost" isIconOnly size="sm" aria-label="新对话" className="min-w-0" onPress={onNewThread}>
          <RotateCcw className="w-4 h-4" />
        </Button>
        <Button variant="ghost" isIconOnly size="sm" aria-label="收起 AI 助手" className="min-w-0" onPress={onClose}>
          <X className="w-4 h-4" />
        </Button>
      </header>

      {editingPrefs && (
        <div className="border-b border-separator p-4 space-y-3 shrink-0 max-h-[55%] overflow-y-auto">
          <h3 className="text-xs font-semibold text-foreground">默认规划偏好</h3>
          <PlanPrefsForm value={draftPrefs} onChange={setDraftPrefs} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" className="text-xs" onPress={() => setEditingPrefs(false)}>取消</Button>
            <Button size="sm" variant="primary" className="text-xs" isDisabled={saving} onPress={async () => {
              setSaving(true);
              try {
                await onSavePrefs(draftPrefs);
                setEditingPrefs(false);
              } finally {
                setSaving(false);
              }
            }}>{saving ? '保存中…' : '保存'}</Button>
          </div>
        </div>
      )}

      <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col">
        <ThreadPrimitive.Viewport className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          <AuiIf condition={s => s.thread.isEmpty}>
            <div className="space-y-3 text-xs text-muted">
              <p>我可以读取当前页面和整趟行程，帮你补全空档、调整剩余行程、导入攻略和生成清单。改动会先给出预览，你确认后才写入。</p>
              {searchEnabled && <p>可联网查攻略。查活动、巡检和补全空档时会向百度发送地点、日期等搜索词。</p>}
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map(s => (
                  <ThreadPrimitive.Suggestion key={s.label} prompt={s.prompt} send
                    className="rounded-full border border-field-border bg-surface px-3 py-1 text-xs text-ink-secondary hover:bg-surface-secondary">
                    {s.label}
                  </ThreadPrimitive.Suggestion>
                ))}
              </div>
            </div>
          </AuiIf>
          <ThreadPrimitive.Messages>
            {({ message }) => message.role === 'user' ? <UserMessage /> : <AssistantMessage />}
          </ThreadPrimitive.Messages>
          <AuiIf condition={s => s.thread.isRunning}>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted">
              <Spinner aria-label="加载中" className="w-3.5 h-3.5" /> 思考中…
            </span>
          </AuiIf>
        </ThreadPrimitive.Viewport>

        <div className="border-t border-separator p-3 max-lg:pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] shrink-0">
          {unavailable ? (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-warning-soft p-3 text-xs text-warning-soft-foreground">
              <span>{unavailable}</span>
              {!configured && onOpenLlmSettings && (
                <Button variant="primary" size="sm" className="shrink-0 gap-1" onPress={onOpenLlmSettings}>
                  <Settings2 className="w-3.5 h-3.5" /> 前往服务配置
                </Button>
              )}
            </div>
          ) : (
            <ComposerPrimitive.Root className="rounded-2xl border border-field-border bg-surface focus-within:border-accent/50">
              <ComposerPrimitive.AttachmentDropzone className="flex flex-col gap-1.5 p-2">
                <div className="flex flex-wrap gap-1.5 empty:hidden">
                  <ComposerPrimitive.Attachments>
                    {() => (
                      <AttachmentPrimitive.Root className="inline-flex items-center gap-1 rounded-lg bg-surface-secondary px-2 py-1 text-[11px] text-ink-secondary">
                        <AttachmentPrimitive.Name />
                        <AttachmentPrimitive.Remove aria-label="移除图片" className="text-subtle hover:text-foreground">
                          <X className="w-3 h-3" />
                        </AttachmentPrimitive.Remove>
                      </AttachmentPrimitive.Root>
                    )}
                  </ComposerPrimitive.Attachments>
                </div>
                <ComposerPrimitive.Input rows={1} maxRows={8} autoFocus
                  placeholder="问问行程，或让我补全某天、导入攻略、生成清单…"
                  className="w-full resize-none bg-transparent px-1 text-[13px] text-foreground outline-none placeholder:text-subtle" />
                <div className="flex items-center justify-between">
                  <ComposerPrimitive.AddAttachment aria-label="添加截图" multiple
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-surface-secondary">
                    <ImagePlus className="w-4 h-4" />
                  </ComposerPrimitive.AddAttachment>
                  <AuiIf condition={s => !s.thread.isRunning}>
                    <ComposerPrimitive.Send aria-label="发送"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-foreground text-background disabled:opacity-40">
                      <ArrowUp className="w-4 h-4" />
                    </ComposerPrimitive.Send>
                  </AuiIf>
                  <AuiIf condition={s => s.thread.isRunning}>
                    <ComposerPrimitive.Cancel aria-label="停止"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-foreground text-background">
                      <Square className="w-3.5 h-3.5" />
                    </ComposerPrimitive.Cancel>
                  </AuiIf>
                </div>
              </ComposerPrimitive.AttachmentDropzone>
            </ComposerPrimitive.Root>
          )}
        </div>
      </ThreadPrimitive.Root>
    </section>
  );
}
