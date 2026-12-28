'use client';

import { Button, Spinner, ToggleButton } from '@heroui/react';
import type { ToolCallMessagePartProps } from '@assistant-ui/react';
import { Check } from 'lucide-react';
import { useState } from 'react';
import type { ChecklistProposal } from '@/services/assistantTools';
import { additionItemKey, appendChecklist, checklistAdditions, filterChecklistAdditions } from '@/utils/checklist';
import { useAssistantBridge } from './bridge';

export function ChecklistCard({ result, isError, status }: ToolCallMessagePartProps<unknown, ChecklistProposal>) {
  const { trip, saveChecklists } = useAssistantBridge();
  const [deselected, setDeselected] = useState<Set<string>>(() => new Set());
  const [applied, setApplied] = useState(false);

  if (status.type === 'running') {
    return <div className="text-xs text-muted inline-flex items-center gap-1.5"><Spinner aria-label="加载中" className="w-3.5 h-3.5" /> 正在整理清单…</div>;
  }
  if (isError || !result) return <p className="text-xs text-danger-soft-foreground">清单生成失败：{isError ? String(result) : '已中断'}</p>;

  const groups = trip.checklists ?? [];
  const additions = checklistAdditions(groups, result.groups);
  const selected = filterChecklistAdditions(additions, deselected);
  const count = selected.reduce((n, g) => n + g.items.length, 0);
  const toggle = (id: string) => setDeselected(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <div className="rounded-2xl border border-hairline bg-surface p-3 space-y-2.5 text-xs wrap-anywhere">
      {result.summary && <p className="text-muted">🌤️ {result.summary}</p>}
      {applied ? <p className="text-success-soft-foreground">已追加到清单。</p> : additions.length === 0 ? (
        <p className="text-muted">推荐项已存在或分组已满，没有可追加的条目。</p>
      ) : (
        <>
          {additions.map(group => (
            <div key={group.title} className="space-y-1.5 rounded-xl bg-surface-secondary p-2.5">
              <h4 className="font-semibold">{group.icon} {group.title}</h4>
              <div className="flex flex-wrap gap-1.5">
                {group.items.map(item => {
                  const id = additionItemKey(group.title, item);
                  const on = !deselected.has(id);
                  return (
                    <ToggleButton key={item} size="sm" isSelected={on} onChange={() => toggle(id)}
                      className={`h-auto min-w-0 justify-start gap-1 rounded-full px-2.5 py-1 text-xs whitespace-normal text-left ${
                        on ? 'border-transparent bg-accent/10 text-accent-soft-foreground' : 'opacity-55 line-through'
                      }`}>
                      {on && <Check className="size-3 shrink-0" />}
                      <span>{item}</span>
                    </ToggleButton>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">已排除重复项，追加后保留原有勾选和指派。</span>
            <Button variant="primary" size="sm" className="text-xs shrink-0" isDisabled={!count}
              onPress={() => { saveChecklists(appendChecklist(groups, selected)); setApplied(true); }}>
              追加 {count} 项
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
